// What a link of a page does. The page of a panel can have links that delete a recording or stop a server, and nobody knows such
// words in every language. So the program follows a link only after a click: on a demo in the list, or on a page in "Add a site".
// (It goes on to the next page of a list by itself: mayBePage.)
//
// A link is listed as a demo unless something that is known speaks against it: the words of a command, or of something else.
// A word that nobody knows makes it doubtful, no more: such a link counts when there is hardly a better one.
import { mapsInText, withoutMaps } from './facts.ts';
import type { Link } from './html.ts';
import { about, ACTS, APART, DEMO, DOES, GET, LISTS, LOADS, MATCH, NUMBER, OTHER, SHOWS, STRONG, UNKNOWN, unknownWords, wordsOf } from './words.ts';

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
export const SORTS = /^(?:sort|order)(?:_?(?:by|order|dir|key))?$|^(?:by|dir|direction|ordering|prune_?days?|topicfilter)$/i;
/** Names of questions that say nothing by themselves: it is the answer that counts. */
const PLAIN_KEY = /^(?:[a-z]|[a-z]id|offset|limit|start|start_?from|per_?page|per|step|count|do|act|action|op|opt|option|com|task|cmd|func|item_?id|mod|module?|set|go|inc|include|content|plugin|app|controller|method|display|layout|site|area|tab|node|load|order(?:_?(?:by|dir))?|ordering|direction|where|pa|d_op|req)$/i;

/** What a link asks for, without the numbers and names: "a=get&id" is not "a=view&id", but "server=public" is "server=mix". */
export const asksOf = (url: URL): string => [...url.searchParams].map(([k, v]) => (v && v.length < 30 && !(about(v) & (UNKNOWN | NUMBER)) && (chooses(k) || about(v) & GET) ? `${k}=${v}` : k)).join('&');
/** Links of one kind differ only in the last part of their path, in the numbers and titles of their folders, and in the numbers and
 *  names they ask for. (Folder by folder: a name can be very long, each Cyrillic letter is six of the address.) */
export const kindOf = (u: URL): string => `${u.origin}${folderOf(u.pathname).split('/').map((p) => ((/\d/.test(p) && /[-_]/.test(p)) || p.split(/[-_]+/).filter(Boolean).length > 2 ? '#' : p.replace(/\d+/g, '#'))).join('/')}?${asksOf(u)}`;
/** (A script is the same one in every row.) */
export const formOf = (u: URL): string => (u.search ? `${u.origin}${u.pathname.replace(/\d+/g, '#')}?${asksOf(u)}` : kindOf(u));
/** Links of the rows of one list: they differ in the numbers, titles and names of their path, and in the numbers and names that
 *  they ask for. */
export const rowForm = (u: URL): string => `${u.origin}${u.pathname.split('/').map((p) => (/[\d_-]/.test(p) || about(unescapeUrl(p)) & UNKNOWN ? '#' : p)).join('/')}?${asksOf(u)}`;
/** The parts of a path, as many as are read. */
export const pathOf = (u: URL): string[] => endOf(u.pathname).split('/').filter(Boolean);

// ------------------------------------------------------------------ names and commands

/** "Rapid vs Nexus". */
const MATCH_OF = /[\p{L}\d][\s_-]+(?:vs?|versus|x|gegen|kontra|contra|contre|proti|tegen|против)\.?[\s_-]+[\p{L}\d]/iu;
export const isMatch = (s: string): boolean => MATCH_OF.test(s);
/** That, "Rapid - Nexus", a map, a day: nobody calls a command so. */
const VERSUS = new RegExp(`${MATCH_OF.source}|\\p{L}\\d*\\s+[-:\\u2013\\u2014]\\s+(?:\\d*\\p{L}|\\d{3,})`, 'iu');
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

/** A link that is called by its own address, as forums make them, says nothing: "https://host.test/file/x7kq2 ... sharing". */
export const textOf = (l: PageLink): string => (/^(?:https?:\/\/|www\.)\S+(?:\s?\.{3}\s?\S*)?$/i.test(l.text) ? '' : l.text);
/** What a link says: its text, or the title of its picture. */
export const saysOf = (l: PageLink): string => { const text = textOf(l); return /\p{L}{2}/u.test(text) ? text : l.link.title || text; };

