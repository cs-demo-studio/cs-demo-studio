// Downloads from web sites with demos (server/sources/downloads.ts) and the list of what was downloaded. With
// a web server of this PC as the site: nothing here reaches the network.
//   node test/site-downloads.test.ts
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import fs, { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import type { SiteJob } from '../src/contract/sites.ts';
import { fakeSite, type Reply, zipOf } from './fake/site.ts';
import { tidy } from './tidy.ts';

const root = mkdtempSync(path.join(os.tmpdir(), 'kzds-downloads-test-'));
const data = path.join(root, 'data'), demos = path.join(root, 'demos'), list = path.join(data, 'killzone-downloads.json'), marks = path.join(data, 'kz-parts');
for (const d of [data, demos, marks]) mkdirSync(d);
process.env.KZDS_DATA_DIR = data;
process.env.KZDS_KZ_OFFLINE = '0';
const demo = (id: number) => path.join(demos, `match${id}.dem`);
/** The list of downloads on the disk, without what the site said about each. (Older versions read the list too.) */
const noted = () => Object.fromEntries(Object.entries(JSON.parse(readFileSync(list, 'utf8')) as Record<string, string>).filter(([k]) => !k.endsWith(' as listed')));

// what a program that was closed by force in the middle of a download left (no process has this number)
const left = path.join(demos, 'left.dem.zip.part'), foreign = path.join(demos, 'mine.txt');
for (const f of [left, foreign]) writeFileSync(f, 'x');
writeFileSync(path.join(marks, '99999999-nyc-1-1.json'), JSON.stringify({ parts: [left, foreign, 'relative.part'] }));

// kill-zone.net, played by this PC: twenty matches, each with its demo
const ids = Array.from({ length: 20 }, (_, i) => i + 1);
const row = (id: number) => `<tr><td><a href="/stats/match/${id}">2026-12-05 23:46</a></td><td>de_dust2</td><td>16 - 10</td><td>made up</td><td><a href="/stats/match/${id}/demo/1">demo</a></td></tr>`;
const site = await fakeSite({ '/stats/': `<table>${ids.map(row).join('')}</table>` });
for (const id of ids) site.pages[`/stats/match/${id}/demo/1`] = { headers: { 'Content-Disposition': `attachment; filename="match${id}.dem"` }, body: `HLDEMO of match ${id}` };
after(async () => { await site.close(); await tidy(root); });

const kz = await import('../server/sources/downloads.ts');
const sites = await import('../server/sources/sites.ts');
const { patience } = await import('../server/sources/web.ts');
Object.assign(sites.BUILT_IN[0], { url: `${site.url}/stats/`, local: '127.0.0.1' });
kz.setDownloadDir(demos);
const onThisPc = async () => { const all = await sites.listDemos('nyc'), files = await kz.localFiles('nyc', all.demos); return all.demos.filter((_, i) => files[i]).map((d) => Number(d.id)); };
const over = async (job: SiteJob): Promise<SiteJob> => { for (let i = 0; i < 1000 && job.state !== 'done' && job.state !== 'asks' && job.state !== 'error'; i++) await new Promise((r) => { setTimeout(r, 10); }); return job; };

test('two downloads that end while another program has the list open: both count at once, and no older one is lost', async (t) => {
  t.mock.method(console, 'warn', () => {});
  for (const id of [1, 2]) writeFileSync(demo(id), 'HLDEMO');
  // (a list as version 3.3 wrote it)
  const old = { 'nyc/1': demo(1), 'nyc/2': demo(2) };
  writeFileSync(list, JSON.stringify(old));
  const { readFile } = fs.promises;
  let held = true;
  fs.promises.readFile = ((f: string, ...a: []) => (held && f === list ? Promise.reject(Object.assign(new Error('EBUSY: resource busy or locked, open'), { code: 'EBUSY', syscall: 'open' })) : readFile(f, ...a))) as typeof readFile;
  t.after(() => { fs.promises.readFile = readFile; });

  const jobs = await Promise.all(['3', '4'].map((id) => over(kz.startDownload('nyc', id))));
  assert.deepEqual(jobs.map((j) => [j.state, j.error, j.file, j.others]), [['done', null, demo(3), 0], ['done', null, demo(4), 0]]);
  assert.deepEqual([await onThisPc(), noted()], [[3, 4], old]);
  held = false;
  assert.deepEqual(await onThisPc(), [1, 2, 3, 4]);
  assert.deepEqual(noted(), { ...old, 'nyc/3': demo(3), 'nyc/4': demo(4) });
  assert.deepEqual((await kz.downloadedDemoFiles()).sort(), [1, 2, 3, 4].map(demo));
});

test('what a download that was cut off left is deleted before the next one, and nothing else', () => {
  assert.deepEqual([existsSync(left), existsSync(foreign), readdirSync(marks)], [false, true, []]);
  rmSync(foreign);
});

test('a demo that is on this PC is not downloaded once more, one that was deleted is', async () => {
  const again = async (id: number) => {
    const before = site.asked.length, job = await over(kz.startDownload('nyc', String(id)));
    assert.equal(job.file, demo(id));
    return site.asked.length - before;
  };
  assert.equal(await again(3), 0);
  rmSync(demo(3));
  assert.deepEqual(await onThisPc(), [1, 2, 4]);
  assert.equal(await again(3), 1);
});

/** One download with `faults` in the file system; what came of it. */
async function withFaults(id: number, faults: Partial<Record<'mkdir' | 'rename', (path: string) => NodeJS.ErrnoException | null>>) {
  const real = { ...fs.promises };
  for (const name of ['mkdir', 'rename'] as const) {
    (fs.promises as unknown as Record<string, unknown>)[name] = (file: string, ...a: unknown[]) => {
      const err = faults[name]?.(file);
      return err ? Promise.reject(err) : (real[name] as (...x: unknown[]) => Promise<unknown>)(file, ...a);
    };
  }
  try {
    const job = await over(kz.startDownload('nyc', String(id)));
    return [job.state, job.error ?? job.file];
  } finally { Object.assign(fs.promises, { mkdir: real.mkdir, rename: real.rename }); }
}
const fault = (code: string, syscall: string) => Object.assign(new Error(`${code}: made up, ${syscall} 'x'`), { code, syscall });

test('a whole drive can be the download folder, although Windows refuses to make it', async () => {
  assert.deepEqual(await withFaults(5, { mkdir: (d) => (d === demos ? fault('EPERM', 'mkdir') : null) }), ['done', demo(5)]);
});

test('a virus scanner that looks at the new demo for a moment does not cost the download', async (t) => {
  let looks = 3;
  assert.deepEqual(await withFaults(6, { rename: (f) => (f.startsWith(demos) && looks-- > 0 ? fault('EPERM', 'rename') : null) }), ['done', demo(6)]);
});

test('a drive that is not connected or not ready is said in words, with what to do', async (t) => {
  t.mock.method(console, 'warn', () => {});
  kz.setDownloadDir(path.join(root, 'not there'));
  t.after(() => { kz.setDownloadDir(demos); });
  const where = path.join(root, 'not there'), elsewhere = 'Choose another download folder in Settings.';
  assert.deepEqual(await withFaults(7, { mkdir: (d) => (d === where ? fault('ENOENT', 'mkdir') : null) }), ['error', `${where} is not there. Is the drive connected? ${elsewhere}`]);
  assert.deepEqual(await withFaults(7, { mkdir: (d) => (d === where ? fault('UNKNOWN', 'mkdir') : null) }), ['error', `${where} cannot be reached. Is the drive connected? ${elsewhere}`]);
});

test('a file that is gone or blocked although the folder is there: the folder is not blamed', async (t) => {
  t.mock.method(console, 'warn', () => {});
  for (const code of ['ENOENT', 'UNKNOWN']) {
    assert.deepEqual(await withFaults(8, { rename: (f) => (f.startsWith(demos) ? fault(code, 'rename') : null) }), ['error', 'The downloaded file was removed or blocked, often by a virus scanner. Try again.'], code);
  }
});

test('Stop is heard while the download waits for one before it', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const { rename } = fs.promises, folder = mkdtempSync(path.join(root, 'turn-'));
  t.after(() => { fs.promises.rename = rename; });
  let held = 0;
  fs.promises.rename = (async (from: string, to: string) => { if (path.basename(to) === 'match14.dem') { held++; throw fault('EPERM', 'rename'); } await rename(from, to); }) as typeof rename;
  kz.setDownloadDir(folder);
  const first = kz.startDownload('nyc', '14');
  while (!held) await new Promise((r) => { setTimeout(r, 5); });
  const second = kz.startDownload('nyc', '15');
  while (second.state !== 'unpacking') await new Promise((r) => { setTimeout(r, 5); });
  await new Promise((r) => { setTimeout(r, 50); });
  const t0 = Date.now();
  assert.equal((await kz.stopDownload(second.id))!.error, 'Stopped.');
  assert.ok(Date.now() - t0 < 10_000, `${Date.now() - t0} ms`);
  await kz.stopDownload(first.id);
  assert.deepEqual(readdirSync(folder), []);
  kz.setDownloadDir(demos);
});

