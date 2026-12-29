// The reader that finds the demos on the page of any web site (server/sources/page.ts), and the one for the
// matches of kill-zone.net. The pages are written after real ones, with made-up names.
//   node test/site-pages.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseMatchTable } from '../server/sources/killzone.ts';
import { dateInName, mapInName, sizeInText } from '../server/sources/facts.ts';
import { readDemoPage } from '../server/sources/page.ts';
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

test('several demos in one row, card or article: each has its own map and size, and what is said once counts for all', () => {
  assert.deepEqual(read(`<table><tr><td>27.12.2026</td><td>Red vs Blue</td><td>de_dust2, de_nuke, de_train</td><td><a href="/d/red-blue-de_dust2.dem.zip">Map 1</a> (45 MB)
    <a href="/d/red-blue-de_nuke.dem.zip">Map 2</a> (38 MB) <a href="/d/decider.dem.zip">Map 3</a></td></tr></table>`), [
    'red-blue-de_dust2 | de_dust2 | 2026-12-27 | 45.0 MB | https://site.test/d/red-blue-de_dust2.dem.zip',
    'red-blue-de_nuke | de_nuke | 2026-12-27 | 38.0 MB | https://site.test/d/red-blue-de_nuke.dem.zip',
    // (the row has three maps, so nobody can tell which one this is)
    'decider |  | 2026-12-27 |  | https://site.test/d/decider.dem.zip',
  ]);
  assert.deepEqual(read(`<article><header><h2>Cup finals</h2><time datetime="2026-12-20">December 20</time></header><p>Map 1, de_dust2: <a href="/u/final1.dem.zip">download</a> (45 MB)</p>
    <p>Map 2, de_nuke: <a href="/u/final2.dem_.zip">download</a> (38 MB)</p></article>`), [
    'final1 | de_dust2 | 2026-12-20 | 45.0 MB | https://site.test/u/final1.dem.zip', 'final2 | de_nuke | 2026-12-20 | 38.0 MB | https://site.test/u/final2.dem_.zip']);
});

test('the only demo of a page: the files beside it say nothing about it', () => {
  assert.deepEqual(read(`<h1>Index of /match-12/</h1><hr><pre><a href="../">../</a>
<a href="chat.txt">chat.txt</a>                                           02-Jan-2020 10:00               15320
<a href="de_dust2.bsp">de_dust2.bsp</a>                                       05-Mar-2003 12:00             1826260
<a href="final.dem">final.dem</a>                                          27-Dec-2026 03:08            47185920
</pre>`), ['final |  | 2026-12-27 03:08 | 45.0 MB | https://site.test/demos/final.dem']);
  assert.deepEqual(read('<div class="list"><div>26.12.2026 de_dust2 Red - Blue 16:3 no demo</div><div>27.12.2026 de_nuke Red - Green 16:12 <a href="rg.dem">demo</a></div></div>'), ['rg | de_nuke | 2026-12-27 |  | https://site.test/demos/rg.dem']);
});

test('forums and scripts: the name of the file is only in the text, in the row or in the title of the link', () => {
  const at = 'https://site.test/forum/thread.php?t=77';
  for (const [what, html, demo] of [
    ['phpBB', '<dl class="file"><dt><a class="postlink" href="./download/file.php?id=123">pug-de_dust2.dem.zip</a></dt><dd>(7.3 MiB) Downloaded 12 times</dd></dl>', 'pug-de_dust2 | de_dust2 |  | 7.3 MB | https://site.test/forum/download/file.php?id=123'],
    ['vBulletin', '<a href="attachment.php?attachmentid=812&amp;d=1798335186">cup-de_inferno.dem.zip</a> (12.1 MB, 34 views)', 'cup-de_inferno | de_inferno |  | 12.1 MB | https://site.test/forum/attachment.php?attachmentid=812&d=1798335186'],
    ['SMF', '<a href="/index.php?action=dlattach;topic=12.0;attach=34"><img src="clip.gif" alt="*" />&nbsp;match-de_nuke.dem</a> (7300.12 kB - downloaded 3 times.)', 'match-de_nuke | de_nuke |  | 7.1 MB | https://site.test/index.php?action=dlattach;topic=12.0;attach=34'],
    ['MyBB', '<fieldset><a href="attachment.php?aid=12" target="_blank" title="">pug-de_dust2.dem.zip</a> (Size: 7.3 MB / Downloads: 3)</fieldset>', 'pug-de_dust2 | de_dust2 |  | 7.3 MB | https://site.test/forum/attachment.php?aid=12'],
    ['XenForo', '<ul><li class="file"><a class="file-preview" href="/attachments/pug-dem-zip.123/"><span></span></a><div><span title="pug-de_dust2.dem.zip">pug-de_dust2.dem.zip</span><div>7.3 MB <span>Views: 12</span></div></div></li></ul>', 'pug-de_dust2 | de_dust2 |  | 7.3 MB | https://site.test/attachments/pug-dem-zip.123/'],
    ['a picture with a title', '<table><tr><td>de_nuke</td><td><a href="dl.php?id=5" title="final.dem"><img src="dl.png"></a></td></tr></table>', 'final | de_nuke |  |  | https://site.test/forum/dl.php?id=5'],
    ['the name in a cell of its own', '<table><tr><td>red blue de_nuke.dem</td><td>45 MB</td><td><a href="dl.php?id=5"><img alt="Download"></a></td></tr></table>', 'red blue de_nuke | de_nuke |  | 45.0 MB | https://site.test/forum/dl.php?id=5'],
    ['a file host', '<li>27.12.2026 <a href="https://www.files.test/file/abc123/pug-de_dust2.dem.zip/file">Download</a></li>', 'pug-de_dust2 | de_dust2 | 2026-12-27 |  | https://www.files.test/file/abc123/pug-de_dust2.dem.zip/file'],
    ['a button with a script', '<li>de_nuke <button onclick="location.href=\'get.php?file=pug-de_nuke.dem\'">Download</button></li>', 'pug-de_nuke | de_nuke |  |  | https://site.test/forum/get.php?file=pug-de_nuke.dem'],
    ['a link that waits for a script', '<li>de_nuke 27.12.2026 7.3 MB <a href="#" data-downloadurl="https://site.test/download/pug/?id=1234">Download demo</a></li>', 'de_nuke 27.12.2026 7.3 MB | de_nuke | 2026-12-27 | 7.3 MB | https://site.test/download/pug/?id=1234'],
  ]) assert.deepEqual(read(html, at), [demo], what);
});

