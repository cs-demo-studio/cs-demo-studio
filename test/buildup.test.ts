// The buildup of a clip (src/highlights/buildup.ts): where the story begins, where the picture stops, which part of a wait is
// shown and how fast, and that the work somebody has done in a clip stays.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BombEvent, KillEvent, ShotEvent } from '../src/contract/types.ts';
import { outputLength, speedAt } from '../src/clips/speed.ts';
import { BUILDUP, buildupOf, leftAlone, type Buildup } from '../src/highlights/buildup.ts';
import { isPlain, withBuildup } from '../src/highlights/buildupedits.ts';
import { manualHighlight, partsOf } from '../src/highlights/edit.ts';
import { detectHighlights } from '../src/highlights/detect.ts';
import type { DraftItem, EffectOf, Highlight } from '../src/highlights/types.ts';
import { fakeTimeline, kill, round } from './fake-match.ts';

const close = (a: number, b: number, eps = 0.01, what = ''): void => assert.ok(Math.abs(a - b) <= eps, `${what} ${a} is not ${b}`);
const shot = (time: number, slot = 1): ShotEvent => ({ time, slot, weapon: 'ak47', origin: [0, 0, 0], angles: [0, 0, 0] });
const bomb = (time: number, type: BombEvent['type'], slot = 1): BombEvent => ({ time, type, slot, origin: [0, 0, 0] });
/** Round 1 goes from 200 to 320 (the players can move from 205 on); player 1 is a Terrorist like 2 to 5. */
const R = round({ number: 1 });
/** The team of player 1 falls one after the other, the last one at `last`; of the others `left` are still there. */
const alone = (last: number, left: number): KillEvent[] => [
  ...[2, 3, 4, 5].map((victim, i) => kill(last - [14, 12, 3, 0][i], 6, victim)), ...[10, 9, 8, 7].slice(0, 5 - left).map((victim, i) => kill(last - 14.5 + i * 0.1, 2, victim)),
];
/** The clip of player 1 that has everything, and its buildup. */
function story(kills: KillEvent[], more: { shots?: ShotEvent[]; bomb?: BombEvent[]; end?: number; rounds?: ReturnType<typeof round>[] } = {}): { tl: ReturnType<typeof fakeTimeline>; h: Highlight; b: Buildup } {
  const r = { ...R, endTime: more.end ?? 320 }, tl = fakeTimeline({ rounds: more.rounds ?? [r], kills: [...kills].sort((a, b) => a.time - b.time), shots: more.shots, bomb: more.bomb });
  const own = detectHighlights(tl).filter((x) => x.slot === 1), h = own.reduce((a, x) => (x.kills.length > a.kills.length || (x.kills.length === a.kills.length && x.kind === 'clutch') ? x : a));
  return { tl, h, b: buildupOf(tl, h)! };
}
const shown = (b: Buildup, t: number): boolean => b.parts.some((p) => t >= p.start && t < p.end);
const fast = (b: Buildup, t: number): boolean => b.above.some((x) => x.kind !== 'slow' && t >= x.start && t < x.end);

test('a player is left alone when the last one of the team falls', () => {
  const { tl } = story([...alone(240, 2), kill(252, 1, 6), kill(255, 1, 7)]);
  assert.deepEqual(leftAlone(tl, 1, R), { time: 240, enemies: 2 });
  assert.equal(leftAlone(tl, 6, R), null, 'one who has somebody left');
  assert.equal(leftAlone(tl, 2, R), null, 'one who falls before that');
});

test('a clutch: it begins before the last ones fall, and stops right after', () => {
  const { h, b } = story([...alone(240, 2), kill(252, 1, 6), kill(255, 1, 7)], { end: 255.1 });
  assert.equal(h.badges[0], '1v2 clutch');
  // 237 and 240 are close to each other: both are seen
  close(b.parts[0].start, 234.5, 0.01, 'start');
  close(b.pause.time, 240 + BUILDUP.after, 0.01, 'pause');
  close(b.pause.seconds, BUILDUP.pause + 2 * BUILDUP.perEnemy);
  assert.deepEqual(b.above.map((x) => x.kind), ['map']);
  const [map] = b.above;
  assert.ok(map.start > b.pause.time && map.start < b.pause.time + 0.1 && map.flyIn > 0);
  close(map.end - map.start, BUILDUP.map, 0.06, 'map');
  assert.equal(b.parts.length, 1);
  close(b.result.time, b.parts[0].end, 0.06, 'result');
  assert.ok(b.parts[0].end >= 257, 'the end of the round is seen');
});

