// Saved edits put on the clips that are found in the demo now, and written back (src/highlights/record.ts):
// clips that are not found or have other ids, records of every version, shorter copies of the demo,
// damaged values.  node test/edits-record.test.ts
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { addClip, addMarker, followRoughCut, isTrimmed, makeEffect, partsOf, splitItem, takeOff, trimClip } from '../src/highlights/edit.ts';
import { detectHighlights } from '../src/highlights/detect.ts';
import { makeSidecar, partFromSidecar, readSidecar, type DemoPart } from '../src/highlights/demoexport.ts';
import {
  checkProject, cloneClip, emptyRecord, emptyState, importClip, newerRecord, projectIsEmpty, readProject, relistTwins, rewrittenBy31, workIn, workSum, workText, writeProject,
  type ProjectState, type SavedProject,
} from '../src/highlights/record.ts';
import type { Highlight, HighlightEffect } from '../src/highlights/types.ts';
import { A, B, C, close, D, E, KILLS, timeline, type DemoSpec } from './edits-fixtures.ts';

after(close);

const tl = timeline();
const found = detectHighlights(tl);
const clip = (p: ProjectState, id: string): Highlight => p.all.find((h) => h.id === id)!;
const json = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const write = (p: ProjectState, detected: Highlight[] = found, demo = tl): SavedProject => json(writeProject(p, detected, 'match.dem', demo.info.endTime));
/** What a demo shows when it is opened again: `detected` is what the search finds this time. */
const again = (rec: SavedProject, detected: Highlight[] = found, demo = tl) => readProject(checkProject(json(rec))!, detected, demo);
const xray = (id: string, start: number, end: number): HighlightEffect => ({ id, type: 'xray', start, end, strength: 1, look: 'steady' });

/** A project with a bit of everything: A cut in two with transitions and a marker, B kept raw and
 *  trimmed, C with an edit that waits, D thrown away, a clip added by hand. */
function project(): ProjectState {
  const p = emptyState(found);
  const [first] = addClip(p.movie, clip(p, A));
  const second = splitItem(p.movie, first.id, 222)!;
  first.transitionIn = 'fade';
  second.transitionIn = 'whip';
  second.effects.push(makeEffect('fov', clip(p, A), 222.5, 225, tl), xray('x1', 223, 224));
  second.speed = { points: [{ id: 's1', time: 224, speed: 0.5, easeIn: 0.1, easeOut: 0.1 }], keepLength: true };
  addMarker(p.movie, second.id, 224);
  trimClip(clip(p, B), 246.123, 253.5, 0, tl.info.endTime);
  addClip(p.movie, clip(p, B));
  addClip(p.movie, clip(p, C));
  p.movie.items.at(-1)!.effects.push(xray('x2', 420, 422));
  p.drafts[C] = takeOff(p.movie, C);
  p.discarded.push(D);
  p.all.push({ ...cloneClip(clip(p, A)), id: 'manual:1', kind: 'manual', badges: ['Manual'], autoStart: 300.5, autoEnd: 310, start: 301, end: 309.25 });
  return again(write(p)).state;
}

test('a project comes back as it was saved, field by field', () => {
  const p = project();
  const { state, kept, hidden } = again(write(p));
  assert.deepEqual(state, p);
  assert.deepEqual([kept, hidden], [0, 0]);
  assert.deepEqual(write(state), write(p));
});

test('a piece that was cut out of a clip is one also while the clip is off the timeline', () => {
  const p = emptyState(found);
  const [one] = addClip(p.movie, clip(p, A)), two = splitItem(p.movie, one.id, 222)!;
  p.drafts[A] = takeOff(p.movie, A, takeOff(p.movie, A, [], two.id));
  assert.deepEqual(p.drafts[A].map((x) => [x.id, x.after]), [[one.id, undefined], [two.id, one.id]]);
  const { state } = again(write(p));
  assert.deepEqual(state, p);
  assert.deepEqual(again(write(again(write(p), []).state, [])).state, p, 'also after a day on which the clip was not found');
});

test('the marks of the file come back: something is still to be read, something is still to be looked at', () => {
  const p = project();
  p.unread = p.more = true;
  p.before = { seen: { 'C:\\demos\\match.dem': ['a-1', 'b-2'], '1.x:match.dem': ['c-3'] }, taken: 'a-1', listed: '0123456789' };
  const rec = write(p);
  assert.deepEqual([rec.unread, rec.more, rec.before], [true, true, p.before]);
  assert.deepEqual(again(rec).state, p);
  assert.deepEqual(['unread', 'more', 'before'].filter((k) => k in write(project())), []);
  assert.deepEqual(checkProject({ ...rec, before: { seen: { x: 'y', z: [1] }, taken: 5, listed: null } })!.before, { seen: { z: ['1'] } });
});

test('the record carries a copy of every found clip that has an edit, as it was found', () => {
  const rec = write(project());
  assert.deepEqual(rec.clips.map((h) => h.id), [A, B, C], 'on the timeline, trimmed, with an edit that waits; not the one thrown away');
  const b = rec.clips[1];
  assert.deepEqual([b.start, b.end], [b.autoStart, b.autoEnd]);
  assert.deepEqual(rec.trims[B], { start: 246.123, end: 253.5 });
});

