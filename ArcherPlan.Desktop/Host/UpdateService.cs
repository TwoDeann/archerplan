using System.Diagnostics;
using System.Net;
using System.Security.Cryptography;
using System.Text.RegularExpressions;

namespace ArcherPlan.Desktop.Host;

/// <summary>
/// Checks GitHub Releases for a newer ArcherPlan and installs it in place.
/// The check follows the public /releases/latest redirect (no API key, no
/// API rate limit, so a whole campus behind one IP is fine); asset names are
/// fixed by packaging/Package.ps1. Installing downloads the EXE, verifies its
/// SHA-256 against the release's .sha256 file, swaps it into the running
/// EXE's path (a running EXE can be renamed, not overwritten) and restarts.
/// Plans and sign-ins live in %LOCALAPPDATA%, so they carry over.
/// </summary>
internal sealed class UpdateService
{
    public const string Repo = "TwoDeann/archerplan";
    private static readonly string LatestUrl = $"https://github.com/{Repo}/releases/latest";
    private static readonly TimeSpan Every = TimeSpan.FromHours(6);

    private readonly EventHub _events;
    private readonly Func<bool> _busy;
    private readonly Action<string, string> _notify;
    private readonly Action<string, string> _restartInto;
    private readonly HttpClient _probe = new(new HttpClientHandler { AllowAutoRedirect = false }) { Timeout = TimeSpan.FromSeconds(15) };
    private readonly HttpClient _download = new() { Timeout = TimeSpan.FromMinutes(10) };
    private readonly object _lock = new();
    private readonly SemaphoreSlim _checkGate = new(1, 1);
    private Status _status;
    private Task? _install;
    private string _notified = "";

    public sealed record Status(string Current, string Latest, bool Available, string Phase, int Progress, string Message, string ReleaseUrl, string CheckedAt, bool CanInstall);

    public UpdateService(EventHub events, Func<bool> busy, Action<string, string> notify, Action<string, string> restartInto)
    {
        _events = events; _busy = busy; _notify = notify; _restartInto = restartInto;
        foreach (var client in new[] { _probe, _download }) client.DefaultRequestHeaders.UserAgent.ParseAdd($"ArcherPlan/{Program.Version}");
        _status = new Status(Program.Version, "", false, "idle", 0, "", $"https://github.com/{Repo}/releases", "", CanReplaceSelf(out _));
    }

    public Status Current { get { lock (_lock) return _status; } }

    /// <summary>First check shortly after launch, then every 6 hours.</summary>
    public void Start(CancellationToken shutdown) => _ = Task.Run(async () =>
    {
        try
        {
            await Task.Delay(TimeSpan.FromSeconds(12), shutdown);
            while (!shutdown.IsCancellationRequested)
            {
                await CheckAsync();
                await Task.Delay(Every, shutdown);
            }
        }
        catch (OperationCanceledException) { }
    });

    public async Task<Status> CheckAsync()
    {
        if (!await _checkGate.WaitAsync(0)) return Current;
        try
        {
            if (Current.Phase is "downloading" or "installing") return Current;
            Set(s => s with { Phase = "checking", Message = "" });
            using var response = await _probe.GetAsync(LatestUrl);
            var location = response.Headers.Location?.ToString() ?? "";
            var latest = TagFromLocation(location);
            if (latest.Length == 0) throw new InvalidOperationException(response.StatusCode == HttpStatusCode.NotFound ? "No releases yet." : $"GitHub answered {(int)response.StatusCode}.");
            var available = IsNewer(Program.Version, latest);
            var status = Set(s => s with { Latest = latest, Available = available, Phase = "idle", Progress = 0, Message = "", ReleaseUrl = ReleasePage(latest), CheckedAt = DateTimeOffset.Now.ToString("o") });
            if (available && _notified != latest)
            {
                _notified = latest;
                _notify($"ArcherPlan {latest} is available", "Open ArcherPlan to update. Your plans stay.");
            }
            return status;
        }
        catch (Exception ex)
        {
            return Set(s => s with { Phase = "idle", Message = $"Couldn't check for updates: {ex.Message}", CheckedAt = DateTimeOffset.Now.ToString("o") });
        }
        finally { _checkGate.Release(); }
    }

    /// <summary>Starts download + install; progress arrives as "update" events.</summary>
    public Status Install()
    {
        lock (_lock)
        {
            if (_install is { IsCompleted: false } || !_status.Available) return _status;
            var error = !CanReplaceSelf(out var why) ? why : _busy() ? "Auto-enlist is about to run. Update after it finishes." : null;
            if (error is null)
            {
                _status = _status with { Phase = "downloading", Progress = 0, Message = "" };
                var version = _status.Latest;
                _install = Task.Run(() => InstallAsync(version));
            }
            else _status = _status with { Phase = "error", Message = error };
        }
        Publish();
        return Current;
    }

