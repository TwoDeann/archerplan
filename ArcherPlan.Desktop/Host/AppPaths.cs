using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace ArcherPlan.Desktop.Host;

internal static class AppPaths
{
    public static readonly string Root = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "ArcherPlan");
    public static string WebView2 => Path.Combine(Root, "WebView2");
    public static string Cache(string profileKey, string termId) => Path.Combine(Root, "cache", Safe(profileKey), Safe(termId));
    public static string ProfileCache(string profileKey) => Path.Combine(Root, "cache", Safe(profileKey));
    public static string Jobs(string profileKey) => Path.Combine(Root, "jobs", Safe(profileKey));
    public static string Settings => Path.Combine(Root, "settings.json");

    public static string Safe(string value)
    {
        var cleaned = Regex.Replace(value ?? "", @"[^A-Za-z0-9_\-]", "_");
        return string.IsNullOrWhiteSpace(cleaned) ? "_" : cleaned[..Math.Min(cleaned.Length, 80)];
    }

    /// <summary>Write via a temp file + rename so a crash never leaves half a file.</summary>
    public static async Task WriteAtomicAsync(string path, string content)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        var temp = path + ".tmp";
        await File.WriteAllTextAsync(temp, content, new UTF8Encoding(false));
        File.Move(temp, path, overwrite: true);
    }

    public static JsonElement? ReadJson(string path)
    {
        try
        {
            if (!File.Exists(path)) return null;
            using var document = JsonDocument.Parse(File.ReadAllText(path));
            return document.RootElement.Clone();
        }
        catch { return null; }
    }
}
