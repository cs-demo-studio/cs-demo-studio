// The buildup of a clip as ordinary edits: laid on the clip, and its parts taken off and put on one by one. Nothing in the saved edits
// says that a clip has one. Which parts it has is read from its pieces.
//
// A clip that nobody has done anything in is laid out anew each time. In any other one the pieces are fitted to what the buildup shows,
// and only what is different is put in or taken out. So it gets the same buildup as a clip that nobody has touched, and what somebody has
// done in the clip itself stays: an edge that was moved, a camera, a speed, a marker. What only the buildup shows (the time before the clip,
// a wait that the clip leaves out) goes with the part that needed it, with everything that is in it.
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
const partOfWay = (x: FromAbove): BuildupPart => (x.kind === 'wait' ? 'waits' : 'map');
const partOfCard = (card: HoldCard): BuildupPart => (card.kind === 'situation' ? 'asked' : 'ended');

/** The points of this stretch are in the line, as the buildup has laid them. */
const hasIts = (line: SpeedLine | undefined, x: FromAbove): boolean => x.speed !== 1 && speedOf([x]).every((y) => line?.points.some((q) => sameTime(q.time, y.time) && q.speed === y.speed));

/** Which part of a buildup an effect is, if it is one. `above`: every stretch that the clip can show from above. A camera that is just where
 *  the buildup has put one is that one, whatever it looks at now. One from above that only meets such a stretch is that as well (over a wait
 *  when it goes by fast there), and any other is somebody's own. Without `above` the speed tells: a wait goes faster than the map ever does. */
export function partOfEffect(e: HighlightEffect, line: SpeedLine | undefined, above?: readonly FromAbove[]): BuildupPart | null {
  if (e.type !== 'camera') return e.type === 'alive' ? 'faces' : null;
  const its = above?.find((x) => same(x, e)), speed = speedAt(line, (e.start + e.end) / 2);
  if (its) return partOfWay(its);
  if (!fromAbove(e)) return null;
  if (!above) return speed > BUILDUP.mapSpeed + 0.01 ? 'waits' : 'map';
  const [most] = above.filter((x) => shared(x, e) > 0).sort((x, y) => shared(y, e) - shared(x, e));
  return most && (most.kind !== 'wait' || speed > 1.01) ? partOfWay(most) : null;
}

