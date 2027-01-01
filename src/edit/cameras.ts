// What can be done to the cameras of a clip, for the side panel's pictures and buttons and for the keys
// (N, 1 to 6): every way to do it ends here. How a clip's cameras are stored is in shots.ts.
import { isMoveMode } from '../clips/moves.ts';
import { cameraKey, cloneEffect, newId, newMove, newPath } from '../highlights/edit.ts';
import type { Project } from '../highlights/project.ts';
import type { CameraMode, Highlight, HighlightKill, MovieItem } from '../highlights/types.ts';
import type { DemoTimeline } from '../contract/types.ts';
import { cameraBehind, copyToKill, killsIn } from './rows.ts';
import { canCut, changeShot, cutOff, cutShot, flights, isEyes, joinShot, layShot, moveCut, shotIndexAt, shotsOf, type CameraEffect, type Shot } from './shots.ts';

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
    const own = shots.findIndex((s) => s.effect === picked.effect && t >= s.start - 0.02 && t <= s.end + 0.02);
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

/** A new camera can start here: a range is marked, or there is room at the playhead. */
export function canAddCamera(p: Project, item?: MovieItem | null): boolean {
  if (p.exporting) return false;
  if (p.marked().length) return true;
  const c = cameraNow(p, item);
  return !!c && p.timeIn(c.item.id) !== null && canCut(c.item, c.t);
}

/** N: from the playhead on the clip has a camera of its own (the same picture until another one is
 *  picked). With a marked range it is on that range, in every clip the range reaches. `done` false: more
 *  follows that is the same step to undo. */
export function addCamera(p: Project, done = true): boolean {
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
    if (c && e) made = { item: c.item, e };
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
export function flyCamera(p: Project, tl: DemoTimeline | null, item?: MovieItem | null): boolean {
  const range = p.marked()[0] ?? null;
  if (!tl || p.exporting) return false;
  if (canAddCamera(p, item)) addCamera(p, false);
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

/** Put a camera on a stretch of a clip, over what is there, and show it. */
export function putCamera(p: Project, item: MovieItem, e: CameraEffect, look = 0.02): void {
  p.setFly(false);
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
