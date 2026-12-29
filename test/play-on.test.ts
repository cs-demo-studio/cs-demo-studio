// What happens after the last recorded moment (src/demo/playon.ts and who uses it). Run with: node --test test/play-on.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { DemoTimeline, EntityState, SolidMap, Vec3 } from '../src/contract/types.ts';
import { radioEvents } from '../src/audio/catalog.ts';
import type { EntData, TLData, TrackData } from '../src/demo/data.ts';
import { parseDemo } from '../src/demo/index.ts';
import { onLadders, pathAfter, playerAfter, pointOn, solidWorld, thingAfter, type Mover, type Trace, type Way } from '../src/demo/playon.ts';
import { Timeline } from '../src/demo/timeline.ts';
import { trimDemo } from '../src/demo/writer.ts';
import type { StudioModel } from '../src/formats/mdl.ts';
import { detectHighlights } from '../src/highlights/detect.ts';
import { playerGait, type GaitPose } from '../src/render/gait.ts';
import { makeDemo } from './made-up-demo.ts';

type Box = [x0: number, x1: number, z0: number, z1: number];
/** Boxes that are endless in y, as a map's hulls know them: larger by half of what moves (32 wide, 72 or 36 high). */
const world = (...boxes: Box[]): Trace => (hull, a, b) => {
  const side = hull ? 16 : 0, high = hull === 1 ? 36 : hull === 3 ? 18 : 0;
  let fraction = 1, normal: Vec3 | null = null;
  for (const [x0, x1, z0, z1] of boxes) {
    let from = -1, to = 1, n: Vec3 | null = null;
    for (const [k, lo, hi] of [[0, x0 - side, x1 + side], [2, z0 - high, z1 + high]]) {
      const d = b[k] - a[k];
      if (d === 0) { if (a[k] <= lo || a[k] >= hi) from = 2; continue; }
      const t0 = (lo - a[k]) / d, t1 = (hi - a[k]) / d;
      if (Math.min(t0, t1) > from) { from = Math.min(t0, t1); n = k ? [0, 0, -Math.sign(d)] : [-Math.sign(d), 0, 0]; }
      to = Math.min(to, Math.max(t0, t1));
    }
    if (from < 0 && to > 0) return { fraction: 0, endPos: [...a], normal: null };
    if (from >= 0 && from < to && from < fraction) { fraction = Math.max(0, from - 0.001); normal = n; }
  }
  return { fraction, endPos: [0, 1, 2].map((k) => a[k] + (b[k] - a[k]) * fraction) as Vec3, normal };
};
const FLOOR: Box = [-5000, 5000, -100, 0];
const mover = (over: Partial<Mover>): Mover => ({ origin: [0, 0, 36], velocity: [0, 0, 0], air: false, hull: 1, kind: 'alive', ...over });
const near = (a: number, b: number, eps = 0.6): void => assert.ok(Math.abs(a - b) <= eps, `expected ${b}, got ${a}`);
const end = (p: Way): number[] => Array.from(p.points.slice(-3));
const at = (p: Way, t: number): { at: number[]; speed: number[] } => { const o = { at: [0, 0, 0], speed: [0, 0, 0] }; pointOn(p, t, o.at, o.speed); return o; };

test('who stands stays', () => {
  assert.deepEqual(end(pathAfter(mover({}), world(FLOOR))), [0, 0, 36]);
  assert.deepEqual(end(pathAfter(mover({ origin: [0, 0, 100] }), world(FLOOR))), [0, 0, 100], 'also on something that is not known');
});

test('a body in the air falls to the floor as fast as in the game and stays there', () => {
  const p = pathAfter(mover({ origin: [0, 0, 136], kind: 'dead', air: true }), world(FLOOR));
  // 100 units at 800 units/s2 take half a second
  near(at(p, 0.25).at[2], 136 - 25);
  near(at(p, 0.52).at[2], 36);
  near(end(p)[2], 36);
  // a hop, as most have it when they are killed: up first
  const up = pathAfter(mover({ velocity: [0, 0, 268], kind: 'dead', air: true }), world(FLOOR));
  let top = 0;
  for (let i = 2; i < up.points.length; i += 3) top = Math.max(top, up.points[i]);
  near(top - 36, 45, 1);
  near(end(up)[2], 36);
  near(end(pathAfter(mover({ origin: [0, 0, 100], hull: 3, kind: 'dead', air: true }), world(FLOOR)))[2], 18);
});

