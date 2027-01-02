// CS Demo Studio, the installed program (Electron main process).
// It runs the same local API as the development server on 127.0.0.1 at a free port, serves the
// built app from dist/, opens one window, and keeps the program up to date from GitHub Releases:
// the start-up splash (electron/splash/) checks for a new version and asks whether to install it.
// The window shows the page at a fixed address (http://kzds.localhost/) whose requests are passed to
// that server, so the page's saved choices (localStorage, kept per address) survive a restart.
// What can be tested without Electron is in the files next to this one: closing.ts, busy.ts,
// updates.ts and updatecheck.ts, log.ts and report.ts.
import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, net, powerSaveBlocker, protocol, safeStorage, session, shell } from 'electron';
import type { IpcMainEvent, IpcMainInvokeEvent, MessageBoxOptions } from 'electron';
import electronUpdater from 'electron-updater';
import http from 'node:http';
import path from 'node:path';
import { promises as fsp, createReadStream, appendFile, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { AddressInfo } from 'node:net';
import { dataFolder, removeOldUpdaterFolder } from '../server/names.ts';
import type { UpdateStatus } from '../src/app/desktop.ts';
import { releaseFile, releasePage } from '../src/core/links.ts';
import { APP_NAME } from '../src/core/product.ts';
import { BusyState, readBusy, type Busy } from './busy.ts';
import { atMost, PageSave, prepareToLeave } from './closing.ts';
import { failedInstall, removeInstallNote, settleTime, waitingDemo, writeInstallNote } from './installnote.ts';
import { logConsole, StudioLog, textOf } from './log.ts';
import { MadeUpUpdate } from './madeupupdate.ts';
import { graphicsLines, programLines, REPORT_LINES, reportText, userNameFilter } from './report.ts';
import { newsOf, notSaid, rememberSaid } from './said.ts';
import { fileIn, handedOver, withoutFiles } from './openfile.ts';
import { smokeTest } from './smoke.ts';
import { smallFiles } from './updatecheck.ts';
import { UPDATE_KEYS } from './updatekeys.ts';
import { Updates, type UpdaterLibrary } from './updates.ts';

const { autoUpdater } = electronUpdater;
app.setName(APP_NAME);
// the app id of package.json, never changed: by it Windows and the installer know the program again
app.setAppUserModelId('io.github.dungeonmasterx69420.killzonedemostudio');
// A driver update restarts the graphics card more than once. Chromium takes 3D away from a web page
// after the second time within two minutes, until the page is loaded again; this page is the program.
app.disableDomainBlockingFor3DAPIs();

// KZDS_SMOKE=1: start without showing a window, load the app page (muted), print a short report and
// quit. KZDS_SMOKE=hold: same, but keep running hidden for a test that drives the page over
// --remote-debugging-port. Both are for checking a build: each run gets its own throwaway settings
// folder (KZDS_SMOKE_DIR, or %TEMP%\kzds-smoke-<pid>), no single-instance lock, no updates, no
// request to a site with demos (KZDS_KZ_OFFLINE: empty lists; KZDS_KZ_OFFLINE=0 allows them), and
// never a window or a message box (KZDS_SMOKE_FOLDER is the folder that a person "picks").
const SMOKE = !!process.env.KZDS_SMOKE;
const SMOKE_HOLD = process.env.KZDS_SMOKE === 'hold';
const SMOKE_AUTO_DIR = SMOKE && !process.env.KZDS_SMOKE_DIR;
/** A second folder with settings and edits, which is not used (server/names.ts). */
let otherData: string | null = null;
if (SMOKE) {
  app.setPath('userData', path.resolve(process.env.KZDS_SMOKE_DIR || path.join(app.getPath('temp'), `kzds-smoke-${process.pid}`)));
  process.env.KZDS_KZ_OFFLINE ??= '1';
} else {
  // before anything asks for it: settings and edits, the browser storage, the lock of a single start
  const data = dataFolder(app.getPath('appData'));
  app.setPath('userData', data.folder);
  otherData = data.other;
}

// The log (electron/log.ts) takes everything from here on; it is written once this start of the
// program is known to be the only one (main).
const log = new StudioLog({ clean: userNameFilter() });
logConsole(log);
// a console that was closed is no reason to stop
for (const out of [process.stdout, process.stderr]) out?.on?.('error', () => {});
process.on('exit', () => {
  // a log that does not end like this is one of a program that crashed or was stopped
  log.end('[close] the program has ended');
});
process.on('warning', (w) => log.write('warn', textOf(w)));
process.on('unhandledRejection', (reason) => console.error('[crash] nothing handled this rejection:', reason));
let wentWrong = false;
/** An error that nothing caught: it is written down, said once per run, and the program goes on. */
process.on('uncaughtException', (err) => {
  console.error('[crash] nothing caught this error:', err);
  log.flushSync();
  if (SMOKE) {
    process.stdout.write(`KZDS_SMOKE_FAILED ${textOf(err?.message ?? err)}\n`);
    if (!SMOKE_HOLD) app.exit(1);
    return;
  }
  if (wentWrong) return;
  wentWrong = true;
  const message = 'Something went wrong in the program.';
  const detail = 'It goes on running. If something does not work any more, close it and start it again.\n\nTo tell us about it: Settings, "Report a problem...".';
  if (app.isReady()) whenOpen(() => void ask({ type: 'warning', message, detail, buttons: ['OK'] }));
  else dialog.showErrorBox(APP_NAME, `${message}\n\n${detail}`);
});

// The server modules read these when they load, so they are set before they are imported.
process.env.KZDS_DATA_DIR = app.getPath('userData');
// Windows' own Videos and Downloads folders, also when they were moved or OneDrive keeps them
// (getPath throws when Windows has no such folder; server/paths.ts then uses the home folder)
for (const [env, name] of [['KZDS_VIDEOS_DIR', 'videos'], ['KZDS_DOWNLOADS_DIR', 'downloads']] as const) {
  try { process.env[env] ||= app.getPath(name); } catch { /* keep the fallback */ }
}

const APP_ROOT = app.getAppPath(); // ...\resources\app.asar when installed
const DIST = path.join(APP_ROOT, 'dist');
const ICON = path.join(APP_ROOT, 'electron', 'build', 'icon.ico');
const PAGE_ORIGIN = 'http://kzds.localhost';
const PAGE_URL = `${PAGE_ORIGIN}/`;
const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm', '.ttf': 'font/ttf', '.woff2': 'font/woff2',
};

