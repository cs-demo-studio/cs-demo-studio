// What a link of a page does. The page of a panel can have links that delete a recording or stop a server, and nobody knows such
// words in every language. So the program follows a link only after a click: on a demo in the list, or on a page in "Add a site".
// (It goes on to the next page of a list by itself: mayBePage.)
//
// A link is listed as a demo unless something that is known speaks against it: the words of a command, or of something else.
// A word that nobody knows makes it doubtful, no more: such a link counts when there is hardly a better one.
import { mapsInText } from './facts.ts';
import type { Link } from './html.ts';
import { about, ACTS, DEMO, DOES, GET, LISTS, LOADS, NUMBER, PAGE, SHOWS, STRONG, UNKNOWN, unknownWords, wordsOf } from './words.ts';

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

/** Of an address with more folders than this, only the end is read, and of its questions the first ones are compared. */
const MAX_FOLDERS = 10;
const MAX_ASKED = 8;
export function endOf(path: string): string {
  let from = path.length;
  for (let n = 0; n < MAX_FOLDERS && from > 0; n++) from = path.lastIndexOf('/', from - 1);
  return unescapeUrl(from > 0 ? path.slice(from) : path);
}
/** The path of a link without the folder that this page is in. */
export function within(url: URL, here: URL): string { const f = pageFolder(here); return endOf(f.length > 1 && url.pathname.startsWith(f) ? url.pathname.slice(f.length - 1) : url.pathname); }

/** Whether a question is another one at every visit: the number of a session, or the moment. */
export const isPassing = (k: string, v: string): boolean => /^(?:sid|phpsessid|session_?id|oscsid|zenid|_?wpnonce|nonce|csrf|(?:csrf)?_?token|refresh|tmstv)$/i.test(k) || (/^s(?:ess(?:ion)?)?$/i.test(k) && /^[0-9a-f]{32}$/i.test(v));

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
/** The parts of a path, as many as are read. */
const pathOf = (u: URL): string[] => endOf(u.pathname).split('/').filter(Boolean);

// ------------------------------------------------------------------ names and commands

/** "Rapid vs Nexus", "Rapid - Nexus", a map, a day: nobody calls a command so. */
const VERSUS = /[\p{L}\d][\s_-]+(?:vs?|versus|x|gegen|kontra|contra|против)\.?[\s_-]+[\p{L}\d]|\p{L}\s+[-:\u2013\u2014]\s+\p{L}/iu;
const DAY = /\d{1,4}[-./]\d{1,2}[-./]\d{1,4}/;
export const isNamed = (s: string): boolean => VERSUS.test(s) || DAY.test(s) || mapsInText(s).length > 0;
/** Letters and digits at random, as in a signature, can spell anything. */
const isRandom = (s: string): boolean => /^[\w=~-]{4,}$/.test(s) && /\d/.test(s) && /[a-z]/.test(s) && /[A-Z]/.test(s);

/** Whether a text, or one part of an address, says that something is done. `sure`: all of it is known, "delete", "Stop HLTV",
 *  "deleteDemo17". `likely`: beside one word that is not, "Stop recording", "delete_entry". (Not "kill" or "drop": servers and
 *  teams are called "Kill-Zone" and "Drop Zone".) */
export function commandIn(s: string): '' | 'likely' | 'sure' {
  const all = about(s);
  if (!(all & ACTS)) return '';
  const strange = all & UNKNOWN ? unknownWords(s) : 0;
  if (!strange) return 'sure';
  return all & STRONG && strange < 2 && !VERSUS.test(s) && !isRandom(s) ? 'likely' : '';
}

/** Whether a text can be nothing but a command: "Delete", "Stop HLTV", "Stop recording". ("Kick-Off Cup" is a name, and "Match
 *  report" may be anything.) */
function isCommand(s: string): boolean {
  const how = commandIn(s), all = about(s), words = how ? wordsOf(s) : [];
  return how === 'likely' || (how === 'sure' && (words.length === 1 || !!(all & STRONG) || (!!(all & DEMO) && words.length < 3) || (!!(all & (DEMO | LISTS)) && !!(about(words[0]) & ACTS))));
}

/** What a link says: its text, or the title of its picture. */
export const saysOf = (l: PageLink): string => (/\p{L}{2}/u.test(l.text) ? l.text : l.link.title || l.text);

