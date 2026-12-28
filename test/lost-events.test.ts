// Shots and puffs of smoke that a demo leaves out (src/demo/lostevents.ts): an HLTV proxy that records 30 pictures a
// second keeps only the events of those pictures. Made-up players and grenades, as the game animates them.
//   node test/lost-events.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { EffectEvent, KillEvent, ShotEvent, Vec3 } from '../src/contract/types.ts';
import type { TrackData } from '../src/demo/data.ts';
import { findLostPuffs, findLostShots } from '../src/demo/lostevents.ts';
import { GameAudio } from '../src/audio/gameaudio.ts';
import { mockTimeline } from './ui-mock.ts';

const MODELS = ['', 'models/p_ak47.mdl', 'models/p_awp.mdl', 'models/p_knife.mdl', 'models/p_m4a1.mdl', 'models/p_xm1014.mdl', 'models/p_mp5.mdl', 'models/p_elite.mdl', 'models/shield/p_shield_usp.mdl', 'models/p_usp.mdl', 'models/p_hegrenade.mdl', 'models/p_c4.mdl', 'models/p_glock18.mdl'];
const [AK, AWP, KNIFE, M4, XM, MP5, ELITE, SHIELD, USP, HE, C4, GLOCK] = MODELS.slice(1).map((_, i) => i + 1);
/** Animations: number, seconds, whether they run on. */
const AIM = 33, HURT = 99, DEAD = 106;
const LENGTH: Record<number, [number, boolean?]> = { 1: [4, true], 81: [5 / 30], 34: [5 / 20], 52: [5 / 30, true], 40: [4 / 15], 27: [1], 28: [1], 95: [0.5], 20: [6 / 15], 57: [30 / 45], 63: [5], 76: [40 / 30, true] };

/** What a player does: from a time on, his animation, his weapon, his legs; `from` / `to`: when he is in view. */
interface Act { t: number; seq?: number; gun?: number; gait?: number }
/** One player over some seconds, seen at 100 pictures a second. `behind`: all of him comes so much late. The clock of
 *  the animations is a hundredth of a second behind the pictures, as in real demos. */
function player(slot: number, seconds: number, acts: Act[], o: { from?: number; to?: number; behind?: number; yaw?: (t: number) => number; x?: (t: number) => number } = {}) {
  const n = Math.round(seconds * 100) + 1, ft = Float64Array.from({ length: n }, (_, f) => f / 100), f32 = () => new Float32Array(n), tr = {
    slot, present: new Uint8Array(n), ox: f32(), oy: f32(), oz: f32(), pitch: f32(), yaw: f32(), roll: f32(), dist: f32(), seq: new Uint16Array(n), gait: new Uint16Array(n), frame: f32(), framerate: f32(), animtime: f32(),
    blend: new Uint8Array(2 * n), ctrl: new Uint8Array(4 * n), model: new Uint16Array(n), wmodel: new Uint16Array(n), effects: new Int32Array(n), rmode: new Uint8Array(n), ramt: new Uint8Array(n), rfx: new Uint8Array(n), skin: new Int16Array(n), body: new Int16Array(n), flags: new Uint8Array(n),
  } as TrackData;
  for (let f = 0; f < n; f++) {
    const t = ft[f], at = t - (o.behind ?? 0);
    const last = <K extends 'seq' | 'gun' | 'gait'>(k: K, when: number): Act | undefined => acts.filter((a) => a[k] !== undefined && a.t <= when).at(-1);
    const act = last('seq', at), len = act && LENGTH[act.seq!], age = act ? at - act.t : 0;
    tr.present[f] = t >= (o.from ?? 0) && t <= (o.to ?? seconds) ? 1 : 0;
    tr.gait[f] = last('gait', t)?.gait ?? 4; tr.wmodel[f] = last('gun', t)?.gun ?? AK;
    tr.ox[f] = o.x?.(t) ?? 100; tr.oz[f] = 36; tr.yaw[f] = o.yaw?.(t) ?? 90; tr.pitch[f] = -5; tr.animtime[f] = at - 0.01;
    // an animation that is over makes way for the aiming one, unless it goes on for ever
    const over = len && age >= len[0] && !(len[1] && age < len[0] + 0.02);
    tr.seq[f] = act && !over ? act.seq! : AIM; tr.frame[f] = len && !over ? Math.floor(((age % len[0]) / len[0]) * 256) : 50;
  }
  return { ft, tr };
}
/** Only one picture in 32 ms, as a slow recorder has it. */
function thin(ft: Float64Array, tr: TrackData, step = 0.032) {
  const keep: number[] = [];
  for (let f = 0, next = 0; f < ft.length; f++) if (ft[f] >= next - 1e-9) { keep.push(f); next = ft[f] + step; }
  const pick = (a: Float64Array | Float32Array | Uint8Array | Uint16Array | Int16Array | Int32Array, k: number) => { const o = new (a.constructor as Uint8ArrayConstructor)(keep.length * k); keep.forEach((f, i) => { for (let j = 0; j < k; j++) o[i * k + j] = a[f * k + j]; }); return o; };
  return { ft: pick(ft, 1) as unknown as Float64Array, tr: Object.fromEntries(Object.entries(tr).map(([k, v]) => [k, typeof v === 'number' ? v : pick(v as Uint8Array, k === 'blend' ? 2 : k === 'ctrl' ? 4 : 1)])) as unknown as TrackData };
}
const shot = (time: number, weapon: string, more: Partial<ShotEvent> = {}): ShotEvent => ({ time, slot: 3, weapon, origin: [0, 0, 0], angles: [0, 0, 0], ...more });
const find = (ft: Float64Array, tr: TrackData, shots: ShotEvent[] = [], o: { kills?: KillEvent[]; recorderSlot?: number } = {}) => findLostShots({ frameTime: ft, tracks: [tr], models: MODELS, shots, kills: o.kills ?? [], recorderSlot: o.recorderSlot ?? 0 }).sort((a, b) => a.time - b.time);
const times = (l: ShotEvent[]): number[] => l.map((s) => Math.round(s.time * 1000) / 1000);
/** A shot at this time as the demo stores it: with the next picture. */
const kept = (ft: Float64Array, time: number, weapon: string, more: Partial<ShotEvent> = {}): ShotEvent => shot(ft.find((x) => x >= time - 1e-9)!, weapon, more);
/** Whether two lists of times are the same but for some thousandths of a second. */
const same = (a: number[], b: number[], what = '') => { assert.equal(a.length, b.length, `${what} ${a} instead of ${b}`); a.forEach((x, i) => assert.ok(Math.abs(x - b[i]) < 0.011, `${what} ${x} instead of ${b[i]}`)); };

