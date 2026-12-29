// The file on the page about one demo. The program goes on to it without another click only when that leaves no doubt: many sites show
// other demos on such a page, above all where the one that was picked is gone, and nobody would notice that another one opened. Else
// the person gets the downloads of the page to choose from, the likeliest first.
//
// These are two questions with two answers. How likely a link is (fileOf, levels) goes by what stands with it, also by names that are
// only alike: that puts the choices in order and marks one. Whether it is certain (certain.ts) goes by exactly the names of the list,
// and anything that may name somebody else is a veto. A rule that knows how sites write another match is never complete.
import { certainOnes } from './certain.ts';
import { beginsLikeMap, dateInName, datesInText, isMonth, mapInName, mapsInText, withoutMaps } from './facts.ts';
import { type Doc, type El, plain } from './html.ts';
import { formOf, judge, type Names, type PageLink, unescapeUrl } from './links.ts';
import type { PageDemo } from './page.ts';
import { BELOW_DEMOS, DEMO_FILE, groupOf, headingAt, headingOver, isApart, isGame, isLike, isTeam, isTitleOfOthers, lastPart, lineStart, MAX_CARD, MAX_ROW, MAX_STORY, nameWords, NO_TEAM, OTHER_FILE, ownName, PACKED_FILE, pairsIn, partOf, ROWS, saysOf, tells, tellsTeam, timesIn, upToHere, withoutEnding } from './parts.ts';
import { about, APART, DEMO, GET, LOADS, MATCH, NUMBER, OTHER, SEVERAL, UNKNOWN } from './words.ts';

/** The demo that a page is about, as the list says it: `url` is the link that led here, `page` the page of the list. */
export interface One { name: string; file: boolean; map: string; date: string; url: string; page: string }
/** The link to its file. `named`: it has the name of that file. Any other has to be recorded on the map that the list says. */
export interface OneFile { url: string; named: boolean }
/** What the page has. `file`: the link that is certain to be the one. `choices`: when none is, all that hand out something, the likeliest
 *  first. `likely`: something speaks for the first one. */
export interface Offered { file: OneFile | null; choices: Choice[]; likely: boolean }
/** A download: its address, where its link stands, the name of its file without the ending ('' when nothing says that), and what to call
 *  it: "Rapid vs Nexus: HLTV". */
export interface Choice { url: string; el: El; file: string; name: string }
const NOTHING: Offered = { file: null, choices: [], likely: false };
export interface OnePage { doc: Doc; links: PageLink[]; here: URL; names: Names; demos: PageDemo[]; dayOrder: () => boolean | null }

/** So many different links are compared, and each of them in so many places. */
const MAX_OFFERS = 200, MAX_PLACES = 500;
/** Nobody looks through more than this. */
const MAX_CHOICES = 100;
/** So much of the page is searched for the name of the file. */
const MAX_HEAD = 20_000;
/** So many characters before a link are searched for what stands over its box, and so many lines in all. A box is no larger than that. */
const MAX_BOX = 1_500, MAX_LINES = 400;

/** Whether a demo cannot be the listed one: it began later than the list says, or days before that. (The clocks of a site and of
 *  its server can be some hours apart, and a post about a match is written after it.) */
function isOtherDay(listed: string, found: string): boolean {
  const hours = listed.length > 10 && found.length > 10, at = (s: string): number => Date.parse(hours ? `${s.replace(' ', 'T')}Z` : s.slice(0, 10)), later = (at(found) - at(listed)) / 3_600_000;
  return later > (hours ? 14 : 24) || later < -72;
}

// ------------------------------------------------------------------ the match

/** What a text says about who played: this match, another one, or nothing. */
type Who = 'this' | 'other' | '';
export interface Match {
  /** `at`: a place in the text. The nearest line that names teams or a number counts: its own one, then the ones above it, then the ones
   *  below. (Around a short post stand the ones before and after it.) `file`: the text is the name of a file, and those have short names:
   *  "navi_vs_mouz" for "Natus Vincere vs mousesports". */
  who: (text: string, at?: number, file?: boolean) => Who;
  /** Whether the nearest map that a text names is not the one of the list. (Not one beyond the line that names this match.) */
  otherMap: (text: string, at?: number) => boolean;
  /** How surely the match stands above a link: 1 its teams, or, where no teams are named, the title that the list has, or its map and its
   *  day; 0.5 its teams and then others; 0 none of that. `moments`: the days that the text names. */
  above: (text: string, moments: () => string[]) => number;
  /** Whether a text names this match: its teams, its number, or the title that the list has. */
  isNamed: (text: string) => boolean;
  /** Whether half of a text or more is the title that the list has, word for word. */
  isTitle: (text: string) => boolean;
  /** Whether a heading or a line is about it: that, or nothing but its map. */
  isAbout: (line: string) => boolean;
  /** Whether a text has a score, and not the one of the list. */
  isOtherScore: (text: string) => boolean;
  /** Whether a text has a time of day, and not the one of the list. (No match ends 22:10, but one can end 22:19.) */
  isOtherTime: (text: string) => boolean;
  /** Whether all of these moments are of other days. */
  isLongAgo: (moments: string[]) => boolean;
  /** Whether a recording began after the moment that the list has. (Many lists have the end of the match, or when it was uploaded.) */
  isLater: (moment: string) => boolean;
  /** Whether one of these moments is that of the list, but for some minutes. */
  isNow: (moments: string[]) => boolean;
  /** Whether a recording began in the evening before the day of the list. (Its match went on past midnight, or was uploaded then.) */
  isNight: (moment: string) => boolean;
  /** The words that name its two teams. */
  teams: string[];
}

