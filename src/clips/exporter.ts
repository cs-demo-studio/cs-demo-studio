// Exporter: renders every output frame of a RenderJob through the same compositor as the preview
// (frames with motion blur or depth of field are averaged from all their samples) and makes the
// MP4 in the page. Video: WebCodecs VideoEncoder (H.264, hardware when the machine has it).
// Sound: the job's offline game sound mix encoded with AudioEncoder (AAC-LC 48 kHz stereo 192 kbit/s).
// ./mp4/mux.ts writes the MP4 and ./mp4/upload.ts streams it to the local server as it is made,
// which writes it into StudioConfig.outputDir, so long videos do not sit in memory.
//
// In this order: is there a 3D view, room on the disk (the video folder is looked into on the way), an
// encoder, the file, the sound, the pictures (./pictures.ts), the end of the file. So whatever can be
// known at once is said at once, not after the sound was mixed or the video was drawn.
//
// What can go wrong on the way, and does not cost the video:
//   - the graphics card goes away and comes back: ./pictures.ts goes on;
//   - its encoder fails or stops answering: the video is made again, once, with the processor, and the
//     card's encoder is not used again until the program is started again;
//   - the sound encoder fails: once more.
// Anything else (a full disk, a card that does not come back) ends the export at once.
//
// No AAC encoder in the page (Windows editions with an N): ffmpeg on the server when
// it says it has one, else the video is made in the page without sound and the result says why.
// Fallback (no H.264 encoder in the page, or a server API without the file routes): JPEG frames
// and a WAV go to ffmpeg on the server, as before; the installed program ships no ffmpeg, so a
// server that says it has none fails at once with a plain message. For tests, sessionStorage
// (this tab only) "kzds.exportMethod" = "ffmpeg" forces the fallback, "software" skips the
// hardware encoder, "noaac" acts as if there were no AAC encoder.
import type { AppContext, AudioRenderPlan, ServerApiClient } from '../contract/modules.ts';
import type { RenderJob } from '../highlights/types.ts';
import { encodeWav } from '../audio/wav.ts';
import { buildAudioPlan } from './audioplan.ts';
import { Card, CARD_AWAY_MESSAGE, CARD_GONE_MESSAGE, CardLost, NEWS_MS } from './card.ts';
import { createJobSource, type JobSource } from './compositor.ts';
import { AAC_BITRATE, SILENT_AAC, videoTimescale } from './mp4/codec.ts';
import { Mp4Muxer, estimateMoovBytes, type Mp4Summary } from './mp4/mux.ts';
import { UploadSink } from './mp4/upload.ts';
import { EncoderError, H264Encoder, aacSupported, encodeAacLimited, forgetEncoders, leaveHardware, pickH264, type EncodedAudio, type H264Choice } from './mp4/webcodecs.ts';
import { enoughRoom, expectedBytes, roomText } from './output.ts';
import { encodePictures, StartOver } from './pictures.ts';
import { planJob } from './plan.ts';
import { abortError, pause, throwIfAborted, turn, untilAborted } from './wait.ts';

export interface ExportResult {
  file: string;
  frames: number;
  /** wall-clock seconds the export took */
  seconds: number;
  /** output frames rendered and encoded per wall-clock second */
  fps: number;
  /** false when the video was exported without game sound */
  sound: boolean;
  /** how the video was encoded, e.g. "H.264 High 4.2 (avc1.64002A), hardware, 20.0 Mbit/s" or "ffmpeg" */
  encoder: string;
  /** how large the file is; missing when ffmpeg made it */
  bytes?: number;
  /** one line for the player when something is missing from the video (e.g. why it has no sound) */
  note?: string;
}

export interface ExportExtras {
  /** Called after each frame is drawn (e.g. to show it small in the progress dialog). */
  onFrame?: (canvas: HTMLCanvasElement, index: number) => void;
  /** The disk has less room than the video needs, or hardly more: true to go on all the same. Without it
   *  (the render queue, where nobody is there to answer) a video that should just fit is made, and one that
   *  should not fails with that text. */
  askRoom?: (text: string) => Promise<boolean>;
  /** Other words for how far the pictures are: how many are done, of how many, and how many seconds the rest takes. */
  frameText?: (done: number, frames: number, secondsLeft: number) => string;
  /** The video goes to a web site. Its index is in front of the pictures whatever the encoder does, it does not say when it
   *  was made, and without sound it has a silent track, because the site wants one. */
  forSite?: boolean;
  /** Only this part of the video (seconds), and without sound: what the lists of that site play of it. */
  part?: { from: number; seconds: number };
  /** Shorter waits, for the tests: for the graphics card to come back, for an encoder to answer. */
  waits?: { backMs?: number; stallMs?: number };
}

