// The installed program's main file itself (electron/main.ts) with stand-ins for Electron and the
// updater (test/fake/): closing, staying awake, updates, windows that must not be missing, the log.
//   node test/electron-program.test.ts
import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { UpdateStatus } from '../src/app/desktop.ts';
import { releasePage } from '../src/core/links.ts';
import { start, until, wait, type Program, type StartOptions } from './fake/program.ts';
import { tidy } from './tidy.ts';

/** One program for one test; it is put away at the end, whatever happens. */
async function program(o: StartOptions, fn: (p: Program) => Promise<void>): Promise<void> {
  const p = await start(o);
  try { await fn(p); } finally { await p.end(); }
}
/** The program after its start-up splash: the window is on the screen. */
async function open(p: Program): Promise<void> {
  await p.play();
  assert.equal(p.main()!.visible, true);
  p.e.events.length = 0;
}
/** The same, with a clock that only moves when the test says so (tick). */
async function timed(o: StartOptions, fn: (p: Program, tick: (ms: number) => void) => Promise<void>): Promise<void> {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  try { await program(o, (p) => fn(p, (ms) => mock.timers.tick(ms))); } finally { mock.timers.reset(); }
}
/** Waits for something the program does with such a clock, which has to go on meanwhile: a log that is
 *  just being written makes it wait for a moment. */
async function ticking<T>(tick: (ms: number) => void, work: Promise<T>): Promise<T> {
  let done = false;
  void work.finally(() => { done = true; });
  await until(() => { tick(50); return done; });
  return work;
}
const seen = (p: Program, text: string) => p.e.events.some((x) => x.startsWith(text));
const status = (p: Program) => p.page.kzds.getUpdateStatus();
const NEW: [string, unknown] = ['update-available', { version: '3.3.0' }];
const NO_SPLASH = { 'splash.json': '{"enabled":false}' };

/** An export as the page makes one: a file in the video folder that grows. */
async function exportFile(p: Program): Promise<{ part: string; append(): Promise<number> }> {
  const post = (url: string, type: string, body: string | Uint8Array<ArrayBuffer>) => p.e.protocol.handler!(
    new Request(`http://kzds.localhost/api/export/file/${url}`, { method: 'POST', headers: { 'Content-Type': type }, body }));
  const { id, file } = await (await post('begin', 'application/json', '{"name":"made up"}')).json() as { id: string; file: string };
  let size = 0;
  const video = {
    part: `${file}.part`,
    append: async () => {
      const r = await post(`append?id=${id}&at=${size}`, 'application/octet-stream', new Uint8Array(1000));
      if (r.ok) size += 1000;
      return r.status;
    },
  };
  assert.equal(await video.append(), 204);
  assert.ok(existsSync(video.part));
  return video;
}

// ------------------------------------------------------------------ start and log

test('the splash plays, then the window comes up, and the log begins with what the PC is', () => program({}, async (p) => {
  assert.equal(p.splash()!.visible, true);
  await until(() => p.told().some((m) => m.kind === 'ready'));
  assert.equal(p.main()!.visible, false);
  assert.deepEqual(p.told().map((m) => m.kind).sort(), ['check', 'ready', 'version']);
  await p.play();
  assert.equal(p.splash(), undefined);
  assert.deepEqual(p.e.events.filter((x) => /shown|maximized/.test(x)), ['splash shown', 'main maximized', 'main shown']);
  p.e.app.emit('gpu-info-update');
  await until(() => p.log().includes('Graphics card'));
  const lines = p.log().split('\n');
  assert.match(lines[0], /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d \[start\] CS Demo Studio 3\.2\.0 \(installed\)$/);
  assert.match(p.log(), /\[start\] Graphics card: Made-up card, driver 1\.2\.3\n/);
}));

test('warnings and errors of the page, crashes and errors nobody caught are in the log', () => program({}, async (p) => {
  await open(p);
  const page = p.main()!.webContents;
  page.emit('console-message', { level: 'info', message: 'not this', sourceId: '', lineNumber: 1 });
  page.emit('console-message', { level: 'error', message: 'ResizeObserver loop completed with undelivered notifications.', sourceId: '', lineNumber: 0 });
  page.emit('console-message', { level: 'error', message: 'Uncaught TypeError: x is undefined', sourceId: 'http://kzds.localhost/assets/index-abc.js?x=1', lineNumber: 12 });
  p.e.app.emit('child-process-gone', {}, { type: 'GPU', reason: 'crashed', exitCode: 34 });
  p.main()!.emit('unresponsive');
  p.uncaught(new Error('made up'));
  p.uncaught(new Error('made up again'));
  await wait(300);
  const log = p.log();
  assert.doesNotMatch(log, /not this|ResizeObserver/);
  assert.match(log, /ERROR: \[page\] Uncaught TypeError: x is undefined \(index-abc\.js:12\)/);
  assert.match(log, /ERROR: \[crash\] GPU ended: crashed \(34\)/);
  assert.match(log, /warning: \[window\] the page does not answer/);
  assert.match(log, /ERROR: \[crash\] nothing caught this error: Error: made up\n\s+at /);
  assert.match(log, /made up again/);
  // said once, in words, and the program is still there
  assert.deepEqual(p.e.boxes.map((b) => [b.message, b.on]), [['Something went wrong in the program.', 'main']]);
  assert.equal(p.e.app.ended, false);
}));

test('an error nobody caught that comes again and again is counted, and the report has room for the rest', () => program({}, async (p) => {
  await open(p);
  console.log('[export] something useful');
  const err = new Error('made up');
  for (let i = 0; i < 300; i++) { p.uncaught(err); if (i % 30 === 0) await wait(5); }
  assert.match(p.log(), /something useful\n.*ERROR: \[crash\] nothing caught this error: Error: made up\n/, 'the first one is written at once');
  const report = await p.page.kzds.getReport();
  assert.match(report, /something useful/);
  assert.match(report, /\[log\] 299 more times: \[crash\] nothing caught this error: Error: made up$/);
  assert.equal(p.log().match(/made up/g)!.length, 2);
  assert.equal(p.e.boxes.length, 1);
}));

test('an error that cannot even be written down does not end the program', () => program({}, async (p) => {
  await open(p);
  const inspected = { [Symbol.for('nodejs.util.inspect.custom')]() { throw new Error('made up'); } };
  p.uncaught(inspected);
  p.uncaught(inspected, 'unhandledRejection');
  assert.equal(p.e.boxes.length, 1);
  await until(() => /nothing handled this rejection: \(something that cannot be shown\)/.test(p.log()));
  assert.match(p.log(), /nothing caught this error: \(something that cannot be shown\)/);
}));

test('the report can be read by a person and sends nothing', () => program({}, async (p) => {
  await open(p);
  const text = await p.page.kzds.getReport(['Open demo: de_inferno, 34:12', 'Counter-Strike 1.6: found']);
  assert.match(text, /^CS Demo Studio 3\.2\.0 \(installed\)\nWindows: /);
  assert.match(text, /\nGraphics card: Made-up card, driver 1\.2\.3\nGraphics features: webgl enabled\nOpen demo: de_inferno, 34:12\nCounter-Strike 1\.6: found\n\nLast \d+ lines of the log:\n/);
  assert.match(text, /\[start\] CS Demo Studio 3\.2\.0/);
  p.page.kzds.openLogFolder();
  await until(() => seen(p, 'folder: '));
  assert.deepEqual(p.e.events.filter((x) => /GET|browser|folder/.test(x)), [`folder: ${path.join(p.userData, 'logs')}`]);
}));

test('a graphics driver that hangs does not keep the report away', () => timed({}, async (p, tick) => {
  await until(() => p.told().some((m) => m.kind === 'ready'));
  p.e.app.getGPUInfo = () => new Promise(() => {});
  let text = '';
  const report = p.page.kzds.getReport(['Open demo: none']);
  void report.then((t) => { text = t; });
  await wait(20);
  assert.equal(text, '');
  await ticking(tick, report);
  assert.match(text, /\nGraphics card: not known\n(.*\n)?Open demo: none\n/);
}));

