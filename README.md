<p align="center"><img src="public/icon-192.png" width="128" height="128" alt="CS Demo Studio icon"></p>

# CS Demo Studio

Open your Counter-Strike 1.6 demos, watch them in 3D without starting the game, and cut raw clips
out of them. Editing tools are there when you want them, and never applied unless you ask.

It is a free, open-source Windows program. No account and no sign-in: demos you already have open
without any connection, using the game files of your own Counter-Strike 1.6 install. It can also get
demos for you: kill-zone.net and the10man.net have a tab of their own, and you can add any other web
site that has a list of demos.

<p align="center"><img src="docs/screenshots/splash.png" width="480" height="300" alt="Start-up splash: a camcorder screen with a blinking REC light, a tape counter, the CS Demo Studio title, a made-up loading line and a filling bar"></p>

![Clips screen: an HLTV demo of de_inferno with a round of five kills picked, its start and end on the timeline under the view, and four clips kept for the movie](docs/screenshots/clips-screen.png)

![Edit screen: four clips on the movie timeline and one of their kills once more in slow motion. On the right the cameras of the picked clip as a strip of pictures, a board with the effects on each of its five kills, and the settings of the zoom on kill 4](docs/screenshots/edit-screen.png)

## What it does

- **Plays your demos in 3D.** Your own `.dem` recordings and HLTV demos from Counter-Strike 1.6 since
  October 2008 (GoldSrc protocol 48),
  drawn on the real map from your game files: players and their animations, weapons, grenades,
  smoke, flashes, bullet holes, blood and the CS 1.6 HUD (health, money, ammo, kill feed, radar,
  scoreboard). Watch in first person, with a chase camera or with a free camera. X-ray shows
  players through walls.
