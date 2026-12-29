// The settings file and what /api/config takes (server/api.ts): only what changes is checked and written, a
// damaged file is put aside and said, one that another program holds is never replaced, and nothing is used
// that was not written.
//   node test/settings.test.ts
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { tidy } from './tidy.ts';

const root = mkdtempSync(path.join(os.tmpdir(), 'kzds-settings-test-'));
const data = path.join(root, 'data');
const game = path.join(root, 'Half-Life');
const file = path.join(data, 'settings.json');
mkdirSync(path.join(game, 'cstrike', 'maps'), { recursive: true });
mkdirSync(path.join(game, 'valve', 'models'), { recursive: true });
mkdirSync(data, { recursive: true });
process.env.KZDS_DATA_DIR = data;
delete process.env.CS16_DIR;
// a copy of the game that the program finds by itself, also on a PC without one
const realStat = fs.promises.stat;
fs.promises.stat = ((p: string, ...a: []) => (/^C:\\Games\\Half-Life\\(cstrike|cstrike\\maps)$/i.test(path.normalize(String(p))) ? realStat(root) : realStat.call(fs.promises, p, ...a))) as typeof realStat;

/** A fresh copy of the module, as after a start of the program. */
let starts = 0;
async function start(): Promise<typeof import('../server/api.ts')> {
  return import(`../server/api.ts?start=${++starts}`) as Promise<typeof import('../server/api.ts')>;
}
let api: typeof import('../server/api.ts');
let server: http.Server;
let url = '';
before(async () => {
  server = http.createServer((req, res) => void api.handleApi(req, res));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/config`;
});
after(async () => { server.close(); await tidy(root); });

interface Answer {
  gameDir: string; demoDirs: string[]; missingDemoDirs: string[]; outputDir: string; downloadDir: string; fetchServerFiles: boolean;
  missingGameDir?: string; unread?: boolean; note?: string; error?: string;
}
async function put(body: unknown): Promise<{ status: number; body: Answer }> {
  const r = await fetch(url, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json() as Answer };
}
const get = async () => (await fetch(url)).json() as Promise<Answer>;
const saved = () => JSON.parse(readFileSync(file, 'utf8')) as Answer;

test('the edits file next to a demo is answered, but not one that is damaged or of any size', async () => {
  const demos = path.join(root, 'demos');
  mkdirSync(demos);
  writeFileSync(file, JSON.stringify({ gameDir: game, demoDirs: [demos] }));
  api = await start();
  const beside = async (name: string, text: string | null) => {
    writeFileSync(path.join(demos, `${name}.dem`), 'HLDEMO');
    if (text !== null) writeFileSync(path.join(demos, `${name}.studio.json`), text);
    const r = await fetch(url.replace('/api/config', `/api/demo/sidecar?path=${encodeURIComponent(path.join(demos, `${name}.dem`))}`));
    return [r.status, r.status === 200 ? await r.json() : null];
  };
  assert.deepEqual(await beside('a', '{"made":"up"}'), [200, { made: 'up' }]);
  assert.deepEqual(await beside('b', null), [204, null]);
  assert.deepEqual(await beside('c', '{"made":'), [422, null]);
  assert.deepEqual(await beside('d', `{"made":"${'x'.repeat(4 * 1024 * 1024)}"}`), [422, null]);
});

test('a demo folder on a disk that is not there does not block the other settings', async () => {
  const usb = path.join(root, 'usb', 'demos');
  writeFileSync(file, JSON.stringify({ gameDir: game, demoDirs: [usb], fetchServerFiles: true }));
  api = await start();
  const now = await get();
  assert.deepEqual(now.missingDemoDirs, [usb]);
  const r = await put({ ...now, fetchServerFiles: false });
  assert.equal(r.status, 200, r.body.error);
  assert.equal(saved().fetchServerFiles, false);
  assert.deepEqual(saved().demoDirs, [usb]);
  mkdirSync(usb, { recursive: true });
  assert.deepEqual((await get()).missingDemoDirs, []);
});

test('a new demo folder that is not there is taken and named', async () => {
  const now = await get();
  const gone = path.join(root, 'later');
  const r = await put({ demoDirs: [...now.demoDirs, gone] });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.missingDemoDirs, [gone]);
  // it says which one is wrong, also when there are several
  const wrong = await put({ demoDirs: [...now.demoDirs, 'demos'] });
  assert.deepEqual([wrong.status, wrong.body.error], [400, 'The demo folder "demos" must be a full path, for example D:\\demos']);
  assert.equal((await put({ demoDirs: ['\\\\server\\share'] })).status, 400);
  assert.equal((await put({ outputDir: '' })).body.error, 'The video folder must be a full path, for example C:\\Users\\you\\Videos');
  assert.equal((await put({ downloadDir: 'Demos' })).body.error, 'The download folder "Demos" must be a full path, for example C:\\Users\\you\\Downloads');
  assert.equal((await put({ downloadDir: '' })).body.error, 'The download folder must be a full path, for example C:\\Users\\you\\Downloads');
  // Explorer copies a path with quotes around it
  const quoted = await put({ demoDirs: [`"${gone}"`] });
  assert.deepEqual([quoted.status, quoted.body.demoDirs], [200, [gone]]);
});

test('a folder on another computer is refused before anything looks at it', async () => {
  const real = fs.promises.stat, looked: string[] = [];
  fs.promises.stat = ((p: string, ...a: []) => { if (/^[\\/]{2}/.test(String(p))) looked.push(String(p)); return real.call(fs.promises, p, ...a); }) as typeof real;
  try {
    for (const p of ['\\\\other-pc\\share\\Half-Life', '\\\\other-pc\\share\\Half-Life\\cstrike', '//other-pc/share/Half-Life/cstrike/']) {
      const r = await put({ gameDir: p });
      assert.deepEqual([r.status, /is on another computer/.test(r.body.error!)], [400, true], p);
    }
  } finally { fs.promises.stat = real; }
  assert.deepEqual(looked, []);
});

test('without the game the other settings can be saved, a wrong game folder still cannot', async () => {
  const guess = path.join(root, 'no game here');
  writeFileSync(file, JSON.stringify({ gameDir: guess }));
  api = await start();
  const now = await get();
  const out = path.join(root, 'Videos');
  const r = await put({ ...now, outputDir: out });
  assert.equal(r.status, 200, r.body.error);
  assert.equal(saved().outputDir, out);
  const wrong = await put({ gameDir: path.join(root, 'usb') });
  assert.equal(wrong.status, 400);
  assert.match(wrong.body.error!, /^There is no "cstrike" in this folder: /);
});

test('picking the cstrike folder itself takes the folder above it', async () => {
  for (const picked of [path.join(game, 'cstrike'), path.join(game, 'cstrike') + '\\']) {
    const r = await put({ gameDir: picked });
    assert.equal(r.status, 200, r.body.error);
    assert.equal(saved().gameDir, game);
  }
});

test('only what was changed is written: what the program found by itself, or another window saved, stays out of it', async () => {
  writeFileSync(file, JSON.stringify({ demoDirs: ['D:\\a'], somethingNew: 7 }));
  api = await start();
  const now = await get();
  const r = await put({ ...now, fetchServerFiles: false });
  assert.equal(r.status, 200, r.body.error);
  assert.deepEqual(saved(), { demoDirs: ['D:\\a'], somethingNew: 7, fetchServerFiles: false });
  // another window of the program changes the video folder; this one does not know and does not undo it
  const out = path.join(root, 'Films');
  writeFileSync(file, JSON.stringify({ ...saved(), outputDir: out }));
  const again = await put({ demoDirs: ['D:\\b'] });
  assert.deepEqual([saved().outputDir, saved().demoDirs, again.body.outputDir], [out, ['D:\\b'], out]);
  // nothing changed: nothing is written
  const text = JSON.stringify(saved());
  writeFileSync(file, text);
  assert.equal((await put(await get())).status, 200);
  assert.equal(readFileSync(file, 'utf8'), text);
  // two changes at the same moment
  await Promise.all([put({ fetchServerFiles: true }), put({ demoDirs: ['D:\\c'] })]);
  assert.deepEqual([saved().fetchServerFiles, saved().demoDirs], [true, ['D:\\c']]);
});

test('a game folder on a drive that is not connected is kept while another copy of the game is used', async () => {
  const away = 'Q:\\Games\\Half-Life';
  writeFileSync(file, JSON.stringify({ gameDir: away, fetchServerFiles: true }));
  api = await start();
  const now = await get();
  assert.notEqual(now.gameDir, away);
  assert.equal(now.missingGameDir, away);
  await put({ ...now, fetchServerFiles: false });
  assert.deepEqual([saved().gameDir, saved().fetchServerFiles], [away, false]);
  // chosen anew: that is the folder from now on
  const r = await put({ gameDir: game });
  assert.deepEqual([saved().gameDir, r.body.gameDir, r.body.missingGameDir], [game, game, undefined]);
});

test('a setting of the wrong kind counts as not set and does not keep the others from being saved', async () => {
  for (const odd of [{ outputDir: 7 }, { outputDir: true }, { downloadDir: {} }, { gameDir: [game] }, { gameDir: 5 }, { demoDirs: 'D:\\demos' }, { demoDirs: [null, 5, '', '  '] }, { outputDir: '  ' }]) {
    writeFileSync(file, JSON.stringify(odd));
    api = await start();
    const now = await get(), what = JSON.stringify(odd);
    for (const k of ['gameDir', 'outputDir', 'downloadDir'] as const) assert.equal(typeof now[k] === 'string' && now[k].length > 3, true, `${what} ${k}`);
    assert.deepEqual(now.demoDirs, [], what);
    assert.equal((await put({ fetchServerFiles: false })).status, 200, what);
    const out = path.join(root, 'Good');
    assert.equal((await put({ outputDir: out })).body.outputDir, out, what);
  }
  // files are only fetched when that is clearly wanted
  for (const [v, on] of [['no', false], [0, false], [null, false], [true, true]] as const) {
    writeFileSync(file, JSON.stringify({ fetchServerFiles: v }));
    api = await start();
    assert.equal((await get()).fetchServerFiles, on, String(v));
  }
});

/** Another program has the settings file open: nobody can read it, and most times not replace it either. */
function hold(replace = false): () => void {
  const { readFile, rename } = fs.promises;
  const busy = (syscall: string, code: string) => Promise.reject(Object.assign(new Error(`${code}: made up, ${syscall} '${file}'`), { code, syscall }));
  fs.promises.readFile = ((f: string, ...a: []) => (f === file ? busy('open', 'EBUSY') : readFile(f, ...a))) as typeof readFile;
  if (!replace) fs.promises.rename = ((a: string, b: string) => (a === file || b === file ? busy('rename', 'EPERM') : rename(a, b))) as typeof rename;
  return () => { Object.assign(fs.promises, { readFile, rename }); };
}

test('settings that another program holds at the start are not replaced, and are back once it lets go', async (t) => {
  t.mock.method(console, 'warn', () => {});
  t.mock.method(console, 'log', () => {});
  const mine = { gameDir: game, demoDirs: ['D:\\old demos'], outputDir: path.join(root, 'My videos'), fetchServerFiles: true };
  writeFileSync(file, JSON.stringify(mine));
  // (it could be replaced, so any write would show)
  const free = hold(true);
  try {
    api = await start();
    const began = performance.now(), now = await get();
    assert.ok(performance.now() - began > 2_000, 'it was waited for');
    // the program goes on with its own, asks no server for files, and says so; it is no lost file
    assert.deepEqual([now.unread, now.note, now.fetchServerFiles, now.demoDirs], [true, undefined, false, []]);
    // (the next questions do not wait again)
    const t0 = performance.now();
    await get();
    assert.ok(performance.now() - t0 < 1_900);
    const r = await put({ demoDirs: ['D:\\new'] });
    assert.deepEqual([r.status, r.body.error], [503, 'Another program is using the settings file. Try again in a moment.']);
  } finally { free(); }
  assert.deepEqual(saved(), mine);
  assert.equal(existsSync(path.join(data, 'settings.damaged.json')), false);
  await new Promise((r) => setTimeout(r, 600));
  const now = await get();
  assert.deepEqual([now.unread, now.demoDirs, now.outputDir, now.fetchServerFiles], [undefined, mine.demoDirs, mine.outputDir, true]);
});

test('a save while the file could not be read before builds on what is in it', async (t) => {
  t.mock.method(console, 'warn', () => {});
  t.mock.method(console, 'log', () => {});
  const mine = { gameDir: game, demoDirs: ['D:\\old demos'], fetchServerFiles: false };
  writeFileSync(file, JSON.stringify(mine));
  const free = hold();
  try { api = await start(); await get(); } finally { free(); }
  // the Settings window still shows the program's own folders: only what the person changed counts
  const out = path.join(root, 'Clips');
  const r = await put({ outputDir: out });
  assert.deepEqual([r.status, r.body.demoDirs, r.body.fetchServerFiles], [200, mine.demoDirs, false]);
  assert.deepEqual(saved(), { ...mine, outputDir: out });
});

test('a damaged file that is held is not replaced either', async (t) => {
  t.mock.method(console, 'warn', () => {});
  rmSync(path.join(data, 'settings.damaged.json'), { force: true });
  writeFileSync(file, '{"gameDir": "C');
  const real = fs.promises.rename;
  fs.promises.rename = ((a: string, b: string) => (a === file || b === file ? Promise.reject(Object.assign(new Error('EPERM'), { code: 'EPERM', syscall: 'rename' })) : real(a, b))) as typeof real;
  try {
    api = await start();
    assert.equal((await get()).unread, true);
  } finally { fs.promises.rename = real; }
  assert.equal(readFileSync(file, 'utf8'), '{"gameDir": "C');
  await new Promise((r) => setTimeout(r, 600));
  assert.match((await get()).note!, /were reset/);
  assert.equal(readFileSync(path.join(data, 'settings.damaged.json'), 'utf8'), '{"gameDir": "C');
});

test('a damaged file is put aside, said once, and fetching stays off until the person has looked', async (t) => {
  t.mock.method(console, 'warn', () => {});
  for (const bad of ['', '{"gameDir": "C', '\0\0\0\0\0\0', 'null', '[1]']) {
    writeFileSync(file, bad);
    api = await start();
    const now = await get();
    assert.match(now.note!, /could not be read and were reset/, JSON.stringify(bad));
    assert.equal(now.fetchServerFiles, false);
    assert.equal(saved().fetchServerFiles, false);
    assert.equal(readFileSync(path.join(data, 'settings.damaged.json'), 'utf8'), bad);
    // the next start: still off, nothing more to say
    api = await start();
    assert.equal((await get()).note, undefined);
    assert.equal((await get()).fetchServerFiles, false);
    const r = await put({ gameDir: game, fetchServerFiles: true });
    assert.equal(r.body.note, undefined);
    assert.equal(r.body.fetchServerFiles, true);
  }
});

test('on a full disk a damaged file is found again at the next start, so nothing is fetched meanwhile', async (t) => {
  t.mock.method(console, 'warn', () => {});
  writeFileSync(file, '');
  const real = fs.promises.open;
  fs.promises.open = ((f: string, ...a: []) => (String(f).endsWith('.tmp') ? Promise.reject(Object.assign(new Error('ENOSPC'), { code: 'ENOSPC', syscall: 'open' })) : real(f, ...a))) as typeof real;
  try {
    for (let i = 0; i < 2; i++) {
      api = await start();
      const now = await get();
      assert.match(now.note!, /were reset/);
      assert.equal(now.fetchServerFiles, false);
    }
    const r = await put({ demoDirs: ['D:\\x'] });
    assert.deepEqual([r.status, r.body.error], [500, 'The disk is full. There is no room left for the program\'s data folder.']);
  } finally { fs.promises.open = real; }
});

test('a first start says nothing and fetches', async () => {
  rmSync(file, { force: true });
  api = await start();
  const now = await get();
  assert.equal(now.note, undefined);
  assert.equal(now.fetchServerFiles, true);
  assert.equal(existsSync(file), false);
});

test('settings that could not be written are not used either', async () => {
  await put({ gameDir: game, outputDir: path.join(root, 'A') });
  const real = fs.promises.rename;
  const refuse = (code: string) => (() => Promise.reject(Object.assign(new Error(`${code}: made up, rename`), { code, syscall: 'rename' }))) as typeof real;
  try {
    fs.promises.rename = refuse('EROFS');
    const r = await put({ outputDir: path.join(root, 'B') });
    assert.deepEqual([r.status, r.body.error], [500, 'Windows does not let the program write to the program\'s data folder.']);
    // held while it is written: that passes, and is no question of rights
    fs.promises.rename = refuse('EPERM');
    assert.equal((await put({ outputDir: path.join(root, 'B') })).body.error, 'Another program is using the settings file. Try again in a moment.');
  } finally { fs.promises.rename = real; }
  assert.equal((await get()).outputDir, path.join(root, 'A'));
  assert.equal(saved().outputDir, path.join(root, 'A'));
});
