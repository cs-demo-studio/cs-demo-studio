// WebCodecs side of the in-page export: finds an H.264 encoder configuration that works on this
// machine (hardware first, then software; High, then Main, then Constrained Baseline), wraps the
// VideoEncoder with back-pressure, and encodes the video's sound (an AudioBuffer) to AAC-LC, checked
// by decoding it again so the decoded sound does not go past full scale.
//
// Bit rates are checked, because encoders do not always spend what they are asked to:
//   - a hardware encoder asked for more than it can do may quietly fall back to a low rate
//     (measured: 9 Mbit/s for 80 asked at 1920 x 1080, 60 fps). Above the normal quality a
//     hardware configuration is tried on half a second of noise first (deliveredRate), and one
//     that gives less than half the rate asked for is passed over for the software encoder;
//   - Chromium's software encoder counts at most 60 frames a second when it shares out the bits,
//     so at 240 fps it spends four times the rate asked for. How much it overspends at a frame
//     rate is measured once on a small picture (softwareOverspend) and the rate asked for is
//     divided by it. The same encoder writes the level of the 60 fps video into the stream; the
//     level the picture really needs is put in its place (raiseAvcLevel).
//
// Encoders also fail, and some stop answering without a word, for example when the graphics card
// restarts under them. So nothing here waits for one without a limit (waitFor), and an answer that
// came about because an encoder failed its try is not remembered for long: only its own "no" to a
// format counts as one. When the graphics card's encoder fails in the middle of a video and the
// processor takes over, or when it takes the card down with it, it is out for the rest of the run
// (leaveHardware).
import { pause, Patience, throwIfAborted, untilAborted } from '../wait.ts';
import { AAC_BITRATE, avcCodecString, avcLevel, colorCodes, raiseAvcLevel, toUnits, videoBitrate, type AvcProfile } from './codec.ts';
import type { Mp4Color, Mp4Sample } from './mux.ts';

export interface H264Choice {
  config: VideoEncoderConfig;
  profile: AvcProfile;
  /** hardware was asked for (the browser may still use software) */
  hardware: boolean;
  /** the level the stream declares (level_idc, 42 = 4.2): what the size, frame rate and bit rate need */
  level: number;
  /** for logs and the result, e.g. "H.264 High 4.2 (avc1.64002A), hardware, 20 Mbit/s" */
  label: string;
}

export interface EncodedAudio {
  samples: Mp4Sample[];
  /** AudioSpecificConfig */
  description: Uint8Array;
  sampleRate: number;
  channels: number;
  /** input sample frames */
  length: number;
  /** encoder delay in samples: the decoded sound starts this late, the MP4 edit list skips it */
  priming: number;
}

/** Key frame interval in seconds. */
export const KEYFRAME_SECONDS = 2;
/** Frames queued in the video encoder before encode() waits. */
const MAX_VIDEO_QUEUE = 6;
/** Frames an encoder may have taken and not given back. More than any looks ahead: one that takes
 *  everything and gives nothing is found out before the whole video was drawn for it. */
const MAX_INSIDE = 300;
/** How long an encoder may give nothing back in the middle of a video, and while it is only tried out
 *  (time the PC was awake). */
const STALL_MS = 30_000, TRY_MS = 8_000;
/** Between two looks at an encoder that is waited for. */
const LOOK_MS = 50;
/** The page hears that the graphics card went away about a millisecond after its encoder has said so. */
const NEWS_MS = 50;

const PROFILE_NAMES: Record<AvcProfile, string> = { high: 'High', main: 'Main', baseline: 'Constrained Baseline' };

export function webCodecsVideoAvailable(): boolean {
  return typeof VideoEncoder === 'function' && typeof VideoFrame === 'function';
}

function copyBytes(src: AllowSharedBufferSource): Uint8Array<ArrayBuffer> {
  if (ArrayBuffer.isView(src)) return new Uint8Array(src.buffer, src.byteOffset, src.byteLength).slice();
  return new Uint8Array(src).slice();
}

function errorOf(e: unknown): Error {
  return e instanceof Error ? e : new Error(String((e as { message?: string })?.message ?? e));
}

/** The video encoder failed in the middle of a video, or stopped answering. Another one may still make it. */
export class EncoderError extends Error {}

/** Waits until `done()`. Throws what `check` throws, and when nothing has come for `limitMs`: `count` is
 *  how much has come so far, `late` may turn that error into another one. `next` resolves when there may
 *  be news. */
async function waitFor(done: () => boolean, next: () => Promise<unknown>, count: () => number, limitMs: number, check: () => void, late = (e: Error): Error => e): Promise<void> {
  const patience = new Patience(limitMs);
  while (!done()) {
    check();
    if (patience.over(count())) throw late(new Error(`nothing came back for ${Math.round(limitMs / 1000)} seconds`));
    await next();
  }
}

/** Waits until a codec has given back everything it was given. */
async function flushed(codec: { flush(): Promise<void> }, count: () => number, limitMs: number, check: () => void): Promise<void> {
  let over = false, error: unknown = null;
  const end = codec.flush().then(() => { over = true; }, (e: unknown) => { over = true; error = e ?? new Error('it was closed'); });
  await waitFor(() => over, () => Promise.race([end, pause(LOOK_MS)]), count, limitMs, check);
  if (error) throw errorOf(error);
}