// ------------------------------------------------------------------ closing

test('closing waits for the page to save, then ends', () => program({}, async (p) => {
  await open(p);
  let saved = false;
  p.page.kzds.onBeforeClose(async () => { await wait(100); saved = true; });
  assert.equal(p.main()!.close(), false, 'the first close is held');
  assert.equal(p.main()!.close(), false, 'and a second one while it waits');
  await wait(50);
  assert.equal(p.e.app.ended, false);
  await until(() => p.e.app.ended);
  assert.equal(saved, true);
  assert.deepEqual(p.e.boxes, []);
}));

test('a page that has nothing to save, and a page that crashed, are not waited for', async () => {
  await program({}, async (p) => {
    await open(p);
    const t = performance.now();
    p.main()!.close();
    await until(() => p.e.app.ended);
    assert.ok(performance.now() - t < 2500);
  });
  await program({}, async (p) => {
    await open(p);
    p.page.kzds.onBeforeClose(() => new Promise(() => {}));
    p.main()!.close();
    await wait(50);
    const t = performance.now();
    p.main()!.webContents.emit('did-fail-load', {}, -2, 'ERR_FAILED', 'http://kzds.localhost/', true);
    p.main()!.webContents.crash();
    await until(() => p.e.app.ended);
    assert.ok(performance.now() - t < 2500);
    assert.deepEqual(p.e.boxes, [], 'nothing is asked about a window that is closing');
  });
});

for (const [question, stay, begin] of [
  ['a video is still being made', 'Keep exporting', (p: Program) => p.page.kzds.setBusy({ what: 'export', progress: 0.5 })],
  ['the edits could not be saved', 'Keep the program open', (p: Program) => p.page.kzds.onBeforeClose(() => Promise.reject(new Error('made up')))],
] as const) {
  test(`a page that crashes while the person is asked because ${question}: when the program stays open, it can be reloaded`, () => program({}, async (p) => {
    await open(p);
    begin(p);
    let answer: (s: string) => void = () => {};
    p.e.answers.push(new Promise<string>((r) => { answer = r; }), 'Reload');
    p.main()!.close();
    await until(() => p.e.boxes.length === 1);
    p.main()!.webContents.crash();
    p.uncaught(new Error('made up')); // and what else has something to say
    await wait(30);
    assert.equal(p.e.boxes.length, 1, 'one question at a time');
    p.e.answers.push('OK');
    answer(stay);
    await until(() => seen(p, 'reload'));
    assert.deepEqual(p.e.boxes.slice(1).map((b) => b.message), ['The program window stopped working.', 'Something went wrong in the program.']);
    assert.equal(p.e.app.ended, false);
  }));
}

test('a page that hangs: after three seconds the person is asked, and can wait or close', () => program({}, async (p) => {
  await open(p);
  let hangs = true;
  p.page.kzds.onBeforeClose(() => (hangs ? new Promise(() => {}) : Promise.resolve()));
  p.main()!.stuck = true; // such a page does not let its window close either
  p.e.answers.push('Wait');
  const t = performance.now();
  p.main()!.close();
  await until(() => p.e.boxes.length === 1);
  const took = performance.now() - t;
  assert.ok(took > 2500 && took < 12_000, `${took} ms`);
  assert.deepEqual([p.e.boxes[0].message, p.e.boxes[0].buttons], ['The program does not answer right now.', ['Wait', 'Close anyway']]);
  await wait(50);
  assert.deepEqual([p.e.app.ended, p.main()!.visible], [false, true]);
  // once more, and it still hangs
  p.e.answers.push('Close anyway');
  p.main()!.close();
  await until(() => p.e.app.ended);
  assert.equal(p.e.boxes.length, 2);
}));

test('a page that hung and has come to itself closes without a question', () => program({ answers: ['Wait'] }, async (p) => {
  await open(p);
  let hangs = true, saved = 0;
  p.page.kzds.onBeforeClose(() => (hangs ? new Promise(() => {}) : Promise.resolve().then(() => { saved++; })));
  p.main()!.close();
  await until(() => p.e.boxes.length === 1);
  hangs = false;
  await until(() => !p.e.app.quitting);
  p.main()!.close();
  await until(() => p.e.app.ended);
  assert.deepEqual([p.e.boxes.length, saved], [1, 1]);
}));

test('edits that could not be saved are asked about, every time', () => program({}, async (p) => {
  await open(p);
  let tries = 0;
  p.page.kzds.onBeforeClose(() => { tries++; return Promise.reject(new Error('The disk is full. There is no room left for your edits.')); });
  p.e.answers.push('Keep the program open');
  p.main()!.close();
  await until(() => p.e.boxes.length === 1);
  await wait(50);
  assert.deepEqual(p.e.boxes[0], {
    message: 'Your last changes could not be saved.',
    detail: 'The disk is full. There is no room left for your edits.\n\nIf you close the program now, they are lost.',
    buttons: ['Keep the program open', 'Close anyway'], on: 'main',
  });
  assert.equal(p.e.app.ended, false);
  assert.equal(p.main()!.visible, true);
  p.e.answers.push('Close anyway');
  p.main()!.close();
  await until(() => p.e.app.ended);
  assert.equal(tries, 2);
  await until(() => /warning: \[close\] not everything was saved: The disk is full/.test(p.log()));
}));

test('that nothing was saved is said also when nobody can say why', async () => {
  for (const reason of [undefined, null, '', Object.create(null), { toString() { throw new Error('made up'); } }]) await program({ files: NO_SPLASH }, async (p) => {
    await until(() => p.main()!.visible);
    p.page.kzds.onBeforeClose(() => Promise.reject(reason));
    p.main()!.close();
    await until(() => p.e.boxes.length === 1, 2500); // and not only after the wait for a page that hangs
    assert.equal(p.e.boxes[0].detail, 'If you close the program now, they are lost.');
  });
});

test('a second thing to save is waited for too, and one that fails is not hidden by one that worked', () => program({}, async (p) => {
  await open(p);
  let done = false;
  p.page.kzds.onBeforeClose(async () => { await wait(60); done = true; });
  p.page.kzds.onBeforeClose(() => { throw new Error('thrown at once'); });
  p.main()!.close();
  await until(() => p.e.boxes.length === 1);
  assert.equal(done, true);
  assert.match(p.e.boxes[0].detail, /^thrown at once\n/);
}));

test('window.close() in the page is the X of the window, not a way around it', () => program({}, async (p) => {
  await open(p);
  let saved = false;
  p.page.kzds.onBeforeClose(async () => { saved = true; });
  p.page.close();
  await until(() => p.e.app.ended);
  assert.equal(saved, true);
}));

test('Windows shutting down: the page saves at once and nothing is held', () => program({}, async (p) => {
  await open(p);
  let saves = 0;
  p.page.kzds.onBeforeClose(async () => { saves++; });
  p.page.kzds.setBusy({ what: 'export', progress: 0.5 });
  p.main()!.emit('query-session-end', { preventDefault: () => assert.fail('held up'), reasons: ['shutdown'] });
  await until(() => saves === 1);
  assert.deepEqual(p.e.boxes, []);
  // it was called off: closing is as before
  p.e.answers.push('Keep exporting');
  p.main()!.close();
  await until(() => p.e.boxes.length === 1);
  p.main()!.emit('session-end', { reasons: ['shutdown'] });
  assert.match(p.log(), /Windows is shutting down or logging off/);
  assert.equal(p.main()!.close(), true);
}));

