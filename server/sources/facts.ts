// What the name of a demo and the text around its link say about it: the map, the date and the size. A
// value that is not certain is left out: the list shows nothing rather than something wrong.

const PREFIX = '(?:de|cs|cs2|css|csgo|as|aim|awp|fy|ka|he|gg|dm|cg|hns|kz|bkz|bhop|surf|jail|jb|zm|ze|deathrun|35hp|1hp)';
/** The game's own way to name a recording: "HLTV-2612270232-de_dust2". */
const HLTV_NAME = /(?:^|[^\d])(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)-([a-z0-9][\w-]*)$/i;
/** Maps that everybody plays. They tell "cs_pug" from "cs_italy", and where a name ends. */
const KNOWN = ('as_oilrig as_tundra cs_747 35hp_2 cs_assault cs_backalley cs_estate cs_havana cs_italy cs_mansion cs_militia cs_office cs_siege de_airstrip de_aztec de_cache de_cbble de_chateau '
  + 'de_clan1_mill de_contra de_cpl_fire de_cpl_mill de_cpl_strike de_dust de_dust2 de_forge de_inferno de_lite de_mirage de_nuke de_overpass de_piranesi de_prodigy de_russka de_season '
  + 'de_storm de_survivor de_torn de_train de_tuscan de_vertigo fy_iceworld fy_pool_day fy_snow awp_india awp_lego_2 awp_map aim_headshot aim_map').split(' ').sort((a, b) => b.length - a.length);

/** The words that these maps are called by when nobody writes the "de_": "inferno", "dust". */
export const MAP_WORDS = KNOWN.map((m) => m.replace(/^[a-z0-9]+_/, '').replace(/[\d_]+/g, ' ')).join(' ');

/** "cs_pug", "cs_match_77": names of matches, not of maps. */
const NO_MAP = /^[a-z0-9]+_(?:pugs?|match(?:es)?|mix|cw|war|scrim|game|final|demos?|hltv|pov|server|clan|team|public|\d+)(?![a-z\d])/;

const startsWithMap = (s: string, map: string): boolean => s.startsWith(map) && !/^[a-z0-9]/.test(s.slice(map.length));

/** The map in a name that the game has made, '' for any other name. (Sites add a number, or who played.) */
export function mapInHltvName(file: string): string {
  const hltv = HLTV_NAME.exec(file);
  if (!hltv || !date(2000 + Number(hltv[1]), hltv[2], hltv[3])) return '';
  const map = hltv[6].toLowerCase();
  return KNOWN.includes(map) ? map : map.replace(/-.*vs.*$|[-_](?:\d{1,2}|(?:half|part|map)_?\d)$/, '');
}

/** The map in the name of a file. The words of a name are often joined by the same "_" as those of a map. */
export function mapInName(file: string): string {
  const name = file.toLowerCase(), hltv = mapInHltvName(name);
  if (hltv) return hltv;
  let best = '', mark = -1;
  for (const m of name.matchAll(new RegExp(`(?<![a-z0-9])${PREFIX}_[a-z0-9]`, 'g'))) {
    const rest = name.slice(m.index, m.index + 80), known = KNOWN.find((k) => startsWithMap(rest, k));
    if (!known && NO_MAP.test(rest)) continue;
    const mine = known ? 2 : rest.startsWith('de_') ? 1 : 0;
    if (mine <= mark) continue;
    mark = mine;
    const word = /^[a-z0-9]+_[a-z0-9]+/.exec(rest)![0];
    best = known ? (startsWithMap(rest, `${known}_2x2`) ? `${known}_2x2` : known)
      // "pug_de_dust2_team1": one word. "de_my_map-2026", "de_my_map_20261227": all up to there
      : name[m.index - 1] === '_' ? word : /^[a-z0-9_]*?[a-z0-9](?=_\d{4}|_vs_|[^a-z0-9_]|_?$)/.exec(rest)?.[0] ?? word;
  }
  return best;
}

/** "de_dust2-winter.zip" is a map to download, "cup-de_dust2.zip" is not. (Some sites put a number before the name of every file,
 *  and demos have their day there: "1293847_de_tuscan.zip", "20261227_de_nuke.zip".) */
