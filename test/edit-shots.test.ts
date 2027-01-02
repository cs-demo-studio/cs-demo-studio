// The shots of a clip (src/edit/shots.ts) and the flight into a player's eyes (src/clips/moves.ts).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makePath } from '../src/clips/campath.ts';
import { inEyes, INSIDE_HEAD, MOVE_DEFAULTS, movePose, moveSpec, orbitPose, type MoveWorld } from '../src/clips/moves.ts';
import {
  ANGLE, againItem, angleCamera, angleSpan, canCut, changeShot, cutShot, edgeRange, flights, isAgain, isEyes, joinShot, layShot, moveCut, moveEdge, ownEffect, setEdge, shotIndexAt, shotsOf, type CameraEffect,
} from '../src/edit/shots.ts';
import { readEffect, validEffect } from '../src/highlights/edit.ts';
import type { Highlight, HighlightKill, MovieItem } from '../src/highlights/types.ts';

const OWN = 3;
const item = (effects: MovieItem['effects'] = []): MovieItem => ({ id: 'it-1', clipId: 'c', start: 100, end: 116, effects, transitionIn: 'cut' });
const cam = (mode: CameraEffect['mode'], start: number, end: number, slot = OWN, id = `${mode}-${start}`): CameraEffect => ({ id, type: 'camera', mode, slot, start, end });
const look = (it: MovieItem): string[] => shotsOf(it).map((s) => `${+s.start.toFixed(3)}-${+s.end.toFixed(3)} ${s.effect ? s.effect.mode : 'eyes'}`);
const kill = (time: number, victim = 7): HighlightKill => ({ time, victim, weapon: 'ak47', headshot: false, tags: [] });

test('a clip without a camera is one shot in first person', () => {
  assert.deepEqual(look(item()), ['100-116 eyes']);
  assert.equal(isEyes(shotsOf(item())[0], OWN), true);
});

test('shots are what the camera effects show, the later in the list on top', () => {
  assert.deepEqual(look(item([cam('follow', 100, 103), cam('victim', 108, 110, 7)])), ['100-103 follow', '103-108 eyes', '108-110 victim', '110-116 eyes']);
  // an orbit over the whole clip with a victim's view on top of its middle: three shots, two of one effect
  const it = item([cam('orbit', 90, 130), cam('victim', 108, 110, 7)]);
  assert.deepEqual(look(it), ['100-108 orbit', '108-110 victim', '110-116 orbit']);
  assert.equal(shotsOf(it)[0].effect, shotsOf(it)[2].effect);
});

test('a cut makes two shots with the same camera, and only where there is room', () => {
  const it = item();
  assert.ok(cutShot(it, OWN, 104));
  assert.deepEqual(look(it), ['100-104 eyes', '104-116 pov']);
  assert.equal(isEyes(shotsOf(it)[1], OWN), true);
  assert.equal(canCut(it, 104.05), false, 'too near to the other cut');
  assert.equal(canCut(it, 100.05), false, 'too near to the start');
  assert.equal(cutShot(it, OWN, 115.95), null);
  assert.ok(cutShot(it, OWN, 110));
  assert.deepEqual(look(it), ['100-104 eyes', '104-110 pov', '110-116 pov']);
});

test('a shot gets another camera and the others keep theirs', () => {
  const it = item();
  cutShot(it, OWN, 104);
  changeShot(it, shotsOf(it)[0], cam('follow', 0, 0), OWN);
  assert.deepEqual(look(it), ['100-104 follow', '104-116 pov']);
  changeShot(it, shotsOf(it)[1], cam('victim', 0, 0, 7), OWN);
  assert.deepEqual(look(it), ['100-104 follow', '104-116 victim']);
  changeShot(it, shotsOf(it)[1], null, OWN);
  assert.deepEqual(look(it), ['100-104 follow', '104-116 eyes'], 'first person again: nothing has to be stored');
  assert.equal(it.effects.length, 1);
});

