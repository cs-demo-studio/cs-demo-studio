// Somebody works on a demo here, goes back to 3.1 for some evenings and comes here again (or has both next to each
// other): the work of either is on the screen or among the earlier versions, and the panel says when there is more.
// The real project with the real store and local server; 3.1 is the stand-in of ./edits-fixtures.ts.
//   node test/edits-back-and-forth.test.ts [random sequences] [seed]
import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { demoIdOf } from '../src/core/demoid.ts';
import { detectHighlights } from '../src/highlights/detect.ts';
import { makeSidecar, partFromSidecar, readSidecar } from '../src/highlights/demoexport.ts';
import { asFoundBefore } from '../src/highlights/record.ts';
import type { Highlight, HighlightEffect } from '../src/highlights/types.ts';
import {
  A, B, browser, browserFaults, browserReads, C, close, D, dayIn31, E, in31, inBrowser, KILLS, net, newDemo, olderOnDisk, onDisk, puts, restartServer, start,
  timeline, toDisk, v6, wall, WALLBANG, type Demo, type DemoSpec, type OpenOptions, type ProjectT, type Record31,
} from './edits-fixtures.ts';
import { ended, recordingBytes } from './recording-bytes.ts';

after(close);
beforeEach(() => {
  net.answer = null;
  net.log.length = 0;
  browser.clear();
  browserReads.length = 0;
  Object.assign(browserFaults, { open: 0, read: 0, silent: false, slow: 0, writes: 0 });
});

const MORE = 'There are more edits of this demo, made with a version before 3.2. They are under "Earlier versions...".';
const PATH = 'C:\\demos\\match.dem';
const LIST: OpenOptions = { path: PATH };
/** Dropped into the window: 3.1 keeps these edits under the bare file name. */
const DROPPED: OpenOptions = {};
const key = (d: Demo) => d.id!.key;
const movie = (p: ProjectT) => p.items().map((it) => it.clipId);
/** The clips in the movie of each earlier version, the oldest first. */
const older = (d: Demo) => olderOnDisk(key(d)).map((r) => (r.movie.items as { clipId: string }[]).map((it) => it.clipId));
const xray = (id: string, from: number, to: number): HighlightEffect => ({ id, type: 'xray', start: from, end: to, strength: 1, look: 'steady' });
/** A day here: the program is started, the demo opened, `work` done, and the program closed. (By flush(), here and in the other days:
 *  saveForClose() stops waiting after 2.5 seconds, and on a busy machine one save can take longer.) */
async function dayHere(demo: Demo, o: OpenOptions = LIST, work: (p: ProjectT) => void = () => {}): Promise<ProjectT> {
  await restartServer(key(demo));
  const x = start();
  await x.open(demo, o);
  work(x.p);
  await x.p.flush();
  return x.p;
}
const own = (from: number) => `manual:own-${from}`;
/** In 3.1: a clip of one's own goes into the movie. */
const addOwn = (from: number) => (r: Parameters<ReturnType<typeof in31.own>>[0]) => {
  in31.own(from, from + 4)(r);
  r.manual.at(-1)!.id = r.movie.items.at(-1)!.clipId = own(from);
};

// ---------------------------------------------------------------- nothing was changed here

test('work done in 3.1 after the demo was opened here once is on the screen the next time', async () => {
  const demo = await newDemo();
  // (one clip that was thrown away is not found any more, which is nothing to tell of)
  inBrowser('kzds-projects', PATH, v6(demo, 3, { discarded: ['auto:9:3:special:660.50'] }));
  assert.deepEqual(movie(await dayHere(demo)), [A, B, C]);
  dayIn31(demo, LIST, (r, clips) => { addOwn(10)(r); addOwn(40)(r); in31.add(E)(r, clips); in31.takeOff(B)(r); });
  const p = await dayHere(demo);
  assert.deepEqual(movie(p), [A, C, own(10), own(40), E]);
  assert.deepEqual([p.notes, p.notice(), p.canUndo(), p.hasOlder()], [[], null, false, true]);
  assert.deepEqual(older(demo), [[A, B, C]], 'what it takes the place of can be gone back to');
  // it is the demo's file now, and nothing is new the day after
  net.log.length = 0;
  const q = await dayHere(demo);
  assert.deepEqual([movie(q), q.notes, older(demo).length, puts()], [[A, C, own(10), own(40), E], [], 1, 0]);
  // the state that came from there is kept when it is changed here
  await dayHere(demo, LIST, (x) => { x.keep(D, true); });
  assert.deepEqual(older(demo), [[A, B, C], [A, C, own(10), own(40), E]]);
  assert.equal(browserFaults.writes, 0);
});

test('and so on, every time somebody goes back and comes again', async () => {
  const demo = await newDemo();
  dayIn31(demo, LIST, in31.add(A));
  const want = [A];
  assert.deepEqual(movie(await dayHere(demo)), want);
  for (const from of [10, 20, 30, 40, 50]) {
    // (once or twice there, once or twice here)
    dayIn31(demo, LIST, addOwn(from));
    dayIn31(demo, LIST, addOwn(from + 5));
    want.push(own(from), own(from + 5));
    for (let i = 0; i < (from % 20 ? 2 : 1); i++) {
      const p = await dayHere(demo);
      assert.deepEqual([movie(p), p.notes], [want, []]);
    }
  }
  assert.deepEqual(older(demo).map((m) => m.length), [1, 3, 5, 7, 9]);
});

test('the state that gives way is kept, however short ago another one was', async () => {
  const demo = await newDemo(), x = start();
  inBrowser('kzds-projects', PATH, v6(demo, 2));
  await x.open(demo, LIST);
  // (one version is kept with the first change)
  x.p.keep(E, true);
  await x.p.flush();
  x.p.undo();
  await x.p.flush();
  assert.deepEqual(older(demo), [[A, B]]);
  dayIn31(demo, LIST, in31.add(C));
  // (with the very request that replaces it: the program may end before the next one)
  net.answer = (m) => (m === 'POST' ? 'The disk is full.' : null);
  const y = start();
  await y.open(demo, LIST);
  await y.p.flush();
  assert.deepEqual([movie(y.p), older(demo)], [[A, B, C], [[A, B], [A, B]]]);
  net.answer = null;
  await y.p.flush();
  assert.equal(older(demo).length, 2, 'and once');
  const { savedAt } = olderOnDisk(key(demo)).at(-1);
  assert.ok(savedAt < onDisk(key(demo)).savedAt);
});

test('a piece that was cut shorter in 3.1 is a change, also when the new time has as many digits', async () => {
  const demo = await newDemo();
  inBrowser('kzds-projects', PATH, v6(demo, 1));
  await dayHere(demo);
  dayIn31(demo, LIST, (r) => { r.movie.items[0].end = 225.02; });
  const [it] = (await dayHere(demo)).items();
  assert.deepEqual([it.start, it.end, older(demo)], [217.037, 225.02, [[A]]]);
});

test('a change that was taken back here, or a clip ticked once more, is no change', async () => {
  const demo = await newDemo();
  inBrowser('kzds-projects', PATH, { ...v6(demo, 3), movie: { items: v6(demo, 3).movie.items.map((it) => ({ ...it, effects: [] })), markers: [] } });
  await dayHere(demo, LIST, (p) => { p.keep(E, true); p.saveNow(); p.undo(); p.keep(C, false); p.saveNow(); p.keep(C, true); });
  dayIn31(demo, LIST, in31.add(D));
  assert.deepEqual(movie(await dayHere(demo)), [A, B, C, D]);
});

test('work that was taken away again in 3.1 is away here too', async () => {
  const demo = await newDemo();
  inBrowser('kzds-projects', PATH, v6(demo, 2));
  await dayHere(demo);
  dayIn31(demo, LIST, in31.add(E));
  assert.deepEqual(movie(await dayHere(demo)), [A, B, E]);
  dayIn31(demo, LIST, in31.takeOff(E));
  const p = await dayHere(demo);
  assert.deepEqual([movie(p), p.notes], [[A, B], []], 'the same state was there before');
  assert.deepEqual(older(demo).at(-1), [A, B, E]);
  // all of it: 3.1 deletes the record then, and here nothing is taken away because something is not there
  dayIn31(demo, LIST, (r) => { r.movie.items = []; });
  assert.equal(browser.get('kzds-projects')!.has(PATH), false);
  assert.deepEqual(movie(await dayHere(demo)), [A, B]);
});

