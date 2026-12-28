// Finds the demos on a page of any web site: the links to demo files, each with what the page says about
// it, and the link to the next page of the list. It knows no site by name. It goes by the names of files,
// by the words of a link, and by what stands around it.
import { beginsLikeMap, dateInName, dateOfTime, datesInText, dayIsFirst, isMap, mapInHltvName, mapInName, mapsInText, oneMap, sizeInText } from './facts.ts';
import { decodeEntities, type Doc, type El, type Link, plain, queryEncoder, readDoc } from './html.ts';
import { about, ACTS, DEMO, GET, LISTS, LOADS, NUMBER, speaks, UNKNOWN } from './words.ts';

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

export interface DemoPage {
  demos: PageDemo[];
  /** The links lead to files. False: they may lead to something about them, such as a match page. */
  files: boolean;
  /** The next page of the list, and which one this is. */
  next: string | null;
  number: number;
  /** Other pages of the site that may have the demos, the likeliest first. */
  near: string[];
}

const MAX_DEMOS = 20_000;
/** So much of the text on each side of a link is looked at, and so much is still one card. */
const MAX_ROW = 600;
const MAX_CARD = 400;
const MAX_ADDRESS = 2_000;
/** Nobody makes links that ask for more things than this. */
const MAX_QUESTIONS = 40;

// ------------------------------------------------------------------ words and names

const EMPTY_WORDS = new Set('it click here watch view show open link zip rar dem mb kb my the full match'.split(' '));
/** Whether a text says something about the demo: "Red vs Blue", but not "Download demo 1". */
const tells = (s: string): boolean => (s.toLowerCase().match(/[\p{L}\d]+/gu) ?? []).some((w) => !EMPTY_WORDS.has(w) && !(about(w) & (DEMO | GET)) && !/^\d+$/.test(w));

/** Whether a part of a link says that it does something: "delete", "Stop HLTV", "Usuń demo". (In a name such a word means
 *  nothing: "Kill Squad vs Rapid".) */
const acts = (part: string): boolean => (about(part) & (ACTS | UNKNOWN)) === ACTS;
/** Another version of a page, as wikis have them. */
const OTHER_VERSION = /[?&;](?:oldid|diff|printable)=|action=history|(?:^|[^a-z])(?:permalink|permanent link)(?:[^a-z]|$)/i;
/** Questions that are another one at every visit. */
export const PASSING = /^(?:sid|phpsessid|session_?id|_?wpnonce|nonce|token)$/i;
/** Names of questions that say nothing by themselves: it is the answer that counts. */
const PLAIN_KEY = /^(?:[a-z]|[a-z]id|offset|limit|start|start_?from|per_?page|per|step|count|do|act|action|op|opt|option|com|task|cmd|func|item_?id|mod|module?|set|go|inc|content|plugin|app|controller|method|display|layout|site|area|tab|node|load|order(?:_?(?:by|dir))?|ordering|direction)$/i;

const PACKED = '(?:zip|gz|rar|7z|bz2|xz)';
// (WordPress makes "a.dem_.zip" of "a.dem.zip")
const DEMO_ENDING = new RegExp(`\\.dem(?:_?\\.${PACKED})?(?![\\w.])`, 'i');
const DEMO_FILE = new RegExp(`\\.dem(?:_?\\.${PACKED})?$`, 'i');
const PACKED_FILE = new RegExp(`\\.${PACKED}$`, 'i');
const ENDING = new RegExp(`(?:\\.dem_?)?(?:\\.${PACKED})?$`, 'i');

