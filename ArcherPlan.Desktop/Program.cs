using System.Diagnostics;
using System.Reflection;
using Microsoft.Web.WebView2.Core;

namespace ArcherPlan.Desktop;

static class Program
{
    internal const string WindowTitle = "ArcherPlan";
    internal static readonly string Version = typeof(Program).Assembly.GetCustomAttribute<AssemblyInformationalVersionAttribute>()?.InformationalVersion?.Split('+')[0] ?? "dev";
    internal static readonly uint ShowExistingMessage = RegisterWindowMessage("ArcherPlan.Desktop.ShowExisting.v1");
    private static Mutex? _singleInstance;

    [STAThread]
    static void Main()
    {
        _singleInstance = new Mutex(initiallyOwned: true, name: "Local\\ArcherPlan.Desktop.SingleInstance", createdNew: out var createdNew);
        if (!createdNew)
        {
            FocusExistingInstance();
            return;
        }

        ApplicationConfiguration.Initialize();
        if (!WebView2Available())
        {
            var answer = MessageBox.Show(
                "ArcherPlan needs the Microsoft Edge WebView2 Runtime, which is missing on this PC.\n\nOpen the free Microsoft download page now? Install it, then start ArcherPlan again.",
                "ArcherPlan needs WebView2", MessageBoxButtons.YesNo, MessageBoxIcon.Information);
            if (answer == DialogResult.Yes)
                try { Process.Start(new ProcessStartInfo("https://go.microsoft.com/fwlink/p/?LinkId=2124703") { UseShellExecute = true }); } catch { }
            return;
        }
        Application.Run(new Form1());

        _singleInstance.ReleaseMutex();
        _singleInstance.Dispose();
        _singleInstance = null;
    }

    private static bool WebView2Available()
    {
        try { return !string.IsNullOrEmpty(CoreWebView2Environment.GetAvailableBrowserVersionString()); }
        catch { return false; }
    }

    private static void FocusExistingInstance()
    {
        for (var attempt = 0; attempt < 100; attempt++)
        {
            var handle = FindWindow(null, WindowTitle);
            if (handle != IntPtr.Zero)
            {
                ShowWindow(handle, 9);
                SetForegroundWindow(handle);
                SendMessage(handle, ShowExistingMessage, IntPtr.Zero, IntPtr.Zero);
                return;
            }
            Thread.Sleep(100);
        }
    }

    [System.Runtime.InteropServices.DllImport("user32.dll", CharSet = System.Runtime.InteropServices.CharSet.Unicode)]
    private static extern uint RegisterWindowMessage(string lpString);

    [System.Runtime.InteropServices.DllImport("user32.dll", CharSet = System.Runtime.InteropServices.CharSet.Unicode)]
    private static extern IntPtr FindWindow(string? lpClassName, string? lpWindowName);

    [System.Runtime.InteropServices.DllImport("user32.dll")]
    private static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

    [System.Runtime.InteropServices.DllImport("user32.dll")]
    private static extern bool SetForegroundWindow(IntPtr hWnd);

    [System.Runtime.InteropServices.DllImport("user32.dll")]
    private static extern IntPtr SendMessage(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);
}
