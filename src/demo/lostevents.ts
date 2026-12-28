// Shots and puffs of smoke that the demo does not tell of. The game sends each of them as an event, and an HLTV proxy
// that records fewer pictures than it gets keeps the sounds, the kills and where everybody is, but of the events only
// those of the pictures it records. With 30 pictures a second more than half of all shots are gone: guns stay silent.
//
// The shooter's body still shows them: each shot starts the shooting animation of his weapon anew, and how far it has
// got tells when that was, to about a hundredth of a second. And where a gun kills there was a shot, also when its
// owner died in the same moment.
import type { EffectEvent, KillEvent, ShotEvent, Vec3 } from '../contract/types.ts';
import type { TrackData } from './data.ts';
import { bsearchLE, lerpAngleDeg, normAngle, weaponShort } from './util.ts';

/** An attack animation of the game's player models (the same list in every stock model): what it is for, how long it
 *  takes, and whether it runs on and on. */
interface Attack { kind: string; seconds: number; loops?: boolean }
const ATTACKS: Record<number, Attack> = {};
const attack = (kind: string, frames: number, fps: number, sequences: number[], loops = false): void => { for (const s of sequences) ATTACKS[s] = { kind, seconds: (frames - 1) / fps, loops }; };
attack('carbine', 5, 15, [11, 14]);
attack('onehanded', 7, 15, [17, 20]);
attack('dualpistols', 31, 30, [23, 24, 27, 28, 66, 67, 70, 71]);
attack('rifle', 6, 20, [31, 34]);
attack('mp5', 5, 15, [37, 40]);
attack('shotgun', 31, 30, [43, 46]);
attack('m249', 6, 30, [49, 52], true);
attack('ak47', 6, 30, [78, 81]);
attack('shieldgun', 16, 30, [92, 95]);
// not guns, but a jump during one of these starts the animation of the weapon in hand, too
attack('', 31, 45, [57, 59, 84, 86]);     // a grenade is thrown
attack('', 41, 30, [74, 88]);             // the knife
attack('', 41, 30, [76, 90], true);
attack('', 151, 30, [63]);                // the bomb is planted, standing and crouched
attack('', 121, 30, [61]);
/** The left pistol of the dual Elites. */
const LEFT_HAND = new Set([23, 27, 66, 70]);
/** Leg animations of a jump. */
const isJump = (gait: number): boolean => gait === 6 || gait === 7;
/** Below this are animations without a weapon: what a player has when a round begins. */
const FIRST_WITH_WEAPON = 10;

/** Each weapon: the animation its owner shoots with, and the seconds from one shot to the next. */
const GUNS: Record<string, { kind: string; cycle: number }> = {
  ak47: { kind: 'ak47', cycle: 0.0955 }, galil: { kind: 'ak47', cycle: 0.0875 },
  m4a1: { kind: 'rifle', cycle: 0.0875 }, awp: { kind: 'rifle', cycle: 1.45 }, scout: { kind: 'rifle', cycle: 1.25 }, sg550: { kind: 'rifle', cycle: 0.25 },
  famas: { kind: 'carbine', cycle: 0.05 }, aug: { kind: 'carbine', cycle: 0.0825 }, p90: { kind: 'carbine', cycle: 0.066 }, ump45: { kind: 'carbine', cycle: 0.1 },
  mp5navy: { kind: 'mp5', cycle: 0.075 }, sg552: { kind: 'mp5', cycle: 0.0825 }, g3sg1: { kind: 'mp5', cycle: 0.25 },
  m3: { kind: 'shotgun', cycle: 0.875 }, xm1014: { kind: 'm249', cycle: 0.25 }, m249: { kind: 'm249', cycle: 0.1 },
  elite: { kind: 'dualpistols', cycle: 0.12 }, tmp: { kind: 'onehanded', cycle: 0.07 }, mac10: { kind: 'onehanded', cycle: 0.07 },
  usp: { kind: 'onehanded', cycle: 0.15 }, glock18: { kind: 'onehanded', cycle: 0.05 }, p228: { kind: 'onehanded', cycle: 0.15 },
  fiveseven: { kind: 'onehanded', cycle: 0.15 }, deagle: { kind: 'onehanded', cycle: 0.225 },
};

