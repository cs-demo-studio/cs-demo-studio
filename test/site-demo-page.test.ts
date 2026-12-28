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
