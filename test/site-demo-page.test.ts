// The page about one demo: which of its links hands out the file (fileOf in server/sources/page.ts). The program follows that link
// without another click, so it has to be the right one: such a page can also show other demos, and links that do something.
//   node test/site-demo-page.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readDemoPage, type ReadOptions } from '../server/sources/page.ts';

const SITE = 'https://site.test';
const ONE: NonNullable<ReadOptions['one']> = { name: 'Rapid vs Nexus', file: false, map: 'de_nuke', date: '2026-12-27', url: `${SITE}/match/170`, page: `${SITE}/matches.php?cat=3` };
/** The file on such a page: its address, with "?" behind it when it is only the one that fits. */
const file = (body: string, o: Partial<typeof ONE> = {}) => { const one = { ...ONE, ...o }, f = readDemoPage(`<title>Rapid vs Nexus</title>${body}`, one.url, { one }).file; return f && `${f.url.replace(SITE, '')}${f.sure ? '' : ' ?'}`; };
const link = (href: string, text: string) => `<a href="${href}">${text}</a>`;
const HEAD = '<h1>Rapid vs Nexus</h1><p>de_nuke, 27.12.2026, 16:12</p>', MENU = `<ul><li>${link('/', 'Home')}</li><li>${link('/matches.php?cat=3', 'Matches')}</li><li>${link('/demos.php', 'Demos')}</li><li>${link('/downloads', 'Downloads')}</li></ul>`;

test('the "Download" with the number or the title of the match, whatever else the page shows', () => {
  const others = `<h3>Latest demos</h3>${[168, 167, 166].map((id) => `<p>Rapid vs Kings de_train ${link(`/get.php?id=${id}`, 'Download')}</p>`).join('')}`, get = `<p>${link('/get.php?id=170', 'Download')}</p>`;
  for (const body of [HEAD + get, MENU + HEAD + get, MENU + HEAD + get + others, MENU + others + HEAD + get]) assert.equal(file(body), '/get.php?id=170');
  assert.equal(file(MENU + HEAD + link('/match/rapid-vs-nexus/download', 'Download') + others, { url: `${SITE}/match/rapid-vs-nexus/` }), '/match/rapid-vs-nexus/download');
  // the list has the 3 as well: it is the category
  assert.equal(file(MENU + HEAD + get + link('/get.php?cat=3&id=9', 'Download'), { url: `${SITE}/match.php?cat=3&id=170` }), '/get.php?id=170');
});

test('the words on the button, in many languages and with more words around them', () => {
  for (const text of ['Download', 'Download now', 'Free download', 'Download this demo', 'Download (45 MB)', 'Download HLTV demo', 'Jetzt herunterladen', 'Descargar ahora', 'Pobierz teraz', 'T\u00e9l\u00e9charger', '\u0130ndir', 'Baixar', '\u0421\u043a\u0430\u0447\u0430\u0442\u044c', '\u0421\u043a\u0430\u0447\u0430\u0442\u044c \u0434\u0435\u043c\u043e', '<img src="d.png" alt="Download">'])
    for (const [href, want] of [['/get.php?id=170', '/get.php?id=170'], ['/get.php?id=512', '/get.php?id=512 ?']]) assert.equal(file(`${HEAD}<p>${link(href, text)}</p>`), want, text);
  // what does something, or hands out something else
  for (const [href, text] of [['/match/170/report', 'Report'], ['/match/170/finish', 'Finish'], ['/match/170/melden', 'Download melden'], ['/match/170/xyzzy', 'Demo'], ['/match/170/comments', 'Comments (3)'], ['/get.php?id=170', 'Download map'], ['/files/170.cfg', 'Download'], ['/demos.php?id=170', 'Demos']])
    assert.equal(file(`${HEAD}<p>${link(href, text)}</p>`), null, `${text} ${href}`);
});