test('changing one of two shots of the same effect leaves the other alone', () => {
  const it = item([cam('orbit', 100, 116), cam('victim', 108, 110, 7)]);
  changeShot(it, shotsOf(it)[2], cam('follow', 0, 0), OWN);
  assert.deepEqual(look(it), ['100-108 orbit', '108-110 victim', '110-116 follow']);
  changeShot(it, shotsOf(it)[1], null, OWN);
  assert.deepEqual(look(it), ['100-108 orbit', '108-110 pov', '110-116 follow'], 'the orbit is under it: first person has to be said');
});

test('a shot that is taken out is filled by its neighbour', () => {
  const it = item([cam('follow', 100, 103), cam('victim', 108, 110, 7)]);
  joinShot(it, 2);
  assert.deepEqual(look(it), ['100-103 follow', '103-116 eyes']);
  joinShot(it, 0);
  assert.deepEqual(look(it), ['100-116 eyes']);
  assert.equal(it.effects.length, 0);
  const two = item([cam('follow', 100, 105), cam('orbit', 105, 116)]);
  joinShot(two, 1);
  assert.deepEqual(look(two), ['100-116 follow']);
});

test('a cut can be moved until one of its shots gets too short', () => {
  const it = item([cam('follow', 100, 103), cam('orbit', 103, 116)]);
  assert.equal(moveCut(it, 1, 105), 105);
  assert.deepEqual(look(it), ['100-105 follow', '105-116 orbit']);
  assert.equal(moveCut(it, 1, 90), 100.1);
  const own = item([cam('victim', 108, 110, 7)]);
  moveCut(own, 1, 107);
  moveCut(own, 2, 112);
  assert.deepEqual(look(own), ['100-107 eyes', '107-112 victim', '112-116 eyes']);
});

test('a camera laid over others takes the place of those it covers', () => {
  const it = item([cam('follow', 104, 106), cam('orbit', 105, 112)]);
  layShot(it, cam('victim', 103, 107, 7));
  assert.deepEqual(look(it), ['100-103 eyes', '103-107 victim', '107-112 orbit', '112-116 eyes']);
  assert.equal(it.effects.length, 2);
});

test('the shot at a time: a cut belongs to the shot after it', () => {
  const s = shotsOf(item([cam('follow', 100, 103)]));
  assert.deepEqual([99, 100, 102.9, 103, 115.9, 120].map((t) => shotIndexAt(s, t)), [0, 0, 0, 1, 1, 1]);
});

test('ready-made angles come before the kill, never over it or over the one before', () => {
  const kills = [kill(105), kill(106.5), kill(112)], it = item();
  const fly = angleSpan('fly-in', kills, 0, it)!;
  assert.ok(Math.abs(fly.end - (105 - ANGLE.flyLand)) < 1e-6 && fly.start >= 100 && fly.end - fly.start <= ANGLE.lead + 0.31);
  assert.equal(angleSpan('fly-in', kills, 1, it), null, 'the kills are too near to each other');
  const enemy = angleSpan('enemy', kills, 2, it)!;
  assert.ok(enemy.end < 112 && enemy.start > 106.5);
  const out = angleSpan('fly-out', kills, 2, it)!;
  assert.ok(out.start > 112 && out.end <= 116);
  assert.equal(angleSpan('fly-out', kills, 0, it), null, 'no room before the next kill');
  // a kill right at the start of the clip has nothing before it
  assert.equal(angleSpan('fly-in', [kill(100.6)], 0, it), null);
});

test('the enemy is seen before he dies, the flight is on the clip\'s own player', () => {
  const s = { start: 100, end: 102.4 };
  assert.equal(angleCamera('enemy', kill(105), OWN, s).slot, 7);
  const e = angleCamera('fly-in', kill(105), OWN, s);
  assert.equal(e.slot, OWN);
  assert.ok(e.move!.flyIn! > 1 && e.move!.flyIn! <= 2.4 && e.move!.flyOut === undefined);
  // an older version of the program reads it as a plain follow camera, this one keeps the flight
  assert.deepEqual(readEffect(JSON.parse(JSON.stringify(e))), e);
});

