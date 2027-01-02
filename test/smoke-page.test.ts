// What the launch check does inside the program (electron/smoke.ts), tried on a stand-in for its window: a
// page with as much of the program in it as the check looks at. A part that does not work has to be in the
// report, also when the program takes that back a moment later or says little about it.
//   node test/smoke-page.test.ts
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { EventEmitter } from 'node:events';
import vm from 'node:vm';
import type { WebContents } from 'electron';
import { checkPage } from '../electron/smoke.ts';

/** The clock of the page runs faster, so that nobody has to wait for what never comes. */
const FAST = 10;
const clock = { now: (): number => performance.now() * FAST };
const later = (f: () => void, ms: number) => setTimeout(f, ms / FAST);

/** As much of an element as the check uses. `kind` is what a selector asks for: "button", "div.hl-card". */
class El {
  kind: string;
  children: El[];
  checked = false;
  onClick: () => void;
  private text: string;
  constructor(kind: string, text = '', children: El[] = [], onClick: () => void = () => {}) { this.kind = kind; this.text = text; this.children = children; this.onClick = onClick; }
  get textContent(): string { return this.text + this.children.map((c) => c.textContent).join(''); }
  get firstElementChild(): El | null { return this.children[0] ?? null; }
  getClientRects(): unknown[] { return this.kind.includes('.hidden') ? [] : [{}]; }
  click(): void { if (this.kind.startsWith('input')) this.checked = !this.checked; this.onClick(); }
  dispatchEvent(): void { this.onClick(); }
  private is(part: string): boolean {
    const [, wanted, not] = /^(.*?)(?::not\((.*)\))?$/.exec(part)!, [tag, ...classes] = this.kind.split('.');
    return wanted.split('.').every((w, i) => !w || (i === 0 ? w === tag : classes.includes(w))) && (!not || !this.is(not));
  }
  querySelectorAll(selector: string): El[] {
    const [first, ...rest] = selector.split(' ');
    const found = this.children.flatMap((c) => [...(c.is(first) ? [c] : []), ...c.querySelectorAll(first)]);
    return rest.length ? found.flatMap((f) => f.querySelectorAll(rest.join(' '))) : found;
  }
  querySelector(selector: string): El | null { return this.querySelectorAll(selector)[0] ?? null; }
}

/** What is wrong with the program in the window. */
interface Broken {
  /** Loading the models fails, and the next picture takes the note of it away. */
  models?: boolean;
  /** Edits are not written, without a word; or with this answer. */
  edits?: 'lost' | Error;
  /** With saved edits the sound does not work, or nothing comes up at all. */
  again?: 'sound' | 'nothing';
  /** Drawing fails. */
  drawing?: boolean;
  /** How many warnings the page gives before a script error. */
  warnings?: number;
  /** The program has no list of what does not work. */
  list?: 'gone';
  /** The sample match does not open. */
  sample?: 'gone';
  /** Started with this demo; `still`: it opens and does not play. */
  file?: string;
  still?: boolean;
  crash?: boolean;
}