for (const how of ['its window is closed', 'its page crashed', 'its window is closed, and it is a game folder']) {
  test(`settings or edits that are being written are written to their end when the program ends because ${how}`, () => program({ answers: ['Quit'] }, async (p) => {
    await open(p);
    // the second half of the request is still on its way at the end
    const outputDir = path.join(p.data, 'videos'), gameDir = path.join(p.data, 'moved', 'Half-Life'), game = how.endsWith('game folder');
    mkdirSync(path.join(gameDir, 'cstrike', 'maps'), { recursive: true });
    const [a, b] = (game ? ['{"dir":', `${JSON.stringify(gameDir)}}`] : [`{"outputDir":${JSON.stringify(outputDir)},`, '"fetchServerFiles":false}']).map((t) => new TextEncoder().encode(t));
    const body = new ReadableStream({ async start(c) { c.enqueue(a); await wait(400); c.enqueue(b); c.close(); } });
    const answer = p.e.protocol.handler!(new Request(`http://kzds.localhost/api/${game ? 'game' : 'config'}`, { method: game ? 'POST' : 'PUT', headers: { 'Content-Type': 'application/json' }, body, duplex: 'half' } as RequestInit));
    await wait(100);
    if (how === 'its page crashed') p.main()!.webContents.crash(); else p.main()!.close();
    await wait(100);
    assert.equal(p.e.app.ended, false);
    await until(() => p.e.app.ended);
    const { fetchServerFiles, gameDir: saved } = JSON.parse(readFileSync(path.join(p.userData, 'settings.json'), 'utf8'));
    assert.deepEqual([(await answer).status, game ? saved : fetchServerFiles], [200, game ? gameDir : false]);
  }));
}

test('quitting in the middle of an export: the window goes first, so its page never sees the export fail', () => program({ answers: ['Quit'] }, async (p) => {
  await open(p);
  p.page.kzds.setBusy({ what: 'queue', progress: 0.5 });
  const video = await exportFile(p);
  let there: boolean | null = null;
  p.main()!.on('closed', () => { there = existsSync(video.part); });
  p.main()!.close();
  await until(() => p.e.app.ended);
  assert.equal(p.e.boxes[0].detail, 'Quit now? The unfinished file is deleted. All exports that are not done stay in the queue.');
  assert.equal(there, true, 'it was stopped while the page was still there');
  assert.equal(existsSync(video.part), false);
}));

test('a minimised window that is closed from the taskbar comes back for the question', () => program({}, async (p) => {
  await open(p);
  p.page.kzds.setBusy({ what: 'export', progress: 0.5 });
  const main = p.main()!;
  main.minimized = true;
  p.e.answers.push('Keep exporting');
  main.close();
  await until(() => p.e.boxes.length === 1);
  await wait(50);
  assert.deepEqual([p.e.boxes[0].message, p.e.boxes[0].on, main.minimized, p.e.app.ended], ['An export is still running.', 'main', false, false]);
  // and it is asked again the next time
  p.e.answers.push('Quit');
  main.close();
  await until(() => p.e.app.ended);
  assert.equal(p.e.boxes.length, 2);
}));

test('a page that crashed: the video it was making is given up at once, and the question can be seen', () => program({}, async (p) => {
  await open(p);
  const video = await exportFile(p);
  p.main()!.minimized = true;
  p.main()!.webContents.crash();
  await until(() => !existsSync(video.part));
  assert.deepEqual(p.e.boxes.map((b) => [b.message, b.on]), [['The program window stopped working.', null]], 'by itself, not on a window that is minimized');
  assert.equal(p.e.app.ended, false);
}));

// ------------------------------------------------------------------ busy

test('while a video is made Windows stays awake, the taskbar shows it and closing asks', () => program({}, async (p) => {
  await open(p);
  let saved = false;
  p.page.kzds.onBeforeClose(async () => { saved = true; });
  p.page.kzds.setBusy({ what: 'export', progress: null }); // the sound is mixed, no file is open yet
  assert.equal(p.e.awake.size, 1);
  assert.ok(seen(p, 'awake (prevent-app-suspension)'));
  assert.equal(p.main()!.bar, 2);
  p.page.kzds.setBusy({ what: 'export', progress: 0.25 });
  assert.equal(p.main()!.bar, 0.25);
  p.e.answers.push('Keep exporting');
  p.main()!.close();
  await until(() => p.e.boxes.length === 1);
  await wait(30);
  assert.equal(p.e.boxes[0].message, 'An export is still running.');
  assert.equal(saved, false);
  assert.equal(p.e.awake.size, 1);
  // the queue between two entries
  p.page.kzds.setBusy({ what: 'queue', progress: 0.5 });
  p.e.answers.push('Quit');
  p.main()!.close();
  await until(() => p.e.app.ended);
  assert.equal(p.e.boxes[1].message, 'The queue is still being rendered.');
  assert.equal(saved, true);
}));

test('the end of the work lets Windows sleep, and the taskbar button flashes until the window is in front', () => program({}, async (p) => {
  await open(p);
  const w = p.main()!;
  p.page.kzds.setBusy({ what: 'queue', progress: 1 });
  p.page.kzds.setBusy(null);
  assert.equal(p.e.awake.size, 0);
  assert.equal(w.bar, -1);
  assert.equal(w.flashing, true);
  w.focus();
  assert.equal(w.flashing, false);
  p.page.kzds.setBusy({ what: 'export', progress: 1 });
  p.page.kzds.setBusy(null);
  assert.equal(w.flashing, false, 'the person is looking at it');
  w.close();
  await until(() => p.e.app.ended);
}));

test('a page that crashed or was loaded anew is not busy any more', () => program({}, async (p) => {
  await open(p);
  p.page.kzds.setBusy({ what: 'export', progress: 0.5 });
  p.e.answers.push('Reload');
  p.main()!.webContents.crash('oom');
  assert.equal(p.e.awake.size, 0);
  assert.equal(p.main()!.flashing, false);
  await until(() => seen(p, 'reload'));
  assert.match(p.e.boxes[0].detail, /^It ran out of memory\./);
  p.page.kzds.setBusy({ what: 'export', progress: 0.5 });
  assert.equal(p.e.awake.size, 1);
  p.main()!.webContents.emit('did-navigate', {});
  assert.equal(p.e.awake.size, 0);
}));

test('a page that was loaded anew does not rest in the background either', () => program({}, async (p) => {
  await open(p);
  const page = p.main()!.webContents;
  page.throttled = null;
  page.emit('did-navigate', {});
  assert.equal(page.throttled, false);
}));

// ------------------------------------------------------------------ windows

test('a page that is never ready: after 15 seconds the window is shown without it', () => timed({ setup: { page: 'never' } }, async (p, tick) => {
  tick(14_900);
  assert.ok(!p.told().some((m) => m.kind === 'ready'));
  tick(200);
  assert.ok(p.told().some((m) => m.kind === 'ready'));
  await p.play();
  assert.equal(p.main()!.visible, true);
  p.main()!.close(); // and it can be closed
  await until(() => p.e.app.ended);
}));

test('a splash that does not end by itself is taken away', () => timed({ setup: { page: 'never' } }, async (p, tick) => {
  tick(15_100);
  tick(8_100);
  assert.equal(p.splash(), undefined);
  assert.equal(p.main()!.visible, true);
}));

test('a splash that never comes up does not keep the program away, new version or not', async () => {
  // its question stands on it, but nobody can see it
  await timed({ setup: { splash: 'unseen' }, finds: NEW }, async (p, tick) => {
    await until(() => { p.tape.wait(500); return p.tape.picks().includes('UPDATE NOW'); });
    tick(8_100);
    assert.deepEqual([p.main()!.visible, p.splash()], [true, undefined]);
  });
  for (const finds of [NEW, undefined]) await timed({ setup: { splash: 'never' }, finds }, async (p, tick) => {
    await until(async () => (await status(p)).state !== 'checking');
    tick(7_900);
    assert.equal(p.main()!.visible, false, 'it may still come');
    tick(200);
    assert.deepEqual([p.main()!.visible, p.splash()], [true, undefined]);
    assert.equal((await status(p)).state, finds ? 'available' : 'none', 'Settings has the new version');
  });
  // the page of the window is not ready either: there is no end of the splash to wait for
  await timed({ setup: { splash: 'never', page: 'never' }, finds: NEW }, async (p, tick) => {
    tick(14_900);
    assert.equal(p.main()!.visible, false);
    tick(200);
    assert.equal(p.main()!.visible, true);
  });
});