test('the only packed file that is attached to a topic, unless its name says that it is something else', () => {
  const topic = (...names: string[]) => file(`${HEAD}${names.map((n, i) => `<p>${link(`/attachment.php?aid=${50 + i}`, n)} (45.2 MB, 12 views)</p>`).join('')}`, { url: `${SITE}/showthread.php?t=812` });
  for (const name of ['rapid_vs_nexus-de_nuke.zip', 'rapid_vs_nexus.zip', 'winter-cup-final.rar', 'pug-de_nuke.dem.zip']) assert.equal(topic(name), '/attachment.php?aid=50 ?', name);
  for (const name of ['de_nuke_winter.zip', 'rapid_vs_nexus-de_train.zip', 'rapid-2026-11-02.zip']) assert.equal(topic(name), null, name);
  assert.equal(topic('rapid_vs_nexus-1.zip', 'rapid_vs_nexus-2.zip'), null, 'nobody knows which one');
});

test('the only "Download" of the page, when it follows the map and the day of the match', () => {
  const get = link('/get.php?id=512', 'Download'), far = `<p>${'We had a good start. '.repeat(100)}</p>`;
  assert.equal(file(`${HEAD}<p>${get}</p>`), '/get.php?id=512 ?');
  for (const [what, body] of [['no day', `<h1>Rapid vs Nexus</h1><p>de_nuke</p>${get}`], ['no map', `<h1>Rapid vs Nexus</h1><p>27.12.2026</p>${get}`], ['above it', `${get}${HEAD}`], ['far below', `${HEAD}${far}${get}`], ['two of them', `${HEAD}${get} ${link('/get.php?id=513', 'Download')}`],
    ['a box of its own', `${HEAD}<h3>Demo of the week</h3><p>${get}</p>`], ['the setup of the game', `${HEAD}<p>${link('/files/cs16.exe', 'Download')}</p>`], ['the map', `${HEAD}<p>${link('/maps/17/de_nuke.zip', 'Download')}</p>`]]) assert.equal(file(body), null, what);
  // the demo was deleted: the site shows its front page, or its list
  for (const url of [`${SITE}/`, `${SITE}/index.php`, `${SITE}/matches.php?cat=3`, `${SITE}/files/pug-de_nuke.dem`]) assert.equal(file(`${HEAD}<p>${get}</p>`, { url }), null, url);
});

test('a blog: the day in the addresses is not the number of a match, and what stands beside the post is not its demo', () => {
  const POST = { name: 'Rapid vs Nexus (de_nuke) December 27, 2026', url: `${SITE}/2026/12/27/rapid-vs-nexus/`, page: `${SITE}/category/demos/` }, up = '/wp-content/uploads/2026/12';
  const post = (own: string, beside = '', o: Partial<typeof ONE> = {}) => file(`<article><h1>Rapid vs Nexus (de_nuke)</h1><p>December 27, 2026</p><p>We won 16:12.</p>${own}</article><aside>${beside}</aside>`, { ...POST, ...o });
  const box = (title: string, ...links: string[]) => `<section><h3>${title}</h3>${links.map((l) => `<p>${l}</p>`).join('')}</section>`;
  const others = [box('Demo of the month', `Kings vs Orbit ${link(`${up}/kings_vs_orbit-de_train.zip`, 'Download')}`), box('Newest demo', link(`${up}/kings_vs_orbit.zip`, 'Download')), box('Latest demos', link(`${up}/kings_vs_orbit-de_nuke.zip`, 'kings_vs_orbit-de_nuke.zip'), link(`${up}/titans-de_nuke.zip`, 'titans-de_nuke.zip')),
    box('Our config', link(`${up}/rapid-config.zip`, 'Download')), box('Comments', `kix: our last one ${link(`${up}/titans-de_nuke.zip`, 'Download')}`), `<div><div>Letzte Demos</div><ul><li>${link(`${up}/kings-orbit-de_nuke.zip`, 'Download')}</li></ul></div>`, `<p>Newest demo: ${link(`${up}/HLTV-2612272210-de_nuke.dem`, 'HLTV-2612272210-de_nuke.dem')}</p>`];
  for (const beside of others) {
    assert.equal(post(`<p>${link('/download/512/', 'Download')}</p>`, beside), '/download/512/ ?', beside);
    assert.equal(post(`<p>${link(`${up}/rapid-nexus.zip`, 'Download')}</p>`, beside), `${up}/rapid-nexus.zip ?`, beside);
    assert.equal(post('<p>The demo follows tomorrow.</p>', beside), null, beside);
    // the same where only the year is in the address, and where the list names no day
    assert.equal(post('<p>The demo follows tomorrow.</p>', beside, { url: `${SITE}/2026/rapid-vs-nexus/`, date: '' }), null, `${beside}, a year`);
  }
  // a title can say "last match" as well
  for (const title of ['Last match: Rapid vs Nexus', 'Match of the week: Nexus vs Rapid (de_nuke)']) assert.equal(file(`<h1>${title}</h1><p>de_nuke, 27.12.2026</p><p>${link('/get.php?id=512', 'Download')}</p>`), '/get.php?id=512 ?', title);
  // but a match can have the number of a year
  assert.equal(file(`${HEAD}<p>${link('/match/2015/download', 'Download')}</p>${box('Latest demos', link('/match/2014/download', 'Download'))}`, { url: `${SITE}/match/2015/` }), '/match/2015/download');
});

