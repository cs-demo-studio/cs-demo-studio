// The switch of a buildup and the ticks for its parts, in a project on a made-up match: taken off, the clip is as it was before; put on
// again, the buildup is as it was, with what somebody has changed in it. What else there is in the clip stays.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { DemoTimeline } from '../src/contract/types.ts';
import { BUILDUP_PARTS, buildupOf, buildupTitle, type BuildupPart } from '../src/highlights/buildup.ts';
import { buildupsOf, changeBuildup, isPlain, partsFor, partsIn, withBuildup } from '../src/highlights/buildupedits.ts';
import { detectHighlights } from '../src/highlights/detect.ts';
import { partsOf } from '../src/highlights/edit.ts';
import { speedAt } from '../src/clips/speed.ts';
import { slowStretch } from '../src/highlights/speedline.ts';
import type { DraftItem, Highlight } from '../src/highlights/types.ts';
import { doSomething, faultIn, firstDifference, rawOf, WORK } from './buildup-stand.ts';
import { fakeTimeline, kill, round } from './fake-match.ts';

const kept = new Map<string, string>();
Object.assign(globalThis, { localStorage: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { kept.set(k, v); } } });
const { disk, open, wait } = await import('./hold-stand.ts');

/** Player 1 is alone against three from 220 on and has to wait for them twice, and has three kills in the next round. */
function match(name = 'match.dem'): DemoTimeline {
  const fall = [...[2, 3, 4, 5].map((v, i) => kill(220 - [14, 12, 3, 0][i], 6, v)), ...[10, 9].map((v, i) => kill(205.5 + i * 0.1, 2, v))].sort((a, b) => a.time - b.time);
  const tl = fakeTimeline({
    rounds: [round({ number: 1, endTime: 310.1 }), round({ number: 2, endTime: 470 })], endTime: 900,
    kills: [...fall, kill(285, 1, 6), kill(286, 1, 7), kill(310, 1, 8), ...[6, 7, 8].map((v, i) => kill(450 + 2 * i, 1, v))],
  });
  tl.info.fileName = name;
  return tl;
}
const names = (x: Iterable<BuildupPart>): string => { const s = new Set(x); return BUILDUP_PARTS.filter((p) => s.has(p)).join(); };
const ALL = names(BUILDUP_PARTS);
/** The pieces without their ids. */
const work = (pieces: readonly unknown[]): string => JSON.stringify(pieces, (k, v: unknown) => (k === 'id' || k === 'clipId' ? undefined : v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v));
let demos = 0;
async function studio() {
  const name = `b${++demos}.dem`, x = await open(match(name)), { p, app } = x;
  const clutch = p.all().find((h) => h.slot === 1 && h.kind === 'clutch')!, multi = p.all().find((h) => h.slot === 1 && h.kills[0].time === 450)!;
  app.set({ screen: 'edit' }); app.pause(); p.keep(clutch.id, true); await wait(20);
  return { ...x, name, clutch: clutch.id, multi: multi.id, on: (id = clutch.id) => names(p.buildupOn(id)), of: (id = clutch.id) => p.items().filter((it) => it.clipId === id) };
}

test('taken off, the clip is raw again; put on again, it has what somebody had changed', async () => {
  kept.clear();
  const x = await studio(), { p, clutch } = x, raw = work(x.of()), at = (): number => p.items()[0].speed!.holds![0].seconds;
  assert.ok(p.addBuildup(clutch)); await wait(20);
  assert.equal(x.on(), ALL); assert.ok(p.buildupOpen); assert.equal(p.openRow, null);
  const [hold] = p.items()[0].speed!.holds!; p.changeHold(p.items()[0].id, hold.id, { seconds: 5 }); p.commit(); await wait(20);
  const mine = work(x.of()), ids = x.of().map((it) => it.id);
  assert.ok(p.takeOffBuildup(clutch)); await wait(20);
  assert.equal(x.on(), ''); assert.equal(work(x.of()), raw); assert.ok(p.canBuildUp(clutch)); assert.ok(p.buildupOpen, 'its settings stay open');
  assert.ok(p.addBuildup(clutch)); await wait(20);
  assert.equal(work(x.of()), mine); assert.equal(at(), 5); assert.deepEqual(x.of().map((it) => it.id), ids);
  // every press is one step to undo
  p.undo(); await wait(20); assert.equal(work(x.of()), raw); p.undo(); await wait(20); assert.equal(work(x.of()), mine);
  // something was done in the clip after it was taken off: it gets a new one, and keeps that
  p.takeOffBuildup(clutch); p.items()[0].effects.push({ id: 'x', type: 'xray', start: 284, end: 287, strength: 1, look: 'steady' }); p.changed(); p.commit(); await wait(20);
  p.addBuildup(clutch); await wait(20);
  assert.equal(x.on(), ALL); assert.ok(x.of().some((it) => it.effects.some((e) => e.type === 'xray'))); assert.notEqual(at(), 5);
});

test('every part off and on by itself: the others stay, and the playhead goes to the one that is put on', async () => {
  kept.clear();
  const x = await studio(), { p, clutch } = x; p.addBuildup(clutch); await wait(20); const whole = work(x.of());
  assert.deepEqual(p.buildupWhy(clutch), { asked: null, map: null, waits: null, faces: null, ended: null });
  for (const part of BUILDUP_PARTS) {
    const others = names(BUILDUP_PARTS.filter((y) => y !== part));
    assert.ok(p.setBuildupPart(clutch, part, false)); await wait(20);
    assert.equal(x.on(), others, `without ${part}`); assert.equal(p.setBuildupPart(clutch, part, false), false);
    assert.ok(p.setBuildupPart(clutch, part, true)); await wait(20);
    assert.equal(work(x.of()), whole, `${part} again`);
    const layer = p.moviePlan()!.at(p.outTime()).layers[0], seen: Record<BuildupPart, boolean> = {
      asked: layer.hold?.at.card?.kind === 'situation', map: !!layer.camera && 'above' in layer.camera && layer.speed < 2, waits: 'above' in layer.camera && layer.speed > 2,
      faces: layer.aliveSince !== undefined && layer.camera.mode === 'pov', ended: layer.hold?.at.card?.kind === 'result',
    };
    assert.ok(seen[part], `${part} is on the screen: ${JSON.stringify([layer.demoTime, layer.camera.mode, layer.speed, layer.hold?.at.card])}`);
  }
  // one after the other, and back in the same order
  for (const part of BUILDUP_PARTS) { p.setBuildupPart(clutch, part, false); await wait(5); }
  assert.equal(x.on(), ''); assert.ok(isPlain(x.of(), p.byId(clutch)!));
  for (const part of BUILDUP_PARTS) { p.setBuildupPart(clutch, part, true); await wait(5); }
  assert.equal(work(x.of()), whole);
});

