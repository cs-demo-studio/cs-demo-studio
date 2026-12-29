// Opening a demo (src/app/loaddemo.ts) and the Server files window (src/ui/serverfiles.ts), with stand-ins
// for the parser, the map, the sound and the local server: a second demo while the first one loads, error
// windows, the pause while another demo is picked, "Open without them", "Try again", damaged files.
//   node test/loading-demo.test.ts
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { beforeEach, test } from 'node:test';
import type { StudioApp } from '../src/app/app.ts';
import type { DemoSource } from '../src/app/loaddemo.ts';
import type { DemoTimeline } from '../src/contract/types.ts';
import { smallPage, type SmallElement } from './small-dom.ts';

const page = smallPage();
const fakes: Record<string, unknown> = {};
(globalThis as unknown as { fakes: unknown }).fakes = fakes;
registerHooks({
  load(url, context, next) {
    if (url.endsWith('/src/app/modules.ts')) return { format: 'module', shortCircuit: true, source: 'export const loadModule = async (k) => globalThis.fakes[k];' };
    return next(url, context);
  },
});
const { NO_GAME } = await import('../src/app/app.ts');
const { SAMPLE } = await import('../src/app/sample.ts');
const { openDemo, reopenDemo, sourceOfOpen, waitWhilePicking } = await import('../src/app/loaddemo.ts');
const { openServerFiles } = await import('../src/ui/serverfiles.ts');
const { openVersions } = await import('../src/highlights/versions.ts');
const { noteDamaged, takeDamaged } = await import('../src/core/damaged.ts');
const { prepareServerFiles } = await import('../src/app/serverfiles.ts');
const { mockTimeline } = await import('./ui-mock.ts');

const wait = (ms: number) => new Promise<void>((r) => { setTimeout(r, ms); });
async function until(what: string, f: () => boolean): Promise<void> {
  for (let i = 0; i < 400; i++) { if (f()) return; await wait(5); }
  assert.fail(`did not come: ${what}`);
}

// ------------------------------------------------------------------ the stand-ins

/** The files a demo's server required, and the address it names. */
let needs: string[] = [];
let address = 'http://files.example.net/cs';
/** Milliseconds each part of a load takes. */
const TIME = { parse: 20, map: 20, models: 30, sound: 10 };
let mapsInMemory = 0, mapFails: string | null = null;
Object.assign(fakes, {
  demo: {
    parseDemoInWorker: async (_b: Uint8Array, o: { fileName: string; signal: AbortSignal }): Promise<DemoTimeline> => {
      await wait(TIME.parse);
      if (o.signal.aborted) throw new DOMException('stopped', 'AbortError');
      if (o.fileName.startsWith('bad')) throw new Error('The demo file is cut off before the game starts.');
      const tl = mockTimeline();
      Object.assign(tl.info, { fileName: o.fileName, mapName: 'KZ_Custom' });
      Object.assign(tl.resources, { files: needs.map((name) => ({ type: 2, name, size: 0 })), downloadUrl: address });
      return tl;
    },
  },
  map: {
    loadMap: async () => {
      await wait(TIME.map);
      if (mapFails) { if (mapFails.includes('damaged')) noteDamaged('maps/kz_custom.bsp'); throw new Error(mapFails); }
      mapsInMemory++;
      return { name: 'm', dispose() { mapsInMemory--; } };
    },
  },
  audio: { GameAudio: class { async preload() { await wait(TIME.sound); } } },
});

