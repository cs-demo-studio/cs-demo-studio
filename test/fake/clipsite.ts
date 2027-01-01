// A clip site on this PC that keeps to what the program and the site have agreed on: signing in with PKCE, a clip that is
// announced with the size and SHA-256 of each file, its files, "done" and "delete". Nothing here reaches the network. A
// test says what goes wrong (`trouble`).
//
// Run as a program it is a site to try the program with. Whoever comes to sign in is jean, without a question:
//   node test/fake/clipsite.ts [--port 9600] [--speed <bytes a second>] [--keep <folder for what is uploaded>]
//   and start the program with KZDS_SITE=http://127.0.0.1:9600
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';

/** `break`: the connection breaks in the middle of what is sent. `lost`: the site does what it was asked for, and the
 *  connection breaks before its answer. `late`: the same, but the answer comes a moment later. `silent`: nothing comes at
 *  all. `page`: somebody on the way answers in its place, with a page of their own and "200". */
export type Trouble = { status: number; error?: string; url?: string } | 'break' | 'lost' | 'late' | 'silent' | 'page';

export interface Clip {
  id: string;
  owner: string;
  /** What the program said about it. */
  said: Record<string, unknown> & { files: Record<string, { bytes: number; sha256: string }> };
  files: Map<string, Buffer>;
  online: boolean;
}

export interface ClipSite {
  /** "http://127.0.0.1:50000" */
  url: string;
  /** What was asked of it, in order. The number of a clip is "<clip>". */
  asked: string[];
  clips: Map<string, Clip>;
  /** Tokens that are good, and whose they are. */
  tokens: Map<string, string>;
  /** Everything that must not turn up anywhere else: codes, verifiers, states, tokens. */
  secrets: Set<string>;
  /** Whom it signs in. */
  person: string;
  uploadsLeft: number;
  /** The sentence for somebody who has none left. */
  why?: string;
  /** How large the next clip will be, as the program said each time it asked (null: it did not say). */
  about: (string | null)[];
  /** Gets every request with how often it came so far, from 1. */
  trouble: (what: string, times: number) => Trouble | undefined | void;
  /** Bytes of a file that it takes in a second. */
  speed: number;
  /** Plays the person's browser: opens the page to sign in, answers its question, and goes where it leads. */
  browse(url: string, say?: 'allow' | 'cancel'): Promise<{ status: number; text: string }>;
  close(): Promise<void>;
}

const digest = (b: Buffer | string): Buffer => createHash('sha256').update(b).digest();
const LIMIT: Record<string, number> = { video: 260_000_000, small: 47_999_999, preview: 3_000_000, picture: 600_000, thumb: 150_000 };

/** Why the site does not take this clip, null when it does. */
function wrongWith(c: Clip['said']): [number, string] | null {
  const text = (v: unknown, least: number, most: number): boolean => typeof v === 'string' && v.length >= least && v.length <= most && !/[\u0000-\u001f]/.test(v);
  const num = (v: unknown, least: number, most: number): v is number => typeof v === 'number' && v >= least && v <= most;
  if (!text(c.title, 1, 80) || typeof c.listed !== 'boolean') return [422, 'A clip needs a title of 1 to 80 characters.'];
  if (!text(c.map, 0, 64) || !text(c.player, 0, 64)) return [422, 'The map or the player is not right.'];
  if (!Array.isArray(c.badges) || c.badges.length > 4 || !c.badges.every((b) => text(b, 1, 20))) return [422, 'The badges are not right.'];
  if (!num(c.seconds, 0.01, 180.5)) return [413, 'A clip can be up to 3 minutes long.'];
  const kill = (k: Record<string, unknown>): boolean => num(k.at, 0, c.seconds as number) && text(k.weapon, 1, 64) && typeof k.headshot === 'boolean' && text(k.victim, 0, 64) && text(k.killer, 0, 64);
  if (!Array.isArray(c.kills) || c.kills.length > 40 || !c.kills.every(kill)) return [422, 'The kills are not right.'];
  if (!['1920x1080', '1440x1080', '1080x1920'].includes(`${c.width}x${c.height}`) || !num(c.fps, 1, 60)) return [422, 'The size of the picture is not right.'];
  // (a smaller video and a preview may be missing, but a large one is not taken without the smaller one)
  const names = Object.keys(c.files ?? {}), wanted = ['video', ...(c.files?.small || c.files?.video?.bytes > 48_000_000 ? ['small'] : []), ...(c.files?.preview ? ['preview'] : []), 'picture', 'thumb'];
  if (names.join() !== wanted.join()) return [422, `The files are ${names.join(', ')} and not ${wanted.join(', ')}.`];
  for (const n of names) {
    const f = c.files[n];
    if (!Number.isInteger(f.bytes) || f.bytes < 1 || !/^[0-9a-f]{64}$/.test(f.sha256)) return [422, `The ${n} is not announced right.`];
    if (f.bytes > LIMIT[n]) return [413, `The ${n} is too large.`];
  }
  return null;
}

