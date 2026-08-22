param(
  [string]$Configuration = "Release",
  [string]$Runtime = "win-x64",
  [string]$Version = "0.19.3"
)

$ErrorActionPreference = "Stop"
$root = (Resolve-Path (Join-Path $PSScriptRoot "..\")).Path
$buildRoot = Join-Path $root "build\package"
$stage = Join-Path $buildRoot ("ArcherPlan-{0}-{1}" -f $Version, $Runtime)
$release = Join-Path $root "release"
$exeName = "ArcherPlan-{0}-{1}.exe" -f $Version, $Runtime
$exePath = Join-Path $release $exeName
$checksumPath = Join-Path $release "$exeName.sha256"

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
if (Test-Path -LiteralPath $exePath) { Remove-Item -LiteralPath (Assert-UnderRoot $exePath) -Force }
if (Test-Path -LiteralPath $checksumPath) { Remove-Item -LiteralPath (Assert-UnderRoot $checksumPath) -Force }

dotnet publish (Join-Path $root "ArcherPlan.Desktop\ArcherPlan.Desktop.csproj") `
  --configuration $Configuration `
  --runtime $Runtime `
  --self-contained true `
  --output $stage `
  -p:Version=$Version `
  -p:DebugType=None `
  -p:DebugSymbols=false `
  -p:PublishTrimmed=true `
  -p:TrimMode=partial `
  -p:_SuppressWinFormsTrimError=true `
  -p:PublishSingleFile=true `
  -p:IncludeNativeLibrariesForSelfExtract=true `
  -p:IncludeAllContentForSelfExtract=true `
  -p:EnableCompressionInSingleFile=true
if ($LASTEXITCODE -ne 0) { throw "dotnet publish failed with exit code $LASTEXITCODE" }

$publishedFiles = @(Get-ChildItem -LiteralPath $stage -File -Recurse)
if ($publishedFiles.Count -ne 1 -or $publishedFiles[0].Name -ne "ArcherPlan.Desktop.exe") {
  throw "Single-file publish produced unexpected output: $($publishedFiles.Name -join ', ')"
}

Move-Item -LiteralPath (Join-Path $stage "ArcherPlan.Desktop.exe") -Destination $exePath -Force
Remove-Item -LiteralPath (Assert-UnderRoot $stage) -Recurse -Force
$sha256 = [System.Security.Cryptography.SHA256]::Create()
$hash = -join ($sha256.ComputeHash([System.IO.File]::ReadAllBytes($exePath)) | ForEach-Object { $_.ToString("x2") })
$sha256.Dispose()
"$hash  $exeName" | Set-Content -LiteralPath $checksumPath -Encoding ascii

Write-Output "Release EXE: $exePath"
Write-Output "SHA256: $hash"