const spray = Array.from({ length: 9 }, (_, i) => 1 + i * 0.0955);

test('a spray of which the demo has three shots of nine: all nine, evenly', () => {
  const { ft, tr } = thin(...Object.values(player(3, 3, spray.map((t) => ({ t, seq: 81 })))) as [Float64Array, TrackData]);
  const stored = [spray[1], spray[4], spray[5]].map((t) => kept(ft, t, 'ak47')), lost = find(ft, tr, stored);
  assert.equal(lost.length, 6);
  same([...lost, ...stored].map((s) => s.time).sort((a, b) => a - b), spray, 'all');
  assert.ok(lost.every((s) => s.weapon === 'ak47' && s.slot === 3 && s.angles[0] === 15 && s.angles[1] === 90 && s.origin[0] === 100));
});

test('a demo that has every shot stays as it is', () => {
  for (const behind of [0, 0.1]) {
    // (a player with a bad connection comes late with everything)
    const { ft, tr } = player(3, 3, spray.map((t) => ({ t, seq: 81 })), { behind }), stored = spray.map((t) => kept(ft, t + behind, 'ak47')), before = stored.map((s) => s.time);
    assert.deepEqual([find(ft, tr, stored), stored.map((s) => s.time)], [[], before]);
  }
  // nor when the connection got stuck, and many pictures come at the same moment
  const { ft, tr } = player(3, 3, spray.map((t) => ({ t, seq: 81 }))), stuck = ft.map((t) => (t > 1.05 && t < 1.6 ? 1.6 : t));
  assert.deepEqual(find(stuck, tr, spray.map((t) => shot(stuck[ft.findIndex((x) => x >= t - 1e-9)], 'ak47'))), []);
});

