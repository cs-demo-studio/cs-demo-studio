// The previews sound like the video that will be exported: the real loop of the program, the real
// compositor and the real mixer play a movie with cuts, slow and fast parts and transitions, and
// every sound they start is held against the ones the export of the same movie is mixed from
// (src/audio/videosound.ts, src/audio/runs.ts, src/audio/gameaudio.ts, src/app/app.ts).
//   node test/preview-sound.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SoundEvent, Vec3 } from '../src/contract/types.ts';
import type { MovieItem, RenderJob, SpeedPoint, StitchTransition } from '../src/highlights/types.ts';
import { clock, openStand, StandCanvas, type Stand } from './view-stand.ts';

const g = globalThis as unknown as Record<string, unknown>;
g.document = { createElement: () => new StandCanvas() };

// ---------------------------------------------------------------- Web Audio that writes down its calls

type Change = { kind: 'set' | 'ramp' | 'target'; v: number; t: number; tc: number };

class Param {
  value: number;
  changes: Change[] = [];
  constructor(v: number) { this.value = v; }
  private add(c: Change) { let i = this.changes.length; while (i > 0 && this.changes[i - 1].t > c.t) i--; this.changes.splice(i, 0, c); }
  setValueAtTime(v: number, t: number) { this.add({ kind: 'set', v, t, tc: 0 }); }
  linearRampToValueAtTime(v: number, t: number) { this.add({ kind: 'ramp', v, t, tc: 0 }); }
  setTargetAtTime(v: number, t: number, tc: number) { this.add({ kind: 'target', v, t, tc }); }
  cancelScheduledValues(t: number) { this.changes = this.changes.filter((c) => c.t < t); }
  /** The value at a time, as the browser works it out. */
  at(t: number): number {
    let v = this.value, from = -Infinity, target: Change | null = null;
    for (const c of this.changes) {
      if (c.kind === 'ramp') {
        if (t < c.t) return Number.isFinite(from) && c.t > from ? v + ((c.v - v) * (t - from)) / (c.t - from) : v;
        v = c.v; from = c.t; target = null;
        continue;
      }
      if (c.t > t) break;
      if (target) v = target.v + (v - target.v) * Math.exp(-(c.t - from) / target.tc);
      from = c.t;
      target = c.kind === 'target' ? c : null;
      if (c.kind === 'set') v = c.v;
    }
    return target ? target.v + (v - target.v) * Math.exp(-(t - from) / target.tc) : v;
  }
}

class Node_ {
  gain = new Param(1); playbackRate = new Param(1);
  threshold = new Param(0); knee = new Param(0); ratio = new Param(0); attack = new Param(0); release = new Param(0);
  curve: unknown = null; oversample = '';
  outs: { to: Node_; input: number }[] = [];
  connect(to: Node_, _out = 0, input = 0) { this.outs.push({ to, input }); return to; }
  disconnect() { this.outs = []; }
}

class Source extends Node_ {
  buffer: Buffer_ | null = null; loop = false; loopStart = 0; loopEnd = 0;
  onended: (() => void) | null = null;
  when = 0; offset = 0; end = Infinity;
  /** The way to the output as it was when the sound was started. */
  path: { left: Param[]; right: Param[] } = { left: [], right: [] };
  private all: Source[];
  constructor(all: Source[]) { super(); this.all = all; }
  start(when: number, offset: number) {
    this.when = when; this.offset = offset;
    const [l, r] = this.outs.map((o) => o.to);
    const chain = (n: Node_): Param[] => (n.outs[0] && n.outs[0].to.gain && n.outs[0].to.outs.length ? [n.gain, ...chain(n.outs[0].to)] : [n.gain]);
    this.path = { left: chain(l), right: chain(r) };
    this.all.push(this);
  }
  stop(at: number) { this.end = Math.min(this.end, Math.max(at, 0)); }
  /** Loudness of the left ear at a time (without the volume at the end of the chain). */
  loud(t: number): number { return t < this.when || t >= this.end ? 0 : this.path.left.reduce((p, x) => p * x.at(t), 1); }
}

class Buffer_ {
  length: number; sampleRate: number; name = '';
  constructor(o: { length: number; sampleRate: number }) { this.length = o.length; this.sampleRate = o.sampleRate; }
  get duration() { return this.length / this.sampleRate; }
  copyToChannel() {}
  getChannelData() { return new Float32Array(0); }
}
g.AudioBuffer = Buffer_;

/** The clock of a real sound device moves in steps of so many seconds (0: it runs smoothly), and a
 *  little faster or slower than the one of the PC. */
let deviceStep = 0, deviceRate = 1;

class Context {
  started: Source[] = [];
  destination = new Node_();
  /** The clock's time when it showed zero. */
  since = 0;
  get currentTime() { const t = (clock.now / 1000 - this.since) * deviceRate; return deviceStep ? Math.floor(t / deviceStep) * deviceStep : t; }
  state = 'running';
  async resume() {}
  createGain() { return new Node_(); }
  createChannelMerger() { return Object.assign(new Node_(), { gain: new Param(1) }); }
  createDynamicsCompressor() { return new Node_(); }
  createWaveShaper() { return new Node_(); }
  createBufferSource() { return new Source(this.started); }
}
/** The one the program made last. */
let live: Context;
g.AudioContext = class extends Context { constructor() { super(); live = this; } };
let mixed: Source[] = [];
g.OfflineAudioContext = class extends Context {
  private stops: { t: number; go: () => void }[] = [];
  length: number; sampleRate: number;
  constructor(_ch: number, length: number, rate: number) { super(); this.length = length; this.sampleRate = rate; mixed = this.started; }
  get currentTime() { return 0; }
  suspend(t: number) { return new Promise<void>((go) => { this.stops.push({ t, go }); }); }
  async startRendering() {
    while (this.stops.length) { this.stops.sort((a, b) => a.t - b.t).shift()!.go(); for (let i = 0; i < 5; i++) await null; }
    return new Buffer_({ length: this.length, sampleRate: this.sampleRate });
  }
};