/** The local server: what it was asked, and how far its fetch is. */
interface Fetching { id: string; state: string; total: number; done: number; bytes: number; current: string; fetched: { path: string; bytes: number }[]; failed: { path: string; reason: string }[] }
let asked: { path: string; body?: Record<string, unknown> }[] = [];
/** Files that are on this PC, and the ones among them that the program has fetched. */
let here = new Set<string>(), fetched = new Set<string>();
let job: Fetching;
/** What a fetch brings: called for the files asked for. */
let brings: (files: string[]) => Partial<Fetching> = () => ({ state: 'running' });
globalThis.fetch = (async (input: string, init?: { body?: string }) => {
  const url = new URL(input, 'http://x'), body = init?.body ? JSON.parse(init.body) as Record<string, unknown> : undefined;
  asked.push({ path: url.pathname, body });
  const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status });
  switch (url.pathname) {
    case '/api/demo': return url.searchParams.get('path')!.includes('gone') ? json({ error: 'demo not found' }, 404) : new Response(new TextEncoder().encode(url.searchParams.get('path')!.includes('text') ? 'a letter' : 'HLDEMO\0\0 and more'));
    case '/api/demo/sidecar': return url.searchParams.get('path')!.includes('with edits') ? json({ made: 'up' }) : new Response(null, { status: 204 });
    case '/api/content/check': return json({ missing: (body!.files as string[]).filter((f) => !here.has(f)), fetchAllowed: true });
    case '/api/content/fetch': {
      const files = (body!.files as { path: string }[]).map((f) => f.path);
      job = { id: 'j', state: 'done', total: files.length, done: 0, bytes: 0, current: '', fetched: [], failed: [], ...brings(files) };
      for (const f of job.fetched) { here.add(f.path); fetched.add(f.path); }
      return json(job);
    }
    case '/api/content/job': return json(job);
    case '/api/content/cancel': job.state = 'stopped'; return new Response(null, { status: 204 });
    case '/api/content/damaged': { const gone = (body!.files as string[]).filter((f) => fetched.delete(f)); for (const f of gone) here.delete(f); return json({ gone }); }
    default: return json({ error: `nobody answers ${url.pathname}` }, 404);
  }
}) as unknown as typeof fetch;

interface Program { app: StudioApp; log: string[]; forgotten: string[][]; /** Demos that are in the view's hands right now, and the most at once. */ view: { now: number; most: number } }
function program(): Program {
  const log: string[] = [], forgotten: string[][] = [], view = { now: 0, most: 0 };
  const app = {
    state: { playing: false, demoPath: null }, timeline: null, map: null, demoFile: null, serverFiles: null, problems: {},
    exporting: () => false,
    pause() { this.state = { ...this.state, playing: false }; log.push('pause'); },
    play() { this.state = { ...this.state, playing: true }; log.push('play'); },
    api: { demos: async () => [] as unknown[] },
    fs: { readTextIfExists: async () => null, read: async () => null, forgetMissing: async (also: string[] = []) => { forgotten.push(also); } },
    viewer: { setMap() {}, async setTimeline(tl: unknown) { if (!tl) return; view.most = Math.max(view.most, ++view.now); await wait(TIME.models); view.now--; } },
    closeDemo() { (this.map as { dispose(): void } | null)?.dispose(); this.map = null; this.timeline = null; this.serverFiles = null; },
    setDemo(tl: DemoTimeline, map: unknown, _a: unknown, path: string) { this.timeline = tl as never; this.map = map as never; this.state = { ...this.state, demoPath: path as never }; log.push(`open ${tl.info.fileName}`); },
  };
  return { app: app as unknown as StudioApp, log, forgotten, view };
}
const listed = (name: string): DemoSource => ({ kind: 'server', entry: { name, path: `C:\\demos\\${name}`, size: 100, mtime: 0, map: '' } });
const openName = (p: Program) => p.app.timeline?.info.fileName ?? null;

// ------------------------------------------------------------------ what is on the screen

const body = () => (globalThis as unknown as { document: { body: SmallElement } }).document.body;
const windows = () => body().querySelectorAll('.vg-modal-layer');
const titles = () => windows().map((w) => w.querySelector('.vg-frame-title')!.childNodes[0]);
const top = () => windows().at(-1)!;
const shown = (w: SmallElement) => w.querySelectorAll('.vg-button').filter((b) => !b.hidden).map((b) => b.textContent);
const press = (name: string, w = top()) => { const b = w.querySelectorAll('.vg-button').find((x) => !x.hidden && x.textContent === name); assert.ok(b, `no button "${name}", only ${shown(w)}`); b.click(); };
const said = (cls: string) => body().querySelectorAll(cls).at(-1)?.textContent ?? '';

