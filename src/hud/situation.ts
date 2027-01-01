// What a graphic over a clip can say about a moment of a demo: who is left on both sides, with what, the bomb, the time and the
// score, and how it ended. Facts only: what the demo does not say is null and is left out of the picture. (In a player's own
// recording that is always the health of the enemies, and where most of them are.) Pure functions, so the tests run them in Node.
import type { DemoTimeline, KillEvent, PlayerState, RoundInfo, Team, Vec3 } from '../contract/types.ts';
import { stockModelPath } from '../core/serverfiles.ts';
import { playerModelPath } from '../render/players.ts';
import { carries } from './hud.ts';
import { canonicalWeapon } from './sprites.ts';

export type Side = 'T' | 'CT';

export interface Fighter {
  slot: number;
  name: string;
  team: Side;
  /** The name of his player model ("terror", "urban"), '' when it is not known. */
  model: string;
  health: number | null;
  /** The weapon in his hand as the game calls it ("ak47"); while he holds a knife or a grenade the gun he had before. */
  weapon: string | null;
  bomb: boolean;
  kit: boolean;
  /** Where he is and the way he looks; null when he is not in the demo at that moment. */
  at: Vec3 | null;
  yaw: number;
}

export interface Clock { bomb: boolean; left: number }

export interface Situation {
  time: number;
  me: Fighter;
  /** The player of the clip has fallen already: how. They are in none of the numbers then. */
  dead: Fallen | null;
  /** The others of his team who are alive, and the living enemies: these in the order in which they fall in this round, so
   *  that they stand in the same places in every picture of a clip. */
  mates: Fighter[];
  enemies: Fighter[];
  clock: Clock | null;
  /** The score at that moment, and the number of the round (null when the two do not belong together). */
  score: Record<Side, number> | null;
  round: number | null;
  map: string;
}

/** What a player can hold that is no gun. */
const NO_GUN: ReadonlySet<string> = new Set(['knife', 'hegrenade', 'flashbang', 'smokegrenade', 'c4', 'shield']);
/** So far back the last gun is looked for (seconds), and how often. */
const GUN_BACK = 20, GUN_STEP = 0.5;

/** The weapon of a player as the game calls it: servers have their own models ("p_knife_15"). */
function weaponOf(p: PlayerState | null): string | null {
  if (!p?.weapon) return null;
  const stock = p.weaponModel ? stockModelPath(p.weaponModel) : null;
  return canonicalWeapon(stock ? stock.replace(/^.*\/p_|\.mdl$/g, '') : p.weapon);
}

function gunOf(tl: DemoTimeline, slot: number, time: number): string | null {
  const now = weaponOf(tl.playerAt(slot, time));
  if (!now || !NO_GUN.has(now)) return now;
  const from = Math.max(tl.roundAt(time)?.startTime ?? -Infinity, time - GUN_BACK);
  for (let t = time - GUN_STEP; t >= from; t -= GUN_STEP) {
    const w = weaponOf(tl.playerAt(slot, t));
    if (w && !NO_GUN.has(w)) return w;
  }
  return now;
}

export function fighterAt(tl: DemoTimeline, slot: number, time: number, gun = true): Fighter | null {
  const team = tl.teamAt(slot, time), p = tl.playerAt(slot, time);
  if (team !== 'T' && team !== 'CT') return null;
  const has = carries(p), here = !!p?.present;
  return {
    slot, name: tl.nameAt(slot, time), team,
    model: /\/([^/]+)\.mdl$/i.exec((p && playerModelPath(p, tl, time)) ?? '')?.[1].toLowerCase() ?? '',
    health: tl.healthAt(slot, time),
    weapon: here ? (gun ? gunOf(tl, slot, time) : weaponOf(p)) : null,
    bomb: has.bomb, kit: has.defuser, at: here ? p.origin : null, yaw: p?.viewAngles[1] ?? 0,
  };
}

