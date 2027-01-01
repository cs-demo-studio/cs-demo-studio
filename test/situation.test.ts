// What the graphics over a clip say (src/hud/situation.ts): who is left, in which order they stand, the score, the clock and how
// it ended. What the demo does not know is left out.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { KillEvent, RoundInfo } from '../src/contract/types.ts';
import { clockAt, killsText, resultAt, situationAt } from '../src/hud/situation.ts';
import { fakeTimeline, kill, round } from './fake-match.ts';

const R: RoundInfo = round({ number: 1, liveNumber: 7, endTime: 260, winner: 'T', reason: '#Terrorists_Win', scoreT: 9, scoreCT: 4 });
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
  assert.equal(s.round, 7); assert.deepEqual(s.score, { T: 8, CT: 4 }, 'the score before the round was decided');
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
  assert.equal(r.reason, '#Terrorists_Win'); assert.deepEqual(r.score, { T: 9, CT: 4 });
  const early = resultAt(match(), 1, 225, 251)!;
  assert.equal(early.reason, null, 'the round is not over'); assert.deepEqual(early.score, { T: 8, CT: 4 }); assert.equal(early.kills, 3);
});

test('gone without a kill: the bomb took them', () => {
  const tl = match(), alive = tl.aliveAt.bind(tl);
  tl.aliveAt = (team, t) => alive(team, t).filter((s) => s !== 1 || t < 261);
  assert.deepEqual(resultAt(tl, 1, 225, 262)!.fallen.get(1), { weapon: '', headshot: false, mine: false });
  assert.equal(resultAt(match(), 1, 225, 262)!.fallen.has(1), false);
});

test('the kills in words', () => {
  assert.equal(killsText(0, null), '');
  assert.equal(killsText(1, null), '1 kill');
  assert.equal(killsText(3, null), '3 kills');
  assert.equal(killsText(4, { kills: 3, seconds: 4.4 }), '4 kills, 3 of them in 4.4 seconds');
  assert.equal(killsText(2, { kills: 2, seconds: 1 }), '2 kills in 1.0 second');
  assert.equal(killsText(5, { kills: 5, seconds: 12.3 }), '5 kills in 12 seconds');
});

test('the clock: the round, the bomb, and none once it is decided', () => {
  const at = (phase: 'live' | 'bomb' | 'freeze', secondsLeft: number) => match({ clockAt: () => ({ round: R, phase, secondsLeft }) });
  assert.deepEqual(clockAt(at('live', 72), 230), { bomb: false, left: 72 });
  assert.deepEqual(clockAt(at('bomb', 24), 250), { bomb: true, left: 24 });
  assert.equal(clockAt(at('freeze', 3), 203), null);
  assert.equal(clockAt(at('live', 72), 261), null);
});

test('a spectator has no situation', () => {
  const tl = match();
  tl.teamAt = () => 'SPEC' as never;
  assert.equal(situationAt(tl, 1, 225), null); assert.equal(resultAt(tl, 1, 225, 262), null);
});
