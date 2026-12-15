using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace ArcherPlan.Desktop.Host;

/// <summary>
/// Forwards ArcherBot questions to the archerbot Supabase Edge Function, which
/// holds the model key. The app only ships the project's publishable key (safe
/// to be public) and a random per-install id used for rate limiting.
/// </summary>
internal sealed class ArcherBotClient
{
    // Public by design: Supabase publishable keys are meant to ship in apps.
    private const string FunctionUrl = "https://yaopqemgjttfznqqomij.supabase.co/functions/v1/archerbot";
    private const string PublishableKey = "sb_publishable_B4TxjTEaYPfTMKIC3gNXtw_FBxVAg4G";
    private const int MaxMessages = 8;
    private const int MaxMessageChars = 1200; // assistant turns carry a short summary of their result
    private const int MaxContextChars = 8000;

    private readonly HttpClient _http = new() { Timeout = TimeSpan.FromSeconds(30) };
    private readonly Lazy<string> _installId = new(LoadInstallId);

    public ArcherBotClient()
    {
        _http.DefaultRequestHeaders.UserAgent.ParseAdd($"ArcherPlan/{Program.Version}");
    }

    private static string InstallIdPath => Path.Combine(AppPaths.Root, "install-id");

    private static string LoadInstallId()
    {
        try
        {
            if (File.Exists(InstallIdPath))
            {
                var existing = File.ReadAllText(InstallIdPath).Trim();
                if (existing.Length is >= 8 and <= 64 && existing.All(c => char.IsAsciiLetterOrDigit(c) || c == '-')) return existing;
            }
            var id = Guid.NewGuid().ToString("D");
            Directory.CreateDirectory(AppPaths.Root);
            File.WriteAllText(InstallIdPath, id);
            return id;
        }
        catch { return Convert.ToHexString(RandomNumberGenerator.GetBytes(16)).ToLowerInvariant(); }
    }

    /// <summary>
    /// input: { mode: "command", messages: [{ role, content }], context } |
    ///        { mode: "search", queries: string[] } | { mode: "answer", question, chunkIds: int[] }.
    /// Returns the function's JSON (or an error object).
    /// </summary>
    public async Task<object> AskAsync(JsonElement input, CancellationToken cancellation)
    {
        var mode = input.ValueKind == JsonValueKind.Object ? TermService.Str(input, "mode") : "";
        object payload;
        if (mode == "search")
        {
            var queries = new List<string>();
            if (input.TryGetProperty("queries", out var qs) && qs.ValueKind == JsonValueKind.Array)
                foreach (var q in qs.EnumerateArray().Take(3))
                    if (q.ValueKind == JsonValueKind.String && q.GetString() is { Length: >= 3 } text) queries.Add(text.Length > 120 ? text[..120] : text);
            if (queries.Count == 0) return new { ok = false, status = "bad-request", message = "Nothing to search for." };
            payload = new { installId = _installId.Value, mode, queries };
        }
        else if (mode == "answer")
        {
            var question = TermService.Str(input, "question");
            if (question.Length > 600) question = question[..600];
            var ids = new List<int>();
            if (input.TryGetProperty("chunkIds", out var list) && list.ValueKind == JsonValueKind.Array)
                foreach (var id in list.EnumerateArray().Take(6))
                    if (id.ValueKind == JsonValueKind.Number && id.TryGetInt32(out var n) && n > 0) ids.Add(n);
            if (question.Length == 0 || ids.Count == 0) return new { ok = false, status = "bad-request", message = "Nothing to answer." };
            payload = new { installId = _installId.Value, mode, question, chunkIds = ids };
        }
        else
        {
            var messages = new List<object>();
            if (input.ValueKind == JsonValueKind.Object && input.TryGetProperty("messages", out var list) && list.ValueKind == JsonValueKind.Array)
            {
                foreach (var m in list.EnumerateArray().TakeLast(MaxMessages))
                {
                    var role = TermService.Str(m, "role");
                    var content = TermService.Str(m, "content");
                    if ((role == "user" || role == "assistant") && content.Length > 0)
                        messages.Add(new { role, content = content.Length > MaxMessageChars ? content[..MaxMessageChars] : content });
                }
            }
            if (messages.Count == 0) return new { ok = false, status = "bad-request", message = "Ask something first." };
            var context = input.ValueKind == JsonValueKind.Object ? TermService.Str(input, "context") : "";
            if (context.Length > MaxContextChars) context = context[..MaxContextChars];
            payload = new { installId = _installId.Value, mode = "command", messages, context };
        }

        using var request = new HttpRequestMessage(HttpMethod.Post, FunctionUrl)
        {
            Content = new StringContent(JsonSerializer.Serialize(payload), Encoding.UTF8, "application/json")
        };
        request.Headers.Add("apikey", PublishableKey);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", PublishableKey);
        try
        {
            using var response = await _http.SendAsync(request, cancellation);
            var text = await response.Content.ReadAsStringAsync(cancellation);
            try
            {
                using var doc = JsonDocument.Parse(text);
                if (doc.RootElement.ValueKind == JsonValueKind.Object && doc.RootElement.TryGetProperty("ok", out _)) return doc.RootElement.Clone();
            }
            catch (JsonException) { }
            return new { ok = false, status = $"http-{(int)response.StatusCode}", message = "ArcherBot couldn't answer just now. Try again in a moment." };
        }
        catch (TaskCanceledException) { return new { ok = false, status = "timeout", message = "ArcherBot took too long. Try again." }; }
        catch (HttpRequestException) { return new { ok = false, status = "offline", message = "ArcherBot needs an internet connection." }; }
    }
}
