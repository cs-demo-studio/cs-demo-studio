// Which links of a page may be followed. The page of a panel can have links that delete a recording or stop a server, and nobody
// knows such words in every language. So this goes by how pages are made: a command is called the same in every row, and its
// address says what it does. What differs from row to row is a name. Words help where they are known (words.ts).
//
// Without a click the program only opens what is known to be harmless as a whole (harmless, mayBePage). Everything else is
// listed for a click, unless it is a command or looks like one (judge).
import { mapsInText } from './facts.ts';
import type { Link } from './html.ts';
import { about, ACTS, DEMO, DOES, FRESH, GET, LISTS, LOADS, NUMBER, SHOWS, STRONG, UNKNOWN, unknownWords, wordsOf } from './words.ts';

export interface PageLink {
  link: Link;
  url: URL;
  text: string;
}

// ------------------------------------------------------------------ addresses

export function unescapeUrl(s: string): string { if (!s.includes('%') && !s.includes('+')) return s; try { return decodeURIComponent(s.replace(/\+/g, ' ')); } catch { return s; } }
/** A path without its last part. */
export const folderOf = (path: string): string => path.slice(0, path.lastIndexOf('/', path.length - 2) + 1);
/** The folder that a page is in: "/demos/" for "/demos/" and for "/demos/index.php". */
export const pageFolder = (here: URL): string => here.pathname.slice(0, here.pathname.lastIndexOf('/') + 1);

/** Of an address with more folders than this, only the end is read. */
const MAX_FOLDERS = 10;
export function endOf(path: string): string {
  let from = path.length;
  for (let n = 0; n < MAX_FOLDERS && from > 0; n++) from = path.lastIndexOf('/', from - 1);
  return unescapeUrl(from > 0 ? path.slice(from) : path);
}
/** The path of a link without the folder that this page is in. */
export function within(url: URL, here: URL): string { const f = pageFolder(here); return endOf(f.length > 1 && url.pathname.startsWith(f) ? url.pathname.slice(f.length - 1) : url.pathname); }

/** Whether a question is another one at every visit: the number of a session. */
export const isPassing = (k: string, v: string): boolean => /^(?:sid|phpsessid|session_?id|oscsid|zenid|_?wpnonce|nonce|csrf|(?:csrf)?_?token)$/i.test(k) || (/^s(?:ess(?:ion)?)?$/i.test(k) && /^[0-9a-f]{32}$/i.test(v));

/** What a link asks for that this page did not. (A link is looked at several times, and a page can ask for a lot itself.) */
const questions = new WeakMap<URL, [string, string][]>(), ofPage = new WeakMap<URL, Map<string, string>>();
export function asked(url: URL, here: URL): [string, string][] {
  if (!url.search) return [];
  let list = questions.get(url);
  if (!list) {
    let own = ofPage.get(here);
    if (!own) ofPage.set(here, own = new Map([...here.searchParams].reverse()));
    questions.set(url, list = [...url.searchParams].filter(([k, v]) => own.get(k) !== v && !isPassing(k, v)));
  }
  return list;
}

/** Names of questions whose answer says what to do, and those that choose a page as well. */
const TO_DO = /^(?:a|act|action|do|cmd|command|op|opt|task|func|function|method|exec|run|set|go)$/i;
const CHOOSES = /^(?:[a-z]|page|site|mode|type|view|section|module?|area|tab|content|load|display|pa)$/i;
const chooses = (k: string): boolean => TO_DO.test(k) || CHOOSES.test(k);
/** The answers of these only put a list in another order. */
const SORTS = /^(?:sort|order)(?:_?(?:by|order|dir))?$|^(?:by|dir|direction|ordering)$/i;
/** Names of questions that say nothing by themselves: it is the answer that counts. */
const PLAIN_KEY = /^(?:[a-z]|[a-z]id|offset|limit|start|start_?from|per_?page|per|step|count|do|act|action|op|opt|option|com|task|cmd|func|item_?id|mod|module?|set|go|inc|include|content|plugin|app|controller|method|display|layout|site|area|tab|node|load|order(?:_?(?:by|dir))?|ordering|direction|where|pa|d_op|req)$/i;

/** What a link asks for, without the numbers and names: "a=get&id" is not "a=view&id", but "server=public" is "server=mix". */
export const asksOf = (url: URL): string => [...url.searchParams].map(([k, v]) => (v && v.length < 30 && !(about(v) & (UNKNOWN | NUMBER)) && (chooses(k) || about(v) & GET) ? `${k}=${v}` : k)).join('&');
/** Links of one kind differ only in the last part of their path and in the numbers and names they ask for. */
export const kindOf = (u: URL): string => `${u.origin}${folderOf(u.pathname).replace(/\d+/g, '#')}?${asksOf(u)}`;
/** (A script is the same one in every row.) */
export const formOf = (u: URL): string => (u.search ? `${u.origin}${u.pathname.replace(/\d+/g, '#')}?${asksOf(u)}` : kindOf(u));

