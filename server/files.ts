// Files the program must not lose: a write that leaves either the old file or the whole new one,
// a rename that waits while another program holds the file, lists that are changed entry by entry, and
// plain sentences for what went wrong.
import { promises as fsp } from 'node:fs';
import path from 'node:path';

/** What Windows answers while a virus scanner, a backup or OneDrive has a file open. */
const HELD = new Set(['EBUSY', 'EPERM', 'EACCES']);

/** An error whose message is a plain sentence for the person. */
export class PlainError extends Error {}

export const codeOf = (err: unknown): string => (err as NodeJS.ErrnoException | undefined)?.code ?? '';
export const isHeld = (err: unknown): boolean => HELD.has(codeOf(err));

/** Waits `ms`, or less when `stop` fires. */
export function pause(ms: number, stop?: AbortSignal): Promise<void> {
  return new Promise<void>((resolve) => {
    if (stop?.aborted) { resolve(); return; }
    const done = () => { clearTimeout(timer); stop?.removeEventListener('abort', done); resolve(); };
    const timer = setTimeout(done, ms);
    stop?.addEventListener('abort', done);
  });
}

/** Renames a file (over an existing one, if there is one). While another program holds it, it is
 *  tried again for up to `waitMs`, or until `stop` fires; the last error is thrown. */
export async function renameWithRetry(from: string, to: string, waitMs = 15_000, stop?: AbortSignal): Promise<void> {
  const until = performance.now() + waitMs;
  for (let ms = 50; ; ms = Math.min(1000, ms * 2)) {
    try {
      await fsp.rename(from, to);
      return;
    } catch (err) {
      const left = until - performance.now();
      if (!isHeld(err) || left <= 0) throw err;
      await pause(Math.min(ms, left), stop);
      if (stop?.aborted) throw err;
    }
  }
}

/** Makes a folder, and the ones above it, when it is not there. (Windows refuses to make the top of a drive,
 *  D:\, also when it is there.) */
export async function makeFolder(dir: string): Promise<void> {
  try { await fsp.mkdir(dir, { recursive: true }); } catch (err) {
    if (!(await fsp.stat(dir).then((s) => s.isDirectory(), () => false))) throw err;
  }
}

let written = 0;

/** Writes a file so that a crash, a power cut or a full disk leaves the old one as it was: the new
 *  one is written next to it, flushed to the disk and then takes its name. */
export async function writeFileSafely(file: string, data: string | Uint8Array, waitMs = 5_000): Promise<void> {
  await makeFolder(path.dirname(file));
  const tmp = `${file}.${process.pid}-${++written}.tmp`;
  try {
    const fh = await fsp.open(tmp, 'w');
    try {
      await fh.writeFile(data);
      await fh.sync();
    } finally {
      await fh.close();
    }
    await renameWithRetry(tmp, file, waitMs);
  } catch (err) {
    await fsp.rm(tmp, { force: true }).catch(() => {});
    throw err;
  }
}

export function writeJsonFile(file: string, value: unknown, waitMs?: number): Promise<void> {
  return writeFileSafely(file, JSON.stringify(value, null, 2), waitMs);
}

/** `none`: there is no such file. `damaged`: it is there but holds no JSON object or list; it was
 *  put aside under `keptAs` (null when even that failed). `failed`: it could not be read at all. */
export type JsonRead =
  | { kind: 'found'; value: unknown }
  | { kind: 'none' }
  | { kind: 'damaged'; keptAs: string | null }
  | { kind: 'failed'; error: unknown };

/** Renames a damaged file to "<name>.damaged.json". Answers that name, or null when even that failed. */
export async function putAside(file: string): Promise<string | null> {
  const keptAs = `${file.replace(/\.json$/i, '')}.damaged.json`;
  try { await renameWithRetry(file, keptAs, 1_000); return keptAs; } catch { return null; }
}

/** Reads a JSON file the program wrote itself. A damaged one is never written over: it is renamed
 *  to "<name>.damaged.json" first, so what was left of it can still be looked at. Whoever writes next
 *  must do so only after `found` and `none`, and after `damaged` only when it was put aside: a file that
 *  could not be read is most likely whole, and only held by another program for a while. */
export async function readJsonFile(file: string): Promise<JsonRead> {
  let text: string;
  try {
    text = await fsp.readFile(file, 'utf8');
  } catch (err) {
    return codeOf(err) === 'ENOENT' ? { kind: 'none' } : { kind: 'failed', error: err };
  }
  try {
    // (an editor may have put a byte order mark in front)
    const value: unknown = JSON.parse(text.replace(/^\uFEFF/, ''));
    if (value && typeof value === 'object') return { kind: 'found', value };
  } catch { /* not JSON */ }
  return { kind: 'damaged', keptAs: await putAside(file) };
}

type Change<T> = (entries: Record<string, T>) => boolean;

/**
 * A JSON file with one entry per thing (the downloaded demos, the fetched files) that is changed entry
 * by entry, one change after the other. While it cannot be read or written, nothing in it is replaced:
 * the changes wait, are part of every answer already, and are written once the file is free again.
 */