/** Resolves on the codec's next "dequeue" event, or after `ms` (older browsers have no event). */
function dequeued(enc: VideoEncoder | AudioEncoder | AudioDecoder, ms: number): Promise<void> {
  return new Promise<void>((resolve) => {
    const done = () => { clearTimeout(timer); enc.removeEventListener('dequeue', done); resolve(); };
    const timer = setTimeout(done, ms);
    enc.addEventListener('dequeue', done);
  });
}

// ------------------------------------------------------------------ choosing the H.264 encoder

interface Found {
  choice: H264Choice | null;
  /** An encoder that may be the better one failed its try, or was interrupted: the next answer can be
   *  another one. */
  unsure: boolean;
}

/** What was found out, with the time until which it counts. */
const found = new Map<string, { answer: Promise<Found>; until: number }>();
/** How long an unsure answer counts: long enough for the export that follows a check. */
const UNSURE_MS = 120_000;
let era = 0;

/** Kept for as long as the window is open, so both also hold when the page is loaded anew: the graphics
 *  card's encoder is out; how often the graphics card restarted under it. */
const OUT_KEY = 'kzds.hardwareEncoderOut', CRASHES_KEY = 'kzds.hardwareEncoderCrashes';
const kept = new Map<string, string>();
export function keep(key: string, value: string): void {
  kept.set(key, value);
  try { sessionStorage.setItem(key, value); } catch { /* storage off */ }
}
export function recall(key: string): string | null {
  try { return sessionStorage.getItem(key); } catch { return kept.get(key) ?? null; }
}
const hardwareIsOut = (): boolean => recall(OUT_KEY) === '1';

/** Moves when what was found out before does not count any more. */
export function encoderEra(): number { return era; }

/** The graphics card restarted: what was asked meanwhile says nothing. */
export function forgetEncoders(): void {
  found.clear();
  era++;
}

/** The graphics card's encoder failed in the middle of a video, or takes the card down with it. It is not
 *  used again until the program is started again. */
export function leaveHardware(): void {
  keep(OUT_KEY, '1');
  forgetEncoders();
}

/** The graphics process restarted while an encoder of the card was tried or at work, so that may be what takes it down. The
 *  second time is enough, whichever videos that were: after the third one there is no 3D view until the program is started
 *  again. Returns whether the card's encoder is out now. */
export function hardwareCrashed(): boolean {
  const crashes = Number(recall(CRASHES_KEY)) + 1;
  keep(CRASHES_KEY, String(crashes));
  if (crashes >= 2) leaveHardware();
  return crashes >= 2;
}

function findOut(width: number, height: number, fps: number, crf: number, allowHardware: boolean, crashed?: () => void): Promise<Found> {
  const key = `${width}x${height}@${fps}/${crf}/${allowHardware ? 'hw' : 'sw'}`;
  const known = found.get(key);
  if (known && performance.now() < known.until) return known.answer;
  const answer = findH264(width, height, fps, crf, allowHardware).catch((err: unknown): Found => {
    console.warn('[export] H.264 check failed', err);
    if (err instanceof CutOff && err.hardware) { hardwareCrashed(); crashed?.(); }
    return { choice: null, unsure: true };
  });
  const entry = { answer, until: Infinity };
  found.set(key, entry);
  void answer.then((f) => {
    // a "no" is quick to ask for again, and not worth being wrong about
    if (!f.choice) { if (found.get(key) === entry) found.delete(key); } else if (f.unsure) entry.until = performance.now() + UNSURE_MS;
  });
  return answer;
}

/** The first H.264 configuration that encodes on this machine for this size and frame rate, or
 *  null (no WebCodecs or no H.264 encoder). Remembered per size, rate and quality. `allowHardware`
 *  false skips the hardware encoder. `crashed`: what else to do when trying that one takes the graphics card down. */
export async function pickH264(width: number, height: number, fps: number, crf = 18, allowHardware = true, crashed?: () => void): Promise<H264Choice | null> {
  return (await findOut(width, height, fps, crf, allowHardware, crashed)).choice;
}

async function findH264(width: number, height: number, fps: number, crf: number, allowHardware: boolean): Promise<Found> {
  if (!webCodecsVideoAvailable()) return { choice: null, unsure: false };
  const wanted = videoBitrate(width, height, fps, crf);
  const normal = videoBitrate(width, height, fps);
  // above the normal quality a hardware encoder has to show that it spends the rate
  const first = await findAtBitrate(width, height, fps, wanted, allowHardware, wanted > normal);
  if (first.choice || normal >= wanted) return first;
  // an encoder that does not take a high bit rate may still take the normal one
  const second = await findAtBitrate(width, height, fps, normal, allowHardware, false);
  return { choice: second.choice, unsure: first.unsure || second.unsure };
}

/** A hardware encoder that gives less than this share of the rate asked for is passed over. */
const DELIVERED_MIN = 0.5;

