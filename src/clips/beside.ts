// A second, smaller video of the same pictures, made while an export makes its own: each picture is drawn once more, onto a
// smaller canvas, and goes to an encoder of its own. That takes a fraction of a second export, because what takes long is
// making the pictures.
//
// It never stops the export. Whatever goes wrong with it, it is given up, and the export ends without it. So it is too when
// the graphics card goes away, although the export itself goes on after that (./pictures.ts): this one can still be made by
// itself later.
//
// A graphics card encodes only so many videos at a time, and other programs may have left one place. So the encoder here
// begins when the one of the export has given something back: then that one has its place.
//
// When the graphics card restarts while it encodes this video too or its encoder for it is tried, or that encoder fails in the
// middle, it can happen every time, and after the third restart there is no 3D view any more (./card.ts). So from then on the
// processor encodes the smaller video, until the program is started again (cardForSmaller).
import type { ServerApiClient } from '../contract/modules.ts';
import type { RenderJob } from '../highlights/types.ts';
import { EncoderError, frameOf, keep, pickH264, recall, type EncodedAudio, type H264Choice, type H264Encoder } from './mp4/webcodecs.ts';
import { fileApi, MAX_UNSENT_BYTES, Mp4File, openFile, type OpenFile } from './videofile.ts';
import { throwIfAborted, untilAborted } from './wait.ts';

export interface BesideVideo {
  /** What it is like. Its frame rate is the one of the export, or a whole part of it. */
  output: RenderJob['output'];
  /** Where its file goes. */
  api: ServerApiClient;
}

/** What it takes from the export. */
export interface BesideExport {
  fps: number;
  /** How many pictures there will be. */
  frames: number;
  audio: EncodedAudio | null;
  /** The name of the file. */
  name: string;
  forSite?: boolean;
  signal?: AbortSignal;
  stallMs?: number;
  /** The graphics card is away. */
  cardGone(): boolean;
}

/** Kept for as long as the window is open: the processor encodes the smaller video. */
const PROCESSOR_KEY = 'kzds.smallerByProcessor';
/** Whether the graphics card may encode the smaller video: not after that went wrong once. */
export function cardForSmaller(): boolean { return !recall(PROCESSOR_KEY); }
/** It went wrong. The card goes on with everything else. */
export function processorForSmaller(): void { keep(PROCESSOR_KEY, '1'); }
/** How long its encoder may give nothing back. Nobody has to wait long for something that can be made later. */
const STALL_MS = 10_000;

/** The encoder for it, null when this PC has none. `hardware`: it may be the one of the graphics card, which can take this size
 *  also when the one of the export is too large for it. */
export async function besideEncoder({ width, height, fps, crf }: RenderJob['output'], hardware: boolean, signal: AbortSignal | undefined): Promise<H264Choice | null> {
  return untilAborted(pickH264(width & ~1, height & ~1, fps, crf, hardware && cardForSmaller(), processorForSmaller), signal);
}

/** So many pictures wait for the encoder of the export to give something back. One that has taken that many without a
 *  complaint has its place too. */
const HELD = 30;

export class Beside {
  private from: BesideExport;
  /** Every so many pictures of the export is one of this video. */
  private step: number;
  private frames: number;
  private fps: number;
  private ctx: CanvasRenderingContext2D;
  private choice: H264Choice;
  private file: OpenFile;
  private mp4: Mp4File;
  private encoder: H264Encoder | null = null;
  private held: { frame: VideoFrame; index: number }[] = [];
  /** It is given up; resolves when its file is gone. */
  private gone: Promise<void> | null = null;

  /** Null when it cannot be made. Only Cancel throws. */
  static async open({ output, api }: BesideVideo, choice: H264Choice, from: BesideExport): Promise<Beside | null> {
    const { signal } = from, step = from.fps / output.fps, files = fileApi(api), { width, height } = choice.config;
    const canvas = document.createElement('canvas'), ctx = canvas.getContext('2d', { alpha: false });
    if (!files || !ctx || !Number.isInteger(step)) return null;
    canvas.width = width;
    canvas.height = height;
    const frames = Math.max(1, Math.floor(from.frames / step));
    try {
      const file = await openFile(files, from.name, `${width}x${height} ${output.fps} fps, ${frames} frames, ${choice.label}, beside the other one`, signal);
      return new Beside(from, step, frames, ctx, choice, file);
    } catch (err) {
      throwIfAborted(signal);
      console.warn('[clips] the smaller video beside this one cannot be made', err);
      return null;
    }
  }

