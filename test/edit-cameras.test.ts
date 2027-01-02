// The camera commands of the Edit screen (src/edit/cameras.ts): what N and 1 to 5 do, whom a camera is on,
// copying one to other kills, and what a marked range and the playhead mean for them.
//   node test/edit-cameras.test.ts
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import type { DemoTimeline } from '../src/contract/types.ts';
import { addCamera, cameraLength, cameraNow, canAddCamera, copyCamera, killOf, lasting, lengthChange, nudgeCamera, putCamera, removeCamera, setCamera } from '../src/edit/cameras.ts';
import { againItem, angleCamera, angleSpan, isEyes, shotsOf } from '../src/edit/shots.ts';
import { keyReaches, newFocus, newFov, fovKey, focusKey } from '../src/highlights/edit.ts';
import type { MovieItem } from '../src/highlights/types.ts';
import { A, C, close, editScreen, newDemo, start, wait } from './edits-fixtures.ts';

after(close);

/** The Edit screen with clips of p1 (kills at 220.04 and 224.13) and p7 (421.77 and 424.01) in the movie. */
async function editing(keep: string[] = [A, C]) {
  const x = start(), demo = await newDemo();
  await x.open(demo);
  for (const id of keep) x.p.keep(id, true);
  await editScreen(x);
  const p = x.p, tl = x.app.timeline as DemoTimeline;
  /** The playhead at demo time t of clip i. */
  const at = async (t: number, i = 0) => { await wait(); p.seekItem(p.items()[i].id, t); };
  const look = (i = 0) => { const it = p.items()[i], h = p.clipOf(it)!; return shotsOf(it).map((s) => `${s.start.toFixed(1)} ${isEyes(s, h.slot) ? 'eyes' : `${s.effect!.mode} p${s.effect!.slot}`}`); };
  return { app: x.app, p, tl, at, look };
}

test('N: from the playhead on the clip has a camera of its own, and 1 to 5 change that one', async () => {
  const { p, tl, at, look } = await editing();
  const { start: from, end } = p.items()[0];
  await at(221);
  assert.ok(canAddCamera(p) && addCamera(p));
  assert.equal(p.openRow, 'camera');
  assert.deepEqual(look(), [`${from.toFixed(1)} eyes`, '221.0 eyes'], 'the picture is the same until another camera is picked');
  await at(222);
  assert.ok(setCamera(p, tl, 'follow'));
  assert.deepEqual(look(), [`${from.toFixed(1)} eyes`, '221.0 follow p1']);
  await wait();
  assert.ok(setCamera(p, tl, 'victim'));
  assert.deepEqual(look()[1], '221.0 victim p7', 'the one who dies in it');
  await wait();
  assert.equal(setCamera(p, tl, 'victim'), false, 'it is that one already');
  assert.ok(setCamera(p, tl, 'pov', { slot: 4 }));
  assert.deepEqual(look()[1], '221.0 pov p4');
  await wait();
  assert.ok(removeCamera(p));
  assert.deepEqual(look(), [`${from.toFixed(1)} eyes`]);
  assert.equal(removeCamera(p), false, 'one camera is always there');
  await at(end - 0.05);
  assert.equal(canAddCamera(p), false, 'no room at the end');
  assert.equal(addCamera(p), false);
});

test('from one outside camera to the other the player and the flight stay', async () => {
  const { p, tl, at } = await editing([A]);
  await at(219);
  assert.ok(setCamera(p, tl, 'orbit', { slot: 6 }));
  const e = () => cameraNow(p)!.shot.effect!;
  e().move = { ...e().move, flyIn: 0.8, turn: 90 };
  await wait();
  assert.ok(setCamera(p, tl, 'follow'));
  assert.deepEqual([e().mode, e().slot, e().move?.flyIn, e().move?.turn], ['follow', 6, 0.8, undefined]);
  await wait();
  assert.ok(setCamera(p, tl, 'follow', { slot: 1 }), 'another player');
  assert.deepEqual([e().slot, e().move?.flyIn], [1, 0.8]);
});

