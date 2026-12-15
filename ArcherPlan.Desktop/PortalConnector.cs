using System.Collections.Concurrent;
using System.Reflection;
using System.Text.Json;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace ArcherPlan.Desktop;

/// <summary>
/// The embedded, signed-in Archers Hub browser. It owns sign-in, accounts
/// (one WebView2 profile per account) and runs ArcherPlan's portal scripts
/// (PortalScripts/*.js) inside the real portal page, so every request uses the
/// student's own session, cookies and Cloudflare clearance. Data scripts only
/// fetch; they never navigate, so several can run at once.
/// </summary>
internal sealed class PortalConnector : IDisposable
{
    /// <summary>Portal origin with a trailing slash. <c>ARCHERPLAN_PORTAL_BASE</c> overrides it for a local simulator (dev/test only).</summary>
    public static readonly string PortalBase = ResolvePortalBase();
    public static readonly string PortalHost = new Uri(PortalBase).Host.ToLowerInvariant();
    internal static readonly string DashboardUrl = PortalBase + "StudentDashboard";
    internal static readonly string CourseFinderUrl = PortalBase + "CourseFinder/index/53";
    internal static readonly string CurriculumUrl = PortalBase + "StdCurriculumProgression/Index/27";
    internal static readonly string EnlistmentUrl = PortalBase + "Enlistment_V2/Index/2";

    private static string ResolvePortalBase()
    {
        var configured = Environment.GetEnvironmentVariable("ARCHERPLAN_PORTAL_BASE");
        if (!string.IsNullOrWhiteSpace(configured) && Uri.TryCreate(configured.Trim(), UriKind.Absolute, out var uri) && (uri.Scheme == Uri.UriSchemeHttps || uri.Scheme == Uri.UriSchemeHttp))
            return uri.GetLeftPart(UriPartial.Authority) + "/";
        return "https://archershub.dlsu.edu.ph/";
    }

    private readonly Form _owner;
    private readonly Control _surface;
    private readonly CoreWebView2Environment _environment;
    private Panel? _host;
    private Panel? _bar;
    private Label? _barTitle;
    private Button? _barButton;
    private bool _dark = WindowChrome.SystemPrefersDark();
    private WebView2? _view;
    private Form? _signInWindow;
    private Label? _status;
    private bool _autoCloseAfterSignIn;
    private bool _connected;
    private bool _cookiesPersisted;
    private int _signInWatchVersion;
    private string _accountId = "";
    private string _accountName = "";
    private string _profileName = "Default";
    private string _userAgent = "";
    private Task _navigation = Task.CompletedTask;
    private readonly ConcurrentDictionary<string, TaskCompletionSource<JsonElement>> _pendingScripts = new();
    private readonly ConcurrentDictionary<string, JsonElement> _early = new();
    private readonly ConcurrentDictionary<string, Action<string, JsonElement>> _streams = new();
    private static readonly ConcurrentDictionary<string, string> ScriptCache = new();

    public PortalConnector(Form owner, Control surface, CoreWebView2Environment environment)
    {
        _owner = owner;
        _surface = surface;
        _environment = environment;
    }

    public event Action<JsonElement>? SessionChanged;
    public bool IsConnected => _connected;
    public string AccountId => _accountId;
    public string AccountName => _accountName;
    public string ProfileName => _profileName;
    public string UserAgent => _userAgent;
    public string CurrentUrl => _view?.Source?.AbsoluteUri ?? "";
    public CoreWebView2CookieManager? CookieManager => _view?.CoreWebView2?.CookieManager;

    public Task<IReadOnlyList<CoreWebView2Cookie>> GetPortalCookiesAsync() => OnUi<IReadOnlyList<CoreWebView2Cookie>>(async () =>
    {
        if (_view?.CoreWebView2 is null) await CreateIntegratedPortalAsync();
        var cookies = await _view!.CoreWebView2.CookieManager.GetCookiesAsync(PortalBase);
        return cookies.ToList();
    });

