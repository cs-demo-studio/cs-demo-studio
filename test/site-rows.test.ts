// What belongs to one demo on a page of any site, and what is something else: rows without a day or a map, demos with two links,
// boxes beside each other, columns and parts of a page, and pages that only lead to lists (server/sources/page.ts).
//   node test/site-rows.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readDemoPage } from '../server/sources/page.ts';

const SITE = 'https://site.test';
const page = (html: string, at = '/demos.php') => readDemoPage(html, SITE + at).demos.map((d) => ({ ...d, url: d.url.replace(SITE, '') }));
const urls = (html: string, at?: string) => page(html, at).map((d) => d.url);
const link = (href: string, text: string) => `<a href="${href}">${text}</a>`;

const TEAMS = ['Nexus', 'Kings', 'Orbit', '4Fun', 'Red Dragons', 'Titans'], MAPS = ['de_dust2', 'de_nuke', 'de_train', 'de_inferno', 'de_dust2', 'de_nuke'], ALL = [0, 1, 2, 3, 4, 5];
const slug = (i: number) => `rapid-vs-${TEAMS[i].toLowerCase().replace(' ', '-')}`, day = (i: number) => `${27 - i}.12.2026`;
/** A table with a row for each match. */
const table = (cells: (i: number) => string[], head: string[] = [], rows = ALL) => `<table>${head.length ? `<tr>${head.map((h) => `<th>${h}</th>`).join('')}</tr>` : ''}${rows.map((i) => `<tr>${cells(i).map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</table>`;
const match = (i: number) => [day(i), `Rapid vs ${TEAMS[i]}`, MAPS[i]];

test('a demo with an address that has no number: the title of the match, or letters at random', () => {
  const keys = ['KMjSKgkM', 'hNxyWPZq', 'x7kq2vRt', 'Doxclogg', 'bAzTuuQe', 'OokVDCyO'];
  for (const make of [(i: number) => `/match/${slug(i)}`, (i: number) => `/files/${slug(i)}/`, (i: number) => `/${slug(i)}/`, (i: number) => `https://host.test/file/${keys[i]}`, (i: number) => `/get.php?f=${slug(i)}`])
    assert.deepEqual(urls(`<title>Demos</title>${table((i) => [...match(i), link(make(i), 'Download')])}`), ALL.map(make), make(0));
  assert.deepEqual(urls(`<title>Matches</title>${table((i) => [...match(i), link(`/files/${slug(i)}.zip`, 'Download')])}`, '/matches'), ALL.map((i) => `/files/${slug(i)}.zip`));
  // called by its own address, as forums make links, and file hosts ask for something, too
  const drive = (i: number) => `https://drive.test/file/d/1${keys[i]}${keys[5 - i]}/view?usp=sharing`;
  assert.deepEqual(urls(`<title>HLTV demos</title>${ALL.map((i) => `<div class="post"><h3>${link(`/viewtopic.php?p=${i + 30}#p${i + 30}`, 'Re: HLTV demos')}</h3><p>Rapid vs ${TEAMS[i]} ${MAPS[i]}</p><p>${link(drive(i), `${drive(i).slice(0, 30)} ... ${drive(i).slice(-10)}`)}</p></div>`).join('')}`, '/viewtopic.php?t=8'), ALL.map(drive));
});

test('rows whose day and map cannot be read stay when their links plainly hand out demos', () => {
  const get = (i: number) => link(`/download.php?id=${90 - i}`, 'Download'), want = ALL.map((i) => `/download.php?id=${90 - i}`);
  const list = (cells: (i: number) => string[], title = 'Demos') => assert.deepEqual(urls(`<title>${title}</title>${table(cells)}`), want, cells(0).join(' '));
  // the newest ones say "Today", the others have a day
  list((i) => [`Rapid vs ${TEAMS[i]}`, 'Dust2', i < 4 ? 'Today, 21:40' : `${27 - i}.12.2026 21:40`, get(i)]);
  list((i) => [`Rapid vs ${TEAMS[i]}`, 'Dust2', `${i + 2} hours ago`, get(i)]);
  list((i) => ['kix', `Rapid vs ${TEAMS[i]}`, '43 MB', get(i)], 'POV demos');
  // the match in one row, its button in the next
  assert.deepEqual(urls(`<title>Demos</title><table>${ALL.map((i) => `<tr><td>${match(i).join('</td><td>')}</td></tr><tr><td colspan="3">${get(i)}</td></tr>`).join('')}</table>`), want);
  // the title is the link
  assert.equal(page(`<title>Dema</title>${ALL.map((i) => `<div class="item"><h3>${link(`/dema/${90 - i}-${slug(i)}.html`, `Rapid kontra ${TEAMS[i]}`)}</h3><p>${i < 4 ? 'Dzisiaj, 21:40' : day(i)} | kix</p><p>Liga, dust2, 16:12</p></div>`).join('')}`, '/dema/').length, 6);
  // one or two of them are no list
  assert.deepEqual(urls(`<title>Demos</title><p>Our demo player ${get(0)}</p>`), []);
});