    private async Task InstallAsync(string version)
    {
        var name = AssetName(version);
        var baseUrl = $"https://github.com/{Repo}/releases/download/v{version}/";
        var folder = Path.Combine(AppPaths.Root, "updates");
        var temp = Path.Combine(folder, name + ".download");
        try
        {
            Directory.CreateDirectory(folder);
            var expected = ParseSha256(await _download.GetStringAsync(baseUrl + name + ".sha256"));
            if (expected.Length != 64) throw new InvalidOperationException("The release has no valid checksum.");

            using (var response = await _download.GetAsync(baseUrl + name, HttpCompletionOption.ResponseHeadersRead))
            {
                response.EnsureSuccessStatusCode();
                var total = response.Content.Headers.ContentLength ?? 0;
                await using var input = await response.Content.ReadAsStreamAsync();
                await using var output = new FileStream(temp, FileMode.Create, FileAccess.Write, FileShare.None, 1 << 16, useAsync: true);
                var buffer = new byte[1 << 16];
                long done = 0; var lastPercent = -1; var lastPublish = Stopwatch.StartNew();
                int read;
                while ((read = await input.ReadAsync(buffer)) > 0)
                {
                    await output.WriteAsync(buffer.AsMemory(0, read));
                    done += read;
                    var percent = total > 0 ? (int)(done * 100 / total) : 0;
                    if (percent != lastPercent && lastPublish.ElapsedMilliseconds > 250) { lastPercent = percent; lastPublish.Restart(); Set(s => s with { Progress = percent }); }
                }
            }

            await using (var check = File.OpenRead(temp))
            {
                var header = new byte[2];
                if (await check.ReadAsync(header) != 2 || header[0] != (byte)'M' || header[1] != (byte)'Z') throw new InvalidOperationException("The download isn't a Windows app.");
                check.Position = 0;
                var actual = Convert.ToHexString(await SHA256.HashDataAsync(check)).ToLowerInvariant();
                if (actual != expected) throw new InvalidOperationException("The download didn't match its checksum.");
            }

            Set(s => s with { Phase = "installing", Progress = 100 });
            var exe = Environment.ProcessPath!;
            var old = exe + ".old";
            TryDelete(old);
            File.Move(exe, old);
            try { File.Move(temp, exe); }
            catch { File.Move(old, exe); throw; }
            _restartInto(exe, $"--updated-from \"{old}\" --wait-pid {Environment.ProcessId}");
        }
        catch (Exception ex)
        {
            TryDelete(temp);
            Set(s => s with { Phase = "error", Progress = 0, Message = ex is UnauthorizedAccessException or IOException ? "ArcherPlan can't replace itself in this folder. Download the update from GitHub." : $"Update failed: {ex.Message}" });
        }
    }

    /// <summary>Runs in the new process: removes the previous EXE once the old process has let go of it.</summary>
    public static void CleanUpAfterUpdate(string oldPath)
    {
        if (string.IsNullOrWhiteSpace(oldPath) || !oldPath.EndsWith(".old", StringComparison.OrdinalIgnoreCase)) return;
        _ = Task.Run(async () =>
        {
            for (var i = 0; i < 20 && File.Exists(oldPath); i++)
            {
                TryDelete(oldPath);
                if (File.Exists(oldPath)) await Task.Delay(1500);
            }
        });
        TryDelete(Path.Combine(AppPaths.Root, "updates"), directory: true);
    }

    // ------------------------------------------------------------- helpers

    public static string AssetName(string version) => $"ArcherPlan-{version}-win-x64.exe";
    public static string ReleasePage(string version) => $"https://github.com/{Repo}/releases/tag/v{version}";

    /// <summary>".../releases/tag/v1.2.0" -> "1.2.0" (stable x.y.z tags only).</summary>
    public static string TagFromLocation(string location)
    {
        var match = Regex.Match(location ?? "", @"/releases/tag/v?(\d+\.\d+\.\d+)$");
        return match.Success ? match.Groups[1].Value : "";
    }

    public static bool IsNewer(string current, string candidate)
    {
        if (!System.Version.TryParse(Core(candidate), out var next)) return false;
        if (!System.Version.TryParse(Core(current), out var now)) return false; // dev builds don't update themselves
        return next > now;
        static string Core(string v) => Regex.Match(v ?? "", @"^\d+\.\d+\.\d+").Value;
    }

    public static string ParseSha256(string text) => Regex.Match(text ?? "", @"\b[0-9a-fA-F]{64}\b").Value.ToLowerInvariant();

    /// <summary>Only the packaged single-file EXE replaces itself (not dev builds).</summary>
    private static bool CanReplaceSelf(out string why)
    {
        why = "";
        var exe = Environment.ProcessPath ?? "";
        var singleFile = string.IsNullOrEmpty(typeof(Program).Assembly.Location);
        if (!singleFile || !exe.EndsWith(".exe", StringComparison.OrdinalIgnoreCase)) { why = "This build can't update itself. Download the update from GitHub."; return false; }
        return true;
    }

    private static void TryDelete(string path, bool directory = false)
    {
        try { if (directory) { if (Directory.Exists(path)) Directory.Delete(path, true); } else if (File.Exists(path)) File.Delete(path); } catch { }
    }

    private Status Set(Func<Status, Status> change)
    {
        Status next;
        lock (_lock) next = _status = change(_status);
        Publish();
        return next;
    }

    private void Publish() => _events.Publish("update", Current);
}
