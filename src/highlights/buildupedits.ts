// The buildup of a clip as ordinary edits: laid on the clip, and its parts taken off and put on one by one. Nothing in the saved edits
// says that a clip has one. Which parts it has is read from its pieces.
//
// A clip that nobody has done anything in is laid out anew each time. In any other one the pieces are fitted to what the buildup shows,
// and only what is different is put in or taken out. So it gets the same buildup as a clip that nobody has touched, and what somebody has
// done in it stays: an edge that was moved, a camera, a speed, a pause that was made longer.
// Pure functions (no DOM), so the tests run them in Node.
import type { DemoTimeline } from '../contract/types.ts';
import { holdsIn, speedAt } from '../clips/speed.ts';
import { ALL_PARTS, BUILDUP, BUILDUP_PARTS, buildupOf, speedOf, type Buildup, type BuildupPart, type FromAbove, type PartSet, type Tellable } from './buildup.ts';
import { coverMore, MIN_PIECE, newId, partsOf, round3, sameTime } from './edit.ts';
import { addHold, closingHold, keepClosing } from './holds.ts';
import { cutOut, joined } from './pieces.ts';
import { cloneSpeedLine, emptyLine, hasMore, hasSpeed } from './speedline.ts';
import type { DraftItem, Highlight, HighlightEffect, Hold, HoldCard, SpeedLine, SpeedPoint, Stretch } from './types.ts';

const TINY = 0.001;
const shared = (a: Stretch, b: Stretch): number => Math.min(a.end, b.end) - Math.max(a.start, b.start);
const same = (a: Stretch, b: Stretch): boolean => sameTime(a.start, b.start) && sameTime(a.end, b.end);
const isIn = (times: readonly number[], t: number): boolean => times.some((x) => sameTime(x, t));
const byTime = (pieces: readonly DraftItem[]): DraftItem[] => [...pieces].sort((a, b) => a.start - b.start);
const isCut = (p: DraftItem): boolean => (p.transitionIn ?? 'cut') === 'cut';

// ---------------------------------------------------------------- the parts that a clip has, and can have

const fromAbove = (e: HighlightEffect): boolean => e.type === 'camera' && e.mode === 'above';

/** A camera from above is one of the long waits where the demo goes faster than it ever does for the map. */
const partOf = (e: Stretch, line: SpeedLine | undefined): BuildupPart => (speedAt(line, (e.start + e.end) / 2) > BUILDUP.mapSpeed + 0.01 ? 'waits' : 'map');
const partOfCard = (card: HoldCard): BuildupPart => (card.kind === 'situation' ? 'asked' : 'ended');

/** The parts of a buildup that these pieces have, also those that somebody has put there by hand. */
export function partsIn(pieces: readonly Pick<DraftItem, 'start' | 'end' | 'effects' | 'speed'>[]): Set<BuildupPart> {
  const on = new Set<BuildupPart>();
  for (const p of pieces) {
    for (const x of holdsIn(p.speed?.holds, p.start, p.end)) if (x.card) on.add(partOfCard(x.card));
    for (const e of p.effects) if (e.end > p.start && e.start < p.end) { if (e.type === 'alive') on.add('faces'); else if (fromAbove(e)) on.add(partOf(e, p.speed)); }
  }
  return on;
}

/** The parts that there can be beside these ones: not every clip has a long wait, or the time for the map. */
export function partsFor(tl: DemoTimeline, h: Tellable, beside: PartSet = ALL_PARTS): Set<BuildupPart> {
  const can = (part: BuildupPart): boolean => !!made(tl, h, new Set([...beside, part]))?.above.some((x) => (x.kind === 'wait') === (part === 'waits'));
  return buildupOf(tl, h) ? new Set(BUILDUP_PARTS.filter((x) => (x !== 'map' && x !== 'waits') || can(x))) : new Set();
}

/** The buildup with these parts. Where no wait is long enough to go by fast, the ones that the clip leaves out play as they are once it
 *  has the pause or the map: what led to the kills is told without a gap. */