test('a splash that comes up but never shows its question is taken away', async () => {
  await timed({ setup: { splash: 'frozen' }, finds: NEW }, async (p, tick) => {
    await until(async () => (await status(p)).state === 'available');
    tick(8_100);
    assert.deepEqual([p.main()!.visible, p.splash()], [true, undefined]);
  });
  // it stops during the download, which then fails
  await timed({ finds: NEW }, async (p, tick) => {
    await p.pick('UPDATE NOW');
    tick(60_000);
    p.splash()!.webContents.removeAllListeners('fake:message');
    p.updater.emit('error', new Error('net::ERR_CONNECTION_RESET'));
    tick(7_900);
    assert.equal(p.splash()?.visible, true);
    tick(200);
    assert.deepEqual([p.main()!.visible, p.splash()], [true, undefined]);
  });
});

test('a question on the splash and a download have all the time they need', async () => {
  for (const answer of ['at once', 'after an hour']) await timed({ finds: NEW }, async (p, tick) => {
    const hour = () => { tick(60 * 60_000); assert.deepEqual([p.splash()?.visible, p.main()!.visible], [true, false]); };
    await until(() => { p.tape.wait(500); return p.tape.picks().includes('UPDATE NOW'); });
    if (answer !== 'at once') hour();
    await p.pick('UPDATE NOW');
    hour();
    p.updater.emit('error', new Error('net::ERR_CONNECTION_RESET'));
    await until(() => p.tape.picks().includes('RETRY'));
    hour();
    await p.pick('LATER');
    await p.play();
    assert.equal(p.main()!.visible, true);
  });
});

test('UPDATE NOW while the program is just looking again: it says that it did not work, and can be left', () => timed({ finds: NEW }, async (p, tick) => {
  await until(() => { p.tape.wait(500); return p.tape.picks().includes('UPDATE NOW'); });
  p.updater.finds = null; // the answer takes its time
  tick(4 * 60 * 60_000);
  assert.equal((await status(p)).state, 'checking');
  await p.pick('UPDATE NOW');
  await until(() => p.tape.question().length);
  assert.deepEqual([p.tape.question(), p.tape.picks()], [['TRACKING ERROR', 'THE UPDATE DID NOT DOWNLOAD.'], ['RETRY', 'LATER']]);
}));

test('LATER gives the splash its full time to play its end', () => timed({ finds: NEW }, async (p, tick) => {
  await until(() => { p.tape.wait(500); return p.tape.picks().includes('LATER'); });
  tick(7_900); // since the program could have gone on
  p.tape.click('LATER');
  tick(7_900);
  assert.equal(p.splash()?.visible, true);
  tick(200);
  assert.equal(p.splash(), undefined);
}));

test('a second start waits for a splash that is coming up, and not for one that never does', async () => {
  // a double click on the icon: nothing half finished is put on the screen
  await program({ setup: { splash: 'never', page: 'never' } }, async (p) => {
    p.e.app.emit('second-instance', {}, []);
    assert.deepEqual([p.main()!.visible, !!p.splash()], [false, true]);
  });
  await program({ setup: { splash: 'never' }, finds: NEW }, async (p) => {
    p.e.app.emit('second-instance', {}, []);
    assert.deepEqual([p.main()!.visible, p.main()!.focused, p.splash()], [true, true, undefined]);
  });
});

test('the splash closed before the page is ready: the window comes up, a second start finds it', () => program({ setup: { page: 'never' } }, async (p) => {
  p.splash()!.close();
  await until(() => p.main()!.visible, 2000); // at once, not after the wait for the page
  assert.equal(p.e.windows.length, 1);
  p.e.app.emit('second-instance', {}, []);
  assert.equal(p.main()!.focused, true);
}));

test('a second start shows a window that is hidden', () => program({ setup: { page: 'never' }, files: NO_SPLASH }, async (p) => {
  assert.equal(p.splash(), undefined);
  assert.equal(p.main()!.visible, false);
  p.e.app.emit('second-instance', {}, []);
  assert.equal(p.main()!.visible, true);
}));

test('a page that cannot be loaded is said, and can be tried again', () => program({ setup: { page: 'fails' }, answers: ['Try again', 'Quit'] }, async (p) => {
  await until(() => p.e.app.ended);
  assert.deepEqual(p.e.events.filter((x) => /main shown|box|ended/.test(x)), [
    'main shown', 'box: The program could not load its window.', 'box: The program could not load its window.', 'ended']);
  assert.equal(p.splash(), undefined);
  assert.equal(p.e.boxes[0].on, 'main');
  assert.match(p.e.boxes[0].detail, /security program/);
  assert.doesNotMatch(p.e.boxes[0].detail, /ERR_|-2/);
  await until(() => /could not be loaded: ERR_FAILED \(-2\)/.test(p.log()));
}));

test('without its local server the program says so and ends, and no splash is left', () => program({ noPort: true }, async (p) => {
  await until(() => p.e.app.ended);
  assert.deepEqual(p.e.events.filter((x) => /error box|ended/.test(x)), ['error box: The program could not start its local server:\nlisten EACCES: permission denied 127.0.0.1', 'ended']);
  assert.equal(p.e.windows.length, 0);
}));

test('starting again while the last window is still being put away opens the program again', () => program({}, async (p) => {
  await open(p);
  p.main()!.close();
  p.e.app.emit('second-instance', {}, []);
  assert.equal(p.e.app.relaunched, 0, 'the window is still there');
  await until(() => p.e.app.ended || !p.main()?.visible);
  p.e.app.emit('second-instance', {}, []);
  p.e.app.emit('second-instance', {}, []);
  assert.equal(p.e.app.relaunched, 1);
  await until(() => p.e.app.ended);
}));

// ------------------------------------------------------------------ a demo from Explorer

const DEMO = path.join(os.tmpdir(), 'a match.dem'), NEXT = path.join(os.tmpdir(), 'next.dem');
/** A second start of the program, as Windows makes it for a double-click on a demo, or on the icon. */
const secondStart = (p: Program, file: string | null = null) => p.e.app.emit('second-instance', {}, [], os.tmpdir(), { file });

test('started with a demo: the page gets it once it asks, and not again after it has taken it', () => program({ words: ['--updated', DEMO] }, async (p) => {
  const later: string[] = [];
  assert.equal(await p.page.kzds.onFile!((f) => later.push(f)), DEMO);
  // (the page was loaded again with another game folder: nobody has opened it yet)
  assert.equal(await p.page.kzds.onFile!(() => {}), DEMO);
  let shown = false;
  void p.page.kzds.whenShown!().then(() => { shown = true; });
  await wait(30);
  assert.equal(shown, false, 'the splash still plays');
  await p.play();
  await until(() => shown);
  p.page.kzds.fileTaken!(DEMO);
  assert.equal(await p.page.kzds.onFile!(() => {}), null);
  await p.page.kzds.whenShown!();
  assert.deepEqual(later, []);
}));

test('a double-click while the program runs: the window comes to the front and the page gets the demo', () => program({}, async (p) => {
  await open(p);
  const got: string[] = [];
  assert.equal(await p.page.kzds.onFile!((f) => got.push(f)), null);
  p.main()!.minimized = true;
  p.main()!.focused = false;
  secondStart(p, DEMO);
  await until(() => got.length);
  assert.deepEqual([got, p.main()!.focused, p.main()!.isMinimized()], [[DEMO], true, false]);
  // the icon alone, or a program from before 3.8, opens nothing
  secondStart(p);
  p.e.app.emit('second-instance', {}, [DEMO]);
  await wait(20);
  assert.equal(got.length, 1);
  // the page is loaded again before it has opened it
  secondStart(p, NEXT);
  await until(() => got.length === 2);
  p.page.kzds.fileTaken!(DEMO);
  assert.equal(await p.page.kzds.onFile!(() => {}), NEXT);
}));

test('several demos at once, before the page asks: it gets the last one', () => program({ setup: { page: 'never' }, words: [DEMO] }, async (p) => {
  secondStart(p, path.join(os.tmpdir(), 'second.dem'));
  secondStart(p, NEXT);
  assert.equal(await p.e.ipcMain.handlers['kzds:file']({ sender: p.main()!.webContents }), NEXT);
  assert.equal(await p.e.ipcMain.handlers['kzds:file']({ sender: {} }), null, 'only the page of the program is told');
}));