  private constructor(from: BesideExport, step: number, frames: number, ctx: CanvasRenderingContext2D, choice: H264Choice, file: OpenFile) {
    this.from = from;
    this.step = step;
    this.frames = frames;
    this.fps = from.fps / step;
    this.ctx = ctx;
    this.choice = choice;
    this.file = file;
    const { width, height } = ctx.canvas;
    this.mp4 = new Mp4File(file.sink, { width, height, fps: this.fps, frames, audio: from.audio, forSite: from.forSite });
  }

  /** The next picture of the export, which closes it. `begun`: the encoder of the export has given something back. */
  async take(picture: VideoFrame, index: number, begun: boolean): Promise<void> {
    const n = index / this.step, { ctx } = this;
    if (this.gone || !Number.isInteger(n) || n >= this.frames) return;
    try {
      // (the simplest way of making it smaller gave the best picture at the same bit rate)
      ctx.drawImage(picture, 0, 0, ctx.canvas.width, ctx.canvas.height);
      this.held.push({ frame: frameOf(ctx.canvas, n, this.fps), index: n });
      if (begun || this.encoder || this.held.length >= HELD) await this.feed();
    } catch (err) { void this.drop(err); }
  }

  private async feed(): Promise<void> {
    const { signal, stallMs = STALL_MS } = this.from;
    const check = (): void => {
      throwIfAborted(signal);
      // (one that will never answer again is not waited for: the export has to see to the card)
      if (this.from.cardGone()) throw new Error('the graphics card went away');
    };
    const encoder = this.encoder ??= this.mp4.encoder(this.choice, { check, stallMs });
    while (this.held.length) {
      const { frame, index } = this.held.shift()!;
      await encoder.encode(frame, index);
    }
    // (if the graphics card goes away all of it is worth nothing, so nothing is kept back until it has said that it is there)
    encoder.keep(encoder.outputs);
    await untilAborted(this.file.sink.room(MAX_UNSENT_BYTES), signal);
  }

  /** There are no more pictures: resolves when the encoder has given back all of them. */
  async flush(): Promise<void> {
    if (this.gone) return;
    try {
      await this.feed();
      await this.encoder!.flush();
      this.encoder!.keep(this.encoder!.outputs);
    } catch (err) { void this.drop(err); }
  }

  /** Completes the file. Returns how large it is, undefined when there is none. */
  async finish(): Promise<number | undefined> {
    let bytes: number | undefined;
    if (!this.gone) {
      try {
        const summary = await this.mp4.end(this.from.signal);
        await this.file.finish();
        this.encoder?.close();
        ({ bytes } = summary);
        console.info(`[clips] ... and beside it ${this.encoder!.outputs} frames ${this.ctx.canvas.width}x${this.ctx.canvas.height} @ ${this.fps}, ${this.choice.label}, ${(summary.bytes / 1e6).toFixed(1)} MB, moov at the ${summary.moovAtStart ? 'start' : 'end'}`);
      } catch (err) { void this.drop(err); }
    }
    await this.gone;
    return bytes;
  }

  /** The graphics card went away. */
  lost(): void { void this.drop('the graphics card went away'); }

  /** It is back, and was restarted with everything that was running on it. Returns whether the encoder here was one of them. */
  restarted(): boolean { return this.notAgain(); }

  private notAgain(): boolean {
    if (!this.encoder?.hardware) return false;
    processorForSmaller();
    return true;
  }

  /** It is given up, with what went wrong if anything did. Resolves when its file is gone. */
  drop(why?: unknown): Promise<void> {
    if (!this.gone) {
      if (why !== undefined && !this.from.signal?.aborted) console.warn('[clips] the smaller video beside this one is given up', why);
      // (one that fails before it has given anything back only had no place)
      if (why instanceof EncoderError && (this.encoder?.outputs || this.encoder?.silent)) this.notAgain();
      this.encoder?.close();
      for (const { frame } of this.held.splice(0)) frame.close();
      this.gone = this.file.drop();
    }
    return this.gone;
  }
}
