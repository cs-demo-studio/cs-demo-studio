// Finds the demos on a page of any web site: the links to demo files, each with what the page says about
// it, and the link to the next page of the list. It knows no site by name. It goes by the names of files,
// by the words of a link, and by what stands around it.
// What a link does is in links.ts.
import { MAP_WORDS, beginsLikeMap, dateInName, dateOfTime, datesInText, dayIsFirst, isMap, isMonth, mapInHltvName, mapInName, mapsInText, oneMap, sizeInText, withoutMaps } from './facts.ts';
import { decodeEntities, type Doc, type El, type Heading, type Link, plain, queryEncoder, readDoc } from './html.ts';
import { asked, asksOf, asksToDo, doesSomething, endOf, folderOf, formOf, isAlone, isMatch, isNamed, isOffset, isTrusted, judge, type Judged, kindOf, mayCount, namesOn, type Names, numberOf, pageFolder, PAGE_BEHIND, PAGE_LINK, type PageLink, type Paging, pagingOf, pathOf, rowForm, saysOf, SORTS, textOf, unescapeUrl, within } from './links.ts';
import { about, ACTS, APART, DEMO, DOES, GET, LISTS, LOADS, MATCH, NUMBER, OTHER, SEVERAL, SHOWS, speaks, tellsOfOthers, UNKNOWN, wordsOf } from './words.ts';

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
  /** The question that would be the one for the page: "nr". */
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
  /** For the page about one demo (ReadOptions.one): the link to its file. `sure`: it has the name or the number of that demo,
   *  else it is only the one that fits. null when nobody can tell. */
  file: { url: string; sure: boolean } | null;
}

const MAX_DEMOS = 20_000;
/** So much of the text on each side of a link is looked at, and so much is still one card. */
const MAX_ROW = 600;
const MAX_CARD = 400;
const MAX_ADDRESS = 2_000;
/** Nobody makes links that ask for more things than this, nor a page with so many letters in the addresses of its links. */
const MAX_QUESTIONS = 40;
/** So much of the page about one demo is searched for its map and its day. */
const MAX_ONE = 20_000;
const MAX_LETTERS = 16 * 1024 * 1024;

// ------------------------------------------------------------------ words and names

const EMPTY_WORDS = new Set(('it click here watch view show open link zip rar dem mb kb gb my the full this to now times hits free direct http ftp from of for as at la le el les des du de das der die den hier jetzt kostenlos '
  + 'files recording recordings nagranie nagrania aufnahme aufnahmen aufzeichnung grabacion gravacao enregistrement inregistrare kayit nahravka запись '
  + 'ahora aqui gratis agora gratuito maintenant ici gratuit teraz tutaj darmowe acum ora adesso nu ner hemen simdi ucretsiz сейчас здесь бесплатно с').split(' '));
/** Whether a text says something about the demo: "Red vs Blue", but not "Download demo 1" or "Jetzt herunterladen". */
const tells = (s: string): boolean => wordsOf(s).some((w) => !EMPTY_WORDS.has(w) && !(about(w) & (DEMO | GET | MATCH)));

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

const PACKED = '(?:zip|gz|rar|7z|bz2|xz)';
// (WordPress makes "a.dem_.zip" of "a.dem.zip")
const DEMO_ENDING = new RegExp(`\\.dem(?:_?\\.${PACKED})?(?![\\w.])`, 'i');
const DEMO_FILE = new RegExp(`\\.dem(?:_?\\.${PACKED})?$`, 'i');
const PACKED_FILE = new RegExp(`\\.${PACKED}$`, 'i'), ENDS_LIKE_FILE = /\.\w{2,4}$/;
const ENDING = new RegExp(`(?:\\.dem_?)?(?:\\.${PACKED})?$`, 'i');

const withoutEnding = (file: string): string => file.replace(ENDING, '') || file;
const lastPart = (s: string): string => s.split(/[\\/]/).pop() ?? '';
/** The last word of a name with spaces: "Delete HLTV-2612272105-de_nuke.dem" can be more than the name of a file. */
const ownName = (file: string): string => /\s(\S*[-_]\S*)$/.exec(file)?.[1] ?? file;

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

