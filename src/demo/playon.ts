// After the last recorded moment. Many demos stop less than half a second after the kill that ends the match,
// so nobody could see how it ended. The timeline goes on for PLAY_ON seconds after that kill,
// with nobody at the keys: who is in the air lands, who runs comes to a stop, a body and the weapon it
// dropped fall to the floor. Everything else in the picture and all sounds go by the clock anyway.
// Things move as in the game's own physics (SV_Physics_Toss, PM_WalkMove) through the collision hulls of the
// map, solid brush entities included.
import type { EntityState, SolidMap, Vec3 } from '../contract/types.ts';
import { angleVectors } from '../core/angles.ts';
import type { EntData, TrackData } from './data.ts';
import { bsearchLE } from './util.ts';

/** Seconds a demo has at least after its last kill and after the end of its last round. */
export const PLAY_ON = 3;
/** Steps of a path in a second. */
export const STEPS = 100;

/** The collision hulls of the map: a point, a standing player, a crouching one. */
type Hull = 0 | 1 | 3;
interface Hit { fraction: number; endPos: Vec3; normal: Vec3 | null }
export type Trace = (hull: Hull, from: Vec3, to: Vec3) => Hit;

export interface Mover {
  origin: Vec3;
  velocity: Vec3;
  hull: Hull;
  /** In the air at the last moment; else it stands on something. */
  air: boolean;
  /** A player without input, a dead one, a dropped weapon, a grenade. */
  kind: 'alive' | 'dead' | 'weapon' | 'grenade';
}

/** Where something goes after the last recorded moment. */
export interface Way {
  /** x, y, z of every hundredth of a second. */
  points: Float32Array;
  /** Seconds until it is on the floor, 0 when it was from the beginning. */
  down: number;
}

/** The game's sv_gravity, sv_friction, sv_stopspeed and the height of a step. */
const GRAVITY = 800, FRICTION = 4, STOP_SPEED = 75, STEP = 18;
/** A grenade falls slower than anything else, keeps this much of its speed off a wall, and this much of it at every
 *  touch while it rolls (CGrenade::BounceTouch). Slower than GRENADE_RESTS it lies still. */
const GRENADE_GRAVITY = 0.55, GRENADE_BOUNCE = 0.3, GRENADE_ROLLS = 0.8, GRENADE_RESTS = 30;
/** Floors are not steeper than this (the normal's z). */
const FLOOR = 0.7;

/** The world and the solid brush entities, where these stood at one moment, as one trace. null = no map to ask. Like
 *  the game it asks an entity that has turned, an open door, in the entity's own space. */
export function solidWorld(map: SolidMap | null, entities: readonly EntityState[]): Trace | null {
  const ask = map?.traceHull?.bind(map);
  if (!map || !ask) return null;
  const parts = entities.flatMap((e) => {
    const model = e.kind === 'brush' ? Number(e.model.slice(1)) : 0;
    return model > 0 && map.brushInfo?.(model)?.solid ? [{ model, at: e.origin, turned: e.angles?.some((a) => a) ? angleVectors(e.angles) : null }] : [];
  });
  return (hull, from, to) => {
    let hit = ask(hull, from, to);
    for (const { model, at, turned } of parts) {
      const own = (p: Vec3): Vec3 => {
        const d: Vec3 = [p[0] - at[0], p[1] - at[1], p[2] - at[2]];
        return turned ? [dot(d, turned.forward), -dot(d, turned.right), dot(d, turned.up)] : d;
      };
      const r = ask(hull, own(from), own(to), model), n = r.normal;
      // (what something already stands in does not hold it)
      if (r.fraction >= hit.fraction || !n) continue;
      const back = (i: number): number => (turned ? n[0] * turned.forward[i] - n[1] * turned.right[i] + n[2] * turned.up[i] : n[i]);
      hit = { fraction: r.fraction, endPos: [0, 1, 2].map((i) => from[i] + (to[i] - from[i]) * r.fraction) as Vec3, normal: [back(0), back(1), back(2)] };
    }
    return hit;
  };
}

/** Whether a player's box touches a ladder of the map (PM_Ladder). */
export function onLadders(map: SolidMap | null): (hull: Hull, p: Vec3) => boolean {
  const all: number[] = [], ask = map?.traceHull?.bind(map);
  for (let model = 1, info; (info = map?.brushInfo?.(model)); model++) if (info.classname === 'func_ladder') all.push(model);
  return (hull, p) => !!ask && all.some((model) => isIn(ask(hull, p, p, model)));
}

const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
/** Such a trace began inside something solid. */
const isIn = (r: Hit): boolean => r.fraction < 1 && !r.normal;

