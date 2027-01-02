// Client for the local server API (server/api.ts). Same origin in dev (Vite) and in the app (server/main.ts).
import type { DemoEntry, ExportBegin, ExportFileBegin, ServerApiClient, StudioConfig } from '../contract/modules.ts';
import type { ShareVideo } from '../contract/share.ts';
import { readSample, SAMPLE } from './sample.ts';

async function check(r: Response, what: string): Promise<Response> {
  if (r.ok) return r;
  let msg = `${what} failed (HTTP ${r.status})`;
  try {
    const body = await r.json() as { error?: string };
    if (body?.error) msg = `${what} failed: ${body.error}`;
  } catch { /* not JSON */ }
  throw new Error(msg);
}

/** What went wrong with such a request is a sentence for the person: the server's own, or that it does not
 *  answer. */
export async function ask(url: string, init: RequestInit, what: string): Promise<Response> {
  let r: Response;
  try { r = await fetch(url, init); } catch (err) {
    if ((err as Error)?.name === 'AbortError') throw err;
    console.warn(`[api] ${what}: no answer from the local server`, err);
    throw new Error('The program does not answer. Close it and start it again.');
  }
  if (r.ok) return r;
  const said = await r.json().then((b: { error?: string } | null) => b?.error, () => undefined);
  throw new Error(said && /[.!?]$/.test(said) ? said : `${what} failed${said ? `: ${said}` : ` (HTTP ${r.status})`}.`);
}

export const post = (body?: BodyInit, type = 'application/octet-stream'): RequestInit => ({ method: 'POST', ...(body === undefined ? {} : { headers: { 'Content-Type': type }, body }) });
export const postJson = (value: unknown): RequestInit => post(JSON.stringify(value), 'application/json');

export class HttpServerApi implements ServerApiClient {
  private base: string;
  /** Exports that have begun and not ended. The exporter ends every one it begins, however long it takes. */
  private exports = new Set<string>();
  constructor(base = '') { this.base = base; }

  /** Number of exports between exportBegin and exportEnd/exportCancel. The main loop pauses the
   *  live view meanwhile so it does not fight the exporter over the viewer canvas. */
  get activeExports(): number { return this.exports.size; }

  async config(): Promise<StudioConfig> {
    return (await check(await fetch(`${this.base}/api/config`), 'Reading the settings')).json();
  }