/** Sample rate of the exported sound (AAC). */
const AUDIO_RATE = 48000;

/** Lines that go with a finished video when something is missing from it. */
const NO_AAC = 'No sound: this PC has no sound encoder the program can use. That is so on Windows editions with an N in their name, also with the Media Feature Pack.';
export const NO_AAC_NOTE = `${NO_AAC} With ffmpeg installed the video gets its sound.`;
export const NO_SOUND_NOTE = 'No sound: the sounds of this demo could not be loaded.';
export const NO_MAP_NOTE = 'The map is missing in the picture: it could not be loaded.';
/** ... and when it was made in another way than planned. */
export const PROCESSOR_NOTE = 'The graphics card stopped encoding, so the processor made this video. The graphics card is not used for encoding again until you start the program again.';
/** Under the progress of that second try. */
const PROCESSOR_LINE = 'The graphics card stopped encoding. Starting again with the processor.';
const AGAIN_LINE = 'The graphics card restarted, and the video starts again from the beginning.';
const WAITING = 'Waiting for the graphics card...';
const NO_ENCODER_MESSAGE = 'This PC has no video encoder the program can use, so the video cannot be made. Start the program again; if that does not help, a driver update for the graphics card may.';
const NO_FFMPEG_MESSAGE = 'ffmpeg could not be started, so the video cannot be made.';
const TRY_AGAIN = 'Try again; if it happens again, a driver update may help.';
/** Encoded bytes allowed to wait for the server before rendering pauses. */
const MAX_UNSENT_BYTES = 48 * 1024 * 1024;
/** The server gives up an export it hears nothing of for ten minutes; a slow one says that it is there. */
const ALIVE_MS = 60_000;
/** How long Cancel waits for the server to delete the file; it does that also without being waited for. */
const CANCEL_MS = 5_000;
/** An export that takes longer than this for its last step is waiting for another program (server/finished.ts). */
const NAME_MS = 2_000;
/** Tries at one video: the first, one after the graphics card restarted, one with the processor. */
const MAX_ATTEMPTS = 3;
/** How often the graphics card may go away while an encoder is looked for. */
const PICK_ROUNDS = 4;

