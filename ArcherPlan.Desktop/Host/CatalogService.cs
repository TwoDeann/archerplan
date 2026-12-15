using System.Collections.Concurrent;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace ArcherPlan.Desktop.Host;

/// <summary>
/// Per-account, per-term Course Finder index. Served instantly from disk; a
/// background job refreshes it from inside the signed-in portal page with
/// parallel requests and streams results to the UI as they arrive.
/// </summary>
internal sealed class CatalogService
{
    private readonly PortalConnector _portal;
    private readonly TermService _terms;
    private readonly EventHub _events;
    private readonly ConcurrentDictionary<string, CatalogState> _states = new();
    private readonly ConcurrentDictionary<string, string> _runningJobs = new();
    private static readonly TimeSpan StaleAfter = TimeSpan.FromMinutes(20);

    public CatalogService(PortalConnector portal, TermService terms, EventHub events) { _portal = portal; _terms = terms; _events = events; }

    private sealed class CatalogState
    {
        public string TermId = "";
        public string ProfileKey = "";
        public DateTimeOffset? IndexedAt;
        public bool Complete;
        public Dictionary<string, JsonElement> Courses = new();
        public Dictionary<string, List<JsonElement>> OfferingsByCourse = new();
        public readonly object Lock = new();
    }

    private string Key(string termId) => _portal.ProfileName + "|" + termId;

    private CatalogState Load(string termId)
    {
        return _states.GetOrAdd(Key(termId), _ =>
        {
            var state = new CatalogState { TermId = termId, ProfileKey = _portal.ProfileName };
            var stored = AppPaths.ReadJson(Path.Combine(AppPaths.Cache(_portal.ProfileName, termId), "catalog.json"));
            if (stored is { } root)
            {
                if (root.TryGetProperty("indexedAt", out var at) && at.ValueKind == JsonValueKind.String && DateTimeOffset.TryParse(at.GetString(), out var parsed)) state.IndexedAt = parsed;
                state.Complete = root.TryGetProperty("complete", out var complete) && complete.ValueKind == JsonValueKind.True;
                if (root.TryGetProperty("courses", out var courses) && courses.ValueKind == JsonValueKind.Array)
                    foreach (var course in courses.EnumerateArray()) state.Courses[TermService.Str(course, "courseCreationId")] = course.Clone();
                if (root.TryGetProperty("offerings", out var offerings) && offerings.ValueKind == JsonValueKind.Array)
                    foreach (var offering in offerings.EnumerateArray())
                    {
                        var courseId = TermService.Str(offering, "courseCreationId");
                        if (!state.OfferingsByCourse.TryGetValue(courseId, out var list)) state.OfferingsByCourse[courseId] = list = new();
                        list.Add(offering.Clone());
                    }
            }
            return state;
        });
    }

    public JsonElement Get(string termId)
    {
        var state = Load(termId);
        lock (state.Lock)
        {
            return JsonSerializer.SerializeToElement(new
            {
                ok = true,
                term = new { id = termId },
                courses = state.Courses.Values.ToArray(),
                offerings = state.OfferingsByCourse.Values.SelectMany(x => x).ToArray(),
                indexedAt = state.IndexedAt?.ToString("o"),
                complete = state.Complete,
                stale = state.IndexedAt is null || DateTimeOffset.UtcNow - state.IndexedAt > StaleAfter,
                indexing = _runningJobs.ContainsKey(Key(termId))
            });
        }
    }

    public async Task<JsonElement> StartIndexAsync(string termId, IReadOnlyList<string>? courseIds, IReadOnlyList<string>? priority, bool force)
    {
        if (string.IsNullOrWhiteSpace(termId)) return PortalConnector.Error("Choose a term first.", "term-required");
        var key = Key(termId);
        if (_runningJobs.TryGetValue(key, out var existing)) return JsonSerializer.SerializeToElement(new { ok = true, jobId = existing, alreadyRunning = true });
        if (string.IsNullOrEmpty(_terms.CampusId)) await _terms.GetTermsAsync();
        var jobId = Guid.NewGuid().ToString("N")[..12];
        if (!_runningJobs.TryAdd(key, jobId)) return JsonSerializer.SerializeToElement(new { ok = true, jobId = _runningJobs[key], alreadyRunning = true });
        var state = Load(termId);
        _ = Task.Run(() => RunIndexAsync(state, jobId, courseIds, priority, force));
        return JsonSerializer.SerializeToElement(new { ok = true, jobId });
    }

