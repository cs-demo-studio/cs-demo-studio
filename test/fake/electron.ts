// A stand-in for the parts of Electron that electron/main.ts uses, so that file runs in plain Node
// (see program.ts). Windows are event emitters; the order of closing, quitting and loading is the
// one of Electron 45: a held "close" keeps the window and ends the quit, window.close() of a page
// ends the window without "close", a page that fails to load is "ready to show" all the same.
import { EventEmitter } from 'node:events';
import path from 'node:path';

/** Folder with one folder per app.getPath name; app.isPackaged; what the page and GitHub do. */
export const setup = {
  data: '',
  root: '',
  packaged: true,
  version: '3.2.0',
  /** ready: loads and can be shown. fails: net::ERR_FAILED. never: no answer. */
  page: 'ready' as 'ready' | 'fails' | 'never',
  /** ready: it comes up and its script plays. unseen: its script plays, but it is never painted.
   *  frozen: it comes up and does nothing. never: not even that. */
  splash: 'ready' as 'ready' | 'unseen' | 'frozen' | 'never',
  fetch: (async () => { throw new Error('net::ERR_INTERNET_DISCONNECTED'); }) as (url: string) => Promise<Response>,
  /** False: the program is running already, and this is a second start of it. */
  first: true,
  /** Told about every new window, before it loads anything. */
  created: (_w: BrowserWindow): void => {},
};
/** Everything worth looking at, in order. */
export const events: string[] = [];
export const sent: { to: string; channel: string; args: unknown[] }[] = [];
export const windows: BrowserWindow[] = [];
const soon = (fn: () => void) => { setImmediate(fn); };

class Contents extends EventEmitter {
  session = { setSpellCheckerEnabled() {} };
  /** Whether it may rest while the window is minimised or covered. The real one forgets it with a new page. */
  throttled: boolean | null = null;
  setBackgroundThrottling(on: boolean) { this.throttled = on; }
  crashed = false;
  private w: BrowserWindow;
  constructor(w: BrowserWindow) { super(); this.w = w; }
  send(channel: string, ...args: unknown[]) {
    if (this.w.isDestroyed()) throw new Error('Object has been destroyed');
    sent.push({ to: this.w.kind, channel, args });
    if (!this.crashed) this.emit('fake:message', channel, args);
  }
  setWindowOpenHandler() {}
  reload() { events.push('reload'); this.crashed = false; this.w.load(); }
  crash(reason = 'crashed') {
    this.crashed = true;
    app.emit('render-process-gone', {}, this, { reason, exitCode: 5 });
    this.emit('render-process-gone', {}, { reason, exitCode: 5 });
  }
}

export class BrowserWindow extends EventEmitter {
  kind: 'splash' | 'main';
  webContents: Contents;
  visible = false;
  minimized = false;
  focused = false;
  dead = false;
  /** The page does not react any more: the window does not close either. */
  stuck = false;
  bar: number | null = null;
  flashing = false;
  /** Everything between the program and this window's page. */
  options: { width?: number; webPreferences?: { preload?: string; additionalArguments?: string[] } };
  constructor(o: BrowserWindow['options']) {
    super();
    this.options = o;
    this.kind = o.width === 480 ? 'splash' : 'main';
    this.webContents = new Contents(this);
    windows.push(this);
    setup.created(this);
  }
  load() {
    soon(() => {
      if (this.dead) return;
      if (this.kind === 'splash') {
        if (setup.splash === 'never' || setup.splash === 'unseen') return;
        this.webContents.emit('did-navigate', {});
        this.emit('ready-to-show');
        return;
      }
      if (setup.page === 'never') return;
      if (setup.page === 'fails') this.webContents.emit('did-fail-load', {}, -2, 'ERR_FAILED', 'http://kzds.localhost/', true);
      if (this.dead) return;
      this.webContents.emit('did-navigate', {});
      this.webContents.emit('fake:page');
      this.webContents.emit('did-finish-load');
      this.emit('ready-to-show');
    });
  }
  async loadFile() { this.load(); }
  async loadURL() { this.load(); if (setup.page === 'fails') throw new Error('ERR_FAILED (-2)'); }
  show() { this.visible = true; events.push(`${this.kind} shown`); this.emit('show'); }
  hide() { this.visible = false; events.push(`${this.kind} hidden`); }
  maximize() { events.push(`${this.kind} maximized`); }
  restore() { this.minimized = false; }
  focus() { this.focused = true; this.emit('focus'); }
  isVisible() { return this.visible; }
  isMinimized() { return this.minimized; }
  isFocused() { return this.focused; }
  isDestroyed() { return this.dead; }
  setProgressBar(p: number) { this.bar = p; }
  flashFrame(on: boolean) { this.flashing = on; }
  destroy() {
    if (this.dead) return;
    this.dead = true;
    this.visible = false;
    windows.splice(windows.indexOf(this), 1);
    events.push(`${this.kind} closed`);
    this.emit('closed');
    if (windows.length) return;
    if (app.quitting) app.shutDown(); else app.emit('window-all-closed');
  }
  /** What the X, Alt+F4 and app.quit() do. False when the program holds the window. */
  close(): boolean {
    let held = false;
    this.emit('close', { preventDefault() { held = true; } });
    if (held) { app.quitting = false; return false; }
    if (!this.stuck) soon(() => this.destroy());
    return true;
  }
}