test('"download.php?id=5" is a demo on a page about demos, or beside a demo, and nowhere else', () => {
  const rows = '<table><tr><td><a href="/team/3">Red vs Blue</a></td><td>de_dust2</td><td>27.12.2026</td><td>45 MB</td><td><a href="download.php?id=5">Download</a></td></tr></table>', demo = ['Red vs Blue de_dust2 27.12.2026 45 MB | de_dust2 | 2026-12-27 | 45.0 MB | https://site.test/download.php?id=5'];
  assert.deepEqual(read(rows, 'https://site.test/demos.php'), demo);
  assert.deepEqual(read(`<h1>HLTV demos</h1>${rows}`, 'https://site.test/page.php'), demo);
  assert.deepEqual(read(`<h1>Maps</h1>${rows}`, 'https://site.test/page.php'), []);
  for (const link of ['getdemo.php?id=5', 'download.php?demoID=5', 'demo/5']) assert.equal(readDemoPage(rows.replace('download.php?id=5', link), 'https://site.test/page.php').demos.length, 1, link);
  // the link to the match counts when the row has no better one, and both links to one demo count once
  assert.deepEqual(readDemoPage('<h1>Demos</h1><ul><li>de_nuke <a href="/match/7">Red vs Blue</a></li><li>de_train <a href="/demo/8">Red vs Green</a> <a href="/demo/8/download">Download</a></li></ul>', 'https://site.test/').demos.map((d) => [d.name, d.url]),
    [['de_train Red vs Green', 'https://site.test/demo/8/download']]);
});

test('a page that is not about demos has none, whatever stands on it', () => {
  const li = (s: string[]) => `<ul>${s.map((x) => `<li>${x}</li>`).join('')}</ul>`, none = (what: string, html: string, at = 'https://site.test/page.php') => assert.deepEqual(read(html, at), [], what);
  const news = li([27, 26, 25].map((d) => `${d}.12.2026 <a href="/news/${d}">Cup final tonight</a>`));
  none('news beside a heading about demos', `<h1>Clan</h1>${news}<h3>Latest demos</h3><p>soon</p>`);
  none('a page of demos without any', `<h1>Demos</h1><p>No demos yet</p>${news}`, 'https://site.test/demos.php');
  none('one forum of many is called "Demos"', li(['General', 'Demos', 'Servers'].map((n, i) => `<a href="viewforum.php?f=${i}">${n}</a> 12 topics, last post 26.12.2026`)));
  none('a post about recording demos', '<h2><a href="/2026/12/how-to-record-a-demo/">How to record a demo</a></h2><p>20.12.2026</p><h2><a href="/2026/11/new-server/">New server</a></h2><p>2.11.2026</p>', 'https://site.test/blog/');
  none('a server that is an HLTV', li(['HLTV of the pug', 'Public', 'Deathmatch'].map((n, i) => `<a href="/server/${i}">${n}</a> de_nuke 27.12.2026`)));
  none('maps and tools', li(['aim_ak-colt.zip', 'de_rats-1337.zip', 'de_dust2-winter.zip', 'hltv-autorecord.zip', 'demo-player.zip'].map((f) => `<a href="/files/${f}">${f.slice(0, -4)}</a> 27.12.2026 1.2 MB`)), 'https://site.test/downloads.php');
  none('an older version of an article', 'This page was last edited on 27 December 2026. <a href="/index.php?title=HLTV&oldid=123">Permanent link</a>', 'https://site.test/wiki/HLTV');
  // in a table of matches only the ones with a demo count
  const match = (i: number, demo: string) => `<tr><td>${28 - i}.12.2026</td><td><a href="/match/${i}">Red vs Blue</a></td><td>de_nuke</td><td>${demo}</td></tr>`;
  assert.deepEqual(readDemoPage(`<h1>Matches and demos</h1><table>${match(1, '<a href="/f/a.dem.zip">demo</a>')}${[2, 3, 4, 5].map((i) => match(i, 'expired')).join('')}</table>`, 'https://site.test/matches').demos.map((d) => d.name), ['a']);
});

