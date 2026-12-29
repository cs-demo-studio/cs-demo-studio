// Edits that cannot be lost: the real project with the real store and local server, over days, moved
// files, failed reads and writes, and what 3.1 and older left in the browser storage.
//   node test/edits-project.test.ts
import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { demoIdOf, ID_BYTES } from '../src/core/demoid.ts';
import { trimDemo } from '../src/demo/writer.ts';
import { makeSidecar } from '../src/highlights/demoexport.ts';
import { isTrimmed } from '../src/highlights/edit.ts';
import { factsOf } from '../src/highlights/facts.ts';
import { SAVE_MS } from '../electron/closing.ts';
import { CLOSE_SAVE_MS, type Project } from '../src/highlights/project.ts';
import type { Highlight, HighlightEffect } from '../src/highlights/types.ts';
import {
  A, B, browser, browserFaults, bytesOf, C, close, D, E, editScreen, edits, editsSettled, inBrowser, KILLS, net, newDemo, nextDay, onDisk, pagehide, puts, quit, start,
  timeline, toDisk, v6, wait, wall, WALLBANG, type Demo, type Program, type ProjectT,
} from './edits-fixtures.ts';
import { ended, recordingBytes } from './recording-bytes.ts';

after(close);
beforeEach(() => {
  net.answer = null;
  net.log.length = 0;
  browser.clear();
  Object.assign(browserFaults, { open: 0, read: 0, silent: false, writes: 0 });
});

const PATH = 'C:\\demos\\match.dem';
const key = (d: Demo) => d.id!.key;
const clipOf = (p: ProjectT, id: string) => p.byId(id)!;
const range = (x: { start: number; end: number }) => [x.start, x.end];
const itemsOf = (p: ProjectT, id: string) => p.items().filter((it) => it.clipId === id);
const undoSteps = (p: ProjectT): number => (p as unknown as { undoStack: string[] }).undoStack.length;
const xray = (id: string, from: number, to: number): HighlightEffect => ({ id, type: 'xray', start: from, end: to, strength: 1, look: 'steady' });
const FULL = 'The disk is full.';
const MORE = 'There are more edits of this demo, made with a version before 3.2. They are under "Earlier versions...".';
/** What the list of earlier versions says: the clips in the movie of each, the newest first. */
const versions = async (p: ProjectT) => (await p.olderVersions()).list.map((v) => v.items);
/** Every write fails with this sentence (null: they work again). */
const failWrites = (why: string | null) => { net.answer = why === null ? null : (m) => (m === 'PUT' ? why : null); };
/** The version that the next save replaces is kept (by itself that happens once in ten minutes). */
const keepReplaced = (p: ProjectT) => { (p as unknown as { demo: { keep: boolean } }).demo.keep = true; };
/** (The limit is for a slow PC: after a few failures the next try is 10 seconds away.) */
async function until(what: () => boolean, ms = 25_000): Promise<void> {
  for (const t0 = Date.now(); !what();) { assert.ok(Date.now() - t0 < ms, `waited ${ms} ms for ${what}`); await wait(10); }
}
/** A project with edits of every kind on A, B and C; on the Edit screen. */
async function workOn(x: Program): Promise<void> {
  const { p } = x;
  p.keep(B, true);
  p.keep(A, true);
  p.keep(C, true);
  await editScreen(x);
  p.seekItem(itemsOf(p, A)[0].id, 221);
  assert.ok(p.splitAtPlayhead());
  await wait();
  const [one, two] = itemsOf(p, A);
  p.setTransition(one.id, 'fade');
  p.setTransition(two.id, 'whip');
  p.seekItem(two.id, 223);
  p.addMarkerAtPlayhead();
  p.sel = { kind: 'item', id: two.id };
  p.addEffect('xray');
  p.addEffect('camera');
  p.slowDown();
  p.trimClip(clipOf(p, E), 638.5, 650);
  p.discard(D);
  p.commit();
}

// ---------------------------------------------------------------- trims follow

test('a trim on the Clips screen reaches the movie also after the demo was opened again', async () => {
  const demo = await newDemo();
  const first = await start().open(demo);
  first.keep(A, true);
  const { p } = await nextDay(first, demo);
  assert.deepEqual(range(clipOf(p, A)), range(p.items()[0]), 'clip and item hold the same numbers');
  p.trimClip(clipOf(p, A), 215.5, 230);
  assert.deepEqual(range(p.items()[0]), [215.5, 230]);
  p.resetClip(clipOf(p, A));
  assert.deepEqual(range(p.items()[0]), range(clipOf(p, A)));
  p.exportClip(A);
  assert.deepEqual(p.targetJob()!.clips.map((c) => [c.demoStart, c.demoEnd]), [range(clipOf(p, A))]);
});

test('and after an undo, and for records whose times were saved a little off', async () => {
  const demo = await newDemo();
  const x = start();
  await x.open(demo);
  x.p.keep(A, true);
  x.p.keep(B, true);
  x.p.undo();
  x.p.trimClip(clipOf(x.p, A), 215, 226.13);
  assert.equal(x.p.items()[0].start, 215);
  // 3.1 left the item where the search had put the clip, to the last digit
  const old = await newDemo({ name: 'old.dem' });
  inBrowser('kzds-projects', PATH, {
    version: 6, fileName: 'old.dem', endTime: old.tl.info.endTime, trims: {}, manual: [], discarded: [], drafts: {},
    movie: { items: [{ id: 'it-1', clipId: A, start: 217.03759411621094, end: 226.13, effects: [], transitionIn: 'cut' }], markers: [] },
  });
  const y = await start().open(old, { path: PATH });
  y.trimClip(clipOf(y, A), 215, 230);
  assert.deepEqual(range(y.items()[0]), [215, 230]);
  assert.equal(y.clipEdited(A), false);
  y.keep(A, false);
  assert.equal(y.clipEdited(A), false, 'a raw clip leaves no edit behind when it is unticked');
});

test('an edit that waits with its clip follows a trim as well', async () => {
  const demo = await newDemo();
  const x = start();
  const p = await x.open(demo);
  p.keep(A, true);
  await editScreen(x);
  p.addEffect('xray');
  p.keep(A, false);
  p.trimClip(clipOf(p, A), 215, 228);
  p.exportClip(A);
  assert.deepEqual(p.targetJob()!.clips.map((c) => [c.demoStart, c.demoEnd]), [[215, 228]]);
  p.keep(A, true);
  assert.deepEqual(range(p.items()[0]), [215, 228]);
  assert.equal(p.items()[0].effects.length, 1);
});

// ---------------------------------------------------------------- one demo, one set of edits

test('everything comes back the next day, field by field', async () => {
  const demo = await newDemo();
  const x = start();
  await x.open(demo, { path: PATH });
  await workOn(x);
  const { p } = await nextDay(x.p, demo, { path: PATH });
  assert.deepEqual(edits(p), edits(x.p));
  assert.deepEqual(p.notes, []);
  assert.equal(p.notice(), null);
  const rec = onDisk(key(demo));
  assert.equal(rec.version, 7);
  assert.deepEqual({ ...rec.demo, seconds: Math.round(rec.demo.seconds) }, { file: 'match.dem', path: PATH, size: ID_BYTES + 1000, seconds: 900, game: 'cs16' });
  assert.ok(Date.now() - Date.parse(rec.savedAt) < 60_000);
});

test('two demos with one file name keep their own edits', async () => {
  const one = await newDemo(), two = await newDemo({ kills: KILLS.slice(3) });
  const x = start();
  await x.open(one);
  x.p.keep(A, true);
  x.p.keep(B, true);
  await x.open(two);
  assert.equal(x.p.items().length, 0);
  x.p.keep(D, true);
  await x.open(one);
  assert.deepEqual(x.p.items().map((it) => it.clipId), [A, B]);
  const { p } = await nextDay(x.p, two);
  assert.deepEqual(p.items().map((it) => it.clipId), [D]);
});

test('a demo that was moved, renamed, dropped in or opened from the list is the same demo', async () => {
  const demo = await newDemo();
  const x = start();
  await x.open(demo, { path: PATH });
  await workOn(x);
  await x.p.flush();
  const as = edits(x.p);
  const renamed: Demo = { id: demo.id, tl: timeline({ name: 'ace on dust.dem' }) };
  for (const [d, o] of [[demo, {}], [demo, { path: 'D:\\old demos\\match.dem' }], [demo, { path: PATH.toUpperCase() }], [renamed, { path: 'C:\\demos\\ace on dust.dem' }], [renamed, {}]] as const) {
    assert.deepEqual(edits(await start().open(d, o)), as);
  }
  const y = await start().open(renamed, {});
  y.keep(E, true);
  await y.flush();
  const rec = onDisk(key(demo));
  assert.deepEqual([rec.fileName, rec.demo.file, rec.demo.path], ['ace on dust.dem', 'ace on dust.dem', PATH], 'a dropped file says no path: the last one stays');
});

test('a demo that is still being recorded keeps its edits while it grows, and when it has ended', async () => {
  const bytes = recordingBytes(1, 40);
  const at = async (length: number, end: number): Promise<Demo> => ({ tl: timeline({ end }), id: await demoIdOf(bytes.slice(0, length)) });
  const first = await at(300_000, 260);
  const x = start();
  await x.open(first);
  x.p.keep(A, true);
  await editScreen(x);
  x.p.addEffect('xray');
  const second = await at(700_000, 440);
  const y = await nextDay(x.p, second);
  assert.deepEqual(y.p.items(), x.p.items());
  y.p.keep(C, true);
  assert.notEqual(key(first), key(second));
  const long = await at(3 * ID_BYTES, 700);
  const z = await nextDay(y.p, long);
  assert.deepEqual(z.p.items().map((it) => it.clipId), [A, C]);
  assert.match(key(long), /^[0-9a-f]{32}$/);
  // it has its own file from then on
  z.p.keep(A, false);
  const again = await nextDay(z.p, long);
  assert.deepEqual(again.p.items().map((it) => it.clipId), [C]);
  assert.deepEqual(onDisk(key(first)).movie.items.length, 1);
  const done: Demo = { tl: timeline(), id: await demoIdOf(ended(bytes)) };
  assert.notEqual(key(done), key(long));
  const last = await nextDay(again.p, done);
  assert.deepEqual(last.p.items().map((it) => it.clipId), [C]);
  last.p.keep(E, true);
  assert.deepEqual((await nextDay(last.p, done)).p.items().map((it) => it.clipId), [C, E]);
  assert.deepEqual(onDisk(key(long)).movie.items.length, 1);
});