test('beside its demo a match can have its map, movies, screenshots or other files to download', () => {
  const demo = (i: number) => link(`/demo.php?id=${90 - i}`, 'Demo'), want = ALL.map((i) => `/demo.php?id=${90 - i}`), others: [string, (i: number) => string][] = [
    ['its map', (i) => link(`/download.php?id=${4 + (i % 4)}`, 'Download')], ['the name of its map', (i) => link(`/download.php?id=${4 + (i % 4)}`, MAPS[i])], ['Download map', (i) => link(`/files/get/${4 + (i % 4)}`, 'Download map')],
    ['Download AC files', (i) => link(`/ac/${90 - i}/download`, 'Download AC files')], ['screenshots', (i) => link(`/screens/${90 - i}.zip`, 'Download')], ['a movie', (i) => link(`/video/${90 - i}/download`, 'Download video')],
    ['its config', (i) => link(`/configs/${90 - i}/download`, 'Download')], ['favourites', (i) => link(`/fav.php?demo=${90 - i}`, 'Add to favourites')], ['a star', (i) => link(`/demo/${90 - i}/favourite`, '<i></i>')], ['a friend', (i) => link(`/send.php?demo=${90 - i}`, 'Send to a friend')],
    ['information', (i) => link(`/info.php?demo=${90 - i}`, 'Info')],
  ];
  for (const [what, other] of others) for (const [title, at] of [['Matches', '/matches.php'], ['Demos', '/demos.php']]) for (const last of ['Demo', '']) {
    const html = `<title>${title}</title>${table((i) => [day(i), `Rapid vs ${TEAMS[i]}`, `${MAPS[i]} ${other(i)}`, `16:${i}`, demo(i)], ['Date', 'Match', 'Map', 'Score', last])}`;
    assert.deepEqual(urls(html, at), want, `${what}, ${title}, "${last}"`);
  }
  // without a "Demo" the "Download" of a match is its demo, whatever the button says, but not the one that several matches share
  for (const text of ['Download', 'Play', 'Details', '45 MB']) assert.equal(page(`<title>Matches</title>${table((i) => [...match(i), link(`/match/${90 - i}/download`, text)])}`, '/matches.php').length, 6, text);
  assert.deepEqual(urls(`<title>Matches</title>${table((i) => [...match(i), link(`/download.php?id=${4 + (i % 4)}`, 'Download')])}`, '/matches.php'), []);
});

test('columns: what stands over them counts, also when a cell goes over several rows, but no server and no person is a demo', () => {
  const head = ['Date', 'Match', 'Map', 'Demo'], size = (i: number) => link(`/files/${90 - i}`, '43 MB');
  const rows = ALL.map((i) => `<tr>${i % 3 ? '' : `<td rowspan="3">${day(i)}</td>`}<td>Rapid vs ${TEAMS[i]}</td><td>${MAPS[i]}</td><td>${size(i)}</td></tr>`).join('');
  assert.deepEqual(urls(`<title>Results</title><table><tr><th colspan="4">Season 9</th></tr><tr>${head.map((h) => `<th>${h}</th>`).join('')}</tr>${rows}</table>`, '/results.php'), ALL.map((i) => `/files/${90 - i}`));
  for (const [what, cell] of [['a server', (i: number) => link(`/servers/${i % 3}`, `192.0.2.${i % 3}:27020`)], ['who recorded it', (i: number) => link(`/user/${i}`, 'kix')], ['how many there are', (i: number) => link(`/event/${i}`, String(20 + i))]] as [string, (i: number) => string][])
    assert.deepEqual(urls(`<title>Results</title>${table((i) => [...match(i), cell(i)], ['Date', 'Match', 'Map', what.startsWith('how') ? 'Demos' : 'HLTV'])}`, '/results.php'), [], what);
});

test('a page of maps is none of demos, whatever the site is called', () => {
  const maps = table((i) => [['de_tuscan', 'de_forge', 'de_cbble', 'de_mirage', 'de_train', 'de_aztec'][i], day(i), link(`/download.php?id=${40 + i}`, 'Download')], ['Map', 'Added', '']);
  for (const [title, at] of [['Maps - Rapid PUGs', '/maps.php'], ['Rapid pugs | Maps', '/pugs/maps.php'], ['Maps', '/matches/?page=maps']]) assert.deepEqual(urls(`<title>${title}</title><h1>Maps</h1>${maps}`, at), [], title);
  assert.deepEqual(urls(`<title>Winter Cup</title><h2>Rounds and matches</h2>${table((i) => [`Round ${i + 1}`, day(i), MAPS[i], link(`/download.php?id=${40 + i}`, 'Download')])}`, '/cup/winter'), []);
  // the site puts a number before the name of each file
  assert.deepEqual(urls(`<title>Files</title>${table((i) => [link(`/uploads/129384${i}_${MAPS[i]}_winter.zip`, 'Get')])}`, '/files.php'), []);
  assert.equal(page(`<title>Files</title>${table((i) => [link(`/uploads/2026122${i}_${MAPS[i]}.zip`, 'Get')])}`, '/files.php').length, 6);
});