test('a page about demos with plain zips, or with words in its links: every one of them', () => {
  const rows = (href: (n: string) => string) => ['nexus', 'kings', 'orbit'].map((n, i) => `<tr><td>${27 - i}.12.2026</td><td>Rapid vs ${n}</td><td>de_nuke</td><td><a href="${href(n)}">Download</a></td></tr>`).join('');
  for (const href of [(n: string) => `files/vs_${n}.zip`, (n: string) => `https://files.test/${n}.rar`, (n: string) => `/download/rapid-vs-${n}/`]) {
    assert.deepEqual(readDemoPage(`<title>HLTV demos</title><table>${rows(href)}</table>`, 'https://site.test/hltv.html').demos.map((d) => [d.name, d.map, d.date]), ['nexus', 'kings', 'orbit'].map((n, i) => [`${27 - i}.12.2026 Rapid vs ${n} de_nuke`, 'de_nuke', `2026-12-${27 - i}`]), href('x'));
  }
  // a short list of cards is not one card
  const cards = [1, 2, 3].map((i) => `<div class="demo"><h3>Rapid vs team ${i}</h3><p>de_nuke</p><a href="/demo/rapid-vs-team-${i}-${'abc'[i - 1]}/">Download</a></div>`).join('');
  assert.deepEqual(readDemoPage(cards, HERE).demos.map((d) => d.name), [1, 2, 3].map((i) => `Rapid vs team ${i} de_nuke`));
  // a link that only says "Download demo" is enough for a zip, on the page of a match for example
  assert.deepEqual(readDemoPage('<h1>Red vs Blue</h1><a href="/files/5521.zip">Download demo</a>', 'https://site.test/match/7').demos.map((d) => d.url), ['https://site.test/files/5521.zip']);
});

test('a list of matches with a "Demo" in each row, whatever else the site links in the same way', () => {
  const maps = ['de_dust2', 'de_nuke', 'de_train'], list = (match: string, demo: string, more = '', menu = '') => `<title>Rapid - Matches</title>${menu}<h1>Matches</h1><table>${maps.map((m, i) => `<tr><td>${27 - i}.12.2026</td><td><a href="${match}${50 - i}">Rapid vs Nexus</a></td><td>${m}</td><td><a href="${demo}${90 - i}">Demo</a>${more.replace('#', String(190 - i))}</td></tr>`).join('')}</table>`;
  for (const [match, demo, more, menu] of [
    ['/index.php?page=match&id=', '/index.php?page=download&id='], ['/match.php?id=', '/download.php?id=', '', '<a href="/download.php?id=3">Server config</a>'],
    ['/match.php?id=', '/download.php?id=', ' <a href="/download.php?id=#">Log</a>'], ['/match/', '/files/', ' <a href="/files/#">Screenshot</a>'],
  ]) assert.deepEqual(readDemoPage(list(match, demo, more, menu), 'https://site.test/matches.php').demos.map((d) => [d.url.replace('https://site.test', ''), d.map]), maps.map((m, i) => [`${demo}${90 - i}`, m]), demo);
});

test('a heading says what a page is about, also with a link in it, unless it is the title of something else', () => {
  const rows = '<table><tr><td>27.12.2026</td><td>de_nuke</td><td><a href="/download.php?id=90">Download</a></td></tr><tr><td>26.12.2026</td><td>de_train</td><td><a href="/download.php?id=89">Download</a></td></tr></table>';
  const count = (heading: string) => readDemoPage(`<title>Rapid clan</title>${heading}${rows}`, 'https://site.test/downloads.php?cat_id=3').demos.length;
  for (const h of ['<h2>HLTV demos</h2>', '<h2><a href="/downloads.php">Downloads</a> &raquo; HLTV demos</h2>', '<h1>HLTV demos <a href="/rss.php"><img src="/rss.png"></a></h1>', '<h2><a href="/downloads.php?cat_id=3">HLTV demos</a></h2>']) assert.equal(count(h), 2, h);
  for (const h of ['<h2>Plugins</h2>', '<h2><a href="/news/5">How to record a demo</a></h2>', '<a href="/news/5"><h3>How to record a demo</h3></a>']) assert.equal(count(h), 0, h);
});

test('pages in Polish, Russian, Turkish, German, French, Spanish, Portuguese and Romanian', () => {
  for (const [page, href, text] of [['dema.php', 'pobierz.php?id=5', 'Pobierz'], ['load/demki/', '/load/0-0-5', 'Скачать демо'], ['demolar.php', 'indir.php?id=5', 'İndir'], ['demos.php', 'laden.php?id=5', 'Herunterladen'],
    ['demos.php', 'dl.php?id=5', 'T&eacute;l&eacute;charger'], ['demos.php', 'descargar.php?id=5', 'Descargar'], ['demos.php', 'baixar.php?id=5', 'Baixar'], ['demo.php', 'descarca.php?id=5', 'Descarcă']]) {
    assert.deepEqual(readDemoPage(`<table><tr><td>27.12.2026</td><td>de_nuke</td><td><a href="${href}">${text}</a></td></tr></table>`, `https://site.test/${page}`).demos.map((d) => [d.map, d.date]), [['de_nuke', '2026-12-27']], text);
  }
  assert.deepEqual(read('<li>de_nuke <a href="M&uuml;ller-K&ouml;ln.dem.zip">M&Uuml;LLER vs K&ouml;ln</a></li>'), ['Müller-Köln | de_nuke |  |  | https://site.test/demos/M%C3%BCller-K%C3%B6ln.dem.zip']);
});

