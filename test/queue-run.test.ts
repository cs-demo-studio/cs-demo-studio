// "Render all" (src/export/queuerun.ts) and the export window (src/highlights/exportdialog.ts), on a small page:
// the real queue, demos opened by the real openDemo, videos made by the real exporter. The parser, the map,
// the sound, the local server and the clock are stand-ins (./export-stand.ts).
//   node test/queue-run.test.ts
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { after, beforeEach, test } from 'node:test';
import type { DemoEntry, GameAudioApi, HudOptions } from '../src/contract/modules.ts';
import type { QueueEntry } from '../src/export/queue.ts';
import type { DemoPart } from '../src/highlights/demoexport.ts';
import { app as standApp, Canvas, card, clock, encoding, job, pause, picturesIn, reset, server, sounding, timeline, view, type Server } from './export-stand.ts';
import { SmallElement, smallPage } from './small-dom.ts';

// the list of modules that Vite makes: here the test's own
const modules: Record<string, unknown> = {};
(globalThis as unknown as Record<string, unknown>).modulesOfTheTest = (paths: string[]) => Object.fromEntries(paths.map((p) => [p, async () => modules[p]]));
registerHooks({
  load(url, context, next) {
    if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true };
    const r = next(url, context);
    return url.endsWith('/src/app/modules.ts') ? { ...r, source: String(r.source).replace('import.meta.glob(', 'globalThis.modulesOfTheTest(') } : r;
  },
});

smallPage();
const page = globalThis.document as unknown as { body: SmallElement; createElement(tag: string): unknown; createTextNode(t: string): unknown };
page.createTextNode = (t) => { const e = new SmallElement('text'); e.textContent = t; return e; };
const { exportRunning, NO_SOUND_NOTE } = await import('../src/clips/exporter.ts');
const { forgetEncoders } = await import('../src/clips/mp4/webcodecs.ts');
page.createElement = (tag) => (tag === 'canvas' && exportRunning() ? new Canvas() : new SmallElement(tag));
const { ExportQueue } = await import('../src/export/queuerun.ts');
const { openDemo } = await import('../src/app/loaddemo.ts');
const { SAMPLE } = await import('../src/app/sample.ts');
const { runDemoExport, runExport, saveDemoParts } = await import('../src/highlights/exportdialog.ts');
const { demoIdOf, ID_BYTES } = await import('../src/core/demoid.ts');
const { StubViewer } = await import('../src/app/stubviewer.ts');
type Queue = InstanceType<typeof ExportQueue>;
type App = ConstructorParameters<typeof ExportQueue>[0];
type ProjectOf = ConstructorParameters<typeof ExportQueue>[1];

const { log, info, warn, error } = console;
clock.install();
after(() => { clock.uninstall(); Object.assign(console, { log, info, warn, error }); });

// ---------------------------------------------------------------- demos, and what opens them