export const beginsLikeMap = (file: string): boolean => new RegExp(`^(?:\\d{5,}[_-]+)?${PREFIX}_`, 'i').test(file) && !dateInName(file);

/** Whether a word is sure to be a map: "cs_match" only looks like one. */
export const isMap = (word: string): boolean => word.startsWith('de_') || KNOWN.includes(word);

/** The one map that is meant when several words look like one: "as_monaco vs ka_boom on de_nuke". '' when nobody can tell. */
export function oneMap(maps: string[]): string {
  const known = maps.length > 1 ? maps.filter((m) => KNOWN.includes(m)) : maps;
  return known.length === 1 ? known[0] : '';
}

const MAP_WORD = new RegExp(`(?<![a-z0-9_])${PREFIX}_[a-z0-9_]*[a-z0-9](?![a-z0-9_]|\\.[a-z0-9])`, 'gi');
/** The maps in a text, each once. (Not the ones in names of files: a "de_dust2.bsp" beside a demo says nothing about it.) */
export const mapsInText = (s: string): string[] => (s.includes('_') ? [...new Set([...s.toLowerCase().matchAll(MAP_WORD)].map((m) => m[0]))] : []);
export const withoutMaps = (s: string): string => (s.includes('_') ? s.replace(MAP_WORD, ' ') : s);

const two = (n: number): string => String(n).padStart(2, '0');
type Num = string | number | undefined;

/** "2026-12-27 02:32", "2026-12-27" without a time, '' when there is no such day. */
function date(y: Num, m: Num, d: Num, h?: Num, min?: Num, half?: string): string {
  const [year, month, day] = [Number(y), Number(m), Number(d)];
  if (!(year >= 1999 && year < 2100 && month >= 1 && month <= 12 && day >= 1 && day <= new Date(Date.UTC(year, month, 0)).getUTCDate())) return '';
  const said = `${year}-${two(month)}-${two(day)}`;
  if (h === undefined || min === undefined) return said;
  let hour = Number(h);
  if (half) hour = (hour % 12) + (/p/i.test(half) ? 12 : 0);
  return hour < 24 && Number(min) < 60 ? `${said} ${two(hour)}:${two(Number(min))}` : said;
}

/** When the recording began, as the name of the file says it. */
export function dateInName(name: string, dayFirst: () => boolean | null = () => null): string {
  const hltv = HLTV_NAME.exec(name);
  const said = hltv ? date(2000 + Number(hltv[1]), hltv[2], hltv[3], hltv[4], hltv[5]) : '';
  if (said) return said;
  // (not the "2026_02-17" of "26-12-2026_02-17", which is a day and a time)
  const m = /(?<!\d)(?<!\d[-_.][01]?\d[-_.])(20\d\d)[-_.]?([01]\d)[-_.]?([0-3]\d)(?:[-_. T]{0,3}([0-2]\d)[-_.:h]?([0-5]\d)(?:[-_.:m]?[0-5]\d)?)?(?!\d)/.exec(name);
  return (m && date(m[1], m[2], m[3], m[4], m[5])) || (datesInText(name.replace(/_/g, ' ').replace(/(\d{4}) (\d\d)[-.](\d\d)(?![\d-])/, '$1 $2:$3'), dayFirst)[0] ?? '');
}

/** The names of the months, without marks on the letters: English, German, French, Spanish, Portuguese, Italian, Dutch,
 *  Danish and Swedish, Polish, Czech, Romanian, Turkish, Hungarian, Finnish, Russian. */