test('"Download demo" in other languages is enough for a zip that says nothing itself', () => {
  for (const text of ['Download demo', 'Demo herunterladen', 'Pobierz demo', 'Скачать HLTV демо', 'Demo indir', 'Descargar demo', 'Baixar demo', 'Descarcă demo']) {
    assert.deepEqual(readDemoPage(`<h1>Red vs Blue</h1><p>de_nuke, 16:12</p><p><a href="/files/5521.zip">${text}</a></p>`, 'https://site.test/match/7').demos.map((d) => d.url), ['https://site.test/files/5521.zip'], text);
  }
});

test('the names of the months in other languages', () => {
  const date = (said: string) => readDemoPage(`<title>HLTV demos</title><li>${said} - Red vs Blue - <a href="/get/90/">Download</a></li>`, HERE).demos.map((d) => d.date);
  for (const [said, day] of [['5. Juli 2026', '07-05'], ['5. Januar 2026', '01-05'], ['5. März 2026', '03-05'], ['5 novembre 2026', '11-05'], ['5 août 2026', '08-05'], ['5 de julio de 2026', '07-05'], ['5 dezembro 2026', '12-05'], ['5 maart 2026', '03-05'],
    ['5 maja 2026', '05-05'], ['5. června 2026', '06-05'], ['5 octombrie 2026', '10-05'], ['5 Ağustos 2026', '08-05'], ['5 июля 2026', '07-05'], ['5. marraskuuta 2026', '11-05'], ['Jul 5, 2026', '07-05'], ['July 5th 2026', '07-05']]) assert.deepEqual(date(said), [`2026-${day}`], said);
  for (const said of ['5. marras 2026', '5. Runde 2026', '5 mix 2026']) assert.deepEqual(date(said), [], said);
});

test('dates as Hungary, the Czech Republic, France and Russia write them', () => {
  for (const [said, day] of [['2026. december 27.', '2026-12-27'], ['2026. dec. 5. 21:30', '2026-12-05 21:30'], ['27. 12. 2026', '2026-12-27'], ['1er décembre 2026', '2026-12-01'], ['27 нояб. 2026', '2026-11-27'], ['5 сент. 2026', '2026-09-05'], ['1 февр. 2026 21:05', '2026-02-01 21:05']]) {
    assert.deepEqual(readDemoPage(`<title>Demos</title><table><tr><td>${said}</td><td><a href="/letoltes.php?id=90">Letöltés</a></td></tr></table>`, HERE).demos.map((d) => d.date), [day], said);
  }
});

test('a score is no time, the day a poster joined is no day of a demo, and a word like a map is none beside a map', () => {
  const one = (html: string) => { const [d] = readDemoPage(html, HERE).demos; return [d.map, d.date]; };
  assert.deepEqual(one('<table><tr><td>27.12.2026</td><td>16:12</td><td>de_nuke</td><td><a href="a.dem.zip">Demo</a></td></tr></table>'), ['de_nuke', '2026-12-27']);
  assert.deepEqual(one('<div><p>Joined: Mon Mar 05, 2012 1:08 pm</p><p>by kix, Sat Dec 26, 2026 9:12 pm</p><p><a href="a.dem.zip">a.dem.zip</a></p></div>'), ['', '']);
  assert.deepEqual(one('<table><tr><td>de_nuke</td><td>27. marras 2026</td><td><a href="cs_match_77.dem">Demo</a></td></tr></table>'), ['de_nuke', '']);
  assert.deepEqual(one('<li><a href="cs_match_77.dem">Demo</a></li>'), ['', '']);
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
  // a zip counts when something says that it holds a demo; one that is called like a map is the map
  assert.deepEqual(read('<h1>Maps</h1><a href="/maps/de_westwood.zip">de_westwood</a> <a href="/files/cs_mice.zip">cs_mice</a>', 'https://site.test/downloads'), []);
  assert.deepEqual(readDemoPage('<a href="/files/anticheat.zip">x</a> <a href="/demos/final.zip">y</a> <a href="/files/cup-de_nuke.zip">z</a> <a href="/files/pov.zip">my demo</a>', HERE).demos.map((d) => d.name), ['final', 'cup-de_nuke', 'pov']);
});

test('files with the same name: two folders are two demos, links for sharing are none', () => {
  assert.deepEqual(readDemoPage('<a href="/2025/match.dem">1</a><a href="/2026/match.dem">2</a><a href="https://social.test/?u=https://site.test/2026/match.dem">share</a><a href="/2026/match.dem">again</a>', HERE).demos.map((d) => d.url),
    ['https://site.test/2025/match.dem', 'https://site.test/2026/match.dem']);
  // one script for all: another number is another demo, another way to look at it is not
  assert.deepEqual(readDemoPage('<a href="get.php?match=15&file=hltv.dem">1</a><a href="get.php?match=16&file=hltv.dem">2</a><a href="view.php?file=x.dem">x</a><a href="/f/x.dem"><img></a><a href="/f/x.dem">Get</a>', HERE).demos.map((d) => d.url),
    ['https://site.test/demos/get.php?match=15&file=hltv.dem', 'https://site.test/demos/get.php?match=16&file=hltv.dem', 'https://site.test/f/x.dem']);
  assert.deepEqual(readDemoPage('<li><a href="/get/15?name=hltv.dem">1</a></li><li><a href="/get/16?name=hltv.dem">2</a></li><li><a href="/dl/7">a.dem</a></li><li><a href="/dl/8">a.dem</a></li>', HERE).demos.map((d) => d.url.slice(17)), ['/get/15?name=hltv.dem', '/get/16?name=hltv.dem', '/dl/7', '/dl/8']);
  // (the link for sharing can come first)
  assert.deepEqual(readDemoPage('<a href="https://social.test/?u=https://site.test/match.dem">share</a> <a href="/get.php?f=match.dem">get</a>', HERE).demos.map((d) => d.url), ['https://site.test/get.php?f=match.dem']);
});

