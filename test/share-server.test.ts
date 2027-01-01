// Sharing a clip, the half of the local server (server/share.ts, server/signin.ts, server/clipsite.ts) against a clip site
// that keeps to the contract (test/fake/clipsite.ts): signing in, the whole way of an upload, connections that break,
// refusals, Cancel at every step, and that nothing of it is in the log.
//   node test/share-server.test.ts
import assert from 'node:assert/strict';
import { after, afterEach, beforeEach, test } from 'node:test';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { PREVIEW_MOST, type ShareFacts, type ShareStatus, type SignIn, type SignInAnswer } from '../src/contract/share.ts';
import { CLIP_SITE, CLIP_SITE_OPEN } from '../src/core/links.ts';
import { madeUpVideo } from './export-calls.ts';
import { clipSite, type ClipSite, type Trouble } from './fake/clipsite.ts';
import { fakeSite } from './fake/site.ts';
import { tidy } from './tidy.ts';

const dir = mkdtempSync(path.join(os.tmpdir(), 'kzds-share-test-'));
after(() => tidy(dir));
const DATA = path.join(dir, 'data'), VIDEOS = path.join(dir, 'videos'), TOKEN_FILE = path.join(DATA, 'clip-site.json'), OWED = path.join(DATA, 'clip-site-delete.json'), SHARES = path.join(DATA, 'tmp', 'share');
Object.assign(process.env, { KZDS_DATA_DIR: DATA, KZDS_VIDEOS_DIR: VIDEOS, KZDS_KZ_OFFLINE: '1' });
delete process.env.KZDS_SITE;

const { handleApi } = await import('../server/api.ts');
const share = await import('../server/share.ts');
const { askSite, patience, siteAddress, SiteError } = await import('../server/clipsite.ts');
const usual = { ...patience };

const { log, warn, error } = console;
/** Everything the program has said, in all tests. */
const said: string[] = [];
const secrets = new Set<string>();
let site: ClipSite;
beforeEach(async () => {
  Object.assign(patience, usual, { againMs: [10, 20, 30], lateMs: 2_000, quickMs: 300, endMs: 2_000, owedMs: 1e9 });
  site = await clipSite();
  process.env.KZDS_SITE = site.url;
  console.log = console.warn = console.error = (...a: unknown[]) => { said.push(a.map((x) => (x instanceof Error ? x.stack : String(x))).join(' ')); };
});
afterEach(async () => {
  Object.assign(console, { log, warn, error });
  Object.assign(site, { trouble: () => {}, speed: Infinity });
  await share.stopAllShares();
  // (nothing is owed to a site that is gone)
  if (notedDown().length) { await signIn(); await call('POST', 'check', {}); }
  await call('POST', 'signout', {});
  await until(() => share.activeShareCount() === 0);
  await site.close();
  for (const s of site.secrets) if (s) secrets.add(s);
});

interface Answer<T> { status: number; json: T & { error?: string } }
async function call<T = Record<string, unknown>>(method: string, route: string, body?: unknown): Promise<Answer<T>> {
  const raw = body instanceof Uint8Array;
  const req = Object.assign(Readable.from(body === undefined ? [] : [raw ? Buffer.from(body) : Buffer.from(JSON.stringify(body))]), {
    method, url: `/api/share${route && `/${route}`}`, headers: { host: '127.0.0.1:1', 'content-type': raw ? 'application/octet-stream' : 'application/json' },
  });
  let text = '', done = (): void => {};
  const ended = new Promise<void>((r) => { done = r; });
  const res = { statusCode: 200, headersSent: false, setHeader() {}, end(t?: string) { this.headersSent = true; text = t ?? ''; done(); } };
  assert.equal(await handleApi(req as unknown as IncomingMessage, res as unknown as ServerResponse), true);
  await ended;
  return { status: res.statusCode, json: text ? JSON.parse(text) : {} };
}
const wait = (ms: number) => new Promise<void>((r) => { setTimeout(r, ms); });
/** The clips that are still to be deleted on the site. */
const notedDown = (): string[] => (existsSync(OWED) ? Object.keys(JSON.parse(readFileSync(OWED, 'utf8'))) : []);
async function until(what: () => unknown, ms = 10_000): Promise<void> {
  for (const t = performance.now(); !(await what());) { assert.ok(performance.now() - t < ms, `in time: ${what}`); await wait(5); }
}

async function signIn(as = 'jean'): Promise<void> {
  site.person = as;
  const { json } = await call<SignIn>('POST', 'signin', {});
  await site.browse(json.url);
  await until(async () => (await call<SignInAnswer>('GET', `signin?id=${json.id}`)).json.state === 'done');
}
const name = async (): Promise<unknown> => (await call('GET', '')).json.name;

const video = madeUpVideo();
const JPEG = new Uint8Array(3000).fill(7);
JPEG.set([0xff, 0xd8]);
const FACTS: ShareFacts = {
  title: 'Nightjar 4K on de_inferno', listed: true, map: 'de_inferno', player: 'Nightjar', badges: ['4K', '1v1 clutch'],
  kills: [{ at: 1.42, weapon: 'deagle', headshot: true, victim: 'kestrel', killer: 'Nightjar' }], seconds: 1.5, width: 1920, height: 1080, fps: 60,
};

/** Sends a file as the page does: the bytes in order, then the sizes that are known last. */
async function sendFile(id: string, name: string, bytes: Uint8Array, patches: { offset: number; bytes: Uint8Array }[] = []): Promise<void> {
  const f = (await call('POST', `file/begin?share=${id}&name=${name}`, {})).json.id as string;
  const half = bytes.length >> 1;
  for (const [at, part] of [[0, bytes.subarray(0, half)], [half, bytes.subarray(half)]] as const) assert.equal((await call('POST', `file/append?id=${f}&at=${at}`, part)).status, 204);
  for (const p of patches) assert.equal((await call('POST', `file/write?id=${f}&at=${p.offset}`, p.bytes)).status, 204);
  assert.equal((await call('POST', `file/finish?id=${f}`)).json.bytes, bytes.length);
}
/** A share whose files are all there. */
async function made(id?: string): Promise<string> {
  id ??= (await call('POST', 'begin', {})).json.id as string;
  await sendFile(id, 'video', video.bytes, video.patches);
  for (const n of ['picture', 'thumb']) assert.equal((await call('POST', `picture?id=${id}&name=${n}`, JPEG)).status, 204);
  return id;
}
const status = async (id: string): Promise<ShareStatus> => (await call<ShareStatus>('GET', `status?id=${id}`)).json;
/** Sends a share to the site and waits for how that ends. */
async function sent(id: string, facts: Partial<ShareFacts> = {}): Promise<ShareStatus> {
  const r = await call<ShareStatus>('POST', `send?id=${id}`, { ...FACTS, ...facts });
  assert.equal(r.status, 200, r.json.error);
  await until(async () => (await status(id)).state !== 'sending');
  return status(id);
}
const folders = (): string[] => (existsSync(SHARES) ? readdirSync(SHARES) : []);
/** Nothing is left behind, on this PC and on the site. */
async function nothingLeft(): Promise<void> {
  await until(() => share.activeShareCount() === 0);
  assert.deepEqual([folders(), site.clips.size, existsSync(VIDEOS)], [[], 0, false]);
}
const online = () => [...site.clips.values()].filter((c) => c.online);
/** The program as it is while the site is not there. (Once the switch is turned, this in the environment does the same.) */
const withoutSite = (): void => { if (CLIP_SITE_OPEN) process.env.KZDS_SITE = 'off'; else delete process.env.KZDS_SITE; };
/** This goes wrong with the first `times` requests of the kind. */
const wrong = (what: string, trouble: Trouble, times = Infinity): void => { site.trouble = (w, n) => (w === what && n <= times ? trouble : undefined); };

