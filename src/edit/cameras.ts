// What can be done to the cameras of a clip, for the side panel's pictures and buttons and for the keys
// (N, 1 to 6): every way to do it ends here. How a clip's cameras are stored is in shots.ts.
import { isMoveMode } from '../clips/moves.ts';
import type { PlannedPiece } from '../clips/plan.ts';
import { outputLength } from '../clips/speed.ts';
import { cameraKey, cloneEffect, newId, newMove, newPath, trimItem } from '../highlights/edit.ts';
import type { Project } from '../highlights/project.ts';
import type { CameraMode, Highlight, HighlightKill, MovieItem } from '../highlights/types.ts';
import type { DemoTimeline } from '../contract/types.ts';
import { cameraBehind, copyToKill, killsIn } from './rows.ts';
import { canCut, changeShot, cutOff, cutShot, edgeRange, fitShot, flights, isAgain, isEyes, joinShot, layShot, moveCut, moveEdge, ownEffect, SHOT_MIN, shotIndexAt, shotsOf, type CameraEffect, type Lasting, type Shot } from './shots.ts';

/** The cameras to choose from, in the order of the pictures and of the keys 1 to 6. */
export const CAMERAS: readonly CameraMode[] = ['pov', 'victim', 'follow', 'orbit', 'path', 'above'];

/** Seconds of video in which the map from above comes down to the player at its end. */
export const DOWN_SECONDS = 0.9;

/** A clip on the timeline, the playhead in it, its cameras, and the one that is on there. */
export interface CameraNow { item: MovieItem; clip: Highlight; t: number; shots: Shot[]; i: number; shot: Shot }

/** The camera at the playhead: of the clip the keys work on, or of `item` at demo time `when` (else where the
 *  playhead is in it, else its start). On a border it is the picked one: at the last key of a path the picture is the
 *  next camera's already. */
export function cameraNow(p: Project, item?: MovieItem | null, when?: number): CameraNow | null {
  const it = item ?? p.here()?.item ?? null, clip = p.clipOf(it);
  if (!it || !clip) return null;
  const t = when ?? p.timeIn(it.id) ?? it.start, shots = shotsOf(it), picked = p.selectedEffect();
  let i = shotIndexAt(shots, t);
  if (picked?.item === it && shots[i].effect !== picked.effect) {
    const own = shots.findIndex((s) => s.effect === picked.effect && t >= s.start - 0.0005 && t <= s.end + 0.02);
    if (own >= 0) i = own;
  }
  return { item: it, clip, t, shots, i, shot: shots[i] };
}

/** What a camera was before another picture was clicked, by where it is: a path flown by hand or an orbit set up
 *  with care is there again when its picture is clicked again. */
const before = new WeakMap<Project, Map<string, { e: CameraEffect; then: string }>>();
const spot = (item: MovieItem, s: Shot, mode: CameraMode): string => `${item.id}|${s.start.toFixed(2)}|${mode}`;
const asIs = (e: CameraEffect | null): string => JSON.stringify(e ? { ...e, id: '' } : null);

/** The kill a camera is about: the one it shows (of several the one nearest to demo time t, else the first), else the
 *  next one after it (after a flight out of the eyes the one before it), else the clip's last. */
export function killOf(clip: Highlight, s: Shot, t?: number): HighlightKill | null {
  const all = clip.kills.filter((k) => k.time >= s.start && k.time < s.end), before = [...clip.kills].reverse().find((k) => k.time < s.start);
  if (all.length) return t === undefined ? all[0] : all.reduce((a, b) => (Math.abs(b.time - t) < Math.abs(a.time - t) ? b : a));
  if (flights(s).out && before) return before;
  return clip.kills.find((k) => k.time >= s.end) ?? before ?? null;
}

// ------------------------------------------------------------ how long a camera lasts

/** The lengths to choose from for a camera that is added from the menu, in seconds of video. 0: as long as suits it. */
export const NEW_LENGTHS: readonly number[] = [0, 1, 2, 3, 4, 6];
const NEW_LENGTH_KEY = 'kzds.edit.camera.length';

export function newLength(): number {
  try { const n = Number(localStorage.getItem(NEW_LENGTH_KEY)); return NEW_LENGTHS.includes(n) ? n : 0; } catch { return 0; }
}