test('Stop is heard while another program holds the new demo', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const { rename } = fs.promises;
  t.after(() => { fs.promises.rename = rename; });
  let tries = 0;
  fs.promises.rename = (async (from: string, to: string) => { if (from.startsWith(demos)) { tries++; throw fault('EPERM', 'rename'); } await rename(from, to); }) as typeof rename;
  const job = kz.startDownload('nyc', '9'), t0 = Date.now();
  while (!tries) await new Promise((r) => { setTimeout(r, 10); });
  assert.equal(job.state, 'unpacking');
  const after = await kz.stopDownload(job.id);
  assert.deepEqual([after!.state, after!.error, after!.file], ['error', 'Stopped.', null]);
  assert.ok(Date.now() - t0 < 5_000, `${Date.now() - t0} ms`);
  assert.deepEqual(readdirSync(demos).filter((f) => f.startsWith('match9')), [], 'nothing of it stays');
});

// ------------------------------------------------------------------ what other sites send

let added = 0;
/** Puts these files on a list of demos and downloads them one after the other. What came of each: the names
 *  of the demos in the download folder, the error, or what the person is asked ("* " before the likeliest). */
type Came = string | { error: string } | { asks: string[] };
const question = (job: SiteJob): string[] => job.choices!.map((c, i) => `${job.likely && !i ? '* ' : ''}${c.name}`);
async function fromSite(files: Record<string, Reply>, o: { folder?: string } = {}): Promise<Came[]> {
  const at = `/list${++added}/`, dir = o.folder ?? mkdtempSync(path.join(root, 'folder-'));
  Object.assign(site.pages, Object.fromEntries(Object.entries(files).map(([k, v]) => [at + k, v])));
  site.pages[at] = Object.keys(files).filter((f) => !f.startsWith('_')).map((f) => `<li>de_nuke <a href="${at}${f}">${f}</a></li>`).join('');
  const found = await sites.lookAt(site.url + at);
  assert.ok('site' in found);
  await sites.addSite(found.site.id);
  kz.setDownloadDir(dir);
  const out: Came[] = [];
  for (const d of (await sites.listDemos(found.site.id)).demos) {
    const job = await over(kz.startDownload(found.site.id, d.id));
    out.push(job.error ? { error: job.error } : job.state === 'asks' ? { asks: question(job) } : path.basename(job.file!) + (job.others ? ` +${job.others}` : ''));
  }
  kz.setDownloadDir(demos);
  await sites.removeSite(found.site.id);
  while (kz.activeDownloadCount()) await new Promise((r) => { setTimeout(r, 5); });
  // nothing half-written stays, and every demo in the folder is a whole one
  assert.deepEqual([readdirSync(dir).filter((f) => !f.endsWith('.dem')), readdirSync(marks)], [[], []]);
  for (const f of readdirSync(dir)) assert.match(readFileSync(path.join(dir, f), 'latin1'), /^HLDEMO.*end$/);
  return out;
}
const DEM = (what: string) => `HLDEMO ${what} end`;

