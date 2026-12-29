// Edits as data (src/highlights/edit.ts): a clip's rough cut, movie items (add, remove, split,
// trim, reorder), markers, effects and render jobs.  node test/highlights-edit.test.ts
import assert from 'node:assert/strict';
import {
  addClip, addMarker, cameraKey, clipLength, clipState, cloneEffect, comingBack, coverMore, emptyMovie, fitKeys, followParts, followRoughCut, fovKey, inMovie, isEditedItem, isPath, isRawDraft, isTrimmed, liesRaw, overWaits,
  itemsOfClip, jobForClip, jobForItems, keyAt, makeEffect, MIN_KEY_GAP, moveEffect, moveItem, moveKey, newFov, newItem, newPath,
  partsOf, piecesOf, putBack, putCameraKey, putFovKey, readEffect, readWaits, removeClip, removeEffect, removeKey, removeMarker, resetClip, resizeEffect, shiftEffect,
  splitItem, takeOff, trimClip, trimItem, validEffect, victimsOf, waitingIn,
} from '../src/highlights/edit.ts';
import { evalPath } from '../src/clips/campath.ts';
import { planJob } from '../src/clips/plan.ts';
import { DEFAULT_OUTPUT, TRANSITION_SECONDS, type DraftItem, type Highlight, type HighlightEffect } from '../src/highlights/types.ts';

let passed = 0;
let failed = 0;
function test(name: string, fn: () => void) {
  try {
    fn();
    passed++;
    console.log(`ok    ${name}`);
  } catch (e) {
    failed++;
    console.log(`FAIL  ${name}\n      ${(e as Error).message.split('\n').join('\n      ')}`);
  }
}
const near = (a: number, b: number, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `expected ${b}, got ${a}`);

function hl(over: Partial<Highlight> = {}): Highlight {
  return {
    id: 'auto:3:5:multi:100.00', kind: 'multi', badges: ['2K'], slot: 3, playerName: 'rook', round: 5, liveRound: 4,
    kills: [{ time: 100, victim: 7, weapon: 'ak47', headshot: true, tags: ['headshot'] }, { time: 104, victim: 8, weapon: 'ak47', headshot: false, tags: [] }],
    autoStart: 97, autoEnd: 106, start: 97, end: 106, coverage: 1, ...over,
  };
}
const byId = (...hs: Highlight[]) => (id: string) => hs.find((h) => h.id === id) ?? null;

test('rough cut: trim stays inside the demo, keeps a minimum length and resets', () => {
  const h = hl();
  assert.equal(isTrimmed(h), false);
  trimClip(h, 95.5, 110, 0, 108);
  assert.deepEqual([h.start, h.end], [95.5, 108]);
  assert.equal(isTrimmed(h), true);
  trimClip(h, 107.99, 108, 0, 108);
  near(h.end - h.start, 0.1);
  trimClip(h, -5, 3, 0, 108);
  assert.deepEqual([h.start, h.end], [0, 3]);
  resetClip(h);
  assert.deepEqual([h.start, h.end], [97, 106]);
});

test('a clip goes on the timeline as one raw item over its rough cut', () => {
  const m = emptyMovie();
  const h = hl({ start: 98, end: 105 });
  const [it] = addClip(m, h);
  assert.deepEqual([it.clipId, it.start, it.end, it.effects, it.transitionIn], [h.id, 98, 105, [], 'cut']);
  assert.equal(inMovie(m, h.id), true);
  assert.equal(isEditedItem(it), false);
  assert.equal(removeClip(m, h.id), 1);
  assert.equal(m.items.length, 0);
});

test('a clip with a draft goes on as the items of the draft, with its own copies', () => {
  const m = emptyMovie();
  const h = hl();
  addClip(m, hl({ id: 'first' }));
  const fx = makeEffect('xray', h, 103, 104, null);
  const draft = [{ start: 97, end: 100, effects: [] }, { start: 102, end: 106, effects: [fx] }];
  const made = addClip(m, h, draft, 0);
  assert.deepEqual(m.items.map((it) => it.clipId), [h.id, h.id, 'first']);
  assert.deepEqual(made.map((it) => [it.start, it.end]), [[97, 100], [102, 106]]);
  assert.notEqual(made[1].effects[0], fx);
  assert.equal(new Set(m.items.map((it) => it.id)).size, 3);
});

test('split makes two items; both keep an effect that crosses the split', () => {
  const m = emptyMovie();
  const h = hl();
  const [it] = addClip(m, h);
  it.effects.push(makeEffect('fov', h, 99, 104, null), makeEffect('xray', h, 97.5, 98.5, null), makeEffect('hud', h, 104.5, 105.5, null));
  const mk = addMarker(m, it.id, 103)!;
  assert.equal(splitItem(m, it.id, 97.05), null, 'too close to the start');
  assert.equal(splitItem(m, it.id, 105.95), null, 'too close to the end');
  assert.equal(splitItem(m, 'nope', 100), null);
  const second = splitItem(m, it.id, 101)!;
  assert.deepEqual(m.items.map((x) => [x.start, x.end]), [[97, 101], [101, 106]]);
  assert.deepEqual(it.effects.map((e) => e.type), ['fov', 'xray']);
  assert.deepEqual(second.effects.map((e) => e.type), ['fov', 'hud']);
  assert.notEqual(second.effects[0].id, it.effects[0].id, 'the copy has its own id');
  assert.deepEqual([second.effects[0].start, second.effects[0].end], [99, 104], 'the effect keeps its span');
  assert.equal(second.transitionIn, 'cut');
  assert.equal(mk.itemId, second.id, 'a marker after the split moves to the second half');
});

test('trim an item edge: inside the demo, never shorter than the minimum', () => {
  const it = newItem(hl());
  trimItem(it, 'start', 90, 95, 120);
  assert.equal(it.start, 95);
  trimItem(it, 'end', 130, 95, 120);
  assert.equal(it.end, 120);
  trimItem(it, 'start', 200, 95, 120);
  near(it.start, 119.9);
  trimItem(it, 'end', 0, 95, 120);
  near(it.end, 120);
});