// ------------------------------------------------------------------ the switch

test('without the switch nothing of it is there, and no site is asked', async () => {
  withoutSite();
  assert.deepEqual((await call('GET', '')).json, { open: false, host: '', name: null });
  for (const [method, route] of [['POST', 'check'], ['POST', 'signin'], ['POST', 'begin'], ['POST', 'send?id=x'], ['GET', 'status?id=x']]) {
    const r = await call(method, route, method === 'POST' ? {} : undefined);
    assert.deepEqual([r.status, r.json.error], [404, 'There is no clip site.'], route);
  }
  assert.deepEqual([site.asked, folders()], [[], []]);
  for (const other of ['off', 'not an address', 'file:///C:/x', 'clips.test']) {
    process.env.KZDS_SITE = other;
    assert.equal((await call('GET', '')).json.open, false, other);
  }
});

test('with the switch, which is on since 3.6.0, it is the clip site itself, and to look asks nobody', async () => {
  assert.equal(CLIP_SITE_OPEN, true);
  assert.match(CLIP_SITE, /^https:\/\/[\w.-]+$/, 'https, and no slash at the end');
  delete process.env.KZDS_SITE;
  assert.equal(siteAddress(), CLIP_SITE);
  assert.deepEqual((await call('GET', '')).json, { open: true, host: 'clips.pugstars.xyz', name: null });
  assert.deepEqual(site.asked, []);
});

test('KZDS_SITE switches another address on', async () => {
  const { host } = new URL(site.url);
  assert.deepEqual((await call('GET', '')).json, { open: true, host, name: null });
  process.env.KZDS_SITE = ' https://clips.test/try/ ';
  assert.equal(siteAddress(), 'https://clips.test/try');
  assert.deepEqual(site.asked, [], 'to look whether it is there asks nobody');
});

test('only the pages of the program may use it, and only as it is meant', async () => {
  const other = { statusCode: 0, setHeader() {}, end() {} };
  const from = (headers: object): IncomingMessage => Object.assign(Readable.from([Buffer.from('{}')]), { method: 'POST', url: '/api/share/signin', headers: { host: '127.0.0.1:1', 'content-type': 'application/json', ...headers } }) as unknown as IncomingMessage;
  for (const h of [{ origin: 'https://evil.test' }, { 'sec-fetch-site': 'cross-site' }]) {
    await handleApi(from(h), other as unknown as ServerResponse);
    assert.equal(other.statusCode, 403);
  }
  await handleApi(from({ 'content-type': 'text/plain' }), other as unknown as ServerResponse);
  assert.equal(other.statusCode, 415);
  assert.equal((await call('GET', 'signout')).status, 405);
  assert.equal((await call('POST', '')).status, 405);
});

// ------------------------------------------------------------------ signing in

test('signing in: the browser gets the address of the contract, and the program its token', async () => {
  const { json: { id, url } } = await call<SignIn>('POST', 'signin', {});
  const u = new URL(url), q = Object.fromEntries(u.searchParams);
  assert.equal(u.origin + u.pathname, `${site.url}/connect`);
  assert.deepEqual(Object.keys(q), ['challenge', 'state', 'port']);
  assert.match(q.challenge, /^[\w-]{43}$/);
  assert.ok(/^[\w-]{22,}$/.test(q.state) && Number(q.port) > 1023);
  assert.equal((await call<SignInAnswer>('GET', `signin?id=${id}`)).json.state, 'waiting');
  const page = await site.browse(url);
  assert.equal(page.status, 200);
  assert.match(page.text, /<body>You can go back to CS Demo Studio\.<\/body>/);
  await until(async () => (await call<SignInAnswer>('GET', `signin?id=${id}`)).json.state === 'done');
  assert.equal(await name(), 'jean');
  assert.deepEqual(site.asked, ['GET /api/program/me', 'GET /connect', 'POST /api/program/token']);
  // that was the one answer it waited for: nobody listens any more
  await assert.rejects(fetch(`http://127.0.0.1:${q.port}/back?state=${q.state}&code=x`));
  assert.equal((await call('GET', 'signin?id=other')).status, 404);
});

test('a wrong state, another path or another method is not found, and it goes on waiting for the right answer', async () => {
  const { json: { id, url } } = await call<SignIn>('POST', 'signin', {});
  const { state, port } = Object.fromEntries(new URL(url).searchParams), at = `http://127.0.0.1:${port}`;
  for (const [where, method] of [
    ['/back?code=x', 'GET'], [`/back?state=${state.slice(1)}&code=x`, 'GET'], [`/back?state=${state}x&code=x`, 'GET'], [`/back?state=${state.toLowerCase()}&code=x`, 'GET'],
    [`/?state=${state}&code=x`, 'GET'], [`/back/?state=${state}&code=x`, 'GET'], ['/favicon.ico', 'GET'], [`/back?state=${state}&code=x`, 'POST'], [`/back?state=${state}&code=x`, 'HEAD'],
  ]) {
    const r = await fetch(at + where, { method });
    assert.deepEqual([r.status, await r.text()], [404, ''], `${method} ${where}`);
  }
  assert.deepEqual([(await call<SignInAnswer>('GET', `signin?id=${id}`)).json, site.asked], [{ state: 'waiting' }, ['GET /api/program/me']]);
  await site.browse(url);
  await until(async () => await name() === 'jean');
});

test('one answer counts: a second one on its heels gets nothing', async () => {
  const { json: { id, url } } = await call<SignIn>('POST', 'signin', {}), { state, port } = Object.fromEntries(new URL(url).searchParams);
  // (both have arrived before the first one is answered)
  const socket = net.connect({ host: '127.0.0.1', port: Number(port) });
  socket.write([1, 2].map((n) => `GET /back?state=${state}&code=made-up-${n} HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n`).join(''));
  await until(async () => (await call<SignInAnswer>('GET', `signin?id=${id}`)).json.state === 'failed');
  await wait(100);
  assert.deepEqual(site.asked, ['GET /api/program/me', 'POST /api/program/token']);
  socket.destroy();
});

test('it listens on this PC only', async () => {
  const { json: { url } } = await call<SignIn>('POST', 'signin', {}), port = Number(new URL(url).searchParams.get('port'));
  const reached = (host: string) => new Promise<boolean>((r) => { const s = net.connect({ host, port, timeout: 300 }); s.on('connect', () => { s.destroy(); r(true); }); s.on('error', () => r(false)); s.on('timeout', () => { s.destroy(); r(false); }); });
  assert.equal(await reached('127.0.0.1'), true);
  for (const i of Object.values(os.networkInterfaces()).flat()) if (i?.family === 'IPv4' && !i.internal) assert.equal(await reached(i.address), false, 'not in the network');
});

test('Cancel in the browser, Cancel in the program, and a second try', async () => {
  const first = (await call<SignIn>('POST', 'signin', {})).json;
  assert.equal((await site.browse(first.url, 'cancel')).status, 200);
  assert.deepEqual((await call<SignInAnswer>('GET', `signin?id=${first.id}`)).json, { state: 'cancelled' });
  const second = (await call<SignIn>('POST', 'signin', {})).json;
  assert.equal((await call('POST', `signin/stop?id=${second.id}`)).status, 204);
  await assert.rejects(site.browse(second.url));
  const third = (await call<SignIn>('POST', 'signin', {})).json, fourth = (await call<SignIn>('POST', 'signin', {})).json;
  await assert.rejects(site.browse(third.url), 'the try before does not listen any more');
  assert.equal(await name(), null);
  await site.browse(fourth.url);
  await until(async () => await name() === 'jean');
});

test('nobody answers in time', async () => {
  patience.browserMs = 60;
  const { json: { id, url } } = await call<SignIn>('POST', 'signin', {});
  await until(async () => (await call<SignInAnswer>('GET', `signin?id=${id}`)).json.state === 'late');
  await assert.rejects(site.browse(url));
  assert.equal(await name(), null);
});