    private Task<T> OnUi<T>(Func<Task<T>> operation)
    {
        if (!_owner.IsHandleCreated || !_owner.InvokeRequired) return operation();
        var completion = new TaskCompletionSource<T>(TaskCreationOptions.RunContinuationsAsynchronously);
        _owner.BeginInvoke(new Action(async () =>
        {
            try { completion.TrySetResult(await operation()); }
            catch (Exception ex) { completion.TrySetException(ex); }
        }));
        return completion.Task;
    }

    private Task OnUi(Func<Task> operation) => OnUi(async () => { await operation(); return true; });

    // ---------------------------------------------------------------- session

    public Task InitializeAsync() => OnUi(async () =>
    {
        await EnsureOnPortalAsync(DashboardUrl);
        JsonElement state = default;
        for (var attempt = 0; attempt < 4; attempt++)
        {
            if (attempt > 0) await Task.Delay(300);
            state = await ProbeSessionAsync(publish: false, allowDisconnect: true);
            if (state.TryGetProperty("connected", out var connected) && connected.ValueKind == JsonValueKind.True) break;
        }
        SessionChanged?.Invoke(state.ValueKind == JsonValueKind.Undefined ? Error("Archers Hub session is unavailable.", "signed-out") : state);
    });

    public Task OpenAsync(string page = "dashboard", bool autoCloseAfterSignIn = false) => OnUi(async () =>
    {
        _autoCloseAfterSignIn = autoCloseAfterSignIn;
        var target = page switch { "curriculum" => CurriculumUrl, "enlistment" => EnlistmentUrl, "coursefinder" => CourseFinderUrl, _ => DashboardUrl };
        if (_view is null) await CreateIntegratedPortalAsync();
        if (!string.Equals(CurrentUrl, target, StringComparison.OrdinalIgnoreCase)) await NavigateAsync(target);
        ShowPortal();
        if (autoCloseAfterSignIn && !_connected) StartSignInWatch();
        if (autoCloseAfterSignIn && _connected) { _autoCloseAfterSignIn = false; ClosePortal(); }
    });

    public void ClosePortal()
    {
        if (_owner.InvokeRequired) { _owner.BeginInvoke(new Action(ClosePortal)); return; }
        if (_signInWindow is not null)
        {
            var window = _signInWindow;
            _signInWindow = null;
            if (_host is not null) window.Controls.Remove(_host);
            ReattachPortalHost();
            window.Close();
            window.Dispose();
            return;
        }
        if (_host is not null) _host.Visible = false;
    }

    public Task SignOutAsync() => OnUi(async () =>
    {
        await EnsureOnPortalAsync(DashboardUrl);
        _view!.CoreWebView2.CookieManager.DeleteAllCookies();
        _connected = false; _cookiesPersisted = false; _accountId = ""; _accountName = "";
        SessionChanged?.Invoke(JsonSerializer.SerializeToElement(new { connected = false, status = "signed-out", account = new { id = "", name = "", profileKey = _profileName } }));
        _autoCloseAfterSignIn = true;
        await NavigateAsync(DashboardUrl);
        ShowPortal();
        StartSignInWatch();
    });

    public Task AddAccountAsync() => OnUi(async () =>
    {
        if (_signInWindow is not null) { _signInWindow.Activate(); return; }
        await RecreateForProfileAsync($"ArcherPlan_{Guid.NewGuid():N}");
        _autoCloseAfterSignIn = true;
        await NavigateAsync(DashboardUrl);
        ShowPortalInSeparateWindow();
        StartSignInWatch();
    });

    public Task SelectAccountAsync(string profileName) => OnUi(async () =>
    {
        if (string.IsNullOrWhiteSpace(profileName)) profileName = "Default";
        if (!string.Equals(_profileName, profileName, StringComparison.Ordinal)) await RecreateForProfileAsync(profileName);
        await EnsureOnPortalAsync(DashboardUrl);
        var state = await ProbeSessionAsync(publish: true, allowDisconnect: true);
        if (!state.TryGetProperty("connected", out var connected) || connected.ValueKind != JsonValueKind.True)
        {
            _autoCloseAfterSignIn = true;
            ShowPortal();
            StartSignInWatch();
        }
    });

