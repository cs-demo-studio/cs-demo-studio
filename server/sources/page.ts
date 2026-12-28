// Finds the demos on a page of any web site: the links to demo files, each with what the page says about
// it (map, date, size), and the link to the next page of the list. It knows no site by name. It goes by
// the names of the files and by the row of the page that a link stands in.
//
// The page is somebody else's. It may be broken, or made to keep the program busy: everything here takes
// time in proportion to the length of the page, and there are limits for links and for depth.

export interface PageDemo {
  url: string;
  /** The name of the file without its ending, or what its row says when the link names no file. */
  name: string;
  map: string;
  date: string;
  size: number;
}

export interface DemoPage {
  demos: PageDemo[];
  /** The links lead to the files. False: they may lead to something about them, such as a match page. */
  files: boolean;
  /** The next page of the list. */
  next: string | null;
  /** Other pages of the site that may have the demos, the likeliest first. */
  near: string[];
}

const MAX_DEMOS = 5_000;
const MAX_LINKS = 50_000;
const MAX_DEPTH = 200;
const MAX_HREF = 2_000;
/** What a row says is not longer than this. */
const MAX_ROW = 600;

// ------------------------------------------------------------------ the page as text, elements and links

interface El {
  tag: string;
  up: El | null;
  depth: number;
  /** Its text in Doc.text. */
  from: number;
  to: number;
  /** Demos in it, and the last one that was counted. */
  demos: number;
  last: string;
}
interface Link { el: El; href: string; rel: string; download: string; title: string }
interface Doc { text: string; links: Link[]; times: { at: number; value: string }[]; base: string }

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
/** A line ends where one of these begins or ends. */
const LINES = new Set(['address', 'article', 'aside', 'blockquote', 'br', 'dd', 'div', 'dl', 'dt', 'fieldset', 'figure', 'footer', 'form', 'h1', 'h2', 'h3', 'h4',
  'h5', 'h6', 'header', 'hr', 'li', 'main', 'nav', 'ol', 'p', 'pre', 'section', 'table', 'tbody', 'tfoot', 'thead', 'tr', 'ul']);
/** Pages leave out these end tags: what ends when such an element begins, and how far up that goes. */
const ENDS: Record<string, { these: string[]; within: string[] }> = {
  tr: { these: ['tr', 'td', 'th'], within: ['table'] },
  td: { these: ['td', 'th'], within: ['tr', 'table'] },
  th: { these: ['td', 'th'], within: ['tr', 'table'] },
  li: { these: ['li'], within: ['ul', 'ol'] },
  dt: { these: ['dt', 'dd'], within: ['dl'] },
  dd: { these: ['dt', 'dd'], within: ['dl'] },
  a: { these: ['a'], within: ['table', 'td', 'th'] },
};

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', middot: '·', ndash: '-', mdash: '-', raquo: '»', rsaquo: '›', rarr: '→', hellip: '...' };
export function decodeEntities(s: string): string {
  if (!s.includes('&')) return s;
  return s.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]{2,8}));/gi, (all, dec?: string, hex?: string, name?: string) => {
    if (name) return NAMED[name.toLowerCase()] ?? all;
    const code = dec ? Number(dec) : parseInt(hex!, 16);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all;
  });
}