test('a demo that is not there any more: the page shows others, and none of them opens', () => {
  const FILE = { name: 'HLTV-2612272054-de_nuke', file: true, date: '2026-12-27 20:54', url: `${SITE}/get.php?id=17` }, gone = '<h1>File not found</h1><p>This demo was deleted.</p>';
  const row = (href: string, ...cells: string[]) => `<tr>${[...cells, link(href, 'Download')].map((c) => `<td>${c}</td>`).join('')}</tr>`;
  // another file of that evening on the same map, with or without a word about it
  for (const name of ['HLTV-2612272210-de_nuke.dem', 'HLTV-2612271905-de_nuke.dem', 'kings-vs-orbit-de_nuke.dem', 'kings_orbit.zip']) for (const word of ['', 'Newest demo: ']) assert.equal(file(`${gone}<p>${word}${link(`/files/${name}`, name)}</p>`, FILE), null, word + name);
  assert.equal(file(`${gone}<p>${link('/dl.php?f=pug-de_train.dem', 'pug-de_train.dem')}</p>`, { ...FILE, name: 'cup-final', map: '', date: '' }), null, 'no map in the list');
  // the list again, with a message in its address
  const list = `<h1>Demos</h1><table>${row('/demo.php?id=169', '27.12.2026', 'Rapid vs Kings', 'de_nuke')}${row('/demo.php?id=168', '27.12.2026', 'Titans vs 4Fun', 'de_train')}${row('/demo.php?id=167', '26.12.2026', 'Orbit vs Kings', 'de_nuke')}</table>`;
  const back = (o: Partial<typeof ONE>, at = '/demos.php?error=deleted') => { const one = { ...ONE, page: `${SITE}/demos.php`, url: `${SITE}/demo.php?id=170`, ...o }; return readDemoPage(`<title>Demos</title>${list}`, SITE + at, { one }).file; };
  assert.deepEqual([back({}), back({}, '/demo.php?id=170'), back({ name: '27.12.2026 de_nuke' })], [null, null, null]);
  // "/match/170/demo/1" and "/match/175/demo/1" are two matches, and so are two addresses of one form
  assert.equal(file(`${HEAD}<p>${link('/match/175/demo/1/download', 'Download')}</p>`, { url: `${SITE}/match/170/demo/1` }), '/match/175/demo/1/download ?', 'only one that fits');
  assert.equal(file(`<h1>x</h1><p>${link('/match/175/demo/1/download', 'Download')}</p>`, { url: `${SITE}/match/170/demo/1` }), null);
  assert.equal(file(`${HEAD}<p>${link('/match/171', 'Download')}</p>`), null, 'the next match');
  // one row for another match, on the same map a day before
  for (const teams of ['Rapid vs Kings', 'Kings vs Nexus', 'Titans vs 4Fun']) assert.equal(file(`${HEAD}<p>No demo.</p><table>${row('/get.php?id=512', teams, 'de_nuke', '26.12.2026')}</table>`), null, teams);
  assert.equal(file(`${HEAD}<table>${row('/get.php?id=512', 'Nexus vs Rapid', 'de_nuke', '27.12.2026')}</table>`), '/get.php?id=512 ?');
});

