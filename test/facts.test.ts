// What is said about a clip (src/highlights/facts.ts).
//   node test/facts.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { factsOf } from '../src/highlights/facts.ts';
import type { Highlight, KillTag } from '../src/highlights/types.ts';

type Shot = [gap: number, weapon: string, ...marks: (KillTag | 'hs')[]];

/** A clip with these kills, each so many seconds after the one before. */
function clip(shots: Shot[]): Highlight {
  let t = 100;
  const kills = shots.map(([gap, weapon, ...marks], i) => {
    t += i ? gap : 0;
    const headshot = marks.includes('hs'), tags = marks.filter((m): m is KillTag => m !== 'hs');
    return { time: t, victim: 6 + i, weapon, headshot, tags: headshot ? ['headshot' as const, ...tags] : tags };
  });
  return {
    id: 'auto:1:1:multi:100.00', kind: 'multi', badges: [], slot: 1, playerName: 'p1', round: 1, liveRound: 1, kills,
    autoStart: 97, autoEnd: t + 3, start: 97, end: t + 3, coverage: 1,
  };
}
const ak = (...gaps: number[]): Shot[] => gaps.map((g) => [g, 'ak47']);

test('what a clip has is said in a few words', () => {
  const said: [Highlight, string][] = [
    [clip([]), 'no kill'],
    [clip(ak(0)), '1 kill'],
    [clip([[0, 'deagle', 'hs']]), '1 kill, a headshot with the Deagle'],
    [clip([[0, 'awp', 'noscope', 'smoke']]), '1 kill, with the AWP, through smoke, without the scope'],
    [clip(ak(0, 0.7, 0.74)), '3 kills in 1.4 s'],
    [clip([[0, 'ak47', 'hs'], [15, 'ak47'], [1.2, 'ak47', 'wallbang'], [20, 'm4a1', 'hs']]), '4 kills, 2 of them in 1.2 s, 2 headshots, 1 through a wall'],
    [clip([[0, 'deagle', 'hs'], [1.5, 'deagle', 'hs'], [1.6, 'deagle', 'hs'], [43, 'deagle', 'hs']]), '4 kills, 3 of them in 3.1 s, 4 headshots with the Deagle'],
    [clip([[0, 'grenade'], [0, 'grenade']]), '2 kills, 2 with one grenade'],
    [clip([[0, 'awp'], [0, 'awp'], [2, 'awp']]), '3 kills in 2.0 s, all with the AWP, 2 with one shot'],
    [clip([[0, 'grenade'], [0, 'grenade'], [0, 'grenade'], [9, 'ak47']]), '4 kills, 3 with one grenade'],
    // a grenade goes off while he shoots another one: two kills at once, and none of them is two with one
    [clip([[0, 'grenade'], [0, 'usp']]), '2 kills'],
    [clip([[0, 'usp'], [0, 'grenade'], [1.2, 'usp']]), '3 kills in 1.2 s'],
    [clip([[0, 'knife'], [2.3, 'ak47', 'hs']]), '2 kills in 2.3 s, 1 headshot, 1 with the knife'],
    [clip(ak(0, 2.9, 2.9, 2.9, 2.9)), '5 kills in 12 s'],
  ];
  for (const [h, text] of said) assert.equal(factsOf(h), text);
  // only what the clip shows: the last kill is trimmed away, and one in the waiting that it leaves out cannot be
  const four = clip(ak(0, 1, 20, 1));
  assert.equal(factsOf({ ...four, end: 121.5 }), '3 kills, 2 of them in 1.0 s');
  assert.equal(factsOf({ ...four, end: 118, waits: [{ start: 104, end: 118 }] }), '2 kills in 1.0 s');
});
