// Finds the demos on a page of any web site: the links to demo files, each with what the page says about
// it, and the link to the next page of the list. It knows no site by name. It goes by the names of files,
// by the words of a link, and by what stands around it.
// What a link does is in links.ts.
import { beginsLikeMap, dateInName, dateOfTime, datesInText, dayIsFirst, isMap, mapInHltvName, mapInName, mapsInText, oneMap, sizeInText, withoutMaps } from './facts.ts';
import { decodeEntities, type Doc, type El, type Link, plain, queryEncoder, readDoc } from './html.ts';
import { asked, asksOf, countsSomethingElse, doesSomething, endOf, folderOf, formOf, isNamed, judge, kindOf, mayBePage, namesOn, numberOf, type Names, pageFolder, PAGE_LINK, type PageLink, unescapeUrl, within } from './links.ts';
import { about, DEMO, DOES, GET, LISTS, LOADS, MATCH, OTHER, SHOWS, speaks, UNKNOWN, wordsOf } from './words.ts';

export interface PageDemo {
  url: string;
  /** The name of the file without its ending, or what its row says when nothing names the file. */
  name: string;
  /** The name is the one of the file. */
  file: boolean;
  map: string;
  date: string;
  size: number;
}

export interface OtherPage {
  /** What the link says. */
  name: string;
  url: string;
  /** Its name or its address speaks of demos. */
  likely: boolean;
}

export interface DemoPage {
  demos: PageDemo[];
  /** The links lead to files. False: they may lead to something about them, such as a match page. */
  files: boolean;
  /** The next page of the list, and which one this is. */
  next: string | null;
  number: number;
  /** The other pages of the site that it links to, the likeliest to have the demos first. */
  pages: OtherPage[];
  /** What a web browser shows inside it, or goes on to from it. */
  inside: string[];
  /** It calls itself a page of demos. */
  about: boolean;
}

const MAX_DEMOS = 20_000;
/** So much of the text on each side of a link is looked at, and so much is still one card. */
const MAX_ROW = 600;
const MAX_CARD = 400;
const MAX_ADDRESS = 2_000;
/** Nobody makes links that ask for more things than this, nor a page with so many letters in the addresses of its links. */
const MAX_QUESTIONS = 40;
const MAX_LETTERS = 16 * 1024 * 1024;

// ------------------------------------------------------------------ words and names

const EMPTY_WORDS = new Set('it click here watch view show open link zip rar dem mb kb my the full match'.split(' '));
/** Whether a text says something about the demo: "Red vs Blue", but not "Download demo 1". */
const tells = (s: string): boolean => (s.toLowerCase().match(/[\p{L}\d]+/gu) ?? []).some((w) => !EMPTY_WORDS.has(w) && !(about(w) & (DEMO | GET)) && !/^\d+$/.test(w));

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
  return { url: url.href, name, file: !!hit, map: mapInName(name), date: dateInName(name), size: 0 };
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

/** The line, the card and the row that a link stands in, the smallest first. `count`: how many demos are in
 *  a part of the text. */