const { GameAudio } = await import('../src/audio/gameaudio.ts');
const { createJobSource } = await import('../src/clips/compositor.ts');
const { soundRuns } = await import('../src/audio/runs.ts');

// ---------------------------------------------------------------- a demo full of sounds

const SECONDS: Record<string, number> = {
  'player/pl_step1.wav': 0.3, 'player/pl_step2.wav': 0.35, 'weapons/ak47-1.wav': 0.9, 'weapons/clipin1.wav': 1.1, 'radio/go.wav': 1.6,
  'weapons/c4_explode1.wav': 3.2, 'ambience/wind.wav': 2, 'ambience/engine.wav': 1.5, 'buttons/lever.wav': 0.6,
};
const LOOPS: Record<string, number> = { 'ambience/wind.wav': 0.25, 'ambience/engine.wav': 0.1 };

function demoSounds(): SoundEvent[] {
  const out: SoundEvent[] = [];
  const add = (time: number, entity: number, channel: number, sample: string, more: Partial<SoundEvent> = {}) => out.push({
    time, entity, channel, sample, volume: 0.8, attenuation: 0.8, pitch: 100, origin: [entity * 60, 40, 0] as Vec3, stop: false, local: false, ...more,
  });
  for (let t = 90; t < 200; t += 0.31) add(t, 2 + (Math.round(t * 3) % 5), 4, Math.round(t * 10) % 2 ? 'player/pl_step1.wav' : 'player/pl_step2.wav', { volume: 0.5 });
  for (let t = 95; t < 200; t += 0.53) add(t, 3 + (Math.round(t) % 4), 1, 'weapons/ak47-1.wav', { pitch: 96 + (Math.round(t) % 9), attenuation: 0.4 });
  for (let t = 92.2; t < 200; t += 7.4) add(t, 1, 3, 'weapons/clipin1.wav');
  for (let t = 97; t < 200; t += 11) add(t, 0, 0, 'radio/go.wav', { attenuation: 0, origin: null });
  for (const t of [104.9, 131.2, 160.3]) add(t, 0, 6, 'weapons/c4_explode1.wav', { attenuation: 0.25, origin: [300, 100, 0] });
  add(80, 40, 6, 'ambience/wind.wav', { ambient: true, volume: 0.4 });
  add(85, 41, 6, 'ambience/engine.wav', { ambient: true, volume: 0.6, origin: [100, 0, 0] });
  add(133, 41, 6, 'ambience/engine.wav', { ambient: true, stop: true });
  for (let t = 100; t < 200; t += 13.3) { add(t, 45, 2, 'buttons/lever.wav'); add(t + 0.2, 45, 2, 'buttons/lever.wav', { stop: true }); }
  // three sounds of one moment on one channel: only the last one is heard
  for (let t = 101.5; t < 200; t += 4.1) for (const s of ['buttons/lever.wav', 'weapons/clipin1.wav', 'buttons/lever.wav']) add(t, 46, 3, s, { attenuation: 0.3 });
  return out.sort((a, b) => a.time - b.time);
}

/** PCM files of the right length; the looping ones with their mark. */
const files = {
  async read(p: string) {
    const name = p.replace(/^sound\//, ''), len = SECONDS[name];
    if (!len) return null;
    const rate = 8000, n = Math.round(len * rate), loop = LOOPS[name];
    const b = Buffer.alloc(44 + n + (loop === undefined ? 0 : 36));
    b.write('RIFF', 0, 'latin1'); b.writeUInt32LE(b.length - 8, 4); b.write('WAVEfmt ', 8, 'latin1'); b.writeUInt32LE(16, 16);
    b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate, 28); b.writeUInt16LE(1, 32); b.writeUInt16LE(8, 34);
    b.write('data', 36, 'latin1'); b.writeUInt32LE(n, 40);
    if (loop !== undefined) { b.write('cue ', 44 + n, 'latin1'); b.writeUInt32LE(28, 48 + n); b.writeUInt32LE(1, 52 + n); b.writeUInt32LE(Math.round(loop * rate), 76 + n); }
    return new Uint8Array(b);
  },
  async readText() { return null; },
};

const point = (id: string, time: number, speed: number, easeIn = 0, easeOut = 0): SpeedPoint => ({ id, time, speed, easeIn, easeOut });
type Item = Pick<MovieItem, 'id' | 'start' | 'end' | 'speed' | 'effects'> & { transitionIn: StitchTransition; duration?: number };

/** Slow motion, a crossfade, a hard cut to a fast part, a clip that was split and plays on, black in between. */
const MOVIE: Item[] = [
  { id: 'a', start: 100, end: 106, effects: [], transitionIn: 'cut', speed: { points: [point('p1', 102, 1, 0, 0.3), point('p2', 103, 0.25, 0.3, 0.3), point('p3', 104, 1, 0.3, 0)], keepLength: false } },
  { id: 'b', start: 130, end: 135, effects: [], transitionIn: 'fade', duration: 0.6 },
  { id: 'c', start: 159, end: 166, effects: [], transitionIn: 'cut', speed: { points: [point('q1', 161, 1), point('q2', 161.5, 3), point('q3', 163, 3), point('q4', 163.4, 1)], keepLength: false } },
  { id: 'd', start: 166, end: 169, effects: [], transitionIn: 'cut' },
  { id: 'e', start: 110, end: 114, effects: [], transitionIn: 'dip_black', duration: 0.8 },
];

