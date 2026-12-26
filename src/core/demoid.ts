// How the program knows a demo again: by what is in it. The saved edits of a demo are kept under this
// key, so they are found when the file was moved, renamed, dropped in or opened from the list, and
// while the game is still recording it.
//
// The key is made from the first 1 MiB of the file: the first 32 hex digits of its SHA-256, without
// the four bytes of the header that say where the segment directory is (the game writes them when
// the recording ends). In real demos the played part starts at 30 to 120 KB, so two recordings made
// on the same server differ long before that.
//
// A file shorter than 1 MiB is hashed whole and its length goes into the key ("<hash>-<length>"),
// because it may still be growing. When it is opened again it has another key, and isStartOf says
// whether it begins with the file the shorter key was made from.
//
// No DOM and no Node in here: the page, the local server and the tests share this file.

/** How much of the start of a demo its key is made from. */
export const ID_BYTES = 1024 * 1024;

/** The header field with the place of the segment directory: 0 while the game records. */
const DIRECTORY_AT = 540;
const DIRECTORY_END = 544;

export interface DemoId {
  key: string;
  /** Bytes of the whole file. */
  size: number;
  /** Its first ID_BYTES bytes, all of it when it is shorter (a copy). */
  head: Uint8Array;
}

async function hash(bytes: Uint8Array): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as BufferSource));
  return [...d.subarray(0, 16)].map((x) => x.toString(16).padStart(2, '0')).join('');
}

/** The hash of the first `length` bytes of a demo without the place of its directory. */
function startHash(head: Uint8Array, length: number): Promise<string> {
  const a = head.subarray(0, Math.min(length, DIRECTORY_AT)), b = head.subarray(Math.min(length, DIRECTORY_END), length);
  const bytes = new Uint8Array(a.length + b.length);
  bytes.set(a);
  bytes.set(b, a.length);
  return hash(bytes);
}

/** The key of a demo file. Take it before the bytes are handed to the worker. */
export async function demoIdOf(bytes: Uint8Array): Promise<DemoId> {
  const head = bytes.slice(0, ID_BYTES);
  const h = await startHash(head, head.length);
  return { key: bytes.length < ID_BYTES ? `${h}-${bytes.length}` : h, size: bytes.length, head };
}

/** The key was made from a demo shorter than 1 MiB. */
export function isShortKey(key: string): boolean {
  return /^[0-9a-f]{32}-\d+$/.test(key);
}

/** The demo begins with the whole file that a short key was made from: the same recording, which
 *  has grown since. */
export async function isStartOf(shortKey: string, id: DemoId): Promise<boolean> {
  if (!isShortKey(shortKey)) return false;
  const [h, n] = shortKey.split('-');
  const length = Number(n);
  if (!(length > 0 && length < id.size && length <= id.head.length)) return false;
  return await startHash(id.head, length) === h;
}

/** The key of a demo that has no bytes to look at (a made-up one in a test page): from its file
 *  name and its length in seconds. */
export function nameKey(fileName: string, seconds: number): Promise<string> {
  return hash(new TextEncoder().encode(`name:${fileName.toLowerCase()}:${seconds.toFixed(3)}`));
}

/** A checksum of a text (32 hex digits), to tell whether a file was read before. */
export function textChecksum(text: string): Promise<string> {
  return hash(new TextEncoder().encode(text));
}
