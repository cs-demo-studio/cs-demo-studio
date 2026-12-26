// The view draws a picture when there is something new to see and rests otherwise, keeps to the
// pictures a second set in Settings, and lets the demo and its sound go on while nobody can see it
// (src/app/app.ts, src/app/pictures.ts).
//   node test/view-rests.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clock, openStand, StandCanvas, StandClip, StandHud, StandViewer, type Stand } from './view-stand.ts';

const { Pace, pictureRate, setPictureRate, PictureWatch } = await import('../src/app/pictures.ts');
const { keptCanvas } = await import('../src/core/canvas.ts');
const { noticeFiles } = await import('../src/core/gamefs.ts');
const { mockTimeline } = await import('./ui-mock.ts');

const near = (a: number, b: number, eps: number, what: string) => assert.ok(Math.abs(a - b) <= eps, `${what}: expected ${b}, got ${a}`);

// ---------------------------------------------------------------- at rest

test('paused and nothing new: not one drawing command', async () => {
  const s = await openStand();
  const before = { hud: s.hud.draws, copies: s.overlay.copies, clears: s.overlay.clears };
  let ticks = 0, sampled = 0;
  s.app.on('tick', () => { ticks++; });
  const sample = s.tl.sample;
  s.tl.sample = (t) => { sampled++; return sample.call(s.tl, t); };
  s.run(10, 144);
  assert.equal(s.drawn(), 0, 'pictures');
  assert.equal(sampled, 0, 'the demo was read');
  assert.deepEqual({ hud: s.hud.draws, copies: s.overlay.copies, clears: s.overlay.clears }, before);
  assert.ok(ticks > 400, 'the panels still hear of every step');
});

test('the same with a paused clip, and with no demo open', async () => {
  const s = await openStand();
  s.app.setFrameSource(new StandClip());
  s.app.pause();
  s.run(1);
  s.drawn();
  s.run(10);
  assert.equal(s.drawn(), 0);
  const none = await openStand({ demo: false });
  none.run(1);
  const clears = none.overlay.clears;
  none.run(10);
  assert.equal(none.overlay.clears, clears);
});

/** Everything that can change the picture. Each must bring a new one, and then rest again. */
const CHANGES: Record<string, (s: Stand) => void> = {
  'the time': (s) => s.app.seek(100),
  'the camera, set': (s) => s.app.set({ camera: { mode: 'free', origin: [1, 2, 3], angles: [0, 0, 0] } }),
  'the camera, moved by the keys or the mouse (no event is sent)': (s) => { s.app.state = { ...s.app.state, camera: { mode: 'free', origin: [9, 9, 9], angles: [0, 5, 0] } }; },
  'the watched player': (s) => s.app.watch(4),
  'x-ray': (s) => s.app.set({ xray: true }),
  'the HUD switched off': (s) => s.app.set({ showHud: false }),
  'the weapon switched off': (s) => s.app.set({ showViewModel: false }),
  'the radar': (s) => s.app.set({ showRadar: !s.app.state.showRadar }),
  'the recorded scoreboard': (s) => s.app.set({ showScoreboard: !s.app.state.showScoreboard }),
  'the whiteout': (s) => s.app.set({ showWhiteout: !s.app.state.showWhiteout }),
  'Tab held': (s) => { s.app.scoreboardHeld = true; },
  'a clip that takes over the view': (s) => { s.app.setFrameSource(new StandClip()); s.app.pause(); },
  'the HUD arriving late': (s) => { s.app.hud = new StandHud(); },
  'another map': (s) => { s.app.map = {} as never; },
  'another demo': (s) => { s.app.timeline = mockTimeline(3); },
  'another viewer': (s) => { s.app.viewer = new StandViewer() as never; },
  'the size of the window': (s) => { s.size.width = 1000; },
  'the height of the view': (s) => { s.size.height = 555; },
  'another monitor (more pixels)': () => { (globalThis as { devicePixelRatio: number }).devicePixelRatio = 1.5; },
  'a model, sprite or list that arrives late': (s) => { s.viewer.changes++; },
  'a clip picture drawn with the same viewer': (s) => { s.viewer.setSize(320, 180); s.viewer.render(s.tl.sample(5), { mode: 'pov', slot: 2 }, {} as never); s.viewer.pictures.pop(); },
  'the 3D view coming back': (s) => { s.viewer.lost = true; s.run(0.5); s.viewer.lost = false; s.viewer.changes++; },
  'the HUD canvas emptied by a restart': (s) => { s.overlay.lost = true; s.run(0.5); s.overlay.lost = false; s.overlay.dispatchEvent(new Event('contextrestored')); },
  'only the event of the HUD canvas': (s) => { s.overlay.dispatchEvent(new Event('contextrestored')); },
  'somebody who asks for one (redraw)': (s) => s.app.redraw(),
  'the window coming back from the taskbar': (s) => { s.run(3, 1); },
};

