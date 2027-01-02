// The buildup of a clip: what comes before its kills, told so that somebody who was not there knows what is at stake. The clip
// begins earlier, where the round turns into this situation. Then the picture stops and shows who is left on both sides. The map
// from above shows where everybody is, and comes down into the player's eyes; when the fight goes on at once, time all but
// stands still meanwhile. A long wait goes by fast, from above as well. A
// line of faces at the top says who is still there, and at the end the picture stops once more and says how it ended.
//
//   their last ones fall | pause | from above | the player's eyes ... a wait, from above ... the kills | pause
//
// Here it is worked out from the demo. It is laid on the clip as ordinary edits (pauses, cameras, the speed line, the line of faces:
// ./buildupedits.ts), so it can be moved, changed or taken off like anything else on the Edit screen.
// Pure functions (no DOM), so the tests run them in Node.
import type { DemoTimeline, RoundInfo } from '../contract/types.ts';
import { outputLength } from '../clips/speed.ts';
import { BOMB_WORK, calmEdge, fightsOf } from './detect.ts';
import { MIN_PIECE, newId, partsOf, round3 } from './edit.ts';
import type { Highlight, SpeedPoint, Stretch } from './types.ts';

/** What its button says. */
const BUILDUP_TITLE = 'The clip begins earlier, stops to show who is still alive in both teams, and goes on with the map from above. Long waits go by fast. At the end it shows the kills and who died, in a clutch also how the round went. You can change all of it afterwards';

export const NO_BUILDUP_TITLE = 'There is nothing to tell about this clip. It lies in no round or has kills in two, it is shorter than a second, or where it begins its player is dead already or has nobody to fight';

/** What a buildup is made of. Each of them can be taken off and put on by itself: the pause with who is still alive, the map from above
 *  after it, the long waits that go by fast, the row of faces, and the pause with how it ended. */
export type BuildupPart = 'asked' | 'map' | 'waits' | 'faces' | 'ended';
export type PartSet = ReadonlySet<BuildupPart>;
export const BUILDUP_PARTS: readonly BuildupPart[] = ['asked', 'map', 'waits', 'faces', 'ended'];
export const ALL_PARTS: PartSet = new Set(BUILDUP_PARTS);
/** A clip with these parts has a buildup. With the row of faces alone it has none: somebody can have put that on by hand. */
export const isBuildup = (parts: PartSet): boolean => BUILDUP_PARTS.some((x) => x !== 'faces' && parts.has(x));
/** One of them is a picture that nobody can miss. (Not every clip has a long wait.) */
export const hasPicture = (parts: PartSet): boolean => parts.has('asked') || parts.has('map') || parts.has('ended');
/** What they are called in the box of the buildup. */
export const PART_LABEL: Record<BuildupPart, string> = { asked: 'Who is left', map: 'Map from above', waits: 'Long waits fast', faces: 'Players left', ended: 'How it ended' };

/** What the button "Add buildup" says, when a buildup gets these parts. */
export function buildupTitle(parts: PartSet): string {
  const out = BUILDUP_PARTS.filter((x) => !parts.has(x)).map((x) => PART_LABEL[x]);
  return `${BUILDUP_TITLE}${out.length ? `. Left out, as you ticked it last: ${out.join(', ')}` : ''}`;
}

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
  /** What it is made of. */
  of: PartSet;
  /** The parts of the demo that are shown, in order. */
  parts: Stretch[];
  pause: { time: number; seconds: number };
  above: FromAbove[];
  /** The pause with how it ended: at the end of the clip, or of the round when the clip goes on after that. */
  result: { time: number; seconds: number };
  /** The story ends before this: the next round begins there. */
  border: number;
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

export type Tellable = Pick<Highlight, 'slot' | 'round' | 'kind' | 'badges' | 'kills' | 'start' | 'end' | 'autoEnd' | 'waits' | 'whole'>;

/** The round of a clip, as a place in the list of them. (A demo that was made of a clip counts its rounds from one, and the clip keeps the
 *  number that it had in the match.) */
function roundOf(tl: DemoTimeline, h: Tellable): number {
  const own = tl.rounds.findIndex((r) => r.number === h.round), [kill] = h.kills, from = kill?.time ?? h.start, to = kill?.time ?? h.end;
  const has = (i: number): boolean => to >= tl.rounds[i].startTime && from < (tl.rounds[i + 1]?.startTime ?? Infinity);
  return !(h.round > 0) || (own >= 0 && has(own)) ? own : tl.rounds.findIndex((_, i) => has(i));
}