/** The bytes of demo number `n`: a header and then noise. `end`: the game has finished recording it. */
function bytesOf(n: number, length = ID_BYTES + 1000, end = false): Uint8Array {
  const b = new Uint8Array(length);
  let x = n * 7919 + 1;
  for (let i = 0; i < length; i++) { x = (x * 1103515245 + 12345) & 0x7fffffff; b[i] = x >> 16; }
  b.set(new TextEncoder().encode('HLDEMO\0\0'));
  new DataView(b.buffer).setInt32(540, end ? length - 100 : 0, true);
  return b;
}
const A = 'C:\\demos\\a.dem', B = 'C:\\demos\\b.dem', C = 'C:\\demos\\c.dem';
const nameOf = (path: string): string => path.split('\\').at(-1)!;
/** The demo folder: path to bytes. */
const folder = new Map<string, Uint8Array>();
const opening = {
  /** Demos that were read by the parser, in order. */
  log: [] as string[],
  ms: 2_000,
  fails: [] as string[],
  /** The list of the demos cannot be read, or takes long. */
  listFails: false, listMs: 0,
};
modules['/src/demo/client.ts'] = {
  async parseDemoInWorker(_bytes: Uint8Array, o: { fileName: string; signal: AbortSignal }) {
    opening.log.push(o.fileName);
    for (let t = 0; t < opening.ms; t += 100) { await pause(100); o.signal.throwIfAborted(); }
    if (opening.fails.includes(o.fileName)) throw new Error('The demo file is cut off before the game starts.');
    return { ...timeline, info: { ...timeline.info, fileName: o.fileName, mapName: 'de_made' }, players: [], rounds: [], kills: [], resources: { models: [], sounds: [], events: [], decals: [], downloadUrl: '' } };
  },
};
modules['/src/render/map/index.ts'] = { loadMap: async () => ({ dispose() {}, stats: { missingTextures: [] } }) };
modules['/src/audio/gameaudio.ts'] = { GameAudio: function (this: object) { Object.assign(this, (standApp(null) as { audio: object }).audio); } };
/** Demo files that were saved: name to bytes. */
const savedDemos: string[] = [];
globalThis.fetch = (async (input: unknown) => {
  const url = new URL(String(input), 'http://localhost'), path = url.searchParams.get('path') ?? '';
  await pause(1);
  if (url.pathname === '/api/demo') {
    const b = folder.get(path);
    return b ? new Response(b.slice(), { headers: { 'Content-Length': String(b.length) } }) : new Response('{"error":"The demo is not there any more."}', { status: 404 });
  }
  if (url.pathname === '/api/export/save') { savedDemos.push(url.searchParams.get('name')!); return new Response(JSON.stringify({ file: `D:\\Videos\\${url.searchParams.get('name')}.dem` })); }
  if (url.pathname === '/api/demo/sidecar') return new Response(null, { status: 204 });
  if (url.pathname.endsWith('/sample-match.dem.gz')) return new Response(bytesOf(9) as BufferSource as never);
  return new Response('{}');
}) as typeof fetch;

/** The worker that cuts demos. */
class Cutter {
  onmessage: ((ev: unknown) => void) | null = null;
  postMessage(m: { ranges: unknown[] }): void {
    const results = m.ranges.map(() => ({ bytes: new Uint8Array(10), offset: 0, frames: 1, leadIn: 0, stateMessages: 0, problems: 0 }));
    setTimeout(() => this.onmessage?.({ data: { type: 'done', results } }), 50);
  }
  terminate(): void {}
}
(globalThis as unknown as { Worker: unknown }).Worker = Cutter;

// ---------------------------------------------------------------- the program

/** What Windows was told, one after the other. */
const told: ({ what: string; progress: number | null } | null)[] = [];
(globalThis as unknown as { kzds: unknown }).kzds = { setBusy: (b: (typeof told)[number]) => { told.push(b); } };

interface Program { app: App; queue: Queue; api: Server; project: { exporting: boolean; format: string; target: () => ReturnType<typeof job>; parts: DemoPart[] }; huds: HudOptions[] }

async function program(open: string | File | null = A, viewer: unknown = null): Promise<Program> {
  const api = server(), huds: HudOptions[] = [];
  Object.assign(api, {
    async demos(): Promise<DemoEntry[]> {
      await pause(opening.listMs);
      if (opening.listFails) throw new Error('Listing demos failed (HTTP 500)');
      return [...folder].map(([path, b]) => ({ name: nameOf(path), path, size: b.length, mtime: 0, map: 'de_made' }) as unknown as DemoEntry);
    },
    reveal: async () => {},
  });
  const app = {
    ...standApp(api), timeline: null, map: null, audio: null, demoFile: null, demoId: null, demoSidecar: null, serverFiles: null, problems: {},
    fs: { readText: async () => '', readTextIfExists: async () => null, forgetMissing: async () => {} },
    hud: { draw: (...a: unknown[]) => { huds.push(a.at(-1) as HudOptions); } },
    state: { demoPath: null as string | null, screen: 'export', showRadar: true, showScoreboard: true, showWhiteout: true },
    pause() {}, exporting: () => api.activeExports > 0, closeDemo() { app.timeline = null; app.state.demoPath = null; app.demoId = null; },
    set(patch: object) { app.state = { ...app.state, ...patch }; },
    setDemo(tl: unknown, map: unknown, audio: GameAudioApi | null, path: string, id: unknown) { Object.assign(app, { timeline: tl, map, audio: sounding.none ? null : audio, demoId: id }); app.state = { ...app.state, demoPath: path, screen: 'clips' }; },
  } as unknown as App & { timeline: unknown; state: { demoPath: string | null }; demoId: unknown };
  Object.defineProperty(app, 'viewer', { value: viewer ?? standApp(api).viewer });
  const project = {
    exporting: false, ready: true, format: 'mp4', emit() {}, target: () => job(1), parts: [] as DemoPart[],
    targetJob: () => project.target(), targetName: () => 'a clip', targetParts: () => project.parts,
  };
  if (open) await clock.run(openDemo(app, open instanceof File ? { kind: 'file', file: open } : { kind: 'server', entry: { path: open, name: nameOf(open), size: 1 } as DemoEntry }));
  opening.log = [];
  told.length = 0;
  const queue = new ExportQueue(app, project as unknown as ProjectOf);
  await clock.run(queue.loaded);
  return { app, queue, api, project, huds };
}

