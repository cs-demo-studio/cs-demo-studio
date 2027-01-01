// What the graphics over a clip say (src/hud/situation.ts): who is left, in which order they stand, the score, the clock and how
// it ended. What the demo does not know is left out.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { KillEvent, RoundInfo } from '../src/contract/types.ts';
import { clockAt, killsText, resultAt, situationAt } from '../src/hud/situation.ts';
import { fakeTimeline, kill, round } from './fake-match.ts';

const R: RoundInfo = round({ number: 1, liveNumber: 7, endTime: 260, winner: 'T', reason: '#Terrorists_Win', scoreT: 5, scoreCT: 2 });
const KILLS: KillEvent[] = [
  ...[2, 3, 4, 5].map((v, i) => kill(220 + i, 6, v)), kill(210, 2, 10),
  kill(240, 1, 8, { headshot: true }), kill(241.5, 1, 6, { weapon: 'deagle' }), kill(250, 1, 9), kill(259.9, 1, 7, { weapon: 'hegrenade' }),
];
const match = (more: Partial<Parameters<typeof fakeTimeline>[0]> = {}) => fakeTimeline({
  rounds: [R], kills: KILLS, healthAt: (slot) => (slot === 1 ? 46 : 100),
  state: (slot, t) => ({ weapon: slot === 1 && t > 230 ? 'knife' : 'ak47', model: 'terror', body: slot === 1 && t < 245 ? 1 : 0, ...(slot === 9 ? { present: false } : {}) }), ...more,
});

test('who is left: the player, and the others in the order in which they fall', () => {
  const s = situationAt(match(), 1, 225)!;
  assert.equal(s.me.name, 'p1'); assert.deepEqual(s.mates, []);
  assert.deepEqual(s.enemies.map((f) => f.slot), [8, 6, 9, 7]);
  assert.deepEqual(resultAt(match(), 1, 225, 262)!.before.enemies.map((f) => f.slot), [8, 6, 9, 7], 'the same places in the last picture');
  assert.equal(s.round, 7); assert.deepEqual(s.score, { T: 4, CT: 2 }, 'the score before the round was decided');
  assert.equal(s.me.health, 46); assert.ok(s.me.bomb);
  assert.equal(s.enemies.find((f) => f.slot === 9)!.at, null, 'not in the demo: no place');
});

test('a knife in the hand: the gun from before', () => {
  assert.equal(situationAt(match(), 1, 235)!.me.weapon, 'ak47');
  assert.equal(situationAt(match({ state: () => ({ weapon: 'knife' }) }), 1, 235)!.me.weapon, 'knife', 'there was none');
});

test('how it ended: who fell by what, the kills in a row, the reason and the score', () => {
  const r = resultAt(match(), 1, 225, 262)!;
  assert.equal(r.kills, 4); assert.deepEqual(r.run, { kills: 2, seconds: 1.5 });
  assert.deepEqual([...r.fallen], [[8, { weapon: 'ak47', headshot: true, mine: true }], [6, { weapon: 'deagle', headshot: false, mine: true }], [9, { weapon: 'ak47', headshot: false, mine: true }], [7, { weapon: 'hegrenade', headshot: false, mine: true }]]);
  assert.equal(r.reason, '#Terrorists_Win'); assert.deepEqual(r.score, { T: 5, CT: 2 });
  const early = resultAt(match(), 1, 225, 251)!;
  assert.equal(early.reason, null, 'the round is not over'); assert.deepEqual(early.score, { T: 4, CT: 2 }); assert.equal(early.kills, 3);
});

test('gone without a kill: the bomb took them', () => {
  const tl = match(), alive = tl.aliveAt.bind(tl);
  tl.aliveAt = (team, t) => alive(team, t).filter((s) => s !== 1 || t < 260);
  (tl.rounds as RoundInfo[])[0] = { ...R, reason: '#Target_Bombed' };
  assert.deepEqual(resultAt(tl, 1, 225, 262)!.fallen.get(1), { weapon: '', headshot: false, mine: false });
  assert.equal(resultAt(match(), 1, 225, 262)!.fallen.has(1), false);
});

test('the round is won, and then the bomb goes off: they have made it all the same', () => {
  const tl = match(), alive = tl.aliveAt.bind(tl);
  tl.aliveAt = (team, t) => alive(team, t).filter((s) => s !== 1 || t < 261.5);
  assert.equal(resultAt(tl, 1, 225, 262)!.fallen.has(1), false);
  // (killed after the end, with a message of it: that is shown)
  const shot = match({ kills: [...KILLS, kill(261.5, 6, 1, { weapon: 'awp' })] });
  assert.deepEqual(resultAt(shot, 1, 225, 262)!.fallen.get(1), { weapon: 'awp', headshot: false, mine: false });
});