test('an orbit that becomes a path keeps its flight as keys', async () => {
  const { p, tl, at } = await editing([A]);
  await at(219);
  setCamera(p, tl, 'orbit');
  await wait();
  assert.ok(setCamera(p, tl, 'path'));
  const e = cameraNow(p)!.shot.effect!, it = p.items()[0];
  assert.ok(e.mode === 'path' && e.keys!.length > 3);
  assert.deepEqual([e.start, e.end], [it.start, it.end]);
  p.undo();
  assert.equal(cameraNow(p)!.shot.effect!.mode, 'orbit', 'one step');
});

test('with a marked range the new camera is on that range, in every clip it reaches', async () => {
  const { p, look } = await editing();
  await wait();
  const cut = p.moviePlan()!.pieces[1].outStart;
  p.range = { a: cut - 2, b: cut + 1.5 };
  const marked = p.marked();
  assert.equal(marked.length, 2);
  assert.ok(Math.abs(marked[0].end - p.items()[0].end) < 0.01 && Math.abs(marked[1].start - p.items()[1].start) < 0.01);
  assert.ok(addCamera(p));
  assert.deepEqual([look(0).length, look(1).length], [2, 2]);
  for (const [i, m] of marked.entries()) assert.ok(p.items()[i].effects.some((e) => e.type === 'camera' && Math.abs(e.start - m.start) < 0.01 && Math.abs(e.end - m.end) < 0.01));
  p.range = { a: 1, b: 1.02 };
  assert.deepEqual(p.marked(), [], 'too short to be a range');
});

test('the start of a camera moves with the keys, and the playhead with it', async () => {
  const { p, at, look } = await editing([A]);
  await at(221);
  addCamera(p);
  await at(222);
  assert.ok(nudgeCamera(p, 0.5));
  await wait();
  assert.deepEqual(look()[1], '221.5 eyes');
  assert.ok(Math.abs(p.here()!.demo - 221.51) < 0.011);
  await at(219);
  assert.equal(nudgeCamera(p, 0.5), false, 'the first camera starts where the clip starts');
});

test('a camera is about the kill it shows, else the next one; a flight out of the eyes about the one before', async () => {
  const { p } = await editing([A]);
  const clip = p.clipOf(p.items()[0])!, [one, two] = clip.kills;
  assert.equal(killOf(clip, { start: 219, end: 221, effect: null }), one);
  assert.equal(killOf(clip, { start: 217.5, end: 219, effect: null }), one);
  assert.equal(killOf(clip, { start: 221, end: 223, effect: null }), two);
  assert.equal(killOf(clip, { start: 225, end: 226, effect: null }), two, 'after the last one');
  assert.equal(killOf(clip, { start: 217, end: 226, effect: null }, 223.9), two, 'of several the one at the playhead');
  const out = { id: 'x', type: 'camera', mode: 'follow', slot: 1, start: 221, end: 223, move: { flyOut: 1 } } as const;
  assert.equal(killOf(clip, { start: 221, end: 223, effect: out }), one);
});

test('a camera on one kill goes to the others as far before each, and covers no other kill', async () => {
  const { p, look } = await editing();
  await wait();
  const item = p.items()[0], clip = p.clipOf(item)!, s = angleSpan('fly-in', clip.kills, 1, item)!;
  putCamera(p, item, angleCamera('fly-in', clip.kills[1], clip.slot, s, p.world));
  await wait();
  const now = cameraNow(p)!, off = clip.kills[1].time - now.shot.end;
  assert.ok(now.shot.effect?.move?.flyIn && off > 0);
  assert.equal(copyCamera(p, now, [item]), 1);
  assert.equal(look().filter((x) => x.includes('follow') || x.includes('orbit')).length, 2);
  await wait();
  assert.ok(copyCamera(p, cameraNow(p)!, p.items()) >= 2);
  for (const it of p.items()) {
    const h = p.clipOf(it)!;
    for (const cam of shotsOf(it).filter((x) => x.effect?.move?.flyIn)) {
      assert.equal(cam.effect!.slot, h.slot, 'on the player of that clip');
      assert.ok(!h.kills.some((k) => k.time > cam.start && k.time < cam.end), 'the kill itself is in first person');
      assert.ok(h.kills.some((k) => Math.abs(k.time - cam.end - off) < 0.01));
    }
  }
  const path = { ...now, shot: { ...now.shot, effect: { ...now.shot.effect!, mode: 'path' as const, keys: [] } } };
  assert.equal(copyCamera(p, path, [item]), 0, 'a place on the map is of no use at another kill');
});