test('a long wait: only its end, fast and from above; the kills in the eyes of the player', () => {
  const { b } = story([...alone(220, 3), kill(285, 1, 6), kill(286, 1, 7), kill(310, 1, 8)], { end: 310.1 }), waits = b.above.filter((x) => x.kind === 'wait');
  assert.equal(waits.length, 2);
  close(waits[0].end - waits[0].start, BUILDUP.waitMost[0], 0.01, 'the first one');
  close(waits[0].end, 285 - BUILDUP.beside, 0.01);
  assert.equal(waits[0].speed, BUILDUP.fastest);
  assert.equal(b.parts.length, 2, 'the rest of it is cut out');
  close(b.parts[1].start, waits[0].start);
  close(waits[1].start, 286 + BUILDUP.beside); close(waits[1].end, 310 - BUILDUP.beside);
  for (const t of [285, 286, 310]) { assert.ok(shown(b, t) && !fast(b, t) && !fast(b, t - 2.5), `the kill at ${t}`); }
});

test('the shots that lead to a kill belong to it, others do not stop a wait', () => {
  const kills = [...alone(220, 3), kill(260, 1, 6)], end = 260.1, plain = story(kills, { end }).b.above.at(-1)!, lone = story(kills, { end, shots: [shot(245)] }).b.above.at(-1)!, fight = story(kills, { end, shots: [257, 258, 259].map((t) => shot(t)) }).b.above.at(-1)!;
  close(plain.end, 257); close(lone.end, 257); close(fight.end, 254);
});

test('another kill of the player is not hurried over either, although the clip is not about it', () => {
  const kills = [kill(225, 1, 6, { headshot: true }), kill(260, 1, 7), kill(262, 6, 2)], { tl } = story(kills), h = { ...detectHighlights(tl).find((x) => x.slot === 1)!, end: 275, autoEnd: 275, kills: [{ time: 225, victim: 6, weapon: 'ak47', headshot: true, tags: [] }] } as Highlight, b = buildupOf(tl, h)!;
  assert.ok(b.above.some((x) => x.kind === 'wait'), 'there is a wait'); assert.ok(!fast(b, 260) && !fast(b, 257.5) && shown(b, 260));
});

test('no clutch: it stops soon after the clip begins, and there is time in the eyes before the first fight', () => {
  const { h, b } = story([kill(250, 1, 6), kill(252, 1, 7), kill(253, 1, 8)], { shots: [shot(249)] });
  assert.equal(h.badges[0], '3K');
  close(b.pause.time - b.parts[0].start, BUILDUP.opening);
  assert.deepEqual(b.above.map((x) => x.kind), ['map']);
  close(b.above[0].end, 249 - BUILDUP.eyes);
  assert.ok(b.parts[0].start < h.start && b.parts[0].end === h.end);
});

test('the fight goes on at once: time all but stands still over the map', () => {
  const { b } = story([...alone(240, 2), kill(242, 1, 6), kill(243, 1, 7)], { end: 243.1, shots: [shot(241.9)] });
  assert.deepEqual(b.above.map((x) => x.kind), ['slow']);
  const [x] = b.above;
  close(x.end - x.start, BUILDUP.slow); assert.ok(b.pause.time > 240 && x.end < 241.9, `${b.pause.time} ${x.end}`);
  const [p] = withBuildup(b, { kills: [], slot: 1, start: 0, end: 1 } as unknown as Highlight, [], true);
  close(speedAt(p.speed, x.start + 0.1), 0.1, 1e-9); close(speedAt(p.speed, x.end + 0.01), 1, 1e-9);
  close(outputLength({ ...p.speed!, holds: [] }, x.start, x.end), 3, 0.01);
});

test('not in the freeze time, and not into the next round', () => {
  const early = story([kill(207, 1, 6), kill(208, 1, 7)]).b;
  assert.ok(early.parts[0].start >= 204 && early.pause.time > early.parts[0].start);
  const rounds = [round({ number: 1, endTime: 300 }), round({ number: 2, startTime: 301 })], late = story([kill(299, 1, 6), kill(300, 1, 7)], { rounds }).b;
  assert.ok(late.parts.at(-1)!.end < 301 && late.result.time < 301);
});

