// The shots of a clip: which camera shows which stretch of it, in the order they are seen. A clip
// without a camera effect is one shot in its player's first person.
//
// Nothing new is stored: a shot is what the clip's camera effects say at that moment (where two cover
// the same moment the later one in the list shows, as in the movie), and a moment that is shown again
// is one more item of the same clip on the timeline.
// Pure functions (no DOM), so the tests run them in Node.
import { makePath } from '../clips/campath.ts';
import { MOVE_DEFAULTS, moveSettings, wrap180, type MoveWorld } from '../clips/moves.ts';
import { cameraKey, cloneEffect, MIN_KEY_GAP, MIN_PIECE, newId, round3 } from '../highlights/edit.ts';
import type { CameraKey, CameraMove, EffectOf, Highlight, HighlightKill, MovieItem } from '../highlights/types.ts';

type Span = { start: number; end: number };
export type CameraEffect = EffectOf<'camera'>;

/** `effect` null: the first person of the clip's own player, because nothing says otherwise. */
export interface Shot extends Span { effect: CameraEffect | null }

/** Shots shorter than this are not kept: a cut this near to another one is that one. */
export const SHOT_MIN = 0.1;
const SAME = 0.004;

export function shotsOf(item: Pick<MovieItem, 'start' | 'end' | 'effects'> & { speed?: MovieItem['speed'] }): Shot[] {
  // (a clip that begins with a pause: what is seen in it can be a thousandth of the demo, and seconds of the video)
  const still = item.speed?.holds?.some((h) => h.time === item.start);
  const cams = item.effects.filter((e): e is CameraEffect => e.type === 'camera' && e.end > item.start && e.start < item.end);
  const cuts = [...new Set([item.start, item.end, ...cams.flatMap((e) => [e.start, e.end])])]
    .filter((t) => t >= item.start && t <= item.end).sort((a, b) => a - b);
  const out: Shot[] = [];
  for (let i = 0; i + 1 < cuts.length; i++) {
    const start = cuts[i], end = cuts[i + 1], mid = (start + end) / 2;
    if (end - start < SAME && !(still && start === item.start)) continue;
    const effect = cams.reduce<CameraEffect | null>((on, e) => (mid >= e.start && mid < e.end ? e : on), null);
    const last = out[out.length - 1];
    if (last && last.effect === effect) last.end = end; else out.push({ start, end, effect });
  }
  const last = out[out.length - 1];
  if (!last) return [{ start: item.start, end: item.end, effect: null }];
  if (item.end - last.end < SAME) last.end = item.end;
  return out;
}

/** Nearer to the next camera than this it is that one. (The map from above begins a thousandth after a pause, and the pause
 *  still shows the camera before it.) */
const AT_BORDER = 0.0005;

export function shotIndexAt(shots: readonly Shot[], t: number): number {
  const i = shots.findIndex((s) => t < s.end - AT_BORDER);
  return i < 0 ? shots.length - 1 : i;
}

/** The shot is in the first person of this player. */
export function isEyes(s: Pick<Shot, 'effect'> | undefined, own: number): boolean {
  return !!s && (!s.effect || (s.effect.mode === 'pov' && s.effect.slot === own));
}

/** The flights into and out of the eyes that can be seen in a shot (seconds, 0 without one): they are at the very
 *  ends of its effect, which can lie under another camera. */
export function flights(s: Shot): { in: number; out: number } {
  const e = s.effect, m = e?.move;
  return { in: m?.flyIn && e!.end <= s.end + SAME ? m.flyIn : 0, out: m?.flyOut && e!.start >= s.start - SAME ? m.flyOut : 0 };
}

/** The shot alone has its effect: no other shot of the item shows the same one. */
function alone(shots: readonly Shot[], s: Shot): boolean {
  return shots.filter((x) => x.effect === s.effect).length === 1;
}

/** Put a camera on a stretch, over what is there. Cameras it covers from end to end go. */
export function layShot(item: MovieItem, e: CameraEffect): void {
  item.effects = item.effects.filter((x) => x.type !== 'camera' || Math.max(x.start, item.start) < e.start - SAME || Math.min(x.end, item.end) > e.end + SAME);
  item.effects.push(e);
}

