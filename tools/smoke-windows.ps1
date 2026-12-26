# Starts a built program once without a window (KZDS_SMOKE=1, electron/smoke.ts) and fails when a person
# could not use it: the main window or the Open Demo window does not come up, the page reports an error,
# the desktop bridge or the local server does not answer, or a made-up demo opened from the list does
# not show its players, rounds and clips. Needs Node to write that demo, but no game and no graphics
# card. Used by the GitHub Actions workflows.
#   pwsh tools/smoke-windows.ps1 -Exe "<path to Kill-Zone Demo Studio.exe>" -Version 1.0.0
param(
  [Parameter(Mandatory = $true)][string]$Exe,
  [Parameter(Mandatory = $true)][string]$Version,
  # how long the program gets before it is stopped
  [int]$Seconds = 180
)
$ErrorActionPreference = 'Stop'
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
  $demos = "$run\downloads\Kill-Zone Demo Studio"   # where the program keeps downloaded demos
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
  if ($r.demo) { Write-Host "demo:     $($r.demo.title): $($r.demo.players) players, $($r.demo.rounds) rounds, $($r.demo.clips) clips" }
  Write-Host "config:   $($r.page.config | ConvertTo-Json -Compress)"
  Write-Host 'console:'; $r.log | ForEach-Object { Write-Host "  $_" }

  $problems = @()
  if ($r.version -ne $Version) { $problems += "version is $($r.version), expected $Version" }
  if ($r.page.error) { $problems += "page error: $($r.page.error)" }
  else {
    if ($r.page.title -ne 'Kill-Zone Demo Studio') { $problems += "page title is '$($r.page.title)'" }
    if ($r.page.bridge -ne $Version) { $problems += "desktop bridge answered '$($r.page.bridge)'" }
    if (-not $r.page.config.outputDir) { $problems += 'the local server did not return the settings' }
    if ($r.page.text -match 'could not start') { $problems += 'the page says that it could not start' }
    if ($r.missing) { $problems += "did not come: $($r.missing)" }
    elseif ($r.windows -notcontains 'Open Demo') { $problems += 'the Open Demo window did not come' }
    elseif (-not $r.demo) { $problems += "$demo was not opened" }
    else {
      foreach ($what in 'players', 'rounds', 'clips') {
        if ($r.demo.$what -ne $shows.$what) { $problems += "$($r.demo.$what) $what on screen, expected $($shows.$what)" }
      }
    }
  }
  # An error in the console means that a part of the program failed; a model or a sound that is only not
  # there is a warning. Two errors are normal: the browser's note that a size is settled in the next
  # frame, and that there is no HUD without Counter-Strike 1.6.
  $normal = @('error: ResizeObserver loop')
  if (-not $r.page.config.gameFound) { $normal += 'error: [studio] HUD unavailable Error: sprites/hud.txt not found in the game folders' }
  $errors = @($r.log | Where-Object {
    $entry = $_
    ($entry.StartsWith('error: ') -and -not ($normal | Where-Object { $entry.StartsWith($_) })) -or
      $entry -match 'violates the following Content Security Policy directive|Failed to load module script'
  } | ForEach-Object { ($_ -split "`n")[0] } | Select-Object -Unique)
  foreach ($entry in $errors | Select-Object -First 5) { $problems += "the page reported '$entry'" }
  if ($errors.Count -gt 5) { $problems += "and $($errors.Count - 5) more errors" }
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
