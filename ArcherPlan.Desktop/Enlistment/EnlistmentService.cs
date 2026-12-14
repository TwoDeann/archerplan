using System.Text.Json;
namespace ArcherPlan.Desktop.Enlistment;

/// <summary>Phase 0 stub so HOST can compile against the constructor. Replaced by the real engine.</summary>
internal sealed class EnlistmentService : IEnlistmentService
{
    private readonly PortalConnector _portal;
    public EnlistmentService(PortalConnector portal) { _portal = portal; }
    public event Action<string, object>? Event;
    public Task<JsonElement> GetWindowAsync(string termId, CancellationToken ct = default) => throw new NotImplementedException();
    public Task<JsonElement> GetSavedAsync(string termId, CancellationToken ct = default) => throw new NotImplementedException();
    public Task<JsonElement> PreviewAsync(string termId, IReadOnlyList<PlanItem> items, CancellationToken ct = default) => throw new NotImplementedException();
    public Task<JsonElement> SaveAsync(string termId, IReadOnlyList<PlanItem> items, CancellationToken ct = default) => throw new NotImplementedException();
    public JsonElement GetAutoJob(string termId) => throw new NotImplementedException();
    public Task<JsonElement> ArmAsync(string termId, IReadOnlyList<PlanItem> items, DateTimeOffset? opensAt, DateTimeOffset? closesAt) => throw new NotImplementedException();
    public Task DisarmAsync(string termId) => throw new NotImplementedException();
    public Task<JsonElement?> GetEnlistmentTermHintAsync(CancellationToken ct = default) => throw new NotImplementedException();
    internal void Raise(string type, object payload) => Event?.Invoke(type, payload);
    internal PortalConnector Portal => _portal;
}
