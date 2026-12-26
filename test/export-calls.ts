// The routes of server/export.ts without a network, and a made-up video to send to them. Used by the
// tests of the server half of an export and by the ones that put both halves together.
//
// Run as a program it is a program that makes a video and is ended in the middle of it:
//   node test/export-calls.ts <data folder> <video folder> <half | whole | naming>
// It says "ready" and waits to be ended. `half`: a part of the video is written. `whole`: every byte is,
// but the page did not get to say so. `naming`: it waits for another program to let go of the file.
import fs from 'node:fs';
import { Readable } from 'node:stream';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { Mp4Muxer } from '../src/clips/mp4/mux.ts';

type ExportServer = typeof import('../server/export.ts');

export interface Answer { status: number; json: Record<string, unknown>; }

export function callsTo(server: ExportServer, folder: () => string) {
  const call = async (route: string, body?: Uint8Array | string, type = 'application/octet-stream', method = 'POST'): Promise<Answer> => {
    const req = Object.assign(Readable.from(body === undefined ? [] : [Buffer.from(body as Uint8Array)]), { method, url: route, headers: { 'content-type': type } });
    let done: () => void;
    const ended = new Promise<void>((r) => { done = r; });
    const res = { statusCode: 200, headersSent: false, body: '', setHeader() {}, end(text?: string) { this.headersSent = true; this.body += text ?? ''; done(); } };
    if (!(await server.handleExportRoutes(req as unknown as IncomingMessage, res as unknown as ServerResponse, new URL(route, 'http://localhost'), async () => folder()))) throw new Error(`no route ${route}`);
    await ended;
    return { status: res.statusCode, json: res.body ? JSON.parse(res.body) as Record<string, unknown> : {} };
  };
  const json = (route: string, value: unknown = {}) => call(route, JSON.stringify(value), 'application/json');
  const file = (what: string, id: string, more = '') => `/api/export/file/${what}?id=${id}${more}`;
  return {
    call, json,
    begin: (name: string) => json('/api/export/file/begin', { name }),
    append: (id: string, at: number, bytes: Uint8Array) => call(file('append', id, `&at=${at}`), bytes),
    write: (id: string, at: number, bytes: Uint8Array) => call(file('write', id, `&at=${at}`), bytes),
    finish: (id: string) => call(file('finish', id)),
    cancel: (id: string, left = false) => call(file('cancel', id, left ? '&left=1' : '')),
    /** Sends the video as the page does: the bytes in order, then the sizes that are known last. */
    async send(id: string, v: Video, patches = true): Promise<void> {
      const half = v.bytes.length >> 1;
      await this.append(id, 0, v.bytes.subarray(0, half));
      await this.append(id, half, v.bytes.subarray(half));
      if (patches) for (const p of v.patches) await this.write(id, p.offset, p.bytes);
    },
  };
}

export interface Video { bytes: Uint8Array; patches: { offset: number; bytes: Uint8Array }[]; file: Uint8Array }

/** A video as the page writes it (not one that could be played). */
export function madeUpVideo(pictures = 90): Video {
  const parts: Uint8Array[] = [], patches: Video['patches'] = [];
  const mux = new Mp4Muxer({
    sink: { append: (b) => { parts.push(b.slice()); }, patch: (offset, b) => { patches.push({ offset, bytes: b.slice() }); } },
    reserveMoov: 32_768, creationTime: 1_800_000_000, video: { width: 1920, height: 1080, timescale: 90_000, frameDuration: 1500, description: Uint8Array.of(1, 0x64, 0, 0x2a, 0xff, 0xe0, 0) },
  });
  for (let i = 0; i < pictures; i++) mux.addVideo({ data: new Uint8Array(4000).fill(i + 1), pts: i * 1500, key: i % 60 === 0 });
  mux.finish();
  const bytes = new Uint8Array(Buffer.concat(parts)), file = bytes.slice();
  for (const p of patches) file.set(p.bytes, p.offset);
  return { bytes, patches, file };
}

if (process.argv[1] && import.meta.filename === fs.realpathSync(process.argv[1])) {
  const [data, videos, how] = process.argv.slice(2);
  process.env.KZDS_DATA_DIR = data;
  const c = callsTo(await import('../server/export.ts'), () => videos), v = madeUpVideo();
  const id = String((await c.begin('ended in the middle')).json.id);
  await c.send(id, v, how !== 'half');
  if (how === 'naming') {
    const { rename } = fs.promises;
    const held = () => Promise.reject(Object.assign(new Error('EBUSY: resource busy or locked, rename'), { code: 'EBUSY' }));
    fs.promises.rename = ((from: string, to: string) => (from.endsWith('.mp4.part') ? held() : rename(from, to))) as typeof fs.promises.rename;
    void c.finish(id);
    await new Promise((r) => { setTimeout(r, 300); });
  }
  console.log('ready');
  setInterval(() => {}, 1000);
}
