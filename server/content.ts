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
// Most servers of old demos are gone. An address that does not answer the first two requests within
// a few seconds is left alone for the next half hour, so such a demo opens almost at once.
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
import { readJsonFile, renameWithRetry, writeJsonFile } from './files.ts';
import { DATA_DIR } from './paths.ts';
import {
  cleanAddress, fetchUrl, HEAD_BYTES, kindOf, looksLike, MAX_FILE_BYTES, MAX_FILES, MAX_TOTAL_BYTES, normalizePath,
  type ServerFileKind,
} from '../src/core/serverfiles.ts';

/** Fetched files, laid out like a game folder. */
export const CONTENT_DIR = path.join(DATA_DIR, 'server-files');
/** Where each fetched file came from: { "<game path>": { from, bytes, at, used } }. `used` is the day a
 *  demo last asked for it. */
const INDEX_FILE = path.join(DATA_DIR, 'server-files.json');

/**
 * A file is asked for the way the game asks for it when a player joins the server: the game's
 * engine sends these two lines with every download (read from its hw.dll). Many file hosts of game
 * servers answer nothing else.
 */
export const GAME_REQUEST_HEADERS: Readonly<Record<string, string>> = { 'User-Agent': 'Half-Life', 'Cache-Control': 'no-cache' };

const REDIRECTS = 3;
/** Other hosts than the one in the demo that redirects of one demo may lead to. */
const OTHER_HOSTS = 3;
/** Longest wait for an address that has not answered anything yet. */
const FIRST_ANSWER_MS = 5_000;
/** Longest silence of an address that has answered, also in the middle of a file. */
const IDLE_MS = 20_000;
const PARALLEL = 4;
/** Files asked for while nobody knows whether the address answers at all. */
const PROBES = 2;
/** Silent requests in a row after which an address that did answer counts as gone. */
const SILENT_IN_A_ROW = 4;
/** An address that did not answer is not asked again for this long. */
const LEFT_ALONE_MS = 30 * 60_000;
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
  /** Ask an address again that did not answer a while ago. */
  again?: boolean;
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

// ------------------------------------------------------------------ one file

/** A short reason why a file was not fetched. `silent`: the address gave no answer at all. `disk`: the
 *  file could not be saved, so the next one could not either. */
class FetchError extends Error {
  readonly kind: 'silent' | 'disk' | 'other';
  constructor(reason: string, kind: 'silent' | 'disk' | 'other' = 'other') { super(reason); this.kind = kind; }
}

/** What the downloads of one job share. */
interface Asking {
  signal: AbortSignal;
  opts: FetchOptions;
  /** Milliseconds to wait for the answer to a request that goes out now. */
  patience(): number;
  /** The address answered something, whatever it was. */
  answered(): void;
  /** Counts a request to `host`; throws when the demo has used up its requests or hosts. */
  request(host: string): void;
  /** Counts bytes that arrived (negative: thrown away again); false when that is too much for one demo. */
  bytes(n: number): boolean;
}

/** The reason of files that were not asked for because their address was silent a while ago. */
const SILENT_BEFORE = 'silent before';

/** What a refused write says. */
const DISK_REASON: Record<string, string> = { ENOSPC: 'the disk is full', EROFS: 'the program cannot write to its own folder', EACCES: 'the program cannot write to its own folder', EPERM: 'the program cannot write to its own folder' };

/**
 * GET url into dest (through "<dest>.part"). Throws FetchError with a short reason: "HTTP 404",
 * "larger than 64 MB", "not a model file". Returns the byte count.
 */
