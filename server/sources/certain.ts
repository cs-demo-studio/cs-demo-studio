// Which download on the page about one demo is certain to be that demo. How likely each of them is (onedemo.ts) goes by names that are
// alike ("nexus" and "nxs"), and that is good enough for a mark in the question. To open a file without one, the match has to stand
// above it, or in its row, with exactly the names that the list has, and nothing on the way may name anybody else.
//
// No program knows all the ways in which a site can write another match. So whatever is not understood is a veto: one too many costs a
// click, one too few opens the wrong demo. A new rule belongs here only when it takes something away.
import { dateInName, isMonth, MAP_WORDS, mapInName, mapsInText, withoutMaps } from './facts.ts';
import { type Doc, plain } from './html.ts';
import type { Match, Offer, One } from './onedemo.ts';
import { COMMON, EMPTY_WORDS, headingOver, isLike, isTitleOfOthers, MAX_CARD, MAX_ROW, MAX_STORY, nameWords, NO_TEAM, saysOf, tellsTeam, upToHere } from './parts.ts';
import { about, DEMO, GET, LOADS, MATCH, PAGE, SHOWS, UNKNOWN } from './words.ts';

// ------------------------------------------------------------------ words

/** Small words that stand around a download in many languages, and never name anybody. */
const SMALL = new Set(nameWords('vs versus gegen kontra contra contre proti tegen против version package icon starten start begin mirror checksum md5 license licence freeware quote reply attached expiry pending have fun enjoy was are we you your on an its good nice gg played won lost beat against please thanks thx back zuruck wstecz powrot retour volver zpet atras voltar назад uploaded posted author submitted added written source host length duration quality fps format '
  + 'ist unserem letzten viel spass ein eine wir haben gegen gewonnen verloren aufgenommen hochgeladen autor dauer tu masz demko naszego meczu milego ogladania przez dodano wygralismy przegralismy '
  + 'esta que lo disfruten con por para un una ganamos perdimos subido jogo divirtam se ganhamos perdemos enviado tamanho voici bon visionnage avec pour une nous avons gagne perdu auteur '
  + 'вот нашего матча приятного просмотра мы выиграли проиграли автор tady je naseho zapasu vyhrali prohrali velikost скачиваний cкачиваний загрузок просмотров файла прикреплен '
  + 'sunday monday tuesday wednesday thursday friday saturday sonntag montag dienstag mittwoch donnerstag freitag samstag heute gestern'));
/** What has a box or a line for itself on such a page, and is no demo: "Anticheat", "Our configs". */
const OTHER_THINGS = /^(?:\p{L}+ )?(?:anti-?cheat|configs?|cfgs?|maps?|screen(?:shot)?s?|movies?|videos?|clients?|patch(?:es)?|plugins?|tools?|sprays?|logos?|skins?|models?|software|programs?)(?: files?)?:?$/iu;
/** What a site says about a demo that it no longer has: "Demo: expired", "The demo was deleted." */
const GONE = /(?<!\p{L})(?:expired|deleted|removed|unavailable|not (?:available|uploaded|found|recorded)|no longer|missing|lost|gone|none|n\/a|abgelaufen|gel(?:\u00f6|oe|o)scht|nicht (?:mehr )?(?:verf(?:\u00fc|ue|u)gbar|vorhanden)|kein[e]?|usuni\p{L}+|wygas\p{L}+|niedost\p{L}+|brak|expirad[oa]|eliminad[oa]|borrad[oa]|no disponible|indispon\p{L}+|supprim\p{L}+|expir\u00e9e?|smaz\p{L}+|nedostupn\p{L}+|\u0443\u0434\u0430\u043b\p{L}+|\u043d\u0435\u0434\u043e\u0441\u0442\u0443\p{L}+|\u0438\u0441\u0442\u0435\u043a\p{L}*)(?!\p{L})/iu;
/** "1v4", "mr15", "1st", "720p". */
const FORMAT = /^(?:\d+(?:v|on)\d+|mr\d+|\d+(?:st|nd|rd|th|k|p|hz|fps|kbps))$/;
/** Which match of a cup it is: "Semifinal", "Grand Final", "Third place". */
const STAGE = /^(?:(?:semi|quarter|halb|viertel|achtel|\u043f\u043e\u043b\u0443|cwierc|pol)?final(?:e|a|s|es|en)?|(?:\u043f\u043e\u043b\u0443)?\u0444\u0438\u043d\u0430\u043b|semis?|quarters?|place|platz|miejsce|bracket)$/u, WHICH_STAGE = /^(?:grand|big|small|kleines|grosses|third|3rd|3|fifth|lower|upper|winners?|losers?|consolation)$/;
/** What counts matches, also with a ":" before the number. And what is counted on every page, and changes from visit to visit. */
const COUNTED = /^(?:pugs?|mix|cw|war|week|round|game|map|day|part|no|nr|spiel|spieltag|runde|mecz|kolejka|partida|jornada|\u043c\u0430\u0442\u0447|\u0442\u0443\u0440)$/, STATISTICS = /^(?:hits?|times|downloaded|downloads?|views?|viewed|votes?|repl(?:y|ies)|comments?|posts?|rating|aufrufe|antworten|odslon\p{L}*|pobra\p{L}*|visitas|descargas|vues|\u043f\u0440\u043e\u0441\u043c\u043e\u0442\u0440\p{L}*|\u0437\u0430\u0433\u0440\u0443\u0437\p{L}*|\u0441\u043a\u0430\u0447\u0438\u0432\p{L}*)$/u;
/** A label before the title of a match: "Match: ...", "Title | ...". */
const TITLE_LABEL = /^(?:title|name|event|titel|bezeichnung|nazwa|tytul|nombre|titulo|nome|titre|nom|nazev|\u043d\u0430\u0437\u0432\u0430\u043d\u0438\u0435)$/;

