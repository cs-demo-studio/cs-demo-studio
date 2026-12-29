# Build it yourself

You need [Node.js](https://nodejs.org/) 22.18 or newer (24 recommended) and Git. Building the Windows installer needs
Windows.

```powershell
git clone https://github.com/cs-demo-studio/cs-demo-studio.git
cd cs-demo-studio
npm ci
npm run app
```

`npm run app` builds the program and starts it. If PowerShell says that running scripts is disabled, use the Command
Prompt for the `npm` commands, or allow scripts once with `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`.

| Command | What it does |
|---|---|
| `npm run app` | Builds and starts the Electron program |
| `npm run dist` | Builds the Windows installer and the portable zip into `release\` |
| `npm run dev` | Development server with hot reload at http://127.0.0.1:5173 (open it in Edge or Chrome) |
| `npm start` | Builds the page and runs it like the program, in an Edge app window, at http://127.0.0.1:27080 |
| `npm test` | Runs the unit tests (no game files needed) |
| `npm run typecheck` | Type-checks all TypeScript |

Optional settings for running from source (game folder, data folder, port, ffmpeg) go in a file named `.env` in the main
folder: copy [example.env](example.env) there under that name and edit it. The installed program uses its Settings dialog
instead.

## Without Counter-Strike 1.6

The tests need neither the game nor a demo. `node test/made-up-demo.ts match.dem` writes a whole made-up match to try
things with, and `npm run dev` also serves test pages: http://127.0.0.1:5173/test/ui.html shows the whole window with a
made-up match, without the game.

## More

[DESIGN.md](DESIGN.md) explains how the program is put together, [CONTRIBUTING.md](../.github/CONTRIBUTING.md) has the
rules the code follows, and [RELEASING.md](RELEASING.md) how a version is made.
