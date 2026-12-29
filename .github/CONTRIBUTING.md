# Contributing

Thanks for helping with CS Demo Studio. Bug reports, ideas and pull requests are all welcome.
By taking part you agree to follow the [Code of Conduct](https://github.com/cs-demo-studio/cs-demo-studio/blob/main/.github/CODE_OF_CONDUCT.md).

## Reporting a bug

Open an [issue](https://github.com/cs-demo-studio/cs-demo-studio/issues/new/choose) with the
bug report template. In the program, Settings has "Report a problem...": it shows the version, your
Windows, the graphics card and the last lines of the log, to read and to copy into the report. The most
useful reports also say:

- what you did, what you expected and what happened instead;
- for a demo that does not open or plays wrong: the map, whether it is your own recording or an HLTV
  demo, and if you can, a link to the demo file.

Please do not post security problems in issues: see [SECURITY.md](https://github.com/cs-demo-studio/cs-demo-studio/blob/main/.github/SECURITY.md).

## Suggesting a feature

Open an issue with the feature request template. The program is built around raw clips first, with
editing tools that are only used when the player asks for them; ideas that fit that direction are
the easiest to take in.

## Working on the code

You need [Node.js](https://nodejs.org/) 22.18 or newer (24 recommended) and Git. To see maps and players
you need Counter-Strike 1.6 installed; the tests need neither the game nor a demo. For a demo to try
things with, `node test/made-up-demo.ts match.dem` writes a whole made-up match. And while `npm run dev` runs,
http://127.0.0.1:5173/test/ui.html shows the whole window with a made-up match, without the game.

```powershell
git clone https://github.com/cs-demo-studio/cs-demo-studio.git
cd cs-demo-studio
npm ci
npm run dev        # http://127.0.0.1:5173
```

If PowerShell says that running scripts is disabled, use the Command Prompt for the `npm` commands, or allow
scripts once with `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`.

Before you open a pull request:

```powershell
npm run typecheck
npm test
npm run build
```

[docs/DESIGN.md](https://github.com/cs-demo-studio/cs-demo-studio/blob/main/docs/DESIGN.md) explains how the program is put together. A few rules the code
follows:

- TypeScript with only erasable syntax (no `enum`, `namespace`, parameter properties or
  decorators), imports with explicit `.ts` extensions. `src/demo/**`, `server/**` and `tools/**`
  must also run in plain Node (`node file.ts`).
- Rendering is a pure function of its inputs: never read the clock or `Math.random()` in drawing
  code, so an exported frame is the same every time. (The graphics card itself can differ by a few
  steps in single pixels, so a test that compares pictures leaves a little room.)
- No new runtime dependencies without discussing them in an issue first.
- No game content in the repository: maps, models, sounds, sprites and fonts always come from the
  user's own game folder.
- Plain hyphens only in text (no long dashes), and keep comments short and factual.

## Pull requests

- One topic per pull request, with a short description of what changes and why.
- Add or update tests in `test/*.test.ts` when you change logic that can be tested without the game.
- Make sure the CI build passes; it type-checks, runs the tests and builds the Windows installer.
- By submitting a pull request you agree that your contribution is licensed under the
  [MIT License](https://github.com/cs-demo-studio/cs-demo-studio/blob/main/LICENSE) of this project.
