// The side panel of the Edit screen on a small page: what a click and a key do, that there is one place for
// settings, and the way on to the next screen.
//   node test/edit-panel.test.ts
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { after, test } from 'node:test';
import { speedAt } from '../src/clips/speed.ts';
import { LINES, partsOf, ROW_LABEL, type LineId } from '../src/edit/rows.ts';
import { shotsOf } from '../src/edit/shots.ts';
import type { HighlightEffect } from '../src/highlights/types.ts';
import { A, C, close, D, editScreen, newDemo, start, wait, type DemoSpec } from './edits-fixtures.ts';
import { SmallElement, SmallEvent, smallPage } from './small-dom.ts';

registerHooks({ load: (url, context, next) => (url.endsWith('.css') ? { format: 'module', source: '', shortCircuit: true } : next(url, context)) });
smallPage();
const page = (globalThis as unknown as { document: { body: SmallElement; activeElement: SmallElement | null } }).document;
/** The small pictures need the 3D view: as long as an export runs they wait, and those not on the page are never drawn. */
let drawing = false;
const apps: { pause(): void }[] = [];
after(() => { drawing = true; for (const a of apps) a.pause(); page.body.replaceChildren(); return close(); });
const { EditPanel } = await import('../src/edit/panel.ts');
const { watchFocus } = await import('../src/ui/ownkeys.ts');
const { addCamera, cameraNow, setCamera } = await import('../src/edit/cameras.ts');
watchFocus(globalThis as never);

/** The program on the Edit screen with these clips in the movie. A has two kills of p1 (p6, p7), C two of p7. */
async function editing(keep: string[] = [A, C], spec?: DemoSpec) {
  const x = start(), demo = await newDemo(spec);
  Object.assign(x.app, { exporting: () => !drawing });
  apps.push(x.app);
  await x.open(demo);
  for (const id of spec ? [x.p.all()[0].id] : keep) x.p.keep(id, true);
  const panel = new EditPanel(x.app as never, x.p, { show() {} } as never), el = panel.el as unknown as SmallElement;
  page.body.replaceChildren(el);
  await editScreen(x);
  panel.update();
  const p = x.p;
  /** The buttons that say this, or whose title begins with it. */
  const button = (text: string): SmallElement => {
    const all = [...el.querySelectorAll('button'), ...(document.querySelectorAll('.ep-menu button') as unknown as SmallElement[])];
    const b = all.find((y) => y.textContent === text) ?? all.find((y) => y.title.startsWith(text) || (y.getAttribute('aria-label') ?? '').startsWith(text));
    assert.ok(b, `a button "${text}"`);
    return b;
  };
  const press = async (text: string) => { const b = button(text); assert.ok(!b.disabled, `"${text}" can be pressed`); b.click(); await wait(); };
  return { ...x, p, panel, el, button, press,
    settings: () => el.querySelectorAll('.ep-group'), title: () => el.querySelector('.vg-group-title')?.textContent ?? '',
    effects: (i = 0): HighlightEffect[] => p.items()[i].effects, of: (type: string, i = 0) => p.items()[i].effects.filter((e) => e.type === type),
    /** The slider of a line, and a step of it (a drag has many, then it is let go). */
    slider: (label: string): SmallElement => { const i = el.querySelectorAll('input').find((y) => y.type === 'range' && y.getAttribute('aria-label') === label); assert.ok(i, `a slider "${label}"`); return i; },
    slide(label: string, ...to: number[]): SmallElement {
      const i = this.slider(label);
      for (const v of to) { i.value = String(v); i.dispatchEvent(new SmallEvent('input')); assert.ok(i.isConnected, `"${label}" is still there while it is dragged`); }
      i.dispatchEvent(new SmallEvent('change'));
      return i;
    },
    /** Press the mouse on something of the panel and let go. */
    click: async (sel: string, n = 0) => { const t = el.querySelectorAll(sel)[n]; assert.ok(t, sel); t.dispatchEvent(new SmallEvent('pointerdown', { button: 0, target: t })); t.click(); await wait(); },
    /** The playhead by hand to demo time t of a clip. */
    at: async (t: number, i = 0) => { await wait(); p.seekItem(p.items()[i].id, t); await wait(); },
    /** Delete, with nothing in the panel that has the keyboard. */
    del: async () => { const did = p.deleteSelection(); await wait(); return did; },
    /** Reach a control as Tab does. */
    tab: (sel: string): SmallElement => { const t = el.querySelector(sel); assert.ok(t, sel); t.press('Tab'); page.activeElement = null; t.focus(); return t; },
    active: () => page.activeElement as SmallElement };
}

test('the screen opens with the first clip picked, one box for settings and one main button', async () => {
  const x = await editing();
  assert.equal(x.p.selectedItem()?.clipId, A);
  assert.equal(x.el.querySelectorAll('.ep-clip').length, 2);
  assert.ok(x.el.querySelectorAll('.ep-clip')[0].classList.contains('is-on'));
  assert.equal(x.settings().length, 1);
  assert.equal(x.title(), 'Pick something above');
  assert.equal(x.effects().length, 0, 'opening it changes nothing');
  assert.equal(x.p.canUndo(), true, '(ticking the clips)');
  assert.deepEqual(x.el.querySelectorAll('.is-next-step').map((b) => b.textContent), ['Export movie']);
});

test('every line: put on the picked kill, shown in the one box, taken off, and put on again as it was', async () => {
  for (const row of LINES) {
    const x = await editing([A]), name = ROW_LABEL[row];
    // (speed is points of the speed line, a pause is a hold in it, the rest are effects)
    const what = (): unknown[] => (row === 'speed' ? x.p.items()[0].speed?.points.map((k) => [k.time, k.speed]) ?? [] : row === 'pause' ? x.p.items()[0].speed?.holds?.map((h) => [h.time, h.seconds]) ?? [] : x.of(row).map(({ start, end }) => [start, end]));
    const on = (): boolean => what().length > 0;
    await x.press(`${name} on kill 2`);
    assert.equal(x.p.openRow, row, 'its lane lights up on the timeline');
    assert.ok(on(), `${name} is on`);
    assert.equal(x.settings().length, 1);
    assert.match(x.title(), new RegExp(`^${name}kill 2`));
    const kept = JSON.stringify(what());
    await x.press('Take off');
    assert.ok(!on(), `${name} is off`);
    assert.equal(x.p.items().length, 1, 'the clip stays');
    await x.press('Put on');
    assert.equal(JSON.stringify(what()), kept);
    x.p.undo();
    await wait();
    assert.ok(!on(), 'putting it on is one step to undo');
  }
});

test('every line on the whole clip and on a marked range', async () => {
  for (const row of LINES) {
    const x = await editing([A]), it = x.p.items()[0], name = ROW_LABEL[row];
    await x.press(`${name} on the whole clip`);
    const span = (y = x.p.items()[0]): [number, number] => {
      if (row === 'pause') return [y.speed!.holds![0].time, y.speed!.holds!.at(-1)!.time];
      const e = row === 'speed' ? null : y.effects.find((z) => z.type === row)!;
      return e ? [e.start, e.end] : [y.speed!.points[0].time, y.speed!.points.at(-1)!.time];
    };
    if (row === 'speed') assert.deepEqual(x.p.items()[0].speed!.points.map((k) => k.speed), [0.5]);
    else if (row === 'pause') assert.deepEqual(x.p.items()[0].speed!.holds!.map((h) => [h.time, h.card?.kind, h.hideHud]), [[it.start, 'situation', true]]);
    else assert.deepEqual(span(), [it.start, it.end], name);
    await x.press('Take off');
    x.p.range = { a: 2, b: 4 };
    x.p.emit();
    await wait();
    await x.press(`${name} on the marked range`);
    const [a, b] = span(), want = x.p.marked()[0] ?? { start: 0, end: 0 };
    if (row === 'pause') assert.ok(Math.abs(a - want.start) < 0.01 && a === b, `${name}: ${a} to ${b}`);
    else if (row !== 'speed') assert.ok(Math.abs(a - want.start) < 0.01 && Math.abs(b - want.end) < 0.01, `${name}: ${a} to ${b}`);
    else assert.ok(a >= it.start + 1.5 && b <= it.start + 4.5);
    // it is in the square that was clicked, and a second click there picks it: nothing is put on twice
    const square = x.el.querySelectorAll('.ep-on');
    assert.equal(square.length, 1, name);
    assert.match(square[0].style.gridArea as string, / \/ 5 \/ /, `${name} is in the column of the range`);
    square[0].click();
    await wait();
    assert.equal(row === 'speed' ? 1 : row === 'pause' ? x.p.items()[0].speed!.holds!.length : x.of(row).length, 1);
    assert.ok(x.button('Take off'));
  }
});

