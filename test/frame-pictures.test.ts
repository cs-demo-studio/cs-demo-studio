// What a frame of a clip or the movie shows: the real compositor (src/clips/compositor.ts) on small
// canvases that really paint. A frame depends on its moment only and never on what was drawn before
// it; a paused frame with motion blur gets better until it is the one an export makes, and is made
// again when something it was made of has changed.
//   node test/frame-pictures.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { HighlightEffect, RenderJob, StitchTransition } from '../src/highlights/types.ts';
import { apart, PaintCanvas, PaintViewer } from './paint-stand.ts';
import { clock, openStand, type Stand } from './view-stand.ts';

/** The canvases a source has made for itself. */
let made: PaintCanvas[] = [];
(globalThis as unknown as Record<string, unknown>).document = { createElement: () => { const c = new PaintCanvas(); made.push(c); return c; } };
const { createJobSource } = await import('../src/clips/compositor.ts');
type Source = ReturnType<typeof createJobSource>;

const W = 96, H = 54;

/** Two clips of two players, 100 to 103 and 200 to 203, with a transition of 0.6 s between them. */
function movie(type: StitchTransition, effects: HighlightEffect[] = []): RenderJob {
  const clip = (id: string, slot: number, start: number, transitionIn: StitchTransition, fx: HighlightEffect[]) => ({ id, highlightId: id, slot, demoStart: start, demoEnd: start + 3, killTimes: [], effects: fx, transitionIn: { type: transitionIn, duration: 0.6 } });
  return { name: 'm', demoPath: 'x.dem', clips: [clip('a', 1, 100, 'cut', effects), clip('b', 4, 200, type, [])], output: { width: W, height: H, fps: 60, crf: 18, samples: 24 } };
}

interface Bench { s: Stand; view: PaintViewer; source(job: RenderJob, blend?: 'off' | 'refine' | 'full'): Source }
async function bench(): Promise<Bench> {
  const s = await openStand(), view = new PaintViewer();
  s.app.viewer = view as never;
  s.app.hud = null;
  return { s, view, source: (job, blend = 'off') => { made = []; return createJobSource(job, s.app as never, { pixelRatio: 1, blend: () => blend }); } };
}

/** The picture of one draw at output time t. */
function drawn(src: Source, t: number): Float64Array {
  const out = new PaintCanvas(W, H);
  src.draw(out.getContext() as never, W, H, t);
  return out.pixels;
}

/** Draws a paused frame until it says it is done; how many draws that took. */
function settle(src: Source, t: number): { picture: Float64Array; draws: number } {
  let picture = drawn(src, t), draws = 1;
  while (!src.settled && draws < 200) { picture = drawn(src, t); draws++; }
  return { picture, draws };
}

// ---------------------------------------------------------------- its moment, and nothing else

for (const type of ['cut', 'fade', 'dip_black', 'whip', 'zoom', 'glitch'] as const) {
  test(`${type}: a frame is the same whatever was drawn before it`, async () => {
    const b = await bench();
    const used = b.source(movie(type)), { outStart, transitionIn } = used.plan.pieces[1];
    // clips and other places of the transition, back and forth, as a hand on the playhead does
    for (const p of [0.02, 0.9, 0.35, 0.75, 0.5, 0.82, 0.66, 0.97]) {
      const t = outStart + p * (transitionIn.duration || 0.5);
      drawn(used, 1);
      const picture = drawn(used, t);
      assert.ok(apart(picture, drawn(b.source(movie(type)), t)) < 1e-6, `${p}: not the picture a new source draws`);
      assert.ok(apart(picture, drawn(used, t)) < 1e-6, `${p}: not the same picture the second time`);
    }
  });
}

test('a whip pan between two pictures of one colour shows that colour up to every edge', async () => {
  const b = await bench();
  const colour = b.view.plain = [0.6, 0.5, 0.4, 1];
  const src = b.source(movie('whip')), { outStart, transitionIn } = src.plan.pieces[1];
  for (let p = 0.02; p < 1; p += 0.06) {
    const picture = drawn(src, outStart + p * transitionIn.duration);
    for (let i = 0; i < picture.length; i++) assert.ok(Math.abs(picture[i] - colour[i % 4]) < 1e-6, `${p.toFixed(2)}: pixel ${(i >> 2) % W}, ${Math.floor(i / 4 / W)}`);
  }
});

test('a whip pan smears the picture up to both sides: nothing sharper than in the middle stands there', async () => {
  const b = await bench(), wide = 192, job = movie('whip');
  job.output.width = wide;
  b.view.plain = (x) => (Math.floor(x / 3) % 2 ? [1, 1, 1, 1] : [0, 0, 0, 1]);
  const src = b.source(job), { outStart, transitionIn } = src.plan.pieces[1];
  for (let p = 0.2; p < 0.85; p += 0.01) {
    const out = new PaintCanvas(wide, H);
    src.draw(out.getContext() as never, wide, H, outStart + p * transitionIn.duration);
    /** The most two neighbours are apart in these columns of the middle row. */
    const contrast = (from: number, to: number) => {
      let most = 0;
      for (let x = from, i = ((H >> 1) * wide + from) * 4; x < to; x++, i += 4) most = Math.max(most, Math.abs(out.pixels[i] - out.pixels[i + 4]));
      return most;
    };
    const more = Math.max(contrast(0, 12), contrast(wide - 13, wide - 1)) - contrast(60, 130);
    assert.ok(more < 0.18, `${p.toFixed(2)}: ${more.toFixed(2)}`);
  }
});