    public Task<JsonElement> GetSessionAsync() => OnUi(async () =>
    {
        await EnsureOnPortalAsync(DashboardUrl);
        return await ProbeSessionAsync(publish: false, allowDisconnect: true);
    });

    // ---------------------------------------------------------- page control

    /// <summary>Navigate the hidden portal page. Data scripts wait for the navigation to finish.</summary>
    public Task GoToAsync(string url, bool forceReload = false) => OnUi(async () =>
    {
        if (_view is null) await CreateIntegratedPortalAsync();
        await _navigation;
        if (forceReload || !string.Equals(CurrentUrl, url, StringComparison.OrdinalIgnoreCase)) await NavigateAsync(url);
    });

    private async Task EnsureOnPortalAsync(string preferredUrl)
    {
        if (_view is null) await CreateIntegratedPortalAsync();
        await _navigation;
        var current = _view!.Source;
        var onPortal = current is not null && current.Host.Equals(PortalHost, StringComparison.OrdinalIgnoreCase) && current.AbsolutePath.Length > 1 && !current.AbsolutePath.Contains("login", StringComparison.OrdinalIgnoreCase);
        if (!onPortal) await NavigateAsync(preferredUrl);
    }

    /// <summary>
    /// Run PortalScripts/&lt;task&gt;.js inside the portal page. The task body is
    /// an async function of (ARGS, STREAM) with the AP helpers in scope.
    /// </summary>
    public Task<JsonElement> RunTaskAsync(string task, object? args, int timeoutMs, Action<string, JsonElement>? onStream = null, string? requirePage = null) => OnUi(async () =>
    {
        if (requirePage is not null)
        {
            if (_view is null) await CreateIntegratedPortalAsync();
            await _navigation;
            if (!string.Equals(CurrentUrl, requirePage, StringComparison.OrdinalIgnoreCase)) await NavigateAsync(requirePage);
        }
        else await EnsureOnPortalAsync(DashboardUrl);
        await _navigation;
        var streamId = Guid.NewGuid().ToString("N");
        if (onStream is not null) _streams[streamId] = onStream;
        try
        {
            var result = await ExecuteTaskAsync(BuildTaskScript(task, args, streamId), timeoutMs);
            if (result.TryGetProperty("status", out var status) && status.ValueKind == JsonValueKind.String && status.GetString() == "authentication-required" && _connected)
            {
                _connected = false;
                SessionChanged?.Invoke(JsonSerializer.SerializeToElement(new { connected = false, status = "signed-out", account = new { id = "", name = "", profileKey = _profileName } }));
            }
            return result;
        }
        finally { _streams.TryRemove(streamId, out _); }
    });

    private static string BuildTaskScript(string task, object? args, string streamId)
    {
        var requestId = Guid.NewGuid().ToString("N");
        var argsJson = args is JsonElement element ? element.GetRawText() : JsonSerializer.Serialize(args ?? new { });
        return "(()=>{const __rid=" + JsonSerializer.Serialize(requestId) + ";const __sid=" + JsonSerializer.Serialize(streamId) + ";"
            + "const __post=(m)=>{try{window.chrome.webview.postMessage(m)}catch(e){}};"
            + "const STREAM=(type,data)=>__post({__archerPlanStream:true,streamId:__sid,type,data});"
            + "const ARGS=" + argsJson + ";\n"
            + LoadScript("common") + "\n"
            + "const __task=async(ARGS,STREAM)=>{\n" + LoadScript(task) + "\n};\n"
            + "__task(ARGS,STREAM).then(v=>__post({__archerPlanAsyncResult:true,requestId:__rid,ok:true,value:v??null}))"
            + ".catch(e=>__post({__archerPlanAsyncResult:true,requestId:__rid,ok:true,value:{ok:false,status:String((e&&e.status)||'request-failed'),message:String((e&&e.message)||e)}}));"
            + "return __rid;})()";
    }

    internal static string LoadScript(string name)
    {
        return ScriptCache.GetOrAdd(name, key =>
        {
            var assembly = Assembly.GetExecutingAssembly();
            using var stream = assembly.GetManifestResourceStream($"PortalScripts.{key}.js")
                ?? throw new InvalidOperationException($"Portal script '{key}' is missing from the build.");
            using var reader = new StreamReader(stream);
            return reader.ReadToEnd();
        });
    }

