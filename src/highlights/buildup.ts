// The buildup of a clip: what comes before its kills, told so that somebody who was not there knows what is at stake. The clip
// begins earlier, where the round turns into this situation. Then the picture stops and shows who is left on both sides. The map
// from above shows where everybody is, and comes down into the player's eyes; when the fight goes on at once, time all but
// stands still meanwhile. A long wait goes by fast, from above as well. A
// line of faces at the top says who is still there, and at the end the picture stops once more and says how it ended.
//
//   their last ones fall | pause | from above | the player's eyes ... a wait, from above ... the kills | pause
//
// All of it is worked out from the demo and laid on the clip as ordinary edits (pauses, cameras, the speed line, the line of
// faces), so it can be moved, changed or taken off like anything else on the Edit screen.
// Pure functions (no DOM), so the tests run them in Node.
import type { DemoTimeline, RoundInfo } from '../contract/types.ts';
import { outputLength } from '../clips/speed.ts';
import { BOMB_WORK, calmEdge, fightsOf } from './detect.ts';
import { coverMore, MIN_PIECE, newId, partsOf, round3, sameTime } from './edit.ts';
import { addHold } from './holds.ts';
import { hasSpeed } from './speedline.ts';
import type { DraftItem, Highlight, HighlightEffect, SpeedPoint, Stretch } from './types.ts';

/** What its button says. */
export const BUILDUP_TITLE = 'The clip begins earlier, stops to show who is left on both sides, and goes on with the map from above. Long waits go by fast, and it ends on how the round turned out. Everything of it can be changed afterwards';

/** Seconds of the demo, where it does not say anything else. */
export const BUILDUP = {
  /** Where the story of a player who is left alone begins: so much before the last one of the team falls, and before the one
   *  ahead of that when they fall this close to each other, going back so far in all. */
  before: 4, beforeDeath: 2.5, deathsApart: 5, deathsAll: 6,
  /** From that moment on: so long the last death is seen and heard, and the picture stops this soon at the latest. */
  after: 0.7, atLatest: 2,
  /** Without such a moment the picture stops so soon after the clip has begun. */
  opening: 1.2,
  /** The map from above after the pause: as long as this, at the least; how fast; and the time in the player's eyes that is left
   *  before the first fight. */
  map: 5.5, mapLeast: 2.2, mapSpeed: 1.5, eyes: 2.5,
  /** Without the room for that: so much of the demo, so slowly that it takes three seconds of video. */
  slow: 0.3, slowSpeed: 0.1, slowDown: 0.09,
  /** A wait: what is this close to a fight is no part of it (after the map somewhat more), and a shorter one plays as it is. */
  beside: 3, afterMap: 4, waitLeast: 8,
  /** Of a longer wait only the end is shown; less of it when the video gets longer than `long` (seconds of video). The speed
   *  is what gives a wait about so many seconds of video. */
  waitMost: [24, 16, 10], long: 60, waitVideo: 3.5, fastest: 4, slowest: 2,
  /** The shots that lead to a kill belong to it: each so soon after the one before, and so long in all. */
  shotsApart: 1.5, shotsAll: 5,
  /** The camera comes down in so much demo time at the end of the map, and at the end of a wait, where it slows down. */
  down: 1.2, downFast: 2, speedUp: 1,
  /** The pause shows more players for longer (seconds of video: with nobody, and for each enemy). */
  pause: 2.6, perEnemy: 0.2, result: 2.7, perFallen: 0.14,
};

/** The map from above over a stretch. 'map': after the pause, as fast as `speed`; 'slow': the same where there is no room for
 *  it; 'wait': it goes from normal speed up to `speed` and back. */
export interface FromAbove extends Stretch { kind: 'map' | 'slow' | 'wait'; flyIn: number; speed: number }

export interface Buildup {
  /** The parts of the demo that are shown, in order. */
  parts: Stretch[];
  pause: { time: number; seconds: number };
  above: FromAbove[];
  result: { time: number; seconds: number };
}

