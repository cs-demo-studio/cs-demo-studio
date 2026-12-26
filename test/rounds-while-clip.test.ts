// Rounds, kills and players while a clip plays: they leave the clip and go to that moment of the demo,
// the seek bar and the plain arrows stay inside it (src/app/app.ts, src/app/nav.ts, src/app/keys.ts, and
// the lists and buttons of src/ui/).
//   node test/rounds-while-clip.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { App, Stand } from './view-stand.ts';
import { smallPage, SmallElement, SmallEvent } from './small-dom.ts';

const page = smallPage();
const { openStand, StandClip } = await import('./view-stand.ts');
const { installKeys } = await import('../src/app/keys.ts');
const { KILL_LEAD, roundPlayStart } = await import('../src/app/nav.ts');
const { RoundStrip } = await import('../src/ui/roundstrip.ts');
const { RoundsList } = await import('../src/ui/roundslist.ts');
const { PlayersPanel } = await import('../src/ui/players.ts');
const { TransportBar } = await import('../src/ui/transport.ts');
const { Project } = await import('../src/highlights/project.ts');

/** A clip of a player: output time 0 is demo time `from`. */
class DemoClip extends StandClip {
  from: number;
  slot: number;
  constructor(from: number, seconds: number, slot: number) { super(seconds); this.from = from; this.slot = slot; }
  demoAt(t: number) { return this.from + Math.min(this.duration, t); }
  eyesAt() { return this.slot; }
}

const el = (x: unknown) => x as SmallElement;

interface Window_ extends Stand {
  strip: SmallElement;
  rounds: SmallElement;
  players: SmallElement;
  /** The buttons Round, Kill, Play, Kill, Round. */
  buttons: SmallElement[];
  slots: number[];
}

let keysFor: App | null = null;
async function window_(): Promise<Window_> {
  const s = await openStand({ demo: false });
  const strip = new RoundStrip(s.app), rounds = new RoundsList(s.app), players = new PlayersPanel(s.app);
  const bar = new TransportBar(s.app, { setMode() {} } as never, '16:9', () => {});
  // (the keys of the windows of earlier tests go to nowhere)
  const app = s.app;
  keysFor = app;
  installKeys(new Proxy(app, { get: (o, k) => { if (keysFor !== app && typeof o[k as keyof App] === 'function') return () => {}; return Reflect.get(o, k, o); } }), { toggle() {} } as never, () => players.playerOrder());
  s.app.setDemo(s.tl, null, s.audio, 'mock.dem');
  s.app.seek(500);
  s.run(1);
  return { ...s, strip: el(strip.el), rounds: el(rounds.el), players: el(players.el), buttons: el(bar.el).querySelectorAll('.vg-button').slice(0, 5), slots: players.playerOrder() };
}

/** Rook's kills are in this round of the made-up demo, and a clip of eight seconds in it. */
const ROUND = 9;
const roundOf = (s: Stand, n: number) => s.app.stats!.rounds.find((r) => r.number === n)!;
function playClip(s: Stand, opts: { paused?: boolean; at?: number; slot?: number } = {}): DemoClip {
  const c = new DemoClip(roundOf(s, ROUND).freezeEndTime + 12, 8, opts.slot ?? 1);
  s.app.setFrameSource(c, opts.at ?? 1);
  if (opts.paused) s.app.pause();
  s.run(0.2);
  return c;
}

test('the list of rounds says in a few words how each one ended, and the whole sentence of the game in the tooltip', async () => {
  const s = await window_();
  const cells = () => s.rounds.querySelectorAll('.vg-list-row').map((r) => r.children[2]);
  for (const r of s.app.stats!.rounds) r.reason = r.number % 2 ? '#CTs_Win' : '#Target_Bombed';
  s.app.setDemo({ ...s.tl, info: { ...s.tl.info, fileName: 'other.dem' } } as never, null, s.audio, 'other.dem');
  const ended = s.app.stats!.rounds.map((r) => r.reason);
  assert.ok(ended.includes('#CTs_Win') && ended.includes('#Target_Bombed'));
  assert.deepEqual(cells().map((c) => c.textContent), ended.map((x) => (x === '#CTs_Win' ? 'CTs win' : 'Bombed')));
  assert.match(String(cells()[ended.indexOf('#CTs_Win')].title), /^CTs Win\. Round \w+ \(\d+ in the demo\), length /);
});