test('the work with the bomb counts like a kill', () => {
  const { b } = story([...[7, 8, 9, 10].map((v, i) => kill(215 + i, 6, v, { teamKill: false })), ...[2, 3, 4].map((v, i) => kill(212 + i, 6, v)), kill(221, 6, 5), kill(250, 1, 6)], { bomb: [bomb(270, 'begin_plant'), bomb(273, 'planted')], end: 313 });
  for (const t of [250, 270, 272, 273]) assert.ok(shown(b, t) && !fast(b, t), String(t));
  assert.ok(b.above.some((x) => x.kind === 'wait' && x.start > 273 && x.end < 313), 'the wait for the explosion goes fast');
});

test('somebody fell between that moment and the clip: it is another situation by then', () => {
  const kills = [...alone(220, 3), kill(223, 1, 6), kill(270, 1, 7, { headshot: true })], tl = fakeTimeline({ rounds: [{ ...R, endTime: 318 }], kills }), h = detectHighlights(tl).find((x) => x.slot === 1)!;
  const b = buildupOf(tl, { ...h, kind: 'special', badges: ['Headshot'], kills: [{ time: 270, victim: 7, weapon: 'ak47', headshot: true, tags: [] }], start: 267, end: 273, autoEnd: 273, waits: undefined })!;
  assert.ok(b.pause.time > 255, `${b.pause.time}: not at 220`);
});

test('in no round there is nothing to tell', () => {
  const { tl, h } = story([kill(250, 1, 6), kill(252, 1, 7)]);
  assert.equal(buildupOf(tl, { ...h, round: 0 }), null);
});

test('a multi-kill in which the last one of the team falls is about the kills: it stops at its beginning', () => {
  const kills = [...alone(253, 3), kill(250, 1, 6), kill(252, 1, 7), kill(255, 1, 8), kill(256, 6, 1)], { h, b } = story(kills, { end: 320 });
  assert.ok(!/clutch/.test(h.badges.join()), h.badges.join());
  assert.ok(b.pause.time < 250, `${b.pause.time}`);
});

test('a kill right after the last one of the team falls: it stops between the two', () => {
  const { h, b } = story([...alone(240, 2), kill(240.04, 1, 6), kill(250, 1, 7)], { end: 250.1 });
  assert.equal(h.badges[0], '1v2 clutch');
  assert.ok(b.pause.time > 240 && b.pause.time < 240.04, `${b.pause.time}`); close(b.pause.seconds, BUILDUP.pause + 2 * BUILDUP.perEnemy);
  assert.ok(!b.above.some((x) => x.start < 240.04), 'no map over the kill');
});

test('a clip that somebody has marked: into the next round, over two rounds, too short, after the player has fallen', () => {
  const rounds = [round({ number: 1, endTime: 300 }), round({ number: 2, startTime: 305, endTime: 400 })];
  const tl = fakeTimeline({ rounds, kills: [kill(290, 1, 6), kill(295, 1, 7), kill(298, 7, 2), kill(330, 1, 8, { round: 2 }), kill(340, 6, 1, { round: 2 })] }), mark = (a: number, b: number): Highlight => manualHighlight(tl, 1, a, b);
  // it ends where it was marked, and how the round ended is told at the end of the round
  const b = buildupOf(tl, { ...mark(285, 311), round: 1 })!;
  assert.equal(b.parts.at(-1)!.end, 311); close(b.result.time, 304.949, 0.002);
  const [p] = withBuildup(b, mark(285, 311), []);
  assert.equal(p.end, 311); assert.deepEqual(p.speed!.holds!.map((x) => x.card?.kind), ['situation', 'result']); close(p.speed!.holds![1].time, 304.949, 0.002);
  assert.equal(buildupOf(tl, { ...mark(285, 335), round: 1 }), null, 'kills in two rounds');
  assert.equal(buildupOf(tl, mark(330, 330.9)), null, 'less than a second');
  assert.equal(buildupOf(tl, mark(345, 360)), null, 'nobody to tell of');
});

// ---------------------------------------------------------------- laid on a clip

