# What a double-click on a demo does once the program is installed, tried with the real installer and a made-up demo:
# Windows starts the program with the file, and the demo opens and plays. After that: another program that opens demos
# keeps them, what Valve's Source games leave behind does not count as one, and the uninstaller takes away what the
# installer has told Windows, and nothing else.
# It installs and removes the program and changes what opens .dem files, so it only runs on a machine of GitHub.
#   pwsh tools/double-click-windows.ps1 -Setup release/CS-Demo-Studio-Setup-<version>.exe
param(
  [Parameter(Mandatory = $true)][string]$Setup,
  # how long the program gets to open the demo and to play it
  [int]$Seconds = 180
)
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\smoke-report.ps1"
if ($env:GITHUB_ACTIONS -ne 'true') { throw 'This changes what opens .dem files in Windows. It is for the machines of GitHub.' }

$class = 'CSDemoStudio.dem'
$classes = 'HKCU:\Software\Classes'
$exe = Join-Path $env:LOCALAPPDATA 'Programs\cs-demo-studio\CS Demo Studio.exe'
$uninstaller = Join-Path (Split-Path $exe) 'Uninstall CS Demo Studio.exe'

function Get-Default([string]$Key) { if (Test-Path -LiteralPath "$classes\$Key") { [string](Get-Item -LiteralPath "$classes\$Key").GetValue('') } else { '' } }
function Set-Default([string]$Key, [string]$Value) { New-Item -Path "$classes\$Key" -Force:(-not (Test-Path -LiteralPath "$classes\$Key")) -ErrorAction SilentlyContinue | Out-Null; Set-Item -LiteralPath "$classes\$Key" -Value $Value }
function Test-Listed { (Test-Path -LiteralPath "$classes\.dem\OpenWithProgids") -and ((Get-Item -LiteralPath "$classes\.dem\OpenWithProgids").GetValueNames() -contains $class) }
function Assert-Same([string]$What, $Is, $Should) { if ($Is -cne $Should) { throw "$What`: '$Is', expected '$Should'" }; Write-Host "ok: $What`: '$Is'" }
function Install-Program {
  Start-Process -FilePath $Setup -ArgumentList '/S' -Wait
  if (-not (Test-Path -LiteralPath $exe)) { throw 'The program was not installed' }
}
# Right after an installation a virus scanner can still hold the program, and the uninstaller leaves what it cannot delete.
function Wait-Free([string]$File) {
  for ($i = 0; $i -lt 240; $i++) {
    try { [IO.File]::Open($File, 'Open', 'Read', 'None').Dispose(); return } catch { Start-Sleep -Milliseconds 250 }
  }
  Write-Host "another program still holds $(Split-Path $File -Leaf)"
}
# (the uninstaller copies itself away and goes on from there: the one that was started ends at once)
function Uninstall-Program {
  for ($try = 1; $try -le 2 -and (Test-Path -LiteralPath $uninstaller); $try++) {
    Wait-Free $exe
    Start-Process -FilePath $uninstaller -ArgumentList '/S' -Wait
    for ($i = 0; $i -lt 120 -and ((Test-Path -LiteralPath $exe) -or (Test-Path -LiteralPath $uninstaller) -or (Test-Path -LiteralPath "$classes\$class")); $i++) { Start-Sleep -Milliseconds 250 }
  }
  if (Test-Path -LiteralPath $exe) { throw "The program was not removed. These are left: $((Get-ChildItem -LiteralPath (Split-Path $exe)).Name -join ', ')" }
}

