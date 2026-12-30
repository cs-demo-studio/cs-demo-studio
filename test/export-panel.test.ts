// The Export screen's own column (src/export/panel.ts) on a small page: how large the video will be, which sizes
// and frame rates can be picked when the encoder refuses them or its tries go wrong, and a queue that cannot
// be saved. Encoders, project and clock are stand-ins.
//   node test/export-panel.test.ts
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { after, beforeEach, test } from 'node:test';
import type { RenderJob } from '../src/highlights/types.ts';
import { app as standApp, Canvas, card, clock, encoding, job, pause, reset, server, timeline } from './export-stand.ts';
import { SmallElement, smallPage } from './small-dom.ts';

registerHooks({ load: (url, context, next) => (url.endsWith('.css') ? { format: 'module', source: '', shortCircuit: true } : next(url, context)) });
smallPage();
(globalThis.document as unknown as { createElement(tag: string): unknown }).createElement = (tag) => (tag === 'canvas' ? new Canvas() : new SmallElement(tag));
const { ExportPanel } = await import('../src/export/panel.ts');
const { forgetEncoders, leaveHardware } = await import('../src/clips/mp4/webcodecs.ts');
type Args = ConstructorParameters<typeof ExportPanel>;

const { info, warn } = console;
clock.install();
after(() => { clock.uninstall(); Object.assign(console, { info, warn }); });
beforeEach(() => { reset(); forgetEncoders(); console.info = console.warn = () => {}; });

type RenderOutput = RenderJob['output'];
interface Screen { panel: InstanceType<typeof ExportPanel>; output: () => RenderOutput; pick(o: Partial<RenderOutput>): void; show(screen: string): void; change(what: object): void; text(): string; options(field: string): string[]; problem: { text: string }; queue: Record<string, unknown> }

function open(output: Partial<RenderOutput> = {}, over: Record<string, unknown> = {}, sharing?: unknown): Screen {
  const said = new Set<() => void>(), problem = { text: '' };
  const emit = () => { for (const f of said) f(); };
  const app = { ...standApp(server()), state: { screen: 'export', demoPath: 'x.dem' }, on: (_: string, f: () => void) => { said.add(f); }, ...over } as Record<string, unknown> & { state: object };
  Object.defineProperty(app, 'viewer', { value: standApp(null).viewer });
  const project = {
    ready: true, waitText: '', exporting: false, format: 'mp4', target: { kind: 'movie' } as { kind: string; id?: string }, output: { width: 1920, height: 1080, fps: 60, crf: 18, ...output } as RenderOutput,
    items: () => [], byId: (id: string) => ({ id, playerName: 'rook', badges: ['3K'], round: 1, liveRound: 1, kind: 'multi', kills: [] }), clipOf: () => null, movieLength: () => 45,
    targetParts: () => [], targetJob: (): RenderJob => job(8, project.output, { speed: { points: [{ id: 's', time: 100, speed: 0.8, easeIn: 0, easeOut: 0 }], keepLength: false } }), targetName: () => 'x',
    on: (f: () => void) => { said.add(f); }, setOutput(o: Partial<RenderOutput>) { project.output = { ...project.output, ...o }; emit(); },
  };
  const queue: Record<string, unknown> = { entries: [], running: false, on: (f: () => void) => { said.add(f); }, nowOpen: () => ({ path: 'x.dem', fromFile: false, size: 0 }), problem: () => problem.text, renderable: () => 0, blocked: () => '' };
  const panel = new ExportPanel(app as unknown as Args[0], project as unknown as Args[1], queue as unknown as Args[2], sharing as Args[3]);
  const el = panel.el as unknown as SmallElement;
  return {
    panel, problem, queue,
    output: () => project.output,
    pick: (o) => project.setOutput(o),
    show(screen) { app.state = { ...app.state, screen }; emit(); },
    change(what) { Object.assign(project, what); emit(); },
    text: () => el.textContent,
    options(field) {
      const row = el.querySelectorAll('.hl-field').find((r) => r.children[0]?.textContent === field);
      assert.ok(row, `there is no "${field}"`);
      return row.querySelectorAll('option').map((o) => `${o.textContent}${o.disabled ? ' (off)' : ''}${o.selected ? ' <' : ''}`);
    },
  };
}
const checked = (ms = 60_000) => clock.run(pause(ms));
const off = (list: string[]): string[] => list.filter((x) => x.includes('(off)')).map((x) => x.replace(/ \(off\).*/, ''));