/** A window with the program in it, on a PC without the game, or on one where the program was used before. */
function program(broken: Broken = {}, used = false): WebContents {
  const page = new EventEmitter();
  const say = (level: 'error' | 'warning', message: string): void => { page.emit('console-message', { level, message }); };
  /** The edits on the disk. */
  let saved = false, world: vm.Context | null = null;

  const load = (): void => {
    const root = new El('body'), title = new El('span.studio-title', 'No demo open');
    const problems: Record<string, string | null> = { viewer: null, map: null, hud: 'HUD: no game', audio: null, render: null };
    const studio = { ...(broken.list ? {} : { problems }), lastCamera: null as object | null, state: { playing: false } }, studioProject = { ready: false, flush: async () => {} };
    const document = { title: 'CS Demo Studio', body: { innerText: 'Open Demo...' }, querySelectorAll: (s: string) => root.querySelectorAll(s) };
    const close = (w: El): void => { root.children = root.children.filter((c) => c !== w); };
    const dialog = (name: string, ...inside: El[]): El => {
      const w = new El('div.vg-modal-layer', '', [new El('div.vg-frame-title', name), ...inside]);
      root.children.push(w);
      return w;
    };
    const openDemo = (name = 'made-up.dem'): void => {
      document.title = name;
      studio.lastCamera = null;
      root.children = root.children.filter((c) => !/players-row|rounds-list|hl-card/.test(c.kind));
      let kept = saved;
      const tick = new El('input.hl-check', '', [], () => { kept = tick.checked; });
      tick.checked = kept;
      studioProject.flush = async () => {
        if (broken.edits instanceof Error) throw broken.edits;
        if (!broken.edits) saved = kept;
      };
      root.children.push(
        new El('div.players-row.players-all'), new El('div.players-row'), new El('div.players-row'), new El('div.rounds-list', '', [new El('div.vg-list-row')]),
        new El('div.hl-card', '', [tick]), new El('div.hl-card', '', [new El('input.hl-check')]),
      );
      problems.map = 'Map de_dust2 not shown: no game';
      if (name !== 'made-up.dem') { studioProject.ready = true; studio.lastCamera = {}; return; }
      if (broken.models) problems.render = 'Models could not be loaded: broken';
      if (broken.again && saved) problems.audio = 'No game sound: broken';
      studioProject.ready = true;
      // like the program, which draws nothing in a window that is hardly ever asked for a picture
      let asked = -Infinity;
      const draw = (): void => {
        const now = clock.now(), seen = now - asked < 250;
        asked = now;
        if (seen && broken.drawing) { problems.render = 'The 3D view failed to draw: broken'; say('error', '[app] viewer.render failed Error: broken'); }
        else if (seen) { problems.render = null; studio.lastCamera = {}; }
        window.requestAnimationFrame(draw);
      };
      draw();
    };
    const window: Record<string, unknown> & { requestAnimationFrame: (f: () => void) => unknown } = {
      studio, studioProject, kzds: { version: '1.2.3' }, setTimeout: (f: () => void, ms: number) => later(f, ms).unref(),
      requestAnimationFrame: (f) => later(f, 1000).unref(),
    };
    world = vm.createContext({
      window, document, performance: clock, Date: clock, setTimeout: later, location: { origin: 'http://kzds.localhost' }, MouseEvent: class {}, getComputedStyle: () => ({ display: 'grid' }),
      fetch: async (url: string) => ({ json: async () => ({ asked: url }) }),
    });
    root.children.push(new El('div.studio', '', [title]), new El('div.vg-frame.hidden', '', [new El('div.vg-frame-title', 'Open Demo')]));
    page.emit('did-finish-load');
    if (broken.again === 'nothing' && saved) return;
    const list = (): void => {
      const rows = new El('div'), open: El = dialog('Open Demo', new El('button', 'On this PC', [], () => { rows.children = [new El('div.vg-list-row', '', [new El('span', 'made-up')])]; }), rows, new El('button', 'Open', [], () => { close(open); openDemo(); }));
    };
    root.children.push(new El('button', 'Open Demo...', [], list), new El('button', 'SAMPLE MATCH', [], () => { if (!broken.sample) openDemo('Sample match.dem'); }));
    const byItself = (): void => { later(() => { openDemo(broken.file); later(() => { studio.state.playing = !broken.still; }, 300); }, 500); };
    if (broken.file && used) byItself();
    else if (used) list();
    else if (broken.file) { const noGame = dialog('Counter-Strike 1.6', new El('button', 'Go on without the game', [], () => { close(noGame); byItself(); })); }
    else { const noGame = dialog('Counter-Strike 1.6', new El('button', 'Go on without the game', [], () => close(noGame))); }
    for (let i = 0; i < (broken.warnings ?? 0); i++) say('warning', `made up ${i}`);
    if (broken.warnings) { say('error', 'Uncaught Error: broken'); say('error', 'Uncaught Error: broken'); }
    if (broken.crash) page.emit('render-process-gone', {}, { reason: 'crashed' });
  };
  setTimeout(load, 10);
  return Object.assign(page, { reload: () => { setTimeout(load, 10); }, executeJavaScript: async (text: string) => vm.runInContext(text, world!) as unknown }) as unknown as WebContents;
}

const NORMAL = ['HUD: no game', 'Map de_dust2 not shown: no game'];
/** (what comes out of the page is from another world, where assert finds nothing equal) */
const check = async (broken?: Broken, demo = 'made-up.dem', used = false) => JSON.parse(JSON.stringify(await checkPage(program(broken, used), demo, broken?.file))) as Awaited<ReturnType<typeof checkPage>>;

