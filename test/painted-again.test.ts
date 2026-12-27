// What nobody would notice until it is missing: the seek bar and the two timelines are painted once and
// kept, so they are painted again when the graphics card has restarted; and a camera key that is picked
// or dragged on the Edit screen looks different although the movie has not changed (src/ui/scrubber.ts,
// src/highlights/timeline.ts, src/edit/timeline.ts, src/edit/pathview.ts, with the real project behind them).
//   node test/painted-again.test.ts
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import type { Vec3 } from '../src/contract/types.ts';
import { smallPage, SmallElement, SmallEvent } from './small-dom.ts';

// (the timelines bring their style sheets along, which mean nothing here)
registerHooks({ load: (url, context, next) => (url.endsWith('.css') ? { format: 'module', source: '', shortCircuit: true } : next(url, context)) });
smallPage();
const { openStand } = await import('./view-stand.ts');
const { Project } = await import('../src/highlights/project.ts');
const { ClipTimeline } = await import('../src/highlights/timeline.ts');
const { MovieTimeline } = await import('../src/edit/timeline.ts');
const { PathView } = await import('../src/edit/pathview.ts');
const { Scrubber } = await import('../src/ui/scrubber.ts');

const body = () => (globalThis as unknown as { document: { body: SmallElement } }).document.body;
const el = (x: unknown) => x as SmallElement;

/** The program with a demo open and two kept clips, paused on the Edit screen or the Clips screen. */
async function studio(screen: 'clips' | 'edit') {
  const s = await openStand(), { app } = s;
  Object.assign(app, { fs: { read: async () => null, readText: async () => null } });
  const project = new Project(app);
  for (let i = 0; i < 100 && !project.ready; i++) await new Promise((r) => { setTimeout(r, 10); });
  assert.ok(project.ready);
  for (const from of [500, 520]) project.keep(project.addManual(from, from + 8)!.id, true);
  app.set({ screen });
  app.pause();
  s.run(1);
  return { s, app, project };
}

for (const [what, screen] of [['the seek bar', 'clips'], ['the timeline of the Clips screen', 'clips'], ['the timeline of the movie', 'edit']] as const) {
  test(`${what} is painted when something changes, and again when its canvas was emptied`, async () => {
    const { s, app, project } = await studio(screen);
    const part = what === 'the seek bar' ? new Scrubber(app) : screen === 'clips' ? new ClipTimeline(app, project) : new MovieTimeline(app, project);
    body().append(el(part.el));
    const canvas = el(part.el).querySelector('canvas')!, context = canvas.getContext;
    let painted = 0;
    canvas.getContext = () => { painted++; return context.call(canvas); };
    app.seek(2);
    s.run(1);
    assert.ok(painted > 0, 'it is painted');
    painted = 0;
    s.run(5);
    assert.equal(painted, 0, 'and kept');
    canvas.dispatchEvent(new SmallEvent('contextrestored'));
    assert.equal(painted, 1);
    s.run(5);
    assert.equal(painted, 1);
    el(part.el).remove();
  });
}

test('an edge of the picked clip that moves out of sight comes back into it, and a zoom of the user stays', async () => {
  const { s, app, project } = await studio('clips');
  const part = new ClipTimeline(app, project), view = () => (part as unknown as { view: { a: number; b: number } }).view;
  body().append(el(part.el));
  const h = project.all().find((x) => x.kind === 'manual')!;
  project.trimClip(h, 500, 502);
  project.select(h.id);
  s.run(1);
  assert.ok(view().a < 500 && view().b > 502 && view().b < 508, `${view().a} to ${view().b}`);
  project.resetClip(h);
  s.run(1);
  assert.ok(view().a < 500 && view().b > 508, `to ${view().b}`);
  // zoomed in on the middle of it by hand
  Object.assign(view(), { a: 503, b: 505 });
  s.run(3);
  assert.deepEqual(view(), { a: 503, b: 505 });
  // zoomed in on the start to set it exactly: the end stays out of sight, and an edge that leaves comes back alone
  Object.assign(view(), { a: 499, b: 502 });
  project.trimClip(h, 500.4, h.end);
  s.run(1);
  assert.deepEqual(view(), { a: 499, b: 502 });
  project.trimClip(h, 498, h.end);
  s.run(1);
  assert.ok(view().a < 498 && view().b === 502, `${view().a} to ${view().b}`);
  project.trimClip(h, 504, h.end);
  s.run(1);
  assert.ok(view().a < 498 && view().b > 504 && view().b < 508, `${view().a} to ${view().b}`);
  el(part.el).remove();
});