function jobOf(items: Item[]): RenderJob {
  return {
    name: 'movie', demoPath: 'x.dem',
    clips: items.map((it) => ({ id: it.id, highlightId: it.id, slot: 1, demoStart: it.start, demoEnd: it.end, killTimes: [], effects: it.effects, speed: it.speed, transitionIn: { type: it.transitionIn, duration: it.duration ?? 0 } })),
    output: { width: 1280, height: 720, fps: 60, crf: 18 },
  };
}

interface Studio { s: Stand; audio: InstanceType<typeof GameAudio>; source: (items: Item[]) => ReturnType<typeof createJobSource> }

/** The program with that demo open (or one with other sounds) and the real mixer. */
async function studio(sounds = demoSounds()): Promise<Studio> {
  const s = await openStand();
  s.tl.sounds.length = 0;
  (s.tl.sounds as SoundEvent[]).push(...sounds);
  s.tl.rounds.length = 0;
  const audio = new GameAudio(files, s.tl);
  await audio.preload();
  for (const [name, b] of (audio as unknown as { buffers: Map<string, Buffer_ | null> }).buffers) if (b) b.name = name;
  s.app.audio = audio;
  return { s, audio, source: (items) => createJobSource(jobOf(items), s.app as never) };
}

interface Heard { name: string; at: number; offset: number; end: number; src: Source }

/** What the export of a source is mixed from, in video seconds. */
async function exported(st: Studio, src: ReturnType<typeof createJobSource>): Promise<Heard[]> {
  await st.audio.renderOffline(src.sound!);
  return mixed.map((x) => ({ name: x.buffer!.name, at: x.when, offset: x.offset, end: x.end, src: x }));
}

/** What the preview started since `from` (an index), in video seconds; `zero`: context time of video time 0. */
const played = (from: number, zero: number): Heard[] => live.started.slice(from).map((x) => ({ name: x.buffer!.name, at: x.when - zero, offset: x.offset, end: x.end - zero, src: x }));

const near = (a: number, b: number, eps: number) => Math.abs(a - b) <= eps;

/** Pairs every sound of the export with one of the preview. (Sounds that were stopped at the moment
 *  they start are none.) */
function pair(want: Heard[], got: Heard[], within: number): { pairs: [Heard, Heard][]; missing: Heard[]; extra: Heard[] } {
  const isOne = (x: Heard) => x.end > x.at;
  const rest = got.filter(isOne), pairs: [Heard, Heard][] = [], missing: Heard[] = [];
  for (const w of want.filter(isOne)) {
    let k = -1;
    rest.forEach((x, i) => { if (x.name === w.name && near(x.at, w.at, within) && near(x.offset, w.offset, within + 0.02) && (k < 0 || Math.abs(x.at - w.at) < Math.abs(rest[k].at - w.at))) k = i; });
    if (k < 0) missing.push(w); else pairs.push([w, rest.splice(k, 1)[0]]);
  }
  return { pairs, missing, extra: rest };
}

const say = (list: Heard[]) => list.slice(0, 6).map((x) => `${x.name} at ${x.at.toFixed(3)} from ${x.offset.toFixed(3)}`).join('; ');

// ---------------------------------------------------------------- the same sounds as the export

for (const hz of [30, 60, 144]) {
  test(`a movie on a ${hz} Hz screen: every sound of the export, at its moment, and no other`, async () => {
    const st = await studio();
    const src = st.source(MOVIE);
    const want = await exported(st, src);
    assert.ok(want.length > 90, `${want.length} sounds`);
    const { app } = st.s;
    app.setFrameSource(src);
    app.pause();
    st.s.run(0.3, hz);
    const n = live.started.length;
    app.play();
    st.s.run(0.001, hz);
    const zero = clock.now / 1000 - app.frameTime;
    st.s.run(src.duration + 0.5, hz);
    assert.equal(app.state.playing, false, 'it has reached its end');
    const got = played(n, zero);
    const step = 1.1 / Math.min(hz, 60);
    const { pairs, missing, extra } = pair(want, got, step);
    assert.equal(missing.length, 0, `missing: ${say(missing)}`);
    // (a sound of the map that nobody comes near is left out of an export; here it plays at no volume)
    const audible = extra.filter((x) => { for (let t = x.at; t < Math.min(x.end, src.duration); t += 0.02) if (x.src.loud(t + zero) > 0.001) return true; return false; });
    assert.equal(audible.length, 0, `not in the export: ${say(audible)}`);
    // they end together: cut by another sound, at the end of a clip, or by themselves
    for (const [w, p] of pairs) {
      const a = Math.min(src.duration, lastHeard(w, 0)), b = Math.min(src.duration, lastHeard(p, zero));
      assert.ok(near(a, b, step + 0.05), `${w.name} at ${w.at.toFixed(2)} ends at ${a.toFixed(3)}, here ${b.toFixed(3)}`);
    }
    // and are as loud, through the transitions, the slow and the fast parts
    let sum = 0, count = 0, worst = 0, what = '';
    for (const [w, p] of pairs) {
      const end = Math.min(src.duration, lastHeard(w, 0), lastHeard(p, zero)) - 0.06;
      for (let t = Math.max(w.at, p.at) + 0.03; t < end; t += 0.037) {
        // (the level steps where the video gets too fast to follow; here it does so with the next picture)
        const x = w.src.loud(t), y = p.src.loud(t + zero);
        const off = Math.min(...[-1.5, -1, -0.5, 0].map((k) => Math.abs(w.src.loud(t + k * step) - y)));
        sum += off; count++;
        if (off > worst) { worst = off; what = `${w.name} at ${t.toFixed(2)}: ${x.toFixed(2)} and ${y.toFixed(2)}`; }
      }
    }
    assert.ok(count > 1000 && sum / count < 0.01 && worst < 0.3, `the levels are ${(sum / count).toFixed(3)} apart on average, at most ${what}`);
    // the speed of the sounds follows the speed of the video
    for (const [w, p] of pairs) {
      assert.ok(near(w.src.playbackRate.at(w.at), p.src.playbackRate.at(p.at + zero), 0.3), `${w.name} at ${w.at.toFixed(2)} starts at ${w.src.playbackRate.at(w.at).toFixed(2)} and ${p.src.playbackRate.at(p.at + zero).toFixed(2)}`);
      const t = Math.max(w.at, p.at) + 0.12;
      if (t < Math.min(w.end, p.end)) assert.ok(near(w.src.playbackRate.at(t), p.src.playbackRate.at(t + zero), 0.35), `${w.name} at ${t.toFixed(2)}: ${w.src.playbackRate.at(t).toFixed(2)} and ${p.src.playbackRate.at(t + zero).toFixed(2)}`);
    }
  });
}