test('a zip, a demo as it is and a packed one, over a redirect and with every way to name a file', async () => {
  assert.deepEqual(await fromSite({
    'get.php?file=PUG_20261227-de_tuscan.dem.zip': { status: 302, headers: { Location: './_real/PUG_20261227-de_tuscan.dem.zip' } },
    '_real/PUG_20261227-de_tuscan.dem.zip': { headers: { 'Content-Type': 'application/zip' }, body: zipOf([['readme.txt', 'hello'], ['demos/PUG_20261227-de_tuscan.dem', DEM('a')]]) },
    'plain-de_nuke.dem': DEM('b'),
    // (a script that forgets to say what it sends)
    'dl.php?f=by-script.dem': DEM('c'),
    'dl.php?f=other.dem': { headers: { 'Content-Disposition': "attachment; filename=x.dem; filename*=UTF-8''f%C3%AFnal%20match.dem" }, body: DEM('d') },
    'night.dem.gz': { headers: { 'Content-Type': 'application/gzip' }, body: gzipSync(DEM('e')) },
    // (Apache likes to call the packing of the file one of the connection)
    'served.dem.gz': { headers: { 'Content-Encoding': 'x-gzip' }, body: gzipSync(DEM('f')) },
    'called-zip.dem.zip': DEM('g'),
    'get.php?n=8&f=v1.25-final.dem': { headers: { 'Content-Disposition': 'attachment; filename="cup v1.25"' }, body: DEM('h') },
  }), ['PUG_20261227-de_tuscan.dem', 'plain-de_nuke.dem', 'by-script.dem', 'fïnal match.dem', 'night.dem', 'served.dem', 'called-zip.dem', 'v1.25-final.dem']);
  assert.equal(site.headers['user-agent'], 'CS-Demo-Studio');
  assert.match(site.headers.referer!, /^http:\/\/127\.0\.0\.1:\d+\/list\d+\/$/);
  // a script that says no name: the file is called like its row, also with a date in it
  Object.assign(site.pages, { '/rows/': '<title>Demos</title><table><tr><td>27/12/2026</td><td>Red vs Blue</td><td>de_nuke</td><td><a href="get.php?id=5">Download</a></td></tr></table>', '/rows/get.php?id=5': DEM('row') });
  const rows = await sites.lookAt(`${site.url}/rows/`);
  assert.ok('site' in rows);
  await sites.addSite(rows.site.id);
  const job = await over(kz.startDownload(rows.site.id, (await sites.listDemos(rows.site.id)).demos[0].id));
  assert.equal(job.error ?? path.basename(job.file!), '27-12-2026 Red vs Blue de_nuke.dem');
  await sites.removeSite(rows.site.id);
});

test('a site that calls every file the same: each demo keeps its own, and the same one is there once', async () => {
  const folder = mkdtempSync(path.join(root, 'same-'));
  writeFileSync(path.join(folder, 'match.dem'), DEM('of the person'));
  assert.deepEqual(await fromSite({ 'a-de_nuke.zip': zipOf([['match.dem', DEM('one')]]), 'b-de_nuke.zip': zipOf([['match.dem', DEM('two')]]), 'c-de_nuke.zip': zipOf([['match.dem', DEM('one')]]) }, { folder }), ['match (2).dem', 'match (3).dem', 'match (2).dem']);
  assert.deepEqual(['match.dem', 'match (2).dem', 'match (3).dem'].map((f) => readFileSync(path.join(folder, f), 'utf8')), ['of the person', 'one', 'two'].map(DEM));
  assert.equal(readdirSync(folder).length, 3);
});

test('a demo that was deleted does not come back as another one with its name', async () => {
  const at = '/same/', folder = mkdtempSync(path.join(root, 'gone-'));
  site.pages[at] = '<li>de_nuke <a href="a.zip">demo a</a></li><li>de_train <a href="b.zip">demo b</a></li>';
  Object.assign(site.pages, { '/same/a.zip': zipOf([['match.dem', DEM('a')]]), '/same/b.zip': zipOf([['match.dem', DEM('b')]]) });
  const found = await sites.lookAt(site.url + at);
  assert.ok('site' in found);
  const { id } = found.site;
  await sites.addSite(id);
  kz.setDownloadDir(folder);
  const list = (await sites.listDemos(id)).demos, get = async (i: number) => { const f = (await over(kz.startDownload(id, list[i].id))).file!; return [path.basename(f), readFileSync(f, 'utf8')]; };
  const here = async () => (await kz.localFiles(id, list)).map((f) => f && path.basename(f));
  assert.deepEqual(await get(0), ['match.dem', DEM('a')]);
  rmSync(path.join(folder, 'match.dem'));
  assert.deepEqual([await get(1), await here()], [['match.dem', DEM('b')], [null, 'match.dem']]);
  assert.deepEqual([await get(0), await here()], [['match (2).dem', DEM('a')], ['match (2).dem', 'match.dem']]);
  kz.setDownloadDir(demos);
  await sites.removeSite(id);
});