beforeEach((t) => {
  for (const w of windows()) w.remove();
  Object.assign(TIME, { parse: 20, map: 20, models: 30, sound: 10 });
  needs = []; address = 'http://files.example.net/cs'; asked = []; here = new Set(); fetched = new Set(); mapFails = null; mapsInMemory = 0;
  brings = () => ({ state: 'running' });
  takeDamaged();
  for (const k of ['info', 'warn', 'error'] as const) (t as unknown as { mock: { method: (o: object, k: string, f: () => void) => void } }).mock.method(console, k, () => {});
});

// ------------------------------------------------------------------ more than one

test('another demo while the first one loads takes its place, at whatever step that is', async () => {
  for (const after of [0, 10, 30, 50, 75, 90]) {
    const p = program();
    mapsInMemory = 0;
    const one = openDemo(p.app, listed('one.dem'));
    await wait(after);
    const two = openDemo(p.app, listed('two.dem'));
    const r = await Promise.all([one, two]);
    assert.equal(r[1], 'open', `after ${after} ms`);
    assert.ok(['cancelled', 'open'].includes(r[0]), `after ${after} ms: ${r[0]}`);
    assert.deepEqual([openName(p), mapsInMemory, titles()], ['two.dem', 1, []], `after ${after} ms`);
  }
  // the same demo twice at once
  const p = program();
  assert.deepEqual(await Promise.all([openDemo(p.app, listed('a.dem')), openDemo(p.app, listed('a.dem'))]), ['cancelled', 'open']);
  assert.deepEqual(p.log.filter((l) => l.startsWith('open')), ['open a.dem']);
});

test('a demo that loads quicker than the one before it waits until that one is done with the view', async () => {
  const p = program();
  TIME.models = 150;
  const one = openDemo(p.app, listed('one.dem'));
  await until('the models', () => p.view.now === 1);
  Object.assign(TIME, { parse: 1, map: 1, models: 20 });
  assert.deepEqual(await Promise.all([one, openDemo(p.app, listed('two.dem'))]), ['open', 'open']);
  assert.deepEqual([p.view.most, p.log.filter((l) => l.startsWith('open')), mapsInMemory, titles()], [1, ['open one.dem', 'open two.dem'], 1, []]);
});

test('error windows do not pile up: the next demo closes the one before', async () => {
  const p = program();
  for (const n of ['bad1.dem', 'bad2.dem', 'text.dem', 'bad3.dem']) assert.equal(await openDemo(p.app, listed(n)), 'failed');
  assert.deepEqual(titles(), ['Loading bad3.dem']);
  assert.deepEqual([said('.loading-info'), shown(top())], ['The demo file is cut off before the game starts.', ['Close']]);
  assert.equal(await openDemo(p.app, listed('good.dem')), 'open');
  assert.deepEqual([titles(), openName(p)], [[], 'good.dem']);
});

test('demos dropped during an export: one window says to wait, however many there are', async () => {
  const p = program();
  p.app.exporting = () => true;
  for (let i = 0; i < 3; i++) assert.equal(await openDemo(p.app, listed('a.dem')), 'failed');
  assert.deepEqual([titles(), said('.vg-label')], [['Open Demo'], 'Wait for the export to finish.']);
  press('OK');
  await wait(1);
  assert.deepEqual(titles(), []);
  await openDemo(p.app, listed('a.dem'));
  assert.equal(titles().length, 1, 'and it is said again the next time');
  press('OK');
  await wait(1);
});

test('an export that begins while a demo loads keeps the demo it needs', async () => {
  const p = program();
  await openDemo(p.app, listed('first.dem'));
  let exporting = false;
  p.app.exporting = () => exporting;
  const r = openDemo(p.app, listed('second.dem'));
  await wait(TIME.parse / 2);
  exporting = true;
  assert.equal(await r, 'failed');
  assert.deepEqual([openName(p), mapsInMemory, titles(), said('.vg-label')], ['first.dem', 1, ['Open Demo'], 'Wait for the export to finish.']);
  press('OK');
  exporting = false;
  assert.deepEqual([await openDemo(p.app, listed('second.dem')), openName(p)], ['open', 'second.dem']);
});

