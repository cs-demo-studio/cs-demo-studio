// Whether an update comes from the maker. Every release has a latest.yml (version, file name, size
// and sha512 of the installer) and next to it latest.yml.sig, the maker's Ed25519 signature over
// exactly those bytes. The private key is on the maker's PC and nowhere on GitHub, so whoever gets
// into the GitHub account or the release workflow still cannot make an update these copies take.
// The updater library reads latest.yml by itself; what it is about to use has to be the same.
// Also used by tools/publish-release.ts, so it runs in plain Node.
import { createHash, createPublicKey, verify } from 'node:crypto';
import { createReadStream } from 'node:fs';

/** One entry of "files:" in latest.yml, every value as it is written there. */
export type ReleaseFile = Record<string, string>;
export interface Latest { version: string; files: ReleaseFile[]; path?: string; sha512?: string }
/** The installer a signed latest.yml names. */
export interface SignedFile { version: string; name: string; size: number; sha512: string }

/** The part of the updater library's UpdateInfo that says what it will download and start. */
export interface FoundUpdate {
  version: string;
  tag?: string;
  files?: readonly object[];
  path?: string;
  sha512?: string;
  packages?: unknown;
}

/** GET of a small file. Throws when there is no answer. */
export type Get = (url: string) => Promise<{ status: number; body: Uint8Array }>;

/** Far more than latest.yml or its signature ever has. */
const SMALL_FILE = 100_000;

/** GET with `fetch` (in the program Electron's net.fetch, which knows the proxy of the PC). */
export function smallFiles(fetchFile: (url: string, init: RequestInit) => Promise<Response>, limitMs = 20_000): Get {
  return async (url) => {
    // (no cookies: GitHub gives everybody who asks a number that is good for a year)
    const r = await fetchFile(url, { cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(limitMs) });
    if (r.status !== 200) {
      void r.body?.cancel().catch(() => {}); // GitHub's "not found" is a whole web page
      return { status: r.status, body: new Uint8Array() };
    }
    const parts: Uint8Array[] = [];
    let size = 0;
    for await (const part of (r.body ?? []) as AsyncIterable<Uint8Array>) {
      size += part.length;
      if (size > SMALL_FILE) throw new Error(`${url} is too large`);
      parts.push(part);
    }
    return { status: r.status, body: Buffer.concat(parts) };
  };
}

export type Verdict =
  | { kind: 'signed'; file: SignedFile }
  /** There is a new version, but not one the maker signed. `why` is for the log. */
  | { kind: 'not signed'; why: string }
  /** It could not be found out this time. */
  | { kind: 'failed'; error: Error };

const VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
/** 64 bytes (a sha512, a signature) in base64. */
const BYTES_64 = /^[A-Za-z0-9+/]{86}==$/;

const unquote = (v: string): string => {
  if (/^'.*'$/.test(v)) return v.slice(1, -1).replace(/''/g, "'");
  return /^".*"$/.test(v) ? v.slice(1, -1) : v;
};

/** Reads a latest.yml as electron-builder writes it. Only for one whose signature is good, or to
 *  look at one before it is signed. */
export function readLatest(text: string): Latest {
  const top: Record<string, string> = {};
  const files: ReleaseFile[] = [];
  let section = '';
  for (const line of text.split(/\r?\n/)) {
    const t = /^([A-Za-z]\w*):\s*(.*?)\s*$/.exec(line);
    if (t) {
      if (Object.hasOwn(top, t[1])) throw new Error(`latest.yml has "${t[1]}" twice`);
      section = t[1];
      top[section] = unquote(t[2]);
      continue;
    }
    const f = section === 'files' && /^\s*(-\s+)?([A-Za-z]\w*):\s*(.*?)\s*$/.exec(line);
    if (!f) continue;
    if (f[1]) files.push({});
    else if (!files.length) throw new Error('latest.yml has a list of files that does not begin');
    files[files.length - 1][f[2]] = unquote(f[3]);
  }
  if (!VERSION.test(top.version ?? '')) throw new Error('latest.yml has no version');
  if (!files.length) throw new Error('latest.yml names no file');
  return { version: top.version, files, path: top.path, sha512: top.sha512 };
}