test('taking a piece off closes up, reorder moves, markers go with their item', () => {
  const m = emptyMovie();
  const a = hl({ id: 'a' }), b = hl({ id: 'b' }), c = hl({ id: 'c' });
  const [ia] = addClip(m, a), [ib] = addClip(m, b), [ic] = addClip(m, c);
  addMarker(m, ib.id, 100);
  assert.equal(addMarker(m, ib.id, 100.01), m.markers[0], 'no second marker on the same spot');
  assert.equal(addMarker(m, ib.id, 500)!.time, 106, 'clamped to the item');
  assert.equal(moveItem(m, 0, 2), true);
  assert.deepEqual(m.items.map((x) => x.id), [ib.id, ic.id, ia.id]);
  assert.equal(moveItem(m, 1, 1), false);
  assert.equal(takeOff(m, 'b', [], ib.id).length, 1);
  assert.deepEqual(m.items.map((x) => x.id), [ic.id, ia.id]);
  assert.equal(m.markers.length, 0);
  assert.equal(takeOff(m, 'b', [], ib.id).length, 0);
  const mk = addMarker(m, ia.id, 99)!;
  assert.equal(removeMarker(m, mk.id), true);
  assert.equal(removeMarker(m, mk.id), false);
});

test('a rough cut change moves the item edges that sat on the old edges', () => {
  const m = emptyMovie();
  const h = hl();
  const [it] = addClip(m, h);
  const second = splitItem(m, it.id, 101)!;
  trimClip(h, 96, 105, 0, 200);
  assert.equal(followRoughCut(m, h, 97, 106), true);
  assert.deepEqual(m.items.map((x) => [x.start, x.end]), [[96, 101], [101, 105]]);
  // an edge the user moved on the timeline stays where it is
  trimItem(second, 'end', 103, 0, 200);
  trimClip(h, 96, 110, 0, 200);
  followRoughCut(m, h, 96, 105);
  assert.equal(second.end, 103);
  assert.equal(itemsOfClip(m, h.id).length, 2);
});

test('what is on the whole clip stays on all of it when the clip gets longer', () => {
  const m = emptyMovie(), h = hl(), [it] = addClip(m, h), range = (e: { start: number; end: number }) => [e.start, e.end];
  const put = <T extends HighlightEffect>(e: T): T => { it.effects.push(e); return e; };
  const camera = (start: number, end: number, mode: 'follow' | 'path' = 'follow') => ({ ...makeEffect('camera', h, start, end, null), mode, ...(mode === 'path' ? { keys: [start, end].map((t) => cameraKey(t, { origin: [0, 0, 0], angles: [0, 0, 0] })) } : {}) }) as HighlightEffect;
  // on all of it: the HUD, one sharpness, one zoom; on a kill or up to an edge only: x-rays; and two cameras in a row
  const all = [put(makeEffect('hud', h, 97, 106, null)), put(makeEffect('focus', h, 97.03, 105.96, null)), put(newFov(97, 106, fovKey(99, 60)))];
  const others = [put(makeEffect('xray', h, 99, 100.3, null)), put(makeEffect('xray', h, 103, 106, null)), put(makeEffect('fov', h, 97, 106, null)), put(camera(97, 106, 'path'))], before = others.map(range);
  const [one, two] = [put(camera(97, 101)), put(camera(101, 106))];
  trimClip(h, 95, 109, 0, 200);
  followRoughCut(m, h, 97, 106);
  assert.deepEqual([range(it), ...all.map(range)], [[95, 109], [95, 109], [95, 109], [95, 109]]);
  assert.deepEqual(others.map(range), before, 'the others keep their times, and so does whatever has them from its keyframes');
  assert.deepEqual([range(one), range(two)], [[95, 101], [101, 109]]);
  // the keyframes themselves stay where they are
  assert.deepEqual(all.slice(1).map((e) => (e as unknown as { keys: { time: number }[] }).keys.map((k) => k.time)), [[97.03], [99]]);
  // shorter, nothing is cut off, and pulled out again on the timeline it is as before, and longer when it goes on
  const full = structuredClone(it.effects);
  trimItem(it, 'end', 102, 0, 200);
  trimItem(it, 'end', 109, 0, 200);
  assert.deepEqual(it.effects, full);
  trimItem(it, 'end', 112, 0, 200);
  assert.deepEqual([range(all[0]), range(two), range(one)], [[95, 112], [101, 112], [95, 101]]);
  // a camera that waits behind the end is not covered by the one before it
  const cut = { start: 97, end: 106, effects: [camera(97, 106), camera(107, 108)] };
  coverMore({ ...cut, end: 111 }, cut);
  assert.deepEqual(cut.effects.map(range), [[97, 107], [107, 108]]);
});

test('an edge that was saved to a thousandth is still the same edge', () => {
  const m = emptyMovie();
  // as 3.1 left it: the clip found at the kill time's last digit, the item read back rounded
  const h = hl({ autoStart: 217.03709411621094, start: 217.03709411621094, end: 226.1300048828125, autoEnd: 226.1300048828125 });
  const [it] = addClip(m, h);
  [it.start, it.end] = [217.037, 226.13];
  const waiting = [{ start: 217.037, end: 226.13, effects: [] }];
  trimClip(h, 218.5, 224, 0, 900);
  assert.equal(followRoughCut(m, h, 217.03709411621094, 226.1300048828125, waiting), true);
  assert.deepEqual([it.start, it.end], [218.5, 224]);
  assert.deepEqual([waiting[0].start, waiting[0].end], [218.5, 224], 'a piece that waits with the clip as well');
  // and two hundredths beside it is another edge
  it.start = 218.52;
  trimClip(h, 220, 224, 0, 900);
  followRoughCut(m, h, 218.5, 224);
  assert.equal(it.start, 218.52);
});

test('an item that covers the whole clip goes along to a place it did not touch before', () => {
  const m = emptyMovie();
  const h = hl();
  const [it] = addClip(m, h);
  const { start, end } = h;
  trimClip(h, end + 5, end + 9, 0, 900);
  followRoughCut(m, h, start, end);
  assert.deepEqual([it.start, it.end], [end + 5, end + 9]);
  trimClip(h, start - 9, start - 5, 0, 900);
  followRoughCut(m, h, end + 5, end + 9);
  assert.deepEqual([it.start, it.end], [start - 9, start - 5]);
});