test('a search that finds nothing takes nothing away: every clip with an edit is in the list as it was', () => {
  const p = project();
  const { state, kept } = again(write(p), []);
  assert.equal(kept, 3);
  assert.deepEqual(state.movie, p.movie);
  assert.deepEqual(state.drafts, p.drafts);
  assert.deepEqual(state.all.map((h) => h.id).sort(), [A, B, C, 'manual:1'].sort());
  assert.deepEqual(clip(state, B), clip(p, B), 'with its rough cut');
  // saved like that, and then the clips are found again: nothing happened
  assert.deepEqual(again(write(state, [])).state, p);
});

test('a clip that is in the list only because it had an edit stays there when the edit goes', () => {
  const p = again(write(project()), []).state;
  delete p.drafts[C];
  const back = again(write(p, []), []).state;
  assert.ok(clip(back, C));
  assert.equal(again(write(back, [])).state.all.filter((h) => h.id === C).length, 1, 'and is there once when it is found again');
});

test('clips with other ids and the same kills take the edits over, with their rough cuts', () => {
  const p = project();
  // the rounds are counted differently, and one clip has grown by a kill before it
  const other = found.map((h) => ({ ...cloneClip(h), id: h.id.replace(/^auto:(\d+):(\d+)/, (_, s: string, r: string) => `auto:${s}:${Number(r) + 1}`) }));
  const grown = other[0];
  grown.kills.unshift({ ...grown.kills[0], time: 214 });
  grown.id = 'auto:1:2:multi:214.00';
  grown.autoStart = grown.start = 211;
  const { state, kept, hidden } = again(write(p), other);
  assert.deepEqual([kept, hidden], [0, 0]);
  assert.equal(state.all.length, p.all.length, 'no clip is listed twice');
  assert.deepEqual(state.movie.items.map((it) => it.clipId), ['auto:1:2:multi:214.00', 'auto:1:2:multi:214.00', 'auto:2:2:special:250.52']);
  assert.deepEqual(state.movie.items.map(({ clipId: _, ...it }) => it), p.movie.items.map(({ clipId: _, ...it }) => it), 'the movie itself is the same');
  assert.deepEqual(state.movie.markers, p.movie.markers);
  assert.deepEqual(Object.keys(state.drafts), ['auto:7:3:multi:421.77']);
  assert.deepEqual(state.discarded, ['auto:1:3:special:430.30'], 'what was thrown away stays away');
  const h = clip(state, 'auto:1:2:multi:214.00');
  assert.deepEqual([h.start, h.end], [clip(p, A).start, clip(p, A).end], 'the clip has the range the edit was made on');
  // so a trim on the Clips screen still moves the movie
  trimClip(h, 215, h.end, 0, 900);
  followRoughCut(state.movie, h, clip(p, A).start, clip(p, A).end);
  assert.equal(state.movie.items[0].start, 215);
  const twice = again(write(state, other), other).state;
  assert.deepEqual(twice, state, 'and saved under the new ids it is found by them');
});

test('a clip with only some of the kills does not take an edit over: the clip stays as it was', () => {
  const p = project();
  const single: Highlight = { ...cloneClip(clip(p, A)), id: 'auto:1:1:special:220.04', kind: 'special', badges: ['Headshot'], kills: [clip(p, A).kills[0]] };
  const { state, kept } = again(write(p), [single, ...found.filter((h) => h.id !== A)]);
  assert.equal(kept, 1);
  assert.equal(state.movie.items[0].clipId, A);
  assert.equal(clip(state, A).kills.length, 2);
  assert.ok(clip(state, 'auto:1:1:special:220.04'), 'what the search finds now is listed too');
});

test('two edits do not move to the same clip, and the one with the most kills goes first', () => {
  const p = emptyState(found);
  const one = { ...cloneClip(clip(p, A)), id: 'auto:1:1:special:220.03', kind: 'special' as const, kills: [clip(p, A).kills[0]] };
  p.all.push(one);
  addClip(p.movie, one);
  addClip(p.movie, clip(p, A));
  const rec = write(p, [...found, one]);
  const now = [{ ...cloneClip(found[0]), id: 'auto:1:9:multi:220.04' }, ...found.slice(1)];
  const { state, kept } = again(rec, now);
  assert.deepEqual(state.movie.items.map((it) => it.clipId), ['auto:1:1:special:220.03', 'auto:1:9:multi:220.04']);
  assert.equal(kept, 1);
});

test('another range for the same clip does not separate it from its edit', () => {
  const p = emptyState(found);
  addClip(p.movie, clip(p, A));
  const wider = found.map((h) => (h.id === A ? { ...cloneClip(h), autoStart: 216, autoEnd: 228, start: 216, end: 228 } : h));
  const { state } = again(write(p), wider);
  assert.deepEqual([clip(state, A).start, clip(state, A).end], [217.037, 227.13], 'the rough cut is the range that was kept');
  assert.deepEqual([state.movie.items[0].start, state.movie.items[0].end], [217.037, 227.13]);
  // "Reset trim" takes the new range, and it stays that way
  const h = clip(state, A);
  h.start = h.autoStart; h.end = h.autoEnd;
  followRoughCut(state.movie, h, 217.037, 227.13);
  const next = again(write(state, wider), wider).state;
  assert.deepEqual([clip(next, A).start, next.movie.items[0].start, next.movie.items[0].end], [216, 216, 228]);
});

// ---------------------------------------------------------------- records of older versions