const withoutEnding = (file: string): string => file.replace(ENDING, '') || file;
const lastPart = (s: string): string => s.split(/[\\/]/).pop() ?? '';
function unescapeUrl(s: string): string { if (!s.includes('%') && !s.includes('+')) return s; try { return decodeURIComponent(s.replace(/\+/g, ' ')); } catch { return s; } }
/** A path without its last part. */
const folderOf = (path: string): string => path.slice(0, path.lastIndexOf('/', path.length - 2) + 1);
/** The folder that a page is in: "/demos/" for "/demos/" and for "/demos/index.php". */
const pageFolder = (here: URL): string => here.pathname.slice(0, here.pathname.lastIndexOf('/') + 1);
/** What a link asks for that this page did not. (A link is looked at several times.) */
const questions = new WeakMap<URL, [string, string][]>();
function asked(url: URL, here: URL): [string, string][] {
  if (!url.search) return [];
  let list = questions.get(url);
  if (!list) questions.set(url, list = [...url.searchParams].filter(([k, v]) => here.searchParams.get(k) !== v && !PASSING.test(k)));
  return list;
}
/** The path of a link without the folder that this page is in. */
const within = (url: URL, here: URL): string => { const f = pageFolder(here); return unescapeUrl(f.length > 1 && url.pathname.startsWith(f) ? url.pathname.slice(f.length - 1) : url.pathname); };

/** Whether a link says that it does something to a demo instead of handing it out. `file`: the name of the demo in it. */
function doesSomething(url: URL, says: string, here: URL, file = ''): boolean {
  const own = (s: string): string => (file ? s.split(file).join(' ') : s);
  return acts(own(says)) || own(within(url, here)).split('/').some(acts) || asked(url, here).some(([k, v]) => acts(k) || acts(own(v)));
}

/** Whether a link has a word that nobody knows where one can stand that does something: "/demo/17/skasuj",
 *  "?a=skasuj&id=17", "?skasuj=17". */
function isStrange(url: URL, here: URL, file = ''): boolean {
  const own = (s: string): string => (file ? s.split(file).join(' ') : s).trim(), parts = own(within(url, here)).split('/').filter(Boolean);
  const strange = (word: string): boolean => /^\p{L}+$/u.test(word) && !!(about(word) & UNKNOWN);
  return (parts.length > 1 && /^\d+$/.test(parts.at(-2)!) && strange(parts.at(-1)!))
    || asked(url, here).some(([k, v]) => strange(own(v)) || (!!(about(k) & UNKNOWN) && !(about(k) & (GET | DEMO)) && !PLAIN_KEY.test(k) && (!own(v) || /^\d+$/.test(own(v)))));
}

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
  const path = url.pathname.split('/').slice(-4).reverse().map(unescapeUrl);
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
    // the first day in the line of a link is its own; a card or a row with several days says nothing
    if ((own && n.line) || new Set(said.map((d) => d.slice(0, 10))).size === 1) date = said[0] ?? '';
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
}

/** What a link asks for, without the numbers and names: "a=get&id" is not "a=view&id". */
const asksOf = (url: URL): string => [...url.searchParams].map(([k, v]) => (v && v.length < 30 && !(about(v) & (UNKNOWN | NUMBER)) ? `${k}=${v}` : k)).join('&');

/** Two links with the same file name lead to two demos when they are files in two folders, or when they ask
 *  for two different things in the same way. Else the second one is just another link to the same demo. */
function sameDemo(a: Found, b: Found): boolean {
  if (!a.rank || !b.rank) return true;
  if (a.path === b.path) return a.asks !== b.asks;
  return (a.rank < 2 || b.rank < 2) && a.path.replace(/\d+/g, '#') !== b.path.replace(/\d+/g, '#');
}

