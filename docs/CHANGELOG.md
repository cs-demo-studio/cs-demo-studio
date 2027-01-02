# Changelog

All notable changes to this project are listed here. The format is based on
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [3.8.1] - 2027-01-02

### Fixed

- "Add buildup" always gives the clip a buildup. When "Players left" had been put on by hand, the button was called "Buildup" and only
  opened its box. And when somebody had taken away ticks until only "Players left" was on, the next clip got nothing but that.
- After "Buildup" the Delete key takes the buildup off, and not the clip that was clicked before.

### Changed

- The box of a buildup has the button "Tick all" when parts of it are missing. It puts all of them on, in one step to undo.
- "Buildup" also shows the first picture of the buildup, and not only its box.
- A row of faces that was there before the buildup stays when the buildup is taken off, for as long as the demo is open.

## [3.8.0] - 2027-01-01

### Added

- "Add buildup" on the Clips and the Edit screen shows with one click who is still alive and where they are, and at the end who has
  died. The clip begins earlier, the picture stops and shows everybody who is still alive in both teams, and the map from above shows
  where they are. Long waits go by fast. At the end the picture stops once more and shows the kills and who has died, and how the round
  went when it is over by then, as in every clutch.
- A buildup can be taken off and put on again, and so can each of its five parts. Each part but the row of faces has settings, such as how
  long the picture stops. The next buildup gets the same parts, and the other clips of the movie can get them in one go. What somebody has
  done in the clip itself stays.
- Every camera can last as long as somebody wants. At the top of the menu "Add camera" one picks the length before a camera is added: 1 to
  6 seconds of video, or "Auto" as before. Afterwards "Length" is the first line in the settings of each camera. A camera before a kill
  still ends where it did and begins earlier or later, any other one ends earlier or later. The flight of a camera that somebody flew gets
  slower or faster, and a kill that is shown once more gets longer or shorter itself.
- A double-click on a demo (`.dem`) in Windows opens it in the program and plays it, also when the program is running already, and the
  edits next to it (`.studio.json`) come along. The installer sets this up, with an update too. If another program for demos is there
  already it keeps them, and CS Demo Studio is in the list of "Open with".
- A camera from above. It shows the map from high up with everybody who is alive, their health and the bomb. At its end it can go down
  to the player, until one sees through their eyes. Its key on the Edit screen is 6.
- Pauses. The picture stands still, without sound, for up to 10 seconds. It can also show who is still alive in both teams, or the kills
  and who has died since, with how the round went when it is over. Pauses have a row of their own in the Edit panel and on the timeline,
  and the key P.
- "Players left", a row of faces at the top of the picture: everybody who was alive when the effect began, with a skull on those who
  have died since.

In a demo that a player recorded the program does not know the health of the enemies, and on some servers not that of the teammates
either. For players who were not near that player, and those are most of the enemies, it does not know the weapon and the position. The
pictures leave out what it does not know.

Versions from 3.2 on open such edits, too, but without the pauses, the camera from above and the row of faces. The rest is as it was. When
you change something there, they are gone from the saved edits as well.

### Fixed

- In HLTV demos the program did not know who plants and who defuses the bomb, and in some of them it did not know anybody's health.
  Now it does: the clip of a clutch shows the player planting or defusing, and the health is in the list of players and on the HUD,
  also in a video. In demos that a player recorded it now nearly always knows who has defused the bomb.
- A player who is the last one of their team already before anybody can move, in the freeze time, gets no clutch for that round any more.
- On the Export screen the list had the length of a single clip without its slow motion. Now it is as long as in the video. So is the
  length of a camera over its settings.
- After "Reset clip" the next clip could be on the screen, when the clip had slow motion. Now the playhead stays at its moment.
- In a demo file made of a clip a player could have the health of an earlier round, on servers that only tell HLTV about hits.

## [3.7.0] - 2027-01-01

### Changed

- A shared clip gets through a slow connection much better. Every clip has a smaller copy for that, 1280x720, or 960x720 with the
  4:3 view, which needs about 4 Mbit/s, and the large video 10. Its page begins with 1080p, goes on with the smaller copy at the
  same place when the connection is too slow, and has a button for both. Until now only videos of more than about 40 seconds had
  a smaller copy, and up to about 90 seconds it was larger than it is now. The download is always the large one. The chat of Discord
  plays the large one, and the smaller one of a clip of more than about 40 seconds, as before. Clips that you have shared before
  stay as they are.
- The smaller copy is made together with the video. So a short clip takes hardly longer to make, and a movie of more than about
  40 seconds is ready sooner than before. A clip of up to about 40 seconds is more to upload: about 42 MB for 24 seconds, where
  it was 30 MB. A movie of 40 to 90 seconds is less: about 103 MB for a minute, where it was 118 MB.

### Fixed

- When the video encoder of the graphics card crashed the driver in the middle of an export, at the same place each time, there was
  no video, and the 3D view was gone until the program was started again. Now the processor encodes the video after the second crash.

## [3.6.0] - 2026-12-31

### Added

- Sharing a clip. "Share this clip..." on the Clips screen, and "Share clip..." or "Share movie..." on the Export screen, make
  the video, upload it to clips.pugstars.xyz and copy the link to it. Everybody can watch a clip there. To upload you sign in in
  your browser, with Discord or with an email address. A clip can be up to 3 minutes long, and without the tick "Show it on the
  home page" it is in no list of the site.
- Settings shows who is signed in on the clip site, with a button to sign out.

### Changed

- When you close the program while a video is being made, it asks whether to stop. If the video is finished before you answer,
  that question now goes away by itself and the program stays open.

### Fixed

- About one clip in 15 had a white picture in the list, because a flashbang had just gone off at its first kill. Now the picture
  shows the next kill that can be seen.
- Some virus scanners and company networks look into secure connections. There the program could not read the list of a web site
  with demos or download from it, although the browser could. Now the authorities that Windows trusts count there too, as in
  a browser. When a connection cannot be trusted all the same, the program says what the reasons can be.

## [3.5.0] - 2026-12-29

### Added

- A sample match comes with the program: two rounds on de_inferno with eight clips, to try everything on. The players have
  other names in it. The start screen opens it, and it is in the list of Open Demo as long as you have no demos.
- A window at the first start with the sample match, your demos, and the folder that the maps, models and sounds of the
  game are taken from.
- When Counter-Strike 1.6 is not found, that window says what the game is needed for and how to go on. You can choose its
  folder there, or one near it such as the Steam folder. When you install the game meanwhile and come back, the program
  finds it.
- A round is one clip. All kills of a player in one round are together, also when they are far apart: the clip leaves
  out the waiting and is as long as its parts. Without the tick at "Leave out ... of waiting" it shows everything.
  In a recording of your own the rounds of other players are only joined when you saw most of what they did there.
- The box of the picked clip and the tooltips say what is in a clip, for example "4 kills, 3 of them in 3.1 s,
  4 headshots with the Deagle".

### Changed