// ---------------------------------------------------------------- both were changed

test('when both were changed the edits here stay, the others are an earlier version, once, and the panel says so', async () => {
  const demo = await newDemo();
  inBrowser('kzds-projects', PATH, v6(demo, 2));
  await dayHere(demo, LIST, (p) => { p.keep(E, true); });
  dayIn31(demo, LIST, in31.add(C));
  const saved = onDisk(key(demo));
  for (let i = 0; i < 3; i++) {
    const p = await dayHere(demo, i === 1 ? DROPPED : LIST);
    assert.deepEqual([movie(p), p.notes, p.notice(), p.canUndo()], [[A, B, E], [MORE], null, false], 'said until somebody has looked');
    assert.deepEqual(older(demo), [[A, B], [A, B, C]]);
  }
  assert.deepEqual([onDisk(key(demo)).savedAt, onDisk(key(demo)).unread], [saved.savedAt, undefined], 'the edits themselves are the same version');
  // the user looks, and takes them
  const p = await dayHere(demo);
  const { list, use } = await p.olderVersions();
  assert.deepEqual([list.map((v) => [v.date === null, v.items]), p.notes], [[[true, 3], [false, 2]], []]);
  await use(list[0].name);
  await p.flush();
  assert.deepEqual(movie(p), [A, B, C]);
  assert.deepEqual((await dayHere(demo)).notes, []);
  // these are the ones of 3.1 now: when they go on there, they go on here
  dayIn31(demo, LIST, addOwn(70));
  const q = await dayHere(demo);
  assert.deepEqual([movie(q), q.notes], [[A, B, C, own(70)], []]);
  assert.deepEqual(older(demo).filter((m) => m.includes(E)), [[A, B, E]], 'and the ones made here can be gone back to');
});

test('who goes back to the state before all changes by hand has it the next day too', async () => {
  const demo = await newDemo();
  inBrowser('kzds-projects', PATH, v6(demo, 2));
  await dayHere(demo, LIST, (p) => { p.keep(E, true); });
  dayIn31(demo, LIST, in31.add(C));
  const p = await dayHere(demo), { list, use } = await p.olderVersions();
  await use(list.find((v) => v.date)!.name);
  await p.flush();
  assert.deepEqual(movie(p), [A, B]);
  const q = await dayHere(demo);
  assert.deepEqual([movie(q), q.notes], [[A, B], []], 'the work of 3.1 was seen, and left where it is');
});

test('two states that are saved in the same moment are two versions', async () => {
  const demo = await newDemo(), x = start(), real = Date.now, now = real();
  await x.open(demo, LIST);
  Date.now = () => now;
  try {
    for (const id of [A, B, C]) { x.p.keep(id, true); await x.p.flush(); }
    for (const id of [A, B, C]) x.p.keep(id, false);
    await x.p.flush();
  } finally { Date.now = real; }
  assert.deepEqual([onDisk(key(demo)).movie.items, older(demo)], [[], [[A, B, C]]]);
});

test('an earlier version of one record that the user took is not given up for a change in another one', async () => {
  const demo = await newDemo();
  inBrowser('kzds-projects', PATH, v6(demo, 1));
  inBrowser('kzds-projects', 'match.dem', v6(demo, 4));
  const p = await dayHere(demo), { list, use } = await p.olderVersions();
  await use(list[0].name);
  await p.flush();
  assert.deepEqual(movie(p), [A, B, C, D]);
  dayIn31(demo, LIST, addOwn(10));
  const q = await dayHere(demo);
  assert.deepEqual([movie(q), q.notes, older(demo).at(-1)], [[A, B, C, D], [MORE], [A, own(10)]]);
  dayIn31(demo, DROPPED, addOwn(20));
  assert.deepEqual(movie(await dayHere(demo)), [A, B, C, D, own(20)]);
});

test('on a day on which other clips are found, the same record is still nothing new', async () => {
  const demo = await newDemo(), blind: Demo = { id: demo.id, tl: { ...demo.tl, rounds: [] } as unknown as Demo['tl'] };
  inBrowser('kzds-highlights', PATH, v1(demo));
  inBrowser('kzds-projects', 'match.dem', v6(demo, 2, { trims: { [C]: { start: 418.77, end: 426.01 } }, drafts: { [D]: [{ start: 427.3, end: 432.3, effects: [] }] } }));
  await dayHere(demo, LIST, (p) => { p.keep(E, true); });
  const p = await dayHere(blind);
  assert.equal(p.byId(B) === null || p.all().length !== 5, true, 'the search does not find the same');
  assert.deepEqual([p.notes.filter((n) => n === MORE), older(demo).length], [[MORE], 2], 'the word is about the other record, from the first day');
  assert.deepEqual((await dayHere(demo)).notes.filter((n) => n === MORE), [MORE]);
  assert.equal(older(demo).length, 2);
});

test('the same work done on both sides is nothing new', async () => {
  const demo = await newDemo();
  inBrowser('kzds-projects', PATH, v6(demo, 1));
  await dayHere(demo, LIST, (p) => { p.keep(E, true); });
  dayIn31(demo, LIST, in31.add(E));
  const p = await dayHere(demo);
  assert.deepEqual([movie(p), p.notes, older(demo)], [[A, E], [], [[A]]]);
  // both are at the same point now: when one goes on, the other follows
  dayIn31(demo, LIST, in31.add(D));
  assert.deepEqual(movie(await dayHere(demo)), [A, E, D]);
});

test('a state that is among the earlier versions already is nothing new', async () => {
  const demo = await newDemo();
  inBrowser('kzds-projects', PATH, v6(demo, 1));
  await dayHere(demo, LIST, (p) => { p.keep(E, true); });
  dayIn31(demo, LIST, in31.add(C));
  const p = await dayHere(demo);
  await p.olderVersions();
  await p.flush();
  assert.deepEqual(older(demo), [[A], [A, C]]);
  // back to what was taken over at first
  dayIn31(demo, LIST, in31.takeOff(C));
  const q = await dayHere(demo);
  assert.deepEqual([movie(q), q.notes, older(demo)], [[A, E], [], [[A], [A, C]]]);
});

test('a demo that 3.1 had no edits for when it was opened here first', async () => {
  // only looked at here
  const one = await newDemo();
  await dayHere(one);
  assert.equal(onDisk(key(one)), null);
  dayIn31(one, LIST, in31.add(A));
  const p = await dayHere(one);
  assert.deepEqual([movie(p), p.notes], [[A], []]);
  // edited here, and there for the first time after that
  browser.clear();
  const two = await newDemo();
  await dayHere(two, LIST, (x) => { x.keep(B, true); });
  dayIn31(two, LIST, in31.add(C));
  const q = await dayHere(two);
  assert.deepEqual([movie(q), q.notes, older(two)], [[B], [MORE], [[C]]]);
  // edited here, and nothing was left of it
  browser.clear();
  const three = await newDemo();
  await dayHere(three, LIST, (x) => { x.keep(B, true); x.saveNow(); x.keep(B, false); });
  assert.deepEqual(onDisk(key(three)).movie.items, []);
  dayIn31(three, LIST, in31.add(C));
  const r = await dayHere(three);
  assert.deepEqual([movie(r), r.notes, older(three)], [[C], [], [[B]]], 'an empty movie is no edit of one\'s own, and no version to go back to');
});