test('Cancel and Escape leave the demo that is open, and an abort signal does the same', async () => {
  const p = program();
  await openDemo(p.app, listed('first.dem'));
  for (const stop of [() => press('Cancel'), () => page.key('Escape')]) {
    const r = openDemo(p.app, listed('second.dem'));
    await wait(30);
    stop();
    assert.equal(await r, 'cancelled');
  }
  const ctrl = new AbortController(), r = openDemo(p.app, listed('third.dem'), ctrl.signal);
  await wait(30);
  ctrl.abort();
  assert.deepEqual([await r, await openDemo(p.app, listed('fourth.dem'), ctrl.signal)], ['cancelled', 'cancelled']);
  assert.deepEqual([openName(p), titles()], ['first.dem', []]);
});

// ------------------------------------------------------------------ the demo that is open

test('the open demo waits while another one is picked, and goes on when none was', () => {
  const p = program(), picking = waitWhilePicking(p.app);
  const playing = () => p.app.state.playing;
  p.app.play();
  picking.onShown();
  assert.equal(playing(), false);
  picking.onClosed(false);
  assert.equal(playing(), true, 'closed without choosing');
  picking.onShown();
  picking.onClosed(true);
  assert.equal(playing(), false, 'a demo was chosen');
  picking.onShown();
  picking.onClosed(false);
  assert.equal(playing(), false, 'it was paused before');
});

test('the window with the earlier versions of the open demo goes, or does not come, when another one opens', async () => {
  const p = program(), used: string[] = [];
  await openDemo(p.app, listed('first.dem'));
  let answer = () => {};
  const list = [{ name: 'a', date: '2026-12-26T10:00:00.000Z', items: 3, clips: 3, others: 0 }];
  const project = { olderVersions: () => new Promise((r) => { answer = () => r({ list, use: async (n: string) => { used.push(n); } }); }) } as unknown as Parameters<typeof openVersions>[0];
  // on the screen when the next demo begins to open
  let shows = openVersions(project);
  answer();
  await shows;
  assert.deepEqual(titles(), ['Earlier versions']);
  let r = openDemo(p.app, listed('second.dem'));
  await wait(5);
  assert.deepEqual(titles(), ['Loading second.dem']);
  await r;
  // still asked for at that moment
  shows = openVersions(project);
  r = openDemo(p.app, listed('third.dem'));
  await wait(5);
  answer();
  await Promise.all([shows, r]);
  assert.deepEqual([titles(), used], [[], []]);
  // and it works as ever: one is used, and the window goes
  shows = openVersions(project);
  answer();
  await shows;
  press('Use this one');
  await wait(1);
  assert.deepEqual([titles(), used], [[], ['a']]);
});

test('the open demo does not play on while another one loads', async () => {
  const p = program();
  await openDemo(p.app, listed('first.dem'));
  p.app.play();
  const r = openDemo(p.app, listed('bad.dem'));
  await wait(5);
  assert.equal(p.app.state.playing, false);
  assert.equal(await r, 'failed');
});

test('a demo that was moved, deleted or changed is said in plain words', async () => {
  const p = program();
  const dropped = (name: string): DemoSource => ({ kind: 'file', file: { name: 'x.dem', arrayBuffer: () => Promise.reject(new DOMException('A requested file or directory could not be found at the time an operation was processed.', name)) } as unknown as File });
  const gone = 'The demo is not in its folder any more. Open it again with "Open Demo...".';
  for (const [src, text] of [[listed('gone.dem'), gone], [dropped('NotFoundError'), gone], [dropped('NotReadableError'), 'The demo file has changed or cannot be read. Open it again with "Open Demo...".']] as [DemoSource, string][]) {
    assert.equal(await openDemo(p.app, src), 'failed');
    assert.equal(said('.loading-info'), text);
  }
  press('Close');
  // "Open the demo again" for one that the list does not have any more
  Object.assign(p.app, { timeline: mockTimeline(), state: { ...p.app.state, demoPath: 'C:\\demos\\old.dem' } });
  assert.equal(await reopenDemo(p.app), 'failed');
  assert.deepEqual([titles(), said('.vg-label')], [['Open Demo'], gone]);
});

