// Map, model, sprite and picture files that are damaged, or made to break the program. They can come from
// the address in a stranger's demo. They are refused quickly, and never freeze the window or take all the
// memory: a real file has every part once, so nothing in it is read twice. (The files here are large enough
// to be noticed without the checks, and small enough not to hurt the PC then.)
//   node test/damaged-files.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { GameFS } from '../src/core/gamefs.ts';
import { noteDamaged, takeDamaged } from '../src/core/damaged.ts';
import { endsEverywhere, faceVertexIndices, isTree, parseBsp, type BspFile } from '../src/formats/bsp.ts';
import { DamagedModel, loadStudioModel, parseMdl } from '../src/formats/mdl.ts';
import { parseSprite } from '../src/formats/spr.ts';
import { decodeTga } from '../src/formats/tga.ts';
import { DEFAULT_GAMMA, buildGammaTables } from '../src/render/map/gamma.ts';
import { loadMap } from '../src/render/map/index.ts';
import { buildLightmapAtlas, computeSurfaces } from '../src/render/map/lightmap.ts';
import { loadSky } from '../src/render/map/sky.ts';
import { SurfaceQueries } from '../src/render/map/surfaces.ts';
import { loadMapTextures } from '../src/render/map/textures.ts';
import { WorldTracer } from '../src/render/map/trace.ts';
import { SpriteCache } from '../src/render/sprites.ts';
import { StudioCache } from '../src/render/studio/cache.ts';

/** Runs `f`, which must not take long. */
function quickly<T>(what: string, f: () => T, ms = 400): T {
  const t = performance.now();
  try { return f(); } finally { const took = performance.now() - t; assert.ok(took < ms, `${what} took ${took.toFixed(0)} ms`); }
}

// ------------------------------------------------------------------ maps

const bytes = (n: number, fill: (dv: DataView) => void) => { const b = new Uint8Array(n); fill(new DataView(b.buffer)); return b; };
const text = (s: string) => new TextEncoder().encode(s);

interface MapParts {
  entities?: string;
  /** The two sides of each node; from 0 on another node, below that a leaf. */
  nodes?: [number, number][];
  /** Faces that each node has: first and count. */
  nodeFaces?: [number, number][];
  /** The two sides of each clip node; below 0 what is there. The head of every hull but the first is `clipHead`. */
  clips?: [number, number][];
  clipHead?: number;
  /** Head node, first face and number of faces of each model. */
  models?: [number, number, number][];
  /** First edge and number of edges of each face. */
  faces?: [number, number][];
  surfEdges?: number;
  /** Distance of the only plane. */
  plane?: number;
  textures?: Uint8Array;
  /** Added to the length of a lump in the table, without the bytes. */
  longer?: Record<number, number>;
}

/** A map with only what a test needs in it: a box of 64 x 64 units for every face. */
function makeMap(p: MapParts = {}): Uint8Array {
  const { nodes = [[-1, -2]], models = [[0, 0, 0]], faces = [], surfEdges = 4 } = p;
  const lumps: Uint8Array[] = Array.from({ length: 15 }, () => new Uint8Array(0));
  lumps[0] = text(p.entities ?? '{\n"classname" "worldspawn"\n}\n\0');
  lumps[1] = bytes(20, (d) => { d.setFloat32(8, 1, true); d.setFloat32(12, p.plane ?? 0, true); d.setInt32(16, 2, true); });
  if (p.textures) lumps[2] = p.textures;
  lumps[3] = bytes(48, (d) => [[0, 0], [64, 0], [64, 64], [0, 64]].forEach(([x, y], i) => { d.setFloat32(i * 12, x, true); d.setFloat32(i * 12 + 4, y, true); }));
  lumps[5] = bytes(24 * nodes.length, (d) => nodes.forEach(([a, b], i) => {
    d.setInt16(i * 24 + 4, a, true); d.setInt16(i * 24 + 6, b, true);
    d.setUint16(i * 24 + 20, p.nodeFaces?.[i]?.[0] ?? 0, true); d.setUint16(i * 24 + 22, p.nodeFaces?.[i]?.[1] ?? 0, true);
  }));
  lumps[6] = bytes(40, (d) => { d.setFloat32(0, 1, true); d.setFloat32(20, 1, true); });
  lumps[7] = bytes(20 * faces.length, (d) => faces.forEach(([first, n], i) => { d.setInt32(i * 20 + 4, first, true); d.setInt16(i * 20 + 8, n, true); d.setInt32(i * 20 + 16, -1, true); }));
  if (p.clips) lumps[9] = bytes(8 * p.clips.length, (d) => p.clips!.forEach(([a, b], i) => { d.setInt16(i * 8 + 4, a, true); d.setInt16(i * 8 + 6, b, true); }));
  lumps[10] = bytes(56, (d) => { d.setInt32(0, -2, true); d.setInt32(28, -1, true); });
  lumps[12] = bytes(16, (d) => [0, 1, 1, 2, 2, 3, 3, 0].forEach((v, i) => d.setUint16(i * 2, v, true)));
  lumps[13] = bytes(4 * surfEdges, (d) => { for (let i = 0; i < surfEdges; i++) d.setInt32(i * 4, i % 4, true); });
  lumps[14] = bytes(64 * models.length, (d) => models.forEach(([head, first, n], i) => { d.setInt32(i * 64 + 36, head, true); for (const h of [40, 44, 48]) d.setInt32(i * 64 + h, p.clipHead ?? 0, true); d.setInt32(i * 64 + 56, first, true); d.setInt32(i * 64 + 60, n, true); }));
  const out = new Uint8Array(124 + lumps.reduce((n, l) => n + ((l.length + 3) & ~3), 0));
  const dv = new DataView(out.buffer);
  dv.setInt32(0, 30, true);
  let at = 124;
  lumps.forEach((l, i) => { dv.setInt32(4 + i * 8, at, true); dv.setInt32(8 + i * 8, l.length + (p.longer?.[i] ?? 0), true); out.set(l, at); at += (l.length + 3) & ~3; });
  return out;
}