// The page only talks to this local server; pictures, sound and workers may come from blob:/data:
// URLs the page makes itself. Inline styles are used by the UI code.
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' data: blob:",
  "font-src 'self' data: blob:",
  "worker-src 'self' blob:",
  "connect-src 'self' data: blob:",
  "object-src 'none'",
  "base-uri 'none'",
].join('; ');

let win: BrowserWindow | null = null;
let serverUrl = '';
let serverPort = 0;
/** Export routes of the local server (loaded with it). */
let exportsApi: { activeExportCount(): number; cancelAllExports(): Promise<number>; cleanStaleExports(): Promise<void> } | null = null;
/** Demo downloads of the local server (loaded with it). */
let downloadsApi: { activeDownloadCount(): number; stopAllDownloads(): Promise<number>; cleanStaleDownloads(): Promise<void> } | null = null;
/** Fetches of server files by the local server (loaded with it). */
let contentApi: { activeContentJobs(): number; stopAllContentJobs(): Promise<unknown> } | null = null;
/** Clips that are being shared by the local server (loaded with it). */
let shareApi: { activeShareCount(): number; stopAllShares(): Promise<number>; giveUpShares(): void; cleanStaleShares(): Promise<void> } | null = null;
/** Settings and edits the local server is writing right now. */
const writes = new Set<Promise<unknown>>();
/** The way out is free: the window closes without being held. */
let allowQuit = false;
/** The program is ending for good; a new start has to wait for that. */
let ending = false;

/** What stood behind the name of the program at this start, and the folder it was started in. */
const WORDS = process.argv.slice(1), STARTED_IN = process.cwd();
/** The demo somebody opened from Explorer, until the page begins to open it: of the start of the program, or of a second
 *  start since then (./openfile.ts). */
let fromExplorer: string | null = fileIn(WORDS, STARTED_IN);
// A double-click starts the program in the folder of the demo. It goes to its own: where another program is started by its
// name alone, Windows would take one that lies next to the demo, and that folder could not be renamed for as long as this runs.
if (app.isPackaged) try { process.chdir(path.dirname(process.execPath)); } catch (err) { console.warn('[start] the program stays in the folder it was started in:', err); }
/** The last demo that was opened from Explorer, and the one that the new version opens after an update. */
let lastOpened = fromExplorer, forNewVersion: string | null = null;
/** The page has asked for it: it is told about every one that comes after that. */
let pageAsked = false;
/** Lets the page read a demo that is in no demo folder (loaded with the local server). */
let noteOpened: ((file: string) => void) | null = null;

/** The page opens this demo next. */
function openFromExplorer(file: string | null): void {
  if (!file) return;
  fromExplorer = lastOpened = file;
  if (!pageAsked || !win || win.isDestroyed()) return;
  noteOpened?.(file);
  win.webContents.send('kzds:file', file);
}

function runningExports(): number { return exportsApi?.activeExportCount() ?? 0; }

/** What has to be stopped or finished before the program may end. */
function unfinishedWork(): number {
  return runningExports() + (shareApi?.activeShareCount() ?? 0) + (downloadsApi?.activeDownloadCount() ?? 0) + (contentApi?.activeContentJobs() ?? 0) + writes.size;
}

/** Stops running exports, demo downloads and fetches of server files, deletes their partial
 *  files, gives up a clip that is being shared, and lets a write that has begun come to its end (the
 *  program is closing or restarting for an update). */
function stopAllWork(): Promise<void> {
  return atMost(10_000, Promise.all([
    exportsApi?.cancelAllExports().catch(() => 0),
    shareApi?.stopAllShares().catch(() => 0),
    downloadsApi?.stopAllDownloads().catch(() => 0),
    contentApi?.stopAllContentJobs().catch(() => 0),
    ...writes,
  ]));
}

/** A message box on the window, or by itself while the window is not on the screen (on a minimized
 *  window it could not be seen). Answers with the number of the button. Test runs never get here. */
async function ask(o: MessageBoxOptions): Promise<number> {
  const box: MessageBoxOptions = { title: APP_NAME, noLink: true, ...o };
  const shown = win && !win.isDestroyed() && win.isVisible() && !win.isMinimized();
  const r = shown ? await dialog.showMessageBox(win!, box) : await dialog.showMessageBox(box);
  return r.response;
}

/** Web pages open in the user's browser. Test runs only say so. */
function openOutside(url: unknown): void {
  if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) return;
  if (SMOKE) { process.stdout.write(`KZDS_SMOKE_OPEN ${url}\n`); return; }
  void shell.openExternal(url).catch((err) => console.warn('[window] a page could not be opened in the browser:', err));
}

// ------------------------------------------------------------------ local server

/** True when `file` is `dir` itself or inside it (a sibling such as dist-electron is not). */
function insideDir(dir: string, file: string): boolean {
  const rel = path.relative(dir, file);
  return rel === '' || (!path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep));
}

async function serveStatic(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.statusCode = 405; res.end(); return; }
  const url = new URL(req.url ?? '/', 'http://localhost');
  let rel: string;
  try { rel = decodeURIComponent(url.pathname); } catch { res.statusCode = 400; res.end(); return; }
  // an encoded "\" or NUL is never part of a real file name here
  if (rel.includes('\\') || rel.includes('\0')) { res.statusCode = 403; res.end(); return; }
  let target = path.resolve(DIST, '.' + rel);
  if (!insideDir(DIST, target)) { res.statusCode = 403; res.end(); return; }
  try {
    if (!(await fsp.stat(target)).isFile()) target = path.join(DIST, 'index.html');
  } catch {
    // a missing file with an extension (e.g. a script of an older build) is a 404, as in
    // server/main.ts; other paths get the app
    if (path.extname(rel)) { res.statusCode = 404; res.end(); return; }
    target = path.join(DIST, 'index.html');
  }
  res.statusCode = 200;
  res.setHeader('Content-Type', MIME[path.extname(target).toLowerCase()] ?? 'application/octet-stream');
  res.setHeader('Cache-Control', target.endsWith('index.html') ? 'no-store' : 'max-age=31536000, immutable');
  if (target.endsWith('.html')) res.setHeader('Content-Security-Policy', CSP);
  if (req.method === 'HEAD') { res.end(); return; }
  // pipeline closes the file also when the page stops reading
  await pipeline(createReadStream(target), res).catch(() => { res.destroy(); });
}