function around(doc: Doc, el: El, count: (from: number, to: number) => number): Near[] {
  const after = doc.text.slice(el.to, el.to + MAX_ROW), end = after.indexOf('\n');
  let listing = false, card = el;
  for (let e: El | null = el; e; e = e.up) if (e.tag === 'pre') listing = true;
  while (card.up && !WIDE.has(card.up.tag) && card.up.to - card.up.from <= MAX_CARD && count(card.up.from, card.up.to) <= 1) card = card.up;
  const row = rowOf(el), spans = [
    { from: lineStart(doc, el), to: el.to + (end < 0 ? after.length : end), line: true, listing },
    { from: card.from, to: card.to, line: false, listing: false },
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
  /** It is called by a word that nobody knows, and that stands in its address, too. */
  doubtful: boolean;
}

/** Two links with the same file name lead to two demos when they are files in two folders, or when they ask for two
 *  different things in the same way ("server=public", "server=mix"). Else the second one is just another link to the
 *  same demo ("a=get", "a=view"). */
function sameDemo(a: Found, b: Found): boolean {
  if (!a.rank || !b.rank) return true;
  if (a.path === b.path) return a.asks !== b.asks;
  return (a.rank < 2 || b.rank < 2) && a.path.replace(/\d+/g, '#') !== b.path.replace(/\d+/g, '#');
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
    const verdict = judge(l, here, names, hit.file, hit.by === 'attribute' || hit.by === 'path');
    if (verdict === 'command') continue;
    // (where the file is only asked for, nothing may speak of a demo: "?xyz=a.dem" that is called "Xyz", and links for sharing)
    const other = (s: string): string => s.split(hit.file).join(' ').split(withoutEnding(hit.file)).join(' '), gets = about(other(`${path} ${url.search ? [...url.searchParams].flat().join(' ') : ''} ${says}`)) & (DEMO | GET);
    const silent = hit.by !== 'attribute' && hit.by !== 'path' && !gets && !!(about(other(says)) & UNKNOWN) && !names.text(l);
    if (silent && hit.by === 'an address in the query') continue;
    const doubtful = silent || verdict === 'doubtful', rank = doubtful ? 0 : hit.by === 'attribute' ? 3 : hit.by === 'path' ? 2 : hit.by === 'an address in the query' ? 0 : hit.by !== 'query' || gets ? 1 : 0;
    const it: Found = { el: link.el, url, file: hit.file, rank, path: url.origin + url.pathname, asks: asksOf(url), doubtful };
    const key = hit.file.toLowerCase(), others = byName.get(key) ?? { demos: [], byHref: new Map<string, Found>() };
    byName.set(key, others);
    // (hundreds of files with one name: they are compared by their address alone)
    // ("Get" and "Hide" for one file, "/get/a.dem" and "/hide/a.dem", in one row)
    const beside = (o: Found): boolean => o.doubtful !== it.doubtful && groupOf(doc, o.el) === groupOf(doc, it.el);
    const same = others.byHref.get(url.href) ?? (others.demos.length < 200 ? others.demos.find((o) => sameDemo(o, it) || beside(o)) : undefined);
    others.byHref.set(url.href, same ?? it);
    if (same) { if (Number(it.doubtful) < Number(same.doubtful) || (it.doubtful === same.doubtful && it.rank > same.rank)) Object.assign(same, it); continue; }
    others.demos.push(it);
    all.push(it);
  }
  const doubts = all.filter((d) => d.doubtful).length;
  return doubts <= 2 * (all.length - doubts) ? all.filter((d) => !d.doubtful) : all;
}

/** What belongs together: a row, a card, or the line that begins at this place. */
function groupOf(doc: Doc, el: El): El | number {
  const row = rowOf(el);
  if (row && row.to - row.from <= MAX_ROW) return row;
  let card = el;
  while (card.up && !WIDE.has(card.up.tag) && card.up.to - card.up.from <= MAX_CARD) card = card.up;
  return card === el ? lineStart(doc, el) : card;
}

interface Likely {
  el: El;
  url: URL;
  mark: number;
  /** Its row must name a map: a date alone is no sign, because news and topics have one too. */
  needsMap: boolean;
  doubtful: boolean;
}

/** Servers, maps and days to choose from: "/server/3", "/demos/map/5", "?page=server&id=3", "/demos/2026-12-27". */
const CHOICE = /(?:^|[/?&=_-])(?:servers?|maps?)(?=[/.=?&_-]|$)/i, ONE_CHOICE = /\/(?:servers?|srv|maps?|day|date|month|year)\/[^/?]+\/?$|[/=]\d{4}-\d{1,2}(?:-\d{1,2})?\/?$/i;
/** What has a number at its beginning or its end, as site programs make addresses: "/69", "/match/69-rapid", "/90-week-1.html", "/week-1.90/". */
const NUMBERED = /^\/(?:[\w-]+\/){0,2}(?:\d+(?:[/-][\w-]*)?(?:\.html?)?|[\w-]+\.\d+)\/?$/;

/** Links that do not name a file, but seem to lead to a demo: "/match/69/demo/1", "download.php?id=5" on a page
 *  about demos. One for each row, unless it has several of the same kind. */