    // ------------------------------------------------------------- internals

    /// <summary>Matches the portal bar to the app's light or dark appearance.</summary>
    public void ApplyTheme(bool dark)
    {
        _dark = dark;
        void Apply()
        {
            var back = dark ? Color.FromArgb(32, 33, 33) : Color.FromArgb(247, 248, 247);
            if (_host is not null) _host.BackColor = back;
            if (_bar is not null) { _bar.BackColor = back; _bar.Invalidate(); }
            if (_barTitle is not null) _barTitle.ForeColor = dark ? Color.FromArgb(240, 242, 241) : Color.FromArgb(28, 32, 30);
            if (_status is not null) _status.ForeColor = dark ? Color.FromArgb(160, 166, 163) : Color.FromArgb(104, 110, 107);
        }
        if (_host is { IsHandleCreated: true, InvokeRequired: true }) _host.BeginInvoke(Apply); else Apply();
    }

    private async Task CreateIntegratedPortalAsync()
    {
        _host = new Panel { Dock = DockStyle.Fill, Visible = false };
        // Slim bar over the portal: it doubles as the window's title bar (drag, double-click to maximize).
        _bar = new Panel { Dock = DockStyle.Top, Height = 44, Padding = new Padding(14, 8, 10, 8) };
        _barTitle = new Label { AutoSize = true, Text = "Archers Hub", Font = new Font("Segoe UI Semibold", 10), Location = new Point(16, 12) };
        _status = new Label { AutoSize = true, Text = "Sign in with your DLSU account. ArcherPlan never sees your password.", Font = new Font("Segoe UI", 9), Location = new Point(112, 14) };
        _barButton = new Button { Text = "Back to ArcherPlan", AutoSize = true, Dock = DockStyle.Right, FlatStyle = FlatStyle.Flat, ForeColor = Color.White, BackColor = Color.FromArgb(34, 120, 78), Font = new Font("Segoe UI Semibold", 9), Padding = new Padding(8, 0, 8, 0) };
        _barButton.FlatAppearance.BorderSize = 0; _barButton.Click += (_, _) => ClosePortal(); _bar.Controls.Add(_barButton); _bar.Controls.Add(_status); _bar.Controls.Add(_barTitle);
        foreach (Control control in new Control[] { _bar, _barTitle, _status })
        {
            control.MouseDown += (_, e) => { if (e.Button == MouseButtons.Left && e.Clicks == 1 && _host?.FindForm() is { } form) WindowChrome.BeginNonClientDrag(form.Handle, WindowChrome.HTCAPTION); };
            control.DoubleClick += (_, _) => { if (_host?.FindForm() is { } form) form.WindowState = form.WindowState == FormWindowState.Maximized ? FormWindowState.Normal : FormWindowState.Maximized; };
        }
        _bar.Paint += (_, e) => { using var line = new Pen(_dark ? Color.FromArgb(52, 55, 54) : Color.FromArgb(225, 228, 226)); e.Graphics.DrawLine(line, 0, _bar.Height - 1, _bar.Width, _bar.Height - 1); };
        ApplyTheme(_dark);
        _view = new WebView2 { Dock = DockStyle.Fill, BackColor = Color.White }; _host.Controls.Add(_view); _host.Controls.Add(_bar); _surface.Controls.Add(_host);
        if (string.Equals(_profileName, "Default", StringComparison.Ordinal)) await _view.EnsureCoreWebView2Async(_environment);
        else
        {
            var options = _environment.CreateCoreWebView2ControllerOptions();
            options.ProfileName = _profileName;
            await _view.EnsureCoreWebView2Async(_environment, options);
        }
        _userAgent = _view.CoreWebView2.Settings.UserAgent ?? "";
        _view.CoreWebView2.Settings.IsStatusBarEnabled = false;
        _view.CoreWebView2.Settings.AreDefaultContextMenusEnabled = false;
        _view.CoreWebView2.WebMessageReceived += HandlePortalWebMessage;
        _view.CoreWebView2.NewWindowRequested += (_, e) =>
        {
            e.Handled = true;
            if (!string.IsNullOrWhiteSpace(e.Uri)) _view.CoreWebView2.Navigate(e.Uri);
            ShowPortal();
        };
        _view.CoreWebView2.NavigationCompleted += (_, _) => { if (_autoCloseAfterSignIn) StartSignInWatch(); };
    }