test('the earlier versions of a recording come along when it has ended, also when they cannot be read at first', async () => {
  const bytes = recordingBytes(2, 20);
  const recording: Demo = { tl: timeline(), id: await demoIdOf(bytes) }, done: Demo = { tl: timeline(), id: await demoIdOf(ended(bytes)) };
  const x = start();
  await x.open(recording);
  x.p.keep(A, true);
  await x.p.flush();
  keepReplaced(x.p);
  x.p.keep(B, true);
  await x.p.flush();
  net.answer = (m, url) => (m === 'GET' && url.startsWith('/api/edits/older?') ? 'Another program is using it.' : null);
  const y = await nextDay(x.p, done);
  assert.deepEqual(y.p.items().map((it) => it.clipId), [A, B]);
  await y.p.flush();
  net.answer = null;
  const z = await nextDay(y.p, done);
  await z.p.flush();
  assert.ok((await versions(z.p)).includes(1));
  assert.deepEqual(z.p.notes, [], 'they are not from before 3.2');
  assert.equal(onDisk(key(done)).unread, undefined);
  // and when nothing goes wrong
  const other = recordingBytes(3, 20);
  const first = start();
  await first.open({ tl: timeline(), id: await demoIdOf(other.slice(0, 500_000)) });
  first.p.keep(A, true);
  await first.p.flush();
  keepReplaced(first.p);
  first.p.keep(B, true);
  const second = await nextDay(first.p, { tl: timeline(), id: await demoIdOf(ended(other)) });
  await second.p.flush();
  assert.deepEqual(await versions(second.p), [1]);
});

test('what 3.1 had for a demo is not hidden by edits on an unfinished copy of it', async () => {
  for (const [n, faults] of [[6, 0], [7, 1e9]]) {
    const bytes = recordingBytes(n, 20);
    const copy: Demo = { tl: timeline({ end: 440, name: 'copy.dem' }), id: await demoIdOf(bytes.slice(0, 1_500_000)) };
    const done: Demo = { tl: timeline(), id: await demoIdOf(ended(bytes)) };
    browser.clear();
    inBrowser('kzds-projects', PATH, v6(done, 4));
    const x = start();
    assert.equal(kept(await x.open(copy)), 0);
    x.p.keep(C, true);
    await x.p.flush();
    browserFaults.open = faults;
    let y = await nextDay(x.p, done, { path: PATH });
    await y.p.flush();
    if (faults) {
      // the old storage cannot be read at that moment: the edits are shown all the same, and it is asked the next day
      assert.deepEqual([y.p.items().map((it) => it.clipId), y.p.notes, onDisk(key(done)).unread], [[C], [], true]);
      browserFaults.open = 0;
      y = await nextDay(y.p, done, { path: PATH });
      await y.p.flush();
    }
    assert.deepEqual([y.p.items().map((it) => it.clipId), y.p.notes, onDisk(key(done)).unread], [[C], [MORE], undefined]);
    assert.ok((await versions(y.p)).includes(4));
  }
});

/** Two demo files cut from one demo at the same start (the second one ends later), with the program's own writer. */
async function twoCuts(n: number): Promise<[Demo, Demo]> {
  const source = recordingBytes(n);
  const cut = async (name: string, to: number, end: number): Promise<Demo> => (
    { tl: timeline({ name, end }), id: await demoIdOf(trimDemo(source, { start: 20, end: to }).bytes) });
  return [await cut('clip.dem', 40, 440), await cut('clip (2).dem', 52, 452)];
}

test('two demo files that were cut from one demo at the same start keep their own edits, also the ones 3.1 made', async () => {
  const [one, two] = await twoCuts(4);
  assert.deepEqual(one.id!.head.subarray(544), two.id!.head.subarray(544), 'their first 1 MiB is the same');
  const [P1, P2] = ['C:\\Videos\\clip.dem', 'C:\\Videos\\clip (2).dem'];
  inBrowser('kzds-projects', P1, v6(one, 1));
  inBrowser('kzds-projects', P2, v6(two, 3));
  const x = start();
  assert.deepEqual([kept(await x.open(one, { path: P1 })), x.p.notes], [1, []]);
  assert.deepEqual([kept(await x.open(two, { path: P2 })), x.p.notes], [3, []], 'what 3.1 had for this file, not what the first one has');
  x.p.keep(A, false);
  assert.equal(kept(await x.open(one, { path: P1 })), 1);
  const y = await nextDay(x.p, two, { path: P2 });
  assert.deepEqual([kept(y.p), kept(await y.open(one, { path: P1 }))], [2, 1]);
});

test('a clip that was exported again with a later end opens with its own edits file, not with the edits of the first', async () => {
  const [one, two] = await twoCuts(5);
  const file = (to: number) => JSON.parse(JSON.stringify(makeSidecar(
    { clip: { ...clip, end: to }, items: [{ start: 217.037, end: to, effects: [] }] }, 'source.dem', { start: 217.037, end: to, hasCuts: false }, 0))) as unknown;
  const x = start();
  await x.open(one, { sidecar: file(226.13) });
  x.p.keep(IMPORTED, true);
  await editScreen(x);
  x.p.addEffect('xray');
  const first = edits(x.p);
  await x.open(two, { sidecar: file(238) });
  assert.deepEqual([x.p.sidecarOffer, kept(x.p), range(clipOf(x.p, IMPORTED))], [null, 0, [217.037, 238]]);
  x.p.keep(IMPORTED, true);
  await x.open(one, { sidecar: file(226.13) });
  assert.deepEqual([edits(x.p), x.p.sidecarOffer], [first, null]);
});

test('a demo without bytes (a test page) is known by its name and length', async () => {
  const demo: Demo = { tl: timeline({ name: 'mock.dem', end: 777 }), id: null };
  const x = start();
  await x.open(demo);
  x.p.keep(A, true);
  assert.equal((await nextDay(x.p, demo)).p.items().length, 1);
  assert.equal((await start().open({ tl: timeline({ name: 'mock.dem', end: 778 }), id: null })).items().length, 0);
});

// ---------------------------------------------------------------- clips that are not found again

test('a kept wallbang is still there when the map is missing, and nothing is lost by saving then', async () => {
  const demo = await newDemo(WALLBANG);
  const x = start();
  const p = await x.open(demo, { map: wall });
  const w = p.all().find((h) => h.badges.includes('Wallbang'))!;
  assert.equal(w.id, B);
  p.keep(A, true);
  p.keep(B, true);
  await editScreen(x);
  p.sel = { kind: 'item', id: itemsOf(p, B)[0].id };
  p.addEffect('xray');
  const without = await nextDay(p, demo, { map: null });
  assert.deepEqual(without.p.items(), p.items());
  assert.deepEqual(clipOf(without.p, B), w, 'the clip as it was found');
  assert.deepEqual(without.p.notes, ['1 clip with your edits was not found by this version of the program. It is kept as you left it.']);
  without.p.keep(E, true);
  const back = await nextDay(without.p, demo, { map: wall });
  assert.deepEqual(back.p.items(), without.p.items());
  assert.deepEqual(back.p.notes, []);
});

// ---------------------------------------------------------------- saving

test('nothing is written until something changes', async () => {
  const demo = await newDemo();
  const x = start();
  await x.open(demo);
  x.p.saveNow();
  await wait(450);
  assert.equal(puts(), 0);
  assert.equal(onDisk(key(demo)), null);
  x.p.keep(A, true);
  await x.p.flush();
  const y = await start().open(demo);
  net.log.length = 0;
  y.saveNow();
  await y.flush();
  assert.equal(puts(), 0, 'looking at saved edits does not write them again');
});

test('a save that fails is said on every screen, tried again, and the newest state is written', async () => {
  const demo = await newDemo();
  const x = start();
  await x.open(demo);
  x.p.keep(A, true);
  await x.p.flush();
  failWrites(FULL);
  x.p.keep(B, true);
  await assert.rejects(x.p.flush(), new RegExp(FULL));
  assert.equal(x.p.notice()?.text, `Your edits are not being saved. ${FULL}`);
  x.p.keep(C, true);
  await wait(450);
  assert.equal(onDisk(key(demo)).movie.items.length, 1);
  assert.ok(x.p.notice(), 'it stays until a save has worked');
  failWrites(null);
  await until(() => !x.p.notice());
  assert.deepEqual(onDisk(key(demo)).movie.items.map((it: { clipId: string }) => it.clipId), [A, B, C], 'by itself, with everything');
  assert.equal(puts() >= 4, true);
});

/** The next write is held until `release` is called, and fails then. */
function holdWrite(): { release: () => void } {
  let release = () => {};
  const held = new Promise<void>((r) => { release = r; }), real = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    if (init?.method !== 'PUT') return real(url, init);
    globalThis.fetch = real;
    await held;
    throw new TypeError('Failed to fetch');
  };
  return { release: () => release() };
}

test('an edit that is made while the save before it fails is not lost', async () => {
  const demo = await newDemo();
  const x = start();
  await x.open(demo);
  x.p.keep(E, true);
  await x.p.flush();
  const { release } = holdWrite();
  keepReplaced(x.p);
  x.p.keep(A, true);
  x.p.saveNow();
  await wait(20);
  x.p.keep(B, true);
  x.p.saveNow();
  release();
  await until(() => !!x.p.notice());
  await until(() => !x.p.notice());
  assert.deepEqual(onDisk(key(demo)).movie.items.map((it: { clipId: string }) => it.clipId), [E, A, B]);
  assert.deepEqual(await versions(x.p), [1], 'and the version that was to be kept is');
});

test('a demo that is opened again while its last save is on its way and fails shows the last edit', async () => {
  const demo = await newDemo();
  const x = start();
  await x.open(demo);
  x.p.keep(A, true);
  await x.p.flush();
  const { release } = holdWrite();
  x.p.keep(B, true);
  x.app.show(demo);
  await wait(60);
  release();
  await until(() => x.p.ready);
  assert.deepEqual(x.p.items().map((it) => it.clipId), [A, B]);
  await until(() => !x.p.notice());
  assert.equal(onDisk(key(demo)).movie.items.length, 2);
});

test('"Try again" saves at once', async () => {
  const demo = await newDemo();
  const x = start();
  await x.open(demo);
  failWrites('gone');
  x.p.keep(A, true);
  await assert.rejects(x.p.flush(), /does not answer/);
  // two failures more: the next try would be seconds away
  for (let i = 0; i < 2; i++) await x.p.flush().catch(() => {});
  failWrites(null);
  x.p.notice()!.actions[0].run();
  await until(() => !x.p.notice(), 4000);
  assert.equal(onDisk(key(demo)).movie.items.length, 1);
});

test('edits that could not be saved survive opening another demo', async () => {
  const one = await newDemo({ name: 'one.dem' }), two = await newDemo({ name: 'two.dem' });
  const x = start();
  await x.open(one);
  x.p.keep(A, true);
  await editScreen(x);
  x.p.addEffect('xray');
  failWrites(FULL);
  x.p.keep(B, true);
  await x.open(two);
  await until(() => !!x.p.notice());
  assert.equal(x.p.notice()!.text, `Your edits of one.dem are not being saved. ${FULL}`);
  await x.open(one);
  assert.deepEqual(x.p.items().map((it) => [it.clipId, it.effects.length]), [[A, 1], [B, 0]]);
  failWrites(null);
  await until(() => !x.p.notice());
  assert.equal(onDisk(key(one)).movie.items.length, 2);
  assert.equal(onDisk(key(two)), null);
});

test('closing also asks about edits of a demo that is not open any more', async () => {
  const one = await newDemo(), two = await newDemo();
  const x = start();
  await x.open(one);
  failWrites(FULL);
  x.p.keep(A, true);
  await x.open(two);
  await assert.rejects(x.p.saveForClose(), new RegExp(FULL));
  failWrites(null);
  await x.p.saveForClose();
  assert.equal(onDisk(key(one)).movie.items.length, 1);
});

