// What the words of a link say (server/sources/words.ts) and what a link does (links.ts). HLTV panels have links that delete a
// recording or stop the server: none is listed as a demo or taken for the next page when a word in it is known for that. And a
// list is read, whatever words its links are made of.
//   node test/link-words.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readDemoPage } from '../server/sources/page.ts';
import { about, ACTS, DEMO, DOES, GET, LISTS, LOADS, MATCH, NUMBER, PAGE, SEVERAL, SHOWS, speaks, STRONG, UNKNOWN } from '../server/sources/words.ts';

const SITE = 'https://site.test';
const page = (html: string, at = '/') => { const p = readDemoPage(html, SITE + at); return { ...p, demos: p.demos.map((d) => d.url.replace(SITE, '')), pages: p.pages.map((n) => n.url.replace(SITE, '')), next: p.next?.replace(SITE, '') ?? null }; };

test('words, also joined ones, with marks on their letters, and in other languages', () => {
  const kinds: [string, number][] = [
    ['demo', DEMO], ['Démos', DEMO], ['демо', DEMO], ['getdemo', GET | LOADS | DEMO], ['demoID', DEMO | PAGE], ['hltv_demo_list.php', DEMO | PAGE], ['HLTVDemos', DEMO], ['demo5', DEMO | NUMBER],
    ['Download', GET | LOADS], ['Pobierz', GET | LOADS], ['İndir', GET | LOADS], ['Скачать', GET | LOADS], ['file', GET], ['matches', PAGE | LISTS],
    ['delete', ACTS], ['Löschen', ACTS], ['usuń', ACTS], ['skasuj', ACTS], ['удалить', ACTS], ['deleteall', ACTS | PAGE], ['stoprecording', ACTS],
    // (cut at its capitals only when it is no word as a whole; "forget" is not "for" and "get", "leállít" is not "le", "all" and "it")
    ['DEMOs', DEMO], ['HLTVdemos', DEMO], ['POVs', DEMO], ['matchID', PAGE | LISTS], ['forget', UNKNOWN], ['leállít', ACTS], ['skjul', UNKNOWN], ['january', PAGE], ['grudnia', PAGE],
    // (nor is "silver" the Turkish "sil" and the Spanish "ver")
    ['silver', UNKNOWN], ['deschide', UNKNOWN], ['deletedemo', ACTS | DEMO], ['StopHLTV1', ACTS | DEMO | NUMBER], ['matchnr', PAGE | LISTS], ['Демозапись', DEMO],
    // "of the" in Spanish, and short for "delete"
    ['Demo del partido', DEMO | PAGE], ['Del 1', PAGE | NUMBER], ['del', ACTS | PAGE], ['del_demo', ACTS | PAGE | DEMO], ['cgi-bin', PAGE | UNKNOWN],
    ['Nexus', UNKNOWN], ['törvény', UNKNOWN], ['x'.repeat(100), UNKNOWN], ['17', NUMBER], ['', 0], [' - / ', 0],
  ];
  for (const [text, kind] of kinds) assert.equal(about(text) & ~(SHOWS | DOES | STRONG | MATCH | SEVERAL), kind, text);
  // a word that can be turned round into a command is none that only shows something
  for (const word of ['on', 'off', 'an', 'aus', 'open', 'start', 'record', 'запись', 'nahrát', 'connect', 'run', 'post', 'order']) assert.ok(about(word) & (UNKNOWN | ACTS), word);
  for (const part of ['/demo/12', 'getdemo.php?id=5', '/cs16-hltv-demos/', '/HLTV Demos/', 'download_hltv_demo.php', 'index.php?site=demos']) assert.ok(speaks(part), part);
  for (const part of ['/how-to-record-a-demo/', '/files/5', '/delete-demo/5', '/demonstration/']) assert.ok(!speaks(part), part);
});

/** Links as panels have them. `ask`: behind "/hltv.php?". */
const COMMANDS = ['action=connect', 'action=disconnect', 'action=record', 'action=stoprecording', 'action=quit', 'action=retry', 'action=cleanup', 'action=wipe', 'action=deleteall', 'action=on', 'action=skasuj',
  'do=zatrzymaj', 'do=durdur', 'cmd=stoppen', 'a=xyzzy', 'delete=17', 'del=17', 'weg=17', 'xyzzy=17', 'server=1&action=disconnect', 'page=1&del=2'];
const SAID = ['Clean old demos', 'Empty demo folder', 'Wipe demos', 'Delete all demos', 'HLTV off', 'Quit HLTV', 'Stop HLTV', 'Demos leeren', 'Vider les demos', 'Skasuj wszystkie dema', 'Xyzzy demos'];

test('no command of a panel is the next page of a list, and none that is known is offered as a page', () => {
  for (const ask of COMMANDS) for (const text of ['x', 'HLTV', '']) { const p = page(`<h1>HLTV panel</h1><a href="/hltv.php?${ask}">${text}</a>`); assert.deepEqual([p.next, p.inside], [null, []], `${ask} "${text}"`); }
  for (const text of SAID.filter((s) => !s.startsWith('Xyzzy') && !s.endsWith('off'))) assert.deepEqual(page(`<h1>HLTV panel</h1><a href="/hltv/17">${text}</a>`).pages, [], text);
  for (const ask of ['action=connect', 'do=start', 'action=stoprecording', 'demo=delete', 'del=17']) assert.deepEqual(page(`<h1>HLTV panel</h1><a href="/hltv.php?${ask}">HLTV</a>`).pages, [], ask);
  // a "2" is no page when it stands beside a demo, or when its address says otherwise
  const rows = (cell: (i: number) => string) => page(`<table>${[1, 2, 3].map((i) => `<tr><td>${cell(i)}</td><td><a href="/rec/HLTV-26122702${i}2-de_dust2.dem">Download</a></td></tr>`).join('')}</table>`, '/hltv.php');
  for (const ask of ['delete=', 'weg=', 'xyzzy=', 'page=1&del=', 'do=stop&id=', 'a=xyzzy&id=']) { const p = rows((i) => `<a href="/hltv.php?${ask}${i}">${i}</a>`); assert.deepEqual([p.next, p.pages, p.demos.length], [null, [], 3], ask); }
});