/** Can the item be cut at demo time t: far enough from its ends and from every other cut. */
export function canCut(item: Pick<MovieItem, 'start' | 'end' | 'effects'>, t: number): boolean {
  const s = shotsOf(item);
  return t >= item.start + SHOT_MIN && t <= item.end - SHOT_MIN && s.every((x) => Math.abs(x.start - t) >= SHOT_MIN - 1e-9 && Math.abs(x.end - t) >= SHOT_MIN - 1e-9);
}

const samePlace = (a: CameraKey, b: CameraKey): boolean => a.fov === b.fov && a.origin.every((v, i) => v === b.origin[i]) && a.angles.every((v, i) => v === b.angles[i]);

/**
 * Let a camera start or end at demo time t; what it shows in between stays as it is. A path begins and
 * ends with its keys, so it is cut off there (with a key where the camera is at that moment), or it holds
 * its first or last picture until there.
 */
export function setEdge(e: CameraEffect, edge: 'start' | 'end', t: number): void {
  const at = round3(t), keys = e.mode === 'path' ? e.keys ?? [] : [], end = edge === 'end';
  if (keys.length >= 2) {
    const rim = end ? keys[keys.length - 1] : keys[0], next = end ? keys[keys.length - 2] : keys[1];
    if (end ? at < rim.time : at > rim.time) {
      const pose = makePath(keys)?.at(at), rest = keys.filter((k) => (end ? k.time < at - MIN_KEY_GAP : k.time > at + MIN_KEY_GAP));
      const cut = pose ? cameraKey(at, pose) : { ...rim, time: at };
      e.keys = end ? [...rest, cut] : [cut, ...rest];
    } else if (Math.abs(at - rim.time) >= MIN_KEY_GAP) {
      if (samePlace(rim, next)) rim.time = at;
      else if (end) keys.push({ ...rim, id: newId('ck-'), time: at });
      else keys.unshift({ ...rim, id: newId('ck-'), time: at });
    }
    const now = e.keys!;
    if (now.length >= 2) { e.start = now[0].time; e.end = now[now.length - 1].time; return; }
  }
  e[edge] = at;
  // (one key: a still camera, over the whole span)
  if (e.mode === 'path' && e.keys?.length === 1) e.keys[0].time = round3(Math.min(e.end, Math.max(e.start, e.keys[0].time)));
}

/** Cut a camera off at demo time t so that what is left of it looks as it did: the rest of an orbit goes on from
 *  where the camera is on its circle, as fast as before, and a flight at the end that is cut off is gone. */
export function cutOff(e: CameraEffect, edge: 'start' | 'end', t: number, world: MoveWorld | null = null): void {
  if (e.mode === 'orbit' && e.end > e.start) {
    const m = moveSettings('orbit', e.move), k = Math.min(1, Math.max(0, (t - e.start) / (e.end - e.start))), done = m.turn * k;
    // (the circle is counted from behind the player as they face when the effect starts)
    const faced = edge === 'start' ? (world?.yawAt(e.slot, e.start) ?? 0) - (world?.yawAt(e.slot, round3(t)) ?? 0) : 0;
    e.move = { ...e.move, ...(edge === 'end' ? { turn: round3(done) } : { startAngle: round3(wrap180(m.startAngle + done + faced)), turn: round3(m.turn - done) }) };
  }
  if (e.move) delete e.move[edge === 'end' ? 'flyIn' : 'flyOut'];
  setEdge(e, edge, t);
}

/** The camera of a shot as an effect that begins and ends with it and looks the same. (An effect can go on under
 *  the next camera; a flight is at the very end of its effect.) */
export function ownEffect(item: MovieItem, s: Shot, world: MoveWorld | null): CameraEffect | null {
  if (!s.effect) return null;
  const only = alone(shotsOf(item), s), e = only ? s.effect : { ...cloneEffect(s.effect), id: newId('fx-') };
  if (e.end > s.end + SAME) cutOff(e, 'end', s.end, world);
  if (e.start < s.start - SAME) cutOff(e, 'start', s.start, world);
  if (!only) item.effects.push(e);
  return e;
}

