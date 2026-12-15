using System.Text.Json;
using ArcherPlan.Desktop.Host;
using Xunit;

namespace ArcherPlan.Engine.Tests;

public class ArcherEyeServiceTests
{
    /// <summary>Live check against ArcherEye's public RPC. Opt in with ARCHERPLAN_NETWORK_TESTS=1.</summary>
    [Fact]
    public async Task MirrorsEveryPublicReviewWithRatingColumns()
    {
        if (Environment.GetEnvironmentVariable("ARCHERPLAN_NETWORK_TESTS") != "1") return;
        var service = new ArcherEyeService(new EventHub());
        var result = JsonSerializer.SerializeToElement(await service.GetAsync(refresh: true));
        Assert.True(result.GetProperty("ok").GetBoolean(), result.ToString());
        var rows = result.GetProperty("rows");
        Assert.True(rows.GetArrayLength() > 500, $"only {rows.GetArrayLength()} rows");
        var first = rows[0];
        foreach (var column in new[] { "review_id", "professor_id", "prof_last_name", "prof_first_name", "retakability", "workload" })
            Assert.True(first.TryGetProperty(column, out _), $"missing {column}");
        Assert.False(first.TryGetProperty("content_html", out _), "review text should not be downloaded");
        var ids = rows.EnumerateArray().Select(r => r.GetProperty("review_id").GetString()).ToList();
        Assert.Equal(ids.Count, ids.Distinct().Count());
    }
}
