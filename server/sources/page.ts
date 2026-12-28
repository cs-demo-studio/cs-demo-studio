// Finds the demos on a page of any web site: the links to demo files, each with what the page says about
// it, and the link to the next page of the list. It knows no site by name. It goes by the names of files,
// by the words of a link, and by what stands around it.
import { beginsLikeMap, dateInName, dateOfTime, datesInText, dayIsFirst, isMap, mapInHltvName, mapInName, mapsInText, oneMap, sizeInText } from './facts.ts';
import { decodeEntities, type Doc, type El, type Link, plain, queryEncoder, readDoc } from './html.ts';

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

// ------------------------------------------------------------------ words and names

/** Words of a text that is about demos, and of a link that hands out a file. (Also as sites in Polish, Russian,
 *  Turkish, German, French, Spanish, Portuguese and Romanian write them.) */
const DEMO_WORD = /(?:^|[^a-z])(?:(?:get|dl|down|download|view|show|play|match|pug|cs)[_-]?)?demos?(?:[_-]?(?:id|file|name|no|nr|num|list|page|view|get|dl|download))?(?:[^a-z]|$)|hltv|gotv|(?:^|[^a-z])(?:replays?|povs?|dema|demk[aiu]|demolar)(?:[^a-z]|$)|демо(?!кр|гр|н|б)|демк[аиу]/i;
const GET_WORD = /download|attach|(?:^|[^a-z])(?:get|dl|file|fetch)(?:[^a-z]|$)|(?:^|[^a-z])get(?=demo|file)|herunterladen|t[ée]l[ée]charg|descarg|descarc|baixar|pobierz|скача|(?:^|[^a-z])indir(?:[^a-z]|$)/i;

const EMPTY_WORDS = new Set('download demo demos hltv gotv pov replay get it file click here watch view show open link zip rar dem mb kb my the full match'.split(' '));
/** Whether a text says something about the demo: "Red vs Blue", but not "Download demo 1". */
const tells = (s: string): boolean => (s.toLowerCase().match(/[\p{L}\d]+/gu) ?? []).some((w) => !EMPTY_WORDS.has(w) && !/^\d+$/.test(w));

/** The same in a part of an address: "/demo/12", "getdemo.php", "demoID=5". ("how-to-record-a-demo" is the title of something.) */
const WORD = '(?:demos?|hltv|gotv|replays?|dema|demk[aiu]|demolar)';
const ADDRESS_PART = new RegExp(`^(?:(?:(?:get|dl|down|download|view|show|play|match|pug|cs|hltv|gotv)[-_]?|[a-z0-9]+[-_])?${WORD}|${WORD}(?:[-_]?(?:id|file|name|no|nr|num|list|page|view|get|dl|download)|[-_][a-z]+|[-_]?\\d.*))$`, 'i');
const speaks = (address: string): boolean => address.split(/[/?&=.;]+/).some((part) => ADDRESS_PART.test(part));

/** Links that do something, or lead to another version of a page. The program never follows one by itself. */
const ACTION = /(?:^|[^a-z])(?:del|delete|remove|erase|drop|purge|clear|edit|modify|rename|move|add|new|create|upload|post|reply|quote|report|rate|rating|vote|like|login|logon|signin|logout|logoff|signout|register|signup|subscribe|unsubscribe|ban|unban|kick|kill|restart|reboot|shutdown|stop|start|reset|install|uninstall|enable|disable|confirm|cancel|send|submit|save|set|do|cmd|exec|oldid|history|diff|printable|print|permanent|permalink|loeschen|entfernen|supprimer|effacer|eliminar|borrar|excluir|apagar|remover|usun|smazat|odstranit|sterge|sil)(?:[^a-z]|$)|l[öo]schen|usuń|удал|стереть/i;
/** What no list asks for in the address of its pages ("?start=15" and "?do=list&page=2" are fine). */
const CHANGES = /[?&;](?:del|delete|remove|erase|drop|purge|clear|rm|vote|rate|like|ban|unban|kick|kill|restart|reboot|shutdown|stop|logout|logoff|loeschen|entfernen|supprimer|eliminar|borrar|excluir|usun|sil)\w*=/i;
const OTHER_VERSION = /(?:^|[?&;])(?:oldid|diff|printable|action=(?:edit|history|delete))|(?:^|[^a-z])(?:delete|edit|permalink|permanent link)(?:[^a-z]|$)/i;