test('the next page: by its word in other languages, never this page, another site or the last one', () => {
  const next = (html: string, at = HERE) => readDemoPage(html, at).next;
  assert.equal(next('<a href="?page=9">Last »</a><a href="?page=2">Next »</a>'), 'https://site.test/demos/?page=2');
  assert.equal(next('<a href="?p=2">Далее</a>'), 'https://site.test/demos/?p=2');
  assert.equal(next('<a href="?p=9">»</a><a href="?p=2">›</a>'), 'https://site.test/demos/?p=2');
  assert.equal(next('<head><link rel="next" href="/demos/p2"></head>'), 'https://site.test/demos/p2');
  assert.equal(next('<a href="?page=1">1</a><a href="?page=2">2</a><a href="?page=3">3</a>', `${HERE}?page=2`), 'https://site.test/demos/?page=3');
  assert.equal(next('<a href="#">Next</a><a href="https://other.test/?page=2">Next</a><a href="/team/2">2</a>'), null);
  // WordPress goes back in time, others hide the word in a picture or a title
  for (const older of ['&larr; Older posts', '« Older Entries', '<span>&laquo;</span> Ältere Beiträge']) assert.equal(next(`<a href="/page/2/">${older}</a>`), 'https://site.test/page/2/', older);
  for (const link of ['<a href="?page=2" aria-label="Next">&raquo;</a>', '<a href="?page=2"><img src="n.gif" alt="Next"></a>', '<a class="next page-numbers" href="?page=2"><i></i></a>', '<a href="?page=2">Next 25 demos »</a>', '<a href="?page=2">[2]</a>']) assert.equal(next(link), 'https://site.test/demos/?page=2', link);
  for (const words of ['Load more', 'Page 2', 'Página siguiente', 'Page suivante', 'Další stránka', 'Вперёд', 'Następna strona', '下一页']) assert.equal(next(`<a href="?page=2">${words}</a>`), 'https://site.test/demos/?page=2', words);
  // the page after this one of a thread, not the next topic; and a "2" that is a vote or a count is not followed
  assert.equal(next('<a href="/i.php?topic=12.0;prev_next=next">next »</a><a href="/i.php?topic=12.15">2</a><a href="/i.php?topic=12.30">3</a>', 'https://site.test/i.php?topic=12.0'), 'https://site.test/i.php?topic=12.15');
  assert.equal(next('<a href="rate.php?demo=7&v=2">2</a><a href="?map=de_dust2">2</a>'), null);
  assert.equal(next('<a href="rate.php?demo=7&v=2">2</a><a href="?rowstart=15">2</a>'), 'https://site.test/demos/?rowstart=15');
  assert.equal(next('<a href="demos2.html">2</a><a href="demos3.html">3</a>', 'https://site.test/demos.html'), 'https://site.test/demos2.html');
  assert.equal(next('<a href="/demos/index/page:2">2</a>', 'https://site.test/demos'), 'https://site.test/demos/index/page:2');
  // a panel that numbers its recordings, and deletes the one whose number is clicked, has no second page
  const recordings = (href: (i: number) => string, pager = '') => readDemoPage(`<table>${[1, 2, 3].map((i) => `<tr><td><a href="${href(i)}">${i}</a></td><td><a href="/rec/HLTV-26122702${i}2-de_dust2.dem">Download</a></td></tr>`).join('')}</table>${pager}`, 'https://site.test/').next;
  for (const href of ['?delete=', '?weg=', '?page=1&del=', '?do=stop&id=']) assert.equal(recordings((i) => href + i), null, href);
  assert.equal(recordings((i) => `?weg=${i}`, '<a href="?x=2">2</a>'), null);
  assert.equal(recordings((i) => `?weg=${i}`, '<a href="?do=list&page=2">2</a>'), 'https://site.test/?do=list&page=2');
  // a page number with a name of its own, on a page whose address speaks of demos, too
  for (const at of ['/demos.php', '/hltv.php', '/index.php?site=demos', '/files.php']) for (const key of ['strona', 'sayfa', 'currentpage', 's', 'PAGEN_1', 'cstart', 'start_from', 'pageNum_rsDemos', 'nr']) {
    const more = `${at}${at.includes('?') ? '&' : '?'}${key}=2`, p = readDemoPage(`<ul><li><a href="/f/a-de_nuke.dem">a</a></li><li><a href="/f/b-de_nuke.dem">b</a></li></ul><p><a href="${at}">1</a> <a href="${more}">2</a></p>`, `https://site.test${at}`);
    // (an "s" or a "nr" can also be the number of a server: the person is asked)
    assert.deepEqual([p.next, p.maybe?.url ?? null], ['s', 'nr'].includes(key) ? [null, `https://site.test${more}`] : [`https://site.test${more}`, null], more);
  }
  // the "Next" of a gallery is not the one of the list, and a number in another place is not the page
  assert.equal(next('<a href="/gallery/4">Next</a><a href="?page=2">2</a>'), 'https://site.test/demos/?page=2');
  assert.equal(next('<a href="?map=5&page=2">2</a><a href="?map=5&page=6">6</a>', `${HERE}?map=5&page=1`), 'https://site.test/demos/?map=5&page=2');
  assert.equal(next('<a href="?page=2">2</a>', 'https://site.test/cup2026/'), 'https://site.test/cup2026/?page=2');
});

