// Safe writes, renames that wait, damaged files, lists that wait for a file that is held, and plain error
// sentences (server/files.ts).
//   node test/files.test.ts
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import fs, { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EntryFile, heldByAnother, makeFolder, plainFileError, readJsonFile, renameWithRetry, writeFileSafely, writeJsonFile } from '../server/files.ts';
import { tidy } from './tidy.ts';

const dir = mkdtempSync(path.join(os.tmpdir(), 'kzds-files-test-'));
after(() => tidy(dir));

const fail = (code: string): NodeJS.ErrnoException => Object.assign(new Error(`${code}: made up, rename 'a' -> 'b'`), { code });

let calls = 0;
/** Runs `fn` while fs.promises[name] fails with `code` the first `times` times; `calls` counts them. */
async function failing(name: 'rename' | 'open', code: string, times: number, fn: () => Promise<void>): Promise<void> {
  const real = fs.promises[name];
  calls = 0;
  (fs.promises as Record<string, unknown>)[name] = (...a: unknown[]) => {
    calls++;
    return calls <= times ? Promise.reject(fail(code)) : (real as (...x: unknown[]) => Promise<unknown>)(...a);
  };
  try { await fn(); } finally { (fs.promises as Record<string, unknown>)[name] = real; }
}

test('a file that is held for a moment is renamed as soon as it is let go', async () => {
  const from = path.join(dir, 'a.part'), to = path.join(dir, 'a.mp4');
  writeFileSync(from, 'video');
  await failing('rename', 'EBUSY', 3, () => renameWithRetry(from, to, 5_000));
  assert.equal(calls, 4);
  assert.equal(readFileSync(to, 'utf8'), 'video');
});

test('a file that stays held is given up after the wait, and still there', async () => {
  const from = path.join(dir, 'b.part');
  writeFileSync(from, 'video');
  await assert.rejects(failing('rename', 'EPERM', 1e9, () => renameWithRetry(from, path.join(dir, 'b.mp4'), 200)), /EPERM/);
  assert.equal(readFileSync(from, 'utf8'), 'video');
});

test('another error is not tried again', async () => {
  await assert.rejects(failing('rename', 'ENOENT', 1e9, () => renameWithRetry('x', 'y', 5_000)), /ENOENT/);
  assert.equal(calls, 1);
});

test('a safe write replaces the file and leaves nothing beside it', async () => {
  const file = path.join(dir, 'sub', 'settings.json');
  await writeJsonFile(file, { a: 1 });
  await writeJsonFile(file, { a: 2 });
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { a: 2 });
  assert.deepEqual(readdirSync(path.dirname(file)), ['settings.json']);
});

test('a folder is made when it is not there; the top of a drive is one that is', async () => {
  await makeFolder(path.join(dir, 'one', 'two'));
  assert.ok(existsSync(path.join(dir, 'one', 'two')));
  // Windows answers "operation not permitted" here
  await makeFolder(path.parse(dir).root);
  writeFileSync(path.join(dir, 'a file'), 'x');
  await assert.rejects(makeFolder(path.join(dir, 'a file')), /EEXIST/);
  await assert.rejects(makeFolder(path.join(dir, 'a file', 'sub')), /ENOTDIR|ENOENT/);
});

test('a write that fails leaves the old file as it was', async () => {
  const file = path.join(dir, 'keep.json');
  await writeFileSafely(file, 'old');
  await assert.rejects(failing('rename', 'EPERM', 1e9, () => writeFileSafely(file, 'new', 100)), /EPERM/);
  await assert.rejects(failing('open', 'ENOSPC', 1e9, () => writeFileSafely(file, 'new', 100)), /ENOSPC/);
  assert.equal(readFileSync(file, 'utf8'), 'old');
  assert.ok(!readdirSync(dir).some((n) => n.endsWith('.tmp')));
});

test('two writes of one file at the same time leave one whole file', async () => {
  const file = path.join(dir, 'race.json');
  const big = (c: string) => ({ text: c.repeat(200_000) });
  await Promise.all([writeJsonFile(file, big('a')), writeJsonFile(file, big('b')), writeJsonFile(file, big('c'))]);
  const got = JSON.parse(readFileSync(file, 'utf8')) as { text: string };
  assert.equal(got.text.length, 200_000);
  assert.equal(new Set(got.text).size, 1);
});