test('nothing can be changed while a video is made', async () => {
  const { p, tl, at } = await editing([A]);
  await at(221);
  p.exporting = true;
  assert.deepEqual([canAddCamera(p), addCamera(p), setCamera(p, tl, 'orbit'), removeCamera(p), nudgeCamera(p, 1), copyCamera(p, cameraNow(p)!, p.items())], [false, false, false, false, false, 0]);
  assert.equal(p.items()[0].effects.length, 0);
  p.exporting = false;
});

test('a picked clip stays the one that is worked on while the playhead is in it, also in a transition', async () => {
  const { p } = await editing();
  const [, second] = p.items();
  p.setTransition(second.id, 'fade');
  await wait();
  p.sel = { kind: 'item', id: second.id };
  p.seekItem(second.id, second.start + 0.1);
  assert.equal(p.itemAt(p.outTime())!.item.id, p.items()[0].id, 'the clip before is still on screen');
  assert.equal(p.here()!.item.id, second.id);
  assert.ok(Math.abs(p.timeIn(second.id)! - second.start - 0.1) < 0.01);
  p.seekItem(p.items()[0].id, 219);
  assert.equal(p.timeIn(second.id), null);
  assert.equal(p.here()!.item.id, p.items()[0].id);
});

test('how far a key of an effect reaches: a zoom that is over has ended, a focus holds for a second', () => {
  const item = (effects: MovieItem['effects']): MovieItem => ({ id: 'i', clipId: 'c', start: 100, end: 120, effects, transitionIn: 'cut' });
  const over = newFov(102, 104, fovKey(102, 90));
  over.keys.push(fovKey(103, 60), fovKey(104, 90));
  assert.equal(keyReaches(item([over]), over, 106), false, 'a new key is a zoom of its own');
  const stays = newFov(102, 104, fovKey(102, 90));
  stays.keys.push(fovKey(104, 60));
  assert.equal(keyReaches(item([stays]), stays, 106), true, 'it can be let out again');
  const focus = newFocus(102, 104, focusKey(102, { slot: 2, distance: 100, strength: 0.5 }));
  assert.equal(keyReaches(item([focus]), focus, 104.8), true);
  assert.equal(keyReaches(item([focus]), focus, 110), false);
});

/** Set the length of the camera on screen, as a slider that is let go at the last value. */
async function lasts(p: Awaited<ReturnType<typeof editing>>['p'], ...seconds: number[]): Promise<number> {
  const change = lengthChange(p, cameraNow(p)!)!;
  for (const s of seconds) change(s);
  p.commit();
  await wait();
  return cameraLength(p, cameraNow(p)!)!.now;
}

/** The same with the arrow keys on that slider (settings.ts): steps of a tenth of a second, and the very end. */
async function press(p: Awaited<ReturnType<typeof editing>>['p'], steps: number): Promise<string[]> {
  const out: string[] = [];
  for (let n = 0; n < Math.abs(steps); n++) {
    const c = cameraNow(p)!, l = cameraLength(p, c)!, v = Math.min(l.max, Math.max(l.min, Math.round(l.now / 0.1 + Math.sign(steps)) * 0.1));
    lengthChange(p, c)!(v > l.max - 0.05 ? l.max : Math.round(v * 10) / 10, true);
    p.commit();
    await wait();
    out.push(cameraLength(p, cameraNow(p)!)!.now.toFixed(2));
  }
  return out;
}