function made(tl: DemoTimeline, h: Tellable, of: PartSet): Buildup | null {
  const b = buildupOf(tl, h, of);
  if (!b || of.has('waits') || (!of.has('asked') && !of.has('map'))) return b;
  const more = buildupOf(tl, h, new Set([...of, 'waits' as const]));
  return more && !more.above.some((x) => x.kind === 'wait') ? { ...more, of } : b;
}

/** The moment that the line of faces tells of: the one of the pause, or where the clip goes on after it. */
const sinceOf = (b: Buildup): number => (b.parts.some((p) => b.pause.time >= p.start && b.pause.time < p.end) ? b.pause.time : b.parts.find((p) => p.start > b.pause.time)?.start ?? b.pause.time);

/** The map after the pause ends here, and the piece that it is in goes on for a moment. */
const untilOf = (b: Buildup): number => round3((b.above.find((x) => x.kind !== 'wait')?.end ?? b.pause.time) + 0.5);

/** The edges that a clip has as it was found, and those that a buildup can have given it, with all stretches that it shows from above. Any
 *  other edge is one that somebody has moved. */
interface Known { starts: number[]; ends: number[]; above: FromAbove[] }

function knownOf(h: Highlight, all: readonly Buildup[]): Known {
  const parts = [...partsOf(h), ...all.flatMap((b) => b.parts)];
  return { starts: parts.map((p) => p.start), ends: [...parts.map((p) => p.end), ...all.map(untilOf)], above: all.flatMap((b) => b.above) };
}

// ---------------------------------------------------------------- the pieces

/** These pieces are a clip as it was found, or as it was trimmed on the Clips screen: nobody has done anything in them, nor
 *  between them. */
export function isPlain(pieces: readonly DraftItem[], h: Highlight): boolean {
  const parts = partsOf(h);
  return !pieces.length || (pieces.length === parts.length && pieces.every((p, i) => !p.effects.length && !p.speed && (!i || isCut(p)) && same(p, parts[i])));
}

/** The same work in two lists of pieces, whatever the ids in them are. */
function sameWork(a: readonly DraftItem[], b: readonly DraftItem[]): boolean {
  const plain = (key: string, v: unknown): unknown => (key === 'id' ? undefined : v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([x], [y]) => (x < y ? -1 : 1))) : v);
  const text = (list: readonly DraftItem[]): string => JSON.stringify(list.map((p, i) => [p.start, p.end, p.effects, p.speed?.points ?? [], !!p.speed?.keepLength, p.speed?.holds ?? [], i ? p.transitionIn ?? 'cut' : '']), plain);
  return text(a) === text(b);
}

/** The pieces that tell the clip once: of pieces that show the same moments the ones that show most of it together, the first ones when
 *  that is the same. A kill that is shown once more, before the clip, after it or in the middle, is no part of its story. */
function toldOnce(pieces: readonly DraftItem[]): DraftItem[] {
  const list = [...pieces].sort((a, b) => a.end - b.end), best: { long: number; of: DraftItem[] }[] = [{ long: 0, of: [] }];
  list.forEach((p, i) => {
    let k = i;
    while (k > 0 && list[k - 1].end - p.start > 0.3) k--;
    const long = best[k].long + p.end - p.start - pieces.indexOf(p) * 1e-6;
    best.push(long > best[i].long ? { long, of: [...best[k].of, p] } : best[i]);
  });
  const told = new Set(best[list.length].of);
  return pieces.filter((p) => told.has(p));
}

/** The line plays this stretch at normal speed, also where it begins and ends. */
const normalIn = (line: SpeedLine | undefined, x: Stretch): boolean => [x.start - TINY, x.end + TINY].every((t) => Math.abs(speedAt(line, t) - 1) < 1e-6) && (line?.points ?? []).every((q) => q.time < x.start || q.time > x.end || q.speed === 1);

const cameraIn = (p: DraftItem, x: Stretch): boolean => p.effects.some((e) => e.type === 'camera' && e.start < x.end && e.end > x.start);

/** A long wait can go by fast from above in this piece. */
const freeFor = (p: DraftItem, x: Stretch): boolean => x.start >= p.start && x.end <= p.end && !p.speed?.keepLength && normalIn(p.speed, x) && !cameraIn(p, x);

