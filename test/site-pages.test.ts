// The reader that finds the demos on the page of any web site (server/sources/page.ts), and the one for the
// matches of kill-zone.net. The pages are written after real ones, with made-up names.
//   node test/site-pages.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseMatchTable } from '../server/sources/killzone.ts';
import { dateInName, mapInName, readDemoPage } from '../server/sources/page.ts';
import { readList } from '../server/sources/sites.ts';

const HERE = 'https://site.test/demos/';
const MB = 1024 * 1024;
/** What a page has, as "name | map | date | size | link". */
const read = (html: string, at = HERE): string[] => readDemoPage(html, at).demos.map((d) => [d.name, d.map, d.date, d.size ? `${(d.size / MB).toFixed(1)} MB` : '', d.url].join(' | '));

test('a table with a download script: name, map, date and size of each demo, and the next page', () => {
  const row = (file: string, size: string) => `<tr role="row" class="demo-row">
    <td class="demo"><span class="label">Demo</span><button type="button" data-file="${file}">&#9656; ${file}</button></td>
    <td><span class="label">Recorded</span><time datetime="2026-12-27T03:08:17-05:00">12/27/2026, 3:08:17 AM</time></td>
    <td><span class="label">Size</span>${size}</td><td><span class="label">Downloads:</span><span>2</span></td>
    <td><a class="download" href="demo-download.php?file=${file}" download="${file}" aria-label="Download ${file}">Download <span>↓</span></a></td></tr>`;
  const html = `<!doctype html><html><head><title>x.dem</title><script>var a = "<a href='no.dem'>";</script></head><body><table>${row('PUG_20261227_0232-de_tuscan.dem.zip', '7.3 MB')}${row('PUG_20261226_2354-de_inferno.dem.zip', '11.8 MB')}</table>
    <nav><span>Previous</span><span>1 / 4</span><a href="?q=&amp;map=&amp;sort=date_desc&amp;page=2" rel="next">Next</a></nav></body></html>`;
  assert.deepEqual(read(html), [
    'PUG_20261227_0232-de_tuscan | de_tuscan | 2026-12-27 02:32 | 7.3 MB | https://site.test/demos/demo-download.php?file=PUG_20261227_0232-de_tuscan.dem.zip',
    'PUG_20261226_2354-de_inferno | de_inferno | 2026-12-26 23:54 | 11.8 MB | https://site.test/demos/demo-download.php?file=PUG_20261226_2354-de_inferno.dem.zip',
  ]);
  const p = readDemoPage(html, HERE);
  assert.deepEqual([p.files, p.next], [true, 'https://site.test/demos/?q=&map=&sort=date_desc&page=2']);
});

test('two links to one demo count once, the map can be a picture, and the pages are numbered', () => {
  const row = (file: string, map: string) => `<tr class="demo"><td><a class="link" href="/hltv/download.php?file=${file}">${file}</a><br><span>File size: 0.00P</span>
    <a href="https://site.test/hltv/download.php?file=${file}" download title="Download"><img src="d.png" alt="Download Icon"></a> <a href="https://social.test/share?url=https://site.test/hltv/${file}">Share</a></td>
    <td><img src="/maps/x.jpg" alt="${map}" title="${map}"></td><td>CT &raquo; 13 VS T &raquo; 16</td><td>Jun 30 2025 17:16</td></tr>`;
  const html = `<table>${row('GAME-HLTV-2506301316-de_tuscan.dem', 'de_tuscan')}${row('final_match.dem', 'de_nuke')}</table>
    <a class="page" href="/demos/page/2/">2</a> <a href="/demos/page/3/">3</a> <a href="/demos/page/6/">&raquo;</a>`;
  assert.deepEqual(read(html), [
    'GAME-HLTV-2506301316-de_tuscan | de_tuscan | 2025-06-30 13:16 |  | https://site.test/hltv/download.php?file=GAME-HLTV-2506301316-de_tuscan.dem',
    'final_match | de_nuke | 2025-06-30 17:16 |  | https://site.test/hltv/download.php?file=final_match.dem',
  ]);
  assert.equal(readDemoPage(html, HERE).next, 'https://site.test/demos/page/2/');
  assert.equal(readDemoPage(html, `${HERE}page/2/`).next, 'https://site.test/demos/page/3/');
});

