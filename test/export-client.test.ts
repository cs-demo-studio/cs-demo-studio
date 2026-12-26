// The page's side of an export's requests: what it counts as running and what it says when one fails
// (HttpServerApi in src/app/api.ts), the pieces a file is sent in (src/clips/mp4/upload.ts), and waiting that
// never lasts for ever (src/clips/wait.ts).
//   node test/export-client.test.ts
import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { HttpServerApi, saveExportFile } from '../src/app/api.ts';
import { UploadSink } from '../src/clips/mp4/upload.ts';
import { Patience, pause, timed, turn, untilAborted } from '../src/clips/wait.ts';
import { clock } from './export-stand.ts';

const net = { log: [] as string[], answer: (_: string): Response | Error => new Response('{"id":"e1","file":"D:\\\\x.mp4"}') };
const beacons: string[] = [];
let leave = (): void => {};
const g = globalThis as unknown as Record<string, unknown>;
g.window = { addEventListener: (_: string, f: () => void) => { leave = f; } };
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { sendBeacon: (url: string) => { beacons.push(url); return true; } } });
globalThis.fetch = (async (url: unknown) => {
  net.log.push(String(url));
  const a = net.answer(String(url));
  if (a instanceof Error) throw a;
  return a;
}) as typeof fetch;

const { warn } = console;
clock.install();
after(() => { clock.uninstall(); console.warn = warn; });
beforeEach(() => { net.log = []; beacons.length = 0; console.warn = () => {}; net.answer = () => new Response('{"id":"e1","file":"D:\\\\x.mp4"}'); });

const bytes = (n: number): Blob => new Blob([new Uint8Array(n)]);

test('an export counts as running until it ends, however slow it is', async () => {
  for (const [begin, end] of [['exportFileBegin', 'exportFileFinish'], ['exportFileBegin', 'exportFileCancel'], ['exportBegin', 'exportEnd'], ['exportBegin', 'exportCancel']] as const) {
    const api = new HttpServerApi() as unknown as Record<string, (...a: unknown[]) => Promise<unknown>> & { activeExports: number };
    assert.equal(api.activeExports, 0);
    await api[begin]({ name: 'x' });
    assert.equal(api.activeExports, 1);
    // (a picture of a 4K video with motion blur can take longer than a minute on a slow PC)
    clock.sleep(3_600_000);
    assert.equal(api.activeExports, 1, begin);
    // also when the last request fails
    if (end !== 'exportFileCancel') net.answer = () => new Response('{"error":"The disk is full."}', { status: 500 });
    await api[end]('e1').catch(() => {});
    assert.equal(api.activeExports, 0, end);
    net.answer = () => new Response('{"id":"e1"}');
  }
});

test('the server\'s own sentence is what the person reads', async () => {
  const api = new HttpServerApi();
  const said = async (work: Promise<unknown>): Promise<string> => work.then(() => 'nothing', (e: Error) => e.message);
  net.answer = () => new Response('{"error":"The disk is full. Choose another video folder in Settings."}', { status: 507 });
  assert.equal(await said(api.exportFileAppend('e1', 0, bytes(1))), 'The disk is full. Choose another video folder in Settings.');
  assert.equal(await said(api.exportRoom()), 'The disk is full. Choose another video folder in Settings.');
  assert.equal(await said(saveExportFile('x', '.dem', new Uint8Array(1))), 'The disk is full. Choose another video folder in Settings.');
  // something that is no sentence, and something that is no answer of ours
  net.answer = () => new Response('{"error":"bad range"}', { status: 400 });
  assert.equal(await said(api.exportFileAppend('e1', 0, bytes(1))), 'Writing the video file failed: bad range.');
  net.answer = () => new Response('<html>', { status: 502 });
  assert.equal(await said(api.exportFileFinish('e1')), 'Finishing the video file failed (HTTP 502).');
  net.answer = () => new TypeError('Failed to fetch');
  assert.equal(await said(api.exportFileBegin({ name: 'x' })), 'The program does not answer. Close it and start it again.');
});

test('the window closes in the middle: the server is told, and that it may keep a video that is complete', async () => {
  const api = new HttpServerApi();
  await api.exportFileBegin({ name: 'x' });
  leave();
  assert.deepEqual(beacons, ['/api/export/file/cancel?id=e1&left=1']);
  leave();
  assert.equal(beacons.length, 1);
});

// ------------------------------------------------------------------ the pieces

const MB = 2 ** 20;