/** The round clock, or what is left until the bomb goes off; null when there is none. */
export function clockAt(tl: DemoTimeline, time: number): Clock | null {
  const c = tl.roundClockAt(time), round = tl.roundAt(time);
  if (!round || round.warmup || time > round.endTime || (c.phase !== 'bomb' && c.phase !== 'live')) return null;
  return { bomb: c.phase === 'bomb', left: c.secondsLeft };
}

export function situationAt(tl: DemoTimeline, slot: number, time: number): Situation | null {
  const me = fighterAt(tl, slot, time);
  if (!me) return null;
  const other: Team = me.team === 'T' ? 'CT' : 'T', alive = tl.aliveAt(me.team, time).includes(slot), all = (slots: number[]): Fighter[] => slots.flatMap((s) => fighterAt(tl, s, time) ?? []);
  const round = tl.roundAt(time), live = round && !round.warmup, score = live ? scoreAt(tl, slot, round, time) : null;
  return {
    time, me, dead: alive ? null : howFell(tl, slot, round, time),
    mates: all(tl.aliveAt(me.team, time).filter((s) => s !== slot)),
    enemies: inOrder(all(tl.aliveAt(other, time)), tl, time),
    clock: clockAt(tl, time),
    score: score?.score ?? null,
    round: live && round.liveNumber > 0 && score?.fits ? round.liveNumber : null,
    map: tl.info.mapName,
  };
}

/** Players in the order in which they fall after `time` in its round; who does not comes last. */
export function inOrder<T extends { slot: number }>(list: readonly T[], tl: DemoTimeline, time: number): T[] {
  const round = tl.roundAt(time)?.number, falls = (f: T): number => tl.kills.find((k) => k.round === round && k.victim === f.slot && k.time > time)?.time ?? Infinity;
  const at = new Map(list.map((f) => [f, falls(f)]));
  return [...list].sort((a, b) => (at.get(a)! === at.get(b)! ? a.slot - b.slot : at.get(a)! - at.get(b)!));
}

/**
 * The score at a moment of a round (a round itself has the one after it), and whether it belongs to the number of the round.
 * Some servers begin with 0 : 0 again after half time and count the rounds on. There it is added up from the rounds that the two
 * teams have won since the match began: whose side won, and on which side most of the player's team were then.
 */
function scoreAt(tl: DemoTimeline, slot: number, round: RoundInfo, time: number): { score: Record<Side, number>; fits: boolean } {
  const over = time >= round.endTime, T = round.scoreT - (!over && round.winner === 'T' ? 1 : 0), CT = round.scoreCT - (!over && round.winner === 'CT' ? 1 : 0);
  const told = { T: Math.max(0, T), CT: Math.max(0, CT) }, played = round.liveNumber - (over ? 0 : 1);
  if (told.T + told.CT === played) return { score: told, fits: true };
  const now = tl.teamAt(slot, time), team = tl.players.map((p) => p.slot).filter((x) => tl.teamAt(x, time) === now), score = { T: 0, CT: 0 };
  const own: Side = now === 'T' ? 'T' : 'CT', other: Side = now === 'T' ? 'CT' : 'T';
  let want = round.liveNumber;
  for (let i = tl.rounds.indexOf(round); i >= 0 && want > 0; i--) {
    const r = tl.rounds[i];
    if (r.liveNumber !== want) continue;
    want--;
    if (r === round && !over) continue;
    const at = r.endTime - 0.05, won = team.filter((x) => tl.teamAt(x, at) === r.winner).length, lost = team.filter((x) => tl.teamAt(x, at) === (r.winner === 'T' ? 'CT' : 'T')).length;
    if (r.winner && won !== lost) score[won > lost ? own : other]++;
  }
  return score.T + score.CT === played ? { score, fits: true } : { score: told, fits: false };
}

/** How somebody who is not there any more went: killed by what, or (weapon '') without a message of the demo. */
function howFell(tl: DemoTimeline, slot: number, round: RoundInfo | null, time: number): Fallen {
  const k = tl.kills.findLast((x) => x.victim === slot && x.time <= time && x.round === round?.number), team = tl.teamAt(slot, time);
  return k ? { weapon: k.weapon, headshot: k.headshot, mine: false } : { weapon: '', headshot: false, mine: false, ...(team !== 'T' && team !== 'CT' ? { left: true as const } : {}) };
}

