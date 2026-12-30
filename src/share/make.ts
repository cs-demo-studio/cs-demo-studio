// Makes what is shared of a clip: its video (and the smaller one beside a large one) with the exporter, and its picture out
// of the frames while they are drawn. All of it goes to the local server, into the share, and not into the video folder.
import type { StudioApp } from '../app/app.ts';
import { exportJob, formatEta, type ExportExtras, type ExportResult } from '../clips/exporter.ts';
import { expectedBytes } from '../clips/output.ts';
import { throwIfAborted } from '../clips/wait.ts';
import type { AppContext } from '../contract/modules.ts';
import { PICTURE_MOST, SMALL_FROM, THUMB_MOST, VIDEO_MOST, type ShareVideo } from '../contract/share.ts';
import type { RenderJob } from '../highlights/types.ts';
import type { ShareApi } from './api.ts';
import { framesOf, makingCost, previewOutput, sendingCost, smallerOutput, smallOutput, type Steps } from './plan.ts';

/** The longer side of the picture, and of the one for lists. */
const PICTURE_SIDE = 1280, THUMB_SIDE = 640;
/** Tries at a video of the right size. The second is made for what the encoder really gave in the first. */
const TRIES = 3;

export interface MakeOptions {
  /** The share on the local server. */
  share: string;
  job: RenderJob;
  /** Length of the video. */
  seconds: number;
  /** Which of its frames is the picture. */
  picture: number;
  /** Which part of it the preview is. */
  part: { from: number; seconds: number };
  steps: Steps;
  /** The bar has moved. */
  moved: () => void;
  /** How far it is, in words. */
  say: (text: string) => void;
  signal: AbortSignal;
  /** ExportExtras.onFrame of the small picture in the window. */
  onFrame?: ExportExtras['onFrame'];
}

export interface Made {
  /** Bytes that go to the site. */
  bytes: number;
  /** What the video does not have, a line each. */
  notes: string[];
}

export const MAKING = 'Making the video...';

/** Makes the videos and the pictures of a share. */
export async function makeShare(app: StudioApp, api: ShareApi, o: MakeOptions): Promise<Made> {
  const { job, seconds, steps, say, signal } = o, main = job.output, still = new Still(main.width, main.height, o.picture);
  const notes = new Set<string>();
  const expected = expectedBytes(main, seconds);
  // (a second video belongs to the same work: the frames of both are counted as one, and nobody has to know of it)
  let before = 0, all = 0;

  /** One video. `later`: the second one, when it is known by now that there will be one. */
  const make = async (name: 'video' | 'small', output: RenderJob['output'], later: RenderJob['output'] | null): Promise<number> => {
    const own = framesOf({ duration: seconds }, output.fps), more = later ? framesOf({ duration: seconds }, later.fps) : 0;
    all = Math.max(all, before + own + more);
    let each = 0;
    steps.begin(makingCost(output, seconds), (later ? makingCost(later, seconds) : 0) + sendingCost(expected + (later || name === 'small' ? SMALL_FROM : 0)));
    say(MAKING);
    const extras: ExportExtras = {
      forSite: true,
      onFrame: (canvas, n) => { if (name === 'video') still.take(canvas, n); o.onFrame?.(canvas, n); },
      frameText: (n, frames, left) => {
        if (n < frames) each = left / (frames - n);
        return `${MAKING} ${before + n} of ${all} frames, ${formatEta(left + more * each)} left`;
      },
    };
    // (the name of a file is in the log, so it says nothing about the clip)
    const r: ExportResult = await exportJob({ ...job, name: 'clip', output }, into(app, o.share, name), (f, text) => {
      steps.set(f);
      o.moved();
      if (/^(?:Making|Waiting) /.test(text)) say(text);
    }, signal, extras);
    before += own;
    for (const n of (r.note ?? '').split('\n')) if (n) notes.add(n);
    return r.bytes ?? 0;
  };

  /** Some seconds of it for the lists of the site. They are nice to have: when they cannot be made the clip goes without. */
  const makePreview = async (later: RenderJob['output'] | null): Promise<number> => {
    const { part } = o, output = previewOutput(main, part.seconds);
    steps.begin(makingCost(output, part.seconds), (later ? makingCost(later, seconds) : 0) + sendingCost(expected + (later ? SMALL_FROM : 0)));
    try {
      const r = await exportJob({ ...job, name: 'clip', output }, into(app, o.share, 'preview'), (f) => { steps.set(f); o.moved(); }, signal, { forSite: true, part });
      return r.bytes ?? 0;
    } catch (err) {
      throwIfAborted(signal);
      console.warn('[share] the clip goes without a preview', err);
      return 0;
    }
  };

  // the video, once more when the encoder has given far more than it was asked for
  let output = main, over = 1, bytes = 0;
  for (let tries = 1; ; tries++) {
    bytes = await make('video', output, expected > SMALL_FROM && tries === 1 ? smallOutput(main, seconds) : null);
    over = Math.max(1, bytes / expectedBytes(output, seconds));
    if (bytes <= VIDEO_MOST) break;
    if (tries === TRIES) throw new Error(TOO_LARGE);
    output = smallerOutput(main, seconds, over * tries);
  }
  const preview = await makePreview(bytes > SMALL_FROM ? smallOutput(main, seconds, over) : null);
  let small = 0;
  for (let tries = 1; bytes > SMALL_FROM && (!small || small >= SMALL_FROM); tries++) {
    if (tries > TRIES) throw new Error(TOO_LARGE);
    small = await make('small', smallOutput(main, seconds, over), null);
    over *= (1.05 * small) / SMALL_FROM;
  }

  await api.picture(o.share, 'picture', await still.jpeg(PICTURE_SIDE, PICTURE_MOST), signal);
  await api.picture(o.share, 'thumb', await still.jpeg(THUMB_SIDE, THUMB_MOST), signal);
  return { bytes: bytes + small + preview, notes: [...notes] };
}