test('a code that the site does not take, and a site that cannot be reached any more', async () => {
  const { json: { id, url } } = await call<SignIn>('POST', 'signin', {}), { state, port } = Object.fromEntries(new URL(url).searchParams);
  await fetch(`http://127.0.0.1:${port}/back?state=${state}&code=made-up`);
  await until(async () => (await call<SignInAnswer>('GET', `signin?id=${id}`)).json.state !== 'waiting');
  assert.deepEqual((await call('GET', `signin?id=${id}`)).json, { state: 'failed', error: 'This sign-in is not valid any more. Try again.' });
  // the verifier of another program is no use either
  const other = (await call<SignIn>('POST', 'signin', {})).json, changed = new URL(other.url);
  changed.searchParams.set('challenge', 'A'.repeat(43));
  await site.browse(changed.href);
  await until(async () => (await call<SignInAnswer>('GET', `signin?id=${other.id}`)).json.state === 'failed');
  assert.equal(await name(), null);
});

test('the program itself cannot reach the site: that is said at once, and nobody makes an account there for nothing', async () => {
  const { host } = new URL(site.url), begin = () => call<SignIn>('POST', 'signin', {});
  for (const [trouble, sentence, times] of [
    ['break', `The connection to ${host} was interrupted. Try again.`, 2],
    ['page', `${host} gave an answer that the program does not understand. Try again later.`, 2],
    [{ status: 503, error: 'The site is closed for a moment.' }, 'The site is closed for a moment.', 2],
    [{ status: 403 }, `${host} does not let the program in (HTTP 403). Perhaps your network blocks it.`, 1],
    [{ status: 429 }, `${host} does not let the program in (HTTP 429). Perhaps your network blocks it.`, 1],
  ] as [Trouble, string, number][]) {
    site.asked.length = 0;
    wrong('GET /api/program/me', trouble);
    const r = await begin();
    assert.deepEqual([r.status, r.json.error, r.json.url, site.asked], [502, sentence, undefined, Array(times).fill('GET /api/program/me')]);
  }
  // a break of a moment is none
  site.trouble = (_, n) => (n === 9 ? 'break' : undefined);
  site.asked.length = 0;
  await signIn();
  assert.equal(await name(), 'jean');
});

test('Upload again while the first try still looks for the site: the later one is the one that counts', async () => {
  wrong('GET /api/program/me', 'late', 1);
  const first = call<SignIn>('POST', 'signin', {});
  await until(() => site.asked.length === 1);
  const second = (await call<SignIn>('POST', 'signin', {})).json;
  assert.deepEqual([(await first).status, (await first).json.url], [502, undefined]);
  await site.browse(second.url);
  await until(async () => await name() === 'jean');
});

test('the program ends while it still looks for the site: nobody waits for a browser after that', async () => {
  wrong('GET /api/program/me', 'late', 1);
  const begins = call<SignIn>('POST', 'signin', {});
  await until(() => site.asked.length === 1);
  await share.stopAllShares();
  assert.deepEqual([(await begins).status, (await begins).json.url], [502, undefined]);
});

test('after the browser the site is silent: it is over long before the code would be of no use any more', async () => {
  assert.ok(3 * usual.askMs + 4_000 < 60_000);
  patience.askMs = 100;
  wrong('POST /api/program/token', 'silent');
  const { json: { id, url } } = await call<SignIn>('POST', 'signin', {});
  await site.browse(url);
  await until(async () => (await call<SignInAnswer>('GET', `signin?id=${id}`)).json.state !== 'waiting');
  assert.deepEqual((await call('GET', `signin?id=${id}`)).json, { state: 'failed', error: `${new URL(site.url).host} did not answer. Check your internet connection and try again.` });
  assert.equal(site.asked.filter((x) => x === 'POST /api/program/token').length, 3);
});

test('the token is in a file of its own, and only there', async () => {
  await signIn();
  const token = [...site.tokens.keys()][0], kept = JSON.parse(readFileSync(TOKEN_FILE, 'utf8'));
  assert.deepEqual(kept, { site: site.url, token, name: 'jean' });
  assert.equal(JSON.stringify((await call('GET', '')).json).includes(token), false, 'the page does not get it');
  // the next start of the program finds it, but not for another site
  const next = await import('../server/signin.ts?next' as string) as typeof import('../server/signin.ts');
  assert.equal((await next.signedIn())?.name, 'jean');
  process.env.KZDS_SITE = 'https://clips.test';
  assert.equal(await name(), null);
  process.env.KZDS_SITE = site.url;
  assert.equal(await name(), 'jean');
  assert.equal((await call('POST', 'signout', {})).status, 204);
  assert.deepEqual([await name(), existsSync(TOKEN_FILE)], [null, false], 'signed out here');
  await until(() => !site.tokens.size);
});

test('the installed program has the token encrypted, and keeps it in memory only when that does not work', async () => {
  const fresh = async (n: number) => import(`../server/signin.ts?vault${n}` as string) as Promise<typeof import('../server/signin.ts')>;
  const turned = (b: Buffer): Buffer => Buffer.from(b.map((x) => x ^ 0x5a)), vault = { seal: async (t: string) => turned(Buffer.from(t)), open: async (b: Buffer) => turned(b).toString() };
  const inBrowser = async (s: typeof import('../server/signin.ts')) => { const { id, url } = await s.beginSignIn(); await site.browse(url); await until(() => s.signInAnswer(id)?.state === 'done'); };
  const one = await fresh(1);
  one.keepTokenIn(vault);
  await inBrowser(one);
  const text = readFileSync(TOKEN_FILE, 'utf8'), token = [...site.tokens.keys()][0];
  assert.ok(!text.includes(token) && !text.includes('jean'), text);
  assert.deepEqual(Object.keys(JSON.parse(text)), ['site', 'sealed']);
  const two = await fresh(2);
  two.keepTokenIn(vault);
  assert.equal((await two.signedIn())?.token, token);
  // the file of another Windows user, and one that is not encrypted, are none
  const three = await fresh(3);
  three.keepTokenIn({ ...vault, open: async () => { throw new Error('made up'); } });
  assert.equal(await three.signedIn(), null);
  const four = await fresh(4);
  four.keepTokenIn({ seal: async () => null, open: vault.open });
  await inBrowser(four);
  assert.equal((await four.signedIn())?.name, 'jean');
  assert.equal(existsSync(TOKEN_FILE), false);
  writeFileSync(TOKEN_FILE, JSON.stringify({ site: site.url, token, name: 'jean' }));
  const five = await fresh(5);
  five.keepTokenIn(vault);
  assert.equal(await five.signedIn(), null);
});

// ------------------------------------------------------------------ before a video is made

test('the site is asked first: who is there, how many clips are left, and whether it is there at all', async () => {
  assert.deepEqual([(await call('POST', 'check', {})).json, site.asked], [{ name: null }, []], 'nobody signed in: nobody is asked');
  await signIn();
  site.tokens.set([...site.tokens.keys()][0], 'jean the second');
  assert.deepEqual((await call('POST', 'check', {})).json, { name: 'jean the second' });
  assert.equal(await name(), 'jean the second');
  site.uploadsLeft = 0;
  const none = await call('POST', 'check', {});
  assert.deepEqual([none.status, none.json.error], [429, 'You cannot share any more clips today. Try again tomorrow.']);
  // it says about how large the clip will be, and the site why not
  site.why = 'The site is full\nat the moment.';
  site.about.length = 0;
  const full = await call('POST', 'check', { bytes: 23_456_789.4 });
  assert.deepEqual([full.status, full.json.error], [429, 'The site is full at the moment.']);
  for (const bytes of [undefined, 'x', -1, null, 1e300]) await call('POST', 'check', { bytes });
  assert.deepEqual(site.about, ['23456790', '0', '0', '0', '0', '0']);
  site.uploadsLeft = 3;
  site.tokens.clear();
  assert.deepEqual([(await call('POST', 'check', {})).json, existsSync(TOKEN_FILE)], [{ name: null }, false], 'signed out on the site');
  await signIn();
  await site.close();
  const gone = await call('POST', 'check', {});
  assert.deepEqual([gone.status, gone.json.error], [502, `${new URL(site.url).host} could not be reached. Check your internet connection.`]);
  assert.equal(await name(), 'jean', 'that is no reason to forget who is signed in');
});