/** A piece gets longer: what is on all of it is on the new part as well, and a pause that closes it goes along. (The line of faces begins where
 *  it did: that is the moment that it tells of.) */
function longer(p: DraftItem, to: Partial<Stretch>): DraftItem {
  const was = { start: p.start, end: p.end }, closing = closingHold(p), faces = p.effects.filter((e) => e.type === 'alive').map((e) => ({ e, start: e.start }));
  Object.assign(p, to);
  coverMore(p, was);
  for (const x of faces) x.e.start = x.start;
  if (p.end !== was.end) keepClosing(p, closing);
  return p;
}

/** Somebody has something in this stretch of a piece: a marker, a pause, another speed, or an effect that is on nowhere else. (One that is on
 *  all of it came with the rest of the clip, and the line of faces is no work at a place.) */
function hasOwn(p: DraftItem, x: Stretch): boolean {
  const s = { start: Math.max(p.start, x.start), end: Math.min(p.end, x.end) }, inside = (t: number): boolean => t >= s.start && t < s.end;
  if (p.markers?.some((m) => inside(m.time)) || p.speed?.holds?.some((y) => inside(y.time))) return true;
  if ([s.start + TINY, s.end - TINY].some((t) => Math.abs(speedAt(p.speed, t) - 1) > 1e-6) || p.speed?.points.some((q) => inside(q.time) && q.speed !== 1)) return true;
  return p.effects.some((e) => {
    const from = Math.max(e.start, p.start), to = Math.min(e.end, p.end);
    return e.type !== 'alive' && shared(e, s) > TINY && from >= s.start - 0.05 && to <= s.end + 0.05 && (from > s.start + 0.05 || to < s.end - 0.05);
  });
}

// ---------------------------------------------------------------- fitted to what the buildup shows

/** What has come into the pieces: the stretches that they did not show before, and the pieces that are new. */
interface Fresh { shown: Stretch[]; pieces: Set<DraftItem> }

/** What the buildup does not show any more is left out: a piece begins later or ends earlier, becomes two, or goes. `shows`: what it shows
 *  with the parts that the clip had. (Taken off as a whole, everything that the clip itself does not show goes.) */
function leaveOut(frame: readonly Stretch[], known: Known, pieces: DraftItem[], shows: readonly Stretch[] | null): DraftItem[] {
  const gaps = [{ start: -Infinity, end: frame[0].start }, ...frame.slice(1).map((p, i) => ({ start: frame[i].end, end: p.start })), { start: frame[frame.length - 1].end, end: Infinity }];
  let out = pieces;
  for (const gap of gaps) {
    const told = toldOnce(out).filter((p) => shared(p, gap) > TINY);
    if (!told.length || (shows && !shows.some((x) => shared(x, gap) > TINY)) || told.some((p) => hasOwn(p, gap))) continue;
    // (a piece that was split in there goes on where the other one ends)
    const starts = [...known.starts, ...told.map((p) => p.end)], ends = [...known.ends, ...told.map((p) => p.start)];
    const next: DraftItem[] = [];
    let into: DraftItem['transitionIn'];
    for (const p of out) {
      const before = gap.start - p.start >= MIN_PIECE, after = p.end - gap.end >= MIN_PIECE;
      // (the transition into a piece that goes is the one into what comes after it)
      const keep = (...x: DraftItem[]): void => { if (into && isCut(x[0])) x[0] = { ...x[0], transitionIn: into }; into = undefined; next.push(...x); };
      if (!told.includes(p)) keep(p);
      else if (before && after) keep(...cutOut(p, gap));
      else if (after) keep(isIn(starts, p.start) ? { ...p, start: gap.end } : p);
      else if (before) keep(isIn(ends, p.end) ? { ...p, end: gap.start } : p);
      else if (isIn(starts, p.start) && isIn(ends, p.end)) into ??= isCut(p) ? undefined : p.transitionIn;
      else keep(p);
    }
    if (next.length) out = next;
  }
  return out;
}

/** What the buildup shows more than the pieces do comes in: they begin earlier or end later, two become one, or there is a new one.
 *  `now`: the parts that the clip has, `shows`: what it shows with them. */