/** The moment from which a player was the last one of the team, with living enemies: null when that never was so. */
export function leftAlone(tl: DemoTimeline, slot: number, round: RoundInfo): { time: number; enemies: number } | null {
  for (const k of tl.kills.filter((x) => x.round === round.number && x.time <= round.endTime).sort((a, b) => a.time - b.time)) {
    const at = k.time + 0.01, team = tl.teamAt(slot, at);
    if (k.victim === slot) return null;
    if ((team !== 'T' && team !== 'CT') || tl.teamAt(k.victim, k.time - 0.01) !== team) continue;
    const mates = tl.aliveAt(team, at);
    if (!mates.includes(slot)) return null;
    if (mates.length > 1) continue;
    const enemies = tl.aliveAt(team === 'T' ? 'CT' : 'T', at).length;
    return enemies ? { time: k.time, enemies } : null;
  }
  return null;
}

/** The first moment in [from, to] at which the player is in no fight, a little before and after it as well. */
function calmIn(fights: readonly number[], from: number, to: number): number | null {
  for (let t = from; t <= to + 1e-6; t += 0.1) if (!fights.some((f) => f > t - 0.3 && f < t + 0.5)) return t;
  return null;
}

const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));

/** The buildup for a clip; null when it lies in no round, so that there is nothing to tell. */
export function buildupOf(tl: DemoTimeline, h: Pick<Highlight, 'slot' | 'round' | 'kills' | 'start' | 'end' | 'waits' | 'whole'>): Buildup | null {
  const B = BUILDUP, { slot } = h, i = tl.rounds.findIndex((r) => r.number === h.round), round = tl.rounds[i];
  if (!round) return null;
  const fights = fightsOf(tl, slot), work = tl.bombEvents.filter((b) => b.slot === slot && BOMB_WORK.has(b.type)).map((b) => b.time);
  const alone = leftAlone(tl, slot, round), inClip = (t: number): boolean => t >= h.start && t <= h.end;
  // (somebody fell between that moment and the clip: it is another situation by then)
  const same = !!alone && alone.time >= round.freezeEndTime && !tl.kills.some((k) => k.round === round.number && k.time > alone.time && k.time < h.start);
  const clutch = same && [...h.kills.map((k) => k.time), ...work.filter(inClip), ...(inClip(round.endTime) ? [round.endTime] : [])].some((t) => t > alone.time + 0.3) ? alone : null;
  const floor = Math.min(h.start, Math.max(tl.info.startTime, round.freezeEndTime - 1)), next = tl.rounds[i + 1]?.startTime ?? Infinity;
  // (not into the next round: there the question is another one)
  const end = round3(Math.min(next - 0.05, clutch ? Math.max(h.end, Math.min(round.endTime + 2, tl.info.endTime)) : h.end));
  if (!(end > h.start + 1)) return null;
  /** What the clip is about. */
  const acts = [...h.kills.map((k) => k.time), ...work, ...(round.endTime <= end ? [round.endTime] : [])].filter((t) => t >= Math.min(h.start, clutch?.time ?? h.start) && t <= end);
  const busy = [...new Set([...fights, ...acts])].sort((a, b) => a - b);

  let start: number, pause: number;
  /** What the clip leaves out already, before the story begins. */
  let early: Stretch[] = [];
  if (clutch) {
    const first = acts.reduce((a, t) => (t > clutch.time + 0.05 ? Math.min(a, t) : a), end), latest = Math.min(clutch.time + B.atLatest, first - 0.2);
    pause = calmIn(busy, clutch.time + B.after, latest) ?? calmIn(busy, clutch.time + 0.3, latest) ?? Math.max(clutch.time + 0.05, Math.min(clutch.time + B.after, first - 0.1));
    const team = tl.teamAt(slot, clutch.time), deaths = tl.kills.filter((k) => k.round === round.number && k.time < clutch.time && k.victim !== slot && tl.teamAt(k.victim, k.time - 0.01) === team).map((k) => k.time).sort((a, b) => b - a);
    let from = clutch.time;
    for (const t of deaths) { if (from - t > B.deathsApart || clutch.time - t > B.deathsAll) break; from = t; }
    const near = Math.max(floor, Math.min(from - B.beforeDeath, clutch.time - B.before));
    const lead = calmEdge(fights, near, Math.max(floor, near - 3), 1);
    start = Math.min(h.start, lead);
    if (!h.whole) early = (h.waits ?? []).map((w) => ({ start: w.start, end: round3(Math.min(w.end, lead)) })).filter((w) => w.end - w.start > MIN_PIECE);
  } else {
    // (the fight that comes first in the clip, and the one before that, which stays out of it)
    const first = busy.find((t) => t >= h.start) ?? end, before = [...busy].reverse().find((t) => t < h.start) ?? -Infinity;
    start = clamp(first - B.eyes - B.map - B.opening, Math.min(h.start, Math.max(floor, before + 1)), h.start);
    pause = start + Math.min(B.opening, (first - start) * 0.25);
  }
  start = round3(start);
  pause = round3(clamp(pause, start, end - 2 * MIN_PIECE));

  const above: FromAbove[] = [], later = busy.filter((t) => t > pause + 0.05 && t <= end);
  let at = pause, beside = B.eyes;
  const mapEnd = Math.min(pause + B.map, (later[0] ?? end) - B.eyes);
  if (mapEnd - pause >= B.mapLeast) {
    const length = mapEnd - pause - 0.05;
    above.push({ start: round3(pause + 0.05), end: round3(mapEnd), flyIn: B.down, speed: nice(clamp(length / (B.map / B.mapSpeed), 1, B.mapSpeed)), kind: 'map' });
    at = mapEnd;
    beside = B.afterMap;
  } else if ((later[0] ?? end) - pause > B.slow + 0.1) above.push({ start: round3(pause + 0.05), end: round3(pause + 0.05 + B.slow), flyIn: B.slowDown, speed: B.slowSpeed, kind: 'slow' });
  const told = acts.filter((t) => t > pause + 0.05).sort((a, b) => a - b).map((t): Stretch => {
    if (!h.kills.some((k) => k.time === t)) return { start: t, end: t };
    let from = t;
    for (const f of [...fights].reverse()) if (f < from) { if (from - f > B.shotsApart || t - f > B.shotsAll) break; from = f; }
    return { start: Math.max(pause, from), end: t };
  });
  const waits = (most: number): { above: FromAbove[]; cuts: Stretch[] } => {
    const out = { above: [...above], cuts: [...early] };
    let last = at, room = beside;
    for (const act of told) {
      let a = last + room;
      const b = act.start - B.beside;
      if (b - a >= B.waitLeast) {
        if (b - a > most) { out.cuts.push({ start: round3(a), end: round3(b - most) }); a = b - most; }
        out.above.push({ start: round3(a), end: round3(b), flyIn: B.downFast, speed: nice(clamp((b - a) / B.waitVideo, B.slowest, B.fastest)), kind: 'wait' });
      }
      if (act.end > last) { last = act.end; room = B.beside; }
    }
    return out;
  };
  let made = waits(B.waitMost[0]);
  for (const most of B.waitMost.slice(1)) if (lengthOf(start, end, made) > B.long) made = waits(most);
  const parts = partsOf({ start, end, waits: made.cuts }), enemies = tl.aliveAt(tl.teamAt(slot, pause) === 'T' ? 'CT' : 'T', pause).length;
  const fell = tl.kills.filter((k) => k.round === round.number && k.time > pause && k.time <= end).length;
  const seconds = (base: number, each: number, n: number): number => Math.round((base + each * n) * 10) / 10;
  return { parts, pause: { time: pause, seconds: seconds(B.pause, B.perEnemy, enemies) }, above: made.above, result: { time: round3(parts[parts.length - 1].end - 0.05), seconds: seconds(B.result, B.perFallen, fell) } };
}