test('a site that puts a new demo behind the same link: the new one is downloaded, the same one is not', async () => {
  const at = '/last/', folder = mkdtempSync(path.join(root, 'last-')), page = (date: string) => `<li>${date} <a href="last.dem">last demo</a></li>`;
  Object.assign(site.pages, { [at]: page('2026-12-01 20:00'), '/last/last.dem': DEM('one') });
  const found = await sites.lookAt(site.url + at);
  assert.ok('site' in found);
  const { id } = found.site;
  await sites.addSite(id);
  kz.setDownloadDir(folder);
  const get = async () => { const { demos } = await sites.listDemos(id, { refresh: true }), here = (await kz.localFiles(id, demos))[0], f = (await over(kz.startDownload(id, demos[0].id))).file!; return [here && path.basename(here), path.basename(f), readFileSync(f, 'utf8')]; };
  assert.deepEqual([await get(), await get()], [[null, 'last.dem', DEM('one')], ['last.dem', 'last.dem', DEM('one')]]);
  // a date that the list writes in another way, or leaves out, is no other demo
  for (const date of ['1 December 2026', 'Today, 20:00', '01.12.2026 20:00']) { site.pages[at] = page(date); assert.deepEqual(await get(), ['last.dem', 'last.dem', DEM('one')], date); }
  Object.assign(site.pages, { [at]: page('2026-12-01 21:00'), '/last/last.dem': DEM('two') });
  assert.deepEqual([await get(), await get()], [[null, 'last (2).dem', DEM('two')], ['last (2).dem', 'last (2).dem', DEM('two')]]);
  kz.setDownloadDir(demos);
  await sites.removeSite(id);
});

test('a demo by its own address: the one that is there now, not the one of last week', async () => {
  const folder = mkdtempSync(path.join(root, 'own-'));
  kz.setDownloadDir(folder);
  const get = async () => { const r = await sites.lookAt(`${site.url}/own/last.dem`); assert.ok('demo' in r); const j = await over(kz.startDownload(sites.LINK, r.demo.id)); return [path.basename(j.file!), readFileSync(j.file!, 'utf8')]; };
  site.pages['/own/last.dem'] = DEM('one');
  assert.deepEqual([await get(), await get()], [['last.dem', DEM('one')], ['last.dem', DEM('one')]]);
  site.pages['/own/last.dem'] = DEM('two, and longer');
  assert.deepEqual(await get(), ['last (2).dem', DEM('two, and longer')]);
  kz.setDownloadDir(demos);
});

test('a link with a signature that is new at every visit: the demo stays on this PC', async () => {
  let visit = 0;
  const at = '/signed/';
  site.pages[at] = (_req, res) => { visit++; res.end(['a', 'b'].map((n) => `<li><a href="/s3/${n}.dem?X-Amz-Date=2026122${visit}&X-Amz-Signature=${visit}">${n}</a></li>`).join('')); };
  const found = await sites.lookAt(site.url + at);
  assert.ok('site' in found);
  const { id } = found.site;
  await sites.addSite(id);
  const [a] = (await sites.listDemos(id)).demos;
  site.pages[new URL(a.url).pathname + new URL(a.url).search] = DEM('a');
  await over(kz.startDownload(id, a.id));
  assert.deepEqual((await kz.localFiles(id, (await sites.listDemos(id, { refresh: true })).demos)).map((f) => f && path.basename(f)), ['a.dem', null]);
  await sites.removeSite(id);
});

test('several demos in one zip are all unpacked, and names that lead out of the folder do not', async () => {
  const folder = mkdtempSync(path.join(root, 'many-'));
  assert.deepEqual(await fromSite({
    'cup.dem.zip': zipOf([['cup/map1-de_nuke.dem', DEM('1')], ['__MACOSX/cup/._map1-de_nuke.dem', 'junk'], ['cup/map2-de_train.dem', DEM('2')], ['cup/screenshot.jpg', 'x']]),
    'bad.dem.zip': zipOf([['../../out.dem', DEM('3')], ['C:\\Windows\\con.dem', DEM('4')], ['a<b>:c?.dem', DEM('5')], [`${'long'.repeat(80)}.dem`, DEM('6')]]),
  }, { folder }), ['map1-de_nuke.dem +1', 'out.dem +3']);
  // (the download folder is another one by now: they are still listed)
  assert.deepEqual((await kz.downloadedDemoFiles()).filter((f) => f.startsWith(folder)).length, 6);
  assert.deepEqual(await fromSite({ 'hundreds.dem.zip': zipOf(Array.from({ length: 101 }, (_, i) => [`${i}.dem`, DEM('x')])) }), [{ error: 'The zip file from the site holds 101 demos. The program takes 100 at most.' }]);
  assert.deepEqual(readdirSync(folder).sort(), ['_con.dem', 'a_b__c_.dem', `${'long'.repeat(45)}.dem`, 'map1-de_nuke.dem', 'map2-de_train.dem', 'out.dem']);
});

test('a name made to keep the program busy does not', async () => {
  const zip = zipOf(Array.from({ length: 20 }, (_, i) => [`${'.'.repeat(60_000)}a${i}.dem`, DEM('x')] as [string, string]));
  let last = performance.now(), worst = 0;
  const watch = setInterval(() => { worst = Math.max(worst, performance.now() - last); last = performance.now(); }, 5);
  await fromSite({ 'dots.dem.zip': zip });
  clearInterval(watch);
  assert.ok(worst < 1_000, `stood still for ${Math.round(worst)} ms`);
});

test('a link to a page about the demo: the demo on it with its name, and nothing by itself where that is missing', async () => {
  const link = (f: string) => `<!-- header --><title>x</title><a href="${f}">Download</a>`;
  assert.deepEqual(await fromSite({ 'one.php?f=one.dem': link('_file/one.dem'), '_file/one.dem': DEM('1'), 'two.php?f=two.dem': `${link('_file/one.dem')}<a href="_file/b.dem">b</a>`, 'none.php?f=none.dem': '<html>Please sign in', 'round.php?f=round.dem': link('_again.php?f=round.dem'), '_again.php?f=round.dem': link('_file/one.dem') }),
    ['one.dem', { asks: ['one', 'b'] }, ...['none', 'round'].map(() => ({ error: `${site.host} sent a web page instead of a demo. Download the demo with your web browser, unpack it, and drop the .dem on this window.` }))]);
});

