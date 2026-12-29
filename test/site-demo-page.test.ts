// The page about one demo: which of its links hands out the file (server/sources/onedemo.ts, certain.ts). The program follows that link without
// another click only when it is certain, because such a page can also show other demos, and links that do something. Else it asks.
//   node test/site-demo-page.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readDemoPage, type ReadOptions } from '../server/sources/page.ts';

const SITE = 'https://site.test';
const ONE: NonNullable<ReadOptions['one']> = { name: 'Rapid vs Nexus', file: false, map: 'de_nuke', date: '2026-12-27', url: `${SITE}/match/170`, page: `${SITE}/matches.php?cat=3` };
const read = (body: string, o: Partial<typeof ONE> = {}, title = 'Rapid vs Nexus') => { const one = { ...ONE, ...o }; return readDemoPage(`<title>${title}</title>${body}`, one.url, { one }); };
/** The address of the file on such a page, null when it is not certain. */
const file = (...a: Parameters<typeof read>) => read(...a).file?.url.replace(SITE, '') ?? null;
/** What the person is asked: the downloads in their order, "* " before the first one when something speaks for it. */
const asks = (...a: Parameters<typeof read>) => { const { file: f, choices, likely } = read(...a); return f ? `opens ${f.url}` : choices.map((c, i) => `${likely && !i ? '* ' : ''}${c.url.replace(SITE, '')}`); };
/** The same with their names. */
const called = (...a: Parameters<typeof read>) => read(...a).choices.map((c) => c.name);
const link = (href: string, text: string) => `<a href="${href}">${text}</a>`;
const HEAD = '<h1>Rapid vs Nexus</h1><p>de_nuke, 27.12.2026, 16:12</p>', MENU = `<ul><li>${link('/', 'Home')}</li><li>${link('/matches.php?cat=3', 'Matches')}</li><li>${link('/demos.php', 'Demos')}</li><li>${link('/downloads', 'Downloads')}</li></ul>`;

test('the "Download" with the number or the title of the match, whatever else the page shows', () => {
  const others = `<h3>Latest demos</h3>${[168, 167, 166].map((id) => `<p>Rapid vs Kings de_train ${link(`/get.php?id=${id}`, 'Download')}</p>`).join('')}`, get = `<p>${link('/get.php?id=170', 'Download')}</p>`;
  for (const body of [HEAD + get, MENU + HEAD + get, MENU + HEAD + get + others, MENU + others + HEAD + get]) assert.equal(file(body), '/get.php?id=170');
  assert.equal(file(MENU + HEAD + link('/match/rapid-vs-nexus/download', 'Download') + others, { url: `${SITE}/match/rapid-vs-nexus/` }), '/match/rapid-vs-nexus/download');
  // the list has the 3 as well: it is the category
  assert.deepEqual(asks(MENU + HEAD + get + link('/get.php?cat=3&id=9', 'Download'), { url: `${SITE}/match.php?cat=3&id=170` }), ['* /get.php?id=170', '/get.php?cat=3&id=9']);
  // another file of the same script beside it is another one
  assert.equal(file(MENU + HEAD + link('/get.php?id=9', 'Download') + get), '/get.php?id=170');
});

test('the words on the button, in many languages and with more words around them', () => {
  for (const text of ['Download', 'Download now', 'Free download', 'Download this demo', 'Download (45 MB)', 'Download HLTV demo', 'Jetzt herunterladen', 'Descargar ahora', 'Pobierz teraz', 'T\u00e9l\u00e9charger', '\u0130ndir', 'Baixar', '\u0421\u043a\u0430\u0447\u0430\u0442\u044c', '\u0421\u043a\u0430\u0447\u0430\u0442\u044c \u0434\u0435\u043c\u043e', '<img src="d.png" alt="Download">'])
    for (const [href, want] of [['/get.php?id=170', '/get.php?id=170'], ['/get.php?id=512', '/get.php?id=512']]) assert.equal(file(`${HEAD}<p>${link(href, text)}</p>`), want, text);
  // what does something, or hands out something else
  for (const [href, text] of [['/match/170/report', 'Report'], ['/match/170/finish', 'Finish'], ['/match/170/melden', 'Download melden'], ['/match/170/xyzzy', 'Demo'], ['/match/170/comments', 'Comments (3)'], ['/get.php?id=170', 'Download map'], ['/files/170.cfg', 'Download'], ['/demos.php?id=170', 'Demos']])
    assert.equal(file(`${HEAD}<p>${link(href, text)}</p>`), null, `${text} ${href}`);
});

test('the only packed file that is attached to a topic, unless its name says that it is something else', () => {
  const topic = (...names: string[]) => file(`${HEAD}${names.map((n, i) => `<p>${link(`/attachment.php?aid=${50 + i}`, n)} (45.2 MB, 12 views)</p>`).join('')}`, { url: `${SITE}/showthread.php?t=812` });
  for (const name of ['rapid_vs_nexus-de_nuke.zip', 'rapid_vs_nexus.zip', 'pug-de_nuke.dem.zip', '5f3a9c2e.zip', 'demo.zip']) assert.equal(topic(name), '/attachment.php?aid=50', name);
  // (a name that has nothing to do with the match: it can still be the one)
  assert.deepEqual(asks(`${HEAD}<p>${link('/attachment.php?aid=50', 'winter-cup-final.rar')}</p>`, { url: `${SITE}/showthread.php?t=812` }), ['* /attachment.php?aid=50']);
  for (const name of ['de_nuke_winter.zip', 'rapid_vs_nexus-de_train.zip', 'rapid-2026-11-02.zip']) assert.equal(topic(name), null, name);
  assert.equal(topic('rapid_vs_nexus-1.zip', 'rapid_vs_nexus-2.zip'), null, 'nobody knows which one');
});

