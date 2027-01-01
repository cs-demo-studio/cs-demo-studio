// One piece of a clip becomes two and two become one, with everything that is in them, and new ones get their places in the movie.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { speedAt } from '../src/clips/speed.ts';
import { cutOut, joined, layPieces } from '../src/highlights/pieces.ts';
import type { DraftItem, Highlight, HighlightEffect, MovieItem, SpeedPoint } from '../src/highlights/types.ts';

const xray = (id: string, start: number, end: number): HighlightEffect => ({ id, type: 'xray', start, end, strength: 1, look: 'steady' });
const at = (time: number, speed: number): SpeedPoint => ({ id: `s${time}`, time, speed, easeIn: 0, easeOut: 0 });
const spans = (p: DraftItem): (string | number)[][] => p.effects.map((e) => [e.type, e.start, e.end]);
const gap = { start: 20, end: 30 };

test('a stretch is cut out of a piece: each half has what is on in it, and its speeds', () => {
  const p: DraftItem = {
    id: 'a', transitionIn: 'whip', start: 10, end: 40, effects: [xray('1', 12, 14), xray('2', 18, 32), xray('3', 33, 50)], markers: [{ id: 'm', time: 15 }, { id: 'n', time: 31 }],
    speed: { points: [at(12, 1), at(13, 0.5), at(14, 1), at(33, 1), at(34, 2)], keepLength: false, holds: [{ id: 'h', time: 11, seconds: 2 }, { id: 'i', time: 39.999, seconds: 3 }] },
  };
  const before = structuredClone(p), [one, two] = cutOut(p, gap);
  assert.deepEqual(p, before, 'the piece itself is left alone');
  assert.deepEqual([one.id, one.transitionIn, one.start, one.end, two.id, two.transitionIn, two.start, two.end], ['a', 'whip', 10, 20, undefined, undefined, 30, 40]);
  assert.deepEqual([spans(one), spans(two)], [[['xray', 12, 14], ['xray', 18, 32]], [['xray', 18, 32], ['xray', 33, 50]]]);
  assert.equal(new Set([...one.effects, ...two.effects].map((e) => e.id)).size, 4, 'an effect in both halves has two names');
  assert.deepEqual([one.markers, two.markers], [[{ id: 'm', time: 15 }], [{ id: 'n', time: 31 }]]);
  assert.deepEqual([one.speed!.holds!.map((x) => x.id), two.speed!.holds!.map((x) => x.id)], [['h'], ['i']]);
  for (let t = 10; t < 20; t += 0.25) assert.equal(speedAt(one.speed, t), speedAt(p.speed, t), `${t}`);
  for (let t = 30; t < 40; t += 0.25) assert.equal(speedAt(two.speed, t), speedAt(p.speed, t), `${t}`);
  // a marker at the last moment of the first half, and one where a piece is only split
  const ends = { start: 10, end: 40, effects: [], markers: [{ id: 'z', time: 20 }] }; assert.deepEqual(cutOut(ends, gap).map((x) => x.markers?.length ?? 0), [1, 0]); assert.deepEqual(cutOut(ends, { start: 20, end: 20 }).map((x) => x.markers?.length ?? 0), [0, 1]);
  // no speeds of its own: no line, also when the other half has one
  assert.equal(cutOut({ start: 10, end: 40, effects: [], speed: { points: [at(33, 1), at(34, 2)], keepLength: false } }, gap)[0].speed, undefined);
  // in the middle of a change of speed each half goes on as the whole did
  const ramp: DraftItem = { start: 10, end: 40, effects: [], speed: { points: [at(15, 1), at(35, 2)], keepLength: false } }, [a, b] = cutOut(ramp, gap);
  assert.equal(speedAt(a.speed, 19), speedAt(ramp.speed, 19)); assert.equal(speedAt(b.speed, 31), speedAt(ramp.speed, 31));
});