test('a second start hands its demo over and ends', () => program({ setup: { first: false }, words: [DEMO] }, async (p) => {
  await until(() => p.e.app.ended);
  assert.deepEqual([p.e.app.handsOver, p.e.windows.length], [{ file: DEMO }, 0]);
}));

test('a demo that is double-clicked while the program ends is opened by the next start, and the one of this start is not', () => program({ words: ['--flag', DEMO] }, async (p) => {
  await open(p);
  p.main()!.close();
  await until(() => p.e.app.ended || !p.main()?.visible);
  secondStart(p, NEXT);
  assert.deepEqual([p.e.app.relaunched, p.e.app.again], [1, ['--flag', NEXT]]);
  await until(() => p.e.app.ended);
}));

test('the icon while the program ends, and then a demo: the demo is opened as well', () => program({}, async (p) => {
  await open(p);
  p.main()!.close();
  await until(() => p.e.app.ended || !p.main()?.visible);
  secondStart(p);
  secondStart(p, NEXT);
  assert.deepEqual([p.e.app.relaunched, p.e.app.again], [2, [NEXT]]);
  await until(() => p.e.app.ended);
}));

test('started in the folder of the demo, the program goes to its own: nothing that lies there is started, and it can be renamed', async () => {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'kzds-folder-test-')), real = (f: string) => realpathSync.native(f).toLowerCase();
  writeFileSync(path.join(folder, 'a match.dem'), 'HLDEMO');
  process.chdir(folder);
  // (Windows gives the whole path; a short one is from the folder of the start)
  await program({ words: ['--flag', 'a match.dem'] }, async (p) => {
    assert.equal(real(process.cwd()), real(path.join(p.data, 'install')));
    assert.equal(real((await p.page.kzds.onFile!(() => {}))!), real(path.join(folder, 'a match.dem')));
    renameSync(folder, `${folder} 2`);
    await open(p);
    p.main()!.close();
    await until(() => p.e.app.ended || !p.main()?.visible);
    secondStart(p);
    assert.deepEqual(p.e.app.again, ['--flag'], 'the demo of this start is not opened again');
    await until(() => p.e.app.ended);
  });
  await tidy(`${folder} 2`);
});

test('UPDATE NOW on the splash: the new version opens the demo that was waiting, or the one that was opened while the installer was at work', async () => {
  for (const second of [null, NEXT]) {
    let left = '';
    await program({ finds: NEW, words: [DEMO] }, async (p) => {
      assert.equal(await p.page.kzds.onFile!(() => {}), DEMO);
      p.page.kzds.fileTaken!(DEMO); // (the page begins to open it behind the splash)
      await p.pick('UPDATE NOW');
      p.updater.emit('update-downloaded', { version: '3.3.0' });
      await until(() => seen(p, 'installer starts'));
      if (second) secondStart(p, second);
      left = readFileSync(path.join(p.userData, 'installing.json'), 'utf8');
      await until(() => p.e.app.ended);
    });
    await program({ files: { 'installing.json': left }, words: ['--updated'], setup: { version: '3.3.0' } }, async (p) => {
      assert.equal(await p.page.kzds.onFile!(() => {}), second ?? DEMO);
      assert.equal(existsSync(path.join(p.userData, 'installing.json')), false);
    });
  }
  // the old version again, because the installer was stopped: it opens the demo once. One of an hour ago is not waited for
  await program({ files: note({ file: DEMO }) }, async (p) => {
    assert.equal(await p.page.kzds.onFile!(() => {}), DEMO);
    assert.equal(JSON.parse(readFileSync(path.join(p.userData, 'installing.json'), 'utf8')).file, undefined);
  });
  await program({ files: note({ file: DEMO, at: Date.now() - 3_600_000 }) }, async (p) => { assert.equal(await p.page.kzds.onFile!(() => {}), null); });
});

test('Restart and update from Settings: a demo that was seen already is not opened again', () => program({ finds: NEW, files: NO_SPLASH, words: [DEMO] }, async (p) => {
  await until(() => p.main()!.visible);
  await p.page.kzds.checkForUpdates();
  await until(async () => (await status(p)).state === 'available');
  p.page.kzds.downloadUpdate();
  p.updater.emit('update-downloaded', { version: '3.3.0' });
  p.page.kzds.installUpdate();
  await until(() => seen(p, 'installer starts'));
  assert.equal(JSON.parse(readFileSync(path.join(p.userData, 'installing.json'), 'utf8')).file, undefined);
  await until(() => p.e.app.ended);
}));

// ------------------------------------------------------------------ updates

test('a new version is asked about on the splash; LATER downloads nothing and Settings has it', () => program({ finds: NEW }, async (p) => {
  await until(() => p.told().some((m) => m.kind === 'check'));
  assert.deepEqual(p.told().find((m) => m.kind === 'check'), { kind: 'check', result: 'found', version: '3.3.0' });
  await p.pick('LATER');
  await p.play();
  assert.equal(p.main()!.visible, true);
  assert.ok(!seen(p, 'download'));
  assert.deepEqual(await status(p), { state: 'available', current: '3.2.0', version: '3.3.0' });
}));

test('OPEN THE PROGRAM, FINISH LATER: the download goes on, nothing installs by itself', () => program({ finds: NEW }, async (p) => {
  await p.pick('UPDATE NOW');
  assert.ok(seen(p, 'download'));
  p.updater.emit('download-progress', { percent: 12 });
  await until(() => p.tape.line() === 'REWINDING NEW TAPE v3.3.0... 12%');
  await p.pick('OPEN THE PROGRAM, FINISH LATER');
  await p.play();
  assert.equal(p.main()!.visible, true);
  assert.deepEqual(await status(p), { state: 'downloading', current: '3.2.0', version: '3.3.0', percent: 12 });
  const states: UpdateStatus[] = [];
  p.page.kzds.onUpdate((s) => states.push(s));
  p.updater.emit('update-downloaded', { version: '3.3.0' });
  await until(() => states.length);
  assert.equal(states[0].state, 'ready');
  await wait(900);
  assert.ok(!seen(p, 'installer'));
  assert.equal(p.e.app.ended, false);
}));

test('a download that ends while the splash still plays its last lines, or in the moment it was left, does not install either', async () => {
  for (const when of ['after', 'before']) await program({ finds: NEW }, async (p) => {
    await p.pick('UPDATE NOW');
    p.tape.wait(1000);
    if (when === 'before') p.updater.emit('update-downloaded', { version: '3.3.0' }); // the page has not heard of it yet
    p.tape.click('OPEN THE PROGRAM, FINISH LATER');
    if (when === 'after') p.updater.emit('update-downloaded', { version: '3.3.0' });
    await wait(900);
    assert.ok(!seen(p, 'installer'));
    assert.notEqual(p.tape.line(), 'EJECTING... 100%');
    await p.play();
    assert.equal(p.main()!.visible, true);
    assert.equal((await status(p)).state, 'ready');
  });
});

test('closing the splash during the download means the same', () => program({ finds: NEW }, async (p) => {
  await p.pick('UPDATE NOW');
  p.updater.emit('download-progress', { percent: 50 });
  assert.equal(p.splash()!.close(), true, 'it can be closed');
  await until(() => p.main()!.visible);
  p.updater.emit('update-downloaded', { version: '3.3.0' });
  await wait(900);
  assert.ok(!seen(p, 'installer'));
  assert.equal((await status(p)).state, 'ready');
}));

test('a download that fails on the splash: try again, and then it is installed', () => program({ finds: NEW }, async (p) => {
  await p.pick('UPDATE NOW');
  p.updater.emit('error', new Error('net::ERR_CONNECTION_RESET'));
  await until(() => p.tape.question().length);
  assert.deepEqual(p.tape.question(), ['TRACKING ERROR', 'THE LAST DOWNLOAD FAILED: THE CONNECTION TO GITHUB BROKE OFF.']);
  await p.pick('RETRY');
  assert.equal(p.e.events.filter((x) => x === 'download').length, 2);
  p.updater.emit('update-downloaded', { version: '3.3.0' });
  await until(() => p.tape.line() === 'EJECTING... 100%');
  await until(() => p.e.app.ended);
  assert.ok(seen(p, 'installer starts'));
  assert.ok(!seen(p, 'main shown'), 'the window does not flash up on the way out');
  assert.deepEqual(p.e.boxes, []);
}));