export function setNewLength(n: number): void {
  try { localStorage.setItem(NEW_LENGTH_KEY, String(n)); } catch { /* storage off */ }
}

/** The still picture that is on the screen so many seconds into a clip, or that begins or ends there: all of this is one moment of the demo. */
const stillAt = (piece: PlannedPiece, out: number): PlannedPiece['segments'][number] | undefined => piece.segments.find((g) => g.hold && out > g.outStart - 1e-4 && out < g.outEnd + 1e-4);
const middle = (g: { outStart: number; outEnd: number }): number => (g.outStart + g.outEnd) / 2;
/** So far from a still picture a camera begins or ends beside it (demo seconds): a cut can be that near to another one. */
const BESIDE = 0.005;
/** Less of the clip's own first person beside a camera is not worth a cut (seconds of video). */
const LEAST_REST = 0.15;
/** The moment right before or right after a still picture. It is one moment of the demo, so one camera has all of it. */
const beside = (piece: PlannedPiece, g: { demoStart: number }, after: boolean): number =>
  after ? Math.min(piece.clip.demoEnd, g.demoStart + BESIDE) : Math.max(piece.clip.demoStart, g.demoStart - BESIDE);

/** Where a camera begins or ends in a clip that is to last so many seconds of video. Where that is in a still picture, it has the
 *  picture when more than half of it would be in its time, or when it would last less than half as long as it should without it. */
export function lasting(p: Project, item: MovieItem, seconds: number): Lasting {
  const piece = p.pieceOf(item.id);
  if (!piece) return { start: (end) => end - seconds, end: (start) => start + seconds, long: (from, to) => to - from };
  return {
    start: (end) => {
      const to = piece.outAt(end), out = Math.max(0, to - seconds), g = stillAt(piece, out);
      return g ? beside(piece, g, out > middle(g) && to - g.outEnd >= seconds / 2) : piece.demoAt(out);
    },
    end: (start) => {
      const from = piece.outAt(start), out = from + seconds, g = stillAt(piece, out);
      return g ? beside(piece, g, out > middle(g) || g.outStart - from < seconds / 2) : piece.demoAt(out);
    },
    long: (from, to) => piece.outAt(to) - piece.outAt(from),
  };
}

type Edge = 'start' | 'end';
/** The end that moves when a camera gets longer or shorter, by its id, once that is known. */
const moving = new WeakMap<Project, Map<string, Edge>>();
function movesAt(p: Project, e: CameraEffect, edge: Edge): void { moving.set(p, (moving.get(p) ?? new Map<string, Edge>()).set(e.id, edge)); }

/** Seconds from the end of a camera to a kill that it leads up to. */
const LEADS_TO = 1.2;

/** A camera that leads up to a kill ends where it does and begins earlier or later. Any other begins where it does. It
 *  stays so for a camera whose length was changed before. */
function edgeOf(p: Project, { shot, shots, i, clip }: CameraNow): Edge {
  const e = shot.effect, last = i === shots.length - 1;
  if (!e) return last && i > 0 ? 'start' : 'end';
  const known = moving.get(p)?.get(e.id);
  if (known) return known;
  if (isEyes(shot, clip.slot) || e.mode === 'above' || flights(shot).out) return 'end';
  return flights(shot).in || clip.kills.some((k) => Math.abs(k.time - shot.end) <= LEADS_TO) ? 'start' : 'end';
}

/** How long a camera lasts, and the shortest and the longest it can, in seconds of video. `edge`: the end of it that moves. `again`: it is
 *  a kill that is shown once more, which gets longer or shorter itself. */
export interface CameraLength { now: number; min: number; max: number; edge: Edge; again: boolean }

/** The shortest camera to choose (seconds of video), and how long before its kill it begins at the latest (demo seconds). */
const SHORTEST = 0.3, KEEPS = 0.15;

/** How many seconds of video a camera is on. */
export function secondsOf(p: Project, c: CameraNow): number { return p.outOf(c.item.id, c.shot.end) - p.outOf(c.item.id, c.shot.start); }