/** Links that name a demo file, each demo once. */
function namedDemos(links: { link: Link; url: URL; text: string }[], here: URL): Found[] {
  const all: Found[] = [], byName = new Map<string, { demos: Found[]; byHref: Map<string, Found> }>();
  for (const { link, url, text } of links) {
    if (all.length >= MAX_DEMOS) break;
    const files = filesOf(url, link, text), path = unescapeUrl(url.pathname);
    const demo = files.find((f) => DEMO_FILE.test(f.file));
    // A zip counts when something says that it holds a demo: its folder, a link that only says "Download demo", or a
    // name like "cup-de_nuke.zip". ("de_westwood.zip" is a map, "hltv-autorecord.zip" and "Demo player" are tools.)
    const folder = folderOf(path), says = `${text} ${link.title}`;
    const hit = demo ?? files.find((f) => f.by !== 'an address in the query' && PACKED_FILE.test(f.file) && (speaks(folder) || ((about(says) & DEMO) && !tells(says))
      || (mapInName(withoutEnding(f.file)) !== '' && !beginsLikeMap(f.file) && !/\/maps?\//i.test(folder))));
    if (!hit || doesSomething(url, says, here, hit.file)) continue;
    // where the file is only asked for, the link has to say that it hands it out
    const other = (s: string): string => s.split(hit.file).join(' '), rest = about(other(`${path} ${[...url.searchParams.values()].join(' ')}`)), said = about(other(says)), gets = (rest | said) & GET;
    if ((hit.by === 'query' || hit.by === 'inside the path' || hit.by === 'an address in the query') && !((rest | said) & LOADS) && !says.includes(hit.file)
      && (isStrange(url, here, hit.file) || (says.trim() && !gets && !((rest | said | about([...url.searchParams.keys()].join(' '))) & (DEMO | GET))))) continue;
    const rank = hit.by === 'attribute' ? 3 : hit.by === 'path' ? 2 : hit.by === 'an address in the query' ? 0 : hit.by !== 'query' || gets ? 1 : 0;
    const it: Found = { el: link.el, url, file: hit.file, rank, path: url.origin + url.pathname, asks: asksOf(url) };
    const key = hit.file.toLowerCase(), others = byName.get(key) ?? { demos: [], byHref: new Map<string, Found>() };
    byName.set(key, others);
    // (hundreds of files with one name: they are compared by their address alone)
    const same = others.byHref.get(url.href) ?? (others.demos.length < 200 ? others.demos.find((o) => sameDemo(o, it)) : undefined);
    others.byHref.set(url.href, same ?? it);
    if (same) { if (it.rank > same.rank) Object.assign(same, it); continue; }
    others.demos.push(it);
    all.push(it);
  }
  return all;
}

/** What belongs together: a row, a card, or the line that begins at this place. */
function groupOf(doc: Doc, el: El): El | number {
  const row = rowOf(el);
  if (row && row.to - row.from <= MAX_ROW) return row;
  let card = el;
  while (card.up && !WIDE.has(card.up.tag) && card.up.to - card.up.from <= MAX_CARD) card = card.up;
  return card === el ? lineStart(doc, el) : card;
}

/** Links of one kind differ only in the last part of their path and in the numbers and names they ask for. */
const kindOf = (u: URL): string => `${u.origin}${folderOf(u.pathname).replace(/\d+/g, '#')}?${asksOf(u)}`;

interface Likely {
  el: El;
  url: URL;
  mark: number;
  /** Its row must name a map: a date alone is no sign, because news and topics have one too. */
  needsMap: boolean;
}

/** Links that do not name a file, but seem to lead to a demo: "/match/69/demo/1", "download.php?id=5" on a page
 *  about demos. One for each row, unless it has several of the same kind. */
function likelyDemos(doc: Doc, links: { link: Link; url: URL; text: string }[], here: URL, named: Found[]): Likely[] {
  const surely = speaks(unescapeUrl(here.pathname + here.search)) || !!(about(doc.title) & DEMO), page = surely || !!(about(doc.heads) & DEMO);
  const taken = new Set(named.map((n) => groupOf(doc, n.el)));
  // One forum of many is called "Demos", and one post of a blog is about recording them: a link that is only called so
  // counts when most rows have one, not when as many others have the same kind of link with another name.
  const form = (u: URL): string => (u.search ? `${u.origin}${u.pathname.replace(/\d+/g, '#')}?${asksOf(u)}` : kindOf(u));
  const called = new Map<string, Set<El | number>>(), others = new Map<string, Set<El | number>>();
  if (!page) {
    for (const { link, url, text } of links) {
      if (!/\p{L}{2}/u.test(text)) continue;
      const m = about(`${text} ${link.title}`) & DEMO ? called : others, f = form(url), rows = m.get(f);
      if (rows) rows.add(groupOf(doc, link.el)); else m.set(f, new Set([groupOf(doc, link.el)]));
    }
  }
  const oneOfMany = (f: string): boolean => { const mine = called.get(f), rest = [...others.get(f) ?? []].filter((r) => !mine?.has(r)); return rest.length > 0 && rest.length >= (mine?.size ?? 0); };
  const best = new Map<El | number, Likely[]>(), byHref = new Set<string>();
  for (const { link, url, text } of links) {
    const key = groupOf(doc, link.el);
    if (taken.has(key) || url.href === here.href || byHref.has(url.href)) continue;
    // (every link of a page in "/demos/" has that word)
    const path = within(url, here) + unescapeUrl(url.search), says = `${text} ${link.title}`;
    const address = speaks(path), words = !!(about(says) & DEMO), packed = PACKED_FILE.test(url.pathname);
    const gets = about(says) & GET ? 4 : packed || about(path) & GET ? 3 : 0;
    const mark = gets && (page || address || words || DEMO_ENDING.test(doc.text.slice(Math.max(0, link.el.from - MAX_ROW), link.el.to + MAX_ROW))) ? gets
      : address ? 2 : words ? 1 : page && !named.length && /^\/(?:[\w-]+\/){0,2}\d+(?:[/-][\w-]*)?$/.test(path) ? 0 : -1;
    if (mark < 0 || !(packed || /\d/.test(path) || /(?:demos?|downloads?)\/[^/?#]{3,}/i.test(path))) continue;
    const what = about(says), told = !!((what | about(path)) & LOADS) || (!!(what & (DEMO | GET)) && !(what & UNKNOWN));
    if (doesSomething(url, says, here) || (!told && isStrange(url, here)) || OTHER_VERSION.test(`${path} ${text.slice(0, 40)}`) || (words && !address && !page && oneOfMany(form(url))) || (packed && !surely && beginsLikeMap(lastPart(path)))) continue;
    byHref.add(url.href);
    // a row can link the demo, its match and its players: the best one counts, or several of the same kind
    // (a post of a blog has a date and speaks of demos, too)
    const rest = best.get(key), it: Likely = { el: link.el, url, mark, needsMap: !mark || !(surely || (address || (words && (page || !tells(text)))) && !packed) };
    if (!rest || mark > rest[0].mark) best.set(key, [it]);
    else if (mark === rest[0].mark && kindOf(it.url) === kindOf(rest[0].url)) rest.push(it);
  }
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
  if (address.length > MAX_ADDRESS) return { demos: [], files: false, next: null, number: 1, near: [] };
  const doc = readDoc(html, address), here = new URL(address), encode = queryEncoder(o.charset);
  here.hash = '';
  for (const { el } of doc.links) el.to = Math.min(el.to, el.from + MAX_ROW);
  const all: { link: Link; url: URL; text: string }[] = [];
  for (const link of doc.links) {
    let url: URL;
    try { url = new URL(encode(link.href), doc.base); } catch { continue; }
    url.hash = '';
    if (url.search.split('&', MAX_QUESTIONS + 1).length > MAX_QUESTIONS) continue;
    if (url.protocol === 'http:' || url.protocol === 'https:') all.push({ link, url, text: plain(doc.text.slice(link.el.from, Math.min(link.el.to, link.el.from + MAX_ROW))) });
  }
  const links = all.filter((l) => l.link.kind === 'link' && l.link.el.tag);

  const named = namedDemos(links, here);
  const likely = likelyDemos(doc, links, here, named);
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
  if (!demos.length) files = (demos = inScripts(html, address)).length > 0;

  const known = new Set(demos.map((d) => d.url)), number = o.number ?? numberOf(here), others = all.filter(({ url }) => url.href !== here.href);
  // A link with a number or a question that stands beside a demo in its row is about that demo, and it can be the one
  // that deletes it. (One that is only called "demo" can be the page with all of them, unless a map stands with it.)
  const rows = new Set([...named, ...likely].filter((n) => known.has(n.url.href)).map((n) => groupOf(doc, n.el))), called = new Set(likely.filter((l) => l.mark <= 1).map((l) => l.url.href));
  for (const d of demos) if (d.map) called.delete(d.url);
  const besideDemo = (link: Link, url: URL): boolean => (!!url.search || /\d/.test(url.pathname)) && rows.has(groupOf(doc, link.el));
  const near = others.filter(({ link, url }) => called.has(url.href) || (!known.has(url.href) && !besideDemo(link, url)));
  return { demos, files, number, next: nextPage(others.filter(({ link, url }) => !known.has(url.href) && mayBePage(link, url, here, besideDemo(link, url))), here, number), near: nearPages(near, here) };
}

/** What to call a demo when nothing names its file: what its row says, without the "Download" of the link. */
function rowName(doc: Doc, el: El, url: URL, near: Near[]): string {
  const more = near.filter((n) => n.to - n.from > el.to - el.from + 3), row = more.filter((n) => n.own && n.to - n.from <= 200).at(-1) ?? more[0], text = plain(doc.text.slice(el.from, el.to));
  const [before, after] = row ? [doc.text.slice(row.from, Math.max(row.from, el.from)), doc.text.slice(Math.min(row.to, el.to), row.to)] : ['', ''];
  const all = plain(`${before} ${tells(text) ? text : ''} ${after}`);
  return ((tells(all) ? all : text) || unescapeUrl(url.pathname).split('/').filter(Boolean).pop() || url.hostname).slice(0, 120);
}

/** Pages that are drawn by a script often carry their data along: whole addresses of demos in it. */
function inScripts(html: string, address: string): PageDemo[] {
  const demos = new Map<string, PageDemo>(), ending = new RegExp(`^${DEMO_ENDING.source}`, 'i'), around = new Set(' \t\r\n"\'<>()');
  for (let at = html.indexOf('.dem'), n = 0; at >= 0 && n < MAX_DEMOS; at = html.indexOf('.dem', at + 4), n++) {
    const end = ending.exec(html.slice(at, at + 14));
    if (!end) continue;
    let from = at;
    while (from > 0 && at - from < 500 && !around.has(html[from - 1])) from--;
    const said = html.slice(from, at) + end[0];
    if (!/^(?:https?:|\\?\/)/i.test(said)) continue;
    let url: URL;
    try { url = new URL(decodeEntities(said).replace(/\\u002f/gi, '/').replace(/\\\//g, '/'), address); } catch { continue; }
    const file = lastPart(unescapeUrl(url.pathname)), name = withoutEnding(file);
    if (!/^https?:$/.test(url.protocol) || !DEMO_FILE.test(file)) continue;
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
const PAGE = '(?:page|paged|pages|pg|p|pag|pagina|page_?(?:no|nr|num)|seite|strana|sivu|sida|np|cpage)';
const PAGE_LINK = new RegExp(`[?&;](?:${PAGE}|(?:row|limit)?start|offset|from|skip|st)=\\d+|/(?:page|seite|strana|pagina|p)[/_:-]?\\d+`, 'i');
const PAGE_NUMBER = new RegExp(`[?&;]${PAGE}=(\\d{1,5})(?!\\d)|/(?:page|seite|strana|pagina)[/_-]?(\\d{1,5})(?!\\d)`, 'i');

const numberOf = (url: URL): number => { const m = PAGE_NUMBER.exec(url.pathname + url.search); return Number(m?.[1] ?? m?.[2]) || 1; };
/** "« Older posts", "[2]" without what is drawn around it. */
const bare = (s: string): string => s.replace(/^[\s[\](){}«»‹›←→<>|·.-]+|[\s[\](){}«»‹›←→<>|·.-]+$/g, '');

const sameSite = (a: URL, b: URL): boolean => {
  const [x, y] = [a, b].map((u) => u.hostname.replace(/^www\./, ''));
  return x === y || x.endsWith(`.${y}`) || y.endsWith(`.${x}`);
};

/** Whether a link can lead to the next page: it says so by "rel" or in the way of a page number, or it asks for nothing
 *  that is not known. A "2" in the row of a demo is about that demo. */
function mayBePage(link: Link, url: URL, here: URL, besideDemo: boolean): boolean {
  if (acts(within(url, here).split('/').filter(Boolean).at(-1) ?? '')) return false;
  const sure = PAGE_LINK.test(url.pathname + url.search) || /(?:^|\s)next(?:\s|$)/i.test(link.rel);
  return asked(url, here).every(([k, v]) => !((about(k) | about(v)) & ACTS) && (sure || (!(about(v) & UNKNOWN) && !(besideDemo && /\d/.test(v)))));
}

function nextPage(links: { link: Link; url: URL; text: string }[], here: URL, number: number): string | null {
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
  const counts = (l: (typeof mine)[number]): boolean => digits(l.text) === String(number + 1) && (same(l.url) ? numbered(l.url) : paged(l.url) && (stem(l.url) === stem(here) || !l.url.search));
  const hit = mine.find((l) => /(?:^|\s)next(?:\s|$)/i.test(l.link.rel)) ?? mine.find((l) => again(l.url) && word(l)) ?? mine.find((l) => paged(l.url) && /(?:^|[\s_-])next(?:[\s_-]|$)/i.test(l.link.cls))
    ?? mine.find(counts) ?? mine.find((l) => paged(l.url) && MORE.test(bare(short(l.text)))) ?? mine.find((l) => again(l.url) && /^[›→>]$/.test(l.text)) ?? mine.find(word) ?? mine.find((l) => again(l.url) && /^(?:»|>>)$/.test(l.text));
  return hit?.url.href ?? null;
}

/**
 * Whether the program may open a link that nobody has clicked, to look for demos there. A page of a panel can have links
 * that delete a recording or stop a server, and nobody knows such words in every language: so all that the link says must
 * be known to be harmless, its address or its text, and what it asks for in any case.
 */
function harmless(url: URL, text: string, title: string, here: URL): boolean {
  const parts = within(url, here).split('/').filter(Boolean), last = about(parts.at(-1) ?? ''), path = about(parts.join(' ')), says = about(text);
  if ((says | about(title) | path) & ACTS || /\.dem(?![a-z])/i.test(unescapeUrl(url.pathname + url.search))) return false;
  const all = asked(url, here);
  if (all.some(([k, v]) => (about(k) | about(v)) & ACTS || about(v) & UNKNOWN || (about(k) & UNKNOWN && !PLAIN_KEY.test(k)))) return false;
  // the number of one demo, one file or one match, not of a category
  if (all.some(([k, v]) => about(k) & DEMO && /\d/.test(v))) return false;
  if (last & (GET | LISTS) && !(last & DEMO) && all.some(([k, v]) => /\d/.test(v) && (last & GET ? !/cat|dir|folder|section|forum/i.test(k) : /^(?:[a-z]?id|file_?id)$/i.test(k)))) return false;
  return !(path & UNKNOWN) || (!!(says & (DEMO | LISTS)) && !(says & UNKNOWN));
}

function nearPages(links: { link: Link; url: URL; text: string }[], here: URL): string[] {
  const marks = new Map<string, number>(), folder = pageFolder(here), inFolder = about(unescapeUrl(folder));
  for (const { link, url, text } of links) {
    if (!sameSite(url, here) || /\.(?:css|js|png|jpe?g|gif|ico|svg|xml|zip|rar|exe|pdf)$/i.test(url.pathname)) continue;
    const words = (url.pathname.startsWith(folder) ? inFolder : 0) | about(`${url.hostname === here.hostname ? '' : url.hostname} ${within(url, here)} ${unescapeUrl(url.search)} ${text.slice(0, 100)}`);
    const mark = link.kind === 'refresh' || words & DEMO ? 2 : link.kind === 'frame' || words & LISTS ? 1 : 0;
    // (a web browser opens the page of a frame and of a "refresh" by itself, too)
    if (mark > (marks.get(url.href) ?? 0) && (link.kind !== 'link' || harmless(url, text, link.title, here))) marks.set(url.href, mark);
  }
  return [...marks].sort((a, b) => b[1] - a[1]).map(([href]) => href).slice(0, 4);
}