// ------------------------------------------------------------------ the whole way

test('the whole way: the clip is on the site with everything about it, and nothing is left here', async () => {
  await signIn();
  const id = await made();
  assert.equal(folders().length, 1);
  assert.match(folders()[0], new RegExp(`^${process.pid}-[0-9a-f]{16}$`));
  assert.equal((await status(id)).state, 'making');
  site.asked.length = 0;
  const end = await sent(id), [clip] = online();
  assert.deepEqual(end, { state: 'done', sent: end.total, total: video.file.length + 2 * JPEG.length, url: `${site.url}/c/${clip.id}`, before: false });
  assert.deepEqual(site.asked, ['POST /api/clips', 'PUT /api/clips/<clip>/video', 'PUT /api/clips/<clip>/picture', 'PUT /api/clips/<clip>/thumb', 'POST /api/clips/<clip>/done']);
  const { files, ...facts } = clip.said;
  assert.deepEqual(facts, FACTS);
  assert.deepEqual(Object.keys(files), ['video', 'picture', 'thumb'], 'what was not made is not announced');
  assert.deepEqual(clip.files.get('video'), Buffer.from(video.file));
  await until(() => !folders().length);
  assert.equal(existsSync(VIDEOS), false);
  await call('POST', `close?id=${id}`);
  await until(() => share.activeShareCount() === 0);
  assert.equal(online().length, 1, 'closing the window takes nothing back');
});

test('the smaller video goes along with every clip', async () => {
  await signIn();
  const id = await made();
  await sendFile(id, 'small', video.file);
  const end = await sent(id);
  assert.deepEqual([end.state, end.total], ['done', 2 * video.file.length + 2 * JPEG.length]);
  assert.deepEqual([...online()[0].files.keys()], ['video', 'small', 'picture', 'thumb']);
  assert.deepEqual(online()[0].files.get('small'), Buffer.from(video.file));
});

test('... and when it could not be made, or got too large, only a video above 48,000,000 bytes is not sent without it', async () => {
  await signIn();
  const large = new Uint8Array(48_000_001);
  large.set(video.file);
  for (const bytes of [48_000_000, 48_000_001]) {
    for (const small of ['given up', 'too large']) {
      const id = await made(), n = online().length, what = `${bytes}, ${small}`;
      // (each clip is another one for the site)
      large[video.file.length - 1] ^= 1 + n;
      await sendFile(id, 'video', large.subarray(0, bytes));
      if (small === 'too large') await sendFile(id, 'small', large);
      else {
        const begun = (await call('POST', `file/begin?share=${id}&name=small`, {})).json.id as string;
        await call('POST', `file/append?id=${begun}&at=0`, video.file.subarray(0, 100));
        await call('POST', `file/cancel?id=${begun}`);
      }
      if (bytes === 48_000_000) {
        assert.equal((await sent(id)).state, 'done', what);
        assert.deepEqual([...online().at(-1)!.files.keys()], ['video', 'picture', 'thumb'], what);
        continue;
      }
      if (small === 'too large') assert.match((await sent(id)).error!, /too large/, what);
      else assert.deepEqual((await call('POST', `send?id=${id}`, FACTS)).json, { error: 'The clip is not complete.' }, what);
      assert.equal(online().length, n, what);
    }
  }
});

test('a preview goes along when it is whole, and the clip goes without one that is not', async () => {
  await signIn();
  const id = await made();
  await sendFile(id, 'preview', video.file);
  assert.equal((await sent(id)).state, 'done');
  assert.deepEqual([...online()[0].files.keys()], ['video', 'preview', 'picture', 'thumb']);
  const other = await made(), another = Uint8Array.from(video.file);
  another[another.length - 1] ^= 1;
  await sendFile(other, 'video', another);
  const begun = (await call('POST', `file/begin?share=${other}&name=preview`, {})).json.id as string;
  await call('POST', `file/append?id=${begun}&at=0`, video.file.subarray(0, 100));
  await call('POST', `file/cancel?id=${begun}`);
  assert.equal((await sent(other)).state, 'done');
  assert.deepEqual([...online()[1].files.keys()], ['video', 'picture', 'thumb']);
});

test('... or without one that is larger than the site takes', async () => {
  await signIn();
  const id = await made(), large = new Uint8Array(PREVIEW_MOST + 1);
  large.set(video.file);
  await sendFile(id, 'preview', large);
  assert.equal((await sent(id)).state, 'done');
  assert.deepEqual([...online()[0].files.keys()], ['video', 'picture', 'thumb']);
});

test('how far it is can be seen while it goes', async () => {
  await signIn();
  const id = await made();
  site.speed = 1_500_000;
  await call('POST', `send?id=${id}`, FACTS);
  const seen: number[] = [];
  await until(async () => { const s = await status(id); if (s.sent !== seen.at(-1)) seen.push(s.sent); return s.state === 'done'; });
  assert.deepEqual([...seen].sort((a, b) => a - b), seen);
  assert.ok(seen.length > 2, seen.join(' '));
});

test('a share that is not complete is not sent, and what is no picture is not taken', async () => {
  await signIn();
  const id = (await call('POST', 'begin', {})).json.id as string;
  assert.equal((await call('POST', `send?id=${id}`, FACTS)).status, 409);
  assert.equal((await call('POST', `picture?id=${id}&name=picture`, new Uint8Array(100))).status, 400);
  assert.equal((await call('POST', `picture?id=${id}&name=thumb`, new Uint8Array(150_001).fill(0xff))).status, 413);
  await made(id);
  const f = (await call('POST', `file/begin?share=${id}&name=video`, {})).json.id;
  assert.equal((await call('POST', `send?id=${id}`, FACTS)).status, 409, 'the video is being made once more');
  assert.equal((await call('POST', `file/append?id=${f}&at=5`, new Uint8Array(5))).status, 409);
  assert.equal((await call('POST', `file/finish?id=${f}`)).status, 400);
  assert.equal((await call('POST', `file/cancel?id=${f}`)).status, 204);
  await made(id);
  assert.equal((await call('POST', `send?id=${id}`, { ...FACTS, title: ' ' })).status, 400);
  assert.equal((await call('POST', `send?id=${id}`, { ...FACTS, title: 'x'.repeat(81) })).status, 400);
  assert.equal((await sent(id)).state, 'done');
  assert.equal((await call('POST', 'send?id=other', FACTS)).status, 404);
});

// ------------------------------------------------------------------ connections that break

for (const what of ['POST /api/clips', 'PUT /api/clips/<clip>/video', 'PUT /api/clips/<clip>/thumb', 'POST /api/clips/<clip>/done']) {
  for (const trouble of ['break', 'lost'] as const) {
    test(`the connection breaks three times at ${what} (${trouble}): it is tried again by itself`, async () => {
      await signIn();
      wrong(what, trouble, 3);
      const end = await sent(await made());
      assert.equal(end.state, 'done', end.error);
      assert.equal(site.asked.filter((x) => x === what).length, 4);
      assert.equal(online().length, 1);
      assert.equal(end.url, `${site.url}/c/${online()[0].id}`);
    });
  }
}