/** Which words of the links on a page are names: those that differ from row to row. A command is the same in every row, and
 *  where one row has "get", another one can have "finish". */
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
  private varied: boolean | undefined;
  /** How many words there are in all rows together. */
  private cells = 0;
  add(word: string, row: unknown): void {
    this.rows.add(row);
    const rows = this.words.get(word), before = rows?.size ?? 0;
    if (rows) rows.add(row); else this.words.set(word, new Set([row]));
    this.cells += (rows?.size ?? 1) - before;
  }
  /** Whether a word is a name: there are others, hardly one of them is a verb or just "Demo", and it is not in every row. */
  isName(word: string): boolean {
    const isLabel = (a: number): boolean => !!(a & (ACTS | DOES | GET | SHOWS)) || (a & (DEMO | UNKNOWN)) === DEMO;
    this.varied ??= this.words.size > 1 && [...this.words.keys()].filter((w) => isLabel(about(w))).length * 2 < this.words.size;
    if (!this.varied) return false;
    const mine = this.words.get(word)?.size ?? 0, all = this.rows.size;
    // (with several links in each row the one that most rows have is a button: "Rapid vs Nexus" and "Comments")
    return this.cells <= 1.5 * all ? mine < all : mine * 2 <= all && this.words.size * 2 > all;
  }
}
function columnOf(all: Map<string, Column>, key: string): Column { let c = all.get(key); if (!c) all.set(key, c = new Column()); return c; }

export function namesOn(links: readonly PageLink[], rowOf: (l: PageLink) => unknown): Names {
  const once = <T>(make: () => T): (() => T) => { let it: T | undefined; return () => (it ??= make()); };
  const plainly = (s: string): string => s.toLowerCase().replace(/\d+/g, '#');
  // ("Quarterfinal 1" to "Quarterfinal 4" are four names, "HLTV 1" and "HLTV 2" are not)
  const wordAt = (s: string): string => (about(s) & UNKNOWN && !(about(s) & (ACTS | DOES)) ? s.toLowerCase() : plainly(s));

  // what the links of one form are called
  const forms = once(() => { const all = new Map<string, Column>(); for (const l of links) columnOf(all, formOf(l.url)).add(wordAt(saysOf(l)), rowOf(l)); return all; });

  // what stands at one place of the addresses that have all the rest in common, but for numbers, names of files and maps, and
  // unknown words
  const rest = (s: string): string => (about(s) & UNKNOWN || /\.dem(?![a-z])/i.test(s) || mapsInText(s).length ? 'w' : plainly(s));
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

  return {
    text(l) {
      const says = saysOf(l);
      if (isNamed(says)) return true;
      if (!/\p{L}{2}/u.test(says)) return false;
      return !!forms().get(formOf(l.url))?.isName(wordAt(says));
    },
    at(l, place) {
      const { places, words, key } = readAddress(l.url), i = places.indexOf(place);
      return i >= 0 && !!columns().get(key(i))?.isName(wordAt(words[i]));
    },
  };
}

/** The words for a beginning: "start", "connect". */
const begins = (s: string): boolean => wordsOf(s).length === 1 && !!(about(s) & DOES);
/** Whether a link to a page says in its text or its address that it does something. (But "/hltv/rec/" is a folder.) */
export function doesSomething(l: PageLink, here: URL): boolean {
  const parts = within(l.url, here).split('/').filter(Boolean), folder = l.url.pathname.endsWith('/') ? parts.length - 1 : -1;
  return isCommand(saysOf(l)) || parts.some((p, i) => isCommand(p) || (i > 0 && begins(p) && !(i === folder && /^(?:rec|record|upload|post)$/i.test(p)))) || asked(l.url, here).some(([k, v]) => commandIn(k) === 'sure' || isCommand(v) || (TO_DO.test(k) && begins(v)));
}

/** Whether the address of a link tells what to do, and nobody knows what: "?do=an", "?cmd=3". */
export const asksToDo = (url: URL, here: URL): boolean => asked(url, here).some(([k, v]) => TO_DO.test(k) && !!(about(v) & (UNKNOWN | NUMBER)));

