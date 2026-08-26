using System.Diagnostics;
using System.Net;
using System.Text;
using System.Text.Json;
using System.Collections.Concurrent;
using System.Runtime.InteropServices;
using System.Text.RegularExpressions;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace ArcherPlan.Desktop;

public sealed class Form1 : Form
{
    private readonly string _root = AppContext.BaseDirectory;
    private HttpListener? _listener;
    private readonly HttpClient _http = new();
    private readonly WebView2 _webView = new() { Dock = DockStyle.Fill };
    private readonly Panel _contentSurface = new() { BackColor = Color.FromArgb(3, 24, 20) };
    private readonly Panel _titleBar = new() { Height = 42, BackColor = Color.FromArgb(3, 45, 34) };
    private readonly NotifyIcon _trayIcon;
    private readonly CancellationTokenSource _shutdown = new();
    private readonly SemaphoreSlim _courseFinderGate = new(1, 1);
    private readonly ConcurrentDictionary<string, JsonElement> _archerEyeByProfessor = new(StringComparer.OrdinalIgnoreCase);
    private JsonElement? _latestCourseFinder;
    private JsonElement? _latestCurriculum;
    private readonly HashSet<string> _eligibleCourseCodes = new(StringComparer.OrdinalIgnoreCase);
    private PortalConnector? _portal;
    private CoreWebView2Environment? _environment;
    private string _enlistmentStatus = "window-unknown";
    private bool _quitRequested;
    private string _localAppOrigin = "http://127.0.0.1:4173";

    public Form1()
    {
        Text = Program.WindowTitle;
        MinimumSize = new Size(1120, 720);
        StartPosition = FormStartPosition.CenterScreen;
        BackColor = Color.FromArgb(4, 16, 15);
        FormBorderStyle = FormBorderStyle.None;
        Padding = new Padding(1);
        var iconPath = Path.Combine(AppContext.BaseDirectory, "assets", "dlsu-logo.ico");
        if (File.Exists(iconPath)) Icon = new Icon(iconPath);
        _trayIcon = new NotifyIcon { Icon = Icon ?? SystemIcons.Application, Text = "ArcherPlan — DLSU enlistment companion", Visible = true };
        var trayMenu = new ContextMenuStrip();
        trayMenu.Items.Add("Open ArcherPlan", null, (_, _) => RestoreFromTray());
        trayMenu.Items.Add(new ToolStripSeparator());
        trayMenu.Items.Add("Quit", null, (_, _) => QuitFromTray());
        _trayIcon.ContextMenuStrip = trayMenu;
        _trayIcon.DoubleClick += (_, _) => RestoreFromTray();
        _contentSurface.Controls.Add(_webView);
        Controls.Add(_contentSurface);
        BuildIntegratedTitleBar();
        Controls.Add(_titleBar);
        Resize += (_, _) => LayoutAppSurface();
        LayoutAppSurface();
        FormClosing += HandleFormClosing;
        Resize += (_, _) => { if (WindowState == FormWindowState.Minimized) HideToTray(); };
        Load += FormLoaded;
    }

    private void HideToTray()
    {
        Hide();
        ShowInTaskbar = false;
        _trayIcon.Visible = true;
    }

    private void RestoreFromTray()
    {
        ShowInTaskbar = true;
        Show();
        WindowState = FormWindowState.Normal;
        Activate();
    }

    private void QuitFromTray()
    {
        _quitRequested = true;
        _trayIcon.Visible = false;
        Close();
    }

    private void HandleFormClosing(object? sender, FormClosingEventArgs e)
    {
        if (!_quitRequested)
        {
            e.Cancel = true;
            HideToTray();
            return;
        }
        _trayIcon.Visible = false;
        _trayIcon.Dispose();
        _shutdown.Cancel();
        _listener?.Close();
        _portal?.Dispose();
    }

    protected override void WndProc(ref Message m)
    {
        if (m.Msg == Program.ShowExistingMessage)
        {
            RestoreFromTray();
            return;
        }

        base.WndProc(ref m);
    }