/** An animation that is this much (seconds) behind where it would be by now was started again. */
const SLACK = 0.03;
/** The bullets of one burst of the Glock are a hundredth of a second apart: so much shows that one more has come. */
const AGAIN = 0.005;
/** The clock of the animations is this much (seconds) behind the pictures, unless enough stored shots tell better. */
const LAG = 0.012, ENOUGH = 20;
/** Shots of one burst or spray are not further apart than this. */
const SPRAY = 0.25;
/** A kill comes with its shot, or so much (seconds) before or after it. */
const KILL_BEFORE = 0.06, KILL_AFTER = 0.2;

/** A shot that a body shows: `time` by the clock of the animations, `seen` the first picture that has it, `before` the
 *  picture before. */
interface BodyShot { time: number; seen: number; before: number; weapon: string; left: boolean }

/** The gun of a player in a picture, as the events call it, when it is one that is shot with this kind of animation. */
function gunOf(tr: TrackData, f: number, kind: string, models: readonly string[]): string | null {
  const name = (weaponShort(models[tr.wmodel[f]]) ?? '').replace(/^shield_/, ''), w = name === 'mp5' ? 'mp5navy' : name, gun = GUNS[w];
  return gun && (gun.kind === kind || (kind === 'shieldgun' && gun.kind === 'onehanded')) ? w : null;
}

/** The shots that a player's body shows, in time order. */
export function bodyShots(tr: TrackData, ft: ArrayLike<number>, models: readonly string[]): BodyShot[] {
  const out: BodyShot[] = [];
  /** When the attack animation that runs now began (NaN: none does), the picture before, and since when he is in view. */
  let start = NaN, p = -1, inView = 0;
  for (let f = 0; f < ft.length; f++) {
    if (!tr.present[f]) { p = -1; start = NaN; continue; }
    if (p < 0) inView = ft[f];
    const seq = tr.seq[f], a = ATTACKS[seq], q = p;
    p = f;
    if (!a) { start = NaN; continue; }
    const frame = tr.frame[f], age = (frame / 256) * a.seconds, before = start;
    if (q >= 0 && tr.seq[q] === seq && !Number.isNaN(before)) {
      // Still the same shot? One that does not run on stops at its last frame.
      const ran = tr.animtime[f] - before, behind = a.loops ? ran - age - Math.round((ran - age) / a.seconds) * a.seconds : Math.min(ran, a.seconds) - age;
      if (behind < SLACK && (!a.loops || behind > -SLACK)) {
        // (the next bullet of the same burst starts it anew, too: from here on it is that one's)
        if (behind > AGAIN && frame <= tr.frame[q] && tr.animtime[f] - tr.animtime[q] > AGAIN) start = tr.animtime[f] - age;
        continue;
      }
      // The later bullets of a burst started it anew before this picture, so it began after `start`, and its clock goes in hundredths of a
      // second: that looks like one bullet more. But one that began since the picture before cannot have run for longer than that.
      if (frame > tr.frame[q] && age > tr.animtime[f] - tr.animtime[q] + AGAIN) { start = tr.animtime[f] - age; continue; }
    }
    start = tr.animtime[f] - age;
    // (who comes into view may have shot long ago; and nobody knows when an animation began that is over)
    if (q < 0 || start < inView - SLACK || !a.kind || frame >= 255) continue;
    // A jump starts the attack that is going on once more, with the weapon that is in the hands now: after a slash, a throw
    // or the planting of the bomb, and in a new round even after the last attack of the old round. (That he landed in
    // between, no picture may show.)
    const was = ATTACKS[tr.seq[q]];
    if (isJump(tr.gait[f]) && (was ? !was.kind || (!isJump(tr.gait[q]) && (was.loops || tr.animtime[f] - before < was.seconds + SLACK)) : tr.seq[q] < FIRST_WITH_WEAPON)) continue;
    // Nobody shoots in the moment he takes up a weapon: when it changed in this picture, he shot with the one before.
    const weapon = gunOf(tr, tr.wmodel[f] === tr.wmodel[q] ? f : q, a.kind, models);
    if (weapon) out.push({ time: start, seen: ft[f], before: ft[q], weapon, left: LEFT_HAND.has(seq) });
  }
  return out;
}

