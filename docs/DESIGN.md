# CS Demo Studio: design notes

A Windows program that opens Counter-Strike 1.6 demos (`.dem`, GoldSrc protocol 48), draws them
itself in 3D from the user's installed game files (the game is never started), and cuts raw clips
from them, with optional editing tools. It looks like CS 1.6's own menus (VGUI2 "Tracker" scheme) and in-game HUD.

## What it does

- A window at the first start: a sample match, the person's demos, the folder of the game. While the game is not
  found it says what to do ("The first start and the sample match").
- Open Demo dialog, on the tab used last (at first "On this PC"): "On this PC" lists the
  demos in `cstrike`, the download folder, any extra folders, the video folder and earlier downloads
  (newest first); "Browse..." or drag and drop opens a `.dem` from anywhere. Each web site with demos has a
  tab of its own: kill-zone.net, the10man.net and the ones the person added ("Web sites with demos"). A
  demo is downloaded and unpacked into the download folder before it opens.
- Network traffic: those tabs, and only when the person does something there, such as a click or typing in
  "Find" (at a start they wait for that, also when it is the tab used last); the missing server files of a
  demo ("A server's own files"); the update check of the built program ("Updates and releases"); the clip
  site, when the person presses Upload or signs out there, and for as long as an upload that was given up still has
  to be deleted there, also at the next start ("Sharing a clip"). Nothing else.
- Parses the whole demo once (Web Worker, progress bar), then plays it with random access.
- 3D view: the map (BSP + WAD textures + lightmaps + sky), players (studio models with CS
  animations, held weapons), first-person weapon, grenades/bomb/doors, smoke clouds, explosions,
  corpses, and what shots and hits leave: bullet holes, wall puffs, sparks, shell casings,
  blood sprays, headshot blood jets, blood and scorch marks, spray logos, the pieces of broken
  crates, glass and grates, the light of explosions and muzzle flashes, the round shadow under
  players, and the flashbang whiteout (see "Bullets and blood" below). First person of any player
  (exact camera for the player who recorded), third person chase, free camera.
- X-ray toggle: players through walls in team colours (CS2 style glow).
- CS 1.6 HUD drawn from the game's own sprites: health, armor, clock, money, ammo, kill feed with
  weapon icons, crosshair, chat and radio lines, the game's centre messages, plant and defuse bar,
  damage marks, spectator panel, scoreboard.
- Playback bar like the CS2 demo viewer: play/pause, speed 0.25x-8x, previous/next round,
  previous/next kill, a round strip (one cell per round, winner colour, the watched player's kills
  as marks with 3K/4K/ACE badges); click a round to jump to its start (end of freeze time).
- Players panel: "All players" and both teams, K/D, kills this round; click a player to watch them
  and show their clips, click them again (or "All players") to show everybody's.
- The Rounds list under the players: score, how each round ended, and the watched player's kills in it.
- Making a video is three screens, picked in the top bar (`StudioState.screen`): Clips, Edit,
  Export. The project of the open demo (`src/highlights/project.ts`) holds what all three work on.
  - Clips (`src/highlights/`): highlights are found automatically per player (`detect.ts`, numbers
    in `config.ts`): multi-kills (kills in a round at most `MULTIKILL_GAP` apart, one clip: 2K / 3K
    / 4K / ACE), won 1vX clutches, and single kills with a tag from `SPECIAL_KILLS` (headshot,
    wallbang, noscope, through smoke, jump shot). A clip has at least `CLIP_PAD_BEFORE` seconds before
    its first kill and `CLIP_PAD_AFTER` after its last, or fewer where the freeze time or the next round
    is closer than that, and an edge that lies in a fight of the player (his shots, his death, hits he
    takes in his own recording) moves outwards to a calm moment (`calmEdge`). When he is killed a moment
    later the clip ends before that, if it has `CLIP_PAD_LEAST` seconds by then. Which kills make up a
    clip is worked out with the narrower ranges of older versions, because a clip's id is made of its
    kills. The user adds their own with mark in / mark out and "Add clip". A clip only has a rough cut
    here: its start and end, set with the handles of the timeline under the view (`timeline.ts`). A
    ticked clip is kept: it goes on the movie's timeline. A clip can be thrown away (and brought back),
    or sent straight to Export. See also "Whole rounds".
  - Edit (`src/edit/`): the movie timeline (`timeline.ts`) shows the kept clips one after another
    in movie time. It is magnetic: positions come from the render plan, so after a split, trim,
    delete or reorder everything closes up, and an item's effects and markers move with it. Under
    the clips, one lane each for camera, zoom, focus, speed, pauses, x-ray, hidden HUD, motion blur and the row of faces;
    between clips, the transition into each (hard cut by default, crossfade, fade to black, whip
    pan, zoom punch, glitch). Kills, deaths and bomb moments of each clip's player are marked. The
    side panel (`panel.ts`) has the order of the clips, the cameras of the picked clip as a strip
    of pictures, a board with a line per effect and a square per kill, and one place for the
    settings of what is picked: see "The side panel of the Edit screen". Camera paths are drawn in
    the 3D view (`pathview.ts`); see also "Camera paths and field of view", "Orbit and follow
    cameras", "The speed line" and "Motion blur and depth of field" below.
  - Export (`src/export/`): what is exported (the movie, or one clip by itself), format, size, the
    view of a vertical picture, frame rate, quality, HUD and blur quality, the export itself and the
    render queue.
  - Clips and Export both have a button that puts a clip on the clip site (`src/share/`, "Sharing a clip").
  - Data (`types.ts`): a `Highlight` is a clip with its rough cut; a `MovieItem` is a continuous
    demo range of one clip on the timeline with its effects, its speed line and the transition
    into it; splitting an item makes two. Edits are data, changed by the pure functions of `edit.ts`,
    saved as one file per demo (see "Saved edits") and only rendered at export. Every change can be
    undone (`Project.undo`).
