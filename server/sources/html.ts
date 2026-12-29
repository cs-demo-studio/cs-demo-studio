// A page of any web site as text and links. The parser is small and takes what comes: pages leave out end
// tags, nest them wrongly, and may be made to keep the program busy. It takes time in proportion to the
// length of the page, and there are limits for links, for their length and for depth.

export interface El {
  tag: string;
  up: El | null;
  depth: number;
  /** Its text in Doc.text. */
  from: number;
  to: number;
}
/** A cell of a table, and over how many columns and rows it goes. */
export interface Cell { el: El; wide: number; high: number }
/** A heading: h1 to h3. `box`: what it stands in. */
export interface Heading { at: number; size: number; text: string; box: El }
export interface Link {
  el: El;
  href: string;
  /** What it says besides its text (title, aria-label). */
  title: string;
  rel: string;
  cls: string;
  download: string;
  /** `frame`: the page shows that page inside it; `refresh`: it sends the reader there. */
  kind: 'link' | 'frame' | 'refresh';
}
export interface Doc {
  /** What a person can read. A line ends with "\n", a cell of a table begins and ends with "\t". */
  text: string;
  links: Link[];
  /** <time datetime="...">, by its place in the text. */
  times: { at: number; value: string }[];
  /** The cells of its tables. */
  cells: Cell[];
  title: string;
  /** Its first heading and those of its parts. (Not one that is a link to another page and nothing else, such as the title of a
   *  news item.) */
  heads: Heading[];
  /** Where all its headings stand. */
  headsAt: number[];
  base: string;
}

const MAX_LINKS = 50_000;
const MAX_DEPTH = 200;
const MAX_HREF = 2_000;
const MAX_BASE = 500;
const MAX_HEADINGS = 500;

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'frame', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
/** A line ends where one of these begins or ends. */
const LINES = new Set(['address', 'article', 'aside', 'blockquote', 'br', 'dd', 'div', 'dl', 'dt', 'fieldset', 'figure', 'footer', 'form', 'h1', 'h2', 'h3', 'h4',
  'h5', 'h6', 'header', 'hr', 'li', 'main', 'nav', 'ol', 'p', 'pre', 'section', 'table', 'tbody', 'tfoot', 'thead', 'tr', 'ul']);
/** Pages leave out these end tags: what ends when such an element begins, and how far up that goes. */
const ENDS = new Map<string, { these: string[]; within: string[] }>([
  ['tr', { these: ['tr', 'td', 'th'], within: ['table'] }],
  ['td', { these: ['td', 'th'], within: ['tr', 'table'] }],
  ['th', { these: ['td', 'th'], within: ['tr', 'table'] }],
  ['li', { these: ['li'], within: ['ul', 'ol'] }],
  ['dt', { these: ['dt', 'dd'], within: ['dl'] }],
  ['dd', { these: ['dt', 'dd'], within: ['dl'] }],
  ['p', { these: ['p'], within: ['div', 'td', 'th', 'li', 'dd', 'article', 'section', 'blockquote', 'form', 'center', 'main', 'table'] }],
  ['a', { these: ['a'], within: ['td', 'th', 'table'] }],
]);

/** The letters from 0xC0 on, as older pages write them. */
const LETTERS = ('Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute '
  + 'Ucirc Uuml Yacute THORN szlig agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash '
  + 'ugrave uacute ucirc uuml yacute thorn yuml').split(' ');
const NAMED = new Map([...LETTERS.map((n, i): [string, string] => [n, String.fromCharCode(0xc0 + i)]), ...Object.entries({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', middot: '·', bull: '·', ndash: '-', mdash: '-', hellip: '...',
  raquo: '»', laquo: '«', rsaquo: '›', lsaquo: '‹', rarr: '→', larr: '←' })]);

