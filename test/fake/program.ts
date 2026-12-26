// Runs electron/main.ts itself in plain Node, with the stand-ins of electron.ts and updater.ts and
// the real preload script between it and a made-up page. Every start() is a program of its own with
// its own data folder: all modules below it are loaded anew.
import http from 'node:http';
import { registerHooks } from 'node:module';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';
import type { DesktopBridge } from '../../src/app/desktop.ts';

type Fake = typeof import('./electron.ts');
type Updater = typeof import('./updater.ts');

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const HERE = import.meta.dirname;
const IN_PLACE: Record<string, string> = {
  electron: pathToFileURL(path.join(HERE, 'electron.ts')).href,
  'electron-updater': pathToFileURL(path.join(HERE, 'updater.ts')).href,
};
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
  choose(answer: string): void;
  splashDone(): void;
  /** An error nothing in the program caught. */
  uncaught(err: Error): void;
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
  /** The portable copy has no uninstaller next to it. */
  portable?: boolean;
  env?: Record<string, string>;
  finds?: Updater['autoUpdater']['finds'];
  /** The public keys this program was built with. */
  keys?: string[];
  /** What is pressed in the first message boxes. */
  answers?: Fake['answers'];
}

export async function start(o: StartOptions = {}): Promise<Program> {
  const run = `?run=${++runs}`;
  const data = mkdtempSync(path.join(os.tmpdir(), 'kzds-program-test-'));
  const userData = path.join(data, 'userData');
  for (const d of ['userData', 'videos', 'downloads', 'temp', 'install']) mkdirSync(path.join(data, d));
  for (const [name, text] of Object.entries(o.files ?? {})) writeFileSync(path.join(userData, name), text);
  if (!o.portable) writeFileSync(path.join(data, 'install', 'Uninstall Program.exe'), '');
  for (const k of ['KZDS_SMOKE', 'KZDS_SMOKE_DIR', 'KZDS_SPLASH_TEST', 'KZDS_DATA_DIR', 'KZDS_VIDEOS_DIR', 'KZDS_DOWNLOADS_DIR']) delete process.env[k];
  Object.assign(process.env, { KZDS_KZ_OFFLINE: '1' }, o.env);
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
  e.setup.created = (w) => {
    if (w.kind === 'splash') queueMicrotask(() => e.ipcMain.emit('kzds:splashListening', { sender: w.webContents }));
    else w.webContents.on('fake:page', () => loadPage(w));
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
    left.push(() => { srv.close(); srv.closeAllConnections(); });
    return srv;
  }) as typeof createServer;
  globalThis.setTimeout = ((...a: Parameters<typeof setTimeout>) => { const t = setTimeout(...a); left.push(() => clearTimeout(t)); return t; }) as typeof setTimeout;
  globalThis.setInterval = ((...a: Parameters<typeof setInterval>) => { const t = setInterval(...a); left.push(() => clearInterval(t)); return t; }) as typeof setInterval;
  const execPath = process.execPath;
  Object.defineProperty(process, 'execPath', { value: path.join(data, 'install', 'Program.exe'), configurable: true });
  console.debug = console.log = console.info = console.warn = console.error = () => {};
  await import(pathToFileURL(path.join(ROOT, 'electron', 'main.ts')).href + run);
  Object.defineProperty(process, 'execPath', { value: execPath, configurable: true });

  const p: Program = {
    e, updater, data, userData, main, splash, page,
    told: () => e.sent.filter((s) => s.to === 'splash' && s.channel === 'kzds:splash').map((s) => s.args[0] as { kind: string }),
    choose: (answer) => { e.ipcMain.emit('kzds:splashChoice', { sender: splash()!.webContents }, answer); },
    splashDone: () => { e.ipcMain.emit('kzds:splashDone', { sender: splash()!.webContents }); },
    uncaught: (err) => { for (const l of process.listeners('uncaughtException')) if (!before.get('uncaughtException')!.includes(l as never)) l(err, 'uncaughtException'); },
    log: () => { try { return readFileSync(path.join(userData, 'logs', 'studio.log'), 'utf8'); } catch { return ''; } },
    end: async () => {
      Object.assign(console, { debug, log, info, warn, error });
      Object.assign(globalThis, { setTimeout, setInterval });
      http.createServer = createServer;
      for (const stop of left) stop();
      for (const [n, list] of before) for (const l of process.listeners(n as 'exit')) if (!list.includes(l)) process.removeListener(n, l);
      await wait(20);
      rmSync(data, { recursive: true, force: true, maxRetries: 5 });
    },
  };
  await until(main);
  if (e.setup.page === 'ready') await until(() => page.kzds);
  return p;
}