/** These hold a whole list, or a whole page. */
const WIDE = new Set(['', 'html', 'body', 'main', 'table', 'tbody', 'thead', 'tfoot', 'ul', 'ol', 'pre', 'form', 'section', 'nav', 'header', 'footer', 'aside', 'center']);
const ROWS = new Set(['tr', 'li', 'article', 'dd']), CELLS = new Set(['td', 'th']), TABLE = new Set(['table']);

/** The first of these that an element is, or is in. */
const upTo = (el: El | null, tags: ReadonlySet<string>): El | null => { for (let e = el; e; e = e.up) if (tags.has(e.tag)) return e; return null; };
const rowOf = (el: El): El | null => upTo(el, ROWS);

function lineStart(doc: Doc, el: El): number {
  const before = doc.text.slice(Math.max(0, el.from - MAX_ROW), el.from);
  return el.from - (before.length - 1 - before.lastIndexOf('\n'));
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

function timesIn(doc: Doc, from: number, to: number): string[] {
  const out = new Set<string>();
  let a = 0, b = doc.times.length;
  while (a < b) { const m = (a + b) >> 1; if (doc.times[m].at < from) a = m + 1; else b = m; }
  for (; a < doc.times.length && doc.times[a].at <= to && out.size < 5; a++) { const d = dateOfTime(doc.times[a].value); if (d) out.add(d); }
  return [...out];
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
  const form = (f: Found): string => f.path.replace(/[^/]*\d[^/]*/g, '#');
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

/** The largest small box around a link. */
function cardOf(el: El): El {
  let card = el;
  while (card.up && !WIDE.has(card.up.tag) && card.up.to - card.up.from <= MAX_CARD) card = card.up;
  return card;
}
/** What belongs together: a row, a card, or the line that begins at this place. */
function groupOf(doc: Doc, el: El): El | number {
  const row = rowOf(el);
  if (row && row.to - row.from <= MAX_ROW) return row;
  const card = cardOf(el);
  return card === el ? lineStart(doc, el) : card;
}
/** What stands in it. */
function groupText(doc: Doc, el: El, row = groupOf(doc, el)): string {
  return typeof row === 'number' ? doc.text.slice(row, el.to + MAX_CARD).split('\n')[0] : doc.text.slice(row.from, Math.min(row.to, row.from + MAX_ROW));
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

/** Whether a heading, of a column or of a part of the page, is about something else than demos: "Maps", "Screenshots". (Not "Map 1".) */
const isApart = (heading: string): boolean => { const a = about(heading); return !!(a & (APART | OTHER)) && !(a & (DEMO | LOADS | MATCH)) && !/^\S+ ?\d$/.test(heading); };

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
function sharedLinks(links: PageLink[], rowOf: (el: El) => unknown, namesIn: (el: El) => string[]): (el: El, url: URL) => boolean {
  interface Form { rows: Set<unknown>; uses: number; urls: Map<string, Set<unknown>>; before: PageLink | null }
  const lists = new Map<El | null, Map<string, Form>>(), listOf = (el: El): El | null => upTo(el, LISTS_OF) ?? cardOf(el).up;
  const oneMatch = (a: El, b: El): boolean => { const [x, y] = [namesIn(a), namesIn(b)]; return x.every((n) => y.includes(n)) || y.every((n) => x.includes(n)); };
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
    if (!row || box === row) return false;
  }
  return false;
}

/** "192.0.2.7:27020". */
const SERVER = /^(?:\d{1,3}(?:\.\d{1,3}){3}(?::\d{2,5})?|[\w.-]+\.[a-z]{2,}:\d{4,5})$/i;
/** Movies, configs, maps, pictures, programs: files that say what they are. */
const OTHER_FILE = /\.(?:avi|wmv|mp4|mkv|mov|mpe?g|flv|webm|mp3|wav|cfg|bsp|wad|mdl|spr|amxx|sma|exe|msi|jpe?g|png|gif|bmp|pdf|txt|log|torrent)$/i;
/** Something below a page of demos: "/demos/rapid-vs-nexus", "/download/final". */
const BELOW_DEMOS = /(?:demos?|downloads?)\/[^/?#]{3,}/i;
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
    const text = groupText(doc, el, row), named = !!(about(withoutMaps(text)) & (UNKNOWN | MATCH)), score = /(?<![\d.:])\d{1,2}\s?[-:]\s?\d{1,2}(?![\d.:-])/.test(text);
    return plainly ? isMatch(text) || (named && score) : named || score;
  };
  // Links that lead to the same place from several rows: the map of a match, or the server that it was played on.
  let shared: ((el: El, url: URL) => boolean) | undefined;
  const isShared = (x: { el: El; url: URL }): boolean => (shared ??= sharedLinks(links, (el) => groupOf(doc, el), (el) => wordsOf(withoutMaps(groupText(doc, el))).filter((w) => about(w) & UNKNOWN)))(x.el, x.url);
  const numbersIn = (u: URL): string => (u.pathname + u.search).match(/\d+/g)?.join() ?? '';
  // How often the links of one form say the same: "HLTV" in every row is a label, "HLTV #1" and "HLTV 2026" are the names of lists.
  const sayingOf = (l: PageLink): string => `${formOf(l.url)} ${textOf(l).toLowerCase()}`, sayings = new Map<string, number>();
  for (const l of links) sayings.set(sayingOf(l), (sayings.get(sayingOf(l)) ?? 0) + 1);
  const best = new Map<El | number, Likely[]>(), byHref = new Set<string>();
  for (const l of links) {
    const { link, url } = l, text = textOf(l), page = surely || isPart(link.el.from);
    const key = groupOf(doc, link.el);
    if (taken.has(key) || url.href === here.href || byHref.has(url.href) || judged.has(url.href) || isList(l) || isFolder(l) || OTHER_FILE.test(url.pathname) || SERVER.test(text)) continue;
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
    const mark = gets && (page || address || words || DEMO_ENDING.test(doc.text.slice(Math.max(0, link.el.from - MAX_ROW), link.el.to + MAX_ROW))) ? gets
      : address ? 2 : words ? 1 : page && !some && (shows || NUMBERED.test(path) || (title && byName())) && !CHOICE.test(path) ? 0 : -1;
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
    // A row that names no map and no day hands out a demo when its link says so. ("2" and "Page 2" are pages of the list, and "HLTV 2026" or
    // "HLTV #1" alone is a list: such a link says the same in every row, or stands beside something that tells of the demo.)
    const speaking = !!(known & (DEMO | GET)), plainly = grade > 2 ? (speaking || gets > 2) && !/^\W*\d{1,4}\W*$/.test(text) && (!itself || !!((about(says) | about(path)) & (GET | MATCH)) || isMatch(path) || sayings.get(sayingOf(l))! > 1 || saysMore(doc, link.el))
      : grade > 1 && mark > 1 && isNamed(text);
    // a row can link the demo, its match and its players: the best one counts, or several of the same kind
    // (a post of a blog has a date and speaks of demos, too)
    const rest = best.get(key), it: Likely = { el: link.el, url, mark, needsMap: !mark || person || TOPIC.test(path) || !(surely || (speaks(path) || (words && (page || !tells(text)))) && !packed), needsDate: !mark && onlyMap, grade, plain: plainly, only, says: speaking, odd: gets === 0.5 ? 2 : !itself && !named && about(says) & GET && own & UNKNOWN ? 1 : 0 };
    // (a doubtful or silent one is worse than any other, and of two that are as likely the clear one is better)
    const gain = rest ? Math.min(grade, 2) - Math.min(rest[0].grade, 2) || better(it, rest[0]) : 1;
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
  /** The demo that this page is about, as the list says it: `url` is the link that led here, `page` the page of the list. */
  one?: { name: string; file: boolean; map: string; date: string; url: string; page: string };
}

export function readDemoPage(html: string, address: string, o: ReadOptions = {}): DemoPage {
  // (every link would carry a page's endless address along)
  if (address.length > MAX_ADDRESS) return { demos: [], files: false, next: null, maybe: null, number: 1, pages: [], inside: [], about: false, file: null };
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

  /** The demos of these links with all that is known about them. */
  const read = (some: { el: El; url: URL; file?: string; mark?: number; needsMap?: boolean; needsDate?: boolean; grade: number; plain?: boolean }[]): PageDemo[] => {
    const count = countIn(some.map((s) => s.el.from));
    // A row without a map and a date stays when most links of one form in one list have them: they cannot be read here, "Today" and
    // "dust2". It also stays when three such rows or more plainly hand out a demo.
    const out: Row[] = [], lists = new Map<El | null, Map<string, Rows>>(), first = new Map<string, number>(), last = new Map<string, number>();
    for (const { el, url, file, mark = 0, needsMap, needsDate, grade, plain: says } of some) {
      const near = around(doc, el, count, linksIn), own = near.filter((n) => n.own);
      const inRow = file ? '' : own.map((n) => fileInText(n.text, false)).find(Boolean) ?? '';
      const name = withoutEnding(file || inRow), facts = factsOf(doc, el, name, !!name, near, dayOrder);
      const demo = { url: url.href, name: name || rowName(doc, el, url, near), file: !!name, ...facts, clear: grade > 2 }, lacks = !file && !inRow && !facts.map && (needsMap || !facts.date);
      // (in a forum a topic can be anything: it has to name two teams)
      if ((lacks && TOPIC.test(url.pathname + url.search) && !isMatch(plain(doc.text.slice(el.from, el.to)))) || (needsDate && !facts.date)) continue;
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
    return joined(out.filter(({ at, form, poor: p }) => !p || p.those.rich > 0 || (p.plain && p.those.plain > 2 && !isApart(doc.heads[headingAt(doc, at)]?.text ?? '')) || (at > (first.get(form) ?? Infinity) && at < (last.get(form) ?? 0))));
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
  const file = o.one ? fileOf(o.one, doc, links, here, names, demos, dayOrder, linksIn) : null;
  return { demos, files, file, number, ...nextPage(all.filter((l) => !known.has(l.url.href)), here, number, demos.length, besideDemo, o.trusted ?? ''), pages, inside, about: speaks(endOf(here.pathname + here.search)) || !!((about(doc.title) | doc.heads.reduce((all, h) => all | about(h.text), 0)) & DEMO) };
}

/** The rows of one form in one list: how many more have a map or a date than have not, and how many plainly hand out a demo. */
interface Rows { rich: number; plain: number }
interface Row { demo: PageDemo; mark: number; at: number; form: string; poor: { plain: boolean; those: Rows } | null; joined?: boolean }

/** The names of maps as they stand without the "de_". (Not "season" or "day", which stand in rows for other reasons.) */
const BARE_MAPS = new Set(MAP_WORDS.split(/\s+/).filter((w) => w.length > 3 && !/^(?:season|pool|snow|mill|fire|strike|lite|storm|office|headshot|lego|india|clan)$/.test(w)));
/** The words on both sides of each "vs": "rapid" and "nexus" of "Winter Cup: Rapid vs Nexus, 16:5". */
const pairsIn = (s: string): string[][] => [...s.matchAll(/([\p{L}\d]+)[\s_-]+(?:vs?|versus|gegen|kontra|contra|contre|proti|tegen|против)\.?[\s_-]+([\p{L}\d]+)/giu)].map((m) => [m[1].toLowerCase(), m[2].toLowerCase()]);
/** Whether two words can be the name of one team: "nexus" and "nxs", "rapid" and "rapidgaming". */
const isLike = (a: string, b: string): boolean => { const [x, y] = a.length < b.length ? [a, b] : [b, a]; if (x === y || (x.length > 2 && y.startsWith(x))) return true; let i = 0; for (const c of y) if (c === x[i]) i++; return x.length > 1 && x[0] === y[0] && i === x.length; };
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
      if (!agree(pairsIn(e.name)[0]?.join(' ') ?? '', pairsIn(d.name)[0]?.join(' ') ?? '')) return false;
      // ("inferno" and "nuke", "hltv" and "pov": two demos of one match, but "demos" and "demo.php?id" are one)
      const [v, w] = [wordsIn(e.url), wordsIn(d.url)], names = (some: string[], not: string[]): boolean => some.some((s) => !not.includes(s) && !(about(s) & (GET | SHOWS | LISTS)) && !/^demos?$/.test(s));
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

/** Whether a demo cannot be the listed one: it began later than the list says, or days before that. (The clocks of a site and of
 *  its server can be some hours apart, and a post about a match is written after it.) */
function isOtherDay(listed: string, found: string): boolean {
  const hours = listed.length > 10 && found.length > 10, at = (s: string): number => Date.parse(hours ? `${s.replace(' ', 'T')}Z` : s.slice(0, 10)), later = (at(found) - at(listed)) / 3_600_000;
  return later > (hours ? 14 : 24) || later < -72;
}

/** How many of these places, in their order, are at this one or before it. */
function upToHere(places: readonly number[], at: number): number { let a = 0, b = places.length; while (a < b) { const m = (a + b) >> 1; if (places[m] <= at) a = m + 1; else b = m; } return a; }
/** The last heading at or before a place, by its number in Doc.heads. -1: there is none. */
function headingAt(doc: Doc, at: number): number { let a = 0, b = doc.heads.length; while (a < b) { const m = (a + b) >> 1; if (doc.heads[m].at <= at) a = m + 1; else b = m; } return a - 1; }

/** So many characters before a link are searched for what stands over its box, and a box is no larger than that. */
const MAX_BOX = 1_500;
/** So many demos and downloads of a page are compared with the one that it is about. */
const MAX_COMPARED = 200;
const PAGE_WIDE = new Set(['', 'html', 'body', 'main', 'form', 'section', 'center']);

/** Whether a link stands in a box with other demos than the one that the page is about: below "Latest demos", or behind "Newest demo:".
 *  `isIts`: whether a line is about that one, "Last match: Rapid vs Nexus". */
function amongOthers(doc: Doc, el: El, linksIn: (from: number, to: number) => number, isIts: (line: string) => boolean): boolean {
  const says = plain(doc.text.slice(el.from, el.to)), others = (line: string): boolean => tellsOfOthers(line) && !isIts(line);
  if (others(says)) return true;
  // the headings that it is below, up to the largest: "Comments", "Latest demos" with a smaller heading for each of them. (But "HLTV demo"
  // can stand below "Statistics".)
  for (let i = headingAt(doc, el.from), size = Infinity, n = 0; i >= 0 && size > 1 && n < 50; i--, n++) {
    const h = doc.heads[i];
    if (h.size >= size) continue;
    size = h.size;
    if ((others(h.text) || (isApart(h.text) && !(about(says) & DEMO && !(about(h.text) & OTHER)))) && h.box.from <= el.from && h.box.to >= el.to) return true;
  }
  let part = el;
  for (let box = el.up, n = 0; box && n < 30; part = box, box = box.up) {
    if (box.from === part.from) continue;
    n++;
    // the lines before the part of the box that the link is in, the last one first
    let to = part.from;
    for (const line of doc.text.slice(Math.max(box.from, to - MAX_BOX), to).split(/[\n\t]/).reverse()) {
      if (others(plain(line))) {
        // It counts for what comes right behind it, and for each row of a box of its own. (Not for what a page has beside that box.)
        const row = part.to - part.from <= 200 && box.to - box.from <= MAX_BOX && !PAGE_WIDE.has(box.tag);
        if ((row || !linksIn(to, part.from)) && upToHere(doc.headsAt, to) === upToHere(doc.headsAt, el.from - 1)) return true;
      }
      to -= line.length + 1;
    }
  }
  return false;
}

/** The file of one demo on the page about it. The program goes on to it without another click, so its link has to be clear
 *  (links.ts): such a page can also have "Report", "Finish", or a box with the "Download" of another demo. */
function fileOf(one: NonNullable<ReadOptions['one']>, doc: Doc, links: PageLink[], here: URL, names: Names, demos: PageDemo[], dayOrder: () => boolean | null, linksIn: (from: number, to: number) => number): DemoPage['file'] {
  // (a name can lose its spaces on the way, or get the moment of its upload in front)
  const bareName = (s: string): string => s.toLowerCase().replace(/[\s_-]+/g, ' ').trim(), listed = bareName(one.name);
  const isIts = (name: string): boolean => one.file && (bareName(name) === listed || (listed.length > 11 && bareName(name).replace(/^[\da-f]{6,} /, '') === listed));
  const byName = demos.find((d) => d.clear && d.file && isIts(d.name));
  if (byName) return { url: byName.url, sure: true };

  // The numbers in an address that can be the one of a match: not a day ("/2026/12/27/": whatever a blog got in that month has it), not
  // the year ("/2026/rapid-vs-nexus/", but "/match/2015/" and "?id=2015" are matches), and not the "2" of "de_dust2".
  const numbersOf = (u: string): string[] => {
    const s = unescapeUrl(u.replace(/^\w+:\/\/[^/]*/, '')).toLowerCase().split(one.map || '\n').join(' ').replace(/(?<!\d)(?:19|20)\d\d(?:([-_/.])\d{1,2}(?:\1\d{1,2})?|(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01]))(?!\d)/g, ' ');
    const isYear = (n: string, before: string, after: string): boolean => n === one.date.slice(0, 4) || (/^(?:199|20[0-3])\d$/.test(n) && (/[?&](?:y|year|season|jahr|rok|annee|ano|yil)=$/.test(before) || (!before.endsWith('=') && !!(about(after) & UNKNOWN))));
    return [...s.matchAll(/\d{2,}|(?<![a-z\d])\d(?![a-z\d])/g)].filter((m) => !isYear(m[0], s.slice(0, m.index), s.slice(m.index + m[0].length))).map((m) => m[0]);
  };
  // Many sites answer the link of a deleted demo with their front page, their list or "deleted", and show their newest demos there.
  const asks = numbersOf(one.url), led = asks.length > 0 && !numbersOf(here.href).some((n) => asks.includes(n));
  const front = /^\/(?:index\.\w+)?$/i.test(here.pathname) && !here.search, astray = here.href === one.page || front || /\.(?:dem|zip|gz|rar|7z|bz2)$/i.test(new URL(one.url).pathname);

  // Every link that hands out something: "Download", "Demo (25 MB)", and what is attached to a topic, by the name of its file.
  const hands = new Map<string, { l: PageLink; attached: string }>(), below = here.pathname.replace(/\/?$/, '/');
  for (const l of links) {
    const { url, link, text } = l, says = `${text} ${link.title}`, where = unescapeUrl(url.pathname + url.search);
    if (url.href === here.href || url.href === one.page || hands.has(url.href) || OTHER_FILE.test(url.pathname) || /\/maps?\//i.test(url.pathname) || about(says) & SEVERAL) continue;
    const isFile = (s: string): boolean => s.length < 200 && (DEMO_FILE.test(s) || PACKED_FILE.test(s)), itself = [link.download, unescapeUrl(url.pathname)].map(lastPart).find(isFile);
    const attached = itself ?? [text, link.title, ...url.searchParams.values()].map((s) => lastPart(s.trim())).find(isFile) ?? '';
    const isHand = !tells(says) && !!((about(says) & (LOADS | DEMO)) | (about(where) & (LOADS | GET))) && (/\d/.test(where) || BELOW_DEMOS.test(where) || (below.length > 1 && url.pathname.startsWith(below)));
    // (not the configuration of a player in a comment, nor the screenshots of the match)
    const kind = about(withoutEnding(attached)), isElse = !!(kind & (OTHER | APART)) && !(kind & DEMO);
    if ((attached ? beginsLikeMap(attached) || isElse : !isHand) || !judge(l, here, names, ownName(attached), !!itself).clear) continue;
    hands.set(url.href, { l, attached });
  }
  // The one with the number of the match, or with the title in its address. (Not a number that the list has as well: the category, the
  // server. And "/match/170/demo/1" and "/match/175/demo/1" are two matches: each has a number that the other one lacks.)
  const ofList = new Set(numbersOf(one.page)), all = new Set([...asks, ...(led ? [] : numbersOf(here.href))]), numbers = new Set([...all].filter((n) => !ofList.has(n)));
  const shares = (u: string): boolean => { const n = numbersOf(u); return n.some((x) => numbers.has(x)) && (n.every((x) => all.has(x)) || [...all].every((x) => n.includes(x))); };
  const title = numbers.size ? '' : unescapeUrl(here.pathname).replace(/\.\w{2,5}$/, '').split('/').filter(Boolean).at(-1) ?? '', ofTitle = title.length > 4 && unescapeUrl(one.url).includes(title) && !unescapeUrl(new URL(one.page).pathname).includes(`/${title}`);
  const its = [...hands.keys()].filter((u) => shares(u) || (ofTitle && unescapeUrl(new URL(u).pathname).includes(`/${title}/`)));
  // (a small number can be that of many things)
  if (its.length === 1 && !astray) return { url: its[0], sure: ofTitle || numbersOf(its[0]).some((n) => n.length > 2 && numbers.has(n)) };
  if (astray || (led && demos.length > 2) || hands.size > MAX_COMPARED) return null;

  // What is surely another demo: its file has another name than the listed one, its name or its row has other teams or another map, its
  // address is that of the listed one but for the number, or it stands in a box with others and did not begin in the same minutes. (But
  // "demo.zip" says nothing, and a page that tells the name of the listed file can have it in a zip that is called otherwise.)
  const itsName = one.file && doc.text.slice(0, MAX_ONE).toLowerCase().includes(one.name.toLowerCase()), isZip = (u: string): boolean => { const f = hands.get(u)?.attached ?? ''; return PACKED_FILE.test(f) && !DEMO_FILE.test(f); };
  const saysNothing = (file: string): boolean => !!(about(file) & (DEMO | GET)) && !(about(file) & (UNKNOWN | NUMBER));
  // ("Team A vs Team B" are no names)
  const teamsIn = (s: string): string[][] => pairsIn(s).filter((p) => p.every((x) => x.length > 2 && about(x) & UNKNOWN)), [teams] = teamsIn(one.name), hasTeams = !!teams;
  const mine = wordsOf(withoutMaps(one.name)), plays = (team: string): boolean => wordsOf(team).every((x) => mine.some((w) => isLike(w, x)));
  const otherTeams = (s: string): boolean => { const all = teamsIn(s); return all.length > 0 && !all.some(([a, b]) => plays(a) && plays(b)); };
  const isAbout = (line: string): boolean => teamsIn(line).some(([a, b]) => plays(a) && plays(b)) || (one.file && line.includes(one.name));
  const otherRow = (l: PageLink): boolean => { const row = groupText(doc, l.link.el), maps = mapsInText(row); return (hasTeams && otherTeams(row)) || (!!one.map && maps.length > 0 && !maps.includes(one.map)); };
  const isSame = (moment: string): boolean => moment.length > 10 && one.date.length > 10 && Math.abs(Date.parse(`${moment.replace(' ', 'T')}Z`) - Date.parse(`${one.date.replace(' ', 'T')}Z`)) <= 600_000;
  const isOther = (u: string, file: string, name: string, moment = ''): boolean => (one.file && !!file && !isIts(file) && !saysNothing(file) && !(itsName && isZip(u)))
    || (hasTeams && otherTeams(name))
    || (numbers.size > 0 && numbersOf(u).length > 0 && rowForm(new URL(u)) === rowForm(new URL(one.url)) && !numbersOf(u).some((n) => numbers.has(n)))
    || (all => all.length > 0 && all.every((l) => otherRow(l) || (!isSame(moment) && amongOthers(doc, l.link.el, linksIn, isAbout))))(links.filter((l) => l.url.href === u).slice(0, 5));
  const fits = (d: { map: string; date: string }): boolean => (!one.map || !d.map || one.map === d.map) && !isOtherDay(one.date, d.date);
  const same = (d: PageDemo): boolean => !!d.map && !!d.date && d.map === one.map && d.date.slice(0, 10) === one.date.slice(0, 10);
  const some = demos.length > MAX_COMPARED ? demos.filter(same).slice(0, MAX_COMPARED) : demos, left = some.filter((d) => !isOther(d.url, d.file ? d.name : '', d.name, d.date)), others = new Set(some.filter((d) => !left.includes(d)).map((d) => d.url));
  const open = [...hands].map(([u, h]) => { const name = h.attached && withoutEnding(h.attached); return { url: u, at: h.l.link.el.from, name, map: mapInName(name), date: dateInName(name) }; }).filter((h) => !others.has(h.url) && !isOther(h.url, h.name, h.name, h.date));
  // The only one that is called after both teams.
  const sides = teams?.flatMap(wordsOf) ?? [], called = sides.length < 2 ? [] : open.filter((h) => { const words = wordsOf(h.name || unescapeUrl(new URL(h.url).pathname)); return sides.every((x) => words.includes(x)); });
  if (called.length === 1 && fits(called[0])) return { url: called[0].url, sure: false };
  // The only demo with this map and this day, or the only one there when nothing else is handed out.
  const hit = left.filter((d) => d.clear && fits(d) && (same(d) || (left.length === 1 && some === demos && open.every((h) => h.url === d.url))));
  if (hit.length === 1) return { url: hit[0].url, sure: false };
  // The only file that is attached.
  const files = open.filter((h) => h.name), attached = files.length === 1 && fits(files[0]) ? files[0] : null, orElse = attached && { url: attached.url, sure: false };
  // The only "Download", when it follows the map and the day of the demo and no heading stands between them. It comes before a file that
  // is attached further down.
  const plains = open.filter((h) => !h.name), text = doc.text.slice(0, MAX_ONE).toLowerCase(), day = one.date.slice(0, 10);
  if (plains.length !== 1 || left.some((d) => d.url !== attached?.url) || !(one.map || day) || (one.map && !text.includes(one.map)) || (day && ![...datesInText(plain(text), dayOrder), ...timesIn(doc, 0, text.length)].some((d) => d.startsWith(day)))) return orElse;
  const [{ url, at }] = plains, told = one.map ? text.indexOf(one.map) : 0, first = attached?.at ?? Infinity;
  return at > told && at - told < 1_500 && !(first > told && first < at) && !doc.headsAt.some((h) => h > told && h < at) ? { url, sure: false } : orElse;
}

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

const PAGE_WORD = '(?:page|p[áa]gina|pagina|seite|strona|str[áa]nk[ay]|страница|sayfa|sida|oldal)';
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
  // is what asks for the next number by the question that the person has called the one for the page.
  const quiet = mine.filter((l) => isPage(l) && !doesSomething(l, here)), asks = (l: PageLink): [string, string][] => asked(l.url, here);
  const now = Number(here.searchParams.get(trusted) ?? NaN), goesOn = (l: PageLink): boolean => isTrusted(l.url, here, trusted) && (now >= 0 ? (how(l).at ?? 0) > now : how(l).next);
  const onward = quiet.find((l) => byPath(l.url) && Number(/\/page\/(\d+)\/?$/i.exec(l.url.pathname)?.[1]) === number + 1) ?? quiet.find((l) => how(l).next && !beside(l) && asks(l).every(([k]) => k === 'paged'))
    ?? quiet.filter((l) => goesOn(l) && !beside(l)).sort((a, b) => how(a).at! - how(b).at!)[0];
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
  return { next: null, maybe: guess ? { name: bare(guess.text) || guess.link.title || `${keyOf(guess)}=${number + 1}`, url: guess.url.href, key: keyOf(guess) } : null };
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