async function findAtBitrate(width: number, height: number, fps: number, bitrate: number, allowHardware: boolean, checkRate: boolean): Promise<Found> {
  let unsure = false;
  for (const profile of ['high', 'main', 'baseline'] as const) {
    const level = avcLevel(width, height, fps, bitrate, profile);
    for (const hardware of allowHardware ? [true, false] : [false]) {
      if (hardware && hardwareIsOut()) continue;
      const config: VideoEncoderConfig = {
        codec: avcCodecString(profile, level),
        width, height, bitrate, framerate: fps,
        latencyMode: 'quality',
        bitrateMode: 'variable',
        hardwareAcceleration: hardware ? 'prefer-hardware' : 'prefer-software',
        avc: { format: 'avc' },
      };
      let supported = false;
      try { supported = !!(await VideoEncoder.isConfigSupported(config)).supported; } catch { supported = false; }
      if (!supported) continue;
      const fail = await probe(config);
      if (fail) {
        console.warn(`[export] ${config.codec} (${hardware ? 'hardware' : 'software'}) is reported as supported but failed: ${fail}`);
        unsure = true;
        continue;
      }
      const name = `H.264 ${PROFILE_NAMES[profile]} ${Math.floor(level / 10)}.${level % 10} (${config.codec}), ${hardware ? 'hardware' : 'software'}`;
      if (hardware && checkRate) {
        const got = await deliveredRate(config, noiseTiles(1), 0.5);
        if (got === null || got < bitrate * DELIVERED_MIN) {
          console.warn(`[export] ${name} gives ${got === null ? 'nothing' : `${(got / 1e6).toFixed(1)} Mbit/s`} for ${(bitrate / 1e6).toFixed(1)} asked: not used at this quality`);
          if (got === null) unsure = true;
          continue;
        }
      }
      if (!hardware && fps > SOFTWARE_HONEST_FPS) {
        // the software encoder spends more than it is asked to at this frame rate: ask for less
        const over = await softwareOverspend(fps);
        if (over === null) unsure = true;
        else if (over > 1) config.bitrate = Math.round(bitrate / over);
      }
      return { choice: { config, profile, hardware, level, label: `${name}, ${(bitrate / 1e6).toFixed(1)} Mbit/s` }, unsure };
    }
  }
  return { choice: null, unsure };
}

// ------------------------------------------------------------------ what an encoder really spends

const TILE = 128;

/** Squares of random grey values an encoder cannot predict; `strength` 0..1 is how far they stray
 *  from mid grey (1: full noise, which no bit rate is enough for). Made anew for every use, which takes
 *  a few milliseconds: kept ones would be empty after the graphics card restarted. */
function noiseTiles(strength: number): OffscreenCanvas[] {
  const tiles: OffscreenCanvas[] = [];
  let seed = 12345;
  const next = (): number => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) >>> 24;
  for (let t = 0; t < 6; t++) {
    const c = new OffscreenCanvas(TILE, TILE);
    const g = c.getContext('2d')!;
    const img = g.createImageData(TILE, TILE);
    for (let i = 0; i < img.data.length; i += 4) {
      const grey = strength >= 1 ? -1 : 128 + Math.round((next() - 128) * strength);
      img.data[i] = grey < 0 ? next() : grey;
      img.data[i + 1] = grey < 0 ? next() : grey;
      img.data[i + 2] = grey < 0 ? next() : grey;
      img.data[i + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    tiles.push(c);
  }
  return tiles;
}

type Flat = Pick<OffscreenCanvas, 'getContext'> | HTMLCanvasElement;

/** The graphics card went away in the middle of a try: that ends the search, for what is found out meanwhile
 *  means nothing. */
class CutOff extends Error {
  /** It was the card's own encoder that was tried, so that may be what took the card away. */
  hardware = false;
  constructor() { super('the graphics card restarted'); }
}

/** Throws when the graphics card went away under a canvas. */
function stillThere(...canvases: Flat[]): void {
  for (const c of canvases) if ((c.getContext('2d') as OffscreenCanvasRenderingContext2D | null)?.isContextLost?.()) throw new CutOff();
}

/** A try has failed: throws CutOff when it was the graphics card that went away. The card's own encoder says
 *  that it failed a moment before the page hears of that. */
async function cutOff(err: unknown, hardware: boolean, canvas: Flat): Promise<void> {
  for (let looks = 0; !(err instanceof CutOff); looks++) {
    if (!hardware || looks > 2) return;
    if (looks) await pause(NEWS_MS / 2);
    try { stillThere(canvas); } catch (e) { err = e; }
  }
  err.hardware = hardware;
  throw err;
}

/**
 * Bits per second an encoder gives for `seconds` of pictures made of the tiles in a new order
 * every frame, the key frame at the start left out; null when it fails or frames are missing. Throws
 * CutOff.
 */
async function deliveredRate(config: VideoEncoderConfig, tiles: OffscreenCanvas[], seconds: number): Promise<number | null> {
  if (typeof OffscreenCanvas !== 'function') return null;
  const { width, height } = config;
  const fps = config.framerate ?? 30;
  const frames = Math.max(12, Math.round(seconds * fps));
  const canvas = new OffscreenCanvas(width, height);
  const g = canvas.getContext('2d');
  if (!g) return null;
  let bytes = 0, first = 0, count = 0;
  let failed = false;
  const enc = new VideoEncoder({
    output: (chunk) => { if (count++ === 0) first = chunk.byteLength; bytes += chunk.byteLength; },
    error: () => { failed = true; },
  });
  let seed = 7;
  const pick = (): number => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) >>> 16) % tiles.length;
  const check = () => { if (failed) throw new Error('the encoder failed'); stillThere(canvas, tiles[0]); };
  try {
    enc.configure(config);
    for (let i = 0; i < frames && !failed; i++) {
      for (let y = 0; y < height; y += TILE) for (let x = 0; x < width; x += TILE) g.drawImage(tiles[pick()], x, y);
      const frame = new VideoFrame(canvas, { timestamp: Math.round((i * 1e6) / fps), duration: Math.round(1e6 / fps) });
      try { enc.encode(frame, { keyFrame: i === 0 }); } finally { frame.close(); }
      await waitFor(() => enc.encodeQueueSize <= 4, () => dequeued(enc, LOOK_MS), () => count, TRY_MS, check);
    }
    await flushed(enc, () => count, TRY_MS, check);
    check();
    return count < frames ? null : ((bytes - first) * 8 * fps) / (frames - 1);
  } catch (e) {
    await cutOff(e, config.hardwareAcceleration === 'prefer-hardware', canvas);
    return null;
  } finally {
    if (enc.state !== 'closed') enc.close();
  }
}