/** Puts a video of each of these demos in line, as if it had been the open one. */
async function lineUp({ queue, app, project }: Program, ...paths: string[]): Promise<void> {
  const was = { timeline: app.timeline, path: app.state.demoPath, id: app.demoId };
  for (const [i, path] of paths.entries()) {
    Object.assign(app, { timeline: { ...timeline, info: { ...timeline.info, fileName: nameOf(path) } }, demoId: await demoIdOf(folder.get(path)!) });
    app.state.demoPath = path;
    const target = project.target;
    project.target = () => ({ ...target(), name: `video ${i + 1}` });
    assert.ok(queue.addTarget());
    project.target = target;
  }
  Object.assign(app, { timeline: was.timeline, demoId: was.id });
  app.state.demoPath = was.path;
}

const states = (q: Queue): string[] => q.entries.map((e) => e.state);
const texts = (): string[] => page.body.querySelectorAll('.vg-modal-layer').map((l) => l.textContent);
/** Presses a button of the window in front. */
function press(text: string): void {
  const buttons = page.body.querySelectorAll('.vg-modal-layer').flatMap((l) => l.querySelectorAll('button')).filter((b) => b.textContent === text && !b.disabled && !b.hidden);
  assert.ok(buttons.length, `there is no button "${text}": ${texts().join(' | ')}`);
  buttons.at(-1)!.click();
}
/** Resolves when `is` is true. */
async function until(is: () => boolean, what: string, limit = 60_000): Promise<void> {
  for (const end = clock.now + limit; !is();) { if (clock.now > end) assert.fail(`${what} did not come: ${texts().join(' | ')}`); await pause(10); }
}
/** Windows was told that the queue is at work from the first moment to the last, and how far the whole run is.
 *  `again`: a video was begun anew on the way. */
function busyAllTheTime(what = 'queue', again = false): void {
  assert.deepEqual(told[0], { what, progress: 0 });
  assert.equal(told.at(-1), null);
  assert.equal(told.filter((b) => b === null).length, 1, 'only once at the end');
  const steps = told.slice(0, -1).map((b) => b!.progress!);
  assert.ok(told.slice(0, -1).every((b) => b!.what === what));
  if (!again) assert.deepEqual([...steps].sort((a, b) => a - b), steps, 'it never goes back');
}

beforeEach(() => {
  reset();
  forgetEncoders();
  folder.clear();
  for (const [i, path] of [A, B, C].entries()) folder.set(path, bytesOf(i + 1));
  Object.assign(opening, { log: [], ms: 2_000, fails: [], listFails: false, listMs: 0 });
  savedDemos.length = told.length = 0;
  for (const l of page.body.querySelectorAll('.vg-modal-layer')) l.remove();
  console.info = console.warn = console.error = () => {};
});

// ------------------------------------------------------------------ the run

test('three videos of three demos: the open demo first, each demo loaded once, the first one is back at the end', async () => {
  const p = await program();
  await lineUp(p, B, A, C);
  await clock.run(p.queue.renderAll());
  assert.deepEqual(states(p.queue), ['done', 'done', 'done']);
  assert.deepEqual(opening.log, ['b.dem', 'c.dem', 'a.dem']);
  assert.equal(p.app.state.demoPath, A);
  assert.deepEqual([...p.api.files.keys()], ['video 2', 'video 1', 'video 3'].map((n) => `D:\\Videos\\${n}.mp4`));
  busyAllTheTime();
  const thirds = [0, 1 / 3, 2 / 3];
  for (const t of thirds) assert.ok(told.some((b) => b && Math.abs(b.progress! - t) < 1e-9), `${t}`);
  assert.match(texts().at(-1)!, /^Queue finished3 done/);
});