test('the same kill again is an item of its own right around it, slower', () => {
  const it = item(), again = againItem(it, { slot: OWN } as Highlight, kill(105), { min: 0, max: 1000 }, { mode: 'victim' });
  assert.deepEqual([again.start, again.end], [103.5, 105.6]);
  assert.equal(again.speed!.points[0].speed, ANGLE.again.speed);
  assert.deepEqual(look(again), ['103.5-105.6 victim']);
  assert.equal(shotsOf(again)[0].effect!.slot, 7);
  assert.equal(isAgain([it, again], again), true);
  assert.equal(isAgain([it, again], it), false);
  const cut: MovieItem = { ...item(), id: 'it-2', start: 116, end: 120 };
  assert.equal(isAgain([it, cut], cut), false, 'the second half of a split clip shows nothing twice');
  const short = { ...again, start: 109.8, end: 110.05 };
  assert.equal(isAgain([it, short], short), true, 'however short it is');
});

// ---------------------------------------------------------------- the flight

const world: MoveWorld = {
  headAt: (_s, t) => [10 * t, 0, 64],
  yawAt: () => 30,
  viewAt: (_s, t) => [t, 30, 0],
  trace: () => 1,
};

test('a flight ends exactly in the player\'s eyes and leaves its own place gently', () => {
  const e: CameraEffect = { ...cam('follow', 0, 4), move: { ...MOVE_DEFAULTS.follow, distance: 200, height: 50, flyIn: 2 } };
  const m = moveSpec(e)!;
  assert.equal(m.flyIn, 2);
  const at = movePose(world, m, 4)!, eyes = world.headAt(OWN, 4)!;
  at.origin.forEach((v, i) => assert.ok(Math.abs(v - eyes[i]) < 1e-6));
  assert.ok(Math.abs(at.angles[0] - 4) < 1e-6 && Math.abs(at.angles[1] - 30) < 1e-6);
  assert.equal(at.inside, OWN, 'the body is not drawn while the camera is in its head');
  assert.equal(at.arrived, true, 'and the first person view takes over, with the weapon');
  assert.equal(movePose(world, m, 3.4)!.arrived, undefined);
  const plain = moveSpec({ ...e, move: { ...e.move, flyIn: undefined } })!;
  assert.deepEqual(movePose(world, m, 1.9), movePose(world, plain, 1.9), 'before the flight nothing is different');
  assert.equal(inEyes(m, 2), 0);
  assert.equal(inEyes(m, 4), 1);
  // no jump anywhere on the way: small steps in time are small steps on the way
  let last = movePose(world, m, 2)!;
  for (let t = 2.02; t <= 4; t += 0.02) {
    const now = movePose(world, m, t)!, step = Math.hypot(...now.origin.map((v, i) => v - last.origin[i]));
    assert.ok(step < 5, `${step} units at ${t}`);
    last = now;
  }
  const far = movePose(world, m, 3)!, head = world.headAt(OWN, 3)!;
  assert.ok(Math.hypot(...far.origin.map((v, i) => v - head[i])) > INSIDE_HEAD && far.inside === undefined);
});

test('out of the eyes is the same the other way round', () => {
  const m = moveSpec({ ...cam('follow', 0, 4), move: { flyOut: 1.5 } })!;
  assert.deepEqual([inEyes(m, 0), inEyes(m, 1.5), inEyes(m, 3)], [1, 0, 0]);
  assert.equal(moveSpec({ ...cam('follow', 0, 4), move: { flyIn: -3, flyOut: NaN } })!.flyIn, undefined);
  assert.equal(moveSpec({ ...cam('follow', 0, 4), move: { flyIn: 90 } })!.flyIn, 4, 'not longer than the shot');
});

// ---------------------------------------------------------------- paths, and many steps

const pathOf = (start: number, end: number, n = 3): CameraEffect => ({ ...cam('path', start, end), keys: Array.from({ length: n }, (_, i) => ({ id: `k${i}`, time: start + ((end - start) * i) / (n - 1), origin: [i * 100, i * i * 20, 64] as [number, number, number], angles: [0, i * 30, 0] as [number, number, number], fov: 90 })) });
/** An effect as it is after saving and opening. */
const opened = (it: MovieItem): MovieItem => ({ ...it, effects: it.effects.map((e) => readEffect(JSON.parse(JSON.stringify(e)))!) });