/** Null for a clip that is its player's own first person from its start to its end. */
export function cameraLength(p: Project, c: CameraNow): CameraLength | null {
  const { item, clip, shot, shots, i } = c, piece = p.pieceOf(item.id);
  if (!piece || (shots.length < 2 && !shot.effect)) return null;
  const limits = (now: number, min: number, max: number): Pick<CameraLength, 'now' | 'min' | 'max'> => ({ now, min: Math.min(now, Math.max(SHORTEST, min)), max: Math.max(now, max) });
  // (what begins later still shows the kill it leads up to)
  const kept = clip.kills.find((k) => k.time >= shot.start && k.time < shot.end && shot.end - k.time <= LEADS_TO)?.time ?? Infinity;
  if (shots.length < 2 && isAgain(p.items(), item)) {
    const long = (from: number): number => outputLength(item.speed, from, item.end);
    return { ...limits(long(item.start), long(Math.min(kept, item.end) - KEEPS), long(earliest(p, c))), edge: 'start', again: true };
  }
  const out = (t: number): number => piece.outAt(Math.min(item.end, Math.max(item.start, t))), from = out(shot.start), to = out(shot.end), edge = edgeOf(p, c);
  const end = edgeRange(item, i, 'end'), start = edgeRange(item, i, 'start');
  // (with no more room after it the last camera begins earlier)
  const longest = edge === 'start' || i === shots.length - 1 ? to - out(start.start) : out(end.end) - from;
  return { ...limits(to - from, edge === 'start' ? to - out(Math.min(start.end, kept - KEEPS)) : out(end.start) - from, longest), edge, again: false };
}

/** A kill that is shown once more begins with its clip at the earliest. */
function earliest(p: Project, { item, clip }: CameraNow): number { return Math.min(item.start, Math.max(p.limits().min, clip.start)); }

/** The cameras as they were before the first of several changes of one length, and the clip as the last one left it. */
interface Changed { c: CameraNow; l: CameraLength; i: number; id: string | null; left: string }
const changed = new WeakMap<Project, Changed>();
const copyOf = (it: MovieItem): MovieItem => ({ ...it, effects: it.effects.map(cloneEffect) });
const asLeft = (it: MovieItem): string => JSON.stringify([it.start, it.end, it.effects, it.speed]);

/**
 * Change how long the camera lasts: the returned function makes it so many seconds of video long, as near to that as there is
 * room. Every call starts from the cameras as they were before the first of several such changes, for as long as nothing else is
 * done to the clip: a slider or the arrow keys can go to the shortest and back, and nothing is lost. `step`: an arrow key did it.
 */
export function lengthChange(p: Project, c: CameraNow): ((seconds: number, step?: boolean) => void) | null {
  const l = cameraLength(p, c), id = c.item.id;
  if (!l) return null;
  const last = changed.get(p), goesOn = last?.c.item.id === id && last.i === c.i && last.id === (c.shot.effect?.id ?? null) && last.left === asLeft(c.item);
  const from = goesOn ? last : { c: { ...c, item: copyOf(c.item) }, l }, playhead = p.timeIn(id) ?? c.t;
  return (seconds, step) => {
    const item = p.item(id), want = Math.min(l.max, Math.max(l.min, seconds)), now = step ? l.now : null;
    if (!item || p.exporting) return;
    let { c: was, l: of } = from, e = fitLength(p, item, was, of, want, now), shots = shotsOf(item);
    const mine = (): number => (shots[was.i]?.effect === e ? was.i : shots.findIndex((x) => x.effect === e));
    // (where the clip's own first person beside it is gone, there can be more room in the camera after that)
    for (let n = 0; n < 3 && !of.again && want > of.max + 1e-3 && shots[mine()]; n++) {
      const next = { ...was, item, shots, i: mine(), shot: shots[mine()] }, more = cameraLength(p, next);
      if (!more || more.max <= of.max + 1e-3) break;
      e = fitLength(p, item, was = { ...next, item: copyOf(item) }, of = more, want, now);
      shots = shotsOf(item);
    }
    p.sel = e ? { kind: 'effect', item: id, id: e.id, by: 'panel' } : { kind: 'item', id, by: 'panel' };
    // the playhead stays in the camera: its settings are the ones on screen
    const on = shots[mine()] ?? shots[0], time = p.timeIn(id), at = playhead < on.start ? on.start + 0.01 : playhead > on.end - 0.01 ? on.end - 0.02 : playhead;
    // (at once: a camera does not change the times of the movie, and the next step of a slider can come before the picture does. A
    // kill that is shown once more does change them)
    if (!l.again && (time === null || Math.abs(time - at) > 0.005)) p.seekOut(p.outOf(id, at));
    p.changed();
    if (l.again) p.seekItem(id, at);
    changed.set(p, { ...from, i: shots.indexOf(on), id: e?.id ?? null, left: asLeft(item) });
  };
}

