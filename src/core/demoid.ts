// How the program knows a demo again: by what is in it. The saved edits of a demo are kept under this
// key, so they are found when the file was moved, renamed, dropped in or opened from the list, and
// after the game went on recording it.
//
// The key is made from the first 1 MiB of the file: the first 32 hex digits of its SHA-256. In real
// demos the played part starts at 30 to 120 KB, so two recordings made on the same server differ long
// before that. Two demo files that were cut from one demo at the same start do not (a clip that was
// exported again with a later end). What tells them apart is in the header: where the segment
// directory is, which is the end of the file.
//
// The game writes the directory, and its place in the header, when the recording ends. Until then:
//   - the place is 0 and not part of the key;
//   - a file shorter than 1 MiB is hashed whole and its length goes into the key ("<hash>-<length>").
// So a recording has another key when it has grown past 1 MiB, and another one when it has ended.
// recordingKey and isStartOf find what was saved under the ones before.
//
// No DOM and no Node in here: the page, the local server and the tests share this file.

/** How much of the start of a demo its key is made from. */
export const ID_BYTES = 1024 * 1024;

/** The header field with the place of the segment directory, and the end of the header. */
const DIRECTORY_AT = 540;
const HEADER_END = 544;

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
  const a = head.subarray(0, Math.min(length, DIRECTORY_AT)), b = head.subarray(Math.min(length, HEADER_END), length);
  const bytes = new Uint8Array(a.length + b.length);
  bytes.set(a);
  bytes.set(b, a.length);
  return hash(bytes);
}

/** Where the segment directory is, as the header says; 0 while the game records. */
function directoryPlace(head: Uint8Array): number {
  if (head.length < HEADER_END) return 0;
  const at = new DataView(head.buffer, head.byteOffset, head.byteLength).getInt32(DIRECTORY_AT, true);
  return at > HEADER_END ? at : 0;
}

/** The key of a demo file. Take it before the bytes are handed to the worker. */
export async function demoIdOf(bytes: Uint8Array): Promise<DemoId> {
  const head = bytes.slice(0, ID_BYTES), size = bytes.length;
  const place = directoryPlace(head);
  // a short file without its end may still get it: the game goes on recording, or a download that broke
  // off is made again
  if (size < ID_BYTES && !(place && place < size)) return { key: `${await startHash(head, size)}-${size}`, size, head };
  return { key: place ? await hash(head) : await startHash(head, head.length), size, head };
}

/** The key was made from the start of a demo that was shorter than 1 MiB then. */
export function isShortKey(key: string): boolean {
  return /^[0-9a-f]{32}-\d+$/.test(key);
}

/** The key the demo had while the game was still recording it and 1 MiB of it was there; null when
 *  that is the key it has, or when it is shorter. */
export async function recordingKey(id: DemoId): Promise<string | null> {
  if (id.size < ID_BYTES) return null;
  const key = await startHash(id.head, id.head.length);
  return key === id.key ? null : key;
}

/** `key` is one the demo had earlier: the same recording, which has grown or ended since. */
export async function isStartOf(key: string, id: DemoId): Promise<boolean> {
  if (!isShortKey(key)) return key === await recordingKey(id);
  const [h, n] = key.split('-');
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
