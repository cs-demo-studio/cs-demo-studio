// A server's own files (custom maps, models, sounds, sprites). The demo lists what the server
// required. The page asks which of them no game folder has (POST /api/content/check) and, when the
// demo names a download address, has the missing ones fetched into the program's own folder
// <data>/server-files (POST /api/content/fetch, progress from GET /api/content/job). /api/file
// looks there after the game folders. Nothing is ever written into the game folders.
//
// A demo is a file from somewhere else, so the address in it is not trusted:
// - only http and https, and only hosts on the internet: an address of this PC or of the local
//   network is refused, also after a redirect and also when a name only resolves to one;
// - only maps, models, sounds, sprites, texture files and sky pictures (kindOf), saved under their
//   own game path inside the folder; a file that does not start the way its kind must is thrown away;
// - a size limit per file, per demo and for the whole folder, and a limit for the requests per demo.
// Most servers of old demos are gone, so the program waits for an address only as long as there is
// hope (class Asking).
// With KZDS_KZ_OFFLINE=1 (test runs of the installed program) nothing is fetched.
import type { IncomingMessage, ServerResponse } from 'node:http';
import http from 'node:http';
import https from 'node:https';
import dns from 'node:dns';
import net from 'node:net';
import { promises as fsp, createWriteStream } from 'node:fs';
import path from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { EntryFile, plainFileError, renameWithRetry } from './files.ts';
import { DATA_DIR } from './paths.ts';
import {
  cleanAddress, fetchUrl, HEAD_BYTES, kindOf, looksLike, MAX_FILE_BYTES, MAX_FILES, MAX_TOTAL_BYTES, normalizePath,
  type ServerFileKind,
} from '../src/core/serverfiles.ts';

/** Fetched files, laid out like a game folder. */
export const CONTENT_DIR = path.join(DATA_DIR, 'server-files');
interface IndexEntry {
  /** The address it was fetched from, '' when that is not known any more. */
  from: string;
  bytes: number;
  at: string;
  /** When a demo last asked for it. */
  used?: string;
}
/** What is known of each fetched file, by its game path. */
const index = new EntryFile<IndexEntry>(path.join(DATA_DIR, 'server-files.json'));

/**
 * A file is asked for the way the game asks for it when a player joins the server: the game's
 * engine sends these two lines with every download (read from its hw.dll). Many file hosts of game
 * servers answer nothing else.
 */
export const GAME_REQUEST_HEADERS: Readonly<Record<string, string>> = { 'User-Agent': 'Half-Life', 'Cache-Control': 'no-cache' };

const REDIRECTS = 3;
/** Other hosts than the one in the demo that redirects of one demo may lead to. */
const OTHER_HOSTS = 3;
/** Longest wait for a host that has not given any answer yet. */
const FIRST_ANSWER_MS = 5_000;
/** The same for an address that gave nothing but silence a short while ago. */
const SILENT_BEFORE_MS = 1_500;
/** Longest silence of a host that has answered, and in the middle of a file. */
const IDLE_MS = 20_000;
const PARALLEL = 4;
/** Files asked for while nobody knows whether the address answers at all. */
const PROBES = 2;
/** Silent requests in a row after which an address that did answer counts as gone. */
const SILENT_IN_A_ROW = 4;
/** Files in a row that the host did not react to, after which the last round is over. */
const MISSED_IN_A_ROW = 5;
/** How long an address that gave nothing but silence is remembered. */
const REMEMBERED_MS = 30 * 60_000;
/** So much of an answer that is no file is read, and so long, for the connection to be used again. */
const SHORT_ANSWER = 4096;
const SHORT_ANSWER_MS = 1_000;
/** Requests for one demo, redirects included. */
const MAX_REQUESTS = 1200;
/** The fetched files of all demos together. Above it the ones used longest ago are deleted. */
export const MAX_FOLDER_BYTES = 4 * 1024 * 1024 * 1024;

function off(): boolean { return process.env.KZDS_KZ_OFFLINE === '1'; }

// ------------------------------------------------------------------ paths

const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i;

/** A game path that may be written inside CONTENT_DIR: lower case, plain segments, a fetchable kind. */
export function safeContentPath(p: string): { rel: string; kind: ServerFileKind } | null {
  const rel = normalizePath(p);
  if (!rel || rel.length > 200) return null;
  for (const seg of rel.split('/')) {
    if (!seg || seg === '.' || seg === '..' || /[<>:"|?*\u0000-\u001f]/.test(seg) || /[. ]$/.test(seg) || RESERVED.test(seg)) return null;
  }
  const kind = kindOf(rel);
  if (!kind) return null;
  const full = path.resolve(CONTENT_DIR, rel);
  if (!full.startsWith(path.resolve(CONTENT_DIR) + path.sep)) return null;
  return { rel, kind };
}

/** Whether a file of the search of /api/file is a fetched one. Those can be deleted and fetched again. */
export function isFetched(file: string): boolean { return file.startsWith(CONTENT_DIR + path.sep); }

/** A fetched file by its game path, or null. Used by /api/file after the game folders. */
export async function contentFile(rel: string): Promise<string | null> {
  const safe = safeContentPath(rel);
  if (!safe) return null;
  const full = path.join(CONTENT_DIR, safe.rel);
  try { return (await fsp.stat(full)).isFile() ? full : null; } catch { return null; }
}

// ------------------------------------------------------------------ addresses

const PRIVATE = new net.BlockList();
for (const [a, n] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24],
  ['224.0.0.0', 3],
] as [string, number][]) PRIVATE.addSubnet(a, n, 'ipv4');
for (const [a, n] of [
  ['::', 127], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8], ['2001:db8::', 32], ['64:ff9b::', 96], ['2002::', 16],
] as [string, number][]) PRIVATE.addSubnet(a, n, 'ipv6');