test('a path that is cut off shows the same as before up to the cut, and one that goes on holds its picture', () => {
  const e = pathOf(100, 108), before = makePath(e.keys)!;
  setEdge(e, 'end', 106);
  assert.deepEqual([e.start, e.end, e.keys!.length], [100, 106, 3]);
  const last = e.keys![2], there = before.at(106);
  last.origin.forEach((v, i) => assert.ok(Math.abs(v - there.origin[i]) < 0.01));
  setEdge(e, 'end', 110);
  assert.deepEqual([e.end, e.keys!.length], [110, 4]);
  assert.deepEqual(e.keys![3].origin, e.keys![2].origin, 'it stands still from there on');
  setEdge(e, 'end', 112);
  assert.deepEqual([e.end, e.keys!.length], [112, 4], 'the key that holds it moves along');
  setEdge(e, 'start', 111);
  assert.deepEqual([e.start, e.end], [111, 112]);
  const still = { ...pathOf(100, 108), keys: pathOf(100, 108).keys!.slice(0, 1) };
  setEdge(still, 'start', 103);
  assert.deepEqual([still.start, still.end, still.keys![0].time], [103, 108, 103]);
});

test('beside a path: taking a camera out, cutting and moving a border hold after saving and opening', () => {
  for (const act of [
    (it: MovieItem) => joinShot(it, 1), (it: MovieItem) => joinShot(it, 0), (it: MovieItem) => { cutShot(it, OWN, 103); },
    (it: MovieItem) => { moveCut(it, 1, 109); }, (it: MovieItem) => { moveCut(it, 1, 102); },
  ]) {
    const it = item([pathOf(100, 106), cam('follow', 106, 116)]);
    act(it);
    assert.deepEqual(look(opened(it)), look(it));
    assert.deepEqual(opened(it).effects.map((e) => [e.start, e.end]), it.effects.map((e) => [e.start, e.end]));
  }
});

test('taking out one camera leaves the others that lie on the same one alone', () => {
  const it = item([cam('orbit', 100, 116), cam('victim', 104, 106, 7), cam('follow', 110, 112)]);
  joinShot(it, 3);
  assert.deepEqual(look(it), ['100-104 orbit', '104-106 victim', '106-116 orbit']);
  const under = item([cam('orbit', 104, 116), cam('victim', 100, 108, 7)]);
  joinShot(under, 1);
  assert.deepEqual(look(under), ['100-116 victim']);
  const left = item([cam('orbit', 106, 112), cam('victim', 104, 108, 7)]);
  joinShot(left, 1);
  assert.deepEqual(look(left), ['100-108 eyes', '108-112 orbit', '112-116 eyes'], 'the part of the orbit under it does not come out');
});

