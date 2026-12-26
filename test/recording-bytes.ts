// A made-up recording as far as a file goes: the header, a loading segment, game frames without a
// message in them, and noise that makes it as large as real ones. There is no match in it, but the
// program's own writer can cut demo files out of it (src/demo/writer.ts).
import * as P from '../src/demo/protocol.ts';

const HEADER = 544, DIRECTORY_AT = 540;
/** A game frame without a message, and where the part that plays begins: after one of them and an end mark. */
const GAME_FRAME = P.INFO_SIZE + P.SEQINFO_SIZE + 4, PLAYBACK = HEADER + 9 + GAME_FRAME + 9;

/** Bytes of noise in a second of demo. */
const RATE = 100_000;

/** Recording number `n`, `seconds` long, with ten frames a second. The game is still at it: there is no
 *  segment directory (see `ended`). */
export function recordingBytes(n: number, seconds = 60): Uint8Array {
  const parts: Uint8Array[] = [];
  const add = (size: number, fill: (v: DataView, b: Uint8Array) => void = () => {}): void => {
    const b = new Uint8Array(size);
    fill(new DataView(b.buffer), b);
    parts.push(b);
  };
  const frame = (type: number, number: number, size = 0, fill?: (v: DataView, b: Uint8Array) => void): void => add(9 + size, (v, b) => {
    b[0] = type;
    v.setFloat32(1, number / 10, true);
    v.setInt32(5, number, true);
    fill?.(v, b);
  });
  add(HEADER, (v, b) => {
    b.set(new TextEncoder().encode('HLDEMO'));
    v.setInt32(8, 5, true);
    v.setInt32(12, 48, true);
    b.set(new TextEncoder().encode('de_made'), 16);
    b.set(new TextEncoder().encode('cstrike'), 276);
  });
  frame(0, 0, GAME_FRAME);
  frame(5, 0);
  frame(2, 0);
  let noise = n * 7919 + 1;
  for (let i = 1; i <= seconds * 10; i++) {
    frame(1, i, GAME_FRAME);
    frame(9, i, 4 + RATE / 10, (v, b) => {
      v.setInt32(9, RATE / 10, true);
      for (let at = 13; at < b.length; at++) { noise = (noise * 1103515245 + 12345) & 0x7fffffff; b[at] = noise >> 16; }
    });
  }
  return joined(parts);
}

/** The same file when the recording has ended: the segment directory is at its end, and the header says
 *  where. */
export function ended(recording: Uint8Array): Uint8Array {
  const directory = recording.length + 9;
  const close = new Uint8Array(9 + 4 + 2 * 92), v = new DataView(close.buffer);
  close[0] = 5;
  v.setInt32(9, 2, true);
  [[0, HEADER, PLAYBACK], [1, PLAYBACK, directory]].forEach(([type, from, to], i) => {
    const entry = 13 + i * 92;
    v.setInt32(entry, type, true);
    v.setInt32(entry + 84, from, true);
    v.setInt32(entry + 88, to - from, true);
  });
  const out = joined([recording, close]);
  new DataView(out.buffer).setInt32(DIRECTORY_AT, directory, true);
  return out;
}

function joined(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}