for (const [what, change] of Object.entries(CHANGES)) {
  test(`a new picture after: ${what}`, async () => {
    (globalThis as { devicePixelRatio: number }).devicePixelRatio = 1;
    const s = await openStand();
    s.run(2);
    assert.equal(s.drawn(), 0, 'it rested before');
    change(s);
    const viewer = s.app.viewer as unknown as StandViewer;
    const count = () => viewer.pictures.length + (s.app.frameSource instanceof StandClip ? s.app.frameSource.draws.length : 0);
    const before = count();
    s.run(1);
    const n = count() - before;
    assert.ok(n >= 2 && n <= 4, `${n} pictures`);
    s.run(5);
    assert.equal(count() - before, n, 'it rests again');
  });
}

test('the volume and other things that are not in the picture cost at most a moment', async () => {
  const s = await openStand();
  s.app.set({ volume: 0.3 });
  s.run(3);
  assert.ok(s.drawn() <= 2);
});

test('inside a paused clip: its playhead, an edit, and the fly camera', async () => {
  const s = await openStand();
  const a = new StandClip();
  s.app.setFrameSource(a, 1);
  s.app.pause();
  s.run(1);
  const n = a.draws.length;
  s.app.seek(3);
  s.run(1);
  assert.equal(a.draws.length, n + 2);
  assert.equal(a.draws.at(-1), 3);
  s.app.flyPreview = true;
  s.run(1);
  assert.equal(a.draws.length, n + 4);
  // an edit makes a new clip at the same place
  const b = new StandClip();
  s.app.setFrameSource(b, 3);
  s.app.pause();
  s.run(1);
  assert.equal(b.draws.length, 2);
  s.run(5);
  assert.equal(b.draws.length, 2);
});

test('a paused picture that gets better with every draw is drawn until it is done', async () => {
  const s = await openStand();
  const c = new StandClip(8, 40);
  s.app.setFrameSource(c, 2);
  s.app.pause();
  s.run(3);
  assert.ok(c.settled);
  assert.ok(c.draws.length >= 41 && c.draws.length <= 43, `${c.draws.length} draws`);
  s.run(5);
  assert.ok(c.draws.length <= 43);
});

test('one viewer is left alone while an export draws with it, and the view is drawn again after', async () => {
  const s = await openStand();
  const api = s.app.api as unknown as { activeExports: number };
  s.app.play();
  s.run(0.2);
  api.activeExports = 1;
  s.run(0.1);
  assert.equal(s.app.state.playing, false);
  s.drawn();
  for (let i = 0; i < 20; i++) { s.viewer.render(s.tl.sample(i), { mode: 'pov', slot: 2 }, {} as never); s.run(0.05); }
  assert.equal(s.drawn(), 20, 'only the pictures of the export');
  api.activeExports = 0;
  s.run(1);
  assert.equal(s.drawn(), 2);
});