test('it breaks every time: the person is asked, and the next try sends only what is missing', async () => {
  await signIn();
  const id = await made();
  patience.againMs = [10, 300, 20];
  wrong('PUT /api/clips/<clip>/picture', 'break', 4);
  await call('POST', `send?id=${id}`, FACTS);
  await until(async () => (await status(id)).again);
  await until(async () => (await status(id)).state !== 'sending');
  const end = await status(id);
  assert.deepEqual([end.state, end.error], ['failed', `The connection to ${new URL(site.url).host} was interrupted. Try again.`]);
  assert.equal(site.asked.filter((x) => x.endsWith('/picture')).length, 4);
  assert.equal(folders().length, 1, 'the video is kept');
  site.asked.length = 0;
  assert.equal((await sent(id)).state, 'done');
  assert.deepEqual(site.asked, ['PUT /api/clips/<clip>/picture', 'PUT /api/clips/<clip>/thumb', 'POST /api/clips/<clip>/done']);
});

test('a site that is silent is a broken connection too', async () => {
  await signIn();
  Object.assign(patience, { silentMs: 400, askMs: 400 });
  for (const what of ['POST /api/clips', 'PUT /api/clips/<clip>/video']) {
    wrong(what, 'silent');
    const end = await sent(await made());
    assert.deepEqual([end.state, end.error], ['failed', `${new URL(site.url).host} did not answer. Check your internet connection and try again.`]);
    assert.equal(site.asked.filter((x) => x === what).length, 4, what);
  }
});

test('the question before a video is made does not take minutes when the site is silent', async () => {
  assert.ok(usual.askMs <= 15_000);
  await signIn();
  site.asked.length = 0;
  patience.askMs = 80;
  wrong('GET /api/program/me', 'silent');
  const r = await call('POST', 'check', {});
  assert.deepEqual([r.status, r.json.error], [502, `${new URL(site.url).host} did not answer. Check your internet connection and try again.`]);
  assert.equal(site.asked.filter((x) => x === 'GET /api/program/me').length, 2);
});

test('a connection that ends without an answer, or with something else, is one that broke', async () => {
  let says = '';
  const odd = net.createServer((s) => { s.on('error', () => {}); s.once('data', () => { s.end(says); }); });
  await new Promise<void>((r) => { odd.listen(0, '127.0.0.1', r); });
  try {
    process.env.KZDS_SITE = `http://127.0.0.1:${(odd.address() as net.AddressInfo).port}`;
    for (says of ['', 'HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: other\r\n\r\n', 'SSH-2.0-OpenSSH_9.6\r\n', 'HTTP/1.1 200 OK\r\nContent-Length: 90\r\n\r\n{"name":']) {
      const r = await Promise.race([askSite('GET', '/api/program/me').then(() => 'an answer', (err: unknown) => err), wait(5_000).then(() => 'nothing at all')]);
      assert.ok(r instanceof SiteError && r.trouble === 'broken', `${JSON.stringify(says)}: ${String(r)}`);
    }
  } finally { await new Promise((r) => { odd.close(r); }); }
});

test('somebody on the way answers in the place of the site, with a page: nothing is taken for done', async () => {
  await signIn();
  const strange = `${new URL(site.url).host} gave an answer that the program does not understand. Try again later.`;
  for (const what of ['POST /api/clips', 'PUT /api/clips/<clip>/video', 'POST /api/clips/<clip>/done']) {
    let times = 0;
    site.trouble = (w) => (w === what && ++times <= 4 ? 'page' : undefined);
    const id = await made(), end = await sent(id, { title: what });
    assert.deepEqual([end.state, end.error, online().length], ['failed', strange, 0], what);
    assert.equal((await sent(id, { title: what })).state, 'done', what);
    assert.equal(online()[0].files.size, 3);
    await call('POST', `cancel?id=${id}`);
    await nothingLeft();
  }
  wrong('GET /api/program/me', 'page');
  assert.equal((await call('POST', 'check', {})).json.error, strange);
});

test('a problem of the site itself is tried again, a no is not', async () => {
  await signIn();
  const { host } = new URL(site.url);
  for (const [status, error, tries, says] of [
    [500, undefined, 4, `${host} has a problem right now. Try again later.`],
    [503, 'The site is being repaired. Try again in ten minutes.', 4, 'The site is being repaired. Try again in ten minutes.'],
    [403, 'Confirm your mail address first.', 1, 'Confirm your mail address first.'],
    [413, 'A clip can be up to 3 minutes long.', 1, 'A clip can be up to 3 minutes long.'],
    [413, undefined, 1, `The clip is too large or too long for ${host}. Make it shorter.`],
    [422, 'This title is not allowed: Nightjar', 1, 'This title is not allowed: Nightjar'],
    [429, 'You have shared 20 clips today. Tomorrow you can share more.', 1, 'You have shared 20 clips today. Tomorrow you can share more.'],
    [404, undefined, 2, `${host} did not take the clip (HTTP 404). Try again later.`],
  ] as [number, string | undefined, number, string][]) {
    for (const what of ['POST /api/clips', 'PUT /api/clips/<clip>/video', 'POST /api/clips/<clip>/done']) {
      site.asked.length = 0;
      let times = 0;
      site.trouble = (w) => {
        if (w !== what) return;
        times++;
        if (status === 404) site.clips.clear();
        return { status, error };
      };
      const id = await made(), end = await sent(id);
      assert.deepEqual([end.state, end.error], ['failed', says], `${status} at ${what}`);
      assert.equal(times, status === 404 && what === 'POST /api/clips' ? 1 : tries, `${status} at ${what}`);
      site.trouble = () => {};
      await call('POST', `cancel?id=${id}`);
      await nothingLeft();
    }
  }
});

test('another title after a no: the site gets it as a new clip, and the old try is taken back', async () => {
  await signIn();
  const id = await made();
  wrong('PUT /api/clips/<clip>/thumb', { status: 422, error: 'no' });
  assert.equal((await sent(id)).error, 'no');
  site.trouble = () => {};
  assert.equal((await sent(id, { title: 'Another title' })).state, 'done');
  await until(() => site.clips.size === 1);
  assert.equal(online()[0].said.title, 'Another title');
  assert.equal(online()[0].files.size, 3, 'with all its files');
});

test('the clip got online and no answer came through. With another title it is a new clip, and the link leads to that one', async () => {
  await signIn();
  const id = await made();
  let times = 0;
  site.trouble = (w) => (w.endsWith('/done') && ++times <= 4 ? 'lost' : undefined);
  assert.equal((await sent(id)).state, 'failed');
  const [old] = online();
  // (the site takes its time to delete it, and until then it takes the same video for the old one)
  site.trouble = (w) => (w.startsWith('DELETE') ? 'late' : undefined);
  const end = await sent(id, { title: 'Another title' });
  assert.deepEqual([end.state, end.before, online().map((c) => c.said.title)], ['done', false, ['Another title']]);
  assert.ok(online()[0].id !== old.id && end.url === `${site.url}/c/${online()[0].id}`, 'a link that works');
});

test('one answer is lost in the moment when it is done: nobody hears that the clip was shared before', async () => {
  await signIn();
  wrong('POST /api/clips/<clip>/done', 'lost', 1);
  site.trouble = ((lost) => (w, n) => { if (w.endsWith('/done') && n > 1) return { status: 409, error: 'This clip is online already.', url: `${site.url}/c/${[...site.clips.keys()][0]}` }; return lost(w, n); })(site.trouble);
  const end = await sent(await made());
  assert.deepEqual([end.state, end.before, end.url], ['done', false, `${site.url}/c/${online()[0].id}`]);
});