async function startServer(): Promise<number> {
  const api = await import('../server/api.ts');
  exportsApi = await import('../server/export.ts');
  downloadsApi = await import('../server/sources/downloads.ts');
  contentApi = await import('../server/content.ts');
  noteOpened = (await import('../server/opened.ts')).noteOpened;
  const share = shareApi = await import('../server/share.ts');
  // Windows encrypts the sign-in of the clip site for this user
  share.keepTokenIn({
    seal: async (text) => (await safeStorage.isAsyncEncryptionAvailable() ? safeStorage.encryptStringAsync(text) : null),
    open: async (sealed) => (await safeStorage.decryptStringAsync(sealed)).result,
  });
  api.allowPageOrigin(PAGE_ORIGIN);
  const server = http.createServer((req, res) => {
    const done = api.handleApi(req, res)
      .then((handled) => (handled ? undefined : serveStatic(req, res)))
      .catch((err) => {
        console.error(`[server] ${req.method} ${(req.url ?? '').split('?')[0]} failed:`, err);
        if (!res.headersSent) res.statusCode = 500;
        res.end();
      });
    // (what saves settings or edits is waited for at the end)
    if (req.method === 'PUT' || (req.method === 'POST' && req.url === '/api/game')) { writes.add(done); void done.finally(() => writes.delete(done)); }
  });
  server.requestTimeout = 0; // exports and big demos can take a while
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  // partial videos, shares and downloads that never finished (program closed by force or crashed)
  void exportsApi.cleanStaleExports();
  void share.cleanStaleShares();
  void downloadsApi.cleanStaleDownloads();
  return (server.address() as AddressInfo).port;
}

/** Headers about one connection, not the request or answer: each side sets its own. */
const HOP_HEADERS = new Set(['connection', 'keep-alive', 'proxy-connection', 'transfer-encoding', 'te', 'trailer', 'upgrade']);

/** Passes a request for the page address to the local server and streams the answer back. */
function forwardToServer(req: Request): Promise<Response> {
  const u = new URL(req.url);
  return new Promise((resolve, reject) => {
    const headers: Record<string, string> = {};
    req.headers.forEach((v, k) => { if (!HOP_HEADERS.has(k)) headers[k] = v; });
    headers.host = `127.0.0.1:${serverPort}`;
    const out = http.request({ host: '127.0.0.1', port: serverPort, method: req.method, path: u.pathname + u.search, headers }, (r) => {
      const h = new Headers();
      for (const [k, v] of Object.entries(r.headers)) if (v !== undefined && !HOP_HEADERS.has(k)) h.set(k, Array.isArray(v) ? v.join(', ') : v);
      // a connection lost mid-answer reaches the page through the body stream; without a listener
      // it would be an uncaught error in this process
      r.on('error', () => {});
      const empty = req.method === 'HEAD' || r.statusCode === 204 || r.statusCode === 304;
      if (empty) r.resume();
      resolve(new Response(empty ? null : (Readable.toWeb(r) as unknown as ReadableStream), { status: r.statusCode ?? 502, statusText: r.statusMessage, headers: h }));
    });
    out.on('error', reject);
    if (req.body) Readable.fromWeb(req.body as never).on('error', (err) => out.destroy(err)).pipe(out);
    else out.end();
  });
}

// ------------------------------------------------------------------ closing

/** The program is on its way out: closing, or restarting for an update. */
let leaving = false;
/** Messages and questions that came up on the way out, where they would stand alone for a moment and
 *  vanish. They are shown when the program stays open after all. */
const heldBack: (() => void)[] = [];
function whenOpen(show: () => void): void {
  if (leaving || allowQuit) heldBack.push(show); else show();
}

/** They were told that the clip that is being shared is not shared then, and want to end the program all the same. It is
 *  given up only when nothing can keep the program open any more. */
let withoutTheClip = false;

/** The program does not close after all. */
function stayOpen(): void {
  leaving = withoutTheClip = false;
  if (splashUpdating) { splashUpdating = false; endSplash(); }
  showMain();
  for (const show of heldBack.splice(0)) show();
}

const pageSave = new PageSave((id) => win?.webContents.send('kzds:save', id));
/** Takes the question away that asks whether to stop what runs: it has come to its end by itself. */
let workIsOver = (): void => {};

const STOP_TEXT: Record<Busy['what'], { message: string; quit: string; update: string; stay: string }> = {
  export: {
    message: 'An export is still running.',
    quit: 'Quit now? The unfinished file is deleted.',
    update: 'Restart and update now? The unfinished file is deleted.',
    stay: 'Keep exporting',
  },
  queue: {
    message: 'The queue is still being rendered.',
    quit: 'Quit now? The unfinished file is deleted. All exports that are not done stay in the queue.',
    update: 'Restart and update now? The unfinished file is deleted. All exports that are not done stay in the queue.',
    stay: 'Keep rendering',
  },
  share: {
    message: 'A clip is still being shared.',
    quit: 'Quit now? The clip is not shared then.',
    update: 'Restart and update now? The clip is not shared then.',
    stay: 'Keep sharing',
  },
};

/** A question before the window goes. A minimised one, closed from the taskbar, comes back for it: by itself the
 *  question could end up behind the window, which would not close and not say why. */
function askToLeave(o: MessageBoxOptions): Promise<number> {
  if (win && !win.isDestroyed() && win.isMinimized()) win.restore();
  return ask(o);
}

/** What has to happen before the window may go (electron/closing.ts). `stay`: it stays open. The
 *  window goes before its work is stopped: a page that is still there takes the end of its export for
 *  a failure, and the queue keeps that. */
async function leave(action: 'quit' | 'update'): Promise<'stay' | 'go' | 'go at once'> {
  if (leaving) return 'stay'; // it is being asked right now
  leaving = true;
  let r: 'stay' | 'go' | 'go at once' = 'go';
  try {
    r = await prepareToLeave({
      working: () => busy.now?.what ?? (runningExports() ? 'export' : null),
      confirmStop: async (what) => {
        const t = STOP_TEXT[what], over = new AbortController();
        // (then the program stays open, and they see what has become of it)
        workIsOver = () => over.abort();
        const stop = SMOKE || await askToLeave({
          type: 'question', message: t.message, detail: t[action],
          buttons: [t.stay, action === 'update' ? 'Restart and update' : 'Quit'], defaultId: 0, cancelId: 0, signal: over.signal,
        }) === 1;
        workIsOver = () => {};
        withoutTheClip = stop && what === 'share';
        return stop;
      },
      save: async () => {
        const saved = await pageSave.ask();
        if (saved.kind !== 'saved') console.warn('[close] not everything was saved:', saved.kind === 'failed' ? saved.reason : saved.kind);
        return saved;
      },
      confirmUnsaved: async (reason) => SMOKE || await askToLeave({
        type: 'warning', message: 'Your last changes could not be saved.',
        detail: `${reason ? `${reason}\n\n` : ''}If you close the program now, they are lost.`,
        buttons: ['Keep the program open', 'Close anyway'], defaultId: 0, cancelId: 0,
      }) === 1,
      confirmStuck: async () => SMOKE || await askToLeave({
        type: 'warning', message: 'The program does not answer right now.',
        detail: 'Your last changes may not be saved yet. Wait a moment and close it again. If you close it now, they are lost.',
        buttons: ['Wait', 'Close anyway'], defaultId: 0, cancelId: 0,
      }) === 1,
    });
  } catch (err) {
    // whatever it was, it must not keep the person from closing the program
    console.error('[close] going on without the rest:', err);
  }
  if (r === 'stay') stayOpen();
  return r;
}