/** One word alone that nobody knows. */
const isStrange = (word: string): boolean => /^\p{L}+$/u.test(word) && !!(about(word) & UNKNOWN);
const isNumber = (s: string): boolean => /^\d+$/.test(s);

/** What a link does. `command`: something else than handing out a demo. `doubtful`: it may, because a word that nobody knows
 *  stands where a command can stand. */
export interface Judged {
  verdict: 'fine' | 'doubtful' | 'command';
  /** All that it says is that it hands out a demo: "Download", "Demo (25 MB)", a picture with the address "/download/17". Only
   *  such a link is followed without a click of its own, from the page about a demo to the file: that page can also have "Finish"
   *  or "Download melden". */
  clear: boolean;
  /** It has no word, and its address does not tell what it is for: a waste bin with "?x=17" or "/demo/17/x". */
  vague: boolean;
}

const STARTS_LOADING = /^\W*(?:(?:start|begin)\s+(?:the\s+|your\s+|this\s+)?download|download\s+(?:jetzt\s+)?start(?:en)?|(?:iniciar|empezar|comenzar)\s+(?:la\s+|o\s+)?(?:descarga|download)|rozpocznij\s+pobieranie)\W*$/i;
/** `file`: the demo file that the link names, `itself`: its address is the one of that file. */
export function judge(l: PageLink, here: URL, names: Names, file = '', itself = false): Judged {
  const command: Judged = { verdict: 'command', clear: false, vague: false };
  // ("Download starten" starts nothing but the download)
  if (STARTS_LOADING.test(l.text)) l = { ...l, text: 'Download' };
  // (what is called by the name of the file is the file, also when only the beginning of it is shown: "HLTV-2612202054-kill..>")
  const shown = l.text.replace(/\s*(?:\.{2,3}>?|\u2026)$/, ''), begun = !!file && shown.length > 7 && file.startsWith(shown), called = begun || (!!file && l.text.includes(file));
  const without = (s: string): string => (file ? s.split(file).join(' ') : s).trim(), says = begun ? '' : without(saysOf(l)), what = about(says), words = wordsOf(says), name = names.text(l), told = !!(what & LOADS) || called || (!!(what & (DEMO | GET)) && !(what & (UNKNOWN | ACTS)));
  const sure = told || name || itself;

  // its address: "/demo/17/delete", "?action=stop_recording&id=17", "?demo=delete". (A folder with files can be called after a
  // team, and "server=kill-zone" is only a name.)
  const does = (s: string): boolean => { const c = commandIn(s); return c === 'sure' || (c === 'likely' && !sure); };
  const path = pathOf(l.url).map((p) => (file && p.includes(file) ? '0' : p)), first = path.length - within(l.url, here).split('/').filter(Boolean).length, asks = asked(l.url, here).map(([k, v]): [string, string] => [k, without(v)]);
  if (path.some((p, i) => i >= first && !!p && does(p) && !(itself && wordsOf(p).length > 1) && (!!(about(p) & STRONG) || !names.at(l, i)))) return command;
  for (const [k, v] of asks) {
    if (v === '0' || SORTS.test(k)) continue;
    if (k !== 'off' && commandIn(k) === 'sure') return command;
    if ((chooses(k) || about(k) & UNKNOWN || (about(v) & (STRONG | UNKNOWN)) === STRONG) && does(v)) return command;
  }
  // "/hltv/start/1" and "?do=start&id=1". (But a question can be called "start", and "/record/17" can be a recording.)
  const atNumber = (i: number): boolean => i > 0 && (isNumber(path[i - 1]) || isNumber(path[i + 1] ?? ''));
  if (!(what & LOADS) && !itself && (path.some((p, i) => atNumber(i) && begins(p)) || asks.some(([k, v]) => TO_DO.test(k) && begins(v)))) return command;

  // its text: "Delete", "Hide", "Stop HLTV", "Stop recording", "Start". ("World record" is a name, and so is the team "Purge" in a
  // row of teams.)
  const text = isNamed(says) ? '' : commandIn(says), alone = words.length === 1;
  if (text === 'sure' && (alone ? !name || !!(what & STRONG) : (what & STRONG || (!name && isCommand(says))) && (!itself || words.length < 3))) return command;
  if (text === 'likely' && !name && !itself) return command;
  if (!name && !told && commandIn(without(l.link.title)) === 'sure') return command;
  if (what & DOES && alone && !name && !itself) return command;

  // "Xyz" with the address "/xyz/17": it may be called after what it does. (Not when names stand there.)
  const ofPage = (p: string): boolean => `${here.pathname}/`.includes(`/${p}/`);
  const said = (p: string): boolean => { const [w, more] = /\d/.test(p) ? [] : wordsOf(p.replace(/\.\w{2,5}$/, '')); return !!w && !more && !!(about(w) & UNKNOWN) && words.includes(w); };
  const echoes = !name && !told && words.length < 3 && unknownWords(says) === 1 && (path.some((p, i) => said(p) && !ofPage(p) && !names.at(l, i)) || asks.some(([k, v]) => said(k) || (said(v) && !names.at(l, `?${k}`))));
  // "/demo/17/xyz", "/demo/xyz/17", "?a=xyz&id=17", "?action=xyz_abc", "?xyz=17", and "?cmd=3" where the text does not help.
  // (File hosts ask for a lot: "?usp=sharing".)
  const silent = !!(what & UNKNOWN) || !(what & ~NUMBER);
  const strange = path.some((p, i) => atNumber(i) && (isStrange(p) || about(p) & ACTS) && !ofPage(p) && !names.at(l, i)) || asks.some(([k, v]) => {
    const key = about(k), known = !(key & UNKNOWN) || !!(key & (GET | DEMO)) || PLAIN_KEY.test(k), a = about(v);
    const odd = isStrange(v) ? !known || chooses(k) : TO_DO.test(k) && !!(a & (UNKNOWN | ACTS)) && !(a & (GET | DEMO));
    return (odd && !names.at(l, `?${k}`)) || (!known && (!v || isNumber(v))) || (silent && TO_DO.test(k) && isNumber(v));
  });
  // ("Clear all", "Upload demo", and "Send to a friend" with the address "send.php?demo=17")
  const address = about([...path.slice(first), ...asks.flat()].join(' ')), started = path.some((p, i) => i >= first && begins(p.replace(/\.\w{2,5}$/, '')));
  const doubtful = echoes || (!itself && !told && ((strange && l.url.host === here.host) || (!name && (text === 'sure' || (!!(what & DOES) && (!unknownWords(says) || started))))));

  const t = about(withoutMaps(says)), folders = about(path.slice(0, -1).join(' '));
  const plainly = !(t & UNKNOWN), download = plainly && !!(t & LOADS), demo = (plainly && !!(t & (DEMO | GET))) || isNamed(says), picture = !(t & ~NUMBER) || (alone && words[0].length === 1);
  // "/demo/17", "/match/17/demo", "?id=17", "?demo=17", "?f=a.dem": the number or the file is all that it is about
  const last = path.findLastIndex((p) => /\d/.test(p)), straight = path.slice(last + 1).every((p) => last < 0 || (!!(about(p) & (DEMO | GET)) && !(about(p) & (UNKNOWN | ACTS)))) && asks.every(([k]) => /^(?:\w*id|nr|no|num|n|f|name)$/i.test(k) || !!(about(k) & (DEMO | GET | MATCH)));
  // ("Map 2" is the second demo of a match, "Download map" is none)
  const clear = !doubtful && !(t & (ACTS | DOES | OTHER)) && !(t & APART && !(t & NUMBER)) && !(address & DOES && !download && !itself && !called) && (download || (called && plainly) || (itself && (demo || !(folders & (UNKNOWN | ACTS | DOES | OTHER))))
    || (!strange && ((demo && !!(address & (LOADS | GET | DEMO) || (t & DEMO))) || ((picture || (plainly && !!(t & SHOWS))) && !!(address & (LOADS | GET) || (straight && address & DEMO))))));
  return { verdict: doubtful ? 'doubtful' : 'fine', clear, vague: picture && !clear && !itself && !called && !straight && !(l.url.host !== here.host && address & (LOADS | GET)) };
}