test('the length and the size of the video are next to the Export button, and that one is in the corner', async () => {
  const s = open();
  await checked();
  assert.match(s.text(), /0:45, about 108 MBAdd to queueExport movie/);
  s.pick({ crf: 6 });
  assert.match(s.text(), /0:45, about 430 MB/);
  s.pick({ crf: 18, width: 3840, height: 2160 });
  assert.match(s.text(), /0:45, about 304 MB/);
  // a clip: with its slow motion
  s.pick({ width: 1920, height: 1080 });
  s.change({ target: { kind: 'clip', id: 'a' } });
  assert.match(s.text(), /0:10, about 24 MBAdd to queueExport clip/);
  s.change({ format: 'dem' });
  assert.doesNotMatch(s.text(), /about/, 'a demo file has no bit rate');
  s.change({ format: 'mp4', target: { kind: 'movie' }, movieLength: () => 0 });
  assert.doesNotMatch(s.text(), /about/);
});

test('a step of a drag that changes nothing one can read builds nothing anew', async () => {
  const s = open();
  await checked();
  const button = () => (s.panel.el as unknown as SmallElement).querySelectorAll('.is-next-step')[0];
  const before = button();
  assert.ok(before);
  for (const seconds of [45.01, 45.02, 45.03]) s.change({ movieLength: () => seconds });
  assert.equal(button(), before);
  s.change({ movieLength: () => 60 });
  assert.notEqual(button(), before);
  assert.match(s.text(), /1:00, about/);
});

