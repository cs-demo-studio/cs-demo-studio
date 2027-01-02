import assert from 'node:assert/strict';
import { test } from 'node:test';
import { outputLength } from '../src/clips/speed.ts';
const videoLength = (it: { speed?: never; start: number; end: number }) => outputLength(it.speed, it.start, it.end);
import { clampHold } from '../src/highlights/holds.ts';
import { makeSidecar, partFromSidecar, readSidecar, demoRangeOf } from '../src/highlights/demoexport.ts';
import { shotsOf } from '../src/edit/shots.ts';
import { detectHighlights } from '../src/highlights/detect.ts';
import { checkProject, readProject, workText, writeProject } from '../src/highlights/record.ts';
import { disk, open, timeline, wait } from './hold-stand.ts';

const A = 'auto:1:1:multi:220.04';
const near = (a: number, b: number, eps = 1e-3, m = '') => assert.ok(Math.abs(a - b) <= eps, `${m} expected ${b}, got ${a}`);
let demos = 0;
async function movie() {
  const name = `m${++demos}.dem`, x = await open(timeline({ name })), { p, app } = x;
  disk.clear();
  p.keep(A, true);
  app.set({ screen: 'edit' }); app.pause(); await wait();
  const it = p.items()[0];
  p.seekItem(it.id, 222);
  const h = p.addHold({ kind: 'situation' })!;
  await wait();
  return { ...x, name, it: p.items()[0], h };
}
const at = (x: { p: Awaited<ReturnType<typeof movie>>['p'] }) => { const t = x.p.outTime(), m = x.p.itemAt(t)!; return [Math.round(t * 1000) / 1000, m.demo, Math.round(m.into * 1000) / 1000]; };

test('the playhead stays in the middle of a hold while things are edited', async () => {
  const x = await movie(), { p, it, h, app } = x;
  const start = p.outOf(it.id, 222);
  near(p.movieLength(), it.end - it.start + 3);
  near(p.outTime(), start + 1.5, 1e-3, 'on its graphic');
  // an effect, a slider, a longer hold
  it.effects.push({ id: 'x', type: 'xray', start: 222, end: 224, strength: 1, look: 'steady' }); p.changed(); p.commit(); await wait(20);
  assert.deepEqual(at(x), [Math.round((start + 1.5) * 1000) / 1000, 222, 1.5]);
  p.changeHold(it.id, h.id, { seconds: 5 }); await wait(20); near(p.outTime(), start + 1.5); near(p.movieLength(), it.end - it.start + 5);
  p.changeHold(it.id, h.id, { seconds: 1 }); await wait(20); near(p.outTime(), start + 1, 1e-3, 'at its end when it got shorter than that');
  p.changeHold(it.id, h.id, { seconds: 3 }); p.commit(); await wait(20); near(p.outTime(), start + 1);
  // a clip that gets longer before it
  p.trimItem(it.id, 'start', it.start - 2); p.commit(); await wait(20); near(p.outTime(), start + 2 + 1);
  p.undo(); await wait(20); near(p.outTime(), start + 1, 1e-3, 'undo');
  // raw while a button is held, and back
  p.seekItem(it.id, 222, 2); near(p.outTime(), start + 2);
  p.showRaw(true); await wait(20); near(app.frameSource!.duration, p.items()[0].end - p.items()[0].start); near(p.outTime(), start + 2);
  p.showRaw(false); await wait(20); near(p.outTime(), start + 2);
});

test('marked up to the second half of a hold in the middle of the clip: an effect is on in it, and up to the first half it is not', async () => {
  const x = await movie(), { p, it } = x, start = p.outOf(it.id, 222);
  const on = (into: number): boolean => p.moviePlan()!.at(start + into).layers[0].xray;
  for (const [a, b, inIt] of [[-1, 2.9, true], [-0.15, 2.8, true], [-1, 3, true], [-1, 1, false], [0.1, 2.8, true]] as const) {
    p.range = { a: start + a, b: start + b };
    p.addEffect('xray'); await wait(20);
    assert.deepEqual([on(0.2), on(2.5), on(3.2)], [inIt, inIt, false], `marked from ${a} to ${b} s of a pause of 3 s`);
    p.undo(); await wait(20);
  }
});

