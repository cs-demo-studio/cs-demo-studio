// What the page of any site is made of, as far as demos go: the names of files in its links, and what stands around a link.
import { dateOfTime, mapsInText } from './facts.ts';
import { type Doc, type El, type Heading, plain } from './html.ts';
import { about, ACTS, APART, DEMO, DOES, GET, LISTS, LOADS, MATCH, OTHER, SHOWS, tellsOfOthers, UNKNOWN, wordsOf } from './words.ts';

/** So much of the text on each side of a link is looked at, and so much is still one card. */
export const MAX_ROW = 600;
export const MAX_CARD = 400;
/** So far above a link (letters) the facts of its match may stand: a post can be long. */
export const MAX_STORY = 5_000;

export const EMPTY_WORDS = new Set(('it click here watch view show open link zip rar dem mb kb gb my the full this to now times hits free direct http ftp from of for as at la le el les des du de das der die den hier jetzt kostenlos '
  + 'files recording recordings nagranie nagrania aufnahme aufnahmen aufzeichnung grabacion gravacao enregistrement inregistrare kayit nahravka запись '
  + 'ahora aqui gratis agora gratuito maintenant ici gratuit teraz tutaj darmowe acum ora adesso nu ner hemen simdi ucretsiz сейчас здесь бесплатно с').split(' '));
/** Whether a text says something about the demo: "Red vs Blue", but not "Download demo 1" or "Jetzt herunterladen". */
export const tells = (s: string): boolean => wordsOf(s).some((w) => !EMPTY_WORDS.has(w) && !(about(w) & (DEMO | GET | MATCH)));

// ------------------------------------------------------------------ the names of files

export const PACKED = '(?:zip|gz|rar|7z|bz2|xz)';
// (WordPress makes "a.dem_.zip" of "a.dem.zip")
export const DEMO_ENDING = new RegExp(`\\.dem(?:_?\\.${PACKED})?(?![\\w.])`, 'i');
export const DEMO_FILE = new RegExp(`\\.dem(?:_?\\.${PACKED})?$`, 'i');
export const PACKED_FILE = new RegExp(`\\.${PACKED}$`, 'i'), ENDS_LIKE_FILE = /\.\w{2,4}$/;
export const ENDING = new RegExp(`(?:\\.dem_?)?(?:\\.${PACKED})?$`, 'i');

export const withoutEnding = (file: string): string => file.replace(ENDING, '') || file;
export const lastPart = (s: string): string => s.split(/[\\/]/).pop() ?? '';
/** The last word of a name with spaces: "Delete HLTV-2612272105-de_nuke.dem" can be more than the name of a file. */
export const ownName = (file: string): string => /\s(\S*[-_]\S*)$/.exec(file)?.[1] ?? file;

