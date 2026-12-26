// The sound of a preview: a clip, the movie of the Edit screen or what the Export screen will make,
// played live from the same plan its export is mixed from (AudioRenderPlan, ./runs.ts).
//
// Every run of the plan that is on the screen plays on a deck of its own, so a transition has the
// sound of both clips at the levels the export gives them. Sounds are started a little ahead at the
// exact moment the plan puts them, also across a cut and through slow motion, and then follow the
// speed and the listener with every call. Where playing starts in the middle of something, what the
// export has ringing at that moment is joined where it is by then.
//
// Seeking, an edit of the movie and pausing stop every sound at once. After a seek nothing is started
// until the playhead has been left alone for a moment, and the moment gets longer while the sound is
// interrupted again and again, so dragging the playhead or a handle is silent and does not stutter.
import type { AudioRenderPlan, Listener } from '../contract/modules.ts';
import { CHAN_AUTO, CHAN_STATIC, loopPhase, silences, type PlannedSound } from './catalog.ts';
import { CUT_FADE, MAX_LOOP, PRE_ROLL, SoundRun, soundRuns, START_FRAME, tooFast, TOP_SPEED } from './runs.ts';

/** Sounds are started this far ahead (seconds of real time). */
const LOOKAHEAD = 0.15;
/** How quickly gains and speeds follow (time constant, seconds). */
const FOLLOW = 0.03;
/** The playhead is somewhere else than playing on would have brought it: more than this (seconds). */
const JUMP = 0.12;
/**
 * The clock of the sound and the one of the pictures both move in steps of some milliseconds. Sounds
 * placed by one look at them would come unevenly, which is heard in a burst of shots, so what lies
 * between the two is evened out: a share of every new look, and all of it when they are STEPS apart.
 */
const EVEN = 0.05;
const STEPS = 0.05;
/** When playing starts in the middle of a clip, the sounds in progress come up over this time, so they
 *  do not tick. */
const SOFT_START = 0.008;
/** What began no longer ago than this when playing starts, a sound or the whole clip, starts from its
 *  beginning, a little late: the first picture of a clip comes a moment after its start, and a shot
 *  needs its first moment. */
const JUST_BEGUN = 0.03;
/** Seconds the playhead rests after a seek before the sound comes back. A sound that is stopped
 *  within TOO_SOON of its start doubles them, up to LONGEST_REST. */
const REST = 0.1;
const LONGEST_REST = 0.5;
const TOO_SOON = 0.25;
/** A sound that another one takes the channel from fades out over this time. */
const TAKEN_FADE = 0.005;
/** Steps in which the part of a sound that has played already is added up (video seconds). */
const COUNT_STEP = 1 / 50;

/** What the mixer lends: the demo's sounds, their files, and the engine's rule for how loud each is. */
export interface SoundBank {
  readonly events: readonly PlannedSound[];
  /** The time of every event, in order. */
  readonly times: Float64Array;
  /** The map's looping sounds and the demo time each one is stopped. */
  readonly loops: readonly { ev: PlannedSound; until: number }[];
  buffer(sample: string): AudioBuffer | null;
  /** Seconds into the file a looping sample goes back to; undefined for one that plays once. */
  loopStart(sample: string): number | undefined;
  /** Left and right gain for a listener at a demo time. */
  gains(ev: PlannedSound, listener: Listener, demoTime: number): [number, number];
  /** The engine would not even start it: too quiet at its first moment. */
  unheard(ev: PlannedSound, left: number, right: number): boolean;
}

interface Voice {
  ev: PlannedSound;
  src: AudioBufferSourceNode;
  left: GainNode;
  right: GainNode;
  /** Context time it starts; until then it keeps the speed and levels of that moment. */
  from: number;
  /** Context time another sound takes its channel, known a little ahead (Infinity: none does). Until
   *  then it follows the camera and the speed like any other. */
  cutAt: number;
  ended: boolean;
}

interface Deck {
  run: SoundRun;
  left: GainNode;
  right: GainNode;
  level: number;
  /** Next event to look at. */
  cursor: number;
  voices: Voice[];
  /** Context time its run ends, once that is near and the fade is set. */
  ends: number | null;
}

/** First index with a[i] >= t. */
function lowerBound(a: Float64Array, t: number): number {
  let lo = 0, hi = a.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (a[m] < t) lo = m + 1; else hi = m; }
  return lo;
}

