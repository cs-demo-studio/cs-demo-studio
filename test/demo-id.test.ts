// The key a demo's saved edits are kept under (src/core/demoid.ts).  node test/demo-id.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { demoIdOf, ID_BYTES, isShortKey, isStartOf, nameKey, recordingKey, textChecksum } from '../src/core/demoid.ts';
import { DemoParser } from '../src/demo/parser.ts';
import { trimDemo } from '../src/demo/writer.ts';
import * as made from './recording-bytes.ts';

/** A made-up file of `length` bytes: a demo header and then bytes that differ from place to place. */
function file(length: number, seed = 1): Uint8Array {
  const b = new Uint8Array(length);
  let x = seed;
  for (let i = 0; i < length; i++) { x = (x * 1103515245 + 12345) & 0x7fffffff; b[i] = x >> 16; }
  b.set(new TextEncoder().encode('HLDEMO\0\0').subarray(0, length));
  return b;
}
/** The same file with that place of the directory in its header (0 while the game records). */
function ended(b: Uint8Array, at: number): Uint8Array {
  const out = b.slice();
  new DataView(out.buffer).setInt32(540, at, true);
  return out;
}

test('a demo keeps its key while the game records it, and is found by it when the recording has ended', async () => {
  const whole = file(3 * ID_BYTES);
  const { key } = await demoIdOf(ended(whole, 0));
  assert.match(key, /^[0-9a-f]{32}$/);
  assert.equal((await demoIdOf(ended(whole.subarray(0, ID_BYTES), 0))).key, key, 'exactly 1 MiB long');
  assert.equal((await demoIdOf(ended(whole.subarray(0, 2 * ID_BYTES + 77), 0))).key, key);
  const recording = await demoIdOf(ended(whole, 0)), done = await demoIdOf(ended(whole, 3 * ID_BYTES - 96));
  assert.match(done.key, /^[0-9a-f]{32}$/);
  assert.notEqual(done.key, key, 'it says where its end is now');
  assert.equal(await recordingKey(done), key);
  assert.equal(await isStartOf(key, done), true);
  assert.equal(await isStartOf(done.key, recording), false, 'not the other way round');
  assert.equal(await recordingKey(recording), null, 'that is the key it has');
  assert.equal(await isStartOf(key, recording), false);
  // a copy that lost its end still says where it was
  assert.equal((await demoIdOf(ended(whole, 3 * ID_BYTES - 96).subarray(0, 2 * ID_BYTES))).key, done.key);
});

test('demo files that were cut from one demo at the same start are different demos', async () => {
  const source = made.recordingBytes(1);
  const cut = (from: number, to: number) => demoIdOf(trimDemo(source, { start: from, end: to }).bytes);
  const [one, two, again, other, short] = [await cut(20, 40), await cut(20, 52), await cut(20, 52), await cut(21, 52), await cut(20, 25)];
  assert.ok(one.size > ID_BYTES && short.size < ID_BYTES);
  assert.deepEqual(one.head.subarray(544), two.head.subarray(544), 'all that is hashed is the same but for the header');
  assert.equal(new Set([one, two, other, short].map((d) => d.key)).size, 4);
  assert.equal(again.key, two.key, 'the same cut is the same demo');
  // and none of them is taken for another one from while it was recorded
  assert.equal(await isStartOf(one.key, two) || await isStartOf(two.key, one) || await isStartOf(short.key, one), false);
  assert.ok(!isShortKey(short.key), 'a file that has its end does not grow any more');
});

test('the made-up recording ends the way a real one does', async () => {
  const bytes = made.recordingBytes(1, 20), done = made.ended(bytes);
  const cutOff = (b: Uint8Array) => new DemoParser(b, { fileName: 'made.dem' }).run().cutOff;
  assert.deepEqual([cutOff(bytes), cutOff(done)], [true, false]);
  assert.equal(await isStartOf((await demoIdOf(bytes)).key, await demoIdOf(done)), true);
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
  assert.notEqual((await demoIdOf(ended(a, 2_000_000))).key, (await demoIdOf(ended(a, 2_000_001))).key, 'and so does the place of its end');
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
  // the recording ended before it was 1 MiB long
  const brief = await demoIdOf(ended(whole.subarray(0, 700_000), 699_812));
  assert.match(brief.key, /^[0-9a-f]{32}$/);
  assert.equal(await isStartOf(early.key, brief), true);
  assert.equal(await recordingKey(brief), null);
  // a download that broke off, and the whole file later
  const broken = await demoIdOf(ended(whole.subarray(0, 300_000), 2_900_000));
  assert.ok(isShortKey(broken.key));
  assert.equal(await isStartOf(broken.key, done), true);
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