/** Up to this frame rate the software encoder spends what it is asked to. */
const SOFTWARE_HONEST_FPS = 60;
const overspends = new Map<number, Promise<number>>();

/**
 * How many times the bit rate asked for the software encoder spends at a frame rate: 1 when it
 * keeps to the rate, null when that could not be measured this time. Measured once per frame rate on a 640 x 360 picture of faint noise, which
 * takes whatever rate it is given (about a quarter of a second). Chromium's encoder shares the
 * bits out as if there were at most 60 frames a second, which makes this 2 at 120 fps and 4 at
 * 240 fps; an encoder without that limit measures 1 and is left alone.
 */
export async function softwareOverspend(fps: number): Promise<number | null> {
  let p = overspends.get(fps);
  if (!p) {
    p = measureOverspend(fps);
    overspends.set(fps, p);
    // a try that went wrong is made again the next time
    p.catch(() => { overspends.delete(fps); });
  }
  return p.catch((err: unknown) => { if (err instanceof CutOff) throw err; return null; });
}

async function measureOverspend(fps: number): Promise<number> {
  const width = 640, height = 360, bitrate = 8e6;
  const config: VideoEncoderConfig = {
    codec: avcCodecString('high', avcLevel(width, height, fps, bitrate, 'high')),
    width, height, bitrate, framerate: fps,
    latencyMode: 'quality', bitrateMode: 'variable', hardwareAcceleration: 'prefer-software', avc: { format: 'avc' },
  };
  let supported = false;
  try { supported = !!(await VideoEncoder.isConfigSupported(config)).supported; } catch { supported = false; }
  if (!supported) return 1;
  const got = await deliveredRate(config, noiseTiles(0.1), 90 / fps);
  if (got === null) throw new Error('the encoder gave nothing');
  const over = got / bitrate;
  // within a quarter of the rate is keeping to it; more than the frame rate explains is not this
  if (over < 1.25) return 1;
  const most = fps / 30;
  if (over > most) console.warn(`[export] the software encoder spent ${over.toFixed(1)} times the bit rate asked for at ${fps} fps`);
  console.info(`[export] the software encoder spends ${over.toFixed(2)} times the bit rate asked for at ${fps} fps: asking for that much less`);
  return Math.min(over, most);
}

/** Encodes one black frame: some drivers report a configuration as supported and then fail. Returns
 *  an error message, or null when a key frame with an avcC came out. Throws CutOff. */
async function probe(config: VideoEncoderConfig): Promise<string | null> {
  const canvas = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(config.width, config.height) : Object.assign(document.createElement('canvas'), { width: config.width, height: config.height });
  const g = canvas.getContext('2d') as OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D | null;
  if (!g) return '2D canvas is not available';
  g.fillStyle = '#000';
  g.fillRect(0, 0, config.width, config.height);
  let error: string | null = null;
  let gotConfig = false;
  let chunks = 0;
  const enc = new VideoEncoder({
    output: (chunk, meta) => { chunks++; if (meta?.decoderConfig?.description && chunk.type === 'key') gotConfig = true; },
    error: (e) => { error ??= errorOf(e).message; },
  });
  try {
    enc.configure(config);
    const frame = new VideoFrame(canvas, { timestamp: 0 });
    try { enc.encode(frame, { keyFrame: true }); } finally { frame.close(); }
    await flushed(enc, () => chunks, TRY_MS, () => { if (error) throw new Error(error); stillThere(canvas); });
    if (error) return error;
    if (!chunks) return 'no output';
    if (!gotConfig) return 'no decoder configuration (avcC) in the output';
    return null;
  } catch (e) {
    await cutOff(e, config.hardwareAcceleration === 'prefer-hardware', canvas);
    return error ?? errorOf(e).message;
  } finally {
    if (enc.state !== 'closed') enc.close();
  }
}