    private async Task RecreateForProfileAsync(string profileName)
    {
        _signInWatchVersion++;
        _view?.Dispose();
        _host?.Dispose();
        _view = null; _host = null; _status = null;
        _navigation = Task.CompletedTask;
        _profileName = profileName;
        _connected = false; _cookiesPersisted = false; _accountId = ""; _accountName = "";
        await CreateIntegratedPortalAsync();
        SessionChanged?.Invoke(JsonSerializer.SerializeToElement(new { connected = false, status = "profile-loading", account = new { id = "", name = "", profileKey = _profileName } }));
    }

    private void ShowPortal()
    {
        if (_host is null) return;
        _host.Visible = true;
        _host.BringToFront();
    }

    private void ShowPortalInSeparateWindow()
    {
        if (_host is null) return;
        if (_signInWindow is not null) { _signInWindow.Activate(); return; }
        _surface.Controls.Remove(_host);
        var window = new Form
        {
            Text = "ArcherPlan · Add an Archers Hub account",
            StartPosition = FormStartPosition.CenterParent,
            MinimumSize = new Size(920, 680),
            Size = new Size(1120, 790),
            BackColor = Color.FromArgb(14, 22, 19),
            Icon = _owner.Icon
        };
        _signInWindow = window;
        _host.Dock = DockStyle.Fill;
        _host.Visible = true;
        window.Controls.Add(_host);
        window.FormClosed += (_, _) =>
        {
            if (!ReferenceEquals(_signInWindow, window)) return;
            _signInWindow = null;
            window.Controls.Remove(_host);
            ReattachPortalHost();
        };
        window.Show(_owner);
    }

    private void ReattachPortalHost()
    {
        if (_host is null) return;
        _host.Visible = false;
        _host.Parent?.Controls.Remove(_host);
        _surface.Controls.Add(_host);
        _host.Dock = DockStyle.Fill;
    }

    private Task NavigateAsync(string url)
    {
        if (_view?.CoreWebView2 is null) return Task.CompletedTask;
        var core = _view.CoreWebView2;
        var completion = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        void Completed(object? _, CoreWebView2NavigationCompletedEventArgs __) => completion.TrySetResult();
        core.NavigationCompleted += Completed;
        core.Navigate(url);
        async Task Run()
        {
            await Task.WhenAny(completion.Task, Task.Delay(15000));
            core.NavigationCompleted -= Completed;
        }
        var task = Run();
        _navigation = task;
        return task;
    }

