// Runs electron/main.ts itself in plain Node, with the stand-ins of electron.ts and updater.ts, the
// real preload script between it and a made-up page, and the real page of the start-up splash
// (splash.ts). Every start() is a program of its own with its own data folder: all modules below it
// are loaded anew.
import http from 'node:http';
import { registerHooks } from 'node:module';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';
import type { DesktopBridge } from '../../src/app/desktop.ts';
import { APP_NAME, OLD_APP_NAME } from '../../src/core/product.ts';
import { splashPage, type SplashPage } from './splash.ts';
import { tidy } from '../tidy.ts';

type Fake = typeof import('./electron.ts');
type Updater = typeof import('./updater.ts');

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const HERE = import.meta.dirname;
const IN_PLACE: Record<string, string> = {
  electron: pathToFileURL(path.join(HERE, 'electron.ts')).href,
  'electron-updater': pathToFileURL(path.join(HERE, 'updater.ts')).href,
};
/** The folder of the tests. The program goes to its own one at its start. */
const FOLDER = process.cwd();
let runs = 0;
let keys: string[] = [];
registerHooks({
  resolve(specifier, context, next) {
    const run = /\?run=\d+$/.exec(context.parentURL ?? '')?.[0];
    if (!run) return next(specifier, context);
    if (IN_PLACE[specifier]) return { url: IN_PLACE[specifier] + run, shortCircuit: true };
    if (specifier === './updatekeys.ts') return { url: `data:text/javascript,export const UPDATE_KEYS = ${encodeURIComponent(JSON.stringify(keys))}`, shortCircuit: true };
    if (!specifier.startsWith('.')) return next(specifier, context);
    const found = next(specifier, context);
    return { ...found, url: found.url.replace(/\?run=\d+$/, '') + run };
  },
});

export interface Program {
  e: Fake;
  updater: Updater['autoUpdater'];
  /** Folders of this run: userData (the program's data), videos and so on. */
  data: string;
  userData: string;
  main(): InstanceType<Fake['BrowserWindow']> | undefined;
  splash(): InstanceType<Fake['BrowserWindow']> | undefined;
  /** What the page's scripts see as window.kzds, and window.close. */
  page: { kzds: DesktopBridge; close(): void };
  /** What the splash was told so far, by kind. */
  told(): { kind: string; [k: string]: unknown }[];
  /** The splash's own page. Its clock stands still unless the test moves it. */
  tape: SplashPage;
  /** Plays the splash until this can be picked on it, and picks it. */
  pick(what: string): Promise<void>;
  /** Plays the splash to its end. */
  play(): Promise<void>;
  /** An error, or a rejected promise, that nothing in the program caught. */
  uncaught(err: unknown, how?: 'uncaughtException' | 'unhandledRejection'): void;
  log(): string;
  end(): Promise<void>;
}

// a test may put its own clock in place of these for the program
const realTimeout = setTimeout;
export const wait = (ms = 0) => new Promise<void>((r) => { realTimeout(r, ms); });
export async function until(what: () => unknown, ms = 15_000): Promise<void> {
  const t = performance.now();
  while (!(await what())) {
    if (performance.now() - t > ms) throw new Error(`did not happen within ${ms} ms: ${what}`);
    await wait(5);
  }
}

export interface StartOptions {
  setup?: Partial<Fake['setup']>;
  /** Files in the data folder before the start. */
  files?: Record<string, string>;
  /** The data folder is one of version 3.1, when the program had another name. */
  oldFolder?: boolean;
  /** There is such a folder with settings next to the one that is used. */
  otherWork?: boolean;
  /** Files in the person's local app data folder, where the updater keeps its downloads. */
  localFiles?: string[];
  /** The portable copy has no uninstaller next to it. */
  portable?: boolean;
  env?: Record<string, string>;
  /** The local server does not get a port. */
  noPort?: boolean;
  finds?: Updater['autoUpdater']['finds'];
  /** The public keys this program was built with. */
  keys?: string[];
  /** What is pressed in the first message boxes. */
  answers?: Fake['answers'];
  /** What stands behind the name of the program at the start: the path of a demo that was double-clicked. */
  words?: string[];
}

