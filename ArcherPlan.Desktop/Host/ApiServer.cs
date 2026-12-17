using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using ArcherPlan.Desktop.Enlistment;

namespace ArcherPlan.Desktop.Host;

/// <summary>
/// Loopback HTTP server for the web UI: static files + the bridge API
/// (docs/rework/BRIDGE_API.md). Every /api call needs the per-launch token
/// that is injected into index.html, and a loopback Host header, so other
/// local pages or programs cannot drive enlistment.
/// </summary>
internal sealed class ApiServer
{
    private readonly HttpListener _listener;
    private readonly string _root = AppContext.BaseDirectory;
    private readonly int _port;
    private readonly PortalConnector _portal;
    private readonly EnlistmentService _enlistment;
    private readonly TermService _terms;
    private readonly CatalogService _catalog;
    private readonly EventHub _events;
    private readonly ArcherEyeService _archerEye;
    private readonly ArcherBotClient _archerBot = new();
    private readonly HttpClient _http = new() { Timeout = TimeSpan.FromSeconds(20) };
    private readonly CancellationToken _shutdown;
    private readonly System.Collections.Concurrent.ConcurrentDictionary<string, JsonElement> _curriculum = new();
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    private readonly SemaphoreSlim _stateLock = new(1, 1);

    public string Token { get; } = Convert.ToHexString(RandomNumberGenerator.GetBytes(24)).ToLowerInvariant();
    public string Origin => $"http://127.0.0.1:{_port}";
    public EventHub Events => _events;
    /// <summary>Shows a Windows notification (title, message). Set by the window.</summary>
    public Action<string, string>? Notifier { get; set; }
    /// <summary>GitHub release checks + self-update. Set by the window.</summary>
    public UpdateService? Updates { get; set; }

    public ApiServer(HttpListener listener, int port, PortalConnector portal, EnlistmentService enlistment, TermService terms, CatalogService catalog, EventHub events, CancellationToken shutdown)
    {
        _listener = listener; _port = port; _portal = portal; _enlistment = enlistment; _terms = terms; _catalog = catalog; _events = events; _shutdown = shutdown;
        _archerEye = new ArcherEyeService(events);
    }

    public static (HttpListener Listener, int Port)? TryBind()
    {
        for (var port = 4173; port <= 4193; port++)
        {
            var listener = new HttpListener();
            listener.Prefixes.Add($"http://127.0.0.1:{port}/");
            try { listener.Start(); return (listener, port); }
            catch (HttpListenerException) { listener.Close(); }
        }
        return null;
    }

    public async Task RunAsync()
    {
        while (!_shutdown.IsCancellationRequested)
        {
            HttpListenerContext context;
            try { context = await _listener.GetContextAsync(); }
            catch when (_shutdown.IsCancellationRequested) { break; }
            catch { continue; }
            _ = Task.Run(() => HandleAsync(context));
        }
    }

    private async Task HandleAsync(HttpListenerContext context)
    {
        try
        {
            var host = context.Request.Headers["Host"] ?? "";
            if (host != $"127.0.0.1:{_port}" && host != $"localhost:{_port}") { await Status(context, 403, "Bad host"); return; }
            var path = context.Request.Url?.AbsolutePath ?? "/";
            if (!path.StartsWith("/api/", StringComparison.OrdinalIgnoreCase)) { await ServeFileAsync(context, path); return; }
            context.Response.Headers["Cache-Control"] = "no-store";
            if (path.Equals("/api/events", StringComparison.OrdinalIgnoreCase))
            {
                if (context.Request.QueryString["token"] != Token) { await Status(context, 403, "Bad token"); return; }
                await _events.AcceptAsync(context, _shutdown);
                return;
            }
            if (context.Request.Headers["X-ArcherPlan-Token"] != Token) { await Status(context, 403, "Bad token"); return; }
            var body = context.Request.HasEntityBody ? await new StreamReader(context.Request.InputStream, Encoding.UTF8).ReadToEndAsync() : "";
            await RouteAsync(context, path.ToLowerInvariant(), body);
        }
        catch (Exception ex)
        {
            try { await WriteAsync(context, new { ok = false, status = "host-error", message = ex.Message }, 500); } catch { }
        }
    }

