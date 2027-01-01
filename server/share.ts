// Sharing a clip (/api/share/*): the page draws the video and streams it here, and this takes it to the clip site.
//
// The files of a share lie in <data>/tmp/share/<pid>-<id>, never in the person's video folder. They go when the clip is on
// the site, when the person cancels, when nothing was heard of the page for ten minutes, and at the latest at the next
// start of the program.
//
// The site is told of a clip first (its facts, and the size and SHA-256 of each file), then gets the files, and "done" puts
// the clip online. A connection that breaks is tried again. After that the person is asked, and what the site has got by
// then is not sent once more. A share that is given up here is given up there too, and later when the site cannot be
// reached (./owed.ts).
//
// A clip can be one that only people with the link may see. So the log says nothing about it: no title, no name, no address.
import { createHash, randomBytes } from 'node:crypto';
import { createReadStream, promises as fsp } from 'node:fs';
import type { FileHandle } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import {
  PICTURE_MOST, PREVIEW_MOST, SMALL_FROM, THUMB_MOST, TITLE_MOST, VIDEO_MOST, type ShareFacts, type ShareFile, type ShareState, type ShareStatus,
} from '../src/contract/share.ts';
import { askSite, clipPage, patience, patiently, sentenceOf, siteAddress, SiteError, siteHost, strange } from './clipsite.ts';
import {
  freeBytes, HttpError, MAX_APPEND_BYTES, noContent, offsetParam, processAlive, readBody, requireJson, sendJson, TMP_DIR, writeAt,
} from './export.ts';
import { codeOf, makeFolder, pause, plainFileError } from './files.ts';
import { owe, owes, payAll, payLater, payUp, settle } from './owed.ts';
import { beginSignIn, forget, giveBackKey, nameFrom, renamed, signedIn, signInAnswer, signOut, stopSignIn, type Account } from './signin.ts';

export { keepTokenIn } from './signin.ts';

const SHARE_DIR = path.join(TMP_DIR, 'share');
/** In the order the site gets them. */
const FILES: readonly ShareFile[] = ['video', 'small', 'preview', 'picture', 'thumb'];
const TYPE: Record<ShareFile, string> = { video: 'video/mp4', small: 'video/mp4', preview: 'video/mp4', picture: 'image/jpeg', thumb: 'image/jpeg' };
/** A share without a request for this many ticks is given up: ten minutes in which the PC was awake. */
const IDLE_TICK_MS = 30_000, IDLE_TICKS = 20;

/** One file of a share. */
interface Part {
  path: string;
  fh: FileHandle | null;
  size: number;
  /** What is done with it, one after the other. */
  chain: Promise<unknown>;
  /** Its last byte is written. */
  whole: boolean;
  sha256: string;
  /** The site has it. */
  there: boolean;
}

interface Share {
  id: string;
  dir: string;
  parts: Map<ShareFile, Part>;
  /** How many files it has begun: each gets a name of its own, because a virus scanner can still hold the one before. */
  begun: number;
  status: ShareStatus;
  /** What the site calls the clip ('' before it has a name there), whose it is, and what the site was told about it. */
  clip: string;
  owner: Account | null;
  told: string;
  /** Ends the upload; `late` ends what is waited for a little longer. */
  ctrl: AbortController;
  late: AbortController;
  /** The upload that runs, or the last one. */
  work: Promise<void>;
  /** Ticks of the idle timer since the last request. */
  idle: number;
}

const shares = new Map<string, Share>();
/** Shares that are being given up. */
const ending = new Set<Promise<void>>();
/** Fires when nobody can wait long for the site any more: the program ends, or the page is gone. */
let hurry = new AbortController();
let idleTimer: ReturnType<typeof setInterval> | null = null;
let cleaning: Promise<void> | null = null;

/** Shares that are open, and those that are still being given up. */
export function activeShareCount(): number { return shares.size + ending.size; }

/** Gives up every share that is not finished, here and on the site: the program is ending, or the page is gone. Returns how
 *  many there were. */
export async function stopAllShares(): Promise<number> {
  stopSignIn();
  const all = [...shares.values()], before = hurry;
  hurry = new AbortController();
  before.abort();
  for (const s of all) void leave(s, s.status.state !== 'done', true);
  await Promise.race([Promise.all(ending), pause(patience.endMs)]);
  return all.length;
}