test('edits that only came with a demo file give way to the work done in 3.1, as at a first opening', async () => {
  const clip: Highlight = {
    id: 'auto:1:9:multi:1220.04', kind: 'multi', badges: ['2K'], slot: 1, playerName: 'p1', round: 9, liveRound: 8, autoStart: 217.037, autoEnd: 226.13, start: 217.037, end: 226.13, coverage: 1,
    kills: [{ time: 220.037, victim: 6, weapon: 'ak47', headshot: false, tags: [] }, { time: 224.13, victim: 7, weapon: 'ak47', headshot: false, tags: [] }],
  };
  const beside = { ...LIST, sidecar: JSON.parse(JSON.stringify(makeSidecar(
    { clip, items: [{ start: 217.037, end: 226.13, effects: [xray('x', 219, 222)] }] }, 'source.dem', { start: 217.037, end: 226.13, hasCuts: false }, 0))) as unknown };
  const demo = await newDemo(), id = `manual:import:${clip.id}`;
  const p = await dayHere(demo, beside);
  assert.ok(p.byId(id));
  // 3.1 has read the file as well
  const { manual, drafts } = onDisk(key(demo));
  dayIn31(demo, LIST, (r) => { r.manual = manual; r.drafts = drafts; addOwn(10)(r); });
  const q = await dayHere(demo, beside);
  assert.deepEqual([movie(q), !!q.byId(id), q.sidecarOffer, q.notes], [[own(10)], true, null, []]);
  // it has not: the file is offered
  const other = await newDemo();
  await dayHere(other, beside);
  browser.clear();
  dayIn31(other, LIST, addOwn(10));
  const o = await dayHere(other, beside);
  assert.deepEqual([movie(o), !!o.byId(id), !!o.sidecarOffer], [[own(10)], false, true]);
  // a file that was put aside stays aside
  browser.clear();
  const third = await newDemo();
  inBrowser('kzds-projects', PATH, v6(third, 2));
  await dayHere(third, beside, (x) => { assert.ok(x.sidecarOffer); x.keepMine(); });
  dayIn31(third, LIST, addOwn(10));
  const q3 = await dayHere(third, beside);
  assert.deepEqual([movie(q3), q3.sidecarOffer], [[A, B, own(10)], null]);
});

// ---------------------------------------------------------------- clips that are not found here

test('work in 3.1 on a clip that is not found here that day is found all the same', async () => {
  // (the map cannot be loaded here: without it a wallbang is an ordinary kill)
  const there: OpenOptions = { ...LIST, map: wall };
  const what = async (first: Parameters<typeof dayIn31>[2], work: Parameters<typeof dayIn31>[2], here: (p: ProjectT) => void = () => {}) => {
    browser.clear();
    const demo = await newDemo(WALLBANG);
    dayIn31(demo, there, first);
    await dayHere(demo, LIST, here);
    dayIn31(demo, there, work);
    const p = await dayHere(demo), had = older(demo), again = await dayHere(demo);
    assert.deepEqual([movie(again), again.notes, older(demo)], [movie(p), p.notes, had], 'the same the day after');
    return { p, notes: p.notes.filter((n) => n === MORE), older: had };
  };
  const ticked = await what(in31.add(A), in31.add(B));
  assert.deepEqual([movie(ticked.p), ticked.notes, ticked.older], [[A, B], [], [[A]]]);
  // the same when something was changed here
  const changed = await what(in31.add(A), in31.add(B), (p) => { p.keep(E, true); });
  assert.deepEqual([movie(changed.p), changed.notes, changed.older], [[A, E], [MORE], [[A], [A, B]]]);
  // a trim only: the clip has the range of its edits here
  const cut = await what(in31.add(B), (r) => { r.trims[B] = { start: 240, end: 256 }; });
  const { start: from, end: to } = cut.p.byId(B)!;
  assert.deepEqual([from, to, cut.notes, cut.older], [240, 256, [], [[B]]], '3.1 has found the clip, so nothing was thrown out there');
  const alone = await what(in31.add(A), (r) => { r.trims[B] = { start: 240, end: 256 }; }, (p) => { p.keep(E, true); });
  assert.deepEqual([movie(alone.p), alone.notes, alone.older], [[A, E], [MORE], [[A], [A]]]);
});

// ---------------------------------------------------------------- 3.1 writes, and nobody did anything

test('a demo that was only opened in 3.1 has nothing new, whatever 3.1 writes then', async () => {
  const gone = 'auto:9:3:special:660.50'; // a clip that is not found any more: 3.1 throws it out of the record
  for (const version of [2, 3, 4, 5, 6]) {
    browser.clear();
    const demo = await newDemo(), first = v6(demo, 3);
    first.movie.items.splice(1, 0, { id: 'it-gone', clipId: gone, start: 657.5, end: 662.5, effects: [xray('g', 658, 659)], transitionIn: 'fade' });
    const effects = [xray('a', 419, 421), ...version === 2 ? [{ id: 'z', type: 'zoom', start: 421, end: 423, amount: 2, x: 0.5, y: 0.5, ease: 0.2 }] : [],
      ...version <= 3 ? [{ id: 's', type: 'speed', start: 422, end: 424, speed: 0.5, ramp: 0.1 }] : []] as HighlightEffect[];
    inBrowser('kzds-projects', PATH, { ...first, version, trims: { [E]: { start: 638.123, end: 650 } }, drafts: { [D]: [{ start: 428, end: 431.0004, effects }] } });
    assert.deepEqual(movie(await dayHere(demo)), [A, gone, B, C]);
    const work = onDisk(key(demo));
    // opened there, and something is changed and taken back
    dayIn31(demo, LIST);
    dayIn31(demo, LIST, (r) => { r.discarded.push(B); });
    dayIn31(demo, LIST, (r) => { r.discarded.pop(); });
    assert.equal((browser.get('kzds-projects')!.get(PATH) as { movie: { items: unknown[] } }).movie.items.length, 3);
    net.log.length = 0;
    const p = await dayHere(demo);
    assert.deepEqual([movie(p), p.notes.filter((n) => n === MORE), older(demo), puts()], [[A, gone, B, C], [], [], 0], `version ${version}`);
    assert.deepEqual(onDisk(key(demo)), work);
    // nor when the edits here were changed meanwhile
    await dayHere(demo, LIST, (x) => { x.keep(E, true); });
    const q = await dayHere(demo);
    assert.deepEqual([movie(q), q.notes.filter((n) => n === MORE), older(demo).length], [[A, gone, B, C, E], [], 1]);
    // but a real change is one
    dayIn31(demo, LIST, addOwn(10));
    assert.deepEqual((await dayHere(demo)).notes.filter((n) => n === MORE), [MORE]);
  }
});

/** A record of 1.x with two ticked highlights and an edit that waits, one of each on a highlight that is not found any more. */
const v1 = (demo: Demo) => ({
  version: 1, fileName: 'match.dem', endTime: demo.tl.info.endTime, manual: [], transitions: { [`auto:9:3:special:660.50>${A}`]: 'whip' }, checked: ['auto:9:3:special:660.50', A, C],
  edits: {
    [A]: { start: 216, end: 226, cuts: [220], removed: [], effects: [xray('x', 219, 221)] }, 'auto:5:3:special:620.00': { start: 618, end: 621, cuts: [], removed: [], effects: [xray('y', 619, 620)] },
    // (nothing but the range it was found with)
    [B]: { start: 247.52000427246094, end: 252.52000427246094, cuts: [], removed: [], effects: [] },
  },
});

test('the edits of 1.x that 3.1 converts by itself when it opens the demo are not new, the work on them is', async () => {
  const demo = await newDemo();
  inBrowser('kzds-highlights', PATH, v1(demo));
  const first = movie(await dayHere(demo));
  assert.deepEqual(first, ['auto:9:3:special:660.50', A, A, C]);
  dayIn31(demo, LIST);
  assert.ok(browser.get('kzds-projects')!.has(PATH), '3.1 has written its own');
  for (let i = 0; i < 2; i++) {
    const p = await dayHere(demo);
    assert.deepEqual([movie(p), p.notes.filter((n) => n === MORE), older(demo)], [first, [], []]);
  }
  dayIn31(demo, LIST, addOwn(30));
  const p = await dayHere(demo);
  assert.deepEqual([movie(p), older(demo)], [[A, A, C, own(30)], [first]]);
  assert.deepEqual(p.notes, [MORE], '3.1 threw out what is on the clips it does not find, so there is more in the version before');
  // the one of 1.x is still there, and nobody converts it again
  assert.deepEqual(movie(await dayHere(demo)), [A, A, C, own(30)]);
  // nor is it told of when 3.1 had converted it before the demo was opened here at all
  const { tl } = demo, other: Demo = { tl, id: (await newDemo()).id };
  const q = await dayHere(other);
  assert.deepEqual([movie(q), q.notes, older(other)], [[A, A, C, own(30)], [], []]);
});