// ------------------------------------------------------------------ names and commands

/** "Rapid vs Nexus", "Rapid - Nexus", a map, a day: nobody calls a command so. */
const VERSUS = /[\p{L}\d][\s_-]+(?:vs?|versus|x|gegen|kontra|contra|против)\.?[\s_-]+[\p{L}\d]|\p{L}\s+[-:\u2013\u2014]\s+\p{L}/iu;
const DAY = /\d{1,4}[-./]\d{1,2}[-./]\d{1,4}/;
export const isNamed = (s: string): boolean => VERSUS.test(s) || DAY.test(s) || mapsInText(s).length > 0;

/** Whether a text, or one part of an address, says that something is done: "delete", "Stop recording", "delete_entry". Beside
 *  the words of a name such a word means nothing: "Kill Squad vs Rapid", "Kill-Zone". */
function isCommand(s: string, name = false): boolean {
  const all = about(s);
  // (letters and digits at random, as in a signature, can spell anything)
  if (!(all & ACTS) || (/^[\w=~-]{4,}$/.test(s) && /\d/.test(s) && /[a-z]/.test(s) && /[A-Z]/.test(s))) return false;
  return !(all & UNKNOWN) || (!name && !!(all & STRONG) && !VERSUS.test(s) && unknownWords(s) < 2);
}
/** Whether a question of an address does. ("server=kill-zone" and "cup=purge" are only names.) */
const asksToDo = (k: string, v: string, name = false): boolean => v !== '0' && !SORTS.test(k) && ((k !== 'off' && isCommand(k)) || ((chooses(k) || !!(about(k) & UNKNOWN)) && isCommand(v, name)));

/** What a link says: its text, or the title of its picture. */
const saysOf = (l: PageLink): string => (/\p{L}{2}/u.test(l.text) ? l.text : l.link.title || l.text);

/** Tells the names on a page from everything else: what the links of one form are called differs from row to row. (One row can
 *  have "Stop recording" and the next one "Delete recording": of names, few have such words.) */
export function namesOn(links: readonly PageLink[], rowOf: (l: PageLink) => unknown): (l: PageLink) => boolean {
  type Form = { rows: Set<unknown>; called: Map<string, Set<unknown>>; named: boolean };
  let forms: Map<string, Form> | null = null;
  const called = (l: PageLink): string => saysOf(l).toLowerCase().replace(/\d+/g, '#');
  const read = (): Map<string, Form> => {
    const all = new Map<string, Form>();
    for (const l of links) {
      const f = formOf(l.url), row = rowOf(l), says = called(l), form = all.get(f) ?? { rows: new Set(), called: new Map(), named: false };
      all.set(f, form);
      form.rows.add(row);
      const rows = form.called.get(says);
      if (rows) rows.add(row); else form.called.set(says, new Set([row]));
    }
    for (const f of all.values()) f.named = f.rows.size > 1 && f.called.size * 2 > f.rows.size && [...f.called.keys()].filter((s) => about(s) & (ACTS | DOES)).length * 2 < f.called.size;
    return all;
  };
  return (l) => {
    const says = saysOf(l);
    if (isNamed(says)) return true;
    if (!/\p{L}{2}/u.test(says)) return false;
    const form = (forms ??= read()).get(formOf(l.url)), mine = form?.called.get(called(l));
    return !!form?.named && !!mine && mine.size * 2 <= form.rows.size;
  };
}

/** One word alone that nobody knows. */
const isStrange = (word: string): boolean => /^\p{L}+$/u.test(word) && !!(about(word) & UNKNOWN);
const isNumber = (s: string): boolean => /^\d+$/.test(s);

/** `fine`: it shows something or hands it out. `command`: it does something else, or it looks so. `maybe`: a word that nobody
 *  knows stands where a command can stand, and only the name that the link is called speaks for it, or that it is a file. */
export type Verdict = 'fine' | 'maybe' | 'command';