test('the last clip of the day broke off: it can be finished, and the next one has to wait', async () => {
  await signIn();
  const id = await made(), none = 'You cannot share any more clips today. Try again tomorrow.';
  wrong('PUT /api/clips/<clip>/thumb', 'break', 4);
  assert.equal((await sent(id)).state, 'failed');
  // (it counts from the moment when the site is told of it)
  site.uploadsLeft = 0;
  assert.deepEqual((await call('POST', 'check', {})).json, { name: 'jean' });
  assert.equal((await sent(id)).state, 'done');
  assert.equal((await call('POST', 'check', {})).json.error, none);
});

test('... also when the program never heard that the site knows of it', async () => {
  await signIn();
  const id = await made();
  wrong('POST /api/clips', 'lost', 4);
  assert.equal((await sent(id)).state, 'failed');
  site.uploadsLeft = 0;
  assert.deepEqual((await call('POST', 'check', {})).json, { name: 'jean' });
  assert.equal((await sent(id)).state, 'done');
  assert.equal((await call('POST', 'check', {})).status, 429);
});

test('a file that the site has lost meanwhile: the next try sends it again', async () => {
  await signIn();
  const id = await made();
  site.trouble = (w) => { if (w.endsWith('/done')) for (const c of site.clips.values()) c.files.delete('video'); };
  assert.deepEqual([(await sent(id)).error, (await sent(id)).error], ['The video is missing.', 'The video is missing.']);
  site.trouble = () => {};
  assert.equal((await sent(id)).state, 'done');
});

test('the site has given up on the upload meanwhile: it is told of the clip once more', async () => {
  await signIn();
  const id = await made();
  wrong('PUT /api/clips/<clip>/thumb', { status: 422, error: 'no' });
  await sent(id);
  site.trouble = () => {};
  site.clips.clear();
  assert.equal((await sent(id)).state, 'done');
  assert.equal(online()[0].files.size, 3);
});

// ------------------------------------------------------------------ signed out, and shared before

for (const what of ['POST /api/clips', 'PUT /api/clips/<clip>/video', 'POST /api/clips/<clip>/done']) {
  test(`signed out in the middle (${what}): after signing in it goes on where it was`, async () => {
    await signIn();
    const id = await made();
    wrong(what, { status: 401, error: 'You are signed out.' }, 1);
    const end = await sent(id);
    assert.deepEqual([end.state, end.error], ['signed out', undefined]);
    assert.deepEqual([await name(), existsSync(TOKEN_FILE)], [null, false], 'the old token is no use any more');
    assert.equal((await sent(id)).state, 'signed out', 'and not without signing in');
    await signIn();
    const from = site.asked.length;
    assert.equal((await sent(id)).state, 'done');
    assert.equal(site.asked.slice(from)[0], what);
    assert.equal(site.clips.size, 1);
  });
}

test('... as somebody else: it is their clip then', async () => {
  await signIn();
  const id = await made();
  wrong('PUT /api/clips/<clip>/picture', { status: 401 }, 1);
  await sent(id);
  await signIn('Vesper');
  assert.equal((await sent(id)).state, 'done');
  assert.deepEqual(online().map((c) => [c.owner, c.files.size]), [['Vesper', 3]]);
});

test('the same video once more: the answer is the page of the first time', async () => {
  await signIn();
  const first = await sent(await made()), again = await made(), end = await sent(again);
  assert.deepEqual([end.state, end.before, end.url], ['done', true, first.url]);
  await call('POST', `cancel?id=${again}`);
  await until(() => share.activeShareCount() <= 1);
  assert.equal(online().length, 1, 'Cancel does not touch the clip from before');
});

// ------------------------------------------------------------------ Cancel

for (const what of ['', 'POST /api/clips', 'PUT /api/clips/<clip>/video', 'PUT /api/clips/<clip>/thumb', 'POST /api/clips/<clip>/done']) {
  test(`Cancel ${what ? `while the site is asked: ${what}` : 'while the video is made'}: nothing is left, here or there`, async () => {
    await signIn();
    const id = what ? await made() : (await call('POST', 'begin', {})).json.id as string;
    if (what) {
      let begun = false;
      // (slow enough to be in the middle of it)
      site.trouble = (w) => { if (w === what) { begun = true; site.speed = w.startsWith('PUT') ? 200_000 : w.endsWith('done') ? 5 : 2_000; } };
      await call('POST', `send?id=${id}`, FACTS);
      await until(() => begun);
    } else await call('POST', `file/append?id=${(await call('POST', `file/begin?share=${id}&name=video`, {})).json.id}&at=0`, video.bytes);
    assert.equal(folders().length, 1);
    const from = performance.now();
    assert.equal((await call('POST', `cancel?id=${id}`)).status, 204);
    assert.ok(performance.now() - from < 1_000, 'and nobody waits for it');
    assert.equal((await call('GET', `status?id=${id}`)).status, 404);
    await nothingLeft();
  });
}

for (const what of ['POST /api/clips', 'POST /api/clips/<clip>/done']) {
  test(`Cancel when the site has done it and not said so yet (${what}): its answer is waited for, and nothing is left`, async () => {
    await signIn();
    const id = await made();
    wrong(what, 'late');
    await call('POST', `send?id=${id}`, FACTS);
    await until(() => (what === 'POST /api/clips' ? site.clips.size : online().length) === 1);
    await call('POST', `cancel?id=${id}`);
    await nothingLeft();
  });
}

test('Cancel after signing in once more in the middle: the site is asked with the new key', async () => {
  await signIn();
  const id = await made();
  wrong('PUT /api/clips/<clip>/picture', { status: 401 }, 1);
  assert.equal((await sent(id)).state, 'signed out');
  site.tokens.clear();
  await signIn();
  site.trouble = (w) => (w.endsWith('/picture') ? 'silent' : undefined);
  await call('POST', `send?id=${id}`, FACTS);
  await until(() => site.asked.filter((x) => x.endsWith('/picture')).length === 2);
  await call('POST', `cancel?id=${id}`);
  await nothingLeft();
});

test('Cancel while a picture is still on its way from the page: its folder is not made again', async () => {
  const id = (await call('POST', 'begin', {})).json.id as string;
  let more = (_b: Buffer | null): void => {};
  const body = new Readable({ read() {} });
  more = (b) => { body.push(b); };
  const req = Object.assign(body, { method: 'POST', url: `/api/share/picture?id=${id}&name=picture`, headers: { host: '127.0.0.1:1', 'content-type': 'application/octet-stream' } });
  const res = { statusCode: 200, headersSent: false, setHeader() {}, end() { this.headersSent = true; } };
  const answered = handleApi(req as unknown as IncomingMessage, res as unknown as ServerResponse);
  more(Buffer.from(JPEG.subarray(0, 1000)));
  await wait(20);
  await call('POST', `cancel?id=${id}`);
  await until(() => share.activeShareCount() === 0);
  more(Buffer.from(JPEG.subarray(1000)));
  more(null);
  await answered;
  assert.deepEqual([res.statusCode, folders()], [404, []]);
});

// ------------------------------------------------------------------ given up, and the site cannot be reached

/** A clip that is online, whose person has pressed Cancel because the program did not hear of it. The site is still away. */
async function owed(): Promise<void> {
  const id = await made();
  let done = false;
  site.trouble = (w) => { if (done) return 'break'; if (w.endsWith('/done')) { done = true; return 'lost'; } };
  await call('POST', `send?id=${id}`, FACTS);
  await until(async () => (await status(id)).again);
  await call('POST', `cancel?id=${id}`);
  await until(() => share.activeShareCount() === 0);
  assert.deepEqual([online().length, folders()], [1, []]);
}

test('Cancel in the moment when the clip got online and the connection broke: it is deleted before the next one is shared', async () => {
  await signIn();
  await owed();
  assert.deepEqual(notedDown(), [online()[0].id]);
  assert.doesNotMatch(readFileSync(OWED, 'utf8'), /jean|Nightjar|token/);
  site.uploadsLeft = 0;
  site.trouble = (w) => { if (w.startsWith('DELETE')) site.uploadsLeft = 1; };
  assert.deepEqual((await call('POST', 'check', {})).json, { name: 'jean' }, 'and it does not count any more');
  assert.deepEqual([site.clips.size, notedDown()], [0, []]);
});