describe('the launch check inside the program', { concurrency: true }, () => {
  test('a good program: its windows, the sample match, the demo, an edit that is still there after the page was loaded again', async () => {
    const r = await check();
    assert.deepEqual([r.missing, r.windows, r.saved, r.problems, r.log], ['', ['Counter-Strike 1.6', 'Open Demo'], true, NORMAL, []]);
    assert.deepEqual(r.demo, { name: 'made-up.dem', title: 'No demo open', players: 2, rounds: 1, clips: 2 });
    assert.deepEqual(r.sample, { ...r.demo, name: 'Sample match.dem' });
    assert.deepEqual([r.page.title, r.page.bridge, r.page.config], ['CS Demo Studio', '1.2.3', { asked: '/api/config' }]);
  });

  test('without a demo to open it ends at the Open Demo window', async () => {
    const r = await check({}, '');
    assert.deepEqual([r.missing, r.windows, r.demo, r.saved], ['', ['Counter-Strike 1.6', 'Open Demo'], null, undefined]);
  });

  test('where the program was used before Open Demo comes at once, and the sample match is left alone', async () => {
    const r = await check({}, undefined, true);
    assert.deepEqual([r.missing, r.windows, r.sample, r.saved], ['', ['Open Demo'], null, true]);
  });

  test('started with a demo: that one comes up by itself and plays, without the game after the window that says so', async () => {
    const [game, none, still] = await Promise.all([check({ file: 'mine.dem' }, '', true), check({ file: 'mine.dem' }, ''), check({ file: 'mine.dem', still: true }, '', true)]);
    for (const r of [game, none]) {
      assert.deepEqual([r.missing, r.file, r.plays, r.sample, r.demo], ['', 'mine.dem', true, null, { name: 'mine.dem', title: 'No demo open', players: 2, rounds: 1, clips: 2 }]);
    }
    assert.deepEqual([game.windows, none.windows], [[], ['Counter-Strike 1.6']]);
    assert.deepEqual([still.missing, still.plays], ['mine.dem playing', undefined]);
  });

  test('a sample match that does not open', async () => {
    const r = await check({ sample: 'gone' });
    assert.deepEqual([r.missing, r.windows, r.sample, r.demo], ['Sample match.dem on screen', ['Counter-Strike 1.6'], null, null]);
  });

  test('a problem that the next picture takes back is in the report', async () => {
    assert.deepEqual((await check({ models: true })).problems, [...NORMAL, 'Models could not be loaded: broken']);
  });

  test('edits that are not saved: without a word, or with the reason', async () => {
    const [lost, failed] = await Promise.all([check({ edits: 'lost' }), check({ edits: new Error('The disk is full.') })]);
    assert.deepEqual([lost.saved, lost.missing, lost.problems], [false, '', NORMAL]);
    assert.deepEqual([failed.saved, failed.missing, failed.problems], [false, '', [...NORMAL, 'The disk is full.']]);
  });

  test('what goes wrong only with the saved edits', async () => {
    const [sound, nothing] = await Promise.all([check({ again: 'sound' }), check({ again: 'nothing' })]);
    assert.deepEqual([sound.missing, sound.problems], ['', [...NORMAL, 'No game sound: broken']]);
    assert.equal(nothing.missing, 'the first window, after the page was loaded again');
  });

  test('a program that says nothing about what does not work any more is not taken for a good one', async () => {
    assert.equal((await check({ list: 'gone' })).missing, "the program's list of what does not work");
  });

  test('drawing that fails, in a window that nobody sees', async () => {
    const r = await check({ drawing: true });
    assert.equal(r.missing, 'the first picture of the demo');
    assert.deepEqual([r.problems, r.log], [[...NORMAL, 'The 3D view failed to draw: broken'], ['error: [app] viewer.render failed Error: broken']]);
  });

  test('an error after many warnings is in the report, each line once, and so is how many were left out', async () => {
    const { log } = await check({ warnings: 620 });
    assert.deepEqual([log.length, log[0], log[499], log[500]], [502, 'warning: made up 0', 'warning: made up 499', 'error: Uncaught Error: broken']);
    // (the page was loaded twice)
    assert.equal(log[501], 'error: 240 more lines are left out here');
  });

  test('a page that crashes', async () => {
    assert.deepEqual((await check({ crash: true })).page, { error: 'the page ended: crashed' });
  });
});