// ------------------------------------------------------------------ the next page

const PAGE_WORDS = '(?:page|paged|pages|pg|pgno|pgnum|p|pnum|pnr|pag|pagina|page_?(?:no|nr|num)|seite|strona|strony|(?:nr|numer)_?strony|str|str_?num|strana|stranka|stranica|sayfa|sivu|sida|side|oldal|hoja|folha|blatt|blad|puslapis|lapa|lehekulg|trang|halaman|faqe|np|pn|cpage|cstart|site)';
export const PAGE_LINK = new RegExp(`[?&;](?:${PAGE_WORDS}|(?:row|limit)?start|offset|from|skip|st|off)=\\d+|/(?:page|seite|strona|strana|stranka|pagina|sayfa|oldal|hoja|p)[/_:-]?\\d+|/(?:index|list|browse|archive|offset)/\\d+`, 'i');
/** What stands behind the address of a list for its next page: "/2", "-2.html", "-page-2.html". */
export const PAGE_BEHIND = new RegExp(`^[/_.,:-]?(?:${PAGE_WORDS}[/_.,:-]?)?\\d+(?:\\.\\w{2,5})?/?$`, 'i');
/** (Also "pageNumber", "currentpage" and "cislostrany". But "page_id" is the number of any page, and "odstrani" is Slovene for "remove".) */
const PAGE_KEY = new RegExp(`^(?!.*page_?id$)(?:.*(?:page|pagin|seite|sayfa|(?<!(?:^|[^a-z])(?:o[dt]|u|iz))stran(?![gs])).*|${PAGE_WORDS}$)`, 'iu');
const PAGE_NUMBER = new RegExp(`[?&;]${PAGE_WORDS}=(\\d{1,5})(?!\\d)|/(?:page|seite|strona|strana|pagina)[/_-]?(\\d{1,5})(?!\\d)`, 'i');
/** At which demo a list goes on. The second ones can be something else, too: "Start HLTV: 1 2 3" with "?start=2". */
const OFFSET = /^(?:offset|(?:row|limit)start|start_?from)$/i, MAYBE_OFFSET = /^(?:start|from|skip|min|st|off|begin|first|index|limit|board|topic|(?:list|display|record)_?start|(?:start|begin)_?(?:from|at|row)|[a-z])$/i;
/** A page as a question without an answer: "?page2" (uCoz), "?10.list.3.10.download_datestamp.DESC." (e107). */
const PAGE_FLAG = new RegExp(`^${PAGE_WORDS}[_-]?(\\d{1,4})$|^(\\d+)\\.[a-z]+\\.\\d`, 'i');
/** Which page of a list this is. */
export const numberOf = (url: URL): number => { const m = PAGE_NUMBER.exec(url.pathname + url.search); return Number(m?.[1] ?? m?.[2]) || 1; };