export class VideoSound {
  private bank: SoundBank;
  /** The sound device's context: every time below is on its clock. */
  private ctx: AudioContext | null = null;
  private plan: AudioRenderPlan | null = null;
  private runs: SoundRun[] = [];
  private decks: Deck[] = [];
  private playing = false;
  /** The last call: video time, context time and speed. */
  private last: { t: number; now: number; rate: number } | null = null;
  /** Context time of video time 0 at the present speed, evened out. */
  private zero = 0;
  private startedAt = -Infinity;
  private stoppedAt = -Infinity;
  /** Seconds it has to be left alone after it was stopped, before it starts again (0: none). */
  private rest = 0;

  constructor(bank: SoundBank) { this.bank = bank; }

  /**
   * Call it with every step of the preview: `t` is the video time on the screen, `rate` how fast the
   * video runs (1 = as it will be; 0 and less are silent). `out` takes left and right on its inputs
   * 0 and 1.
   */
  update(ctx: AudioContext, out: AudioNode, plan: AudioRenderPlan, t: number, rate: number): void {
    if (ctx !== this.ctx) {
      if (this.ctx) this.stop(this.ctx);
      this.ctx = ctx;
      this.startedAt = this.stoppedAt = -Infinity;
      this.rest = 0;
    }
    const now = ctx.currentTime;
    if (!(rate > 0) || !Number.isFinite(t)) { this.stop(ctx); return; }
    // the sound device is still starting: join when it runs, where the video is by then
    if (ctx.state !== 'running') return;
    if (plan !== this.plan) {
      this.stop(ctx);
      this.plan = plan;
      this.runs = soundRuns(plan);
    }
    const last = this.last;
    if (last && Math.abs(t - (last.t + (now - last.now) * last.rate)) > JUMP * Math.max(1, rate)) {
      this.stop(ctx);
      this.rest ||= REST;
    }
    this.last = { t, now, rate };
    const off = now - t / rate - this.zero;
    this.zero += this.playing && last?.rate === rate && Math.abs(off) < STEPS ? off * EVEN : off;
    if (!this.playing) {
      if (now - this.stoppedAt < this.rest) return;
      this.playing = true;
      this.startedAt = now;
    }

    const ahead = t + LOOKAHEAD * rate;
    for (const run of this.runs) {
      if (run.end > t && run.start < ahead && !this.decks.some((d) => d.run === run)) this.open(ctx, out, run, t, rate, now);
    }
    for (const d of this.decks) {
      this.startSounds(ctx, d, ahead, rate, now);
      if (d.ends === null && d.run.end <= ahead) this.close(d, this.when(d.run.end, rate, now));
      if (d.run.end > t) this.follow(d, t, rate, now);
    }
    // a clip that is over goes once its fade is through
    this.decks = this.decks.filter((d) => {
      d.voices = d.voices.filter((v) => !v.ended);
      if (d.ends === null || now < d.ends + CUT_FADE) return true;
      this.letGo(d);
      return false;
    });
  }

  /** Silence, at once. */
  stop(ctx: BaseAudioContext): void {
    const now = ctx.currentTime;
    if (this.playing) this.rest = now - this.startedAt < TOO_SOON ? Math.min(LONGEST_REST, this.rest * 2 || REST) : 0;
    else if (now - this.stoppedAt >= this.rest) this.rest = 0;
    this.stoppedAt = now;
    this.playing = false;
    this.last = null;
    for (const d of this.decks) {
      for (const g of [d.left, d.right]) { g.gain.cancelScheduledValues(now); g.gain.setTargetAtTime(0, now, 0.01); }
      for (const v of d.voices) this.stopVoice(v, now + 0.05);
      if (!d.voices.some((v) => !v.ended)) this.letGo(d);
    }
    this.decks = [];
  }

  /** Context time at which video time u is on the screen; `now` when that has just gone by. */
  private when(u: number, rate: number, now: number): number { return Math.max(now, this.zero + u / rate); }

  // ------------------------------------------------------------------ decks

  /** A run comes on: now, or in a moment (its start is still ahead). */
  private open(ctx: AudioContext, out: AudioNode, run: SoundRun, t: number, rate: number, now: number): void {
    const from = t - run.start < JUST_BEGUN ? run.start : t;
    const left = ctx.createGain(), right = ctx.createGain();
    left.connect(out, 0, 0);
    right.connect(out, 0, 1);
    const d: Deck = { run, left, right, level: this.levelAt(run, from, rate), cursor: 0, voices: [], ends: null };
    left.gain.value = right.gain.value = d.level;
    this.decks.push(d);
    const joined = run.demoAt(Math.max(run.start, from - JUST_BEGUN));
    this.join(ctx, d, from, joined, rate, from > t ? this.when(from, rate, now) : now);
    d.cursor = lowerBound(this.bank.times, joined);
  }