    private async void FormLoaded(object? sender, EventArgs e)
    {
        try
        {
            if (!TryStartLocalServer())
            {
                MessageBox.Show(this, "ArcherPlan could not reserve a local app port. Close the other ArcherPlan process, then try again.", "ArcherPlan startup error", MessageBoxButtons.OK, MessageBoxIcon.Error);
                return;
            }
            _ = Task.Run(() => ServeLoopAsync(_shutdown.Token));
            var userData = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "ArcherPlan", "WebView2");
            _environment = await CoreWebView2Environment.CreateAsync(null, userData);
            await _webView.EnsureCoreWebView2Async(_environment);
            _portal = new PortalConnector(this, _contentSurface, _environment);
            _portal.SessionChanged += session => PostToApp(new { type = "session-state", data = session });
            _webView.CoreWebView2.NewWindowRequested += HandleNewWindow;
            _webView.CoreWebView2.WebMessageReceived += HandleWebMessage;
            _webView.CoreWebView2.Settings.AreDefaultContextMenusEnabled = true;
            _webView.CoreWebView2.Settings.IsStatusBarEnabled = false;
            _webView.Source = new Uri($"{_localAppOrigin}/");
            await Task.Delay(450);
            await _portal.InitializeAsync();
        }
        catch (Exception ex)
        {
            MessageBox.Show(this, ex.Message, "ArcherPlan startup error", MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
    }

    private bool TryStartLocalServer()
    {
        for (var port = 4173; port <= 4183; port++)
        {
            var listener = new HttpListener();
            listener.Prefixes.Add($"http://127.0.0.1:{port}/");
            try
            {
                listener.Start();
                _listener = listener;
                _localAppOrigin = $"http://127.0.0.1:{port}";
                return true;
            }
            catch (HttpListenerException)
            {
                listener.Close();
            }
        }

        return false;
    }

    private async void HandleWebMessage(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        if (_portal is null) return;
        try
        {
            using var document = JsonDocument.Parse(e.WebMessageAsJson);
            var root = document.RootElement;
            var action = root.TryGetProperty("action", out var actionNode) ? actionNode.GetString() : "";
            if (action == "connect-hub")
            {
                var page = root.TryGetProperty("page", out var pageNode) ? pageNode.GetString() ?? "coursefinder" : "coursefinder";
                var autoClose = root.TryGetProperty("autoClose", out var autoCloseNode) && autoCloseNode.ValueKind == JsonValueKind.True;
                await _portal.OpenAsync(page, autoClose);
                PostToApp(new { type = "hub-connection", connected = _portal.IsConnected, account = new { id = _portal.AccountId, name = _portal.AccountName } });
                return;
            }
            if (action == "session-check")
            {
                var result = await _portal.GetSessionAsync();
                PostToApp(new { type = "session-state", data = result });
                return;
            }
            if (action == "switch-account")
            {
                await _portal.SwitchAccountAsync();
                return;
            }
            if (action == "add-account")
            {
                await _portal.AddAccountAsync();
                return;
            }
            if (action == "select-account")
            {
                var profileKey = root.TryGetProperty("profileKey", out var profileNode) ? profileNode.GetString() ?? "Default" : "Default";
                await _portal.SelectAccountAsync(profileKey);
                return;
            }
            if (action == "close-portal")
            {
                _portal.ClosePortal();
                return;
            }
            if (action == "curriculum-sync")
            {
                var result = await _portal.SyncCurriculumAsync();
                StoreCurriculum(result);
                PostToApp(new { type = "curriculum-result", data = result });
                return;
            }
            if (action == "course-search")
            {
                if (_latestCurriculum is null)
                {
                    var curriculum = await _portal.SyncCurriculumAsync();
                    StoreCurriculum(curriculum);
                    PostToApp(new { type = "curriculum-result", data = curriculum });
                }
                var query = root.TryGetProperty("query", out var queryNode) ? queryNode.GetString() ?? "" : "";
                var selectedCourseId = root.TryGetProperty("courseCreationId", out var courseIdNode) ? courseIdNode.GetString() ?? "" : "";
                var result = await _portal.SearchCoursesAsync(query, _eligibleCourseCodes, selectedCourseId);
                if (result.TryGetProperty("offerings", out var offerings)) _latestCourseFinder = offerings.Clone();
                PostToApp(new { type = "coursefinder-result", data = result });
                return;
            }
            if (action == "enlistment-submit" && root.TryGetProperty("plan", out var plan))
            {
                if (root.TryGetProperty("finalize", out var finalizeNode) && finalizeNode.ValueKind == JsonValueKind.True)
                {
                    PostToApp(new { type = "enlistment-result", data = new { ok = false, status = "final-submit-blocked", message = "ArcherPlan only uses Save & Next; Final Submit is disabled." } });
                    return;
                }
                var reconcile = root.TryGetProperty("reconcile", out var reconcileNode) && reconcileNode.ValueKind == JsonValueKind.True;
                var savedKeys = root.TryGetProperty("savedKeys", out var savedKeysNode) && savedKeysNode.ValueKind == JsonValueKind.Array ? savedKeysNode : (JsonElement?)null;
                var result = await _portal.SubmitPlanAsync(plan, reconcile, savedKeys);
                _enlistmentStatus = result.TryGetProperty("status", out var status) ? status.GetString() ?? "unknown" : "unknown";
                PostToApp(new { type = "enlistment-result", data = result });
                return;
            }
            if (action == "enlistment-sync")
            {
                var result = await _portal.SyncEnlistmentStatusAsync();
                PostToApp(new { type = "enlistment-status", data = result });
            }
        }
        catch (Exception ex)
        {
            PostToApp(new { type = "native-error", message = ex.Message });
        }
    }

    private void StoreCurriculum(JsonElement result)
    {
        _latestCurriculum = result.Clone();
        _eligibleCourseCodes.Clear();
        if (!result.TryGetProperty("courses", out var courses) || courses.ValueKind != JsonValueKind.Array) return;
        foreach (var course in courses.EnumerateArray())
        {
            if (course.TryGetProperty("eligible", out var eligible) && eligible.ValueKind == JsonValueKind.True && course.TryGetProperty("code", out var code))
            {
                var value = code.GetString();
                if (!string.IsNullOrWhiteSpace(value)) _eligibleCourseCodes.Add(value);
            }
        }
    }

    private void PostToApp(object message)
    {
        _webView.CoreWebView2?.PostWebMessageAsJson(JsonSerializer.Serialize(message));
    }

    private void HandleNewWindow(object? sender, CoreWebView2NewWindowRequestedEventArgs e)
    {
        e.Handled = true;
        try { Process.Start(new ProcessStartInfo(e.Uri) { UseShellExecute = true }); } catch { }
    }

    private async Task ServeLoopAsync(CancellationToken cancellationToken)
    {
        while (!cancellationToken.IsCancellationRequested)
        {
            HttpListenerContext? context = null;
            var listener = _listener;
            if (listener is null) break;
            try { context = await listener.GetContextAsync(); }
            catch when (cancellationToken.IsCancellationRequested) { break; }
            catch { continue; }
            _ = Task.Run(() => HandleRequestAsync(context), cancellationToken);
        }
    }

    private async Task HandleRequestAsync(HttpListenerContext context)
    {
        try
        {
            context.Response.Headers["Access-Control-Allow-Origin"] = "*";
            context.Response.Headers["Access-Control-Allow-Headers"] = "Content-Type";
            context.Response.Headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS";
            context.Response.Headers["Access-Control-Allow-Private-Network"] = "true";
            context.Response.Headers["Cache-Control"] = "no-store";
            if (context.Request.HttpMethod.Equals("OPTIONS", StringComparison.OrdinalIgnoreCase)) { context.Response.StatusCode = 204; context.Response.Close(); return; }
            var path = context.Request.Url?.AbsolutePath ?? "/";
            if (path.StartsWith("/api/", StringComparison.OrdinalIgnoreCase))
            {
                await HandleApiAsync(context, path);
                return;
            }
            await ServeFileAsync(context, path);
        }
        catch
        {
            context.Response.StatusCode = 500;
            context.Response.Close();
        }
    }

    private async Task HandleApiAsync(HttpListenerContext context, string path)
    {
        if (path.Equals("/api/health", StringComparison.OrdinalIgnoreCase))
        {
            await WriteJsonAsync(context, new { ok = true, app = "ArcherPlan Desktop", time = DateTimeOffset.UtcNow });
            return;
        }
        if (path.Equals("/api/dlsu/status", StringComparison.OrdinalIgnoreCase))
        {
            var openEnlistment = context.Request.QueryString["open"] is "1" or "true";
            var status = await InvokeOnUiAsync(async () => _portal is null
                ? JsonSerializer.SerializeToElement(new { available = false, connected = false, source = "DLSU Archers Hub", status = "connector-unavailable", message = "Desktop connector unavailable", timezone = "Asia/Manila" })
                : await _portal.GetEnlistmentAvailabilityAsync(openEnlistment));
            await WriteJsonAsync(context, status);
            return;
        }
        if (path.Equals("/api/dlsu/session", StringComparison.OrdinalIgnoreCase))
        {
            await WriteJsonAsync(context, new { connected = _portal?.IsConnected == true, status = _portal?.IsConnected == true ? "connected" : "signed-out", account = new { id = _portal?.AccountId ?? "", name = _portal?.AccountName ?? "", profileKey = _portal?.ProfileName ?? "Default" } });
            return;
        }
        if (path.Equals("/api/coursefinder/search", StringComparison.OrdinalIgnoreCase))
        {
            var query = context.Request.QueryString["q"] ?? "";
            var selectedCourseId = context.Request.QueryString["courseId"] ?? "";
            var detailsMode = context.Request.QueryString["details"] ?? "directory";
            var loadMatchingDetails = detailsMode.Equals("matching", StringComparison.OrdinalIgnoreCase);
            await _courseFinderGate.WaitAsync(_shutdown.Token);
            JsonElement result;
            try
            {
                result = await InvokeOnUiAsync(async () =>
                {
                    if (_portal is null) return JsonSerializer.SerializeToElement(new { ok = false, status = "connector-unavailable" });
                    if (_eligibleCourseCodes.Count == 0)
                    {
                        var curriculum = await _portal.SyncCurriculumAsync();
                        StoreCurriculum(curriculum);
                        PostToApp(new { type = "curriculum-result", data = curriculum });
                    }
                    var search = await _portal.SearchCoursesAsync(query, _eligibleCourseCodes, selectedCourseId, loadMatchingDetails);
                    if (search.TryGetProperty("offerings", out var offerings)) _latestCourseFinder = offerings.Clone();
                    return search;
                });
            }
            finally
            {
                _courseFinderGate.Release();
            }
            await WriteJsonAsync(context, result);
            return;
        }
        if (path.Equals("/api/curriculum/sync", StringComparison.OrdinalIgnoreCase))
        {
            var result = await InvokeOnUiAsync(async () =>
            {
                if (_portal is null) return JsonSerializer.SerializeToElement(new { ok = false, status = "connector-unavailable" });
                var curriculum = await _portal.SyncCurriculumAsync();
                StoreCurriculum(curriculum);
                return curriculum;
            });
            await WriteJsonAsync(context, result);
            return;
        }
        if (path.Equals("/api/coursefinder", StringComparison.OrdinalIgnoreCase))
        {
            if (_latestCourseFinder is { } live) await WriteJsonAsync(context, new { live = true, bridgeRequired = false, source = "Direct Archers Hub Course Finder", term = "incoming", offerings = live });
            else await WriteJsonAsync(context, new { live = false, bridgeRequired = true, source = "Archers Hub Course Finder", term = "incoming", offerings = Array.Empty<object>() });
            return;
        }
        if (path.Equals("/api/curriculum", StringComparison.OrdinalIgnoreCase))
        {
            if (_latestCurriculum is { } curriculum) await WriteJsonAsync(context, new { live = true, source = "Curriculum Progression", data = curriculum });
            else await WriteJsonAsync(context, new { live = false, source = "Curriculum Progression", data = new { courses = Array.Empty<object>() } });
            return;
        }
        if (path.Equals("/api/archereye", StringComparison.OrdinalIgnoreCase))
        {
            var professor = NormalizeProfessorName(context.Request.QueryString["professor"] ?? "");
            var matchedName = professor;
            JsonElement live = default;
            var found = !string.IsNullOrWhiteSpace(professor) && _archerEyeByProfessor.TryGetValue(professor, out live);
            var matchMode = found ? "exact" : "";
            if (!found)
            {
                var ranked = _archerEyeByProfessor.Select(entry => new { Entry = entry, Score = ProfessorIdentityScore(entry.Key, professor) }).Where(item => item.Score > 0).OrderByDescending(item => item.Score).ThenBy(item => item.Entry.Key, StringComparer.OrdinalIgnoreCase).FirstOrDefault();
                if (ranked is not null) { matchedName = ranked.Entry.Key; live = ranked.Entry.Value; found = true; matchMode = ranked.Score > 100 ? "last-name-first-name" : "last-name-unique"; }
            }
            if (!found)
            {
                var equivalent = _archerEyeByProfessor.FirstOrDefault(entry => ProfessorNamesEquivalent(entry.Key, professor));
                if (!string.IsNullOrWhiteSpace(equivalent.Key)) { matchedName = equivalent.Key; live = equivalent.Value; found = true; matchMode = "token-equivalent"; }
            }
            if (found) await WriteJsonAsync(context, new { live = true, bridgeRequired = false, source = "ArcherEye preserved-name bridge", professor, matchedName, matchMode, stats = live });
            else await WriteJsonAsync(context, new { live = false, bridgeRequired = true, source = "ArcherEye", professor, queryMode = "preserve-source-full-name", stats = new { again = "—", attainable = "—", leniency = "—", workload = "—", reviews = 0 } });
            return;
        }
        if (path.Equals("/api/flowchart/parse", StringComparison.OrdinalIgnoreCase))
        {
            try
            {
                using var document = await JsonDocument.ParseAsync(context.Request.InputStream);
                var encoded = document.RootElement.TryGetProperty("data", out var dataNode) ? dataNode.GetString() ?? "" : "";
                var fileName = document.RootElement.TryGetProperty("fileName", out var fileNode) ? fileNode.GetString() ?? "flowchart" : "flowchart";
                var bytes = Convert.FromBase64String(encoded);
                var knownCourseCodes = new List<string>();
                if (_latestCurriculum is { } latest && latest.TryGetProperty("courses", out var knownCourses) && knownCourses.ValueKind == JsonValueKind.Array)
                    foreach (var course in knownCourses.EnumerateArray()) if (course.TryGetProperty("code", out var code) && !string.IsNullOrWhiteSpace(code.GetString())) knownCourseCodes.Add(code.GetString()!);
                var parsed = await FlowchartParser.ParseAsync(bytes, fileName, knownCourseCodes);
                await WriteJsonAsync(context, parsed);
            }
            catch (Exception ex)
            {
                context.Response.StatusCode = 400;
                await WriteJsonAsync(context, new { ok = false, status = "flowchart-parse-failed", message = ex.Message, codes = Array.Empty<string>() });
            }
            return;
        }
        if (path.Equals("/api/bridge/archereye", StringComparison.OrdinalIgnoreCase) || path.Equals("/api/bridge/coursefinder", StringComparison.OrdinalIgnoreCase) || path.Equals("/api/bridge/curriculum", StringComparison.OrdinalIgnoreCase))
        {
            using var document = await JsonDocument.ParseAsync(context.Request.InputStream);
            if (path.EndsWith("archereye", StringComparison.OrdinalIgnoreCase))
            {
                if (document.RootElement.TryGetProperty("records", out var records) && records.ValueKind == JsonValueKind.Array)
                {
                    foreach (var record in records.EnumerateArray()) StoreArcherEyeRecord(record);
                }
                else StoreArcherEyeRecord(document.RootElement);
            }
            else if (path.EndsWith("curriculum", StringComparison.OrdinalIgnoreCase)) StoreCurriculum(document.RootElement);
            else if (document.RootElement.TryGetProperty("offerings", out var offerings)) _latestCourseFinder = offerings.Clone();
            await WriteJsonAsync(context, new { ok = true, receivedAt = DateTimeOffset.UtcNow });
            return;
        }
        if (path.Equals("/api/discord/test", StringComparison.OrdinalIgnoreCase) || path.Equals("/api/discord/notify", StringComparison.OrdinalIgnoreCase))
        {
            using var document = await JsonDocument.ParseAsync(context.Request.InputStream);
            var root = document.RootElement;
            var webhook = root.TryGetProperty("webhookUrl", out var url) ? url.GetString() : null;
            var content = root.TryGetProperty("content", out var message) ? message.GetString() : "ArcherPlan webhook connected.";
            if (string.IsNullOrWhiteSpace(webhook) || !webhook.StartsWith("https://discord.com/api/webhooks/", StringComparison.OrdinalIgnoreCase)) { context.Response.StatusCode = 400; await WriteJsonAsync(context, new { error = "A Discord webhook URL is required" }); return; }
            var outbound = new Dictionary<string, object?> { ["content"] = content };
            if (root.TryGetProperty("embeds", out var embeds) && embeds.ValueKind == JsonValueKind.Array) outbound["embeds"] = embeds.Clone();
            if (root.TryGetProperty("allowed_mentions", out var mentions) && mentions.ValueKind == JsonValueKind.Object) outbound["allowed_mentions"] = mentions.Clone();
            using var response = await _http.PostAsync(webhook, new StringContent(JsonSerializer.Serialize(outbound), Encoding.UTF8, "application/json"));
            context.Response.StatusCode = (int)response.StatusCode;
            await WriteJsonAsync(context, new { ok = response.IsSuccessStatusCode, status = (int)response.StatusCode });
            return;
        }
        context.Response.StatusCode = 404;
        await WriteJsonAsync(context, new { error = "Unknown API route" });
    }

    private async Task ServeFileAsync(HttpListenerContext context, string requestPath)
    {
        var relative = Uri.UnescapeDataString(requestPath.TrimStart('/')).Replace('/', Path.DirectorySeparatorChar);
        if (string.IsNullOrWhiteSpace(relative)) relative = "index.html";
        var file = Path.GetFullPath(Path.Combine(_root, relative));
        if (!file.StartsWith(_root, StringComparison.OrdinalIgnoreCase) || !File.Exists(file)) { context.Response.StatusCode = 404; context.Response.Close(); return; }
        var bytes = await File.ReadAllBytesAsync(file);
        context.Response.ContentType = Path.GetExtension(file).ToLowerInvariant() switch { ".html" => "text/html; charset=utf-8", ".js" or ".mjs" => "text/javascript; charset=utf-8", ".css" => "text/css; charset=utf-8", ".json" => "application/json; charset=utf-8", _ => "application/octet-stream" };
        context.Response.ContentLength64 = bytes.Length;
        await context.Response.OutputStream.WriteAsync(bytes);
        context.Response.Close();
    }

    private void BuildIntegratedTitleBar()
    {
        _titleBar.Paint += (_, e) =>
        {
            using var brush = new System.Drawing.Drawing2D.LinearGradientBrush(_titleBar.ClientRectangle, Color.FromArgb(4, 68, 48), Color.FromArgb(3, 38, 32), 0f);
            e.Graphics.FillRectangle(brush, _titleBar.ClientRectangle);
            using var line = new Pen(Color.FromArgb(28, 126, 87));
            e.Graphics.DrawLine(line, 0, _titleBar.Height - 1, _titleBar.Width, _titleBar.Height - 1);
        };
        var logoPath = Path.Combine(AppContext.BaseDirectory, "assets", "dlsu-logo.png");
        if (File.Exists(logoPath))
        {
            var logo = new PictureBox { Width = 26, Height = 26, Location = new Point(12, 8), SizeMode = PictureBoxSizeMode.Zoom, Image = Image.FromFile(logoPath), BackColor = Color.Transparent };
            _titleBar.Controls.Add(logo);
        }
        var title = new Label { AutoSize = true, Text = "ArcherPlan", ForeColor = Color.FromArgb(242, 255, 248), Font = new Font("Segoe UI", 10, FontStyle.Bold), Location = new Point(46, 11), BackColor = Color.Transparent };
        var caption = new Label { AutoSize = true, Text = "DLSU  •  ENLISTMENT COMPANION", ForeColor = Color.FromArgb(133, 205, 172), Font = new Font("Segoe UI", 7, FontStyle.Bold), Location = new Point(129, 14), BackColor = Color.Transparent };
        _titleBar.Controls.Add(title); _titleBar.Controls.Add(caption);
        var close = ChromeButton("\uE8BB", (_, _) => Close(), true);
        var maximize = ChromeButton("\uE922", (_, _) => WindowState = WindowState == FormWindowState.Maximized ? FormWindowState.Normal : FormWindowState.Maximized);
        var minimize = ChromeButton("\uE921", (_, _) => WindowState = FormWindowState.Minimized);
        close.Dock = DockStyle.Right; maximize.Dock = DockStyle.Right; minimize.Dock = DockStyle.Right;
        _titleBar.Controls.Add(minimize); _titleBar.Controls.Add(maximize); _titleBar.Controls.Add(close);
        foreach (Control control in new Control[] { _titleBar, title, caption }) control.MouseDown += DragWindow;
        _titleBar.DoubleClick += (_, _) => WindowState = WindowState == FormWindowState.Maximized ? FormWindowState.Normal : FormWindowState.Maximized;
    }

    private static Button ChromeButton(string text, EventHandler click, bool danger = false)
    {
        var button = new Button { Text = text, Width = 46, Height = 41, FlatStyle = FlatStyle.Flat, ForeColor = Color.FromArgb(196, 235, 216), BackColor = Color.Transparent, TabStop = false, Font = new Font("Segoe MDL2 Assets", 9) };
        button.FlatAppearance.BorderSize = 0; button.FlatAppearance.MouseOverBackColor = danger ? Color.FromArgb(196, 43, 55) : Color.FromArgb(14, 106, 74); button.FlatAppearance.MouseDownBackColor = danger ? Color.FromArgb(150, 30, 42) : Color.FromArgb(9, 83, 59); button.Click += click; return button;
    }

    private static string NormalizeProfessorName(string value) => string.Join(" ", (value ?? "").Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries));

