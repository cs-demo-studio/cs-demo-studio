// A demo that is opened from Explorer, with a double-click or "Open with": the file among the words of a start
// (electron/openfile.ts), and that the local server gives the page this one and no other file that is in no demo folder
// (server/opened.ts). What the program does with it is in test/electron-program.test.ts.
//   node test/from-explorer.test.ts
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileIn, handedOver, withoutFiles } from '../electron/openfile.ts';
import { HttpServerApi } from '../src/app/api.ts';
import { demoAt, SAMPLE } from '../src/app/sample.ts';
import { tidy } from './tidy.ts';

const dir = mkdtempSync(path.join(os.tmpdir(), 'kzds-explorer-test-')), at = (...names: string[]): string => path.join(dir, ...names);
for (const d of ['data', 'game/cstrike/maps', 'downloads', 'videos', 'somewhere else']) mkdirSync(at(d), { recursive: true });
Object.assign(process.env, { KZDS_DATA_DIR: at('data'), CS16_DIR: at('game'), KZDS_DOWNLOADS_DIR: at('downloads'), KZDS_VIDEOS_DIR: at('videos'), KZDS_KZ_OFFLINE: '1' });
const own = at('somewhere else', 'my match \u00e4.dem'), listed = at('game', 'cstrike', 'listed.dem'), secret = at('somewhere else', 'secret.dem');
writeFileSync(own, 'HLDEMO of mine');
writeFileSync(at('somewhere else', 'my match \u00e4.studio.json'), '{"edits":1}');
writeFileSync(listed, 'HLDEMO of the list');
writeFileSync(secret, 'HLDEMO nobody opened');

const { handleApi } = await import('../server/api.ts'), { noteOpened } = await import('../server/opened.ts');
/** That part of the server as the next start of the program has it. */
const nextStart = (n: number): Promise<typeof import('../server/opened.ts')> => import(`../server/opened.ts?start=${n}`);
const server = http.createServer((req, res) => { void handleApi(req, res); });
await new Promise<void>((r) => { server.listen(0, '127.0.0.1', r); });
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`, api = new HttpServerApi(base);
const get = async (route: string, file: string): Promise<[number, string]> => { const r = await fetch(`${base}/api/${route}?path=${encodeURIComponent(file)}`); return [r.status, await r.text()]; };
after(async () => { server.closeAllConnections(); await new Promise((r) => { server.close(r); }); await tidy(dir); });

test('the file of a start: its whole path, whatever else stands there', () => {
  assert.equal(fileIn([own], 'C:\\'), own);
  assert.equal(fileIn([], dir), null);
  assert.equal(fileIn(['--updated', '--force-run'], dir), null);
  assert.equal(fileIn(['.'], dir), null, 'a folder, as in a run from source');
  assert.equal(fileIn(['--updated', path.join('somewhere else', 'secret.dem')], dir), secret, 'a short path is from where it was started');
  assert.equal(fileIn([listed, own], dir), own, 'the last one of several');
  assert.equal(fileIn([at('gone.DEM')], dir), at('gone.DEM'), 'one that is gone can be said');
  assert.equal(fileIn([at('gone.txt')], dir), null);
  assert.deepEqual(withoutFiles(['.', '--flag', own, at('gone.dem')], dir), ['.', '--flag']);
  assert.deepEqual([handedOver({ file: own }), handedOver({ file: null }), handedOver({ file: 3 }), handedOver({}), handedOver(null), handedOver(undefined)], [own, null, null, null, null, null]);
});

test('the page can read the demo that was opened, and the edits next to it, but no other file', async () => {
  for (const route of ['demo', 'demo/sidecar']) assert.equal((await get(route, own))[0], 404, `${route}: nobody has opened it yet`);
  assert.equal(await api.demo(own), null);
  noteOpened(own);
  assert.deepEqual(await get('demo', own), [200, 'HLDEMO of mine']);
  assert.deepEqual(JSON.parse((await get('demo/sidecar', own))[1]), { edits: 1 });
  const entry = (await demoAt(api, own))!;
  assert.deepEqual([entry.name, entry.path, entry.size], ['my match \u00e4.dem', own, 14]);
  assert.equal((await demoAt(api, own.toUpperCase()))?.path, own, 'Windows does not tell upper and lower case apart');
  for (const other of [secret, 'secret.dem', at('data', 'opened-demos.json'), `${own}\\..\\secret.dem`, '', 'my match \u00e4.dem']) assert.equal((await get('demo', other))[0], 404, other);
  assert.deepEqual((await api.demos()).map((d) => d.name), ['listed.dem'], 'the list stays the list');
});

test('a demo of the list is the one of the list, and one that is gone is not there', async () => {
  noteOpened(listed.toUpperCase());
  assert.equal((await demoAt(api, listed.toUpperCase()))?.path, listed);
  assert.equal((await demoAt(api, listed))?.name, 'listed.dem');
  assert.equal(await demoAt(api, SAMPLE.path), SAMPLE);
  const gone = at('somewhere else', 'gone.dem');
  noteOpened(gone);
  assert.equal(await demoAt(api, gone), null);
  assert.equal((await get('demo', gone))[0], 404);
});

test('the next start still knows it, so the render queue finds its demo; a file that cannot be read changes nothing', async () => {
  const file = at('data', 'opened-demos.json');
  /** (nobody waits for the file: it is written a moment later) */
  const written = async (name: string): Promise<string[]> => {
    for (let i = 0; i < 1000; i++) {
      const names = existsSync(file) ? Object.keys(JSON.parse(readFileSync(file, 'utf8'))) : [];
      if (names.some((n) => n.endsWith(name))) return names;
      await new Promise((r) => { setTimeout(r, 20); });
    }
    throw new Error(`${name} was not written`);
  };
  await written('gone.dem');
  const again = await nextStart(2);
  assert.equal(await again.openedFile(own), own);
  assert.equal(await again.openedFile(secret), null);
  // as many as it says, the last ones
  writeFileSync(file, JSON.stringify(Object.fromEntries(Array.from({ length: 205 }, (_, i) => [at('somewhere else', `${i}.dem`), i]))));
  again.noteOpened(at('somewhere else', 'new.dem'));
  const names = (await written('new.dem')).map((n) => path.basename(n));
  assert.deepEqual([names.length, names.includes('5.dem'), names.includes('6.dem'), names.includes('204.dem')], [200, false, true, true]);
  rmSync(file);
  writeFileSync(file, 'not a list');
  const broken = await nextStart(3);
  broken.noteOpened(own);
  assert.equal(await broken.openedFile(own), own);
});