test('a camera from the playhead on lasts as long as somebody says, and then the player\'s own view goes on', async () => {
  const { p, tl, at, look } = await editing([A]), { start: from, end } = p.items()[0];
  await at(220);
  assert.equal(cameraLength(p, cameraNow(p)!), null, 'the clip alone has no length to change');
  addCamera(p);
  setCamera(p, tl, 'follow');
  await wait();
  const l = cameraLength(p, cameraNow(p)!)!;
  assert.deepEqual([l.edge, l.again, +l.now.toFixed(2)], ['end', false, +(end - 220).toFixed(2)]);
  assert.ok(Math.abs(await lasts(p, 2) - 2) < 0.01);
  assert.deepEqual(look(), [`${from.toFixed(1)} eyes`, '220.0 follow p1', '222.0 eyes']);
  // (near a kill now: it still begins where it was put)
  assert.ok(Math.abs(await lasts(p, 4) - 4) < 0.01);
  assert.deepEqual(look(), [`${from.toFixed(1)} eyes`, '220.0 follow p1', '224.0 eyes']);
  await lasts(p, 1000);
  assert.deepEqual(look(), [`${from.toFixed(1)} eyes`, '220.0 follow p1'], 'to the end of the clip');
  // there is no more room after it: it begins earlier
  const long = end - 219;
  assert.ok(Math.abs(await lasts(p, long) - long) < 0.06);
  assert.equal(look()[1], '219.0 follow p1');
  p.undo();
  assert.equal(look()[1], '220.0 follow p1', 'one step to undo');
});

test('a camera that leads up to a kill ends where it did and begins earlier; the flight takes its part of it', async () => {
  const { p, at, look } = await editing([A]), item = p.items()[0], clip = p.clipOf(item)!;
  await wait();
  const s = angleSpan('fly-in', clip.kills, 1, item)!;
  putCamera(p, item, angleCamera('fly-in', clip.kills[1], clip.slot, s, p.world), 0.02, 'start');
  await wait();
  const e = () => shotsOf(p.items()[0]).find((x) => x.effect)!.effect!, part = e().move!.flyIn! / (s.end - s.start);
  assert.equal(cameraLength(p, cameraNow(p)!)!.edge, 'start');
  assert.ok(Math.abs(await lasts(p, 1) - 1) < 0.01);
  assert.deepEqual([e().end, +(e().end - e().start).toFixed(2)], [s.end, 1]);
  assert.ok(Math.abs(e().move!.flyIn! - part) < 0.01);
  assert.ok(Math.abs(await lasts(p, 3.5) - 3.5) < 0.01);
  assert.equal(e().end, s.end);
  // one that was copied or came from an older version: the kill right after it says so
  e().id = 'another';
  delete e().move!.flyIn;
  await at(223);
  assert.equal(cameraLength(p, cameraNow(p)!)!.edge, 'start');
  assert.equal(look().length, 3);
});

test('the length of a camera is in seconds of video, with slow motion and a pause in it', async () => {
  const { p, tl, at } = await editing([A]), item = p.items()[0];
  item.speed = { points: [[220.9, 1], [221, 0.5], [223, 0.5], [223.1, 1]].map(([time, speed], i) => ({ id: `p${i}`, time, speed, easeIn: 0, easeOut: 0 })), keepLength: false };
  p.changed();
  p.commit();
  await at(221);
  addCamera(p);
  setCamera(p, tl, 'orbit');
  await wait();
  await lasts(p, 2);
  const shot = () => shotsOf(p.items()[0])[1];
  assert.ok(Math.abs(shot().end - shot().start - 1) < 0.01, 'two seconds of video are one of the demo here');
  assert.ok(Math.abs(lasting(p, p.items()[0], 2).end(222) - 223) < 0.01 && Math.abs(lasting(p, p.items()[0], 1).start(222) - 221.5) < 0.01);
  p.items()[0].speed = { points: [], keepLength: false, holds: [{ id: 'h', time: 221.5, seconds: 3 }] };
  p.changed();
  p.commit();
  await at(221.2);
  assert.ok(Math.abs(await lasts(p, 5) - 5) < 0.02);
  assert.ok(Math.abs(shot().end - 223) < 0.02, 'the picture stands still for three of the five');
});