  /** The level of a run: its share in a transition, and silence where the video runs too fast. */
  private levelAt(run: SoundRun, u: number, rate: number): number {
    return tooFast(run.speedAt(u) * rate) ? 0 : run.gainAt(u);
  }

  /** Start what the video has ringing at `from`: the sounds of the run up to demo time `until`, by the
   *  engine's channel rule, each where it is by now. */
  private join(ctx: AudioContext, d: Deck, from: number, until: number, rate: number, when: number): void {
    const { run } = d, { events, times, loops, buffer, loopStart } = this.bank;
    const ringing: { ev: PlannedSound; at: number; into: number }[] = [];
    // the map's looping sounds that began long before the run
    for (const l of loops) {
      if (l.ev.time < run.demoStart - PRE_ROLL && l.until > run.demoStart) ringing.push({ ev: l.ev, at: run.start, into: (run.demoStart - l.ev.time) * (l.ev.pitch / 100) });
    }
    for (let i = lowerBound(times, run.demoStart - PRE_ROLL); i < events.length && times[i] < until; i++) {
      const ev = events[i];
      if (ev.stop || (ev.channel !== CHAN_AUTO && ev.channel !== CHAN_STATIC)) {
        for (let k = ringing.length - 1; k >= 0; k--) if (silences(ev, ringing[k].ev)) ringing.splice(k, 1);
      }
      if (ev.stop) continue;
      // over by now, even where the video runs at twice the speed a sound can follow
      const length = loopStart(ev.sample) === undefined ? buffer(ev.sample)?.duration ?? 0 : Infinity;
      if (((until - ev.time) / 2) * (ev.pitch / 100) >= length) continue;
      const before = ev.time < run.demoStart;
      const at = before ? run.start : run.outAt(ev.time);
      if (!before && !this.heardAt(run, ev, at)) continue;
      ringing.push({ ev, at, into: before ? (run.demoStart - ev.time) * (ev.pitch / 100) : 0 });
    }
    if (!ringing.length) return;
    const played = playedBetween(run, from);
    for (const r of ringing) this.play(ctx, d, r.ev, from, when, r.into + played(r.at) * (r.ev.pitch / 100), rate, r.at);
  }

  /** Every sound of the run that is due before `ahead`, at its own moment. */
  private startSounds(ctx: AudioContext, d: Deck, ahead: number, rate: number, now: number): void {
    const { run } = d, { events, times } = this.bank;
    while (d.cursor < events.length && times[d.cursor] < run.demoEnd) {
      const ev = events[d.cursor];
      const u = run.outAt(ev.time);
      if (u >= ahead) return;
      d.cursor++;
      const when = this.when(u, rate, now);
      if (ev.stop || (ev.channel !== CHAN_AUTO && ev.channel !== CHAN_STATIC)) {
        for (const v of d.voices) if (!v.ended && v.cutAt === Infinity && silences(ev, v.ev)) this.takeOver(v, when);
      }
      if (!ev.stop && this.heardAt(run, ev, u)) this.play(ctx, d, ev, u, when, 0, rate, u);
    }
  }

  /** Judged from where the listener was a moment before the sound, as the engine does. */
  private heardAt(run: SoundRun, ev: PlannedSound, u: number): boolean {
    const before = Math.max(run.start, u - START_FRAME);
    const [l, r] = this.bank.gains(ev, run.listenerAt(before), run.demoAt(before));
    return !this.bank.unheard(ev, l, r);
  }

  /** `u`: the video time it starts at here; `began`: the video time it began in the video. */
  private play(ctx: AudioContext, d: Deck, ev: PlannedSound, u: number, when: number, into: number, rate: number, began: number): void {
    const buf = this.bank.buffer(ev.sample);
    if (!buf) return;
    const loopStart = this.bank.loopStart(ev.sample);
    if (loopStart === undefined && into >= buf.duration) return;
    // a loop that nothing stops ends by itself; the map's own play on
    const over = loopStart !== undefined && !ev.ambient ? when + (began + MAX_LOOP - u) / rate : Infinity;
    if (over <= when) return;
    const { run } = d;
    const [l, r] = this.bank.gains(ev, run.listenerAt(u), run.demoAt(u));
    const src = ctx.createBufferSource(), left = ctx.createGain(), right = ctx.createGain();
    src.buffer = buf;
    src.playbackRate.value = speedOf(ev, run.speedAt(u) * rate);
    if (loopStart !== undefined) { src.loop = true; src.loopStart = loopStart; src.loopEnd = buf.duration; }
    const soft = into > 0 && u > run.start;
    for (const [g, level] of [[left.gain, l * ev.volume], [right.gain, r * ev.volume]] as const) {
      g.value = soft ? 0 : level;
      if (soft) { g.setValueAtTime(0, when); g.linearRampToValueAtTime(level, when + SOFT_START); }
    }
    src.connect(left);
    src.connect(right);
    left.connect(d.left);
    right.connect(d.right);
    const v: Voice = { ev, src, left, right, from: when, cutAt: Infinity, ended: false };
    src.onended = () => {
      v.ended = true;
      left.disconnect();
      right.disconnect();
      if (!this.decks.includes(d) && d.voices.every((x) => x.ended)) this.letGo(d);
    };
    src.start(when, loopStart !== undefined ? loopPhase(into, loopStart, buf.duration) : Math.max(0, into));
    const stop = Math.min(over, d.ends === null ? Infinity : d.ends + CUT_FADE);
    if (stop < Infinity) src.stop(stop);
    d.voices.push(v);
  }