test('shots come as evenly as in the video, although the clocks of the screen and the sound go in steps', async () => {
  const st = await studio();
  const src = st.source([{ id: 'x', start: 100, end: 125, effects: [], transitionIn: 'cut' }]);
  const want = await exported(st, src);
  const { app } = st.s;
  try {
    // a usual device, and one with a long buffer (wireless), which takes a moment to be evened out
    for (const [hz, samples, from, apart] of [[60, 512, 0.5, 0.005], [75, 512, 0.5, 0.005], [144, 512, 0.5, 0.005], [60, 1920, 2.5, 0.008]]) {
      deviceStep = samples / 48000;
      app.setFrameSource(src);
      app.pause();
      st.s.run(0.3, hz);
      const n = live.started.length;
      app.play();
      st.s.run(0.001, hz);
      const zero = clock.now / 1000 - app.frameTime;
      st.s.run(src.duration, hz);
      const { pairs, missing } = pair(want.filter((w) => w.at > from), played(n, zero), 0.05);
      assert.equal(missing.length, 0, `missing: ${say(missing)}`);
      const late = pairs.map(([w, p]) => p.at - w.at);
      assert.ok(Math.max(...late) - Math.min(...late) < apart, `${hz} Hz, ${samples} samples: they come ${(Math.min(...late) * 1000).toFixed(1)} to ${(Math.max(...late) * 1000).toFixed(1)} ms late`);
    }
  } finally { deviceStep = 0; }
});

test('a sound device whose clock runs a little off does not drift away from the picture', async () => {
  const st = await studio();
  const src = st.source([{ id: 'x', start: 100, end: 160, effects: [], transitionIn: 'cut' }]);
  const want = await exported(st, src);
  const { app } = st.s;
  for (const rate of [1.001, 0.999]) {
    deviceRate = rate;
    try {
      app.setFrameSource(src);
      app.pause();
      st.s.run(0.3);
      const n = live.started.length;
      app.play();
      st.s.run(0.001);
      const zero = clock.now / 1000 - app.frameTime;
      st.s.run(src.duration);
      const got = live.started.slice(n).map((x) => ({ name: x.buffer!.name, at: x.when / rate - zero, offset: x.offset, end: x.end / rate - zero, src: x }));
      const { pairs, missing } = pair(want.filter((w) => w.at > 0.5), got, 0.04);
      assert.equal(missing.length, 0, `missing: ${say(missing)}`);
      const late = pairs.map(([w, p]) => Math.abs(p.at - w.at));
      assert.ok(Math.max(...late) < 0.005, `${(Math.max(...late) * 1000).toFixed(1)} ms off in a minute`);
    } finally { deviceRate = 1; }
  }
});

test('turning round is heard: the left and the right ear follow the camera as in the video', async () => {
  const st = await studio();
  st.s.tl.recorderViewAt = (t: number) => ({ origin: [0, 0, 0], angles: [0, (t * 90) % 360, 0] }) as never;
  const src = st.source([{ id: 'x', start: 100, end: 112, effects: [], transitionIn: 'cut' }]);
  const want = (await exported(st, src)).find((x) => x.name === 'ambience/engine.wav')!;
  const { app } = st.s;
  app.setFrameSource(src);
  st.s.run(11);
  const zero = clock.now / 1000 - app.frameTime;
  const got = live.started.find((x) => x.buffer!.name === 'ambience/engine.wav')!;
  const ears = (x: Source, t: number) => (['left', 'right'] as const).map((e) => x.path[e].reduce((p, g) => p * g.at(t), 1));
  const all: number[][] = [];
  for (let t = 0.5; t < 10.9; t += 0.05) {
    const a = ears(want.src, t), b = ears(got, t + zero);
    all.push(a);
    for (const e of [0, 1]) assert.ok(near(a[e], b[e], 0.08), `${e ? 'right' : 'left'} at ${t.toFixed(2)}: ${a[e].toFixed(2)} and ${b[e].toFixed(2)}`);
  }
  for (const e of [0, 1]) assert.ok(Math.max(...all.map((x) => x[e])) - Math.min(...all.map((x) => x[e])) > 0.3, 'it goes round');
});

