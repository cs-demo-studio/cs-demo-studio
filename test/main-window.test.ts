// The main window (src/ui/mainwindow.ts) and the right column of the Clips screen (src/highlights/panel.ts) on a
// small page: which screens can be shown, and a question that goes away with the demo it is about.
//   node test/main-window.test.ts
import assert from 'node:assert/strict';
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
const { MainWindow } = await import('../src/ui/mainwindow.ts');
const { Project } = await import('../src/highlights/project.ts');
const { ClipsPanel } = await import('../src/highlights/panel.ts');
const { openDemo } = await import('../src/app/loaddemo.ts');

const el = (x: unknown) => x as SmallElement;
const body = () => (globalThis as unknown as { document: { body: SmallElement } }).document.body;

test('the Edit screen needs a demo; the Export screen needs one or something in the queue', async () => {
  const { app, tl, audio } = await openStand({ demo: false });
  Object.assign(app.viewer, { canvas: new SmallElement('canvas') });
  const w = new MainWindow(app, { openBrowser() {}, openSettings() {}, openFile() {} });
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