/** The window's X, Alt+F4 and quitting all come here. */
async function closeProgram(): Promise<void> {
  const r = await leave('quit');
  if (r === 'stay') return;
  quitNow(r === 'go at once');
}

/** Quits without asking or waiting; what is still at work is stopped once the window is gone
 *  (will-quit). A page that is stuck would never let its window close. */
function quitNow(stuck = false): void {
  allowQuit = ending = true;
  if (withoutTheClip) shareApi?.giveUpShares();
  if (stuck && win && !win.isDestroyed()) win.destroy();
  app.quit();
}

// ------------------------------------------------------------------ busy

const busy = new BusyState({
  stayAwake: () => {
    const id = powerSaveBlocker.start('prevent-app-suspension');
    return () => { powerSaveBlocker.stop(id); };
  },
  showProgress: (p) => {
    if (!win || win.isDestroyed()) return;
    if (p === undefined) win.setProgressBar(-1);
    else if (p === null) win.setProgressBar(2, { mode: 'indeterminate' });
    else win.setProgressBar(p, { mode: 'normal' });
  },
  finished: () => {
    workIsOver();
    // the taskbar button flashes until the person looks at the window
    const w = win;
    if (SMOKE || !w || w.isDestroyed() || w.isFocused()) return;
    w.flashFrame(true);
    w.once('focus', () => w.flashFrame(false));
  },
});

function setBusy(b: Busy | null): void {
  if (b?.what !== busy.now?.what) console.log(b ? `[busy] ${b.what}: Windows stays awake` : '[busy] done');
  busy.set(b);
}

/** The page is loaded anew or its process has ended: nothing it was doing goes on. */
function pageIsGone(): void {
  pageSave.gone();
  busy.reset();
}

// ------------------------------------------------------------------ updates

/** The portable zip has no uninstaller next to the program; the installer puts one there. Updates
 *  install with the installer, so a portable copy only says that there is a new version. */
function isPortable(): boolean {
  if (!app.isPackaged) return false;
  try { return !readdirSync(path.dirname(process.execPath)).some((n) => /^uninstall .*\.exe$/i.test(n)); } catch { return false; }
}
const PORTABLE = isPortable();
/** Development runs only (npm run app): KZDS_SPLASH_TEST=found plays a made-up update (9.9.9) whose
 *  first download fails and whose installer never starts, so every screen of the splash and of
 *  Settings can be seen without a real release. */
const SPLASH_TEST = !app.isPackaged && process.env.KZDS_SPLASH_TEST === 'found';
// Outside the installed program (test runs included) nothing is checked, downloaded or installed.
const UPDATE_MODE = SPLASH_TEST ? 'installed' : !app.isPackaged || SMOKE ? 'off' : PORTABLE ? 'portable' : 'installed';

/** The updater's own messages, with the full error texts the Settings line leaves out. What went
 *  wrong is in the program's log too. */
const UPDATE_LOG = path.join(app.getPath('userData'), 'updates.log');
function logUpdate(level: 'info' | 'warn' | 'error', msg: unknown) {
  const text = msg instanceof Error ? (msg.stack ?? msg.message) : String(msg);
  if (UPDATE_MODE !== 'off') appendFile(UPDATE_LOG, `${new Date().toISOString()} ${level} ${text}\n`, () => {});
}

const updates = new Updates({
  library: SPLASH_TEST ? new MadeUpUpdate() : autoUpdater as unknown as UpdaterLibrary,
  mode: UPDATE_MODE,
  current: app.getVersion(),
  keys: SPLASH_TEST ? [] : UPDATE_KEYS,
  get: smallFiles((url, init) => net.fetch(url, init)),
  address: releaseFile,
  changed: (s) => {
    win?.webContents.send('kzds:update', s);
    splashFollow(s);
  },
  log: (level, text) => {
    logUpdate(level, text);
    log.write(level, `[updates] ${text.split('\n')[0]}`);
  },
});

function setupUpdates() {
  if (UPDATE_MODE === 'off') return;
  // (not at once: the installer that started this version may still be running from there)
  const local = process.env.LOCALAPPDATA;
  if (UPDATE_MODE === 'installed' && !SPLASH_TEST && local) setTimeout(() => void removeOldUpdaterFolder(local).catch(() => { /* the next start tries again */ }), 60_000);
  try { if (statSync(UPDATE_LOG).size > 256 * 1024) writeFileSync(UPDATE_LOG, ''); } catch { /* no log yet */ }
  autoUpdater.logger = { info: (m: unknown) => logUpdate('info', m), warn: (m: unknown) => logUpdate('warn', m), error: (m: unknown) => logUpdate('error', m) };
  // the splash makes the first check itself; without it the check comes a little after the start
  if (!splash || PORTABLE) setTimeout(() => updates.check(), 3000);
  // and every 4 hours while it stays open; that only changes the line and the mark in Settings
  setInterval(() => updates.check(), 4 * 60 * 60 * 1000);
}

/** Which version was being installed when the program ended (electron/installnote.ts). */
const INSTALL_NOTE = path.join(app.getPath('userData'), 'installing.json');
if (UPDATE_MODE === 'installed' && !SPLASH_TEST) fromExplorer ??= waitingDemo(INSTALL_NOTE);
let notInstalled = UPDATE_MODE === 'installed' && !SPLASH_TEST ? failedInstall(INSTALL_NOTE, app.getVersion()) : null;

/** The installer did not do its work and this is still the old version: say so, once. */
async function sayNotInstalled(version: string): Promise<void> {
  console.warn(`[updates] version ${version} was not installed`);
  if (!SPLASH_TEST) removeInstallNote(INSTALL_NOTE);
  if (SMOKE) return;
  const r = await ask({
    type: 'warning',
    message: `Version ${version} was not installed.`,
    detail: `This is still version ${app.getVersion()}. Often a virus scanner has stopped the installer.\n\nYou can get the new version from its download page and install it yourself, or try again in Settings.`,
    buttons: ['Open the download page', 'Close'], defaultId: 0, cancelId: 1,
  });
  if (r === 0) openOutside(releasePage(version));
}