test('what is taken off waits whole and comes back whole, in any order', () => {
  const m = emptyMovie();
  const h = hl();
  const [a] = addClip(m, h);
  const b = splitItem(m, a.id, 100)!, c = splitItem(m, b.id, 103)!;
  addClip(m, hl({ id: 'other' }));
  b.effects.push(makeEffect('xray', h, 100, 102, null));
  b.speed = { points: [{ id: 'p', time: 100, speed: 0.5, easeIn: 0, easeOut: 0 }], keepLength: false };
  b.transitionIn = 'fade';
  addMarker(m, c.id, 104);
  const whole = piecesOf(m, h.id);
  assert.deepEqual(takeOff(m, h.id), whole, 'all at once');
  for (const order of [[a, b, c], [c, b, a], [b, a, c], [b, c, a]]) {
    addClip(m, h, whole, 0);
    let waiting: DraftItem[] = [];
    for (const it of order) waiting = takeOff(m, h.id, waiting, it.id);
    assert.equal(inMovie(m, h.id), false);
    assert.equal(m.markers.length, 0);
    assert.deepEqual(waiting, whole);
  }
  // a piece that waits while others are on the timeline says what it came after
  addClip(m, h, whole, 0);
  let waiting = takeOff(m, h.id, [], b.id);
  assert.deepEqual(waiting.map((p) => p.after), [a.id]);
  // the clip leaves in one go: the piece that had been cut out does not come back with the others
  waiting = takeOff(m, h.id, waiting);
  assert.deepEqual(waiting.map((p) => [p.id, p.after]), [[a.id, undefined], [b.id, a.id], [c.id, undefined]]);
  assert.deepEqual(comingBack(waiting), [whole[0], whole[2]]);
  assert.deepEqual(takeOff(m, h.id, waiting), waiting, 'a clip that is off already stays as it is');
  // and is cut out again as before when they are back
  addClip(m, h, comingBack(waiting), 0);
  assert.deepEqual(takeOff(m, h.id, waiting.filter((p) => p.after !== undefined), c.id).map((p) => [p.id, p.after]), [[b.id, a.id], [c.id, b.id]]);
});

test('new effects start with their settings; the camera picks the victim in range', () => {
  const h = hl();
  const x = makeEffect('xray', h, 99, 101, null);
  assert.equal(x.type === 'xray' && x.strength === 1 && x.look, 'steady');
  const z = makeEffect('fov', h, 99, 101, null);
  assert.ok(z.type === 'fov');
  assert.deepEqual(z.keys.map((k) => [k.time, k.fov]), [[99, 90], [99.3, 60], [100.7, 60], [101, 90]], 'in, hold, out');
  assert.ok(validEffect(z));
  const u = makeEffect('hud', h, 99, 101, null);
  assert.ok(u.type === 'hud' && !u.hud && !u.killFeed && !u.crosshair);
  const c = makeEffect('camera', h, 103, 105, null);
  assert.ok(c.type === 'camera' && c.mode === 'victim' && c.slot === 8, 'victim of the kill in the range');
  const still = makeEffect('camera', hl({ kills: [] }), 99, 101, null, { origin: [1, 2, 3], angles: [4, 5, 0], fov: 70 });
  assert.ok(isPath(still) && still.keys.length === 1, 'nobody killed: a still camera, a path with one key');
  assert.deepEqual([still.keys[0].time, still.keys[0].origin, still.keys[0].angles, still.keys[0].fov], [99, [1, 2, 3], [4, 5, 0], 70]);
  assert.deepEqual([still.start, still.end], [99, 101]);
  assert.deepEqual(victimsOf(h), [7, 8]);
  const tiny = makeEffect('xray', h, 100, 100, null);
  assert.ok(tiny.end - tiny.start >= 0.1 - 1e-9);
});

test('effects move and resize inside limits and can be removed', () => {
  const h = hl();
  const it = newItem(h);
  const e = makeEffect('xray', h, 99, 101, null);
  it.effects.push(e);
  moveEffect(e, 105, 97, 106);
  assert.deepEqual([e.start, e.end], [104, 106]);
  resizeEffect(e, 'start', 90, 97, 106);
  assert.equal(e.start, 97);
  resizeEffect(e, 'end', 97, 97, 106);
  near(e.end, 97.1);
  assert.ok(removeEffect(it, e.id));
  assert.equal(it.effects.length, 0);
  assert.equal(isEditedItem(it), false);
});

test('the movie job has one render clip per item with the item transitions', () => {
  const m = emptyMovie();
  const a = hl({ id: 'a' }), b = hl({ id: 'b', start: 200, end: 205, autoStart: 200, autoEnd: 205 });
  const [ia] = addClip(m, a), [ib] = addClip(m, b);
  ia.transitionIn = 'fade';
  ib.transitionIn = 'glitch';
  ib.effects.push(makeEffect('fov', b, 201, 203, null));
  addClip(m, hl({ id: 'gone' }));
  const job = jobForItems(m.items, byId(a, b), DEFAULT_OUTPUT, 'x.dem', 'x movie');
  assert.deepEqual(job.clips.map((c) => c.id), [ia.id, ib.id], 'an item whose clip is gone is left out');
  assert.deepEqual(job.clips.map((c) => c.transitionIn.type), ['cut', 'glitch'], 'the first item comes in on a hard cut');
  assert.equal(job.clips[1].transitionIn.duration, TRANSITION_SECONDS.glitch);
  assert.deepEqual([job.clips[1].slot, job.clips[1].demoStart, job.clips[1].demoEnd], [3, 200, 205]);
  assert.notEqual(job.clips[1].effects[0], ib.effects[0], 'the job has its own copy');
  assert.equal(job.name, 'x movie');
  const plan = planJob(job);
  assert.equal(plan.pieces.length, 2);
  near(plan.duration, 9 + 5 - TRANSITION_SECONDS.glitch);
});