/** What 3.1 and older saved: no copies of the clips, and times that are not rounded. */
function old(version: number, over: Partial<SavedProject> = {}): unknown {
  return {
    version, fileName: 'match.dem', endTime: tl.info.endTime, trims: {}, manual: [], discarded: [], drafts: {},
    movie: { items: [{ id: 'it-1', clipId: A, start: found[0].kills[0].time - 3, end: found[0].kills[1].time + 2, effects: [], transitionIn: 'cut' }], markers: [] }, ...over,
  };
}

for (const version of [2, 3, 4, 5, 6]) {
  test(`a record of version ${version} is put on the found clips with everything in it`, () => {
    const before = [xray('x', 219, 221)] as unknown[];
    if (version === 2) before.push({ id: 'z', type: 'zoom', start: 221, end: 223, amount: 2, x: 0.5, y: 0.5, ease: 0.2 });
    if (version <= 3) before.push({ id: 's', type: 'speed', start: 222, end: 224, speed: 0.5, ramp: 0.1 });
    const raw = old(version, {
      trims: { [B]: { start: 246, end: 253.5 } }, discarded: [D],
      manual: [{ ...cloneClip(found[0]), id: 'manual:1', kind: 'manual', autoStart: 300, autoEnd: 310, start: 301, end: 309 }],
      drafts: { [C]: [{ start: 419, end: 425, effects: before as HighlightEffect[] }] },
      movie: { items: [{ id: 'it-1', clipId: A, start: 217.0371, end: 226.1301, effects: before as HighlightEffect[], transitionIn: 'fade' }], markers: [{ id: 'mk', itemId: 'it-1', time: 220 }] },
    });
    const { state, kept, hidden } = readProject(checkProject(raw)!, found, tl);
    assert.deepEqual([kept, hidden], [0, 0]);
    const [it] = state.movie.items;
    assert.deepEqual([it.id, it.clipId, it.start, it.end, it.transitionIn], ['it-1', A, 217.037, 226.13, 'fade']);
    assert.deepEqual(it.effects.map((e) => e.type), version === 2 ? ['xray', 'fov'] : ['xray']);
    assert.equal(!!it.speed, version <= 3);
    assert.deepEqual(state.movie.markers, [{ id: 'mk', itemId: 'it-1', time: 220 }]);
    assert.deepEqual([clip(state, B).start, clip(state, B).end], [246, 253.5]);
    assert.deepEqual([clip(state, 'manual:1').start, clip(state, 'manual:1').end], [301, 309]);
    assert.deepEqual([state.discarded, state.drafts[C].length, state.drafts[C][0].effects.length], [[D], 1, version === 2 ? 2 : 1]);
    assert.deepEqual(again(write(state)).state, state, 'and is one of today from then on');
  });
}

test('an older record whose clips are not found: they are made from the edits, with player and kills', () => {
  const raw = old(6, { trims: { [E]: { start: 638, end: 652 } }, drafts: { [B]: [{ start: 247, end: 252, effects: [xray('x', 248, 249)] }] } });
  const { state, kept } = readProject(checkProject(raw)!, [], tl);
  assert.equal(kept, 3);
  assert.deepEqual(state.movie.items.map((it) => [it.clipId, it.start, it.end]), [[A, 217.037, 226.13]]);
  const a = clip(state, A);
  assert.deepEqual([a.slot, a.playerName, a.round, a.badges, a.kills.map((k) => k.victim), a.start, a.end], [1, 'p1', 1, ['2K'], [6, 7], 217.037, 226.13]);
  assert.deepEqual([clip(state, E).badges, clip(state, E).kills.length], [['3K'], 3]);
  assert.deepEqual([clip(state, B).badges, clip(state, B).kills.length], [['Headshot'], 1]);
  const back = again(write(state, []), []).state;
  assert.deepEqual(back, state);
  assert.deepEqual(again(write(state, [])).state.movie, state.movie, 'found again later, the edits go back to the found clips');
});

test('an older record whose clips have other ids: the edits move over by the kills their ids and times tell', () => {
  const other = found.map((h) => ({ ...cloneClip(h), id: h.id.replace(':1:', ':4:').replace('multi', 'clutch') }));
  const { state, kept } = readProject(checkProject(old(6))!, other, tl);
  assert.equal(kept, 0);
  assert.equal(state.movie.items[0].clipId, other[0].id);
  assert.deepEqual([state.all.length, clip(state, other[0].id).start], [found.length, 217.037]);
});

test('a record of a later version is not read as one of today, but it can be shown', () => {
  const p = project();
  const newer = { ...write(p), version: 8, something: { new: true } };
  assert.equal(checkProject(newer), null);
  assert.deepEqual(readProject(newerRecord(newer), found, tl).state, p);
  assert.ok(projectIsEmpty(newerRecord({ version: 9, clips: 'of another shape', movie: 5 })));
});

// ---------------------------------------------------------------- a shorter copy of the demo