function likelyDemos(doc: Doc, links: PageLink[], here: URL, named: Found[], names: Names, judged: ReadonlySet<string>): Likely[] {
  const surely = speaks(unescapeUrl(here.pathname + here.search)) || !!(about(doc.title) & DEMO), page = surely || !!(about(doc.heads) & DEMO);
  const taken = new Set(named.map((n) => groupOf(doc, n.el)));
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
  const folder = pageFolder(here), demosHere = speaks(unescapeUrl(folder));
  const best = new Map<El | number, Likely[]>(), byHref = new Set<string>();
  for (const l of links) {
    const { link, url, text } = l;
    const key = groupOf(doc, link.el);
    if (taken.has(key) || url.href === here.href || byHref.has(url.href) || judged.has(url.href)) continue;
    // (every link of a page in "/demos/" has that word)
    const path = within(url, here) + unescapeUrl(url.search), says = `${text} ${link.title}`;
    const words = !!(about(says) & DEMO), packed = PACKED_FILE.test(url.pathname) && (words || !/\/maps?\//i.test(path));
    // (what a site hands out for a match is its demo, also when nothing says so: "/pugs/99910/download", not its screenshots)
    const match = !!(about(path) & MATCH) && /\d/.test(path) && !!((about(path) | about(says)) & LOADS) && !(about(path.replace(PACKED_FILE, '')) & (UNKNOWN | OTHER)) && !tells(says);
    // (a page for each demo below this one: "/demos/rapid-vs-nexus/" on "/demos/". Their rows have the map.)
    const below = demosHere && !url.search && url.pathname.startsWith(folder) && /^[^/]+\/?$/.test(url.pathname.slice(folder.length)) && (isNamed(text) || !!(about(says) & (DEMO | GET)));
    const address = speaks(path) || match || below;
    const gets = about(says) & GET ? 4 : packed || about(path) & GET ? 3 : 0;
    // (on a page about demos a match counts, too: "/match/69", "view.php?id=69" that is called "View" or by who played)
    const shows = /[?&;][\w-]+=\d+(?:[&;]|$)/.test(url.search) && (isNamed(withoutMaps(text)) || (about(text) & (SHOWS | UNKNOWN)) === SHOWS);
    const mark = gets && (page || address || words || DEMO_ENDING.test(doc.text.slice(Math.max(0, link.el.from - MAX_ROW), link.el.to + MAX_ROW))) ? gets
      : address ? 2 : words ? 1 : page && !named.length && (shows || NUMBERED.test(path)) && !CHOICE.test(path) ? 0 : -1;
    // (a map or a server alone chooses which demos are shown, and is no demo)
    if (mark < 0 || (url.pathname === here.pathname && asked(url, here).every(([k]) => FILTER.test(k))) || (!gets && !words && ONE_CHOICE.test(path)) || !(packed || below || /\d/.test(withoutMaps(path)) || /(?:demos?|downloads?)\/[^/?#]{3,}/i.test(path))) continue;
    if (OTHER_VERSION.test(`${path} ${text.slice(0, 40)}`) || (words && !address && !page && oneOfMany(formOf(url))) || (packed && !surely && beginsLikeMap(lastPart(path)))) continue;
    const verdict = judge(l, here, names);
    // (somebody's page is no demo, but "/hltv/player/90" may be one)
    const person = !gets && !words && ofPerson(path);
    if (verdict === 'command' || (about(says) & (OTHER | DEMO)) === OTHER || (person && !address)) continue;
    byHref.add(url.href);
    const doubtful = person || verdict === 'doubtful';
    // a row can link the demo, its match and its players: the best one counts, or several of the same kind
    // (a post of a blog has a date and speaks of demos, too)
    const rest = best.get(key), it: Likely = { el: link.el, url, mark, needsMap: !mark || person || TOPIC.test(path) || !(surely || (speaks(path) || (words && (page || !tells(text)))) && !packed), doubtful };
    if (!rest || (rest[0].doubtful && !doubtful) || (rest[0].doubtful === doubtful && mark > rest[0].mark)) best.set(key, [it]);
    else if (rest[0].doubtful === doubtful && mark === rest[0].mark && kindOf(it.url) === kindOf(rest[0].url)) rest.push(it);
  }
  // Doubtful links count when there is hardly any other: they can also choose a player or a cup, or do something.
  const rows = [...best.values()], doubts = rows.filter((r) => r[0].doubtful).length;
  if (doubts <= 2 * (rows.length - doubts + named.length)) for (const [k, r] of best) if (r[0].doubtful) best.delete(k);
  const all = [...best.values()].flat(), sure = all.some((s) => s.mark > 0);
  return all.filter((s) => s.mark > 0 || !sure).slice(0, MAX_DEMOS);
}

export interface ReadOptions {
  /** Which page of the list it is, when that is known. */
  number?: number;
  /** How the page is encoded, when that is not UTF-8. */
  charset?: string;
}

export function readDemoPage(html: string, address: string, o: ReadOptions = {}): DemoPage {
  // (every link would carry a page's endless address along)
  if (address.length > MAX_ADDRESS) return { demos: [], files: false, next: null, number: 1, pages: [], inside: [], about: false };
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

  const names = namesOn(links, (l) => groupOf(doc, l.link.el)), judged = new Set<string>(), named = namedDemos(doc, links, here, names, judged);
  const likely = likelyDemos(doc, links, here, named, names, judged);
  let dayFirst: boolean | null | undefined;
  const day = () => (dayFirst === undefined ? dayFirst = dayIsFirst(doc.text) : dayFirst);

  /** The demos of these links with all that is known about them. */
  const read = (some: { el: El; url: URL; file?: string; needsMap?: boolean }[]): PageDemo[] => {
    const spots = some.map((s) => s.el.from).sort((a, b) => a - b);
    const below = (at: number): number => { let a = 0, b = spots.length; while (a < b) { const m = (a + b) >> 1; if (spots[m] < at) a = m + 1; else b = m; } return a; };
    const count = (from: number, to: number): number => below(to) - below(from);
    const out: PageDemo[] = [];
    for (const { el, url, file, needsMap } of some) {
      const near = around(doc, el, count), own = near.filter((n) => n.own);
      const inRow = file ? '' : own.map((n) => fileInText(n.text, false)).find(Boolean) ?? '';
      const name = withoutEnding(file || inRow), facts = factsOf(doc, el, name, !!name, near, day);
      if (!file && !inRow && !facts.map && (needsMap || !facts.date)) continue;
      out.push({ url: url.href, name: name || rowName(doc, el, url, near), file: !!name, ...facts });
    }
    return out;
  };

  let demos = read(named), files = named.some((n) => n.rank > 0);
  const guessed = likely.length > 2 * named.length ? read(likely) : [];
  if (guessed.length > 2 * demos.length) { demos = [...demos, ...guessed]; files = false; }
  if (!demos.length || (demos.length === named.length && named.every((n) => n.doubtful))) {
    const said = inScripts(html, address, new Set(all.map((l) => l.url.href)));
    if (said.length) { demos = said; files = true; }
  }

  const known = new Set(demos.map((d) => d.url)), number = o.number ?? numberOf(here), others = all.filter(({ url }) => url.href !== here.href);
  // A link with a number or a question that stands beside a demo in its row is about that demo, and it can be the one
  // that deletes it.
  const rows = new Set([...named, ...likely].filter((n) => known.has(n.url.href)).map((n) => groupOf(doc, n.el)));
  const besideDemo = ({ link, url }: PageLink): boolean => (!!url.search || /\d/.test(url.pathname)) && rows.has(groupOf(doc, link.el));
  const inside = [...new Set(others.filter((l) => l.link.kind !== 'link' && sameSite(l.url, here)).map((l) => l.url.href))].slice(0, MAX_INSIDE);
  const pages = otherPages(others.filter((l) => !known.has(l.url.href) && !besideDemo(l)), here, /^\s*index of\b/i.test(doc.title));
  return { demos, files, number, next: nextPage(others.filter((l) => !known.has(l.url.href) && mayBePage(l, here, besideDemo(l))), here, number), pages, inside, about: speaks(endOf(here.pathname + here.search)) || !!((about(doc.title) | about(doc.heads)) & DEMO) };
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
    if (!/^https?:$/.test(url.protocol) || !DEMO_FILE.test(file) || links.has(url.href) || judge({ link: NO_LINK, url, text: '' }, here, NO_NAMES, file, true) === 'command') continue;
    if (!demos.has(url.href)) demos.set(url.href, { url: url.href, name, file: true, map: mapInName(name), date: dateInName(name), size: 0 });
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

function nextPage(links: PageLink[], here: URL, number: number): string | null {
  // ("next topic" is another list)
  const mine = links.filter(({ link, url }) => link.kind === 'link' && sameSite(url, here) && !/prev_next=/.test(url.search));
  const folder = here.pathname.endsWith('/') ? here.pathname : `${here.pathname}/`, stem = (u: URL): string => u.pathname.replace(/[-_.,:]?\d+/g, '');
  // the same page with another number, or with another question
  const paged = (url: URL): boolean => PAGE_LINK.test(url.pathname + url.search) || (url.pathname.startsWith(folder) && /^\d+\/?$/.test(url.pathname.slice(folder.length)))
    || (/\d/.test(url.pathname) && url.pathname !== here.pathname && stem(url) === stem(here));
  const same = (url: URL): boolean => url.pathname === here.pathname && url.search !== here.search, again = (url: URL): boolean => paged(url) || same(url);
  const short = (s: string): string => (s.length > 40 ? '' : s), word = (l: (typeof mine)[number]): boolean => NEXT.test(bare(short(l.text))) || NEXT.test(bare(short(l.link.title)));
  // "2" leads to the second page when it is this page with another number: not a vote, not the two demos on a map
  const numbered = (url: URL): boolean => [...url.searchParams].some(([k, v]) => /^\d+(?:\.\d+)?$/.test(v) && here.searchParams.get(k) !== v);
  const digits = (s: string): string => bare(short(s)).replace(new RegExp(`^${PAGE_WORD} (?=\\d+$)`, 'i'), '');
  const first = mine.filter((l) => digits(l.text) === String(number)).map((l) => l.url);
  const counts = (l: (typeof mine)[number]): boolean => digits(l.text) === String(number + 1) && (same(l.url) ? numbered(l.url) : paged(l.url) && (stem(l.url) === stem(here) || !l.url.search)) && !countsSomethingElse(l.url, here, number, first);
  const hit = mine.find((l) => /(?:^|\s)next(?:\s|$)/i.test(l.link.rel)) ?? mine.find((l) => again(l.url) && word(l)) ?? mine.find((l) => paged(l.url) && /(?:^|[\s_-])next(?:[\s_-]|$)/i.test(l.link.cls))
    ?? mine.find(counts) ?? mine.find((l) => paged(l.url) && MORE.test(bare(short(l.text)))) ?? mine.find((l) => again(l.url) && /^[›→>]$/.test(l.text)) ?? mine.find(word) ?? mine.find((l) => again(l.url) && /^(?:»|>>)$/.test(l.text));
  return hit?.url.href ?? null;
}

const NO_PAGE = /\.(?:css|js|png|jpe?g|gif|ico|svg|webp|xml|rss|json|pdf|exe|msi|dem|mp4|avi|mp3|wav|zip|rar|7z|gz|bz2|bsp|wad)$/i;
/** So many pages are offered, and so many are read that belong to a page: old sites are made of frames. */
const MAX_PAGES = 40;
const MAX_INSIDE = 4;

/** The other pages of the site: a person picks the one that has the demos. The likeliest come first, but none is left out
 *  because the program does not know its words. `listing`: this page is the listing of a folder, where the last one is the newest. */
function otherPages(links: PageLink[], here: URL, listing: boolean): OtherPage[] {
  const found = new Map<string, OtherPage & { mark: number }>(), folder = pageFolder(here);
  for (const l of links) {
    const { link, url } = l, again = url.host === here.host && url.pathname === here.pathname;
    if (link.kind !== 'link' || !sameSite(url, here) || NO_PAGE.test(url.pathname) || found.size >= 1_000) continue;
    const parts = within(url, here).split('/').filter(Boolean), asks = asked(url, here);
    const name = (/[\p{L}\d]/u.test(l.text) ? l.text : link.title || unescapeUrl(url.pathname).split('/').filter(Boolean).at(-1) || '').slice(0, 80);
    // not a command, not this page in another order, and not its page 2
    if (!name || doesSomething(l, here)) continue;
    const text = about(name), numbers = (s: string): boolean => PAGE_LINK.test(s) && !(text & (DEMO | LISTS));
    if (again && (/^\?C=[NMSD]\b/.test(url.search) || asks.every(([k]) => /^(?:sort|order|dir|by)/i.test(k)) || (/^\W*\d{1,4}\W*$/.test(name) && PAGE_LINK.test(url.search)) || asks.every(([k, v]) => numbers(`?${k}=${v}`)))) continue;
    const address = about([url.hostname === here.hostname ? '' : url.hostname, ...parts, ...asks.map(([k, v]) => v || k)].join(' ')), below = again || (url.pathname.startsWith(folder) && folder.length > 1);
    const mark = about(wordsOf(name)[0] ?? '') & DOES || ofPerson(`/${parts.join('/')}`) ? 0 : text & DEMO ? 4 : address & DEMO ? 3 : (text | address) & LISTS ? 2 : below ? 1 : 0;
    const known = found.get(url.href);
    if (!known || mark > known.mark) found.set(url.href, { name, url: url.href, likely: mark > 2, mark });
  }
  const all = [...found.values()];
  if (listing) all.reverse();
  return all.sort((a, b) => b.mark - a.mark).slice(0, MAX_PAGES).map(({ name, url, likely }) => ({ name, url, likely }));
}