test('a camera is as long as chosen also where the clip plays at a tenth of its speed', async () => {
  const { p, tl, at } = await editing([A]), item = p.items()[0];
  item.speed = { points: [[219.99, 1], [220, 0.1], [221, 0.1], [221.01, 1]].map(([time, speed], i) => ({ id: `p${i}`, time, speed, easeIn: 0, easeOut: 0 })), keepLength: false };
  p.changed();
  putCamera(p, item, { id: 'k', type: 'camera', mode: 'follow', slot: 1, start: 221, end: 222 });
  await at(220.3);
  addCamera(p, true, 6);
  setCamera(p, tl, 'orbit');
  await wait();
  // (a second is a tenth of a second of the demo here, and the clip's own view is on for one before the next camera)
  const now = () => cameraLength(p, cameraNow(p)!)!.now;
  assert.ok(Math.abs(now() - 6) < 0.02, `${now()}`);
  for (const s of [5, 2, 6]) assert.ok(Math.abs(await lasts(p, s) - s) < 0.02, `${s}: ${now()}`);
});

test('a still picture belongs to one camera: to the one that would have more of it', async () => {
  const near = (a: number, b: number, what: string) => assert.ok(Math.abs(a - b) < 0.011, `${what}: ${a}, not ${b}`);
  // (a pause of 3 s at 222; the camera begins a second before it)
  const before = async () => {
    const x = await editing([A]), item = x.p.items()[0];
    item.speed = { points: [], keepLength: false, holds: [{ id: 'h', time: 222, seconds: 3 }] };
    x.p.changed();
    x.p.commit();
    await x.at(221);
    return x;
  };
  for (const [chosen, is] of [[1, 0.995], [1.5, 0.995], [2.2, 4.005], [3, 4.005], [4, 4.005], [5, 5]]) {
    const { p } = await before();
    addCamera(p, true, chosen);
    await wait();
    near(cameraLength(p, cameraNow(p)!)!.now, is, `${chosen} s chosen`);
  }
  const { p, tl } = await before();
  addCamera(p, true, 1.5);
  setCamera(p, tl, 'orbit');
  await wait();
  assert.deepEqual(shotsOf(p.items()[0]).map((s) => [s.start, s.effect?.mode ?? 'eyes']).slice(1), [[221, 'orbit'], [221.995, 'eyes']], 'the still picture is the one that was there');
  const step = async (way: number, of = p) => Number((await press(of, way))[0]);
  // (an arrow key changes it by a tenth of a second, and does not stop at the picture)
  near(await step(1), 4.005, 'a step longer');
  near(await step(-1), 0.995, 'a step shorter');
  near(await step(1), 4.005, 'a step longer again');
  near(await step(1), 4.1, 'and one more');
  // with the mouse it is the side of the picture that is nearer, wherever it was taken
  near(await lasts(p, 4.6), 4.6, 'longer than that');
  for (const s of [3.9, 2.6, 4, 2.6]) near(await lasts(p, s), 4.005, `the later half: ${s}`);
  for (const s of [2.4, 1.1, 2.4]) near(await lasts(p, s), 0.995, `the earlier half: ${s}`);
  near(await lasts(p, 0.9), 0.9, 'shorter than that');
  // and one that leads up to a kill, which begins earlier or later
  const { p: q } = await before();
  putCamera(q, q.items()[0], { id: 'k', type: 'camera', mode: 'follow', slot: 1, start: 222.6, end: 223.6 }, 0.02, 'start');
  await wait();
  near(cameraLength(q, cameraNow(q)!)!.now, 1, 'the camera before the kill');
  near(await lasts(q, 2), 1.595, 'the later half');
  near(await step(1, q), 4.605, 'a step longer');
  near(await step(-1, q), 1.595, 'a step shorter');
  near(await lasts(q, 4), 4.605, 'the earlier half');
  near(await lasts(q, 1.2), 1.2, 'after the picture');
});

const at3 = (x: number): number => Math.round(x * 1000) / 1000;