test('the run ends on the Export screen, where it began, with a demo open or without one', async () => {
  for (const before of [A, null]) {
    const p = await program(before);
    p.app.set({ screen: 'export' });
    await lineUp(p, B, C);
    await clock.run(p.queue.renderAll());
    assert.deepEqual([states(p.queue), p.app.state.demoPath, p.app.state.screen], [['done', 'done'], before ?? C, 'export']);
  }
  // also when the demo from before is gone meanwhile, or cannot be opened again
  const p = await program();
  await lineUp(p, B);
  opening.fails = ['a.dem'];
  await clock.run(p.queue.renderAll());
  assert.deepEqual([states(p.queue), p.app.state.screen], [['done'], 'export']);
});

test('Windows knows that the queue is at work while the next demo loads', async () => {
  const p = await program();
  await lineUp(p, B);
  opening.listMs = 3_000;
  const run = p.queue.renderAll();
  await clock.run(pause(100));
  assert.deepEqual(told, [{ what: 'queue', progress: 0 }], 'also while the demos are looked for');
  await clock.run(until(() => opening.log.length === 1, 'the demo'));
  assert.deepEqual(told.at(-1), { what: 'queue', progress: 0 });
  assert.equal(p.api.activeExports, 0);
  await clock.run(run);
  busyAllTheTime();
});

for (const [where, cancel] of [
  ['in the window of the demo', () => press('Cancel')],
  ['in the window of the queue', (q: Queue) => q.cancel()],
] as const) {
  test(`Cancel while a demo loads, ${where}: the run ends, and that video is still waiting`, async () => {
    const p = await program();
    await lineUp(p, A, B, C);
    const run = p.queue.renderAll();
    await clock.run(until(() => opening.log.length === 1, 'the second demo'));
    await clock.run(pause(500));
    cancel(p.queue);
    await clock.run(run);
    assert.deepEqual(states(p.queue), ['done', 'waiting', 'waiting']);
    assert.deepEqual(p.queue.entries.map((e) => e.note), ['', '', '']);
    assert.deepEqual(opening.log, ['b.dem'], 'the next one is not even begun');
    assert.equal(p.app.state.demoPath, A);
    assert.match(texts().at(-1)!, /^Queue stopped1 done, 2 waiting/);
    busyAllTheTime();
    // and it goes on from there
    await clock.run(p.queue.renderAll());
    assert.deepEqual(states(p.queue), ['done', 'done', 'done']);
  });
}

test('a video of the sample match is made too, although no folder has that demo', async () => {
  const p = await program();
  folder.set(SAMPLE.path, bytesOf(9));
  await lineUp(p, SAMPLE.path, B);
  folder.delete(SAMPLE.path);
  await clock.run(p.queue.renderAll());
  assert.deepEqual([states(p.queue), opening.log], [['done', 'done'], [SAMPLE.name, 'b.dem', 'a.dem']]);
});

test('another demo is opened by hand while the queue loads one: the queue makes room for it', async () => {
  const p = await program(), D = 'C:\\demos\\d.dem';
  folder.set(D, bytesOf(4));
  await lineUp(p, B, C);
  const run = p.queue.renderAll();
  // (b.dem is open by then, and the queue would bring a.dem back)
  await clock.run(until(() => opening.log.length === 2, 'the second demo'));
  const byHand = openDemo(p.app, { kind: 'server', entry: { path: D, name: 'd.dem', size: 1 } as DemoEntry });
  await clock.run(run);
  assert.equal(await clock.run(byHand), 'open');
  await clock.run(pause(10_000));
  assert.deepEqual([states(p.queue), p.app.state.demoPath, opening.log], [['done', 'waiting'], D, ['b.dem', 'c.dem', 'd.dem']]);
});