export interface LostShotInput {
  frameTime: ArrayLike<number>;
  tracks: readonly TrackData[];
  models: readonly string[];
  /** The shots the demo has, in time order. */
  shots: readonly ShotEvent[];
  kills: readonly KillEvent[];
  /** His own game recorded every shot of his. */
  recorderSlot: number;
}

/** The names of the models. Some servers have guns with models of their own, "p_awp-1.mdl": such a one gets the name of the gun that
 *  the demo has shots of while it is in the hands. */
export function gunModels(inp: LostShotInput): readonly string[] {
  const names = [...inp.models], tracks = new Map(inp.tracks.map((tr) => [tr.slot, tr])), seen = new Map<number, Map<string, number>>();
  for (const s of inp.shots) {
    const tr = tracks.get(s.slot), f = bsearchLE(inp.frameTime, s.time + 0.001);
    // (who puts it away at once holds something else in the picture that has the shot)
    if (!tr || f < 1 || !tr.present[f] || !GUNS[s.weapon] || tr.wmodel[f - 1] !== tr.wmodel[f]) continue;
    const guns = seen.get(tr.wmodel[f]) ?? new Map<string, number>();
    seen.set(tr.wmodel[f], guns.set(s.weapon, (guns.get(s.weapon) ?? 0) + 1));
  }
  for (const [model, guns] of seen) {
    const name = (weaponShort(names[model]) ?? '').replace(/^shield_/, ''), [gun, shots] = [...guns].sort((a, b) => b[1] - a[1])[0];
    if (name && name !== 'mp5' && !GUNS[name] && shots > 1 && shots > 0.8 * [...guns.values()].reduce((a, b) => a + b, 0)) names[model] = `models/p_${gun}.mdl`;
  }
  return names;
}

/**
 * The shots that are missing in the demo, in no order. When it has few pictures a second, the shots it has get their
 * exact time, too: they are stored with the next picture, and a burst of both would sound uneven.
 */
export function findLostShots(inp: LostShotInput): ShotEvent[] {
  const ft = inp.frameTime, n = ft.length, bySlot = new Map<number, ShotEvent[]>(), models = gunModels(inp);
  for (const s of inp.shots) { const l = bySlot.get(s.slot); if (l) l.push(s); else bySlot.set(s.slot, [s]); }
  // Each stored shot and its animation: they come in the same picture. (Several with one time: a connection that got stuck.)
  const lags: number[] = [], players = inp.tracks.filter((tr) => tr.slot !== inp.recorderSlot).map((tr) => {
    const seen = bodyShots(tr, ft, models), own = bySlot.get(tr.slot) ?? [], stored = new Map<BodyShot, ShotEvent>(), alone: ShotEvent[] = [];
    let from = 0;
    for (const s of own) {
      while (from < seen.length && seen[from].seen < s.time - 0.001) from++;
      let i = from;
      while (i < seen.length && seen[i].seen < s.time + 0.001 && (stored.has(seen[i]) || seen[i].weapon !== s.weapon)) i++;
      if (i < seen.length && seen[i].seen < s.time + 0.001) { stored.set(seen[i], s); lags.push(s.time - seen[i].time); } else alone.push(s);
    }
    return { tr, seen, own, stored, alone };
  });
  lags.sort((a, b) => a - b);
  const lag = lags.length >= ENOUGH ? Math.max(0, Math.min(0.03, lags[lags.length >> 1])) : LAG;
  /** When it was: between the last picture without it and the first one with it. */
  const when = (b: BodyShot): number => Math.max(b.before, Math.min(b.seen, b.time + lag));
  const found = players.map(({ tr, seen, own, stored, alone }) => {
    const lost: ShotEvent[] = [];
    let last: BodyShot | null = null;
    for (const b of seen) {
      if (!stored.has(b)) {
        // (closer to another shot than the weapon can shoot: it is that one)
        const close = (weapon: string, time: number): boolean => weapon === b.weapon && Math.abs(time - when(b)) < 0.3 * GUNS[b.weapon].cycle;
        if ((last && close(last.weapon, when(last))) || alone.some((s) => close(s.weapon, s.time))) continue;
        lost.push(shotAt(tr, ft, when(b), b.weapon, b.left));
      }
      last = b;
    }
    for (const k of inp.kills) {
      if (k.killer !== tr.slot || !GUNS[k.weapon]) continue;
      const shot = (s: ShotEvent): boolean => s.weapon === k.weapon && s.time > k.time - KILL_AFTER && s.time < k.time + KILL_BEFORE;
      // (nobody hears a shot of somebody who is not in the pictures)
      const f = bsearchLE(ft, k.time) - 1;
      if (f >= 0 && tr.present[f] && !own.some(shot) && !lost.some(shot)) lost.push(shotAt(tr, ft, k.time, k.weapon, false));
    }
    return { own, lost, stored };
  }).filter((x) => x.lost.length);
  if (found.length && (ft[n - 1] - ft[0]) / (n - 1) > 0.02) for (const p of players) for (const [b, s] of p.stored) s.time = when(b);
  for (const { own, lost } of found) fromOthers(own, lost);
  return found.flatMap((x) => x.lost);
}

