using System.Collections.Concurrent;
using System.Diagnostics;
using System.Text.Json;
using ArcherPlan.Desktop.Host;

namespace ArcherPlan.Desktop.Enlistment;

/// <summary>
/// Enlistment window detection, saved-class reading, Save &amp; Next, and the
/// auto-enlist job. Timing runs here in native code, not in UI timers, so it
/// keeps working while ArcherPlan is hidden in the tray.
///
/// Speed path (see docs/rework/PORTAL_PROTOCOL.md):
///  * detection = one in-page POST /Enlistment_V2/GetAllDropDown/ every ~350 ms
///    around the opening time (no page reloads while waiting);
///  * the moment it reports an active rule: one reload of the enlistment page,
///    then PortalScripts/enlist-save.js selects every planned section (or its
///    first non-full backup) and presses Save &amp; Next. Archers Hub builds the
///    request itself, so already-saved classes are kept and the portal's own
///    validation runs. Final Submit is blocked inside the page.
/// </summary>
internal sealed class EnlistmentService : IEnlistmentService
{
    private readonly PortalConnector _portal;
    private readonly ConcurrentDictionary<string, AutoJob> _jobs = new();
    private readonly SemaphoreSlim _saveGate = new(1, 1);
    private ProbeResult? _lastProbe;
    private DateTimeOffset _lastProbeAt;
    private long _serverOffsetMs;
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web) { WriteIndented = false };

    public EnlistmentService(PortalConnector portal) { _portal = portal; }

    public event Action<string, object>? Event;
    private void Raise(string type, object payload) { try { Event?.Invoke(type, payload); } catch { } }
    private void Log(string message, string level = "info") => Raise("log", new { level, message, at = DateTimeOffset.Now });

    public long ServerOffsetMs => Interlocked.Read(ref _serverOffsetMs);
    private DateTimeOffset ServerNow => DateTimeOffset.UtcNow.AddMilliseconds(ServerOffsetMs);

    // ------------------------------------------------------------------ probe

    internal sealed record ProbeResult(bool Ok, bool Open, string TermId, string Status, string Message, JsonElement Raw, DateTimeOffset At);

    private async Task<ProbeResult> ProbeAsync(int timeoutMs = 10000, int maxAgeMs = 0)
    {
        if (maxAgeMs > 0 && _lastProbe is { } recent && (DateTimeOffset.UtcNow - _lastProbeAt).TotalMilliseconds < maxAgeMs) return recent;
        var sent = DateTimeOffset.UtcNow;
        var raw = await _portal.RunTaskAsync("enlist-probe", new { timeoutMs }, timeoutMs + 3000);
        var received = DateTimeOffset.UtcNow;
        var ok = raw.TryGetProperty("ok", out var okNode) && okNode.ValueKind == JsonValueKind.True;
        var result = new ProbeResult(ok, ok && raw.TryGetProperty("open", out var open) && open.ValueKind == JsonValueKind.True, TermService.Str(raw, "termId"),
            ok ? "ok" : TermService.Str(raw, "status"), TermService.Str(raw, "message"), raw, received);
        if (ok && DateTimeOffset.TryParse(TermService.Str(raw, "serverDate"), out var serverDate))
        {
            // The Date header has 1 s resolution: compare it with the request midpoint.
            var midpoint = sent + (received - sent) / 2;
            var offset = (long)(serverDate - midpoint).TotalMilliseconds + 500;
            Interlocked.Exchange(ref _serverOffsetMs, Math.Abs(offset) < 6 * 3600_000 ? offset : 0);
        }
        _lastProbe = result; _lastProbeAt = received;
        return result;
    }

    public async Task<JsonElement?> GetEnlistmentTermHintAsync(CancellationToken ct = default)
    {
        if (!_portal.IsConnected) return null;
        var probe = await ProbeAsync(8000, maxAgeMs: 30000);
        return probe.Ok && !string.IsNullOrEmpty(probe.TermId) ? JsonSerializer.SerializeToElement(probe.TermId) : null;
    }

    public async Task<JsonElement> GetWindowAsync(string termId, CancellationToken ct = default)
    {
        var probe = await ProbeAsync(10000, maxAgeMs: 4000);
        if (!probe.Ok) return Problem(probe.Status, probe.Message);
        var raw = probe.Raw;
        var otherTerm = probe.Open && !string.IsNullOrEmpty(probe.TermId) && !string.IsNullOrEmpty(termId) && probe.TermId != termId;
        return JsonSerializer.SerializeToElement(new
        {
            ok = true,
            state = otherTerm ? "open-other-term" : probe.Open ? "open" : "not-open",
            termId,
            portalTermId = probe.TermId,
            source = "portal",
            serverOffsetMs = ServerOffsetMs,
            maxCredits = Prop(raw, "maxCredits"),
            minCredits = Prop(raw, "minCredits"),
            slotName = TermService.Str(raw, "slotName"),
            blockers = Prop(raw, "blockers"),
            checkedAt = probe.At.ToLocalTime().ToString("o")
        }, Json);
    }

    public async Task<JsonElement> GetSavedAsync(string termId, CancellationToken ct = default)
    {
        var probe = await ProbeAsync(10000, maxAgeMs: 3000);
        if (!probe.Ok) return Problem(probe.Status, probe.Message);
        // Archers Hub only labels its saved list with a term while an activity is
        // open (or after a save). An unlabelled list can be the CURRENT term's
        // classes, so it is never shown as next-term classes.
        var verified = !string.IsNullOrEmpty(probe.TermId) && probe.TermId == termId;
        var items = verified && probe.Raw.TryGetProperty("registered", out var registered) ? registered : JsonSerializer.SerializeToElement(Array.Empty<object>());
        return JsonSerializer.SerializeToElement(new
        {
            ok = true,
            termId,
            authoritative = verified && probe.Raw.TryGetProperty("registeredAuthoritative", out var auth) && auth.ValueKind == JsonValueKind.True,
            termVerified = verified,
            note = verified ? "" : string.IsNullOrEmpty(probe.TermId) ? "Archers Hub shows saved classes for this term once your enlistment opens." : "Archers Hub's saved list belongs to a different term.",
            items,
            checkedAt = probe.At.ToLocalTime().ToString("o")
        }, Json);
    }

    // ----------------------------------------------------------- save / preview

    public async Task<JsonElement> PreviewAsync(string termId, IReadOnlyList<PlanItem> items, CancellationToken ct = default)
    {
        var window = await ProbeAsync(10000, maxAgeMs: 3000);
        if (!window.Ok) return Problem(window.Status, window.Message);
        if (!window.Open)
            return JsonSerializer.SerializeToElement(new { ok = true, status = "window-not-open", termId, live = false, message = "Archers Hub has not opened enlistment for you yet. ArcherPlan checks every class live the moment it opens." }, Json);
        if (!string.IsNullOrEmpty(window.TermId) && window.TermId != termId) return Problem("term-mismatch", "Archers Hub is enlisting for a different term than this plan.");
        await _saveGate.WaitAsync(ct);
        try
        {
            await _portal.GoToAsync(PortalConnector.EnlistmentUrl);
            return await _portal.RunTaskAsync("enlist-save", new { termId, items = ToArgs(items), dryRun = true }, 60000);
        }
        finally { _saveGate.Release(); }
    }

    public async Task<JsonElement> SaveAsync(string termId, IReadOnlyList<PlanItem> items, EnlistChange? change = null, CancellationToken ct = default)
    {
        var removing = change?.Remove.Count ?? 0;
        if (items.Count == 0 && removing == 0) return Problem("empty-plan", "Nothing to change.");
        // Removing or re-sectioning an enlisted class needs the list the student reviewed.
        if ((removing > 0 || items.Any(i => i.Change)) && change?.Expect.ValueKind != JsonValueKind.Array)
            return Problem("review-required", "Review your enlisted classes before changing them.");
        await _saveGate.WaitAsync(ct);
        try { return await SaveCoreAsync(termId, items, "manual", change); }
        finally { _saveGate.Release(); }
    }

    private async Task<JsonElement> SaveCoreAsync(string termId, IReadOnlyList<PlanItem> items, string reason, EnlistChange? change = null)
    {
        // Auto-enlist runs unattended: it may only add classes.
        var addOnly = reason == "auto";
        if (addOnly) items = items.Select(i => i with { Change = false }).ToList();
        var watch = Stopwatch.StartNew();
        var skip = new List<string>();
        JsonElement result = default;
        for (var attempt = 1; attempt <= 3; attempt++)
        {
            // A page loaded before the window opened keeps its closed state, so
            // every attempt starts from a fresh load of the enlistment page.
            await _portal.GoToAsync(PortalConnector.EnlistmentUrl, forceReload: true);
            result = await _portal.RunTaskAsync("enlist-save", new
            {
                termId, items = ToArgs(items), skip, allowPartial = true, addOnly,
                remove = addOnly ? Array.Empty<string>() : change?.Remove.ToArray() ?? Array.Empty<string>(),
                expect = !addOnly && change?.Expect.ValueKind == JsonValueKind.Array ? change.Expect : (JsonElement?)null
            }, 90000);
            var status = TermService.Str(result, "status");
            Log($"Save & Next attempt {attempt}: {status} ({watch.ElapsedMilliseconds} ms)");
            if (status == "saved") break;
            if (status == "section-full")
            {
                // Skip the sections that were just tried; the page then falls
                // through to each course's next backup section.
                if (result.TryGetProperty("results", out var rows) && rows.ValueKind == JsonValueKind.Array)
                    foreach (var row in rows.EnumerateArray())
                    {
                        var id = TermService.Str(row, "courseCreationId"); var section = TermService.Str(row, "sectionCreationId");
                        if (id.Length > 0 && section.Length > 0) skip.Add(id + "|" + section);
                    }
                if (items.Any(i => i.Backups.Count > 0)) continue;
                break;
            }
            // Retry only when nothing could have reached Archers Hub. A timeout after the
            // request was sent is safe to retry too: the next attempt re-reads the enlisted
            // list, and with a reviewed list any difference stops it ("enlisted-changed").
            if (status is "page-not-ready" or "step2-unavailable" or "save-timeout" or "script-failed" or "request-timeout" or "enlisted-unknown") continue;
            break;
        }
        var ok = result.TryGetProperty("ok", out var okNode) && okNode.ValueKind == JsonValueKind.True;
        var status2 = TermService.Str(result, "status");
        if (ok || status2 is "enlisted-changed" or "blocked-unsafe")
        {
            _lastProbe = null;
            _ = Task.Run(async () => { try { var saved = await GetSavedAsync(termId); Raise("enlistment-saved", saved); } catch { } });
        }
        if (status2 == "blocked-unsafe") Log("ArcherPlan stopped a save that would have changed classes you didn't confirm.", "error");
        return Merge(result, new Dictionary<string, object?> { ["totalElapsedMs"] = watch.ElapsedMilliseconds, ["path"] = "page", ["reason"] = reason });
    }

    // --------------------------------------------------------------- auto job

    internal sealed class AutoJob
    {
        public string ProfileKey { get; set; } = "";
        public string TermId { get; set; } = "";
        public List<PlanItem> Items { get; set; } = new();
        public DateTimeOffset? OpensAt { get; set; }
        public DateTimeOffset? ClosesAt { get; set; }
        public string Phase { get; set; } = "armed";
        public string Message { get; set; } = "";
        public int Attempts { get; set; }
        public DateTimeOffset ArmedAt { get; set; } = DateTimeOffset.Now;
        public DateTimeOffset? DetectedOpenAt { get; set; }
        public DateTimeOffset? FinishedAt { get; set; }
        public long? OpenToSavedMs { get; set; }
        public JsonElement? Result { get; set; }
        public CancellationTokenSource Cancel { get; } = new();
    }

    private string JobKey(string termId) => _portal.ProfileName + "|" + termId;

    public JsonElement GetAutoJob(string termId)
    {
        _jobs.TryGetValue(JobKey(termId), out var job);
        job ??= LoadJob(_portal.ProfileName, termId);
        return JsonSerializer.SerializeToElement(new { ok = true, armed = job is not null && IsActive(job.Phase), job = job is null ? null : Snapshot(job) }, Json);
    }

    public async Task<JsonElement> ArmAsync(string termId, IReadOnlyList<PlanItem> items, DateTimeOffset? opensAt, DateTimeOffset? closesAt)
    {
        if (items.Count == 0) return Problem("empty-plan", "Add classes to the plan before arming auto-enlist.");
        if (_jobs.TryRemove(JobKey(termId), out var previous)) previous.Cancel.Cancel();
        var job = new AutoJob
        {
            ProfileKey = _portal.ProfileName, TermId = termId, Items = items.Select(i => i with { Change = false }).ToList(), OpensAt = opensAt, ClosesAt = closesAt, Phase = "armed",
            Message = opensAt is null ? "Watching Archers Hub for your enlistment window." : "Armed. ArcherPlan starts checking just before the window opens."
        };
        _jobs[JobKey(termId)] = job;
        await PersistAsync(job);
        Publish(job);
        _ = Task.Run(() => RunJobAsync(job));
        return JsonSerializer.SerializeToElement(new { ok = true, job = Snapshot(job) }, Json);
    }

    public async Task DisarmAsync(string termId)
    {
        if (_jobs.TryRemove(JobKey(termId), out var job))
        {
            job.Cancel.Cancel();
            job.Phase = "disarmed"; job.Message = "Auto-enlist is off."; job.FinishedAt = DateTimeOffset.Now;
            await PersistAsync(job);
            Publish(job);
            return;
        }
        var stored = LoadJob(_portal.ProfileName, termId);
        if (stored is not null) { stored.Phase = "disarmed"; stored.Message = "Auto-enlist is off."; await PersistAsync(stored); Publish(stored); }
    }

    /// <summary>Re-arm persisted jobs for the active account after a restart.</summary>
    public void ResumeJobs()
    {
        try
        {
            var dir = AppPaths.Jobs(_portal.ProfileName);
            if (!Directory.Exists(dir)) return;
            foreach (var file in Directory.GetFiles(dir, "*.json"))
            {
                var job = ReadJobFile(file);
                if (job is null || !IsActive(job.Phase) || _jobs.ContainsKey(JobKey(job.TermId))) continue;
                if (job.ClosesAt is { } closes && ServerNow > closes) { job.Phase = "failed"; job.Message = "The enlistment window closed while ArcherPlan was not running."; _ = PersistAsync(job); continue; }
                job.Phase = "armed"; job.Message = "Re-armed after ArcherPlan restarted.";
                _jobs[JobKey(job.TermId)] = job;
                Publish(job);
                _ = Task.Run(() => RunJobAsync(job));
            }
        }
        catch { }
    }

    /// <summary>True while a job is about to fire or is saving; restarting now could cost the student a slot.</summary>
    public bool IsCritical => _jobs.Values.Any(j => j.Phase is "warming" or "polling" or "submitting" or "retrying"
        || (j.Phase == "armed" && j.OpensAt is { } opens && opens - ServerNow < TimeSpan.FromMinutes(15)));

    private static bool IsActive(string phase) => phase is "armed" or "warming" or "polling" or "submitting" or "retrying";

    private async Task RunJobAsync(AutoJob job)
    {
        var token = job.Cancel.Token;
        var lastKeepAlive = DateTimeOffset.MinValue;
        var warmed = false;
        DateTimeOffset? pollStarted = null;
        try
        {
            while (!token.IsCancellationRequested)
            {
                if (!string.Equals(_portal.ProfileName, job.ProfileKey, StringComparison.Ordinal))
                {
                    SetPhase(job, "armed", "Waiting: switch back to the account this job belongs to.");
                    await Task.Delay(5000, token);
                    continue;
                }
                var now = ServerNow;
                if (job.ClosesAt is { } closes && now > closes) { await Finish(job, "failed", "The enlistment window closed before it opened for your account."); return; }
                TimeSpan? untilOpen = job.OpensAt is { } opens ? opens - now : null;

                // Far away: sleep, and keep the session alive every few minutes.
                if (untilOpen is { } far && far > TimeSpan.FromSeconds(90))
                {
                    if (now - lastKeepAlive > TimeSpan.FromMinutes(far > TimeSpan.FromMinutes(20) ? 8 : 3))
                    {
                        lastKeepAlive = now;
                        var probe = await ProbeAsync(10000);
                        if (!probe.Ok && probe.Status == "authentication-required")
                        {
                            SetPhase(job, "armed", "Your Archers Hub session ended. Sign in again so auto-enlist can run.");
                            Raise("attention", new { kind = "signed-out", termId = job.TermId, message = "Sign in to Archers Hub again: auto-enlist is armed." });
                        }
                        else if (probe.Open && (probe.TermId == job.TermId || probe.TermId.Length == 0)) { await SubmitAsync(job, now); return; }
                        else SetPhase(job, "armed", "Armed. ArcherPlan starts checking just before the window opens.");
                    }
                    var nap = far - TimeSpan.FromSeconds(85);
                    await Task.Delay(TimeSpan.FromMilliseconds(Math.Clamp(nap.TotalMilliseconds, 1000, 60000)), token);
                    continue;
                }

                // Close: load the enlistment page once so scripts and cookies are hot.
                if (untilOpen is { } near && near > TimeSpan.FromSeconds(4))
                {
                    if (!warmed)
                    {
                        SetPhase(job, "warming", "Getting the enlistment page ready.");
                        await _portal.GoToAsync(PortalConnector.EnlistmentUrl, forceReload: true);
                        var probe = await ProbeAsync(8000);
                        warmed = true;
                        if (!probe.Ok && probe.Status == "authentication-required")
                            Raise("attention", new { kind = "signed-out", termId = job.TermId, message = "Sign in to Archers Hub now: enlistment opens in about a minute." });
                        if (probe.Open && (probe.TermId == job.TermId || probe.TermId.Length == 0)) { await SubmitAsync(job, ServerNow); return; }
                    }
                    var wait = near - TimeSpan.FromSeconds(3.5);
                    await Task.Delay(TimeSpan.FromMilliseconds(Math.Clamp(wait.TotalMilliseconds, 50, 5000)), token);
                    continue;
                }

                // Polling.
                pollStarted ??= now;
                if (job.Phase != "polling") SetPhase(job, "polling", "Checking Archers Hub for the window to open.");
                var check = await ProbeAsync(6000);
                if (check.Ok && check.Open)
                {
                    if (!string.IsNullOrEmpty(check.TermId) && check.TermId != job.TermId) { await Finish(job, "failed", "Archers Hub opened enlistment for a different term than this plan."); return; }
                    await SubmitAsync(job, ServerNow);
                    return;
                }
                if (!check.Ok && check.Status == "authentication-required")
                {
                    SetPhase(job, "polling", "Your Archers Hub session ended. Sign in again now.");
                    Raise("attention", new { kind = "signed-out", termId = job.TermId, message = "Sign in to Archers Hub again: enlistment is opening." });
                    await Task.Delay(2000, token);
                    continue;
                }
                var pastOpen = job.OpensAt is { } o ? now - o : now - pollStarted.Value;
                var interval = job.OpensAt is null ? 4000 : pastOpen < TimeSpan.FromMinutes(3) ? 350 : pastOpen < TimeSpan.FromMinutes(20) ? 1500 : 5000;
                if (job.OpensAt is { } openTime && job.ClosesAt is null && now - openTime > TimeSpan.FromHours(6)) { await Finish(job, "failed", "Archers Hub did not open enlistment within 6 hours of the time you set."); return; }
                await Task.Delay(interval + Random.Shared.Next(0, 90), token);
            }
        }
        catch (OperationCanceledException) { }
        catch (Exception ex) { await Finish(job, "failed", "Auto-enlist stopped: " + ex.Message); }
    }

    private async Task SubmitAsync(AutoJob job, DateTimeOffset detectedAt)
    {
        job.DetectedOpenAt = detectedAt.ToLocalTime();
        SetPhase(job, "submitting", "Enlistment is open. Saving your classes now.");
        var watch = Stopwatch.StartNew();
        JsonElement result = default;
        await _saveGate.WaitAsync();
        try
        {
            for (var round = 1; round <= 3 && !job.Cancel.IsCancellationRequested; round++)
            {
                job.Attempts++;
                result = await SaveCoreAsync(job.TermId, job.Items, "auto");
                var status = TermService.Str(result, "status");
                if (status == "saved") break;
                if (status is "window-closed" or "page-not-ready" or "step2-unavailable" or "save-timeout" or "request-timeout")
                {
                    SetPhase(job, "retrying", "Archers Hub is still opening. Retrying.");
                    await Task.Delay(round * 700);
                    continue;
                }
                break;
            }
        }
        finally { _saveGate.Release(); }
        job.OpenToSavedMs = watch.ElapsedMilliseconds;
        job.Result = result;
        var ok = result.TryGetProperty("ok", out var okNode) && okNode.ValueKind == JsonValueKind.True;
        var message = TermService.Str(result, "message");
        await Finish(job, ok ? "done" : "failed", ok
            ? $"Saved through Save & Next {watch.Elapsed.TotalSeconds:0.0}s after the window opened. Review and Final Submit in Archers Hub yourself."
            : (message.Length > 0 ? message : "Archers Hub did not accept the save."));
    }

    private async Task Finish(AutoJob job, string phase, string message)
    {
        job.Phase = phase; job.Message = message; job.FinishedAt = DateTimeOffset.Now;
        _jobs.TryRemove(JobKey(job.TermId), out _);
        await PersistAsync(job);
        Publish(job);
        Log(message, phase == "done" ? "success" : "error");
    }

    private void SetPhase(AutoJob job, string phase, string message)
    {
        if (job.Phase == phase && job.Message == message) return;
        job.Phase = phase; job.Message = message;
        _ = PersistAsync(job);
        Publish(job);
    }

    private void Publish(AutoJob job) => Raise("auto-enlist", Snapshot(job));

    private object Snapshot(AutoJob job) => new
    {
        termId = job.TermId,
        profileKey = job.ProfileKey,
        items = job.Items.Select(i => new { courseCreationId = i.CourseCreationId, sectionCreationId = i.SectionCreationId, code = i.Code, section = i.Section, backups = i.Backups.Select(b => new { sectionCreationId = b.SectionCreationId, section = b.Section }) }),
        opensAt = job.OpensAt?.ToOffset(TimeSpan.FromHours(8)).ToString("o"),
        closesAt = job.ClosesAt?.ToOffset(TimeSpan.FromHours(8)).ToString("o"),
        phase = job.Phase,
        message = job.Message,
        attempts = job.Attempts,
        armedAt = job.ArmedAt.ToString("o"),
        detectedOpenAt = job.DetectedOpenAt?.ToString("o"),
        finishedAt = job.FinishedAt?.ToString("o"),
        openToSavedMs = job.OpenToSavedMs,
        results = job.Result is { } r && r.ValueKind == JsonValueKind.Object && r.TryGetProperty("results", out var rows) ? rows : (JsonElement?)null,
        serverOffsetMs = ServerOffsetMs
    };

    private async Task PersistAsync(AutoJob job)
    {
        try { await AppPaths.WriteAtomicAsync(Path.Combine(AppPaths.Jobs(job.ProfileKey), AppPaths.Safe(job.TermId) + ".json"), JsonSerializer.Serialize(Snapshot(job), Json)); } catch { }
    }

    private static AutoJob? LoadJob(string profileKey, string termId) => ReadJobFile(Path.Combine(AppPaths.Jobs(profileKey), AppPaths.Safe(termId) + ".json"));

    private static AutoJob? ReadJobFile(string path)
    {
        if (AppPaths.ReadJson(path) is not { } node) return null;
        try
        {
            var job = new AutoJob
            {
                ProfileKey = TermService.Str(node, "profileKey"),
                TermId = TermService.Str(node, "termId"),
                Phase = TermService.Str(node, "phase"),
                Message = TermService.Str(node, "message"),
                OpensAt = DateTimeOffset.TryParse(TermService.Str(node, "opensAt"), out var o) ? o : null,
                ClosesAt = DateTimeOffset.TryParse(TermService.Str(node, "closesAt"), out var c) ? c : null,
                FinishedAt = DateTimeOffset.TryParse(TermService.Str(node, "finishedAt"), out var f) ? f : null,
                ArmedAt = DateTimeOffset.TryParse(TermService.Str(node, "armedAt"), out var a) ? a : DateTimeOffset.Now
            };
            if (node.TryGetProperty("items", out var items)) job.Items = ParseItems(items);
            return job;
        }
        catch { return null; }
    }

    // ---------------------------------------------------------------- helpers

    public static List<PlanItem> ParseItems(JsonElement items)
    {
        var list = new List<PlanItem>();
        if (items.ValueKind != JsonValueKind.Array) return list;
        foreach (var item in items.EnumerateArray())
        {
            var backups = new List<BackupSection>();
            if (item.TryGetProperty("backups", out var b) && b.ValueKind == JsonValueKind.Array)
                foreach (var backup in b.EnumerateArray()) backups.Add(new BackupSection(TermService.Str(backup, "sectionCreationId"), TermService.Str(backup, "section")));
            var change = item.TryGetProperty("change", out var c) && c.ValueKind == JsonValueKind.True;
            var plan = new PlanItem(TermService.Str(item, "courseCreationId"), TermService.Str(item, "sectionCreationId"), TermService.Str(item, "code"), TermService.Str(item, "section"), backups, change);
            if (plan.CourseCreationId.Length > 0 && (plan.SectionCreationId.Length > 0 || plan.Section.Length > 0)) list.Add(plan);
        }
        return list;
    }

    private static object ToArgs(IReadOnlyList<PlanItem> items) => items.Select(i => new
    {
        courseCreationId = i.CourseCreationId,
        sectionCreationId = i.SectionCreationId,
        code = i.Code,
        section = i.Section,
        change = i.Change,
        backups = i.Backups.Select(b => new { sectionCreationId = b.SectionCreationId, section = b.Section })
    }).ToArray();

    private static JsonElement Problem(string status, string message) => JsonSerializer.SerializeToElement(new { ok = false, status = string.IsNullOrEmpty(status) ? "request-failed" : status, message = string.IsNullOrEmpty(message) ? "Archers Hub could not be reached." : message });

    private static object? Prop(JsonElement node, string name) => node.ValueKind == JsonValueKind.Object && node.TryGetProperty(name, out var value) ? value.Clone() : null;

    private static JsonElement Merge(JsonElement source, Dictionary<string, object?> extra)
    {
        var dict = new Dictionary<string, object?>();
        if (source.ValueKind == JsonValueKind.Object) foreach (var p in source.EnumerateObject()) dict[p.Name] = p.Value.Clone();
        foreach (var (k, v) in extra) dict[k] = v;
        return JsonSerializer.SerializeToElement(dict, Json);
    }
}