/** The pages that are offered, with a menu around the link. */
const offered = (href: string, text: string, at?: string) => page(`<ul><li><a href="/">Home</a></li><li><a href="/forum/">Forum</a></li><li><a href="${href}">${text}</a></li><li><a href="/contact.php">Contact</a></li><li><a href="/login.php">Login</a></li></ul>`, at).pages;

test('the page with the demos is the first one that is offered: menus, scripts and folders of many kinds', () => {
  for (const [href, text] of [
    ['/demos/', 'Demos'], ['/cs16/demos/', 'Demos'], ['/demos/2026/', 'Demos 2026'], ['/hltv.php?server=1', 'HLTV'], ['/index.php?site=demos', 'Demos'], ['/index.php?do=demos', 'Demos'], ['/index.php?do=cat&category=demos', 'Demos'],
    ['/demos.php', 'New demos'], ['/start.php?page=demos', 'Demos'], ['/download.php?cat=3', 'HLTV demos'], ['/download/hltv/3', 'HLTV demos'], ['/viewforum.php?f=3&sid=0f3a9c', 'HLTV demos'], ['/nagrania/', 'Dema'],
    ['/clan-rapid/demos', 'Demos'], ['/matches', 'Matches'], ['/hltv-demo-list.html', ''],
  ]) assert.equal(offered(href, text)[0], href, `${href} "${text}"`);
  // a page in a language that the program does not know is there, too, and so are pages without a word for demos
  assert.deepEqual(offered('/xyzzy/', 'Xyzzy'), ['/forum/', '/xyzzy/', '/contact.php', '/login.php']);
  // page 2 of the news is none of them, but a page can have a number for its name
  assert.deepEqual([page('<title>News</title><a href="?page=2">next &raquo;</a> <a href="?page=119">last</a> <a href="/shop">Shop</a>').pages, page('<a href="/?p=5">Demos</a> <a href="/?page_id=3">Clan</a>').pages], [['/shop'], ['/?p=5', '/?page_id=3']]);
  // what a web browser opens by itself belongs to the page
  assert.deepEqual(page('<meta http-equiv="refresh" content="0; url=/xyzzy.php?a=b">').inside, ['/xyzzy.php?a=b'].map((x) => SITE + x));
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
    // the recording that runs has nothing but "Stop". (What nobody knows is listed when nothing else is there.)
    if (!act.includes('xyzzy')) assert.deepEqual(page(row('27.12.2026', 'de_dust2', act), '/hltv.php').demos, [], act);
  }
  // teams have such words in their names, and signed links have words that nobody knows
  for (const link of ['<a href="/get.php?id=5">Kill Squad vs Stop It</a>', '<a href="/files/kill-squad_vs_ban-abu-de_nuke.dem">demo</a>', `<a href="/bucket/${N}?X-Amz-Date=1&X-Amz-Signature=2">${N}</a>`]) {
    assert.equal(page(row('27.12.2026', 'de_dust2', link), '/hltv.php').demos.length, 1, link);
  }
});

test('a list is read whatever words its links are made of', () => {
  const maps = ['de_dust2', 'de_nuke', 'de_train', 'de_inferno'], teams = ['Nexus', 'Kings', 'Orbit', 'Kill Squad'];
  const list = (link: (i: number) => [string, string], title = 'Demos', at = '/demos.php', more: (i: number) => string = () => '') => page(`<title>${title}</title><table>${maps.map((m, i) => { const [href, text] = link(i); return `<tr><td>${27 - i}.12.2026</td><td>${m}</td><td><a href="${href}">${text}</a></td>${more(i)}</tr>`; }).join('')}</table>`, at).demos.length;
  // whatever word the address has, and whatever the links are called
  for (const href of [(i: number) => `/demos.php?ver=${90 - i}`, (i: number) => `/demos.php?xyzzy=${90 - i}`, (i: number) => `/index.php?site=demos&action=xyzzy&id=${90 - i}`, (i: number) => `/demo/${90 - i}/${teams[i].toLowerCase().replace(' ', '-')}`,
    (i: number) => `/demo/${90 - i}/${maps[i].slice(3)}`, (i: number) => `/index.php?f=rapid-${i}-${maps[i]}.dem`, (i: number) => `/xyzzy.php?plik=rapid-${i}-${maps[i]}.dem.zip`]) {
    for (const text of [(i: number) => `Rapid vs ${teams[i]}`, (i: number) => teams[i], () => 'Xyzzy', () => '<img src="d.png">']) assert.equal(list((i) => [href(i), text(i)]), 4, `${href(0)} "${text(0)}"`);
  }
  for (const [href, text] of [['/descargar.php?id=', 'Descargar demo del partido'], ['/cgi-bin/get.pl?id=', 'Download'], ['/download.php?id=', 'Del 1'], ['/demos/week-', 'Week 1'], ['/demo.php?id=', 'World record'], ['/demo.php?id=', 'Demo starten'], ['/modules.php?name=Downloads&d_op=getit&lid=', 'WCG Final']]) assert.equal(list((i) => [`${href}${90 - i}`, text]), 4, text);
  // a word that is known in one row and not in the next one: of one kind
  const servers = ['public', 'deathmatch', 'gungame', 'mix'];
  assert.equal(list((i) => [`/demos/${servers[i]}/${90 - i}`, 'Watch']), 4);
  // files are listed whatever they are called; and a page for each demo below this one, or behind a player
  for (const text of ['Kick-Off Cup - de_nuke', 'Team Kill - de_nuke', 'The Purge', 'Non-Stop Public', 'Part 2 (after restart)', 'de_nuke (restart)', 'Silver Cup', 'Første del', 'Deschide', 'Save', 'Xyzzy']) assert.equal(list((i) => [`/f/HLTV-261227213${i}-${maps[i]}.dem`, text]), 4, text);
  assert.equal(list((i) => [`/demos/silver/HLTV-261227213${i}-${maps[i]}.dem`, 'Download']), 4);
  assert.equal(list((i) => [`/demos/rapid-vs-${teams[i].toLowerCase().replace(' ', '-')}/`, `Rapid vs ${teams[i]}`], 'Demos', '/demos/'), 4);
  for (const href of ['/players/somebody/demos/', '/player.php?demo=']) assert.equal(list((i) => [`${href}${90 - i}`, 'Watch'], 'POV demos'), 4, href);
});