function bringIn(b: Buildup, known: Known, pieces: DraftItem[], now: PartSet, shows: readonly Stretch[], together: boolean): { out: DraftItem[]; fresh: Fresh } {
  const frame = b.parts, out = pieces, fresh: Fresh = { shown: [], pieces: new Set() };
  const isNew = (parts: readonly Stretch[]): DraftItem[] => (!together ? [] : parts.map((x) => { const p: DraftItem = { start: x.start, end: x.end, effects: [] }; fresh.pieces.add(p); fresh.shown.push(x); return p; }));
  // the beginning, when the pause or the map comes in: they need more time, or their moment was cut off. And when all of it goes, where
  // somebody had let the clip begin earlier
  const [first] = byTime(toldOnce(out)), k = frame.findIndex((x) => x.end > first.start + TINY), led = now.has('asked') || now.has('map');
  const needs = [...(b.of.has('asked') && !now.has('asked') ? [b.pause.time] : []), ...(b.of.has('map') && !now.has('map') ? b.above.filter((x) => x.kind !== 'wait').map((x) => x.start) : [])];
  const more = frame[0].start < shows[0].start - TINY, back = !b.of.size && more && isIn(known.starts, first.start);
  if (k >= 0 && frame[0].start < first.start - TINY && (back || (needs.length && (!led || more || needs.some((t) => t < first.start))))) {
    if (frame[k].start < first.start - TINY) { fresh.shown.push({ start: frame[k].start, end: first.start }); longer(first, { start: frame[k].start }); }
    const early = isNew(frame.slice(0, k));
    if (early.length && !isCut(first)) { early[0].transitionIn = first.transitionIn; delete first.transitionIn; }
    out.splice(out.indexOf(first), 0, ...early);
  }
  // the end: of the round, or of the clip again when that goes on after it (an end that somebody has moved stays where it is)
  const last = byTime(toldOnce(out)).reduce((a, p) => (p.end > a.end ? p : a));
  if (frame[frame.length - 1].end > last.end + TINY && sameTime(last.end, shows[shows.length - 1].end)) {
    const on = frame.find((x) => x.start < last.end && x.end > last.end + TINY), later = frame.filter((x) => x.start >= last.end - TINY);
    if (on) { fresh.shown.push({ start: last.end, end: on.end }); longer(last, { end: on.end }); }
    // (the line of faces tells of this round alone)
    for (const e of last.effects) if (e.type === 'alive' && e.start < b.border) e.end = Math.min(e.end, b.border);
    out.splice(out.indexOf(last) + 1, 0, ...isNew(later));
  }
  // between two pieces, where the clip left a wait out with the parts that it had
  const told = byTime(toldOnce(out));
  for (const gap of told.slice(1).map((q, i) => ({ start: told[i].end, end: q.start }))) {
    if (gap.end - gap.start < 2 * TINY || !isIn(known.ends, gap.start) || !isIn(known.starts, gap.end) || shows.some((x) => x.start <= gap.start + TINY && x.end >= gap.end - TINY)) continue;
    const at = out.findIndex((p, i) => sameTime(p.end, gap.start) && !!out[i + 1] && sameTime(out[i + 1].start, gap.end) && isCut(out[i + 1]));
    if (at < 0) continue;
    const p = out[at], q = out[at + 1], on = frame.find((x) => x.start < gap.start + TINY && x.end > gap.start + TINY), up = frame.find((x) => x.start < gap.end - TINY && x.end > gap.end - TINY);
    const inner = frame.filter((x) => x !== on && x !== up && x.start >= gap.start - TINY && x.end <= gap.end + TINY), one = on && on === up ? joined(p, q) : null;
    if ((!on && !up && !inner.length) || (on && on === up && !one)) continue;
    const list = one ? [one] : [on ? longer(structuredClone(p), { end: on.end }) : p, ...(together ? inner : []).map((x): DraftItem => ({ start: x.start, end: x.end, effects: [] })), up ? longer(structuredClone(q), { start: up.start }) : q];
    // (a wait that cannot go by fast stays out)
    if (b.above.some((x) => x.kind === 'wait' && shared(x, gap) > TINY && !list.some((y) => freeFor(y, x)))) continue;
    for (const y of list.slice(1, -1)) fresh.pieces.add(y);
    fresh.shown.push(...(one ? [gap] : [...(on ? [{ start: gap.start, end: on.end }] : []), ...inner, ...(up ? [{ start: up.start, end: gap.end }] : [])]));
    out.splice(at, 2, ...list);
  }
  return { out, fresh };
}