test('longer and shorter again, in several steps: every camera is as it was, also the flown one beside it', async () => {
  const { p } = await editing([A]), item = p.items()[0];
  await wait();
  const key = (time: number, x: number) => ({ id: `k${time}`, time, origin: [x, 0, 60] as [number, number, number], angles: [0, 0, 0] as [number, number, number], fov: 90 });
  putCamera(p, item, { id: 'flown', type: 'camera', mode: 'path', slot: 1, start: 221.5, end: 224.5, keys: [key(221.5, 0), key(222.5, 100), key(223.5, 200), key(224.5, 300)] });
  await wait();
  putCamera(p, item, { id: 'one', type: 'camera', mode: 'follow', slot: 1, start: 220.5, end: 221.5 }, 0.02, 'end');
  await wait();
  const cameras = () => JSON.stringify(p.items()[0].effects), was = cameras();
  await lasts(p, 3);
  assert.notEqual(cameras(), was);
  await lasts(p, 1);
  assert.equal(cameras(), was, 'two drags');
  // (also with a pause right where it ends)
  item.speed = { points: [], keepLength: false, holds: [{ id: 'h', time: 221.5, seconds: 2 }] };
  p.changed();
  p.commit();
  await wait();
  for (const s of [2, 5, 1]) await lasts(p, s);
  assert.equal(cameras(), was, 'beside a pause');
  delete p.items()[0].speed;
  p.changed();
  p.commit();
  await wait();
  await press(p, 12);
  await press(p, -12);
  assert.equal(cameras(), was, 'twelve steps there and back');
  p.undo();
  await wait();
  assert.notEqual(cameras(), was, 'every step can be undone by itself');
  p.redo();
  await wait();
  assert.equal(cameras(), was);
  // (whatever is done in between stays: the next step starts from there)
  await lasts(p, 2);
  const flown = p.items()[0].effects.find((e) => e.id === 'flown')!;
  assert.ok(flown.type === 'camera');
  flown.slot = 4;
  p.changed();
  p.commit();
  await lasts(p, 1);
  assert.equal((p.items()[0].effects.find((e) => e.id === 'flown') as typeof flown).slot, 4);
});

test('the last camera of a clip: a few steps longer and back, and no flash of another view at its end', async () => {
  const { p, tl, at } = await editing([A]), item = p.items()[0];
  await at(222.5);
  addCamera(p);
  setCamera(p, tl, 'follow');
  await wait();
  const was = JSON.stringify(item.effects), shots = () => shotsOf(p.items()[0]).map((s) => [at3(s.start), at3(s.end), s.effect?.mode ?? 'eyes']), before = shots();
  assert.ok(Number((await press(p, 5)).at(-1)) > item.end - 222.5 + 0.35);
  await press(p, -5);
  assert.equal(JSON.stringify(p.items()[0].effects), was);
  const [first, ...more] = await press(p, -3);
  assert.deepEqual(shots().length, 3);
  assert.ok(Math.abs(Number(first) - (item.end - 222.5 - 0.15)) < 0.011, `${first}: enough of it to be seen`);
  assert.ok(Number(more[1]) < Number(more[0]) && Number(more[0]) < Number(first));
  await press(p, 3);
  assert.deepEqual(shots(), before);
});

test('in slow motion the arrow keys take the camera to the next one and back', async () => {
  const { p } = await editing([A]), item = p.items()[0];
  item.speed = { points: [{ id: 's', time: item.start, speed: 0.25, easeIn: 0, easeOut: 0 }], keepLength: false };
  p.changed();
  putCamera(p, item, { id: 'next', type: 'camera', mode: 'victim', slot: 7, start: 223, end: 225 });
  await wait();
  putCamera(p, item, { id: 'one', type: 'camera', mode: 'follow', slot: 1, start: 222, end: 222.75 }, 0.02, 'end');
  await wait();
  const was = JSON.stringify(item.effects);
  // (a tenth of a second of the demo is the shortest view, and 0.4 seconds of video here)
  assert.deepEqual(await press(p, 8), ['3.10', '3.20', '3.30', '3.40', '3.50', '3.60', '4.00', '4.10']);
  assert.deepEqual(await press(p, -8), ['4.00', '3.60', '3.50', '3.40', '3.30', '3.20', '3.10', '3.00']);
  assert.equal(JSON.stringify(p.items()[0].effects), was);
});