test('what is known to do something is not listed, and a doubtful link only when there is hardly a better one', () => {
  const maps = ['de_dust2', 'de_nuke', 'de_train', 'de_inferno'];
  const list = (...cells: ((i: number) => string)[]) => page(`<title>HLTV</title><table>${maps.map((m, i) => `<tr><td>${27 - i}.12.2026</td><td>${m}</td>${cells.map((c) => `<td>${c(i)}</td>`).join('')}</tr>`).join('')}</table>`, '/hltv.php').demos;
  const a = (href: string, text: string) => (i: number) => `<a href="${href.replace('#', String(i))}">${text}</a>`;
  for (const [href, text] of [['/hltv/start/#', 'Start'], ['/hltv/start/#', 'HLTV'], ['/demo/hide/#', 'Hide'], ['/hltv.php?action=stop_recording&id=#', 'Stop recording'], ['/demo/#/confirm_delete', '<img src="x.png">'], ['/hltv/deleteDemo#', ''], ['/panel.php?demo=delete&id=#', ''], ['/hltv.php?server=#&action=enregistrer', 'Enregistrer']])
    assert.deepEqual(list(a(href, text)), [], `${href} "${text}"`);
  // one row has "Stop recording", the next ones "Delete recording"
  assert.deepEqual(list((i) => `<a href="/hltv.php?action=${i ? 'delete' : 'stop'}_recording&id=${i}">${i ? 'Delete recording' : 'Stop recording'}</a>`), []);
  // in one row the better link counts: "Get" and "Hide" for one file, "Demo" and a word that nobody knows, a player, a map that
  // only chooses which demos are shown, pictures of the match, its log
  assert.deepEqual(list((i) => `<a href="/rec/hide/x${i}-${maps[i]}.dem">Hide</a>`, (i) => `<a href="/rec/get/x${i}-${maps[i]}.dem">Get</a>`), maps.map((m, i) => `/rec/get/x${i}-${m}.dem`));
  for (const other of [a('/demo/xyzzy/#', 'Xyzzy'), a('/hltv.php?xyzzy=#', 'Fox#'), (i: number) => `<a href="/hltv.php?map=${maps[i]}">${maps[i]}</a>`, a('/match/#/screenshots/download', 'Download screenshots'), a('/match/#/logs/download', 'Download logs'), (i: number) => `<a href="/maps/${maps[i]}.zip">Map</a>`])
    assert.deepEqual(list(other, a('/demo/#', 'Demo')), [0, 1, 2, 3].map((i) => `/demo/${i}`), other(0));
  // the recording that runs has only such a link, and the others have a better one
  assert.equal(list((i) => (i ? a('/get.php?id=#', 'Download')(i) : '<a href="/hltv/xyzzy/0">Xyzzy</a>')).length, 3);
  // servers and maps to choose from are no demos
  assert.deepEqual(page(`<title>HLTV servers</title>${maps.map((m, i) => `<li>Rapid HLTV ${i} 192.0.2.7:2701${i} ${m} <a href="/server.php?id=${i}">Details</a></li>`).join('')}`, '/hltv').demos, []);
  assert.deepEqual(page(`<title>HLTV demos</title>${maps.map((m, i) => `<li><a href="?map=${i}">${m}</a></li>`).join('')}`, '/demos.php').demos, []);
  // what is called by the name of the file is the file; pictures of the match are none
  assert.equal(list((i) => `<a href="/misc.php?a=${i}">pug-${i}-${maps[i]}.dem.zip</a>`).length, 4);
  assert.equal(list(a('/files/9#', '<img src="dl.png">'), a('/files/5#', 'Screens')).length, 4);
});