/** The person ends the program and was told that the clip is not shared then. That holds too when it got onto the site
 *  while they read it. */
export function giveUpShares(): void { for (const s of [...shares.values()]) void leave(s, true); }

/** Deletes what programs that are no longer running have left behind, here and on the site (call once at the start; it also
 *  runs at the first share). */
export function cleanStaleShares(): Promise<void> {
  return cleaning ??= (async () => {
    void payAll();
    const names = await fsp.readdir(SHARE_DIR).catch((): string[] => []);
    await Promise.all(names.map(async (n) => {
      const pid = Number(n.split('-')[0]);
      if (pid === process.pid || (pid && processAlive(pid))) return;
      await fsp.rm(path.join(SHARE_DIR, n), { recursive: true, force: true }).catch(() => { /* the next start tries again */ });
    }));
  })();
}

function startIdleTimer(): void {
  idleTimer ??= setInterval(() => {
    for (const s of shares.values()) {
      if (++s.idle <= IDLE_TICKS) continue;
      console.warn(`[share] ${s.id}: nothing was heard of the page for ten minutes`);
      void leave(s, s.status.state !== 'done');
    }
    if (!shares.size && idleTimer) { clearInterval(idleTimer); idleTimer = null; }
  }, IDLE_TICK_MS);
  idleTimer.unref?.();
}

// ------------------------------------------------------------------ the files, from the page

function begin(): { id: string } {
  void cleanStaleShares();
  const id = randomBytes(8).toString('hex');
  shares.set(id, {
    id, dir: path.join(SHARE_DIR, `${process.pid}-${id}`), parts: new Map(), begun: 0, status: { state: 'making', sent: 0, total: 0 },
    clip: '', owner: null, told: '', ctrl: new AbortController(), late: new AbortController(), work: Promise.resolve(), idle: 0,
  });
  startIdleTimer();
  console.log(`[share] ${id} begins`);
  return { id };
}

const GONE = 'This was stopped in the meantime. Start it again.';
/** A problem with a file of a share, as a sentence. (Its folder is the program's own: another one would not help.) */
const fileError = (err: unknown): HttpError => (err instanceof HttpError ? err : new HttpError(500, plainFileError(err, 'the video'), err));

function inTurn<T>(p: Part, work: () => Promise<T>): Promise<T> {
  const mine = p.chain.then(work);
  p.chain = mine.catch(() => {});
  return mine;
}

function newPart(s: Share, name: ShareFile): Part {
  void dropPart(s.parts.get(name));
  const part: Part = {
    path: path.join(s.dir, `${name}-${++s.begun}.${TYPE[name].endsWith('mp4') ? 'mp4' : 'jpg'}`),
    fh: null, size: 0, chain: Promise.resolve(), whole: false, sha256: '', there: false,
  };
  s.parts.set(name, part);
  return part;
}

/** Closes a file and deletes it. When it cannot be deleted it goes with the folder. */
async function dropPart(p: Part | undefined): Promise<void> {
  if (!p) return;
  await p.chain;
  const { fh } = p;
  p.fh = null;
  p.whole = false;
  await fh?.close().catch(() => {});
  await fsp.rm(p.path, { force: true }).catch(() => {});
}

async function fileBegin(s: Share, name: ShareFile): Promise<{ id: string; file: string }> {
  const part = newPart(s, name);
  await inTurn(part, async () => {
    try {
      await makeFolder(s.dir);
      part.fh = await fsp.open(part.path, 'w');
    } catch (err) { throw fileError(err); }
  });
  return { id: `${s.id}.${name}`, file: part.path };
}

/** Bytes behind the ones that are there (`append`), or in the place of some of them. */
async function fileBytes(req: IncomingMessage, part: Part, at: number, append: boolean): Promise<void> {
  const buf = await readBody(req, MAX_APPEND_BYTES);
  await inTurn(part, async () => {
    if (!part.fh || part.whole) throw new HttpError(409, GONE);
    if (append ? at !== part.size : at + buf.length > part.size) throw new HttpError(409, `Bytes for ${at}, but the file has ${part.size}`);
    try { await writeAt(part.fh, buf, at); } catch (err) { throw fileError(err); }
    if (append) part.size += buf.length;
  });
}