test('many random steps show what a plain list of cameras says', () => {
  let seed = Number(process.argv[2] ?? 12345);
  const rnd = () => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  type Row = { start: number; mode: string };
  /** What is seen: neighbours with the same kind of camera are one stretch here. */
  const seen = (rows: Row[]) => rows.filter((r, i) => !i || rows[i - 1].mode !== r.mode).map((r) => `${r.start.toFixed(3)} ${r.mode}`);
  for (let n = 0; n < 500; n++) {
    const it = item();
    const said: string[] = [];
    const shown = (x = it): Row[] => shotsOf(x).map((s) => ({ start: +s.start.toFixed(3), mode: isEyes(s, OWN) ? 'eyes' : s.effect!.mode }));
    for (let k = 0; k < 14; k++) {
      const shots = shotsOf(it), i = Math.floor(rnd() * shots.length), what = Math.floor(rnd() * 5);
      let model = shown(), count: (now: number) => boolean = (now) => now === shots.length;
      if (what === 0) {
        const t = Math.round((100 + rnd() * 16) * 100) / 100, can = canCut(it, t);
        assert.equal(!!cutShot(it, OWN, t), can);
        if (can) count = (now) => now === shots.length + 1;
        said.push(`cut ${t}`);
      } else if (what === 1) {
        const mode = (['pov', 'victim', 'follow', 'orbit', 'path'] as const)[Math.floor(rnd() * 5)];
        const { start, end } = shots[i], made = mode === 'pov' ? null : mode === 'path' ? pathOf(start, end) : cam(mode, start, end, mode === 'victim' ? 7 : OWN, `x${n}-${k}`);
        changeShot(it, shots[i], made, OWN);
        model[i].mode = mode === 'pov' ? 'eyes' : mode;
        said.push(`${i} is ${mode}`);
      } else if (what === 2 && shots.length > 1) {
        joinShot(it, i);
        if (i > 0) model.splice(i, 1); else { model.splice(0, 1); model[0].start = 100; }
        count = (now) => now < shots.length;
        said.push(`out ${i}`);
      } else if (what === 3 && i > 0) {
        model[i].start = +moveCut(it, i, 100 + rnd() * 16)!.toFixed(3);
        said.push(`border ${i} to ${model[i].start}`);
      } else if (what === 4) {
        const start = Math.round((100 + rnd() * 12) * 100) / 100, end = Math.round((start + 0.5 + rnd() * 3) * 100) / 100, last = model.filter((m) => m.start <= end + 0.004).at(-1)!;
        layShot(it, cam('victim', start, end, 7, `y${n}-${k}`));
        model = [...model.filter((m) => m.start < start - 0.004), { start, mode: 'victim' }, { start: end, mode: last.mode }, ...model.filter((m) => m.start > end + 0.004)];
        // (a piece of time that is too short to be one)
        model = model.filter((m, x) => (model[x + 1]?.start ?? 116) - m.start > 0.004);
        count = () => true;
        said.push(`victim ${start} to ${end}`);
      }
      assert.deepEqual(seen(shown()), seen(model), said.join(', '));
      assert.ok(count(shotsOf(it).length), `${shots.length} cameras, then ${shotsOf(it).length}: ${said.join(', ')}`);
      assert.deepEqual(shown(opened(it)), shown(), `opened again after ${said.join(', ')}`);
      for (const e of it.effects) assert.ok(validEffect(e) && e.end > e.start, said.join(', '));
    }
  }
});

test('an orbit that is cut goes on where it is and as fast as before, also while its player turns', () => {
  const world = { headAt: (_s: number, t: number) => [t * 10, 0, 64] as [number, number, number], yawAt: (_s: number, t: number) => t * 9, viewAt: () => [0, 0, 0] as [number, number, number], trace: () => 1 };
  const it = item([{ ...cam('orbit', 100, 116), move: { distance: 120, height: 30, startAngle: 40, turn: 270 } }]), whole = moveSpec(it.effects[0] as CameraEffect)!;
  const before = [101, 106, 107, 111, 115.9].map((t) => orbitPose(world, whole, t)!);
  assert.ok(cutShot(it, OWN, 106.5, world));
  const at = (t: number) => orbitPose(world, moveSpec(shotsOf(it)[shotIndexAt(shotsOf(it), t)].effect!)!, t)!;
  [101, 106, 107, 111, 115.9].forEach((t, i) => { for (let k = 0; k < 3; k++) assert.ok(Math.abs(at(t).origin[k] - before[i].origin[k]) < 0.02, `at ${t}`); });
});

test('a flight is at the border the eye sees, not under the next camera', () => {
  const it = item([{ ...cam('orbit', 100, 116), move: { turn: 180, flyIn: 1 } }]);
  assert.deepEqual(flights(shotsOf(it)[0]), { in: 1, out: 0 });
  cutShot(it, OWN, 108);
  changeShot(it, shotsOf(it)[1], null, OWN);
  assert.deepEqual(flights(shotsOf(it)[0]), { in: 0, out: 0 }, 'the end of the orbit is hidden now');
  const e = ownEffect(it, shotsOf(it)[0], null)!;
  assert.deepEqual([e.end, e.move?.turn, e.move?.flyIn], [108, 90, undefined]);
  e.move!.flyIn = 0.8;
  assert.deepEqual(flights(shotsOf(it)[0]), { in: 0.8, out: 0 });
});

