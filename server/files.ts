// Files the program must not lose: a write that leaves either the old file or the whole new one,
// a rename that waits while another program holds the file, and plain sentences for what went wrong.
import { promises as fsp } from 'node:fs';
import path from 'node:path';

/** What Windows answers while a virus scanner, a backup or OneDrive has a file open. */
const HELD = new Set(['EBUSY', 'EPERM', 'EACCES']);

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
 *  tried again for up to `waitMs`; the last error is thrown. */
export async function renameWithRetry(from: string, to: string, waitMs = 15_000): Promise<void> {
  const until = performance.now() + waitMs;
  for (let ms = 50; ; ms = Math.min(1000, ms * 2)) {
    try {
      await fsp.rename(from, to);
      return;
    } catch (err) {
      const left = until - performance.now();
      if (!isHeld(err) || left <= 0) throw err;
      await pause(Math.min(ms, left));
    }
  }
}

let written = 0;

/** Writes a file so that a crash, a power cut or a full disk leaves the old one as it was: the new
 *  one is written next to it, flushed to the disk and then takes its name. */
export async function writeFileSafely(file: string, data: string | Uint8Array, waitMs = 5_000): Promise<void> {
  await fsp.mkdir(path.dirname(file), { recursive: true });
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

export function writeJsonFile(file: string, value: unknown): Promise<void> {
  return writeFileSafely(file, JSON.stringify(value, null, 2));
}

/** `none`: there is no such file. `damaged`: it is there but holds no JSON object or list; it was
 *  put aside under `keptAs` (null when even that failed). `failed`: it could not be read at all. */
export type JsonRead =
  | { kind: 'found'; value: unknown }
  | { kind: 'none' }
  | { kind: 'damaged'; keptAs: string | null }
  | { kind: 'failed'; error: unknown };

/** Reads a JSON file the program wrote itself. A damaged one is never written over: it is renamed
 *  to "<name>.damaged.json" first, so what was left of it can still be looked at. */
export async function readJsonFile(file: string): Promise<JsonRead> {
  let text: string;
  try {
    text = await fsp.readFile(file, 'utf8');
  } catch (err) {
    return codeOf(err) === 'ENOENT' ? { kind: 'none' } : { kind: 'failed', error: err };
  }
  try {
    const value: unknown = JSON.parse(text);
    if (value && typeof value === 'object') return { kind: 'found', value };
  } catch { /* not JSON */ }
  const keptAs = `${file.replace(/\.json$/i, '')}.damaged.json`;
  try {
    await renameWithRetry(file, keptAs, 1_000);
    return { kind: 'damaged', keptAs };
  } catch {
    return { kind: 'damaged', keptAs: null };
  }
}

/** A plain sentence for a file operation that failed. `where` is the folder or file as the person
 *  knows it. */
export function plainFileError(err: unknown, where: string): string {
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