test('the next buildup has the same parts, in the next demo too, and never none at all', async () => {
  kept.clear();
  const x = await studio(), { p, clutch, multi } = x; p.addBuildup(clutch); p.setBuildupPart(clutch, 'map', false); p.setBuildupPart(clutch, 'faces', false); await wait(20);
  p.keep(multi, true); await wait(20);
  p.addBuildup(multi); await wait(20); assert.equal(x.on(multi), 'asked,ended');
  const y = await studio(); y.p.addBuildup(y.clutch); await wait(20); assert.equal(y.on(), 'asked,waits,ended');
  // taking off the whole one is no choice of parts
  y.p.takeOffBuildup(y.clutch); await wait(20); assert.equal(kept.get('kzds.highlights.buildup.off'), '["map","faces"]');
  for (const part of BUILDUP_PARTS) y.p.setBuildupPart(y.clutch, part, true);
  for (const part of BUILDUP_PARTS) y.p.setBuildupPart(y.clutch, part, false);
  await wait(20); y.p.keep(y.multi, true); await wait(20);
  y.p.addBuildup(y.multi); await wait(20); assert.equal(y.on(y.multi), 'asked,map,faces,ended', 'all that it can have');
  kept.set('kzds.highlights.buildup.off', '{"damaged'); const z = await studio(); z.p.addBuildup(z.clutch); assert.equal(z.on(), ALL);
});

test('the row of faces alone is no buildup, whoever has put it there, and is never all that the next clip gets', async () => {
  kept.clear();
  const x = await studio(), { p, clutch, multi } = x; p.addBuildup(clutch); for (const part of ['asked', 'map', 'waits', 'ended'] as const) p.setBuildupPart(clutch, part, false); await wait(20);
  assert.deepEqual([x.on(), p.hasBuildup(clutch), p.canBuildUp(clutch), names(p.nextParts)], ['faces', false, true, ALL]);
  p.keep(multi, true); await wait(20); p.addBuildup(multi); await wait(20); assert.equal(x.on(multi), 'asked,map,faces,ended');
  // taken off and put on right after that: not the row of faces again
  p.takeOffBuildup(clutch); await wait(20); assert.equal(x.on(), ''); p.addBuildup(clutch); await wait(20); assert.equal(x.on(), ALL);
  // the same in the next demo, and with long waits that a clip does not have
  const y = await studio(); y.p.addBuildup(y.clutch); await wait(20); assert.equal(y.on(), ALL);
  for (const part of ['asked', 'map', 'ended'] as const) y.p.setBuildupPart(y.clutch, part, false); await wait(20); assert.deepEqual([y.on(), names(y.p.nextParts), y.p.hasBuildup(y.clutch)], ['waits,faces', ALL, true]);
  y.p.keep(y.multi, true); await wait(20); y.p.addBuildup(y.multi); await wait(20); assert.equal(y.on(y.multi), 'asked,map,faces,ended');
  // somebody's own row of faces, and a demo that is opened again: the button is there
  const z = await studio(), [it] = z.of(); it.effects.push({ id: 'mine', type: 'alive', start: it.start, end: it.end }); z.p.changed(); z.p.commit(); await z.p.flush();
  assert.equal(z.p.hasBuildup(z.clutch), false); const own = work(z.of());
  assert.ok(z.p.addBuildup(z.clutch)); await wait(20); assert.equal(z.on(), ALL); assert.equal(z.p.fillBuildup(z.clutch), false, 'there is nothing more');
  z.p.takeOffBuildup(z.clutch); await wait(20); assert.equal(work(z.of()), own); z.p.addBuildup(z.clutch); await wait(20); assert.equal(z.on(), ALL);
});

test('"Take off" knows a row of faces that somebody has put there from one that a buildup has laid', async () => {
  const row = (x: Awaited<ReturnType<typeof studio>>, id = 'mine') => { const [it] = x.of(); it.effects.push({ id, type: 'alive', start: it.start, end: it.end }); x.p.changed(); x.p.commit(); };
  const rows = (x: Awaited<ReturnType<typeof studio>>) => x.of().flatMap((it) => it.effects.filter((e) => e.type === 'alive').map((e) => [Math.max(it.start, e.start), e.end]));
  // one of a buildup that nothing else was left of, and the button again
  kept.clear(); let x = await studio(); x.p.addBuildup(x.clutch); for (const part of ['asked', 'map', 'waits', 'ended'] as const) x.p.setBuildupPart(x.clutch, part, false); x.p.addBuildup(x.clutch); await wait(20);
  x.p.takeOffBuildup(x.clutch); await wait(20); assert.equal(x.on(), '');
  // one that was put on after a buildup was taken off, and something else that was done in the clip meanwhile
  kept.clear(); x = await studio(); x.p.addBuildup(x.clutch); x.p.takeOffBuildup(x.clutch); await wait(20); row(x); const mine = rows(x); x.p.addBuildup(x.clutch); await wait(20);
  x.of()[0].effects.push({ id: 'ray', type: 'xray', start: 284, end: 286, fadeIn: 0.1, fadeOut: 0.1 } as never); x.p.changed(); x.p.commit(); x.p.setBuildupPart(x.clutch, 'map', false); await wait(20);
  x.p.takeOffBuildup(x.clutch); await wait(20); assert.deepEqual([x.on(), rows(x)], ['faces', mine]);
  // also when nothing but that row was left ticked once
  for (const part of ['asked', 'map', 'waits', 'ended'] as const) { x.p.addBuildup(x.clutch); x.p.setBuildupPart(x.clutch, part, false); } for (const part of ['asked', 'map', 'waits', 'ended'] as const) x.p.setBuildupPart(x.clutch, part, false);
  await wait(20); assert.equal(x.on(), 'faces'); x.p.addBuildup(x.clutch); await wait(20); x.p.takeOffBuildup(x.clutch); await wait(20); assert.deepEqual([x.on(), rows(x)], ['faces', mine]);
  // one that was taken away and put on again with its tick
  kept.clear(); x = await studio(); row(x); const same = rows(x); x.p.setBuildupPart(x.clutch, 'faces', false); x.p.setBuildupPart(x.clutch, 'faces', true); await wait(20); x.p.addBuildup(x.clutch); await wait(20); x.p.takeOffBuildup(x.clutch); await wait(20); assert.deepEqual([x.on(), rows(x)], ['faces', same]);
  // one that somebody has taken away while the buildup was on does not come back
  kept.clear(); x = await studio(); row(x); x.p.addBuildup(x.clutch); x.p.setBuildupPart(x.clutch, 'faces', false); await wait(20); x.p.takeOffBuildup(x.clutch); await wait(20); assert.equal(x.on(), '');
  // one that somebody has taken away again is gone
  kept.clear(); x = await studio(); row(x); x.p.setBuildupPart(x.clutch, 'faces', false); await wait(20); x.p.addBuildup(x.clutch); await wait(20); x.p.takeOffBuildup(x.clutch); await wait(20); assert.equal(x.on(), '');
  // and with many changes in another clip in between
  kept.clear(); x = await studio(); x.p.keep(x.multi, true); x.p.addBuildup(x.clutch); for (const part of ['asked', 'map', 'waits', 'ended'] as const) x.p.setBuildupPart(x.clutch, part, false); x.p.fillBuildup(x.clutch); await wait(20);
  for (let i = 0; i < 25; i++) { x.p.addBuildup(x.multi); x.p.takeOffBuildup(x.multi); } await wait(20); x.p.takeOffBuildup(x.clutch); await wait(20); assert.equal(x.on(), '');
});