    private async Task RouteAsync(HttpListenerContext context, string path, string body)
    {
        var q = context.Request.QueryString;
        var method = context.Request.HttpMethod.ToUpperInvariant();
        JsonElement input = default;
        if (body.Length > 0) { try { input = JsonDocument.Parse(body).RootElement.Clone(); } catch { await WriteAsync(context, new { ok = false, status = "bad-json", message = "Request body is not valid JSON." }, 400); return; } }
        string Arg(string name) => input.ValueKind == JsonValueKind.Object ? TermService.Str(input, name) : "";
        string Term() => (q["term"] ?? Arg("term")).Trim();

        if (path.StartsWith("/api/enlistment") && (body.Contains("IS_FINAL_CONFIRM", StringComparison.OrdinalIgnoreCase) || body.Contains("\"finalize\"", StringComparison.OrdinalIgnoreCase)))
        {
            await WriteAsync(context, new { ok = false, status = "final-submit-blocked", message = "ArcherPlan only uses Save & Next. Final Submit is something you do yourself in Archers Hub." });
            return;
        }

        switch (path)
        {
            case "/api/health":
                await WriteAsync(context, new { ok = true, version = Program.Version, mode = "desktop", sse = _events.ClientCount });
                return;

            case "/api/session":
                await WriteAsync(context, new { ok = true, connected = _portal.IsConnected, account = _portal.IsConnected ? new { id = _portal.AccountId, name = _portal.AccountName, profileKey = _portal.ProfileName } : null, profiles = Profiles.Load() });
                return;
            case "/api/session/sign-in":
                await _portal.OpenAsync("dashboard", autoCloseAfterSignIn: true);
                await WriteAsync(context, new { ok = true });
                return;
            case "/api/session/add-account":
                await _portal.AddAccountAsync();
                await WriteAsync(context, new { ok = true });
                return;
            case "/api/session/select":
                await _portal.SelectAccountAsync(Arg("profileKey"));
                _enlistment.ResumeJobs();
                await WriteAsync(context, new { ok = true });
                return;
            case "/api/session/sign-out":
                await _portal.SignOutAsync();
                await WriteAsync(context, new { ok = true });
                return;
            case "/api/session/forget":
                Profiles.Remove(Arg("profileKey"));
                await WriteAsync(context, new { ok = true, profiles = Profiles.Load() });
                return;
            case "/api/portal/open":
                await _portal.OpenAsync(Arg("page") is { Length: > 0 } page ? page : "dashboard");
                await WriteAsync(context, new { ok = true });
                return;

            case "/api/terms":
                if (!_portal.IsConnected) { await WriteAsync(context, SignedOut()); return; }
                await WriteAsync(context, await _terms.GetTermsAsync(q["force"] == "1"));
                return;

            case "/api/curriculum":
            {
                if (!_portal.IsConnected) { await WriteAsync(context, SignedOut()); return; }
                var key = _portal.ProfileName;
                if (q["force"] != "1" && _curriculum.TryGetValue(key, out var cached)) { await WriteAsync(context, cached); return; }
                var result = await _portal.RunTaskAsync("curriculum", new { studentId = _portal.AccountId }, 45000);
                if (result.TryGetProperty("ok", out var ok) && ok.ValueKind == JsonValueKind.True) _curriculum[key] = result;
                await WriteAsync(context, result);
                return;
            }

            case "/api/catalog":
                if (Term().Length == 0) { await WriteAsync(context, Bad("term-required", "term is required")); return; }
                await WriteAsync(context, _catalog.Get(Term()));
                return;
            case "/api/catalog/index":
            {
                if (!_portal.IsConnected) { await WriteAsync(context, SignedOut()); return; }
                var courseIds = input.ValueKind == JsonValueKind.Object && input.TryGetProperty("courseIds", out var ids) && ids.ValueKind == JsonValueKind.Array ? ids.EnumerateArray().Select(x => x.GetString() ?? "").Where(x => x.Length > 0).ToList() : null;
                var priority = input.ValueKind == JsonValueKind.Object && input.TryGetProperty("priority", out var pr) && pr.ValueKind == JsonValueKind.Array ? pr.EnumerateArray().Select(x => x.GetString() ?? "").Where(x => x.Length > 0).ToList() : null;
                var force = input.ValueKind == JsonValueKind.Object && input.TryGetProperty("force", out var f) && f.ValueKind == JsonValueKind.True;
                await WriteAsync(context, await _catalog.StartIndexAsync(Term(), courseIds, priority, force));
                return;
            }
            case "/api/catalog/course":
                if (!_portal.IsConnected && q["fresh"] == "1") { await WriteAsync(context, SignedOut()); return; }
                await WriteAsync(context, await _catalog.GetCourseAsync(Term(), q["course"] ?? "", q["fresh"] == "1"));
                return;
            case "/api/catalog/refresh":
            {
                // Live slots for a handful of courses in one round trip (watchlist checks).
                if (!_portal.IsConnected) { await WriteAsync(context, SignedOut()); return; }
                var ids = input.ValueKind == JsonValueKind.Object && input.TryGetProperty("courseIds", out var list) && list.ValueKind == JsonValueKind.Array ? list.EnumerateArray().Select(x => x.GetString() ?? "").Where(x => x.Length > 0).Distinct().Take(80).ToList() : new List<string>();
                await WriteAsync(context, await _catalog.RefreshCoursesAsync(Term(), ids));
                return;
            }
            case "/api/cache/clear":
                _catalog.Clear();
                _curriculum.Clear();
                await WriteAsync(context, new { ok = true });
                return;

            case "/api/enlistment/window":
                if (!_portal.IsConnected) { await WriteAsync(context, SignedOut()); return; }
                await WriteAsync(context, await _enlistment.GetWindowAsync(Term()));
                return;
            case "/api/enlistment/saved":
                if (!_portal.IsConnected) { await WriteAsync(context, SignedOut()); return; }
                await WriteAsync(context, await _enlistment.GetSavedAsync(Term()));
                return;
            case "/api/enlistment/preview":
                if (!_portal.IsConnected) { await WriteAsync(context, SignedOut()); return; }
                await WriteAsync(context, await _enlistment.PreviewAsync(Term(), Items(input)));
                return;
            case "/api/enlistment/save":
                if (method != "POST") { await WriteAsync(context, Bad("method", "POST required"), 405); return; }
                if (!(input.ValueKind == JsonValueKind.Object && input.TryGetProperty("confirm", out var confirm) && confirm.ValueKind == JsonValueKind.True)) { await WriteAsync(context, Bad("confirm-required", "Confirm the save first.")); return; }
                if (!_portal.IsConnected) { await WriteAsync(context, SignedOut()); return; }
                var remove = new List<string>();
                if (input.TryGetProperty("remove", out var removeNode) && removeNode.ValueKind == JsonValueKind.Array)
                    foreach (var id in removeNode.EnumerateArray()) if (id.ValueKind is JsonValueKind.String or JsonValueKind.Number && id.ToString() is { Length: > 0 } text) remove.Add(text);
                var expect = input.TryGetProperty("expect", out var expectNode) && expectNode.ValueKind == JsonValueKind.Array ? expectNode.Clone() : default;
                await WriteAsync(context, await _enlistment.SaveAsync(Term(), Items(input), remove.Count > 0 || expect.ValueKind == JsonValueKind.Array ? new EnlistChange(remove, expect) : null));
                return;
            case "/api/enlistment/auto":
                await WriteAsync(context, _enlistment.GetAutoJob(Term()));
                return;
            case "/api/enlistment/auto/arm":
            {
                if (Term().Length == 0) { await WriteAsync(context, Bad("term-required", "term is required")); return; }
                DateTimeOffset? opens = DateTimeOffset.TryParse(Arg("opensAt"), out var o) ? o : null;
                DateTimeOffset? closes = DateTimeOffset.TryParse(Arg("closesAt"), out var c) ? c : null;
                await WriteAsync(context, await _enlistment.ArmAsync(Term(), Items(input), opens, closes));
                return;
            }
            case "/api/enlistment/auto/disarm":
                await _enlistment.DisarmAsync(Term());
                await WriteAsync(context, new { ok = true });
                return;

            case "/api/storage":
            {
                // Disk copy of the UI's plans and settings, so they survive a port change
                // (localStorage is per origin) or a WebView2 cache reset.
                var file = Path.Combine(AppPaths.Root, "ui-state.json");
                if (method == "POST")
                {
                    if (input.ValueKind != JsonValueKind.Object || body.Length > 8_000_000) { await WriteAsync(context, Bad("bad-state", "Expected a state object under 8 MB.")); return; }
                    await _stateLock.WaitAsync();
                    try { await AppPaths.WriteAtomicAsync(file, body); }
                    finally { _stateLock.Release(); }
                    await WriteAsync(context, new { ok = true });
                }
                else await WriteAsync(context, new { ok = true, state = AppPaths.ReadJson(file) });
                return;
            }

            case "/api/archereye":
                await WriteAsync(context, await _archerEye.GetAsync(q["refresh"] == "1"));
                return;

            case "/api/update":
                await WriteAsync(context, UpdateResult(Updates?.Current));
                return;
            case "/api/update/check":
                await WriteAsync(context, UpdateResult(Updates is null ? null : await Updates.CheckAsync()));
                return;
            case "/api/update/install":
                await WriteAsync(context, UpdateResult(Updates?.Install()));
                return;

            case "/api/archerbot":
                if (method != "POST") { await WriteAsync(context, Bad("post-only", "Use POST."), 405); return; }
                await WriteAsync(context, await _archerBot.AskAsync(input, _shutdown));
                return;

            case "/api/notify":
                Notifier?.Invoke(Arg("title"), Arg("message"));
                await WriteAsync(context, new { ok = Notifier is not null });
                return;

            case "/api/discord/test":
            case "/api/discord/notify":
                await DiscordAsync(context, input);
                return;

            case "/api/flowchart/parse":
                try
                {
                    var bytes = Convert.FromBase64String(Arg("data"));
                    var known = new List<string>();
                    if (_curriculum.TryGetValue(_portal.ProfileName, out var cur) && cur.TryGetProperty("courses", out var courses))
                        foreach (var course in courses.EnumerateArray()) { var code = TermService.Str(course, "code"); if (code.Length > 0) known.Add(code); }
                    await WriteAsync(context, await FlowchartParser.ParseAsync(bytes, Arg("fileName") is { Length: > 0 } n ? n : "flowchart", known));
                }
                catch (Exception ex) { await WriteAsync(context, new { ok = false, status = "flowchart-parse-failed", message = ex.Message, codes = Array.Empty<string>() }); }
                return;
        }
        await WriteAsync(context, new { ok = false, status = "not-found", message = "Unknown API route" }, 404);
    }