async function fileFinish(part: Part): Promise<{ file: string; bytes: number }> {
  await inTurn(part, async () => {
    if (!part.fh || !part.size) throw new HttpError(400, 'No bytes were sent');
    const { fh } = part;
    part.fh = null;
    try { await fh.close(); } catch (err) { throw fileError(err); }
    part.whole = true;
  });
  return { file: part.path, bytes: part.size };
}

async function takePicture(req: IncomingMessage, s: Share, name: 'picture' | 'thumb'): Promise<void> {
  const buf = await readBody(req, name === 'picture' ? PICTURE_MOST : THUMB_MOST);
  if (buf[0] !== 0xff || buf[1] !== 0xd8) throw new HttpError(400, 'That is not a JPEG picture');
  // (given up while the picture came: its folder is not to be made again)
  if (shares.get(s.id) !== s) throw new HttpError(404, GONE);
  const part = newPart(s, name);
  await inTurn(part, async () => {
    try {
      await makeFolder(s.dir);
      await fsp.writeFile(part.path, buf);
    } catch (err) { throw fileError(err); }
    part.size = buf.length;
    part.whole = true;
  });
}

async function digestOf(file: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const c of createReadStream(file, { highWaterMark: 1 << 20 })) hash.update(c as Buffer);
  return hash.digest('hex');
}

// ------------------------------------------------------------------ to the site

/** Begins to take the clip to the site, or goes on with that. */
function send(s: Share, facts: ShareFacts): ShareStatus {
  if (s.status.state === 'sending' || s.status.state === 'done') return s.status;
  // (a smaller video or a preview that could not be made, or got too large, is no reason to stop; but the site does not take a
  // large video without the smaller one)
  const fits = (n: ShareFile, most: number): boolean => { const p = s.parts.get(n)!; return p.whole && p.size <= most; };
  const wanted = (n: ShareFile): boolean => (n === 'small' ? s.parts.get('video')!.size > SMALL_FROM || fits(n, SMALL_FROM) : n !== 'preview' || fits(n, PREVIEW_MOST));
  const parts = FILES.filter((n) => s.parts.has(n) && wanted(n));
  if (!['video', 'picture', 'thumb'].every((n) => s.parts.get(n as ShareFile)?.whole) || !parts.every((n) => s.parts.get(n)!.whole)) throw new HttpError(409, 'The clip is not complete.');
  if (s.parts.get('video')!.size > VIDEO_MOST) throw new HttpError(413, 'The video is too large to share. Make the clip shorter.');
  s.status = { state: 'sending', sent: 0, total: parts.reduce((n, p) => n + s.parts.get(p)!.size, 0) };
  s.work = upload(s, facts, parts).catch((err: unknown) => notSent(s, err));
  return s.status;
}