- **Gets demos from web sites.** The Open Demo window lists the matches of kill-zone.net
  (https://nyc.kill-zone.net/stats/) and the demos of the10man.net (https://the10man.net/demos/). Pick
  one and it is downloaded, unpacked and opened. **Add a site...** gives any other page with links to
  demos a tab too. No account is needed.
- **Finds clips for you.** For every player it lists multi-kills (2K, 3K, 4K, ACE), won clutches and
  special kills (headshot, wallbang, noscope, through smoke, jump shot). Mark your own moments with
  mark in / mark out too.
- **Exports raw first.** A clip exports exactly as it was played: MP4 (H.264 + AAC, with game sound)
  from 1280x720 up to 3840x2160, in 16:9, 4:3 or vertical 9:16, at 30, 60, 120 or 240 fps, or as a
  trimmed `.dem` demo file you can play in the game.
- **Footage for your own editor, and a render queue.** Three quality steps up to a high bit rate,
  the HUD as edited, as kill feed and crosshair only, or off. A vertical video is not cut out of the
  middle: the scene is drawn tall. Line up several exports, also from different demos, and render
  them all in one go.
- **Three screens: Clips, Edit, Export.** On **Clips** you set where each clip starts and ends and
  keep the ones you want. **Edit** puts the kept clips on one timeline: split, trim, delete and
  reorder them (the rest closes up by itself) and pick a transition between them. Show a play from
  several cameras: the player's eyes, the enemy's eyes, a camera that follows or circles a player, or
  a path you fly yourself. The camera can fly into the player's eyes right before a kill, and a kill
  can be shown once more in slow motion from another side. Put zoom, focus, slow motion, x-ray or
  motion blur on one kill, a part of a clip or all of it, and hide the HUD. Motion blur is made as a
  camera makes it (every frame averaged from many moments of the demo), and the focus has real depth
  of field. Clips and the movie play with the game's sound, as the
  finished video will have it. **Export**
  makes the video. Edits are saved per demo, can be undone, and are only rendered when you export.
- **Keeps your work.** Edits belong to the demo itself, so you can move or rename it. While you work, an
  earlier version is kept every ten minutes, one from before you began, and one before much of your work
  goes by mistake. When something cannot be saved, the program says so and keeps trying.

## What you need

- Windows 10 or 11, 64-bit.
- Counter-Strike 1.6 installed (for example through Steam). Maps, models, sprites and sounds are
  read from your game folder; none of them ship with this program. The folder is found by itself,
  and you can set it in Settings if it isn't.
- A server's own maps, models and sounds are read from the game's downloads folder when you have
  played there. When you have not, the program fetches them from the download address in the demo
  and lists what it could not get ("Get missing server files" in Settings turns this off). A server
  that is gone costs a few seconds, and "Open without them" skips the wait.

## Install

Download the latest version from the
[Releases page](https://github.com/cs-demo-studio/cs-demo-studio/releases/latest):

- **Installer** (recommended): `CS-Demo-Studio-Setup-<version>.exe`. Installs for your
  Windows user only (no admin prompt), adds Start menu and desktop shortcuts, and checks this
  repository's Releases for a new version while its start-up splash plays. If there is one, it asks
  whether to update now or later; Settings can update any time.
- **Portable**: `CS-Demo-Studio-<version>-portable.zip`. Unzip anywhere and run
  `CS Demo Studio.exe`. When there is a new version, its button reads **Settings (update)**, and Settings
  has a button that opens the download page.

It was called Kill-Zone Demo Studio up to version 3.1. An installed copy updates itself to this one (from
version 1.0.2 on). A portable copy up to 3.1 does not look for new versions: download the new zip once. Both
go on with your settings and edits.

**Windows SmartScreen:** the program has no code signing certificate, so Windows does not know who made
it. The first time you run it Windows may show "Windows protected your PC". Click **More info**, then
**Run anyway**. If you would rather not trust a prebuilt file, [build it from source](#build-from-source).

### Check the file

GitHub shows a SHA-256, a kind of fingerprint, next to every file on the Releases page. PowerShell shows you
the one of the file you have (open it in the folder of the download):

```powershell
Get-FileHash .\CS-Demo-Studio-Setup-3.4.0.exe
```

When both are the same, you have the file that is on GitHub. From version 3.2.0 on you can also check
that it was built by GitHub from the source code in this repository. That needs GitHub's command line
tool, [gh](https://cli.github.com/), and a free GitHub account (sign in once with `gh auth login`):

```powershell
gh attestation verify .\CS-Demo-Studio-Setup-3.4.0.exe --repo cs-demo-studio/cs-demo-studio
```

Updates are checked by the program itself: from version 3.2.0 on it only takes a new version that carries
the maker's signature.

## How to use it

1. **Load a demo.** Click **Open Demo...** at the top left. It has a tab for this PC and one for each web
   site with demos:
   - **On this PC** shows the demos in your `cstrike` folder, your download folder, any extra demo
     folders you add in Settings, and your video folder. Double-click one to open it.
     **Browse...** opens a `.dem` from anywhere, and you can also drag a `.dem` file onto the window.
   - **kill-zone.net** lists the matches of the kill-zone.net pug stats site, and **the10man.net** the
     demos of its matches. Double-click one (or pick it and click **Download and open**) to download its
     demo and open it. Demos you already downloaded open straight away. **Match page** opens the page about
     the match in your browser, **Web page** the page of the site that has the demo in its list.
   - **Add a site...** gives another web site a tab. Enter the address of the page that has the links to
     the demos. If you enter another page of the site, the front page for example, the program shows you the
     pages it links to, and you pick the one with the demos. The program finds links to `.dem` files and to
     `.zip` and `.gz` files with demos in them. A long list is read ten pages at a time, and **Read more**
     goes on. It asks you when the program cannot tell whether a link leads to the next page, or which
     download is the demo when the page about a match has several. A site that wants you to sign in, lets only
     web browsers in, or draws its list with a script cannot be read: download the demo there yourself and
     drop the `.dem` on the window. The address of a single demo works too, it is downloaded and opened.
     **Remove site** takes a tab away.
2. **Clips.** The **Clips** column on the right shows a thumbnail for every clip found
   automatically. Click a player on the left to see only theirs, or "All players" for everybody's.
   Click a thumbnail to play it; drag the handles on the timeline under the view (or press **I**
   and **O**) to set where it starts and ends. Tick a clip to keep it for the movie, or throw it
   away. To add your own, go back to the demo, move to the moment, press **I** (mark in) and **O**
   (mark out), then click **Add clip**. **Export this clip...** sends one clip straight to Export.
3. **Edit (optional).** The kept clips sit on one timeline. Click a clip to pick it; drag its edges
   to trim it, drag it sideways to move it, split it at the playhead (**S**) or delete it
   (**Delete**): everything after it closes up. Kills, deaths and bomb moments are marked on the
   timeline. The panel on the right is about the clip under the playhead:
   - The strip of pictures shows its cameras. **Add camera** has ready-made ones for the picked kill:
     fly into the player's eyes before it, look at the enemy, see it through the enemy's eyes, or show
     it once more after the clip in slow motion. Drag the border between two cameras to move it. With
     **A camera that you fly yourself** you fly somewhere (W A S D and the mouse) and press **C**; go on
     in time, fly on, and press **C** again.
   - The board has a line for each effect and a square for each kill. Click a square to put the effect
     on that kill, or use **Whole clip**. For any other part, drag over it on an empty line of the
     timeline, or set **Mark in** and **Mark out**. How long an effect lasts you change by dragging the
     ends of its bar there (for slow motion: its points).
   - Below are the settings of what you clicked. **Copy ... to** puts the same on the other kills or on
     every clip, **Reset clip** makes the clip raw again, and **Hold to see raw clip** shows it without
     its effects.
   - Click the sign between two clips to change the transition.
4. **Export.** Pick the format, size and frame rate (and, for motion blur and focus, the blur
   quality) and click the export button. The screen shows how long the video will be and about how large.
   Videos go to `Videos\CS Demo Studio` (change it in Settings).
   **Add to queue** lines the export up instead, and **Render all** renders everything in the
   queue. Sizes and frame rates your PC cannot encode are greyed out.

**Back to the demo**, next to the three screen buttons, returns to watching the demo from any
screen, at the time you left it.

### Keyboard shortcuts

| Key | Action |
|---|---|
| Space | Play / pause |
| Left / Right | Back / forward 5 seconds |
| Shift + Left / Right | Previous / next kill |
| Page Up / Page Down | Previous / next round |
| 1 ... 9, 0 | Watch player 1 to 10 |
| F | Free camera (WASD and mouse drag, Shift for faster) |
| C | Chase camera |
| X | X-ray on / off |
| H | HUD on / off |
| Tab (hold) | Scoreboard |
| I / O | Start / end of the picked clip at the playhead (no clip picked: mark in / mark out) |
| , / . | One frame back / forward |
| Ctrl + Z / Ctrl + Y | Undo / redo (Ctrl + Shift + Z too) |

On the Edit screen:

| Key | Action |
|---|---|
| Space | Play / pause |
| J / K / L | Play backwards / stop / play forwards (again for 2x, 4x, 8x) |
| Left / Right, or , / . | One frame back / forward |
| Shift + Left / Right | Previous / next kill, death, bomb moment or marker |
| Up / Down | Previous / next clip edge |
| Home / End | Start / end of the movie |
| I / O | Start / end of the range for new effects and cameras |
| Q / W | Trim the start / end of the clip to the playhead |
| S | Split the clip at the playhead |
| M | Add a marker |
| R | Add a speed point at the playhead |
| F | Fly camera on / off (WASD and mouse drag, Q / E down / up, Shift for faster) |
| C | Camera keyframe at the playhead, where the fly camera is (on a keyframe: move it there) |
| V | Zoom keyframe at the playhead (fly camera off) |
| G | Focus keyframe at the playhead |
| N | New camera at the playhead, or on the marked range |
| 1 ... 5 | The camera at the playhead: first person, victim's eyes, follow, orbit, path |
| Delete or Backspace | Take off what is picked: an effect, a keyframe, a speed point, a marker, a camera, a transition, or a clip that you clicked |
| Esc | Clear the picks and the range |

While the fly camera is on, W A S D Q E move it, so Q, W and S do not trim or split until it is off.

The panel on the right works without a mouse too. Tab goes from one part to the next, the arrows go
from clip to clip, camera to camera and square to square, Enter presses, and Delete takes off what is
picked there. Ctrl with an arrow moves a clip, or the start of a camera (with Shift too in bigger steps).

### Where files go

- Settings and edits: `%APPDATA%\CS Demo Studio` (edits are one file per demo in its `edits` folder,
  with the earlier versions next to them). Files fetched from servers are in its `server-files` folder,
  4 GB at most; **Delete fetched files** in Settings empties it
- Exported videos and demo files: `Videos\CS Demo Studio` (changeable in Settings). Next to an exported
  demo file lies a small `.studio.json` with its edits: keep the two together, and the edits are there
  when the demo is opened in the program again
- Demos downloaded from web sites: `Downloads\CS Demo Studio` (changeable in Settings)

If you had version 3.1 or older, these folders keep the name Kill-Zone Demo Studio, with everything in
them. Edits made with an older version are taken over when you open the demo, also when you went back to it
for a while.

### Privacy

The program does not collect or send anything about you, your demos or your videos. It makes
these network requests only:

- each web site in Open Demo (nyc.kill-zone.net, the10man.net and the ones you added) is asked for its
  public list when you click its tab, open the window on it, press **Refresh** or **Read more**, or search in
  a list that was not read yet. A list on several pages is read up to ten pages at a time. When you add a site,
  the program asks for the address you enter and for the pages you pick, with the frames in them or the page
  they lead on to, and then reads its list. When you download a demo, it is fetched from where its link leads,
  which can be another place than the site; as with a web browser, that place is told which site has the link.
  If the link leads to a page about the demo, the program takes the download from there. When the program
  starts, it does not ask any of them for anything by itself;
- opening a demo fetches the server files that are in none of your game folders (maps with their
  textures and sky pictures, models, sounds and sprites, nothing else) from the download address that
  server gave its players. The address is written in the demo, and it is asked without a question. The
  request is the one the game itself makes for such a file (it names the file and says "Half-Life"),
  with nothing about you in it. "Get missing server files" in Settings turns it off;
- it asks this repository's GitHub Releases for a new version when it starts and every four hours. An
  update is only downloaded when you say so.

As with every web page, whoever runs these places sees the internet address (IP) that asks.

Everything else, including exporting clips, works without a connection, and so does opening a demo
whose files are all on your PC. "Report a problem..." in Settings shows a text about the program and this PC
(version, Windows, processor, memory, graphics card, the open demo's map) with the last lines of the
program's log. Names of demos and videos can be in it, so read it first. It is only sent when you paste
it somewhere yourself.

## Build from source

You need [Node.js](https://nodejs.org/) 22.18 or newer (24 recommended) and Git. Building the
Windows installer needs Windows.

```powershell
git clone https://github.com/cs-demo-studio/cs-demo-studio.git
cd cs-demo-studio
npm ci
```

If PowerShell says that running scripts is disabled, use the Command Prompt for the `npm` commands, or allow
scripts once with `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`.

| Command | What it does |
|---|---|
| `npm run dev` | Development server with hot reload at http://127.0.0.1:5173 (open it in Edge or Chrome) |
| `npm start` | Builds the page and runs it like the program, in an Edge app window, at http://127.0.0.1:27080 |
| `npm run app` | Builds and starts the Electron program |
| `npm run dist` | Builds the Windows installer and portable zip into `release\` |
| `npm test` | Runs the unit tests (no game files needed) |
| `npm run typecheck` | Type-checks all TypeScript |

Optional settings for running from source (game folder, data folder, port, ffmpeg) go in a `.env`
file: copy `.env.example` to `.env` and edit it. The installed program uses its Settings dialog
instead.

More about how it works is in [docs/DESIGN.md](docs/DESIGN.md), and how releases are made is in
[docs/RELEASING.md](docs/RELEASING.md).

## FAQ

**Does it start the game or touch my game files?**
No. It only reads maps, models, sprites, sounds and settings from your Counter-Strike 1.6 folder.
It never starts the game, loads nothing into it and never writes into the game folder. Server files it
fetches go into its own data folder.

**Why do I need Counter-Strike 1.6 installed?**
The game's maps, models, sounds and HUD graphics belong to Valve and cannot be shipped with this
program. It uses the copies on your PC instead.

**Which demos work?**
Counter-Strike 1.6 demos since the update of October 2008 (network protocol 48): your own recordings and
HLTV demos. Older ones do not open yet. In your own recordings, other players only appear while the server
sent them to you, so the program says when a player is "not in this demo right now" instead of guessing.

**Does it upload my demos or videos anywhere?**
No. Nothing is uploaded; there is no account. Downloads from web sites only go one way, onto your PC.

**Do I need an account for the sites in Open Demo?**
No. The program reads lists that everybody can see, and the demos are public downloads. You can ignore
these tabs or remove them, and only open your own demos.

**Windows says "Windows protected your PC". Is it safe?**
The program has no code signing certificate, which is what triggers that message. Click **More info**,
then **Run anyway**. You can [check the file](#check-the-file) first, or build it yourself from source.

**Do I need ffmpeg?**
No. Videos are encoded inside the program with its built-in H.264 encoder (WebCodecs). ffmpeg is
only used, when it is installed, as a fallback on PCs where that encoder is not available.

**Is this made by or affiliated with Valve?**
No. Counter-Strike and Half-Life are trademarks of Valve Corporation. This project is not affiliated
with or endorsed by Valve. The bald man in the icon and in the program comes from a photo that belongs
to Valve.

## Contributing

Bug reports, ideas and pull requests are welcome. Please read [CONTRIBUTING.md](CONTRIBUTING.md)
and the [Code of Conduct](CODE_OF_CONDUCT.md). Security problems: see [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE), except for the photo of the man in the icon and in the program, which is Valve's.
Third-party software included in the builds is listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