/**
 * Between two times `wide` shows from now on (null: the first person of the clip's player). What lies over
 * it there starts after that stretch or ends before it, or goes; what lies under it is covered anyway.
 * `narrow`, the camera that shows there now, is left to the caller.
 */
function clear(item: MovieItem, from: number, to: number, wide: CameraEffect | null, narrow: CameraEffect | null = null): void {
  const over = wide ? item.effects.indexOf(wide) : -1;
  item.effects = item.effects.filter((e, i) => {
    if (i <= over || e.type !== 'camera' || e === narrow || e.end <= from + SAME || e.start >= to - SAME) return true;
    if (e.end > to + SAME) { setEdge(e, 'start', to); return true; }
    if (e.start < from - SAME) { setEdge(e, 'end', from); return true; }
    return false;
  });
}

/** Cut at demo time t: from there to the end of the shot is a shot of its own, with the same picture until
 *  another camera is picked for it. */
export function cutShot(item: MovieItem, own: number, t: number, world: MoveWorld | null = null): CameraEffect | null {
  if (!canCut(item, t)) return null;
  const shots = shotsOf(item), s = shots[shotIndexAt(shots, t)], at = round3(t);
  if (!s.effect) {
    const e: CameraEffect = { id: newId('fx-'), type: 'camera', mode: 'pov', slot: own, start: at, end: s.end };
    item.effects.push(e);
    return e;
  }
  const e: CameraEffect = { ...cloneEffect(s.effect), id: newId('fx-') };
  if (e.end > s.end + SAME) cutOff(e, 'end', s.end, world);
  cutOff(e, 'start', at, world);
  item.effects.push(e);
  return e;
}

/** Give a shot another camera; null is the first person of the clip's player. */
export function changeShot(item: MovieItem, s: Shot, camera: CameraEffect | null, own: number): CameraEffect | null {
  const shots = shotsOf(item), mine = s.effect && alone(shots, s) ? s.effect : null;
  if (mine && !camera) {
    // is there another camera under it? then it has to say so itself. So it has beside another shot in
    // first person: without it the two would be one
    const under = shotsOf({ ...item, effects: item.effects.filter((e) => e !== mine) }).some((x) => x.effect && x.start < s.end - SAME && x.end > s.start + SAME);
    const beside = shots.some((x) => x !== s && isEyes(x, own) && (Math.abs(x.end - s.start) < SAME || Math.abs(x.start - s.end) < SAME));
    if (!under && !beside) { item.effects = item.effects.filter((e) => e !== mine); return null; }
  }
  if (!camera && !s.effect) return null;
  const e: CameraEffect = camera ?? { id: newId('fx-'), type: 'camera', mode: 'pov', slot: own, start: s.start, end: s.end };
  setEdge(e, 'end', s.end);
  setEdge(e, 'start', s.start);
  if (mine) { e.id = mine.id; item.effects[item.effects.indexOf(mine)] = e; } else item.effects.push(e);
  return e;
}

/** Take a shot out: the one before it goes on over its time (the one after it, for the first). */
export function joinShot(item: MovieItem, i: number): void {
  const shots = shotsOf(item), s = shots[i], other = shots[i - 1] ?? shots[i + 1];
  if (!s || !other) return;
  if (s.effect && alone(shots, s)) item.effects = item.effects.filter((e) => e !== s.effect);
  const e = other.effect;
  clear(item, s.start, s.end, e);
  if (e && i > 0 && e.end < s.end) setEdge(e, 'end', s.end);
  if (e && i === 0 && e.start > s.start) setEdge(e, 'start', s.start);
}