- The game is also found where another installer than Steam put it, and when the name of the Steam folder has letters of
  another language in it.
- Without the game the view says that in one sentence with a button, instead of naming the files that are missing, and no
  server is asked for the game's own files any more.
- On the Clips screen the yellow button shows the way on: **Export this clip...** while no clip is kept, **Edit movie**
  once there is one.
- Tab stays in a window while it is open (but not in the small ones of an export), and goes from button to button on the
  start screen.
- A recording of your own opens with your own clips in the list. "All players" shows everybody's.
- The row of clips on the Edit screen has a picture of its own for every part of a clip, and says how many clips and
  parts there are. The Export screen counts clips, like the Clips screen.
- When you trim an edited round on the Clips screen, the parts that you take away wait with their effects. They are there
  again when you pull the edge back or press "Reset trim".

### Fixed

- An exported demo file showed the wrong round time until the next round, and so did an HLTV demo that begins in a freeze
  time.
- A round that begins with a time-out had a wrong clock, also in videos. In some recordings of your own the rounds after it
  were counted one too high.
- A file that is no demo of Counter-Strike 1.6 says what it is: a packed file, a demo of a newer Counter-Strike, or one
  from before October 2008. The message named only the first bytes of the file or a number.
- The folder of Counter-Strike: Source could be chosen as the game folder.
- The game was not found when a security program did not let `reg.exe` start.
- The length of a clip under the view was sometimes a second shorter than in the list.
- A small click in a video where a clip starts while a sound is still ringing.
- Dragging the edge of a clip over a cut and back left a scrap of a tenth of a second in the movie.
- A clip that you marked yourself did not know the kills that a later trim took in.

## [3.4.0] - 2026-12-28

### Added

- Demos from the10man.net. Open Demo has a tab for each web site with demos, and the10man.net is there next
  to kill-zone.net, with the map, date and size of every demo.
- "Add a site..." in Open Demo gives any other web site with demos a tab. Enter the address of its list. If
  the demos are on another page of the site, the program shows you its pages and you pick the right one. The
  program finds the links to `.dem`, `.zip` and `.gz` files and reads lists of several pages; when it cannot tell
  whether a link leads to the next page, it asks you. The address of a single demo is downloaded and opened.
  "Remove site" takes a tab away.
- When a site has a page for each match, the program finds the download of the demo on it. If the page has several and
  it cannot be certain which one it is, it shows them and you pick one.

### Changed

- A zip with several demos in it is unpacked completely, and you choose which demo to open. Before, only the
  first one was taken.
- A download never replaces another demo that has the same file name: the new one gets a number.

### Fixed

- Silent guns in HLTV demos. An HLTV that records few pictures a second, like the one of the10man.net, leaves out more
  than half of all shots, and most other HLTV demos lack some. The program now finds nearly all of them by the
  movement of the players and plays them like all others: the sound, the flash, the gun in hand, the shell and the
  bullet hole.
  The puffs that a smoke grenade gives off are filled in as well.

## [3.3.0] - 2026-12-27

### Changed

- The side panel of the Edit screen is new. It is about the clip under the playhead, and everything has one
  place: the clips with the transitions between them, the cameras of the clip as a strip of pictures, a board
  with a line for each effect and a square for each kill, and the settings of what you clicked, always in the
  same spot. One click on a square puts an effect on that kill. The timeline uses the same names, order and
  colours, and a click on an effect there opens its settings. Saved edits open as they were.
- "Field of view" is called Zoom now and says how much closer things are (1.7x instead of 60). "HUD" is Hide
  HUD, "Start over" is Reset clip, and what was called a key is a keyframe. "Push in on a kill" is a click on
  Zoom for that kill, and an orbit or a follow camera turns into a path when you click Path.
- An orbit or a follow camera right beside a wall hardly ever looks through it any more. Everything else in an
  old edit looks as it did.
- The Clips and Export screens keep their main button in the same corner as the Edit screen, and the small
  explaining texts on all screens are easier to read.
- A list that you open with the mouse gives the keyboard back when you have picked something. Before, the
  next shortcut changed the list.
- Delete takes a clip off the movie only when you clicked the clip itself or have just made it (with a split,
  or by showing a kill once more). After deleting an effect a second Delete does nothing; before, it took the
  whole clip.
- A marked range stays on the moments you marked when the clip gets slower or shorter, and an undo no longer
  takes it away.
- A click on an effect on the timeline takes the playhead to it when it is somewhere else.
- When you make a clip longer, an effect that was on the whole clip covers the new part too, and the camera at
  that end stays on.
- The clips that the program finds leave time to see what happens: at least 3 seconds before the first kill and
  3 after the last one (it was 3 and 2), and longer while the player is still shooting, being hit or dying. When
  he is killed soon after, the clip ends before that, as long as it still has 2 seconds after the kill.
  Clips that are in a movie already stay as they are; "Reset trim" gives them the new length.
- A new icon: Valve's bald man, with a film reel on the back of his head instead of the valve. He is on the
  start screen too.
- While no demo is open, the view shows him as the start screen does, instead of the background of the game's
  menu. "OPEN A DEMO" in it opens the list of demos. It is there without Counter-Strike on the PC too, where the
  view was black before.

### Added

- Several cameras in one clip. "New camera here" (N) starts another one at the playhead or on the marked
  range, 1 to 5 pick which it is, and the border between two can be dragged.
- "Add camera": ready-made cameras for the picked kill. Fly into the player's eyes right before it, look at the
  enemy, see the kill through the enemy's eyes, fly out after the last one, or show the kill once more after the
  clip in slow motion. A camera that you fly yourself begins there too.
- An orbit or a follow camera can fly into the player's eyes, or out of them, instead of a hard cut. It ends with
  the picture the player has, also through a scope or with a zoom on the clip.
- While the fly camera is on, the view has a button for its keyframe ("Add keyframe", or "Move keyframe 2 here")
  and one for the way back.
- An effect or a camera can be copied to the other kills of the clip, to every kill of the movie, or from one
  whole clip to all of them. (A camera that you fly yourself cannot: it belongs to its place on the map.)
- "Hold to see raw clip" shows the clip without any of its effects for as long as you hold it.
- An effect that you take off with "Take off" has its settings again when you put it back on, for as long as the
  program runs.
- A transition plays when you pick it.
- The whole panel works from the keyboard: Tab, the arrows, Enter and Delete. Ctrl with an arrow moves a clip
  or the start of a camera.

### Fixed

- The last clip of a match no longer ends at the kill. Many demos stop less than half a second after it, so
  there was nothing more to see. The demo now plays on for 3 seconds: the body and the weapon fall to the floor,
  whoever runs comes to a stop, and the win announcement and the other sounds play on. An exported `.dem` still
  ends where the recording did.
- A clip could begin or end right at a kill of the player that came after the round, in the freeze time or just
  before a clutch. These have their seconds too.
- Glock shots sound like glock shots. About half of them had the sound of a whole burst, also when nobody
  fired one. A burst now sounds as in the game.