test('a hold that was trimmed off is in nobody\'s way at that edge, and is not changed', async () => {
  const x = await movie(), { p, h } = x, i = () => p.items()[0];
  p.trimItem(i().id, 'start', 222.03); p.commit(); await wait(20);
  const length = p.movieLength(), own = p.addHold(undefined, { item: i(), demo: i().start })!;
  await wait(20);
  assert.ok(own.id !== h.id && own.time === 222.03);
  near(p.movieLength(), length + 3);
  assert.equal(i().speed!.holds!.length, 1, 'the one nobody sees has made room');
});

test('W in a hold: the pause with how it ended goes after it, and both can be picked', async () => {
  const x = await movie(), { p, h } = x, i = () => p.items()[0];
  p.addHold({ kind: 'result' }, { item: i(), demo: i().end }); await wait(20);
  p.seekItem(i().id, 222, 1); assert.ok(p.trimToPlayhead('end')); await wait(20);
  const [first, last] = i().speed!.holds!;
  assert.deepEqual([first.id, last.card?.kind], [h.id, 'result']);
  assert.ok(last.time - first.time > 0.03 && i().end - last.time < 0.002, `${first.time}, ${last.time}, ${i().end}`);
  for (const one of [first, last]) { p.selectHold(i().id, one.id); await wait(20); assert.equal(p.itemAt(p.outTime())!.demo, one.time); }
});

test('the raw clip while a button is held: the same clip, also right before a transition, and the playhead comes back', async () => {
  const x = await movie(), { p, app } = x, [a] = p.items();
  p.keep(p.all().find((c) => c.slot === 7 && c.kind !== 'round')!.id, true); await wait(20);
  p.setTransition(p.items()[1].id, 'fade'); p.addHold({ kind: 'result' }, { item: p.items()[0], demo: p.items()[0].end }); await wait(20);
  const end = p.pieceOf(a.id)!.outEnd;
  for (const before of [4, 2.9, 1.5, 0.8]) {
    p.seekOut(end - before); await wait(20);
    const was = p.outTime();
    p.showRaw(true); await wait(20);
    const plan = (app.frameSource as unknown as { plan: { demoAt(t: number): { clip: number } } }).plan;
    assert.equal(plan.demoAt(app.frameTime).clip, 0, `${before} s before its end the clip itself is shown`);
    p.showRaw(false); await wait(20);
    near(p.outTime(), was, 0.05, `${before} s before its end`);
  }
});

test('Reset clip: the playhead stays at its moment of the clip', async () => {
  const x = await movie(), { p } = x;
  p.keep(p.all().find((c) => c.slot === 7 && c.kind !== 'round')!.id, true); await wait(20);
  p.slowDown(); await wait(20);
  p.seekItem(p.items()[0].id, 224.13); await wait(20);
  assert.ok(p.startOver(p.items()[0].clipId)); await wait(20);
  const now = p.itemAt(p.outTime())!;
  assert.deepEqual([now.item.id, Math.round(now.demo * 100) / 100], [p.items()[0].id, 224.13]);
});

test('an upright video is made ready on the Edit screen for the view that is there, which is not upright', async () => {
  const x = await movie(), { p, app } = x, size = () => { const { output } = (app.frameSource as unknown as { job: { output: { width: number; height: number } } }).job; return [output.width, output.height]; };
  p.setOutput({ width: 1080, height: 1920 }); await wait(20);
  assert.deepEqual(size(), [1920, 1080]);
  app.set({ screen: 'export' }); await wait(20);
  assert.deepEqual(size(), [1080, 1920], 'the Export screen shows the picture of the video');
  p.setOutput({ width: 1440, height: 1080 }); app.set({ screen: 'edit' }); await wait(20);
  assert.deepEqual(size(), [1440, 1080]);
  p.setOutput({ width: 1920, height: 1080 });
});