/** The parts of a buildup that these pieces have, also those that somebody has put there by hand. */
export function partsIn(pieces: readonly Pick<DraftItem, 'start' | 'end' | 'effects' | 'speed'>[], above?: readonly FromAbove[]): Set<BuildupPart> {
  const on = new Set<BuildupPart>();
  for (const p of pieces) {
    for (const x of holdsIn(p.speed?.holds, p.start, p.end)) if (x.card) on.add(partOfCard(x.card));
    for (const e of p.effects) { const part = e.end > p.start && e.start < p.end ? partOfEffect(e, p.speed, above) : null; if (part) on.add(part); }
    // (a long wait goes by fast without its camera, too)
    if (above?.some((x) => x.kind === 'wait' && shared(x, p) > TINY && hasIts(p.speed, x))) on.add('waits');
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

const SETS: readonly PartSet[] = [[], ['asked'], ['asked', 'map']].flatMap((x) => [[], ['waits']].flatMap((y) => [[], ['ended']].map((z) => new Set([...x, ...y, ...z] as BuildupPart[]))));

/** Every buildup that a clip can have: with the pause, the map, the fast waits and the last pause, and without them. */
export function buildupsOf(tl: DemoTimeline, h: Tellable): Buildup[] { return SETS.flatMap((x) => made(tl, h, x) ?? []); }

/** What is remembered of a clip: the pieces that it had before its buildup, and the edges and the pauses that its buildup has given it. */
export interface Remembered { before?: readonly DraftItem[]; starts?: readonly number[]; ends?: readonly number[]; holds?: readonly string[] }

/** The edges that a clip has as it was found, and those that a buildup can have given it, with all stretches that it shows from above. Any
 *  other edge is one that somebody has moved. */
interface Known { starts: number[]; ends: number[]; above: FromAbove[] }

function knownOf(h: Highlight, all: readonly Buildup[], more: Remembered = {}): Known {
  const parts = [...partsOf(h), ...all.flatMap((b) => b.parts)], above = all.flatMap((b) => b.above);
  return { starts: [...parts.map((p) => p.start), ...above.map((x) => x.end), ...more.starts ?? []], ends: [...parts.map((p) => p.end), ...all.map(untilOf), ...above.map((x) => x.start), ...more.ends ?? []], above };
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

/** A piece gets longer: what is on all of it is on the new part as well, and a pause that closes it goes along. (A camera keeps its place, and
 *  the line of faces begins where it did: that is the moment that it tells of.) */
function longer(p: DraftItem, to: Partial<Stretch>): DraftItem {
  const was = { start: p.start, end: p.end }, closing = closingHold(p), stay = p.effects.filter((e) => e.type === 'alive' || e.type === 'camera').map((e) => ({ e, start: e.start, end: e.end }));
  Object.assign(p, to);
  coverMore(p, was);
  for (const x of stay) { x.e.start = x.start; if (x.e.type === 'camera') x.e.end = x.end; }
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

/** How the pieces get from one buildup to the other. `shows`: what the clip shows with the parts that it had, `own`: what it shows itself,
 *  without any, and `clip`: the same with what somebody had cut off of it. `all`: the whole buildup goes, `trim`: the clip was trimmed on the Clips screen, and its buildup goes along. */
interface Way { shows: readonly Stretch[]; own: readonly Stretch[]; clip: readonly Stretch[]; all: boolean; trim: boolean; together: boolean }

/** A piece without what somebody has put into a stretch that only the buildup has shown. (`clip`: what the clip itself shows. What lies hidden
 *  there stays, as it does after a trim.) */
function withoutLost(p: DraftItem, gap: Stretch, clip: readonly Stretch[]): DraftItem {
  const lost = (x: Stretch): boolean => x.start >= gap.start - TINY && x.end <= gap.end + TINY && !clip.some((y) => x.end > y.start && x.start < y.end);
  // (a marker or a pause can be at the first moment of the clip, or at the last one)
  const lostAt = (t: number): boolean => t >= gap.start && t < gap.end - TINY && !clip.some((y) => t >= y.start - TINY && t <= y.end + TINY);
  const out: DraftItem = { ...p, effects: p.effects.filter((e) => !lost(e)) }, markers = p.markers?.filter((m) => !lostAt(m.time));
  if (markers?.length) out.markers = markers; else delete out.markers;
  if (!p.speed) return out;
  const line = cloneSpeedLine(p.speed), rest = { ...line, points: line.points.filter((q) => !lostAt(q.time)) };
  line.holds = line.holds?.filter((x) => !lostAt(x.time));
  if (!line.holds?.length) delete line.holds;
  // (a point goes when the speed in the piece is the same without it)
  if ([p.start, p.end].every((t) => Math.abs(speedAt(rest, t) - speedAt(line, t)) < 1e-6)) line.points = rest.points;
  if (hasMore(line)) out.speed = line; else delete out.speed;
  return out;
}

/** A stretch in the parts of it that the clip shows itself (`mine`) and the ones that it does not. */
function dividedBy(own: readonly Stretch[], x: Stretch): (Stretch & { mine: boolean })[] {
  const out: (Stretch & { mine: boolean })[] = [];
  let at = x.start;
  for (const y of [...own].sort((a, b) => a.start - b.start)) {
    const start = Math.max(y.start, at), end = Math.min(y.end, x.end);
    if (end - start <= TINY) continue;
    if (start - at > TINY) out.push({ start: at, end: start, mine: false });
    out.push({ start, end, mine: true });
    at = end;
  }
  if (x.end - at > TINY) out.push({ start: at, end: x.end, mine: false });
  return out;
}

/** What the buildup does not show any more is left out: a piece begins later or ends earlier, becomes two, or goes. What only the buildup has
 *  shown goes with everything that is in it, and whatever its edges are. Of what the clip shows itself a stretch stays when somebody has
 *  something in it, and so does an edge that somebody has moved. (Nothing at all can be left.) */
function leaveOut(frame: readonly Stretch[], known: Known, pieces: DraftItem[], { shows, own, clip, all, trim }: Way): DraftItem[] {
  const gaps = [{ start: -Infinity, end: frame[0].start }, ...frame.slice(1).map((p, i) => ({ start: frame[i].end, end: p.start })), { start: frame[frame.length - 1].end, end: Infinity }];
  let out = pieces;
  for (const gap of gaps.flatMap((x) => dividedBy(own, x))) {
    const { mine } = gap, meets = (x: Stretch): boolean => shared(x, gap) > TINY, told = toldOnce(out).filter(meets), laid = shows.some(meets);
    // (what the clip has not shown with its parts is there because somebody has put it there, or has taken a part off by hand)
    if (!told.length || (!laid && !all) || (mine && told.some((p) => hasOwn(p, gap)))) continue;
    // (a piece that was split in there goes on where the other one ends)
    const any = laid && !mine && !trim, starts = [...known.starts, ...told.map((p) => p.end)], ends = [...known.ends, ...told.map((p) => p.start)];
    const from = (p: DraftItem): boolean => any || isIn(starts, p.start), to = (p: DraftItem): boolean => any || isIn(ends, p.end);
    const next: DraftItem[] = [];
    let gone: DraftItem | null = null;
    for (const p of out) {
      const before = gap.start - p.start >= MIN_PIECE, after = p.end - gap.end >= MIN_PIECE;
      if (told.includes(p) && !before && !after && from(p) && to(p)) { gone ??= p; continue; }
      const cut = !told.includes(p) ? [p] : before && after ? cutOut(p, gap) : after && from(p) ? [{ ...p, start: gap.end }] : before && to(p) ? [{ ...p, end: gap.start }] : [p];
      const kept = any && told.includes(p) ? cut.map((x) => withoutLost(x, gap, clip)) : cut;
      // (the transition into a piece that goes is the one into what comes after it: into the clip, or where there was none between them)
      if (gone && (!next.length || isCut(kept[0]))) { const { transitionIn: _, ...rest } = kept[0]; kept[0] = { ...rest, ...(isCut(gone) ? {} : { transitionIn: gone.transitionIn }) }; }
      gone = null;
      next.push(...kept);
    }
    out = next;
  }
  return out;
}

/** What the buildup shows more than the pieces do comes in: they begin earlier or end later, two become one, or there is a new one.
 *  `now`: the parts that the clip has, `at`: it began and ended where it does with them (an edge that somebody has moved stays where it is). */
function bringIn(b: Buildup, known: Known, pieces: DraftItem[], now: PartSet, at: { start: boolean; end: boolean }, { shows, trim, together }: Way): { out: DraftItem[]; fresh: Fresh } {
  const frame = b.parts, out = pieces, fresh: Fresh = { shown: [], pieces: new Set() };
  /** A long wait in this stretch that cannot go by fast when the piece is so long: then the stretch stays out as far as that wait goes. */
  const stuckIn = (x: Stretch, p: DraftItem, to: Partial<Stretch>): FromAbove[] => (together ? b.above.filter((y) => y.kind === 'wait' && shared(x, y) > TINY && !freeFor(longer(structuredClone(p), to), y)) : []);
  const isNew = (parts: readonly Stretch[]): DraftItem[] => (!together ? [] : parts.map((x) => { const p: DraftItem = { start: x.start, end: x.end, effects: [] }; fresh.pieces.add(p); fresh.shown.push(x); return p; }));
  // the beginning, when the pause or the map comes in: they need more time, or their moment was cut off
  const [first] = byTime(toldOnce(out)), k = frame.findIndex((x) => x.end > first.start + TINY), led = now.has('asked') || now.has('map');
  const needs = [...(b.of.has('asked') && !now.has('asked') ? [b.pause.time] : []), ...(b.of.has('map') && !now.has('map') ? b.above.filter((x) => x.kind !== 'wait').map((x) => x.start) : [])];
  const more = frame[0].start < shows[0].start - TINY, wants = needs.length ? !led || more || needs.some((t) => t < first.start) : trim && at.start && more;
  if (wants && k >= 0 && frame[0].start < first.start - TINY) {
    const lead = { start: frame[k].start, end: first.start }, [stuck] = stuckIn(lead, first, { start: lead.start });
    if (!stuck && lead.end - lead.start > TINY) { fresh.shown.push(lead); longer(first, { start: lead.start }); }
    const early = isNew([...frame.slice(0, k), ...(stuck && stuck.start - lead.start >= MIN_PIECE ? [{ start: lead.start, end: stuck.start }] : [])]);
    if (early.length && !isCut(first)) { early[0].transitionIn = first.transitionIn; delete first.transitionIn; }
    out.splice(out.indexOf(first), 0, ...early);
  }
  // all of it goes, and somebody had let the clip begin earlier than it was found: the buildup has left that out
  const before = (x: Stretch): boolean => x.start < first.start - TINY && x.end > first.start - TINY, part = frame.find(before);
  if (!b.of.size && part && isIn(known.starts, first.start) && !shows.some(before)) longer(first, { start: Math.max(part.start, ...shows.filter((x) => x.end <= first.start).map((x) => x.end)) });
  // the end: of the round, or of the clip again when that goes on after it
  const last = byTime(toldOnce(out)).reduce((a, p) => (p.end > a.end ? p : a));
  if (at.end && frame[frame.length - 1].end > last.end + TINY) {
    const on = frame.find((x) => x.start < last.end && x.end > last.end + TINY), later = frame.filter((x) => x.start >= last.end - TINY);
    const tail = { start: last.end, end: on?.end ?? last.end }, stuck = on && stuckIn(tail, last, { end: on.end }).pop();
    if (on && !stuck) { fresh.shown.push(tail); longer(last, { end: on.end }); }
    // (the line of faces tells of this round alone)
    for (const e of last.effects) if (e.type === 'alive' && e.start < b.border) e.end = Math.min(e.end, b.border);
    out.splice(out.indexOf(last) + 1, 0, ...isNew([...(stuck && tail.end - stuck.end >= MIN_PIECE ? [{ start: stuck.end, end: tail.end }] : []), ...later]));
  }
  // between two pieces, where the clip left a wait out with the parts that it had
  const told = byTime(toldOnce(out));
  for (const gap of told.slice(1).map((q, i) => ({ start: told[i].end, end: q.start }))) {
    // (pieces that were moved apart stay two, and the wait between them stays out)
    if (!together || gap.end - gap.start < 2 * TINY || !isIn(known.ends, gap.start) || !isIn(known.starts, gap.end) || shows.some((x) => x.start <= gap.start + TINY && x.end >= gap.end - TINY)) continue;
    const i = out.findIndex((p, n) => sameTime(p.end, gap.start) && !!out[n + 1] && sameTime(out[n + 1].start, gap.end) && isCut(out[n + 1]));
    if (i < 0) continue;
    const p = out[i], q = out[i + 1], on = frame.find((x) => x.start < gap.start + TINY && x.end > gap.start + TINY), up = frame.find((x) => x.start < gap.end - TINY && x.end > gap.end - TINY);
    const inner = frame.filter((x) => x !== on && x !== up && x.start >= gap.start - TINY && x.end <= gap.end + TINY), one = on && on === up ? joined(p, q) : null;
    if ((!on && !up && !inner.length) || (on && on === up && !one)) continue;
    const list = one ? [one] : [on ? longer(structuredClone(p), { end: on.end }) : p, ...(together ? inner : []).map((x): DraftItem => ({ start: x.start, end: x.end, effects: [] })), up ? longer(structuredClone(q), { start: up.start }) : q];
    // (a wait that cannot go by fast stays out)
    if (b.above.some((x) => x.kind === 'wait' && shared(x, gap) > TINY && !list.some((y) => freeFor(y, x)))) continue;
    for (const y of list.slice(1, -1)) fresh.pieces.add(y);
    fresh.shown.push(...(one ? [gap] : [...(on ? [{ start: gap.start, end: on.end }] : []), ...inner, ...(up ? [{ start: up.start, end: gap.end }] : [])]));
    out.splice(i, 2, ...list);
  }
  return { out, fresh };
}

// ---------------------------------------------------------------- put in, taken out

/** Normal speed again where a part of the buildup had another one. Slow motion that somebody has in a wait or beside it stays: what is faster
 *  than normal there goes, also where one of its points was dragged to. (A map that lies over a speed of somebody's own has laid none.) */
function normalAgain(line: SpeedLine, e: Stretch, above: readonly FromAbove[]): void {
  const x = above.find((y) => same(y, e)) ?? above.filter((y) => shared(y, e) > 0).sort((y, z) => shared(z, e) - shared(y, e))[0];
  const its = x ? speedOf([x]).map((y) => y.time) : [];
  if (!x || !its.length || (x.kind !== 'wait' && !line.points.some((q) => isIn(its, q.time)))) return;
  // the speed just before a moment and just after it (two points at one moment are a jump)
  const beside = (t: number): [number, number] => { const on = line.points.filter((q) => sameTime(q.time, t)); return on.length ? [on[0].speed, on[on.length - 1].speed] : [speedAt(line, t), speedAt(line, t)]; };
  const fast = (from: number, side: 0 | 1): number => {
    let edge = from;
    for (const q of side ? line.points : [...line.points].reverse()) if ((side ? q.time - edge : edge - q.time) > TINY) { if (beside(edge)[side] <= 1.001) break; edge = q.time; if (q.speed < 1) break; }
    return edge;
  };
  const slow = x.kind === 'slow', from = slow ? Math.min(x.start, e.start) : fast(Math.min(x.start, e.start), 0), to = slow ? Math.max(x.end, e.end) : fast(Math.max(x.end, e.end), 1);
  const calm = (v: number): number => (slow ? 1 : Math.min(1, v)), inside = line.points.filter((q) => q.time > from + TINY && q.time < to - TINY);
  // (where the line goes through normal speed between two points: not always half way, the points can be smooth)
  const through = line.points.flatMap((q, i) => {
    const p = line.points[i - 1];
    if (!p || slow || (p.speed - 1) * (q.speed - 1) >= 0 || q.time - p.time < 2 * TINY) return [];
    let a = p.time, b = q.time;
    for (let n = 0; n < 30; n++) { const m = (a + b) / 2; if ((speedAt(line, m) - 1) * (p.speed - 1) > 0) a = m; else b = m; }
    return [b];
  }).filter((m) => m > from + TINY && m < to - TINY);
  const own = (time: number, speed: number): SpeedPoint => { const q = line.points.find((y) => sameTime(y.time, time) && Math.abs(y.speed - speed) < 1e-6); return q ? { ...q } : { id: newId('sp-'), time: round3(time), speed, easeIn: 0, easeOut: 0 }; };
  const points = [...new Set([from, ...inside.map((q) => q.time), ...through, to].map(round3))].sort((p, q) => p - q).flatMap((time) => {
    const [before, after] = beside(time), l = time > from + TINY ? calm(before) : before, r = time < to - TINY ? calm(after) : after;
    return Math.abs(l - r) < 1e-6 ? [own(time, l)] : [own(time, l), own(time, r)];
  });
  const all = [...line.points.filter((q) => q.time < from - TINY), ...points, ...line.points.filter((q) => q.time > to + TINY)], like = (q: SpeedPoint, y: SpeedPoint | undefined): boolean => Math.abs((y?.speed ?? 1) - q.speed) < 1e-3;
  // (a point that is none of somebody's goes where it changes nothing)
  const theirs = (q: SpeedPoint): boolean => !isIn(its, q.time) && line.points.some((y) => y.id === q.id);
  line.points = all.filter((q, i) => !(points.includes(q) && !theirs(q) && like(q, all[i - 1]) && like(q, all[i + 1])));
}

/** The parts that the clip is to have no more go out of its pieces, and what stays but is somewhere else now. Tells which pause is to be put in
 *  again at its new moment. */
function takeOut(was: Buildup | null, b: Buildup | null, known: Known, pieces: readonly DraftItem[], now: PartSet, to: PartSet, more: Remembered): { out: DraftItem[]; pause: Hold | null } {
  const out = structuredClone([...pieces]), moves = !!was && !!b && to.has('asked') && !sameTime(was.pause.time, b.pause.time);
  let pause: Hold | null = null;
  for (const p of out) {
    const line = p.speed, other = (e: Stretch): boolean => !!was?.above.some((x) => same(x, e)) && !b?.above.some((x) => same(x, e));
    const gone = p.effects.filter((e) => { const part = partOfEffect(e, line, known.above); return part && (!to.has(part) || (e.type === 'camera' && other(e))); });
    p.effects = p.effects.filter((e) => !gone.includes(e));
    if (was && b) for (const e of p.effects) if (e.type === 'alive' && isIn([was.pause.time, sinceOf(was)], e.start)) e.start = b.pause.time;
    if (!line) continue;
    for (const e of gone) if (e.type === 'camera') normalAgain(line, e, was?.above ?? known.above);
    // (and the speed of one whose camera somebody has taken off)
    const bare = known.above.filter((x) => !to.has(partOfWay(x)) && (!to.size || now.has(partOfWay(x))) && hasIts(line, x));
    for (const x of bare) normalAgain(line, x, [x]);
    if (gone.length + bare.length && !hasSpeed(line)) { line.points = []; line.keepLength = false; }
    line.holds = line.holds?.filter((x) => {
      // (one that shows the picture alone since somebody has changed it)
      if (!x.card) return to.size > 0 || !more.holds?.includes(x.id);
      const key = x.card.kind === 'situation' ? 'pause' : 'result';
      // (as long as it takes to read it, unless somebody has made it longer or shorter)
      if (was && b && x.seconds === was[key].seconds) x.seconds = b[key].seconds;
      if (moves && key === 'pause' && sameTime(x.time, was!.pause.time)) { pause ??= x; return false; }
      if (to.has(partOfCard(x.card))) return true;
      // (somebody's own pause that was there already, and that the buildup has given its card: it shows the picture alone again)
      const own = more.before?.flatMap((q) => q.speed?.holds ?? []).find((q) => q.id === x.id && !q.card);
      if (!own) return false;
      delete x.card;
      if (!own.hideHud) delete x.hideHud;
      return true;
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
  const faceless = !told.some((p) => p.effects.some((e) => e.type === 'alive'));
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
      const part = partOfWay(x);
      // (one that the clip has had already, and that somebody has changed or taken off, does not come back)
      if (now.has(part) && was?.above.some((y) => same(x, y)) && !fresh.shown.some((y) => shared(x, y) > TINY)) continue;
      if (x.start < p.start || x.end > p.end || cameraIn(p, x)) continue;
      // (speeds of its own stay as they are: a wait is from above only where it can go by fast, the map comes at the speed that is there)
      const its = hasIts(line, x), free = !line.keepLength && normalIn(line, x);
      if (!its && !free && x.kind !== 'map') continue;
      p.effects.push({ id: newId('fx-'), type: 'camera', mode: 'above', slot: h.slot, start: x.start, end: x.end, move: { flyIn: x.flyIn } });
      if (free && !its && x.speed !== 1) line.points = [...line.points.filter((q) => q.time < x.start), ...speedOf([x]), ...line.points.filter((q) => q.time > x.end)];
    }
    const faces = p.effects.find((e) => e.type === 'alive');
    if (b.of.has('faces') && !faces && (!now.has('faces') || faceless || fresh.pieces.has(p))) p.effects.push({ id: newId('fx-'), type: 'alive', start: stop, end: Math.min(Math.max(story, closes.end), b.border) });
    if (b.of.has('asked') && !asked && stop >= p.start && stop < p.end) { const x = pause(line, stop, p, 'situation', moved?.seconds ?? b.pause.seconds); if (moved && !moved.hideHud) delete x.hideHud; }
    if (b.of.has('ended') && p === closes && !ended) pause(line, Math.min(p.end, b.border) - TINY, p, 'result', b.result.seconds);
    if (hasMore(line)) p.speed = line; else delete p.speed;
  }
  return pieces;
}

// ---------------------------------------------------------------- the whole of it

const NONE: PartSet = new Set();

/** The pieces of a clip that nobody has done anything in, as the buildup wants them. A piece that is still there keeps its name, and with it
 *  the place of the playhead. */
function laidOut(b: Buildup, h: Highlight, pieces: readonly DraftItem[]): DraftItem[] {
  const marks = pieces.flatMap((p) => p.markers ?? []), left = [...pieces], into = pieces[0]?.transitionIn;
  return putIn(null, b, h, b.parts.map((p, i) => {
    const [old] = left.filter((x) => x.id && shared(x, p) > 0).sort((x, y) => shared(y, p) - shared(x, p)), markers = marks.filter((m) => m.time >= p.start && m.time <= p.end);
    if (old) left.splice(left.indexOf(old), 1);
    return { ...(old ? { id: old.id } : {}), ...(!i && into ? { transitionIn: into } : {}), ...p, effects: [], ...(markers.length ? { markers } : {}) };
  }), NONE, { shown: [], pieces: new Set() });
}

/** The pieces of a clip that somebody has worked on, from the buildup that it `was` in to the one that it is to have. */
function changed(was: Buildup | null, b: Buildup, h: Highlight, known: Known, pieces: readonly DraftItem[], now: PartSet, more: Remembered, way: Way): DraftItem[] {
  const { out, pause } = takeOut(was, b, known, pieces, now, b.of, more), told = toldOnce(out), { shows } = way;
  const at = { start: sameTime(Math.min(...told.map((p) => p.start)), shows[0].start), end: sameTime(Math.max(...told.map((p) => p.end)), shows[shows.length - 1].end) };
  const left = leaveOut(b.parts, known, out, way);
  // (somebody has cut out all that the clip itself shows, and the rest goes now: it is the clip again)
  if (!left.length) return laidOut(b, h, pieces);
  const all = bringIn(b, known, left, now, at, way);
  return putIn(was, b, h, all.out, now, all.fresh, pause);
}

/** The pieces of a clip with its buildup. */
export function withBuildup(b: Buildup, h: Highlight, pieces: readonly DraftItem[], plain = isPlain(pieces, h)): DraftItem[] {
  return plain ? laidOut(b, h, pieces) : changed(null, b, h, knownOf(h, [b]), pieces, NONE, {}, { shows: partsOf(h), own: partsOf(h), clip: partsOf(h), all: false, trim: false, together: true });
}

/**
 * The pieces of a clip with these parts of its buildup and no others. `together`: they follow each other in the movie. Taken off as a whole
 * it shows what it did before, also when somebody had trimmed it (`more`: what is remembered of it). `was`: the clip before it was trimmed on
 * the Clips screen.
 */
export function changeBuildup(tl: DemoTimeline, h: Highlight, pieces: readonly DraftItem[], want: PartSet, together = true, more: Remembered = {}, was = h): DraftItem[] {
  const trim = was !== h, all = [...buildupsOf(tl, was), ...(trim ? buildupsOf(tl, h) : [])], above = all.flatMap((b) => b.above);
  const now = partsIn(pieces, above), can = partsFor(tl, h, want), to = new Set([...want].filter((x) => can.has(x) || now.has(x)));
  const from = now.size ? made(tl, was, now) : null, before = more.before ?? [], found = trim || isPlain(before, h) ? [] : byTime(toldOnce(before)).map(({ start, end }) => ({ start, end })), had = to.size ? [] : found;
  // (an end that somebody had cut off or pulled out, and has dragged again since then: the buildup itself leaves such an end alone)
  const last = had[had.length - 1], end = Math.max(...toldOnce(pieces).map((p) => p.end));
  if (last && !sameTime(last.end, partsOf(h).pop()!.end) && end > last.start + MIN_PIECE) last.end = end;
  // (there is nothing to tell about it, or nothing any more: it is the clip itself)
  const own = had.length ? had : partsOf(h), told = made(tl, h, to), b = told && !had.length ? told : !to.size || trim ? { of: NONE, parts: own, pause: { time: own[0].start, seconds: 0 }, above: [], result: { time: own[own.length - 1].end, seconds: 0 }, border: Infinity } : null;
  const known = knownOf(h, [...all, ...(b ? [b] : [])], more);
  if (!b) return takeOut(from, null, known, pieces, now, to, more).out;
  // (a marker keeps the part that it is in)
  const marked = pieces.every((p) => p.markers?.every((m) => b.parts.some((x) => m.time >= x.start && m.time <= x.end)) ?? true);
  if (together && marked && (isPlain(pieces, was) || (from && sameWork(pieces, laidOut(from, was, []))))) return laidOut(b, h, pieces);
  const out = changed(from, b, h, known, pieces, now, more, { shows: from?.parts ?? partsOf(was), own: had.length ? had : [...found, ...partsOf(h)], clip: [...found, ...partsOf(h)], all: !b.of.size && !trim, trim, together });
  // there was no room for one of them: then the clip is as it is without that one
  const has = partsIn(out, above), lack = [...b.of].filter((x) => !now.has(x) && !has.has(x));
  return lack.length ? changeBuildup(tl, h, pieces, new Set([...to].filter((x) => !lack.includes(x))), together, more, was) : out;
}