test('pages that are counted in demos, or from 0: the number of the page is the one that was read', () => {
  const page = (n: number, link: (i: number) => string) => Array.from({ length: 6 }, (_, i) => (i + 1 === n ? `<b>${n}</b>` : `<a href="${link(i)}">${i + 1}</a>`)).join(' ');
  for (const link of [(i: number) => `?start=${i * 25}`, (i: number) => `?offset=${i * 50}`, (i: number) => `?page=${i}`, (i: number) => `?perpage=20&page=${i + 1}`]) {
    const p = readDemoPage(page(3, link), HERE + link(2), { number: 3 });
    assert.deepEqual([p.next, p.number], [HERE + link(3), 3]);
  }
});

test('days that are about something else: the time in a name, the last download, since when somebody is a member', () => {
  const day = (html: string) => readDemoPage(`<title>Demos</title>${html}`, HERE).demos.map((d) => d.date);
  assert.deepEqual(day('<a href="/f/kix_de_train_26-12-2026_02-17.dem">x</a><a href="/f/pug-2026-12-26_02-17-de_nuke.dem">x</a>'), ['2026-12-26 02:17', '2026-12-26 02:17']);
  assert.deepEqual(day('<li><a href="/f/cup-de_nuke.dem.zip">cup-de_nuke.dem.zip</a> (34 mal heruntergeladen - zuletzt: 27. Dezember 2026, 11:08)</li>'), ['']);
  assert.deepEqual(day('<table><tr><td>kix<br>Registered: 2012-03-05</td><td>Today 11:08 <a href="/f/cup-de_nuke.dem.zip">cup-de_nuke.dem.zip</a></td></tr></table>'), ['']);
  assert.deepEqual(day('<li><a href="/f/cup-de_nuke.dem.zip">cup-de_nuke.dem.zip</a> zuletzt ge\u00e4ndert 27. Dezember 2026</li>'), ['2026-12-27']);
});

test('the first letter of a word in a colour of its own', () => {
  assert.deepEqual(readDemoPage('<a href="/load/"><font face="Arial"><font color="#ff0000">К</font>аталог файлов</font></a> <a href="/hltv"><b>D</b>emos</a> <a href="/w"><span>W</span>Rapid</a>', 'https://site.test/').pages.map((x) => x.name), ['Demos', 'Каталог файлов', 'W Rapid']);
});

test('where the demos may be when a page has none, the likeliest first', () => {
  const pages = (html: string, at: string) => readDemoPage(html, at).pages.map((p) => p.url);
  assert.deepEqual(pages('<a href="/">Home</a><a href="/downloads">Files</a><a href="/hltv/">HLTV</a><a href="https://www.hltv.org/">HLTV.org</a><a href="https://other.test/shop">Shop</a><a href="https://rapid.host.test/hltv/">HLTV demos</a><a href="https://demos.site.test/">All</a><a href="/style.css">demo</a><a href="/matches">Matches</a>', 'https://www.site.test/'),
    ['https://www.site.test/hltv/', 'https://demos.site.test/', 'https://rapid.host.test/hltv/', 'https://www.site.test/downloads', 'https://www.site.test/matches', 'https://www.hltv.org/']);
  // a menu that is one picture, a folder that is called like a command, and a free address that only shows the real site
  assert.deepEqual(pages('<map name="m"><area href="/home.html" alt="Home"><area href="/x.html" alt="HLTV Demos"></map>', 'https://site.test/'), ['https://site.test/x.html', 'https://site.test/home.html']);
  assert.deepEqual(pages('<a href="/hltv/rec/">HLTV Demos</a> <a href="/hltv/start/">HLTV</a> <a href="/hltv/rec/1">HLTV 1</a>', 'https://site.test/'), ['https://site.test/hltv/rec/']);
  assert.deepEqual(pages('<frameset><frame src="https://rapid.webspace.test/~rapid/"></frameset>', 'https://rapid.tk.test/'), ['https://rapid.webspace.test/~rapid/']);
  // old front pages are made of frames, or only send the reader on
  const inside = (html: string) => readDemoPage(html, 'https://site.test/').inside;
  assert.deepEqual(inside('<frameset><frame src="menu.html"><frame src="demos.html"><frame src="https://ads.test/"></frameset>'), ['https://site.test/menu.html', 'https://site.test/demos.html']);
  assert.deepEqual(inside('<meta http-equiv="refresh" content="0; url=/portal/">'), ['https://site.test/portal/']);
  // (four hundred at most, and one page once, by the name that says more)
  assert.equal(pages(Array.from({ length: 900 }, (_, i) => `<a href="/${i}/">Board ${i}</a>`).join(''), 'https://site.test/').length, 400);
  assert.deepEqual(readDemoPage('<a href="/x/"><img src="x.png" alt=""></a><a href="/x/">Our demos</a>', 'https://site.test/').pages, [{ name: 'Our demos', url: 'https://site.test/x/', mark: 4 }]);
  // the folders of a web server are pages, the newest first, whatever they are called
  for (const names of [['hltv1/', 'hltv2/', 'hltv3/'], ['de_dust2/', 'de_nuke/', 'de_train/'], ['25.12.2026/', '26.12.2026/', '27.12.2026/'], ['demos2024/', 'demos2025/', 'demos2026/']]) {
    const p = readDemoPage(`<title>clan.test - /hltv/</title><pre><a href="/">[To Parent Directory]</a>\n${names.map((n) => `27.12.2026 10:00 &lt;dir&gt; <a href="/hltv/${n}">${n.slice(0, -1)}</a>`).join('\n')}</pre>`, 'https://site.test/hltv/');
    assert.deepEqual([p.demos, p.pages.slice(0, 3).map((x) => x.name)], [[], names.map((n) => n.slice(0, -1)).reverse()], names[0]);
  }
});