test('whose eyes and which moment: the clip on the screen, in a transition the one that is more there', async () => {
  const b = await bench();
  const src = b.source(movie('fade')), { outStart, transitionIn } = src.plan.pieces[1], at = (p: number) => outStart + p * transitionIn.duration;
  assert.deepEqual([1, at(0.3), at(0.7), src.duration - 0.1].map((t) => src.eyesAt!(t)), [1, 1, 4, 4]);
  assert.deepEqual([1, at(0.3), at(0.7), src.duration - 0.1].map((t) => Math.floor(src.demoAt!(t)! / 100)), [1, 1, 2, 2]);
  const path = b.source(movie('cut', [{ id: 'c', type: 'camera', mode: 'path', slot: 0, start: 100, end: 103, keys: [{ id: 'k', time: 100, origin: [1, 2, 3], angles: [0, 0, 0], fov: 90 } as never] }]));
  assert.equal(path.eyesAt!(1), null, 'a camera of its own is nobody\'s eyes');
});

// ---------------------------------------------------------------- a paused frame with motion blur

/** (With depth of field as well a frame takes all the samples there are.) */
const BLUR: HighlightEffect[] = [
  { id: 'b', type: 'blur', start: 100, end: 103, shutter: 1 },
  { id: 'f', type: 'focus', start: 100, end: 103, keys: [{ id: 'k', time: 100, slot: 0, distance: 300, strength: 1 }] },
];

/** Such a frame, paused, with pictures that take 5 ms each; and the one an export makes of it. */
async function paused(): Promise<Bench & { src: Source; t: number; exported: Float64Array }> {
  const b = await bench(), t = 1.5;
  b.view.cost = () => { clock.now += 5; };
  const exported = drawn(b.source(movie('cut', BLUR), 'full'), t);
  return { ...b, src: b.source(movie('cut', BLUR), 'refine'), t, exported };
}

test('one sharp picture at once, then better ones, and done with the one the export makes', async () => {
  const { src, t, exported, view, source } = await paused();
  const sharp = drawn(source(movie('cut', BLUR), 'off'), t);
  const n = view.pictures;
  assert.equal(apart(drawn(src, t), sharp), 0);
  assert.equal(view.pictures - n, 1, 'as quick as without the blur');
  assert.equal(src.settled, false);
  const { picture, draws } = settle(src, t);
  assert.ok(draws > 3 && draws < 30, `${draws} draws`);
  assert.ok(apart(picture, exported) < 1e-9);
  assert.ok(apart(picture, sharp) > 0.02, 'it is a blurred one');
  // done: drawing it again costs no picture of the demo, and it stays done
  const done = view.pictures;
  assert.ok(apart(drawn(src, t), exported) < 1e-9);
  assert.deepEqual([view.pictures - done, src.settled], [0, true]);
  // another moment starts from the front, a sharp one is done at once
  drawn(src, t + 0.1);
  assert.equal(src.settled, false);
  drawn(src, 4);
  assert.equal(src.settled, true);
});

test('a model that arrives while the frame is paused gets into it, before and after it was done', async () => {
  const { src, t, exported, view } = await paused();
  for (const draws of [2, 60]) {
    view.model = false;
    view.contents++;
    for (let i = 0; i < draws; i++) drawn(src, t);
    view.model = true;
    view.contents++;
    assert.ok(apart(settle(src, t).picture, exported) < 1e-9, `after ${draws} draws without it`);
  }
});

test('the graphics card restarts: the kept picture is made again once its canvas is back', async () => {
  const { src, t, exported } = await paused();
  settle(src, t);
  // the browser empties every canvas of the page
  for (const c of made) { c.lost = true; c.empty(); }
  assert.equal(src.lost, true);
  for (const c of made) { c.lost = false; c.dispatchEvent(new Event('contextrestored')); }
  assert.equal(src.lost, false);
  assert.ok(apart(settle(src, t).picture, exported) < 1e-9);
});

test('no frame is made while one of its canvases is still gone', async () => {
  const { src, t } = await paused();
  drawn(src, t);
  assert.ok(made.length >= 5);
  for (const c of made) {
    c.lost = true;
    assert.equal(src.lost, true);
    c.lost = false;
  }
  assert.equal(src.lost, false);
});

test('only the 3D view was gone, and the page heard of it late: what was drawn into nothing is not kept', async () => {
  const { src, t, exported, view } = await paused();
  view.dead = true;
  assert.ok(settle(src, t).picture.every((v, i) => (i % 4 === 3 ? v === 1 : v === 0)), 'a black frame');
  view.dead = false;
  view.contents++;
  assert.ok(apart(settle(src, t).picture, exported) < 1e-9);
});

test('the view draws such a frame until it is done and rests then, also after a late model', async () => {
  const { s, view, source, t } = await paused();
  s.size.width = W;
  s.size.height = H;
  const src = source(movie('cut', BLUR), 'refine');
  s.app.setFrameSource(src, t);
  s.app.pause();
  s.run(3);
  assert.equal(src.settled, true);
  let n = view.pictures;
  s.run(10);
  assert.equal(view.pictures, n, 'at rest');
  view.contents++;
  view.changes++;
  s.run(3);
  assert.ok(view.pictures - n > 20, 'every sample once more');
  n = view.pictures;
  s.run(10);
  assert.equal(view.pictures, n, 'and at rest again');
});