// ------------------------------------------------------------------ what the encoder can do

/**
 * Whether this machine's H.264 encoder (hardware or software) takes a size at a frame rate, found
 * out with a real one-frame encode (pickH264). Hardware encoders stop at a level (often 5.1:
 * 3840 x 2160 at 30, 1920 x 1080 at 120) and the software encoder has its own limits, and neither can
 * be told from the size alone. `failed`: no encoder said no, but none got through its try either (the
 * graphics card restarted, no frame came in time); ask again later.
 */
export async function encoderOffers(width: number, height: number, fps: number): Promise<'yes' | 'no' | 'failed'> {
  const { choice, unsure } = await findOut(width, height, fps, 18, true);
  return choice ? 'yes' : unsure ? 'failed' : 'no';
}

// ------------------------------------------------------------------ video

export type VideoSampleHandler = (sample: Mp4Sample, avcC: Uint8Array | null, color: Mp4Color | null) => void;

export interface EncoderOptions {
  /** Index of the first picture (0 unless it goes on where another encoder ended). */
  first?: number;
  /** Called again and again while the encoder is waited for; what it throws ends the waiting. */
  check?: () => void;
  stallMs?: number;
}

/** The canvas as it is now, as frame `index` of a video with so many of them a second. */
export function frameOf(canvas: HTMLCanvasElement | OffscreenCanvas, index: number, fps: number): VideoFrame {
  return new VideoFrame(canvas, { timestamp: Math.round((index * 1e6) / fps), duration: Math.round(1e6 / fps) });
}

/** VideoEncoder for the export: frames by index, key frame every KEYFRAME_SECONDS, waits when the
 *  encoder queue is full so memory stays flat. Samples come out in decode order in track units, and are
 *  handed on when keep() is told that they are good. */
export class H264Encoder {
  readonly first: number;
  readonly hardware: boolean;
  private enc: VideoEncoder;
  private fps: number;
  private timescale: number;
  private gop: number;
  private level: number;
  private check: () => void;
  private stallMs: number;
  private failure: Error | null = null;
  private onSample: VideoSampleHandler;
  private inputs = 0;
  /** encoded frames that came out */
  outputs = 0;
  /** ... and how many of them were handed on */
  kept = 0;
  private held: Parameters<VideoSampleHandler>[] = [];
  keyFrames = 0;
  /** Every frame came out right after the one before it. Then `first + kept` is the first one that is
   *  still missing. */
  inOrder = true;

  constructor(choice: H264Choice, fps: number, timescale: number, onSample: VideoSampleHandler, opts: EncoderOptions = {}) {
    this.first = opts.first ?? 0;
    this.hardware = choice.hardware;
    this.check = opts.check ?? (() => {});
    this.stallMs = opts.stallMs ?? STALL_MS;
    this.fps = fps;
    this.timescale = timescale;
    this.gop = Math.max(1, Math.round(KEYFRAME_SECONDS * fps));
    this.level = choice.level;
    this.onSample = onSample;
    this.enc = new VideoEncoder({
      output: (chunk, meta) => this.output(chunk, meta),
      error: (e) => this.fail(e),
    });
    try { this.enc.configure(choice.config); } catch (e) { throw this.fail(e); }
  }

  /** The encoder's error, if it failed. */
  get error(): Error | null { return this.failure; }
  /** It has failed by not answering any more. */
  silent = false;

  private fail(e: unknown): Error {
    return (this.failure ??= new EncoderError(`The video encoder failed: ${errorOf(e).message}`));
  }

  /** The canvas as it is now, as frame `index`. */
  picture(canvas: HTMLCanvasElement | OffscreenCanvas, index: number): VideoFrame { return frameOf(canvas, index, this.fps); }

  /** Encodes a frame and closes it; resolves when the encoder can take another one. */
  async encode(frame: VideoFrame, index: number): Promise<void> {
    try {
      if (this.failure) throw this.failure;
      this.inputs++;
      this.enc.encode(frame, { keyFrame: index === this.first || index % this.gop === 0 });
    } catch (e) {
      throw this.fail(e);
    } finally {
      frame.close();
    }
    await this.wait(() => this.enc.encodeQueueSize <= MAX_VIDEO_QUEUE && this.inputs - this.outputs <= MAX_INSIDE, () => dequeued(this.enc, LOOK_MS));
  }

  /** Resolves when every frame has come out. */
  async flush(): Promise<void> {
    if (this.failure) throw this.failure;
    let over = false;
    const end = this.enc.flush().catch((e: unknown) => { this.fail(e); }).then(() => { over = true; });
    await this.wait(() => over, () => Promise.race([end, pause(LOOK_MS)]));
  }

  /** The first `count` frames that came out are good: hands them on. */
  keep(count: number): void {
    while (this.kept < count) {
      this.kept++;
      this.onSample(...this.held.shift()!);
    }
  }

  private async wait(done: () => boolean, next: () => Promise<unknown>): Promise<void> {
    const alive = () => { if (this.failure) throw this.failure; };
    await waitFor(done, next, () => this.outputs, this.stallMs, () => { alive(); this.check(); }, (e) => { this.silent = true; return this.fail(e); });
    alive();
  }

