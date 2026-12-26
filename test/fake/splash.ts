// The page of the start-up splash in plain Node: its own preload script and script (electron/splash/)
// with a stand-in for the document and a clock that the test moves.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const DIR = path.join(import.meta.dirname, '..', '..', 'electron', 'splash');
const read = (name: string) => readFileSync(path.join(DIR, name), 'utf8');
const SCRIPT = read('splash.js'), PRELOAD = read('preload.cjs');
/** Every element with an id: hidden or not, and the text it has from the start. */
const IDS = [...read('index.html').matchAll(/ id="([\w-]+)"( hidden)?>([^<]*)/g)];

class El {
  textContent = '';
  className = '';
  hidden = false;
  kids: El[] = [];
  on: Record<string, () => void> = {};
  classList = { toggle: () => {} };
  appendChild(e: El) { this.kids.push(e); }
  querySelectorAll() { return this.kids; }
  addEventListener(type: string, fn: () => void) { this.on[type] = fn; }
}

/** Electron's ipcRenderer, as far as the splash uses it. */
export interface SplashIpc {
  send(channel: string, ...a: unknown[]): void;
  on(channel: string, fn: (ev: unknown, ...a: unknown[]) => void): void;
}
export type SplashPage = ReturnType<typeof splashPage>;

export function splashPage(ipcRenderer: SplashIpc) {
  const byId = new Map(IDS.map(([, id, hidden, text]) => [id, Object.assign(new El(), { hidden: !!hidden, textContent: text.trim() })]));
  const el = (id: string) => { const e = byId.get(id); if (!e) throw new Error(`the page has no #${id}`); return e; };
  const items = [new El(), new El()];
  let now = 0, timers: { at: number; fn: () => void; every: number; id: number }[] = [], ids = 0;
  let onKey: (ev: object) => void = () => {};
  const add = (fn: () => void, ms: number, every: number) => { timers.push({ at: now + ms, fn, every, id: ++ids }); return ids; };
  let bridge: unknown;
  new Function('require', PRELOAD)(() => ({ ipcRenderer, contextBridge: { exposeInMainWorld: (_name: string, api: unknown) => { bridge = api; } } }));
  vm.runInNewContext(SCRIPT, {
    document: {
      body: new El(),
      getElementById: el,
      createElement: () => new El(),
      querySelectorAll: () => items,
      addEventListener: (_type: string, fn: (ev: object) => void) => { onKey = fn; },
    },
    performance: { now: () => now },
    window: { splash: bridge },
    setTimeout: (fn: () => void, ms: number) => add(fn, ms, 0), setInterval: (fn: () => void, ms: number) => add(fn, ms, ms),
    clearTimeout: (id: number) => { timers = timers.filter((t) => t.id !== id); },
  });
  /** What can be picked right now. */
  const offered = () => [...(el('menu').hidden ? [] : items), ...(el('leave').hidden ? [] : [el('leave')])];
  return {
    wait: (ms: number) => {
      for (const end = now + ms; ;) {
        const next = timers.filter((t) => t.at <= end).sort((a, b) => a.at - b.at)[0];
        if (!next) { now = end; return; }
        now = next.at;
        if (next.every) next.at += next.every; else timers = timers.filter((t) => t !== next);
        next.fn();
      }
    },
    key: (key: string, repeat = false) => onKey({ key, repeat, preventDefault() {} }),
    picks: () => offered().map((e) => e.textContent),
    /** Clicks one of the things that can be picked. */
    click: (what: string) => {
      const e = offered().find((x) => x.textContent === what);
      if (!e) throw new Error(`the splash does not offer "${what}", but [${offered().map((x) => x.textContent)}]`);
      e.on.click();
    },
    line: () => [el('line').textContent, el('percent').textContent].filter(Boolean).join(' '),
    /** The two lines above the choice. */
    question: () => (el('menu').hidden ? [] : [el('menu-head').textContent, el('menu-note').textContent]),
  };
}
