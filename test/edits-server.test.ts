// The files with the saved edits (server/edits.ts) through the real local API, on a throwaway data
// folder.  node test/edits-server.test.ts
import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import fs, { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';

const dataDir = mkdtempSync(path.join(os.tmpdir(), 'kzds-edits-test-'));
process.env.KZDS_DATA_DIR = dataDir;
const { handleApi } = await import('../server/api.ts');
const { EDITS_DIR, KEEP_EVERY_MS, OLDER_KEPT, editsSettled } = await import('../server/edits.ts');

const server = http.createServer((req, res) => { void handleApi(req, res); });
let base = '';
before(async () => {
  await new Promise<void>((r) => { server.listen(0, '127.0.0.1', r); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  server.closeAllConnections();
  await new Promise((r) => { server.close(r); });
  rmSync(dataDir, { recursive: true, force: true });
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
