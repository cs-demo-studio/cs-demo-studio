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

// ---------------------------------------------------------------- the pictures of the clips

/** The clip pictures of a program with a demo open. A picture drawn while the card is gone is a black one. */
async function pictures() {
  const s = await openStand();
  let black = false;
  const render = s.viewer.render;
  s.viewer.render = (...args) => { black = !s.viewer.answers(); return render.apply(s.viewer, args); };
  (globalThis as unknown as Record<string, unknown>).document = { createElement: () => Object.assign(new StandCanvas(), { toDataURL: () => (black ? 'black' : 'good') }) };
  const { Thumbs } = await import('../src/highlights/thumbs.ts');
  const thumbs = new Thumbs(s.app);
  /** A new card with the picture of the clip that starts at `start`. */
  const card = (start: number): { isConnected: boolean; src: string } => {
    const img = { isConnected: true, src: '' };
    const h: Highlight = {
      id: `manual:${start}`, kind: 'manual', badges: ['Manual'], slot: 1, playerName: 'rook', round: 1, liveRound: 1, kills: [],
      autoStart: start, autoEnd: start + 5, start, end: start + 5, coverage: 1,
    };
    thumbs.show(h, img as unknown as HTMLImageElement);
    return img;
  };
  const wait = (ms: number) => new Promise((r) => { setTimeout(r, ms); });
  const until = async (ok: () => boolean) => { for (let i = 0; i < 1000 && !ok(); i++) await wait(10); assert.ok(ok()); };
  return { s, thumbs, card, wait, until };
}

test('a clip picture waits while the card is gone', async () => {
  const { s, card, wait, until } = await pictures();
  s.viewer.lost = true;
  const a = card(100);
  await wait(120);
  assert.equal(a.src, '');
  assert.equal(s.drawn(), 0, 'nothing is drawn for it');
  s.viewer.lost = false;
  await until(() => a.src !== '');
  assert.equal(a.src, 'good');
});

test('clip pictures made after the card has gone and before the page hears of it are made again', async () => {
  const { s, card, until } = await pictures();
  const before = card(100);
  await until(() => before.src !== '');
  assert.equal(before.src, 'good');
  // three more are due when the card restarts; the page is told only when all of them have been drawn
  s.drawn();
  s.viewer.dead = true;
  const cards = [110, 120, 130].map(card);
  let n = 0;
  await until(() => (n += s.drawn()) >= 4);
  assert.deepEqual(cards.map((c) => c.src), ['', '', ''], 'a black one would stay for as long as the demo is open');
  s.viewer.lost = true;
  await until(() => s.drawn() === 0);
  s.viewer.lost = s.viewer.dead = false;
  await until(() => cards.every((c) => c.src !== ''));
  assert.deepEqual(cards.map((c) => c.src), ['good', 'good', 'good']);
  assert.equal(before.src, 'good');
  // and what is kept for the next time the list is shown is good as well
  assert.deepEqual([100, 110, 120, 130].map((start) => card(start).src), ['good', 'good', 'good', 'good']);
});

test('a flashbang covers the first kill of a clip: its picture is the next kill that can be seen, or the nearest moment', async () => {
  const { s, thumbs, until } = await pictures(), { viewer } = s, { render } = viewer, times: number[] = [];
  viewer.render = (...args) => { times.push(args[0].time); return render.apply(viewer, args); };
  const kill = (time: number) => ({ time, victim: 2, weapon: 'ak47', headshot: false, tags: [] });
  let n = 0;
  const drawn = async (white: (t: number) => number, kills: number[], waits?: { start: number; end: number }[]): Promise<number> => {
    const img = { isConnected: true, src: '' }, asked: unknown[] = [];
    Object.assign(viewer, { covered: (slot: number, t: number, whiteout: boolean) => { asked.push([slot, whiteout]); return white(t); } });
    s.app.state.showWhiteout = ++n % 2 === 0;
    times.length = 0;
    thumbs.show({ id: `auto:${n}`, kind: 'multi', badges: [], slot: 1, playerName: 'rook', round: 1, liveRound: 1, kills: kills.map(kill), autoStart: 200, autoEnd: 206, start: 200, end: 206, coverage: 1, ...(waits ? { waits } : {}) }, img as unknown as HTMLImageElement);
    await until(() => img.src !== '');
    assert.deepEqual(asked[0], [1, n % 2 === 0], 'for its player, and as the Whiteout box says');
    return Math.round(100 * times.at(-1)!) / 100;
  };
  assert.equal(await drawn(() => 0, [202, 204]), 201.85);
  assert.equal(await drawn((t) => (t < 203 ? 0.9 : 0), [202, 204]), 203.85);
  assert.equal(await drawn((t) => (t > 201.6 ? 0.9 : 0), [202, 204]), 201.5);
  assert.equal(await drawn((t) => (t < 204 ? 0.9 : 0), []), 204);
  assert.equal(await drawn(() => 1, [202, 204]), 201.85, 'white all the time');
  assert.equal(await drawn((t) => (t < 202.2 ? 0.9 : 0), [202], [{ start: 202.4, end: 204.2 }]), 204.5, 'not out of the waiting that the clip leaves out');
});

test('a clip picture that fails is left out, unless the card went away under it', async () => {
  const { s, card, wait, until } = await pictures();
  const warn = console.warn;
  let said = 0;
  console.warn = () => { said++; };
  try {
    s.viewer.fails = 'made up';
    s.viewer.dead = true;
    const a = card(100);
    await until(() => said === 1);
    s.viewer.fails = null;
    s.viewer.dead = false;
    await until(() => a.src !== '');
    assert.equal(a.src, 'good');
    s.viewer.fails = 'made up';
    const b = card(110);
    await until(() => said === 2);
    await wait(200);
    assert.deepEqual([b.src, said], ['', 2], 'not over and over');
  } finally {
    console.warn = warn;
  }
});

test('the words: patient first, then what to do', () => {
  assert.equal(lostText(0), 'The graphics card restarted. The picture comes back in a moment.');
  assert.equal(lostText(19.9), lostText(0));
  assert.equal(lostText(20), 'The graphics card restarted. Close and open the program if the picture does not come back.');
});