test('Cancel in the middle of a video: that one is cancelled, the others wait', async () => {
  const p = await program();
  await lineUp(p, A, A);
  view.onRender = (n) => { if (n === 20) p.queue.cancel(); };
  await clock.run(p.queue.renderAll());
  assert.deepEqual(states(p.queue), ['cancelled', 'waiting']);
  assert.equal(p.api.files.size, 0);
  busyAllTheTime();
});

test('Cancel right between two videos: the next one has not begun, and is still waiting', async () => {
  const p = await program();
  await lineUp(p, A, A);
  let pressed = false;
  p.queue.on(() => { if (!pressed && states(p.queue)[0] === 'done') { pressed = true; queueMicrotask(() => p.queue.cancel()); } });
  await clock.run(p.queue.renderAll());
  assert.deepEqual(states(p.queue), ['done', 'waiting']);
  assert.equal(p.api.log.filter((x) => x === 'room').length, 1);
});

test('Cancel when a video only waits for its name: it is done, and the run ends', async () => {
  const p = await program();
  await lineUp(p, A, A);
  p.api.naming = async () => { p.queue.cancel(); await pause(100); };
  await clock.run(p.queue.renderAll());
  assert.deepEqual(states(p.queue), ['done', 'waiting']);
});

test('one that fails does not stop the others: a demo that cannot be opened, one that is gone, a list that cannot be read', async () => {
  const p = await program();
  await lineUp(p, B, C, A);
  opening.fails = ['b.dem'];
  folder.delete(C);
  await clock.run(p.queue.renderAll());
  assert.ok(told.some((b) => b?.progress === 2 / 3), 'the ones that failed count as passed');
  assert.deepEqual(p.queue.entries.map((e) => [e.state, e.note]), [
    ['failed', 'b.dem could not be opened.'], ['failed', 'c.dem is not in the demo folders any more.'], ['done', ''],
  ]);
  busyAllTheTime();
  folder.set(C, bytesOf(3));
  p.queue.again(p.queue.entries[1].id);
  opening.listFails = true;
  await clock.run(p.queue.renderAll());
  assert.equal(states(p.queue)[1], 'failed');
});

test('something nobody thought of breaks the run off: Windows may sleep again, and it is said', async () => {
  const p = await program();
  await lineUp(p, B);
  Object.assign(p.app, { pause: () => { if (p.app.state.demoPath === B) throw new Error('no pause'); } });
  await clock.run(p.queue.renderAll());
  assert.deepEqual([told.at(-1), p.queue.running, p.project.exporting], [null, false, false]);
  assert.match(texts().at(-1)!, /^Queue stopped.*no pause/s);
});

// ------------------------------------------------------------------ which demo a video is from

test('another recording has the place of the demo: said, and no video of the wrong match', async () => {
  const p = await program();
  await lineUp(p, B, B, C);
  folder.set(B, bytesOf(77));
  await clock.run(p.queue.renderAll());
  const other = ['failed', `There is another demo at ${B} now than when this was added to the queue.`];
  assert.deepEqual(p.queue.entries.map((e) => [e.state, e.note]), [other, other, ['done', '']]);
  assert.deepEqual(opening.log, ['b.dem', 'c.dem', 'a.dem'], 'one look is enough');
});

test('the open demo is the one that was there before: the file is read once more, and the queue looks again', async () => {
  // queued from the new recording; the window still has the old one open
  const p = await program();
  folder.set(A, bytesOf(50));
  await lineUp(p, A, A);
  await clock.run(p.queue.renderAll());
  assert.deepEqual(states(p.queue), ['done', 'done']);
  assert.deepEqual(opening.log, ['a.dem'], 'read once');
  // queued from the old recording, which is still open: that one is used, whatever is on the disk
  const q = await program();
  await lineUp(q, A);
  folder.set(A, bytesOf(51));
  await clock.run(q.queue.renderAll());
  assert.deepEqual([states(q.queue), opening.log], [['done'], []]);
});

test('the game went on recording the demo: it is still the same one', async () => {
  for (const [then, now] of [
    [bytesOf(5, 300_000), bytesOf(5, 700_000)],
    [bytesOf(5, 300_000), bytesOf(5, 3 * ID_BYTES)],
    [bytesOf(5, 2 * ID_BYTES), bytesOf(5, 3 * ID_BYTES, true)],
  ]) {
    folder.set(B, then);
    const p = await program();
    await lineUp(p, B);
    folder.set(B, now);
    await clock.run(p.queue.renderAll());
    assert.deepEqual([states(p.queue), p.queue.entries[0].note], [['done'], '']);
  }
});