/** What is wrong with a file, null for nothing. */
function wrongFile(name: string, b: Buffer): string | null {
  if (name === 'picture' || name === 'thumb') return b[0] === 0xff && b[1] === 0xd8 ? null : `The ${name} is not a JPEG.`;
  const at = (box: string): number => b.indexOf(box, 0, 'latin1');
  if (at('ftyp') !== 4) return `The ${name} is not an MP4.`;
  return at('moov') > 0 && at('moov') < at('mdat') ? null : `The ${name} has its index behind the pictures.`;
}

export async function clipSite(o: { port?: number; keep?: string } = {}): Promise<ClipSite> {
  const codes = new Map<string, { challenge: string; name: string; until: number }>(), times = new Map<string, number>();
  const site = {
    asked: [], about: [], clips: new Map(), tokens: new Map(), secrets: new Set(), person: 'jean', uploadsLeft: 20, trouble: () => {}, speed: Infinity,
  } as unknown as ClipSite;

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url!, 'http://127.0.0.1'), at = /^\/api\/clips\/([\w-]+)(?:\/(\w+))?$/.exec(url.pathname);
    const what = `${req.method} ${at ? `/api/clips/<clip>${at[2] ? `/${at[2]}` : ''}` : url.pathname}`;
    site.asked.push(what);
    times.set(what, (times.get(what) ?? 0) + 1);
    const trouble = site.trouble(what, times.get(what)!);
    if (trouble === 'silent') return;
    const say = (status: number, body?: unknown): void => {
      if (trouble === 'lost') { req.socket.destroy(); return; }
      const answer = (): void => {
        res.writeHead(status, body === undefined ? {} : { 'Content-Type': 'application/json' });
        res.end(body === undefined ? undefined : JSON.stringify(body));
      };
      if (trouble === 'late') setTimeout(answer, 250); else answer();
    };
    const no = (status: number, error: string): void => say(status, { error });
    const chunks: Buffer[] = [];
    const length = Number(req.headers['content-length'] ?? 0);
    let got = 0;
    try {
      for await (const c of req as AsyncIterable<Buffer>) {
        got += c.length;
        chunks.push(c);
        if (trouble === 'break' && got >= length / 2) { req.socket.destroy(); return; }
        if (Number.isFinite(site.speed)) await new Promise((r) => { setTimeout(r, (1000 * c.length) / site.speed); });
      }
    } catch { return; } // the program has left in the middle
    if (trouble === 'break') { req.socket.destroy(); return; }
    if (trouble === 'page') { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('<!DOCTYPE html><title>Welcome to this network</title>'); return; }
    if (trouble && typeof trouble === 'object') { say(trouble.status, { ...(trouble.error ? { error: trouble.error } : {}), ...(trouble.url ? { url: trouble.url } : {}) }); return; }
    const body = Buffer.concat(chunks);
    const json = <T>(): T | null => { try { return req.headers['content-type'] === 'application/json' ? JSON.parse(body.toString('utf8')) as T : null; } catch { return null; } };

    // ---------------------------------------------------------------- signing in
    if (what === 'GET /connect') {
      const q = (n: string): string => url.searchParams.get(n) ?? '', state = q('state'), port = Number(q('port'));
      if (!/^[\w-]{43}$/.test(q('challenge')) || state.length < 22 || !(port > 0 && port < 65_536)) { no(400, 'This link is not whole.'); return; }
      const code = `code-${randomBytes(12).toString('hex')}`;
      site.secrets.add(state).add(code);
      codes.set(code, { challenge: q('challenge'), name: site.person, until: Date.now() + 60_000 });
      const back = new URL(`http://127.0.0.1:${port}/back?state=${encodeURIComponent(state)}`);
      if (q('say') === 'cancel') back.searchParams.set('error', 'cancelled'); else back.searchParams.set('code', code);
      res.writeHead(302, { Location: back.href });
      res.end();
      return;
    }
    if (what === 'POST /api/program/token') {
      const { code = '', verifier = '' } = json<{ code?: string; verifier?: string }>() ?? {}, c = codes.get(code);
      site.secrets.add(verifier);
      codes.delete(code);
      if (!c || c.until < Date.now() || !/^[\w.~-]{43,128}$/.test(verifier) || digest(verifier).toString('base64url') !== c.challenge) { no(400, 'This sign-in is not valid any more. Try again.'); return; }
      const token = `token-${randomBytes(24).toString('hex')}`;
      site.tokens.set(token, c.name);
      site.secrets.add(token);
      say(200, { token, name: c.name });
      return;
    }
    const watch = /^\/([cv])\/([\w-]+)$/.exec(url.pathname), shown = watch && site.clips.get(watch[2]);
    if (shown?.online) {
      res.writeHead(200, { 'Content-Type': watch![1] === 'v' ? 'video/mp4' : 'text/html; charset=utf-8' });
      res.end(watch![1] === 'v' ? shown.files.get('video') : `<!DOCTYPE html><meta charset="utf-8"><title>clip</title><h1>${String(shown.said.title).replace(/[&<]/g, (x) => `&#${x.charCodeAt(0)};`)}</h1><video src="/v/${shown.id}" controls width="960"></video>`);
      return;
    }

    // ---------------------------------------------------------------- everything else needs the token
    const token = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1] ?? '', who = site.tokens.get(token);
    if (!who) { no(401, 'You are signed out.'); return; }
    if (what === 'GET /api/program/me') { site.about.push(url.searchParams.get('bytes')); say(200, { name: who, uploadsLeft: site.uploadsLeft, ...(site.uploadsLeft || !site.why ? {} : { why: site.why }) }); return; }
    if (what === 'DELETE /api/program/token') { site.tokens.delete(token); say(204); return; }
    if (what === 'POST /api/clips') {
      const said = json<Clip['said']>();
      if (!said) { no(400, 'That is no clip.'); return; }
      const wrong = wrongWith(said);
      if (wrong) { no(...wrong); return; }
      const same = [...site.clips.values()].find((c) => c.online && c.owner === who && c.said.files.video.sha256 === said.files.video.sha256);
      if (same) { say(409, { error: 'You have shared this clip before.', url: `${site.url}/c/${same.id}` }); return; }
      const id = randomBytes(7).toString('base64url').slice(0, 9);
      site.clips.set(id, { id, owner: who, said, files: new Map(), online: false });
      say(201, { id, url: `${site.url}/c/${id}` });
      return;
    }
    const clip = at && site.clips.get(at[1]);
    // (one that is not there any more is deleted; that of somebody else is not)
    if (!clip && at && req.method === 'DELETE' && !at[2]) { say(204); return; }
    if (!clip || clip.owner !== who) { no(404, 'There is no such clip.'); return; }
    if (req.method === 'DELETE' && !at![2]) { site.clips.delete(clip.id); say(204); return; }
    const page = `${site.url}/c/${clip.id}`, announced = clip.said.files[at![2]];
    if (what === 'POST /api/clips/<clip>/done') {
      for (const n of Object.keys(clip.said.files)) {
        const b = clip.files.get(n), wrong = b ? wrongFile(n, b) : `The ${n} is missing.`;
        if (wrong) { no(422, wrong); return; }
      }
      clip.online = true;
      say(200, { url: page });
      return;
    }
    if (req.method !== 'PUT' || !announced) { no(404, 'There is nothing here.'); return; }
    if (req.headers['content-length'] !== String(announced.bytes) || body.length !== announced.bytes || digest(body).toString('hex') !== announced.sha256) { no(422, `The ${at![2]} is not the one that was announced.`); return; }
    clip.files.set(at![2], body);
    if (o.keep) {
      mkdirSync(o.keep, { recursive: true });
      writeFileSync(path.join(o.keep, `${clip.id}-${at![2]}.${/picture|thumb/.test(at![2]) ? 'jpg' : 'mp4'}`), body);
      writeFileSync(path.join(o.keep, `${clip.id}.json`), JSON.stringify(clip.said, null, 2));
    }
    say(204);
  });
  await new Promise<void>((r) => { server.listen(o.port ?? 0, '127.0.0.1', r); });
  site.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const get = (page: string): Promise<{ status: number; text: string; to: string }> => new Promise((resolve, reject) => {
    http.get(page, { agent: false }, async (res) => {
      const parts: Buffer[] = [];
      for await (const c of res) parts.push(c as Buffer);
      resolve({ status: res.statusCode!, text: Buffer.concat(parts).toString('utf8'), to: res.headers.location ?? '' });
    }).on('error', reject);
  });
  site.browse = async (page, say = 'allow') => {
    const r = await get(say === 'cancel' ? `${page}&say=cancel` : page);
    return r.status === 302 ? get(r.to) : r;
  };
  site.close = () => new Promise((r) => { server.close(() => r()); server.closeAllConnections(); });
  return site;
}

if (process.argv[1] && import.meta.filename === realpathSync(process.argv[1])) {
  const arg = (name: string): string | undefined => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined; };
  const site = await clipSite({ port: Number(arg('--port') ?? 9600), keep: arg('--keep') });
  if (arg('--speed')) site.speed = Number(arg('--speed'));
  site.trouble = (what) => { console.log(what); };
  console.log(`KZDS_SITE=${site.url}`);
}