- Guns are as loud from afar as in the game: the Scout is much quieter, the Galil and the SG552 carry a little
  further, the USP with a silencer less far. The Deagle and the SG552 no longer play a second sound that the
  game has a file for but never uses.
- When a drive was pulled out during an export, the next export with the same name could lose its file.

## [3.2.0] - 2026-12-27

### Changed

- The program is now called CS Demo Studio, with a new icon. Installed copies update themselves as
  before. Settings, edits and videos of older versions stay where they are, and the program goes on using
  them. Shortcuts of your own go on working. If the program was pinned to your taskbar, pin it once more to
  get the new name and picture there too.
- Open Demo starts with your own demos and then remembers the tab you used last. kill-zone.net is only
  contacted after a click, never by itself when the program starts.
- A download from kill-zone.net that ends after you closed the window no longer replaces the demo you are
  watching. Every download has its own line with "Stop", and "Open it" when it is done.
- Edits belong to the demo itself, not to its name or place. Move it, rename it, drop it in or open it from
  the list: the edits are there. Two different demos with the same name no longer erase each other's edits,
  and a demo that you opened while the game was still recording it keeps its edits. Copies of the same demo
  share their edits.
- Edits are files in the program's data folder now. Those of older versions are taken over when you open the
  demo; the old data stays as it is, so an older version still finds its own. Older versions could have two
  sets of edits for one demo (opened from the list, or dropped into the window). The first time you see the
  one that belongs to the way you open it, and from then on always that one. The others are under "Earlier
  versions...".
- You can go back to 3.1 for a while and come again: what you edited there is on the screen the next time you
  open the demo here. If you changed the demo in both, your edits here stay, the ones from 3.1 are under
  "Earlier versions...", and the Clips screen says so.
- Taking a clip off the movie no longer throws its edit away. Tick it again and it is back with everything you
  did to it, at the end of the movie.
- The portable version looks for new versions as well. When there is one, its button reads "Settings (update)",
  and Settings has a button that opens the download page.
- The view is drawn only when there is something new to see, and about 60 times a second unless you choose
  more. Before, an open demo kept the graphics card busy all the time, also when it was paused. A minimised
  window draws nothing, and the demo and its sound go on. (A demo that plays on behind another window, for
  example a game, is still drawn: pause or minimise it.)

### Added

- Clips, the movie on the Edit screen and the preview on the Export screen play with the game's sound, as the
  finished video will have it, also in slow motion and in transitions. They were silent, so cuts and slow
  motion could only be judged by ear after a whole export.
- "Pictures per second" in Settings: 30, 60, 120 or as fast as the screen. The number is matched to your screen
  so that motion stays even: 60 is 72 on a 144 Hz screen. It is for the view only; videos have their own frame
  rate.
- "Earlier versions..." on the Clips screen brings earlier edits of a demo back. While you work a version is
  kept every ten minutes, and one from before you began; the last 20 stay. Undo takes that step back too.
- If much of your work goes by mistake, at once or bit by bit, the movie as you had finished it is under
  "Earlier versions..." too, also after you closed the program. These have up to ten places of their own.
- "Start over" on the Edit screen makes a clip raw again.
- When edits cannot be saved, a line on every screen says so and why, and the program keeps trying until it
  works. Before, nobody was told and the edits were lost.
- While a demo waits for the files of its server, "Open without them" opens it at once. "Try again" in the
  list of missing files asks the server once more and waits longer for it, and "Open the demo again" shows
  what has come.
- Files fetched from servers take 4 GB at most. The ones used longest ago go first.
- An update download on the start screen can be left with "OPEN THE PROGRAM, FINISH LATER".
- Updates carry the maker's signature. A new version without it is not offered or installed.
- "Report a problem..." in Settings shows the version, your Windows, the graphics card and the last lines of
  the program's log, to read and copy into a report. Nothing is sent by itself, and your Windows user name is
  taken out of the paths. The log is new: `logs\studio.log` in the data folder, two files of at most 1 MB.
- The taskbar button shows how far an export is and flashes when it is done.
- The Export screen shows how long the video will be and about how large. When the disk may be too full, the
  program asks before it starts instead of failing after minutes of work.

### Fixed

Your edits:

- Trimming a clip on the Clips screen changes the movie again after the demo was closed and opened. Before,
  the video kept the old length without a word.
- A change made just before you close the program is saved. If saving fails, or the program does not answer at
  that moment, it asks before it closes.
- When edits cannot be read, the program says so and lets you try again. Before, the demo opened empty and
  the next change replaced the saved edits.
- Edited clips stay in your movie even when the program does not find them again by itself, for example when
  the map is missing. One damaged effect no longer keeps the whole clip list away.
- After "Slow the range" the range still covers what you picked. Before, the next effect reached only about
  half of the slowed part.
- An exported demo file has its edits in a small `.studio.json` next to it. When you open the two, these edits
  are saved right away now, their clip is no longer listed twice, and once you remove it, it stays removed. If
  you already have edits for that demo, you can choose.
- Edits made with a newer version of the program are shown and never written over.

Opening demos:

- A demo whose server is gone waited 20 seconds for every four missing files, at every opening. Now it waits
  about five seconds, and for the next half hour less than two.
- Servers that hand out one file at a time, or hang up for a file they do not have, give far more of their
  files. Many were missing.
- A full disk or a file held by another program while server files are fetched no longer stops the program.
  Two demos that fetch the same file at once no longer spoil it.
- Damaged map, model, sprite and sky files, or ones made to do harm, no longer freeze the program or take all
  the memory. A fetched one is deleted, so that "Try again" gets a good one. A damaged map in your game folder
  is named, with what to do.
- Nor does a demo that was made to do harm: with a player's name of thousands of letters, a small sound that
  unpacks to hours of silence, or a huge edits file next to it.
- Settings can be saved while a demo folder or the game is not there, for example on a drive that is not
  connected, and a game folder on such a drive stays the chosen one. If the settings file is damaged, the
  program says so once instead of losing them silently. If another program has it open, the program says that
  and lets you try again.
- "Show the splash at start" is saved with the rest of the settings. It was saved also when a folder was refused
  and you left with Cancel.
- A match from kill-zone.net is no longer lost when a virus scanner looks at the new demo at the wrong moment.
- "Download and open" did nothing when another download had just opened its demo. The question about a clip you
  added goes away when you open another demo.
- Picking another demo pauses the one that is open, and it goes on when you cancel. Dropping several demos, or
  demos during an export, no longer leaves a pile of windows.
- When a demo was moved or deleted meanwhile, the program says so in plain words. When you drop a folder, it
  says what to do with it.
- An emptied download folder is refused with the reason, as an emptied video folder is. The old one stayed
  without a word.
- "Drop the .dem file to open it." no longer stays in the middle of the window after a file was dragged over it.

Watching and editing:

- With a clip picked, a click on a round, Page Up and Page Down, the Round and Kill buttons and Shift with the
  arrows threw the clip to its last picture. They now leave the clip and go to that moment of the demo, and a
  click on another player shows them from the moment on the screen.