test('the files can be on another host, and the row can leave out the year', () => {
  assert.deepEqual(read('<table><tr><td>12 Dec 02:57</td><td>de_dust2009</td><td>20441-2612120257-de_dust2009.dem.zip</td><td><a href="https://hltv.host.test/20441-2612120257-de_dust2009.dem.zip">Download</a></td></tr></table>'),
    ['20441-2612120257-de_dust2009 | de_dust2009 | 2026-12-12 02:57 |  | https://hltv.host.test/20441-2612120257-de_dust2009.dem.zip']);
});

test('folder listings of Apache, nginx and IIS', () => {
  const apache = `<html><head><title>Index of /hltv</title></head><body><h1>Index of /hltv</h1><pre><img src="/icons/blank.gif" alt="Icon "> <a href="?C=N;O=D">Name</a>   <a href="?C=M;O=A">Last modified</a>  <a href="?C=S;O=A">Size</a><hr>
<img src="/icons/back.gif" alt="[PARENTDIR]"> <a href="/">Parent Directory</a>                             -
<img src="/icons/compressed.gif" alt="[   ]"> <a href="final-de_nuke.dem.zip">final-de_nuke.dem.zip</a>   2026-12-26 21:40  7.3M
<img src="/icons/unknown.gif" alt="[   ]"> <a href="aim%20practice.dem">aim practice.dem</a>        2026-11-02 08:05  512K
<hr></pre></body></html>`;
  assert.deepEqual(read(apache), [
    'final-de_nuke | de_nuke | 2026-12-26 21:40 | 7.3 MB | https://site.test/demos/final-de_nuke.dem.zip',
    'aim practice |  | 2026-11-02 08:05 | 0.5 MB | https://site.test/demos/aim%20practice.dem',
  ]);
  const nginx = `<html><body><h1>Index of /demos/</h1><hr><pre><a href="../">../</a>
<a href="a.dem">a.dem</a>                                              27-Dec-2026 03:08             7626650
<a href="b.dem.gz">b.dem.gz</a>                                           01-Jan-2026 23:59               98304
</pre><hr></body></html>`;
  assert.deepEqual(read(nginx), ['a |  | 2026-12-27 03:08 | 7.3 MB | https://site.test/demos/a.dem', 'b |  | 2026-01-01 23:59 | 0.1 MB | https://site.test/demos/b.dem.gz']);
  const iis = '<pre><A HREF="/">[To Parent Directory]</A><br><br>12/27/2026  3:08 AM      7626650 <A HREF="/demos/a.dem">a.dem</A><br>  1/2/2026 11:59 PM      1048576 <A HREF="/demos/b.dem">b.dem</A><br></pre>';
  assert.deepEqual(read(iis), ['a |  | 2026-12-27 03:08 | 7.3 MB | https://site.test/demos/a.dem', 'b |  | 2026-01-02 23:59 | 1.0 MB | https://site.test/demos/b.dem']);
});