// ---------------------------------------------------------------- several records of one demo

test('two records of one demo: opening the other way is no change, and the one that was worked on is shown', async () => {
  const demo = await newDemo();
  inBrowser('kzds-projects', PATH, v6(demo, 1));
  inBrowser('kzds-projects', 'match.dem', v6(demo, 4));
  const p = await dayHere(demo);
  assert.deepEqual([movie(p), p.notes, older(demo)], [[A], [MORE], [[A, B, C, D]]]);
  const q = await dayHere(demo, DROPPED);
  assert.deepEqual([movie(q), older(demo).length], [[A], 1]);
  await q.olderVersions();
  await q.flush();
  // the evening was spent on the other one, but the demo is opened from the list
  dayIn31(demo, DROPPED, in31.add(E));
  const r = await dayHere(demo);
  assert.deepEqual([movie(r), r.notes], [[A, B, C, D, E], []]);
  assert.deepEqual(older(demo).map((m) => m.length).sort(), [1, 4]);
  // now on both: the one that belongs to the way it is opened, and the other one is not lost
  dayIn31(demo, DROPPED, addOwn(20));
  dayIn31(demo, LIST, addOwn(30));
  const s = await dayHere(demo);
  assert.deepEqual([movie(s), s.notes], [[A, own(30)], [MORE]]);
  assert.deepEqual(older(demo).map((m) => m.length).sort(), [1, 4, 5, 6]);
  assert.deepEqual((await dayHere(demo, DROPPED)).notes, [MORE]);
});

test('one record that becomes what the other one says is a change all the same', async () => {
  const demo = await newDemo();
  inBrowser('kzds-projects', PATH, v6(demo, 2));
  inBrowser('kzds-projects', 'match.dem', v6(demo, 1));
  assert.deepEqual(movie(await dayHere(demo)), [A, B]);
  dayIn31(demo, LIST, in31.takeOff(B));
  assert.deepEqual(movie(await dayHere(demo)), [A]);
});

test('a word about more edits that nobody has looked at yet is not lost when a newer record is shown', async () => {
  const demo = await newDemo();
  inBrowser('kzds-projects', PATH, v6(demo, 1));
  inBrowser('kzds-projects', 'match.dem', v6(demo, 4));
  await dayHere(demo);
  dayIn31(demo, LIST, in31.add(E));
  const p = await dayHere(demo);
  assert.deepEqual([movie(p), p.notes], [[A, E], [MORE]]);
});

test('a record under another name is found when it comes: a copy of the demo, edited in 3.1', async () => {
  const demo = await newDemo(), copy: Demo = { id: demo.id, tl: timeline({ name: 'ace on dust.dem' }) };
  inBrowser('kzds-projects', PATH, v6(demo, 1));
  await dayHere(demo);
  const there: OpenOptions = { path: 'D:\\best\\ace on dust.dem' };
  dayIn31(copy, there, (r, clips) => { in31.add(A)(r, clips); in31.add(B)(r, clips); });
  assert.deepEqual(movie(await dayHere(demo)), [A, B]);
  // from then on its place is known
  dayIn31(copy, there, in31.add(C));
  assert.deepEqual(movie(await dayHere(demo)), [A, B, C]);
  await dayHere(demo, LIST, (p) => { p.keep(E, true); });
  dayIn31(copy, there, in31.add(D));
  const p = await dayHere(demo);
  assert.deepEqual([movie(p), p.notes, older(demo).at(-1)], [[A, B, C, E], [MORE], [A, B, C, D]]);
});

test('two old records that say the same are offered once', async () => {
  // (the pieces have other ids in each, and 3.1 found the demo in two places)
  const demo = await newDemo();
  dayIn31(demo, LIST, in31.add(A));
  for (const o of [DROPPED, { path: 'D:\\copy\\match.dem' }]) dayIn31(demo, o, (r, clips) => { in31.add(B)(r, clips); in31.add(C)(r, clips); });
  const p = await dayHere(demo);
  assert.deepEqual([movie(p), p.notes, older(demo)], [[A], [MORE], [[B, C]]]);
});

test('a record that says what another one says is noted: what is done in it later is found', async () => {
  const demo = await newDemo(), copy: Demo = { id: demo.id, tl: timeline({ name: 'ace on dust.dem' }) }, there: OpenOptions = { path: 'D:\\best\\ace on dust.dem' };
  const evening = async (work: Parameters<typeof dayIn31>[2], here: (p: ProjectT) => void = () => {}) => {
    dayIn31(copy, there, work);
    const p = await dayHere(demo, LIST, here);
    return [movie(p), p.notes];
  };
  dayIn31(demo, LIST, in31.add(A));
  await dayHere(demo);
  // the same clip is ticked on the copy, and the demo is opened here in between
  assert.deepEqual(await evening(in31.add(A)), [[A], []]);
  assert.ok(there.path! in onDisk(key(demo)).before.seen, 'its place is noted');
  assert.deepEqual(await evening(in31.add(B)), [[A, B], []]);
  // emptied, and worked on again after something was done here
  assert.deepEqual(await evening((r) => { r.movie.items = []; r.convertedFrom = 1; }, (p) => { p.keep(E, true); }), [[A, B, E], []]);
  assert.deepEqual(await evening(in31.add(D)), [[A, B, E], [MORE]]);
  assert.deepEqual(older(demo).at(-1), [D]);
});

test('so is one without anything in it, and one that 3.1 made of the edits of 1.x', async () => {
  const demo = await newDemo(), copy: Demo = { id: demo.id, tl: timeline({ name: 'ace on dust.dem' }) }, there: OpenOptions = { path: 'D:\\best\\ace on dust.dem' };
  await dayHere(demo, LIST, (p) => { p.keep(A, true); });
  inBrowser('kzds-projects', there.path!, v6(copy, 0, { convertedFrom: 1 }));
  assert.deepEqual((await dayHere(demo)).notes, []);
  assert.ok(there.path! in onDisk(key(demo)).before.seen);
  dayIn31(copy, there, in31.add(C));
  const p = await dayHere(demo);
  assert.deepEqual([movie(p), p.notes, older(demo)], [[A], [MORE], [[C]]]);
  // taken over from 1.x and edited here, always dropped in; 3.1 opens it from its list, and works on later
  const other = await newDemo();
  browser.clear();
  inBrowser('kzds-highlights', PATH, v1(other));
  await dayHere(other, DROPPED, (x) => { x.keep(E, true); });
  dayIn31(other, LIST);
  assert.deepEqual((await dayHere(other, DROPPED)).notes.filter((n) => n === MORE), []);
  assert.ok(PATH in onDisk(key(other)).before.seen);
  dayIn31(other, LIST, addOwn(30));
  assert.deepEqual((await dayHere(other, DROPPED)).notes.filter((n) => n === MORE), [MORE]);
  assert.ok(older(other).at(-1)!.includes(own(30)));
});

// ---------------------------------------------------------------- several demos, one name or one length

/** The game records over the same file name again and again. */
const DEMO1: OpenOptions = { path: 'C:\\cstrike\\demo1.dem' };
/** A demo of another match. */
const ANOTHER: DemoSpec = { end: 700, kills: KILLS.map((k) => ({ ...k, t: k.t + 4 })) };
/** In 3.1: the first clip that is found goes into the movie. */
const addFirst = (r: Record31, clips: Highlight[]) => in31.add(clips[0].id)(r, clips);