- After a driver update or another restart of the graphics card the view stayed black until the program was
  started again. It now says what happened and usually comes back by itself; if it does not, it tells you to
  start the program again.
- In a clip set to exactly twice the speed the sound went on and off many times a second, in the exported
  video as well.
- One damaged sound file took away the sound of the whole demo and of every video made from it. Now only that
  one sound is missing.
- The list of rounds says in a few words how each round ended, for example "CTs win". The sentences of the game
  were cut off there, "Counter-Terrori...". They are in the tooltip.
- A line such as "The HUD failed to draw" goes away once the HUD works again. It stayed until the program was
  started again.
- After the window had been minimised once, "Reload now" in Settings and "Reload" after a crash left an empty
  window that heard no click until you minimised it again.
- In a narrow window the notes in the top bar could push the Settings button out of the window. Long names
  without spaces no longer run over the edge of a window.
- A paused frame with motion blur or focus could miss a weapon or a player whose file arrived a moment late.
- When a camera move or a focus was worked out in a demo, that demo and its map stayed in memory after you
  opened the next one. The files of maps you opened earlier stayed until you closed the program; now the ones
  used longest ago go.

Exports:

- When the graphics card restarted during an export, for example through a driver update, the rest of the video
  was black and the program said "Video exported". Now the export waits for the card and goes on, or stops and
  says so.
- Without a 3D view an export made a video of the kill feed and the clock on black and said "Video exported".
  Now it says at once that the graphics card does not answer, and what to do.
- When the graphics card's video encoder fails or hangs, the processor makes the video instead of it being
  lost, and the finished video says so.
- A finished video is no longer lost when a virus scanner, a backup or OneDrive looks at it at the wrong
  moment. The program waits, and if nothing helps it keeps the video and says where it is. A video that was
  complete when the program ended gets its name at the next start.
- Windows no longer goes to sleep while a video is exported or the queue runs, also while the sound is mixed or
  the next demo loads. An export that was interrupted by sleep goes on afterwards instead of being deleted.
- Cancel works at every moment, also when an encoder has stopped answering.
- Problems with the video folder are said in plain words before the work begins: the drive is not connected or
  not ready, the disk is full, Windows does not allow it. Some were only called "unknown error".
- The top of a drive, for example a whole memory stick, can be the video folder and the download folder. Before,
  the program said that Windows does not allow it, which was not true.
- A size or frame rate this PC cannot make is said as that, instead of "This PC has no H.264 video encoder". A
  check that went wrong is made again and no longer greys out a format until the next start.
- Two exports of the same movie show the shells of your own weapon flying the same way. Where they flew
  depended on what you had looked at before.
- A clip that you split on the Edit screen and export by itself has the transitions you put between its parts.
  They were left out, and hard cuts came instead.
- A video that came out without sound or without its map says so, in the window and in the queue.
- When the program's window got smaller during an export, "Cancel" and "Close" could be outside of it, and
  nothing else could be pressed. The same happened when many exports of the queue had failed. Error texts of
  exports can be copied now.
- "Show in folder" of a finished export in the queue says why when its file is gone. It did nothing.
- Exporting demo files no longer fails when a clip starts in the first moments of a recording, and a demo file
  that could not be written completely no longer stays in the folder.
- Exports at very high quality onto a slow disk no longer stop with "Body larger than 67108864 bytes", and
  slow exports no longer get slower after a minute.
- The advice for videos without sound on Windows N editions was wrong and has been corrected.

Render queue:

- An export that you add to the queue right before you close the program is there at the next start. It could be
  missing, without a word. If the queue cannot be saved, the program asks before it closes.
- The queue can be looked at and rendered before a demo is open. The Export button was grey until then.
- Cancel while a demo loads stops the queue, and the export stays in line. Before, it was marked as failed and
  the next demo began to load.
- A demo that you drop into the window while demo files are cut has to wait, as it does during a video. Before,
  the next video in the queue failed.
- An export remembers which recording it is from. When the game has recorded over that demo, the queue says so
  instead of making a video of the wrong match.
- A clip that you queued from a dropped demo while the game was still recording it can be rendered once you drop
  the finished recording in. Before, the queue went on asking for a demo that was already open.
- A video keeps the Radar, Scoreboard and Whiteout boxes as they were when you queued it.
- A saved queue that cannot be read for a moment is no longer lost, and the program says when the queue is not
  being saved.

Closing and updates:

- Closing during an export always asks first, also while the sound is mixed or the queue opens the next demo.
- When an update could not be installed, often because of a virus scanner, the program says so and offers the
  download page. The start screen could hang on "EJECTING..." until you ended it in the Task Manager.
- The program no longer runs without a window when its page or the start screen does not come up.
- The update check sent GitHub a number that stayed the same for your copy. It sends none now.

### For contributors

- The tests open a made-up demo on every PC, without the game, and run side by side. A build is started before
  it can be published: it must open a demo, draw it, save an edit and find it again. The upgrade from 3.1.0 is
  tested with the published 3.1.0.

## [3.1.0] - 2026-12-20

### Removed

- The Trainer, with its Steam sign-in, kill-zone.net stats, Practice tab and practice config.
  The program is the same as 2.0.0 again, with no sign-in. A Steam ID saved by 3.0.0 stays in
  the data folder unused, and a `kz_practice.cfg` it wrote stays in `cstrike` until you delete it.

## [3.0.0] - 2026-12-18

### Added

- The Trainer, a fourth screen next to Clips, Edit and Export. It reviews the signed-in player's
  own play in the open demo and finds what went wrong in every round, with 22 fixed rules in four
  groups:
  - aim and movement: shooting while moving, stopping too late, shooting in the air, crosshair
    away from the enemy, long sprays at range, slow reaction;
  - deaths and duels: peeking more than one enemy, peeking again while hurt, dying while
    reloading, dying with a grenade in hand, losing a fight you had the edge in, peeking a held
    angle without utility;
  - teamplay: deaths nobody traded, missed trades, stacking one bomb site, late rotations;
  - utility and economy: flashing your team, flashes that blinded nobody, dying with grenades
    unused, HE grenades that did no damage, buys out of step with the team, weapons lost in a lost
    round.
  No AI and no API keys: the same demo always gives the same review. Every finding shows its
  numbers and the limits they were held against, keeps what happened apart from what to do
  instead, says whether it is measured or estimated, and only blames what the player could know
  at the time. A rule a demo has no data for is listed as "not checked" with the reason.
  Warmup, knife and restart rounds are skipped.