test('closing waits for the last edit, and says so in time when it cannot be saved', async () => {
  const demo = await newDemo();
  const x = start();
  await x.open(demo);
  x.p.keep(A, true);
  await x.p.saveForClose();
  assert.equal(onDisk(key(demo)).movie.items.length, 1);
  await x.p.saveForClose();
  failWrites(FULL);
  x.p.keep(B, true);
  await assert.rejects(x.p.saveForClose(), new RegExp(FULL));
  // a disk that does not answer: the program must hear of it before it stops waiting
  let release = () => {};
  const held = new Promise<void>((r) => { release = r; });
  net.answer = null;
  const real = globalThis.fetch;
  globalThis.fetch = async (url, init) => { if (init?.method === 'PUT') await held; return real(url, init); };
  const t0 = Date.now();
  await assert.rejects(x.p.saveForClose(), /longer than usual/);
  assert.ok(Date.now() - t0 < 10_000);
  assert.ok(CLOSE_SAVE_MS <= SAVE_MS - 500, 'it hears of it half a second before it stops waiting');
  release();
  globalThis.fetch = real;
  await until(() => !x.p.notice());
  assert.equal(onDisk(key(demo)).movie.items.length, 2);
});

test('a page that goes away sends its last edit', async () => {
  const demo = await newDemo();
  const x = start();
  await x.open(demo);
  x.p.keep(A, true);
  await x.p.flush();
  x.p.keep(B, true);
  net.log.length = 0;
  pagehide();
  assert.equal(puts(), 1, 'once');
  await until(() => onDisk(key(demo)).movie.items.length === 2);
});

// ---------------------------------------------------------------- reading

test('edits that cannot be read for a moment are read a moment later', async () => {
  const demo = await newDemo();
  const x = start();
  await x.open(demo);
  x.p.keep(A, true);
  await x.p.flush();
  let fails = 2;
  net.answer = (m, url) => (m === 'GET' && url.startsWith('/api/edits?') && fails-- > 0 ? 'Another program is using it.' : null);
  const y = await start().open(demo);
  assert.equal(y.items().length, 1);
});

test('an answer that is none (another program on the address) is not taken for "no edits"', async () => {
  const demo = await newDemo();
  net.answer = (m, url) => (m === 'GET' && url.startsWith('/api/edits?') ? { status: 200, text: '<html></html>' } : null);
  const x = start();
  x.app.show(demo);
  await until(() => !!x.p.notice());
  assert.equal(x.p.ready, false);
  assert.equal(x.p.notice()!.text, 'Your edits of this demo could not be read. The program does not answer. Close it and start it again.');
});

test('edits that cannot be read lock the clips, and nothing is written until they can be', async () => {
  const demo = await newDemo();
  const x = start();
  await x.open(demo);
  x.p.keep(A, true);
  x.p.keep(B, true);
  await x.p.flush();
  const before = onDisk(key(demo));
  net.log.length = 0;
  net.answer = (m) => (m === 'GET' ? 'Windows does not let the program read it.' : null);
  const y = start();
  y.app.show(demo, { sidecar: 'not one' });
  await until(() => !!y.p.notice());
  assert.equal(y.p.ready, false);
  assert.equal(y.p.notice()!.text, 'Your edits of this demo could not be read. Windows does not let the program read it.');
  assert.deepEqual(y.p.notice()!.actions.map((a) => a.label), ['Try again']);
  assert.equal(y.p.all().length, 0, 'no list to tick');
  assert.equal(y.p.addManual(1, 9), null);
  y.p.keep(A, true);
  await y.p.flush();
  assert.equal(puts(), 0);
  net.answer = null;
  y.p.notice()!.actions[0].run();
  await until(() => y.p.ready);
  assert.equal(y.p.notice(), null);
  assert.equal(y.p.items().length, 2);
  assert.deepEqual(y.p.notes, ['The edits file next to this demo could not be used.'], 'said once');
  assert.deepEqual(onDisk(key(demo)), before);
});

test('edits made with a newer version are shown, and never written over', async () => {
  const demo = await newDemo();
  const x = start();
  await x.open(demo);
  await workOn(x);
  await x.p.flush();
  const newer = { ...onDisk(key(demo)), version: 8, more: 'x' };
  toDisk(key(demo), newer);
  const y = await start().open(demo);
  assert.deepEqual(edits(y), edits(x.p));
  assert.equal(y.notice()!.text, 'These edits were made with a newer version of the program. They are shown as far as this version understands them, and nothing is saved.');
  assert.equal(y.hasOlder(), false);
  y.keep(E, true);
  await y.flush();
  await y.saveForClose();
  assert.deepEqual(onDisk(key(demo)), newer);
});

test('saved edits that cannot be used stay, the clips come up, and the user can start without them', async () => {
  const demo = await newDemo();
  const x = start();
  await x.open(demo);
  x.p.keep(A, true);
  await x.p.flush();
  const broken = { ...onDisk(key(demo)), fileName: 5 };
  toDisk(key(demo), broken);
  const y = await start().open(demo);
  assert.equal(y.all().length, 5);
  assert.match(y.notice()!.text, /are damaged and could not be used/);
  y.keep(B, true);
  await y.flush();
  assert.deepEqual(onDisk(key(demo)), broken, 'nothing is written over them');
  y.notice()!.actions[0].run();
  await y.flush();
  assert.equal(y.notice(), null);
  assert.deepEqual(onDisk(key(demo)).movie.items.map((it: { clipId: string }) => it.clipId), [B]);
  assert.equal((await y.olderVersions()).list.length, 1, 'the damaged ones are an earlier version');
});

test('a mistake in the program while it reads the edits shows the clips and writes nothing', async () => {
  const demo = await newDemo();
  const x = start();
  await x.open(demo);
  x.p.keep(A, true);
  await x.p.flush();
  for (const [step, version, says] of [['putOn', 7, /are damaged and could not be used/], ['syncPreview', 7, /are damaged and could not be used/], ['putOn', 8, /newer version of the program/]] as const) {
    const rec = { ...onDisk(key(demo)), version };
    toDisk(key(demo), rec);
    const y = start();
    const p = y.p as unknown as Record<string, unknown>;
    let fails = 1;
    const real = p[step] as (...a: unknown[]) => unknown;
    y.app.show(demo);
    p[step] = (...a: unknown[]) => { if (fails-- > 0) throw new Error('made up'); return real.apply(y.p, a); };
    await until(() => y.p.ready);
    assert.equal(y.p.all().length, 5, step);
    assert.match(y.p.notice()!.text, says);
    y.p.keep(B, true);
    await y.p.flush();
    assert.deepEqual(onDisk(key(demo)), rec, 'the saved edits are as they were');
  }
});

test('a damaged file: the newest earlier version is there, and the panel says from when', async () => {
  const demo = await newDemo();
  const x = start();
  await x.open(demo);
  x.p.keep(A, true);
  await x.p.flush();
  toDisk(key(demo), '{"version":7,"fileNa');
  const none = await start().open(demo);
  assert.deepEqual(none.notes, ['The saved edits of this demo were damaged and could not be read. There is no earlier version of them.']);
  assert.equal(none.items().length, 0);
  // with an earlier version
  const other = await newDemo();
  const z = start();
  await z.open(other);
  z.p.keep(A, true);
  await z.p.flush();
  await (await z.p.olderVersions()).use('2026-01-01-000000-000').catch(() => {});
  keepReplaced(z.p);
  z.p.keep(B, true);
  await z.p.flush();
  toDisk(key(other), '\0\0');
  const back = await start().open(other);
  assert.deepEqual(back.items().map((it) => it.clipId), [A]);
  assert.match(back.notes[0], /^The saved edits of this demo were damaged\. These are the ones from \d{4}-\d\d-\d\d \d\d:\d\d\.$/);
  await back.flush();
  assert.equal(onDisk(key(other)).movie.items.length, 1, 'and it is the saved version again');
});

test('a damaged file of a recording that has grown: the edits from when it was short, and the panel says so', async () => {
  const bytes = bytesOf(4712, 2 * ID_BYTES);
  const short: Demo = { tl: timeline({ end: 260 }), id: await demoIdOf(bytes.slice(0, 400_000)) };
  const x = start();
  await x.open(short);
  x.p.keep(A, true);
  await x.p.flush();
  const whole: Demo = { tl: timeline(), id: await demoIdOf(bytes) };
  toDisk(key(whole), '{"version":7,');
  // (the first look puts the damaged file aside and then fails: the note must not get lost)
  let fails = 1;
  net.answer = (_, url) => (url === '/api/edits/keys' && fails-- > 0 ? 'Another program is using it.' : null);
  const y = await start().open(whole);
  assert.deepEqual(y.items().map((it) => it.clipId), [A]);
  assert.match(y.notes[0], /^The saved edits of this demo were damaged\. These are the ones from \d{4}-\d\d-\d\d \d\d:\d\d\.$/);
});

// ---------------------------------------------------------------- earlier versions

test('an earlier version can be used again, as one undo step', async () => {
  const demo = await newDemo();
  const x = start();
  await x.open(demo);
  await workOn(x);
  const first = edits(x.p);
  await x.p.flush();
  keepReplaced(x.p);
  assert.equal(x.p.hasOlder(), false);
  for (const h of [A, B, C]) x.p.keep(h, false);
  x.p.keep(E, true);
  await x.p.flush();
  assert.equal(x.p.hasOlder(), true);
  const second = edits(x.p);
  const { list, use } = await x.p.olderVersions();
  assert.deepEqual(list.map((v) => [v.items, v.clips]), [[4, 3]]);
  await use(list[0].name);
  assert.deepEqual(edits(x.p), first);
  await x.p.flush();
  assert.equal(onDisk(key(demo)).movie.items.length, 4);
  assert.equal((await x.p.olderVersions()).list.length, 2, 'what it replaced is an earlier version now');
  x.p.undo();
  assert.deepEqual(edits(x.p), second);
  x.p.redo();
  assert.deepEqual(edits((await nextDay(x.p, demo)).p), first);
  await assert.rejects(use('2020-01-01-000000-000'), /not there any more/);
});

test('what was changed a moment before an earlier version is used is kept as well', async () => {
  const demo = await newDemo();
  const x = start();
  await x.open(demo);
  x.p.keep(A, true);
  const y = await nextDay(x.p, demo);
  keepReplaced(y.p);
  y.p.keep(B, true);
  await y.p.flush();
  const { list, use } = await y.p.olderVersions();
  assert.deepEqual(list.map((v) => v.items), [1]);
  y.p.keep(C, true); // (saved by itself in 400 ms only)
  await use(list[0].name);
  await y.p.flush();
  assert.deepEqual((await y.p.olderVersions()).list.map((v) => v.items).sort(), [1, 3]);
});

// ---------------------------------------------------------------- taking clips off the movie

/** The items of a clip without what is allowed to change (nothing but their place in the movie). */
const look = (p: ProjectT, id: string) => itemsOf(p, id).map((it) => ({ ...it, markers: p.movie().markers.filter((m) => m.itemId === it.id) }));