    private static object UpdateResult(UpdateService.Status? status) =>
        status is null ? new { ok = false, status = "updates-unavailable", message = "Updates aren't available in this build." } : new { ok = true, update = status };

    private async Task DiscordAsync(HttpListenerContext context, JsonElement input)
    {
        var webhook = TermService.Str(input, "webhookUrl");
        if (string.IsNullOrWhiteSpace(webhook) || !(webhook.StartsWith("https://discord.com/api/webhooks/", StringComparison.OrdinalIgnoreCase) || webhook.StartsWith("https://discordapp.com/api/webhooks/", StringComparison.OrdinalIgnoreCase)))
        {
            await WriteAsync(context, Bad("webhook-required", "Paste a Discord webhook URL that starts with https://discord.com/api/webhooks/"));
            return;
        }
        var outbound = new Dictionary<string, object?> { ["content"] = TermService.Str(input, "content") is { Length: > 0 } content ? content : "ArcherPlan is connected." };
        if (input.TryGetProperty("embeds", out var embeds) && embeds.ValueKind == JsonValueKind.Array) outbound["embeds"] = embeds.Clone();
        if (input.TryGetProperty("allowed_mentions", out var mentions) && mentions.ValueKind == JsonValueKind.Object) outbound["allowed_mentions"] = mentions.Clone();
        try
        {
            using var response = await _http.PostAsync(webhook, new StringContent(JsonSerializer.Serialize(outbound), Encoding.UTF8, "application/json"));
            await WriteAsync(context, new { ok = response.IsSuccessStatusCode, status = (int)response.StatusCode, message = response.IsSuccessStatusCode ? "" : "Discord rejected the message." });
        }
        catch (Exception ex) { await WriteAsync(context, new { ok = false, status = "discord-unreachable", message = ex.Message }); }
    }