const MAPS = ['de_dust2', 'de_nuke', 'de_train', 'de_inferno', 'de_tuscan', 'de_cbble'], TEAMS = ['Nexus', 'Kings', 'Orbit', '4Fun', 'Red Dragons', 'Titans'];
const FILES = MAPS.map((m, i) => `HLTV-26122${7 - i}2130-${m}.dem`);
/** A table with a row for each map: date, map, and what `cells` gives for the row. */
const table = (cells: (i: number) => string[], o: { title?: string; at?: string; date?: (i: number) => string; map?: (i: number) => string; head?: string; more?: string } = {}) =>
  page(`<title>${o.title ?? 'Demos'}</title>${o.more ?? ''}<table>${o.head ?? ''}${MAPS.map((m, i) => `<tr><td>${o.date?.(i) ?? `${27 - i}.12.2026`}</td><td>${o.map?.(i) ?? m}</td>${cells(i).map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</table>`, o.at ?? '/demos.php');
const link = (href: string, text: string) => `<a href="${href}">${text}</a>`, slug = (s: string) => s.toLowerCase().replace(/ /g, '-');

test('a link that may do something never takes the place of a better one in its row, whatever comes first', () => {
  const good: ((i: number) => [string, string])[] = [(i) => [`/hltv/download.php?id=${90 - i}`, 'Preuzmi'], (i) => [`/hltv/demo/${90 - i}`, `Rapid vs ${TEAMS[i]}`], (i) => [`/match/${90 - i}/demo`, '<img src="d.png">'], (i) => [`/hltv.php?a=get&f=${FILES[i]}`, 'Get'], (i) => [`/view.php?id=${90 - i}`, `Rapid vs ${TEAMS[i]}`]];
  const bad: ((i: number) => [string, string])[] = [(i) => [`/hltv/index.php?brisi=${FILES[i]}`, 'Bri\u0161i'], (i) => [`/hltv.php?akcia=zmazat&subor=${FILES[i]}`, 'Zmaza\u0165'], (i) => [`/hltv.php?slett=${FILES[i]}`, 'Slett'], (i) => [`/hltv.php?d=${FILES[i]}`, '<i class="trash"></i>'], (i) => [`/hltv.php?x=${90 - i}`, 'x'], (i) => [`/demo/${90 - i}/x`, '<i class="trash"></i>']];
  for (const g of good) for (const b of bad) for (const first of [true, false]) {
    const cells = (i: number) => { const both = [link(...g(i)), link(...b(i))]; return first ? both : both.reverse(); };
    assert.deepEqual(table(cells, { title: 'HLTV', at: '/hltv/' }).demos, MAPS.map((_, i) => g(i)[0]), `${g(0)} beside ${b(0)}`);
  }
});

test('no row of a list is left out because its title, its date or its map is written in another way', () => {
  const all = (cells: (i: number) => string[], o?: Parameters<typeof table>[1]) => { const n = table(cells, o).demos.length; assert.equal(n, 6, cells(0).join(' ') + cells(3).join(' ')); };
  // some titles have the word "demo", and a board for other demos is linked, too
  const titles = ['Rapid vs Nexus', 'Rapid vs Kings [demo]', 'Winter Cup final', 'Rapid - 4Fun', 'Our last LAN match', 'HLTV: Rapid vs Titans'];
  for (const href of ['/viewtopic.php?t=', '/view.php?id=', '/demos/thread-']) all((i) => [link(`${href}${90 - i}`, `${titles[i]} (${MAPS[i]})`)], { title: 'HLTV demos', more: link('/viewforum.php?f=7', 'POV demos') });
  for (const at of ['/demos/', '/dema/']) all((i) => [link(`${at}${90 - i}-${slug(titles[i]).replace(/[^a-z0-9-]/g, '')}.html`, titles[i])], { at });
  all((i) => [link(`/dema/rapid-kontra-${slug(TEAMS[i])}/`, `Rapid kontra ${TEAMS[i]}`)], { at: '/dema/', title: 'Dema' });
  // "Today", "dust2", and a map that nobody knows
  all((i) => [link(`/download.php?id=${90 - i}`, 'Download')], { date: (i) => (i < 2 ? 'Today, 21:40' : `${27 - i}.12.2026`), map: () => 'zorro' });
  all((i) => [link(`/download/${90 - i}/`, `Rapid vs ${TEAMS[i]} ${i % 3 ? MAPS[i] : MAPS[i].slice(3)}`)], { title: 'HLTV demos', date: () => '', map: () => '' });
  // the only link of a row is called after the map
  all((i) => [link(`/match.php?id=${90 - i}`, MAPS[i])], { map: () => '' });
  // files in a folder for each team or player, zips that people have named, and only names in the address
  for (const who of [TEAMS, ['kix', 'm1ster', 'kix', 'm1ster', 'kix', 'zorro']]) all((i) => [link(`/files/${slug(who[i])}/${FILES[i]}`, who[i])]);
  all((i) => [link(`/files/${['rapid_vs_nexus-de_dust2', 'rapid_kings', 'wintercup-final', 'cup-de_inferno', 'x', 'lan2026'][i]}.zip`, 'Download')], { title: 'HLTV demos' });
  all((i) => [link(`/demo.php?opponent=${slug(TEAMS[i])}&map=${MAPS[i]}`, 'Watch')]);
  // pictures in the link, and names in the address of a match
  all((i) => [link(`/demos/${90 - i}`, `<img src="a.png" alt="Rapid logo"> Rapid vs ${TEAMS[i]} <img src="b.png" alt="${TEAMS[i]} logo">`)], { at: '/demos' });
  for (const href of [(i: number) => `/match/${90 - i}/rapid-vs-${slug(TEAMS[i])}/download`, (i: number) => `/pugs/rapid/${90 - i}/download`]) all((i) => [link(href(i), 'Download')], { title: 'Matches', at: '/matches' });
});

test('a page that is not called one of demos: what stands over the column, or what a match hands out', () => {
  const head = '<tr><th>Date</th><th>Map</th><th>Player</th><th>Demo</th></tr>', get = (i: number) => link(`/dr/download.php?rid=${90 - i}`, 'Download');
  assert.equal(table((i) => [TEAMS[i], get(i)], { title: 'Deathrun records', at: '/dr/records.php', head }).demos.length, 6);
  assert.equal(table((i) => [TEAMS[i], get(i)], { title: 'Maps', at: '/dr/maps.php', head: head.replace('Demo', 'File') }).demos.length, 0);
  assert.equal(table((i) => [link(`?action=details&id=${50 - i}`, TEAMS[i]), get(i)], { title: 'Clanwars', at: '/clanwars/' }).demos.length, 6);
  assert.equal(table((i) => [link(`/modules.php?name=Downloads&d_op=getit&lid=${90 - i}`, `Rapid vs ${TEAMS[i]} ${MAPS[i]}`)], { title: 'Downloads', at: '/modules.php?name=Downloads&d_op=viewdownload&cid=3' }).demos.length, 6);
  // a link outside of the list that looks like the others is none of them
  assert.deepEqual(table((i) => [get(i)], { title: 'Matches', at: '/matches.php', more: link('/dr/download.php?rid=3', 'Download') }).demos, MAPS.map((_, i) => `/dr/download.php?rid=${90 - i}`));
});

test('two demos of one match, and many files with one name', () => {
  for (const pair of [(i: number) => [`/demo.php?id=${90 - i}&type=hltv`, `/demo.php?id=${90 - i}&type=pov`], (i: number) => [`/hltv/${90 - i}`, `/pov/${90 - i}`]]) assert.equal(table((i) => [`${link(pair(i)[0], 'HLTV')} ${link(pair(i)[1], 'POV')}`], { title: 'Matches', at: '/matches' }).demos.length, 12, pair(0).join(' '));
  assert.equal(table((i) => [link(`https://host.test/file/x${i}kq2v${i}/de_dust2.dem.zip/file`, 'Download')]).demos.length, 6);
});