const BETWEEN = /[\s/]+/y;
const ATTRIBUTE = /([^\s=>"'/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"']+)))?/y;

function readDoc(html: string, address: string): Doc {
  const links: Link[] = [], times: Doc['times'] = [], open: Record<string, number> = {};
  const root: El = { tag: '', up: null, depth: 0, from: 0, to: 0, demos: 0, last: '' };
  let text = '', now = root, base = address, pre = 0, i = 0;

  const say = (s: string) => { text += pre ? s : s.replace(/\s+/g, ' '); };
  const end = (el: El) => {
    // (everything inside it that is still open ends with it)
    for (let e: El | null = now; e; e = e.up) {
      e.to = text.length;
      open[e.tag]--;
      if (e.tag === 'pre') pre--;
      if (e === el) { now = e.up ?? root; return; }
    }
  };
  const nearest = (tags: string[], within: string[]): El | null => {
    let found: El | null = null;
    for (let e: El | null = now; e && !within.includes(e.tag); e = e.up) if (tags.includes(e.tag)) found = e;
    return found;
  };

  while (i < html.length) {
    const lt = html.indexOf('<', i);
    if (lt < 0) { say(decodeEntities(html.slice(i))); break; }
    if (lt > i) say(decodeEntities(html.slice(i, lt)));
    if (html.startsWith('<!--', lt)) { const e = html.indexOf('-->', lt + 4); i = e < 0 ? html.length : e + 3; continue; }
    const name = /^<(\/?)([a-z][a-z0-9:-]{0,30})/i.exec(html.slice(lt, lt + 34));
    if (!name) {
      // (a doctype and the like, or a "<" that is just text)
      const skip = html[lt + 1] === '!' || html[lt + 1] === '?' ? html.indexOf('>', lt) : lt;
      i = skip < 0 ? html.length : skip + 1;
      continue;
    }
    const tag = name[2].toLowerCase(), at: Record<string, string> = {};
    i = lt + name[0].length;
    while (i < html.length && html[i] !== '>') {
      BETWEEN.lastIndex = i;
      if (BETWEEN.test(html)) { i = BETWEEN.lastIndex; continue; }
      ATTRIBUTE.lastIndex = i;
      const a = ATTRIBUTE.exec(html);
      if (!a) { i++; continue; }
      const key = a[1].toLowerCase();
      if (!(key in at)) at[key] = decodeEntities(a[2] ?? a[3] ?? a[4] ?? '');
      i = ATTRIBUTE.lastIndex;
    }
    i++;
    if (LINES.has(tag)) text += '\n'; else if (tag !== 'wbr') text += ' ';

    if (name[1]) {
      if (!open[tag]) continue;
      for (let e: El | null = now; e; e = e.up) if (e.tag === tag) { end(e); break; }
      continue;
    }
    if (tag === 'script' || tag === 'style' || tag === 'textarea' || tag === 'title') {
      const close = new RegExp(`</${tag}`, 'gi');
      close.lastIndex = i;
      const e = close.exec(html);
      i = e ? e.index : html.length;
      continue;
    }
    if (tag === 'base' && at.href) { try { base = new URL(at.href, address).href; } catch { /* not one */ } }
    if (tag === 'time' && at.datetime) times.push({ at: text.length, value: at.datetime });
    if (tag === 'img' && at.alt) say(at.alt);
    if (tag === 'link' && /\bnext\b/i.test(at.rel ?? '') && at.href) links.push({ el: { ...root }, href: at.href, rel: 'next', download: '', title: '' });
    if (VOID.has(tag)) continue;
    const rule = ENDS[tag], over = rule && rule.these.some((t) => open[t]) ? nearest(rule.these, rule.within) : null;
    if (over) end(over);
    if (now.depth >= MAX_DEPTH) continue;
    now = { tag, up: now, depth: now.depth + 1, from: text.length, to: text.length, demos: 0, last: '' };
    open[tag] = (open[tag] ?? 0) + 1;
    if (tag === 'pre') pre++;
    if (tag === 'a' && at.href && at.href.length <= MAX_HREF && links.length < MAX_LINKS) {
      links.push({ el: now, href: at.href.trim(), rel: at.rel ?? '', download: at.download ?? '', title: at.title ?? at['aria-label'] ?? '' });
    }
  }
  for (let e: El | null = now; e; e = e.up) e.to = text.length;
  return { text, links, times, base };
}

const plain = (s: string): string => s.replace(/\s+/g, ' ').trim();

// ------------------------------------------------------------------ names of files

const PACKED = '(?:zip|gz|rar|7z|bz2|xz)';
const DEMO_FILE = new RegExp(`\\.dem(?:\\.${PACKED})?$`, 'i');
const PACKED_FILE = new RegExp(`\\.${PACKED}$`, 'i');
const DEMO_WORD = /(?:^|[^a-z])(?:demos?|hltv|gotv)(?:[^a-z]|$)/i;
const GET_WORD = /download|(?:^|[^a-z])(?:get|dl|file)(?:[^a-z]|$)/i;

function unescapeUrl(s: string): string { try { return decodeURIComponent(s.replace(/\+/g, ' ')); } catch { return s; } }
const lastPart = (s: string): string => s.split(/[\\/]/).pop() ?? '';

/** The names of files in a link: the one it is saved under, its path, and what its query names. */
function filesOf(url: URL, download: string): string[] {
  return [lastPart(download), lastPart(unescapeUrl(url.pathname)), ...[...url.searchParams.values()].map(lastPart)].filter((n) => n.length <= 255 && /\.\w{2,4}$/.test(n));
}

const withoutEnding = (file: string): string => file.replace(new RegExp(`(?:\\.dem)?(?:\\.${PACKED})?$`, 'i'), '') || file;

/** What the address of a demo says about it by itself. */
export function demoAt(url: URL): PageDemo {
  const files = filesOf(url, ''), name = withoutEnding(files.find((f) => DEMO_FILE.test(f)) ?? files.find((f) => PACKED_FILE.test(f)) ?? '');
  return { url: url.href, name, map: mapInName(name), date: dateInName(name), size: 0 };
}

// ------------------------------------------------------------------ maps, dates and sizes

const PREFIX = '(?:de|cs|as|es|aim|awp|fy|ka|he|gg|dm|cg|hns|kz|bkz|bhop|surf|jail|jb|zm|ze|deathrun|35hp|1hp)';
const MAP_WORD = new RegExp(`(?<![a-z0-9_])${PREFIX}_[a-z0-9_]*[a-z0-9](?![a-z0-9_]|\\.dem)`, 'i');
/** The game's own way to name a recording: "HLTV-2612270232-de_dust2". */
const HLTV_NAME = /(?:^|[^\d])(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)-([a-z0-9][\w-]*)$/i;
const MAP_IN_NAME = new RegExp(`(^|[^a-z0-9])(${PREFIX}_[a-z0-9_-]*)`, 'i');
/** Maps with more than one word after the "de_", for names whose words are all joined by "_". */
const LONG_MAP = /^(?:de_cpl_[a-z]+|de_clan\d_[a-z]+|fy_pool_day|awp_lego_\d|[a-z0-9]+_[a-z0-9]+_2x2)(?=_|$)/i;

export function mapInName(name: string): string {
  const hltv = HLTV_NAME.exec(name);
  if (hltv && date(2000 + Number(hltv[1]), hltv[2], hltv[3])) return hltv[6].toLowerCase();
  const m = MAP_IN_NAME.exec(name);
  if (!m) return '';
  // "pug_de_dust2_team1": the words of the name are joined by "_" too, so the map is its first word
  const short = /^[a-z0-9]+_[a-z0-9]+/i.exec(m[2])?.[0] ?? '';
  if (m[1] === '_') return (LONG_MAP.exec(m[2])?.[0] ?? short).toLowerCase();
  // "de_dust2-2026", "de_dust2_20261227"
  return (/^[a-z0-9_]*?[a-z0-9](?=_\d{4,}|_vs_|-|_*$)/i.exec(m[2])?.[0] ?? short).toLowerCase();
}

const two = (n: number): string => String(n).padStart(2, '0');
type Num = string | number | undefined;

/** "2026-12-27 02:32", "2026-12-27" without a time, '' when there is no such day. */
function date(y: Num, m: Num, d: Num, h?: Num, min?: Num, half?: string): string {
  const [year, month, day] = [Number(y), Number(m), Number(d)];
  if (!(year >= 1999 && year < 2100 && month >= 1 && month <= 12 && day >= 1 && day <= 31)) return '';
  const said = `${year}-${two(month)}-${two(day)}`;
  if (h === undefined || min === undefined) return said;
  let hour = Number(h);
  if (half) hour = (hour % 12) + (/p/i.test(half) ? 12 : 0);
  return hour < 24 && Number(min) < 60 ? `${said} ${two(hour)}:${two(Number(min))}` : said;
}

/** When the recording began, as the name of the file says it. */
export function dateInName(name: string): string {
  const hltv = HLTV_NAME.exec(name);
  const said = hltv ? date(2000 + Number(hltv[1]), hltv[2], hltv[3], hltv[4], hltv[5]) : '';
  if (said) return said;
  const m = /(?<!\d)(20\d\d)[-_.]?([01]\d)[-_.]?([0-3]\d)(?:[-_. T]{0,3}([0-2]\d)[-_.:h]?([0-5]\d)(?:[-_.:m]?[0-5]\d)?)?(?!\d)/.exec(name);
  return m ? date(m[1], m[2], m[3], m[4], m[5]) : '';
}

const TIME = '(?:(?:,? | at |T)(\\d{1,2}):(\\d\\d)(?::\\d\\d)?(?: ?([ap])\\.?m\\b)?)?';
const YEAR_FIRST = new RegExp(`(?<!\\d)(\\d{4})[-/.](\\d{1,2})[-/.](\\d{1,2})(?!\\d)${TIME}`, 'i');
const DAY_MONTH = new RegExp(`(?<!\\d)(\\d{1,2})(?:st|nd|rd|th|\\.)?[- ](jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]{0,6}\\.?,?[- ](\\d{4})(?!\\d)${TIME}`, 'i');
const MONTH_DAY = new RegExp(`(?<![a-z])(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]{0,6}\\.? (\\d{1,2})(?:st|nd|rd|th)?,? (\\d{4})(?!\\d)${TIME}`, 'i');
const YEAR_LAST = new RegExp(`(?<![\\d.])(\\d{1,2})([./-])(\\d{1,2})\\2(\\d{4})(?!\\d)${TIME}`, 'i');
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const month = (s: string): number => MONTHS.indexOf(s.toLowerCase()) + 1;

/** The first date in a text. `dayFirst`: what 03/04/2026 means on this page, null when nobody can tell. */
function dateInText(s: string, dayFirst: () => boolean | null): string {
  let m = YEAR_FIRST.exec(s);
  if (m) return date(m[1], m[2], m[3], m[4], m[5], m[6]);
  if ((m = DAY_MONTH.exec(s))) return date(m[3], month(m[2]), m[1], m[4], m[5], m[6]);
  if ((m = MONTH_DAY.exec(s))) return date(m[3], month(m[1]), m[2], m[4], m[5], m[6]);
  if (!(m = YEAR_LAST.exec(s))) return '';
  const first = m[2] === '.' || Number(m[1]) > 12 ? true : Number(m[3]) > 12 || m[7] ? false : dayFirst();
  if (first === null) return '';
  return first ? date(m[4], m[3], m[1], m[5], m[6], m[7]) : date(m[4], m[1], m[3], m[5], m[6], m[7]);
}

/** A page that has 27/12/2026 somewhere puts the day first. */
function dayIsFirst(text: string): boolean | null {
  for (const m of text.matchAll(/(?<![\d/-])(\d{1,2})([/-])(\d{1,2})\2\d{4}(?!\d)/g)) {
    const [a, b] = [Number(m[1]), Number(m[3])];
    if (a > 12 && a <= 31 && b <= 12) return true;
    if (b > 12 && b <= 31 && a <= 12) return false;
  }
  return null;
}

/** The moment in <time datetime="...">. With a time zone it is told in the one of this PC. */
function dateOfTime(value: string): string {
  const m = /^(\d{4})-(\d\d)-(\d\d)(?:[T ](\d\d):(\d\d)(?::\d\d(?:\.\d+)?)?)?(Z|[+-]\d\d:?\d\d)?$/i.exec(value.trim());
  if (!m) return '';
  const t = m[4] && m[6] ? new Date(value.trim().replace(' ', 'T')) : null;
  return t && !Number.isNaN(t.getTime()) ? date(t.getFullYear(), t.getMonth() + 1, t.getDate(), t.getHours(), t.getMinutes()) : date(m[1], m[2], m[3], m[4], m[5]);
}

const UNIT: Record<string, number> = { k: 1024, m: 1024 ** 2, g: 1024 ** 3 };
/** "7.3 MB", "7,3MB", "512 KiB", the "7.3M" of a folder listing; `listing`: also the bytes alone. */
function sizeInText(s: string, listing: boolean): number {
  const m = /(?<![\w.,])(\d{1,4}(?:[.,]\d{1,3})?) ?([kmg])i?b(?![a-z])/i.exec(s) ?? /(?<![\w.,:-])(\d{1,4}(?:\.\d{1,2})?)([KMG])(?!\w)/.exec(s);
  if (m) return Math.round(Number(m[1].replace(',', '.')) * UNIT[m[2].toLowerCase()]);
  const bytes = listing ? /(?<![\w.,:/-])(\d{5,11})(?![\w.,:/-])/.exec(s) : null;
  return bytes ? Number(bytes[1]) : 0;
}

// ------------------------------------------------------------------ the demos

/** What the page says about a link: its table row, list item or card, or the line that it stands in. */
function rowOf(doc: Doc, el: El): { from: number; to: number; line: boolean } {
  for (let e: El | null = el; e; e = e.up) {
    if ((e.tag === 'tr' || e.tag === 'li' || e.tag === 'article') && e.demos <= 4) return { from: e.from, to: Math.min(e.to, e.from + MAX_ROW), line: false };
    if (e.demos > 4) break;
  }
  let own = el;
  while (own.up?.up && own.up.demos <= 1 && own.up.to - own.up.from <= MAX_ROW) own = own.up;
  if (own !== el) return { from: own.from, to: own.to, line: false };
  const before = doc.text.slice(Math.max(0, el.from - MAX_ROW), el.from), after = doc.text.slice(el.to, el.to + MAX_ROW);
  const e = after.indexOf('\n');
  return { from: el.from - (before.length - 1 - before.lastIndexOf('\n')), to: el.to + (e < 0 ? after.length : e), line: true };
}

/** The first <time> from a place in the text on. */
function firstTime(times: Doc['times'], from: number): Doc['times'][number] | undefined {
  let a = 0, b = times.length;
  while (a < b) { const m = (a + b) >> 1; if (times[m].at < from) a = m + 1; else b = m; }
  return times[a];
}

interface Found { link: Link; url: URL; file: string; rank: number }

/** How likely this link is the one to the file itself, among several with the same name. (Pages link a
 *  demo for sharing it, too.) */
function rankOf(url: URL, link: Link, file: string): number {
  if (link.download) return 3;
  if (lastPart(unescapeUrl(url.pathname)) === file) return 2;
  return GET_WORD.test(url.pathname) ? 1 : 0;
}

const count = (el: El, url: string): void => { for (let e: El | null = el; e; e = e.up) if (e.last !== url) { e.demos++; e.last = url; } };

export function readDemoPage(html: string, address: string): DemoPage {
  const doc = readDoc(html, address), here = new URL(address);
  here.hash = '';
  const links: { link: Link; url: URL }[] = [];
  for (const link of doc.links) {
    if (/^#|^(?:javascript|mailto|steam|data):/i.test(link.href)) continue;
    let url: URL;
    try { url = new URL(link.href, doc.base); } catch { continue; }
    url.hash = '';
    if (url.protocol === 'http:' || url.protocol === 'https:') links.push({ link, url });
  }

  // links that name a demo file, each name once
  const byName = new Map<string, { first: Found; links: Set<string>; files: boolean }>();
  const named: Found[] = [];
  for (const { link, url } of links) {
    if (named.length >= MAX_DEMOS) break;
    const files = filesOf(url, link.download), text = plain(doc.text.slice(link.el.from, Math.min(link.el.to, link.el.from + MAX_ROW)));
    const file = files.find((f) => DEMO_FILE.test(f)) ?? files.find((f) => PACKED_FILE.test(f)
      && (MAP_IN_NAME.test(f) || DEMO_WORD.test(unescapeUrl(url.pathname)) || DEMO_WORD.test(text)));
    if (!file) continue;
    const it: Found = { link, url, file, rank: rankOf(url, link, file) };
    const same = byName.get(file.toLowerCase());
    if (same?.links.has(url.href)) { count(link.el, url.href); continue; }
    // two folders can have a file of the same name; any other second link is one to the same demo
    if (same && !(it.rank >= 2 && same.files)) {
      if (it.rank > same.first.rank) { Object.assign(same.first, it); same.files = it.rank >= 2; }
      continue;
    }
    if (same) same.links.add(url.href);
    else byName.set(file.toLowerCase(), { first: it, links: new Set([url.href]), files: it.rank >= 2 });
    named.push(it);
  }

  let dayFirst: boolean | null | undefined;
  const aboutRow = (link: Link) => {
    const row = rowOf(doc, link.el), text = doc.text.slice(row.from, row.to);
    const time = firstTime(doc.times, row.from);
    return {
      text, map: MAP_WORD.exec(text)?.[0].toLowerCase() ?? '',
      date: (time && time.at <= row.to && dateOfTime(time.value)) || dateInText(plain(text), () => (dayFirst === undefined ? dayFirst = dayIsFirst(doc.text) : dayFirst)),
      size: sizeInText(plain(text), row.line),
    };
  };

  for (const f of named) count(f.link.el, f.url.href);
  let demos: PageDemo[] = named.map(({ link, url, file }) => {
    const name = withoutEnding(file), row = aboutRow(link);
    // (the game's own names end with the map, whatever that is called)
    return { url: url.href, name, map: (HLTV_NAME.test(name) && mapInName(name)) || row.map || mapInName(name), date: dateInName(name) || row.date, size: row.size };
  });

  let files = named.some((f) => f.rank > 0);
  if (!demos.length) files = (demos = inScripts(html, address)).length > 0;

  // links that only say that they are demos: "/match/69/demo/1", "download.php?id=69"
  if (!demos.length) {
    const said = links.filter(({ link, url }) => /\d/.test(url.pathname + url.search) && url.href !== here.href
      && (DEMO_WORD.test(unescapeUrl(url.pathname + url.search)) || DEMO_WORD.test(`${plain(doc.text.slice(link.el.from, Math.min(link.el.to, link.el.from + 200)))} ${link.title}`))).slice(0, MAX_DEMOS);
    for (const { link, url } of said) count(link.el, url.href);
    const seen = new Set<string>();
    for (const { link, url } of said) {
      const row = aboutRow(link);
      if (seen.has(url.href) || !(row.map || row.date)) continue;
      seen.add(url.href);
      const own = doc.text.slice(link.el.from, link.el.to);
      demos.push({ url: url.href, name: plain(row.text.replace(own, ' ')).slice(0, 120) || lastPart(url.pathname), map: row.map, date: row.date, size: row.size });
    }
  }

  const known = new Set(demos.map((d) => d.url));
  const others = links.filter(({ url }) => !known.has(url.href) && url.href !== here.href);
  return { demos, files, next: nextPage(doc, others, here), near: nearPages(doc, others, here) };
}

/** Pages that are drawn by a script often carry their data along: whole addresses of demos in it. */
function inScripts(html: string, address: string): PageDemo[] {
  const demos = new Map<string, PageDemo>(), ending = new RegExp(`^\\.dem(?:\\.${PACKED})?(?![\\w.])`, 'i');
  for (let at = html.indexOf('.dem'), n = 0; at >= 0 && n < MAX_DEMOS; at = html.indexOf('.dem', at + 4), n++) {
    const end = ending.exec(html.slice(at, at + 12));
    if (!end) continue;
    const before = html.slice(Math.max(0, at - 500), at), start = /^(?:https?:|\\?\/).*$/i.exec(before.slice(Math.max(...[' ', '"', "'", '<', '>', '(', ')', '\n', '\t'].map((c) => before.lastIndexOf(c))) + 1));
    if (!start) continue;
    let url: URL;
    try { url = new URL(decodeEntities(start[0] + end[0]).replace(/\\u002f/gi, '/').replace(/\\\//g, '/'), address); } catch { continue; }
    const file = lastPart(unescapeUrl(url.pathname)), name = withoutEnding(file);
    if (!/^https?:$/.test(url.protocol) || !DEMO_FILE.test(file)) continue;
    if (!demos.has(url.href)) demos.set(url.href, { url: url.href, name, map: mapInName(name), date: dateInName(name), size: 0 });
  }
  return [...demos.values()];
}

// ------------------------------------------------------------------ other pages

const NEXT = [/^(?:next|next page|older|older (?:demos|posts|entries|matches))(?: ?[›»→>]+)?$/i,
  /^(?:weiter|n[äa]chste(?: seite)?|suivante?|siguiente|pr[óo]xim[ao]|nast[ęe]pn[aye]|dal[šs][íi]e?|далее|вперед|следующая|след\.?|sonraki|volgende|nästa|urm[ăa]toare[ae]?|successiv[oa])(?: ?[›»→>]+)?$/i,
  /^[›→>]$/];
const PAGE_NUMBER = /(?:page|pag|pagina|seite|strana|sivu|paged|pg|p|start|offset)[=/_-]?(\d+)/i;

const sameSite = (a: URL, b: URL): boolean => {
  const [x, y] = [a, b].map((u) => u.hostname.replace(/^www\./, ''));
  return x === y || x.endsWith(`.${y}`) || y.endsWith(`.${x}`);
};

function nextPage(doc: Doc, links: { link: Link; url: URL }[], here: URL): string | null {
  const mine = links.filter(({ url }) => sameSite(url, here));
  const told = mine.find(({ link }) => /(?:^|\s)next(?:\s|$)/i.test(link.rel));
  if (told) return told.url.href;
  const texts = mine.map(({ link }) => (link.el.to - link.el.from > 40 ? '' : plain(doc.text.slice(link.el.from, link.el.to))));
  for (const words of NEXT) { const i = texts.findIndex((t) => words.test(t)); if (i >= 0) return mine[i].url.href; }
  // "1 2 3": the number after the one of this page
  const n = Number(PAGE_NUMBER.exec(here.pathname + here.search)?.[1] ?? 1) + 1;
  const i = texts.findIndex((t, j) => t === String(n) && PAGE_NUMBER.test(mine[j].url.pathname + mine[j].url.search));
  if (i >= 0) return mine[i].url.href;
  const last = texts.findIndex((t) => /^(?:»|>>)$/.test(t));
  return last >= 0 ? mine[last].url.href : null;
}

function nearPages(doc: Doc, links: { link: Link; url: URL }[], here: URL): string[] {
  const marks = new Map<string, number>();
  for (const { link, url } of links) {
    if (!sameSite(url, here) || /\.(?:css|js|png|jpe?g|gif|ico|svg|xml|zip|rar|exe|pdf)$/i.test(url.pathname)) continue;
    const words = `${url.hostname === here.hostname ? '' : url.hostname} ${unescapeUrl(url.pathname)} ${plain(doc.text.slice(link.el.from, Math.min(link.el.to, link.el.from + 100)))}`;
    const mark = DEMO_WORD.test(words) ? 2 : /(?:^|[^a-z])(?:match(?:es)?|pugs?|results?|stats|downloads?|files?|records?|recordings?)(?:[^a-z]|$)/i.test(words) ? 1 : 0;
    if (mark > (marks.get(url.href) ?? 0)) marks.set(url.href, mark);
  }
  return [...marks].sort((a, b) => b[1] - a[1]).map(([href]) => href).slice(0, 4);
}
