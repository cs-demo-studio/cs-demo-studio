// Random edits through the project's own methods, with saving and opening in between: the project that
// is opened again is the one that was saved, field by field, also after a day on which the search found
// nothing or only a shorter copy of the demo was there, and undo and redo go through the same states.
//   node test/edits-random.test.ts [sequences] [seed]
import { BUILDUP_PARTS } from '../src/highlights/buildup.ts';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import type { DemoTimeline } from '../src/contract/types.ts';
import { addCamera, cameraLength, cameraNow, CAMERAS, copyCamera, lengthChange, nudgeCamera, putCamera, removeCamera, setCamera } from '../src/edit/cameras.ts';
import { killsIn } from '../src/edit/rows.ts';
import { againItem, angleCamera, angleSpan } from '../src/edit/shots.ts';
import { cameraKey } from '../src/highlights/edit.ts';
import { setPointEase, setPointSpeed } from '../src/highlights/speedline.ts';
import { TRANSITION_ORDER, type EffectKey } from '../src/highlights/types.ts';
import { close, edits, KILLS, newDemo, nextDay, start, timeline, wait, type Demo, type Program, type ProjectT } from './edits-fixtures.ts';

after(close);

const SEQUENCES = Number(process.argv[2] ?? 300);
const SEED = Number(process.argv[3] ?? 1);
/** Sequences that run side by side. */
const LANES = 12;

/** A demo with more clips than the usual one. */
const spec = { kills: [...KILLS, { t: 260.111, by: 4, dies: 9, hs: true }, { t: 268.9, by: 4, dies: 10 }, { t: 455.123, by: 5, dies: 10, hs: true }, { t: 690.777, by: 5, dies: 7, hs: true }] };

function randomizer(seed: number) {
  let s = seed * 7919 + 17;
  const rnd = () => { s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff; return s / 0x7fffffff; };
  return { rnd, pick: <T>(a: readonly T[]): T => a[Math.floor(rnd() * a.length)], chance: (p: number) => rnd() < p };
}
type Random = ReturnType<typeof randomizer>;