test('a body thrown aside lands on what is there, with its whole width', () => {
  const thrown = mover({ origin: [0, 0, 60], velocity: [200, 0, 100], kind: 'dead', air: true });
  const free = end(pathAfter(thrown, world(FLOOR)));
  assert.ok(free[0] > 60 && free[0] < 90, `${free[0]}`);
  // a crate whose edge only its side reaches
  near(end(pathAfter(mover({ origin: [0, 0, 120], kind: 'dead', air: true }), world(FLOOR, [10, 80, 0, 40])))[2], 76);
  // against a wall it drops straight down
  const wall = end(pathAfter(thrown, world(FLOOR, [40, 80, 0, 500])));
  near(wall[0], 24, 1); near(wall[2], 36);
});

test('a runner comes to a stop in less than a second, at a wall or an edge before that', () => {
  const run = (...boxes: Box[]): Way => pathAfter(mover({ velocity: [250, 0, 0] }), world(...boxes));
  const p = run(FLOOR);
  assert.ok(end(p)[0] > 40 && end(p)[0] < 70, `${end(p)[0]}`);
  assert.deepEqual(at(p, 1.2).speed, [0, 0, 0]);
  assert.ok(at(p, 0.05).speed[0] > 180, 'he does not stop dead');
  assert.ok(end(run(FLOOR, [40, 80, 0, 200]))[0] <= 24.1);
  const edge = end(run([-5000, 10, -100, 0]));
  assert.ok(edge[0] > 20 && edge[0] <= 26.1, `${edge[0]}`); near(edge[2], 36);
  near(end(run(FLOOR, [30, 5000, 0, 16]))[2], 52);
  near(end(run([-5000, 20, -100, 0], [20, 5000, -100, -16]))[2], 20);
});

test('who runs along a wall goes on along it', () => {
  // (the wall is at x 30: he is 16 wide to either side)
  const at45 = pathAfter(mover({ origin: [13.9, 0, 36], velocity: [170, 170, 0] }), world(FLOOR, [30, 80, 0, 200]));
  assert.ok(end(at45)[1] > 25 && end(at45)[0] <= 14.1, `${end(at45)}`);
});

test('who runs and jumps lands and then stops', () => {
  const p = pathAfter(mover({ origin: [0, 0, 60], velocity: [250, 0, 100], air: true }), world(FLOOR));
  near(end(p)[2], 36);
  assert.ok(end(p)[0] > 120 && end(p)[0] < 180, `${end(p)[0]}`);
  assert.deepEqual(at(p, 2).speed, [0, 0, 0]);
  assert.ok(p.down > 0.3 && p.down < 0.45, `down after ${p.down} s`);
});

test('a weapon stays where it comes down, a grenade bounces and comes to rest', () => {
  const w = pathAfter({ origin: [0, 0, 50], velocity: [200, 0, 100], air: true, hull: 0, kind: 'weapon' }, world(FLOOR));
  near(end(w)[2], 0);
  assert.deepEqual(at(w, 1).speed, [0, 0, 0]);
  const thrown = pathAfter({ origin: [0, 0, 80], velocity: [300, 0, 200], air: true, hull: 0, kind: 'grenade' }, world(FLOOR, [-5000, 5000, 120, 200])), g = thrown.points;
  let bounces = 0;
  for (let i = 3; i < g.length - 3; i += 3) {
    assert.ok(g[i + 2] >= -0.01 && g[i + 2] <= 120.01, `${g[i + 2]}`);
    if (g[i + 2] < g[i - 1] && g[i + 5] > g[i + 2]) bounces++;
  }
  assert.ok(bounces >= 1, `${bounces}`);
  near(end(thrown)[2], 0);
});

test('a grenade on the floor rolls out and lies still, without a stop between two steps', () => {
  for (const velocity of [[600, 0, -100], [300, 0, 0], [900, 0, -400]] as Vec3[]) {
    const p = pathAfter({ origin: [0, 0, 4], velocity, air: true, hull: 0, kind: 'grenade' }, world(FLOOR)), steps: number[] = [];
    for (let i = 3; i < p.points.length; i += 3) steps.push(p.points[i] - p.points[i - 3]);
    const last = steps.findLastIndex((s) => s > 1e-3);
    for (let i = 1; i <= last; i++) assert.ok(steps[i] > steps[i - 1] * 0.7 && steps[i] <= velocity[0] / 100 + 1e-3, `step ${i}: ${steps[i].toFixed(2)} after ${steps[i - 1].toFixed(2)}`);
    assert.ok(steps[last] < 0.5, `it stops from ${(steps[last] * 100).toFixed(0)} units a second`);
    near(end(p)[2], 0);
    assert.ok(p.down > 0.05 && p.down < 1.5, `after ${p.down} s`);
  }
});