async function download(url: string, dest: string, kind: ServerFileKind, rel: string, a: Asking, hops = 0): Promise<number> {
  const target = checkAddress(url, a.opts);
  if (typeof target === 'string') throw new FetchError('address refused');
  a.request(target.host);
  const mod = target.protocol === 'https:' ? https : http;
  const idle = a.opts.idleMs ?? IDLE_MS;
  const res = await new Promise<IncomingMessage>((resolve, reject) => {
    const req = mod.get(target, {
      lookup: guardedLookup(a.opts),
      signal: a.signal,
      headers: { ...GAME_REQUEST_HEADERS, Accept: '*/*', 'Accept-Encoding': 'identity' },
    }, (r) => { clearTimeout(timer); resolve(r); });
    // one clock for everything up to the answer: finding the host, connecting and waiting
    const timer = setTimeout(() => req.destroy(new FetchError('no answer', 'silent')), a.patience());
    req.on('error', (err) => { clearTimeout(timer); reject(err); });
  }).catch((err: unknown) => {
    if ((err as Error)?.name === 'AbortError' || err instanceof FetchError) throw err;
    if (/local network|this PC/.test(String((err as Error)?.message))) throw new FetchError('address refused');
    throw new FetchError('no connection', 'silent');
  });
  a.answered();
  const status = res.statusCode ?? 0;
  if ([301, 302, 303, 307, 308].includes(status)) {
    res.resume();
    const loc = res.headers.location;
    if (!loc || hops >= REDIRECTS) throw new FetchError('too many redirects');
    let next: string;
    try { next = new URL(loc, target).toString(); } catch { throw new FetchError('bad redirect'); }
    return download(next, dest, kind, rel, a, hops + 1);
  }
  if (status !== 200) { res.resume(); throw new FetchError(`HTTP ${status}`); }
  if (Number(res.headers['content-length'] ?? 0) > MAX_FILE_BYTES) { res.destroy(); throw new FetchError(tooLarge(MAX_FILE_BYTES)); }

  const part = `${dest}.part`;
  let bytes = 0;
  let counted = 0;
  let head = Buffer.alloc(0);
  let checked = false;
  const check = new Transform({
    transform(chunk: Buffer, _enc, next) {
      bytes += chunk.length;
      if (bytes > MAX_FILE_BYTES) { next(new FetchError(tooLarge(MAX_FILE_BYTES))); return; }
      counted += chunk.length;
      if (!a.bytes(chunk.length)) { next(new FetchError('the size limit for one demo is reached')); return; }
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
    res.setTimeout(idle, () => res.destroy(new FetchError('no answer', 'silent')));
    // pipeline ends all three when one fails: the disk, the checks, the connection or Cancel
    await pipeline(res, check, createWriteStream(part), { signal: a.signal });
    await renameWithRetry(part, dest, 3_000);
    return bytes;
  } catch (err) {
    res.destroy();
    a.bytes(-counted);
    await fsp.rm(part, { force: true, recursive: true }).catch(() => {});
    if (err instanceof FetchError || a.signal.aborted) throw err;
    const code = (err as NodeJS.ErrnoException)?.code ?? '';
    if ((err as NodeJS.ErrnoException)?.syscall && DISK_REASON[code]) throw new FetchError(DISK_REASON[code], code === 'ENOSPC' || code === 'EROFS' ? 'disk' : 'other');
    throw new FetchError((err as NodeJS.ErrnoException)?.path ? 'it could not be saved' : 'the download broke off');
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

/** Addresses that did not answer, and when that was. */
const silentAddresses = new Map<string, number>();

function leftAlone(base: string): boolean {
  const at = silentAddresses.get(new URL(base).origin);
  return at !== undefined && Date.now() - at < LEFT_ALONE_MS;
}

interface IndexEntry { from: string; bytes: number; at: string; used?: string }

async function readIndex(): Promise<Record<string, IndexEntry>> {
  const r = await readJsonFile(INDEX_FILE);
  return r.kind === 'found' && !Array.isArray(r.value) ? r.value as Record<string, IndexEntry> : {};
}

/** One change of the index after the other: two demos may finish at the same moment. */
let indexTurn: Promise<unknown> = Promise.resolve();
function changeIndex(change: (idx: Record<string, IndexEntry>) => boolean | Promise<boolean>): Promise<void> {
  const mine = indexTurn.then(async () => {
    const idx = await readIndex();
    if (await change(idx)) await writeJsonFile(INDEX_FILE, idx);
  }).catch((err: unknown) => console.warn(`[content] the list of fetched files could not be written: ${(err as Error)?.message ?? err}`));
  indexTurn = mine;
  return mine;
}

const today = () => new Date().toISOString().slice(0, 10);

/** Notes that a demo asked for these files, so they are not the first to go when the folder is full. */
function noteUse(paths: string[]): Promise<void> {
  if (!paths.length) return Promise.resolve();
  return changeIndex((idx) => {
    const day = today();
    let changed = false;
    for (const f of paths) if (idx[f] && idx[f].used !== day) { idx[f].used = day; changed = true; }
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

/** Every file below a folder, with its size. */
async function filesBelow(dir: string): Promise<{ path: string; bytes: number }[]> {
  const out: { path: string; bytes: number }[] = [];
  let names: import('node:fs').Dirent[] = [];
  try { names = await fsp.readdir(dir, { withFileTypes: true }); } catch { return out; }
  for (const n of names) {
    const full = path.join(dir, n.name);
    if (n.isDirectory()) out.push(...await filesBelow(full));
    else if (n.isFile()) { try { out.push({ path: full, bytes: (await fsp.stat(full)).size }); } catch { /* gone */ } }
  }
  return out;
}

/** Deletes the files used longest ago until the folder is a good way below its limit. The ones
 *  fetched just now stay. */
async function shrinkFolder(limit: number, keep: Set<string>): Promise<void> {
  const files = await filesBelow(CONTENT_DIR);
  let total = files.reduce((n, f) => n + f.bytes, 0);
  if (total <= limit) return;
  await changeIndex(async (idx) => {
    const rel = (f: string) => path.relative(CONTENT_DIR, f).replace(/\\/g, '/');
    const lastUse = (r: string) => idx[r]?.used ?? idx[r]?.at ?? '';
    const old = files.filter((f) => !keep.has(rel(f.path))).sort((a, b) => lastUse(rel(a.path)).localeCompare(lastUse(rel(b.path))));
    let gone = 0;
    for (const f of old) {
      if (total <= limit * 0.9) break;
      try { await fsp.rm(f.path); } catch { continue; }
      total -= f.bytes;
      gone++;
      delete idx[rel(f.path)];
    }
    console.log(`[content] ${gone} fetched files used longest ago deleted, the folder has ${total} bytes now`);
    return gone > 0;
  });
}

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
  void noteUse(ours);
  return out;
}

/**
 * Start fetching files from a demo's download address. Each file's `name` (as the server wrote it)
 * must be the same path as `path` apart from case; files of other kinds, and files some folder
 * already has, are skipped without a request.
 *
 * The first two files are asked for alone. When both get no answer the address counts as gone: the
 * rest is not asked for, and the next demo of that server does not wait for it either.
 */
export function startContentJob(address: string, files: ContentRequestFile[], has: (rel: string) => Promise<boolean>, opts: FetchOptions = {}): ContentJob | string {
  const base = cleanAddress(address);
  const checked = base ? checkAddress(base, opts) : 'The demo names no download address.';
  if (typeof checked === 'string') return checked;
  if (off()) return 'Fetching is off in this test run.';
  const list: { rel: string; kind: ServerFileKind; name: string }[] = [];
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
  /** No further file is worth asking for (the reason every remaining file gets). */
  const enough = new AbortController();
  let gaveUp = '';
  const giveUp = (reason: string) => { if (!gaveUp) { gaveUp = reason; enough.abort(); known(); } };
  /** Resolves when the address has answered or was given up. */
  let known!: () => void;
  const isKnown = new Promise<void>((r) => { known = r; });

  if (opts.again) silentAddresses.delete(checked.origin);
  let alive = false;
  let silent = 0;
  let requests = 0;
  let arrived = 0;
  const hosts = new Set<string>([checked.host]);
  const ask: Asking = {
    signal: AbortSignal.any([ctrl.signal, enough.signal]),
    opts,
    patience: () => (alive ? opts.idleMs ?? IDLE_MS : opts.firstAnswerMs ?? FIRST_ANSWER_MS),
    answered: () => { alive = true; silent = 0; known(); },
    request: (host) => {
      if (++requests > MAX_REQUESTS) throw new FetchError('the demo asks for too many files');
      hosts.add(host);
      if (hosts.size > OTHER_HOSTS + 1) throw new FetchError('too many redirects');
    },
    bytes: (n) => { arrived += n; return arrived <= (opts.totalBytes ?? MAX_TOTAL_BYTES); },
  };

  const finished = (async () => {
    await removeOldParts();
    if (leftAlone(base)) gaveUp = SILENT_BEFORE;
    const wanted: typeof list = [];
    for (const f of list) if (await has(f.rel)) job.done++; else wanted.push(f);
    const probes = Math.min(PROBES, wanted.length);
    let next = 0;
    const worker = async (n: number) => {
      if (n >= PROBES) await isKnown;
      while (next < wanted.length && !ctrl.signal.aborted) {
        const f = wanted[next++];
        try {
          if (gaveUp) throw new FetchError(gaveUp);
          job.current = f.rel;
          const bytes = await download(fetchUrl(base, f.name), path.join(CONTENT_DIR, f.rel), f.kind, f.rel, ask);
          job.bytes += bytes;
          job.fetched.push({ path: f.rel, bytes });
        } catch (err) {
          if (ctrl.signal.aborted) return;
          const why = err instanceof FetchError ? err : null;
          if (why && why.kind !== 'silent') known();
          if (why?.kind === 'silent' && ++silent >= (alive ? SILENT_IN_A_ROW : probes)) {
            silentAddresses.set(checked.origin, Date.now());
            giveUp(why.message);
          }
          if (why?.kind === 'disk') giveUp(why.message);
          job.failed.push({ path: f.rel, reason: why?.message ?? (gaveUp || 'failed') });
        } finally {
          job.done++;
        }
      }
      if (n < PROBES) known(); // the list is done or Cancel was pressed: nobody else will say it
    };
    if (gaveUp) known();
    await Promise.all(Array.from({ length: PARALLEL }, (_, n) => worker(n)));
    if (job.fetched.length) {
      const at = new Date().toISOString();
      await changeIndex((idx) => { for (const f of job.fetched) idx[f.path] = { from: base, bytes: f.bytes, at, used: today() }; return true; });
      await shrinkFolder(opts.folderBytes ?? MAX_FOLDER_BYTES, new Set(job.fetched.map((f) => f.path)));
    }
  })().catch((err: unknown) => {
    console.warn('[content] job failed', err);
  }).then(() => {
    job.state = ctrl.signal.aborted ? 'stopped' : 'done';
    job.current = '';
    console.log(`[content] ${base}: ${job.fetched.length} fetched (${job.bytes} bytes), ${job.failed.length} failed${gaveUp ? ` (${gaveUp})` : ''}${ctrl.signal.aborted ? ', stopped' : ''}`);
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
  await fsp.rm(INDEX_FILE, { force: true });
  return true;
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
  /** The search of /api/file: true when a game folder or the folder of fetched files has the path. */
  has: (rel: string) => Promise<boolean>;
  /** The setting "get missing server files". */
  fetchAllowed: () => Promise<boolean>;
}

export async function contentRoutes(req: IncomingMessage, res: ServerResponse, url: URL, o: ContentRouteOptions): Promise<boolean> {
  if (!url.pathname.startsWith('/api/content/')) return false;
  switch (url.pathname) {
    case '/api/content/check': {
      if (req.method !== 'POST') { sendJson(res, 405, { error: 'POST only' }); return true; }
      let body: { files?: unknown };
      try { body = await readJson(req, 2 * 1024 * 1024) as { files?: unknown }; } catch (e) { sendJson(res, 400, { error: (e as Error).message }); return true; }
      const files = Array.isArray(body.files) ? body.files.filter((f): f is string => typeof f === 'string') : [];
      sendJson(res, 200, { missing: await missingFiles(files, o.has), fetchAllowed: await o.fetchAllowed() && !off() });
      return true;
    }
    case '/api/content/fetch': {
      if (req.method !== 'POST') { sendJson(res, 405, { error: 'POST only' }); return true; }
      let body: { address?: unknown; files?: unknown; again?: unknown };
      try { body = await readJson(req, 2 * 1024 * 1024) as { address?: unknown; files?: unknown; again?: unknown }; } catch (e) { sendJson(res, 400, { error: (e as Error).message }); return true; }
      if (!(await o.fetchAllowed())) { sendJson(res, 409, { error: 'Getting missing server files is switched off in Settings.' }); return true; }
      const job = startContentJob(String(body.address ?? ''), Array.isArray(body.files) ? body.files as ContentRequestFile[] : [], o.has, { again: body.again === true });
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
        if (!(await clearContent())) { sendJson(res, 409, { error: 'Files are being fetched right now. Try again when the demo has opened.' }); return true; }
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
