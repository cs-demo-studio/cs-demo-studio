# Is it safe?

- [Who makes it?](#who-makes-it)
- [Is it a virus?](#is-it-a-virus)
- [Can I get VAC banned for using it?](#can-i-get-vac-banned-for-using-it)
- [Is the x-ray a wallhack?](#is-the-x-ray-a-wallhack)
- [Why does Windows warn me?](#why-does-windows-warn-me)
- [Check the file](#check-the-file)
- [What goes over the network](#what-goes-over-the-network)
- [Sharing a clip](#sharing-a-clip)
- [Why does it need my game?](#why-does-it-need-my-game)
- [What it writes on my PC, and how to remove it](#what-it-writes-on-my-pc-and-how-to-remove-it)

## Who makes it?

jean, the owner of this project on GitHub. You can
[ask a question or report a problem](https://github.com/cs-demo-studio/cs-demo-studio/issues/new/choose) here. That is public, so for
a security problem there is [a private way](../.github/SECURITY.md).

## Is it a virus?

No, and you can check it:

- The source code is public, and the installer is built from it by GitHub, not on somebody's PC. [Check the file](#check-the-file)
  shows how to see that for the file you have, and how to have it scanned.
- It installs nothing else and shows no adverts. It needs no administrator rights and no Steam password, and it does not touch
  the files with your Steam login. It needs no account either, only [sharing a clip](#sharing-a-clip) does.
- Nothing keeps running after you close its window, and nothing starts with Windows.

## Can I get VAC banned for using it?

The program does not touch your game:

- It never starts Counter-Strike or Steam.
- It does not look into a running game, and loads nothing into it.
- It changes nothing in the game's folder. (It only writes there if you choose that folder yourself for your videos or downloads.)
- It never joins a game server, and it never asks for your Steam account.

It opens the demo file, and from your Counter-Strike folder it reads what it needs to show the match: maps, models, textures,
sounds, fonts, spray logos, and your settings for the crosshair, the colors and the brightness. Then it draws the match itself,
in its own window. To find the game it reads where Steam is installed and Steam's list of game folders (`libraryfolders.vdf`),
and looks at the usual folders on the drives C to F. When the game is in none of them, it goes through the folders in Windows'
list of installed programs and looks for `cstrike` in each. (It asks Windows for these with Windows' own `reg.exe`, and once
more through `cmd.exe` when letters of a name got lost on the way.) It never opens the files that keep you signed in to Steam.

VAC is Valve's anti-cheat system. Valve [says](https://help.steampowered.com/en/faqs/view/571A-97DA-70E9-FF74) that it bans for
cheats, and for changes to the game that give one player an advantage. This program is neither. Only Valve itself can give a
guarantee: if you still worry, close the program before you join a server.

## Is the x-ray a wallhack?

No. It is an effect for your video: the enemy behind the wall just before he is shot through it, for example. It works in
recorded matches only. The program has no way into a running game, so it cannot show you anything there.

## Why does Windows warn me?

At the first start Windows may say "Windows protected your PC" and name an unknown publisher. The program is not signed: a
certificate that tells Windows who made a file costs money every year, and this program is free. Windows warns about such
files until many people have used them.

Your browser may hold the download back for the same reason ("not commonly downloaded"). Choose to keep it: that only saves the
file, it does not start it.

The warning does not say that something was found in the file. It also does not say that the file is fine. So check the file
first, as described below. If the scan found nothing and the number is the one in GitHub's record, click **More info** and then
**Run anyway**.

**Windows 11 blocks it, and there is no "Run anyway"?** That is Smart App Control, which is switched on in some copies of
Windows 11. It blocks programs without a certificate that it does not know, and as
[Microsoft says](https://support.microsoft.com/windows/smart-app-control-faq-285ea03d-fa88-4d56-882e-6698afdb7003), a single
program cannot be let through. As long as it is on, this program does not start there. Switching it off is up to you, and it
counts for every program on the PC.

## Check the file

Only download the program from this project's
[Releases page](https://github.com/cs-demo-studio/cs-demo-studio/releases/latest).

**Is something bad in it?** Let a virus scanner look at it, your own or [virustotal.com](https://www.virustotal.com/), which asks
many of them at once. If one complains, do not start the file, and
[report it](https://github.com/cs-demo-studio/cs-demo-studio/issues/new/choose) with the name of the scanner.

**Was it built from the public source code?** Since version 3.2.0 GitHub keeps a signed record of the files it built for this
project. You can compare your file with it, without an account:

1. Delete older setup files of this program from your Downloads folder. Open the folder, type `powershell` in its address bar and
   press Enter.
2. Run this. It shows the SHA-256 of your file, a kind of fingerprint:

   ```powershell
   Get-FileHash .\CS-Demo-Studio-Setup-*.exe | Format-List
   ```

3. Open [GitHub's records](https://github.com/cs-demo-studio/cs-demo-studio/attestations) and click your version. Under
   **Subjects**, at the end of that page, the setup file has to have the same number. (Capital or small letters make no difference,
   and "sha256:" in front does not belong to it. If a version is listed twice, one of the two has to match.)

If the number is not there, do not start the file, and report that, too. If it is, GitHub built your file from the public code,
and nobody changed it afterwards. This does not show that the code is good: that you can only see by reading it. Developers can
[build the program themselves](BUILDING.md).

GitHub's command line tool, [gh](https://cli.github.com/), does the same in one step. It needs a free GitHub account, and
`gh auth login` the first time:

```powershell
gh attestation verify (Get-Item .\CS-Demo-Studio-Setup-*.exe) --repo cs-demo-studio/cs-demo-studio
```

When all is well it says `Verification succeeded!` and names `cs-demo-studio/cs-demo-studio` as the build repo.

For the portable zip put its name in the place of the setup file, and have only one of these files in the folder.

**What about updates?** From version 3.2.0 on the program only takes an update that is signed with the project's own key. jean
signs every version on their own PC, and the key is not on GitHub. So somebody who gets into the GitHub
account could put a file there, but installed copies would not take it. (This key is not the certificate Windows looks for.)

## What goes over the network

The program does not collect anything, and it does not send your name, your demos or your videos anywhere by itself. It makes these
requests, and no others:

- **GitHub**, when you start the program, every four hours while it is open, and when you click **Check for updates**: whether
  there is a new version. This check has no switch, but nothing is downloaded until you say so.
- **nyc.kill-zone.net, the10man.net or a site you added**, when you open its list in Open Demo: the public list of demos, up to
  ten pages at a time. That is when you click its tab, **Refresh** or **Read more**, use **Find** in a list that was not read yet,
  or click **Open Demo...** and this was the last tab you used.
- **A site that you add:** the page you entered, the pages you pick, and any page these embed or forward to.
- **The place where a demo is kept**, when you download it: the demo, and the page about it if the link leads to one. That can be
  another place than the site with the list, and it can see which site you came from, as when you click a link in your browser.
- **The web address that a demo's server gave its players**, and any address it forwards to, when you open a demo and you do not
  have its map, or other files of that server.
- **clips.pugstars.xyz**, the clip site, when you [share a clip](#sharing-a-clip) and press **Upload**, and when you press **Sign
  out** in the program. If you cancelled a clip while that site could not be reached, the program asks it again until the clip is
  deleted, for 30 days at most: after a minute and then less and less often while it is open, and at its next start.

When the program starts, it only contacts GitHub, and the clip site if there is still a clip like that to delete. As with every web
page, whoever runs these places sees your internet address (IP).

**Missing maps and sounds.** The game downloads the maps, models and sounds of a server when you join it. The program gets them
from the same address, which is written in the demo. This is on from the start, and the program does not ask. To stop it, switch
off **Get missing server files** in Settings. Because a demo can come from a stranger, there are limits:

- It only takes maps, textures, sky pictures, models, sounds and sprites, never programs or scripts, and checks that each file is
  what it claims to be.
- It only asks addresses on the internet, never your own network, and puts the files into its own folder.
- Some servers give these files only to the game. So the program calls itself "Half-Life" when it asks for them. It is a plain file
  download, and it never connects to the game server.

Everything else works without a connection, including exporting. The program's window talks to a small server inside the
program, which only answers this PC (127.0.0.1).

**Report a problem...** in Settings shows a text about the program and this PC (version, Windows, processor, memory, graphics
card, the open demo's map) with the last lines of the log. The names of demos and videos, their folders and the address of a
demo's server can be in it. The program takes your Windows user name out. Everybody can read what is posted on GitHub, so read the
text first, and take out what you do not want to show. It is only sent when you paste it somewhere yourself.

## Sharing a clip

This is the only way the program puts anything of yours on the internet, and nothing is sent before you press **Upload** in the
window **Share clip** or **Share movie**. Then this goes to [clips.pugstars.xyz](https://clips.pugstars.xyz):

- the video of this clip as you see it, with the names and the chat in it; six seconds of it, small and without sound, for the
  lists of the site; and a smaller copy of the whole video for slow connections;
- one picture out of it, in two sizes;
- the title that you see in the window, and whether the clip is shown on the home page;
- the map, the name of the player in the clip, and what the program calls it ("4K", "1v1 clutch");
- the kills in it: when they are in the video, with which weapon, whether it was a headshot, and the names of both players;
- how long the video is, its width, height and frame rate, and size and checksum of each file.

These are the names that the players had in the match. Your demo stays on your PC, and so do your edits, your settings and the
name of your Windows user. When you cancel, or close the program in the middle, it has the site delete what is there of the clip.
When the site cannot be reached in that moment, it keeps the number of the clip in a file and has it deleted as soon as it can. The
site itself deletes an upload that is not finished after six hours.

Everybody who has the link can watch and download a shared clip. Its page shows the name of your account, and your Discord picture
if you use Discord. With the tick **Show it on the home page**, which is set at first, it is also in the lists and in the search of
the site, and search engines can find it. While you are signed in there you can change the title and the tick, or delete the clip.

To upload you need an account on the site. It is free, and the site is run by jean, too: see its
[rules](https://clips.pugstars.xyz/rules), also for people who are in somebody's clip, and
[what it stores about you](https://clips.pugstars.xyz/privacy). You sign in in your own browser, so the program sees neither your
password nor your email address. It gets a key for uploading and deleting clips there, and the name of your account. Windows
encrypts both on your PC, so that only your Windows user can read them; where it cannot, the program forgets them when it ends.
**Sign out**, in that window or in Settings, deletes them and tells the site, if it can be reached, that the key is not valid any
more. While you sign in, the program waits for the answer of your browser at an address of this PC (127.0.0.1), for ten minutes at
most.

## Why does it need my game?

The game's maps, models, sounds and HUD graphics belong to Valve and cannot be shipped with this program. It uses the ones on
your PC instead. Without Counter-Strike 1.6 it has nothing to draw a match with.

## What it writes on my PC, and how to remove it

- `%LOCALAPPDATA%\Programs\cs-demo-studio`: the installed program. The portable one stays where you unzip it.
- `%LOCALAPPDATA%\cs-demo-studio-updater`: the installer, kept for updates (one or two copies).
- `%APPDATA%\CS Demo Studio`: settings, edits, the log, your sign-in for the clip site, if you have one, and the numbers of clips
  that are still to be deleted there. The files fetched
  from servers are in its folder `server-files`, 4 GB at most. **Delete fetched files** in Settings empties it, and your edits stay.
  A clip that is being shared lies in its folder `tmp` until it is uploaded.
- `Videos\CS Demo Studio`: your exported videos and demo files.
- `Downloads\CS Demo Studio`: demos you downloaded with the program. From a zip it takes only the demos.

The installer also tells Windows that the program opens demos (`.dem`), for your Windows user only. If another program for demos is
there already, a double-click goes on opening them with that one.

It installs for your Windows user only and needs no administrator rights. The portable zip runs without installing, but it keeps
its settings, videos and downloads in the same folders.

To remove it, open **Settings > Apps** in Windows, pick **CS Demo Studio** and click **Uninstall**. That takes away the program,
its shortcuts and what it told Windows about demos. A portable copy you just delete. The other folders stay in both cases, so that your edits, videos and demos
are not lost: delete them by hand if you do not want them any more.

If you had version 3.1 or older, the folders with your settings, videos and downloads have the program's old name, Kill-Zone
Demo Studio, and the program is in the old folder `killzone-demo-studio` under `%LOCALAPPDATA%\Programs`.

## Found a mistake on this page?

Please [say so](https://github.com/cs-demo-studio/cs-demo-studio/issues/new/choose). Security problems: see the
[security policy](../.github/SECURITY.md).
