// Finds the demos on a page of any web site: the links to demo files, each with what the page says about
// it, and the link to the next page of the list. It knows no site by name. It goes by the names of files,
// by the words of a link, and by what stands around it.
// What a link does is in links.ts, and the file on the page about one demo is found in onedemo.ts.
import { MAP_WORDS, beginsLikeMap, dateInName, datesInText, dayIsFirst, isMap, isMonth, mapInHltvName, mapInName, mapsInText, oneMap, sizeInText, withoutMaps } from './facts.ts';
import { decodeEntities, type Doc, type El, type Heading, type Link, plain, queryEncoder, readDoc } from './html.ts';
import { asked, asksOf, asksToDo, doesSomething, endOf, folderOf, formOf, isAlone, isMatch, isNamed, isOffset, isTrusted, judge, type Judged, kindOf, mayCount, namesOn, type Names, numberOf, pageFolder, PAGE_BEHIND, PAGE_LINK, type PageLink, type Paging, pagingOf, pathOf, rowForm, saysOf, SORTS, textOf, unescapeUrl, within } from './links.ts';
import { fileOf, type One, type OneFile } from './onedemo.ts';
import { BELOW_DEMOS, cardOf, CELLS, DEMO_ENDING, DEMO_FILE, ENDS_LIKE_FILE, groupOf, groupText, headingAt, isApart, lastPart, lineStart, MAX_CARD, MAX_ROW, OTHER_FILE, ownName, PACKED_FILE, pairsIn, partOf, rowOf, TABLE, tells, timesIn, upTo, WIDE, withoutEnding } from './parts.ts';
import { about, ACTS, APART, DEMO, DOES, GET, LISTS, LOADS, MATCH, NUMBER, OTHER, SEVERAL, SHOWS, speaks, UNKNOWN, wordsOf } from './words.ts';

export interface PageDemo {
  url: string;
  /** The name of the file without its ending, or what its row says when nothing names the file. */
  name: string;
  /** The name is the one of the file. */
  file: boolean;
  map: string;
  date: string;
  size: number;
  /** Its link says clearly that it hands out the demo, and nothing else (links.ts). */
  clear: boolean;
}

export interface OtherPage {
  /** What the link says. */
  name: string;
  url: string;
  /** How likely it has the demos: 4 or 3 its name or its address speaks of them, 2 it is a page of matches, results or files, less
   *  for anything else. (Half a point less than its like for a page of another site.) */
  mark: number;
}

/** A link that may lead to the next page of the list. */
export interface MaybeNext {
  /** What it says: "2". */
  name: string;
  url: string;
  /** The question that would be the one for the page: "nr". "/": the number stands behind the address, "/demos/2". */
  key: string;
}

export interface DemoPage {
  demos: PageDemo[];
  /** The links lead to files. False: they may lead to something about them, such as a match page. */
  files: boolean;
  /** The next page of the list, and which one this is. */
  next: string | null;
  number: number;
  maybe: MaybeNext | null;
  /** The other pages of the site that it links to, the likeliest to have the demos first. */
  pages: OtherPage[];
  /** What a web browser shows inside it, or goes on to from it. */
  inside: string[];
  /** It calls itself a page of demos. */
  about: boolean;
  /** For the page about one demo (ReadOptions.one): the link to its file, null when that is not certain. */
  file: OneFile | null;
  /** Then these are the downloads of the page, the likeliest first. `likely`: something speaks for the first one. */
  choices: Pick<PageDemo, 'url' | 'name' | 'map' | 'date' | 'size'>[];
  likely: boolean;
}

const MAX_DEMOS = 20_000;
const MAX_ADDRESS = 2_000;
/** Nobody makes links that ask for more things than this, nor a page with so many letters in the addresses of its links. */
const MAX_QUESTIONS = 40;
const MAX_LETTERS = 16 * 1024 * 1024;

// ------------------------------------------------------------------ words and names

/** A topic of a forum: one about demos is no demo, unless it names a map. */
const TOPIC = /(?:^|[/?&=_-])(?:view|show)?(?:topics?|threads?|posts?)(?=[/.?&=_-]|$)|find(?:comment|post)/i;
/** Somebody's page: who played, or who wrote about it. */
const PERSON = /(?:^|[/?&=])(?:profiles?|profil\p{L}{0,2}|members?|users?|players?|gracz|spieler|jugador|jogador)(?=[/.=?&-]|$)/iu;
/** ("/player/3/demo/90", "/demo.php?id=90&player=3" and "/demo.php?player=3&id=90" are demos. "/demos/player/3" are those of a player.) */
function ofPerson(path: string): boolean {
  const m = PERSON.exec(path), before = path.slice(0, m?.index), after = path.slice((m?.index ?? 0) + (m?.[0].length ?? 0));
  return !!m && !(about(after) & DEMO) && !(about(before) & DEMO && (/\d/.test(before) || /^=[^&]*&.*=\d/.test(after)));
}
/** Questions that only choose which demos are shown. */
const FILTER = /^(?:maps?|servers?|srv|cat(?:egory)?|season|year|month|day|date|page|lang|q|search|filter|league|cup|events?|tournaments?|teams?|clans?|players?|type|mode)$/i;
/** Another version of a page, as wikis have them. */
const OTHER_VERSION = /[?&;](?:oldid|diff|printable)=|action=history|(?:^|[^a-z])(?:permalink|permanent link)(?:[^a-z]|$)/i;

const NOT_IN_NAMES = new Set('\\/:*?"<>|\t\n');
/** The name of a demo file in a text. `whole`: the text is not more than that, so the name may have spaces;
 *  the same goes for one that has a table cell for itself. */
function fileInText(text: string, whole: boolean): string {
  const end = DEMO_ENDING.exec(text);
  if (!end) return '';
  let from = end.index, word = -1;
  while (from > 0 && end.index - from < 200 && !NOT_IN_NAMES.has(text[from - 1])) { from--; if (word < 0 && text[from] === ' ') word = from + 1; }
  const all = text.slice(from, end.index + end[0].length).replace(/^\s*(?:(?:download|get|demo|file)\s+)*/i, '');
  return whole || text[from - 1] === '\t' || word < 0 ? all : text.slice(word, end.index + end[0].length);
}

type By = 'attribute' | 'path' | 'inside the path' | 'query' | 'an address in the query' | 'text';
/** The names of files that a link gives. */
function filesOf(url: URL, link: { download: string; title: string }, text: string): { file: string; by: By }[] {
  const out: { file: string; by: By }[] = [{ file: lastPart(link.download), by: 'attribute' }];
  const path = endOf(url.pathname).split('/').slice(-4).reverse();
  out.push(...path.map((p, i) => ({ file: lastPart(p), by: i ? 'inside the path' as const : 'path' as const })));
  for (const v of url.searchParams.values()) out.push({ file: lastPart(v), by: v.includes('://') ? 'an address in the query' : 'query' });
  for (const t of [text, link.title]) if (t.includes('.')) out.push({ file: fileInText(t, true), by: 'text' });
  return out.filter((n) => n.file.length <= 255 && /\.\w{2,4}$/.test(n.file));
}

/** What the address of a demo says about it by itself. */
export function demoAt(url: URL): PageDemo {
  const files = filesOf(url, { download: '', title: '' }, ''), hit = files.find((f) => DEMO_FILE.test(f.file)) ?? files.find((f) => PACKED_FILE.test(f.file));
  const name = hit ? withoutEnding(hit.file) : '';
  return { url: url.href, name, file: !!hit, map: mapInName(name), date: dateInName(name), size: 0, clear: true };
}

// ------------------------------------------------------------------ what stands around a link

interface Near {
  from: number;
  to: number;
  text: string;
  /** No other demo stands in it. */
  own: boolean;
  /** It is the line of the link, and the one of a folder listing. */
  line: boolean;
  listing: boolean;
}

/** The line, the card and the row that a link stands in, the smallest first. `count` and `links`: how many demos and how many
 *  links are in a part of the text. */
function around(doc: Doc, el: El, count: (from: number, to: number) => number, links: (from: number, to: number) => number): Near[] {
  const after = doc.text.slice(el.to, el.to + MAX_ROW), end = after.indexOf('\n');
  let listing = false, card = el;
  for (let e: El | null = el; e; e = e.up) if (e.tag === 'pre') listing = true;
  while (card.up && !WIDE.has(card.up.tag) && card.up.to - card.up.from <= MAX_CARD && count(card.up.from, card.up.to) <= 1) card = card.up;
  // a small table for this demo alone: "Description: HLTV demo [Download]", and its name and size in the rows below
  const box = upTo(el, TABLE), alone = box && box.to - box.from <= MAX_ROW && links(box.from, box.to) === 1 ? box : null;
  // (boxes beside each other: what stands behind the last line of one is the first line of the next)
  const cell = upTo(el, CELLS), several = cell && doc.text.slice(Math.max(cell.from, el.from - MAX_ROW), Math.min(cell.to, el.to + MAX_ROW)).trim().includes('\n') ? cell : null;
  const row = rowOf(el), spans = [
    { from: Math.max(several?.from ?? 0, lineStart(doc, el)), to: Math.min(several?.to ?? Infinity, el.to + (end < 0 ? after.length : end)), line: true, listing },
    { from: card.from, to: card.to, line: false, listing: false },
    ...(alone ? [{ from: alone.from, to: alone.to, line: false, listing: false }] : []),
    // (a row with more demos is a list of its own, as in old pages that are one big table)
    ...(row && count(row.from, row.to) <= 4 ? [{ from: Math.max(row.from, el.from - MAX_ROW), to: Math.min(row.to, el.to + MAX_ROW), line: false, listing: false }] : []),
  ];
  return spans.sort((a, b) => (a.to - a.from) - (b.to - b.from)).map((s) => ({ ...s, text: doc.text.slice(s.from, s.to), own: count(s.from, s.to) <= 1 }));
}

