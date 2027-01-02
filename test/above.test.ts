// The camera over the map: everybody is in its picture, whatever its shape, it comes down to the player, and places of the map are
// where the 3D view draws them.
//   node test/above.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ABOVE_NEAR, aboveAngle, aboveAt, aboveTurned, aboveWay, aboveWords, floorAt, NO_FLOOR, playedGround, type AboveView, type AboveWorld } from '../src/clips/above.ts';
import { planJob } from '../src/clips/plan.ts';
import type { Vec3 } from '../src/contract/types.ts';

/** Three players who walk. */
const walk = (slot: number, t: number): Vec3 => [[0, 0, 36], [1600 + 20 * t, 300, 36], [300, 1900 - 30 * t, 100]][slot - 1].map(Number) as Vec3;
const world = (more: Partial<AboveWorld> = {}): AboveWorld => ({
  livingAt: (t) => [1, 2, 3].map((slot) => ({ slot, at: walk(slot, t) })),
  bombAt: () => null,
  // (a floor at 0 everywhere, as far as they go)
  trace: (a, b) => (b[2] >= a[2] ? (Math.abs(b[0]) > 4000 || Math.abs(b[1]) > 4000 ? 0 : 1) : a[2] <= 0 ? 0 : Math.min(1, a[2] / (a[2] - b[2]))),
  ...more,
});

test('everybody is in the picture all the time, in every shape of it', () => {
  for (const [w, h] of [[1920, 1080], [1440, 1080], [1080, 1920]]) {
    const way = aboveWay(world(), { slot: 1, start: 0, end: 20, flyIn: 0 }, w / h)!;
    for (let t = 0; t <= 20; t += 0.25) {
      for (const { slot, at } of world().livingAt(t)) {
        const p = aboveAt(way(t), at, w, h);
        assert.ok(p.x > w * 0.04 && p.x < w * 0.96 && p.y > h * 0.08 && p.y < h * 0.92, `player ${slot} at ${t} in ${w} x ${h}: ${p.x.toFixed()}, ${p.y.toFixed()}`);
      }
    }
  }
});

test('a map that is taller than the picture is turned', () => {
  const tall = world({ livingAt: () => [{ slot: 1, at: [0, 0, 36] }, { slot: 2, at: [200, 4000, 36] }] }), spec = { slot: 1, start: 0, end: 5, flyIn: 0 };
  assert.equal(aboveWay(tall, spec, 16 / 9)!(1).turned, true);
  assert.equal(aboveWay(tall, spec, 9 / 16)!(1).turned, false);
});

test('it comes down to the player, who is in the middle at the end', () => {
  const way = aboveWay(world(), { slot: 2, start: 0, end: 10, flyIn: 2 }, 16 / 9)!, last = way(10), he = aboveAt(last, walk(2, 10), 1920, 1080);
  assert.ok(Math.abs(he.x - 960) < 1 && Math.abs(he.y - 540) < 1, `${he.x}, ${he.y}`);
  assert.ok(Math.abs(last.wide - ABOVE_NEAR) < 1e-6);
  // up to there it is as without it, and it never jumps
  const up = aboveWay(world(), { slot: 2, start: 0, end: 10, flyIn: 0 }, 16 / 9)!;
  assert.deepEqual(way(8), up(8));
  for (let t = 0, was = way(0); t <= 10; t += 1 / 60) { const now = way(t); assert.ok(Math.abs(Math.log(now.wide / was.wide)) < 0.05, `at ${t}`); was = now; }
});

test('the names and the clock are there until the camera comes down, in every shape of the picture', () => {
  // (two players close to each other: as near as the camera ever is)
  const duel = world({ livingAt: () => [{ slot: 1, at: [0, 0, 36] }, { slot: 2, at: [300, 200, 36] }] });
  for (const aspect of [21 / 9, 16 / 9, 4 / 3, 1, 9 / 16]) {
    const view = aboveWay(duel, { slot: 1, start: 0, end: 10, flyIn: 1 }, aspect)!;
    for (let t = 0; t < 8.95; t += 0.05) assert.equal(aboveWords(view(t), aspect), 1, `${aspect.toFixed(2)} at ${t.toFixed(2)}: ${view(t).wide.toFixed(0)} units wide`);
    assert.equal(aboveWords(view(10), aspect), 0, `${aspect.toFixed(2)} at the end`);
  }
});

test('the same at a moment, whatever was asked before', () => {
  const way = aboveWay(world(), { slot: 1, start: 3, end: 9, flyIn: 1 }, 16 / 9)!, once = way(7.3);
  way(3); way(9);
  assert.deepEqual(way(7.3), once);
});

test('places and directions, plain and turned', () => {
  const view = { x: 100, y: 200, wide: 1000, ground: null, turned: false, down: 0 } satisfies AboveView, near = (p: { x: number; y: number }, x: number, y: number): void => assert.ok(Math.abs(p.x - x) < 1e-6 && Math.abs(p.y - y) < 1e-6, `${p.x}, ${p.y}`);
  near(aboveAt(view, [200, 200, 0], 1000, 500), 600, 250);
  near(aboveAt(view, [100, 300, 0], 1000, 500), 500, 150);
  near(aboveAt({ ...view, turned: true }, [200, 200, 0], 1000, 500), 500, 350);
  near(aboveAt({ ...view, turned: true }, [100, 300, 0], 1000, 500), 600, 250);
  // who looks at a place of the map points at it in the picture
  for (const turned of [false, true]) for (const yaw of [0, 30, 90, 200, 300]) {
    const a = aboveAngle({ ...view, turned }, yaw), r = (yaw * Math.PI) / 180, from = aboveAt({ ...view, turned }, [0, 0, 0], 1000, 500), to = aboveAt({ ...view, turned }, [Math.cos(r) * 100, Math.sin(r) * 100, 0], 1000, 500);
    assert.ok(Math.abs(Math.sin(a - Math.atan2(to.y - from.y, to.x - from.x))) < 1e-9 && Math.cos(a - Math.atan2(to.y - from.y, to.x - from.x)) > 0, `${yaw} ${turned}`);
  }
});