/** Between `short` and `whole` there is no length that can be. It is the whole one when that is nearer to what somebody wants, or when the
 *  short one is too short. An arrow key goes from one of them (`now`) to the other, else it could not get past. */
function isWhole(want: number, short: number, whole: number, least: number, now: number | null): boolean {
  if (short < least - 1e-6) return true;
  if (now !== null && Math.abs(now - short) < 0.06) return want > now;
  if (now !== null && Math.abs(now - whole) < 0.06) return want > now - 1e-6;
  return want > (short + whole) / 2;
}

/** Make a clip what it was when `c` was looked at, with the camera of `c` so many seconds long. `now`: how long it is at the moment, when
 *  an arrow key changes it. */
function fitLength(p: Project, item: MovieItem, c: CameraNow, l: CameraLength, seconds: number, now: number | null): CameraEffect | null {
  const { i, shot, shots } = c, { start, end, speed } = c.item, want = Math.min(l.max, Math.max(l.min, seconds)), piece = p.pieceOf(item.id);
  Object.assign(item, { start, end, effects: c.item.effects.map(cloneEffect) });
  // (as long as it was: nothing is to be done, and nothing moves by a hair)
  if (Math.abs(want - l.now) < 1e-3) return shotsOf(item)[i]?.effect ?? null;
  if (l.again) {
    // (the speed of a repeat can have been changed as well: where it has to begin is found by trying)
    const long = (t: number): number => outputLength(speed, t, end), first = earliest(p, c);
    let a = first, b = end;
    for (let n = 0; n < 40; n++) { const mid = (a + b) / 2; if (long(mid) > want) a = mid; else b = mid; }
    const still = speed?.holds?.find((h) => h.time < end && Math.abs(h.time - b) < BESIDE);
    if (still) b = isWhole(want, long(still.time + BESIDE), long(still.time), l.min, now) ? still.time : still.time + BESIDE;
    // (of a repeat that was trimmed its camera is what is seen of it)
    ownEffect(item, shotsOf(item)[0], p.world);
    trimItem(item, 'start', b, first, end);
    fitShot(item, { start, end });
    return shotsOf(item)[0].effect;
  }
  if (!piece) return null;
  const edge = l.edge === 'end' && i === shots.length - 1 && want > l.now ? 'start' : l.edge, late = edge === 'end', stays = piece.outAt(late ? shot.start : shot.end);
  const out = (length: number): number => (late ? stays + length : stays - length), long = (t: number): number => Math.abs(piece.outAt(t) - stays);
  const still = stillAt(piece, out(want)), next = shots[late ? i + 1 : i - 1];
  let t = piece.demoAt(out(want));
  if (still) {
    const [short, whole] = [still.outStart, still.outEnd].map((x) => Math.abs(x - stays)).sort((x, y) => x - y);
    t = beside(piece, still, late === isWhole(want, short, whole, l.min, now));
  }
  if (!next?.effect) {
    // (the clip's own first person beside it, or the end of the clip: enough of the first person to be seen stays there, or nothing)
    const far = next ? (late ? next.end : next.start) : shot[edge], near = far + (late ? -SHOT_MIN : SHOT_MIN), whole = long(far), short = Math.min(whole - LEAST_REST, long(near));
    if (want > short) t = isWhole(want, short, whole, l.min, now) ? far : short < long(near) ? piece.demoAt(out(short)) : near;
  }
  const e = moveEdge(item, i, edge, t, p.world);
  // (how long the way down takes goes by the speed of the clip there)
  if (e?.mode === 'above' && e.move?.flyIn) e.move.flyIn = Math.min(wayDown(p, item, e.end), (e.end - e.start) / 2);
  if (e) movesAt(p, e, l.edge);
  return e;
}