/** One random edit. Returns what it was, for the message when something differs. */
async function step({ app, p }: Program, { rnd, pick, chance }: Random): Promise<string> {
  if (chance(0.85)) { app.set({ screen: 'edit' }); app.pause(); } else app.set({ screen: 'clips' });
  await wait(0);
  const len = p.movieLength();
  p.seekOut(rnd() * len);
  const it = p.items().length ? pick(p.items()) : null;
  if (it && chance(0.6)) p.sel = { kind: 'item', id: it.id };
  const a = rnd() * len;
  p.range = chance(0.3) && len > 1 ? { a, b: Math.min(len, a + rnd() * 5) } : { a: null, b: null };
  const e = it?.effects.length ? pick(it.effects) : null;
  const keys: EffectKey[] = e && 'keys' in e && e.keys ? e.keys : [];
  const k = keys.length ? pick(keys) : null;
  const pt = it?.speed?.points.length ? pick(it.speed.points) : null;
  const h = p.all().length ? pick(p.all()) : null;
  const speed = (change: Parameters<ProjectT['speedEditStep']>[1]) => { const ed = it && p.speedEditStart(it.id); if (ed) p.speedEditStep(ed, change); };
  const acts: Record<string, () => unknown> = {
    keep: () => h && p.keep(h.id),
    keepRange: () => { const { list } = p.visible(); if (list.length) p.keepRange(pick(list).id, pick(list).id); },
    discard: () => h && p.discard(h.id, !p.isDiscarded(h.id)),
    trimClip: () => h && p.trimClip(h, h.start + (rnd() - 0.5) * 4, h.end + (rnd() - 0.5) * 4),
    resetClip: () => h && p.resetClip(h),
    addManual: () => { const from = rnd() * 885; p.addManual(from, from + 0.2 + rnd() * 12); },
    removeManual: () => { const m = p.all().filter((x) => x.kind === 'manual'); if (m.length) p.removeManual(pick(m).id); },
    split: () => p.splitAtPlayhead(),
    trimItem: () => it && p.trimItem(it.id, pick(['start', 'end']), it.start + rnd() * 12 - 2),
    trimToPlayhead: () => p.trimToPlayhead(pick(['start', 'end'])),
    moveItem: () => it && p.moveItem(it.id, Math.floor(rnd() * p.items().length)),
    transition: () => it && p.setTransition(it.id, pick(TRANSITION_ORDER)),
    removeItem: () => it && p.removeItem(it.id),
    startOver: () => it && chance(0.4) && p.startOver(it.clipId),
    addEffect: () => p.addEffect(pick(['xray', 'fov', 'hud', 'camera', 'blur', 'focus'])),
    newCamera: () => addCamera(p, true, pick([0, 0, 1, 3])),
    cameraLength: () => {
      const c = cameraNow(p, it), l = c && cameraLength(p, c), change = c && lengthChange(p, c);
      // (the playhead of the movie is only there on the Edit screen)
      if (!c || !l || !change || app.state.screen !== 'edit') return;
      // (to somewhere else first, as a slider that is dragged)
      const want = l.min + rnd() * (l.max - l.min);
      change(rnd() * 30); change(want, chance(0.3));
      const now = cameraLength(p, cameraNow(p, p.item(c.item.id))!);
      assert.ok(now, 'the camera is still there, and the playhead in it');
      // (a pause is in it or not, and a rest shorter than a sixth of a second of the demo goes to the camera)
      const still = (p.item(c.item.id)?.speed?.holds ?? []).reduce((n, x) => n + x.seconds, 0);
      assert.ok(Math.abs(now.now - want) < 1.6 + still, `${now.now} s long, ${want} s were asked`);
    },
    alive: () => p.addEffect('alive'),
    pause: () => it && p.addHold(chance(0.5) ? { kind: 'situation' } : undefined, { item: it, demo: it.start + rnd() * (it.end - it.start) }),
    lastPause: () => it && p.addHold({ kind: 'result' }, { item: it, demo: it.end }),
    movePause: () => { const q = it?.speed?.holds?.length ? pick(it.speed.holds) : null; if (it && q) p.changeHold(it.id, q.id, chance(0.5) ? { time: q.time + (rnd() - 0.5) * 2 } : { seconds: 1 + rnd() * 5 }); },
    removePause: () => { const q = it?.speed?.holds?.length ? pick(it.speed.holds) : null; if (it && q && chance(0.3)) p.removeHold(it.id, q.id); },
    buildup: () => it && p.addBuildup(it.clipId),
    tickAll: () => it && chance(0.5) && p.fillBuildup(it.clipId),
    buildupPart: () => it && p.setBuildupPart(it.clipId, pick(BUILDUP_PARTS), chance(0.5)),
    buildupOff: () => it && p.takeOffBuildup(it.clipId),
    copyBuildup: () => it && chance(0.5) && p.copyBuildup(it.clipId),
    setCamera: () => setCamera(p, app.timeline as DemoTimeline, pick(CAMERAS), it && chance(0.3) ? { item: it, slot: 1 + Math.floor(rnd() * 8) } : {}),
    removeCamera: () => removeCamera(p, chance(0.5) ? it : null),
    nudgeCamera: () => { nudgeCamera(p, (rnd() - 0.5) * 2, it); },
    copyCamera: () => { const c = cameraNow(p, it); if (c) copyCamera(p, c, p.items()); },
    angle: () => {
      const clip = p.clipOf(it), kills = clip && it ? killsIn(clip, it) : [], n = Math.floor(rnd() * kills.length), kind = pick(['fly-in', 'enemy', 'fly-out'] as const);
      const s = it ? angleSpan(kind, kills, n, it) : null;
      if (it && clip && s) putCamera(p, it, angleCamera(kind, kills[n], clip.slot, s, p.world));
    },
    again: () => {
      const clip = p.clipOf(it), kills = clip && it ? killsIn(clip, it) : [];
      if (it && clip && kills.length) p.addAfter(it.id, againItem(it, clip, pick(kills), p.limits(), { mode: pick(['victim', 'follow', 'orbit'] as const) }, pick([1, 0.5])));
    },
    moveToPath: () => it && e && p.moveToPath(it.id, e.id),
    removeEffect: () => it && e && chance(0.4) && p.removeEffect(it.id, e.id),
    cameraKey: () => { p.setFly(true); p.setFlyPose({ origin: [rnd() * 500, rnd() * 500, 64], angles: [rnd() * 20, rnd() * 360, 0], fov: 30 + rnd() * 90 }); p.addCameraKey(); p.setFly(false); },
    fovKey: () => p.addFovKey(),
    focusKey: () => p.addFocusKey(),
    keyFov: () => { if (k && 'fov' in k) { k.fov = Math.round(20 + rnd() * 100); p.changed(); } },
    keyTime: () => it && e && k && p.moveKeyTime(it.id, e.id, k.id, k.time + (rnd() - 0.5) * 3),
    keyPlace: () => it && e && k && p.setKeyOrigin(it.id, e.id, k.id, [rnd() * 100, 0, rnd() * 100]),
    keyFocus: () => { if (k && 'strength' in k) { Object.assign(k, { slot: Math.floor(rnd() * 8), distance: Math.round(16 + rnd() * 900), strength: Math.round(rnd() * 100) / 100 }); p.changed(); } },
    removeKey: () => it && e && k && p.removeKey(it.id, e.id, k.id),
    shutter: () => { if (e?.type === 'blur') { e.shutter = Math.round(rnd() * 100) / 100; p.changed(); } },
    speedPoint: () => p.addSpeedPoint(),
    speedValue: () => pt && speed((l) => (setPointSpeed(l, pt.id, 0.1 + rnd() * 3) ? [pt.id] : null)),
    speedEase: () => pt && speed((l) => (setPointEase(l, pt.id, pick(['in', 'out']), rnd()) ? [pt.id] : null)),
    removeSpeedPoint: () => it && pt && p.removeSpeedPoint(it.id, pt.id),
    slowDown: () => p.slowDown(),
    keepLength: () => it && p.setKeepLength(it.id, chance(0.5)),
    resetSpeed: () => it && chance(0.4) && p.resetSpeed(it.id),
    marker: () => p.addMarkerAtPlayhead(),
    removeMarker: () => { const m = p.movie().markers; if (m.length) p.removeMarker(pick(m).id); },
    look: () => { if (e?.type === 'xray') { e.look = pick(['steady', 'flash']); e.strength = Math.round(10 + rnd() * 90) / 100; p.changed(); } },
    hide: () => { if (e?.type === 'hud') { e[pick(['hud', 'killFeed', 'crosshair'] as const)] = chance(0.5); p.changed(); } },
    // what the settings of the Edit panel did until 3.2: change the effect itself, then say so
    camera: () => {
      if (!it || e?.type !== 'camera') return;
      e.mode = pick(['pov', 'victim', 'path']);
      if (e.mode === 'path' && !e.keys?.length) e.keys = [cameraKey(e.start, { origin: [1, 2, 3], angles: [0, 0, 0] })];
      p.changed();
    },
    undo: () => p.undo(),
    redo: () => p.redo(),
  };
  const name = pick(Object.keys(acts));
  acts[name]();
  p.commit();
  return name;
}