test('servers and teams have words in their names that are commands elsewhere: "Kill-Zone", "Drop Zone cup"', () => {
  const maps = ['de_dust2', 'de_nuke', 'de_train'], file = (i: number) => `pug-${i}-${maps[i]}.dem`;
  const list = (link: (i: number) => [string, string]) => page(`<title>Demos</title>${maps.map((m, i) => { const [href, text] = link(i); return `<li>27.12.2026 ${m} <a href="${href}">${text}</a></li>`; }).join('')}`, '/demos/').demos.length;
  for (const link of [(i: number) => [`/files/kill-zone/${file(i)}`, 'Download'], (i: number) => [`/files/purge-gaming/${file(i)}`, '<img src="d.png">'], (i: number) => [`/get.php?server=kill-zone&id=${i}`, 'Download'], (i: number) => [`/demo/${i}`, `Kill-Zone pug ${i}`],
    (i: number) => [`/f/${file(i)}`, 'Kill Zone'], (i: number) => [`/demo/${i}`, 'Drop Zone cup'], (i: number) => [`/f/hns-${i}.dem`, 'Hide and Seek'], (i: number) => [`/f/${file(i)}`, 'Save'], (i: number) => [`/get.php?id=${i}`, 'Speichern'],
    (i: number) => [`/view.php?id=${i}`, 'View'], (i: number) => [`/details.php?id=${i}`, `Rapid vs Nexus ${i}`]] as ((i: number) => [string, string])[]) assert.equal(list(link), 3, link(0).join(' '));
  for (const [href, text] of [['/demos/', 'Kill-Zone demos'], ['/kill-zone/demos/', 'Demos'], ['/kill-zone-demos/', 'Kill-Zone demos'], ['/rapid-demos/', 'Rapid demos'], ['/kick-off-cup/demos', 'Kick-Off Cup']]) assert.equal(offered(href, text)[0], href, href);
  // but with "delete" any word can stand, and beside a better link a name with "stop" is not listed either
  assert.deepEqual(page(`<title>HLTV</title><li>de_nuke 27.12.2026 <a href="/hltv/1/stop-zone">x</a> <a href="/hltv/1">demo</a></li>`).demos, ['/hltv/1']);
  for (const [href, text] of [['/f/delete-zone/x', 'Delete zone'], ['/hltv/1/delete-zone', 'x'], ['/delete-zone-demos/', 'Delete zone demos']]) { const p = page(`<title>HLTV</title><li>de_nuke 27.12.2026 <a href="${href}">${text}</a></li>`); assert.deepEqual([p.demos, p.pages], [[], []], href); }
});

test('the address of a command is not taken from the source of the page either', () => {
  const row = (verb: string) => `<title>HLTV recordings</title><li>HLTV-2612262110-de_nuke.dem <button onclick="fetchFile(17)">Download</button> <a href="/hltv/${verb}/HLTV-2612262110-de_nuke.dem">x</a></li>`;
  for (const verb of ['delete', 'stop', 'usun']) assert.deepEqual(page(row(verb), '/hltv').demos, [], verb);
  assert.deepEqual(page(`<title>HLTV</title><script>go("/hltv/delete/HLTV-2612262110-de_nuke.dem"); get("/f/HLTV-2612262110-de_nuke.dem")</script><a href="/rec/HLTV-2612262110-de_nuke.dem/finish"><i></i></a>`, '/hltv').demos, ['/f/HLTV-2612262110-de_nuke.dem']);
});