/** A player (or a weapon) at `to` who has moved evenly for the last tenths of a second. */
const evenly = (to: Vec3, speed: Vec3) => {
  const n = 40, last = n - 1, ft = Float64Array.from({ length: n }, (_, i) => 10 + i / 100), way = (k: number) => Float64Array.from(ft, (t) => to[k] + speed[k] * (t - ft[last]));
  const player = { present: new Uint8Array(n).fill(1), ox: way(0), oy: way(1), oz: way(2), animtime: ft, gait: new Uint8Array(n), flags: new Uint8Array(n) } as unknown as TrackData;
  const thing = { lifeKey0: [0], lifeKeyN: [n], kFrame: Int32Array.from(ft, (_, i) => i), kMovetype: new Uint8Array(n).fill(6), kox: way(0), koy: way(1), koz: way(2) } as unknown as EntData;
  return { ft, last, player, thing };
};

test('who is on a ladder stays there; a body falls off it, and so does whoever is only near it', () => {
  const map: SolidMap = {
    traceHull: (hull, a, b, model = 0) => world(model === 2 ? [30, 34, 0, 300] : FLOOR)(hull as 1, a, b),
    brushInfo: (n) => (n > 2 ? null : { classname: n === 2 ? 'func_ladder' : 'func_buyzone', solid: false, renderMode: 0 }),
  };
  const on = onLadders(map), trace = solidWorld(map, [])!, goes = (x: number, alive: boolean) => { const p = evenly([x, 0, 150], [0, 0, 200]); return playerAfter(p.player, p.ft, p.last, alive, trace, on); };
  assert.deepEqual([on(1, [18, 0, 150]), on(1, [10, 0, 150]), on(1, [18, 0, 360]), onLadders(null)(1, [0, 0, 0])], [true, false, false, false]);
  assert.equal(goes(18, true), null);
  near(end(goes(18, false)!)[2], 36);
  near(end(goes(10, true)!)[2], 36);
});

test('a weapon that touches a wall in the last moment falls', () => {
  // (the demo rounds places: it is a twentieth of a unit inside)
  const { ft, last, thing } = evenly([40.05, 0, 200], [20, 0, 10]);
  near(end(thingAfter(thing, 0, ft, last, world(FLOOR, [40, 80, 0, 500]))!)[2], 0);
});

test('a door that has turned is where it has turned to', () => {
  const map: SolidMap = { traceHull: (hull, a, b, model = 0) => world(model ? [-4, 4, 0, 96] : FLOOR)(hull as 1, a, b), brushInfo: () => ({ classname: 'func_door_rotating', solid: true, renderMode: 0 }) };
  const door = (yaw: number) => solidWorld(map, [{ kind: 'brush', model: '*1', origin: [300, 0, 0], angles: [0, yaw, 0] } as EntityState])!;
  // shut it stands across x, and turned by a quarter across y
  const x = (yaw: number) => door(yaw)(1, [200, 100, 40], [400, 100, 40]), y = (yaw: number) => door(yaw)(1, [350, -100, 40], [350, 100, 40]);
  near(x(0).endPos[0], 280); near(y(90).endPos[1], -20);
  assert.deepEqual([x(0).normal, y(90).normal].map((n) => n!.map((v) => Math.round(v * 1000) / 1000 + 0)), [[-1, 0, 0], [0, -1, 0]]);
  assert.deepEqual([x(90).fraction, y(0).fraction], [1, 1]);
});