test('each weapon by its animation: the AWP that is put away at once, an automatic shotgun, dual pistols, a shield', () => {
  const guns = (acts: Act[]) => { const p = player(3, 6, acts), l = find(p.ft, p.tr); return l.map((s, i) => `${times(l)[i].toFixed(1)} ${s.weapon}${s.leftHand ? ' left' : ''}`); };
  assert.deepEqual(guns([{ t: 0, gun: AWP }, { t: 1, seq: 34 }, { t: 1.03, gun: KNIFE }, { t: 1.6, gun: AWP }, { t: 3, seq: 34 }]), ['1.0 awp', '3.0 awp']);
  // (its animation begins again by itself: that is no shot)
  assert.deepEqual(guns([{ t: 0, gun: XM }, { t: 1, seq: 52 }, { t: 1.3, seq: 52 }]), ['1.0 xm1014', '1.3 xm1014']);
  assert.deepEqual(guns([{ t: 0, gun: MP5 }, { t: 1, seq: 40 }]), ['1.0 mp5navy']);
  assert.deepEqual(guns([{ t: 0, gun: ELITE }, { t: 1, seq: 27 }, { t: 1.2, seq: 28 }]), ['1.0 elite left', '1.2 elite']);
  assert.deepEqual(guns([{ t: 0, gun: SHIELD }, { t: 1, seq: 95 }]), ['1.0 usp']);
  // the gun of the picture before, when it changed in the very picture: nobody shoots while he takes one up
  assert.deepEqual(guns([{ t: 0, gun: AWP }, { t: 1, seq: 34, gun: M4 }]), ['1.0 awp']);
  assert.deepEqual(guns([{ t: 0, gun: KNIFE }, { t: 1, seq: 34, gun: M4 }]), []);
});

test('a jump starts the animation of an attack once more: that is no shot', () => {
  const count = (acts: Act[]) => { const p = player(3, 4, acts); return times(find(p.ft, p.tr)); };
  same(count([{ t: 0, gun: AWP }, { t: 1, seq: 34 }, { t: 1.12, seq: 34, gait: 6 }]), [1], 'in the shot');
  same(count([{ t: 0, gun: HE }, { t: 1, seq: 57 }, { t: 1.2, gun: USP }, { t: 1.3, seq: 20, gait: 6 }]), [], 'after a grenade');
  same(count([{ t: 0, gun: KNIFE }, { t: 1, seq: 76 }, { t: 1.2, gun: USP }, { t: 1.3, seq: 20, gait: 6 }]), [], 'after a stab');
  same(count([{ t: 0, gun: USP }, { t: 0.2, seq: 1 }, { t: 1, seq: 20, gait: 6 }]), [], 'at the begin of a round');
  // he landed and jumped again between two pictures, and he has just planted the bomb
  same(count([{ t: 0, gun: KNIFE, gait: 6 }, { t: 1, seq: 76 }, { t: 1.2, gun: AWP }, { t: 1.7, seq: 34 }]), [], 'from jump to jump');
  same(count([{ t: 0, gun: C4 }, { t: 0.1, seq: 63 }, { t: 3.2, gun: AK }, { t: 3.6, seq: 81, gait: 6 }]), [], 'after planting');
  // who shoots in the moment he jumps does shoot, and in the air, too
  same(count([{ t: 0, gun: AWP }, { t: 1, seq: 34, gait: 6 }, { t: 2.6, seq: 34 }]), [1, 2.6], 'jumping');
});

test('a burst of the Glock has three bullets, not four', () => {
  // (they come a hundredth of a second after each other, and each one starts the animation again)
  for (const step of [0.01, 0.0145]) {
    const burst = [1, 1 + step, 1 + 2 * step, 1.6, 1.6 + step, 1.6 + 2 * step], { ft, tr } = player(3, 3, [{ t: 0, gun: GLOCK }, ...burst.map((t) => ({ t, seq: 20 }))]);
    assert.deepEqual(times(find(ft, tr, burst.map((t) => kept(ft, t, 'glock18')))), [], `${step}`);
  }
});

test('a burst of the Glock with few pictures a second: the later bullets start the animation again before anybody sees it', () => {
  for (let late = 0; late < 0.04; late += 0.004) for (const step of [0.01, 0.0145]) for (let picture = 0; picture < 8; picture++) {
    const burst = [1, 1 + step, 1 + 2 * step].map((t) => t + late), whole = player(3, 3, [{ t: 0, gun: GLOCK }, ...burst.map((t) => ({ t, seq: 20 }))]), { ft, tr } = thin(whole.ft, whole.tr);
    // (the clock of the animations goes in hundredths of a second, so one picture can be such a step ahead)
    tr.animtime[ft.findIndex((t) => t > 1.05) + picture] += 0.01;
    assert.deepEqual(times(find(ft, tr, burst.map((t) => kept(ft, t, 'glock18')))), [], `${late} ${step} ${picture}`);
  }
});