test('what lies past the end of a shorter copy of the demo is kept and comes back in its place', () => {
  const p = project();
  const e = addClip(p.movie, clip(p, E), null, 1)[0];
  e.effects.push(xray('x3', 640, 645));
  addMarker(p.movie, e.id, 641);
  const a = addClip(p.movie, clip(p, 'manual:1'))[0];
  p.drafts[E] = [{ id: 'it-w', start: 640, end: 650, effects: [], after: e.id }];
  const rec = write(p);
  // the first 305 seconds of it: E is gone, the clip added by hand ends in the middle
  const spec: DemoSpec = { end: 305.25 };
  const short = timeline(spec), few = detectHighlights(short);
  const { state, hidden } = again(rec, few, short);
  assert.equal(hidden, 2, 'the clips E and C');
  assert.deepEqual(state.movie.items.map((it) => it.id), rec.movie.items.map((it) => it.id).filter((id) => id !== e.id));
  assert.equal(state.movie.items.at(-1)!.end, 305.25);
  assert.equal(clip(state, 'manual:1').end, 305.25);
  // saved there and opened with the whole demo: everything as before
  const saved = write(state, few, short);
  assert.deepEqual(again(saved).state, again(rec).state);
  assert.deepEqual(saved.movie.items.map((it) => it.id), rec.movie.items.map((it) => it.id), 'in the same order');
  // an edge that was moved in the short copy is the new one
  state.movie.items.at(-1)!.end = 304;
  assert.equal(write(state, few, short).movie.items.find((it) => it.id === a.id)!.end, 304);
});

test('the pieces that wait with a clip keep their order when some of them lie past the end of a shorter copy', () => {
  const piece = (id: string, start: number, more: object = {}) => ({ id, start, end: start + 1, effects: [], ...more });
  const p = emptyState(found);
  p.drafts[A] = [piece('late', 225), piece('early', 218), piece('later', 224, { after: 'early' }), piece('middle', 220), piece('last', 223)];
  const short = timeline({ end: 222 }), few = detectHighlights(short);
  const { state } = again(write(p), few, short);
  assert.deepEqual(state.drafts[A].map((x) => x.id), ['early', 'middle']);
  assert.deepEqual(again(write(state, few, short)).state.drafts, again(write(p)).state.drafts);
});

// ---------------------------------------------------------------- damaged values

test('a bad value costs what it is part of, never the rest', () => {
  const rec = write(project()) as unknown as { movie: { items: Record<string, unknown>[]; markers: unknown[] }; drafts: Record<string, unknown>; manual: unknown[]; clips: unknown[]; trims: Record<string, unknown> };
  const key = { id: 'k1', time: 223, origin: [1, 2, 3], angles: [0, 0, 0], fov: 90 };
  const it = rec.movie.items[1];
  it.effects = [
    null, 7, { type: 'xray' }, xray('ok', 223, 224), { id: 'n', type: 'spin', start: 1, end: 2 },
    // a camera in first person with leftover keys of a path, one of them bad, or no list at all
    { id: 'pov', type: 'camera', mode: 'pov', slot: 1, start: 223, end: 224, keys: [key, null, { id: 'k2' }] },
    { id: 'pov2', type: 'camera', mode: 'victim', slot: 6, start: 223, end: 224, keys: {} },
    { id: 'path', type: 'camera', mode: 'path', slot: 1, start: 223, end: 224, keys: [{ ...key, id: 'k0', time: 224 }, {}, key] },
    { id: 'path2', type: 'camera', mode: 'path', slot: 1, start: 223, end: 224, keys: [{}] },
    { id: 'orbit', type: 'camera', mode: 'orbit', slot: 1, start: 223, end: 224, keys: 'x' },
  ];
  it.speed = { points: [null, { id: 'p', time: 'x' }, { id: 'q', time: 223, speed: 0.5 }] };
  rec.movie.items.splice(1, 0, null as never, 'x' as never, { id: 'bad', clipId: A, start: 'x', end: 5 }, { clipId: A, start: 219, end: 221, effects: 'x' });
  rec.movie.markers.push(null, { id: 5 }, { id: 'm', itemId: 'nobody', time: 1 });
  rec.drafts.x = 'x';
  (rec.drafts[C] as unknown[]).push(null, { start: 1 });
  rec.manual.push(null, { id: 'manual:2' }, 'x');
  rec.clips.push(null, {}, 'x');
  rec.trims[C] = null;
  rec.trims[D] = { start: 'a', end: 2 };
  const { state } = again(rec as unknown as SavedProject);
  const items = state.movie.items;
  assert.deepEqual(items.map((x) => x.start), [217.037, 219, 222, 246.123]);
  assert.deepEqual(items[2].effects.map((e) => e.id), ['ok', 'pov', 'pov2', 'path', 'orbit']);
  const camera = (id: string) => items[2].effects.find((e) => e.id === id) as Extract<HighlightEffect, { type: 'camera' }>;
  assert.deepEqual(camera('pov').keys, [key], 'the bad key is gone, the effect and its good key stay');
  assert.ok(!('keys' in camera('pov2')) && !('keys' in camera('orbit')));
  assert.deepEqual(camera('path').keys!.map((k) => k.time), [223, 224]);
  assert.deepEqual(items[2].speed!.points.map((x) => x.id), ['q']);
  assert.deepEqual([state.movie.markers.length, state.drafts[C].length, state.all.length], [1, 1, found.length + 1]);
  assert.doesNotThrow(() => write(state));
});

