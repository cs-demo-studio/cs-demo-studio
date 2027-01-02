// What an HLTV demo does not say itself: who plants and who defuses, and the health of everybody when the server hides it
// from the proxy.
//   node test/bomb-and-health.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DemoParser } from '../src/demo/parser.ts';
import { finalize } from '../src/demo/finalize.ts';
import { Timeline } from '../src/demo/timeline.ts';
import { trimDemo } from '../src/demo/writer.ts';
import { detectHighlights } from '../src/highlights/detect.ts';
import { makeDemo, type MadeUpOptions } from './made-up-demo.ts';

const open = (o: MadeUpOptions): Timeline => new Timeline(finalize(new DemoParser(makeDemo(o).bytes, { fileName: 'made-up.dem' }).run(), 0));
const hands = (tl: Timeline, type: string): (number | null)[] => tl.bombEvents.filter((b) => b.type === type).map((b) => b.slot);
/** One round of 60 seconds, five against five: the Terrorists are 1 to 5. */
const round = (o: MadeUpOptions): MadeUpOptions => ({ hltv: true, rounds: 1, seconds: 60, kills: [], ...o });

test('the planter is the one with the C4 on his back, though nobody tells the proxy', () => {
  assert.deepEqual(hands(open(round({ plants: [{ time: 12, slot: 3 }] })), 'planted'), [3]);
  // (also in a player's own recording, where the server says it)
  assert.deepEqual(hands(open(round({ hltv: false, recorder: 2, plants: [{ time: 12, slot: 3 }] })), 'planted'), [3]);
});

test('the last one of his team is the one who defuses; of several nobody is named', () => {
  const plants = [{ time: 16, slot: 2, defused: 20 }], kills = [6, 7, 8, 9].map((victim, i) => ({ time: 12 + i, killer: 1, victim }));
  assert.deepEqual(hands(open(round({ plants, kills })), 'defused'), [10]);
  assert.deepEqual(hands(open(round({ plants, kills: kills.slice(0, 3) })), 'defused'), [null]);
});

test('his own plant is in the clip of a clutch, also in an HLTV demo', () => {
  // player 1 is left at 9, kills one at 11 and plants at 26; the other four die from 48 on
  const kills = [
    ...[2, 3, 4, 5].map((victim, i) => ({ time: 6 + i, killer: 6, victim })), { time: 11, killer: 1, victim: 6 },
    ...[7, 8, 9, 10].map((victim, i) => ({ time: 48 + i, killer: 1, victim })),
  ];
  const clip = detectHighlights(open(round({ kills, plants: [{ time: 26, slot: 1 }] }))).find((h) => h.kind === 'round' && h.slot === 1);
  assert.ok(clip, 'the round is a clip');
  assert.ok(clip.waits?.length && clip.waits.every((w) => 26 < w.start || 26 > w.end), `the plant at 26 is not left out: ${JSON.stringify(clip.waits)}`);
});

test('health from the message about a hit, when every other number is hidden', () => {
  const o = round({ hits: [{ time: 12, slot: 7, health: 34 }], kills: [{ time: 20, killer: 1, victim: 7 }] });
  for (const hideHealth of [false, true]) {
    const tl = open({ ...o, hideHealth });
    assert.deepEqual([11, 13, 21].map((t) => tl.healthAt(7, t)), [100, 34, 0], hideHealth ? 'hidden' : 'told');
    assert.equal(tl.healthAt(8, 15), 100, hideHealth ? 'hidden: not hit' : 'told: not hit');
  }
});

test('a demo file made of a part: the health is that of its round, also of somebody who has used a scope since', () => {
  const cut = (o: MadeUpOptions, start: number): [(number | null)[], (number | null)[]] => {
    const { bytes } = makeDemo(round({ rounds: 2, seconds: 120, ...o })), { bytes: part, offset } = trimDemo(bytes, { start, end: start + 20 }), at = [1, 8, 15].map((t) => start + t);
    const read = (b: Uint8Array): Timeline => new Timeline(finalize(new DemoParser(b, { fileName: 'made-up.dem' }).run(), 0)), whole = read(bytes), file = read(part);
    return [at.map((t) => whole.healthAt(7, t)), at.map((t) => file.healthAt(7, t - offset))];
  };
  for (const hideHealth of [true, false]) {
    // (somebody else is hit in the part: else it has no number at all where the server hides them)
    const [whole, file] = cut({ hideHealth, hits: [{ time: 20, slot: 7, health: 34 }, { time: 90.5, slot: 8, health: 50 }] }, 90);
    assert.deepEqual([whole, file], [[100, 100, 100], [100, 100, 100]], `hit in the round before, ${hideHealth ? 'hidden' : 'told'}`);
  }
  const [whole, file] = cut({ hideHealth: true, hits: [{ time: 75, slot: 7, health: 34 }, { time: 97, slot: 8, health: 50 }] }, 90);
  assert.deepEqual([whole, file], [[34, 34, 34], [34, 34, 34]]);
});

test('hit to the same health as in the round before: that is news', () => {
  const tl = open(round({ rounds: 2, hideHealth: true, hits: [{ time: 12, slot: 7, health: 79 }, { time: 45, slot: 7, health: 79 }] })), [, second] = tl.rounds;
  assert.ok(second.startTime > 13 && second.freezeEndTime < 44, 'the second hit is in the second round');
  assert.deepEqual([13, 44, 46].map((x) => tl.healthAt(7, x)), [79, 100, 79]);
});