const camera = (p: DraftItem): EffectOf<'camera'>[] => p.effects.filter((e): e is EffectOf<'camera'> => e.type === 'camera');

test('a clip that nobody has touched gets the parts, the pauses, the cameras, the speeds and the line of faces', () => {
  const { h, b } = story([...alone(220, 3), kill(285, 1, 6), kill(286, 1, 7), kill(310, 1, 8)], { end: 310.1 });
  const was: DraftItem[] = [{ id: 'it-1', start: h.start, end: h.end, effects: [], transitionIn: 'whip', markers: [{ id: 'mk-1', time: 285 }] }], [one, two] = withBuildup(b, { ...h, waits: undefined }, was);
  // (the piece that was there keeps its name, and the transition into the clip is the one into its new beginning)
  assert.equal(one.id, undefined); assert.equal(one.transitionIn, 'whip'); assert.equal(two.id, 'it-1'); assert.equal(two.transitionIn, undefined);
  assert.deepEqual([one.markers, two.markers], [undefined, [{ id: 'mk-1', time: 285 }]]);
  assert.deepEqual([one, two].map((p) => [p.start, p.end]), b.parts.map((p) => [p.start, p.end]));
  assert.deepEqual(one.speed!.holds!.map((x) => [x.time, x.card, x.hideHud]), [[b.pause.time, { kind: 'situation' }, true]]);
  assert.deepEqual(two.speed!.holds!.map((x) => [x.time, x.card]), [[Math.round((two.end - 0.001) * 1000) / 1000, { kind: 'result' }]], 'the last picture of the clip');
  assert.ok(camera(one).every((e) => e.mode === 'above' && e.slot === 1 && e.move!.flyIn! > 0) && camera(one).length === 1 && camera(two).length === 2);
  // both pieces count from the same moment
  assert.deepEqual([one, two].map((p) => p.effects.filter((e) => e.type === 'alive').map((e) => e.start)), [[b.pause.time], [b.pause.time]]);
  close(speedAt(two.speed, (b.above[1].start + b.above[1].end) / 2), 4, 1e-9); close(speedAt(two.speed, 285), 1, 1e-9); close(speedAt(one.speed, 219), 1, 1e-9);
});

test('what somebody has done in a clip stays as it is', () => {
  const { h, b } = story([...alone(220, 3), kill(250, 1, 6), kill(251, 1, 7), kill(252, 1, 8)], { end: 252.1 }), wait = b.above.find((x) => x.kind === 'wait')!, map = b.above[0];
  const own: DraftItem = { id: 'it-1', start: h.start, end: h.end, effects: [{ id: 'fx-1', type: 'xray', start: 249, end: 251, strength: 1, look: 'flash' }, { id: 'fx-2', type: 'camera', mode: 'orbit', slot: 1, start: wait.start + 1, end: wait.start + 3 }] };
  const before = structuredClone(own), [lead, p] = withBuildup(b, h, [own]);
  assert.deepEqual(own, before, 'the clip itself is left alone');
  // it begins earlier. The long wait cannot go by fast over the camera that is there, so it is left out and not shown at normal speed
  assert.deepEqual([lead.start, lead.end, p.id, p.start], [b.parts[0].start, wait.start, 'it-1', h.start]); assert.ok(p.end >= h.end);
  assert.deepEqual(p.effects.slice(0, 2), before.effects);
  assert.deepEqual([lead, p].flatMap(camera).filter((e) => e.mode === 'above').map((e) => e.start), [map.start]);
  // a speed of its own: nothing goes fast any more, and the map after the pause comes at the speed it has
  const slow: DraftItem = { ...before, effects: [], speed: { points: [{ id: 'sp-1', time: 249, speed: 0.5, easeIn: 0, easeOut: 0 }], keepLength: true } }, [early, q] = withBuildup(b, h, [slow]);
  assert.deepEqual(q.speed!.points, slow.speed!.points); assert.ok(q.speed!.keepLength); assert.equal(q.start, h.start);
  assert.deepEqual([early, q].map((x) => x.speed!.holds!.map((y) => y.card?.kind)), [['situation'], ['result']]);
  assert.ok([early, q].flatMap(camera).every((e) => e.end <= wait.start));
});