const chain = (n: number): [number, number][] => Array.from({ length: n }, (_, i) => [i + 1 < n ? i + 1 : -2, -1]);
/** Each node leads to the next one on both sides: 2 to the power of n ways down. */
const ladder = (n: number): [number, number][] => Array.from({ length: n }, (_, i) => (i + 1 < n ? [i + 1, i + 1] : [-2, -2]));

/** What the program does with the nodes of a map: follow a point, a bullet, a decal. */
function useNodes(bsp: BspFile): void {
  const w = new WorldTracer(bsp), q = new SurfaceQueries(bsp, () => 'solid');
  w.pointContents([0, 0, 10]);
  w.pointLeaf([0, 0, 10]);
  w.trace([0, 0, 10], [0, 0, -10]);
  q.faceAt(0, [0, 0, 10], [0, 0, -10]);
  q.decalPolys(0, [0, 0, 1], 32, 32, null);
}

test('nodes of a map: only trees are taken', () => {
  const tree = (...pairs: [number, number][]) => Int32Array.from(pairs.flat());
  const cases: [string, Int32Array, number[], boolean][] = [
    ['a tree', tree([1, 2], [-1, -2], [-3, -4]), [0], true],
    ['one that leads back to itself', tree([1, -1], [2, -1], [0, -1]), [0], false],
    ['a loop of one node', tree([0, -1]), [0], false],
    ['a branch reached twice', tree([1, 2], [-1, 2], [-3, -4]), [0], false],
    ['both sides the same', tree([1, 1], [-1, -2]), [0], false],
    ['a node past the end', tree([5, -1]), [0], false],
    ['a model that begins past the end', tree([-1, -1]), [0, 5], false],
    ['a loop that belongs to no model', tree([-1, -1], [2, -1], [1, -1]), [0], true],
    ['the same loop, and a model has it', tree([-1, -1], [2, -1], [1, -1]), [0, 1], false],
    ['two models with trees of their own', tree([-1, -1], [2, -1], [-1, -1]), [0, 1], true],
    ['two models with one tree', tree([1, -1], [-1, -1]), [0, 0], true],
    ['a model without nodes', tree([-1, -1]), [0, -1], true],
    ['no nodes', tree(), [-1], true],
    ['deeper than any map', tree(...chain(900)), [0], true],
    ['absurdly deep', tree(...chain(30_000)), [0], false],
  ];
  for (const [what, children, heads, ok] of cases) assert.equal(quickly(what, () => isTree(children, heads)), ok, what);
});