test('a shot that the next one will cut off follows the camera until then', async () => {
  // quick fire: every shot takes the channel of the one before. The recorder dies in the middle of it and
  // watches a team mate next to the one who shoots.
  const shot = (time: number): SoundEvent => ({ time, entity: 40, channel: 1, sample: 'weapons/ak47-1.wav', volume: 1, attenuation: 0.8, pitch: 100, origin: [0, 0, 0], stop: false, local: false });
  const st = await studio([0, 1, 2, 3, 4, 5, 6, 7].map((i) => shot(110 + i * 0.12)));
  const dies = 110.38;
  st.s.tl.recorderViewAt = (t: number) => ({ origin: [t < dies ? 1100 : 60, 0, 0], angles: [0, 0, 0] }) as never;
  const src = st.source([{ id: 'x', start: 108, end: 114, effects: [], transitionIn: 'cut' }]);
  const want = await exported(st, src);
  const { app } = st.s;
  app.setFrameSource(src);
  st.s.run(0.001);
  const n = live.started.length, zero = clock.now / 1000 - app.frameTime;
  st.s.run(5);
  const { pairs, missing } = pair(want, played(n, zero), 0.02);
  assert.deepEqual([pairs.length, missing.length], [8, 0]);
  // the one that rings when the view changes was started 20 ms before, and the next one is known by then
  const [there, here] = pairs.find(([w]) => near(w.at, 2.36, 0.01))!;
  const [before, after] = [2.361, 2.47].map((t) => there.src.loud(t)), now = here.src.loud(zero + 2.47);
  assert.ok(after > 5 * before, `in the video it goes from ${before.toFixed(3)} to ${after.toFixed(3)}`);
  assert.ok(near(now, after, 0.15 * after), `${after.toFixed(3)} in the video, here ${now.toFixed(3)}`);
  // cut, it fades out within 5 ms and is not turned up again by the step that comes in between
  for (const [, { src: x }] of pairs.slice(0, 7)) assert.ok(x.loud(x.end - 0.0002) < 0.05 * x.loud(x.end - 0.0055), `${x.loud(x.end - 0.0055).toFixed(3)} and ${x.loud(x.end - 0.0002).toFixed(3)}`);
});

test('a sound joined in the middle comes up softly, one that starts has its full attack', async () => {
  const st = await studio();
  const { app } = st.s;
  app.setFrameSource(st.source(MOVIE), 2);
  st.s.run(1);
  const share = (x: Source, ms: number) => x.path.left[0].at(x.when + ms / 1000) / x.path.left[0].at(x.when + 0.02);
  const heard = live.started.filter((x) => x.path.left[0].at(x.when + 0.02) > 0.001);
  const joined = heard.filter((x) => x.offset > 0), begun = heard.filter((x) => x.offset === 0);
  assert.ok(joined.length > 1 && begun.length > 1);
  for (const x of joined) { assert.equal(share(x, 0), 0); assert.ok(share(x, 4) > 0.3 && share(x, 4) < 0.7, `${share(x, 4)}`); }
  for (const x of begun) assert.ok(share(x, 0) > 0.9, `${share(x, 0)}`);
});

test('a transition shorter than the sounds are started ahead still turns the old clip down', async () => {
  const st = await studio();
  const src = st.source([{ id: 'x', start: 100, end: 104, effects: [], transitionIn: 'cut' }, { id: 'y', start: 130, end: 134, effects: [], transitionIn: 'fade', duration: 0.12 }]);
  const [first, second] = soundRuns(src.sound!);
  assert.ok(first.end - second.start > 0.05 && first.end - second.start < 0.14, `${first.end - second.start} s`);
  const { app } = st.s;
  app.setFrameSource(src, 2.5);
  st.s.run(second.start - 2.5 + 0.08);
  const now = clock.now / 1000;
  const deck = (x: Source) => x.path.left[1].at(now);
  const levels = new Set(live.started.filter((x) => x.when <= now && x.end > now).map((x) => Math.round(deck(x) * 100) / 100));
  assert.deepEqual([...levels], [0.71], 'both clips at the level of a transition');
});

test('a clip that was split plays on without a break in its sound', async () => {
  const st = await studio();
  const plan = st.source(MOVIE).sound!;
  // a | b | c and d together | e
  assert.deepEqual(soundRuns(plan).map((r) => [Math.round(r.demoStart), Math.round(r.demoEnd)]), [[100, 106], [130, 135], [159, 169], [110, 114]]);
});

test('a clip starts with what rings at that moment, in the export and in the preview', async () => {
  const st = await studio();
  st.s.app.setFrameSource(st.source(MOVIE));
  st.s.run(0.1);
  st.s.app.setFrameSource(null);
  // the explosion was at 104.9
  for (const [start, rings] of [[105.2, true], [105.6, false]] as const) {
    const src = st.source([{ id: 'x', start, end: start + 3, effects: [], transitionIn: 'cut' }]);
    // how far into it the video starts
    const boom = (list: Heard[]) => list.filter((x) => x.name === 'weapons/c4_explode1.wav').map((x) => Math.round((x.offset - x.at) * 100) / 100);
    assert.deepEqual(boom(await exported(st, src)), rings ? [0.3] : [], 'the export');
    const n = live.started.length;
    st.s.app.setFrameSource(src);
    st.s.run(0.2);
    const zero = clock.now / 1000 - st.s.app.frameTime;
    const here = boom(played(n, zero));
    assert.equal(here.length, rings ? 1 : 0, 'the preview');
    if (rings) assert.ok(near(here[0], 0.3, 0.03), `${here[0]}`);
    st.s.app.setFrameSource(null);
    st.s.run(1);
  }
});