const near = (a: number, b: number, eps = 0.3) => assert.ok(Math.abs(a - b) <= eps, `expected ${b}, got ${a}`);

/** Every way to a round or a kill, and where it leads from the clip. */
const WAYS: Record<string, { go: (s: Window_) => void; to: (s: Window_) => number }> = {
  'a click in the round strip': { go: (s) => s.strip.children[14].click(), to: (s) => roundPlayStart(roundOf(s, 15)) },
  'a click in the Rounds list': { go: (s) => s.rounds.querySelectorAll('.vg-list-row')[14].dispatchEvent(new SmallEvent('mousedown')), to: (s) => roundPlayStart(roundOf(s, 15)) },
  'Page Down': { go: () => page.key('PageDown'), to: (s) => roundPlayStart(roundOf(s, ROUND + 1)) },
  'Page Up, well into the round': { go: () => page.key('PageUp'), to: (s) => roundPlayStart(roundOf(s, ROUND)) },
  'the button Round, back': { go: (s) => s.buttons[0].click(), to: (s) => roundPlayStart(roundOf(s, ROUND)) },
  'the button Round, on': { go: (s) => s.buttons[4].click(), to: (s) => roundPlayStart(roundOf(s, ROUND + 1)) },
  'Shift and Right: the next kill': { go: () => page.key('ArrowRight', { shiftKey: true }), to: (s) => nextKillAfter(s) },
  'the button Kill, on': { go: (s) => s.buttons[3].click(), to: (s) => nextKillAfter(s) },
  'Shift and Left: the kill before': { go: () => page.key('ArrowLeft', { shiftKey: true }), to: (s) => s.app.stats!.killsOf(1).filter((k) => k.time - KILL_LEAD < clipNow(s) - 0.5).at(-1)!.time - KILL_LEAD },
};
const clipNow = (s: Stand) => roundOf(s, ROUND).freezeEndTime + 12 + 1.2;
const nextKillAfter = (s: Stand) => s.app.stats!.killsOf(1).find((k) => k.time - KILL_LEAD > clipNow(s) + 0.05)!.time - KILL_LEAD;

for (const [what, { go, to }] of Object.entries(WAYS)) {
  test(`${what}: leaves the clip and goes there`, async () => {
    const s = await window_();
    const want = to(s);
    playClip(s);
    go(s);
    assert.equal(s.app.frameSource, null);
    assert.equal(s.app.state.time, want);
    assert.equal(s.app.state.playing, true, 'it plays on, as the clip did');
    s.run(1);
    near(s.app.state.time, want + 1);
    assert.ok(s.viewer.pictures.at(-1)!.time > want, 'and the view shows the demo');

    // the same from a paused clip stays paused
    playClip(s, { paused: true });
    go(s);
    assert.equal(s.app.frameSource, null);
    assert.equal(s.app.state.time, want);
    assert.equal(s.app.state.playing, false);
  });
}

test('without a clip all of it works as before', async () => {
  const s = await window_();
  s.app.seek(roundOf(s, 5).freezeEndTime + 20);
  page.key('PageDown');
  assert.equal(s.app.state.time, roundPlayStart(roundOf(s, 6)));
  page.key('PageUp');
  assert.equal(s.app.state.time, roundPlayStart(roundOf(s, 5)));
  s.strip.children[2].click();
  assert.equal(s.app.state.time, roundPlayStart(roundOf(s, 3)));
});