/** Take every clip off the movie in one go and tick it again: it has the pieces it had, and what had been cut
 *  out of it is still out. */
function tickAgain({ p }: Program, { chance }: Random, say: () => string): void {
  const near = (t: number) => t.toFixed(2);
  const pieces = (id: string) => p.items().filter((it) => it.clipId === id).map(({ id: item, ...it }) => (
    { ...it, start: near(it.start), end: near(it.end), markers: p.movie().markers.filter((m) => m.itemId === item).map((m) => m.time) }));
  const waiting = (id: string) => (edits(p).waiting[id] as { id: string }[] | undefined ?? []).map((x) => x.id);
  for (const id of new Set(p.items().map((it) => it.clipId))) {
    const before = pieces(id), out = waiting(id);
    if (chance(0.5)) p.keep(id, false); else { p.discard(id); p.discard(id, false); }
    p.keep(id, true);
    assert.deepEqual([pieces(id), waiting(id)], [before, out], `${id} ticked again, ${say()}`);
  }
}

/** The same demo with a search that finds nothing: its kills cannot be read. */
const blind = (demo: Demo): Demo => ({ id: demo.id, tl: { ...demo.tl, kills: [], rounds: [] } as unknown as DemoTimeline });
/** The same recording, but it ends earlier: some edits have no place in it. */
const shorter = (demo: Demo, end: number): Demo => ({ id: demo.id, tl: timeline({ ...spec, end }) });