export class EntryFile<T> {
  private readonly file: string;
  private readonly tryAgainMs: number;
  /** What was read last, with the changes that wait. */
  private known: Record<string, T> = {};
  private waiting: Change<T>[] = [];
  private turn: Promise<unknown> = Promise.resolve();
  private later: ReturnType<typeof setTimeout> | null = null;
  /** The last write was refused: from then on it is tried once each time, and nobody waits for it. */
  private refused = false;
  /** The file could not be read the last time, so nobody knows whether there is more in it. */
  held = false;

  constructor(file: string, tryAgainMs = 5_000) { this.file = file; this.tryAgainMs = tryAgainMs; }

  /** All entries. */
  entries(): Promise<Record<string, T>> {
    return this.inTurn(async () => { await this.settle(); return this.known; });
  }

  /** Changes entries: `change` gets all of them and says whether it changed any. It may be called again
   *  with entries that were read anew. Resolves when the file is written, or cannot be right now. */
  change(change: Change<T>): Promise<void> {
    return this.inTurn(async () => { this.waiting.push(change); await this.settle(change); });
  }

  /** Forgets everything and deletes the file. */
  clear(): Promise<void> {
    return this.inTurn(async () => {
      await fsp.rm(this.file, { force: true });
      this.known = {};
      this.waiting = [];
    });
  }

  private inTurn<R>(work: () => Promise<R>): Promise<R> {
    const mine = this.turn.then(work);
    this.turn = mine.catch(() => {});
    return mine;
  }

  /** Reads the file and writes the changes that wait. `newest`: the one that is not in `known` yet. */
  private async settle(newest?: Change<T>): Promise<void> {
    const r = await this.read();
    this.held = !r;
    if (!r) { newest?.(this.known); this.tryLater('it could not be read'); return; }
    const now = r.entries;
    let changed = r.lost && Object.keys(now).length > 0;
    for (const c of this.waiting) if (c(now)) changed = true;
    this.known = now;
    if (changed) {
      try { await writeJsonFile(this.file, now, this.refused ? 0 : undefined); this.refused = false; } catch (err) { this.refused = true; this.tryLater(String((err as Error)?.message ?? err)); return; }
    }
    this.waiting = [];
    if (this.later) { clearTimeout(this.later); this.later = null; }
  }

  /** null: it is there, but nobody knows what is in it right now. `lost`: it was damaged and is put aside;
   *  these are the entries that were known before. */
  private async read(): Promise<{ entries: Record<string, T>; lost: boolean } | null> {
    // (once it is known to be held, it is looked at once each time)
    for (let tries = this.later ? 1 : 4; ; ) {
      const r = await readJsonFile(this.file);
      if (r.kind === 'none') return { entries: {}, lost: false };
      if (r.kind === 'found' && !Array.isArray(r.value)) return { entries: r.value as Record<string, T>, lost: false };
      const aside = r.kind === 'damaged' ? r.keptAs : r.kind === 'found' ? await putAside(this.file) : null;
      if (aside) {
        console.warn(`[files] ${this.file} was damaged; it was put aside as ${path.basename(aside)}`);
        return { entries: this.known, lost: true };
      }
      if (--tries <= 0) return null;
      await pause(100);
    }
  }

  private tryLater(why: string): void {
    if (!this.waiting.length || this.later) return;
    console.warn(`[files] ${this.file} is not changed for now: ${why}`);
    this.later = setTimeout(() => { this.later = null; void this.inTurn(() => this.settle()).catch(() => {}); }, this.tryAgainMs);
    this.later.unref();
  }
}

/** Whether an error says that another program has the file open. A rename onto a file that is held fails
 *  with the code of a folder without the right to write, but there the new file could not be made either. */
export function heldByAnother(err: unknown): boolean {
  const code = codeOf(err);
  return code === 'EBUSY' || ((err as NodeJS.ErrnoException | undefined)?.syscall === 'rename' && HELD.has(code));
}

/** What comes from a drive that is not ready (an empty card reader), one that was pulled out while it was in
 *  use, and a PC on the network that is off. Most of what Windows says then has no code of its own. */
export const UNREACHABLE: ReadonlySet<string> = new Set(['UNKNOWN', 'EBADF', 'ECONNRESET', 'ECONNABORTED', 'ENOTCONN', 'ENETUNREACH', 'EHOSTUNREACH', 'ETIMEDOUT']);

/** A plain sentence for a file operation that failed. `where` is the folder or file as the person
 *  knows it. */
export function plainFileError(err: unknown, where: string): string {
  if (UNREACHABLE.has(codeOf(err))) return `${where} cannot be reached. Is the drive connected?`;
  switch (codeOf(err)) {
    case 'ENOSPC': return `The disk is full. There is no room left for ${where}.`;
    case 'EACCES': case 'EPERM': case 'EROFS': return `Windows does not let the program write to ${where}.`;
    case 'EBUSY': return `Another program is using ${where}.`;
    case 'ENOENT': case 'ENOTDIR': case 'ENODEV': case 'ENXIO': return `${where} is not there. Is the drive connected?`;
    case 'EMFILE': case 'ENFILE': return `Too many files are open, so ${where} could not be opened.`;
    case 'EIO': return `The disk reported an error at ${where}.`;
    default: {
      // the system's own text without its code and the call it came from
      const text = String((err as Error | undefined)?.message ?? err).replace(/^[A-Z]{3,}: /, '').replace(/, (open|write|rename|mkdir|read|close|stat|scandir|unlink|copyfile|fsync)\b.*$/, '');
      return `${where}: ${text}.`;
    }
  }
}