async function upload(s: Share, facts: ShareFacts, names: ShareFile[]): Promise<void> {
  const { signal } = s.ctrl, parts = names.map((n) => s.parts.get(n)!);
  const waits = (on: boolean): void => { s.status.again = on; };
  for (const p of parts) p.sha256 ||= await digestOf(p.path);
  const who = await signedIn();
  if (!who) throw new SiteError('signed out', '', 'nobody is signed in');
  const { token } = who, clip = { ...facts, files: Object.fromEntries(names.map((n, i) => [n, { bytes: parts[i].size, sha256: parts[i].sha256 }])) };
  const told = JSON.stringify([who.name, clip]);
  // with another title, or for another person, it is another clip there. (The old one goes first: it can be online, when the
  // answer to that got lost, and the site would take the new one for the same. Of somebody else it is not in the way)
  if (s.clip && s.told !== told) {
    // (from here on it is given up, also when that fails and the title is changed back)
    s.told = '';
    if (s.owner?.name === who.name) await deleted(s.clip, who); else if (s.owner) void deleted(s.clip, s.owner).catch(() => { /* noted down */ });
    s.clip = '';
    signal.throwIfAborted();
  }
  s.owner = who;
  console.log(`[share] ${s.id}: ${parts.length} files, ${(s.status.total / 1e6).toFixed(1)} MB`);
  try {
    for (let again = false; ; again = true) {
      if (!s.clip) {
        for (const p of parts) p.there = false;
        const r = await patiently(() => askSite('POST', '/api/clips', { token, json: clip, signal: s.late.signal, silentMs: patience.askMs }), { signal, waits });
        if (r.status === 409) {
          const url = clipPage(r.body.url, ''), old = /\/c\/([\w-]+)$/.exec(url)?.[1];
          // (one that was given up, and the site still has it)
          if (old && !again && await owes(old)) { await deleted(old, who); signal.throwIfAborted(); continue; }
          online(s, url, true);
          return;
        }
        s.clip = numberOf(r.body.id);
        s.told = told;
        signal.throwIfAborted();
      }
      try {
        for (const [i, p] of parts.entries()) {
          if (p.there) continue;
          const before = parts.reduce((n, x) => n + (x.there ? x.size : 0), 0);
          const file = { path: p.path, bytes: p.size, type: TYPE[names[i]], sent: (n: number) => { s.status.sent = before + n; } };
          await patiently(() => askSite('PUT', `/api/clips/${s.clip}/${names[i]}`, { token, file, signal }), { signal, waits });
          p.there = true;
        }
        s.status.sent = s.status.total;
        const r = await patiently(() => askSite('POST', `/api/clips/${s.clip}/done`, { token, json: {}, signal: s.late.signal, silentMs: patience.lookMs }), { signal, waits });
        // (409: it is online by now, because the answer to the question before this one got lost)
        online(s, clipPage(r.body.url, s.clip), false);
        return;
      } catch (err) {
        // something in it is not right, or not there any more: the next try sends all of it
        if (err instanceof SiteError && err.status === 422) for (const p of parts) p.there = false;
        // the site does not wait for ever for the files of a clip: then it is told of it once more
        if (again || !(err instanceof SiteError) || err.status !== 404) throw err;
        s.clip = '';
      }
    }
  } catch (err) {
    if (err instanceof SiteError && err.trouble === 'signed out') await forget(who);
    throw err;
  }
}

/** The number of a clip, which goes into addresses. */
function numberOf(v: unknown): string {
  if (typeof v !== 'string' || !/^[\w-]{1,64}$/.test(v)) throw strange('no number');
  return v;
}

function online(s: Share, url: string, before: boolean): void {
  if (!url) throw strange('no address');
  s.status = { state: 'done', sent: s.status.total, total: s.status.total, url, before };
  console.log(`[share] ${s.id} is on the site${before ? ', from an earlier time' : ''}`);
  void removeFolder(s);
}

function notSent(s: Share, err: unknown): void {
  if (s.ctrl.signal.aborted) return;
  const of = err instanceof SiteError ? err : null, { sent, total } = s.status;
  console.warn(`[share] ${s.id} did not get to the site (${of?.short ?? (codeOf(err) || (err as Error)?.name)})`);
  if (of?.trouble === 'signed out') s.status = { state: 'signed out', sent, total };
  else if (of) s.status = { state: 'failed', sent, total, error: of.message };
  else if (codeOf(err) === 'ENOENT') s.status = { state: 'failed', sent, total, lost: true, error: 'The video is not there any more. Often a virus scanner has taken it away. "Try again" makes it once more.' };
  else s.status = { state: 'failed', sent, total, error: plainFileError(err, 'the video') };
}

// ------------------------------------------------------------------ the end

function whileEnding(work: Promise<void>): Promise<void> {
  const p: Promise<void> = work.catch(() => {}).finally(() => { ending.delete(p); });
  ending.add(p);
  return p;
}

/** A share is over: its files go, and with `back` also what the site has of it. `quick`: the program is ending. */
function leave(s: Share, back: boolean, quick = false): Promise<void> {
  if (!shares.delete(s.id)) return Promise.resolve();
  const soon = hurry.signal;
  s.ctrl.abort();
  // (how long the answer is waited for that says what there is to take back)
  let late: ReturnType<typeof setTimeout> | undefined;
  const waitFor = (ms: number): void => { clearTimeout(late); late = setTimeout(() => s.late.abort(), ms); }, sooner = (): void => waitFor(patience.quickMs);
  waitFor(quick ? patience.quickMs : patience.lateMs);
  soon.addEventListener('abort', sooner);
  if (back) console.log(`[share] ${s.id} is given up`);
  return whileEnding((async () => {
    // (noted down before anything is waited for: the program may be gone by then)
    if (back && s.clip && s.owner) await owe(s.clip, s.owner.site);
    await removeFolder(s);
    await s.work;
    soon.removeEventListener('abort', sooner);
    clearTimeout(late);
    if (back && s.clip && s.owner) await takeBack(s.clip, s.owner, soon, quick ? patience.quickMs : 30_000, quick ? [] : undefined);
  })());
}