export function decodeEntities(s: string): string {
  if (!s.includes('&')) return s;
  return s.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]{2,8}));/gi, (all, dec?: string, hex?: string, name?: string) => {
    if (name) return NAMED.get(name) ?? NAMED.get(name.toLowerCase()) ?? all;
    const code = dec ? Number(dec) : parseInt(hex!, 16);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all;
  });
}

/** One line of text, without the spaces that a page is laid out with. */
export const plain = (s: string): string => s.replace(/\s+/g, ' ').trim();

const BETWEEN = /[\s/]+/y;
const ATTRIBUTE = /([^\s=>"'/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"']+)))?/y;
type Attributes = Record<string, string | undefined>;

/** Where a link or a button leads. Some keep the address for a script. */
function addressOf(at: Attributes): string {
  const href = at.href?.trim() ?? '';
  if (href && !/^(?:#|javascript:)/i.test(href)) return href;
  for (const k of ['data-downloadurl', 'data-href', 'data-url', 'data-link']) if (at[k]) return at[k].trim();
  // onclick="location.href='get.php?id=5'"
  const script = `${href.slice(0, 500)} ${(at.onclick ?? '').slice(0, 500)}`, goes = /location|open/.test(script) ? /[/.?]/ : /[/?]/;
  return script.split(/['"]/).find((q, i) => i % 2 === 1 && goes.test(q) && !/\s/.test(q)) ?? '';
}

/** "colspan=3". */
const spanOf = (said: string | undefined, most: number): number => Math.min(most, Math.max(1, Number(said) || 1));

export function readDoc(html: string, address: string): Doc {
  const links: Link[] = [], times: Doc['times'] = [], cells: Cell[] = [], heads: El[] = [], open = new Map<string, number>();
  const root: El = { tag: '', up: null, depth: 0, from: 0, to: 0 };
  // (`text` is only added to: looking into it on the way would copy all of it each time)
  let text = '', said = '', title = '', now = root, base = '', pre = 0, i = 0;

  const say = (s: string) => { text += said = pre ? s : s.replace(/\s+/g, ' '); };
  const end = (el: El) => {
    // (everything inside it that is still open ends with it)
    for (let e = now; e.up; e = e.up) {
      e.to = text.length;
      open.set(e.tag, open.get(e.tag)! - 1);
      if (e.tag === 'pre') pre--;
      if (e === el) { now = e.up; return; }
    }
  };
  const addLink = (el: El, href: string, at: Attributes, kind: Link['kind']) => {
    if (href && href.length <= MAX_HREF && links.length < MAX_LINKS) links.push({ el, href, title: plain(`${at.title ?? ''} ${at['aria-label'] ?? ''}`), rel: at.rel ?? '', cls: at.class ?? '', download: at.download ?? '', kind });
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
    const tag = name[2].toLowerCase(), at = Object.create(null) as Attributes;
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
    // (the first letter of a word can have a colour of its own: "<font color=red>D</font>emos")
    const capital = !!name[1] && now.tag === tag && text.length - now.from === 1 && /^\p{L}$/u.test(said) && /\p{Ll}/u.test(html[i] ?? '');
    if (LINES.has(tag)) text += '\n'; else if (tag === 'td' || tag === 'th') text += '\t'; else if (tag !== 'wbr' && !capital) text += ' ';

    if (name[1]) {
      // (web browsers end any heading with the end tag of any other: "<h2>Demos</h1>")
      if (/^h[1-6]$/.test(tag)) { for (let e = now; e.up; e = e.up) if (/^h[1-6]$/.test(e.tag)) { end(e); break; } } else if (open.get(tag)) for (let e = now; e.up; e = e.up) if (e.tag === tag) { end(e); break; }
      continue;
    }
    if (tag === 'script' || tag === 'style' || tag === 'textarea' || tag === 'title') {
      const close = new RegExp(`</${tag}`, 'gi');
      close.lastIndex = i;
      const e = close.exec(html)?.index ?? html.length;
      if (tag === 'title') title ||= plain(decodeEntities(html.slice(i, Math.min(e, i + 300))));
      i = e;
      continue;
    }
    if (tag === 'base' && !base && at.href && at.href.length <= MAX_BASE) { try { base = new URL(at.href, address).href; } catch { /* not one */ } }
    if (tag === 'time' && at.datetime) times.push({ at: text.length, value: at.datetime });
    if (tag === 'img' && at.alt) say(at.alt);
    if (tag === 'link' && /\bnext\b/i.test(at.rel ?? '')) addLink(root, at.href ?? '', at, 'link');
    if (tag === 'meta' && /^refresh$/i.test(at['http-equiv'] ?? '')) addLink(root, /url\s*=\s*['"]?([^'"\s]+)/i.exec((at.content ?? '').slice(0, 500))?.[1] ?? '', at, 'refresh');
    if (tag === 'frame' || tag === 'iframe') addLink(root, at.src ?? '', at, 'frame');
    // (a menu that is one picture)
    if (tag === 'area') addLink({ tag, up: now, depth: now.depth + 1, from: text.length, to: text.length }, addressOf(at), { ...at, title: at.title || at.alt }, 'link');
    if (VOID.has(tag)) continue;
    const rule = ENDS.get(tag);
    if (rule?.these.some((t) => open.get(t))) {
      let over: El | null = null;
      for (let e = now; e.up && !rule.within.includes(e.tag); e = e.up) if (rule.these.includes(e.tag)) over = e;
      if (over) end(over);
    }
    // (nobody nests so deep: these are end tags that were left out)
    if (now.depth >= MAX_DEPTH) end(now);
    now = { tag, up: now, depth: now.depth + 1, from: text.length, to: text.length };
    open.set(tag, (open.get(tag) ?? 0) + 1);
    if (tag === 'pre') pre++;
    if (tag === 'td' || tag === 'th') cells.push({ el: now, wide: spanOf(at.colspan, 50), high: spanOf(at.rowspan, 500) });
    if (/^h[1-3]$/.test(tag)) heads.push(now);
    if (tag === 'a' || tag === 'button') addLink(now, addressOf(at), at, 'link');
  }
  for (let e: El | null = now; e; e = e.up) e.to = text.length;
  // the headings that are no links
  const textOf = (el: El): string => plain(text.slice(el.from, Math.min(el.to, el.from + 300))), here = address.split('#')[0], own: Heading[] = [];
  let l = 0;
  for (const h of heads) {
    if (own.length >= MAX_HEADINGS) break;
    let inside = false;
    for (let e = h.up, n = 0; e && n < 6; e = e.up, n++) inside ||= e.tag === 'a';
    while (l < links.length && links[l].el.from < h.from) l++;
    const link = links[l], all = textOf(h);
    let elsewhere = false;
    if (link && link.el.from < h.to && textOf(link.el) === all) { try { elsewhere = new URL(link.href, base || address).href.split('#')[0] !== here; } catch { elsewhere = true; } }
    if (all && !inside && !elsewhere) own.push({ at: h.from, size: Number(h.tag[1]), text: all, box: h.up ?? root });
  }
  return { text, links, times, cells, title, heads: own, headsAt: heads.map((h) => h.from), base: base || address };
}

/** Web browsers write the letters in the query of a link the way the page is encoded. */
export function queryEncoder(charset: string | undefined): (href: string) => string {
  if (!charset || /^utf-?8$/i.test(charset)) return (href) => href;
  const bytes = new Map<string, string>();
  try {
    const decoder = new TextDecoder(charset);
    for (let b = 128; b < 256; b++) bytes.set(decoder.decode(Uint8Array.of(b)), `%${b.toString(16).toUpperCase()}`);
  } catch { return (href) => href; }
  return (href) => {
    const q = href.indexOf('?');
    return q < 0 ? href : href.slice(0, q) + href.slice(q).replace(/[^\x00-\x7f]/g, (c) => bytes.get(c) ?? c);
  };
}