test('a clip by itself is its rough cut raw, or the items of its edit', () => {
  const h = hl({ start: 98, end: 105 });
  const raw = jobForClip(h, null, DEFAULT_OUTPUT, 'x.dem');
  assert.equal(raw.name, 'rook round 4 2K');
  assert.deepEqual(raw.clips.map((c) => [c.demoStart, c.demoEnd, c.effects.length]), [[98, 105, 0]]);
  const fx = makeEffect('xray', h, 99, 100, null);
  const line = { points: [{ id: 'p', time: 98, speed: 0.5, easeIn: 0, easeOut: 0 }], keepLength: false };
  const cut = jobForClip(h, [{ start: 98, end: 100, effects: [fx], speed: line }, { start: 103, end: 105, effects: [] }], DEFAULT_OUTPUT, 'x.dem');
  assert.deepEqual(cut.clips.map((c) => [c.demoStart, c.demoEnd, c.effects.length, c.transitionIn.type]), [[98, 100, 1, 'cut'], [103, 105, 0, 'cut']]);
  assert.equal(new Set(cut.clips.map((c) => c.id)).size, 2);
  assert.deepEqual(cut.clips.map((c) => c.speed), [line, undefined], 'a piece takes its speed line along');
  assert.notEqual(cut.clips[0].speed, line, 'as a copy');
  near(planJob(cut).duration, 4 + 2);
  // between its own pieces it has the transitions it has in the movie; what came before it there does not count
  const cuts = jobForClip(h, [{ start: 98, end: 100, effects: [], transitionIn: 'fade' }, { start: 100, end: 105, effects: [], transitionIn: 'whip' }], DEFAULT_OUTPUT, 'x.dem');
  assert.deepEqual(cuts.clips.map((c) => c.transitionIn.type), ['cut', 'whip']);
});

// ------------------------------------------------------------------ keys

const pose = (x: number, yaw = 0, fov = 90) => ({ origin: [x, 0, 64] as [number, number, number], angles: [0, yaw, 0] as [number, number, number], fov });
const round3 = (x: number): number => Math.round(x * 1000) / 1000;

test('camera keys: the first makes a still camera, more make a path from the first key to the last', () => {
  const e = newPath(3, 100, 106, cameraKey(100, pose(0)));
  assert.ok(validEffect(e) && isPath(e));
  assert.deepEqual([e.start, e.end, e.keys.length], [100, 106, 1], 'one key holds over the span it was given');
  const k2 = putCameraKey(e, 103, pose(300, 90, 60));
  assert.deepEqual([e.start, e.end], [100, 103], 'two keys: the span is first key to last');
  const k0 = putCameraKey(e, 98.5, pose(-50));
  assert.deepEqual(e.keys.map((k) => k.time), [98.5, 100, 103], 'kept in time order');
  assert.deepEqual([e.start, e.end], [98.5, 103]);
  assert.equal(new Set(e.keys.map((k) => k.id)).size, 3);
  assert.equal(keyAt(e, 103.004), k2);
  assert.equal(keyAt(e, 98.5), k0);
  assert.equal(keyAt(e, 101), null);
});

test('camera keys: a key at the playhead is replaced, keeping its id and time', () => {
  const e = newPath(3, 100, 106, cameraKey(100, pose(0)));
  const k = putCameraKey(e, 103, pose(300, 90, 60));
  const again = putCameraKey(e, 103 + MIN_KEY_GAP / 2, pose(999, 10, 120));
  assert.equal(again, k, 'the same key');
  assert.equal(e.keys.length, 2);
  assert.deepEqual([k.time, k.origin, k.angles, k.fov], [103, [999, 0, 64], [0, 10, 0], 120]);
  // a field of view outside the limits is held to them
  assert.equal(putCameraKey(e, 104, pose(0, 0, 500)).fov, 150);
  assert.equal(putCameraKey(e, 105, pose(0, 0, 1)).fov, 10);
});

test('keys move in time as far as their neighbours and no further', () => {
  const e = newPath(3, 100, 106, cameraKey(100, pose(0)));
  const b = putCameraKey(e, 102, pose(100)), c = putCameraKey(e, 104, pose(200));
  assert.equal(moveKey(e, b.id, 103, 90, 110), true);
  assert.equal(b.time, 103);
  assert.equal(moveKey(e, b.id, 200, 90, 110), true);
  near(b.time, 104 - MIN_KEY_GAP, 1e-9);
  assert.equal(moveKey(e, b.id, 0, 90, 110), true);
  near(b.time, 100 + MIN_KEY_GAP, 1e-9);
  assert.deepEqual(e.keys.map((k) => k.id), [e.keys[0].id, b.id, c.id], 'the order never changes');
  // the last key is the end of the span, and the limits hold it
  assert.equal(moveKey(e, c.id, 500, 90, 110), true);
  assert.deepEqual([c.time, e.end], [110, 110]);
  assert.equal(moveKey(e, e.keys[0].id, 0, 90, 110), true);
  assert.deepEqual([e.keys[0].time, e.start], [90, 90]);
  assert.equal(moveKey(e, c.id, 110, 90, 110), false, 'already there');
  assert.equal(moveKey(e, 'nope', 100, 90, 110), false);
  // a single key stays inside its span
  const one = newFov(100, 104, fovKey(101, 50));
  assert.equal(moveKey(one, one.keys[0].id, 200, 90, 110), true);
  assert.deepEqual([one.keys[0].time, one.start, one.end], [104, 100, 104]);
});

test('keys can be taken out: the path closes up, the last key leaves a still camera', () => {
  const e = newPath(3, 100, 106, cameraKey(100, pose(0)));
  const b = putCameraKey(e, 102, pose(100)), c = putCameraKey(e, 104, pose(200));
  assert.equal(removeKey(e, c.id), true);
  assert.deepEqual([e.start, e.end, e.keys.length], [100, 102, 2]);
  assert.equal(removeKey(e, 'nope'), false);
  assert.equal(removeKey(e, b.id), true);
  assert.deepEqual([e.start, e.end, e.keys.length], [100, 102, 1], 'one key holds over the span the two had');
  assert.ok(validEffect(e));
  assert.equal(removeKey(e, e.keys[0].id), true);
  assert.equal(e.keys.length, 0);
  assert.equal(validEffect(e), false, 'an effect without keys has nothing to show');
});

test('field of view keys: put, replace, order and span', () => {
  const e = newFov(100, 106, fovKey(100, 90));
  const k = putFovKey(e, 101, 40);
  putFovKey(e, 103, 40);
  putFovKey(e, 104, 90);
  assert.deepEqual(e.keys.map((x) => [x.time, x.fov]), [[100, 90], [101, 40], [103, 40], [104, 90]]);
  assert.deepEqual([e.start, e.end], [100, 104]);
  assert.equal(putFovKey(e, 101.003, 55), k, 'on a key: that key gets the value');
  assert.equal(k.fov, 55);
  assert.equal(e.keys.length, 4);
});