  close(): void {
    if (this.enc.state !== 'closed') {
      try { this.enc.close(); } catch { /* already closed */ }
    }
  }

  private output(chunk: EncodedVideoChunk, meta?: EncodedVideoChunkMetadata): void {
    try {
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      const dc = meta?.decoderConfig;
      // an encoder may write a lower level than the stream needs (see the top of this file)
      const avcC = dc?.description ? raiseAvcLevel(copyBytes(dc.description), this.level) : null;
      const color = dc ? colorCodes(dc.colorSpace) : null;
      const key = chunk.type === 'key';
      if (Math.round((chunk.timestamp * this.fps) / 1e6) !== this.first + this.outputs) this.inOrder = false;
      this.outputs++;
      if (key) this.keyFrames++;
      this.held.push([{
        data,
        pts: toUnits(chunk.timestamp, this.timescale),
        duration: chunk.duration !== null && chunk.duration > 0 ? toUnits(chunk.duration, this.timescale) : undefined,
        key,
      }, avcC, color]);
    } catch (e) {
      this.failure ??= errorOf(e);
    }
  }
}

// ------------------------------------------------------------------ audio

export async function aacSupported(sampleRate: number, channels: number, bitrate = AAC_BITRATE): Promise<boolean> {
  if (typeof AudioEncoder !== 'function' || typeof AudioData !== 'function') return false;
  try {
    return !!(await AudioEncoder.isConfigSupported({ codec: 'mp4a.40.2', sampleRate, numberOfChannels: channels, bitrate })).supported;
  } catch {
    return false;
  }
}

/** Encodes the whole buffer to AAC-LC. The encoded sound is small (192 kbit/s), so it is kept in
 *  memory and interleaved with the video while the file is written. */
export async function encodeAac(buffer: AudioBuffer, bitrate = AAC_BITRATE, signal?: AbortSignal): Promise<EncodedAudio> {
  const rate = buffer.sampleRate;
  const channels = Math.min(2, buffer.numberOfChannels);
  const samples: Mp4Sample[] = [];
  let description: Uint8Array | null = null;
  let failure: Error | null = null;
  const failed = (e: unknown): Error => new Error(`The sound encoder failed: ${errorOf(e).message}`);
  const enc = new AudioEncoder({
    output: (chunk, meta) => {
      try {
        const data = new Uint8Array(chunk.byteLength);
        chunk.copyTo(data);
        if (!description && meta?.decoderConfig?.description) description = copyBytes(meta.decoderConfig.description);
        samples.push({
          data,
          pts: toUnits(chunk.timestamp, rate),
          duration: chunk.duration ? toUnits(chunk.duration, rate) : 1024,
          key: true,
        });
      } catch (e) {
        failure ??= errorOf(e);
      }
    },
    error: (e) => { failure ??= errorOf(e); },
  });
  const check = () => { throwIfAborted(signal); if (failure) throw failure; };
  try {
    enc.configure({ codec: 'mp4a.40.2', sampleRate: rate, numberOfChannels: channels, bitrate });
    const data = Array.from({ length: channels }, (_, c) => buffer.getChannelData(c));
    const block = 16 * 1024;
    for (let s = 0; s < buffer.length; s += block) {
      check();
      const n = Math.min(block, buffer.length - s);
      const planar = new Float32Array(n * channels);
      for (let c = 0; c < channels; c++) planar.set(data[c].subarray(s, s + n), c * n);
      const ad = new AudioData({ format: 'f32-planar', sampleRate: rate, numberOfFrames: n, numberOfChannels: channels, timestamp: Math.round((s * 1e6) / rate), data: planar });
      try { enc.encode(ad); } finally { ad.close(); }
      await waitFor(() => enc.encodeQueueSize <= 8, () => dequeued(enc, LOOK_MS), () => samples.length, STALL_MS, check);
    }
    await flushed(enc, () => samples.length, STALL_MS, check);
    check();
  } catch (e) {
    throwIfAborted(signal);
    throw failed(failure ?? e);
  } finally {
    if (enc.state !== 'closed') enc.close();
  }
  if (!description) throw failed('it gave no AudioSpecificConfig');
  if (!samples.length) throw failed('it gave no data');
  // media time starts at the first encoded frame; the measured delay says how much of it to skip
  const first = samples[0].pts;
  for (const x of samples) x.pts -= first;
  const priming = await untilAborted(aacDelay(rate, channels, bitrate), signal);
  return { samples, description, sampleRate: rate, channels, length: buffer.length, priming };
}

// ------------------------------------------------------------------ sound level after AAC

/** Decoded sound beyond this is clipped by a player. */
const AAC_CEILING = 1;
/** Peak the sound is brought down to where the decoded sound went over. */
const AAC_TARGET = 0.95;
/** Encodes at most this many times: the first one and the corrections. */
const AAC_PASSES = 4;

/** A sample position of the input where the decoded sound went over, and its decoded peak. */
export interface AacOver { at: number; peak: number }