test('a demo dropped in while the game was recording it, and once more when that was over: it is the same one', async () => {
  const file = (bytes: Uint8Array): File => new File([bytes as BufferSource as never], 'demo.dem');
  for (const [then, now] of [[bytesOf(5, 300_000), bytesOf(5, 700_000)], [bytesOf(5, 300_000), bytesOf(5, 3 * ID_BYTES, true)], [bytesOf(5, 2 * ID_BYTES), bytesOf(5, 3 * ID_BYTES, true)]]) {
    const p = await program(file(then));
    assert.ok(p.queue.addTarget());
    assert.deepEqual([p.queue.renderable(), p.queue.blocked(p.queue.entries[0])], [1, '']);
    // another demo of the same name, just as large: not touched, and not failed either
    await clock.run(openDemo(p.app, { kind: 'file', file: file(bytesOf(6, then.length)) }));
    await clock.run(p.queue.renderAll());
    assert.deepEqual([states(p.queue), p.queue.blocked(p.queue.entries[0])], [['waiting'], 'Open demo.dem again to render this: it was dropped in as a file.']);
    // its own one: the list hears of it by itself
    await clock.run(openDemo(p.app, { kind: 'file', file: file(now) }));
    let heard = 0;
    p.queue.on(() => { if (p.queue.renderable()) heard++; });
    p.queue.nowOpen();
    await clock.run(until(() => heard > 0, 'the news'));
    assert.equal(p.queue.blocked(p.queue.entries[0]), '');
    await clock.run(p.queue.renderAll());
    assert.deepEqual([states(p.queue), opening.log], [['done'], ['demo.dem', 'demo.dem']], 'and it is not loaded again');
  }
});

test('"Render all" right after a dropped demo is open waits until it is known which entries are its own', async () => {
  const p = await program(new File([bytesOf(5, 300_000) as BufferSource as never], 'demo.dem'));
  p.queue.addTarget();
  await clock.run(openDemo(p.app, { kind: 'file', file: new File([bytesOf(5, 700_000) as BufferSource as never], 'demo.dem') }));
  await clock.run(p.queue.renderAll());
  assert.deepEqual(states(p.queue), ['done']);
});

test('a video queued with 3.1.0 knows neither its demo nor its boxes, and is made as before', async () => {
  const p = await program();
  await lineUp(p, B);
  const { demoKey, ...old } = p.queue.entries[0];
  const { show, ...oldJob } = old.job!;
  assert.ok(demoKey && show);
  p.queue.entries = [{ ...old, job: oldJob } as unknown as QueueEntry];
  folder.set(B, bytesOf(78));
  p.app.set({ showRadar: false });
  await clock.run(p.queue.renderAll());
  assert.deepEqual(states(p.queue), ['done']);
  assert.ok(p.huds.length > 0 && p.huds.every((h) => h.radar === false), 'the boxes as they are now');
});

test('the boxes of the moment it was queued, whatever they are when it is made', async () => {
  const p = await program();
  p.app.set({ showRadar: true, showScoreboard: false });
  await lineUp(p, A);
  p.app.set({ showRadar: false, showScoreboard: true });
  await clock.run(p.queue.renderAll());
  assert.equal(p.huds.length, 60);
  assert.ok(p.huds.every((h) => h.radar === true && h.recordedScoreboard === false));
});

// ------------------------------------------------------------------ what the entry says afterwards

test('too little room on the disk: the entry says so, nobody is asked, and the next one gets its turn', async () => {
  const p = await program();
  await lineUp(p, A, A);
  p.api.free = 1_000_000;
  p.api.refuse = (what) => { if (what === 'room' && p.queue.entries[1].state === 'rendering') p.api.free = null; return null; };
  await clock.run(p.queue.renderAll());
  assert.deepEqual(p.queue.entries.map((e) => [e.state, e.note]), [['failed', 'This video needs about 2.4 MB and D: has 1.0 MB free.'], ['done', '']]);
  assert.equal(p.api.log.filter((x) => x === 'begin').length, 1);
});