test('moving or resizing an effect takes its keys along', () => {
  const e = newPath(3, 100, 106, cameraKey(100, pose(0)));
  putCameraKey(e, 102, pose(100));
  putCameraKey(e, 104, pose(200));
  moveEffect(e, 101.5, 97, 110);
  assert.deepEqual([e.start, e.end, e.keys.map((k) => k.time)], [101.5, 105.5, [101.5, 103.5, 105.5]]);
  moveEffect(e, 200, 97, 110);
  assert.deepEqual([e.start, e.end], [106, 110], 'kept inside the limits');
  // an edge of a path is its first or last key
  resizeEffect(e, 'end', 109, 97, 110);
  assert.deepEqual(e.keys.map((k) => k.time), [106, 108, 109]);
  resizeEffect(e, 'start', 107.999, 97, 110);
  near(e.keys[0].time, 108 - MIN_KEY_GAP, 1e-9);
  // a one-key effect is resized like any other, and the key stays inside
  const one = newFov(100, 104, fovKey(103.5, 50));
  resizeEffect(one, 'end', 102, 97, 110);
  assert.deepEqual([one.end, one.keys[0].time], [102, 102]);
  // a shifted copy (a demo file export) shares nothing with the effect
  const moved = shiftEffect(e, -100);
  assert.deepEqual([moved.start, moved.keys.map((k) => k.time)], [round3(e.start - 100), e.keys.map((k) => round3(k.time - 100))]);
  moved.keys[0].origin[0] = 12345;
  assert.notEqual(e.keys[0].origin[0], 12345);
});

test('split: a path across the split is in both halves with every key, one before or after it stays there', () => {
  const m = emptyMovie();
  const h = hl();
  const [it] = addClip(m, h);
  const across = newPath(3, 99, 106, cameraKey(99, pose(0)));
  putCameraKey(across, 101, pose(100, 45, 70));
  putCameraKey(across, 104, pose(300, 90, 50));
  const early = newPath(3, 97.2, 98, cameraKey(97.2, pose(-100)));
  putCameraKey(early, 98, pose(-50));
  const late = newFov(104.5, 105.5, fovKey(104.5, 90));
  putFovKey(late, 105.5, 40);
  it.effects.push(across, early, late);
  const at102 = evalPath(across.keys, 102), at100 = evalPath(across.keys, 100);

  const second = splitItem(m, it.id, 102)!;
  assert.deepEqual(it.effects.map((e) => e.id), [across.id, early.id], 'the first half keeps what starts before the split');
  assert.equal(second.effects.length, 2);
  const [copy, lateCopy] = second.effects;
  assert.ok(isPath(copy) && copy.id !== across.id, 'the second half has its own copy of the path');
  assert.deepEqual(copy.keys.map((k) => [k.time, k.origin, k.angles, k.fov]), across.keys.map((k) => [k.time, k.origin, k.angles, k.fov]), 'with every key');
  assert.notEqual(copy.keys[0], across.keys[0], 'copies, not the same objects');
  assert.ok(lateCopy.type === 'fov' && lateCopy.keys.length === 2);
  // each half shows its part of the same motion
  assert.deepEqual(evalPath(across.keys, 100), at100);
  assert.deepEqual(evalPath(copy.keys, 102), at102);
  const plan = planJob(jobForItems(m.items, byId(h), DEFAULT_OUTPUT, 'x.dem', 'x'));
  const a = plan.at(plan.outAt(0, 101.999)).layers[0].camera, b = plan.at(plan.outAt(1, 102)).layers[0].camera;
  assert.ok(a.mode === 'free' && b.mode === 'free');
  near(a.origin[0], b.origin[0], 0.5);
  // changing a key of one half leaves the other alone
  copy.keys[2].origin = [0, 0, 0];
  assert.deepEqual(across.keys[2].origin, [300, 0, 64]);
});

test('trim and reorder: the keys stay with their item and keep their demo times', () => {
  const m = emptyMovie();
  const a = hl({ id: 'a' }), b = hl({ id: 'b', start: 200, end: 206, autoStart: 200, autoEnd: 206 });
  const [ia] = addClip(m, a), [ib] = addClip(m, b);
  const path = newPath(3, 99, 106, cameraKey(99, pose(0)));
  putCameraKey(path, 103, pose(400));
  ia.effects.push(path);
  const times = () => path.keys.map((k) => k.time);
  trimItem(ia, 'start', 100, 0, 900);
  trimItem(ia, 'end', 102, 0, 900);
  assert.deepEqual(times(), [99, 103], 'a trim does not move the keys');
  assert.deepEqual([path.start, path.end], [99, 103]);
  // only the part inside the item shows, and it is the same part of the same motion
  const job = () => jobForItems(m.items, byId(a, b), DEFAULT_OUTPUT, 'x.dem', 'x');
  let plan = planJob(job());
  assert.deepEqual(plan.pieces[0].cameras.map((w) => [w.demoStart, w.demoEnd]), [[100, 102]]);
  assert.deepEqual(plan.at(0.5).layers[0].camera, { mode: 'free', ...evalPath(path.keys, 100.5)! });
  // moved behind the other clip, the path is still on the same item at the same demo times
  assert.ok(moveItem(m, 0, 1));
  assert.deepEqual(m.items.map((it) => it.id), [ib.id, ia.id]);
  assert.equal(ia.effects[0], path);
  assert.deepEqual(times(), [99, 103]);
  plan = planJob(job());
  assert.equal(plan.pieces[0].cameras.length, 0);
  assert.deepEqual(plan.at(6 + 0.5).layers[0].camera, { mode: 'free', ...evalPath(path.keys, 100.5)! });
  // taking the other clip off closes the movie up; the path's item now starts at 0
  assert.equal(takeOff(m, b.id).length, 1);
  plan = planJob(job());
  assert.deepEqual(plan.at(0.5).layers[0].camera, { mode: 'free', ...evalPath(path.keys, 100.5)! });
});

