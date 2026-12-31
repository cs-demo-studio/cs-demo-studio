// Asks a web site for a page or a file: one GET over a few redirects, only to addresses on the internet
// (or to any, for a site in the person's own network), and plain sentences for what can go wrong.
import http from 'node:http';
import https from 'node:https';
import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream';
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib';
import { guardedLookup, mayAsk } from '../address.ts';
import { ofCertificate, trusting } from '../authorities.ts';
import { codeOf, PlainError } from '../files.ts';

/** How the program names itself to a site. */
const USER_AGENT = 'CS-Demo-Studio';
const REDIRECTS = 5;
const MAX_ADDRESS = 8_000;
/** How long a site may be silent: before it sends a page, before a file begins, and in the middle of it. */
export const patience = { page: 20_000, answer: 20_000, stall: 30_000 };

export interface Answer { status: number; headers: http.IncomingHttpHeaders; url: URL; body: Readable }

export interface AskOptions {
  signal: AbortSignal;
  /** The host of a site on this PC or in the local network. It may be asked, but nothing else there. */
  local?: string;
  /** The page that has the link. */
  from?: string;
}

/** Header values arrive byte by byte; many servers send names in UTF-8. */
export function headerText(value: string): string {
  if (!/[\x80-\xff]/.test(value)) return value;
  const utf8 = Buffer.from(value, 'latin1').toString('utf8');
  return utf8.includes('\ufffd') ? value : utf8;
}

export async function ask(address: string, o: AskOptions): Promise<Answer> {
  let from = o.from;
  const isLocal = (a: string): boolean => { try { return !!o.local && new URL(a).hostname === o.local; } catch { return false; } };
  for (let hops = 0; ; hops++) {
    const local = isLocal(address), url = mayAsk(address, local);
    if (typeof url === 'string') throw new PlainError(`The address ${address.slice(0, 200)} ${url}`);
    const res = await trusting(() => once(url, local, o.signal, from));
    const status = res.statusCode ?? 0, to = res.headers.location;
    if (![301, 302, 303, 307, 308].includes(status) || !to) return { status, headers: res.headers, url, body: unpacked(res) };
    // (a short answer is read to its end, so the connection can be used again)
    if (Number(res.headers['content-length']) < 65_536) res.resume(); else res.destroy();
    res.on('error', () => {});
    if (hops >= REDIRECTS) throw new PlainError(`${url.host} only sends the program from one address to the next.`);
    try { address = new URL(headerText(to), url).href; } catch { address = ''; }
    if (!address || address.length > MAX_ADDRESS) throw new PlainError(`${url.host} sends the program to something that is not a web address.`);
    from ??= url.href;
  }
}

function once(url: URL, local: boolean, signal: AbortSignal, from: string | undefined): Promise<http.IncomingMessage> {
  return new Promise((resolve, reject) => {
    // like a web browser: the page itself for the same site, only its host for another one
    const page = from ? new URL(from) : null;
    const referer = !page || (page.protocol === 'https:' && url.protocol === 'http:') ? {} : { Referer: page.origin === url.origin ? page.href : `${page.origin}/` };
    const req = (url.protocol === 'https:' ? https : http).get(url, {
      lookup: guardedLookup(local),
      // (a connection into the person's network is not kept for whoever asks for that name next)
      agent: local ? false : undefined,
      signal,
      headers: { 'User-Agent': USER_AGENT, Accept: '*/*', 'Accept-Encoding': 'identity', ...referer },
    }, (res) => { answer = res; resolve(res); });
    let answer: http.IncomingMessage | null = null;
    // (An answer that does not say its length looks complete when the connection breaks: only the request hears of it.
    // One that came whole stays, also when the script of the site prints something behind it.)
    req.on('error', (err) => { reject(err); if (!answer?.complete) answer?.destroy(err); });
    // (an answer that is none, such as "101 Switching Protocols", ends without an error)
    req.on('close', () => reject(Object.assign(new Error('no answer'), { code: 'ECONNRESET' })));
  });
}

/** The body as it is meant, also from a server that packs it without being asked. */
function unpacked(res: http.IncomingMessage): Readable {
  const how = String(res.headers['content-encoding'] ?? '').trim().toLowerCase();
  const by = how === 'gzip' || how === 'x-gzip' ? createGunzip() : how === 'br' ? createBrotliDecompress() : how === 'deflate' ? createInflate() : null;
  // (an error comes out at the end that is read; whoever reads may begin only later)
  by?.on('error', () => {});
  return by ? pipeline(res, by, () => {}) : res;
}

/** What a status other than 200 means. `what`: what was asked for. */
export function refusal(status: number, site: string, missing: string): string {
  if (status === 404 || status === 410) return missing;
  if (status === 401) return `${site} wants you to sign in first. ${BY_HAND}`;
  if (status === 403 || status === 429 || status === 451) return `${site} does not let programs in (HTTP ${status}). ${BY_HAND}`;
  return `${site} answered with an error (HTTP ${status}). Try again later.`;
}
export const BY_HAND = 'Download the demo with your web browser, unpack it, and drop the .dem on this window.';

const CONNECTION = /^(?:ENOTFOUND|EAI_AGAIN|EAI_NODATA|ECONNREFUSED|ENETUNREACH|ENETDOWN|EHOSTUNREACH|ETIMEDOUT|EPROTO|ERR_SSL_\w+)$/;

/** It was no file: Windows also says "no permission" when a firewall keeps the program off the internet. */
export const ofConnecting = (err: unknown): boolean => /^(?:connect|getaddrinfo)$/.test((err as NodeJS.ErrnoException | undefined)?.syscall ?? '');

/** A plain sentence for a connection that failed, null when it was something else. */
export function connectionError(err: unknown, site: string): string | null {
  // (a name with several addresses fails with one error for all of them)
  const code = codeOf(err) || codeOf((err as AggregateError | undefined)?.errors?.[0]), name = (err as Error | undefined)?.name;
  if (name === 'TimeoutError' || (err as Error & { cause?: Error })?.cause?.name === 'TimeoutError') return `${site} did not answer. Check your internet connection and try again.`;
  if (/this PC or the local network/.test(String((err as Error | undefined)?.message))) return `${site} leads to this PC or the local network, where the program does not follow.`;
  if (ofCertificate(err)) return `The program does not trust the connection to ${site}, because its security certificate was not accepted. The reason can be a mistake of the site, a wrong date or time on this PC, or a virus scanner or network that looks into secure connections.`;
  if (CONNECTION.test(code) || ofConnecting(err)) return `${site} could not be reached. Check your internet connection.`;
  if (code === 'ECONNRESET' || code === 'EPIPE' || code === 'ERR_STREAM_PREMATURE_CLOSE' || code === 'ABORT_ERR' || name === 'AbortError' || code.startsWith('HPE_')) return `The connection to ${site} was interrupted. Try again.`;
  return null;
}
