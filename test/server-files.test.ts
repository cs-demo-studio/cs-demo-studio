// A server's own files: which files of a demo's list count, the address checks, and the fetch into
// the program's own folder (against a web server started here).  node test/server-files.test.ts
import assert from 'node:assert/strict';
import { after, before, test, type TestContext } from 'node:test';
import dns from 'node:dns';
import http from 'node:http';
import fs, { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {
  cleanAddress, fetchUrl, kindOf, looksLike, neededFiles, standIn, stockModelPath, teamModelPath,
} from '../src/core/serverfiles.ts';
import { HttpGameFS } from '../src/core/gamefs.ts';
import { mergeReport, NO_ANSWER, reportNote, settleReport, whyText, type ServerFilesReport } from '../src/app/serverfiles.ts';
import { playerModelStandIns } from '../src/render/players.ts';
import { tidy } from './tidy.ts';

// the server keeps its files under KZDS_DATA_DIR: point it at a folder of this run before it loads
const dataDir = mkdtempSync(path.join(os.tmpdir(), 'kzds-content-test-'));
process.env.KZDS_DATA_DIR = dataDir;
process.env.KZDS_KZ_OFFLINE = '0';
const content = await import('../server/content.ts');

const bytes = (text: string, size = 64) => { const b = Buffer.alloc(size); b.write(text, 'latin1'); return b; };
const MODEL = bytes('IDST\x0a\x00\x00\x00');
const SPRITE = bytes('IDSP\x02\x00\x00\x00');
const WAVE = Buffer.concat([Buffer.from('RIFF\x24\x00\x00\x00WAVEfmt ', 'latin1'), Buffer.alloc(40)]);
const MAP = Buffer.concat([Buffer.from([30, 0, 0, 0]), Buffer.alloc(60)]);
const PAGE = Buffer.from('<html><body>404 Not Found, but sent with status 200</body></html>');

// ------------------------------------------------------------------ the rules (no server)

test('only maps, models, sounds, sprites, texture files and sky pictures are files to fetch', () => {
  assert.equal(kindOf('maps/de_lite.bsp'), 'map');
  assert.equal(kindOf('de_lite.wad'), 'wad');
  assert.equal(kindOf('models/player/kz/kz.mdl'), 'model');
  assert.equal(kindOf('sprites/kz/hit.spr'), 'sprite');
  assert.equal(kindOf('sound/kz/headshot.wav'), 'sound');
  assert.equal(kindOf('gfx/env/nightup.tga'), 'sky');
  for (const p of ['addons/amxmodx/plugins/x.amxx', 'cl_dlls/client.dll', 'config.cfg', 'maps/de_lite.res', 'hl.exe',
    'models/x.dll', 'sound/x.mp3', 'sprites/hud.txt', 'gfx/shell/kb_act.lst', 'maps/de_lite.bsp.exe', 'x/de_lite.wad']) {
    assert.equal(kindOf(p), null, p);
  }
});

test('the list in a demo: sounds get their folder, decals, events and map parts are left out', () => {
  const files = neededFiles({
    models: [], sounds: [], events: [], decals: [],
    files: [
      { type: 2, name: 'maps/de_Lite.bsp', size: 1234 },
      { type: 2, name: '*12', size: 0 },
      { type: 2, name: 'models/Player/KZ/kz.mdl', size: 0xffffff },
      { type: 2, name: 'sprites/kz/hit.spr', size: 50 },
      { type: 0, name: 'kz/HeadShot.wav', size: 900 },
      { type: 0, name: '!MRAD_GO', size: 0 },
      { type: 0, name: '*ambience/wind.wav', size: 10 },
      { type: 3, name: '{shot1', size: 0 },
      { type: 5, name: 'events/ak47.sc', size: 0 },
      { type: 4, name: 'de_lite.wad', size: 2000 },
      { type: 4, name: 'maps/de_lite.res', size: 20 },
      { type: 4, name: 'gfx/env/nightup.tga', size: 30 },
      { type: 2, name: 'models/player/kz/kz.mdl', size: 77 },
    ],
  });
  assert.deepEqual(files.map((f) => f.path), [
    'maps/de_lite.bsp', 'models/player/kz/kz.mdl', 'sprites/kz/hit.spr', 'sound/kz/headshot.wav',
    'sound/ambience/wind.wav', 'de_lite.wad', 'gfx/env/nightup.tga',
  ]);
  // the server's own spelling is kept for the request, and an unknown size is 0
  assert.equal(files[0].name, 'maps/de_Lite.bsp');
  assert.equal(files[1].name, 'models/Player/KZ/kz.mdl');
  assert.equal(files[1].size, 0);
  assert.equal(files[3].name, 'sound/kz/HeadShot.wav');
});

test('data without the full list falls back to the model and sound tables', () => {
  const files = neededFiles({ models: ['', 'maps/de_dust2.bsp', '*1', 'models/w_ak47.mdl'], sounds: ['', 'weapons/ak47-1.wav'], events: [], decals: [] });
  assert.deepEqual(files.map((f) => f.path), ['maps/de_dust2.bsp', 'models/w_ak47.mdl', 'sound/weapons/ak47-1.wav']);
});

test('the address is http or https, and a file is asked for under the name the server wrote', () => {
  assert.equal(cleanAddress(' http://nyc.example.net:6942/cstrike/ '), 'http://nyc.example.net:6942/cstrike');
  assert.equal(cleanAddress('ftp://example.net/cstrike'), '');
  assert.equal(cleanAddress('example.net/cstrike'), '');
  assert.equal(cleanAddress(''), '');
  assert.equal(fetchUrl('http://example.net/cs/', 'sound/kz/Head Shot#1.wav'), 'http://example.net/cs/sound/kz/Head%20Shot%231.wav');
  assert.equal(fetchUrl('file:///c:/x', 'maps/a.bsp'), '');
});

test('a fetched file must start the way its kind does', () => {
  assert.ok(looksLike('model', MODEL));
  assert.ok(looksLike('model', bytes('IDSQ')));
  assert.ok(looksLike('sprite', SPRITE));
  assert.ok(looksLike('sound', WAVE));
  assert.ok(looksLike('map', MAP));
  assert.ok(looksLike('wad', bytes('WAD3')));
  assert.ok(looksLike('sky', bytes('BM'), 'gfx/env/x.bmp'));
  assert.ok(looksLike('sky', Buffer.from([0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 1, 24, 0, 0, 0]), 'gfx/env/x.tga'));
  for (const kind of ['map', 'wad', 'model', 'sprite', 'sound', 'sky'] as const) assert.equal(looksLike(kind, PAGE, 'gfx/env/x.tga'), false, kind);
  assert.equal(looksLike('model', bytes('MZ\x90')), false);
});

test('a missing weapon model is drawn as the stock model of that weapon', () => {
  assert.equal(stockModelPath('models/kz/p_knife_gold.mdl'), 'models/p_knife.mdl');
  assert.equal(stockModelPath('models/v_ak47_red.mdl'), 'models/v_ak47.mdl');
  assert.equal(stockModelPath('models/custom/w_mp5navy.mdl'), 'models/w_mp5.mdl');
  assert.equal(stockModelPath('models/w_ak47.mdl'), null);
  assert.equal(stockModelPath('models/backweapons.mdl'), null);
  assert.equal(stockModelPath('models/p_shield.mdl'), null);
  assert.equal(teamModelPath('CT'), 'models/player/urban/urban.mdl');
  assert.equal(teamModelPath('T'), 'models/player/terror/terror.mdl');
  assert.equal(teamModelPath('SPECTATOR'), null);
  assert.equal(standIn({ path: 'models/kz/p_knife_gold.mdl', kind: 'model' }), 'p_knife.mdl');
  assert.equal(standIn({ path: 'models/player/kz/kz.mdl', kind: 'model' }), "The team's stock player model");
  assert.equal(standIn({ path: 'models/hat.mdl', kind: 'model' }), 'Not shown');
});

test('a player whose model is not there is drawn as his entity model, then the stock model of his team', () => {
  assert.deepEqual(playerModelStandIns('models/player/kz/kz.mdl', 'models/player/gign/gign.mdl', 'CT'), ['models/player/gign/gign.mdl', 'models/player/urban/urban.mdl']);
  assert.deepEqual(playerModelStandIns('models/player/kz/kz.mdl', 'models/player/kz/kz.mdl', 'T'), ['models/player/terror/terror.mdl']);
  assert.deepEqual(playerModelStandIns('models/player/urban/urban.mdl', null, 'CT'), []);
  assert.deepEqual(playerModelStandIns('models/player/kz/kz.mdl', 'models/w_ak47.mdl', 'SPEC'), []);
});

test('the list of missing files: texture files count only when the map lacks textures', () => {
  const report: ServerFilesReport = {
    address: 'http://example.net/cs',
    missing: [
      { path: 'arctic.wad', kind: 'wad', why: '', standIn: '' },
      { path: 'gfx/env/nightup.tga', kind: 'sky', why: '', standIn: '' },
      { path: 'models/kz/p_knife_gold.mdl', kind: 'model', why: '', standIn: '' },
    ],
    fetched: [],
  };
  const paths = (r: ServerFilesReport) => r.missing.map((f) => f.path);
  assert.deepEqual(paths(settleReport(report, { loaded: true, missingTextures: 0 })), ['gfx/env/nightup.tga', 'models/kz/p_knife_gold.mdl']);
  assert.deepEqual(paths(settleReport(report, { loaded: true, missingTextures: 3 })), ['arctic.wad', 'gfx/env/nightup.tga', 'models/kz/p_knife_gold.mdl']);
  assert.deepEqual(paths(settleReport(report, { loaded: false, missingTextures: 0 })), ['models/kz/p_knife_gold.mdl']);
  assert.equal(reportNote(report), '3 server files missing');
  assert.equal(reportNote({ ...report, missing: report.missing.slice(0, 1) }), '1 server file missing');
  assert.equal(reportNote({ address: '', missing: [], fetched: [{ path: 'a', bytes: 1 }, { path: 'b', bytes: 1 }] }), '2 server files fetched');
  assert.equal(reportNote({ address: '', missing: [], fetched: [] }), '');
  assert.equal(reportNote(null), '');
});

test('asking once more: what came is no longer missing, the rest has its new reason', () => {
  const f = (p: string, why: string) => ({ path: p, kind: 'model' as const, why, standIn: '' });
  const before: ServerFilesReport = { address: 'http://a', missing: [f('m1', 'old'), f('m2', 'old')], fetched: [{ path: 'm0', bytes: 5 }] };
  // (the second look also names files the first report had left out on purpose, such as unneeded texture files)
  const now: ServerFilesReport = { address: 'http://a', missing: [f('m2', 'new'), f('x.wad', 'new')], fetched: [{ path: 'm1', bytes: 7 }] };
  const r = mergeReport(before, now);
  assert.deepEqual(r.missing, [f('m2', 'new')]);
  assert.deepEqual(r.fetched.map((x) => x.path), ['m0', 'm1']);
  // the open demo does not show what came since, also after asking once more without a result
  assert.equal(r.late, true);
  assert.equal(mergeReport(r, { ...now, fetched: [] }).late, true);
  assert.equal(mergeReport(before, { ...now, fetched: [] }).late, false);
});

test('why a file was not fetched, as a line of the list', () => {
  assert.equal(whyText('HTTP 404'), 'Not at the address (HTTP 404)');
  assert.equal(whyText('HTTP 403'), 'The address refused (HTTP 403)');
  assert.equal(whyText('HTTP 500'), 'The address answered HTTP 500');
  assert.deepEqual(['no connection', 'no answer'].map(whyText), [NO_ANSWER, NO_ANSWER]);
  assert.equal(whyText('closed'), 'The address closed the connection');
  assert.equal(whyText('not a model file'), 'Not fetched: not a model file');
});

// ------------------------------------------------------------------ addresses and paths

test('addresses of this PC and of the local network are refused', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '192.168.1.10', '172.16.0.1', '172.31.255.255', '169.254.1.1', '100.64.0.1', '0.0.0.0',
    '224.0.0.1', '255.255.255.255', '::1', '::', 'fe80::1', 'fc00::1', 'fd12:3456::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:192.168.0.1',
    // (reached through IPv6)
    '64:ff9b::a00:1', '64:ff9b::192.168.0.1', '64:ff9b::1', '64:ff9b:1::808:808']) {
    assert.equal(content.isPublicAddress(ip), false, ip);
  }
  // (the last one is what a program that leads all traffic through a proxy gives every site)
  for (const ip of ['8.8.8.8', '9.9.9.9', '172.32.0.1', '2606:4700::1111', '::ffff:8.8.8.8', '64:ff9b::808:808', '64:ff9b::8.8.8.8', '198.18.0.7']) assert.equal(content.isPublicAddress(ip), true, ip);
  for (const a of ['http://127.0.0.1:8080/cstrike', 'http://localhost/cstrike', 'http://x.localhost/', 'http://192.168.0.5/fastdl', 'http://[::1]/x',
    'ftp://example.net/', 'file:///c:/windows', 'http://user:pw@example.net/', 'not an address', 'http://example.net:25/', 'https://example.net:22/x']) {
    assert.equal(typeof content.checkAddress(a), 'string', a);
  }
  assert.ok(content.checkAddress('http://nyc.example.net:6942/cstrike') instanceof URL);
  assert.ok(content.checkAddress('https://example.net:443/cstrike') instanceof URL);
  assert.ok(content.checkAddress('http://example.net:81/cstrike') instanceof URL);
});