test('reading tells apart: found, none, damaged and failed', async () => {
  const file = path.join(dir, 'read.json');
  assert.deepEqual(await readJsonFile(file), { kind: 'none' });
  writeFileSync(file, '{"a":1}');
  assert.deepEqual(await readJsonFile(file), { kind: 'found', value: { a: 1 } });
  for (const bad of ['', '{"a":', 'null', '\0\0\0\0', '7']) {
    writeFileSync(file, bad);
    const r = await readJsonFile(file);
    assert.equal(r.kind, 'damaged', JSON.stringify(bad));
    assert.equal(readFileSync(path.join(dir, 'read.damaged.json'), 'utf8'), bad);
    assert.equal(existsSync(file), false);
  }
  assert.equal((await readJsonFile(dir)).kind, 'failed');
});

test('a byte order mark that an editor left does not make a file damaged', async () => {
  const file = path.join(dir, 'mark.json');
  writeFileSync(file, '\ufeff{"a":1}');
  assert.deepEqual(await readJsonFile(file), { kind: 'found', value: { a: 1 } });
});

/** While `held.on` is set, nobody can read or replace `file`: what Windows does for a backup program. */
function hold(t: { after: (f: () => void) => void }, file: string): { on: boolean } {
  const held = { on: true };
  const { readFile, rename } = fs.promises;
  const busy = (syscall: string) => Promise.reject(Object.assign(new Error(`EBUSY: resource busy or locked, ${syscall}`), { code: syscall === 'open' ? 'EBUSY' : 'EPERM', syscall }));
  fs.promises.readFile = ((f: string, ...a: []) => (held.on && f === file ? busy('open') : readFile(f, ...a))) as typeof readFile;
  fs.promises.rename = ((a: string, b: string) => (held.on && (a === file || b === file) ? busy('rename') : rename(a, b))) as typeof rename;
  t.after(() => { Object.assign(fs.promises, { readFile, rename }); });
  return held;
}
const wait = (ms: number) => new Promise<void>((r) => { setTimeout(r, ms); });

test('a list that another program holds loses nothing, and the new entry is written once it is free', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const file = path.join(dir, 'list.json'), old = { a: 'one', b: 'two' };
  writeFileSync(file, JSON.stringify(old));
  const list = new EntryFile<string>(file, 60);
  assert.deepEqual(await list.entries(), old);
  const held = hold(t, file);
  await list.change((all) => { all.c = 'three'; return true; });
  await list.change((all) => { delete all.a; return true; });
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), old, 'nothing was written');
  assert.deepEqual(await list.entries(), { b: 'two', c: 'three' }, 'but it counts already');
  held.on = false;
  for (let i = 0; i < 50 && !readFileSync(file, 'utf8').includes('three'); i++) await wait(20);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { b: 'two', c: 'three' });
});

test('a list that is held from the start: the first entry of this run does not replace the old ones', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const file = path.join(dir, 'list2.json');
  writeFileSync(file, '{"a":"one"}');
  const held = hold(t, file), list = new EntryFile<string>(file, 60_000);
  await list.change((all) => { all.b = 'two'; return true; });
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { a: 'one' });
  held.on = false;
  // the next look at it writes what waits
  assert.deepEqual(await list.entries(), { a: 'one', b: 'two' });
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { a: 'one', b: 'two' });
});

test('a list on a full disk keeps the old file and tries again', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const file = path.join(dir, 'list3.json');
  writeFileSync(file, '{"a":"one"}');
  const list = new EntryFile<string>(file, 60_000);
  await failing('open', 'ENOSPC', 1e9, () => list.change((all) => { all.b = 'two'; return true; }));
  assert.equal(readFileSync(file, 'utf8'), '{"a":"one"}');
  await list.change(() => false);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { a: 'one', b: 'two' });
});