/** Where something goes in the seconds after the last recorded moment. */
export function pathAfter(m: Mover, trace: Trace, seconds = PLAY_ON): Way {
  const n = Math.round(seconds * STEPS), dt = 1 / STEPS, out = new Float32Array((n + 1) * 3);
  const g = m.kind === 'grenade' ? GRAVITY * GRENADE_GRAVITY : GRAVITY;
  let p: Vec3 = [...m.origin], v: Vec3 = [...m.velocity], air = m.air, rolls = false, down = air ? seconds : 0;
  out.set(p);
  for (let i = 1; i <= n; i++) {
    if (air) {
      // (on the floor a grenade is pulled into it again at every step)
      const hit = trace(m.hull, p, [p[0] + v[0] * dt, p[1] + v[1] * dt, p[2] + (v[2] - g * dt * (rolls ? 1 : 0.5)) * dt]);
      v[2] -= g * dt;
      p = hit.endPos;
      const wall = hit.normal;
      if (isIn(hit)) { v = [0, 0, 0]; air = false; } else if (wall) {
        const back = dot(v, wall) * (m.kind === 'grenade' ? 1 + GRENADE_BOUNCE : 1), keep = rolls ? GRENADE_ROLLS : 1;
        v = [(v[0] - wall[0] * back) * keep, (v[1] - wall[1] * back) * keep, (v[2] - wall[2] * back) * keep];
        if (wall[2] > FLOOR) {
          // a body and a weapon stay where they come down
          if (m.kind !== 'grenade') { air = false; v = m.kind === 'alive' ? [v[0], v[1], 0] : [0, 0, 0]; } else if (Math.hypot(...v) < GRENADE_RESTS) { air = false; v = [0, 0, 0]; } else {
            // too slow to leave the floor it rolls, and goes the rest of this step along it
            rolls = v[2] < GRAVITY * dt;
            if (rolls) v[2] = 0;
            const left = (1 - hit.fraction) * dt * 0.9;
            p = trace(m.hull, p, [p[0] + v[0] * left, p[1] + v[1] * left, p[2] + v[2] * left]).endPos;
          }
        }
      }
      if (!air) down = i * dt;
    } else if (m.kind === 'alive') {
      const speed = Math.hypot(v[0], v[1]), left = speed - Math.max(speed, STOP_SPEED) * FRICTION * dt;
      v = left > 0 ? [(v[0] * left) / speed, (v[1] * left) / speed, 0] : [0, 0, 0];
      let next = left > 0 ? walk(m.hull, p, v[0] * dt, v[1] * dt, trace) : p;
      if (!next) {
        // against a wall he goes on along it
        const wall = trace(m.hull, p, [p[0] + v[0] * dt, p[1] + v[1] * dt, p[2]]).normal, into = wall ? v[0] * wall[0] + v[1] * wall[1] : 0;
        if (wall) v = [v[0] - into * wall[0], v[1] - into * wall[1], 0];
        if (wall) next = walk(m.hull, p, v[0] * dt, v[1] * dt, trace);
      }
      if (next) p = next; else v = [0, 0, 0];
    }
    out.set(p, i * 3);
  }
  return { points: out, down };
}

/** One step along the floor, up and down stairs and slopes; null where there is a wall or no floor any more. */
function walk(hull: Hull, p: Vec3, dx: number, dy: number, trace: Trace): Vec3 | null {
  const up = trace(hull, p, [p[0], p[1], p[2] + STEP]).endPos;
  const over = trace(hull, up, [up[0] + dx, up[1] + dy, up[2]]);
  if (over.fraction < 0.5) return null;
  const floor = trace(hull, over.endPos, [over.endPos[0], over.endPos[1], p[2] - STEP]);
  return floor.fraction < 1 && floor.normal && floor.normal[2] > FLOOR ? floor.endPos : null;
}

/** The place on such a way `t` seconds after its beginning, and the speed there, into `at` and `speed`. */
export function pointOn({ points: path }: Way, t: number, at: Float64Array | number[], speed?: Float64Array | number[]): void {
  const last = path.length / 3 - 1, s = Math.max(0, Math.min(last, t * STEPS)), i = Math.min(last - 1, Math.floor(s)), a = s - i;
  for (let k = 0; k < 3; k++) {
    const p = path[i * 3 + k], q = path[i * 3 + 3 + k];
    at[k] = p + (q - p) * a;
    if (speed) speed[k] = s < last ? (q - p) * STEPS : 0;
  }
}

// ---------------------------------------------------------------- from the last states of a demo

const MOVETYPE_TOSS = 6, MOVETYPE_BOUNCE = 10;

/**
 * The speed at the last of some states (numbered from `first` to `last`), over the tenth of a second before
 * it, and how long that was; null when nothing has moved lately. Behind a jump in place it does not look: at
 * his death, and when he stands up, a player's middle is somewhere else at once. (When that is the very last
 * thing that happened, the speed is the one before it.)
 */
