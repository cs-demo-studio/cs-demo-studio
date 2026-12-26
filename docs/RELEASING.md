# Releasing a new version

A version is built by GitHub Actions and published by the owner. Pushing a tag `v<version>` starts
`.github/workflows/release.yml`: it tests and builds the program on a machine of GitHub and puts the
files on GitHub as a **draft**. Nobody sees a draft, and no copy of the program is offered it. The owner
then signs the draft on their own PC and publishes it with `tools/publish-release.ts`. From that moment
installed copies offer the update, at their next start or within four hours.

## Once: the keys that sign updates

Every copy of the program takes only updates that are signed with one of the keys in
`electron/updatekeys.ts`. Somebody who gets into the GitHub account can put a file there, but cannot sign
it. The keys are made once, on the owner's PC, in a folder outside of any repository:

```powershell
node tools/update-key.ts D:\keys
```

It makes a main key and a spare one and prints two lines for `electron/updatekeys.ts`. Commit these
lines: they are the public halves. Then move the spare key, and a copy of the main one, to a USB stick or
another place that is not this PC.

- The private keys never go into the repository, a chat, a mail or a cloud folder.
- If the main key is lost, sign with the spare one, and bring a new spare key in that release.
- If both are lost, installed copies take no update any more. People would have to download the next
  version by hand.
- A new key first has to come in a release that is signed with an old one, because a copy only knows the
  keys it was built with.

## Steps

1. Update `CHANGELOG.md` with the changes of the new version.
2. Set the version in `package.json` and `package-lock.json`. It must be higher than the last release,
   because installed copies never move to a lower or equal version:

   ```powershell
   npm version 3.3.0 --no-git-tag-version
   ```

3. Write the release notes into `docs/release-notes/v3.3.0.md`. They become the text of the GitHub
   Release.
4. Commit, tag and push:

   ```powershell
   git commit -am "Release 3.3.0"
   git tag v3.3.0
   git push origin main v3.3.0
   ```

5. Wait for the Release workflow (see the Actions tab). It ends with a draft on the Releases page.
6. Try it without publishing, in the folder the tag was made in:

   ```powershell
   node tools/publish-release.ts 3.3.0 --key D:\keys\update-key-main.pem --dry-run
   ```

7. The same without `--dry-run`. It asks for the version once more and then publishes.

What `tools/publish-release.ts` checks before it asks: the installer is the one that `latest.yml` names;
GitHub's attestation says that all files were built by this repository's Release workflow from the
commit the tag names in your folder; the key is one that this version, and the version people have now,
know. It uploads the signature (`latest.yml.sig`), downloads everything once more and looks at it the
way an installed copy will. It needs the GitHub command line tool (`gh`), signed in.

If something is wrong, delete the draft on the Releases page, fix it, and release again. Once a version
is published, a mistake in it is fixed with a higher version, never by exchanging its files.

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

The installer and the zip land in `release\`. Nothing is uploaded. To see whether the program works, without
a window coming up:

```powershell
.\tools\smoke-windows.ps1 -Exe "release\win-unpacked\CS Demo Studio.exe" -Version 3.3.0
```

It opens a made-up demo in the program and takes about five seconds. How it works, and the upgrade test
that starts a published 3.1.0 and this version on the same data, is in [DESIGN.md](DESIGN.md#testing).

## What the installer does

- Installs per user (no admin prompt) into `%LOCALAPPDATA%\Programs\cs-demo-studio`, with Start menu
  and desktop shortcuts named CS Demo Studio. An upgrade from version 3.1 or older stays in the folder it
  is in (`killzone-demo-studio`), replaces the old shortcuts and shows up under the new name.
- The app id in `package.json` still has the old name in it. It must never change: the installer and
  Windows know the program by it, and with another one an update would be installed next to the old copy.
- Settings, saved edits, the log and fetched server files live in `%APPDATA%\CS Demo Studio`, videos in
  `Videos\CS Demo Studio`, downloaded demos in `Downloads\CS Demo Studio` (Windows' own folders, also when
  they were moved; both can be changed in Settings). Folders with the program's old name stay in use.
- Removing the program leaves settings, edits, videos and demos where they are.
- `LICENSE.txt` and `THIRD_PARTY_NOTICES.md` are installed next to the program.
- Only the English Chromium language pack is included (`electronLanguages` in `package.json`).

## No publisher name in Windows

The files have no code signing certificate, so Windows names no publisher and SmartScreen may warn at the
first start. The signature of `latest.yml` is something else: it protects updates, and Windows knows
nothing of it. How people can check a file they downloaded is in the
[README](../README.md#check-the-file).