test('the next page of a list, and numbers that are none', () => {
  // "1 2 3" are the pages of a list when their question says so: "Start HLTV: 1 (running) 2 3" are three servers
  const numbers = (ask: string, first = 'link') => page(`<title>HLTV</title><a href="/rec/x-de_nuke.dem">x</a><p>${[1, 2, 3].map((n) => (n > 1 || first === 'link' ? `<a href="/hltv.php?${ask}${n}">${n}</a>` : first)).join(' ')}</p>`, '/hltv.php').next;
  for (const ask of ['rec=', 's=', 'start=', 'do=map&n=', 'starten=', 'uruchom=', 'weg=', 'delay=', 'xyzzy=', 'delete&id=', 'stop&id=', 'rec&id=', 'page=start&id=', 'a=xyzzy&page=']) for (const first of ['link', '1 (running)', '<b>1</b>']) assert.equal(numbers(ask, first), null, `${ask} ${first}`);
  assert.deepEqual(['page=', 'strona=', 'p='].map((ask) => numbers(ask, '<b>1</b>')), ['/hltv.php?page=2', '/hltv.php?strona=2', '/hltv.php?p=2']);
  // and not when "1" is a link to this very page either: it can be the HLTV that runs
  for (const self of ['#', '/hltv.php']) for (const ask of ['start=', 'rec=', 'connect=', 'spusti=', 's=', 'xyzzy=', 'server=', 'nr=']) assert.equal(numbers(ask, `<a href="${self}">1</a>`), null, ask);
  // and when the numbers grow in even steps from this page on: by the demos of a page, not by 60 seconds
  const steps = (ask: string, ...at: number[]) => page(`<title>HLTV</title>${MAPS.map((m, i) => `<p>${m} <a href="/rec/${FILES[i]}">x</a></p>`).join('')}<p>1 ${at.map((n, i) => `<a href="/hltv.php?${ask}${n}">${i + 2}</a>`).join(' ')}</p>`, '/hltv.php').next;
  assert.deepEqual([steps('row=', 10, 20), steps('inicio=', 6, 12), steps('start=', 25, 50), steps('pos=', 6), steps('f=6&prune_day=100&st=', 25, 50)], ['/hltv.php?row=10', '/hltv.php?inicio=6', '/hltv.php?start=25', null, '/hltv.php?f=6&prune_day=100&st=25']);
  // ("1" leads somewhere else than to this page: these are servers, or minutes)
  assert.deepEqual(['id=', 'min=', 'start='].map((ask) => numbers(ask, `<a href="/hltv.php?${ask}1">1</a>`)), [null, null, null]);
  assert.deepEqual([steps('d=', 120, 180), steps('start=', 8, 9), steps('start=', 10, 15), steps('start=', 27016, 27017), steps('min=', 2, 3), steps('id=', 25), steps('start=', 10)], [null, null, null, null, null, null, null]);
  // two rows of numbers: the choice of a server above the pager, or what starts it
  const both = (above: string, pager: string) => page(`<title>HLTV</title><p>${above}</p><p>x <a href="/rec/${FILES[0]}">x</a></p><p>${pager}</p>`, '/hltv.php').next;
  const pager = '<a href="/hltv.php">1</a> <a href="/hltv.php?page=2">2</a> <a href="/hltv.php?page=3">3</a>';
  for (const ask of ['server=', 'day=', 'start=', 'rec=', 'xyzzy=', 'cmd=', 'd=']) assert.equal(both([1, 2, 3].map((n) => `<a href="/hltv.php?${ask}${n}">${n}</a>`).join(' '), pager), '/hltv.php?page=2', ask);
  // "Weiter" can go on with a recording, and "Next" can be the next map
  const word = (link: string) => page(`<title>HLTV</title><a href="/rec/x-de_nuke.dem">x</a> ${link}`, '/hltv.php').next;
  for (const link of ['<a href="/hltv.php?weiter=1">Weiter</a>', '<a href="/hltv.php?s=1">Next</a>', '<a href="/hltv.php?next=1">&gt;</a>', '<a href="/hltv/start/2">2</a>', '<a href="/hltv.php?cmd=next">Next</a>', '<a href="/hltv/weiter/2">Weiter</a>', '<a href="/hltv.php?weiter&id=2">Weiter</a>', '<a href="/hltv.php?xyzzy=2&page=1">2</a>', '<a href="/hltv.php?s=2">Next</a>', '<a href="/hltv/map/2">Next</a>', '<a href="/hltv.php?map=2">Next</a>', '<a rel="next" href="/hltv.php?stop=1">x</a>']) assert.equal(word(link), null, link);
  for (const [link, to] of [['<a href="/search?updated-max=2026-12-20T10:00:00&max-results=7">Older Posts</a>', '/search?updated-max=2026-12-20T10:00:00&max-results=7'], ['<a href="/hltv.php?from=x&seen=5">Next page</a>', '/hltv.php?from=x&seen=5'],
    ['<a href="/hltv.php?status=finished&page=2">2</a>', '/hltv.php?status=finished&page=2'], ['<a href="/hltv-page-2.html">Next</a>', '/hltv-page-2.html'], ['<a href="/hltv.php?page2">2</a>', '/hltv.php?page2'],
    ['<a href="/hltv.php?10.list.3.10.download_datestamp.DESC.">2</a>', '/hltv.php?10.list.3.10.download_datestamp.DESC.'], ['<a href="/hltv/page/2/">Oudere berichten</a>', '/hltv/page/2/'], ['<a href="/hltv.php?s=2">Page 2</a>', '/hltv.php?s=2']]) assert.equal(word(link), to, link);
  for (const ask of ['page=', 'pageNumber=', 'currentpage=', 'pn=', 'stranica=']) assert.equal(numbers(ask), `/hltv.php?${ask}2`);
  // the order of a list is no command, nor is one that is switched off
  assert.deepEqual(['sort=rating&page=', 'orderby=rate&page=', 'edit=0&page=', 'del=&page='].map((ask) => numbers(ask)), ['sort=rating&page=2', 'orderby=rate&page=2', 'edit=0&page=2', 'del=&page=2'].map((s) => `/hltv.php?${s}`));
});

test('rows of numbers that start or record something, above and below the real pages of a list', () => {
  const list = `<table>${MAPS.map((m, i) => `<tr><td>${m}</td><td><a href="/rec/${FILES[i]}">x</a></td></tr>`).join('')}</table>`, row = (links: [string, string][]) => `<p>${links.map(([href, text]) => `<a href="${href}">${text}</a>`).join(' ')}</p>`;
  const next = (...rows: string[]) => { const p = page(`<title>HLTV</title>${rows[0] ?? ''}${list}${rows.slice(1).join('')}`, '/hltv.php'); return [p.next, !!p.maybe]; };
  const numbers = (of: (n: number) => string, first = of(1)) => row([[first, '1'], [of(2), '2'], [of(3), '3']]);
  const doing: ((n: number) => string)[] = [(n) => `/hltv.php?send=${n * 25}`, (n) => `/hltv.php?page=ferma&id=${n * 60}`, (n) => `/zapni.php?id=${n * 6}`, (n) => `/xyzzy.php?id=${n * 6}`, (n) => `/hltv.php?felvesz&id=${n * 6}`, (n) => `/hltv.php?id=${n * 6}&xyzzy=1`, (n) => `/hltv.php?page=1&xyzzy=${n * 30}`, (n) => `/hltv.php?xyzzy=${n}`, (n) => `/hltv/${n}/xyzzy`, (n) => `/record/${n}`];
  for (const of of doing) {
    assert.equal(next(numbers(of))[0], null, of(2));
    assert.equal(next(numbers(of, '#'))[0], null, `${of(2)}, the first one runs`);
    if (!/xyzzy=\d+$/.test(of(2))) assert.equal(next(row([[of(1), 'Next']]))[0], null, `${of(1)} "Next"`);
    // the real pages are found all the same
    for (const pages of [(n: number) => (n > 1 ? `/hltv.php?page=${n}` : '/hltv.php'), (n: number) => `/hltv.php?start=${(n - 1) * 6}`, (n: number) => `/hltv.php?pageNum_rsDemos=${n - 1}&totalRows_rsDemos=80`, (n: number) => `/hltv/offset/${(n - 1) * 6}`]) {
      assert.equal(next(numbers(of), numbers(pages))[0], pages(2), `${of(2)} above ${pages(2)}`);
      assert.equal(next('', numbers(pages), numbers(of))[0], pages(2), `${of(2)} below ${pages(2)}`);
    }
  }
  // another question that nobody knows: the person is asked
  assert.deepEqual(next(row([['/hltv.php', '1'], ['/hltv.php?xyzzy=1&start=6', '2'], ['/hltv.php?xyzzy=1&start=12', '3']])), [null, true]);
});