test('cards, lists, and lines in one cell of an old layout table', () => {
  assert.deepEqual(read(`<main><div class="grid"><div class="card"><h3>Red vs Blue</h3><p>de_train</p><p>27.12.2026 20:15</p><div><a href="/f/1.dem.zip">Get it</a></div></div>
    <div class="card"><h3>Blue vs Green</h3><p>de_cbble</p><p>03.04.2026</p><div><a href="/f/2.dem.zip">Get it</a></div></div></div></main>`),
  ['1 | de_train | 2026-12-27 20:15 |  | https://site.test/f/1.dem.zip', '2 | de_cbble | 2026-04-03 |  | https://site.test/f/2.dem.zip']);
  // (many old pages leave out the end tags)
  assert.deepEqual(read('<ul><li>de_nuke, 1 MB <a href=a.dem>x</a><li>de_train, 2,5 MB <a href=\'b.dem\'>y</a></ul>'),
    ['a | de_nuke |  | 1.0 MB | https://site.test/demos/a.dem', 'b | de_train |  | 2.5 MB | https://site.test/demos/b.dem']);
  const lines = Array.from({ length: 6 }, (_, i) => `<a href="files/m${i}.zip">demo ${i}</a> de_dust${i ? 2 : ''} (Dec ${i + 1}, 2026)<br>`).join('\n');
  assert.deepEqual(read(`<table><tr><td>menu</td><td>${lines}</td></tr></table>`).slice(0, 2),
    ['m0 | de_dust | 2026-12-01 |  | https://site.test/demos/files/m0.zip', 'm1 | de_dust2 | 2026-12-02 |  | https://site.test/demos/files/m1.zip']);
});

test('what 03/04/2026 means: the rest of the page tells, else no date is better than a wrong one', () => {
  const page = (...dates: string[]) => `<table>${dates.map((d, i) => `<tr><td>${d}</td><td><a href="${i}.dem">x</a></td></tr>`).join('')}</table>`;
  const dates = (html: string) => readDemoPage(html, HERE).demos.map((d) => d.date);
  assert.deepEqual(dates(page('03/04/2026', '27/12/2026')), ['2026-04-03', '2026-12-27']);
  assert.deepEqual(dates(page('03/04/2026', '12/27/2026')), ['2026-03-04', '2026-12-27']);
  assert.deepEqual(dates(page('03/04/2026 9:05 PM', '03/04/2026', '99/99/2026')), ['2026-03-04 21:05', '', '']);
});

test('a moment with a time zone is told in the one of this PC', () => {
  const t = new Date('2026-12-27T03:08:17-05:00'), two = (n: number) => String(n).padStart(2, '0');
  assert.equal(readDemoPage('<li><a href="a.dem">a</a> <time datetime="2026-12-27T03:08:17-05:00">today</time></li>', HERE).demos[0].date,
    `${t.getFullYear()}-${two(t.getMonth() + 1)}-${two(t.getDate())} ${two(t.getHours())}:${two(t.getMinutes())}`);
  assert.equal(readDemoPage('<li><a href="a.dem">a</a> <time datetime="2026-12-27">today</time></li>', HERE).demos[0].date, '2026-12-27');
});

test('links that only say that they are demos, when none names a file', () => {
  const html = '<table><tr><td><a href="/stats/m/69">2026-12-25 00:22</a></td><td>de_dust2</td><td>16 - 5</td><td><a href="/stats/m/69/demo/1">demo</a></td></tr><tr><td><a href="/stats/m/68">2026-12-24 23:37</a></td><td>de_train</td><td>16 - 9</td><td><a href="get.php?id=68">HLTV demo</a></td></tr></table><a href="/demos/2025">Demos of 2025</a>';
  assert.deepEqual(read(html), [
    '2026-12-25 00:22 de_dust2 16 - 5 | de_dust2 | 2026-12-25 00:22 |  | https://site.test/stats/m/69/demo/1',
    '2026-12-24 23:37 de_train 16 - 9 | de_train | 2026-12-24 23:37 |  | https://site.test/demos/get.php?id=68',
  ]);
  // they lead to the demos, or to something about them: a page with the files is better
  assert.equal(readDemoPage(html, HERE).files, false);
  assert.equal(readDemoPage('<a href="/demos/?q=a.dem.zip&recap=1">Recap</a>', 'https://site.test/').files, false);
});

