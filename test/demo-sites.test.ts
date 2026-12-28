// The web sites with demos (server/sources/sites.ts) and what the page asks for them (routes.ts): which
// there are, adding and removing one, and reading a list page by page. With a web server of this PC as the
// site: nothing here reaches the network.
//   node test/demo-sites.test.ts
import assert from 'node:assert/strict';
import dns from 'node:dns';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, beforeEach, test } from 'node:test';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { SiteList } from '../src/contract/sites.ts';
import { fakeSite, zipOf } from './fake/site.ts';
import { tidy } from './tidy.ts';

const data = mkdtempSync(path.join(os.tmpdir(), 'kzds-sites-test-')), file = path.join(data, 'demo-sites.json');
process.env.KZDS_DATA_DIR = data;
process.env.KZDS_KZ_OFFLINE = '0';
const sites = await import('../server/sources/sites.ts');
const { ask, patience } = await import('../server/sources/web.ts');
const { handleApi } = await import('../server/api.ts');

const list = (from: number, to: number, more = '') => `<table>${Array.from({ length: to - from }, (_, i) => `<tr><td>de_nuke</td><td>2026-12-01</td><td><a href="/files/m${from + i}.dem.zip">m${from + i}</a></td></tr>`).join('')}</table>${more}`;
const site = await fakeSite({});
after(async () => { await site.close(); await tidy(data); });
const names = async () => (await sites.allSites()).map((s) => s.name);
const start = structuredClone(sites.BUILT_IN);
beforeEach(async () => {
  site.pages = {};
  site.asked = [];
  Object.assign(sites.BUILT_IN, structuredClone(start));
  for (const s of await sites.allSites()) if (!start.some((b) => b.id === s.id)) await sites.removeSite(s.id);
  rmSync(file, { force: true });
});
const fails = async (p: Promise<unknown>): Promise<string> => { try { await p; } catch (err) { return (err as Error).message; } return assert.fail('it did not fail'); };

test('the program comes with two sites and asks none of them by itself', async () => {
  assert.deepEqual((await sites.allSites()).map(({ id, name, url, matches }) => [id, name, url, matches]), [
    ['nyc', 'kill-zone.net', 'https://nyc.kill-zone.net/stats/', true], ['the10man.net', 'the10man.net', 'https://the10man.net/demos/', false],
  ]);
  assert.equal(existsSync(file), false);
});

test('a site is added by its front page: the page with the demos is found, and nothing is added before', async () => {
  site.pages = { '/': '<a href="/forum">Forum</a><a href="/downloads">Files</a><a href="/hltv">HLTV demos</a>', '/downloads': '<a href="/anticheat.zip">x</a>', '/hltv': { status: 301, headers: { Location: '/hltv/' } }, '/hltv/': list(0, 3) };
  // (without "http://": the site has no https)
  const found = await sites.lookAt(` ${site.host} `);
  assert.ok('site' in found);
  assert.deepEqual([found.site.url, found.site.name, found.site.matches], [`${site.url}/hltv/`, site.host, false]);
  assert.deepEqual(await names(), ['kill-zone.net', 'the10man.net']);
  await sites.addSite(found.site.id);
  assert.deepEqual(await names(), ['kill-zone.net', 'the10man.net', site.host]);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { [found.site.id]: { url: `${site.url}/hltv/`, matches: false, local: true } });
  // the list was read a moment ago: it is there without another request
  site.asked = [];
  assert.deepEqual((await sites.listDemos(found.site.id)).demos.map((d) => [d.name, d.map, d.url, d.page]), [0, 1, 2].map((i) => [`m${i}`, 'de_nuke', `${site.url}/files/m${i}.dem.zip`, `${site.url}/hltv/`]));
  assert.deepEqual(site.asked, []);
  await sites.removeSite(found.site.id);
  assert.deepEqual([await names(), JSON.parse(readFileSync(file, 'utf8'))], [['kill-zone.net', 'the10man.net'], {}]);
  assert.equal(await fails(sites.listDemos(found.site.id)), 'This site is not in the list any more.');
  assert.equal(await fails(sites.addSite('somewhere')), 'Look at the site first.');
});