test('work of 3.1 on a new recording is found under a name that an earlier one had, however the demo is opened here', async () => {
  const first = await newDemo({ ...ANOTHER, name: 'demo1.dem' });
  for (const changed of [true, false]) {
    browser.clear();
    browserFaults.slow = 0;
    const demo = await newDemo({ name: 'demo1.dem' });
    // (the storage is slow and holds edits of many other demos: it is found at once all the same)
    for (let i = 0; i < 40; i++) inBrowser('kzds-projects', `D:\\old\\${i}.dem`, v6(first, 1, { fileName: `${i}.dem`, endTime: 1000 + i }));
    dayIn31(first, DEMO1, addFirst);
    if (!changed) dayIn31(demo, DROPPED, in31.add(B));
    // it is dropped into the window here, and opened from the list in 3.1, which replaces the edits of the first one
    assert.deepEqual(movie(await dayHere(demo, DROPPED, (p) => { p.keep(B, true); })), [B]);
    dayIn31(demo, DEMO1, (r, clips) => { in31.add(C)(r, clips); in31.add(E)(r, clips); });
    browserFaults.slow = 10;
    for (let i = 0; i < 2; i++) {
      const p = await dayHere(demo, DROPPED);
      assert.deepEqual([movie(p), p.notes, older(demo)], changed ? [[B], [MORE], [[C, E]]] : [[C, E], [], [[B]]]);
    }
  }
  // the earlier edits are the ones of this demo, from while it was recorded
  browser.clear();
  browserFaults.slow = 0;
  const bytes = recordingBytes(10, 20), name = 'demo1.dem';
  const half: Demo = { tl: timeline({ end: 440, name }), id: await demoIdOf(bytes) }, whole: Demo = { tl: timeline({ name }), id: await demoIdOf(ended(bytes)) };
  dayIn31(half, DEMO1, in31.add(A));
  assert.deepEqual(movie(await dayHere(whole, DROPPED, (p) => { p.keep(B, true); })), [A, B]);
  dayIn31(whole, DEMO1, in31.add(D));
  const p = await dayHere(whole, DROPPED);
  assert.deepEqual([movie(p), p.notes, older(whole).at(-1)], [[A, B], [MORE], [D]]);
  // also when the demo has another name by now
  dayIn31(whole, DEMO1, in31.add(E));
  await dayHere({ id: whole.id, tl: timeline({ name: 'ace.dem' }) }, { path: 'E:\\ace.dem' });
  assert.deepEqual(older(whole).at(-1), [D, E]);
});

test('the places of other demos are looked at again in turns, however many there are', async () => {
  const demo = await newDemo(), other = await newDemo({ ...ANOTHER, name: 'pov.dem' }), pov: Demo = { id: demo.id, tl: timeline({ name: 'pov.dem' }) };
  for (let i = 0; i < 40; i++) inBrowser('kzds-projects', `D:\\old\\${i}.dem`, v6(other, 1, { fileName: `${i}.dem`, endTime: 1000 + i }));
  dayIn31(other, DROPPED, addFirst);
  await dayHere(demo, LIST, (p) => { p.keep(A, true); });
  await dayHere(demo);
  // the other demo is deleted; this one is called pov.dem on an evening in 3.1, and has its own name again after that
  dayIn31(pov, DROPPED, in31.add(C));
  browserReads.length = 0;
  browserFaults.slow = 10;
  let days = 0, notes: string[] = [];
  for (; days < 40 && !notes.length; days++) {
    await restartServer(key(demo));
    const x = start(), t0 = Date.now();
    await x.open(demo, LIST);
    assert.ok(Date.now() - t0 < 5000, `${Date.now() - t0} ms`);
    ({ notes } = x.p);
    assert.deepEqual(movie(x.p), [A]);
    await x.p.flush();
  }
  assert.deepEqual([notes, older(demo)], [[MORE], [[C]]]);
  assert.ok(days > 1, 'not all of them at once');
  assert.equal(new Set(browserReads.slice(0, 41)).size, 41, 'each when it is its turn, and none twice before all were read');
  // from then on its place is known
  dayIn31(pov, DROPPED, in31.add(D));
  await dayHere(demo);
  assert.deepEqual(older(demo).at(-1), [C, D]);
});

/** A clip that was exported as a demo file with its edits file: many are exactly as long as each other, and the kill comes
 *  three seconds after the start. Of another kill only the demo of the match knows. `round` is the one there. */
async function exported(name: string, by: number, dies: number, round: number) {
  const end = 4.981450080871582, demo = await newDemo({ name, end, rounds: 1, kills: [{ t: 3.01, by, dies, hs: true }] });
  const clip: Highlight = {
    id: `auto:${by}:${round}:special:${round * 100 + 3}.01`, kind: 'special', badges: ['Headshot'], slot: by, playerName: `p${by}`, round, liveRound: round,
    autoStart: 0, autoEnd: end, start: 0, end, coverage: 1,
    kills: [{ time: 3.01, victim: dies, weapon: 'ak47', headshot: true, tags: ['headshot'] }, { time: 9.5, victim: 1, weapon: 'ak47', headshot: false, tags: [] }],
  };
  const sidecar = JSON.parse(JSON.stringify(makeSidecar({ clip, items: [{ start: 0, end, effects: [] }] }, 'match.dem', { start: 0, end, hasCuts: false }, 0))) as unknown;
  const own = partFromSidecar(readSidecar(sidecar)!, 0, end).clip;
  /** In 3.1, which has read the edits file: its clip goes into the movie, with `effects` effects. */
  const tick = (effects: number) => (r: Record31): void => {
    r.manual = [own];
    r.movie.items = [{ id: 'it-1', clipId: own.id, start: 0, end: 4.981, effects: Array.from({ length: effects }, (_, i) => xray(`x${i}`, 1, 2 + i / 10)), transitionIn: 'cut' }];
  };
  return { demo, id: own.id, tick, list: { path: `C:\\demos\\${name}`, sidecar }, dropped: { sidecar } };
}

test('exported clips of the same length do not get the edits of each other', async () => {
  const mine = await exported('match - p2 round 4 Headshot.dem', 2, 7, 4);
  // another player's, another victim's, and one that only the clip of its edits file tells apart
  const others = [
    await exported('match - p1 round 4 Headshot.dem', 1, 6, 4), await exported('match - p2 round 5 Headshot.dem', 2, 8, 5), await exported('match - p2 round 6 Headshot.dem', 2, 7, 6),
  ];
  /** The movie, the clips from edits files, and what there is from 3.1. */
  const what = (p: ProjectT) => [p.items().map((it) => [it.clipId, it.effects.length]), p.all().filter((h) => h.kind === 'manual').map((h) => h.id), p.notes];
  // only opened here, and the others are worked on in 3.1 after that
  assert.deepEqual(what(await dayHere(mine.demo, mine.list)), [[], [mine.id], []]);
  for (const other of others) {
    dayIn31(other.demo, other.list, other.tick(3));
    for (const o of [mine.list, mine.dropped]) assert.deepEqual(what(await dayHere(mine.demo, o)), [[], [mine.id], []]);
  }
  assert.deepEqual(older(mine.demo), []);
  // the same after a change here, and for a demo that is opened for the first time next to them
  await dayHere(mine.demo, mine.list, (p) => { p.keep(mine.id, true); });
  assert.deepEqual(what(await dayHere(mine.demo, mine.list)), [[[mine.id, 0]], [mine.id], []]);
  assert.deepEqual(older(mine.demo), [[]], 'the one from before the change');
  const fresh = await exported('match - p2 round 7 Headshot.dem', 2, 7, 7);
  assert.deepEqual([what(await dayHere(fresh.demo, fresh.dropped)), older(fresh.demo)], [[[], [fresh.id], []], []]);
  // the edits file was read once: the demo is known by its clip also when the file is not there any more
  assert.deepEqual(what(await dayHere(mine.demo, { path: mine.list.path })), [[[mine.id, 0]], [mine.id], []]);
  // it never was there: then the kill tells most of them apart, by its player, its victim, and how it was done
  const bare = await exported('p2.dem', 2, 9, 4), body = await exported('body.dem', 2, 7, 4);
  body.demo.tl.kills[0].headshot = false;
  for (const { demo, list: { path } } of [bare, body]) {
    const mark = await dayHere(demo, { path }, (p) => { p.addManual(1, 2); });
    for (const p of [mark, await dayHere(demo, { path })]) assert.deepEqual([movie(p), p.all().filter((h) => h.id.includes('import')), p.notes], [[], [], []], path);
  }
  // a clip of two kills that was exported again, to end a little later, has both kills at the same moments
  const kills = [{ t: 3.01, by: 2, dies: 7, hs: true }, { t: 3.5, by: 2, dies: 8 }], short = await newDemo({ name: 'short.dem', end: 5, rounds: 1, kills });
  const clip = { ...partFromSidecar(readSidecar(mine.list.sidecar)!, 0, 5.3).clip, kills: kills.map((k) => ({ time: k.t, victim: k.dies, weapon: 'ak47', headshot: !!k.hs, tags: [] })) };
  inBrowser('kzds-projects', 'C:\\demos\\longer.dem', v6(short, 0, { fileName: 'longer.dem', endTime: 5.3, manual: [clip] }));
  assert.equal((await dayHere(short, { path: 'C:\\demos\\short.dem' })).byId(clip.id), null);
});