test('random damage never throws and never takes an item that was not damaged', () => {
  let seed = 11;
  const rnd = () => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const junk = [null, undefined, NaN, -1, 1e9, '', 'x', [], {}, [null], [{}], true];
  const rec = write(project());
  for (let n = 0; n < 3000; n++) {
    const bad = json(rec) as unknown as Record<string, unknown>;
    // walk to a random place and put junk there
    let at: Record<string, unknown> = bad, item: unknown = null;
    for (let depth = 0; depth < 9; depth++) {
      const keys = Object.keys(at).filter((k) => !(depth === 0 && (k === 'version' || k === 'fileName')));
      const k = keys[Math.floor(rnd() * keys.length)];
      if (k === undefined) break;
      const next = at[k];
      if (at === (bad.movie as { items: unknown }).items) item = (next as { id: string }).id;
      if (!next || typeof next !== 'object' || rnd() < 0.15) { at[k] = junk[Math.floor(rnd() * junk.length)]; break; }
      at = next as Record<string, unknown>;
    }
    const project = checkProject(bad);
    assert.ok(project);
    const { state } = readProject(project, found, tl);
    writeProject(state, found, 'match.dem', 900);
    // (unless the whole list was replaced)
    const list = (bad.movie as { items?: unknown } | null)?.items;
    if (Array.isArray(list) && list.length === rec.movie.items.length) for (const it of rec.movie.items) if (it.id !== item) assert.ok(state.movie.items.some((x) => x.id === it.id), `${it.id} after damage ${n}`);
  }
});

// ---------------------------------------------------------------- the edits next to a demo file

function sidecar(kills = [KILLS[0], KILLS[1]]) {
  const h: Highlight = { ...cloneClip(found[0]), id: 'auto:1:9:multi:1220.04', kills: kills.map((k) => ({ time: k.t, victim: k.dies, weapon: 'ak47', headshot: false, tags: [] })) };
  const s = makeSidecar({ clip: h, items: [{ start: 217.037, end: 226.13, effects: [xray('x', 219, 222)] }] }, 'source.dem', { start: 217, end: 227, hasCuts: false }, 0);
  return partFromSidecar(readSidecar(json(s))!, 0, tl.info.endTime);
}

test('an imported clip stands for the found one of the same kills, also after saving, and until it is removed', () => {
  const p = emptyState(found);
  const h = importClip(p, sidecar(), 'sum');
  assert.deepEqual(p.sidecar, { checksum: 'sum' });
  assert.equal(clip(p, A), undefined);
  assert.equal(p.drafts[h.id].length, 1);
  const { state } = again(write(p));
  assert.deepEqual(state, p);
  // the search names it differently the next time: still not listed twice
  const other = found.map((x) => ({ ...cloneClip(x), id: x.id.replace(':1:', ':2:') }));
  assert.equal(again(write(p), other).state.all.length, found.length);
  state.all = state.all.filter((x) => x.id !== h.id);
  delete state.drafts[h.id];
  relistTwins(state, h, found);
  assert.ok(clip(state, A), 'the found clip is back');
  const next = again(write(state)).state;
  assert.deepEqual(next, state, 'and the removed one stays away');
});

test('an imported clip takes the place of an edited one on the timeline', () => {
  const p = project();
  const h = importClip(p, sidecar(), 'sum');
  assert.deepEqual(p.movie.items.map((it) => it.clipId), [h.id, B]);
  assert.equal(p.movie.items[0].effects[0].id, 'x');
  assert.equal(p.movie.markers.length, 0);
  assert.deepEqual(again(write(p)).state, p);
  // a newer file for the same clip replaces the first
  const twice = importClip(p, sidecar(), 'sum2');
  assert.deepEqual([p.all.filter((x) => x.id === twice.id).length, p.sidecar], [1, { checksum: 'sum2' }]);
});

test('a clip without a kill stands for the found one of the same kind, player and moment, and for no other', () => {
  const kills = [{ t: 206, by: 6, dies: 2 }, { t: 207, by: 6, dies: 3 }, { t: 208, by: 6, dies: 4 }, { t: 209, by: 6, dies: 5 }];
  // the same again in the next round
  const demo = timeline({ kills: [...kills, ...kills.map((k) => ({ ...k, t: k.t + 200 }))] });
  const all = detectHighlights(demo), clutches = all.filter((h) => h.kind === 'clutch');
  assert.deepEqual(clutches.map((h) => [h.slot, h.kills.length, h.start, h.end]), [[1, 0, 206, 323], [1, 0, 406, 523]]);
  const file = (over: Partial<Highlight>, own: Partial<Highlight> = {}): DemoPart => {
    const h = { ...cloneClip(clutches[0]), id: 'auto:1:6:clutch:1209.00', ...own, ...over };
    return partFromSidecar(readSidecar(json(makeSidecar({ clip: h, items: [{ start: h.start, end: h.end, effects: [] }] }, 'source.dem', { start: h.start, end: h.end, hasCuts: false }, 0)))!, 0, 900);
  };
  const gone = (part: DemoPart): string[] => {
    const p = emptyState(all);
    importClip(p, part, 'sum');
    const next = again(write(p, all, demo), all, demo).state;
    assert.deepEqual(next, p);
    return all.filter((h) => !p.all.some((x) => x.id === h.id)).map((h) => h.id);
  };
  const both = [clutches[0].id, 'auto:1:1:round:209.00'];
  assert.deepEqual(gone(file({})), both, 'the clutch, and its round without the waiting');
  assert.deepEqual(gone(file({ start: 300, end: 322 })), both, 'also when only its end was exported');
  assert.deepEqual(gone(file({ id: 'manual:import:auto:1:6:clutch:1209.00' })), both, 'also when it was imported and exported once more');
  assert.deepEqual(gone(file({ start: 330, end: 380 })), [], 'another part of the demo');
  assert.deepEqual(gone(file({ slot: 2 })), [], 'another player');
  assert.deepEqual(gone(file({ id: 'auto:1:6:multi:1209.00' })), [], 'another kind of clip');
  assert.deepEqual(gone(file({ id: 'manual:abc', start: 210, end: 220 })), [], 'a clip that was added by hand');
});

