// The demos in a downloaded zip file.
import { promises as fsp, createReadStream, createWriteStream } from 'node:fs';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createInflateRaw, crc32 } from 'node:zlib';
import { PlainError } from './files.ts';

export const BROKEN_ZIP = 'The downloaded zip file is damaged. Try again.';

export interface ZipEntry { name: string; locked: boolean; method: number; crc: number; compSize: number; size: number; localOffset: number }

/** The central directory of a zip file on disk. */
export async function zipEntries(file: string): Promise<ZipEntry[]> {
  const fh = await fsp.open(file, 'r');
  try {
    const { size } = await fh.stat();
    if (size < 22) throw new PlainError(BROKEN_ZIP);
    const tailLen = Math.min(size, 65557);
    const tail = Buffer.alloc(tailLen);
    await fh.read(tail, 0, tailLen, size - tailLen);
    let eocd = -1;
    for (let i = tailLen - 22; i >= 0; i--) {
      if (tail.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new PlainError(BROKEN_ZIP);
    const count = tail.readUInt16LE(eocd + 10);
    const dirSize = tail.readUInt32LE(eocd + 12);
    const dirOffset = tail.readUInt32LE(eocd + 16);
    if (dirOffset + dirSize > size || dirSize > 16 * 1024 * 1024) throw new PlainError(BROKEN_ZIP);
    const dir = Buffer.alloc(dirSize);
    await fh.read(dir, 0, dirSize, dirOffset);
    const out: ZipEntry[] = [];
    let p = 0;
    for (let i = 0; i < count; i++) {
      if (p + 46 > dir.length || dir.readUInt32LE(p) !== 0x02014b50) throw new PlainError(BROKEN_ZIP);
      const flags = dir.readUInt16LE(p + 8);
      const nameLen = dir.readUInt16LE(p + 28);
      const extraLen = dir.readUInt16LE(p + 30);
      const commentLen = dir.readUInt16LE(p + 32);
      if (p + 46 + nameLen > dir.length) throw new PlainError(BROKEN_ZIP);
      out.push({
        name: dir.toString(flags & 0x800 ? 'utf8' : 'latin1', p + 46, p + 46 + nameLen),
        locked: (flags & 1) === 1,
        method: dir.readUInt16LE(p + 10),
        crc: dir.readUInt32LE(p + 16),
        compSize: dir.readUInt32LE(p + 20),
        size: dir.readUInt32LE(p + 24),
        localOffset: dir.readUInt32LE(p + 42),
      });
      p += 46 + nameLen + extraLen + commentLen;
    }
    return out;
  } finally {
    await fh.close();
  }
}

/** Unpacks one entry to `dest`, streaming (the inflate runs off the main thread). The output may
 *  not grow past the size in the zip directory, and its size and CRC must match it. `signal`
 *  stops it. */
export async function unpackEntry(file: string, e: ZipEntry, dest: string, signal: AbortSignal): Promise<void> {
  if (e.locked) throw new PlainError('The zip file is locked with a password.');
  if (e.method !== 0 && e.method !== 8) throw new PlainError(`The zip file uses a packing method the program cannot read (${e.method}).`);
  const fh = await fsp.open(file, 'r');
  let start: number;
  let fileSize: number;
  try {
    fileSize = (await fh.stat()).size;
    const lh = Buffer.alloc(30);
    const { bytesRead } = await fh.read(lh, 0, 30, e.localOffset);
    if (bytesRead < 30 || lh.readUInt32LE(0) !== 0x04034b50) throw new PlainError(BROKEN_ZIP);
    start = e.localOffset + 30 + lh.readUInt16LE(26) + lh.readUInt16LE(28);
  } finally {
    await fh.close();
  }
  if (start + e.compSize > fileSize) throw new PlainError(BROKEN_ZIP);
  let written = 0;
  let crc = 0;
  const check = new Transform({
    transform(chunk: Buffer, _enc, cb) {
      written += chunk.length;
      if (written > e.size) { cb(new PlainError(BROKEN_ZIP)); return; }
      crc = crc32(chunk, crc);
      cb(null, chunk);
    },
  });
  const src = e.compSize > 0 ? createReadStream(file, { start, end: start + e.compSize - 1 }) : Readable.from([]);
  if (e.method === 8) await pipeline(src, createInflateRaw(), check, createWriteStream(dest), { signal });
  else await pipeline(src, check, createWriteStream(dest), { signal });
  if (written !== e.size || crc !== e.crc) throw new PlainError(BROKEN_ZIP);
}