const isPair = (p: { sides: string[] }): boolean => p.sides.some(tellsTeam) && !p.sides.some((w) => NO_TEAM.test(w) || (w.length > 3 && isMonth(w)) || !!(about(w) & (MATCH | DEMO)));

/** The scores in a text, the larger number first: "16:12", "9 - 16". (Not the moments beside a day, "12/27/2026 - 21:05", and no match ends 22:10.) */
const scoresIn = (s: string): string[] => [...s.replace(/\d{4},?\s+(?:(?:at|um|o|[-\u2013|])\s+)?\d{1,2}:\d\d/g, ' ').matchAll(/(?<![\d.:/-])(\d{1,2})\s?[-:]\s?(\d{1,2})(?![\d.:/-])/g)].map((m) => [+m[1], +m[2]].sort((a, b) => b - a)).filter(([a, b]) => a < 17 || a - b < 5).map((n) => n.join(':'));

/** The lines of a text, the one with this place first, then the ones above it from below, then the ones below it. */
function linesFrom(text: string, at: number): string[] {
  const from = text.lastIndexOf('\n', at - 1) + 1, end = text.indexOf('\n', at), to = end < 0 ? text.length : end;
  return [text.slice(from, at), text.slice(at, to), ...text.slice(0, Math.max(0, from - 1)).split('\n').reverse(), ...text.slice(to + 1).split('\n')].filter((s) => s.trim());
}