test('the plain arrows, the seek bar and Space stay inside the clip', async () => {
  const s = await window_();
  const c = playClip(s, { paused: true, at: 2 });
  page.key('ArrowRight');
  assert.equal(s.app.frameTime, 7);
  page.key('ArrowLeft');
  assert.equal(s.app.frameTime, 2);
  s.app.seek(5.5);
  assert.equal(s.app.frameTime, 5.5);
  page.key(' ');
  assert.equal(s.app.state.playing, true);
  assert.equal(s.app.frameSource, c);
  assert.equal(s.app.state.time, 500, 'the demo waits where it was');
});

test('nowhere to go: the clip plays on', async () => {
  const s = await window_();
  // the end of the last round, after the last kill
  const c = new DemoClip(s.app.stats!.rounds.at(-1)!.endTime - 1, 8, 1);
  s.app.setFrameSource(c);
  s.run(0.5);
  page.key('PageDown');
  page.key('ArrowRight', { shiftKey: true });
  s.run(0.5);
  assert.equal(s.app.frameSource, c);
  near(s.app.frameTime, 1);
});

test('on the Edit and Export screens the movie keeps the view', async () => {
  for (const screen of ['edit', 'export'] as const) {
    const s = await window_();
    s.app.set({ screen });
    const c = playClip(s, { paused: true, at: 3 });
    for (const [what, { go }] of Object.entries(WAYS)) {
      go(s);
      assert.equal(s.app.frameSource, c, `${screen}: ${what}`);
      assert.equal(s.app.frameTime, 3, `${screen}: ${what}`);
    }
    assert.ok(s.buttons.filter((_b, i) => i !== 2).every((b) => b.disabled), 'the round and kill buttons are off');
    assert.equal(s.buttons[2].disabled, false, 'Play is not');
  }
  // no movie yet: the Export screen shows the demo, and its rounds work
  const s = await window_();
  s.app.set({ screen: 'export' });
  assert.ok(s.buttons.every((b) => !b.disabled));
  s.buttons[4].click();
  assert.notEqual(s.app.state.time, 500);
});

test('the buttons for rounds and kills are on while a clip plays', async () => {
  const s = await window_();
  playClip(s);
  assert.ok(s.buttons.every((b) => !b.disabled));
});

test('another player: the demo at the moment on the screen, through his eyes; again: everybody', async () => {
  const s = await window_();
  playClip(s, { paused: true, at: 3 });
  const row = s.players.querySelectorAll('.players-row').find((r) => r.children[1]?.textContent === 'Flint')!;
  row.click();
  assert.equal(s.app.frameSource, null);
  assert.equal(s.app.state.time, roundOf(s, ROUND).freezeEndTime + 15);
  assert.equal(s.app.state.playing, false);
  assert.deepEqual([s.app.state.watched, s.app.state.camera, s.app.state.highlightPlayer], [8, { mode: 'pov', slot: 8 }, 8]);
  // the same row once more only shows everybody's clips again
  const c = playClip(s, { slot: 8 });
  row.click();
  assert.equal(s.app.state.highlightPlayer, null);
  assert.equal(s.app.frameSource, c);
});

test('the player the clip already shows: his clips are listed and the clip plays on', async () => {
  const s = await window_();
  const c = playClip(s);
  s.players.querySelectorAll('.players-row').find((r) => r.children[1]?.textContent === 'rook')!.click();
  assert.equal(s.app.frameSource, c);
  assert.equal(s.app.state.highlightPlayer, 1);
  // the same for the number keys: 1 to 0 in the order of the list
  page.key(String((s.slots.indexOf(1) + 1) % 10));
  assert.equal(s.app.frameSource, c);
  page.key(String((s.slots.indexOf(4) + 1) % 10));
  assert.equal(s.app.frameSource, null);
  assert.equal(s.app.state.watched, 4);
});

