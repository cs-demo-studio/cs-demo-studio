// The map from above: a camera high over the players that looks straight down. Of every place of the map one sees the floor
// that is played on and what stands on it, up to a player's head: roofs, upper floors and the tops of the walls are left out
// (playedGround). It needs no keys: it shows everybody who is alive, and the bomb, all through its span, and goes along as they
// move. It can end at one player (flyIn): the camera comes down to him in the last seconds, and the first person view opens out
// of his place (the circle is drawn by the compositor).
//
// Like the other cameras it is a pure function of demo time: the whole way over the span is worked out once from the demo and
// then read at any moment, so the preview can scrub and an export may draw its frames in any order. No DOM and no Three.js.
import type { Vec3 } from '../contract/types.ts';

/** What the camera asks about the demo and the map. */
export interface AboveWorld {
  /** Where the living players are (the middle of the body) that the demo knows at that moment. */
  livingAt(time: number): { slot: number; at: Vec3 }[];
  /** Where the planted bomb is, while it is there. */
  bombAt(time: number): Vec3 | null;
  /** How much of the line from `from` to `to` is free before it hits the map: 1 = all of it. */
  trace(from: Vec3, to: Vec3): number;
}

/** The camera at one moment. */
export interface AboveView {
  /** The place of the map in the middle of the picture. */
  x: number;
  y: number;
  /** Units of the map from the left edge of the picture to the right one. */
  wide: number;
  /** The floors that are shown, worked out from where the player is. Null: everything there is. */
  ground: Ground | null;
  /** The map is turned by a quarter: north is at the right edge of the picture and not at the top. */
  turned: boolean;
  /** 0..1 how far the camera has come down to the player. */
  down: number;
}

export interface AboveSpec {
  /** The player it is about. */
  slot: number;
  start: number;
  end: number;
  /** Demo seconds at the end in which the camera comes down to the player; 0 = it stays up. */
  flyIn: number;
  /** Which way round the map is, when that is settled already (aboveTurned). */
  turned?: boolean;
}

/** The camera is so high that the map looks flat (units above height 0). */
export const ABOVE_HIGH = 24000;
/** From the middle of a player's body to over his head. */
export const ABOVE_HEAD = 36;
/** At least so much of the map is in the picture, and so much where the camera has come down to a player. */
export const ABOVE_LEAST = 2000;
export const ABOVE_NEAR = 620;
/** Room around the players, as a share of the picture's height, at the sides and at the top and bottom (names, the line with who
 *  is left, and a caption are there). */
const SIDE = 0.2, TOP = 0.15;
/** The way over the span is worked out at this many moments a second, and at most so many. */
const STEPS = 4, STEPS_MOST = 240;

const clamp01 = (x: number): number => Math.min(1, Math.max(0, x));
const ease = (x: number): number => { const v = clamp01(x); return v * v * (3 - 2 * v); };

/** Where a place of the world is in a picture of w x h pixels, and how many pixels a unit takes there. */
export function aboveAt(view: AboveView, p: Vec3, w: number, h: number): { x: number; y: number; scale: number } {
  // (the picture is measured at height 0; what is nearer to the camera is a hair larger)
  const scale = (w / view.wide) * (ABOVE_HIGH / (ABOVE_HIGH - p[2])), dx = (p[0] - view.x) * scale, dy = (p[1] - view.y) * scale;
  return view.turned ? { x: w / 2 + dy, y: h / 2 + dx, scale } : { x: w / 2 + dx, y: h / 2 - dy, scale };
}

/** The same camera in the terms of the others. */
export function abovePose(view: AboveView): { origin: Vec3; angles: Vec3 } {
  return { origin: [view.x, view.y, ABOVE_HIGH], angles: [90, view.turned ? 180 : 90, 0] };
}