test('a picture somebody else left on the 3D canvas goes with the next one of the screen', async () => {
  const s = await openStand();
  s.run(1.001, 240);
  // just after a step, so that 60 a second would let three pictures of the screen pass
  for (let i = 0; i < 5; i++) {
    const n = s.viewer.pictures.length;
    s.viewer.changes++;
    s.run(1 / 240, 240);
    assert.equal(s.viewer.pictures.length, n + 1);
    s.run(0.5, 240);
  }
});

// ---------------------------------------------------------------- files that arrive late

test('a file that arrives is noticed once what waited for it has been made', async () => {
  let give: (b: Uint8Array | null) => void = () => {};
  const made: string[] = [];
  const seen: string[][] = [];
  const files = noticeFiles({ read: () => new Promise((r) => { give = r; }), readText: async () => 'text' }, () => { seen.push([...made]); });
  const model = (async () => { const b = await files.read('models/a.mdl'); await Promise.resolve(); await Promise.resolve(); made.push(b ? 'model' : 'nothing'); })();
  give(new Uint8Array(1));
  await model;
  assert.deepEqual(seen, [], 'not before');
  await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(seen, [['model']]);
  await files.readText('sound/materials.txt');
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(seen.length, 2);
  let told = 0;
  const failing = noticeFiles({ read: () => Promise.reject(new Error('gone')), readText: async () => null }, () => { told++; });
  await assert.rejects(failing.read('x'));
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(told, 0, 'a file that cannot be read changes nothing');
});

test('a canvas painted once is painted again after a restart, and the view hears of it', async () => {
  const doc = globalThis as unknown as { document?: unknown };
  doc.document = { createElement: () => new StandCanvas() };
  const s = await openStand();
  let painted = 0;
  const c = keptCanvas(64, 32, () => { painted++; })!;
  assert.deepEqual([painted, c.width, c.height], [1, 64, 32]);
  s.run(2);
  s.drawn();
  c.dispatchEvent(new Event('contextrestored'));
  assert.equal(painted, 2);
  s.run(1);
  assert.equal(s.drawn(), 2);
  delete doc.document;
});

// ---------------------------------------------------------------- so many a second

/** Pictures a second for each kind of screen at a limit of 30, 60 and 120: every one of the screen's own, every
 *  second one, every third one ... */
const EVEN: Record<number, [at30: number, at60: number, at120: number]> = {
  60: [30, 60, 60], 75: [37.5, 75, 75], 144: [28.8, 72, 144], 165: [33, 55, 165], 239: [239 / 8, 239 / 4, 239 / 2], 360: [30, 60, 120],
};
for (const hz of [60, 75, 144, 165, 239, 360]) {
  for (const limit of [30, 60, 120, 0]) {
    test(`a ${hz} Hz screen with ${limit || 'no'} limit: the right number of pictures and the right time`, async () => {
      setPictureRate(limit);
      const s = await openStand();
      s.app.seek(100);
      s.app.play();
      s.run(0.5, hz);
      const t0 = s.app.state.time, n0 = s.viewer.pictures.length;
      s.run(10, hz);
      near((s.viewer.pictures.length - n0) / 10, limit ? EVEN[hz][[30, 60, 120].indexOf(limit)] : hz, 0.2, 'pictures a second');
      near(s.app.state.time - t0, 10, 0.05, 'seconds of the demo');
      s.app.set({ speed: 4 });
      const t1 = s.app.state.time;
      s.run(5, hz);
      near(s.app.state.time - t1, 20, 0.2, 'seconds at 4x');
      // a clip keeps the same time
      const c = new StandClip(60);
      s.app.setFrameSource(c);
      s.run(7, hz);
      near(s.app.frameTime, 7, 0.05, 'seconds of the clip');
    });
  }
}

