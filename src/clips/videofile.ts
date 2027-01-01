// A video file while it is made: the MP4 (./mp4/mux.ts) around what the encoders give, streamed to the local server as it
// grows (./mp4/upload.ts), so a long video does not sit in memory.
import type { ServerApiClient } from '../contract/modules.ts';
import { videoTimescale } from './mp4/codec.ts';
import { estimateMoovBytes, Mp4Muxer, type Mp4Summary } from './mp4/mux.ts';
import { UploadSink } from './mp4/upload.ts';
import { H264Encoder, type EncodedAudio, type EncoderOptions, type H264Choice } from './mp4/webcodecs.ts';
import { StartOver } from './pictures.ts';
import { pause, untilAborted } from './wait.ts';

/** Encoded bytes allowed to wait for the server before rendering pauses. */
export const MAX_UNSENT_BYTES = 48 * 1024 * 1024;
/** The server gives up an export it hears nothing of for ten minutes; a slow one says that it is there. */
const ALIVE_MS = 60_000;
/** How long Cancel waits for the server to delete the file; it does that also without being waited for. */
const CANCEL_MS = 5_000;

export type FileApi = Required<Pick<ServerApiClient, 'exportFileBegin' | 'exportFileAppend' | 'exportFileWrite' | 'exportFileFinish' | 'exportFileCancel'>> & Pick<ServerApiClient, 'exportFileAlive'>;

export function fileApi(api: ServerApiClient): FileApi | null {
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

/** The video file on the server while it is being made. */
export interface OpenFile {
  sink: UploadSink;
  /** Its last byte is written: gives it its name. */
  finish(): Promise<{ file: string; note?: string }>;
  /** Stops writing and has the file deleted. */
  drop(): Promise<void>;
}

export async function openFile(api: FileApi, name: string, info: string, signal: AbortSignal | undefined): Promise<OpenFile> {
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

export interface Mp4Shape {
  width: number;
  height: number;
  fps: number;
  /** How many pictures there will be. */
  frames: number;
  audio: EncodedAudio | null;
  /** ExportExtras.forSite */
  forSite?: boolean;
}

/** The MP4 in such a file. Its sound is there before the first picture. */
export class Mp4File {
  private sink: UploadSink;
  private muxer: Mp4Muxer;
  private fps: number;
  private timescale: number;
  private description: Uint8Array | null = null;

  constructor(sink: UploadSink, { width, height, fps, frames, audio, forSite }: Mp4Shape) {
    const timescale = this.timescale = videoTimescale(fps);
    this.sink = sink;
    this.fps = fps;
    this.muxer = new Mp4Muxer({
      sink,
      // room for the moov before the samples, so players can start without the end of the file (it needs 8 bytes more
      // for each picture from an encoder that changes their order)
      reserveMoov: estimateMoovBytes({ videoFrames: frames, audioFrames: audio?.samples.length ?? 0, seconds: frames / fps }) + (forSite ? 8 * frames : 0),
      ...(forSite ? { creationTime: null } : {}),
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
      for (const s of audio.samples) this.muxer.addAudio(s);
      this.muxer.endTrack('audio');
    }
  }

  /** An encoder whose pictures go into the file. A second one can go on in it only when it writes the same kind of stream,
   *  or its first picture throws StartOver. */
  encoder(choice: H264Choice, opts: EncoderOptions): H264Encoder {
    return new H264Encoder(choice, this.fps, this.timescale, (sample, avcC, color) => {
      if (avcC) {
        if (this.description && !sameBytes(this.description, avcC)) throw new StartOver();
        if (!this.description) this.muxer.setVideoDescription(this.description = avcC, color);
      }
      this.muxer.addVideo(sample);
    }, opts);
  }

  /** All pictures are in it: writes the rest, and resolves when the server has the whole file. */
  async end(signal: AbortSignal | undefined): Promise<Mp4Summary> {
    this.muxer.endTrack('video');
    const summary = this.muxer.finish();
    await untilAborted(this.sink.close(), signal);
    return summary;
  }
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}