test('the range of an imported clip is in whole thousandths, also when it comes from 3.1', () => {
  const end = 226.31469726562;
  const demo = timeline({ end });
  const h: Highlight = { ...cloneClip(found[0]), id: 'auto:1:9:multi:1220.04', end: 226.4 };
  const part = partFromSidecar(readSidecar(json(makeSidecar({ clip: h, items: [{ start: 217.0371, end: 226.4, effects: [] }] }, 'source.dem', { start: 217, end: 227, hasCuts: false }, 0)))!, 0, end);
  assert.deepEqual([part.clip.autoEnd, part.clip.end, part.items[0]], [226.315, 226.315, { start: 217.037, end: 226.315, effects: [] }]);
  const p = emptyState(detectHighlights(demo));
  const { id } = importClip(p, part, 'sum');
  const rec = write(p, detectHighlights(demo), demo);
  Object.assign(rec.manual[0], { autoEnd: end, end });
  const { state } = again(rec, detectHighlights(demo), demo);
  assert.deepEqual([clip(state, id).autoEnd, isTrimmed(clip(state, id))], [226.315, false]);
});

test('a found clip that two imported ones stand for is listed again when both are removed', () => {
  const p = emptyState(found);
  const one = importClip(p, sidecar([KILLS[0]]), 'sum'), part = sidecar([KILLS[1]]);
  const two = importClip(p, { ...part, clip: { ...part.clip, id: 'manual:import:auto:1:9:special:1224.13' } }, 'sum2');
  const remove = (h: Highlight) => { p.all = p.all.filter((x) => x.id !== h.id); delete p.drafts[h.id]; relistTwins(p, h, found); };
  remove(two);
  assert.deepEqual([!!clip(p, A), !!clip(p, one.id)], [false, true]);
  assert.deepEqual(again(write(p)).state, p);
  remove(one);
  assert.ok(clip(p, A));
  assert.deepEqual(again(write(p)).state, p);
});

test('a found clip with an edit of its own is not hidden behind an imported one', () => {
  const p = emptyState(found);
  importClip(p, sidecar(), 'sum');
  const rec = write(p);
  rec.trims[A] = { start: 218, end: 225 };
  assert.deepEqual([clip(again(rec).state, A).start, clip(again(rec).state, A).end], [218, 225]);
});

// ---------------------------------------------------------------- the same work or not

/** The record of project() in the way 3.1 writes it: other ids, times that are not rounded, no copies of the clips. */
function as31(): SavedProject {
  const rec = write(project());
  let n = 0;
  const names = new Map<string, string>();
  const other = JSON.parse(JSON.stringify(rec), (k, v: unknown) => {
    if (k !== 'id' && k !== 'itemId') return v;
    const id = String(v);
    if (/^(auto|manual):/.test(id)) return id;
    if (!names.has(id)) names.set(id, `other-${++n}`);
    return names.get(id);
  }) as SavedProject & { version: number };
  Object.assign(other, { version: 6, clips: undefined, demo: undefined, savedAt: undefined, before: undefined });
  other.movie.items[0].start += 0.0004;
  // it did not round the range a clip was found with, so one that was dragged back is a trim there, and a raw piece may wait
  other.trims[A] = { start: 217.037, end: 226.1301 };
  other.trims[E] = { start: 637.8999, end: 651.4 };
  other.drafts[E] = [{ start: 637.9, end: 651.4, effects: [] }];
  for (const l of Object.values(other.drafts)) for (const p of l) { delete p.id; delete p.markers; }
  other.discarded.push(D);
  return checkProject(other)!;
}

test('the same work is the same text, whichever version wrote it down', () => {
  const rec = write(project()), text = workText(rec, found);
  assert.equal(workText(as31(), found), text);
  assert.equal(workSum(as31(), found), workSum(rec, found));
  // what a record says about itself is no work, nor is the order of its fields
  const back = { ...rec, savedAt: '2026-01-01T00:00:00.000Z', savedBy: '9', fileName: 'x.dem', endTime: 1, sidecar: { checksum: 'x' }, unread: true, more: true, convertedFrom: 1, before: { seen: { x: ['y'] } } };
  assert.equal(workText(checkProject(Object.fromEntries(Object.entries(back).reverse()))!, found), text);
  // a project that was opened and saved
  assert.equal(workText(write(again(rec).state), found), text);
});