test('the free camera flies equally far at every limit', async () => {
  const far: number[] = [];
  for (const limit of [30, 60, 120, 0]) {
    setPictureRate(limit);
    const s = await openStand();
    // as CameraControl moves it: 320 units a second while a key is held
    let moved = 0;
    s.app.beforeRender = (dt) => { moved += 320 * dt; s.app.state = { ...s.app.state, camera: { mode: 'free', origin: [moved, 0, 0], angles: [0, 0, 0] } }; };
    s.run(5, 144);
    far.push(moved);
  }
  for (const f of far) near(f, 1600, 12, 'units in five seconds');
});

test('the keys move the fly camera over a paused movie, and not a camera nobody looks through', async () => {
  const s = await openStand();
  let moved = 0;
  s.app.beforeRender = (dt) => { moved += dt; };
  const after = (seconds: number) => { moved = 0; s.run(seconds); return moved; };
  near(after(2), 2, 0.1, 'the free camera in the demo');
  s.app.setFrameSource(new StandClip(60));
  s.app.pause();
  assert.equal(after(1), 0, 'the movie from its own camera');
  s.app.flyPreview = true;
  near(after(2), 2, 0.1, 'the fly camera');
  s.app.play();
  assert.equal(after(1), 0, 'while the movie plays the view is the movie');
});

test('the setting is remembered, and nonsense in its place means the default', () => {
  setPictureRate(120);
  assert.equal(localStorage.getItem('studio.pictures'), '120');
  setPictureRate(47);
  assert.equal(pictureRate(), 120, 'only the offered choices');
  setPictureRate(60);
  assert.equal(pictureRate(), 60);
});

test('pictures are spread evenly, also after a break', () => {
  const p = new Pace();
  const at: number[] = [];
  for (let i = 0; i < 1440; i++) if (p.ready(i * (1000 / 144), 60)) at.push(i * (1000 / 144));
  for (const [i, v] of at.slice(2).entries()) near(v - at[i + 1], 2000 / 144, 0.01, `picture ${i}`);
  // a long break: one picture at once, no burst to catch up
  const from = 60_000;
  let n = 0;
  for (let i = 0; i < 144; i++) if (p.ready(from + i * (1000 / 144), 60)) n++;
  assert.equal(n, 72, 'pictures in the second after the break');
});

/** A screen of `hz` pictures a second whose calls come up to `uneven` ms late: how many of its own steps
 *  lie between two pictures that were let through (and how often), and the pictures a second. */
function played(hz: number, limit: number, uneven: number): { steps: Map<number, number>; perSecond: number } {
  const p = new Pace(), steps = new Map<number, number>(), seconds = 300;
  let seed = 7, last = -1, n = 0;
  for (let i = 0; i < seconds * hz; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    if (!p.ready(1000 + (i * 1000) / hz + (seed / 4294967296) * uneven, limit)) continue;
    n++;
    // (how fast the screen is has to be found out first)
    if (i < hz / 2) continue;
    if (last >= 0) steps.set(i - last, (steps.get(i - last) ?? 0) + 1);
    last = i;
  }
  return { steps, perSecond: n / seconds };
}

test('a screen that runs a little beside the limit gets every picture, also when its calls come unevenly', () => {
  for (const [hz, limit] of [[59.94, 60], [59.95, 60], [60, 60], [60.05, 60], [61, 60], [50, 60], [119.88, 120], [120, 120], [29.97, 30]]) {
    for (const uneven of [0, 0.3, 1, 2]) assert.deepEqual([...played(hz, limit, uneven).steps.keys()], [1], `${hz} Hz at ${limit}, ${uneven} ms`);
  }
});

test('a screen of a multiple of the limit gets every second or fourth picture, always', () => {
  for (const [hz, limit, step] of [[59.94, 30, 2], [60, 30, 2], [119.88, 60, 2], [120, 60, 2], [120.05, 60, 2], [239.76, 60, 4], [240, 60, 4], [239.76, 120, 2]]) {
    for (const uneven of [0, 0.3, 1]) assert.deepEqual([...played(hz, limit, uneven).steps.keys()], [step], `${hz} Hz at ${limit}, ${uneven} ms`);
  }
});