/** The way a player looks, as an angle in the picture (0 = to the right, clockwise). */
export function aboveAngle(view: AboveView, yaw: number): number {
  const a = (yaw * Math.PI) / 180;
  return view.turned ? Math.atan2(Math.cos(a), Math.sin(a)) : Math.atan2(-Math.sin(a), Math.cos(a));
}

/** What has to be in the picture at each moment of a span: [x0, x1, y0, y1]. Null when nobody is known. */
function boxesOf(world: AboveWorld, spec: AboveSpec): { boxes: [number, number, number, number][]; moments: { slot: number; at: Vec3 }[][] } | null {
  const span = spec.end - spec.start;
  if (!(span > 0)) return null;
  const n = Math.max(6, Math.min(STEPS_MOST, Math.ceil(span * STEPS))) + 1, at = (i: number): number => spec.start + (span * i) / (n - 1);
  const moments = Array.from({ length: n }, (_, i) => world.livingAt(at(i))), first = moments.flat()[0]?.at;
  if (!first) return null;
  const boxes: [number, number, number, number][] = [];
  for (let i = 0; i < n; i++) {
    const bomb = world.bombAt(at(i)), places = [...moments[i].map((p) => p.at), ...(bomb ? [bomb] : [])];
    if (!places.length) { boxes.push(boxes[i - 1] ?? [first[0], first[0], first[1], first[1]]); continue; }
    const xs = places.map((p) => p[0]), ys = places.map((p) => p[1]);
    boxes.push([Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]);
  }
  return { boxes, moments };
}

/** Units of the map the picture has to be wide for a box to be in it, with room around it. */
function widthFor(b: readonly number[], turned: boolean, aspect: number): number {
  const [across, down] = turned ? [b[3] - b[2], b[1] - b[0]] : [b[1] - b[0], b[3] - b[2]];
  return Math.max(ABOVE_LEAST * Math.min(1, aspect), across / (1 - 2 * SIDE / aspect), (down / (1 - 2 * TOP)) * aspect);
}

/** The way round in which the map fits better into the pictures of these spans together: inside a clip it stays the same. */
export function aboveTurned(world: AboveWorld, specs: readonly AboveSpec[], aspect: number): boolean {
  const all = specs.flatMap((s) => boxesOf(world, s)?.boxes ?? []), total = (turned: boolean): number => all.reduce((sum, b) => sum + widthFor(b, turned, aspect), 0);
  return total(true) < total(false);
}

/**
 * The camera over a span, for a picture of `aspect` (width / height). Null when the demo knows nobody there. The result gives the
 * view at any demo time of the span.
 */