/** The buildup for a clip; null when there is no story to tell: the clip lies in no round or has kills in two, it is shorter than a
 *  second, or its player is dead or has nobody to fight where the picture would stop. */
export function buildupOf(tl: DemoTimeline, h: Tellable, of: PartSet = ALL_PARTS): Buildup | null {
  // (the clip begins earlier for the pause and the map; without them it begins where it did)
  const lead = of.has('asked') || of.has('map'), raw = h.whole ? [] : h.waits ?? [];
  const B = BUILDUP, { slot } = h, i = roundOf(tl, h), round = tl.rounds[i], next = tl.rounds[i + 1]?.startTime ?? Infinity;
  if (!round || h.kills.some((k) => k.time < round.startTime || k.time >= next)) return null;
  const border = round3(next - 0.05), own = h.kind === 'manual' || h.end > h.autoEnd + 0.01;
  const fights = fightsOf(tl, slot), work = tl.bombEvents.filter((b) => b.slot === slot && BOMB_WORK.has(b.type)).map((b) => b.time);
  const alone = leftAlone(tl, slot, round), inClip = (t: number): boolean => t >= h.start && t <= h.end, kills = h.kills.map((k) => k.time);
  // (somebody fell between that moment and the clip: it is another situation by then)
  const same = !!alone && alone.time >= round.freezeEndTime && !tl.kills.some((k) => k.round === round.number && k.time > alone.time && k.time < h.start);
  // the clip is a clutch, or its kills begin after that moment (and not before it: then it is about something else)
  const named = h.kind === 'clutch' || h.badges.some((b) => / clutch$/.test(b));
  const clutch = same && [...kills, ...work.filter(inClip), ...(named && inClip(round.endTime) ? [round.endTime] : [])].some((t) => t > alone.time) && (named || !kills.some((t) => t <= alone.time)) ? alone : null;
  const from = Math.max(h.start, round.startTime), floor = Math.min(from, Math.max(tl.info.startTime, round.freezeEndTime - 1));
  // the story ends with the clip, a clutch with the round, and nothing of it is in the next round. A clip that somebody has marked or
  // pulled out into that one goes on after it all the same
  const end = round3(Math.min(border, clutch && of.has('ended') ? Math.max(h.end, Math.min(round.endTime + 2, tl.info.endTime)) : h.end)), close = own || !of.has('ended') ? Math.max(end, h.end) : end;
  if (!(end > from + 1)) return null;
  /** What the clip is about, and every other kill of the player that is in it. */
  const his = new Set([...kills, ...tl.kills.filter((k) => k.killer === slot && k.victim !== slot && !k.teamKill && k.round === round.number).map((k) => k.time)]);
  const acts = [...his, ...work, ...(round.endTime <= end ? [round.endTime] : [])].filter((t) => t >= Math.min(from, clutch?.time ?? from) && t <= end);
  const busy = [...new Set([...fights, ...acts])].sort((a, b) => a - b);

  /** `edge`: what the clip leaves out already before that stays out. */
  let start: number, pause: number, edge = from;
  if (clutch) {
    const first = acts.reduce((a, t) => (t > clutch.time ? Math.min(a, t) : a), end), latest = Math.min(clutch.time + B.atLatest, first - 0.2);
    pause = calmIn(busy, clutch.time + B.after, latest) ?? calmIn(busy, clutch.time + 0.3, latest) ?? clutch.time + Math.max(0.005, Math.min(B.after, (first - clutch.time) / 2));
    const team = tl.teamAt(slot, clutch.time), deaths = tl.kills.filter((k) => k.round === round.number && k.time < clutch.time && k.victim !== slot && tl.teamAt(k.victim, k.time - 0.01) === team).map((k) => k.time).sort((a, b) => b - a);
    let falls = clutch.time;
    for (const t of deaths) { if (falls - t > B.deathsApart || clutch.time - t > B.deathsAll) break; falls = t; }
    const near = Math.max(floor, Math.min(falls - B.beforeDeath, clutch.time - B.before));
    edge = calmEdge(fights, near, Math.max(floor, near - 3), 1);
    start = lead ? Math.min(from, edge) : from;
  } else {
    // (the fight that comes first in the clip, and the one before that, which stays out of it)
    const first = busy.find((t) => t >= from) ?? end, before = [...busy].reverse().find((t) => t < from) ?? -Infinity;
    start = lead ? clamp(first - B.eyes - (of.has('map') ? B.map : 0) - B.opening, Math.min(from, Math.max(floor, before + 1)), from) : from;
    pause = lead ? start + Math.min(B.opening, (first - start) * 0.25) : start;
  }
  start = round3(start);
  pause = round3(clamp(pause, start, end - 2 * MIN_PIECE));
  const team = tl.teamAt(slot, pause), side = team === 'T' ? 'CT' : 'T', enemies = tl.aliveAt(side, pause).length;
  if (!enemies || !tl.aliveAt(team, pause).includes(slot)) return null;

  const above: FromAbove[] = [], later = busy.filter((t) => t > pause && t <= end);
  let at = pause, beside = B.eyes;
  const mapEnd = Math.min(pause + B.map, (later[0] ?? end) - B.eyes);
  if (!of.has('map')) { /* (from the pause on through the eyes) */ } else if (mapEnd - pause >= B.mapLeast) {
    const length = mapEnd - pause;
    above.push({ start: round3(pause + 0.001), end: round3(mapEnd), flyIn: B.down, speed: nice(clamp(length / (B.map / B.mapSpeed), 1, B.mapSpeed)), kind: 'map' });
    at = mapEnd;
    beside = B.afterMap;
  } else if ((later[0] ?? end) - pause > B.slow + 0.1) above.push({ start: round3(pause + 0.001), end: round3(pause + B.slow), flyIn: B.slowDown, speed: B.slowSpeed, kind: 'slow' });
  const told = acts.filter((t) => t > pause).sort((a, b) => a - b).map((t): Stretch => {
    if (!his.has(t)) return { start: t, end: t };
    let from = t;
    for (const f of [...fights].reverse()) if (f < from) { if (from - f > B.shotsApart || t - f > B.shotsAll) break; from = f; }
    return { start: Math.max(pause, from), end: t };
  });
  /** What the clip leaves out itself: before the story begins, and after that. */
  const long = (w: Stretch): boolean => w.end - w.start > MIN_PIECE, early = raw.map((w) => ({ start: w.start, end: round3(Math.min(w.end, edge)) })).filter(long);
  const rest = (until: number): Stretch[] => raw.map((w) => ({ start: round3(Math.max(w.start, until)), end: w.end })).filter(long);
  // (a long wait before the first of them, as far as the clip itself does not show it)
  const ahead = { start: round3(at + 0.5), end: round3(from) }, idle = told.length > 0 && told[0].start - B.beside - at - beside >= B.waitLeast && long(ahead) ? [ahead] : [];
  const waits = (most: number): { above: FromAbove[]; cuts: Stretch[] } => {
    // without the fast waits it leaves out what it did before, but for what the pause and the map need of it
    if (!of.has('waits')) return { above: [...above], cuts: lead ? [...early, ...idle, ...rest(Math.max(at + 0.5, idle[0]?.end ?? 0))].sort((x, y) => x.start - y.start) : raw };
    const out = { above: [...above], cuts: clutch ? [...early] : [] };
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
  // (a clip that began in the round before keeps what it shows of that one)
  const parts = partsOf({ start: Math.min(start, h.start), end: close, waits: made.cuts });
  const fell = tl.kills.filter((k) => k.round === round.number && k.time > pause && k.time <= end).length;
  const seconds = (base: number, each: number, n: number): number => Math.round((base + each * n) * 10) / 10;
  return { of, parts, pause: { time: pause, seconds: seconds(B.pause, B.perEnemy, enemies) }, above: made.above, result: { time: round3(end - 0.001), seconds: seconds(B.result, B.perFallen, fell) }, border };
}

/** A speed without odd decimals: 1.25x, not 1.23x. */
const nice = (speed: number): number => Math.round(speed * 20) / 20;

/** Seconds of video from start to end without what is cut out, and without the pauses. */
function lengthOf(start: number, end: number, { above, cuts }: { above: readonly FromAbove[]; cuts: Stretch[] }): number {
  const line = { points: speedOf(above), keepLength: false };
  return partsOf({ start, end, waits: cuts }).reduce((n, p) => n + outputLength(line, p.start, p.end), 0);
}

/** The points of a speed line that plays these stretches at their speeds, and the rest as it is recorded. */
export function speedOf(above: readonly FromAbove[]): SpeedPoint[] {
  const B = BUILDUP, point = (time: number, speed: number): SpeedPoint => ({ id: newId('sp-'), time: round3(time), speed, easeIn: 0, easeOut: 0 });
  return above.filter((x) => x.speed !== 1).flatMap((x) => [point(x.start, 1), point(x.start + (x.kind === 'wait' ? B.speedUp : 0), x.speed),
    // (back to normal speed on the way down, or at its end)
    ...(x.kind === 'slow' ? [point(x.end, x.speed), point(x.end, 1)] : [point(x.end - x.flyIn, x.speed), point(x.end, 1)])]);
}
