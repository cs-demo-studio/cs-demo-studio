# Releasing a new version

A version is built by GitHub Actions and published by the owner. Pushing a tag `v<version>` starts
`.github/workflows/release.yml`: it tests and builds the program on a machine of GitHub and puts the
files on GitHub as a **draft**. Nobody sees a draft, and no copy of the program is offered it. The owner
then signs the draft on their own PC and publishes it with `tools/publish-release.ts`. From that moment
installed copies offer the update, at their next start or within four hours. Portable copies from 3.2.0 on
say that there is a new version.

## Once: the keys that sign updates

Every copy from version 3.2.0 on takes only updates that are signed with one of the keys in
`electron/updatekeys.ts`; older copies do not check. Somebody who gets into the GitHub account can put a
file there, but cannot sign it. (The signature says who released a version, not what is in it: a bad package
among the program's own would be signed along.) The keys are made once, on the owner's PC, in a folder
outside of any repository:

```powershell
node tools/update-key.ts C:\update-keys
```

It makes a main key and a spare one: the two files whose names begin with `SECRET`. It also prints two lines
for `electron/updatekeys.ts`, which are in `public-lines.txt` too. Commit these lines: they are the public
halves. Then move the spare key, and a copy of the main one, to a USB stick or another place that is not this
PC.

- The private keys, and what is in their files, never go into the repository, a chat, a mail or a cloud folder.
- If one of them got out before a release was signed with it, delete both and make new ones.
- If one of them got out later, make new keys in another folder, put their lines in the place of the one that
  got out, and release that version at once, signed with the other old key. Until a copy has taken it, somebody
  with the key that got out and with access to the GitHub account could send it a false update.
- If the main key is lost, sign with the spare one, and bring a new spare key in that release.
- If both are lost, installed copies take no update any more. People would have to download the next
  version by hand.
- A new key first has to come in a release that is signed with an old one, because a copy only knows the
  keys it was built with.

## Steps

1. Update `docs/CHANGELOG.md` with the changes of the new version.
2. Set the version in `package.json` and `package-lock.json`. It must be higher than the last release,
   because installed copies never move to a lower or equal version:

   ```powershell
   npm version 3.8.1 --no-git-tag-version
   ```

3. Copy `docs/release-notes/TEMPLATE.md` to `docs/release-notes/v3.8.1.md` and fill it in. It becomes the text of
   the GitHub Release, which is the first page many people see. When a screen on the page looks different in the
   new version, make its picture in `docs/images` again.
4. Commit and push, without a tag yet:

   ```powershell
   git add -A
   git commit -m "Release 3.8.1"
   git push origin main
   ```

5. Wait until both checks of this commit are green on the Actions tab: "Build and test" and "Upgrade from
   3.1.0". The second one installs a real 3.1.0 on a machine of GitHub, works with it, lets its updater
   install the new version and looks whether everything is still there.
6. Now the tag:

   ```powershell
   git tag v3.8.1
   git push origin v3.8.1
   ```

7. Wait for the Release workflow. It ends with a draft on the Releases page. Do not press "Publish release"
   there: the signature is still missing. Copies from 3.2.0 on would refuse the version, and older ones would
   offer it before you have tried it.
8. Download the portable zip of the draft and try the program yourself, because the checks do not see
   everything. Close the installed program first, or its window comes up instead: Settings has to say CS Demo
   Studio 3.8.1. Play a clip with sound, export a video and a demo file, and watch both. Share a clip without the
   tick **Show it on the home page**, open its link, also on a phone, and delete it there with **Change or delete**.
9. Check the draft without publishing, in the folder the tag was made in:

   ```powershell
   node tools/publish-release.ts 3.8.1 --key C:\update-keys\SECRET-update-key-main.pem --dry-run
   ```

10. The same without `--dry-run`. It asks for the version once more and then publishes.

What `tools/publish-release.ts` checks before it asks: the upgrade test of the tag's commit has passed; the
installer is the one that `latest.yml` names; GitHub's attestation says that all files were built by this
repository's Release workflow from the commit the tag names in your folder; the key is one that this version,
and the version people have now, know. It uploads the signature (`latest.yml.sig`), downloads everything once
more and looks at it the way an installed copy will. It needs the GitHub command line tool (`gh`), signed in.

If something is wrong with a draft, delete it on the Releases page and take the tag back, then fix it and go
on from step 4:

```powershell
git push origin :refs/tags/v3.8.1
git tag -d v3.8.1
```

If a version was published on the web page after all, make it a draft again and go on from step 9:

```powershell
gh release edit v3.8.1 --draft
```

If it was out for more than a moment, somebody may have it already. Then its files stay as they are.
Once a version is published, a mistake in it is fixed with a higher version, never by exchanging its files.

## The old address

Up to version 3.1 this repository was `kill-zone-studio` in the account `dungeonmasterx69420`. Copies from that
time ask for updates there. GitHub sends them on to the new address, but only for as long as nothing else has
the old name, and these copies check no signature. So this holds for good:

- Never make a repository or a fork called `kill-zone-studio` in that account again.
- Never rename or delete that account. Whoever took its name could offer those copies any program.

## What the workflow does

The job `build` may only read the repository. It checks that the tag matches `package.json` and that
there are release notes, type-checks, runs the tests, builds the program folder (`npm run dist:program`,
which also writes `resources\app-update.yml`), the installer and the portable zip (`npm run
dist:packages`), and runs the launch check on the program folder and on the installed program. The job
`draft` runs no code of the project: it takes the finished files, attests them and makes the draft with
`CS-Demo-Studio-Setup-<version>.exe`, its `.blockmap`, `latest.yml` and
`CS-Demo-Studio-<version>-portable.zip`. All actions are pinned to a commit.

## Build and check without publishing

```powershell
npm run dist
```

The installer and the zip land in `release\`. Nothing is uploaded. To see whether the program starts, opens a
demo, draws it and saves an edit, without a window coming up:

```powershell
.\tools\smoke-windows.ps1 -Exe "release\win-unpacked\CS Demo Studio.exe" -Version 3.8.1
```

It takes about five seconds. It does not play the demo and makes no video or demo file: that is for you to try. How it works, and the upgrade test that
starts a published 3.1.0 and this version on the same data, is in [DESIGN.md](DESIGN.md#testing). If PowerShell
says that running scripts is disabled, allow them once with `Set-ExecutionPolicy -Scope CurrentUser
RemoteSigned`.

## What the installer does

- Installs per user (no admin prompt) into `%LOCALAPPDATA%\Programs\cs-demo-studio`, with Start menu
  and desktop shortcuts named CS Demo Studio. An upgrade from version 3.1 or older stays in the folder it
  is in (`killzone-demo-studio`) and gives the old shortcuts the new name. There the program file keeps its
  old name as a second one (a hard link), so a person's own shortcuts and taskbar pins go on working. These
  steps are in `electron/build/installer.nsh`.
- Makes the program the one that opens demos (`.dem`), when no other one does: see
  [DESIGN.md](DESIGN.md#a-demo-from-explorer).
- The app id in `package.json` still has the old name in it. It must never change: the installer and
  Windows know the program by it, and with another one an update would be installed next to the old copy.
- Settings, saved edits, the log and fetched server files live in `%APPDATA%\CS Demo Studio`, videos in
  `Videos\CS Demo Studio`, downloaded demos in `Downloads\CS Demo Studio` (Windows' own folders, also when
  they were moved; both can be changed in Settings). Folders with the program's old name stay in use.
- Removing the program deletes its folder, its icons and its entry in the list of programs. Everything in
  `%APPDATA%\CS Demo Studio` stays, and so do the videos, the demos and the updater's copies of the installer in
  `%LOCALAPPDATA%\cs-demo-studio-updater`.
- `LICENSE.txt` and `THIRD_PARTY_NOTICES.md` are installed next to the program.
- Only the English Chromium language pack is included (`electronLanguages` in `package.json`).

## No publisher name in Windows

The files have no code signing certificate, so Windows cannot vouch for a publisher and SmartScreen may warn at
the first start. (The list of installed programs says CS Demo Studio, but that is only what the installer wrote
there.) The signature of `latest.yml` is something else: it protects updates, and Windows knows
nothing of it. How people can check a file they downloaded is in
[SAFETY.md](SAFETY.md#check-the-file).