    private void StoreArcherEyeRecord(JsonElement record)
    {
        var professor = record.TryGetProperty("professorName", out var professorNode) ? professorNode.GetString() ?? "" : "";
        if (string.IsNullOrWhiteSpace(professor) && record.TryGetProperty("professor", out var fallbackNode)) professor = fallbackNode.GetString() ?? "";
        professor = NormalizeProfessorName(professor);
        if (!string.IsNullOrWhiteSpace(professor)) _archerEyeByProfessor[professor] = record.TryGetProperty("stats", out var stats) ? stats.Clone() : record.Clone();
    }

    private static string[] ProfessorTokens(string value) => Regex.Matches((value ?? "").ToUpperInvariant(), @"[A-ZÀ-ÖØ-Ý]+(?:'[A-ZÀ-ÖØ-Ý]+)?").Select(match => match.Value).Where(value => value.Length > 1).Distinct(StringComparer.OrdinalIgnoreCase).ToArray();

    private static IEnumerable<(string Last, string[] Given)> ProfessorIdentityCandidates(string value)
    {
        var normalized = NormalizeProfessorName(value).ToUpperInvariant();
        var tokens = ProfessorTokens(normalized);
        if (tokens.Length == 0) yield break;
        var comma = normalized.IndexOf(',');
        if (comma >= 0)
        {
            var last = Regex.Replace(normalized[..comma].Trim(), @"[^A-ZÀ-ÖØ-Ý'-]", "");
            yield return (last, ProfessorTokens(normalized[(comma + 1)..]));
            yield break;
        }
        yield return (tokens[^1], tokens[..^1]);
        if (tokens.Length > 1) yield return (tokens[0], tokens[1..]);
    }