/** Map, date and size of a demo. What it says itself counts first, then what stands closest to it. What a
 *  row says about several demos counts only when it is one and the same for all. */
function factsOf(doc: Doc, el: El, name: string, file: boolean, near: Near[], dayFirst: () => boolean | null): { map: string; date: string; size: number } {
  const maps = near.map((n) => mapsInText(n.text)), lower = name.toLowerCase();
  const isIn = (m: string): boolean => { const i = lower.indexOf(m); return i >= 0 && !/[a-z0-9]/.test(lower[i - 1] ?? '') && !/[a-z0-9]/.test(lower[i + m.length] ?? ''); };
  const both = file ? maps.flat().filter(isIn).sort((a, b) => b.length - a.length)[0] : undefined;
  const closest = maps.find((m) => m.length);
  const named = file ? mapInName(name) : '';
  const map = (file && mapInHltvName(name)) || both || (isMap(named) ? named : '') || oneMap(closest ?? []) || named;

  let date = file ? dateInName(name, dayFirst) : '';
  for (const own of [true, false]) for (const n of near) {
    if (date || n.own !== own) continue;
    // (the border between two cells stays: "27.12.2026 | 16:12" is a day and a score)
    const times = timesIn(doc, n.from, n.to), said = times.length ? times : datesInText(plain(n.text.replace(/\t/g, ' | ')), dayFirst);
    // the first day in the line of a link is its own; a card or a row with several days says nothing, unless they are the
    // begin and the end of a match: "Dec 27 2026 11:51PM - Dec 28 2026 12:31AM"
    const [a, b] = said.map((d) => Date.parse(`${d.replace(' ', 'T')}Z`)), match = said.length === 2 && said.every((d) => d.length > 10) && b >= a && b - a < 12 * 3_600_000;
    if ((own && n.line) || match || new Set(said.map((d) => d.slice(0, 10))).size === 1) date = said[0] ?? '';
  }

  // "Map 1 (45 MB), Map 2 (38 MB)": what follows a link in brackets is about that link
  const behind = /^\s*\(([^()\n]{1,60})\)/.exec(doc.text.slice(el.to, el.to + 70))?.[1];
  let size = behind ? sizeInText(behind, false) : 0;
  for (const n of near) if (!size && n.own) size = sizeInText(n.text, n.listing);
  return { map, date, size };
}

// ------------------------------------------------------------------ the demos

interface Found {
  el: El;
  url: URL;
  file: string;
  /** How surely it leads to the file itself: 3 the page says so, 2 it is the path, 1 it is likely, 0 it may be
   *  one for sharing or looking at it. */
  rank: number;
  /** The address without the query, and what the query asks. */
  path: string;
  asks: string;
  /** How good it is by what it says (gradeOf). */
  grade: number;
  /** Whatever stands beside it, it is the one to follow: the file itself, or a link that says "Download", "Demo" or the name of
   *  the file. */
  sure: boolean;
}

/** 0: it may do something else, or nobody knows. 1: it says nothing at all. 2: nothing speaks against it. 3: it says clearly that
 *  it hands out a demo (links.ts). */
const gradeOf = (j: Judged): number => (j.verdict !== 'fine' ? 0 : j.vague ? 1 : j.clear ? 3 : 2);

/** Two links with the same file name lead to two demos when they are files in two folders, or when they ask for two
 *  different things in the same way ("server=public", "server=mix"). Else the second one is just another link to the
 *  same demo ("a=get", "a=view"). */
function sameDemo(a: Found, b: Found): boolean {
  if (!a.rank || !b.rank) return true;
  if (a.path === b.path) return a.asks !== b.asks;
  // (file hosts have letters at random in the address: "/file/x7kq2/de_dust2.dem.zip/file")
  const form = (f: Found): string => f.path.split('/').map((p) => (/\d/.test(p) ? '#' : p)).join('/');
  return (a.rank < 2 || b.rank < 2) && (a.rank !== b.rank || form(a) !== form(b));
}

/** Links that name a demo file, each demo once. `judged`: takes the address of every link that names one. */
function namedDemos(doc: Doc, links: PageLink[], here: URL, names: Names, judged: Set<string>): Found[] {
  const all: Found[] = [], byName = new Map<string, { demos: Found[]; byHref: Map<string, Found> }>();
  for (const l of links) {
    const { link, url, text } = l;
    if (all.length >= MAX_DEMOS) break;
    const files = filesOf(url, link, text), path = endOf(url.pathname);
    const demo = files.find((f) => DEMO_FILE.test(f.file));
    // A zip counts when something says that it holds a demo: its folder, a link that only says "Download demo", or a
    // name like "cup-de_nuke.zip". ("de_westwood.zip" is a map, "hltv-autorecord.zip" and "Demo player" are tools.)
    const folder = folderOf(path), says = `${text} ${link.title}`;
    const hit = demo ?? files.find((f) => f.by !== 'an address in the query' && PACKED_FILE.test(f.file) && (speaks(folder) || ((about(says) & DEMO) && !tells(says))
      || (mapInName(withoutEnding(f.file)) !== '' && !beginsLikeMap(f.file) && !(about(folder) & (APART | OTHER)))));
    if (!hit) continue;
    judged.add(url.href);
    const own = ownName(hit.file), judgement = judge(l, here, names, own, hit.by === 'attribute' || hit.by === 'path');
    if (judgement.verdict === 'command') continue;
    // (where the file is only asked for, nothing may speak of a demo: "?xyz=a.dem" that is called "Xyz", and links for sharing)
    const other = (s: string): string => s.split(hit.file).join(' ').split(withoutEnding(hit.file)).join(' '), gets = about(other(`${path} ${url.search ? [...url.searchParams].flat().join(' ') : ''} ${says}`)) & (DEMO | GET);
    const silent = hit.by !== 'attribute' && hit.by !== 'path' && !gets && !!(about(other(says)) & (UNKNOWN | OTHER)) && !names.text(l);
    if (silent && hit.by === 'an address in the query') continue;
    const grade = silent ? 0 : gradeOf(judgement), rank = !grade ? 0 : hit.by === 'attribute' ? 3 : hit.by === 'path' ? 2 : hit.by === 'an address in the query' ? 0 : hit.by !== 'query' || gets ? 1 : 0;
    // (a word that nobody knows beside the name of the file may say what is done with it)
    const beyond = about(says.split(own).join(' ')), sure = grade > 1 && (rank > 1 || (text.includes(hit.file) && (grade > 2 || !(beyond & UNKNOWN))) || !!(beyond & (LOADS | DEMO)));
    const it: Found = { el: link.el, url, file: hit.file, rank, path: url.origin + url.pathname, asks: asksOf(url), grade, sure };
    const key = hit.file.toLowerCase(), others = byName.get(key) ?? { demos: [], byHref: new Map<string, Found>() };
    byName.set(key, others);
    // ("Get" and "Hide" for one file, "/get/a.dem" and "/hide/a.dem", in one row)
    const beside = (o: Found): boolean => !o.grade !== !it.grade && groupOf(doc, o.el) === groupOf(doc, it.el);
    // (hundreds of files with one name: they are compared by their address alone)
    const same = others.byHref.get(url.href) ?? (others.demos.length < 200 ? others.demos.find((o) => sameDemo(o, it) || beside(o)) : undefined);
    others.byHref.set(url.href, same ?? it);
    if (same) { if (it.grade > same.grade || (it.grade === same.grade && it.rank > same.rank)) Object.assign(same, it); continue; }
    others.demos.push(it);
    all.push(it);
  }
  const doubts = all.filter((d) => !d.grade).length;
  return doubts <= 2 * (all.length - doubts) ? all.filter((d) => d.grade) : all;
}

/** The smallest table or box that holds its row and others. */
function listOf(el: El, count: (from: number, to: number) => number): El | null {
  let list = (rowOf(el) ?? cardOf(el)).up;
  while (list?.up && count(list.from, list.to) <= 1) list = list.up;
  return list;
}

/** What stands over the column of a table that a link is in: "Demo", "HLTV". */
function headingsOf(doc: Doc): (el: El) => string {
  // Each cell with its row and its column, and the first row of each table. A cell can go over several columns and rows: `above` says
  // for each column of a table for how many rows more it is taken by one from above.
  const places = new Map<El, { row: El[]; at: number }>(), rows = new Map<El, { table: El; row: El[] }>(), tops = new Map<El, El[]>(), above = new Map<El, number[]>();
  for (const { el, wide, high } of doc.cells) {
    const tr = el.up, table = tr?.tag === 'tr' ? upTo(tr, TABLE) : null;
    if (!tr || !table) continue;
    const taken = above.get(table) ?? [], known = rows.get(tr), row = known?.row ?? [];
    if (!known) { above.set(table, taken); rows.set(tr, { table, row }); for (let i = 0; i < taken.length; i++) if (taken[i] > 0) taken[i]--; }
    let at = 0;
    while (at < MAX_COLUMNS && (row[at] || taken[at] > 0)) at++;
    places.set(el, { row, at });
    for (let i = at; i < at + wide && i < MAX_COLUMNS; i++) { row[i] = el; if (high > 1) taken[i] = high; }
  }
  for (const { table, row } of rows.values()) if (!tops.has(table) && new Set(row).size > 1) tops.set(table, row);
  return (el) => {
    const cell = upTo(el, CELLS), place = cell ? places.get(cell) : undefined, table = upTo(cell, TABLE), top = table ? tops.get(table) : undefined;
    const head = place && place.row !== top ? top?.[place.at] : undefined;
    return head && head.to - head.from <= 40 ? plain(doc.text.slice(head.from, head.to)) : '';
  };
}
const MAX_COLUMNS = 100;

