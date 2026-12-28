// What the words of a link say (server/sources/words.ts), and what follows from it (page.ts): the program opens no link
// by itself that may do something on a site, and lists none as a demo. HLTV panels have such links: they delete a
// recording or stop the server, in any language.
//   node test/link-words.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readDemoPage } from '../server/sources/page.ts';
import { about, ACTS, DEMO, GET, LISTS, LOADS, NUMBER, PAGE, speaks, UNKNOWN } from '../server/sources/words.ts';

const SITE = 'https://site.test';
const page = (html: string, at = '/') => { const p = readDemoPage(html, SITE + at); return { ...p, demos: p.demos.map((d) => d.url.replace(SITE, '')), near: p.near.map((n) => n.replace(SITE, '')), next: p.next?.replace(SITE, '') ?? null }; };

test('words, also joined ones, with marks on their letters, and in other languages', () => {
  const kinds: [string, number][] = [
    ['demo', DEMO], ['Démos', DEMO], ['демо', DEMO], ['getdemo', GET | LOADS | DEMO], ['demoID', DEMO | PAGE], ['hltv_demo_list.php', DEMO | PAGE], ['HLTVDemos', DEMO], ['demo5', DEMO | NUMBER],
    ['Download', GET | LOADS], ['Pobierz', GET | LOADS], ['İndir', GET | LOADS], ['Скачать', GET | LOADS], ['file', GET], ['matches', PAGE | LISTS],
    ['delete', ACTS], ['Löschen', ACTS], ['usuń', ACTS], ['skasuj', ACTS], ['удалить', ACTS], ['deleteall', ACTS | PAGE], ['stoprecording', ACTS],
    ['Nexus', UNKNOWN], ['törvény', UNKNOWN], ['x'.repeat(100), UNKNOWN], ['17', NUMBER], ['', 0], [' - / ', 0],
  ];
  for (const [text, kind] of kinds) assert.equal(about(text), kind, text);
  // a word that can be turned round into a command is none that only shows something
  for (const word of ['on', 'open', 'start', 'record', 'connect', 'run', 'post', 'order']) assert.ok(about(word) & (UNKNOWN | ACTS), word);
  for (const part of ['/demo/12', 'getdemo.php?id=5', '/cs16-hltv-demos/', '/HLTV Demos/', 'download_hltv_demo.php', 'index.php?site=demos']) assert.ok(speaks(part), part);
  for (const part of ['/how-to-record-a-demo/', '/files/5', '/delete-demo/5', '/demonstration/']) assert.ok(!speaks(part), part);
});

/** Links as panels have them. `ask`: behind "/hltv.php?". */
const COMMANDS = ['action=connect', 'action=disconnect', 'action=record', 'action=stoprecording', 'action=quit', 'action=retry', 'action=cleanup', 'action=wipe', 'action=deleteall', 'action=on', 'action=skasuj',
  'do=zatrzymaj', 'do=durdur', 'cmd=stoppen', 'a=xyzzy', 'delete=17', 'del=17', 'weg=17', 'xyzzy=17', 'server=1&action=disconnect', 'page=1&del=2'];
const SAID = ['Clean old demos', 'Empty demo folder', 'Wipe demos', 'Delete all demos', 'HLTV off', 'Quit HLTV', 'Stop HLTV', 'Demos leeren', 'Vider les demos', 'Skasuj wszystkie dema', 'Xyzzy demos'];

test('no command of a panel is opened without a click, whatever its language', () => {
  for (const ask of COMMANDS) for (const text of ['x', 'HLTV', '']) assert.deepEqual(page(`<h1>HLTV panel</h1><a href="/hltv.php?${ask}">${text}</a>`).near, [], `${ask} "${text}"`);
  for (const text of SAID) for (const href of ['/demos/clean', '/hltv/xyzzy', '/hltv/xyzzy/17', '/hltv.php?do=xyzzy']) assert.deepEqual(page(`<h1>HLTV panel</h1><a href="${href}">${text}</a>`).near, [], `${href} "${text}"`);
  // nor for the next page: a "2" is no page when it stands beside a demo, or when its address says otherwise
  const rows = (cell: (i: number) => string) => page(`<table>${[1, 2, 3].map((i) => `<tr><td>${cell(i)}</td><td><a href="/rec/HLTV-26122702${i}2-de_dust2.dem">Download</a></td></tr>`).join('')}</table>`, '/hltv.php');
  for (const ask of ['delete=', 'weg=', 'xyzzy=', 'page=1&del=', 'do=stop&id=', 'a=xyzzy&id=']) { const p = rows((i) => `<a href="/hltv.php?${ask}${i}">${i}</a>`); assert.deepEqual([p.next, p.near, p.demos.length], [null, [], 3], ask); }
});