test('a copy of an effect shares nothing; keys are put in order when an effect is read', () => {
  const e = newPath(3, 100, 106, cameraKey(100, pose(0)));
  putCameraKey(e, 104, pose(200));
  const copy = cloneEffect(e);
  copy.keys[0].angles[1] = 77;
  copy.keys.pop();
  assert.equal(e.keys.length, 2);
  assert.equal(e.keys[0].angles[1], 0);
  const mixed: HighlightEffect = { id: 'x', type: 'fov', start: 0, end: 1, keys: [fovKey(105, 40), fovKey(101, 90), fovKey(103, 60)] };
  assert.ok(mixed.type === 'fov');
  fitKeys(mixed);
  assert.deepEqual([mixed.start, mixed.end, mixed.keys.map((k) => k.time)], [101, 105, [101, 103, 105]]);
  // what is not an effect of today is turned away
  assert.equal(validEffect({ id: 'z', type: 'zoom', start: 1, end: 2, amount: 2, x: 0.5, y: 0.5, ease: 0 } as unknown as HighlightEffect), false);
  assert.equal(validEffect({ id: 'f', type: 'camera', mode: 'free', start: 1, end: 2, slot: 0 } as unknown as HighlightEffect), false);
  assert.equal(validEffect({ id: 'p', type: 'camera', mode: 'path', start: 1, end: 2, slot: 0, keys: [{ id: 'k', time: 1, origin: [0, 0], angles: [0, 0, 0], fov: 90 }] } as unknown as HighlightEffect), false);
});

test('a bad key costs the key, not the effect, in every camera mode', () => {
  const good = cameraKey(1.5, pose(0));
  const camera = (mode: string, keys: unknown) => ({ id: 'c', type: 'camera', mode, slot: 3, start: 1, end: 2, keys });
  for (const mode of ['pov', 'victim', 'orbit', 'follow']) {
    // (keys are left behind when a path becomes another camera)
    for (const keys of ['x', 5, {}, [null], [{}], [{ ...good, origin: undefined }], [[]]]) {
      assert.equal(validEffect(camera(mode, keys) as never), false);
      const e = readEffect(camera(mode, keys));
      assert.ok(e && !('keys' in e), `${mode} with ${JSON.stringify(keys)}`);
    }
    assert.deepEqual((readEffect(camera(mode, [null, good])) as { keys: unknown[] }).keys, [good]);
  }
  assert.equal(readEffect(camera('path', [null])), null, 'a path without a key is none');
  const path = readEffect(camera('path', [{}, good]));
  assert.ok(path && isPath(path) && path.keys.length === 1);
  const fov = readEffect({ id: 'f', type: 'fov', start: 1, end: 4, keys: [fovKey(3, 40), { id: 'k', time: 'x', fov: 1 }, fovKey(1, 90)] });
  assert.ok(fov?.type === 'fov');
  assert.deepEqual(fov.keys.map((k) => k.time), [1, 3], 'what is left is in order');
  for (const x of [null, 5, 'x', [], { type: 'xray' }, { id: 'x', type: 'xray', start: 2, end: 1 }]) assert.equal(readEffect(x), null);
});

// ---------------------------------------------------------------- a round in parts

/** A round of 60 seconds in which nothing happens from 106 to 130 and from 136 to 150. */
const inParts = (over: Partial<Highlight> = {}): Highlight => hl({ id: 'r', kind: 'round', autoStart: 100, autoEnd: 160, start: 100, end: 160, waits: [{ start: 106, end: 130 }, { start: 136, end: 150 }], ...over });
const ranges = (l: readonly { start: number; end: number }[]) => l.map((p) => [p.start, p.end]);

test('a clip plays without its waits, and is as long as what plays', () => {
  assert.deepEqual(ranges(partsOf(inParts())), [[100, 106], [130, 136], [150, 160]]);
  assert.deepEqual([clipLength(inParts()), waitingIn(inParts())], [22, 38]);
  assert.deepEqual([ranges(partsOf(inParts({ whole: true }))), clipLength(inParts({ whole: true })), waitingIn(inParts({ whole: true }))], [[[100, 160]], 60, 38]);
  assert.deepEqual([ranges(partsOf(hl())), waitingIn(hl())], [[[97, 106]], 0]);
});

test('the shorter the cut, the shorter the clip: waiting is left out wherever the edges are', () => {
  assert.deepEqual(ranges(partsOf(inParts({ start: 120 }))), [[130, 136], [150, 160]]);
  assert.deepEqual(ranges(partsOf(inParts({ end: 140 }))), [[100, 106], [130, 136]]);
  assert.deepEqual(ranges(partsOf(inParts({ start: 105.95 }))), [[130, 136], [150, 160]], 'no part of less than a tenth of a second');
  assert.deepEqual(ranges(partsOf(inParts({ start: 90, end: 170 }))), [[90, 106], [130, 136], [150, 170]]);
  let last = Infinity;
  for (let end = 160; end > 100.2; end -= 0.07) { const l = clipLength(inParts({ end })); assert.ok(l <= last + 1e-9, `${end}`); last = l; }
  // there is nothing but waiting in the cut: then that is what the user wants to see
  assert.deepEqual([ranges(partsOf(inParts({ start: 110, end: 128 }))), waitingIn(inParts({ start: 110, end: 128 }))], [[[110, 128]], 0]);
});

test('the edges of a trim jump over the waiting', () => {
  const to = (start: number, end: number, over: Partial<Highlight> = {}) => { const r = overWaits(inParts(over), start, end); return [r.start, r.end]; };
  assert.deepEqual([to(103, 155), to(120, 160), to(100, 140), to(100, 130), to(106, 160), to(105.95, 160), to(100, 150.05)], [[103, 155], [130, 160], [100, 136], [100, 106], [130, 160], [130, 160], [100, 136]]);
  assert.deepEqual(to(107, 149), [130, 136]);
  assert.deepEqual([to(110, 128), to(130, 130.1)], [[110, 128], [130, 130.1]], 'not when nothing would be left');
  assert.deepEqual(to(120, 140, { whole: true }), [120, 140]);
});

test('waits from a file are used when they are whole and in order', () => {
  const good = [{ start: 106, end: 130 }, { start: 136.00049, end: 150 }];
  assert.deepEqual(readWaits(good, 100, 160), [{ start: 106, end: 130 }, { start: 136, end: 150 }]);
  assert.deepEqual(readWaits([null, 5, { start: 'x', end: 3 }, { start: 90, end: 104 }, { start: 110, end: 105 }, good[0], { start: 120, end: 140 }, { start: 155, end: 160 }], 100, 160), [good[0]]);
  for (const none of [undefined, null, 'x', {}, []]) assert.equal(readWaits(none, 100, 160), undefined);
});