for (const [how, off] of [
  ['unticking', (p) => p.keep(A, false)],
  ['throwing away and bringing back', (p) => { p.discard(A); p.discard(A, false); }],
  ['"Remove from movie", piece by piece', (p) => { for (const it of itemsOf(p, A)) p.removeItem(it.id); }],
  ['"Remove from movie", the last piece first', (p) => { for (const it of itemsOf(p, A).reverse()) p.removeItem(it.id); }],
  ['the Delete key', (p) => { for (const it of itemsOf(p, A)) { p.sel = { kind: 'item', id: it.id }; p.deleteSelection(); } }],
] as [string, (p: Project) => void][]) {
  test(`${how} keeps every piece of an edit; ticking the clip brings all of it back`, async () => {
    const demo = await newDemo();
    const x = start();
    await x.open(demo);
    await workOn(x);
    // three pieces, in an order of the user's own
    x.p.seekItem(itemsOf(x.p, A)[1].id, 225);
    assert.ok(x.p.splitAtPlayhead());
    await wait();
    x.p.moveItem(itemsOf(x.p, A)[2].id, 0);
    const before = look(x.p, A);
    assert.equal(before.length, 3);
    assert.ok(before.some((it) => it.markers.length) && before.some((it) => it.transitionIn === 'whip') && before.some((it) => it.speed) && before.some((it) => it.effects.length > 1));
    off(x.p);
    assert.equal(x.p.kept(A), false);
    assert.equal(x.p.clipEdited(A), true);
    assert.equal(x.p.movie().markers.length, 0);
    const y = await nextDay(x.p, demo);
    y.p.keep(A, true);
    assert.deepEqual(look(y.p, A), before);
  });
}

test('a clip whose edit waits is listed also when its player was mostly out of view', async () => {
  const demo = await newDemo();
  const seen = demo.tl.playerAt;
  demo.tl.playerAt = (slot, t) => { const s = seen(slot, t); return s && { ...s, present: slot !== 1 }; };
  const x = start();
  await x.open(demo);
  const listed = () => x.p.visible().list.some((h) => h.id === A);
  assert.equal(listed(), false);
  x.p.keep(A, true);
  await editScreen(x);
  x.p.addEffect('xray');
  x.p.keep(A, false);
  assert.equal(listed(), true);
});

test('a piece that was cut out waits in its place while the rest stays in the movie', async () => {
  const demo = await newDemo();
  const x = start();
  await x.open(demo);
  x.p.keep(A, true);
  await editScreen(x);
  for (const t of [220, 223]) { x.p.seekItem(itemsOf(x.p, A).at(-1)!.id, t); assert.ok(x.p.splitAtPlayhead()); await wait(); }
  const [one, middle, last] = itemsOf(x.p, A);
  x.p.removeItem(middle.id);
  assert.deepEqual(itemsOf(x.p, A).map((it) => it.id), [one.id, last.id]);
  await wait();
  // the piece before it is cut again: it goes behind the second half
  x.p.seekItem(one.id, 218.5);
  assert.ok(x.p.splitAtPlayhead());
  await wait();
  const y = await nextDay(x.p, demo);
  assert.equal(y.p.items().length, 3);
  for (const it of y.p.items()) y.p.removeItem(it.id);
  y.p.keep(A, true);
  assert.deepEqual(y.p.items().map((it) => it.start), [217.037, 218.5, 220, 223]);
});

for (const [how, off] of [
  ['unticking', (p) => p.keep(A, false)],
  ['throwing away and bringing back', (p) => { p.discard(A); p.discard(A, false); }],
] as [string, (p: Project) => void][]) {
  test(`${how} leaves out what was cut out of the clip before, and so does the export of the clip alone`, async () => {
    const demo = await newDemo();
    const x = start();
    await x.open(demo);
    x.p.keep(A, true);
    await editScreen(x);
    for (const t of [220, 223]) { x.p.seekItem(itemsOf(x.p, A).at(-1)!.id, t); assert.ok(x.p.splitAtPlayhead()); await wait(); }
    x.p.sel = { kind: 'item', id: itemsOf(x.p, A)[1].id };
    assert.ok(x.p.deleteSelection());
    await wait();
    const cut = look(x.p, A), length = x.p.movieLength();
    const alone = (p: ProjectT) => { p.exportClip(A); return p.targetJob()!.clips.map((c) => [c.demoStart, c.demoEnd]); };
    assert.deepEqual(alone(x.p), [[217.037, 220], [223, 227.13]]);
    off(x.p);
    assert.deepEqual([alone(x.p), x.p.targetParts()[0].items.length], [[[217.037, 220], [223, 227.13]], 2]);
    const y = await nextDay(x.p, demo);
    assert.deepEqual([alone(y.p), y.p.clipEdited(A)], [[[217.037, 220], [223, 227.13]], true]);
    y.p.keep(A, true);
    assert.deepEqual([look(y.p, A), y.p.movieLength()], [cut, length]);
    // the piece still waits: taken off piece by piece, the clip comes back whole
    for (const it of itemsOf(y.p, A)) y.p.removeItem(it.id);
    y.p.keep(A, true);
    assert.deepEqual(itemsOf(y.p, A).map(range), [[217.037, 220], [220, 223], [223, 227.13]]);
  });
}

test('a clip that is whole again after a piece was cut out of it comes back whole, and once', async () => {
  const demo = await newDemo();
  const x = start();
  await x.open(demo);
  x.p.keep(A, true);
  await editScreen(x);
  x.p.seekItem(itemsOf(x.p, A)[0].id, 222);
  assert.ok(x.p.splitAtPlayhead());
  x.p.removeItem(itemsOf(x.p, A)[1].id);
  x.p.trimItem(itemsOf(x.p, A)[0].id, 'end', 226.13);
  x.p.commit();
  x.p.keep(A, false);
  x.p.keep(A, true);
  assert.deepEqual(itemsOf(x.p, A).map(range), [[217.037, 226.13]]);
});

test('an end that lies past the end of a shorter copy stays with the second half when the clip is split there', async () => {
  const demo = await newDemo();
  const x = start();
  await x.open(demo);
  x.p.keep(A, true);
  const short = await nextDay(x.p, { id: demo.id, tl: timeline({ end: 225 }) });
  await editScreen(short);
  short.p.seekItem(short.p.items()[0].id, 221);
  assert.ok(short.p.splitAtPlayhead());
  assert.deepEqual(short.p.items().map(range), [[217.037, 221], [221, 225]]);
  assert.deepEqual((await nextDay(short.p, demo)).p.items().map(range), [[217.037, 221], [221, 227.13]]);
});

test('"Start over" drops the edit of one clip, in its place, as one undo step', async () => {
  const demo = await newDemo();
  const x = start();
  await x.open(demo);
  await workOn(x);
  const { p } = x;
  p.trimClip(clipOf(p, A), 216, clipOf(p, A).end);
  p.commit();
  const before = edits(p);
  p.removeItem(itemsOf(p, A)[1].id);
  assert.equal(p.canStartOver(A), true);
  assert.equal(p.canStartOver(B), false, 'a raw clip has nothing to start over');
  assert.ok(p.startOver(A));
  assert.deepEqual(p.items().map((it) => it.clipId), [B, A, C]);
  assert.deepEqual([range(p.items()[1]), p.items()[1].effects, p.items()[1].transitionIn, p.movie().markers], [[216, 227.13], [], 'cut', []]);
  assert.deepEqual([p.canStartOver(A), p.clipEdited(A), p.selectedItem()?.clipId], [false, false, A]);
  p.undo();
  p.undo();
  assert.deepEqual(edits(p), before);
});

test('one clip by itself is exported with the transitions between its own pieces', async () => {
  const demo = await newDemo();
  const x = start();
  await x.open(demo);
  await workOn(x);
  x.p.exportClip(A);
  await wait();
  const types = () => x.p.targetJob()!.clips.map((c) => c.transitionIn.type);
  assert.deepEqual(types(), ['cut', 'whip']);
  x.p.keep(A, false);
  x.p.exportClip(A);
  assert.deepEqual(types(), ['cut', 'whip'], 'also while it waits');
});

// ---------------------------------------------------------------- the picked range

test('after "Slow the range" the range is still on the moments that were picked', async () => {
  const demo = await newDemo();
  const x = start();
  await x.open(demo);
  const { p } = x;
  p.keep(A, true);
  p.keep(C, true);
  await editScreen(x);
  const [a, c] = p.items();
  const covers = () => p.items().flatMap((it) => it.effects.map((e) => [e.start, e.end]));
  // inside one clip, picked from the right to the left
  p.range = { a: 4, b: 2 };
  assert.ok(p.slowDown());
  await wait();
  assert.ok(p.range.a! > p.range.b!);
  p.addEffect('blur');
  assert.deepEqual(covers(), [[219.037, 221.037]]);
  p.undo();
  p.undo();
  // over two clips with a crossfade between them
  p.setTransition(c.id, 'fade');
  await wait();
  p.range = { a: p.outOf(a.id, 223), b: p.outOf(c.id, 421) };
  assert.ok(p.slowDown());
  await wait();
  p.addEffect('xray');
  assert.deepEqual(covers(), [[223, a.end], [c.start, 421]]);
});

// ---------------------------------------------------------------- the edits next to a demo file

const clip: Highlight = {
  id: 'auto:1:9:multi:1220.04', kind: 'multi', badges: ['2K'], slot: 1, playerName: 'p1', round: 9, liveRound: 8, autoStart: 217.037, autoEnd: 226.13, start: 217.037, end: 226.13, coverage: 1,
  kills: [{ time: 220.037, victim: 6, weapon: 'ak47', headshot: false, tags: [] }, { time: 224.13, victim: 7, weapon: 'ak47', headshot: false, tags: [] }],
};
const beside = (effects: HighlightEffect[]) => JSON.parse(JSON.stringify(
  makeSidecar({ clip, items: [{ start: 217.037, end: 226.13, effects }] }, 'source.dem', { start: 217.037, end: 226.13, hasCuts: false }, 0))) as unknown;
const IMPORTED = `manual:import:${clip.id}`;

test('the edits from a .studio.json are saved right away, and no clip is listed twice', async () => {
  const demo = await newDemo();
  const sidecar = beside([xray('x', 219, 222)]);
  const x = start();
  await x.open(demo, { sidecar });
  assert.deepEqual([x.p.all().length, x.p.byId(A), x.p.selected()?.id], [5, null, IMPORTED]);
  await x.p.flush();
  // later only the demo is opened
  const y = await start().open(demo);
  assert.deepEqual([y.all().length, y.byId(A), y.clipEdited(IMPORTED)], [5, null, true]);
  y.keep(B, true);
  y.undo();
  assert.equal(y.all().length, 5, 'also after an undo');
  const z = await start().open(demo, { sidecar });
  assert.equal(z.all().length, 5);
  assert.equal(z.sidecarOffer, null, 'the same file is not asked about');
});

test('a clip that ends after the recording is found with the edits that 3.1 kept of it, and nobody is asked', async () => {
  // recorded to 0.1 s after the second kill: 3.1 had the clip up to there
  const demo = await newDemo({ end: 227.13, recorded: 224.23 });
  const mine = { ...clip, id: IMPORTED, kind: 'manual', end: 224.23, autoEnd: 224.23 };
  inBrowser('kzds-projects', PATH, v6(demo, 0, { endTime: 224.23, manual: [mine], movie: { items: [{ id: 'it-1', clipId: IMPORTED, start: 217.037, end: 224.23, effects: [xray('x', 219, 222)], transitionIn: 'cut' }], markers: [] } }));
  const x = start();
  await x.open(demo, { sidecar: beside([xray('x', 219, 222)]) });
  assert.deepEqual([x.p.sidecarOffer, x.p.notes, x.p.items().map((it) => [it.clipId, it.start, it.end])], [null, [], [[IMPORTED, 217.037, 224.23]]]);
  // the record that is written now has the recorded end too, or the next version would not know the demo again
  x.p.keep(B, true);
  await x.p.flush();
  assert.equal((onDisk(key(demo)) as { endTime: number }).endTime, 224.23);
});