- Steam sign-in for the Trainer (Steam OpenID in the player's own browser, no Steam Web API key).
  The program never sees the password; only the Steam ID is kept, on the PC, until "Sign out".
  The Trainer finds the player by the Steam ID in the demo, or for a demo without Steam IDs by
  kill-zone.net's player pages, never by name alone, and opens only the signed-in player's own
  review. Someone not in the demo, or not signed in, gets a plain message and no review.
- The Rounds tab: every round with side, result, kills and whether the player died, and its
  findings, the most costly first, with a filter for the four groups. Clicking a finding plays it
  from about 3 s before until shortly after, in first person, with Play again, Slow motion, the
  enemy's view and the next and previous finding (N and Shift+N). A proof overlay draws the
  finding's numbers and boxes the players it is about while it plays; it is never in a video.
  Findings are marked on the round strip and the scrubber on this screen only.
- kill-zone.net stats next to the review: the demo's counts beside the match page's, each side
  counted its own way, and the player's own page. The pages are read from the site's HTML, saved,
  and used again without a connection; the review never needs them.
- The Practice tab: habits ranked by cost times how often, and a drill card for the worst three
  with the player's own moments to play, steps with minutes, what counts as passed and what to
  watch for next match. "Save practice config..." shows `kz_practice.cfg` and writes it into
  `cstrike` only on Save, for a local server on the map just played: stock CS 1.6 commands only,
  each with a comment, no bots and no key, mouse, video or sound changes. It never replaces a file
  it did not write and never touches `config.cfg`, `autoexec.cfg`, `userconfig.cfg` or
  `server.cfg`.

### Changed

- Leaving the Trainer puts back the time, camera, watched player, speed and x-ray of the demo.
  Watching demos, Clips, Edit and Export work as in 2.0.0, with no sign-in and no connection.

## [2.0.0] - 2026-12-17

### Added

- A start-up splash: a small camcorder screen with a REC light, a tape counter and loading lines,
  which tears out like a tape when the main window is ready. While it plays, the installed
  version checks for a new release for up to 3 seconds. If there is one it asks "Update now" or
  "Later"; "Update now" shows the download on the splash, then installs and restarts, and a
  failed download offers "Retry". Settings has a switch to turn the splash off.
- Grenades the demo never shows are put back. A demo carries at most 256 objects at a time, and on
  maps full of props a newly thrown grenade often does not fit: the game then plays its bounces
  and the pop but draws nothing. The Studio now draws it from the thrower's throw (16 units ahead
  of the eye) through every bounce the demo recorded to where it went off, for flashbangs, HE and
  smoke grenades, in HLTV demos and your own recordings.
- The radio icon over a team mate's head when they use a radio command, as the server sends it:
  it stays over the player, plays its frames once a second and goes when its time is up or when
  the server takes it away.
- The map's own painted marks and signs (its infodecals). The game puts them on while the map
  loads and keeps them through every round, under bullet marks and sprays; the Studio left them
  out.

### Changed

- Updates no longer download or install on their own, and nothing pops up while the program is
  open. The check every 4 hours only changes the update line in Settings, which now has a
  "Download update" button.
- The view in your own recordings now trails the demo the way the game's playback does: the game
  reads each recorded frame on the first frame it draws after it and shows the view from 20 ms
  before that, so how far it trails depends on how often it draws. The Studio works this out for
  the frame rate of the video it makes, which brings the view to within a few milliseconds of the
  game's. Shots, sounds and weapon animations still come when they are read, ahead of the view, as
  in the game.
- Lighting of players and weapons:
  - The sun comes from the light settings the demo's server sent, not from the map file. The two
    can disagree: on de_tuscan the map's keys give a steep sun, but the game's is flat.
  - Away from the sun, models take the floor's light before any brightness curve, one light cell
    under them, as the engine does, instead of a smoothed and curved value.
  - Dynamic lights (muzzle flashes, explosions) add to that light as the engine does: the shade
    follows the strength of the combined light direction, not its brightest colour.
- Maps with random tiling textures (names starting with "-0" to "-9") now pick a variant for each
  surface from the engine's table, by the surface's place on the texture, instead of the one named
  in the map file. The game draws that table at random each time it starts, so the variants can
  still differ from one game launch to the next.
- Zooming in your own recordings follows your own game, which the demo keeps in your recorded view
  frames, instead of the server: the AWP now stays zoomed as long as it did for you. The scope
  goes with your HUD's zoom, one frame before the picture's, so for one frame the picture is still
  zoomed without the scope, as in the game.
- Your own shells fly out with the speed your game gave them, which the demo keeps in your own
  shot events, instead of the speed worked out from your movement.
- Explosion fire sprites (HE grenades, the C4 and the ones a server sends) start 10 units up and
  rise 8 units a second, as in the game.

- The HUD of your own recordings follows the game in more places, each read from the game's
  client library and checked against clips of the game:
  - The money turns green after a gain and red after a purchase and fades back to orange over
    5 seconds, with the amount gained or spent shown above it for 2.5 seconds when the server
    asks for it (the kill reward, a purchase).
  - The weapon menu is drawn while you pick a weapon by number key: the five rows along the top,
    the open row with its weapons and how many rounds of each you carry, the picked one
    highlighted. It follows your hud_fastswitch.
  - What you buy or pick up is listed on the right for hud_drawhistory_time seconds (5 when your
    config does not set it): ammo with the number of rounds, weapons, armour and other items.
  - The line about the player under your crosshair ("Enemy: arc", "Friend: name  Health: 87%"),
    bottom left or in the middle as your hud_centerid says, in that player's team colour.
  - The kill feed shows the names as they were when the kill happened, so a server's kill-assist
    name ("jean + zywoo") is shown like in the game.
  - The icons on the left are the ones the server sends, in the game's order and colours, so
    the armour reminder after a respawn is shown too, and an icon the server sets to blink (the
    C4 in a bomb site, the armour reminder) blinks red.
  - The round clock is not drawn from the plant until the next round, as in the game, instead of
    a blinking C4 or a red 0:00. From 30 seconds left it flips between full red and orange, faster
    as the time runs out, and it keeps counting down after a round ends.
  - In the freeze time the round clock counts down to the last time the server sent, as the game
    does, so at some round starts it no longer shows a second more than the game.
- The weapon menu sounds: with hud_fastswitch on, the next and previous weapon keys switch at once
  with the sound of picking a row, as in the game.

## [1.7.0] - 2026-12-14

### Added

- A server's own files. A demo lists the maps, models, sounds and sprites its server required.
  They are read from your game folders as before (cstrike_downloads included). Files that are in
  no game folder are now fetched from the download address the demo names, while the demo opens,
  so a demo from a server you never joined shows that server's map, weapon models and sprites and
  plays its sounds. Fetched files go into the program's own folder, never into the game folder.
  Only maps, models, sounds, sprites, a map's texture files and its sky pictures are fetched,
  never programs or scripts, at most 64 MB a file, and only from addresses on the internet.
  "Get missing server files" in Settings turns it off, and "Delete fetched files" next to it
  removes what was fetched.
- What cannot be found falls back to the stock file: a weapon model becomes the stock model of
  that weapon, a player model the stock model of the player's team. "Server files missing" at the
  top of the window opens the list: each missing file, what is shown in its place and why it
  could not be fetched.