/** A new camera can start here: a range is marked, or there is room at the playhead. */
export function canAddCamera(p: Project, item?: MovieItem | null): boolean {
  if (p.exporting) return false;
  if (p.marked().length) return true;
  const c = cameraNow(p, item);
  return !!c && p.timeIn(c.item.id) !== null && canCut(c.item, c.t);
}

/** N: from the playhead on the clip has a camera of its own (the same picture until another one is
 *  picked). With a marked range it is on that range, in every clip the range reaches. `done` false: more
 *  follows that is the same step to undo. `seconds`: for so much video, after that what was there goes on. */
export function addCamera(p: Project, done = true, seconds = 0): boolean {
  if (p.exporting) return false;
  const marked = p.marked();
  let made: { item: MovieItem; e: CameraEffect } | null = null;
  if (marked.length) {
    for (const { item, start, end } of marked) {
      const clip = p.clipOf(item);
      if (!clip) continue;
      const e: CameraEffect = { id: newId('fx-'), type: 'camera', mode: 'pov', slot: clip.slot, start, end };
      layShot(item, e);
      made ??= { item, e };
    }
  } else {
    const c = cameraNow(p), e = c ? cutShot(c.item, c.clip.slot, c.t, p.world) : null;
    if (c && e) {
      made = { item: c.item, e };
      const so = lasting(p, c.item, seconds), end = seconds ? Math.max(so.end(e.start), e.start + SHOT_MIN) : e.end;
      if (end < e.end - BESIDE && so.long(end, e.end) > LEAST_REST) cutOff(e, 'end', end, p.world);
      movesAt(p, e, 'end');
    }
  }
  if (!made) return false;
  p.openRow = 'camera';
  p.sel = { kind: 'effect', item: made.item.id, id: made.e.id, by: 'panel' };
  p.changed();
  if (done) p.commit();
  if (marked.length) p.seekItem(made.item.id, made.e.start + 0.01);
  return true;
}

/** The demo seconds the way down takes at the end of a camera from above, as fast as the clip plays there. */
export function wayDown(p: Project, item: MovieItem, end: number): number {
  const piece = p.pieceOf(item.id), from = piece ? piece.demoAt(Math.max(0, piece.outAt(Math.min(end, item.end)) - DOWN_SECONDS)) : end - DOWN_SECONDS;
  return Math.max(0.1, Math.round((end - from) * 100) / 100);
}

/** What comes after a camera is the first person of this player: the map from above can come down into their eyes. */
export function eyesAfter(c: Pick<CameraNow, 'shots' | 'i' | 'clip'>, slot: number): boolean {
  const next = c.shots[c.i + 1];
  return isEyes(next, slot) && (slot === c.clip.slot || !!next?.effect);
}