test('an imported clip that was removed stays removed, and the found one is listed again', async () => {
  const demo = await newDemo();
  const sidecar = beside([xray('x', 219, 222)]);
  const x = start();
  await x.open(demo, { sidecar });
  x.p.removeManual(IMPORTED);
  assert.ok(x.p.byId(A));
  const y = await nextDay(x.p, demo, { sidecar });
  assert.deepEqual(edits(y.p), edits(x.p));
  assert.equal(y.p.byId(IMPORTED), null);
});

test('nor does it come back after the user went to an earlier version, from before the file was read', async () => {
  const demo = await newDemo();
  const x = start();
  await x.open(demo, { sidecar: beside([]) });
  const y = await nextDay(x.p, demo, { sidecar: beside([xray('x', 219, 222)]) });
  y.p.useSidecar();
  await y.p.flush();
  const { list, use } = await y.p.olderVersions();
  await use(list.at(-1)!.name);
  y.p.removeManual(IMPORTED);
  const z = await nextDay(y.p, demo, { sidecar: beside([xray('x', 219, 222)]) });
  assert.deepEqual([z.p.byId(IMPORTED), !!z.p.byId(A), z.p.sidecarOffer], [null, true, null]);
});

test('other edits in the file next to the demo are offered, and can be used or left', async () => {
  const demo = await newDemo();
  const mine = await start().open(demo);
  mine.keep(A, true);
  mine.keep(B, true);
  await mine.flush();
  const sidecar = beside([xray('x', 219, 222), xray('x2', 223, 224)]);
  const x = start();
  await x.open(demo, { sidecar });
  assert.ok(x.p.sidecarOffer, 'said on the Clips panel');
  assert.deepEqual(x.p.items().map((it) => it.clipId), [A, B], 'the saved edits win until the user says otherwise');
  const before = edits(x.p);
  x.p.useSidecar();
  assert.equal(x.p.sidecarOffer, null);
  assert.deepEqual(x.p.items().map((it) => [it.clipId, it.effects.length]), [[IMPORTED, 2], [B, 0]]);
  assert.equal(x.p.byId(A), null);
  const y = await nextDay(x.p, demo, { sidecar });
  assert.deepEqual([y.p.items().length, y.p.sidecarOffer], [2, null]);
  x.p.undo();
  assert.deepEqual(edits(x.p), before);
  // or left alone, for good
  const z = await nextDay(x.p, demo, { sidecar });
  assert.ok(z.p.sidecarOffer);
  const count = (await versions(z.p)).length;
  z.p.keepMine();
  assert.equal(z.p.canUndo(), false);
  await z.p.flush();
  assert.equal((await versions(z.p)).length, count, 'nothing to go back to');
  z.p.keep(E, true);
  z.p.undo();
  let last = await nextDay(z.p, demo, { sidecar });
  assert.deepEqual([last.p.sidecarOffer, last.p.items().length], [null, 2]);
  const newer = beside([]);
  last = await nextDay(last.p, demo, { sidecar: newer });
  assert.ok(last.p.sidecarOffer, 'a newer file is offered again');
  // left alone after an edit: that one can still be undone, and the file is not asked about again all the same
  last.p.keep(E, true);
  last.p.commit();
  last.p.keepMine();
  last.p.undo();
  last = await nextDay(last.p, demo, { sidecar: newer });
  assert.deepEqual([last.p.sidecarOffer, last.p.items().length], [null, 2]);
});

test('a file next to the demo that 3.1 had read is not offered as something else', async () => {
  const demo = await newDemo();
  const x = start();
  const sidecar = beside([xray('x', 219, 222)]);
  await x.open(demo, { sidecar });
  x.p.keep(B, true);
  await x.p.flush();
  const { sidecar: _, clips: _c, ...rest } = onDisk(key(demo));
  const old = await newDemo({ name: 'cut.dem' });
  inBrowser('kzds-projects', PATH, { ...rest, version: 6, fileName: 'cut.dem' });
  const y = await start().open(old, { path: PATH, sidecar });
  assert.deepEqual([y.sidecarOffer, y.items().length, y.all().length, y.byId(A)], [null, 1, 5, null]);
  // the same clip, but with another edit by now
  const edited = await newDemo({ name: 'edited.dem' });
  const drafts = { [IMPORTED]: [{ start: 217.037, end: 226.13, effects: [xray('x', 219, 224)] }] };
  inBrowser('kzds-projects', 'C:\\demos\\edited.dem', { ...rest, version: 6, fileName: 'edited.dem', drafts });
  assert.ok((await start().open(edited, { path: 'C:\\demos\\edited.dem', sidecar })).sidecarOffer);
});

/** An edits file for the clip C of the same demo. */
const besideC = () => JSON.parse(JSON.stringify(makeSidecar({
  clip: {
    ...clip, id: 'auto:7:9:multi:9.10', slot: 7, playerName: 'p7', autoStart: 418.77, autoEnd: 426.01, start: 418.77, end: 426.01,
    kills: [{ time: 421.77, victim: 2, weapon: 'ak47', headshot: true, tags: [] }, { time: 424.01, victim: 3, weapon: 'ak47', headshot: false, tags: [] }],
  },
  items: [{ start: 418.77, end: 426.01, effects: [] }],
}, 'source.dem', { start: 418.77, end: 426.01, hasCuts: false }, 0))) as unknown;

test('a removed imported clip gives its found clip back for good, also next to another imported one', async () => {
  const demo = await newDemo();
  const x = start();
  await x.open(demo, { sidecar: beside([]) });
  const y = await nextDay(x.p, demo, { sidecar: besideC() });
  assert.deepEqual([y.p.byId(A), !!y.p.byId(C)], [null, true]);
  y.p.useSidecar();
  const both = edits(y.p);
  assert.deepEqual([y.p.byId(A), y.p.byId(C)], [null, null]);
  y.p.removeManual('manual:import:auto:7:9:multi:9.10');
  const one = edits(y.p);
  assert.deepEqual([y.p.byId(A), !!y.p.byId(C)], [null, true]);
  y.p.undo();
  assert.deepEqual(edits(y.p), both);
  y.p.redo();
  assert.deepEqual(edits(y.p), one);
  assert.deepEqual(edits((await nextDay(y.p, demo, { sidecar: besideC() })).p), one);
});

test('a clutch that was won without a kill is not listed twice next to its own edits file', async () => {
  const kills = [{ t: 206, by: 6, dies: 2 }, { t: 207, by: 6, dies: 3 }, { t: 208, by: 6, dies: 4 }, { t: 209, by: 6, dies: 5 }];
  const found = (await start().open(await newDemo({ kills }))).all().find((h) => h.kind === 'clutch')!;
  assert.deepEqual([found.slot, found.kills], [1, []]);
  // (in the demo it was cut from the clip had another round and another time)
  const own = { clip: { ...found, id: 'auto:1:6:clutch:1209.00', round: 6 }, items: [{ start: found.start, end: found.end, effects: [] }] };
  const sidecar = JSON.parse(JSON.stringify(makeSidecar(own, 'source.dem', { start: found.start, end: found.end, hasCuts: false }, 0))) as unknown;
  const demo = await newDemo({ kills, name: 'clutch.dem' });
  const x = start();
  await x.open(demo, { sidecar });
  const listed = (p: ProjectT) => p.all().filter((h) => h.slot === 1).map((h) => h.id);
  assert.deepEqual(listed(x.p), ['manual:import:auto:1:6:clutch:1209.00']);
  const y = await nextDay(x.p, demo, { sidecar });
  assert.deepEqual(listed(y.p), ['manual:import:auto:1:6:clutch:1209.00']);
  y.p.removeManual('manual:import:auto:1:6:clutch:1209.00');
  assert.deepEqual(listed(y.p), ['auto:1:1:round:209.00', found.id]);
});

test('an imported clip that ends with the demo is not called trimmed the next day', async () => {
  const end = 226.31469726;
  const demo = await newDemo({ end });
  const sidecar = JSON.parse(JSON.stringify(makeSidecar(
    { clip: { ...clip, end: 226.331 }, items: [{ start: 217.037, end: 226.331, effects: [] }] }, 'source.dem', { start: 217.037, end: 226.331, hasCuts: false }, 0))) as unknown;
  const x = start();
  await x.open(demo, { sidecar });
  const imported = clipOf(x.p, IMPORTED);
  assert.deepEqual([isTrimmed(imported), range(imported)], [false, [217.037, 226.315]]);
  const y = await nextDay(x.p, demo, { sidecar });
  assert.equal(isTrimmed(clipOf(y.p, IMPORTED)), false);
  assert.deepEqual(edits(y.p), edits(x.p));
  // 3.1 saved the exact end of the demo
  const old = await newDemo({ end, name: 'cut.dem' });
  inBrowser('kzds-projects', PATH, v6(old, 0, { manual: [{ ...imported, autoEnd: end, end }] }));
  assert.equal(isTrimmed(clipOf(await start().open(old, { path: PATH }), IMPORTED)), false);
});

test('a bad value in a .studio.json costs one effect, never the clip list', async () => {
  const bad = beside([{ id: 'c', type: 'camera', mode: 'pov', slot: 1, start: 219, end: 222 }, xray('x', 219, 222)]) as { items: { effects: { keys?: unknown }[] }[] };
  bad.items[0].effects[0].keys = [null];
  const p = await start().open(await newDemo(), { sidecar: bad });
  p.keep(IMPORTED, true);
  assert.deepEqual(p.items()[0].effects.map((e) => e.id), ['c', 'x']);
  for (const sidecar of [{ format: 'x' }, 5, 'x', { ...(beside([]) as object), clip: { start: 1, end: 5, slot: 1, kills: [null], badges: 5 } }]) {
    const q = await start().open(await newDemo(), { sidecar });
    assert.ok(q.all().length >= 5, JSON.stringify(sidecar).slice(0, 80));
    q.keep(B, true);
    await q.flush();
    assert.equal(q.notice(), null);
  }
});

// ---------------------------------------------------------------- what 3.1 and older left

const kept = (p: ProjectT) => p.items().length;

