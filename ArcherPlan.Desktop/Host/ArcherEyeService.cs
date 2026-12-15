using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;

namespace ArcherPlan.Desktop.Host;

/// <summary>
/// Local mirror of ArcherEye's public professor reviews. The whole set is small
/// (a few thousand rows), so it is fetched in one parallel batch, cached on disk
/// and refreshed in the background twice a day. The web UI does the per-name
/// matching locally, which makes ratings instant and keeps working offline.
/// </summary>
internal sealed class ArcherEyeService
{
    private const string Endpoint = "https://ddvjopekbvcynkechbzq.supabase.co/rest/v1/rpc/get_unified_reviews";
    private const string Columns = "review_id,professor_id,prof_first_name,prof_last_name,prof_tag,course_code,retakability,dl_attainable,lenient,workload,created_at";
    // ArcherEye's public (anon, read-only) client key, the same one its website ships.
    // Override with ARCHERPLAN_ARCHEREYE_KEY if it ever rotates.
    private const string PublicKey = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImRkdmpvcGVrYnZjeW5rZWNoYnpxIiwicm9sZSI6ImFub24iLCJpYXQiOjE3MDcxNzkzNDIsImV4cCI6MjAyMjc1NTM0Mn0._G9jnHN04ajgll0xzs5at0Nh1p9nO6xU_TcbBT29YcA";
    private const int PageSize = 100;
    private const int Parallel = 4;
    private const int MaxPages = 400;
    private static readonly TimeSpan StaleAfter = TimeSpan.FromHours(12);

    private readonly HttpClient _http = new() { Timeout = TimeSpan.FromSeconds(20) };
    private readonly EventHub _events;
    private readonly object _lock = new();
    private Snapshot? _snapshot;
    private Task<Snapshot?>? _sync;
    private DateTimeOffset _lastFailure = DateTimeOffset.MinValue;

    private sealed record Snapshot(DateTimeOffset SyncedAt, JsonElement Rows, int Count);

    public ArcherEyeService(EventHub events) { _events = events; }

    private static string CachePath => Path.Combine(AppPaths.Root, "archereye.json");
    private static string Key => Environment.GetEnvironmentVariable("ARCHERPLAN_ARCHEREYE_KEY") is { Length: > 20 } k ? k : PublicKey;

    /// <summary>Cached reviews right away; refreshes in the background when stale.</summary>
    public async Task<object> GetAsync(bool refresh)
    {
        var snap = Current();
        if (refresh || snap is null)
        {
            var fresh = await SyncAsync();
            snap = fresh ?? snap;
        }
        else if (DateTimeOffset.UtcNow - snap.SyncedAt > StaleAfter) _ = SyncAsync();
        if (snap is null) return new { ok = false, status = "archereye-unreachable", message = "Couldn't reach ArcherEye." };
        return new { ok = true, syncedAt = snap.SyncedAt.ToString("o"), count = snap.Count, rows = snap.Rows };
    }

    private Snapshot? Current()
    {
        lock (_lock)
        {
            if (_snapshot is not null) return _snapshot;
            try
            {
                if (AppPaths.ReadJson(CachePath) is { } node && node.TryGetProperty("rows", out var rows) && rows.ValueKind == JsonValueKind.Array
                    && DateTimeOffset.TryParse(TermService.Str(node, "syncedAt"), out var at))
                    _snapshot = new Snapshot(at, rows.Clone(), rows.GetArrayLength());
            }
            catch { }
            return _snapshot;
        }
    }

    /// <summary>One sync at a time; callers share the running one.</summary>
    private Task<Snapshot?> SyncAsync()
    {
        lock (_lock)
        {
            if (_sync is { IsCompleted: false }) return _sync;
            if (DateTimeOffset.UtcNow - _lastFailure < TimeSpan.FromMinutes(2)) return Task.FromResult<Snapshot?>(null);
            _sync = Task.Run(FetchAllAsync);
            return _sync;
        }
    }

    private async Task<Snapshot?> FetchAllAsync()
    {
        try
        {
            var seen = new HashSet<string>();
            var rows = new List<JsonElement>();
            var done = false;
            for (var start = 0; !done && start < MaxPages; start += Parallel)
            {
                var pages = await Task.WhenAll(Enumerable.Range(start, Parallel).Select(page => FetchPageAsync(page * PageSize)));
                foreach (var page in pages)
                {
                    foreach (var row in page)
                    {
                        var id = TermService.Str(row, "review_id");
                        if (id.Length == 0 || seen.Add(id)) rows.Add(row);
                    }
                    if (page.Count < PageSize) done = true;
                }
            }
            if (rows.Count == 0) throw new InvalidOperationException("ArcherEye returned no reviews.");
            var json = JsonSerializer.SerializeToElement(rows);
            var snap = new Snapshot(DateTimeOffset.UtcNow, json, rows.Count);
            lock (_lock) _snapshot = snap;
            await AppPaths.WriteAtomicAsync(CachePath, JsonSerializer.Serialize(new { syncedAt = snap.SyncedAt.ToString("o"), rows = json }));
            _events.Publish("archereye", new { syncedAt = snap.SyncedAt.ToString("o"), count = snap.Count });
            return snap;
        }
        catch (Exception ex)
        {
            _lastFailure = DateTimeOffset.UtcNow;
            _events.Publish("log", new { level = "warn", message = $"ArcherEye ratings didn't refresh: {ex.Message}", at = DateTimeOffset.Now });
            return null;
        }
    }

    private async Task<List<JsonElement>> FetchPageAsync(int offset)
    {
        var body = JsonSerializer.Serialize(new
        {
            p_fetch_type = "all", p_fetch_id = (string?)null, p_filter_course = "All Courses", p_filter_date = "All Time",
            p_search_query = "", p_sort_by = "created_at", p_sort_order = "ASC", p_limit = PageSize, p_offset = offset
        });
        using var request = new HttpRequestMessage(HttpMethod.Post, $"{Endpoint}?select={Columns}") { Content = new StringContent(body, Encoding.UTF8, "application/json") };
        request.Headers.Add("apikey", Key);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", Key);
        request.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
        using var response = await _http.SendAsync(request);
        if (!response.IsSuccessStatusCode) throw new HttpRequestException($"ArcherEye answered {(int)response.StatusCode}.");
        using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        return doc.RootElement.ValueKind == JsonValueKind.Array ? doc.RootElement.EnumerateArray().Select(e => e.Clone()).ToList() : new List<JsonElement>();
    }
}