test('on any other screen every picture stands for the same number of steps too', () => {
  for (const [hz, limit, step] of [
    [75, 60, 1], [90, 60, 1], [100, 60, 2], [143.98, 60, 2], [165, 60, 3], [180, 60, 3], [200, 60, 3], [280, 60, 5], [360, 60, 6],
    [75, 30, 2], [100, 30, 3], [143.98, 30, 5], [143.98, 120, 1], [165, 120, 1], [200, 120, 2], [360, 120, 3],
  ]) {
    for (const uneven of [0, 0.3, ...(hz <= 280 ? [1] : [])]) assert.deepEqual([...played(hz, limit, uneven).steps.keys()], [step], `${hz} Hz at ${limit}, ${uneven} ms`);
  }
});

test('a graphics card that needs most of the time for a picture still gets its pauses, also after a hiccup', () => {
  // a 240 Hz screen, and 10 ms for every picture: the page misses the moments in between
  const p = new Pace(), step = 1000 / 240;
  let free = 0, at: number[] = [];
  for (let i = 0; i < 240 * 4; i++) {
    const now = i * step;
    if (now < free) continue;
    // the first second nothing moves; after two there is a break
    if (i === 480) free = now + 300;
    else if (p.ready(now, 60) && i > 240) { at.push(i); free = now + 10; }
  }
  at = at.filter((i) => i < 480 || i > 600);
  const steps = at.slice(1).map((v, i) => v - at[i]).filter((n) => n < 50);
  assert.ok(steps.length > 130, `${steps.length}`);
  assert.deepEqual([...new Set(steps)], [4]);
});

test('a usual screen of 59.94 Hz with uneven calls shows every picture of a playing demo', async () => {
  setPictureRate(60);
  const s = await openStand();
  let seed = 3;
  Object.defineProperty(s, 'lag', { get: () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return 3 + (seed / 4294967296) * 1.5; } });
  s.app.seek(100);
  s.app.play();
  s.run(1, 59.94);
  s.drawn();
  const t0 = s.app.state.time;
  s.run(60, 59.94);
  const n = s.drawn();
  assert.ok(n >= 3595, `${n} of 3596 pictures`);
  near(s.app.state.time - t0, 60, 0.05, 'seconds of the demo');
});

test('clip pictures that are made meanwhile do not make the view faster than the limit', async () => {
  setPictureRate(60);
  const s = await openStand();
  s.app.seek(100);
  s.app.play();
  s.run(1, 144);
  // somebody draws with the same viewer four times a second: the view is put back at once each time
  const n = s.viewer.pictures.length;
  for (let i = 0; i < 40; i++) { s.viewer.changes++; s.run(0.25, 144); }
  const extra = s.viewer.pictures.length - n - 720;
  assert.ok(extra >= 0 && extra <= 40, `${extra} more than 72 a second`);
});

test('the watch: two pictures for a change, more while asked, none for the same again', () => {
  const w = new PictureWatch();
  const a = {};
  assert.equal(w.wants([a, 1]), true);
  w.drew(); w.drew();
  assert.equal(w.wants([a, 1]), false);
  assert.equal(w.wants([a, NaN]), true);
  w.drew(true); w.drew(true); w.drew(true);
  assert.equal(w.wants([a, NaN]), true, 'NaN is the same as NaN, and the picture is still being worked on');
  w.drew(); w.drew();
  assert.equal(w.wants([a, NaN]), false);
  assert.equal(w.wants([{}, NaN]), true, 'another object with the same content is a change');
});

// ---------------------------------------------------------------- nobody can see it

