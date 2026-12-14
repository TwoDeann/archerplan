using System.Text.Json;
using ArcherPlan.Desktop.Enlistment;

namespace ArcherPlan.Desktop.Host;

/// <summary>
/// Resolves the CURRENT term (what the student is taking now) and the TARGET
/// term (what ArcherPlan plans and enlists for). v0.19 picked the first session
/// with id &gt;= current, i.e. the current term itself; that is why plans mixed
/// up "now" and "next".
/// </summary>
internal sealed class TermService
{
    private readonly PortalConnector _portal;
    private readonly IEnlistmentService _enlistment;
    private JsonElement? _cached;
    private string _cachedFor = "";
    private DateTimeOffset _cachedAt;
    private readonly SemaphoreSlim _gate = new(1, 1);

    public TermService(PortalConnector portal, IEnlistmentService enlistment) { _portal = portal; _enlistment = enlistment; }

    public sealed record Session(string Id, string Name, string Ay, int? StartYear, int? TermNumber, bool IsCurrent);

    public string CampusId { get; private set; } = "";

    public async Task<JsonElement> GetTermsAsync(bool force = false)
    {
        await _gate.WaitAsync();
        try
        {
            if (!force && _cached is { } cached && _cachedFor == _portal.ProfileName && DateTimeOffset.UtcNow - _cachedAt < TimeSpan.FromMinutes(3)) return cached;
            var raw = await _portal.RunTaskAsync("terms", null, 20000);
            if (!raw.TryGetProperty("ok", out var ok) || ok.ValueKind != JsonValueKind.True) return raw;
            var sessions = new List<Session>();
            foreach (var node in raw.GetProperty("sessions").EnumerateArray())
            {
                sessions.Add(new Session(
                    Str(node, "id"), Str(node, "name"), Str(node, "ay"),
                    node.TryGetProperty("startYear", out var y) && y.ValueKind == JsonValueKind.Number ? y.GetInt32() : null,
                    node.TryGetProperty("termNumber", out var t) && t.ValueKind == JsonValueKind.Number ? t.GetInt32() : null,
                    node.TryGetProperty("isCurrent", out var c) && c.ValueKind == JsonValueKind.True));
            }
            string? hint = null;
            try
            {
                var hintNode = await _enlistment.GetEnlistmentTermHintAsync();
                if (hintNode is { ValueKind: JsonValueKind.String } h) hint = h.GetString();
            }
            catch { }
            var resolved = Resolve(sessions, hint);
            var campus = raw.TryGetProperty("campus", out var campusNode) && campusNode.ValueKind == JsonValueKind.Object ? campusNode.Clone() : JsonSerializer.SerializeToElement(new { id = "", name = "" });
            CampusId = Str(campus, "id");
            var result = JsonSerializer.SerializeToElement(new
            {
                ok = true,
                campus,
                current = resolved.Current is null ? null : ToTerm(resolved.Current),
                target = resolved.Target is null ? null : new { id = resolved.Target.Id, name = resolved.Target.Name, ay = resolved.Target.Ay, termNumber = resolved.Target.TermNumber, isCurrent = resolved.Target.IsCurrent, source = resolved.Source },
                available = resolved.Ordered.Select(ToTerm).ToArray()
            });
            _cached = result; _cachedAt = DateTimeOffset.UtcNow; _cachedFor = _portal.ProfileName;
            return result;
        }
        finally { _gate.Release(); }
    }

    private static object ToTerm(Session s) => new { id = s.Id, name = s.Name, ay = s.Ay, termNumber = s.TermNumber, isCurrent = s.IsCurrent };

    public sealed record Resolution(Session? Current, Session? Target, string Source, IReadOnlyList<Session> Ordered);

    /// <summary>Pure resolution logic (unit tested).</summary>
    public static Resolution Resolve(IReadOnlyList<Session> sessions, string? enlistmentHint)
    {
        var ordered = sessions.OrderBy(s => s, Comparer<Session>.Create(Compare)).ToList();
        var current = ordered.FirstOrDefault(s => s.IsCurrent);
        if (!string.IsNullOrWhiteSpace(enlistmentHint))
        {
            var hinted = ordered.FirstOrDefault(s => s.Id == enlistmentHint);
            if (hinted is not null) return new Resolution(current, hinted, "enlistment", ordered);
        }
        if (current is not null)
        {
            var index = ordered.IndexOf(current);
            var next = index >= 0 && index + 1 < ordered.Count ? ordered[index + 1] : null;
            if (next is not null) return new Resolution(current, next, "next-after-current", ordered);
            return new Resolution(current, current, "current-only", ordered);
        }
        return new Resolution(null, ordered.LastOrDefault(), "latest", ordered);
    }

    public static int Compare(Session a, Session b)
    {
        if (a.StartYear is int ay && b.StartYear is int by && a.TermNumber is int at && b.TermNumber is int bt)
        {
            var byYear = ay.CompareTo(by);
            return byYear != 0 ? byYear : at.CompareTo(bt);
        }
        var aId = long.TryParse(a.Id, out var ai) ? ai : long.MaxValue;
        var bId = long.TryParse(b.Id, out var bi) ? bi : long.MaxValue;
        var byId = aId.CompareTo(bId);
        return byId != 0 ? byId : string.CompareOrdinal(a.Name, b.Name);
    }

    internal static string Str(JsonElement node, string name) => node.ValueKind == JsonValueKind.Object && node.TryGetProperty(name, out var value) ? (value.ValueKind == JsonValueKind.String ? value.GetString() ?? "" : value.ValueKind is JsonValueKind.Number ? value.GetRawText() : "") : "";
}