    private async Task<JsonElement> ProbeSessionAsync(bool publish, bool allowDisconnect)
    {
        if (_view?.CoreWebView2 is null) return Error("Archers Hub session is initializing.", "initializing");
        const string script = """
        (()=>{const host=location.hostname.toLowerCase(),path=location.pathname.toLowerCase(),text=document.body?.innerText||'';const headerText=[...document.querySelectorAll('header,.navbar,.topbar,.user-info,.dropdown-user')].map(x=>x.innerText).join(' ').replace(/\s+/g,' ');const id=(headerText.match(/\b\d{7,9}\b/)||text.match(/\b\d{7,9}\b/)||[])[0]||'';const hasLoginForm=!!document.querySelector('input[type="password"],form[action*="Login" i],form[action*="SignIn" i]');const authControl=!!document.querySelector('a[href*="Logout" i],a[href*="Profile" i],.user-name,.username,.profile-name,.dropdown-user');const signedIn=host===__PORTAL_HOST__&&!/login|signin|account/.test(path)&&!hasLoginForm&&(/Student Dashboard|Course Finder|Curriculum Progression|Enlistment|Registered Courses/i.test(text)||authControl||!!id);const headerName=(headerText.match(/([A-Z][A-Z .,'-]{3,})\s+\d{7,9}/)||[])[1]||'';const candidates=[...document.querySelectorAll('.user-name,.username,.profile-name,.dropdown-user .dropdown-toggle')].map(x=>String(x.textContent||'').trim()).filter(x=>x&&x.length<80&&/[A-Za-z]{2}/.test(x));const name=(headerName.trim()||candidates[0]||'').replace(/^DLSU\s+/i,'').trim();return{connected:signedIn,account:{id:id||'dlsu-student',name:name||'DLSU Student'},url:location.href}})()
        """;
        var result = await ExecuteWrappedAsync(script.Replace("__PORTAL_HOST__", JsonSerializer.Serialize(PortalHost), StringComparison.Ordinal), 15000);
        var connected = result.TryGetProperty("connected", out var value) && value.ValueKind == JsonValueKind.True;
        if (!connected && !allowDisconnect && _connected)
            return JsonSerializer.SerializeToElement(new { connected = true, account = new { id = _accountId, name = _accountName, profileKey = _profileName }, stable = true });
        _connected = connected;
        if (connected && result.TryGetProperty("account", out var account))
        {
            _accountId = account.TryGetProperty("id", out var id) ? id.GetString() ?? "dlsu-student" : "dlsu-student";
            _accountName = account.TryGetProperty("name", out var name) ? name.GetString() ?? "DLSU Student" : "DLSU Student";
            if (!_cookiesPersisted) { await PersistSessionCookiesAsync(); _cookiesPersisted = true; }
            if (_status is not null) _status.Text = $"Signed in as {_accountName}. You can go back to ArcherPlan.";
            if (_autoCloseAfterSignIn) { _autoCloseAfterSignIn = false; ClosePortal(); }
        }
        var url = result.TryGetProperty("url", out var urlNode) ? urlNode.GetString() ?? "" : "";
        var state = JsonSerializer.SerializeToElement(new { connected, status = connected ? "connected" : "signed-out", account = new { id = connected ? _accountId : "", name = connected ? _accountName : "", profileKey = _profileName }, url });
        if (publish) SessionChanged?.Invoke(state);
        return state;
    }

    /// <summary>Runs a small expression script and waits for its posted result.</summary>
    private async Task<JsonElement> ExecuteWrappedAsync(string expression, int timeoutMs)
    {
        if (_view?.CoreWebView2 is null) return Error("Archers Hub connection is unavailable.", "connection-unavailable");
        var requestId = Guid.NewGuid().ToString("N");
        var completion = new TaskCompletionSource<JsonElement>(TaskCreationOptions.RunContinuationsAsynchronously);
        _pendingScripts[requestId] = completion;
        var wrapped = "(()=>{const requestId=" + JsonSerializer.Serialize(requestId) + ";Promise.resolve(" + expression + ").then(value=>window.chrome.webview.postMessage({__archerPlanAsyncResult:true,requestId,ok:true,value:value??null})).catch(error=>window.chrome.webview.postMessage({__archerPlanAsyncResult:true,requestId,ok:false,error:String(error?.message||error)}));return requestId})()";
        try
        {
            await _view.CoreWebView2.ExecuteScriptAsync(wrapped);
            var finished = await Task.WhenAny(completion.Task, Task.Delay(timeoutMs));
            if (finished != completion.Task) return Error("Archers Hub did not answer in time.", "request-timeout");
            return await completion.Task;
        }
        catch (Exception ex) { return Error($"Archers Hub script could not run: {ex.Message}", "script-failed"); }
        finally { _pendingScripts.TryRemove(requestId, out _); _early.TryRemove(requestId, out _); }
    }

