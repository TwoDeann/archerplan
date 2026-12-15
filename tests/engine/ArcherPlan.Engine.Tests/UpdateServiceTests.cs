using System.Text.Json;
using ArcherPlan.Desktop.Host;
using Xunit;

namespace ArcherPlan.Engine.Tests;

public class UpdateServiceTests
{
    [Theory]
    [InlineData("https://github.com/TwoDeann/archerplan/releases/tag/v1.2.0", "1.2.0")]
    [InlineData("https://github.com/TwoDeann/archerplan/releases/tag/1.10.3", "1.10.3")]
    [InlineData("https://github.com/TwoDeann/archerplan/releases/tag/v1.2.0-beta", "")]
    [InlineData("https://github.com/TwoDeann/archerplan/releases", "")]
    [InlineData("", "")]
    public void ReadsTheLatestTagFromTheRedirect(string location, string expected) => Assert.Equal(expected, UpdateService.TagFromLocation(location));

    [Theory]
    [InlineData("1.1.0", "1.2.0", true)]
    [InlineData("1.2.0", "1.10.0", true)]
    [InlineData("1.2.0", "1.2.0", false)]
    [InlineData("1.3.0", "1.2.9", false)]
    [InlineData("1.0.0-preview", "1.0.1", true)]
    [InlineData("dev", "9.9.9", false)]
    public void ComparesVersionsNumerically(string current, string candidate, bool newer) => Assert.Equal(newer, UpdateService.IsNewer(current, candidate));

    [Fact]
    public void ReadsTheChecksumFileAndAssetNames()
    {
        Assert.Equal(new string('a', 64), UpdateService.ParseSha256(new string('A', 64) + "  ArcherPlan-1.2.0-win-x64.exe\r\n"));
        Assert.Equal("", UpdateService.ParseSha256("not a hash"));
        Assert.Equal("ArcherPlan-1.2.0-win-x64.exe", UpdateService.AssetName("1.2.0"));
    }

    /// <summary>Live: GitHub's /releases/latest redirect names a stable tag. Opt in with ARCHERPLAN_NETWORK_TESTS=1.</summary>
    [Fact]
    public async Task FindsTheLatestReleaseOnGitHub()
    {
        if (Environment.GetEnvironmentVariable("ARCHERPLAN_NETWORK_TESTS") != "1") return;
        string notified = "";
        var service = new UpdateService(new EventHub(), () => false, (title, _) => notified = title, (_, _) => { });
        var status = await service.CheckAsync();
        Assert.Matches(@"^\d+\.\d+\.\d+$", status.Latest);
        Assert.Equal("", status.Message);
        Assert.Equal(UpdateService.IsNewer(status.Current, status.Latest), status.Available);
        Assert.Equal(status.Available, notified.Length > 0);
    }
}