/** Give the camera on screen another mode, or another player to look through or at. */
export function setCamera(p: Project, tl: DemoTimeline | null, mode: CameraMode, o: { item?: MovieItem | null; slot?: number; when?: number } = {}): boolean {
  const c = cameraNow(p, o.item, o.when);
  if (!c || !tl || p.exporting) return false;
  const { item, clip, shot } = c, e = shot.effect, now: CameraMode = e?.mode ?? 'pov', { start, end } = shot;
  p.openRow = 'camera';
  p.sel = e ? { kind: 'effect', item: item.id, id: e.id, by: 'panel' } : { kind: 'item', id: item.id, by: 'panel' };
  if (mode === now && (o.slot === undefined || o.slot === (e?.slot ?? clip.slot)) && (mode !== 'pov' || o.slot !== undefined || isEyes(shot, clip.slot))) { p.emit(); return false; }
  const memory = before.get(p) ?? new Map<string, { e: CameraEffect; then: string }>(), old = memory.get(spot(item, shot, mode))?.e ?? null;
  before.set(p, memory);
  // (an orbit or a follow camera nobody changed since it took the place of a path: that path is meant, not its own)
  const untouched = mode === 'path' && !!old && memory.get(spot(item, shot, 'path'))!.then === asIs(e);
  let made: CameraEffect | null;
  if (mode === 'pov') made = o.slot === undefined || o.slot === clip.slot ? null : { id: newId('fx-'), type: 'camera', mode, slot: o.slot, start, end };
  else if (mode === 'victim') {
    const slot = o.slot ?? old?.slot ?? killOf(clip, shot, c.t)?.victim;
    if (!slot) { p.emit(); return false; }
    made = { id: newId('fx-'), type: 'camera', mode, slot, start, end };
  } else if (mode === 'above') {
    const slot = o.slot ?? old?.slot ?? clip.slot, down = eyesAfter(c, slot) && (now !== mode || !!e?.move?.flyIn);
    made = { id: newId('fx-'), type: 'camera', mode, slot, start, end, ...(down ? { move: { flyIn: Math.min(wayDown(p, item, end), (end - start) / 2) } } : {}) };
  } else if (isMoveMode(mode)) {
    // from one to the other the player stays, and so does a flight
    const move = e && isMoveMode(e.mode) ? e : null;
    made = newMove(mode, o.slot ?? move?.slot ?? old?.slot ?? clip.slot, start, end);
    if (move && now === mode) made.move = { ...move.move };
    else {
      if (old?.move) made.move = { ...old.move, ...(move ? { flyIn: undefined, flyOut: undefined } : {}) };
      for (const k of ['flyIn', 'flyOut'] as const) if (move?.move?.[k]) made.move = { ...made.move, [k]: move.move[k] };
      for (const k of ['flyIn', 'flyOut'] as const) if (made.move && made.move[k] === undefined) delete made.move[k];
    }
  } else if (old?.keys?.length && (untouched || !e || !isMoveMode(e.mode))) made = { ...cloneEffect(old), id: newId('fx-') };
  else if (e && isMoveMode(e.mode)) {
    // (only what is seen of it here becomes keys)
    made = { ...cloneEffect(e), id: newId('fx-') };
    if (made.end > end) cutOff(made, 'end', end, p.world);
    if (made.start < start) cutOff(made, 'start', start, p.world);
  } else made = newPath(clip.slot, start, end, cameraKey(start, p.flyPose() ?? cameraBehind(tl, clip.slot, start)));
  // the fly camera is for the keys of a path: with another camera the view shows the movie again
  if (mode !== 'path') p.setFly(false);
  const was = e ? cloneEffect(e) : null, on = changeShot(item, shot, made, clip.slot);
  if (was && now !== mode) memory.set(spot(item, shot, now), { e: was, then: asIs(on) });
  p.sel = on ? { kind: 'effect', item: item.id, id: on.id, by: 'panel' } : { kind: 'item', id: item.id, by: 'panel' };
  // an orbit or a follow camera that becomes a path keeps its flight, as keys
  if (on && mode === 'path' && isMoveMode(on.mode)) { p.moveToPath(item.id, on.id); p.sel = { kind: 'effect', item: item.id, id: on.id, by: 'panel' }; return true; }
  p.changed();
  p.commit();
  return true;
}

/** A camera of its own from the playhead on (or on the marked range) that is flown by hand, with the fly camera on. At
 *  the very start of a camera there is no room for one more: then it is that one. One step to undo. */
export function flyCamera(p: Project, tl: DemoTimeline | null, item?: MovieItem | null, seconds = 0): boolean {
  const range = p.marked()[0] ?? null;
  if (!tl || p.exporting) return false;
  if (canAddCamera(p, item)) addCamera(p, false, seconds);
  if (!setCamera(p, tl, 'path', range ? { item: range.item, when: range.start + 0.01 } : { item })) p.commit();
  p.setFly(true);
  return true;
}

/** There is something to take out: another camera, or this one is not just the player's own first person. */
export function canRemoveCamera(c: CameraNow): boolean { return c.shots.length > 1 || !isEyes(c.shot, c.clip.slot); }

/** Take the camera on screen out of its clip: the one before it goes on instead. The only one becomes the first
 *  person again. */
export function removeCamera(p: Project, item?: MovieItem | null, when?: number): boolean {
  const c = cameraNow(p, item, when);
  if (!c || !canRemoveCamera(c) || p.exporting) return false;
  if (c.shots.length < 2) changeShot(c.item, c.shot, null, c.clip.slot); else joinShot(c.item, c.i);
  p.setFly(false);
  p.sel = { kind: 'item', id: c.item.id, by: 'panel' };
  p.changed();
  p.commit();
  return true;
}