test('the edits of 3.1 are found under the path, in other letter case, under the bare name, after a move and after a rename', async () => {
  const other = await newDemo({ end: 333 });
  for (const [stored, name, path] of [
    [PATH, 'match.dem', PATH], ['c:/DEMOS/Match.dem', 'match.dem', PATH], ['match.dem', 'match.dem', PATH], ['D:\\elsewhere\\match.dem', 'match.dem', PATH], [PATH, 'match.dem', undefined],
    ['D:\\elsewhere\\other name.dem', 'match.dem', PATH],
  ] as [string, string, string | undefined][]) {
    browser.clear();
    const demo = await newDemo({ name });
    inBrowser('kzds-projects', stored, v6(demo, 3, { fileName: stored.replace(/^.*[\\/]/, '') }));
    // records of other demos lie next to it
    inBrowser('kzds-projects', 'E:\\x\\third.dem', v6(other, 2, { fileName: 'third.dem' }));
    inBrowser('kzds-projects', stored === 'match.dem' ? 'E:\\match.dem' : 'match.dem', v6(other, 1, { fileName: 'match.dem' }));
    const x = start();
    await x.open(demo, { path });
    assert.equal(kept(x.p), 3, stored);
    await x.p.flush();
    assert.equal(onDisk(key(demo)).movie.items.length, 3, 'written as a file right away');
    browser.clear();
    assert.equal(kept(await start().open(demo, { path })), 3);
  }
  assert.equal(browserFaults.writes, 0);
});

test('the browser storage is never changed, and what 3.1 keeps there stays as it is', async () => {
  const demo = await newDemo();
  inBrowser('kzds-projects', PATH, v6(demo, 2));
  const before = JSON.stringify([...browser].map(([n, m]) => [n, [...m]]));
  const x = start();
  await x.open(demo, { path: PATH });
  await workOn(x);
  const y = await nextDay(x.p, demo, { path: PATH });
  assert.deepEqual(edits(y.p), edits(x.p));
  assert.equal(JSON.stringify([...browser].map(([n, m]) => [n, [...m]])), before);
  assert.equal(browserFaults.writes, 0);
});

test('the record of another demo under the same name or path is not taken', async () => {
  const demo = await newDemo({ kills: KILLS.map((k) => ({ ...k, t: k.t + 11 })) }), other = await newDemo({ end: 880 });
  inBrowser('kzds-projects', 'match.dem', v6(other, 3));
  inBrowser('kzds-projects', PATH, v6(other, 3));
  assert.equal(kept(await start().open(demo, { path: PATH })), 0);
  assert.equal(kept(await start().open(demo)), 0);
  // of the same length too: its kills are others
  const like = await newDemo({ kills: KILLS.map((k) => ({ ...k, t: k.t - 9 })) });
  browser.clear();
  inBrowser('kzds-projects', 'match.dem', v6(like, 3));
  inBrowser('kzds-projects', 'D:\\elsewhere\\match.dem', v6(like, 3));
  assert.equal(kept(await start().open(like, { path: PATH })), 0);
  assert.equal(kept(await start().open(like)), 0);
  // exactly as long as a demo of another name, but none of its kills
  const same = await newDemo({ name: 'cut.dem', kills: [{ t: 100, by: 4, dies: 9, hs: true }] });
  assert.equal(kept(await start().open(same)), 0);
  // nearly as long: a renamed demo has all of the kills, not only one of them
  browser.clear();
  inBrowser('kzds-projects', 'D:\\elsewhere\\old name.dem', v6(demo, 3, { fileName: 'old name.dem', endTime: 900.4 }));
  assert.equal(kept(await start().open(await newDemo({ name: 'new name.dem', kills: KILLS.slice(0, 3) }))), 0);
  assert.equal(kept(await start().open(await newDemo({ name: 'new name.dem' }))), 3);
});

test('a demo that 3.1 saw while it was being recorded gets its edits when the kills are the same', async () => {
  // from the list, dropped into the window, and moved to another folder
  for (const path of [PATH, undefined, 'D:\\elsewhere\\match.dem']) {
    const demo = await newDemo(), again = await newDemo({ kills: KILLS.map((k) => ({ ...k, t: k.t + 7 })) });
    inBrowser('kzds-projects', PATH, v6(demo, 2, { endTime: 300 }));
    assert.equal(kept(await start().open(demo, { path })), 2, path);
    assert.equal(kept(await start().open(again, { path })), 0, 'another recording under the same name');
  }
});

test('several records of one demo: the one that 3.1 showed is used, the others are earlier versions, and the panel says so', async () => {
  const demo = await newDemo();
  inBrowser('kzds-projects', PATH, v6(demo, 1));
  inBrowser('kzds-projects', 'match.dem', v6(demo, 4));
  inBrowser('kzds-projects', 'D:\\copy\\match.dem', v6(demo, 2));
  inBrowser('kzds-projects', 'D:\\copy2\\match.dem', v6(demo, 2));
  const x = start();
  await x.open(demo, { path: PATH });
  assert.equal(kept(x.p), 1, 'what the user saw yesterday, however much there is elsewhere');
  await x.p.flush();
  assert.deepEqual(x.p.notes, [MORE]);
  // dropped in, where 3.1 showed the other ones: still said, until the user has looked
  const y = await nextDay(x.p, demo);
  assert.deepEqual([kept(y.p), y.p.notes], [1, [MORE]]);
  y.p.keep(B, true);
  const { list, use } = await y.p.olderVersions();
  assert.deepEqual(list.map((v) => [v.date, v.items]).filter(([date]) => date === null).sort(), [[null, 2], [null, 4]], 'each once');
  assert.deepEqual(y.p.notes, []);
  y.p.undo();
  assert.deepEqual([kept(y.p), y.p.notes], [1, []], 'looking is nothing to undo');
  const z = await nextDay(y.p, demo);
  assert.deepEqual(z.p.notes, []);
  await use(list.find((v) => v.items === 4)!.name).catch(() => {});
  await (await z.p.olderVersions()).use(list.find((v) => v.items === 4)!.name);
  assert.equal(kept(z.p), 4);
  assert.equal(onDisk(key(demo)).unread, undefined);
});

test('nothing under the place a demo is opened from: the record with the most work is used', async () => {
  const demo = await newDemo();
  inBrowser('kzds-projects', 'D:\\copy\\match.dem', v6(demo, 1));
  inBrowser('kzds-projects', 'match.dem', v6(demo, 3));
  inBrowser('kzds-projects', 'E:\\match.dem', v6(demo, 2));
  // (3.1 kept an empty record for edits of 1.x that were taken away again: there is nothing in it to show)
  inBrowser('kzds-projects', PATH, v6(demo, 0, { convertedFrom: 1 }));
  const p = await start().open(demo, { path: PATH });
  assert.equal(kept(p), 3);
  await p.flush();
  assert.deepEqual((await versions(p)).sort(), [1, 2]);
  await p.flush();
  assert.deepEqual([onDisk(key(demo)).more, (await versions(p)).length], [undefined, 2], 'looking at the list does not make it longer');
  // the same path in other letter case is the same place
  const other = await newDemo({ name: 'other.dem' });
  inBrowser('kzds-projects', 'c:/Demos/OTHER.dem', v6(other, 1));
  inBrowser('kzds-projects', 'other.dem', v6(other, 4));
  assert.equal(kept(await start().open(other, { path: 'C:\\demos\\other.dem' })), 1);
});

test('an earlier version that cannot be kept is said for what it is, and looked for again the next time', async () => {
  const demo = await newDemo();
  inBrowser('kzds-projects', PATH, v6(demo, 3));
  inBrowser('kzds-projects', 'match.dem', v6(demo, 2));
  net.answer = (m) => (m === 'POST' ? FULL : null);
  const x = start();
  await x.open(demo, { path: PATH });
  await until(() => !!x.p.notice());
  assert.equal(x.p.notice()!.text, `Your edits are saved, but earlier versions of them could not be kept. ${FULL}`);
  assert.deepEqual(x.p.notes, [], 'no word of versions that are not there');
  await x.p.saveForClose();
  assert.deepEqual([onDisk(key(demo)).movie.items.length, onDisk(key(demo)).unread], [3, true]);
  quit(x.p);
  net.answer = null;
  const y = start();
  await y.open(demo, { path: PATH });
  await y.p.flush();
  assert.deepEqual([kept(y.p), y.p.notes, y.p.notice()], [3, [MORE], null]);
  assert.deepEqual(await versions(y.p), [2], 'and not the ones that are shown');
  assert.equal(onDisk(key(demo)).unread, undefined);
  // the disk has room again while the program still runs
  const other = await newDemo({ name: 'other.dem', end: 880 });
  inBrowser('kzds-projects', PATH.replace('match', 'other'), v6(other, 3));
  inBrowser('kzds-projects', 'other.dem', v6(other, 1));
  net.answer = (m) => (m === 'POST' ? FULL : null);
  await y.open(other, { path: PATH.replace('match', 'other') });
  await until(() => !!y.p.notice());
  assert.deepEqual(await versions(y.p), []);
  y.p.keep(A, false);
  await y.p.flush();
  assert.match(y.p.notice()!.text, /^Your edits are saved, but/, 'the edits go on being saved');
  await y.open(demo, { path: PATH });
  assert.match(y.p.notice()!.text, /^Your edits of other\.dem are saved, but/);
  net.answer = null;
  y.p.notice()!.actions[0].run();
  await until(() => !y.p.notice());
  await y.p.flush();
  assert.deepEqual([onDisk(key(other)).movie.items.length, onDisk(key(other)).unread], [2, undefined]);
  await y.open(other);
  assert.deepEqual(y.p.notes, [MORE]);
  assert.deepEqual((await versions(y.p)).sort(), [1, 3], 'with the state 3.1 left');
});

for (const [when, change] of [
  ['after the first save of it failed', async (x: Program) => { failWrites(FULL); await x.p.flush().catch(() => {}); }],
  ['while the first save of it fails', async () => {}],
] as [string, (x: Program) => Promise<void>][]) {
  test(`the state 3.1 left is an earlier version also when the user goes on ${when}`, async () => {
    const demo = await newDemo();
    inBrowser('kzds-projects', PATH, v6(demo, 4));
    const { release } = holdWrite();
    const x = start();
    await x.open(demo, { path: PATH });
    if (when.startsWith('after')) release();
    await change(x);
    for (const id of [A, B, C]) x.p.removeItem(itemsOf(x.p, id)[0].id);
    x.p.saveNow();
    release();
    await x.p.flush().catch(() => {});
    failWrites(null);
    await x.p.flush();
    assert.deepEqual([onDisk(key(demo)).movie.items.length, onDisk(key(demo)).unread], [1, undefined]);
    assert.deepEqual(await versions(x.p), [4]);
  });
}

test('an earlier version that the server refuses does not stop the saving', async () => {
  const demo = await newDemo();
  inBrowser('kzds-projects', PATH, v6(demo, 3));
  inBrowser('kzds-projects', 'match.dem', v6(demo, 1));
  net.answer = (m) => (m === 'POST' ? { status: 413, text: '{"error":"The edits of this demo are too large to be saved."}' } : null);
  const x = start();
  await x.open(demo, { path: PATH });
  await x.p.flush();
  assert.equal(x.p.notice(), null);
  assert.equal(net.log.filter((l) => l.startsWith('POST') && l.includes(key(demo))).length, 1, 'asked once');
  assert.equal(onDisk(key(demo)).movie.items.length, 3);
});

test('the state 3.1 left is kept as an earlier version before the first change', async () => {
  const demo = await newDemo();
  inBrowser('kzds-projects', PATH, v6(demo, 2));
  const x = start();
  await x.open(demo, { path: PATH });
  await x.p.flush();
  assert.equal(x.p.hasOlder(), false);
  // (also when it was looked at again before)
  await x.open(await newDemo());
  await x.open(demo, { path: PATH });
  x.p.keep(A, false);
  await x.p.flush();
  x.p.keep(B, false);
  await x.p.flush();
  assert.deepEqual((await x.p.olderVersions()).list.map((v) => v.items), [2]);
});