    private async Task RunIndexAsync(CatalogState state, string jobId, IReadOnlyList<string>? courseIds, IReadOnlyList<string>? priority, bool force)
    {
        var started = DateTimeOffset.UtcNow;
        var key = state.ProfileKey + "|" + state.TermId;
        try
        {
            JsonElement[] known;
            lock (state.Lock) known = state.Courses.Values.ToArray();
            var partial = courseIds is { Count: > 0 };
            var args = new
            {
                campusId = _terms.CampusId,
                termId = state.TermId,
                courseIds = partial ? courseIds : null,
                knownCourses = partial && known.Length > 0 ? known : null,
                priority = priority ?? Array.Empty<string>(),
                concurrency = 12
            };
            _events.Publish("catalog-progress", new { term = state.TermId, jobId, done = 0, total = 0, failed = 0 });
            var result = await _portal.RunTaskAsync("catalog", args, 15 * 60 * 1000, (type, data) =>
            {
                if (type == "courses" && data.TryGetProperty("courses", out var courses))
                {
                    lock (state.Lock)
                    {
                        if (!partial) state.Courses.Clear();
                        foreach (var course in courses.EnumerateArray()) state.Courses[TermService.Str(course, "courseCreationId")] = course.Clone();
                    }
                    _events.Publish("catalog-batch", new { term = state.TermId, jobId, courses, offerings = Array.Empty<object>() });
                }
                else if (type == "batch" && data.TryGetProperty("offerings", out var offerings))
                {
                    lock (state.Lock)
                    {
                        foreach (var group in offerings.EnumerateArray().GroupBy(o => TermService.Str(o, "courseCreationId")))
                            state.OfferingsByCourse[group.Key] = group.Select(o => o.Clone()).ToList();
                    }
                    _events.Publish("catalog-batch", new { term = state.TermId, jobId, offerings });
                    _events.Publish("catalog-progress", new { term = state.TermId, jobId, done = Int(data, "done"), total = Int(data, "total"), failed = Int(data, "failed") });
                }
            });
            var ok = result.TryGetProperty("ok", out var okNode) && okNode.ValueKind == JsonValueKind.True;
            var failedCount = ok && result.TryGetProperty("failed", out var failedNode) && failedNode.ValueKind == JsonValueKind.Array ? failedNode.GetArrayLength() : 0;
            if (ok)
            {
                lock (state.Lock)
                {
                    if (result.TryGetProperty("courses", out var finalCourses) && finalCourses.ValueKind == JsonValueKind.Array)
                        foreach (var course in finalCourses.EnumerateArray())
                        {
                            var id = TermService.Str(course, "courseCreationId");
                            state.Courses[id] = course.Clone();
                            if (!partial && !state.OfferingsByCourse.ContainsKey(id)) state.OfferingsByCourse[id] = new();
                        }
                    if (!partial)
                    {
                        foreach (var stale in state.OfferingsByCourse.Keys.Where(id => !state.Courses.ContainsKey(id)).ToList()) state.OfferingsByCourse.Remove(stale);
                        state.IndexedAt = DateTimeOffset.UtcNow;
                        state.Complete = failedCount == 0;
                    }
                }
                await SaveAsync(state);
            }
            var elapsed = (DateTimeOffset.UtcNow - started).TotalMilliseconds;
            _events.Publish("catalog-done", new
            {
                term = state.TermId, jobId, ok, partial,
                indexedAt = state.IndexedAt?.ToString("o"), complete = state.Complete, failed = failedCount,
                status = ok ? "done" : TermService.Str(result, "status"), message = ok ? "" : TermService.Str(result, "message"),
                elapsedMs = Math.Round(elapsed)
            });
            if (ok) _events.Publish("log", new { level = "info", message = $"Catalog refreshed: {Int(result, "sections")} sections in {elapsed / 1000:0.0}s", at = DateTimeOffset.Now });
        }
        catch (Exception ex)
        {
            _events.Publish("catalog-done", new { term = state.TermId, jobId, ok = false, status = "request-failed", message = ex.Message });
        }
        finally { _runningJobs.TryRemove(key, out _); }
    }