test('an end that was cut off stays off, and so does the order of the pieces', () => {
  const { h, b } = story([kill(250, 1, 6), kill(252, 1, 7), kill(253, 1, 8)], { shots: [shot(249)] }), piece = (start: number, end: number, more: Partial<DraftItem> = {}): DraftItem => ({ id: `it-${start}`, start, end, effects: [], ...more });
  const [p] = withBuildup(b, h, [piece(h.start, 253.8)]);
  assert.ok(p.start < h.start && p.end === 253.8, `${p.start} ${p.end}`); close(p.speed!.holds!.at(-1)!.time, 253.799, 1e-6);
  // the second part before the first one
  const [two, one] = withBuildup(b, h, [piece(251, h.end), piece(h.start, 251)]);
  assert.deepEqual([two.start, two.end, one.end], [251, h.end, 251]); assert.ok(one.start < h.start);
  assert.deepEqual([one, two].map((x) => x.speed!.holds!.map((y) => y.card?.kind)), [['situation'], ['result']]);
});

test('a transition between two parts of a clip, and "keep the length", stay', () => {
  const { tl } = story([...alone(220, 3), kill(250, 1, 6), kill(251, 1, 7), kill(290, 1, 8)], { end: 290.1 }), h = detectHighlights(tl).find((x) => x.slot === 1 && x.kind === 'round')!, b = buildupOf(tl, h)!;
  assert.ok(h.waits?.length, 'a round in two parts');
  const parts = partsOf(h).map((x, i): DraftItem => ({ id: `it-${i}`, ...x, effects: [], ...(i ? { transitionIn: 'fade' } : {}) }));
  assert.ok(!isPlain(parts, h) && isPlain(parts.map(({ transitionIn: _, ...x }) => x), h));
  assert.deepEqual(withBuildup(b, h, parts).map((x) => x.transitionIn), parts.map((x) => x.transitionIn));
  const line = { points: [{ id: 'sp-1', time: 250, speed: 0.5, easeIn: 0, easeOut: 0 }], keepLength: true };
  assert.equal(withBuildup(b, h, [{ id: 'it-1', start: h.start, end: h.end, effects: [], speed: line }]).find((x) => x.id === 'it-1')!.speed!.keepLength, true);
});

test('the last one of the team fell in a wait that the clip leaves out: the picture stops all the same', () => {
  for (const [last, stop, one] of [[222, 222.7, 228.7], [232, 247, 218]]) {
    const { tl } = story([kill(215, 1, 10), ...alone(last, 3).slice(0, 4), kill(218, 2, 9), kill(260, 1, 6), kill(261, 1, 7)], { end: 300 }), h = detectHighlights(tl).find((x) => x.slot === 1 && x.kind === 'round')!, b = buildupOf(tl, h)!;
    const parts = partsOf(h).map((x, i): DraftItem => ({ id: `it-${i}`, ...x, effects: [], ...(i ? { transitionIn: 'fade' } : {}) })), holds = (list: DraftItem[]) => list.flatMap((p) => p.speed?.holds ?? []).map((x) => [x.card!.kind, x.time]);
    assert.deepEqual(parts.map((p) => [p.start, p.end]), [[212, 218], [247, 264], [297, 303]]); close(b.pause.time, last + BUILDUP.after);
    const out = withBuildup(b, h, parts);
    // (soon after the first part that one goes on, and there is the map too; else it is the beginning of the next part)
    assert.deepEqual(holds(out), [['situation', stop], ['result', 302.999]]); assert.equal(out[0].end, one);
    assert.equal(camera(out[0]).length, last === 222 ? 1 : 0); assert.deepEqual(out.map((p) => p.start), [212, 247, 297]);
    assert.ok(out.every((p) => p.effects.some((e) => e.type === 'alive' && e.start === stop)));
    // somebody has cut that part shorter: it stays as short
    const cut = withBuildup(b, h, parts.map((p, i) => (i ? p : { ...p, end: 217.5 })));
    assert.deepEqual([cut[0].end, holds(cut)[0]], [217.5, ['situation', 247]]);
    // and a clip that ends before that moment: soon after it begins
    const [early] = withBuildup(b, h, [parts[0]]);
    assert.deepEqual([early.end, holds([early])], [218, [['situation', 212 + BUILDUP.opening], ['result', 217.999]]]);
  }
});