$run = Join-Path ([IO.Path]::GetTempPath()) "kzds-double-click-$([Guid]::NewGuid().ToString('N'))"
try {
  Install-Program
  Assert-Same 'what opens a demo' (Get-Default '.dem') $class
  Assert-Same 'its command' (Get-Default "$class\shell\open\command") "`"$exe`" `"%1`""
  Assert-Same 'in the "Open with" list' (Test-Listed) $true

  # a demo somewhere, with a blank and an umlaut in its name, opened by Windows
  New-Item -ItemType Directory -Force -Path "$run\somewhere else", "$run\data" | Out-Null
  $demo = "$run\somewhere else\made up $([char]0xE4).dem"
  $shows = node "$PSScriptRoot\..\test\made-up-demo.ts" $demo | ConvertFrom-Json
  $env:KZDS_SMOKE = '1'
  $env:KZDS_SMOKE_DIR = "$run\data"
  $env:KZDS_SMOKE_REPORT = "$run\report.json"
  $env:KZDS_DOWNLOADS_DIR = "$run\downloads"
  $env:KZDS_VIDEOS_DIR = "$run\videos"
  # (Explorer starts it in the folder of the demo)
  Start-Process -FilePath $demo -WorkingDirectory (Split-Path $demo)
  for ($i = 0; $i -lt $Seconds * 2 -and -not (Test-Path -LiteralPath "$run\report.json"); $i++) { Start-Sleep -Milliseconds 500 }
  if (-not (Test-Path -LiteralPath "$run\report.json")) { throw "Windows did not start the program with the demo, or it did not say anything within $Seconds seconds" }
  Start-Sleep -Milliseconds 500
  $r = Get-Content -LiteralPath "$run\report.json" -Raw -Encoding UTF8 | ConvertFrom-Json
  $version = (Get-Content "$PSScriptRoot\..\package.json" -Raw | ConvertFrom-Json).version
  Write-Host "demo:     $($r.demo.title): $($r.demo.players) players, $($r.demo.rounds) rounds, $($r.demo.clips) clips; plays: $($r.plays)"
  Assert-Same 'the demo that opened' $r.file (Split-Path $demo -Leaf)
  Assert-Same 'the folder the program runs in' $r.folder (Split-Path $exe)
  $problems = @(Get-ReportProblem $r $version $shows)
  if ($problems.Count) { $r.log | ForEach-Object { Write-Host "  $_" }; throw ('The demo did not open as it should: ' + ($problems -join '; ')) }
  # (the program quits after its report)
  for ($i = 0; $i -lt 60 -and (Get-Process -Name 'CS Demo Studio' -ErrorAction SilentlyContinue); $i++) { Start-Sleep -Milliseconds 500 }

  Uninstall-Program
  Assert-Same 'what opens a demo once the program is gone' (Get-Default '.dem') ''
  Assert-Same 'in the "Open with" list' (Test-Listed) $false
  Assert-Same 'the class of the program is there' (Test-Path -LiteralPath "$classes\$class") $false

  # another program for demos keeps them
  Set-Default 'Somebody.Else\shell\open\command' '"C:\somebody else.exe" "%1"'
  Set-Default '.dem' 'Somebody.Else'
  Install-Program
  Assert-Same 'what opens a demo where another program does' (Get-Default '.dem') 'Somebody.Else'
  Assert-Same 'in the "Open with" list all the same' (Test-Listed) $true
  Uninstall-Program
  Assert-Same 'the other program still opens them' (Get-Default '.dem') 'Somebody.Else'

  # what an old game has left behind, and a program that is gone
  Set-Default 'Valve.Source\shell\open\command' '"C:\hl2.exe" "%1"'
  Set-Default '.dem' 'Valve.Source'
  Install-Program
  Assert-Same 'after a Source game' (Get-Default '.dem') $class
  Set-Default '.dem' 'Nobody.There'
  Install-Program
  Assert-Same 'after a program that is gone' (Get-Default '.dem') $class
  Uninstall-Program
  Assert-Same 'at the end' (Get-Default '.dem') ''
  Write-Host 'The double-click works.'
} finally {
  foreach ($name in 'KZDS_SMOKE', 'KZDS_SMOKE_DIR', 'KZDS_SMOKE_REPORT', 'KZDS_DOWNLOADS_DIR', 'KZDS_VIDEOS_DIR') { Remove-Item -Path "Env:$name" -ErrorAction SilentlyContinue }
  Remove-Item -LiteralPath $run -Recurse -Force -ErrorAction SilentlyContinue
}