const MONTHS = [
  'jan january januar janner janvier janv enero ene janeiro gennaio gen januari stycznia sty ledna led ianuarie ian ocak oca tammikuuta января янв',
  'feb february februar fevrier fevr fev febrero fevereiro febbraio februari lutego lut unora uno februarie subat sub februar helmikuuta февраля фев февр',
  'mar march marz maerz mrz mars marzo marco maart mrt marts marca brezna bre martie mart marcius maaliskuuta марта мар март',
  'apr april avril avr abril abr aprile kwietnia kwi dubna dub aprilie nisan nis aprilis huhtikuuta апреля апр',
  'may mai mayo maio maggio mag mei maj maja kvetna kve mayis majus toukokuuta мая май',
  'jun june juni juin junio junho giugno giu czerwca cze cervna cer iunie iun haziran haz junius kesakuuta июня июн',
  'jul july juli juillet juil julio julho luglio lug lipca lip cervence iulie iul temmuz tem julius heinakuuta июля июл',
  'aug august aout agosto ago augustus augusti sierpnia sie srpna srp agustos agu augusztus elokuuta августа авг',
  'sep sept september septembre septiembre setembro set settembre wrzesnia wrz zari zar septembrie eylul eyl szeptember syyskuuta сентября сен сент',
  'oct october oktober okt octobre octubre outubro out ottobre ott pazdziernika paz rijna rij octombrie ekim eki lokakuuta октября окт',
  'nov november novembre noviembre novembro novembre listopada lis listopadu noiembrie noi kasim kas marraskuuta ноября ноя нояб',
  'dec december dezember dez decembre diciembre dic dezembro dicembre grudnia gru prosince pro decembrie aralik ara joulukuuta декабря дек',
];
const MONTH_OF = new Map(MONTHS.flatMap((names, i) => names.normalize('NFD').replace(/\p{M}+/gu, '').split(' ').map((n): [string, number] => [n, i + 1])));
const MONTH = '(\\p{L}{3,14})';
/** 0 for a word that is no month: the Finnish "marras" is no March. */
const month = (s: string): number => MONTH_OF.get(s.normalize('NFD').replace(/\p{M}+/gu, '').toLowerCase().replace(/ı/g, 'i')) ?? 0;
/** Whether a word is one of them: "january", "grudnia". */
export const isMonth = (word: string): boolean => month(word) > 0;
const TIME = '(?:(?:,? | at |T)(\\d{1,2}):(\\d\\d)(?::\\d\\d)?(?: ?([ap])\\.?m\\b)?)?';
const YEAR_FIRST = new RegExp(`(?<!\\d)(\\d{4})[-/.](\\d{1,2})[-/.](\\d{1,2})(?!\\d)${TIME}`, 'gi');
// ("2026. december 27." in Hungary, "1er décembre 2026" in France, "27. 12. 2026" in the Czech Republic)
const YEAR_MONTH_DAY = new RegExp(`(?<!\\d)(\\d{4})(?:-|\\. )${MONTH}(?:-|\\.? )(\\d{1,2})(?!\\d)\\.?${TIME}`, 'giu');
const DAY_MONTH = new RegExp(`(?<!\\d)(\\d{1,2})(?:st|nd|rd|th|er|\\.)?(?:[- ]| de )${MONTH}\\.?,?(?:[- ]| de )(\\d{4})(?!\\d)${TIME}`, 'giu');
const MONTH_DAY = new RegExp(`(?<!\\p{L})${MONTH}\\.? (\\d{1,2})(?:st|nd|rd|th)?,? (\\d{4})(?!\\d)${TIME}`, 'giu');
const YEAR_LAST = new RegExp(`(?<![\\d.])(\\d{1,2})([./-]|\\. )(\\d{1,2})\\2(\\d{4})(?!\\d)${TIME}`, 'gi');

/** What stands before a day that is about something else: when a file was downloaded last, or since when its writer is a member. */
const ELSE = /(?:zuletzt|last (?:download(?:ed)?|post|reply|visit|seen|login)|ostatnie pobranie|dernier t[ée]l[ée]chargement|registered|joined|join date|registriert(?: seit)?|dabei seit|mitglied seit|member since|do[łl][ąa]czy[łl]|zarejestrowany|регистрация|зарегистрирован|inscrit(?: le)?|registrado(?: el)?|iscritto(?: il)?|kay[ıi]t tarihi|csatlakozott)\s*:?\s*$/iu;
/** The dates in one line of text, in their order. `dayFirst`: what 03/04/2026 means on this page, null when
 *  nobody can tell. */