test('undo knows what was ticked before, also when one step has put several parts on, or the clip was like that before', async () => {
  kept.clear(); const x = await studio(), { p, clutch, multi } = x; p.keep(multi, true); await wait(20);
  p.addBuildup(clutch); for (const part of ['map', 'ended'] as const) p.setBuildupPart(clutch, part, false); await wait(20); assert.equal(names(p.nextParts), 'asked,waits,faces');
  p.fillBuildup(clutch); await wait(20); assert.deepEqual([x.on(), names(p.nextParts)], [ALL, ALL]);
  p.undo(); await wait(20); assert.deepEqual([x.on(), names(p.nextParts)], ['asked,waits,faces', 'asked,waits,faces']);
  p.redo(); await wait(20); assert.deepEqual([x.on(), names(p.nextParts)], [ALL, ALL]);
  // the other clip, twice in the same state with other ticks
  p.setBuildupPart(clutch, 'map', false); p.addBuildup(multi); p.takeOffBuildup(multi); p.setBuildupPart(multi, 'map', true); p.takeOffBuildup(multi); await wait(20); assert.equal(names(p.nextParts), ALL);
  p.addBuildup(multi); await wait(20); p.undo(); await wait(20); assert.equal(names(p.nextParts), ALL);
});

test('the map alone was ticked last, and the next clip has no time for it: it gets all parts, and the text of the button knows that', async () => {
  kept.clear(); const fall = [...[2, 3, 4, 5].map((v, i) => kill(220 - [14, 12, 3, 0][i], 6, v)), ...[10, 9].map((v, i) => kill(205.5 + i * 0.1, 2, v))].sort((a, b) => a.time - b.time);
  const tl = fakeTimeline({
    rounds: [round({ number: 1, endTime: 226 }), round({ number: 2, endTime: 470 })], endTime: 900,
    kills: [...fall, kill(220.2, 1, 6), kill(222, 1, 7), kill(225.9, 1, 8), ...[6, 7, 8].map((v, i) => kill(450 + 2 * i, 1, v))],
  });
  tl.info.fileName = `b${++demos}.dem`; const { p, app } = await open(tl), id = (kills: number) => p.all().find((h) => h.slot === 1 && h.kills[0].time === kills && h.kills.length === 3)!.id, slow = id(450), quick = id(220.2), on = (x: string) => names(p.buildupOn(x));
  app.set({ screen: 'edit' }); app.pause(); p.keep(slow, true); p.keep(quick, true); await wait(20);
  p.addBuildup(slow); for (const part of ['asked', 'ended'] as const) p.setBuildupPart(slow, part, false); await wait(20); assert.equal(on(slow), 'map,faces');
  assert.deepEqual([names(p.nextParts), names(p.comingParts(slow)), names(p.comingParts(quick))], ['map,waits,faces', 'map,waits,faces', ALL]);
  assert.match(buildupTitle(p.comingParts(slow)), /Left out, as you ticked it last: Who is left, How it ended$/); assert.doesNotMatch(buildupTitle(p.comingParts(quick)), /Left out/);
  p.addBuildup(quick); await wait(20); assert.equal(on(quick), 'asked,faces,ended');
});

test('a part that was ticked and taken away again after "Take off" is not in the next buildup', async () => {
  kept.clear(); const x = await studio(), { p, clutch } = x; p.addBuildup(clutch); p.takeOffBuildup(clutch); p.setBuildupPart(clutch, 'map', true); p.setBuildupPart(clutch, 'map', false); await wait(20);
  assert.equal(names(p.nextParts), 'asked,waits,faces,ended'); p.addBuildup(clutch); await wait(20); assert.equal(x.on(), 'asked,waits,faces,ended');
});

test('somebody has a camera where the only picture that was ticked last goes: then the clip gets the others', async () => {
  kept.clear(); const x = await studio(), { p, clutch, multi } = x, b = buildupOf(x.app.timeline!, p.byId(multi)!)!, [map] = b.above;
  p.addBuildup(clutch); for (const part of ['asked', 'waits', 'faces', 'ended'] as const) p.setBuildupPart(clutch, part, false); await wait(20); assert.equal(x.on(), 'map');
  p.keep(multi, true); await wait(20); const [it] = x.of(multi); it.start = map.start - 1; it.effects.push({ id: 'cam', type: 'camera', mode: 'follow', slot: 1, start: map.start - 0.5, end: map.end } as never); p.changed(); p.commit();
  const long = p.movieLength(); p.addBuildup(multi); await wait(20);
  assert.ok(p.hasBuildup(multi), x.on(multi)); assert.ok(p.movieLength() > long + 1, 'one sees it'); assert.equal(x.of(multi).flatMap((y) => y.effects).filter((e) => e.id === 'cam').length, 1);
});

test('what else there is in the clip stays when parts are taken off and put on', async () => {
  kept.clear();
  const x = await studio(), { p, app, clutch } = x, h = p.byId(clutch)!, item = p.items()[0];
  // an x-ray, and slow motion of their own at the first kill
  item.effects.push({ id: 'x', type: 'xray', start: 284, end: 287, strength: 1, look: 'steady' });
  item.speed = { points: [284.5, 284.7, 285.5, 285.7].map((time, i) => ({ id: `s${i}`, time, speed: i === 1 || i === 2 ? 0.5 : 1, easeIn: 0, easeOut: 0 })), keepLength: false };
  p.changed(); p.commit(); await wait(20); const before = work(x.of());
  const fight = () => x.of().find((y) => y.start < 285 && y.end > 285)!;
  p.addBuildup(clutch); await wait(20); let it = fight();
  assert.equal(x.on(), ALL, 'the long wait goes by fast beside the slow motion');
  // the same pieces as in a clip that nobody has touched: of the long time before the first kill only the end is shown
  assert.deepEqual(x.of().map((y) => [y.start, y.end]), buildupOf(app.timeline!, h)!.parts.map((y) => [y.start, y.end]));
  assert.ok(x.of()[0].start < h.start); assert.equal(speedAt(it.speed, 285), 0.5); assert.ok(speedAt(it.speed, 275) > 2); assert.equal(speedAt(it.speed, 287.5), 1);
  p.setBuildupPart(clutch, 'waits', false); await wait(20); it = fight();
  assert.equal(speedAt(it.speed, 275), 1); assert.equal(speedAt(it.speed, 285), 0.5); assert.equal(x.on(), 'asked,map,faces,ended');
  // all off: it begins where it did, and has its own things. (Opened again in between, so that nothing is kept in mind)
  await p.flush(); const y = await open(match(x.name)); y.app.set({ screen: 'edit' }); await wait(20);
  assert.equal(names(y.p.buildupOn(clutch)), 'asked,map,faces,ended'); y.p.takeOffBuildup(clutch); await wait(20);
  const [now] = y.p.items(); assert.equal(names(y.p.buildupOn(clutch)), ''); assert.equal(now.start, h.start); assert.equal(now.end, h.end);
  assert.deepEqual(now.effects.map((e) => e.type), ['xray']); for (const t of [240, 275, 284.6, 285, 290, 305]) assert.ok(Math.abs(speedAt(now.speed, t) - speedAt(JSON.parse(before)[0].speed, t)) < 1e-9, `${t}`);
  void disk;
});

test('a saved clip with a buildup is known again: taken off, it is raw', async () => {
  kept.clear();
  const x = await studio(), { p, clutch } = x, raw = work(x.of()); p.addBuildup(clutch); p.setBuildupPart(clutch, 'faces', false); await wait(20); await p.flush();
  const y = await open(match(x.name)); y.app.set({ screen: 'edit' }); await wait(20);
  assert.equal(names(y.p.buildupOn(clutch)), 'asked,map,waits,ended');
  y.p.takeOffBuildup(clutch); await wait(20); assert.equal(work(y.p.items()), raw); assert.equal(y.p.canStartOver(clutch), false, 'nothing is left in it');
});