export function aboveWay(world: AboveWorld, spec: AboveSpec, aspect: number): ((time: number) => AboveView) | null {
  const known = aspect > 0 ? boxesOf(world, spec) : null;
  if (!known) return null;
  const { boxes, moments } = known, n = boxes.length, span = spec.end - spec.start;
  const width = (b: readonly number[], turned: boolean): number => widthFor(b, turned, aspect), turned = spec.turned ?? aboveTurned(world, [spec], aspect);
  // the middle goes along softly; the width is never less than what is needed near that moment
  const soft = Math.min(3, Math.max(0.4, span * 0.1)), reach = Math.ceil((soft * 2 * (n - 1)) / span);
  const smooth = (value: (i: number) => number): number[] => boxes.map((_, i) => {
    let sum = 0, weight = 0;
    for (let k = -reach; k <= reach; k++) {
      const g = Math.exp(-(((k * span) / (n - 1) / soft) ** 2));
      sum += value(Math.min(n - 1, Math.max(0, i + k))) * g;
      weight += g;
    }
    return sum / weight;
  });
  const near = Math.max(1, Math.round(reach / 2)), widest = boxes.map((_, i) => Math.max(...boxes.slice(Math.max(0, i - near), i + near + 1).map((b) => width(b, turned))));
  const xs = smooth((i) => (boxes[i][0] + boxes[i][1]) / 2), ys = smooth((i) => (boxes[i][2] + boxes[i][3]) / 2), wides = smooth((i) => widest[i]);
  const he = moments.flat().find((p) => p.slot === spec.slot)?.at, ground = groundFor(world, he ?? moments.flat()[0].at, moments[0].map((p) => p.at));
  const read = (list: number[], k: number): number => { const i = Math.min(n - 2, Math.floor(k)); return list[i] + (list[i + 1] - list[i]) * (k - i); };
  // (down to somebody who is still there at the end, or not at all)
  const flyIn = world.livingAt(spec.end - 1e-3).some((p) => p.slot === spec.slot) ? Math.min(Math.max(0, spec.flyIn), span) : 0;
  return (time) => {
    const k = clamp01((time - spec.start) / span) * (n - 1), view: AboveView = { x: read(xs, k), y: read(ys, k), wide: read(wides, k), ground, turned, down: 0 };
    const down = flyIn > 0 ? ease((time - (spec.end - flyIn)) / flyIn) : 0, at = down > 0 ? world.livingAt(time).find((p) => p.slot === spec.slot) : undefined;
    if (!at) return view;
    // (the size changes evenly for the eye, and the middle as much as the size has changed)
    const to = ABOVE_NEAR * Math.min(1, aspect), wide = Math.exp(Math.log(view.wide) + (Math.log(to) - Math.log(view.wide)) * down), moved = view.wide > to ? clamp01((view.wide - wide) / (view.wide - to)) : down;
    return { ...view, x: view.x + (at.at[0] - view.x) * moved, y: view.y + (at.at[1] - view.y) * moved, wide, down };
  };
}

// ---------------------------------------------------------------- the ground that is played on

/** The floors of a map that can be reached, in squares: the height of each, NO_FLOOR where nobody can be. Row by row from the
 *  lowest y; (x, y) is the corner of the first one. */
export interface Ground { x: number; y: number; cell: number; w: number; h: number; floor: Float32Array; /** The highest floor. */ top: number }

export const NO_FLOOR = -99999;
/** So much over a floor is shown: a standing player, crates and low walls. */
export const ABOVE_ROOM = 76;
/** The squares in which the way is looked for, and the ones of the result. */
const STEP = 64, CELL = STEP / 2;
/** What a player gets over (a jump, stairs, somebody's shoulders), and how far down he may fall. */
const UP = 72, DOWN = 600;

/**
 * The ground of a map that is played on: from where players are over everything they could walk, jump or fall to. What lies
 * around a map (hills, roofs, the box of the sky) is behind walls and not part of it. Where one floor lies over another it is
 * the one that is reached first from the first place, so the player's own. `trace`: as AboveWorld.trace, against the map.
 */