// ---------------------------------------------------------------- put in, taken out

/** Normal speed again where a part of the buildup had another one. What somebody has beside it stays as it is: when it has the same speed on
 *  both sides, that is the speed in between as well. */
function normalAgain(line: SpeedLine, e: Stretch, above: readonly FromAbove[]): void {
  if (line.keepLength) return;
  const x = above.find((y) => shared(y, e) > 0) ?? e, a = Math.min(x.start, e.start), b = Math.max(x.end, e.end), rest = line.points.filter((q) => q.time < a - TINY || q.time > b + TINY);
  const beside = (t: number): number => { const v = speedAt(line, t); return Math.abs(v - 1) < 0.02 ? 1 : v; }, before = beside(a - 2 * TINY), after = beside(b + 2 * TINY);
  // (between two points the line goes straight from one to the other: beside other speeds the stretch needs its own)
  const own = Math.abs(before - after) < 0.02 ? [[a, before], [b, after]] : [[a, before], [a, 1], [b, 1], [b, after]];
  if (rest.some((q) => q.speed !== 1)) rest.push(...own.map(([time, speed]): SpeedPoint => ({ id: newId('sp-'), time: round3(time), speed, easeIn: 0, easeOut: 0 })));
  line.points = rest.sort((p, q) => p.time - q.time);
}

/** The points of this stretch are in the line, as the buildup has laid them. */
const hasIts = (line: SpeedLine, x: FromAbove): boolean => x.speed !== 1 && speedOf([x]).every((y) => line.points.some((q) => sameTime(q.time, y.time) && q.speed === y.speed));

/** The parts that the clip is to have no more go out of its pieces, and what stays but is somewhere else now. Tells which pause is to be put in
 *  again at its new moment. */
function takeOut(was: Buildup | null, b: Buildup | null, known: Known, pieces: readonly DraftItem[], to: PartSet): { out: DraftItem[]; pause: Hold | null } {
  const out = structuredClone([...pieces]), moves = !!was && !!b && to.has('asked') && !sameTime(was.pause.time, b.pause.time);
  let pause: Hold | null = null;
  for (const p of out) {
    const line = p.speed, other = (e: Stretch): boolean => !!was?.above.some((x) => same(x, e)) && !b?.above.some((x) => same(x, e));
    const gone = p.effects.filter((e) => (e.type === 'alive' ? !to.has('faces') : fromAbove(e) && (!to.has(partOf(e, line)) || other(e))));
    p.effects = p.effects.filter((e) => !gone.includes(e));
    if (was && b) for (const e of p.effects) if (e.type === 'alive' && isIn([was.pause.time, sinceOf(was)], e.start)) e.start = b.pause.time;
    if (!line) continue;
    for (const e of gone) if (e.type === 'camera') normalAgain(line, e, was?.above ?? []);
    // (the speed of a map or a wait whose camera somebody has taken off goes with the whole buildup)
    const bare = to.size ? [] : known.above.filter((x) => !cameraIn(p, x) && hasIts(line, x));
    for (const x of bare) normalAgain(line, x, []);
    if (gone.length + bare.length && !hasSpeed(line)) line.points = [];
    line.holds = line.holds?.filter((x) => {
      if (!x.card) return true;
      const key = x.card.kind === 'situation' ? 'pause' : 'result';
      // (as long as it takes to read it, unless somebody has made it longer or shorter)
      if (was && b && x.seconds === was[key].seconds) x.seconds = b[key].seconds;
      if (moves && key === 'pause' && sameTime(x.time, was!.pause.time)) { pause ??= x; return false; }
      return to.has(partOfCard(x.card));
    });
    if (!line.holds?.length) delete line.holds;
    if (!hasMore(line)) delete p.speed;
  }
  return { out, pause };
}