test('edits of 1.x are converted once, with the ones on highlights that are not found any more', async () => {
  const demo = await newDemo();
  const effects = [xray('x', 219, 221)];
  inBrowser('kzds-highlights', PATH, {
    version: 1, fileName: 'match.dem', endTime: demo.tl.info.endTime, manual: [], transitions: { [`${A}>auto:9:3:special:660.50`]: 'fade' }, checked: [A, 'auto:9:3:special:660.50'],
    edits: { [A]: { start: 216, end: 226, cuts: [220], removed: [], effects }, 'auto:5:3:special:620.00': { start: 618, end: 621, cuts: [], removed: [], effects: [xray('y', 619, 620)] } },
  });
  const x = start();
  await x.open(demo, { path: PATH });
  assert.deepEqual(x.p.items().map((it) => [it.clipId, it.start, it.end, it.transitionIn]), [[A, 216, 220, 'cut'], [A, 220, 226, 'cut'], ['auto:9:3:special:660.50', 657.5, 662.5, 'fade']]);
  assert.equal(x.p.clipEdited('auto:5:3:special:620.00'), true);
  assert.equal(x.p.notes.length, 2);
  assert.match(x.p.notes[1], /were converted/);
  for (const it of x.p.items()) x.p.removeItem(it.id);
  const y = await nextDay(x.p, demo, { path: PATH });
  assert.equal(kept(y.p), 0, 'not converted again');
  assert.deepEqual(y.p.notes.length, 1);
});

test('a newer record in the browser storage is shown and nothing is saved', async () => {
  const demo = await newDemo();
  inBrowser('kzds-projects', PATH, { ...v6(demo, 2), version: 8 });
  const p = await start().open(demo, { path: PATH });
  assert.equal(kept(p), 2);
  p.keep(C, true);
  await p.flush();
  assert.match(p.notice()!.text, /newer version/);
  assert.equal(onDisk(key(demo)), null);
});

test('a browser storage that cannot be read is not taken for an empty one', async () => {
  const demo = await newDemo();
  inBrowser('kzds-projects', PATH, v6(demo, 3));
  browserFaults.open = 1;
  browserFaults.read = 1;
  assert.equal(kept(await start().open(demo, { path: PATH })), 3, 'for a moment');
  // for good: the user can go on, and it is looked at again the next time
  const other = await newDemo();
  browserFaults.open = 1e9;
  const x = start();
  x.app.show(other, { path: PATH });
  await until(() => !!x.p.notice());
  assert.equal(x.p.ready, false);
  assert.match(x.p.notice()!.text, /^Your edits of this demo could not be read\. .*disk full/);
  assert.deepEqual(x.p.notice()!.actions.map((a) => a.label), ['Try again', 'Go on without them']);
  await x.p.flush();
  assert.equal(onDisk(key(other)), null);
  x.p.notice()!.actions[1].run();
  assert.ok(x.p.ready);
  assert.equal(x.p.notice(), null);
  x.p.keep(E, true);
  const y = await nextDay(x.p, other, { path: PATH });
  assert.deepEqual([kept(y.p), y.p.notes, onDisk(key(other)).unread], [1, [], true]);
  browserFaults.open = 0;
  const z = await nextDay(y.p, other, { path: PATH });
  assert.deepEqual(z.p.items().map((it) => it.clipId), [E], 'the edits made since are the ones shown');
  await z.p.flush();
  assert.deepEqual(z.p.notes, [MORE]);
  assert.deepEqual([(await z.p.olderVersions()).list.map((v) => v.items), onDisk(key(other)).unread], [[3], undefined]);
  assert.deepEqual((await nextDay(z.p, other, { path: PATH })).p.notes, []);
});

test('a browser storage that never answers does not keep the clips away for good', async () => {
  const demo = await newDemo();
  inBrowser('kzds-projects', PATH, v6(demo, 3));
  browserFaults.silent = true;
  // (its eight seconds pass at once here)
  const real = globalThis.setTimeout;
  globalThis.setTimeout = ((fn: () => void, ms = 0, ...a: []) => real(fn, ms === 8000 ? 20 : ms, ...a)) as typeof setTimeout;
  const x = start();
  try {
    x.app.show(demo, { path: PATH });
    await until(() => !!x.p.notice());
  } finally { globalThis.setTimeout = real; }
  assert.deepEqual(x.p.notice()!.actions.map((a) => a.label), ['Try again', 'Go on without them']);
  browserFaults.silent = false;
  x.p.notice()!.actions[0].run();
  await until(() => x.p.ready);
  assert.equal(kept(x.p), 3);
});

test('the local server has nothing left to do at the end', async () => { await editsSettled(); });

// ---------------------------------------------------------------- memory

test('the demo that was open before is let go, also when a focus was worked out in it', async () => {
  setFlagsFromString('--expose_gc');
  const cleanUp = runInNewContext('gc') as () => void;
  const x = start();
  // (in a function of its own, so nothing here goes on holding the demo; the plan of its movie is still there, as
  // the Edit screen keeps its last layout while another screen is on show)
  const { before, plan } = await (async () => {
    const demo = await newDemo();
    await x.open(demo);
    x.p.keep(A, true);
    await editScreen(x);
    x.p.seekItem(x.p.items()[0].id, 221);
    x.p.focusDistanceOf(x.p.items()[0].id, 6, 221); // (asks where the head of that player is)
    await x.p.flush();
    return { before: new WeakRef(demo.tl), plan: x.p.moviePlan()! };
  })();
  assert.ok(before.deref());
  await x.open(await newDemo());
  for (let i = 0; i < 40 && before.deref(); i++) { await wait(5); cleanUp(); }
  assert.equal(before.deref(), undefined, 'a demo with its map is some hundred MB');
  assert.equal(plan.pieces.length, 1);
});

test('nor does one stay whose edits could not be read', async () => {
  setFlagsFromString('--expose_gc');
  const cleanUp = runInNewContext('gc') as () => void;
  const x = start();
  const before = await (async () => {
    const demo = await newDemo();
    toDisk(key(demo), v6(demo, 2));
    net.answer = (m) => (m === 'GET' ? 'Another program is using the file.' : null);
    x.app.show(demo, { path: PATH });
    await until(() => !!x.p.notice());
    assert.match(x.p.notice()!.text, /could not be read/);
    net.answer = null;
    return new WeakRef(demo.tl);
  })();
  assert.ok(before.deref());
  await x.open(await newDemo());
  for (let i = 0; i < 40 && before.deref(); i++) { await wait(5); cleanUp(); }
  assert.equal(before.deref(), undefined);
});

// ---------------------------------------------------------------- the list of clips (since 3.5)

/** Player 1: a 3K with a wait in it, then a headshot in the next round. Player 3: a fast 3K. */
const MATCH = { kills: [
  { t: 220, by: 1, dies: 6, hs: true }, { t: 250, by: 1, dies: 7 }, { t: 251, by: 1, dies: 8 }, { t: 430, by: 1, dies: 9, hs: true },
  { t: 640, by: 3, dies: 6 }, { t: 640.8, by: 3, dies: 7 }, { t: 641.5, by: 3, dies: 8 },
] };
const R = 'auto:1:1:round:220.00', IN = 'auto:1:1:multi:250.00', FIRST = 'auto:1:1:special:220.00', NEXT = 'auto:1:2:special:430.00', FAST = 'auto:3:3:multi:640.00';
const listed = (p: ProjectT) => p.visible().list.map((h) => h.id);

test('the list is in the order of the match, and a round stands in it for what lies in it', async () => {
  const x = start();
  const p = await x.open(await newDemo(MATCH));
  assert.deepEqual(listed(p), [R, NEXT, FAST]);
  // a clip in it is there by itself as soon as something is done with it
  p.keep(IN, true);
  assert.deepEqual(listed(p), [R, IN, NEXT, FAST]);
  p.keep(IN, false);
  p.trimClip(clipOf(p, IN), 246, 254);
  assert.deepEqual(listed(p), [R, IN, NEXT, FAST]);
  p.resetClip(clipOf(p, IN));
  p.discard(FIRST);
  assert.deepEqual([listed(p), p.visible().discarded], [[R, NEXT, FAST], 1]);
  p.showDiscarded = true;
  assert.deepEqual(listed(p), [R, FIRST, NEXT, FAST]);
  p.showDiscarded = false;
  p.select(IN, false);
  assert.ok(listed(p).includes(IN), 'the picked clip is always in the list');
});

test('a round that is ticked is in the movie in its parts, and raw', async () => {
  const x = start(), p = await x.open(await newDemo(MATCH));
  for (const id of listed(p)) p.keep(id, true);
  assert.deepEqual(p.items().map((it) => [it.clipId, it.start, it.end]), [[R, 217, 223], [R, 247, 254], [NEXT, 427, 433], [FAST, 637, 644.5]]);
  assert.deepEqual([R, NEXT, FAST].map((id) => p.clipEdited(id)), [false, false, false], 'a round in its parts is raw');
  p.keep(R, false);
  p.keep(R, true);
  assert.deepEqual(p.items().map((it) => it.clipId), [NEXT, FAST, R, R], 'at the end, like every clip that is ticked');
  // with shift: everything between two clips
  for (const id of listed(p)) p.keep(id, false);
  p.keepRange(R, FAST);
  assert.deepEqual(p.items().map((it) => it.clipId), [R, R, NEXT, FAST]);
});

test('the waiting of a round is shown and left out again, one undo step each, also over days', async () => {
  const demo = await newDemo(MATCH), x = start(), p = await x.open(demo), h = () => clipOf(p, R);
  p.keep(R, true);
  p.setWhole(h(), true);
  assert.deepEqual([p.items().map(range), isTrimmed(h()), p.clipEdited(R)], [[[217, 254]], true, false]);
  p.undo();
  assert.deepEqual([p.items().map(range), !!h().whole], [[[217, 223], [247, 254]], false]);
  p.redo();
  const y = await nextDay(p, demo);
  assert.deepEqual([y.p.items().map(range), clipOf(y.p, R).whole], [[[217, 254]], true]);
  y.p.resetClip(clipOf(y.p, R));
  assert.deepEqual([y.p.items().map(range), isTrimmed(clipOf(y.p, R))], [[[217, 223], [247, 254]], false]);
  // a clip that has no waits has nothing to show
  y.p.setWhole(clipOf(y.p, FAST), true);
  assert.equal(clipOf(y.p, FAST).whole, undefined);
});

test('a trim of a round goes over its parts, and the view stays at the same moment', async () => {
  const x = start(), p = await x.open(await newDemo(MATCH));
  p.keep(R, true);
  p.select(R, false);
  await wait(40);
  const at = () => Math.round(p.demoTime() * 100) / 100;
  for (const [to, there] of [[218, 218], [235, 247], [250, 250], [253, 253]]) { p.seekDemo(to); assert.equal(at(), there, `${to}`); }
  p.seekDemo(251);
  p.trimClip(clipOf(p, R), 248, 254);
  await wait(60);
  assert.deepEqual([p.items().map(range), at()], [[[248, 254]], 251]);
  p.trimClip(clipOf(p, R), 215, 254);
  p.seekDemo(215.5);
  await wait(60);
  assert.deepEqual([p.items().map(range), at()], [[[215, 223], [247, 254]], 215.5]);
  // an edge that is put into the waiting jumps over it
  p.trimClip(clipOf(p, R), 215, 240);
  assert.deepEqual([range(clipOf(p, R)), p.items().map(range)], [[215, 223], [[215, 223]]]);
  p.trimClip(clipOf(p, R), 215, 254);
  p.trimClip(clipOf(p, R), 230, 254);
  assert.deepEqual([range(clipOf(p, R)), p.items().map(range)], [[247, 254], [[247, 254]]]);
});