- Sounds a server plays through a command in the player's game (a round end jingle, an intro, a
  beep before the match: spk, speak and play) are heard in your own recordings. On the comparison
  clips the round end sound of one server now starts at the same moment as in the game and within
  about 1 dB of it.
- A render queue on the Export screen. "Add to queue" lines up the movie or the clip with the
  format and settings picked at that moment, and "Render all" renders everything in the queue,
  one export after another, under one progress bar. An entry keeps what it was when it was
  added, so you can go on editing. Entries can be moved up and down, removed and tried again; a
  failed one does not stop the others, and Cancel stops the one that is rendering and leaves the
  rest in line. The queue is kept when the program closes, and it can hold exports of several
  demos: it opens each demo itself when its turn comes. (A demo you dropped into the window
  has to be open for its entries to render.)
- Footage settings for people who finish in their own editor: sizes up to 3840 x 2160, 30, 60,
  120 or 240 frames a second, three quality steps (Normal is what exports had before; High and
  Highest double the bit rate each), and the HUD of the whole video as edited, as kill feed and
  crosshair only, or off. Only what your PC can encode is offered: the program tries every size
  and frame rate once when the Export screen is first shown and greys out the rest.
- Vertical video: 1080 x 1920 and 2160 x 3840, drawn from the 3D scene at that shape, not cut out
  of a wide picture. By default it is the middle of what the player saw, as tall as the game's
  picture; "View" opens the angle in two steps. The HUD is laid out for the tall screen at the
  size it has in the game, and the view on the Export screen shows the framing you will get.

## [1.6.0] - 2026-12-14

### Added

- Motion blur on the Edit screen, as a camera makes it. Every frame of the video is the average
  of up to 64 moments of the demo, the way people record the game at 1000 frames a second and
  blend it down, so fast turns smear and what stands still stays sharp. One slider, Amount, sets
  how long the shutter is open: 50% is the look of a film camera, 100% the most blur. It follows
  the speed line (slow motion blurs less, as it would through a camera), and the HUD is never
  blurred.
- Focus on the Edit screen: real depth of field. A player or a fixed distance is in focus and
  things nearer and farther blur as through a lens, also behind smoke and glass and with the x-ray
  on. Locked on a player, the focus follows their head. Focus keys pull it from one player or
  distance to another, easing in and out: G or "Add focus key" puts a key at the playhead, a
  double click on the Focus lane puts one at the mouse, and each key has its own strength. The
  weapon in hand stays sharp.
- Both are effects with a lane of their own on the timeline: add them to the picked clip or to a
  range like x-ray and HUD, drag them to move and resize them, and they go with their clip.
- While the movie is paused, the frame under the playhead is drawn the way the export will make
  it: first as before, then it sharpens up over a few moments. Playback on the Edit screen leaves
  motion blur and focus out so that it keeps up.
- "Blur quality" on the Export screen: Fast, Good or Best (16, 32 or 64 pictures a frame). More is
  smoother and takes longer. Only frames with motion blur or focus take longer to export: 10
  seconds of video with both took about 40 seconds at Good on the development PC, against 3
  seconds without, and motion blur alone about 18 seconds.
- The sounds your own weapon makes while its animation plays, in your own recordings: magazine out
  and in and the bolt on a reload, the bolt of the AWP after a shot, the clicks of
  the C4 keypad while planting, the pin of a grenade, the slide and the silencer. The game makes
  these itself from the weapon model, so a demo holds no sound for them and the Studio played
  none.
- The sound of the weapon menu: the short tone on every number key that changes weapon, the step
  and the confirm sound when a row holds several weapons. It follows your own hud_fastswitch
  setting, as the game does when it plays the demo.
- Every radio call of your team ("Fire in the hole!", "Enemy spotted", "Roger that"). Until now
  only the lines at the start and the end of a round and the bomb lines were played, and the line
  at the start of a round was a guess.
- The map's own sounds: crickets on de_nuke, wind, machines. They loop as in the game and are
  picked up in the middle wherever playback or a clip starts.

### Changed

- Edits are saved in a new version, because 1.5 does not know motion blur and focus. An edit made
  in 1.5 opens unchanged, and the data as 1.5 saved it is left on the PC as a backup.

### Fixed

- The beeps of the planted bomb were cut short by bullet impacts and by each other, and the long
  beep before the explosion ended early. They now ring out as in the game.
- Your own footsteps were louder than everybody else's. The Studio read their volume and their
  reach the wrong way round.
- In an exported video the sound stayed at your body after you died. It now goes with the picture
  to the team mate you watch, so their shots are heard and shots near your body are not.
- A sound that the server stops by name no longer stops other sounds on the same channel.
- At the start of a new round the Studio played your team mates picking up their weapons at the
  spawn while you were still somewhere else. The game never starts a sound that is out of earshot
  at the moment it begins, and now the Studio does not either.

## [1.5.0] - 2026-12-14

### Added

- Ready-made camera moves on the Edit screen, under "Camera moves" next to the fly camera. One
  click adds the move at the playhead, with no keys to set:
  - "Orbit": the camera circles the player and keeps looking at them. Distance, height, how many
    degrees it turns, where it starts and which way round are sliders in its settings.
  - "Follow from behind": the camera stays behind and above the player and looks the way they
    look. Quick flicks of the player turn it over half a second instead of whipping it round.
  - "Push in on a kill": the first person view closes in on the kill nearest the playhead and
    opens up again after it. It is an ordinary field of view effect with three keys, so it can be
    changed like any other.
  - "Victim's view": the kill nearest the playhead through the eyes of the player who is killed.
- Orbit and follow go with the player as they move, can be put on the clip's player or on a player
  killed in the clip, and stay out of walls: next to one the camera moves in front of it. Like a
  camera path they show the player's own body, without the weapon in hand and the crosshair.
- "Turn into a camera path" in the settings of an orbit or a follow camera makes it a camera path
  that flies the same way, with a key about every 0.4 seconds, to change by hand.
- A Whiteout box next to the Scoreboard box. An HLTV demo does not hold what a player saw when a
  flashbang went off, so the game shows no whiteout there; the Studio works one out from the
  grenade. With the box off the picture stays as the game shows it. It is on unless you switch it
  off, and it works in the view and in exported videos. A whiteout the demo does hold (your own
  recordings) is always shown.

### Changed

- Edits are saved in a new version, because 1.4 does not know the orbit and follow cameras. An
  edit made in 1.4 opens unchanged, and the data as 1.4 saved it is left on the PC as a backup.

### Fixed

- Blood from a hit looks like the game's. A hit used to throw 14 small drops that stayed close to
  it. It now throws as many as the game does (more for a harder hit), they fly out as fast and as
  wide, are the game's size, one shade darker than the spray, and are gone after 1 to 2 seconds. A
  drop that reaches a wall falls down along it and stays on the floor.

## [1.4.0] - 2026-12-13

### Added