test('the file of the demo under another name, and the names of the teams written in another way', () => {
  const FILE = { name: 'HLTV-2612272054-de_nuke', file: true, date: '2026-12-27 20:54', url: `${SITE}/view.php?id=17` }, page = (href: string, text = 'Download') => file(`<h1>HLTV-2612272054-de_nuke.dem</h1><p>45 MB</p><p>${link(href, text)}</p>`, FILE);
  assert.equal(page('/files/1735340040_HLTV-2612272054-de_nuke.dem'), '/files/1735340040_HLTV-2612272054-de_nuke.dem');
  assert.equal(page('/files/hltv_2612272054_de_nuke.dem'), '/files/hltv_2612272054_de_nuke.dem');
  for (const name of ['demo.zip', 'rapid_nexus.zip']) assert.equal(page(`/files/${name}`), `/files/${name} ?`, name);
  assert.equal(page('/files/rapid_nexus-de_nuke.dem'), null);
  // of two that are attached the one that is called after both teams, also when a name is cut short
  const topic = (...names: string[]) => file(`${HEAD}${names.map((n, i) => `<p>${link(`/attachment.php?aid=${50 + i}`, n)}</p>`).join('')}`, { url: `${SITE}/showthread.php?t=812` });
  assert.equal(topic('kings_rapid-de_nuke.zip', 'rapid-nexus.zip'), '/attachment.php?aid=51 ?');
  assert.deepEqual(['rapid_vs_nxs-de_nuke.zip', 'nexus_vs_rapidgaming.zip', 'rapid_vs_kings-de_nuke.zip'].map((n) => topic(n)), ['/attachment.php?aid=50 ?', '/attachment.php?aid=50 ?', null]);
  // "Team A vs Team B" are no names
  assert.equal(file(`${HEAD}<p>${link('/files/rapid_vs_nexus-de_nuke.zip', 'Download')}</p>`, { name: 'Pug: Team A vs Team B' }), '/files/rapid_vs_nexus-de_nuke.zip ?');
});

test('a page about a demo that is made to keep the program busy does not', () => {
  const many = (n: number, f: (i: number) => string) => Array.from({ length: n }, (_, i) => f(i)).join('');
  for (const body of [many(20_000, (i) => `<p>Latest demos ${link(`/get.php?id=${1000 + (i % 199)}`, 'Download')}</p>`), `${'<div>Latest demos<br>'.repeat(190)}${many(199, (i) => `<p>${link(`/get.php?id=${1000 + i}`, 'Download')}</p>`)}`,
    many(20_000, (i) => `<h${1 + (i % 3)}>Latest demos</h${1 + (i % 3)}>`) + many(199, (i) => `<p>${link(`/get.php?id=${1000 + i}`, 'Download')}</p>`), many(5_000, (i) => `<p>${'aaa vs bbb '.repeat(50)}${link(`/get.php?id=${1000 + i}`, 'Download')}</p>`)]) {
    const t = performance.now();
    file(body);
    assert.ok(performance.now() - t < 3_000, `${Math.round(performance.now() - t)} ms for ${body.slice(0, 60)}`);
  }
});

test('a link with a word beside the name of the file is not the file, and other files do not take the place of the "Download"', () => {
  const name = 'HLTV-2612272105-de_nuke.dem';
  for (const verb of ['Delete', 'Bri\u0161i', 'Odstrani', 'Trinti', 'Xyzzy']) for (const [its, want] of [[`/rec/${name}`, `/rec/${name} ?`], ['/get.php?id=170', '/get.php?id=170']]) assert.equal(file(`${HEAD}<p>${link(its, 'Download')} ${link('/hltv.php?x=170', `${verb} ${name}`)}</p>`), want, `${verb} ${its}`);
  assert.equal(file(`${HEAD}<p>${link('/hltv.php?x=170', `Xyzzy ${name}`)}</p>`), null);
  // the "Download" of the match before the game, a configuration, or a zip further down
  const get = `<p>${link('/download.php?fileID=512', 'Download')}</p>`;
  for (const other of [`<div>${link('/files/cs16_full.zip', 'Download CS 1.6')}</div>`, `<p>kix: ${link('/uploads/kix_config.zip', 'kix_config.zip')}</p>`, `<p>${link('/files/screens_170kb.zip', 'Download')}</p>`]) assert.equal(file(HEAD + get + other), '/download.php?fileID=512 ?', other);
  // but the zip of a topic, which stands before the "Download" of something else
  assert.equal(file(`${HEAD}<p>${link('/attachment.php?aid=50', 'rapid_vs_nexus.zip')}</p><div>${link('/downloads.php?cat_id=3', 'Download')}</div>`, { url: `${SITE}/showthread.php?t=812` }), '/attachment.php?aid=50 ?');
});