test('a server with a model of its own for a gun: the shots that the demo has tell which gun it is', () => {
  const own = [...MODELS, 'models/server/p_awp-1.mdl', 'models/server/p_claws.mdl'], [MY_AWP, CLAWS] = [MODELS.length, MODELS.length + 1];
  const at = [1, 3, 5, 7], { ft, tr } = player(3, 9, [{ t: 0, gun: MY_AWP }, ...at.map((t) => ({ t, seq: 34 }))]), lost = (shots: ShotEvent[], models = own) => times(findLostShots({ frameTime: ft, tracks: [tr], models, shots, kills: [], recorderSlot: 0 }));
  same(lost([1, 5].map((t) => kept(ft, t, 'awp'))), [3, 7]);
  // one shot alone may have been fired with the gun before, and so may some of many
  assert.deepEqual([lost([kept(ft, 1, 'awp')]), lost([kept(ft, 1, 'awp'), kept(ft, 3, 'awp'), kept(ft, 5, 'deagle')])], [[], []]);
  // a knife stays a knife
  const knife = player(3, 9, [{ t: 0, gun: CLAWS }, ...at.map((t) => ({ t, seq: 34 }))]);
  assert.deepEqual(findLostShots({ frameTime: knife.ft, tracks: [knife.tr], models: own, shots: [], kills: [], recorderSlot: 0 }), []);
});

test('who comes into view in the middle of a shot, or is the recorder himself, gets none', () => {
  const acts = [{ t: 1, seq: 34, gun: AWP }, { t: 3, seq: 34 }], p = player(3, 5, [{ t: 0, gun: AWP }, ...acts], { from: 1.1 });
  same(times(find(p.ft, p.tr)), [3]);
  assert.deepEqual(find(p.ft, p.tr, [], { recorderSlot: 3 }), []);
});

test('where a gun kills there was a shot, also when its owner died in the same moment', () => {
  const kill = (time: number, weapon = 'awp', killer = 3) => ({ time, killer, victim: 5, weapon, headshot: false }) as unknown as KillEvent;
  // he is shot dead before his body could show that he fired; and once he was only hurt
  const { ft, tr } = player(3, 8, [{ t: 0, gun: AWP }, { t: 2, seq: HURT }, { t: 5, seq: DEAD }]);
  same(find(ft, tr, [], { kills: [kill(2), kill(5), kill(6, 'knife'), kill(6, 'awp', 4)] }).map((s) => s.time), [2, 5]);
  // one bullet for two of them, and a shot the demo has
  same(find(ft, tr, [], { kills: [kill(5), kill(5)] }).map((s) => s.time), [5], 'two with one');
  assert.deepEqual(find(ft, tr, [shot(4.99, 'awp')], { kills: [kill(5)] }), []);
  // somebody who is not in view cannot be heard
  const far = player(3, 8, [{ t: 0, gun: AWP }], { to: 1 });
  assert.deepEqual(find(far.ft, far.tr, [], { kills: [kill(5)] }), []);
});

test('where he stood and looked at that moment, and what the shots around say about silencer and kick', () => {
  const p = player(3, 4, [{ t: 0, gun: M4 }, ...[1, 1.09, 1.18, 1.27, 3].map((t) => ({ t, seq: 34 }))], { yaw: (t) => 170 + 20 * t, x: (t) => 100 * t });
  const lost = find(p.ft, p.tr, [kept(p.ft, 1.09, 'm4a1', { silenced: true, punch: [-1, 0.5] }), kept(p.ft, 1.27, 'm4a1', { silenced: true, punch: [-3, 1.5] })]);
  same(times(lost), [1, 1.18, 3]);
  const [a, b, c] = lost;
  assert.ok(Math.abs(a.angles[1] - -170) < 0.3 && Math.abs(a.origin[0] - 100) < 1.5, `${a.angles} ${a.origin}`);
  assert.deepEqual([a.silenced, b.silenced, c.silenced], [true, true, true]);
  // a burst begins without a kick, and the one in the middle lies in the middle
  assert.deepEqual([a.punch, c.punch, b.punch!.map((x) => Math.round(x * 10) / 10)], [[0, 0], [0, 0], [-2, 1]]);
});

test('nobody can tell whether the silencer was on: a USP is loud, and an M4A1 is not', () => {
  for (const [gun, seq, silenced] of [[USP, 20, false], [M4, 34, true]] as [number, number, boolean][]) {
    const p = player(3, 3, [{ t: 0, gun }, { t: 1, seq }]);
    assert.deepEqual(find(p.ft, p.tr).map((s) => s.silenced), [silenced], MODELS[gun]);
  }
});

