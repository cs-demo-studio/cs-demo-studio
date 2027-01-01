// What a shared clip is, in numbers and words: the size and bit rate of its video, its title, where the kills are in it, and
// which of its frames becomes its picture. No DOM: runs in Node for the tests.
//
// The video is made for the web and not for an editing program: 1920 x 1080 (1440 x 1080 when the View is 4:3) with 60
// frames a second and about 10 Mbit/s. A smaller one of 720 lines goes along for slow connections: about 4 Mbit/s, which plays
// without a stop on most of them, and under SMALL_FROM in all, because Discord gets it of long clips and may refuse a larger one.
// And a preview: the seconds around the picture, without sound. The lists of the site play it, so nobody has to fetch a video
// for a look.
import { AAC_BITRATE, crfFor, videoBitrate } from '../clips/mp4/codec.ts';
import { estimateMoovBytes } from '../clips/mp4/mux.ts';
import { expectedBytes } from '../clips/output.ts';
import type { JobPlan } from '../clips/plan.ts';
import { TITLE_MOST, type ShareFacts, type ShareKill } from '../contract/share.ts';
import { clearest, near } from '../highlights/clearest.ts';
import type { Highlight, RenderJob } from '../highlights/types.ts';

type Output = RenderJob['output'];

const FPS = 60;
/** 10 Mbit/s at 1920 x 1080 (videoBitrate in ../clips/mp4/codec.ts). */
const CRF = 24;
/** The smaller video: 3.9 Mbit/s at 1280 x 720 with 60 frames. */
const SMALL_CRF = 27;
/** How large it is made at most: room is left for an encoder that takes a little more than it is given. */
const SMALL_BYTES = 46_000_000;
/** The same for a video that came out larger than the site takes. */
const LARGE_BYTES = 245_000_000;
/** The picture is taken so long after a kill. */
const AFTER = 0.15;
/** The preview: how long it is, how long before the moment of the picture it begins, and how large it gets. */
const PREVIEW = { seconds: 6, before: 2 + AFTER, bytes: 900_000 };
/** Below this the smaller video has half the frames, so that each of them can be better. */
const LEAST_AT_60 = 3e6;

/** A shared clip can be 3 minutes long, as its length is shown ("3:00"). */
export function tooLong(seconds: number): boolean { return Math.round(seconds) > 180; }
/** Of less than that there is nothing to watch, and the site does not take it. */
export function tooShort(seconds: number): boolean { return seconds < 0.5; }

/** The video of a clip. What the Export screen says about the HUD and the blur counts here too. */
export function shareOutput(view: '16:9' | '4:3', from: Output): Output {
  return {
    width: view === '4:3' ? 1440 : 1920, height: 1080, fps: FPS, crf: CRF,
    ...(from.samples === undefined ? {} : { samples: from.samples }), ...(from.hud === undefined ? {} : { hud: from.hud }),
  };
}

/** `o` with the bit rate that gives a video of these seconds this size, with its sound and its index, but never more than
 *  `most`: if nothing else is said, the one of the Normal quality of an export. */
function inBytes(o: Output, seconds: number, bytes: number, most = videoBitrate(o.width, o.height, o.fps)): Output {
  const frames = Math.round(seconds * o.fps);
  const index = estimateMoovBytes({ videoFrames: frames, audioFrames: (seconds * 48_000) / 1024, seconds }) + 8 * frames;
  return { ...o, crf: crfFor(o.width, o.height, o.fps, Math.max(1, Math.min(most, (8 * (bytes - index)) / seconds - AAC_BITRATE))) };
}

/** The smaller video beside `o`. `over`: how many times the bit rate it was asked for the encoder has given so far. */
export function smallOutput(o: Output, seconds: number, over = 1): Output {
  const small = { ...o, width: (o.width * 720) / o.height, height: 720, fps: FPS }, bytes = SMALL_BYTES / over;
  const most = videoBitrate(small.width, small.height, FPS, SMALL_CRF), full = inBytes(small, seconds, bytes, most);
  return videoBitrate(full.width, full.height, full.fps, full.crf) < LEAST_AT_60 ? inBytes({ ...small, fps: FPS / 2 }, seconds, bytes, most) : full;
}

/** `o` once more, when it came out larger than the site takes. */
export function smallerOutput(o: Output, seconds: number, over: number): Output { return inBytes(o, seconds, LARGE_BYTES / over); }

/** Which part of the video the preview is: two seconds before the kill that the picture shows, and what follows. `picture`:
 *  the moment of that. */
export function previewPart(seconds: number, picture: number): { from: number; seconds: number } {
  const length = Math.min(PREVIEW.seconds, seconds);
  return { from: Math.max(0, Math.min(seconds - length, picture - PREVIEW.before)), seconds: length };
}
export function previewOutput(o: Output, seconds: number): Output {
  return inBytes({ ...o, width: (o.width * 360) / o.height, height: 360, fps: FPS / 2 }, seconds, PREVIEW.bytes);
}

/** About how many bytes go to the site for the video `o`: the smaller one and the preview are among them. */
export function uploadBytes(o: Output, seconds: number): number {
  return expectedBytes(o, seconds) + expectedBytes(smallOutput(o, seconds), seconds) + PREVIEW.bytes * Math.min(1, seconds / PREVIEW.seconds);
}