test('clip nodes of a map: branches may be shared, but every way ends', () => {
  const nodes = (...pairs: [number, number][]) => Int32Array.from(pairs.flat());
  const cases: [string, Int32Array, number[], boolean][] = [
    ['a tree', nodes([1, 2], [-1, -2], [-1, -2]), [0], true],
    ['a branch reached twice', nodes([1, 2], [-1, 2], [-1, -2]), [0], true],
    ['two models with one tree, one of them further down', nodes([1, -1], [-1, -2]), [0, 1, 0], true],
    ['one that leads back to itself', nodes([1, -1], [2, -1], [0, -1]), [0], false],
    ['a loop of one node', nodes([0, -1]), [0], false],
    ['the same loop, and a model has it', nodes([-1, -1], [2, -1], [1, -1]), [0, 1], false],
    ['a node past the end', nodes([5, -1]), [0], false],
    ['no nodes', nodes(), [-1], true],
    ['a few steps with both sides the same', nodes(...ladder(15)), [0], true],
    ['60 of them', nodes(...ladder(60)), [0], false],
    ['deep', nodes(...chain(900)), [0], true],
    ['absurdly deep', nodes(...chain(30_000)), [0], false],
  ];
  for (const [what, children, heads, ok] of cases) assert.equal(quickly(what, () => endsEverywhere(children, heads)), ok, what);
});

test('a box in a map: its own hull, a model without one, and one that is damaged', () => {
  const down = (map: Parameters<typeof makeMap>[0], hull: number) => quickly('a box', () => new WorldTracer(parseBsp(makeMap(map))).traceHull(hull, [0, 0, 100], [0, 0, -100]));
  // the floor of the box is another one than that of the line: here the plane belongs to the clip nodes only
  const floor = { nodes: [[-2, -2]] as [number, number][], clips: [[-1, -2]] as [number, number][] };
  assert.deepEqual([down(floor, 1).normal, down(floor, 1).fraction.toFixed(2), down(floor, 3).fraction.toFixed(2), down(floor, 0).fraction], [[0, 0, 1], '0.50', '0.50', 1]);
  assert.equal(down({ ...floor, clipHead: 1 }, 1).fraction, 1, 'a model that names the node behind the last has no hull');
  for (const clips of [[[0, -2]], ladder(60), chain(5_000)] as [number, number][][]) {
    assert.deepEqual(down({ ...floor, clips }, 1), { fraction: 0, endPos: [0, 0, 100], normal: null }, 'nothing moves in a damaged one');
    assert.equal(down({ ...floor, clips }, 0).fraction, 1);
  }
  // after a box the line goes through the nodes again
  const w = new WorldTracer(parseBsp(makeMap({ nodes: [[-2, -1]], clips: [[-1, -1]] })));
  assert.equal(w.traceHull(1, [0, 0, 10], [0, 0, -10]).fraction, 1);
  assert.ok(w.trace([0, 0, 10], [0, 0, -10]).fraction < 1);
});

test('a map made to freeze the program is refused, and a deep one that is taken works', () => {
  assert.equal(parseBsp(makeMap()).models.length, 1);
  for (const [what, nodes] of [['a loop', [[0, -2]]], ['60 nodes in a row with two sides alike', ladder(60)], ['a node past the end', [[32_000, -2]]], ['too deep', chain(5_000)]] as [string, [number, number][]][]) {
    assert.throws(() => quickly(what, () => parseBsp(makeMap({ nodes }))), /no tree/, what);
  }
  // the first model is fine, and the nodes of the second lead back to themselves
  assert.throws(() => parseBsp(makeMap({ nodes: [[-1, -2], [1, -1]], models: [[0, 0, 0], [1, 0, 0]] })), /no tree/);
  // (as deep as is taken: nothing runs out of stack)
  const deep = parseBsp(makeMap({ nodes: chain(1_000) }));
  quickly('a deep map', () => useNodes(deep));
});

test('places that are no numbers: a map with such a plane is refused, and a bullet from such a place ends', () => {
  for (const plane of [NaN, Infinity, -Infinity]) assert.throws(() => parseBsp(makeMap({ plane })), /no numbers/, String(plane));
  // empty above the plane, solid below: the way back out of the wall is looked for step by step
  const w = new WorldTracer(parseBsp(makeMap({ nodes: [[-2, -1]] })));
  assert.deepEqual(w.trace([0, 0, 10], [0, 0, -10]).normal, [0, 0, 1]);
  for (const v of [NaN, Infinity, -Infinity, 1e300]) for (const from of [[0, 0, v], [v, v, v], [0, v, 10]] as [number, number, number][]) for (const to of [[0, 0, -10], [0, 0, v]] as [number, number, number][]) quickly(`from ${from} to ${to}`, () => w.trace(from, to));
});