test('the other clips of the movie get the same parts in one step', async () => {
  kept.clear();
  const x = await studio(), { p, clutch, multi } = x; p.keep(multi, true); p.addBuildup(clutch); p.setBuildupPart(clutch, 'ended', false); await wait(20);
  const before = work(p.items()); assert.equal(p.copyBuildup(clutch), 1); await wait(20);
  assert.equal(x.on(multi), 'asked,map,faces', 'it has no long wait'); assert.equal(x.on(), 'asked,map,waits,faces');
  p.undo(); await wait(20); assert.equal(work(p.items()), before);
});

test('a clip that is trimmed on the Clips screen while it has a buildup has that trim without it', async () => {
  for (const kind of ['clutch', 'round']) {
    // as it was found, and with an edge that somebody has dragged on the Edit screen before: the same as without a buildup in between
    for (const [edge, by] of [[null, 0], ['start', 1], ['start', -2], ['end', -1.5]] as const) {
      const shown: number[][][] = [];
      for (const buildup of [false, true]) {
        kept.clear();
        const x = await studio(), { p } = x, h = p.all().find((y) => y.slot === 1 && y.kind === kind)!; p.removeItem(x.of()[0].id); p.keep(h.id, true); await wait(20);
        if (edge) { const it = edge === 'start' ? x.of(h.id)[0] : x.of(h.id).at(-1)!; p.trimItem(it.id, edge, it[edge] + by); p.commit(); }
        if (buildup) p.addBuildup(h.id);
        p.trimClip(h, h.start + 5, h.end - 1); p.commit(); p.trimClip(h, h.start - 2, h.end); p.commit(); await wait(20);
        if (buildup) { assert.ok(x.on(h.id).startsWith('asked')); p.takeOffBuildup(h.id); await wait(20); assert.equal(x.on(h.id), ''); }
        shown.push(x.of(h.id).map((it) => [it.start, it.end]));
      }
      assert.deepEqual(shown[1], shown[0], `${kind}, ${edge} by ${by}`);
    }
  }
  // the first kill is cut off on the Clips screen: the clip has the buildup of what is left of it, and everything that it had before when the
  // trim is dragged back
  const x = await studio(), { p, app, multi } = x, h = p.byId(multi)!, was = { ...h }; p.keep(multi, true); p.addBuildup(multi); await wait(20); const before = work(x.of(multi));
  p.trimClip(h, h.kills[0].time + 1, h.end); await wait(5); assert.equal(firstDifference(x.of(multi), changeBuildup(app.timeline!, h, [], new Set(BUILDUP_PARTS))), null); assert.ok(x.of(multi)[0].start < h.start);
  p.trimClip(h, was.start, was.end); await wait(5); assert.equal(work(x.of(multi)), before);
  p.trimClip(h, h.kills[0].time + 1, h.end); p.commit(); p.setBuildupPart(multi, 'faces', false); p.takeOffBuildup(multi); await wait(20);
  assert.deepEqual(x.of(multi).map((it) => [it.start, it.end]), [[h.start, h.end]]);
});

test('a round that is trimmed past its first part shows what is left of it, with its buildup and without', async () => {
  for (const edited of [false, true]) {
    kept.clear(); const x = await studio(), { p } = x, h = p.all().find((y) => y.slot === 1 && y.kind === 'round')!; p.removeItem(x.of()[0].id); p.keep(h.id, true); p.addBuildup(h.id); await wait(20);
    if (edited) { const it = x.of(h.id).find((y) => y.end > 310)!; it.effects.push({ id: 'own', type: 'xray', start: 309.5, end: 310.5, strength: 1, look: 'steady' }); p.changed(); p.commit(); }
    const before = work(x.of(h.id)); p.trimClip(h, 307, h.end); p.commit(); await wait(20);
    assert.ok(x.of(h.id).some((it) => it.start < 310 && it.end > 310), `the kill at 310 is shown: ${JSON.stringify(x.of(h.id).map((it) => [it.start, it.end]))}`); assert.ok(x.on(h.id).startsWith('asked'), x.on(h.id));
    p.takeOffBuildup(h.id); await wait(20); assert.deepEqual(x.of(h.id).map((it) => [it.start, it.end]), [[307, 313.1]]); assert.equal(x.of(h.id)[0].effects.length, edited ? 1 : 0);
    p.undo(); p.undo(); await wait(20); assert.equal(work(x.of(h.id)), before);
  }
});

test('a pause of their own at the end of the clip is theirs again when the buildup has none there any more', async () => {
  kept.clear();
  const x = await studio(), { p, clutch } = x, holds = () => x.of().flatMap((it) => it.speed?.holds ?? []);
  const last = x.of().at(-1)!, own = p.addHold(undefined, { item: last, demo: last.end }, { seconds: 4 })!; await wait(20);
  const mine = () => holds().filter((h) => h.id === own.id).map((h) => [h.card?.kind, h.hideHud, h.seconds]);
  assert.ok(p.addBuildup(clutch)); await wait(20);
  // (the clip goes on to the end of the round with its buildup, so the pause is no longer at its end: it is put there)
  p.takeOffBuildup(clutch); await wait(20);
  p.trimItem(x.of().at(-1)!.id, 'end', 312); p.commit(); await wait(20);
  p.changeHold(x.of().at(-1)!.id, own.id, { time: 312 }); p.commit(); await wait(20);
  assert.ok(p.addBuildup(clutch)); await wait(20);
  assert.deepEqual(mine(), [['result', true, 4]], 'it got the card');
  p.setBuildupPart(clutch, 'ended', false); await wait(20);
  assert.deepEqual(mine(), [[undefined, undefined, 4]], 'without that part it shows the picture alone again');
  p.undo(); await wait(20);
  p.items()[0].effects.push({ id: 'x', type: 'xray', start: 284, end: 287, strength: 1, look: 'steady' }); p.changed(); p.commit(); await wait(20);
  p.takeOffBuildup(clutch); await wait(20);
  assert.deepEqual([x.on(), holds().length, mine()], ['', 1, [[undefined, undefined, 4]]]);
});

test('pieces that were moved apart keep their places', async () => {
  kept.clear();
  const x = await studio(), { p, clutch, multi } = x; p.keep(multi, true); p.addBuildup(clutch); await wait(20);
  const [one, two] = x.of(); assert.ok(two); const order = (): string[] => p.items().map((it) => it.id);
  p.movie().items.sort((a, b) => [one.id, x.of(multi)[0].id, two.id].indexOf(a.id) - [one.id, x.of(multi)[0].id, two.id].indexOf(b.id)); p.changed(); p.commit(); await wait(20);
  const was = order(), whole = work(p.items()), between = x.of(multi)[0].id;
  for (const part of BUILDUP_PARTS) { p.setBuildupPart(clutch, part, false); await wait(5); }
  // (the piece that was there for the buildup alone is gone)
  assert.deepEqual(order(), [between, two.id]); assert.equal(x.on(), ''); assert.equal(x.of()[0].start, p.byId(clutch)!.start);
  for (const part of [...BUILDUP_PARTS].reverse()) { p.setBuildupPart(clutch, part, true); await wait(5); }
  assert.deepEqual(order(), was); assert.equal(work(p.items()), whole);
  p.takeOffBuildup(clutch); await wait(20); assert.deepEqual(order(), [between, two.id]); p.addBuildup(clutch); await wait(20); assert.deepEqual(order(), was); assert.equal(work(p.items()), whole);
});