export function playedGround(from: readonly Vec3[], trace: AboveWorld['trace'], most = 40_000): Ground | null {
  const known = new Map<number, Vec3>(), todo: number[] = [], key = (i: number, k: number): number => (i + 4096) * 8192 + (k + 4096);
  const put = (i: number, k: number, p: Vec3): void => { const n = key(i, k); if (!known.has(n) && known.size < most) { known.set(n, p); todo.push(n); } };
  /** Somebody at p goes to (x, y): the middle of his body there, null when he cannot. */
  const go = (p: Vec3, x: number, y: number): Vec3 | null => {
    for (const up of [0, UP / 2, UP]) {
      const z = p[2] + up;
      if (up && trace(p, [p[0], p[1], z]) < 1) return null;
      if (trace([p[0], p[1], z], [x, y, z]) < 1) continue;
      const fall = trace([x, y, z], [x, y, z - DOWN]);
      return fall < 1 ? [x, y, z - DOWN * fall + ABOVE_HEAD] : null;
    }
    return null;
  };
  let done = 0;
  for (const p of from) {
    put(Math.floor(p[0] / STEP), Math.floor(p[1] / STEP), p);
    for (; done < todo.length; done++) {
      const n = todo[done], at = known.get(n)!, i = Math.floor(n / 8192) - 4096, k = (n % 8192) - 4096;
      for (const [di, dk] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        if (known.has(key(i + di, k + dk))) continue;
        const there = go(at, (i + di + 0.5) * STEP, (k + dk + 0.5) * STEP);
        if (there) put(i + di, k + dk, there);
      }
    }
  }
  if (!known.size) return null;
  let i0 = Infinity, i1 = -Infinity, k0 = Infinity, k1 = -Infinity;
  for (const n of known.keys()) { const i = Math.floor(n / 8192) - 4096, k = (n % 8192) - 4096; i0 = Math.min(i0, i); i1 = Math.max(i1, i); k0 = Math.min(k0, k); k1 = Math.max(k1, k); }
  const w = (i1 - i0 + 3) * 2, h = (k1 - k0 + 3) * 2, x0 = (i0 - 1) * STEP, y0 = (k0 - 1) * STEP;
  let floor: Float32Array = new Float32Array(w * h).fill(NO_FLOOR), top = -Infinity;
  for (const [n, p] of known) {
    const i = Math.floor(n / 8192) - 4096, k = (n % 8192) - 4096;
    for (let a = 0; a < 2; a++) for (let b = 0; b < 2; b++) {
      // (a ledge goes through many squares: each quarter has its own floor)
      const x = (i + 0.25 + 0.5 * a) * STEP, y = (k + 0.25 + 0.5 * b) * STEP, z = Math.max(p[2], go(p, x, y)?.[2] ?? -Infinity) - ABOVE_HEAD;
      floor[((k - k0 + 1) * 2 + b) * w + (i - i0 + 1) * 2 + a] = z;
      top = Math.max(top, z);
    }
  }
  // (the edge of a floor can lie in a square whose middle is in the wall)
  for (let round = 0; round < 2; round++) {
    const was = floor.slice();
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (was[y * w + x] !== NO_FLOOR) continue;
      let z = NO_FLOOR;
      for (let b = Math.max(0, y - 1); b <= Math.min(h - 1, y + 1); b++) for (let a = Math.max(0, x - 1); a <= Math.min(w - 1, x + 1); a++) z = Math.max(z, was[b * w + a]);
      floor[y * w + x] = z;
    }
  }
  return { x: x0, y: y0, cell: CELL, w, h, floor, top };
}

/** The floor at a place, NO_FLOOR where there is none. */
export function floorAt(g: Ground, x: number, y: number): number {
  const i = Math.floor((x - g.x) / g.cell), k = Math.floor((y - g.y) / g.cell);
  return i >= 0 && k >= 0 && i < g.w && k < g.h ? g.floor[k * g.w + i] : NO_FLOOR;
}

/** Every stretch of a demo that begins on the same floor shows the same ground: it takes some tenths of a second to find. */
const grounds = new WeakMap<AboveWorld, Ground[]>();
function groundFor(world: AboveWorld, he: Vec3, others: readonly Vec3[]): Ground | null {
  const list = grounds.get(world) ?? [], there = list.find((g) => Math.abs(floorAt(g, he[0], he[1]) + ABOVE_HEAD - he[2]) < ABOVE_ROOM);
  if (there) return there;
  const made = playedGround([he, ...others], world.trace);
  if (made) grounds.set(world, [...list, made].slice(-6));
  return made;
}

/** The writing over the map goes while the camera comes down: it is gone when a wide picture shows this much of the map from side to
 *  side (units), and an upright one the same from its top to its bottom. */
const WORDS_GONE = 900;

/** How much of the writing is there (0..1), in a picture of `aspect` (width / height). */
export function aboveWords(view: Pick<AboveView, 'wide'>, aspect: number): number {
  return Math.min(1, Math.max(0, (view.wide / Math.min(1, aspect) - WORDS_GONE) / WORDS_GONE));
}