/** A texture list with `n` entries that all have the same `side` x `side` pixels. */
function sameTexture(n: number, side: number): Uint8Array {
  const at = 4 + n * 4;
  const b = new Uint8Array(at + 40 + side * side * 2), d = new DataView(b.buffer);
  d.setInt32(0, n, true);
  for (let i = 0; i < n; i++) d.setInt32(4 + i * 4, at, true);
  b.set(text('wall'), at);
  [side, side, 40].forEach((v, i) => d.setUint32(at + 16 + i * 4, v, true));
  return b;
}

test('lists of a map that lie on top of each other are refused', () => {
  const faces = (n: number, edges: number): [number, number][] => Array.from({ length: n }, () => [0, edges]);
  const cases: [string, MapParts, RegExp][] = [
    ['2000 faces with the same 32,000 edges', { faces: faces(2_000, 32_000), surfEdges: 32_000 }, /share their edges/],
    ['3000 nodes with the same faces', { nodes: chain(500), nodeFaces: Array.from({ length: 500 }, () => [0, 400]), faces: faces(400, 0) }, /nodes share/],
    ['1000 models with the same faces', { models: Array.from({ length: 1_000 }, () => [0, 0, 300]), faces: faces(300, 0) }, /models share/],
    ['a model that begins two billion faces before the first', { models: [[0, -2_000_000_000, 5]], faces: faces(5, 0) }, /models share/],
    ['a model with faces past the end', { models: [[0, 0, 6]], faces: faces(5, 0) }, /models share/],
    ['1000 textures with the same pixels', { textures: sameTexture(1_000, 256) }, /share their pixels/],
    ['more textures than fit', { textures: bytes(8, (d) => d.setInt32(0, 9_000, true)) }, /9000 textures/],
    ['two billion textures', { textures: bytes(8, (d) => d.setInt32(0, 0x7fffffff, true)) }, /textures/],
    ['lumps on top of each other', { longer: { 1: 200, 3: 200 } }, /on top of each other/],
    ['a text of 5 MB', { entities: '{}'.repeat(2_500_000) }, /entity text/],
  ];
  for (const [what, parts, why] of cases) assert.throws(() => quickly(what, () => parseBsp(makeMap(parts)), 600), why, what);
  // the same kinds of lists, each place used once
  const real = parseBsp(makeMap({ faces: [[0, 4], [4, 4]], surfEdges: 8, nodeFaces: [[0, 2]], models: [[0, 0, 1], [-1, 1, 1]], textures: sameTexture(1, 64) }));
  assert.deepEqual([faceVertexIndices(real, 1), real.textures[0].name], [[0, 1, 2, 3], 'wall']);
});

/** The files of a made-up game folder. */
const folder = (files: Record<string, Uint8Array>): GameFS => ({ read: async (p) => files[p] ?? null, readText: async () => null });

test('light maps: a face of absurd size gets none, and the sheets stay few', () => {
  const n = 60, bsp = parseBsp(makeMap({ faces: Array.from({ length: n }, (_, i) => [i * 4, 4]), surfEdges: n * 4 }));
  const surf = computeSurfaces(bsp), all = Array.from({ length: n }, (_, i) => i), tables = buildGammaTables(DEFAULT_GAMMA);
  assert.deepEqual([surf.lmW[0], surf.lmH[0]], [5, 5]);
  assert.equal(quickly('light', () => buildLightmapAtlas(bsp, surf, all, tables)).pages.length, 1);
  assert.equal(surf.lmPage[n - 1], 0);
  // each as large as a whole sheet, without a byte of light in the file
  surf.lmW.fill(1_000); surf.lmH.fill(2_000); surf.lmPage.fill(-1);
  const big = quickly('large faces', () => buildLightmapAtlas(bsp, surf, all, tables), 5_000);
  assert.ok(big.pages.length <= 16, `${big.pages.length} sheets`);
  assert.equal(surf.lmPage[n - 1], -1);
  for (const [w, h] of [[5, 100_000], [100_000, 5], [-5, -5], [0, 0]]) {
    surf.lmW.fill(w); surf.lmH.fill(h); surf.lmPage.fill(-1);
    assert.equal(quickly(`faces of ${w} x ${h}`, () => buildLightmapAtlas(bsp, surf, all, tables)).pages.length, 1);
    assert.equal(surf.lmPage[0], -1);
  }
});