test('the parts of a page: only what stands below "Demos"', () => {
  const part = (name: string, from: number, titles: string[]) => `<h2>${name}</h2>${table((i) => [titles[i], day(i), '2 MB', link(`/download.php?id=${from + i}`, 'Download')], [], titles.map((_, i) => i))}`;
  const demos = part('Demos', 80, ALL.map((i) => `Rapid vs ${TEAMS[i]} (${MAPS[i]})`)), rest = part('Configs', 60, ['kix config', 'autoexec']) + part('Maps', 40, ['de_tuscan', 'cs_assault_2k']) + part('Tools', 20, ['HLTV 1.1.2.7', 'TeamSpeak 3']), want = ALL.map((i) => `/download.php?id=${80 + i}`);
  for (const body of [demos + rest, rest + demos, part('Configs', 60, ['kix config']) + demos + part('Maps', 40, ['de_tuscan'])]) assert.deepEqual(urls(`<title>Downloads</title><h1>Downloads</h1>${body}`, '/downloads'), want);
  // "December" and "November" in the size of "Demos" are parts of it, and so are smaller headings
  const month = (tag: string, name: string, some: number[]) => `<${tag}>${name}</${tag}>${table((i) => [...match(i), link(`/download.php?id=${80 + i}`, 'Download')], [], some)}`;
  for (const tag of ['h2', 'h3']) assert.deepEqual(urls(`<title>Rapid</title><h2>Demos</h2>${month(tag, 'December 2026', [0, 1, 2])}${month(tag, 'Winter Cup', [3, 4, 5])}`, '/page/3'), want, tag);
  // movies say themselves what they are
  assert.deepEqual(urls(`<title>Demos and movies</title>${ALL.map((i) => `<p>${match(i).join(' ')} ${link(i < 4 ? `/files/pug-${i}-${MAPS[i]}.dem.zip` : `/files/rapid_movie_${i}.${i % 2 ? 'avi' : 'mp4'}`, 'Download')}</p>`).join('')}`).length, 4);
});

test('a page that only leads to lists of demos has none itself', () => {
  const boards = ['HLTV demos', 'POV demos', 'Demos 2025', 'Demos 2024'].map((name, i) => `<li>${link(`/viewforum.php?f=${31 + i}`, name)} 113 topics, last post ${day(i)}</li>`).join('');
  assert.deepEqual(urls(`<title>Demos</title><ul>${boards}</ul>`, '/viewforum.php?f=30'), []);
  for (const [what, cell] of [['a cup', (i: number) => link(`/demos.php?event=${12 + i}`, `Cup #${i + 3}`)], ['a team', (i: number) => link(`/demos.php?team=${50 + i}`, TEAMS[i])], ['the number of its demos', (i: number) => link(`/event/${12 + i}/demos`, `${20 + i} demos`)], ['how many a player has', (i: number) => link(`/player/${12 + i}/demos`, String(20 + i))]] as [string, (i: number) => string][])
    assert.deepEqual(urls(`<title>Demos</title>${table((i) => [day(i), cell(i)])}`), [], what);
  // but a match can be called "Rapid vs Nexus demos", and every row can have the same "Demos"
  assert.equal(page(`<title>Demos</title>${table((i) => [day(i), link(`/view.php?id=${90 - i}`, `Rapid vs ${TEAMS[i]} demos`)])}`).length, 6);
  assert.equal(page(`<title>Matches</title>${table((i) => [...match(i), link(`/match/${90 - i}/demos`, 'Demos')])}`, '/matches.php').length, 6);
});