test('split, trim and delete in and around a hold, and undo', async () => {
  const x = await movie(), { p, it, h } = x, start = p.outOf(it.id, 222), whole = p.movieLength(), from = { a: it.start, b: it.end };
  // S in the middle of it: the hold stays whole, at the start of the second half
  assert.ok(p.splitAtPlayhead()); await wait(20);
  const [a, b] = p.items();
  assert.deepEqual([a.end, b.start, a.speed, b.speed!.holds!.map((y) => y.time)], [222, 222, undefined, [222]]);
  near(p.movieLength(), whole); near(p.outTime(), start, 1e-3, 'at the cut');
  p.undo(); await wait(20); assert.equal(p.items().length, 1); assert.equal(p.items()[0].speed!.holds!.length, 1); near(p.movieLength(), whole);
  const i = () => p.items()[0];
  // Q in it: the clip begins with it
  p.seekItem(i().id, 222, 1); assert.ok(p.trimToPlayhead('start')); await wait(20);
  assert.equal(i().start, 222); near(p.movieLength(), from.b - 222 + 3); near(p.outTime(), 0); assert.equal(p.itemAt(1)!.demo, 222);
  p.undo(); await wait(20);
  // W in it: the clip ends with it
  p.seekItem(i().id, 222, 1); assert.ok(p.trimToPlayhead('end')); await wait(20);
  // (the thousandth after it is no picture: the movie ends with the pause)
  assert.equal(i().end, 222.001); near(p.movieLength(), 222 - from.a + 3, 1e-6); near(p.outTime(), start + 1);
  assert.equal(p.targetJob()!.clips.length, 1);
  // pulled in further it is out of the clip, and back when the clip is pulled out again
  p.trimItem(i().id, 'end', 221); p.commit(); await wait(20); near(p.movieLength(), 221 - from.a); assert.equal(i().speed!.holds!.length, 1);
  p.trimItem(i().id, 'end', 226); p.commit(); await wait(20); near(p.movieLength(), 226 - from.a + 3);
  p.undo(); p.undo(); p.undo(); await wait(20); near(p.movieLength(), whole);
  // moved and deleted
  assert.ok(p.changeHold(i().id, h.id, { time: 221 })); p.commit(); await wait(20); near(p.outOf(i().id, 223), 223 - from.a + 3);
  assert.ok(!p.changeHold(i().id, h.id, { time: 221 }));
  p.sel = { kind: 'hold', item: i().id, id: h.id }; assert.ok(p.deleteSelection()); await wait(20); assert.equal(i().speed, undefined); near(p.movieLength(), whole - 3);
  p.undo(); await wait(20); assert.equal(i().speed!.holds![0].time, 221);
});

test('a second hold at the same place is the first one; the speed line and "keep the clip\'s length" leave it alone', async () => {
  const x = await movie(), { p, it, h } = x;
  assert.equal(p.addHold()!.id, h.id); assert.equal(p.items()[0].speed!.holds!.length, 1);
  const before = p.movieLength();
  p.setKeepLength(it.id, true);
  const s = p.addSpeedPointAt(it.id, 220)!, t = p.addSpeedPointAt(it.id, 224)!;
  const edit = p.speedEditStart(it.id)!;
  p.speedEditStep(edit, (l) => { l.points.find((y) => y.id === s.id)!.speed = 0.5; return [s.id]; }); p.commit(); await wait(20);
  near(p.movieLength(), before, 2e-3, 'as long as it was'); near(p.itemOutLength(p.items()[0]), before, 2e-3); near(videoLength(p.items()[0] as never), before, 2e-3);
  assert.equal(p.items()[0].speed!.holds![0].seconds, 3); void t;
});

test('a clip that is taken off and ticked again, the next day, and the file next to an exported demo', async () => {
  const x = await movie(), { p, h, name } = x;
  assert.ok(p.clipEdited(A));
  p.keep(A, false); assert.ok(p.clipEdited(A), 'its edit waits'); p.keep(A, true); await wait(20);
  assert.deepEqual(p.items()[0].speed!.holds!.map(({ time, seconds, card }) => [time, seconds, card]), [[222, 3, { kind: 'situation' }]]);
  await p.flush();
  const rec = structuredClone([...disk.values()][0]) as never as Parameters<typeof workText>[0];
  assert.equal(rec.version, 7);
  const y = await open(timeline({ name })); assert.deepEqual(y.p.items()[0].speed, p.items()[0].speed);
  // the text that tells whether two records hold the same work
  const bare = structuredClone(rec); delete bare.movie.items[0].speed;
  assert.notEqual(workText(rec, []), workText(bare, []));
  p.exportClip(A);
  const [part] = p.targetParts(), range = demoRangeOf(part.items), side = JSON.parse(JSON.stringify(makeSidecar(part, 'match.dem', range, 200)));
  assert.equal(side.version, 6); assert.deepEqual(side.effectsList, ['hold']); assert.equal(side.items[0].speed.holds[0].time, 22);
  const back = partFromSidecar(readSidecar(side)!, 0, 50); assert.equal(back.items[0].speed!.holds![0].time, 22); near(videoLength(back.items[0] as never), range.end - range.start + 3);
  near(p.targetJob()!.clips[0].speed!.holds![0].seconds, 3); void h;
});