// ---------------------------------------------------------------- worked out

const tl = match(), found = detectHighlights(tl).filter((h) => h.slot === 1), sets = Array.from({ length: 32 }, (_, m) => BUILDUP_PARTS.filter((_p, i) => m & (1 << i)));
const fresh = (h: Highlight, want: readonly BuildupPart[]): DraftItem[] => changeBuildup(tl, h, [], new Set(want));

test('each choice of parts is laid out as it needs it, and each can become each other one', () => {
  for (const h of found) {
    const raw = partsOf(h).map((x) => ({ ...x, effects: [] })), whole = withBuildup(buildupOf(tl, h)!, h, []);
    assert.equal(work(fresh(h, BUILDUP_PARTS)), work(whole)); assert.equal(work(fresh(h, [])), work(raw));
    for (const a of sets) {
      if (a.some((x) => !partsFor(tl, h, new Set(a)).has(x))) continue;
      const one = fresh(h, a), what = `${h.id} ${names(a) || 'none'}`;
      assert.equal(names(partsIn(one)), names(a), what);
      for (const b of [sets[0], sets[31], sets[9]]) assert.equal(work(changeBuildup(tl, h, one, new Set(b))), work(fresh(h, b)), `${what} to ${names(b) || 'none'}`);
      // no kill is lost, hurried over or seen from above, and only the pause and the map make it begin earlier
      for (const k of h.kills) { const p = one.find((x) => k.time >= x.start && k.time < x.end); assert.ok(p && speedAt(p.speed, k.time) === 1 && !p.effects.some((e) => e.type === 'camera' && e.start <= k.time && e.end > k.time), `${what}: the kill at ${k.time}`); }
      if (!a.includes('asked') && !a.includes('map')) assert.equal(one[0].start, raw[0].start, what);
      if (!a.includes('ended')) assert.equal(one.at(-1)!.end, raw.at(-1)!.end, what);
    }
  }
});

test('a clip that somebody has worked on begins and ends where it did, whichever part goes first', () => {
  for (const h of found) for (const last of BUILDUP_PARTS) {
    const at = h.kills[0].time, own: DraftItem[] = partsOf(h).map((x, i) => ({ id: `it-${i}`, ...x, effects: at >= x.start && at < x.end ? [{ id: `x${i}`, type: 'xray', start: at - 1, end: at + 1, strength: 1, look: 'steady' }] : [] }));
    let now = changeBuildup(tl, h, own, new Set(BUILDUP_PARTS)); const on = partsIn(now);
    assert.ok(on.has('asked') && on.has('map')); assert.ok(now[0].start < h.start || h.kind === 'round');
    for (const part of [...BUILDUP_PARTS.filter((x) => x !== last).reverse(), last]) { on.delete(part); now = changeBuildup(tl, h, now, on); }
    assert.equal(work(now), work(own), `${h.id}, ${last} last`);
  }
});

test('a clip that somebody has worked on gets the same buildup as one that nobody has touched, whatever the way there', () => {
  let seed = 11; const rnd = (n: number): number => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return Math.floor((seed / 4294967296) * n); };
  const all = Object.keys(WORK), ways = [...all.map((w) => [w]), ['xray', 'slow', 'marker'], ['zoom', 'split', 'slow'], ['hud', 'split'], all];
  for (const h of found) for (const way of ways) for (const k of [h.kills[0].time, h.kills.at(-1)!.time]) {
    const edited = (pieces: DraftItem[]): DraftItem[] => way.reduce((p, w) => WORK[w](p, k), pieces), raw = edited(rawOf(h));
    for (const begin of [raw, edited(fresh(h, BUILDUP_PARTS))]) {
      let now = begin, log = begin === raw ? 'raw' : 'with a buildup';
      for (let i = 0; i < 14; i++) {
        const want = rnd(5) ? partsIn(now) : new Set(rnd(2) ? BUILDUP_PARTS : []), part = BUILDUP_PARTS[rnd(5)];
        if (want.has(part)) want.delete(part); else want.add(part);
        now = changeBuildup(tl, h, now, want); log += ` > ${names(want) || 'none'}`;
        const can = partsFor(tl, h, want), to = [...want].filter((x) => can.has(x));
        assert.equal(names(partsIn(now)), names(to), `${h.id} ${way}: ${log}`);
        assert.equal(firstDifference(now, edited(fresh(h, to)), !way.includes('hud')), null, `${h.id} ${way} at ${k}: ${log}`);
      }
      assert.equal(firstDifference(changeBuildup(tl, h, now, new Set()), raw), null, `${h.id} ${way} at ${k}: ${log} > off`);
    }
  }
});

test('a clip that somebody had trimmed before shows the same again when its buildup is taken off', () => {
  const trims: Record<string, (p: DraftItem[]) => DraftItem[]> = {
    'begins later': (p) => { p[0].start += 1; return p; }, 'begins earlier': (p) => { p[0].start -= 2; return p; }, 'ends earlier': (p) => { p.at(-1)!.end -= 1.2; return p; }, 'ends later': (p) => { p.at(-1)!.end += 1.5; return p; },
    'without its last part': (p) => (p.length > 1 ? p.slice(0, -1) : p), 'without its first part': (p) => (p.length > 1 ? p.slice(1) : p), 'a part goes on into the wait': (p) => { if (p.length > 1) p[0].end += 2; return p; },
  };
  for (const h of found) for (const [what, trim] of Object.entries(trims)) for (const way of [['xray'], ['slow', 'split'], ['marker']]) {
    const before = trim(rawOf(h)), k = h.kills.find((x) => before.some((p) => x.time > p.start + 0.6 && x.time < p.end - 0.9))?.time;
    if (k === undefined) continue;
    const edited = (pieces: DraftItem[]): DraftItem[] => way.reduce((p, w) => WORK[w](p, k), pieces);
    for (const steps of [[], ['faces'], ['waits', 'ended'], ['map', 'asked', 'faces'], ['ended', 'waits', 'asked', 'map']] as BuildupPart[][]) {
      let now = edited(changeBuildup(tl, h, before, new Set(BUILDUP_PARTS))); const on = partsIn(now), log = `${h.id} ${what} [${way}] -${steps}`;
      assert.ok(on.has('asked') && on.has('faces') && on.has('ended'), log);
      for (const part of steps) { on.delete(part); now = changeBuildup(tl, h, now, on, true, { before }); }
      assert.equal(firstDifference(changeBuildup(tl, h, now, new Set(), true, { before }), edited(structuredClone(before))), null, log);
    }
  }
});