test('the page behind this one by its address alone: "/page/2/" and "?paged=2", and no entry of a menu, no other server and no row of a demo', () => {
  const files = `<table>${MAPS.map((m, i) => `<tr><td>${m}</td><td><a href="/rec/${FILES[i]}">x</a></td></tr>`).join('')}</table>`, read = (links: [string, string][], at: string) => { const p = readDemoPage(`<title>HLTV demos</title>${files}<p>${links.map(([href, text]) => `<a href="${href}">${text}</a>`).join(' ')}</p>`, SITE + at); return [p.next?.replace(SITE, '') ?? null, p.maybe && [p.maybe.name, p.maybe.url.replace(SITE, ''), p.maybe.key]]; };
  assert.deepEqual(read([['/hltv/page/2/', 'Oudere berichten']], '/hltv/'), ['/hltv/page/2/', null]);
  assert.deepEqual(read([['/?page_id=2', 'Over ons'], ['/?cat=3&paged=2', 'Oudere berichten']], '/?cat=3'), ['/?cat=3&paged=2', null]);
  // the news of the same blog, the custom pages of a site, other cups, servers and months
  for (const [links, at] of [[[['/news/page/2/', 'Oudere berichten']], '/hltv/'], [[['/viewpage.php?page_id=1', 'News'], ['/viewpage.php?page_id=4', 'Rules']], '/viewpage.php?page_id=3'], [[1, 2, 3, 4, 5, 6].map((n) => [`/cup${n}/`, `Cup ${n}`]), '/cup7/'], [[['/hltv2/', 'War'], ['/hltv3/', 'Deathmatch']], '/hltv1/'], [[['/demos/2026/2/', 'February'], ['/demos/2026/1/', 'January']], '/demos/2026/12/']] as [[string, string][], string][])
    assert.deepEqual(read(links, at), [null, null], at);
  // a menu whose pages have numbers
  for (const key of ['page', 'seite', 'str', 'p']) assert.deepEqual(read([['Status', 1], ['Stop HLTV', 3], ['Xyzzy HLTV', 4], ['Contact', 6]].map(([text, n]) => [`/index.php?${key}=${n}`, String(text)]), `/index.php?${key}=2`), [null, null], key);
  // one link with a word that nobody knows: the person is asked. What the person has called a page is one from then on, but not with another question beside it.
  assert.deepEqual(read([['/hltv.php?page=2', 'Verder']], '/hltv.php'), [null, ['Verder', '/hltv.php?page=2', 'page']]);
  assert.deepEqual(read([['/hltv.php?page=2', 'Stop HLTV']], '/hltv.php'), [null, null]);
  const trusted = (link: string, at = '/hltv.php') => readDemoPage(`<title>HLTV demos</title>${files}<p>${link}</p>`, SITE + at, { trusted: 'nr' }).next?.replace(SITE, '') ?? null;
  assert.deepEqual([trusted('<a href="/hltv.php?nr=2">Verder</a>'), trusted('<a href="/hltv.php?nr=2">2</a>'), trusted('<a href="/hltv.php?nr=1">Terug</a> <a href="/hltv.php?nr=3">Verder</a>', '/hltv.php?nr=2')], ['/hltv.php?nr=2', '/hltv.php?nr=2', '/hltv.php?nr=3']);
  assert.deepEqual(['/server.php?nr=2', '/hltv.php?nr=2&hltv=aus'].map((href) => trusted(`<a href="${href}">2</a>`)), [null, null]);
  // a number behind the address, and an arrow or a word that nobody knows: the person is asked once for the list
  for (const [to, at] of [['/hltv/2', '/hltv'], ['/hltv-2.html', '/hltv.html'], ['/hltv/pagina/2', '/hltv']]) for (const text of ['Kitas', '<img src="next.gif">', '<i class="fa fa-angle-right"></i>']) {
    const [next, maybe] = read([[to, text]], at);
    assert.deepEqual([next, maybe && [maybe[1], maybe[2]]], [null, [to, '/']], `${to} ${text}`);
    assert.equal(readDemoPage(`<title>HLTV demos</title>${files}<p><a href="${to}">${text}</a></p>`, SITE + at, { trusted: '/' }).next, SITE + to);
  }
  const behind = readDemoPage(`<title>HLTV demos</title>${files}<p><a href="/hltv/1">Atgal</a> <a href="/hltv/3">Kitas</a></p>`, `${SITE}/hltv/2`, { trusted: '/', number: 2 });
  assert.equal(behind.next, `${SITE}/hltv/3`);
  // the rows of a panel: what stands beside a demo is about that demo ("odstrani" is "remove", not a "stran")
  for (const ask of ['odstrani=#', 'odstraneni=#', 'p=#&akcija=brisi', 'islem=yoket&p=#', 'page=#', 'strana=#&x=1']) {
    const p = page(`<title>HLTV</title><table>${MAPS.map((m, i) => `<tr><td>${m}</td><td><a href="/rec/${FILES[i]}">Prenesi</a></td><td><a href="/hltv.php?${ask.replace('#', String(i + 1))}">Bri\u0161i</a></td></tr>`).join('')}</table>`, '/hltv.php');
    assert.deepEqual([p.demos.length, p.next, p.maybe], [MAPS.length, null, null], ask);
  }
  assert.deepEqual(['odstrani=', 'odstraniti='].map((ask) => read([1, 2, 3].map((n) => [`/hltv.php?${ask}${n}`, String(n)]), '/hltv.php')[0]), [null, null]);
  for (const ask of ['strana=', 'cislostrany=', 'cisloStrany=', 'aktualniStranka=', 'brojstranice=', 'str=']) assert.equal(read([1, 2, 3].map((n) => [`/hltv.php?${ask}${n}`, String(n)]), '/hltv.php')[0], `/hltv.php?${ask}2`);
});