test('textures: one big picture under 90 names is not unpacked 90 times, and thousands of file names are not asked for', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const side = 1024, pixels = side * side, rec = new Uint8Array(40 + pixels + pixels / 2 + 770), d = new DataView(rec.buffer);
  rec.set(text('big'));
  [side, side, 40].forEach((v, i) => d.setUint32(16 + i * 4, v, true));
  const wad = new Uint8Array(12 + 32 + rec.length), w = new DataView(wad.buffer);
  wad.set(text('WAD3'));
  w.setInt32(4, 1, true); w.setInt32(8, 12, true); w.setInt32(12, 44, true); w.setInt32(16, rec.length, true); w.setInt32(20, rec.length, true);
  wad[24] = 0x43;
  wad.set(text('big'), 28);
  wad.set(rec, 44);
  const n = 90, asked: string[] = [];
  const bsp = parseBsp(makeMap());
  bsp.textures = Array.from({ length: n }, (_, index) => ({ index, name: 'big', width: side, height: side, embedded: null }));
  bsp.texinfoMiptex = Int32Array.from({ length: n }, (_, i) => i);
  bsp.faceTexinfo = Int16Array.from({ length: n }, (_, i) => i);
  bsp.entities[0].wad = Array.from({ length: 5_000 }, (_, i) => `${i}.wad`).join(';').replace('0.wad', 'x.wad');
  const fs = folder({ 'x.wad': wad });
  const set = await loadMapTextures({ ...fs, read: (p) => { asked.push(p); return fs.read(p); } }, bsp, buildGammaTables(DEFAULT_GAMMA), { anisotropy: 1 });
  const unpacked = set.textures.filter((x) => x.texture).length;
  assert.ok(unpacked >= 40 && unpacked <= 60, `${unpacked} pictures`);
  assert.ok(asked.length < 250, `${asked.length} files asked for`);
});

test('a texture file or a sky picture that is damaged is noted, and the map does without it', async (t) => {
  t.mock.method(console, 'warn', () => {});
  takeDamaged();
  const bsp = parseBsp(makeMap());
  bsp.textures = [{ index: 0, name: 'big', width: 64, height: 64, embedded: null }];
  bsp.texinfoMiptex = Int32Array.of(0);
  bsp.faceTexinfo = Int16Array.of(0);
  bsp.entities[0].wad = 'bad.wad;gone.wad';
  const set = await loadMapTextures(folder({ 'bad.wad': new Uint8Array(200) }), bsp, buildGammaTables(DEFAULT_GAMMA), { anisotropy: 1 });
  assert.equal(set.textures[0].texture, null);
  assert.deepEqual(takeDamaged(), ['bad.wad']);
  assert.equal(await loadSky(folder({ 'gfx/env/redup.tga': new Uint8Array(200) }), 'red', null), null);
  assert.deepEqual(takeDamaged(), ['gfx/env/redup.tga']);
});

test('a map that is damaged is said in plain words and noted, one that is not there is not', async (t) => {
  t.mock.method(console, 'warn', () => {});
  takeDamaged();
  await assert.rejects(loadMap(folder({ 'maps/kz_bad.bsp': makeMap({ nodes: ladder(60) }) }), 'KZ_Bad'), { message: 'The map file is damaged.' });
  await assert.rejects(loadMap(folder({ 'maps/kz_cut.bsp': makeMap().subarray(0, 300) }), 'kz_cut'), { message: 'The map file is damaged.' });
  await assert.rejects(loadMap(folder({}), 'kz_none'), /not found/);
  assert.deepEqual(takeDamaged(), ['maps/kz_bad.bsp', 'maps/kz_cut.bsp']);
  noteDamaged('Models\\X.mdl');
  assert.deepEqual([takeDamaged(), takeDamaged()], [['models/x.mdl'], []]);
});

// ------------------------------------------------------------------ models

/** The smallest model file: every list empty, except what `set` writes into it. */
function tinyModel(set: (dv: DataView) => void = () => {}, size = 1024): Uint8Array {
  const b = new Uint8Array(size);
  b.set(text('IDST'));
  const dv = new DataView(b.buffer);
  dv.setInt32(4, 10, true);
  set(dv);
  return b;
}
const DAMAGED = /model file is damaged/;

test('a model with an absurd count is refused at once', () => {
  assert.equal(parseMdl(tinyModel()).bones.length, 0);
  const lists: [string, number][] = [['bones', 140], ['controllers', 148], ['hitboxes', 156], ['sequences', 164], ['sequence groups', 172], ['textures', 180], ['body parts', 204], ['attachments', 212]];
  for (const [what, at] of lists) {
    for (const count of [0x7fffffff, 20_000_000, 1_000]) {
      assert.throws(() => quickly(what, () => parseMdl(tinyModel((dv) => { dv.setInt32(at, count, true); dv.setInt32(at + 4, 244, true); }))), DAMAGED, `${what} ${count}`);
    }
    assert.throws(() => parseMdl(tinyModel((dv) => { dv.setInt32(at, 1, true); dv.setInt32(at + 4, -100, true); })), DAMAGED, `${what} before the file`);
    // it would fit, but no model has so many
    assert.throws(() => quickly(what, () => parseMdl(tinyModel((dv) => { dv.setInt32(at, 6_000, true); dv.setInt32(at + 4, 244, true); }, 2_000_000))), DAMAGED, `6000 ${what}`);
  }
});