test('the kills in words', () => {
  assert.equal(killsText(0, null), '');
  assert.equal(killsText(1, null), '1 kill');
  assert.equal(killsText(3, null), '3 kills');
  assert.equal(killsText(4, { kills: 3, seconds: 4.4 }), '4 kills, 3 of them in 4.4 seconds');
  assert.equal(killsText(2, { kills: 2, seconds: 1 }), '2 kills in 1.0 second');
  assert.equal(killsText(5, { kills: 5, seconds: 12.3 }), '5 kills in 12 seconds');
  assert.equal(killsText(2, { kills: 2, seconds: 0 }), '2 kills at once'); assert.equal(killsText(3, { kills: 2, seconds: 0.03 }), '3 kills, 2 of them at once');
});

test('the clock: the round, the bomb, and none once it is decided', () => {
  const at = (phase: 'live' | 'bomb' | 'freeze', secondsLeft: number) => match({ clockAt: () => ({ round: R, phase, secondsLeft }) });
  assert.deepEqual(clockAt(at('live', 72), 230), { bomb: false, left: 72 });
  assert.deepEqual(clockAt(at('bomb', 24), 250), { bomb: true, left: 24 });
  assert.equal(clockAt(at('freeze', 3), 203), null);
  assert.equal(clockAt(at('live', 72), 261), null);
});

test('from the end of the round on it is the score after it', () => {
  assert.deepEqual(situationAt(match(), 1, 259.95)!.score, { T: 4, CT: 2 }); assert.deepEqual(situationAt(match(), 1, 260.5)!.score, { T: 5, CT: 2 });
});

test('a server that counts from 0 again after half time: the score is added up from the rounds, for the teams as they are now', () => {
  // three rounds with the sides the other way round (the Terrorists win two), then this one with the scores back at 0
  const before = [['T', 0], ['T', 1], ['CT', 2]].map(([winner, i]) => round({ number: i as number + 1, liveNumber: i as number + 1, startTime: 100 + (i as number) * 50, endTime: 140 + (i as number) * 50, winner: winner as 'T', scoreT: 1, scoreCT: 1 }));
  const now = round({ number: 5, liveNumber: 4, startTime: 300, endTime: 400, winner: 'CT', scoreT: 0, scoreCT: 1 }), rest = round({ number: 4, liveNumber: 0, warmup: true, startTime: 260, endTime: 299, winner: null, scoreT: 0, scoreCT: 0 });
  const tl = fakeTimeline({ rounds: [...before, rest, now], kills: [kill(320, 6, 2)] }), side = tl.teamAt.bind(tl);
  tl.teamAt = (slot, t) => (t < 260 ? (side(slot, t) === 'T' ? 'CT' : 'T') : side(slot, t));
  // player 1 was on the side that won one of them
  assert.deepEqual([situationAt(tl, 1, 330)!.score, situationAt(tl, 1, 330)!.round], [{ T: 1, CT: 2 }, 4]);
  assert.deepEqual(resultAt(tl, 1, 330, 401)!.score, { T: 1, CT: 3 });
  // nobody knows who was where: the number of the round does not stand beside a score that it does not belong to
  tl.teamAt = (slot, t) => (t < 260 ? 'NONE' as never : side(slot, t));
  assert.deepEqual([situationAt(tl, 1, 330)!.score, situationAt(tl, 1, 330)!.round], [{ T: 0, CT: 0 }, null]);
});

test('the player has fallen already: in none of the numbers, and how it happened', () => {
  const s = situationAt(match({ kills: [...KILLS.slice(0, 5), kill(245, 8, 1, { headshot: true, weapon: 'awp' })] }), 1, 246)!;
  assert.deepEqual(s.dead, { weapon: 'awp', headshot: true, mine: false }); assert.deepEqual(s.mates, []);
  assert.equal(situationAt(match(), 1, 225)!.dead, null);
});

test('somebody who has left the match has not fallen', () => {
  const tl = match({ kills: KILLS.slice(0, 5) }), side = tl.teamAt.bind(tl), alive = tl.aliveAt.bind(tl);
  tl.teamAt = (slot, t) => (slot === 9 && t > 240 ? 'NONE' as never : side(slot, t));
  tl.aliveAt = (team, t) => alive(team, t).filter((x) => x !== 9 || t <= 240);
  assert.deepEqual(resultAt(tl, 1, 225, 255)!.fallen.get(9), { weapon: '', headshot: false, mine: false, left: true });
});

test('the kills count from the beginning of the clip, the fallen since the pause', () => {
  const r = resultAt(match(), 1, 241, 262, 239)!;
  assert.equal(r.kills, 4); assert.deepEqual([...r.fallen.keys()], [6, 9, 7]);
  // a clip that began in the round before: this round counts
  const two = match({ rounds: [round({ number: 1, liveNumber: 6, startTime: 100, endTime: 190, scoreT: 4, scoreCT: 2 }), { ...R, number: 2 }], kills: [kill(150, 1, 7, { round: 1 }), ...KILLS.map((k) => ({ ...k, round: 2 }))] });
  assert.equal(resultAt(two, 1, 120, 262, 120)!.kills, 4); assert.equal(resultAt(two, 1, 120, 262, 120)!.before.time, 200);
});

test('a spectator has no situation', () => {
  const tl = match();
  tl.teamAt = () => 'SPEC' as never;
  assert.equal(situationAt(tl, 1, 225), null); assert.equal(resultAt(tl, 1, 225, 262), null);
});