test('the page about a match: its "Download" is found wherever it stands, and nothing else is opened', async () => {
  const page = (...links: [string, string][]) => `<title>Rapid vs Nexus</title><h1>Rapid vs Nexus</h1><p>de_nuke, 27.12.2026, 16:12</p><div>${links.map(([href, text]) => `<a href="${href}">${text}</a>`).join(' ')}</div><p>Discuss it in the forum.</p>`;
  let id = 700;
  /** "#" is the number of the match. */
  const open = async (match: string, file?: string) => {
    const its = (s: string) => s.replaceAll('#', String(id));
    id++;
    Object.assign(site.pages, { '/hltv/': its('<title>HLTV</title><h1>HLTV matches</h1><li>27.12.2026 de_nuke <a href="/hltv/#">Rapid vs Nexus</a></li>'), [its('/hltv/#')]: its(match), ...(file ? { [its(file)]: DEM(file) } : {}) });
    const found = await sites.lookAt(`${site.url}/hltv/`);
    assert.ok('site' in found);
    await sites.addSite(found.site.id);
    const { demos: [d] } = await sites.listDemos(found.site.id);
    site.asked = [];
    const j = await over(kz.startDownload(found.site.id, d.id));
    await sites.removeSite(found.site.id);
    return [j.error ? 'no' : j.state === 'asks' ? question(j).join(', ') : readFileSync(j.file!, 'utf8'), ...site.asked.slice(1).map((a) => a.replaceAll(String(id), '#'))];
  };
  for (const [href, text] of [['/hltv/#/download', 'Download'], ['/get.php?id=512', 'Скачать демо (25 MB)'], ['/get.php?id=512', '<img src="d.png" alt="Download">'], ['/download/rapid-cup-final/', 'Download'], ['/hltv/#/demo', 'HLTV demo']]) assert.deepEqual(await open(page([href, text], ['/hltv/#/players', 'Players'], ['/forum/7', 'Forum']), href), [DEM(href), href], text);
  assert.deepEqual(await open(page(['/get.php?id=11', 'Download'], ['/get.php?id=#', 'Download']), '/get.php?id=#'), [DEM('/get.php?id=#'), '/get.php?id=#'], 'the one with the number of the match');
  assert.deepEqual(await open(page(['/get.php?id=11', 'Download'], ['/get.php?id=12', 'Download part 2'])), ['* Rapid vs Nexus: Download, Rapid vs Nexus: Download part 2'], 'nobody knows which one');
  assert.deepEqual(await open('<title>x</title><p>This match was deleted.</p><p>Newest: <a href="/get.php?id=99">Download</a></p>'), ['x: Newest'], 'another demo');
  // the download is a button of a form, and beside it stands something that nobody should click for a person
  for (const [href, text] of [['/hltv/#/melden', 'Melden'], ['/hltv/#/finish', 'Finish'], ['/hltv/#/ta-bort', 'Ta bort'], ['/hltv/#/melden', 'Download melden'], ['/hltv/#/flag', '<i class="flag"></i>'], ['/hltv.php?finish=#', 'Finish'], ['/hltv.php?a=5&id=#', ''], ['/hltv/#/xyzzy', 'Demo'], ['/hltv/finish/HLTV-2612272105-de_nuke.dem', 'Finish'], ['/hltv.php?x=HLTV-2612272105-de_nuke.dem', '<i></i>']]) assert.deepEqual(await open(page([href, text])), ['no'], `${href} ${text}`);
  assert.deepEqual(await open(`${page()}<script>fetch("/api/finish/HLTV-2612272105-de_nuke.dem")</script>`), ['no']);
});

test('the page about a match is read in its own letters, and a file that was only guessed must be of the map that the list says', async () => {
  const recorded = (map: string) => { const b = Buffer.alloc(300); b.write('HLDEMO', 0, 'latin1'); b.write(map, 16, 'latin1'); return b; };
  let id = 900;
  const open = async (page: string | Buffer, body: Buffer, type = 'text/html; charset=utf-8') => {
    id++;
    Object.assign(site.pages, { '/cup/': `<title>Demos</title><li>27.12.2026 de_nuke <a href="/cup/${id}">Rapid vs Nexus</a></li>`, [`/cup/${id}`]: { headers: { 'Content-Type': type }, body: page }, '/get.php?id=5': body });
    const found = await sites.lookAt(`${site.url}/cup/`);
    assert.ok('site' in found);
    await sites.addSite(found.site.id);
    const j = await over(kz.startDownload(found.site.id, (await sites.listDemos(found.site.id)).demos[0].id));
    await sites.removeSite(found.site.id);
    return j.error ?? readFileSync(j.file!).toString('latin1', 16, 24).replace(/\0.*/s, '');
  };
  const page = (word: string) => `<title>Rapid vs Nexus</title><h1>Rapid vs Nexus</h1><p>de_nuke, 27.12.2026</p><p><a href="/get.php?id=5">${word}</a></p>`;
  assert.equal(await open(page('Download'), recorded('de_nuke')), 'de_nuke');
  assert.match(await open(page('Download'), recorded('de_train')), /^The page about this demo has another one, on de_train\. /);
  // (what is no whole demo, or says nothing that can be a map, is left to the program that opens it)
  assert.equal(await open(page('Download'), recorded('')), '');
  // "\u0421\u043a\u0430\u0447\u0430\u0442\u044c" in windows-1251, which the page says itself, and "\u0130ndir" in iso-8859-9, which only its server says
  const cyrillic = Buffer.concat([Buffer.from('<meta http-equiv="Content-Type" content="text/html; charset=windows-1251">'), Buffer.from(page('#').split('#')[0]), Buffer.from([0xd1, 0xea, 0xe0, 0xf7, 0xe0, 0xf2, 0xfc]), Buffer.from(page('#').split('#')[1])]);
  assert.equal(await open(cyrillic, recorded('de_nuke'), 'text/html'), 'de_nuke');
  assert.equal(await open(Buffer.from(page('\u00ddndir'), 'latin1'), recorded('de_nuke'), 'text/html; charset=iso-8859-9'), 'de_nuke');
});