/** Which words of the links on a page are names: those that differ from row to row. A command is the same in every row. */
export interface Names {
  /** Whether a link is called by a name. */
  text(l: PageLink): boolean;
  /** Whether names stand at a place of its address: the number of a part of its path, or a question. */
  at(l: PageLink, place: number | string): boolean;
}

/** In how many rows there is something, and in which ones each word stands. */
class Column {
  readonly rows = new Set<unknown>();
  readonly words = new Map<string, Set<unknown>>();
  add(word: string, row: unknown): void { this.rows.add(row); const rows = this.words.get(word); if (rows) rows.add(row); else this.words.set(word, new Set([row])); }
}
function columnOf(all: Map<string, Column>, key: string): Column { let c = all.get(key); if (!c) all.set(key, c = new Column()); return c; }

export function namesOn(links: readonly PageLink[], rowOf: (l: PageLink) => unknown): Names {
  const once = <T>(make: () => T): (() => T) => { let it: T | undefined; return () => (it ??= make()); };
  const plainly = (s: string): string => s.toLowerCase().replace(/\d+/g, '#');
  // ("Quarterfinal 1" to "Quarterfinal 4" are four names, "HLTV 1" and "HLTV 2" are not)
  const wordAt = (s: string): string => (about(s) & UNKNOWN && !(about(s) & (ACTS | DOES)) ? s.toLowerCase() : plainly(s));

  // what the links of one form are called
  const forms = once(() => { const all = new Map<string, Column>(); for (const l of links) columnOf(all, formOf(l.url)).add(wordAt(saysOf(l)), rowOf(l)); return all; });
  // (one row can have "Stop recording" and the next one "Delete recording": of names, few have such words)
  const named = new Map<Column, boolean>();
  const holdsNames = (c: Column): boolean => { let it = named.get(c); if (it === undefined) named.set(c, it = c.rows.size > 1 && c.words.size * 2 > c.rows.size && [...c.words.keys()].filter((s) => about(s) & (ACTS | DOES)).length * 2 < c.words.size); return it; };

  // what stands at one place of the addresses that have all the rest in common, but for numbers and unknown words
  const rest = (s: string): string => (about(s) & UNKNOWN ? 'w' : plainly(s));
  function readAddress(u: URL): { places: (number | string)[]; words: string[]; key: (i: number) => string } {
    const path = pathOf(u), asks = [...u.searchParams].slice(0, MAX_ASKED), words = [...path, ...asks.map(([, v]) => v)], known = words.map(rest);
    const places = [...path.keys(), ...asks.map(([k]) => `?${k}`)], join = (at: number): string => `${u.origin} ${known.map((w, i) => `${i < path.length ? '/' : `${places[i]}=`}${i === at ? 'w' : w}`).join('')}`;
    const all = join(-1);
    return { places, words, key: (i) => `${places[i]} ${known[i] === 'w' ? all : join(i)}` };
  }
  const columns = once(() => {
    const all = new Map<string, Column>();
    for (const l of links) { const { words, key } = readAddress(l.url), row = rowOf(l); words.forEach((w, i) => { if (/\p{L}/u.test(w)) columnOf(all, key(i)).add(wordAt(w), row); }); }
    return all;
  });
  // (also when one of them is known: "/demos/public/90" and "/demos/deathmatch/89". But "/demo/90/players" says nothing about
  // "/demo/90/xyz", nor "?do=forum" about "?do=xyz".)
  const varies = new Map<string, boolean>();
  const holdsWords = (key: string, before: boolean): boolean => {
    let it = varies.get(key);
    const c = columns().get(key);
    if (it === undefined) varies.set(key, it = !!c && ((c.words.size > 2 && [...c.words.values()].every((r) => r.size * 2 <= c.rows.size)) || (before && [...c.words.keys()].some((w) => (about(w) & ~NUMBER) === PAGE))));
    return it;
  };

  return {
    text(l) {
      const says = saysOf(l);
      if (isNamed(says)) return true;
      if (!/\p{L}{2}/u.test(says)) return false;
      const form = forms().get(formOf(l.url)), mine = form?.words.get(wordAt(says));
      return !!form && !!mine && holdsNames(form) && mine.size < form.rows.size;
    },
    at(l, place) {
      const { places, key } = readAddress(l.url), i = places.indexOf(place);
      return i >= 0 && holdsWords(key(i), typeof place === 'number' ? typeof places[i + 1] === 'number' : !TO_DO.test(place.slice(1)));
    },
  };
}