test('a video without sound says so in its entry; so does one the processor had to make', async () => {
  sounding.none = true;
  let p = await program();
  await lineUp(p, A);
  await clock.run(p.queue.renderAll());
  assert.deepEqual([states(p.queue), p.queue.entries[0].note], [['done'], NO_SOUND_NOTE]);
  sounding.none = false;
  p = await program();
  await lineUp(p, A, A);
  encoding.hardware = { dies: 10 };
  await clock.run(p.queue.renderAll());
  assert.match(p.queue.entries[0].note, /^The graphics card stopped encoding, so the processor made this video\./);
  assert.equal(p.queue.entries[1].note, '', 'the next one was planned that way');
  busyAllTheTime('queue', true);
});

test('the graphics card is gone for good: every video says so, and the run ends', async () => {
  const p = await program();
  await lineUp(p, A, A);
  view.onRender = (n) => { if (n === 20) card.take({ all: true }); };
  await clock.run(p.queue.renderAll());
  assert.deepEqual(states(p.queue), ['failed', 'failed']);
  assert.match(p.queue.entries[0].note, /^The graphics card stopped working during the export\./);
  assert.match(p.queue.entries[1].note, /^The graphics card does not answer.*Close the program and open it again/);
  busyAllTheTime();
});

test('there is no 3D view: every video says so, and none is made; demo files are cut all the same', async () => {
  const p = await program(A, new StubViewer(new Canvas() as unknown as HTMLCanvasElement));
  p.project.parts = [part()];
  await lineUp(p, A, B);
  p.project.format = 'dem';
  assert.ok(p.queue.addTarget());
  await clock.run(p.queue.renderAll());
  assert.deepEqual(states(p.queue), ['failed', 'failed', 'done']);
  assert.match(p.queue.entries[0].note, /^The graphics card does not answer, so the video cannot be made\. Close the program and open it again/);
  assert.deepEqual([p.api.log, savedDemos], [[], ['a clip']]);
});

test('a demo that is dropped while demo files are cut has to wait, and the video after them is made', async () => {
  const p = await program();
  p.project.parts = [part()];
  p.project.format = 'dem';
  assert.ok(p.queue.addTarget());
  p.project.format = 'mp4';
  await lineUp(p, A);
  const run = p.queue.renderAll();
  await clock.run(until(() => texts().some((t) => t.includes('Cutting the demo...')), 'the cutting'));
  assert.equal(await clock.run(openDemo(p.app, { kind: 'file', file: new File([bytesOf(4) as BufferSource as never], 'dropped.dem') })), 'failed');
  assert.ok(texts().some((t) => t.includes('Wait for the export to finish.')));
  await clock.run(run);
  assert.deepEqual([states(p.queue), p.app.state.demoPath, opening.log], [['done', 'done'], A, []]);
  assert.equal(exportRunning(), false);
});

// ------------------------------------------------------------------ the export window

test('the export window: Windows is told from the first moment to the last', async () => {
  const p = await program();
  await clock.run(runExport(p.app, job(1), 'Exporting clip'));
  busyAllTheTime('export');
  assert.match(texts().at(-1)!, /^Video exportedtest clipD:\\Videos\\test clip\.mp4Show in folderClose$/);
  assert.equal(picturesIn([...p.api.files.values()][0]).length, 60);
});

test('the export window: too little room is asked about', async () => {
  for (const [answer, end] of [['Cancel', /^Export cancelledtest clipNothing was saved\./], ['Export anyway', /^Video exported/]] as const) {
    const p = await program();
    p.api.free = 1_000_000;
    const run = runExport(p.app, job(1), 'Exporting clip');
    await clock.run(until(() => texts().some((t) => t.startsWith('Little room on the disk')), 'the question'));
    assert.match(texts().at(-1)!, /^Little room on the diskThis video needs about 2\.4 MB and D: has 1\.0 MB free\.Export anywayCancel$/);
    assert.deepEqual(p.api.log, ['room'], 'nothing is made before the answer');
    press(answer);
    await clock.run(run);
    assert.match(texts().at(-1)!, end);
    assert.equal(told.at(-1), null);
    for (const l of page.body.querySelectorAll('.vg-modal-layer')) l.remove();
    told.length = 0;
  }
});