/** What a person is told once: the new name, a second data folder (electron/said.ts). */
const SAID = path.join(app.getPath('userData'), 'said.json');
let news = SMOKE ? [] : notSaid(SAID, newsOf(app.getPath('userData'), otherData));
async function sayNews(): Promise<void> {
  const now = news;
  news = [];
  for (const n of now) {
    await ask({ type: 'info', ...n.text, buttons: ['OK'] });
    rememberSaid(SAID, n.id);
  }
}

/** Longest the program may still run after the installer was started. */
const INSTALL_MS = 5000;
/** Longest wait for a page to let its window close. */
const CLOSE_MS = 2000;
let installing = false;
/** Writes the note for the next start, once more when a demo is opened after that. */
let noteInstall: (() => void) | null = null;
let stillHere: ReturnType<typeof setTimeout> | undefined;

/** Closes the program and starts the installer that was downloaded; it starts the new version. */
async function installUpdate(): Promise<void> {
  if (updates.status.state !== 'ready') return;
  // (picked on the splash: nobody has seen the demo yet that the program was started with)
  const version = updates.status.version ?? '', unseen = splashUpdating ? lastOpened : null;
  const r = await leave('update');
  if (r === 'stay') return;
  // the page has saved: nothing more may be changed in it
  if (win && !win.isDestroyed()) win.hide();
  // the last look at the file, while everything could still go on as before
  if (!(await updates.fileIsGood())) { stayOpen(); return; }
  // the installer stops a program that is still running after a moment, so all work ends before it
  installing = allowQuit = true;
  forNewVersion = unseen;
  if (withoutTheClip) shareApi?.giveUpShares();
  await closeWindow(r === 'go at once');
  await stopAllWork();
  noteInstall = () => { if (!SPLASH_TEST) writeInstallNote(INSTALL_NOTE, { version, from: app.getVersion(), at: Date.now(), ...(forNewVersion ? { file: forNewVersion } : {}) }); };
  noteInstall();
  console.log(`[updates] installing version ${version}`);
  log.flushSync();
  try { updates.install(); } catch (err) { console.error('[updates] the installer could not be started:', err); }
  // the library quits the program even when the installer was blocked, and the next start says so;
  // when it could not even try, the program is still here
  stillHere = setTimeout(() => {
    allowQuit = installing = false;
    fromExplorer ??= forNewVersion;
    updates.installFailed();
    createWindow();
    endSplash();
    stayOpen();
    void sayNotInstalled(version);
  }, INSTALL_MS);
}

/** Closes the window for good; the program goes on without it. */
async function closeWindow(stuck: boolean): Promise<void> {
  const w = win;
  if (!w || w.isDestroyed()) return;
  if (!stuck) {
    const gone = new Promise<void>((resolve) => { w.once('closed', () => resolve()); });
    w.close();
    await atMost(CLOSE_MS, gone);
  }
  if (!w.isDestroyed()) w.destroy();
}

// ------------------------------------------------------------------ start-up splash

/** Whether the splash shows at the start (Settings can turn it off). */
const SPLASH_FILE = path.join(app.getPath('userData'), 'splash.json');
function splashEnabled(): boolean {
  try { return (JSON.parse(readFileSync(SPLASH_FILE, 'utf8')) as { enabled?: boolean }).enabled !== false; } catch { return true; }
}
function setSplashEnabled(on: boolean) {
  try { writeFileSync(SPLASH_FILE, JSON.stringify({ enabled: on })); } catch { /* the next start shows it */ }
}

/** Longest wait for GitHub's answer before the program opens without it. */
const SPLASH_CHECK_MS = 3000;
/** Longest wait for the page before its window is shown without it. */
const PAGE_READY_MS = 15_000;
/** Longest the splash may take to end, or to show a question, once the program could go on. */
const SPLASH_END_MS = 8000;

let splash: BrowserWindow | null = null;
/** The splash waits for the first answer about updates. */
let splashChecking = false;
/** A question stands on the splash (update or not, try again or not). Its page says so: what was only
 *  sent to it may never have come up. */
let splashAsking = false;
/** The player chose UPDATE NOW (or RETRY): the download runs, and the installer follows by itself.
 *  With "OPEN THE PROGRAM, FINISH LATER" the download goes on and Settings has the rest. */
let splashUpdating = false;
let splashEnd: ReturnType<typeof setTimeout> | undefined;
/** The main window may be shown: its page is ready, or there is no use in waiting for it. */
let pageReady = false;
let shownOnce = false;
const splashQueue: unknown[] = [];
let splashListening = false;

function splashSend(m: unknown) {
  if (!splash || splash.isDestroyed()) return;
  if (splashListening) splash.webContents.send('kzds:splash', m);
  else splashQueue.push(m);
}