test('two links to one demo are one: the title of a box and the "Download" below it, a list for phones and one for all others', () => {
  const one = (html: string, n = 6) => { const found = page(`<title>Demos</title>${html}`); assert.deepEqual([found.length, found.filter((d) => d.map && d.date).length, found.every((d, i) => d.map === MAPS[i] && d.name.includes(TEAMS[i]))], [n, n, true], html.slice(0, 160)); return found; };
  const title = (i: number) => link(`/demos/${90 - i}`, `Rapid vs ${TEAMS[i]} (${MAPS[i]})`), get = (i: number) => link(`/demos/${90 - i}/download`, 'Download');
  assert.equal(one(ALL.map((i) => `<h3>${title(i)}</h3><p>${day(i)}, 43 MB ${get(i)}</p>`).join(''))[0].url, '/demos/90/download');
  one(`<dl>${ALL.map((i) => `<dt>${title(i)}</dt><dd>${day(i)} ${get(i)}</dd>`).join('')}</dl>`);
  one(`<table>${ALL.map((i) => `<tr><td>${link(`/downloads.php?cat=3&download_id=${90 - i}`, `Rapid vs ${TEAMS[i]} ${MAPS[i]}`)}</td></tr><tr><td>...</td></tr><tr><td>Date added: ${day(i)} ${link(`/downloads.php?cat=3&file_id=${90 - i}`, 'Download')}</td></tr>`).join('')}</table>`);
  one(`<div class="phones">${ALL.map((i) => `<a href="/demos/${90 - i}"><h5>Rapid vs ${TEAMS[i]}</h5><p>${MAPS[i]} ${day(i)}</p></a>`).join('')}</div>${table((i) => [...match(i), get(i)])}`);
  // the year in every address is no number of a demo, and "HLTV" and "POV" of a match are two
  assert.equal(page(`<title>Demos</title>${ALL.map((i) => `<p>${i % 2 ? day(i) : MAPS[i]} Rapid vs ${TEAMS[i]} ${link(`/2026/${slug(i)}/`, 'Download')}</p>`).join('')}`).length, 6);
  assert.equal(page(`<title>Matches</title><h2>HLTV</h2>${table((i) => [...match(i), link(`/hltv/${90 - i}`, 'HLTV')])}<h2>POV</h2>${table((i) => [...match(i), link(`/pov/${90 - i}`, 'POV')])}`, '/matches.php').length, 12);
});

test('boxes beside each other in one row of a table: each has its own map and day', () => {
  const boxes = (box: (i: number) => string) => `<title>Demos</title><table>${[0, 3].map((from) => `<tr>${[0, 1, 2].map((k) => `<td>${box(from + k)}</td>`).join('')}</tr>`).join('')}</table>`;
  const get = (i: number) => link(`/demos/${90 - i}/download`, 'Download');
  for (const box of [(i: number) => `<img src="m.jpg" alt="${MAPS[i]}"><br><b>Rapid vs ${TEAMS[i]}</b><br>${day(i)}<br>${get(i)}`, (i: number) => `${day(i)}<br>Rapid vs ${TEAMS[i]}<br>${MAPS[i]}<br>${get(i)}`, (i: number) => `<div>${get(i)}</div><div>${MAPS[i]}</div><div>${day(i)}</div>`])
    assert.deepEqual(page(boxes(box)).map((d) => [d.map, d.date]), ALL.map((i) => [MAPS[i], `2026-12-${27 - i}`]), box(0));
});

test('several maps of one match are several demos, also where nobody writes the "de_"', () => {
  const maps = ['Inferno', 'Nuke', 'Train'], rows = (cells: (match: number, map: string) => string[]) => `<table>${[0, 1, 2].flatMap((i) => maps.map((m) => `<tr>${[day(i), `Rapid vs ${TEAMS[i]}`, m, '16:5', ...cells(411 - i, m.toLowerCase())].map((c) => `<td>${c}</td>`).join('')}</tr>`)).join('')}</table>`;
  assert.equal(page(`<title>Demos</title>${rows((n, m) => [link(`/demos/${n}/${m}`, 'Download')])}`).length, 9);
  // the file of one map is not there: its row does not get the file of the next one
  for (const get of [(n: number, m: string) => `/demos/${n}/${m}/download`, (n: number, m: string) => `/get.php?match=${n}&map=${m}`]) {
    const found = page(`<title>Demos</title>${rows((n, m) => [link(`/demos/${n}/${m}`, m), n === 411 && m === 'inferno' ? '-' : link(get(n, m), 'Download')])}`);
    assert.deepEqual([found.length, found[0].url, found[1].url], [9, '/demos/411/inferno', get(411, 'nuke')]);
  }
  // both maps in one archive: a row for each of them, or a line for the match and one for its file
  const zip = (i: number) => link(`/files/${411 - i}.zip`, 'Download'), want = ALL.map((i) => `/files/${411 - i}.zip`);
  assert.deepEqual(urls(`<title>Matches</title><table>${ALL.flatMap((i) => [0, 1].map((k) => `<tr><td>${day(i)}</td><td>Rapid vs ${TEAMS[i]}</td><td>${MAPS[(i + k) % 6]}</td><td>${zip(i)}</td></tr>`)).join('')}</table>`, '/matches.php'), want);
  assert.deepEqual(urls(`<title>Matches</title>${ALL.map((i) => `<h4>${link(`/files/${411 - i}.zip`, `Rapid vs ${TEAMS[i]}`)}</h4><p>${day(i)}, ${MAPS[i]}, 16:${i} ${zip(i)}</p>`).join('')}`, '/matches.php'), want);
});