test('a camera that ends earlier: what was there before it goes on', () => {
  const it = item([cam('follow', 104, 116)]);
  moveEdge(it, 1, 'end', 107);
  assert.deepEqual(look(it), ['100-104 eyes', '104-107 follow', '107-116 eyes']);
  // on top of another camera it is that one
  const two = item([cam('orbit', 100, 116), cam('victim', 108, 116, 7)]);
  moveEdge(two, 1, 'end', 110);
  assert.deepEqual(look(two), ['100-108 orbit', '108-110 victim', '110-116 orbit']);
  // and when the next one is another camera, that one begins earlier
  const next = item([cam('follow', 102, 106), cam('victim', 106, 110, 7)]);
  moveEdge(next, 1, 'end', 104);
  assert.deepEqual(look(next), ['100-102 eyes', '102-104 follow', '104-110 victim', '110-116 eyes']);
});

test('a camera that lasts longer takes the first person beside it, all of it if need be, and leaves another camera half a second', () => {
  const made = (): MovieItem => item([cam('follow', 102, 104), cam('victim', 106, 110, 7)]);
  let it = made();
  assert.deepEqual(edgeRange(it, 1, 'end'), { start: 102.1, end: 106 });
  moveEdge(it, 1, 'end', 105);
  assert.deepEqual(look(it), ['100-102 eyes', '102-105 follow', '105-106 eyes', '106-110 victim', '110-116 eyes']);
  it = made();
  moveEdge(it, 1, 'end', 106);
  assert.deepEqual(look(it), ['100-102 eyes', '102-106 follow', '106-110 victim', '110-116 eyes']);
  moveEdge(it, 1, 'end', 115);
  assert.deepEqual(look(it), ['100-102 eyes', '102-109.5 follow', '109.5-110 victim', '110-116 eyes']);
  it = made();
  moveEdge(it, 1, 'start', 0);
  assert.deepEqual(look(it), ['100-104 follow', '104-106 eyes', '106-110 victim', '110-116 eyes']);
  it = made();
  moveEdge(it, 4, 'start', 90);
  assert.deepEqual(look(it), ['100-102 eyes', '102-104 follow', '104-106 eyes', '106-106.5 victim', '106.5-116 eyes'], 'the clip\'s own first person as well');
  it = made();
  moveEdge(it, 2, 'end', 108);
  assert.deepEqual(look(it), ['100-102 eyes', '102-104 follow', '104-108 eyes', '108-110 victim', '110-116 eyes']);
});

test('a path that lasts longer is flown slower and is the same one again on the way back; a flight takes its part', () => {
  const at = (time: number, x: number) => ({ id: `k${time}`, time, origin: [x, 0, 0] as [number, number, number], angles: [0, 0, 0] as [number, number, number], fov: 90 });
  const path: CameraEffect = { ...cam('path', 102, 106), keys: [at(102, 0), at(103, 10), at(106, 50)] }, it = item([path]);
  moveEdge(it, 1, 'end', 110);
  assert.deepEqual(path.keys!.map((k) => [k.time, k.origin[0]]), [[102, 0], [104, 10], [110, 50]]);
  assert.deepEqual([path.start, path.end], [102, 110]);
  moveEdge(it, 1, 'end', 104);
  assert.deepEqual(path.keys!.map((k) => k.time), [102, 102.5, 104]);
  moveEdge(it, 1, 'start', 100);
  assert.deepEqual(path.keys!.map((k) => k.time), [100, 101, 104]);
  // as short as its keyframes allow
  moveEdge(it, 0, 'end', 0);
  const [a, b, c] = path.keys!.map((k) => k.time);
  assert.ok(b - a >= 0.01 && c - b >= 0.01, `${a}, ${b}, ${c}`);
  const fly: CameraEffect = { ...cam('orbit', 102, 104), move: { turn: 20, flyIn: 1.4 } }, to = item([fly]);
  moveEdge(to, 1, 'start', 100);
  assert.deepEqual([fly.start, fly.end, fly.move!.flyIn, fly.move!.turn], [100, 104, 2.8, 20]);
});