test('a file that is no demo of Counter-Strike 1.6 says what it is', async () => {
  const p = program();
  const packed = 'is a packed file. Unpack it first, then open the .dem that is in it.';
  const newer = 'is a demo of a newer Counter-Strike (Source, CS:GO or CS2). The program opens demos of Counter-Strike 1.6.';
  for (const [name, bytes, text] of [
    ['match.zip', [0x50, 0x4b, 3, 4, 20, 0], packed], ['match.rar', [...Buffer.from('Rar!'), 0x1a, 7, 1, 0], packed], ['match.dem.gz', [0x1f, 0x8b, 8, 0], packed],
    ['match.7z', [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c], packed], ['cs2.dem', [...Buffer.from('PBDEMS2\0')], newer], ['csgo.dem', [...Buffer.from('HL2DEMO\0')], newer],
    ['letter.txt', [...Buffer.from('hello')], 'is not a demo of Counter-Strike 1.6.'], ['nothing.dem', [], 'is empty.'],
  ] as [string, number[], string][]) {
    assert.equal(await openDemo(p.app, { kind: 'file', file: new File([new Uint8Array(bytes)], name) }), 'failed');
    assert.equal(said('.loading-info'), `${name} ${text}`);
  }
  press('Close');
});

test('the sample match can be loaded once more, although the list of demos does not have it', async () => {
  const p = program();
  Object.assign(p.app, { timeline: {}, state: { ...p.app.state, demoPath: SAMPLE.path } });
  assert.deepEqual(await sourceOfOpen(p.app), { kind: 'server', entry: SAMPLE });
  p.app.state.demoPath = 'C:\\demos\\gone.dem';
  assert.equal(await sourceOfOpen(p.app), null);
});

test('the edits file next to a demo comes along, but not one of any size', async () => {
  const p = program(), edits = () => (p.app as unknown as { demoSidecar: unknown }).demoSidecar;
  const read: number[] = [];
  const dropped = (size: number): DemoSource => ({
    kind: 'file', file: new File(['HLDEMO\0\0 and more'], 'cut.dem'),
    sidecar: { size, text: async () => { read.push(size); return '{"made":"up"}'; } } as unknown as File,
  });
  for (const [src, comes] of [[listed('with edits.dem'), true], [listed('alone.dem'), false], [dropped(20_000), true], [dropped(200e6), false]] as [DemoSource, boolean][]) {
    assert.equal(await openDemo(p.app, src), 'open');
    assert.deepEqual(edits(), comes ? { made: 'up' } : null);
  }
  assert.deepEqual(read, [20_000]);
});

// ------------------------------------------------------------------ files of the server

const FILES = ['maps/kz_custom.bsp', 'models/a.mdl', 'models/b.mdl'];