test('the edits of an exported clip are found under another name, and next to others under the same name', async () => {
  const mine = await exported('match - p2 round 4 Headshot.dem', 2, 7, 4), other = await exported('match - p2 round 4 Headshot.dem', 2, 7, 9);
  const copy = { ...mine.demo, tl: { ...mine.demo.tl, info: { ...mine.demo.tl.info, fileName: 'best one.dem' } } } as Demo;
  await dayHere(mine.demo, mine.list);
  // exported into another folder under the very same name
  dayIn31(other.demo, { path: 'D:\\other\\match - p2 round 4 Headshot.dem' }, other.tick(3));
  assert.deepEqual((await dayHere(mine.demo, mine.list)).items(), []);
  dayIn31(copy, { path: 'D:\\best\\best one.dem' }, mine.tick(2));
  const p = await dayHere(mine.demo, mine.list);
  assert.deepEqual([p.items().map((it) => [it.clipId, it.effects.length]), p.notes], [[[mine.id, 2]], []]);
  // exported once more, a little longer: 3.1 kept the edits of the shorter one under the same name in another folder
  const longer = await newDemo({ name: 'match - p2 round 4 Headshot.dem', end: 7, rounds: 1, kills: [{ t: 3.01, by: 2, dies: 7, hs: true }] });
  assert.deepEqual([movie(await dayHere(longer, { path: 'E:\\new\\match - p2 round 4 Headshot.dem' })), older(longer)], [[], []]);
  // under the very name every kill that can be there has to be there
  browser.clear();
  const live = await newDemo({ name: 'live.dem' }), clip = { ...partFromSidecar(readSidecar(mine.list.sidecar)!, 0, 440).clip, slot: 1, kills: [
    { time: 220.037, victim: 6, weapon: 'ak47', headshot: false, tags: [] }, { time: 1200, victim: 9, weapon: 'ak47', headshot: false, tags: [] }] };
  inBrowser('kzds-projects', 'live.dem', v6(live, 0, { endTime: 440, manual: [clip] }));
  assert.ok((await dayHere(live, DROPPED)).byId(clip.id));
});

// ---------------------------------------------------------------- a storage that fails, or is large

test('a storage that cannot be read does not keep a demo with a file from opening, and is asked again', async () => {
  const demo = await newDemo();
  inBrowser('kzds-projects', PATH, v6(demo, 2));
  await dayHere(demo);
  dayIn31(demo, LIST, in31.add(C));
  for (const fault of ['open', 'read'] as const) {
    browserFaults[fault] = 1e9;
    net.log.length = 0;
    // (these limits have room for a slow PC; trying again would take two seconds, and waiting for an answer eight)
    const t0 = Date.now(), p = await dayHere(demo);
    assert.ok(Date.now() - t0 < 1800, 'at once');
    assert.deepEqual([movie(p), p.notes, p.notice(), puts()], [[A, B], [], null, 0]);
    browserFaults[fault] = 0;
  }
  // edits made on such a day are edits
  browserFaults.open = 1e9;
  await dayHere(demo, LIST, (p) => { p.keep(E, true); });
  browserFaults.open = 0;
  const p = await dayHere(demo);
  assert.deepEqual([movie(p), p.notes, older(demo)], [[A, B, E], [MORE], [[A, B], [A, B, C]]]);
});

test('nor does one that never answers, and the next demos hardly wait for it', async () => {
  const demo = await newDemo(), other = await newDemo();
  for (const d of [demo, other]) await dayHere(d, LIST, (p) => { p.keep(B, true); });
  inBrowser('kzds-projects', PATH, v6(demo, 3));
  browserFaults.silent = true;
  await restartServer(key(demo));
  const x = start(), took: number[] = [];
  for (const d of [demo, other, demo]) {
    const t0 = Date.now();
    await x.open(d, LIST);
    took.push(Date.now() - t0);
    assert.deepEqual([movie(x.p), x.p.notice()], [[B], null]);
  }
  assert.ok(took[0] < 5000 && took[1] < 1800 && took[2] < 1800, `${took} ms`);
  browserFaults.silent = false;
  await x.open(demo, LIST);
  await x.p.flush();
  assert.deepEqual([movie(x.p), x.p.notes], [[B], [MORE]]);
});

test('next to hundreds of records of other demos the ones of this demo are read first, then the ones that are new', async (t) => {
  // (however busy this PC is, there is time for all of them: the next test is about the other case)
  const { now } = performance;
  performance.now = () => 1000;
  t.after(() => { performance.now = now; });
  const demo = await newDemo(), others = await newDemo({ end: 333 });
  const fill = (from: number, to: number) => { for (let i = from; i < to; i++) inBrowser('kzds-projects', `D:\\old\\${i}.dem`, v6(others, 2, { fileName: `${i}.dem`, endTime: 1000 + i })); };
  fill(0, 300);
  inBrowser('kzds-projects', PATH, v6(demo, 2));
  await dayHere(demo);
  // (the file is not written for that)
  const unchanged = async () => {
    browserReads.length = net.log.length = 0;
    await dayHere(demo);
    assert.deepEqual([browserReads.length, puts()], [browser.get('kzds-projects')!.size, 0]);
  };
  await unchanged();
  dayIn31(demo, LIST, in31.add(C));
  browserReads.length = 0;
  assert.deepEqual(movie(await dayHere(demo)), [A, B, C]);
  assert.deepEqual(browserReads.slice(0, 2), [PATH, 'D:\\old\\0.dem']);
  // 3.1 made some for other demos
  fill(300, 303);
  browserReads.length = 0;
  await dayHere(demo);
  assert.deepEqual(browserReads.slice(0, 5), [PATH, ...[300, 301, 302, 0].map((i) => `D:\\old\\${i}.dem`)]);
  await unchanged();
});

test('hundreds of new records of other demos do not hold a demo up: they are looked at bit by bit', async () => {
  const demo = await newDemo(), copy: Demo = { id: demo.id, tl: timeline({ name: 'copy.dem' }) };
  inBrowser('kzds-projects', PATH, v6(demo, 2));
  await dayHere(demo);
  dayIn31(demo, LIST, in31.add(C));
  for (let i = 0; i < 60; i++) inBrowser('kzds-projects', `D:\\old\\${i}.dem`, v6(demo, 1, { fileName: `${i}.dem`, endTime: 1000 + i }));
  dayIn31(copy, { path: 'D:\\x\\copy.dem' }, in31.add(D));
  browserFaults.slow = 10;
  const shown: string[][] = [];
  let days = 0;
  for (; days < 20 && !shown.at(-1)?.includes(D); days++) {
    await restartServer(key(demo));
    const x = start(), t0 = Date.now();
    await x.open(demo, LIST);
    assert.ok(Date.now() - t0 < 5000, `${Date.now() - t0} ms`);
    shown.push(movie(x.p));
    await x.p.flush();
  }
  assert.deepEqual(shown[0], [A, B, C], 'its own record is read first');
  assert.deepEqual(shown.at(-1), [D], 'and the copy when its turn comes');
  assert.ok(days > 1, 'not all of them at once');
  // (the copy came last; in the time that is left after it the first ones may have their turn again)
  const old = browserReads.slice(0, browserReads.indexOf('D:\\x\\copy.dem')).filter((k) => k.startsWith('D:\\old'));
  assert.deepEqual([old.length, new Set(old).size], [60, 60], 'none of them twice while there are new ones');
});

// ---------------------------------------------------------------- what the file notes