test('an effect that is seen in several places gets longer only where it is meant', () => {
  const it = item([cam('orbit', 100, 116), cam('victim', 108, 110, 7)]);
  moveEdge(it, 2, 'end', 112);
  assert.deepEqual(look(it), ['100-108 orbit', '108-110 victim', '110-112 orbit', '112-116 eyes']);
  const first = item([cam('orbit', 100, 116), cam('victim', 108, 110, 7)]);
  moveEdge(first, 0, 'end', 109.9);
  assert.deepEqual(look(first), ['100-109.5 orbit', '109.5-110 victim', '110-116 orbit']);
});

test('many random lengths: the camera is as long as asked, the one beside it pays, the others stay', () => {
  let seed = 7;
  const random = (): number => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; };
  const turns: MoveWorld = { ...world, yawAt: (_s, t) => t * 30 };
  const modes: CameraEffect['mode'][] = ['follow', 'orbit', 'victim', 'pov', 'above', 'path'];
  for (let run = 0; run < 3000; run++) {
    const it = item();
    for (let n = 0; n < 1 + Math.floor(random() * 4); n++) {
      const start = Math.round(random() * 145) / 10 + 100, end = Math.min(116, Math.round((start + 0.3 + random() * 6) * 10) / 10), e = cam(modes[Math.floor(random() * 6)], start, end, 2 + Math.floor(random() * 6), `c${run}-${n}`);
      if (e.mode === 'path') e.keys = [start, start + (end - start) / 3, end].map((time, k) => ({ id: `${k}`, time, origin: [k, k, 0], angles: [0, 0, 0], fov: 90 }));
      layShot(it, e);
    }
    const name = (x: { effect: CameraEffect | null; start: number; end: number }): string => `${x.effect ? `${x.effect.mode}${x.effect.slot}` : 'eyes'}`;
    const was = shotsOf(it).map((x) => ({ ...x })), i = Math.floor(random() * was.length), edge = random() < 0.5 ? 'start' as const : 'end' as const, end = edge === 'end';
    const room = edgeRange(it, i, edge), t = Math.round((room.start + random() * (room.end - room.start)) * 1000) / 1000, names = was.map(name), beside = was[end ? i + 1 : i - 1];
    if (!was[i].effect && !beside) continue;
    const e = moveEdge(it, i, edge, t, turns), now = shotsOf(it), me = e ? now.find((x) => x.effect === e)! : now[i], note = `run ${run}: ${names.join(' ')}, ${edge} of ${i} to ${t}`;
    assert.ok(me, note);
    assert.equal(name(me), names[i], note);
    assert.ok(Math.abs(me[end ? 'start' : 'end'] - was[i][end ? 'start' : 'end']) < 0.0011, `${note}: the other end stays`);
    assert.ok(Math.abs(me[edge] - t) < 0.151, `${note}: ${me[edge]}`);
    if (e) assert.ok(Math.abs(e.start - me.start) < 0.005 && Math.abs(e.end - me.end) < 0.005, `${note}: the effect is what is seen of it`);
    if (e?.mode === 'path') assert.deepEqual([e.keys![0].time, e.keys!.at(-1)!.time], [e.start, e.end], note);
    // (everything further away than the camera beside it is as it was)
    const far = (x: { start: number; end: number }): boolean => (end ? x.start >= (beside?.end ?? 116) - 0.005 : x.end <= (beside?.start ?? 100) + 0.005) || (end ? x.end <= was[i].start + 0.005 : x.start >= was[i].end - 0.005);
    const text = (all: typeof was): string => all.filter(far).map((x) => `${x.start.toFixed(2)} ${x.end.toFixed(2)} ${name(x)}`).join(', ');
    assert.equal(text(now), text(was), note);
    assert.equal(validEffect(e ?? cam('pov', 100, 101)), true, note);
  }
});

test('two cameras that are as short as can be have no border to move', () => {
  const it = item([cam('victim', 104, 104.1, 7)]);
  assert.equal(moveCut(it, 1, 103.5) !== null, true);
  const tiny = { ...item([cam('victim', 100.09, 100.17, 7)]), end: 100.17 };
  assert.equal(moveCut(tiny, 1, 100.12), null);
  for (const e of [...it.effects, ...tiny.effects]) assert.ok(e.end > e.start);
});