test('the page has several downloads: the person picks one, and nothing else is fetched', async () => {
  const demoOf = (map: string) => { const b = Buffer.alloc(300); b.write('HLDEMO', 0, 'latin1'); b.write(map, 16, 'latin1'); return b; };
  const row = (id: number, ...cells: string[]) => `<tr>${cells.map((c) => `<td>${c}</td>`).join('')}<td><a href="/pick/${id}">Download</a></td></tr>`;
  Object.assign(site.pages, {
    '/cups/': '<title>Demos</title><li>27.12.2026 de_nuke <a href="/cups/170">Rapid vs Nexus</a></li><li>26.12.2026 de_train <a href="/cups/169">Kings vs Orbit</a></li>',
    '/cups/170': `<title>Rapid vs Nexus</title><h1>Rapid vs Nexus</h1><p>27.12.2026</p><table>${row(1, 'Part 1', '45 MB')}${row(2, 'Part 2', '38 MB')}${row(3, 'Part 3', '12 MB')}</table>`,
    '/pick/1': demoOf('de_nuke'), '/pick/2': demoOf('de_train'), '/pick/3': '<title>Rapid vs Nexus</title><h1>Rapid vs Nexus</h1><p>Map 3, de_dust2</p><p><a href="/part/4">Download part 1</a></p><p><a href="/part/5">Download part 2</a></p>', '/part/5': demoOf('de_dust2'),
  });
  const found = await sites.lookAt(`${site.url}/cups/`);
  assert.ok('site' in found);
  const dir = mkdtempSync(path.join(root, 'folder-')), id = found.site.id;
  await sites.addSite(id);
  kz.setDownloadDir(dir);
  const [match, other] = (await sites.listDemos(id)).demos;
  site.asked = [];
  const asked = await over(kz.startDownload(id, match.id));
  assert.deepEqual([asked.state, asked.error, asked.file, asked.likely], ['asks', null, null, true]);
  assert.deepEqual(asked.choices!.map((c) => [c.name, c.map, Math.round(c.size / 1024 / 1024)]), [['Rapid vs Nexus: Part 1', '', 45], ['Rapid vs Nexus: Part 2', '', 38], ['Rapid vs Nexus: Part 3', '', 12]]);
  while (kz.activeDownloadCount()) await new Promise((r) => { setTimeout(r, 5); });
  assert.deepEqual([site.asked, readdirSync(dir), readdirSync(marks)], [['/cups/170'], [], []]);
  // the person takes the second one, although it is on another map; the site hears where the link stands
  const second = await over(kz.startDownload(id, match.id, { job: asked.id, n: 1 }));
  assert.deepEqual([second.state, readFileSync(second.file!).toString('latin1', 16, 24), site.asked.slice(1), site.headers.referer], ['done', 'de_train', ['/pick/2'], `${site.url}/cups/170`]);
  // The row is not tied to that pick: it asks again. A demo that was picked before is there without another download.
  assert.deepEqual([await kz.localFiles(id, [match]), (await kz.downloadedDemoFiles()).includes(second.file!)], [[null], true]);
  site.asked = [];
  const twice = await over(kz.startDownload(id, match.id)), again = await over(kz.startDownload(id, match.id, { job: twice.id, n: 1 }));
  assert.deepEqual([twice.state, again.state, again.file, site.asked], ['asks', 'done', second.file, ['/cups/170']]);
  // a link can lead to one more page
  const third = await over(kz.startDownload(id, match.id, { job: asked.id, n: 2 }));
  assert.deepEqual([third.state, question(third)], ['asks', ['* Rapid vs Nexus: Download part 1', 'Rapid vs Nexus: Download part 2']]);
  assert.equal(readFileSync((await over(kz.startDownload(id, match.id, { job: third.id, n: 1 }))).file!).toString('latin1', 16, 24), 'de_dust2');
  // only what that page had can be fetched, and only for that demo
  for (const [d, answer] of [[match, { job: asked.id, n: 3 }], [match, { job: asked.id, n: -1 }], [match, { job: asked.id, n: NaN }], [match, { job: 'd9999', n: 0 }], [match, { job: second.id, n: 0 }], [other, { job: asked.id, n: 0 }]] as const) assert.throws(() => kz.startDownload(id, d.id, answer), /Download the demo once more/);
  kz.setDownloadDir(demos);
  await sites.removeSite(id);
});

