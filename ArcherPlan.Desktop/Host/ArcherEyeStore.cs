using System.Collections.Concurrent;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace ArcherPlan.Desktop.Host;

/// <summary>Professor review signals pushed by the optional browser bridge (kept from v0.19).</summary>
internal sealed class ArcherEyeStore
{
    private readonly ConcurrentDictionary<string, JsonElement> _byProfessor = new(StringComparer.OrdinalIgnoreCase);

    public void Store(JsonElement record)
    {
        var professor = TermService.Str(record, "professorName");
        if (string.IsNullOrWhiteSpace(professor)) professor = TermService.Str(record, "professor");
        professor = Normalize(professor);
        if (!string.IsNullOrWhiteSpace(professor)) _byProfessor[professor] = record.TryGetProperty("stats", out var stats) ? stats.Clone() : record.Clone();
    }

    public object Lookup(string requested)
    {
        var professor = Normalize(requested);
        var matchedName = professor;
        JsonElement live = default;
        var found = !string.IsNullOrWhiteSpace(professor) && _byProfessor.TryGetValue(professor, out live);
        var matchMode = found ? "exact" : "";
        if (!found)
        {
            var ranked = _byProfessor.Select(entry => new { Entry = entry, Score = IdentityScore(entry.Key, professor) }).Where(item => item.Score > 0).OrderByDescending(item => item.Score).FirstOrDefault();
            if (ranked is not null) { matchedName = ranked.Entry.Key; live = ranked.Entry.Value; found = true; matchMode = ranked.Score > 100 ? "last-name-first-name" : "last-name-unique"; }
        }
        return found
            ? new { live = true, source = "ArcherEye bridge", professor, matchedName, matchMode, stats = (object)live }
            : new { live = false, source = "ArcherEye", professor, matchedName = "", matchMode = "", stats = (object)new { again = "—", attainable = "—", leniency = "—", workload = "—", reviews = 0 } };
    }

    private static string Normalize(string value) => string.Join(" ", (value ?? "").Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries));
    private static string[] Tokens(string value) => Regex.Matches((value ?? "").ToUpperInvariant(), @"[A-ZÀ-ÖØ-Ý]+(?:'[A-ZÀ-ÖØ-Ý]+)?").Select(m => m.Value).Where(v => v.Length > 1).Distinct(StringComparer.OrdinalIgnoreCase).ToArray();

    private static IEnumerable<(string Last, string[] Given)> Candidates(string value)
    {
        var normalized = Normalize(value).ToUpperInvariant();
        var tokens = Tokens(normalized);
        if (tokens.Length == 0) yield break;
        var comma = normalized.IndexOf(',');
        if (comma >= 0) { yield return (Regex.Replace(normalized[..comma].Trim(), @"[^A-ZÀ-ÖØ-Ý'-]", ""), Tokens(normalized[(comma + 1)..])); yield break; }
        yield return (tokens[^1], tokens[..^1]);
        if (tokens.Length > 1) yield return (tokens[0], tokens[1..]);
    }

    private static int IdentityScore(string left, string right)
    {
        var best = 0;
        foreach (var a in Candidates(left)) foreach (var b in Candidates(right))
        {
            if (string.IsNullOrWhiteSpace(a.Last) || !a.Last.Equals(b.Last, StringComparison.OrdinalIgnoreCase)) continue;
            best = Math.Max(best, 100 + a.Given.Intersect(b.Given, StringComparer.OrdinalIgnoreCase).Count() * 10);
        }
        return best;
    }
}