- A speed line for every clip on the Edit screen, in the timeline's Speed lane. Double click the
  lane (or press R at the playhead) to add a point, drag a point up or down for its speed and
  sideways for its time, drag the line between two points to change both. The speed goes from
  0.1x to 4x and is written on every flat stretch and next to the mouse while you drag.
- Each point has a handle on both sides that sets how long the speed eases into and out of it, so
  a change of speed can be a hard cut, a straight ramp or a soft curve.
- "Keep the clip's length": with the box ticked, changing one part of the speed line makes the
  rest of the clip faster or slower so that the clip stays as long as it was. When the 0.1x and
  4x limits do not allow it, the Edit screen says how long the clip is now and how long it was.
- "Slow the range" puts ready slow motion on the picked range (the whole clip without one), and
  "Reset" takes a clip back to normal speed.
- A Scoreboard box next to the Radar box. With it on, the game's scoreboard is drawn wherever the
  player held it open while recording, in the view and in exported videos. It is off unless you
  switch it on. The board is the game's own: server name, HP, Money, Score, Deaths and Latency, both
  teams and the spectators. The Steam avatar next to your own name is not drawn.

### Changed

- Slow motion and speed ramps are now the speed line instead of separate speed effects. Every
  frame of the video is still drawn from the demo at its own moment, so slow motion stays sharp
  at any speed.
- Speed effects in edits from earlier versions become speed lines the first time the demo is
  opened: the same speed over the same part of the clip, and the clip as long as it was. The old
  data is left on the PC as a backup.

### Fixed

Second batch of fixes from comparing the Studio with the game itself, frame by frame, on the same
moments of the same demos: other players, the map, and the player's own HUD.

- Other players move evenly. Between two updates from the server they used to stand still for a
  moment and then jump the whole step, which showed as a stutter in a 60 frames a second video.
  They are now on the line from one update to the next, as the game draws them.
- In your own recordings other players are drawn as far behind as the game draws them: one update
  plus your own `ex_interp` setting (read from your config, as the game clamps it). Against the
  game's recording of the same moment a running player was up to four frames ahead; now he is
  within a quarter of a frame.
- Thrown grenades, dropped weapons and other moving things follow the same rule, so a grenade in
  flight no longer moves in small jumps.
- Legs of other players follow the game's own rule. The game keeps a running state for every
  player's legs: the cycle goes on by the distance moved in all directions, wraps at the length of
  whichever leg animation is in use, runs on time while standing or in the air, and the legs turn
  towards the view gradually when the player stops. The Studio worked the stride out from the
  distance walked on the ground, which gave a different pose from the game at the same moment.
- A change of animation (aiming to shooting, shooting to reloading) blends over 0.2 seconds
  instead of snapping.
- Lamp glows fade with distance, keep their size on screen and are hidden when something is in
  front of them. On de_tuscan a lamp seen from far away washed a whole passage end out in white.
- Lights that the server has switched off stay dark. The Studio drew every light of a map as
  switched on. A flickering light is steady at its mean brightness.
- A model that a server hangs on a player (the rifle on the back that some servers add) is drawn
  on that player. It was drawn at the middle of the map instead.
- A dead body keeps the bomb pack or the defuse kit the player was carrying.
- HUD numbers and icons are as bright as the game's. The game adds them to the picture; the Studio
  laid them over it, which dimmed them most on bright ground. While you are blinded by a flashbang
  they now fade into the white as they do in the game.
- Kill feed lines stay as long as your own `hud_deathnotice_time` says (the game's 6 seconds when
  it is not set).
- Radio lines ("jean (RADIO): Fire in the hole!") and chat lines are drawn in exported videos, at
  the lower left, five at most, and they leave the screen when the game takes them away. Lines
  that a server prints with a sender of its own get the colour the game gives them.
- The game's lines in the middle of the screen are all there ("You must be standing on the ground
  to plant the C4!", "Defusing bomb WITH Defuse kit.", "darkk dropped the bomb"), in the game's
  colour, and each stays 2 seconds as in the game. They used to stay 3 to 5 seconds.
- The plant and defuse progress bar is drawn.
- The red marks around the crosshair that show where damage comes from are drawn.
- After you die: the black bars are the game's height, the top right also shows your money and
  the game's stopwatch, the clock reads as the game writes it (1:07), and the name line at the
  bottom follows the game ("jean (61)", then the team mate you watch with their health). "Press
  DUCK for Spectator Menu" is shown. The "Map:" line the game does not have is gone.

## [1.3.0] - 2026-12-13

### Added

- Camera paths on the Edit screen. Turn on the fly camera (F), fly to a spot with W A S D and the
  mouse, and press C (or "Add camera key") to drop a key at the playhead. Move the playhead, fly
  somewhere else, drop another: the camera flies from key to key, easing in at the first and out
  at the last. Place, direction and field of view all move smoothly through the keys. One key by
  itself is a still camera, and there is no minimum number of keys.
- The path is drawn in the 3D view while the fly camera is on: a line through the keys, a square
  for each key and a dot where the camera is at the playhead. Drag a square to move that key.
  Press Play to see the movie through the path camera, exactly as it will be exported.
- Keys show as diamonds on the camera lane of the timeline. Click one to go to it, drag it to
  change its time (it stops at its neighbours), press Delete to remove it. With the playhead on a
  key, "Add camera key" stores the fly camera over it. Undo and redo cover all of it.
- Each camera key has its own field of view (10 to 150, 90 is the game's normal view).

### Changed

- Zoom is now field of view keys ("Add field of view key", or V, on the Edit screen in first
  person). The picture is drawn at the zoomed field of view instead of being enlarged afterwards,
  so it stays sharp, and it stacks with a scope's own zoom. The "Field of view" effect button adds
  a ready zoom in, hold and zoom out that you can reshape key by key.
- Zooms in edits from earlier versions become field of view keys the first time the demo is
  opened, with the same amount of zoom and the same ease in and out. A zoom that aimed at a point
  away from the middle of the picture now zooms into the middle, because a field of view cannot
  aim off centre. Still free cameras become camera paths with one key. The old data is left on
  the PC as a backup.

### Fixed

First batch of fixes from comparing the Studio with the game itself, frame by frame, on the same
moments of the same demos.

- Your own weapon now plays its firing animation and shows its muzzle flash. The game plays both
  from the shot itself, which the Studio did not read. The USP without its silencer flashes too,
  and a pistol's last round leaves the slide back.
- The weapon in hand sits where the game draws it: one unit lower, it stays put on the screen while
  the recoil settles instead of sinking, and it sways with your steps.
- The weapon and sleeve glow for a moment after each shot, the way the game lights them.
- A muzzle flash lasts one frame, as in the game.
- The Galil and the Famas no longer throw black blobs and yellow streaks into the air: their
  bullets went off in random directions because these two weapons store their recoil differently.
- No more bright bullet trails. The game draws none for ordinary shots.
- Sparks and wall dust from bullet hits are the size and brightness the game shows.
- Grenade blasts are no longer too bright, their smoke is nearly black and hides the fire behind
  it, as in the game.
- The radar is drawn in exported videos. It follows your `cl_radartype` (solid or see-through) and
  shows what the game shows: your team mates, the bomb carrier in red, and for terrorists the bomb.
- The ammo count is back on demos from servers that send an empty weapon message after every shot.
- HUD pictures go through the game's gamma setting like everything else, so the solid radar has
  the game's green.
- The weapon and hands take the colour of the sunlight they are in, as in the game. In the sun of
  de_mirage they came out nearly white.
- When you die, the view shows your own body and the black bars top and bottom, as the game does.
- The sniper scope's circle is the game's size, with black all round it.
- Blood no longer hangs in front of the camera after you are hit: the drops scatter and fall.
- Smoke grenade clouds thin out and end when the game's do: the outer puffs after about 16 seconds,
  the inner ones after about 26, and they are never fully solid. Small puffs rise from the grenade
  while it smokes.
- Shell casings fly the way the game throws them: your own leave the weapon's ejection port and
  cross the view, each weapon with its own speed and spin. The numbers are the game's own.

## [1.2.0] - 2026-12-12

### Changed

- Making a video is now three screens, picked at the top of the window: Clips, Edit and Export.
  - Clips: watch the demo, set where each clip starts and ends, keep the ones you want for the
    movie or throw them away. A single clip can go straight to Export.
  - Edit: the kept clips on one timeline. Split, trim, delete and reorder them; the clips after a
    change close up by themselves, and a clip's effects move with it. The effects (x-ray, zoom,
    speed, HUD, camera) and the transitions between clips live here. Kills, deaths and bomb moments
    are marked on the timeline.
  - Export: format, size, frame rate and the export itself, for the movie or for one clip.