/**
 * encodeAac, then the result is decoded once: AAC can go past full scale in loud, dense passages
 * (gunfire) although the mix stays below it, and players clip those samples. Where the decoded
 * sound went over, the mix is turned down around that spot (applyLimiterGain) and encoded again,
 * at most AAC_PASSES times in all. Changes the buffer's samples. Without AudioDecoder, or when the
 * check fails, the encode is used as it is.
 */
export async function encodeAacLimited(buffer: AudioBuffer, bitrate = AAC_BITRATE, signal?: AbortSignal): Promise<EncodedAudio & { overs: number; passes: number }> {
  let enc = await encodeAac(buffer, bitrate, signal);
  if (typeof AudioDecoder !== 'function') return { ...enc, overs: 0, passes: 1 };
  let passes = 1;
  try {
    for (;;) {
      const overs = await decodedOvers(enc, AAC_CEILING, signal);
      if (!overs.length || passes >= AAC_PASSES) return { ...enc, overs: overs.length, passes };
      const channels = Array.from({ length: enc.channels }, (_, c) => buffer.getChannelData(c));
      applyLimiterGain(channels, overs, buffer.sampleRate, AAC_TARGET);
      enc = await encodeAac(buffer, bitrate, signal);
      passes++;
    }
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') throw err;
    console.warn('[export] the encoded sound could not be checked; using it as it is', err);
    return { ...enc, overs: -1, passes };
  }
}

/** Decodes `enc` and returns the input positions (decoded position less the encoder delay) where
 *  any channel goes beyond `ceiling`, with the highest channel's value there. */
async function decodedOvers(enc: EncodedAudio, ceiling: number, signal?: AbortSignal): Promise<AacOver[]> {
  const overs: AacOver[] = [];
  let failure: Error | null = null;
  let pos = 0;
  const planes: Float32Array[] = [];
  const dec = new AudioDecoder({
    output: (ad) => {
      try {
        const n = ad.numberOfFrames, ch = Math.min(ad.numberOfChannels, enc.channels);
        for (let c = 0; c < ch; c++) {
          if (!planes[c] || planes[c].length < n) planes[c] = new Float32Array(n);
          ad.copyTo(planes[c], { planeIndex: c, format: 'f32-planar' });
        }
        for (let i = 0; i < n; i++) {
          let peak = 0;
          for (let c = 0; c < ch; c++) { const v = Math.abs(planes[c][i]); if (v > peak) peak = v; }
          if (peak > ceiling) overs.push({ at: pos + i - enc.priming, peak });
        }
        pos += n;
      } catch (e) {
        failure ??= errorOf(e);
      } finally {
        ad.close();
      }
    },
    error: (e) => { failure ??= new Error(`The sound decoder failed: ${errorOf(e).message}`); },
  });
  const check = () => { throwIfAborted(signal); if (failure) throw failure; };
  try {
    dec.configure({ codec: 'mp4a.40.2', sampleRate: enc.sampleRate, numberOfChannels: enc.channels, description: enc.description as Uint8Array<ArrayBuffer> });
    for (const s of enc.samples) {
      check();
      dec.decode(new EncodedAudioChunk({ type: 'key', timestamp: Math.round((s.pts * 1e6) / enc.sampleRate), data: s.data as Uint8Array<ArrayBuffer> }));
      await waitFor(() => dec.decodeQueueSize <= 32, () => dequeued(dec, LOOK_MS), () => pos, STALL_MS, check);
    }
    await flushed(dec, () => pos, STALL_MS, check);
    check();
  } finally {
    if (dec.state !== 'closed') dec.close();
  }
  return overs;
}

/**
 * Turns the samples down around each over so its peak becomes `target`: the gain needed there is
 * held for 10 ms either side, recovers towards 1 with a 40 ms time constant after that, and is
 * smoothed by a 10 ms moving average (narrower than the hold, so every over still gets its gain).
 * Only the stretches around overs are touched. Returns the lowest gain used (1: none).
 */
export function applyLimiterGain(channels: Float32Array[], overs: AacOver[], rate: number, target: number): number {
  const n = channels[0]?.length ?? 0;
  const hold = Math.round(rate * 0.010);
  const smooth = Math.round(rate * 0.005);
  const tau = rate * 0.040;
  const decay = Math.exp(-1 / tau);
  const tail = Math.ceil(tau * Math.log(1e4));   // until the gain is within 1e-4 of 1
  const list = overs.filter((o) => o.at >= 0 && o.at < n && o.peak > target).sort((a, b) => a.at - b.at);
  let lowest = 1;
  for (let i = 0; i < list.length;) {
    // overs whose stretches touch are done together
    let j = i;
    while (j + 1 < list.length && list[j + 1].at - list[j].at <= 2 * hold + tail + 2 * smooth) j++;
    const a = Math.max(0, list[i].at - hold - smooth);
    const b = Math.min(n, list[j].at + hold + tail + smooth + 1);
    const len = b - a;
    const g = new Float32Array(len).fill(1);
    for (let k = i; k <= j; k++) {
      const need = target / list[k].peak;
      const from = Math.max(0, list[k].at - hold - a), to = Math.min(len - 1, list[k].at + hold - a);
      for (let x = from; x <= to; x++) if (need < g[x]) g[x] = need;
    }
    for (let x = 1; x < len; x++) {
      const r = 1 - (1 - g[x - 1]) * decay;
      if (r < g[x]) g[x] = r;
    }
    // moving average over 2 * smooth + 1 samples; outside the stretch the gain is 1, beyond the
    // ends of the sound it stays at the end value
    const at = (x: number) => (x < 0 ? (a === 0 ? g[0] : 1) : x >= len ? (b === n ? g[len - 1] : 1) : g[x]);
    const w = 2 * smooth + 1;
    let sum = 0;
    for (let x = -smooth; x <= smooth; x++) sum += at(x);
    for (let x = 0; x < len; x++) {
      const gain = sum / w;
      if (gain < 1) {
        for (const ch of channels) ch[a + x] *= gain;
        if (gain < lowest) lowest = gain;
      }
      sum += at(x + smooth + 1) - at(x - smooth);
    }
    i = j + 1;
  }
  return lowest;
}