test('every edit makes another text', () => {
  const rec = write(project()), texts = new Map([[workText(rec, found), 'nothing']]);
  const changes: Record<string, (r: SavedProject) => void> = {
    'a piece less': (r) => { r.movie.items.pop(); },
    'other order': (r) => { r.movie.items.reverse(); },
    'a start': (r) => { r.movie.items[0].start += 0.01; },
    'an end': (r) => { r.movie.items[1].end -= 0.01; },
    'a transition': (r) => { r.movie.items[1].transitionIn = 'zoom'; },
    'an effect less': (r) => { r.movie.items[1].effects.pop(); },
    'an effect moved': (r) => { r.movie.items[1].effects[1].end = 224.5; },
    'a setting of an effect': (r) => { (r.movie.items[1].effects[1] as { strength: number }).strength = 0.5; },
    'a key': (r) => { (r.movie.items[1].effects[0] as { keys: { fov: number }[] }).keys[0].fov = 33; },
    'a speed': (r) => { r.movie.items[1].speed!.points[0].speed = 0.25; },
    'the length kept or not': (r) => { r.movie.items[1].speed!.keepLength = false; },
    'no speed': (r) => { delete r.movie.items[1].speed; },
    'a marker less': (r) => { r.movie.markers = []; },
    'a marker moved': (r) => { r.movie.markers[0].time += 0.1; },
    'a trim': (r) => { r.trims[B].start -= 0.1; },
    'a trim less': (r) => { delete r.trims[B]; },
    'a trim more': (r) => { r.trims[E] = { start: 640, end: 645 }; },
    'a clip of one\'s own less': (r) => { r.manual = []; },
    'a clip of one\'s own trimmed': (r) => { r.manual[0].end -= 1; },
    'a clip thrown away': (r) => { r.discarded.push(E); },
    'a clip brought back': (r) => { r.discarded = []; },
    'an edit that waits less': (r) => { delete r.drafts[C]; },
    'an edit that waits changed': (r) => { r.drafts[C][0].effects = []; r.drafts[C][0].end -= 2; },
    'a piece cut out for good': (r) => { r.drafts[C][0].after = ''; },
  };
  for (const [what, change] of Object.entries(changes)) {
    const other = json(rec);
    change(other);
    const text = workText(checkProject(other)!, found);
    assert.equal(texts.get(text), undefined, `${what} is the same as ${texts.get(text)}`);
    texts.set(text, what);
  }
});

test('a record that 3.1 opened and wrote again: what is on clips it does not find is gone', () => {
  const rec = write(project()), few = found.filter((h) => h.id !== A && h.id !== C);
  const { movie, trims, drafts, discarded, manual } = rewrittenBy31({ ...rec, trims: { ...rec.trims, [A]: { start: 1, end: 9 } } }, few, tl);
  assert.deepEqual([movie.items.map((it) => it.clipId), movie.markers, Object.keys(trims), drafts, discarded, manual.length], [[B], [], [B], {}, [D], 1]);
  assert.equal(workText(rewrittenBy31(rec, found, tl), found), workText(rec, found), 'all found: the same work');
  // an edit does not wait there for a clip that is in the movie
  assert.deepEqual(rewrittenBy31({ ...rec, drafts: { [A]: [{ start: 218, end: 219, effects: [] }] } }, found, tl).drafts, {});
});

test('damaged records can be compared', () => {
  const junk = [null, undefined, 'x', -1, [], {}, [null], [{}], NaN];
  const rec = write(project()) as unknown as Record<string, unknown>;
  for (const field of ['trims', 'manual', 'discarded', 'movie', 'drafts', 'clips', 'before', 'sidecar']) {
    for (const bad of junk) {
      const p = checkProject({ ...rec, [field]: bad })!;
      assert.ok(workText(p, found).length > 10 && workText(rewrittenBy31(p, found, tl), found).length > 10, `${field}: ${JSON.stringify(bad)}`);
    }
  }
  const p = checkProject({ ...rec, movie: { items: [null, 5, { clipId: A }, { start: 'x', effects: [null, { type: 'fov' }] }], markers: [null, 4] }, drafts: { [A]: [null, 7, { after: 1 }] }, manual: [null, {}], trims: { [B]: null } })!;
  assert.ok(workText(p, found) && workText(rewrittenBy31(p, found, tl), found));
});

test('more work counts for more', () => {
  const p = project(), rec = write(p);
  const less = json(rec);
  less.movie.items.pop();
  assert.ok(workIn(rec) > workIn(less) && workIn(less) > workIn(emptyRecord('x', 1)));
  assert.equal(workIn(emptyRecord('x', 1)), 0);
});

// ---------------------------------------------------------------- whole rounds (since 3.5)

/** Player 1 has a kill at 220, 250 and 251 in the first round, player 3 one that is far from his others. */
const ROUND: DemoSpec = { kills: [{ t: 220, by: 1, dies: 6, hs: true }, { t: 250, by: 1, dies: 7 }, { t: 251, by: 1, dies: 8 }, { t: 640, by: 3, dies: 9, hs: true }, { t: 680, by: 3, dies: 10 }] };
const R = 'auto:1:1:round:220.00', IN = 'auto:1:1:multi:250.00';

test('a round is saved with its parts and with the choice to see the waiting', () => {
  const demo = timeline(ROUND), all = detectHighlights(demo), p = emptyState(all), h = clip(p, R);
  assert.deepEqual([h.badges, h.waits], [['3K'], [{ start: 223, end: 247 }]]);
  addClip(p.movie, h);
  let rec = write(p, all, demo);
  assert.deepEqual([rec.movie.items.map((it) => [it.start, it.end]), rec.trims, rec.clips.map((c) => [c.id, c.waits, 'whole' in c])], [[[217, 223], [247, 254]], {}, [[R, h.waits, false]]]);
  assert.deepEqual(again(rec, all, demo).state, p);
  h.whole = true;
  rec = write(p, all, demo);
  assert.deepEqual([rec.version, rec.trims, rec.clips.map((c) => 'whole' in c)], [7, { [R]: { start: 217, end: 254, whole: true } }, [false]]);
  assert.deepEqual(again(rec, all, demo).state, p);
  // a trim of it, with and without the waiting
  trimClip(h, 210, 253, 0, 900);
  assert.deepEqual(again(write(p, all, demo), all, demo).state, p);
  delete h.whole;
  assert.deepEqual([write(p, all, demo).trims, again(write(p, all, demo), all, demo).state], [{ [R]: { start: 210, end: 253 } }, p]);
});

