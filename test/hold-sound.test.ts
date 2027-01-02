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
type Item = Pick<MovieItem, 'id' | 'start' | 'end' | 'speed' | 'effects'> & { holds?: { id: string; time: number; seconds: number }[] } & { transitionIn: StitchTransition; duration?: number };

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
    clips: items.map((it) => ({ id: it.id, highlightId: it.id, slot: 1, demoStart: it.start, demoEnd: it.end, killTimes: [], effects: it.effects, speed: it.holds ? { points: [], keepLength: false, ...it.speed, holds: it.holds } : it.speed, transitionIn: { type: it.transitionIn, duration: it.duration ?? 0 } })),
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


/** The video time a sound stops: when it is stopped, or its file is through. */
function lastHeard(x: Heard, zero: number): number {
  if (x.name in LOOPS) return x.end;
  let pos = x.offset, t = x.at;
  for (; t < x.end && pos < SECONDS[x.name]; t += 0.005) pos += x.src.playbackRate.at(t + zero) * 0.005;
  return Math.min(t, x.end);
}
const hold = (time: number, seconds: number) => ({ id: `h${time}`, time, seconds });
const HELD: Item[] = [
  { ...MOVIE[0], holds: [hold(103.5, 2)] },
  { ...MOVIE[1], holds: [hold(130, 1.5), hold(132.5, 3)] },
  { ...MOVIE[2], holds: [hold(162, 1)] },
  MOVIE[3],
  { ...MOVIE[4], holds: [hold(113.9, 2)] },
];

for (const which of ['HELD', 'MOVIE']) for (const hz of [30, 60, 75, 144]) {
  test(`${which} with holds on a ${hz} Hz screen: every sound of the export, at its moment, and no other`, async () => {
    const st = await studio();
    const src = st.source(which === 'HELD' ? HELD : MOVIE);
    const want = await exported(st, src);
    const { app } = st.s;
    app.setFrameSource(src);
    app.pause();
    st.s.run(0.3, hz);
    const n = live.started.length;
    app.play();
    st.s.run(0.001, hz);
    const zero = clock.now / 1000 - app.frameTime;
    st.s.run(src.duration + 0.5, hz);
    assert.equal(app.state.playing, false);
    const got = played(n, zero), step = 1.1 / Math.min(hz, 60);
    const { pairs, missing, extra } = pair(want, got, step);
    assert.equal(missing.length, 0, `missing: ${say(missing)}`);
    const audible = extra.filter((x) => { for (let t = x.at; t < Math.min(x.end, src.duration); t += 0.02) if (x.src.loud(t + zero) > 0.001) return true; return false; });
    assert.equal(audible.length, 0, `not in the export: ${say(audible)}`);
  });
}

test('silence in a hold after a fifth of a second, in both; the explosion goes on after it where it was', async () => {
  const st = await studio();
  // the explosion is at 104.9 and has 3.2 seconds; the demo stands still at 106.2
  const src = st.source([{ id: 'x', start: 103, end: 112, effects: [], transitionIn: 'cut', holds: [hold(106.2, 3)] }]);
  const want = await exported(st, src);
  const loud = (list: Heard[], t: number, zero = 0) => list.reduce((s, x) => s + x.src.loud(t + zero), 0);
  const { app } = st.s;
  app.setFrameSource(src);
  app.pause(); st.s.run(0.3); const n = live.started.length; app.play(); st.s.run(0.001);
  const zero = clock.now / 1000 - app.frameTime;
  st.s.run(src.duration + 0.2);
  const got = played(n, zero);
  for (const t of [3.41, 3.6, 4.7, 6.19]) { assert.ok(loud(want, t) < 1e-3, `export at ${t}: ${loud(want, t)}`); assert.ok(loud(got, t, zero) < 2e-2, `preview at ${t}: ${loud(got, t, zero)}`); }
  const boom = (list: Heard[]) => list.filter((x) => x.name === 'weapons/c4_explode1.wav').map((x) => [Math.round(x.at * 100) / 100, Math.round(x.offset * 100) / 100]);
  assert.deepEqual(boom(want), [[1.9, 0], [6.2, 1.3]]);
  assert.deepEqual(boom(got), [[1.9, 0], [6.2, 1.3]]);
});

test('after a hold goes on what was heard before it, and nothing from before the clip', async () => {
  const st = await studio();
  // (the explosion at 104.9: more than half a second before the clip, just before it, and in it)
  for (const [start, heard] of [[106, []], [105.3, [[0, 0.4], [3.9, 1.3]]], [104.5, [[0.4, 0], [4.7, 1.3]]]] as const) {
    const src = st.source([{ id: 'x', start, end: 112, effects: [], transitionIn: 'cut', holds: [hold(106.2, 3)] }]);
    const boom = (await exported(st, src)).filter((x) => x.name === 'weapons/c4_explode1.wav').map((x) => [Math.round(x.at * 100) / 100, Math.round(x.offset * 100) / 100]);
    assert.deepEqual(boom, heard, `the clip from ${start}`);
  }
});

test('a seek into a hold is silent, and what comes after it starts on time', async () => {
  const st = await studio();
  const src = st.source([{ id: 'x', start: 103, end: 112, effects: [], transitionIn: 'cut', holds: [hold(106.2, 3)] }]);
  const want = (await exported(st, src)).filter((x) => x.at > 6.21);
  const { app } = st.s;
  app.setFrameSource(src, 4.5);
  st.s.run(0.001);
  const n = live.started.length, zero = clock.now / 1000 - app.frameTime;
  st.s.run(1.4);
  assert.equal(live.started.length, n, 'nothing is started in the hold');
  st.s.run(src.duration - 5.9);
  const { missing } = pair(want, played(n, zero), 0.02);
  assert.equal(missing.length, 0, say(missing));
});
