// Edits as plain data changes. On a clip: its rough cut (start and end). On the movie: add clips and
// take them off again (their edits wait with them), split, trim, delete and reorder items, effects,
// transitions and markers. And turning the movie (or one clip) into a render job for the preview
// and the export.
// The speed line of an item has its own file (./speedline.ts).
// Pure functions (no DOM), so the tests run them in Node.
import type { DemoTimeline, Vec3 } from '../contract/types.ts';
import { SHUTTER_DEFAULT } from '../clips/blur.ts';
import { clampFov, FOV_NORMAL } from '../clips/campath.ts';
import { clampFocusDistance, clampStrength, FOCUS_DEFAULTS, makeFocusCurve } from '../clips/focus.ts';
import { bakeMove, isMoveMode, MOVE_DEFAULTS, moveSpec, type MoveMode, type MoveWorld } from '../clips/moves.ts';
import { coverageOf } from '../demo/analysis.ts';
import { closingHold, keepClosing } from './holds.ts';
import { cloneSpeedLine, hasMore, hasSpeed, splitSpeedLine } from './speedline.ts';
import {
  TRANSITION_SECONDS,
  type CameraKey, type DraftItem, type EffectKey, type EffectOf, type EffectType, type FocusKey, type FovKey, type Highlight, type HighlightEffect,
  type KeyedEffect, type Movie, type MovieItem, type MovieMarker, type RenderClip, type RenderJob, type StitchTransition, type Stretch,
} from './types.ts';

/** Shortest clip, item and effect (demo seconds). */
export const MIN_PIECE = 0.1;
/** Closest two keys of one effect may be (demo seconds). A playhead this close to a key is on it. */
export const MIN_KEY_GAP = 0.01;

// ---------------------------------------------------------------- ids

