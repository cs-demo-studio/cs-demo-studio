// Safe writes, renames that wait, damaged files and plain error sentences (server/files.ts).
//   node test/files.test.ts
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import fs, { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { plainFileError, readJsonFile, renameWithRetry, writeFileSafely, writeJsonFile } from '../server/files.ts';

const dir = mkdtempSync(path.join(os.tmpdir(), 'kzds-files-test-'));
after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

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

test('errors are said in words, without codes', () => {
  assert.equal(plainFileError(fail('ENOSPC'), 'D:\\Videos'), 'The disk is full. There is no room left for D:\\Videos.');
  assert.equal(plainFileError(fail('EPERM'), 'D:\\Videos'), 'Windows does not let the program write to D:\\Videos.');
  assert.equal(plainFileError(fail('ENOENT'), 'Q:\\Videos'), 'Q:\\Videos is not there. Is the drive connected?');
  assert.equal(plainFileError(fail('EWHATEVER'), 'x.mp4'), 'x.mp4: made up.');
  for (const c of ['ENOSPC', 'EACCES', 'EROFS', 'EBUSY', 'ENOENT', 'EIO', 'EMFILE', 'EXYZ']) assert.doesNotMatch(plainFileError(fail(c), 'here'), /\bE[A-Z]{2,}\b/);
});
