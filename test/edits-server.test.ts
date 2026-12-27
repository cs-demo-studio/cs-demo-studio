// The files with the saved edits (server/edits.ts) through the real local API, on a throwaway data
// folder.  node test/edits-server.test.ts
import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import fs, { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { doNotFlush, tidy } from './tidy.ts';

await doNotFlush();
const dataDir = mkdtempSync(path.join(os.tmpdir(), 'kzds-edits-test-'));
process.env.KZDS_DATA_DIR = dataDir;
const { handleApi } = await import('../server/api.ts');
const { EDITS_DIR, FULL_LARGEST, FULL_NEWEST, KEEP_EVERY_MS, OLDER_KEPT, editsSettled } = await import('../server/edits.ts');

const server = http.createServer((req, res) => { void handleApi(req, res); });
let base = '';
before(async () => {
  await new Promise<void>((r) => { server.listen(0, '127.0.0.1', r); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  server.closeAllConnections();
  await new Promise((r) => { server.close(r); });
  await tidy(dataDir);
});

// every test has a demo of its own
let key = '';
let n = 0;
beforeEach(() => { key = (++n).toString(16).padStart(32, '0'); });

interface Rec { version: number; fileName: string; savedAt: string; movie: { items: { clipId: string }[] } }
/** A record saved `minute` minutes into the day, with that many clips on the timeline. */
function rec(minute: number, version = 7): Rec {
  return {
    version, fileName: 'match.dem', savedAt: new Date(Date.UTC(2026, 11, 26, 10, minute)).toISOString(),
    movie: { items: Array.from({ length: minute }, (_, i) => ({ clipId: `clip${i >> 1}` })) },
  };
}
const url = (extra = '', what = '') => `${base}/api/edits${what}?key=${key}${extra}`;
interface Answer { status: number; body: any } // eslint-disable-line @typescript-eslint/no-explicit-any
async function get(extra = '', what = ''): Promise<Answer> {
  const r = await fetch(url(extra, what));
  return { status: r.status, body: await r.json() };
}
async function send(method: string, body: unknown, extra = '', what = ''): Promise<Answer> {
  const r = await fetch(url(extra, what), { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
}
const put = (body: unknown, extra = '') => send('PUT', body, extra);
const file = () => path.join(EDITS_DIR, `${key}.json`);
const onDisk = () => JSON.parse(readFileSync(file(), 'utf8')) as Rec;
const older = () => { try { return readdirSync(path.join(EDITS_DIR, 'older', key)).sort(); } catch { return []; } };

/** Runs `fn` while fs.promises[name] fails with `code` in the calls that `when` picks (counted from 1). */
async function failing<T>(name: 'open' | 'readFile' | 'rename', code: string, when: (call: number, file: string) => boolean, fn: () => Promise<T>): Promise<T> {
  const real = fs.promises[name] as (...a: unknown[]) => Promise<unknown>;
  let calls = 0;
  (fs.promises as Record<string, unknown>)[name] = (...a: unknown[]) => (
    when(++calls, String(a[0])) ? Promise.reject(Object.assign(new Error(`${code}: made up, ${name} '${String(a[0])}'`), { code })) : real(...a));
  try { return await fn(); } finally { (fs.promises as Record<string, unknown>)[name] = real; }
}
/** Runs `fn` with the clock `ms` later. */
async function later<T>(ms: number, fn: () => Promise<T>): Promise<T> {
  const real = Date.now;
  Date.now = () => real() + ms;
  try { return await fn(); } finally { Date.now = real; }
}

test('edits are saved and come back; a demo without any says so', async () => {
  assert.deepEqual(await get(), { status: 200, body: { state: 'none' } });
  assert.deepEqual(await put(rec(3)), { status: 200, body: { older: 0 } });
  assert.deepEqual(await get(), { status: 200, body: { state: 'found', record: rec(3), older: 0 } });
  assert.deepEqual(onDisk(), rec(3));
  assert.ok(!readdirSync(EDITS_DIR).some((x) => x.endsWith('.tmp')));
});

test('the key, the name, the body and the page that asks are checked', async () => {
  for (const bad of ['', 'x', '../settings', 'A'.repeat(32), `${'a'.repeat(32)}-`, `${'a'.repeat(32)}-12345678`, `${'a'.repeat(33)}`, `${'a'.repeat(32)}/..`, `${'a'.repeat(32)}\n`]) {
    const r = await fetch(`${base}/api/edits?key=${encodeURIComponent(bad)}`);
    assert.equal(r.status, 400, JSON.stringify(bad));
  }
  assert.equal((await get('&name=../../settings', '/older')).status, 400);
  assert.equal((await get('&name=2026-12-26-100000-000', '/older')).status, 404);
  assert.equal((await fetch(url(), { method: 'PUT', body: '{"version":7}' })).status, 415, 'JSON only');
  assert.equal((await fetch(url(), { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: '{"version":' })).status, 400);
  for (const none of [null, 7, [], {}, { version: 'x' }, { version: 0 }]) assert.equal((await put(none)).status, 400, JSON.stringify(none));
  assert.equal((await fetch(url(), { method: 'DELETE' })).status, 405);
  assert.equal((await fetch(url('', '/what'))).status, 404);
  assert.equal(existsSync(file()), false, 'nothing was written');
  // other pages: the rules of every route of the local API
  for (const headers of [{ Origin: 'http://example.net' }, { Origin: 'null' }, { 'Sec-Fetch-Site': 'cross-site' }] as Record<string, string>[]) {
    const r = await new Promise<number>((resolve) => { http.get(url(), { headers }, (m) => { m.resume(); resolve(m.statusCode ?? 0); }); });
    assert.equal(r, 403, JSON.stringify(headers));
  }
});

test('the version from before a session is kept, then one every ten minutes at most', async () => {
  // what an earlier run of the program left
  mkdirSync(EDITS_DIR, { recursive: true });
  writeFileSync(file(), JSON.stringify(rec(1)));
  await put(rec(2));
  assert.deepEqual(older(), ['2026-12-26-100100-000.json'], 'the state the session began with');
  await put(rec(3));
  await put(rec(4));
  assert.equal(older().length, 1);
  await later(KEEP_EVERY_MS + 1, async () => {
    assert.equal((await put(rec(5))).body.older, 2);
    await put(rec(6));
  });
  assert.deepEqual(older(), ['2026-12-26-100100-000.json', '2026-12-26-100400-000.json'], 'the one that was about to be replaced');
  assert.deepEqual((await get('', '/older')).body, [
    { name: '2026-12-26-100400-000', date: rec(4).savedAt, items: 4, clips: 2, others: 0 }, { name: '2026-12-26-100100-000', date: rec(1).savedAt, items: 1, clips: 1, others: 0 },
  ]);
  assert.deepEqual((await get('&name=2026-12-26-100100-000', '/older')).body, rec(1));
});

test('a file made just now is not kept as an older version at once', async () => {
  await put(rec(1));
  await put(rec(2));
  assert.deepEqual(older(), []);
});

test('the page can ask to keep the version it replaces', async () => {
  await put(rec(1));
  await put(rec(2), '&keep=1');
  await put(rec(3), '&keep=1');
  assert.equal(older().length, 2);
  assert.deepEqual(onDisk(), rec(3));
});

test('and to keep the version it sends, when that is replaced', async () => {
  await put(rec(1), '&keepnext=1');
  await put(rec(2));
  await put(rec(3));
  assert.deepEqual(older(), ['2026-12-26-100100-000.json']);
});

test('a version the page has not seen is kept before it is replaced', async () => {
  await put(rec(1), '&base=');
  await put(rec(2), `&base=${encodeURIComponent(rec(1).savedAt)}`);
  assert.equal(older().length, 0);
  // another window saved in between
  await put(rec(9), `&base=${encodeURIComponent(rec(2).savedAt)}`);
  await put(rec(3), `&base=${encodeURIComponent(rec(2).savedAt)}`);
  assert.deepEqual(older(), ['2026-12-26-100900-000.json']);
  assert.deepEqual(onDisk(), rec(3));
});

test('a save that is sent once more without its mark does not take the place of what another window saved since', async () => {
  const at = (r: Rec) => `&base=${encodeURIComponent(r.savedAt)}`;
  await put({ ...rec(1), unread: true }, '&base=');
  assert.deepEqual(await put(rec(1), at(rec(1))), { status: 200, body: { older: 0 } });
  assert.deepEqual(onDisk(), rec(1), 'the mark is off');
  await put({ ...rec(2), unread: true }, at(rec(1)));
  await put(rec(9), at(rec(2)));
  assert.equal((await put(rec(2), at(rec(2)))).status, 200);
  assert.deepEqual(onDisk(), rec(9));
});

test('the list of older versions says how much is in each, also when nothing is in the movie', async () => {
  await put(rec(1));
  const all = {
    movie: { items: [{ clipId: 'a' }, { clipId: 'b' }, { clipId: 'a' }], markers: [] },
    manual: [{ id: 'a' }, { id: 'm1' }, { id: 'm2' }], trims: { b: {}, c: {}, m1: {} }, drafts: { c: [], d: [] }, discarded: ['e', 'm2'],
  };
  const contents = [
    [all, [3, 2, 5]], [{ ...all, movie: { items: [] } }, [0, 0, 7]], [{ manual: [{ id: 'x' }] }, [0, 0, 1]], [{ discarded: ['x', 'y'] }, [0, 0, 2]],
    [{ movie: 5, manual: 'x', trims: null, drafts: [1], discarded: {} }, [0, 0, 0]], [{ movie: { items: [null, 4] }, manual: [null, 'x'] }, [2, 1, 0]],
  ] as const;
  for (const [i, [content]] of contents.entries()) await put({ version: 7, savedAt: rec(i + 2).savedAt, ...content }, '&keep=1');
  await put(rec(30), '&keep=1');
  const list = (await get('', '/older')).body as { items: number; clips: number; others: number }[];
  assert.deepEqual(list.map((v) => [v.items, v.clips, v.others]).reverse(), [[1, 1, 0], ...contents.map(([, numbers]) => numbers)]);
});

test('the newest 20 older versions stay', async () => {
  for (let i = 1; i <= OLDER_KEPT + 6; i++) await put(rec(i), '&keep=1');
  const names = older();
  assert.equal(names.length, OLDER_KEPT);
  assert.equal(names[0], '2026-12-26-100600-000.json');
  assert.equal(names.at(-1), '2026-12-26-102500-000.json');
});

test('edits from before 3.2 are not pushed out by newer versions', async () => {
  // (they are kept under the time they were found)
  const later = (i: number) => ({ ...rec(i), savedAt: new Date(Date.now() + i * 60_000).toISOString() });
  await put(later(1));
  const old = { version: 6, fileName: 'match.dem', movie: { items: [{ clipId: 'a' }] } };
  await send('POST', old, '', '/older');
  await send('POST', { ...old, fileName: 'other.dem' }, '', '/older');
  for (let i = 2; i <= OLDER_KEPT + 5; i++) await put(later(i), '&keep=1');
  const list = (await get('', '/older')).body as { date: string | null; items: number }[];
  assert.deepEqual([list.length, list.filter((v) => v.date === null).length], [OLDER_KEPT + 2, 2]);
  assert.deepEqual([list[0].items, list.at(-3)!.items], [OLDER_KEPT + 4, 5], 'and the newest 20 of the others');
});

test('nor do they push newer versions out', async () => {
  // (found every few days, after the demo was edited in 3.1 again)
  const day = (i: number) => ({ ...rec(i), savedAt: new Date(Date.now() - (60 - i) * 60_000).toISOString() });
  await put(day(1));
  for (let i = 2; i <= OLDER_KEPT + 1; i++) {
    await put(day(i), '&keep=1');
    if (i % 2) await send('POST', { version: 6, fileName: `${i}.dem`, movie: { items: [] } }, '', '/older');
  }
  const list = (await get('', '/older')).body as { date: string | null; items: number }[];
  assert.deepEqual([list.filter((v) => v.date).length, list.filter((v) => !v.date).length], [OLDER_KEPT, OLDER_KEPT / 2]);
  await put(day(OLDER_KEPT + 2), '&keep=1');
  const dates = ((await get('', '/older')).body as { date: string | null; items: number }[]).filter((v) => v.date);
  assert.deepEqual([dates.length, dates.at(-1)!.items], [OLDER_KEPT, 2], 'the oldest one goes');
});

test('a damaged file is put aside and the newest older version that can be read is used', async () => {
  for (let i = 1; i <= 4; i++) await put(rec(i), '&keep=1');
  writeFileSync(path.join(EDITS_DIR, 'older', key, '2026-12-26-100300-000.json'), '{"version":7,');
  writeFileSync(file(), '\0\0\0\0');
  const r = await get();
  assert.deepEqual(r.body, { state: 'found', record: rec(2), older: 3, instead: { why: 'damaged', date: rec(2).savedAt } });
  assert.equal(readFileSync(path.join(EDITS_DIR, `${key}.damaged.json`), 'utf8'), '\0\0\0\0', 'what was left of it is still there');
  assert.equal(existsSync(file()), false);
  assert.deepEqual((await get('', '/older')).body.map((o: { name: string }) => o.name), ['2026-12-26-100200-000', '2026-12-26-100100-000']);
});

test('a damaged file without older versions is said to be damaged, not to be missing', async () => {
  mkdirSync(EDITS_DIR, { recursive: true });
  for (const bad of ['', '[]', '{}', '{"version":"7"}', 'null']) {
    writeFileSync(file(), bad);
    assert.deepEqual((await get()).body, { state: 'none', damaged: true }, JSON.stringify(bad));
    assert.equal(readFileSync(path.join(EDITS_DIR, `${key}.damaged.json`), 'utf8'), bad);
  }
});

test('a file that is gone while older versions are there: the newest one is used', async () => {
  await put(rec(1));
  await put(rec(2), '&keep=1');
  rmSync(file());
  assert.deepEqual((await get()).body, { state: 'found', record: rec(1), older: 1, instead: { why: 'gone', date: rec(1).savedAt } });
});

test('of a damaged file the newest state from here is used, not edits of versions before 3.2 that were found later', async () => {
  await put(rec(1));
  await put(rec(2), '&keep=1');
  await send('POST', { version: 6, fileName: 'match.dem', movie: { items: [{ clipId: 'a' }] } }, '', '/older');
  writeFileSync(file(), '{');
  assert.deepEqual((await get()).body, { state: 'found', record: rec(1), older: 2, instead: { why: 'damaged', date: rec(1).savedAt } });
  // nothing else is there
  rmSync(path.join(EDITS_DIR, 'older', key, older()[0]));
  const { body } = await get();
  assert.deepEqual([body.record.version, body.instead], [6, { why: 'gone', date: null }]);
});

test('a file of a newer version of the program is never replaced', async () => {
  mkdirSync(EDITS_DIR, { recursive: true });
  writeFileSync(file(), JSON.stringify(rec(5, 8)));
  const r = await put(rec(1), '&keep=1');
  assert.equal(r.status, 409);
  assert.match(r.body.error, /newer version of the program/);
  assert.deepEqual(onDisk(), rec(5, 8));
  assert.deepEqual((await get()).body.record, rec(5, 8), 'it can be read');
});

test('a file that cannot be read is an error with a reason, never "none"', async () => {
  await put(rec(1));
  const mine = (_: number, f: string) => f === file();
  const locked = await failing('readFile', 'EACCES', mine, () => get());
  assert.equal(locked.status, 500);
  assert.equal(locked.body.error, `Windows does not let the program read ${EDITS_DIR}.`);
  const refused = await failing('readFile', 'EACCES', mine, () => put(rec(2)));
  assert.equal(refused.status, 500, 'and what cannot be read is not replaced');
  assert.deepEqual(onDisk(), rec(1));
  // held for a moment only
  assert.equal((await failing('readFile', 'EBUSY', (call, f) => f === file() && call <= 2, () => get())).body.state, 'found');
});

test('older versions that cannot be listed are not taken for none when they are needed', async () => {
  // (a file where the folder should be: Windows cannot list it)
  mkdirSync(path.join(EDITS_DIR, 'older'), { recursive: true });
  writeFileSync(path.join(EDITS_DIR, 'older', key), '');
  assert.equal((await put(rec(1))).status, 200);
  assert.deepEqual((await get()).body, { state: 'found', record: rec(1), older: 0 }, 'the edits themselves are there');
  writeFileSync(file(), '{');
  assert.equal((await get()).status, 500);
  assert.equal((await get('', '/older')).status, 500);
});

test('a full disk leaves the last saved version, and says so', async () => {
  await put(rec(1));
  const r = await failing('open', 'ENOSPC', () => true, () => put(rec(2), '&keep=1'));
  assert.deepEqual(r, { status: 500, body: { error: `The disk is full. There is no room left for ${EDITS_DIR}.` } });
  assert.deepEqual(onDisk(), rec(1));
  assert.ok(!readdirSync(EDITS_DIR).some((x) => x.endsWith('.tmp')));
  // room for one more file only: the edits go first, the older copy has to wait
  assert.equal((await failing('open', 'ENOSPC', (call) => call === 2, () => put(rec(2), '&keep=1'))).status, 200);
  assert.deepEqual(onDisk(), rec(2));
  assert.deepEqual(older(), []);
  // and the version before the next change is kept again
  await put(rec(3));
  assert.deepEqual(older(), ['2026-12-26-100200-000.json']);
});

test('a file that another program holds, or that is write-protected, is named for what it is', async () => {
  await put(rec(1));
  // (what Windows answers when the new file is to take the place of one that is open somewhere)
  const real = fs.promises.rename, wait = Date.now();
  fs.promises.rename = () => Promise.reject(Object.assign(new Error('EPERM: operation not permitted, rename'), { code: 'EPERM', syscall: 'rename' }));
  try {
    assert.deepEqual(await put(rec(2)), { status: 500, body: { error: 'Another program is using the file they are saved in. If this stays, close that program.' } });
    assert.ok(Date.now() - wait > 4000, 'it was given time to let go');
    chmodSync(file(), 0o444);
    assert.equal((await put(rec(2))).body.error, `Windows does not let the program write to ${EDITS_DIR}.`);
  } finally {
    fs.promises.rename = real;
    chmodSync(file(), 0o666);
  }
  assert.deepEqual(onDisk(), rec(1));
});

test('the save that was sent last wins, also when the one before it is still arriving', async () => {
  await put(rec(1));
  const slow = JSON.stringify(rec(2));
  const first = http.request(url(), { method: 'PUT', headers: { 'Content-Type': 'application/json', 'Content-Length': slow.length } });
  const done = new Promise<number>((resolve, reject) => { first.on('response', (m) => { m.resume(); resolve(m.statusCode ?? 0); }); first.on('error', reject); });
  first.write(slow.slice(0, 20));
  await new Promise((r) => { setTimeout(r, 60); });
  const second = put(rec(3));
  await new Promise((r) => { setTimeout(r, 60); });
  first.end(slow.slice(20));
  assert.equal(await done, 200);
  assert.equal((await second).status, 200);
  assert.deepEqual(onDisk(), rec(3));
});

test('a request that breaks off changes nothing and holds nothing up', async () => {
  await put(rec(1));
  const cut = http.request(url(), { method: 'PUT', headers: { 'Content-Type': 'application/json', 'Content-Length': 5000 } });
  cut.on('error', () => {});
  cut.write('{"version":7,"movie":');
  await new Promise((r) => { setTimeout(r, 60); });
  cut.destroy();
  assert.equal((await put(rec(4))).status, 200);
  assert.deepEqual(onDisk(), rec(4));
});

// ---------------------------------------------------------------- before much of the work is taken away

interface Work { version: number; savedAt: string; movie: { items: Item[]; markers: unknown[] }; manual: object[]; trims: object; drafts: object; discarded: string[] }
interface Item { id: string; clipId: string; start: number; end: number; effects: object[]; transitionIn: string }
/** A person at work: the clock goes on by `minutes`, then `change` is saved. */
function worker() {
  let at = Date.UTC(2026, 11, 26, 18), id = 0;
  const now: Work = { version: 7, savedAt: '', movie: { items: [], markers: [] }, manual: [], trims: {}, drafts: {}, discarded: [] };
  const item = (clipId: string, over: Partial<Item> = {}): Item => ({ id: `it-${++id}`, clipId, start: 10, end: 20, effects: [], transitionIn: 'cut', ...over });
  const save = async (minutes: number, change: (w: Work) => void, code = 200, extra = ''): Promise<Answer> => {
    at += Math.round(minutes * 60_000);
    change(now);
    now.savedAt = new Date(at).toISOString();
    const real = Date.now;
    Date.now = () => at;
    try {
      const r = await put(now, extra);
      assert.equal(r.status, code, JSON.stringify(r.body));
      return r;
    } finally { Date.now = real; }
  };
  return {
    now, item, save,
    add: (minutes: number, ...clips: string[]) => save(minutes, (w) => { w.movie.items.push(...clips.map((c) => item(c))); }),
    take: (minutes: number, ...clips: string[]) => save(minutes, (w) => { w.movie.items = w.movie.items.filter((it) => !clips.includes(it.clipId)); }),
  };
}
/** The clips in the movie of every earlier version, the oldest first; `full`: only of the ones that were kept before
 *  much was taken away. */
const movies = (full = false) => older().filter((f) => !full || f.endsWith('-full.json'))
  .map((f) => (JSON.parse(readFileSync(path.join(EDITS_DIR, 'older', key, f), 'utf8')) as Work).movie.items.map((it) => it?.clipId).join(''));
/** The program is closed and started again: a server that knows nothing of what was done before. */
let started = 0;
async function startAgain(): Promise<void> {
  const { editsRoutes } = await import(`../server/edits.ts?start=${++started}`) as typeof import('../server/edits.ts');
  const mine = key;
  server.removeAllListeners('request');
  server.on('request', (req, res) => {
    const u = new URL(req.url ?? '/', 'http://x');
    void (u.searchParams.get('key') === mine ? editsRoutes(req, res, u) : handleApi(req, res));
  });
}

test('clips kept for nine minutes and then all taken off: the full movie is an earlier version', async () => {
  const w = worker();
  await w.add(0, 'a');
  await w.add(3, 'b');
  await w.add(3, 'c');
  assert.deepEqual(movies(), []);
  await w.take(3, 'a', 'b', 'c');
  assert.deepEqual(movies(), ['abc']);
  // he goes on with other clips: the empty movie in between is not worth a version
  await w.add(3, 'd');
  await w.add(8, 'e');
  assert.deepEqual(movies(), ['abc'], 'three minutes after the last one that was kept');
});

test('the same when they go one by one, in one version and not in one for each clip', async () => {
  for (const all of ['ab', 'abc', 'abcdefghij', 'abcdefghijklmnopqrstuvwxyz']) {
    key = (++n).toString(16).padStart(32, '0');
    const w = worker();
    for (const c of all) await w.add(0.1, c);
    for (const c of all) await w.take(0.1, c);
    assert.deepEqual(movies(), [all]);
    assert.deepEqual(onDisk().movie.items, []);
  }
});

test('a clip that was trimmed or added while the others went is not lost either, and there are two versions at most', async () => {
  const w = worker();
  for (const c of 'abcdefgh') await w.add(0.1, c);
  for (const c of 'abcde') await w.take(0.1, c);
  assert.deepEqual(movies(), ['abcdefgh']);
  await w.save(0.1, (x) => { x.movie.items[0].start = 12; x.movie.items.push(w.item('x')); });
  for (const c of 'fghx') await w.take(0.1, c);
  assert.deepEqual(movies(), ['abcdefgh', 'fghx']);
});

/** The clips of the movie in another order. */
const ordered = (order: string) => (x: Work): void => { x.movie.items = [...order].map((c) => x.movie.items.find((it) => it.clipId === c)!); };

test('a movie that was a clip fuller for a moment, and was then put in order and cut: the finished one is kept too', async () => {
  const ways: [string, string, (w: ReturnType<typeof worker>) => Promise<unknown>][] = [
    ['put in order', 'fcbea', async (w) => { await w.take(0.2, 'd'); await w.save(1, ordered('fcbea')); }],
    ['cut', 'abcef', async (w) => { await w.take(0.2, 'd'); for (let i = 0; i < 5; i++) await w.save(0.5, (x) => { x.movie.items[i].end = 17; }); }],
    ['two off, one of them after some work, another one on', 'dabcx', async (w) => { await w.take(0.2, 'e'); await w.save(1, ordered('dabcf')); await w.take(0.2, 'f'); await w.add(1, 'x'); }],
    ['three changed for two', 'defxy', async (w) => { for (const c of 'abc') await w.take(0.1, c); for (const c of 'xy') await w.add(1, c); }],
    ['an effect', 'abcef', async (w) => { await w.take(0.2, 'd'); await w.save(1, (x) => { x.movie.items[0].effects = [{ id: 'e', type: 'xray', start: 11, end: 12 }]; }); }],
  ];
  const ends: [string, (w: ReturnType<typeof worker>, all: string) => Promise<unknown>][] = [
    ['at once', (w, all) => w.take(0.1, ...all)], ['one by one', async (w, all) => { for (const c of all) await w.take(0.1, c); }],
    // (each clip is marked as thrown away then)
    ['thrown away', async (w, all) => { for (const c of all) await w.save(0.1, (x) => { x.movie.items = x.movie.items.filter((it) => it.clipId !== c); x.discarded.push(c); }); }],
  ];
  for (const [how, last, work] of ways) {
    for (const [end, empty] of ends) {
      key = (++n).toString(16).padStart(32, '0');
      const w = worker();
      for (const c of 'abcdef') await w.add(0.1, c);
      await work(w);
      const finished = structuredClone(w.now.movie.items);
      await empty(w, last);
      assert.deepEqual(movies(), ['abcdef', last], `${how}, ${end}`);
      const kept = JSON.parse(readFileSync(path.join(EDITS_DIR, 'older', key, older()[1]), 'utf8')) as Work;
      assert.deepEqual(kept.movie.items, finished, `${how}, ${end}: as it was at last`);
    }
  }
});

test('a movie that was finished by taking clips and pieces off is kept as well, when it stood for a while', async () => {
  const finish = async (stood: number, more: (w: ReturnType<typeof worker>) => Promise<unknown> = async () => {}) => {
    key = (++n).toString(16).padStart(32, '0');
    const w = worker();
    for (const c of 'abcdefgh') await w.add(0.1, c);
    for (const c of 'bdf') await w.take(0.4, c);
    await more(w);
    await w.take(stood, ...'aceg');
    await w.take(0.1, 'h');
    return movies();
  };
  assert.deepEqual(await finish(2), ['abcdefgh', 'acegh']);
  assert.deepEqual(await finish(0.4), ['abcdefgh'], 'one that is gone again at once is a step on the way');
  // the pause was before the last clip was taken off
  assert.deepEqual(await finish(0.1, (w) => w.take(2, 'h').then(() => w.add(0.1, 'h'))), ['abcdefgh', 'acegh']);
  // a clip in many pieces, and the ones that are not wanted are deleted
  key = (++n).toString(16).padStart(32, '0');
  const w = worker(), pieces = (some: number[]) => (x: Work) => { x.movie.items = some.map((k) => w.item('a', { start: k, end: k + 1 })); };
  for (let i = 1; i <= 10; i++) await w.save(0.1, pieces(Array.from({ length: i }, (_, k) => k)));
  for (const some of [[0, 2, 3, 4, 5, 6, 7, 8, 9], [0, 2, 4, 5, 6, 7, 8, 9], [0, 2, 4, 6, 7, 8, 9], [0, 2, 4, 6, 8, 9], [0, 2, 4, 6, 8]]) await w.save(0.3, pieces(some));
  await w.save(3, pieces([]));
  assert.deepEqual(movies(), ['a'.repeat(10), 'a'.repeat(5)]);
  // one clip every two minutes: each state stood for a while, and it is still not a version for each
  key = (++n).toString(16).padStart(32, '0');
  const v = worker();
  for (const c of 'abcdefghij') await v.add(0.1, c);
  for (const c of 'abcdefghij') await v.take(2, c);
  assert.ok(movies(true).length <= 3 && movies().length <= 5, `${movies()}`);
  assert.equal(movies()[0], 'abcdefghij');
});

test('the order of the clips alone is work too', async () => {
  const w = worker();
  for (const c of 'abcdef') await w.add(0.1, c);
  // the ordinary version after ten minutes has the same clips
  await w.save(10, ordered('fabcde'));
  for (const order of ['feabcd', 'fedcba']) await w.save(1, ordered(order));
  assert.deepEqual(movies(), ['abcdef']);
  for (const c of 'fedcba') await w.take(0.1, c);
  assert.deepEqual(movies(), ['abcdef', 'fedcba']);
  // what is left of a movie when clips are taken off is no other order, also when they come back
  await w.add(0.1, 'f', 'd', 'c', 'a');
  await w.take(0.1, 'f', 'd', 'c', 'a');
  assert.equal(movies().length, 2);
});

test('a camera path that had more keys for a moment, and speeds: taken back step by step it is one version or two', async () => {
  const w = worker(), keys = (n: number, from = 0) => Array.from({ length: n }, (_, k) => ({ id: `k${k}`, time: from + k, fov: 90 }));
  const path_ = (k: ReturnType<typeof keys>, over = {}) => ({ effects: [{ id: 'p', type: 'camera', mode: 'path', start: k[0].time, end: k.at(-1)!.time, keys: k }], ...over });
  await w.add(0, 'a');
  for (let i = 1; i <= 16; i++) await w.save(0.1, (x) => { Object.assign(x.movie.items[0], path_(keys(i))); });
  await w.save(0.1, (x) => { Object.assign(x.movie.items[0], path_(keys(12))); });
  // four of the twelve keys are set anew
  const last = [...keys(8), ...keys(4, 50)];
  await w.save(1, (x) => { Object.assign(x.movie.items[0], path_(last, { speed: { points: [{ id: 's', time: 3, speed: 0.5 }], keepLength: true }, transitionIn: 'fade' })); });
  await w.save(0.1, (x) => { delete (x.movie.items[0] as { speed?: object }).speed; x.movie.items[0].transitionIn = 'cut'; });
  for (let i = 11; i > 0; i--) await w.save(0.1, (x) => { Object.assign(x.movie.items[0], path_(last.slice(0, i))); });
  const kept = older().map((f) => (JSON.parse(readFileSync(path.join(EDITS_DIR, 'older', key, f), 'utf8')) as Work).movie.items[0] as Item & { speed?: { points: object[] } });
  assert.deepEqual(kept.map((it) => [(it.effects[0] as { keys: object[] }).keys.length, it.speed?.points.length, it.transitionIn]), [[16, undefined, 'cut'], [12, 1, 'fade']]);
});

test('clips that were thrown away are work: brought back all at once or one by one, they are in an earlier version', async () => {
  const count = async (many: number, back: number, slowly: boolean, clips = '') => {
    key = (++n).toString(16).padStart(32, '0');
    const w = worker();
    if (clips) await w.add(0, ...clips);
    for (let i = 0; i < many; i++) await w.save(0.1, (x) => { x.discarded.push(`t${i}`); });
    for (let i = 0; i < (slowly ? back : 1); i++) await w.save(0.1, (x) => { x.discarded.splice(0, slowly ? 1 : back); });
    return ((await get('', '/older')).body as { others: number }[]).map((v) => v.others);
  };
  for (const slowly of [false, true]) {
    assert.deepEqual(await count(5, 5, slowly), [5], 'nothing is left');
    assert.deepEqual(await count(1, 1, slowly), [1]);
    assert.deepEqual(await count(12, 9, slowly, 'abc'), [12], 'and a movie is there all the time');
    assert.deepEqual(await count(4, 4, slowly, 'abc'), [], 'a few of them are no more than trying');
  }
});

test('across the ten minutes, and when the last clips go much later, it is still the fullest state that is kept', async () => {
  const w = worker();
  for (const c of 'abcdefghij') await w.add(0.5, c);
  // the ordinary version of these ten minutes has six of the ten
  for (const c of 'abcde') await w.take(1.2, c);
  assert.deepEqual(movies(), ['efghij']);
  for (const c of 'fghij') await w.take(7, c);
  assert.ok(movies().includes('abcdefghij'));
  assert.ok(movies().length <= 4, `${movies()}`);
});

test('the fullest state since the last version counts by itself, next to a fuller one from before', async () => {
  const w = worker();
  for (const c of 'abcdefghij') await w.add(0.1, c);
  await w.take(0.1, 'j');
  // the ordinary version has nine clips; then two others come, and two of the first go
  await w.add(10, 'x');
  await w.add(0.1, 'y');
  await w.take(0.1, 'a', 'x', 'y');
  await w.save(0.1, (x) => { x.movie.items[0].start = 12; });
  await w.take(0.1, ...'bcdefghi');
  assert.deepEqual([movies(), movies(true)], [['abcdefghi', 'abcdefghixy', 'bcdefghi'], ['abcdefghixy', 'bcdefghi']], 'one with eleven came after the one with ten');
  key = (++n).toString(16).padStart(32, '0');
  const v = worker();
  for (const c of 'abcdefghij') await v.add(0.1, c);
  await v.take(0.1, 'h', 'i', 'j');
  await v.add(10, 'x');
  await v.take(0.1, 'x');
  await v.save(0.1, (x) => { x.movie.items[0].start = 12; });
  await v.take(0.1, ...'abcdefg');
  assert.deepEqual([movies(), movies(true)], [['abcdefghij', 'abcdefg', 'abcdefgx', 'abcdefg'], ['abcdefghij', 'abcdefgx', 'abcdefg']]);
});

test('ordinary editing makes no versions of its own: clips come and go, effects are tried out', async () => {
  const w = worker();
  for (const c of 'abcd') await w.add(0.1, c);
  for (let i = 0; i < 40; i++) {
    await w.add(0.02, 'x', ...i % 3 ? [] : ['y']);
    await w.take(0.02, 'x', 'y');
    if (i % 4 === 0) { await w.take(0.02, 'b'); await w.add(0.02, 'b'); }
    await w.save(0.02, (x) => { x.movie.items[0].effects.push({ id: 'e', type: 'xray' }, { id: 'o', type: 'camera', keys: [{ id: 'k' }, { id: 'l' }] }); });
    await w.save(0.02, (x) => { x.movie.items[0].effects = []; });
    await w.save(0.02, (x) => { x.trims = { a: { start: 1, end: 2 } }; });
    await w.save(0.02, (x) => { x.trims = {}; });
  }
  assert.deepEqual(movies(), []);
});

test('trying clips out one after the other in an empty movie does not fill the earlier versions', async () => {
  const w = worker();
  for (let i = 0; i < 60; i++) {
    await w.add(0.05, `<${i}>`, ...i % 2 ? [`<${i}b>`] : []);
    await w.take(0.05, `<${i}>`, `<${i}b>`);
  }
  assert.ok(movies().length <= 6, `${movies()}`);
  // the same clips again and again are one state
  for (let i = 0; i < 60; i++) {
    await w.add(0.05, '<59>', '<59b>');
    await w.take(0.05, '<59>', '<59b>');
  }
  assert.ok(movies().length <= 7);
  // and a real movie that is emptied after that is kept all the same
  for (const c of 'abcdef') await w.add(0.05, c);
  await w.take(0.05, ...'abcdef');
  assert.equal(movies().at(-1), 'abcdef');
});

test('half an hour of trying things out pushes out neither the movie of yesterday nor the ordinary versions', async () => {
  const w = worker(), clips = (n: number, of_: string) => Array.from({ length: n }, (_, i) => `<${of_}${i}>`);
  // yesterday: a movie of twelve clips; today all of it is taken off
  await w.add(0, ...clips(12, 'y'));
  await startAgain();
  await w.take(600, ...clips(12, 'y'));
  const yesterday = clips(12, 'y').join('');
  assert.deepEqual([movies(), movies(true)], [[yesterday], []], 'an ordinary version, before the first change of the run');
  // a small movie that is cut for some minutes and taken off as well
  await w.add(0.1, ...'abcde');
  for (let i = 0; i < 5; i++) await w.save(0.5, (x) => { x.movie.items[i].start = 11; x.trims = { ...x.trims, [x.movie.items[i].clipId]: { start: 11, end: 20 } }; });
  await w.save(0.1, (x) => { x.movie.items = []; x.trims = {}; });
  assert.deepEqual(movies(true), ['abcde']);
  // clips are ticked by the dozen, looked at and taken off, again and again
  for (let i = 0; i < 60; i++) {
    if (i === 30) await startAgain();
    const some = clips(3 + (i * 7) % 17, `${i}.`);
    await w.add(0.2, ...some);
    await w.take(0.3, ...some);
    const now = movies(true);
    assert.ok(now.length <= FULL_NEWEST + FULL_LARGEST, `${now.length}`);
    assert.equal(movies().at(-1), some.join(''), 'the newest one is always there');
    assert.ok(now.includes('abcde') && movies().includes(yesterday), `try ${i}`);
  }
  assert.ok(movies().length - movies(true).length <= 5, 'and no more ordinary ones than the time allows');
  // they are listed and read like the others
  const list = (await get('', '/older')).body as { name: string; items: number }[];
  assert.equal(list.length, movies().length);
  assert.deepEqual((await get(`&name=${list[0].name}`, '/older')).body.movie.items.length, list[0].items);
});

test('the ordinary versions and the ones before much was taken away have places of their own', async () => {
  const w = worker();
  for (let i = 0; i < OLDER_KEPT + 5; i++) {
    await w.add(1, ...'abcdefgh', `<${i}>`);
    await w.save(10, (x) => { x.movie.items[0].start = 12; });
    await w.take(1, ...'abcdefgh', `<${i}>`);
  }
  assert.deepEqual([movies(true).length, movies().length], [FULL_NEWEST + FULL_LARGEST, FULL_NEWEST + FULL_LARGEST + OLDER_KEPT]);
  // of the ones with a clip or two only the newest stay
  key = (++n).toString(16).padStart(32, '0');
  const v = worker();
  await v.add(0, ...'abc');
  await v.take(0.1, ...'abc');
  for (const c of 'defghij') { await v.add(0.1, c); await v.take(0.1, c); }
  assert.deepEqual(movies(), ['abc', 'h', 'i', 'j']);
});

test('a state from before many larger ones is there when it is kept', async () => {
  const w = worker(), path_ = (n: number, from: number) => (x: Work) => { x.movie.items[0].effects = [{ id: 'p', type: 'camera', keys: Array.from({ length: n }, (_, k) => ({ time: from + k })) }]; };
  await w.add(0, 'a');
  await w.save(0.1, path_(12, 0));
  await w.save(0.1, path_(8, 50));
  const some = Array.from({ length: 20 }, (_, i) => `<${i}>`);
  for (let i = 0; i < FULL_NEWEST + FULL_LARGEST + 1; i++) {
    await w.save(0.1, (x) => { x.movie.items.push(...some.map((c) => w.item(c, { start: i }))); });
    await w.take(0.1, ...some);
  }
  await w.save(0.1, (x) => { x.movie.items[0].effects = []; });
  const keys = older().map((f) => ((JSON.parse(readFileSync(path.join(EDITS_DIR, 'older', key, f), 'utf8')) as Work).movie.items[0].effects[0] as { keys: object[] }).keys.length);
  assert.ok(keys.includes(12), `${keys}`);
});

test('nor do cuts and camera paths that are tried out in a small one', async () => {
  const w = worker(), pieces = (n: number, i: number) => Array.from({ length: n }, (_, k) => w.item('a', { start: 10 + k + i / 100, end: 11 + k + i / 100 }));
  await w.add(0, 'a');
  for (let i = 0; i < 30; i++) {
    for (const k of [2, 3, 4, 5, 1]) await w.save(0.05, (x) => { x.movie.items = pieces(k, i); });
    await w.save(0.05, (x) => { x.movie.items = [w.item('a', { effects: [{ id: 'p', type: 'camera', keys: Array.from({ length: 20 }, (_, k) => ({ id: `${k}`, time: k + i })) }] })]; });
    await w.save(0.05, (x) => { x.movie.items = [w.item('a')]; });
  }
  assert.ok(movies().length <= 11, `${movies().length} in ten minutes and a half`);
});

test('a movie that is made and emptied several times is there each time', async () => {
  const w = worker();
  for (const all of ['abcde', 'fghij', 'klmno', 'pqrst', 'uvwxy']) {
    for (const c of all) await w.add(0.1, c);
    for (const c of all) await w.take(0.1, c);
  }
  assert.deepEqual(movies(), ['abcde', 'fghij', 'klmno', 'pqrst', 'uvwxy']);
});

test('clips added, trimmed and edited count like the ones in the movie', async () => {
  const kinds: [string, (x: Work, n: number) => void][] = [
    ['added by hand', (x, i) => { x.manual = Array.from({ length: i }, (_, k) => ({ id: `m${k}`, start: k, end: k + 5 })); }],
    ['trimmed', (x, i) => { x.trims = Object.fromEntries(Array.from({ length: i }, (_, k) => [`t${k}`, { start: k, end: k + 5 }])); }],
    ['with an edit that waits', (x, i) => { x.drafts = Object.fromEntries(Array.from({ length: i }, (_, k) => [`d${k}`, [{ start: k, end: k + 5, effects: [] }]])); }],
    ['with an effect', (x, i) => { x.movie.items.forEach((it, k) => { it.effects = k < i ? [{ id: 'e', type: 'xray' }] : []; }); }],
  ];
  for (const [what, set] of kinds) {
    key = (++n).toString(16).padStart(32, '0');
    const w = worker();
    for (const c of 'abcdef') await w.add(0.1, c);
    for (const i of [1, 2, 3, 4, 5, 6, 5, 4, 3]) await w.save(0.1, (x) => set(x, i));
    assert.equal(older().length, 0, what);
    for (const i of [2, 1, 0]) await w.save(0.1, (x) => set(x, i));
    assert.equal(older().length, 1, what);
    const kept = JSON.parse(readFileSync(path.join(EDITS_DIR, 'older', key, older()[0]), 'utf8')) as Work;
    assert.equal([kept.manual.length, Object.keys(kept.trims).length, Object.keys(kept.drafts).length, kept.movie.items.filter((it) => it.effects.length).length].reduce((a, b) => a + b), 6, what);
  }
});

test('one clip with a long edit that is made raw again', async () => {
  const w = worker(), key_ = (i: number) => ({ id: `k${i}`, time: i, origin: [i, 0, 0] });
  await w.add(0, 'a', 'b');
  for (let i = 1; i <= 12; i++) await w.save(0.2, (x) => { x.movie.items[0].effects = [{ id: 'path', type: 'camera', mode: 'path', keys: Array.from({ length: i }, (_, k) => key_(k)) }]; });
  assert.deepEqual(movies(), []);
  await w.save(0.2, (x) => { x.movie.items[0].effects = []; });
  assert.deepEqual(movies(), ['ab']);
  assert.equal((JSON.parse(readFileSync(path.join(EDITS_DIR, 'older', key, older()[0]), 'utf8')) as { movie: { items: { effects: { keys: unknown[] }[] }[] } }).movie.items[0].effects[0].keys.length, 12);
});

test('clips that go while the work on another one grows are not lost', async () => {
  const w = worker();
  for (const c of 'abcdefghij') await w.add(0.1, c);
  for (const [i, c] of [...'bcdefgh'].entries()) {
    await w.save(0.1, (x) => { x.movie.items[0].effects = [{ id: 'path', type: 'camera', keys: Array.from({ length: 5 * (i + 1) }, (_, k) => ({ id: `${k}` })) }]; });
    await w.take(0.1, c);
  }
  assert.ok(movies().some((m) => m.length === 10));
  assert.ok(movies().length <= 2);
});

test('an edit that only moves to wait with its clip is not taken away, the movie is', async () => {
  const w = worker();
  for (const c of 'abcdef') await w.add(0.1, c);
  await w.save(0.1, (x) => { for (const it of x.movie.items) it.effects = [{ id: it.id, type: 'xray' }]; });
  await w.save(0.1, (x) => { x.drafts = Object.fromEntries(x.movie.items.map(({ clipId, transitionIn: _, ...it }) => [clipId, [it]])); x.movie.items = []; });
  assert.deepEqual(movies(), ['abcdef']);
  // ticked again and taken off again: the same work
  for (let i = 0; i < 5; i++) {
    const { drafts } = structuredClone(w.now);
    await w.save(0.1, (x) => { x.movie.items = Object.entries(drafts).map(([clipId, [it]]) => ({ ...it as Item, clipId, transitionIn: 'cut' })); x.drafts = {}; });
    await w.save(0.1, (x) => { x.drafts = drafts; x.movie.items = []; });
  }
  assert.deepEqual(movies(), ['abcdef']);
});

test('the program is closed in between: what is in the file then counts as the fullest', async () => {
  const w = worker();
  for (const c of 'abcdefgh') await w.add(0.1, c);
  for (const c of 'ab') await w.take(0.1, c);
  assert.deepEqual(movies(), []);
  await startAgain();
  for (const c of 'cdefgh') await w.take(0.1, c);
  assert.deepEqual(movies(), ['cdefgh']);
  // and nothing was made of an empty movie at the next start
  await startAgain();
  await w.add(1, 'x');
  await w.add(1, 'y');
  assert.deepEqual(movies(), ['cdefgh']);
});

test('no room for the fullest state: it is not given up for the little that is left', async () => {
  const w = worker();
  for (const c of 'abcdef') await w.add(0.1, c);
  const full = onDisk();
  // the copy cannot be made
  const olderOnly = (_: number, f: string) => f.includes(`${path.sep}older${path.sep}`);
  const r = await failing('open', 'ENOSPC', olderOnly, () => w.save(0.1, (x) => { x.movie.items = []; }, 500));
  assert.equal(r.body.error, `The disk is full. There is no room left for ${EDITS_DIR}.`);
  assert.deepEqual(onDisk(), full);
  // the copy takes the last room
  await failing('open', 'ENOSPC', (_, f) => !f.includes(`${path.sep}older${path.sep}`), () => w.save(0.1, () => {}, 500));
  assert.deepEqual([onDisk(), movies()], [full, ['abcdef']]);
  // room again
  await w.save(0.1, () => {});
  assert.deepEqual([onDisk().movie.items, movies()], [[], ['abcdef']]);
  // also when it is the first change of a run, which would keep that version anyway
  key = (++n).toString(16).padStart(32, '0');
  const v = worker();
  for (const c of 'abcdef') await v.add(0.1, c);
  await startAgain();
  await failing('open', 'ENOSPC', (_, f) => !f.includes(`${path.sep}older${path.sep}`), () => v.save(0.1, (x) => { x.movie.items = []; }, 500));
  assert.deepEqual([onDisk().movie.items.length, movies()], [6, ['abcdef']]);
  // a clip less is saved without the copy, and the copy is made up for when the others go
  key = (++n).toString(16).padStart(32, '0');
  const u = worker();
  for (const c of 'abcdef') await u.add(0.1, c);
  await startAgain();
  await failing('open', 'EACCES', olderOnly, () => u.take(0.1, 'f'));
  assert.deepEqual([onDisk().movie.items.length, movies()], [5, []]);
  await u.take(0.1, ...'abcde');
  assert.equal(movies()[0], 'abcdef');
  // the same when the copy could be made, and had to go again for the edits themselves
  key = (++n).toString(16).padStart(32, '0');
  const t = worker();
  for (const c of 'abcdef') await t.add(0.1, c);
  await startAgain();
  let tries = 0;
  await failing('open', 'ENOSPC', (_, f) => !olderOnly(0, f) && ++tries === 1, () => t.take(0.1, 'f'));
  assert.deepEqual([onDisk().movie.items.length, movies()], [5, []]);
  await t.take(0.1, ...'abcde');
  assert.equal(movies()[0], 'abcdef');
});

test('a state that is kept late stays, although twenty newer ones are there', async () => {
  const w = worker();
  for (const c of 'abcdefghij') await w.add(0.1, c);
  await w.take(0.1, 'a');
  // nine clips for hours, with a version every ten minutes
  for (let i = 0; i < OLDER_KEPT + 2; i++) await w.save(10.1, (x) => { x.movie.items[0].start = i; });
  assert.equal(movies().length, OLDER_KEPT);
  for (const c of 'bcdefg') await w.take(0.1, c);
  assert.ok(movies().includes('abcdefghij'));
  // also when the next ones come
  for (let i = 0; i < 3; i++) await w.save(10.1, (x) => { x.movie.items[0].start = 100 + i; });
  assert.ok(movies().includes('abcdefghij'));
});

test('an earlier version that another program holds for a moment is not deleted to make room', async () => {
  const w = worker();
  await w.add(0, 'a');
  await send('POST', { version: 6, fileName: 'match.dem', movie: { items: [{ clipId: 'z' }] } }, '', '/older');
  const found = older()[0];
  // (it was found long ago)
  const long = '2026-01-01-000000-000.json';
  await fs.promises.rename(path.join(EDITS_DIR, 'older', key, found), path.join(EDITS_DIR, 'older', key, long));
  await failing('readFile', 'EBUSY', (_, f) => f.endsWith(long), async () => {
    for (let i = 0; i < OLDER_KEPT + 3; i++) await w.save(11, (x) => { x.movie.items[0].start = i; });
  });
  assert.equal(older()[0], long);
  assert.equal(older().length, OLDER_KEPT + 1);
});

test('junk in a record is counted as nothing', async () => {
  const w = worker();
  for (const c of 'abcd') await w.add(0.1, c);
  const junk = { movie: { items: [null, 5, { clipId: 7 }], markers: 'x' }, manual: [null, 'x'], trims: [1], drafts: { a: null, b: [null, 5, { effects: 'x', speed: { points: 4 } }] }, discarded: {} };
  await w.save(0.1, (x) => { Object.assign(x, junk); });
  await w.save(0.1, (x) => { Object.assign(x, { movie: 5, manual: 'x', trims: null, drafts: 7 }); });
  await w.save(0.1, (x) => { Object.assign(x, { movie: { items: [] } }); });
  assert.equal(movies().includes('abcd'), true);
});

test('many saves at once leave the last one whole', async () => {
  await Promise.all(Array.from({ length: 12 }, (_, i) => put(rec(i + 1))));
  await editsSettled();
  assert.ok(onDisk().movie.items.length >= 1);
  assert.equal((await get()).body.state, 'found');
});

test('versions found elsewhere are added to the older ones, each once', async () => {
  await put(rec(9));
  const old = { version: 6, fileName: 'match.dem', movie: { items: [{ clipId: 'a' }, { clipId: 'a' }, { clipId: 'b' }] } };
  assert.equal((await send('POST', old, '', '/older')).body.older, 1);
  assert.equal((await send('POST', old, '', '/older')).body.older, 1, 'sent again after an answer got lost');
  assert.equal((await send('POST', { ...old, fileName: 'other.dem' }, '', '/older')).body.older, 2);
  const list = (await get('', '/older')).body as { date: string | null; items: number; clips: number }[];
  assert.deepEqual(list.map((o) => [o.date, o.items, o.clips]), [[null, 3, 2], [null, 3, 2]]);
  for (const { found } of list as unknown as { found: string }[]) assert.ok(Math.abs(Date.now() - Date.parse(found)) < 60_000, `it says when it was found: ${found}`);
  assert.deepEqual(onDisk(), rec(9), 'the edits themselves stay');
});

test('the demos that were short when they were edited are listed', async () => {
  const h = key;
  key = `${h}-4711`;
  await put(rec(1));
  await put(rec(2), '&keep=1');
  writeFileSync(file(), 'x');
  await get();
  key = `${h}-815`;
  await put(rec(1));
  key = h;
  await put(rec(1));
  const keys = await (await fetch(`${base}/api/edits/keys`)).json() as string[];
  assert.deepEqual(keys.filter((k) => k.startsWith(h)), [`${h}-815`], 'only short keys, and only ones with a file');
});