test('the only "Download" of the page, when it stands below the match', () => {
  const get = link('/get.php?id=512', 'Download'), far = `<p>${'We had a good start. '.repeat(400)}</p>`;
  assert.equal(file(`${HEAD}<p>${get}</p>`), '/get.php?id=512');
  assert.equal(file(`${HEAD}<p>${'We had a good start. '.repeat(100)}</p><p>${get}</p>`), '/get.php?id=512', 'a long post');
  // where nobody names the teams its map and its day tell which match it is
  const pug = (body: string) => file(`<h1>Pug</h1>${body}<p>${get}</p>`, { name: '27.12.2026 de_nuke' }, 'Pugs');
  assert.deepEqual([pug('<p>de_nuke, 27.12.2026</p>'), pug('<p>de_nuke</p>'), pug('<p>27.12.2026</p>')], ['/get.php?id=512', null, null]);
  for (const [what, body] of [['above it', `${get}${HEAD}`], ['far below', `${HEAD}${far}${get}`], ['two of them', `${HEAD}${get} ${link('/get.php?id=513', 'Download')}`],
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
    assert.equal(post(`<p>${link('/download/512/', 'Download')}</p>`, beside), '/download/512/', beside);
    assert.equal(post(`<p>${link(`${up}/rapid-nexus.zip`, 'Download')}</p>`, beside), `${up}/rapid-nexus.zip`, beside);
    assert.equal(post('<p>The demo follows tomorrow.</p>', beside), null, beside);
    // the same where only the year is in the address, and where the list names no day
    assert.equal(post('<p>The demo follows tomorrow.</p>', beside, { url: `${SITE}/2026/rapid-vs-nexus/`, date: '' }), null, `${beside}, a year`);
  }
  // a title can say "last match" as well
  for (const title of ['Last match: Rapid vs Nexus', 'Match of the week: Nexus vs Rapid (de_nuke)']) assert.equal(file(`<h1>${title}</h1><p>de_nuke, 27.12.2026</p><p>${link('/get.php?id=512', 'Download')}</p>`), '/get.php?id=512', title);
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
  assert.equal(file(`${HEAD}<p>${link('/match/175/demo/1/download', 'Download')}</p>`, { url: `${SITE}/match/170/demo/1` }), '/match/175/demo/1/download', 'only one that fits');
  assert.equal(file(`<h1>x</h1><p>${link('/match/175/demo/1/download', 'Download')}</p>`, { url: `${SITE}/match/170/demo/1` }), null);
  assert.equal(file(`${HEAD}<p>${link('/match/171', 'Download')}</p>`), null, 'the next match');
  // one row for another match, on the same map a day before
  for (const teams of ['Rapid vs Kings', 'Kings vs Nexus', 'Titans vs 4Fun']) assert.equal(file(`${HEAD}<p>No demo.</p><table>${row('/get.php?id=512', teams, 'de_nuke', '26.12.2026')}</table>`), null, teams);
  assert.equal(file(`${HEAD}<table>${row('/get.php?id=512', 'Nexus vs Rapid', 'de_nuke', '27.12.2026')}</table>`), '/get.php?id=512');
});

test('the file of the demo under another name, and the names of the teams written in another way', () => {
  const FILE = { name: 'HLTV-2612272054-de_nuke', file: true, date: '2026-12-27 20:54', url: `${SITE}/view.php?id=17` }, page = (href: string, text = 'Download') => file(`<h1>HLTV-2612272054-de_nuke.dem</h1><p>45 MB</p><p>${link(href, text)}</p>`, FILE);
  assert.equal(page('/files/1735340040_HLTV-2612272054-de_nuke.dem'), '/files/1735340040_HLTV-2612272054-de_nuke.dem');
  assert.equal(page('/files/hltv_2612272054_de_nuke.dem'), '/files/hltv_2612272054_de_nuke.dem');
  for (const name of ['demo.zip', 'rapid_nexus.zip']) assert.equal(page(`/files/${name}`), `/files/${name}`, name);
  assert.equal(page('/files/rapid_nexus-de_nuke.dem'), null);
  // of two that are attached the one that is called after both teams, also when a name is cut short
  const topic = (...names: string[]) => file(`${HEAD}${names.map((n, i) => `<p>${link(`/attachment.php?aid=${50 + i}`, n)}</p>`).join('')}`, { url: `${SITE}/showthread.php?t=812` });
  assert.equal(topic('kings_rapid-de_nuke.zip', 'rapid-nexus.zip'), '/attachment.php?aid=51');
  assert.deepEqual(['rapid_vs_nxs-de_nuke.zip', 'nexus_vs_rapidgaming.zip', 'rapid_vs_kings-de_nuke.zip'].map((n) => topic(n)), ['/attachment.php?aid=50', '/attachment.php?aid=50', null]);
  // "Team A vs Team B" are no names
  assert.equal(file(`${HEAD}<p>${link('/files/rapid_vs_nexus-de_nuke.zip', 'Download')}</p>`, { name: 'Pug: Team A vs Team B' }), '/files/rapid_vs_nexus-de_nuke.zip');
});

test('a page about a demo that is made to keep the program busy does not', () => {
  const many = (n: number, f: (i: number) => string) => Array.from({ length: n }, (_, i) => f(i)).join('');
  for (const body of [many(20_000, (i) => `<p>Latest demos ${link(`/get.php?id=${1000 + (i % 199)}`, 'Download')}</p>`), `${'<div>Latest demos<br>'.repeat(190)}${many(199, (i) => `<p>${link(`/get.php?id=${1000 + i}`, 'Download')}</p>`)}`,
    many(20_000, (i) => `<h${1 + (i % 3)}>Latest demos</h${1 + (i % 3)}>`) + many(199, (i) => `<p>${link(`/get.php?id=${1000 + i}`, 'Download')}</p>`), many(5_000, (i) => `<p>${'aaa vs bbb '.repeat(50)}${link(`/get.php?id=${1000 + i}`, 'Download')}</p>`),
    many(400, (i) => `<p>${link(`/get/${i}/${'2015ab'.repeat(320)}`, 'Download')}</p>`), ...['aa vs bb ', 'v '].map((s) => `${`<div>${s.repeat(160)}<br>`.repeat(190)}${many(490, (i) => `<p>${link(`/get.php?id=${1000 + (i % 190)}`, 'Download')}</p>`)}`), `${'<div>x<br>'.repeat(150)}${many(1_000, (i) => `${'y<br>'.repeat(9)}${link(`/get.php?id=${1000 + (i % 190)}`, 'Download')}<br>`)}`]) {
    const t = performance.now();
    file(body);
    assert.ok(performance.now() - t < 15_000, `${Math.round(performance.now() - t)} ms for ${body.slice(0, 60)}`);
  }
});

test('a link with a word beside the name of the file is not the file, and other files do not take the place of the "Download"', () => {
  const name = 'HLTV-2612272105-de_nuke.dem';
  for (const verb of ['Delete', 'Bri\u0161i', 'Odstrani', 'Trinti', 'Xyzzy']) for (const [its, want] of [[`/rec/${name}`, `/rec/${name}`], ['/get.php?id=170', null]]) assert.equal(file(`${HEAD}<p>${link(its!, 'Download')} ${link('/hltv.php?x=170', `${verb} ${name}`)}</p>`), verb === 'Delete' ? its! : want, `${verb} ${its}`);
  assert.equal(file(`${HEAD}<p>${link('/hltv.php?x=170', `Xyzzy ${name}`)}</p>`), null);
  // the "Download" of the match before the game, a configuration, or a zip further down
  const get = `<p>${link('/download.php?fileID=512', 'Download')}</p>`;
  for (const other of [`<div>${link('/files/cs16_full.zip', 'Download CS 1.6')}</div>`, `<p>kix: ${link('/uploads/kix_config.zip', 'kix_config.zip')}</p>`, `<p>${link('/files/screens_170kb.zip', 'Download')}</p>`]) assert.equal(file(HEAD + get + other), '/download.php?fileID=512', other);
  // but the zip of a topic, which stands before the "Download" of something else
  assert.equal(file(`${HEAD}<p>${link('/attachment.php?aid=50', 'rapid_vs_nexus.zip')}</p><div>${link('/downloads.php?cat_id=3', 'Download')}</div>`, { url: `${SITE}/showthread.php?t=812` }), '/attachment.php?aid=50');
});

/** A row of a table with a link in its last cell. */
const row = (href: string, text: string, ...cells: string[]) => `<tr>${[...cells, link(href, text)].map((c) => `<td>${c}</td>`).join('')}</tr>`;

test('the match has no demo, and the page lists other matches: none of them opens, whatever stands over the list', () => {
  const WEEK: [number, string][] = [[511, 'Wolves vs Orbit'], [510, 'Kings - Titans'], [509, 'Eagles vs Team Extreme'], [508, 'SK Gaming vs Pro Gamers'], [507, 'The Firm vs North']];
  const forms: ((n: number, who: string) => string)[] = [(n, who) => row(`/files/${n}/download`, 'Demo', '27.12.2026', who, 'de_nuke'), (n, who) => row(`/files/${n}/download`, 'Download', who, '16:9'), (n, who) => row(`/files/${n}/download`, 'HLTV', ...who.split(/ (?:vs|-) /).flatMap((x, i) => (i ? ['16:9', x] : [x])), 'de_nuke'), (n, who) => `<li>${who} 16:9 ${link(`/files/${n}/download`, 'Download')}</li>`, (n, who) => `<div class="card"><div>${who}</div>${link(`/files/${n}/download`, 'Download')}</div>`, (n, who) => `<p>${who}, de_nuke ${link(`/files/${n}/download`, 'Get demo')}</p>`];
  for (const form of forms) for (const over of ['<h3>Week 5</h3>', '<div class="card-header">Week 5</div>', '<h4>Archive</h4>', '<b>Winter Cup</b><br>', '']) {
    const rows = WEEK.map(([n, who]) => form(n, who)), list = (some: string[]) => `<div>${over}${some[0].startsWith('<tr') ? `<table>${some.join('')}</table>` : some[0].startsWith('<li') ? `<ul>${some.join('')}</ul>` : some.join('')}</div>`;
    for (const some of [rows, ...rows.map((r) => [r])]) for (const body of [`${HEAD}<p>No demo.</p>${list(some)}`, `${list(some)}${HEAD}<p>The demo follows.</p>`]) assert.equal(file(body), null, body);
    // and its own is found beside them
    for (const body of [`${HEAD}<p>${link('/files/143/download', 'Download demo')}</p>${list(rows)}`, `${list(rows)}${HEAD}<p>${link('/files/143/download', 'Download demo')}</p>`]) assert.equal(file(body), '/files/143/download', body);
  }
  // pugs have numbers and maps, and no names of teams
  const PUGS: [number, string, string][] = [[173, 'de_dust2', '23:01'], [172, 'de_nuke', '22:10'], [171, 'de_train', '21:30'], [169, 'de_inferno', '20:05']], one = { name: '#170 de_nuke 27.12.2026 20:54', date: '2026-12-27 20:54', url: `${SITE}/pug/170` };
  for (const cells of [(id: number, map: string) => [`#${id}`, map], (id: number, map: string, at: string) => [`#${id}`, map, at], (_id: number, map: string, at: string) => [map, `27.12.2026 ${at}`]]) {
    const others = `<h3>Pugs on this server</h3><table>${PUGS.map(([id, map, at]) => row(`/files/${id + 340}/download`, 'Demo', ...cells(id, map, at))).join('')}</table>`, page = (own: string) => file(`<h1>Pug #170</h1><p>de_nuke, 27.12.2026 20:54, 16:12</p>${own}${others}`, one, 'Pug #170 - Rapid PUGs');
    assert.deepEqual([page('<p>No demo.</p>'), page(`<p>${link('/files/9001/download', 'Demo')}</p>`)], [null, '/files/9001/download'], cells(172, 'de_nuke', '22:10').join(' '));
  }
});

test('the maps of one match in a table: the row with the map that was picked', () => {
  const maps = (...cells: string[][]) => `${'<h1>Rapid vs Nexus</h1><p>27.12.2026</p>'}<table>${cells.map((c, i) => row(`/get.php?map=${i + 1}&match=9`, 'Download', ...c)).join('')}</table>`;
  // (such rows can be the ones of other matches as well)
  assert.deepEqual(asks(maps(['de_train', '16:3'], ['de_nuke', '16:12'])), ['* /get.php?map=2&match=9', '/get.php?map=1&match=9']);
  assert.equal(file(maps(['Map 1', 'de_nuke'], ['Map 2', 'de_train'])), '/get.php?map=1&match=9', 'the first one below the title, on that map');
  assert.equal(file(maps(['27.12.2026', 'Nexus vs Rapid', 'de_nuke'], ['27.12.2026', 'Nexus vs Rapid', 'de_train'])), '/get.php?map=1&match=9');
  // the facts of a match, with more than its demo to download
  assert.equal(file(`<h1>Rapid vs Nexus</h1><table><tr><td>Map</td><td>de_nuke</td></tr>${row('/get.php?id=512', 'Download', 'Demo')}${row('/get.php?id=513', 'Download', 'Config')}${row('/get.php?id=514', 'Download', 'Screenshots')}</table>`), '/get.php?id=512');
  // nobody knows which of these
  for (const labels of [['HLTV demo', 'POV demo'], ['Part 1', 'Part 2'], ['', '']]) assert.equal(file(`${HEAD}${labels.map((l, i) => `<p>${l} ${link(`/get.php?id=${512 + i}`, 'Download')}</p>`).join('')}`), null, labels.join());
});

test('matches and files are counted apart: the number of the match can be the one of another file', () => {
  const box = `<h3>Latest demos</h3><table>${[172, 171, 170, 169].map((id, i) => row(`/download.php?fileID=${id}`, 'Download', ['Rapid vs Kings', 'Orbit vs Rapid', 'Wolves vs Rapid', 'North vs Kings'][i], ['de_train', 'de_nuke', 'de_cbble', 'de_nuke'][i])).join('')}</table>`, one = { url: `${SITE}/index.php?site=clanwars_details&cwID=170` };
  assert.equal(file(`${HEAD}<p>${link('/download.php?fileID=143', 'Download')}</p>${box}`, one), '/download.php?fileID=143');
  assert.deepEqual([file(`${HEAD}<p>No demo.</p>${box}`, one), file(`${box}${HEAD}`, one)], [null, null]);
  // the same number on a file for everybody, and on what is surely about the match
  const side = (href: string) => `<div><h3>Downloads</h3><p>${link(href, 'Download')}</p></div>${HEAD}<p>No demo.</p>`;
  assert.deepEqual(asks(side('/download.php?fileID=170'), one), ['* /download.php?fileID=170']);
  for (const href of ['/match/170/download', '/demo.php?id=170', '/files/demos/170/']) assert.equal(file(side(href)), href, href);
});

test('what a post says above its download: sentences, categories and headings that are not about other demos', () => {
  const get = link('/download/512/', 'Download'), say = (above: string) => `<h1>Rapid vs Nexus (de_nuke)</h1><p>December 27, 2026</p>${above}<p>${get}</p>`;
  for (const above of ['<p>Here is the demo of our last match.</p>', '<p>Top match, we won 16:12.</p>', '<p>December 27, 2026 | Posted in Featured, Demos</p>', '<p>Filed under: Other demos</p>', '<h2>Map: de_nuke</h2>', '<h3>Match details</h3>', '<h3>HLTV demo</h3>', '<p>HLTV demo of our match vs Nexus.</p>', '<p>Hier die Demo vom Clanwar gegen Nexus.</p>', '<p>More about the match in the forum.</p>']) assert.equal(file(say(above)), '/download/512/', above);
  // (below "Downloads" can also be what the site has for everybody, and behind the name of another match its demo)
  for (const above of ['<h2>Downloads</h2>', '<p>After Rapid vs Kings this was our second match.</p>']) assert.deepEqual(asks(say(above)), ['* /download/512/'], above);
  // the name of the section stands above the title
  for (const above of ['<div class="componentheading">Latest demos</div>', '<h1>Latest demos</h1>', '<p>Last matches</p>']) assert.equal(file(`${above}${say('').replace('h1>', 'h2>')}`), '/download/512/', above);
  // the game itself, in a box before or behind the post
  for (const zip of [link('/files/cs16.zip', 'Download CS 1.6'), link('/files/cs16_full.zip', 'Download'), `<b>CS 1.6</b> ${link('/get.php?id=12', 'Download')}`]) for (const body of [`<div>${zip}</div>${say('')}`, `${say('')}<div>${zip}</div>`]) assert.equal(file(body), '/download/512/', body);
});

test('files with the short names of the teams, and files in the folder of the pages', () => {
  const post = (name: string, listed: string, title = listed) => file(`<h1>${title}</h1><p>de_nuke, 27.12.2026</p><p>${link(`/uploads/${name}`, 'Download')}</p>`, { name: listed }, title);
  for (const [name, listed] of [['navi_vs_mouz-de_nuke.zip', 'Natus Vincere vs mousesports'], ['nip_vs_fnatic-de_nuke.zip', 'Ninjas in Pyjamas vs fnatic'], ['rapid_vs_nxsgaming_nuke.zip', 'Rapid vs Nexus'], ['sk_vs_x6tence.rar', 'SK Gaming vs x6tence']]) assert.equal(post(name, listed), `/uploads/${name}`);
  assert.equal(post('kings_vs_orbit-de_nuke.zip', 'Rapid vs Nexus'), null);
  const pug = { name: '27.12.2026 20:54 de_nuke', date: '2026-12-27 20:54', url: `${SITE}/demos/170`, page: `${SITE}/demos` }, page = (href: string) => file(`<h1>Pug #170</h1><p>Map: de_nuke<br>Date: 27.12.2026 20:54</p><p>${link(href, 'Download demo')}</p>`, pug, 'Pug #170');
  for (const href of ['/demos/HLTV-2612272054-de_nuke.dem', '/demos/pug-2612272054.zip', '/demos/get/98/']) assert.equal(page(href), href);
  assert.equal(page('/demos/171'), null, 'the next pug');
});

test('the question: every download of the page, the likeliest first, called as the page calls them', () => {
  const others = `<h3>Latest demos</h3><ul><li>Rapid vs Kings (de_train) ${link('/get.php?id=511', 'Download')}</li><li>Orbit vs Nexus (de_nuke) ${link('/get.php?id=510', 'Download')}</li></ul>`;
  const two = `${HEAD}<p>HLTV: ${link('/get.php?id=512', 'Download')} (45.2 MB)</p><p>POV: ${link('/get.php?id=513', 'Download')} (12 MB)</p>${others}`;
  assert.deepEqual(asks(two), ['* /get.php?id=512', '/get.php?id=513', '/get.php?id=511', '/get.php?id=510']);
  assert.deepEqual(called(two), ['Rapid vs Nexus: HLTV', 'Rapid vs Nexus: POV', 'Rapid vs Kings (de_train)', 'Orbit vs Nexus (de_nuke)']);
  assert.deepEqual(read(two).choices.map((c) => [c.map, Math.round(c.size / 1024 / 1024)]).slice(1), [['', 12], ['de_train', 0], ['de_nuke', 0]]);
  // one that is the demo of a player beside the one of the match
  assert.equal(file(two.replace('POV:', 'POV of kix:')), '/get.php?id=512');
  // no demo of its own: nothing speaks for any of them. And a page without a download has no question
  assert.deepEqual(asks(`${HEAD}<p>No demo.</p>${others}`), ['/get.php?id=511', '/get.php?id=510']);
  assert.deepEqual(asks(`${HEAD}<p>No demo.</p><p>${link('/match/170/report', 'Report')} ${link('/forum/7', 'Forum')}</p>`), []);
  // the site shows its list or its front page in the place of a demo that is gone
  for (const url of [`${SITE}/`, `${SITE}/matches.php?cat=3`]) assert.deepEqual(asks(two, { url }), [], url);
  // a hundred at most
  assert.equal(asks(`${HEAD}${Array.from({ length: 150 }, (_, i) => `<p>Part ${i} ${link(`/get.php?id=${600 + i}`, 'Download')}</p>`).join('')}`).length, 100);
  // a mirror has the same file
  for (const [links, want] of [[['Download', 'Mirror'], 512], [['Mirror 1', 'Mirror 2'], 512], [['Download', 'Mirror 1', 'Mirror 2'], 512], [['Mirror', 'Download'], 513]] as [string[], number][]) assert.equal(file(`${HEAD}<p>${links.map((l, i) => link(`/get.php?id=${512 + i}`, l)).join(' ')}</p>`), `/get.php?id=${want}`, links.join());
  // what does something is no choice
  assert.deepEqual(asks(`${two}<p>${link('/hltv.php?delete=512', 'Delete')} ${link('/get.php?id=512&report=1', 'Report this demo')}</p>`), asks(two));
});

test('a list on the page about a match: a row with nothing but the same map, or an earlier match of the same teams, does not open by itself', () => {
  const list = (over: string, ...rows: string[]) => `<h3>${over}</h3><table>${rows.join('')}</table>`, own = `<p>Demo: ${link('/download.php?id=143', 'Download')}</p>`;
  // other signs between two names, and pugs with plain numbers
  const round = list('Rodada 5', row('/download.php?id=511', 'Download', 'Wolves x Orbit', 'de_nuke'), row('/download.php?id=512', 'Download', 'Kings x Titans', 'de_train')), game = { name: '27/12/2026 Rapid x Nexus de_nuke', url: `${SITE}/partida.php?id=170` }, HEAD_X = '<h1>Rapid x Nexus</h1><p>Rodada 5, de_nuke, 27/12/2026</p>';
  assert.deepEqual([file(HEAD_X + own + round, game, 'Rapid x Nexus'), file(HEAD_X + round, game, 'Rapid x Nexus')], ['/download.php?id=143', null]);
  for (const sign of ['&amp;', '/', ':', 'and']) assert.equal(file(HEAD + list('Week 5', row('/download.php?id=511', 'Download', `Wolves ${sign} Orbit`, 'de_nuke'), row('/download.php?id=512', 'Download', `Kings ${sign} Titans`, 'de_train'))), null, sign);
  const mix = { name: 'Mix 170 de_nuke 27.12.2026 20:54', date: '2026-12-27 20:54', url: `${SITE}/mix/170` }, evening = list('Tonight', row('/files/511/download', 'Demo', 'Mix 172', 'de_nuke', '16:9'), row('/files/510/download', 'Demo', 'Mix 171', 'de_train', '16:3')), HEAD_MIX = '<h1>Mix 170</h1><p>de_nuke, 27.12.2026 20:54</p>';
  assert.deepEqual([file(`${HEAD_MIX}<p>${link('/files/9001/download', 'Download demo')}</p>${evening}`, mix, 'Mix 170'), file(HEAD_MIX + evening, mix, 'Mix 170')], ['/files/9001/download', null]);
  // "Head to head": with the day, with another score, and with nothing that tells them apart
  const before = [['12.10.2026', 'Rapid vs Nexus', 'de_nuke', '16:9'], ['Rapid vs Nexus', 'de_nuke', '16:9'], ['Rapid vs Nexus', 'de_nuke']];
  for (const cells of before) for (const over of ['Head to head', 'Previous matches', 'History']) for (const rows of [[row('/download.php?id=388', 'Demo', ...cells)], [row('/download.php?id=388', 'Demo', ...cells), row('/download.php?id=301', 'Demo', ...cells.map((c) => c.replace('de_nuke', 'de_train')))]]) {
    assert.equal(file(`${HEAD}<p>No demo, the HLTV was down.</p>${list(over, ...rows)}`), null, `${over}: ${cells.join(' ')}`);
    assert.equal(file(HEAD + own + list(over, ...rows)), '/download.php?id=143', `${over}: ${cells.join(' ')}, its own is there`);
  }
  // a row on the page of the whole cup is the one that names the match
  const cup = `<h1>Winter Cup</h1><table>${row('/get.php?id=511', 'Download', 'Wolves vs Orbit', 'de_nuke')}${row('/get.php?id=512', 'Download', 'Rapid vs Nexus', 'de_nuke')}${row('/get.php?id=513', 'Download', 'Kings vs Titans', 'de_nuke')}</table>`;
  assert.equal(file(cup, {}, 'Winter Cup'), '/get.php?id=512');
});

test('the file of a later match of that evening is not the one that was picked', () => {
  const pug = { name: 'Pug de_nuke 27.12.2026 20:54', date: '2026-12-27 20:54', url: `${SITE}/pug/170` }, page = (...names: string[]) => asks(`<h1>Pug</h1><p>de_nuke, 27.12.2026 20:54</p>${names.map((n) => `<p>${link(`/demos/${n}`, n)}</p>`).join('')}`, pug, 'Pug');
  assert.equal(page('HLTV-2612272050-de_nuke.dem'), `opens ${SITE}/demos/HLTV-2612272050-de_nuke.dem`);
  assert.deepEqual(page('HLTV-2612272210-de_nuke.dem'), ['* /demos/HLTV-2612272210-de_nuke.dem']);
  assert.equal(page('HLTV-2612272210-de_nuke.dem', 'HLTV-2612272054-de_nuke.dem', 'HLTV-2612271905-de_train.dem'), `opens ${SITE}/demos/HLTV-2612272054-de_nuke.dem`);
});

test('the name of the site in the title of the page, and words beside a dash that are no teams', () => {
  const cup = { name: '27.12.2026 Winter Cup Final de_nuke', url: `${SITE}/demo.php?id=17` }, post = (title: string) => file(`<h1>Winter Cup Final</h1><p>27.12.2026, kix</p><p>Rapid vs Nexus 16:12, de_nuke</p><p>${link('/get.php?file=512', 'Download')}</p>`, cup, title);
  for (const title of ['Winter Cup Final - Clan Rapid', 'Clan Rapid - Winter Cup Final', 'Winter Cup Final &#8211; Clan Rapid', 'Winter Cup Final | Clan Rapid']) assert.equal(post(title), '/get.php?file=512', title);
  // a forum writes the size and the count behind the file
  assert.equal(file(`<table><tr><td>${HEAD}<div>${link('/index.php?action=dlattach;topic=812.0;attach=512', 'rapid_vs_nexus.zip')} (45235.2 KB - downloaded 12 times.)</div></td></tr></table>`, { url: `${SITE}/index.php?topic=812.0` }), '/index.php?action=dlattach;topic=812.0;attach=512');
});

test('a side column before the post: its last heading is not the one above the download', () => {
  for (const over of ['Latest demos', 'Recent comments', 'Statistics', 'Head to head']) for (const side of [`<div class="box"><h3>${over}</h3><ul><li>${link('/x/171', 'Kings vs Orbit')}</li></ul></div>`, `<div class="panel"><div class="panel-heading"><h3>${over}</h3></div><div class="panel-body">${link('/x/171', 'Kings vs Orbit')}</div></div>`])
    assert.equal(file(`${side}<div class="eTitle">Rapid vs Nexus (de_nuke)</div><table><tr><td><p>We won 16:12.</p><p>${link('/load/0-0-1-512-20', 'Download demo')}</p></td></tr></table>`, { url: `${SITE}/publ/demo/3-1-0-44` }, 'Rapid vs Nexus (de_nuke) | Clan Rapid'), '/load/0-0-1-512-20', `${over} ${side.slice(0, 20)}`);
  // but in the box of such a heading it is
  for (const bar of ['<h3>Latest demos</h3>', '<div class="panel-heading"><h3>Latest demos</h3></div>']) assert.equal(file(`${HEAD}<div class="panel">${bar}<div class="panel-body">${link('/get.php?id=99', 'Download')}</div></div>`), null, bar);
});

test('the markup of real site programs, with titles of three kinds', () => {
  const nav = `<div class="navigation"><div>${link('/2026/12/20/titans-vs-wolves/', '&larr; Titans vs Wolves (de_inferno)')}</div><div>${link('/2026/12/28/kings-vs-orbit/', 'Kings vs Orbit (de_train) &rarr;')}</div></div>`;
  const blog = (title: string, own: string) => `<h1><a href="/">Clan Rapid</a></h1>${nav}<div class="post"><h1 class="entry-title">${title}</h1><div class="entry-meta">Posted on December 27, 2026 by ${link('/author/kix/', 'kix')}</div><div class="entry-content"><p>We won 16:12, good game.</p>${own}</div><div>This entry was posted in ${link('/category/demos/', 'Demos')}.</div></div>${nav}`;
  const rows = (...r: [string, string][]) => `<table>${r.map(([a, b]) => `<tr><td>${a}</td><td>${b}</td></tr>`).join('')}</table>`;
  for (const [title, zip] of [['Rapid vs Nexus (de_nuke)', 'rapid_vs_nexus-de_nuke.zip'], ['Rapid vs Nexus', 'rapid_vs_nexus.zip'], ['Winter Cup Final (de_nuke)', 'winter-cup-final.zip'], ['Rapid - Nexus (de_nuke)', 'rapid-nexus.zip']]) {
    const pages: [what: string, own: string, html: string][] = [
      ['WordPress, a file', `/wp-content/uploads/2026/12/${zip}`, blog(title, `<p>${link(`/wp-content/uploads/2026/12/${zip}`, zip)}</p>`)],
      ['Download Monitor', '/download/512/', blog(title, `<p><a href="/download/512/" title="Version 1.0">${title} (12 downloads)</a></p>`)],
      ['Download Monitor, a button', '/download/512/', blog(title, `<p><a href="/download/512/">Download &#8220;${title}&#8221; <small>${zip} &#8211; Downloaded 12 times &#8211; 45 MB</small></a></p>`)],
      ['Download Monitor, a box', '/download/512/', blog(title, `<aside><div>12 Downloads</div><h1>${title}</h1><p>HLTV demo</p><a href="/download/512/">Download File <small>${zip} &#8211; 45 MB</small></a></aside>`)],
      ['WP-DownloadManager', '/?dl_id=512', blog(title, `<p><strong>${title}</strong><br>&raquo; 45.2 MiB - 12 hits - December 27, 2026<br><a href="/?dl_id=512"><img src="download.gif" alt="Download"></a></p>`)],
      ['Joomla, attachments', `/attachments/article/812/${zip}`, `<h2>${title}</h2><p>We won 16:12.</p><table><caption>Attachments:</caption><tr><td><a href="/attachments/article/812/${zip}">${zip}</a></td><td>[HLTV demo]</td><td>46318 kB</td></tr></table>`],
      ['Remository', '/index.php?func=startdown&id=170', `<h2>Main / Demos</h2><h2>File Information ${title}</h2><dl><dt>File Title:</dt><dd>${title}</dd><dt>Submitted On:</dt><dd>27.12.2026</dd><dt>Downloads:</dt><dd>12</dd></dl><h2>${link('/index.php?func=startdown&id=170', 'Download')}</h2>`],
      ['e107', '/request.php?170', rows(['Name', title], ['Author', 'kix'], ['Date', 'Sunday 27 December 2026 - 21:05:12'], ['Filesize', '45.2 MB'], ['Download', '<a href="/request.php?170"><img src="download.png" alt=""></a>'], ['Rating', 'Not rated'])],
      ['DZCP', '/downloads/?action=getfile&id=170', rows(['Download:', title], ['Gr&ouml;&szlig;e:', '45.23 MB'], ['Letzter Download:', '28.12.2026 10:12 Uhr'], ['', link('/downloads/?action=getfile&id=170', 'Download starten')])],
      ['webSPELL', '/download.php?fileID=170', rows([`${link('/index.php?site=files', 'files')} &raquo; ${link('/index.php?site=files&cat=3', 'Demos')} &raquo; ${title}`, ''], ['file:', zip], ['uploaded:', '27.12.2026'], ['size:', '45.23 MB'], ['download:', link('/download.php?fileID=170', '<img src="download.gif" alt=""> download now')])],
    ];
    for (const [what, own, html] of pages) assert.equal(file(html, { name: `${title} 27 Dec 2026 kix 45.2 MB 12`, ...(what.startsWith('W') || what.startsWith('Down') ? { url: `${SITE}/2026/12/27/x-812/`, page: `${SITE}/category/demos/` } : {}) }, `${title} | Clan Rapid`), own, `${what}: ${title}`);
  }
});

test('another match opens by no way that a page can name it, and the own demo opens beside it', () => {
  const own = `<p>${link('/download.php?id=512', 'Download demo')}</p>`, gone = '<p>The demo has expired.</p>', box = (html: string) => `<div class="title">All matches of this cup</div>${html}`;
  // names that are alike, or have a word in common
  const day_ = { name: '27.12.2026 Rapid vs Nexus de_nuke' }, cup = (...them: string[]) => box(`<table>${them.map((t, i) => row(`/download.php?id=${623 + i}`, 'Demo', '27.12.2026', `Rapid vs ${t}`, 'de_nuke')).join('')}</table>`);
  for (const them of ['Virtus.pro', 'VeryGames', 'Vikings', 'Devils', 'Delta', 'Next Level', 'Inferno Online', 'NXS']) for (const some of [[them], ['Kings', them]]) assert.deepEqual([file(HEAD + gone + cup(...some), day_), file(HEAD + own + cup(...some), day_)], [null, '/download.php?id=512'], some.join());
  for (const [it, them] of [['Red Dragons', 'Red Devils'], ['Old School', 'Old Boys'], ['Dark Side', 'Dark Knights']]) assert.equal(file(`<h1>Rapid vs ${it}</h1><p>de_nuke, 27.12.2026</p>${gone}${cup('Orbit', them)}`, { name: `27.12.2026 Rapid vs ${it} de_nuke` }, `Rapid vs ${it}`), null, them);
  // a number that counts the cup, not the match
  for (const say of [(who: string) => `Night Cup #45: ${who}`, (who: string) => `${who} (Night Cup #45)`]) {
    const one = { name: `27.12.2026 ${say('Rapid vs Nexus')} de_nuke` }, title = `<h1>${say('Rapid vs Nexus')}</h1><p>de_nuke, 27.12.2026</p>`, other = `<div class="title">The other semifinal</div><p>${say('Kings vs Orbit')} ${link('/download.php?id=623', 'Download demo')}</p>`;
    assert.deepEqual([file(title + gone + other, one, say('Rapid vs Nexus')), file(title + own + other, one, say('Rapid vs Nexus'))], [null, '/download.php?id=512'], say('...'));
  }
  // teams that are called like words of every page, and a name that stands below its link
  for (const [a, b] of [['Pro', 'Public'], ['Demo Kings', 'Players'], ['Seite', 'Forum'], ['Rapid', 'Public']]) for (const vs of ['vs', '16:9']) assert.equal(file(`${HEAD}${gone}<table>${row('/download.php?id=623', 'Demo', `${a} ${vs} ${b}`)}</table>`), null, `${a} ${vs} ${b}`);
  for (const card of [`<div class="card">${link('/download.php?id=623', '<img src="d.png" alt="Download">')}<h4>Kings vs Orbit</h4><p>de_nuke</p></div>`, `<ul><li>${link('/download.php?id=623', 'Download')}<br>Kings vs Orbit</li></ul>`]) assert.deepEqual([file(HEAD + gone + card), file(HEAD + own + card)], [null, '/download.php?id=512'], card);
  assert.equal(file(`${HEAD}<p>HLTV demo of our match vs Nexus. ${link('/download.php?id=512', 'Download')}</p>`), '/download.php?id=512');
  for (const n of [7, 9, 168]) assert.equal(file(`<h1>Pug 8</h1><p>de_nuke, 27.12.2026 20:54</p>${gone}<p>Pug ${n}, de_nuke ${link('/files/508/download', 'Demo')}</p>`, { name: 'Pug 8 de_nuke 27.12.2026 20:54', date: '2026-12-27 20:54', url: `${SITE}/pug/8` }, 'Pug 8'), null, `pug ${n}`);
  // rows and cards of every kind
  const cells = (...c: string[]) => `\n  <tr>${c.map((x) => `\n    <td>${x}</td>`).join('')}\n  </tr>`, demo = (n: number) => link(`/download.php?id=${n}`, 'Demo'), WHO = [['Kings', 'Orbit'], ['Titans', 'Wolves']];
  const forms: ((a: string, b: string, n: number) => string)[] = [(a, b, n) => cells('27.12.2026 20:00', link(`/team.php?name=${a}`, a), 'vs', link(`/team.php?name=${b}`, b), demo(n)), (a, b, n) => cells(`${a} 16:9 ${b}`, demo(n)), (a, b, n) => cells(`${a} / ${b}`, 'de_nuke', demo(n)), (a, b, n) => cells(a, '16', b, '9', demo(n)), (a, b, n) => cells(a, b, 'de_nuke', demo(n)), (a, b, n) => `${cells(`${a} vs ${b}`, 'de_nuke')}${cells(demo(n))}`,
    (a, b, n) => `<div class="card"><div>${a}</div><div>16:9</div><div>${b}</div><div>de_nuke</div>${demo(n)}</div>`, (a, b, n) => `<div class="card"><h5>${a} vs ${b}</h5><p>de_nuke ${demo(n)}</p></div>`];
  const league = { name: '27.12.2026 20:00 Rapid vs Nexus de_nuke', date: '2026-12-27 20:00' };
  for (const form of forms) for (const some of [WHO, WHO.slice(0, 1)]) {
    const html = some.map(([a, b], i) => form(a, b, 623 + i)).join(''), list = box(html.trimStart().startsWith('<tr') ? `<table>${html}</table>` : html);
    assert.deepEqual([file(HEAD + gone + list, league), file(HEAD + own + list, league)], [null, '/download.php?id=512'], html);
    // and the question calls each of them by its own names
    for (const [i, name] of called(HEAD + gone + list, league).entries()) assert.ok(some.some((w) => w.every((x) => name.includes(x))) && !name.includes('Nexus'), `${i} ${name}: ${html}`);
  }
  // pugs with plain numbers, and rows that have only a time
  const pug = { name: 'Pug 170 de_nuke 27.12.2026 20:54', date: '2026-12-27 20:54', url: `${SITE}/pug/170` }, PUG = '<h1>Pug 170</h1><p>de_nuke, 27.12.2026 20:54</p>';
  for (const other of [`<div class="card"><h5>Previous pug</h5><div>Pug 168, de_nuke ${link('/files/508/download', 'Demo')}</div></div>`, `<div class="card"><h5>Also on this map</h5><div>Pug 168, de_nuke ${link('/files/508/download', 'Demo')}</div></div>`, `<table>${row('/files/508/download', 'Demo', '168', 'de_nuke', '16:9')}</table>`, `<table>${row('/files/508/download', 'Demo', 'de_nuke', '22:10')}</table>`])
    assert.deepEqual([file(PUG + gone + other, pug, 'Pug 170'), file(`${PUG}<p>${link('/files/9001/download', 'Demo')}</p>${other}`, pug, 'Pug 170')], [null, '/files/9001/download'], other);
});

test('its own demo behind a server or an HLTV with a number, beside the files of the anti-cheat, and under other names', () => {
  const pug = { name: 'Pug #170 de_nuke 27.12.2026 20:54', date: '2026-12-27 20:54', url: `${SITE}/pug/170` }, page = (html: string) => file(`<h1>Pug #170</h1><p>de_nuke, 27.12.2026 20:54</p>${html}`, pug, 'Pug #170');
  for (const html of [`<table>${row('/files/508/download', 'Demo', 'Server #3')}</table>`, `<p>HLTV #1: ${link('/files/508/download', 'Download')}</p>`, `<p>Played on server #3. ${link('/files/508/download', 'Demo')}</p>`]) assert.equal(page(html), '/files/508/download', html);
  for (const its of ['/demos/pug170.zip', '/pug/170/demo']) assert.equal(page(`<table>${row(its, 'Demo', 'HLTV')}${row('/pug/170/ac', 'Download', 'AC files')}</table>`), its);
  const post = (own: string) => file(`<h1>Rapid vs Nexus (de_nuke)</h1><p>December 27, 2026</p>${own}<div><h3>Latest demos</h3><p>${link('/uploads/kings_vs_orbit.zip', 'kings_vs_orbit.zip')}</p></div>`, { name: 'Rapid vs Nexus (de_nuke) December 27, 2026' });
  for (const text of ['Download demos', 'Demos herunterladen', 'Pobierz dema']) assert.equal(post(`<p>${link('/uploads/demo170.zip', text)}</p>`), '/uploads/demo170.zip', text);
});

test('the title of another match above a link is the stronger word: not even the moment in a file or the number in an address opens it', () => {
  const league = { name: '27.12.2026 20:00 Rapid vs Nexus de_nuke', date: '2026-12-27 20:00' }, gone = '<p>Demo: expired</p>', now = '/demos/HLTV-2612272003-de_nuke.dem.zip';
  const reports = (them: string, href: string, text: string) => [`<h2>${them}</h2><p>${link(href, text)}</p>`, `<div class="card"><h4>${them}</h4><p>de_nuke ${link(href, text)}</p></div>`, `<p><b>${them}</b></p><p>A close one from the beginning to the end.</p><p>${link(href, text)}</p>`, `<table><tr><td>${them}</td></tr><tr><td>Map</td><td>de_nuke</td></tr><tr><td>Demo</td><td>${link(href, text)}</td></tr></table>`];
  for (const [href, text] of [[now, 'HLTV-2612272003-de_nuke.dem.zip'], [now, 'Download'], ['/get.php?id=170', 'Download']]) {
    for (const other of reports('Kings vs Orbit', href, text)) assert.equal(file(HEAD + gone + other, league), null, other);
    // the same below its own title
    for (const own of reports('Rapid vs Nexus', href, text)) assert.equal(file(HEAD + own, league), href, own);
  }
});

test('a plain number beside a link is the one of another pug, a count of something is not', () => {
  const pug = { name: 'Pug 170 de_nuke 27.12.2026 20:54', date: '2026-12-27 20:54', url: `${SITE}/pug/170` }, page = (html: string) => file(`<h1>Pug 170</h1><p>de_nuke, 27.12.2026 20:54</p>${html}`, pug, 'Pug 170'), get = link('/files/508/download', 'Demo');
  for (const other of [`<p>168 ${get}</p>`, `<p>Other pugs: 168 ${get}</p>`, `<p>168 HLTV ${get}</p>`, `<p>de_nuke 168 ${get}</p>`, `<ul><li>168 pug ${get}</li></ul>`]) assert.equal(page(`<p>Demo: expired</p>${other}`), null, other);
  for (const own of [`<p>10 players, 24 rounds ${get}</p>`, `<p>${get} 45 MB, 12 downloads</p>`, `<p>de_nuke, 10 players ${get}</p>`]) assert.equal(page(own), '/files/508/download', own);
});

test('two other names, or one of the two teams and another one, with any sign between them and in any box: they do not open for this match', () => {
  const get = link('/get.php?file=512', 'Download'), boxes: ((who: string, a: string, b: string, score: string) => string)[] = [(who) => `<h2>${who}</h2><p>We won.</p><p>${get}</p>`, (who) => `<div class="card"><h4>${who}</h4><p>de_nuke</p>${get}</div>`, (who) => `<p><b>${who}</b><br>de_nuke<br>${get}</p>`, (who) => `<p>${who}: ${get}</p>`, (who) => `<ul><li>${get} ${who}</li></ul>`,
    (who) => `<table><tr><td>27.12.2026</td><td>${who}</td><td>de_nuke</td><td>${get}</td></tr></table>`, (who) => `<table><tr><td>Match:</td><td>${who}</td></tr><tr><td>Map:</td><td>de_nuke</td></tr><tr><td>Demo:</td><td>${get}</td></tr></table>`, (who) => `<figure>${get}<figcaption>${who}</figcaption></figure>`,
    (_who, a, b, score) => `<div class="card"><div>${a}</div><div>${score}</div><div>${b}</div>${get}</div>`, (_who, a, b) => `<div class="card"><div>${a}</div><div>vs</div><div>${b}</div>${get}</div>`, (_who, a, b) => `<h3>${a} vs<br>${b}</h3><p>${get}</p>`];
  // (teams are also called with words that every page has)
  for (const [a, b, c, d] of [['Rapid', 'Nexus', 'Kings', 'Orbit'], ['SK Gaming', 'fnatic', 'mousesports', 'a-Gaming'], ['Red Dragons', 'One Shot', 'Red Devils', 'Old School'], ['Pro 100', 'Zenith', 'Night Owls', 'SK Gaming'], ['[RPD]', '[NXS]', '[KGS]', '[ORB]'], ['-=Rapid=-', '-=Nexus=-', '-=Kings=-', '-=Orbit=-']]) for (const sign of [' vs ', ' vs. ', ' v ', ' x ', ' - ', ' &#8211; ', ' / ', ' &amp; ', ' : ', ' against ', ' gegen ', ' 16:12 ', ' [16:7] ']) {
    const its = `${a}${sign}${b}`, one = { name: `27.12.2026 ${its.replace('&#8211;', '\u2013').replace('&amp;', '&')} de_nuke` }, head = `<h1>${its}</h1><p>27.12.2026, de_nuke</p>`, score = /\d+:\d+/.exec(sign)?.[0] ?? '16:9';
    for (const [i, box] of boxes.entries()) {
      for (const [x, y] of [[c, d], [a, c], [c, b]]) assert.equal(file(`${head}${i % 2 ? '<p>Demo: expired</p>' : ''}${box(`${x}${sign}${y}`, x, y, score)}`, one, its), null, `${its}: ${x}${sign}${y} in box ${i}`);
      // (names in signs that are broken over two lines are a question)
      if (i < 10 || /^\w/.test(a)) assert.equal(file(`${head}${box(its, a, b, score)}`, one, its), '/get.php?file=512', `${its} in box ${i}`);
    }
  }
});

test('another number, another round of the cup, another player: titles without teams are as exact as those with them', () => {
  for (const [it, other] of [['Pug 170', 'Pug 169'], ['Pug 3', 'Pug 2'], ['Pug #170', 'Pug #169'], ['Match #170', 'Match #171'], ['Semifinal 2', 'Semifinal 1'], ['Winter Cup Final', 'Winter Cup Semifinal'], ['Winter Cup Week 3', 'Winter Cup Week 2'], ['Rapid vs Nexus, Week 5', 'Rapid vs Nexus, Week 4'], ['Frag demo by kix', 'Frag demo by raz0r'], ['kix ace on de_nuke', 'raz0r ace on de_nuke']]) {
    const one = { name: `27.12.2026 ${it} de_nuke`, url: `${SITE}/demo.php?id=44` }, head = `<h1>${it}</h1><p>27.12.2026, de_nuke</p>`, get = link('/get.php?file=512', 'Download'), title = `${it} - HLTV demos`;
    const facts = (t: string) => `<table><tr><td colspan="2">${t}</td></tr><tr><td>Date</td><td>27.12.2026</td></tr><tr><td>Map</td><td>de_nuke</td></tr><tr><td>Demo</td><td>${get}</td></tr></table>`, post = (t: string) => `<div class="post"><div class="title">${t}</div><div class="meta">27.12.2026, kix</div><div class="text"><p>It was a very close match from the beginning to the end.</p><p>${get}</p></div></div>`;
    for (const next of [`<h2>${other}</h2><p>${get}</p>`, `<div class="card"><h3>${other}</h3><p>de_nuke</p>${get}</div>`, facts(other), post(other)]) assert.equal(file(`${head}<p>Demo: expired</p>${next}`, one, title), null, `${it}: ${next}`);
    for (const own of [`${head}<p>${get}</p>`, facts(it), post(it)]) assert.equal(file(own, one, title), '/get.php?file=512', `${it}: ${own}`);
  }
});

test('what forums in other languages write behind an attached file names nobody', () => {
  const zip = 'rapid_vs_nexus-de_nuke.zip', topic = (behind: string) => file(`<h3>Rapid vs Nexus (de_nuke)</h3><div>27.12.2026, 21:05</div><div>gg</div><div><a href="/index.php?act=attach&amp;id=512">${zip}</a> ${behind}</div>`, { name: 'Rapid vs Nexus (de_nuke) kix 2 27.12.2026, 21:05', date: '2026-12-27 21:05', url: `${SITE}/index.php?topic=812.0` }, 'Rapid vs Nexus (de_nuke)');
  for (const behind of ['(45235.2 KB - downloaded 12 times.)', '(45235.2 KB - runtergeladen 12 Mal.)', '(45235.2 KB - pobrany 12 razy.)', '(45.23 MB, 12x aufgerufen)', '(45,23 MB, 12 wy\u015bwietle\u0144)', '(45.2 \u041c\u0411, \u043f\u0440\u043e\u0441\u043c\u043e\u0442\u0440\u043e\u0432: 12)', '( 45.23MB ) Anzahl der Downloads: 12', '( 45.23MB ) Liczba pobra\u0144: 12', '(Mime Type: application/zip)']) assert.equal(topic(behind), '/index.php?act=attach&id=512', behind);
  // but a word that nobody knows can be the name of another cup, where the same teams have met before
  for (const behind of ['(Winter Cup 2025)', 'from the Night League']) assert.equal(topic(behind), null, behind);
});

test('facts of this match that look like something else: a lost match, its final score, and a second name behind a dash', () => {
  const get = `<p>${link('/get.php?file=512', 'Download')}</p>`, semi = { name: '27.12.2026 Winter Cup Semifinal 2 de_nuke', url: `${SITE}/demo.php?id=44` };
  for (const fact of ['<p>Result: lost</p>', '<table><tr><td>Result</td><td>Lost</td></tr></table>', '<p>Lost</p>', '<p>Screenshots: none</p>', '<p>Rapid - Nexus - kix</p>', '<p>Final score 16:12</p>']) assert.equal(file(`${HEAD}${fact}${get}`), '/get.php?file=512', fact);
  assert.equal(file(`<h1>Winter Cup Semifinal 2</h1><p>27.12.2026, de_nuke</p><p>Final score: 16:12</p>${get}`, semi, 'Winter Cup Semifinal 2'), '/get.php?file=512');
  // but these say that the link below is something else
  for (const fact of ['<p>Demo: lost</p>', '<p>The demo is missing.</p>', '<p>Demo: n/a</p>', '<dl><dt>Demo</dt><dd>expired</dd></dl>', '<p>Rapid - Nexus / Kings - Orbit</p>', '<p>Rapid vs Nexus, then Kings vs Orbit</p>']) assert.equal(file(`${HEAD}${fact}${get}`), null, fact);
});

test('the lines between the title and a link say which match it is: its map, its day, its time, its score, and who played', () => {
  const get = link('/get.php?file=512', 'Download'), PAIR = { name: '27.12.2026 Rapid vs Nexus de_nuke' }, SCORE = { name: '27.12.2026 Rapid vs Nexus 16:12', map: '' }, TIME = { name: '27.12.2026 21:00 de_nuke 16:12', date: '2026-12-27 21:00' }, H = '<h1>Rapid vs Nexus</h1>', D = '<p>27.12.2026</p>', facts = (...r: [string, string][]) => `<table>${r.map(([a, b]) => `<tr><td>${a}</td><td>${b}</td></tr>`).join('')}</table>`;
  const others: [html: string, one?: Partial<typeof ONE>, title?: string][] = [
    // the other maps of the same match
    [H + facts(['Map 1', 'de_nuke'], ['Demo', '-'], ['Map 2', 'de_train'], ['Demo', get])], [`${H}<h4>de_nuke</h4><p>Demo: -</p><h4>de_train</h4><p>${get}</p>`], [`${H}<p>Map: de_train</p><p>${get}</p>`], [`${H}<h4>Nuke</h4><p>-</p><h4>Train</h4><p>${get}</p>`], [`${H}<p>Map 2: Train ${get}</p>`],
    // who played, one team in each line, or only the other one
    [`${H}<p>Team 1: Kings<br>Team 2: Orbit<br>Demo: ${get}</p>`], [H + facts(['Opponent', 'Kings'], ['Demo', get])], [`${H}<p>Gegner: Kings<br>Demo: ${get}</p>`], [`${H}<p>vs Kings</p><p>${get}</p>`], [`${H}<h4>Kings</h4><p>16:9</p><p>${get}</p>`], [`${H}<div>SK Gaming</div><div>fnatic</div><div>${get}</div>`], [`${H}<p>Demo later.</p><div class="m"><div>Kings</div><div>de_nuke</div><div>${get}</div></div>`],
    [`${H}<p>Rapid vs Mix ${get}</p>`], [`${H}<div class="card"><h4>Rapid - PUG</h4>${get}</div>`], ['<h1>Rapid.A vs Nexus</h1>' + `<p>Rapid.B vs Nexus ${get}</p>`, { name: '27.12.2026 Rapid.A vs Nexus de_nuke' }, 'Rapid.A vs Nexus'], ['<h1>Winter Cup Group A</h1>' + `<p>Winter Cup Group B ${get}</p>`, { name: '27.12.2026 Winter Cup Group A de_nuke' }, 'Winter Cup Group A'],
    // the same teams on another day, with another score, or in the match before
    [`${H}${D}<h4>Rapid vs Nexus</h4><p>20.12.2026</p><p>${get}</p>`], [`${H}<p>16:12</p><h4>Rapid vs Nexus</h4><p>3:16</p><p>${get}</p>`, SCORE], [`${H}${D}<h4>Previous meeting</h4><p>20.12.2026, de_train</p><p>${link('/files/rapid_vs_nexus.zip', 'rapid_vs_nexus.zip')}</p>`],
    ...['Previous demo', 'Next match', 'Earlier match'].map((s): [string] => [`${H}<p>${s}: ${get}</p>`]), [`${H}<p>27.12.2026, de_nuke</p><p>${link('/files/HLTV-2612262000-de_nuke.dem.zip', 'HLTV-2612262000-de_nuke.dem.zip')}</p>`],
    // a list without names
    [`<h1>Match details</h1><p>27.12.2026 21:00<br>de_nuke<br>16:12</p><p>27.12.2026 22:10<br>de_nuke<br>16:3<br>${get}</p>`, TIME, 'HLTV demos'], [`${H}<p>27.12.2026 21:00, de_nuke</p><p>Kings vs Orbit ${get}</p>`, TIME, 'HLTV demos'],
  ];
  for (const [html, one = PAIR, title] of others) assert.equal(file(html, one, title), null, html);
  // and these are about the match itself
  const its: [html: string, one?: Partial<typeof ONE>, title?: string][] = [
    [H + facts(['Date', '27.12.2026'], ['Map', 'de_nuke'], ['Uploaded', '28.12.2026'], ['Demo', get])], [`${H}${D}<p>Map 1: Nuke ${get}</p>`], [`${H}<p>27.12.2026, 16:12</p><p>${get}</p>`, SCORE], [`${H}<p>27.12.2026, kix</p><p>We won 16:12 (9:6, 7:6).</p><p>${get}</p>`, SCORE], [`${H}<dl><dt>Author:</dt><dd>kix</dd><dt>Demo:</dt><dd>${get}</dd></dl>`],
    [`<h1>Match details</h1><p>27.12.2026 21:00<br>de_nuke<br>16:12<br>${get}</p>`, TIME, 'HLTV demos'], [`<h1>\u0141owcy vs Nexus</h1><p>${link('/files/lowcy_vs_nexus.zip', 'Download')}</p>`, { name: '27.12.2026 \u0141owcy vs Nexus de_nuke' }, '\u0141owcy vs Nexus'],
    // (its match began in the evening before)
    [`${H}<p>27.12.2026, de_nuke</p><p>${link('/files/HLTV-2612262340-de_nuke.dem.zip', 'Download')}</p>`],
  ];
  for (const [html, one = PAIR, title] of its) assert.match(file(html, one, title) ?? '', /file=512|\.zip/, html);
});