test('"Download" with more words on its button, in a page of matches and where the match is a link as well', () => {
  const texts = ['Download (Google Drive)', 'Download via Mega', 'Download (Mirror)', 'Zum Download', 'Aufnahme herunterladen', 'Pobierz nagranie', 'Buradan indir', 'Descarc\u0103 aici', '\u0421\u043a\u0430\u0447\u0430\u0442\u044c \u0437\u0430\u043f\u0438\u0441\u044c', 'Map 1'];
  for (const text of texts) {
    const get = (i: number) => link(`/download.php?id=${90 - i}`, text), want = ALL.map((i) => `/download.php?id=${90 - i}`);
    assert.deepEqual(urls(`<title>Matches</title>${table((i) => [...match(i), `16:${i}`, get(i)])}`, '/matches.php'), want, text);
    if (text !== 'Map 1') for (const head of [[], ['Date', 'Match', 'Map', 'Demo']]) assert.deepEqual(urls(`<title>Demos</title>${table((i) => [day(i), link(`/match.php?id=${900 - i}`, `Rapid vs ${TEAMS[i]}`), MAPS[i], get(i)], head)}`), want, `${text}, the match is a link`);
  }
  // a file host asks for what it likes
  const drive = (i: number) => `https://drive.test/file/d/1x7kq${i}Wm/view?usp=share_link`;
  assert.deepEqual(urls(`<title>Matches</title>${table((i) => [...match(i), link(drive(i), 'Download')])}`, '/matches.php'), ALL.map(drive));
});

test('below "Demo" or "HLTV" a download is a demo, also when its address says which map or which server', () => {
  for (const make of [(i: number) => `/download.php?match=${90 - i}&map=1`, (i: number) => `/match/${90 - i}/map/1/download`, (i: number) => `/download.php?server=2&id=${90 - i}`, (i: number) => `/download.php?player=7&id=${90 - i}`])
    for (const [head, text] of [['Demo', 'Download'], ['HLTV', '45 MB']]) assert.deepEqual(urls(`<title>Results</title>${table((i) => [...match(i), link(make(i), text)], ['Date', 'Match', 'Map', head])}`, '/results.php'), ALL.map(make), `${make(0)} ${head}`);
});

test('a title that has more words than "Clanwars": the rows have to say themselves that they are matches', () => {
  const rows = table((i) => [day(i), TEAMS[i], MAPS[i], `16:${i}`, link(`/download.php?id=${90 - i}`, 'Download')]);
  for (const [title, at] of [['Rapid Gaming Clanwars', '/index.php?page=wars'], ['Clanwars von Rapid Gaming', '/wars.php'], ['Matches (Rapid Gaming)', '/games.php'], ['Rapid PUG', '/']]) assert.equal(page(`<title>${title}</title>${rows}`, at).length, 6, title);
  // files on a site that is called so are none
  const files = table((i) => [day(i), ['kix config', 'aim_training', 'HUD', 'Radar', 'Sounds', 'Crosshair'][i], '2 MB', link(`/download.php?id=${90 - i}`, 'Download')]);
  for (const title of ['Rapid PUG', 'Files of Rapid PUG', 'Rapid PUG downloads']) assert.deepEqual(urls(`<title>${title}</title>${files}`, '/files.php'), [], title);
});

test('years, servers, seasons and pages of a list are no demos, and neither are tools beside them', () => {
  for (const [what, some] of [['years', ['HLTV 2026', 'HLTV 2025', 'HLTV 2024']], ['servers', ['HLTV #1', 'HLTV #2', 'HLTV #3', 'HLTV #4']], ['seasons', ['HLTV Season 9', 'HLTV Season 8', 'HLTV Season 7']]] as [string, string[]][]) {
    const lists = `<ul>${some.map((name, i) => `<li>${link(`/demos/hltv/${2026 - i}/`, name)} (${120 - i})</li>`).join('')}</ul>`, p = readDemoPage(`<title>Demos</title>${lists}`, `${SITE}/demos/`);
    assert.deepEqual([p.demos.length, p.pages.slice(0, some.length).map((x) => x.name)], [0, some], what);
    assert.equal(page(`<title>Demos</title>${lists}${table((i) => [...match(i), link(`/get.php?id=${90 - i}`, 'Download')])}`, '/demos/').length, 6, `${what} above a list`);
  }
  const tools = `<h3>Tools</h3><p>WinRAR ${link('/get.php?id=5', 'Download')}</p><p>HLTV proxy ${link('/get.php?id=6', 'Download')}</p><p>Demo player ${link('/get.php?id=7', 'Download')}</p>`;
  assert.equal(page(`<title>Demos</title>${table((i) => [...match(i), link(`/get.php?id=${90 - i}`, 'Download')])}${tools}`).length, 6);
  // the numbers below a list, called by any address: they are its pages, and the list goes on
  for (const [at, second] of [['/demos', '/demos/page/2'], ['/demos', '/demos/2'], ['/demos.html', '/demos-2.html'], ['/category/demos/', '/category/demos/page/2/']]) for (const word of ['', 'Page ']) {
    const p = readDemoPage(`<title>HLTV demos</title>${table((i) => [...match(i), link(`/get.php?id=${90 - i}`, 'Download')])}<p>1 ${[2, 3, 4, 5].map((n) => link(second.replace('2', String(n)), word + n)).join(' ')}</p>`, SITE + at);
    assert.deepEqual([p.demos.length, p.next], [6, SITE + second], `${second} "${word}2"`);
  }
  // but "HLTV" beside a match is its demo
  assert.equal(page(`<title>Demos</title>${table((i) => [`Rapid vs ${TEAMS[i]}`, link(`/x/${90 - i}`, 'HLTV')])}`).length, 6);
});

