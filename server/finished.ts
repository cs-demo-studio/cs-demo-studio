// A finished video is never lost over its name.
//
// A video is written as "<name>.mp4.part" and renamed when it is complete. In that second a virus
// scanner, a backup or OneDrive often has the new file open, and Windows does not rename a file that
// another program has open. So giveName
//   1. tries again for as long as it is told to;
//   2. gives the file its name as a second one (a hard link). That works while the file is open
//      elsewhere, takes no room and no time, and never writes over another file;
//   3. copies it to its name where the disk has no second names (memory sticks).
// When nothing of that works the complete file stays where it is, under its .part name.
//
// A marker in data/tmp says what a .part file is (Marker). By it the next start of the program deletes
// what never got finished, and gives a complete video its name after all (cleanUpAfter).
import { promises as fsp, createReadStream, createWriteStream } from 'node:fs';
import type { FileHandle } from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { codeOf, isHeld, plainFileError, pause, writeFileSafely } from './files.ts';

export interface Marker {
  part: string;
  /** `part` is complete, and this is the name it is to get. */
  whole?: string;
  /** The file has this name by now: `part` is only its other name, or what it was copied from. */
  named?: string;
  /** Where it is being copied to. */
  copy?: string;
  /** ffmpeg makes it, whose files can look whole before they are. */
  ffmpeg?: true;
}

/** Files that are written under a .part name (server/export.ts). */
const PART = /\.(mp4|dem|zip)\.part$/i;

export async function exists(p: string): Promise<boolean> {
  try { await fsp.access(p); return true; } catch { return false; }
}

/** "name.mp4", or "name (2).mp4", "name (3).mp4" ... when taken (a "name.mp4.part" of a running
 *  export counts as taken). */
export async function uniquePath(dir: string, base: string, ext = '.mp4'): Promise<string> {
  for (let i = 1; i < 10000; i++) {
    const p = path.join(dir, i === 1 ? `${base}${ext}` : `${base} (${i})${ext}`);
    if (!(await exists(p)) && !(await exists(p + '.part'))) return p;
  }
  throw new Error(`No free file name for ${base}${ext}`);
}

/** Written so that a crash leaves the marker as it was or as it should be. Without a marker nothing is
 *  lost either, only the next start does not know of the file. */
export async function writeMarker(file: string, m: Marker): Promise<void> {
  try { await writeFileSafely(file, JSON.stringify(m), 1_000); } catch (err) { console.warn(`[export] could not write ${file}: ${(err as Error).message}`); }
}

async function readMarker(file: string): Promise<Marker | null> {
  try {
    const m = JSON.parse(await fsp.readFile(file, 'utf8')) as Marker | null;
    return typeof m?.part === 'string' && PART.test(m.part) ? m : null;
  } catch { return null; }
}

/** Deletes a file; true when it is gone. (On a drive that was pulled out it is only out of reach.) */
export async function removed(file: string): Promise<boolean> {
  try { await fsp.rm(file, { force: true }); } catch { return false; }
  return exists(path.dirname(file));
}

/** Whether an MP4 of this program is complete. The page writes the sizes of its parts last, so an
 *  unfinished one has a part without a size, or ends in the middle of one. */
export async function isWholeVideo(file: string): Promise<boolean> {
  let fh: FileHandle;
  try { fh = await fsp.open(file, 'r'); } catch { return false; }
  try {
    const { size } = await fh.stat();
    const head = Buffer.alloc(16);
    let moov = false, mdat = false, at = 0;
    while (at + 8 <= size) {
      const { bytesRead } = await fh.read(head, 0, 16, at);
      if (bytesRead < 8) return false;
      let n = head.readUInt32BE(0);
      if (n === 1) n = bytesRead < 16 ? 0 : Number(head.readBigUInt64BE(8));
      if (n < 8) return false;
      const type = head.toString('latin1', 4, 8);
      if (type === 'moov') moov = true;
      if (type === 'mdat') mdat = true;
      at += n;
    }
    return at === size && moov && mdat;
  } catch {
    return false;
  } finally {
    await fh.close().catch(() => {});
  }
}

/** Where a complete file is in the end. `rest`: its .part name is still there too, because another
 *  program has the file open; it goes when that is over. */
export type Named = { file: string; rest: boolean } | { file: null; error: unknown };

export interface NameOptions {
  /** How long to wait for whoever has the file open. */
  waitMs?: number;
  /** No more waiting: the program is ending, or the person does not want to wait. */
  hurry?: AbortSignal;
}

/**
 * Gives the complete file `part` the name `wanted`, or the next free one when that is taken by now.
 * `marker` says what is going on for the case that the program ends in the middle, and is gone when
 * nothing is left to do.
 */