/** A speed without odd decimals: 1.25x, not 1.23x. */
const nice = (speed: number): number => Math.round(speed * 20) / 20;

/** Seconds of video from start to end without what is cut out, and without the pauses. */
function lengthOf(start: number, end: number, { above, cuts }: { above: readonly FromAbove[]; cuts: Stretch[] }): number {
  const line = { points: speedOf(above), keepLength: false };
  return partsOf({ start, end, waits: cuts }).reduce((n, p) => n + outputLength(line, p.start, p.end), 0);
}

/** The points of a speed line that plays these stretches at their speeds, and the rest as it is recorded. */
function speedOf(above: readonly FromAbove[]): SpeedPoint[] {
  const B = BUILDUP, point = (time: number, speed: number): SpeedPoint => ({ id: newId('sp-'), time: round3(time), speed, easeIn: 0, easeOut: 0 });
  return above.filter((x) => x.speed !== 1).flatMap((x) => [point(x.start, 1), point(x.start + (x.kind === 'wait' ? B.speedUp : 0), x.speed),
    // (back to normal speed on the way down, or at its end)
    ...(x.kind === 'slow' ? [point(x.end, x.speed), point(x.end, 1)] : [point(x.end - x.flyIn, x.speed), point(x.end, 1)])]);
}

/** These pieces are a clip as it was found, or as it was trimmed on the Clips screen: nobody has done anything in them. */
export function isPlain(pieces: readonly DraftItem[], h: Highlight): boolean {
  const parts = partsOf(h);
  return !pieces.length || (pieces.length === parts.length && pieces.every((p, i) => !p.effects.length && !p.speed && sameTime(p.start, parts[i].start) && sameTime(p.end, parts[i].end)));
}