test('a list that cannot be written, a read-only one for example, holds nothing up: it is tried once each time', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const file = path.join(dir, 'list5.json'), { rename } = fs.promises;
  let tries = 0, refused = true;
  fs.promises.rename = ((a: string, b: string) => { if (b !== file) return rename(a, b); tries++; return refused ? Promise.reject(Object.assign(new Error('EPERM: operation not permitted, rename'), { code: 'EPERM', syscall: 'rename' })) : rename(a, b); }) as typeof rename;
  t.after(() => { fs.promises.rename = rename; });
  const list = new EntryFile<string>(file, 60_000);
  await list.change((all) => { all.a = 'one'; return true; });
  // (the first time a program can have it open for a moment only)
  assert.ok(tries > 3, `${tries}`);
  tries = 0;
  const t0 = Date.now();
  for (let i = 0; i < 10; i++) await list.entries();
  assert.deepEqual([tries, await list.entries()], [10, { a: 'one' }]);
  // (waiting 5 s each time, as at first, would take 50; the eleven writes alone can take some seconds on a slow disk)
  assert.ok(Date.now() - t0 < 20_000, `${Date.now() - t0} ms`);
  refused = false;
  await list.change((all) => { all.b = 'two'; return true; });
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { a: 'one', b: 'two' });
});

test('changes of a list at the same moment all arrive, a damaged list is put aside, and it can be cleared', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const file = path.join(dir, 'list4.json'), list = new EntryFile<number>(file);
  await Promise.all(Array.from({ length: 10 }, (_, i) => list.change((all) => { all[`n${i}`] = i; return true; })));
  assert.equal(Object.keys(JSON.parse(readFileSync(file, 'utf8')) as object).length, 10);
  // and those that begin while an earlier one is being written
  const more: Promise<void>[] = [];
  for (let i = 10; i < 20; i++) { more.push(list.change((all) => { all[`n${i}`] = i; return true; })); await wait(i % 3); }
  await Promise.all(more);
  assert.equal(Object.keys(JSON.parse(readFileSync(file, 'utf8')) as object).length, 20);
  for (const bad of ['{"n1": 1', '[1, 2]']) {
    writeFileSync(file, bad);
    assert.equal(Object.keys(await list.entries()).length, 20, 'what was known is not lost with it');
    assert.equal(readFileSync(path.join(dir, 'list4.damaged.json'), 'utf8'), bad);
    assert.equal(Object.keys(JSON.parse(readFileSync(file, 'utf8')) as object).length, 20);
  }
  await list.clear();
  assert.deepEqual([existsSync(file), await list.entries()], [false, {}]);
});

test('which errors say that another program has the file', () => {
  const err = (code: string, syscall: string) => Object.assign(new Error(code), { code, syscall });
  assert.deepEqual([err('EBUSY', 'open'), err('EPERM', 'rename'), err('EACCES', 'rename'), err('EPERM', 'open'), err('ENOSPC', 'rename'), null].map(heldByAnother), [true, true, true, false, false, false]);
});

test('errors are said in words, without codes', () => {
  assert.equal(plainFileError(fail('ENOSPC'), 'D:\\Videos'), 'The disk is full. There is no room left for D:\\Videos.');
  assert.equal(plainFileError(fail('EPERM'), 'D:\\Videos'), 'Windows does not let the program write to D:\\Videos.');
  assert.equal(plainFileError(fail('ENOENT'), 'Q:\\Videos'), 'Q:\\Videos is not there. Is the drive connected?');
  // a drive that is not ready, a write to one that was pulled out, a PC on the network that is off
  for (const code of ['UNKNOWN', 'EBADF', 'ECONNRESET', 'ETIMEDOUT']) assert.equal(plainFileError(fail(code), 'D:\\Videos'), 'D:\\Videos cannot be reached. Is the drive connected?', code);
  assert.equal(plainFileError(fail('EWHATEVER'), 'x.mp4'), 'x.mp4: made up.');
  for (const c of ['ENOSPC', 'EACCES', 'EROFS', 'EBUSY', 'ENOENT', 'EIO', 'EMFILE', 'EXYZ']) assert.doesNotMatch(plainFileError(fail(c), 'here'), /\bE[A-Z]{2,}\b/);
});

test('a rename that waits for another program ends when it is told to, and does not go on afterwards', async () => {
  const from = path.join(dir, 'c.part'), to = path.join(dir, 'c.mp4'), stop = new AbortController(), t0 = Date.now();
  writeFileSync(from, 'video');
  setTimeout(() => stop.abort(), 100);
  await assert.rejects(failing('rename', 'EBUSY', 1e9, () => renameWithRetry(from, to, 15_000, stop.signal)), /EBUSY/);
  assert.ok(Date.now() - t0 < 10_000, `${Date.now() - t0} ms`);
  // (nobody holds it any more)
  await new Promise((r) => { setTimeout(r, 300); });
  assert.deepEqual([existsSync(from), existsSync(to)], [true, false]);
});