test('a kill that is shown once more before the clip, or in the middle of it', () => {
  const { h, b } = story([...alone(240, 2), kill(252, 1, 6), kill(255, 1, 7)], { end: 255.1 }), piece = (id: string, start: number, end: number): DraftItem => ({ id, start, end, effects: [] });
  const again: DraftItem = { id: 'again', start: 253.5, end: 255.6, effects: [{ id: 'fx-9', type: 'camera', mode: 'victim', slot: 7, start: 253.5, end: 255.6 }] }, cards = (p: DraftItem) => p.speed?.holds?.map((x) => x.card?.kind);
  // as an opening
  const [first, all] = withBuildup(b, h, [again, piece('clip', h.start, h.end)]);
  assert.deepEqual(first, again); assert.deepEqual(cards(all), ['situation', 'result']); assert.ok(all.start < h.start);
  // the clip goes on after it. (Its second part is shorter than what is shown again)
  const [one, still, two] = withBuildup(b, h, [piece('one', h.start, 255), again, piece('two', 255, h.end)]);
  assert.ok(h.end - 255 > 1.9); assert.deepEqual(still, again);
  assert.deepEqual([cards(one), cards(two)], [['situation'], ['result']]); assert.ok(two.effects.some((e) => e.type === 'alive'));
});

test('a pause that is there already gets the card, and there is one card at the end', () => {
  const { h, b } = story([...alone(240, 2), kill(252, 1, 6), kill(255, 1, 7)], { end: 255.1 }), own = (holds: NonNullable<DraftItem['speed']>['holds'], end = h.end): DraftItem => ({ id: 'it-1', start: h.start - 20, end, effects: [], speed: { points: [], keepLength: false, holds } });
  const [p] = withBuildup(b, h, [own([{ id: 'a', time: b.pause.time + 0.02, seconds: 5 }])]);
  assert.deepEqual(p.speed!.holds!.map((x) => [x.card?.kind, x.seconds]), [['situation', 5], ['result', b.result.seconds]]);
  // one that somebody has put at the end goes along when the clip gets longer
  const early = { ...h, end: h.end - 1, autoEnd: h.end - 1 }, [q] = withBuildup(b, early, [own([{ id: 'z', time: early.end - 0.001, seconds: 2, card: { kind: 'result' } }], early.end)]);
  assert.equal(q.end, b.parts.at(-1)!.end); assert.deepEqual(q.speed!.holds!.map((x) => [x.card?.kind, x.time]), [['situation', b.pause.time], ['result', Math.round((q.end - 0.001) * 1000) / 1000]]);
});

test('split after the next round has begun: how it ended is told at the end of its round', () => {
  const rounds = [round({ number: 1, endTime: 300 }), round({ number: 2, startTime: 305, endTime: 400 })], tl = fakeTimeline({ rounds, kills: [kill(290, 1, 6), kill(295, 1, 7), kill(298, 7, 2)] });
  const h = { ...manualHighlight(tl, 1, 285, 311), round: 1 }, piece = (start: number, end: number): DraftItem => ({ id: `it-${start}`, start, end, effects: [] });
  const [one, two] = withBuildup(buildupOf(tl, h)!, h, [piece(285, 307), piece(307, 311)]);
  const last = one.speed!.holds!.at(-1)!; assert.equal(last.card!.kind, 'result'); close(last.time, 304.95, 0.002); assert.equal(two.speed, undefined);
  const faces = [one, two].flatMap((p) => p.effects.filter((e) => e.type === 'alive')); assert.ok(faces.every((e) => e.end <= 305), 'the line of faces ends with the round');
});

test('a kill that is shown once more after the clip is no part of the story', () => {
  const { h, b } = story([...alone(240, 2), kill(252, 1, 6), kill(255, 1, 7)], { end: 255.1 });
  const again: DraftItem = { id: 'it-2', start: 253.5, end: 255.6, effects: [{ id: 'fx-9', type: 'camera', mode: 'victim', slot: 7, start: 253.5, end: 255.6 }] };
  const [one, two] = withBuildup(b, h, [{ id: 'it-1', start: h.start, end: h.end, effects: [] }, again]);
  assert.deepEqual(two, again);
  assert.deepEqual(one.speed!.holds!.map((x) => x.card?.kind), ['situation', 'result']);
});