test('what a site has on the way to its demos is opened: menus, scripts and folders of many kinds', () => {
  for (const [href, text] of [
    ['/demos/', 'Demos'], ['/cs16/demos/', 'Demos'], ['/demos/2026/', 'Demos 2026'], ['/hltv.php?server=1', 'HLTV'], ['/index.php?site=demos', 'Demos'], ['/index.php?do=demos', 'Demos'], ['/index.php?do=cat&category=demos', 'Demos'],
    ['/demos.php', 'New demos'], ['/start.php?page=demos', 'Demos'], ['/download.php?cat=3', 'HLTV demos'], ['/download/hltv/3', 'HLTV demos'], ['/viewforum.php?f=3&sid=0f3a9c', 'HLTV demos'], ['/nagrania/', 'Dema'],
    ['/clan-rapid/demos', 'Demos'], ['/matches', 'Matches'], ['/hltv-demo-list.html', ''],
  ]) assert.deepEqual(page(`<a href="${href}">${text}</a>`).near, [href], `${href} "${text}"`);
  // what a web browser opens by itself, too
  assert.deepEqual(page('<meta http-equiv="refresh" content="0; url=/xyzzy.php?a=b">').near, ['/xyzzy.php?a=b']);
});

test('a link that does something to a demo is not listed as one, also when nothing else is there', () => {
  const N = 'HLTV-2612270232-de_dust2.dem', row = (...cells: string[]) => `<title>HLTV demos</title><table><tr>${cells.map((c) => `<td>${c}</td>`).join('')}</tr></table>`;
  // by name, in either order; by number; with pictures only; as a path
  for (const [get, act] of [
    [`<a href="/index.php?action=download&file=${N}">Download</a>`, `<a href="/index.php?action=delete&file=${N}">Delete</a>`],
    [`<a href="/file.php?do=get&name=${N}">Get</a>`, `<a href="/file.php?do=del&name=${N}">Del</a>`],
    ['<a href="/get.php?id=17">Download</a>', `<a href="/index.php?skasuj=${N}">Skasuj</a>`],
    ['<a href="/hltv.php?a=get&id=17" title="Download file"><i></i></a>', '<a href="/hltv.php?a=del&id=17" title="Delete file"><i></i></a>'],
    ['<a href="/file.php?a=get&id=17"><img src="d.png"></a>', '<a href="/file.php?a=xyzzy&id=17"><img src="x.png"></a>'],
    ['<a href="/file/17/download"><i></i></a>', '<a href="/file/17/remove"><i></i></a>'],
    ['<a href="/demo/17">Demo</a>', '<a href="/demo/17/xyzzy">x</a>'],
  ]) {
    const want = [/href="([^"]*)"/.exec(get)![1]];
    for (const html of [row(N, 'de_dust2', get, act), row(act, N, 'de_dust2', get)]) assert.deepEqual(page(html, '/hltv.php').demos, want, html);
    // the recording that runs has nothing but "Stop"
    assert.deepEqual(page(row('27.12.2026', 'de_dust2', act), '/hltv.php').demos, [], act);
  }
  // teams have such words in their names, and signed links have words that nobody knows
  for (const link of ['<a href="/get.php?id=5">Kill Squad vs Stop It</a>', '<a href="/files/kill-squad_vs_ban-abu-de_nuke.dem">demo</a>', `<a href="/bucket/${N}?X-Amz-Date=1&X-Amz-Signature=2">${N}</a>`]) {
    assert.equal(page(row('27.12.2026', 'de_dust2', link), '/hltv.php').demos.length, 1, link);
  }
});