test('a link for sharing beside each demo is no second demo', () => {
  const rows = (text: string) => table((i) => { const file = `/download.php?file=HLTV-26122${7 - i}2110-${MAPS[i]}.dem.zip`; return [`HLTV-26122${7 - i}2110-${MAPS[i]}.dem`, link(file, 'Download'), link(`https://share.test/sharer.php?u=${encodeURIComponent(SITE + file)}`, text)]; });
  for (const text of ['Share', 'Teilen', 'Payla\u015f', '\u041f\u043e\u0434\u0435\u043b\u0438\u0442\u044c\u0441\u044f', 'QR', '<img src="s.png" alt="Share">']) assert.equal(page(`<title>Demos</title>${rows(text)}`).length, 6, text);
});

test('rows that name no "de_" map and no day: the title of the match, "View", "Details" or a picture leads to the demo', () => {
  const bare = (i: number) => [`Rapid vs ${TEAMS[i]}`, ['Inferno', 'Dust2', 'Nuke', 'Train', 'Cbble', 'Tuscan'][i], `16:${i}`, i < 3 ? `${i + 2} hours ago` : `${27 - i} Dec`];
  for (const [text, make] of [['', (i: number) => `/demos/${90 - i}-${slug(i)}`], ['View', (i: number) => `/demo.php?id=${90 - i}`], ['Details', (i: number) => `/demo/${90 - i}`], ['<img src="d.png">', (i: number) => `/demo/${90 - i}`], ['Download (Mega)', (i: number) => `/demo/${90 - i}`]] as [string, (i: number) => string][])
    for (const at of ['/demos', '/demos.php', '/index.php?page=demos']) assert.deepEqual(urls(`<title>Demos</title>${table((i) => (text ? [...bare(i), link(make(i), text)] : [link(make(i), bare(i)[0]), ...bare(i).slice(1)]))}`, at), ALL.map(make), `"${text}" ${at}`);
  // the title and a button with a word that nobody knows: one demo for each row
  assert.equal(page(`<title>Demos</title>${table((i) => [link(`/match.php?id=${900 - i}`, bare(i)[0]), ...bare(i).slice(1), link(`/demo.php?id=${90 - i}`, 'Download (Mega)')])}`).length, 6);
});

test('a side column before the list: its last heading says nothing about the rows', () => {
  const rows = table((i) => [`Rapid vs ${TEAMS[i]}`, 'Inferno', `${27 - i} Dec`, link(`/demos/download/${90 - i}`, 'Download')]);
  for (const last of ['Statistics', 'Gallery', 'Latest Comments', 'Videos', 'Maps', 'Tools', "Who's Online"]) assert.equal(page(`<title>Demos</title><table><tr><td><h3>Main Menu</h3><p>${link('/', 'Home')}</p><h3>${last}</h3><p>...</p></td><td><div class="componentheading">Demos</div>${rows}</td></tr></table>`).length, 6, last);
});

test('a thread of a forum: the demos of its posts, also with spaces in their names and a picture beside them', () => {
  const names = ['kalle ace de_train.dem', 'final rapid nexus de_dust2.dem', 'clutch olle de_mirage.dem', 'my best round de_nuke.dem'], posts = (of: (id: number, name: string) => string) => `<title>HLTV demos</title><h1>HLTV demos</h1>${names.map((name, i) => `<div class="post"><p>Rapid clan member, ${day(i)}</p><p>Have a look.</p><div class="attachments">${of(40 + 2 * i, name)}<br>${of(41 + 2 * i, ['scoreboard.jpg', 'score.png', 'readme.txt', 'aim.cfg'][i])}</div></div>`).join('')}`;
  const smf = (id: number, name: string) => `<a href="/index.php?action=dlattach;topic=9.0;attach=${id}"><img src="clip.gif" alt="*"> ${name}</a> (45 MB - downloaded 12 times.)`, mybb = (id: number, name: string) => `${link(`/attachment.php?aid=${id}`, name)} (Size: 45 MB / Downloads: 12)`;
  for (const [of, at] of [[smf, '/index.php?topic=9.0'], [mybb, '/showthread.php?tid=9']] as [typeof smf, string][]) assert.deepEqual(page(posts(of), at).map((d) => [d.name, d.file, d.map]), names.map((n) => [n.replace('.dem', ''), true, /de_\w+/.exec(n)![0]]), at);
});