    private static List<PlanItem> Items(JsonElement input) => input.ValueKind == JsonValueKind.Object && input.TryGetProperty("items", out var items) ? EnlistmentService.ParseItems(items) : new();
    private static object SignedOut() => new { ok = false, status = "authentication-required", message = "Sign in to Archers Hub first." };
    private static object Bad(string status, string message) => new { ok = false, status, message };

    private async Task ServeFileAsync(HttpListenerContext context, string requestPath)
    {
        var relative = Uri.UnescapeDataString(requestPath.TrimStart('/')).Replace('/', Path.DirectorySeparatorChar);
        if (string.IsNullOrWhiteSpace(relative)) relative = "index.html";
        var file = Path.GetFullPath(Path.Combine(_root, relative));
        if (!file.StartsWith(_root, StringComparison.OrdinalIgnoreCase) || !File.Exists(file) || relative.StartsWith("dev", StringComparison.OrdinalIgnoreCase))
        {
            await Status(context, 404, "Not found");
            return;
        }
        var extension = Path.GetExtension(file).ToLowerInvariant();
        context.Response.ContentType = extension switch
        {
            ".html" => "text/html; charset=utf-8",
            ".js" or ".mjs" => "text/javascript; charset=utf-8",
            ".css" => "text/css; charset=utf-8",
            ".json" => "application/json; charset=utf-8",
            ".svg" => "image/svg+xml",
            ".png" => "image/png",
            ".webp" => "image/webp",
            ".ico" => "image/x-icon",
            ".woff2" => "font/woff2",
            ".woff" => "font/woff",
            _ => "application/octet-stream"
        };
        context.Response.Headers["Cache-Control"] = extension is ".woff2" or ".woff" or ".png" or ".ico" or ".webp" ? "max-age=86400" : "no-cache";
        context.Response.Headers["X-Content-Type-Options"] = "nosniff";
        byte[] bytes;
        if (extension == ".html")
        {
            var html = await File.ReadAllTextAsync(file);
            html = html.Replace("</head>", $"<meta name=\"archerplan-token\" content=\"{Token}\" /></head>", StringComparison.OrdinalIgnoreCase);
            bytes = Encoding.UTF8.GetBytes(html);
        }
        else bytes = await File.ReadAllBytesAsync(file);
        context.Response.ContentLength64 = bytes.Length;
        await context.Response.OutputStream.WriteAsync(bytes);
        context.Response.Close();
    }

