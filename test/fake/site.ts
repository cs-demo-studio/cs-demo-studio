// A web server on this PC that plays a site with demos. Nothing here reaches the network.
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { crc32, deflateRawSync } from 'node:zlib';

export type Reply = string | Buffer | { status?: number; headers?: Record<string, string>; body?: string | Buffer } | ((req: http.IncomingMessage, res: http.ServerResponse) => void);

export interface FakeSite {
  /** "http://127.0.0.1:50000" */
  url: string;
  host: string;
  /** What it answers, by path and query ("/demos/?page=2"). Anything else is not found. */
  pages: Record<string, Reply>;
  /** The paths that were asked for, and the headers of the last request. */
  asked: string[];
  headers: http.IncomingHttpHeaders;
  close(): Promise<void>;
}

export async function fakeSite(pages: Record<string, Reply>): Promise<FakeSite> {
  const site = { pages, asked: [] as string[], headers: {} } as unknown as FakeSite;
  const server = http.createServer((req, res) => {
    site.asked.push(req.url!);
    site.headers = req.headers;
    const r = site.pages[req.url!];
    if (typeof r === 'function') { r(req, res); return; }
    const { status = r === undefined ? 404 : 200, headers = {}, body = r === undefined ? 'not here' : '' } = typeof r === 'object' && !Buffer.isBuffer(r) ? r : { body: r };
    res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': String(Buffer.byteLength(body)), ...headers });
    res.end(body);
  });
  await new Promise<void>((r) => { server.listen(0, '127.0.0.1', r); });
  site.host = `127.0.0.1:${(server.address() as AddressInfo).port}`;
  site.url = `http://${site.host}`;
  site.close = () => new Promise((r) => { server.close(() => r()); server.closeAllConnections(); });
  return site;
}

/** A zip file. `flags`: bit 0 is a password. */
export function zipOf(files: [name: string, data: string | Buffer][], flags = 0x800): Buffer {
  const parts: Buffer[] = [], dir: Buffer[] = [];
  let at = 0;
  for (const [name, content] of files) {
    const data = Buffer.from(content), packed = deflateRawSync(data), n = Buffer.from(name);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(20, 4); head.writeUInt16LE(flags, 6); head.writeUInt16LE(8, 8);
    head.writeUInt32LE(crc32(data), 14); head.writeUInt32LE(packed.length, 18); head.writeUInt32LE(data.length, 22); head.writeUInt16LE(n.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt16LE(20, 4); entry.writeUInt16LE(20, 6); entry.writeUInt16LE(flags, 8); entry.writeUInt16LE(8, 10);
    entry.writeUInt32LE(crc32(data), 16); entry.writeUInt32LE(packed.length, 20); entry.writeUInt32LE(data.length, 24); entry.writeUInt16LE(n.length, 28); entry.writeUInt32LE(at, 42);
    parts.push(head, n, packed);
    dir.push(entry, n);
    at += 30 + n.length + packed.length;
  }
  const list = Buffer.concat(dir), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(list.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, list, end]);
}
