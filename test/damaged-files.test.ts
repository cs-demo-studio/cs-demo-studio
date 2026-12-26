// Map and model files that are damaged, or made to break the program: they are refused with a plain
// message, quickly, and never freeze the window or take all the memory.
//   node test/damaged-files.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseBsp, treeEnds } from '../src/formats/bsp.ts';
import { parseMdl } from '../src/formats/mdl.ts';

/** The smallest map: one node, its leaves and one model. `children` are the node's two sides. */
function tinyMap(children: [number, number]): Uint8Array {
  const lumps: Uint8Array[] = Array.from({ length: 15 }, () => new Uint8Array(0));
  const bytes = (n: number, fill: (dv: DataView) => void) => { const b = new Uint8Array(n); fill(new DataView(b.buffer)); return b; };
  lumps[0] = new TextEncoder().encode('{\n"classname" "worldspawn"\n}\n\0');
  lumps[1] = bytes(20, (d) => { d.setFloat32(8, 1, true); d.setInt32(16, 2, true); });
  lumps[5] = bytes(24, (d) => { d.setInt16(4, children[0], true); d.setInt16(6, children[1], true); });
  lumps[10] = bytes(56, (d) => { d.setInt32(0, -2, true); d.setInt32(28, -1, true); });
  lumps[14] = bytes(64, () => {});
  const head = 4 + 15 * 8;
  const out = new Uint8Array(head + lumps.reduce((n, l) => n + l.length + 4, 0));
  const dv = new DataView(out.buffer);
  dv.setInt32(0, 30, true);
  let at = head;
  lumps.forEach((l, i) => { dv.setInt32(4 + i * 8, at, true); dv.setInt32(8 + i * 8, l.length, true); out.set(l, at); at += (l.length + 3) & ~3; });
  return out;
}

test('a map whose tree leads back to itself is refused', () => {
  assert.equal(parseBsp(tinyMap([-1, -2])).models.length, 1);
  assert.throws(() => parseBsp(tinyMap([0, -2])), /map file is damaged/);
  assert.throws(() => parseBsp(tinyMap([-1, 0])), /map file is damaged/);
});

test('trees: loops further down, shared branches, very deep ones', () => {
  const tree = (...pairs: [number, number][]) => Int32Array.from(pairs.flat());
  assert.equal(treeEnds(tree([1, 2], [-1, -2], [-3, -4]), [0]), true);
  assert.equal(treeEnds(tree([1, 2], [-1, 2], [-3, -4]), [0]), true); // one branch reached twice still ends
  assert.equal(treeEnds(tree([1, -1], [2, -1], [0, -1]), [0]), false);
  assert.equal(treeEnds(tree([-1, -1], [2, -1], [1, -1]), [0]), true); // the loop is not part of this model
  assert.equal(treeEnds(tree([-1, -1], [2, -1], [1, -1]), [0, 1]), false);
  assert.equal(treeEnds(tree([5, -1]), [0]), true); // a number past the end is a dead end, not a loop
  const chain = (n: number) => Int32Array.from({ length: n * 2 }, (_, i) => (i % 2 ? -1 : i / 2 + 1 < n ? i / 2 + 1 : -1));
  assert.equal(treeEnds(chain(3_000), [0]), true);
  assert.equal(treeEnds(chain(30_000), [0]), false);
});

/** The smallest model file: every list empty, except what `set` writes into the header. */
function tinyModel(set: (dv: DataView) => void = () => {}, size = 1024): Uint8Array {
  const b = new Uint8Array(size);
  b.set(new TextEncoder().encode('IDST'));
  const dv = new DataView(b.buffer);
  dv.setInt32(4, 10, true);
  set(dv);
  return b;
}

test('a model with an absurd count is refused at once', () => {
  assert.equal(parseMdl(tinyModel()).bones.length, 0);
  const lists: [string, number][] = [['bones', 140], ['controllers', 148], ['hitboxes', 156], ['sequences', 164], ['sequence groups', 172], ['textures', 180], ['body parts', 204], ['attachments', 212]];
  for (const [what, at] of lists) {
    for (const count of [0x7fffffff, 20_000_000, 1_000]) {
      const t = performance.now();
      assert.throws(() => parseMdl(tinyModel((dv) => { dv.setInt32(at, count, true); dv.setInt32(at + 4, 244, true); })), /model file is damaged/, `${what} ${count}`);
      assert.ok(performance.now() - t < 200, what);
    }
    assert.throws(() => parseMdl(tinyModel((dv) => { dv.setInt32(at, 1, true); dv.setInt32(at + 4, -100, true); })), /model file is damaged/, `${what} before the file`);
  }
});

test('skins without entries stay possible, but not two billion of them', () => {
  // (a model with its textures in a second file)
  const m = parseMdl(tinyModel(), { textureFile: tinyModel((dv) => { dv.setInt32(192, 0, true); dv.setInt32(196, 0x7fffffff, true); }) });
  assert.ok(m.skinFamilies.length <= 100);
  assert.throws(() => parseMdl(tinyModel(), { textureFile: tinyModel((dv) => { dv.setInt32(192, 4, true); dv.setInt32(196, 0x7fffffff, true); dv.setInt32(200, 244, true); }) }), /model file is damaged/);
});

test('a movement with more pictures than any model has is read as a still one', () => {
  const b = tinyModel((dv) => { dv.setInt32(164, 1, true); dv.setInt32(168, 244, true); dv.setInt32(244 + 56, 0x7fffffff, true); });
  assert.equal(parseMdl(b).sequences[0].numFrames, 1);
});