test('two pieces become one: what is on up to the cut and from there on is on in between', () => {
  const a: DraftItem = { id: 'a', transitionIn: 'whip', start: 10, end: 20, effects: [xray('1', 10, 20), { id: '2', type: 'hud', start: 18, end: 20, hud: false, killFeed: true, crosshair: false }], markers: [{ id: 'm', time: 15 }], speed: { points: [at(12, 0.5), at(13, 1)], keepLength: false } };
  const b: DraftItem = { id: 'b', start: 30, end: 40, effects: [xray('3', 30, 40), xray('4', 30, 31).type === 'xray' ? { ...xray('4', 36, 38), strength: 0.5 } as HighlightEffect : xray('4', 36, 38)], markers: [{ id: 'n', time: 31 }], speed: { points: [at(35, 1), at(36, 2)], keepLength: false, holds: [{ id: 'h', time: 31, seconds: 2 }] } };
  const was = structuredClone([a, b]), one = joined(a, b)!;
  assert.deepEqual([a, b], was, 'the two are left alone');
  assert.deepEqual([one.id, one.transitionIn, one.start, one.end], ['a', 'whip', 10, 40]);
  assert.deepEqual(spans(one), [['xray', 10, 40], ['hud', 18, 20], ['xray', 36, 38]]);
  assert.deepEqual(one.markers!.map((m) => m.id), ['m', 'n']); assert.deepEqual(one.speed!.holds!.map((x) => x.id), ['h']);
  for (const t of [11, 12.5, 15, 25, 34, 35.5, 39]) assert.equal(speedAt(one.speed, t), speedAt(t < 20 ? a.speed : b.speed, t), `${t}`);
  // one that was cut in two is one again
  const whole: DraftItem = { id: 'w', start: 10, end: 40, effects: [xray('1', 12, 14), xray('2', 10, 40)], speed: { points: [at(12, 1), at(13, 0.5), at(14, 1)], keepLength: false } };
  assert.deepEqual(joined(...cutOut(whole, gap)), whole);
});

test('two pieces stay two when joining them would change what is seen', () => {
  const a: DraftItem = { start: 10, end: 20, effects: [] }, b: DraftItem = { start: 30, end: 40, effects: [] }, line = (...points: SpeedPoint[]) => ({ points, keepLength: false });
  assert.ok(joined(a, b));
  const no: [string, DraftItem, DraftItem][] = [
    ['a transition', a, { ...b, transitionIn: 'whip' }], ['slow at the cut', { ...a, speed: line(at(15, 0.5)) }, b], ['fast after it', a, { ...b, speed: line(at(35, 2)) }],
    ['slow behind the end', { ...a, speed: line(at(15, 1), at(25, 0.5)) }, b], ['the length is kept', { ...a, speed: { points: [], keepLength: true } }, b],
    ['a pause behind the end', { ...a, speed: { ...line(), holds: [{ id: 'h', time: 22, seconds: 2 }] } }, b], ['an effect behind the end', { ...a, effects: [xray('1', 21, 24)] }, b],
    ['an effect before the start', a, { ...b, effects: [xray('1', 12, 14)] }], ['the other way round', b, a],
  ];
  for (const [what, x, y] of no) assert.equal(joined(x, y), null, what);
  // an effect on one side alone ends at the cut
  assert.deepEqual(spans(joined({ ...a, effects: [xray('1', 18, 25)] }, { ...b, effects: [{ id: '2', type: 'hud', start: 25, end: 32, hud: false, killFeed: true, crosshair: false }] })!), [['xray', 18, 20], ['hud', 30, 32]]);
});

test('pieces take the places of the items of their clip, new ones stand behind the one before them', () => {
  const h = { id: 'c' } as Highlight, item = (id: string, clipId: string, start: number): MovieItem => ({ id, clipId, start, end: start + 5, effects: [], transitionIn: 'cut' }), piece = (id: string | undefined, start: number): DraftItem => ({ ...(id ? { id } : {}), start, end: start + 5, effects: [] });
  const movie = () => ({ items: [item('x', 'o', 0), item('a', 'c', 10), item('y', 'o', 0), item('b', 'c', 20), item('z', 'o', 0)], markers: [{ id: 'm1', itemId: 'a', time: 12 }, { id: 'm2', itemId: 'x', time: 1 }] });
  const lay = (...pieces: DraftItem[]): string => { const m = movie(); layPieces(m, h, pieces); assert.ok(m.markers.some((k) => k.id === 'm2')); return m.items.map((it) => (['x', 'y', 'z', 'a', 'b'].includes(it.id) ? it.id : `+${it.start}`)).join(' '); };
  assert.equal(lay(piece('a', 10), piece('b', 20)), 'x a y b z');
  assert.equal(lay(piece('a', 10), piece(undefined, 15), piece('b', 20)), 'x a +15 y b z');
  assert.equal(lay(piece(undefined, 5), piece('a', 10), piece('b', 20), piece(undefined, 25)), 'x +5 a y b +25 z');
  assert.equal(lay(piece('b', 20)), 'x y b z'); assert.equal(lay(piece(undefined, 5)), 'x +5 y z');
  const m = movie(); layPieces(m, h, [{ ...piece('b', 10), markers: [{ id: 'm1', time: 12 }] }]); assert.deepEqual(m.markers.map((k) => [k.id, k.itemId]), [['m2', 'x'], ['m1', 'b']]);
});