/** What a link does. `file`: the demo file that it names, `itself`: its address is the one of that file. */
export function judge(l: PageLink, here: URL, isName: (l: PageLink) => boolean, file = '', itself = false): Verdict {
  const without = (s: string): string => (file ? s.split(file).join(' ') : s).trim(), says = without(saysOf(l)), title = without(l.link.title);
  const what = about(says), name = isName(l), parts = without(within(l.url, here)).split('/').map((p) => p.trim()).filter(Boolean), asks = asked(l.url, here).map(([k, v]): [string, string] => [k, without(v)]);
  // (what is called by the name of the file is the file)
  const told = !!(what & LOADS) || (!!file && l.text.includes(file)) || (!!(what & (DEMO | GET)) && !(what & UNKNOWN));
  if (isCommand(says, name) || (!name && !told && isCommand(title))) return 'command';
  // (a folder with files in it can be called after a team)
  if (parts.some((p) => isCommand(p, name || told || itself) && !(itself && wordsOf(p).length > 1)) || asks.some(([k, v]) => asksToDo(k, v, name || told))) return 'command';
  // "Start", "Upload demo", and "Hide" with the address "/hide/17": it is called after what it does
  const echo = !name && !told && echoes(says, [...parts.map((p) => p.replace(/\.\w{2,5}$/, '')), ...asks.flat()]);
  if (itself) return echo ? 'maybe' : 'fine';
  if (echo || (!name && !(what & LOADS) && what & DOES)) return 'command';
  if (told) return 'fine';
  // "/demo/17/skasuj", "/demo/skasuj/17", "?a=skasuj&id=17", "?skasuj=17", and "/demo/17/private", "?cmd=3" where the text does
  // not help
  const silent = !!(what & UNKNOWN) || !(what & ~NUMBER), shows = (p: string): boolean => !!(about(p) & (SHOWS | GET | DEMO | LISTS)) || !/^\p{L}+$/u.test(p);
  const path = endOf(l.url.pathname).split('/').filter(Boolean).map((p) => (file && p.includes(file) ? '0' : p));
  const strange = path.some((p, i) => i > 0 && (isNumber(path[i - 1]) || isNumber(path[i + 1] ?? '')) && (isStrange(p) || (!!(what & UNKNOWN) && isNumber(path[i - 1]) && !shows(p))) && !`${here.pathname}/`.includes(`/${p}/`))
    || asks.some(([k, v]) => { const key = about(k), known = !(key & UNKNOWN) || !!(key & (GET | DEMO)) || PLAIN_KEY.test(k); return (isStrange(v) && (!known || chooses(k))) || (!known && (!v || isNumber(v))) || (silent && TO_DO.test(k) && isNumber(v)); });
  return !strange ? 'fine' : name ? 'maybe' : 'command';
}

/** Whether a link is called by one or two words, and one that nobody knows stands in its address as well. */
function echoes(says: string, parts: string[]): boolean {
  const words = wordsOf(says);
  if (!words.length || words.length > 3) return false;
  const whole = words.join(' ');
  return parts.some((p) => { const said = wordsOf(p).join(' '); return !!said && !!(about(said) & UNKNOWN) && (said === whole || (words.length < 3 && words.includes(said))); });
}

// ------------------------------------------------------------------ links that the program opens by itself

/** "Demos" is a category, "demo" can be a single one. */
const SEVERAL = /^(?:\p{L}*(?:demos|matches|results|files|downloads|records|recordings)|replays|povs|dema|demki|demek|demok|demolar\p{L}*|демки|демок|демос)$/u;
const several = (s: string): boolean => wordsOf(s).some((w) => SEVERAL.test(w));

/**
 * Whether the program may open a link that nobody has clicked, to look for demos there. All that the link says must be known to
 * be harmless, and its address must not tell what to do: a number behind "cmd" can be anything. When the text has other words,
 * the address alone must say that it is the page of the demos.
 */