test('a front page that only links to pages about demos: the page with the files wins', async () => {
  site.pages = { '/': '<a href="/demos/?q=a.dem.zip&recap=1">Recap</a> <a href="/demos/">Demos</a>', '/demos/': list(0, 2), '/demos/?q=a.dem.zip&recap=1': '<p>recap</p>' };
  const found = await sites.lookAt(`${site.url}/`);
  assert.ok('site' in found && found.site.url === `${site.url}/demos/`);
  // there is no better one: then these
  site.pages = { '/': '<table><tr><td>de_nuke</td><td><a href="/demo/12">demo</a></td></tr></table>' };
  const only = await sites.lookAt(`${site.url}/`);
  assert.ok('site' in only && only.site.url === `${site.url}/`);
});

test('the sites of the program are known by their name, and come back after they were removed', async () => {
  Object.assign(sites.BUILT_IN[0], { url: 'https://nyc.kz.test/stats/' });
  Object.assign(sites.BUILT_IN[1], { url: 'https://ten.test/demos/' });
  for (const [typed, id] of [['kz.test', 'nyc'], ['http://NYC.kz.test/stats', 'nyc'], ['www.ten.test/', 'the10man.net'], ['https://ten.test/demos/#top', 'the10man.net']]) {
    await sites.removeSite(id);
    assert.equal((await names()).length, 1, typed);
    const found = await sites.lookAt(typed);
    assert.ok('site' in found && found.site.id === id, typed);
    await sites.addSite(id);
    assert.equal((await names()).length, 2, typed);
  }
  assert.deepEqual(site.asked, []);
});

test('the address of a demo: nothing is added, and the demo has the name of its file', async () => {
  site.pages = { '/get.php?file=cup-de_nuke.dem.zip': { headers: { 'Content-Type': 'text/html' }, body: zipOf([['a.dem', 'HLDEMO']]) }, '/raw/final%20match.dem': Buffer.from('HLDEMO...') };
  for (const [at, name] of [['/get.php?file=cup-de_nuke.dem.zip', 'cup-de_nuke'], ['/raw/final%20match.dem', 'final match']]) {
    const found = await sites.lookAt(site.url + at);
    assert.ok('demo' in found);
    assert.deepEqual([found.demo.name, found.demo.url], [name, site.url + at]);
    assert.equal((await sites.findDemo(sites.LINK, found.demo.id, new AbortController().signal)).demo, found.demo);
  }
  assert.deepEqual(await names(), ['kill-zone.net', 'the10man.net']);
});

test('what does not work is said in words', async (t) => {
  site.pages = { '/': 'nothing here', '/shut': { status: 403 }, '/gone': { status: 404 }, '/broken': { status: 500 }, '/in': { status: 401 }, '/round': { status: 302, headers: { Location: '/round' } }, '/to-a-file': { status: 302, headers: { Location: 'ftp://site.test/' } } };
  const look = (at: string) => fails(sites.lookAt(at)), byHand = 'Download the demo with your web browser, unpack it, and drop the .dem on this window.';
  assert.equal(await look(`${site.url}/`), `No demos were found on ${site.host}. Try the address of the page that has the links to the demos.`);
  assert.equal(await look(`${site.url}/shut`), `${site.host} does not let programs in (HTTP 403). ${byHand}`);
  assert.equal(await look(`${site.url}/gone`), `${site.host} has no page at this address.`);
  assert.equal(await look(`${site.url}/broken`), `${site.host} answered with an error (HTTP 500). Try again later.`);
  assert.equal(await look(`${site.url}/in`), `${site.host} wants you to sign in first. ${byHand}`);
  assert.equal(await look(`${site.url}/round`), `${site.host} only sends the program from one address to the next.`);
  assert.equal(await look(`${site.url}/to-a-file`), 'The address ftp://site.test/ is not a web address.');
  for (const typed of ['', '   ', 'my demos', 'demos', 'ftp://site.test/', 'http://me:secret@site.test/', 'file:///c:/x.dem', 'C:\\demos\\x y']) assert.match(await look(typed), /is not the address of a web site\. One looks like this: the10man\.net$/, typed);
  t.mock.method(dns, 'lookup', (_h: string, _o: unknown, cb: (e: Error) => void) => cb(Object.assign(new Error('getaddrinfo ENOTFOUND no.test'), { code: 'ENOTFOUND', syscall: 'getaddrinfo' })));
  t.mock.method(dns.promises, 'lookup', async () => { throw new Error('no'); });
  assert.equal(await look('no.test'), 'no.test could not be reached. Check your internet connection.');
});