test('solid brush entities count, where they stand', () => {
  const crate: Box = [-32, 32, 0, 64], ask = world(FLOOR), part = world(crate);
  const map: SolidMap = { traceHull: (hull, a, b, model = 0) => (model ? part : ask)(hull as 0, a, b) as never, brushInfo: (n) => ({ classname: n === 1 ? 'func_wall' : 'func_illusionary', solid: n === 1, renderMode: 0 }) };
  const brush = (model: string, x: number): EntityState => ({ kind: 'brush', model, origin: [x, 0, 0] }) as EntityState;
  const fall = (x: number, ...all: EntityState[]): number => end(pathAfter(mover({ origin: [x, 0, 200], kind: 'dead', air: true }), solidWorld(map, all)!))[2];
  near(fall(300, brush('*1', 300)), 100);
  near(fall(0, brush('*1', 300)), 36);
  near(fall(300, brush('*2', 300)), 36);
  assert.equal(solidWorld(null, []), null);
});

test('a place on the path between two steps, before it and after it', () => {
  const p: Way = { points: new Float32Array([0, 0, 0, 1, 2, 3, 3, 4, 5]), down: 0 };
  assert.deepEqual(at(p, 0.005), { at: [0.5, 1, 1.5], speed: [100, 200, 300] });
  assert.deepEqual(at(p, -1).at, [0, 0, 0]);
  assert.deepEqual(at(p, 9), { at: [3, 4, 5], speed: [0, 0, 0] });
});

// ---------------------------------------------------------------- a demo that stops right after a kill

/** The made-up match (or what comes `from` a moment on) as a server records it that stops at `end`, on an endless flat floor (the players stand at 36). */
const stopped = (end: number, options: { from?: number; hltv?: boolean; change?: (d: TLData, last: number) => void } = {}): Timeline => {
  const data = parseDemo(trimDemo(makeDemo({ hltv: options.hltv }).bytes, { start: options.from ?? 0, end }).bytes, { fileName: 'made-up.dem' }) as unknown as TLData;
  options.change?.(data, data.frameTime.length - 1);
  return new Timeline(data);
};
const flat: SolidMap = { traceHull: (hull, a, b) => world(FLOOR)(hull as 0 | 1 | 3, a, b), brushInfo: () => null };
const lengths = (tl: Timeline): number[] => [tl.info.recordedEnd!, tl.info.endTime].map((t) => Math.round(t * 10) / 10);

test('a demo plays to three seconds after its last kill or round, and no longer', () => {
  assert.deepEqual(lengths(stopped(15.1)), [15.1, 18], 'the kill at 15');
  assert.deepEqual(lengths(stopped(16.5)), [16.5, 18]);
  assert.deepEqual(lengths(stopped(20)), [20, 21], 'the kill at 18');
  assert.deepEqual(lengths(stopped(27)), [27, 27], 'enough was recorded');
  // (in the middle of a round nothing has ended)
  assert.deepEqual(lengths(stopped(33)), [33, 33]);
  assert.deepEqual(lengths(stopped(2)), [2, 2]);
});

for (const hltv of [false, true]) {
  test(`${hltv ? 'HLTV' : 'own recording'}: one that stops in the freeze time stays in it`, () => {
    // (round 2 starts at 30 with three seconds of it)
    const tl = stopped(30.6, { hltv }), end = tl.info.recordedEnd!, clock = (t: number) => { const c = tl.roundClockAt(end + t); return [c.phase, Math.round(c.secondsLeft)]; };
    assert.deepEqual([0, 0.1, 0.4].map((t) => clock(t)[0]), ['freeze', 'freeze', 'freeze']);
    near(tl.roundClockAt(end).secondsLeft, 33 - 30.6, 0.1);
    near(tl.roundClockAt(end).secondsLeft - tl.roundClockAt(end + 0.4).secondsLeft, 0.4, 0.001);
    assert.deepEqual([clock(3)[0], clock(4)[1]], ['live', clock(3)[1] as number - 1], 'and then the round would have begun');
    assert.deepEqual(radioEvents(tl).filter((x) => x.time > end), [], 'nobody says go');
  });
}

test('its last clip has its seconds, and an older version is asked about the recorded ones', () => {
  const tl = stopped(55.1, { from: 30 }), last = detectHighlights(tl, null).find((h) => h.kind === 'clutch')!;
  assert.deepEqual([last.badges, last.kills.map((k) => Math.round(k.time))], [['1v2 clutch', '2K'], [22, 25]]);
  near(last.end - last.kills[1].time, 3, 0.002);
  near(last.foundAs!.end, tl.info.recordedEnd!, 0.001);
});