test('skins without entries stay possible, but not two billion of them', () => {
  // (a model with its textures in a second file)
  const skins = (refs: number, families: number) => ({ textureFile: tinyModel((dv) => { dv.setInt32(192, refs, true); dv.setInt32(196, families, true); dv.setInt32(200, 244, true); }) });
  assert.equal(parseMdl(tinyModel(), skins(0, 3)).skinFamilies.length, 3);
  assert.equal(parseMdl(tinyModel(), skins(4, 3)).skinFamilies.length, 3);
  assert.throws(() => quickly('skins', () => parseMdl(tinyModel(), skins(0, 0x7fffffff))), DAMAGED);
  assert.throws(() => quickly('skins', () => parseMdl(tinyModel(), skins(4, 0x7fffffff))), DAMAGED);
});

/** A model whose body parts all name the same models, its models the same meshes, and its meshes the same
 *  triangle commands. */
function sharedLists(parts: number, models: number, meshes: number, corners = 0): Uint8Array {
  const at = { parts: 244, models: 244 + parts * 76, meshes: 244 + parts * 76 + models * 112, tris: 0 };
  at.tris = at.meshes + meshes * 20;
  return tinyModel((d) => {
    d.setInt32(204, parts, true); d.setInt32(208, at.parts, true);
    for (let i = 0; i < parts; i++) { const o = at.parts + i * 76; d.setInt32(o + 64, models, true); d.setInt32(o + 68, 1, true); d.setInt32(o + 72, at.models, true); }
    for (let i = 0; i < models; i++) { const o = at.models + i * 112; d.setInt32(o + 72, meshes, true); d.setInt32(o + 76, at.meshes, true); }
    for (let i = 0; i < meshes; i++) d.setInt32(at.meshes + i * 20 + 4, at.tris, true);
    if (corners) d.setInt16(at.tris, corners, true);
  }, at.tris + 64 + corners * 8);
}

test('a model whose lists lie on top of each other is refused', () => {
  assert.equal(parseMdl(sharedLists(1, 1, 3)).bodyParts[0].models[0].meshes.length, 3);
  assert.equal(parseMdl(sharedLists(1, 1, 1, 100)).bodyParts[0].models[0].meshes[0].numTris, 98);
  for (const [what, file] of [
    ['body parts with the same models', sharedLists(100, 100, 10)], ['a few of them', sharedLists(40, 40, 40)], ['models with the same meshes', sharedLists(1, 300, 50)], ['meshes with the same triangles', sharedLists(1, 1, 50, 10_000)],
  ] as [string, Uint8Array][]) assert.throws(() => quickly(what, () => parseMdl(file)), DAMAGED, what);
  // textures with the same pixels
  const pictures = tinyModel((d) => {
    d.setInt32(180, 200, true); d.setInt32(184, 244, true);
    for (let i = 0; i < 200; i++) { const o = 244 + i * 80; d.setInt32(o + 68, 256, true); d.setInt32(o + 72, 256, true); d.setInt32(o + 76, 20_000, true); }
  }, 100_000);
  assert.throws(() => quickly('textures', () => parseMdl(pictures)), DAMAGED);
  // points with the same place
  const points = sharedLists(1, 20, 0);
  const grown = new Uint8Array(points.length + 120_000), d = new DataView(grown.buffer);
  grown.set(points);
  for (let i = 0; i < 20; i++) { const o = 244 + 76 + i * 112; d.setInt32(o + 80, 5_000, true); d.setInt32(o + 88, points.length, true); d.setInt32(o + 84, points.length, true); }
  assert.throws(() => quickly('points', () => parseMdl(grown)), DAMAGED);
});

/** A model with bones and movements, all pictures of which are the resting pose. */
function moving(bones: number, frames: number, movements: number, parent = -1): Uint8Array {
  const seqs = 244 + bones * 112;
  return tinyModel((d) => {
    d.setInt32(140, bones, true); d.setInt32(144, 244, true);
    for (let i = 0; i < bones; i++) d.setInt32(244 + i * 112 + 32, parent, true);
    d.setInt32(164, movements, true); d.setInt32(168, seqs, true);
    for (let i = 0; i < movements; i++) { const o = seqs + i * 176; d.setInt32(o + 56, frames, true); d.setInt32(o + 120, 1, true); }
  }, seqs + movements * 176 + bones * 12);
}