test('a fetched file can only be saved under its own game path inside the folder', () => {
  assert.deepEqual(content.safeContentPath('Models\\Player\\KZ\\kz.mdl'), { rel: 'models/player/kz/kz.mdl', kind: 'model' });
  for (const p of ['../maps/a.bsp', 'maps/../../a.bsp', 'maps/..\\..\\a.bsp', 'c:/windows/a.mdl', 'models/con.mdl', 'models/a?.mdl',
    'models/x/../../../a.mdl', 'addons/x.dll', 'models/a.mdl.', 'sound/nul/x.wav', '']) {
    assert.equal(content.safeContentPath(p), null, p);
  }
});

// ------------------------------------------------------------------ fetching

let server: http.Server;
let base = '';
const asked: string[] = [];
const agents = new Set<string>();

before(async () => {
  server = http.createServer((req, res) => {
    asked.push(req.url ?? '');
    agents.add(`${req.headers['user-agent']} / ${req.headers['cache-control']}`);
    const send = (code: number, body: Buffer, headers: Record<string, string> = {}) => { res.writeHead(code, headers); res.end(body); };
    switch (req.url) {
      case '/cs/models/Player/KZ/kz.mdl': send(200, MODEL); break;
      case '/cs/sprites/kz/hit.spr': send(200, SPRITE); break;
      case '/cs/sound/kz/Head%20Shot.wav': send(200, WAVE); break;
      case '/cs/models/page.mdl': send(200, PAGE); break;
      case '/cs/models/empty.mdl': send(200, Buffer.alloc(0)); break;
      case '/cs/maps/moved.bsp': send(302, Buffer.alloc(0), { Location: '/other/moved.bsp' }); break;
      case '/other/moved.bsp': send(200, MAP); break;
      case '/cs/maps/loop.bsp': send(302, Buffer.alloc(0), { Location: '/cs/maps/loop.bsp' }); break;
      case '/cs/maps/huge.bsp': send(200, MAP, { 'Content-Length': String(200 * 1024 * 1024) }); break;
      default: send(404, Buffer.from('nope'));
    }
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}/cs/`;
});

after(async () => {
  server.close();
  await tidy(dataDir);
});

const has = async (rel: string) => !!(await content.contentFile(rel)) || rel === 'models/w_ak47.mdl';
const list = () => JSON.parse(readFileSync(path.join(dataDir, 'server-files.json'), 'utf8')) as Record<string, { from: string; bytes: number; at: string; used?: string }>;

test('missing files are fetched under the name the server wrote and saved under the game path', async () => {
  const job = content.startContentJob(base, [
    { path: 'models/player/kz/kz.mdl', name: 'models/Player/KZ/kz.mdl' },
    { path: 'sprites/kz/hit.spr', name: 'sprites/kz/hit.spr' },
    { path: 'sound/kz/head shot.wav', name: 'sound/kz/Head Shot.wav' },
    { path: 'maps/moved.bsp', name: 'maps/moved.bsp' },
    { path: 'models/w_ak47.mdl', name: 'models/w_ak47.mdl' },           // a game folder has it: no request
    { path: 'models/page.mdl', name: 'models/page.mdl' },                 // a web page under a model's name
    { path: 'models/empty.mdl', name: 'models/empty.mdl' },
    { path: 'models/gone.mdl', name: 'models/gone.mdl' },
    { path: 'maps/loop.bsp', name: 'maps/loop.bsp' },
    { path: 'maps/huge.bsp', name: 'maps/huge.bsp' },
    { path: 'addons/x.dll', name: 'addons/x.dll' },                       // never a kind to fetch
    { path: 'models/a.mdl', name: 'models/b.mdl' },                       // name and path disagree
    { path: '../maps/up.bsp', name: '../maps/up.bsp' },
  ], has, { allowLocal: true });
  assert.equal(typeof job, 'object');
  if (typeof job === 'string') return;
  assert.equal(job.total, 10);
  await content.contentJobFinished(job.id);
  assert.equal(job.state, 'done');
  assert.deepEqual(job.fetched.map((f) => f.path).sort(), ['maps/moved.bsp', 'models/player/kz/kz.mdl', 'sound/kz/head shot.wav', 'sprites/kz/hit.spr']);
  const why = Object.fromEntries(job.failed.map((f) => [f.path, f.reason]));
  assert.deepEqual(why, {
    'models/page.mdl': 'not a model file',
    'models/empty.mdl': 'empty file',
    'models/gone.mdl': 'HTTP 404',
    'maps/loop.bsp': 'too many redirects',
    'maps/huge.bsp': 'larger than 64 MB',
  });
  assert.deepEqual(readFileSync(path.join(content.CONTENT_DIR, 'models', 'player', 'kz', 'kz.mdl')), MODEL);
  assert.deepEqual(readFileSync(path.join(content.CONTENT_DIR, 'maps', 'moved.bsp')), MAP);
  assert.equal(await content.contentFile('MODELS/Player/kz/KZ.mdl') !== null, true);
  // nothing is left of the refused files, and nothing was asked for that should not be
  for (const p of ['models/page.mdl', 'models/page.mdl.part', 'models/empty.mdl', 'maps/huge.bsp', 'maps/huge.bsp.part']) {
    assert.equal(existsSync(path.join(content.CONTENT_DIR, p)), false, p);
  }
  assert.equal(asked.includes('/cs/models/w_ak47.mdl'), false);
  assert.equal(asked.some((u) => /x\.dll|b\.mdl|up\.bsp/.test(u)), false);
  assert.ok(asked.includes('/cs/models/Player/KZ/kz.mdl'));
  // every request is made the way the game makes it
  assert.deepEqual([...agents], ['Half-Life / no-cache']);
  const idx = JSON.parse(readFileSync(path.join(dataDir, 'server-files.json'), 'utf8'));
  assert.equal(idx['models/player/kz/kz.mdl'].from, base.replace(/\/$/, ''));
  assert.deepEqual(await content.contentUsage(), { files: 4, bytes: MODEL.length + SPRITE.length + WAVE.length + MAP.length });
});

test('a second run asks for nothing it already has', async () => {
  asked.length = 0;
  const job = content.startContentJob(base, [{ path: 'models/player/kz/kz.mdl', name: 'models/Player/KZ/kz.mdl' }], has, { allowLocal: true });
  if (typeof job === 'string') throw new Error(job);
  await content.contentJobFinished(job.id);
  assert.deepEqual(asked, []);
  assert.deepEqual(job.fetched, []);
  assert.deepEqual(job.failed, []);
});

test('an address of this PC is refused outright, and so is a demo without one', async () => {
  assert.equal(typeof content.startContentJob(base, [{ path: 'models/x.mdl', name: 'models/x.mdl' }], has), 'string');
  assert.equal(typeof content.startContentJob('', [], has), 'string');
});

test('which files are missing is asked of the same search as the files themselves', async () => {
  assert.deepEqual(await content.missingFiles(['Models/Player/KZ/kz.mdl', 'models/w_ak47.mdl', 'sound/kz/none.wav'], has), ['sound/kz/none.wav']);
});

test('the fetched files can be deleted', async () => {
  assert.equal(await content.clearContent(), true);
  assert.deepEqual(await content.contentUsage(), { files: 0, bytes: 0 });
  assert.equal(await content.contentFile('models/player/kz/kz.mdl'), null);
});

// ------------------------------------------------------------------ servers that are gone, slow or odd

type Job = Exclude<ReturnType<typeof content.startContentJob>, string>;
const FIRST = 300, IDLE = 900;

/** Fetches these files (game paths) and says how long it took. */
async function fetchFiles(address: string, files: string[], opts: Record<string, unknown> = {}) {
  const t0 = performance.now();
  const job = content.startContentJob(address, files.map((f) => ({ path: f, name: f })), has, { allowLocal: true, firstAnswerMs: FIRST, idleMs: IDLE, ...opts });
  if (typeof job === 'string') throw new Error(job);
  await content.contentJobFinished(job.id);
  return { job, ms: performance.now() - t0, reasons: [...new Set(job.failed.map((f) => f.reason))].sort() };
}
const models = (n: number, from: number) => Array.from({ length: n }, (_, i) => `models/m${from + i}.mdl`);
const fetchModels = (address: string, n: number, opts: Record<string, unknown> = {}, from = 0) => fetchFiles(address, models(n, from), opts);

const wait = (ms: number) => new Promise<void>((r) => { setTimeout(r, ms); });
/** A map in which every place says where it is, so that a hole shows. */
function bigMap(size: number): Buffer {
  const b = Buffer.alloc(size);
  for (let i = 0; i + 4 <= size; i += 4) b.writeUInt32LE(i + 1, i);
  b.writeInt32LE(30, 0);
  return b;
}
const onDisk = (rel: string) => readFileSync(path.join(content.CONTENT_DIR, rel));
const fileFor = (url = '') => (url.endsWith('.bsp') ? MAP : MODEL);
/** Sends `all` evenly over `ms`. */
function sendSlowly(res: http.ServerResponse, all: Buffer, ms: number, headers: http.OutgoingHttpHeaders = { 'Content-Length': all.length }): void {
  res.writeHead(200, headers);
  const steps = Math.ceil(ms / 25);
  let i = 0;
  const t = setInterval(() => {
    if (res.destroyed) { clearInterval(t); return; }
    res.write(all.subarray(Math.floor((all.length * i) / steps), Math.floor((all.length * (i + 1)) / steps)));
    if (++i === steps) { clearInterval(t); res.end(); }
  }, 25);
}

interface Server { url: string; port: number; asked: string[]; open: () => number }
/** A web server for one test. */
async function serve(t: TestContext, answer: http.RequestListener, host = '127.0.0.1'): Promise<Server> {
  const asked: string[] = [], sockets = new Set<net.Socket>();
  const s = http.createServer((req, res) => { asked.push(req.url ?? ''); res.on('error', () => {}); answer(req, res); });
  s.on('connection', (c) => { sockets.add(c); c.on('close', () => sockets.delete(c)); });
  s.on('clientError', (_e, c) => c.destroy());
  await new Promise<void>((r) => s.listen(0, host, () => r()));
  t.after(() => { s.closeAllConnections(); s.close(); });
  const { port } = s.address() as net.AddressInfo;
  return { url: `http://127.0.0.1:${port}/cs/`, port, asked, open: () => sockets.size };
}
const silent: http.RequestListener = () => { /* says nothing */ };
const works: http.RequestListener = (q, r) => { r.writeHead(200); r.end(fileFor(q.url)); };

test('an address that never answers is given up after its first two files, and costs next to nothing the next time', async (t) => {
  const s = await serve(t, silent);
  const first = await fetchModels(s.url, 40, { firstAnswerMs: 1_000 });
  assert.equal(first.job.done, 40);
  assert.deepEqual([first.job.failed.length, first.reasons], [40, ['no answer']]);
  // (waiting a second for each of them, two at a time, takes twenty)
  assert.ok(first.ms > 900 && first.ms < 10_000, `took ${first.ms} ms`);
  assert.equal(s.asked.length, 2);
  // real limits: five seconds the first time, one and a half the next
  const t0 = performance.now();
  const second = await fetchModels(s.url, 40, { firstAnswerMs: undefined });
  assert.equal(second.job.failed.length, 40);
  assert.ok(performance.now() - t0 < 4_500, `took ${performance.now() - t0} ms`);
  assert.equal(s.asked.length, 3, 'one file is asked for, in case it is back');
  // when the person asks for it, it is waited for as long as for any other
  const third = await fetchModels(s.url, 5, { again: true });
  assert.ok(third.ms >= IDLE && third.ms < IDLE + 1_500, `took ${third.ms} ms`);
});

test('an address that was silent and is back is found again when a demo is opened anew', async (t) => {
  let up = false, slow = 0;
  const s = await serve(t, (q, r) => { if (up) setTimeout(() => works(q, r), slow); });
  assert.equal((await fetchModels(s.url, 20, {}, 1000)).job.fetched.length, 0);
  up = true;
  const again = await fetchModels(s.url, 20, {}, 1000);
  assert.deepEqual([again.job.fetched.length, again.job.failed.length], [20, 0]);
  // and its silence is forgotten: it is waited for like any other
  slow = 1_800;
  assert.equal((await fetchModels(s.url, 2, { firstAnswerMs: 3_000 }, 1020)).job.fetched.length, 2);
});

test('an address whose first answer takes too long is waited for with "Try again"', async (t) => {
  const s = await serve(t, (q, r) => { setTimeout(() => works(q, r), FIRST * 2); });
  assert.equal((await fetchModels(s.url, 3, {}, 1100)).job.fetched.length, 0);
  assert.equal((await fetchModels(s.url, 3, { again: true }, 1100)).job.fetched.length, 3);
});

test('an address where nobody listens, or whose name does not exist, costs no time', async (t) => {
  const s = http.createServer(silent);
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', () => r()));
  const { port } = s.address() as net.AddressInfo;
  await new Promise((r) => s.close(r));
  const refused = await fetchModels(`http://127.0.0.1:${port}/cs/`, 30, { firstAnswerMs: 5_000 });
  assert.deepEqual(refused.reasons, ['no connection']);
  assert.ok(refused.ms < 4_500, `took ${refused.ms} ms`);
  const name = await fetchModels('http://no-such-host.invalid/cs/', 30, { firstAnswerMs: 2_000 });
  assert.equal(name.job.failed.length, 30);
  assert.ok(name.ms < 15_000, `took ${name.ms} ms`);
});

/** The name files.example.net leads to this PC once `online` is set. */
function madeUpName(t: TestContext): { online: boolean; asked: number } {
  const real = dns.lookup, net_ = { online: false, asked: 0 };
  dns.lookup = ((h: string, o: object, cb: (e: Error | null, a?: unknown) => void) => {
    if (h !== 'files.example.net') { (real as (...a: unknown[]) => void)(h, o, cb); return; }
    net_.asked++;
    setImmediate(() => (net_.online ? cb(null, [{ address: '127.0.0.1', family: 4 }]) : cb(Object.assign(new Error(`getaddrinfo ENOTFOUND ${h}`), { code: 'ENOTFOUND', syscall: 'getaddrinfo' }))));
  }) as unknown as typeof real;
  syncBuiltinESMExports();
  t.after(() => { dns.lookup = real; syncBuiltinESMExports(); });
  return net_;
}

test('a PC without a connection for a moment: the next opening waits as long as for any other, and gets everything', async (t) => {
  // (its first answer takes longer than one that was silent before is waited for)
  const name = madeUpName(t), s = await serve(t, (q, r) => { setTimeout(() => works(q, r), s.asked.length > 2 ? 0 : 1_800); }), url = `http://files.example.net:${s.port}/cs`;
  const off = await fetchModels(url, 20, {}, 1200);
  assert.deepEqual([off.reasons, off.job.failed.length], [['no connection'], 20]);
  assert.ok(name.asked <= 2 && off.ms < 2_000, 'it is given up at once');
  name.online = true;
  const on = await fetchModels(url, 20, { firstAnswerMs: 3_000 }, 1200);
  assert.deepEqual([on.job.fetched.length, on.job.failed.length], [20, 0]);
});

test('a slow server that goes on sending is not cut off', async (t) => {
  const s = await serve(t, (_req, res) => sendSlowly(res, Buffer.concat([MODEL, Buffer.alloc(4_000)]), IDLE * 1.5));
  const r = await fetchModels(s.url, 6, {}, 100);
  assert.deepEqual([r.job.fetched.length, r.job.failed], [6, []]);
});

for (const [what, order] of [['at the start of the list', 0], ['in the middle of it', 3]] as const) {
  test(`a host that hangs up when it does not have a file, ${what}: all others come`, async (t) => {
    const s = await serve(t, (q, r) => { if (q.url!.includes('none')) q.socket.destroy(); else works(q, r); });
    const good = [`maps/hang${order}.bsp`, ...models(15, 1300 + order * 20)], none = Array.from({ length: 5 }, (_, i) => `models/none${order}${i}.mdl`);
    const r = await fetchFiles(s.url, [...good.slice(0, order), ...none, ...good.slice(order)]);
    assert.deepEqual([r.job.fetched.length, r.job.failed.map((f) => f.path).sort(), r.reasons], [16, none, ['closed']]);
    // it cost no time, so it is asked like any other the next time (some files twice: on a connection that
    // was kept from before, and two at the end once more)
    s.asked.length = 0;
    await fetchFiles(s.url, none);
    assert.deepEqual(new Set(s.asked), new Set(none.map((f) => `/cs/${f}`)));
    assert.ok(s.asked.length <= 12, `${s.asked.length} requests`);
  });
}

test('a host that says nothing at all about files it does not have: the map comes, and the next try begins with other files', async (t) => {
  const s = await serve(t, (q, r) => { if (!q.url!.includes('none')) works(q, r); });
  // the map is asked for first, wherever it is in the list
  const none = Array.from({ length: 4 }, (_, i) => `models/none-a${i}.mdl`);
  const r = await fetchFiles(s.url, [...none, ...models(3, 1460), 'maps/said.bsp']);
  assert.ok(s.asked.slice(0, 2).includes('/cs/maps/said.bsp'));
  assert.deepEqual(r.job.fetched.map((f) => f.path).sort(), ['maps/said.bsp', ...models(3, 1460)]);
  // without a map the first two decide: both are not there, so the address is given up
  const list_ = ['models/none-b0.mdl', 'models/none-b1.mdl', ...models(5, 1470)];
  assert.equal((await fetchFiles(s.url, list_)).job.fetched.length, 0);
  assert.equal((await fetchFiles(s.url, list_, { again: true })).job.fetched.length, 5);
});

/** A server that takes one connection at a time. `full`: what it does with the others. */
function oneAtATime(full: 'wait' | 'reset', send: (q: http.IncomingMessage, r: http.ServerResponse) => void): http.RequestListener {
  let busy = false;
  const waiting: [http.IncomingMessage, http.ServerResponse][] = [];
  const take: http.RequestListener = (q, r) => {
    busy = true;
    r.on('close', () => { busy = false; const n = waiting.shift(); if (n) { if (n[1].destroyed) return; take(...n); } });
    send(q, r);
  };
  return (q, r) => { if (!busy) take(q, r); else if (full === 'wait') waiting.push([q, r]); else q.socket.resetAndDestroy(); };
}

for (const full of ['wait', 'reset'] as const) {
  test(`a server that takes one connection at a time and is busy sending the map (the others ${full === 'wait' ? 'wait' : 'are turned away'}): everything comes`, async (t) => {
    const map = bigMap(300_000);
    const s = await serve(t, oneAtATime(full, (q, r) => { if (q.url!.endsWith('.bsp')) sendSlowly(r, map, IDLE * 3); else { r.writeHead(200, { Connection: 'close' }); r.end(MODEL); } }));
    const r = await fetchFiles(s.url, [`maps/one-${full}.bsp`, ...models(12, full === 'wait' ? 1400 : 1420)]);
    assert.deepEqual([r.job.fetched.length, r.job.failed], [13, []]);
    assert.deepEqual(onDisk(`maps/one-${full}.bsp`), map);
  });
}

for (const [then, most] of [['is silent', 2], ['goes on hanging up', 6]] as const) {
  test(`a server that hangs up on everything while it sends the map, and then ${then}: it is not asked for every file again`, async (t) => {
    let sent = false, after = 0;
    const s = await serve(t, (q, r) => {
      if (q.url!.endsWith('.bsp')) { r.on('finish', () => { sent = true; }); sendSlowly(r, bigMap(100_000), 400); return; }
      if (sent) after++;
      if (!sent || then !== 'is silent') q.socket.destroy();
    });
    const from = then === 'is silent' ? 1480 : 1510, r = await fetchFiles(s.url, [`maps/last${from}.bsp`, ...models(24, from)]);
    assert.deepEqual([r.job.fetched.length, r.job.failed.length], [1, 24]);
    assert.ok(after >= 1 && after <= most, `${after} requests after the map`);
  });
}

test('a server that needs its time for each file, one after the other: the second file is not given up while the first is made', async (t) => {
  // (longer times than the other tests: a busy PC can be a fifth of a second late)
  const first = 900, s = await serve(t, oneAtATime('wait', (q, r) => { setTimeout(() => { r.writeHead(200, { Connection: 'close' }); r.end(fileFor(q.url)); }, first * 0.6); }));
  const r = await fetchFiles(s.url, ['models/slow1.mdl', 'maps/slow.bsp', ...models(6, 1440)], { firstAnswerMs: first, idleMs: 4_000 });
  assert.deepEqual([r.job.fetched.length, r.job.failed], [8, []]);
});

test('a front that answers without ever handing over a file is given up as soon as a silent one', async (t) => {
  const dead = await serve(t, silent);
  const kinds: [string, http.RequestListener, number, number][] = [
    // what it does, and how long it may be waited for the first time and the next (the file that has begun gets the long wait,
    // once). Waiting for every file would take six seconds
    ['the first lines, then nothing', (_q, r) => { r.writeHead(200, { 'Content-Length': 5_000 }); r.flushHeaders(); }, FIRST, FIRST],
    ['a redirect to a host that is gone', (q, r) => { r.writeHead(302, { Location: `http://127.0.0.1:${dead.port}${q.url}` }); r.end(); }, FIRST, FIRST],
    ['the start of a file, then nothing', (_q, r) => { r.writeHead(200, { 'Content-Length': 5_000 }); r.write(MODEL); }, IDLE, FIRST],
  ];
  for (const [what, answer, first, next] of kinds) {
    const s = await serve(t, (q, r) => { setTimeout(() => answer(q, r), 5 + Math.random() * 20); });
    const a = await fetchModels(s.url, 40, {}, 1500);
    assert.deepEqual([a.job.failed.length, a.reasons], [40, ['no answer']], what);
    assert.ok(a.ms < first + 3_000, `${what}: took ${a.ms} ms`);
    const b = await fetchModels(s.url, 40, {}, 1500);
    assert.ok(b.job.failed.length === 40 && b.ms < next + 3_000, `${what}, the next time: took ${b.ms} ms`);
  }
});

test('an answer that is none, such as "101 Switching Protocols", does not keep the job waiting', async (t) => {
  const s = await serve(t, (_req, res) => { res.socket!.end('HTTP/1.1 101 Switching Protocols\r\nUpgrade: x\r\nConnection: Upgrade\r\n\r\n'); });
  const { job, ms } = await fetchModels(s.url, 3);
  assert.deepEqual([job.state, job.failed.length], ['done', 3]);
  assert.ok(ms < 5_000, `${Math.round(ms)} ms`);
});

test('"not found" between silent files does not make a dead server wait for ever', async (t) => {
  let n = 0;
  const s = await serve(t, (_q, r) => { if (n++ % 4 === 0) { r.writeHead(404); r.end(); } });
  const r = await fetchModels(s.url, 60, {}, 1600);
  assert.equal(r.job.failed.length, 60);
  assert.ok(r.ms < IDLE * 2 + 5_000, `took ${r.ms} ms`);
});

test('a server that answers every request with "not found" is asked for every file', async (t) => {
  const s = await serve(t, (_req, res) => { res.writeHead(404); res.end(); });
  const r = await fetchModels(s.url, 25);
  assert.deepEqual(r.reasons, ['HTTP 404']);
  assert.equal(s.asked.length, 25);
});

test('a server that goes away in the middle ends the job, and what came is kept', async (t) => {
  let n = 0;
  const s = await serve(t, (_req, res) => { if (++n <= 5) { res.writeHead(200); res.end(MODEL); } });
  const r = await fetchModels(s.url, 60, {}, 200);
  assert.deepEqual([r.job.fetched.length, r.job.failed.length], [5, 55]);
  assert.ok(r.ms < IDLE * 2 + 5_000, `took ${r.ms} ms`);
});

test('a file that stops in the middle: it is not kept, the others are, and nothing half is left', async (t) => {
  const s = await serve(t, (q, r) => {
    if (q.url!.includes('stall')) { r.writeHead(200, { 'Content-Length': 5_000 }); r.write(MODEL); return; }                              // no more bytes
    if (q.url!.includes('short')) { r.writeHead(200, { 'Content-Length': 5_000 }); r.write(MODEL); setTimeout(() => q.socket.destroy(), 20); return; } // hangs up
    works(q, r);
  });
  const r = await fetchFiles(s.url, ['models/stall.mdl', 'models/short.mdl', ...models(20, 1700)]);
  assert.equal(r.job.fetched.length, 20);
  assert.deepEqual(r.job.failed.map((f) => [f.path, f.reason]).sort(), [['models/short.mdl', 'the download broke off'], ['models/stall.mdl', 'no answer']]);
  assert.ok(r.ms < IDLE + 5_000, `took ${r.ms} ms`);
  assert.deepEqual(fs.readdirSync(content.CONTENT_DIR, { recursive: true }).filter((f) => String(f).endsWith('.part')), []);
});

test('a server that closes the connection after every file without saying so: every file comes', async (t) => {
  // (the program keeps a connection for the next file, and finds it closed)
  const s = await serve(t, (q, r) => { works(q, r); r.on('finish', () => setTimeout(() => q.socket.destroy(), Math.random() * 6)); });
  const r = await fetchModels(s.url, 60, {}, 1800);
  assert.deepEqual([r.job.fetched.length, r.job.failed], [60, []]);
});

test('redirects lead to three other hosts at most, and hosts already in use go on', async (t) => {
  const mirrors = await serve(t, works, '0.0.0.0'), led = new Set<string>();
  let k = 0;
  const s = await serve(t, (q, r) => { const h = `127.0.0.${2 + (k++ % 6)}`; led.add(h); r.writeHead(302, { Location: `http://${h}:${mirrors.port}${q.url}` }); r.end(); });
  const used = new Set<string>();
  const real = http.get;
  http.get = ((u: URL, ...a: []) => { used.add(u.hostname); return real(u, ...a); }) as unknown as typeof real;
  syncBuiltinESMExports();
  t.after(() => { http.get = real; syncBuiltinESMExports(); });
  const r = await fetchModels(s.url, 40, {}, 1900);
  assert.equal(led.size, 6);
  assert.equal(used.size, 1 + 3, [...used].join(', '));
  assert.equal(mirrors.asked.length, r.job.fetched.length);
  assert.ok(r.job.fetched.length >= 15, `${r.job.fetched.length} files came`);
  assert.deepEqual(r.reasons, ['too many redirects']);
});

for (const [code, how] of [[404, 'goes on and on'], [302, 'goes on and on'], [404, 'stops in the middle']] as const) {
  test(`a page behind HTTP ${code} that ${how} is not read to its end`, async (t) => {
    let sent = 0, most = 0;
    const s = await serve(t, (_q, r) => {
      most = Math.max(most, s.open());
      r.writeHead(code, code === 302 ? { Location: '/gone' } : {});
      const go = () => { if (r.destroyed || sent > 3e8) return; sent += 16_384; if (r.write(Buffer.alloc(16_384, 65))) setTimeout(go, 1); else r.once('drain', go); };
      if (how === 'goes on and on') go(); else r.write('<html>');
    });
    const r = await fetchModels(s.url, 30, {}, 2000);
    assert.equal(r.job.failed.length, 30);
    assert.ok(how === 'stops in the middle' || most <= 8, `${most} of them open at once`);
    await wait(100);
    const then = sent;
    await wait(150);
    assert.deepEqual([s.open(), sent - then], [0, 0]);
  });
}

test('one demo cannot ask for more than 1200 files, and "not found" does not cost a connection each time', async (t) => {
  const ports = new Set<number>();
  const s = await serve(t, (q, r) => { ports.add(q.socket.remotePort!); r.writeHead(404); r.end('<html>not found</html>'); });
  const r = await fetchModels(s.url, 1_300, {}, 3000);
  assert.equal(s.asked.length, 1_200);
  assert.ok(ports.size <= 10, `${ports.size} connections`);
  assert.deepEqual([r.job.failed.length, r.reasons], [1_300, ['HTTP 404', 'the demo asks for too many files']]);
});

test('one demo cannot fetch more than its share, thrown away or not', async (t) => {
  const kb = Buffer.concat([MODEL, Buffer.alloc(1_000 - MODEL.length)]), page = Buffer.alloc(1_000, 65);
  const s = await serve(t, (q, r) => { r.writeHead(200); r.end(q.url!.includes('page') ? page : kb); });
  const r = await fetchModels(s.url, 40, { totalBytes: 10_500 }, 4500);
  assert.equal(r.job.fetched.length, 10);
  assert.deepEqual(r.reasons, ['the size limit for one demo is reached']);
  assert.ok(s.asked.length <= 14, `${s.asked.length} requests`);
  const p = await fetchFiles(s.url, Array.from({ length: 40 }, (_, i) => `models/page${i}.mdl`), { totalBytes: 10_500 });
  assert.equal(p.job.fetched.length, 0);
  assert.ok(s.asked.length <= 28, `${s.asked.length} requests`);
});

test('a file that turns out to be larger than 64 MB is thrown away', async (t) => {
  const block = Buffer.alloc(1 << 20);
  const s = await serve(t, (_q, r) => {
    let n = 0;
    r.writeHead(200);
    r.write(MODEL);
    const go = () => { while (n++ < 70) if (!r.write(block)) { r.once('drain', go); return; } r.end(); };
    go();
  });
  const r = await fetchModels(s.url, 1, { idleMs: 10_000 }, 4600);
  assert.deepEqual([r.reasons, existsSync(path.join(content.CONTENT_DIR, 'models', 'm4600.mdl'))], [['larger than 64 MB'], false]);
});

// ------------------------------------------------------------------ two demos at the same time

test('two demos of one server fetch the same file at once: it is whole, whoever ends first', async (t) => {
  const map = bigMap(400_000), s = await serve(t, (_q, r) => sendSlowly(r, map, 500));
  const one = fetchFiles(s.url, ['maps/twice.bsp']);
  await wait(200);
  const two = fetchFiles(s.url, ['maps/twice.bsp']);
  assert.equal((await one).job.fetched.length, 1);
  assert.deepEqual(onDisk('maps/twice.bsp'), map);
  const b = await two;
  assert.deepEqual([b.job.fetched.length, b.job.failed], [1, []]);
  assert.deepEqual(onDisk('maps/twice.bsp'), map);
});

test('two demos of one server, and one of them is cancelled: the file of the other has no hole', async (t) => {
  const map = bigMap(400_000), s = await serve(t, (_q, r) => sendSlowly(r, map, 500));
  const api = http.createServer((q, r) => void content.contentRoutes(q, r, new URL(q.url!, 'http://x'), { find: content.contentFile, fetchAllowed: async () => true }));
  await new Promise<void>((r) => api.listen(0, '127.0.0.1', () => r()));
  t.after(() => api.close());
  const one = fetchFiles(s.url, ['maps/hole.bsp']);
  await wait(300);
  const two = content.startContentJob(s.url, [{ path: 'maps/hole.bsp', name: 'maps/hole.bsp' }], has, { allowLocal: true }) as Job;
  await one;
  await fetch(`http://127.0.0.1:${(api.address() as net.AddressInfo).port}/api/content/cancel?id=${two.id}`, { method: 'POST' });
  await content.contentJobFinished(two.id);
  assert.equal(two.state, 'stopped');
  assert.deepEqual(onDisk('maps/hole.bsp'), map);
});

// ------------------------------------------------------------------ files that cannot be saved

type Writes = (chunk: Buffer, done: (err?: Error | null) => void, real: (chunk: Buffer) => void) => void;
/** Until `back` is called, each file is written by `how(name)`; null for one that is written as always. */
function writing(t: TestContext, how: (name: string) => Writes | null): { opened: () => number; back: () => void } {
  const real = fs.createWriteStream;
  let opened = 0;
  fs.createWriteStream = ((file: string) => {
    opened++;
    const w = real(file), write = w._write.bind(w), f = how(path.basename(file));
    if (f) {
      w._write = (c: Buffer, enc: BufferEncoding, cb: (err?: Error | null) => void) => f(c, cb, (part) => write(part, enc, cb));
      w._writev = undefined;
    }
    return w;
  }) as typeof fs.createWriteStream;
  syncBuiltinESMExports();
  const back = () => { fs.createWriteStream = real; syncBuiltinESMExports(); };
  t.after(back);
  return { opened: () => opened, back };
}
const refused = (code: string): Writes => (_c, done) => done(Object.assign(new Error(`${code}: made up, write`), { code, syscall: 'write' }));

test('a full disk ends the job with its reason, and the files can be deleted afterwards', async (t) => {
  const s = await serve(t, (_req, res) => { res.writeHead(200); res.end(Buffer.concat([MODEL, Buffer.alloc(300_000)])); });
  const disk = writing(t, () => refused('ENOSPC'));
  const r = await fetchModels(s.url, 40, {}, 400);
  assert.equal(r.job.state, 'done');
  assert.equal(r.job.failed.length, 40);
  assert.deepEqual(r.reasons, ['the disk is full']);
  assert.ok(disk.opened() <= 5, `${disk.opened()} files begun`);
  assert.ok(s.asked.length <= 6);
  disk.back();
  // it says nothing about the server: with room on the disk everything comes
  assert.equal((await fetchModels(s.url, 4, {}, 400)).job.fetched.length, 4);
  assert.equal(await content.clearContent(), true);
});

test('one file that Windows does not let the program write, or that is not whole on the disk, costs only itself', async (t) => {
  const s = await serve(t, works), short: Writes = (c, _done, real) => real(c.subarray(0, c.length - 5));
  writing(t, (name) => (name.startsWith('m510.') ? refused('EPERM') : name.startsWith('m511.') ? short : null));
  const r = await fetchModels(s.url, 20, {}, 510);
  assert.equal(r.job.fetched.length, 18);
  assert.deepEqual(new Map(r.job.failed.map((f) => [f.path, f.reason])), new Map([['models/m510.mdl', 'the program cannot write to its own folder'], ['models/m511.mdl', 'the download broke off']]));
  assert.equal(await has('models/m511.mdl'), false);
});

test('a file that came for another demo meanwhile counts as fetched, when it is the same one', async (t) => {
  const s = await serve(t, works), real = fs.promises.rename;
  fs.promises.rename = (async (from: string, to: string) => {
    if (!/m53[01]\.mdl$/.test(to)) return real(from, to);
    writeFileSync(to, to.endsWith('m530.mdl') ? MODEL : 'another one');
    throw Object.assign(new Error('EEXIST: made up, rename'), { code: 'EEXIST', syscall: 'rename', path: from });
  }) as typeof real;
  t.after(() => { fs.promises.rename = real; });
  const r = await fetchModels(s.url, 3, {}, 530);
  assert.deepEqual([r.job.fetched.map((f) => f.path).sort(), r.job.failed.map((f) => f.path)], [['models/m530.mdl', 'models/m532.mdl'], ['models/m531.mdl']]);
  assert.deepEqual(fs.readdirSync(path.join(content.CONTENT_DIR, 'models')).filter((f) => f.endsWith('.part')), []);
});

test('names that are no text cost those files only, and the job ends', async (t) => {
  const s = await serve(t, works);
  const r = await fetchFiles(s.url, ['models/\ud800a.mdl', 'models/\ud800b.mdl', 'models/\ud800c.mdl', ...models(3, 540)]);
  assert.deepEqual([r.job.failed.length, r.job.fetched.length], [3, 3]);
});

test('a place taken by a folder costs that one file only', async (t) => {
  const s = await serve(t, works);
  mkdirSync(path.join(content.CONTENT_DIR, 'models', 'm500.mdl', 'x'), { recursive: true });
  const r = await fetchModels(s.url, 4, {}, 500);
  assert.deepEqual([r.job.fetched.length, r.job.failed.map((f) => f.path)], [3, ['models/m500.mdl']]);
  rmSync(path.join(content.CONTENT_DIR, 'models', 'm500.mdl'), { recursive: true });
});

// ------------------------------------------------------------------ the folder of all demos

/** Opens a demo like the page does: asks what is missing, then fetches that. */
async function openDemo(url: string, files: string[], folderBytes = 1e9): Promise<string[]> {
  const missing = await content.missingFiles(files, has);
  await content.useNoted();
  if (missing.length) await fetchFiles(url, missing, { folderBytes, keep: files });
  const gone: string[] = [];
  for (const f of files) if (!(await has(f))) gone.push(f);
  return gone;
}

test('the folder of all demos stays below its limit: what was used longest ago goes first', async (t) => {
  await content.clearContent();
  const s = await serve(t, works);
  for (let d = 0; d < 5; d++) await openDemo(s.url, models(4, 600 + d * 10));
  // the second demo is watched again, then a sixth one does not fit any more
  assert.deepEqual(await openDemo(s.url, models(4, 610)), []);
  assert.deepEqual(await openDemo(s.url, models(4, 650), 21 * MODEL.length), []);
  const left = async (d: number) => (await Promise.all(models(4, 600 + d * 10).map(has))).filter(Boolean).length;
  assert.deepEqual(await Promise.all([0, 1, 2, 3, 4, 5].map(left)), [0, 4, 2, 4, 4, 4]);
  assert.equal(list()['models/m600.mdl'], undefined);
  assert.equal((await content.contentUsage()).files, 18);
  // half files belong to a download that is running: they are not in the way
  const half = path.join(content.CONTENT_DIR, 'models', 'm599.mdl.1-1.part');
  writeFileSync(half, Buffer.alloc(100));
  fs.utimesSync(half, 1, 1);
  await openDemo(s.url, models(4, 660), 19 * MODEL.length);
  assert.deepEqual([existsSync(half), await left(6)], [true, 4]);
  rmSync(half);
});

test('nothing the opened demo needs is deleted, whatever the list says', async (t) => {
  await content.clearContent();
  const s = await serve(t, (q, r) => { r.writeHead(200); r.end(Buffer.concat([fileFor(q.url), Buffer.alloc(1_000)])); });
  const one = ['maps/a_one.bsp', ...models(4, 700)], two = ['maps/b_two.bsp', ...models(4, 710)];
  await openDemo(s.url, one);
  await openDemo(s.url, two);
  // the clock of the PC was a year ahead when the other demo was opened
  const file = path.join(dataDir, 'server-files.json'), idx = list();
  for (const f of two) idx[f].used = '2099-01-01T00:00:00.000Z';
  writeFileSync(file, JSON.stringify(idx));
  assert.deepEqual(await openDemo(s.url, [...one, 'models/new1.mdl', 'models/new2.mdl'], 11 * 1_064), []);
  assert.ok((await content.contentUsage()).files <= 11);
});

test('a file without an entry in the list gets one when it is used', async (t) => {
  await content.clearContent();
  const s = await serve(t, works);
  await openDemo(s.url, models(3, 720));
  // the list was damaged once: what is watched every day must not count as the oldest
  writeFileSync(path.join(dataDir, 'server-files.json'), '{}');
  await openDemo(s.url, models(2, 720));
  const e = list()['models/m720.mdl'];
  assert.deepEqual([e.from, e.bytes, Date.now() - Date.parse(e.used!) < 10_000], ['', MODEL.length, true]);
  assert.equal(list()['models/m722.mdl'], undefined);
  assert.equal(list()['models/w_ak47.mdl'], undefined, 'files of the game are not in it');
});

test('a damaged file is deleted, so that it can be fetched again; one of the game folder stays', async (t) => {
  const s = await serve(t, works);
  await openDemo(s.url, models(3, 730));
  const game = path.join(dataDir, 'm731.mdl');
  writeFileSync(game, 'the file of a game folder');
  const find = async (rel: string) => (rel === 'models/m731.mdl' ? game : content.contentFile(rel));
  assert.deepEqual(await content.dropDamaged(['Models/m730.mdl', 'models/m731.mdl', 'models/not-there.mdl', '../settings.json'], find), ['models/m730.mdl']);
  assert.deepEqual([await has('models/m730.mdl'), await has('models/m731.mdl'), existsSync(game), list()['models/m730.mdl']], [false, true, true, undefined]);
  assert.deepEqual(await openDemo(s.url, models(3, 730)), []);
});

test('the page: a fetched file is not kept by the browser, and one that is gone or came anew is asked for again', async (t) => {
  const game = path.join(dataDir, 'game');
  for (const d of ['cstrike/maps', 'valve/models']) mkdirSync(path.join(game, d), { recursive: true });
  writeFileSync(path.join(game, 'cstrike', 'maps', 'own.bsp'), MAP);
  process.env.CS16_DIR = game;
  const { handleApi } = await import('../server/api.ts');
  const program = await serve(t, (q, r) => void handleApi(q, r)), base = new URL(program.url).origin;
  const s = await serve(t, works);
  await openDemo(s.url, ['maps/came.bsp']);
  const keeps = async (p: string) => (await fetch(`${base}/api/file?path=${p}`)).headers.get('cache-control');
  assert.deepEqual([await keeps('maps/own.bsp'), await keeps('maps/came.bsp')], ['max-age=3600', 'no-store']);
  const files = new HttpGameFS(base), there = async () => !!(await files.read('maps/came.bsp'));
  assert.equal(await there(), true);
  await content.dropDamaged(['maps/came.bsp'], content.contentFile);
  await files.forgetMissing();
  assert.equal(await there(), true, 'the page still has it');
  await files.forgetMissing(['Maps\\came.bsp']);
  assert.equal(await there(), false);
  await openDemo(s.url, ['maps/came.bsp']);
  await files.forgetMissing();
  assert.equal(await there(), true);
});

test('the page keeps the files that were asked for last, up to a limit, and reads the others again', async (t) => {
  const sizes: Record<string, number> = { 'maps/a.bsp': 40, 'maps/b.bsp': 40, 'halflife.wad': 50, 'big.wad': 500 }, asked: string[] = [];
  const s = await serve(t, (q, r) => {
    const f = new URL(q.url!, 'http://x').searchParams.get('path')!;
    asked.push(f);
    if (f in sizes) r.end(Buffer.alloc(sizes[f])); else r.writeHead(404).end();
  });
  const files = new HttpGameFS(new URL(s.url).origin, 100);
  /** The length of what comes, and whether it was asked for anew. */
  const read = async (f: string) => { const n = asked.length, b = await files.read(f); await wait(1); return [b?.length ?? null, asked.length > n]; };
  assert.deepEqual([await read('maps/a.bsp'), await read('halflife.wad'), await read('Maps\\a.bsp')], [[40, true], [50, true], [40, false]]);
  // too many now: the one that nobody has asked for since goes
  assert.deepEqual([await read('maps/b.bsp'), await read('maps/a.bsp'), await read('halflife.wad')], [[40, true], [40, false], [50, true]]);
  assert.deepEqual([await read('maps/a.bsp'), await read('maps/b.bsp')], [[40, false], [40, true]]);
  // one that is not there is not asked for again before that is wanted, and two at once are one request
  assert.deepEqual([await read('gone.mdl'), await read('gone.mdl')], [[null, true], [null, false]]);
  sizes['gone.mdl'] = 3;
  await files.forgetMissing(['maps/b.bsp']);
  assert.deepEqual([await read('gone.mdl'), await read('maps/b.bsp')], [[3, true], [40, true]]);
  await files.forgetMissing(['maps/a.bsp']);
  const n = asked.length, [one, two] = await Promise.all([files.read('maps/a.bsp'), files.read('/MAPS\\a.bsp')]);
  assert.deepEqual([one === two, asked.length - n], [true, 1]);
  // one that is larger than all that is kept
  assert.deepEqual([await read('big.wad'), await read('big.wad'), await read('maps/a.bsp'), await read('big.wad')], [[500, true], [500, false], [40, true], [500, true]]);
});

test('stopping waits until the half files are gone', async (t) => {
  const s = await serve(t, (_req, res) => { res.writeHead(200); res.write(Buffer.concat([MODEL, Buffer.alloc(5_000)])); /* never ends */ });
  const parts = () => fs.readdirSync(content.CONTENT_DIR, { recursive: true }).filter((f) => String(f).endsWith('.part')).length;
  const job = content.startContentJob(s.url, Array.from({ length: 8 }, (_, i) => ({ path: `models/s${i}.mdl`, name: `models/s${i}.mdl` })), has, { allowLocal: true });
  if (typeof job === 'string') throw new Error(job);
  for (let i = 0; i < 200 && !parts(); i++) await wait(10);
  assert.ok(parts() > 0);
  assert.deepEqual([content.activeContentJobs(), await content.clearContent()], [1, false], 'nothing is deleted while files come');
  await content.stopAllContentJobs();
  assert.equal(job.state, 'stopped');
  assert.deepEqual([content.activeContentJobs(), parts()], [0, 0]);
});

// ------------------------------------------------------------------ what the page may ask for

test('the routes: only a page that sends JSON, only when fetching is on, and never this PC', async (t) => {
  let on = false;
  const api = http.createServer((q, r) => void content.contentRoutes(q, r, new URL(q.url!, 'http://x'), { find: content.contentFile, fetchAllowed: async () => on }));
  await new Promise<void>((r) => api.listen(0, '127.0.0.1', () => r()));
  t.after(() => api.close());
  const url = `http://127.0.0.1:${(api.address() as net.AddressInfo).port}/api/content/`;
  const post = async (what: string, body: unknown, type = 'application/json') => {
    const r = await fetch(url + what, { method: 'POST', headers: { 'Content-Type': type }, body: JSON.stringify(body) });
    return [r.status, r.status === 204 ? null : await r.json()] as [number, { error?: string; missing?: string[]; fetchAllowed?: boolean; gone?: string[] }];
  };
  await content.clearContent();
  const s = await serve(t, works);
  await openDemo(s.url, models(2, 740));
  assert.deepEqual(await post('check', { files: ['models/m740.mdl', 'sound/a.wav', 7] }), [200, { missing: ['sound/a.wav'], fetchAllowed: false }]);
  const files = [{ path: 'sound/a.wav', name: 'sound/a.wav' }];
  assert.equal((await post('fetch', { address: 'http://example.net/', files }))[0], 409);
  on = true;
  assert.equal((await post('fetch', { address: s.url, files }))[0], 422);
  assert.equal((await post('fetch', { address: s.url, files }, 'text/plain'))[0], 400);
  assert.equal((await fetch(url + 'fetch')).status, 405);
  assert.deepEqual(await post('damaged', { files: ['models/m740.mdl', 'models/none.mdl', null] }), [200, { gone: ['models/m740.mdl'] }]);
  assert.equal((await fetch(url + 'damaged')).status, 405);
  assert.equal((await fetch(url + 'job?id=x')).status, 404);
  const usage = await (await fetch(url + 'cache')).json();
  assert.deepEqual(usage, { files: 1, bytes: MODEL.length });
  assert.deepEqual([(await fetch(url + 'cache', { method: 'DELETE' })).status, (await content.contentUsage()).files], [200, 0]);
  // a page can ask for more patience and name what the demo needs, and nothing else
  assert.deepEqual(content.askedFor({ again: true, keep: ['a', 5, 'b'], allowLocal: true, idleMs: 1 } as object), { again: true, keep: ['a', 'b'] });
  assert.deepEqual(content.askedFor({ again: 'yes' }), { again: false, keep: [] });
});
