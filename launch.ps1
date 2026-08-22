$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$port = 4173
$health = "http://127.0.0.1:$port/api/health"
$running = $false
try {
  $result = Invoke-RestMethod -Uri $health -TimeoutSec 1
  $running = $result.ok -eq $true
} catch { $running = $false }
if (-not $running) {
  Start-Process -FilePath "node" -ArgumentList "server.mjs" -WorkingDirectory $root -WindowStyle Hidden
  Start-Sleep -Milliseconds 800
}
$chromeCandidates = @(
  "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
  "$env:ProgramFiles(x86)\Google\Chrome\Application\chrome.exe",
  "$env:LocalAppData\Google\Chrome\Application\chrome.exe"
)
$chrome = $chromeCandidates | Where-Object { Test-Path $_ } | Select-Object -First 1
if ($chrome) {
  Start-Process -FilePath $chrome -ArgumentList "--app=http://127.0.0.1:$port" -WorkingDirectory $root
} else {
  Start-Process "http://127.0.0.1:$port"
}