export async function giveName(part: string, wanted: string, marker: string, { waitMs = 15_000, hurry }: NameOptions = {}): Promise<Named> {
  await writeMarker(marker, { part, whole: wanted });
  let target = wanted;
  const ext = path.extname(wanted);
  // looked at right before each try: the name may have been taken while this waited
  const free = async (): Promise<string> => (target = await exists(target) ? await uniquePath(path.dirname(wanted), path.basename(wanted, ext), ext) : target);
  let error: unknown;
  const until = performance.now() + waitMs;
  for (let ms = 50; ; ms = Math.min(1000, ms * 2)) {
    try {
      await fsp.rename(part, await free());
      await removed(marker);
      return { file: target, rest: false };
    } catch (err) { error = err; }
    const left = until - performance.now();
    if (!isHeld(error) || left <= 0 || hurry?.aborted) break;
    await pause(Math.min(ms, left), hurry);
  }
  if (!(await exists(part))) return { file: null, error };
  console.warn(`[export] ${part} could not be renamed: ${(error as Error)?.message}`);
  if (await secondName(part, free) || await copied(part, free, marker, hurry)) {
    console.log(`[export] ${part} is ${target} now`);
    if (await removed(part)) { await removed(marker); return { file: target, rest: false }; }
    await writeMarker(marker, { part, named: target });
    void removeLater(part, marker);
    return { file: target, rest: true };
  }
  return { file: null, error };
}

async function secondName(part: string, free: () => Promise<string>): Promise<boolean> {
  for (let tries = 0; tries < 5; tries++) {
    try { await fsp.link(part, await free()); return true; } catch (err) { if (codeOf(err) !== 'EEXIST') return false; }
  }
  return false;
}

async function copied(part: string, free: () => Promise<string>, marker: string, hurry: AbortSignal | undefined): Promise<boolean> {
  if (hurry?.aborted) return false;
  const copy = `${part}.copy`;
  try {
    await writeMarker(marker, { part, whole: await free(), copy });
    await pipeline(createReadStream(part, { highWaterMark: 4 << 20 }), createWriteStream(copy, { highWaterMark: 4 << 20 }), { signal: hurry });
    // on the disk for sure: the original goes next
    const fh = await fsp.open(copy, 'r+');
    try { await fh.sync(); } finally { await fh.close(); }
    if (!(await sameSize(copy, part))) throw new Error('the copy is not complete');
    // (the scanner may look at the copy as well)
    for (let tries = 0; ; tries++) {
      try { await fsp.rename(copy, await free()); return true; } catch (err) {
        if (!isHeld(err) || tries >= 20 || hurry?.aborted) throw err;
        await pause(250, hurry);
      }
    }
  } catch (err) {
    console.warn(`[export] ${part} could not be copied: ${(err as Error)?.message}`);
    await removed(copy);
    return false;
  }
}

/** The files that removeLater is after (Windows does not tell large letters from small ones). */
const leaving = new Set<string>();
const nameOf = (file: string): string => path.resolve(file).toLowerCase();

/** A new file has this name: the one that was to be deleted is gone, for example with the drive that was
 *  pulled out, and the new one must not be taken for it. */
export function takenAgain(part: string): void { leaving.delete(nameOf(part)); }

/** Deletes a file that another program has open, once it lets go of it. After ten minutes that is left
 *  to the next start of the program, which finds the marker. */
export async function removeLater(part: string, marker: string): Promise<void> {
  const name = nameOf(part);
  leaving.add(name);
  for (let ms = 1000, all = 0; all < 600_000; all += ms, ms = Math.min(30_000, ms * 2)) {
    await new Promise<void>((r) => { setTimeout(r, ms).unref?.(); });
    if (!leaving.has(name) || await removed(part)) { leaving.delete(name); await removed(marker); return; }
  }
  leaving.delete(name);
}

/** Both are there and as large as each other. */
async function sameSize(a: string, b: string): Promise<boolean> {
  try { return (await fsp.stat(a)).size === (await fsp.stat(b)).size; } catch { return false; }
}

/**
 * What a program that is no longer running left behind, by its marker: an unfinished file is deleted, a
 * complete one gets its name. What cannot be settled now (the drive is not connected, another program has
 * the file open) keeps its marker for the next start.
 */
export async function cleanUpAfter(marker: string): Promise<void> {
  const m = await readMarker(marker);
  if (!m) { await removed(marker); return; }
  if (!(await exists(path.dirname(m.part)))) return;
  if (m.copy && !(await removed(m.copy))) return;
  if (!(await exists(m.part))) { await removed(marker); return; }
  if (m.named && await sameSize(m.named, m.part)) {
    if (await removed(m.part)) await removed(marker);
    return;
  }
  const name = m.whole ?? m.named ?? (!m.ffmpeg && await isWholeVideo(m.part) ? m.part.replace(/\.part$/i, '') : null);
  if (name) {
    const r = await giveName(m.part, name, marker, { waitMs: 3_000 });
    if (r.file !== null) console.log(`[export] a video that was complete when the program ended has its name now: ${r.file}`);
    else console.warn(`[export] a complete video could not get its name: ${plainFileError(r.error, m.part)}`);
    return;
  }
  if (!(await removed(m.part))) return;
  await removed(marker);
  console.log(`[export] removed the partial file of an export that did not finish: ${m.part}`);
}
