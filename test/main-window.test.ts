// The main window (src/ui/mainwindow.ts) and the right column of the Clips screen (src/highlights/panel.ts) on a
// small page: which screens can be shown, and a question that goes away with the demo it is about.
//   node test/main-window.test.ts
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { smallPage, SmallElement } from './small-dom.ts';

// (style sheets mean nothing here, and the optional modules are not loaded)
registerHooks({
  load(url, context, next) {
    if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true };
    if (url.endsWith('/src/app/modules.ts')) return { format: 'module', source: 'export const loadModule = async () => { throw new Error("not here"); };', shortCircuit: true };
    return next(url, context);
  },
});
smallPage();
const { openStand } = await import('./view-stand.ts');
const { NO_GAME } = await import('../src/app/app.ts');
const { MainWindow } = await import('../src/ui/mainwindow.ts');
const { ViewArea } = await import('../src/ui/viewarea.ts');
const { Project } = await import('../src/highlights/project.ts');
const { ClipsPanel } = await import('../src/highlights/panel.ts');
const { openDemo } = await import('../src/app/loaddemo.ts');

const el = (x: unknown) => x as SmallElement;
const body = () => (globalThis as unknown as { document: { body: SmallElement } }).document.body;

test('the Edit screen needs a demo; the Export screen needs one or something in the queue', async () => {
  const { app, tl, audio } = await openStand({ demo: false });
  Object.assign(app.viewer, { canvas: new SmallElement('canvas') });
  const w = new MainWindow(app, { openBrowser() {}, openSample() {}, findGame() {}, openSettings() {}, openFile() {} });
  const can = () => el(w.el).querySelector('.studio-screens')!.children.filter((b) => !b.disabled).map((b) => b.textContent);
  assert.deepEqual(can(), ['Clips']);
  app.exportsWait = true;
  app.emit('state');
  assert.deepEqual(can(), ['Clips', 'Export']);
  app.exportsWait = false;
  app.emit('state');
  assert.deepEqual(can(), ['Clips']);
  app.setDemo(tl, null, audio, 'mock.dem');
  assert.deepEqual(can(), ['Clips', 'Edit', 'Export']);
});

test('without a demo the start screen goes on in the view, and it opens the list of demos', async () => {
  const s = await openStand({ demo: false }), { app, tl, audio } = s;
  Object.assign(app.viewer, { canvas: new SmallElement('canvas') });
  const opened: string[] = [];
  const view = el(new MainWindow(app, { openBrowser() { opened.push('demos'); }, openSample() { opened.push('sample'); }, findGame() { opened.push('game'); }, openSettings() {}, openFile() {} }).view.el), empty = view.querySelector('.view-empty')!;
  // the same words as electron/splash/index.html, which cannot import them
  const start = readFileSync(new URL('../electron/splash/index.html', import.meta.url), 'utf8');
  const [first, last] = empty.querySelector('.view-empty-title')!.children.map((x) => x.textContent);
  assert.ok(start.includes(`<div class="name">${first}</div>`) && start.includes(`<div class="sub">${last}</div>`), `${first} / ${last}`);
  const date = (x: SmallElement) => x.querySelector('.is-date')!.textContent;
  assert.ok(date(empty) && start.includes(`${date(empty)} &middot; v`), date(empty));
  for (const b of empty.querySelectorAll('button')) b.click();
  assert.deepEqual(opened, ['game', 'demos', 'sample']);
  // the installed program says its version
  Object.assign(globalThis, { kzds: { version: '9.8.7' } });
  assert.equal(date(el(new ViewArea(app, '16:9', { openDemos() {}, openSample() {}, findGame() {} }).el)), `${date(empty)} \u00b7 v9.8.7`);
  Object.assign(globalThis, { kzds: undefined });
  // app.css shows it only without this
  s.run(1);
  assert.equal(view.classList.contains('has-demo'), false);
  app.setDemo(tl, null, audio, 'mock.dem');
  s.run(1);
  assert.equal(view.classList.contains('has-demo'), true);
});

test('without the game the view says only that, with a button for it, and no word about every file', async () => {
  const s = await openStand(), { app } = s;
  Object.assign(app.viewer, { canvas: new SmallElement('canvas') });
  let asked = 0;
  const view = el(new MainWindow(app, { openBrowser() {}, openSample() {}, findGame() { asked++; }, openSettings() {}, openFile() {} }).view.el);
  const says = () => { s.run(1); return view.querySelector('.view-notes')!.children.map((x) => x.textContent); };
  app.problems.map = 'Map de_dust2 not shown: no file';
  app.problems.hud = 'HUD: no file';
  assert.deepEqual([says(), view.classList.contains('no-game')], [['Map de_dust2 not shown: no file', 'HUD: no file'], false]);
  app.problems.game = NO_GAME;
  assert.deepEqual([says(), view.classList.contains('no-game')], [[`${NO_GAME}Find the game...`], true]);
  view.querySelector('.view-notes')!.querySelector('button')!.click();
  assert.equal(asked, 1);
});