/** What the address of a link says about being another page of a list. The next page is opened without a click, and the panel of
 *  an HLTV can have "Start HLTV: 1 (running) 2 3" with the address "?start=2". */
export interface Paging {
  /** It does something, or tells what to do in a way that nobody knows: it is never the next page. */
  acts: boolean;
  /** It is called a page: "?page=2", "/page/2", "?page2". `at`: which one a question asks for, `next`: it is the one behind this
   *  one. (Some count their pages from 0.) */
  page: boolean;
  at: number | null;
  next: boolean;
  /** The numbers that it asks for, and how much further each goes on than on this page: "?start=50" from 25 by 25. */
  steps: { key: string; from: number; by: number }[];
  /** It asks for something that nobody knows. */
  strange: boolean;
}

/** `number`: which page this is, `trusted`: a question that the person has called the one for the page. (That counts for the script of
 *  this list, and for a link that asks for nothing else: "?nr=3&hltv=off" is not the third page.) */
export function pagingOf(l: PageLink, here: URL, number: number, trusted = ''): Paging {
  const { url } = l, parts = within(url, here).split('/').filter(Boolean), out: Paging = { acts: false, page: PAGE_LINK.test(url.pathname), at: null, next: false, steps: [], strange: false }, never: Paging = { ...out, acts: true, page: false };
  if (commandIn(parts.at(-1) ?? '') || parts.some((p, i) => commandIn(p) === 'sure' || (begins(p) && isNumber(parts[i + 1] ?? '')) || (i > 0 && begins(p) && isNumber(parts[i - 1])))) return never;
  // (`filter`: a question that nobody knows with such an answer, `other`: a page with such a name)
  let filter = false, other = false;
  const isNext = (n: number): boolean => n === number + 1;
  // (another script than the one of this page: "/zapni.php?id=10", "/xyz.php?id=10")
  const own = new Set(pathOf(here)), another = pathOf(url).filter((p) => !own.has(p)).map((p) => p.replace(/\.\w{2,5}$/, ''));
  if (another.some(begins)) return never;
  out.strange = !out.page && another.some((p) => !!(about(p) & UNKNOWN) && !/\d/.test(p));
  for (const f of url.search.slice(1).split(/[&;]/).filter((q) => q && !q.includes('=')).map(unescapeUrl)) {
    const flag = PAGE_FLAG.exec(f);
    if (flag) { out.page = true; out.next ||= isNext(Number(flag[1])); } else if (commandIn(f) || begins(f)) return never; else out.strange ||= !!(about(f) & UNKNOWN);
  }
  const trusts = isTrusted(url, here, trusted);
  for (const [k, v] of asked(url, here)) {
    if (!v || (v === '0' && !TO_DO.test(k)) || SORTS.test(k)) continue;
    // ("?send=25", but "?start=25" can be a place in the list)
    if ((k !== 'off' && commandIn(k)) || commandIn(v) || (chooses(k) && begins(v)) || (about(k) & DOES && !trusts && !OFFSET.test(k) && !MAYBE_OFFSET.test(k))) return never;
    const a = about(v), n = /^(?:(\d+)\.)?(\d+)(?:,\d+)?$/.exec(v), before = /^(?:(\d+)\.)?(\d+)/.exec(here.searchParams.get(k) ?? '');
    // ("?page=xyz&id=25" is another page than this one)
    if (!n) { if (TO_DO.test(k)) { if (a & UNKNOWN || !(a & (SHOWS | DEMO | LISTS))) return never; } else if (CHOOSES.test(k) && isStrange(v)) other = true; else filter ||= !!(about(k) & a & UNKNOWN); continue; }
    if (trusts || PAGE_KEY.test(k)) { out.page = true; out.at = Number(n[2]); out.next ||= isNext(out.at); continue; }
    if (TO_DO.test(k)) return never;
    // ("board=3.20": the 20 that follows the number of a board)
    const from = before && before[1] === n[1] ? Number(before[2]) : 0;
    out.steps.push({ key: k, from, by: Number(n[2]) - from });
    // ("page=1&xyz=2" that is called "2" is about the second xyz, "page=1&total=80" is a page)
    if (about(k) & UNKNOWN && isNext(Number(n[2])) && !OFFSET.test(k)) out.strange = true;
  }
  return { ...out, strange: out.strange || (filter && !out.next) || (other && !out.page) };
}

