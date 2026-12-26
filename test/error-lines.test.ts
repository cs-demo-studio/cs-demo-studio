// The error lines of the view go away once the thing works again (src/app/errorline.ts, src/app/app.ts).
//   node test/error-lines.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openStand, StandClip } from './view-stand.ts';

const { ErrorLine } = await import('../src/app/errorline.ts');

/** console.error is part of what happens here, and not what is looked at. */
async function quietly(fn: () => Promise<void>): Promise<void> {
  const real = console.error;
  console.error = () => {};
  try { await fn(); } finally { console.error = real; }
}

test('the HUD fails for one picture: the line can be read, and is gone a second later', () => quietly(async () => {
  const s = await openStand();
  s.app.seek(100);
  s.app.play();
  s.run(0.5);
  s.hud.fails = 'made up';
  s.run(1 / 60);
  s.hud.fails = null;
  s.run(0.5);
  assert.equal(s.app.problems.hudDraw, 'The HUD failed to draw: made up');
  s.run(0.7);
  assert.equal(s.app.problems.hudDraw, null);
}));

test('the 3D view fails for one picture: the same', () => quietly(async () => {
  const s = await openStand();
  s.app.seek(100);
  s.app.play();
  s.run(0.5);
  s.viewer.fails = 'made up';
  s.run(1 / 60);
  s.viewer.fails = null;
  s.run(0.2);
  assert.match(s.app.problems.render ?? '', /The 3D view failed to draw: made up/);
  s.run(1);
  assert.equal(s.app.problems.render, null);
}));

test('it stays as long as pictures keep failing, and while the one on the screen is a failed one', () => quietly(async () => {
  const s = await openStand();
  s.app.seek(100);
  s.app.play();
  s.hud.fails = 'made up';
  s.run(5);
  assert.ok(s.app.problems.hudDraw);
  s.app.pause();
  s.run(10);
  assert.ok(s.app.problems.hudDraw, 'paused on a picture without its HUD');
  // on to a moment that works
  s.hud.fails = null;
  s.app.seek(200);
  s.run(1.5);
  assert.equal(s.app.problems.hudDraw, null);
}));

test('a HUD that is switched off has nothing to complain about', () => quietly(async () => {
  const s = await openStand();
  s.hud.fails = 'made up';
  s.app.seek(100);
  s.run(1);
  assert.ok(s.app.problems.hudDraw);
  s.app.set({ showHud: false });
  s.run(1.5);
  assert.equal(s.app.problems.hudDraw, null);
}));

test('a preview that fails says so and stops saying so', () => quietly(async () => {
  const s = await openStand();
  const c = new StandClip(30);
  s.app.setFrameSource(c);
  c.fails = 'made up';
  s.run(0.1);
  assert.equal(s.app.problems.render, 'The preview failed to draw: made up');
  c.fails = null;
  s.run(1.2);
  assert.equal(s.app.problems.render, null);
}));

test('what the HUD did in the last picture of the demo does not stand over a clip or the movie', () => quietly(async () => {
  for (const [screen, playing] of [['clips', true], ['clips', false], ['edit', false], ['export', false]] as const) {
    const s = await openStand();
    s.hud.fails = 'made up';
    s.app.seek(100);
    s.run(0.2);
    assert.ok(s.app.problems.hudDraw);
    s.app.set({ screen });
    s.app.setFrameSource(new StandClip(60));
    if (!playing) s.app.pause();
    s.run(0.5);
    assert.ok(s.app.problems.hudDraw, 'it can still be read');
    s.run(0.8);
    assert.equal(s.app.problems.hudDraw, null, `${screen}, ${playing ? 'playing' : 'paused'}`);
    // back at that moment of the demo it is said again
    s.app.setFrameSource(null);
    s.run(0.2);
    assert.ok(s.app.problems.hudDraw);
  }
}));

test('another demo starts without the lines of the last one', () => quietly(async () => {
  const s = await openStand();
  s.hud.fails = s.viewer.fails = 'made up';
  s.app.seek(100);
  s.run(0.2);
  s.app.problems.models = 'Models could not be loaded: made up';
  assert.ok(s.app.problems.hudDraw && s.app.problems.render);
  s.app.closeDemo();
  assert.deepEqual([s.app.problems.hudDraw, s.app.problems.render, s.app.problems.models], [null, null, null]);
}));

test('models that could not be loaded stay said, however many good pictures follow', async () => {
  const s = await openStand();
  s.app.problems.models = 'Models could not be loaded: made up';
  s.app.seek(100);
  s.app.play();
  s.run(10);
  assert.equal(s.app.problems.models, 'Models could not be loaded: made up');
});

test('the HUD that could not be loaded at the start stays said', async () => {
  const s = await openStand();
  s.app.hud = null;
  s.app.problems.hud = 'HUD: made up';
  s.app.play();
  s.run(5);
  s.app.closeDemo();
  assert.equal(s.app.problems.hud, 'HUD: made up');
});

test('a mixer that fails once: "no sound" goes away with the next second that works, and the bar hears of both', () => quietly(async () => {
  const s = await openStand();
  s.app.seek(100);
  s.app.play();
  s.run(0.5);
  const heard: (string | null)[] = [];
  s.app.on('state', () => { heard.push(s.app.problems.audio); });
  s.audio.fails = 'made up';
  s.run(0.1);
  assert.equal(s.app.problems.audio, 'Game sound failed: made up');
  s.audio.fails = null;
  s.run(1.2);
  assert.equal(s.app.problems.audio, null);
  assert.deepEqual(heard, ['Game sound failed: made up', null]);
}));

test('the line itself: shown once for the same text, replaced by another', () => {
  const put: (string | null)[] = [];
  const l = new ErrorLine((t) => { put.push(t); });
  l.pass(5);
  l.failed('a'); l.failed('a'); l.pass(5);
  assert.deepEqual(put, ['a']);
  l.failed('b'); l.worked(); l.pass(0.6); l.failed('b'); l.worked(); l.pass(0.6);
  assert.deepEqual(put, ['a', 'b'], 'the second is counted from the last failure');
  l.pass(0.5);
  assert.deepEqual(put, ['a', 'b', null]);
  l.reset();
  assert.equal(put.length, 3);
});
