using System.Text.Json;
using ArcherPlan.Desktop.Enlistment;
using ArcherPlan.Desktop.Host;
using Xunit;
using S = ArcherPlan.Desktop.Host.TermService.Session;

namespace ArcherPlan.Engine.Tests;

public class TermResolutionTests
{
    private static readonly List<S> Sessions = new()
    {
        new("154", "AY 2025-2026 Term 3", "2025-2026", 2025, 3, false),
        new("155", "AY 2026-2027 Term 1", "2026-2027", 2026, 1, true),
        new("156", "AY 2026-2027 Term 2", "2026-2027", 2026, 2, false),
        new("157", "AY 2026-2027 Term 3", "2026-2027", 2026, 3, false),
    };

    [Fact]
    public void Target_is_the_term_after_current_not_current_itself()
    {
        var r = TermService.Resolve(Sessions, null);
        Assert.Equal("155", r.Current!.Id);
        Assert.Equal("156", r.Target!.Id);
        Assert.Equal("next-after-current", r.Source);
    }

    [Fact]
    public void Open_enlistment_term_wins_when_known()
    {
        var r = TermService.Resolve(Sessions, "157");
        Assert.Equal("157", r.Target!.Id);
        Assert.Equal("enlistment", r.Source);
    }

    [Fact]
    public void Academic_year_rollover_orders_by_year_then_term()
    {
        var list = new List<S>
        {
            new("200", "AY 2027-2028 Term 1", "2027-2028", 2027, 1, false),
            new("157", "AY 2026-2027 Term 3", "2026-2027", 2026, 3, true),
        };
        var r = TermService.Resolve(list, null);
        Assert.Equal("200", r.Target!.Id);
    }

    [Fact]
    public void Unknown_hint_falls_back_and_unparsed_names_use_ids()
    {
        var list = new List<S> { new("10", "Special", "", null, null, false), new("12", "Summer", "", null, null, true), new("14", "Next", "", null, null, false) };
        var r = TermService.Resolve(list, "999");
        Assert.Equal("14", r.Target!.Id);
    }

    [Fact]
    public void Plan_items_parse_with_backups()
    {
        var json = JsonDocument.Parse("[{\"courseCreationId\":\"1\",\"sectionCreationId\":\"2\",\"code\":\"X\",\"section\":\"S11\",\"backups\":[{\"sectionCreationId\":\"3\",\"section\":\"S12\"}]},{\"code\":\"bad\"}]").RootElement;
        var items = EnlistmentService.ParseItems(json);
        Assert.Single(items);
        Assert.Equal("3", items[0].Backups[0].SectionCreationId);
    }

    [Fact]
    public void Sse_frames_are_well_formed()
    {
        var frame = EventHub.Format("auto-enlist", new { phase = "armed" });
        Assert.StartsWith("event: auto-enlist\ndata: {", frame);
        Assert.EndsWith("\n\n", frame);
    }
}
