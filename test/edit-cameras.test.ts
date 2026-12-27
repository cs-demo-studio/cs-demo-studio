// The camera commands of the Edit screen (src/edit/cameras.ts): what N and 1 to 5 do, whom a camera is on,
// copying one to other kills, and what a marked range and the playhead mean for them.
//   node test/edit-cameras.test.ts
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import type { DemoTimeline } from '../src/contract/types.ts';
import { addCamera, cameraNow, canAddCamera, copyCamera, killOf, nudgeCamera, putCamera, removeCamera, setCamera } from '../src/edit/cameras.ts';
import { angleCamera, angleSpan, isEyes, shotsOf } from '../src/edit/shots.ts';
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
