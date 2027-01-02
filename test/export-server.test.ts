// The server half of an export (server/export.ts, server/finished.ts) on real files: a finished video is
// never lost over its name, unfinished ones go, sleep is no idle time, and every problem with the video
// folder is said in words.
//   node test/export-server.test.ts
import assert from 'node:assert/strict';
import { after, afterEach, beforeEach, test } from 'node:test';
import childProcess, { type ChildProcess, type SpawnOptions } from 'node:child_process';
import fs, { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { callsTo, madeUpVideo } from './export-calls.ts';
import { tidy } from './tidy.ts';

const dir = mkdtempSync(path.join(os.tmpdir(), 'kzds-export-test-'));
after(async () => {
  // (a test that failed may have left one that never ends by itself)
  await Promise.all(started.filter((p) => p.exitCode === null && p.signalCode === null).map((p) => new Promise((r) => { p.once('close', r); p.kill(); })));
  await tidy(dir);
});
const DATA = path.join(dir, 'data'), TMP = path.join(DATA, 'tmp');
process.env.KZDS_DATA_DIR = DATA;

// the server's idle timer: it goes on by hand
const ticks = new Map<unknown, () => void>();
const tick = (): void => { for (const f of [...ticks.values()]) f(); };
const { setInterval: realInterval, clearInterval: realClear, setTimeout: realTimeout } = globalThis;
globalThis.setInterval = ((fn: () => void, ms: number) => {
  if (ms !== 30_000) return realInterval(fn, ms);
  const timer = { unref() {} };
  ticks.set(timer, fn);
  return timer;
}) as typeof setInterval;
globalThis.clearInterval = ((t: Parameters<typeof clearInterval>[0]) => { if (!ticks.delete(t)) realClear(t); }) as typeof clearInterval;

// ffmpeg is played by a small script: it writes a file that already looks whole, then does what `ffmpeg` says
let ffmpeg: 'works' | 'hangs' = 'works';
const FFMPEG = path.join(dir, 'ffmpeg.mjs');
writeFileSync(FFMPEG, `import fs from 'node:fs'; const a = process.argv.slice(3);
if (a.includes('image2pipe')) for await (const _ of process.stdin);
fs.writeFileSync(a.at(-1), fs.readFileSync(import.meta.dirname + '/video.bin'));
if (process.argv[2] === 'hangs' && !a.includes('image2pipe')) setInterval(() => {}, 1000);`);
const started: ChildProcess[] = [];
const { spawn } = childProcess;
childProcess.spawn = ((_: string, args: string[], o: SpawnOptions) => {
  const p = spawn(process.execPath, [FFMPEG, ffmpeg, ...args], o);
  started.push(p);
  return p;
}) as typeof spawn;
syncBuiltinESMExports();

const server = await import('../server/export.ts');
const { isWholeVideo } = await import('../server/finished.ts');
let videos = '', n = 0;
const c = callsTo(server, () => videos);
const video = madeUpVideo();
writeFileSync(path.join(dir, 'video.bin'), video.file);

const real = { ...fs.promises };
type Faults = Partial<Record<'rename' | 'link' | 'rm' | 'open' | 'mkdir' | 'access' | 'readdir' | 'statfs', (...a: string[]) => unknown>>;
/** Replaces calls of the file system; a stand-in that returns undefined lets the real one do it. */
function broken(f: Faults): void {
  for (const [name, fn] of Object.entries(f)) {
    (fs.promises as Record<string, unknown>)[name] = (...a: string[]) => fn(...a) ?? (real as Record<string, unknown> as Record<string, (...x: unknown[]) => unknown>)[name](...a);
  }
}
const fail = (code: string, what = 'made up') => Promise.reject(Object.assign(new Error(`${code}: ${what}`), { code }));
/** Another program has the .part files open: Windows neither renames nor deletes them. */
const heldFile = (is: () => boolean) => ({
  rename: (from: string) => (is() && from.endsWith('.part') ? fail('EBUSY', 'resource busy or locked, rename') : undefined),
  rm: (file: string) => (is() && file.endsWith('.part') ? fail('EBUSY', 'resource busy or locked, unlink') : undefined),
});

const { log, warn, error } = console;
let said: string[] = [];
beforeEach(async () => {
  videos = path.join(dir, `videos ${++n}`);
  await tidy(TMP);
  said = [];
  console.log = console.warn = console.error = (...a: unknown[]) => { said.push(a.join(' ')); };
});
afterEach(() => {
  Object.assign(fs.promises, real);
  globalThis.setTimeout = realTimeout;
  delete (performance as { now?: unknown }).now; // (the real one is the prototype's)
  Object.assign(console, { log, warn, error });
  ffmpeg = 'works';
});

const inFolder = () => (existsSync(videos) ? readdirSync(videos).sort() : []);
const markers = () => (existsSync(TMP) ? readdirSync(TMP) : []);
/** What the only marker says. */
const marked = (): unknown => {
  const files = markers().filter((f) => f.endsWith('.json'));
  assert.equal(files.length, 1);
  return JSON.parse(readFileSync(path.join(TMP, files[0]), 'utf8'));
};
const whole = (name: string) => assert.deepEqual(readFileSync(path.join(videos, name)), Buffer.from(video.file), `${name} is the whole video`);
const begin = async (name: string): Promise<string> => { const r = await c.begin(name); assert.equal(r.status, 200, JSON.stringify(r.json)); return String(r.json.id); };
/** A video of which only the name is missing. */
async function sent(name = 'a clip'): Promise<string> { const id = await begin(name); await c.send(id, video); return id; }
const wait = (ms: number) => new Promise<void>((r) => { realTimeout(r, ms); });
async function until(ok: () => boolean, ms = 8_000): Promise<void> { for (let t = 0; !ok() && t < ms; t += 20) await wait(20); assert.ok(ok(), `in time: ${ok}`); }
/** Timers run `times` as fast, and with them everything that waits. */
function hurried(times: number): void {
  globalThis.setTimeout = ((fn: () => void, ms = 0, ...a: []) => realTimeout(fn, ms / times, ...a)) as typeof setTimeout;
  const t0 = performance.now(), now = performance.now.bind(performance);
  performance.now = () => t0 + (now() - t0) * times;
}
/** The next start of the program: a server of its own that has seen nothing of this. */
const nextStart = async () => (await import(`../server/export.ts?start=${++n}`) as typeof server).cleanStaleExports();

// ------------------------------------------------------------------ the name of a finished video

test('a video is written under a .part name and has its own when it is complete', async () => {
  const id = await begin('rook: "ace"?');
  assert.deepEqual(inFolder(), ['rook_ _ace__.mp4.part']);
  assert.equal(server.activeExportCount(), 1);
  await c.send(id, video);
  const r = await c.finish(id);
  assert.deepEqual(r, { status: 200, json: { file: path.join(videos, 'rook_ _ace__.mp4'), bytes: video.file.length } });
  assert.deepEqual(inFolder(), ['rook_ _ace__.mp4']);
  whole('rook_ _ace__.mp4');
  assert.deepEqual(markers(), []);
  assert.equal(server.activeExportCount(), 0);
});

test('another program has the finished file open for a moment: the rename waits', async () => {
  const id = await sent();
  let tries = 0;
  broken({ rename: (from) => (from.endsWith('.part') && ++tries <= 4 ? fail(tries % 2 ? 'EBUSY' : 'EPERM') : undefined) });
  assert.equal((await c.finish(id)).json.file, path.join(videos, 'a clip.mp4'));
  assert.equal(tries, 5);
  assert.deepEqual(inFolder(), ['a clip.mp4']);
  whole('a clip.mp4');
});

test('it never writes over a file that got the name in the meantime', async () => {
  const id = await sent();
  let tries = 0;
  broken({
    rename: (from) => {
      if (!from.endsWith('.part') || ++tries > 1) return undefined;
      writeFileSync(path.join(videos, 'a clip.mp4'), 'the person has saved something here');
      return fail('EBUSY');
    },
  });
  assert.equal((await c.finish(id)).json.file, path.join(videos, 'a clip (2).mp4'));
  assert.equal(readFileSync(path.join(videos, 'a clip.mp4'), 'utf8'), 'the person has saved something here');
  whole('a clip (2).mp4');
});

test('the other program does not let go: the file gets its name all the same, and the .part name goes later', async () => {
  const id = await sent();
  let held = true;
  broken(heldFile(() => held));
  hurried(40);
  const t = performance.now();
  const r = await c.finish(id);
  assert.ok(performance.now() - t >= 15_000, 'it waited for 15 seconds first');
  assert.deepEqual(r.json, { file: path.join(videos, 'a clip.mp4'), bytes: video.file.length });
  whole('a clip.mp4');
  assert.deepEqual(inFolder(), ['a clip.mp4', 'a clip.mp4.part']);
  assert.equal(fs.statSync(path.join(videos, 'a clip.mp4')).nlink, 2, 'one file with two names, not twice the room');
  assert.deepEqual(marked(), { part: path.join(videos, 'a clip.mp4.part'), named: path.join(videos, 'a clip.mp4') }, 'the next start would not make a second video of it');
  held = false;
  await until(() => inFolder().length === 1 && !markers().length);
  whole('a clip.mp4');
});

test('the same with a program that really has the file open', { skip: process.platform !== 'win32' && 'Windows only' }, async () => {
  const id = await sent();
  // opened the way virus scanners and backups do: others may read and write, but not rename or delete
  const holder = spawn('powershell.exe', ['-NoProfile', '-Command', `$f = [IO.File]::Open('${path.join(videos, 'a clip.mp4.part')}', 'Open', 'Read', 'ReadWrite'); 'held'; [Console]::In.ReadLine() | Out-Null; $f.Close()`], { windowsHide: true });
  await new Promise((r) => { holder.stdout.once('data', r); });
  try {
    const finish = c.finish(id);
    await wait(200);
    assert.deepEqual(inFolder(), ['a clip.mp4.part']);
    await c.cancel(id); // no more waiting
    assert.deepEqual((await finish).json, { file: path.join(videos, 'a clip.mp4'), bytes: video.file.length });
    whole('a clip.mp4');
    assert.deepEqual(inFolder(), ['a clip.mp4', 'a clip.mp4.part']);
  } finally { holder.stdin.end('\n'); }
  await until(() => inFolder().length === 1 && !markers().length);
  whole('a clip.mp4');
});

test('whether a video is complete', async () => {
  const file = path.join(dir, 'looked at.mp4');
  const looks = async (bytes: Uint8Array): Promise<boolean> => { writeFileSync(file, bytes); return isWholeVideo(file); };
  const changed = (at: number, bytes: number[]): Uint8Array => { const b = video.file.slice(); b.set(bytes, at); return b; };
  const boxAt = (type: string): number => Buffer.from(video.file).indexOf(type, 0, 'latin1') - 4;
  assert.equal(await looks(video.file), true);
  assert.equal(await looks(video.bytes), false, 'the sizes that are written last are missing');
  for (const patch of video.patches) {
    const b = video.bytes.slice();
    b.set(patch.bytes, patch.offset);
    assert.equal(await looks(b), false, 'one of them is');
  }
  assert.equal(await looks(video.file.subarray(0, video.file.length - 1)), false, 'cut off');
  assert.equal(await looks(changed(boxAt('moov') + 4, [...Buffer.from('free')])), false, 'without its index');
  assert.equal(await looks(changed(boxAt('mdat') + 4, [...Buffer.from('free')])), false, 'without a picture');
  assert.equal(await looks(new Uint8Array(0)), false);
  assert.equal(await isWholeVideo(path.join(dir, 'not there.mp4')), false);
});

test('a disk that knows no second names gets a copy', async () => {
  const id = await sent();
  broken({ ...heldFile(() => true), link: () => fail('EPERM', 'operation not permitted, link') });
  hurried(40);
  assert.equal((await c.finish(id)).json.file, path.join(videos, 'a clip.mp4'));
  whole('a clip.mp4');
  assert.deepEqual(inFolder(), ['a clip.mp4', 'a clip.mp4.part']);
});

test('nothing helps: the complete file stays, and the person is told where it is and what is missing', async () => {
  const id = await sent();
  broken({ ...heldFile(() => true), link: () => fail('EPERM'), open: (file) => (file.endsWith('.copy') ? fail('ENOSPC') : undefined) });
  hurried(40);
  const { status, json } = await c.finish(id);
  const part = path.join(videos, 'a clip.mp4.part');
  assert.equal(status, 200);
  assert.equal(json.file, part);
  assert.equal(json.note, `The video is complete, only its name is missing. Another program has it open. It is here: ${part}. `
    + 'Rename it to a clip.mp4, or start this program again later: it does that then.');
  assert.deepEqual(inFolder(), ['a clip.mp4.part'], 'and no half copy');
  whole('a clip.mp4.part');
  // Explorer shows it under both names
  const shown = async (p: string) => (await c.call(`/api/reveal?dry=1&path=${encodeURIComponent(p)}`)).json;
  assert.match(String((await shown(part)).command), /a clip\.mp4\.part"$/);
  assert.match(String((await shown(part)).command), /^[a-z]:\\[^"]*\bexplorer\.exe \/select,/i, 'the one of Windows, whatever lies in the folder the program runs in');
  Object.assign(fs.promises, real);
  fs.renameSync(part, path.join(videos, 'a clip.mp4'));
  assert.match(String((await shown(part)).command), /a clip\.mp4"$/);
  fs.rmSync(path.join(videos, 'a clip.mp4'));
  assert.equal((await shown(part)).error, `The file is not there any more: ${part}`);
});

test('a finished video that somebody took away is not reported as exported', async () => {
  const id = await sent();
  broken({ rename: (from) => { if (from.endsWith('.part')) { fs.rmSync(from); return fail('ENOENT'); } return undefined; } });
  const r = await c.finish(id);
  assert.equal(r.status, 500);
  assert.match(String(r.json.error), /^The finished video .*a clip\.mp4 is not there any more\. Often a virus scanner has taken it away\.$/);
});

test('Cancel while it waits for the name ends the waiting and keeps the video', async () => {
  const id = await sent();
  broken(heldFile(() => true));
  const finish = c.finish(id);
  await wait(200);
  const t = performance.now();
  assert.equal((await c.cancel(id)).status, 204);
  assert.equal((await finish).json.file, path.join(videos, 'a clip.mp4'));
  assert.ok(performance.now() - t < 10_000);
  whole('a clip.mp4');
});

// ------------------------------------------------------------------ cancel, quit, and the next start

test('Cancel deletes the unfinished file, also when another program has it open for a moment', async () => {
  let id = await begin('a clip');
  await c.send(id, video, false);
  assert.equal((await c.cancel(id)).status, 204);
  assert.deepEqual([inFolder(), markers(), server.activeExportCount()], [[], [], 0]);
  assert.deepEqual(await c.append(id, 0, video.bytes), { status: 404, json: { error: 'This export was stopped in the meantime. Start it again.' } });
  // held for longer than Cancel waits
  id = await begin('a clip');
  let held = true;
  broken(heldFile(() => held));
  await c.cancel(id);
  assert.deepEqual(inFolder(), ['a clip.mp4.part']);
  held = false;
  await until(() => !inFolder().length && !markers().length);
});

test('the program ends: an unfinished video is deleted, one with its last byte written is kept', async () => {
  const half = await begin('half'), done = await sent('done');
  await c.append(half, 0, video.bytes);
  assert.equal(await server.cancelAllExports(), 2);
  assert.deepEqual([inFolder(), markers(), server.activeExportCount()], [['done.mp4'], [], 0]);
  whole('done.mp4');
  // the same when only the page goes away
  await c.cancel(await begin('half'), true);
  await c.cancel(await sent('left'), true);
  assert.deepEqual(inFolder(), ['done.mp4', 'left.mp4']);
  // the person's own Cancel is another matter
  await c.cancel(await sent('not wanted'));
  assert.deepEqual(inFolder(), ['done.mp4', 'left.mp4']);
});

test('the program ends while a video waits for its name: that takes a few seconds at most, and nothing is lost', async () => {
  const id = await sent();
  broken(heldFile(() => true));
  const finish = c.finish(id);
  await wait(100);
  assert.equal(server.activeExportCount(), 1, 'the program has to wait for it');
  const t = performance.now();
  await server.cancelAllExports();
  const took = performance.now() - t;
  assert.ok(took > 2_000 && took < 12_000, `${took} ms`);
  assert.equal(server.activeExportCount(), 0);
  assert.equal((await finish).json.file, path.join(videos, 'a clip.mp4'));
  whole('a clip.mp4');
});

/** Runs a program that is ended by force in the middle of an export. */
async function ended(how: 'half' | 'whole' | 'naming'): Promise<void> {
  const p = spawn(process.execPath, [path.join(import.meta.dirname, 'export-calls.ts'), DATA, videos, how], { stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true });
  await new Promise<void>((resolve, reject) => {
    p.stdout!.on('data', (d: Buffer) => { if (/ready/.test(String(d))) resolve(); });
    p.on('exit', () => reject(new Error('it ended by itself')));
  });
  const gone = new Promise((r) => { p.once('close', r); });
  p.kill('SIGKILL');
  await gone;
  for (const f of markers()) fs.renameSync(path.join(TMP, f), path.join(TMP, f.replace(/^\d+/, String(NOBODY))));
}
/** The number of a program that has ended, as it stands in the name of a marker. Windows gives such a number to
 *  another program, sometimes within seconds, and then the marker counts as that one's. Nobody gets this one. */
const NOBODY = 2 ** 31 - 4;

test('after the program was ended by force the next start deletes what is unfinished and names what is complete', async () => {
  await ended('half');
  assert.deepEqual(inFolder(), ['ended in the middle.mp4.part']);
  assert.equal(markers().length, 1);
  await nextStart();
  assert.deepEqual([inFolder(), markers()], [[], []]);
  for (const how of ['whole', 'naming'] as const) {
    await ended(how);
    assert.deepEqual(inFolder(), ['ended in the middle.mp4.part'], how);
    whole('ended in the middle.mp4.part');
    await nextStart();
    assert.deepEqual([inFolder(), markers()], [['ended in the middle.mp4'], []], how);
    whole('ended in the middle.mp4');
    rmSync(path.join(videos, 'ended in the middle.mp4'));
  }
});

/** What a program that has ended left behind: files in the video folder and a marker. */
function leftBehind(marker: Record<string, unknown> | string, files: Record<string, Uint8Array | string>): void {
  mkdirSync(TMP, { recursive: true });
  mkdirSync(videos, { recursive: true });
  for (const [name, bytes] of Object.entries(files)) writeFileSync(path.join(videos, name), bytes);
  writeFileSync(path.join(TMP, `${NOBODY}-0123456789abcdef.part.json`), typeof marker === 'string' ? marker : JSON.stringify(marker));
}
const at = (name: string) => path.join(videos, name);

test('the next start goes by the marker', async () => {
  // 3.1.0 wrote only this much
  leftBehind({ part: at('old.mp4.part') }, { 'old.mp4.part': video.bytes });
  await nextStart();
  assert.deepEqual([inFolder(), markers()], [[], []]);
  leftBehind({ part: at('old.mp4.part') }, { 'old.mp4.part': video.file });
  await nextStart();
  assert.deepEqual([inFolder(), markers()], [['old.mp4'], []]);
  // the name is taken by now
  leftBehind({ part: at('b.mp4.part'), whole: at('b.mp4') }, { 'b.mp4.part': video.file, 'b.mp4': 'another one' });
  await nextStart();
  whole('b (2).mp4');
  assert.equal(readFileSync(at('b.mp4'), 'utf8'), 'another one');
  // half a copy next to the complete video
  leftBehind({ part: at('c.mp4.part'), whole: at('c.mp4'), copy: at('c.mp4.part.copy') }, { 'c.mp4.part': video.file, 'c.mp4.part.copy': 'half' });
  await nextStart();
  whole('c.mp4');
  // it has its name already, only the other one is left
  leftBehind({ part: at('d.mp4.part'), named: at('d.mp4') }, { 'd.mp4.part': video.file, 'd.mp4': video.file });
  await nextStart();
  whole('d.mp4');
  assert.deepEqual([inFolder().filter((f) => !/\.mp4$/.test(f)), markers()], [[], []]);
  // the marker says that it has a name, but there is no such file (a power cut): not deleted
  leftBehind({ part: at('e.mp4.part'), named: at('e.mp4') }, { 'e.mp4.part': video.file });
  await nextStart();
  whole('e.mp4');
  // what ffmpeg makes can look whole before it is
  leftBehind({ part: at('f.mp4.part'), ffmpeg: true }, { 'f.mp4.part': video.file });
  await nextStart();
  assert.ok(!inFolder().some((f) => f.startsWith('f.')));
  // nothing else is ever touched by a marker
  leftBehind({ part: at('b.mp4') }, {});
  await nextStart();
  leftBehind('{"part":', {});
  await nextStart();
  assert.deepEqual(inFolder(), ['b (2).mp4', 'b.mp4', 'c.mp4', 'd.mp4', 'e.mp4', 'old.mp4']);
  assert.deepEqual(markers(), []);
});

test('the first export does not take itself for something left behind', async () => {
  const fresh = await import(`../server/export.ts?start=${++n}`) as typeof server, f = callsTo(fresh, () => videos);
  // (looking at what is left takes as long as it takes, and finds the marker of this export)
  broken({ readdir: () => wait(200).then(() => real.readdir(TMP)) });
  const id = String((await f.begin('a clip')).json.id);
  await wait(500);
  assert.deepEqual([inFolder(), markers().length], [['a clip.mp4.part'], 1]);
  await f.send(id, video);
  assert.equal((await f.finish(id)).status, 200);
  whole('a clip.mp4');
});

test('what cannot be settled at a start is left to the next one', async () => {
  leftBehind({ part: at('a.mp4.part') }, { 'a.mp4.part': 'half' });
  broken(heldFile(() => true));
  await nextStart();
  assert.deepEqual([inFolder(), markers().length], [['a.mp4.part'], 1], 'another program has it open');
  Object.assign(fs.promises, real);
  const drive = videos;
  fs.renameSync(drive, `${drive} away`);
  await nextStart();
  assert.equal(markers().length, 1, 'the drive is not connected');
  fs.renameSync(`${drive} away`, drive);
  await nextStart();
  assert.deepEqual([inFolder(), markers()], [[], []]);
});

// ------------------------------------------------------------------ sleep

test('the time the PC sleeps is no idle time; ten minutes awake without a word are', async () => {
  const id = await begin('a long one');
  await c.append(id, 0, video.bytes);
  const { now } = Date;
  try {
    Date.now = () => now() + 11 * 60_000;
    tick(); // the first thing that runs after the PC woke up
    await wait(50);
    assert.deepEqual(inFolder(), ['a long one.mp4.part']);
    assert.equal((await c.append(id, video.bytes.length, video.bytes)).status, 204);
    for (let i = 0; i < 20; i++) tick();
    // (a slow export has nothing to send for minutes, and says that it is there)
    assert.equal((await c.call(`/api/export/file/alive?id=${id}`)).status, 204);
    for (let i = 0; i < 20; i++) tick();
    await wait(50);
    assert.deepEqual(inFolder(), ['a long one.mp4.part']);
    tick();
    await until(() => !inFolder().length);
  } finally { Date.now = now; }
  // (the file goes a moment before the export itself, which says the same until then)
  let last = await c.append(id, 0, video.bytes);
  for (let i = 0; i < 100 && last.status === 409; i++) { await wait(10); last = await c.append(id, 0, video.bytes); }
  assert.deepEqual(last, { status: 404, json: { error: 'This export was stopped in the meantime. Start it again.' } });
});

// ------------------------------------------------------------------ room, and problems with the folder

test('how much room there is, and no answer when Windows has none', async () => {
  const r = await c.json('/api/export/room');
  const disk = await real.statfs(videos);
  assert.equal(r.json.folder, videos);
  assert.ok(existsSync(videos), 'the folder is made');
  assert.equal(r.json.disk, process.platform === 'win32' ? path.parse(videos).root.slice(0, 2) : videos);
  assert.ok(Math.abs(Number(r.json.free) - disk.bavail * disk.bsize) < 2 ** 30, `${String(r.json.free)} bytes`);
  broken({ statfs: () => fail('ENOSYS') });
  assert.equal((await c.json('/api/export/room')).json.free, null);
  broken({ statfs: () => Promise.resolve({ blocks: 0, bavail: 0, bsize: 0 }) });
  assert.equal((await c.json('/api/export/room')).json.free, null);
  broken({ statfs: () => new Promise(() => {}) });
  hurried(40);
  assert.equal((await c.json('/api/export/room')).json.free, null);
  assert.equal((await c.call('/api/export/room', '{}', 'text/plain')).status, 415, 'JSON only, as for every route that makes something');
});

test('problems with the video folder are said in words, with what helps', async () => {
  const here = videos, elsewhere = ' Choose another video folder in Settings.';
  const says = async (what: string, f: Faults, expected: string) => {
    for (const route of ['/api/export/room', '/api/export/file/begin']) {
      broken(f);
      const r = await c.json(route, { name: 'x' });
      Object.assign(fs.promises, real);
      if (r.status === 200) { assert.equal(route, '/api/export/room', what); continue; }
      assert.deepEqual([r.status, r.json.error], [500, expected], `${what}, ${route}`);
      assert.ok(said.some((l) => l.includes(route)), 'and the log has it');
    }
  };
  if (process.platform === 'win32') {
    videos = 'Q:\\Videos\\Clips';
    if (!existsSync('Q:\\')) await says('a drive that is not there', {}, `Q:\\Videos\\Clips is not there. Is the drive connected?${elsewhere}`);
    videos = here;
  }
  await says('no right to make the folder', { mkdir: (d) => (d === here ? fail('EPERM') : undefined) }, `Windows does not let the program write to ${here}.${elsewhere}`);
  await says('no right to write in it', { open: (f) => (f.startsWith(here) ? fail('EACCES') : undefined) }, `Windows does not let the program write to ${here}.${elsewhere}`);
  await says('controlled folder access', { open: (f) => (f.startsWith(here) ? fail('ENOENT') : undefined) }, `Windows does not let the program write to ${here}.${elsewhere}`);
  // (an empty DVD drive, a mapped drive whose PC is off: Windows has no code for these)
  videos = `${here} not ready`;
  await says('a drive that is not ready', { mkdir: (d) => (d === videos ? fail('UNKNOWN', 'unknown error, mkdir') : undefined) }, `${videos} cannot be reached. Is the drive connected?${elsewhere}`);
  videos = here;
  await says('no room at all', { open: (f) => (f.startsWith(here) ? fail('ENOSPC') : undefined) }, `The disk is full. There is no room left for ${here}.${elsewhere}`);
  videos = path.join(dir, 'a file');
  writeFileSync(videos, 'x');
  await says('a file in its place', {}, `${videos} is a file and not a folder. Choose another video folder in Settings.`);
  videos = 'Videos';
  const r = await c.begin('x');
  assert.deepEqual([r.status, r.json.error], [400, 'The video folder must be a full path (now "Videos"). Change it in Settings.']);
});

/** Writing into files of the video folder fails with `code` after `bytes` bytes. */
function fullAfter(bytes: number, code = 'ENOSPC'): void {
  let written = 0;
  broken({
    open: (...a: unknown[]) => (String(a[0]).startsWith(videos) ? (real.open as (...x: unknown[]) => Promise<fs.promises.FileHandle>)(...a).then((fh) => {
      const write = fh.write.bind(fh) as (...x: unknown[]) => Promise<unknown>;
      const full = () => Object.assign(new Error(`${code}: no space left on device, write`), { code });
      fh.write = ((b: Buffer, o: number, l: number, p: number) => { written += l; return written > bytes ? Promise.reject(full()) : write(b, o, l, p); }) as typeof fh.write;
      fh.writeFile = async (b) => { await write(b as Buffer, 0, Math.min(bytes, (b as Buffer).length), 0); if ((b as Buffer).length > bytes) throw full(); };
      return fh;
    }) : undefined),
  });
}

test('the disk gets full in the middle: said in words, and nothing is left', async () => {
  fullAfter(300_000);
  const id = await begin('too large');
  assert.equal((await c.append(id, 0, video.bytes.subarray(0, 200_000))).status, 204);
  const r = await c.append(id, 200_000, video.bytes.subarray(200_000));
  assert.deepEqual([r.status, r.json.error], [500, `The disk is full. There is no room left for ${at('too large.mp4')}. Choose another video folder in Settings.`]);
  await c.cancel(id);
  assert.deepEqual([inFolder(), markers()], [[], []]);
});

test('the drive is pulled out in the middle: said in words, and the unfinished file goes once it is back', async () => {
  for (const code of ['UNKNOWN', 'EBADF', 'ECONNRESET']) {
    fullAfter(300_000, code);
    const id = await begin('on a stick');
    assert.equal((await c.append(id, 0, video.bytes.subarray(0, 200_000))).status, 204);
    const r = await c.append(id, 200_000, video.bytes.subarray(200_000));
    assert.deepEqual([r.status, r.json.error], [500, `${at('on a stick.mp4')} cannot be reached. Is the drive connected? Choose another video folder in Settings.`]);
    // (deleting a file on a drive that is not there "works")
    const onStick = (f: string) => f === videos || path.dirname(f) === videos;
    broken({ rm: (f) => (onStick(f) ? Promise.resolve(null) : undefined), access: (f) => (onStick(f) ? fail('ENOENT') : undefined) });
    await c.cancel(id);
    assert.deepEqual([inFolder(), markers().length], [['on a stick.mp4.part'], 1], 'it is remembered');
    Object.assign(fs.promises, real);
    await nextStart();
    await until(() => !inFolder().length && !markers().length);
  }
});

test('a new video with the name of one that is still to be deleted keeps its file', async () => {
  hurried(20);
  const id = await begin('twice');
  await c.append(id, 0, video.bytes.subarray(0, 200_000));
  const onStick = (f: string) => f === videos || path.dirname(f) === videos;
  broken({ rm: (f) => (onStick(f) ? Promise.resolve(null) : undefined), access: (f) => (onStick(f) ? fail('ENOENT') : undefined) });
  await c.cancel(id);
  assert.equal(markers().length, 1);
  // another drive in the place of the one that was pulled out
  Object.assign(fs.promises, real);
  rmSync(at('twice.mp4.part'));
  const next = await begin('twice');
  await c.send(next, video);
  // (the old one is looked for after 1, 3, 7 and 15 seconds, twenty times as fast here)
  await wait(900);
  assert.deepEqual(inFolder(), ['twice.mp4.part']);
  assert.equal((await c.finish(next)).status, 200);
  whole('twice.mp4');
  assert.deepEqual([inFolder(), markers()], [['twice.mp4'], []]);
});

test('the top of a drive is a video folder like any other', async () => {
  mkdirSync(videos);
  // Windows does not make one, also when it is there
  broken({ mkdir: (d) => (d === videos ? fail('EPERM', 'operation not permitted, mkdir') : undefined) });
  assert.equal((await c.json('/api/export/room')).json.folder, videos);
  assert.equal((await c.finish(await sent())).json.file, at('a clip.mp4'));
  assert.deepEqual((await save('round 4')).json, { file: at('round 4.dem') });
  assert.deepEqual((await c.json(`/api/export/sidecar?for=${encodeURIComponent(at('round 4.dem'))}`, { a: 1 })).json, { file: at('round 4.studio.json') });
  assert.deepEqual([inFolder(), markers()], [['a clip.mp4', 'round 4.dem', 'round 4.studio.json'], []]);
});

// ------------------------------------------------------------------ demo files

const demo = Buffer.concat([Buffer.from('HLDEMO\0\0'), Buffer.alloc(500_000, 7)]);
const save = (name: string, bytes: Uint8Array = demo, ext = '.dem') => c.call(`/api/export/save?name=${encodeURIComponent(name)}&ext=${ext}`, bytes);

test('a demo file has its name only when it is whole', async () => {
  assert.deepEqual((await save('round 4')).json, { file: at('round 4.dem') });
  assert.deepEqual((await save('round 4')).json, { file: at('round 4 (2).dem') });
  assert.deepEqual(readFileSync(at('round 4.dem')), demo);
  assert.deepEqual((await c.json(`/api/export/sidecar?for=${encodeURIComponent(at('round 4.dem'))}`, { a: 1 })).json, { file: at('round 4.studio.json') });
  assert.deepEqual([inFolder(), markers()], [['round 4 (2).dem', 'round 4.dem', 'round 4.studio.json'], []]);
  // held for a moment by whoever looks at new files
  let tries = 0;
  broken({ rename: (from) => {
    if (!from.endsWith('.dem.part') || ++tries > 2) return undefined;
    // (the next start could not see it from the file, as it can with a video)
    assert.deepEqual(marked(), { part: at('round 5.dem.part'), whole: at('round 5.dem') });
    return fail('EBUSY');
  } });
  assert.deepEqual((await save('round 5')).json, { file: at('round 5.dem') });
  assert.equal(tries, 3);
  leftBehind({ part: at('round 6.dem.part'), whole: at('round 6.dem') }, { 'round 6.dem.part': demo });
  await nextStart();
  assert.deepEqual(readFileSync(at('round 6.dem')), demo);
});

test('a demo file that could not be written completely does not stay', async () => {
  fullAfter(100_000);
  const r = await save('round 4');
  assert.deepEqual([r.status, r.json.error], [500, `The disk is full. There is no room left for ${at('round 4.dem')}. Choose another video folder in Settings.`]);
  assert.deepEqual([inFolder(), markers()], [[], []]);
  // nor when the program is ended in the middle
  leftBehind({ part: at('round 4.dem.part') }, { 'round 4.dem.part': demo.subarray(0, 1000) });
  await nextStart();
  assert.deepEqual([inFolder(), markers()], [[], []]);
});

test('the program waits for a demo file that is being written', async () => {
  const renames: (() => void)[] = [];
  broken({ rename: (from) => (from.endsWith('.dem.part') ? new Promise<void>((r) => { renames.push(r); }).then(() => { fs.renameSync(from, from.slice(0, -5)); }) : undefined) });
  const saving = save('round 4');
  // (it is on its way to its name: let go of any sooner, on a busy PC, it would wait for ever)
  await until(() => renames.length === 1);
  assert.equal(server.activeExportCount(), 1);
  let over = false;
  const quit = server.cancelAllExports().then(() => { over = true; });
  await wait(100);
  assert.equal(over, false);
  renames[0]();
  await quit;
  assert.equal((await saving).status, 200);
  assert.deepEqual(inFolder(), ['round 4.dem']);
  // but not for ever, when another program does not let go of it
  broken(heldFile(() => true));
  const held = save('round 5');
  await until(() => inFolder().length === 2);
  const t = performance.now();
  await server.cancelAllExports();
  assert.ok(performance.now() - t < 12_000, `${performance.now() - t} ms`);
  assert.deepEqual((await held).json, { file: at('round 5.dem') });
});

// ------------------------------------------------------------------ the old way, through ffmpeg

const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(100)]);
const wav = Buffer.concat([Buffer.from('RIFF\0\0\0\0WAVEfmt '), Buffer.alloc(100)]);
async function throughFfmpeg(): Promise<string> {
  const id = String((await c.json('/api/export/begin', { name: 'old way', width: 640, height: 360, fps: 30, frameFormat: 'jpeg' })).json.id);
  for (let i = 0; i < 3; i++) assert.equal((await c.call(`/api/export/frame?id=${id}&n=${i}`, jpeg)).status, 204);
  assert.equal((await c.call(`/api/export/audio?id=${id}`, wav)).status, 204);
  return id;
}

test('ffmpeg: a finished video gets its name in the same careful way', async () => {
  const id = await throughFfmpeg();
  let tries = 0;
  broken({ rename: (from) => (from.endsWith('.mp4.part') && ++tries <= 2 ? fail('EBUSY') : undefined) });
  const r = await c.call(`/api/export/end?id=${id}`);
  assert.deepEqual([r.status, r.json.file, r.json.frames], [200, at('old way.mp4'), 3], JSON.stringify(r.json));
  whole('old way.mp4');
  assert.deepEqual([inFolder(), markers(), server.activeExportCount()], [['old way.mp4'], [], 0]);
});

test('ffmpeg: ending the program while the sound is added stops ffmpeg and leaves nothing', { timeout: 20_000 }, async () => {
  const id = await throughFfmpeg();
  ffmpeg = 'hangs';
  const end = c.call(`/api/export/end?id=${id}`);
  await until(() => inFolder().length === 1 && fs.statSync(at('old way.mp4.part')).size > 0);
  const mux = started.at(-1)!;
  assert.equal(mux.exitCode, null);
  assert.equal(server.activeExportCount(), 1);
  assert.deepEqual(marked(), { part: at('old way.mp4.part'), ffmpeg: true }, 'it looks whole and is not');
  await server.cancelAllExports();
  assert.ok(mux.killed && (mux.exitCode !== null || mux.signalCode !== null), 'it has ended');
  assert.deepEqual([inFolder(), markers(), server.activeExportCount()], [[], [], 0]);
  assert.equal((await end).status, 500);
});

test('ffmpeg: what it left when the program was ended by force goes at the next start', async () => {
  leftBehind({ part: at('old way.mp4.part'), ffmpeg: true }, { 'old way.mp4.part': video.file });
  await nextStart();
  assert.deepEqual([inFolder(), markers()], [[], []]);
});
