// The web sites with demos (server/sources/sites.ts) and what the page asks for them (routes.ts): which
// there are, adding and removing one, and reading a list page by page. With a web server of this PC as the
// site: nothing here reaches the network.
//   node test/demo-sites.test.ts
import assert from 'node:assert/strict';
import dns from 'node:dns';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, beforeEach, test } from 'node:test';
import fs, { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
const { isPublicAddress } = await import('../server/address.ts');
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

/** What a person does: enters an address, and picks pages by their name until there is a list of demos. */
async function walk(typed: string, ...picks: string[]) {
  let r = await sites.lookAt(typed);
  for (const name of picks) {
    assert.ok('pages' in r, `no pages to pick "${name}" from`);
    const page: { url: string } | undefined = r.pages.pages.find((x) => x.name === name);
    assert.ok(page, `"${name}" is not among ${r.pages.pages.map((x) => x.name).join(', ')}`);
    r = await sites.lookAt(page.url);
  }
  return r;
}

test('the program comes with two sites and asks none of them by itself', async () => {
  assert.deepEqual((await sites.allSites()).map(({ id, name, url, matches }) => [id, name, url, matches]), [
    ['nyc', 'kill-zone.net', 'https://nyc.kill-zone.net/stats/', true], ['the10man.net', 'the10man.net', 'https://the10man.net/demos/', false],
  ]);
  assert.equal(existsSync(file), false);
});

test('a site is added by its front page: the person picks the page with the demos, and nothing is added before', async () => {
  site.pages = { '/': '<a href="/forum">Forum</a><a href="/downloads">Files</a><a href="/hltv">HLTV demos</a>', '/downloads': '<a href="/anticheat.zip">x</a>', '/hltv': { status: 301, headers: { Location: '/hltv/' } }, '/hltv/': list(0, 3) };
  // (without "http://": the site has no https)
  const front = await sites.lookAt(` ${site.host} `);
  assert.deepEqual(front, { pages: { name: site.host, about: false, demos: 0, site: null, pages: [{ name: 'HLTV demos', url: `${site.url}/hltv` }, { name: 'Files', url: `${site.url}/downloads` }, { name: 'Forum', url: `${site.url}/forum` }], pick: 0 } });
  assert.deepEqual(site.asked, ['/']);
  const found = await walk(site.host, 'HLTV demos');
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

test('a page with one link that may be a demo: it is added as it is, or another page is picked', async () => {
  site.pages = { '/': '<a href="/demos/?q=a.dem.zip&recap=1">Recap</a> <a href="/demos/">Demos</a>', '/demos/': list(0, 2) };
  const front = await sites.lookAt(`${site.url}/`);
  assert.ok('pages' in front);
  assert.deepEqual([front.pages.demos, front.pages.site?.url, front.pages.pages.map((x) => x.name)], [1, `${site.url}/`, ['Demos']]);
  const found = await walk(`${site.url}/`, 'Demos');
  assert.ok('site' in found && found.site.url === `${site.url}/demos/`);
  // no other page speaks of demos: then this one
  site.pages = { '/': '<a href="/forum/">Forum</a><table><tr><td>de_nuke</td><td><a href="/demo/12">demo</a></td></tr></table>' };
  const only = await sites.lookAt(`${site.url}/`);
  assert.ok('site' in only && only.site.url === `${site.url}/`);
});

test('the page that was typed stays the one when it has demos, whatever it links to', async () => {
  const row = (i: number) => `<tr><td><a href="/match.php?id=${i}">Red vs Blue</a></td><td>de_nuke</td><td><a href="/demo.php?id=${i}">demo</a></td></tr>`;
  site.pages = { '/demos.php': `<a href="/downloads.php">Downloads</a><table>${[1, 2, 3].map(row).join('')}</table>`, '/match.php?id=1': '<a href="/files/x-1.dem.zip">demo</a>', '/downloads.php': list(0, 9) };
  const found = await sites.lookAt(`${site.url}/demos.php`);
  assert.ok('site' in found);
  assert.deepEqual([found.site.url, site.asked], [`${site.url}/demos.php`, ['/demos.php']]);
  // a front page often has only the latest ones
  site.pages = { '/': `${list(0, 2)}<a href="/all">All demos</a><a href="/files">Files</a>`, '/all': list(0, 9, '<a rel="next" href="/all?p=2">Next</a>'), '/files': list(20, 40) };
  const front = await sites.lookAt(site.host);
  assert.ok('pages' in front);
  assert.deepEqual([front.pages.demos, front.pages.site?.url, front.pages.pages.map((x) => x.name)], [2, `${site.url}/`, ['All demos', 'Files']]);
  // the few that it has can be added all the same
  await sites.addSite(front.pages.site!.id);
  assert.equal((await sites.listDemos(front.pages.site!.id)).demos.length, 2);
});

test('the front page of a forum: its board "Demos" is a page to pick, not a demo with the day of its last post', async () => {
  const board = (href: string, name: string, last: string) => `<div class="node"><h3><a href="${href}">${name}</a></h3><dl><dt>Threads</dt><dd>12</dd></dl><a href="/threads/x.69/post-96">${last}</a> <time datetime="2026-12-27T21:40:00">Dec 27, 2026</time> <a href="/members/kix.6/">kix</a></div>`;
  for (const [href, name] of [['/forums/demos.6/', 'Demos'], ['/forum/6-hltv-demos/', 'HLTV demos'], ['/forumdisplay.php?6-Demos', 'Demos'], ['/hltv-demki-f6.html', 'Демки']]) {
    site.pages = { '/': `<title>Rapid - Forum</title>${board('/forums/news.2/', 'News', 'New server')}${board(href, name, 'Final vs Nexus de_nuke')}${board('/forums/talk.3/', 'Talk', 'Mix')}` };
    const r = await sites.lookAt(site.host);
    assert.ok('pages' in r, name);
    assert.deepEqual([r.pages.demos, r.pages.pages[0]], [0, { name, url: site.url + encodeURI(href) }]);
  }
});

test('a front page with the latest demos: the page of matches or files can have them all, also behind a refresh', async () => {
  site.pages = { '/': '<meta http-equiv="refresh" content="0; url=/news.php">', '/news.php': `<title>Rapid</title><nav><a href="/matches">Matches</a> <a href="/team">Team</a></nav><a href="/match/98071">Full recap</a>${list(0, 5, '<a href="/page/2/">Older posts</a>')}`, '/matches': list(0, 40) };
  const r = await sites.lookAt(site.host);
  assert.ok('pages' in r);
  assert.deepEqual([r.pages.demos, r.pages.site?.url, r.pages.pages.map((p) => p.name), r.pages.pick], [5, `${site.url}/news.php`, ['Matches'], 0]);
  // (a list that goes on is more likely the whole one)
  site.pages = { '/': `<title>Demos</title><a href="/files">Files</a>${list(0, 20, '<a rel="next" href="/?page=2">Next</a>')}` };
  const long = await sites.lookAt(site.host);
  assert.deepEqual('pages' in long && [long.pages.demos, long.pages.pick], [20, -1]);
});

test('a page that a site offers does not lead into the own network, also when the person picks it', async (t) => {
  site.pages = { '/': `<a href="http://localhost:${site.host.split(':')[1]}/hltv/">HLTV demos</a> <a href="http://192.168.1.1/hltv/">Demos of the LAN</a> <a href="/forum">Forum</a>`, '/hltv/': list(0, 3) };
  const r = await sites.lookAt(site.host);
  assert.deepEqual('pages' in r && r.pages.pages.map((p) => p.name), ['Forum']);
  // that a name leads there is only known when it is asked for
  const { lookup } = dns, promised = dns.promises.lookup, here = [{ address: '127.0.0.1', family: 4 }];
  t.after(() => { dns.lookup = lookup; dns.promises.lookup = promised; });
  dns.lookup = ((_host: string, _o: object, done: (e: null, a: object[]) => void) => { done(null, here); }) as unknown as typeof lookup;
  dns.promises.lookup = (async () => here) as unknown as typeof promised;
  const inside = `http://intern.rapid.test:${site.host.split(':')[1]}/hltv/`;
  site.pages['/'] = `<a href="${inside}">HLTV demos</a>`;
  const named = await sites.lookAt(site.host);
  assert.deepEqual('pages' in named && named.pages.pages.map((p) => p.url), [inside]);
  site.asked = [];
  assert.match(await fails(sites.lookAt(inside)), /leads to this PC or the local network/);
  assert.deepEqual(site.asked, []);
  // (typed in by hand the same host may be asked)
  assert.ok('site' in await sites.lookAt(`${inside}?`));
});

test('a "2" whose address does not say that it is a page: it is only opened when the person says so, and then remembered', async () => {
  const at = (n: number) => `/demos.php${n > 1 ? `?nr=${n}` : ''}`, pager = (n: number) => `<p>${[1, 2, 3].map((i) => (i === n ? `<b>${i}</b>` : `<a href="/demos.php?nr=${i}">${i}</a>`)).join(' ')}</p>`;
  site.pages = Object.fromEntries([1, 2, 3].map((n) => [at(n), `<title>Demos</title>${list(n * 10, n * 10 + 10, pager(n))}`]));
  const found = await sites.lookAt(`${site.url}/demos.php`);
  assert.ok('site' in found);
  const { id } = found.site, short = (r: { demos: unknown[]; more: boolean; maybe: { name: string; url: string } | null }) => [r.demos.length, r.more, r.maybe && [r.maybe.name, r.maybe.url.replace(site.url, '')]];
  await sites.addSite(id);
  assert.deepEqual(short(await sites.listDemos(id)), [10, false, ['2', '/demos.php?nr=2']]);
  assert.deepEqual(short(await sites.listDemos(id, { more: true })), [10, false, ['2', '/demos.php?nr=2']]);
  assert.deepEqual(site.asked, ['/demos.php']);
  assert.deepEqual(short(await sites.listDemos(id, { more: true, trust: true })), [20, true, null]);
  assert.deepEqual(short(await sites.listDemos(id, { more: true })), [30, false, null]);
  assert.equal(JSON.parse(readFileSync(file, 'utf8'))[id].paging, 'nr');
  assert.deepEqual(short(await sites.listDemos(id, { refresh: true })), [10, true, null]);
  // the place in the list, with another question that nobody knows
  site.pages = Object.fromEntries([0, 10, 20].map((from) => [`/list.php${from ? `?xyzzy=1&start=${from}` : ''}`, `<title>Demos</title>${list(from, from + 10, `<p>${[0, 10, 20].map((n, i) => (n === from ? `<b>${i + 1}</b>` : `<a href="/list.php${n ? `?xyzzy=1&amp;start=${n}` : ''}">${i + 1}</a>`)).join(' ')}</p>`)}`]));
  const other = await sites.lookAt(`${site.url}/list.php`);
  assert.ok('site' in other);
  await sites.addSite(other.site.id);
  assert.deepEqual(short(await sites.listDemos(other.site.id)), [10, false, ['2', '/list.php?xyzzy=1&start=10']]);
  assert.deepEqual(short(await sites.listDemos(other.site.id, { more: true, trust: true })), [20, true, null]);
  assert.deepEqual(short(await sites.listDemos(other.site.id, { more: true })), [30, false, null]);
  // what is known to do something is not even asked about
  site.pages = { '/hltv.php': `<title>HLTV</title><p>Start HLTV: 1 (running) <a href="?start=2">2</a> <a href="?start=3">3</a></p><p>Slots: <a href="?cmd=2">2</a></p>${list(0, 10)}` };
  const panel = await sites.lookAt(`${site.url}/hltv.php`);
  assert.ok('site' in panel);
  await sites.addSite(panel.site.id);
  assert.deepEqual(short(await sites.listDemos(panel.site.id)), [10, false, null]);
});

test('the answer to that question counts for this list alone, and only when the page went on with it', async () => {
  const short = (r: { demos: unknown[]; more: boolean; maybe: { url: string } | null }) => [r.demos.length, r.more, r.maybe && r.maybe.url.replace(site.url, '')], paging = (id: string) => JSON.parse(readFileSync(file, 'utf8'))[id].paging;
  const add = async (at: string) => { const found = await sites.lookAt(site.url + at); assert.ok('site' in found); await sites.addSite(found.site.id); return found.site.id; };
  // beside the list there are servers with the same question, in another script and in this one
  const servers = [1, 2, 3, 4].map((n) => `HLTV ${n}: <a href="/hltv.php?nr=${n}&modus=aus">${n}</a> <a href="/aufnahmen.php?nr=${n}&hltv=aus">${n}</a>`).join(', ');
  site.pages = Object.fromEntries([1, 2, 3].map((n) => [`/aufnahmen.php${n > 1 ? `?nr=${n}` : ''}`, `<title>HLTV demos</title><p>${servers}</p>${list(n * 10, n * 10 + 10, `<p>${[1, 2, 3].map((i) => (i === n ? `<b>${i}</b>` : `<a href="/aufnahmen.php?nr=${i}">${i}</a>`)).join(' ')}</p>`)}`]));
  const id = await add('/aufnahmen.php');
  assert.deepEqual(short(await sites.listDemos(id)), [10, false, '/aufnahmen.php?nr=2']);
  site.asked = [];
  assert.deepEqual(short(await sites.listDemos(id, { more: true, trust: true })), [20, true, null]);
  assert.deepEqual(short(await sites.listDemos(id, { more: true })), [30, false, null]);
  await sites.listDemos(id, { refresh: true });
  while ((await sites.listDemos(id, { more: true })).more);
  assert.deepEqual([paging(id), [...new Set(site.asked)].sort()], ['nr', ['/aufnahmen.php', '/aufnahmen.php?nr=2', '/aufnahmen.php?nr=3']]);
  // it was no page: "2" starts something and shows the same list. No other such link is opened, and it is asked again
  const panel = `<title>HLTV demos</title><p>HLTV: 1 <a href="/panel.php?nr=2">2</a> <a href="/panel.php?nr=3">3</a></p>${list(0, 10)}`;
  site.pages = { '/panel.php': panel, '/panel.php?nr=2': panel, '/panel.php?nr=3': panel };
  const other = await add('/panel.php');
  site.asked = [];
  assert.deepEqual(short(await sites.listDemos(other, { more: true, trust: true })), [10, false, null]);
  assert.deepEqual(short(await sites.listDemos(other, { refresh: true })), [10, false, '/panel.php?nr=2']);
  assert.deepEqual([paging(other), site.asked], [undefined, ['/panel.php?nr=2', '/panel.php']]);
  // an arrow to "/list/2": one question for the whole list, and none after Refresh
  site.pages = Object.fromEntries([1, 2, 3].map((n) => [`/list${n > 1 ? `/${n}` : ''}`, `<title>HLTV demos</title>${list(n * 10, n * 10 + 10, n < 3 ? `<a href="/list/${n + 1}"><img src="next.gif"></a>` : '')}`]));
  const arrows = await add('/list');
  assert.deepEqual(short(await sites.listDemos(arrows, { more: true, trust: true })), [20, true, null]);
  assert.deepEqual([short(await sites.listDemos(arrows, { more: true })), short(await sites.listDemos(arrows, { refresh: true })), paging(arrows)], [[30, false, null], [10, true, null], '/']);
  // the site did not answer: the question is still there
  site.pages = { '/panel.php': panel };
  site.pages['/panel.php?nr=2'] = { status: 503 };
  assert.match(await fails(sites.listDemos(other, { more: true, trust: true })), /HTTP 503/);
  assert.deepEqual(short(await sites.listDemos(other)), [10, false, '/panel.php?nr=2']);
});

test('looking at a site follows no link that does something: a panel keeps its recordings', async () => {
  let kept = ['HLTV-2612270232-de_dust2', 'HLTV-2612262110-de_nuke', 'HLTV-2612251915-de_train'];
  const panel = () => `<table>${kept.map((n, i) => `<tr><td>${n}.dem</td><td><a href="/rec/${n}.dem">Download</a></td><td><a href="/?delete=${n}.dem">Delete</a> <a href="/hltv.php?weg=${i}">x</a></td></tr>`).join('')}</table><a href="/hltv.php?do=stop">Stop HLTV</a>`;
  site.pages = { '/': (_req, res) => { res.end(panel()); } };
  kept.forEach((n, i) => { for (const at of [`/?delete=${n}.dem`, `/hltv.php?weg=${i}`]) site.pages[at] = (_req, res) => { kept = kept.filter((k) => k !== n); res.end(panel()); }; });
  const found = await sites.lookAt(site.host);
  assert.ok('site' in found);
  await sites.addSite(found.site.id);
  assert.deepEqual([(await sites.listDemos(found.site.id)).demos.length, kept.length, site.asked], [3, 3, ['/']]);
});

test('no link of a site is opened without a click, whatever it says', async () => {
  const links = [['/hltv.php?do=an', 'HLTV an'], ['/hltv.php?s=1', 'HLTV starten'], ['/hltv/start/1', 'HLTV 1'], ['/hltv.php?map=de_dust2', 'de_dust2'], ['/limpiar-demos', 'Limpiar demos'], ['/hltv/StopHLTV1', ''], ['/demos/', 'Demos'], ['/hltv', 'HLTV'], ['/matches', 'Matches'], ['?page=2', '2'], ['/next', 'Next']];
  site.pages = { '/': `<title>HLTV panel</title>${links.map(([href, text]) => `<li><a href="${href}">${text}</a></li>`).join('')}` };
  const found = await sites.lookAt(site.host);
  assert.ok('pages' in found);
  assert.deepEqual([site.asked, found.pages.about, found.pages.demos], [['/'], true, 0]);
  assert.ok(!found.pages.pages.some((x) => /Stop|start.1/.test(x.url)));
});

test('demos behind another choice: the months, the servers, or the folders of a listing, the newest first', async () => {
  const folder = (...names: string[]) => `<title>Index of /hltv</title><pre><a href="?C=N;O=D">Name</a><hr><a href="/">Parent Directory</a>\n${names.map((n) => `<a href="${n}/">${n}/</a>`).join('\n')}</pre>`;
  site.pages = {
    '/': '<title>Clan</title><a href="/hltv/">HLTV demos</a>', '/hltv/': folder('2026-10', '2026-11', '2026-12'), '/hltv/2026-12/': list(0, 2), '/hltv/2026-11/': list(2, 9),
    '/demos/': '<title>Demos</title><h1>Demos</h1><a href="/demos/?server=1">Public #1</a> <a href="/demos/?server=2">Xyzzy #2</a>', '/demos/?server=2': list(0, 5),
  };
  const months = await walk(site.host, 'HLTV demos');
  assert.ok('pages' in months);
  assert.deepEqual([months.pages.about, months.pages.pages.map((x) => x.name)], [true, ['2026-12/', '2026-11/', '2026-10/', 'Parent Directory']]);
  const month = await walk(site.host, 'HLTV demos', '2026-12/'), server = await walk(`${site.url}/demos/`, 'Xyzzy #2');
  assert.ok('site' in month && 'site' in server);
  assert.deepEqual([month.site.url, server.site.url], [`${site.url}/hltv/2026-12/`, `${site.url}/demos/?server=2`]);
});

test('what a web browser shows inside a page or goes on to belongs to it: old sites are made of frames', async () => {
  site.pages = { '/': '<meta http-equiv="refresh" content="0; url=/portal/">', '/portal/': '<a href="/demos.php">Demos</a>', '/demos.php': list(0, 4), '/old/': '<frameset><frame src="menu.html"><frame src="list.html"></frameset>', '/old/menu.html': '<a href="/x.html">Links</a>', '/old/list.html': list(0, 3) };
  const found = await walk(`${site.url}/`, 'Demos'), old = await sites.lookAt(`${site.url}/old/`);
  assert.ok('site' in found && 'site' in old);
  assert.deepEqual([found.site.url, old.site.url], [`${site.url}/demos.php`, `${site.url}/old/list.html`]);
});

test('a list with a single match is still the list, not the page about that match', async () => {
  site.pages = { '/matches/': '<li>01.11.2026 de_nuke <a href="/match/7">demo</a></li>', '/match/7': '<a href="/f/pug-de_nuke.dem">pug-de_nuke.dem</a>' };
  const one = await sites.lookAt(`${site.url}/matches/`);
  assert.ok('site' in one && one.site.url === `${site.url}/matches/`);
  // a link in the news that is only called "demo" is none, but a page to pick
  site.pages = { '/news.php': '<div>20.12.2026 <a href="/files.php?id=7">New HLTV demo</a></div><nav><a href="demos.php">Demos</a></nav>' };
  const news = await sites.lookAt(`${site.url}/news.php`);
  assert.deepEqual('pages' in news && [news.pages.demos, news.pages.pages.map((x) => x.name)], [0, ['New HLTV demo', 'Demos']]);
});

test('when "Add a site" is closed, the site is asked no further', async () => {
  let asked!: () => void;
  const first = new Promise<void>((r) => { asked = r; });
  site.pages = { '/': '<frameset><frame src="/menu"><frame src="/list"></frameset>', '/menu': (_req, res) => { asked(); setTimeout(() => res.end('nothing'), 50); }, '/list': list(0, 3) };
  const looked = fails(sites.lookAt(`${site.url}/`));
  await first;
  sites.stopLooking();
  assert.equal(await looked, 'Stopped.');
  await new Promise((r) => { setTimeout(r, 80); });
  assert.deepEqual(site.asked, ['/', '/menu']);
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
  // (a list that a script draws in the web browser)
  Object.assign(site.pages, { '/hltv/demos': '<title>HLTV demos</title><div id="demos">Loading...</div><script src="app.js"></script>' });
  assert.equal(await look(`${site.url}/hltv/demos`), `${site.host} has a page about demos, but the program finds none on it. Some sites draw their list with a script, which only a web browser can do. ${byHand}`);
  assert.equal(await look(`${site.url}/shut`), `${site.host} does not let programs in (HTTP 403). ${byHand}`);
  assert.equal(await look(`${site.url}/gone`), `${site.host} has no page at this address.`);
  assert.equal(await look(`${site.url}/broken`), `${site.host} answered with an error (HTTP 500). Try again later.`);
  assert.equal(await look(`${site.url}/in`), `${site.host} wants you to sign in first. ${byHand}`);
  assert.equal(await look(`${site.url}/round`), `${site.host} only sends the program from one address to the next.`);
  assert.equal(await look(`${site.url}/to-a-file`), 'The address ftp://site.test/ is not a web address.');
  site.pages['/endless'] = { status: 302, headers: { Location: `/${'x'.repeat(9_000)}` } };
  assert.equal(await look(`${site.url}/endless`), `${site.host} sends the program to something that is not a web address.`);
  for (const typed of ['', '   ', 'my demos', 'demos', 'ftp://site.test/', 'http://me:secret@site.test/', 'file:///c:/x.dem', 'C:\\demos\\x y']) assert.match(await look(typed), /is not the address of a web site\. One looks like this: the10man\.net$/, typed);
  t.mock.method(dns, 'lookup', (_h: string, _o: unknown, cb: (e: Error) => void) => cb(Object.assign(new Error('getaddrinfo ENOTFOUND no.test'), { code: 'ENOTFOUND', syscall: 'getaddrinfo' })));
  t.mock.method(dns.promises, 'lookup', async () => { throw new Error('no'); });
  assert.equal(await look('no.test'), 'no.test could not be reached. Check your internet connection.');
  // typed without "http://": what the site itself says, not that it has no "https"
  assert.equal(await look(`${site.host}/nothing/`), `${site.host} has no page at this address.`);
});

test('a site that does not answer is not waited for without end', async (t) => {
  t.after(() => { patience.page = 20_000; });
  patience.page = 150;
  site.pages = { '/': () => {}, '/half': (_req, res) => { res.writeHead(200); res.write('<a href="a.dem">'); } };
  for (const at of ['/', '/half']) assert.equal(await fails(sites.lookAt(site.url + at)), `${site.host} did not answer. Check your internet connection and try again.`);
  // one that breaks off is not taken for a whole page, also when nobody said how long it would be
  patience.page = 5_000;
  site.pages['/cut'] = (_req, res) => { res.writeHead(200, { Connection: 'close' }); res.write(list(0, 9)); setTimeout(() => res.socket!.resetAndDestroy(), 40); };
  assert.equal(await fails(sites.lookAt(`${site.url}/cut`)), `The connection to ${site.host} was interrupted. Try again.`);
});

test('a site on the internet does not lead the program to this PC or the local network', async (t) => {
  site.pages = { '/': list(0, 1) };
  const signal = AbortSignal.timeout(5_000);
  await assert.rejects(ask(`${site.url}/`, { signal }), /points at this PC or the local network/);
  assert.equal((await ask(`${site.url}/`, { signal, local: '127.0.0.1' })).status, 200);
  // a site in the person's own network may be asked itself, and nothing else there
  site.pages['/on'] = { status: 302, headers: { Location: `http://localhost:${site.host.split(':')[1]}/` } };
  await assert.rejects(ask(`${site.url}/on`, { signal, local: '127.0.0.1' }), /points at this PC/);
  // a name can lead there too
  t.mock.method(dns, 'lookup', (_h: string, _o: unknown, cb: (e: null, a: { address: string; family: number }[]) => void) => cb(null, [{ address: '127.0.0.1', family: 4 }]));
  t.mock.method(dns.promises, 'lookup', async () => [{ address: '8.8.8.8', family: 4 }]);
  // (a connection into the network is not kept, because whoever uses it again is not looked up)
  assert.equal(site.headers.connection, 'close');
  site.asked = [];
  assert.equal(await fails(sites.lookAt(`http://rebind.test:${site.host.split(':')[1]}/`)), `rebind.test:${site.host.split(':')[1]} leads to this PC or the local network, where the program does not follow.`);
  assert.deepEqual(site.asked, []);
});

test('a name that leads into the local network first and to the internet then does not become a local site', async (t) => {
  t.mock.method(dns.promises, 'lookup', async () => [{ address: '192.168.1.1', family: 4 }]);
  t.mock.method(dns, 'lookup', (_h: string, _o: unknown, cb: (e: null, a: { address: string; family: number }[]) => void) => cb(null, [{ address: '8.8.8.8', family: 4 }]));
  assert.equal(await fails(sites.lookAt('http://evil.test/demos/')), 'evil.test leads to this PC or the local network, where the program does not follow.');
});

test('the addresses of this PC are not the internet, also when they are ones on it', (t) => {
  const net = (address: string, family: string, cidr: string) => ({ address, family, cidr, netmask: '', mac: '', internal: false });
  t.mock.method(os, 'networkInterfaces', () => ({ lan: [net('9.9.9.5', 'IPv4', '9.9.9.5/24'), net('2600:1700:aa:bb::7', 'IPv6', '2600:1700:aa:bb::7/64')] }));
  assert.deepEqual(['9.9.9.5', '9.9.9.6', '2600:1700:aa:bb::1', '2600:1700:aa:cc::1', 'fec0::1'].map(isPublicAddress), [false, true, false, true, false]);
});

test('a site is one of the local network only when all its addresses are', async (t) => {
  let answer: string[] = [];
  t.mock.method(dns.promises, 'lookup', async () => answer.map((address) => ({ address, family: address.includes(':') ? 6 : 4 })));
  for (const [addresses, local] of [[['192.168.1.5'], true], [['10.0.0.1', 'fe80::1'], true], [['8.8.8.8', '10.0.0.1'], false], [['64:ff9b::a00:1', '8.8.8.8'], false], [['64:ff9b::808:808'], false], [[], false]] as [string[], boolean][]) {
    answer = addresses;
    assert.equal(await sites.isLocal('name.test'), local, addresses.join());
  }
  assert.deepEqual(await Promise.all(['localhost', 'x.localhost', '[::1]', '192.168.1.5', '8.8.8.8'].map((h) => sites.isLocal(h))), [true, true, true, true, false]);
});

test('an answer that is none, such as "101 Switching Protocols", ends the wait, and the site can be read again', async () => {
  site.pages = { '/l': list(0, 1) };
  const found = await sites.lookAt(`${site.url}/l`);
  assert.ok('site' in found);
  await sites.addSite(found.site.id);
  site.pages['/l'] = (_req, res) => { res.socket!.end('HTTP/1.1 101 Switching Protocols\r\nUpgrade: x\r\nConnection: Upgrade\r\n\r\n'); };
  for (const p of [() => sites.lookAt(`${site.url}/l`), () => sites.listDemos(found.site.id, { refresh: true })]) assert.equal(await fails(p()), `The connection to ${site.host} was interrupted. Try again.`);
  site.pages['/l'] = list(0, 2);
  assert.equal((await sites.listDemos(found.site.id, { refresh: true })).demos.length, 2);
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
  // a blog has pages without a demo in between; after three pages without anything new the list is over
  site.pages = { '/l': list(0, 3, next('/l?p=2')), '/l?p=2': `<p>news</p>${next('/l?p=3')}`, '/l?p=3': list(3, 4, next('/l?p=4')), '/l?p=4': next('/l?p=5'), '/l?p=5': next('/l?p=6'), '/l?p=6': next('/l?p=7') };
  assert.deepEqual([await read({ refresh: true }), await read({ more: true }), await read({ more: true })], [['012', true], ['012', true], ['0123', true]]);
  assert.deepEqual([await read({ more: true }), await read({ more: true }), await read({ more: true })], [['0123', true], ['0123', true], ['0123', false]]);
});

test('Refresh pressed several times asks once, and what was listed can be downloaded meanwhile', async () => {
  const next = '<a rel="next" href="/l?p=2">Next</a>';
  site.pages = { '/l': list(0, 3, next), '/l?p=2': list(3, 5) };
  const found = await sites.lookAt(`${site.url}/l`);
  assert.ok('site' in found);
  const { id } = found.site;
  await sites.addSite(id);
  await sites.listDemos(id, { more: true });
  site.pages['/l'] = (_req, res) => { setTimeout(() => res.end(list(0, 3, next)), 60); };
  site.asked = [];
  const all = await Promise.all([1, 2, 3].map(() => sites.listDemos(id, { refresh: true })));
  assert.deepEqual([all.map((r) => r.demos.length), site.asked], [[3, 3, 3], ['/l']]);
  // (the last page was not read again yet)
  const last = `${site.url}/files/m4.dem.zip`;
  assert.equal((await sites.findDemo(id, last, new AbortController().signal)).demo.name, 'm4');
  site.pages['/l?p=2'] = list(3, 4);
  await sites.listDemos(id, { more: true });
  assert.match(await fails(sites.findDemo(id, last, new AbortController().signal)), /does not list this demo any more/);
});

test('new demos are found again after a while, also in a thread and below one that is pinned', async (t) => {
  let now = Date.now(), first: number[] = [], pages: number[][] = [];
  t.mock.method(Date, 'now', () => now);
  const page = (n: number) => (_req: unknown, res: http.ServerResponse) => { res.end([...(n ? [] : first), ...pages[n]].map((i) => `<li><a href="/files/m${i}.dem.zip">m${i}</a></li>`).join('') + (n + 1 < pages.length ? `<a rel="next" href="/l?p=${n + 2}">Next</a>` : '')); };
  site.pages = { '/l': page(0), '/l?p=2': page(1), '/l?p=3': page(2) };
  const later = async (what: string, before: number[][], after: number[][], pinned: number[] = []) => {
    pages = before; first = pinned;
    const found = await sites.lookAt(`${site.url}/l`);
    assert.ok('site' in found);
    const { id } = found.site;
    await sites.addSite(id);
    const all = async (o: object = {}) => { let r = await sites.listDemos(id, o); while (r.more) r = await sites.listDemos(id, { more: true }); return r.demos.map((d) => Number(d.name.slice(1))).sort((a, b) => a - b); };
    await all();
    pages = after;
    now += 61_000;
    assert.deepEqual(await all(), [...new Set([...pinned, ...after.flat()])].sort((a, b) => a - b), what);
    await sites.removeSite(id);
  };
  await later('newest first', [[9, 8], [7, 6]], [[10, 9], [8, 7], [6]]);
  await later('a thread: the new ones are at its end', [[1, 2], [3]], [[1, 2], [3, 4], [5]]);
  await later('one is pinned at the top', [[9, 8], [7, 6]], [[13, 12], [11, 10], [9, 8]], [1]);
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
  // (its end is read once more: that is where a thread has its new ones)
  assert.deepEqual([await later({}), await read({ more: true }), site.asked.join(' ')], [['3 4 5 6 7 8 9 10 11', true, '/l'], ['3 4 5 6 7 8 9 10 11', false], '/l /l?p=3']);
  // so many new ones that the first page does not reach the old ones, a list of one page, and Refresh: all anew
  assert.deepEqual(await later({ '/l': list(0, 2, next('/l?p=2')) }), ['0 1', true, '/l']);
  assert.deepEqual(await later({ '/l': list(1, 2) }), ['1', false, '/l']);
  await later({ '/l': list(0, 2, next('/l?p=2')) });
  assert.deepEqual(await read({ refresh: true }), ['0 1', true]);
});

test('links with a session number: the demos stay the same ones, and two that differ only there stay two', async () => {
  let visit = 0;
  site.pages = {
    '/named': (_req, res) => { visit++; res.end(`<li><a href="/get.php?PHPSESSID=${visit}&file=a.dem">a</a></li><li><a href="/get.php;jsessionid=${visit}?file=b.dem">b</a></li>`); },
    '/unnamed': (_req, res) => { visit++; res.end(`<li><a href="/x.php?token=${visit}1">demo de_nuke</a></li><li><a href="/x.php?token=${visit}2">demo de_train</a></li>`); },
  };
  const twice = async (at: string) => {
    const found = await sites.lookAt(site.url + at);
    assert.ok('site' in found);
    await sites.addSite(found.site.id);
    visit = 1;
    const ids = async () => (await sites.listDemos(found.site.id, { refresh: true })).demos.map((d) => [d.id.replace(site.url, ''), d.url.replace(site.url, '')]);
    return [await ids(), await ids()];
  };
  assert.deepEqual(await twice('/named'), [2, 3].map((v) => [['/get.php?file=a.dem', `/get.php?PHPSESSID=${v}&file=a.dem`], ['/get.php?file=b.dem', `/get.php;jsessionid=${v}?file=b.dem`]]));
  assert.deepEqual(await twice('/unnamed'), [2, 3].map((v) => [1, 2].map((n) => [`/x.php?token=${v}${n}`, `/x.php?token=${v}${n}`])));
});

test('what stands behind the name of a file: a signature says nothing, anything else says which demo it is', async () => {
  const id = async (href: string) => { site.pages = { '/l': `<li><a href="${href}">a</a></li>` }; const f = await sites.lookAt(`${site.url}/l`); assert.ok('site' in f); await sites.addSite(f.site.id); const [d] = (await sites.listDemos(f.site.id, { refresh: true })).demos; await sites.removeSite(f.site.id); return d.id.replace(site.url, ''); };
  for (const q of ['X-Amz-Date=1&X-Amz-Expires=900&X-Amz-Signature=ab', 'Expires=1798331000&Signature=ab&Key-Pair-Id=K1', 'md5=0123456789abcdef&expires=1798331000', 'ex=658c1a2b&is=6579a52b&hm=0f3a9b11&', 'sv=2024-01-01&sr=blobblob&sig=abcdefgh']) assert.equal(await id(`/f/a.dem.zip?${q}`), '/f/a.dem.zip', q);
  for (const q of ['st=ab12&e=1798331000', 'verify=ab&expire=1798331000', 'hdnts=exp=1798331000~hmac=ab', 's=0123456789abcdef0123456789abcdef']) assert.equal(await id(`/f/a.dem.zip?${q}`), '/f/a.dem.zip', q);
  // (a hash says which file it is, when nothing says until when it is good)
  for (const q of ['v=1798331000', '1798331000', 'match=12', 'id=5', 't=1798331000', 'hash=0123456789abcdef', 'md5=0123456789abcdef', 'hash=ab12&e=17', 's=17']) assert.match(await id(`/f/last.dem?${q}`), new RegExp(`^/f/last\\.dem\\?${q}=?$`), q);
});

test('links that are only good for a while: the whole list is read anew when it was read long ago', async (t) => {
  let now = Date.now(), visit = 1;
  t.mock.method(Date, 'now', () => now);
  const page = (n: number) => (_req: unknown, res: http.ServerResponse) => { res.end(`<li><a href="/f/m${n}.dem?X-Amz-Expires=900&X-Amz-Signature=${visit}">m${n}</a></li>${n < 3 ? `<a rel="next" href="/l?p=${n + 1}">Next</a>` : ''}`); };
  site.pages = { '/l': page(1), '/l?p=2': page(2), '/l?p=3': page(3) };
  const found = await sites.lookAt(`${site.url}/l`);
  assert.ok('site' in found);
  const { id } = found.site, all = async () => { let r = await sites.listDemos(id); while (r.more) r = await sites.listDemos(id, { more: true }); return r.demos.map((d) => d.url.at(-1)); };
  await sites.addSite(id);
  await all();
  now += 20 * 60_000;
  visit = 2;
  assert.deepEqual(await all(), ['2', '2', '2']);
});

test('a list with a single match stays the list, also when the page about it has the file', async () => {
  for (const row of ['de_nuke', '']) {
    site.pages = { '/matches/': `<title>Matches</title><table><tr><td>20.12.2026</td><td>Red vs Blue</td><td>${row}</td><td><a href="/match/7">Demo</a></td></tr></table>`, '/match/7': '<a href="/f/a.dem">a.dem</a>' };
    const found = await sites.lookAt(`${site.url}/matches/`);
    assert.ok('site' in found && found.site.url === `${site.url}/matches/`, row);
  }
});

test('adding a site that is there already does not lose what was read of it', async () => {
  site.pages = { '/l': list(0, 3, '<a rel="next" href="/l?p=2">Next</a>'), '/l?p=2': list(3, 5) };
  for (let i = 0; i < 2; i++) {
    const found = await sites.lookAt(`${site.url}/l`);
    assert.ok('site' in found);
    await sites.addSite(found.site.id);
    if (i) assert.equal((await sites.listDemos(found.site.id)).demos.length, 5, 'without reading on');
    assert.equal((await sites.listDemos(found.site.id, { more: true })).demos.length, 5);
  }
  assert.equal((await names()).length, 3);
});

test('another program has the list of sites open while the program starts: it is waited for', async (t) => {
  writeFileSync(file, JSON.stringify({ 'a.test/': { url: 'https://a.test/' } }));
  const later = await import(`../server/sources/sites.ts?${Date.now()}`) as typeof sites, { readFile } = fs.promises;
  let held = true;
  fs.promises.readFile = ((f: string, ...a: []) => (held && f === file ? Promise.reject(Object.assign(new Error('EBUSY: resource busy or locked, open'), { code: 'EBUSY', syscall: 'open' })) : readFile(f, ...a))) as typeof readFile;
  t.after(() => { fs.promises.readFile = readFile; });
  setTimeout(() => { held = false; }, 700);
  await later.sitesRead();
  assert.equal((await later.allSites()).length, 3);
});

test('pages in the letters of another country', async () => {
  const cyrillic = (s: string) => Buffer.from([...s].map((c) => (c >= 'а' && c <= 'я' ? c.charCodeAt(0) - 0x430 + 0xe0 : c.charCodeAt(0))));
  site.pages = { '/said': { headers: { 'Content-Type': 'text/html; charset=windows-1251' }, body: cyrillic('<a href="финал.dem">x</a>') }, '/in-the-page': { headers: { 'Content-Type': 'text/html' }, body: cyrillic('<meta charset="windows-1251"><a href="финал.dem">x</a>') },
    '/utf8': '<a href="финал.dem">x</a>', '/not-said': { headers: { 'Content-Type': 'text/html' }, body: Buffer.from('<a href="fin\xe9.dem">x</a>', 'latin1') }, '/wrong': { headers: { 'Content-Type': 'text/html; charset=klingon' }, body: '<a href="финал.dem">x</a>' } };
  // (a web browser asks with the letters of the page)
  site.pages['/query'] = { headers: { 'Content-Type': 'text/html; charset=windows-1251' }, body: cyrillic('<a href="/get.php?f=финал.dem">x</a>') };
  const asks = await sites.lookAt(`${site.url}/query`);
  assert.ok('site' in asks);
  await sites.addSite(asks.site.id);
  assert.deepEqual((await sites.listDemos(asks.site.id)).demos.map((d) => d.url), [`${site.url}/get.php?f=%F4%E8%ED%E0%EB.dem`]);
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
  writeFileSync(file, JSON.stringify({ a: { url: 'https://f.test/viewforum.php?f=2' }, b: { url: 'https://f.test/viewforum.php?f=3' }, c: { url: 'http://d.test:8080/' }, d: { url: 'http://e.test:81/' } }));
  assert.deepEqual((await names()).slice(2), ['f.test/f=2', 'f.test/f=3', 'd.test:8080', 'e.test:81']);
  writeFileSync(file, JSON.stringify({ a: { url: 'https://f.test/viewforum.php?f=2' }, b: { url: 'https://f.test/viewforum.php?f=3' }, c: { url: 'https://f.test/demos/' } }));
  assert.deepEqual((await names()).slice(2), ['f.test/f=2', 'f.test/f=3', 'f.test/demos']);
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
  assert.deepEqual(await post('/leave'), [200, {}]);
  // a link that may be the next page: the page gets what it says and where it leads, and says that it is one
  site.pages = Object.fromEntries([1, 2, 3].map((n) => [`/list${n > 1 ? `?nr=${n}` : ''}`, `<title>Demos</title>${list(n * 10, n * 10 + 5, `<a href="/list?nr=${n + 1}">${n + 1}</a>`)}`]));
  const other = `${site.host}/list`, ask = `?site=${encodeURIComponent(other)}`;
  await post(`/look?address=${encodeURIComponent(`${site.url}/list`)}`);
  await post(`/add${ask}`);
  const brief = ([code, r]: unknown[]) => [code, (r as SiteList).demos.length, (r as SiteList).more, (r as SiteList).maybe];
  assert.deepEqual([brief(await get(`/demos${ask}`)), brief(await post(`/trust${ask}`))], [[200, 5, false, { name: '2', url: `${site.url}/list?nr=2` }], [200, 10, true, undefined]]);
  await post(`/remove${ask}`);
  for (const what of ['look', 'leave', 'trust', 'add', 'remove', 'download', 'cancel']) {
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