test('no page is offered that does something or hands out a file, or that is about a demo of the list', () => {
  const near = (html: string) => readDemoPage(html, 'https://site.test/').pages.map((p) => p.url);
  const row = (more: string) => `<table><tr><td>HLTV-2612270232-de_dust2.dem</td><td><a href="/rec/HLTV-2612270232-de_dust2.dem">Download</a></td><td>${more}</td></tr></table>`;
  for (const more of ['<a href="/?delete=HLTV-2612270232-de_dust2.dem">Delete</a>', '<a href="/hltv.php?weg=17">x</a>', '<a href="/hltv/17/x">x</a>']) assert.deepEqual(near(row(more)), [], more);
  for (const link of ['<a href="/hltv/delete">Delete all</a>', '<a href="/demos/upload">Upload</a>', '<a href="/hltv.php?do=restart">HLTV</a>', '<a href="/demos/l%C3%B6schen">x</a>', '<a href="/logout?from=demos">x</a>', '<a href="/demos/a.dem">a</a>']) assert.deepEqual(near(link), [], link);
  // the page with all demos may stand right beside one
  assert.deepEqual(near('<p>Latest: <a href="/f/a-de_nuke.dem">a</a> - <a href="/demos/">All demos</a></p>'), ['https://site.test/demos/']);
});

test('maps and dates in the names of files', () => {
  for (const [name, map, date] of [
    ['HLTV-2612270232-de_dust2', 'de_dust2', '2026-12-27 02:32'], ['20441-2612280220-de_dust2_2006', 'de_dust2_2006', '2026-12-28 02:20'], ['x-2612270232-aim_ak-colt', 'aim_ak-colt', '2026-12-27 02:32'],
    ['PUG_PUG1_20261220_212834_de_inferno_PUG2_ID14', 'de_inferno', '2026-12-20 21:28'], ['pug_de_cpl_mill_final', 'de_cpl_mill', ''], ['de_dust2_2026-12-27', 'de_dust2', '2026-12-27'],
    ['de_nuke-20261227-1830', 'de_nuke', '2026-12-27 18:30'], ['red_vs_blue-de_dust2_2x2', 'de_dust2_2x2', ''], ['2026-12-27 18.05 cs_italy', 'cs_italy', '2026-12-27 18:05'], ['20261340_9999-de_aztec', 'de_aztec', ''],
    ['HLTV-2612270232-de_dust2-1', 'de_dust2', '2026-12-27 02:32'], ['x-2612270232-de_nuke_half2', 'de_nuke', '2026-12-27 02:32'], ['x-2612270232-de_nuke-red_vs_blue', 'de_nuke', '2026-12-27 02:32'],
    ['cs_pug_2026-12-27_de_nuke', 'de_nuke', '2026-12-27'], ['cs_mix_1', '', ''], ['final_cs_rio', 'cs_rio', ''], ['PUG_20261227_2130-de_clan1_mill', 'de_clan1_mill', '2026-12-27 21:30'], ['PUG_20261227_2130-cs_747', 'cs_747', '2026-12-27 21:30'], ['mix-surf_10x_reloaded', 'surf_10x_reloaded', ''], ['cup-35hp_2', '35hp_2', ''], ['mix_27-12-2026_20-1_de_lite', 'de_lite', '2026-12-27'], ['mix_05-12-2026_de_lite', 'de_lite', ''], ['x-20260231-de_nuke', 'de_nuke', ''],
    // (a Unix time is no date, and "decade" no map)
    ['1798335186-379226', '', ''], ['decade_of_frags', '', ''], ['match', '', ''],
  ]) assert.deepEqual([mapInName(name), dateInName(name)], [map, date], name);
});

test('sizes with a comma, a space or a letter only', () => {
  for (const [text, bytes] of [['7.3 MB', 7.3 * MB], ['7,3MB', 7.3 * MB], ['7,626 KB', 7626 * 1024], ['46 080 KB', 45 * MB], ['47,185,920 bytes', 45 * MB], ['12,100 MB', 12.1 * MB], ['1.2 GiB', 1.2 * 1024 * MB], ['x\t45.0M\ty', 45 * MB],
    ['4K with the AK', 0], ['ACE, 12M', 0], ['Dec 1, 2026', 0], ['MB', 0]] as [string, number][]) assert.equal(sizeInText(text, false), Math.round(bytes), text);
  for (const [line, bytes] of [['a.dem  2026-12-27 03:08  7.3M ', 7.3 * MB], ['a.dem   27-Dec-2026 03:08   7626650', 7626650], ['a.dem  2026-12-27 03:08  -', 0]] as [string, number][]) assert.equal(sizeInText(line, true), Math.round(bytes), line);
});