export function datesInText(s: string, dayFirst: () => boolean | null): string[] {
  const found: { at: number; said: string }[] = [];
  const all = (re: RegExp, read: (m: RegExpMatchArray) => string) => { for (const m of s.matchAll(re)) { const said = read(m); if (said && !ELSE.test(s.slice(Math.max(0, m.index - 30), m.index))) found.push({ at: m.index, said }); } };
  all(YEAR_FIRST, (m) => date(m[1], m[2], m[3], m[4], m[5], m[6]));
  all(YEAR_MONTH_DAY, (m) => date(m[1], month(m[2]), m[3], m[4], m[5], m[6]));
  all(DAY_MONTH, (m) => date(m[3], month(m[2]), m[1], m[4], m[5], m[6]));
  all(MONTH_DAY, (m) => date(m[3], month(m[1]), m[2], m[4], m[5], m[6]));
  all(YEAR_LAST, (m) => {
    const first = m[2].startsWith('.') || Number(m[1]) > 12 ? true : Number(m[3]) > 12 || m[7] ? false : dayFirst();
    return first === null ? '' : first ? date(m[4], m[3], m[1], m[5], m[6], m[7]) : date(m[4], m[1], m[3], m[5], m[6], m[7]);
  });
  return [...new Set(found.sort((a, b) => a.at - b.at).map((f) => f.said))];
}

/** A page that has 27/12/2026 somewhere puts the day first. */
export function dayIsFirst(text: string): boolean | null {
  for (const m of text.matchAll(/(?<![\d/-])(\d{1,2})([/-])(\d{1,2})\2\d{4}(?!\d)/g)) {
    const [a, b] = [Number(m[1]), Number(m[3])];
    if (a > 12 && a <= 31 && b <= 12) return true;
    if (b > 12 && b <= 31 && a <= 12) return false;
  }
  return null;
}

/** The moment in <time datetime="...">. With a time zone it is told in the one of this PC. */
export function dateOfTime(value: string): string {
  const m = /^(\d{4})-(\d\d)-(\d\d)(?:[T ](\d\d):(\d\d)(?::\d\d(?:\.\d+)?)?)?(Z|[+-]\d\d:?\d\d)?$/i.exec(value.trim());
  if (!m) return '';
  const t = m[4] && m[6] ? new Date(value.trim().replace(' ', 'T')) : null;
  return t && !Number.isNaN(t.getTime()) ? date(t.getFullYear(), t.getMonth() + 1, t.getDate(), t.getHours(), t.getMinutes()) : date(m[1], m[2], m[3], m[4], m[5]);
}

const UNIT: Record<string, number> = { b: 1, k: 1024, m: 1024 ** 2, g: 1024 ** 3 };
/** Tells "7,626 KB" (seven thousand) from "7,626 MB" (seven and a half). */
function bytes(number: string, unit: string): number {
  const u = unit[0].toLowerCase(), groups = /^\d{1,3}(?:[ .,]\d{3})+$/.test(number) && (u === 'b' || u === 'k' || /[ .,].*[ .,]/.test(number));
  return Math.round(Number(groups ? number.replace(/[ .,]/g, '') : number.replace(/ /g, '').replace(',', '.')) * UNIT[u]) || 0;
}

/** The size in the text around a link, 0 when there is none. `listing`: it is a line of a folder listing. */
export function sizeInText(s: string, listing: boolean): number {
  const line = s.replace(/\s+/g, ' '), m = /(?<![\w.,])(\d{1,3}(?:[ .,]\d{3})+|\d{1,7}(?:[.,]\d{1,3})?) ?(bytes?|[kmg]i?b)(?![a-z])/i.exec(line);
  if (m) return bytes(m[1], m[2]);
  // the "7.3M" of a listing stands alone in its cell or at the end of its line
  const short = (listing ? / (\d{1,4}(?:\.\d{1,2})?)([KMG]) ?$/ : /(?:^|[\t\n]) *(\d{1,4}(?:\.\d{1,2})?) ?([KMG]) *(?=[\t\n]|$)/).exec(listing ? line : s);
  if (short) return bytes(short[1], short[2]);
  const alone = listing ? /(?<![\w.,:/-])(\d{5,11})(?![\w.,:/-])/.exec(line) : null;
  return alone ? Number(alone[1]) : 0;
}