test('nothing that somebody does in a clip is lost when parts go off and on', () => {
  let seed = 3; const rnd = (n: number): number => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return Math.floor((seed / 4294967296) * n); };
  for (let run = 0; run < 240; run++) {
    const h = found[rnd(found.length)], own: string[] = [], log: string[] = [`run ${run} ${h.id}`];
    let now = rnd(2) ? rawOf(h) : fresh(h, BUILDUP_PARTS);
    // (what lies in a stretch that only the buildup shows goes with it)
    const clip = partsOf(h), ofClip = (t: number): boolean => clip.some((x) => t >= x.start && t <= x.end);
    const there = (pieces: readonly DraftItem[], all = true): string[] => pieces.flatMap((p) => [...p.effects.map((e) => [e.id, (e.start + e.end) / 2] as const), ...p.markers?.map((m) => [m.id, m.time] as const) ?? [], ...p.speed?.holds?.map((x) => [x.id, x.time] as const) ?? []]).filter((x) => all || ofClip(x[1])).map((x) => x[0]);
    for (let i = 0; i < 9; i++) {
      if (rnd(2)) {
        const name = `own-${i}`, next = doSomething(structuredClone(now), rnd, name); if (!next || !next.length) continue;
        now = next; log.push(name); if (there(now, false).includes(name)) own.push(name);
      } else {
        const want = partsIn(now), part = BUILDUP_PARTS[rnd(5)]; if (!rnd(6)) want.clear(); else if (want.has(part)) want.delete(part); else want.add(part);
        const next = changeBuildup(tl, h, now, want); log.push(names(want) || 'off');
        assert.equal(faultIn(next), null, log.join(' > ')); assert.ok([...partsIn(next)].every((x) => want.has(x)), log.join(' > '));
        assert.equal(firstDifference(changeBuildup(tl, h, next, want), next), null, `${log.join(' > ')}: the same again`);
        const lost = own.filter((x) => !there(next).includes(x)); assert.deepEqual(lost, [], log.join(' > '));
        now = next;
      }
    }
  }
});

test('a clip that waits beside the movie with its buildup is trimmed with it, too', async () => {
  for (const kind of ['clutch', 'round']) {
    kept.clear(); const x = await studio(), { p } = x, h = p.all().find((y) => y.slot === 1 && y.kind === kind)!; for (const it of [...p.items()]) p.removeItem(it.id); p.keep(h.id, true); p.addBuildup(h.id); await wait(20);
    const was = x.of(h.id).map((it) => [it.start, it.end]); p.keep(h.id, false); await wait(20); assert.equal(x.of(h.id).length, 0); assert.ok(p.canBuildUp(h.id));
    p.trimClip(h, kind === 'round' ? 307 : 300, h.end); p.commit(); await wait(20); p.keep(h.id, true); await wait(20);
    assert.ok(x.of(h.id).some((it) => it.start < 310 && it.end > 310), `${kind}: ${JSON.stringify(x.of(h.id).map((it) => [it.start, it.end]))}`); assert.ok(x.on(h.id).includes('asked'));
    p.takeOffBuildup(h.id); await wait(20); assert.deepEqual(x.of(h.id).map((it) => [it.start, it.end]), [[h.start, h.end]], kind);
    for (let i = 0; i < 4; i++) p.undo(); await wait(20); assert.deepEqual(x.of(h.id).map((it) => [it.start, it.end]), was, `${kind}: undone`);
  }
});

test('the playhead stays at its moment when a part goes off, and goes to the nearest one when that is not shown any more', async () => {
  kept.clear(); const x = await studio(), { p, multi } = x, h = p.all().find((y) => y.slot === 1 && y.kind === 'round')!; p.removeItem(x.of()[0].id); p.keep(h.id, true); p.keep(multi, true); await wait(20);
  const at = (): string => { const here = p.here()!; return `${here.item.clipId === h.id ? 'round' : 'other'} ${Math.round(here.demo * 10) / 10}`; };
  for (const [time, off] of [[285, 'round 285'], [309, 'round 309'], [298, 'round 307'], [219, 'round 272']] as const) {
    p.addBuildup(h.id); await wait(20); const it = x.of(h.id).find((y) => time >= y.start && time < y.end)!; p.seekItem(it.id, time); await wait(20); assert.equal(at(), `round ${time}`);
    p.takeOffBuildup(h.id); await wait(20); assert.equal(at(), off); assert.ok(p.buildupOpen);
  }
  // the other clip comes later now, and the playhead in it stays where it is too
  const other = x.of(multi)[0]; p.seekItem(other.id, 451); await wait(20); p.addBuildup(h.id); await wait(20); p.seekItem(x.of(multi)[0].id, 451); await wait(20);
  p.setBuildupPart(h.id, 'faces', false); await wait(20); assert.equal(at(), 'other 451');
});

test('what was undone is not remembered: not a trim, not a longer pause, not a tick', async () => {
  kept.clear(); const x = await studio(), { p, multi, clutch } = x; p.keep(multi, true); await wait(20); const raw = work(x.of(multi)), pause = (): number => x.of(multi)[0].speed!.holds![0].seconds;
  p.addBuildup(multi); await wait(20); const fresh = pause(), hold = x.of(multi)[0].speed!.holds![0]; p.changeHold(x.of(multi)[0].id, hold.id, { seconds: 9 }); p.commit(); p.takeOffBuildup(multi); await wait(20);
  for (let i = 0; i < 3; i++) p.undo(); await wait(20); assert.equal(work(x.of(multi)), raw); p.addBuildup(multi); await wait(20); assert.equal(pause(), fresh, 'a new one');
  // (and redone it is)
  p.changeHold(x.of(multi)[0].id, x.of(multi)[0].speed!.holds![0].id, { seconds: 7 }); p.commit(); p.takeOffBuildup(multi); p.undo(); p.redo(); await wait(20); p.addBuildup(multi); await wait(20); assert.equal(pause(), 7);
  p.setBuildupPart(multi, 'map', false); await wait(20); p.undo(); await wait(20); assert.equal(x.on(multi), 'asked,map,faces,ended'); p.addBuildup(clutch); await wait(20); assert.equal(x.on(clutch), ALL);
  p.undo(); p.setBuildupPart(multi, 'map', false); p.undo(); p.redo(); await wait(20); p.addBuildup(clutch); await wait(20); assert.equal(x.on(clutch), 'asked,waits,faces,ended');
});

test('copied to the other clips: what this one cannot have they keep', async () => {
  kept.clear(); const x = await studio(), { p, multi, clutch } = x, length = (): number => p.movieLength(); p.keep(multi, true); p.addBuildup(clutch); p.addBuildup(multi); await wait(20);
  const before = work(x.of(clutch)), was = length(); assert.equal(p.buildupWhy(multi).waits, 'There is none in this clip');
  assert.equal(p.copyBuildup(multi), 1); await wait(20); assert.equal(work(x.of(clutch)), before); assert.equal(length(), was);
  p.setBuildupPart(multi, 'faces', false); p.takeOffBuildup(clutch); p.copyBuildup(multi); await wait(20); assert.equal(x.on(clutch), 'asked,map,waits,ended', 'a clip without one gets the fast waits too');
  p.setBuildupPart(clutch, 'waits', false); p.copyBuildup(multi); await wait(20); assert.equal(x.on(clutch), 'asked,map,ended');
});

test('a tick that was taken away can always be put back, also where there is no room for it', async () => {
  kept.clear(); const x = await studio(), { p } = x, h = p.all().find((y) => y.slot === 1 && y.kind === 'round')!; p.removeItem(x.of()[0].id); p.keep(h.id, true); p.addBuildup(h.id); await wait(20);
  p.setTransition(x.of(h.id)[1].id, 'whip'); await wait(20); const whole = work(x.of(h.id));
  for (const part of BUILDUP_PARTS) {
    p.setBuildupPart(h.id, part, false); await wait(10); assert.equal(p.buildupWhy(h.id)[part], null, part);
    assert.ok(p.setBuildupPart(h.id, part, true)); await wait(10); assert.equal(work(x.of(h.id)), whole, part);
  }
});