  async saveConfig(patch: Partial<StudioConfig>): Promise<StudioConfig> {
    const r = await fetch(`${this.base}/api/config`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    return (await check(r, 'Saving the settings')).json();
  }

  async findGame(where: { dir?: string; quick?: boolean } = {}): Promise<StudioConfig> {
    return (await ask(`${this.base}/api/game`, postJson(where), 'Looking for the game')).json();
  }

  async demos(): Promise<DemoEntry[]> {
    return (await check(await fetch(`${this.base}/api/demos`), 'Listing demos')).json();
  }

  async demo(path: string): Promise<DemoEntry | null> {
    const r = await check(await fetch(`${this.base}/api/demo/entry?path=${encodeURIComponent(path)}`), 'Looking for the demo');
    return r.status === 204 ? null : r.json();
  }

  private exportUrl(what: string, id: string, more = ''): string {
    return `${this.base}/api/export/${what}?id=${encodeURIComponent(id)}${more}`;
  }

  async exportBegin(req: ExportBegin): Promise<{ id: string }> {
    const res = await (await ask(`${this.base}/api/export/begin`, postJson(req), 'Starting the video export')).json() as { id: string };
    this.exports.add(res.id);
    return res;
  }

  async exportFrame(id: string, index: number, image: Blob): Promise<void> {
    await ask(this.exportUrl('frame', id, `&n=${index}`), post(image, image.type || undefined), `Sending frame ${index}`);
  }

  async exportAudio(id: string, wav: Blob): Promise<void> {
    await ask(this.exportUrl('audio', id), post(wav, 'audio/wav'), 'Sending the sound track');
  }

  async exportEnd(id: string): Promise<{ file: string; note?: string }> {
    try { return await (await ask(this.exportUrl('end', id), post(), 'Finishing the video')).json(); } finally { this.exports.delete(id); }
  }

  async exportCancel(id: string): Promise<void> {
    this.exports.delete(id);
    await ask(this.exportUrl('cancel', id), post(), 'Cancelling the export');
  }

  // ---------------------------------------------------------------- file export (MP4 made in the page)

  async exportRoom(): Promise<{ folder: string; disk: string; free: number | null }> {
    return (await ask(`${this.base}/api/export/room`, postJson({}), 'Looking into the video folder')).json();
  }

  /** File exports not yet finished or cancelled; cancelled with a beacon when the page goes away
   *  (reload, window closed) so their partial files are deleted at once. */
  private fileExports = new Set<string>();
  private pagehideHooked = false;

  async exportFileBegin(req: ExportFileBegin): Promise<{ id: string; file: string }> {
    const res = await (await ask(`${this.base}/api/export/file/begin`, postJson(req), 'Starting the video file')).json() as { id: string; file: string };
    this.exports.add(res.id);
    this.fileExports.add(res.id);
    if (!this.pagehideHooked && typeof window !== 'undefined') {
      this.pagehideHooked = true;
      window.addEventListener('pagehide', () => {
        // (left: a video that has its last byte is not deleted)
        for (const id of this.fileExports) navigator.sendBeacon(this.exportUrl('file/cancel', id, '&left=1'));
        this.fileExports.clear();
      });
    }
    return res;
  }

  async exportFileAppend(id: string, at: number, data: Blob): Promise<void> {
    await ask(this.exportUrl('file/append', id, `&at=${at}`), post(data), 'Writing the video file');
  }

  async exportFileWrite(id: string, at: number, data: Blob): Promise<void> {
    await ask(this.exportUrl('file/write', id, `&at=${at}`), post(data), 'Writing the video file');
  }

  async exportFileAlive(id: string): Promise<void> {
    await ask(this.exportUrl('file/alive', id), post(), 'Going on with the export');
  }

  async exportFileFinish(id: string): Promise<{ file: string; bytes: number; note?: string }> {
    try { return await (await ask(this.exportUrl('file/finish', id), post(), 'Finishing the video file')).json(); } finally {
      this.exports.delete(id);
      this.fileExports.delete(id);
    }
  }

  async exportFileCancel(id: string): Promise<void> {
    this.exports.delete(id);
    this.fileExports.delete(id);
    await ask(this.exportUrl('file/cancel', id), post(), 'Cancelling the export');
  }

  /** The same for a video that is to be shared: its file goes to server/share.ts, as the file `name` of the share `share`,
   *  and never into the video folder. (There is no ffmpeg on this way.) */
  forShare(share: string, name: ShareVideo): HttpServerApi {
    const url = (what: string, id: string, more = ''): string => `${this.base}/api/share/file/${what}?id=${encodeURIComponent(id)}${more}`;
    const WRITING = 'Writing the video file';
    const files: Partial<HttpServerApi> = {
      ffmpegAvailable: async () => false,
      exportRoom: async () => (await ask(`${this.base}/api/share/room`, postJson({}), 'Looking for room on the disk')).json(),
      exportFileBegin: async () => {
        const res = await (await ask(`${this.base}/api/share/file/begin?share=${encodeURIComponent(share)}&name=${name}`, postJson({}), 'Starting the video file')).json() as { id: string; file: string };
        this.exports.add(res.id);
        return res;
      },
      exportFileAppend: async (id, at, data) => { await ask(url('append', id, `&at=${at}`), post(data), WRITING); },
      exportFileWrite: async (id, at, data) => { await ask(url('write', id, `&at=${at}`), post(data), WRITING); },
      exportFileAlive: async () => { await ask(`${this.base}/api/share/alive?id=${encodeURIComponent(share)}`, post(), 'Going on with the video'); },
      exportFileFinish: async (id) => { try { return await (await ask(url('finish', id), post(), 'Finishing the video file')).json(); } finally { this.exports.delete(id); } },
      exportFileCancel: async (id) => { this.exports.delete(id); await ask(url('cancel', id), post(), 'Cancelling the video'); },
    };
    return Object.assign(Object.create(this) as HttpServerApi, files);
  }

  async ffmpegAvailable(): Promise<boolean> {
    const r = await fetch(`${this.base}/api/export/ffmpeg`);
    const body = await (await check(r, 'Asking the server about ffmpeg')).json() as { available?: unknown };
    return body?.available === true;
  }

  async reveal(file: string): Promise<void> {
    await ask(`${this.base}/api/reveal?path=${encodeURIComponent(file)}`, post(), 'Showing the file in Explorer');
  }
}

/** What a person reads when a demo they want to open was moved or deleted. */
export const DEMO_GONE = 'The demo is not in its folder any more. Open it again with "Open Demo...".';

/** Download a demo from the server with progress and cancel. */
export async function downloadDemo(path: string, onProgress: (loaded: number, total: number) => void, signal: AbortSignal): Promise<Uint8Array> {
  if (path === SAMPLE.path) return readSample(signal);
  const r = await fetch(`/api/demo?path=${encodeURIComponent(path)}`, { signal });
  if (r.status === 404) throw new Error(DEMO_GONE);
  await check(r, 'Loading the demo file');
  const total = Number(r.headers.get('Content-Length') ?? 0);
  if (!r.body || !total) return new Uint8Array(await r.arrayBuffer());
  const out = new Uint8Array(total);
  const reader = r.body.getReader();
  let off = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (off + value.length > out.length) throw new Error('The demo file changed while it was being read');
    out.set(value, off);
    off += value.length;
    onProgress(off, total);
  }
  return off === total ? out : out.subarray(0, off);
}

/** Save a demo file export (.dem or .zip) in the video folder; answers the full path it got. */
export async function saveExportFile(name: string, ext: '.dem' | '.zip', data: Uint8Array): Promise<string> {
  const r = await ask(`/api/export/save?name=${encodeURIComponent(name)}&ext=${encodeURIComponent(ext)}`, post(data as BufferSource), 'Saving the demo');
  return (await r.json() as { file: string }).file;
}

/** Write "<name>.studio.json" next to a demo saved by saveExportFile. */
export async function saveDemoSidecar(demoFile: string, sidecar: unknown): Promise<string> {
  const r = await ask(`/api/export/sidecar?for=${encodeURIComponent(demoFile)}`, post(JSON.stringify(sidecar, null, 2), 'application/json'), 'Saving the edits file');
  return (await r.json() as { file: string }).file;
}

/** The "<name>.studio.json" next to a listed demo, or null when it has none. */
export async function fetchDemoSidecar(path: string): Promise<unknown | null> {
  if (path === SAMPLE.path) return null;
  const r = await fetch(`/api/demo/sidecar?path=${encodeURIComponent(path)}`);
  if (r.status === 204 || r.status === 404) return null;
  await check(r, 'Reading the edits file');
  return r.json();
}
