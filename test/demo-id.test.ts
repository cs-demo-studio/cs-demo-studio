// The key a demo's saved edits are kept under (src/core/demoid.ts).  node test/demo-id.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { demoIdOf, ID_BYTES, isShortKey, isStartOf, nameKey, textChecksum } from '../src/core/demoid.ts';

/** A made-up file of `length` bytes: a demo header and then bytes that differ from place to place. */
function file(length: number, seed = 1): Uint8Array {
  const b = new Uint8Array(length);
  let x = seed;
  for (let i = 0; i < length; i++) { x = (x * 1103515245 + 12345) & 0x7fffffff; b[i] = x >> 16; }
  b.set(new TextEncoder().encode('HLDEMO\0\0').subarray(0, length));
  return b;
}
/** The same file with a directory placed at `at` (what the game writes when the recording ends). */
function ended(b: Uint8Array, at: number): Uint8Array {
  const out = b.slice();
  new DataView(out.buffer).setInt32(540, at, true);
  return out;
}

test('a demo keeps its key while the game records it, when the recording ends and when the file grows', async () => {
  const whole = file(3 * ID_BYTES);
  const { key } = await demoIdOf(ended(whole, 0));
  assert.match(key, /^[0-9a-f]{32}$/);
  assert.equal((await demoIdOf(ended(whole, 123456))).key, key, 'the place of the directory is not part of it');
  assert.equal((await demoIdOf(ended(whole.subarray(0, ID_BYTES), 0))).key, key, 'exactly 1 MiB long');
  assert.equal((await demoIdOf(ended(whole.subarray(0, 2 * ID_BYTES + 77), 0))).key, key);
});

test('another demo has another key, whatever its name and its size', async () => {
  const a = file(2 * ID_BYTES, 1), b = file(2 * ID_BYTES, 2);
  assert.notEqual((await demoIdOf(a)).key, (await demoIdOf(b)).key);
  // the bytes right before and after the directory field count
  for (const at of [0, 539, 544, ID_BYTES - 1]) {
    const c = a.slice();
    c[at] ^= 1;
    assert.notEqual((await demoIdOf(c)).key, (await demoIdOf(a)).key, `byte ${at}`);
  }
  const far = a.slice();
  far[ID_BYTES] ^= 1;
  assert.equal((await demoIdOf(far)).key, (await demoIdOf(a)).key, 'what comes after the first 1 MiB does not');
});

test('a short file has its length in its key, and is found again as the start of the grown one', async () => {
  const whole = file(3 * ID_BYTES);
  const early = await demoIdOf(ended(whole.subarray(0, 300_000), 0));
  const later = await demoIdOf(ended(whole.subarray(0, 700_000), 0));
  const done = await demoIdOf(ended(whole, 2_900_000));
  assert.match(early.key, /^[0-9a-f]{32}-300000$/);
  assert.ok(isShortKey(early.key) && !isShortKey(done.key));
  assert.equal(await isStartOf(early.key, later), true, 'still under 1 MiB');
  assert.equal(await isStartOf(early.key, done), true, 'and over it, with the recording ended');
  assert.equal(await isStartOf(later.key, done), true);
  assert.equal(await isStartOf(later.key, early), false, 'not the other way round');
  assert.equal(await isStartOf(early.key, early), false, 'the file itself is found by its own key');
  assert.equal(await isStartOf(done.key, done), false, 'a long key is no start of anything');
  assert.equal(await isStartOf(early.key, await demoIdOf(file(3 * ID_BYTES, 9))), false, 'another demo');
});

test('the bytes can be handed away after the key was taken', async () => {
  const bytes = file(ID_BYTES + 5);
  const id = await demoIdOf(bytes);
  bytes.fill(0);
  assert.equal(id.size, ID_BYTES + 5);
  assert.equal(id.head.length, ID_BYTES);
  assert.equal(id.head[0], 'H'.charCodeAt(0), 'the head is a copy');
});

test('files too short to be a demo have a key too', async () => {
  for (const n of [0, 6, 539, 540, 542, 544, 545]) assert.match((await demoIdOf(file(n))).key, new RegExp(`^[0-9a-f]{32}-${n}$`));
});

test('a demo without bytes gets a key from its name and length', async () => {
  const key = await nameKey('mock.dem', 1234.5);
  assert.match(key, /^[0-9a-f]{32}$/);
  assert.equal(await nameKey('MOCK.dem', 1234.5000001), key);
  assert.notEqual(await nameKey('mock.dem', 1234.6), key);
  assert.notEqual(await nameKey('other.dem', 1234.5), key);
});

test('a checksum tells two texts apart', async () => {
  assert.equal(await textChecksum('{"a":1}'), await textChecksum('{"a":1}'));
  assert.notEqual(await textChecksum('{"a":1}'), await textChecksum('{"a":2}'));
});
