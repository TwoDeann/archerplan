param(
  [string]$Configuration = "Release",
  [string]$Runtime = "win-x64",
  [string]$Version = "0.19.0"
)

$ErrorActionPreference = "Stop"
$root = (Resolve-Path (Join-Path $PSScriptRoot "..\")).Path
$buildRoot = Join-Path $root "build\package"
$stage = Join-Path $buildRoot ("ArcherPlan-{0}-{1}" -f $Version, $Runtime)
$release = Join-Path $root "release"
$zipName = "ArcherPlan-{0}-{1}.zip" -f $Version, $Runtime
$zipPath = Join-Path $release $zipName
$checksumPath = Join-Path $release "$zipName.sha256"

function Assert-UnderRoot([string]$Path) {
  $full = [System.IO.Path]::GetFullPath($Path)
  $prefix = $root.TrimEnd([System.IO.Path]::DirectorySeparatorChar) + [System.IO.Path]::DirectorySeparatorChar
  if (-not $full.StartsWith($prefix, [System.StringComparison]::OrdinalIgnoreCase)) {
    throw "Path is outside the project root: $full"
  }
  return $full
}

New-Item -ItemType Directory -Force -Path $buildRoot, $release | Out-Null
if (Test-Path -LiteralPath $stage) { Remove-Item -LiteralPath (Assert-UnderRoot $stage) -Recurse -Force }
if (Test-Path -LiteralPath $zipPath) { Remove-Item -LiteralPath (Assert-UnderRoot $zipPath) -Force }
if (Test-Path -LiteralPath $checksumPath) { Remove-Item -LiteralPath (Assert-UnderRoot $checksumPath) -Force }

dotnet publish (Join-Path $root "ArcherPlan.Desktop\ArcherPlan.Desktop.csproj") `
  --configuration $Configuration `
  --runtime $Runtime `
  --self-contained true `
  --output $stage `
  -p:Version=$Version `
  -p:DebugType=None `
  -p:DebugSymbols=false `
  -p:PublishTrimmed=false
if ($LASTEXITCODE -ne 0) { throw "dotnet publish failed with exit code $LASTEXITCODE" }

@{
  Version = $Version
  Runtime = $Runtime
  Configuration = $Configuration
  Package = $zipName
  WebView2 = "Evergreen Runtime required"
} | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $stage "release-manifest.json") -Encoding utf8

Compress-Archive -Path (Join-Path $stage "*") -DestinationPath $zipPath -CompressionLevel Optimal
$sha256 = [System.Security.Cryptography.SHA256]::Create()
$hash = -join ($sha256.ComputeHash([System.IO.File]::ReadAllBytes($zipPath)) | ForEach-Object { $_.ToString("x2") })
$sha256.Dispose()
"$hash  $zipName" | Set-Content -LiteralPath $checksumPath -Encoding ascii

Write-Output "Package: $zipPath"
Write-Output "SHA256: $hash"