/** The installer in it: the one .exe, with a size and a sha512 that can be compared. */
export function installerOf(l: Latest): SignedFile {
  const exe = l.files.filter((f) => /\.exe$/i.test(f.url ?? ''));
  if (exe.length !== 1) throw new Error(`latest.yml names ${exe.length} installers`);
  const { url, sha512, size } = exe[0];
  if (!BYTES_64.test(sha512 ?? '')) throw new Error('latest.yml has no sha512 for the installer');
  if (!/^[1-9]\d{0,11}$/.test(size ?? '')) throw new Error('latest.yml has no size for the installer');
  return { version: l.version, name: url, size: Number(size), sha512 };
}

/** Whether one of the keys made this signature over exactly these bytes. A key that cannot be read
 *  counts as one that did not. */
export function signatureIsGood(bytes: Uint8Array, signature: string, keys: readonly string[]): boolean {
  const s = signature.trim();
  if (!BYTES_64.test(s)) return false;
  const sig = Buffer.from(s, 'base64');
  return keys.some((k) => {
    try {
      const key = createPublicKey({ key: Buffer.from(k, 'base64'), format: 'der', type: 'spki' });
      return key.asymmetricKeyType === 'ed25519' && verify(null, bytes, key, sig);
    } catch {
      return false;
    }
  });
}

/** What the updater library has in hand that the signed file does not say, or null. */
export function difference(found: FoundUpdate, signed: Latest): string | null {
  if (found.version !== signed.version) return `the updater has version ${found.version}, signed is ${signed.version}`;
  // an installer that brings a second file along, which this program never has
  if (found.packages !== undefined && found.packages !== null) return 'the updater would fetch a package next to the installer';
  if (found.path !== signed.path || found.sha512 !== signed.sha512) return `the updater has the file ${found.path}, signed is ${signed.path}`;
  const flat = (f: object) => JSON.stringify(Object.entries(f).map(([k, v]) => [k, String(v)]).sort());
  const a = (found.files ?? []).map(flat), b = signed.files.map(flat);
  if (a.length !== b.length || a.some((f, i) => f !== b[i])) return `the updater has the files ${a.join(' ')}, signed are ${b.join(' ')}`;
  return null;
}

/** Right after a release is published GitHub can answer 404 for one of its files for a moment. So a
 *  missing signature is asked for again after these waits before it counts as missing. */
export const MISSING_WAITS_MS = [5_000, 15_000, 40_000];

export interface CheckOptions {
  keys: readonly string[];
  get: Get;
  /** The address of one of that release's files. */
  address: (file: string) => string;
  wait?: (ms: number) => Promise<void>;
}

/** Fetches the release's latest.yml and its signature, and compares them with what the updater
 *  library found. */
export async function checkRelease(found: FoundUpdate, o: CheckOptions): Promise<Verdict> {
  const wait = o.wait ?? ((ms) => new Promise<void>((r) => { setTimeout(r, ms); }));
  const failed = (status: number, file: string): Verdict => (
    { kind: 'failed', error: Object.assign(new Error(`HTTP ${status} for ${file}`), { statusCode: status }) });
  try {
    for (let round = 0; ; round++) {
      const [yml, sig] = await Promise.all([o.get(o.address('latest.yml')), o.get(o.address('latest.yml.sig'))]);
      if (yml.status !== 200) return failed(yml.status, 'latest.yml');
      if (sig.status === 404) {
        if (round >= MISSING_WAITS_MS.length) return { kind: 'not signed', why: 'the release has no latest.yml.sig' };
        await wait(MISSING_WAITS_MS[round]);
        continue;
      }
      if (sig.status !== 200) return failed(sig.status, 'latest.yml.sig');
      if (!signatureIsGood(yml.body, Buffer.from(sig.body).toString('latin1'), o.keys)) {
        return { kind: 'not signed', why: 'the signature in latest.yml.sig does not fit latest.yml and the keys of this copy' };
      }
      const signed = readLatest(Buffer.from(yml.body).toString('utf8'));
      const other = difference(found, signed);
      return other ? { kind: 'not signed', why: other } : { kind: 'signed', file: installerOf(signed) };
    }
  } catch (err) {
    return { kind: 'failed', error: err instanceof Error ? err : new Error(String(err)) };
  }
}

/** Size and sha512 (base64, as in latest.yml) of a file. */
export function hashFile(file: string): Promise<{ sha512: string; size: number }> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha512');
    let size = 0;
    createReadStream(file, { highWaterMark: 1024 * 1024 })
      .on('data', (c) => { size += c.length; hash.update(c); })
      .on('error', reject)
      .on('end', () => resolve({ sha512: hash.digest('base64'), size }));
  });
}