test('while the program ends for an update, nothing says that it was not installed', () => timed({ finds: NEW }, async (p, tick) => {
  await p.pick('UPDATE NOW');
  p.updater.emit('update-downloaded', { version: '3.3.0' });
  tick(800);
  await until(() => p.e.app.ended);
  tick(10_000);
  await wait(20);
  assert.deepEqual(p.e.boxes, []);
  assert.equal(existsSync(path.join(p.userData, 'installing.json')), true, 'the note is for the next start');
}));

test('Restart and update saves first, asks while a video is made, and leaves a note', () => program({ finds: NEW, files: NO_SPLASH }, async (p) => {
  await until(() => p.main()!.visible);
  p.e.events.length = 0;
  await p.page.kzds.checkForUpdates();
  await until(async () => (await status(p)).state === 'available');
  await wait(20);
  p.page.kzds.downloadUpdate();
  p.updater.emit('update-downloaded', { version: '3.3.0' });
  const order: string[] = [];
  p.page.kzds.onBeforeClose(async () => { order.push(seen(p, 'installer') ? 'too late' : 'saved'); });
  p.page.kzds.setBusy({ what: 'export', progress: 0.5 });
  p.e.answers.push('Keep exporting');
  p.page.kzds.installUpdate();
  await until(() => p.e.boxes.length === 1);
  await wait(30);
  assert.equal(p.e.boxes[0].detail, 'Restart and update now? The unfinished file is deleted.');
  assert.ok(!seen(p, 'installer'));
  p.page.kzds.setBusy(null);
  p.page.kzds.installUpdate();
  await until(() => p.e.app.ended);
  assert.deepEqual(order, ['saved']);
  assert.ok(seen(p, 'installer starts'));
  const note = JSON.parse(readFileSync(path.join(p.userData, 'installing.json'), 'utf8'));
  assert.deepEqual([note.version, note.from], ['3.3.0', '3.2.0']);
}));

test('an update in the middle of an export: the window goes, the export is stopped, then the installer starts', () => program({ finds: NEW, files: NO_SPLASH, answers: ['Restart and update'] }, async (p) => {
  await until(() => p.main()!.visible);
  await p.page.kzds.checkForUpdates();
  await until(async () => (await status(p)).state === 'available');
  p.page.kzds.downloadUpdate();
  p.updater.emit('update-downloaded', { version: '3.3.0' });
  p.page.kzds.setBusy({ what: 'export', progress: 0.5 });
  const video = await exportFile(p);
  const order: string[] = [];
  const stopped = () => (existsSync(video.part) ? 'the export is still there' : 'the export is stopped');
  p.main()!.on('closed', () => order.push(`the window goes, ${stopped()}`));
  const start = p.updater.quitAndInstall;
  p.updater.quitAndInstall = () => { order.push(`the installer starts, ${stopped()}`); start.call(p.updater); };
  p.page.kzds.installUpdate();
  await until(() => p.e.app.ended);
  assert.deepEqual(order, ['the window goes, the export is still there', 'the installer starts, the export is stopped']);
  assert.equal(p.e.app.relaunched, 0);
}));

test('Restart and update, but the file is gone: the window comes back as it was, and a video goes on', () => program({ finds: NEW, files: NO_SPLASH, answers: ['Restart and update'] }, async (p) => {
  await until(() => p.main()!.visible);
  await p.page.kzds.checkForUpdates();
  await until(async () => (await status(p)).state === 'available');
  p.page.kzds.downloadUpdate();
  p.updater.emit('update-downloaded', { version: '3.3.0', downloadedFile: path.join(p.data, 'gone.exe') });
  p.page.kzds.setBusy({ what: 'export', progress: 0.5 });
  const video = await exportFile(p);
  const page = p.page.kzds;
  p.page.kzds.installUpdate();
  await until(async () => (await status(p)).state === 'available');
  await until(() => p.main()!.visible);
  assert.equal((await status(p)).error, 'The downloaded file is gone, so it was not installed. Often a virus scanner has removed it.');
  assert.deepEqual(p.e.events.filter((x) => x.startsWith('main')).slice(-2), ['main hidden', 'main shown']);
  assert.equal(p.page.kzds, page, 'the page is still the same one');
  assert.equal(await video.append(), 204);
  assert.equal(p.e.awake.size, 1);
  assert.ok(!seen(p, 'installer'));
}));

test('a page that crashes on the way to an update is asked about only when the program stays', async () => {
  for (const file of ['there', 'gone']) await program({ finds: NEW, files: NO_SPLASH, answers: ['Reload'] }, async (p) => {
    await until(() => p.main()!.visible);
    await p.page.kzds.checkForUpdates();
    await until(async () => (await status(p)).state === 'available');
    p.page.kzds.downloadUpdate();
    const setup = path.join(p.data, 'setup.exe');
    if (file === 'there') writeFileSync(setup, 'made up');
    p.updater.emit('update-downloaded', { version: '3.3.0', downloadedFile: setup });
    p.page.kzds.onBeforeClose(() => new Promise(() => {}));
    p.page.kzds.installUpdate();
    await wait(50);
    p.main()!.webContents.crash();
    if (file === 'there') {
      await until(() => p.e.app.ended);
      assert.deepEqual([p.e.boxes, seen(p, 'installer starts')], [[], true]);
    } else {
      await until(() => seen(p, 'reload'));
      assert.deepEqual([p.e.boxes.map((b) => b.message), p.main()!.visible], [['The program window stopped working.'], true]);
    }
  });
});

test('a second start while the installer is at work does not bring the old program back', () => program({ finds: NEW, files: NO_SPLASH }, async (p) => {
  await until(() => p.main()!.visible);
  await p.page.kzds.checkForUpdates();
  await until(async () => (await status(p)).state === 'available');
  p.page.kzds.downloadUpdate();
  p.updater.emit('update-downloaded', { version: '3.3.0' });
  p.updater.quitAndInstall = () => { p.e.events.push('installer starts'); }; // it is still ending
  p.page.kzds.installUpdate();
  await until(() => seen(p, 'installer starts'));
  p.e.events.length = 0;
  p.e.app.emit('second-instance', {}, []);
  await wait(20);
  assert.deepEqual([p.e.events, p.e.app.relaunched, p.e.windows.length], [[], 0, 0]);
}));

test('the program looks for new versions by itself: a moment after the start, and every four hours', () => timed({ files: NO_SPLASH }, async (p, tick) => {
  const checks = () => p.e.events.filter((x) => x === 'check').length;
  tick(2_900);
  assert.equal(checks(), 0);
  tick(200);
  assert.equal(checks(), 1);
  await until(async () => (await status(p)).state === 'none');
  tick(4 * 60 * 60_000);
  assert.equal(checks(), 2);
}));

test('UPDATE NOW, but the edits cannot be saved: the splash goes and the program is there', () => program({ finds: NEW, answers: ['Keep the program open'] }, async (p) => {
  p.page.kzds.onBeforeClose(() => Promise.reject(new Error('The disk is full.')));
  await p.pick('UPDATE NOW');
  p.updater.emit('update-downloaded', { version: '3.3.0' });
  await until(() => p.e.boxes.length === 1);
  await until(() => p.main()!.visible);
  assert.deepEqual([p.splash(), seen(p, 'installer'), (await status(p)).state], [undefined, false, 'ready']);
}));

test('a page that hangs right after it has saved does not keep an update back', () => program({ finds: NEW, files: NO_SPLASH }, async (p) => {
  await until(() => p.main()!.visible);
  await p.page.kzds.checkForUpdates();
  await until(async () => (await status(p)).state === 'available');
  p.page.kzds.downloadUpdate();
  p.updater.emit('update-downloaded', { version: '3.3.0' });
  p.main()!.stuck = true;
  p.page.kzds.installUpdate();
  await until(() => p.e.app.ended, 8000);
  assert.ok(seen(p, 'installer starts'));
}));