test('a short list of pugs without names of teams: the map of each one is not its demo, and a time is no score', () => {
  const maps = ['de_dust2', 'de_dust2', 'de_nuke', 'de_train', 'de_train', 'de_inferno'], at = (i: number) => [`#${170 - i}`, `27.12.2026 2${i % 4}:10`];
  assert.deepEqual(urls(`<title>Pugs</title>${table((i) => [...at(i), `${maps[i]} ${link(`/download.php?id=${4 + maps.indexOf(maps[i])}`, 'Download')}`, link(`/demo.php?id=${90 - i}`, 'Demo')])}`, '/pugs.php'), ALL.map((i) => `/demo.php?id=${90 - i}`));
  assert.deepEqual(urls(`<title>Downloads - Rapid PUG</title>${table((i) => [['aim_ak_colt', 'awp_city', 'fy_snow2', 'de_forge', 'cs_deagle5', 'de_kabul'][i], `27.12.2026 2${i % 4}:10`, link(`/download.php?id=${40 + i}`, 'Download')])}`, '/downloads'), []);
});

test('the pager of a list is no row of it: arrows, "Page 3 of 7" and "Last"', () => {
  const rows = table((i) => [...match(i), link(`/download/${900 - i}/`, 'Download')]), at = (n: number) => (n > 1 ? `/demos/page/${n}/` : '/demos/'), short = (n: number) => (n > 1 ? `/demos/${n}/` : '/demos/'), html = (n: number) => (n > 1 ? `/demos-${n}.html` : '/demos.html');
  const navi = (to: (n: number) => string) => `<div class="wp-pagenavi"><span class="pages">Page 3 of 7</span>${link(to(2), '&laquo;')}${[1, 2].map((n) => `<a class="page smaller" title="Page ${n}" href="${to(n)}">${n}</a>`).join('')}<span class="current">3</span>${[4, 5].map((n) => `<a class="page larger" title="Page ${n}" href="${to(n)}">${n}</a>`).join('')}<span>...</span><a class="nextpostslink" rel="next" href="${to(4)}">&raquo;</a>${link(to(7), 'Last &raquo;')}</div>`;
  const igniter = (to: (n: number) => string) => `<p>&nbsp;${link(to(2), '&lt;')}&nbsp;&nbsp;${link(to(1), '1')}&nbsp;${link(to(2), '2')}&nbsp;<strong>3</strong>&nbsp;${link(to(4), '4')}&nbsp;${link(to(5), '5')}&nbsp;${link(to(4), '&gt;')}&nbsp;&nbsp;${link(to(7), 'Last &rsaquo;')}</p>`;
  const icons = (to: (n: number) => string) => `<p>Page 3 of 7 ${link(to(2), '<img src="prev.gif">')} ${link(to(4), '<img src="next.gif">')}</p>`;
  for (const nav of [navi, igniter, icons]) for (const to of [at, short, html]) {
    const r = readDemoPage(`<title>Demos</title><h1>Demos</h1>${rows}${nav(to)}`, SITE + to(3), { number: 3 });
    assert.deepEqual(r.demos.map((d) => d.url.replace(SITE, '')), ALL.map((i) => `/download/${900 - i}/`), nav(to));
    if (nav === navi) assert.equal(r.next, SITE + to(4), to(4));
  }
});

test('a page that leads to lists, by the names of servers, leagues or parts, has no demos, and such links beside a list are none', () => {
  const servers = ['Rapid Gaming - Public', 'Rapid Gaming - Dust2 only', 'Rapid Gaming - CSDM', 'Rapid Gaming - Mix'], leagues = ['ESL - EPS', 'ESL - Amateur Series', 'NGL - One', 'CPL - Winter'];
  const index = [servers.map((n, i) => `<tr><td>${link(`/hltv/${i + 1}`, n)}</td><td>192.0.2.7:270${15 + i}</td><td>${120 - i * 7}</td></tr>`), ['LAN', 'Clanwars', 'Fun', 'Public'].map((n, i) => `<tr><td>${n}</td><td>${39 - i}</td><td>${link(`/demos/category/${i + 1}`, 'View')}</td></tr>`)];
  for (const rows of index) assert.deepEqual(urls(`<title>HLTV demos</title><h1>HLTV demos</h1><table>${rows.join('')}</table>`, '/hltv'), [], rows[0]);
  const list = table((i) => [...match(i), link(`/get.php?id=${900 - i}`, 'Download')]), side = (body: string) => `<div><h3>Categories</h3><ul>${body}</ul></div>`;
  for (const box of [side(leagues.map((n, i) => `<li>${link(`/demos/category/${i + 1}`, n)} (${40 - i})</li>`).join('')), side(['Clanwars', 'LAN', 'Public', 'Fun'].map((n, i) => `<li>${link(`/demos/category/${i + 1}`, '<img src="folder.gif">')} ${link(`/demos/category/${i + 1}`, n)}</li>`).join(''))])
    for (const body of [list + box, box + list]) assert.deepEqual(urls(`<title>Demos</title><h1>Demos</h1>${body}`, '/demos'), ALL.map((i) => `/get.php?id=${900 - i}`), box);
});