test('the parts are told apart by where they are, not by how fast they are', () => {
  const h = found.find((x) => x.kind === 'round')!, above = buildupsOf(tl, h).flatMap((b) => b.above), all = fresh(h, BUILDUP_PARTS), slow = structuredClone(all), fast = structuredClone(all);
  for (const q of slow[1].speed!.points) if (q.speed > 1) q.speed = 1.5; for (const q of fast[0].speed!.points) if (q.speed > 1) q.speed = 2;
  for (const pieces of [all, slow, fast]) {
    assert.equal(names(partsIn(pieces, above)), ALL);
    const on = new Set(BUILDUP_PARTS); on.delete('map'); const without = changeBuildup(tl, h, pieces, on); assert.equal(names(partsIn(without, above)), 'asked,waits,faces,ended'); assert.equal(without.flatMap((p) => p.effects.filter((e) => e.type === 'camera')).length, 2);
    on.add('map'); on.delete('waits'); const calm = changeBuildup(tl, h, pieces, on); assert.equal(names(partsIn(calm, above)), 'asked,map,faces,ended'); for (const t of [270, 285, 298, 309]) { const p = calm.find((y) => t >= y.start && t < y.end); if (p) assert.equal(speedAt(p.speed, t), 1, `${t}`); }
  }
});

test('edits that went through an older version have lost the pauses, the cameras and the faces: what is left goes off, and then all of it can come back', () => {
  for (const h of found) {
    const all = fresh(h, BUILDUP_PARTS), left = structuredClone(all); for (const p of left) { delete p.speed?.holds; p.effects = p.effects.filter((e) => e.type !== 'alive' && !(e.type === 'camera' && e.mode === 'above')); }
    const off = changeBuildup(tl, h, left, new Set()); assert.equal(firstDifference(off, rawOf(h)), null, `${h.id} off`);
    assert.equal(firstDifference(changeBuildup(tl, h, off, new Set(BUILDUP_PARTS)), all), null, `${h.id} on again`);
  }
});

test('in a demo that was made of a clip the rounds have other numbers', () => {
  const h = found.find((x) => x.kind === 'clutch')!, cut = match(); for (const r of cut.rounds) r.number += 19; for (const k of cut.kills) k.round += 19;
  assert.ok(buildupOf(cut, h)); assert.deepEqual(buildupOf(cut, h)!.parts, buildupOf(tl, h)!.parts); assert.equal(buildupOf(cut, { ...h, round: 0 }), null, 'one in no round stays so');
});

test('work at the first moment of the clip, and in a stretch that somebody had pulled out before, stays', () => {
  for (const h of found) for (const pull of [0, 3]) for (const off of [[], ['faces'], ['asked', 'map'], ['map'], ['waits'], ['ended'], ['ended', 'asked', 'map']] as BuildupPart[][]) {
    const before = rawOf(h), [p] = before; p.start -= pull;
    p.effects.push({ id: 'own', type: 'xray', start: p.start + 0.7, end: p.start + 1.3, strength: 1, look: 'steady' }); p.markers = [{ id: 'mark', time: p.start }];
    p.speed = { points: [[0.9, 1], [1, 0.5], [1.5, 0.5], [1.6, 1]].map(([t, speed], i) => ({ id: `s${i}`, time: Math.round((p.start + t) * 1000) / 1000, speed, easeIn: 0, easeOut: 0 })), keepLength: false, holds: [{ id: 'own-pause', time: p.start, seconds: 2 }] };
    const was = structuredClone(before); let now = changeBuildup(tl, h, before, new Set(BUILDUP_PARTS), true, { before }); const on = partsIn(now, buildupsOf(tl, h).flatMap((b) => b.above));
    for (const part of off) { on.delete(part); now = changeBuildup(tl, h, now, on, true, { before }); }
    assert.equal(firstDifference(changeBuildup(tl, h, now, new Set(), true, { before }), was), null, `${h.id}, pulled out by ${pull} s, -${off}`);
  }
});

test('nothing of a fast wait stays fast, whatever was done to its speed, and slow motion beside it stays', () => {
  const h = found.find((x) => x.kind === 'clutch')!, all = fresh(h, BUILDUP_PARTS), rest = (pieces: DraftItem[]): DraftItem => pieces.find((p) => p.start < 300 && p.end > 300)!;
  const changes: [string, (p: DraftItem) => void][] = [
    ['it ends earlier', (p) => { for (const q of p.speed!.points) if (q.time > 300 && q.time < 308) q.time -= 1.5; }], ['it begins later', (p) => { for (const q of p.speed!.points) if (q.time > 288 && q.time < 291) q.time += 1.5; }],
    ['its end is dragged out', (p) => { p.speed!.points.find((q) => q.time === 307)!.time = 308.4; }], ['as fast as it goes', (p) => { for (const q of p.speed!.points) if (q.speed > 1) q.speed = 3; }], ['no point as it was', (p) => { for (const q of p.speed!.points) { q.time += 0.2; if (q.speed > 1) q.speed = 2.5; } }],
    ...[[279.5, 284], [304.5, 308.5], [288, 291], [295, 297], [284.5, 285.5]].map(([a, b]): [string, (p: DraftItem) => void] => [`slow motion ${a}-${b}`, (p) => { slowStretch(p.speed!, a, b); }]),
  ];
  for (const [what, change] of changes) for (const off of [[...BUILDUP_PARTS], ['waits']] as BuildupPart[][]) {
    const pieces = structuredClone(all); change(rest(pieces)); const was = rest(pieces), now = changeBuildup(tl, h, pieces, new Set(BUILDUP_PARTS.filter((x) => !off.includes(x)))), is = rest(now);
    // (the smooth way from one speed to the other begins at normal speed now, for a moment it is not quite the same)
    const near = (t: number): boolean => was.speed!.points.some((q) => Math.abs(q.time - t) < 0.2 && (q.easeIn || q.easeOut));
    for (let t = 272.05; t < 313; t += 0.05) { const a = Math.min(1, speedAt(was.speed, t)), b = speedAt(is.speed, t); assert.ok(b < 1.001 && Math.abs(a - b) < (near(t) ? 0.3 : 0.002), `${what}, -${off}, at ${t.toFixed(2)}: ${speedAt(was.speed, t)} is ${b}`); }
  }
});

test('pieces that stand apart are not joined over the clip between them', async () => {
  for (const off of [null, 'faces', 'waits', 'ended'] as const) {
    kept.clear(); const x = await studio(), { p, multi } = x, h = p.all().find((y) => y.slot === 1 && y.kind === 'round')!; p.removeItem(x.of()[0].id); p.keep(h.id, true); p.keep(multi, true); await wait(20);
    const [one, two] = x.of(h.id), other = x.of(multi)[0], order = (): string => p.items().map((it) => (it.clipId === multi ? 'other' : `${it.start}-${it.end}`)).join(' ');
    p.movie().items.sort((a, b) => [one.id, other.id, two.id].indexOf(a.id) - [one.id, other.id, two.id].indexOf(b.id)); p.changed(); p.commit(); await wait(20); assert.equal(order(), '272-289 other 307-313.1');
    p.addBuildup(h.id); await wait(20); assert.match(order(), /^.*-289 other 307-313\.1$/); if (off) { p.setBuildupPart(h.id, off, false); await wait(20); }
    p.takeOffBuildup(h.id); await wait(20); assert.equal(order(), '272-289 other 307-313.1', `${off}`);
  }
});