test('... or by itself, as soon as the site is there again', async () => {
  patience.owedMs = 40;
  await signIn();
  await owed();
  const asked = site.asked.length;
  await until(() => site.asked.length > asked + 2);
  assert.equal(online().length, 1);
  site.trouble = () => {};
  await until(() => site.clips.size === 0 && !notedDown().length);
  const after = site.asked.length;
  await wait(300);
  assert.equal(site.asked.length, after, 'and then nobody asks any more');
});

test('... or at the next start of the program, for the person whose clip it is, whatever they are called by then', async () => {
  await signIn();
  await owed();
  site.trouble = () => {};
  const next = await import('../server/owed.ts?next' as string) as typeof import('../server/owed.ts');
  site.tokens.clear();
  assert.equal(await next.payAll(), false, 'the site does not know the key any more');
  assert.equal(await name(), null);
  await signIn('Vesper');
  assert.equal(await next.payAll(), false, 'it is not the clip of this one');
  assert.deepEqual([online().length, notedDown().length], [1, 1]);
  online()[0].owner = 'marlow';
  await signIn('marlow');
  assert.equal(await next.payAll(), true);
  assert.deepEqual([site.clips.size, notedDown()], [0, []]);
});

test('... or with the last use of the key, when the person signs out', async () => {
  await signIn();
  await owed();
  site.trouble = () => {};
  await call('POST', 'signout', {});
  await until(() => share.activeShareCount() === 0);
  assert.deepEqual([site.clips.size, site.tokens.size, notedDown()], [0, 0, []]);
});

test('only when the site itself says that it is deleted it is struck out', async () => {
  await signIn();
  await owed();
  for (const trouble of [{ status: 302 }, { status: 400 }, { status: 403 }, { status: 409, url: `${site.url}/c/x` }, { status: 429 }, 'page', 'break'] as Trouble[]) {
    wrong('DELETE /api/clips/<clip>', trouble);
    await call('POST', 'check', {});
    assert.deepEqual([online().length, notedDown().length], [1, 1], JSON.stringify(trouble));
  }
  site.trouble = () => {};
  await call('POST', 'check', {});
  assert.deepEqual([site.clips.size, notedDown()], [0, []]);
});

test('a no to one of them does not keep the others waiting', async () => {
  await signIn();
  await owed();
  const [{ id: first, said, files }] = online(), later = await import('../server/owed.ts');
  site.clips.set('second', { id: 'second', owner: 'jean', said, files, online: true });
  await later.owe('second', site.url);
  let no = true;
  site.trouble = (w) => { if (!no || !w.startsWith('DELETE')) return undefined; no = false; return { status: 500 }; };
  await call('POST', 'check', {});
  assert.deepEqual([[...site.clips.keys()], notedDown()], [[first], [first]]);
});

test('the key was taken away on the site: the program does not go on asking with it', async () => {
  patience.owedMs = 20;
  await signIn();
  await owed();
  site.trouble = () => {};
  site.tokens.clear();
  await until(async () => (await name()) === null);
  const asked = site.asked.length;
  await wait(300);
  assert.deepEqual([site.asked.length, notedDown().length], [asked, 1]);
});

test('what was given up is not handed out again, when the same video comes once more: it goes first', async () => {
  await signIn();
  await owed();
  const [{ id: old }] = online();
  site.trouble = (w) => (w.startsWith('DELETE') ? 'break' : undefined);
  const id = await made(), end = await sent(id, { listed: false });
  assert.deepEqual([end.state, end.error, online().map((c) => c.id)], ['failed', `The connection to ${new URL(site.url).host} was interrupted. Try again.`, [old]]);
  site.trouble = () => {};
  const next = await sent(id, { listed: false });
  assert.deepEqual([next.state, next.before, online().map((c) => c.said.listed), notedDown()], ['done', false, [false], []]);
  assert.ok(next.url === `${site.url}/c/${online()[0].id}` && online()[0].id !== old);
});

test('after a month nobody asks for it any more', async () => {
  await signIn();
  writeFileSync(OWED, JSON.stringify({ abcdefghi: { site: site.url, since: Date.now() - 31 * 24 * 3_600_000 }, '../me': { site: site.url, since: Date.now() }, x: 5 }));
  await call('POST', 'check', {});
  assert.ok(!site.asked.some((x) => x.startsWith('DELETE')));
  assert.ok(!notedDown().includes('abcdefghi'));
  writeFileSync(OWED, '{}');
});

test('Cancel in the moment when it was done: the clip goes again', async () => {
  await signIn();
  const id = await made();
  await sent(id);
  assert.equal(online().length, 1);
  await call('POST', `cancel?id=${id}`);
  await nothingLeft();
});

test('Cancel while the connection is broken: it is not tried again, and the site is told as soon as it answers', async () => {
  await signIn();
  const id = await made();
  patience.againMs = [40, 40, 40];
  let broken = true;
  site.trouble = (w) => (broken && w !== 'POST /api/clips' ? 'break' : undefined);
  await call('POST', `send?id=${id}`, FACTS);
  await until(async () => (await status(id)).again);
  await call('POST', `cancel?id=${id}`);
  await until(() => site.asked.includes('DELETE /api/clips/<clip>'));
  broken = false;
  await nothingLeft();
  assert.equal(site.asked.filter((x) => x.startsWith('PUT')).length, 1);
});

test('the program ends in the middle: it does not wait long for the site', async () => {
  await signIn();
  const id = await made(), done = await made();
  await sent(done, { title: 'this one is done' });
  site.trouble = (w) => (w.startsWith('PUT') ? 'silent' : undefined);
  await call('POST', `send?id=${id}`, { ...FACTS, title: 'this one is not' });
  // (the first one is on the site, so this is the same video)
  assert.equal((await status(id)).state, 'sending');
  await until(async () => (await status(id)).state !== 'sending');
  site.clips.clear();
  const third = await made();
  await call('POST', `send?id=${third}`, FACTS);
  await until(() => site.asked.some((x) => x.startsWith('PUT') && x.endsWith('/video')) && site.clips.size === 1);
  const from = performance.now();
  assert.equal(await share.stopAllShares(), 3);
  assert.ok(performance.now() - from < 1_500);
  assert.deepEqual([folders(), site.clips.size, share.activeShareCount()], [[], 0, 0]);
  // a site that does not answer at all is not waited for longer than that
  site.trouble = () => {};
  const last = await made();
  site.trouble = (w) => (w === 'POST /api/clips' ? undefined : 'silent');
  await call('POST', `send?id=${last}`, FACTS);
  await until(() => site.clips.size === 1);
  const t = performance.now();
  await share.stopAllShares();
  assert.ok(performance.now() - t < 1_500);
  assert.deepEqual(folders(), []);
});

test('the program ends while the site is still waited for after Cancel: only a little longer', async () => {
  Object.assign(patience, { lateMs: 20_000, quickMs: 100, endMs: 5_000 });
  await signIn();
  const id = await made();
  // (the answer that the clip is online does not come; it is deleted all the same)
  wrong('POST /api/clips/<clip>/done', 'silent');
  await call('POST', `send?id=${id}`, FACTS);
  await until(() => site.asked.some((x) => x.endsWith('/done')));
  await call('POST', `cancel?id=${id}`);
  const from = performance.now();
  await share.stopAllShares();
  assert.ok(performance.now() - from < 1_500, `${performance.now() - from} ms`);
  assert.deepEqual([site.clips.size, folders()], [0, []]);
});