    /// <summary>Runs a task script that embeds and returns its own request id.</summary>
    private async Task<JsonElement> ExecuteTaskAsync(string script, int timeoutMs)
    {
        if (_view?.CoreWebView2 is null) return Error("Archers Hub connection is unavailable.", "connection-unavailable");
        string requestId = "";
        var completion = new TaskCompletionSource<JsonElement>(TaskCreationOptions.RunContinuationsAsynchronously);
        try
        {
            var returned = await _view.CoreWebView2.ExecuteScriptAsync(script);
            requestId = (returned is null || returned == "null") ? "" : JsonSerializer.Deserialize<string>(returned) ?? "";
            if (string.IsNullOrEmpty(requestId)) return Error("The Archers Hub page did not run ArcherPlan's script. Reload the portal and retry.", "script-failed");
            if (_early.TryRemove(requestId, out var early)) return early;
            _pendingScripts[requestId] = completion;
            if (_early.TryRemove(requestId, out early)) return early;
            var finished = await Task.WhenAny(completion.Task, Task.Delay(timeoutMs));
            if (finished != completion.Task) return Error("Archers Hub did not answer in time.", "request-timeout");
            return await completion.Task;
        }
        catch (Exception ex) { return Error($"Archers Hub script could not run: {ex.Message}", "script-failed"); }
        finally { if (requestId.Length > 0) { _pendingScripts.TryRemove(requestId, out _); _early.TryRemove(requestId, out _); } }
    }

    private void HandlePortalWebMessage(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        try
        {
            using var document = JsonDocument.Parse(e.WebMessageAsJson);
            var root = document.RootElement;
            if (root.TryGetProperty("__archerPlanStream", out var streamMarker) && streamMarker.ValueKind == JsonValueKind.True)
            {
                var streamId = root.TryGetProperty("streamId", out var sid) ? sid.GetString() : null;
                if (streamId is not null && _streams.TryGetValue(streamId, out var handler))
                {
                    var type = root.TryGetProperty("type", out var typeNode) ? typeNode.GetString() ?? "" : "";
                    var data = root.TryGetProperty("data", out var dataNode) ? dataNode.Clone() : default;
                    try { handler(type, data); } catch { }
                }
                return;
            }
            if (!root.TryGetProperty("__archerPlanAsyncResult", out var marker) || marker.ValueKind != JsonValueKind.True) return;
            var requestId = root.TryGetProperty("requestId", out var id) ? id.GetString() : null;
            if (string.IsNullOrWhiteSpace(requestId)) return;
            JsonElement value;
            if (root.TryGetProperty("ok", out var ok) && ok.ValueKind == JsonValueKind.True && root.TryGetProperty("value", out var valueNode)) value = valueNode.Clone();
            else value = Error(root.TryGetProperty("error", out var error) ? error.GetString() ?? "Archers Hub request failed." : "Archers Hub request failed.", "request-failed");
            if (_pendingScripts.TryGetValue(requestId, out var completion)) completion.TrySetResult(value);
            else _early[requestId] = value;
        }
        catch { }
    }

    private void StartSignInWatch()
    {
        var version = ++_signInWatchVersion;
        _ = WatchForAuthenticatedSessionAsync(version);
    }

    private async Task WatchForAuthenticatedSessionAsync(int version)
    {
        for (var attempt = 0; attempt < 600 && version == _signInWatchVersion && _autoCloseAfterSignIn; attempt++)
        {
            if (attempt > 0) await Task.Delay(750);
            var state = await ProbeSessionAsync(publish: false, allowDisconnect: false);
            if (!state.TryGetProperty("connected", out var connected) || connected.ValueKind != JsonValueKind.True) continue;
            _autoCloseAfterSignIn = false;
            ClosePortal();
            SessionChanged?.Invoke(state);
            return;
        }
    }

    private async Task PersistSessionCookiesAsync()
    {
        if (_view?.CoreWebView2 is null) return;
        var cookies = await _view.CoreWebView2.CookieManager.GetCookiesAsync(PortalBase);
        foreach (var cookie in cookies.Where(cookie => cookie.IsSession))
        {
            cookie.Expires = DateTime.Now.AddDays(7);
            _view.CoreWebView2.CookieManager.AddOrUpdateCookie(cookie);
        }
    }

    internal static JsonElement Error(string message, string status) => JsonSerializer.SerializeToElement(new { ok = false, status, message });

    public void Dispose() { _signInWindow?.Close(); _view?.Dispose(); _host?.Dispose(); }
}
