// What the live view does while the graphics card has taken the 3D view away, and when it is back
// (src/app/app.ts), and what the view says meanwhile (src/ui/viewarea.ts).
//   node test/view-comes-back.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lostText } from '../src/ui/viewarea.ts';
import { openStand, StandClip } from './view-stand.ts';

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

test('the words: patient first, then what to do', () => {
  assert.equal(lostText(0), 'The graphics card restarted. The picture comes back in a moment.');
  assert.equal(lostText(19.9), lostText(0));
  assert.equal(lostText(20), 'The graphics card restarted. Close and open the program if the picture does not come back.');
});