for (const hltv of [false, true]) {
  test(`${hltv ? 'HLTV' : 'own recording'}: whoever ran when it stopped comes to a stop, and nobody jumps`, () => {
    const tl = stopped(15.1, { hltv }), end = tl.info.recordedEnd!, slots = tl.players.map((p) => p.slot);
    const at = (slot: number, t: number) => tl.playerAt(slot, t)!, runs = slots.filter((s) => at(s, end).alive && Math.hypot(...at(s, end).velocity) > 50);
    assert.ok(runs.length >= 3, `${runs.length} are running`);
    const before = slots.map((s) => at(s, end - 0.3).origin), then = slots.map((s) => at(s, end).origin);
    tl.playOn(flat);
    // nothing that was recorded is changed
    assert.deepEqual(slots.map((s) => at(s, end - 0.3).origin), before);
    assert.deepEqual(slots.map((s) => at(s, end).origin), then);
    for (const s of slots) {
      let was = at(s, end - 0.02).origin;
      for (let t = end - 0.01; t < end + 1.5; t += 0.01) {
        const p = at(s, t).origin, step = Math.hypot(p[0] - was[0], p[1] - was[1], p[2] - was[2]);
        assert.ok(step < 4, `player ${s} jumps ${step.toFixed(1)} units ${(t - end).toFixed(2)} s after the end`);
        was = p;
      }
      const rest = at(s, end + 2);
      assert.deepEqual(rest.velocity, [0, 0, 0]);
      if (rest.alive) assert.equal(rest.gaitSequence, 1, 'he stands');
    }
    const far = runs.map((s) => Math.hypot(at(s, end + 2).origin[0] - at(s, end).origin[0], at(s, end + 2).origin[1] - at(s, end).origin[1]));
    assert.ok(far.every((d) => d > 5 && d < 100), `${far.map((d) => d.toFixed(0))}`);
    // without a map everybody stays where he was, and stands
    tl.playOn(null);
    for (const s of runs) assert.deepEqual([at(s, end + 1).origin, at(s, end + 1).velocity, at(s, end + 1).gaitSequence], [at(s, end + 2).origin, [0, 0, 0], 1]);
  });
}

test('the eyes of the player who recorded go with him, and the kick of his last shot wears off', () => {
  const RECORDER = 4;
  const tl = stopped(15.1, { change: (d, last) => { for (let f = last - 3; f <= last; f++) { d.pov.punchP[f] = -4; d.pov.pitch[f] = 6; } } }), end = tl.info.recordedEnd!;
  tl.playOn(flat);
  const eye = (t: number) => tl.recorderViewAt(t)!, body = (t: number) => tl.playerAt(RECORDER, t)!.origin;
  for (const t of [0.3, 1, 2.5]) for (const k of [0, 1]) near(eye(end + t).origin[k] - body(end + t)[k], eye(end + 2.9).origin[k] - body(end + 2.9)[k], 6);
  assert.ok(Math.hypot(eye(end + 2).origin[0] - eye(end).origin[0], eye(end + 2).origin[1] - eye(end).origin[1]) > 5, 'he was running');
  // (the kick is in the recorded angles, so what is lost of it goes back into them)
  assert.deepEqual([eye(end).angles[0], eye(end).punchAngle[0]].map(Math.round), [6, -4]);
  assert.deepEqual([eye(end + 1).angles[0], eye(end + 1).punchAngle[0]].map((v) => Math.round(v) + 0), [10, 0]);
  near(eye(end + 1).bob!, 0, 0);
  // a camera that flies out of his eyes begins with the same angles
  for (const t of [0.03, 0.1, 0.2, 1]) near(tl.playerAt(RECORDER, end + t)!.viewAngles[0], eye(end + t).angles[0], 0.35);
});

test('a player in a jump lands, crouching or not, and stands only then', () => {
  for (const duck of [0, 1]) {
    // one on his way up; the other falls and pulls his legs up, so that his middle is where it was a quarter of a second ago
    const tl = stopped(15.1, { change: (d, last) => {
      const t = d.tracks.find((x) => x.slot === 2)!;
      for (let f = last - 9; f <= last; f++) {
        t.gait[f] = duck ? 5 : 6;
        t.flags[f] = 2 | duck;
        t.oz[f] = 66 + (duck ? -72 : 150) * (t.animtime[f] - t.animtime[last]) + (duck && f > last - 3 ? 18 : 0);
      }
    } }), end = tl.info.recordedEnd!, at = (t: number) => tl.playerAt(2, end + t)!;
    tl.playOn(flat);
    const legs = [at(0.001).gaitSequence];
    let top = -1e9;
    for (let t = 0.01; t < 2.5; t += 0.01) { top = Math.max(top, at(t).origin[2]); if (at(t).gaitSequence !== legs.at(-1)) legs.push(at(t).gaitSequence); }
    assert.ok(duck || top > 71, `he goes on up: ${top.toFixed(1)}`);
    near(at(2.5).origin[2], duck ? 18 : 36);
    assert.deepEqual(legs, duck ? [5, 2] : [6, 3, 1], 'he walks on when he is down, and stands');
  }
});