test('more bones than are drawn, or a bone that hangs on a later one: refused', () => {
  assert.equal(parseMdl(moving(128, 1, 1)).bones.length, 128);
  assert.throws(() => parseMdl(moving(129, 1, 1)), DAMAGED);
  for (const parent of [0, 5, 0x7fffffff]) assert.throws(() => parseMdl(moving(3, 1, 1, parent)), DAMAGED, `parent ${parent}`);
});

test('movements: absurdly long ones are shown standing still, and all together keep little memory', () => {
  assert.equal(parseMdl(moving(80, 501, 1)).sequences[0].numFrames, 501);
  for (const [bones, frames] of [[1, 0x7fffffff], [1, 10_001], [128, 10_000]]) assert.equal(parseMdl(moving(bones, frames, 1)).sequences[0].numFrames, 1, `${bones} bones, ${frames} pictures`);
  const m = parseMdl(moving(100, 2_400, 60));
  const kept = () => [...(m as unknown as { animCache: Map<number, { data: Float32Array } | null> }).animCache.values()].reduce((n, a) => n + (a?.data.byteLength ?? 0), 0);
  for (let i = 0; i < 60; i++) assert.equal(m.anim(i)!.numFrames, 2_400);
  assert.ok(kept() <= 64 * 1024 * 1024 && kept() > 50 * 1024 * 1024, `${kept()} bytes`);
  assert.equal(m.anim(0)!.data.length, 100 * 2_400 * 6, 'one that was thrown away comes back');
  assert.equal(m.anim(0), m.anim(0));
});

test('events: 60 movements that all name the same thousand', () => {
  const at = 244 + 112 + 60 * 176, b = new Uint8Array(at + 1_000 * 76);
  b.set(moving(1, 1, 60).subarray(0, at));
  const d = new DataView(b.buffer);
  for (let i = 0; i < 60; i++) { const o = 244 + 112 + i * 176; d.setInt32(o + 48, 1_000, true); d.setInt32(o + 52, at, true); }
  const m = quickly('events', () => parseMdl(b));
  assert.equal(m.sequences[0].events.length, 1_000);
  assert.equal(m.sequences.reduce((n, s) => n + s.events.length, 0), 5_000);
});

test('a damaged model loads as an error that names the damaged file, a missing one as nothing', async () => {
  const good = moving(3, 1, 1), bad = sharedLists(40, 40, 40);
  const load = (files: Record<string, Uint8Array>) => loadStudioModel(folder(files), 'models/a.mdl');
  const isDamaged = (file: string) => (e: unknown) => e instanceof DamagedModel && e.file.toLowerCase() === file;
  assert.equal(await load({}), null);
  assert.equal((await load({ 'models/a.mdl': good }))!.bones.length, 3);
  await assert.rejects(load({ 'models/a.mdl': bad }), DAMAGED);
  await assert.rejects(load({ 'models/a.mdl': bad }), isDamaged('models/a.mdl'));
  // cut off right at the start, or filled with zeros
  for (const b of [good.slice(0, 100), new Uint8Array(good.length)]) await assert.rejects(load({ 'models/a.mdl': b }), isDamaged('models/a.mdl'));
  // the textures are in a file of their own
  const textures = (n: number) => bytes(400, (d) => { d.setInt32(0, 0x54534449, true); d.setInt32(4, 10, true); d.setInt32(180, n, true); d.setInt32(184, 244, true); });
  assert.equal((await load({ 'models/a.mdl': good, 'models/at.mdl': textures(1) }))!.textures.length, 1);
  await assert.rejects(load({ 'models/a.mdl': good, 'models/at.mdl': textures(1_000) }), isDamaged('models/at.mdl'));
  await assert.rejects(load({ 'models/a.mdl': bad, 'models/at.mdl': textures(1_000) }), isDamaged('models/a.mdl'));
});