/** What says who played, one team in each line: "Team 1: Kings", "Opponent | Kings". */
const WHO = /^(?:(?:home|away|heim|gast|guest|enemy)?[ -]?(?:team|clan|squad)s?|opponents?|enemy|gegner|przeciwnik|rival|adversaire|advers[a\u00e1]rio|soupe\u0159|rakip|\u0441\u043e\u043f\u0435\u0440\u043d\u0438\u043a|\u043a\u043e\u043c\u0430\u043d\u0434\u0430|winner|loser|sieger|verlierer|home|away|heim|gast|guest)(?: ?[12ab])? ?[:\t]\s*(?=\S)/iu;
/** The links to the matches beside this one: "Previous demo", "Next match: Kings". */
const BESIDE = /(?:^|[|\t] ?)(?:the |download )?(?:previous|prev\.?|next|earlier)(?: (?:hltv )?(?:demos?|match(?:es)?|games?|wars?|cws?|pugs?|meetings?)(?!\p{L})| ?:)/iu;
/** Labels of the day of a match. Any other can have a day of its own: "Uploaded: 28.12.2026", "Joined: 12.03.2009". */
const DAY_LABEL = /^(?:date|day|time|played|when|match|kick-?off|start|beginn|datum|data|dzien|kiedy|termin|fecha|quando|jour|tarih|\u0434\u0430\u0442\u0430|\u0432\u0440\u0435\u043c\u044f)$/;
/** Teams without a name: "Rapid vs Mix". */
const NAMELESS = /^(?:mix|pugs?|randoms?)$/;
/** Parts of a cup with a letter: "Group B", "Final II". */
const LETTERED = /(?<!\p{L})(\p{L}{3,})[ .-]{1,2}([a-h]|i{1,3}|iv)(?![\p{L}\d])/giu;
/** Maps without their "de_": "Nuke". */
const BARE_MAPS = new Set(MAP_WORDS.split(' ').filter((w) => w.length > 3));
/** A score that ends a match, not one of its halves. */
const END_SCORE = /(?<![\d.:/-])(?:(?:1[3-9]|[2-9]\d)\s?[-:]\s?\d{1,2}|\d{1,2}\s?[-:]\s?(?:1[3-9]|[2-9]\d))(?![\d.:/-])/;

/** What a forum writes behind an attached file, in its own language: "(45235.2 KB - runtergeladen 12 Mal.)", "Dateityp: zip", "application/zip". */
const FILE_NOTE = /\b(?:mime[ -]?type:? *)?\b(?:application|audio|video|image|text)\/[\w.+-]+|\(\s*\d+(?:[.,]\d+)?\s?(?:[kmg]i?[bo]|[\u043a\u043c\u0433]\u0431|bytes?|\u043c\u0435\u0433\u0430\u0431\u0430\u0439\u0442)(?!\p{L})[^()]*\)(?:\s*[\p{L}. -]{3,30}:\s*\d+(?!\d))?|^\s*[\p{L} ]{3,30}:\s*(?:zip|rar|dem|gz|7z)(?![\p{L}\d])/giu;
/** The text of a page has the line breaks and indents of its source as single spaces around its cells, and in "nexus_de_nuke.zip" stands a map. */
const tidy = (s: string): string => s.replace(FILE_NOTE, ' ').replace(/(?<=[\p{L}\d_])\.(?:dem|zip|rar|gz|7z|bz2)(?![\p{L}\d])/giu, '').replace(/_(?=(?:de|cs|as|aim|fy|awp|he|ka)_[a-z])/gi, ' ').replace(/[ \u00a0]*\t[ \t\u00a0]*/g, '\t').replace(/ {2,}/g, ' ').trim();
/** Without what every site says about a file: the day, the size, how often it was fetched, who put it there. */
const withoutFacts = (s: string): string => withoutMaps(s.replace(FILE_NOTE, ' ')).replace(/\d+(?:[.:/-]\d+)+/g, ' ').replace(/(?:\p{L}{3,}\.?\s\d{1,2}(?:st|nd|rd|th)?,?|\d{1,2}(?:st|nd|rd|th)?\.?\s\p{L}{3,}\.?,?)(?=\s(?:19|20)\d\d)/gu, (m) => (m.split(/[\s.,\d]+/).some(isMonth) ? ' ' : m)).replace(/\b(?:19|20)\d\d\b/g, ' ')
  .replace(/\d+(?:[.,]\d+)?\s?[kmg]i?b\b|\(\s*\d+\s*\)|\b\d+ *(?:x|times|hits|views|klicks|mal|downloads?|comments?|votes?|min(?:ute)?s?|sec|kills?|frags?|rounds?)\b/gi, ' ').replace(/(?<!\p{L})(?:by|von|przez|por|par|door|av|af|da|od|\u043e\u0442)\s+[\p{L}\d_.-]+/giu, ' ');
const wordsIn = (s: string): string[] => nameWords(withoutFacts(s));
/** Whether a word can be the name of somebody, or a part of it. Teams are also called "Pro", "SK" and "Old School", with words that every
 *  page has. */
const canBeName = (w: string): boolean => /\p{L}/u.test(w) && w.length > 1 && !SMALL.has(w) && !NO_TEAM.test(w) && !FORMAT.test(w) && !EMPTY_WORDS.has(w) && (/\d/.test(w) || !!(about(w) & UNKNOWN) || !(about(w) & ~PAGE));

// ------------------------------------------------------------------ two names with a sign between them