const TOO_LARGE = 'This PC\'s video encoder makes the video too large to share. Make the clip shorter, or restart the program and try again.';

/** The app as the exporter sees it: the file that it writes is one of the share. */
function into(app: StudioApp, share: string, name: ShareVideo): AppContext {
  return Object.create(app, { api: { value: app.api.forShare!(share, name) } }) as AppContext;
}

/**
 * One frame of the video, kept while the video is drawn. A frame can be drawn once more after the graphics card has restarted
 * (the first time it was black): the last time counts. The copy is kept in the memory of the PC and not on the card, so it
 * is not lost with it.
 */
export class Still {
  private canvas: HTMLCanvasElement;
  private frame: number;

  constructor(width: number, height: number, frame: number) {
    this.frame = frame;
    this.canvas = canvasOf(width, height, PICTURE_SIDE);
  }

  take(from: HTMLCanvasElement, n: number): void {
    if (n === this.frame) paint(this.canvas, from);
  }

  /** As a JPEG with this longer side, as good as fits into `most` bytes. */
  async jpeg(side: number, most: number): Promise<Blob> {
    let from = this.canvas;
    if (Math.max(from.width, from.height) > side) {
      from = canvasOf(this.canvas.width, this.canvas.height, side);
      paint(from, this.canvas);
    }
    for (let quality = 0.9; ; quality -= 0.1) {
      const jpeg = await new Promise<Blob | null>((r) => { from.toBlob(r, 'image/jpeg', quality); });
      if (!jpeg) throw new Error('The picture of the clip could not be made. Try again.');
      if (jpeg.size <= most || quality < 0.15) return jpeg;
    }
  }
}

function canvasOf(width: number, height: number, side: number): HTMLCanvasElement {
  const c = document.createElement('canvas'), scale = Math.min(1, side / Math.max(width, height));
  c.width = Math.round(width * scale);
  c.height = Math.round(height * scale);
  return c;
}

function paint(on: HTMLCanvasElement, from: HTMLCanvasElement): void {
  const g = on.getContext('2d', { alpha: false, willReadFrequently: true });
  if (!g) throw new Error('2D canvas is not available');
  g.imageSmoothingQuality = 'high';
  g.drawImage(from, 0, 0, on.width, on.height);
}