- Editor keys on the Edit screen: J / K / L to play backwards, stop and play forwards, I / O for a
  range, Q / W to trim to the playhead, M for a marker, the arrow keys for one frame, Delete to
  remove and close up.
- Edits saved by earlier versions are converted the first time a demo is opened: trims stay on the
  clips, a stitched list becomes the movie, and effects and cuts go with their clip. The old data
  is left on the PC as a backup.

### Added

- Undo and redo (Ctrl + Z, Ctrl + Y) for everything done to clips and the movie.
- The pieces of a clip can be put in any order on the timeline.

## [1.1.0] - 2026-12-11

### Added

- First-person weapon animations for every player, not only the one who recorded the demo: drawing
  a weapon, reloads (shotguns shell by shell), pulling the pin and throwing grenades, knife slashes
  and stabs, and planting the bomb. Shots cycle through the weapon's shot animations.

### Changed

- Lighting uses the gamma and brightness from your own Counter-Strike config, with the game's own
  formula, so dark corners look as bright as they do in the game.
- Smoke grenade clouds are built like the game builds them: puffs thrown outward plus two rings
  around the grenade. They last about 30 seconds and thin out at the edges as in the game. Each
  grenade used to draw two clouds on top of each other.

## [1.0.2] - 2026-12-11

### Fixed

- Checking for updates no longer fails with "unexpected error". Copies of 1.0.0 and 1.0.1 cannot
  find this update by themselves: install 1.0.2 once by hand, later updates arrive on their own.

## [1.0.1] - 2026-12-11

### Fixed

- X-ray now shows players hidden inside or behind smoke, not only players behind walls.
- Dropped guns and the bomb no longer float in the air; they rest on the floor.

## [1.0.0] - 2026-12-10

First public open-source release.

### Added

- 3D demo viewer for Counter-Strike 1.6 demos (own recordings and HLTV demos, protocol 48), drawn
  from the user's installed game files: map, players, weapons, grenades, effects and the CS 1.6 HUD.
  First person, chase and free cameras, x-ray, round strip, kill and round navigation.
- Automatic clip detection per player: multi-kills (2K, 3K, 4K, ACE), won clutches and special kills
  (headshot, wallbang, noscope, through smoke, jump shot), plus clips marked by hand.
- Raw clip export to MP4 (H.264 + AAC) at 1920x1080, 1280x720 or 1440x1080, 60 or 30 fps, and export
  as a trimmed `.dem` demo file.
- Optional editing tools: trim, split, delete pieces, x-ray, zoom, slow motion and speed ramps, HUD
  and camera changes over a range, and stitching clips with transitions.
- Windows installer (per user) and portable zip. (The update check of this version and of 1.0.1 does not
  work, see 1.0.2.)
- kill-zone.net tab in Open Demo: lists the matches of the kill-zone.net pug stats site and downloads
  and opens their HLTV demos, with progress and Stop.
- No account or sign-in needed. Own demos open and export without any connection; the only network
  requests are the kill-zone.net tab and the update check of the installed version.

[3.8.1]: https://github.com/cs-demo-studio/cs-demo-studio/releases/tag/v3.8.1
[3.8.0]: https://github.com/cs-demo-studio/cs-demo-studio/releases/tag/v3.8.0
[3.7.0]: https://github.com/cs-demo-studio/cs-demo-studio/releases/tag/v3.7.0
[3.6.0]: https://github.com/cs-demo-studio/cs-demo-studio/releases/tag/v3.6.0
[3.5.0]: https://github.com/cs-demo-studio/cs-demo-studio/releases/tag/v3.5.0
[3.4.0]: https://github.com/cs-demo-studio/cs-demo-studio/releases/tag/v3.4.0
[3.3.0]: https://github.com/cs-demo-studio/cs-demo-studio/releases/tag/v3.3.0
[3.2.0]: https://github.com/cs-demo-studio/cs-demo-studio/releases/tag/v3.2.0
[3.1.0]: https://github.com/cs-demo-studio/cs-demo-studio/releases/tag/v3.1.0
[3.0.0]: https://github.com/cs-demo-studio/cs-demo-studio/releases/tag/v3.0.0
[2.0.0]: https://github.com/cs-demo-studio/cs-demo-studio/releases/tag/v2.0.0
[1.7.0]: https://github.com/cs-demo-studio/cs-demo-studio/releases/tag/v1.7.0
[1.6.0]: https://github.com/cs-demo-studio/cs-demo-studio/releases/tag/v1.6.0
[1.5.0]: https://github.com/cs-demo-studio/cs-demo-studio/releases/tag/v1.5.0
[1.4.0]: https://github.com/cs-demo-studio/cs-demo-studio/releases/tag/v1.4.0
[1.3.0]: https://github.com/cs-demo-studio/cs-demo-studio/releases/tag/v1.3.0
[1.2.0]: https://github.com/cs-demo-studio/cs-demo-studio/releases/tag/v1.2.0
[1.1.0]: https://github.com/cs-demo-studio/cs-demo-studio/releases/tag/v1.1.0
[1.0.2]: https://github.com/cs-demo-studio/cs-demo-studio/releases/tag/v1.0.2
[1.0.1]: https://github.com/cs-demo-studio/cs-demo-studio/releases/tag/v1.0.1
[1.0.0]: https://github.com/cs-demo-studio/cs-demo-studio/releases/tag/v1.0.0
