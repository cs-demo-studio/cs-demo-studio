// Who is signed in on the clip site, and signing in.
//
// The person signs in in their own browser, and the program never sees a password. It listens on 127.0.0.1 for one
// answer, for ten minutes at most, and opens SITE/connect in the browser. The site sends the browser back with a code, and
// the program changes that into its token. Two secrets of this one try keep others out: `state` shows that the answer
// belongs to it, and only who knows the `verifier` gets a token for the code (PKCE).
//
// The token is kept in a file of its own (clip-site.json). The installed program has Windows encrypt it (keepTokenIn), and
// where Windows does not, it is kept until the program ends. From source it is a plain file in the data folder. None of
// this is ever in the log or in an error, and the page does not get the token either.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { promises as fsp } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import type { SignIn, SignInAnswer } from '../src/contract/share.ts';
import { APP_NAME } from '../src/core/product.ts';
import { askSite, patience, patiently, siteAddress, SiteError, strange } from './clipsite.ts';
import { codeOf, isHeld, pause, writeJsonFile } from './files.ts';
import { DATA_DIR } from './paths.ts';

export interface Account { site: string; token: string; name: string }

/** Encrypts for this Windows user. `seal` answers null when that is not possible here. */
export interface Vault { seal(text: string): Promise<Buffer | null>; open(sealed: Buffer): Promise<string> }

const FILE = path.join(DATA_DIR, 'clip-site.json');

let vault: Vault | null = null;
export function keepTokenIn(v: Vault): void { vault = v; }

// ------------------------------------------------------------------ who is signed in

/** undefined: the file was not read yet. */
let account: Account | null | undefined;

/** undefined: another program has the file open, and nobody knows what is in it. */
async function read(): Promise<Account | null | undefined> {
  let v: Record<string, unknown>;
  try { v = JSON.parse(await fsp.readFile(FILE, 'utf8')) as Record<string, unknown>; } catch (err) { return isHeld(err) ? undefined : null; }
  if (!v || typeof v.site !== 'string') return null;
  let kept = v;
  if (vault) {
    if (typeof v.sealed !== 'string') return null;
    // (it was made by another Windows user, or on another PC)
    try { kept = JSON.parse(await vault.open(Buffer.from(v.sealed, 'base64'))) as Record<string, unknown>; } catch { return null; }
  }
  return typeof kept?.token === 'string' && kept.token && typeof kept.name === 'string' ? { site: v.site, token: kept.token, name: kept.name } : null;
}

/** Who is signed in on the site in use, null for nobody. */
export async function signedIn(): Promise<Account | null> {
  if (account === undefined) {
    const found = await read();
    // (somebody may have signed in or out meanwhile)
    if (account === undefined) account = found;
  }
  return account?.site === siteAddress() ? account : null;
}

async function removeFile(): Promise<void> {
  for (let tries = 0; tries < 10; tries++) {
    try { await fsp.rm(FILE, { force: true }); return; } catch { await pause(200); }
  }
  console.warn('[share] the kept sign-in could not be deleted');
}

async function keep(a: Account): Promise<void> {
  account = a;
  const { site, token, name } = a;
  try {
    const sealed = vault ? await vault.seal(JSON.stringify({ token, name })) : undefined;
    if (sealed !== null) { await writeJsonFile(FILE, sealed ? { site, sealed: sealed.toString('base64') } : { site, token, name }); return; }
    console.warn('[share] Windows cannot encrypt the sign-in: it is forgotten when the program ends');
  } catch (err) {
    console.warn(`[share] the sign-in could not be kept (${codeOf(err) || (err as Error).name}): it is forgotten when the program ends`);
  }
  await removeFile();
}

/** The site calls the person by another name now. */
export async function renamed(a: Account, name: string): Promise<void> {
  if (account === a && name !== a.name) await keep({ ...a, name });
}

/** The site does not know this token any more. (Somebody may have signed in again meanwhile.) */
export async function forget(a: Account): Promise<void> {
  if (account !== a) return;
  account = null;
  await removeFile();
}

/** Signs the program out here, at once. Answers with who it was; the site does not know of it yet (giveBackKey). */
export async function signOut(): Promise<Account | null> {
  const a = await signedIn();
  if (a) await forget(a);
  return a;
}

/** The site forgets the key of somebody who has signed out. */
export async function giveBackKey(a: Account): Promise<void> {
  if (a.site !== siteAddress()) return;
  try { await askSite('DELETE', '/api/program/token', { token: a.token, signal: AbortSignal.timeout(10_000) }); } catch (err) {
    console.warn(`[share] the site could not be told of the sign-out (${err instanceof SiteError ? err.short : (err as Error).name})`);
  }
}

// ------------------------------------------------------------------ signing in