test('a site that does not answer is not waited for without end', async (t) => {
  t.after(() => { patience.page = 20_000; });
  patience.page = 150;
  site.pages = { '/': () => {}, '/half': (_req, res) => { res.writeHead(200); res.write('<a href="a.dem">'); } };
  for (const at of ['/', '/half']) assert.equal(await fails(sites.lookAt(site.url + at)), `${site.host} did not answer. Check your internet connection and try again.`);
});

test('a site on the internet does not lead the program to this PC or the local network', async (t) => {
  site.pages = { '/': list(0, 1) };
  const signal = AbortSignal.timeout(5_000);
  await assert.rejects(ask(`${site.url}/`, { signal }), /points at this PC or the local network/);
  assert.equal((await ask(`${site.url}/`, { signal, local: true })).status, 200);
  // a name can lead there too
  t.mock.method(dns, 'lookup', (_h: string, _o: unknown, cb: (e: null, a: { address: string; family: number }[]) => void) => cb(null, [{ address: '127.0.0.1', family: 4 }]));
  t.mock.method(dns.promises, 'lookup', async () => [{ address: '8.8.8.8', family: 4 }]);
  site.asked = [];
  assert.equal(await fails(sites.lookAt(`http://rebind.test:${site.host.split(':')[1]}/`)), `rebind.test:${site.host.split(':')[1]} leads to this PC or the local network, where the program does not follow.`);
  assert.deepEqual(site.asked, []);
});

test('a list of several pages is read page by page, each page once, and a page that leads back is the last', async () => {
  const next = (to: string) => `<a rel="next" href="${to}">Next</a>`;
  site.pages = { '/l': list(0, 3, next('/l?p=2')), '/l?p=2': list(2, 5, next('/l?p=3')), '/l?p=3': list(5, 6, next('/l')) };
  const found = await sites.lookAt(`${site.url}/l`);
  assert.ok('site' in found);
  const { id } = found.site;
  await sites.addSite(id);
  site.asked = [];
  const read = async (o: object = {}) => { const r = await sites.listDemos(id, o); return [r.demos.map((d) => d.name.slice(1)).join(''), r.more]; };
  assert.deepEqual([await read(), await read({ more: true }), await read({ more: true }), await read({ more: true }), await read()], [['012', true], ['01234', true], ['012345', false], ['012345', false], ['012345', false]]);
  assert.deepEqual(site.asked, ['/l?p=2', '/l?p=3']);
  // Refresh begins anew; a page that fails leaves the list as it was
  assert.deepEqual(await read({ refresh: true }), ['012', true]);
  site.pages['/l?p=2'] = { status: 500 };
  assert.equal(await fails(sites.listDemos(id, { more: true })), `${site.host} answered with an error (HTTP 500). Try again later.`);
  assert.deepEqual(await read(), ['012', true]);
  site.pages['/l'] = { status: 500 };
  await fails(sites.listDemos(id, { refresh: true }));
  assert.deepEqual(await read(), ['012', true]);
  // two at once do not read the same page twice
  site.pages['/l?p=2'] = list(2, 5, next('/l?p=3'));
  assert.deepEqual(await Promise.all([read({ more: true }), read({ more: true })]), [['01234', true], ['012345', false]]);
  // a page without anything new is the last one, wherever it leads
  site.pages = { '/l': list(0, 3, next('/l?p=2')), '/l?p=2': list(0, 3, next('/l?p=3')) };
  assert.deepEqual([await read({ refresh: true }), await read({ more: true })], [['012', true], ['012', false]]);
});

