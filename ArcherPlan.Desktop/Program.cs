namespace ArcherPlan.Desktop;

static class Program
{
    internal const string WindowTitle = "ArcherPlan — DLSU Enlistment Companion";
    internal static readonly uint ShowExistingMessage = RegisterWindowMessage("ArcherPlan.Desktop.ShowExisting.v1");
    private static Mutex? _singleInstance;
    /// <summary>
    ///  The main entry point for the application.
    /// </summary>
    [STAThread]
    static void Main()
    {
        _singleInstance = new Mutex(initiallyOwned: true, name: "Local\\ArcherPlan.Desktop.SingleInstance", createdNew: out var createdNew);
        if (!createdNew)
        {
            FocusExistingInstance();
            return;
        }

        // To customize application configuration such as set high DPI settings or default font,
        // see https://aka.ms/applicationconfiguration.
        ApplicationConfiguration.Initialize();
        Application.Run(new Form1());

        _singleInstance.ReleaseMutex();
        _singleInstance.Dispose();
        _singleInstance = null;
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