const secret = (bytes: number): string => randomBytes(bytes).toString('base64url');
const digest = (text: string): Buffer => createHash('sha256').update(text).digest();

/** One try to sign in. */
interface Attempt { id: string; answer: SignInAnswer; end(how: SignInAnswer): void }
let attempt: Attempt | null = null;

const PAGE = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>${APP_NAME}</title><style>body{margin:0;padding:22vh 24px;background:#4c5844;color:#d8ded3;font:16px Tahoma,Verdana,sans-serif;text-align:center}</style></head>
<body>You can go back to ${APP_NAME}.</body></html>`;

/** Changes the code into a token. The code is good for one time and one minute. */
async function takeToken(site: string, code: string, verifier: string): Promise<SignInAnswer> {
  try {
    const { body } = await patiently(() => askSite('POST', '/api/program/token', { json: { code, verifier }, silentMs: patience.askMs }), { pauses: [1_000, 3_000] });
    if (typeof body.token !== 'string' || !/^[\x21-\x7e]{1,4096}$/.test(body.token)) throw strange('no token');
    await keep({ site, token: body.token, name: nameFrom(body.name) });
    console.log('[share] signed in');
    return { state: 'done' };
  } catch (err) {
    console.warn(`[share] signing in did not work (${err instanceof SiteError ? err.short : (err as Error).name})`);
    return { state: 'failed', error: err instanceof SiteError ? err.message : 'Signing in did not work. Try again.' };
  }
}

/** The name of an account, fit for one line. */
export function nameFrom(v: unknown): string {
  return typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 64) : '';
}

/** Whether the program itself can reach the site. Where only the browser can, nobody is to make an account for nothing. */
async function siteIsThere(): Promise<void> {
  try { await patiently(() => askSite('GET', '/api/program/me', { silentMs: patience.askMs }), { pauses: [1_000] }); } catch (err) {
    // (without a key that is the right answer)
    if (!(err instanceof SiteError) || err.trouble !== 'signed out') throw err;
  }
}

let begun = 0;
/** Begins to wait for the browser, and answers with the address to open in it. An earlier try ends. */
export async function beginSignIn(): Promise<SignIn> {
  const n = ++begun;
  await siteIsThere();
  // (somebody has cancelled and pressed Upload again meanwhile: that try is not to end by this one)
  if (n !== begun) throw new SiteError('refused', 'Signing in has begun once more.', 'a later try');
  stopSignIn();
  const site = siteAddress(), id = secret(8), state = secret(24), verifier = secret(48), expected = digest(state);
  const server = http.createServer((req, res) => {
    const url = URL.canParse(req.url ?? '', 'http://127.0.0.1') ? new URL(req.url!, 'http://127.0.0.1') : null;
    // (compared as digests, in the same time whatever is wrong with it)
    const right = timingSafeEqual(digest(url?.searchParams.get('state') ?? ''), expected);
    if (req.method !== 'GET' || url?.pathname !== '/back' || !right || answered || mine.answer.state !== 'waiting') {
      res.writeHead(404, { Connection: 'close' });
      res.end();
      return;
    }
    answered = true;
    clearTimeout(late);
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'", Connection: 'close' });
    // that was the one answer: nobody listens any more once the browser has its page
    res.once('close', shut);
    res.end(PAGE);
    const code = url.searchParams.get('code');
    if (code) void takeToken(site, code, verifier).then((how) => mine.end(how)); else mine.end({ state: 'cancelled' });
  });
  let answered = false;
  const shut = (): void => { server.close(); server.closeAllConnections(); };
  const late = setTimeout(() => mine.end({ state: 'late' }), patience.browserMs);
  const mine: Attempt = {
    id, answer: { state: 'waiting' },
    end(how) {
      if (mine.answer.state !== 'waiting') return;
      clearTimeout(late);
      mine.answer = how;
      if (!answered) shut();
    },
  };
  attempt = mine;
  try {
    await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  } catch (err) {
    clearTimeout(late);
    console.warn(`[share] cannot listen for the browser (${codeOf(err)})`);
    throw new SiteError('refused', 'The program cannot wait for the answer of your browser. Often a security program blocks that: allow this program there, then try again.', codeOf(err));
  }
  const challenge = digest(verifier).toString('base64url');
  return { id, url: `${site}/connect?challenge=${challenge}&state=${state}&port=${(server.address() as AddressInfo).port}` };
}

/** How a try stands, null for one that nobody knows. */
export function signInAnswer(id: string): SignInAnswer | null {
  return attempt?.id === id ? attempt.answer : null;
}

/** Nobody waits for the browser any more. Without an id: whatever try there is, also one that only looks for the site yet. */
export function stopSignIn(id?: string): void {
  if (id === undefined) begun++;
  if (attempt && (id === undefined || attempt.id === id)) attempt.end({ state: 'cancelled' });
}
