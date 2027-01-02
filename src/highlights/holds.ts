// Holds of a speed line as plain data changes: the demo stands still at a moment while the video goes on, with a graphic
// over the picture. Put one in, move it, make it longer, take it out, read it from a file. What a hold does to the clock
// is in src/clips/speed.ts; what a split and a copy of the line do to it is in ./speedline.ts.
// Pure functions (no DOM), so the tests run them in Node.
import type { Hold, HoldCard, SpeedLine } from './types.ts';

/** Seconds of video a hold lasts. */
export const HOLD_MIN = 0.5;
export const HOLD_MAX = 10;
export const HOLD_SECONDS = 3;
/** A playhead this close to a hold (demo seconds) is on it, and two of them are at least this far apart. */
export const HOLD_REACH = 0.05;

type Range = { start: number; end: number };
const round3 = (x: number): number => Math.round(x * 1000) / 1000;
const finite = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);

let idSeq = 0;
function holdId(): string {
  idSeq = (idSeq + 1) % 1e6;
  return `hd-${Date.now().toString(36)}${idSeq.toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
}

export function clampHold(seconds: unknown): number {
  return finite(seconds) ? Math.round(Math.min(HOLD_MAX, Math.max(HOLD_MIN, seconds)) * 100) / 100 : HOLD_SECONDS;
}

/** These holds as a part of a line: nothing when there are none, so that a line without them stays as it was. */
export function withHolds(holds: readonly Hold[] | undefined): { holds?: Hold[] } {
  return holds?.length ? { holds: holds.map((h) => ({ ...h, ...(h.card ? { card: { ...h.card } } : {}) })).sort((a, b) => a.time - b.time) } : {};
}

function withCard(card: unknown): { card?: HoldCard } {
  const kind = (card as Partial<{ kind: string }> | undefined)?.kind;
  return kind === 'situation' || kind === 'result' ? { card: { kind } } : {};
}

/** Holds read from saved data: the ones that can be used. */
export function checkHolds(raw: unknown): Hold[] {
  const out: Hold[] = [];
  for (const h of Array.isArray(raw) ? raw as Partial<Hold>[] : []) {
    if (!h || typeof h !== 'object' || typeof h.id !== 'string' || !h.id || out.some((x) => x.id === h.id) || !finite(h.time) || !finite(h.seconds) || !(h.seconds > 0)) continue;
    out.push({
      id: h.id, time: round3(h.time), seconds: clampHold(h.seconds),
      ...withCard(h.card), ...(h.hideHud === true ? { hideHud: true as const } : {}),
    });
  }
  return out;
}

/** The hold at demo time t, the nearest when there are two that close. */
export function holdAt(line: SpeedLine | undefined, t: number): Hold | null {
  return [...line?.holds ?? []].filter((h) => Math.abs(h.time - t) < HOLD_REACH).sort((a, b) => Math.abs(a.time - t) - Math.abs(b.time - t))[0] ?? null;
}

const LAST_PICTURE = 0.02;
/** What is not on any more in the pause that ends a clip ends this long before it (demo seconds): the cameras of a clip take what is
 *  closer for the same moment. */
export const BEFORE_CLOSE = 0.005;
/** Inside its item. At the end it is a moment before it, because what ends there would not show it, and one that is not even a
 *  picture away from the end goes there: nothing flashes up after it. */
const inside = (t: number, item: Range): number => round3(Math.max(item.start, t > item.end - LAST_PICTURE ? item.end - 0.001 : t));

/** The pause with how it ended that closes an item. */
export function closingHold(it: { end: number; speed?: SpeedLine }): Hold | null {
  return it.speed?.holds?.find((h) => h.card?.kind === 'result' && h.time < it.end && it.end - h.time < 0.06) ?? null;
}

/** A range was cut to the demo it is opened in, `was` its end and `now` it is: a pause that stood at the end does so again. */
export function keepAtEnd(speed: SpeedLine | undefined, was: number, now: number): void {
  if (now !== was) for (const h of speed?.holds ?? []) if (h.time < was && was - h.time < (h.card?.kind === 'result' ? 0.06 : 0.002)) h.time = round3(now - 0.001);
}

/** The end of an item has moved: the pause that closes it goes along. */
export function keepClosing(it: { end: number; speed?: SpeedLine }, closing: Hold | null): void {
  if (!closing) return;
  closing.time = round3(it.end - 0.001);
  it.speed!.holds!.sort((a, b) => a.time - b.time);
}

/** It is in its item. (One that was trimmed off is still there, for when the item gets longer again, and nobody sees it.) */
const plays = (h: Hold, item: Range): boolean => h.time >= item.start && h.time < item.end;

/** A hold at demo time t; one that is there already is given back as it is. One that was trimmed off right there makes room. */
export function addHold(line: SpeedLine, t: number, item: Range, card?: HoldCard, seconds = HOLD_SECONDS): Hold {
  const time = inside(t, item), all = line.holds ?? [], there = holdAt({ ...line, holds: all.filter((h) => plays(h, item)) }, time);
  if (there) return there;
  const h: Hold = { id: holdId(), time, seconds: clampHold(seconds), ...(card ? { card } : {}) };
  line.holds = [...all.filter((x) => plays(x, item) || Math.abs(x.time - time) >= HOLD_REACH), h].sort((a, b) => a.time - b.time);
  return h;
}

/** Another time, length or graphic for a hold. It stays inside its item and never lies on another one. Returns whether
 *  something changed. */
export function changeHold(line: SpeedLine, id: string, to: Partial<Omit<Hold, 'id'>>, item: Range): boolean {
  const h = line.holds?.find((x) => x.id === id);
  if (!h) return false;
  const was = JSON.stringify(h);
  if (finite(to.time)) {
    const time = inside(to.time, item);
    if (!line.holds!.some((x) => x !== h && plays(x, item) && Math.abs(x.time - time) < HOLD_REACH)) h.time = time;
  }
  if (to.seconds !== undefined) h.seconds = clampHold(to.seconds);
  for (const k of ['card', 'hideHud'] as const) if (k in to) { if (to[k]) Object.assign(h, { [k]: to[k] }); else delete h[k]; }
  line.holds!.sort((a, b) => a.time - b.time);
  return JSON.stringify(h) !== was;
}

export function removeHold(line: SpeedLine, id: string): boolean {
  const left = (line.holds ?? []).filter((h) => h.id !== id), gone = left.length !== (line.holds ?? []).length;
  if (left.length) line.holds = left; else delete line.holds;
  return gone;
}