test('a trim handle that is dragged over a part of an edited round and back changes nothing', async () => {
  const x = start(), p = await x.open(await newDemo(MATCH)), h = () => clipOf(p, R);
  p.keep(R, true);
  p.setTransition(p.items()[1].id, 'fade');
  const before = JSON.stringify(p.items()), steps = undoSteps(p);
  for (const t of [220, 224, 240, 249, 240, 222, 217]) p.trimClip(h(), t, 254);
  p.commit();
  assert.deepEqual([JSON.stringify(p.items()), isTrimmed(h()), undoSteps(p)], [before, false, steps], 'no step to undo either');
  // released behind the first part: that one is not in the movie any more, and the second starts there
  for (const t of [220, 249]) p.trimClip(h(), t, 254);
  p.commit();
  assert.deepEqual([p.items().map(range), p.items()[0].transitionIn, undoSteps(p)], [[[249, 254]], 'fade', steps + 1]);
  p.undo();
  assert.deepEqual([JSON.stringify(p.items()), isTrimmed(h())], [before, false]);
  // the other way round: the end is set in the first part, and "Reset trim" brings the second back with its fade
  p.trimClip(h(), 217, 222);
  p.commit();
  assert.deepEqual([p.items().map(range), p.clipEdited(R)], [[[217, 222]], true]);
  p.resetClip(h());
  assert.deepEqual([JSON.stringify(p.items()), JSON.stringify((p as unknown as { demo: { drafts: object } }).demo.drafts)], [before, '{}']);
  // the same with the pieces that wait while the clip is not in the movie
  p.keep(R, false);
  const waiting = JSON.stringify((p as unknown as { demo: { drafts: object } }).demo.drafts);
  for (const t of [230, 253, 217]) p.trimClip(h(), t, 254);
  p.commit();
  assert.equal(JSON.stringify((p as unknown as { demo: { drafts: object } }).demo.drafts), waiting);
});

test('where the pieces of a clip end up does not depend on the number of trims, nor on undo between them', async () => {
  const x = start(), p = await x.open(await newDemo(MATCH)), h = () => clipOf(p, R);
  const state = () => JSON.stringify([p.items(), p.movie().markers, (p as unknown as { demo: { drafts: object } }).demo.drafts]);
  p.keep(R, true);
  await editScreen(x);
  // the second part shortened, its last kill shown once more in slow motion, the first part split and one half taken out
  const [a, b] = p.items();
  p.trimItem(b.id, 'start', 249.7);
  p.sel = { kind: 'item', id: b.id };
  p.addEffect('xray');
  await wait(60);
  p.seekItem(a.id, 219);
  assert.ok(p.splitAtPlayhead());
  await wait(20);
  p.removeItem(a.id);
  p.setTransition(b.id, 'fade');
  p.commit();
  x.app.set({ screen: 'clips' });
  const before = state();
  const ways = [[[217, 222], [217, 249]], [[218, 254], [248, 254]], [[248, 254], [251, 252]], [[217, 218], [217, 250.5], [250, 250.5]]];
  for (const way of ways) {
    for (const [s, e] of way) { p.trimClip(h(), s, e); p.commit(); }
    p.resetClip(h());
    assert.equal(state(), before, JSON.stringify(way));
    // the same after some of the trims were undone
    for (const [s, e] of way) { p.trimClip(h(), s, e); p.commit(); }
    p.undo();
    p.trimClip(h(), 220, 251);
    p.commit();
    p.resetClip(h());
    assert.equal(state(), before, `${JSON.stringify(way)} with undo`);
  }
  // undone while the handle is still held: the next step of the drag goes on from there
  p.trimClip(h(), 230, 254);
  p.undo();
  p.undo();
  const undone = p.items().map(range).length;
  p.trimClip(h(), 217, 253.5);
  p.commit();
  p.resetClip(h());
  assert.equal(p.items().length, undone);
});

test('trims on different days bring back no part twice and none that was taken out', async () => {
  const demo = await newDemo(MATCH), x = start(), p = await x.open(demo);
  p.keep(R, true);
  p.setTransition(p.items()[1].id, 'fade');
  p.removeItem(p.items()[0].id);
  // over the first part, which is out, and past the second
  let q = p;
  for (const [s, e] of [[218, 254], [248, 254], [217, 222], [217, 249], [217, 254]]) {
    q = (await nextDay(q, demo)).p;
    q.trimClip(clipOf(q, R), s, e);
    q.commit();
  }
  q = (await nextDay(q, demo)).p;
  assert.deepEqual([q.items().map((it) => [it.start, it.end, it.transitionIn]), isTrimmed(clipOf(q, R))], [[[247, 254, 'fade']], false]);
  // the piece that is left is removed while the clip is trimmed: the tick brings back what the cut has
  q.trimClip(clipOf(q, R), 248, 254);
  q.commit();
  q.removeItem(q.items()[0].id);
  q.keep(R, true);
  assert.equal(q.items().filter((it) => it.start > 240).length, 1);
});

test('a clip that is ticked while the cut has none of its pieces is in the movie raw until they come back', async () => {
  const demo = await newDemo(MATCH), x = start();
  let p = await x.open(demo);
  p.keep(R, true);
  p.trimItem(p.items()[1].id, 'start', 249.7);
  p.setTransition(p.items()[1].id, 'fade');
  p.removeItem(p.items()[0].id);
  p.keep(R, false);
  p.trimClip(clipOf(p, R), 247, 248.5);
  p.commit();
  // (over a day: then nothing but what is saved says where the pieces belong)
  p = (await nextDay(p, demo)).p;
  p.keep(R, true);
  assert.deepEqual(p.items().map(range), [[247, 248.5]]);
  p = (await nextDay(p, demo)).p;
  p.resetClip(clipOf(p, R));
  assert.deepEqual(p.items().map((it) => [it.start, it.end, it.transitionIn]), [[249.7, 254, 'fade']]);
});

test('a clip that the user marked knows the kills it has after a trim', async () => {
  const x = start(), p = await x.open(await newDemo(MATCH));
  x.app.set({ watched: 1 });
  const own = p.addManual(212, 218)!;
  assert.deepEqual([own.kills.length, factsOf(own)], [0, 'no kill']);
  p.trimClip(own, 212, 221);
  assert.equal(factsOf(clipOf(p, own.id)), '1 kill, 1 headshot');
  p.resetClip(own);
  assert.equal(factsOf(clipOf(p, own.id)), 'no kill');
});

test('the waiting of a round is off limits as soon as the timeline has something else than its parts', async () => {
  const x = start(), p = await x.open(await newDemo(MATCH)), h = () => clipOf(p, R);
  // the end of the whole round is trimmed on the Edit screen: the tick would not take the waiting out of that
  p.keep(R, true);
  p.setWhole(h(), true);
  assert.equal(p.clipEdited(R), false);
  p.trimItem(p.items()[0].id, 'end', 253);
  p.commit();
  const items = p.items().map(range);
  p.setWhole(h(), false);
  assert.deepEqual([p.clipEdited(R), !!h().whole, p.items().map(range)], [true, true, items]);
  assert.equal(p.trimmed(h()), false, 'nothing for "Reset trim" to do');
  p.resetClip(h());
  assert.deepEqual([!!h().whole, p.items().map(range)], [true, items]);
  // "Reset clip" on the Edit screen makes it raw, and the tick is free again
  assert.ok(p.startOver(R));
  assert.deepEqual([p.clipEdited(R), p.items().map(range)], [false, [[217, 254]]]);
  p.setWhole(h(), false);
  assert.deepEqual(p.items().map(range), [[217, 223], [247, 254]]);
  // another clip between its parts
  p.keep(NEXT, true);
  assert.ok(p.moveItem(p.items()[2].id, 1));
  p.setWhole(h(), true);
  assert.deepEqual([p.clipEdited(R), !!h().whole, p.items().map((it) => it.clipId)], [true, false, [R, NEXT, R]]);
  assert.ok(p.canStartOver(R) && p.startOver(R));
  assert.deepEqual([p.clipEdited(R), p.items().map((it) => it.clipId)], [false, [R, R, NEXT]]);
});

test('an edit on a kill that is only found with the map stays on it when the map is missing', async () => {
  // (player 2 has a second kill in that round, so his round is one clip, with the map and without)
  const demo = await newDemo({ kills: [...WALLBANG.kills!, { t: 280, by: 2, dies: 9 }] }), x = start(), p = await x.open(demo, { map: wall });
  const round = 'auto:2:1:round:250.52';
  p.keep(B, true);
  assert.ok(p.byId(round));
  const on = (q: ProjectT) => [q.items().map((it) => it.clipId), q.kept(round), isTrimmed(clipOf(q, round))];
  const y = await nextDay(p, demo);
  assert.deepEqual(on(y.p), [[B], false, false], 'without the map');
  y.p.discard(E, true);
  assert.deepEqual(on((await nextDay(y.p, demo, { map: wall })).p), [[B], false, false], 'and with it again');
});

test('an edited round keeps its edit when the rough cut changes', async () => {
  const x = start(), p = await x.open(await newDemo(MATCH));
  p.keep(R, true);
  await editScreen(x);
  p.setTransition(p.items()[1].id, 'fade');
  assert.equal(p.clipEdited(R), true);
  p.trimClip(clipOf(p, R), 215, 253);
  assert.deepEqual([p.items().map(range), p.items()[1].transitionIn], [[[215, 223], [247, 253]], 'fade']);
  p.resetClip(clipOf(p, R));
  assert.deepEqual([p.items().map(range), p.items()[1].transitionIn], [[[217, 223], [247, 254]], 'fade']);
  // one of its parts is thrown out: that is an edit too, and it stays out when the clip is ticked anew
  p.setTransition(p.items()[1].id, 'cut');
  p.removeItem(p.items()[0].id);
  p.keep(R, false);
  p.keep(R, true);
  assert.deepEqual([p.items().map(range), p.clipEdited(R)], [[[247, 254]], true]);
});

test('in a recording of one\'s own the list starts with one\'s own clips, once', async () => {
  const own = async (slot: number) => { const demo = await newDemo(MATCH); Object.assign(demo.tl.info, { hltv: false, recorderSlot: slot }); return demo; };
  const demo = await own(3), x = start(), p = await x.open(demo);
  assert.deepEqual([x.app.state.highlightPlayer, listed(p)], [3, [FAST]]);
  x.app.set({ highlightPlayer: null });
  assert.equal(listed(p).length, 3);
  // one without a clip, and an HLTV demo, start with everybody
  const y = start();
  await y.open(await own(5));
  assert.equal(y.app.state.highlightPlayer, null);
  await y.open(await newDemo(MATCH));
  assert.equal(y.app.state.highlightPlayer, null);
});