const PACKED = '(?:zip|gz|rar|7z|bz2|xz)';
// (WordPress makes "a.dem_.zip" of "a.dem.zip")
const DEMO_ENDING = new RegExp(`\\.dem(?:_?\\.${PACKED})?(?![\\w.])`, 'i');
const DEMO_FILE = new RegExp(`\\.dem(?:_?\\.${PACKED})?$`, 'i');
const PACKED_FILE = new RegExp(`\\.${PACKED}$`, 'i');
const ENDING = new RegExp(`(?:\\.dem_?)?(?:\\.${PACKED})?$`, 'i');

const withoutEnding = (file: string): string => file.replace(ENDING, '') || file;
const lastPart = (s: string): string => s.split(/[\\/]/).pop() ?? '';
function unescapeUrl(s: string): string { try { return decodeURIComponent(s.replace(/\+/g, ' ')); } catch { return s; } }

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

/** Two links with the same file name lead to two demos when they are files in two folders, or when they ask
 *  for two different things in the same way. Else the second one is just another link to the same demo. */
function sameDemo(a: Found, b: Found): boolean {
  if (!a.rank || !b.rank) return true;
  if (a.path === b.path) return a.asks !== b.asks;
  return (a.rank < 2 || b.rank < 2) && a.path.replace(/\d+/g, '#') !== b.path.replace(/\d+/g, '#');
}