function openSplash() {
  const s = new BrowserWindow({
    width: 480,
    height: 300,
    useContentSize: true,
    frame: false,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    center: true,
    show: false,
    backgroundColor: '#08090a',
    title: APP_NAME,
    icon: ICON,
    webPreferences: {
      preload: path.join(APP_ROOT, 'electron', 'splash', 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });
  splash = s;
  s.once('ready-to-show', () => s.show());
  s.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  s.webContents.on('will-navigate', (ev) => ev.preventDefault());
  logPage(s, 'splash');
  // closing it means the same as LATER: the program opens, and a download goes on
  s.on('close', () => { splashUpdating = false; });
  // whatever ends the splash (done, closed, broken page), the program opens
  s.webContents.on('did-fail-load', () => s.destroy());
  s.webContents.on('render-process-gone', () => { if (!s.isDestroyed()) s.destroy(); });
  s.on('closed', () => {
    if (splash === s) splash = null;
    splashChecking = splashAsking = splashUpdating = false;
    // also when the page is not ready: the program must not go on without any window
    pageReady = true;
    showMain();
  });
  splashSend({ kind: 'version', current: app.getVersion() });
  void s.loadFile(path.join(APP_ROOT, 'electron', 'splash', 'index.html'));
}

/** Takes the splash away; the main window is shown first, so the screen is never empty. */
function endSplash(): void {
  const s = splash;
  if (!s) return;
  splash = null;
  showMain();
  if (!s.isDestroyed()) s.destroy();
}

/** The first update check, while the splash plays. No answer in time counts as up to date. */
function splashCheck() {
  if (!splash) return;
  splashChecking = true;
  if (UPDATE_MODE !== 'installed') { splashCheckResult('none'); return; }
  setTimeout(() => splashCheckResult('none'), SPLASH_CHECK_MS);
  updates.check();
}

function splashCheckResult(result: 'none' | 'found', version?: string) {
  if (!splashChecking) return;
  splashChecking = false;
  splashSend({ kind: 'check', result, version });
}

/** What the state of the update means for the splash. */
function splashFollow(s: UpdateStatus) {
  if (s.state !== 'checking') {
    // a version that could not be installed a moment ago is not asked about again at this start
    const offer = s.state === 'available' && s.version !== notInstalled?.version;
    splashCheckResult(offer ? 'found' : 'none', s.version);
  }
  if (!splashUpdating) return;
  if (s.state === 'downloading') splashSend({ kind: 'progress', percent: s.percent ?? 0 });
  else if (s.state === 'ready') {
    splashSend({ kind: 'installing' });
    setTimeout(() => { if (splashUpdating) void installUpdate(); }, 800);
  } else if (s.state === 'available') {
    // the download failed, or the file was not there any more to install
    splashUpdating = false;
    splashSend({ kind: 'failed', why: s.error });
    splashMustEnd();
  }
}

function splashChoice(answer: string) {
  splashAsking = false;
  if (answer === 'background') splashUpdating = false;
  if (answer !== 'update' && answer !== 'retry') { splashMustEnd(); return; } // LATER: nothing downloads
  splashUpdating = true;
  if (updates.status.state === 'ready') splashFollow(updates.status);
  else if (!updates.download()) splashFollow({ ...updates.status, state: 'available' });
}

/** The program could go on now. The splash plays its end and says so, or it says that a question
 *  stands on it. When it does neither, because its page is stuck, or when it never came up, so that
 *  nobody can see a question, it is taken away. */
function splashMustEnd() {
  const s = splash;
  if (!s || !pageReady) return;
  clearTimeout(splashEnd);
  splashEnd = setTimeout(() => {
    if (splash !== s || (s.isVisible() && (splashAsking || splashUpdating))) return;
    console.warn(`[splash] ${s.isVisible() ? 'it did not end by itself' : 'it did not come up'}`);
    endSplash();
  }, SPLASH_END_MS);
}

/** The main window can be shown, now or when the splash has gone. */
function pageIsReady() {
  if (pageReady) return;
  pageReady = true;
  if (splash) { splashSend({ kind: 'ready' }); splashMustEnd(); } else showMain();
}

/** Shows the main window once its page is ready and the splash has gone. */
function showMain(): void {
  if (!win || win.isDestroyed() || win.isVisible() || !pageReady || splash || leaving || allowQuit || SMOKE) return;
  if (!shownOnce) win.maximize();
  shownOnce = true;
  win.show();
  void sayNews();
  if (!notInstalled) return;
  const note = notInstalled;
  setTimeout(() => {
    if (!notInstalled || leaving) return;
    notInstalled = null;
    void sayNotInstalled(note.version);
  }, settleTime(note));
}

ipcMain.on('kzds:splashListening', (ev) => {
  if (!splash || ev.sender !== splash.webContents) return;
  splashListening = true;
  for (const m of splashQueue.splice(0)) splash.webContents.send('kzds:splash', m);
});
ipcMain.on('kzds:splashAsks', (ev) => { if (splash && ev.sender === splash.webContents) splashAsking = true; });
ipcMain.on('kzds:splashChoice', (ev, answer: string) => { if (splash && ev.sender === splash.webContents) splashChoice(answer); });
ipcMain.on('kzds:splashDone', (ev) => { if (splash && ev.sender === splash.webContents) endSplash(); });

// ------------------------------------------------------------------ window

/** Warnings and errors of a page go into the log. */
function logPage(w: BrowserWindow, name: string): void {
  w.webContents.on('console-message', (ev) => {
    if (ev.level !== 'warning' && ev.level !== 'error') return;
    if (ev.message.startsWith('ResizeObserver loop')) return; // sizes that settle one picture later; an error in name only
    if (!app.isPackaged && /^(%c)?Electron Security Warning/.test(ev.message)) return; // a page long, in runs from source only
    const from = ev.sourceId ? ` (${ev.sourceId.split(/[?#]/)[0].split('/').pop()}:${ev.lineNumber})` : '';
    log.write(ev.level === 'error' ? 'error' : 'warn', `[${name}] ${ev.message}${from}`);
  });
}

function createWindow() {
  shownOnce = false;
  win = new BrowserWindow({
    width: 1600,
    height: 960,
    minWidth: 1100,
    minHeight: 680,
    backgroundColor: '#4c5844',
    title: APP_NAME,
    icon: ICON,
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(APP_ROOT, 'electron', 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      backgroundThrottling: false, // exports keep full speed when the window is behind others
      spellcheck: false,
      additionalArguments: [`--kzds-version=${app.getVersion()}`],
    },
  });
  const w = win;
  // the page has no text to spell-check; this also keeps Chromium from downloading dictionaries
  w.webContents.session.setSpellCheckerEnabled(false);
  if (SMOKE_HOLD) {
    // stays hidden and running so a test can drive it over --remote-debugging-port; the line gives
    // the local server (for requests from the test) and the page address
    w.webContents.once('did-finish-load', () => process.stdout.write(`KZDS_SMOKE_READY ${serverUrl}?mute=1 page=${PAGE_URL}?mute=1\n`));
  } else if (SMOKE) smokeTest(w, { url: PAGE_URL, server: serverUrl, version: app.getVersion(), userData: app.getPath('userData'), folder: process.cwd() }, () => app.quit(), fromExplorer ? path.basename(fromExplorer) : '');
  else {
    w.once('ready-to-show', pageIsReady);
    setTimeout(() => {
      if (pageReady || win !== w) return;
      console.warn(`[window] the page is not ready after ${PAGE_READY_MS / 1000} s; showing the window without it`);
      // a splash that has not come up by now never will: there is no end of it to wait for
      if (splash && !splash.isVisible()) endSplash();
      pageIsReady();
    }, PAGE_READY_MS);
  }
  logPage(w, 'page');
  // links to web sites (the page about a demo) open in the user's browser
  w.webContents.setWindowOpenHandler(({ url }) => {
    openOutside(url);
    return { action: 'deny' };
  });
  w.webContents.on('will-navigate', (ev, url) => {
    if (!url.startsWith(PAGE_URL)) { ev.preventDefault(); openOutside(url); }
  });
  // the window is held until everything is saved, then closes by itself
  w.on('close', (ev) => {
    if (allowQuit) return;
    ev.preventDefault();
    void closeProgram();
  });
  // Windows is shutting down or logging off. It is not held up: the page saves while the other
  // programs are asked. After "session-end" this process ends at once.
  w.on('query-session-end', () => {
    console.log('[close] Windows is shutting down or logging off');
    void pageSave.ask();
  });
  w.on('session-end', () => {
    allowQuit = true;
    log.end();
  });
  w.webContents.on('did-navigate', () => {
    pageIsGone();
    // backgroundThrottling (above) is not in force for a page that was loaded anew once the window had been
    // minimised: it drew nothing any more and heard no click
    w.webContents.setBackgroundThrottling(false);
  });
  w.on('unresponsive', () => console.warn('[window] the page does not answer'));
  w.on('responsive', () => console.log('[window] the page answers again'));
  // the page cannot be loaded at all: say so instead of showing an empty window
  w.webContents.on('did-fail-load', (_ev, code, description, url, isMainFrame) => {
    if (!isMainFrame || code === -3 || w.isDestroyed()) return; // -3: another load took its place
    console.error(`[window] ${url} could not be loaded: ${description} (${code})`);
    if (SMOKE) {
      process.stdout.write(`KZDS_SMOKE_FAILED the page could not be loaded: ${description}\n`);
      if (!SMOKE_HOLD) app.exit(1);
      return;
    }
    pageReady = true;
    endSplash();
    showMain();
    whenOpen(() => {
      if (w.isDestroyed()) return;
      void ask({
        type: 'error',
        message: 'The program could not load its window.',
        detail: 'It gets its window through a connection inside this PC (127.0.0.1), and that connection failed. Often a security program blocks it. Allow this program there, then try again.\n\nIf that does not help, install the program again.',
        buttons: ['Try again', 'Quit'], defaultId: 0, cancelId: 1,
      }).then((r) => {
        if (w.isDestroyed()) return;
        if (r === 0) void w.loadURL(PAGE_URL).catch(() => { /* comes here again */ });
        else quitNow();
      });
    });
  });
  // the page process crashed or was killed: its exports are lost; offer to load the page again
  w.webContents.on('render-process-gone', (_ev, d) => {
    pageIsGone();
    if (d.reason === 'clean-exit' || w.isDestroyed()) return;
    void exportsApi?.cancelAllExports().catch(() => 0);
    void shareApi?.stopAllShares().catch(() => 0);
    if (SMOKE) {
      process.stdout.write(`KZDS_SMOKE_PAGE_GONE ${d.reason}\n`);
      whenOpen(() => { if (!w.isDestroyed()) w.webContents.reload(); });
      return;
    }
    const why = d.reason === 'oom' ? 'It ran out of memory.' : d.reason === 'crashed' ? 'It crashed.' : `Reason: ${d.reason}.`;
    // a close that waits for this page goes on at once, and then there is nothing left to ask
    whenOpen(() => {
      if (w.isDestroyed()) return;
      void ask({
        type: 'error',
        message: 'The program window stopped working.',
        detail: `${why} Reload it to go on; open the demo again after that.`,
        buttons: ['Reload', 'Quit'],
        defaultId: 0,
        cancelId: 1,
      }).then((r) => {
        if (w.isDestroyed()) return;
        if (r === 0) w.webContents.reload();
        else quitNow();
      });
    });
  });
  w.on('closed', () => {
    if (win !== w) return;
    win = null;
    busy.reset();
  });
  void w.loadURL(SMOKE ? `${PAGE_URL}?mute=1` : PAGE_URL).catch(() => { /* did-fail-load says so */ });
  // the splash was closed before there was a window
  showMain();
}

/** Test runs: remove the settings folders of earlier test runs that have ended. */
async function removeOldSmokeFolders(): Promise<void> {
  const temp = app.getPath('temp');
  let names: string[] = [];
  try { names = await fsp.readdir(temp); } catch { return; }
  for (const n of names) {
    const m = /^kzds-smoke-(\d+)$/.exec(n);
    if (!m || Number(m[1]) === process.pid) continue;
    try { process.kill(Number(m[1]), 0); continue; } catch (err) { if ((err as NodeJS.ErrnoException).code === 'EPERM') continue; }
    await fsp.rm(path.join(temp, n), { recursive: true, force: true }).catch(() => {});
  }
}

/** Only the program's own page may say this. */
const fromPage = (ev: IpcMainEvent | IpcMainInvokeEvent): boolean => !!win && !win.isDestroyed() && ev.sender === win.webContents;

ipcMain.handle('kzds:version', () => app.getVersion());
ipcMain.handle('kzds:updateStatus', () => updates.status);
ipcMain.handle('kzds:checkForUpdates', () => updates.check());
ipcMain.on('kzds:downloadUpdate', () => { updates.download(); });
ipcMain.handle('kzds:getSplash', () => splashEnabled());
ipcMain.on('kzds:setSplash', (_ev, on: unknown) => { if (typeof on === 'boolean') setSplashEnabled(on); });
ipcMain.on('kzds:installUpdate', () => void installUpdate());
// closing and work (window.kzds.onBeforeClose, setBusy, window.close)
ipcMain.on('kzds:wantsSave', (ev) => { if (fromPage(ev)) pageSave.want(); });
ipcMain.on('kzds:saved', (ev, id: unknown, problem: unknown) => { if (fromPage(ev)) pageSave.answer(id, problem); });
ipcMain.on('kzds:busy', (ev, b: unknown) => { if (fromPage(ev)) setBusy(readBusy(b)); });
ipcMain.on('kzds:close', (ev) => { if (fromPage(ev)) win?.close(); });
// a demo from Explorer
ipcMain.handle('kzds:file', (ev) => {
  if (!fromPage(ev)) return null;
  pageAsked = true;
  if (fromExplorer) noteOpened?.(fromExplorer);
  return fromExplorer;
});
ipcMain.on('kzds:fileTaken', (ev, file: unknown) => { if (fromPage(ev) && file === fromExplorer) fromExplorer = null; });
// (a demo does not begin to play behind the splash)
ipcMain.handle('kzds:shown', async () => {
  const w = win;
  if (w && !w.isDestroyed() && !w.isVisible() && !SMOKE) await new Promise<void>((shown) => { w.once('show', () => shown()); });
});
// "Report a problem..."
ipcMain.handle('kzds:report', async (_ev, page: unknown) => reportText(
  [...aboutProgram(), ...await aboutGraphics()], page, await log.lastLines(REPORT_LINES)));
ipcMain.on('kzds:openLogFolder', () => {
  if (!log.folder) return;
  if (SMOKE) { process.stdout.write(`KZDS_SMOKE_OPEN ${log.folder}\n`); return; }
  try { mkdirSync(log.folder, { recursive: true }); } catch { /* the message below */ }
  void shell.openPath(log.folder).then((problem) => {
    if (problem) void ask({ type: 'warning', message: 'The log folder could not be opened.', detail: `It is ${log.folder}`, buttons: ['OK'] });
  });
});
ipcMain.handle('kzds:pickFolder', async (_ev, start?: string, title?: string) => {
  if (SMOKE) return process.env.KZDS_SMOKE_FOLDER || null;
  const r = await dialog.showOpenDialog(win!, { title: title || undefined, properties: ['openDirectory', 'createDirectory'], defaultPath: start || undefined });
  return r.canceled || !r.filePaths.length ? null : r.filePaths[0];
});
ipcMain.on('kzds:openExternal', (_ev, url: unknown) => openOutside(url));
ipcMain.handle('kzds:copy', async (ev, text: unknown) => {
  if (!fromPage(ev) || typeof text !== 'string') return false;
  // (test runs leave the person's clipboard alone)
  if (SMOKE) { process.stdout.write(`KZDS_SMOKE_COPY ${text}\n`); return true; }
  // another program can hold the clipboard: then nothing was written, and nobody says so
  try { await clipboard.writeText(text); return await clipboard.readText() === text; } catch { return false; }
});

// ------------------------------------------------------------------ start

const aboutProgram = () => programLines({
  name: APP_NAME, version: app.getVersion(),
  kind: SMOKE ? 'test run' : !app.isPackaged ? 'from source' : PORTABLE ? 'portable copy' : 'installed',
});

async function aboutGraphics(): Promise<string[]> {
  // a driver that hangs must not keep the report from the person who needs it
  let info: unknown = null, features: unknown = null;
  await atMost(3000, app.getGPUInfo('basic').then((i) => { info = i; }));
  try { features = app.getGPUFeatureStatus(); } catch { /* left out */ }
  return graphicsLines(info, features);
}

/** The first lines of the log. The graphics card is only known a moment after the start. */
function startLog(): void {
  const folder = path.join(app.getPath('userData'), 'logs');
  // every start leaves its log there: the window of the first start is for who has none (server/api.ts)
  if (existsSync(folder)) process.env.KZDS_STARTED_BEFORE = '1'; else delete process.env.KZDS_STARTED_BEFORE;
  log.open(folder);
  log.start(...aboutProgram());
  if (otherData) console.warn(`[start] there are settings and edits in a second folder, which is not used: ${otherData}`);
  let done = false;
  const graphics = () => {
    if (done) return;
    done = true;
    void aboutGraphics().then((lines) => log.start(...lines));
  };
  app.once('gpu-info-update', graphics);
  setTimeout(graphics, 10_000).unref?.();
  app.on('render-process-gone', (_ev, _page, d) => { if (d.reason !== 'clean-exit') console.error(`[crash] a page process ended: ${d.reason} (${d.exitCode})`); });
  app.on('child-process-gone', (_ev, d) => { if (d.reason !== 'clean-exit') console.error(`[crash] ${d.name ?? d.type} ended: ${d.reason} (${d.exitCode})`); });
}

function main() {
  let started = false;
  startLog();
  app.whenReady().then(async () => {
    Menu.setApplicationMenu(null);
    // no spell checking anywhere: nothing to check, and no dictionary download
    session.defaultSession.setSpellCheckerEnabled(false);
    if (SMOKE_AUTO_DIR) void removeOldSmokeFolders();
    // the splash first, so something answers the click on the icon at once
    if (!SMOKE && splashEnabled()) openSplash();
    try {
      serverPort = await startServer();
      serverUrl = `http://127.0.0.1:${serverPort}/`;
    } catch (err) {
      console.error('[start] the local server did not start:', err);
      splash?.destroy();
      if (!SMOKE) dialog.showErrorBox(APP_NAME, `The program could not start its local server:\n${String((err as Error)?.message ?? err)}`);
      else process.stdout.write(`KZDS_SMOKE_FAILED ${String((err as Error)?.message ?? err)}\n`);
      app.quit();
      return;
    }
    // the page address is handled here; anything else over http goes out as usual (the page itself
    // only uses its own address). A request that fails reaches the page as a network error
    // (net::ERR_FAILED); the reason is in the log.
    protocol.handle('http', (req) => {
      const answer = new URL(req.url).origin === PAGE_ORIGIN ? forwardToServer(req) : net.fetch(req, { bypassCustomProtocolHandlers: true });
      return answer.catch((err) => {
        console.warn(`[window] a request of the page failed: ${req.method} ${new URL(req.url).pathname}: ${String((err as Error)?.message ?? err)}`);
        return Response.error();
      });
    });
    createWindow();
    started = true;
    setupUpdates();
    splashCheck();
  }).catch((err) => {
    // without this the program would go on running with nothing on the screen
    console.error('[start] failed:', err);
    if (!SMOKE) dialog.showErrorBox(APP_NAME, 'The program could not start. Try it again, or install it again.');
    else process.stdout.write(`KZDS_SMOKE_FAILED ${String((err as Error)?.message ?? err)}\n`);
    app.exit(1);
  });
  // the splash can be closed before the main window is there; for an update the window goes first
  app.on('window-all-closed', () => { if (started && !installing) app.quit(); });
  // unfinished videos, demo downloads and server files are stopped and their partial files
  // deleted before the program exits (the page cannot do it any more)
  let cleaned = false;
  app.on('will-quit', (ev) => {
    clearTimeout(stillHere);
    if (cleaned || !unfinishedWork()) return;
    ev.preventDefault();
    void stopAllWork().finally(() => { cleaned = true; app.quit(); });
  });
}

if (SMOKE) {
  // test runs: own settings folder, so no lock; several may run at once
  main();
} else if (!app.requestSingleInstanceLock({ file: fromExplorer })) {
  app.quit();
} else {
  let startAgain = false;
  app.on('second-instance', (_ev, _words, _folder, more) => {
    const file = handedOver(more);
    if (installing) {
      // the installer starts the new version, and that opens the demo
      if (file) { forNewVersion = file; noteInstall?.(); }
      return;
    }
    if (ending) {
      // the window has just closed and the rest is being stopped: open again after that (each of these is one start, and
      // the first of them gets the demo of the others)
      if (!startAgain || file) app.relaunch({ args: [...withoutFiles(WORDS, STARTED_IN), ...(file ? [file] : [])] });
      startAgain = true;
      return;
    }
    openFromExplorer(file);
    // the page is ready and the splash has still not come up: it is not waited for any longer
    if (splash && pageReady && !splash.isVisible()) endSplash();
    if (splash) { splash.focus(); return; }
    if (!win) return;
    if (win.isMinimized()) win.restore();
    if (!win.isVisible()) { pageReady = true; showMain(); }
    win.focus();
  });
  main();
}