// ------------------------------------------------------------------ words

/** A name or a title of a demo, fit for one line of so many characters. (An emoji counts as two and is not cut in half.) */
export function line(text: string, most: number): string {
  return text.replace(/[\u0000-\u001f\u007f\s]+/g, ' ').trim().slice(0, most).replace(/[\ud800-\udbff]$/, '').trim();
}

/** The badges of the clips, each once. (That somebody has marked a clip by hand is none.) */
function badgesOf(clips: readonly Highlight[]): string[] {
  return [...new Set(clips.flatMap((h) => h.badges))].filter((b) => b && b !== 'Manual').slice(0, 4).map((b) => line(b, 20));
}

/** "Nightjar 4K on de_inferno", or "Movie on de_inferno". */
export function titleFor(clips: readonly Highlight[], map: string, movie: boolean): string {
  const who = movie ? 'Movie' : [clips[0]?.playerName, badgesOf(clips)[0]].filter(Boolean).join(' ');
  return line(map ? `${who} on ${map}` : who, TITLE_MOST);
}

/** "Uploading... 12 of 30 MB" */
export function uploadText(sent: number, total: number): string {
  const mb = (bytes: number): string => (bytes / 2 ** 20).toFixed(total < 10 * 2 ** 20 ? 1 : 0);
  return `Uploading... ${mb(sent)} of ${mb(total)} MB`;
}

// ------------------------------------------------------------------ moments

/**
 * The kills of the clips' own players, with their moments in the finished video, slow motion, cuts and transitions
 * included. One that is shown again later in the movie is still one kill: it counts where it is seen first.
 */
export function killsIn(plan: JobPlan, clipOf: (id: string) => Highlight | null, nameAt: (slot: number, time: number) => string): ShareKill[] {
  const found = new Map<string, ShareKill>();
  for (const p of plan.pieces) {
    const h = clipOf(p.clip.highlightId);
    for (const k of h?.kills ?? []) {
      if (k.time < p.clip.demoStart || k.time > p.clip.demoEnd) continue;
      const at = Math.round(100 * Math.min(plan.duration, p.outStart + p.outAt(k.time))) / 100, id = `${h!.slot} ${k.victim} ${k.time}`;
      if ((found.get(id)?.at ?? Infinity) <= at) continue;
      found.set(id, { at, weapon: line(k.weapon, 64), headshot: k.headshot, victim: line(nameAt(k.victim, k.time), 64), killer: line(h!.playerName, 64) });
    }
  }
  return [...found.values()].sort((a, b) => a.at - b.at).slice(0, 40);
}

/** How many frames the video of a plan has. */
export function framesOf(plan: Pick<JobPlan, 'duration'>, fps: number): number { return Math.max(1, Math.round(plan.duration * fps)); }

/** The frame that is the picture of the clip: a moment after its first kill, or its middle when there is none. While a
 *  flashbang covers that, a moment after the next kill that can be seen, or the nearest one. `covered`: how much of the
 *  video's picture is hidden at a time, 0 to 1. */
export function pictureFrame(plan: Pick<JobPlan, 'duration'>, kills: readonly ShareKill[], fps: number, covered: (t: number) => number = () => 0): number {
  const last = framesOf(plan, fps) - 1, wanted = kills.length ? kills.map((k) => k.at + AFTER) : [plan.duration / 2];
  return clearest([...wanted, ...near(wanted[0], 0, plan.duration)].map((t) => Math.min(last, Math.round(t * fps))), (n) => covered(n / fps));
}

/** What the site is told about a clip, apart from what the person says in the window. */
export function factsFor(plan: JobPlan, o: Output, clips: readonly Highlight[], map: string, kills: ShareKill[]): Omit<ShareFacts, 'title' | 'listed'> {
  const players = new Set(clips.map((h) => h.playerName));
  return {
    map: line(map, 64), player: players.size === 1 ? line([...players][0], 64) : '', badges: badgesOf(clips), kills,
    seconds: Math.round((1000 * framesOf(plan, o.fps)) / o.fps) / 1000, width: o.width, height: o.height, fps: o.fps,
  };
}

// ------------------------------------------------------------------ the bar

/** About how many seconds it takes to make a video, and to send so many bytes: only for how much of the bar each gets. */
export function makingCost(o: Output, seconds: number): number { return (seconds * o.fps * o.width * o.height) / 250e6; }
export function sendingCost(bytes: number): number { return (8 * bytes) / 20e6; }

/** One bar for steps that follow one another. It never goes back, also when there are more of them than expected. */
export class Steps {
  /** How full it is, 0 to 1. */
  at = 0;
  private from = 0;
  private to = 1;

  /** The next step begins. It gets its share of what is left of the bar, and `after` is what is expected to follow. */
  begin(cost: number, after: number): void {
    this.from = this.at;
    this.to = this.from + (1 - this.from) * (cost / Math.max(1e-6, cost + after));
  }

  /** This step is so far (0 to 1). */
  set(fraction: number): number {
    return this.at = Math.max(this.at, this.from + (this.to - this.from) * Math.min(1, Math.max(0, fraction || 0)));
  }
}
