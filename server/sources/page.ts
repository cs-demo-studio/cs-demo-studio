// Finds the demos on a page of any web site: the links to demo files, each with what the page says about
// it, and the link to the next page of the list. It knows no site by name. It goes by the names of files,
// by the words of a link, and by what stands around it.
// What a link does is in links.ts.
import { beginsLikeMap, dateInName, dateOfTime, datesInText, dayIsFirst, isMap, isMonth, mapInHltvName, mapInName, mapsInText, oneMap, sizeInText, withoutMaps } from './facts.ts';
import { decodeEntities, type Doc, type El, type Link, plain, queryEncoder, readDoc } from './html.ts';
import { asked, asksOf, asksToDo, doesSomething, endOf, folderOf, formOf, isMatch, isNamed, isOffset, judge, type Judged, kindOf, mayCount, namesOn, type Names, numberOf, pageFolder, PAGE_BEHIND, PAGE_LINK, type PageLink, type Paging, pagingOf, rowForm, SORTS, unescapeUrl, within } from './links.ts';
import { about, ACTS, DEMO, DOES, GET, LISTS, LOADS, MATCH, OTHER, SEVERAL, SHOWS, speaks, UNKNOWN, wordsOf } from './words.ts';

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

const EMPTY_WORDS = new Set(('it click here watch view show open link zip rar dem mb kb gb my the full match this to now times hits free direct http ftp from of for as at la le el les des du de das der die den hier jetzt kostenlos '
  + 'ahora aqui gratis agora gratuito maintenant ici gratuit teraz tutaj darmowe acum ora adesso nu ner hemen simdi ucretsiz сейчас здесь бесплатно с').split(' '));
/** Whether a text says something about the demo: "Red vs Blue", but not "Download demo 1" or "Jetzt herunterladen". */
const tells = (s: string): boolean => wordsOf(s).some((w) => !EMPTY_WORDS.has(w) && !(about(w) & (DEMO | GET)));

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
const FILTER = /^(?:maps?|servers?|srv|cat(?:egory)?|season|year|month|day|date|page|lang|q|search|filter|league|cup|type|mode)$/i;
/** Another version of a page, as wikis have them. */
const OTHER_VERSION = /[?&;](?:oldid|diff|printable)=|action=history|(?:^|[^a-z])(?:permalink|permanent link)(?:[^a-z]|$)/i;

const PACKED = '(?:zip|gz|rar|7z|bz2|xz)';
// (WordPress makes "a.dem_.zip" of "a.dem.zip")
const DEMO_ENDING = new RegExp(`\\.dem(?:_?\\.${PACKED})?(?![\\w.])`, 'i');
const DEMO_FILE = new RegExp(`\\.dem(?:_?\\.${PACKED})?$`, 'i');
const PACKED_FILE = new RegExp(`\\.${PACKED}$`, 'i');
const ENDING = new RegExp(`(?:\\.dem_?)?(?:\\.${PACKED})?$`, 'i');

const withoutEnding = (file: string): string => file.replace(ENDING, '') || file;
const lastPart = (s: string): string => s.split(/[\\/]/).pop() ?? '';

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
const ROWS = new Set(['tr', 'li', 'article', 'dd']);