test('a page that a script draws: the addresses in its data', () => {
  assert.deepEqual(read(String.raw`<div id="app"></div><script>window.data = {"demos":[{"url":"https:\/\/cdn.site.test\/HLTV-2612270232-de_mirage.dem.zip"},{"url":"/files/b-de_nuke.dem"},{"name":"c.dem"},{"url":"https://site.test/x.demo"}]}</script>`), [
    'HLTV-2612270232-de_mirage | de_mirage | 2026-12-27 02:32 |  | https://cdn.site.test/HLTV-2612270232-de_mirage.dem.zip',
    'b-de_nuke | de_nuke |  |  | https://site.test/files/b-de_nuke.dem',
  ]);
});

test('other downloads are no demos, and links the program does not follow are left out', () => {
  assert.deepEqual(read(`<a href="/files/anticheat.zip">Anticheat</a> <a href="/cs16-client.exe">Client</a> <a href="steam://connect/1.2.3.4">Join</a> <a href="ftp://site.test/a.dem">ftp</a> <a href="javascript:get('b.dem')">js</a>
    <a href="mailto:a@site.test?subject=c.dem">mail</a> <a href="#d.dem">here</a> <a href="http://[bad/e.dem">broken</a> <a href="/config.cfg">cfg</a>`), []);
  // a zip counts when something says that it holds a demo
  assert.deepEqual(readDemoPage('<a href="/files/anticheat.zip">x</a> <a href="/demos/final.zip">y</a> <a href="/files/cup-de_nuke.zip">z</a> <a href="/files/pov.zip">my demo</a>', HERE).demos.map((d) => d.name), ['final', 'cup-de_nuke', 'pov']);
});

test('files with the same name: two folders are two demos, links for sharing are none', () => {
  assert.deepEqual(readDemoPage('<a href="/2025/match.dem">1</a><a href="/2026/match.dem">2</a><a href="https://social.test/?u=https://site.test/2026/match.dem">share</a><a href="/2026/match.dem">again</a>', HERE).demos.map((d) => d.url),
    ['https://site.test/2025/match.dem', 'https://site.test/2026/match.dem']);
  // (the link for sharing can come first)
  assert.deepEqual(readDemoPage('<a href="https://social.test/?u=https://site.test/match.dem">share</a> <a href="/get.php?f=match.dem">get</a>', HERE).demos.map((d) => d.url), ['https://site.test/get.php?f=match.dem']);
});

test('the next page: by its word in other languages, never this page, another site or the last one', () => {
  const next = (html: string, at = HERE) => readDemoPage(html, at).next;
  assert.equal(next('<a href="?page=9">Last »</a><a href="?page=2">Next »</a>'), 'https://site.test/demos/?page=2');
  assert.equal(next('<a href="?s=2">Далее</a>'), 'https://site.test/demos/?s=2');
  assert.equal(next('<a href="?s=9">»</a><a href="?s=2">›</a>'), 'https://site.test/demos/?s=2');
  assert.equal(next('<head><link rel="next" href="/demos/p2"></head>'), 'https://site.test/demos/p2');
  assert.equal(next('<a href="?page=1">1</a><a href="?page=2">2</a><a href="?page=3">3</a>', `${HERE}?page=2`), 'https://site.test/demos/?page=3');
  assert.equal(next('<a href="#">Next</a><a href="https://other.test/?page=2">Next</a><a href="/team/2">2</a>'), null);
});

test('where the demos may be when a page has none, the likeliest first', () => {
  assert.deepEqual(readDemoPage('<a href="/">Home</a><a href="/downloads">Files</a><a href="/hltv/">HLTV</a><a href="https://other.test/demos">Demos</a><a href="https://demos.site.test/">All</a><a href="/style.css">demo</a><a href="/matches">Matches</a>', 'https://www.site.test/').near,
    ['https://www.site.test/hltv/', 'https://demos.site.test/', 'https://www.site.test/downloads', 'https://www.site.test/matches']);
});