test('what rings where a clip starts comes up softly there, in the export and in the preview', async () => {
  const st = await studio();
  // an explosion rings where the second clip starts, and a shot is fired a moment after it does
  const src = st.source([{ id: 'x', start: 100, end: 102, effects: [], transitionIn: 'cut' }, { id: 'y', start: 105.2, end: 108, effects: [], transitionIn: 'cut' }]);
  const want = (await exported(st, src)).filter((x) => near(x.at, 2, 0.5));
  st.s.app.setFrameSource(src);
  st.s.run(3);
  const zero = clock.now / 1000 - st.s.app.frameTime, got = played(0, zero).filter((x) => near(x.at, 2, 0.5));
  for (const [what, list, z] of [['the export', want, 0], ['the preview', got, zero]] as const) {
    const level = (x: Heard, ms: number) => x.src.path.left[0].at(z + x.at + ms / 1000), heard = list.filter((x) => level(x, 15) > 0.001);
    const joined = heard.filter((x) => x.offset > 0), begun = heard.filter((x) => x.offset === 0);
    assert.ok(joined.some((x) => x.name === 'weapons/c4_explode1.wav') && begun.length > 0, what);
    for (const x of joined) {
      assert.equal(level(x, 0), 0, `${what}: ${x.name}`);
      assert.ok(near(level(x, 4) / level(x, 9), 0.5, 0.05), `${what}: ${x.name} ${level(x, 4)} of ${level(x, 9)}`);
    }
    for (const x of begun) assert.ok(level(x, 0) > 0.9 * level(x, 9), `${what}: ${x.name} has its attack`);
  }
});

test('a ringing sound that loses its channel while it still comes up does not end with a tick', async () => {
  const shot = (time: number): SoundEvent => ({ time, entity: 40, channel: 1, sample: 'weapons/ak47-1.wav', volume: 1, attenuation: 0.8, pitch: 100, origin: [0, 0, 0], stop: false, local: false });
  const st = await studio([shot(110), shot(110.304)]);
  st.s.tl.recorderViewAt = () => ({ origin: [60, 0, 0], angles: [0, 0, 0] }) as never;
  // (at a cut: there the sounds are set up a moment ahead, each at its own time)
  const src = st.source([{ id: 'x', start: 100, end: 102, effects: [], transitionIn: 'cut' }, { id: 'y', start: 110.3, end: 113, effects: [], transitionIn: 'cut' }]);
  const want = await exported(st, src);
  st.s.app.setFrameSource(src);
  st.s.run(3);
  for (const [what, list] of [['the export', want], ['the preview', played(0, 0)]] as const) {
    const [rings, next] = list;
    assert.ok(rings.offset > 0.29 && next.offset === 0 && list.length === 2, what);
    const last = rings.src.loud(rings.src.end - 0.0003), full = next.src.loud(next.src.when + 0.01);
    assert.ok(full > 0.2 && last < 0.1 * full, `${what}: ${last} at its end, and the next one ${full}`);
  }
});

test('playing from the middle: what the export has ringing there is joined where it is by then', async () => {
  const st = await studio();
  const src = st.source(MOVIE);
  const want = await exported(st, src);
  const { app } = st.s;
  for (const from of [0.4, 3.3, 9.9, 12.2, 15.1, 18.5, 21.4]) {
    app.setFrameSource(src, from);
    app.pause();
    st.s.run(1);
    const n = live.started.length;
    app.play();
    st.s.run(0.001);
    const zero = clock.now / 1000 - app.frameTime;
    st.s.run(0.05);
    const got = played(n, zero).filter((x) => x.at <= from + 0.02 && x.src.loud(clock.now / 1000) > 0.001);
    const ringing = want.filter((w) => w.at < from && w.end > from && w.src.loud(from) > 0.001 && (w.name in LOOPS || positionAt(w, from) < SECONDS[w.name] - 0.02));
    assert.deepEqual(got.map((x) => x.name).sort(), ringing.map((x) => x.name).sort(), `at ${from}`);
    for (const w of ringing) {
      if (w.name in LOOPS) continue;
      const pos = positionAt(w, from);
      assert.ok(got.some((x) => x.name === w.name && near(x.offset, pos, 0.05)), `${w.name} at ${from}: ${pos.toFixed(3)} s into it, here ${got.filter((x) => x.name === w.name).map((x) => x.offset.toFixed(3))}`);
    }
    app.pause();
  }
});

/** The video time a sound stops: when it is stopped, or its file is through. */
function lastHeard(x: Heard, zero: number): number {
  if (x.name in LOOPS) return x.end;
  let pos = x.offset, t = x.at;
  for (; t < x.end && pos < SECONDS[x.name]; t += 0.005) pos += x.src.playbackRate.at(t + zero) * 0.005;
  return Math.min(t, x.end);
}

/** Seconds into its file a sound of the export is at video time t. */
function positionAt(w: Heard, t: number): number {
  let pos = w.offset;
  for (let u = w.at; u < t; u += 0.002) pos += w.src.playbackRate.at(u) * Math.min(0.002, t - u);
  return pos;
}

// ---------------------------------------------------------------- silence when it has to be

/** Sounds that can still be heard at the present moment. */
const sounding = () => { const t = clock.now / 1000; return live.started.filter((x) => x.when <= t && x.end > t + 0.06 && x.loud(t) > 0.002 && (x.loop || t - x.when < 3)); };

/** Steps of the next `seconds` in which something can be heard. */
const heard = (st: Studio, seconds: number) => { let k = 0; for (let i = 0; i < seconds * 60; i++) { st.s.run(1 / 60); if (sounding().length) k++; } return k; };

test('pausing silences it at once, leaving the clip too, and so does its end', async () => {
  const st = await studio();
  const { app } = st.s;
  app.setFrameSource(st.source(MOVIE), 1);
  assert.ok(heard(st, 2) > 60, 'it plays');
  const calls = live.started.length;
  app.pause();
  const now = clock.now / 1000;
  assert.ok(live.started.every((x) => x.end <= now + 0.051), 'every sound is stopped');
  st.s.run(2);
  assert.equal(live.started.length, calls, 'and none is started');
  app.play();
  assert.ok(heard(st, 1) > 20);
  app.setFrameSource(null);
  assert.ok(live.started.every((x) => x.end <= clock.now / 1000 + 0.051));
  // (the demo itself is paused now)
  const short = st.source([{ ...MOVIE[1], transitionIn: 'cut' }]);
  app.setFrameSource(short, 4);
  st.s.run(1.02);
  assert.equal(app.state.playing, false);
  assert.ok(live.started.every((x) => x.end <= clock.now / 1000 + 0.051), 'the end of the video');
});