/** A border that is moved step by step: the cameras as they were before the first step, where it is, and what the
 *  last step left. The next one starts from there, so a path that was cut off is whole again on the way back. */
interface Nudge { item: MovieItem; i: number; from: MovieItem['effects']; at: number; left: string }
const nudges = new WeakMap<Project, Nudge>();

/** Move the start of the camera on screen by some demo seconds; the playhead goes with it. */
export function nudgeCamera(p: Project, by: number, item?: MovieItem | null): boolean {
  const c = cameraNow(p, item);
  if (!c || c.i < 1 || p.exporting) return false;
  const last = nudges.get(p), on = last && last.item === c.item && last.i === c.i && last.left === JSON.stringify(c.item.effects) ? last : null;
  const from = on?.from ?? c.item.effects.map(cloneEffect), was = on?.at ?? c.shot.start;
  const next = { ...c.item, effects: from.map(cloneEffect) }, at = moveCut(next, c.i, was + by);
  if (at === null || Math.abs(at - was) < 1e-6) return false;
  c.item.effects = next.effects;
  nudges.set(p, { item: c.item, i: c.i, from, at, left: JSON.stringify(c.item.effects) });
  const { effect } = shotsOf(c.item)[c.i];
  p.sel = effect ? { kind: 'effect', item: c.item.id, id: effect.id, by: 'panel' } : { kind: 'item', id: c.item.id, by: 'panel' };
  // (at once: a border does not change the times of the movie, and the next step can come before the picture does)
  p.seekOut(p.outOf(c.item.id, at + 0.01));
  p.changed();
  return true;
}

/** Put a camera on a stretch of a clip, over what is there, and show it. `edge`: the end that moves when its length is
 *  changed. */
export function putCamera(p: Project, item: MovieItem, e: CameraEffect, look = 0.02, edge?: Edge): void {
  p.setFly(false);
  if (edge) movesAt(p, e, edge);
  layShot(item, e);
  p.openRow = 'camera';
  p.sel = { kind: 'effect', item: item.id, id: e.id, by: 'panel' };
  p.changed();
  p.commit();
  p.seekItem(item.id, Math.min(e.end - 0.02, e.start + look));
}

/** Demo seconds a copied camera stays away from the kills it does not show, and the shortest one that is
 *  worth it. */
const KEEP_OFF = 0.35, LEAST = 0.8;

/** The camera as it would be on another kill: as far from it as it was from its own, without covering any other
 *  kill. Null where there is no room for it. */
export function cameraFor(e: CameraEffect, from: { kill: HighlightKill; clip: Highlight }, to: { kill: HighlightKill; clip: Highlight }, item: MovieItem): CameraEffect | null {
  const made = copyToKill(e, from, to, item) as CameraEffect | null;
  if (!made) return null;
  for (const k of killsIn(to.clip, item)) {
    if (k === to.kill || k.time <= made.start - KEEP_OFF || k.time >= made.end + KEEP_OFF) continue;
    if (k.time < to.kill.time) made.start = Math.max(made.start, k.time + KEEP_OFF); else made.end = Math.min(made.end, k.time - KEEP_OFF);
  }
  return made.end - made.start >= Math.min(LEAST, e.end - e.start) ? made : null;
}

/** Put a camera on every other kill of these clips; what they show there now goes. Returns how many got it. */
export function copyCamera(p: Project, c: CameraNow, on: readonly MovieItem[]): number {
  const e = c.shot.effect, own = killOf(c.clip, c.shot);
  if (!e || e.mode === 'path' || !own || p.exporting) return 0;
  // (the effect can be longer than what is seen of it)
  const seen: CameraEffect = { ...cloneEffect(e), start: c.shot.start, end: c.shot.end };
  let n = 0;
  for (const item of on) {
    const clip = p.clipOf(item);
    if (!clip) continue;
    for (const kill of killsIn(clip, item)) {
      if (item === c.item && kill === own) continue;
      const made = cameraFor(seen, { kill: own, clip: c.clip }, { kill, clip }, item);
      if (made) { layShot(item, made); n++; }
    }
  }
  if (n) { p.changed(); p.commit(); }
  return n;
}
