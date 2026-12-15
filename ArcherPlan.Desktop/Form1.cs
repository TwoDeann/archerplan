using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text.Json;
using ArcherPlan.Desktop.Enlistment;
using ArcherPlan.Desktop.Host;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace ArcherPlan.Desktop;

/// <summary>
/// Main window. It keeps a real resizable Windows frame (shadow, snapping,
/// Win+arrows, maximize animation) but hands the caption area to the web UI,
/// which draws the title bar itself: drag regions use WebView2's native
/// app-region support and the caption buttons talk to this form through
/// postMessage.
/// </summary>
public sealed class Form1 : Form
{
    private readonly WebView2 _webView = new() { Dock = DockStyle.Fill };
    private readonly Panel _contentSurface = new() { Dock = DockStyle.Fill };
    private readonly NotifyIcon _trayIcon;
    private readonly CancellationTokenSource _shutdown = new();
    private PortalConnector? _portal;
    private EnlistmentService? _enlistment;
    private ApiServer? _server;
    private CoreWebView2Environment? _environment;
    private bool _quitRequested;
    private bool _trayHintShown;
    private bool _nativeDrag;

    public Form1()
    {
        Text = Program.WindowTitle;
        MinimumSize = new Size(960, 640);
        StartPosition = FormStartPosition.CenterScreen;
        FormBorderStyle = FormBorderStyle.Sizable;
        var background = WindowChrome.SystemPrefersDark() ? Color.FromArgb(32, 33, 33) : Color.FromArgb(247, 248, 247);
        BackColor = background;
        _contentSurface.BackColor = background;
        _webView.DefaultBackgroundColor = background;
        RestoreBounds_();
        var iconPath = Path.Combine(AppContext.BaseDirectory, "assets", "dlsu-logo.ico");
        if (File.Exists(iconPath)) Icon = new Icon(iconPath);
        _trayIcon = new NotifyIcon { Icon = Icon ?? SystemIcons.Application, Text = "ArcherPlan", Visible = true };
        var trayMenu = new ContextMenuStrip();
        trayMenu.Items.Add("Open ArcherPlan", null, (_, _) => RestoreFromTray());
        trayMenu.Items.Add(new ToolStripSeparator());
        trayMenu.Items.Add("Quit ArcherPlan", null, (_, _) => QuitFromTray());
        _trayIcon.ContextMenuStrip = trayMenu;
        _trayIcon.DoubleClick += (_, _) => RestoreFromTray();
        _trayIcon.BalloonTipClicked += (_, _) => RestoreFromTray();
        _contentSurface.Controls.Add(_webView);
        Controls.Add(_contentSurface);
        Resize += (_, _) => PostWindowState();
        Activated += (_, _) => PostWindowState();
        Deactivate += (_, _) => PostWindowState();
        FormClosing += HandleFormClosing;
        Load += FormLoaded;
    }

    // ------------------------------------------------------------ lifecycle

