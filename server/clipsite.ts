// The clip site: its address, and requests to it as the program and the site have agreed on them.
//
// Every request goes to that one address. An answer that sends the program somewhere else is not followed, because a
// request carries the token of the person's account.
//
// Whatever goes wrong is a SiteError with a sentence for the person. What the site says is shown as it is; it can have the
// title or a name in it, so the log gets `short` only.
import http from 'node:http';
import https from 'node:https';
import { createReadStream } from 'node:fs';
import { CLIP_SITE, CLIP_SITE_OPEN } from '../src/core/links.ts';
import { trusting } from './authorities.ts';
import { codeOf, pause } from './files.ts';
import { connectionError } from './sources/web.ts';

const USER_AGENT = 'CS-Demo-Studio';
/** More than any answer of the site has (bytes). */
const MAX_ANSWER = 64 * 1024;

/** How long everything about sharing is waited for. Tests make it shorter. */
export const patience = {
  /** The site says nothing. */
  silentMs: 90_000,
  /** The same for what it can answer at once. */
  askMs: 15_000,
  /** It looks into the files of a clip before it puts it online. */
  lookMs: 180_000,
  /** The pause before each new try when the connection broke. */
  againMs: [2_000, 5_000, 10_000] as readonly number[],
  /** The browser of a person who signs in. */
  browserMs: 10 * 60_000,
  /** After Cancel, the answer to what makes or finishes the clip on the site: without it nobody would know what to take
   *  back there. `quickMs`: the same when the program is ending. */
  lateMs: 10_000,
  quickMs: 2_000,
  /** All of it, when the program is ending. */
  endMs: 6_000,
  /** Before the next try to delete what could not be deleted on the site (./owed.ts). The pauses get longer. */
  owedMs: 60_000,
};

/** The address without a slash at its end, '' while sharing is switched off. */
export function siteAddress(): string {
  const other = process.env.KZDS_SITE?.trim();
  if (!other) return CLIP_SITE_OPEN ? CLIP_SITE : '';
  const u = URL.canParse(other) ? new URL(other) : null;
  return u && /^https?:$/.test(u.protocol) ? (u.origin + u.pathname).replace(/\/+$/, '') : '';
}

/** What it is called in a sentence. */
export function siteHost(): string {
  const site = siteAddress();
  return site && new URL(site).host;
}

/** `broken`: no connection, one that broke, or a problem of the site itself; the next try may work. `signed out`: the site
 *  does not know the token any more. `refused`: it has said no. */
export type Trouble = 'broken' | 'signed out' | 'refused';

export class SiteError extends Error {
  readonly trouble: Trouble;
  /** For the log. */
  readonly short: string;
  /** What the site answered with, 0 for no answer. */
  readonly status: number;
  constructor(trouble: Trouble, message: string, short: string, status = 0) {
    super(message);
    this.trouble = trouble;
    this.short = short;
    this.status = status;
  }
}

export interface SiteAnswer { status: number; body: Record<string, unknown> }

export interface AskSite {
  token?: string;
  json?: unknown;
  /** A file as the body; `sent` hears how many bytes of it are on their way. */
  file?: { path: string; bytes: number; type: string; sent(bytes: number): void };
  signal?: AbortSignal;
  silentMs?: number;
}

interface Raw { status: number; text: string }

function once(method: string, url: URL, o: AskSite): Promise<Raw> {
  return new Promise((resolve, reject) => {
    const body = o.json === undefined ? null : Buffer.from(JSON.stringify(o.json));
    const file = o.file ? createReadStream(o.file.path) : null;
    const silent = o.silentMs ?? patience.silentMs;
    // (one connection for each request: a kept one can be closed by the other side in the moment it is used again)
    const req = (url.protocol === 'https:' ? https : http).request(url, {
      method, agent: false, signal: o.signal, timeout: silent,
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'application/json',
        ...(o.token ? { Authorization: `Bearer ${o.token}` } : {}),
        ...(body ? { 'Content-Type': 'application/json' } : o.file ? { 'Content-Type': o.file.type } : {}),
        ...(method === 'GET' ? {} : { 'Content-Length': body?.length ?? o.file?.bytes ?? 0 }),
      },
    });
    const fail = (err: Error): void => { file?.destroy(); reject(err); };
    let answered = false;
    // (a connection can also end without an answer and without an error)
    req.on('close', () => { if (!answered) fail(Object.assign(new Error('no answer'), { code: 'ECONNRESET' })); });
    req.on('timeout', () => req.destroy(Object.assign(new Error('silent'), { name: 'TimeoutError' })));
    req.on('error', fail);
    req.on('response', async (res) => {
      answered = true;
      // (a site that says no in the middle of a file does not get the rest)
      file?.unpipe(req);
      file?.destroy();
      const status = res.statusCode ?? 0, chunks: Buffer[] = [];
      let bytes = 0;
      try {
        for await (const c of res as AsyncIterable<Buffer>) if ((bytes += c.length) <= MAX_ANSWER) chunks.push(c); else break;
      } catch (err) {
        // the first line of a refusal says enough
        if (status < 400 || status >= 500) { fail(err as Error); return; }
      }
      req.destroy();
      resolve({ status, text: Buffer.concat(chunks).toString('utf8') });
    });
    if (!file) { req.end(body ?? undefined); return; }
    let sent = 0;
    file.on('data', (c) => { sent += c.length; o.file!.sent(sent); });
    file.on('error', (err) => { req.destroy(); fail(err); });
    file.pipe(req);
  });
}

