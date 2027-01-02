# Manual

- [The first start](#the-first-start)
- [Your first video](#your-first-video)
- [Open a demo](#open-a-demo)
- [Clips](#clips)
- [Edit](#edit)
- [Export](#export)
- [Share a clip](#share-a-clip)
- [Keyboard shortcuts](#keyboard-shortcuts)
- [Where files go](#where-files-go)
- [Questions](#questions)

What about VAC, what does it send, how do I check the download: see [Is it safe?](SAFETY.md)

## The first start

![The window of the first start: a moving picture of the sample match with the button "Watch the sample match", below it the lines "Your demos" and "Your game"](images/first-start.webp)

**Watch the sample match** plays two rounds of a real match on de_inferno. It comes with the program, for a first try, and
you can make clips and videos of it like of any other demo. The players and the server have other names in it, and the chat
and the server's own models and sounds are left out. While no demo is open, **SAMPLE MATCH** in the view opens it again.

The program draws a demo with the maps, models and sounds of your own Counter-Strike 1.6. It only reads them and never
starts the game. It looks for the game by itself: in the folders of Steam, in the usual folders on the drives C to F, and
in the folders of the programs that are installed.

When it does not find the game, a window says so, and you choose the folder: the one with `cstrike` in it. A folder near it
works too, for example the Steam folder. To see where your game is, right-click the icon you start it with, then **Open
file location**. In Steam, right-click Counter-Strike, then **Manage** and **Browse local files**. It has to be
Counter-Strike 1.6, which Steam calls just "Counter-Strike": Counter-Strike 2, Global Offensive and Source have other files.
Without the game the picture is black and there is no sound.

## Your first video

1. Start the program. The first time, click **Watch the sample match**, or **Open a demo...** for one of your own. Later
   the window **Open Demo** comes up by itself. **On this PC** in it lists the demos in your game's `cstrike` folder:
   double-click one.
2. On the right are the clips the program found. Click one to watch it.
3. Drag the two handles under the picture to set where it starts and ends.
4. Click **Export this clip...**, then **Export clip**. The video lands in `Videos\CS Demo Studio`.

That is a complete video. Everything about editing below is optional.

## Open a demo

**A double-click on a `.dem` file in Windows** opens it in the program and plays it, also when the program is running already. Windows
may ask once which program is to open such files: pick CS Demo Studio and **Always**. If another program for demos is on your PC
already, it keeps them. To change that, right-click a demo, then **Open with** and **Choose another app**. The portable copy can be
picked there, too.

**Open Demo...** has a tab for this PC and one for each web site with demos.

![The Open Demo window with its tabs: on this PC, kill-zone.net and the10man.net with its list of demos](images/open-demo.png)

- **On this PC** shows the demos in your `cstrike` folder, in the program's own folders for downloads and videos (not
  all of Downloads or Videos), and in demo folders you add in Settings. **Browse...** opens a `.dem` from anywhere, and
  you can also drag a `.dem` file onto the window.
- **kill-zone.net** lists the latest matches of the kill-zone.net pug stats site, and **the10man.net** the demos of its
  matches. Double-click one, or pick it and click **Download and open**. Demos you already downloaded open straight
  away. **Match page** opens the page about the match in your browser, **Web page** the page of the site that has the
  demo in its list.
- **Add a site...** gives another web site a tab. Enter the address of the page that has the links to the demos. If
  you enter another page of the site, the front page for example, the program shows you the pages it links to, and
  you pick the one with the demos. The program finds links to `.dem` files and to `.zip` and `.gz` files with demos in
  them. A long list is read ten pages at a time, and **Read more** goes on. The program asks you when it cannot tell
  whether a link leads to the next page, or which download is the demo when the page about a match has several. The
  address of a single demo works too: it is downloaded and opened. **Remove site** takes a tab away.

A site that wants you to sign in, lets only web browsers in, or draws its list with a script cannot be read. Download
the demo there yourself, unpack it if it is in a zip, and drop the `.dem` on the window.

### While a demo plays

Click a player to see through their eyes, or press **1** to **9** and **0**. **Chase** follows the player from behind,
and **Free** lets you fly (W A S D and the mouse). **X-ray** shows the players through walls. The strip at the bottom
has a square for every round, with a mark for each kill of the player you watch.

In your own recordings other players only appear while the server sent them to you. The program then says that a
player is "not in this demo right now" instead of guessing where they were. HLTV demos have everybody all the time.

## Clips

![The Clips screen: the players and rounds on the left, the picked ace in the middle with its start and end below it, and the clips with their pictures on the right](images/clips.webp)

The **Clips** column on the right has a picture for every clip the program found: multi-kills (2K, 3K, 4K, ACE), won
clutches, and special kills (headshot, wallbang, noscope, through smoke, jump shot). It looks for them in the rounds of a
match. A warm-up or a deathmatch has none: there you mark a part yourself, as described below.

The clips are in the order of the rounds, and all kills of a player in one round are one clip. When more than 12 seconds pass
between two of them, the clip leaves out the waiting in between, and in a clutch also the wait for the bomb or for the end of
the round. The timeline under the view shows how much is left out. Take the tick off **Leave out ... of waiting** to see it
too. The box of the picked clip says what is in it, for example "4 kills, 3 of them in 3.1 s, 4 headshots with the Deagle".

![A 4K that ended in a 1v1: the timeline shows two parts with "0:13 left out" between them, and the box of the clip has the tick "Leave out 0:13 of waiting"](images/round.webp)

A recording of your own starts with the list of your own clips. Other players only appear in it while they were near you:
their kills in a round stay separate clips when you saw too little of what they did there, and clips that were mostly out of
your sight are hidden. Tick **Show ... outside view** above the pictures to see those.

- Click a player on the left to see only theirs, or **All players** for everybody's.
- Click a clip to play it. Drag the handles on the timeline under the view, or press **I** and **O**, to set where it
  starts and ends.
- Tick a clip to keep it for the movie, or throw it away.
- To add your own clip, go back to the demo, move to the moment, press **I** (mark in) and **O** (mark out), then
  click **Add clip**.
- **Add buildup...** keeps the clip for the movie, opens it on the Edit screen and shows in it who is still alive, where they are and, at
  the end, who died: see [Add buildup](#add-buildup).
- **Export this clip...** sends one clip straight to Export.
- **Share this clip...** opens the window that uploads it and gives you a link: see [Share a clip](#share-a-clip).

**Back to the demo**, next to the three screen buttons, returns to watching the demo from any screen, at the time you
left it.

## Edit

![The Edit screen: the view, the timeline of a movie of four clips below it, and the panel with the cameras and the effects of the picked clip](images/edit.jpg)

The kept clips sit on one timeline. Click a clip to pick it, drag its edges to trim it, drag it sideways to move it,
split it at the playhead (**S**) or delete it (**Delete**): everything after it closes up. Kills, deaths and bomb
moments are marked on the timeline. To change a transition, click the sign between two clips in the row of pictures at
the top of the panel on the right.

The panel on the right is about the clip under the playhead:

- **The strip of pictures shows its cameras.** **Add camera** has ready-made ones for the picked kill: fly into the
  player's eyes before it, look at the enemy, see it through the enemy's eyes, or show it once more after the clip in
  slow motion. With **A camera that you fly yourself** you fly somewhere (W A S D and the mouse) and press **C**; go on in time,
  fly on, and press **C** again.
- **You choose how long a camera lasts,** in seconds of video. At the top of the menu **Add camera** you pick it before you add one:
  1 to 6 seconds, or **Auto** for as long as suits it. Afterwards **Length** is the first line in the settings of each camera. A
  camera before a kill still ends where it did and begins earlier or later, any other one ends earlier or later. A camera that you
  flew flies slower or faster, and a kill that is shown once more gets longer or shorter itself. You can also drag the border between
  two cameras in the strip. A pause belongs to one camera, so next to one a camera can last a bit longer or shorter than you chose.
- **The last of the six pictures in the settings of a camera is From above:** the map from high up with everybody who is alive. At its
  end the camera can go down to the player, until you see through their eyes.
- **The board has a line for each effect and a square for each kill.** Click a square to put the effect on that kill,
  or use **Whole clip**. For any other part, drag over it on an empty line of the timeline, or set **Mark in** and
  **Mark out**. How long an effect lasts you change on the timeline too: drag the ends of its bar, for a zoom its
  keyframes, and for slow motion its points. In a pause an effect is on all the time or not at all: drag its end past the middle of
  the pause, and it is on.
- **Below are the settings of what you clicked.** **Copy ... to** puts the same on the other kills or on every clip,
  **Reset clip** makes the clip raw again, and **Hold to see raw clip** shows it without its effects.

### Add buildup

A clip begins shortly before its first kill. People who watch it and were not in the match do not know how many are still alive, or
where they are. On the Clips screen click **Add buildup...** in the box of the picked clip, or on the Edit screen **Add buildup** next
to **Add camera**. One click adds all of this, and a clip gets about 12 seconds longer on average:

![Four pictures of one clip: 1 v 3 with the health and the weapons of everybody, the map from above with the four players and the planted bomb, the fight with the row of faces at the top, and "Terrorists Win! 3 kills in 1.9 seconds" with the three who died in grey](images/buildup-moments.webp)

- **Who is left.** The picture stops and shows who is still alive in both teams, with health, weapon, bomb and defuse kit, the score
  and the time. The weapon is the small picture under the name. The big figures are the pictures of the game's own team menu, which
  always hold the same guns. In a clutch the picture stops right after the last teammate has died, otherwise shortly after the clip
  begins. To make room for this and the map, the clip begins earlier, unless it begins early enough already: in a clutch some seconds
  before the last teammate dies, in other clips up to nine seconds before the first fight.
- **Map from above.** It shows where everybody is. Then the camera goes down to the player, and you see through their eyes again. If
  the next fight is less than about five seconds away, time nearly stands still while you see the map. If the player shoots less than
  half a second after the stop, there is no map.
- **Long waits fast.** A long wait for the next kill, for the bomb or for the end of the round goes by at up to four times the speed,
  seen from above and mostly without sound. Of a very long one only the end is shown. Waiting that the clip had left out is there
  again, at normal speed if the two kills are less than 14 seconds apart.
- **Players left.** A row of faces at the top shows everybody who was still alive when the picture stopped, with a skull on those who
  have died since.
- **How it ended.** At the end the picture stops once more and shows the kills and who has died. If the round is over by then, it also
  says how it went. The clip of a clutch runs until the round is over, most other clips end before that.

On the Edit screen the box **Buildup** has a line for each of these parts. It opens when you add a buildup. Take a tick away, and the
clip does not have that part any more. **Tick all** puts every part on again. The next buildup gets the parts that you ticked last, or all
of them when neither **Who is left** nor **Map from above** nor **How it ended** was ticked. **Change** opens the settings of a part:
how long the picture stops and what it shows, or how fast a wait goes by. **Take off** takes the whole buildup off, and the clip is as
it was before. **Put on** right after that brings it back with everything you had changed in it. When you have done something else in
the clip since then, or opened the demo again, you get a new one. **Copy buildup to...** at the bottom of the panel gives the other
clips of the movie the same parts. Once the clip has a buildup, the button **Add buildup** is called **Buildup**. It opens this box again
and shows the first picture of the buildup.

<img src="images/buildup-box.webp" width="420" alt="The box of a buildup: a tick and the button Change for Who is left, Map from above, Long waits fast, Players left and How it ended, and the button Take off">

All of it is made of ordinary edits, so you can also move a pause or the map on the timeline and make them longer there. What you have done
in the clip itself stays, whether you take parts off or put them on. The buildup also shows time that the clip alone does not show: the
seconds before it, and long waits. When you take off the parts that need this time, it goes, with everything that you have put there. As
long as the demo is open and you have changed nothing else in the clip, putting them on again brings all of it back. **Players left**,
and a pause with **Who is left** or **How it ended**, count as parts of the buildup, also when you have put them there yourself. With
**Players left** alone the clip has no buildup yet, and **Add buildup** adds the rest. A wait does not go by fast where the clip has a
speed of its own.

In a vertical video the teammates in the stopped picture have no name, health and weapon under them, in a 4:3 video too when five or
more of the team are alive, and in a wide one from six on. If you save the clip as a demo file and play it in the game, you see none
of this. This program shows it again when it finds the small `.studio.json` that it has saved next to the demo (see [Where files
go](#where-files-go)), but the score and the time can be missing there.

In a demo that a player recorded (not an HLTV demo) the program knows only the players who were near them at that moment. Of the others,
which are most of the enemies and about half of the teammates, it leaves out the weapon and the position, and the map says how many are
missing. It does not know the health of the enemies, and on some servers not that of the teammates either.

The button is grey when there is nothing to show: the clip is not in a round, has kills in two rounds or is shorter than a second, or
where it begins its player is dead already or has no enemy left.

### The effects

| Effect | What it does |
|---|---|
| Zoom | Closer on a kill, eased in and out |
| Focus | Depth of field: one player or one distance is sharp, the rest blurs as through a lens |
| Speed | Slow motion or faster, with a speed line you can bend |
| Pause | The picture stands still, without sound, for up to 10 seconds: alone (**Picture**), with everybody who is still alive (**Who is left**), or with the kills, who has died since and, when the round is over, how it went (**How it ended**). On a kill it comes right after it, with **Whole clip** at the start of the clip |
| X-ray | The players through walls, steady or as a flash |
| Hide HUD | Without health, money and ammo, the kill feed or the crosshair, as you like |
| Motion blur | Every picture of the video is averaged from many moments of the demo, as a camera does it |
| Players left | A row of faces at the top: everybody who was alive when the effect began, with a skull on those who have died since |

Edits are saved for each demo, can be undone, and are only rendered when you export. They belong to the demo itself,
so you can move or rename it. While you work, an earlier version is kept every ten minutes, one from before you began,
and one before much of your work goes by mistake. When something cannot be saved, the program says so and keeps trying.

## Export

![The Export screen: a preview of the movie, the list of its clips, and the format, size, frame rate and quality](images/export.webp)

Pick the format, the size and the frame rate, and click the export button. The screen shows how long the video will be
and about how large.

- **MP4** (H.264 with the game's sound, AAC), from 1280x720 up to 3840x2160, in 16:9, 4:3 or vertical 9:16, at 30, 60,
  120 or 240 frames a second. A vertical video is drawn at its full size, not cut out of a wide one. It shows the middle
  of what the player saw, and more with **View** set to **Wide** or **Widest**. Sizes and frame rates your PC cannot encode
  are greyed out. Voice chat, and music that a server plays as MP3, are left out. A tune that it plays as a WAV sound is
  in the video.
- **Demo files**: a shorter `.dem` of each clip, which plays in the game. Several clips come in one `.zip`.
- **For your own editing program** there are three quality steps up to a high bit rate, and the HUD as edited, as kill
  feed and crosshair only, or off.
- **Add to queue** lines the export up, also from different demos, and **Render all** renders everything in the queue.
  An export from a demo that you dropped on the window or opened with **Browse...** waits until that demo is open again.

## Share a clip

**Share this clip...** on the Clips screen, and **Share clip...** or **Share movie...** on the Export screen, put a clip on the
clip site [clips.pugstars.xyz](https://clips.pugstars.xyz). You get a link that you can post. Discord plays the clip in the
chat, and everybody can watch it on its page, without an account. To upload you need one: you make it on the site, with
Discord or with an email address.

<img src="images/share-window.webp" width="600" alt="The window Share clip: a picture of the clip, its title, the tick &quot;Show it on the home page&quot;, and the buttons Upload and Cancel">

1. The window has a title for the clip, which you can change. Without the tick at **Show it on the home page** it is in no
   list there, and people need the link to watch it.
2. Click **Upload**. When you are not signed in yet, your browser opens. Sign in there, allow the program to upload to your
   account, and come back: the program goes on by itself.
3. The program makes the video and uploads it. At the end the link is copied, and **Open page** shows the clip in your browser.

A shared clip can be up to 3 minutes long. It is always a video, 1920x1080 with 60 frames a second, or 1440x1080 when **View** at
the top is set to 4:3. Your edits are in it, and **HUD** and **Blur quality** are as you have set them on the Export screen. The
other settings there are for exports only. Nothing lands in your video folder. Clips of the sample match cannot be shared.

A smaller copy goes along, 1280x720 or 960x720, with 60 frames a second, or with 30 when the clip is longer than about two minutes.
It needs only about 4 Mbit/s, and the large video 10. The page of the clip begins with the large one. When the connection is too slow
for that, it goes on with the smaller one at the same place, and the next clips in that tab begin with the smaller one for ten
minutes. In a browser that is set to save data, every clip begins with it. The button **1080p** under the video changes between them.
Whoever has chosen 720p there gets it in that browser for every clip that has a smaller copy, until they press the button again. (The
ones of up to about 40 seconds that were shared with version 3.6.0 have none.) The chat of Discord plays the large one, and the
smaller one of a clip of more than about 40 seconds. The download is always the large one. When the program cannot make the smaller
copy, a clip of up to about 40 seconds goes without it.

**Cancel** works at any moment, and nothing is left of the clip then, here or on the site. (When the site cannot be reached in that
moment, the program deletes it there as soon as it can, also at its next start.) When the connection breaks, the program tries again
by itself for a while and then asks you. **Try again** does not make the video once more.

To change the title or the tick of a clip that is on the site, or to delete it, open its page while you are signed in there and
click **Change or delete**. Your picture or letter at the top right of the site opens a menu: **Your clips** there shows all of them.

You stay signed in until you press **Sign out**, in that window or in Settings, change your password on the site, or press
**Disconnect** under **Programs** in your account there. When the program has not used the site for a year, you sign in again, too.
What exactly goes to the site is in [Is it safe?](SAFETY.md#sharing-a-clip)

## Keyboard shortcuts

On the Clips screen, and while you watch a demo (F, C, X, H and Tab work on the demo, not on a clip that plays):

| Key | Action |
|---|---|
| Space | Play / pause (on every screen) |
| Left / Right | Back / forward 5 seconds |
| Shift + Left / Right | Previous / next kill |
| Page Up / Page Down | Previous / next round |
| 1 ... 9, 0 | Watch player 1 to 10 |
| F | Free camera (WASD and mouse drag, Q / E down / up, Shift for faster) |
| C | Chase camera |
| X | X-ray on / off |
| H | HUD on / off |
| Tab (hold) | Scoreboard |
| I / O | Start / end of the picked clip at the playhead (no clip picked: mark in / mark out) |
| , / . | One frame back / forward |
| Esc | Clear mark in and mark out |
| Ctrl + Z / Ctrl + Y | Undo / redo (Ctrl + Shift + Z too, on every screen) |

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
| P | Pause at the playhead |
| N | New camera at the playhead, or on the marked range |
| 1 ... 6 | The camera at the playhead: first person, victim's eyes, follow, orbit, path, from above |
| Delete or Backspace | Take off what is picked: an effect, a keyframe, a speed point, a pause, a marker, a camera, a transition, a buildup, or a clip that you clicked |
| Esc | Clear the picks and the range |

While the fly camera is on, W A S D Q E move it, so Q, W and S do not trim or split until it is off.

The panel on the right works without a mouse too. Tab goes from one part to the next, the arrows go from clip to clip,
camera to camera and square to square, Enter presses, and Delete takes off what is picked there. Ctrl with an arrow
moves a clip, or the start of a camera (with Shift too in bigger steps).

## Where files go

- Settings and edits: `%APPDATA%\CS Demo Studio`. Edits are one file per demo in its `edits` folder, with the earlier
  versions next to them. Files fetched from servers are in its `server-files` folder, 4 GB at most; **Delete fetched
  files** in Settings empties it.
- Exported videos and demo files: `Videos\CS Demo Studio` (changeable in Settings). Next to an exported demo file lies
  a small `.studio.json` with its edits. Keep the two together, and the edits are there when you open the demo from the
  list in **Open Demo...** or with a double-click again. When you drop it on the window or use **Browse...**, take both files at once.
- Demos downloaded from web sites: `Downloads\CS Demo Studio` (changeable in Settings).

If you had version 3.1 or older, when the program was called Kill-Zone Demo Studio, these folders keep that name, with
everything in them. Edits made with an older version are taken over when you open the demo, also when you went back to it
for a while.

## Questions

**Which demos work?**
Counter-Strike 1.6 demos since the update of October 2008 (network protocol 48): your own recordings and HLTV demos.
Older ones do not open yet. Shots that an HLTV demo leaves out are worked out from how the players move, so a few can be
missing. The program does not mark these shots, and there is no switch for it.

**Do I need the Steam version of the game?**
No, any folder with Counter-Strike 1.6 will do. But a very old copy of the game records demos with the network protocol 47,
and these do not open, whatever their date is.

**Where does the game write my own demos?**
Into its `cstrike` folder, under the name you gave after `record` in the console, or under the name the server gave it.
**On this PC** lists that folder.

**A demo is not in the list.**
**On this PC** does not look into folders inside the `cstrike` folder. Drop the file on the window, or add its folder under
**Demo folders** in Settings.

**The program did not find my game.**
Choose its folder, in the window that says so or later in Settings: the one with `cstrike` and `valve` in it, for example
`D:\Games\Counter-Strike`. [The first start](#the-first-start) says how to see where it is.

**A server's own map or models are missing.**
They are read from the game's downloads folder when you have played on that server. When you have not, the program
fetches them from the download address in the demo and lists what it could not get. A server that is gone costs a few
seconds, and **Open without them** skips the wait.

**Does it look like my game?**
It uses your crosshair, your brightness and the color of your chat lines, and the models, sounds and sprites in your
`cstrike` folder. The HUD is in the game's own orange. A `cstrike_addon` folder is not read.

**The video is too large for Discord.**
Without Nitro, Discord takes files up to 20 MB (December 2026). That is about 7 seconds of video at 1920x1080 and 60 frames
a second, and about 20 seconds at 1280x720 and 30. The Export screen says about how large the file will be. Or
[share the clip](#share-a-clip) and post the link.

**How do I get every clip as a video of its own?**
On the Clips screen click a clip, then **Export this clip...** and **Add to queue**. Do that for each clip. **Render all** then
makes all the videos.

**Can I put music or text of my own on the video?**
Not here. Export the video and add them in a video editor.

**Can one movie have clips from several demos?**
Not yet: a movie has the clips of one demo. The queue on the Export screen renders several demos one after another, and a video
editor joins the videos.

**How is it different from HLAE?**
HLAE films the real game, with everything the game can do. This program draws the demo itself: it lists the kills, and you have
one as a video after a few clicks.

**How do I play an exported demo in the game?**
Copy the `.dem` into the game's `cstrike` folder, open the console and type `playdemo "name of the demo"`, with the
quotation marks, because the names have spaces in them. The game shows the recording as it is. Cameras and effects are
only there in this program, which finds them in the `.studio.json` next to the demo.

**Do I get new versions by themselves?**
The installed program looks for one at the start and every four hours, and asks before it takes it. The portable one only
says so: its **Settings...** button then reads **Settings (update)**, and Settings has a button to the download page.

**Do I need ffmpeg?**
Most people do not: videos are encoded inside the program. The N editions of Windows have no sound encoder that the
program can use, so a video made there has no sound, unless ffmpeg is installed and in PATH. A clip that is shared from
there has none in any case.

**Something does not work.**
**Report a problem...** in Settings shows a text about the program and your PC with the last lines of the log. Read it,
copy it, and paste it into a [new report](https://github.com/cs-demo-studio/cs-demo-studio/issues/new/choose), for which you
need a free GitHub account. Nothing is sent by itself.