/** A shot as the body tells it: where the shooter stood and looked, between the two pictures around it. */
function shotAt(tr: TrackData, ft: ArrayLike<number>, time: number, weapon: string, left: boolean): ShotEvent {
  const f = Math.max(0, bsearchLE(ft, time)), g = Math.min(ft.length - 1, f + 1);
  const k = tr.present[f] && ft[g] > ft[f] ? Math.max(0, Math.min(1, (time - ft[f]) / (ft[g] - ft[f]))) : 1;
  const between = (a: ArrayLike<number>): number => a[f] + (a[g] - a[f]) * k;
  // (a body bends a third as far as its eyes look up or down)
  const angles: Vec3 = [-3 * lerpAngleDeg(normAngle(tr.pitch[f]), normAngle(tr.pitch[g]), k), normAngle(lerpAngleDeg(tr.yaw[f], tr.yaw[g], k)), 0];
  const shot: ShotEvent = { time, slot: tr.slot, weapon, origin: [between(tr.ox), between(tr.oy), between(tr.oz)], angles, found: true };
  if (left) shot.leftHand = true;
  return shot;
}

/** What only the event would have said, as the shots around it have it: the silencer, and the kick of the gun. */
function fromOthers(own: readonly ShotEvent[], lost: readonly ShotEvent[]): void {
  const mine = new Set(lost), all = [...own, ...lost].sort((a, b) => a.time - b.time);
  /** The nearest shot with the same gun, from `i` on in one direction, that `says` it. */
  const nearest = (i: number, step: number, says: (s: ShotEvent) => boolean, within = Infinity): ShotEvent | null => {
    for (let k = i + step; k >= 0 && k < all.length; k += step) {
      if (Math.abs(all[k].time - all[k - step].time) > within) return null;
      if (all[k].weapon === all[i].weapon && !mine.has(all[k]) && says(all[k])) return all[k];
    }
    return null;
  };
  for (let i = 0; i < all.length; i++) {
    const s = all[i];
    if (!mine.has(s)) continue;
    if (s.weapon === 'm4a1' || s.weapon === 'usp') {
      const says = (o: ShotEvent): boolean => o.silenced !== undefined, a = nearest(i, -1, says), b = nearest(i, 1, says), o = !a || (b && b.time - s.time < s.time - a.time) ? b : a;
      // (where nobody can tell: hardly one USP in ten has its silencer on, and most M4A1 do)
      s.silenced = o ? o.silenced : s.weapon === 'm4a1';
    }
    // the first shot of a burst is straight, and each one after it kicks a bit more
    const before = i > 0 && all[i - 1].weapon === s.weapon && s.time - all[i - 1].time < SPRAY ? all[i - 1] : null;
    if (!before) { s.punch = [0, 0]; continue; }
    if (!before.punch) continue;
    const next = nearest(i, 1, (o) => !!o.punch, SPRAY), k = next ? (s.time - before.time) / (next.time - before.time || 1) : 0, to = next?.punch ?? before.punch;
    s.punch = [before.punch[0] + (to[0] - before.punch[0]) * k, before.punch[1] + (to[1] - before.punch[1]) * k];
  }
}