- Export to MP4 (H.264 + AAC) in the page: `src/clips/plan.ts` turns a render job (the movie's items)
  into output frames, `src/clips/compositor.ts` draws them (also the
  preview in the main view), WebCodecs encodes, `src/clips/mp4/` writes the MP4 and streams it to
  the server, which only writes the bytes into the video folder (`/api/export/file/*`), or into its own
  folder for a clip that is shared (`/api/share/file/*`). ffmpeg on
  the server is a fallback for pages without an H.264 or an AAC encoder (Windows editions with an N have
  no AAC). Players' PCs normally have no ffmpeg: without it a video from such an edition has no sound.

Two kinds of demos:

- Client recordings (the user's own): other players only exist in the demo while the server sent
  them to the recorder (PVS). `PlayerState.present` and `PlayerInfo.coverage` /
  `Highlight.coverage` expose this; the UI must say "not in this demo right now" instead
  of drawing a frozen player.
- HLTV demos (for example from kill-zone.net): `svc_hltv` mode 0 marks the demo as HLTV (`hltv` flag), there is
  no recorder (`recorderSlot` 0) and `svc_clientdata` has no body. Every player's health and money
  come from the HealthInfo, Account and HLTV user messages; `Timeline.healthAt` treats values
  before the end of freeze time as 100.
- HLTV demos can lack events. One with few pictures a second (31 on the10man.net) has every sound and message, but
  less than half of the shots and of the puffs that smoke grenades give off; with 88 a second a tenth of the shots is
  missing. The game plays such a demo with guns that stay silent. `src/demo/lostevents.ts` puts them back. A shot
  starts the shooting animation of the shooter's model anew (`sequence`, `frame`, `animtime`), in the same picture that
  has its event. An animation without one is a lost shot, unless a jump started it once more: the game then takes the
  weapon that is in the hands now, also when what was going on was a slash, a throw or the planting of the bomb. Kills
  with a gun always have a shot. The silencer and the kick are those of the shots around it (without any, a USP is loud
  and an M4A1 is not). Where a server has a model of its own for a gun, the shots that the demo has say which gun it is.
  In HLTV demos that have all their shots it finds none. Of complete demos thinned to 31 pictures a second, 95 to 98 %
  of the lost shots come back, to about 0.01 s, and at most 1 in 1,000 is wrong. Such a shot is marked
  (`ShotEvent.found`): where a server sends gun sounds of its own instead of the events, that sound is the one of the
  shot, and not the game's.

## Stack and layout

- TypeScript (strict), Three.js 0.187, Vite 8 (dev server + build), Node 22.18+ / 24 server. No
  other runtime dependencies besides electron-updater; please discuss in an issue before adding one.
- Imports use explicit `.ts` extensions. Only erasable TypeScript (no `enum`, `namespace`,
  parameter properties, decorators): `src/demo/**`, `server/**` and `tools/**` must run in plain
  Node (`node file.ts`) too.
- Installed program: Electron (`electron/main.ts`, built into `dist-electron/main.mjs` by
  `electron/vite.config.ts`; installer by electron-builder, settings in `package.json` "build").
  It runs the local API on 127.0.0.1 at a free port and shows the page at the fixed address
  http://kzds.localhost/, whose requests it passes to that server (`protocol.handle`), so the
  page's localStorage (kept per address) survives restarts. `electron/preload.cjs` gives the page
  `window.kzds` (`src/app/desktop.ts`: folder pickers, version, updates, closing, work under way,
  the clipboard, the text of a problem report). See "Closing, the log and problem reports" and "Updates and
  releases".
- Without the installer: `server/main.ts` serves the built app on http://127.0.0.1:27080 and opens
  it in an Edge app window (`msedge --app=...`); `tools/CS Demo Studio.cmd` starts it. During development
  `npm run dev` (Vite on http://127.0.0.1:5173) mounts the same API.
- Where files go (`server/paths.ts`): development keeps settings, temp files and the download
  index in `data/` and downloads in `data/demos` (or the folders set in `.env` in the main folder, a copy
  of `docs/example.env`). The installed program sets `KZDS_DATA_DIR` (%APPDATA%\CS Demo Studio),
  `KZDS_VIDEOS_DIR` and `KZDS_DOWNLOADS_DIR` (Windows' real Videos and Downloads folders) before it
  loads the server; videos go to `Videos\CS Demo Studio`, downloads to
  `Downloads\CS Demo Studio`.
- The name (`src/core/product.ts`): up to version 3.1 the program had another one. A folder with the
  old name in any of these three places stays in use (`server/names.ts`), and nothing is moved: in app
  data until there are settings or edits in one with the new name, in Videos and Downloads until there is
  a video or a demo in one. When there is work in both app data folders the one with the new name is used,
  and the program says so once and names the other (`electron/said.ts`, which also says once that the
  program has a new name). A minute after its start an installed copy deletes the folder of the
  old updater (`%LOCALAPPDATA%\killzone-demo-studio-updater`). These names were kept because data and
  updates hang on them: the app id, the page's address, the database names, the `kzds` and `studio.` keys
  and the format of the edits file next to a demo.

```
src/contract/   shared types and module interfaces
src/core/       gamefs.ts (game files over HTTP), goldsrc.ts (angles, camera, colours)
src/demo/       demo parser, timeline, analysis, worker
src/formats/    bsp, wad, tga, spr, hudtxt, mdl, hpk
src/render/map/ map geometry, lightmaps, sky, traces
src/render/     viewer, studio models, players, effects, x-ray
src/app/, src/ui/, index.html, src/main.ts   app shell and the CS 1.6 style UI
  src/app/sitesapi.ts     client of the routes for web sites with demos
  src/app/sample.ts       the sample match (assets/sample/)
  src/ui/welcome.ts       the window of the first start
  src/ui/sitetab.ts, src/ui/addsite.ts, src/ui/whichdemo.ts   the tab of a site, the window for adding one,
                          and "Which download is it?"
src/share/      sharing a clip
  sharing.ts, settingsrow.ts   whether there is a clip site; its line in Settings
  window.ts               "Share clip", from the title to the link
  plan.ts, make.ts        sizes, title and the moments of the kills; the videos and the picture
  api.ts                  client of the routes of server/share.ts
server/         the local API
  server/api.ts           routes, settings, demo list, request checks
  server/content.ts       fetches a server's own files
  server/demohead.ts      the map in the first bytes of a demo
  server/edits.ts         /api/edits: the saved edits and their earlier versions
  server/env.ts           loads .env when running from source
  server/export.ts        /api/export/* and /api/reveal
  server/files.ts         writing small files safely, plain words for file errors
  server/finished.ts      a finished video gets its name, whoever has it open
  server/gamedir.ts       finds the Half-Life folder (Steam registry and libraries, common folders, installed
                          programs; real folder case, drive letter kept, \\server\share skipped)
  server/names.ts, server/paths.ts   data, video and download folders
  server/opened.ts        the demos that were opened from Explorer
  server/address.ts       which addresses may be asked when a demo or a web page names them
  server/authorities.ts   who vouches for a secure connection: the list of Node, and that of Windows when it is refused
  server/unzip.ts         the demos in a zip file
  server/share.ts         /api/share/*: the files of a shared clip, and their way to the clip site
  server/owed.ts          clips that were given up and are still to be deleted there
  server/signin.ts        signing in there through the browser, and the token
  server/clipsite.ts      the address of the clip site, and requests to it
  server/sources/         web sites with demos: sites.ts (which there are, their lists), page.ts (finds the
                          demos on any page), onedemo.ts (the file on the page about one demo) and certain.ts
                          (whether that is certain), with html.ts (text and links of a page), parts.ts (what
                          stands around a link), links.ts (what a link does) with words.ts, and facts.ts (map,
                          date, size), killzone.ts (the matches of kill-zone.net), web.ts (requests),
                          downloads.ts, routes.ts
  server/main.ts          the program without the installer (Edge app window)
electron/       installed program
  main.ts                 windows, messages from the page, the local server
  closing.ts, busy.ts     saving before the end; work under way (awake, taskbar, questions)
  updates.ts, updatecheck.ts, updatekeys.ts, updatetext.ts, installnote.ts   updates
  log.ts, report.ts       logs/studio.log and the text of a problem report
  openfile.ts             a demo that was double-clicked: the file among the words of a start
  said.ts                 what a person is told once
  smoke.ts                the launch check of a build
  madeupupdate.ts         an update that does not exist, to try the start screen with (development only)
  preload.cjs, splash/    what the pages get of the program; the start screen
  vite.config.ts, build/  how main.ts is built; the icon and the installer's own steps
src/hud/, src/audio/    CS 1.6 HUD and game sound
  situation.ts, story.ts  what the graphics over a clip say, and how they are drawn
src/highlights/ highlight detection, the project (clips, movie, undo, saving), the Clips screen
  buildup.ts, buildupedits.ts  what led to a clip; the same laid on it as edits, its parts off and on
  holds.ts, pieces.ts     the pauses of a speed line; one piece becomes two, two become one
src/edit/       the Edit screen
  panel.ts, controls.ts, pics.ts    the side panel, its controls and its small pictures
  rows.ts, settings.ts    the lines of its board (names, colours, places) and their settings
  shots.ts, cameras.ts, shotstrip.ts    the cameras of a clip: data, commands, the strip of pictures
  timeline.ts, pathview.ts    the movie timeline; camera paths in the 3D view
src/export/     the Export screen
src/clips/      render and export engine
  src/clips/campath.ts    camera paths and field of view keys: the camera at a demo time
  src/clips/moves.ts      the orbit and follow cameras at a demo time
  src/clips/above.ts      the map from above: its camera, and the floors of a map that are played on
  src/clips/speed.ts      the speed line: the speed at a demo time, demo time <-> video time
  src/clips/blur.ts       motion blur and depth of field: the pictures a frame is averaged from
  src/clips/focus.ts      depth of field: the focus at a demo time, the lens
  src/clips/pictures.ts   the pictures of a video through the encoder, past a lost graphics card
  src/clips/beside.ts     a second, smaller video of the same pictures (for shared clips)
  src/clips/videofile.ts  a video file while it is made: the MP4 around the pictures, on its way to the server
  src/clips/card.ts, wait.ts   whether the graphics card is there; waiting that has an end
  src/clips/mp4/          MP4 writer, WebCodecs encoders, upload to /api/export/file/*
tools/          CS Demo Studio.cmd (starts server/main.ts), node scripts (parse-demo.ts, detect-highlights.ts,
                map checks, make-icon.py, make-sample-demo.ts), the launch check and the upgrade test, the owner's
                release tools
test/           unit tests (*.test.ts, run with npm test) and browser test pages (served by Vite at /test/...)
```

## Conventions

- GoldSrc coordinates everywhere, also inside Three.js (Z up, inches). See `src/core/goldsrc.ts`:
  `angleVectors`, `orientCamera`, `verticalFov` (CS fov is horizontal at 4:3), `eyeOrigin`.
- Game files come through `GameFS.read(path)` (`src/core/gamefs.ts`); paths are game-relative and
  lower case: `maps/de_dust2.bsp`, `cstrike.wad`, `models/player/gign/gign.mdl`, `sprites/hud.txt`,
  `sound/weapons/ak47-1.wav`, `gfx/env/desup.tga`, `resource/TrackerScheme.res`. The server searches
  `cstrike`, `cstrike_downloads`, `valve`, `valve_downloads` under `StudioConfig.gameDir`, the
  Half-Life folder found by `server/gamedir.ts` or chosen in Settings (usually
  `C:\Program Files (x86)\Steam\steamapps\common\Half-Life`). `/api/config` answers
  `gameFound: false` when no Counter-Strike 1.6 is there.
- Rendering is a pure function of its inputs (snapshot, camera, options.time). Never read
  `performance.now()` inside render/draw code: the exporter renders frames slower or faster than
  real time and must get identical pictures.
- Team colours: T `rgb(255,64,64)`, CT `rgb(153,204,255)` (the game's own). HUD colour
  `rgb(255,160,0)`.
- No placeholder art pretending to be final: if something can't be drawn yet, draw nothing and log it.

## The first start and the sample match

`src/ui/welcome.ts` is one window with two faces. With the game it offers the sample match, the list of demos and
another game folder. Without it, it says what the game is needed for, and its main button is for choosing the folder.
`src/main.ts` opens it in place of Open Demo:

- at the first start: there are no settings, no saved edits and no log of an earlier start (`firstStart` in `/api/config`;
  every start since 3.2 leaves a log), and the storage of the page is empty, where versions up to 3.1 kept everything.
  `kzds.welcome` in that storage is `open` until the person leaves the window with the game, and `done` after that. So it
  comes back when the page was loaded again with another game folder, or the program was closed in between.
- at every start while no game is found.

When the game folder changes the page loads again, because the HUD and the fonts are read once. So it does when the game has
come while the window was closed: "FIND THE GAME" on the start screen looks for it first.

Finding the game (`server/gamedir.ts`): the folder in the settings; Steam's folder in the registry with the libraries in
`libraryfolders.vdf`; folders where copies without Steam usually are; at last every `InstallLocation` in Windows' list of
installed programs. `reg.exe` writes in the old code page of a console, which loses letters of other languages: a folder
that is not there, or a list with lost letters in it, is asked for once more with the console on UTF-8. A folder counts when
it has `cstrike` with maps or models in it. Counter-Strike: Source has a `cstrike` folder as well, but `gameinfo.txt` in it
and no `liblist.gam`. The answer is kept; `POST /api/game` looks again. A person asks for that with "Look again", and the
window that says that there is no game does it whenever the program gets the focus back, then without the list of installed
programs (`quick`). `gameNear` makes the game's folder out of the one that was picked: up to three above it, or one right
below it.

Without the game `StudioApp.problems.game` is set. The view then says only that, with a button for the window, and opening
a demo asks no server for files: all of them are missing, and most are the game's own.

The sample match (`assets/sample/`, `src/app/sample.ts`) is opened like a demo of the list. Its path is just its name, which
no real file has, and `demoAt` finds it by that, also for the render queue. The page unpacks it (`DecompressionStream`). It
is made with

```powershell
node tools/make-sample-demo.ts <HLTV demo> <from> <to> assets/sample/sample-match.dem.gz
```

which cuts the stretch out with the writer of the demo export and then writes it anew from a list of the messages that the
picture, the sound and the scoreboard need. Whatever is not on that list stays out: chat, console lines, addresses, Steam
IDs, the hashes of the players' keys, spray logos, voices, spectators. Players get made-up names. A model of the server's
own gives way to the one of the game that it stands for, and its sounds are silent, so nobody lacks a file. At the end the
names, IDs, addresses and longer words that were left out are looked for in the result, bit by bit, and nothing is written
when one is found. The tool then prints every text that is left, to be read by whoever makes a new sample.

What stays is the match itself: movement, shots, sounds, pings, the clock and the numbers of the players are the
recording's own. The match was public, and somebody who has the same recording can find it by them.

`test/sample.test.ts` checks the file itself, what the window says about it, and the tool on a made-up match full of such
texts. `sample-match.avif` and `sample-match.jpg` were made with the program from two kills in it.

## A demo from Explorer

The installer (`electron/build/installer.nsh`) describes demos to Windows as `CSDemoStudio.dem`, for the current user, and puts that in the
"Open with" list of `.dem`. It is also what a double-click opens when nothing is set there for that, when what is set is gone, or when it is
`Valve.Source`: the games on Valve's Source engine leave that behind, and they do not play a demo of 1.6. What a person picks in Windows
itself goes before all of this. Uninstalling takes away only what is this program's own.

Windows starts the program with the path of the file (`electron/openfile.ts`). A second start hands it over to the first one
(`requestSingleInstanceLock`) and ends. The main process keeps it until the page begins to open it (`window.kzds.onFile`, `fileTaken`), so a
page that is loaded again with another game folder gets it, too. The demo plays once the window is on the screen and not behind the splash.
When the game is not found, the window that asks for it comes first, and a demo that is double-clicked meanwhile waits for what comes of
it. Of several files at once the last one is opened.

Windows starts the program in the folder of the demo. It goes to its own one before anything else: Node looks for a program that is started
by its name alone in the current folder first, and in the folder of a demo from a stranger there can be anything.

An update that is picked on the splash comes before the demo. The note for the next start (`electron/installnote.ts`) has it, and the new
version opens it.

The local server gives the page no file but the demos of its list and these. `server/opened.ts` keeps the last 200 paths in
`<data>/opened-demos.json`, so the render queue finds such a demo again the next day. Only the main process can add one.

`tools/double-click-windows.ps1` tries all of it with the real installer and a made-up demo, on a machine of GitHub.

## The player's own HUD

`CsHud.draw` draws onto the frame itself. The game adds its HUD sprites to the picture (colour
times alpha / 255, added), and that only comes out right on the picture: the compositor draws the
HUD straight onto the layer, and the live view copies the 3D frame onto the overlay canvas first.
On an empty see-through canvas the same sprites would darken what is under them.

Sizes: the HUD keeps the share of the screen it has in the game at 800x600 (`HudOptions.scale`),
so a 1280x960 export shows sprites 1.6 times the size of a 1280x960 game. Text uses the font size
the game's scheme files give for 600 lines (EngineFont 15, Default 13, CreditsFont 20), which makes
it 1.5 times the game's at 960 lines (16 and 14 there). Places follow the same rule.

What the recorder's game showed besides the numbers comes from the demo (`src/demo/hudextra.ts`,
handed out by the timeline) and is timed by plain functions in `src/hud/hudlogic.ts`. The numbers
were read out of the game's client library; the function they come from is named in the code.

- Chat lines (CHudSayText): chat (SayText), radio lines and chat prints (TextMsg). Five lines, the
  first always at the same height. The top line goes `hud_saytext_time` seconds (5) after the first
  line went onto an empty screen and then every 5 seconds while lines are left, so what is on
  screen depends on the whole demo before it: `chatScroll` replays it from the start. A sender
  number above the player slots is coloured by the team the server gave that number, grey when it
  gave none.
- Middle of the screen (TextMsg for the centre): colour 255 180 30, 0.35 down the screen, 2
  seconds, no fade, the newest wins. A line that is a server's own text (not one of the game's
  strings) takes the place but is not drawn.
- Kill feed: a line stays `hud_deathnotice_time` of the player's config, four lines at most.
- Progress bar (BarTime, BarTime2): half the screen wide, 10 high, 64 below the middle, the frame
  added at 80 of 255 and the filling at 160.
- Damage marks (Damage message, `sprites/640_pain.spr`): a side counts from a share of 0.3, shows
  while its strength is above 0.4 and loses 2 a second; damage from 50 units or nearer lights all
  four.
- Hint line (HudTextArgs): 40 255 40, 0.7 down the screen, a letter every 0.01 s, held 6 s for the
  spectator menu hint and 5 s otherwise, 0.7 s fade.
- Spectator panel while the recorder is dead: bars 64 of 480 high at 196 of 255 black; scores,
  money and clock at the top right; the name line is rewritten only when a health report for the
  watched player arrives (SpecHealth2, SpecHealth), as in the game.
- Scoreboard (`HudOptions.recordedScoreboard`, the Scoreboard box): drawn where the demo's command
  frames have `+showscores` .. `-showscores`. Row height by the number of players (21, 15 or 11
  units of 1/480 of the height). The game puts each team's mean latency in the other team's line;
  so does the Studio.

- Money (CHudAccountBalance, Money message): the change is the new amount less the one the HUD
  had, and ResetHUD sets that back to 0. After a change the colour goes from green (gain) or red
  (spent) back to orange and the brightness from 228 to 100 over 5 s. With the message's second
  byte set the change is drawn above the money with the plus or minus sprite for 2.5 s.
- Round clock (CHudRoundTimer): seconds are cut, not rounded, so 0:00 shows for the last second.
  From 30 seconds it flips to red (255 16 16 at full brightness) and back every 0.8 s, 0.4 s from
  20, 0.2 s from 10, 0.1 s from 5 and 0.05 s from 2. It is not drawn while IsBombPlanted(): from a
  BombDrop with the planted flag to the next ShowTimer, nothing else clears it, so a player's
  demo from a server that sends no ShowTimer has no clock after the first plant, as in the game.
  For an HLTV demo the next RoundTime brings it back. It keeps counting after the round ends.
  The RoundTime message only stores its value and the next Draw adds the time, so only the last
  one in a frame counts. At a round start servers often send the freeze time and then, with the
  player's ResetHUD, the whole seconds left (15, then 14): the game's freeze clock then reaches
  0:00 a second before the freeze ends, and so does the Studio's (`freezeClockEnd`).
- Status icons (CHudStatusIcons, StatusIcon): every icon the server switches on, with the colour it
  sends, in list order: an icon keeps its place or takes the first free one (`statusIconList`),
  drawn upward from the middle at x 5, 5 apart. Status 2 blinks, red 250 0 0 and the icon's colour
  by turns, 0.1 s each (the C4 in a bomb site, the armour reminder after a respawn).
- Status line (CHudStatusBar, StatusText and StatusValue): the server's text has parts split by
  line breaks, each starting with the number of the value that must be set; %p is a player's name
  and gives the line his team colour, %c Friend / Enemy / Hostage, %h Health, %i a number.
  hud_centerid 0: x 10, 2.75 number heights above the bottom; else centred, hud_centerid lines
  below the middle. Yellow 255 178 0 otherwise. Not drawn while spectating.
- Weapon menu (CHudAmmo::DrawWList): the key handling is `weaponMenuSteps`, shared with the menu
  sounds. Row headers at y 10 from x 138 (70 below 640 wide), 5 apart; the open row is as wide as
  its weapon pictures (170), each 45 high and 5 apart, drawn at 192 (128 and red when out of
  ammo) with the selection frame on the picked one, and the rounds bar 20 x 4 at x + 10, y + 3;
  the other rows show a 20 x 20 box per weapon at 128 (red at 96 when empty).
- Pickup list (HistoryResource, AmmoPickup, WeapPickup, ItemPickup): a row per pickup from the
  bottom right, row n at H - (50 n + 162), `hud_drawhistory_time` seconds each, brightness 80 per
  second left (at most 255). Rows restart at the bottom when the list is empty or the next row
  would start less than 100 from the top; ammo of 0 rounds is left out.
- Kill feed names: the game copies both names when the kill message comes, so the names are taken
  in message order, not by time (`deathNoticeNames`), cut to 31 bytes.

The game shows the ammo count of a demo when the server's CurWeapon message arrives, not at the
shot: it does not predict the clip while it plays a demo. The Studio does the same.

The comparison rig is a private set of tools, not in this repository: it records stretches of a demo
with the real game and lays the program's picture and sound beside them. In these comparison clips
the round clock is, apart from that freeze time second, sometimes a second off the game's. That is
the rig, not the Studio: the rig skips ahead with `startmovie` at 4 frames a second, so the game
reads a RoundTime that arrives during the skip on the next quarter second and its clock runs up to a
quarter second late. The Studio anchors the clock at the message's own time.

## Whole rounds

Next to the clips it always found (multi-kills, clutches, special kills, with the ids that saved edits use)
`detectHighlights` makes a clip of kind `round` for a player and a round: when none of the others holds all of
the two or more kills he made in it, or when a clutch has a long wait in it. The clip goes from the first of its
parts to the last, and `waits` are the stretches between them. A part is a group of kills with at most
`MULTIKILL_GAP` seconds from one to the next. In a clutch the seconds before his first kill alone
(`CLUTCH_MAX_LEAD`), his work on the bomb from the moment he is alone and the end of the round belong to it too.
Each part has the edges a clip of its own would have, and less than `WAIT_LEAST` seconds of waiting are not worth
a cut. When the demo shows the player in less than `MIN_SHOWN_COVERAGE` of one of the parts, which happens in a
person's own recording, there is no clip of the round.

`partsOf` (`edit.ts`) is the one place that makes parts out of a rough cut: the cut without the waits. What plays,
measures, draws, keeps or exports a clip asks it. The edges of a trim jump over a wait (`overWaits`), so a shorter
cut never makes a longer clip. `whole` is the tick in the box of the picked clip: it shows the waiting.

On the movie timeline a round is one raw item for each part, one right after the other (`liesRaw`). Anything else
there is an edit: then the tick is off limits, and "Reset trim" leaves `whole` alone. A trim on the Clips screen
goes on to the timeline with `followParts`. While the round is raw it is there with its new parts. Once it is
edited:

- A piece follows the edges of the part it is in, and keeps the edges the person gave it.
- A piece that the cut has passed waits with the clip and comes back, with its effects, when the cut takes it in
  again. Its `after` has a ">" in it (`passedOf`). What the person has cut out stays out.
- A part that comes into the clip comes raw, unless there is a piece for it already.
- A trim never takes a clip out of the movie. When nothing would be left, raw pieces stand in, and they leave when
  another one comes back.

Where the pieces end up must not depend on the way: not on what a handle has passed while it was dragged, and not on
the number of trims. So every step starts from the state in which the person left the clip before the first of them
(`Project.cutTo`, which remembers that state while the demo is open). `test/edits-project.test.ts` and
`test/highlights-edit.test.ts` hold these rules.

The list (`Project.listed`) leaves out the clips that lie in the clip of their round, unless something is done with
them: picked, trimmed, kept, edited or thrown away. An edit from before 3.5 is on such a clip and stays there. In a
recording of one's own the list starts with the clips of the player who recorded it. `factsOf` (`facts.ts`) says in
words what is in a clip.

Saved are the `waits` with the copy of a clip that has an edit, and `whole` with its rough cut (`trims`). The
version of the record is still 7: to 3.4 and older the clip of a round is one that their search does not find, so
they show it by its copy and leave its items alone, and only `whole` is forgotten when they save. An edit keeps the
`waits` of its copy when a later search puts them elsewhere; parts that the round got since, because the demo was
still being recorded, are added (`waitsThen`). The edits file next to an exported demo has the `waits` in its clip.

## Camera paths and field of view

A camera effect of a movie item is first person of a player (`pov`, `victim`), a camera path
(`path`), or an orbit or follow camera (`orbit`, `follow`, see "Orbit and follow cameras"). A path
is a list of keys, each `{ id, time, origin, angles, fov }`: a demo time, a place, GoldSrc angles
and the CS fov at 4:3 (90 = normal). A field of view effect (`fov`) is a list of `{ id, time, fov }`
for the first person view. Both kinds of effect span from their first key to their last (`start` /
`end` follow the keys, `fitKeys` in `src/highlights/edit.ts`); with a single key they hold that key
over the span they were given, so one camera key is a still camera. Keys are demo times of their
item: they stay put when the item is trimmed or moved, and a split gives both halves a copy of an
effect that crosses it, with every key, so the motion goes on over the cut.

`src/clips/campath.ts` works the camera out, as a pure function of demo time (no clock, no state,
no DOM), so the preview and the export get the same picture:

- place: a centripetal Catmull-Rom curve through the keys' places. How far along it the camera is
  comes from a monotone cubic of time through the keys' times with both ends at rest: the camera
  is on key i at key i's time, the speed has no jumps at the keys, it eases in at the first key
  and out at the last, and it never runs backwards;
- direction: a cubic quaternion curve (Kim, Kim and Shin's Hermite form) between neighbouring
  keys, the shortest way round, with the turning speed at each key taken from its neighbours and
  zero at both ends. Like HLAE's camera paths this can roll the picture a little between two keys
  that differ in both yaw and pitch;
- field of view: a monotone cubic through the keys' values, at rest at both ends, never past a
  key's value.

The planner (`src/clips/plan.ts`) evaluates a path per frame at the frame's demo time and hands
the viewer a free camera with that fov (`CameraSpec` mode `free` with `fov`); a field of view
effect becomes `LayerSpec.fov`, which goes to the viewer as `RenderOptions.fov`. The field of view
changes the 3D picture only: the HUD is drawn over it unchanged.

Scopes: in first person the demo already has a fov of its own while a player is scoped. The key's
field of view multiplies with it (`combineFov`: the two enlargements multiply), so a key of 90
leaves a scoped shot as it is and a key of 45 makes the picture about 2.4 times larger scoped or
not. The first person weapon is hidden by the demo's own fov only (`CameraPlan.demoFov`), never by
a key. A path camera has its fov in its own keys; field of view effects do nothing while one is on.

Zoom effects of 1.x and 1.2 (the 2D picture enlarged into a point) are gone: `convert.ts` turns
each into field of view keys with the same enlargement in the middle of the picture
(fov = 2 atan(tan(45 deg) / amount)), placed so the ease in and out take the same time on screen
(the old ease was counted in output seconds, so the item's speed effects decide where the keys go
in the demo). The point a zoom aimed at cannot be kept, since a field of view always zooms into the
middle. A still free camera becomes a path with one key.

On the Edit screen the fly camera (F, `Project.setFly`) looks at the movie's moment from a camera
the user flies with W A S D and the mouse, as on the Clips screen. It is `StudioState.camera` in
free mode while `StudioApp.flyPreview` is set; the preview asks `JobSourceOptions.lookFrom` every
frame and draws the clip under the playhead from that camera, without HUD or transition, and
`pathview.ts` draws the paths over it: a line, a square per key with a tick the way the key looks,
and a dot where the path camera is. A square can be dragged: the key moves in the view plane. The
exporter never passes `lookFrom`, and while the movie plays the preview is always the movie itself,
so neither an export nor the path camera's own picture can show the paths. A camera key (C, or the
diamond in the settings) stores the fly camera at the playhead, replacing a key that is there
(`MIN_KEY_GAP`); the first key of an item makes its path, later ones join the picked path, else the
one the playhead is in, else the nearest. A path with another camera between it and the playhead is
not joined: the key starts one of its own (`keyReaches`). Picking a key puts the playhead on it and
the fly camera in it.

## The side panel of the Edit screen

From top to bottom (`src/edit/panel.ts`): the clips of the movie with the transitions between them,
the cameras of the picked clip, the board, the settings, and the buttons that never move. Rules:

- The clip in the panel is the one under the playhead (`followPlayhead`), so what is seen is what is
  changed. The same goes for its cameras. A picked clip stays picked for as long as the playhead is
  in it, also during a transition, where two clips are on screen (`Project.here`, `Project.timeIn`).
- The settings are those of the effect that is picked, on the timeline or in the board, until the
  playhead is moved away from it by hand (`placeNow`, `hasLeft`). Without one they are for the kill
  nearest to the playhead, or what the user chose.
- Delete never takes a clip that nobody clicked. `EditSelection.by` says who picked what: a clip that is
  only under the playhead ('playhead') is not deleted, and after a click in the panel ('panel') Delete
  takes off what is on there (`Project.panelPick`). When something else is on at the same place, nothing is
  picked after that, so a second Delete does not take it as well.
- A slider that is held stays the same element until it is let go (`hold`), whatever else changes.
- `ROWS` in `rows.ts` is the only list of the nine things a clip can have: their order, names and
  colours in the panel and on the timeline. `Project.openRow` is the one whose settings are open; the
  timeline lights its lane.
- A `Place` is where an effect goes: a kill, the whole clip or the marked range. On a kill it covers a
  stretch around it (`spanAt`) and starts with settings that suit a kill (an x-ray flash, a zoom that
  goes in and out again). Copied to another kill it is as far around that one, on the players of that
  kill (`copyToKill`).
- Everything has one place for its settings. Settings of an effect that is off are the ones it would
  start with, or had when it was taken off (`RowSettings.taken`); the first change puts it on. Cameras
  remember the same way (`before` in `cameras.ts`): a path flown by hand is there again after a look
  at another camera.
- A marked range stays on the moments that were marked (`Project.range`): with slow motion in it, or a
  clip before it that gets shorter, its times on the timeline go along.
- The panel is drawn anew when something it shows has changed. The control that had the keyboard has it
  again afterwards (`hasKeys`, by the `data-k` of the control).

Nothing of this is stored. The panel shows and changes the clip's effects and speed line, as before. In
the window a key is called a keyframe (players take "key" for the keyboard), a field of view is told as
how much closer things are (`zoomOf`: 1.7x is 60), and every time is one of the clock over the timeline.

**Cameras.** `shotsOf` in `shots.ts` reads the camera effects of an item as stretches with one camera
each. Where two effects cover the same moment the later one in the list shows, as in the movie. Cutting,
changing, removing and moving a border change those effects so that the rest of the clip shows what it
did before; an orbit that is cut goes on from where it is on its circle (`cutOff`). The test compares
thousands of such steps with a plain list. `ANGLE` has the numbers of the
ready-made angles: an outside camera ends before the shooting starts, and it never covers a kill. A kill
that is shown once more is one more item of the same clip on the timeline.

**How long a camera lasts** is told and set in seconds of video (`cameraLength` and `lengthChange` in `cameras.ts`, `moveEdge` in
`shots.ts`). One end of it moves (`edgeOf`): the start of a camera that leads up to a kill, with a flight into the eyes or with a kill
within 1.2 seconds of its end, and the end of any other. Which one it was stays so for that camera while the demo is open, or the
second change would move the other end. The camera beside it gives the time or gets it, and keeps half a second. The clip's own first
person beside it can go altogether, and at the end of the clip what was there before the camera goes on. The last camera begins earlier
when there is no more room after it. An orbit turns as far as before in the new time, a flight takes its part of it, and the keyframes of
a path keep their places in it. For a kill that is shown once more it is the item itself that gets longer, at its own speed.

Several changes of one length all start from the cameras as they were before the first of them (`changed`), for as long as nothing else
is done to the clip. So from 1 second to 3 and back to 1 everything is as it was, also the keyframes of the flown camera beside it.

Some lengths cannot be. A pause is one moment of the demo, so one camera has all of it: where the chosen length ends inside one
(`stillAt`), the edge goes to one side of the pause, five thousandths of a second of the demo away from it (`beside`). And of the clip's
own first person beside the camera there is nothing left or enough to be seen, a tenth of a second of the demo and 0.15 seconds of video.
The length that is nearer is taken (`isWhole`). Only an arrow key goes from the one to the other at once, or it would stop there. A new
camera takes the pause as well when it would be on for less than half of its chosen length without it.

**The keyboard.** Space plays, the arrows step a frame and Delete takes away what is picked, whatever was
clicked last. A control that was reached with Tab has the keys it needs itself: `ownsKey` in
`src/ui/ownkeys.ts` decides, by `data-keys` on the group and by how the control got the keyboard.

## Orbit and follow cameras

Two camera modes that place the camera by themselves, set by `move` on the camera effect (`CameraMove`:
`distance`, `height`, for an orbit `startAngle` and `turn`, and `flyIn` and `flyOut`), on the player in
`slot`: the clip's player or a player killed in it.

- Orbit (`orbit`): the camera circles the player `distance` units from the head along the ground
  and `height` units above it, and looks at the head. Angle 0 is behind the player as the player
  faces when the effect starts, 90 at the player's right, 180 in front; the camera starts at
  `startAngle` and turns `turn` degrees over the effect's span at an even speed, counter-clockwise
  seen from above when `turn` is positive. New: 110 units away, 20 up, half a turn from behind.
- Follow from behind (`follow`): the camera is `distance` units behind the head and `height` above
  it and looks the way the player looks, at a point 10 units over the head. Its direction is the
  player's yaw averaged over the half second before the frame (`smoothYaw`: 65 readings, the
  middle of the window counting most), so a flick turns the camera over half a second. New: 90
  units behind, 24 up.
- A flight (`flyIn`, `flyOut`, seconds at the end or the start of the span): instead of a cut the
  camera flies into the eyes of its player, or comes out of them (`inEyes`, `movePose`). It starts and
  ends at rest. From 16 units on the body it flies into is not drawn (`INSIDE_HEAD`), and at 1 unit the
  first person view itself takes over (`ARRIVED`), weapon and all, so the change cannot be seen. On the
  way the field of view goes over to the one the eyes have then: the clip's zoom, and the scope's. The
  two fields are optional; a version before 3.3 ignores them and cuts.

A zoom on a kill is a field of view effect with three keys (`pushInKeys`: 90 a second and a half before
the kill, 60 at the kill, 90 again 0.6 seconds after it).

`src/clips/moves.ts` works the orbit and follow cameras out as pure functions of demo time: the
place comes from where the player's head is at that time, and nothing is kept from one frame to
the next, so scrubbing and an export that renders frames in any order get the same camera. What
they need from the demo and the map comes in as a `MoveWorld` (`moveWorld` in
`src/render/camera.ts`): the head is the eye point of that player's first person view, and after
a death it sinks to the body over half a second. Both cameras stay out of walls: a line is traced
through the map from the head to the place the camera wants, and when it hits, the camera stops 8
units in front of what it hit (`pullIn`). Next to a wall that brings the camera close to the
player. When a wall right beside the camera reaches into the picture (its corners are 4 units in front
of the camera and 5.3 beside it), the camera moves off by just so much, as far as the way there is free
(`offWalls`); in every other case it stays exactly where it was in 3.2. On seven matches, with an orbit, a
follow camera and the ready-made ones on every clip, a wall reaches into 274 of 305,442 pictures (9,259 in
3.2), and the camera is never inside one.

The planner (`planJob(job, world)`) resolves a move per frame into a free camera, as it does a
path, so everything after it (the viewer, the HUD rule for cameras that are not first person, the
listener of the sound) treats both alike: no weapon in hand, no crosshair, and the player's own
body is drawn. A plan made without a `MoveWorld` (layouts) has the same times and shows the
clip's first person in place of a move.

Picking "Path" on an orbit or a follow camera (`moveToPath`) puts a key about every 0.4 seconds
along the move, every 0.2 when it has a flight (and at least one per 90 degrees of an orbit), with
the camera the move has there, and makes the effect a `path`. The path is on the move's camera at
every key and eases in and out at its two ends; where the wall pull-in changes the camera's distance
at once, the path runs smoothly between the two keys instead.

## The speed line

A movie item has one speed line (`MovieItem.speed`, a `SpeedLine`): a list of points, each
`{ id, time, speed, easeIn, easeOut }`, and the flag `keepLength`. A point is a demo time of its
item and a speed in demo seconds per second of video (0.1 to 4, 1 = normal, less = slow motion).
The item plays at the first point's speed before it and at the last point's after it, so one point
sets the speed of the whole item and no points is normal speed. Two points at the same time are a
hard change. Slow motion and speed ramps are the same thing: a slow stretch is four points
(normal, slow, slow, normal).

`src/clips/speed.ts` works the speed out, as a pure function of the line (no clock, no state, no
DOM):

- between two neighbours the speed goes from one to the other and never leaves the range between
  them. `easeOut` of the first and `easeIn` of the second are the handles: the demo seconds over
  which the change picks up after the first point and settles before the second (the rate of
  change rises from nothing, holds, falls back to nothing). Handles of 0 give a straight ramp, two
  handles that fill the stretch one smooth S, and handles too long for the stretch are shortened
  together;
- for the two clocks the line is cut into straight pieces (an ease into pieces of about 4 ms of
  demo, 8 to 96 of them). On a straight piece the video seconds are a logarithm of the speeds and
  the way back is an exponential, so demo time <-> video time is exact both ways, continuous and
  never runs backwards. `speedSegments` gives those pieces for a demo range and `outputLength` the
  video seconds the range takes.

The planner (`src/clips/plan.ts`) takes its segments from there (`buildSegments`), so the preview,
the exporter and the sound all use one clock. Every output frame is drawn at its own demo time:
slow motion is more frames of the demo, never frames mixed together. Camera paths, field of view
keys, x-ray and HUD effects, kills and markers are demo times and follow the line through the
plan. The sound plays at the speed of the picture as before (`src/clips/audioplan.ts` hands the
mixer the same clock: pitch follows the speed, and above 2x the game sound is silent).

Edits are the pure functions of `src/highlights/speedline.ts`:

- a point moves in time as far as its neighbours and inside its item, its speed is kept to two
  decimals inside 0.1 to 4, a handle reaches as far as the neighbour on its side;
- a new point takes the speed the line has at its time, so the line stays as it was until the
  point is moved; `slowStretch` makes a range a slow stretch at half the speed it had, eased over
  0.15 s at each end, in place of the points that were inside it;
- a split divides the line at the cut (`splitSpeedLine`): the first half keeps the points before
  the cut and the first one at or after it, the second half the last one at or before it and the
  points after. The point across the cut is what shapes the stretch that is cut, so the two halves
  together play exactly as the whole did. A trim leaves the points where they are, like effects:
  the line is cut where the item now ends, and the points outside come back when the item is
  trimmed out again. (An item that gets longer takes along what is on all of it, and the camera at that
  edge: `coverMore`.) Delete and reorder take the line along with its item;
- keep the clip's length (`keepLength`): with the flag on, after any edit of the line (a point's
  speed, time or handle, a point added or removed, a slow stretch) the item must still take the
  video seconds it took before the edit. The points being edited stay as set; the speed of every
  other point is multiplied by one common factor, each kept inside 0.1 to 4, and the factor is the
  one that gives the length back. When no factor can (no other point, the others have no say
  inside the item, or they reach a limit first) they go as far as they can and
  `Project.speedNote` says so: the Edit screen shows the length the item has and the one it had.
  A drag is applied step by step to the line it began with (`Project.speedEditStart` /
  `speedEditStep`), so it can go to a limit and come back without the length drifting. A trim is
  not an edit of the line and changes the length as always.

On the Edit screen the speed lane (`src/edit/timeline.ts`) draws each item's line on a scale where
half and double speed are the same distance from normal, with the speed written on every flat
stretch ("0.25x") and next to the mouse during a drag. A point is dragged up and down for its
speed and sideways for its time (one direction at a time until the mouse has gone 8 pixels the
other way, Shift keeps to one; it snaps to normal speed), the line between two points is dragged
up and down to change both, a double click on the lane or R at the playhead adds a point, Delete
removes the picked one. The picked point has a round handle on each side that has a neighbour:
pulled away from the point the ease gets longer. In the side panel Speed on a kill or a range is a
slow stretch and on the whole clip one point; its settings go from point to point, add and remove
one, and have the speed, both handles as "Smooth in" and "Smooth out", and the box that keeps the
clip's length.

Speed effects of 1.x, 1.2 and 1.3 (`{ type: 'speed', speed, ramp }` over a span, stepped ramps at
its edges, the slowest winning where two overlapped) are gone: `speedLineOf` in `convert.ts`
turns an item's speed effects into its line. Every span at one speed becomes a flat stretch
between two points at the same demo times, a ramp of 0 a hard change, and a stepped ramp the eased
stretch between the flat ones on either side of it, with one handle fitted so that it takes the
same time on screen as the steps did (counted inside the item when the item cuts the ramp). The
item comes out as long as it was to within a millisecond. Where the old plan cannot be told that
way (the ramps of two overlapping effects crossing each other) the line repeats the old steps one
by one, with many points but exactly the old speed at every moment.

### Pauses

A speed line can have `holds` (`Hold`: a demo time and seconds of video). There the demo stands still while the video goes on.
In the clock a hold is a stretch whose demo start and end are one moment (`withHolds`), so one demo time can have many video times:
`momentAt` gives the demo time and how long it has been on the screen, and `outAt(demo, into)` finds the one that is meant. The
speed of such a stretch is the one before it and never 0, because the step from one picture to the next comes from it. An export
draws the 3D picture of a hold once. The sound is silent in it, and goes on as if the pause were not there.

A hold can carry a card (`HoldCard`): who is left, or how it ended. What is on it is not stored, it comes from the demo when it is
drawn. A card with how it ended tells of the round of the pause with who is left before it in the same clip: who has died since then,
and the kills that the clip has shown (`countsFrom` in `src/clips/plan.ts`). How the round went is only on it when the round is over.
Versions before 3.8 drop the holds of saved edits, the cameras from above and the lines of faces, and keep the rest.

A hold at the end of a clip is its last picture and lies a thousandth of a second before the end. One with how it ended (`closingHold`)
goes along when the end is moved, any other stays at its moment.

An effect is on in all of a hold or not at all. Dragged or marked past the middle of it, it ends a thousandth of a second after its moment
and is on in it; otherwise it ends at that moment and is not. No demo comes after the hold at the end of a clip: there an effect goes to
the end of the clip, or stops just in front of the hold (`BEFORE_CLOSE`). A camera that begins within a thousandth of a second after a hold,
as the map from above does, is on at once when the demo plays on, and the hold itself shows the camera before it.

After a hold the sounds go on that were heard before it. One that rang before the clip began is not among them (`soundRuns`).

## The buildup

"Add buildup" (`Project.addBuildup`) lays what led to a clip on it: a pause with who is left, the map from above, long waits fast,
a line of faces, and a pause with how it ended. `buildupOf` in `src/highlights/buildup.ts` works it out from the demo, and
`src/highlights/buildupedits.ts` lays it on the clip as ordinary edits, so nothing in the saved data says that a clip has one. `BUILDUP`
has the numbers.

- The moment that counts is when the last one of the team falls (`leftAlone`), as long as nobody else falls between that and the
  clip. The clip then begins before the last ones fall. Without such a moment the picture stops soon after the clip has begun, early
  enough for the map and 2.5 seconds in the player's eyes before the first fight.
- The map comes right after the pause. When the fight goes on at once there is no time for it: then 0.3 seconds of the demo play at
  a tenth of the speed, which are three seconds of video. When the next shot or kill comes within 0.4 seconds there is no map (64 of the
  clips below, 39 of the 245 clutches).
- A wait is what lies between two things the clip is about (a kill with the shots that lead to it, the work with the bomb, the end of
  the round). The 3 seconds next to each of them (4 after the map) are no part of it. One of 8 seconds or more, so between two kills at
  least 14 seconds apart, is shown from above at up to 4x. Of a longer one only the last 24 seconds are shown, and only the last 16 or
  10 when the clip gets longer than a minute.
- A kill that is shown once more, before the clip, after it or in the middle, is no part of the story (`toldOnce`).

On 2,892 clips of 32 demos no kill is seen from above or cut out, and no clip gets longer than 66 seconds. Between the map or a wait and
the next kill there are at least 2.5 seconds in the player's eyes. Only after the map in slow time it can be less: in 183 clips, 0.26
seconds at the least.

**Its parts** (`BuildupPart`: the pause with who is left, the map, the fast waits, the row of faces, the pause with how it ended) go off and
on one by one and all at once (`Project.setBuildupPart`, `takeOffBuildup`). Which ones a clip has is read from its edits (`partsIn`), so a
pause with a card and a line of faces that somebody has put there by hand count as well, and nothing more is saved. Without the pause and
the map the clip begins where it did, without the fast waits it leaves out a long wait as before, and without the last pause it ends
where it did. Where no wait is long enough to go by fast, the waiting that the clip leaves out plays at normal speed as long as it has the
pause or the map: what led to the kills is told without a gap. With no part at all it is the raw clip again. The parts that were ticked last are kept in the browser storage for the next buildup.

The button has to do something that one can see. A clip with the row of faces alone has no buildup yet (`isBuildup`), so the button adds
the rest to it. When none of the three pictures (who is left, the map, how it ended) was ticked last (`hasPicture`), the next buildup gets
all parts. "Tick all" (`fillBuildup`) puts the missing parts on one after the other, and the one that was taken off last first: so each
comes back as it was. A row of faces that was there before the first part stays when the buildup is taken off, for as long as the demo is
open. After that nothing tells it from one of the buildup.

**A clip that somebody has worked on** gets the same buildup as one that nobody has touched, whichever parts it had before
(`changeBuildup`). One with nothing but a buildup in it is laid out anew. In any other one the pieces are fitted to what the buildup shows
with these parts: what it does not show any more is left out (`leaveOut`), and what it shows more comes in (`bringIn`). A piece begins
earlier or ends later, one becomes two, or two become one (`src/highlights/pieces.ts`). After that the cameras, the speeds and the pauses
that are different are taken out and put in.

- What only the buildup shows (the time before the clip, a wait that the clip leaves out) goes with the part that needed it, with everything
  that somebody has put there, and wherever its edges are by then.
- What the clip shows itself stays. So does an edge that somebody has moved there, which is one that neither the clip has as it was found nor
  any buildup gives it (`knownOf`), and a stretch in which somebody has something is not left out.
- A camera keeps its place, and a wait goes by fast only where the clip has normal speed. Where there is no room for a part the clip is as
  it is without that part, and its tick is grey.
- When the moment of the pause is in none of the pieces, one that ended up to 5 seconds before it, where the clip was found to leave a wait
  out, goes on until then and for the map. Else the picture stops at the beginning of the next one.
- A camera is a part of the buildup when it is where the buildup puts one (`partOfEffect`), also with another speed or another look. One from
  above is that already when it meets such a place: of several the one it covers most, and a wait only where that goes by fast. Any other
  camera is somebody's own.
- A pause without a card that stands at the end of the clip already becomes the one with how it ended, and is as it was when that part goes
  again, as long as the demo is open.

A clip that is trimmed on the Clips screen gets the buildup of its new cut (`Project.followCut`).

`Project` keeps each change in mind for as long as the demo is open and the change is not undone (`PartsChange`). What is taken off and put on
again has its changes back, as long as nothing else was done in the clip, and a clip that was trimmed on the Edit screen before it got its
buildup has that trim again without it.

**The map from above** (`src/clips/above.ts`, `src/render/above.ts`) is a camera 24,000 units up that looks straight down, so the map
looks flat. Its way over a span is worked out once: everybody alive is in the picture, the map is turned by a quarter when that fits
better, in all pictures of a clip alike. Seen from there a map is all roofs. So `playedGround` walks from where the players stand over
everything they could walk, jump or fall to, and remembers the height of the floor in squares of 32 units. The surfaces of the map
leave out what is more than 76 units above the floor of its square, and everything where nobody can be (`CUT_GLSL`). Where one floor
lies over another, the one of the clip's player is shown. A second pass fills the holes, which are the walls, with one colour and
draws a line round every floor.

**The graphics** (`src/hud/story.ts`) are drawn on the clip's own picture, after the HUD, so a transition takes them along. They use
what the person's game has: the digits and icons of the HUD and the pictures of the team menu (`gfx/vgui/*.tga`). What is missing
there is left out, and so is what the demo does not know (`src/hud/situation.ts`): in a player's own recording that is the health of
the enemies (of everybody, on servers that do not send it), and the position and the weapon of everybody who was not sent to the recorder
at that moment (most of the enemies, about half of the team). In a demo that begins after the bomb was planted it is the time that is left.
The HUD setting of an export does not touch these graphics. The line of faces ends above the first line of the kill feed. In an upright
picture it stands under the radar and the kill feed. With more than five on a side the faces get smaller until they fit, and so do the guns
on the cards.

## Motion blur and depth of field

Two effects of a movie item, both made the same way: a frame that has one is not one picture of
the demo but the average of several (the samples), each drawn in full by the viewer. That is what
people do with the game itself (record at 1000 frames a second and blend down), and it is right
for everything in the picture by construction: see-through things like smoke and glass, the
x-ray, and the edge of a sharp thing in front of a blurred one. A blur worked out afterwards from
a depth picture gets none of those right, and smoke least of all, since the game draws it as flat
pictures that have no depth.

- Motion blur (`{ type: 'blur', shutter }`): `shutter` is the share of the frame time the shutter
  is open (0.5 = the 180 degree shutter of a film camera, 1 = the whole frame, 0 = off). Each
  sample is a moment inside that time before the frame's own. The moment is counted in video time
  (`sampleTime` in `src/clips/blur.ts`) and taken through the render plan like any video time
  (`JobPlan.sampleLayer`), so the demo time between samples follows the speed line: at 0.25x a
  frame blurs a quarter of the demo time it blurs at normal speed, as a camera filming the slowed
  scene would. A sample is a whole layer of its own moment: the camera of a path or a move, the
  field of view, the x-ray and the place of a player in focus all move with it. Samples stay
  inside their item, and they do not reach back past a switch of camera inside the item
  (`PlannedPiece.cameraSince`), so a cut stays a cut.
- Depth of field (`{ type: 'focus', keys }`): a key is a demo time with what is in focus (`slot`: a
  player, whose head the focus follows; 0: `distance` units in front of the camera) and a
  `strength` (0 to 1). `src/clips/focus.ts` gives the focus at a demo time: on each key's target
  at its time, pulled from one target to the next in between (a cubic at rest at both keys, even
  in 1 / distance as on a real lens, with both targets read at the frame's own time), the strength
  eased through the keys like a field of view. Unlike a field of view effect a focus effect keeps
  the span it was given: its first key holds from its start and its last to its end, so "on this
  player, then pull to that one" is two keys. The planner looks the players up through the same
  `MoveWorld` as the camera moves and hands the viewer the targets as places (`FocusSpec`); the
  viewer, which knows where the camera really is, takes the depth of the target along the way the
  camera looks as the focus distance (`focusDepth`), so the target is sharp wherever it is in the
  picture.
- The lens: each sample is drawn from a point of a disc around the camera, and its picture is
  sheared so that the plane at the focus distance does not move (`lensShift`, applied in
  `Viewer.applyLens`: the camera moves along its own right and up, and the projection's third
  column takes the shear). Averaged, a thing at the focus distance is sharp and a thing at depth z
  is spread over a circle of radius lens * |1/z - 1/focus| times the focal length. The disc's
  radius (`lensRadius`) is the one that blurs far things by 2 % of the picture height at full
  strength, whatever the focus distance and the field of view, but never more than 8 units
  (`LENS_MAX`). That limit is a quarter of a player's width: a wider lens sees round a player in
  front of the focus, who then fades away instead of going soft. So with the focus far away the
  background blurs less than with a near focus, as with a real camera. Next to a wall a sample's
  camera stops 5 units in front of it (`lensRoom`, a trace through the map), so no sample looks
  out of a wall.
- The weapon in hand is not put through the lens. A real lens would smear a thing 20 units from it
  over half the picture, and in first person the weapon is the one thing that has to stay
  readable; it is drawn from the middle of the lens in every sample and stays sharp. It does get
  motion blur, from its own animation. The HUD gets neither: the samples are averaged first and
  the HUD is drawn once on the result.

The samples (`blurSamples`): the shutter time is cut into as many steps as there are samples and
each is used once, so with the shutter fully open the samples of neighbouring frames follow each
other evenly; the lens points are a sunflower, moved so that its middle is the middle of the
lens. Every frame uses the same ones, so nothing shimmers. They are drawn in an order (moments in
bit-reversed order, lens points from the middle outwards) in which any first few cover both the
shutter time and the lens.

How many: the Export screen's "Blur quality" is the count for a frame with depth of field (16, 32
or 64; `RenderJob.output.samples`), because the lens has to be covered whatever is in the picture.
A frame with motion blur alone takes as many as the picture moves while the shutter is open, one
per two pixels at 720 lines, at least 8 and at most the count (`motionSamples`; the compositor
compares the camera at both ends of the shutter time, through a scope too). Most frames of a clip
hardly move, so this is what keeps an export with motion blur fast. Frames with neither effect
are drawn once, as always.

The viewer does the averaging (`ViewerApi.blend`, `src/render/viewer.ts`): each sample is drawn
onto the canvas as any frame, copied into a texture and added to a float texture (32 bit, or 16
bit where the graphics card cannot blend into those; with neither there is no motion blur and no
focus); the sum divided by the count is drawn back onto the canvas. A sum in floats gives every
sample its full weight however many there are, which mixing 8 bit pictures one over the other does
not. The samples are mixed as the picture's own values (gamma space), as frame blending of
recorded frames does. `RenderOptions.frameTime` tells the viewer how long a frame of the video is,
so a muzzle flash (which the game shows for one drawn frame) lasts one frame of the video however
many samples that frame is made of. Samples that differ only in their point of the lens (depth of
field without motion blur) show the same scene: after the first the viewer leaves the scene as it
is and only moves the camera.

Three ways to draw (`BlendMode` in `src/clips/compositor.ts`): an export draws every sample of
every frame; playback draws one picture per frame without either effect, because it has to keep
up; the paused preview draws that one picture when a frame is first shown (so scrubbing costs
what it did) and then adds samples for 24 ms each time the view is drawn, showing the average as
it grows, until all are in (`FrameSource.settled`), and then rests. A seek is a new frame and an
edit a new source, so both start it again, and so does a file that arrives late
(`ViewerApi.contents`). The paused frame ends as exactly the picture the export makes, at the size
of the view. The fly camera's view has neither effect.

What it costs, measured on the development PC (10 seconds of 1280x720 at 60 frames a second, one
first person clip with a lot of movement; a 1920x1080 export took the same time, the work is in
filling the scene, not in the pixels):

| | Fast (16) | Good (32) | Best (64) |
|---|---|---|---|
| No motion blur or focus | 3 s | 3 s | 3 s |
| Motion blur 50 % | 13 s | 18 s | 20 s |
| Motion blur 100 % | | 25 s | |
| Focus | | 26 s | |
| Motion blur 50 % and focus | 26 s | 40 s | 91 s |

On the Edit screen both are range effects with a lane each. Motion blur has one slider (Amount).
A focus effect shows a diamond per key; G or the diamond in its settings puts a key at the playhead
with the target and strength the focus has there, a double click on the Focus lane does the same at the
mouse, and the key's settings pick the player or the distance and the strength. A new focus effect
starts on the player killed first in its range, else on the last one killed before it (on the clip's
own player under a path or a move camera), and at a fixed distance when there is neither.

## When the view is drawn

The main loop (`src/app/app.ts`) runs with the screen, but at about "Pictures per second" in
Settings (`src/app/pictures.ts`; localStorage `studio.pictures`: 30, 60, 120 or 0 for the screen's own
speed; 60 when nothing was chosen). Every step moves time on, draws when a picture is due, feeds the sound
and sends `tick`. A picture always stands for the same number of the screen's own steps, the one that comes
closest to the number chosen (`Pace`): at 60, every picture of a 60, 75 or 90 Hz screen, every second one at
144 Hz (72 a second), every third at 165 Hz (55). Exactly 60 at 144 Hz would mean two steps and then three,
which is seen as jerking. How long a step is comes from the last 24 calls, also when the page misses some.
Exports have their own frame rate and nothing to do with it.

Whether a picture is due is decided in one place, `StudioApp.drawView`, by comparing everything a picture
depends on with the last one: the state, the preview's source and time, the fly camera, the scoreboard held
open, demo, map, HUD, size and pixel ratio, and `ViewerApi.changes`. Two pictures follow the last
change, because a muzzle flash lasts one drawn frame. Nothing is drawn after that: an open demo that is
paused costs nothing. So a new thing that changes the picture belongs in `app.state` or in that list;
something without a value to compare calls `StudioApp.redraw()`.

- `ViewerApi.changes` moves with every picture and setting of the viewer and with every game file that
  arrives.
- `ViewerApi.contents` is for whoever keeps a picture, as a part of its key: it moves only when that picture
  may be out of date (a file arrived, another map or demo, the view came back).

A minimised window is noticed by how rarely the screen asks for a picture; time and sound then go on by a
timer and nothing is drawn. A window that is only covered still draws, because the program keeps its page
awake for exports and so the page never hears of it.

When the graphics card restarts (a driver update, waking up from sleep), three.js sends its data again.
`Viewer.cameBack` sets the canvas size anew, because the browser otherwise hands out an empty copy of the
canvas, and 2D canvases that are painted once are painted again (`src/core/canvas.ts`). `viewer.lost` says
that the view is gone and `viewer.restored(ms)` waits for it. The page hears of a restart up to some tenths of
a second late, and what is drawn until then is black. So whoever keeps a picture asks
`viewer.answers()` after taking it (`src/render/lostview.ts`: one pixel, half a millisecond), as the clip
pictures do. `electron/main.ts` turns off Chromium's rule that takes 3D away from a page after the second
restart within two minutes. After three in a short time Chromium gives the card up for good; the view then
says to close and open the program.

"The HUD failed to draw" and lines like it (`src/app/errorline.ts`) go away once a second has passed without
a failure.

## Clips with sound

A clip and the movie play with the sound the export will have. `FrameSource.sound` is the export's own
`AudioRenderPlan`, and `GameAudio.updateVideo` (`src/audio/videosound.ts`) plays it live. What both have to
agree on is in `src/audio/runs.ts`: 0.6 s of sound from before a clip is joined in progress, 0.2 s of fade at
a cut, silence above twice the speed (`tooFast`; a speed a hair above 2 counts as 2). Sounds are started
0.15 s ahead at their exact moment, the clocks of screen and sound are evened out, and a sound follows the
camera and the speed until the next one cuts it off. Pausing, dragging and playing backwards are silent: the
sound comes back when the playhead has rested for 0.1 s, and up to 0.5 s after repeated interruptions.

Sounds are read like in the game: plain PCM files, and nothing else (`src/audio/wav.ts`). A browser could play
packed ones too, but a few kilobytes of those can hold hours of silence. All sounds of a demo together have
at most 134 million samples (`MAX_SAMPLES`). A file that cannot be read costs only its own sound.

## Export formats, vertical video and the render queue

What an export makes is `RenderJob.output`: `{ width, height, fps, crf, samples?, hud?, view? }`.
The lists the Export screen offers, and everything else about them that is plain numbers, are in
`src/clips/output.ts` (no DOM, tested in Node).

- Sizes (`OUTPUT_SIZES`): 1280 x 720, 1920 x 1080, 2560 x 1440, 3840 x 2160; 4:3: 1440 x 1080,
  2880 x 2160; vertical (9:16): 1080 x 1920, 2160 x 3840. Frame rates (`OUTPUT_FPS`): 30, 60, 120,
  240.
- Quality (`QUALITY_STEPS`): Normal, High, Highest are `crf` 18, 12 and 6, and each step doubles
  the bit rate (`videoBitrate` in `src/clips/mp4/codec.ts`: 20, 40 and 80 Mbit/s at 1920 x 1080,
  60 fps). No video is asked to spend more than 240 Mbit/s (`MAX_VIDEO_BITRATE`). The level a
  stream declares is the lowest one that allows its size, frame rate and bit rate (`avcLevel`).
- HUD (`output.hud`, `hudForMode`): `edit` leaves the HUD as the clips' own HUD effects make it,
  `feed` keeps the kill feed and the crosshair (with the scope), `off` draws none. The planner
  applies it to every layer after the clip's HUD effects, so it only takes parts away. The radar,
  chat, centre text, scoreboard and spectator panel belong to the status part and go with it.
- Saved settings (`readOutput`): the localStorage entry "kzds.highlights.output" is read field by
  field, and a field that is missing or unknown gets its default. Settings saved by 1.6 have no
  `hud` and no `view` and are read as they are.
- The length and the expected size are shown before the export: (video bit rate + 192 kbit/s) x seconds / 8
  (`expectedBytes`). Measured: a minute of video had a little less, eleven seconds up to a fifth more, one
  second full of shooting 1.6 times as much, and quiet scenes had down to a sixth of it.

Which formats the Export screen offers depends on the PC. The first time the screen is shown,
every size at every frame rate is tried with a real one-frame encode (`encoderOffers` in
`src/clips/mp4/webcodecs.ts`, about twelve seconds in the background on the development PC). The
answer is yes, no or failed. Only a no of the encoder itself greys a format out for good, with one line
that says why. A try that went wrong (the graphics card restarted, no picture came in time) is made
again after 3 seconds, up to three times, at the next visit of the screen, and when the 3D view has come
back. A size larger than the graphics card's largest drawing buffer is greyed out too. When nothing at
all encodes in the page, nothing is greyed out: the export then goes through ffmpeg where the PC has it,
or says why it cannot be made.

Measured on the development PC (GeForce RTX 2070, Chromium 156), H.264 High, hardware and software
asked for separately, each with `VideoEncoder.isConfigSupported` and a real encode of six frames.

| Size | 30 fps | 60 fps | 120 fps | 240 fps |
|---|---|---|---|---|
| 1280 x 720 | hardware | hardware | hardware | software |
| 1920 x 1080, 1440 x 1080, 1080 x 1920 | hardware | hardware | hardware | software |
| 2560 x 1440 | hardware | software | software | software |
| 3840 x 2160, 2880 x 2160, 2160 x 3840 | hardware | software | software | software |

"hardware" means both encoders took it and the export uses the hardware one; "software" means the
hardware encoder refused and Chromium's own encoder took it. So every combination works on that
PC, and nothing was refused by both. HEVC (`hvc1`) was accepted by the hardware encoder for
exactly the formats H.264 was and by no software encoder; AV1 (`av01`) by the software encoder
only, for every format. Neither adds a format H.264 lacks, so the MP4 writer still writes H.264
only.

Two things the encoders get wrong are checked for when an export starts (the top of
`webcodecs.ts`):

- a hardware encoder asked for more bits than it can spend may fall back to a low rate without
  saying so (9 Mbit/s for 80 asked at 1920 x 1080, 60 fps; 26 for 133 asked at 120 fps). Above
  the Normal quality a hardware configuration first encodes half a second of noise
  (`deliveredRate`), and one that gives less than half the rate asked for is passed over for the
  software encoder;
- Chromium's software encoder shares the bits out as if a video had at most 60 frames a second,
  so it spent 1.9 times the rate asked for at 120 fps and 3.5 times at 240 fps, and wrote the
  level of the 60 fps video into the stream. `softwareOverspend` measures the factor once per
  frame rate on a small picture and the rate asked for is divided by it; `raiseAvcLevel` puts the
  level the picture needs into the avcC record. An encoder without that limit measures 1 and is
  left alone.

With both in place the files come out at the rate the Quality list shows, to within about 15 %.
Export times for a 5 second first person clip on that PC: 1920 x 1080 at 60 fps 1.8 s (hardware),
1920 x 1080 at 240 fps 9 s, 3840 x 2160 at 60 fps 9.2 s, at 120 fps 16.5 s and at 240 fps 31 s
(software; 146 Mbit/s, level 6.1).

### What an export gets through

The order (`src/clips/exporter.ts`): is there a 3D view, room on the disk, an encoder, the file, the sound,
the pictures, the end of the file. So what can be known at once is said at once. The export asks before it
begins when the disk has less than 1.2 times the expected size plus half of it, at most 200 MB
(`enoughRoom`); an entry of the render queue, where nobody is there to answer, fails only below the expected
size itself.

Pictures (`src/clips/pictures.ts`, `src/clips/card.ts`). A driver update, a driver that hangs or a wake-up
can take the graphics card away at any moment, and drawing then does nothing and reports nothing. What
happens when the graphics process is started again (measured on Windows 10 with Chromium 156 and a GeForce
RTX 2070): the page hears of it up to 0.3 seconds late; the card's own encoder reports an error; the
processor's encoder does too, or never answers again, or, in the first moments of a video, gives back the
pictures it was given half a second later, all of them black; the 2D canvases come back after half a second
and the 3D view after 1 to 1.5, empty; after the third restart the 3D view stays away until the program is
started again. So:

- A picture is kept as a `VideoFrame` and handed to the encoder only when the card has passed a mark behind
  it (a WebGL fence) and is still there one turn of the page later. What comes out of the encoder is held
  back (`H264Encoder.keep`) until a mark that was set after it has passed as well. Behind the last pictures
  there is no mark: they count when the card answers a direct question (`Card.answers`).
- After a loss the export waits up to 20 seconds ("Waiting for the graphics card...") and goes on at the
  first picture that does not count yet, after a restart with a new encoder in the same file. When that one
  writes another kind of stream the video starts again from the beginning. The page gets 200 ms to paint its
  own canvases again first.
- When the card's encoder fails, gives nothing for 30 seconds or takes the card away twice, the processor
  makes the video again, once, and the finished video says so. The card's encoder is then left alone until
  the program is started again (`leaveHardware`, sessionStorage "kzds.hardwareEncoderOut"). Every restart
  while an encoder of the card is tried or at work counts, whichever videos that were (`hardwareCrashed`), so
  that the third one never comes from there. The sound encoder gets a second try as well.
- Without a 3D view since the page was loaded (`ViewerApi.standIn`) no video is made. Demo files do not need
  the view.

A second, smaller video of the same pictures (`ExportExtras.beside`, `src/clips/beside.ts`), which sharing
uses: each picture that the encoder gets is drawn once more onto a smaller canvas and goes to an encoder of
its own; the sound is the same. It never stops the export. When the disk has no room to spare for both
(`enoughRoom`), its encoder fails, its file cannot be written or the graphics card goes away, the export ends
without it, and the result says so (`besideBytes` is missing). Its encoder begins when the first one has given something back, or has
taken 30 pictures without failing: a graphics card encodes only so many videos at a time, and the place that
is left is for the export. When the card restarts while it encodes the second one or while its encoder is
tried, or that fails in the middle, the processor encodes the second one until the program is started again
(`cardForSmaller`, sessionStorage "kzds.smallerByProcessor"), and the card goes on with everything else. That
holds too for a second one that is made by itself (`ExportExtras.smaller`).
Measured with the GeForce for 12.7 seconds of video: the export 4.0 s, with the second one beside it 4.6 s,
and 3.6 s more when that was an export of its own; with the processor's encoder 6.8 s, 7.5 s and 3.6 s more.
Shrunk pictures also look a little better at the same bit rate than pictures drawn in the smaller size (VMAF
for phones 95 and 89 against 93 and 88 in two clips).

Waiting counts only time in which the PC was awake (`Patience` in `src/clips/wait.ts`), so a sleep does not
end an export, and Cancel ends every wait. No demo is opened while a video is made or demo files are cut
(`asExport`, `exportRunning`); one that began to load before that looks once more before it takes the place of
the open one.

The file (`server/export.ts`, `server/finished.ts`) is written as `<name>.mp4.part`. A virus scanner, a
backup or OneDrive often has a new file open just when it is to be renamed, and Windows does not rename it
then. The server tries for 15 seconds, then gives the file its name as a second one (a hard link, which
works while the file is open), then copies it. When nothing of that works the complete file stays under
its `.part` name, and the export says where it is. A marker (`<data>/tmp/<pid>-<id>.part.json`) says what
each `.part` file is: by it the next start deletes what never got finished and gives a complete video its
name. Demo files are written in the same way, but one that cannot get its name is deleted and its export
fails. An export that nothing was heard of for ten minutes of awake time is given up; a slow one says every
minute that it is still there. When the program ends, unfinished files are deleted, and one that is just
getting its name has three more seconds.

### Vertical pictures

The viewer draws at the output's own shape and keeps the game's vertical field of view whatever
the shape (`verticalFov`: CS fov 90 is horizontal at 4:3). A 9:16 picture is therefore the middle
column of what the player saw, as tall as the game's picture and 46 degrees across, with nothing
cropped out of finished pixels.

- View (`output.view`, `VIEW_STEPS`): "As in the game" is that picture. "Wide" and "Widest" open
  the angle by 4/3 and 16/9 (the tangent of the half angle, both ways): 59 and 74 degrees across.
  At the widest step the picture is as wide as the game's picture is tall, and as tall as a 16:9
  game picture is wide. The compositor hands the factor to the viewer (`RenderOptions.widen`),
  which opens the camera of the scene by it. The picture that is drawn decides, not the job: the
  same job drawn into the 16:9 view of the Edit screen is not widened.
- The weapon in hand keeps the game's own projection at every step. Its model ends just below the
  game's picture, so a wider angle would show where the arm stops. Shell casings, which start at
  the weapon but are drawn in the scene, start a little nearer the middle of a widened picture
  than the weapon is.
- HUD: the HUD's scale is `min(height / 600, width / 800)` (`hudScale` in `src/hud/hudlogic.ts`),
  so a picture of 4:3 or wider is laid out as before and a narrower one is laid out by its width:
  the virtual screen is 800 wide and as tall as the shape makes it, and every part is placed from
  its own corner or edge. What the game sizes by the screen's height (the fonts, the scoreboard,
  the spectator bars, the kill feed's distance from the top) is sized by `hudLines`, the height
  of the 4:3 screen of that width. The scoreboard is centred top to bottom, and the spectator
  panel's name line is measured from the lower edge.
- The sniper scope is the one part that belongs to the 3D picture: its circle keeps its share of
  the picture's height, so the sides of a vertical picture cut it at "As in the game", and it
  shrinks with the View (`HudOptions.widen`) until the whole circle is inside at "Widest".
- On the Export screen the view is letterboxed to the shape of the video that will be made
  (`StudioApp.viewShape`, set by the project), so the preview shows the framing of the export.
  The small picture in the export dialogs is 144 x 256 for a vertical frame (`thumbSize`).

Transitions, x-ray, motion blur and depth of field work in pixels of the frame or in the viewer
and need nothing for a tall shape.

### The render queue

`src/export/queue.ts` is the queue as data (no DOM, tested in Node), `queuerun.ts` runs it and
`queuestore.ts` keeps it in IndexedDB (database "kzds-export-queue", one record
`{ version: 1, entries }`, which 3.1 reads and writes too). Nothing is written before a read has worked, a
write that fails is tried again, and the Export screen says so meanwhile. The queue of a later version is
never written over, and entries that cannot be read stay in the record. A page that goes away breaks off what
it is writing, so the window waits for the queue before it closes or loads the page anew, as it does for the
edits, and asks when an export that is not done would be lost (`saveForClose`).

- "Add to queue" makes a `QueueEntry` of what the Export screen shows: the render job of a video,
  or the parts of a demo file export, copied whole. The copy holds every clip, edit and setting, and the
  Radar, Scoreboard and Whiteout boxes (`job.show`), so nothing done afterwards changes it. An entry also
  keeps the path of its demo and what the demo is known by (`demoKey`, `src/core/demoid.ts`; empty in
  entries of 3.1 and older).
- States: waiting, rendering (with its progress), done (with the file), failed (with the reason),
  cancelled. An entry that was rendering when the program closed is read back as waiting.
- With something in the queue the Export screen can be opened without a demo (`app.exportsWait`).
- "Render all" renders the waiting entries under one progress dialog. A failed entry is marked and
  the next one starts. Cancel stops the entry that is rendering and leaves the rest waiting; while a demo
  loads it ends the run with that entry waiting.
- Order (`nextToRender`): the entries of the open demo first, in list order, then the first
  waiting entry of another demo, whose demo is opened with `openDemo` between two exports (a demo
  cannot be opened while one runs). So a demo is loaded once however the list is ordered. When another
  recording has the demo's place by now the entry fails and says so; a recording that has gone on or ended
  since is the same demo. At the end of a run the demo that was open before it is opened again, and the Export
  screen with the queue is back.
- A demo that was dropped into the window has no path to open it from (`reopen: false`). Its
  entries are rendered while that demo is the open one and passed over otherwise, and their line
  in the list says so.

## Sharing a clip

The page makes the video and streams it to the local server (`server/share.ts`), which does everything that goes over the
network. So the page's Content-Security-Policy knows no other address than its own. The address of the site and the switch are
in `src/core/links.ts` (`CLIP_SITE`, `CLIP_SITE_OPEN`), and only the server reads them. `KZDS_SITE=<address>` in the environment
switches another site on, also while the switch is off, and anything else in it (`off`) switches sharing off. The page asks
`GET /api/share`: without a site there is no button (`src/share/sharing.ts`) and no line in Settings, and every other route of
it is not found.

The window (`src/share/window.ts`) is one from the click to the link. What the person has typed stays in it, and "Try again"
goes on where it was: a video that is made is not made again. It closes when another demo begins to open, unless the video is
made by then. Nothing goes to the site before Upload is pressed. (Enter is Upload, but not in the first half second and not while
it is held down: that is the Enter with which the window was opened.) Then the site is asked who is signed in and whether they can
share one more clip of about this size (`GET /api/program/me?bytes=`), so that no video is made for nothing. The program is "busy" (Windows stays
awake, closing asks) while the video is made and sent, not while a person signs in.

What is made (`src/share/plan.ts`, `src/share/make.ts`):

- 1920 x 1080, or 1440 x 1080 when the View is 4:3, 60 frames a second, `crf` 24, which is 10 and 8 Mbit/s. Of the settings of
  the Export screen only HUD and blur quality count. A video that is too large for the site all the same is made once more.
- A smaller one of 720 lines out of the same pictures. The page of the clip goes over to it when the large one is too much for the
  connection, and Discord gets it of long clips: `crf` 27, which is 3.9 Mbit/s (3.1 in 4:3) and with
  the sound about 4. In a browser that got 5 Mbit/s a clip of 20 seconds stood still for 24 seconds with the large video, and for
  less than one with this. It has to stay below 48,000,000 bytes, because Discord may refuse a larger one: so from 91 seconds on
  (111 in 4:3) it is made for 46,000,000 bytes, and from 115 seconds on with 30 frames a second, because 60 would leave it less than 3 Mbit/s.
  When it could not be made beside the video, or came out larger than that, it is made by itself, and after an encoder that gives
  more than it is asked for it is asked for less. Without it a clip goes to the site all the same, unless the video is larger than
  48,000,000 bytes: that the site does not take. The person sees one bar and one number of frames. When the smaller one is made
  by itself, its frames are counted on.
- A preview (`previewPart`, `ExportExtras.part`): six seconds from two seconds before the kill of the picture, 640 x 360 (480 x 360) with 30
  frames a second, about 1 Mbit/s and without sound. The lists of the site play it, so that nobody fetches a whole video for a
  look. It goes the same way as every video. When it cannot be made, or is larger than the site takes (3,000,000 bytes), the clip
  goes without one, and only the log says so.
- `ExportExtras.forSite`: there is room for the index in front of the pictures whatever the encoder does, the file does not say
  when it was made, and without a sound it has a silent track, because the site takes H.264 with AAC only. (Two videos of one
  clip are not the same file all the same. The pictures are drawn the same every time, but the encoder of the graphics card
  does not make the same bytes of them twice, and some packets of the sound differ too.)
- The picture is the frame 0.15 s after the first kill, or the middle one. While a flashbang covers that, or the player is dead by
  then (`ViewerApi.covered`), it is the next kill that can be seen, else the nearest moment (`src/highlights/clearest.ts`, also for
  the pictures in the list of the Clips screen). That counts only for a view through the player's own eyes: a camera beside him is
  not blinded. The picture is copied while the video is drawn (`Still`), into memory and not onto the card, and the last time
  counts when the card restarts. The quality of the JPEG goes down until it fits.
- The kills come from the plan of the video (`killsIn`), so slow motion, cuts and transitions are in their moments. A kill that
  is shown again counts once, where it is seen first. Each says whose it is, because a movie can have clips of several players.

The way to the site (`server/share.ts`, `server/clipsite.ts`). `POST /api/clips` says everything about the clip with the size and
SHA-256 of each file and gets its number; `PUT /api/clips/<number>/video` (`small`, `preview`, `picture`, `thumb`) are the files;
`POST /api/clips/<number>/done` puts it online. A connection that breaks, a page of somebody on the way in the place of an answer,
and a problem of the site itself (5xx) are tried again after 2, 5 and 10 seconds; then the person is asked, and only what the site
does not have yet is sent. Any other no is shown in the words of the site. 401 forgets the token and asks to sign in again, then it
goes on. With another title the clip is announced anew, and what the site has of the old one is deleted before that, or it does not
go on: the old one can be online already when the answer got lost, and the site would take the new one for the same. For another
person it is announced anew too. 409 with an address means that this person has shared the same video before. Redirects are not
followed, and the page of a clip is only taken from the site itself.

The files lie in `<data>/tmp/share/<pid>-<id>` until the clip is on the site. Cancel, a page that goes away, ten minutes without
a request from it, and the end of the program all give a share up: its files go, and the site gets `DELETE /api/clips/<number>`.
What makes or finishes the clip on the site is not broken off by Cancel but waited for a moment, because without that answer
nobody would know what to delete there. What a crash leaves goes at the next start. Somebody who quits while a clip is shared is
asked first, and it is given up only when nothing can keep the program open any more: until then the edits may not be saved, or
the file of the update may be gone, and the upload goes on (`withoutTheClip` in `electron/main.ts`).

A clip that is given up while the site cannot be reached may be online, when the connection broke in just that moment. So its number
is noted in `<data>/clip-site-delete.json` before the site is asked to delete it, and struck out only when the site says that this
is done (`server/owed.ts`). What is left is asked for again after 1, 2, 4 ... minutes, at most an hour, before the next clip is
shared, when the person signs out (it is the last use of the key), and at the next start; after 30 days nobody asks any more. The
file does not say whose the clips are: the site deletes a clip only for the person who shared it, and answers 404 to anybody else.
It does the same for a clip that a report hides, because that one can be put back.
What was given up is never handed out again: when the site takes a new clip for the same (409), the old one is deleted first.

Signing in (`server/signin.ts`): first the program looks whether it can reach the site itself, so that nobody makes an account
for nothing. A browser can get through where the program does not: its requests (`server/clipsite.ts`, `server/sources/web.ts`)
do not use a proxy that is set in Windows. Then it listens on 127.0.0.1 at a free port and opens
`<site>/connect?challenge=&state=&port=` in the browser. The site sends the browser to `/back?state=&code=` there. Everything but
one GET with the right `state` is not found, and after it, or after ten minutes, nobody listens any more. The code becomes a
token with `POST /api/program/token` and the verifier that belongs to the challenge (PKCE, S256). The token is in
`<data>/clip-site.json`, encrypted by Windows in the installed program (Electron's `safeStorage`), else plain. Where Windows
cannot encrypt it is kept until the program ends. The page never gets it.

The log says nothing about a shared clip: no token, code or state, no title, no name, and no address, because a clip can be one
that only people with the link may see. What the site answers is not logged either, only its number (`SiteError.short`).

## Other players between updates

What the game's client adds when it draws another player, and where the Studio does the same.

- Place (`Timeline.motionAt` in `src/demo/timeline.ts`). A player's state arrives in updates, in
  these demos one every second frame. The game draws him on the line between two updates, at its
  own clock minus `ex_interp`; that clock runs one update behind the newest one, and the places
  are stamped with the player's animation time, which is a little older than the packet. So in a
  player's own recording another player is drawn one update interval + `ex_interp` - the age of
  the stamp behind the arrival of an update (about 0.02 s with `ex_interp` 0.01). The viewer's
  `ex_interp` comes from their config (`src/app/netcvars.ts`, clamped as the game clamps it:
  at least 1 / `cl_updaterate`, at most 0.1). The player who recorded is not delayed, and in HLTV
  demos nothing is added, because there the watched player is delayed just like the others.
  Measured on the comparison rig: the shirt of a running player fits the game's recording within a
  quarter of a frame. Grenades, dropped weapons and doors use the same delay (`entitiesAt`);
  between two states that follow each other within 0.15 s they are on the line from one to the
  next.
- Legs (`src/render/gait.ts`, from the game's StudioEstimateGait and StudioProcessGait). The
  game keeps a state per player: the yaw of the legs, the frame of the leg cycle and where he was
  drawn last. Every drawn frame: the step from the last place gives the speed (three axes; below
  5 units a second it is standing); moving, the legs face the way he moves; standing, they turn
  towards the view by `dt * 4` of the difference; more than 120 degrees from the view they turn
  around and the cycle runs backwards; the cycle advances by distance / the sequence's stride
  when the leg sequence has one and by time otherwise, and wraps at the length of the sequence in
  use. The state is never reset, not even while the player is out of sight. To keep the picture a
  function of demo time the state is worked out once per player along the demo's own frames (the
  frames the recording player's game drew) and looked up from there (`playerGait`). The exact
  stride at a moment depends on every frame drawn before it, so two playbacks of one demo in the
  game do not show the same stride either; the rule is the game's, the phase cannot be.
  `setGaitClock` lets the comparison rig follow the frame times of one particular recording.
- Change of sequence (`playerPoseExt` in `src/render/players.ts`). For 0.2 s after the upper
  body's sequence changes, the pose the old sequence had at that moment is blended out.
- A player without a leg sequence (dying) keeps the plain pose: body at the view yaw.
- An entity that follows a player (movetype 12, the player's slot as its aim entity; some servers
  hang a rifle on the back this way) is drawn with the game's StudioMergeBones: its bones named
  like a bone of the player take that bone's place (`followBones`), only while the player is
  drawn. Its own origin is not used.
- Dead bodies (ClCorpse): the game makes a body from every message and keeps it until the round
  restarts; with the default `cl_corpsestay` nothing fades or sinks before that. The body value
  in the message is the dead player's own (1 = bomb pack or defuse kit). On the comparison rig
  bodies made while the game skips ahead in 0.25 s steps are missing from the game's picture:
  the game lets a new body fall onto the floor with a 36 unit probe, and at steps that long it
  falls through. That is the rig, not the game as anybody plays or watches it.

## After the recording has stopped

Many demos stop less than half a second after the kill that ends the match. `info.endTime` is therefore
`PLAY_ON` seconds after the last kill and after the end of the last decided round when the recording stops
before that (`finalize.ts`), and `info.recordedEnd` is the last recorded frame. Playing, clips, trims and
exports go by the first; whatever finds a demo's saved edits again, and a `.dem` cut from it, by the second.

Past the last frame every lookup stays on that frame, and all that goes by the clock runs on: animations (a
death sequence has always begun by then), effects, the kill feed, messages and sounds. What was moving moves on
through `src/demo/playon.ts`, worked out once when the demo is opened (`Timeline.playOn(map)`): a body, a dropped
weapon and a grenade as in SV_Physics_Toss (a grenade that rolls loses a fifth of its speed at every touch), a
living player as if nobody touched the keys (friction, steps, gravity; on a ladder he stays where he is). The way
goes through the collision hulls of the map (`traceHull`: the clip nodes, 1 = a standing player, 3 = a crouching
one, 0 = a point), solid brush entities included, a door as it has turned. The speed comes from the states of the
tenth of a second before; a jump in place, as a player's middle makes when he dies crouching, is not looked
behind. The legs come to a stand, the kick of the last shot leaves the view, and the shots that the player models
show in a loop (M249, knife) end after one round. Without a map everybody stays where he was.

Checked on deaths in the middle of 24 matches recorded by players, cut off 0.1 s after the kill and compared with
what the demo has 1.5 s later: within 16 units are 514 of 516 bodies on the ground and 451 of 480 in the air (most
others have touched a player or an edge). Of the dropped weapons that move at some moment of the 3 seconds after a
kill it is 5,020 of 5,059.

## Glows and light styles

- A sprite in glow mode (render mode 3, lamps made with `env_glow`) is drawn the way the game's
  GlowBlend does it (`glowBlend` in `src/render/effects.ts`): nothing when more than 8 units of
  the line from the eye to it are blocked, otherwise 19000 / distance squared of its brightness
  (5 % to 100 %) and distance / 200 of its size, without a depth test. Render effect 14 keeps
  brightness and size.
- The demo carries the server's light style patterns (`svc_lightstyle`, `Timeline.lightStyles`).
  The patterns the demo starts with scale each style of a face's lightmap (`lightStyleScale`:
  "m" normal, "a" off, no pattern 256 / 264). A pattern that changes over time is taken at its
  mean, and a light switched during the demo keeps its first state.

## Bullets and blood

The game draws most bullet effects on the client from the weapon event alone, so the viewer does
the same. `ShotEvent` carries the event's spread (`fparam1/2`) and punch angle (`iparam1/2`);
`src/render/bullets.ts` walks each bullet through the map as `EV_HLDM_FireBullets` does (view
angles + punch + spread, penetration per weapon and bullet kind, texture type from
`sound/materials.txt`, players and solid brush entities in the way), and `src/render/effects.ts`
draws what the game's effect code spawns with the engine's numbers: a bullet hole (`{shot1-5`,
`{bproof1`, `{break1-3`) plus an exit hole behind thin walls, dust and sparks, and the wall puff
sprite tinted by the material. Shells are `src/render/shells.ts` (the weapon event, or the game's
`Brass` message for AWP / Scout / pump shotgun). The per-shot work (bullet paths, shell flights)
lives in `src/render/shotsim.ts` so the picture and the sound use the same results.

From the server's own messages: blood spray and drops (`TE_BLOODSPRITE`), the headshot jet
(`TE_BLOODSTREAM`), blood and scorch marks (`TE_WORLDDECAL` / `TE_DECAL`), grenade spark
showers (`TE_SPARKS`), helmet sparks (`TE_STREAK_SPLASH`).

Decals come from `decals.wad` (`src/render/decals.ts`) and are placed like the engine's
`R_DecalNode`: `MapModel.decalPolys` (`src/render/map/surfaces.ts`) cuts the decal to every
face within 4 units, along the face's own texture axes, one decal texel per world unit. They are
wiped at the game's `decal_reset` event and at every round start, and the newest 600 are kept; the
map's own marks (infodecal) stay. Marks on doors and crates are stored in the entity's space and
move with it. A mark takes the light of the wall under it (`MapModel.lightOnLine`), as the game
draws decals under the lightmap.

Spray logos (`TE_PLAYERDECAL`): the picture is not in the demo. The server announces each
player's logo by the MD5 of its file (`svc_customization`, kept as effect `logo`), and the game
stores the files it received in `cstrike/custom.hpk` (`src/formats/hpk.ts`). `SprayLogos` in
`src/render/decals.ts` draws a logo when the demo names the MD5 and this PC's `custom.hpk` has
it, which is also when the game would draw it on playback; the recorder's own logo, when it was
not announced, is `cstrike/tempdecal.wad`. A logo stays through round restarts until the same
player sprays again.

Broken crates, glass and vent grates (`TE_BREAKMODEL`): `breakPieces` in `src/render/shells.ts`
follows `R_BreakModel` (one piece per 12 x 12 units of surface, 100 at most, a random submodel
of the gib model, half gravity, fade out after their life).

Light: `src/render/dlights.ts`. Every `TE_EXPLOSION` makes the engine's two dynamic lights (a
200 unit flash for one frame, a 150 unit glow that shrinks by 200 a second) and `TE_DLIGHT` is
drawn as sent; they brighten the lightmap in the world shader (`R_AddDynamicLights`, before the
light curve) and the models near them (`ModelLighting.dlights`). A firing gun makes an entity
light at its muzzle (24 units, 255 192 64, 0.05 s) that lights models only, per vertex in the
studio shader; a gun with its silencer on makes none. An explosion also throws 15 bright specks
upward (`R_FlickerParticles`).

Flashbang whiteout: the recorded `ScreenFade` is used when the camera is the recorder's screen.
For every other view (all of an HLTV demo), `src/render/flashblind.ts` works the fade out the way
the server does (`RadiusFlash`: 1500 units, line of sight, facing or not, stacking). On a real
de_inferno client demo it gives the recorded fades to within about 1 % (durations 4.10 / 5.64 /
11.24 s against 4.05 / 5.58 / 11.16 recorded). The game shows no whiteout where the demo holds none,
so the worked-out one can be switched off (`RenderOptions.flashWhiteout`, the Whiteout box).

Blood of a hit (`TE_BLOODSPRITE`): `src/render/blood.ts` follows the engine's `R_BloodSprite`.
One roll of 1 to 3 is added to the palette colour sent; the spray takes that entry and the drops
the one before it. The drops: the sent size plus two rolls of 1 to 8 of them, from the hit at
-96 to 95 units a second sideways and -32 to 95 up, half gravity, size / 25 to size / 15 large,
1 to 2 seconds. A drop loses all its speed where it touches the world: it stays on a floor and
falls straight down from a wall. Both sprites face the camera without roll.

Fire sounds (`src/audio/catalog.ts`): the file, the attenuation and the pitch of each gun are read from the event
code of the game's client.dll. A gun can have more files than it plays: glock18-1.wav is a whole burst, and the
game plays glock18-2.wav for each bullet, in a burst too. (The bullets of a burst are up to 0.03 s apart in a demo,
and each cuts the one before off, so a burst is hardly longer than a shot. The recorded sound of the game says the
same.)

Client-made sounds (`src/audio/worldsounds.ts`, added to the sound list while preloading): the
material sound of every bullet that lands (`EV_HLDM_PlayTextureSound`: concrete uses
`player/pl_step1-2`, wood `debris/wood1-3`, ...) and a ricochet for every second one on average,
the bounces of shells and broken pieces (`CL_TempEntPlaySound`), and the `weapons/explode3-5`
bang of `TE_EXPLOSION`. The flesh sound is played only when blood was sent near the bullet's end.

The recorder's own sounds the demo holds no sound for (`src/audio/ownsounds.ts`, also added while
preloading). The weapon in hand: event 5004 of the weapon model's sequences, placed from the
demo's weapon animation frames as `R_StudioClientEvents` does it (frame / fps after the animation
started, dropped when another animation took over first or the weapon is not drawn). The weapon
menu of the HUD: the tones of `WeaponsResource::SelectSlot` and `CHudAmmo::Think`, replayed from
the demo's command frames (`slotN`, `+attack`, `cancelselect`) with the weapons carried (client
data `weapons`), the text menus that take the number keys (`ShowMenu`) and the viewer's
`hud_fastswitch`. Radio: every `SendAudio` message as the line or file it names.