test('the export window: Cancel, a failure, and what is missing from the video', async () => {
  let p = await program();
  view.onRender = (n) => { if (n === 20) press('Cancel'); };
  await clock.run(runExport(p.app, job(1), 'Exporting clip'));
  assert.match(texts().at(-1)!, /^Export cancelled.*Nothing was saved\.Close$/);
  assert.equal(told.at(-1), null);
  view.onRender = null;
  p = await program();
  p.api.room = 5_000;
  await clock.run(runExport(p.app, job(1), 'Exporting clip'));
  assert.match(texts().at(-1)!, /^Export failed.*The disk is full\./);
  assert.equal(told.at(-1), null);
  sounding.none = true;
  p = await program();
  await clock.run(runExport(p.app, job(1), 'Exporting clip'));
  assert.ok(texts().at(-1)!.includes(`test clip.mp4\n${NO_SOUND_NOTE}`));
});

// ------------------------------------------------------------------ demo files

const part = (): DemoPart => ({ clip: { id: 'h', kind: 'multi', badges: ['3K'], slot: 1, playerName: 'rook', round: 1, liveRound: 1, kills: [], autoStart: 1, autoEnd: 5, start: 1, end: 5, coverage: 1 }, items: [{ start: 1, end: 5, effects: [] }] } as unknown as DemoPart);

test('demo files are cut only from the demo that is open', async () => {
  // as it was, and gone on since
  folder.set(A, bytesOf(1, 2 * ID_BYTES));
  let p = await program();
  for (const now of [folder.get(A)!, bytesOf(1, 3 * ID_BYTES, true)]) {
    folder.set(A, now);
    told.length = savedDemos.length = 0;
    await clock.run(runDemoExport(p.app, [part()], 'a clip', 'Exporting demo'));
    assert.match(texts().at(-1)!, /^Demo exported/);
    assert.deepEqual(savedDemos, ['a clip']);
    busyAllTheTime('export');
  }
  // another recording has its place
  folder.set(A, bytesOf(9));
  await clock.run(runDemoExport(p.app, [part()], 'a clip', 'Exporting demo'));
  assert.ok(texts().at(-1)!.includes(`The file at ${A} is another demo now, so the one that is open here cannot be cut any more.`));
  assert.deepEqual(savedDemos, ['a clip']);
  // a file that was dropped into the window and changed since cannot be read again
  const dropped = new File([bytesOf(4) as BufferSource as never], 'dropped.dem');
  p = await program(dropped);
  dropped.arrayBuffer = () => Promise.reject(new DOMException('The requested file could not be read, typically due to permission problems that have occurred after a reference to a file was acquired.', 'NotReadableError'));
  await clock.run(runDemoExport(p.app, [part()], 'a clip', 'Exporting demo'));
  assert.ok(texts().at(-1)!.includes('dropped.dem was changed, moved or deleted since you opened it. Open it again.'));
});

test('a part that comes after the end of the recording has nothing for a demo file, and the export says so', async () => {
  const app = { timeline: { info: { fileName: 'a.dem', startTime: 0, endTime: 18, recordedEnd: 15.1 } } } as unknown as Parameters<typeof saveDemoParts>[0];
  const part = { clip: {}, items: [{ start: 15.5, end: 18, effects: [] }] } as unknown as Parameters<typeof saveDemoParts>[1][number];
  await assert.rejects(saveDemoParts(app, [part], 'a', () => {}, new AbortController().signal), /comes after the end of the recording, so a demo file would have nothing in it/);
});

test('of two demo files one is saved when the other one comes after the recording, and it is said', async () => {
  folder.set(A, bytesOf(1, 2 * ID_BYTES));
  const p = await program();
  Object.assign(p.app.timeline!.info, { endTime: 18, recordedEnd: 15.1 });
  told.length = savedDemos.length = 0;
  const late = { ...part(), items: [{ start: 15.5, end: 18, effects: [] }] };
  await clock.run(runDemoExport(p.app, [part(), late], 'a movie', 'Exporting demos'));
  const said = texts().at(-1)!;
  assert.match(said, /^Demo exported/);
  assert.ok(said.includes('put it in the cstrike folder') && said.includes('A clip that comes after the end of the recording was left out'), said);
  assert.equal(savedDemos.length, 1);
});
