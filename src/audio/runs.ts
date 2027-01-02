// The sound plan of a video (AudioRenderPlan) as runs, for the mix of an export (gameaudio.ts) and for
// the preview that plays the same video live (videosound.ts). Both go by the same rules, so what a
// preview plays is what the export makes:
//  - a run is a stretch of the video where one stretch of the demo goes on: a clip with its own
//    slow motion and transitions, or a clip that was split and still plays on;
//  - it starts with the sounds that are ringing at that moment of the demo, which come up softly, and at
//    its end what still rings fades out quickly instead of running over the next clip;
//  - two runs overlap while two clips share a transition, each at the level its segment says.
import type { AudioRenderPlan, AudioSegment, Listener } from '../contract/modules.ts';

/** Sounds that began this long before a run starts are joined in progress. */
export const PRE_ROLL = 0.6;
/** The same where the demo goes on after it stood still: what rang then is still there, but no more than what had been
 *  heard of the clip by then. (The longest sounds of the game that do not loop have some seconds.) */
export const RESUME_ROLL = 8;
/** They come up over this time: a sound that starts in the middle of a wave at its full level ticks. */
export const SOFT_START = 0.008;
/** At the end of a run, sounds still ringing fade out over this time. */
export const CUT_FADE = 0.2;
/** A sound's audibility at its start is taken from the listener this long before it (one frame of a demo). */
export const START_FRAME = 0.012;
/** Looping samples (cue chunk) are stopped after this long if nothing stops them. */
export const MAX_LOOP = 20;
/** Where the video plays faster than this, the game's sound is silent (tooFast). */
export const TOP_SPEED = 2;

/** A speed the game's sound does not follow. SoundRun.speedAt works a speed out from two moments of the
 *  demo, so what plays at exactly twice the speed comes out a hair above or below it: that still counts
 *  as twice the speed. */
export function tooFast(speed: number): boolean { return speed > TOP_SPEED + 1e-6; }

export class SoundRun {
  readonly segments: readonly AudioSegment[];
  /** Video seconds. */
  readonly start: number;
  readonly end: number;
  /** Sounds that began this long before it are joined in progress. */
  readonly preRoll: number;
  /** The demo's time at the start and the end. */
  readonly demoStart: number;
  readonly demoEnd: number;

  /** `before`: the run that ended where the demo stood still, when this one goes on after that. */
  constructor(segments: readonly AudioSegment[], before?: SoundRun) {
    this.segments = segments;
    const first = segments[0], last = segments[segments.length - 1];
    this.start = first.outStart;
    this.end = last.outEnd;
    this.preRoll = before ? Math.min(RESUME_ROLL, before.preRoll + before.demoEnd - before.demoStart) : PRE_ROLL;
    this.demoStart = first.demoAt(first.outStart);
    this.demoEnd = last.demoAt(last.outEnd);
  }

  /** The segment playing at video time u (the last one from its end on). */
  segmentAt(u: number): AudioSegment {
    for (const s of this.segments) if (u < s.outEnd) return s;
    return this.segments[this.segments.length - 1];
  }

  demoAt(u: number): number {
    const s = this.segmentAt(u);
    return s.demoAt(Math.min(Math.max(u, s.outStart), s.outEnd));
  }

  /** Demo seconds per second of video at u. */
  speedAt(u: number): number {
    const h = 0.01;
    const a = Math.max(this.start, u - h), b = Math.min(this.end, u + h);
    return b > a ? (this.demoAt(b) - this.demoAt(a)) / (b - a) : 1;
  }

  listenerAt(u: number): Listener {
    const s = this.segmentAt(u);
    return s.listenerAt(Math.min(Math.max(u, s.outStart), s.outEnd));
  }

  gainAt(u: number): number { return this.segmentAt(u).gain; }

  /** The video time at which demo time `demo` (inside the run) is on the screen. */
  outAt(demo: number): number {
    for (const s of this.segments) if (demo < s.demoAt(s.outEnd)) return outAtDemo(s, demo);
    return this.end;
  }
}

/** The runs of a plan, in the order they start. */
export function soundRuns(plan: AudioRenderPlan): SoundRun[] {
  const segs = [...plan.segments].filter((s) => s.outEnd > s.outStart).sort((a, b) => a.outStart - b.outStart);
  // segments that continue each other in video and demo time are one run (one clip split for a transition)
  const runs: AudioSegment[][] = [];
  for (const s of segs) {
    // (not only the one that began last: in a transition the clip before it can go on after a pause)
    const run = runs.findLast((r) => {
      const prev = r[r.length - 1];
      return Math.abs(s.outStart - prev.outEnd) < 1e-3 && Math.abs(s.demoAt(s.outStart) - prev.demoAt(prev.outEnd)) < 0.05;
    });
    if (run) run.push(s); else runs.push([s]);
  }
  const out: SoundRun[] = [];
  for (const r of runs) {
    const [first] = r, at = first.demoAt(first.outStart);
    out.push(new SoundRun(r, first.resumes ? out.findLast((x) => x.end <= first.outStart + 1e-3 && Math.abs(x.demoEnd - at) < 0.05) : undefined));
  }
  return out;
}

/** Video time of a demo time inside a segment (demoAt never runs backwards; bisection). */
export function outAtDemo(s: AudioSegment, demoTime: number): number {
  let lo = s.outStart, hi = s.outEnd;
  if (s.demoAt(lo) >= demoTime) return lo;
  for (let i = 0; i < 40; i++) {
    const m = (lo + hi) / 2;
    if (s.demoAt(m) < demoTime) lo = m; else hi = m;
  }
  return hi;
}