test('maps and dates in the names of files', () => {
  for (const [name, map, date] of [
    ['HLTV-2612270232-de_dust2', 'de_dust2', '2026-12-27 02:32'], ['20441-2612280220-de_dust2_2006', 'de_dust2_2006', '2026-12-28 02:20'], ['x-2612270232-aim_ak-colt', 'aim_ak-colt', '2026-12-27 02:32'],
    ['PUG_PUG1_20261220_212834_de_inferno_PUG2_ID14', 'de_inferno', '2026-12-20 21:28'], ['pug_de_cpl_mill_final', 'de_cpl_mill', ''], ['de_dust2_2026-12-27', 'de_dust2', '2026-12-27'],
    ['de_nuke-20261227-1830', 'de_nuke', '2026-12-27 18:30'], ['red_vs_blue-de_dust2_2x2', 'de_dust2_2x2', ''], ['2026-12-27 18.05 cs_italy', 'cs_italy', '2026-12-27 18:05'], ['20261340_9999-de_aztec', 'de_aztec', ''],
    // (a Unix time is no date, and "decade" no map)
    ['1798335186-379226', '', ''], ['decade_of_frags', '', ''], ['match', '', ''],
  ]) assert.deepEqual([mapInName(name), dateInName(name)], [map, date], name);
});

test('the table of matches of kill-zone.net, and no other page is taken for one', () => {
  const row = (id: number, demo = true) => `<tr>\n<td data-v="1"><a href="/stats/match/${id}">2026-12-25 00:22</a></td>\n<td>de_dust2</td>\n<td class="n"><span class="ta">16</span> - <span class="tb">5</span></td>\n<td>new &amp; york</td>\n<td>${demo ? `<a href="/stats/match/${id}/demo/2">demo</a>` : ''}</td>\n</tr>`;
  const html = `<table class="sort"><tr><th>Date</th></tr>${row(69)}${row(68, false)}</table>`, at = 'https://kz.test/stats/';
  assert.deepEqual(parseMatchTable(html, at), [69, 68].map((id) => ({
    id, date: '2026-12-25 00:22', map: 'de_dust2', scoreA: 16, scoreB: 5, server: 'new & york', demoUrl: `https://kz.test/stats/match/${id}/demo/${id === 69 ? 2 : 1}`, pageUrl: `https://kz.test/stats/match/${id}`,
  })));
  const list = readList(html, at);
  assert.deepEqual([list.matches, list.demos.map((d) => [d.id, d.name, d.match])], [true, [69, 68].map((id) => [String(id), `match #${id}`, { id, scoreA: 16, scoreB: 5, server: 'new & york' }])]);
  assert.equal(readList('<a href="a.dem">a</a>', at).matches, false);
});

test('a page made to hang the program does not', () => {
  const n = MB / 2, fill = (s: string) => s.repeat(Math.ceil(n / s.length)), rows = (f: (i: number) => string) => Array.from({ length: 8_000 }, (_, i) => f(i)).join('');
  const pages = [
    '<div>', '<b><a href="a.dem">', '<', '<a ', '&#', '.dem', '/.dem', 'https://', '<!--', '<script>', '</div>', '<table><tr><td>', '<li>', '<time datetime="2026-12-27">', '1/2/2026 ', 'de_',
  ].map(fill).concat(...['b="c" ', 'x', '=', '/ ', ' ', '"', "'"].map((s) => `<a ${fill(s)}`), `<a href="${fill('x ')}`, `"/stats/match/${fill('<tr>')}`, `"/stats/match/${fill(`<tr>${'<td>'.repeat(2000)}</tr>`)}`,
    rows((i) => `<a href="/${i}/a.dem">x</a>`), rows((i) => `<a href="/s?n=${i}&f=a.dem">x</a>`), rows((i) => `<tr><td>de_nuke 2026-12-01<td><a href="/demo/${i}">demo</a>`), rows((i) => `<a href="/de_${'_'.repeat(230)}${i}.dem">x</a><br>`));
  for (const html of pages) {
    const t = performance.now();
    readList(html, HERE);
    const ms = performance.now() - t;
    assert.ok(ms < 3_000, `${Math.round(ms)} ms for ${html.slice(0, 60)}`);
  }
});
