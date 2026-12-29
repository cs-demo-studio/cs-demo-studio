# Starts a built program once without a window (KZDS_SMOKE=1, electron/smoke.ts) and fails when a person
# could not use it: the main window or the Open Demo window does not come up, the desktop bridge or the
# local server does not answer, the sample match or a made-up demo opened from the list does not show its
# players, rounds and clips, an edit is not saved, or the program itself says that a part of it does not work. Needs Node to
# write that demo, but no game and no graphics card. Used by the GitHub Actions workflows. What counts as
# a problem in the program's report is in smoke-report.ps1.
#   pwsh tools/smoke-windows.ps1 -Exe "<path to CS Demo Studio.exe>" -Version 1.0.0
param(
  [Parameter(Mandatory = $true)][string]$Exe,
  [Parameter(Mandatory = $true)][string]$Version,
  # how long the program gets before it is stopped
  [int]$Seconds = 180
)
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\smoke-report.ps1"
function Stop-Check([string[]]$Problems) {
  Write-Host 'problems:'; $Problems | ForEach-Object { Write-Host "  $_" }
  throw ('Smoke test failed: ' + ($Problems -join '; '))
}
if (-not (Test-Path -LiteralPath $Exe)) { throw "Program not found: $Exe" }
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw 'Node.js is needed to write the made-up demo' }

# everything of this run is in a folder of its own, which is deleted at the end
$run = Join-Path ([IO.Path]::GetTempPath()) "kzds-launch-check-$([Guid]::NewGuid().ToString('N'))"
$demo = 'made-up.dem'
$settings = @{
  KZDS_SMOKE         = '1'
  KZDS_SMOKE_DEMO    = $demo
  KZDS_SMOKE_DIR     = "$run\data"
  KZDS_DOWNLOADS_DIR = "$run\downloads"
  KZDS_VIDEOS_DIR    = "$run\videos"
}
$before = @{}
try {
  $demos = "$run\downloads\CS Demo Studio"   # where the program keeps downloaded demos
  foreach ($folder in $demos, "$run\data") { New-Item -ItemType Directory -Force -Path $folder | Out-Null }
  $shows = node "$PSScriptRoot\..\test\made-up-demo.ts" "$demos\$demo" | ConvertFrom-Json
  if (-not $shows.players -or -not (Test-Path -LiteralPath "$demos\$demo")) { throw 'The made-up demo could not be written' }

  foreach ($name in $settings.Keys) {
    $before[$name] = [Environment]::GetEnvironmentVariable($name)
    Set-Item -Path "Env:$name" -Value $settings[$name]
  }
  $p = Start-Process -FilePath $Exe -RedirectStandardOutput "$run\stdout.txt" -RedirectStandardError "$run\stderr.txt" -NoNewWindow -PassThru
  $ended = $p.WaitForExit($Seconds * 1000)
  if (-not $ended) { try { taskkill /PID $p.Id /T /F | Out-Null } catch { } }

  $lines = @(Get-Content -LiteralPath "$run\stdout.txt" -Encoding UTF8)
  $line = $lines | Where-Object { $_ -like 'KZDS_SMOKE {*' } | Select-Object -First 1
  if (-not $ended -or -not $line) {
    Write-Host '--- stdout'; $lines | Write-Host
    Write-Host '--- stderr'; Get-Content -LiteralPath "$run\stderr.txt" -Encoding UTF8 | Write-Host
    if (-not $ended) { Stop-Check "the program did not finish its smoke test within $Seconds seconds" }
    Stop-Check 'the program did not print its KZDS_SMOKE report'
  }
  $r = $line.Substring('KZDS_SMOKE '.Length) | ConvertFrom-Json
  Write-Host "version:  $($r.version)"
  Write-Host "title:    $($r.page.title)"
  Write-Host "bridge:   $($r.page.bridge)"
  Write-Host "windows:  $($r.windows -join ', ')"
  foreach ($d in @($r.sample, $r.demo) | Where-Object { $_ }) { Write-Host "demo:     $($d.title): $($d.players) players, $($d.rounds) rounds, $($d.clips) clips" }
  Write-Host "config:   $($r.page.config | ConvertTo-Json -Compress)"
  if ($r.problems) { Write-Host 'the program says:'; $r.problems | ForEach-Object { Write-Host "  $_" } }
  Write-Host 'console:'; $r.log | ForEach-Object { Write-Host "  $_" }

  $problems = @(Get-ReportProblem $r $Version $shows)
  if ($problems.Count) { Stop-Check $problems }
  Write-Host 'Smoke test passed.'
} finally {
  foreach ($name in $before.Keys) {
    if ($null -eq $before[$name]) { Remove-Item -Path "Env:$name" -ErrorAction SilentlyContinue } else { Set-Item -Path "Env:$name" -Value $before[$name] }
  }
  # a process of the program that is still ending can hold a file for a moment
  for ($i = 0; $i -lt 40 -and (Test-Path -LiteralPath $run); $i++) {
    if ($i) { Start-Sleep -Milliseconds 250 }
    Remove-Item -LiteralPath $run -Recurse -Force -ErrorAction SilentlyContinue
  }
}