test('beside a wall, past an edge and half way into a crouch nobody freezes', () => {
  const y = (tl: Timeline, t: number) => tl.playerAt(2, tl.info.recordedEnd! + t)!, solid = (...boxes: Box[]): SolidMap => ({ traceHull: (hull, a, b) => world(...boxes)(hull as 0 | 1 | 3, a, b), brushInfo: () => null });
  // the demo rounds places: he is a twentieth of a unit inside the wall he runs along
  const beside = stopped(15.1), from = y(beside, 0).origin;
  beside.playOn(solid(FLOOR, [beside.playerAt(2, 99)!.origin[0] + 15.95, 5000, 0, 200]));
  assert.ok(Math.hypot(y(beside, 2).origin[0] - from[0], y(beside, 2).origin[1] - from[1]) > 10);
  // he has just left the edge and has only begun to fall
  const over = stopped(15.1, { change: (d, last) => { const t = d.tracks.find((x) => x.slot === 2)!; t.oz[last - 1] -= 0.3; t.oz[last] -= 0.9; } });
  over.playOn(solid([over.playerAt(2, 99)!.origin[0] + 17, 5000, -100, 0], [-5000, 5000, -400, -300]));
  near(y(over, 2.5).origin[2], -264, 1);
  // his eyes are on their way down, his legs still stand: so does he
  const eyes = stopped(15.1, { change: (d, last) => { const t = d.tracks.find((x) => x.slot === 2)!; t.flags[last] |= 1; } });
  eyes.playOn(flat);
  assert.deepEqual([y(eyes, 2.5).gaitSequence, Math.round(y(eyes, 2.5).origin[2])], [1, 36]);
});

test('the view of a player who watches others does not turn', () => {
  const tl = stopped(15.1, { change: (d, last) => { for (let f = last - 5; f <= last; f++) { d.pov.obsMode[f] = 2; d.pov.punchR[f] = 7; d.pov.roll[f] = 0; } } }), end = tl.info.recordedEnd!;
  tl.playOn(flat);
  assert.deepEqual([0.05, 0.5, 2].map((t) => tl.recorderViewAt(end + t)!.angles[2] + 0), [0, 0, 0]);
});

test('a knife is swung once, not again and again', () => {
  const tl = stopped(15.1, { change: (d, last) => { for (const t of d.tracks) { t.seq[last] = 76; t.frame[last] = 0; t.animtime[last] = d.frameTime[last]; } } }), end = tl.info.recordedEnd!;
  assert.deepEqual([1, 1.4, 2.5].map((t) => tl.playerAt(1, end + t)!.sequence), [76, 75, 75]);
});

test('the legs of a player who has stopped turn to where he looks, without a jerk', () => {
  // he stands and has just turned by 80 degrees when the recording stops
  const times = Float64Array.from({ length: 101 }, (_, i) => i / 100);
  const tl = {
    info: { endTime: 4 }, frameTimes: times,
    gaitSample: (_slot: number, t: number, out: Float64Array) => { out.set([0, 0, 36, t < 0.97 ? 0 : 80, 1, 1]); return true; },
  } as unknown as DemoTimeline;
  const model = { sequences: Array.from({ length: 10 }, () => ({ numFrames: 30, linearMovement: [0, 0, 0], fps: 30 })) } as unknown as StudioModel;
  const yaw = (t: number): number => { const out: GaitPose = { bodyYaw: 0, blendYaw: 0, frame: 0 }; assert.ok(playerGait(tl, 1, model, t, out)); return out.bodyYaw; };
  let was = yaw(1);
  for (let t = 1.01; t < 4; t += 0.01) { const now = yaw(t); assert.ok(Math.abs(now - was) < 8, `${(now - was).toFixed(0)} degrees at ${t.toFixed(2)}`); was = now; }
});