const delays = new Map<string, Promise<number>>();

/** Encoder delay of this machine's AAC encoder in samples: a short tone burst is encoded and
 *  decoded again (AudioDecoder), and the decoded burst is found. Encoders differ (some trim their
 *  delay themselves, others report it in negative timestamps, others leave 1024 or 2112 samples),
 *  so it is measured once per page. 0 when it cannot be measured, and then it is tried again the next
 *  time. */
export async function aacDelay(sampleRate: number, channels: number, bitrate = AAC_BITRATE): Promise<number> {
  const key = `${sampleRate}/${channels}/${bitrate}`;
  let p = delays.get(key);
  if (!p) {
    p = measureAacDelay(sampleRate, channels, bitrate);
    delays.set(key, p);
    p.catch(() => { delays.delete(key); });
  }
  return p.catch((err: unknown) => {
    console.warn('[export] could not measure the AAC encoder delay; assuming none', err);
    return 0;
  });
}

async function measureAacDelay(sampleRate: number, channels: number, bitrate: number): Promise<number> {
  if (typeof AudioDecoder !== 'function') return 0;
  const length = Math.round(sampleRate * 0.5);
  const at = 8192 + 300;   // away from frame edges
  const burst = Math.round(sampleRate / 100);
  const input = new Float32Array(length);
  for (let i = 0; i < burst; i++) input[at + i] = 0.8 * Math.sin((2 * Math.PI * 1000 * (i + 0.25)) / sampleRate);
  const threshold = 0.1;
  const expected = input.findIndex((v) => Math.abs(v) > threshold);
  // encode
  const chunks: { data: Uint8Array; timestamp: number }[] = [];
  let description: Uint8Array | null = null;
  let failure: Error | null = null;
  const enc = new AudioEncoder({
    output: (chunk, meta) => {
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      chunks.push({ data, timestamp: chunk.timestamp });
      if (!description && meta?.decoderConfig?.description) description = copyBytes(meta.decoderConfig.description);
    },
    error: (e) => { failure ??= errorOf(e); },
  });
  try {
    enc.configure({ codec: 'mp4a.40.2', sampleRate, numberOfChannels: channels, bitrate });
    const planar = new Float32Array(length * channels);
    for (let c = 0; c < channels; c++) planar.set(input, c * length);
    const ad = new AudioData({ format: 'f32-planar', sampleRate, numberOfFrames: length, numberOfChannels: channels, timestamp: 0, data: planar });
    try { enc.encode(ad); } finally { ad.close(); }
    await flushed(enc, () => chunks.length, TRY_MS, () => { if (failure) throw failure; });
  } finally {
    if (enc.state !== 'closed') enc.close();
  }
  if (failure) throw failure;
  if (!description || !chunks.length) throw new Error('the encoder gave no output');
  // decode and find the burst in the decoded stream
  const decoded: Float32Array[] = [];
  const dec = new AudioDecoder({
    output: (ad) => {
      const d = new Float32Array(ad.numberOfFrames);
      try { ad.copyTo(d, { planeIndex: 0, format: 'f32-planar' }); } finally { ad.close(); }
      decoded.push(d);
    },
    error: (e) => { failure ??= errorOf(e); },
  });
  try {
    dec.configure({ codec: 'mp4a.40.2', sampleRate, numberOfChannels: channels, description: description as Uint8Array<ArrayBuffer> });
    for (const c of chunks) dec.decode(new EncodedAudioChunk({ type: 'key', timestamp: c.timestamp, data: c.data as Uint8Array<ArrayBuffer> }));
    await flushed(dec, () => decoded.length, TRY_MS, () => { if (failure) throw failure; });
  } finally {
    if (dec.state !== 'closed') dec.close();
  }
  if (failure) throw failure;
  let pos = 0;
  for (const d of decoded) {
    for (let i = 0; i < d.length; i++) {
      if (Math.abs(d[i]) > threshold) {
        const delay = pos + i - expected;
        if (delay < -2 || delay > 8192) throw new Error(`implausible delay ${delay}`);
        return Math.max(0, Math.abs(delay) <= 2 ? 0 : delay);
      }
    }
    pos += d.length;
  }
  throw new Error('the test tone was not found after decoding');
}