test('a list that was read a while ago: one look at its top brings the new demos, and the rest stays', async (t) => {
  const next = (to: string) => `<a rel="next" href="${to}">Next</a>`;
  site.pages = { '/l': list(5, 8, next('/l?p=2')), '/l?p=2': list(8, 11, next('/l?p=3')), '/l?p=3': list(11, 12) };
  const found = await sites.lookAt(`${site.url}/l`);
  assert.ok('site' in found);
  const { id } = found.site;
  await sites.addSite(id);
  const read = async (o: object = {}) => { const r = await sites.listDemos(id, o); return [r.demos.map((d) => d.name.slice(1)).join(' '), r.more]; };
  await read({ more: true });
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const later = async (pages: Record<string, string>) => { Object.assign(site.pages, pages); now += 61_000; site.asked = []; return [...await read(), site.asked.join(' ')]; };
  assert.deepEqual(await later({ '/l': list(3, 6, next('/l?p=2')) }), ['3 4 5 6 7 8 9 10', true, '/l']);
  assert.deepEqual(await read({ more: true }), ['3 4 5 6 7 8 9 10 11', false]);
  assert.deepEqual(await later({}), ['3 4 5 6 7 8 9 10 11', false, '/l']);
  // so many new ones that the first page does not reach the old ones, a list of one page, and Refresh: all anew
  assert.deepEqual(await later({ '/l': list(0, 2, next('/l?p=2')) }), ['0 1', true, '/l']);
  assert.deepEqual(await later({ '/l': list(1, 2) }), ['1', false, '/l']);
  await later({ '/l': list(0, 2, next('/l?p=2')) });
  assert.deepEqual(await read({ refresh: true }), ['0 1', true]);
});

test('pages in the letters of another country', async () => {
  const cyrillic = (s: string) => Buffer.from([...s].map((c) => (c >= 'а' && c <= 'я' ? c.charCodeAt(0) - 0x430 + 0xe0 : c.charCodeAt(0))));
  site.pages = { '/said': { headers: { 'Content-Type': 'text/html; charset=windows-1251' }, body: cyrillic('<a href="финал.dem">x</a>') }, '/in-the-page': { headers: { 'Content-Type': 'text/html' }, body: cyrillic('<meta charset="windows-1251"><a href="финал.dem">x</a>') },
    '/utf8': '<a href="финал.dem">x</a>', '/not-said': { headers: { 'Content-Type': 'text/html' }, body: Buffer.from('<a href="fin\xe9.dem">x</a>', 'latin1') }, '/wrong': { headers: { 'Content-Type': 'text/html; charset=klingon' }, body: '<a href="финал.dem">x</a>' } };
  for (const [at, name] of [['/said', 'финал'], ['/in-the-page', 'финал'], ['/utf8', 'финал'], ['/not-said', 'finé'], ['/wrong', 'финал']]) {
    const found = await sites.lookAt(site.url + at);
    assert.ok('site' in found);
    await sites.addSite(found.site.id);
    assert.equal((await sites.listDemos(found.site.id)).demos[0].name, name, at);
  }
});