export function harmless(l: PageLink, here: URL): boolean {
  const { url } = l, says = about(l.text), parts = within(url, here).split('/').filter(Boolean), last = about((parts.at(-1) ?? '').replace(/\.\w{2,5}$/, '')), path = about(parts.join(' ')), asks = asked(url, here);
  if (isCommand(l.text) || isCommand(l.link.title) || parts.some((p) => isCommand(p)) || /\.dem(?![a-z])/i.test(unescapeUrl(url.pathname + url.search))) return false;
  const aboutDemos = (v: string): boolean => { const a = about(v); return !!(a & (DEMO | LISTS)) && !(a & (UNKNOWN | NUMBER | DOES)); };
  for (const [k, v] of asks) {
    const a = about(v), key = about(k);
    if ((key | a) & ACTS || key & DOES || (a & FRESH && TO_DO.test(k)) || (says & FRESH && a & NUMBER)) return false;
    // ("?self-demos", "?/forum/3-demos/": the question itself is the answer)
    if (!v && key & (DEMO | LISTS) && !(key & (DOES | FRESH)) && !(says & UNKNOWN)) continue;
    if (aboutDemos(v)) continue;
    // ("?new=1", "?hltv=yes")
    if (key & FRESH || (key & DEMO && !(a & SHOWS) && v !== 'all')) return false;
    // ("?option=com_docman": a part of Joomla)
    if (key & UNKNOWN && !PLAIN_KEY.test(k)) return false;
    if (a & UNKNOWN && !(/^option$/i.test(k) && /^com_[a-z]+$/i.test(v))) return false;
    if (TO_DO.test(k) && v && !(a & (SHOWS | LOADS)) && (a & NUMBER || !asks.some(([, w]) => aboutDemos(w)))) return false;
  }
  // the number of one file or one match, not of a category
  const demos = !(says & UNKNOWN) && several(l.text);
  if (last & (GET | LISTS) && !(last & DEMO) && asks.some(([k, v]) => /\d/.test(v) && (last & GET ? !/cat|dir|folder|section|forum/i.test(k) : !demos && /^(?:[a-z]?id|file_?id)$/i.test(k)))) return false;
  // ("/rapid-demos/" with the text "Rapid demos": the title of a page)
  if (says & DEMO && says & UNKNOWN && !(says & (DOES | FRESH)) && several(l.text) && !url.search && wordsOf(parts.at(-1) ?? '').join(' ') === wordsOf(l.text).join(' ')) return true;
  // (a number behind a word like "server" only chooses which demos are shown)
  const only = (k: string): boolean => !(about(k) & (UNKNOWN | DEMO | GET)) && !chooses(k) && !PLAIN_KEY.test(k);
  if (says & UNKNOWN) return !(path & (UNKNOWN | NUMBER)) && (!!(last & (DEMO | LISTS)) || asks.some(([, v]) => aboutDemos(v))) && asks.every(([k, v]) => !/\d/.test(v) || (only(k) && !(says & DOES)));
  // ("Next map", "/hltv/new", "/newmatch": what comes then is something else on a server. "/load/" with the files is a page of uCoz.)
  if (((says & FRESH && !(says & (DEMO | LISTS))) || (last & FRESH && !(says & LISTS))) && !several(parts.at(-1) ?? '') && !asks.some(([, v]) => aboutDemos(v))) return false;
  // (what the text says may stand in the address in other words, "/nashi-demki/", "/start.php?page=demos", but not as one of its
  // own: "/hltv/record")
  return !(path & UNKNOWN) || (!!(says & (DEMO | LISTS)) && (!(last & UNKNOWN) || !!(last & (DEMO | LISTS)) || asks.some(([k, v]) => chooses(k) && aboutDemos(v))));
}

const PAGE = '(?:page|paged|pages|pg|p|pag|pagina|page_?(?:no|nr|num)|seite|strona|str|strana|stranka|sayfa|sivu|sida|side|oldal|hoja|folha|blatt|np|cpage)';
export const PAGE_LINK = new RegExp(`[?&;](?:${PAGE}|(?:row|limit)?start|offset|from|skip|st|off)=\\d+|/(?:page|seite|strona|strana|stranka|pagina|sayfa|oldal|hoja|p)[/_:-]?\\d+|/(?:index|list|browse|archive|offset)/\\d+`, 'i');
const PAGE_KEY = new RegExp(`^${PAGE}$`, 'i');
const PAGE_NUMBER = new RegExp(`[?&;]${PAGE}=(\\d{1,5})(?!\\d)|/(?:page|seite|strona|strana|pagina)[/_-]?(\\d{1,5})(?!\\d)`, 'i');
/** Which page of a list this is. */
export const numberOf = (url: URL): number => { const m = PAGE_NUMBER.exec(url.pathname + url.search); return Number(m?.[1] ?? m?.[2]) || 1; };

/** Whether a link can lead to the next page: it says so by "rel" or in the way of a page number, or it asks for nothing
 *  that is not known. A "2" in the row of a demo is about that demo. */
export function mayBePage(l: PageLink, here: URL, besideDemo: boolean): boolean {
  const { url } = l;
  if (isCommand(within(url, here).split('/').filter(Boolean).at(-1) ?? '')) return false;
  const sure = PAGE_LINK.test(url.pathname + url.search) || /(?:^|\s)next(?:\s|$)/i.test(l.link.rel);
  return asked(url, here).every(([k, v]) => {
    if (!v || v === '0' || SORTS.test(k)) return true;
    const a = about(v);
    if (asksToDo(k, v)) return false;
    return sure || (!(TO_DO.test(k) && (a & UNKNOWN || !(a & (SHOWS | DEMO | LISTS)))) && !(about(k) & UNKNOWN && a & UNKNOWN) && !(besideDemo && /\d/.test(v)));
  });
}

/** Whether "2" is one of several numbers that are no pages: "Start HLTV: 1 2 3" with "?rec=1", "?rec=2" and "?rec=3". In a list of
 *  pages the first one is this page, or its question is called "page" or the like. `first`: the links that are called "1". */
export function countsSomethingElse(url: URL, here: URL, number: number, first: readonly URL[]): boolean {
  const same = asked(url, here).filter(([k, v]) => isNumber(v) && Number(v) === number + 1 && !PAGE_KEY.test(k));
  return same.some(([k]) => first.some((u) => u.pathname === url.pathname && u.searchParams.get(k) === String(number)));
}