test('a dead link that leads to the front page or a page of its own does not bring another demo', async () => {
  const latest = '<title>x</title><a href="/files/latest-de_inferno.dem">Latest demo</a>', no = { error: `${site.host} sent a web page instead of a demo. Download the demo with your web browser, unpack it, and drop the .dem on this window.` };
  Object.assign(site.pages, { '/': latest, '/files/latest-de_inferno.dem': DEM('latest') });
  assert.deepEqual(await fromSite({ 'old-de_nuke.dem': { status: 302, headers: { Location: '/' } }, 'soft-de_nuke.dem': latest, 'get.php?file=lost.dem': { status: 302, headers: { Location: '/index.php' } } }), [no, no, { error: `${site.host} has no demo file for lost.` }]);
  site.pages['/index.php'] = latest;
  assert.deepEqual(await fromSite({ 'get.php?file=lost.dem': { status: 302, headers: { Location: '/index.php' } } }), [no]);
  // "deleted" is said on a page, and the newest demo stands below it; every match shows the newest demo
  site.pages['/files/pug-de_inferno.dem'] = DEM('newest');
  const newest = (text: string) => `<title>x</title>${text} <a href="/files/pug-de_inferno.dem">pug-de_inferno.dem</a>`;
  assert.deepEqual(await fromSite({ 'dl.php?f=cup-de_nuke.dem': newest('Sorry, this file was deleted. Newest demo:') }), [{ asks: ['pug-de_inferno'] }]);
  const matches = async (row: string, page: string) => {
    Object.assign(site.pages, { '/matches/': `<li>${row} <a href="/match/7">demo</a></li>`, '/match/7': page });
    const found = await sites.lookAt(`${site.url}/matches/`);
    assert.ok('site' in found);
    await sites.addSite(found.site.id);
    const j = await over(kz.startDownload(found.site.id, (await sites.listDemos(found.site.id)).demos[0].id));
    await sites.removeSite(found.site.id);
    return j.error ? 'no' : j.state === 'asks' ? question(j).join() : readFileSync(j.file!, 'utf8');
  };
  assert.equal(await matches('01.11.2026 de_nuke', newest('')), 'pug-de_inferno', 'another map');
  site.pages['/files/2026-12-27-de_nuke.dem'] = DEM('the match');
  const own = '<title>x</title><a href="/files/2026-12-27-de_nuke.dem">demo</a>';
  assert.equal(await matches('27.12.2026 de_nuke', own), DEM('the match'));
  // the same map on another day: the program does not take it by itself, and marks it when it can be the one (a post is written after the match)
  for (const [day, can] of [['01.11.', false], ['25.12.', false], ['26.12.', true], ['28.12.', true], ['29.12.', true], ['31.12.', false]] as [string, boolean][]) assert.equal(await matches(`${day}2026 de_nuke`, own), `${can ? '* ' : ''}2026-12-27-de_nuke`, day);
  // the same with a time of day on both sides (the clocks of a site and of its server can differ)
  rmSync(path.join(demos, '2026-12-27-de_nuke.dem'));
  site.pages['/files/pug_20261227_2105-de_nuke.dem'] = DEM('the pug');
  const pug = '<title>x</title>The demo: <a href="/files/pug_20261227_2105-de_nuke.dem">pug_20261227_2105-de_nuke.dem</a>';
  for (const [row, said] of [['2026-12-27 21:05', DEM('the pug')], ['2026-12-27 21:12', DEM('the pug')], ['2026-12-28 03:05', '* '], ['2026-12-28 19:30', '* '], ['2026-12-27 20:05', '* '], ['2026-12-31 22:00', ''], ['2026-12-26 19:00', ''], ['2026-12-27 04:00', '']]) assert.equal(await matches(`${row} de_nuke`, pug), said.length > 2 ? said : `${said}pug_20261227_2105-de_nuke`, row);
  // the page of a file host has other files too: the one with the name is meant
  assert.deepEqual(await fromSite({ 'share.php?file=mine.dem': `${latest}<a href="_d/mine.dem">Download</a>`, '_d/mine.dem': DEM('mine') }), ['mine.dem']);
});

test('a script that prints something behind the demo, and one that does not say how long it is', async () => {
  const demo = DEM('x').repeat(3000);
  for (const [name, close] of [['a', true], ['b', false]] as [string, boolean][]) {
    assert.deepEqual(await fromSite({ [`${name}.dem`]: (_req, res) => { res.socket!.write(`HTTP/1.1 200 OK\r\nContent-Length: ${demo.length}\r\n${close ? 'Connection: close\r\n' : ''}\r\n${demo}\n</body>\n</html>\n`); if (close) res.socket!.end(); } }), [`${name}.dem`]);
  }
  // typed by its address: nobody can tell whether it is still the same demo, so it is downloaded again
  const folder = mkdtempSync(path.join(root, 'unsaid-'));
  kz.setDownloadDir(folder);
  const get = async (what: string) => { site.pages['/live'] = (_req, res) => { res.writeHead(200, { 'Content-Disposition': 'attachment; filename="live.dem"' }); res.write(DEM(what)); res.end(); }; const r = await sites.lookAt(`${site.url}/live`); assert.ok('demo' in r); const j = await over(kz.startDownload(sites.LINK, r.demo.id)); return [path.basename(j.file!), j.made.length]; };
  assert.deepEqual([await get('one'), await get('one'), await get('two')], [['live.dem', 1], ['live.dem', 0], ['live (2).dem', 1]]);
  kz.setDownloadDir(demos);
});

test('what is no demo is said in words, and nothing of it stays', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const good = zipOf([['a.dem', DEM('a').repeat(50)]]), bad = Buffer.from(good), by = 'Download the demo with your web browser, unpack it, and drop the .dem on this window.';
  bad[45] ^= 0xff;
  const cases: Record<string, [Reply, string]> = {
    'gone.dem': [{ status: 404 }, `${site.host} has no demo file for gone.`],
    'shut.dem': [{ status: 403 }, `${site.host} does not let programs in (HTTP 403). ${by}`],
    'broken.dem': [{ status: 503 }, `${site.host} answered with an error (HTTP 503). Try again later.`],
    'empty.dem': ['', `${site.host} sent an empty file. Try again later.`],
    'rar.dem.rar': [Buffer.from('Rar!\x1a\x07...'), `${site.host} sent a file that the program cannot unpack. ${by}`],
    'text.dem': ['not a demo', `${site.host} sent something that is neither a zip file nor a demo.`],
    'cs2.dem': [Buffer.from('PBDEMS2\0...'), 'This is a demo of a newer Counter-Strike (Source, CS:GO or CS2). The program opens demos of Counter-Strike 1.6.'],
    'cs2.dem.zip': [zipOf([['a.dem', 'HL2DEMO\0...']]), 'This is a demo of a newer Counter-Strike (Source, CS:GO or CS2). The program opens demos of Counter-Strike 1.6.'],
    'nothing.dem.zip': [zipOf([['readme.txt', 'hello']]), 'The zip file from the site holds no demo.'],
    'locked.dem.zip': [zipOf([['a.dem', DEM('a')]], 1), 'The zip file is locked with a password.'],
    'damaged.dem.zip': [bad, 'The downloaded zip file is damaged. Try again.'],
    'cut.dem.zip': [good.subarray(0, good.length - 30), 'The downloaded zip file is damaged. Try again.'],
    'demos.dem.gz': [gzipSync('demos/a.dem and more of a tar file'), `${site.host} sent something that is neither a zip file nor a demo.`],
    'called.dem.zip': [zipOf([['a.dem', 'not a demo']]), 'The zip file from the site holds no demo.'],
    'switch.dem': [(_req, res) => { res.socket!.end('HTTP/1.1 101 Switching Protocols\r\nUpgrade: x\r\nConnection: Upgrade\r\n\r\n'); }, 'The download was interrupted. Try again.'],
    'packed.dem.gz': [gzipSync(DEM('a')).subarray(0, 20), 'The downloaded zip file is damaged. Try again.'],
    'huge.dem': [(_req, res) => { res.writeHead(200, { 'Content-Length': String(2 ** 31) }); res.write('HLDEMO'); }, 'The demo file on the site is too big to be a match demo.'],
    'no-length.dem': [(_req, res) => { res.writeHead(200, { Connection: 'close' }); res.write(DEM('x').repeat(2000)); setTimeout(() => res.socket!.resetAndDestroy(), 40); }, 'The download was interrupted. Try again.'],
    // (what zlib says about these comes when nobody listens yet)
    'packed-empty.dem': [{ headers: { 'Content-Encoding': 'gzip' }, body: '' }, 'The downloaded zip file is damaged. Try again.'],
    'packed-cut.dem': [{ headers: { 'Content-Encoding': 'gzip' }, body: gzipSync(DEM('x')).subarray(0, 14) }, 'The downloaded zip file is damaged. Try again.'],
    'half.dem': [(_req, res) => { res.writeHead(200, { 'Content-Length': '1000' }); res.write('HLDEMO'); setTimeout(() => res.destroy(), 30); }, 'The download was interrupted. Try again.'],
  };
  assert.deepEqual(await fromSite(Object.fromEntries(Object.entries(cases).map(([f, [r]]) => [f, r]))), Object.values(cases).map(([, error]) => ({ error })));
});