test('edits that cannot be saved keep an update from restarting the program', () => program({ finds: NEW }, async (p) => {
  await p.pick('LATER');
  await p.play();
  p.page.kzds.downloadUpdate();
  p.updater.emit('update-downloaded', { version: '3.3.0' });
  p.page.kzds.onBeforeClose(() => Promise.reject(new Error('The disk is full.')));
  p.e.answers.push('Keep the program open');
  p.page.kzds.installUpdate();
  await until(() => p.e.boxes.length === 1);
  await wait(50);
  assert.ok(!seen(p, 'installer'));
  assert.equal(p.main()!.visible, true);
  assert.equal(existsSync(path.join(p.userData, 'installing.json')), false);
}));

const note = (o: object) => ({ 'installing.json': JSON.stringify({ version: '3.3.0', from: '3.2.0', at: Date.now() - 60_000, ...o }) });

test('an update that was not installed is said at the next start, once, with the download page', async () => {
  await program({ finds: NEW, files: note({}) }, async (p) => {
    // it is not asked about again right away
    await until(() => p.told().some((m) => m.kind === 'check'));
    assert.equal(p.told().find((m) => m.kind === 'check')!.result, 'none');
    await open(p);
    p.e.answers.push('Open the download page');
    await until(() => p.e.boxes.length === 1);
    assert.equal(p.e.boxes[0].message, 'Version 3.3.0 was not installed.');
    assert.match(p.e.boxes[0].detail, /^This is still version 3\.2\.0\. Often a virus scanner has stopped the installer\./);
    await until(() => seen(p, 'browser: '));
    assert.ok(seen(p, `browser: ${releasePage('3.3.0')}`));
    assert.equal(existsSync(path.join(p.userData, 'installing.json')), false);
    assert.equal((await status(p)).state, 'available', 'Settings still has it');
  });
});

test('an update that was installed, and a note that makes no sense, are not mentioned', async () => {
  for (const files of [note({ version: '3.2.0', from: '3.1.0' }), note({ from: '3.1.0' }), { 'installing.json': '{"version":' }, { 'installing.json': 'null' }, note({ version: 'x' })]) {
    await program({ files }, async (p) => {
      await open(p);
      await wait(60);
      assert.deepEqual(p.e.boxes, []);
      assert.equal(existsSync(path.join(p.userData, 'installing.json')), false);
    });
  }
});

test('an installer that is still at work is given its time before anything is said', () => timed({ files: note({ at: Date.now() }) }, async (p, tick) => {
  await open(p);
  tick(15_000); // half of it: a busy PC has used up some of the thirty seconds by now
  assert.deepEqual(p.e.boxes, []);
  assert.equal(existsSync(path.join(p.userData, 'installing.json')), true);
  tick(15_000);
  assert.equal(p.e.boxes.length, 1);
}));

for (const [from, how] of [['the splash', 'refused'], ['Settings', 'refused'], ['Settings', 'an error']]) {
  test(`an installer that could not even be tried (${how}), from ${from}: the program opens its window again and says so`, () => timed({ finds: NEW }, async (p, tick) => {
    p.updater.installer = 'refused';
    if (how !== 'refused') p.updater.quitAndInstall = () => { p.e.events.push('installer refused'); throw new Error('made up'); };
    if (from === 'Settings') { await p.pick('LATER'); await p.play(); p.page.kzds.downloadUpdate(); } else await p.pick('UPDATE NOW');
    p.updater.emit('update-downloaded', { version: '3.3.0' });
    if (from === 'Settings') p.page.kzds.installUpdate(); else tick(800);
    await until(() => seen(p, 'installer refused'));
    await wait(20);
    assert.equal(p.main(), undefined);
    p.e.events.length = 0;
    const before = p.page.kzds;
    tick(5000);
    assert.deepEqual(p.e.events.filter((x) => /main|box/.test(x)), ['main maximized', 'main shown', 'box: Version 3.3.0 was not installed.']);
    assert.equal(p.e.boxes[0].on, 'main');
    assert.equal(p.splash(), undefined);
    await until(() => p.page.kzds !== before); // the page is loaded anew
    assert.deepEqual(await status(p), { state: 'available', current: '3.2.0', version: '3.3.0', error: 'It could not be installed.' });
    assert.equal(existsSync(path.join(p.userData, 'installing.json')), false);
    // closing asks the page again, as if nothing had happened
    let saved = false;
    p.page.kzds.onBeforeClose(async () => { saved = true; });
    assert.equal(p.main()!.close(), false);
    await until(() => p.e.app.ended);
    assert.equal(saved, true);
  }));
}

test('an answer that comes too late for the splash is still in Settings', () => timed({ finds: null }, async (p, tick) => {
  await until(() => p.told().some((m) => m.kind === 'ready'));
  tick(2900);
  assert.ok(!p.told().some((m) => m.kind === 'check'));
  tick(200);
  assert.equal(p.told().find((m) => m.kind === 'check')!.result, 'none');
  p.updater.emit(...NEW);
  assert.equal(p.told().filter((m) => m.kind === 'check').length, 1, 'the splash has had its answer');
  await p.play();
  assert.deepEqual(await status(p), { state: 'available', current: '3.2.0', version: '3.3.0' });
}));

test('the portable copy finds new versions and never downloads them', () => timed({ finds: NEW, portable: true }, async (p, tick) => {
  await until(() => p.told().some((m) => m.kind === 'check'));
  assert.equal(p.told().find((m) => m.kind === 'check')!.result, 'none', 'nothing is asked at the start');
  await open(p);
  tick(3000);
  await until(() => seen(p, 'check'));
  await until(async () => (await status(p)).state === 'available');
  await wait(20);
  assert.deepEqual(await status(p), { state: 'available', current: '3.2.0', version: '3.3.0', portable: true });
  p.page.kzds.downloadUpdate();
  p.page.kzds.installUpdate();
  assert.ok(!seen(p, 'download') && !seen(p, 'installer'));
  assert.match(await ticking(tick, p.page.kzds.getReport()), /3\.2\.0 \(portable copy\)/);
}));

// ------------------------------------------------------------------ signed updates

const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const KEY = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
const INSTALLER = Buffer.alloc(3000, 9);
const sha512 = createHash('sha512').update(INSTALLER).digest('base64');
const NAME = 'CS-Demo-Studio-Setup-3.3.0.exe';
const YML = `version: 3.3.0\nfiles:\n  - url: ${NAME}\n    sha512: ${sha512}\n    size: 3000\npath: ${NAME}\nsha512: ${sha512}\nreleaseDate: '2026-12-26T01:02:03.004Z'\n`;
const SIG = sign(null, Buffer.from(YML), privateKey).toString('base64');
const FOUND: [string, unknown] = ['update-available', { tag: 'v3.3.0', version: '3.3.0', files: [{ url: NAME, sha512, size: 3000 }], path: NAME, sha512 }];
const github = (files: Record<string, string>) => async (url: string) => {
  const name = url.split('/').pop()!;
  return files[name] === undefined ? new Response('Not Found', { status: 404 }) : new Response(files[name]);
};

test('with keys, a signed update is offered after its signature was fetched, and installed when the file is the signed one', () => program({
  finds: FOUND, keys: [KEY], setup: { fetch: github({ 'latest.yml': YML, 'latest.yml.sig': SIG }) },
}, async (p) => {
  await until(() => p.told().some((m) => m.kind === 'check'));
  assert.equal(p.told().find((m) => m.kind === 'check')!.result, 'found');
  assert.deepEqual(p.e.events.filter((x) => x.startsWith('GET')), ['latest.yml', 'latest.yml.sig'].map((f) => `GET https://github.com/cs-demo-studio/cs-demo-studio/releases/download/v3.3.0/${f}`));
  await p.pick('UPDATE NOW');
  const file = path.join(p.data, NAME);
  // the file was swapped after the download
  writeFileSync(file, Buffer.alloc(3000, 8));
  p.updater.emit('update-downloaded', { version: '3.3.0', downloadedFile: file });
  await until(() => p.tape.line() === 'EJECTING... 100%');
  await until(() => p.tape.question().length);
  assert.deepEqual(p.tape.question(), ['TRACKING ERROR', 'THE DOWNLOADED FILE WAS CHANGED ON THIS PC, SO IT WAS NOT INSTALLED.']);
  assert.ok(!seen(p, 'installer'));
  assert.equal(existsSync(file), false);
  await p.pick('RETRY');
  writeFileSync(file, INSTALLER);
  p.updater.emit('update-downloaded', { version: '3.3.0', downloadedFile: file });
  await until(() => p.e.app.ended);
  assert.ok(seen(p, 'installer starts'));
}));

