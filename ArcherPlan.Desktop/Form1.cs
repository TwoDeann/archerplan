using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text.Json;
using ArcherPlan.Desktop.Enlistment;
using ArcherPlan.Desktop.Host;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace ArcherPlan.Desktop;

public sealed class Form1 : Form
{
    private readonly WebView2 _webView = new() { Dock = DockStyle.Fill, DefaultBackgroundColor = Color.FromArgb(16, 22, 19) };
    private readonly Panel _contentSurface = new() { BackColor = Color.FromArgb(16, 22, 19) };
    private readonly Panel _titleBar = new() { Height = 38, BackColor = Color.FromArgb(16, 22, 19) };
    private readonly NotifyIcon _trayIcon;
    private readonly CancellationTokenSource _shutdown = new();
    private PortalConnector? _portal;
    private EnlistmentService? _enlistment;
    private ApiServer? _server;
    private CoreWebView2Environment? _environment;
    private bool _quitRequested;
    private bool _trayHintShown;

    public Form1()
    {
        Text = Program.WindowTitle;
        MinimumSize = new Size(960, 640);
        StartPosition = FormStartPosition.CenterScreen;
        BackColor = Color.FromArgb(16, 22, 19);
        FormBorderStyle = FormBorderStyle.None;
        Padding = new Padding(1);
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
        BuildTitleBar();
        Controls.Add(_titleBar);
        Resize += (_, _) => { LayoutSurface(); if (WindowState == FormWindowState.Minimized) HideToTray(); };
        LayoutSurface();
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
            _server = new ApiServer(binding.Value.Listener, binding.Value.Port, _portal, _enlistment, terms, catalog, events, _shutdown.Token);
            _ = Task.Run(_server.RunAsync);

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

    protected override void WndProc(ref Message m)
    {
        if (m.Msg == Program.ShowExistingMessage) { RestoreFromTray(); return; }
        const int WM_NCHITTEST = 0x84;
        if (m.Msg == WM_NCHITTEST && WindowState == FormWindowState.Normal)
        {
            // Resize from the 6 px border of the borderless window.
            base.WndProc(ref m);
            var cursor = PointToClient(new Point(m.LParam.ToInt32() & 0xFFFF, (m.LParam.ToInt32() >> 16) & 0xFFFF));
            const int grip = 6;
            bool left = cursor.X <= grip, right = cursor.X >= ClientSize.Width - grip, top = cursor.Y <= grip, bottom = cursor.Y >= ClientSize.Height - grip;
            if (top && left) m.Result = 13; else if (top && right) m.Result = 14; else if (bottom && left) m.Result = 16; else if (bottom && right) m.Result = 17;
            else if (left) m.Result = 10; else if (right) m.Result = 11; else if (top) m.Result = 12; else if (bottom) m.Result = 15;
            return;
        }
        base.WndProc(ref m);
    }

    // -------------------------------------------------------------- chrome

    private void BuildTitleBar()
    {
        _titleBar.Paint += (_, e) =>
        {
            using var line = new Pen(Color.FromArgb(34, 46, 40));
            e.Graphics.DrawLine(line, 0, _titleBar.Height - 1, _titleBar.Width, _titleBar.Height - 1);
        };
        var logoPath = Path.Combine(AppContext.BaseDirectory, "assets", "dlsu-logo.png");
        if (File.Exists(logoPath))
            _titleBar.Controls.Add(new PictureBox { Width = 20, Height = 20, Location = new Point(12, 9), SizeMode = PictureBoxSizeMode.Zoom, Image = Image.FromFile(logoPath), BackColor = Color.Transparent });
        var title = new Label { AutoSize = true, Text = "ArcherPlan", ForeColor = Color.FromArgb(226, 236, 230), Font = new Font("Segoe UI Semibold", 9.5f), Location = new Point(38, 10), BackColor = Color.Transparent };
        _titleBar.Controls.Add(title);
        var close = ChromeButton("\uE8BB", (_, _) => Close(), true);
        var maximize = ChromeButton("\uE922", (_, _) => WindowState = WindowState == FormWindowState.Maximized ? FormWindowState.Normal : FormWindowState.Maximized);
        var minimize = ChromeButton("\uE921", (_, _) => WindowState = FormWindowState.Minimized);
        close.Dock = DockStyle.Right; maximize.Dock = DockStyle.Right; minimize.Dock = DockStyle.Right;
        _titleBar.Controls.Add(minimize); _titleBar.Controls.Add(maximize); _titleBar.Controls.Add(close);
        foreach (Control control in new Control[] { _titleBar, title }) control.MouseDown += DragWindow;
        _titleBar.DoubleClick += (_, _) => WindowState = WindowState == FormWindowState.Maximized ? FormWindowState.Normal : FormWindowState.Maximized;
        title.DoubleClick += (_, _) => WindowState = WindowState == FormWindowState.Maximized ? FormWindowState.Normal : FormWindowState.Maximized;
    }

    private static Button ChromeButton(string text, EventHandler click, bool danger = false)
    {
        var button = new Button { Text = text, Width = 46, Height = 37, FlatStyle = FlatStyle.Flat, ForeColor = Color.FromArgb(200, 214, 206), BackColor = Color.Transparent, TabStop = false, Font = new Font("Segoe MDL2 Assets", 8) };
        button.FlatAppearance.BorderSize = 0;
        button.FlatAppearance.MouseOverBackColor = danger ? Color.FromArgb(196, 43, 55) : Color.FromArgb(36, 50, 43);
        button.FlatAppearance.MouseDownBackColor = danger ? Color.FromArgb(150, 30, 42) : Color.FromArgb(28, 40, 34);
        button.Click += click;
        return button;
    }

    private void LayoutSurface()
    {
        var inset = WindowState == FormWindowState.Maximized ? 0 : 3;
        Padding = new Padding(inset);
        var width = Math.Max(0, ClientSize.Width - inset * 2);
        var height = Math.Max(0, ClientSize.Height - _titleBar.Height - inset * 2);
        _titleBar.SetBounds(inset, inset, width, _titleBar.Height);
        _contentSurface.SetBounds(inset, _titleBar.Bottom, width, height);
        _titleBar.BringToFront();
    }

    private void DragWindow(object? sender, MouseEventArgs e)
    {
        if (e.Button != MouseButtons.Left || e.Clicks > 1) return;
        ReleaseCapture();
        SendMessage(Handle, 0xA1, 0x2, 0);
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

    [DllImport("user32.dll")] private static extern bool ReleaseCapture();
    [DllImport("user32.dll")] private static extern IntPtr SendMessage(IntPtr hWnd, int msg, int wParam, int lParam);
}
