// The list of the demos that came from kill-zone.net (server/sources/killzone.ts), with a made-up site:
// nothing here reaches the network.
//   node test/kz-downloads.test.ts
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import fs, { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = mkdtempSync(path.join(os.tmpdir(), 'kzds-kz-test-'));
after(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
const data = path.join(root, 'data'), demos = path.join(root, 'demos'), list = path.join(data, 'killzone-downloads.json');
for (const d of [data, demos]) mkdirSync(d);
process.env.KZDS_DATA_DIR = data;
process.env.KZDS_KZ_OFFLINE = '0';
const demo = (id: number) => path.join(demos, `match${id}.dem`);
const noted = () => JSON.parse(readFileSync(list, 'utf8')) as Record<string, string>;

const row = (id: number) => `<tr><td><a href="/stats/match/${id}">2026-12-05 23:46</a></td><td>de_dust2</td><td>16 - 10</td><td>made up</td><td><a href="/stats/match/${id}/demo/1">demo</a></td></tr>`;
let downloads = 0;
globalThis.fetch = (async (url: string) => {
  const id = /\/match\/(\d+)\/demo\//.exec(url)?.[1];
  if (!id) return new Response(`<table>${[1, 2, 3, 4].map(row).join('')}</table>`);
  downloads++;
  return new Response(`HLDEMO of match ${id}`, { headers: { 'Content-Disposition': `attachment; filename="match${id}.dem"` } });
}) as unknown as typeof fetch;
const kz = await import('../server/sources/killzone.ts');
kz.setKzDownloadDir(demos);
const onThisPc = async () => (await kz.listMatches('nyc')).filter((m) => m.localFile).map((m) => m.id);

test('two downloads that end while another program has the list open: both count at once, and no older one is lost', async (t) => {
  t.mock.method(console, 'warn', () => {});
  for (const id of [1, 2]) writeFileSync(demo(id), 'HLDEMO');
  const old = { 'nyc/1': demo(1), 'nyc/2': demo(2) };
  writeFileSync(list, JSON.stringify(old));
  const { readFile } = fs.promises;
  let held = true;
  fs.promises.readFile = ((f: string, ...a: []) => (held && f === list ? Promise.reject(Object.assign(new Error('EBUSY: resource busy or locked, open'), { code: 'EBUSY', syscall: 'open' })) : readFile(f, ...a))) as typeof readFile;
  t.after(() => { fs.promises.readFile = readFile; });

  const jobs = [3, 4].map((id) => kz.startDownload('nyc', id));
  for (let i = 0; i < 300 && jobs.some((j) => j.state !== 'done' && j.state !== 'error'); i++) await new Promise((r) => { setTimeout(r, 10); });
  assert.deepEqual(jobs.map((j) => [j.state, j.error, j.file]), [['done', null, demo(3)], ['done', null, demo(4)]]);
  assert.deepEqual([await onThisPc(), noted()], [[3, 4], old]);
  held = false;
  assert.deepEqual(await onThisPc(), [1, 2, 3, 4]);
  assert.deepEqual(noted(), { ...old, 'nyc/3': demo(3), 'nyc/4': demo(4) });
  assert.deepEqual((await kz.downloadedDemoFiles()).sort(), [1, 2, 3, 4].map(demo));
});

test('a demo that is on this PC is not downloaded once more, one that was deleted is', async () => {
  const again = async (id: number) => {
    const before = downloads, job = kz.startDownload('nyc', id);
    for (let i = 0; i < 300 && job.state !== 'done'; i++) await new Promise((r) => { setTimeout(r, 10); });
    assert.equal(job.file, demo(id));
    return downloads - before;
  };
  assert.equal(await again(3), 0);
  rmSync(demo(3));
  assert.deepEqual(await onThisPc(), [1, 2, 4]);
  assert.equal(await again(3), 1);
});
