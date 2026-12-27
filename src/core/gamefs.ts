// Read-only access to the user's installed game files (via the local server).
// Paths are game-relative, e.g. "maps/de_dust2.bsp", "models/player/gign/gign.mdl",
// "sprites/hud.txt", "sound/weapons/ak47-1.wav", "gfx/env/desertup.tga".
// The server searches cstrike, cstrike_downloads, valve, valve_downloads in that order.

export interface GameFS {
  /** File bytes, or null when no search folder has it. The files that were asked for last are kept. */
  read(path: string): Promise<Uint8Array | null>;
  /** File as latin1 text (game text files are not UTF-8), or null. */
  readText(path: string): Promise<string | null>;
  /** Like readText, for files that are often missing (the player's .cfg files): the server answers
   *  204 instead of 404 for them, so the browser logs no failed request. Shares readText's cache. */
  readTextIfExists?(path: string): Promise<string | null>;
  /** Ask again for files that were not there (after missing server files were fetched), and for `also`
   *  (files that are not there any more, or not the same). */
  forgetMissing?(also?: string[]): Promise<void>;
}

/**
 * The same files. `arrived` is called for every file that comes in, once whatever waited for it has
 * had its turn, so somebody who shows what is made of the files can look again.
 */
export function noticeFiles(fs: GameFS, arrived: () => void): GameFS {
  const notice = <T>(file: Promise<T>): Promise<T> => {
    file.then(() => { setTimeout(arrived, 0); }, () => {});
    return file;
  };
  const out: GameFS = { read: (p) => notice(fs.read(p)), readText: (p) => notice(fs.readText(p)) };
  if (fs.readTextIfExists) out.readTextIfExists = (p) => notice(fs.readTextIfExists!(p));
  if (fs.forgetMissing) out.forgetMissing = (also) => fs.forgetMissing!(also);
  return out;
}

/** Bytes of files that are kept: what a map needs (its own files and the game's textures, about 50 MB) and
 *  something of the maps before it. */
const KEEP_BYTES = 96 * 1024 * 1024;

interface Kept { file: Promise<Uint8Array | null>; /** 0 while it is read, and for one that is not there. */ bytes: number }

export class HttpGameFS implements GameFS {
  /** By path, the one that was asked for last at the end. */
  private cache = new Map<string, Kept>();
  private bytes = 0;
  private base: string;
  private keep: number;
  constructor(base = '', keep = KEEP_BYTES) {
    this.base = base;
    this.keep = keep;
  }

  read(path: string): Promise<Uint8Array | null> {
    return this.load(path, false);
  }

  async readText(path: string): Promise<string | null> {
    const b = await this.read(path);
    return b ? latin1(b) : null;
  }

  async readTextIfExists(path: string): Promise<string | null> {
    const b = await this.load(path, true);
    return b ? latin1(b) : null;
  }

  async forgetMissing(also: string[] = []): Promise<void> {
    for (const p of also) this.drop(normalizeGamePath(p));
    await Promise.all([...this.cache].map(async ([key, k]) => {
      if ((await k.file) === null && this.cache.get(key) === k) this.drop(key);
    }));
  }

  private drop(key: string): void {
    this.bytes -= this.cache.get(key)?.bytes ?? 0;
    this.cache.delete(key);
  }

  /** A file is in. When there are too many now, those that were asked for longest ago go; they are read again when
   *  somebody needs them. */
  private arrived(key: string, k: Kept, file: Uint8Array | null): void {
    if (!file || this.cache.get(key) !== k) return;
    k.bytes = file.length;
    this.bytes += k.bytes;
    for (const [old, o] of this.cache) {
      if (this.bytes <= this.keep) break;
      if (o.bytes && o !== k) this.drop(old);
    }
  }

  /** optional: GET /api/file with optional=1 (204 when missing). Same cache either way, since the
   *  answer is the same: the bytes, or null. */
  private load(path: string, optional: boolean): Promise<Uint8Array | null> {
    const key = normalizeGamePath(path), there = this.cache.get(key);
    const k: Kept = there ?? {
      file: fetch(`${this.base}/api/file?path=${encodeURIComponent(key)}${optional ? '&optional=1' : ''}`).then(async (r) => {
        if (!r.ok || r.status === 204) {
          // read the (empty or short) answer to its end: an unread one shows as cancelled in DevTools
          await r.arrayBuffer().catch(() => {});
          return null;
        }
        return new Uint8Array(await r.arrayBuffer());
      }, () => null),
      bytes: 0,
    };
    // (to the end)
    this.cache.delete(key);
    this.cache.set(key, k);
    if (!there) void k.file.then((file) => this.arrived(key, k, file), () => {});
    return k.file;
  }
}

export function normalizeGamePath(p: string): string {
  return p.replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase();
}

export function latin1(b: Uint8Array, start = 0, end = b.length): string {
  let s = '';
  for (let i = start; i < end; i++) s += String.fromCharCode(b[i]);
  return s;
}

/** Zero-terminated latin1 string inside a fixed-size field. */
export function cString(b: Uint8Array, start: number, maxLen: number): string {
  let end = start;
  const lim = Math.min(b.length, start + maxLen);
  while (end < lim && b[end] !== 0) end++;
  return latin1(b, start, end);
}

/** Fetch a demo file from the local server by its full path (from /api/demos). */
export async function fetchDemo(path: string, onProgress?: (loaded: number, total: number) => void): Promise<Uint8Array> {
  const r = await fetch(`/api/demo?path=${encodeURIComponent(path)}`);
  if (!r.ok || !r.body) throw new Error(`Could not load demo (${r.status})`);
  const total = Number(r.headers.get('Content-Length') ?? 0);
  const out = new Uint8Array(total || 0);
  if (!total) return new Uint8Array(await r.arrayBuffer());
  const reader = r.body.getReader();
  let off = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    out.set(value, off);
    off += value.length;
    onProgress?.(off, total);
  }
  return out;
}