// ---------------------------------------------------------------- the camera paths over the view

/** The Edit screen with the fly camera on and a path of two keys in the first clip. World and screen are
 *  one here: a key is on the screen at its second and third number. */
async function paths() {
  const { s, app, project } = await studio('edit');
  s.viewer.project = ((p: Vec3) => ({ x: p[1], y: p[2] })) as never;
  const stage = new SmallElement('div');
  new PathView(app, project, stage as never);
  let drawn = 0;
  const over = project.flyOverlay!;
  project.flyOverlay = (...a) => { drawn++; over(...a); };
  project.setFly(true);
  for (const [out, y, z] of [[1, 100, 100], [4, 300, 200]]) {
    project.seekOut(out);
    project.setFlyPose({ origin: [0, y, z], angles: [0, 0, 0] });
    assert.ok(project.addCameraKey());
  }
  // seen from some way back, so that a drag moves a key by more than a hair
  project.setFlyPose({ origin: [-300, 0, 0] });
  project.commit();
  project.sel = null;
  project.emit();
  s.run(1);
  const mouse = (type: string, x: number, y: number) => { stage.dispatchEvent(new SmallEvent(type, { clientX: x, clientY: y, button: 0, pointerId: 1 })); };
  const item = project.items()[0], effect = item.effects[0];
  const keys = () => (project.items()[0].effects[0] as unknown as { keys: { id: string; origin: Vec3 }[] }).keys;
  const picked = () => (project.sel?.kind === 'key' ? project.sel.key : null);
  return { s, app, project, item, effect, keys, picked, mouse, drawn: () => { const n = drawn; drawn = 0; return n; } };
}

test('a camera key that is picked gets a new picture, and then the view rests', async () => {
  const p = await paths();
  assert.ok(p.drawn() > 0, 'the path is drawn');
  p.s.run(5);
  assert.equal(p.drawn(), 0, 'at rest');
  // only picked: neither the movie nor the camera changes
  p.project.selectKey(p.item.id, p.effect.id, p.keys()[0].id, false, false);
  p.s.run(1);
  assert.equal(p.drawn(), 2);
  p.project.sel = null;
  p.project.emit();
  p.s.run(1);
  assert.equal(p.drawn(), 2);
  p.s.run(5);
  assert.equal(p.drawn(), 0);
});

test('a key that was dragged can be taken again where it is now, and not where it was', async () => {
  const p = await paths();
  const [first] = p.keys();
  p.mouse('pointerdown', 100, 100);
  assert.equal(p.picked(), first.id);
  for (const x of [110, 140, 180]) { p.mouse('pointermove', x, 100); p.s.run(0.1); }
  p.mouse('pointerup', 180, 100);
  const now = p.keys()[0].origin;
  assert.ok(Math.hypot(now[1] - 100, now[2] - 100) > 30, `it went to ${now.map(Math.round)}`);
  p.project.sel = null;
  p.mouse('pointerdown', 100, 100);
  assert.equal(p.picked(), null, 'nothing is there any more');
  p.mouse('pointerdown', now[1], now[2]);
  assert.equal(p.picked(), first.id);
  p.mouse('pointercancel', now[1], now[2]);
});