test('one button shows the way on: a video of the picked clip, and the movie once a clip is kept', async () => {
  const { app } = await openStand();
  Object.assign(app, { fs: { read: async () => null, readText: async () => null } });
  const project = new Project(app);
  for (let i = 0; i < 100 && !project.ready; i++) await new Promise((r) => { setTimeout(r, 10); });
  const panel = el(new ClipsPanel(app, project, { show() {}, busy: () => false } as never).el);
  const way = () => panel.querySelectorAll('.is-next-step').map((b) => b.textContent);
  assert.deepEqual(way(), []);
  assert.match(panel.textContent, /Click a clip to play it\. "Export this clip\.\.\." then makes a video of it\./);
  const clip = project.addManual(500, 508)!;
  project.select(clip.id);
  assert.deepEqual(way(), ['Export this clip...']);
  project.keep(clip.id, true);
  assert.deepEqual(way(), ['Edit movie']);
  project.keep(clip.id, false);
  assert.deepEqual(way(), ['Export this clip...']);
});

test('the picked clip can be shared when there is a clip site, and the yellow button stays the export', async () => {
  const { app } = await openStand();
  Object.assign(app, { fs: { read: async () => null, readText: async () => null } });
  const project = new Project(app);
  for (let i = 0; i < 100 && !project.ready; i++) await new Promise((r) => { setTimeout(r, 10); });
  let hear = (): void => {};
  const started: unknown[] = [], sharing = { open: false, on: (f: () => void) => { hear = f; }, start: (t: unknown) => { started.push(t); }, hint: () => '' };
  const thumbs = { show() {}, busy: () => false } as never;
  const panel = el(new ClipsPanel(app, project, thumbs, sharing as never).el), clip = project.addManual(500, 508)!;
  project.select(clip.id);
  const buttons = () => panel.querySelector('.hl-tools')!.querySelectorAll('button').map((b) => `${b.textContent}${b.disabled ? ' (off)' : ''}${b.classList.contains('is-next-step') ? ' <' : ''}`);
  assert.deepEqual(buttons().slice(-1), ['Export this clip... <']);
  assert.ok(!el(new ClipsPanel(app, project, thumbs).el).textContent.includes('Share'));
  sharing.open = true;
  hear();
  assert.deepEqual(buttons().slice(-2), ['Export this clip... <', 'Share this clip...']);
  panel.querySelectorAll('button').find((b) => b.textContent === 'Share this clip...')!.click();
  assert.deepEqual(started, [{ kind: 'clip', id: clip.id }]);
  project.exporting = true;
  project.emit();
  assert.deepEqual(buttons().slice(-1), ['Share this clip... (off)']);
  // what is shared of a clip and of the movie, whatever the Export screen shows
  assert.deepEqual([project.jobOf({ kind: 'clip', id: clip.id })?.clips.map((c) => [c.demoStart, c.demoEnd]), project.jobOf({ kind: 'movie' })], [[[500, 508]], null]);
});

test('without a demo Tab goes from button to button; with one it is the scoreboard', async () => {
  const { app, tl, audio } = await openStand({ demo: false });
  Object.assign(app.viewer, { canvas: new SmallElement('canvas') });
  new MainWindow(app, { openBrowser() {}, openSample() {}, findGame() {}, openSettings() {}, openFile() {} });
  assert.deepEqual([body().press('Tab').defaultPrevented, app.scoreboardHeld], [false, false]);
  app.setDemo(tl, null, audio, 'mock.dem');
  body().press('Tab');
  assert.equal(app.scoreboardHeld, true);
  app.scoreboardHeld = false;
});

test('the question about a clip goes away when another demo begins to open, and the clip stays', async () => {
  const { app } = await openStand();
  Object.assign(app, { fs: { read: async () => null, readText: async () => null } });
  const project = new Project(app);
  for (let i = 0; i < 100 && !project.ready; i++) await new Promise((r) => { setTimeout(r, 10); });
  const clip = project.addManual(500, 508)!;
  const panel = el(new ClipsPanel(app, project, { show() {}, busy: () => false } as never).el);
  project.select(clip.id);
  const press = (at: SmallElement, text: string) => at.querySelectorAll('.vg-button').find((b) => b.textContent === text)!.click();
  const questions = () => body().querySelectorAll('.vg-frame').filter((f) => f.textContent.includes('Delete this clip you added?'));
  press(panel, 'Remove clip');
  assert.equal(questions().length, 1);
  const { error } = console;
  console.error = () => {};
  assert.equal(await openDemo(app, { kind: 'file', file: new File(['no demo'], 'x.dem') }), 'failed');
  console.error = error;
  assert.equal(questions().length, 0);
  assert.ok(project.byId(clip.id));
  // and without that it does what it says
  press(panel, 'Remove clip');
  press(questions()[0], 'Remove');
  await new Promise((r) => { setTimeout(r, 5); });
  assert.equal(project.byId(clip.id), null);
});