test('a round is on the timeline in its parts, raw until one of them is edited', () => {
  const m = emptyMovie(), h = inParts();
  assert.deepEqual(ranges(addClip(m, h)), [[100, 106], [130, 136], [150, 160]]);
  assert.ok(m.items.every((it) => it.clipId === 'r' && it.transitionIn === 'cut' && !it.effects.length));
  assert.equal(isRawDraft(piecesOf(m, 'r'), h), true);
  assert.deepEqual(jobForClip(h, null, DEFAULT_OUTPUT, 'x.dem').clips.map((c) => [c.id, c.demoStart, c.demoEnd]), [['r#0', 100, 106], ['r#1', 130, 136], ['r#2', 150, 160]]);
  m.items[1].transitionIn = 'fade';
  assert.equal(isRawDraft(piecesOf(m, 'r'), h), false);
  m.items[1].transitionIn = 'cut';
  // a part that the user cut out is an edit, also when the others leave the timeline after it
  const waiting = takeOff(m, 'r', [], m.items[1].id);
  const all = takeOff(m, 'r', waiting);
  assert.deepEqual([ranges(all), isRawDraft(all, h), ranges(comingBack(all))], [[[100, 106], [130, 136], [150, 160]], false, [[100, 106], [150, 160]]]);
});

test('a raw round on the timeline follows its rough cut, with more or fewer parts', () => {
  const m = emptyMovie(), h = inParts();
  addClip(m, h);
  addClip(m, hl({ id: 'o', start: 300, end: 306 }));
  const ids = m.items.map((it) => it.id), now = () => ranges(m.items);
  const change = (over: Partial<Highlight>): void => { const was = { ...h }; Object.assign(h, over); assert.deepEqual(followParts(m, h, was), []); };
  change({ start: 98 });
  assert.deepEqual([now(), m.items.map((it) => it.id)], [[[98, 106], [130, 136], [150, 160], [300, 306]], ids]);
  change({ start: 132 });
  assert.deepEqual([now(), m.items.map((it) => it.id)], [[[132, 136], [150, 160], [300, 306]], ids.slice(1)], 'the parts that are left are the same items');
  change({ start: 98 });
  assert.deepEqual([now(), m.items.slice(1).map((it) => it.id)], [[[98, 106], [130, 136], [150, 160], [300, 306]], ids.slice(1)]);
  change({ whole: true });
  assert.deepEqual(now(), [[98, 160], [300, 306]]);
  change({ whole: false });
  assert.equal(now().length, 4);
  // with an edge in the waiting that is shown: when it is left out again, the clip starts at the next part
  change({ whole: true, start: 120 });
  assert.deepEqual(now(), [[120, 160], [300, 306]]);
  change({ whole: false });
  assert.deepEqual(now(), [[130, 136], [150, 160], [300, 306]]);
  change({ start: 151, whole: true });
  change({ start: 140 });
  change({ whole: false });
  assert.deepEqual(now(), [[150, 160], [300, 306]]);
  change({ start: 98 });
  assert.equal(now().length, 4);
  // an edited one stays as the user made it
  m.items[1].effects.push({ id: 'x', type: 'xray', start: 131, end: 132, strength: 1, look: 'flash' });
  const edited = JSON.stringify(m.items);
  change({ whole: true });
  assert.equal(JSON.stringify(m.items), edited);
});

test('a round whose parts were moved apart is not put together again', () => {
  const m = emptyMovie(), h = inParts();
  addClip(m, h);
  assert.equal(liesRaw(m, 'r', h), true);
  addClip(m, hl({ id: 'o', start: 300, end: 306 }));
  moveItem(m, 0, 3);
  assert.equal(liesRaw(m, 'r', h), false);
  const was = { ...h };
  followParts(m, Object.assign(h, { end: 158 }), was);
  assert.deepEqual(m.items.map((it) => [it.clipId, it.start, it.end]), [['r', 130, 136], ['r', 150, 158], ['o', 300, 306], ['r', 100, 106]]);
});

/** The round on the timeline with an x-ray in its second part and a fade into the third. */
function editedRound() {
  const m = emptyMovie(), h = inParts();
  addClip(m, hl({ id: 'a', start: 50, end: 55 }));
  addClip(m, h);
  addClip(m, hl({ id: 'o', start: 300, end: 306 }));
  m.items[2].effects.push({ id: 'x', type: 'xray', start: 131, end: 132, strength: 1, look: 'flash' });
  m.items[3].transitionIn = 'fade';
  addMarker(m, m.items[1].id, 103);
  const s = { m, h, waiting: [] as DraftItem[], trim: (over: Partial<Highlight>) => {
    const was = { ...h };
    s.waiting = followParts(m, Object.assign(h, over), was, s.waiting);
    return ranges(itemsOfClip(m, 'r'));
  } };
  return s;
}
/** Everything the round has on the timeline and waiting. */
const all = (s: ReturnType<typeof editedRound>) => JSON.stringify([s.m, s.waiting]);

test('the pieces of an edited round follow a trim part by part', () => {
  const s = editedRound(), { m, trim } = s, before = all(s), ids = m.items.map((it) => it.id);
  assert.deepEqual(trim({ start: 98, end: 159 }), [[98, 106], [130, 136], [150, 159]]);
  // the cut passes the first part: it waits with its marker, and the second starts at the new edge
  assert.deepEqual(trim({ start: 131.5 }), [[131.5, 136], [150, 159]]);
  assert.deepEqual([m.items.map((it) => it.id), m.markers.length, s.waiting.map((w) => [w.id, w.after, w.markers?.length])], [[ids[0], ids[2], ids[3], ids[4]], 0, [[ids[1], '>', 1]]]);
  // and back: everything is as it was
  assert.deepEqual(trim({ start: 100, end: 160 }), [[100, 106], [130, 136], [150, 160]]);
  assert.equal(all(s), before);
  // an edge in a wait passes the part before it
  assert.deepEqual(trim({ start: 120 }), [[130, 136], [150, 160]]);
  // to the first part only, then a bit more than there was
  assert.deepEqual([trim({ start: 100, end: 104 }), s.waiting.map((w) => w.after)], [[[100, 104]], [`>${ids[1]}`, `>${ids[2]}`]]);
  assert.deepEqual(trim({ end: 162 }), [[100, 106], [130, 136], [150, 162]]);
  assert.deepEqual([m.items[2].effects.length, m.items[3].transitionIn, s.waiting.length], [1, 'fade', 0]);
});

test('a part comes back as far as the cut takes it in', () => {
  const s = editedRound();
  s.trim({ end: 106 });
  assert.deepEqual(s.trim({ end: 133 }), [[100, 106], [130, 133]]);
  assert.deepEqual([s.m.items[2].effects.length, ranges(s.waiting)], [1, [[150, 160]]]);
  assert.deepEqual(s.trim({ end: 160 }), [[100, 106], [130, 136], [150, 160]]);
});