test('a kill that is shown once more: shorter and longer again, trimmed, and with a pause in it', async () => {
  const { p } = await editing([A]), item = p.items()[0], clip = p.clipOf(item)!, kill = clip.kills[1];
  await wait();
  const again = async (seconds: number, camera: Parameters<typeof againItem>[4]) => {
    for (const x of p.items().slice(1)) p.removeItem(x.id);
    p.addAfter(item.id, againItem(item, clip, kill, p.limits(), camera, undefined, seconds));
    await wait();
    return () => p.items()[1];
  };
  // as short as it can be, and longer again
  let it = await again(1, { mode: 'victim' });
  const least = await lasts(p, 0);
  assert.ok(least < 0.7, `${least}`);
  assert.equal(cameraLength(p, cameraNow(p)!)!.again, true);
  assert.ok(Math.abs(await lasts(p, 2) - 2) < 0.01);
  // trimmed: the picture at its start stays the same when the length changes by a step
  it = await again(4, { mode: 'orbit', move: { turn: 180, startAngle: 0 } });
  p.trimItem(it().id, 'start', it().start + 1);
  p.commit();
  await wait();
  const angle = () => { const e = it().effects[0], m = e.type === 'camera' && typeof e.move === 'object' ? e.move : {}; return [Math.round(m.startAngle ?? 0), Math.round((m.startAngle ?? 0) + (m.turn ?? 0))]; };
  await press(p, 1);
  const [from, to] = angle();
  assert.ok(from > 40 && from < 140 && Math.abs(to - 180) <= 1, `${from} to ${to}`);
  // with a pause: the nearer side of it, and past it with the keys
  it = await again(5, { mode: 'victim' });
  const pause = at3(it().end - 1.2), rest = (it().end - pause) / 0.5;
  it().speed!.holds = [{ id: 'h', time: pause, seconds: 3 }];
  p.changed();
  p.commit();
  await wait();
  const near = (a: number, b: number, what: string) => assert.ok(Math.abs(a - b) < 0.03, `${what}: ${a}, not ${b}`);
  near(await lasts(p, rest + 1.2), rest, 'the earlier half of the pause');
  near(await lasts(p, rest + 2.2), rest + 3, 'the later half');
  near(await lasts(p, rest + 2.9), rest + 3, 'with the mouse it stays until the middle');
  near(Number((await press(p, -1))[0]), rest, 'a step shorter');
  near(await lasts(p, rest + 0.1), rest, 'the same from the other side');
  near(Number((await press(p, 1))[0]), rest + 3, 'a step longer');
});

test('a second in the slowest slow motion is a tenth of a second of the demo, and a ready-made camera can be that short', async () => {
  const { p } = await editing([A]), item = p.items()[0], clip = p.clipOf(item)!;
  for (let n = 0; n < 12; n++) {
    const from = at3(222.1 + n * 0.0137);
    item.speed = { points: [[from, 1], [from, 0.1], [224.5, 0.1], [224.5, 1]].map(([time, speed], i) => ({ id: `p${i}`, time, speed, easeIn: 0, easeOut: 0 })), keepLength: false };
    p.changed();
    await wait();
    for (const kind of ['fly-in', 'enemy'] as const) {
      const s = angleSpan(kind, clip.kills, 1, item, lasting(p, item, 1));
      assert.ok(s && Math.abs(s.end - s.start - 0.1) < 0.002, `${kind} ${n}: ${JSON.stringify(s)}`);
    }
  }
});

test('a kill through the victim\'s eyes stays in its camera however short that gets, and nothing is lost on the way there', async () => {
  const { p, tl, at } = await editing([A]), item = p.items()[0], clip = p.clipOf(item)!, [kill] = clip.kills;
  await wait();
  putCamera(p, item, { id: 'v', type: 'camera', mode: 'victim', slot: kill.victim, start: kill.time - 2, end: kill.time + 0.3 }, 0.02, 'start');
  await wait();
  await lasts(p, 0.1);
  const e = () => shotsOf(p.items()[0]).find((x) => x.effect)!.effect!;
  assert.ok(e().start < kill.time - 0.1 && e().end === kill.time + 0.3, `${e().start} to ${e().end}`);
  // a path: to the shortest and back in one drag, and the other way round
  await at(222);
  addCamera(p);
  setCamera(p, tl, 'orbit');
  await wait();
  setCamera(p, tl, 'path');
  await wait();
  const path = () => JSON.stringify(cameraNow(p)!.shot.effect!.keys!.map((k) => [k.time, k.origin])), was = path(), now = cameraLength(p, cameraNow(p)!)!.now;
  await lasts(p, 0.1, 1, 30, now);
  assert.equal(path(), was);
});