/** Links that name a demo file, each demo once. */
function namedDemos(doc: Doc, links: { link: Link; url: URL; text: string }[]): Found[] {
  const all: Found[] = [], byName = new Map<string, { demos: Found[]; byHref: Map<string, Found> }>();
  for (const { link, url, text } of links) {
    if (all.length >= MAX_DEMOS) break;
    const files = filesOf(url, link, text), path = unescapeUrl(url.pathname);
    const demo = files.find((f) => DEMO_FILE.test(f.file));
    // A zip counts when something says that it holds a demo: its folder, a link that only says "Download demo", or a
    // name like "cup-de_nuke.zip". ("de_westwood.zip" is a map, "hltv-autorecord.zip" and "Demo player" are tools.)
    const folder = path.replace(/[^/]*\/?$/, ''), says = `${text} ${link.title}`;
    const hit = demo ?? files.find((f) => f.by !== 'an address in the query' && PACKED_FILE.test(f.file) && (speaks(folder) || (DEMO_WORD.test(says) && !tells(says))
      || (mapInName(withoutEnding(f.file)) !== '' && !beginsLikeMap(f.file) && !/\/maps?\//i.test(folder))));
    if (!hit) continue;
    const rank = hit.by === 'attribute' ? 3 : hit.by === 'path' ? 2 : hit.by === 'an address in the query' ? 0 : hit.by !== 'query' || GET_WORD.test(url.pathname) ? 1 : 0;
    const it: Found = { el: link.el, url, file: hit.file, rank, path: url.origin + url.pathname, asks: [...url.searchParams.keys()].join('&') };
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

/** Links of one kind differ only in the last part of their path and in what they ask for. */
const kindOf = (u: URL): string => `${u.origin}${u.pathname.replace(/[^/]+\/?$/, '').replace(/\d+/g, '#')}?${[...u.searchParams.keys()].join('&')}`;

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
  const surely = speaks(unescapeUrl(here.pathname + here.search)) || DEMO_WORD.test(doc.title), about = surely || DEMO_WORD.test(doc.heads);
  const taken = new Set(named.map((n) => groupOf(doc, n.el))), folder = here.pathname.replace(/[^/]*$/, '');
  // links of a form that others have too, and those say something else: one forum of many is called "Demos", one
  // post of a blog is about recording them
  const form = (u: URL): string => (u.search ? `${u.origin}${u.pathname.replace(/\d+/g, '#')}?${[...u.searchParams.keys()].join('&')}` : kindOf(u));
  const others = new Set(links.filter((l) => /\p{L}{2}/u.test(l.text) && !DEMO_WORD.test(`${l.text} ${l.link.title}`)).map((l) => form(l.url)));
  const best = new Map<El | number, Likely[]>(), byHref = new Set<string>();
  for (const { link, url, text } of links) {
    const key = groupOf(doc, link.el);
    if (taken.has(key) || url.href === here.href || byHref.has(url.href)) continue;
    // (every link of a page in "/demos/" has that word)
    const path = unescapeUrl(folder !== '/' && url.pathname.startsWith(folder) ? url.pathname.slice(folder.length - 1) : url.pathname) + unescapeUrl(url.search);
    const says = `${text} ${link.title}`, address = speaks(path), words = DEMO_WORD.test(says), packed = PACKED_FILE.test(url.pathname);
    if (OTHER_VERSION.test(`${path} ${text.slice(0, 40)}`) || (words && !address && !about && others.has(form(url))) || (packed && !surely && beginsLikeMap(lastPart(path)))) continue;
    const gets = GET_WORD.test(says) ? 4 : packed || GET_WORD.test(path) ? 3 : 0;
    const mark = gets && (about || address || words || DEMO_ENDING.test(doc.text.slice(Math.max(0, link.el.from - MAX_ROW), link.el.to + MAX_ROW))) ? gets
      : address ? 2 : words ? 1 : about && !named.length && /^\/(?:[\w-]+\/){0,2}\d+(?:[/-][\w-]*)?$/.test(path) ? 0 : -1;
    if (mark < 0 || !(packed || /\d/.test(path) || /(?:demos?|downloads?)\/[^/?#]{3,}/i.test(path))) continue;
    byHref.add(url.href);
    // a row can link the demo, its match and its players: the best one counts, or several of the same kind
    const rest = best.get(key), it: Likely = { el: link.el, url, mark, needsMap: !mark || !(surely || ((address || words) && !packed)) };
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
    if (url.protocol === 'http:' || url.protocol === 'https:') all.push({ link, url, text: plain(doc.text.slice(link.el.from, Math.min(link.el.to, link.el.from + MAX_ROW))) });
  }
  const links = all.filter((l) => l.link.kind === 'link' && l.link.el.tag);

  const named = namedDemos(doc, links);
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
  const rows = new Set([...named, ...likely].map((n) => groupOf(doc, n.el))), called = new Set(likely.filter((l) => l.mark <= 1).map((l) => l.url.href));
  for (const d of demos) if (d.map) called.delete(d.url);
  // (the same goes for a "2" in such a row, unless its address says that it is a page)
  const mayBePage = (link: Link, url: URL): boolean => {
    const asks = unescapeUrl(url.search);
    return !CHANGES.test(asks) && (PAGE_LINK.test(url.pathname + url.search) || /(?:^|\s)next(?:\s|$)/i.test(link.rel) || !(ACTION.test(asks) || (/\d/.test(asks) && rows.has(groupOf(doc, link.el)))));
  };
  const near = others.filter(({ link, url }) => called.has(url.href) || (!known.has(url.href) && (!(url.search || /\d/.test(url.pathname)) || !rows.has(groupOf(doc, link.el)))));
  return { demos, files, number, next: nextPage(others.filter(({ link, url }) => !known.has(url.href) && mayBePage(link, url)), here, number), near: nearPages(near, here) };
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

function nearPages(links: { link: Link; url: URL; text: string }[], here: URL): string[] {
  const marks = new Map<string, number>();
  for (const { link, url, text } of links) {
    if (!sameSite(url, here) || /\.(?:css|js|png|jpe?g|gif|ico|svg|xml|zip|rar|exe|pdf)$/i.test(url.pathname)) continue;
    // Nobody has clicked these links. One that does something, or that hands out a single file, is left alone.
    const path = unescapeUrl(url.pathname + url.search);
    if (ACTION.test(`${path} ${text}`) || /\.dem(?![a-z])/i.test(path) || /(?:^|[^a-z])(?:download|get|dl|file|attachment)(?:\.\w+)?[/?].*\d/i.test(path)) continue;
    const words = `${url.hostname === here.hostname ? '' : url.hostname} ${unescapeUrl(url.pathname)} ${unescapeUrl(url.search)} ${text.slice(0, 100)}`;
    const mark = link.kind === 'refresh' || DEMO_WORD.test(words) ? 2 : link.kind === 'frame' || /(?:^|[^a-z])(?:match(?:es)?|pugs?|results?|stats|downloads?|files?|records?|recordings?)(?:[^a-z]|$)/i.test(words) ? 1 : 0;
    if (mark > (marks.get(url.href) ?? 0)) marks.set(url.href, mark);
  }
  return [...marks].sort((a, b) => b[1] - a[1]).map(([href]) => href).slice(0, 4);
}