    private async void FormLoaded(object? sender, EventArgs e)
    {
        try
        {
            var binding = ApiServer.TryBind();
            if (binding is null)
            {
                MessageBox.Show(this, "ArcherPlan could not open its local app port. Close other ArcherPlan windows, then try again.", "ArcherPlan", MessageBoxButtons.OK, MessageBoxIcon.Error);
                return;
            }
            var options = new CoreWebView2EnvironmentOptions
            {
                // Auto-enlist and catalog indexing keep running while the window is hidden in the tray.
                AdditionalBrowserArguments = "--disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows"
            };
            _environment = await CoreWebView2Environment.CreateAsync(null, AppPaths.WebView2, options);
            await _webView.EnsureCoreWebView2Async(_environment);
            _portal = new PortalConnector(this, _contentSurface, _environment);
            _enlistment = new EnlistmentService(_portal);
            var events = new EventHub();
            var terms = new TermService(_portal, _enlistment);
            var catalog = new CatalogService(_portal, terms, events);
            void NotifyInBackground(string title, string message) => BeginInvoke(() => { if (!IsForeground()) Notify(title, message, ToolTipIcon.Info); });
            var updates = new UpdateService(events, () => _enlistment.IsCritical, NotifyInBackground, RestartInto);
            _server = new ApiServer(binding.Value.Listener, binding.Value.Port, _portal, _enlistment, terms, catalog, events, _shutdown.Token)
            {
                Notifier = NotifyInBackground,
                Updates = updates
            };
            _ = Task.Run(_server.RunAsync);
            updates.Start(_shutdown.Token);

            _portal.SessionChanged += session =>
            {
                events.Publish("session", session);
                if (session.TryGetProperty("connected", out var c) && c.ValueKind == JsonValueKind.True && session.TryGetProperty("account", out var account))
                {
                    Profiles.Remember(TermService.Str(account, "profileKey"), TermService.Str(account, "id"), TermService.Str(account, "name"));
                    _enlistment.ResumeJobs();
                }
            };
            _enlistment.Event += (type, payload) =>
            {
                events.Publish(type, payload);
                if (type == "auto-enlist") NotifyAutoEnlist(payload);
                if (type == "attention") Notify("ArcherPlan needs you", JsonSerializer.SerializeToElement(payload) is var p ? TermService.Str(p, "message") : "", ToolTipIcon.Warning);
            };

            var core = _webView.CoreWebView2;
            core.Settings.AreDefaultContextMenusEnabled = false;
            core.Settings.IsStatusBarEnabled = false;
            core.Settings.AreDevToolsEnabled = Debugger.IsAttached;
            try { core.Settings.IsNonClientRegionSupportEnabled = true; _nativeDrag = true; }
            catch { _nativeDrag = false; } // older WebView2 runtime: the page falls back to postMessage dragging
            core.WebMessageReceived += HandleWebMessage;
            core.NavigationCompleted += (_, _) => PostWindowState();
            core.NewWindowRequested += (_, args) =>
            {
                args.Handled = true;
                if (Uri.TryCreate(args.Uri, UriKind.Absolute, out var uri) && (uri.Scheme == Uri.UriSchemeHttps || uri.Scheme == Uri.UriSchemeHttp))
                    try { Process.Start(new ProcessStartInfo(uri.AbsoluteUri) { UseShellExecute = true }); } catch { }
            };
            core.NavigationStarting += (_, args) =>
            {
                // The app view only ever shows ArcherPlan itself; links open in the browser.
                if (!args.Uri.StartsWith(_server.Origin, StringComparison.OrdinalIgnoreCase))
                {
                    args.Cancel = true;
                    try { Process.Start(new ProcessStartInfo(args.Uri) { UseShellExecute = true }); } catch { }
                }
            };
            _webView.Source = new Uri(_server.Origin + "/");
            await _portal.InitializeAsync();
        }
        catch (Exception ex)
        {
            MessageBox.Show(this, ex.Message, "ArcherPlan could not start", MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
    }

    // ------------------------------------------------- web title bar bridge

    private void HandleWebMessage(object? sender, CoreWebView2WebMessageReceivedEventArgs args)
    {
        if (_server is null || !args.Source.StartsWith(_server.Origin, StringComparison.OrdinalIgnoreCase)) return;
        JsonElement message;
        try { message = JsonDocument.Parse(args.WebMessageAsJson).RootElement.Clone(); } catch { return; }
        if (message.ValueKind != JsonValueKind.Object || TermService.Str(message, "type") != "window") return;
        switch (TermService.Str(message, "action"))
        {
            case "minimize": WindowState = FormWindowState.Minimized; break;
            case "maximize": WindowState = WindowState == FormWindowState.Maximized ? FormWindowState.Normal : FormWindowState.Maximized; break;
            case "close": Close(); break;
            case "drag": WindowChrome.BeginNonClientDrag(Handle, WindowChrome.HTCAPTION); break;
            case "resize":
                if (WindowState == FormWindowState.Normal)
                    WindowChrome.BeginNonClientDrag(Handle, TermService.Str(message, "edge") switch { "top-left" => WindowChrome.HTTOPLEFT, "top-right" => WindowChrome.HTTOPRIGHT, _ => WindowChrome.HTTOP });
                break;
            case "menu": WindowChrome.ShowSystemMenu(Handle, Cursor.Position); break;
            case "theme":
                var dark = message.TryGetProperty("dark", out var d) && d.ValueKind == JsonValueKind.True;
                WindowChrome.SetDarkFrame(Handle, dark);
                _portal?.ApplyTheme(dark);
                break;
            case "hello": PostWindowState(); break;
        }
    }

    private void PostWindowState()
    {
        try
        {
            _webView.CoreWebView2?.PostWebMessageAsJson(JsonSerializer.Serialize(new
            {
                type = "window",
                maximized = WindowState == FormWindowState.Maximized,
                active = Form.ActiveForm == this,
                nativeDrag = _nativeDrag
            }));
        }
        catch { }
    }

    /// <summary>Starts the freshly installed EXE (it waits for this process to exit) and quits.</summary>
    private void RestartInto(string exe, string arguments) => BeginInvoke(() =>
    {
        try { Process.Start(new ProcessStartInfo(exe, arguments) { UseShellExecute = false, WorkingDirectory = Path.GetDirectoryName(exe) ?? "" }); }
        catch (Exception ex)
        {
            Notify("Update installed", $"Start ArcherPlan again to finish ({ex.Message}).", ToolTipIcon.Warning);
            return;
        }
        _quitRequested = true;
        Close();
    });

    private bool IsForeground() => Visible && WindowState != FormWindowState.Minimized && Form.ActiveForm == this;

    protected override void OnHandleCreated(EventArgs e)
    {
        base.OnHandleCreated(e);
        WindowChrome.RefreshFrame(Handle);
        WindowChrome.SetDarkFrame(Handle, WindowChrome.SystemPrefersDark());
    }

    protected override void WndProc(ref Message m)
    {
        if (m.Msg == Program.ShowExistingMessage) { RestoreFromTray(); return; }
        if (m.Msg == WindowChrome.WM_NCCALCSIZE && m.WParam != IntPtr.Zero)
        {
            // Let Windows size the frame, then give the caption strip back to the client area.
            var top = WindowChrome.ReadTop(m.LParam);
            base.WndProc(ref m);
            WindowChrome.WriteTop(m.LParam, top + (WindowState == FormWindowState.Maximized ? WindowChrome.ResizeBorder(Handle) : 0));
            m.Result = IntPtr.Zero;
            return;
        }
        base.WndProc(ref m);
    }

    // -------------------------------------------------------- notifications

    private void NotifyAutoEnlist(object payload)
    {
        var node = JsonSerializer.SerializeToElement(payload);
        var phase = TermService.Str(node, "phase");
        var message = TermService.Str(node, "message");
        if (phase == "done") Notify("Classes saved", message, ToolTipIcon.Info);
        else if (phase == "failed") Notify("Auto-enlist needs attention", message, ToolTipIcon.Warning);
        else if (phase == "submitting") Notify("Enlistment is open", "Saving your classes now.", ToolTipIcon.Info);
    }

    private void Notify(string title, string message, ToolTipIcon icon)
    {
        if (string.IsNullOrWhiteSpace(message)) return;
        void Show() { try { _trayIcon.ShowBalloonTip(8000, title, message, icon); } catch { } }
        if (InvokeRequired) BeginInvoke(new Action(Show)); else Show();
    }

    private void HideToTray()
    {
        Hide();
        ShowInTaskbar = false;
        _trayIcon.Visible = true;
        if (!_trayHintShown)
        {
            _trayHintShown = true;
            Notify("ArcherPlan is still running", "Auto-enlist and alerts keep working from the tray. Right-click the icon to quit.", ToolTipIcon.Info);
        }
    }

    private void RestoreFromTray()
    {
        ShowInTaskbar = true;
        Show();
        if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
        Activate();
    }

    private void QuitFromTray()
    {
        _quitRequested = true;
        Close();
    }

    private void HandleFormClosing(object? sender, FormClosingEventArgs e)
    {
        if (!_quitRequested && e.CloseReason == CloseReason.UserClosing)
        {
            e.Cancel = true;
            HideToTray();
            return;
        }
        SaveBounds();
        _trayIcon.Visible = false;
        _trayIcon.Dispose();
        _shutdown.Cancel();
        _portal?.Dispose();
    }

    // ------------------------------------------------------ window bounds

    private void RestoreBounds_()
    {
        try
        {
            if (AppPaths.ReadJson(Path.Combine(AppPaths.Root, "window.json")) is not { } node) { Size = new Size(1360, 860); return; }
            var bounds = new Rectangle(node.GetProperty("x").GetInt32(), node.GetProperty("y").GetInt32(), node.GetProperty("w").GetInt32(), node.GetProperty("h").GetInt32());
            if (Screen.AllScreens.Any(s => s.WorkingArea.IntersectsWith(bounds)) && bounds.Width >= 960 && bounds.Height >= 640)
            {
                StartPosition = FormStartPosition.Manual;
                Bounds = bounds;
            }
            if (node.TryGetProperty("max", out var max) && max.ValueKind == JsonValueKind.True) WindowState = FormWindowState.Maximized;
        }
        catch { Size = new Size(1360, 860); }
    }

    private void SaveBounds()
    {
        try
        {
            var bounds = WindowState == FormWindowState.Normal ? Bounds : RestoreBounds;
            Directory.CreateDirectory(AppPaths.Root);
            File.WriteAllText(Path.Combine(AppPaths.Root, "window.json"), JsonSerializer.Serialize(new { x = bounds.X, y = bounds.Y, w = bounds.Width, h = bounds.Height, max = WindowState == FormWindowState.Maximized }));
        }
        catch { }
    }
}

/// <summary>Win32 helpers for the caption-less frame.</summary>
internal static class WindowChrome
{
    public const int WM_NCCALCSIZE = 0x0083;
    private const int WM_NCLBUTTONDOWN = 0x00A1;
    private const int WM_SYSCOMMAND = 0x0112;
    public const int HTCAPTION = 2, HTTOP = 12, HTTOPLEFT = 13, HTTOPRIGHT = 14;
    private const int SM_CYSIZEFRAME = 33, SM_CXPADDEDBORDER = 92;
    private const int DWMWA_USE_IMMERSIVE_DARK_MODE = 20;

    [StructLayout(LayoutKind.Sequential)] private struct RECT { public int Left, Top, Right, Bottom; }

    [DllImport("user32.dll")] private static extern bool ReleaseCapture();
    [DllImport("user32.dll")] private static extern IntPtr SendMessage(IntPtr hWnd, int msg, IntPtr wParam, IntPtr lParam);
    [DllImport("user32.dll")] private static extern bool PostMessage(IntPtr hWnd, int msg, IntPtr wParam, IntPtr lParam);
    [DllImport("user32.dll")] private static extern bool SetWindowPos(IntPtr hWnd, IntPtr after, int x, int y, int cx, int cy, uint flags);
    [DllImport("user32.dll")] private static extern uint GetDpiForWindow(IntPtr hWnd);
    [DllImport("user32.dll")] private static extern int GetSystemMetricsForDpi(int index, uint dpi);
    [DllImport("user32.dll")] private static extern IntPtr GetSystemMenu(IntPtr hWnd, bool revert);
    [DllImport("user32.dll")] private static extern int TrackPopupMenu(IntPtr menu, uint flags, int x, int y, int reserved, IntPtr hWnd, IntPtr rect);
    [DllImport("dwmapi.dll")] private static extern int DwmSetWindowAttribute(IntPtr hWnd, int attribute, ref int value, int size);

    // NCCALCSIZE_PARAMS starts with rgrc[0]; only its top edge is touched.
    public static int ReadTop(IntPtr lParam) => Marshal.PtrToStructure<RECT>(lParam).Top;
    public static void WriteTop(IntPtr lParam, int top)
    {
        var rect = Marshal.PtrToStructure<RECT>(lParam);
        rect.Top = top;
        Marshal.StructureToPtr(rect, lParam, false);
    }

    public static int ResizeBorder(IntPtr hWnd)
    {
        try
        {
            var dpi = GetDpiForWindow(hWnd);
            return GetSystemMetricsForDpi(SM_CYSIZEFRAME, dpi) + GetSystemMetricsForDpi(SM_CXPADDEDBORDER, dpi);
        }
        catch { return 8; }
    }

    /// <summary>Makes Windows recompute the frame so the caption-less layout applies from the first paint.</summary>
    public static void RefreshFrame(IntPtr hWnd) => SetWindowPos(hWnd, IntPtr.Zero, 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0004 | 0x0020 /* NOSIZE|NOMOVE|NOZORDER|FRAMECHANGED */);

    /// <summary>Starts a native move/resize as if the frame itself was pressed.</summary>
    public static void BeginNonClientDrag(IntPtr hWnd, int hit)
    {
        ReleaseCapture();
        SendMessage(hWnd, WM_NCLBUTTONDOWN, (IntPtr)hit, IntPtr.Zero);
    }

    public static void ShowSystemMenu(IntPtr hWnd, Point screen)
    {
        var menu = GetSystemMenu(hWnd, false);
        if (menu == IntPtr.Zero) return;
        var command = TrackPopupMenu(menu, 0x0100 /* TPM_RETURNCMD */, screen.X, screen.Y, 0, hWnd, IntPtr.Zero);
        if (command != 0) PostMessage(hWnd, WM_SYSCOMMAND, (IntPtr)command, IntPtr.Zero);
    }

    public static void SetDarkFrame(IntPtr hWnd, bool dark)
    {
        try { var value = dark ? 1 : 0; DwmSetWindowAttribute(hWnd, DWMWA_USE_IMMERSIVE_DARK_MODE, ref value, sizeof(int)); } catch { }
    }

    public static bool SystemPrefersDark()
    {
        try
        {
            using var key = Microsoft.Win32.Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize");
            return key?.GetValue("AppsUseLightTheme") is int light && light == 0;
        }
        catch { return false; }
    }
}
