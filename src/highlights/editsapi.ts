// Saved edits on the local server (server/edits.ts): one file per demo, and its older versions.
// Every call rejects with an Error whose message is a sentence for the user; when the server answered
// it, `status` is its HTTP status.

/** What is saved for a demo. `instead`: the file was damaged or gone and this is the newest older
 *  version. `damaged` without a record: there was a file, but nothing of it can be used. */
export type EditsAnswer =
  | { state: 'found'; record: unknown; older: number; instead?: { why: 'damaged' | 'gone'; date: string | null } }
  | { state: 'none'; damaged?: true };

export interface OlderVersion {
  name: string;
  /** When it was saved (ISO), null for edits made with a version before 3.2. */
  date: string | null;
  /** Clips on the movie timeline, and how many different clips they were cut from. */
  items: number;
  clips: number;
  /** Other clips that were added, trimmed, edited or thrown away. */
  others: number;
  /** For one without a date: when it was found (ISO). It was made before that. */
  found?: string;
}

export interface SaveRequest {
  /** The record as JSON. */
  body: string;
  /** Keep the version this one replaces among the older ones. */
  keep: boolean;
  /** Keep this one there when it is replaced. */
  keepNext: boolean;
  /** `savedAt` of the version that was last read or written ('' for none). */
  base: string;
}

export interface EditsApi {
  load(key: string): Promise<EditsAnswer>;
  /** Answers how many older versions there are. */
  save(key: string, r: SaveRequest): Promise<number>;
  /** The page is going away: send it and do not wait for the answer. */
  sendLast(key: string, r: SaveRequest): void;
  addOlder(key: string, body: string): Promise<number>;
  listOlder(key: string): Promise<OlderVersion[]>;
  oneOlder(key: string, name: string): Promise<unknown>;
  shortKeys(): Promise<string[]>;
}

const JSON_BODY = { 'Content-Type': 'application/json' };
/** The server itself waits a few seconds for a file another program holds. */
const ANSWER_MS = 20_000;
/** The most a request may carry that outlives its page (Chromium allows 64 KB). */
const LAST_BYTES = 60_000;

async function ask<T>(url: string, init: RequestInit = {}): Promise<T> {
  let r: Response;
  let body: unknown;
  try {
    r = await fetch(url, { ...init, signal: AbortSignal.timeout(ANSWER_MS) });
    body = await r.json();
  } catch (err) {
    console.warn('[edits] no answer from the local server', err);
    throw new Error('The program does not answer. Close it and start it again.');
  }
  if (!r.ok) throw Object.assign(new Error((body as { error?: string } | null)?.error || `The program answered with an error (${r.status}).`), { status: r.status });
  return body as T;
}

/** The server does not take what was sent, and will not take it later either. */
export const isRefused = (err: unknown): boolean => [400, 413].includes((err as { status?: number } | undefined)?.status ?? 0);

const at = (key: string, what = '', more: Record<string, string> = {}): string => `/api/edits${what}?${new URLSearchParams({ key, ...more })}`;
const saveUrl = (key: string, r: SaveRequest): string => (
  at(key, '', { base: r.base, ...(r.keep ? { keep: '1' } : {}), ...(r.keepNext ? { keepnext: '1' } : {}) }));

export const httpEdits: EditsApi = {
  load: (key) => ask(at(key)),
  save: async (key, r) => (await ask<{ older: number }>(saveUrl(key, r), { method: 'PUT', headers: JSON_BODY, body: r.body })).older,
  sendLast: (key, r) => {
    const keepalive = new Blob([r.body]).size <= LAST_BYTES;
    void fetch(saveUrl(key, r), { method: 'PUT', headers: JSON_BODY, body: r.body, keepalive }).catch(() => {});
  },
  addOlder: async (key, body) => (await ask<{ older: number }>(at(key, '/older'), { method: 'POST', headers: JSON_BODY, body })).older,
  listOlder: (key) => ask(at(key, '/older')),
  oneOlder: (key, name) => ask(at(key, '/older', { name })),
  shortKeys: () => ask('/api/edits/keys'),
};

/** Without a page there is no server to ask (the project in plain Node, in tests that are not about
 *  saving): the edits live as long as the project does. */
export const nowhere: EditsApi = {
  load: async () => ({ state: 'none' }),
  save: async () => 0,
  sendLast: () => {},
  addOlder: async () => 0,
  listOlder: async () => [],
  oneOlder: async () => { throw new Error('This earlier version is not there any more.'); },
  shortKeys: async () => [],
};