let idSeq = 0;
export function newId(prefix: string): string {
  idSeq = (idSeq + 1) % 1e6;
  return `${prefix}${Date.now().toString(36)}${idSeq.toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
}

export function round3(x: number): number {
  return Math.round(x * 1000) / 1000;
}

/** Two demo times are the same edge: a thousandth of a second apart at most. Ranges are kept to a
 *  thousandth; what versions before 3.2 saved can be a little off. */
export function sameTime(a: number, b: number): boolean {
  return Math.abs(a - b) <= 0.001 + 1e-9;
}

// ---------------------------------------------------------------- the rough cut of a clip

/** Trim a clip to [start, end] inside [min, max] (the demo). */
export function trimClip(h: Highlight, start: number, end: number, min: number, max: number): void {
  let a = Math.max(min, Math.min(start, max - MIN_PIECE));
  let b = Math.min(max, Math.max(end, min + MIN_PIECE));
  if (b - a < MIN_PIECE) {
    if (start !== h.start) a = b - MIN_PIECE; else b = a + MIN_PIECE;
  }
  h.start = round3(a);
  h.end = round3(b);
}

/** Back to the detected (or marked) range, without the waiting. */
export function resetClip(h: Highlight): void {
  h.start = h.autoStart;
  h.end = h.autoEnd;
  delete h.whole;
}

export function isTrimmed(h: Highlight): boolean {
  return h.start !== h.autoStart || h.end !== h.autoEnd || !!h.whole;
}

/** A rough cut, with the waiting in it. */
export type Cut = Pick<Highlight, 'start' | 'end' | 'waits' | 'whole'>;

/** The parts of a clip that play: its rough cut without the waiting. (A cut that lies in a wait plays as it is.) */
export function partsOf(cut: Cut): Stretch[] {
  const parts: Stretch[] = [];
  const add = (start: number, end: number): void => { if (end - start > MIN_PIECE - 1e-6) parts.push({ start, end }); };
  let from = cut.start;
  for (const w of cut.whole ? [] : cut.waits ?? []) {
    if (w.end <= from || w.start >= cut.end) continue;
    add(from, w.start);
    from = w.end;
  }
  add(from, cut.end);
  return parts.length ? parts : [{ start: cut.start, end: cut.end }];
}

/** Where a trim to [start, end] ends up: its edges jump over the waiting that the clip leaves out. */
export function overWaits(h: Cut, start: number, end: number): Stretch {
  let a = start, b = end;
  for (const w of h.whole ? [] : h.waits ?? []) {
    if (a > w.start - MIN_PIECE && a < w.end) a = w.end;
    if (b > w.start && b < w.end + MIN_PIECE) b = w.start;
  }
  return b - a >= MIN_PIECE ? { start: a, end: b } : { start, end };
}

/** The waits of a clip from a file: the ones that are whole and lie in [start, end], in order. Undefined: it has none. */
export function readWaits(raw: unknown, start: number, end: number): Stretch[] | undefined {
  const out: Stretch[] = [];
  for (const w of Array.isArray(raw) ? raw as Partial<Stretch>[] : []) {
    if (!w || typeof w !== 'object' || !num(w.start) || !num(w.end)) continue;
    const a = round3(w.start), b = round3(w.end);
    if (a > (out[out.length - 1]?.end ?? start) && b > a && b < end) out.push({ start: a, end: b });
  }
  return out.length ? out : undefined;
}

/** Seconds a clip plays, without the waiting it leaves out. */
export function clipLength(h: Cut): number {
  return partsOf(h).reduce((n, p) => n + Math.max(0, p.end - p.start), 0);
}

/** Seconds of waiting inside the rough cut, whether the clip leaves them out or not. */
export function waitingIn(h: Cut): number {
  return Math.max(0, h.end - h.start) - clipLength({ ...h, whole: false });
}

/** The player's kills between two demo times. */
export function killsOf(tl: DemoTimeline, slot: number, from: number, to: number): Highlight['kills'] {
  return tl.kills.filter((k) => k.killer === slot && k.victim !== slot && !k.teamKill && k.time >= from && k.time <= to)
    .map((k) => ({ time: k.time, victim: k.victim, weapon: k.weapon, headshot: k.headshot, tags: k.headshot ? ['headshot' as const] : [] }));
}

/** A highlight the user marked: [a, b] of `slot`'s first person. */
export function manualHighlight(tl: DemoTimeline, slot: number, a: number, b: number): Highlight {
  const start = round3(Math.max(tl.info.startTime, Math.min(a, b)));
  const end = round3(Math.min(tl.info.endTime, Math.max(a, b, start + MIN_PIECE)));
  const round = tl.roundAt((start + end) / 2) ?? tl.roundAt(start);
  return {
    id: newId('manual:'),
    kind: 'manual',
    badges: ['Manual'],
    slot,
    playerName: tl.nameAt(slot, start) || `Player ${slot}`,
    round: round?.number ?? 0,
    liveRound: round?.liveNumber ?? 0,
    kills: killsOf(tl, slot, start, end),
    autoStart: start,
    autoEnd: end,
    start,
    end,
    coverage: coverageOf(tl, slot, start, end),
  };
}

export function roundText(h: Highlight): string {
  return h.liveRound ? `round ${h.liveRound}` : h.round ? 'warmup' : 'no round';
}

/** "rook round 14 3K" (file names, dialog titles). */
export function highlightName(h: Highlight): string {
  return [h.playerName, roundText(h), h.badges[0] ?? ''].filter(Boolean).join(' ');
}

/** Players this clip's player killed in it, in kill order (no repeats). */
export function victimsOf(h: Highlight): number[] {
  const out: number[] = [];
  for (const k of h.kills) if (!out.includes(k.victim)) out.push(k.victim);
  return out;
}

// ---------------------------------------------------------------- movie items

export function emptyMovie(): Movie {
  return { items: [], markers: [] };
}

/** A raw item covering the clip's rough cut. */
export function newItem(h: Highlight): MovieItem {
  return { id: newId('it-'), clipId: h.id, start: h.start, end: h.end, effects: [], transitionIn: 'cut' };
}

export function itemLength(it: Pick<MovieItem, 'start' | 'end'>): number {
  return Math.max(0, it.end - it.start);
}

export function itemsOfClip(movie: Movie, clipId: string): MovieItem[] {
  return movie.items.filter((it) => it.clipId === clipId);
}

export function inMovie(movie: Movie, clipId: string): boolean {
  return movie.items.some((it) => it.clipId === clipId);
}

/** An item has more than its raw range: effects, a speed change, a hold, or a transition into it. */
export function isEditedItem(it: MovieItem): boolean {
  return it.effects.length > 0 || it.transitionIn !== 'cut' || hasSpeed(it.speed) || !!it.speed?.holds?.length;
}

/**
 * Put a clip on the timeline at `index` (the end by default): a raw item over its rough cut, one for each part
 * when it leaves waiting out, or the pieces that waited with it (`draft`), with their transitions and markers.
 * Returns the new items.
 */
export function addClip(movie: Movie, h: Highlight, draft?: readonly DraftItem[] | null, index?: number): MovieItem[] {
  const ids = new Set([...movie.items, ...movie.markers].map((x) => x.id));
  const idOf = (was: string | undefined, prefix: string): string => {
    const id = was && !ids.has(was) ? was : newId(prefix);
    ids.add(id);
    return id;
  };
  const made: MovieItem[] = [];
  for (const d of draft ?? []) {
    const it: MovieItem = {
      id: idOf(d.id, 'it-'), clipId: h.id, start: d.start, end: d.end, effects: d.effects.map(cloneEffect),
      ...(d.speed ? { speed: cloneSpeedLine(d.speed) } : {}), transitionIn: d.transitionIn ?? 'cut',
    };
    for (const m of d.markers ?? []) movie.markers.push({ id: idOf(m.id, 'mk-'), itemId: it.id, time: m.time });
    made.push(it);
  }
  if (!made.length) for (const part of partsOf(h)) made.push({ ...newItem(h), ...part });
  const at = index === undefined ? movie.items.length : Math.max(0, Math.min(movie.items.length, index));
  movie.items.splice(at, 0, ...made);
  return made;
}

/** The pieces of a clip on the timeline as they would wait with it (copies). */
export function piecesOf(movie: Movie, clipId: string): DraftItem[] {
  return itemsOfClip(movie, clipId).map((it) => waitingPiece(movie, it));
}

/** An item with everything it has, as a piece that waits with its clip. */
function waitingPiece(movie: Movie, it: MovieItem): DraftItem {
  const markers = movie.markers.filter((m) => m.itemId === it.id).map(({ id, time }) => ({ id, time }));
  return {
    id: it.id, start: it.start, end: it.end, effects: it.effects.map(cloneEffect),
    ...(it.speed ? { speed: cloneSpeedLine(it.speed) } : {}),
    ...(it.transitionIn !== 'cut' ? { transitionIn: it.transitionIn } : {}),
    ...(markers.length ? { markers } : {}),
  };
}

/** What `after` says of a piece that a trim has passed (followParts): "=" and the id of each raw piece that stands in
 *  for it, then ">" and the id of the piece it came after. */
function passedOf(w: Pick<DraftItem, 'after'>): { standIns: string[]; after: string } | null {
  const at = w.after?.indexOf('>') ?? -1;
  return at < 0 ? null : { standIns: w.after!.slice(0, at).split('=').filter(Boolean), after: w.after!.slice(at + 1) };
}
const passedText = (standIns: readonly string[], after: string): string => `${standIns.map((id) => `=${id}`).join('')}>${after}`;

/**
 * Take a clip off the timeline, or with `itemId` only that piece of it; the rest closes up. Nothing
 * of the edit is lost: the return value is every piece that waits with the clip now, in the order
 * the pieces had on the timeline. `waiting` are the ones that waited already.
 *
 * A clip that leaves in one go comes back as it was on the timeline (comingBack): what the user had cut
 * out of it before stays out. One that was taken off piece by piece, to the last, comes back whole:
 * nothing says which of the pieces were meant to stay. What a trim has passed goes on waiting for the cut.
 */
export function takeOff(movie: Movie, clipId: string, waiting: readonly DraftItem[] = [], itemId?: string): DraftItem[] {
  const on = itemsOfClip(movie, clipId);
  if (!on.length) return [...waiting];
  const off = new Set(on.filter((it) => itemId === undefined || it.id === itemId));
  const order: { id: string; start: number; piece: DraftItem | null; cutOut?: true }[] = on.map((it) => (
    { id: it.id, start: it.start, piece: off.has(it) ? waitingPiece(movie, it) : null }));
  // each piece that waits already goes behind the one it came after
  let last = -1;
  for (const w of waiting) {
    let at = last;
    const after = passedOf(w)?.after ?? w.after;
    if (after === '') at = -1;
    else {
      at = order.findIndex((o) => o.id === after);
      // the piece it came after is gone: by its time
      if (at < 0) at = order.findLastIndex((o) => o.start <= w.start);
    }
    last = at + 1;
    order.splice(last, 0, { id: w.id ?? newId('it-'), start: w.start, piece: w, cutOut: true });
  }
  movie.items = movie.items.filter((it) => !off.has(it));
  const gone = new Set([...off].map((it) => it.id));
  movie.markers = movie.markers.filter((m) => !gone.has(m.itemId));
  const some = on.length > off.size, atOnce = itemId === undefined;
  return order.flatMap(({ id, piece, cutOut }, i) => {
    if (!piece) return [];
    const { after: _, ...rest } = piece, before = order[i - 1]?.id ?? '', trimmed = passedOf(piece);
    if (trimmed) return [{ ...rest, id, after: passedText(trimmed.standIns, before) }];
    return [{ ...rest, id, ...(some || (atOnce && cutOut) ? { after: before } : {}) }];
  });
}

/** A clip is ticked, and all of its pieces wait for the cut to come back to them: these raw ones stand in for them. */
export function standIn(waiting: readonly DraftItem[], made: readonly MovieItem[]): DraftItem[] {
  return waiting.map((w) => { const p = passedOf(w); return p ? { ...w, after: passedText(made.map((it) => it.id), p.after) } : w; });
}

/** The pieces that ticking a clip puts on the timeline again: the ones that wait with it, without
 *  those that had been cut out of it. */
export function comingBack(waiting: readonly DraftItem[] = []): DraftItem[] {
  return waiting.filter((p) => p.after === undefined);
}

/** Pieces that say nothing the raw clip over this rough cut would not. */
export function isRawDraft(items: readonly DraftItem[], cut: Cut): boolean {
  const parts = partsOf(cut);
  return items.length === parts.length && items.every((p, i) => !p.effects.length && !p.speed && (p.transitionIn ?? 'cut') === 'cut'
    && !p.markers?.length && sameTime(p.start, parts[i].start) && sameTime(p.end, parts[i].end)
    // (of several parts one that was cut out of the clip waits by itself: that is an edit)
    && (parts.length === 1 || p.after === undefined));
}

/** Take every item of a clip off the timeline. Returns how many went. */
export function removeClip(movie: Movie, clipId: string): number {
  const gone = new Set(movie.items.filter((it) => it.clipId === clipId).map((it) => it.id));
  if (!gone.size) return 0;
  movie.items = movie.items.filter((it) => !gone.has(it.id));
  movie.markers = movie.markers.filter((m) => !gone.has(m.itemId));
  return gone.size;
}

/**
 * Split an item at demo time t into two. Both halves keep the effects that reach into them, so an
 * effect across the split keeps its shape: a camera path or a field of view effect across it is in
 * both halves with all of its keys, and each half shows its part of the same motion. The speed
 * line is divided at the split (splitSpeedLine): each half plays its part at the speeds it had.
 * Markers at or after t move to the second half. Returns the second half, or null when t is
 * outside the item or too close to an edge.
 */
export function splitItem(movie: Movie, id: string, t: number): MovieItem | null {
  const i = movie.items.findIndex((it) => it.id === id);
  const it = movie.items[i];
  if (!it) return null;
  const at = round3(t);
  if (!(at >= it.start + MIN_PIECE && at <= it.end - MIN_PIECE)) return null;
  const second: MovieItem = {
    id: newId('it-'),
    clipId: it.clipId,
    start: at,
    end: it.end,
    effects: it.effects.filter((e) => e.end > at).map((e) => ({ ...cloneEffect(e), id: newId('fx-') })),
    transitionIn: 'cut',
  };
  it.end = at;
  it.effects = it.effects.filter((e) => e.start < at);
  if (it.speed) [it.speed, second.speed] = splitSpeedLine(it.speed, at);
  // (the only hold went with the other half)
  for (const half of [it, second]) if (half.speed && !hasMore(half.speed)) delete half.speed;
  movie.items.splice(i + 1, 0, second);
  for (const m of movie.markers) if (m.itemId === id && m.time >= at) m.itemId = second.id;
  return second;
}

/** Move one edge of an item to demo time t, inside [min, max] (the demo), keeping MIN_PIECE. */
export function trimItem(it: MovieItem, edge: 'start' | 'end', t: number, min: number, max: number): void {
  const was = { start: it.start, end: it.end }, closing = closingHold(it);
  if (edge === 'start') it.start = round3(Math.max(min, Math.min(t, it.end - MIN_PIECE)));
  else it.end = round3(Math.min(max, Math.max(t, it.start + MIN_PIECE)));
  coverMore(it, was);
  if (it.end !== was.end) keepClosing(it, closing);
}

/** An effect is on the whole clip when at most this much of it is missing at either end (seconds). */
export const WHOLE_SLACK = 0.05;

/**
 * An item has got longer than it `was`: an effect that is on the whole clip covers the new part as well, and a
 * camera that was on up to that edge stays on, as far as the next one, and so does the line of faces at the end. Nothing gets shorter here: an effect may
 * reach out of its item, and is back when the item is pulled out again. A path and a zoom with two keyframes or
 * more have their times from those.
 */
export function coverMore(it: Pick<MovieItem, 'start' | 'end' | 'effects'>, was: { start: number; end: number }): void {
  if (it.start >= was.start && it.end <= was.end) return;
  for (const e of it.effects) {
    if (isKeyed(e) && e.type !== 'focus' && e.keys.length >= 2) continue;
    const first = e.start <= was.start + WHOLE_SLACK && e.end > was.start, last = e.end >= was.end - WHOLE_SLACK && e.start < was.end;
    const camera = e.type === 'camera', faces = e.type === 'alive', others = camera ? it.effects.filter((x) => x !== e && x.type === 'camera') : [];
    if (first && (last || camera)) e.start = Math.min(e.start, Math.max(it.start, ...others.filter((x) => x.end <= e.start + WHOLE_SLACK).map((x) => x.end)));
    if (last && (first || camera || faces)) e.end = Math.max(e.end, Math.min(it.end, ...others.filter((x) => x.start >= e.end - WHOLE_SLACK).map((x) => x.start)));
  }
}

/** Move the item at index `from` to index `to` (the others close up and make room). */
export function moveItem(movie: Movie, from: number, to: number): boolean {
  if (from === to || from < 0 || from >= movie.items.length) return false;
  const [it] = movie.items.splice(from, 1);
  movie.items.splice(Math.max(0, Math.min(movie.items.length, to)), 0, it);
  return true;
}

/** The clip is on the timeline as the raw parts of this rough cut, one right after the other. */
export function liesRaw(movie: Movie, clipId: string, cut: Cut): boolean {
  const on = itemsOfClip(movie, clipId), at = movie.items.indexOf(on[0]);
  return on.length > 0 && on.every((it, i) => movie.items[at + i] === it) && isRawDraft(piecesOf(movie, clipId), cut);
}

/** Edges of a piece that sat on the edges `from` go along to `to`. */
function followEdges(it: Pick<MovieItem, 'start' | 'end' | 'effects' | 'speed'>, from: Stretch, to: Stretch): boolean {
  const { start, end } = it, closing = closingHold(it);
  const atStart = sameTime(start, from.start), atEnd = sameTime(end, from.end);
  // both edges: the whole range goes along, also to a place it did not touch before
  if (atStart) it.start = atEnd ? to.start : round3(Math.min(to.start, end - MIN_PIECE));
  if (atEnd) it.end = atStart ? to.end : round3(Math.max(to.end, start + MIN_PIECE));
  coverMore(it, { start, end });
  if (it.end !== end) keepClosing(it, closing);
  return it.start !== start || it.end !== end;
}

/**
 * A clip's rough cut changed on the Clips screen from [oldStart, oldEnd]: item edges that sat on
 * the old edge follow it, so a clip that was not cut further stays whole. The pieces that wait with
 * the clip follow in the same way.
 */
export function followRoughCut(movie: Movie, h: Highlight, oldStart: number, oldEnd: number, waiting: readonly DraftItem[] = []): boolean {
  let changed = false;
  for (const it of [...itemsOfClip(movie, h.id), ...waiting]) if (followEdges(it, { start: oldStart, end: oldEnd }, h)) changed = true;
  return changed;
}

/**
 * The same for a clip that leaves waiting out. As long as it is on the timeline raw, it is so again with the parts it
 * has now. Once it is edited:
 * - a piece follows the edges of the part it is in, and keeps the edges the person gave it;
 * - a piece that the cut has passed waits with the clip, and comes back when the cut takes it in again;
 * - what the person has cut out stays out;
 * - a part that comes into the clip comes raw when there is no piece for it;
 * - when nothing would be left of the clip in the movie, raw pieces stand in until the others come back.
 * Returns the pieces that wait now.
 */
export function followParts(movie: Movie, h: Highlight, was: Cut, waiting: readonly DraftItem[] = []): DraftItem[] {
  const old = partsOf(was), now = partsOf(h), on = itemsOfClip(movie, h.id);
  const both = (a: Stretch, b: Stretch): number => Math.min(a.end, b.end) - Math.max(a.start, b.start);
  const meets = (a: Stretch, b: Stretch): boolean => both(a, b) > MIN_PIECE - 1e-6;
  const inside = (parts: readonly Stretch[], it: Stretch): boolean => parts.some((p) => meets(p, it));
  const partOf = (parts: readonly Stretch[], it: Stretch): Stretch => parts.reduce((a, b) => (both(b, it) > both(a, it) ? b : a));
  const isAll = (it: Stretch, p: Stretch): boolean => sameTime(it.start, p.start) && sameTime(it.end, p.end);
  if (!waiting.length && liesRaw(movie, h.id, was)) {
    // a part that is still there keeps its item, and with it the place of the playhead and what is picked
    const left = [...on];
    const made = now.map((p) => {
      const i = left.findIndex((it) => both(it, p) > 0);
      return { ...newItem(h), ...(i >= 0 ? { id: left.splice(i, 1)[0].id } : {}), ...p };
    });
    movie.items.splice(movie.items.indexOf(on[0]), on.length, ...made);
    return [];
  }
  if (!on.length && !waiting.length) return [];
  /** The parts without a trim: a piece that waits has the edges it has there. */
  const full = partsOf({ start: h.autoStart, end: h.autoEnd, waits: h.waits, whole: h.whole });
  /** The raw pieces that stand in for this one, and whether nobody has touched them. */
  const standIns = new Map(waiting.map((w) => [w, (passedOf(w)?.standIns ?? []).flatMap((id) => {
    const it = [...on, ...waiting].find((x) => x.id === id);
    return it ? [{ it, raw: isAll(it, partOf(old, it)) && !it.effects.length && !it.speed && (it.transitionIn ?? 'cut') === 'cut' && !movie.markers.some((m) => m.itemId === id) }] : [];
  })]));

  const passed = new Set<object>();
  for (const it of [...on, ...waiting.filter((w) => !passedOf(w))]) {
    if (!inside(old, it)) continue;
    const part = partOf(old, it), to = now.filter((p) => meets(p, part));
    if (!to.length || !(inside(now, it) || isAll(it, part))) {
      passed.add(it);
      followEdges(it, part, partOf(full, it));
      continue;
    }
    // one over several parts (its buildup shows the waiting between them): it begins with the first of them and ends with the last
    const over = old.filter((p) => meets(p, it)), all = now.filter((p) => over.some((o) => meets(o, p)));
    if (over.length > 1) { followEdges(it, { start: over[0].start, end: over[over.length - 1].end }, { start: all[0].start, end: all[all.length - 1].end }); continue; }
    const first = to[0], last = to[to.length - 1];
    followEdges(it, part, {
      start: old.find((p) => meets(p, first)) === part ? first.start : part.start,
      end: old.findLast((p) => meets(p, last)) === part ? last.end : part.end,
    });
  }
  let rest = [...waiting];
  const back = rest.filter((w) => passedOf(w) && inside(now, w) && !standIns.get(w)!.some((s) => !s.raw && meets(s.it, w)));
  const leaves = new Set<object>(back.flatMap((w) => standIns.get(w)!.filter((s) => s.raw).map((s) => s.it)));
  const there = [...on.filter((it) => !passed.has(it) && !leaves.has(it)), ...rest];
  let raw = now.filter((p) => !inside(old, p) && !there.some((it) => meets(partOf(full, p), it)));
  const none = on.length > 0 && on.every((it) => passed.has(it)) && !back.length && !raw.length;
  if (none) raw = now;
  for (const w of back) followEdges(w, partOf(full, w), partOf(now, w));

  if (on.length) {
    const made: MovieItem[] = [];
    for (const p of [...back, ...raw.map((x): DraftItem => ({ ...x, effects: [] }))]) {
      const mine = itemsOfClip(movie, h.id), after = passedOf(p)?.after;
      const before = after === '' ? mine[0] : mine.find((it) => it.start > p.start), then = after ? movie.items.findIndex((it) => it.id === after) + 1 : 0;
      const { after: _, ...piece } = p;
      made.push(...addClip(movie, h, [piece], then || (before ? movie.items.indexOf(before) : movie.items.indexOf(mine[mine.length - 1]) + 1)));
    }
    rest = rest.filter((w) => !back.includes(w));
    movie.items = movie.items.filter((it) => !leaves.has(it));
    for (const it of on) if (passed.has(it)) {
      rest = takeOff(movie, h.id, rest, it.id);
      const w = rest.find((x) => x.id === it.id);
      if (w) w.after = passedText(none ? made.map((x) => x.id) : [], w.after ?? '');
    }
    return rest;
  }
  rest = rest.filter((w) => !leaves.has(w));
  for (const w of back) delete w.after;
  for (const p of raw) {
    const next = rest.findIndex((w) => w.start > p.start);
    rest.splice(next < 0 ? rest.length : next, 0, { id: newId('it-'), ...p, effects: [] });
  }
  for (const [i, w] of rest.entries()) if (passed.has(w) && w.after === undefined) w.after = passedText([], rest[i - 1]?.id ?? '');
  return rest;
}

/** A clip at one moment: its rough cut, its pieces and markers on the timeline with their places, and what waits. */
export interface ClipState { cut: Cut; items: [number, MovieItem][]; markers: [number, MovieMarker][]; waiting: DraftItem[] }

/** A copy of all that a clip has. */
export function clipState(movie: Movie, h: Highlight, waiting: readonly DraftItem[] = []): ClipState {
  const ids = new Set(itemsOfClip(movie, h.id).map((it) => it.id));
  return structuredClone({
    cut: { start: h.start, end: h.end, whole: h.whole },
    items: movie.items.flatMap((it, i) => (ids.has(it.id) ? [[i, it] as [number, MovieItem]] : [])),
    markers: movie.markers.flatMap((m, i) => (ids.has(m.itemId) ? [[i, m] as [number, MovieMarker]] : [])),
    waiting: [...waiting],
  });
}

/** The state of a clip, and the order of the whole movie, as a text. */
export function stateText(movie: Movie, h: Highlight, waiting: readonly DraftItem[] = []): string {
  return JSON.stringify([movie.items.map((it) => it.id), h.id, clipState(movie, h, waiting)], (_, v: unknown) => (
    v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v));
}

/** Puts a clip back as it was then. Gives the pieces that wait with it. */
export function putBack(movie: Movie, h: Highlight, was: ClipState): DraftItem[] {
  const { cut, items, markers, waiting } = structuredClone(was);
  removeClip(movie, h.id);
  for (const [i, it] of items) movie.items.splice(i, 0, it);
  for (const [i, m] of markers) movie.markers.splice(i, 0, m);
  h.start = cut.start;
  h.end = cut.end;
  if (cut.whole) h.whole = true; else delete h.whole;
  return waiting;
}

// ---------------------------------------------------------------- markers

export function addMarker(movie: Movie, itemId: string, time: number): MovieMarker | null {
  const it = movie.items.find((x) => x.id === itemId);
  if (!it) return null;
  const t = round3(Math.min(it.end, Math.max(it.start, time)));
  const same = movie.markers.find((m) => m.itemId === itemId && Math.abs(m.time - t) < 0.02);
  if (same) return same;
  const m: MovieMarker = { id: newId('mk-'), itemId, time: t };
  movie.markers.push(m);
  return m;
}

export function removeMarker(movie: Movie, id: string): boolean {
  const n = movie.markers.length;
  movie.markers = movie.markers.filter((m) => m.id !== id);
  return movie.markers.length !== n;
}

// ---------------------------------------------------------------- effects

export const EFFECT_ORDER: EffectType[] = ['camera', 'fov', 'blur', 'focus', 'xray', 'hud', 'alive'];

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const vec3 = (v: unknown): v is Vec3 => Array.isArray(v) && v.length === 3 && v.every(num);

function validCameraKey(k: CameraKey): boolean {
  return !!k && typeof k === 'object' && typeof k.id === 'string' && num(k.time) && vec3(k.origin) && vec3(k.angles) && num(k.fov);
}

function validFovKey(k: FovKey): boolean {
  return !!k && typeof k === 'object' && typeof k.id === 'string' && num(k.time) && num(k.fov);
}

function validFocusKey(k: FocusKey): boolean {
  return !!k && typeof k === 'object' && typeof k.id === 'string' && num(k.time) && num(k.slot) && num(k.distance) && num(k.strength);
}

export function validEffect(e: HighlightEffect): boolean {
  if (!e || typeof e !== 'object' || typeof e.id !== 'string' || !(Number.isFinite(e.start) && Number.isFinite(e.end) && e.end > e.start)) return false;
  if (!(EFFECT_ORDER as string[]).includes(e.type)) return false;
  if (e.type === 'fov') return Array.isArray(e.keys) && e.keys.length > 0 && e.keys.every(validFovKey);
  if (e.type === 'focus') return Array.isArray(e.keys) && e.keys.length > 0 && e.keys.every(validFocusKey);
  if (e.type === 'blur') return num(e.shutter);
  if (e.type === 'camera') {
    // (a camera that was a path once still has its keys: they are copied and saved like the ones in use)
    if (e.keys !== undefined && !(Array.isArray(e.keys) && e.keys.every(validCameraKey))) return false;
    if (e.mode === 'path') return !!e.keys?.length;
    // an orbit or a follow camera: its settings are read through moveSettings, which mends them
    if (isMoveMode(e.mode) || e.mode === 'above') return num(e.slot) && (e.move === undefined || (!!e.move && typeof e.move === 'object' && !Array.isArray(e.move)));
    return e.mode === 'pov' || e.mode === 'victim';
  }
  return true;
}

/**
 * An effect from a file (saved edits, the edits next to a demo) as a copy that can be used, or null
 * when it cannot be. A bad key costs that key, not the effect, as long as one is left; the keys come
 * out in order. What is wrong with one effect never touches the others.
 */
export function readEffect(raw: unknown): HighlightEffect | null {
  if (!raw || typeof raw !== 'object') return null;
  const e = { ...raw } as HighlightEffect;
  if (e.type === 'fov') e.keys = Array.isArray(e.keys) ? e.keys.filter(validFovKey) : [];
  else if (e.type === 'focus') e.keys = Array.isArray(e.keys) ? e.keys.filter(validFocusKey) : [];
  else if (e.type === 'camera') {
    const keys = Array.isArray(e.keys) ? e.keys.filter(validCameraKey) : [];
    if (keys.length) e.keys = keys; else delete e.keys;
  }
  if (!validEffect(e)) return null;
  const copy = cloneEffect(e);
  if (isKeyed(copy)) fitKeys(copy);
  return copy;
}

/** A copy of an effect that shares nothing with it (the keys are copied too). */
export function cloneEffect<E extends HighlightEffect>(e: E): E {
  const out = { ...e };
  if (out.type === 'fov') out.keys = out.keys.map((k) => ({ ...k }));
  else if (out.type === 'focus') out.keys = out.keys.map((k) => ({ ...k }));
  else if (out.type === 'camera' && out.keys) out.keys = out.keys.map((k) => ({ ...k, origin: [...k.origin] as Vec3, angles: [...k.angles] as Vec3 }));
  if (out.type === 'camera' && out.move) out.move = { ...out.move };
  return out;
}

/** A still camera behind and above a player at demo time t (start of a camera path). */
export function cameraBehind(tl: DemoTimeline, slot: number, t: number): { origin: Vec3; angles: Vec3 } {
  const p = tl.playerAt(slot, t);
  if (!p) return { origin: [0, 0, 64], angles: [15, 0, 0] };
  const yaw = p.viewAngles[1];
  const r = (yaw * Math.PI) / 180;
  const fx = Math.cos(r), fy = Math.sin(r);
  return {
    origin: [round3(p.origin[0] - fx * 120), round3(p.origin[1] - fy * 120), round3(p.origin[2] + 60)],
    angles: [20, round3(yaw), 0],
  };
}

/** A camera pose (place, direction, field of view) as the fly camera gives it. */
export interface CameraPose { origin: Vec3; angles: Vec3; fov?: number }

export function cameraKey(time: number, pose: CameraPose): CameraKey {
  return {
    id: newId('ck-'),
    time: round3(time),
    origin: pose.origin.map(round3) as Vec3,
    angles: pose.angles.map(round3) as Vec3,
    fov: round3(clampFov(pose.fov ?? FOV_NORMAL)),
  };
}

export function fovKey(time: number, fov: number): FovKey {
  return { id: newId('fk-'), time: round3(time), fov: round3(clampFov(fov)) };
}

/** What a focus key is on: a player (slot above 0) or a fixed distance, and how much the rest blurs. */
export type FocusAimValues = Pick<FocusKey, 'slot' | 'distance' | 'strength'>;

export function focusKey(time: number, v: FocusAimValues): FocusKey {
  return {
    id: newId('ok-'),
    time: round3(time),
    slot: v.slot > 0 ? Math.round(v.slot) : 0,
    distance: Math.round(clampFocusDistance(v.distance)),
    strength: Math.round(clampStrength(v.strength) * 100) / 100,
  };
}

/** A new focus effect with one key: that focus over [start, end]. */
export function newFocus(start: number, end: number, key: FocusKey): EffectOf<'focus'> {
  const e: EffectOf<'focus'> = { id: newId('fx-'), start: round3(start), end: round3(Math.max(end, start + MIN_PIECE)), type: 'focus', keys: [key] };
  fitKeys(e);
  return e;
}

/**
 * What the focus of an effect is on at demo time t, as the values of a key: the target it is on
 * (during a pull, the one it is nearer to) and the strength there. A key put at t with these
 * changes as little as a key can.
 */
export function focusValuesAt(e: EffectOf<'focus'>, t: number): FocusAimValues {
  const state = makeFocusCurve(e.keys)?.at(t);
  if (!state) return { slot: 0, ...FOCUS_DEFAULTS };
  const aim = state.aims.reduce((a, b) => (b.weight > a.weight ? b : a));
  return { slot: aim.slot, distance: aim.distance, strength: state.strength };
}

/** A new camera path with one key: a still camera over [start, end]. */
export function newPath(slot: number, start: number, end: number, key: CameraKey): EffectOf<'camera'> & { mode: 'path'; keys: CameraKey[] } {
  const e = { id: newId('fx-'), start: round3(start), end: round3(Math.max(end, start + MIN_PIECE)), type: 'camera' as const, mode: 'path' as const, slot, keys: [key] };
  fitKeys(e);
  return e;
}

/** A new field of view effect with one key: that field of view over [start, end]. */
export function newFov(start: number, end: number, key: FovKey): EffectOf<'fov'> {
  const e: EffectOf<'fov'> = { id: newId('fx-'), start: round3(start), end: round3(Math.max(end, start + MIN_PIECE)), type: 'fov', keys: [key] };
  fitKeys(e);
  return e;
}

/** Field of view a new field of view effect zooms to, and the demo seconds it takes to get there. */
export const NEW_FOV = 60;
const NEW_FOV_EASE = 0.3;

/** A new effect of `type` over [start, end] of a clip, with its starting settings. */
export function makeEffect(type: EffectType, h: Highlight, start: number, end: number, tl: DemoTimeline | null,
  freeCam?: CameraPose | null): HighlightEffect {
  const base = { id: newId('fx-'), start: round3(start), end: round3(Math.max(end, start + MIN_PIECE)) };
  switch (type) {
    case 'xray': return { ...base, type, strength: 1, look: 'steady' };
    case 'fov': {
      // in, hold, out: four keys the user can pull about
      const ease = Math.min(NEW_FOV_EASE, (base.end - base.start) / 3);
      // (marked while the demo stands still: there is no time for that, and the picture is zoomed in as long as it stands)
      const keys = base.end - base.start <= MIN_PIECE + 1e-6 ? [fovKey(base.start, NEW_FOV)] : [
        fovKey(base.start, FOV_NORMAL), fovKey(base.start + ease, NEW_FOV), fovKey(base.end - ease, NEW_FOV), fovKey(base.end, FOV_NORMAL),
      ];
      return { ...base, type, keys };
    }
    case 'hud': return { ...base, type, hud: false, killFeed: false, crosshair: false };
    case 'blur': return { ...base, type, shutter: SHUTTER_DEFAULT };
    case 'alive': return { ...base, type };
    case 'focus': {
      // on the player killed first in the range, else on the last one killed before it; without
      // a kill at a fixed distance
      const inRange = h.kills.find((k) => k.time >= start && k.time <= end + 0.5);
      const victim = inRange?.victim ?? [...h.kills].reverse().find((k) => k.time < start)?.victim ?? 0;
      return { ...base, type, keys: [focusKey(base.start, { slot: victim, ...FOCUS_DEFAULTS })] };
    }
    case 'camera': {
      // the victim of the first kill in the range, else the last victim before it
      const inRange = h.kills.find((k) => k.time >= start && k.time <= end + 0.5);
      const victim = inRange?.victim ?? h.kills[h.kills.length - 1]?.victim;
      if (victim) return { ...base, type, mode: 'victim', slot: victim };
      const pose = freeCam ?? (tl ? cameraBehind(tl, h.slot, start) : { origin: [0, 0, 64] as Vec3, angles: [15, 0, 0] as Vec3 });
      return { ...base, type, mode: 'path', slot: h.slot, keys: [cameraKey(base.start, pose)] };
    }
  }
}

// ---------------------------------------------------------------- orbit and follow cameras

/** A new victim's view starts `lead` seconds before the kill and ends `tail` seconds after it. */
export const VICTIM_VIEW = { lead: 2, tail: 0.3 };

/** A new orbit or follow camera on `slot` over [start, end], with the settings a move starts with. */
export function newMove(mode: MoveMode, slot: number, start: number, end: number): EffectOf<'camera'> {
  const d = MOVE_DEFAULTS[mode];
  // a follow camera has nothing to turn: it keeps only what it uses
  const move = mode === 'orbit' ? { ...d } : { distance: d.distance, height: d.height };
  return { id: newId('fx-'), start: round3(start), end: round3(Math.max(end, start + MIN_PIECE)), type: 'camera', mode, slot, move };
}

/** The effect is an orbit or a follow camera. */
export function isMove(e: HighlightEffect | null | undefined): e is EffectOf<'camera'> & { mode: MoveMode } {
  return !!e && e.type === 'camera' && isMoveMode(e.mode);
}

/**
 * Turn an orbit or a follow camera into a camera path, in place: a key wherever bakeMove puts one,
 * with the camera the move has at that moment (walls and all), so the path starts out as the same
 * flight and can then be changed key by key. False when the demo knows nothing of the player.
 */
export function moveToPath(e: HighlightEffect, world: MoveWorld): e is EffectOf<'camera'> & { mode: 'path'; keys: CameraKey[] } {
  const spec = isMove(e) ? moveSpec(e) : null;
  if (!isMove(e) || !spec) return false;
  const keys = bakeMove(world, spec).map((k) => cameraKey(k.time, k));
  if (!keys.length) return false;
  const path = e as EffectOf<'camera'>;
  path.mode = 'path';
  path.keys = keys;
  delete path.move;
  if (isKeyed(path)) fitKeys(path);
  return true;
}

// ---------------------------------------------------------------- keys of camera paths, field of view and focus effects

/** The effect has keys in use: a field of view effect, a focus effect, or a camera effect that is
 *  a path. */
export function isKeyed(e: HighlightEffect | null | undefined): e is KeyedEffect {
  return !!e && (e.type === 'fov' || e.type === 'focus' || (e.type === 'camera' && e.mode === 'path' && Array.isArray(e.keys)));
}

export function isFocus(e: HighlightEffect | null | undefined): e is EffectOf<'focus'> {
  return !!e && e.type === 'focus';
}

export function isPath(e: HighlightEffect | null | undefined): e is EffectOf<'camera'> & { mode: 'path'; keys: CameraKey[] } {
  return !!e && e.type === 'camera' && e.mode === 'path' && Array.isArray(e.keys);
}

/** The keys of an effect in time order ([] for an effect without keys). */
export function keysOf(e: HighlightEffect | null | undefined): EffectKey[] {
  return isKeyed(e) ? e.keys : [];
}

/**
 * Put a keyed effect in order after its keys changed: the keys by time, and its span. With two or
 * more keys the span runs from the first key to the last; with one key the span stays and the key
 * is kept inside it.
 *
 * A focus effect is different: it keeps the span it was given, with its keys inside, and holds its
 * first key from the start and its last key to the end (so "on this player, then pull to that
 * one" takes two keys, not four). Its span only grows, to take in a key put outside it.
 */
export function fitKeys(e: KeyedEffect): void {
  const keys: EffectKey[] = e.keys;
  keys.sort((a, b) => a.time - b.time);
  if (e.type === 'focus') {
    if (!keys.length) return;
    e.start = Math.min(e.start, keys[0].time);
    e.end = round3(Math.max(e.end, keys[keys.length - 1].time, e.start + MIN_KEY_GAP));
    return;
  }
  if (keys.length >= 2) {
    e.start = keys[0].time;
    e.end = round3(Math.max(keys[keys.length - 1].time, e.start + MIN_KEY_GAP));
  } else if (keys.length === 1) {
    keys[0].time = round3(Math.min(e.end, Math.max(e.start, keys[0].time)));
  }
}

/** The key of `keys` at demo time t (within MIN_KEY_GAP), the nearest when two are that close. */
function nearKey<K extends { time: number }>(keys: K[], t: number): K | null {
  let best: K | null = null;
  for (const k of keys) {
    const d = Math.abs(k.time - t);
    if (d < MIN_KEY_GAP && (!best || d < Math.abs(best.time - t))) best = k;
  }
  return best;
}

/** Demo seconds a focus effect is made longer by for a new key outside it. */
const FOCUS_REACH = 1;

/**
 * A new key at demo time t belongs to this effect of an item: t is inside it, or the effect goes on until
 * there. A zoom that is back at the normal view has ended there, and so has a camera path when another
 * camera comes before t; what is put after them is something new.
 */
export function keyReaches(item: Pick<MovieItem, 'effects'>, e: KeyedEffect, t: number): boolean {
  if (t >= e.start && t <= e.end) return true;
  const after = t > e.end, keys = keysOf(e), edge = after ? keys[keys.length - 1] : keys[0];
  if (!edge) return true;
  if (e.type === 'fov') return (edge as FovKey).fov !== FOV_NORMAL;
  if (e.type === 'focus') return (after ? t - e.end : e.start - t) <= FOCUS_REACH;
  return !item.effects.some((x) => x.type === 'camera' && x !== e && (after ? x.start >= e.end - 0.01 && x.start < t : x.end <= e.start + 0.01 && x.end > t));
}

/** The key of an effect at demo time t: the one the playhead is on. */
export function keyAt(e: KeyedEffect, t: number): EffectKey | null {
  return nearKey<EffectKey>(e.keys, t);
}

/**
 * Put a camera key at demo time t of a path: a key already there is replaced (it keeps its id and
 * its time), else a new one goes in. Returns the key.
 */
export function putCameraKey(e: EffectOf<'camera'> & { keys: CameraKey[] }, t: number, pose: CameraPose): CameraKey {
  const made = cameraKey(t, pose);
  const old = nearKey(e.keys, made.time);
  if (old) {
    old.origin = made.origin;
    old.angles = made.angles;
    old.fov = made.fov;
    return old;
  }
  e.keys.push(made);
  if (isKeyed(e)) fitKeys(e);
  return made;
}

/** Put a field of view key at demo time t: a key already there gets the value, else a new one. */
export function putFovKey(e: EffectOf<'fov'>, t: number, fov: number): FovKey {
  const made = fovKey(t, fov);
  const old = nearKey(e.keys, made.time);
  if (old) {
    old.fov = made.fov;
    return old;
  }
  e.keys.push(made);
  fitKeys(e);
  return made;
}

/** Put a focus key at demo time t: a key already there gets the values, else a new one. */
export function putFocusKey(e: EffectOf<'focus'>, t: number, v: FocusAimValues): FocusKey {
  const made = focusKey(t, v);
  const old = nearKey(e.keys, made.time);
  if (old) {
    old.slot = made.slot;
    old.distance = made.distance;
    old.strength = made.strength;
    return old;
  }
  e.keys.push(made);
  fitKeys(e);
  return made;
}

/**
 * Move a key to demo time t. It cannot pass its neighbours (MIN_KEY_GAP stays between them) and
 * stays inside [min, max]. Returns whether it moved.
 */
export function moveKey(e: KeyedEffect, keyId: string, t: number, min: number, max: number): boolean {
  const keys: EffectKey[] = e.keys;
  const i = keys.findIndex((k) => k.id === keyId);
  if (i < 0) return false;
  // a single key holds over the effect's span and stays inside it; so does every key of a focus
  // effect
  const inside = keys.length === 1 || e.type === 'focus';
  const lo = Math.max(min, i > 0 ? keys[i - 1].time + MIN_KEY_GAP : inside ? e.start : -Infinity);
  const hi = Math.min(max, i + 1 < keys.length ? keys[i + 1].time - MIN_KEY_GAP : inside ? e.end : Infinity);
  if (hi < lo) return false;
  const to = round3(Math.min(hi, Math.max(lo, t)));
  if (to === keys[i].time) return false;
  keys[i].time = to;
  fitKeys(e);
  return true;
}

/** Take a key out. Returns false when the effect has no such key. An effect left without keys
 *  has nothing to show: the caller removes it. */
export function removeKey(e: KeyedEffect, keyId: string): boolean {
  const keys: EffectKey[] = e.keys;
  const i = keys.findIndex((k) => k.id === keyId);
  if (i < 0) return false;
  // down to one key: it holds over the span the keys had
  keys.splice(i, 1);
  if (keys.length >= 2) fitKeys(e);
  return true;
}

/** Shift an effect in time by `by` seconds, keys and all. */
export function shiftEffect<E extends HighlightEffect>(e: E, by: number): E {
  const out = cloneEffect(e);
  out.start = round3(e.start + by);
  out.end = round3(e.end + by);
  for (const k of keysOf(out)) k.time = round3(k.time + by);
  return out;
}

/** Move an effect to start at `start` keeping its length, inside [min, max]. Keys move with it. */
export function moveEffect(e: HighlightEffect, start: number, min: number, max: number): void {
  const len = e.end - e.start;
  const a = round3(Math.min(Math.max(start, min), max - len));
  const by = a - e.start;
  e.start = a;
  e.end = round3(a + len);
  for (const k of keysOf(e)) k.time = round3(k.time + by);
  if (isKeyed(e)) fitKeys(e);
}

/**
 * Change one edge of an effect, keeping at least MIN_PIECE. The edge of a path or a field of view
 * effect with two or more keys is its first or last key: that key moves, as far as its neighbour.
 * The edge of a focus effect moves by itself and stops at the effect's first or last key.
 */
export function resizeEffect(e: HighlightEffect, edge: 'start' | 'end', t: number, min: number, max: number): void {
  if (isKeyed(e) && e.type !== 'focus' && e.keys.length >= 2) {
    const k = edge === 'start' ? e.keys[0] : e.keys[e.keys.length - 1];
    moveKey(e, k.id, t, min, max);
    return;
  }
  const focus = isFocus(e) && e.keys.length ? e.keys : null;
  if (edge === 'start') e.start = round3(Math.min(Math.max(t, min), e.end - MIN_PIECE, focus ? focus[0].time : Infinity));
  else e.end = round3(Math.max(Math.min(t, max), e.start + MIN_PIECE, focus ? focus[focus.length - 1].time : -Infinity));
  if (isKeyed(e)) fitKeys(e);
}

export function removeEffect(it: MovieItem, id: string): boolean {
  const n = it.effects.length;
  it.effects = it.effects.filter((e) => e.id !== id);
  return it.effects.length !== n;
}

export function fmtFov(fov: number): string {
  return String(Math.round(fov * 10) / 10);
}

/** What a focus key is on: the player's name, or "400 units". */
export function focusAimText(k: Pick<FocusKey, 'slot' | 'distance'>, playerName: (slot: number) => string): string {
  return k.slot > 0 ? playerName(k.slot) : `${Math.round(k.distance)} units`;
}

export function fmtSpeed(s: number): string {
  return `${s.toFixed(2).replace(/\.?0+$/, '')}x`;
}

// ---------------------------------------------------------------- render jobs

/** The render clip of one movie item. */
export function renderClipOf(it: Pick<MovieItem, 'id' | 'start' | 'end' | 'effects' | 'speed'>, h: Highlight, transition: StitchTransition): RenderClip {
  return {
    id: it.id,
    highlightId: h.id,
    slot: h.slot,
    demoStart: it.start,
    demoEnd: it.end,
    killTimes: h.kills.map((k) => k.time),
    effects: it.effects.map(cloneEffect),
    ...(it.speed && (it.speed.points.length || it.speed.holds?.length) ? { speed: cloneSpeedLine(it.speed) } : {}),
    transitionIn: { type: transition, duration: TRANSITION_SECONDS[transition] },
  };
}

/**
 * The render job of items in this order. Items whose clip is gone are left out. `clipOf` finds an
 * item's highlight.
 */
export function jobForItems(items: MovieItem[], clipOf: (clipId: string) => Highlight | null, output: RenderJob['output'],
  demoPath: string, name: string): RenderJob {
  const clips: RenderClip[] = [];
  for (const it of items) {
    const h = clipOf(it.clipId);
    if (!h || !(it.end > it.start)) continue;
    clips.push(renderClipOf(it, h, clips.length ? it.transitionIn : 'cut'));
  }
  return { name, demoPath, clips, output: { ...output } };
}

/** The render job of one clip by itself: its rough cut raw without the waiting in it, or the pieces of its edit with
 *  the transitions between them (the first one has nothing before it to come in from). */
export function jobForClip(h: Highlight, items: readonly DraftItem[] | null, output: RenderJob['output'], demoPath: string): RenderJob {
  const parts: readonly DraftItem[] = items?.length ? items : partsOf(h).map((p) => ({ ...p, effects: [] }));
  return {
    name: highlightName(h),
    demoPath,
    clips: parts.map((p, i) => renderClipOf({ ...p, id: `${h.id}#${i}` }, h, i > 0 ? p.transitionIn ?? 'cut' : 'cut')),
    output: { ...output },
  };
}