/** Whether a link of this very script asks for nothing but the page, by the question that the person has called so. */
export const isTrusted = (url: URL, here: URL, trusted: string): boolean => !!trusted && url.pathname === here.pathname && url.search !== here.search && asked(url, here).every(([k]) => k === trusted || SORTS.test(k));

/** Whether a number of a question is a place in the list. `count`: how many demos this page has (some rows may have none), `alone`:
 *  the link is only called "2", and nothing else speaks for it. */
export function isOffset(key: string, by: number, count: number, alone = false): boolean {
  if (by <= 0 || OFFSET.test(key)) return by > 0;
  if (by === count && count > 4) return !alone || !(about(key) & UNKNOWN) || MAYBE_OFFSET.test(key);
  return MAYBE_OFFSET.test(key) && !(alone && TO_DO_OR_PLACE.test(key)) && by >= 5 && by % 5 === 0 && by >= count && by <= 10 * count + 5;
}
/** "start" an HLTV, record for so many "min". */
const TO_DO_OR_PLACE = /^(?:start|begin|first|min|[a-z])$/i;
/** Whether nothing but one question of a link says anything new: "?xyz=1&start=25" can do something else as well. */
export const isAlone = (p: Paging, key: string): boolean => p.steps.every((s) => s.key === key || !(about(s.key) & (UNKNOWN | DOES)) || PLAIN_KEY.test(s.key));
/** Whether a question may be the one for the page, only that the program cannot tell: "?nr=2". */
export const mayCount = (key: string): boolean => !commandIn(key) && !begins(key) && !TO_DO.test(key);