/** Move the cut before shot i to demo time t, as far as both shots stay long enough. Returns where it is. */
export function moveCut(item: MovieItem, i: number, t: number): number | null {
  const shots = shotsOf(item), a = shots[i - 1], b = shots[i];
  // (two that are as short as can be have no border to move)
  if (!a || !b || b.end - a.start < 2 * SHOT_MIN) return null;
  const was = b.start, at = round3(Math.max(a.start + SHOT_MIN, Math.min(b.end - SHOT_MIN, t)));
  if (Math.abs(at - was) < SAME) return was;
  const later = at > was, wide = later ? a.effect : b.effect, narrow = later ? b.effect : a.effect;
  clear(item, Math.min(was, at), Math.max(was, at), wide, narrow);
  // the one that gets shorter gives way (when the other one is not on top of it anyway)
  if (narrow && later && narrow.start >= was - SAME) setEdge(narrow, 'start', at);
  if (narrow && !later && narrow.end <= was + SAME) setEdge(narrow, 'end', at);
  if (wide && later && wide.end < at) setEdge(wide, 'end', at);
  if (wide && !later && wide.start > at) setEdge(wide, 'start', at);
  return at;
}

// ---------------------------------------------------------------- how long a camera lasts

/** What stays of a camera beside one that gets longer (demo seconds). */
const STAYS = 0.5;
/** The shortest rest of the clip's own first person beside a camera: a shorter one goes (seconds of video). */
export const LEAST_REST = 0.15;

/** How many seconds of video there are between two moments of the demo. */
type Long = (from: number, to: number) => number;
const normalSpeed: Long = (from, to) => to - from;

/** Where the start or the end of shot i can be: as far as it stays a shot, and as far as the next camera leaves room.
 *  The clip's own first person beside it can go altogether. */
export function edgeRange(item: Pick<MovieItem, 'start' | 'end' | 'effects'>, i: number, edge: 'start' | 'end'): Span {
  const shots = shotsOf(item), s = shots[i], end = edge === 'end', beside = shots[end ? i + 1 : i - 1], length = s.end - s.start;
  // (the keyframes of a path stay apart)
  const keys = s.effect?.mode === 'path' ? s.effect.keys ?? [] : [], gaps = keys.slice(1).map((k, n) => k.time - keys[n].time);
  const least = Math.min(length, Math.max(SHOT_MIN, gaps.length ? (length * MIN_KEY_GAP * 1.5) / Math.min(...gaps) : 0));
  const room = !beside ? 0 : beside.effect ? Math.max(0, beside.end - beside.start - STAYS) : beside.end - beside.start;
  return end ? { start: s.start + least, end: s.end + room } : { start: s.start - room, end: s.end - least };
}

/** A camera that lasted from `was.start` to `was.end` lasts as long as it does now: a flight takes its part of that, and a
 *  path is flown from its first to its last keyframe, slower or faster. */
function fitMove(e: CameraEffect, was: Span, keys: readonly CameraKey[]): void {
  const k = (e.end - e.start) / Math.max(1e-6, was.end - was.start);
  if (keys.length >= 2) {
    e.keys = keys.map((x) => ({ ...x, time: round3(e.start + (x.time - was.start) * k) }));
    e.keys[0].time = e.start;
    e.keys[keys.length - 1].time = e.end;
  }
  for (const f of ['flyIn', 'flyOut'] as const) if (e.move?.[f]) e.move[f] = round3(e.move[f] * k);
}

/**
 * Let shot i begin or end at demo time t, as far as there is room. The camera beside it gives the time or gets it; at the
 * end of the clip, and where the clip's own first person is beside it, that shows again. Returns the camera of the shot.
 */
export function moveEdge(item: MovieItem, i: number, edge: 'start' | 'end', t: number, world: MoveWorld | null = null, long: Long = normalSpeed): CameraEffect | null {
  const end = edge === 'end', before = shotsOf(item);
  if (!before[i]) return null;
  // (an effect can be seen in several places, and go on under the camera beside it: here it is what is seen of it)
  if (before[i].effect) for (const x of before.filter((y) => y.effect === before[i].effect)) ownEffect(item, x, world);
  const shots = shotsOf(item), s = shots[i], e = s.effect, beside = shots[end ? i + 1 : i - 1], room = edgeRange(item, i, edge);
  const was = { start: s.start, end: s.end }, keys = e?.mode === 'path' ? (e.keys ?? []).map((k) => ({ ...k })) : [];
  const far = end ? room.end : room.start;
  let at = round3(Math.max(room.start, Math.min(room.end, t)));
  if (beside && !beside.effect && (Math.abs(far - at) < SAME || long(Math.min(at, far), Math.max(at, far)) < LEAST_REST)) at = far;
  if (Math.abs(at - s[edge]) < SAME) return e;
  if (e && (!beside || (!beside.effect && at === far))) setEdge(e, edge, at);
  else moveCut(item, end ? i + 1 : i, at);
  if (e) fitMove(e, was, keys);
  return e;
}

