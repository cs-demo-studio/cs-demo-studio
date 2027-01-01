// One piece of a clip becomes two, or two become one, with everything that is in them. A long wait needs that which the clip leaves
// out: its buildup shows it, and without the buildup it is left out again.
// Pure functions (no DOM), so the tests run them in Node.
import { speedAt } from '../clips/speed.ts';
import { addClip, cloneEffect, emptyMovie, isKeyed, newId, WHOLE_SLACK } from './edit.ts';
import { withHolds } from './holds.ts';
import { hasMore, hasSpeed, splitSpeedLine } from './speedline.ts';
import type { DraftItem, Highlight, HighlightEffect, Movie, SpeedLine, Stretch } from './types.ts';

/** One half of a speed line that is cut at `at`. A point on the other side stays only when it changes the speed in this half. */
function halfOf(line: SpeedLine | undefined, at: number, second: boolean): SpeedLine | undefined {
  if (!line) return undefined;
  const cut = splitSpeedLine(line, at)[second ? 1 : 0], own = { ...cut, points: cut.points.filter((q) => (second ? q.time >= at : q.time < at)) };
  const half = Math.abs(speedAt(own, at) - speedAt(line, at)) < 1e-6 ? own : cut;
  if (!hasSpeed(half)) half.points = [];
  return hasMore(half) ? half : undefined;
}

/** A piece without a stretch in its middle: what comes before it, and what comes after it. An effect that reaches over it is in both (and has a
 *  name of its own in the second). */
export function cutOut(p: DraftItem, gap: Stretch): [DraftItem, DraftItem] {
  const side = (second: boolean): DraftItem => {
    // (a marker at the very end of the first one is at its last moment)
    const at = second ? gap.end : gap.start, ours = (t: number): boolean => (second ? t >= at : t < at || (t === at && gap.end > at));
    const speed = halfOf(p.speed, at, second), markers = p.markers?.filter((m) => ours(m.time));
    return {
      ...(second ? { start: at, end: p.end } : { ...(p.id ? { id: p.id } : {}), ...(p.transitionIn ? { transitionIn: p.transitionIn } : {}), start: p.start, end: at }),
      effects: p.effects.filter((e) => (second ? e.end > at : e.start < at)).map((e) => ({ ...cloneEffect(e), ...(second && e.start < gap.start ? { id: newId('fx-') } : {}) })),
      ...(speed ? { speed } : {}), ...(markers?.length ? { markers } : {}),
    };
  };
  return [side(false), side(true)];
}

/** The same effect, whenever it is on. */
const sameEffect = (a: HighlightEffect, b: HighlightEffect): boolean => {
  const text = (e: HighlightEffect): string => JSON.stringify(Object.entries(e).filter(([k]) => k !== 'id' && k !== 'start' && k !== 'end').sort(([x], [y]) => (x < y ? -1 : 1)));
  return text(a) === text(b);
};

/** Two pieces and what lies between them in the demo, as one. An effect that is on up to the end of the first and from the beginning of
 *  the second is on in between as well. Null when there is a transition between them, the speed is not the normal one there, or something
 *  that lies hidden behind one of these two edges would come to light. (What is in both of them from a split is there once, and two cameras
 *  stay two: each has its own way to go.) */
export function joined(a: DraftItem, b: DraftItem): DraftItem | null {
  if ((b.transitionIn ?? 'cut') !== 'cut' || b.start < a.end || a.speed?.keepLength || b.speed?.keepLength) return null;
  const A = a.speed?.points ?? [], B = b.speed?.points ?? [], first = A.filter((q) => q.time <= a.end), second = B.filter((q) => q.time >= b.start);
  // (between two points the line goes straight from one to the other: so both of these have to be at normal speed, and what is hidden too)
  if ([first[first.length - 1], second[0], ...A.filter((q) => q.time > a.end), ...B.filter((q) => q.time < b.start)].some((q) => q && q.speed !== 1)) return null;
  if (a.speed?.holds?.some((x) => x.time >= a.end) || b.speed?.holds?.some((x) => x.time < b.start)) return null;
  const twin = (e: HighlightEffect, of: DraftItem): boolean => of.effects.some((x) => x.start === e.start && x.end === e.end && sameEffect(x, e));
  const early = b.effects.filter((e) => e.end <= b.start), late = a.effects.filter((e) => e.start >= a.end);
  if (early.some((e) => !twin(e, a)) || late.some((e) => !twin(e, b))) return null;
  const effects = a.effects.filter((e) => !late.includes(e)).map(cloneEffect), through = new Set<HighlightEffect>();
  for (const e of b.effects.filter((x) => !early.includes(x)).map(cloneEffect)) {
    const same = e.start <= b.start + WHOLE_SLACK ? effects.find((x) => x.start < a.end && x.end >= a.end - WHOLE_SLACK && !through.has(x) && sameEffect(x, e) && (e.type !== 'camera' || (x.start === e.start && x.end === e.end))) : undefined;
    if (same) { same.end = Math.max(same.end, e.end); through.add(same); continue; }
    if (e.start < b.start) { if (isKeyed(e)) return null; e.start = b.start; }
    effects.push(e);
    through.add(e);
  }
  for (const e of effects) if (!through.has(e) && e.end > a.end) { if (isKeyed(e)) return null; e.end = a.end; }
  const speed = { points: [...first, ...second].map((q) => ({ ...q })), keepLength: false, ...withHolds([...a.speed?.holds ?? [], ...b.speed?.holds ?? []].map((x) => ({ ...x }))) };
  const out: DraftItem = { ...a, end: b.end, effects }, markers = [...a.markers ?? [], ...b.markers ?? []];
  if (hasMore(speed)) out.speed = speed; else delete out.speed;
  if (markers.length) out.markers = markers.map((m) => ({ ...m }));
  return out;
}

/** These pieces take the place of a clip's items in the movie: each stands where it was, a new one behind the one before it. */
export function layPieces(movie: Movie, h: Highlight, pieces: readonly DraftItem[]): void {
  const next = emptyMovie(), made = addClip(next, h, pieces), was = new Set(movie.items.filter((it) => it.clipId === h.id).map((it) => it.id));
  const at = movie.items.findIndex((it) => was.has(it.id)), items = movie.items.flatMap((it) => (was.has(it.id) ? made.filter((x) => x.id === it.id) : [it]));
  made.forEach((it, i) => { if (!was.has(it.id)) items.splice(i ? items.indexOf(made[i - 1]) + 1 : Math.max(0, at), 0, it); });
  movie.items = items;
  movie.markers = [...movie.markers.filter((m) => !was.has(m.itemId)), ...next.markers];
}