test('a round that the search does not find any more is kept with its parts', () => {
  const demo = timeline(ROUND), all = detectHighlights(demo), p = emptyState(all);
  addClip(p.movie, clip(p, R));
  const rec = write(p, all, demo), r = again(rec, [], demo);
  assert.deepEqual([r.kept, r.state.all.map((h) => [h.id, h.waits])], [1, [[R, [{ start: 223, end: 247 }]]]]);
  assert.deepEqual(r.state.movie, p.movie);
});

test('edits on a clip of a round stay on that clip, with the round found or not', () => {
  const demo = timeline(ROUND), all = detectHighlights(demo), before = all.filter((h) => h.kind !== 'round');
  const p = emptyState(before);
  addClip(p.movie, clip(p, IN));
  p.movie.items[0].effects.push(xray('x', 249, 250));
  p.discarded.push('auto:3:3:special:640.00');
  const rec = write(p, before, demo), now = again(rec, all, demo);
  assert.deepEqual([now.kept, now.hidden, now.state.movie, now.state.discarded], [0, 0, p.movie, p.discarded]);
  assert.ok(now.state.all.some((h) => h.id === R));
  // what 3.4 has saved is the same work now: nothing is written anew, and nothing counts as changed there
  assert.equal(workSum(rec, all), workSum(rec, before));
  assert.equal(workSum(write(now.state, all, demo), all), workSum(rec, before));
});

test('an edit on a round keeps the parts it was made on, wherever a later search puts them', () => {
  const demo = timeline(ROUND), all = detectHighlights(demo), p = emptyState(all);
  addClip(p.movie, clip(p, R));
  const rec = write(p, all, demo), later = (waits: Highlight['waits']) => all.map((h) => (h.id === R ? { ...h, waits } : h));
  for (const waits of [[{ start: 224, end: 246 }], undefined]) {
    const { state } = again(rec, later(waits), demo);
    assert.deepEqual([clip(state, R).waits, state.movie.items.map((it) => [it.start, it.end])], [[{ start: 223, end: 247 }], [[217, 223], [247, 254]]]);
  }
  // the demo was still being recorded when he was ticked: he got one more kill in that round
  const more = timeline({ kills: [...ROUND.kills!, { t: 290, by: 1, dies: 9 }] }), found = detectHighlights(more), { state } = again(rec, found, more), h = clip(state, R);
  assert.deepEqual([h.waits, h.autoEnd, partsOf(h).length, partsOf({ ...h, end: h.autoEnd }).length], [[{ start: 223, end: 247 }, { start: 254, end: 287 }], 293, 2, 3]);
  // without an edit it is as it is found
  assert.deepEqual(clip(again(write(emptyState(all), all, demo), later([{ start: 224, end: 246 }]), demo).state, R).waits, [{ start: 224, end: 246 }]);
});

test('showing the waiting of an imported round is work too', () => {
  const demo = timeline(ROUND), all = detectHighlights(demo), p = emptyState(all), h = cloneClip(clip(p, R));
  p.all.push({ ...h, id: `manual:import:${R}`, kind: 'manual' });
  const raw = workSum(write(p, all, demo), all);
  p.all.at(-1)!.whole = true;
  assert.notEqual(workSum(write(p, all, demo), all), raw);
});

test('showing the waiting is work, and versions before 3.2 lose what is on a round', () => {
  const demo = timeline(ROUND), all = detectHighlights(demo), p = emptyState(all), raw = write(p, all, demo);
  clip(p, R).whole = true;
  const rec = write(p, all, demo);
  assert.notEqual(workSum(rec, all), workSum(raw, all));
  assert.ok(workIn(rec) > workIn(raw));
  addClip(p.movie, clip(p, IN));
  addClip(p.movie, clip(p, R));
  const by31 = rewrittenBy31(write(p, all, demo), all, demo);
  assert.deepEqual([by31.movie.items.map((it) => it.clipId), by31.trims], [[IN], {}]);
});

test('the file of a clip that lies in a round does not take the round out of the list', () => {
  const demo = timeline(ROUND), all = detectHighlights(demo);
  const file = (id: string): DemoPart => {
    const h = cloneClip(all.find((x) => x.id === id)!), items = [{ start: h.start, end: h.end, effects: [] }];
    return partFromSidecar(readSidecar(json(makeSidecar({ clip: h, items }, 'source.dem', { start: h.start, end: h.end, hasCuts: false }, 0)))!, 0, 900);
  };
  const left = (id: string): string[] => { const p = emptyState(all); importClip(p, file(id), 'sum'); return p.all.filter((h) => h.slot === 1).map((h) => h.id); };
  assert.deepEqual(left(IN), [R, 'auto:1:1:special:220.00', `manual:import:${IN}`]);
  assert.deepEqual(left(R), [`manual:import:${R}`], 'the one of the whole round stands for all of it');
});