test('two lists of one host are told apart, and what is wrong in the file is left out', async () => {
  writeFileSync(file, JSON.stringify({
    'a.test/x/dm-demos/': { url: 'https://www.a.test/x/dm-demos/' }, 'a.test/x/pug-demos/': { url: 'https://a.test/x/pug-demos/', matches: 'yes' }, 'a.test/x/': { url: 'https://a.test/x/' },
    'b.test/': { url: 'https://b.test/' }, 'long': { url: 'https://c.test/a-name-that-is-far-too-long-for-a-tab' }, 'long2': { url: 'https://c.test/b' }, 'x': { url: 'ftp://x.test/' }, 'y': 'https://y.test/', 'z': null, 'local': { url: 'http://192.168.1.5/demos/' }, 'nas': { url: 'http://192.168.1.5/demos/', local: true }, 'the10man.net': { removed: true },
  }));
  assert.deepEqual(await names(), ['kill-zone.net', 'a.test/dm-demos', 'a.test/pug-demos', 'a.test', 'b.test', 'c.test/a-name-that-is-far-too...', 'c.test/b', '192.168.1.5']);
  assert.equal((await sites.allSites()).every((s) => typeof s.matches === 'boolean'), true);
});

test('the routes: what the page gets, and only a page that sends JSON changes anything', async (t) => {
  const server = http.createServer((req, res) => { void handleApi(req, res); });
  await new Promise<void>((r) => { server.listen(0, '127.0.0.1', r); });
  t.after(() => { server.close(); server.closeAllConnections(); });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/sites`;
  const get = async (at: string, o?: RequestInit) => { const r = await fetch(base + at, o); return [r.status, await r.json()]; };
  const post = (at: string) => get(at, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  site.pages = { '/demos/': `<table><tr><td>de_nuke</td><td>1.5 MB</td><td><a href="/a.dem">a</a></td></tr></table><a rel="next" href="/demos/2">Next</a>` };
  assert.deepEqual(await get(''), [200, [{ id: 'nyc', name: 'kill-zone.net', url: 'https://nyc.kill-zone.net/stats/', matches: true }, { id: 'the10man.net', name: 'the10man.net', url: 'https://the10man.net/demos/', matches: false }]]);
  const id = `${site.host}/demos/`, there = { id, name: site.host, url: `${site.url}/demos/`, matches: false };
  assert.deepEqual(await post(`/look?address=${encodeURIComponent(`${site.url}/demos/`)}`), [200, { site: there }]);
  const [status, all] = await post(`/add?site=${encodeURIComponent(id)}`);
  assert.deepEqual([status, (all as unknown[]).at(-1)], [200, there]);
  assert.deepEqual(await get(`/demos?site=${encodeURIComponent(id)}`), [200, { demos: [{ site: id, id: `${site.url}/a.dem`, name: 'a', map: 'de_nuke', date: '', size: 1.5 * 1024 * 1024, page: `${site.url}/demos/`, localFile: null }], more: true } satisfies SiteList]);
  assert.deepEqual(await get(`/demos?site=${encodeURIComponent(id)}&more=1`), [502, { error: `${site.host} has no page at this address.` }]);
  for (const what of ['look', 'add', 'remove', 'download', 'cancel']) {
    assert.deepEqual(await get(`/${what}?site=${encodeURIComponent(id)}`), [405, { error: 'POST only' }], what);
    assert.equal((await get(`/${what}?site=${encodeURIComponent(id)}`, { method: 'POST', body: '{}' }))[0], 415, what);
  }
  assert.equal((await names()).length, 3);
  assert.equal(((await post(`/remove?site=${encodeURIComponent(id)}`))[1] as unknown[]).length, 2);
  assert.deepEqual([(await get('/job?id=none'))[0], (await post('/cancel?id=none'))[0], (await get('/nothing'))[0]], [404, 404, 404]);
});

test('a test run of the program asks no site', async (t) => {
  t.after(() => { process.env.KZDS_KZ_OFFLINE = '0'; });
  process.env.KZDS_KZ_OFFLINE = '1';
  site.pages = { '/': list(0, 1) };
  assert.equal(await fails(sites.lookAt(`${site.url}/`)), 'Test run: no site is asked.');
  const { demos, more } = await sites.listDemos('the10man.net');
  assert.deepEqual([demos, more, site.asked], [[], false, []]);
});