test('the menus of Joomla, Drupal, PHP-Nuke, uCoz and others, addresses made of the title, and folders', () => {
  for (const [href, text] of [
    ['/index.php?option=com_content&view=article&id=12&Itemid=45', 'Demos'], ['/index.php?option=com_docman&Itemid=26', 'Demos'], ['/?q=taxonomy/term/5', 'Demos'], ['/?q=node/12', 'Demos'], ['/index.php?site=static&staticID=5', 'Demos'], ['/modules.php?name=Content&pa=showpage&pid=5', 'Demos'],
    ['/modules.php?op=modload&name=Downloads&file=index', 'Downloads'], ['/load/', 'Каталог файлов'], ['/index.php?menu=demos', 'Demos'], ['/index.php?xyzzy=demos', 'Demos'], ['/index.php?self-demos', 'Demos'], ['/index.php?/forum/3-demos/', 'Demos'], ['/downloads.php?id=3', 'HLTV demos'],
    ['/demos?server=1', 'CS 1.6 [Xyzzy]'], ['/unsere-demos/', 'Unsere Demos'], ['/nashi-demki/', 'Наши демки'], ['/xyzzy-demos/', 'Demos'], ['/demos-del-clan/', 'Demos del clan'], ['/demos/', 'Xyzzy demos'], ['/downloads.php?cat=3', 'Neue Demos'], ['/index.php?do=cat&id=3', 'Demos'],
  ]) assert.equal(offered(href, text)[0], href, `${href} "${text}"`);
  // in the listing of a folder the last folder is the newest, and the same listing in another order is no other page
  const names = ['nexus/', 'january/', '2026/'], sorts = '<a href="?C=N;O=D">Name</a> <a href="?C=M;O=A">Last modified</a> <a href="?C=S;O=A">Size</a>';
  assert.deepEqual(page(`<title>Index of /demos</title><pre>${sorts}<hr><a href="/">Parent Directory</a>\n${names.map((n) => `<a href="${n}">${n}</a> 2026-12-27 10:00 -`).join('\n')}</pre>`, '/demos/').pages, [...names.map((n) => `/demos/${n}`).reverse(), '/']);
});

test('pages as real sites have them: pugs without the word "demo", topics about HLTV, and people beside the demos', () => {
  // each pug with its map, its begin and its end, and links to pages about it
  const pug = (id: number, map: string, when: string, off = '') => `<div class="pug"><div class="media"><h4>MR 15<br>${map} <span>Counter-Terrorist 14</span> <span>Terrorist 16</span></h4><p><a href="/pugs?serverips%5B%5D=192.0.2.7">PUG:MIX 3</a> <span>${when}</span></p></div>
    <div class="row"><a href="/pugs/${id}">PUG Stats</a> <a href="/pugs/${id}/global">Player Stats</a> <a href="/pugs/${id}?#comments">Comments (0)</a> <a href="/pugs/${id}/download" class="btn ${off}">${off ? 'Corrupt (0)' : 'Download (5)'}</a></div></div>`;
  const p = readDemoPage(`<title>PUG List</title><div class="list">${pug(3, 'de_season', 'Dec 28 2026 12:37AM - Dec 28 2026 01:07AM')}${pug(2, 'de_cache', 'Dec 27 2026 11:51PM - Dec 28 2026 12:31AM')}${pug(1, 'de_train', 'Dec 27 2026 08:00PM - Dec 27 2026 08:40PM', 'disabled')}</div>`, `${SITE}/pugs`);
  assert.deepEqual(p.demos.map((d) => [d.url.replace(SITE, ''), d.map, d.date]), [['/pugs/3/download', 'de_season', '2026-12-28 00:37'], ['/pugs/2/download', 'de_cache', '2026-12-27 23:51']]);
  // what a search for "hltv" brings: complaints about its admin, and who wrote them
  const topic = (i: number, title: string) => `<li><a href="/profile/${i}-somebody/" title="Profile of somebody"><img src="b.png" alt="somebody"></a> <a href="/topic/${i}-x/?do=findComment&comment=${i}">${title}</a> <time datetime="2026-09-25T20:07:40Z">25.09.2026</time></li>`;
  assert.deepEqual(page(`<title>Tag: hltv</title><ol>${topic(1, 'Complaint about the HLTV admin')}${topic(2, 'HLTV of the server')}${topic(3, 'hltv')}</ol>`, '/tags/hltv/').demos, []);
  assert.deepEqual(page(`<title>HLTV demos</title><ol>${topic(1, 'Rapid vs Nexus de_nuke')}${topic(2, 'Rapid vs Kings de_train')}</ol>`, '/forum/hltv/').demos.length, 2);
});

test('demos with one file name: another server or cup is another demo, another way to hand it out is not', () => {
  const links = (...asks: string[]) => page(`<title>Demos</title>${asks.map((a) => `<li>de_nuke <a href="/get.php?${a}">Download</a></li>`).join('')}`, '/demos').demos.length;
  assert.equal(links('server=public&file=last.dem', 'server=mix&file=last.dem', 'server=pug&file=last.dem'), 3);
  assert.equal(links('dir=jan&file=final.dem', 'dir=feb&file=final.dem'), 2);
  assert.equal(links('a=get&file=last.dem', 'a=view&file=last.dem'), 1);
});
