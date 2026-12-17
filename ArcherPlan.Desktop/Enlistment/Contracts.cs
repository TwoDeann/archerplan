using System.Text.Json;
namespace ArcherPlan.Desktop.Enlistment;

public sealed record BackupSection(string SectionCreationId, string Section);
/// <param name="Change">True only when the student confirmed moving an already-enlisted course to this section.</param>
public sealed record PlanItem(string CourseCreationId, string SectionCreationId, string Code, string Section, IReadOnlyList<BackupSection> Backups, bool Change = false);

/// <summary>A reviewed change: courses to remove, and the enlisted list the student saw (any difference stops the save).</summary>
public sealed record EnlistChange(IReadOnlyList<string> Remove, JsonElement Expect);

public interface IEnlistmentService
{
    Task<JsonElement> GetWindowAsync(string termId, CancellationToken ct = default);   // BRIDGE_API GET /api/enlistment/window
    Task<JsonElement> GetSavedAsync(string termId, CancellationToken ct = default);    // GET /api/enlistment/saved
    Task<JsonElement> PreviewAsync(string termId, IReadOnlyList<PlanItem> items, CancellationToken ct = default); // POST preview
    Task<JsonElement> SaveAsync(string termId, IReadOnlyList<PlanItem> items, EnlistChange? change = null, CancellationToken ct = default);    // POST save
    JsonElement GetAutoJob(string termId);                                               // GET /api/enlistment/auto
    Task<JsonElement> ArmAsync(string termId, IReadOnlyList<PlanItem> items, DateTimeOffset? opensAt, DateTimeOffset? closesAt);
    Task DisarmAsync(string termId);
    Task<JsonElement?> GetEnlistmentTermHintAsync(CancellationToken ct = default);       // academic session of the active/announced enlistment activity, if the portal exposes it
    event Action<string, object>? Event;                                                 // ("auto-enlist"|"enlistment-saved"|"window"|"log", payload)
}
