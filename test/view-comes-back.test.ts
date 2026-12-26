// What the live view does while the graphics card has taken the 3D view away, and when it is back
// (src/app/app.ts), what the view says meanwhile (src/ui/viewarea.ts), and the clip pictures that are
// made with the same 3D view (src/highlights/thumbs.ts).
//   node test/view-comes-back.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Highlight } from '../src/highlights/types.ts';
import { lostText } from '../src/ui/viewarea.ts';
import { openStand, StandCanvas, StandClip } from './view-stand.ts';

test('while it is gone nothing is drawn; a playing demo and its sound go on; back means a new picture', async () => {
  const s = await openStand();
  s.app.seek(100);
  s.app.play();
  s.run(1);
  s.drawn();
  s.viewer.lost = true;
  const t0 = s.app.state.time, n = s.audio.calls.length, hud = s.hud.draws;
  s.run(3);
  assert.equal(s.drawn(), 0);
  assert.equal(s.hud.draws, hud, 'no HUD on a black picture');
  assert.ok(s.app.state.time - t0 > 2.9);
  assert.ok(s.audio.calls.length - n > 150);
  s.viewer.lost = false;
  s.viewer.changes++;
  s.run(0.1);
  assert.ok(s.drawn() >= 5);
});

test('paused, it is drawn again as soon as it is back, although nothing else changed', async () => {
  const s = await openStand();
  s.run(1);
  s.drawn();
  s.viewer.lost = true;
  s.run(5);
  assert.equal(s.drawn(), 0);
  s.viewer.lost = false;
  s.viewer.changes++;
  s.run(1);
  assert.equal(s.drawn(), 2);
});

test('a clip waits for its own canvases too: they come back at another moment than the 3D view', async () => {
  const s = await openStand();
  const c = new StandClip();
  s.app.setFrameSource(c, 2);
  s.app.pause();
  s.run(1);
  const n = c.draws.length;
  s.viewer.lost = true;
  c.lost = true;
  s.run(1);
  s.viewer.lost = false;
  s.viewer.changes++;
  s.run(1);
  assert.equal(c.draws.length, n, 'one of its canvases is still empty');
  c.lost = false;
  s.run(1);
  assert.equal(c.draws.length, n + 2);
  assert.equal(c.draws.at(-1), 2, 'at the same moment');
});

test('a clip picture waits for the card, and one that was made just as it went is made again', async () => {
  (globalThis as unknown as Record<string, unknown>).document = { createElement: () => new StandCanvas() };
  const { Thumbs } = await import('../src/highlights/thumbs.ts');
  const s = await openStand();
  const thumbs = new Thumbs(s.app);
  const clip = (start: number): Highlight => ({
    id: `manual:${start}`, kind: 'manual', badges: ['Manual'], slot: 1, playerName: 'rook', round: 1, liveRound: 1, kills: [],
    autoStart: start, autoEnd: start + 5, start, end: start + 5, coverage: 1,
  });
  const card = () => ({ isConnected: true, src: '' });
  const wait = (ms: number) => new Promise((r) => { setTimeout(r, ms); });

  s.viewer.lost = true;
  const a = card();
  thumbs.show(clip(100), a as unknown as HTMLImageElement);
  await wait(120);
  assert.equal(a.src, '');
  assert.equal(s.drawn(), 0, 'nothing is drawn for it');
  s.viewer.lost = false;
  await wait(1100);
  assert.equal(a.src, 'data:320x180');

  const b = card(), render = s.viewer.render;
  s.viewer.render = (...args) => { s.viewer.lost = true; return render.apply(s.viewer, args); };
  thumbs.show(clip(110), b as unknown as HTMLImageElement);
  await wait(120);
  assert.equal(b.src, '', 'this one would stay black for as long as the demo is open');
  s.viewer.render = render;
  s.viewer.lost = false;
  await wait(1100);
  assert.equal(b.src, 'data:320x180');
});

test('the words: patient first, then what to do', () => {
  assert.equal(lostText(0), 'The graphics card restarted. The picture comes back in a moment.');
  assert.equal(lostText(19.9), lostText(0));
  assert.equal(lostText(20), 'The graphics card restarted. Close and open the program if the picture does not come back.');
});