test('the program ends in the pause before the next try to delete it: one more try, and it is noted down', async () => {
  patience.againMs = [20_000];
  await signIn();
  const id = await made();
  await sent(id);
  wrong('DELETE /api/clips/<clip>', 'break');
  await call('POST', `cancel?id=${id}`);
  const deletes = (): number => site.asked.filter((x) => x.startsWith('DELETE')).length, asked = deletes();
  await until(() => deletes() > asked);
  await wait(20);
  const from = performance.now();
  await share.stopAllShares();
  assert.ok(performance.now() - from < 1_500);
  assert.equal(deletes(), asked + 2);
  assert.deepEqual(notedDown(), [online()[0].id]);
});

test('the program is gone before the site has answered anything: the clip is noted down by then', async () => {
  Object.assign(patience, { quickMs: 1_500, endMs: 700 });
  await signIn();
  const id = await made();
  wrong('POST /api/clips/<clip>/done', 'silent');
  await call('POST', `send?id=${id}`, FACTS);
  await until(() => site.asked.some((x) => x.endsWith('/done')));
  await share.stopAllShares();
  assert.ok(!site.asked.some((x) => x.startsWith('DELETE')));
  assert.deepEqual(notedDown(), [...site.clips.keys()]);
  await nothingLeft();
});

test('another title while the site cannot delete the old try: it does not go on before that', async () => {
  await signIn();
  const id = await made();
  wrong('PUT /api/clips/<clip>/thumb', { status: 422, error: 'no' });
  await sent(id);
  const [old] = site.clips.keys();
  site.trouble = (w) => (w.startsWith('DELETE') ? 'break' : undefined);
  const end = await sent(id, { title: 'Another title' });
  assert.deepEqual([end.state, end.error, notedDown()], ['failed', `The connection to ${new URL(site.url).host} was interrupted. Try again.`, [old]]);
  site.trouble = (w) => (w.startsWith('DELETE') ? 'silent' : undefined);
  patience.askMs = 80;
  assert.equal((await sent(id, { title: 'Another title' })).error, `${new URL(site.url).host} did not answer. Check your internet connection and try again.`);
  site.trouble = () => {};
  assert.equal((await sent(id, { title: 'Another title' })).state, 'done');
  assert.deepEqual([[...site.clips.values()].map((c) => c.said.title), notedDown()], [['Another title'], []]);
});

test('... and with the first title again after that: the old try is not taken up any more, because it is to be deleted', async () => {
  await signIn();
  const id = await made();
  wrong('PUT /api/clips/<clip>/thumb', { status: 422, error: 'no' });
  await sent(id);
  const [old] = site.clips.keys();
  site.trouble = (w) => (w.startsWith('DELETE') ? 'break' : undefined);
  assert.equal((await sent(id, { title: 'Another title' })).state, 'failed');
  assert.equal((await sent(id)).state, 'failed', 'or the clip would be online and deleted a minute later');
  assert.deepEqual([online().length, notedDown()], [0, [old]]);
  site.trouble = () => {};
  assert.equal((await sent(id)).state, 'done');
  await call('POST', 'check', {});
  assert.deepEqual([online().map((c) => c.said.title), site.clips.has(old), notedDown()], [[FACTS.title], false, []]);
});

test('the person has said that they want to end the program without it: it goes, also when it is on the site by now', async () => {
  await signIn();
  const id = await made();
  await sent(id);
  share.giveUpShares();
  await nothingLeft();
  assert.equal((await call('GET', `status?id=${id}`)).status, 404);
});

test('signing out does not wait for the site, which hears of it later', async () => {
  await signIn();
  wrong('DELETE /api/program/token', 'late');
  const from = performance.now();
  assert.equal((await call('POST', 'signout', {})).status, 204);
  assert.ok(performance.now() - from < 150, `${performance.now() - from} ms`);
  assert.deepEqual([await name(), existsSync(TOKEN_FILE)], [null, false]);
  await until(() => !site.tokens.size && share.activeShareCount() === 0);
});

// ------------------------------------------------------------------ only the site itself

test('an answer that leads to another address is not followed, and nothing goes there', async () => {
  const other = await fakeSite({});
  try {
    const bad = await fakeSite({
      '/api/program/me': { status: 302, headers: { Location: `${other.url}/api/program/me` } },
      '/api/clips': { status: 307, headers: { Location: `${other.url}/api/clips` } },
    });
    process.env.KZDS_SITE = bad.url;
    for (const [method, route] of [['GET', '/api/program/me'], ['POST', '/api/clips']] as const) {
      await assert.rejects(askSite(method, route, { token: 'made-up', json: method === 'POST' ? {} : undefined }), (err: unknown) => err instanceof SiteError && err.trouble === 'refused' && /sends the program to another address/.test(err.message));
    }
    assert.deepEqual(bad.asked, ['/api/program/me', '/api/clips']);
    assert.deepEqual(other.asked, []);
    await bad.close();
  } finally { await other.close(); }
});

test('the page of a clip is one of the site, whatever its answer says', async () => {
  await signIn();
  wrong('POST /api/clips/<clip>/done', { status: 200, url: 'https://evil.test/c/x' });
  const end = await sent(await made());
  assert.deepEqual([end.state, end.url], ['done', `${site.url}/c/${[...site.clips.keys()][0]}`]);
  wrong('POST /api/clips', { status: 409, error: 'before', url: 'javascript:alert(1)' });
  assert.deepEqual((await sent(await made())).state, 'failed');
});

// ------------------------------------------------------------------ what earlier runs left, and a page that is gone

test('what an earlier run has left goes at the next start, and only that', async () => {
  const dead = path.join(SHARES, '999999999-0011223344556677'), alive = path.join(SHARES, `${process.ppid}-0011223344556677`), mine = await made();
  for (const d of [dead, alive]) { mkdirSync(d, { recursive: true }); writeFileSync(path.join(d, 'video-1.mp4'), 'x'); }
  // the cleaning of the exports leaves this folder alone, also when it comes late
  const exports = await import('../server/export.ts?next' as string) as typeof import('../server/export.ts');
  await exports.cleanStaleExports();
  assert.equal(folders().length, 3);
  const next = await import('../server/share.ts?next' as string) as typeof share;
  await next.cleanStaleShares();
  assert.deepEqual([existsSync(dead), existsSync(alive), folders().length], [false, true, 2]);
  await signIn();
  assert.equal((await sent(mine)).state, 'done');
  await tidy(alive);
});

test('a video that a virus scanner has taken away: that is said, and it has to be made again', async () => {
  await signIn();
  const id = await made();
  await tidy(path.join(SHARES, folders()[0]));
  const end = await sent(id);
  assert.deepEqual([end.state, end.lost], ['failed', true]);
  assert.match(end.error!, /^The video is not there any more\./);
  assert.deepEqual(site.asked.filter((x) => x === 'POST /api/clips'), []);
  assert.equal((await sent(await made(id))).state, 'done');
});

// ------------------------------------------------------------------ the log

test('nothing of all this is in the log: no secret, no title, no name, no address of a clip', () => {
  const text = said.join('\n');
  assert.ok(secrets.size > 100 && said.length > 100, `${secrets.size} secrets, ${said.length} lines`);
  for (const s of secrets) assert.ok(!text.includes(s), `a secret: ${s}`);
  for (const s of ['Nightjar', 'kestrel', 'Another title', 'jean', 'Vesper', '/c/', 'Bearer', 'This title is not allowed', 'de_inferno']) assert.ok(!text.includes(s), `${s} in: ${said.find((l) => l.includes(s))}`);
  assert.match(text, /\[share\] [0-9a-f]{16} is on the site/);
  assert.match(text, /\[share\] [0-9a-f]{16} did not get to the site \(HTTP 422\)/);
  // and nothing was written anywhere else
  assert.deepEqual([readdirSync(DATA).sort(), notedDown()], [['clip-site-delete.json', 'tmp'], []]);
});