test('a part that was split passes and comes back with both pieces, and what the user cut out stays out', () => {
  const s = editedRound(), { m, trim } = s;
  const second = splitItem(m, m.items[1].id, 103)!;
  second.transitionIn = 'whip';
  assert.deepEqual(trim({ start: 99 }), [[99, 103], [103, 106], [130, 136], [150, 160]]);
  // the user takes the middle part out
  s.waiting = takeOff(m, 'r', s.waiting, m.items[3].id);
  assert.deepEqual(trim({ start: 140 }), [[150, 160]]);
  assert.deepEqual([trim({ start: 99 }), m.items[2].transitionIn, ranges(s.waiting)], [[[99, 103], [103, 106], [150, 160]], 'whip', [[130, 136]]]);
});

test('a piece that the cut passes inside a part waits too, and no scrap of it stays', () => {
  const s = editedRound(), { m, trim } = s;
  assert.ok(splitItem(m, m.items[1].id, 102));
  const before = all(s);
  assert.deepEqual([trim({ start: 104 }), ranges(s.waiting)], [[[102, 106], [130, 136], [150, 160]], [[100, 102]]], 'where the user cut it himself, his cut stays');
  trim({ start: 100 });
  assert.equal(all(s), before);
  // one that the user shortened on the Edit screen
  trimItem(m.items[4], 'end', 155, 0, 900);
  assert.deepEqual(trim({ start: 157 }), [[157, 160]], 'behind it: the clip is in the movie with what the cut says');
  assert.deepEqual([trim({ start: 100 }), s.waiting.length], [[[100, 102], [102, 106], [130, 136], [150, 155]], 0], 'and then as it was');
  // also when the clip has left the movie and come back meanwhile
  trim({ start: 157 });
  s.waiting = takeOff(m, 'r', s.waiting);
  const back = comingBack(s.waiting);
  assert.deepEqual(ranges(back), [[157, 160]]);
  addClip(m, s.h, back, 1);
  s.waiting = s.waiting.filter((w) => !back.includes(w));
  assert.deepEqual([trim({ start: 100 }), s.waiting.length], [[[100, 102], [102, 106], [130, 136], [150, 155]], 0]);
  // the raw piece that stood in for it has an edit by now: it stays, and no moment is there twice
  trim({ start: 157 });
  itemsOfClip(m, 'r')[0].transitionIn = 'whip';
  assert.deepEqual([trim({ start: 100 }), ranges(s.waiting)], [[[100, 102], [102, 106], [130, 136], [150, 160]], [[150, 155]]]);
});

test('a trim to what had been cut out of the clip does not take the clip out of the movie', () => {
  const s = editedRound(), { m, trim } = s;
  s.waiting = takeOff(m, 'r', s.waiting, m.items[1].id);
  const before = all(s);
  assert.deepEqual([trim({ end: 104 }), s.waiting.length], [[[100, 104]], 3], 'a raw piece stands in');
  assert.deepEqual([trim({ end: 134 }), ranges(s.waiting)], [[[130, 134]], [[100, 106], [150, 160]]], 'and leaves when another is there again');
  trim({ end: 160 });
  assert.equal(all(s), before, 'what the user cut out has stayed out');
});

test('a piece keeps the edges that the user gave it, however the cut goes through it', () => {
  const s = editedRound(), { m, trim } = s;
  // pulled over the waiting, from the first part into the second
  trimItem(m.items[1], 'end', 133, 0, 900);
  trimItem(m.items[2], 'start', 134, 0, 900);
  const before = all(s);
  for (const [start, end] of [[100, 104], [100, 132], [100, 135], [131, 160], [135.5, 160], [155, 160], [100, 102], [130, 132.5], [100, 160]]) trim({ start, end });
  assert.equal(all(s), before);
  // no part comes raw where a piece shows some of it already
  trim({ end: 106 });
  assert.deepEqual(trim({ end: 160 }), [[100, 133], [134, 136], [150, 160]]);
  // the cut is a bit shorter first, and then passes the piece: it has its first edge again when it comes back
  trim({ start: 101 });
  trim({ start: 140 });
  assert.deepEqual(trim({ start: 100 }), [[100, 133], [134, 136], [150, 160]]);
});

test('with the waiting shown a round is one part, for what waits as well', () => {
  const m = emptyMovie(), h = inParts({ whole: true });
  addClip(m, h);
  trimItem(m.items[0], 'start', 128, 0, 900);
  let waiting: DraftItem[] = [];
  const trim = (over: Partial<Highlight>) => { const was = { ...h }; waiting = followParts(m, Object.assign(h, over), was, waiting); return ranges(m.items); };
  assert.deepEqual([trim({ end: 107 }), trim({ end: 160 }), waiting.length], [[[100, 107]], [[128, 160]], 0]);
});

test('pieces that wait with a round follow in the same way', () => {
  const s = editedRound(), { m, h, trim } = s;
  s.waiting = takeOff(m, 'r');
  const before = JSON.stringify(s.waiting), back = () => comingBack(s.waiting);
  trim({ start: 128 });
  assert.deepEqual([ranges(back()), s.waiting.length], [[[130, 136], [150, 160]], 3], 'the first part does not come back with the clip');
  trim({ start: 97 });
  assert.deepEqual([ranges(back()), m.items.map((it) => it.clipId)], [[[97, 106], [130, 136], [150, 160]], ['a', 'o']]);
  trim({ start: 100 });
  assert.equal(JSON.stringify(s.waiting), before);
  assert.deepEqual(ranges(addClip(m, h, back())), [[100, 106], [130, 136], [150, 160]]);
});

test('a clip that is put back is as it was, whatever a drag has passed', () => {
  const s = editedRound(), { m, h, trim } = s;
  s.waiting = [{ id: 'w', start: 140, end: 141, effects: [], after: 'x' }];
  const before = JSON.stringify([m, h, s.waiting]), from = clipState(m, h, s.waiting);
  trim({ start: 155 });
  trim({ start: 90, end: 105 });
  const back = putBack(m, h, from);
  assert.equal(JSON.stringify([m, h, back]), before);
  // it can be put back again with every step
  m.items[1].start = 0;
  assert.equal(JSON.stringify([m, h, putBack(m, h, from)]), before);
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