test('the lists show the moment on the screen, so on and back count from the marked round', async () => {
  const s = await window_();
  playClip(s);
  s.run(0.5);
  const marked = () => s.strip.children.findIndex((c) => c.classList.contains('is-current')) + 1;
  assert.equal(marked(), ROUND);
  assert.equal(s.rounds.querySelectorAll('.vg-list-row').findIndex((r) => r.classList.contains('is-selected')) + 1, ROUND);
  // who is alive, too: after the last kill of that round, and in the demo as it was left
  const dead = () => s.players.querySelectorAll('.players-row').filter((r) => r.children.at(-1)!.textContent === 'dead').length;
  const deadAt = (t: number) => s.tl.sample(t).players.filter((p) => !p.alive).length;
  const late = s.app.stats!.killsOf(1).filter((k) => k.time < roundOf(s, ROUND).endTime).at(-1)!.time + 0.1;
  s.app.setFrameSource(new DemoClip(late, 0.5, 1));
  s.app.pause();
  s.run(0.5);
  assert.ok(deadAt(late) >= 5 && deadAt(late) !== deadAt(500));
  assert.equal(dead(), deadAt(late));
  s.app.backToDemo();
  s.run(0.5);
  assert.equal(dead(), deadAt(500));
  assert.equal(marked(), s.app.stats!.roundAt(500)!.number);
  // the other screens do not show the lists; back from there they are up to date
  s.app.set({ screen: 'edit' });
  s.run(0.5);
  let read = 0;
  const sample = s.tl.sample;
  s.tl.sample = (t) => { read++; return sample.call(s.tl, t); };
  s.app.setFrameSource(new DemoClip(400, 30, 1));
  s.app.pause();
  for (let i = 0; i < 30; i++) { s.app.seek(i); s.run(1 / 60); }
  assert.equal(read, 0, 'a list nobody sees does not read the demo at every step of a drag');
  s.app.setFrameSource(null);
  s.tl.sample = sample;
  s.app.set({ time: roundOf(s, 3).freezeEndTime + 5 });
  s.run(0.5);
  s.app.set({ screen: 'clips' });
  s.run(0.1);
  assert.equal(marked(), 3);
  assert.equal(s.rounds.querySelectorAll('.vg-list-row').findIndex((r) => r.classList.contains('is-selected')) + 1, 3);
  const lives = () => s.players.querySelectorAll('.players-row').filter((r) => !r.classList.contains('players-all')).map((r) => r.children.at(-1)!.textContent);
  const now = lives();
  s.app.seek(roundOf(s, 3).freezeEndTime + 5);
  s.run(0.5);
  assert.deepEqual(now, lives());
});

// ---------------------------------------------------------------- with the real project behind it

test('leaving a clip keeps its trim and its place in the movie, and lets it go like "Back to the demo"', async () => {
  const s = await openStand();
  const app = s.app;
  Object.assign(app, { fs: { read: async () => null, readText: async () => null } });
  const p = new Project(app);
  for (let i = 0; i < 100 && !p.ready; i++) await new Promise((r) => setTimeout(r, 10));
  assert.ok(p.ready);
  const from = roundOf(s, ROUND).freezeEndTime + 10;
  const h = p.addManual(from, from + 10)!;
  p.keep(h.id, true);
  s.run(0.2);
  assert.ok(p.previewing(), 'it plays');
  p.trimClip(h, from + 1, from + 6);
  // at once, before the trimmed clip has been drawn
  app.goTo(roundPlayStart(roundOf(s, 12)));
  s.run(0.5);
  assert.equal(p.previewing(), null);
  assert.equal(p.selected(), null, 'the clip is not picked any more: I and O would trim it to another round');
  assert.equal(app.frameSource, null, 'and it does not come back by itself');
  const now = p.byId(h.id)!;
  assert.deepEqual([now.start, now.end], [from + 1, from + 6].map((x) => Math.round(x * 1000) / 1000));
  assert.ok(p.kept(h.id));
  // picked again it plays from its new start
  p.select(h.id);
  s.run(0.1);
  assert.ok(p.previewing());
  near(app.shownTime(), from + 1.1, 0.05);
});