/** The parts of a page below a heading that speaks of demos: from "HLTV demos" up to "Maps". `links`: how many links stand in a part
 *  of the text. */
function demoParts(heads: readonly Heading[], links: (from: number, to: number) => number): (at: number) => boolean {
  const parts: { from: number; to: number; size: number; whole: boolean }[] = [];
  let open: (typeof parts)[number] | null = null;
  for (const h of heads) {
    if (about(h.text) & DEMO) { if (open) open.size = Math.min(open.size, h.size); else parts.push(open = { from: h.at, to: Infinity, size: h.size, whole: false }); continue; }
    if (!open || h.size > open.size) continue;
    // ("Demos", right below it "December 2026" in the same size, and later "November 2026": all of them are about demos)
    open.whole ||= h.size === open.size && !links(open.from, h.at);
    if (open.whole && h.size === open.size && !isApart(h.text)) continue;
    open.to = h.at;
    open = null;
  }
  return (at) => parts.some((p) => at >= p.from && at < p.to);
}

interface Likely {
  el: El;
  url: URL;
  mark: number;
  /** Its row must name a map: a date alone is no sign, because news and topics have one too. Or it must have a date, because the
   *  link is only called after a map, and such a link often chooses which demos are shown. */
  needsMap: boolean;
  needsDate: boolean;
  grade: number;
  /** It says "Download", or its address speaks of demos and it is called after the teams. */
  plain: boolean;
  /** Nothing but the page says that it can be a demo: "Download" on a page of matches. */
  only: boolean;
  /** Its text says "Demo" or "Download". */
  says: boolean;
  /** 1: it says "Download" and something that nobody knows: "Download AC files", "Download (Mega)". 2: its address is about something else, too. */
  odd: number;
}

const LISTS_OF = new Set(['table', 'ul', 'ol', 'dl']);
/** Which links lead to the same place from several rows of one list: "/download.php?id=40" is the map of three matches. The others
 *  of their form are maps as well, unless the rows have two such links: a map and a demo. */
function sharedLinks(links: PageLink[], rowOf: (el: El) => unknown, textOf: (el: El) => string): (el: El, url: URL) => boolean {
  interface Form { rows: Set<unknown>; uses: number; urls: Map<string, Set<unknown>>; before: PageLink | null }
  const lists = new Map<El | null, Map<string, Form>>(), listOf = (el: El): El | null => upTo(el, LISTS_OF) ?? cardOf(el).up;
  // (rows of pugs without names: with the same map it is the file of that map)
  const namesIn = (s: string): string[] => wordsOf(withoutMaps(s)).filter((w) => about(w) & UNKNOWN), oneMatch = (a: El, b: El): boolean => {
    const [s, t] = [textOf(a), textOf(b)], [x, y] = [namesIn(s), namesIn(t)], map = mapsInText(s).join();
    return x.length + y.length > 0 ? x.every((n) => y.includes(n)) || y.every((n) => x.includes(n)) : !map || map !== mapsInText(t).join();
  };
  for (const l of links) {
    const { link, url } = l, list = listOf(link.el), forms = lists.get(list) ?? new Map<string, Form>(), f = formOf(url), form = forms.get(f) ?? { rows: new Set(), uses: 0, urls: new Map(), before: null }, row = rowOf(link.el), rows = form.urls.get(url.href) ?? new Set();
    lists.set(list, forms);
    forms.set(f, form);
    form.urls.set(url.href, rows);
    // (the title and the "Download" of one demo, or a row for each map of a match)
    if (!rows.has(row) && !(form.before?.url.href === url.href && oneMatch(form.before.link.el, link.el))) { rows.add(row); form.rows.add(row); form.uses++; }
    form.before = l;
  }
  return (el, url) => {
    const form = lists.get(listOf(el))?.get(formOf(url)), mine = form?.urls.get(url.href)?.size ?? 0;
    return !!form && form.uses >= 1.25 * form.urls.size && (mine > 1 || form.uses < 1.5 * form.rows.size);
  };
}

/** Whether the row of a link says more than the link: "Rapid vs Nexus" beside "HLTV", but not the "(120)" behind "HLTV 2026", nor
 *  "HLTV #2" beside "HLTV #1". Without a row it is the first box that has more than the link. */
function saysMore(doc: Doc, el: El): boolean {
  const row = rowOf(el), long = el.to - el.from;
  for (let box = el.up, n = 0; box && !WIDE.has(box.tag) && n < 20; box = box.up, n++) {
    if (box.to - box.from <= long + 3) continue;
    const rest = plain(`${doc.text.slice(Math.max(box.from, el.from - MAX_ROW), el.from)} ${doc.text.slice(el.to, Math.min(box.to, el.to + MAX_ROW))}`);
    if (tells(rest) || /(?<![\d.:])\d{1,2}\s?[-:]\s?\d{1,2}(?![\d.:-])/.test(rest)) return true;
    // (a larger box shows no more)
    if (!row || box === row || (box.from <= el.from - MAX_ROW && box.to >= el.to + MAX_ROW)) return false;
  }
  return false;
}

/** "192.0.2.7:27020". */
const SERVER = /^(?:\d{1,3}(?:\.\d{1,3}){3}(?::\d{2,5})?|[\w.-]+\.[a-z]{2,}:\d{4,5})$/i;
/** Servers, maps, cups and days to choose from: "/server/3", "/demos/map/5", "?page=server&id=3", and "/demos/2026-12-27" that is
 *  called "27.12.2026" or "December". */
const CHOICE = /(?:^|[/?&=_-])(?:servers?|maps?)(?=[/.=?&_-]|$)/i, ONE_CHOICE = /\/(?:servers?|srv|maps?|events?|cups?|leagues?|seasons?|tournaments?|teams?|clans?|day|date|month|year)\/[^/?]+\/?$/i, DAY = /[/=]\d{4}-\d{1,2}(?:-\d{1,2})?\/?$/;
const isDay = (path: string, text: string): boolean => DAY.test(path) && wordsOf(text).every(isMonth);
/** What has a number at its beginning or its end, as site programs make addresses: "/69", "/match/69-rapid", "/90-week-1.html",
 *  "/week-1.90/", "/thread-69.html", and in the place of a question "?69-Rapid", "?/topic/69-rapid/". */
const NUMBERED = /^\/(?:[\w-]+\/){0,2}(?:\d+(?:[/-][\w-]*)?(?:\.html?)?|[\w-]+[-.,]\d+(?:\.\d+)?(?:\.html?)?)\/?$/;

/** Links that do not name a file, but seem to lead to a demo: "/match/69/demo/1", "download.php?id=5" on a page
 *  about demos. One for each row, unless it has several of the same kind. */