const rowOf = (el: El): El | null => { for (let e: El | null = el; e; e = e.up) if (ROWS.has(e.tag)) return e; return null; };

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
  let box: El | null = el;
  while (box && box.tag !== 'table') box = box.up;
  const alone = box && box.to - box.from <= MAX_ROW && links(box.from, box.to) === 1 ? box : null;
  const row = rowOf(el), spans = [
    { from: lineStart(doc, el), to: el.to + (end < 0 ? after.length : end), line: true, listing },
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
      || (mapInName(withoutEnding(f.file)) !== '' && !beginsLikeMap(f.file) && !/\/maps?\//i.test(folder))));
    if (!hit) continue;
    judged.add(url.href);
    const judgement = judge(l, here, names, hit.file, hit.by === 'attribute' || hit.by === 'path');
    if (judgement.verdict === 'command') continue;
    // (where the file is only asked for, nothing may speak of a demo: "?xyz=a.dem" that is called "Xyz", and links for sharing)
    const other = (s: string): string => s.split(hit.file).join(' ').split(withoutEnding(hit.file)).join(' '), gets = about(other(`${path} ${url.search ? [...url.searchParams].flat().join(' ') : ''} ${says}`)) & (DEMO | GET);
    const silent = hit.by !== 'attribute' && hit.by !== 'path' && !gets && !!(about(other(says)) & UNKNOWN) && !names.text(l);
    if (silent && hit.by === 'an address in the query') continue;
    const grade = silent ? 0 : gradeOf(judgement), rank = !grade ? 0 : hit.by === 'attribute' ? 3 : hit.by === 'path' ? 2 : hit.by === 'an address in the query' ? 0 : hit.by !== 'query' || gets ? 1 : 0;
    const it: Found = { el: link.el, url, file: hit.file, rank, path: url.origin + url.pathname, asks: asksOf(url), grade, sure: grade > 1 && (rank > 1 || text.includes(hit.file) || !!(about(says) & (LOADS | DEMO))) };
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
/** The smallest table or box that holds its row and others. */
function listOf(el: El, count: (from: number, to: number) => number): El | null {
  let list = (rowOf(el) ?? cardOf(el)).up;
  while (list?.up && count(list.from, list.to) <= 1) list = list.up;
  return list;
}

/** What stands over the column of a table that a link is in: "Demo", "HLTV". */
function headingsOf(doc: Doc): (el: El) => string {
  // each cell with the cells of its row and its place among them, and the first row of each table
  const places = new Map<El, { row: El[]; at: number }>(), rows = new Map<El, El[]>(), tops = new Map<El, El[]>();
  const tableOf = (row: El): El | null => { let e = row.up; while (e && e.tag !== 'table') e = e.up; return e; };
  for (const c of doc.cells) if (c.up?.tag === 'tr') { const row = rows.get(c.up) ?? []; rows.set(c.up, row); places.set(c, { row, at: row.length }); row.push(c); }
  for (const [tr, row] of rows) { const table = tableOf(tr); if (table && row.length > 1 && !tops.has(table)) tops.set(table, row); }
  return (el) => {
    let cell: El | null = el;
    while (cell && cell.tag !== 'td' && cell.tag !== 'th') cell = cell.up;
    const place = cell ? places.get(cell) : undefined, table = cell?.up ? tableOf(cell.up) : null, top = table ? tops.get(table) : undefined;
    const head = place && place.row !== top ? top?.[place.at] : undefined;
    return head && head.to - head.from <= 40 ? plain(doc.text.slice(head.from, head.to)) : '';
  };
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
}

/** Movies, configs, maps, pictures, programs: files that say what they are. */
const OTHER_FILE = /\.(?:avi|wmv|mp4|mkv|mov|mpe?g|flv|webm|mp3|wav|cfg|bsp|wad|mdl|spr|amxx|sma|exe|msi|jpe?g|png|gif|bmp|pdf|txt|log|torrent)$/i;
/** Something below a page of demos: "/demos/rapid-vs-nexus", "/download/final". */
const BELOW_DEMOS = /(?:demos?|downloads?)\/[^/?#]{3,}/i;
/** Servers, maps and days to choose from: "/server/3", "/demos/map/5", "?page=server&id=3", and "/demos/2026-12-27" that is
 *  called "27.12.2026" or "December". */
const CHOICE = /(?:^|[/?&=_-])(?:servers?|maps?)(?=[/.=?&_-]|$)/i, ONE_CHOICE = /\/(?:servers?|srv|maps?|day|date|month|year)\/[^/?]+\/?$/i, DAY = /[/=]\d{4}-\d{1,2}(?:-\d{1,2})?\/?$/;
const isDay = (path: string, text: string): boolean => DAY.test(path) && wordsOf(text).every(isMonth);
/** What has a number at its beginning or its end, as site programs make addresses: "/69", "/match/69-rapid", "/90-week-1.html",
 *  "/week-1.90/", "/thread-69.html", and in the place of a question "?69-Rapid", "?/topic/69-rapid/". */
const NUMBERED = /^\/(?:[\w-]+\/){0,2}(?:\d+(?:[/-][\w-]*)?(?:\.html?)?|[\w-]+[-.,]\d+(?:\.\d+)?(?:\.html?)?)\/?$/;

/** Links that do not name a file, but seem to lead to a demo: "/match/69/demo/1", "download.php?id=5" on a page
 *  about demos. One for each row, unless it has several of the same kind. */
function likelyDemos(doc: Doc, links: PageLink[], here: URL, named: Found[], names: Names, judged: ReadonlySet<string>): Likely[] {
  const surely = speaks(unescapeUrl(here.pathname + here.search)) || !!(about(doc.title) & DEMO), page = surely || !!(about(doc.heads) & DEMO);
  const files = named.filter((n) => n.sure), taken = new Set(files.map((n) => groupOf(doc, n.el))), some = named.some((n) => n.grade > 1);
  // (a link that is called "Demos" is a page with them, like a forum of that name, unless every row has one)
  const lists = new Set(links.filter((l) => about(l.text) & SEVERAL).map((l) => l.url.href));
  // One forum of many is called "Demos", and one post of a blog is about recording them: a link that is only called so
  // counts when most rows have one, not when as many others have the same kind of link with another name.
  const called = new Map<string, Set<El | number>>(), others = new Map<string, Set<El | number>>();
  if (!page) {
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
  const matches = !!((about(unescapeUrl(here.pathname + here.search)) | about(doc.title) | about(doc.heads)) & MATCH);
  const best = new Map<El | number, Likely[]>(), byHref = new Set<string>();
  for (const l of links) {
    const { link, url, text } = l;
    const key = groupOf(doc, link.el);
    if (taken.has(key) || url.href === here.href || byHref.has(url.href) || judged.has(url.href) || (lists.size < 3 && lists.has(url.href)) || isFolder(l)) continue;
    // (every link of a page in "/demos/" has that word)
    const path = within(url, here) + unescapeUrl(url.search), says = `${text} ${link.title}`;
    const column = !!(about(headingOf(link.el)) & DEMO), words = column || !!(about(says) & DEMO), packed = PACKED_FILE.test(url.pathname) && (words || !/\/maps?\//i.test(path));
    // (what a site hands out for a match is its demo, also when nothing says so: "/pugs/99910/download", not its screenshots)
    const loads = !!((about(path) | about(says)) & LOADS) && /\d/.test(path) && !(about(path.replace(PACKED_FILE, '')) & OTHER) && !CHOICE.test(path);
    const match = loads && (matches || !!(about(path) & MATCH) || isMatch(text));
    // (a page for each demo below this one: "/demos/rapid-vs-nexus/" on "/demos/". Their rows have the map.)
    const below = demosHere && !url.search && url.pathname.startsWith(folder) && /^[^/]+\/?$/.test(url.pathname.slice(folder.length)) && (isNamed(text) || !!(about(says) & (DEMO | GET)));
    const address = speaks(path) || match || below;
    const gets = about(says) & GET ? 4 : packed || about(path) & GET ? 3 : 0;
    // (on a page about demos a match counts, too: "/match/69", "view.php?id=69" that is called "View" or by who played)
    // ("Winter Cup final (de_train)" is a title, "de_train" alone only chooses a map)
    const title = isNamed(withoutMaps(text)) || (isNamed(text) && /\p{L}{2}/u.test(withoutMaps(text))), onlyMap = !title && isNamed(text);
    const shows = (/[?&;][\w-]+=\d+(?:\.\d+)?(?:[&;]|$)/.test(url.search) || NUMBERED.test(url.search.replace(/^\?\/?/, '/'))) && (title || onlyMap || (about(text) & (SHOWS | UNKNOWN)) === SHOWS);
    const mark = gets && (page || address || words || DEMO_ENDING.test(doc.text.slice(Math.max(0, link.el.from - MAX_ROW), link.el.to + MAX_ROW))) ? gets
      : address ? 2 : words ? 1 : page && !some && (shows || NUMBERED.test(path)) && !CHOICE.test(path) ? 0 : -1;
    // ("?opponent=nexus&map=de_dust2", without any number)
    const isAskedByName = (): boolean => asked(url, here).some(([k, v]) => !!(about(v) & UNKNOWN) && !FILTER.test(k) && !SORTS.test(k) && names.at(l, `?${k}`));
    // (a map or a server alone chooses which demos are shown, and is no demo)
    if (mark < 0 || (url.pathname === here.pathname && asked(url, here).every(([k]) => FILTER.test(k) || SORTS.test(k))) || (!gets && !words && (ONE_CHOICE.test(path) || isDay(path, text))) || !(packed || below || /\d/.test(withoutMaps(path)) || BELOW_DEMOS.test(path) || speaks(folderOf(unescapeUrl(url.pathname))) || isAskedByName())) continue;
    if (OTHER_VERSION.test(`${path} ${text.slice(0, 40)}`) || (words && !column && !address && !page && oneOfMany(formOf(url))) || (packed && !surely && beginsLikeMap(lastPart(path)))) continue;
    const judgement = judge(l, here, names);
    // (somebody's page is no demo, but "/hltv/player/90" may be one)
    const person = !gets && !words && ofPerson(path);
    // ("Screenshots" is something else, but "Nexus logo Rapid vs Nexus" is a match with pictures in its link)
    if (judgement.verdict === 'command' || ((about(says) & (OTHER | DEMO)) === OTHER && !names.text(l)) || (person && !address)) continue;
    byHref.add(url.href);
    const grade = person ? 0 : gradeOf(judgement);
    // a row can link the demo, its match and its players: the best one counts, or several of the same kind
    // (a post of a blog has a date and speaks of demos, too)
    const rest = best.get(key), it: Likely = { el: link.el, url, mark, needsMap: !mark || person || TOPIC.test(path) || !(surely || (speaks(path) || (words && (page || !tells(text)))) && !packed), needsDate: !mark && onlyMap, grade };
    // (a doubtful or silent one is worse than any other, and of two that are as likely the clear one is better)
    const gain = rest ? Math.min(grade, 2) - Math.min(rest[0].grade, 2) || mark - rest[0].mark || grade - rest[0].grade : 1;
    if (!rest || gain > 0) best.set(key, [it]);
    // ("HLTV" and "POV" are two demos of one match, whatever their addresses look like)
    else if (!grade === !rest[0].grade && mark === rest[0].mark && (kindOf(it.url) === kindOf(rest[0].url) || (words && !!(about(doc.text.slice(rest[0].el.from, rest[0].el.to)) & DEMO)))) rest.push(it);
  }
  // Doubtful links count when there is hardly any other: they can also choose a player or a cup, or do something.
  const rows = [...best.values()], doubts = rows.filter((r) => !r[0].grade).length;
  if (doubts <= 2 * (rows.length - doubts + files.length)) for (const [k, r] of best) if (!r[0].grade) best.delete(k);
  // A link that only looks like all the others counts when hardly one says more. (Topics are of one form, whether their titles
  // have the word "demo" or not.)
  const all = [...best.values()].flat(), sure = all.filter((s) => s.mark > 0), forms = new Set(sure.map((s) => rowForm(s.url)));
  return all.filter((s) => s.mark > 0 || 5 * sure.length < all.length || forms.has(rowForm(s.url))).slice(0, MAX_DEMOS);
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
  const likely = likelyDemos(doc, links, here, byName, names, judged);
  // A link with a word that nobody knows and the name of the file ("?brisi=a.dem"), or a waste bin, loses against any better one of
  // its row, and one that does not say that it hands out the file against one that does.
  const best = new Map<El | number, Likely>();
  for (const l of likely) if (l.grade > 1) best.set(groupOf(doc, l.el), l);
  const named = byName.filter((n) => { const other = n.sure ? undefined : best.get(groupOf(doc, n.el)); return !other || (n.grade > 1 && (n.grade > 2 || (other.grade < 3 && other.mark < 3))); });
  let dayFirst: boolean | null | undefined;
  const dayOrder = () => (dayFirst === undefined ? dayFirst = dayIsFirst(doc.text) : dayFirst);

  /** Counts places in the text between two others. */
  const countIn = (places: number[]): ((from: number, to: number) => number) => {
    const spots = places.sort((a, b) => a - b), below = (at: number): number => { let a = 0, b = spots.length; while (a < b) { const m = (a + b) >> 1; if (spots[m] < at) a = m + 1; else b = m; } return a; };
    return (from, to) => below(to) - below(from);
  };
  const linksIn = countIn(doc.links.filter((l) => l.kind === 'link' && l.el.tag).map((l) => l.el.from));

  /** The demos of these links with all that is known about them. */
  const read = (some: { el: El; url: URL; file?: string; needsMap?: boolean; needsDate?: boolean; grade: number }[]): PageDemo[] => {
    const count = countIn(some.map((s) => s.el.from));
    // When most links of one form in one list have a map or a date in their row, so have the others, only that it cannot be read:
    // "Today", "dust2".
    const out: PageDemo[] = [], poor = new Map<PageDemo, { at: number; form: string; forms: Map<string, number> }>(), lists = new Map<El | null, Map<string, number>>(), first = new Map<string, number>(), last = new Map<string, number>();
    for (const { el, url, file, needsMap, needsDate, grade } of some) {
      const near = around(doc, el, count, linksIn), own = near.filter((n) => n.own);
      const inRow = file ? '' : own.map((n) => fileInText(n.text, false)).find(Boolean) ?? '';
      const name = withoutEnding(file || inRow), facts = factsOf(doc, el, name, !!name, near, dayOrder);
      const demo = { url: url.href, name: name || rowName(doc, el, url, near), file: !!name, ...facts, clear: grade > 2 }, lacks = !file && !inRow && !facts.map && (needsMap || !facts.date);
      // (in a forum a topic can be anything: it has to name two teams)
      if ((lacks && TOPIC.test(url.pathname + url.search) && !isMatch(plain(doc.text.slice(el.from, el.to)))) || (needsDate && !facts.date)) continue;
      const list = listOf(el, count), form = rowForm(url), forms = lists.get(list) ?? new Map<string, number>();
      lists.set(list, forms);
      forms.set(form, (forms.get(form) ?? 0) + (lacks ? -1 : 1));
      if (lacks) poor.set(demo, { at: el.from, form, forms }); else { if (!first.has(form)) first.set(form, el.from); last.set(form, el.from); }
      out.push(demo);
    }
    // (it is also in the list when it stands between two of them: old pages have a table for each demo, one inside the other)
    return out.filter((d) => { const p = poor.get(d); return !p || p.forms.get(p.form)! > 0 || (p.at > (first.get(p.form) ?? Infinity) && p.at < (last.get(p.form) ?? 0)); });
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
  const file = o.one ? fileOf(o.one, doc, links, here, names, demos, dayOrder) : null;
  return { demos, files, file, number, ...nextPage(all.filter((l) => !known.has(l.url.href)), here, number, demos.length, besideDemo, o.trusted ?? ''), pages, inside, about: speaks(endOf(here.pathname + here.search)) || !!((about(doc.title) | about(doc.heads)) & DEMO) };
}

/** Whether a demo cannot be the listed one: it began later than the list says, or days before that. (The clocks of a site and of
 *  its server can be some hours apart, and a post about a match is written after it.) */
function isOtherDay(listed: string, found: string): boolean {
  const hours = listed.length > 10 && found.length > 10, at = (s: string): number => Date.parse(hours ? `${s.replace(' ', 'T')}Z` : s.slice(0, 10)), later = (at(found) - at(listed)) / 3_600_000;
  return later > (hours ? 14 : 24) || later < -72;
}

/** The file of one demo on the page about it. The program goes on to it without another click, so its link has to be clear
 *  (links.ts): such a page can also have "Report", "Finish", or a box with the "Download" of another demo. */
function fileOf(one: NonNullable<ReadOptions['one']>, doc: Doc, links: PageLink[], here: URL, names: Names, demos: PageDemo[], dayOrder: () => boolean | null): DemoPage['file'] {
  const numbersOf = (u: string): string[] => u.replace(/^\w+:\/\/[^/]*/, '').match(/\d+/g) ?? [];
  const byName = demos.find((d) => d.clear && one.file && d.file && d.name.toLowerCase() === one.name.toLowerCase());
  if (byName) return { url: byName.url, sure: true };
  // (many sites answer a dead link with their front page or with "deleted", and show their newest demo there)
  const front = /^\/(?:index\.\w+)?$/i.test(here.pathname) && !here.search, astray = here.href === one.page || front || /\.(?:dem|zip|gz|rar|7z|bz2)$/i.test(new URL(one.url).pathname);

  // Every link that hands out something: "Download", "Demo (25 MB)", and what is attached to a topic, by the name of its file.
  const hands = new Map<string, { l: PageLink; attached: string }>();
  for (const l of links) {
    const { url, link, text } = l, says = `${text} ${link.title}`, where = unescapeUrl(url.pathname + url.search);
    if (url.href === here.href || url.href === one.page || hands.has(url.href) || OTHER_FILE.test(url.pathname) || /\/maps?\//i.test(url.pathname) || about(says) & SEVERAL) continue;
    const isFile = (s: string): boolean => s.length < 200 && (DEMO_FILE.test(s) || PACKED_FILE.test(s)), itself = [link.download, unescapeUrl(url.pathname)].map(lastPart).find(isFile);
    const attached = itself ?? [text, link.title, ...url.searchParams.values()].map((s) => lastPart(s.trim())).find(isFile) ?? '';
    const isHand = !tells(says) && !!((about(says) & (LOADS | DEMO)) | (about(where) & (LOADS | GET))) && (/\d/.test(where) || BELOW_DEMOS.test(where));
    if ((attached ? beginsLikeMap(attached) : !isHand) || !judge(l, here, names, attached, !!itself).clear) continue;
    hands.set(url.href, { l, attached });
  }
  // The one with the number of the match, or with the title in its address. (Not a number that the list has as well: the
  // category, the server.)
  const ofList = new Set(numbersOf(one.page)), numbers = new Set([one.url, here.href].flatMap(numbersOf).filter((n) => !ofList.has(n)));
  const title = numbers.size ? '' : unescapeUrl(here.pathname).replace(/\.\w{2,5}$/, '').split('/').filter(Boolean).at(-1) ?? '';
  const its = [...hands.keys()].filter((u) => numbersOf(u).some((n) => numbers.has(n)) || (title.length > 4 && unescapeUrl(new URL(u).pathname).includes(`/${title}/`)));
  if (its.length === 1 && !astray) return { url: its[0], sure: true };
  if (astray) return null;
  const fits = (d: { map: string; date: string }): boolean => (!one.map || !d.map || one.map === d.map) && !isOtherDay(one.date, d.date);
  // The only demo there, or the only one of several with this map and this day.
  const same = demos.filter((d) => d.clear && (demos.length === 1 ? fits(d) : !!d.map && !!d.date && d.map === one.map && d.date.slice(0, 10) === one.date.slice(0, 10)));
  if (same.length === 1) return { url: same[0].url, sure: false };
  // The only file that is attached.
  const files = [...hands].filter(([, h]) => h.attached), attached = files.filter(([, h]) => fits({ map: mapInName(withoutEnding(h.attached)), date: dateInName(withoutEnding(h.attached)) }));
  if (files.length === 1) return attached.length ? { url: files[0][0], sure: false } : null;
  // The only "Download", when it follows the map and the day of the demo and no heading stands between them.
  const text = doc.text.slice(0, MAX_ONE).toLowerCase(), day = one.date.slice(0, 10);
  if (hands.size !== 1 || demos.length || !(one.map || day) || (one.map && !text.includes(one.map)) || (day && ![...datesInText(plain(text), dayOrder), ...timesIn(doc, 0, text.length)].some((d) => d.startsWith(day)))) return null;
  const [[url, { l }]] = [...hands], told = one.map ? text.indexOf(one.map) : 0, at = l.link.el.from;
  return at > told && at - told < 1_500 && !doc.headsAt.some((h) => h > told && h < at) ? { url, sure: false } : null;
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
  // (a "2" in the row of a demo is about that demo, a "Next" is not)
  const isPage = (l: PageLink, word = false): boolean => { const p = how(l); return !p.acts && !p.strange && (p.page || (byPath(l.url) && (word || !beside(l)) && !p.steps.length)); };
  const isAhead = (l: PageLink): boolean => { const p = how(l); return !p.acts && !p.strange && p.steps.some((s) => isOffset(s.key, s.by, count)); };
  const again = (l: PageLink): boolean => (l.url.pathname === here.pathname && l.url.search !== here.search) || byPath(l.url) || how(l).page;
  const said = (l: PageLink): string => [l.text, l.link.title].map((s) => (s.length > 40 ? '' : bare(s))).find((s) => NEXT.test(s)) ?? '';
  const digits = (s: string): string => (s.length > 40 ? '' : bare(s).replace(new RegExp(`^${PAGE_WORD} (?=\\d+$)`, 'i'), '')), says = (l: PageLink, n: number): boolean => digits(l.text) === String(n);
  // "Next page" and "Older posts" leave no doubt. "Next" can be the next map, and "Weiter" can go on with a recording.
  const plainly = (l: PageLink): boolean => / \D*$/.test(said(l)) && !how(l).acts, next = (l: PageLink): boolean => !!said(l) && (isPage(l, true) || isAhead(l));
  // "2" leads to the second page when it is called "Page 2", also in its address, when "2" goes on by 25 and "3" by 50, or when
  // "1" stands right before it and is this very page. (The numbers of servers and days do none of that.)
  const called = (l: PageLink): boolean => new RegExp(`^${PAGE_WORD} ${number + 1}$`, 'i').test(bare(l.text));
  const behind = new Set(all.filter((_, i) => i > 0 && all[i - 1].url.href === here.href && says(all[i - 1], number)));
  const evenly = (l: PageLink): boolean => {
    const after = mine.find((m) => says(m, number + 2) && m.url.pathname === l.url.pathname), steps = how(l).steps;
    return after ? steps.some((s) => s.by > 1 && (s.by > 4 || s.by === count) && how(after).steps.some((t) => t.key === s.key && t.by === 2 * s.by))
      : steps.some((s) => (number > 1 && s.by > 1 && s.from === (number - 1) * s.by) || (isOffset(s.key, s.by, count) && !(s.by !== count && /^(?:start|begin|first)$/i.test(s.key))));
  };
  const counts = (l: PageLink): boolean => says(l, number + 1) && !how(l).acts && (l.url.pathname === here.pathname || byPath(l.url) || !l.url.search)
    && (isPage(l) || called(l) || (!beside(l) && (evenly(l) || (behind.has(l) && !how(l).steps.some((s) => FILTER.test(s.key))))));
  const hit = mine.find((l) => /(?:^|\s)next(?:\s|$)/i.test(l.link.rel) && !how(l).acts) ?? mine.find((l) => plainly(l) && again(l)) ?? mine.find(next) ?? mine.find((l) => /(?:^|[\s_-])next(?:[\s_-]|$)/i.test(l.link.cls) && (isPage(l) || isAhead(l)))
    ?? mine.find(counts) ?? mine.find((l) => MORE.test(l.text.length > 40 ? '' : bare(l.text)) && (isPage(l) || isAhead(l))) ?? mine.find((l) => /^[\u203a\u2192>]$/.test(l.text) && (isPage(l) || isAhead(l))) ?? mine.find(plainly)
    ?? mine.find((l) => /^(?:\u00bb|>>)$/.test(l.text) && (isPage(l) || isAhead(l)))
    // (whatever it says, in whatever language: "/page/2/" and "?paged=2" are the page behind this one)
    ?? mine.find((l) => isPage(l) && (how(l).next || (byPath(l.url) && Number(/(\d+)\D*$/.exec(l.url.pathname)?.[1]) === number + 1)));
  if (hit) return { next: hit.url.href, maybe: null };
  // One that the program does not dare to open by itself: "2" with "?nr=2", "Next" with "?s=2".
  const doubt = mine.find((l) => {
    const p = how(l), steps = p.steps.filter((s) => s.by > 0);
    return !p.acts && !beside(l) && l.url.pathname === here.pathname && (says(l, number + 1) || !!said(l)) && steps.length === 1 && mayCount(steps[0].key) && !FILTER.test(steps[0].key);
  });
  return { next: null, maybe: doubt ? { name: bare(doubt.text) || doubt.link.title, url: doubt.url.href, key: how(doubt).steps.find((s) => s.by > 0)!.key } : null };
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
