// Sound track plan for a render job: the game sound of each clip, mapped from output time to demo
// time (so it follows the clip's speed) and to the listener (the camera in use at that moment).
// No DOM, runs in Node. The video carries the game sound only.
//
// The listener comes from the plan's own camera, so it is where the picture is taken from: for an
// orbit or a follow camera that takes the plan the pictures are drawn from (one made with a
// MoveWorld, see ./plan.ts), where those cameras are free cameras at their place. The recorder's view
// also depends on how far apart the pictures are (DemoTimeline.viewStep), so the plan says that itself:
// the sound of a video must not depend on what was drawn last before it was mixed.
//
// A clip's sound is one segment at full gain, plus one segment at equal power (0.71) for each
// transition it shares with a neighbour. The mixer joins the segments of a clip that follow each other
// into one run (soundRuns), so a crossfade is ONE segment per clip, at one level.
// The video starts and ends on a hard cut, so the sound does too.
import type { AudioRenderPlan, AudioSegment, CameraSpec, Listener } from '../contract/modules.ts';
import type { DemoTimeline, Vec3 } from '../contract/types.ts';
import type { RenderJob } from '../highlights/types.ts';
import type { JobPlan, PlannedPiece } from './plan.ts';

/** Where the listener is for a camera at a demo time: the player's eyes (exact demo camera for
 *  the recorder) in first person, the camera itself for a free camera. The recorder's camera is
 *  the one the game drew, so after his death the listener goes with it to the team mate he
 *  watches instead of staying at his body. */
export function listenerFor(tl: DemoTimeline | null, camera: CameraSpec, demoTime: number): Listener {
  if (camera.mode === 'free') return { origin: [...camera.origin], angles: [...camera.angles], slot: null };
  if (!tl) return { origin: [0, 0, 0], angles: [0, 0, 0], slot: null };
  const slot = camera.slot;
  const own = camera.mode === 'pov' ? slot : null;
  const pov = tl.recorderViewAt ? tl.recorderViewAt(demoTime) : tl.sample(demoTime).pov;
  if (pov && (slot === tl.info.recorderSlot || slot === pov.viewEntity)) return { origin: pov.origin, angles: pov.angles, slot: own };
  const p = tl.playerAt(slot, demoTime);
  if (!p) return { origin: [0, 0, 0], angles: [0, 0, 0], slot: own };
  const eye: Vec3 = [p.origin[0], p.origin[1], p.origin[2] + (p.ducking ? 12 : 17)];
  return { origin: eye, angles: p.viewAngles, slot: own };
}

/** Gain of each clip while two clips overlap in a transition (equal power: 2 x 0.71^2 = 1). */
export const CROSSFADE_GAIN = Math.SQRT1_2;

interface GainSpan { a: number; b: number; gain: number; resumes?: boolean }
/** So much of the demo (seconds) has to follow on a pause, or what rang before it does not come back for that. */
const SHORTEST_REST = 0.06;

/** What is left of a span without the time in which the demo stands still: then there is no sound. What rings fades out
 *  as at the end of a clip, and after it goes on where it was (`resumes`). */
function withoutHolds(span: GainSpan, piece: PlannedPiece): GainSpan[] {
  const out: GainSpan[] = [], length = (x: GainSpan): number => piece.demoAt(x.b - piece.outStart) - piece.demoAt(x.a - piece.outStart);
  // (a transition that begins right after a pause)
  let a = span.a, resumes = piece.segments.some((s) => s.hold && piece.outStart + s.outEnd <= a + 1e-6 && piece.demoAt(a - piece.outStart) - s.demoEnd <= SHORTEST_REST);
  for (const s of piece.segments) {
    if (!s.hold) continue;
    const from = piece.outStart + s.outStart, to = piece.outStart + s.outEnd;
    if (to <= a || from >= span.b) continue;
    if (from > a) out.push({ ...span, a, b: from, resumes });
    a = to;
    resumes = true;
  }
  if (span.b > a) out.push({ ...span, a, b: span.b, resumes });
  // (a clip that ends with a hold: what rang before it does not come back for its last moment)
  return out.filter((x) => x.b - x.a > 1e-6 && (!x.resumes || length(x) > SHORTEST_REST));
}

/** Gain spans (output time) of one piece: shared transition in, full, shared transition out. */
export function gainSpans(piece: PlannedPiece, next: PlannedPiece | null): GainSpan[] {
  const s = piece.outStart, e = piece.outEnd;
  const fadeIn = piece.index > 0 ? piece.transitionIn.duration : 0;
  const fadeOut = next ? next.transitionIn.duration : 0;
  const spans: GainSpan[] = [];
  if (fadeIn > 0) spans.push({ a: s, b: s + fadeIn, gain: CROSSFADE_GAIN });
  const midA = s + fadeIn, midB = e - fadeOut;
  if (midB > midA) spans.push({ a: midA, b: midB, gain: 1 });
  if (fadeOut > 0) spans.push({ a: Math.max(midA, e - fadeOut), b: e, gain: CROSSFADE_GAIN });
  return spans.filter((x) => x.b - x.a > 1e-6);
}

/** `look` with the demo's view as it is drawn when pictures are `step` demo seconds apart. */
function atStep<T>(tl: DemoTimeline | null, step: number, look: () => T): T {
  if (!tl) return look();
  const was = tl.viewStep;
  tl.viewStep = step;
  try { return look(); } finally { tl.viewStep = was; }
}

export function buildAudioPlan(job: RenderJob, plan: JobPlan, tl: DemoTimeline | null, sampleRate = 48000): AudioRenderPlan {
  const fps = job.output.fps > 0 ? job.output.fps : 60;
  const segments: AudioSegment[] = [];
  plan.pieces.forEach((piece, i) => {
    const next = plan.pieces[i + 1] ?? null;
    const demoAt = (out: number) => piece.demoAt(out - piece.outStart);
    for (const span of gainSpans(piece, next).flatMap((s) => withoutHolds(s, piece))) {
      segments.push({
        ...(span.resumes ? { resumes: true as const } : {}),
        outStart: span.a,
        outEnd: span.b,
        demoAt,
        listenerAt: (out: number) => {
          const d = demoAt(out);
          const camera = piece.cameraAt(d);
          // (over the map from above one hears what the player hears)
          return atStep(tl, piece.speedAt(out - piece.outStart) / fps, () => listenerFor(tl, camera.mode === 'free' && camera.above ? { mode: 'pov', slot: piece.clip.slot } : camera, d));
        },
        gain: span.gain,
      });
    }
  });
  return { sampleRate, duration: plan.duration, segments };
}