test('the title of a box in a bar of its own counts for the whole box: "Configs" are no demos', () => {
  const demos = table((i) => [...match(i), link(`/download.php?id=${411 - i}`, 'Download')]), configs = table((i) => [['olle', 'kalle', 'nisse', 'pelle'][i], 'crosshair, rates', link(`/download.php?id=${31 + i}`, 'Download')], [], [0, 1, 2, 3]);
  for (const box of [(h: string, body: string) => `<div class="panel"><div class="panel-heading"><h3 class="panel-title">${h}</h3></div>${body}</div>`, (h: string, body: string) => `<div class="card"><div class="card-header"><h2>${h}</h2></div><div class="card-body">${body}</div></div>`])
    for (const other of ['Configs', 'Tools', 'Movies', 'Maps']) for (const body of [box('HLTV demos', demos) + box(other, configs), box(other, configs) + box('HLTV demos', demos)]) assert.equal(page(`<title>Demos</title><h1>Demos</h1>${body}`, '/demos').length, 6, other);
  assert.deepEqual(urls(`<title>Configs - CS Demos</title><article><header><h1>Configs</h1></header><div>${configs}</div></article>`, '/configs/'), []);
});

test('the list of all files of a clan: a match with a size is a demo, whatever the page calls itself', () => {
  const games = [0, 1, 2, 3], rows = (to: (i: number) => string, more = '') => `<table><tr><td>Name</td><td>Date</td><td>Size</td></tr>${games.map((i) => `<tr><td>${link(to(i), `Rapid vs ${TEAMS[i]} (${MAPS[i]})`)}</td><td>${day(i)}</td><td>45.23 MB</td></tr>`).join('')}${more}</table>`;
  for (const to of [(i: number) => `/index.php?site=files&file=${815 - i}`, (i: number) => `/index.php?mod=files&action=view&where=${815 - i}`]) {
    const other = `<tr><td>${link(to(9), 'Rapid config pack')}</td><td>${day(4)}</td><td>1.2 MB</td></tr><tr><td>${link(to(8), 'cs16_client')}</td><td>${day(4)}</td><td>240 MB</td></tr>`;
    assert.deepEqual(urls(`<title>Clan Rapid - Files</title>${rows(to, other)}`, '/index.php?site=files&cat=3'), games.map(to), to(0));
    // matches without a size are matches, and movies are no demos
    assert.deepEqual(urls(`<title>Clan Rapid - Files</title>${rows(to).replaceAll('45.23 MB', '16:12')}`, '/index.php?site=files&cat=3'), []);
    assert.deepEqual(urls(`<title>Clan Rapid - Movies</title><h1>Movies</h1>${rows(to)}`, '/index.php?site=movies'), []);
  }
  // a better link of the row stays the one
  assert.deepEqual(urls(`<title>Matches</title>${table((i) => [day(i), link(`/match/${170 - i}`, `Rapid vs ${TEAMS[i]}`), MAPS[i], '45 MB', link(`/match/${170 - i}/download`, 'Download')])}`, '/matches'), ALL.map((i) => `/match/${170 - i}/download`));
});

test('rows with a size, a day of two digits or a number as link, and without a map, a "vs" or a score', () => {
  const at = (i: number) => `/demo.php?id=${815 - i}`, who = ['Nexus', 'Kings', 'Orbit', '4Fun', 'Titans', 'Eagles'];
  const lists: ((i: number) => string[])[] = [(i) => [`${27 - i}.12.26`, link(at(i), `Rapid - ${who[i]}`), 'ESL EPS', '41.2 MB', link(at(i), 'Download')], (i) => [`${27 - i}.12.26`, link(at(i), `Rapid - ${who[i]}`)], (i) => [['kix', 'raz0r', 'olle', 'kalle', 'nisse', 'pelle'][i], 'ESL EPS', '41.2 MB', link(at(i), '<img src="disk.gif">')], (i) => [link(at(i), String(815 - i)), 'Dust2', '16:0', `${i + 2} hours ago`], (i) => [link(at(i), `#${815 - i}`), 'Dust2', `${i + 2} hours ago`]];
  for (const cells of lists) assert.deepEqual(urls(`<title>Rapid Gaming - Demos</title><h1>Demos</h1>${table(cells)}`, '/demos.php'), ALL.map(at), cells(0).join(' | '));
});