test('files made before this version noted what it had seen: only work that is not here yet is told of', async () => {
  const demo = await newDemo();
  inBrowser('kzds-projects', PATH, v6(demo, 2));
  await dayHere(demo, LIST, (p) => { p.keep(E, true); });
  const forget = () => { const { before: _, ...rest } = onDisk(key(demo)); toDisk(key(demo), rest); };
  // what was taken over is an earlier version by now
  forget();
  const p = await dayHere(demo);
  assert.deepEqual([movie(p), p.notes, older(demo)], [[A, B, E], [], [[A, B]]]);
  assert.ok(onDisk(key(demo)).before, 'and now it is noted');
  // nothing was changed since: the file has the same work
  const other = await newDemo();
  inBrowser('kzds-projects', PATH, v6(other, 3));
  await dayHere(other);
  const { before: _, ...rest } = onDisk(key(other));
  toDisk(key(other), rest);
  const q = await dayHere(other);
  assert.deepEqual([movie(q), q.notes, older(other)], [[A, B, C], [], []]);
  // worked on in 3.1 since then: nobody can tell any more whether something was changed here
  toDisk(key(other), rest);
  dayIn31(other, LIST, in31.add(D));
  const r = await dayHere(other);
  assert.deepEqual([movie(r), r.notes, older(other)], [[A, B, C], [MORE], [[A, B, C, D]]]);
});

test('a note that cannot be written is no reason for an alarm', async () => {
  const demo = await newDemo();
  inBrowser('kzds-projects', PATH, v6(demo, 2));
  await dayHere(demo);
  inBrowser('kzds-projects', 'D:\\old\\1.dem', v6(demo, 1, { fileName: '1.dem', endTime: 1000 }));
  const before = onDisk(key(demo));
  net.answer = (m) => (m === 'PUT' ? 'The disk is full.' : null);
  await restartServer(key(demo));
  const x = start();
  await x.open(demo, LIST);
  await x.p.saveForClose();
  assert.ok(puts() > 0);
  assert.equal(x.p.notice(), null, 'nothing that the user made is unsaved');
  assert.deepEqual(onDisk(key(demo)), before);
  // an edit is
  x.p.keep(E, true);
  await assert.rejects(x.p.saveForClose(), /disk is full/);
  net.answer = null;
  await x.p.saveForClose();
  assert.deepEqual([onDisk(key(demo)).movie.items.length, onDisk(key(demo)).savedAt > before.savedAt], [3, true]);
});

test('work from 3.1 that could not be kept is looked for again', async () => {
  const demo = await newDemo();
  inBrowser('kzds-projects', PATH, v6(demo, 2));
  await dayHere(demo, LIST, (p) => { p.keep(E, true); });
  dayIn31(demo, LIST, in31.add(C));
  net.answer = (m) => (m === 'POST' ? 'The disk is full.' : null);
  await restartServer(key(demo));
  const x = start();
  await x.open(demo, LIST);
  await x.p.flush();
  assert.match(x.p.notice()!.text, /^Your edits are saved, but earlier versions of them could not be kept\./);
  assert.equal(onDisk(key(demo)).unread, true);
  // (the program is closed here)
  for (const e of (x.p as unknown as { store: { entries: Map<string, { timer: ReturnType<typeof setTimeout> }> } }).store.entries.values()) clearTimeout(e.timer);
  net.answer = null;
  const p = await dayHere(demo);
  assert.deepEqual([movie(p), p.notes, older(demo), onDisk(key(demo)).unread], [[A, B, E], [MORE], [[A, B], [A, B, C]], undefined]);
});

test('a recording that has ended: what 3.1 did with it since is found, and nothing is offered twice', async () => {
  const bytes = recordingBytes(8, 20);
  const recording: Demo = { tl: timeline({ end: 440 }), id: await demoIdOf(bytes) }, done: Demo = { tl: timeline(), id: await demoIdOf(ended(bytes)) };
  inBrowser('kzds-projects', PATH, v6(recording, 1));
  assert.deepEqual(movie(await dayHere(recording)), [A]);
  // opened here again after the end: the same edits, and no word of others
  const p = await dayHere(done);
  assert.deepEqual([movie(p), p.notes], [[A], []]);
  dayIn31(done, LIST, (r, clips) => { in31.add(A)(r, clips); in31.add(E)(r, clips); });
  assert.deepEqual(movie(await dayHere(done)), [A, E]);
  assert.deepEqual(older(done), [[A]]);
  // the evening in 3.1 was between the two
  browser.clear();
  const again = recordingBytes(9, 20);
  const half: Demo = { tl: timeline({ end: 440 }), id: await demoIdOf(again) }, whole: Demo = { tl: timeline(), id: await demoIdOf(ended(again)) };
  inBrowser('kzds-projects', PATH, v6(half, 1));
  await dayHere(half, LIST, (x) => { x.keep(C, true); });
  dayIn31(whole, LIST, (r, clips) => { in31.add(A)(r, clips); in31.add(E)(r, clips); });
  const q = await dayHere(whole);
  assert.deepEqual([movie(q), q.notes], [[A, C], [MORE]]);
  assert.deepEqual(older(whole), [[A], [A, E]], 'with the earlier version from while it was recorded');
  // the same without a change here: the edits from while it was recorded give way, and can be gone back to
  browser.clear();
  const third = recordingBytes(11, 20);
  const part: Demo = { tl: timeline({ end: 440 }), id: await demoIdOf(third) }, all: Demo = { tl: timeline(), id: await demoIdOf(ended(third)) };
  inBrowser('kzds-projects', PATH, v6(part, 2));
  await dayHere(part);
  dayIn31(all, LIST, in31.add(E));
  const r = await dayHere(all);
  assert.deepEqual([movie(r), r.notes, older(all)], [[E], [], [[A, B]]]);
});

test('a damaged file: the last state from here takes its place, not work from 3.1 that was put aside later', async () => {
  const demo = await newDemo();
  inBrowser('kzds-projects', PATH, v6(demo, 1));
  await dayHere(demo, LIST, (p) => { p.keep(B, true); });
  await dayHere(demo, LIST, (p) => { p.keep(C, true); });
  dayIn31(demo, LIST, in31.add(E));
  await dayHere(demo);
  assert.deepEqual(older(demo), [[A], [A, B], [A, E]]);
  toDisk(key(demo), '{"version":7,"mov');
  const p = await dayHere(demo);
  assert.deepEqual(movie(p), [A, B]);
  assert.match(p.notes[0], /^The saved edits of this demo were damaged\. These are the ones from \d{4}-/);
  // also when that is the state that was taken over from there
  const other = await newDemo();
  browser.clear();
  inBrowser('kzds-projects', PATH, v6(other, 1));
  await dayHere(other, LIST, (x) => { x.keep(B, true); });
  toDisk(key(other), '{');
  dayIn31(other, LIST, in31.add(E));
  const q = await dayHere(other);
  assert.deepEqual([movie(q), q.notes.length, q.notes[1], older(other)], [[A], 2, MORE, [[A], [A, E]]]);
});

// ---------------------------------------------------------------- at random

const SEQUENCES = Number(process.argv[2] ?? 25), SEED = Number(process.argv[3] ?? 1);

function randomizer(seed: number) {
  let s = seed * 7919 + 17;
  const rnd = () => { s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff; return s / 0x7fffffff; };
  return { rnd, pick: <T>(a: readonly T[]): T => a[Math.floor(rnd() * a.length)], chance: (p: number) => rnd() < p };
}