test('backwards is silent; twice as fast sounds twice as fast, four times is silent', async () => {
  const st = await studio();
  const { app } = st.s;
  app.setFrameSource(st.source([{ id: 'x', start: 100, end: 160, effects: [], transitionIn: 'cut' }]), 30);
  app.pause();
  st.s.run(0.5);
  let n = live.started.length;
  app.shuttle(-1);
  st.s.run(2);
  assert.equal(live.started.length, n, 'backwards');
  app.shuttle(1);
  st.s.run(1);
  assert.ok(live.started.length > n, 'forwards again');
  app.shuttle(1);
  assert.equal(heard(st, 1), 60, 'at every step');
  assert.equal(app.frameRate, 2);
  const steps = live.started.slice(-3);
  for (const x of steps) assert.ok(x.playbackRate.at(x.when + 0.05) > 1.85, 'at double speed');
  app.shuttle(1);
  st.s.run(0.1);
  assert.equal(app.frameRate, 4);
  assert.equal(heard(st, 1), 0, 'too fast to follow');
});

test('at exactly twice the speed the sound never drops out: with L, in a clip set to 2x, and in its export', async () => {
  const st = await studio();
  const { app } = st.s;
  const at = (speed: number): Item => ({ id: 'x', start: 100, end: 140, effects: [], transitionIn: 'cut', speed: { points: [point('p', 100, speed)], keepLength: false } });
  // (the speed is worked out from two moments of the demo, which gives 1.9999999999999 or 2.0000000000004)
  const ways: [string, Item, number][] = [['L twice', at(1), 2], ['a clip at 2x', at(2), 1], ['a clip at half speed, L three times', at(0.5), 3]];
  for (const [what, item, presses] of ways) {
    app.setFrameSource(st.source([item]), 0.5);
    app.pause();
    st.s.run(0.3);
    const n = live.started.length;
    for (let i = 0; i < presses; i++) app.shuttle(1);
    for (let i = 0; i < 480; i++) {
      st.s.run(1 / 60);
      const now = clock.now / 1000;
      for (const x of live.started.slice(n)) if (x.when <= now && x.end > now) assert.equal(x.path.left[1].at(now), 1, `${what}: the level of the clip after ${(i / 60).toFixed(2)} s`);
    }
    assert.ok(live.started.length - n > 30, what);
  }
  for (const w of await exported(st, st.source([at(2)]))) {
    const levels = w.src.path.left[0].changes.filter((c) => c.kind === 'ramp').map((c) => c.v);
    assert.ok(levels.every((v) => v > 0), `the export: ${w.name} at ${w.at.toFixed(2)} drops out ${levels.filter((v) => v === 0).length} times`);
  }
  // a little faster is too fast to follow, and silent as before
  app.setFrameSource(st.source([at(2.01)]), 0.5);
  st.s.run(0.2);
  assert.equal(heard(st, 2), 0);
});

test('dragging the playhead is silent, however long, and it sounds again once the hand is still', async () => {
  const st = await studio();
  const { app } = st.s;
  app.setFrameSource(st.source([{ id: 'x', start: 100, end: 160, effects: [], transitionIn: 'cut' }]), 5);
  st.s.run(1);
  const n = live.started.length;
  let blips = 0;
  for (let i = 0; i < 180; i++) { app.seek(10 + (i % 60) * 0.5); st.s.run(1 / 60); if (sounding().length) blips++; }
  assert.equal(blips, 0, 'steps with sound');
  assert.equal(live.started.length, n, 'sounds started');
  assert.ok(heard(st, 0.5) > 5);
  // a slow hand that moves on a few times a second: a bit or two at first, then nothing
  st.s.run(1);
  for (const wait of [0.15, 0.3]) {
    let parts = 0, was = false;
    for (let i = 0; i < 20; i++) {
      app.seek(5 + i);
      for (let k = 0; k < wait * 60; k++) { st.s.run(1 / 60); const is = sounding().length > 0; if (is && !was) parts++; was = is; }
    }
    assert.ok(parts <= 3, `${parts} bits of sound with a move every ${wait} s`);
    assert.ok(heard(st, 1.5) > 20, 'and it comes back when the hand is still');
  }
});

test('one click into the seek bar: the sound is there again at once, joined where the video is', async () => {
  const st = await studio();
  const { app } = st.s;
  app.setFrameSource(st.source([{ id: 'x', start: 100, end: 160, effects: [], transitionIn: 'cut' }]), 5);
  st.s.run(2);
  for (const to of [30, 12, 41]) {
    app.seek(to);
    st.s.run(0.05);
    assert.equal(sounding().length, 0);
    const n = live.started.length;
    st.s.run(0.12);
    assert.ok(live.started.length > n, `at ${to}`);
    assert.ok(heard(st, 1) > 20, `at ${to}`);
  }
});