/** `weapon` '': the demo has no message of it, because the bomb took them, or because they have `left` the match. */
export interface Fallen { weapon: string; headshot: boolean; /** The player of the clip did it. */ mine: boolean; left?: true }

export interface Result {
  /** How it was when it began. */
  before: Situation;
  me: Fighter;
  fallen: Map<number, Fallen>;
  /** The round is decided: why ("#Terrorists_Win"), and the score after it. */
  reason: string | null;
  score: Record<Side, number> | null;
  /** The kills of the player in the clip so far, and how many of them came in a row in how many seconds. */
  kills: number;
  run: { kills: number; seconds: number } | null;
}

/** Kills that follow each other this fast are worth a word. */
const RUN_GAP = 4;

/** How it ended at `time`: who has fallen `since` a moment, and the kills of the player `from` the beginning of the clip on. (Of a clip
 *  that began in an earlier round it is this round that counts.) */
export function resultAt(tl: DemoTimeline, slot: number, since0: number, time: number, from0 = since0): Result | null {
  const round = tl.roundAt(time), since = Math.max(since0, round?.startTime ?? since0), from = Math.max(from0, round?.startTime ?? from0);
  // who is still there when the round is over has made it, also when the bomb goes off a little later. (When it is the bomb that ends the
  // round, it takes them in that moment)
  const seen = round && round.reason !== '#Target_Bombed' ? Math.max(since, Math.min(time, round.endTime + 0.05)) : time;
  const before = situationAt(tl, slot, since), me = fighterAt(tl, slot, tl.kills.some((k) => k.victim === slot && k.time > seen && k.time <= time) ? time : seen);
  if (!before || !me) return null;
  const then = tl.kills.filter((k) => k.time > since && k.time <= time && k.round === round?.number), fallen = new Map<number, Fallen>();
  for (const k of then) if (!fallen.has(k.victim)) fallen.set(k.victim, { weapon: k.weapon, headshot: k.headshot, mine: k.killer === slot });
  for (const f of [me, ...before.mates, ...before.enemies]) if (!fallen.has(f.slot) && !tl.aliveAt(f.team, seen).includes(f.slot)) fallen.set(f.slot, howFell(tl, f.slot, round, seen));
  const mine = tl.kills.filter((k) => k.killer === slot && k.victim !== slot && !k.teamKill && k.time >= from && k.time <= time && k.round === round?.number), over = !!round && round.endTime <= time;
  return {
    before, me, fallen, kills: mine.length, run: bestRun(mine),
    reason: over ? round.reason : null, score: round && !round.warmup ? scoreAt(tl, slot, round, time).score : before.score,
  };
}

/** The most kills in a row with little time between them (of the same number the fastest). */
function bestRun(kills: readonly KillEvent[]): { kills: number; seconds: number } | null {
  let best: { kills: number; seconds: number } | null = null;
  for (let i = 0; i < kills.length; i++) {
    for (let k = i + 1; k < kills.length && kills[k].time - kills[k - 1].time <= RUN_GAP; k++) {
      const n = k - i + 1, seconds = kills[k].time - kills[i].time;
      if (!best || n > best.kills || (n === best.kills && seconds < best.seconds)) best = { kills: n, seconds };
    }
  }
  return best;
}

/** "4 kills, 3 of them in 4.4 seconds"; '' without a kill. (Two with one shot or one grenade: "at once".) */
export function killsText(kills: number, run: Result['run']): string {
  if (!kills) return '';
  const all = kills === 1 ? '1 kill' : `${kills} kills`, fast = run && (run.seconds < 0.1 ? 'at once' : `in ${run.seconds < 9.95 ? run.seconds.toFixed(1) : Math.round(run.seconds)} ${run.seconds.toFixed(1) === '1.0' ? 'second' : 'seconds'}`);
  return !run || run.kills < 2 ? all : run.kills === kills ? `${all} ${fast}` : `${all}, ${run.kills} of them ${fast}`;
}