function likelyDemos(doc: Doc, links: PageLink[], here: URL, named: Found[], names: Names, judged: ReadonlySet<string>, linksIn: (from: number, to: number) => number): Likely[] {
  const where = unescapeUrl(here.pathname + here.search), first = doc.heads.find((h) => h.size === 1)?.text ?? '';
  const surely = speaks(where) || !!((about(doc.title) | about(first)) & DEMO), isPart = demoParts(doc.heads, linksIn);
  const files = named.filter((n) => n.sure), taken = new Set(files.map((n) => groupOf(doc, n.el))), some = named.some((n) => n.grade > 1);
  // A link that is called "Demos" is a page with them, like a forum of that name, unless every row has one. "HLTV demos", "Demos
  // 2026" and "24 demos" are such pages in every row, "Rapid vs Nexus demos" is a match.
  const lists = new Map<string, string>(), labels = new Map<string, number>();
  for (const l of links) if (about(l.text) & SEVERAL && !isMatch(l.text) && !mapsInText(l.text).length) lists.set(l.url.href, l.text.toLowerCase());
  for (const s of lists.values()) labels.set(s, (labels.get(s) ?? 0) + 1);
  const isList = (l: PageLink): boolean => { const s = lists.get(l.url.href); return s !== undefined && (lists.size < 3 || labels.get(s)! * 2 < lists.size); };
  // One forum of many is called "Demos", and one post of a blog is about recording them: a link that is only called so
  // counts when most rows have one, not when as many others have the same kind of link with another name.
  const called = new Map<string, Set<El | number>>(), others = new Map<string, Set<El | number>>();
  if (!surely) {
    for (const { link, url, text } of links) {
      if (!/\p{L}{2}/u.test(text)) continue;
      const m = about(`${text} ${link.title}`) & DEMO ? called : others, f = formOf(url), rows = m.get(f);
      if (rows) rows.add(groupOf(doc, link.el)); else m.set(f, new Set([groupOf(doc, link.el)]));
    }
  }
  const many = new Map<string, boolean>(), oneOfMany = (f: string): boolean => {
    let it = many.get(f);
    if (it === undefined) { const mine = called.get(f), rest = [...others.get(f) ?? []].filter((r) => !mine?.has(r)).length; many.set(f, it = rest > 0 && rest >= (mine?.size ?? 0)); }
    return it;
  };
  const folder = pageFolder(here), demosHere = speaks(unescapeUrl(folder)), headingOf = headingsOf(doc);
  // A page of matches is called so. (Not by the name of the site, which stands in the title of every page: "Maps - Rapid PUGs". And
  // "/pugs/maps.php" is about maps.)
  const isMatches = (a: number): boolean => (a & (MATCH | APART | OTHER)) === MATCH, last = [...where.split(/[/?&;=]+/)].reverse().map(about).find((a) => a & (MATCH | APART | OTHER)) ?? 0;
  const matches = isMatches(last) || [first, ...doc.title.split(/[|\u00bb:]|\s[-\u2013\u2014\u00b7]\s/)].some((s) => isMatches(about(s)) && !(about(s) & UNKNOWN));
  // Or a part of it is, and the row names two teams, or gives a score. (On the page of a cup each round can have its map to
  // download.)
  const rounds = !matches && doc.heads.some((h) => about(h.text) & MATCH), loosely = !matches && !((last | about(first) | about(doc.title)) & (APART | OTHER)) && !!(about(doc.title) & MATCH), ofMatch = (row: El | number, el: El, plainly = false): boolean => {
    const text = groupText(doc, el, row), named = !!(about(withoutMaps(text)) & (UNKNOWN | MATCH)), score = /(?<![\d.:])\d{1,2}\s?[-:]\s?\d{1,2}(?![\d.:-])/.test(text.replace(/\d{4},?\s+(?:at\s+)?\d{1,2}:\d\d/g, ' '));
    return plainly ? isMatch(text) || (named && score) : named || score;
  };
  // Links that lead to the same place from several rows: the map of a match, or the server that it was played on.
  let shared: ((el: El, url: URL) => boolean) | undefined;
  const isShared = (x: { el: El; url: URL }): boolean => (shared ??= sharedLinks(links, (el) => groupOf(doc, el), (el) => groupText(doc, el)))(x.el, x.url);
  const numbersIn = (u: URL): string => (u.pathname + u.search).match(/\d+/g)?.join() ?? '';
  // How often the links of one form say the same: "HLTV" in every row is a label, "HLTV #1" and "HLTV 2026" are the names of lists.
  const sayingOf = (l: PageLink): string => `${formOf(l.url)} ${textOf(l).toLowerCase()}`, sayings = new Map<string, number>();
  for (const l of links) sayings.set(sayingOf(l), (sayings.get(sayingOf(l)) ?? 0) + 1);
  const best = new Map<El | number, Likely[]>(), byHref = new Set<string>(), spares: [El | number, Likely][] = [];
  for (const l of links) {
    const { link, url } = l, text = textOf(l), page = surely || isPart(link.el.from);
    const key = groupOf(doc, link.el);
    if (taken.has(key) || url.href === here.href || byHref.has(url.href) || judged.has(url.href) || isList(l) || isFolder(l) || OTHER_FILE.test(url.pathname) || OTHER_FILE.test(text) || SERVER.test(text)) continue;
    // (every link of a page in "/demos/" has that word)
    const path = within(url, here) + unescapeUrl(url.search), says = `${text} ${link.title}`;
    // (below "HLTV" there can also be the server, or who recorded it, and below "Demos" how many there are)
    const over = headingOf(link.el), column = !!(about(over) & DEMO) && (!!((about(path) | about(says)) & GET) || (!CHOICE.test(path) && !ofPerson(path))) && !(about(over) & SEVERAL && /^\d+$/.test(text));
    const words = column || !!(about(says) & DEMO), packed = PACKED_FILE.test(url.pathname) && (words || !/\/maps?\//i.test(path));
    // (an address can be made of a title, or of letters at random: "/match/rapid-vs-nexus", "/file/KMjSKgkM")
    const byName = (): boolean => pathOf(url).some((p, i) => !!(about(p) & UNKNOWN) && names.at(l, i));
    // ("?opponent=nexus&map=de_dust2", without any number)
    const isAskedByName = (): boolean => asked(url, here).some(([k, v]) => !!(about(v) & UNKNOWN) && !FILTER.test(k) && !SORTS.test(k) && names.at(l, `?${k}`));
    // What a site hands out for a match is its demo, also when nothing says so: "/pugs/99910/download". (Not its screenshots, nor
    // "Download map" or "Download AC files", nor the "Download" in the column of the map.)
    const own = about(saysOf(l)), named = isNamed(saysOf(l)) || names.text(l), other = !!(own & OTHER) || (own & (APART | NUMBER)) === APART;
    // ("/ac/91/download", but a file host may ask for what it likes: "?usp=sharing")
    const strange = url.host === here.host && !(about(path) & DEMO) && (pathOf(url).some((p, i) => !!(about(p) & UNKNOWN) && !names.at(l, i)) || asked(url, here).some(([k, v]) => !!(about(v) & UNKNOWN) && !names.at(l, `?${k}`)));
    const alone = named || !(other || own & UNKNOWN) || (!other && (!!(about(path) & MATCH) || !strange));
    const loads = !!((about(path) | about(says)) & LOADS) && !(about((url.host === here.host ? path : url.pathname).replace(PACKED_FILE, '')) & OTHER) && !CHOICE.test(path) && (/\d/.test(path) || byName() || isAskedByName());
    const match = loads && alone && !isApart(over) && (!!(about(path) & MATCH) || isMatch(text) || matches || (rounds && ofMatch(key, link.el)) || (loosely && ofMatch(key, link.el, true)));
    // (a page for each demo below this one: "/demos/rapid-vs-nexus/" on "/demos/". Their rows have the map.)
    const below = demosHere && !url.search && url.pathname.startsWith(folder) && /^[^/]+\/?$/.test(url.pathname.slice(folder.length)) && (isNamed(text) || !!(about(says) & (DEMO | GET)));
    const address = speaks(path) || match || below;
    const itself = !!(about(says) & DEMO), folders = about(within(url, here).split('/').slice(0, -1).filter((p) => !ENDS_LIKE_FILE.test(p)).join('/')), known = about(saysOf(l));
    // ("Download AC files" beside "Demo", or "Download" that leads to "/configs/17/download")
    const apartHere = !alone || !!(folders & (OTHER | APART) && !(folders & DEMO));
    const gets = about(says) & GET ? (itself || !apartHere ? 4 : 0.5) : packed || about(path) & GET ? 3 : 0;
    // on a page of matches, a link that is only a download: any other that speaks of a demo is better
    const only = !page && !words && !below && !speaks(path) && !(about(path) & MATCH) && !isMatch(text);
    // (on a page about demos a match counts, too: "/match/69", "view.php?id=69" that is called "View" or by who played)
    // ("Winter Cup final (de_train)" is a title, "de_train" alone only chooses a map)
    const title = isNamed(withoutMaps(text)) || (isNamed(text) && /\p{L}{2}/u.test(withoutMaps(text))), onlyMap = !title && isNamed(text);
    const shows = (/[?&;][\w-]+=\d+(?:\.\d+)?(?:[&;]|$)/.test(url.search) || NUMBERED.test(url.search.replace(/^\?\/?/, '/'))) && (title || onlyMap || (about(text) & (SHOWS | UNKNOWN)) === SHOWS);
    // (in the list of all files of a clan: "Rapid vs Nexus (de_nuke)", 45 MB. It counts when its row has no better link.)
    const ofMatchFile = (): boolean => isMatch(text) && !isApart(over) && !((last | about(first) | about(doc.title)) & (APART | OTHER)) && !(about(groupText(doc, link.el, key)) & (APART | OTHER)) && sizeInText(groupText(doc, link.el, key), false) >= 1024 * 1024;
    const said = gets && (page || address || words || DEMO_ENDING.test(doc.text.slice(Math.max(0, link.el.from - MAX_ROW), link.el.to + MAX_ROW))) ? gets
      : address ? 2 : words ? 1 : page && !some && (shows || NUMBERED.test(path) || (title && byName())) && !CHOICE.test(path) ? 0 : -1;
    const isSpare = said < 0 && ofMatchFile(), mark = isSpare ? 2 : said;
    // ("/player/50/demos" and "/cup/3/demos" are lists, "/match/91/demos" is one match)
    const [, whose = '', demosOf = ''] = /^(.*)\/([^/]+)\/?$/.exec(url.search ? '' : path) ?? [];
    if (about(demosOf) & SEVERAL && (ofPerson(whose) || ONE_CHOICE.test(whose))) continue;
    // (a map or a server alone chooses which demos are shown, and is no demo)
    if (mark < 0 || (url.pathname === here.pathname && asked(url, here).every(([k]) => FILTER.test(k) || SORTS.test(k))) || (!gets && !words && ((ONE_CHOICE.test(path) && !isMatch(path)) || isDay(path, text))) || !(packed || below || /\d/.test(withoutMaps(path)) || BELOW_DEMOS.test(path) || speaks(folderOf(unescapeUrl(url.pathname))) || isAskedByName() || byName())) continue;
    if (OTHER_VERSION.test(`${path} ${text.slice(0, 40)}`) || (words && !column && !address && !page && oneOfMany(formOf(url))) || (packed && !surely && beginsLikeMap(lastPart(path)))) continue;
    const judgement = judge(l, here, names);
    // (somebody's page is no demo, but "/hltv/player/90" may be one)
    const person = !gets && !words && ofPerson(path);
    // ("Screenshots" is something else, but "Nexus logo Rapid vs Nexus" is a match with pictures in its link)
    if (judgement.verdict === 'command' || (person && !address) || (only && isShared({ el: link.el, url }))) continue;
    // ("Download map", "Screenshots", "Comments", and a star that leads to "/demo/17/favourite")
    const apart = (about(says) & (OTHER | DEMO)) === OTHER || (known & (APART | DEMO | NUMBER)) === APART || (!(known & (DEMO | GET)) && (about(pathOf(url).at(-1) ?? '') & (OTHER | UNKNOWN)) === OTHER);
    if (apart && !names.text(l)) continue;
    byHref.add(url.href);
    const grade = person ? 0 : gradeOf(judgement);
    // A row that names no map and no day hands out a demo when its link says so, or who played, or when "View" or a picture stands beside
    // something that tells of the demo. ("2" and "Page 2" are pages of the list, and "HLTV 2026" or "HLTV #1" alone is a list: such a link
    // says the same in every row, or stands beside something, too.)
    // (a row like that tells of a file or a match: "Rapid - Nexus", 27.12.26, 41 MB, but not "ESL - EPS", 40)
    const plays = (row: string): boolean => isMatch(row) || /(?<![\d.:])\d{1,2}\s?[-:]\s?\d{1,2}(?![\d.:-])/.test(row) || bareMaps(row).length > 0 || sizeInText(row, false) >= 1024 * 1024 || !!(about(row) & LOADS) || /(?<![\d.])\d{1,2}([./-])\d{1,2}\1\d\d(?![\d.])/.test(row);
    const speaking = !!(known & (DEMO | GET)), isNo = /^\W*(?:#\s?\d+|\d{3,})\W*$/.test(text), silent = !known || ((known & (SHOWS | NUMBER)) === SHOWS && !PAGE_LINK.test(url.pathname + url.search) && !HAS_PAGE.test(text)), plainly = grade > 2 ? (speaking || gets > 2 || ((isNamed(text) || silent || isNo) && plays(groupText(doc, link.el, key)))) && (isNo ? plays(groupText(doc, link.el, key)) : !/^\W*\d{1,4}\W*$/.test(text)) && (!itself || !!((about(says) | about(path)) & (GET | MATCH)) || isMatch(path) || sayings.get(sayingOf(l))! > 1 || saysMore(doc, link.el))
      // ("Download (Mega)" in every row of a page about demos)
      : grade > 1 && ((mark > 1 && isNamed(text)) || (page && !!(about(text) & LOADS) && sayings.get(sayingOf(l))! > 2));
    // a row can link the demo, its match and its players: the best one counts, or several of the same kind
    // (a post of a blog has a date and speaks of demos, too)
    const rest = best.get(key), it: Likely = { el: link.el, url, mark, needsMap: !mark || person || TOPIC.test(path) || !(surely || (speaks(path) || (words && (page || !tells(text)))) && !packed), needsDate: !mark && onlyMap, grade, plain: plainly, only, says: speaking, odd: gets === 0.5 ? 2 : !itself && !named && about(says) & GET && own & UNKNOWN ? 1 : 0 };
    if (isSpare) { spares.push([key, it]); continue; }
    // (a doubtful or silent one is worse than any other, and of two that are as likely the clear one is better)
    const gain = rest ? Math.min(grade, 2) - Math.min(rest[0].grade, 2) || better(it, rest[0]) : 1;
    // (the title of the match beside its "Download (Mega)" still tells that this is a row with a demo)
    if (rest) for (const r of [it, ...rest]) r.plain ||= it.plain || rest[0].plain;
    if (!rest || gain > 0) best.set(key, [it]);
    // ("HLTV" and "POV" are two demos of one match, whatever their addresses look like)
    else if (!grade === !rest[0].grade && mark === rest[0].mark && it.odd === rest[0].odd && isShared(it) === isShared(rest[0]) && (kindOf(it.url) === kindOf(rest[0].url) || ((about(says) & (DEMO | DOES)) === DEMO && !!(about(doc.text.slice(rest[0].el.from, rest[0].el.to)) & DEMO)))) rest.push(it);
  }
  // Doubtful links count when there is hardly any other: they can also choose a player or a cup, or do something.
  function better(a: Likely, b: Likely): number {
    if (a.odd !== b.odd && (Math.max(a.odd, b.odd) > 1 || (a.odd ? b : a).says)) return b.odd - a.odd;
    if (isShared(a) !== isShared(b)) return isShared(a) ? -1 : 1;
    // ("Demo" and the "Download" of something else. With the same number it is the file of that demo.)
    if (a.only !== b.only && numbersIn(a.url) !== numbersIn(b.url)) return a.only ? -1 : 1;
    return a.mark - b.mark || a.grade - b.grade || Number(a.says) - Number(b.says);
  }
  for (const [key, it] of spares) if (!best.has(key)) best.set(key, [it]);
  const rows = [...best.values()], doubts = rows.filter((r) => !r[0].grade).length;
  if (doubts <= 2 * (rows.length - doubts + files.length)) for (const [k, r] of best) if (!r[0].grade) best.delete(k);
  // A link that only looks like all the others counts when hardly one says more. (Topics are of one form, whether their titles
  // have the word "demo" or not.)
  const all = [...best.values()].flat(), sure = all.filter((s) => s.mark > 0), forms = new Set(sure.map((s) => rowForm(s.url)));
  return all.filter((s) => s.mark > 0 || 5 * sure.length < all.length || forms.has(rowForm(s.url))).sort((a, b) => a.el.from - b.el.from).slice(0, MAX_DEMOS);
}

/** A folder in the listing of a web server: it is called as its address is. */
function isFolder({ url, text }: PageLink): boolean {
  return url.pathname.endsWith('/') && !url.search && /[^/]/.test(url.pathname) && text.replace(/\/$/, '') === unescapeUrl(url.pathname).split('/').at(-2);
}

export interface ReadOptions {
  /** Which page of the list it is, when that is known. */
  number?: number;
  /** The question that the person has called the one for the page. */
  trusted?: string;
  /** How the page is encoded, when that is not UTF-8. */
  charset?: string;
  /** The demo that this page is about. */
  one?: One;
}

export function readDemoPage(html: string, address: string, o: ReadOptions = {}): DemoPage {
  // (every link would carry a page's endless address along)
  if (address.length > MAX_ADDRESS) return { demos: [], files: false, next: null, maybe: null, number: 1, pages: [], inside: [], about: false, file: null, choices: [], likely: false };
  const doc = readDoc(html, address), here = new URL(address), encode = queryEncoder(o.charset);
  here.hash = '';
  for (const { el } of doc.links) el.to = Math.min(el.to, el.from + MAX_ROW);
  const all: PageLink[] = [];
  let letters = 0;
  for (const link of doc.links) {
    let url: URL;
    try { url = new URL(encode(link.href), doc.base); } catch { continue; }
    url.hash = '';
    if ((letters += url.href.length) > MAX_LETTERS) break;
    if (url.search.split('&', MAX_QUESTIONS + 1).length > MAX_QUESTIONS) continue;
    if (url.protocol === 'http:' || url.protocol === 'https:') all.push({ link, url, text: plain(doc.text.slice(link.el.from, Math.min(link.el.to, link.el.from + MAX_ROW))) });
  }
  // (a link that the page itself calls disabled is none)
  const links = all.filter((l) => l.link.kind === 'link' && l.link.el.tag && !/(?:^|\s)disabled(?:\s|$)/i.test(l.link.cls));

  const names = namesOn(links, (l) => groupOf(doc, l.link.el)), judged = new Set<string>(), byName = namedDemos(doc, links, here, names, judged);
  /** Counts places in the text between two others. */
  const countIn = (places: number[]): ((from: number, to: number) => number) => {
    const spots = places.sort((a, b) => a - b), below = (at: number): number => { let a = 0, b = spots.length; while (a < b) { const m = (a + b) >> 1; if (spots[m] < at) a = m + 1; else b = m; } return a; };
    return (from, to) => below(to) - below(from);
  };
  const linksIn = countIn(doc.links.filter((l) => l.kind === 'link' && l.el.tag).map((l) => l.el.from));
  const likely = likelyDemos(doc, links, here, byName, names, judged, linksIn);
  // A link with a word that nobody knows and the name of the file ("?brisi=a.dem"), or a waste bin, loses against any better one of
  // its row, and one that does not say that it hands out the file against one that does.
  const best = new Map<El | number, Likely>();
  for (const l of likely) if (l.grade > 1) best.set(groupOf(doc, l.el), l);
  const named = byName.filter((n) => { const other = n.sure ? undefined : best.get(groupOf(doc, n.el)); return !other || (n.grade > 1 && (n.grade > 2 || (other.grade < 3 && other.mark < 3))); });
  let dayFirst: boolean | null | undefined;
  const dayOrder = () => (dayFirst === undefined ? dayFirst = dayIsFirst(doc.text) : dayFirst);

  /** What the page says about the demo of a link. `count`: how many such links are in a part of the text. */
  const told = (el: El, url: URL, file: string | undefined, count: (from: number, to: number) => number): Omit<PageDemo, 'url' | 'clear'> => {
    const near = around(doc, el, count, linksIn), own = near.filter((n) => n.own), inRow = file ? '' : own.map((n) => fileInText(n.text, false)).find(Boolean) ?? '', name = withoutEnding(file || inRow);
    return { name: name || rowName(doc, el, url, near), file: !!name, ...factsOf(doc, el, name, !!name, near, dayOrder) };
  };
  /** The demos of these links with all that is known about them. */
  const read = (some: { el: El; url: URL; file?: string; mark?: number; needsMap?: boolean; needsDate?: boolean; grade: number; plain?: boolean }[]): PageDemo[] => {
    const count = countIn(some.map((s) => s.el.from));
    // A row without a map and a date stays when most links of one form in one list have them: they cannot be read here, "Today" and
    // "dust2". It also stays when three such rows or more plainly hand out a demo.
    const out: Row[] = [], lists = new Map<El | null, Map<string, Rows>>(), first = new Map<string, number>(), last = new Map<string, number>();
    for (const { el, url, file, mark = 0, needsMap, needsDate, grade, plain: says } of some) {
      const demo = { url: url.href, ...told(el, url, file, count), clear: grade > 2 }, lacks = !demo.file && !demo.map && (needsMap || !demo.date);
      // (in a forum a topic can be anything: it has to name two teams)
      if ((lacks && TOPIC.test(url.pathname + url.search) && !isMatch(plain(doc.text.slice(el.from, el.to)))) || (needsDate && !demo.date)) continue;
      const list = listOf(el, count), form = rowForm(url), forms = lists.get(list) ?? new Map<string, Rows>(), those = forms.get(form) ?? { rich: 0, plain: 0 };
      lists.set(list, forms);
      forms.set(form, those);
      those.rich += lacks ? -1 : 1;
      if (says && !needsMap) those.plain++;
      if (!lacks) { if (!first.has(form)) first.set(form, el.from); last.set(form, el.from); }
      out.push({ demo, mark, at: el.from, form, poor: lacks ? { plain: !!says && !needsMap, those } : null });
    }
    // (it is also in the list when it stands between two of them: old pages have a table for each demo, one inside the other. And three
    // "Download" below "Tools" are none.)
    const apartAt = (at: number): boolean => { const h = doc.heads[headingAt(doc, at)]; return !!h && partOf(doc, h).to > at && isApart(h.text); };
    return joined(out.filter(({ at, form, poor: p }) => !p || p.those.rich > 0 || (p.plain && p.those.plain > 2 && !apartAt(at)) || (at > (first.get(form) ?? Infinity) && at < (last.get(form) ?? 0))));
  };

  let demos = read(named), files = named.some((n) => n.rank > 0);
  // Where files are named, the others only count when they are most of the page, or when they say "Download" on a page about demos.
  const most = likely.length > 2 * named.length, guessed = read(most ? likely : likely.filter((l) => l.mark > 2 && !l.needsMap && l.grade > 1));
  if (guessed.length > 2 * demos.length) files = false;
  if (!most || guessed.length > 2 * demos.length) demos = [...demos, ...guessed];
  if (!demos.length || (demos.length === named.length && named.every((n) => !n.grade))) {
    const said = inScripts(html, address, new Set(all.map((l) => l.url.href)));
    if (said.length) { demos = said; files = true; }
  }

  const known = new Set(demos.map((d) => d.url)), number = o.number ?? numberOf(here), others = all.filter(({ url }) => url.href !== here.href);
  // A link with a number or a question that stands beside a demo in its row is about that demo, and it can be the one
  // that deletes it.
  const rows = new Set([...named, ...likely].filter((n) => known.has(n.url.href)).map((n) => groupOf(doc, n.el)));
  const besideDemo = ({ link, url }: PageLink): boolean => (!!url.search || /\d/.test(url.pathname)) && rows.has(groupOf(doc, link.el));
  const inside = [...new Set(others.filter((l) => l.link.kind !== 'link' && sameSite(l.url, here)).map((l) => l.url.href))].slice(0, MAX_INSIDE);
  const pages = otherPages(others.filter((l) => !known.has(l.url.href) && (!besideDemo(l) || about(l.text) & SEVERAL)), here, doc.title);
  const { file, choices, likely: isLikely } = o.one ? fileOf(o.one, { doc, links, here, names, demos, dayOrder }) : { file: null, choices: [], likely: false }, countChoices = countIn(choices.map((c) => c.el.from));
  return { demos, files, file, choices: choices.map((c) => { const { map, date, size } = told(c.el, new URL(c.url), c.file || undefined, countChoices); return { url: c.url, name: c.name, map, date, size }; }), likely: isLikely, number, ...nextPage(all.filter((l) => !known.has(l.url.href)), here, number, demos.length, besideDemo, o.trusted ?? ''), pages, inside, about: speaks(endOf(here.pathname + here.search)) || !!((about(doc.title) | doc.heads.reduce((all, h) => all | about(h.text), 0)) & DEMO) };
}

/** The rows of one form in one list: how many more have a map or a date than have not, and how many plainly hand out a demo. */
interface Rows { rich: number; plain: number }
interface Row { demo: PageDemo; mark: number; at: number; form: string; poor: { plain: boolean; those: Rows } | null; joined?: boolean }

/** The names of maps as they stand without the "de_". (Not "season" or "day", which stand in rows for other reasons.) */
const BARE_MAPS = new Set(MAP_WORDS.split(/\s+/).filter((w) => w.length > 3 && !/^(?:season|pool|snow|mill|fire|strike|lite|storm|office|headshot|lego|india|clan)$/.test(w)));
const bareMaps = (s: string): string[] => wordsOf(s).filter((w) => BARE_MAPS.has(w));

/** One demo can have two links: the title of a box leads to the page about it, and "Download" stands two rows below. Or there is a
 *  list for phones and one for all others. They have the same numbers in their addresses, and nothing that they say differs. (The
 *  rows of one list have addresses of one form: "/2026/rapid-vs-nexus" and "/2026/rapid-vs-orbit" are two demos.) */
function joined(rows: Row[]): PageDemo[] {
  const pathOnly = (u: string): string => u.replace(/^\w+:\/\/[^/]*/, ''), wordsIn = (u: string): string[] => wordsOf(unescapeUrl(pathOnly(u)));
  const out: Row[] = [], byNumbers = new Map<string, Row[]>(), numbersOf = (d: PageDemo): string => (d.file ? '' : pathOnly(d.url).match(/\d+/g)?.join(' ') ?? '');
  // (a number that many rows have is not the one of a demo: the year, the category)
  for (const row of rows) { const n = numbersOf(row.demo), all = byNumbers.get(n) ?? []; if (n && all.length <= MAX_LINKS_OF_ONE) byNumbers.set(n, [...all, row]); }
  for (const row of rows) {
    const d = row.demo, all = byNumbers.get(numbersOf(d)) ?? [], last = out.at(-1);
    const other = all.length > MAX_LINKS_OF_ONE ? undefined : all.slice(0, Math.max(0, all.indexOf(row))).find((o) => {
      const e = o.demo, agree = (a: string | number, b: string | number): boolean => !a || !b || a === b;
      if (o.form === row.form || o.joined || !agree(e.map, d.map) || !agree(e.date.slice(0, 10), d.date.slice(0, 10)) || !agree(e.size, d.size)) return false;
      // ("Inferno" and "Nuke")
      const [m, n] = [bareMaps(e.name), bareMaps(d.name)];
      if (m.some((w) => !n.includes(w)) && n.some((w) => !m.includes(w))) return false;
      if (!agree(pairsIn(e.name)[0]?.sides.join(' ') ?? '', pairsIn(d.name)[0]?.sides.join(' ') ?? '')) return false;
      // ("inferno" and "nuke", "hltv" and "pov": two demos of one match, but "demos" and "demo.php?id" are one)
      const [v, w] = [wordsIn(e.url), wordsIn(d.url)], names = (some: string[], not: string[]): boolean => some.some((s) => !not.includes(s) && (BARE_MAPS.has(s) || !!(about(s) & (UNKNOWN | DEMO))) && !/^demos?$/.test(s));
      if (names(v, w) && names(w, v)) return false;
      // each has only what the other one lacks
      if (o === last && !(e.map && d.map) && !(e.date && d.date) && !(e.size && d.size)) return true;
      // "/demos/91" and "/demos/91/download", but not "/hltv/91" and "/pov/91"
      const [a, b] = [wordsIn(e.url), wordsIn(d.url)], [x, y] = [a.filter((w) => !b.includes(w)), b.filter((w) => !a.includes(w))].map((s) => about(s.join(' ')));
      return !((x | y) & (UNKNOWN | ACTS | DOES | OTHER)) && !(x & y & DEMO) && (o === last || (!!d.map && !!d.date && e.map === d.map));
    });
    if (!other) { out.push(row); continue; }
    const e = other.demo, [best, rest] = row.mark > other.mark || (row.mark === other.mark && d.clear && !e.clear) ? [d, e] : [e, d], says = [e, d].find((x) => isMatch(x.name)) ?? [e, d].find((x) => x.map) ?? e;
    other.demo = { ...best, name: says.name, map: best.map || rest.map, date: best.date.length >= rest.date.length ? best.date : rest.date, size: best.size || rest.size };
    other.mark = Math.max(row.mark, other.mark);
    row.joined = true;
  }
  return out.map((r) => r.demo);
}
const MAX_LINKS_OF_ONE = 4;

/** What to call a demo when nothing names its file: what its row says, without the "Download" of the link. */
function rowName(doc: Doc, el: El, url: URL, near: Near[]): string {
  const more = near.filter((n) => n.to - n.from > el.to - el.from + 3), row = more.filter((n) => n.own && n.to - n.from <= 200).at(-1) ?? more[0], text = plain(doc.text.slice(el.from, el.to));
  const [before, after] = row ? [doc.text.slice(row.from, Math.max(row.from, el.from)), doc.text.slice(Math.min(row.to, el.to), row.to)] : ['', ''];
  const all = plain(`${before} ${tells(text) ? text : ''} ${after}`);
  return ((tells(all) ? all : text) || unescapeUrl(url.pathname).split('/').filter(Boolean).pop() || url.hostname).slice(0, 120);
}

const NO_NAMES: Names = { text: () => false, at: () => false };
const NO_LINK: Link = { el: { tag: '', up: null, depth: 0, from: 0, to: 0 }, href: '', title: '', rel: '', cls: '', download: '', kind: 'link' };
/** Pages that are drawn by a script often carry their data along: whole addresses of demos in it. `links`: the addresses of the
 *  links of the page, which were judged already. */
function inScripts(html: string, address: string, links: ReadonlySet<string>): PageDemo[] {
  const demos = new Map<string, PageDemo>(), here = new URL(address), ending = new RegExp(`^${DEMO_ENDING.source}`, 'i'), around = new Set(' \t\r\n"\'<>()');
  for (let at = html.indexOf('.dem'), n = 0; at >= 0 && n < MAX_DEMOS; at = html.indexOf('.dem', at + 4), n++) {
    const end = ending.exec(html.slice(at, at + 14));
    if (!end || html[at + end[0].length] === '/') continue;
    let from = at;
    while (from > 0 && at - from < 500 && !around.has(html[from - 1])) from--;
    const said = html.slice(from, at) + end[0];
    if (!/^(?:https?:|\\?\/)/i.test(said)) continue;
    let url: URL;
    try { url = new URL(decodeEntities(said).replace(/\\u002f/gi, '/').replace(/\\\//g, '/'), address); } catch { continue; }
    const file = lastPart(unescapeUrl(url.pathname)), name = withoutEnding(file);
    url.hash = '';
    if (!/^https?:$/.test(url.protocol) || !DEMO_FILE.test(file) || links.has(url.href) || judge({ link: NO_LINK, url, text: '' }, here, NO_NAMES, file, true).verdict === 'command') continue;
    // (a script can also call "/api/finish/a.dem")
    const clear = !(about(folderOf(unescapeUrl(url.pathname))) & (UNKNOWN | ACTS | DOES | OTHER));
    if (!demos.has(url.href)) demos.set(url.href, { url: url.href, name, file: true, map: mapInName(name), date: dateInName(name), size: 0, clear });
  }
  return [...demos.values()];
}

// ------------------------------------------------------------------ other pages

const PAGE_WORD = '(?:page|p[áa]gina|pagina|seite|strona|str[áa]nk[ay]|страница|sayfa|sida|oldal)', HAS_PAGE = new RegExp(PAGE_WORD, 'i');
const NEXT = new RegExp(`^(?:${PAGE_WORD} )?(?:${[
  'next(?: (?:page|\\d+|demos?|matches|entries|results|posts))*', '(?:older|earlier|previous) (?:demos|posts|entries|matches|recordings)', 'older', 'weiter', 'n[äa]chste',
  '[äa]ltere(?: beitr[äa]ge| eintr[äa]ge| demos)?', 'suivante?s?', '(?:articles )?plus anciens', 'siguientes?', '(?:entradas )?(?:m[áa]s )?antiguas', 'pr[óo]xim[ao]s?', 'posts (?:mais )?antigos',
  'nast[ęe]pn[aey]', 'starsze(?: wpisy)?', '[dď]al[šs][íi](?:e|a)?', 'star[šs][íi](?: p[řr][íi]sp[ěe]vky)?', 'далее', 'впер[её]д', 'след(?:ующ(?:ая|ие)|ваща)?', '(?:предыдущие|старые) записи',
  'sonraki', 'volgende', 'nästa', 'urm[ăa]to(?:area|rul|are)', 'successiv[oa]', 'seuraava', 'n[æe]ste', 'k[öo]vetkez[őo]', 'naprej', 'nasledn?ja', 'sljede[ćc]a', 'järgmine', 'tiếp', '下一页',
].join('|')})(?: ${PAGE_WORD})?$`, 'i');
/** "More" is the next page only when it leads to this page again. */
const MORE = /^(?:(?:load|show|view|see) )?more(?: (?:demos|matches|results))?$|^mehr(?: laden| anzeigen)?$|^показать ещ[её]$|^cargar m[áa]s$|^voir plus$/i;
/** "« Older posts", "[2]" without what is drawn around it. */
const bare = (s: string): string => s.replace(/^[\s[\](){}«»‹›←→<>|·.-]+|[\s[\](){}«»‹›←→<>|·.-]+$/g, '');

const sameSite = (a: URL, b: URL): boolean => {
  const [x, y] = [a, b].map((u) => u.hostname.replace(/^www\./, ''));
  return x === y || x.endsWith(`.${y}`) || y.endsWith(`.${x}`);
};

/** The next page of the list: it is opened without a click, so only when its address leaves no doubt. `maybe`: a link that may
 *  be it, only that the program cannot tell. `beside`: whether a link stands beside a demo, `count`: how many demos this page
 *  has, `trusted`: the question that the person has called the one for the page. */
function nextPage(all: PageLink[], here: URL, number: number, count: number, beside: (l: PageLink) => boolean, trusted: string): { next: string | null; maybe: MaybeNext | null } {
  // ("next topic" is another list)
  const mine = all.filter(({ link, url }) => link.kind === 'link' && url.href !== here.href && sameSite(url, here) && !/prev_next=/.test(url.search));
  const base = here.pathname.replace(/(?:\.\w{2,5}|\/)$/, ''), stem = (u: URL): string => u.pathname.replace(/[-_.,:]?\d+/g, '');
  // this page with another number in its path, or a number behind it: "/demos/2", "/demos-2.html"
  const byPath = (url: URL): boolean => (url.pathname.startsWith(base) && PAGE_BEHIND.test(url.pathname.slice(base.length))) || (/\d/.test(url.pathname) && url.pathname !== here.pathname && stem(url) === stem(here));
  const known = new Map<PageLink, Paging>(), how = (l: PageLink): Paging => { let p = known.get(l); if (!p) known.set(l, p = pagingOf(l, here, number, trusted)); return p; };
  // "?page=1&xyz=30" that is called "2" is about xyz, unless another link with that xyz leads to another page. ("?pageNum=1&totalRows=80"
  // is the second page where they are counted from 0.)
  const pages = new Map<string, Set<number>>(), rest = (l: PageLink): string => `${l.url.pathname} ${how(l).steps.map((s) => `${s.key} ${s.from + s.by}`).join(' ')}`, counted = mine.filter((l) => how(l).at !== null && how(l).steps.length > 0);
  for (const l of counted) { const all = pages.get(rest(l)); if (all) all.add(how(l).at!); else pages.set(rest(l), new Set([how(l).at!])); }
  for (const l of counted) if (!how(l).next && pages.get(rest(l))!.size < 2) how(l).strange = true;
  // (a "2" in the row of a demo is about that demo, a "Next" is not)
  const isPage = (l: PageLink, word = false): boolean => { const p = how(l); return !p.acts && !p.strange && (p.page || (byPath(l.url) && (word || !beside(l)) && !p.steps.length)); };
  const isAhead = (l: PageLink): boolean => { const p = how(l); return !p.acts && !p.strange && p.steps.some((s) => isOffset(s.key, s.by, count) && isAlone(p, s.key)); };
  const again = (l: PageLink): boolean => (l.url.pathname === here.pathname && l.url.search !== here.search) || byPath(l.url) || how(l).page;
  const said = (l: PageLink): string => [l.text, l.link.title].map((s) => (s.length > 40 ? '' : bare(s))).find((s) => NEXT.test(s)) ?? '';
  const digits = (s: string): string => (s.length > 40 ? '' : bare(s).replace(new RegExp(`^${PAGE_WORD} (?=\\d+$)`, 'i'), '')), says = (l: PageLink, n: number): boolean => digits(l.text) === String(n);
  // "Next page" and "Older posts" leave no doubt. "Next" can be the next map, and "Weiter" can go on with a recording.
  const plainly = (l: PageLink): boolean => / \D*$/.test(said(l)) && !how(l).acts, next = (l: PageLink): boolean => !!said(l) && (isPage(l, true) || isAhead(l));
  // "2" leads to the second page when it is called "Page 2", also in its address, or when "2" goes on by 25 and "3" by 50. (The
  // numbers of servers and days do none of that. That "1" is this very page says nothing: it can be the HLTV that runs.)
  const called = (l: PageLink): boolean => new RegExp(`^${PAGE_WORD} ${number + 1}$`, 'i').test(bare(l.text));
  // What "1" and "3" ask for, by the path and the name of the question. ("1" with "?id=11" is not this page, so "2" with "?id=12" is
  // not the next one. And a page can have several rows of numbers.)
  const nameOf = (l: PageLink, key: string): string => `${l.url.pathname} ${key}`, elsewhere = new Set<string>(), after = new Map<string, Set<number>>();
  for (const l of mine) {
    if (says(l, number)) for (const s of how(l).steps) if (s.by) elsewhere.add(nameOf(l, s.key));
    if (says(l, number + 2)) for (const s of how(l).steps) { const name = nameOf(l, s.key), all = after.get(name); if (all) all.add(s.by); else after.set(name, new Set([s.by])); }
  }
  const evenly = (l: PageLink): boolean => how(l).steps.some((s) => {
    const name = nameOf(l, s.key), more = after.get(name);
    if (elsewhere.has(name) || !isAlone(how(l), s.key)) return false;
    if (more) return s.by > 1 && (s.by > 4 || s.by === count) && more.has(2 * s.by);
    return (number > 1 && s.by > 1 && s.from === (number - 1) * s.by) || isOffset(s.key, s.by, count, true);
  });
  const counts = (l: PageLink): boolean => says(l, number + 1) && !how(l).acts && (l.url.pathname === here.pathname || byPath(l.url) || !l.url.search)
    && (isPage(l) || called(l) || (!beside(l) && !how(l).strange && evenly(l)));
  const hit = mine.find((l) => /(?:^|\s)next(?:\s|$)/i.test(l.link.rel) && !how(l).acts) ?? mine.find((l) => plainly(l) && again(l)) ?? mine.find(next) ?? mine.find((l) => /(?:^|[\s_-])next(?:[\s_-]|$)/i.test(l.link.cls) && (isPage(l) || isAhead(l)))
    ?? mine.find(counts) ?? mine.find((l) => MORE.test(l.text.length > 40 ? '' : bare(l.text)) && (isPage(l) || isAhead(l))) ?? mine.find((l) => /^[\u203a\u2192>]$/.test(l.text) && (isPage(l) || isAhead(l))) ?? mine.find(plainly)
    ?? mine.find((l) => /^(?:\u00bb|>>)$/.test(l.text) && (isPage(l) || isAhead(l)));
  if (hit) return { next: hit.url.href, maybe: null };
  // Whatever it says, in whatever language: "/page/2/" behind the address of this list and "?paged=2" are the page behind this one. So
  // is what the person has called so: the next number of that question, or behind the address ("/": "/demos/2").
  const quiet = mine.filter((l) => isPage(l) && !doesSomething(l, here)), asks = (l: PageLink): [string, string][] => asked(l.url, here);
  const isBehind = ({ url: u }: PageLink): boolean => !u.search && (number > 1 ? stem(u) === stem(here) : u.pathname.startsWith(base) && PAGE_BEHIND.test(u.pathname.slice(base.length))) && Number(/(\d+)\D*$/.exec(u.pathname)?.[1]) === number + 1;
  const now = Number(here.searchParams.get(trusted) ?? NaN), goesOn = (l: PageLink): boolean => isTrusted(l.url, here, trusted) && (now >= 0 ? (how(l).at ?? 0) > now : how(l).next);
  const onward = quiet.find((l) => byPath(l.url) && Number(/\/page\/(\d+)\/?$/i.exec(l.url.pathname)?.[1]) === number + 1) ?? quiet.find((l) => how(l).next && !beside(l) && asks(l).every(([k]) => k === 'paged'))
    ?? quiet.filter((l) => goesOn(l) && !beside(l)).sort((a, b) => how(a).at! - how(b).at!)[0] ?? (trusted === '/' ? quiet.find(isBehind) : undefined);
  if (onward) return { next: onward.url.href, maybe: null };
  // One that the program does not dare to open by itself: "2" with "?nr=2", "Next" with "?s=2", or "?xyz=1&start=25". (Of several the one
  // that asks for the least: "?nr=2" is more likely than "?nr=2&hltv=off".)
  const step = (steps: Paging['steps']): string | undefined => {
    const places = steps.filter((s) => isOffset(s.key, s.by, count));
    return (places.length || steps.length > 1 ? places : steps.filter((s) => mayCount(s.key))).find((s) => !FILTER.test(s.key))?.key;
  };
  const over = !!trusted && here.searchParams.has(trusted), [doubt] = mine.filter((l) => {
    const p = how(l), steps = p.steps.filter((s) => s.by > 0);
    // (the pages of this list are known, and none of them asks for more than the last one did)
    if (over && asks(l).some(([k]) => k === trusted)) return false;
    return !p.acts && !beside(l) && l.url.pathname === here.pathname && (says(l, number + 1) || !!said(l)) && !!step(steps);
  }).sort((a, b) => asks(a).length - asks(b).length);
  if (doubt) return { next: null, maybe: { name: bare(doubt.text) || doubt.link.title, url: doubt.url.href, key: step(how(doubt).steps.filter((s) => s.by > 0))! } };
  // Or what asks for page 2 with a word that nobody knows. In a menu whose pages have numbers that can be "Stop HLTV": such a menu has
  // three links or more that are called by words.
  const keyOf = (l: PageLink): string => asks(l).find(([, v]) => v === String(number + 1))?.[0] ?? '', byWords = new Map<string, number>();
  for (const l of mine) if (l.url.pathname === here.pathname && /\p{L}{2}/u.test(saysOf(l))) for (const k of new Set(asks(l).map(([q]) => q))) byWords.set(k, (byWords.get(k) ?? 0) + 1);
  const guess = quiet.find((l) => how(l).next && !beside(l) && l.url.pathname === here.pathname && !!keyOf(l) && (byWords.get(keyOf(l)) ?? 0) < 3);
  if (guess) return { next: null, maybe: { name: bare(guess.text) || guess.link.title || `${keyOf(guess)}=${number + 1}`, url: guess.url.href, key: keyOf(guess) } };
  // Or an arrow, or such a word, that leads to "/demos/2". ("/hltv2/" beside "/hltv1/" is another server.)
  const behind = quiet.find((l) => isBehind(l) && !beside(l));
  return { next: null, maybe: behind ? { name: bare(behind.text) || behind.link.title || pathOf(behind.url).at(-1)!, url: behind.url.href, key: '/' } : null };
}

const NO_PAGE = /\.(?:css|js|png|jpe?g|gif|ico|svg|webp|xml|rss|json|pdf|exe|msi|dem|mp4|avi|mp3|wav|zip|rar|7z|gz|bz2|bsp|wad)$/i;
/** The page of one match or one file has a long number: "/match/1798335186". (A year is none.) */
const ONE_ITEM = /(?<!\d)(?!20\d\d(?!\d))\d{3,}/;
/** So many pages are offered, and so many are read that belong to a page: old sites are made of frames. */
const MAX_PAGES = 400;
const MAX_INSIDE = 4;

/** The pages that this one links to: a person picks the one that has the demos. The likeliest come first, but none is left out
 *  because the program does not know its words. Another site is among them when its link speaks of demos: the HLTV of a clan is
 *  often at the host of its server. */
function otherPages(links: PageLink[], here: URL, title: string): OtherPage[] {
  const found = new Map<string, OtherPage>(), folder = pageFolder(here), folders = links.filter(isFolder).length;
  for (const l of links) {
    const { link, url } = l, again = url.host === here.host && url.pathname === here.pathname, near = sameSite(url, here);
    if (link.kind !== 'link' || NO_PAGE.test(url.pathname) || found.size >= 1_000) continue;
    const parts = within(url, here).split('/').filter(Boolean), asks = asked(url, here);
    const name = (/[\p{L}\d]/u.test(l.text) ? l.text : link.title || unescapeUrl(url.pathname).split('/').filter(Boolean).at(-1) || '').slice(0, 80);
    // not a command, not this page in another order, and not its page 2
    if (!name || doesSomething(l, here)) continue;
    const text = about(name), numbers = (s: string): boolean => PAGE_LINK.test(s) && !(text & (DEMO | LISTS));
    if (again && (/^\?C=[NMSD]\b/.test(url.search) || asks.every(([k]) => SORTS.test(k)) || (/^\W*\d{1,4}\W*$/.test(name) && PAGE_LINK.test(url.search)) || asks.every(([k, v]) => numbers(`?${k}=${v}`)))) continue;
    const address = about([url.hostname === here.hostname ? '' : url.hostname, ...parts, ...asks.map(([k, v]) => v || k)].join(' ')), below = again || (url.pathname.startsWith(folder) && folder.length > 1);
    if (!near && !((text | address) & DEMO)) continue;
    // ("HLTV.org" is a link on many sites, and "HLTV demos" on another host are their own)
    const mark = about(wordsOf(name)[0] ?? '') & DOES || ofPerson(`/${parts.join('/')}`) || (!(text & SEVERAL) && asksToDo(url, here)) ? 0 : !near ? (text & SEVERAL ? 2.5 : 0.5) : text & DEMO ? 4 : address & DEMO ? 3 : (text | address) & LISTS && !ONE_ITEM.test(url.pathname + url.search) ? 2 : below ? 1 : 0;
    const known = found.get(url.href);
    if (!known || mark > known.mark) found.set(url.href, { name, url: url.href, mark });
  }
  // (a free address that only shows the real site in a frame)
  if (!found.size) for (const { link, url } of links) if (link.kind !== 'link' && !sameSite(url, here) && found.size < MAX_INSIDE) found.set(url.href, { name: url.hostname.replace(/^www\./, ''), url: url.href, mark: 1 });
  const all = [...found.values()];
  // in the listing of a folder the last one is the newest
  if (/^\s*index of\b/i.test(title) || (folders > 2 && folders * 2 > all.length)) all.reverse();
  return all.sort((a, b) => b.mark - a.mark).slice(0, MAX_PAGES);
}
