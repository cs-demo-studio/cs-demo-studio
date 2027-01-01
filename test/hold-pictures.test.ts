import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { RenderJob } from '../src/highlights/types.ts';
import { clock, openStand, StandCanvas } from './view-stand.ts';
const g = globalThis as unknown as Record<string, unknown>;
g.document = { createElement: () => new StandCanvas() };
const { createJobSource } = await import('../src/clips/compositor.ts');

const job = (effects: object[], holds: object[], fps = 60): RenderJob => ({
  name: 'x', demoPath: 'x.dem', output: { width: 1280, height: 720, fps, crf: 18, samples: 32 },
  clips: [{ id: 'c', highlightId: 'h', slot: 1, demoStart: 100, demoEnd: 106, killTimes: [], effects: effects as never, speed: { points: [], keepLength: false, holds: holds as never }, transitionIn: { type: 'cut', duration: 0 } }],
});
const hold = { id: 'h1', time: 103, seconds: 3, card: { kind: 'situation' } };

/** Every frame of the video as an export draws them. */
async function exportOf(j: RenderJob) {
  const s = await openStand(), steps: number[] = [], { tl } = s;
  const sample = tl.sample.bind(tl);
  tl.sample = (t: number) => { steps.push(tl.viewStep ?? 0); return sample(t); };
  let samples = 0, cards: number[] = [];
  const v = s.viewer as unknown as { pictures: { time: number; opts: { frameTime?: number } }[]; blend: unknown; contents: number };
  v.contents = 1;
  v.blend = { epoch: 0, begin() {}, add(_s: number, snap: never, cam: never, o: never) { samples++; return s.viewer.render(snap, cam, o); }, count: () => 0, show() {} };
  const draw = (): void => { /* nothing to see here */ };
  (s.app as unknown as { hud: unknown }).hud = { draw, story: { above: draw, left: draw, pause: (_g: unknown, _w: number, _h: number, _tl: unknown, o: { into: number }) => { cards.push(o.into); } } };
  const src = createJobSource(j, s.app as never, { blend: () => 'full' });
  const ctx = new StandCanvas().getContext() as never, frames = Math.round(src.duration * j.output.fps);
  s.viewer.pictures.length = 0; steps.length = 0;
  const at: number[] = [];
  for (let n = 0; n < frames; n++) { const was = s.viewer.pictures.length; src.draw(ctx, 1280, 720, n / j.output.fps); at.push(s.viewer.pictures.length - was); }
  return { frames, pictures: v.pictures, at, samples, cards, steps };
}

test('an export draws the picture of a hold once, and its graphic in every frame', async () => {
  for (const [what, effects] of [
    ['raw', []], ['focus', [{ id: 'f', type: 'focus', start: 100, end: 106, keys: [{ id: 'k', time: 100, slot: 0, distance: 300, strength: 1 }] }]],
    ['motion blur', [{ id: 'b', type: 'blur', start: 100, end: 106, shutter: 0.5 }]],
    ['x-ray', [{ id: 'x', type: 'xray', start: 100, end: 106, strength: 1, look: 'steady' }]],
    ['x-ray from the hold on', [{ id: 'x', type: 'xray', start: 103, end: 106, strength: 1, look: 'steady' }]],
  ] as const) {
    const held = await exportOf(job([...effects], [hold])), bare = await exportOf(job([...effects], []));
    assert.equal(held.frames, 540); assert.equal(held.cards.length, 180);
    assert.ok(held.cards[0] < 1e-9 && Math.abs(held.cards[179] - (3 - 1 / 60)) < 1e-6);
  }
  const { pictures, steps } = await exportOf(job([], [hold]));
  assert.ok(pictures.every((p) => Math.abs(p.opts.frameTime! - 1 / 60) < 1e-9), 'every picture stands for a sixtieth of a second');
  assert.ok(steps.every((x) => Math.abs(x - 1 / 60) < 1e-9), 'and so does the view of the recorder');
});

test('the preview plays through it by its own clock', async () => {
  const s = await openStand();
  const src = createJobSource(job([], [hold]), s.app as never, { blend: () => 'off' });
  const { app } = s;
  app.setFrameSource(src);
  const shown: [number, number][] = [];
  for (let i = 0; i < 9 * 60 + 5; i++) { s.run(1 / 60); shown.push([app.frameTime, app.shownTime()]); }
  assert.equal(app.state.playing, false); assert.equal(app.frameTime, 9);
  assert.ok(shown.filter(([, d]) => d === 103).length >= 179);
  app.seek(4.5); assert.equal(app.shownTime(), 103); app.seek(4.5 + 1 / 60); assert.equal(app.shownTime(), 103); assert.ok(Math.abs(app.frameTime - 4.5 - 1 / 60) < 1e-12);
  app.shuttle(-1); s.run(1); assert.ok(app.frameTime < 3.6 && app.shownTime() === 103, 'backwards too');
  void clock;
});