const SIGN = '(?:vs?|versus|against|gegen|kontra|contra|contre|contro|proti|tegen|ellen|\u043f\u0440\u043e\u0442\u0438\u0432)\\.?|x', SCORE = '\\d{1,2}\\s?[-:]\\s?\\d{1,2}';
/** A dash, "/", "&" and ":" can stand between any two words, a "vs" cannot. */
const BETWEEN = new RegExp(`(?<=[\\p{L}\\d)\\]][ _\\t]{1,3})(?:${SIGN}|[[(]?${SCORE}[\\])]?|[-\\u2013\\u2014/&:])(?=[ _\\t]{1,3}[\\p{L}\\d([])|(?<=[\\p{L}\\d]{2})[/&](?=[\\p{L}\\d][\\p{L}\\d-])`, 'giu');
/** Where a name ends. (Not at the ":" of "16:12".) */
const NAME_ENDS = /[,;|()[\]\t\u00bb\u203a>"\u201c\u201d]|:(?!\d)|\s[-\u2013\u2014/&]\s/;
type Sign = 'vs' | 'score' | 'dash';
interface Pairing { sides: string[]; sign: Sign }
/** Without the signs that names have around them: "[KGS] vs [ORB]", "-=Kings=- vs.-=Orbit=-". */
const withoutSigns = (s: string): string => s.replace(/[^\s\p{L}\d]*([/&])[^\s\p{L}\d]*(?=[\p{L}\d])/gu, '$1').replace(/(?<=\bvs?\.)(?=\S)/giu, ' ').replace(/(?<!\S)[^\s\p{L}\d]+(?=[\p{L}\d])|(?<=[\p{L}\d])[^\s\p{L}\d,;]+(?!\S)/gu, ' ').replace(/ {2,}/g, ' ');
const pairsOf = (line: string): Pairing[] => [...line.matchAll(BETWEEN)].map((m, i, all) => ({ sides: [line.slice(i ? all[i - 1].index + all[i - 1][0].length : 0, m.index).split(NAME_ENDS).at(-1)!, line.slice(m.index + m[0].length, all[i + 1]?.index).split(NAME_ENDS)[0]], sign: !/\d/.test(m[0]) ? (/\p{L}/u.test(m[0]) ? 'vs' : 'dash') : /^\W*(?:1[7-9]|2[0-3]):|:(?:0\d|[3-5]\d)\W*$/.test(m[0]) ? 'dash' : 'score' }));
/** The pairs of names in a line. Where it has a "vs", a dash or a score beside it says nothing. */
function pairingsIn(line: string): Pairing[] {
  const s = line.replace(/(?<=\S)[-_](vs?|versus)[-_](?=\S)/giu, ' $1 '), hasNames = (p: Pairing): boolean => p.sides.every((side) => /\p{L}/u.test(withoutFacts(side)));
  let all = pairsOf(s);
  if (!all.length || !all.every(hasNames)) { const more = pairsOf(withoutSigns(s)).filter(hasNames); all = more.length ? more : all.filter(hasNames); }
  return all.some((p) => p.sign === 'vs') ? all.filter((p) => p.sign === 'vs') : all;
}

/** What stands between two names in a cell or a line of its own: "vs", "16:9", or "16" and "9". */
const ALONE = /^(?:vs?\.?|versus|x|[-:\u2013]|\d{1,2}(?:\s?[-:]\s?\d{1,2})?)$/i, ENDS_WITH_SIGN = new RegExp(`\\s(?:${SIGN})\\s*$`, 'iu'), BEGINS_WITH_SIGN = new RegExp(`^\\s*(?:${SIGN})\\s`, 'iu');
interface Line { from: number; raw: string }
/** "Rapid", "16:9" and "Kings" in three cells, or one below the other, are one line. */
function joined(lines: Line[]): Line[] {
  const cells = (l: Line | undefined): string[] => (l ? l.raw.trim().split(/\s*\t\s*/) : ['']), isShort = (s: string): boolean => s.length < 100 && /\p{L}/u.test(s) && !s.endsWith(':') && nameWords(s).length < 10, out: Line[] = [];
  for (let i = 0; i < lines.length; i++) {
    let n = i + 1;
    // ("Author:" and "kix" below it)
    if (/^[^\t:\d]{2,30}:$/.test(lines[i].raw.trim()) && n < lines.length && lines[n].raw.length < 100) { out.push({ from: lines[i].from, raw: `${lines[i].raw.trim()}\t${lines[n].raw.trim()}` }); i = n; continue; }
    while (n < lines.length && n < i + 5 && ALONE.test(lines[n].raw.trim())) n++;
    const between = lines.slice(i + 1, n).map((l) => l.raw.trim()).join(' '), sign = /[vx]/i.test(between) ? 'vs' : /^\d+\D+\d+$/.test(between) ? between.replace(/\D+/, ':') : between && !/\d/.test(between) ? '-' : !between && (ENDS_WITH_SIGN.test(lines[i].raw) || BEGINS_WITH_SIGN.test(lines[n]?.raw ?? '')) ? ' ' : '';
    const above = cells(lines[i]), below = cells(lines[n]), [a, b] = [above.at(-1)!, below[0]];
    // ("Demo" and "-", or "Nuke" and "-": there is none)
    if (sign === '-' && (about(a) & (DEMO | LOADS) || BARE_MAPS.has(nameWords(a).at(-1) ?? ''))) { out.push({ from: lines[i].from, raw: `${a}: -` }); i = n - 1; continue; }
    if (!sign || !isShort(a) || !isShort(b) || (sign !== ' ' && (pairingsIn(a).length || pairingsIn(b).length))) { out.push(lines[i]); continue; }
    out.push({ from: lines[i].from, raw: [...above.slice(0, -1), `${a} ${sign} ${b}`, ...below.slice(1)].join('\t') });
    i = n;
  }
  return out;
}
const joinCells = (line: string): string => (line.includes('\t') ? joined(line.split('\t').map((raw) => ({ from: 0, raw }))).map((l) => l.raw).join('\t') : line);

// ------------------------------------------------------------------ the links

/** What a line says: this match, another one or something else, how many names that nobody knows, whether it can be the title of a box
 *  ("Top 5", but not "HLTV demo", "de_nuke" or "16:12"), and whether it has nothing but one of the two teams, or one name. */
interface Said { its: boolean; other: boolean; strange: number; isShort: boolean; team: string; isName: boolean }
const PROSE: Said = { its: false, other: false, strange: 0, isShort: false, team: '', isName: false };
/** A team: its words in the list, and the one that has to be there. (Beside it can stand what is in front of it in its row.) */
interface Team { words: ReadonlySet<string>; key: string }
const NOBODY: ReadonlySet<string> = new Set();

/** What the other part has found out about the links. */
export interface Hints { isOut: (o: Offer) => boolean; isItsNumber: (o: Offer) => boolean; isAmongMatches: (o: Offer) => boolean; momentsIn: (from: number, to: number) => string[] }

export function certainOnes(one: One, doc: Doc, offers: readonly Offer[], match: Match, hints: Hints): { sure: Offer[]; isOfOther: (o: Offer) => boolean } {
  const listed = new Set(nameWords(`${one.name} ${one.date}`)), day = one.date.slice(0, 10);
  const isUnknown = (w: string): boolean => canBeName(w) && (/\d/.test(w) || !!(about(w) & UNKNOWN));
  /** Names and numbers in a text that nobody knows and that are not among these. */
  const strangers = (s: string, its: ReadonlySet<string>): string[] => {
    const text = withoutFacts(s), out = nameWords(text).filter((w) => isUnknown(w) && !its.has(w));
    // ("Pug 168" and "172", but not "Server 12" and "10 players")
    for (const m of text.matchAll(/(?:(\p{L}+)[\s:#]+)?(?<![\p{L}\d])(\d{2,7})(?![\p{L}\d])(?: (\p{L}+))?/gu)) if (!its.has(m[2]) && (m[1] ? !!(about(m[1]) & (MATCH | UNKNOWN)) : !m[3] || !!(about(m[3]) & (UNKNOWN | MATCH | DEMO | GET | LOADS)))) out.push(m[2]);
    return out;
  };

  // The two teams, as the list has them. Without any the title of the page says who played.
  const isMatch = ({ sides, sign }: Pairing): boolean => (sign === 'dash' ? sides.every((s) => wordsIn(s).some((w) => canBeName(w) || NAMELESS.test(w))) : sides.some((s) => wordsIn(s).some(tellsTeam))) && (sign === 'vs' || sides.some((s) => wordsIn(s).some((w) => canBeName(w) && !COMMON.has(w))));
  const team = (side: string, isLast: boolean): Team => { const words = wordsIn(side), near = isLast ? [...words].reverse() : words; return { words: new Set(words), key: near.find((w) => canBeName(w) && !COMMON.has(w)) ?? near.find((w) => canBeName(w) && tellsTeam(w)) ?? near[0] }; };
  const itsNames = wordsIn(one.name).filter(isUnknown), teamsIn = (all: Pairing[]): Team[][] => all.filter(isMatch).map(({ sides }) => [team(sides[0], true), team(sides[1], false)]), inList = teamsIn(pairingsIn(tidy(one.name)));
  // ("27.12.2026 de_nuke", or "Pug: Team A vs Team B". In the title of a page the name of the site can stand behind a dash.)
  const ours = inList.length || itsNames.length ? inList : [doc.title, ...doc.heads.slice(0, 3).map((h) => h.text)].map((s) => teamsIn(pairingsIn(tidy(s)).filter((p) => p.sign !== 'dash'))).find((t) => t.length) ?? [], hasTeams = ours.length > 0, hasName = hasTeams || itsNames.length > 0;
  // ("Rapid.B" is not "Rapid")
  const isTeamOf = (words: string[], t: Team): boolean => words.includes(t.key) && !(/^[a-h]$/.test(words[words.indexOf(t.key) + 1] ?? '') && !t.words.has(words[words.indexOf(t.key) + 1])) && words.every((w) => t.words.has(w) || COMMON.has(w) || !(canBeName(w) || (/^\d+$/.test(w) && !listed.has(w))));
  /** Whether exactly these two play. (Two cells of the list can have the teams, without a sign between them: then both names have to be in it.) */
  const isOurs = ({ sides }: Pairing, its: ReadonlySet<string>): boolean => { const [a, b] = sides.map(wordsIn); return hasTeams ? ours.some(([x, y]) => (isTeamOf(a, x) && isTeamOf(b, y)) || (isTeamOf(a, y) && isTeamOf(b, x))) : [a, b].every((w) => w.some((x) => its.has(x) && canBeName(x)) && !w.some((x) => canBeName(x) && !its.has(x))); };
  const hasTeam = (words: string[]): boolean => ours.some((o) => o.some((t) => words.includes(t.key)));
  /** Whether all of it can be a name: "Pro 100" and "Mix", but not "10 players". */
  const isNameless = (words: string[]): boolean => { const w = words.filter((x) => !COMMON.has(x) && !SMALL.has(x)); return w.length === 1 && NAMELESS.test(w[0]); };
  const isName = (words: string[]): boolean => isNameless(words) || !/^\d+$/.test(words[0]) && words.some(canBeName) && words.every((w) => w.length < 2 || /^\d+$/.test(w) || canBeName(w));

  /** Words with a number: "pug 170", "week 3", "semifinal 2", and who made it: "demo by kix". */
  const countsIn = (s: string): string[][] => [...withoutMaps(s).matchAll(/(\p{L}{2,})([\s#.:-]{0,3})(\d{1,7})(?!\d|[.:/-]\d)/gu)].map((m) => [nameWords(m[1])[0] ?? '', String(Number(m[3])), m[2]]).filter(([w, , sign]) => !isMonth(w) && !SMALL.has(w) && !STATISTICS.test(w) && (!sign.includes(':') || COUNTED.test(w) || !!(about(w) & MATCH)))
    .concat([...s.matchAll(/(\p{L}+ (?:by|von|przez|por|par)) ([\p{L}\d]+)/giu), ...s.matchAll(LETTERED)].map((m) => [m[1].toLowerCase(), m[2].toLowerCase()]));
  const stagesIn = (s: string): string => { const w = nameWords(s.replace(/\bfinal (?:score|result|standings?)\b/gi, ' ')); return w.some((x) => STAGE.test(x)) ? [...new Set(w.filter((x) => STAGE.test(x) || WHICH_STAGE.test(x)))].sort().join(' ') : ''; };
  const itsCounts = countsIn(one.name), itsStage = stagesIn(one.name);
  /** Whether a line has such a word of the list with another number or name, or another stage of the cup. */
  const isOtherPart = (line: string): boolean => countsIn(line).some(([w, n]) => itsCounts.some(([x]) => x === w) && !itsCounts.some(([x, m]) => x === w && m === n)) || (!!itsStage && !!stagesIn(line) && stagesIn(line) !== itsStage);

  // A list that names no teams: "Winter Cup Final", "kix ace on de_nuke", "Pug 3".
  const titleWords = (s: string): string[] => wordsIn(s).filter((w) => /\p{L}/u.test(w) && !SMALL.has(w)), itsWords = new Set(titleWords(one.name));
  const rowWords = ` ${wordsIn(one.name).join(' ')} `, hasCount = (s: string): boolean => s.split(/\s+/).length < 4 && countsIn(s).some(([w, n]) => (COUNTED.test(w) || !!(about(w) & MATCH)) && itsCounts.some(([x, m]) => x === w && m === n));
  /** Whether a line is its title, or has it before a ":" or behind one: not "raz0r ace on de_nuke", nor "27.12.2026, kix". */
  const isItsTitle = (line: string): boolean => !inList.length && [line, ...line.split(/\t+|\s[-\u2013\u2014|\u00bb\u203a:]+\s|[:,]\s/)].some((s) => {
    const w = titleWords(s), isPhrase = rowWords.includes(` ${wordsIn(s).join(' ')} `) || match.isTitle(line);
    return isPhrase && new Set(w.filter((x) => itsWords.has(x))).size >= Math.min(2, itsWords.size) && (hasName ? (strangers(s, NOBODY).length > 0 || match.isTitle(s)) && (itsNames.every((x) => w.includes(x)) || !strangers(s, listed).length) : hasCount(s) || match.isTitle(line));
  });
  /** Whether a line names exactly this match. */
  const names = (line: string, all: Pairing[], its: ReadonlySet<string>): boolean => all.some((p) => isOurs(p, its)) || isItsTitle(line);
  const isTitle = (line: string): boolean => names(line, pairingsIn(line), listed), heads = doc.heads.slice(0, 3).map((h) => tidy(h.text)).filter((t) => isTitle(t) || (!hasName && pairingsIn(t).length > 0));
  const pageTitle = tidy(doc.title), own = isTitle(pageTitle) ? [pageTitle.split(/\s[-\u2013\u2014|\u00bb\u203a:]+\s/).find(isTitle) ?? ''] : [], titles = [...heads, ...own], its = new Set([...listed, ...nameWords(titles.join(' '))]), titleOfPage = titles.length ? new Set(titleWords(titles[0])) : itsWords;

  /** What stands behind a label like "Match:", '' behind any other: that is a fact of this match. */
  const valueOf = (line: string): string => { const m = /^([^\t:]{2,30}):\s+(?=\S)/.exec(line) ?? /^([^\t\d]{2,30})\t(?=[^\t]+$)/.exec(line); return !m || (!line.includes(':') && strangers(m[1], NOBODY).length) ? line : nameWords(m[1]).some((w) => TITLE_LABEL.test(w) || !!(about(w) & (MATCH | DEMO))) ? line.slice(m[0].length) : ''; };
  /** Whether a line is a title of the same kind: "Winter Cup Third place" for "Winter Cup Final", "raz0r ace" for "kix ace". */
  const isVariant = (line: string): boolean => {
    if (inList.length || pairingsIn(line).some((p) => p.sign !== 'dash')) return false;
    const w = titleWords(valueOf(line)), same = w.filter((x) => itsWords.has(x)).length;
    return same > 0 && 2 * same >= w.length && w.some((x) => !its.has(x) && canBeName(x)) && [...titleOfPage].some((x) => !w.includes(x));
  };
  /** Whether two others played: "Kings vs Orbit", "Pro vs Public". But "our match vs Nexus" and "We won 16:12 against Nexus" are about this
   *  one, and beside a dash there have to be two names: "HLTV - Download" are none. */
  const isOtherPair = (p: Pairing, count: number): boolean => {
    if (isOurs(p, its)) return false;
    const [a, b] = p.sides.map(wordsIn), [s, t] = p.sides.map((v) => strangers(v, its).length > 0), [x, y] = [a, b].map((w) => w.some((v) => canBeName(v) && !its.has(v)) || (isName(w) && !ours.some((o) => o.some((u) => isTeamOf(w, u)))));
    if (p.sign === 'dash') return count < 9 && ((x && y && (s || t)) || (hasTeam(a) && y && (t || isName(b))) || (hasTeam(b) && x && (s || isName(a))));
    if (count > 11) return false;
    // (what stands right beside the sign is no name)
    const speaks = (w: string[]): boolean => { if (isNameless(w)) return false; const v = w.find((u) => u.length > 1 && /\p{L}/u.test(u)) ?? ''; return !tellsTeam(v) || SMALL.has(v) || NO_TEAM.test(v) || !!(about(v) & (MATCH | DEMO)); }, [c, d] = [speaks([...a].reverse()), speaks(b)];
    return s || t || !(p.sign === 'score' ? c || d : (c && hasTeam(b)) || (d && hasTeam(a)));
  };
  /** The numbers of matches in a line: "168" of "Pug 168" and of "#168", not the one of "Server #3" or "HLTV #1". */
  const numbersIn = (line: string): string[] => [...withoutFacts(line).matchAll(/(?:(\p{L}+)\s?)?(#\s?)?(?<![\d#])(\d{1,7})(?!\d)/gu)].filter((m) => (m[1] ? /^(?:pugs?|mix|match|matches|cw|war|spiel|mecz|partida|\u043c\u0430\u0442\u0447)$/iu.test(m[1]) : !!m[2])).map((m) => m[3]);
  const isOtherTitle = (raw: string, line: string): boolean => isTitleOfOthers(plain(raw)) || BESIDE.test(line) || OTHER_THINGS.test(line) || numbersIn(line).some((n) => !its.has(n));

  const known = new Map<string, Said>(), say = (raw: string): Said => {
    let it = known.get(raw);
    if (it) return it;
    // (so much text without a break is no title and no row)
    if (raw.length > MAX_ROW) return PROSE;
    const line = joinCells(tidy(raw)), count = Math.max(...line.split('\t').map((s) => nameWords(s).length)), all = pairingsIn(line), isPart = count < 12 && (isOtherPart(line) || isVariant(line)), others = all.filter((p) => isOtherPair(p, count));
    // ("Rapid - Nexus - kix" is this match, "Rapid - Nexus / Kings - Orbit" are two)
    const isIts = !isPart && names(line, all, its) && !others.some((p) => p.sign === 'vs' || !p.sides.some((s) => hasTeam(wordsIn(s))));
    // ("Opponent: Kings", and "vs Kings" on the page of a clan)
    const who = WHO.exec(line), opponent = who ? line.slice(who[0].length) : count < 6 ? (/^(?:vs?\.?|versus|gegen|kontra|contra|contre|proti|tegen|\u043f\u0440\u043e\u0442\u0438\u0432)\s+(?=\S)/iu.exec(line) ? line.replace(/^\S+\s+/, '') : '') : '', isOtherTeam = hasTeams && !!opponent && !all.length && isName(wordsIn(opponent)) && !hasTeam(wordsIn(opponent));
    // ("Result: lost" is no lost demo, and "Demo: -" is none)
    const isGone = (/^[^\t:]{2,30}[:\t]\s*[-\u2013\u2014?.x]+$/i.test(line) && !!(about(line) & (DEMO | LOADS))) || count < 9 && GONE.test(line) && (!!(about(line) & (DEMO | LOADS)) || /^(?!lost|gone|none|missing|n\/a|brak|kein)\S+$/i.test(line));
    // ("License: Freeware" and "Author | kix, raz0r" are facts of this match, and a sentence can have any word)
    const isFact = /^[^\t:]{2,30}:[\t ]*\S/.test(line) || (/^[^\t:]{2,30}\t/.test(line) && !strangers(line.split('\t')[0], NOBODY).length && /\p{L}/u.test(line.split('\t')[0])), strange = isFact || count > 6 || (count > 3 && /[.!?](?:\s|$)/.test(line)) ? 0 : strangers(line, its).length, w = wordsIn(line).filter((x) => !/^\d{1,2}$/.test(x)), kinds = about(withoutMaps(line));
    it = {
      its: isIts, other: isPart || isGone || isOtherTeam || (!isIts && (others.length > 0 || isOtherTitle(raw, line))), strange, isShort: !isFact && count < 5 && /\p{L}{3}/u.test(withoutFacts(line)) && !(kinds & (DEMO | GET | LOADS)) && (kinds & (MATCH | SHOWS)) !== (MATCH | SHOWS),
      team: isFact || !w.length ? '' : ours.flat().find((t) => isTeamOf(w, t) && w.length <= t.words.size)?.key ?? '',
      // ("Kings", "Kings 9" and "SK Gaming", but not "27.12.2026, kix")
      isName: !isFact && w.length > 0 && w.length < 4 && nameWords(line).length <= w.length + 1 && isName(w) && (strange > 0 || (w.length > 1 && w.some((x) => COMMON.has(x) && canBeName(x)))) && !w.every((x) => its.has(x)),
    };
    known.set(raw, it);
    return it;
  };

  const lineAt = (at: number): { from: number; to: number } => { const end = doc.text.indexOf('\n', at); return { from: doc.text.lastIndexOf('\n', at - 1) + 1, to: end < 0 ? doc.text.length : end }; };
  /** The lines above a place, the nearest first. */
  const over = new Map<number, Line[]>(), linesOver = (at: number): Line[] => {
    const to = lineAt(at).from;
    let out = over.get(to), from = Math.max(0, to - MAX_STORY);
    if (out) return out;
    out = [];
    for (const raw of doc.text.slice(from, to).split('\n')) { if (raw.trim()) out.push({ from, raw }); from += raw.length + 1; }
    out = joined(out).reverse();
    over.set(to, out);
    return out;
  };
  /** Its own line, without the words of other links in it and without the name of its file. */
  const ownLine = (o: Offer): string => {
    const { from, to } = lineAt(o.el.from), before = Math.max(from, o.el.from - MAX_ROW), after = Math.min(Math.max(to, o.el.to), o.el.to + MAX_ROW);
    // (its text and the title that shows below the mouse can both have the names)
    const text = plain(doc.text.slice(o.el.from, o.el.to)), isIn = !!text && o.says.startsWith(text);
    let s = `${doc.text.slice(before, o.el.from)} ${wordsIn(text).some(canBeName) ? '' : '| '}${isIn || !o.file ? text : ''} | ${isIn ? o.says.slice(text.length) : o.says} | ${doc.text.slice(o.el.to, after)}`;
    for (const x of [o.before, o.after]) if (x && x.el.from >= before && x.el.to <= after) s = s.replace(doc.text.slice(x.el.from, x.el.to), ' ');
    // ("Delete" beside the name of the file is another link)
    if (o.file) { const parts = s.split(o.file); s = parts.map((p, i) => (i < parts.length - 1 ? p.replace(/\S+\s*$/, ' ') : p)).join(' '); }
    return s;
  };
  /** That, and the line above or below it that has the other name: "Rapid vs", and below it "Kings". */
  const wholeLine = (o: Offer): string => {
    const own = ownLine(o), end = lineAt(o.el.to).to, below = doc.text.slice(end, end + 200).split('\n').find((s) => s.trim()) ?? '', up = linesOver(o.el.from), signs = up.findIndex((l) => !ALONE.test(l.raw.trim()));
    if (pairingsIn(tidy(own)).length) return own;
    if (ENDS_WITH_SIGN.test(own) || (BEGINS_WITH_SIGN.test(below) && wordsIn(own).some(canBeName))) return `${own.trim()} ${below.trim()}`;
    if (signs === 0 ? ENDS_WITH_SIGN.test(up[0].raw) : signs > 0 && signs < 4 && wordsIn(own).some(canBeName) && !pairingsIn(tidy(up[signs].raw)).length) return `${up.slice(0, signs + 1).reverse().map((l) => l.raw.trim()).join(' ')} ${own.trim()}`;
    return own;
  };
  const isHeading = ({ from, raw }: Line): boolean => upToHere(doc.headsAt, from + raw.length) > upToHere(doc.headsAt, from - 1);
  /** Where the list names no teams, one line can say who played: "Winter Cup Final", and below it "Rapid vs Nexus 16:12". '' for a line that
   *  is about another match or something else, and for a heading: that begins a part of its own. */
  const playersIn = (l: Line): string => {
    const line = joinCells(tidy(l.raw)), said = say(l.raw);
    if (hasTeams || isOtherPart(line) || isVariant(line) || GONE.test(line) || isOtherTitle(l.raw, line) || isHeading(l)) return '';
    const p = pairingsIn(line)[0];
    return p ? p.sides.map((s) => strangers(s, NOBODY).sort().join()).sort().join() : said.other ? '' : strangers(l.raw, NOBODY).sort().join();
  };
  /** The day of the match in a line, if it has one. (Not "Uploaded: 28.12.2026".) */
  const momentsOf = ({ from, raw }: Line): string[] => { const label = /^([^\t:\d]{2,30})(?::|\t)/.exec(tidy(raw))?.[1]; return label && !nameWords(label).some((w) => DAY_LABEL.test(w)) ? [] : hints.momentsIn(from, from + raw.length); };
  // ("27.12.2026, 16:12" can have a score behind the day)
  const isItsMoment = (m: string): boolean => m.startsWith(day) && (m.length < 11 || one.date.length < 11 || match.isNow([m]) || !match.isOtherTime(m.slice(11, 16)));
  /** Whether a text, or one of its cells, is another map: "de_train", "Map 2: Train". */
  const isOtherMap = (s: string): boolean => {
    const maps = mapsInText(s);
    if (!one.map || maps.length) return !!one.map && !maps.includes(one.map);
    return s.split(/[\t|]/).some((cell) => { const bare = nameWords(cell).filter((w) => !/^(?:maps?|mapa|karte|\d)$/.test(w)); return bare.length === 1 && BARE_MAPS.has(bare[0].replace(/\d+$/, '')) && !one.map.endsWith(`_${bare[0]}`); });
  };
  /** What a line says about when and where, and whether it is nothing but a score. (Many links have the same lines above them.) */
  interface Facts { maps: string[]; isOtherMap: boolean; moments: string[]; isOtherTime: boolean; hasScore: boolean; isOtherScore: boolean; isScore: boolean; isOtherTitle: boolean; said: Said }
  const facts = new Map<string, Facts>(), factsOf = (l: Line): Facts => {
    const id = `${l.from} ${l.raw.length}`;
    let it = facts.get(id);
    if (it) return it;
    const line = tidy(l.raw), maps = mapsInText(line), words = nameWords(line), hasScore = END_SCORE.test(line), said = say(l.raw);
    it = {
      said, maps, moments: day ? momentsOf(l) : [], hasScore, isOtherScore: hasScore && match.isOtherScore(line), isScore: hasScore && !words.some((w) => /\p{L}/u.test(w)), isOtherTime: one.date.length > 10 && match.isOtherTime(line), isOtherTitle: !said.its && isOtherTitle(l.raw, line),
      isOtherMap: isOtherMap(line),
    };
    facts.set(id, it);
    return it;
  };
  /** Where the line stands that names this match above a link, -1 when something else comes first (`isOther`: another match, `isElse`: one
   *  that no name in the link's file can outweigh). `twice`: the row of the link names the match as well. Then a line like "Top 5" or "Head
   *  to head" begins a list, and the row can be an earlier match of the same teams. */
  interface Over { above: number; theirs: string; isOther: boolean; isElse: boolean }
  const titleOver = (o: Offer, own: string, twice: boolean): Over => {
    const none: Over = { above: -1, theirs: '', isOther: false, isElse: false }, h = headingOver(doc, o.el.from), teams = new Set<string>();
    let theirs = '', hasMap = false, hasDay = false, found = -1, more = 0, hasNames = false, last: Said = PROSE, lastScore = false;
    // The nearest map, day, time and score are the ones of the match that a link belongs to: in its own row, else in the lines above it.
    let map = mapsInText(own).length > 0, moment = hints.momentsIn(lineAt(o.el.from).from, Math.max(lineAt(o.el.from).to, o.el.to)).length > 0, score = END_SCORE.test(own);
    for (const l of linesOver(o.el.from)) {
      const f = factsOf(l), { said, isScore } = f, { from, raw } = l;
      if (f.isOtherTitle || (!map && f.isOtherMap) || (!moment && (f.moments.length ? !f.moments.some(isItsMoment) : f.isOtherTime)) || (!score && f.isOtherScore)) return { ...none, isOther: true, isElse: true };
      map ||= f.maps.length > 0; moment ||= f.moments.length > 0; score ||= f.hasScore;
      // ("Kings" and "Orbit", or "Kings" and "16:9", one below the other)
      if (hasTeams && ((said.isName && (last.isName || lastScore)) || (last.isName && isScore))) return { ...none, isOther: true };
      last = said; lastScore = isScore;
      // ("Rapid" and "Kings" in two boxes)
      if (said.team) teams.add(said.team);
      hasNames ||= said.isName;
      if (said.its) return teams.size === 1 && hasNames ? { ...none, isOther: true } : { ...none, above: from, theirs };
      if (twice && said.isShort) return none;
      // (where the list has a single name, "Nexus", another one is another match)
      if (!hasTeams && itsNames.length === 1 && itsWords.size === 1 && said.isName && nameWords(raw).length < 3) return { ...none, isOther: true };
      // (a short line with two names, or with one beside a team of this match, is another match, whatever stands between them)
      if (said.other || said.strange > 1 || (said.strange > 0 && hasTeam(nameWords(raw))) || (isHeading(l) && pairingsIn(joinCells(tidy(raw))).some((p) => p.sides.every((s) => isName(wordsIn(s)))))) {
        const who = playersIn(l);
        if (!who || (theirs && theirs !== who)) return { ...none, isOther: true };
        theirs = who;
      }
      // (without names in the list its map and its day, one below the other. But the lines above them can say "Semifinal 1".)
      if (found >= 0 && ++more > 2) break;
      if (!hasName && one.map && day) { hasMap ||= raw.toLowerCase().includes(one.map); hasDay ||= hints.momentsIn(from, from + raw.length).some((m) => m.startsWith(day)); if (hasMap && hasDay && found < 0) found = from; }
      if (h && h.at >= from && h.at <= from + raw.length && !match.isAbout(h.text) && saysOf(h.text, one.name)) return none;
    }
    return found < 0 ? none : { ...none, above: found, theirs };
  };
  /** Whether the small box of a link names another match, above the link or below it, or has two names: a card with a box for each team. */
  const isCardOfOthers = (o: Offer, above: number, theirs: string, isBelowTitle: boolean): boolean => {
    let box = o.el, names = 0, alone = false;
    while (box.up && box.up.from > above && box.up.to - box.up.from <= MAX_CARD) box = box.up;
    const line = lineAt(o.el.from), teams = new Set<string>(), begin = Math.min(box.from, line.from);
    for (const [at, part] of [[box.from, doc.text.slice(box.from, Math.max(box.from, line.from))], [begin, ownLine(o)], [Math.min(box.to, line.to), doc.text.slice(Math.min(box.to, line.to), box.to)]] as const) for (const l of joined(part.split('\n').filter((s) => s.trim()).map((raw) => ({ from: at, raw })))) {
      if (say(l.raw).other) {
        const who = playersIn(l);
        if (!who || (theirs && theirs !== who)) return true;
        theirs = who;
        continue;
      }
      const cells = joinCells(tidy(l.raw)).split('\t');
      for (const cell of cells.length > 2 ? cells : [l.raw]) if (cell.trim()) { const said = say(cell); if (said.team) teams.add(said.team); if ((said.strange || said.isName) && ++names > 1) return true; alone ||= said.isName; }
    }
    // (one name can be the one of the opponent. But "Author" can stand above it.)
    return names > 0 && isBelowTitle && (teams.size === 1 || (hasTeams && alone && !teams.size && !/(?<!\p{L})(?:author|autor|auteur|by|von|przez|posted|uploaded|added|\u0430\u0432\u0442\u043e\u0440)(?!\p{L})/iu.test(doc.text.slice(box.from, box.to))));
  };
  const isFileOfOther = (o: Offer): boolean => strangers(o.file.replace(/[_-]+/g, ' '), its).some((w) => /^\p{L}{5,}$/u.test(w) && !match.teams.some((t) => isLike(w, t)));
  const hasItsTeams = (o: Offer): boolean => { const w = nameWords(withoutMaps(o.file)); return hasTeams && match.teams.length === 2 && match.teams.every((t) => w.includes(t)); };
  const hasItsMoment = (o: Offer): boolean => { const began = dateInName(o.file); return !!one.map && !!began && mapInName(o.file) === one.map && (match.isNow([began]) || (offers.every((x) => x.url === o.url) && began.slice(0, 10) === day)); };

  const inRows = new Set<string>(), passed = new Set<string>(), strong = new Set<string>(), sure = offers.filter((o) => { const is = isSure(o); if (is) passed.add(o.url); return is; });
  function isSure(o: Offer): boolean {
    // (the file has to be of that day, but a match can go on past midnight)
    const began = dateInName(o.file);
    if (hints.isOut(o) || isFileOfOther(o) || match.isLater(began) || (began && day && !began.startsWith(day) && !match.isNow([began]) && !match.isNight(began))) return false;
    const line = wholeLine(o), said = say(line), days = hints.momentsIn(lineAt(o.el.from).from, Math.max(lineAt(o.el.from).to, o.el.to)), { above, theirs, isOther, isElse } = titleOver(o, line, said.its && !days.length);
    if (said.other || match.isOtherScore(line) || (match.isOtherTime(line) && (!days.length || mapsInText(line).length > 0)) || match.otherMap(line) || (days.length && day && !days.some((d) => d.startsWith(day) && !match.isLater(d)))) return false;
    if (strangers(line, its).length || isOtherMap(tidy(line))) return false;
    // (whatever a forum has in its box: "Junior Member", "Thread Modes")
    if (hasItsTeams(o)) { if (isElse) return false; strong.add(o.url); return true; }
    if (!said.its && isCardOfOthers(o, above >= 0 ? above : o.el.from - MAX_ROW, theirs, above >= 0)) return false;
    // (the number of the match can be the one of another demo, and two matches of a league begin at the same time)
    if (!isOther && (hints.isItsNumber(o) || hasItsMoment(o))) { strong.add(o.url); return true; }
    // (a card of a list of matches, on the page about this one: it can be an earlier match of the same teams)
    if (titles.length && hints.isAmongMatches(o) && !hints.momentsIn(o.box.from, o.box.to).some((d) => day && d.startsWith(day))) return false;
    // (the first one below the title, or one that stands beside such a one: "HLTV", "POV". But not behind the file that has the names of the teams.)
    if (above >= 0) return !offers.some((x) => x.el.from > above && x.el.from < o.el.from && x.url !== o.url && (!passed.has(x.url) || strong.has(x.url)));
    // a row with the match, on the page about its cup or its day (on its own page such a row can be an earlier match of the same teams)
    if (!said.its || (titles.length && !days.length)) return false;
    inRows.add(o.url);
    return true;
  }
  return { sure: inRows.size > 1 ? sure.filter((o) => !inRows.has(o.url)) : sure, isOfOther: (o) => say(ownLine(o)).other };
}