test('the pause with how it ended closes the clip: it goes along when the end is moved', async () => {
  const x = await movie(), { p, it } = x, i = () => p.items()[0], last = () => i().speed!.holds!.find((h) => h.card?.kind === 'result')!;
  p.addHold({ kind: 'result' }, { item: it, demo: it.end }); await wait(20);
  near(last().time, i().end - 0.001, 1e-6);
  const whole = p.movieLength(), end = i().end;
  p.trimItem(i().id, 'end', end - 1); p.commit(); await wait(20);
  near(last().time, end - 1.001, 1e-6); near(p.movieLength(), whole - 1);
  p.trimItem(i().id, 'end', end + 1.5); p.commit(); await wait(20);
  near(last().time, end + 1.499, 1e-6); near(p.movieLength(), whole + 1.5);
  p.undo(); p.undo(); await wait(20); near(last().time, end - 0.001, 1e-6);
  // on the Clips screen too
  const h = p.clipOf(i())!;
  p.trimClip(h, h.start, h.end - 0.5); p.commit(); await wait(20);
  near(last().time, i().end - 0.001, 1e-6); near(i().end, end - 0.5, 1e-3);
  // another pause is about its own moment: it stays there, out of the clip
  p.trimItem(i().id, 'end', 221.5); p.commit(); await wait(20);
  assert.equal(i().speed!.holds!.find((y) => y.card?.kind === 'situation')!.time, 222); near(last().time, 221.499, 1e-6);
});

test('the last pause stays the last picture when the demo ends a little before the clip did', async () => {
  const x = await movie(), { p, it, name } = x, last = (i: { speed?: { holds?: { card?: { kind: string }; time: number }[] } }) => i.speed!.holds!.find((h) => h.card?.kind === 'result')!.time;
  p.addHold({ kind: 'result' }, { item: it, demo: it.end }); await p.flush();
  // the demo of this clip alone ends with its last recorded picture
  p.exportClip(A);
  const [part] = p.targetParts(), range = demoRangeOf(part.items), side = JSON.stringify(makeSidecar(part, 'match.dem', range, 200)), end = JSON.parse(side).items[0].end as number;
  for (const less of [0, 0.0004, 0.001, 0.0144, 0.05]) {
    const [back] = partFromSidecar(readSidecar(JSON.parse(side))!, 0, end - less).items;
    near(last(back), back.end - 0.001, 1e-6, `${less} s shorter`); near(back.end, end - less, 6e-4); near(videoLength(back as never), back.end - back.start + 6, 2e-3);
  }
  // saved edits of a demo that is there only as far as that
  const short = timeline({ name, end: it.end - 0.3 }), [saved] = readProject(checkProject(structuredClone([...disk.values()][0]))!, detectHighlights(short), short).state.movie.items;
  near(saved.end, it.end - 0.3, 1e-3); near(last(saved), saved.end - 0.001, 1e-6);
  assert.equal(saved.speed!.holds!.find((h) => h.card?.kind === 'situation')!.time, 222, 'another pause is about its own moment');
});

test('a demo that was there only in part and is whole again: the last pause is at the end of the clip as before', async () => {
  const x = await movie(), { p, it, name } = x; p.addHold({ kind: 'result' }, { item: it, demo: it.end }); await p.flush();
  const whole = timeline({ name }), short = timeline({ name, end: it.end - 0.3 }), was = checkProject(structuredClone([...disk.values()][0]))!, open = (rec: unknown, tl: typeof whole) => readProject(checkProject(JSON.parse(JSON.stringify(rec)))!, detectHighlights(tl), tl);
  const inPart = open(was, short), again = writeProject(inPart.state, detectHighlights(short), name, short.info.endTime);
  near(inPart.state.movie.items[0].end, it.end - 0.3, 1e-3); assert.deepEqual(again.movie.items, was.movie.items);
  const [back] = open(again, whole).state.movie.items; assert.deepEqual([back.end, back.speed], [p.items()[0].end, p.items()[0].speed]);
});