test('what only the buildup shows goes with it, and in the clip itself an edge that somebody has moved stays', () => {
  const h = found.find((x) => x.kind === 'round')!, all = fresh(h, BUILDUP_PARTS), off = (pieces: DraftItem[]): number[][] => changeBuildup(tl, h, pieces, new Set()).map((p) => [p.start, p.end]);
  assert.deepEqual(h.waits, [{ start: 289, end: 307 }]); assert.deepEqual(off(all), [[272, 289], [307, 313.1]]);
  // a marker in the wait, a pause of one's own in the time before the clip, edges of both dragged
  const mine = structuredClone(all); mine[1].markers = [{ id: 'm', time: 298 }]; assert.deepEqual(off(mine), [[272, 289], [307, 313.1]]);
  const still = structuredClone(all); delete still[0].speed!.holds![0].card; assert.deepEqual(off(still), [[272, 289], [307, 313.1]]);
  for (const by of [1, -1]) { const d = structuredClone(all); d[0].start += by; d[0].end -= by; d[1].start += 2 * by; assert.deepEqual(off(d), [[272, 289], [307, 313.1]], `${by}`); }
  // nothing of that stays behind, not even where it cannot be seen: it is the raw clip
  const full = structuredClone(all), [intro, rest] = full, xray = (id: string, start: number): DraftItem['effects'][number] => ({ id, type: 'xray', start, end: start + 1, strength: 1, look: 'steady' });
  intro.effects.push(xray('a', 216)); rest.effects.push(xray('b', 260), xray('c', 298)); rest.markers = [{ id: 'm', time: 265 }, { id: 'n', time: 300 }]; rest.speed!.holds!.unshift({ id: 'h', time: 263, seconds: 2 });
  assert.equal(work(changeBuildup(tl, h, full, new Set())), work(partsOf(h).map((p) => ({ ...p, effects: [] }))));
  // what the clip itself shows: its end was cut off, its first part was cut out. All of it stays that way
  const shorter = structuredClone(all); shorter[1].end = 312; assert.deepEqual(off(shorter), [[272, 289], [307, 312]]);
  const late = structuredClone(all).slice(1); late[0].start = 284; late[0].effects = late[0].effects.filter((e) => e.type !== 'alive' || e.start < 284);
  assert.deepEqual(off(late), [[284, 289], [307, 313.1]]);
  // the first part of it was cut out, with the pause and the map in it: another tick does not bring that back, and it begins where it does
  const cut = changeBuildup(tl, h, [all[1]], new Set<BuildupPart>(['waits', 'ended'])); assert.deepEqual(cut.map((p) => [p.start, p.end]), [[258, 313.1]]); assert.deepEqual(off(cut), [[272, 289], [307, 313.1]]);
  // one of the two cameras over a wait was taken off: another tick does not bring it back, its own tick does
  const one = structuredClone(all), lost = one[1].effects.find((e) => e.type === 'camera' && e.start === 289)!; one[1].effects = one[1].effects.filter((e) => e !== lost);
  const cameras = (pieces: DraftItem[]): number[] => pieces.flatMap((p) => p.effects.filter((e) => e.type === 'camera').map((e) => e.start)).sort();
  const next = changeBuildup(tl, h, one, new Set<BuildupPart>(['asked', 'map', 'waits', 'ended'])); assert.deepEqual(cameras(next), [220.701, 258]);
  const again = changeBuildup(tl, h, changeBuildup(tl, h, next, new Set<BuildupPart>(['asked', 'map', 'ended'])), new Set(BUILDUP_PARTS)); assert.ok(cameras(again).includes(258));
  // and taken off as a whole nothing of it stays, not even the speed of the wait that has no camera any more
  for (const p of changeBuildup(tl, h, one, new Set())) for (let t = p.start; t < p.end; t += 0.5) assert.equal(speedAt(p.speed, t), 1, `${t}`);
});

test('a camera of their own keeps its place, and no long wait plays at normal speed because of it', () => {
  const orbit = (start: number, end: number): DraftItem['effects'][number] => ({ id: `cam-${start}`, type: 'camera', mode: 'orbit', slot: 1, start, end });
  const put: Record<string, (p: DraftItem[]) => void> = {
    'from the start': (p) => { p[0].effects.push(orbit(p[0].start, p[0].start + 2.5)); }, 'up to the end': (p) => { const z = p.at(-1)!; z.effects.push(orbit(z.end - 2, z.end)); }, 'on all of it': (p) => { for (const x of p) x.effects.push(orbit(x.start, x.end)); },
  };
  for (const h of found) for (const [what, camera] of Object.entries(put)) {
    const raw = rawOf(h); camera(raw); const own = raw.flatMap((p) => p.effects.map((e) => [e.start, e.end])), on = changeBuildup(tl, h, raw, new Set(BUILDUP_PARTS));
    assert.deepEqual(on.flatMap((p) => p.effects.filter((e) => e.type === 'camera' && e.mode === 'orbit').map((e) => [e.start, e.end])), own, `${h.id} ${what}`);
    assert.ok(['asked', 'faces', 'ended'].every((x) => partsIn(on).has(x as BuildupPart)), `${h.id} ${what}`);
    // (between the map and the first kill there are ten seconds at the most, unless they go by fast)
    const slow = on.reduce((n, p) => { for (let t = p.start; t < p.end; t += 0.1) if (t > 226.3 && t < 285 && speedAt(p.speed, t) < 1.5) n += 0.1; return n; }, 0);
    if (h.round === 1) assert.ok(slow < 20, `${h.id} ${what}: ${slow.toFixed(1)} s at normal speed before the first kill`);
    assert.equal(firstDifference(changeBuildup(tl, h, on, new Set()), raw), null, `${h.id} ${what}`);
  }
  // the round goes on for a while after the last kill, and the camera is on there: the clip goes on shortly before the round is over
  const late = fakeTimeline({ rounds: [round({ number: 1, endTime: 330 })], endTime: 900, kills: [...[2, 3, 4, 5].map((v, i) => kill(220 - [14, 12, 3, 0][i], 6, v)), ...[10, 9].map((v, i) => kill(205.5 + i * 0.1, 2, v)), kill(285, 1, 6), kill(286, 1, 7)].sort((a, b) => a.time - b.time) });
  const g = detectHighlights(late).find((x) => x.slot === 1 && x.kind === 'clutch')!, held = [{ id: 'it-0', start: g.start, end: 290, effects: [orbit(287.5, 290)] }], cut = { ...g, end: 290, autoEnd: 290, waits: undefined };
  const all = changeBuildup(late, cut, held, new Set(BUILDUP_PARTS)); assert.ok(partsIn(all).has('ended'));
  assert.deepEqual(all.map((p) => [p.start, p.end]).slice(-2), [[g.start === 272 ? 258 : g.start, 289], [303, 332]]); assert.equal(firstDifference(changeBuildup(late, cut, all, new Set()), held), null);
  // and without the fast waits the clip leaves out the long time before it begins
  const h = found.find((x) => x.kind === 'clutch')!; assert.deepEqual(fresh(h, ['asked', 'map', 'faces', 'ended']).map((p) => [p.start, p.end]), [[214.5, 226.7], [272, 313.1]]);
});

test('without the map the clip needs less time before the first fight', () => {
  const h = found.find((x) => x.kills[0].time === 450)!, start = (...want: BuildupPart[]): number => fresh(h, want)[0].start;
  assert.ok(start('asked', 'map') < start('asked') - 3 && start('asked') < h.start, `${start('asked', 'map')} ${start('asked')} ${h.start}`);
});