class App extends EventEmitter {
  quitting = false;
  ended = false;
  relaunched = 0;
  /** What the program is started again with, and what a second start hands over to the first. */
  again: string[] | null = null;
  handsOver: unknown = null;
  get isPackaged() { return setup.packaged; }
  setName() {}
  setAppUserModelId() {}
  disableDomainBlockingFor3DAPIs() {}
  /** Folders the program has put in another place. */
  private moved: Record<string, string> = {};
  setPath(name: string, folder: string) { this.moved[name] = folder; }
  getAppPath() { return setup.root; }
  getVersion() { return setup.version; }
  getPath(name: string) { return this.moved[name] ?? path.join(setup.data, name); }
  isReady() { return true; }
  whenReady() { return Promise.resolve(); }
  requestSingleInstanceLock(more?: unknown) { this.handsOver = more; return setup.first; }
  relaunch(o?: { args?: string[] }) { this.relaunched++; this.again = o?.args ?? null; }
  getGPUFeatureStatus() { return { webgl: 'enabled' }; }
  async getGPUInfo() { return { gpuDevice: [{ vendorId: 4318, deviceId: 7938, deviceString: 'Made-up card', driverVersion: '1.2.3' }] }; }
  quit() {
    if (this.quitting || this.ended) return;
    this.quitting = true;
    this.emit('before-quit', {});
    if (!windows.length) { this.shutDown(); return; }
    for (const w of [...windows]) w.close();
  }
  shutDown() {
    let held = false;
    this.emit('will-quit', { preventDefault() { held = true; } });
    if (held) { this.quitting = false; return; }
    this.ended = true;
    events.push('ended');
    this.emit('quit', {}, 0);
  }
  exit(code = 0) { this.ended = true; events.push(`exit ${code}`); }
}
export const app = new App();

export interface Box { message: string; detail: string; buttons: string[]; on: 'main' | null }
/** The message boxes so far, and what is pressed: a button's text, or a promise of it. Without an
 *  answer a box stays open. */
export const boxes: Box[] = [];
export const answers: (string | Promise<string>)[] = [];
async function box(a: unknown, b?: unknown) {
  const o = (b ?? a) as { message: string; detail?: string; buttons: string[]; cancelId?: number; signal?: AbortSignal };
  boxes.push({ message: o.message, detail: o.detail ?? '', buttons: o.buttons, on: b ? (a as BrowserWindow).kind as 'main' : null });
  events.push(`box: ${o.message}`);
  const gone = new Promise<null>((r) => { o.signal?.addEventListener('abort', () => { events.push(`box gone: ${o.message}`); r(null); }); });
  const said = await (answers.length ? Promise.race([answers.shift()!, gone]) : gone);
  if (said === null) return { response: o.cancelId ?? 0 };
  if (!o.buttons.includes(said)) throw new Error(`the box "${o.message}" has no button "${said}"`);
  return { response: o.buttons.indexOf(said) };
}
export const dialog = {
  showMessageBox: box,
  showErrorBox: (_title: string, text: string) => { events.push(`error box: ${text}`); },
  showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
};

class Ipc extends EventEmitter {
  handlers: Record<string, (ev: unknown, ...a: unknown[]) => unknown> = {};
  handle(channel: string, fn: (ev: unknown, ...a: unknown[]) => unknown) { this.handlers[channel] = fn; }
}
export const ipcMain = new Ipc();
export const awake = new Set<number>();
let blockers = 0;
export const powerSaveBlocker = {
  start: (type: string) => { awake.add(++blockers); events.push(`awake (${type})`); return blockers; },
  stop: (id: number) => { events.push('may sleep'); return awake.delete(id); },
};
export const Menu = { setApplicationMenu() {} };
export const net = { fetch: (url: string) => { events.push(`GET ${url}`); return setup.fetch(url); } };
export const protocol = { handler: null as null | ((r: Request) => Promise<Response>), handle(_scheme: string, fn: (r: Request) => Promise<Response>) { this.handler = fn; } };
export const session = { defaultSession: { setSpellCheckerEnabled() {} } };
/** `held`: another program has it, and what is written gets lost without a word. */
export const clipboard = { text: '', held: false, async writeText(t: string) { if (!this.held) this.text = t; }, async readText() { return this.text; } };
/** Windows encrypts for one user, or cannot. */
export const safeStorage = {
  works: true,
  async isAsyncEncryptionAvailable() { return this.works; },
  async encryptStringAsync(t: string) { return Buffer.from(Buffer.from(t).map((x) => x ^ 0x5a)); },
  async decryptStringAsync(b: Buffer) { return { result: Buffer.from(b.map((x) => x ^ 0x5a)).toString('utf8'), shouldReEncrypt: false }; },
};
export const shell = {
  openExternal: async (url: string) => { events.push(`browser: ${url}`); },
  openPath: async (p: string) => { events.push(`folder: ${p}`); return ''; },
};