    // Legacy match labels: matchMode = "last-name-unique"; matchMode = "last-name-first-name".
    private static int ProfessorIdentityScore(string left, string right)
    {
        var best = 0;
        foreach (var a in ProfessorIdentityCandidates(left)) foreach (var b in ProfessorIdentityCandidates(right))
        {
            if (string.IsNullOrWhiteSpace(a.Last) || !a.Last.Equals(b.Last, StringComparison.OrdinalIgnoreCase)) continue;
            var overlap = a.Given.Intersect(b.Given, StringComparer.OrdinalIgnoreCase).Count();
            best = Math.Max(best, 100 + overlap * 10);
        }
        return best;
    }

    private static string ProfessorLastName(string value)
    {
        var normalized = NormalizeProfessorName(value).ToUpperInvariant();
        var tokens = ProfessorTokens(normalized);
        if (tokens.Length == 0) return "";
        var comma = normalized.IndexOf(',');
        var rawLastName = comma >= 0 ? normalized[..comma].Trim() : normalized.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries).LastOrDefault() ?? "";
        var cleanedLastName = Regex.Replace(rawLastName, @"[^A-ZÀ-ÖØ-Ý'-]", "");
        return string.IsNullOrWhiteSpace(cleanedLastName) ? tokens[^1] : cleanedLastName;
    }

    private static string[] ProfessorGivenNames(string value)
    {
        var normalized = NormalizeProfessorName(value).ToUpperInvariant();
        var tokens = ProfessorTokens(normalized);
        if (tokens.Length == 0) return Array.Empty<string>();
        var comma = normalized.IndexOf(',');
        return comma >= 0 ? ProfessorTokens(normalized[(comma + 1)..]) : tokens[..^1];
    }

    private static bool ProfessorNamesEquivalent(string left, string right)
    {
        if (string.IsNullOrWhiteSpace(left) || string.IsNullOrWhiteSpace(right)) return false;
        var leftTokens = Regex.Matches(left.ToUpperInvariant(), @"[A-ZÀ-ÖØ-Ý]+(?:'[A-ZÀ-ÖØ-Ý]+)?").Select(match => match.Value).Where(value => value.Length > 1).ToHashSet(StringComparer.OrdinalIgnoreCase);
        var rightTokens = Regex.Matches(right.ToUpperInvariant(), @"[A-ZÀ-ÖØ-Ý]+(?:'[A-ZÀ-ÖØ-Ý]+)?").Select(match => match.Value).Where(value => value.Length > 1).ToHashSet(StringComparer.OrdinalIgnoreCase);
        return leftTokens.Count > 1 && rightTokens.Count > 1 && (leftTokens.IsSubsetOf(rightTokens) || rightTokens.IsSubsetOf(leftTokens));
    }

    private void LayoutAppSurface()
    {
        var width = Math.Max(0, ClientSize.Width - 2);
        var height = Math.Max(0, ClientSize.Height - _titleBar.Height - 2);
        _titleBar.SetBounds(1, 1, width, _titleBar.Height);
        _contentSurface.SetBounds(1, _titleBar.Bottom, width, height);
        _titleBar.BringToFront();
    }

    private Task<T> InvokeOnUiAsync<T>(Func<Task<T>> work)
    {
        var completion = new TaskCompletionSource<T>(TaskCreationOptions.RunContinuationsAsynchronously);
        BeginInvoke(new Action(async () =>
        {
            try { completion.SetResult(await work()); }
            catch (Exception ex) { completion.SetException(ex); }
        }));
        return completion.Task;
    }

    private void DragWindow(object? sender, MouseEventArgs e)
    {
        if (e.Button != MouseButtons.Left) return;
        ReleaseCapture(); SendMessage(Handle, 0xA1, 0x2, 0);
    }

    [DllImport("user32.dll")] private static extern bool ReleaseCapture();
    [DllImport("user32.dll")] private static extern IntPtr SendMessage(IntPtr hWnd, int msg, int wParam, int lParam);

    private static async Task WriteJsonAsync(HttpListenerContext context, object body)
    {
        var bytes = Encoding.UTF8.GetBytes(JsonSerializer.Serialize(body));
        context.Response.ContentType = "application/json; charset=utf-8";
        context.Response.ContentLength64 = bytes.Length;
        await context.Response.OutputStream.WriteAsync(bytes);
        context.Response.Close();
    }

    private static async Task WriteJsonAsync(HttpListenerContext context, JsonElement body)
    {
        var bytes = Encoding.UTF8.GetBytes(body.GetRawText());
        context.Response.ContentType = "application/json; charset=utf-8";
        context.Response.ContentLength64 = bytes.Length;
        await context.Response.OutputStream.WriteAsync(bytes);
        context.Response.Close();
    }
}