    private static Task Status(HttpListenerContext context, int code, string message) => WriteAsync(context, new { ok = false, status = code, message }, code);

    private static async Task WriteAsync(HttpListenerContext context, object body, int status = 200)
    {
        var json = body is JsonElement element ? element.GetRawText() : JsonSerializer.Serialize(body, Json);
        var bytes = Encoding.UTF8.GetBytes(json);
        context.Response.StatusCode = status;
        context.Response.ContentType = "application/json; charset=utf-8";
        context.Response.ContentLength64 = bytes.Length;
        await context.Response.OutputStream.WriteAsync(bytes);
        context.Response.Close();
    }
}

/// <summary>Accounts that have signed in on this PC (profile key + name), for the switcher.</summary>
internal static class Profiles
{
    private static string File_ => Path.Combine(AppPaths.Root, "profiles.json");
    private static readonly object Lock = new();

    public static object[] Load()
    {
        lock (Lock)
        {
            if (AppPaths.ReadJson(File_) is not { ValueKind: JsonValueKind.Array } list) return Array.Empty<object>();
            return list.EnumerateArray().Select(p => (object)new { profileKey = TermService.Str(p, "profileKey"), id = TermService.Str(p, "id"), name = TermService.Str(p, "name") }).ToArray();
        }
    }

    public static void Remember(string profileKey, string id, string name)
    {
        if (string.IsNullOrWhiteSpace(id) || id == "dlsu-student") return;
        lock (Lock)
        {
            var current = (AppPaths.ReadJson(File_) is { ValueKind: JsonValueKind.Array } list ? list.EnumerateArray().Select(p => (Key: TermService.Str(p, "profileKey"), Id: TermService.Str(p, "id"), Name: TermService.Str(p, "name"))).ToList() : new());
            current.RemoveAll(p => p.Key == profileKey || p.Id == id);
            current.Insert(0, (profileKey, id, name));
            var json = JsonSerializer.Serialize(current.Take(8).Select(p => new { profileKey = p.Key, id = p.Id, name = p.Name }));
            Directory.CreateDirectory(AppPaths.Root);
            File.WriteAllText(File_, json);
        }
    }

    public static void Remove(string profileKey)
    {
        lock (Lock)
        {
            if (AppPaths.ReadJson(File_) is not { ValueKind: JsonValueKind.Array } list) return;
            var json = JsonSerializer.Serialize(list.EnumerateArray().Where(p => TermService.Str(p, "profileKey") != profileKey).Select(p => new { profileKey = TermService.Str(p, "profileKey"), id = TermService.Str(p, "id"), name = TermService.Str(p, "name") }));
            File.WriteAllText(File_, json);
        }
    }
}