/** A file name the server can use on Windows (no reserved characters). */
export function exportFileName(job: RenderJob): string {
  const base = (job.name || 'highlights').replace(/[<>:"/\\|?*\u0000-\u001f]+/g, '_').replace(/\s+/g, ' ').trim();
  return base.slice(0, 120) || 'highlights';
}

/** What the pictures of a job are drawn with and on. */
interface Studio {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  card: Card;
  source: JobSource;
  dispose(): void;
}

function openStudio(job: RenderJob, app: AppContext, { part, waits }: ExportExtras): Studio {
  const canvas = document.createElement('canvas');
  // 4:2:0 H.264 needs even sizes
  canvas.width = job.output.width & ~1;
  canvas.height = job.output.height & ~1;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('2D canvas is not available');
  const card = new Card(app.viewer, canvas, { flat: () => ctx.isContextLost?.() === true || source.lost, backMs: waits?.backMs });
  // the same app, but its viewer notices when the graphics card goes away in the middle of a picture
  const source = createJobSource(job, Object.create(app, { viewer: { value: card.viewer } }) as AppContext, { pixelRatio: 1, blend: () => 'full' });
  return { canvas, ctx, card, source: part ? partOf(source, part) : source, dispose() { source.dispose(); card.dispose(); } };
}

/** The same pictures, but only those of a part of the video. */
function partOf(source: JobSource, { from, seconds }: { from: number; seconds: number }): JobSource {
  return Object.create(source, {
    duration: { value: seconds },
    draw: { value: (ctx: CanvasRenderingContext2D, width: number, height: number, t: number) => source.draw(ctx, width, height, from + t) },
    lost: { get: () => source.lost },
  }) as JobSource;
}

/** The frames come from the open demo: stop when another demo was opened since the export began. */
function checkDemo(app: AppContext, tl: AppContext['timeline']): void {
  if (app.timeline !== tl) throw new Error('Another demo was opened during the export.');
}

export function formatEta(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '';
  const s = Math.round(seconds);
  return s >= 60 ? `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s` : `${s} s`;
}

type FileApi = Required<Pick<ServerApiClient, 'exportFileBegin' | 'exportFileAppend' | 'exportFileWrite' | 'exportFileFinish' | 'exportFileCancel'>> & Pick<ServerApiClient, 'exportFileAlive'>;

function fileApi(api: ServerApiClient): FileApi | null {
  const a = api as Partial<FileApi>;
  if (!a.exportFileBegin || !a.exportFileAppend || !a.exportFileWrite || !a.exportFileFinish || !a.exportFileCancel) return null;
  return {
    exportFileBegin: a.exportFileBegin.bind(api),
    exportFileAppend: a.exportFileAppend.bind(api),
    exportFileWrite: a.exportFileWrite.bind(api),
    exportFileFinish: a.exportFileFinish.bind(api),
    exportFileCancel: a.exportFileCancel.bind(api),
    exportFileAlive: a.exportFileAlive?.bind(api),
  };
}

function forcedMethod(): string | null {
  try { return sessionStorage.getItem('kzds.exportMethod'); } catch { return null; }
}

/** Whether the server can run ffmpeg: true / false, or null when the server API cannot tell. */
async function serverFfmpeg(api: ServerApiClient): Promise<boolean | null> {
  if (typeof api.ffmpegAvailable !== 'function') return null;
  try { return await api.ffmpegAvailable(); } catch (err) { console.warn('[clips] could not ask the server about ffmpeg', err); return null; }
}

/** Exports running in this page. */
let running = 0;

/** Counts `work` as an export for as long as it takes: a video, or demo files that are cut. */
export async function asExport<T>(work: () => Promise<T>): Promise<T> {
  running++;
  try { return await work(); } finally { running--; }
}

/** True while an export is running. It needs the open demo, and a restart for an update would lose it. */
export function exportRunning(): boolean {
  return running > 0;
}

export function exportJob(
  job: RenderJob,
  app: AppContext,
  onProgress: (fraction: number, label: string) => void,
  signal?: AbortSignal,
  extras: ExportExtras = {},
): Promise<ExportResult> {
  return asExport(() => exportWithBestMethod(job, app, onProgress, signal, extras));
}

async function exportWithBestMethod(
  job: RenderJob,
  app: AppContext,
  onProgress: (fraction: number, label: string) => void,
  signal: AbortSignal | undefined,
  extras: ExportExtras,
): Promise<ExportResult> {
  if (!app.timeline) throw new Error('Open the demo of this clip before exporting it.');
  throwIfAborted(signal);
  const seconds = extras.part?.seconds ?? planJob(job).duration;
  if (!(seconds > 0)) throw new Error('There is nothing to export: every clip is empty.');
  // (the program goes on without a 3D view: a video of it would be black)
  if (app.viewer.standIn) throw new Error(CARD_AWAY_MESSAGE);
  onProgress(0, 'Looking into the video folder');
  await checkRoom(job, seconds, app.api, signal, extras);
  const studio = openStudio(job, app, extras);
  try {
    return await exportInStudio(studio, job, app, onProgress, signal, extras);
  } finally {
    studio.dispose();
  }
}

async function exportInStudio(
  studio: Studio,
  job: RenderJob,
  app: AppContext,
  onProgress: (fraction: number, label: string) => void,
  signal: AbortSignal | undefined,
  extras: ExportExtras,
): Promise<ExportResult> {
  const { card } = studio, { width, height } = studio.canvas;
  const api = fileApi(app.api);
  const forced = forcedMethod();
  let noH264 = false;
  if (api && forced !== 'ffmpeg') {
    const pick: PickEncoder = async (say, hardware) => {
      for (let round = 1; ; round++) {
        if (round > PICK_ROUNDS) throw new Error(CARD_GONE_MESSAGE);
        if (card.gone) {
          say(WAITING);
          await card.back(signal);
        }
        say('Starting the encoder');
        const choice = await untilAborted(pickH264(width, height, job.output.fps, job.output.crf, hardware && forced !== 'software'), signal);
        // (what an encoder did in its try while the graphics card went away says nothing)
        if (!card.gone && (choice || !(await card.goes(NEWS_MS)))) return choice;
        forgetEncoders();
      }
    };
    const choice = await pick((label) => onProgress(0, label), true);
    if (extras.part) {
      if (!choice) throw new Error(NO_ENCODER_MESSAGE);
      return exportInPage(studio, job, app, api, choice, pick, onProgress, signal, extras, false);
    }
    const aacOk = !app.audio || (forced !== 'noaac' && await untilAborted(aacSupported(AUDIO_RATE, 2), signal));
    if (choice && aacOk) return exportInPage(studio, job, app, api, choice, pick, onProgress, signal, extras, true);
    const ffmpeg = await untilAborted(serverFfmpeg(app.api), signal);
    if (choice) {
      // H.264 but no AAC: ffmpeg keeps the sound, but only use it when the server has one
      if (ffmpeg === true) {
        console.warn('[clips] no AAC encoder in this page: exporting through ffmpeg on the server');
        return exportWithFfmpeg(studio, job, app, onProgress, signal, extras);
      }
      console.warn('[clips] no AAC encoder in this page and no ffmpeg: exporting the video without sound');
      return exportInPage(studio, job, app, api, choice, pick, onProgress, signal, extras, false);
    }
    noH264 = true;
    if (ffmpeg === false) throw new Error(await whyNoEncoder(job.output, signal));
    console.warn('[clips] no H.264 encoder in this page: exporting through ffmpeg on the server');
  }
  try {
    return await exportWithFfmpeg(studio, job, app, onProgress, signal, extras);
  } catch (err) {
    // the server reports a missing ffmpeg when the first frame arrives
    if (/ffmpeg could not start|ENOENT/i.test(String((err as Error)?.message ?? err))) throw new Error(noH264 ? await whyNoEncoder(job.output, signal) : NO_FFMPEG_MESSAGE);
    throw err;
  }
}

/** No encoder takes this format: is it the format, or is there no encoder at all? */
async function whyNoEncoder(o: RenderJob['output'], signal: AbortSignal | undefined): Promise<string> {
  const any = await untilAborted(pickH264(1280, 720, 30), signal);
  return any ? `This PC's video encoder cannot make ${o.width} x ${o.height} at ${o.fps} frames a second. Pick a smaller size or frame rate.` : NO_ENCODER_MESSAGE;
}

/** Asks the server about the video folder before anything is made: a folder that is not there ends the
 *  export with its reason, too little room is asked about. */
async function checkRoom(job: RenderJob, seconds: number, api: ServerApiClient, signal: AbortSignal | undefined, extras: ExportExtras): Promise<void> {
  if (typeof api.exportRoom !== 'function') return;
  const { free, disk } = await untilAborted(api.exportRoom(), signal);
  const { askRoom } = extras, needed = expectedBytes(job.output, seconds);
  if (free === null || (askRoom ? enoughRoom(needed, free) : needed <= free)) return;
  const text = roomText(needed, free, disk);
  if (!askRoom) throw new Error(text);
  if (!(await askRoom(text))) throw abortError();
}

// ------------------------------------------------------------------ sound mix

/** Wall-clock cost of the last exports, to give the sound mix a fair share of the progress bar. */
interface ExportCosts {
  /** seconds of mixing (sound loading included) per second of video */
  mixPerSecond: number;
  /** seconds of rendering + encoding per frame and megapixel */
  framePerMpx: number;
}

const COSTS_KEY = 'kzds.exportCosts';
// measured on the development PC with the HLTV test demo: videos of 28-117 s mixed in 0.009-0.016 s
// per second of video (game sounds already loaded, loading them took 22 ms), and 843 frames of
// 1280x720 took 5.1 s
const DEFAULT_COSTS: ExportCosts = { mixPerSecond: 0.02, framePerMpx: 0.009 };

function loadCosts(): ExportCosts {
  try {
    const c = JSON.parse(localStorage.getItem(COSTS_KEY) ?? 'null') as Partial<ExportCosts> | null;
    const ok = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;
    return { mixPerSecond: ok(c?.mixPerSecond) ? c.mixPerSecond : DEFAULT_COSTS.mixPerSecond, framePerMpx: ok(c?.framePerMpx) ? c.framePerMpx : DEFAULT_COSTS.framePerMpx };
  } catch {
    return { ...DEFAULT_COSTS };
  }
}

/** Remember the measured costs (half the old value, half the new one). */
function rememberCosts(measured: Partial<ExportCosts>): void {
  const c = loadCosts();
  const blend = (old: number, v: number | undefined) => (v !== undefined && Number.isFinite(v) && v > 0 ? old * 0.5 + v * 0.5 : old);
  const next: ExportCosts = { mixPerSecond: blend(c.mixPerSecond, measured.mixPerSecond), framePerMpx: blend(c.framePerMpx, measured.framePerMpx) };
  try { localStorage.setItem(COSTS_KEY, JSON.stringify(next)); } catch { /* storage off */ }
}

/** Share of the progress bar for the sound (mix + encode) before the frames: its expected time
 *  over the expected time of the whole export. */
function soundShare(seconds: number, frames: number, width: number, height: number): number {
  const c = loadCosts();
  const mix = c.mixPerSecond * seconds;
  const video = c.framePerMpx * frames * ((width * height) / 1e6);
  const share = mix / Math.max(1e-6, mix + video);
  return Math.min(0.6, Math.max(0.03, Number.isFinite(share) ? share : 0.1));
}

function secondsText(ms: number): string {
  const s = Math.floor(ms / 1000);
  return s >= 60 ? `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s` : `${s} s`;
}

/**
 * The offline mix of the video's sound. `report` gets 0..1 of this step and a label: loading the
 * game sounds (first export only), then mixing with the mixer's own progress when it gives one,
 * else an estimate from earlier exports. The label always shows the time spent so far.
 * Cancel returns at once.
 */
async function mixSound(app: AppContext, plan: AudioRenderPlan, signal: AbortSignal | undefined, report: (f: number, label: string) => void): Promise<{ buffer: AudioBuffer; seconds: number }> {
  const audio = app.audio!;
  const t0 = performance.now();
  const est = Math.max(0.5, loadCosts().mixPerSecond * plan.duration);
  let loading = true;
  let loadFrac = 0;
  let mixFrac: number | null = null;
  let mixStart = 0;
  const LOAD_PART = 0.2;
  const update = () => {
    const elapsed = secondsText(performance.now() - t0);
    if (loading) {
      report(LOAD_PART * loadFrac, `Loading the game sounds · ${Math.round(loadFrac * 100)}% · ${elapsed}`);
      return;
    }
    if (mixFrac !== null) {
      report(LOAD_PART + (1 - LOAD_PART) * mixFrac, `Mixing the sound · ${Math.round(mixFrac * 100)}% · ${elapsed}`);
    } else {
      // no progress from the mixer: fill towards the expected time, never to the end
      const guess = Math.min(0.9, (performance.now() - mixStart) / 1000 / est);
      report(LOAD_PART + (1 - LOAD_PART) * guess, `Mixing the sound · ${elapsed}`);
    }
  };
  const timer = setInterval(update, 250);
  try {
    update();
    await untilAborted(audio.preload((f) => { loadFrac = Math.min(1, Math.max(0, f)); }), signal);
    loading = false;
    mixStart = performance.now();
    update();
    const buffer = await untilAborted(audio.renderOffline(plan, {
      signal,
      onProgress: (f) => { if (Number.isFinite(f)) mixFrac = Math.min(1, Math.max(mixFrac ?? 0, f)); },
    }), signal);
    if (signal?.aborted) throw abortError();
    return { buffer, seconds: (performance.now() - t0) / 1000 };
  } finally {
    clearInterval(timer);
  }
}

// ------------------------------------------------------------------ in the page (WebCodecs)

/** The video file on the server while it is being made. */
interface OpenFile {
  sink: UploadSink;
  /** Its last byte is written: gives it its name. */
  finish(): Promise<{ file: string; note?: string }>;
  /** Stops writing and has the file deleted. */
  drop(): Promise<void>;
}

async function openFile(api: FileApi, name: string, info: string, signal: AbortSignal | undefined): Promise<OpenFile> {
  const begin = api.exportFileBegin({ name, info });
  const cancel = (id: string): Promise<void> => api.exportFileCancel(id).catch((err: unknown) => { console.warn('[clips] export cancel failed', err); });
  let id: string;
  try { ({ id } = await untilAborted(begin, signal)); } catch (err) {
    // the answer may still come, with a file nobody wants any more
    void begin.then((b) => cancel(b.id), () => {});
    throw err;
  }
  const alive = setInterval(() => { api.exportFileAlive?.(id).catch(() => { /* the next write says why */ }); }, ALIVE_MS);
  const sink = new UploadSink({
    append: (at, data) => api.exportFileAppend(id, at, data),
    write: (at, data) => api.exportFileWrite(id, at, data),
  });
  return {
    sink,
    async finish() {
      clearInterval(alive);
      // the video is complete. Cancel cannot take it back any more, only the waiting for its name
      const hurry = () => { void cancel(id); };
      signal?.addEventListener('abort', hurry, { once: true });
      try {
        const done = api.exportFileFinish(id);
        if (signal?.aborted) hurry();
        return await done;
      } finally { signal?.removeEventListener('abort', hurry); }
    },
    async drop() {
      clearInterval(alive);
      sink.abort();
      await Promise.race([cancel(id), pause(CANCEL_MS)]);
    },
  };
}

/** Finds out which encoder to use, with a graphics card that is there; `say` shows what it is at. `hardware`
 *  false: the processor's. */
type PickEncoder = (say: (label: string) => void, hardware: boolean) => Promise<H264Choice | null>;

/** One try at a video. */
interface Attempt {
  choice: H264Choice;
  audio: EncodedAudio | null;
  say(fraction: number, label: string): void;
}

async function exportInPage(
  { canvas, ctx, card, source }: Studio,
  job: RenderJob,
  app: AppContext,
  api: FileApi,
  firstChoice: H264Choice,
  pick: PickEncoder,
  onProgress: (fraction: number, label: string) => void,
  signal: AbortSignal | undefined,
  extras: ExportExtras,
  /** false: the page has no AAC encoder, the video is made without sound */
  withSound: boolean,
): Promise<ExportResult> {
  const tl = app.timeline!;
  const { fps } = job.output;
  const { width, height } = canvas;
  const t0 = performance.now();
  const frames = Math.max(1, Math.round(source.duration * fps));
  // The sound gets the share of the bar its time is expected to take (from earlier exports).
  const share = app.audio && withSound ? soundShare(source.duration, frames, width, height) : 0.01;
  const p0 = share, p1 = 0.98;
  let mixSeconds: number | undefined;

  const makeSound = async (): Promise<EncodedAudio> => {
    checkDemo(app, tl);
    const plan = buildAudioPlan(job, source.plan, tl, AUDIO_RATE);
    const mixed = await mixSound(app, plan, signal, (f, label) => onProgress(share * 0.92 * f, label));
    mixSeconds = mixed.seconds;
    for (let tries = 1; ; tries++) {
      onProgress(share * 0.92, 'Encoding the sound');
      try {
        const encoded = await encodeAacLimited(mixed.buffer, AAC_BITRATE, signal);
        if (encoded.passes > 1 || encoded.overs) console.info(`[clips] sound encoded ${encoded.passes} time${encoded.passes === 1 ? '' : 's'} to keep it below full scale; ${encoded.overs < 0 ? 'not checked' : `${encoded.overs} decoded samples over`}`);
        return encoded;
      } catch (err) {
        throwIfAborted(signal);
        // the graphics card may have restarted: that ends the sound encoder too
        if (tries >= 2) throw new Error(`${sentence(err)} ${TRY_AGAIN}`);
        console.warn('[clips] the sound could not be encoded; trying once more', err);
      }
    }
  };

  /** The pictures and the sound into `file`. */
  const write = async ({ choice, audio, say }: Attempt, sink: UploadSink): Promise<{ summary: Mp4Summary; videoSeconds: number }> => {
    const timescale = videoTimescale(fps);
    const muxer = new Mp4Muxer({
      sink,
      // room for the moov before the samples, so players can start without the end of the file (it needs 8 bytes more
      // for each picture from an encoder that changes their order)
      reserveMoov: estimateMoovBytes({ videoFrames: frames, audioFrames: audio?.samples.length ?? 0, seconds: frames / fps }) + (extras.forSite ? 8 * frames : 0),
      ...(extras.forSite ? { creationTime: null } : {}),
      video: { width, height, timescale, frameDuration: Math.round(timescale / fps) },
      audio: audio ? {
        sampleRate: audio.sampleRate,
        channels: audio.channels,
        description: audio.description,
        editStart: audio.priming,
        // exactly as long as the video
        editDuration: Math.round((frames / fps) * audio.sampleRate),
      } : null,
    });
    if (audio) {
      for (const s of audio.samples) muxer.addAudio(s);
      muxer.endTrack('audio');
    }

    const loopStart = performance.now();
    let lastReport = 0, doneBefore = 0;
    let description: Uint8Array | null = null;
    const outputs = await encodePictures({
      source, canvas, ctx, fps, frames, card, signal,
      encoder: (first, check) => new H264Encoder(choice, fps, timescale, (sample, avcC, color) => {
        if (avcC) {
          // a second encoder can go on in this file only when it writes the same kind of stream
          if (description && !sameBytes(description, avcC)) throw new StartOver();
          if (!description) muxer.setVideoDescription(description = avcC, color);
        }
        muxer.addVideo(sample);
      }, { first, check, stallMs: extras.waits?.stallMs }),
      check() {
        throwIfAborted(signal);
        if (sink.error) throw sink.error;
        checkDemo(app, tl);
      },
      room: () => sink.room(MAX_UNSENT_BYTES),
      drawn: extras.onFrame,
      progress(n) {
        const now = performance.now();
        doneBefore = n;
        if (now - lastReport <= 200 && n < frames) return;
        lastReport = now;
        const rate = n / Math.max(1e-3, (now - loopStart) / 1000), left = (frames - n) / rate;
        say(p0 + (p1 - p0) * (n / frames), extras.frameText?.(n, frames, left) ?? `Frame ${n} of ${frames} · ${rate.toFixed(1)} frames/s · ${formatEta(left)} left`);
      },
      waiting: () => say(p0 + (p1 - p0) * (doneBefore / frames), WAITING),
    });
    if (outputs !== frames) console.warn(`[clips] the video encoder gave ${outputs} frames for ${frames}`);
    const videoSeconds = (performance.now() - loopStart) / 1000;
    muxer.endTrack('video');
    say(0.99, 'Writing the MP4');
    const summary = muxer.finish();
    await untilAborted(sink.close(), signal);
    return { summary, videoSeconds };
  };

  const notes: string[] = [];
  let attempt: Attempt = { choice: firstChoice, audio: null, say: onProgress };
  /** Whether another try can help, and with what. */
  const another = async (err: unknown): Promise<Attempt | null> => {
    const over = err instanceof StartOver;
    if (!over && !(err instanceof EncoderError && attempt.choice.hardware)) return null;
    // (one that takes the graphics card down is not used again, whatever else there is)
    if (!over && card.restarted) leaveHardware();
    const say = (f: number, label: string): void => onProgress(f, `${label}\n${over ? AGAIN_LINE : PROCESSOR_LINE}`);
    const choice = await pick((label) => say(p0, label), over);
    if (choice && !over) {
      leaveHardware();
      notes.push(PROCESSOR_NOTE);
    }
    return choice && { ...attempt, choice, say };
  };

  for (let tries = 1; ; tries++) {
    const { choice } = attempt;
    const file = await openFile(api, exportFileName(job), `${width}x${height} ${fps} fps, ${frames} frames, ${choice.label}${app.audio && withSound ? `, AAC ${AAC_BITRATE / 1000} kbit/s` : ', no sound'}`, signal);
    let written: Awaited<ReturnType<typeof write>>, done: { file: string; note?: string };
    try {
      if (app.audio && withSound) attempt.audio ??= await makeSound();
      else if (!app.audio) console.warn('[clips] no audio module: exporting the video without sound');
      if (extras.forSite && !extras.part) attempt.audio ??= silence(frames / fps);
      const { say } = attempt;
      written = await write(attempt, file.sink);
      const slow = setTimeout(() => say(0.99, 'The video is complete. Waiting for another program to let go of it...'), NAME_MS);
      try { done = await file.finish(); } finally { clearTimeout(slow); }
    } catch (err) {
      await file.drop();
      throwIfAborted(signal);
      const next = tries < MAX_ATTEMPTS ? await another(err) : null;
      if (!next) throw err instanceof EncoderError ? new Error(`${sentence(err)} ${TRY_AGAIN}`) : err;
      console.warn(`[clips] the video could not be made with ${choice.label}: ${(err as Error).message}. Starting again with ${next.choice.label}`);
      attempt = next;
      continue;
    }
    // the video is there: nothing from here on may turn it into a failure
    const { audio } = attempt, { summary, videoSeconds } = written;
    const rate = frames / videoSeconds;
    console.info(`[clips] ${done.file}: ${frames} frames ${width}x${height} @ ${fps}, ${choice.label}, ${audio ? `sound ${audio.channels} ch (encoder delay ${audio.priming})` : 'no sound'}, ${(summary.bytes / 1e6).toFixed(1)} MB in ${file.sink.requests} requests, moov ${summary.moovBytes} bytes at the ${summary.moovAtStart ? 'start' : 'end'}, ${rate.toFixed(1)} frames/s`);
    if (!extras.part) rememberCosts({ mixPerSecond: mixSeconds !== undefined ? mixSeconds / source.duration : undefined, framePerMpx: videoSeconds / (frames * ((width * height) / 1e6)) });
    if (done.note) notes.unshift(done.note);
    if (!extras.part) notes.push(...missing(app, withSound || (extras.forSite ? NO_AAC : NO_AAC_NOTE)));
    onProgress(1, `Done: ${frames} frames at ${rate.toFixed(1)} frames/s`);
    return {
      file: done.file, frames, seconds: (performance.now() - t0) / 1000, fps: rate, sound: !!app.audio && withSound, encoder: choice.label, bytes: summary.bytes,
      note: notes.join('\n') || undefined,
    };
  }
}

/** Lines about what a video does not have. `sound`: true, or why there is none. */
function missing(app: AppContext, sound: true | string = true): string[] {
  return [!app.audio ? NO_SOUND_NOTE : sound === true ? '' : sound, app.map ? '' : NO_MAP_NOTE].filter(Boolean);
}

/** A sound track without a sound. */
function silence(seconds: number): EncodedAudio {
  const { frame, description, samples: size } = SILENT_AAC, count = Math.ceil((seconds * AUDIO_RATE) / size);
  return {
    samples: Array.from({ length: count }, (_, i) => ({ data: frame, pts: i * size, duration: size, key: true })),
    description, sampleRate: AUDIO_RATE, channels: 2, length: count * size, priming: 0,
  };
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

/** An error's text with a full stop at its end. */
function sentence(err: unknown): string {
  const text = String((err as Error)?.message ?? err);
  return /[.!?]$/.test(text) ? text : `${text}.`;
}

// ------------------------------------------------------------------ fallback: ffmpeg on the server

/** Uploads kept in flight at once (JPEG encoding + HTTP). */
const MAX_IN_FLIGHT = 4;
const JPEG_QUALITY = 0.92;

function canvasToBlob(c: HTMLCanvasElement, type: string, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    c.toBlob((b) => (b ? resolve(b) : reject(new Error('The frame could not be encoded as JPEG'))), type, quality);
  });
}

/** Sends the frames as JPEG to the local server (ffmpeg encodes H.264 there), renders the sound
 *  track offline and sends it as WAV, then asks the server to finish the MP4. */
async function exportWithFfmpeg(
  { canvas, ctx, card, source }: Studio,
  job: RenderJob,
  app: AppContext,
  onProgress: (fraction: number, label: string) => void,
  signal: AbortSignal | undefined,
  extras: ExportExtras,
): Promise<ExportResult> {
  const tl = app.timeline!;
  const { fps, crf } = job.output, { width, height } = canvas;
  const frames = Math.max(1, Math.round(source.duration * fps));

  onProgress(0, 'Starting ffmpeg');
  const { id } = await app.api.exportBegin({ name: exportFileName(job), width, height, fps, frameFormat: 'jpeg', crf });
  let finished = false;
  const t0 = performance.now();
  // the sound is mixed after the frames; it gets the share of the bar its time is expected to take
  const share = app.audio ? soundShare(source.duration, frames, width, height) : 0;
  const framesEnd = 0.96 - share;
  try {
    const inflight = new Set<Promise<void>>();
    let failure: unknown = null;
    let lastReport = 0;
    /** Pictures to make once more: they were lost with the graphics card. (The server puts them in order.) */
    const again: number[] = [];
    const send = async (n: number): Promise<void> => {
      const blob = await canvasToBlob(canvas, 'image/jpeg', JPEG_QUALITY).catch(async (err: unknown) => { if (await card.answers()) throw err; return null; });
      // (a canvas that was lost meanwhile gives a black picture without a word)
      if (blob && await card.answers()) await app.api.exportFrame(id, n, blob); else again.push(n);
    };
    let next = 0, best = -1, tries = 0;
    while (next < frames || inflight.size || again.length) {
      if (signal?.aborted) throw abortError();
      if (failure) throw failure;
      checkDemo(app, tl);
      if (card.gone) {
        if (next > best) { best = next; tries = 0; }
        if (++tries > 3) throw new Error(CARD_GONE_MESSAGE);
        onProgress(framesEnd * (next / frames), WAITING);
        await card.back(signal);
      }
      if (inflight.size >= MAX_IN_FLIGHT || (next === frames && !again.length)) {
        await Promise.race(inflight);
        continue;
      }
      const n = again.length ? again[0] : next;
      try { source.draw(ctx, width, height, n / fps); } catch (err) {
        if (err instanceof CardLost) continue;
        throw err;
      }
      if (again.length) again.shift(); else next++;
      extras.onFrame?.(canvas, n);
      const p: Promise<void> = send(n).catch((err: unknown) => { failure ??= err; }).finally(() => { inflight.delete(p); });
      inflight.add(p);
      await turn();
      const now = performance.now();
      if (now - lastReport > 200 || next === frames) {
        lastReport = now;
        const rate = next / Math.max(1e-3, (now - t0) / 1000);
        onProgress(framesEnd * (next / frames), `Frame ${next} of ${frames} · ${rate.toFixed(1)} frames/s · ${formatEta((frames - next) / rate)} left`);
      }
    }
    if (failure) throw failure;
    if (signal?.aborted) throw abortError();
    const videoSeconds = (performance.now() - t0) / 1000;

    let sound = false;
    checkDemo(app, tl);
    if (app.audio) {
      const plan = buildAudioPlan(job, source.plan, tl, AUDIO_RATE);
      const { buffer } = await mixSound(app, plan, signal, (f, label) => onProgress(framesEnd + share * f, label));
      if (signal?.aborted) throw abortError();
      const wav = encodeWav(buffer);
      onProgress(0.96, 'Sending the sound track');
      await app.api.exportAudio(id, wav);
      sound = true;
    } else {
      console.warn('[clips] no audio module: exporting the video without sound');
    }
    if (signal?.aborted) throw abortError();
    onProgress(0.97, 'Finishing the MP4');
    const { file, note } = await app.api.exportEnd(id);
    finished = true;
    const seconds = (performance.now() - t0) / 1000;
    onProgress(1, `Done: ${frames} frames at ${(frames / videoSeconds).toFixed(1)} frames/s`);
    return { file, frames, seconds, fps: frames / videoSeconds, sound, encoder: 'ffmpeg', note: [note, ...missing(app)].filter(Boolean).join('\n') || undefined };
  } finally {
    if (!finished) {
      try { await app.api.exportCancel(id); } catch (err) { console.warn('[clips] export cancel failed', err); }
    }
  }
}