test('marked from a pixel before the next clip on: the pause that ends this one is not meant', async () => {
  const x = await movie(), { p, it } = x, one = () => p.items()[0], on = (i: number) => p.marked().map((m) => p.items().indexOf(m.item)).includes(i);
  p.addHold({ kind: 'result' }, { item: it, demo: it.end }); p.keep('auto:2:1:special:250.52', true); await wait(20);
  assert.equal(p.items().length, 2);
  for (const join of ['cut', 'fade'] as const) {
    p.setTransition(p.items()[1].id, join); p.commit(); await wait(20);
    const a = p.pieceOf(one().id)!, b = p.pieceOf(p.items()[1].id)!;
    for (const before of [0.03, 0.5, 1.4]) { p.range = { a: a.outEnd - before, b: b.outStart + 2 }; assert.deepEqual([on(0), on(1)], [false, true], `${join}, ${before} s before the cut`); }
    // half of it, or all: that is meant
    p.range = { a: a.outEnd - 1.6, b: b.outStart + 2 }; assert.deepEqual([on(0), on(1)], [true, true], join);
    p.range = { a: a.outEnd - 5, b: b.outStart + 2 }; assert.deepEqual(p.marked().map((m) => m.end)[0], one().end);
    // a range that ends in the first half of it stops in front of it
    p.range = { a: a.outEnd - 5, b: a.outEnd - 2 }; near(p.marked()[0].end, one().end - 0.006, 1e-6);
  }
});

test('a zoom that is marked while the picture stands still is there as long as it stands', async () => {
  const x = await movie(), { p, it } = x; p.addHold({ kind: 'result' }, { item: it, demo: it.end }); await wait(20);
  const whole = p.movieLength(), start = p.outOf(it.id, 222);
  for (const [a, b] of [[start + 0.5, start + 2.5], [whole - 2, whole - 1]]) {
    p.range = { a, b }; const e = p.addEffect('fov')!; await wait(20);
    assert.equal(p.moviePlan()!.at((a + b) / 2).layers[0].fov, 60); assert.equal(p.moviePlan()!.at(a - 1.2).layers[0].fov, 90);
    p.removeEffect(p.items()[0].id, e.id); p.commit(); await wait(20);
  }
});

test('the faces go along with the end of the clip, and an effect marked within the last pause is on in it', async () => {
  const x = await movie(), { p, it } = x, i = () => p.items()[0];
  it.effects.push({ id: 'f', type: 'alive', start: 222, end: it.end }); p.addHold({ kind: 'result' }, { item: it, demo: it.end }); await wait(20);
  const end = i().end;
  p.trimItem(i().id, 'end', end + 1.5); p.commit(); await wait(20);
  near(i().effects.find((e) => e.type === 'alive')!.end, end + 1.5, 1e-6);
  const whole = p.movieLength();
  // a camera that goes up to the last moment that is shown is the last one of the clip
  const cameras = shotsOf({ start: 100, end: 106, effects: [{ id: 'c', type: 'camera', mode: 'orbit', slot: 1, start: 103, end: 105.999 }] });
  assert.deepEqual(cameras.map((c) => [c.start, c.end, c.effect?.id]), [[100, 103, undefined], [103, 106, 'c']]);
  // a range up to the end of the movie, and one up to where the last pause begins: that is another thing
  p.range = { a: whole - 5, b: whole }; near(p.marked()[0].end, i().end, 1e-6);
  p.range = { a: whole - 5, b: whole - 3 }; near(p.marked()[0].end, i().end - 0.006, 1e-6);
  p.range = { a: whole - 2, b: whole - 1 };
  const [m] = p.marked(); near(m.end, i().end, 1e-6); near(m.end - m.start, 0.1, 1e-3);
  assert.ok(p.addEffect('xray')); await wait(20);
  const plan = p.moviePlan()!; assert.ok(plan.at(whole - 1.5).layers[0].xray && plan.at(whole - 2.9).layers[0].xray && !plan.at(whole - 3.5).layers[0].xray);
});

test('marked in the middle of a hold: an effect that is on while the demo stands still', async () => {
  const x = await movie(), { p, it } = x, start = p.outOf(it.id, 222);
  p.range = { a: start + 0.5, b: start + 2.5 };
  assert.deepEqual(p.marked().map((m) => [m.start, m.end]), [[222, 222.1]]);
  const e = p.addEffect('xray')!; await wait(20);
  near(p.range.a!, start + 0.5); near(p.range.b!, start + 2.5);
  const plan = p.moviePlan()!; assert.ok(plan.at(start + 1).layers[0].xray && plan.at(start + 2.5).layers[0].xray && !plan.at(start - 0.1).layers[0].xray && !plan.at(start + 3.2).layers[0].xray, `${e.start} ${e.end}`);
  assert.equal(clampHold(99), 10);
});