test('what rings when a clip starts is there as in the export: where it is by then, at full level', async () => {
  const st = await studio();
  const { app } = st.s;
  // the explosion was 20 ms before the clip
  const src = st.source([{ id: 'x', start: 104.92, end: 110, effects: [], transitionIn: 'cut' }]);
  const want = (await exported(st, src)).find((x) => x.name === 'weapons/c4_explode1.wav')!;
  app.setFrameSource(src);
  st.s.run(0.1);
  const got = live.started.find((x) => x.buffer!.name === 'weapons/c4_explode1.wav')!;
  assert.ok(near(want.offset, 0.02, 0.001) && near(got.offset, want.offset, 0.001), `${want.offset} and ${got.offset}`);
  assert.ok(near(got.loud(got.when), want.src.loud(0), 0.05), `${want.src.loud(0)} and ${got.loud(got.when)}`);
});

test('a clip that starts is heard from its first moment, also right after a short look at another one', async () => {
  const st = await studio();
  const { app } = st.s;
  // the explosion is the first thing in it
  const boom = st.source([{ id: 'x', start: 104.89, end: 110, effects: [], transitionIn: 'cut' }]);
  app.setFrameSource(st.source(MOVIE), 2);
  st.s.run(0.1);
  app.setFrameSource(null);
  st.s.run(0.5);
  const n = live.started.length;
  app.setFrameSource(boom);
  st.s.run(0.1);
  const x = live.started.slice(n).find((s) => s.buffer!.name === 'weapons/c4_explode1.wav');
  assert.ok(x, 'it is there');
  assert.equal(x.offset, 0, 'with its attack');
  assert.ok(x.when - (clock.now / 1000 - 0.1) < 0.03, 'and at once');
});

test('dragging an edit while the movie plays does not stutter either', async () => {
  const st = await studio();
  const { app } = st.s;
  app.setFrameSource(st.source(MOVIE), 5);
  st.s.run(1);
  const n = live.started.length;
  // every step of the drag makes a new movie at the same place, as Project.syncPreview does
  for (let i = 0; i < 120; i++) { const at = app.frameTime; app.setFrameSource(st.source(MOVIE.map((it) => ({ ...it, end: it.end - i * 0.001 }))), at); st.s.run(1 / 60); }
  assert.ok(live.started.length - n < 25, `${live.started.length - n} sounds started`);
  assert.ok(heard(st, 1) > 20);
});

test('nothing is heard while the preview is paused and scrubbed', async () => {
  const st = await studio();
  const { app } = st.s;
  app.setFrameSource(st.source(MOVIE), 5);
  app.pause();
  st.s.run(0.2);
  const n = live?.started.length ?? 0;
  for (let i = 0; i < 100; i++) { app.seek(i * 0.1); st.s.run(1 / 60); }
  assert.equal(live.started.length, n);
});

test('a sound device that starts late: the sound joins where the video is by then', async () => {
  const st = await studio();
  const { app } = st.s;
  app.setFrameSource(st.source(MOVIE), 1);
  app.pause();
  st.s.run(0.2);
  const n = live.started.length;
  live.state = 'suspended';
  app.play();
  st.s.run(0.4);
  assert.equal(live.started.length, n);
  live.state = 'running';
  st.s.run(0.05);
  const now = clock.now / 1000;
  assert.ok(live.started.length > n);
  assert.ok(live.started.slice(n).every((x) => x.when >= now - 0.06));
  assert.ok(live.started.slice(n).some((x) => x.offset > 0.05), 'sounds in progress are joined in progress');
});

test('another sound device, whose clock starts at zero: the sound goes on there', async () => {
  const st = await studio();
  const { app } = st.s;
  app.setFrameSource(st.source([{ id: 'x', start: 100, end: 160, effects: [], transitionIn: 'cut' }]), 1);
  st.s.run(3);
  const old = live;
  const next = new Context();
  next.since = clock.now / 1000;
  (app as unknown as { audioCtx: unknown }).audioCtx = live = next;
  st.s.run(1);
  assert.ok(old.started.every((x) => x.end < Infinity), 'the old one is silent');
  assert.ok(next.started.length > 3, `${next.started.length} sounds on the new one`);
});

test('the volume slider works in a preview', async () => {
  const st = await studio();
  const { app } = st.s;
  app.setFrameSource(st.source(MOVIE), 1);
  st.s.run(0.5);
  const master = (st.audio as unknown as { graphs: WeakMap<object, { master: Node_ }> }).graphs.get(live)!.master;
  app.set({ volume: 0.25 });
  assert.ok(near(master.gain.at(clock.now / 1000 + 1), 0.7 * 0.25, 1e-6));
  app.set({ volume: 0 });
  assert.ok(near(master.gain.at(clock.now / 1000 + 1), 0, 1e-6));
});

test('minimised: the preview goes on sounding', async () => {
  const st = await studio();
  const { app } = st.s;
  app.setFrameSource(st.source([{ id: 'x', start: 100, end: 160, effects: [], transitionIn: 'cut' }]), 0);
  st.s.run(1);
  const n = live.started.length;
  const zero = clock.now / 1000 - app.frameTime;
  st.s.run(10, 1);
  const got = played(n, zero);
  assert.ok(got.length > 40, `${got.length} sounds`);
  const steps = got.filter((x) => x.name.startsWith('weapons/ak47')).map((x) => x.at);
  for (let i = 1; i < steps.length; i++) assert.ok(steps[i] - steps[i - 1] < 1.2, 'no hole');
});

test('a demo without sound, or a mixer that cannot do it, leaves the preview silent and whole', async () => {
  const st = await studio();
  const { app } = st.s;
  const src = st.source(MOVIE);
  app.audio = null;
  app.setFrameSource(src);
  st.s.run(1);
  assert.ok(app.frameTime > 0.9);
  app.audio = { async preload() {}, update() {}, stopAll() {}, setVolume() {}, renderOffline: async () => { throw new Error('no'); } };
  st.s.run(1);
  assert.ok(app.frameTime > 1.9);
  assert.equal(app.problems.audio, null);
});