/** What is new in the buildup is put into the pieces: the cameras and their speeds, the line of faces and the pauses. What somebody has there
 *  already stays as it is. */
function putIn(was: Buildup | null, b: Buildup, h: Highlight, pieces: DraftItem[], now: PartSet, fresh: Fresh, moved: Hold | null = null): DraftItem[] {
  const told = toldOnce(pieces), story = b.parts[b.parts.length - 1].end, first = byTime(told)[0], last = told.reduce((a, p) => (p.end > a.end ? p : a));
  const there = told.flatMap((p) => holdsIn(p.speed?.holds, p.start, p.end)), asked = there.find((x) => x.card?.kind === 'situation'), ended = there.some((x) => x.card?.kind === 'result');
  // The moment at which the picture stops can lie between two pieces. Soon after one that ends where the clip was found to leave a wait out
  // that one goes on until then, and for the map. Else it stops at the beginning of the next piece.
  const { time } = b.pause, until = untilOf(b), lead = b.of.has('asked') || b.of.has('map');
  let stop = asked?.time ?? time;
  if (!asked && !told.some((p) => time >= p.start && time < p.end)) {
    const ahead = told.filter((p) => p.end <= time).sort((x, y) => y.end - x.end)[0], after = told.filter((p) => p.start > time).sort((x, y) => x.start - y.start)[0];
    if (lead && ahead && after && time - ahead.end <= 5 && until <= after.start && partsOf(h).some((x) => sameTime(x.end, ahead.end))) longer(ahead, { end: until });
    else stop = after?.start ?? round3(first.start + Math.min(BUILDUP.opening, (first.end - first.start) / 2));
  }
  for (const p of told) for (const e of p.effects) if (e.type === 'alive' && sameTime(e.start, time)) e.start = stop;
  /** A pause with a card. One that somebody has put there already gets it. (There is none of this kind in the clip: one that lies cut off goes.) */
  const pause = (line: SpeedLine, t: number, p: DraftItem, kind: HoldCard['kind'], seconds: number): Hold => {
    line.holds = line.holds?.filter((x) => x.card?.kind !== kind);
    const x = addHold(line, t, p, { kind }, seconds);
    x.card ??= { kind };
    x.hideHud = true;
    return x;
  };
  /** The piece that has the end of the story: the last one that begins before the next round. */
  const closes = told.filter((p) => p.start < b.border - MIN_PIECE).reduce<DraftItem | null>((a, p) => (!a || p.end > a.end ? p : a), null) ?? last;
  for (const p of told) {
    const line = p.speed ? cloneSpeedLine(p.speed) : emptyLine();
    for (const x of b.above) {
      const part = x.kind === 'wait' ? 'waits' : 'map';
      // (one that the clip has had already, and that somebody has changed or taken off, does not come back)
      if (now.has(part) && was?.above.some((y) => same(x, y)) && !fresh.shown.some((y) => shared(x, y) > TINY)) continue;
      if (x.start < p.start || x.end > p.end || cameraIn(p, x)) continue;
      // (speeds of its own stay as they are: a wait is from above only where it can go by fast, the map comes at the speed that is there)
      const free = !line.keepLength && normalIn(line, x);
      if (!free && x.kind !== 'map') continue;
      p.effects.push({ id: newId('fx-'), type: 'camera', mode: 'above', slot: h.slot, start: x.start, end: x.end, move: { flyIn: x.flyIn } });
      if (free && x.speed !== 1) line.points = [...line.points.filter((q) => q.time < x.start), ...speedOf([x]), ...line.points.filter((q) => q.time > x.end)];
    }
    const faces = p.effects.find((e) => e.type === 'alive');
    if (b.of.has('faces') && !faces && (!now.has('faces') || fresh.pieces.has(p))) p.effects.push({ id: newId('fx-'), type: 'alive', start: stop, end: Math.min(Math.max(story, closes.end), b.border) });
    if (b.of.has('asked') && !asked && stop >= p.start && stop < p.end) { const x = pause(line, stop, p, 'situation', moved?.seconds ?? b.pause.seconds); if (moved && !moved.hideHud) delete x.hideHud; }
    if (b.of.has('ended') && p === closes && !ended) pause(line, Math.min(p.end, b.border) - TINY, p, 'result', b.result.seconds);
    if (hasMore(line)) p.speed = line; else delete p.speed;
  }
  return pieces;
}