export async function start(o: StartOptions = {}): Promise<Program> {
  const run = `?run=${++runs}`;
  const data = mkdtempSync(path.join(os.tmpdir(), 'kzds-program-test-'));
  const userData = path.join(data, 'appData', o.oldFolder ? OLD_APP_NAME : APP_NAME);
  mkdirSync(userData, { recursive: true });
  const put = (file: string) => { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, '{}'); };
  if (o.otherWork) put(path.join(data, 'appData', OLD_APP_NAME, 'settings.json'));
  for (const f of o.localFiles ?? []) put(path.join(data, 'localAppData', f));
  for (const d of ['videos', 'downloads', 'temp', 'install', 'game/cstrike/maps']) mkdirSync(path.join(data, d), { recursive: true });
  for (const [name, text] of Object.entries(o.files ?? {})) writeFileSync(path.join(userData, name), text);
  if (!o.portable) writeFileSync(path.join(data, 'install', 'Uninstall Program.exe'), '');
  for (const k of ['KZDS_SMOKE', 'KZDS_SMOKE_DIR', 'KZDS_SPLASH_TEST', 'KZDS_DATA_DIR', 'KZDS_VIDEOS_DIR', 'KZDS_DOWNLOADS_DIR']) delete process.env[k];
  // a game folder of its own: without one the server looks for the game on this PC, which takes its
  // time, and where there is none it does not save any settings
  // The updater's folder too: the program empties the one of version 3.1, which may be installed here.
  Object.assign(process.env, { KZDS_KZ_OFFLINE: '1', CS16_DIR: path.join(data, 'game'), LOCALAPPDATA: path.join(data, 'localAppData') }, o.env);
  keys = o.keys ?? [];

  const e = await import(IN_PLACE.electron + run) as Fake;
  const { autoUpdater: updater } = await import(IN_PLACE['electron-updater'] + run) as Updater;
  const page = { kzds: null as unknown as DesktopBridge, close: () => { /* a real one ends the window at once */ } };
  const main = () => e.windows.find((w) => w.kind === 'main');
  const splash = () => e.windows.find((w) => w.kind === 'splash');
  /** Loads the preload script into the page of the main window, as every load of a page does. */
  const loadPage = (w: NonNullable<ReturnType<typeof main>>) => {
    w.webContents.removeAllListeners('fake:message');
    const ipcRenderer = {
      send: (channel: string, ...a: unknown[]) => { e.ipcMain.emit(channel, { sender: w.webContents }, ...structuredClone(a)); },
      invoke: async (channel: string, ...a: unknown[]) => structuredClone(await e.ipcMain.handlers[channel]({ sender: w.webContents }, ...a)),
      on: (channel: string, fn: (ev: unknown, ...a: unknown[]) => void) => {
        w.webContents.on('fake:message', (c: string, a: unknown[]) => { if (c === channel) setImmediate(() => fn({}, ...structuredClone(a))); });
      },
      removeListener() {},
    };
    const contextBridge = {
      exposeInMainWorld: (_name: string, api: DesktopBridge) => { page.kzds = api; },
      executeInMainWorld: (s: { func: (...a: unknown[]) => unknown; args?: unknown[] }) => vm.runInNewContext(`(${s.func})(...args)`, { window: page, args: s.args ?? [] }),
    };
    const code = readFileSync(path.join(ROOT, 'electron', 'preload.cjs'), 'utf8');
    new Function('require', 'process', code)((n: string) => { if (n !== 'electron') throw new Error(n); return { contextBridge, ipcRenderer }; }, { argv: w.options.webPreferences?.additionalArguments ?? [] });
  };

  Object.assign(e.setup, { data, root: ROOT }, o.setup);
  let tape: SplashPage | null = null;
  const loadSplash = (w: NonNullable<ReturnType<typeof splash>>) => {
    tape = splashPage({
      send: (channel, ...a) => { if (!w.isDestroyed()) e.ipcMain.emit(channel, { sender: w.webContents }, ...structuredClone(a)); },
      on: (channel, fn) => { w.webContents.on('fake:message', (c: string, a: unknown[]) => { if (c === channel) setImmediate(() => fn({}, ...structuredClone(a))); }); },
    });
  };
  e.setup.created = (w) => {
    if (w.kind === 'main') w.webContents.on('fake:page', () => loadPage(w));
    else if (e.setup.splash === 'ready' || e.setup.splash === 'unseen') queueMicrotask(() => loadSplash(w));
  };
  updater.finds = o.finds === undefined ? updater.finds : o.finds;
  e.answers.push(...o.answers ?? []);

  // what a program changes in this process is put back when it ends
  const before = new Map((['uncaughtException', 'unhandledRejection', 'warning', 'exit'] as const).map((n) => [n, process.listeners(n as 'exit')]));
  const { debug, log, info, warn, error } = console;
  const { createServer } = http;
  const { setTimeout, setInterval } = globalThis;
  const left: (() => void)[] = [];
  http.createServer = ((...a: Parameters<typeof createServer>) => {
    const srv = createServer(...a);
    if (o.noPort) srv.listen = () => { setImmediate(() => srv.emit('error', new Error('listen EACCES: permission denied 127.0.0.1'))); return srv; };
    left.push(() => { srv.close(); srv.closeAllConnections(); });
    return srv;
  }) as typeof createServer;
  globalThis.setTimeout = ((...a: Parameters<typeof setTimeout>) => { const t = setTimeout(...a); left.push(() => clearTimeout(t)); return t; }) as typeof setTimeout;
  globalThis.setInterval = ((...a: Parameters<typeof setInterval>) => { const t = setInterval(...a); left.push(() => clearInterval(t)); return t; }) as typeof setInterval;
  const execPath = process.execPath, { argv } = process;
  Object.defineProperty(process, 'execPath', { value: path.join(data, 'install', 'Program.exe'), configurable: true });
  process.argv = [process.execPath, ...o.words ?? []];
  console.debug = console.log = console.info = console.warn = console.error = () => {};
  await import(pathToFileURL(path.join(ROOT, 'electron', 'main.ts')).href + run);
  Object.defineProperty(process, 'execPath', { value: execPath, configurable: true });
  process.argv = argv;

  const p: Program = {
    e, updater, data, userData, main, splash, page,
    told: () => e.sent.filter((s) => s.to === 'splash' && s.channel === 'kzds:splash').map((s) => s.args[0] as { kind: string }),
    get tape() { if (!tape) throw new Error('there is no splash that plays'); return tape; },
    // (a second click right after the first one does not count on the splash)
    pick: async (what) => { await until(() => { p.tape.wait(700); return p.tape.picks().includes(what); }); p.tape.click(what); },
    play: () => until(() => { p.tape.wait(500); return !splash(); }),
    uncaught: (err, how = 'uncaughtException') => {
      for (const l of process.listeners(how as 'exit')) if (!before.get(how)!.includes(l)) (l as (e: unknown) => void)(err);
    },
    log: () => { try { return readFileSync(path.join(e.app.getPath('userData'), 'logs', 'studio.log'), 'utf8'); } catch { return ''; } },
    end: async () => {
      Object.assign(console, { debug, log, info, warn, error });
      Object.assign(globalThis, { setTimeout, setInterval });
      http.createServer = createServer;
      for (const stop of left) stop();
      for (const [n, list] of before) for (const l of process.listeners(n as 'exit')) if (!list.includes(l)) process.removeListener(n, l);
      await wait(20);
      process.chdir(FOLDER);
      await tidy(data);
    },
  };
  await until(() => main() || e.app.ended);
  if (e.setup.page === 'ready' && main()) await until(() => page.kzds);
  return p;
}