test('a server with gun sounds of its own: a shot that was found by the body does not bring back the sound of the game', () => {
  const tl = mockTimeline(), sound = (time: number, entity: number, sample: string, channel = 1) => ({ time, entity, channel, sample, volume: 1, attenuation: 0.4, pitch: 100, origin: [0, 0, 0] as Vec3, stop: false, local: false });
  const heard = (shots: ShotEvent[], sounds: ReturnType<typeof sound>[]): string[] => {
    const audio = new GameAudio({} as never, { ...tl, shots, sounds } as never, null as never);
    return (audio as unknown as { events: { time: number; entity: number; sample: string }[] }).events.filter((e) => e.entity === 3 && /weapons/.test(e.sample)).map((e) => `${e.time} ${e.sample}`);
  };
  const own = 'weapons/own/ak47_fire.wav';
  // (the server keeps the event of the shot to itself, so only the body tells of it)
  assert.deepEqual(heard([shot(5, 'ak47', { found: true })], [sound(5.004, 3, own)]), [`5.004 ${own}`]);
  // the sound of somebody else, of another moment, or of something that is no gun does not count
  for (const other of [sound(5, 4, own), sound(5.2, 3, own), sound(5, 3, 'weapons/dryfire_rifle.wav'), sound(5, 3, own, 3)]) {
    assert.equal(heard([shot(5, 'ak47', { found: true })], [other]).filter((s) => s.startsWith('5 weapons/ak47')).length, 1, JSON.stringify(other));
  }
  // a shot that the demo has makes its sound in any case: the game plays both
  assert.equal(heard([shot(5, 'ak47')], [sound(5.004, 3, own)]).length, 2);
});

// ------------------------------------------------------------------ smoke

const puff = (time: number, origin: Vec3, k: number): EffectEvent => ({ time, type: 'smoke', origin, slot: 0, data: { fparam1: 6 * Math.cos((k * Math.PI) / 6), fparam2: 6 * Math.sin((k * Math.PI) / 6), iparam1: 200, iparam2: 4, bparam1: 0, bparam2: 1 } });
/** A smoke grenade that goes off, rolls on for two seconds and lies there: its cloud (that event comes twice) and its 22 puffs. */
function smoke(t: number, at: Vec3): EffectEvent[] {
  const cloud: EffectEvent = { time: t, type: 'smoke', origin: at, slot: 0, data: { fparam1: 0, fparam2: 0, iparam1: 0, iparam2: 1, bparam1: 0, bparam2: 0 } };
  return [cloud, { ...cloud }, ...Array.from({ length: 22 }, (_, k) => puff(t + 0.08 + k + (k % 3) * 0.003, [at[0] + 170 * Math.min(2, k), at[1], at[2]], k))];
}
const byTime = (l: EffectEvent[]) => l.sort((a, b) => a.time - b.time);

test('puffs of a smoke grenade: complete ones stay, missing ones come back between those that are there', () => {
  // two that lie side by side, and one much later
  const all = byTime([...smoke(10, [0, 0, 0]), ...smoke(10.4, [60, 0, 0]), ...smoke(50, [0, 0, 0])]);
  assert.deepEqual(findLostPuffs(all), []);
  const left = all.filter((e, i) => e.data!.iparam2 === 1 || i % 3 === 0 || e.time > 71 || (e.time > 31 && e.time < 32.4)), back = findLostPuffs(left), whole = byTime([...left, ...back]);
  assert.equal(whole.length, all.length);
  whole.forEach((e, i) => {
    assert.ok(Math.abs(e.time - all[i].time) < 0.02 && Math.abs(e.origin[0] - all[i].origin[0]) < 15, `${i}: ${e.time} ${e.origin} instead of ${all[i].time} ${all[i].origin}`);
    if (e.data!.iparam2 === 1) return;
    // each leaves in the direction whose turn it is
    const way = (x: EffectEvent) => Math.atan2(Number(x.data!.fparam2), Number(x.data!.fparam1)), turn = Math.abs(((way(e) - way(all[i])) * 180) / Math.PI) % 360;
    assert.ok(Math.min(turn, 360 - turn) < 1, `${i}: ${turn} degrees`);
  });
  // the same every time, and nothing after the last one: a new round may have taken the grenade away
  assert.deepEqual(findLostPuffs(left), back);
  assert.deepEqual(findLostPuffs(byTime(smoke(10, [0, 0, 0])).slice(0, 5)), []);
});