test('minimised: nothing is drawn, the demo and its sound go on, and coming back shows it at once', async () => {
  const s = await openStand();
  s.app.seek(100);
  s.app.play();
  s.run(1);
  s.drawn();
  // a minimised window is asked for one picture a second
  const t0 = s.app.state.time, calls = s.audio.calls.length;
  s.run(20, 1);
  assert.ok(s.drawn() <= 1, 'at most the one that was due when it went');
  near(s.app.state.time - t0, 20, 0.4, 'seconds of the demo');
  const heard = s.audio.calls.slice(calls);
  assert.ok(heard.length > 300, `${heard.length} calls of the mixer`);
  const holes = heard.slice(1).map((c, i) => c.at - heard[i].at);
  assert.ok(Math.max(...holes.slice(8)) <= 60, `the mixer waited ${Math.max(...holes.slice(8))} ms`);
  assert.ok(heard.every((c) => c.playing && c.listener.origin.every(Number.isFinite)));
  const at = clock.now;
  s.run(0.1);
  assert.ok(s.viewer.pictures.length && s.viewer.pictures.at(-1)!.at > at);
  assert.ok(s.viewer.pictures.find((p) => p.at > at)!.at - at < 40, 'the first picture comes with the second one the screen asks for');
});

test('minimised and paused: nothing at all, and nothing is lost', async () => {
  const s = await openStand();
  s.run(20, 1);
  assert.equal(s.drawn(), 0);
  s.run(1);
  assert.ok(s.drawn() >= 2);
});

test('a page that is busy for a moment is not a hidden window: the demo does not jump ahead', async () => {
  const s = await openStand();
  s.app.seek(100);
  s.app.play();
  s.run(1);
  const t0 = s.app.state.time;
  s.busy(1.5);
  s.run(0.1);
  // (a quarter of a second at most is made up for)
  near(s.app.state.time - t0, 0.25 + 0.1, 0.04, 'seconds of the demo');
  // minimised it is let go on in full, and also when its timer is only called once a second
  s.run(2, 1);
  const t1 = s.app.state.time;
  s.busy(1);
  s.run(3, 1);
  near(s.app.state.time - t1, 4, 0.1, 'seconds while minimised');
  const t2 = s.app.state.time;
  for (let i = 0; i < 10; i++) { s.busy(1); s.run(0.001, 0); }
  near(s.app.state.time - t2, 10, 1.1, 'seconds with a slow timer');
});

test('the clock of the screen and the one of the timer do not add up to more time', async () => {
  const s = await openStand();
  s.app.seek(100);
  s.app.play();
  s.lag = 16;
  s.run(1.02);
  const t0 = s.app.state.time;
  // minimised and back forty times, the timer's last step just before the screen's first
  for (let i = 0; i < 40; i++) { s.run(0.4, 1); s.run(0.1); }
  near(s.app.state.time - t0, 20, 0.05, 'seconds of the demo');
});

test('a screen that never asks (window hidden from the start) lets a playing demo reach its end', async () => {
  const s = await openStand();
  const end = s.tl.info.endTime;
  s.app.seek(end - 3);
  s.app.play();
  s.drawn();
  s.run(5, 0);
  assert.equal(s.app.state.time, end);
  assert.equal(s.app.state.playing, false);
  assert.ok(s.drawn() <= 1);
});

test('a graphics card that needs 400 ms for a picture still shows them', async () => {
  const s = await openStand();
  s.app.seek(100);
  s.app.play();
  s.drawn();
  const from = clock.now;
  // the screen asks again only when the last picture is through, and at once when nothing was drawn
  while (clock.now - from < 20_000) { const n = s.viewer.pictures.length; s.run(1 / 60); if (s.viewer.pictures.length > n) s.run(0.4, 0); }
  const seconds = (clock.now - from) / 1000;
  assert.ok(s.drawn() / seconds > 2, 'more than two pictures a second');
  near(s.app.state.time - 100, seconds, 0.5, 'the demo keeps its speed');
});