/** An item that is one camera from its start to its end was trimmed: the camera goes with it. */
export function fitShot(item: MovieItem, was: Span): void {
  const e = shotsOf(item).find((x) => x.effect)?.effect;
  if (!e) return;
  const keys = e.mode === 'path' ? (e.keys ?? []).map((k) => ({ ...k })) : [];
  e.start = item.start;
  e.end = item.end;
  if (keys.length === 1) e.keys![0].time = round3(Math.min(e.end, Math.max(e.start, keys[0].time)));
  fitMove(e, was, keys);
}

// ---------------------------------------------------------------- ready-made angles

/** How long a new camera shall last, by the speed of its clip: where it begins when it ends at a demo time, and where it
 *  ends when it begins there. */
export interface Lasting { start(end: number): number; end(start: number): number; long: Long }

/** Seconds around a kill that the ready-made angles use, taken from frag movies: the outside picture comes
 *  before the kill and is over when the shooting starts; the second look at a kill ends soon after it. */
export const ANGLE = {
  /** An outside shot before a kill: how long, and how long before the kill it is over. */
  lead: 2.4, flyLand: 0.35, enemyGone: 0.8,
  /** The shortest outside shot that is worth a cut. */
  least: 0.8,
  /** After the last kill: when the camera leaves, and for how long. */
  outAfter: 0.5, out: 2,
  /** The kill once more: from, to, and how slow. */
  again: { lead: 1.5, tail: 0.6, speed: 0.5 },
};

export type AngleKind = 'fly-in' | 'enemy' | 'fly-out';

/** The stretch an outside shot gets for kill n of `kills`, or null when there is no room for it: it does
 *  not cover the kill before, nor run past the clip. `want`: as long as somebody chose, when there is room for that. */
export function angleSpan(kind: AngleKind, kills: readonly Pick<HighlightKill, 'time'>[], n: number, item: Span, want: Lasting | null = null): Span | null {
  const kill = kills[n];
  if (!kill) return null;
  let a: number, b: number;
  if (kind === 'fly-out') {
    a = kill.time + ANGLE.outAfter;
    b = Math.min(item.end, want ? want.end(a) : a + ANGLE.out, (kills[n + 1]?.time ?? Infinity) - 0.6);
  } else {
    b = kill.time - (kind === 'fly-in' ? ANGLE.flyLand : ANGLE.enemyGone);
    a = Math.max(item.start, want ? want.start(b) : b - ANGLE.lead, (kills[n - 1]?.time ?? -Infinity) + 0.4);
  }
  // a rest too short to be a shot belongs to it
  const long = want?.long ?? normalSpeed;
  if (long(item.start, a) < 0.3) a = item.start;
  if (kind === 'fly-out' && long(b, item.end) < 0.3) b = item.end;
  return b - a >= (want ? SHOT_MIN : ANGLE.least) ? { start: round3(a), end: round3(b) } : null;
}

/** The side of a player with the most room for a camera over a stretch: the angle from behind them (as
 *  CameraMove.startAngle has it) out of `sides`, and how much of `distance` is free there. The first
 *  of sides that are as good as each other is taken. */
export function roomiestSide(world: MoveWorld | null, slot: number, s: Span, distance: number, height: number, sides: readonly number[]): { angle: number; free: number } {
  let best = { angle: sides[0] ?? 0, free: 0 };
  const facing = world?.yawAt(slot, s.start) ?? null;
  if (!world || facing === null) return best;
  for (const angle of sides) {
    const r = ((facing + 180 + angle) * Math.PI) / 180;
    let free = 1;
    for (let i = 0; i <= 4; i++) {
      const head = world.headAt(slot, s.start + ((s.end - s.start) * i) / 4);
      if (head) free = Math.min(free, world.trace(head, [head[0] + Math.cos(r) * distance, head[1] + Math.sin(r) * distance, head[2] + height]));
    }
    if (free > best.free + 0.08) best = { angle, free };
  }
  return best;
}