/** The words for a beginning: "start", "connect". */
const begins = (s: string): boolean => wordsOf(s).length === 1 && !!(about(s) & DOES);
/** Whether a link to a page says in its text or its address that it does something. */
export function doesSomething(l: PageLink, here: URL): boolean {
  const parts = within(l.url, here).split('/').filter(Boolean);
  return isCommand(saysOf(l)) || parts.some((p, i) => isCommand(p) || (i > 0 && begins(p))) || asked(l.url, here).some(([k, v]) => commandIn(k) === 'sure' || isCommand(v) || (TO_DO.test(k) && begins(v)));
}

/** One word alone that nobody knows. */
const isStrange = (word: string): boolean => /^\p{L}+$/u.test(word) && !!(about(word) & UNKNOWN);
const isNumber = (s: string): boolean => /^\d+$/.test(s);

/** `command`: it does something else. `doubtful`: it may, because a word that nobody knows stands where a command can stand. */
export type Verdict = 'fine' | 'doubtful' | 'command';

/** What a link does. `file`: the demo file that it names, `itself`: its address is the one of that file. */
export function judge(l: PageLink, here: URL, names: Names, file = '', itself = false): Verdict {
  const without = (s: string): string => (file ? s.split(file).join(' ') : s).trim(), says = without(saysOf(l)), what = about(says), words = wordsOf(says), name = names.text(l);
  // (what is called by the name of the file is the file)
  const told = !!(what & LOADS) || (!!file && l.text.includes(file)) || (!!(what & (DEMO | GET)) && !(what & (UNKNOWN | ACTS))), sure = told || name || itself;

  // its address: "/demo/17/delete", "?action=stop_recording&id=17", "?demo=delete". (A folder with files can be called after a
  // team, and "server=kill-zone" is only a name.)
  const does = (s: string): boolean => { const c = commandIn(s); return c === 'sure' || (c === 'likely' && !sure); };
  const parts = without(within(l.url, here)).split('/').map((p) => p.trim()).filter(Boolean), asks = asked(l.url, here).map(([k, v]): [string, string] => [k, without(v)]);
  if (parts.some((p) => does(p) && !(itself && wordsOf(p).length > 1))) return 'command';
  for (const [k, v] of asks) {
    if (v === '0' || SORTS.test(k)) continue;
    if (k !== 'off' && commandIn(k) === 'sure') return 'command';
    if ((chooses(k) || about(k) & UNKNOWN || (about(v) & (STRONG | UNKNOWN)) === STRONG) && does(v)) return 'command';
  }
  // "/hltv/start/1" and "?do=start&id=1". (But a question can be called "start", and "/record/17" can be a recording.)
  const path = pathOf(l.url).map((p) => (file && p.includes(file) ? '0' : p));
  const atNumber = (i: number): boolean => i > 0 && (isNumber(path[i - 1]) || isNumber(path[i + 1] ?? ''));
  if (!(what & LOADS) && !itself && (path.some((p, i) => atNumber(i) && begins(p)) || asks.some(([k, v]) => TO_DO.test(k) && begins(v)))) return 'command';

  // its text: "Delete", "Hide", "Stop HLTV", "Stop recording", "Start". ("World record" is a name.)
  const text = isNamed(says) ? '' : commandIn(says), alone = words.length === 1;
  if (text === 'sure' && (alone || ((what & STRONG || (!name && isCommand(says))) && (!itself || words.length < 3)))) return 'command';
  if (text === 'likely' && !name && !itself) return 'command';
  if (!name && !told && commandIn(without(l.link.title)) === 'sure') return 'command';
  // "Xyz" with the address "/xyz/17": it may be called after what it does. (Not when names stand there.)
  const ofPage = (p: string): boolean => `${here.pathname}/`.includes(`/${p}/`);
  const said = (p: string): boolean => { const [w, more] = /\d/.test(p) ? [] : wordsOf(p.replace(/\.\w{2,5}$/, '')); return !!w && !more && !!(about(w) & UNKNOWN) && words.includes(w); };
  const echoes = !name && !told && words.length < 3 && unknownWords(says) === 1 && (path.some((p, i) => said(p) && !ofPage(p) && !names.at(l, i)) || asks.some(([k, v]) => said(k) || (said(v) && !names.at(l, `?${k}`))));
  if (itself) return echoes ? 'doubtful' : 'fine';
  if (what & DOES && alone && !name) return 'command';

  if (told) return 'fine';
  // "/demo/17/xyz", "/demo/xyz/17", "?a=xyz&id=17", "?action=xyz_abc", "?xyz=17", and "?cmd=3" where the text does not help
  const silent = !!(what & UNKNOWN) || !(what & ~NUMBER);
  const strange = path.some((p, i) => atNumber(i) && (isStrange(p) || about(p) & ACTS) && !ofPage(p) && !names.at(l, i)) || asks.some(([k, v]) => {
    const key = about(k), known = !(key & UNKNOWN) || !!(key & (GET | DEMO)) || PLAIN_KEY.test(k), a = about(v);
    const odd = isStrange(v) ? !known || chooses(k) : TO_DO.test(k) && !!(a & (UNKNOWN | ACTS)) && !(a & (GET | DEMO));
    return (odd && !names.at(l, `?${k}`)) || (!known && (!v || isNumber(v))) || (silent && TO_DO.test(k) && isNumber(v));
  });
  // "Clear all", "Upload demo"
  return strange || echoes || (!name && (text === 'sure' || (!!(what & DOES) && !unknownWords(says)))) ? 'doubtful' : 'fine';
}