// ------------------------------------------------------------------ smoke

/** The first puff of a smoke grenade comes this long (seconds) after it went off, and then one comes every second,
 *  22 in all. */
const FIRST_PUFF = 0.08, PUFFS = 22;
/** Each puff leaves in another direction: so many degrees further than the one before. */
const TURN = 30;
/** A grenade that went off rolls on: mostly for two seconds, for so long at most, and not faster than this. */
const ROLLS = 2.1, ROLLS_MOST = 4, ROLL_SPEED = 300;

/** The small puffs a smoke grenade gives off while it smokes, where the demo has some before and after them. (The big
 *  cloud is never lost: that event is sent until it arrives.) */
export function findLostPuffs(effects: readonly EffectEvent[]): EffectEvent[] {
  const smoke = effects.filter((e) => e.type === 'smoke'), first = (e: EffectEvent): boolean => Number(e.data?.iparam2) === 1;
  const puffs = smoke.filter((e) => !first(e)), out: EffectEvent[] = [], taken = new Set<EffectEvent>();
  // (made up, but the same every time)
  const dice = (t: number, n: number): number => { const h = Math.imul(Math.round(t * 1000) + n * 7919, 0x9e3779b1); return ((h ^ (h >>> 15)) >>> 0) / 4294967296; };
  const flat = (a: Vec3, b: Vec3): number => Math.hypot(a[0] - b[0], a[1] - b[1]), clouds = smoke.filter(first);
  let from = 0;
  for (const [c, cloud] of clouds.entries()) {
    // (that event comes twice)
    if (clouds.some((o, i) => i < c && Math.abs(o.time - cloud.time) < 0.1 && flat(o.origin, cloud.origin) < 1)) continue;
    while (from < puffs.length && puffs[from].time < cloud.time) from++;
    let last = cloud, beat = cloud.time + FIRST_PUFF - 1;
    for (let i = from; i < puffs.length && puffs[i].time < cloud.time + PUFFS + 0.5; i++) {
      const p = puffs[i], n = Math.round(p.time - beat);
      // (a grenade beside it has another beat, or lies elsewhere)
      if (taken.has(p) || n < 1 || Math.abs(p.time - beat - n) > (last === cloud ? 0.1 : 0.06)) continue;
      if (flat(p.origin, last.origin) > 1 + ROLL_SPEED * Math.max(0, Math.min(p.time, cloud.time + ROLLS_MOST) - last.time)) continue;
      taken.add(p);
      const angle = Math.atan2(Number(p.data?.fparam2), Number(p.data?.fparam1)), rolls = (last.time < cloud.time + ROLLS ? Math.min(p.time, cloud.time + ROLLS) : p.time) - last.time;
      for (let k = 1; k < n; k++) {
        const time = beat + (p.time - beat) * (k / n), way = Math.min(1, (time - last.time) / (rolls || 1)), a = angle - ((n - k) * TURN * Math.PI) / 180, far = 4 + 4 * dice(time, 1);
        out.push({
          ...p, time, origin: [0, 1, 2].map((x) => last.origin[x] + (p.origin[x] - last.origin[x]) * way) as Vec3,
          data: { ...p.data, fparam1: Math.cos(a) * far, fparam2: Math.sin(a) * far, iparam1: Math.round(150 + 200 * dice(time, 2)) },
        });
      }
      last = p;
      beat = p.time;
    }
  }
  return out;
}