function lastSpeed(first: number, last: number, end: number, time: (i: number) => number, place: (i: number) => Vec3): { speed: Vec3; over: number } | null {
  const latest = time(last);
  let t = latest, to = place(last), from = to, over = 0, near = to, at = t;
  for (let i = last - 1; i >= first; i--) {
    const was = time(i), p = place(i);
    if (was >= at) continue;
    const aside = Math.hypot(near[0] - p[0], near[1] - p[1]), up = Math.abs(near[2] - p[2]);
    const jump = (up > 12 && up > aside && up > 800 * (at - was)) || aside > 2000 * (at - was) + 8;
    if (jump && at === latest) { t = at = was; to = from = near = p; continue; }
    if (jump || t - was > (over ? 0.1 : 0.3)) break;
    from = p; over = t - was; near = p; at = was;
  }
  if (!over || end - latest > 0.15) return null;
  return { speed: [0, 1, 2].map((k) => (to[k] - from[k]) / over) as Vec3, over };
}

/** Gait sequences of the player models. */
export const GAIT = { stand: 1, crouch: 2, walk: 3, run: 4, crouchRun: 5, jump: 6 };

/** Whether a player is down. His legs say it; the flag comes from the height of his eyes, which is another one for a
 *  moment while he goes down or up. It counts for the dead and in a jump, whose legs do not say it. */
export function crouches(gait: number, flags: number): boolean {
  return gait === GAIT.crouch || gait === GAIT.crouchRun || ((gait === 0 || gait >= GAIT.jump) && (flags & 1) !== 0);
}

/** The demo rounds places, so what is beside a wall can be a hair inside it: the free place next to it, as the
 *  game's PM_CheckStuck finds it. */
function freed(hull: Hull, o: Vec3, trace: Trace): Vec3 {
  const inside = (p: Vec3): boolean => isIn(trace(hull, p, p));
  if (!inside(o)) return o;
  const hair = [0, 0.125, -0.125];
  for (const z of hair) for (const y of hair) for (const x of hair) { const p: Vec3 = [o[0] + x, o[1] + y, o[2] + z]; if (!inside(p)) return p; }
  return o;
}

/** Where a player goes after frame `f`, the last one; null when he stays, as on a ladder. */
export function playerAfter(tr: TrackData, ft: Float64Array, f: number, alive: boolean, trace: Trace, onLadder?: (hull: Hull, p: Vec3) => boolean): Way | null {
  const place = (i: number): Vec3 => [tr.ox[i], tr.oy[i], tr.oz[i]];
  let first = f;
  while (first > 0 && tr.present[first - 1] && ft[first - 1] > ft[f] - 0.35) first--;
  const v = lastSpeed(first, f, ft[f], (i) => tr.animtime[i] || ft[i], place);
  if (!v) return null;
  const hull = crouches(tr.gait[f], tr.flags[f]) ? 3 : 1, origin = freed(hull, place(f), trace);
  if (alive && onLadder?.(hull, origin)) return null;
  // in the air: nothing under him, and he goes up or down or was higher or lower a moment ago (else he stands on
  // something that is not known here, another player for example). A body on the ground does not move, so one that
  // moves is in the air.
  const before = Math.max(first, bsearchLE(ft, ft[f] - 0.25)), pace = Math.hypot(...v.speed);
  const air = (!alive && pace > 20)
    || (trace(hull, origin, [origin[0], origin[1], origin[2] - 2]).fraction >= 1 && (Math.abs(tr.oz[before] - origin[2]) > 4 || Math.abs(v.speed[2]) > 0.5));
  if (air) v.speed[2] -= (GRAVITY * v.over) / 2; // that was the mean of this time; this is its end
  else if (!alive || pace < 5) return null;
  return pathAfter({ origin, velocity: v.speed, air, hull, kind: alive ? 'alive' : 'dead' }, trace);
}

/** Where a dropped weapon, a grenade and the like goes after frame `f`; null when it lies still. */
export function thingAfter(e: EntData, life: number, ft: Float64Array, f: number, trace: Trace): Way | null {
  const k0 = e.lifeKey0[life], k1 = bsearchLE(e.kFrame, f, k0, k0 + e.lifeKeyN[life] - 1);
  if (k1 <= k0 || (e.kMovetype[k1] !== MOVETYPE_TOSS && e.kMovetype[k1] !== MOVETYPE_BOUNCE)) return null;
  const v = lastSpeed(k0, k1, ft[f], (i) => ft[e.kFrame[i]], (i) => [e.kox[i], e.koy[i], e.koz[i]]);
  if (!v || Math.hypot(...v.speed) < 5) return null;
  const kind = e.kMovetype[k1] === MOVETYPE_BOUNCE ? 'grenade' : 'weapon';
  v.speed[2] -= (GRAVITY * (kind === 'grenade' ? GRENADE_GRAVITY : 1) * v.over) / 2;
  return pathAfter({ origin: freed(0, [e.kox[k1], e.koy[k1], e.koz[k1]], trace), velocity: v.speed, air: true, hull: 0, kind }, trace);
}