// ------------------------------------------------------------------ the next page

const PAGE_WORD = '(?:page|paged|pages|pg|p|pag|pagina|page_?(?:no|nr|num)|seite|strona|str|strana|stranka|sayfa|sivu|sida|side|oldal|hoja|folha|blatt|np|pn|cpage)';
export const PAGE_LINK = new RegExp(`[?&;](?:${PAGE_WORD}|(?:row|limit)?start|offset|from|skip|st|off)=\\d+|/(?:page|seite|strona|strana|stranka|pagina|sayfa|oldal|hoja|p)[/_:-]?\\d+|/(?:index|list|browse|archive|offset)/\\d+`, 'i');
/** (Also "pageNumber" and "currentpage".) */
const PAGE_KEY = new RegExp(`^${PAGE_WORD}$|page|pagin|seite|stran|sayfa`, 'i');
const PAGE_NUMBER = new RegExp(`[?&;]${PAGE_WORD}=(\\d{1,5})(?!\\d)|/(?:page|seite|strona|strana|pagina)[/_-]?(\\d{1,5})(?!\\d)`, 'i');
/** Which page of a list this is. */
export const numberOf = (url: URL): number => { const m = PAGE_NUMBER.exec(url.pathname + url.search); return Number(m?.[1] ?? m?.[2]) || 1; };

/** Whether a link can lead to the next page: it says so by "rel" or in the way of a page number, or it asks for nothing
 *  that is not known. A "2" in the row of a demo is about that demo. */
export function mayBePage(l: PageLink, here: URL, besideDemo: boolean): boolean {
  const { url } = l, parts = within(url, here).split('/').filter(Boolean);
  if (commandIn(parts.at(-1) ?? '') || parts.some((p) => commandIn(p) === 'sure')) return false;
  const sure = PAGE_LINK.test(url.pathname + url.search) || /(?:^|\s)next(?:\s|$)/i.test(l.link.rel);
  return asked(url, here).every(([k, v]) => {
    if (!v || v === '0' || SORTS.test(k)) return true;
    const a = about(v);
    if ((k !== 'off' && commandIn(k)) || commandIn(v)) return false;
    return sure || (!(TO_DO.test(k) && (a & UNKNOWN || !(a & (SHOWS | DEMO | LISTS)))) && !(about(k) & UNKNOWN && a & UNKNOWN) && !(besideDemo && /\d/.test(v)));
  });
}

/** Whether "2" is one of several numbers that are no pages: "Start HLTV: 1 2 3" with "?rec=1", "?rec=2" and "?rec=3". In a list of
 *  pages the first one is this page, or its question is called "page" or the like. `first`: the links that are called "1". */
export function countsSomethingElse(url: URL, here: URL, number: number, first: readonly URL[]): boolean {
  const same = asked(url, here).filter(([k, v]) => isNumber(v) && Number(v) === number + 1 && !PAGE_KEY.test(k));
  return same.some(([k]) => first.some((u) => u.pathname === url.pathname && u.searchParams.get(k) === String(number)));
}