test('no request carries more than 16 MB, however far behind the disk is, and every byte gets there', async () => {
  const sent: { at: number; bytes: Uint8Array }[] = [];
  let slow: (() => void)[] = [];
  const sink = new UploadSink({
    append: async (at, data) => { const b = new Uint8Array(await data.arrayBuffer()); sent.push({ at, bytes: b }); await new Promise<void>((r) => { slow.push(r); }); },
    write: async () => {},
  });
  const all: number[] = [];
  let n = 0;
  const add = (size: number): void => { const b = new Uint8Array(size).fill(++n); all.push(size); sink.append(b); };
  add(5 * MB);
  // while the first piece is written, 57 MB more come in, one part larger than a request
  for (const size of [3 * MB, 40 * MB, 7, 14 * MB]) add(size);
  const end = sink.close();
  for (let i = 0; i < 50; i++) { await new Promise((r) => { setImmediate(r); }); for (const f of slow.splice(0)) f(); }
  await end;
  assert.ok(sent.every((s) => s.bytes.length <= 16 * MB), sent.map((s) => s.bytes.length).join(' '));
  let at = 0;
  for (const s of sent) { assert.equal(s.at, at); at += s.bytes.length; }
  const whole = Buffer.concat(sent.map((s) => s.bytes));
  assert.equal(whole.length, all.reduce((a, b) => a + b, 0));
  let from = 0;
  all.forEach((size, i) => { assert.ok(whole.subarray(from, from + size).every((b) => b === i + 1), `part ${i + 1}`); from += size; });
  assert.equal(sink.buffered, 0);
  slow = [];
});

test('room: waits while the disk is far behind, and passes on what went wrong', async () => {
  const slow: { ok(): void; fail(e: Error): void }[] = [];
  const sink = new UploadSink({ append: () => new Promise<void>((ok, fail) => { slow.push({ ok, fail }); }), write: async () => {} });
  sink.append(new Uint8Array(20 * MB));
  let open = false;
  const room = sink.room(10 * MB).then(() => { open = true; });
  await new Promise((r) => { setImmediate(r); });
  assert.equal(open, false);
  slow.shift()!.ok();
  await room;
  sink.append(new Uint8Array(20 * MB));
  const again = sink.room(1);
  await new Promise((r) => { setImmediate(r); });
  slow.shift()!.ok();
  await new Promise((r) => { setImmediate(r); });
  slow.shift()!.fail(new Error('The disk is full.'));
  await assert.rejects(again, /The disk is full\./);
  assert.match(String(sink.error), /The disk is full\./);
});

// ------------------------------------------------------------------ waiting

test('patience runs out only in time the PC was awake, and starts again with everything that comes', () => {
  const p = new Patience(30_000);
  const look = (ms: number, count: number): boolean => { clock.now += ms; return p.over(count); };
  assert.equal(p.over(0), false);
  for (let i = 0; i < 29; i++) assert.equal(look(1_000, 0), false);
  assert.equal(look(8 * 3_600_000, 0), true, 'a night counts as one second');
  const q = new Patience(30_000);
  q.over(0);
  for (let i = 0; i < 100; i++) { clock.now += 1_000; assert.equal(q.over(i >> 4), false, `${i}`); }
});

test('a time by the clock and the same without the PC\'s sleep', async () => {
  const r = await clock.run(timed((async () => { await pause(2_000); clock.sleep(3_600_000); await pause(2_000); return 'done'; })()), 1e9);
  assert.equal(r.value, 'done');
  assert.ok(r.clock >= 3_604_000 && r.awake >= 4_000 && r.awake <= 5_100, `${r.awake} of ${r.clock}`);
});

test('Cancel ends the waiting at once, whatever the work does', async () => {
  const ctrl = new AbortController();
  const never = untilAborted(new Promise(() => {}), ctrl.signal);
  ctrl.abort();
  await assert.rejects(never, { name: 'AbortError' });
  await assert.rejects(untilAborted(Promise.reject(new Error('late')), ctrl.signal), { name: 'AbortError' });
  assert.equal(await untilAborted(Promise.resolve(5), new AbortController().signal), 5);
  await assert.rejects(untilAborted(Promise.reject(new Error('why')), new AbortController().signal), /why/);
});

test('turns come one after the other', async () => {
  const order: number[] = [];
  await clock.run(Promise.all([turn().then(() => order.push(1)), turn().then(() => order.push(2)), turn().then(() => order.push(3))]));
  assert.deepEqual(order, [1, 2, 3]);
});