/** Deletes a clip on the site, or the upload that it still is. When that does not work now it throws why, and it is tried
 *  again later. `soon` fires when there is no time left for more than one last try. */
async function takeBack(clip: string, who: Account, soon: AbortSignal, ms: number, pauses?: readonly number[]): Promise<void> {
  const ask = (within: number): Promise<unknown> => askSite('DELETE', `/api/clips/${clip}`, { token: who.token, silentMs: within, signal: AbortSignal.timeout(within + 500) });
  await owe(clip, who.site);
  try {
    await patiently(() => ask(ms), { pauses, signal: soon }).catch((err: unknown) => { if (!soon.aborted) throw err; return ask(patience.quickMs); });
  } catch (err) {
    console.warn(`[share] what was given up could not be deleted on the site (${err instanceof SiteError ? err.short : (err as Error).name}): it is tried again later`);
    payLater();
    throw err;
  }
  await settle(clip);
}

/** The same for an upload that cannot go on before that. */
function deleted(clip: string, who: Account): Promise<void> {
  const work = takeBack(clip, who, hurry.signal, patience.askMs, [1_000]);
  void whileEnding(work);
  return work;
}

async function removeFolder(s: Share): Promise<void> {
  await Promise.all([...s.parts.values()].map((p) => dropPart(p)));
  for (let tries = 0; ; tries++) {
    try { await fsp.rm(s.dir, { recursive: true, force: true }); return; } catch (err) {
      if (tries >= 20) { console.warn(`[share] the files of ${s.id} could not be deleted (${codeOf(err)}); the next start does it`); return; }
      await pause(200);
    }
  }
}

// ------------------------------------------------------------------ routes

async function state(): Promise<ShareState> {
  const site = siteAddress();
  return { open: !!site, host: siteHost(), name: site ? (await signedIn())?.name ?? null : null };
}

/** Asks the site who is signed in, and whether they can share a clip of about so many bytes, before a video is made for
 *  nothing. */
async function check(bytes: number): Promise<{ name: string | null }> {
  const who = await signedIn();
  if (!who) return { name: null };
  const me = async (): Promise<Record<string, unknown>> => (await patiently(() => askSite('GET', `/api/program/me?bytes=${bytes}`, { token: who.token, silentMs: patience.askMs }), { pauses: [1_000] })).body;
  try {
    let body = await me();
    // (what was given up without a connection takes room there, and counts as one of today)
    if (await payAll() && body.uploadsLeft === 0) body = await me();
    // (and so does the clip that is on its way already and only goes on. The site may know of it when its answer to that
    // got lost: then it is the site that says no, or does not)
    if (body.uploadsLeft === 0 && ![...shares.values()].some((s) => s.owner && s.status.state !== 'done')) throw new HttpError(429, sentenceOf(body.why) || 'You cannot share any more clips today. Try again tomorrow.');
    const name = nameFrom(body.name) || who.name;
    await renamed(who, name);
    return { name };
  } catch (err) {
    if (!(err instanceof SiteError) || err.trouble !== 'signed out') throw err;
    await forget(who);
    return { name: null };
  }
}

async function jsonOf(req: IncomingMessage): Promise<Record<string, unknown>> {
  requireJson(req);
  try {
    const v: unknown = JSON.parse((await readBody(req, 64 * 1024)).toString('utf8') || '{}');
    if (v && typeof v === 'object') return v as Record<string, unknown>;
  } catch (err) { if (err instanceof HttpError) throw err; }
  throw new HttpError(400, 'The body must be JSON');
}

function factsOf(v: Record<string, unknown>): ShareFacts {
  const { title, listed, map, player, badges, kills, seconds, width, height, fps } = v as unknown as ShareFacts;
  if (typeof title !== 'string' || !title.trim() || title.length > TITLE_MOST) throw new HttpError(400, `The title of a clip has 1 to ${TITLE_MOST} characters.`);
  return { title, listed: listed === true, map, player, badges, kills, seconds, width, height, fps };
}

