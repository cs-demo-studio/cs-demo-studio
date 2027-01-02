# What is wrong with a program, going by the report of its launch check (smoke-windows.ps1, which starts
# the program; electron/smoke.ts makes the report). Gives one sentence for each problem, and nothing for a
# program that a person could use.
#   $Report   the report, from JSON
#   $Version  the version the program should have
#   $Shows    how many players, rounds and clips of the demo must be on screen
function Get-ReportProblem($Report, [string]$Version, $Shows) {
  $problems = @()
  $sample = @{ players = 10; rounds = 2; clips = 8 }   # what the sample match has in it
  if ($Report.version -ne $Version) { $problems += "version is $($Report.version), expected $Version" }
  if ($Report.page.error) { $problems += "page error: $($Report.page.error)" }
  else {
    if ($Report.page.title -ne 'CS Demo Studio') { $problems += "page title is '$($Report.page.title)'" }
    if ($Report.page.bridge -ne $Version) { $problems += "desktop bridge answered '$($Report.page.bridge)'" }
    if (-not $Report.page.config.outputDir) { $problems += 'the local server did not return the settings' }
    if ($Report.page.text -match 'could not start') { $problems += 'the page says that it could not start' }
    if ($Report.missing) { $problems += "did not come: $($Report.missing)" }
    elseif ($Report.file) {
      # started with a demo, as by a double-click on one: that one comes up by itself and plays
      if (-not $Report.plays) { $problems += 'the demo does not play' }
      foreach ($what in 'players', 'rounds', 'clips') {
        if ($Report.demo.$what -ne $Shows.$what) { $problems += "$($Report.demo.$what) $what on screen, expected $($Shows.$what)" }
      }
    }
    elseif ($Report.windows -notcontains 'Open Demo') { $problems += 'the Open Demo window did not come' }
    elseif ($Report.windows[0] -eq 'Open Demo' -and ($Report.page.config.firstStart -or -not $Report.page.config.gameFound)) { $problems += 'the window of the first start did not come' }
    elseif ($Report.windows[0] -ne 'Open Demo' -and -not $Report.sample) { $problems += 'the sample match was not opened' }
    elseif (-not $Report.demo) { $problems += 'the demo was not opened' }
    else {
      foreach ($what in 'players', 'rounds', 'clips') {
        if ($Report.demo.$what -ne $Shows.$what) { $problems += "$($Report.demo.$what) $what on screen, expected $($Shows.$what)" }
        if ($Report.sample -and $Report.sample.$what -ne $sample.$what) { $problems += "$($Report.sample.$what) $what of the sample match on screen, expected $($sample.$what)" }
      }
      if ($Report.demo.clips -and -not $Report.saved) { $problems += 'an edit was gone after the page was loaded again' }
    }
  }
  # Without Counter-Strike 1.6 there is no map and no HUD, and the program says all that. That is normal on a PC
  # without the game; anything else the program says about itself is not.
  $noGame = -not $Report.page.config.gameFound
  foreach ($text in $Report.problems) {
    if ($noGame -and $text -match '^Counter-Strike 1\.6 was not found|^Map \S+ not shown: Map file \S+ was not found|^HUD: sprites/hud\.txt not found in the game folders') { continue }
    $problems += "the program says '$text'"
  }
  # Its console. An error means that something failed, and so does a warning of the program, which starts
  # with the name of a part ("[project] ..."). Normal are only the warnings of the parts that read the
  # game's files and draw, about a file that is not there or what the PC's graphics card cannot do. The
  # browser's own warnings have no such name; its one normal error is the note that a size is settled in
  # the next frame.
  $normal = @('^error: ResizeObserver loop', '^warning: \[(viewer|map|hud|audio)\] .*(not found|missing|this graphics card cannot)')
  if ($noGame) { $normal += '^error: \[studio\] HUD unavailable Error: sprites/hud\.txt not found in the game folders' }
  $bad = @($Report.log | Where-Object {
    $_ -match '^error: |^warning: \[\w+\] |violates the following Content Security Policy directive|Failed to load module script' -and $_ -notmatch ($normal -join '|')
  } | ForEach-Object { ($_ -split "`n")[0] } | Select-Object -Unique)
  foreach ($entry in $bad | Select-Object -First 5) { $problems += "the page reported '$entry'" }
  if ($bad.Count -gt 5) { $problems += "and $($bad.Count - 5) more" }
  $problems
}