/** Movies, configs, maps, pictures, programs: files that say what they are. */
export const OTHER_FILE = /\.(?:avi|wmv|mp4|mkv|mov|mpe?g|flv|webm|mp3|wav|cfg|bsp|wad|mdl|spr|amxx|sma|exe|msi|jpe?g|png|gif|bmp|pdf|txt|log|torrent)$/i;
/** Something below a page of demos: "/demos/rapid-vs-nexus", "/download/final". */
export const BELOW_DEMOS = /(?:demos?|downloads?)\/[^/?#]{3,}/i;

// ------------------------------------------------------------------ the teams of a match

/** What many teams have in their name: the word beside it tells more. The first ones tell nothing at all. */
const ARTICLES = new Set('team the clan klan los las die der das le la les el'.split(' '));
export const COMMON = new Set([...ARTICLES, ...'pro gaming gamers gamer esports esport club squad crew'.split(' ')]);
/** Words that stand beside a "vs" or a dash and never name a team: "45235 KB - downloaded 12 times", "our match vs Nexus", "Winter Cup - Final". */
export const NO_TEAM = /^(?:jan|feb|mar|apr|jun|jul|aug|sep|oct|nov|dec|[kmg]i?b|bytes?|hits?|times|downloaded|downloads?|views?|votes?|posted|cws?|wars?|games?|cup|series|week|round|(?:semi|quarter)?finale?|win|won|beat|gg|clutch|mix|scrim|spiel|sieg|krieg|partidas?|partidos?|jogo|jogos|gra|meczu|zapasu?|матча|игра)$/;
/** Words and numbers as names have them: "4fun", "x6tence". */
export const nameWords = (s: string): string[] => s.normalize('NFD').replace(/\p{M}+/gu, '').toLowerCase().replace(/[\u0142\u0131\u00df\u00f8]/g, (c) => PLAIN[c]).match(/[\p{L}\d]+/gu) ?? [];
/** Letters that are no letter with a mark, as files write them: "\u0141owcy" is "lowcy". */
const PLAIN: Record<string, string> = { '\u0142': 'l', '\u0131': 'i', '\u00df': 'ss', '\u00f8': 'o' };
/** Whether a word can only be a name: "rapid", not "team", "public" or the "a" of "Team A". */
export const isTeam = (word: string): boolean => word.length > 2 && !!(about(word) & UNKNOWN);
/** Whether a word tells which team it is: "sk" and "public" do, "team" and the "a" of "Team A" do not. */
export const tellsTeam = (word: string): boolean => word.length > 1 && !ARTICLES.has(word) && /\p{L}/u.test(word);
const VS = /(?<=[\p{L}\d][\s_-]{1,3})(?:vs?|versus|gegen|kontra|contra|contre|proti|tegen|против)\.?(?=[\s_-]{1,3}[\p{L}\d])/giu;
/** Who plays in a text: the two sides of each "vs", else of "Rapid x Nexus" or "Rapid - Nexus", else of two cells around a score. Of each
 *  side the word that tells most: "extreme" and "nexus" of "Winter Cup: Team Extreme vs Nexus, 16:5". `at`: where that stands. `loose`:
 *  only a dash is between them, and that can stand between any two words. `second`: "dragons" of "Rapid vs Red Dragons". */
export interface Pair { at: number; sides: string[]; loose?: boolean; second: string }
export function pairsIn(text: string): Pair[] {
  const word = ([a = '', b = '', c = '']: string[]): string => [a, b, c].find((w) => w && !COMMON.has(w)) ?? [a, b].find((w) => w && !ARTICLES.has(w)) ?? a, part = /[^\p{L}\p{M}\d _.'-]/u;
  // (up to a comma, a bracket or the next cell)
  const sides = (before: string, after: string): string[] => [word(nameWords(before.split(part).at(-1)!).reverse()), word(nameWords(after.split(part)[0]))];
  const around = (m: RegExpMatchArray): Pair => ({ at: m.index!, sides: sides(text.slice(Math.max(0, m.index! - 60), m.index).replace(/\t+$/, ' '), text.slice(m.index! + m[0].length, m.index! + m[0].length + 60).replace(/^\t+/, ' ')), second: nameWords(/^\s*[\p{L}\d.'-]+ (\p{Lu}[\p{L}\d]+)/u.exec(text.slice(m.index! + m[0].length, m.index! + m[0].length + 60).replace(/^\t+/, ' '))?.[1] ?? '')[0] ?? '' });
  const found = [...text.matchAll(VS)].map(around);
  if (found.length) return found;
  // ("Rapid - Download" is no match, nor is "16 x 9")
  const both = (p: Pair): boolean => p.sides.some(tellsTeam) && p.sides.every((w) => /\p{L}/u.test(w) && !(about(w) & (DEMO | GET | LISTS | OTHER | APART | SHOWS | DOES | ACTS))), by = (sign: RegExp): Pair[] => [...text.matchAll(sign)].map(around).filter(both);
  const signs = by(/(?<=[\p{L}\d][ _]{1,3})x(?=[ _]{1,3}[\p{L}\d])/giu), dashes = signs.length ? signs : by(/(?<=[\p{L}\d]) +[-\u2013\u2014] +(?=[\p{L}\d])/gu).map((p) => ({ ...p, loose: true }));
  return dashes.length ? dashes : [...text.matchAll(/(?<=[^\t\n])\t+\s*\d{1,2}\s?[-:]\s?\d{1,2}\s*\t+(?=[^\t\n])/g)].map(around).filter(both);
}
/** Whether two words can be the name of one team: "nexus" and "nxs", "rapid" and "teamrapid". */
export function isLike(a: string, b: string): boolean {
  const [x, y] = [a, b].map((w) => w.replace(/^(?:team|clan)(?=.{3})|(?<=.{3})(?:gaming|gamers|esports?|team|clan|squad)$/, '')).sort((p, q) => p.length - q.length);
  if (x === y || (x.length > 2 && y.startsWith(x))) return true;
  let i = 0;
  for (const c of y) if (c === x[i]) i++;
  return x.length > 1 && x[0] === y[0] && i === x.length;
}

// ------------------------------------------------------------------ what stands around a link

/** These hold a whole list, or a whole page. */
export const WIDE = new Set(['', 'html', 'body', 'main', 'table', 'tbody', 'thead', 'tfoot', 'ul', 'ol', 'pre', 'form', 'section', 'nav', 'header', 'footer', 'aside', 'center']);
export const ROWS = new Set(['tr', 'li', 'article', 'dd']), CELLS = new Set(['td', 'th']), TABLE = new Set(['table']);

/** The first of these that an element is, or is in. */
export const upTo = (el: El | null, tags: ReadonlySet<string>): El | null => { for (let e = el; e; e = e.up) if (tags.has(e.tag)) return e; return null; };
export const rowOf = (el: El): El | null => upTo(el, ROWS);

export function lineStart(doc: Doc, el: El): number {
  const before = doc.text.slice(Math.max(0, el.from - MAX_ROW), el.from);
  return el.from - (before.length - 1 - before.lastIndexOf('\n'));
}

/** The largest small box around a link. */
export function cardOf(el: El): El {
  let card = el;
  while (card.up && !WIDE.has(card.up.tag) && card.up.to - card.up.from <= MAX_CARD) card = card.up;
  return card;
}
/** What belongs together: a row, a card, or the line that begins at this place. */
export function groupOf(doc: Doc, el: El): El | number {
  const row = rowOf(el);
  if (row && row.to - row.from <= MAX_ROW) return row;
  const card = cardOf(el);
  return card === el ? lineStart(doc, el) : card;
}
/** What stands in it. */
export function groupText(doc: Doc, el: El, row = groupOf(doc, el)): string {
  return typeof row === 'number' ? doc.text.slice(row, el.to + MAX_CARD).split('\n')[0] : doc.text.slice(row.from, Math.min(row.to, row.from + MAX_ROW));
}
export function timesIn(doc: Doc, from: number, to: number): string[] {
  const out = new Set<string>();
  let a = 0, b = doc.times.length;
  while (a < b) { const m = (a + b) >> 1; if (doc.times[m].at < from) a = m + 1; else b = m; }
  for (; a < doc.times.length && doc.times[a].at <= to && out.size < 5; a++) { const d = dateOfTime(doc.times[a].value); if (d) out.add(d); }
  return [...out];
}

// ------------------------------------------------------------------ headings

/** Whether a heading, of a column or of a part of the page, is about something else than demos: "Maps", "Screenshots". (Not "Map 1".) */
export const isApart = (heading: string): boolean => { const a = about(heading); return !!(a & (APART | OTHER)) && !(a & (DEMO | LOADS | MATCH)) && !/^\S+ ?\d$/.test(heading); };

const GAME = /^(?:cs|counter|strike|counterstrike|half|life|halflife|hl|steam|nosteam|valve)$/;
/** Whether a text is about the game itself: "Download CS 1.6", "cs16_full.zip". (Not "Game 1".) */
export const isGame = (s: string): boolean => { const words = wordsOf(s); return (words.some((w) => GAME.test(w)) || /\b(?:the|full) game\b/i.test(s)) && !(about(s) & (DEMO | MATCH | UNKNOWN)) && !mapsInText(s).length; };
/** Whether a line can be the title of a box with something else: "Latest demos", "Newest demo: ...", "Download CS 1.6". (Not "Here is the
 *  demo of our last match.", nor "Posted in: Featured, Demos".) */
export function isTitleOfOthers(line: string): boolean { const title = line.split(':')[0], n = title.length < 200 ? wordsOf(title).length : 9; return n < 5 && (isGame(line) || (!/[.!?,|]/.test(title) && tellsOfOthers(title))); }

/** What a heading is about: something else than the demo and its match ("Week 5"), or files of any kind ("Downloads", "Files"). '' for "Match
 *  details", "HLTV", and for what the list has as well: "Final". */
export function saysOf(heading: string, listed: string): 'else' | 'files' | '' {
  const its = wordsOf(listed), words = wordsOf(heading), isKnown = (w: string): boolean => its.includes(w) || !!(about(w) & (DEMO | MATCH | SHOWS));
  return words.some((w) => !isKnown(w) && !(about(w) & (GET | LOADS | LISTS)) && tells(w)) ? 'else' : words.some(isKnown) ? '' : 'files';
}

/** How many of these places, in their order, are at this one or before it. */
export function upToHere(places: readonly number[], at: number): number { let a = 0, b = places.length; while (a < b) { const m = (a + b) >> 1; if (places[m] <= at) a = m + 1; else b = m; } return a; }
/** The part of a page that a heading is over: the box that it stands in, or the one around that when it has a title bar for itself. */
export function partOf(doc: Doc, h: Heading): El {
  let box = h.box;
  while (box.up && box.to - box.from < h.text.length + 200 && plain(doc.text.slice(box.from, box.to)) === h.text) box = box.up;
  return box;
}
/** The heading that a place is below: the last one before it whose part goes on. (Not the one of a side column that has ended.) */
export function headingOver(doc: Doc, at: number): Heading | null {
  for (let i = headingAt(doc, at), n = 0; i >= 0 && n < 50; i--, n++) if (partOf(doc, doc.heads[i]).to > at) return doc.heads[i];
  return null;
}
/** The last heading at or before a place, by its number in Doc.heads. -1: there is none. */
export function headingAt(doc: Doc, at: number): number { let a = 0, b = doc.heads.length; while (a < b) { const m = (a + b) >> 1; if (doc.heads[m].at <= at) a = m + 1; else b = m; } return a - 1; }