/** What a refusal means when the site does not say it itself. `signedIn`: the request had the key of an account. */
function meaning(status: number, host: string, signedIn: boolean): string {
  if (status >= 500) return `${host} has a problem right now. Try again later.`;
  if (status >= 400 && !signedIn) return `${host} does not let the program in (HTTP ${status}). Perhaps your network blocks it.`;
  if (status === 403) return `${host} does not take clips from this account.`;
  if (status === 413) return `The clip is too large or too long for ${host}. Make it shorter.`;
  if (status === 429) return `${host} takes no more clips from you today. Try again tomorrow.`;
  if (status >= 300 && status < 400) return `${host} sends the program to another address, which it does not follow. Try again later.`;
  return `${host} did not take the clip (HTTP ${status}). Try again later.`;
}

/** A sentence of the site for the person, '' for none. */
export function sentenceOf(v: unknown): string {
  return typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 400) : '';
}

function objectIn(text: string): Record<string, unknown> | null {
  try {
    const v: unknown = JSON.parse(text);
    return v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null;
  } catch { return null; }
}

/** An answer that is not one of the contract. */
export function strange(short: string, trouble: Trouble = 'refused'): SiteError {
  return new SiteError(trouble, `${siteHost()} gave an answer that the program does not understand. Try again later.`, short);
}

/** One request. Answers when the site has done what it was asked for, and when it has the clip already (409 with its
 *  address). Else it throws a SiteError, or the error of the file that was to be sent. */
export async function askSite(method: string, route: string, o: AskSite = {}): Promise<SiteAnswer> {
  const url = new URL(siteAddress() + route), { host } = url;
  let raw: Raw;
  try { raw = await trusting(() => once(method, url, o)); } catch (err) {
    o.signal?.throwIfAborted();
    if (o.file && (err as NodeJS.ErrnoException).path === o.file.path) throw err;
    throw new SiteError('broken', connectionError(err, host) ?? `The connection to ${host} was interrupted. Try again.`, codeOf(err) || (err as Error).name);
  }
  const { status } = raw, found = objectIn(raw.text), body = found ?? {}, fine = status >= 200 && status < 300;
  // (somebody on the way can answer in the place of the site, with a page of their own: then it has not heard of this)
  if (fine && !found && raw.text) throw strange('no JSON', 'broken');
  if (fine || (status === 409 && body.url && method !== 'DELETE')) return { status, body };
  const trouble = status === 401 ? 'signed out' : status >= 500 || status === 408 ? 'broken' : 'refused';
  throw new SiteError(trouble, sentenceOf(body.error) || meaning(status, host, !!o.token), `HTTP ${status}`, status);
}

/** Does it again when the connection broke, after a pause that grows, until there are no pauses left. `waits` hears when a
 *  pause begins and ends. */
export async function patiently<T>(work: () => Promise<T>, o: { signal?: AbortSignal; pauses?: readonly number[]; waits?: (on: boolean) => void } = {}): Promise<T> {
  const pauses = o.pauses ?? patience.againMs;
  for (let n = 0; ; n++) {
    try { return await work(); } catch (err) {
      if (!(err instanceof SiteError) || err.trouble !== 'broken' || n >= pauses.length) throw err;
      o.signal?.throwIfAborted();
      console.warn(`[share] no answer from the clip site (${err.short}); try ${n + 2} of ${pauses.length + 1} comes in ${pauses[n] / 1000} s`);
      o.waits?.(true);
      await pause(pauses[n], o.signal);
      o.waits?.(false);
      o.signal?.throwIfAborted();
    }
  }
}

/** The page of a clip as the site gives it, when that is one of the site itself; else where it is by its number ('' without
 *  one). It is opened in the browser and copied, so it may lead nowhere else. */
export function clipPage(given: unknown, clip: string): string {
  const site = siteAddress();
  if (typeof given === 'string' && URL.canParse(given)) {
    const u = new URL(given);
    if (u.origin === new URL(site).origin && !u.username && !u.password) return u.href;
  }
  return clip && `${site}/c/${clip}`;
}