test('an effect picked on the timeline opens its settings, a click on the name of a line too', async () => {
  const x = await editing([A]);
  await x.press('X-ray on kill 1');
  await x.press('Motion blur on kill 1');
  assert.match(x.title(), /^Motion blur/);
  x.p.sel = { kind: 'effect', item: x.p.items()[0].id, id: x.of('xray')[0].id };
  x.p.emit();
  assert.match(x.title(), /^X-ray/);
  for (const row of LINES) {
    x.el.querySelectorAll('.ep-bl').find((b) => b.textContent === ROW_LABEL[row as LineId])!.click();
    assert.equal(x.settings().length, 1);
    assert.match(x.title(), new RegExp(`^${ROW_LABEL[row as LineId]}`));
  }
  assert.equal(x.effects().length, 2, 'looking at a line puts nothing on');
});

test('the ready-made angles: in the clip, and the kill once more behind it', async () => {
  const x = await editing([A]);
  await x.press('Add camera');
  await x.press('See kill 1 through p6\'s eyes');
  const e = x.of('camera');
  assert.ok(e.length === 1 && e[0].type === 'camera' && e[0].mode === 'victim' && e[0].slot === 6);
  assert.match(x.title(), /^Camerap6's eyes/);
  await x.press('Add camera');
  await x.press('Kill 1 from behind p1');
  assert.equal(x.p.items().length, 2);
  const [first, again] = x.p.items();
  assert.deepEqual([again.clipId, again.speed?.points[0].speed], [first.clipId, 0.5]);
  assert.ok(again.start < 220.04 && again.end > 220.04 && again.end < 224);
  assert.equal(first.effects.length, 1, 'the clip itself stays as it was');
  x.p.undo();
  await wait();
  assert.equal(x.p.items().length, 1);
});

test('a camera that ends before a kill is about that kill: the play button and the board say so', async () => {
  const x = await editing([A]);
  await x.click('.ep-bh', 1);
  await x.press('Add camera');
  await x.press('Fly into the player\'s eyes before kill 2');
  await wait();
  assert.ok(x.p.here()!.demo < 222.1, 'nearer to kill 1');
  assert.ok(x.button('Kill 2'));
  assert.ok(x.el.querySelectorAll('.ep-bh')[1].classList.contains('is-on'));
  // one that shows several kills: the one at the playhead
  x.p.undo();
  await x.at(224.1);
  await x.click('.ep-cam');
  await x.at(224.1);
  await x.press('Behind and above the player');
  assert.ok(x.button('Kill 2'));
  await x.at(220);
  assert.ok(x.button('Kill 1'));
});

test('copied to the other kills of the clip and of the movie; a whole clip to every clip', async () => {
  const x = await editing();
  await x.press('X-ray on kill 1');
  await x.press('Copy X-ray to...');
  await x.press('The other kills of this clip');
  assert.deepEqual([x.of('xray').length, x.of('xray', 1).length], [2, 0]);
  await x.press('Copy X-ray to...');
  await x.press('Every kill of the movie');
  assert.deepEqual([x.of('xray').length, x.of('xray', 1).length], [2, 2]);
  await x.press('Motion blur on the whole clip');
  await x.press('Copy Motion blur to...');
  await x.press('Every clip of the movie');
  assert.deepEqual([0, 1].map((i) => x.of('blur', i).map((e) => [e.start, e.end])), x.p.items().map((it) => [[it.start, it.end]]));
});

test('from the keyboard: the arrows go over the board, Delete takes off the effect and never the clip', async () => {
  const x = await editing([A]);
  let at = x.tab('.ep-board [tabindex="0"]');
  assert.match(at.textContent, /^1/, 'Tab comes to the picked kill');
  at.press('ArrowDown');
  at = x.active();
  assert.equal(at.getAttribute('aria-label'), 'Zoom on kill 1');
  at.press('ArrowRight');
  assert.equal(x.active().getAttribute('aria-label'), 'Zoom on kill 2');
  x.active().click();
  await wait();
  assert.equal(x.of('fov').length, 1);
  assert.match(x.active().getAttribute('aria-label') ?? '', /^Zoom: /, 'the keyboard stays on the square');
  x.active().press('Delete');
  await wait();
  assert.equal(x.of('fov').length, 0);
  x.active().press('Delete');
  await wait();
  assert.equal(x.p.items().length, 1, 'nothing there: nothing happens');
  // in the settings too
  await x.press('Speed on kill 1');
  x.tab('[data-k=flip]').press('Delete');
  await wait();
  assert.equal(x.p.items()[0].speed?.points.length ?? 0, 0);
  x.tab('[data-k=flip]').press('Delete');
  assert.equal(x.p.items().length, 1);
});

test('Delete pressed twice takes one thing off, also where another one lies under it', async () => {
  const x = await editing([A]);
  await x.press('X-ray on the whole clip');
  await x.press('X-ray on kill 1');
  assert.equal(x.of('xray').length, 2);
  // clicked on the timeline, and clicked in the board
  for (const how of ['timeline', 'board']) {
    const short = () => x.of('xray').find((e) => e.end - e.start < 3)!;
    if (how === 'timeline') { x.p.sel = { kind: 'effect', item: x.p.items()[0].id, id: short().id }; x.p.emit(); await wait(); } else await x.click('.ep-on.is-picked');
    assert.equal(await x.del(), true);
    assert.deepEqual([x.of('xray').length, short()], [1, undefined], how);
    assert.equal(x.p.canDelete(), false, 'the button is off as well');
    assert.equal(await x.del(), false);
    assert.equal(x.of('xray').length, 1);
    // a click on what is left, and it is meant
    if (how === 'timeline') { x.p.undo(); await wait(); }
  }
  await x.click('.ep-on');
  assert.equal(await x.del(), true);
  assert.deepEqual([x.of('xray').length, x.p.items().length], [0, 1]);
});

test('a camera that the user flies cannot be copied, and the button says why', async () => {
  const x = await editing();
  await x.at(219);
  setCamera(x.p, x.app.timeline as never, 'path');
  await wait();
  const copy = x.button('Copy Camera to...');
  assert.ok(copy.disabled);
  assert.match(copy.title, /belongs to its place on the map/);
  setCamera(x.p, x.app.timeline as never, 'follow');
  await wait();
  assert.match(x.button('Copy Camera to...').title, /^Put the same/);
});

test('from the keyboard: clip, transition, clip, and Control with an arrow moves a clip', async () => {
  const x = await editing();
  const first = x.p.items()[0].id, second = x.p.items()[1].id;
  x.tab('.ep-clip').press('ArrowRight');
  assert.match(x.title(), /^Transition/);
  assert.equal(x.active().dataset.k, `join:${second}`);
  x.active().press('ArrowRight');
  assert.equal(x.p.selectedItem()?.id, second);
  assert.equal(x.active().dataset.k, `clip:${second}`);
  x.active().press('ArrowLeft', { ctrlKey: true });
  await wait();
  assert.deepEqual(x.p.items().map((it) => it.id), [second, first]);
  assert.equal(x.active().dataset.k, `clip:${second}`, 'the keyboard goes along with it');
});

test('the main button: on to Export with the whole movie, or back to Clips without one', async () => {
  const x = await editing([A]);
  x.p.setTarget({ kind: 'clip', id: C });
  await x.press('Export movie');
  assert.equal(x.app.state.screen, 'export');
  assert.deepEqual(x.p.target, { kind: 'movie' });
  const none = await editing([]);
  assert.match(none.el.textContent, /No clips in the movie yet/);
  await none.press('Go to Clips');
  assert.equal(none.app.state.screen, 'clips');
});

test('Reset clip takes everything off, and one undo brings it back', async () => {
  const x = await editing([A]);
  assert.ok(x.button('Reset clip').disabled, 'nothing to reset');
  await x.press('X-ray on kill 1');
  await x.press('Speed on kill 2');
  await x.press('Reset clip');
  assert.deepEqual([x.effects().length, x.p.items()[0].speed?.points.length ?? 0], [0, 0]);
  x.p.undo();
  await wait();
  assert.deepEqual([x.effects().length, x.p.items()[0].speed!.points.length > 0], [1, true]);
});

// ---------------------------------------------------------------- what Delete takes away

test('Delete takes a clip off only when the clip itself was clicked', async () => {
  const x = await editing(), n = () => x.p.items().length;
  assert.equal(await x.del(), false, 'the first clip is picked by the screen, not by the user');
  await x.at(424.5, 1);
  assert.equal(x.p.selectedItem()?.clipId, C, 'the playhead moved on');
  assert.equal(await x.del(), false);
  // a marker: that one goes
  x.p.addMarkerAtPlayhead();
  await wait();
  x.p.sel = { kind: 'marker', id: x.p.movie().markers[0].id };
  x.p.emit();
  assert.equal(await x.del(), true);
  assert.deepEqual([x.p.movie().markers.length, n()], [0, 2]);
  // Esc: nothing is picked
  x.p.sel = null;
  x.p.emit();
  assert.equal(await x.del(), false);
  // the clip's picture
  await x.click('.ep-clip', 1);
  assert.equal(await x.del(), true);
  assert.equal(n(), 1);
});

test('after a click in the panel Delete is for what was clicked there', async () => {
  const x = await editing(), n = () => x.p.items().length;
  await x.click('.ep-clip');
  await x.press('Speed on kill 1');
  await x.click('.ep-on');
  await x.del();
  assert.deepEqual([x.p.items()[0].speed?.points.length ?? 0, n()], [0, 2], 'the slow motion');
  await x.del();
  assert.equal(n(), 2, 'and once more: nothing is on there');
  // a camera of the strip
  await x.press('Add camera');
  await x.press('See kill 1 through p6\'s eyes');
  await x.click('.ep-clip');
  await x.click('.ep-cam');
  await x.del();
  assert.equal(n(), 2);
  // the settings: a clip that was picked before is not meant any more
  await x.press('X-ray on kill 1');
  await x.click('.ep-clip');
  x.p.openRow = 'xray';
  x.p.emit();
  x.el.querySelector('.ep-group')!.dispatchEvent(new SmallEvent('pointerdown', { button: 0 }));
  await x.del();
  assert.deepEqual([x.of('xray').length, n()], [0, 2]);
  // a transition: a hard cut again
  x.p.setTransition(x.p.items()[1].id, 'fade');
  await wait();
  await x.click('.ep-join');
  await x.del();
  assert.deepEqual([x.p.items()[1].transitionIn, n()], ['cut', 2]);
  // the name of a line, with nothing on
  await x.click('.ep-clip');
  await x.click('.ep-bl', 1);
  await x.del();
  assert.equal(n(), 2);
});

// ---------------------------------------------------------------- the settings are those of what is picked

test('an effect picked on the timeline has its own settings, also when the playhead is at another kill', async () => {
  const x = await editing([A]);
  await x.press('X-ray on kill 1');
  x.slide('Strength', 0.3);
  await x.press('X-ray on kill 2');
  x.slide('Strength', 0.9);
  await x.press('X-ray: Flash, 30%');
  const [one, two] = x.of('xray') as Extract<HighlightEffect, { type: 'xray' }>[];
  x.p.sel = { kind: 'effect', item: x.p.items()[0].id, id: two.id };
  x.p.emit();
  assert.match(x.title(), /kill 2/);
  x.slide('Strength', 0.5);
  assert.deepEqual([one.strength, two.strength], [0.3, 0.5]);
  // the playhead is moved away by hand: the settings are for what is on screen again
  await x.at(220);
  assert.match(x.title(), /kill 1/);
  // playing past it does not count
  await x.press('X-ray: Flash, 50%');
  x.app.play();
  x.p.seekItem(x.p.items()[0].id, 219);
  x.app.pause();
  await wait();
  assert.match(x.title(), /kill 2/);
});

test('a new key away from the kills has its own settings', async () => {
  const x = await editing([A]);
  await x.press('Zoom on kill 1');
  const end = x.p.items()[0].end;
  await x.at(end - 0.4);
  x.p.addFovKey();
  await wait();
  const made = x.of('fov')[1] as Extract<HighlightEffect, { type: 'fov' }>;
  assert.ok(made && made.keys.length === 1);
  x.slide('Zoom', 620);
  assert.ok(made.keys[0].fov < 45 && made.keys[0].fov > 30, `${made.keys[0].fov}`);
  assert.equal(x.of('fov').length, 2, 'and no other zoom is made');
  // back to the keys of the first: they are still that zoom's
  await x.press('To the keyframe before');
  assert.match(x.title(), /^Zoomkill 1/);
});

test('of two kills at the same moment the one that was clicked is meant', async () => {
  const x = await editing([], { kills: [{ t: 220, by: 1, dies: 6 }, { t: 220.004, by: 1, dies: 7 }, { t: 226, by: 1, dies: 8 }] });
  assert.equal(x.el.querySelectorAll('.ep-bh').length, 4);
  await x.click('.ep-bh', 1);
  assert.ok(x.el.querySelectorAll('.ep-bh')[1].classList.contains('is-on'));
  await x.press('Focus on kill 2');
  assert.equal((x.of('focus')[0] as Extract<HighlightEffect, { type: 'focus' }>).keys[0].slot, 7);
  await x.click('.ep-bh', 0);
  assert.ok(x.el.querySelectorAll('.ep-bh')[0].classList.contains('is-on'));
});

test('a clip without kills: each of its effects can be opened and taken off', async () => {
  const x = await editing([]);
  const h = x.p.addManual(300, 312)!;
  x.p.keep(h.id, true);
  await wait();
  for (const [a, b] of [[1, 2], [5, 6], [9, 10]]) { x.p.range = { a, b }; x.p.emit(); await wait(); await x.press('X-ray on the marked range'); }
  x.p.range = { a: null, b: null };
  x.p.emit();
  await wait();
  assert.equal(x.el.querySelectorAll('.ep-on').length, 1, 'one square for all of them');
  assert.equal(x.el.querySelectorAll('.ep-on')[0].dataset.more, '+2');
  const all = x.of('xray');
  for (const e of [all[1], all[0]]) {
    x.p.sel = { kind: 'effect', item: x.p.items()[0].id, id: e.id };
    x.p.emit();
    assert.match(x.title(), new RegExp(`0:0${(e.start - 300).toFixed(1)} to 0:0${(e.end - 300).toFixed(1)}$`));
    await x.press('Take off');
    assert.ok(!x.of('xray').includes(e));
  }
  assert.deepEqual(x.of('xray'), [all[2]], 'only the ones that were taken off are gone');
});

test('the whole clip: "Put on" leaves the others alone, "Take off all" takes them all', async () => {
  const x = await editing([A]);
  await x.press('X-ray on kill 1');
  await x.press('X-ray on kill 2');
  await x.click('.ep-bh', 2);
  assert.match(x.title(), /^X-raywhole clip: off/);
  assert.ok(x.button('Put on') && x.button('Take off all'));
  await x.press('Put on');
  assert.equal(x.of('xray').length, 3);
  await x.press('Take off');
  assert.equal(x.of('xray').length, 2, 'the two on the kills are there');
  await x.press('Take off all');
  assert.equal(x.of('xray').length, 0);
  // the speed of a clip that is slow in places is not wiped by a slider
  await x.press('Speed on kill 1');
  await x.click('.ep-bh', 2);
  assert.equal(x.slider('Speed').disabled, true);
  await x.press('Put on');
  assert.ok(x.p.items()[0].speed!.points.length >= 4 && x.p.items()[0].speed!.points.some((k) => k.speed === 0.25), 'half as fast as it was');
});

// ---------------------------------------------------------------- sliders

test('a slider that is dragged stays, and what it put on can be taken off when it is let go', async () => {
  for (const [row, label, ...to] of [['speed', 'Speed', 500, 520, 540], ['xray', 'Strength', 0.4, 0.5], ['fov', 'Zoom', 500, 600], ['blur', 'Amount', 0.2, 0.9], ['focus', 'Blur', 0.2, 0.9]] as [LineId, string, ...number[]][]) {
    const x = await editing([A]);
    await x.click('.ep-bl', LINES.indexOf(row));
    assert.match(x.title(), /: off$/);
    x.slide(label, ...to);
    await wait();
    assert.ok(!/: off/.test(x.title()), row);
    assert.ok(x.button('Take off'));
    assert.equal(x.el.querySelectorAll('.ep-on').length, 1);
    x.p.undo();
    await wait();
    assert.equal(x.effects().length + (x.p.items()[0].speed?.points.length ?? 0), 0, `${row}: one step`);
  }
});

test('a slider that is held stays the same one while the movie around it gets longer', async () => {
  const x = await editing([A]);
  await x.press('Speed on kill 2');
  const s = x.slider('Speed');
  s.dispatchEvent(new SmallEvent('pointerdown', { button: 0 }));
  for (const v of ['420', '300', '150']) {
    s.value = v;
    s.dispatchEvent(new SmallEvent('input'));
    // (the picture is made anew, and the playhead is at the same moment of a longer movie)
    await wait(20);
    assert.ok(s.isConnected, v);
  }
  assert.ok(Math.abs(x.p.items()[0].speed!.points[1].speed - 0.17) < 0.02);
  s.point('pointerup');
  s.dispatchEvent(new SmallEvent('change'));
  await wait(20);
  assert.ok(!s.isConnected, 'let go, everything is drawn as it is now');
  assert.match(x.title(), /^Speedkill 2/);
  x.p.undo();
  await wait();
  assert.equal(x.p.items()[0].speed!.points[1].speed, 0.5, 'one step');
});

test('the smooth ends of a slow stretch can be dragged, one after the other', async () => {
  const x = await editing([A]);
  await x.press('Speed on kill 1');
  const line = () => x.p.items()[0].speed!.points;
  const was = line().map((k) => [k.easeIn, k.easeOut]).join();
  x.slide('Smooth in', 0.02, 0.05);
  await wait();
  x.slide('Smooth out', 0.02, 0.04);
  await wait();
  assert.notEqual(line().map((k) => [k.easeIn, k.easeOut]).join(), was);
  // a point put with R right after a drag that was never let go is not lost
  const s = x.slider('Speed');
  s.value = '300';
  s.dispatchEvent(new SmallEvent('input'));
  await x.at(223);
  x.p.addSpeedPoint();
  await wait();
  const n = line().length;
  x.slide('Speed', 400);
  assert.equal(line().length, n);
});

// ---------------------------------------------------------------- cameras

type Camera = Extract<HighlightEffect, { type: 'camera' }>;
const look = (x: Awaited<ReturnType<typeof editing>>): Pick<Camera, 'mode' | 'keys' | 'move'> => ({ ...(cameraNow(x.p)!.shot.effect ?? { mode: 'pov' }) });

test('another camera picture and back: a flown path and an orbit are as they were', async () => {
  const x = await editing([A]);
  await x.click('.ep-cam');
  await x.press('A camera you fly yourself');
  const e = x.of('camera')[0] as Extract<HighlightEffect, { type: 'camera' }>;
  e.keys = [e.start, 219.5, 222].map((time, i) => ({ id: `k${i}`, time, origin: [i * 50, i * 20, 80], angles: [0, i * 40, 0], fov: 90 - i * 10 }));
  e.end = 222;
  x.p.changed();
  x.p.commit();
  await x.at(219);
  const path = JSON.stringify(look(x).keys);
  await x.press('Through the eyes of a player');
  assert.equal(look(x).mode, 'pov');
  await x.press('A camera you fly yourself');
  assert.equal(JSON.stringify(look(x).keys), path);
  await x.press('Circles the player');
  await x.press('A camera you fly yourself');
  assert.equal(JSON.stringify(look(x).keys), path, 'an orbit that was only looked at does not take its place');
  await x.press('Circles the player');
  x.slide('Distance', 250);
  x.slide('Starts at', -90);
  await wait();
  await x.press('Behind and above the player');
  await x.press('Circles the player');
  assert.deepEqual([look(x).move?.distance, look(x).move?.startAngle], [250, -90]);
  await x.press('A camera you fly yourself');
  assert.ok(look(x).keys!.length > 3, 'an orbit that was set up becomes the path of its flight');
});

test('a path can be built with the diamond: at its last key the settings are still those of the path', async () => {
  const x = await editing([A]);
  await x.at(218);
  await x.click('.ep-cam');
  await x.press('A camera you fly yourself');
  await x.press('Fly camera');
  assert.ok(x.p.fly);
  for (const [t, y] of [[219, 100], [220.5, 200]]) {
    await x.at(t);
    x.p.setFlyPose({ origin: [0, y, 100] });
    if (t === 219) await x.press('Put a keyframe at the playhead (C)'); else { x.p.addCameraKey(); await wait(); }
    assert.match(x.title(), /^CameraPath/, `after the key at ${t}`);
  }
  assert.equal(look(x).keys!.length, 3);
  assert.equal(x.p.cameraKeyHere(), 3, 'C moves this key now');
  // the diamond is lit there and takes the key away; the only key is the camera and stays
  await x.press('Take this keyframe away');
  await x.at(219);
  assert.match(x.title(), /^CameraPath/);
  await x.press('Take this keyframe away');
  assert.equal(look(x).keys!.length, 1);
  await x.press('To the keyframe before');
  assert.ok(x.button('The only keyframe').disabled);
  // another camera: the view is the movie again
  await x.press('Behind and above the player');
  assert.equal(x.p.fly, false);
});

test('C with several cameras: a still camera as long as the one that is on, not over the next', async () => {
  const x = await editing([A]);
  await x.at(222);
  addCamera(x.p);
  await wait();
  setCamera(x.p, x.app.timeline as never, 'follow');
  await x.at(219);
  x.p.setFly(true);
  x.p.addCameraKey();
  await wait();
  const cams = x.of('camera') as Extract<HighlightEffect, { type: 'camera' }>[];
  assert.deepEqual(cams.map((e) => [e.mode, e.start, e.end]), [['follow', 222, x.p.items()[0].end], ['path', 219, 222]]);
});

// ---------------------------------------------------------------- the rest

test('a marked range stays on its moments when the clip gets slower', async () => {
  const x = await editing([A]);
  x.p.range = { a: 4, b: 5 };
  x.p.emit();
  await wait();
  const { start, end } = x.p.marked()[0];
  await x.press('Speed on the marked range');
  x.slide('Speed', 300, 350);
  await wait();
  const now = x.p.marked()[0];
  assert.ok(Math.abs(now.start - start) < 0.005 && Math.abs(now.end - end) < 0.005, `${now.start} to ${now.end}`);
  assert.ok(x.p.range.b! - x.p.range.a! > 1.3, 'it is longer on screen');
  await x.press('X-ray on the marked range');
  assert.ok(Math.abs(x.of('xray')[0].end - end) < 0.005);
  x.p.undo();
  await wait();
  assert.ok(x.p.marked()[0], 'an undo does not lose it');
});

test('a new focus is on the player when the camera looks from outside, else on the enemy', async () => {
  const x = await editing([A]);
  await x.press('Focus on kill 1');
  const slot = () => (x.of('focus')[0] as Extract<HighlightEffect, { type: 'focus' }>).keys[0].slot;
  assert.equal(slot(), 6);
  await x.press('Take off');
  await x.click('.ep-cam');
  await x.press('Behind and above the player');
  await x.click('.ep-bh', 1);
  await x.press('Focus on kill 2');
  assert.equal(slot(), 1);
});

test('Hide HUD that is off hides nothing, and one tick hides that alone', async () => {
  const x = await editing([A]), ticks = () => x.el.querySelectorAll('input').filter((i) => i.type === 'checkbox').map((i) => i.checked);
  await x.click('.ep-bl', LINES.indexOf('hud'));
  assert.deepEqual(ticks(), [false, false, false]);
  const feed = x.el.querySelectorAll('input').find((i) => i.dataset.k === 'set:killFeed')!;
  feed.checked = true;
  feed.dispatchEvent(new SmallEvent('change'));
  await wait();
  const e = x.of('hud')[0] as Extract<HighlightEffect, { type: 'hud' }>;
  assert.deepEqual([e.hud, e.killFeed, e.crosshair], [true, false, true]);
  assert.deepEqual(ticks(), [false, true, false]);
});

test('the settings of a transition close when a clip is picked on the timeline', async () => {
  const x = await editing();
  await x.click('.ep-join');
  assert.match(x.title(), /^Transition/);
  x.p.sel = { kind: 'item', id: x.p.items()[1].id };
  x.p.seekItem(x.p.items()[1].id, x.p.items()[1].start + 1);
  x.p.emit();
  await wait();
  assert.doesNotMatch(x.title(), /^Transition/);
});

// ---------------------------------------------------------------- the buildup

test('Add buildup: one click, one step to undo, and every part of it is there to be changed', async () => {
  const x = await editing([A]), was = JSON.stringify(x.p.items()), raw = { ...x.p.items()[0] };
  await x.press('Add buildup');
  const it = x.p.items()[0], cards = (): (string | undefined)[] => x.p.items().flatMap((y) => y.speed?.holds?.map((h) => h.card?.kind) ?? []);
  assert.deepEqual(cards(), ['situation', 'result']);
  assert.ok(it.start < raw.start, 'it begins earlier');
  assert.ok(it.effects.some((e) => e.type === 'camera' && e.mode === 'above') && it.effects.some((e) => e.type === 'alive'));
  assert.equal(x.p.openRow, null); assert.match(x.title(), /^Buildup/);
  assert.equal(x.button('Buildup').textContent, 'Buildup'); assert.equal(x.button('Buildup').disabled, false);
  // a pause of it that is picked on the timeline has its own settings, and goes with Delete
  x.p.selectHold(it.id, it.speed!.holds![0].id); await wait();
  assert.equal(x.p.openRow, 'pause'); assert.match(x.title(), /^Pause/);
  await x.press('Picture');
  assert.deepEqual(cards(), [undefined, 'result']);
  await x.press('Who is left');
  assert.deepEqual(cards(), ['situation', 'result']);
  await x.del();
  assert.deepEqual(cards(), ['result']);
  x.p.undo(); await wait();
  assert.deepEqual(cards(), ['situation', 'result']);
  for (let i = 0; i < 3; i++) { x.p.undo(); await wait(); }
  assert.equal(JSON.stringify(x.p.items()), was, 'the clip as it was');
  assert.equal(x.button('Add buildup')!.disabled, false);
});

test('a buildup that waits with its clip comes back as it is, and one that is trimmed out can be added again', async () => {
  const x = await editing([A]), asks = (): number[] => x.p.items().flatMap((y) => y.speed?.holds?.filter((h) => h.card?.kind === 'situation').map((h) => h.time) ?? []);
  await x.press('Add buildup');
  const it = x.p.items()[0], [hold] = it.speed!.holds!;
  x.p.changeHold(it.id, hold.id, { time: hold.time + 0.4 }); x.p.commit(); await wait();
  const moved = asks();
  x.p.removeItem(it.id); await wait();
  assert.equal(x.p.items().length, 0); assert.ok(x.p.canBuildUp(A));
  assert.ok(x.p.addBuildup(A)); await wait();
  assert.deepEqual(asks(), moved, 'the one it had, and no second one');
  // the start is trimmed past it: it is not in the clip any more
  x.p.trimItem(x.p.items()[0].id, 'start', moved[0] + 0.5); x.p.commit(); await wait();
  assert.deepEqual([...x.p.buildupOn(A)].sort(), ['ended', 'faces', 'map']);
  await x.press('Buildup'); const tick = x.el.querySelectorAll('.ep-part')[0].querySelector('input')!;
  assert.deepEqual([tick.checked, tick.disabled], [false, false]);
  tick.checked = true; tick.dispatchEvent(new SmallEvent('change')); await wait();
  assert.equal(asks().length, 1); assert.ok(x.p.buildupOn(A).has('asked'));
});

/** Items as text, without their names and whatever the order of the keys is. */
const plain = (items: readonly unknown[]): string => JSON.stringify(items, (k, v: unknown) => (k === 'id' ? undefined : v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v));

test('in the pause of a buildup the camera is the one that is seen, not the map that comes after it', async () => {
  const x = await editing([A]), item = () => x.p.items()[0];
  await x.press('Add buildup');
  const [hold] = item().speed!.holds!, was = JSON.stringify(x.p.items()), modes = () => shotsOf(item()).map((s) => s.effect?.mode ?? 'pov');
  /** The box of the camera, with the playhead so long into the pause. */
  const box = async (into: number): Promise<string> => { x.p.seekItem(item().id, hold.time, into); await wait(); x.p.openRow = 'camera'; x.p.emit(); await wait(); return x.title(); };
  for (const into of [0.5, 2, hold.seconds - 0.05]) assert.match(await box(into), /^CameraFirst person/, `${into} s into the pause`);
  assert.equal(x.el.querySelectorAll('.ep-cam.is-on')[0], x.el.querySelectorAll('.ep-cam')[0], 'and the first picture of the strip is marked');
  await x.at(hold.time + 0.5);
  assert.match(x.title(), /^CameraFrom above/);
  // the map was picked, and the playhead goes back into the pause: it is let go, and another camera there is not one in its place
  x.p.sel = { kind: 'effect', item: item().id, id: x.of('camera')[0].id, by: 'panel' }; x.p.emit();
  assert.match(await box(1), /^CameraFirst person/);
  assert.equal(JSON.stringify(x.p.items()), was, 'looking changes nothing');
  await x.press('Behind and above the player');
  assert.deepEqual(modes().slice(0, 2), ['follow', 'above']);
  x.p.undo(); await wait();
  // a clip that begins with its pause: that is its first camera
  x.p.trimItem(item().id, 'start', hold.time); x.p.commit(); await wait();
  assert.match(await box(1), /^CameraFirst person, 3\.\d s/);
  assert.deepEqual(modes().slice(0, 2), ['pov', 'above']);
});

test('a pause that is picked is let go when the playhead moves away, whatever the speed of the clip is', async () => {
  for (const slow of [false, true]) {
    const x = await editing([A]);
    if (slow) await x.press('Speed on the whole clip');
    await x.press('Pause on kill 1');
    assert.match(x.title(), /^Pausekill 1/);
    await x.at(224.13);
    assert.match(x.title(), /^Pausekill 2, p7: off/, slow ? 'in slow motion' : 'at normal speed');
  }
});

test('a pause at the start of a clip is copied to the start of each other clip, once', async () => {
  const x = await editing([A, C]);
  x.p.seekItem(x.p.items()[1].id, 423); await wait(); x.p.splitAtPlayhead(); await wait();
  x.p.seekItem(x.p.items()[0].id, x.p.items()[0].start); await wait();
  await x.click('.ep-clip');
  await x.press('Pause on the whole clip');
  await x.press('Copy Pause to...'); await x.press('Every clip of the movie');
  assert.deepEqual(x.p.items().map((it) => it.speed?.holds?.length ?? 0), [1, 1, 0]);
  // (the only other thing in the movie is the second half of the same clip)
  const y = await editing([A]);
  y.p.seekItem(y.p.items()[0].id, 222); await wait(); y.p.splitAtPlayhead(); await wait(); y.p.seekItem(y.p.items()[0].id, y.p.items()[0].start); await wait(); await y.click('.ep-clip');
  await y.press('Pause on the whole clip');
  assert.equal(y.button('Copy Pause to...').disabled, true);
});

/** The lines in the box of a buildup, by what they are about. */
function ticks(x: Awaited<ReturnType<typeof editing>>) {
  const lines = x.el.querySelectorAll('.ep-part'), input = (i: number): SmallElement => lines[i].querySelector('input')!;
  return {
    say: lines.map((l, i) => `${input(i).checked ? 'x' : input(i).disabled ? '-' : 'o'} ${l.textContent}`),
    set: async (label: string, on: boolean) => { const i = lines.findIndex((l) => l.textContent.startsWith(label)), c = input(i); assert.ok(!c.disabled && c.checked !== on, label); c.checked = on; c.dispatchEvent(new SmallEvent('change')); await wait(); },
    change: async (label: string) => { const b = lines.find((l) => l.textContent.startsWith(label))?.querySelector('button'); assert.ok(b, `${label} can be changed`); b.click(); await wait(); },
  };
}

test('the box of a buildup has a tick for each part, and says why one cannot be there', async () => {
  const x = await editing([A]), raw = plain(x.p.items());
  await x.press('Add buildup');
  assert.deepEqual(ticks(x).say, ['x Who is leftThe picture stops, 3.2 sChange', 'x Map from aboveWhere everybody isChange', '- Long waits fastThere is none in this clip', 'x Players leftThe faces at the topChange', 'x How it endedThe picture stops, 3.2 sChange']
    .map((t, i) => t.replace(/[\d.]+ s/, ticks(x).say[i].match(/[\d.]+ s/)?.[0] ?? '')));
  const whole = plain(x.p.items()), all = [...x.p.buildupOn(A)].sort();
  // one part off and on again: one step each, the box stays, and nothing else changes
  await ticks(x).set('Map from above', false);
  assert.equal(x.of('camera').length, 0); assert.match(x.title(), /^Buildup/); assert.match(ticks(x).say[1], /^o /);
  assert.ok(x.p.timeIn(x.p.items()[0].id) !== null, 'the playhead is in the clip');
  x.p.undo(); await wait(); assert.equal(plain(x.p.items()), whole);
  x.p.redo(); await wait(); await ticks(x).set('Map from above', true);
  assert.equal(plain(x.p.items()), whole);
  // one after the other, until the clip is raw
  for (const label of ['Who is left', 'How it ended', 'Map from above', 'Players left']) await ticks(x).set(label, false);
  assert.equal(plain(x.p.items()), raw); assert.equal(x.title(), 'Buildupoff');
  assert.equal(x.button('Copy buildup to...').disabled, true); assert.equal(x.button('Put on').disabled, false);
  // the next one gets what was ticked last: with nothing ticked that is everything
  await x.press('Put on'); assert.deepEqual([...x.p.buildupOn(A)].sort(), all);
});

test('the buildup goes off and on with one button, and with Delete, while its box is open', async () => {
  const x = await editing([A, C]);
  await x.press('Add buildup');
  const mine = (): string => plain(x.p.items().filter((y) => y.clipId === A)), [it] = x.p.items(), hold = it.speed!.holds![0];
  x.p.changeHold(it.id, hold.id, { seconds: 5 }); x.p.commit(); await wait();
  const whole = mine();
  await x.press('Take off'); assert.equal(x.p.buildupOn(A).size, 0); assert.equal(x.title(), 'Buildupoff');
  await x.press('Put on'); assert.equal(mine(), whole, 'with its longer pause');
  assert.ok(x.p.canDelete()); assert.ok(await x.del());
  assert.equal(x.p.buildupOn(A).size, 0); assert.deepEqual(x.p.items().map((y) => y.clipId), [A, C], 'the clip itself is still there');
  await x.press('Put on'); assert.equal(mine(), whole);
  // the other clip gets the same parts
  await ticks(x).set('Players left', false); assert.equal(x.p.buildupOn(C).size, 0);
  await x.press('Copy buildup to...'); await x.press('Every clip of the movie');
  assert.deepEqual([...x.p.buildupOn(C)].sort(), [...x.p.buildupOn(A)].sort()); assert.ok(!x.p.buildupOn(C).has('faces') && x.p.buildupOn(C).has('asked'));
  x.p.undo(); await wait(); assert.equal(x.p.buildupOn(C).size, 0, 'one step');
});

test('"Change" opens the settings of a part, with the playhead on it', async () => {
  const x = await editing([A, C]);
  await x.press('Add buildup');
  for (const [label, row, title] of [['How it ended', 'pause', /^Pause/], ['Map from above', 'camera', /^Camera/], ['Who is left', 'pause', /^Pause/], ['Players left', 'alive', /^Players left/]] as const) {
    await ticks(x).change(label);
    assert.equal(x.p.openRow, row, label); assert.match(x.title(), title); assert.equal(x.p.buildupOpen, false);
    const t = x.p.timeIn(x.p.items()[0].id)!; assert.ok(t !== null, label);
    if (row === 'pause') { const own = x.p.selectedHold()!; assert.equal(own.hold.card?.kind, label === 'Who is left' ? 'situation' : 'result'); assert.ok(Math.abs(t - own.hold.time) < 0.01); }
    else { const e = x.p.selectedEffect()!.effect; assert.equal(e.type, row); assert.ok(t >= e.start && t <= e.end); }
    await x.press('Buildup'); assert.match(x.title(), /^Buildup/);
  }
  assert.ok(!x.el.querySelectorAll('.ep-part')[2].querySelector('button'), 'there is no long wait to change');
});

test('"Change" on the long waits is about how fast they go by', async () => {
  const x = await editing([], { kills: [{ t: 206, by: 6, dies: 2 }, { t: 207, by: 6, dies: 3 }, { t: 208, by: 6, dies: 4 }, { t: 210, by: 6, dies: 5 }, { t: 222, by: 1, dies: 6 }, { t: 246, by: 1, dies: 7 }, { t: 247, by: 1, dies: 8 }] });
  const h = x.p.all().find((y) => y.slot === 1 && y.kills.length === 3)!; assert.ok(h);
  x.p.removeItem(x.p.items()[0].id); x.p.keep(h.id, true); await wait();
  await x.press('Add buildup');
  assert.match(ticks(x).say[2], /^x Long waits fastFrom above, up to 4xChange$/);
  const wait4 = () => x.p.items().flatMap((it) => it.effects.filter((e) => e.type === 'camera' && e.start > 222).map((e) => speedAt(it.speed, (e.start + e.end) / 2)));
  // (one between two kills, and one until the round is over)
  const was = wait4(); assert.equal(was.length, 2); assert.ok(was.every((v) => v > 2), `${was}`);
  await ticks(x).change('Long waits fast');
  assert.equal(x.p.openRow, 'speed'); assert.match(x.title(), /^Speed/);
  // (the slider goes from 0.1x to 4x in even steps)
  const place = (v: number): number => Math.round((Math.log(v / 0.1) / Math.log(40)) * 1000);
  assert.equal(Number(x.slider('Speed').value), place(was[0]));
  x.slide('Speed', place(2)); await wait();
  assert.deepEqual(wait4(), [2, was[1]]);
  await x.press('Buildup'); assert.match(ticks(x).say[2], /^x /, 'it is a fast wait all the same');
  // off and on again: as it was changed
  await ticks(x).set('Long waits fast', false); assert.deepEqual(wait4(), []); await ticks(x).set('Long waits fast', true); assert.deepEqual(wait4(), [2, was[1]]);
});

test('the box says what the next buildup gets, and so does the button', async () => {
  const x = await editing([A, C]), note = () => x.el.querySelector('.ep-note')!.textContent;
  await x.press('Add buildup'); assert.equal(note(), 'The next buildup gets the same parts.');
  await x.click('.ep-clip', 1);
  await x.press('Add buildup'); await ticks(x).set('Players left', false); assert.equal(note(), 'The next buildup gets the same parts.');
  await x.click('.ep-clip', 0); await x.press('Buildup');
  assert.equal(note(), 'The next buildup gets the parts that you ticked last.');
  await x.press('Take off');
  assert.match(x.button('Add buildup').title, /Left out, as you ticked it last: Players left$/);
  await x.press('Put on'); await ticks(x).set('Players left', false); await ticks(x).set('Players left', true); await x.press('Take off');
  assert.doesNotMatch(x.button('Add buildup').title, /Left out/);
});

test('with "Players left" put on by hand the button still adds the buildup, and that row stays when it is taken off', async () => {
  const x = await editing([A, C]), on = (id: string) => [...x.p.buildupOn(id)].sort().join(), row = () => x.p.items()[0].effects.filter((e) => e.type === 'alive').length;
  await x.press('Players left on the whole clip');
  const before = plain(x.p.items()), long = x.p.movieLength();
  assert.equal(row(), 1); assert.equal(x.button('Add buildup').textContent, 'Add buildup'); assert.equal(x.button('Add buildup').disabled, false);
  await x.press('Add buildup');
  assert.equal(on(A), 'asked,ended,faces,map'); assert.equal(row(), 1); assert.ok(x.p.movieLength() > long + 5, 'one sees it at once');
  assert.match(x.title(), /^Buildup/); assert.equal(x.button('Buildup').textContent, 'Buildup');
  x.p.undo(); await wait(); assert.equal(plain(x.p.items()), before, 'one step'); x.p.redo(); await wait();
  await x.press('Take off'); assert.equal(plain(x.p.items()), before, 'the row that was there stays');
  assert.equal(x.button('Add buildup').textContent, 'Add buildup');
  await x.press('Take off'); assert.equal(row(), 0, 'and goes when that is all there is');
});

test('ticks that somebody has taken away leave the next clip a buildup, and "Tick all" puts everything on again', async () => {
  const x = await editing([A, C]), on = (id: string) => [...x.p.buildupOn(id)].sort().join(), note = () => x.el.querySelector('.ep-note')!.textContent;
  const mine = () => plain(x.p.items().filter((y) => y.clipId === A)), all = () => x.el.querySelectorAll('button').filter((b) => b.textContent === 'Tick all').length;
  await x.press('Add buildup'); assert.equal(all(), 0, 'nothing is missing');
  const [it] = x.p.items(); x.p.changeHold(it.id, it.speed!.holds![0].id, { seconds: 6 }); x.p.commit(); await wait();
  const whole = mine();
  for (const label of ['Who is left', 'Map from above', 'How it ended']) await ticks(x).set(label, false);
  assert.equal(on(A), 'faces'); assert.equal(all(), 1); assert.equal(note(), 'The next buildup gets all parts.');
  const few = mine();
  await x.press('Tick all'); assert.equal(mine(), whole, 'with the longer pause'); assert.equal(all(), 0); assert.equal(note(), 'The next buildup gets the same parts.');
  x.p.undo(); await wait(); assert.equal(mine(), few, 'one step');
  // the other clip: nobody has taken anything away there
  await x.click('.ep-clip', 1); assert.doesNotMatch(x.button('Add buildup').title, /Left out/);
  await x.press('Add buildup'); assert.equal(on(C), on(C).includes('waits') ? 'asked,ended,faces,map,waits' : 'asked,ended,faces,map');
  // and the first one again, whose button adds what is missing
  await x.click('.ep-clip', 0); await x.press('Add buildup'); assert.equal(on(A), 'asked,ended,faces,map');
});

test('"Buildup" shows the first picture of it', async () => {
  const x = await editing([A, C]);
  await x.press('Add buildup'); const [it] = x.p.items(), hold = it.speed!.holds![0];
  await x.at(it.end - 1); x.p.openRow = 'camera'; x.p.emit(); await wait();
  assert.ok(!/^Buildup/.test(x.title()));
  await x.press('Buildup'); assert.match(x.title(), /^Buildup/); assert.ok(Math.abs(x.p.timeIn(it.id)! - hold.time) < 0.01, `${x.p.timeIn(it.id)}`);
  // after a click on the clip in the row at the top, Delete is about the buildup all the same
  await x.click('.ep-clip', 0); await x.press('Buildup'); await x.del();
  assert.deepEqual([x.p.items().length, x.p.buildupOn(A).size], [2, 0]);
});

test('a clip with nothing to tell says so', async () => {
  const x = await editing([A]), h = x.p.clipOf(x.p.items()[0])!, kill = h.kills[0].time;
  x.p.trimClip(h, kill - 0.3, kill + 0.4); x.p.commit(); await wait();
  assert.equal(x.p.canBuildUp(A), false); assert.equal(x.p.addBuildup(A), false);
  assert.match(x.button('There is nothing to tell').title, /shorter than a second/); assert.equal(x.button('There is nothing to tell').textContent, 'Add buildup');
});

test('the fly camera does not begin in the sky when the playhead is on the map from above', async () => {
  const x = await editing([A]);
  await x.press('Add buildup');
  const it = x.p.items()[0], map = it.effects.find((e) => e.type === 'camera' && e.mode === 'above')!;
  await x.at((map.start + map.end) / 2);
  assert.equal(x.p.pieceOf(it.id)!.cameraAt((map.start + map.end) / 2).mode, 'free');
  x.p.setFly(true); await wait();
  const cam = x.app.state.camera as { mode: string; origin: number[] };
  assert.equal(cam.mode, 'free'); assert.ok(Math.abs(cam.origin[2]) < 1000, `${cam.origin}`);
});

test('a pause is put on by its slider in one step, and the one with how it ended can go to other kills', async () => {
  const x = await editing([A]), holds = () => x.p.items()[0].speed?.holds ?? [];
  await x.click('.ep-bh', 0); await x.press('Pause is a line') .catch(() => { /* no such button: the line is opened by its name */ });
  x.p.openRow = 'pause'; x.p.emit(); await wait();
  const was = JSON.stringify(x.p.items());
  x.slide('Length', 4, 5); await wait();
  assert.deepEqual(holds().map((h) => h.seconds), [5]);
  x.p.undo(); await wait();
  assert.equal(JSON.stringify(x.p.items()), was, 'one step');
  x.p.redo(); await wait();
  await x.press('How it ended');
  await x.press('Copy Pause to...'); await x.press('The other kills of this clip');
  assert.deepEqual(holds().map((h) => [h.seconds, h.card]), [[5, { kind: 'result' }], [5, { kind: 'result' }]]);
});

// ---------------------------------------------------------------- kills in quick succession, trims, playing

const QUICK: DemoSpec = { kills: [220, 220.5, 221, 221.5, 222].map((t, i) => ({ t, by: 1, dies: 6 + i })) };

test('copied to kills in quick succession nothing gets lost: every kill has it, the first one too', async () => {
  for (const row of LINES) {
    const x = await editing([], QUICK), name = ROW_LABEL[row], it = x.p.items()[0];
    await x.press(`${name} on kill 1`);
    const edges = (): [number, number] => { const e = partsOf(row, it)[0]; return [e.start, e.end]; };
    const first = row === 'speed' ? it.speed!.points.map((k) => [k.time, k.speed]) : edges();
    await x.press(`Copy ${name} to...`);
    await x.press('The other kills of this clip');
    const parts = partsOf(row, it), clip = x.p.clipOf(it)!;
    for (const k of clip.kills) assert.ok(parts.some((p) => k.time >= p.start - 0.02 && k.time <= p.end + 0.02), `${name} on the kill at ${k.time}`);
    if (row === 'speed') { assert.deepEqual(it.speed!.points.slice(0, 4).map((k) => [k.time, k.speed]), first); assert.ok(parts.every((p) => p.speed === 0.5), 'not slower and slower'); }
    else {
      assert.deepEqual(edges(), first);
      for (let i = 1; i < parts.length; i++) assert.ok(parts[i].start >= parts[i - 1].end - 0.002, `${name}: one after the other`);
    }
    // the board has a square for every one of them, and none is empty
    assert.equal(x.el.querySelectorAll('.ep-cell').filter((b) => b.title.startsWith(`${name} on kill`)).length, 0, name);
  }
});

test('the speed of one kill does not change that of another, and Delete takes only the slow motion', async () => {
  const x = await editing(), pts = () => x.p.items()[0].speed?.points.map((k) => k.speed) ?? [];
  await x.click('.ep-clip');
  await x.press('Speed on kill 1');
  await x.click('.ep-bh', 1);
  x.slide('Speed', 436, 420, 360, 300);
  await wait();
  const now = pts();
  assert.equal(now.length, 8);
  assert.deepEqual([now[1], now[2]], [0.5, 0.5], 'kill 1');
  assert.ok(now[5] < 0.35 && now[5] === now[6], 'kill 2');
  assert.equal(await x.del(), true);
  assert.deepEqual([x.p.items().length, pts().length], [2, 4]);
});

test('slow motion that a trim has cut goes as a whole, and what the trim hides elsewhere stays', async () => {
  const x = await editing([A]), it = () => x.p.items()[0];
  await x.press('Speed on kill 1');
  await x.press('Speed on kill 2');
  const { start, end } = it();
  // the end is trimmed so far that only kill 1 is left
  x.p.trimItem(it().id, 'end', 222);
  x.p.commit();
  await wait();
  await x.click('.ep-bh');
  await x.press('Take off');
  x.p.trimItem(it().id, 'end', end);
  x.p.commit();
  await wait();
  assert.deepEqual(partsOf('speed', it()).map((p) => p.speed), [0.5], 'kill 2 is still slow');
  // the start is trimmed into the slow part of kill 2
  x.p.trimItem(it().id, 'start', 224);
  x.p.commit();
  await wait();
  await x.click('.ep-bh');
  await x.press('Take off');
  x.p.trimItem(it().id, 'start', start);
  x.p.commit();
  assert.deepEqual(partsOf('speed', it()), [], 'nothing of it is left behind');
});

test('put on the whole clip again it covers the clip as it is now', async () => {
  const x = await editing([A]);
  await x.press('Motion blur on the whole clip');
  x.slide('Amount', 0.8);
  await wait();
  await x.press('Take off');
  x.p.trimItem(x.p.items()[0].id, 'start', 215);
  x.p.trimItem(x.p.items()[0].id, 'end', 230);
  x.p.commit();
  await wait();
  await x.press('Motion blur on the whole clip');
  const e = x.of('blur')[0] as Extract<HighlightEffect, { type: 'blur' }>;
  assert.deepEqual([e.start, e.end, e.shutter], [215, 230, 0.8]);
});

test('a new key between two zooms does not cover the later one', async () => {
  const x = await editing([A]);
  await x.press('Zoom on kill 1');
  await x.press('Zoom on kill 2');
  await x.at(221.5);
  x.p.addFovKey();
  await wait();
  const zooms = x.of('fov').sort((a, b) => a.start - b.start);
  assert.equal(zooms.length, 3);
  assert.equal(zooms[1].end, zooms[2].start);
});

test('pressed on the strip of cameras where the last pause is: the playhead goes into the pause', async () => {
  const x = await editing(), { p } = x, item = p.items()[0];
  p.addHold({ kind: 'result' }, { item, demo: item.end }); await wait(); x.panel.update();
  const { strip } = x.panel as unknown as { strip: { blocks: { a: number; b: number; box: SmallElement }[]; scrub(x: number): void } }, piece = p.pieceOf(item.id)!;
  // (the small page has no layout: the strip is 400 wide)
  const wide = (): void => { for (const { a, b, box } of strip.blocks) box.getBoundingClientRect = () => ({ left: (400 * a) / piece.duration, right: (400 * b) / piece.duration, width: (400 * (b - a)) / piece.duration, top: 0, bottom: 40, height: 40 }); };
  for (const t of [1, piece.duration - 2.5, piece.duration - 0.5]) { wide(); strip.scrub((400 * t) / piece.duration); await wait(); assert.ok(Math.abs(p.outTime() - piece.outStart - t) < 0.02, `${p.outTime() - piece.outStart} instead of ${t}`); }
});

test('while the movie plays the buttons are for the camera the panel shows', async () => {
  const x = await editing(), cams = () => shotsOf(x.p.items()[0]).map((s) => s.effect?.mode ?? 'pov');
  await x.at(219);
  addCamera(x.p);
  await wait();
  setCamera(x.p, x.app.timeline as never, 'follow');
  await x.at(222);
  addCamera(x.p);
  await wait();
  setCamera(x.p, x.app.timeline as never, 'orbit');
  await wait();
  assert.match(x.title(), /^CameraOrbit/);
  x.app.play();
  x.p.seekItem(x.p.items()[1].id, 420);
  await wait();
  await x.press('Remove');
  x.app.pause();
  assert.deepEqual(cams(), ['pov', 'follow']);
});

test('a menu that is open goes when the movie changes under it', async () => {
  const x = await editing([A]), open = () => page.body.querySelectorAll('.ep-menu').length;
  await x.press('X-ray on kill 1');
  await x.press('Add camera');
  assert.equal(open(), 1);
  x.p.undo();
  await wait();
  assert.equal(open(), 0);
  await x.press('Add camera');
  x.app.set({ screen: 'clips' });
  await wait();
  assert.equal(open(), 0);
});

test('one step to undo: the same transition everywhere', async () => {
  const x = await editing([A, C, D]);
  await x.click('.ep-join');
  await x.press('Whip pan');
  await x.press('Copy transition to...');
  await x.press('Between all clips of the movie');
  assert.deepEqual(x.p.items().slice(1).map((it) => it.transitionIn), ['whip', 'whip']);
  x.p.undo();
  assert.deepEqual(x.p.items().slice(1).map((it) => it.transitionIn), ['whip', 'cut']);
});

test('Delete that is held down takes one clip, not one after the other', async () => {
  const x = await editing([A, C, D]);
  const t = x.tab('.ep-clip');
  t.press('Delete');
  await wait();
  x.active().press('Delete', { repeat: true });
  x.active().press('Delete', { repeat: true });
  await wait();
  assert.equal(x.p.items().length, 2);
});

test('a kill right after another one is seen once more itself', async () => {
  const x = await editing([], { kills: [{ t: 222.95, by: 1, dies: 6 }, { t: 223, by: 1, dies: 7 }, { t: 226, by: 1, dies: 8 }] });
  await x.click('.ep-bh', 1);
  await x.press('Add camera');
  await x.press('Kill 2 through p7\'s eyes');
  const again = x.p.items()[1];
  assert.ok(again.start < 222.6 && again.end > 223.3, `${again.start} to ${again.end}`);
});

test('a camera that is flown: from the menu to the first keyframe', async () => {
  const x = await editing([A]);
  await x.at(221);
  await x.press('Add camera');
  await x.press('A camera that you fly yourself');
  await wait();
  assert.equal(x.p.fly, true);
  assert.match(x.title(), /^CameraStill camera/);
  assert.deepEqual(shotsOf(x.p.items()[0]).map((s) => s.effect?.mode ?? 'pov'), ['pov', 'path']);
  x.p.undo();
  await wait();
  assert.equal(x.effects().length, 0, 'one step');
  // on a marked range it is as long as that
  x.p.setFly(false);
  x.p.range = { a: 2, b: 4 };
  x.p.emit();
  await wait();
  const [mark] = x.p.marked();
  await x.press('Add camera');
  await x.press('A camera that you fly yourself');
  await wait();
  const e = x.of('camera')[0];
  assert.ok(x.of('camera').length === 1 && Math.abs(e.start - mark.start) < 0.01 && Math.abs(e.end - mark.end) < 0.01);
});

test('how long a camera lasts: the first line of its settings, by slider and by number', async () => {
  const x = await editing([A]);
  assert.equal(x.el.querySelectorAll('.ep-group input').length, 0);
  await x.click('.ep-cam');
  assert.ok(!x.el.querySelectorAll('.ep-line').some((l) => l.textContent.startsWith('Length')), 'the clip alone has none');
  await x.click('.ep-bh', 1);
  await x.press('Add camera');
  await x.press('Look at p7 before kill 2');
  assert.match(x.title(), /^CameraOn p7, 2\.4 s$/);
  assert.ok(x.el.querySelectorAll('.ep-group .ep-line')[0].textContent.startsWith('Length'));
  const cam = () => x.of('camera')[0], { end } = cam(), before = JSON.stringify(x.p.items());
  const number = () => x.el.querySelectorAll('.ep-num').find((i) => i.getAttribute('aria-label') === 'Length, value')!;
  assert.equal(number().value, '2.4 s');
  const strip = () => x.el.querySelectorAll('.ep-cam').map((b) => b.getAttribute('aria-label')!.replace(/^.*?: /, ''));
  // the strip and the title show it while the slider is still held
  const slider = x.slider('Length');
  slider.value = '1000';
  slider.dispatchEvent(new SmallEvent('input'));
  assert.ok(slider.isConnected);
  assert.ok(x.title() !== 'CameraOn p7, 2.4 s' && strip().length === 2, `${x.title()}; ${strip().join('; ')}`);
  slider.dispatchEvent(new SmallEvent('change'));
  await wait();
  number().value = '1,5';
  number().dispatchEvent(new SmallEvent('change'));
  await wait();
  assert.match(x.title(), /^CameraOn p7, 1\.5 s$/);
  assert.deepEqual([cam().end, +(cam().end - cam().start).toFixed(2)], [end, 1.5]);
  assert.equal(strip()[1], 'On p7, 1.5 seconds');
  x.p.undo();
  x.p.undo();
  await wait();
  assert.equal(JSON.stringify(x.p.items()), before, 'two steps to undo');
  // an arrow key is a tenth of a second, and the slider keeps the keyboard
  for (const n of [0, 1]) { x.slider('Length'); const t = n ? x.active() : x.tab('.ep-group input'); t.press('ArrowRight'); await wait(); }
  assert.match(x.title(), /^CameraOn p7, 2\.6 s$/);
  assert.equal(x.active().getAttribute('aria-label'), 'Length');
  x.active().press('ArrowLeft'); await wait();
  assert.match(x.title(), /^CameraOn p7, 2\.5 s$/);
  // (the settings below it are not put back by a length that is changed after them)
  x.slide('Distance', 200);
  x.slide('Length', 300);
  await wait();
  assert.equal((cam() as { move?: { distance?: number } }).move?.distance, 200);
});

test('the menu says how long a new camera lasts, and says so again the next time', async () => {
  const stored = new Map<string, string>();
  Object.assign(globalThis, { localStorage: { getItem: (k: string) => stored.get(k) ?? null, setItem: (k: string, v: string) => { stored.set(k, v); } } });
  const x = await editing([A]), long = () => { const s = shotsOf(x.p.items()[0]).find((y) => y.effect)!; return +(s.end - s.start).toFixed(2); };
  const on = () => page.body.querySelectorAll('.ep-menupick .is-active').map((b) => b.textContent);
  await x.click('.ep-bh', 1);
  await x.press('Add camera');
  assert.deepEqual(on(), ['Auto']);
  assert.equal((page.activeElement as SmallElement).textContent, 'Fly into the player\'s eyes before kill 2', 'the first camera has the keyboard');
  // the values are one stop on the way up, left and right go through them
  (page.activeElement as SmallElement).press('ArrowUp');
  assert.equal((page.activeElement as SmallElement).textContent, 'Auto');
  (page.activeElement as SmallElement).press('ArrowRight');
  assert.deepEqual([on(), (page.activeElement as SmallElement).textContent], [['1 s'], '1 s']);
  await x.press('3 s');
  assert.deepEqual(on(), ['3 s']);
  assert.equal(page.body.querySelectorAll('.ep-menu').length, 1, 'the menu stays open');
  await x.press('Fly into the player\'s eyes before kill 2');
  assert.equal(long(), 3);
  x.p.undo();
  await x.at(220);
  await x.press('Add camera');
  assert.deepEqual(on(), ['3 s'], 'remembered');
  await x.press('Another camera (N)');
  assert.equal(long(), 3);
  x.p.undo();
  await x.at(220);
  await x.press('Add camera');
  await x.press('A camera that you fly yourself');
  assert.equal(long(), 3);
  x.p.undo();
  x.p.setFly(false);
  // the key N is from here to the next camera, whatever the menu says
  await x.at(220);
  addCamera(x.p);
  assert.equal(long(), +(x.p.items()[0].end - 220).toFixed(2));
  x.p.undo();
  await wait();
  await x.click('.ep-bh', 0);
  await x.press('Add camera');
  await x.press('1 s');
  await x.press('Kill 1 through p6\'s eyes');
  const again = x.p.items()[1];
  assert.ok(Math.abs(x.p.itemOutLength(again) - 1) < 0.01 && again.start < 220.04 && again.end > 220.04);
  delete (globalThis as { localStorage?: unknown }).localStorage;
});

test('while a video is made nothing in the panel can be reached', async () => {
  const x = await editing([A]), it = x.p.items()[0].id;
  x.p.exporting = true;
  x.p.emit();
  assert.equal((x.el as unknown as { inert: boolean }).inert, true);
  x.p.setTransition(it, 'fade');
  assert.equal(x.p.items()[0].transitionIn, 'cut');
  x.p.exporting = false;
  x.p.emit();
  assert.equal((x.el as unknown as { inert: boolean }).inert, false);
});

test('a marker can be taken away with Reset clip right after it was put', async () => {
  const x = await editing([A]);
  await x.at(221);
  assert.ok(x.button('Reset clip').disabled);
  x.p.addMarkerAtPlayhead();
  await wait();
  assert.ok(!x.button('Reset clip').disabled);
});