/**
 * The pieces of a clip with its buildup. A plain clip gets the parts that the buildup wants. In one that somebody has worked on
 * everything stays as it is: it begins earlier, and gets what has room between the edits that are there.
 */
export function withBuildup(b: Buildup, h: Highlight, pieces: readonly DraftItem[], plain = isPlain(pieces, h)): DraftItem[] {
  const { slot } = h, marks = pieces.flatMap((p) => p.markers ?? []), story = b.parts[b.parts.length - 1].end;
  const out: DraftItem[] = !plain ? structuredClone([...pieces]) : b.parts.map((p, i) => {
    const first = i ? undefined : pieces[0], markers = marks.filter((m) => m.time >= p.start && m.time <= p.end);
    return { ...(first?.id ? { id: first.id } : {}), ...(first?.transitionIn ? { transitionIn: first.transitionIn } : {}), ...p, effects: [], ...(markers.length ? { markers } : {}) };
  });
  // (a kill that is shown once more after the clip is no part of its story)
  const told = out.filter((p, i) => !out.slice(0, i).some((x) => Math.min(x.end, p.end) - Math.max(x.start, p.start) > 0.3)), first = told[0], last = told[told.length - 1];
  const longer = (p: DraftItem, to: Partial<Stretch>): void => { const was = { start: p.start, end: p.end }; Object.assign(p, to); coverMore(p, was); };
  if (b.parts[0].start < first.start) longer(first, { start: b.parts[0].start });
  if (story > last.end) longer(last, { end: story });
  for (const p of told) {
    const inside = b.above.filter((x) => x.start >= p.start && x.end <= p.end && !p.effects.some((e) => e.type === 'camera' && e.start < x.end && e.end > x.start));
    // (a clip with speeds of its own keeps them, and then its waits are not from above either)
    const own = hasSpeed(p.speed), use = inside.filter((x) => !own || x.kind === 'map');
    p.effects.push(...use.map((x): HighlightEffect => ({ id: newId('fx-'), type: 'camera', mode: 'above', slot, start: x.start, end: x.end, move: { flyIn: x.flyIn } })));
    if (!p.effects.some((e) => e.type === 'alive')) p.effects.push({ id: newId('fx-'), type: 'alive', start: b.pause.time, end: story });
    const line = { points: own ? p.speed!.points : speedOf(use), keepLength: false, ...(p.speed?.holds ? { holds: p.speed.holds } : {}) };
    if (b.pause.time >= p.start && b.pause.time < p.end) addHold(line, b.pause.time, p, { kind: 'situation' }, b.pause.seconds).hideHud = true;
    if (p === last) addHold(line, p.end - 0.05, p, { kind: 'result', since: b.pause.time }, b.result.seconds).hideHud = true;
    if (line.points.length || 'holds' in line) p.speed = line;
  }
  return out;
}