    public async Task<JsonElement> GetCourseAsync(string termId, string courseId, bool fresh)
    {
        var state = Load(termId);
        if (fresh)
        {
            if (string.IsNullOrEmpty(_terms.CampusId)) await _terms.GetTermsAsync();
            JsonElement[] known;
            lock (state.Lock) known = state.Courses.Values.ToArray();
            var result = await _portal.RunTaskAsync("catalog", new { campusId = _terms.CampusId, termId, courseIds = new[] { courseId }, knownCourses = known.Length > 0 ? known : null, concurrency = 2 }, 60000, (type, data) =>
            {
                if (type == "batch" && data.TryGetProperty("offerings", out var offerings))
                    lock (state.Lock)
                        foreach (var group in offerings.EnumerateArray().GroupBy(o => TermService.Str(o, "courseCreationId")))
                            state.OfferingsByCourse[group.Key] = group.Select(o => o.Clone()).ToList();
            });
            if (!(result.TryGetProperty("ok", out var ok) && ok.ValueKind == JsonValueKind.True)) return result;
            _ = SaveAsync(state);
        }
        lock (state.Lock)
        {
            state.Courses.TryGetValue(courseId, out var course);
            var offerings = state.OfferingsByCourse.TryGetValue(courseId, out var list) ? list.ToArray() : Array.Empty<JsonElement>();
            return JsonSerializer.SerializeToElement(new { ok = true, course = course.ValueKind == JsonValueKind.Undefined ? (object?)null : course, offerings, fetchedAt = DateTimeOffset.Now.ToString("o") });
        }
    }

    /// <summary>Re-reads live sections for several courses in one portal task; returns their offerings.</summary>
    public async Task<JsonElement> RefreshCoursesAsync(string termId, IReadOnlyList<string> courseIds)
    {
        if (string.IsNullOrWhiteSpace(termId)) return PortalConnector.Error("Choose a term first.", "term-required");
        if (courseIds.Count == 0) return JsonSerializer.SerializeToElement(new { ok = true, offerings = Array.Empty<object>(), courseIds });
        var state = Load(termId);
        if (string.IsNullOrEmpty(_terms.CampusId)) await _terms.GetTermsAsync();
        JsonElement[] known;
        lock (state.Lock) known = state.Courses.Values.ToArray();
        var refreshed = new HashSet<string>();
        var result = await _portal.RunTaskAsync("catalog", new { campusId = _terms.CampusId, termId, courseIds, knownCourses = known.Length > 0 ? known : null, concurrency = 6 }, 120000, (type, data) =>
        {
            if (type == "batch" && data.TryGetProperty("offerings", out var offerings))
                lock (state.Lock)
                    foreach (var group in offerings.EnumerateArray().GroupBy(o => TermService.Str(o, "courseCreationId")))
                    {
                        state.OfferingsByCourse[group.Key] = group.Select(o => o.Clone()).ToList();
                        refreshed.Add(group.Key);
                    }
        });
        if (!(result.TryGetProperty("ok", out var ok) && ok.ValueKind == JsonValueKind.True)) return result;
        var failed = result.TryGetProperty("failed", out var failedNode) && failedNode.ValueKind == JsonValueKind.Array
            ? failedNode.EnumerateArray().Select(f => f.ValueKind == JsonValueKind.Object ? TermService.Str(f, "courseCreationId") : f.ToString()).Where(x => x.Length > 0).ToHashSet()
            : new HashSet<string>();
        _ = SaveAsync(state);
        lock (state.Lock)
        {
            // A course that answered with zero sections has none now (not "failed").
            foreach (var id in courseIds) if (!failed.Contains(id) && !refreshed.Contains(id)) state.OfferingsByCourse[id] = new();
            var offerings = courseIds.Where(id => !failed.Contains(id)).SelectMany(id => state.OfferingsByCourse.TryGetValue(id, out var list) ? list : new List<JsonElement>()).ToArray();
            return JsonSerializer.SerializeToElement(new { ok = true, courseIds = courseIds.Where(id => !failed.Contains(id)).ToArray(), failed = failed.ToArray(), offerings, fetchedAt = DateTimeOffset.Now.ToString("o") });
        }
    }

    public void Clear()
    {
        _states.Clear();
        try { var dir = AppPaths.ProfileCache(_portal.ProfileName); if (Directory.Exists(dir)) Directory.Delete(dir, true); } catch { }
    }

    private static async Task SaveAsync(CatalogState state)
    {
        string json;
        lock (state.Lock)
        {
            json = JsonSerializer.Serialize(new
            {
                version = 2,
                termId = state.TermId,
                indexedAt = state.IndexedAt?.ToString("o"),
                complete = state.Complete,
                courses = state.Courses.Values.ToArray(),
                offerings = state.OfferingsByCourse.Values.SelectMany(x => x).ToArray()
            });
        }
        try { await AppPaths.WriteAtomicAsync(Path.Combine(AppPaths.Cache(state.ProfileKey, state.TermId), "catalog.json"), json); } catch { }
    }

    private static int Int(JsonElement node, string name) => node.ValueKind == JsonValueKind.Object && node.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.Number ? value.GetInt32() : 0;
}