test('"Open without them" is there while files are fetched, stops that, and opens the demo', async () => {
  const p = program();
  needs = [...FILES, 'models/w_ak47.mdl'];
  here.add('models/w_ak47.mdl');
  const r = openDemo(p.app, listed('a.dem'));
  await until('the button', () => windows().length > 0 && shown(top()).includes('Open without them'));
  assert.match(said('.loading-info'), /^Getting the server's files \(0 of 3\)/);
  job.fetched.push({ path: 'models/a.mdl', bytes: 5 });
  press('Open without them');
  assert.equal(await r, 'open');
  assert.equal(asked.filter((a) => a.path === '/api/content/cancel').length, 1);
  assert.deepEqual(p.app.serverFiles!.fetched.map((f) => f.path), ['models/a.mdl']);
  assert.deepEqual(p.app.serverFiles!.missing.map((f) => [f.path, f.why]), [['maps/kz_custom.bsp', 'You did not wait for it'], ['models/b.mdl', 'You did not wait for it']]);
  // the server is told everything the demo uses, so that nothing of it is deleted to make room
  assert.deepEqual(asked.find((a) => a.path === '/api/content/fetch')!.body, { address, files: FILES.map((f) => ({ path: f, name: f })), keep: needs, again: false });
});

test('without the game no server is asked for files, and the demo opens with one word about it', async () => {
  const p = program();
  needs = [...FILES, 'models/w_ak47.mdl'];
  mapFails = 'Map file maps/kz_custom.bsp was not found in cstrike, cstrike_downloads or valve';
  p.app.problems.game = NO_GAME;
  const warned: string[] = [], r = openDemo(p.app, listed('a.dem'));
  await until('the warning', () => { const w = said('.loading-warnings'); if (w) warned.push(w); return !!w; });
  assert.equal(await r, 'open');
  assert.deepEqual([asked.filter((a) => a.path.startsWith('/api/content/')).length, warned[0]], [0, NO_GAME]);
  assert.deepEqual(p.app.serverFiles, { address: '', missing: [], fetched: [] });
});

test('asking again says so to the server, and Cancel stops the fetch', async () => {
  const tl = { resources: { models: [], sounds: [], events: [], decals: [], files: [{ type: 2, name: 'models/a.mdl', size: 0 }], downloadUrl: address } };
  const stop = new AbortController(), r = prepareServerFiles(tl, () => {}, stop.signal, { again: true });
  await until('the fetch', () => asked.some((a) => a.path === '/api/content/job'));
  assert.equal(asked.find((a) => a.path === '/api/content/fetch')!.body!.again, true);
  stop.abort();
  await assert.rejects(r, { name: 'AbortError' });
  assert.equal(asked.at(-1)!.path, '/api/content/cancel');
});

/** Opens a demo of a server that does not answer, and its Server files window. */
async function withMissing(p: Program): Promise<() => void> {
  needs = FILES;
  brings = (files) => ({ failed: files.map((path) => ({ path, reason: 'no answer' })) });
  await openDemo(p.app, listed('a.dem'));
  const show = () => openServerFiles(p.app, () => {});
  show();
  return show;
}

test('Server files: "Open the demo again" stays until the demo shows everything that came', async () => {
  const p = program(), show = await withMissing(p);
  assert.deepEqual([said('.sf-status'), shown(top())], ['The address did not answer in time. "Try again" waits longer for it.', ['Try again', 'Close']]);
  brings = () => ({ fetched: [{ path: 'models/a.mdl', bytes: 5 }], failed: [{ path: 'maps/kz_custom.bsp', reason: 'HTTP 404' }, { path: 'models/b.mdl', reason: 'HTTP 404' }] });
  press('Try again');
  await until('the answer', () => said('.sf-status').includes('here now'));
  assert.deepEqual([said('.sf-status'), shown(top()), titles()], ['One file is here now. Open the demo again to see it.', ['Try again', 'Open the demo again', 'Close'], ['Server files']]);
  // once more, and nothing comes
  brings = (files) => ({ failed: files.map((path) => ({ path, reason: 'HTTP 404' })) });
  press('Try again');
  await until('the answer', () => said('.sf-status').startsWith('Nothing new'));
  assert.deepEqual(shown(top()), ['Try again', 'Open the demo again', 'Close']);
  press('Close');
  show();
  assert.deepEqual([said('.sf-status'), shown(top())], ['Files have come since the demo was opened. Open it again to see them.', ['Try again', 'Open the demo again', 'Close']]);
  (p.app.api as unknown as { demos: () => Promise<unknown[]> }).demos = async () => [{ name: 'a.dem', path: 'C:\\demos\\a.dem', size: 1, mtime: 0, map: '' }];
  press('Open the demo again');
  assert.deepEqual(titles().includes('Server files'), false);
  await until('the demo', () => p.log.filter((l) => l === 'open a.dem').length === 2);
  show();
  assert.deepEqual(shown(top()), ['Try again', 'Close']);
});

test('Server files: another demo closes the window and stops "Try again", and its files do not go to the new demo', async () => {
  const p = program();
  await withMissing(p);
  brings = () => ({ state: 'running' });
  press('Try again');
  await until('the fetch', () => said('.sf-status').startsWith('Getting'));
  const before = job;
  brings = (files) => ({ failed: files.map((path) => ({ path, reason: 'HTTP 404' })) });
  const r = openDemo(p.app, listed('b.dem'));
  await until('the loading window', () => titles().includes('Loading b.dem'));
  assert.deepEqual([titles(), before.state], [['Loading b.dem'], 'stopped']);
  assert.equal(await r, 'open');
  await wait(300);
  assert.deepEqual([titles(), openName(p), p.app.serverFiles!.missing[0].why, p.app.serverFiles!.late], [[], 'b.dem', 'Not at the address (HTTP 404)', undefined]);
});

// ------------------------------------------------------------------ damaged files

test('a fetched map that is damaged is missing again, and it says how to get it once more', async () => {
  const p = program();
  needs = FILES;
  for (const f of FILES) { here.add(f); fetched.add(f); }
  mapFails = 'The map file is damaged.';
  assert.equal(await openDemo(p.app, listed('a.dem')), 'open');
  assert.deepEqual(p.app.serverFiles!.missing, [{ path: 'maps/kz_custom.bsp', kind: 'map', why: 'The file was damaged', standIn: 'The map is not shown' }]);
  assert.equal(p.app.problems.map, 'Map KZ_Custom not shown: its file was damaged. Click "1 server file missing" at the top and press "Try again" to get it once more.');
  assert.ok(p.forgotten.some((f) => f.includes('maps/kz_custom.bsp')), 'the page does not keep the damaged one');
  // "Try again" asks for it, and the next opening has it
  mapFails = null;
  brings = (files) => ({ fetched: files.map((path) => ({ path, bytes: 5 })) });
  openServerFiles(p.app, () => {});
  press('Try again');
  await until('the answer', () => said('.sf-status').includes('here now'));
  assert.deepEqual(asked.filter((a) => a.path === '/api/content/fetch').at(-1)!.body!.files, [{ path: 'maps/kz_custom.bsp', name: 'maps/kz_custom.bsp' }]);
  press('Close');
  await openDemo(p.app, listed('a.dem'));
  assert.deepEqual([p.app.problems.map, p.app.serverFiles!.missing, mapsInMemory], [null, [], 1]);
});

test('a damaged map of the game folder stays, and it says what to do; without an address nothing is promised', async () => {
  const p = program();
  needs = FILES;
  for (const f of FILES) here.add(f);
  mapFails = 'The map file is damaged.';
  await openDemo(p.app, listed('a.dem'));
  assert.deepEqual([p.app.serverFiles!.missing, p.app.problems.map], [[], 'Map KZ_Custom not shown: its file in the game folder is damaged. Put a good copy of maps/kz_custom.bsp there.']);
  address = '';
  fetched.add('maps/kz_custom.bsp');
  await openDemo(p.app, listed('a.dem'));
  assert.equal(p.app.problems.map, 'Map KZ_Custom not shown: its file was damaged, and the demo names no address to get another one from.');
  mapFails = 'Map file maps/kz_custom.bsp was not found';
  await openDemo(p.app, listed('a.dem'));
  assert.equal(p.app.problems.map, 'Map KZ_Custom not shown: Map file maps/kz_custom.bsp was not found');
});

test('models and sprites that are damaged are found while the demo loads, and only the ones of this demo are listed', async () => {
  const p = program();
  needs = FILES;
  for (const f of [...FILES, 'sprites/other.spr']) { here.add(f); fetched.add(f); }
  noteDamaged('models/a.mdl'); // when the demo before was open; it was fetched anew since
  p.app.viewer.setTimeline = async () => { noteDamaged('models/b.mdl'); noteDamaged('sprites/other.spr'); };
  assert.equal(await openDemo(p.app, listed('a.dem')), 'open');
  assert.deepEqual([p.app.serverFiles!.missing.map((f) => [f.path, f.why]), p.app.problems.map], [[['models/b.mdl', 'The file was damaged']], null]);
  assert.deepEqual([here.has('models/b.mdl'), here.has('sprites/other.spr'), here.has('models/a.mdl')], [false, false, true]);
  // the server sends the same damaged file again: it is missing, and not among the ones that came
  here.clear();
  brings = (files) => ({ fetched: files.map((path) => ({ path, bytes: 5 })) });
  assert.equal(await openDemo(p.app, listed('a.dem')), 'open');
  assert.deepEqual([p.app.serverFiles!.fetched.map((f) => f.path), p.app.serverFiles!.missing.map((f) => f.path)], [['maps/kz_custom.bsp', 'models/a.mdl'], ['models/b.mdl']]);
});