// ---------------------------------------------------------------- the whole of it

const NONE: PartSet = new Set();

/** The pieces of a clip that nobody has done anything in, as the buildup wants them. */
function laidOut(b: Buildup, h: Highlight, pieces: readonly DraftItem[]): DraftItem[] {
  const marks = pieces.flatMap((p) => p.markers ?? []);
  return putIn(null, b, h, b.parts.map((p, i) => {
    const first = i ? undefined : pieces[0], markers = marks.filter((m) => m.time >= p.start && m.time <= p.end);
    return { ...(first?.id ? { id: first.id } : {}), ...(first?.transitionIn ? { transitionIn: first.transitionIn } : {}), ...p, effects: [], ...(markers.length ? { markers } : {}) };
  }), NONE, { shown: [], pieces: new Set() });
}

/** The pieces of a clip that somebody has worked on, from the buildup that it `was` in to the one that it is to have. */
function changed(was: Buildup | null, b: Buildup, h: Highlight, known: Known, pieces: readonly DraftItem[], now: PartSet, together: boolean): DraftItem[] {
  const { out, pause } = takeOut(was, b, known, pieces, b.of), shows = was?.parts ?? partsOf(h);
  const more = bringIn(b, known, leaveOut(b.parts, known, out, b.of.size ? shows : null), now, shows, together);
  return putIn(was, b, h, more.out, now, more.fresh, pause);
}

/** The pieces of a clip with its buildup. */
export function withBuildup(b: Buildup, h: Highlight, pieces: readonly DraftItem[], plain = isPlain(pieces, h)): DraftItem[] {
  return plain ? laidOut(b, h, pieces) : changed(null, b, h, knownOf(h, [b]), pieces, NONE, true);
}

/**
 * The pieces of a clip with these parts of its buildup and no others. `together`: they follow each other in the movie. `before`: the
 * pieces that the clip had before its buildup, when that is known. Taken off it shows what they did, also when somebody had trimmed them.
 */
export function changeBuildup(tl: DemoTimeline, h: Highlight, pieces: readonly DraftItem[], want: PartSet, together = true, before: readonly DraftItem[] = []): DraftItem[] {
  const now = partsIn(pieces), can = partsFor(tl, h, want), to = new Set([...want].filter((x) => can.has(x) || now.has(x)));
  const was = now.size ? made(tl, h, now) : null, had = isPlain(before, h) || to.size ? [] : byTime(toldOnce(before)).map(({ start, end }) => ({ start, end })), whole = made(tl, h, to), b = whole && had.length ? { ...whole, parts: had } : whole;
  // (a marker keeps the part that it is in)
  const marked = pieces.every((p) => p.markers?.every((m) => b?.parts.some((x) => m.time >= x.start && m.time <= x.end)) ?? true);
  if (together && b && marked && (isPlain(pieces, h) || (was && sameWork(pieces, laidOut(was, h, []))))) return laidOut(b, h, pieces);
  // (every buildup that the clip can have had: what somebody has taken out of it by hand has changed none of its edges)
  const sets = [[], ['asked'], ['asked', 'map']].flatMap((x) => [[], ['waits']].flatMap((y) => [[], ['ended']].map((z) => new Set([...x, ...y, ...z] as BuildupPart[]))));
  const known = knownOf(h, [...sets.flatMap((x) => made(tl, h, x) ?? []), ...(b ? [b] : [])]);
  if (!b) return takeOut(was, null, known, pieces, to).out;
  const out = changed(was, b, h, known, pieces, now, together);
  // there was no room for one of them: then the clip is as it is without that one
  const has = partsIn(out), lack = [...to].filter((x) => !now.has(x) && !has.has(x));
  return lack.length ? changeBuildup(tl, h, pieces, new Set([...to].filter((x) => !lack.includes(x))), together, before) : out;
}
