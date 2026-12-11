# Perpsdesk paper run on a Windows PC that stays on. PAPER ONLY: no keys, no wallets, no orders sent anywhere.
#
#   powershell -ExecutionPolicy Bypass -File scripts\paper-run.ps1
#
# Starts the worker (dashboard API on http://localhost:8788/api/state), the 1-minute sampler, and writes
# REPORT.md in the data folder every hour. Safe to re-run: it reuses the data folder and accounts.
# Stop with Ctrl+C (or close the window). Re-run to resume; positions and history persist in the data folder.
param(
  [string]$Data = "$HOME\perpsdesk-paper",
  [int]$Port = 8788
)
$ErrorActionPreference = "Stop"
$repo = Split-Path -Parent $PSScriptRoot
$worker = Join-Path $repo "apps\worker"
New-Item -ItemType Directory -Force $Data | Out-Null

# Paper mode, live public market data. LIVE_TRADING stays false and DRY_RUN true: nothing can trade.
$env:DATA_DIR = $Data
$env:MOCK = "false"
$env:LIVE_TRADING = "false"
$env:DRY_RUN = "true"
$env:LOOP_MS = "5000"
$env:PORT = "$Port"

Push-Location $repo
if (-not (Test-Path (Join-Path $repo "node_modules"))) { npm install }
Pop-Location

Push-Location $worker
npx tsx src/cli/paperGrid.ts

$log = Join-Path $Data "worker.log"
$w = Start-Process -FilePath "npx.cmd" -ArgumentList "tsx", "src/index.ts" -WorkingDirectory $worker -NoNewWindow -PassThru -RedirectStandardOutput $log -RedirectStandardError "$log.err"
Write-Host "worker pid $($w.Id), log $log"
for ($i = 0; $i -lt 60; $i++) {
  try { Invoke-WebRequest -UseBasicParsing "http://localhost:$Port/api/state" -TimeoutSec 5 | Out-Null; break } catch { Start-Sleep 3 }
}
$s = Start-Process -FilePath "npx.cmd" -ArgumentList "tsx", "src/cli/paperReport.ts", "sample", "--url", "http://localhost:$Port", "--out", (Join-Path $Data "paper.jsonl"), "--every", "60" -WorkingDirectory $worker -NoNewWindow -PassThru -RedirectStandardOutput (Join-Path $Data "sampler.log") -RedirectStandardError (Join-Path $Data "sampler.err")
Write-Host "sampler pid $($s.Id). Dashboard data: http://localhost:$Port/api/state"

try {
  while ($true) {
    Start-Sleep 3600
    if ($w.HasExited) { Write-Host "worker exited; restart this script"; break }
    npx tsx src/cli/paperReport.ts report --out (Join-Path $Data "paper.jsonl") --md (Join-Path $Data "REPORT.md") | Out-Null
    Write-Host "$(Get-Date -Format u) REPORT.md updated"
  }
} finally {
  foreach ($p in @($w, $s)) { if ($p -and -not $p.HasExited) { Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue } }
  Pop-Location
}