test('a kill that is shown once more gets longer itself, at its own speed', async () => {
  const { p } = await editing([A]), item = p.items()[0], clip = p.clipOf(item)!, [kill] = clip.kills;
  await wait();
  const again = againItem(item, clip, kill, p.limits(), { mode: 'victim' }, undefined, 3);
  assert.ok(Math.abs((again.end - again.start) / 0.5 - 3) < 0.01 && again.start < kill.time && again.end > kill.time, `${again.start} to ${again.end}`);
  p.addAfter(item.id, again);
  await wait();
  const l = cameraLength(p, cameraNow(p)!)!, one = p.itemOutLength(item);
  assert.deepEqual([l.again, l.edge, +l.now.toFixed(2)], [true, 'start', 3]);
  assert.ok(Math.abs(await lasts(p, 5) - 5) < 0.01);
  const [first, second] = p.items();
  assert.deepEqual([second.end, +(second.end - second.start).toFixed(2), shotsOf(second).length, second.speed!.points[0].speed], [again.end, 2.5, 1, 0.5]);
  assert.equal(p.itemOutLength(first), one, 'the clip itself stays as it is');
  const here = p.timeIn(second.id)!;
  assert.ok(here >= second.start && here < second.end, 'the playhead is in it');
  await lasts(p, 0.1);
  assert.ok(p.items()[1].start < kill.time, 'its kill stays in it');
  await lasts(p, 1000);
  assert.ok(p.items()[1].start >= clip.start - 0.001, 'it begins with its clip at the earliest');
});

test('the playhead stays in the camera whose length changes, and the player\'s own view between two cameras has one too', async () => {
  const { p, tl, at, look } = await editing([A]), { start: from } = p.items()[0];
  await at(219);
  addCamera(p, true, 1.5);
  setCamera(p, tl, 'follow');
  await at(223);
  addCamera(p);
  setCamera(p, tl, 'orbit');
  assert.deepEqual(look(), [`${from.toFixed(1)} eyes`, '219.0 follow p1', '220.5 eyes', '223.0 orbit p1']);
  await at(220);
  await lasts(p, 0.5);
  assert.ok(Math.abs(p.here()!.demo - 219.48) < 0.02, `${p.here()!.demo}`);
  assert.equal(cameraNow(p)!.shot.effect?.mode, 'follow');
  await at(221);
  assert.ok(Math.abs(cameraLength(p, cameraNow(p)!)!.now - 3.5) < 0.01);
  await lasts(p, 4.5);
  assert.deepEqual(look(), [`${from.toFixed(1)} eyes`, '219.0 follow p1', '219.5 eyes', '224.0 orbit p1']);
  await at(218);
  await lasts(p, 218.5 - from);
  assert.equal(look()[1], '218.5 follow p1');
  p.exporting = true;
  const was = JSON.stringify(p.items());
  lengthChange(p, cameraNow(p)!)?.(1);
  assert.equal(JSON.stringify(p.items()), was, 'nothing while a video is made');
  p.exporting = false;
});

test('the border of a path that is moved with the keys and back leaves the path as it was', async () => {
  const { p, tl, at } = await editing([A]);
  await at(219);
  addCamera(p);
  await wait();
  setCamera(p, tl, 'orbit');
  await wait();
  setCamera(p, tl, 'path');
  await at(219.5);
  const path = () => JSON.stringify(p.items()[0].effects.map((e) => (e.type === 'camera' ? e.keys?.map((k) => [k.time, k.origin]) : 0))), was = path();
  // (two steps before the picture follows are two steps of the same border)
  for (let i = 0; i < 6; i++) assert.ok(nudgeCamera(p, 0.5));
  assert.notEqual(path(), was);
  await wait();
  for (let i = 0; i < 6; i++) assert.ok(nudgeCamera(p, -0.5));
  assert.equal(path(), was);
});