for (const [what, keys, harm, says] of [
  ['the file is taken away', [], (f: string) => rmSync(f), 'The downloaded file is gone, so it was not installed. Often a virus scanner has removed it.'],
  ['the signed file is taken away', [KEY], (f: string) => rmSync(f), 'The downloaded file is gone, so it was not installed. Often a virus scanner has removed it.'],
  ['the signed file is changed', [KEY], (f: string) => writeFileSync(f, Buffer.alloc(3000, 8)), 'The downloaded file was changed on this PC, so it was not installed.'],
] as const) {
  test(`UPDATE NOW, but ${what} before it is started: the splash says why, and the program can be opened`, () => program({
    finds: FOUND, keys: [...keys], setup: { fetch: github({ 'latest.yml': YML, 'latest.yml.sig': SIG }) },
  }, async (p) => {
    await p.pick('UPDATE NOW');
    const file = path.join(p.data, NAME);
    writeFileSync(file, INSTALLER);
    p.updater.emit('update-downloaded', { version: '3.3.0', downloadedFile: file });
    await until(() => p.tape.line() === 'EJECTING... 100%');
    harm(file);
    await until(() => p.tape.picks().length);
    assert.deepEqual(p.tape.question(), ['TRACKING ERROR', says.toUpperCase()]);
    assert.deepEqual(p.tape.picks(), ['RETRY', 'LATER']);
    await p.pick('LATER');
    await p.play();
    assert.equal(p.main()!.visible, true);
    assert.deepEqual(await status(p), { state: 'available', current: '3.2.0', version: '3.3.0', error: says });
    assert.ok(!seen(p, 'installer'));
    assert.equal(existsSync(path.join(p.userData, 'installing.json')), false);
  }));
}

test('from Settings too: a file that was swapped is not started, and the window comes back', () => program({
  finds: FOUND, keys: [KEY], setup: { fetch: github({ 'latest.yml': YML, 'latest.yml.sig': SIG }) },
}, async (p) => {
  await p.pick('LATER');
  await p.play();
  p.page.kzds.downloadUpdate();
  const file = path.join(p.data, NAME);
  writeFileSync(file, Buffer.alloc(3000, 8));
  p.updater.emit('update-downloaded', { version: '3.3.0', downloadedFile: file });
  p.page.kzds.installUpdate();
  await until(async () => (await status(p)).state === 'available');
  await wait(20);
  assert.ok(!seen(p, 'installer'));
  assert.equal(p.main()!.visible, true);
  assert.equal((await status(p)).error, 'The downloaded file was changed on this PC, so it was not installed.');
  assert.equal(p.e.events.filter((x) => x === 'main maximized').length, 1, 'it comes back as it was');
  assert.equal(p.main()!.close(), false, 'and closing saves first, as before');
}));

test('with keys, an update without the maker\'s signature is not offered anywhere', () => program({
  finds: FOUND, keys: [KEY], setup: { fetch: github({ 'latest.yml': YML, 'latest.yml.sig': SIG.replace(/^./, (c) => (c === 'A' ? 'B' : 'A')) }) },
}, async (p) => {
  await until(() => p.told().some((m) => m.kind === 'check'));
  assert.equal(p.told().find((m) => m.kind === 'check')!.result, 'none');
  await open(p);
  assert.deepEqual(await status(p), { state: 'unsigned', current: '3.2.0', version: '3.3.0' });
  p.page.kzds.downloadUpdate();
  p.page.kzds.installUpdate();
  assert.ok(!seen(p, 'download') && !seen(p, 'installer'));
  assert.match(await p.page.kzds.getReport(), /ERROR: \[updates\] version "3\.3\.0" \(v3\.3\.0\) is not offered: the signature/);
}));

test('the made-up update of development runs plays every screen, without the network', () => timed({
  env: { KZDS_SPLASH_TEST: 'found' }, setup: { packaged: false },
}, async (p, tick) => {
  const next = (what: () => unknown) => until(async () => { tick(250); p.tape.wait(250); await wait(1); return what(); });
  await next(() => p.tape.question()[0] === 'NEW TAPE: v9.9.9');
  p.tape.click('UPDATE NOW');
  await next(() => p.tape.question()[0] === 'TRACKING ERROR');
  p.tape.click('RETRY');
  await next(() => p.tape.line() === 'EJECTING... 100%');
  await until(async () => { tick(250); await wait(1); return p.e.boxes.length === 1; });
  assert.equal(p.e.boxes[0].message, 'Version 9.9.9 was not installed.');
  assert.ok(!p.e.events.some((x) => /^(GET|check|download|installer)/.test(x)), p.e.events.join(' | '));
  assert.equal(existsSync(path.join(p.userData, 'installing.json')), false);
}));

test('only web pages are opened in the browser', () => program({ files: NO_SPLASH }, async (p) => {
  for (const url of ['file:///C:/Windows/notepad.exe', 'C:\\Windows\\notepad.exe', 'ms-settings:', 'javascript:alert(1)', '', null, { url: 'https://example.com/' }]) p.page.kzds.openExternal(url as string);
  p.page.kzds.openExternal('https://example.com/a');
  assert.deepEqual(p.e.events.filter((x) => x.startsWith('browser')), ['browser: https://example.com/a']);
}));

test('a test run takes its folder also when it is not a full path', async () => {
  const folder = path.join(os.tmpdir(), `kzds-relative-${process.pid}`);
  try {
    await program({ env: { KZDS_SMOKE: 'hold', KZDS_SMOKE_DIR: path.relative(process.cwd(), folder) } }, async (p) => {
      assert.equal(p.e.app.getPath('userData'), folder);
    });
  } finally { await tidy(folder); }
});

test('only the first start in a data folder is a first start', async () => {
  const folder = path.join(os.tmpdir(), `kzds-again-${process.pid}`), first: boolean[] = [];
  try {
    for (let i = 0; i < 2; i++) {
      await program({ env: { KZDS_SMOKE: 'hold', KZDS_SMOKE_DIR: folder } }, async (p) => {
        first.push((await (await p.e.protocol.handler!(new Request('http://kzds.localhost/api/config'))).json()).firstStart);
        await until(() => p.log());
      });
    }
  } finally { await tidy(folder); }
  assert.deepEqual(first, [true, false]);
});

test('a test run shows no window and no box, opens nothing outside, and writes its own log', () => program({
  env: { KZDS_SMOKE: 'hold' }, finds: NEW,
}, async (p) => {
  assert.equal(p.splash(), undefined);
  p.page.kzds.onBeforeClose(() => Promise.reject(new Error('made up')));
  p.page.kzds.setBusy({ what: 'export', progress: 0.5 });
  p.page.kzds.openExternal('https://example.com/');
  p.page.kzds.openLogFolder();
  p.uncaught(new Error('made up'));
  assert.deepEqual((await status(p)).state, 'dev');
  p.main()!.close();
  await until(() => p.e.app.ended);
  assert.deepEqual(p.e.boxes, []);
  assert.ok(!p.e.events.some((x) => /shown|browser|folder|box|check/.test(x)), p.e.events.join(' | '));
  assert.match(p.log(), /\(test run\)/);
  assert.equal(p.e.app.getPath('userData'), path.join(p.data, 'temp', `kzds-smoke-${process.pid}`), 'and never the data of the person');
  assert.deepEqual(readdirSync(p.userData), []);
}));