test('two spans of one clip have the map the same way round', () => {
  // far apart from north to south first, then a little from west to east
  const w = world({ livingAt: (t) => (t < 10 ? [{ slot: 1, at: [0, 0, 36] }, { slot: 2, at: [200, 4000, 36] }] : [{ slot: 1, at: [0, 0, 36] }, { slot: 2, at: [2300, 0, 36] }]) });
  const a = { slot: 1, start: 0, end: 5, flyIn: 0 }, b = { slot: 1, start: 12, end: 17, flyIn: 0 }, alone = [a, b].map((s) => aboveWay(w, s, 16 / 9)!(s.start).turned);
  assert.deepEqual(alone, [true, false]);
  const turned = aboveTurned(w, [a, b], 16 / 9);
  assert.deepEqual([a, b].map((s) => aboveWay(w, { ...s, turned }, 16 / 9)!(s.start).turned), [turned, turned]);
});

/** A floor at 0 for x < 640, a step of 32 from x = 256 on and a ledge of 160 behind stairs at x > 448; a wall at x = 640 and ground
 *  behind it; no floor at y > 640. Over 0 < x < 200 there is a second floor at 200 (16 thick). */
const top = (x: number, y: number): number => (x >= 640 && x < 704 ? 1000 : y > 640 || y < 0 || x < 0 ? -9999 : x >= 576 ? 160 : x >= 512 ? 96 : x >= 448 ? 64 : x >= 256 ? 32 : 0);
const solid = (x: number, y: number, z: number): boolean => z <= top(x, y) || (x > 0 && x < 200 && y > 0 && y < 640 && z > 184 && z <= 200);
const through = (a: Vec3, b: Vec3): number => {
  for (let i = 0; i <= 256; i++) { const k = i / 256; if (solid(a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k)) return k; }
  return 1;
};

test('the ground that is played on: over steps, not through a wall, and not where there is no floor', () => {
  const g = playedGround([[96, 96, 36]], through)!, close = (x: number, y: number, z: number): void => assert.ok(Math.abs(floorAt(g, x, y) - z) < 6, `${x}, ${y}: ${floorAt(g, x, y)}`);
  close(96, 96, 0);
  close(400, 300, 32);
  close(600, 300, 160);
  assert.equal(floorAt(g, 900, 300), NO_FLOOR, 'behind the wall');
  assert.equal(floorAt(g, 300, 900), NO_FLOOR, 'no floor');
  assert.ok(Math.abs(g.top - 160) < 6);
  assert.equal(playedGround([], through), null);
});

test('of two floors over each other it is the one the player is on', () => {
  const low = playedGround([[96, 96, 36], [96, 300, 236]], through)!, high = playedGround([[96, 96, 236], [300, 300, 68]], through)!;
  assert.ok(Math.abs(floorAt(low, 96, 300)) < 6, `he is below: ${floorAt(low, 96, 300)}`);
  assert.ok(Math.abs(floorAt(high, 96, 300) - 200) < 6, `he is above: ${floorAt(high, 96, 300)}`);
});

test('a player who is dead at the end: the camera stays up, and no circle opens', () => {
  const dies = (at: number): AboveWorld => world({ livingAt: (t) => [{ slot: 1, at: [0, 0, 36] as Vec3 }, { slot: 2, at: [3000, 2000, 36] as Vec3 }].filter((p) => p.slot !== 1 || t < at) });
  for (const at of [2, 4.7, 4.999]) {
    const way = aboveWay(dies(at), { slot: 1, start: 0, end: 5, flyIn: 1.5 }, 16 / 9)!, wides = Array.from({ length: 301 }, (_, i) => way((i * 5) / 300).wide);
    assert.ok(wides.every((w, i) => !i || Math.abs(w - wides[i - 1]) < 60), `dead at ${at}: no jump`); assert.equal(way(5).down, 0);
  }
  assert.equal(aboveWay(dies(99), { slot: 1, start: 0, end: 5, flyIn: 1.5 }, 16 / 9)!(5).down, 1);
  // in a clip: the circle opens out of the map only where the camera has come down
  const job = { name: 'x', demoPath: 'x', output: { width: 1920, height: 1080, fps: 60, crf: 18 }, clips: [{ id: 'c', highlightId: 'h', slot: 1, demoStart: 0, demoEnd: 10, killTimes: [], effects: [{ id: 'e', type: 'camera', mode: 'above', slot: 1, start: 0, end: 5, move: { flyIn: 1.5 } }], transitionIn: { type: 'cut', duration: 0 } }] } as never;
  const at = (of: AboveWorld) => planJob(job, { headAt: () => null, yawAt: () => null, viewAt: () => null, trace: () => 1, above: () => of } as never).at(5.1).layers[0];
  assert.ok(at(dies(99)).opening); assert.equal(at(dies(4)).opening, undefined); assert.equal(at(dies(4)).firstPerson, true);
});

test('nobody is known: no picture from above', () => {
  assert.equal(aboveWay(world({ livingAt: () => [] }), { slot: 1, start: 0, end: 5, flyIn: 0 }, 16 / 9), null);
  assert.equal(aboveWay(world(), { slot: 1, start: 5, end: 5, flyIn: 0 }, 16 / 9), null);
});