test('what the encoder refuses is greyed out, and the settings move to the nearest format', async () => {
  encoding.supports = (c) => c.width * c.height * c.framerate! <= 1920 * 1080 * 120;
  const s = open({ width: 3840, height: 2160, fps: 60 });
  assert.match(s.text(), /Checking what this PC's video encoder can do/);
  await checked();
  assert.deepEqual([s.output().width, s.output().fps], [3840, 30]);
  assert.deepEqual(off(s.options('Frame rate')), ['60 fps', '120 fps', '240 fps']);
  assert.match(s.text(), /Greyed out sizes and frame rates are more than/);
  assert.doesNotMatch(s.text(), /could not be checked/);
});

test('a try that went wrong is made again a few seconds later, and the settings stay', async () => {
  encoding.tries = () => 'dies';
  const s = open({ width: 2560, height: 1440 });
  await checked(1_500);
  assert.equal(off(s.options('Size')).length > 0, true, 'not known yet');
  encoding.tries = () => 'works';
  await checked(20_000);
  assert.deepEqual([off(s.options('Size')), off(s.options('Frame rate')), s.output().width], [[], [], 2560]);
  assert.doesNotMatch(s.text(), /could not be checked|Greyed out/);
});

test('tries that go wrong all the time: nothing is greyed out, it is said, and they are made again at the next visit', async () => {
  encoding.tries = () => 'dies';
  const s = open({ width: 2560, height: 1440 });
  await checked();
  assert.deepEqual([off(s.options('Size')), off(s.options('Frame rate')), s.output().width], [[], [], 2560]);
  assert.match(s.text(), /Some sizes and frame rates could not be checked\./);
  const asked = encoding.asked;
  await checked();
  assert.equal(encoding.asked, asked, 'it does not go on for ever');
  encoding.tries = () => 'works';
  s.show('clips');
  s.show('export');
  await checked();
  assert.ok(encoding.asked > asked);
  assert.doesNotMatch(s.text(), /could not be checked/);
});

test('one format goes wrong all the time: only that one is greyed out, and the settings stay with it', async () => {
  encoding.tries = (c) => (c.width === 3840 && c.framerate === 60 ? 'dies' : 'works');
  const s = open({ width: 3840, height: 2160, fps: 60 });
  await checked();
  assert.deepEqual([s.output().width, s.output().fps], [3840, 60]);
  s.pick({ fps: 30 });
  assert.deepEqual(off(s.options('Frame rate')), ['60 fps']);
  assert.match(s.text(), /could not be checked/);
});

test('the graphics card restarts during the check: all is asked anew', async () => {
  const s = open();
  setTimeout(() => card.take({ all: true }), 20);
  setTimeout(() => card.give(), 1_500);
  await checked(300);
  assert.ok(off(s.options('Size')).length > 0);
  await checked();
  assert.deepEqual([off(s.options('Size')), off(s.options('Frame rate'))], [[], []]);
  assert.doesNotMatch(s.text(), /could not be checked|Greyed out/);
});

test('the graphics card comes back after the check was given up: all is asked anew without leaving the screen', async () => {
  card.take({ all: true });
  encoding.tries = () => 'dies';
  const s = open();
  await checked(120_000);
  assert.match(s.text(), /could not be checked/);
  encoding.tries = () => 'works';
  card.give();
  await checked();
  assert.doesNotMatch(s.text(), /could not be checked/);
});

test('the card\'s encoder is left in the middle of the check: no answer from before counts', async () => {
  encoding.supports = (c) => c.hardwareAcceleration === 'prefer-hardware' || c.width < 3000;
  encoding.encodeMs = 200;
  const s = open({ width: 3840, height: 2160 });
  await checked(100);
  leaveHardware();
  s.change({});
  await checked();
  assert.equal(s.output().width, 1920);
  assert.ok(off(s.options('Size')).some((x) => x.startsWith('3840 x 2160')), s.options('Size').join(', '));
});

test('the card\'s encoder is not used any more: what only it could do is not offered any more', async () => {
  encoding.supports = (c) => c.hardwareAcceleration === 'prefer-hardware' || c.width < 3000;
  const s = open({ width: 3840, height: 2160 });
  await checked();
  assert.deepEqual(off(s.options('Size')), []);
  leaveHardware();
  s.change({});
  await checked();
  assert.deepEqual([s.output().width, s.output().fps], [1920, 60]);
  assert.ok(off(s.options('Size')).some((x) => x.startsWith('3840 x 2160')), s.options('Size').join(', '));
});

test('an export has the encoder to itself', async () => {
  const s = open();
  s.change({ exporting: true });
  await checked(5);
  const asked = encoding.asked;
  await checked(30_000);
  assert.ok(encoding.asked - asked <= 1);
  s.change({ exporting: false });
  await checked();
  assert.deepEqual(off(s.options('Size')), []);
});

test('"Show in folder" of a finished export says why when its file is gone', async () => {
  const s = open();
  await checked();
  const asked: string[] = [];
  Object.assign(s.queue, {
    entries: [{ id: 'q1', name: 'clip one', demoName: 'x.dem', demoPath: 'x.dem', format: 'mp4', state: 'done', progress: 1, note: '', file: 'D:\\Videos\\clip one.mp4', job: job(8, s.output()) }],
    reveal: async (id: string) => { asked.push(id); throw new Error('The file is not there any more: D:\\Videos\\clip one.mp4'); },
  });
  s.change({});
  const body = (globalThis as unknown as { document: { body: SmallElement } }).document.body, windows = () => body.querySelectorAll('.vg-modal-layer');
  (s.panel.el as unknown as SmallElement).querySelectorAll('.vg-button').find((b) => b.textContent === 'Show in folder')!.click();
  await clock.run(pause(10));
  assert.deepEqual([asked, windows().length], [['q1'], 1]);
  assert.match(windows()[0].textContent, /The file is not there any more: D:\\Videos\\clip one\.mp4/);
  windows()[0].querySelectorAll('.dlg-btn')[0].click();
  assert.equal(windows().length, 0);
});

test('the button for sharing is there when there is a clip site, and the yellow one is still the export', async () => {
  let hear = (): void => {};
  const started: unknown[] = [], sharing = { open: false, on: (f: () => void) => { hear = f; }, start: (t: unknown) => { started.push(t); }, hint: (what: string) => `a ${what}` };
  const s = open({}, {}, sharing), buttons = () => (s.panel.el as unknown as SmallElement).querySelector('.hl-foot')!.querySelectorAll('button').map((b) => `${b.textContent}${b.disabled ? ' (off)' : ''}${b.classList.contains('is-next-step') ? ' <' : ''}`);
  await checked();
  assert.deepEqual(buttons(), ['Add to queue', 'Export movie <']);
  assert.deepEqual((open().panel.el as unknown as SmallElement).textContent.includes('Share'), false);
  sharing.open = true;
  hear();
  assert.deepEqual(buttons(), ['Add to queue', 'Share movie...', 'Export movie <']);
  const press = () => (s.panel.el as unknown as SmallElement).querySelectorAll('button').find((b) => b.textContent.startsWith('Share'))!.click();
  press();
  s.change({ target: { kind: 'clip', id: 'a' } });
  assert.deepEqual(buttons(), ['Add to queue', 'Share clip...', 'Export clip <']);
  press();
  assert.deepEqual(started, [{ kind: 'movie' }, { kind: 'clip', id: 'a' }]);
  // a demo file is only one way of exporting: what is shared is always a video
  s.change({ format: 'dem', targetParts: () => [] });
  assert.ok(buttons().includes('Share clip...'), buttons().join(', '));
  s.change({ format: 'mp4', target: { kind: 'movie' }, movieLength: () => 0 });
  assert.ok(buttons().includes('Share movie... (off)'));
  s.change({ movieLength: () => 45, exporting: true });
  assert.ok(buttons().includes('Share movie... (off)'));
});

test('a queue that cannot be saved says so, also without a demo', async () => {
  const s = open();
  await checked();
  s.problem.text = 'The queue is not being saved.';
  s.change({});
  assert.match(s.text(), /The queue is not being saved\./);
  const none = open({}, { timeline: null });
  none.problem.text = 'The saved queue could not be read.';
  none.change({});
  assert.match(none.text(), /No demo open\.Queue.*The saved queue could not be read\./);
  assert.ok(timeline);
});