The map's sounds (`svc_spawnstaticsound`, ambient_generic) are ordinary entries of the sound
list; the ones that came while the map loaded start with the demo. A file with a loop point
plays until the server stops it, so `GameAudio` keeps the stretch each loop plays and joins it
in progress when playback or an export starts in the middle. Channel rule (`silences` in
`catalog.ts`): a new sound replaces the one on its entity and channel, except on `CHAN_AUTO` and
`CHAN_STATIC`; a stop ends only the file it names.

Random rolls are hashed from the event's index, never `Math.random`, so a frame is the same
every time. Not drawn: the flashlight (`EF_DIMLIGHT`), `TE_ELIGHT`, decals lit by dynamic lights,
and a spray logo whose picture this PC never received.

## A server's own files

A demo starts with the list of files the server required of the player (`svc_resourcelist`) and,
when the server has one, the address players download missing files from (`svc_resourcelocation`,
the server's `sv_downloadurl`). The parser keeps both: `DemoTimeline.resources.files` (every file
with its type, its name in the server's own spelling and its size) and `resources.downloadUrl`.

`src/core/serverfiles.ts` holds the rules, with no DOM and no Node in it so the page, the local
server and the tests share them:

- `neededFiles(resources)`: the files the program can use, each once. Sounds are listed without
  their `sound/` folder; decals (texture names of decals.wad), event scripts, `*N` map parts and
  `!` sentence names are not files.
- `kindOf(path)`: map (`maps/*.bsp`), wad (`*.wad`), model (`models/**.mdl`), sprite
  (`sprites/**.spr`), sound (`sound/**.wav`), sky (`gfx/env/*.tga|bmp`), or null. Only these kinds
  are ever fetched. A program, script or config file has no kind.
- `looksLike(kind, head, path)`: a fetched file must start the way its kind does (BSP version 29 or
  30, `WAD2` / `WAD3`, `IDST` / `IDSQ`, `IDSP`, `RIFF....WAVE`, `BM` or a plausible TGA header). A
  web server's error page sent with status 200 fails this.
- `stockModelPath(path)` and `teamModelPath(team)`: what stands in for a model that is not there.

Opening a demo (`src/app/loaddemo.ts`, step 3 of 6, `src/app/serverfiles.ts`): the page posts the
needed paths to `/api/content/check`, which answers the ones no search folder has. With a download
address and the setting on, it posts those to `/api/content/fetch` and polls the job until it ends;
Cancel in the loading dialog stops the job. The result is `StudioApp.serverFiles`: the address, the
files still missing (with the reason and the stand-in) and the files fetched. Texture files are
only reported as missing when the loaded map lacks textures, because servers list texture files
that nobody has and no map needs. The top bar shows "N server files missing" (or "fetched"); a
click opens the list (`src/ui/serverfiles.ts`).

The local server (`server/content.ts`) saves fetched files in `<data>/server-files/<game path>`
(lower case) and `/api/file` searches that folder after cstrike, cstrike_downloads, valve and
valve_downloads. It is one folder for every server, like the game's own cstrike_downloads: the
first file saved under a path is the one used. `<data>/server-files.json` records where each file
came from and when a demo last asked for it. Nothing is written into the game folders.

The address comes out of a file from somewhere else, so it is not trusted:

- http and https only, no user name in it, and only hosts on the internet. An IP address of this
  PC or the local network is refused, a redirect is checked again (three at most), and the
  connection itself only goes to public addresses (the DNS lookup of the request filters them), so
  a name that resolves to a local address cannot be reached either.
- A file is asked for under the exact name the server wrote (its case matters on a file host) and
  saved under the lower case game path, which must be the same path. The path has to be of a
  fetchable kind and stay inside the folder (no `..`, drive letters or reserved names).
- 64 MB a file and 512 MB a demo at most, 4 files at a time.
- A file is written as `<file>.<process id>-<number>.part`, so two fetches never write into each other,
  and takes its name when its first bytes are right and its size is the announced one.
- The request is made the way the game makes it when a player joins: `User-Agent: Half-Life` and
  `Cache-Control: no-cache` (`GAME_REQUEST_HEADERS`, read from the engine's hw.dll), because file
  hosts of game servers are set up for that client. Nothing about the PC, the demo or the player
  is sent. Some hosts still refuse (403): they only serve players who are on the game server at
  that moment. Their files are listed as missing.

Stand-ins (`src/render/studio/cache.ts`, `src/render/players.ts`): a weapon model that is not there
loads the stock `v_` / `p_` / `w_` model of the weapon it is named after
(`models/x/p_knife_gold.mdl` gives `models/p_knife.mdl`); a player whose model is not there is
drawn with the model of his entity when that is another one, else with the stock model of his team
(urban, terror). Sprites and sounds have no stand-in. Every time a demo opens, files that were
missing before are asked for again (`GameFS.forgetMissing`, `StudioCache.retryMissing`,
`SpriteCache.retryMissing`).

Sounds by command: servers also play sounds by running a command in the player's game
(`svc_stufftext`). The parser keeps `spk`, `speak` and `play` (`DemoTimeline.commandSounds`), and
`commandSounds()` in `src/audio/ownsounds.ts` plans them as the engine plays them: on the player
himself, full volume, never cut. The text after `spk` is a sentence: a `!NAME` of sentences.txt, or
words of sound files without `.wav`, each in the folder of the last word that named one. `mp3`
commands are left out.

Waiting for them (class `Asking`). Most servers of old demos are gone, and those that are left have
odd habits. Only silence counts, never slowness:

- An address without any answer yet gets 5 seconds. One that has answered gets 20 seconds without a byte,
  and so does a file that has begun. "Not found", a redirect and a closed connection are answers. The first
  lines of a file are none, only the whole file is. What is arriving is never stopped, except by Cancel and
  "Open without them", by the end of the program, by the limits above and by a full disk.
- Two requests feel the way, four go out once a file begins to arrive, and the rest when it is known that
  the address answers. Maps come first. A request that the host ignored or closed while it was sending
  another file is made again at the end, one after the other: some hosts take one connection at a time.
  Four silent requests since the last whole file end the job.
- An address that cost at least a second and sent nothing is remembered for 30 minutes. The next opening
  asks it for one file (the map when that is missing, else another one than before) and waits 1.5 seconds,
  so a server that is back is found again.
- "Open without them" in the loading window opens the demo with what is there. "Try again" in the list of
  server files waits 20 seconds, and "Open the demo again" shows what has come since
  (`ServerFilesReport.late`).

Damaged files. Maps, models and sprites come from strangers too, so reading one has to end, and soon. A
real file uses every part of itself once. The readers check that no node is reached twice and no two lists
share a place (`isTree` and the sums in `bsp.ts`, class `Reads` in `mdl.ts`), next to limits far above
anything real (also in `spr.ts`, `tga.ts`, the light maps, the sky and the texture files; a number in
brackets next to a limit is the most found in 252 maps, 2160 models and 933 sprites). Whoever finds a file
that was read and cannot be used calls `noteDamaged` (`src/core/damaged.ts`). Opening a demo collects the
notes after the map and after the models: a fetched file is deleted and listed as missing, so "Try again"
gets a good one, and a file of a game folder stays: the view names it when it is the map, any other one is
only in the log. The demo opens without the map, or with the stock model.

Texts and edits files of strangers. Of what a player tells about himself 255 letters are kept, as in the game,
and a line of chat is broken without measuring more than may fit on it (`wrapRuns` in `src/hud/hudlogic.ts`).
An edits file next to a demo is read up to 4 MB (`SIDECAR_BYTES` in `src/core/sidecar.ts`).

Limits besides the ones above: 1200 requests for one demo, redirects included; three other hosts that
redirects may lead to; 4 KB or one second of a page that is no file; no ports below 1024 but 80 to 89, 443
and 800 to 899. The folder is kept under 4 GB: above it the files used longest ago are deleted until it is
at 90 percent (`used` in `server-files.json`), but none that the demo being opened uses (the page sends them
all as `keep`). A full disk ends the job with that reason. Half files are deleted when a job ends and when
the program quits (`stopAllContentJobs`); those of a crash before the next fetch, or when Settings is
opened.

## Saved edits

A demo is known by what is in it, not by its name or place (`src/core/demoid.ts`): SHA-256 over its
first 1 MiB, the first 32 hex digits. The place of the segment directory (header bytes 540 to 543, which
is the end of the file) is part of it, because demo files cut from the same start are otherwise equal.
The game leaves these bytes 0 while it records, so an unfinished recording has a key without them, and
below 1 MiB it is hashed whole and its key is `<hash>-<length>`. A recording therefore gets another key
when it passes 1 MiB and when it ends: `recordingKey(id)` is the one it had while it was recorded, and
`isStartOf(key, id)` tells whether a key is one the demo had earlier. `loaddemo.ts` takes the key before
the worker gets the bytes (`StudioApp.demoId`).

The files (`server/edits.ts`): `<data>/edits/<key>.json`, and the earlier versions in
`<data>/edits/older/<key>/<date and time>.json`. A replaced version is kept before the first change of a
run, then at most every ten minutes, when the page asks for it, and when the file is not the one the page
saw last. The newest 20 stay. One with nothing in it is not kept by itself. Edits made with versions before
3.2 have no date and are never pushed out; the list says before which time each was made. A damaged file is
put aside as `<key>.damaged.json` and the newest earlier version with a date takes its place. Work on one
demo's files is done one after the other.

Before much of the work goes, in one step or piece by piece, the state it was in is kept, whatever the ten
minutes say. For each demo the server remembers, in memory only, the states with the most in them (pieces in
the movie; clips that were added, trimmed or edited; effects, keys, speed points, transitions and markers;
clips that were thrown away) and the last one before things were only taken away: a finished movie often had
a clip more at first. They are kept before a state with less than half of one kind and at least 2 pieces,
2 clips, 8 things inside or 5 thrown away fewer, or with nothing left at all. What is only the rest of a
version that was kept is not kept again, apart from one state that stood for a minute, so an emptying makes
one version or two. These files end with `-full` and have places of their own: the newest three, and of the
others the seven with the most in them. When there is no room for the copy, the emptier state is not
written either.

The record (`src/highlights/record.ts`, version 7) holds the clips thrown away, trimmed and added, the
movie, the waiting pieces, the whole found clips that have an edit (so an edit never loses its clip), what
is known of the demo, when and by which version it was saved, and what versions before 3.2 had of the demo
(`before`, see below). `readProject` and `writeProject` are pure functions; loading, saving and undo all go
through them. A clip id in a record stands for, in this order:
the found clip with that id, a found clip of the same player with all its kills, the copy in the record, a
clip made from the times of the edits. What still has no place, for example in a shorter copy of the demo,
is written back unchanged. A damaged effect or key costs only itself.
The range a clip is found with can change between versions, as in 3.3. A record of 3.2 holds the range from then
with its copy of the clip; for older ones the search gives each clip the range they found it with (`foundAs`). An
old edit keeps its seconds that way, "Reset trim" gives it the new ones, and `workText` takes one for the other.

Loading (`src/highlights/store.ts`): what this run could not write yet, the demo's file or its newest
earlier version, the file from while it was being recorded, the browser storage of 3.1 and older. The
answer is one of found, none, newer, broken and failed. "Could not read" is never taken for "nothing
there": the clips stay locked and "Try again" shows. A record of a newer version is shown and never
written over.

Saving: 400 ms after a change, one write per demo at a time, the newest state first. It counts as saved
only when the server has answered. A write that fails is tried again after 1, 2, 5, 10 and then every 30
seconds, also when another demo is open by then, and `src/highlights/notice.ts` says so and why in a line
on every screen. The program closes only after the last save (see the next chapter); in a plain browser
the last state is sent when the page goes away.

Taking a clip off the movie. A clip that leaves in one go (its tick, thrown away) comes back with all its
pieces and effects, at the end of the movie: a piece that was cut out while others stayed is marked with
`after` and stays out. A clip whose last piece was taken off by itself comes back whole. "Reset clip" makes
it raw again.

Browser storage of older versions (`src/highlights/oldstorage.ts`: "kzds-projects" up to 3.1, with a copy
per version that changed the format, and "kzds-highlights" of 1.x) is only read, so an older version still
finds its own edits. 3.1 kept edits under the path or the bare file name, so one demo can have several
sets: the one under the path it is opened from is used, else the one with the most work, and the others
become earlier versions. `convert.ts` brings records of versions 2 and 3 (zoom and speed effects, still
free cameras) up to date.

Whose record it is (`closeness`) is told by the file name, the length and the kills it names. Demo files that
were cut out of other demos are often exactly as long as each other, with the kill at the same moment: the
clip of the edits file next to each tells them apart.

Somebody may go back to 3.1, or use it next to this version, and work on there. So this storage is asked
whenever a demo is opened, also when it has a file (`EditsStore.lookBack`, `weigh`):

- `before` in the record says what was there the last time. `seen`: for each old record of the demo, by its
  place, the checksums of its work, of its work as 3.1 writes it by itself, and of the record. `taken`: the
  checksum of the work here as it was taken over. `listed`: a mark for every old record of any demo that was
  looked at. Undo and going to an earlier version leave this field alone.
- What counts is the work (`workText` in `record.ts`). Ids, dates, digits behind the thousandth and a record
  that 3.1 only wrote anew say nothing.
- Newer work is shown when the work here is still what was taken over, or what that very record said the last
  time; the state it replaces becomes an earlier version. Else the edits here stay, the others become an
  earlier version, and the Clips panel says so.
- A movie that was emptied in 3.1 is not followed, because 3.1 deletes its record then.
- A demo with a file waits 2 seconds for this storage at most, and 0.3 after it took longer once. When it
  fails or does not answer, the edits of the file are shown and it is asked again the next time.
- Read are every record under a file name the demo has or had, then for at most 200 ms the ones that were not
  there the last time, and in what is left of 60 ms the others in turns, because the game records over the
  same file name again and again. Opening a demo takes about 45 ms without old records and about 130 next to
  600 of them on the development PC.

An edits file next to a demo (`<name>.studio.json`, written with every exported demo file:
`src/highlights/demoexport.ts`) is offered when there are edits already. A clip out of it stands for the
found clip of the same moment, which is then not listed a second time.

## Closing, the log and problem reports

Closing (`electron/closing.ts`): while something is being made the person is asked first; then the page
saves (`window.kzds.onBeforeClose`); a save that fails is said, with "Keep the program open" and "Close
anyway", and so is a page that has not answered after 3 seconds, with "Wait" and "Close anyway"; then the
window goes, and only then the work is stopped (exports, shares, downloads,
fetches of server files, writes that have begun; 10 seconds at most). The window goes first because a page
that is still there would take the end of its export for a failure. When Windows shuts down the page is
told to save and nothing is held up. Messages that come up on the way out are held back and shown only when
the program stays open after all. When the work ends while the person is being asked about it, the question goes away by itself
and the program stays open. A clip that got onto the site in the moment of "Quit" is taken back, because the question says that it
is not shared then.

Work under way (`setBusy` in `src/app/desktop.ts`, `electron/busy.ts`): Windows stays awake, the taskbar
button shows the progress and flashes at the end, and closing asks.

A window always comes. When the page of the program is ready, or after 15 seconds without that, the start
screen ends by itself and the program's window is shown as it is. A start screen that does not end is taken
away 8 seconds later, unless a question or a download is really on it. One that has not come up at all is
given up at once when the 15 seconds are over or the program is started a second time. A page that cannot be
loaded, or has crashed, is said and can be loaded again.

The log (`electron/log.ts`): `<data>/logs/studio.log` and, before it, `studio.old.log`, at most 1 MB each.
What the program writes to the console is in it, and the warnings and errors of its page. Warnings and
errors that repeat, and more than 200 entries in 10 seconds, are only counted, and an entry is cut after
4000 characters. The Windows user name is taken out of every path before a line is written.
`<data>/updates.log` has the updater library's own messages in full. "Report a problem..." in Settings shows
facts about the program and the PC, the open demo's map and the last lines of the log, to be read and
copied; nothing is sent.

Small files that must not get lost go through `server/files.ts`: written under another name and renamed
(`renameWithRetry` waits for a virus scanner that holds the file), read with one of four answers (found,
none, damaged, failed), a damaged one put aside as `<name>.damaged.json`. `plainFileError` turns a file
error into a sentence. A list with one entry per thing (the downloaded demos, the fetched files) is an
`EntryFile`: it is changed entry by entry, and while it cannot be read or written the changes wait, count
already, and are written later.

`settings.json` holds only what the person chose, and fields the program does not know stay in it. What is
chosen and what is in use are kept apart: a game folder on a drive that is not connected stays the chosen
one while another one is used, and Settings says so. Saving reads the file again first, checks only what was
changed and writes only that. A file that another program has open is waited for 3 seconds. After that the
program goes on with its own folders, fetches nothing from servers, says so and looks again; it never writes
over a file it could not read. A damaged one is said until the settings are saved again, and fetching from
servers stays off until the person ticks its box.

## Updates and releases

The installed program checks GitHub Releases at the start and every four hours (electron-updater). The
portable copy checks too and only offers the download page. Nothing is downloaded before the person says
so, on the start screen or in Settings, and a download can be left ("OPEN THE PROGRAM, FINISH LATER").

`latest.yml` names the installer with its size and SHA-512. `latest.yml.sig` is its signature: one line,
base64 of the 64 bytes of an Ed25519 signature over the exact bytes of `latest.yml`. The public keys are in
`electron/updatekeys.ts`. `updatecheck.ts` fetches both files itself, checks the signature and compares
every value the updater is going to use; the downloaded installer is hashed once more right before it is
started. A version without a valid signature is not offered, and Settings says so. With an empty list of
keys nothing is checked. A copy only knows the keys it was built with, so a new key has to come in a
release that is signed with an old one. The library's number for a copy (`x-user-staging-id`, for handing
out versions step by step) goes out empty.

Installing: save, hide the window, check the file; when it is good, close the window, stop the work, write
`<data>/installing.json`, start the installer. When the next start is still the old version, it says once
that the update was not installed. How a release is made is in [RELEASING.md](RELEASING.md).

The installer is electron-builder's, with a few steps of its own in `electron/build/installer.nsh`, because the
program file got a new name after version 3.1. Without them the old icons and a taskbar pin would be deleted
and a person's own shortcuts would lead nowhere. A copy that had the old file name once keeps it as a second
name of the program (a hard link). Its registry says that there are no icons to keep, so that the setup of 3.1
makes new ones when somebody goes back with it; the installers from 3.2 on know that they can keep them.

## Module interfaces (see src/contract/modules.ts for the exact types)

Comments in the code call the modules by these letters ("module B" is the map).

- **A (demo)**: `parseDemo(bytes, opts) -> TimelineData`, `createTimeline(data) -> DemoTimeline`,
  `timelineTransferables(data)`, `parseDemoInWorker(bytes, opts) -> Promise<DemoTimeline>`
  (`src/demo/client.ts` + `src/demo/worker.ts`), `killsByRound(tl, slot)`,
  `coverageOf(tl, slot, start, end)` (`src/demo/analysis.ts`).
- **B (map)**: `loadMap(fs, mapName, onProgress?, opts?) -> Promise<MapModel>` (`src/render/map/index.ts`;
  `opts.lightStyles`: the light styles of the demo); `parseSprite` (`src/formats/spr.ts`), `parseHudTxt`
  (`src/formats/hudtxt.ts`), `decodeTga` (`src/formats/tga.ts`), plus `bsp.ts`, `wad.ts`.
- **C (viewer)**: `class Viewer implements ViewerApi` (`src/render/viewer.ts`), constructor
  `(canvas: HTMLCanvasElement, fs: GameFS)`; `src/formats/mdl.ts`.
- **D (app, UI, server)**: `src/main.ts` boots the app; `src/app/` holds the `AppContext`
  implementation and `src/app/api.ts` (`ServerApiClient`); `src/ui/vgui.css` + widgets; `server/`.
- **E (HUD, audio)**: `loadHud(fs) -> Promise<CsHud>` (`src/hud/index.ts`); `class GameAudio
  implements GameAudioApi` (`src/audio/gameaudio.ts`), constructor
  `(fs: GameFS, tl: DemoTimeline, map?: MapModel | null)`.
- **F (clips, edit, export)**: `mountHighlights(hosts, app) -> Project` (`src/highlights/index.ts`)
  fills the panel hosts of the three screens; `detectHighlights(tl, map?) -> Highlight[]`
  (`src/highlights/detect.ts`); render jobs from movie items in `src/highlights/edit.ts`
  (`jobForItems`, `jobForClip`); `planJob(job, world?) -> JobPlan` (`src/clips/plan.ts`),
  `createJobSource(job, app, options?) -> JobSource` (`src/clips/compositor.ts`),
  `exportJob(job, app, onProgress, signal?, extras?) -> Promise<ExportResult>` (`src/clips/exporter.ts`).

## Server API (`server/api.ts`, `server/export.ts`, `server/sources/routes.ts`)

| Method | Path | Body / query | Result |
|---|---|---|---|
| GET | `/api/file?path=maps/de_dust2.bsp` | | game file bytes (the game folders, then the fetched server files) or 404; with `&optional=1` a missing file gives 204 with no body (`GameFS.readTextIfExists`, for the player's `.cfg` files) |
| GET | `/api/demos` | | `DemoEntry[]` newest first (cstrike, download folder, demo folders, video folder, earlier downloads) |
| GET | `/api/demo?path=<full path or name>` | | demo bytes, only for demos in `/api/demos` and those that were opened from Explorer |
| GET | `/api/demo/entry?path=<full path or name>` | | the `DemoEntry` of such a demo; 204 when it is not there |
| GET | `/api/demo/sidecar?path=<full path or name>` | | the `.studio.json` next to such a demo; 204 when there is none, 422 when it is no JSON or larger than 4 MB |
| GET | `/api/config` | | `StudioConfig` plus `gameFound`, `missingDemoDirs` (folders that are not there right now), `missingGameDir` (the chosen game folder while the game is not in it), `firstStart` (there are no settings and no edits yet), `unread` (another program has the file open, these are not the person's settings) and, when the settings file was damaged, a `note` until the settings are saved |
| PUT | `/api/config` | JSON `Partial<StudioConfig>` | saved `StudioConfig` plus the same; only values that differ are checked; 400 with a message for the Settings dialog, 503 while another program has the file open |
| GET | `/api/edits?key=` | | the saved edits of a demo: found (`record`, `older`: how many earlier versions, `instead`: an earlier one stands in) or none |
| PUT | `/api/edits?key=[&keep=1][&keepnext=1][&base=]` | JSON record | `{ older }`; `keep` keeps the replaced version, `keepnext` the next one, `base` is the version the page saw last; 409 when the file is of a newer version |
| GET | `/api/edits/older?key=[&name=]` | | the list of earlier versions (`name`, `date`, how much is in each, and for one without a date when it was `found`), or one of them |
| POST | `/api/edits/older?key=` | JSON record | adds an earlier version |
| GET | `/api/edits/keys` | | the keys of short recordings that have not ended (below 1 MiB) |
| POST | `/api/game` | JSON `{ dir?, quick? }` | Looks for the game once more, in or near `dir` (which is saved) or everywhere, with `quick` only where it usually is; answers like `/api/config`, 400 with a sentence for the person |
| POST | `/api/hello?id=` / `/api/bye?id=` | | 204; the page is open / closed (`server/main.ts` quits 10 s after the last one) |
| POST | `/api/export/room` | JSON `{}` | `{ folder, disk, free }`; makes the video folder when it is not there and says how many bytes its disk has free, null when Windows gives no answer |
| POST | `/api/export/file/begin` | JSON `ExportFileBegin` | `{ id, file }`; creates `<file>.part` in the video folder |
| POST | `/api/export/file/append?id=&at=` | bytes | 204; `at` must equal the bytes written so far |
| POST | `/api/export/file/write?id=&at=` | bytes | 204; rewrites bytes already written (MP4 header fields) |
| POST | `/api/export/file/alive?id=` | | 204; a slow export is still there |
| POST | `/api/export/file/finish?id=` | | `{ file, bytes, note? }`; gives the file its name ("What an export gets through"); `note` when only that did not work |
| POST | `/api/export/file/cancel?id=[&left=1]` | | 204; `.part` deleted. `left=1` is the beacon of a page that goes away: a video whose last byte is written gets its name then |
| POST | `/api/export/begin` | JSON `ExportBegin` | ffmpeg fallback: `{ id }`, starts ffmpeg reading image frames from a pipe |
| POST | `/api/export/frame?id=&n=` | JPEG or PNG bytes | 204; frames may arrive out of order, server writes them in order |
| POST | `/api/export/audio?id=` | WAV bytes | 204 |
| POST | `/api/export/end?id=` | | `{ file, note? }` MP4 in `StudioConfig.outputDir` (H.264 yuv420p with the `crf` of `begin`, 18 without one; AAC 192k) |
| POST | `/api/export/cancel?id=` | | 204, temp files removed |
| POST | `/api/export/save?name=&ext=.dem` or `.zip` | bytes | `{ file }`; a demo file, or several in a zip, in the video folder |
| POST | `/api/export/sidecar?for=<.dem in the video folder>` | JSON | `{ file }`; writes the `.studio.json` next to it |
| GET | `/api/export/ffmpeg` | | `{ available }`: whether the server can start ffmpeg (asked once per server run) |
| POST | `/api/reveal?path=` | | opens Explorer with the file selected (`&dry=1` returns the command) |
| GET | `/api/share` | | `ShareState`: whether there is a clip site (`open`), its `host`, and the `name` of who is signed in there. Without a site every route below is 404 |
| POST | `/api/share/check` | JSON `{ bytes }`, about what the clip will take | `{ name }`: the site was asked who is signed in, null for nobody; 429 with a sentence when it takes no more clips today or has no room (one that is on its way can still be finished), 502 when it cannot be reached |
| POST | `/api/share/signin` | JSON `{}` | `{ id, url }`; waits for the answer of the browser that opens `url`. 502 when the program itself cannot reach the site |
| GET | `/api/share/signin?id=` | | `{ state, error? }`: `waiting`, `done`, `cancelled`, `late` or `failed`; `POST /api/share/signin/stop?id=` ends the waiting |
| POST | `/api/share/signout` | JSON `{}` | 204; the token is gone here, and after that the site is told of it |
| POST | `/api/share/begin` | JSON `{}` | `{ id }` of a new share |
| POST | `/api/share/file/begin?share=&name=video`, `small` or `preview` | JSON `{}` | `{ id, file }`; then `append`, `write`, `finish` and `cancel` as for an export, and `/api/share/room` |
| POST | `/api/share/picture?id=&name=picture` or `thumb` | JPEG bytes | 204 |
| POST | `/api/share/send?id=` | JSON `ShareFacts` | `ShareStatus`; begins to send it to the site, or goes on with that |
| GET | `/api/share/status?id=` | | `ShareStatus`: `making`, `sending` with `sent` of `total` bytes, `done` with the `url`, `signed out`, or `failed` with a sentence |
| POST | `/api/share/alive?id=` | | 204; the page is still there |
| POST | `/api/share/cancel?id=` / `/api/share/close?id=` | | 204; gives it up, here and on the site / the person has seen the end of it |
| POST | `/api/content/check` | JSON `{ files: string[] }` (game paths) | `{ missing: string[], fetchAllowed }`: the paths no search folder has |
| POST | `/api/content/fetch` | JSON `{ address, files: [{ path, name }], keep?, again? }` | `ContentJob`; fetches the missing files from the demo's download address (422 with a sentence when the address is refused, 409 when the setting is off); `keep`: every file the demo uses, none of them is deleted to make room; `again` waits longer for an address that was silent |
| GET | `/api/content/job?id=` | | `ContentJob`: `state`, `done` of `total`, `fetched`, `failed` with a short reason each |
| POST | `/api/content/cancel?id=` | | 204; stops the job |
| POST | `/api/content/damaged` | JSON `{ files: string[] }` (game paths) | `{ gone }`: the fetched ones among them, which are deleted; files of a game folder stay |
| GET / DELETE | `/api/content/cache` | | `{ files, bytes }` of the folder of fetched files; DELETE empties it (409 while a job runs) |
| GET | `/api/sites` | | `DemoSite[]` in the order of the tabs |
| GET | `/api/sites/demos?site=[&refresh=1][&more=1]` | | `SiteList`: the demos as far as the list was read (`localFile` when downloaded), whether there is `more`, and `maybe`, a link that may lead to the next page (only the person can tell); the list stays for 60 s unless `refresh`, `more` reads its next page |
| POST | `/api/sites/trust?site=` | JSON `{}` | `SiteList` with the page that `maybe` leads to: the person has said that it is the next one |
| POST | `/api/sites/look?address=` | JSON `{}` | `{ site }` with demos at that address, not added yet, `{ demo }` when it is the address of a demo, or `{ pages }` to pick from when the demos are on another page |
| POST | `/api/sites/leave` | JSON `{}` | `{}`; nobody waits for `look` any more, and the site is asked no further |
| POST | `/api/sites/add?site=` / `/api/sites/remove?site=` | JSON `{}` | `DemoSite[]` afterwards; only a site that `look` has found, or a built-in one that was removed, can be added |
| POST | `/api/sites/download?site=&demo=[&job=&choice=]` | JSON `{}` | `SiteJob`; downloads and unpacks a demo that the site lists. `job` and `choice`: the answer to the question of an earlier job, by the number of the choice, so that nothing but what that page had can be fetched |
| GET | `/api/sites/job?id=` | | `SiteJob` (`downloading`, `unpacking`, `done` with `file`, `asks` with `choices`: the downloads on the page about the demo, when it is not certain that one of them is it, `error` with a plain sentence) |
| POST | `/api/sites/cancel?id=` | JSON `{}` | `SiteJob` once the download has stopped and its `.part` files are deleted (`error` "Stopped."); a finished job stays as it is; 404 for an unknown job |

Request rules: only the app's own pages may call the API. Requests with `Origin: null`, an Origin
other than the server's own address (or the installed program's page address), or
`Sec-Fetch-Site` other than `same-origin` / `none` get 403; requests from programs without those
headers (tests, tools) are allowed. `PUT /api/config`, `PUT /api/edits`, `POST /api/edits/older`, the two export
`begin` routes, `/api/export/room`, `/api/export/sidecar`, the `POST` routes of `/api/sites` and those of `/api/share` with JSON take
`Content-Type: application/json` only (415 otherwise). Network paths (`\\server\share`) are refused in
settings and in `/api/reveal`.

Downloads from web sites: what a file is, is read from its first bytes, never from its name. A zip is
streamed to `<download folder>\<name>.<pid>-<n>.part`, its `.dem` entries are inflated as a stream and
checked against the size and CRC in the zip, then the zip is deleted; a `.dem` is taken as it is and a `.gz`
unpacked, and what does not begin like a demo in the end is not kept. When a link leads to a page instead, the
program goes on to the demo with that name on it. To another one it goes on only when nothing there leaves a
doubt, else it asks (`onedemo.ts`, below). When the link was one to a file it does neither: a dead link often
leads to the front page of a site or to "deleted", with the newest demo below. (A page without any download can
have the address of one demo in a script. That one is taken, unless its name, map or time speaks against it.) A
demo keeps the name it came with; when another demo has that name already, it becomes "name (2).dem", and when it
is the same demo, the one that is there is used. Any failure or a stop deletes the partial files, and so does
quitting (the installed program's `will-quit` and update restart, `server/main.ts` when the window is gone or on
Ctrl+C: `stopAllDownloads()`). Each running download names its `.part` files in
`<data>/kz-parts/<pid>-<job>.json`; the next start (`cleanStaleDownloads()`) deletes the files of markers whose
program is no longer running. Two downloads of the same demo share one job.
`SitesApi.fetchDemo(site, demo, onProgress, signal)` calls `/api/sites/cancel` when `signal` aborts.
`<data>/killzone-downloads.json` maps `nyc/<match>` or `<site>/<link>` to the `.dem` path (the name is from
when there was one site; older versions read the file too). Beside each stands what the list said about the demo
("... as listed"): when a site puts another demo behind the same link, that one is downloaded. ("... +1" is the
second demo of a zip.)

### Web sites with demos (`server/sources/`)

`sites.ts` has the built-in sites. `<data>/demo-sites.json` has the ones the person added, by host and path,
and notes the built-in ones that they removed. A site is only asked when the person does something.

- `killzone.ts` reads the table of matches of kill-zone.net, with score and server. It is tried first on
  every page, so another site with the same stats pages gets the same list.
- `page.ts` finds the demos on any other page. Links that name a demo file come first: `.dem`, `.dem.zip` and the
  like in the path, the query, the `download` attribute, or in the text or title of the link (forums); a zip whose
  name, folder or text speaks of a demo. Two links with the same file name are two demos when they lead to two
  folders or ask one script for two things (`server=public`, `server=mix`), else one (`a=get`, `a=view`).
  Links that name no file count when they speak of a demo, are a download on a page about demos, or are the download
  of a match ("/pugs/99910/download", "Download" on a page of clanwars). In a list of all files a match with a size
  counts: "Rapid vs Nexus (de_nuke)", 45 MB. What stands over the column of a table counts
  like the text of its links, and a heading counts for what stands below it, up to the next one of its size: below
  "Demos" on a page of downloads, not below "Maps". (The title and the address of a page count for all of it.)
  Of each row the best link is taken, first by what it is known to do, then by what it says. The "Download" in
  "/configs/17/" and a link that several matches share (their map) lose against any other, "Download AC files" and
  "Download (Mega)" only against one that says "Demo" or "Download" and nothing else.
  A row needs a map; a date is enough only when the page calls itself one of demos or the link speaks of one, because
  news and forum topics have dates too. But what holds for most rows of a list holds for all links of the same form in
  it: a row with "Today" or "dust2" is no gap in the list. And three rows or more that plainly hand out demos need
  neither: "Download" on a page about demos, or the names of two teams that lead to "/demos/17". ("2" below a list is
  its second page, and "HLTV #1", "HLTV 2026" and "HLTV Season 9" are lists.)
  Two links to one demo are one row in the list, such as the title of a box and the "Download" below it. They have the
  same numbers in addresses of two forms, and nothing that they say differs, also not the map ("Inferno" and "Nuke" of
  one match are two demos). A page that only leads to lists ("HLTV demos", "Demos 2025", "24 demos", a cup or a team in
  each row) has no demos itself.
  A page without any of these is searched for whole addresses of demos in its scripts. A list that a script draws later
  in the web browser cannot be read; the message for a page about demos without one says so.
- `links.ts` decides what a link does. In the panel of an HLTV one can delete a recording or stop a server, and no list
  of such words in all languages is ever complete. So the program opens a link by itself only in two places, and only
  when the link leaves no doubt: the next page of a list, and the file on the page about a demo (both below). For
  everything else a person clicks a demo, or picks a page in "Add a site".
  The words decide what is listed. A link with a word that is known for a command is not. ("Delete" is one beside any
  other word; "stop", "kill" or "drop" only alone or beside a known word, because servers and teams are called
  "Non-Stop", "Kill-Zone" and "Drop Zone".) An unknown word where a command can stand (`/demo/17/xyz`, `/demo/xyz/17`,
  `?a=xyz&id=17`, `?xyz=17`) makes a link doubtful, unless the words in that place differ from row to row: then they are
  names, of teams or servers for example. A doubtful link loses against any other one of its row, and doubtful rows are
  listed when the page has hardly any others.
- `words.ts` knows what the words of a link are about, in the languages of such sites: a demo, a download, something
  that only shows, something that is done. One that is not known can be made of others ("demolist").
- `parts.ts` has what `page.ts`, `onedemo.ts` and `certain.ts` share: the names of files, the teams in a text, and
  what stands around a link.
- `facts.ts` reads map, date and size, first from the name of the file (the game's own
  `HLTV-<yymmddhhmm>-<map>`), then from what stands closest to the link: its line, its card, its row. What a row
  with several demos says counts only when it is one and the same for all. A value that is not certain is left
  out, such as a date that can be read in two ways when no other date on the page tells which one is meant.
- The next page is the link that says so. `rel="next"`, "Next page" and "Older posts" are taken at their word, unless
  the address is known for a command. "Next" alone can be the next map, and "2" the second server or, in "Start HLTV:
  1 (running) 2 3", a command. So the address has to say it too: it is called a page (`?page=2`, `/page/2`, `?page2`),
  it goes on by as many demos as the page has, or by 25 for "2" and 50 for "3", and it asks for nothing else that nobody
  knows. Whatever a link says, `/page/2/` behind the address of the list and `?paged=2` are its second page. `?page=2` is
  not: in a menu whose pages have numbers it can be "Stop HLTV". And what stands in the row of a demo is about that demo.
  For a "2" that may be the next page, only that its address does not tell (`?nr=2`), and for a word that nobody knows
  or an arrow other than the usual ones (`>`, `>>` and the like) with `?page=2` or `/demos/2`, "Read more" asks the
  person. When that page goes on with the list, the name of the question is kept with the site (`paging` in
  `demo-sites.json`, "/" for a number behind the address): it counts for the script of the list, and only for a link
  that asks for nothing else. A page without a new demo was not the next one: no other such link is opened, and nothing
  is kept.
  A list ends when it leads back, or after three pages in a row without a new demo. The window reads ten pages by
  itself and then has "Read more". A list that is read again after a while is looked at from the top: when the first
  page goes over into what is known, the rest is taken as it was, and only the last page is read once more (a thread has
  its new demos there). Refresh begins anew; until it has come to the end again, what was listed before can still be
  downloaded.
- For a new site only the address that was typed is asked, with what a web browser shows inside that page (frames, a
  refresh to another address). When it has no demos, the window lists the pages it links to, those that speak of demos
  first and without the ones that are known to do something, and the person picks one. A link to another site is among
  them when it speaks of demos, since the HLTV of a clan is often at the host of its server. The same goes for a page
  with one or two links that may be demos, and for a front page with a few, which are often only the latest ones: these
  two can also be added as they are. An address that was picked from such a list may not lead into the person's network,
  unless the site is there itself.
- A demo is known by its link, without what changes at every visit: the number of a session, and a signature together
  with the moment until which it is good. A hash without such a moment says which file it is.
- A link that leads to a page about the demo is good for one more step (`onedemo.ts`). Many sites show other demos on
  such a page, above all where the one that was picked is gone, and nobody would notice that another one opened. So
  the program goes on by itself only when that leaves no doubt. Else the window shows the downloads of the page, the
  likeliest first, and the person picks one ("Which download is it?", `src/ui/whichdemo.ts`). Such a page can also have
  "Report" or "Delete HLTV-2612272105-de_nuke.dem": what may do something is neither opened nor offered.
  - What leaves no doubt (`certain.ts`): the file has the name that the list has. Or the match stands above the link, both
    teams by the names of the list, each on its side of the "vs", dash or score, and nothing in between or beside it names
    anybody else: no other pair, whatever sign or box it has, no other number, round or player ("Pug 168", "Semifinal 1",
    "raz0r ace" for "kix ace"), no word in the row of the link that nobody knows, no other map, day, score or time, no line
    such as "Latest demos", "Previous match", "Anticheat" or "Demo: expired". Of map, day, time and score the nearest above
    the link counts, so the second map of a match is not taken for the first. Or the name of the file has both teams. Or
    the address has the number of the match, or the file its moment, and the title above the link is not the one of another
    match: two matches of a league begin at the same time. Two links that pass ("HLTV" and "POV") are a question, and two
    mirrors are one file.
  - Every rule there is a veto, because no program knows all the ways in which a site can name another match. One veto
    too many costs a click, one too few opens the wrong demo. So a new rule belongs there only when it takes something
    away.
  - How likely the others are goes by what stands with them (`levels`), also by names that are only alike ("nxs" for
    "Nexus", "navi_vs_mouz" for "Natus Vincere vs mousesports"). That puts the choices in order and marks the first.
    Each is called by its own row or box, so that the person can tell them apart.
  - The number of the match counts only in an address that can mean nothing else (`/match/170/download`,
    `/demo.php?id=170`): many sites count matches and files apart. A day in an address is no number (`/2026/12/27/` is in
    everything that a blog got that day).
  - A file that was found and does not have the name of the listed one must have been recorded on the map that the
    list says. One that the person picked is taken as it is. It is noted as that download and not as the demo of the
    row, so the row asks again: a match can have a demo for each map, and a pick can be wrong.
- A page is somebody else's. The reader takes time in proportion to its length and stops at 4 MB and 20,000 demos;
  `test/site-pages.test.ts` has pages made to hang it. Only links that a list has, that the page about a demo
  offered, or that the person typed as the address of a demo can be downloaded.
- `address.ts` is shared with "A server's own files": only http and https, and no address of this PC or the
  local network, also not after a redirect or by a name that resolves to one. The addresses of this PC and its
  own IPv6 network count as local, although they are on the internet. A site that is itself in the person's network
  when they add it may be asked, but nothing else there, and its name must go on leading there.
- `KZDS_KZ_OFFLINE=1` (set by the installed program's test runs) keeps the server off all of them: lists are
  empty and downloads fail.


ffmpeg is optional (fallback only); with it installed, `ffprobe` is handy to check exported files.

## The CS 1.6 look

Colours from the game's own `valve/resource/TrackerScheme.res`:

| name | rgb | use |
|---|---|---|
| ControlBG | 76 88 68 | panels, buttons, frames |
| ControlDarkBG | 90 106 80 | scrollbar tracks |
| WindowBG / ListBG | 62 70 55 | text entries, lists |
| SelectionBG | 149 136 49 | selected row / armed menu item |
| BaseText / ControlText | 216 222 211 | normal text |
| BrightBaseText | 255 255 255 | armed / selected text |
| DimBaseText / LabelDimText | 198 206 190 | secondary text (160 170 149 in the scheme, too faint on the panels) |
| BrightControlText | 196 181 80 | check marks, selected control text |
| DisabledText1 / 2 | 117 128 111 / 40 46 34 | disabled (2 = 1px inset shadow) |
| BorderBright | 136 145 128 | lit edge (top/left of raised) |
| BorderDark | 40 46 34 | unlit edge (bottom/right of raised) |
| SliderTrackColor / SliderTickColor | 31 31 31 / 127 140 127 | sliders |

Font: Tahoma (Verdana fallback), 12-13px, small notes 11px, badges 9-10px, no rounded corners, no
shadows, no gradients except what the game has, 1px bevels (raised = bright top/left + dark
bottom/right; sunken = reverse).
Read `valve/resource/TrackerScheme.res`, `cstrike/resource/ClientScheme.res` and the `.res`
layouts (e.g. `DemoPlayerDialog.res`) through `/api/file?path=resource/...` for fonts and sizes.

CSS classes (defined in `src/ui/vgui.css`; the UI code builds DOM with them):
`vg-frame` (+ `vg-frame-title`, `vg-frame-body`), `vg-panel`, `vg-inset` (sunken WindowBG box),
`vg-button` (+ `is-default`, `is-active`, `:disabled`), `vg-check` (label around a checkbox),
`vg-input`, `vg-select`, `vg-slider` (input type=range), `vg-list` (+ `vg-list-header`,
`vg-list-row`, `is-selected`), `vg-tabs` (+ `vg-tab`, `is-active`, `vg-tabpanel`),
`vg-progress` (+ `vg-progress-bar` with inline width), `vg-label`, `vg-label-dim`, `vg-divider`,
`vg-scroll`, `vg-field` (label + control row), `vg-group` (titled group box, `vg-group-title`),
`team-t`, `team-ct`, `vg-badge` (small sunken tag for "3K"/"ACE").

Main window layout. The top bar is the same on every screen; the rest depends on the screen.

```
+--------------------------------------------------------------------------------------+
| Open Demo... [Clips][Edit][Export]  <demo file> · de_inferno · server      Settings  |
+--------------------+------------------------------------------+----------------------+
| Players            |                                          | Clips                |
|  All players       |          3D view + CS 1.6 HUD            |  [thumb] [thumb]     |
|  CT list (blue)    |        (16:9 or 4:3 letterboxed)         |  [thumb] [thumb]     |
|  T list (red)      |                                          |  picked clip: keep,  |
| Rounds list        +------------------------------------------+  throw away, export  |
|                    | rough cut timeline: clip, trim handles   |  Movie: Edit movie   |
+--------------------+------------------------------------------+----------------------+
| |<< Round < Kill |> Play Kill > Round >>|  speed  12:34 / 36:10 round  boxes  camera |
| [1][2][3]...[30]  round strip: winner tint, watched player's kill marks, 3K/4K/ACE   |
| ===========|================================= scrubber with kill ticks               |
+--------------------------------------------------------------------------------------+
                                     Clips

+---------------------------------------------------------------+----------------------+
|                                                               | Edit                 |
|                  3D view playing the movie                    |  Movie: clip order,  |
|                                                               |  transitions         |
+---------------------------------------------------------------+  picked clip:        |
| movie timeline: ruler, clips, effect lanes, marks, playhead   |  effects, settings   |
+---------------------------------------------------------------+----------------------+
                                     Edit

Export: the view playing what is exported, the Export panel on the right, play bar and scrubber below.
Boxes of the play bar: X-ray, HUD, Radar, Scoreboard, Whiteout, Weapon. Camera: First person, Chase, Free.
```

With no demo open the view shows the start screen in large, the tape at a stop: `emptyView` in
`src/ui/viewarea.ts`, its picture is `assets/view-splash.jpg`. The style sheet names it, so the build gives it a
name that changes with it, because the program lets the page keep such files for a year.

"Back to the demo" in the top bar (`StudioApp.backToDemo`) shows whenever the view is not the demo
itself (the Edit and Export screens, a clip playing on the Clips screen) and returns to the demo
on the Clips screen at the time it was left. A click on a round, a kill or another player, and the keys for
them, leave a clip too, for that moment of the demo (`StudioApp.goTo`); the seek bar and the plain arrows
stay in the clip. The round strip, the Rounds list and the players follow the moment on the screen
(`StudioApp.shownTime`). While a movie is shown on Edit or Export the round and kill buttons are off.

Keys. Every screen: Space play/pause, Ctrl+Z / Ctrl+Y undo / redo. Clips: Left/Right 5 s,
Shift+Left/Right previous/next kill, PgUp/PgDn previous/next round, X x-ray, H HUD, F free camera
(WASD + mouse drag, Shift faster), C chase camera, 1-0 watch player, Tab scoreboard (held), I / O
start / end of the picked clip at the playhead (mark in / out without one), comma / period one
frame back / forward, Escape clears the marks. Edit: J / K / L play backwards / stop / forwards (again
doubles the speed), Left/Right or comma / period one frame, Shift+Left/Right previous/next mark,
Up/Down previous/next clip edge, Home/End, I / O range for new effects, Q / W trim the start / end of
the clip under the playhead to the playhead, S split, M marker, Delete or Backspace takes off what is
picked (clip, effect, key, speed point, pause, marker, camera, transition, buildup), Escape clears the picks and the
range, F fly camera on / off, C camera key at the playhead (fly camera on), V field of view key at the
playhead (fly camera off), G focus key, R speed point and P pause at the playhead, N new camera at the playhead
or on the range, 1 to 6 the camera at the playhead (first person, victim's eyes, follow, orbit, path, from above).
While the fly camera is on, W A S D Q E move it, so Q, W and S do not trim or split.

## Testing

- `npm test` runs every unit test in `test/*.test.ts` with plain Node (no game files needed), up to
  four files at a time; a file that takes longer than five minutes is stopped and named.
  `npm run typecheck` checks all TypeScript.
- `test/made-up-demo.ts` builds a demo in memory with the program's own writers: a whole match with
  names, kills, plants, a restart after the warm-up and a change of sides when asked. `node
  test/made-up-demo.ts <file.dem>` writes one, so the program can be tried without a demo of one's own.
  `test/open-demo.test.ts` opens it as a player's recording and as an HLTV demo, whole and damaged.
- `test/fake/` runs `electron/main.ts` itself in plain Node, with stand-ins for Electron and the updater
  library, the real preload scripts and the start screen's own page.
- `test/view-stand.ts` plays the main loop with a made-up screen, clock, view and mixer;
  `test/paint-stand.ts` has small canvases that really paint, and `test/small-dom.ts` a small page, on
  which `test/open-demo-window.test.ts` and `test/settings-window.test.ts` run the real windows.
- `test/edits-fixtures.ts` has days in this version and days in 3.1 on one storage, with the real project,
  store and local server: `test/edits-back-and-forth.test.ts` mixes them (its arguments are the number of
  random mixes and a seed), `test/edits-taken-away.test.ts` loses work in every way the screens have.
- `test/export-stand.ts` is a page to export in, with a graphics card and encoders that fail, hang, go away
  and come back in the way it was measured: `test/export-page.test.ts` runs the real exporter on it.
  `test/export-server.test.ts` has the server half on real files, with other programs that hold them.
- `test/fake/clipsite.ts` is a clip site that keeps to the contract and does what a test says goes wrong.
  `test/share-server.test.ts` has the server half on it, `test/share-window.test.ts` the window with the real exporter and
  the real server, `test/electron-share.test.ts` the installed program. Run as a program it is a site to try sharing with:
  `node test/fake/clipsite.ts`, and `KZDS_SITE=http://127.0.0.1:9600` for the program.
- `test/loading-demo.test.ts` opens demos with stand-ins for the parser, the map, the sound and the server.
  `test/server-files.test.ts` has made-up file servers with habits of all kinds; `test/damaged-files.test.ts`
  has files that would take for ever or all the memory.
- `npm run dev` starts Vite on http://127.0.0.1:5173 with the local API; the browser test pages
  `test/*.html` are served at http://127.0.0.1:5173/test/<page>.html. `test/ui.html`,
  `test/ui-sites.html` (Open Demo with made-up sites; nothing reaches the network), `test/ui-firstrun.html`
  (the start on a PC where the game was not found, with `?game=1` the first start with the game), `test/ui-updates.html` (what Settings shows about
  updates, and the problem report) and `test/reel.html` work with made-up data; `test/demo.html`, `test/viewer.html` and
  `test/audio.html` need Counter-Strike 1.6 and at least one demo in the demo list. The first two
  have a list to pick from; `?demo=` picks one by its whole file name in `demo.html` and by the
  start of it in `audio.html`.
- `test/docs.test.ts` reads the documents of this repository: every link, heading and picture they point to
  has to be there. `test/product-name.test.ts` looks for the program's old name.
- Some tests also check the installed game when it is there (for example
  `node test/viewer.bullets.test.ts --maps` with de_dust2), and `node test/demo-writer.test.ts`
  trims the demos it finds; they skip what is missing.
- The launch check of a build: `.\tools\smoke-windows.ps1 -Exe <program> -Version <version>` (CI runs it on
  the program folder and on the installed program). It writes a made-up demo into a folder of its own and
  starts the program with `KZDS_SMOKE=1`: hidden, with throwaway settings, no updates, no web site with demos and
  no message box. The program (`electron/smoke.ts`) waits for its windows, opens the sample match and then the
  demo from the list, waits for the first picture of each, ticks a clip, loads the page again and looks whether the tick is still there,
  prints one `KZDS_SMOKE {json}` line and quits. It does not play, edit or export anything.
  `tools/smoke-report.ps1` decides: every `console.error` and
  every warning that starts with the name of a part refuses the build, apart from game files that are not
  there. `StudioApp.problems` is what the check listens to, so a part that does not work has to note it
  there.
- Started with a demo, the launch check only looks whether that demo opens by itself and plays.
  `tools/double-click-windows.ps1 -Setup <installer>` does that with the installed program and a made-up demo, by asking Windows to open the
  file as a double-click does. It also looks at what the installer and the uninstaller tell Windows about `.dem`. It installs and removes the
  program, so it runs on a machine of GitHub only. `KZDS_SMOKE_REPORT` is a file that gets the report, too.
- `KZDS_SMOKE=hold` starts the program hidden in the same way and keeps it running for a test that drives
  the page over `--remote-debugging-port`; it prints `KZDS_SMOKE_READY <server url>?mute=1
  page=http://kzds.localhost/?mute=1`. The settings are in `KZDS_SMOKE_DIR`, or `%TEMP%\kzds-smoke-<pid>`;
  several runs may go at once. Requests from the test process go straight to the server url. What would go to the
  browser or onto the clipboard is printed instead (`KZDS_SMOKE_OPEN <address>`, `KZDS_SMOKE_COPY <text>`). No window for picking
  a folder comes up: `KZDS_SMOKE_FOLDER` is the folder that was "picked". `KZDS_GAME_DIRS` names the only folders in which
  the game is looked for (separated by `;`), to start the program as on a PC without the game.
- The upgrade test: `node tools/upgrade-test.ts --old <3.1.0 portable program> --new <program>` lets the
  published 3.1.0 make one edit of every kind, opens the same data with this version and compares
  everything, then works on in 3.1.0 and comes again, all hidden on a folder of their own. CI also installs
  the real 3.1.0 on a machine of GitHub and lets its updater install the new version.
- Tests must not start the game or play sound: audio tests render offline and inspect the numbers.