async function sequence(n: number): Promise<void> {
  const r = randomizer(SEED * 1000 + n);
  const demo: Demo = await newDemo(spec);
  let x = start();
  await x.open(demo);
  for (const h of x.p.all().slice(0, 3)) x.p.keep(h.id, true);
  const done: string[] = [];
  const say = () => `sequence ${n}, seed ${SEED}, after ${done.join(', ')}`;
  for (let part = 0; part < 2; part++) {
    const states = [x.p as unknown as { fingerprint(): string }].map((p) => p.fingerprint());
    for (let i = 0; i < 12; i++) {
      done.push(await step(x, r));
      const now = (x.p as unknown as { fingerprint(): string }).fingerprint();
      if (done.at(-1) === 'undo' || done.at(-1) === 'redo') states.splice(0, states.length, now);
      else if (now !== states.at(-1)) states.push(now);
      const ids = x.p.items().map((it) => it.id);
      assert.equal(new Set(ids).size, ids.length, `every item once, ${say()}`);
    }
    if (r.chance(0.3)) {
      // all the way back and forth again
      for (const s of states.slice(0, -1).reverse()) { x.p.undo(); assert.deepEqual(JSON.parse((x.p as unknown as { fingerprint(): string }).fingerprint()), JSON.parse(s), `undo, ${say()}`); }
      for (const s of states.slice(1)) { x.p.redo(); assert.deepEqual(JSON.parse((x.p as unknown as { fingerprint(): string }).fingerprint()), JSON.parse(s), `redo, ${say()}`); }
    }
    if (r.chance(0.5)) { tickAgain(x, r, say); done.push('[ticked again]'); }
    const before = edits(x.p);
    if (r.chance(0.5)) {
      // a day on which not everything is found, and something is saved then
      const bad = await nextDay(x.p, r.chance(0.5) ? blind(demo) : shorter(demo, 230 + r.rnd() * 500));
      const extra = bad.p.addManual(10, 20)!;
      await bad.p.flush();
      bad.p.removeManual(extra.id);
      x = await nextDay(bad.p, demo);
      const now = edits(x.p);
      // (the order of the markers in their list means nothing)
      for (const e of [now, before]) e.movie.markers.sort((a, b) => (a.id < b.id ? -1 : 1));
      assert.deepEqual(now, before, `not everything found in between, ${say()}`);
    } else {
      x = await nextDay(x.p, demo);
      assert.deepEqual(edits(x.p), before, say());
    }
    done.push('[opened again]');
  }
}

test(`${SEQUENCES} random sequences of edits come back exactly as they were`, async () => {
  let next = 0;
  // (the first difference is reported once the others have come to rest)
  const wrong: unknown[] = [];
  await Promise.all(Array.from({ length: LANES }, async () => {
    while (next < SEQUENCES && !wrong.length) await sequence(next++).catch((err: unknown) => { wrong.push(err); });
  }));
  if (wrong.length) throw wrong[0];
});