test('only a file that is damaged is noted as damaged, not one that is missing or could not be read just now', async (t) => {
  for (const k of ['warn'] as const) t.mock.method(console, k, () => {});
  const files = folder({ 'models/bad.mdl': sharedLists(40, 40, 40), 'models/good.mdl': moving(3, 1, 1), 'sprites/bad.spr': new Uint8Array(100) });
  const fs: GameFS = { ...files, read: (p) => (p.includes('cut') ? Promise.reject(new TypeError('network error')) : files.read(p)) };
  const models = new StudioCache(fs), sprites = new SpriteCache(fs);
  takeDamaged();
  for (const m of ['good', 'gone', 'cut']) assert.equal(!!(await models.load(`models/${m}.mdl`)), m === 'good', m);
  await sprites.load('sprites/gone.spr');
  assert.deepEqual(takeDamaged(), []);
  assert.equal(await models.load('models/bad.mdl'), null);
  assert.equal(await sprites.load('sprites/bad.spr'), null);
  assert.deepEqual(takeDamaged(), ['models/bad.mdl', 'sprites/bad.spr']);
  assert.deepEqual(takeDamaged(), []);
});

// ------------------------------------------------------------------ sprites and sky pictures

/** A sprite with these frames, each a list of width and height; a group is a list of frames. */
function sprite(frames: ([number, number] | [number, number][])[], count = frames.length): Uint8Array {
  const out: number[] = [];
  const i32 = (v: number) => { out.push(v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >> 24) & 255); };
  out.push(...text('IDSP')); [2, 0, 0, 0, 64, 64, count, 0, 0].forEach(i32);
  out.push(0, 0);
  const one = ([w, h]: [number, number]) => { [0, 0, w, h].forEach(i32); for (let i = 0; i < w * h; i++) out.push(1); };
  for (const f of frames) {
    if (Array.isArray(f[0])) { i32(1); i32(f.length); f.forEach(() => i32(0)); (f as [number, number][]).forEach(one); } else { i32(0); one(f as [number, number]); }
  }
  return Uint8Array.from(out);
}

test('sprites: real ones are read, absurd counts and sizes are refused at once', () => {
  assert.deepEqual(parseSprite(sprite([[8, 8], [[4, 4], [2, 6]]])).frames.map((f) => [f.width, f.height]), [[8, 8], [4, 4], [2, 6]]);
  assert.equal(parseSprite(sprite(Array.from({ length: 101 }, () => [16, 16]))).frames.length, 101);
  assert.equal(parseSprite(sprite([[4, 4]], 3)).frames.length, 1, 'cut off: what is there');
  const group = (count: number) => { const b = new Uint8Array(200); b.set(sprite([])); const d = new DataView(b.buffer); d.setInt32(28, 900, true); d.setInt32(42, 1, true); d.setInt32(46, count, true); return b; };
  for (const [what, file] of [['frames', sprite([[1, 1]], 0x7fffffff)], ['a group that leads back', group(-2)], ['an empty group', group(0)], ['a huge group', group(0x7fffffff)]] as [string, Uint8Array][]) {
    assert.throws(() => quickly(what, () => parseSprite(file)), /^Error: Sprite with/, what);
  }
  // one wide and one high frame: the sheet with a place of 4000 x 4000 for each of 100 frames would have 6 GB
  assert.throws(() => quickly('sheet', () => parseSprite(sprite([[4_000, 1], [1, 4_000], ...Array.from({ length: 98 }, (): [number, number] => [1, 1])]))), /very different sizes/);
});

/** A packed grey picture of this size. */
function picture(w: number, h: number): Uint8Array {
  const runs = Math.min(40_000, Math.ceil(w * h / 128)), b = new Uint8Array(18 + runs * 2), d = new DataView(b.buffer);
  b[2] = 11; b[16] = 8;
  d.setUint16(12, w, true); d.setUint16(14, h, true);
  for (let i = 0; i < runs; i++) b.set([255, 100], 18 + i * 2);
  return b;
}

test('a packed picture of 60,000 x 60,000 is refused before room is made for it', () => {
  const huge = picture(60_000, 60_000);
  assert.throws(() => quickly('tga', () => decodeTga(huge), 50), /60000x60000/);
  // (the game's own fonts are long and thin)
  assert.equal(decodeTga(picture(6_912, 20)).rgba.length, 6_912 * 20 * 4);
});

test('a sky of long and thin pictures is left out: its squares would take gigabytes', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const sky = (w: number, h: number) => loadSky(folder(Object.fromEntries(['rt', 'bk', 'lf', 'ft', 'up', 'dn'].map((s) => [`gfx/env/x${s}.tga`, picture(w, h)]))), 'x', null);
  assert.equal((await sky(256, 128))!.missing.length, 0);
  takeDamaged();
  for (const [w, h] of [[2_100, 20], [20, 2_100]]) assert.equal(await sky(w, h), null);
  assert.equal(takeDamaged().length, 6);
});