/** From the list, and from the title of the page where the list names no teams. */
function matchOf(one: One, doc: Doc): Match {
  const titles = [...doc.heads.slice(0, 3).map((h) => h.text), doc.title], pairOf = (s: string): string[] | undefined => pairsIn(s).find(isPair)?.sides, hashes = (s: string): string[][] => [...s.matchAll(/(?:(\p{L}+)\s?)?#\s?(\d{1,7})(?!\d)/gu)].map((m) => [m[2], (m[1] ?? '').toLowerCase()]), hash = (s: string): string => hashes(s).at(-1)?.[0] ?? '';
  const said = [one.name, ...titles.slice(0, -1), /[\s_-](?:vs?\.?|x)[\s_-]/i.test(doc.title) ? doc.title : ''].find(pairOf) ?? '', words = [...new Set(nameWords(`${one.name} ${said}`))], teams = pairOf(said) ?? [], isSigned = pairsIn(said).some((p) => isPair(p) && !p.loose), number = teams.length ? '' : [one.name, ...titles].map(hash).find(Boolean) ?? '', numbered = [one.name, ...titles].flatMap(hashes)[0]?.[1] ?? '';
  const named = words.filter((w) => isTeam(w) || teams.includes(w)), plays = (w: string): boolean => words.includes(w) || named.some((x) => isLike(w, x)), day = one.date.slice(0, 10), began = one.date.length > 10 ? Date.parse(`${one.date.replace(' ', 'T')}Z`) : NaN;
  const whoIn = (line: string, file: boolean): Who => {
    const n = number && !file ? hashes(line).findLast(([, w]) => !w || about(w) & MATCH || w === numbered)?.[0] ?? '' : '';
    if (n && n !== number) return 'other';
    if (n || (one.file && line.includes(one.name))) return 'this';
    const { sides, loose, second } = (teams.length ? pairsIn(line).filter(isPair).at(-1) : null) ?? { sides: [], second: '' };
    if (!sides.length) return '';
    // (where the list writes "vs" a dash says little)
    if (second && isTeam(second) && isThis(sides) && !plays(second)) return '';
    return isThis(sides) ? 'this' : loose && isSigned && !file ? '' : sides.some((w) => tellsTeam(w) && !(file && w.length < 5) && !plays(w)) ? 'other' : '';
  };
  // (the lines above a link are looked at for each of the links below them)
  const lines = new Map<string, Who>(), whoOnce = (line: string): Who => { let w = lines.get(line); if (w === undefined) lines.set(line, w = whoIn(line, false)); return w; };
  const who = (text: string, at = text.length, file = false): Who => {
    if (file) return whoIn(text, true);
    for (const line of linesFrom(text, at)) { const w = whoOnce(line); if (w) return w; }
    return '';
  };
  // ("Frag demo by kix" and "Mix 170": the list has the same words)
  const listed = ` ${nameWords(one.name).join(' ')} `, isTitle = (line: string): boolean => {
    const w = line.length < 200 ? nameWords(line) : [];
    if (w.length < 2 || !listed.includes(` ${w.join(' ')} `)) return false;
    const rest = nameWords(withoutMaps(line).replace(/\d+(?:[.:/-]\d+)+/g, ' '));
    return (w.join('').length > 7 && !!(about(rest.join(' ')) & UNKNOWN)) || (rest.some((x) => /^\d{2,}$/.test(x)) && rest.some((x) => /^\p{L}/u.test(x)));
  };
  const isThis = (sides: string[]): boolean => sides.every((w) => (isTeam(w) ? plays(w) : words.includes(w)));
  // ("File information: Winter Cup Final": half of a line or more is the title that the list has)
  const hasTitle = (line: string): boolean => {
    const w = line.length < 200 ? nameWords(line) : [];
    for (let n = w.length - 1; n > 1 && 2 * n >= w.length; n--) for (let i = 0; i + n <= w.length; i++) if (isTitle(w.slice(i, i + n).join(' '))) return true;
    return false;
  };
  // ("Winter Cup Final (12 downloads)")
  const isNamed = (text: string): boolean => whoOnce(text) === 'this' || isTitle(text) || isTitle(text.replace(/\s*\(\s*\d+[^()]*\)\s*$/, ''));
  return {
    who, teams: teams.filter(isTeam),
    otherMap: (text, at = text.length) => {
      if (one.map) for (const line of linesFrom(text, at)) { const maps = mapsInText(line); if (maps.length) return !maps.includes(one.map); if (isNamed(line)) return false; }
      return false;
    },
    above: (text, moments) => {
      const w = who(text);
      if (w) return w === 'this' ? 1 : pairsIn(text).some((p) => p.sides.some(tellsTeam) && isThis(p.sides)) ? 0.5 : 0;
      if (text.split(/[\n\t]/).some((s) => isTitle(s) || hasTitle(s))) return 1;
      return (one.map || day) && (!one.map || text.toLowerCase().includes(one.map)) && (!day || moments().some((m) => m.startsWith(day))) ? 1 : 0;
    },
    isNamed,
    isTitle: (text) => isTitle(text) || hasTitle(text) || isTitle(text.replace(/\s*\(\s*\d+[^()]*\)\s*$/, '')),
    isAbout: (line) => whoOnce(line) === 'this' || isTitle(line) || hasTitle(line) || (!!one.map && mapsInText(line).includes(one.map) && !(about(withoutMaps(line)) & UNKNOWN)),
    isOtherScore: (text) => { const [a, b] = [scoresIn(text), scoresIn(one.name)]; return a.length > 0 && b.length > 0 && !a.some((s) => b.includes(s)); },
    isOtherTime: (text) => [...text.matchAll(/(?<![\d.:/-])(\d{1,2}):(\d\d)(?![\d.:/-])/g)].some((m) => { const [h, min] = [+m[1], +m[2]], at = one.date.slice(11, 16).split(':').map(Number); return h < 24 && min < 60 && (min > 30 || (Math.max(h, min) > 16 && Math.abs(h - min) > 4)) && !(at.length > 1 && Math.abs(h * 60 + min - at[0] * 60 - at[1]) <= 10); }),
    isLater: (moment) => moment.length > 10 && Date.parse(`${moment.replace(' ', 'T')}Z`) - began > 600_000,
    isLongAgo: (moments) => !!day && moments.length > 0 && moments.every((m) => isOtherDay(one.date, m)),
    isNight: (moment) => { const next = Date.parse(`${day}T00:00:00Z`) - Date.parse(`${moment.replace(' ', 'T')}Z`); return moment.length > 10 && next > 0 && next <= 3 * 3_600_000; },
    isNow: (moments) => moments.some((m) => m.length > 10 && Math.abs(Date.parse(`${m.replace(' ', 'T')}Z`) - began) <= 600_000),
  };
}

// ------------------------------------------------------------------ the links

/** A link that hands out something, in one of the places where it stands. */
export interface Offer {
  url: string;
  el: El;
  /** The name of the file that it names, without its ending, and what it says besides that. */
  file: string;
  says: string;
  /** "Mirror 2": it has the same file as another one. */
  isMirror: boolean;
  /** The largest box that has no other link of this kind. */
  box: El;
  /** The ones before and behind it that lead somewhere else. */
  before: Offer | null;
  after: Offer | null;
}

const FILE_IN = /[^\s"'()<>|:/\\\u201c\u201d\u201e]+\.(?:dem|zip|rar|gz|7z)(?![\w.])/i;
const MIRROR = /^\W*(?:mirror|spiegel|lustro|espejo|\u0437\u0435\u0440\u043a\u0430\u043b\u043e)(?!\p{L})/iu;
/** Whether a link stands in a box with other demos: below "Latest demos", "Comments" or "Screenshots", or behind "Newest demo:". What
 *  names this match on the way up ends the search: "Last match: Rapid vs Nexus". */
function amongOthers(doc: Doc, o: Offer, match: Match, linksIn: (from: number, to: number) => boolean): boolean {
  const { el, says } = o, isOthers = (line: string): boolean => isTitleOfOthers(line) && match.who(line) !== 'this';
  if (isOthers(says)) return true;
  // the headings that it is below, up to the largest. ("HLTV demo" can stand below "Statistics".)
  for (let i = headingAt(doc, el.from), size = Infinity, n = 0; i >= 0 && size > 1 && n < 50; i--, n++) {
    const h = doc.heads[i];
    if (h.size >= size) continue;
    size = h.size;
    if (match.who(h.text) === 'this') break;
    if ((isOthers(h.text) || (isApart(h.text) && !mapsInText(h.text).length && !(about(says) & DEMO && !(about(h.text) & OTHER)))) && partOf(doc, h).to >= el.to) return true;
  }
  let part = el, lines = 0;
  for (let box = el.up; box; part = box, box = box.up) {
    if (box.from === part.from) continue;
    // the lines before the part of the box that the link is in, the last one first
    let to = part.from;
    for (const line of doc.text.slice(Math.max(box.from, to - MAX_BOX), to).split(/[\n\t]/).reverse()) {
      if (++lines > MAX_LINES || match.isNamed(plain(line))) return false;
      if (isOthers(plain(line))) {
        // It counts for what comes right behind it, and for each row of a box of its own. (Not for what a page has beside that box.)
        const row = part.to - part.from <= 200 && box.to - box.from <= MAX_BOX && !PAGE_WIDE.has(box.tag);
        if ((row || !linksIn(to, part.from)) && upToHere(doc.headsAt, to) === upToHere(doc.headsAt, el.from - 1)) return true;
      }
      to -= line.length + 1;
    }
  }
  return false;
}
const PAGE_WIDE = new Set(['', 'html', 'body', 'main', 'form', 'section', 'center']);
const CELLS_AND_ROWS = new Set([...ROWS, 'td', 'th', 'dt']);

/** The numbers in an address that can be the one of a match: not a day ("/2026/12/27/": whatever a blog got in that month has it), not
 *  the year ("/2026/rapid-vs-nexus/", but "/match/2015/" and "?id=2015" are matches), and not the "2" of "de_dust2". */
function numbersOf(address: string, one: One): string[] {
  const s = unescapeUrl(address.replace(/^\w+:\/\/[^/]*/, '')).toLowerCase().split(one.map || '\n').join(' ').replace(/(?<!\d)(?:19|20)\d\d(?:([-_/.])\d{1,2}(?:\1\d{1,2})?|(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01]))(?!\d)/g, ' ');
  const isYear = (n: string, before: string, after: string): boolean => n === one.date.slice(0, 4) || (/^(?:199|20[0-3])\d$/.test(n) && (/[?&](?:y|year|season|jahr|rok|annee|ano|yil)=$/.test(before) || (!before.endsWith('=') && !!(about(after) & UNKNOWN))));
  return [...s.matchAll(/\d{2,}|(?<![a-z\d])\d(?![a-z\d])/g)].filter((m) => !isYear(m[0], s.slice(Math.max(0, m.index - 12), m.index), s.slice(m.index + m[0].length, m.index + m[0].length + 60))).map((m) => m[0]);
}

export function fileOf(one: One, { doc, links, here, names, demos, dayOrder }: OnePage): Offered {
  // The demo with its name. (A name can lose its spaces on the way, or get the moment of its upload in front.)
  const bareName = (s: string): string => s.toLowerCase().replace(/[\s_-]+/g, ' ').trim(), listed = bareName(one.name);
  const isIts = (name: string): boolean => one.file && (bareName(name) === listed || (listed.length > 11 && bareName(name).replace(/^[\da-f]{6,} /, '') === listed));
  const byName = demos.find((d) => d.clear && d.file && isIts(d.name));
  if (byName) return { ...NOTHING, file: { url: byName.url, named: true } };
  // (many sites answer the link of a deleted demo with their front page, their list or "deleted", and show their newest demos there)
  const front = /^\/(?:index\.\w+)?$/i.test(here.pathname) && !here.search;
  if (here.href === one.page || front || /\.(?:dem|zip|gz|rar|7z|bz2)$/i.test(new URL(one.url).pathname)) return NOTHING;

  // Every link that hands out something: "Download", "Demo (25 MB)", "Download part 2", "Rapid vs Nexus" in "/download/512/", and what is
  // attached to a topic, by the name of its file.
  const match = matchOf(one, doc), known = new Set(demos.filter((d) => d.clear).map((d) => d.url)), offers: Offer[] = [], attached = new Map<string, string>(), below = here.pathname.replace(/\/?$/, '/');
  for (const l of links) {
    const { url, link, text } = l, says = `${text} ${link.title}`, where = unescapeUrl(url.pathname + url.search);
    if ([here.href, one.page, one.url].includes(url.href) || OTHER_FILE.test(url.pathname) || OTHER_FILE.test(text) || /\/maps?\//i.test(url.pathname)) continue;
    const isFile = (s: string): boolean => s.length < 200 && (DEMO_FILE.test(s) || PACKED_FILE.test(s)), itself = [link.download, unescapeUrl(url.pathname)].map(lastPart).find(isFile);
    if (!itself && about(says) & SEVERAL) continue;
    // ("Download this file (rapid_vs_nexus.zip)", "rapid_vs_nexus.zip - 45 MB")
    const file = itself ?? [text, link.title, ...url.searchParams.values()].map((s) => lastPart(s.trim())).find(isFile) ?? FILE_IN.exec(`${text} ${link.title}`)?.[0] ?? '', name = file && withoutEnding(file);
    // (a picture behind the word "Download")
    const before = /\w/.test(says) ? '' : plain(doc.text.slice(lineStart(doc, link.el), link.el.from)), isLoad = MIRROR.test(text) || (!!(about(before) & LOADS) && !tells(before));
    const hands = isLoad || (about(says) & (LOADS | DEMO)) | (about(where) & (LOADS | GET)), isNamed = isLoad || !tells(says) || match.isNamed(text) || (!!(about(text) & LOADS) && !(about(says) & (OTHER | APART)) && !isGame(says));
    const isHand = known.has(url.href) || (!!hands && isNamed && (/\d/.test(where) || BELOW_DEMOS.test(where) || (below.length > 1 && url.pathname.startsWith(below))));
    // (not a map, nor the game, nor the configuration of a player, nor the screenshots of the match. "map1.zip" is the first demo.)
    const kind = about(name), isElse = isGame(name) || (!!(kind & OTHER || (kind & APART && !(kind & NUMBER))) && !(kind & DEMO));
    if ((file ? beginsLikeMap(file) || isElse : !isHand) || !judge(isLoad || (!!(about(where) & LOADS) && match.isNamed(text.replace(/^\s*download\s+|[\u201c\u201d"]/gi, ' ').split(file || '\n')[0].trim())) ? { ...l, text: 'Download' } : l, here, names, ownName(file), !!itself).clear) continue;
    if (offers.length < MAX_PLACES) offers.push({ url: url.href, el: link.el, file: name, says: plain((file ? says.split(file).join(' ').split(name).join(' ') : says).replace(/https?:\/\/\S*/gi, ' ').replace(MIRROR, ' ')), isMirror: MIRROR.test(text), box: link.el, before: null, after: null });
    if (file || !attached.has(url.href)) attached.set(url.href, file);
  }
  for (let i = 0, last: Offer | null = null; i < offers.length; i++) { if (i && offers[i - 1].url !== offers[i].url) last = offers[i - 1]; offers[i].before = last; }
  for (let i = offers.length - 1, next: Offer | null = null; i >= 0; i--) { if (offers[i + 1] && offers[i + 1].url !== offers[i].url) next = offers[i + 1]; offers[i].after = next; }
  for (const o of offers) while (o.box.up && !(o.before && o.box.up.from <= o.before.el.from) && !(o.after && o.box.up.to >= o.after.el.to)) o.box = o.box.up;

  const spots = links.map((l) => l.link.el.from), linksIn = (from: number, to: number): boolean => upToHere(spots, to - 1) > upToHere(spots, from - 1);
  const momentsIn = (from: number, to: number) => (): string[] => [...datesInText(plain(doc.text.slice(from, to).replace(/\t/g, ' | ')), dayOrder), ...timesIn(doc, from, to)];
  const urls = new Set(offers.map((o) => o.url));

  // The ones with the number of the match, or with the title in the address. (Not a number that the list has as well: the category, the
  // server. And "/match/170/demo/1" and "/match/175/demo/1" are two matches: each has a number that the other one lacks.)
  const asks = numbersOf(one.url, one), led = asks.length > 0 && !numbersOf(here.href, one).some((n) => asks.includes(n));
  const ofList = new Set(numbersOf(one.page, one)), all = new Set([...asks, ...(led ? [] : numbersOf(here.href, one))]), numbers = new Set([...all].filter((n) => !ofList.has(n)));
  const shares = (u: string): boolean => { const n = numbersOf(u, one); return n.some((x) => numbers.has(x)) && (n.every((x) => all.has(x)) || [...all].every((x) => n.includes(x))); };
  const title = numbers.size ? '' : unescapeUrl(here.pathname).replace(/\.\w{2,5}$/, '').split('/').filter(Boolean).at(-1) ?? '', ofTitle = title.length > 4 && unescapeUrl(one.url).includes(title) && !unescapeUrl(new URL(one.page).pathname).includes(`/${title}`);
  const isNumbered = (u: string): boolean => shares(u) || (ofTitle && unescapeUrl(new URL(u).pathname).includes(`/${title}/`));
  // ("172 | de_nuke" and "Wolves x Orbit | de_nuke" name another match, "Map 2 | de_nuke | Rapid" does not)
  const wordsAndNumbers = (s: string): string[] => nameWords(withoutMaps(s).replace(/\d+(?:[.:/-]\d+)+|\d+ ?[kmg]i?b\b/gi, ' ')).filter((w) => (/^\d+$/.test(w) ? Number(w) > 9 : /^\p{L}/u.test(w) && isTeam(w))), mine = wordsAndNumbers(`${one.name} ${doc.heads.slice(0, 3).map((h) => h.text).join(' ')} ${doc.title}`);
  const isRowOfOther = (text: string): boolean => wordsAndNumbers(text).some((w) => !mine.some((x) => (/^\d/.test(w) ? w === x : isLike(w, x))));
  // What stands in the row of a link, but not what belongs to the links beside it.
  const rowAt = (o: Offer): { from: number; to: number } => {
    const g = groupOf(doc, o.el), end = typeof g === 'number' ? doc.text.indexOf('\n', o.el.to) : g.to;
    return { from: Math.max(typeof g === 'number' ? g : g.from, o.before?.el.to ?? 0, o.el.from - MAX_ROW), to: Math.min(end < 0 ? Infinity : end, o.after?.el.from ?? Infinity, o.el.to + MAX_ROW) };
  };
  /** What its line says, without the word "Download" and the size. When that names nobody, what is above it comes first: "Rapid vs Nexus: HLTV". */
  const nameOf = (o: Offer): string => {
    const row = rowAt(o), from = Math.max(row.from, doc.text.lastIndexOf('\n', o.el.from - 1) + 1), end = doc.text.indexOf('\n', o.el.to), to = Math.min(row.to, end < 0 ? Infinity : end), clean = (s: string): string => plain(s.replace(/\(?\d+(?:[.,]\d+)?\s?[kmg]i?b(?:ytes?)?\b\)?/gi, ' ')).replace(/^[\s:|,;-]+|[\s:|,;-]+$/g, ''), link = clean(doc.text.slice(o.el.from, o.el.to)) || lastPart(unescapeUrl(new URL(o.url).pathname));
    const [before, after] = [doc.text.slice(from, Math.max(from, o.el.from)), doc.text.slice(Math.min(to, o.el.to), to)], beside = clean(`${before} ${after}`), says = !beside ? link : tells(link) || about(link) & DEMO ? clean(`${before} ${link} ${after}`) : beside;
    if (about(withoutMaps(says)) & UNKNOWN || isRowOfOther(says)) return says.slice(0, 120);
    // what stands in its smallest box, else the nearest line above it that says who played, else the heading
    const textOf = (box: El): string => clean(`${doc.text.slice(box.from, Math.max(box.from, o.el.from))} ${doc.text.slice(Math.min(box.to, o.el.to), box.to)}`);
    let box: El | null = o.el.up;
    while (box && box.to - box.from <= MAX_CARD && !textOf(box)) box = box.up;
    const inBox = box && box.to - box.from <= MAX_CARD && box.from >= (o.before?.el.to ?? 0) && box.to <= (o.after?.el.from ?? Infinity) ? textOf(box) : '';
    const above = doc.text.slice(Math.max(o.before?.el.to ?? 0, from - 300), from).split('\n').reverse().filter((line) => line.trim()).slice(0, 4);
    const heading = isRowOfOther(inBox) ? inBox : clean(above.find((line) => match.who(line)) ?? '') || (headingOver(doc, o.el.from)?.text ?? doc.title);
    return `${heading ? `${heading}: ` : ''}${says}`.slice(0, 120);
  };
  /** The question, with the likeliest first. */
  const ask = (levelOf: (o: Offer) => number): Offered => {
    const best = new Map<string, { o: Offer; level: number }>();
    for (const o of offers) { const level = levelOf(o), there = best.get(o.url); if (!there || level > there.level) best.set(o.url, { o, level }); }
    const all = [...best.values()].sort((a, b) => b.level - a.level).slice(0, MAX_CHOICES);
    return { file: null, choices: all.map(({ o }) => ({ url: o.url, el: o.el, file: o.file, name: o.file || nameOf(o) })), likely: !!all.length && all[0].level > 0 };
  };
  if (urls.size > MAX_OFFERS) return ask((o) => (isNumbered(o.url) ? 1 : 0));

  // What is surely another file: it has another name than the listed one (but "demo.zip" says nothing, and a page that tells the name of
  // the listed file can have it in a zip that is called otherwise), other teams, another map or another day in its name, or the address
  // of the listed one with another number.
  const itsName = one.file && doc.text.slice(0, MAX_HEAD).toLowerCase().includes(one.name.toLowerCase());
  const isOtherFile = (u: string): boolean => {
    const file = attached.get(u)!, name = withoutEnding(file), kind = about(name), map = mapInName(name), day = dateInName(name), isZip = PACKED_FILE.test(file) && !DEMO_FILE.test(file);
    if (!file) return numbers.size > 0 && numbersOf(u, one).length > 0 && formOf(new URL(u)) === formOf(new URL(one.url)) && !numbersOf(u, one).some((n) => numbers.has(n));
    if (one.file && !isIts(name) && !(kind & (DEMO | GET) && !(kind & (UNKNOWN | NUMBER))) && !(itsName && isZip)) return true;
    return match.who(name, 0, true) === 'other' || (!!one.map && !!map && map !== one.map) || (!!day && !!one.date && isOtherDay(one.date, day));
  };
  const otherFiles = new Set([...urls].filter(isOtherFile));

  /** A part of the text without the name of the file, and where the link stands in it. */
  const textIn = (o: Offer, from: number, to: number): { text: string; at: number } => { const before = `${doc.text.slice(from, Math.max(from, o.el.from))} ${o.file || o.isMirror ? o.says : doc.text.slice(o.el.from, o.el.to)} `; return { text: before + doc.text.slice(Math.min(to, o.el.to), to), at: before.length }; };

  /** What a part of the text says besides its links. */
  const labelOf = (from: number, to: number): string => { let s = '', at = from; for (let i = upToHere(spots, from - 1); i < links.length && spots[i] < to; i++) { if (spots[i] >= at) s += `${doc.text.slice(at, spots[i])} `; at = Math.max(at, links[i].link.el.to); } return s + doc.text.slice(at, Math.max(at, to)); };

  /** Whether a file has a name that has nothing to do with the match: "skins", "hltv-guide", or one more name than that of a team:
   *  "kings_rapid". (Not letters and numbers at random.) */
  const isStrange = (file: string): boolean => nameWords(withoutMaps(file)).some((w) => /^\p{L}{5,}$/u.test(w) && isTeam(w) && !mine.some((x) => isLike(w, x)));
  // Lists: boxes of one kind beside each other, each with a link and with something to say.
  const boxes = new Map<El, Map<string, Offer[]>>();
  for (const o of offers) if (o.box.up) { const kinds = boxes.get(o.box.up) ?? new Map<string, Offer[]>(), some = kinds.get(o.box.tag) ?? []; boxes.set(o.box.up, kinds.set(o.box.tag, [...some, o])); }
  const inList = new Set<Offer>(), isTheOne = new Map<Offer, number>(), twinOf = new Map<Offer, Offer>(), amongMatches = new Set<Offer>();
  for (const kinds of boxes.values()) for (const [tag, some] of kinds) {
    if (new Set(some.map((o) => o.url)).size < 2) continue;
    const rows = some.map((o, i) => { const from = Math.max(i ? some[i - 1].box.to : o.box.from, o.el.from - MAX_ROW), to = Math.min(o.box.to, o.el.to + MAX_ROW), { text, at } = textIn(o, from, to), moments = momentsIn(from, to)(); return { o, text, who: match.who(text, at), otherMap: match.otherMap(text, at), hasMap: !!one.map && text.toLowerCase().includes(one.map), moments, label: labelOf(from, to), own: textIn(o, Math.max(from, o.box.from), to).text }; });
    // (a menu of links that says nothing else is no list)
    if (!(CELLS_AND_ROWS.has(tag) ? rows.some((r) => r.who || r.hasMap || r.otherMap || r.moments.length || tells(r.label)) : rows.every((r) => tells(r.text)))) continue;
    // (what tells the rows apart: who played, or when. If nothing does, they can be the maps of this very match.)
    const apart = rows.some((r) => r.who) || new Set(rows.map((r) => r.moments[0] ?? '')).size > 1 || (!match.teams.length && rows.filter((r) => r.hasMap).length > 1);
    // (A box that names nobody, no map and no day is no row of a list: what stands above it counts, as for any other link. "Part 1" and
    // "Part 2" are as likely.)
    const isUnnamed = (r: (typeof rows)[number]): boolean => !match.who(r.own) && !mapsInText(r.own).length && !(r.moments.length && momentsIn(Math.max(r.o.box.from, r.o.el.from - MAX_ROW), Math.min(r.o.box.to, r.o.el.to + MAX_ROW))().length) && !isRowOfOther(r.own), unnamed = rows.filter(isUnnamed);
    for (const r of unnamed) if (r !== unnamed[0]) twinOf.set(r.o, unnamed[0].o);
    if (rows.some((r) => r.who === 'other')) for (const r of rows) if (!unnamed.includes(r)) amongMatches.add(r.o);
    for (const r of rows) {
      if (unnamed.includes(r)) continue;
      inList.add(r.o);
      const day = one.date.slice(0, 10), sameDay = r.moments.some((m) => m.startsWith(day) && (m.length < 11 || one.date.length < 11));
      if (r.who === 'other' || r.otherMap || match.isLongAgo(r.moments)) continue;
      const isOther = r.who !== 'this' && isRowOfOther(r.own);
      if (isOther && !isNumbered(r.o.url)) continue;
      if (r.who === 'this' || match.isNow(r.moments) || (isNumbered(r.o.url) && !(apart && r.moments.length))) isTheOne.set(r.o, 2);
      else if (r.hasMap && !isRowOfOther(r.text) && (!apart || (!!day && sameDay))) isTheOne.set(r.o, 1);
    }
  }

  // How surely each of them is the one: 2 its name or its row names both teams, 1 it stands with the match, 0 nothing speaks for it.
  // null: it is another one, or something else.
  const levels = new Map<Offer, number | null>();
  let story = 0, last: Offer | null = null;
  for (const o of offers) {
    const row = rowAt(o), { text, at } = textIn(o, row.from, row.to), who = match.who(text, at), moments = momentsIn(row.from, row.to), itsTeams = match.teams.length === 2 && match.teams.every((t) => nameWords(o.file || unescapeUrl(new URL(o.url).pathname)).some((w) => !/^(?:de|cs|vs)$/.test(w) && isLike(w, t)));
    // ("Our config: Download", and "Screenshots" in the cell before it. But "Comments: 3 | Download" are two things.)
    const label = labelOf(row.from, o.el.from).split(/[|\n\u2022\u00b7\u00bb]/).at(-1)!.split('\t').findLast((s) => s.trim()) ?? '', kind = about(label), isLabelled = !!(kind & (OTHER | APART)) && !(kind & (DEMO | MATCH | UNKNOWN | NUMBER)) && !mapsInText(label).length;
    const out = otherFiles.has(o.url) || isGame(o.says) || isLabelled || who === 'other' || (who === 'this' && match.isLongAgo(moments())) || match.otherMap(text, at) || (inList.has(o) && !isTheOne.has(o)) || (amongOthers(doc, o, match, linksIn) && !match.isNow([...moments(), dateInName(o.file)]));
    if (out) { levels.set(o, null); continue; }
    const twin = twinOf.get(o), its = twin && levels.get(twin);
    if (twin && its !== undefined && its !== null) { levels.set(o, its); story = o.box.to; last = o; continue; }
    const h = headingOver(doc, o.el.from), over = !h || match.isAbout(h.text) ? '' : saysOf(h.text, one.name), isBelowElse = over === 'else', isBelowFiles = over === 'files';
    // (its file can have the map and the moment in its name)
    const began = dateInName(o.file), fits = !!one.map && !!began && mapInName(o.file) === one.map, isIt = fits && (match.isNow([began]) || (urls.size === 1 && began.slice(0, 10) === one.date.slice(0, 10)));
    if (itsTeams || who === 'this' || isIt || inList.has(o)) {
      levels.set(o, itsTeams || who === 'this' || isIt ? 2 : isTheOne.get(o)!);
      story = o.box.to;
      last = o;
      continue;
    }
    // The match stands above it, and since then nothing began that is about something else. (The next one with nothing in between, "Download"
    // and "Download", is as likely as the first.)
    const from = Math.max(story, o.el.from - MAX_STORY), above = doc.text.slice(from, o.el.from);
    const same = last && last.url !== o.url && (levels.get(last) ?? 0) < 2 && !tells(doc.text.slice(last.el.to, o.el.from)) && upToHere(doc.headsAt, last.el.from) === upToHere(doc.headsAt, o.el.from);
    if (same) { levels.set(o, Math.min(1, levels.get(last!)!)); continue; }
    const level = match.above(above, momentsIn(from, o.el.from)), isElse = isBelowElse && h!.at > from;
    // ("skins.zip" below "Downloads" is for everybody, "winter-cup-final.zip" below the match can be its demo)
    levels.set(o, level && isBelowFiles && isStrange(o.file) ? 0 : (level && isElse) || (!level && fits) ? 0.5 : level);
    story = o.box.to < doc.text.length ? o.box.to : o.el.to;
    last = o;
  }

  const levelAt = (o: Offer): number => { const level = levels.get(o) ?? null; return level === null ? -1 : isNumbered(o.url) ? 3 : level; };
  if (!offers.length) return { ...NOTHING, file: onlyInScripts() };
  // (the address led to another page, a list: many sites answer like that when a demo is gone)
  if (led && demos.length > 2 && !offers.some((o) => levelAt(o) > 1)) return NOTHING;

  // Many sites count matches and files apart: a number is the one of the match in "/match/170/download" and "/demo.php?id=170", and with
  // "?id=170" on the page "?id=9" is another file.
  const isItsNumber = (o: Offer): boolean => { const u = new URL(o.url); return levelAt(o) === 3 && ((below.length > 1 && u.pathname.startsWith(below)) || !!(about(unescapeUrl(u.pathname + u.search)) & (DEMO | MATCH))); };
  const { sure, isOfOther } = certainOnes(one, doc, offers, match, { isOut: (o) => levelAt(o) < 0 || levelAt(o) === 0.5, isItsNumber, isAmongMatches: (o) => amongMatches.has(o), momentsIn: (from, to) => momentsIn(from, to)() }), forms = new Set(sure.filter((o) => levelAt(o) === 3).map((o) => formOf(new URL(o.url))));
  // (a mirror has the same file)
  const several = sure.filter((o) => levelAt(o) === 3 || !forms.has(formOf(new URL(o.url)))), some = [...new Set((several.every((o) => o.isMirror) ? several.slice(0, 1) : several.filter((o) => !o.isMirror)).map((o) => o.url))], isStrong = (u: string): boolean => sure.some((o) => o.url === u && levelAt(o) > 1);
  // Of several the one whose file has the map and the day in its name, the one that says "Download" where all have the number or the teams
  // of the match, or one of two links to the same file.
  const isExact = (u: string): boolean => { const n = withoutEnding(attached.get(u)!); return !!one.map && mapInName(n) === one.map && !!one.date && dateInName(n).slice(0, 10) === one.date.slice(0, 10); };
  const speaksOfDemo = (u: string): boolean => offers.some((o) => o.url === u && !!((about(o.says) | about(o.file)) & DEMO || (o.file && !o.says)));
  const loads = (u: string): boolean => offers.some((o) => o.url === u && about(o.says) & LOADS), exact = some.filter(isExact), left = some.length < 2 ? some : exact.length ? exact : some.every(isStrong) ? (some.some(speaksOfDemo) ? some.filter(speaksOfDemo) : some.filter(loads)) : some;
  const [first, more] = left, name = first && attached.get(first)!.toLowerCase();
  if (first && (!more || (name && left.every((u) => attached.get(u)!.toLowerCase() === name)))) return { ...NOTHING, file: { url: left.find((u) => known.has(u)) ?? first, named: false } };
  return ask((o) => (sure.includes(o) ? 4 : isOfOther(o) ? -1 : 0) + levelAt(o) * (isOfOther(o) ? 0 : 1));

  /** A page that a script draws can carry the address of the demo along. */
  function onlyInScripts(): OneFile | null {
    const [d, more] = demos;
    return d && !more && d.clear && !links.some((l) => l.url.href === d.url) && !(one.file && d.file) && match.who(d.name, 0, true) !== 'other' && (!one.map || !d.map || d.map === one.map) && !isOtherDay(one.date, d.date) ? { url: d.url, named: false } : null;
  }
}
