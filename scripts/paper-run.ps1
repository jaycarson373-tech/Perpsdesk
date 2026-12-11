# Perpsdesk paper run on a Windows PC that stays on. PAPER ONLY: no keys, no wallets, no orders sent anywhere.
#
#   powershell -ExecutionPolicy Bypass -File scripts\paper-run.ps1              # run now, in this window
#   powershell -ExecutionPolicy Bypass -File scripts\paper-run.ps1 -Install     # also auto-start hidden at every logon
#   powershell -ExecutionPolicy Bypass -File scripts\paper-run.ps1 -Uninstall   # remove the auto-start
#   powershell -ExecutionPolicy Bypass -File scripts\paper-run.ps1 -NewRun      # archive the old data, fresh grid
#   powershell -ExecutionPolicy Bypass -File scripts\paper-run.ps1 -NewRun -Install   # both: fresh grid, auto-start
#
# Starts the worker (dashboard API on http://localhost:8788/api/state) and the 1-minute sampler, restarts either one
# within a minute if it dies, and writes REPORT.md in the data folder every hour. Safe to re-run: it reuses the data
# folder and accounts, and if a copy is already running it just says so and exits.
param(
  [string]$Data = "$HOME\perpsdesk-paper",
  [int]$Port = 8788,
  [switch]$Install,
  [switch]$Uninstall,
  [switch]$NewRun
)
$ErrorActionPreference = "Stop"
$repo = Split-Path -Parent $PSScriptRoot
$worker = Join-Path $repo "apps\worker"
$taskName = "PerpsdeskPaperRun"

if ($Uninstall) {
  Unregister-ScheduledTask -TaskName $taskName -Confirm:$false -ErrorAction SilentlyContinue
  Write-Host "auto-start removed"
  return
}
function Test-Running { try { Invoke-WebRequest -UseBasicParsing "http://localhost:$Port/api/state" -TimeoutSec 5 | Out-Null; $true } catch { $false } }
if ($NewRun -and (Test-Path $Data)) {
  if (Test-Running) { Write-Host "a paper desk is running on :$Port; stop it first (-Uninstall, or close its window), then use -NewRun"; return }
  $archive = "$Data-$(Get-Date -Format yyyyMMdd-HHmm)"
  Move-Item $Data $archive
  Write-Host "old run archived to $archive"
}
if ($Install) {
  # Current user only, at logon, hidden window, restarts if it ever stops. No admin rights, no stored password.
  $ps = (Get-Command powershell.exe).Source
  $action = New-ScheduledTaskAction -Execute $ps -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$PSCommandPath`" -Data `"$Data`" -Port $Port"
  $trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
  $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -StartWhenAvailable
  Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null
  Start-ScheduledTask -TaskName $taskName
  Write-Host "auto-start installed and started (hidden). Check: http://localhost:$Port/api/state   Logs: $Data"
  Write-Host "Keep the PC from sleeping: Settings > System > Power > Sleep = Never (while plugged in)."
  return
}

# Already running? Don't start a second desk on the same port.
if (Test-Running) { Write-Host "a paper desk is already answering on :$Port; nothing to do"; return }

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

# node directly (not the npx wrapper) so a restart kills the real process and frees the port.
$log = Join-Path $Data "worker.log"
function Start-Worker {
  Start-Process -FilePath "node" -ArgumentList "--import", "tsx", "src/index.ts" -WorkingDirectory $worker -WindowStyle Hidden -PassThru -RedirectStandardOutput $log -RedirectStandardError "$log.err"
}
function Start-Sampler {
  Start-Process -FilePath "node" -ArgumentList "--import", "tsx", "src/cli/paperReport.ts", "sample", "--url", "http://localhost:$Port", "--out", (Join-Path $Data "paper.jsonl"), "--every", "60" -WorkingDirectory $worker -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $Data "sampler.log") -RedirectStandardError (Join-Path $Data "sampler.err")
}
function Test-Api { try { Invoke-WebRequest -UseBasicParsing "http://localhost:$Port/api/state" -TimeoutSec 10 | Out-Null; $true } catch { $false } }

$w = Start-Worker
Write-Host "worker pid $($w.Id), log $log"
for ($i = 0; $i -lt 60; $i++) { if (Test-Api) { break }; Start-Sleep 3 }
$s = Start-Sampler
Write-Host "sampler pid $($s.Id). Dashboard data: http://localhost:$Port/api/state"

$lastReport = Get-Date
$fails = 0
try {
  while ($true) {
    Start-Sleep 60
    # Supervisor: restart whatever died. A worker that stops answering for 3 minutes is restarted too.
    if ($w.HasExited) { Write-Host "$(Get-Date -Format u) worker exited ($($w.ExitCode)); restarting"; $w = Start-Worker; $fails = 0 }
    elseif (Test-Api) { $fails = 0 }
    elseif (++$fails -ge 3) { Write-Host "$(Get-Date -Format u) worker not answering; restarting"; Stop-Process -Id $w.Id -Force -ErrorAction SilentlyContinue; $w = Start-Worker; $fails = 0 }
    if ($s.HasExited) { Write-Host "$(Get-Date -Format u) sampler exited; restarting"; $s = Start-Sampler }
    if (((Get-Date) - $lastReport).TotalMinutes -ge 60) {
      npx tsx src/cli/paperReport.ts report --out (Join-Path $Data "paper.jsonl") --md (Join-Path $Data "REPORT.md") | Out-Null
      Write-Host "$(Get-Date -Format u) REPORT.md updated"
      $lastReport = Get-Date
    }
  }
} finally {
  foreach ($p in @($w, $s)) { if ($p -and -not $p.HasExited) { Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue } }
  Pop-Location
}
