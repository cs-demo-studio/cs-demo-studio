// The settings file and what /api/config takes (server/api.ts): only what changes is checked, a
// damaged file is put aside and said, and nothing is used that was not written.
//   node test/settings.test.ts
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';

const root = mkdtempSync(path.join(os.tmpdir(), 'kzds-settings-test-'));
const data = path.join(root, 'data');
const game = path.join(root, 'Half-Life');
const file = path.join(data, 'settings.json');
mkdirSync(path.join(game, 'cstrike', 'maps'), { recursive: true });
mkdirSync(path.join(game, 'valve', 'models'), { recursive: true });
mkdirSync(data, { recursive: true });
process.env.KZDS_DATA_DIR = data;
delete process.env.CS16_DIR;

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
after(() => { server.close(); rmSync(root, { recursive: true, force: true }); });

interface Answer { gameDir: string; demoDirs: string[]; missingDemoDirs: string[]; outputDir: string; fetchServerFiles: boolean; note?: string; error?: string }
async function put(body: unknown): Promise<{ status: number; body: Answer }> {
  const r = await fetch(url, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json() as Answer };
}
const get = async () => (await fetch(url)).json() as Promise<Answer>;
const saved = () => JSON.parse(readFileSync(file, 'utf8')) as Answer;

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
  assert.equal((await put({ demoDirs: ['demos'] })).status, 400);
  assert.equal((await put({ demoDirs: ['\\\\server\\share'] })).status, 400);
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
  assert.match(wrong.body.error!, /no cstrike folder/);
});

test('picking the cstrike folder itself takes the folder above it', async () => {
  for (const picked of [path.join(game, 'cstrike'), path.join(game, 'cstrike') + '\\']) {
    const r = await put({ gameDir: picked });
    assert.equal(r.status, 200, r.body.error);
    assert.equal(saved().gameDir, game);
  }
});

test('a damaged file is put aside, said once, and fetching stays off until the person has looked', async () => {
  for (const bad of ['', '{"gameDir": "C', '\0\0\0\0\0\0', 'null', '[1]']) {
    writeFileSync(file, bad);
    api = await start();
    const now = await get();
    assert.match(now.note!, /could not be read and were reset/, JSON.stringify(bad));
    assert.equal(now.fetchServerFiles, false);
    assert.equal(saved().fetchServerFiles, false);
    if (bad !== '[1]') assert.equal(readFileSync(path.join(data, 'settings.damaged.json'), 'utf8'), bad);
    // the next start: still off, nothing more to say
    api = await start();
    assert.equal((await get()).note, undefined);
    assert.equal((await get()).fetchServerFiles, false);
    const r = await put({ gameDir: game, fetchServerFiles: true });
    assert.equal(r.body.note, undefined);
    assert.equal(r.body.fetchServerFiles, true);
  }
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
  fs.promises.rename = (() => Promise.reject(Object.assign(new Error('EROFS: read-only, rename'), { code: 'EROFS' }))) as typeof real;
  try {
    const r = await put({ outputDir: path.join(root, 'B') });
    assert.equal(r.status, 500);
    assert.match(r.body.error!, /^The settings were not saved\. Windows does not let the program write/);
  } finally { fs.promises.rename = real; }
  assert.equal((await get()).outputDir, path.join(root, 'A'));
  assert.equal(saved().outputDir, path.join(root, 'A'));
});
