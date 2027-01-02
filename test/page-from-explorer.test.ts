// A demo from Explorer while the game is not found: the window that asks for the game stays, whatever is double-clicked
// meanwhile, and what it leads to decides about the demo. The page's start (src/main.ts) with the real main process,
// preload script and local server; what reads, draws and plays a demo are stand-ins.
//   node test/page-from-explorer.test.ts
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { after, test } from 'node:test';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { start, until, wait, type Program } from './fake/program.ts';
import { SmallElement, smallPage } from './small-dom.ts';
import { tidy } from './tidy.ts';

const STAND_INS: Record<string, string> = {
  'src/app/app.ts': `export const NO_GAME = 'Counter-Strike 1.6 was not found.';
    export class StudioApp {
      problems = {}; state = { playing: false, demoPath: null }; timeline = null;
      constructor(fs, api, viewer) { Object.assign(this, { fs, api, viewer }); }
      start() {} emit() {} exporting() { return false; } set(s) { Object.assign(this.state, s); }
      play() { this.state.playing = true; } pause() { this.state.playing = false; }
      closeDemo() { this.state.demoPath = null; } setDemo(tl, map, audio, demoPath) { this.timeline = tl; this.state.demoPath = demoPath; }
    }`,
  'src/app/modules.ts': `const none = async () => ({});
    export const loadModule = async (name) => ({
      viewer: { Viewer: class { setMap() {} async setTimeline() {} } }, hud: { loadHud: none }, analysis: {}, highlights: { mountHighlights: () => ({}) },
      demo: { parseDemoInWorker: async () => ({ info: { mapName: 'de_dust2', startTime: 0, endTime: 60 }, players: [], rounds: [], kills: [] }) },
      map: { loadMap: async () => { throw new Error('Map file maps/de_dust2.bsp was not found'); } }, audio: { GameAudio: class { async preload() {} } },
    })[name];`,
  'src/app/stubviewer.ts': 'export class StubViewer {}',
  'src/ui/demobrowser.ts': 'export class DemoBrowser { isOpen = false; async show() { this.isOpen = true; } close() { this.isOpen = false; } async refresh() {} }',
  'src/ui/mainwindow.ts': "export class MainWindow { el = document.createElement('div'); hosts = { clipsPanel: document.createElement('div') }; view = { stage: null }; downloads = { show() {} }; }",
  'src/ui/gameres.ts': 'export async function loadMarlett() {}',
  'src/ui/report.ts': 'export const openDemoFacts = () => [], setReportFacts = () => {};',
  'src/ui/settings.ts': 'export async function openSettings() {}',
  'src/app/netcvars.ts': 'export const readInterp = async () => 0.1;',
  'src/app/serverfiles.ts': "const r = { address: '', missing: [], fetched: [] }; export const prepareServerFiles = async () => r, dropDamaged = async () => ({ gone: [], report: r }), reportNote = () => '', settleReport = (x) => x;",
  'src/clips/exporter.ts': 'export const exportRunning = () => false;',
  'src/highlights/store.ts': 'export const flushProjectSaves = async () => {};',
};
registerHooks({
  resolve(specifier, context, next) {
    if (specifier.endsWith('.css')) return { url: 'data:text/javascript,', shortCircuit: true };
    const found = next(specifier, context), name = Object.keys(STAND_INS).find((n) => found.url.endsWith(`/${n}`));
    return name ? { url: `data:text/javascript,${encodeURIComponent(STAND_INS[name])}`, shortCircuit: true } : found;
  },
});

const dir = mkdtempSync(path.join(os.tmpdir(), 'kzds-page-test-')), FIRST = path.join(dir, 'a match.dem'), SECOND = path.join(dir, 'another.dem');
for (const f of [FIRST, SECOND]) writeFileSync(f, 'HLDEMO');
after(() => tidy(dir));

interface Page { p: Program; windows(): string[]; press(text: string): Promise<void>; doubleClick(file: string): void; open(): string | null; playing(): boolean; reloads(): number; game: string }
let pages = 0;
/** The program is started with the first demo, and there is no game on this PC. */
async function page(fn: (x: Page) => Promise<void>): Promise<void> {
  const game = path.join(dir, `game ${++pages}`), p = await start({ words: [FIRST], env: { CS16_DIR: '', KZDS_GAME_DIRS: game } });
  const small = smallPage(), g = globalThis as unknown as Record<string, unknown>, { body } = document as unknown as { body: SmallElement }, root = new SmallElement('div'), { fetch } = globalThis;
  let reloads = 0;
  body.append(root);
  (document as unknown as Record<string, unknown>).getElementById = () => root;
  Object.assign(g, {
    kzds: p.page.kzds, localStorage: { length: 0, getItem: () => null, setItem() {} }, location: { search: '', reload() { reloads++; } },
    fetch: async (url: string, init?: RequestInit) => p.e.protocol.handler!(new Request(new URL(url, 'http://kzds.localhost/'), init)),
  });
  const studio = () => (g.studio as { state: { demoPath: string | null; playing: boolean } }).state;
  const x: Page = {
    p, game, reloads: () => reloads, open: () => studio().demoPath && path.basename(studio().demoPath!), playing: () => studio().playing,
    windows: () => body.querySelectorAll('.vg-modal-layer').map((l) => l.querySelector('.vg-frame-title')!.textContent),
    press: async (text) => { body.querySelectorAll('button').find((b) => b.textContent === text)!.click(); await wait(20); },
    // (the window comes to the front, and the page hears that it has the keyboard)
    doubleClick: (file) => { p.e.app.emit('second-instance', {}, [], dir, { file }); small.key('', { type: 'focus' }); },
  };
  try {
    await import(`../src/main.ts?page=${pages}`);
    await until(() => x.windows().length);
    await fn(x);
  } finally {
    globalThis.fetch = fetch;
    await p.end();
  }
}

test('without the game a second double-click leaves the window that asks for it, and the last demo opens after it', () => page(async (x) => {
  assert.deepEqual([x.windows(), x.open()], [['Counter-Strike 1.6'], null]);
  x.doubleClick(SECOND); // (still behind the splash)
  await wait(150);
  assert.deepEqual([x.windows(), x.open()], [['Counter-Strike 1.6'], null]);
  await x.p.play();
  assert.deepEqual([x.windows(), x.open()], [['Counter-Strike 1.6'], null]);
  await x.press('Go on without the game');
  await until(() => x.playing());
  assert.deepEqual([x.open(), x.windows().includes('Counter-Strike 1.6')], ['another.dem', false]);
  assert.equal(await x.p.page.kzds.onFile!(() => {}), null, 'and it is not opened once more');
}));

test('the game was installed meanwhile: the page is loaded again, and gets the demo', () => page(async (x) => {
  await x.p.play();
  mkdirSync(path.join(x.game, 'cstrike', 'maps'), { recursive: true });
  x.doubleClick(SECOND);
  await until(() => x.reloads());
  assert.equal(x.open(), null);
  assert.equal(await x.p.page.kzds.onFile!(() => {}), SECOND);
}));