/** The camera of a ready-made angle over its stretch, on the side with the most room. */
export function angleCamera(kind: AngleKind, kill: Pick<HighlightKill, 'victim'>, own: number, s: Span, world: MoveWorld | null = null): CameraEffect {
  const len = s.end - s.start;
  const orbit = (slot: number, move: CameraMove): CameraEffect => ({ id: newId('fx-'), type: 'camera', mode: 'orbit', slot, start: s.start, end: s.end, move: { ...MOVE_DEFAULTS.orbit, ...move } });
  if (kind === 'enemy') {
    // from the front or the side: the player is to be recognised
    const at = roomiestSide(world, kill.victim, s, 130, 4, [150, -150, 115, -115, 180, 80, -80]);
    return orbit(kill.victim, { distance: 130, height: 4, startAngle: at.angle, turn: at.angle > 0 ? 24 : -24 });
  }
  // from behind the player, on the way for most of its time. Never from the front: it would have to turn round
  const fly = round3(Math.max(ANGLE.least * 0.7, len * 0.7));
  const flight = kind === 'fly-in' ? { start: s.start, end: s.end - fly / 2 } : { start: s.start + fly / 2, end: s.end };
  const at = roomiestSide(world, own, flight, 190, 34, [0, 30, -30, 55, -55, 80, -80]);
  return orbit(own, { distance: 190, height: 34, startAngle: at.angle, turn: at.angle > 0 ? -20 : 20, ...(kind === 'fly-in' ? { flyIn: fly } : { flyOut: fly }) });
}

/** A kill once more, as an item of its own: the same moment through another camera, slower. `seconds` of video, or 0 for
 *  as long as suits it. */
export function againItem(item: Pick<MovieItem, 'clipId'>, h: Pick<Highlight, 'slot'>, kill: Pick<HighlightKill, 'time' | 'victim'>, limits: { min: number; max: number },
  camera: { mode: 'victim' | 'follow' | 'orbit'; slot?: number; move?: CameraMove }, speed = ANGLE.again.speed, seconds = 0): MovieItem {
  const { lead, tail } = ANGLE.again, all = seconds ? seconds * speed : lead + tail, after = Math.min(tail, (all * tail) / (lead + tail));
  const start = round3(Math.max(limits.min, kill.time - (all - after))), end = round3(Math.min(limits.max, Math.max(kill.time + after, start + MIN_PIECE)));
  const e: CameraEffect = { id: newId('fx-'), type: 'camera', mode: camera.mode, slot: camera.slot ?? (camera.mode === 'victim' ? kill.victim : h.slot), start, end };
  if (camera.mode !== 'victim') e.move = { ...MOVE_DEFAULTS[camera.mode], ...camera.move };
  return {
    id: newId('it-'), clipId: item.clipId, start, end, effects: [e], transitionIn: 'cut',
    ...(speed !== 1 ? { speed: { points: [{ id: newId('sp-'), time: start, speed, easeIn: 0, easeOut: 0 }], keepLength: false } } : {}),
  };
}

/** Which kill of the clip the kill is, counted over the whole clip (1 = its first), also in one of its pieces. */
export function killNumber(h: Pick<Highlight, 'kills'>, kill: HighlightKill): number { return h.kills.indexOf(kill) + 1; }

/** The kill an item is about that shows it once more: the last one in it. */
export function againKill(h: Pick<Highlight, 'kills'>, item: Span): HighlightKill | null {
  return [...h.kills].reverse().find((k) => k.time >= item.start && k.time <= item.end) ?? null;
}

/** The item shows a moment that an earlier item of the same clip has shown already. */
export function isAgain(items: readonly MovieItem[], item: MovieItem): boolean {
  const at = items.indexOf(item);
  return items.some((x, i) => i < at && x.clipId === item.clipId && Math.min(x.end, item.end) - Math.max(x.start, item.start) > 0.3);
}