test('the files lie on another host: it is the one that is named, and no address with a key in it gets into the log', async (t) => {
  const log: string[] = [];
  t.mock.method(console, 'warn', (...a: unknown[]) => { log.push(a.join(' ')); });
  const files = await fakeSite({ '/a.dem': { status: 403 }, '/b.dem': '<p>Sold</p>' }), gone = await fakeSite({});
  await gone.close();
  const at = '/keys/demos.php?key=SECRET', links = [`${files.url}/a.dem`, `${files.url}/b.dem`, `${gone.url}/get.php?pass=SECRET&file=cup-de_nuke.dem`];
  site.pages[at] = links.map((l) => `<li>de_nuke <a href="${l}">Download</a></li>`).join('');
  const found = await sites.lookAt(site.url + at);
  assert.ok('site' in found);
  await sites.addSite(found.site.id);
  const said: (string | null)[] = [];
  for (const d of (await sites.listDemos(found.site.id)).demos) said.push((await over(kz.startDownload(found.site.id, d.id))).error);
  await sites.removeSite(found.site.id);
  await files.close();
  const by = 'Download the demo with your web browser, unpack it, and drop the .dem on this window.';
  assert.deepEqual(said, [`${files.host} does not let programs in (HTTP 403). ${by}`, `${files.host} sent a web page instead of a demo. ${by}`, `${gone.host} could not be reached. Check your internet connection.`]);
  assert.equal(log.length, 1);
  assert.match(log[0], /^\[sites\] download of cup-de_nuke from 127\.0\.0\.1:\d+ failed: /);
  assert.ok(!log[0].includes('SECRET'), log[0]);
});

test('a site that stops sending is not waited for without end', async (t) => {
  t.after(() => { Object.assign(patience, { answer: 20_000, stall: 30_000 }); });
  Object.assign(patience, { answer: 200, stall: 200 });
  assert.deepEqual(await fromSite({ 'silent.dem': () => {}, 'stalls.dem': (_req, res) => { res.writeHead(200); res.write('HLDEMO'); } }), [
    { error: `${site.host} did not answer. Check your internet connection and try again.` },
    { error: `The download stopped: ${site.host} sent nothing for 0.2 seconds. Try again.` },
  ]);
});

test('a demo that the site does not list is not downloaded, whatever the page asks for', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const asked = site.asked.length;
  assert.equal((await over(kz.startDownload('nyc', `${site.url}/stats/match/1/demo/1`))).error, 'kill-zone.net does not list this demo any more. Press Refresh.');
  assert.equal((await over(kz.startDownload('nowhere', 'x'))).error, 'This site is not in the list any more.');
  assert.equal(site.asked.length, asked);
});

test('Stop ends a download on its way, and quitting ends them all', async () => {
  const sending: Reply = (_req, res) => { res.writeHead(200, { 'Content-Length': '1000000' }); res.write('HLDEMO'); };
  Object.assign(site.pages, { '/stats/match/11/demo/1': sending, '/stats/match/12/demo/1': sending, '/stats/match/13/demo/1': sending });
  const jobs = ['11', '12', '13'].map((id) => kz.startDownload('nyc', id));
  assert.equal(kz.startDownload('nyc', '11'), jobs[0], 'the same download, not a second one');
  const parts = () => readdirSync(demos).filter((f) => f.endsWith('.part'));
  for (let i = 0; i < 500 && (jobs.some((j) => !j.received) || parts().length < 3); i++) await new Promise((r) => { setTimeout(r, 10); });
  assert.deepEqual([kz.activeDownloadCount(), jobs[0].total, parts().length], [3, 1000000, 3]);
  assert.deepEqual([(await kz.stopDownload(jobs[0].id))!.error, kz.activeDownloadCount()], ['Stopped.', 2]);
  assert.equal(await kz.stopAllDownloads(), 2);
  assert.deepEqual([jobs.map((j) => j.error), kz.activeDownloadCount(), parts(), readdirSync(marks)], [['Stopped.', 'Stopped.', 'Stopped.'], 0, [], []]);
  assert.equal(await kz.stopDownload('none'), null);
});