/** Whether an IP address is one on the internet (not this PC, not the local network, not reserved). */
export function isPublicAddress(ip: string): boolean {
  const v = net.isIP(ip);
  if (v === 4) return !PRIVATE.check(ip, 'ipv4');
  if (v === 6) {
    // an IPv4 address written as IPv6 (::ffff:10.0.0.1) counts as that IPv4 address
    const m = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
    if (m) return isPublicAddress(m[1]);
    const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(ip);
    if (hex) {
      const hi = parseInt(hex[1], 16), lo = parseInt(hex[2], 16);
      return isPublicAddress(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`);
    }
    return !PRIVATE.check(ip, 'ipv6');
  }
  return false;
}

export interface FetchOptions {
  /** The person asks for it: an address that does not answer is waited for longer. */
  again?: boolean;
  /** Every file the demo uses (game paths): none of them is deleted to make room. */
  keep?: string[];
  /** Tests only: allow addresses of this PC. */
  allowLocal?: boolean;
  /** Tests only: other limits. */
  firstAnswerMs?: number;
  idleMs?: number;
  totalBytes?: number;
  folderBytes?: number;
}

/** The address as a URL when it may be fetched from, else a sentence saying why not. */
export function checkAddress(address: string, opts: FetchOptions = {}): URL | string {
  let u: URL;
  try { u = new URL(address); } catch { return 'The download address in the demo is not a web address.'; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return 'The download address in the demo is not a web address.';
  if (u.username || u.password) return 'The download address in the demo carries a user name, which is not allowed.';
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (!host) return 'The download address in the demo has no host.';
  const port = Number(u.port || 0);
  if (port && port < 1024 && port !== 80 && port !== 443) return 'The download address in the demo is not one of a web server.';
  if (!opts.allowLocal) {
    if (/^localhost$/i.test(host) || /\.localhost$/i.test(host)) return 'The download address in the demo points at this PC.';
    if (net.isIP(host) && !isPublicAddress(host)) return 'The download address in the demo points at this PC or the local network.';
  }
  return u;
}

/** DNS lookup for the connection itself: only addresses on the internet are handed on, so a name
 *  that resolves to this PC or the local network cannot be connected to. */
function guardedLookup(opts: FetchOptions): net.LookupFunction {
  return (hostname, options, callback) => {
    const o = typeof options === 'object' && options ? options : {};
    dns.lookup(hostname, { ...o, all: true }, (err, found) => {
      if (err) { (callback as (e: Error) => void)(err); return; }
      const list = (found as dns.LookupAddress[]).filter((a) => opts.allowLocal || isPublicAddress(a.address));
      if (!list.length) {
        (callback as (e: Error) => void)(new Error('the address points at this PC or the local network'));
        return;
      }
      if ((o as dns.LookupAllOptions).all) (callback as unknown as (e: null, a: dns.LookupAddress[]) => void)(null, list);
      else (callback as (e: null, a: string, f: number) => void)(null, list[0].address, list[0].family);
    });
  };
}

// ------------------------------------------------------------------ whom a job asks, and how long it waits

/** What a failure says about the host. `silent`: nothing came for too long. `unreachable`: there was no
 *  connection. `closed`: there was one, and the host ended it without an answer. `disk`: the file could
 *  not be saved, so the next one could not either. `answer`: anything else, the host did answer. */
type FailKind = 'silent' | 'unreachable' | 'closed' | 'disk' | 'answer';

/** Why a file was not fetched, as a short reason. */
class FetchError extends Error {
  readonly kind: FailKind;
  /** The host was sending another file of the same demo meanwhile. Some hosts take one connection at a
   *  time, so this file is asked for once more at the end. */
  busy = false;
  constructor(reason: string, kind: FailKind = 'answer') { super(reason); this.kind = kind; }
}

/** A host that is asked: the one in the demo, or one that a redirect led to. */
interface Host {
  /** It has given an answer, whatever it was. */
  answers: boolean;
  /** Requests that it did not react to while it had not answered anything. */
  misses: number;
  /** When bytes of a file came from it last. */
  sentAt: number;
  /** Why nothing more is asked of it, '' while it is. */
  gone: string;
  open: Set<Call>;
}

/** A request that is open. */
interface Call {
  host: Host;
  since: number;
  /** When something came on it last. */
  heard: number;
  /** The file is on its way. */
  arriving: boolean;
  /** Ends it with this reason. */
  cut: (why: FetchError) => void;
  timer?: ReturnType<typeof setTimeout>;
}

/**
 * What the downloads of one job share: whom they ask, how long they wait, and how much one demo may
 * ask for. What counts is silence, never size or speed:
 * - A host that has not given any answer gets 5 seconds; an address in the demo that was silent before
 *   gets one request and 1.5 seconds, so a demo of a server that is gone opens at once the next time,
 *   and a server that is back is found again. When the person asks for it ("Try again"), it gets 20.
 * - A host that has answered gets 20 seconds, and so does a file that has begun to arrive.
 * - "Not found", a redirect and a connection that is closed are answers that cost no time. The first
 *   lines of a file are none: only the file itself is.
 * - A request that waits while the host sends another file is not silence. It is made again at the end.
 * - What is arriving is never stopped, except by Cancel and by a full disk.
 */
class Asking {
  /** Cancel, the program is closing, or nothing more can be saved: everything ends. */
  readonly signal: AbortSignal;
  readonly opts: FetchOptions;
  /** Why no further file is asked for, '' while it goes on. */
  over = '';
  /** Files that came whole. */
  files = 0;
  /** The longest wait that brought nothing, in milliseconds. */
  waited = 0;
  /** Files that were asked for so far. */
  asked = 0;
  /** Files are asked for once more, one after the other: nothing keeps the host from answering soon. */
  lastRound = false;
  private readonly main: Host;
  private readonly hosts = new Map<string, Host>();
  private readonly names: Set<string>;
  private readonly before: boolean;
  private readonly first: number;
  private readonly idle: number;
  /** A file has begun to arrive; it is known whether the address answers. */
  private readonly begun: Promise<void>;
  private readonly known: Promise<void>;
  private tellBegun!: () => void;
  private tell!: () => void;
  private turns = 0;
  private requests = 0;
  private arrived = 0;
  /** Requests that ended in silence since the last file that came whole. */
  private silent = 0;

  /** `before`: the address gave nothing but silence a short while ago. */
  constructor(address: URL, signal: AbortSignal, before: boolean, opts: FetchOptions) {
    this.signal = signal;
    this.before = before;
    this.opts = opts;
    this.first = opts.firstAnswerMs ?? FIRST_ANSWER_MS;
    this.idle = opts.idleMs ?? IDLE_MS;
    this.names = new Set([address.host]);
    this.main = this.host(address.origin);
    this.begun = new Promise<void>((r) => { this.tellBegun = r; });
    this.known = new Promise<void>((r) => { this.tell = r; });
    signal.addEventListener('abort', this.tell, { once: true });
  }

  private host(origin: string): Host {
    let h = this.hosts.get(origin);
    if (!h) { h = { answers: false, misses: 0, sentAt: -Infinity, gone: '', open: new Set() }; this.hosts.set(origin, h); }
    return h;
  }

  /** Resolves when another file may be asked for: one or two to feel the way, four in all once one of them
   *  begins to arrive, and the rest when it is known that the address answers. */
  async turn(): Promise<void> {
    const n = ++this.turns;
    if (n > PARALLEL) await this.known;
    else if (n > (this.before ? 1 : PROBES)) await Promise.race([this.begun, this.known]);
  }

  /** No request is open any more, so nobody else will tell whether the address answers. */
  nobodyLeft(): void { this.tell(); }

  /** A request that goes out now. Throws when the demo has used up what it may ask for. */
  open(target: URL): Call {
    if (this.requests >= MAX_REQUESTS) throw new FetchError('the demo asks for too many files');
    if (!this.names.has(target.host) && this.names.size > OTHER_HOSTS) throw new FetchError('too many redirects');
    this.requests++;
    this.names.add(target.host);
    const host = this.host(target.origin);
    if (host.gone) throw new FetchError(host.gone, 'silent');
    const now = performance.now();
    const call: Call = { host, since: now, heard: now, arriving: false, cut: () => {} };
    host.open.add(call);
    this.watch(call);
    return call;
  }

  close(c: Call): void {
    clearTimeout(c.timer);
    c.host.open.delete(c);
  }

  private patience(c: Call): number {
    const careful = this.before && !this.files;
    if (c.arriving) return careful ? this.first : this.idle;
    if (c.host.answers) return careful || this.lastRound ? this.first : this.idle;
    if (careful) return Math.min(SILENT_BEFORE_MS, this.first);
    return this.opts.again ? this.idle : this.first;
  }

  private watch(c: Call): void {
    const left = this.patience(c) - (performance.now() - c.heard);
    if (left <= 0) c.cut(new FetchError('no answer', 'silent'));
    else c.timer = setTimeout(() => this.watch(c), left);
  }

  /** The first lines of an answer are there. */
  hear(c: Call): void { c.heard = performance.now(); }

  /** Bytes of the file came. False: that is more than one demo may fetch. */
  bytes(c: Call, n: number): boolean {
    c.arriving = true;
    this.tellBegun();
    c.heard = c.host.sentAt = performance.now();
    this.arrived += n;
    if (this.arrived <= (this.opts.totalBytes ?? MAX_TOTAL_BYTES)) return true;
    this.end('the size limit for one demo is reached');
    return false;
  }

  /** The host has given an answer that ends this request. */
  answered(c: Call): void {
    c.host.answers = true;
    if (c.host === this.main) this.tell();
  }

  /** The file came whole. */
  whole(c: Call): void {
    this.files++;
    this.silent = 0;
    this.answered(c);
  }

  /** Takes note of what a failure says about the host, and gives it back. */
  failed(c: Call, err: FetchError): FetchError {
    const { host } = c;
    if (err.kind === 'answer' || err.kind === 'disk') { this.answered(c); return err; }
    if (this.over || host.gone) return err;
    const others = [...host.open].filter((o) => o !== c);
    const sending = others.some((o) => o.arriving);
    err.busy = !c.arriving && (sending || host.sentAt > c.since || (err.kind === 'closed' && others.length > 0));
    if (err.kind === 'closed') { this.answered(c); return err; }
    if (err.busy) return err;
    this.waited = Math.max(this.waited, performance.now() - c.heard);
    if (host.answers) {
      if (++this.silent >= SILENT_IN_A_ROW) this.end(err.message);
    } else if (!sending && (++host.misses >= PROBES || err.kind === 'silent' || !others.length)) {
      host.gone = err.message;
      if (host === this.main) this.end(err.message);
      else this.cutWaiting(host, err.message);
    }
    return err;
  }

  /** No further file is asked for. What is arriving goes on. */
  end(reason: string): void {
    this.over ||= reason;
    for (const h of this.hosts.values()) this.cutWaiting(h, reason);
    this.tell();
  }

  private cutWaiting(host: Host, reason: string): void {
    for (const c of host.open) if (!c.arriving) c.cut(new FetchError(reason, 'silent'));
  }
}

// ------------------------------------------------------------------ one file

/** What a refused write says. */
const DISK_REASON: Record<string, string> = { ENOSPC: 'the disk is full', EROFS: 'the program cannot write to its own folder', EACCES: 'the program cannot write to its own folder', EPERM: 'the program cannot write to its own folder' };

/** Half files have a name of their own, so two downloads of one file never write into each other. */
let parts = 0;

/** GET url into dest, over a few redirects. Throws FetchError with a short reason: "HTTP 404", "larger
 *  than 64 MB", "not a model file". Returns the byte count. */
async function download(url: string, dest: string, kind: ServerFileKind, rel: string, a: Asking): Promise<number> {
  for (let hops = 0; ; hops++) {
    const target = checkAddress(url, a.opts);
    if (typeof target === 'string') throw new FetchError('address refused');
    const call = a.open(target);
    try {
      const got = await request(target, dest, kind, rel, call, a);
      if (typeof got === 'number') { a.whole(call); return got; }
      if (hops >= REDIRECTS) throw new FetchError('too many redirects');
      url = got;
      a.answered(call);
    } catch (err) {
      throw err instanceof FetchError ? a.failed(call, err) : err;
    } finally {
      a.close(call);
    }
  }
}

/** One request: how many bytes were saved as `dest`, or the address it leads on to. */
async function request(target: URL, dest: string, kind: ServerFileKind, rel: string, call: Call, a: Asking): Promise<number | string> {
  const res = await answerTo(target, call, a);
  a.hear(call);
  // (whoever reads it hears of an error too; when nobody does, it is of no interest)
  res.on('error', () => {});
  call.cut = (why) => { res.destroy(why); };
  const status = res.statusCode ?? 0;
  if (status !== 200) {
    readShortly(res);
    if (![301, 302, 303, 307, 308].includes(status)) throw new FetchError(`HTTP ${status}`);
    try { return new URL(res.headers.location ?? '', target).toString(); } catch { throw new FetchError('bad redirect'); }
  }
  const announced = Number(res.headers['content-length'] ?? NaN);
  if (announced > MAX_FILE_BYTES) { res.destroy(); throw new FetchError(tooLarge(MAX_FILE_BYTES)); }

  const part = `${dest}.${process.pid}-${++parts}.part`;
  let bytes = 0;
  let head = Buffer.alloc(0);
  let checked = false;
  const check = new Transform({
    transform(chunk: Buffer, _enc, next) {
      bytes += chunk.length;
      if (!a.bytes(call, chunk.length)) { next(new FetchError(a.over)); return; }
      if (bytes > MAX_FILE_BYTES) { next(new FetchError(tooLarge(MAX_FILE_BYTES))); return; }
      if (!checked) {
        head = Buffer.concat([head, chunk.subarray(0, Math.max(0, HEAD_BYTES - head.length))]);
        if (head.length >= HEAD_BYTES) {
          if (!looksLike(kind, head, rel)) { next(new FetchError(`not a ${KIND_WORD[kind]} file`)); return; }
          checked = true;
        }
      }
      next(null, chunk);
    },
    flush(done) { done(checked ? null : new FetchError(bytes ? `not a ${KIND_WORD[kind]} file` : 'empty file')); },
  });
  try {
    await fsp.mkdir(path.dirname(dest), { recursive: true });
    // pipeline ends all three when one fails: the disk, the checks, the connection or Cancel
    await pipeline(res, check, createWriteStream(part), { signal: a.signal });
    if ((await fsp.stat(part)).size !== (announced >= 0 ? announced : bytes)) throw new FetchError('the download broke off');
    try {
      await renameWithRetry(part, dest, 3_000);
    } catch (err) {
      // the same file came for another demo meanwhile
      if (!(await fsp.stat(dest).then((s) => s.isFile() && s.size === bytes, () => false))) throw err;
      await fsp.rm(part, { force: true }).catch(() => {});
    }
    return bytes;
  } catch (err) {
    res.destroy();
    await fsp.rm(part, { force: true }).catch(() => {});
    if (err instanceof FetchError || a.signal.aborted) throw err;
    const code = (err as NodeJS.ErrnoException)?.code ?? '';
    if ((err as NodeJS.ErrnoException)?.syscall && DISK_REASON[code]) throw new FetchError(DISK_REASON[code], code === 'ENOSPC' || code === 'EROFS' ? 'disk' : 'answer');
    throw new FetchError((err as NodeJS.ErrnoException)?.path ? 'it could not be saved' : 'the download broke off');
  }
}

/** Reads the page that comes with "not found" and the like. It can be endless. */
function readShortly(res: IncomingMessage): void {
  let left = SHORT_ANSWER;
  const late = setTimeout(() => res.destroy(), SHORT_ANSWER_MS);
  res.on('close', () => clearTimeout(late));
  res.on('data', (b: Buffer) => { left -= b.length; if (left < 0) res.destroy(); });
}

/** Sends the request and waits for the first lines of the answer. */
async function answerTo(target: URL, call: Call, a: Asking): Promise<IncomingMessage> {
  const mod = target.protocol === 'https:' ? https : http;
  for (let agent: false | undefined; ; agent = false) {
    let req: http.ClientRequest | undefined;
    let connected = false;
    try {
      return await new Promise<IncomingMessage>((resolve, reject) => {
        req = mod.get(target, {
          agent,
          lookup: guardedLookup(a.opts),
          signal: a.signal,
          headers: { ...GAME_REQUEST_HEADERS, Accept: '*/*', 'Accept-Encoding': 'identity' },
        }, resolve);
        req.on('error', reject);
        req.on('socket', (s) => { if (s.connecting) s.once('connect', () => { connected = true; }); else connected = true; });
        call.cut = (why) => { req!.destroy(why); };
      });
    } catch (err) {
      if (err instanceof FetchError || a.signal.aborted) throw err;
      if (/local network|this PC/.test(String((err as Error)?.message))) throw new FetchError('address refused', 'unreachable');
      const closed = connected && (err as NodeJS.ErrnoException)?.code === 'ECONNRESET';
      // a connection that was kept from the file before may have been closed meanwhile: ask on a new one
      if (closed && req?.reusedSocket && agent !== false) continue;
      throw closed ? new FetchError('closed', 'closed') : new FetchError('no connection', 'unreachable');
    }
  }
}

const KIND_WORD: Record<ServerFileKind, string> = { map: 'map', wad: 'texture', model: 'model', sprite: 'sprite', sound: 'sound', sky: 'picture' };
function tooLarge(limit: number): string { return `larger than ${Math.round(limit / (1024 * 1024))} MB`; }

// ------------------------------------------------------------------ jobs

export interface ContentRequestFile { path: string; name: string }
export interface ContentJob {
  id: string;
  state: 'running' | 'done' | 'stopped';
  /** Files asked for and files finished (fetched or failed). */
  total: number;
  done: number;
  bytes: number;
  /** The file being fetched right now, for the progress line. */
  current: string;
  fetched: { path: string; bytes: number }[];
  failed: { path: string; reason: string }[];
}

const jobs = new Map<string, { job: ContentJob; ctrl: AbortController; finished: Promise<void> }>();
let nextJob = 1;

/** Addresses that cost waiting time and sent nothing: when that was (0: the person has asked again since),
 *  and how many files they were asked for in vain. */
const silentAddresses = new Map<string, { at: number; files: number }>();

/** Notes that a demo uses these files now, so they are not the first to go when the folder is full. */
async function noteUse(files: string[]): Promise<void> {
  if (!files.length) return;
  const all = await index.entries();
  // a file without an entry (the list was damaged once) gets one again
  const found = new Map<string, IndexEntry>();
  for (const f of files) {
    if (all[f]) continue;
    const st = await fsp.stat(path.join(CONTENT_DIR, f)).catch(() => null);
    if (st?.isFile()) found.set(f, { from: '', bytes: st.size, at: st.mtime.toISOString() });
  }
  const used = new Date().toISOString();
  await index.change((idx) => {
    let changed = false;
    for (const f of files) {
      const e = idx[f] ?? found.get(f);
      if (e) { idx[f] = { ...e, used }; changed = true; }
    }
    return changed;
  });
}

let partsRemoved: Promise<void> | null = null;
/** Deletes the half files of a run that was closed in the middle of a fetch. Once per run, before
 *  the first fetch. */
function removeOldParts(): Promise<void> {
  partsRemoved ??= (async () => {
    for (const f of await filesBelow(CONTENT_DIR)) if (f.path.endsWith('.part')) await fsp.rm(f.path, { force: true }).catch(() => {});
  })();
  return partsRemoved;
}

/** Every file below a folder, with its size and date. */
async function filesBelow(dir: string): Promise<{ path: string; bytes: number; at: string }[]> {
  const out: { path: string; bytes: number; at: string }[] = [];
  let names: import('node:fs').Dirent[] = [];
  try { names = await fsp.readdir(dir, { withFileTypes: true }); } catch { return out; }
  for (const n of names) {
    const full = path.join(dir, n.name);
    if (n.isDirectory()) out.push(...await filesBelow(full));
    else if (n.isFile()) { try { const st = await fsp.stat(full); out.push({ path: full, bytes: st.size, at: st.mtime.toISOString() }); } catch { /* gone */ } }
  }
  return out;
}

/** Deletes the files used longest ago until the folder is a good way below its limit. `keep`: what the
 *  demo uses that is being opened. */
async function shrinkFolder(limit: number, keep: Set<string>): Promise<void> {
  const files = (await filesBelow(CONTENT_DIR)).map((f) => ({ ...f, rel: path.relative(CONTENT_DIR, f.path).replace(/\\/g, '/') }));
  let total = files.reduce((n, f) => n + f.bytes, 0);
  if (total <= limit) return;
  const idx = await index.entries();
  const lastUse = (f: { rel: string; at: string }) => idx[f.rel]?.used ?? idx[f.rel]?.at ?? f.at;
  // (a half file belongs to a download that is running)
  const old = files.filter((f) => !keep.has(f.rel) && !f.rel.endsWith('.part')).sort((a, b) => (lastUse(a) < lastUse(b) ? -1 : 1));
  const gone: string[] = [];
  for (const f of old) {
    if (total <= limit * 0.9) break;
    try { await fsp.rm(f.path); } catch { continue; }
    total -= f.bytes;
    gone.push(f.rel);
  }
  console.log(`[content] ${gone.length} fetched files used longest ago deleted, the folder has ${total} bytes now`);
  await index.change((all) => { for (const f of gone) delete all[f]; return gone.length > 0; });
}

/** For tests: resolves when the use of the files asked for last is noted. */
export function useNoted(): Promise<void> { return noting; }
let noting: Promise<void> = Promise.resolve();

/** Which of these game paths no search folder has (`has` = the search of /api/file). */
export async function missingFiles(paths: string[], has: (rel: string) => Promise<boolean>): Promise<string[]> {
  const out: string[] = [];
  const ours: string[] = [];
  for (const p of paths.slice(0, MAX_FILES)) {
    if (typeof p !== 'string') continue;
    const rel = normalizePath(p);
    if (!rel) continue;
    if (!(await has(rel))) out.push(rel);
    else ours.push(rel);
  }
  noting = noteUse(ours).catch((err: unknown) => console.warn(`[content] the use of fetched files could not be noted: ${(err as Error)?.message ?? err}`));
  return out;
}

/**
 * Start fetching files from a demo's download address. Each file's `name` (as the server wrote it)
 * must be the same path as `path` apart from case; files of other kinds, and files some folder
 * already has, are skipped without a request. Class Asking says how long is waited for whom.
 */
export function startContentJob(address: string, files: ContentRequestFile[], has: (rel: string) => Promise<boolean>, opts: FetchOptions = {}): ContentJob | string {
  const base = cleanAddress(address);
  const checked = base ? checkAddress(base, opts) : 'The demo names no download address.';
  if (typeof checked === 'string') return checked;
  if (off()) return 'Fetching is off in this test run.';
  interface Wanted { rel: string; kind: ServerFileKind; name: string }
  const list: Wanted[] = [];
  const seen = new Set<string>();
  for (const f of files.slice(0, MAX_FILES)) {
    if (!f || typeof f.path !== 'string' || typeof f.name !== 'string') continue;
    const safe = safeContentPath(f.path);
    if (!safe || seen.has(safe.rel) || normalizePath(f.name) !== safe.rel) continue;
    seen.add(safe.rel);
    list.push({ ...safe, name: f.name });
  }
  const id = `c${nextJob++}-${Date.now().toString(36)}`;
  const job: ContentJob = { id, state: 'running', total: list.length, done: 0, bytes: 0, current: '', fetched: [], failed: [] };
  /** Cancel, or the program is closing. */
  const ctrl = new AbortController();
  /** Nothing more can be saved, or the job is done: nothing stays open. */
  const enough = new AbortController();
  const before = silentAddresses.get(checked.origin);
  if (before && opts.again) before.at = 0;
  const ask = new Asking(checked, AbortSignal.any([ctrl.signal, enough.signal]), !!before && Date.now() - before.at < REMEMBERED_MS, opts);

  let running = 0;
  /** Files to ask for once more, and why the first try failed. */
  const later: { f: Wanted; why: string }[] = [];
  const fail = (f: Wanted, reason: string) => { job.failed.push({ path: f.rel, reason }); job.done++; };
  /** Fetches one file. Answers how it failed, null when it came. */
  const get = async (f: Wanted): Promise<FailKind | null> => {
    running++;
    ask.asked++;
    try {
      job.current = f.rel;
      const bytes = await download(fetchUrl(base, f.name), path.join(CONTENT_DIR, f.rel), f.kind, f.rel, ask);
      job.bytes += bytes;
      job.fetched.push({ path: f.rel, bytes });
      job.done++;
      return null;
    } catch (err) {
      if (ctrl.signal.aborted) return 'answer';
      const why = err instanceof FetchError ? err : new FetchError(ask.over || 'failed');
      if (why.kind === 'disk') { ask.end(why.message); enough.abort(); }
      if (why.busy && !ask.lastRound) later.push({ f, why: why.message }); else fail(f, why.message);
      return why.kind;
    } finally {
      if (!--running) ask.nobodyLeft();
    }
  };

  const finished = (async () => {
    await removeOldParts();
    const wanted: Wanted[] = [];
    for (const f of list) if (await has(f.rel)) job.done++; else wanted.push(f);
    // Some hosts say nothing at all about a file they do not have. The first files decide whether it is
    // worth going on, so they are the map, which every host has, and at the next try others than before.
    if (before && wanted.length) wanted.push(...wanted.splice(0, before.files % wanted.length));
    wanted.sort((a, b) => Number(b.kind === 'map') - Number(a.kind === 'map'));
    let next = 0;
    const worker = async () => {
      while (next < wanted.length && !ctrl.signal.aborted) {
        await ask.turn();
        const f = wanted[next];
        if (!f || ctrl.signal.aborted) return;
        next++;
        if (ask.over) fail(f, ask.over); else await get(f);
      }
    };
    await Promise.all(Array.from({ length: PARALLEL }, worker));
    // one after the other, and not for long: whoever is still silent now is not busy with something else
    ask.lastRound = true;
    let missed = 0, silent = 0;
    for (const { f, why } of later) {
      if (ctrl.signal.aborted) break;
      if (ask.over || silent >= PROBES || missed >= MISSED_IN_A_ROW) { fail(f, why); continue; }
      const how = await get(f);
      if (how === 'silent') silent++;
      missed = how === null || how === 'answer' ? 0 : missed + 1;
    }
    const lost = !enough.signal.aborted && ask.waited >= Math.min(1_000, (opts.firstAnswerMs ?? FIRST_ANSWER_MS) / 2);
    if (lost && (ask.over || !ask.files)) silentAddresses.set(checked.origin, { at: Date.now(), files: (before?.files ?? 0) + ask.asked });
    else if (ask.files) silentAddresses.delete(checked.origin);
    if (job.fetched.length) {
      const at = new Date().toISOString();
      await index.change((idx) => { for (const f of job.fetched) idx[f.path] = { from: base, bytes: f.bytes, at, used: at }; return true; });
      await shrinkFolder(opts.folderBytes ?? MAX_FOLDER_BYTES, new Set([...(opts.keep ?? []).map(normalizePath), ...job.fetched.map((f) => f.path)]));
    }
  })().catch((err: unknown) => {
    console.warn('[content] job failed', err);
  }).then(() => {
    enough.abort();
    job.state = ctrl.signal.aborted ? 'stopped' : 'done';
    job.current = '';
    console.log(`[content] ${base}: ${job.fetched.length} fetched (${job.bytes} bytes), ${job.failed.length} failed${ask.over ? ` (${ask.over})` : ''}${ctrl.signal.aborted ? ', stopped' : ''}`);
    setTimeout(() => jobs.delete(id), 10 * 60_000).unref();
  });
  jobs.set(id, { job, ctrl, finished });
  return job;
}

/** For tests: resolves when the job has ended. */
export function contentJobFinished(id: string): Promise<void> { return jobs.get(id)?.finished ?? Promise.resolve(); }

/** Stop every running fetch (the program is quitting). Resolves when their half files are gone. */
export async function stopAllContentJobs(): Promise<void> {
  for (const j of jobs.values()) j.ctrl.abort();
  await Promise.all([...jobs.values()].map((j) => j.finished));
}

/** How many fetches are running. */
export function activeContentJobs(): number { return [...jobs.values()].filter((j) => j.job.state === 'running').length; }

/** How much is in the folder of fetched files. */
export async function contentUsage(): Promise<{ files: number; bytes: number }> {
  if (!activeContentJobs()) await removeOldParts();
  const files = await filesBelow(CONTENT_DIR);
  return { files: files.length, bytes: files.reduce((n, f) => n + f.bytes, 0) };
}

/** Delete every fetched file. Refused while a fetch runs. */
export async function clearContent(): Promise<boolean> {
  if (activeContentJobs()) return false;
  await fsp.rm(CONTENT_DIR, { recursive: true, force: true });
  await index.clear();
  return true;
}

/** Deletes fetched files that turned out to be damaged, so that they are missing again and can be
 *  fetched once more. `find` is the search of /api/file: a damaged file of a game folder stays.
 *  Answers what is gone. */
export async function dropDamaged(files: string[], find: (rel: string) => Promise<string | null>): Promise<string[]> {
  const gone: string[] = [];
  for (const f of files.slice(0, MAX_FILES)) {
    const safe = safeContentPath(f);
    const full = safe && path.join(CONTENT_DIR, safe.rel);
    if (!safe || !full || await find(safe.rel) !== full) continue;
    try { await fsp.rm(full); } catch { continue; }
    console.warn(`[content] ${safe.rel} was damaged and is deleted`);
    gone.push(safe.rel);
  }
  if (gone.length) await index.change((all) => { for (const f of gone) delete all[f]; return true; });
  return gone;
}

// ------------------------------------------------------------------ routes

function sendJson(res: ServerResponse, code: number, body: unknown) {
  res.statusCode = code;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

async function readJson(req: IncomingMessage, limit: number): Promise<unknown> {
  if (!/^application\/json\b/i.test(req.headers['content-type'] ?? '')) throw new Error('The body must be JSON');
  const chunks: Buffer[] = [];
  let n = 0;
  for await (const c of req) {
    n += (c as Buffer).length;
    if (n > limit) throw new Error('The body is too large');
    chunks.push(c as Buffer);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
}

export interface ContentRouteOptions {
  /** The search of /api/file: the file for a game path, in a game folder or the folder of fetched files. */
  find: (rel: string) => Promise<string | null>;
  /** The setting "get missing server files". */
  fetchAllowed: () => Promise<boolean>;
}

const texts = (v: unknown): string[] => (Array.isArray(v) ? v.filter((f): f is string => typeof f === 'string') : []);

/** What a page may ask for besides the files (the rest of FetchOptions is not for pages). */
export function askedFor(body: { again?: unknown; keep?: unknown }): FetchOptions {
  return { again: body.again === true, keep: texts(body.keep) };
}

export async function contentRoutes(req: IncomingMessage, res: ServerResponse, url: URL, o: ContentRouteOptions): Promise<boolean> {
  if (!url.pathname.startsWith('/api/content/')) return false;
  const has = async (rel: string) => !!(await o.find(rel));
  switch (url.pathname) {
    case '/api/content/check': {
      if (req.method !== 'POST') { sendJson(res, 405, { error: 'POST only' }); return true; }
      let body: { files?: unknown };
      try { body = await readJson(req, 2 * 1024 * 1024) as { files?: unknown }; } catch (e) { sendJson(res, 400, { error: (e as Error).message }); return true; }
      sendJson(res, 200, { missing: await missingFiles(texts(body.files), has), fetchAllowed: await o.fetchAllowed() && !off() });
      return true;
    }
    case '/api/content/damaged': {
      if (req.method !== 'POST') { sendJson(res, 405, { error: 'POST only' }); return true; }
      let body: { files?: unknown };
      try { body = await readJson(req, 2 * 1024 * 1024) as { files?: unknown }; } catch (e) { sendJson(res, 400, { error: (e as Error).message }); return true; }
      sendJson(res, 200, { gone: await dropDamaged(texts(body.files), o.find) });
      return true;
    }
    case '/api/content/fetch': {
      if (req.method !== 'POST') { sendJson(res, 405, { error: 'POST only' }); return true; }
      let body: { address?: unknown; files?: unknown; again?: unknown; keep?: unknown };
      try { body = await readJson(req, 2 * 1024 * 1024) as typeof body; } catch (e) { sendJson(res, 400, { error: (e as Error).message }); return true; }
      if (!(await o.fetchAllowed())) { sendJson(res, 409, { error: 'Getting missing server files is switched off in Settings.' }); return true; }
      const job = startContentJob(String(body.address ?? ''), Array.isArray(body.files) ? body.files as ContentRequestFile[] : [], has, askedFor(body));
      if (typeof job === 'string') { sendJson(res, 422, { error: job }); return true; }
      sendJson(res, 200, job);
      return true;
    }
    case '/api/content/job': {
      const j = jobs.get(url.searchParams.get('id') ?? '');
      if (!j) { sendJson(res, 404, { error: 'no such job' }); return true; }
      sendJson(res, 200, j.job);
      return true;
    }
    case '/api/content/cancel': {
      if (req.method !== 'POST') { sendJson(res, 405, { error: 'POST only' }); return true; }
      jobs.get(url.searchParams.get('id') ?? '')?.ctrl.abort();
      res.statusCode = 204;
      res.end();
      return true;
    }
    case '/api/content/cache': {
      if (req.method === 'DELETE') {
        try {
          if (!(await clearContent())) { sendJson(res, 409, { error: 'Files are being fetched right now. Try again when the demo has opened.' }); return true; }
        } catch (err) {
          sendJson(res, 500, { error: `Not every file could be deleted. ${plainFileError(err, 'the folder of fetched files')}` });
          return true;
        }
        sendJson(res, 200, { files: 0, bytes: 0 });
        return true;
      }
      sendJson(res, 200, await contentUsage());
      return true;
    }
  }
  sendJson(res, 404, { error: 'unknown endpoint ' + url.pathname });
  return true;
}