test('a heading ends with the end tag of any other heading, as in web browsers', () => {
  const rows = (map: string, ids: number[]) => ids.map((id) => `<p>27.12.2026 ${map} <a href="/get.php?id=${id}">Download</a></p>`).join('');
  assert.equal(readDemoPage(`<title>Downloads</title><h2>Demos</h1>${rows('de_nuke', [1, 2, 3])}<h2>Maps</h3>${rows('de_train', [4, 5, 6])}`, 'https://site.test/files.php').demos.length, 3);
});

test('end tags that were left out, names of tags that mean something to JavaScript, and an endless base', () => {
  for (const tag of ['<p>', '<font color=red>', '<span><b>', '<div>']) assert.equal(readDemoPage(Array.from({ length: 300 }, (_, i) => `${tag}<a href="d${i}.dem">demo</a> de_nuke`).join('\n'), HERE).demos.length, 300, tag);
  assert.deepEqual(read('<constructor __proto__="x"><a href="a.dem">&constructor;</a></constructor>'), ['a |  |  |  | https://site.test/demos/a.dem']);
  assert.deepEqual(read('<a href="a.dem">a</a>', `https://site.test/${'x'.repeat(5_000)}/`), []);
  assert.deepEqual(read(`<base href="/${'x'.repeat(5_000)}/"><base href="/files/"><a href="a.dem">a</a>`), ['a |  |  |  | https://site.test/files/a.dem']);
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
  // also when the site changes its look
  assert.deepEqual(readList(html.replaceAll('<tr>', '<tr class="row">').replaceAll('<td>', '<td class=c>').replaceAll('href="/stats', 'class="x" href="https://kz.test/stats'), at), list);
});

test('a page made to hang the program does not', () => {
  const n = MB / 2, fill = (s: string) => s.repeat(Math.ceil(n / s.length)), rows = (f: (i: number) => string) => Array.from({ length: 8_000 }, (_, i) => f(i)).join('');
  const pages = [
    '<div>', '<b><a href="a.dem">', '<', '<a ', '&#', '.dem', '/.dem', 'https://', '<!--', '<script>', '</div>', '<table><tr><td>', '<li>', '<time datetime="2026-12-27">', '1/2/2026 ', 'de_',
  ].map(fill).concat(...['b="c" ', 'x', '=', '/ ', ' ', '"', "'"].map((s) => `<a ${fill(s)}`), `<a href="${fill('x ')}`, `"/stats/match/${fill('<tr>')}`, `"/stats/match/${fill(`<tr>${'<td>'.repeat(2000)}</tr>`)}`,
    ...['.dem.', '1 234 ', '1/2/2026 ', 'de_a ', 'x.dem '].map((s) => rows((i) => `<tr><td>${s.repeat(Math.ceil(300 / s.length))}<td><a href="${i}.dem">x</a>`)), rows(() => `<a href="#" onclick="${'a.b/'.repeat(30)}">x</a>`),
    `<a href="a.dem">${fill('111 ')}</a>`, `${Array.from({ length: 190 }, (_, i) => `<button data-href="/demo/${i}">`).join('')}${fill('word ')}`,
    `<base href="/${fill('x')}">${rows((i) => `<a href=${i}>x</a>`)}`, `"/stats/match/<table><tr>${fill('<td><a href="/stats/match/1">1</a>')}`, `"/stats/match/<table>${rows(() => `<tr><td><a href="/stats/match/1">1</a><td>${'1'.repeat(60)}<td>- <td>x`)}`,
    `<title>Demos</title>${Array.from({ length: 200 }, (_, i) => `<a href="/go/${'a1'.repeat(950)}/x${i}">x</a>`).join('')}`, `<title>Demos</title>${rows((i) => `<a href="/${encodeURIComponent('\u0417\u0430\u043f\u0438\u0441\u0438 \u043d\u0430\u0448\u0435\u0433\u043e \u0441\u0435\u0440\u0432\u0435\u0440\u0430 \u0420\u0430\u043f\u0438\u0434 2026')}/${i}.dem">x</a>`)}`,
    `<title>Demos</title>${Array.from({ length: 199 }, (_, i) => `<p><a href="/file/${'abcdefghij'.repeat(190)}/${i}/a.dem/file">Download</a></p>`).join('')}`,
    `<title>Demos</title><ul><li>${'<span>'.repeat(20)}${rows((i) => `<b><a href="/x/${i}">HLTV ${i}x</a></b> `)}</li></ul>`, `<title>Demos</title>${rows((i) => `<a href="?page=2&k${i}=1">word${i}</a> `)}`, `<title>Demos</title>${rows((i) => `<h3>Tools</h3><a href="/x/${i}">Download</a>`)}`,
    rows((i) => `<a href="/${i}/a.dem">x</a>`), rows((i) => `<a href="/s?n=${i}&f=a.dem">x</a>`), rows((i) => `<tr><td>de_nuke 2026-12-01<td><a href="/demo/${i}">demo</a>`), rows((i) => `<a href="/de_${'_'.repeat(230)}${i}.dem">x</a><br>`));
  for (const html of pages) {
    const t = performance.now();
    readList(html, HERE);
    const ms = performance.now() - t;
    // (a second at most on a fast PC, three on a machine of GitHub on a bad day; one that hangs takes minutes)
    assert.ok(ms < 15_000, `${Math.round(ms)} ms for ${html.slice(0, 60)}`);
  }
});