interface Piece { clipId?: string; start: number; end: number; effects: { type: string; start: number }[]; transitionIn?: string }
interface Rec { movie: { items: Piece[] }; trims: Record<string, { start: number; end: number }>; manual: { id: string; start: number; end: number }[]; discarded: string[]; drafts: Record<string, Piece[]> }
/** The ranges 3.1 finds the clips with. Here such a clip has a trim to that range, which nobody made. */
const FOUND_IN_31 = new Set([timeline(), timeline(ANOTHER)].flatMap((tl) => asFoundBefore(detectHighlights(tl)).map((h) => `cut ${h.id} ${h.autoStart.toFixed(2)}-${h.autoEnd.toFixed(2)}`)));
/** What a person sees of a record, whichever version made it; '' when there is nothing. */
function seen(r: Rec | null | undefined): string {
  if (!r) return '';
  const at = (x: number) => x.toFixed(2);
  const piece = (clip: string, x: Piece) => `${clip} ${at(x.start)}-${at(x.end)} ${x.transitionIn ?? 'cut'} ${x.effects.map((e) => e.type + at(e.start))}`;
  return [
    ...r.movie.items.map((it, i) => `${i} ${piece(it.clipId!, it)}`), ...Object.entries(r.drafts).flatMap(([id, l]) => l.map((x) => `waits ${piece(id, x)}`)).sort(),
    ...Object.entries(r.trims).map(([id, t]) => `cut ${id} ${at(t.start)}-${at(t.end)}`).filter((t) => !FOUND_IN_31.has(t)).sort(), ...r.manual.map((h) => `own ${h.id} ${at(h.start)}-${at(h.end)}`).sort(),
    ...r.discarded.map((id) => `off ${id}`).sort(),
  ].join('\n');
}

test(`${SEQUENCES} random mixes of days here and days in 3.1 lose nothing`, async () => {
  const one = async (n: number): Promise<void> => {
    const { rnd, pick, chance } = randomizer(SEED * 1000 + n), clips = [A, B, C, D, E];
    browser.clear();
    // the demo in two places (and dropped into the window), one of them under another name; and another demo that lies
    // there at times: 3.1 puts its edits in the same place then
    const COPY = 'D:\\best\\ace.dem', ways: [string, OpenOptions][] = [[PATH, LIST], ['match.dem', DROPPED], [COPY, { path: COPY }]];
    const demo = await newDemo(), other = await newDemo(ANOTHER);
    const as = ({ id, tl }: Demo, place: string): Demo => ({ id, tl: { ...tl, info: { ...tl.info, fileName: place === COPY ? 'ace.dem' : 'match.dem' } } as Demo['tl'] });
    const there = (place: string): string => {
      const r = browser.get('kzds-projects')?.get(place) as Rec & { endTime: number } | undefined;
      return r?.endTime === demo.tl.info.endTime ? seen(r) : '';
    };
    const log: string[] = [];
    const say = () => `sequence ${n}, seed ${SEED}: ${log.join(' | ')}`;

    const work31 = (r: Parameters<ReturnType<typeof in31.own>>[0], found: Highlight[]) => {
      for (let i = 0; i < 1 + rnd() * 4; i++) {
        const { id } = pick(found), it = r.movie.items.length ? pick(r.movie.items) : null;
        const what = pick(['add', 'add', 'own', 'takeOff', 'effect', 'trim', 'throw', 'empty']);
        if (what === 'add' && !r.movie.items.some((x) => x.clipId === id)) in31.add(id)(r, found);
        else if (what === 'own') { const from = Math.floor(rnd() * 800); in31.own(from, from + 5)(r); }
        else if (what === 'takeOff' && it) in31.takeOff(it.clipId)(r);
        else if (what === 'effect' && it) it.effects.push(xray(`f${Math.floor(rnd() * 1e6)}`, it.start + 0.5, it.start + 1 + rnd()));
        else if (what === 'trim') r.trims[id] = { start: found.find((h) => h.id === id)!.autoStart - 1 - Math.floor(rnd() * 5), end: found.find((h) => h.id === id)!.autoEnd + 1 };
        else if (what === 'throw' && !r.discarded.includes(id) && !r.movie.items.some((x) => x.clipId === id)) r.discarded.push(id);
        else if (what === 'empty' && chance(0.3)) { r.movie = { items: [], markers: [] }; r.trims = {}; r.manual = []; r.discarded = []; r.drafts = {}; }
      }
    };
    const workHere = (p: ProjectT) => {
      for (let i = 0; i < 1 + rnd() * 4; i++) {
        const h = p.byId(pick(clips))!, it = p.items().length ? pick(p.items()) : null;
        const what = pick(['keep', 'keep', 'own', 'remove', 'effect', 'trim', 'throw', 'empty']);
        if (what === 'keep') p.keep(h.id);
        else if (what === 'own') { const from = Math.floor(rnd() * 800), m = p.addManual(from, from + 5)!; p.keep(m.id, true); }
        else if (what === 'remove' && it) p.removeItem(it.id);
        else if (what === 'effect' && it) { it.effects.push(xray(`f${Math.floor(rnd() * 1e6)}`, it.start + 0.5, it.start + 1 + rnd())); p.changed(); }
        else if (what === 'trim') p.trimClip(h, h.start - 1, h.end + 1);
        else if (what === 'throw') p.discard(h.id, !p.isDiscarded(h.id));
        else if (what === 'empty' && chance(0.3)) for (const x of [...p.items()]) p.removeItem(x.id);
        if (chance(0.3)) p.saveNow();
      }
    };

    /** What the storage had at the last look at it, by place, and what the file held at the end of the last day and when
     *  it was taken over. */
    const looked = new Map<string, string>();
    let file: string | null = null, taken = '';
    /** Every state that was saved and seen here. */
    const saved = new Set<string>();
    for (let day = 0; day < 9; day++) {
      if (chance(0.5)) {
        const [place, o] = pick(ways);
        const lazy = chance(0.2), another = chance(0.15);
        dayIn31(as(another ? other : demo, place), o, lazy ? undefined : work31);
        log.push(`3.1 ${place}${another ? ' (another demo)' : ''}${lazy ? ' (only opened)' : ''}`);
        continue;
      }
      const [here, o] = pick(ways), blind: boolean = file !== null && chance(0.15);
      const versions = (dated: boolean): string[] => (olderOnDisk(key(demo)) as (Rec & { savedAt?: string })[]).filter((r) => !!r.savedAt === dated).map(seen);
      const had31 = versions(false), had: string[] = [...versions(true), ...had31, file ?? ''];
      await restartServer(key(demo));
      if (blind) browserFaults.open = 1e9;
      const x = start();
      try { await x.open(as(demo, here), o); } finally { if (blind) browserFaults.open = 0; }
      const before = new Map(looked), known = new Set(looked.values()), was: string | null = file;
      const changed: string[] = blind ? [] : ways.map(([place]) => place).filter((q) => there(q) && there(q) !== (looked.get(q) ?? '\0') && (looked.has(q) || !known.has(there(q))) && there(q) !== was);
      if (!blind) for (const [q] of ways) if (there(q)) looked.set(q, there(q));
      // the file still says what was taken over, or what that very record said the last time
      const follows: string[] = changed.filter((q) => was === null || was === taken || was === before.get(q));
      const screen = seen(JSON.parse((x.p as unknown as { fingerprint(): string }).fingerprint()) as Rec);
      log.push(`here ${here}${blind ? ' (storage fails)' : ''}`);
      if (follows.length) {
        if (follows.includes(here)) assert.equal(screen, there(here), `the newer work is shown, ${say()}`);
        else assert.ok(follows.some((q) => there(q) === screen), `one of the newer ones is shown, ${say()}`);
        taken = screen;
      } else assert.equal(screen, was ?? '', `the edits here stay, ${say()}`);
      for (const q of changed) saved.add(there(q));
      if (chance(0.6)) { workHere(x.p); log.push('worked'); }
      await x.p.flush();
      file = onDisk(key(demo)) ? seen(onDisk(key(demo))) : null;
      if (file) saved.add(file);
      // reachable: on the screen, or an earlier version
      const from31: string[] = versions(false), kept = new Set([file, ...versions(true), ...from31]);
      for (const s of saved) assert.ok(kept.has(s), `a state is gone, ${say()}\n${s}\n--- there is:\n${[...kept].join('\n---\n')}`);
      // what 3.1 did is added once, and not when it is here already
      const added = from31.slice(had31.length);
      assert.equal(new Set(added).size, added.length, `every one once, ${say()}`);
      assert.deepEqual(added.filter((s) => had.includes(s)), [], `nothing that was here already, ${say()}`);
    }
  };
  for (let n = 0; n < SEQUENCES; n++) await one(n);
  assert.equal(browserFaults.writes, 0);
});