  /** Moving sources, the turning listener, the speed and the share in a transition. */
  private follow(d: Deck, t: number, rate: number, now: number): void {
    const u = Math.max(t, d.run.start), demo = d.run.demoAt(u), listener = d.run.listenerAt(u), speed = d.run.speedAt(u) * rate;
    for (const v of d.voices) {
      if (v.ended || now >= v.cutAt || now < v.from + SOFT_START) continue;
      const [l, r] = this.bank.gains(v.ev, listener, demo);
      v.left.gain.setTargetAtTime(l * v.ev.volume, now, FOLLOW);
      v.right.gain.setTargetAtTime(r * v.ev.volume, now, FOLLOW);
      v.src.playbackRate.setTargetAtTime(speedOf(v.ev, speed), now, FOLLOW);
    }
    const level = this.levelAt(d.run, u, rate);
    if (level === d.level || (d.ends !== null && now >= d.ends)) return;
    d.level = level;
    for (const g of [d.left, d.right]) g.gain.setTargetAtTime(level, now, 0.01);
  }

  /** The run ends at context time `at`: what still rings then fades out, as in the export. */
  private close(d: Deck, at: number): void {
    d.ends = at;
    for (const g of [d.left, d.right]) g.gain.setTargetAtTime(0, at, CUT_FADE / 4);
    for (const v of d.voices) if (v.cutAt === Infinity) this.stopVoice(v, at + CUT_FADE);
  }

  /** Another sound takes the voice's channel at context time `at`. */
  private takeOver(v: Voice, at: number): void {
    v.cutAt = at;
    // at the moment it starts itself (several sounds of one moment on one channel): it is never heard
    if (at <= v.from + 1e-6) {
      for (const g of [v.left, v.right]) { g.gain.cancelScheduledValues(0); g.gain.value = 0; }
      this.stopVoice(v, at);
      return;
    }
    for (const g of [v.left, v.right]) g.gain.setTargetAtTime(0, at, TAKEN_FADE / 4);
    this.stopVoice(v, at + TAKEN_FADE);
  }

  private stopVoice(v: Voice, at: number): void {
    try { v.src.stop(at); } catch { /* it has ended already */ }
  }

  private letGo(d: Deck): void {
    d.left.disconnect();
    d.right.disconnect();
  }
}

/** Playback speed of a sound file: the engine's pitch times how fast the demo runs. */
function speedOf(ev: PlannedSound, speed: number): number {
  return Math.max(0.05, (ev.pitch / 100) * Math.min(speed, TOP_SPEED));
}

/**
 * How much of a sound (seconds of its file at normal pitch) has played between the video times
 * `since` and `from` of a run: the demo time that went by, except where the video runs faster than
 * a sound can follow.
 */
function playedBetween(run: SoundRun, from: number): (since: number) => number {
  const sum: number[] = [0];
  let fast = false;
  for (let u = run.start; u < from; u += COUNT_STEP) {
    const speed = run.speedAt(u + COUNT_STEP / 2);
    if (tooFast(speed)) fast = true;
    sum.push(sum[sum.length - 1] + Math.min(speed, TOP_SPEED) * Math.min(COUNT_STEP, from - u));
  }
  if (!fast) return (since) => run.demoAt(from) - run.demoAt(since);
  const at = (u: number): number => {
    const x = Math.min(sum.length - 1, Math.max(0, (u - run.start) / COUNT_STEP)), i = Math.min(sum.length - 2, Math.floor(x));
    return i < 0 ? 0 : sum[i] + (sum[i + 1] - sum[i]) * (x - i);
  };
  return (since) => sum[sum.length - 1] - at(since);
}