function shareOf(id: string): Share {
  const s = shares.get(id);
  if (!s) throw new HttpError(404, GONE);
  s.idle = 0;
  return s;
}

/** The file of a request: "<share>.<name>". */
function partOf(id: string): Part {
  const [share, name] = id.split('.'), part = shareOf(share).parts.get(name as ShareFile);
  if (!part) throw new HttpError(404, GONE);
  return part;
}

/** (The share itself may have been given up a moment before: then its files are gone.) */
function cancelPart(id: string): Promise<void> {
  const [share, name] = id.split('.');
  return dropPart(shares.get(share)?.parts.get(name as ShareFile));
}

/** Answers undefined for "done, nothing to say". */
async function answer(req: IncomingMessage, url: URL, what: string): Promise<unknown> {
  const q = (name: string): string => url.searchParams.get(name) ?? '';
  if (!what) return state();
  if (!siteAddress()) throw new HttpError(404, 'There is no clip site.');
  if (req.method === 'GET') {
    if (what === 'status') return shareOf(q('id')).status;
    const a = signInAnswer(q('id'));
    if (!a) throw new HttpError(404, GONE);
    return a;
  }
  switch (what) {
    case 'check': { const { bytes } = await jsonOf(req); return check(typeof bytes === 'number' && bytes > 0 && bytes < 1e12 ? Math.ceil(bytes) : 0); }
    case 'signin': await jsonOf(req); return beginSignIn();
    case 'signin/stop': stopSignIn(q('id')); return;
    case 'signout': {
      await jsonOf(req);
      const a = await signOut();
      // (the key is good for one more thing: what is still to be deleted there)
      if (a) void whileEnding(payUp(a).then(() => giveBackKey(a)));
      return;
    }
    case 'begin': await jsonOf(req); return begin();
    case 'room': {
      await jsonOf(req);
      await makeFolder(SHARE_DIR).catch((err: unknown) => { throw fileError(err); });
      return { folder: SHARE_DIR, disk: path.parse(SHARE_DIR).root.replace(/[\\/]+$/, ''), free: await freeBytes(SHARE_DIR) };
    }
    case 'file/begin': await jsonOf(req); return fileBegin(shareOf(q('share')), q('name') === 'small' ? 'small' : q('name') === 'preview' ? 'preview' : 'video');
    case 'file/append': return fileBytes(req, partOf(q('id')), offsetParam(url), true);
    case 'file/write': return fileBytes(req, partOf(q('id')), offsetParam(url), false);
    case 'file/finish': return fileFinish(partOf(q('id')));
    case 'file/cancel': return cancelPart(q('id'));
    case 'picture': return takePicture(req, shareOf(q('id')), q('name') === 'thumb' ? 'thumb' : 'picture');
    case 'send': return send(shareOf(q('id')), factsOf(await jsonOf(req)));
    case 'alive': shareOf(q('id')); return;
    // the person does not want it, also when it is on the site by now; `close`: they have seen the end of it
    case 'cancel': case 'close': {
      const s = shares.get(q('id'));
      if (s) void leave(s, what === 'cancel' || s.status.state !== 'done');
      return;
    }
  }
  throw new HttpError(404, `unknown endpoint ${url.pathname}`);
}

const GETS = new Set(['', 'status', 'signin']);

/** Routes for server/api.ts. Returns false when the path is not one of these. */
export async function shareRoutes(req: IncomingMessage, res: ServerResponse, url: URL): Promise<boolean> {
  if (url.pathname !== '/api/share' && !url.pathname.startsWith('/api/share/')) return false;
  const what = url.pathname.slice('/api/share/'.length), get = req.method === 'GET';
  if (get ? !GETS.has(what) : req.method !== 'POST' || !what) { sendJson(res, 405, { error: `${url.pathname} does not take ${req.method}` }); return true; }
  try {
    const a = await answer(req, url, what);
    if (a === undefined) noContent(res); else sendJson(res, 200, a);
  } catch (err) {
    const status = err instanceof HttpError ? err.status : err instanceof SiteError ? 502 : 500;
    if (!(err instanceof SiteError) && status >= 500) console.error(`[share] /${what}:`, codeOf((err as Error).cause ?? err) || (err as Error).message);
    if (!res.headersSent) sendJson(res, status, { error: (err as Error).message });
    else res.end();
  }
  return true;
}
