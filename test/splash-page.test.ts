// The start-up splash's own script (electron/splash/splash.js) with a stand-in for its page and a
// clock that the test moves: the question, the download and the ways out of it.
//   node test/splash-page.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const DIR = path.join(import.meta.dirname, '..', 'electron', 'splash');
const CODE = readFileSync(path.join(DIR, 'splash.js'), 'utf8');
const IDS = [...readFileSync(path.join(DIR, 'index.html'), 'utf8').matchAll(/ id="([\w-]+)"( hidden)?/g)];

class El {
  textContent = '';
  className = '';
  hidden = false;
  kids: El[] = [];
  on: Record<string, () => void> = {};
  classList = { toggle: () => {} };
  appendChild(e: El) { this.kids.push(e); }
  querySelectorAll() { return this.kids; }
  addEventListener(type: string, fn: () => void) { this.on[type] = fn; }
}

function splash() {
  const byId = new Map(IDS.map(([, id, hidden]) => [id, Object.assign(new El(), { hidden: !!hidden })]));
  const items = [new El(), new El()];
  const answers: string[] = [];
  let now = 0, timers: { at: number; fn: () => void; every: number; id: number }[] = [], ids = 0;
  let tell: (m: object) => void = () => {};
  let onKey: (ev: object) => void = () => {};
  const add = (fn: () => void, ms: number, every: number) => { timers.push({ at: now + ms, fn, every, id: ++ids }); return ids; };
  const document = {
    body: new El(),
    getElementById: (id: string) => { const e = byId.get(id); if (!e) throw new Error(`the page has no #${id}`); return e; },
    createElement: () => new El(),
    querySelectorAll: () => items,
    addEventListener: (_type: string, fn: (ev: object) => void) => { onKey = fn; },
  };
  vm.runInNewContext(CODE, {
    document, performance: { now: () => now },
    window: { splash: { onState: (cb: (m: object) => void) => { tell = cb; }, choose: (a: string) => answers.push(a), done: () => answers.push('done') } },
    setTimeout: (fn: () => void, ms: number) => add(fn, ms, 0), setInterval: (fn: () => void, ms: number) => add(fn, ms, ms),
    clearTimeout: (id: number) => { timers = timers.filter((t) => t.id !== id); },
  });
  const s = {
    answers,
    say: (kind: string, more: object = {}) => tell({ kind, ...more }),
    wait: (ms: number) => {
      for (const end = now + ms; ;) {
        const next = timers.filter((t) => t.at <= end).sort((a, b) => a.at - b.at)[0];
        if (!next) { now = end; return; }
        now = next.at;
        if (next.every) next.at += next.every; else timers = timers.filter((t) => t !== next);
        next.fn();
      }
    },
    key: (key: string, repeat = false) => onKey({ key, repeat, preventDefault() {} }),
    click: (id: string | number) => (typeof id === 'number' ? items[id] : byId.get(id)!).on.click(),
    line: () => byId.get('line')!.textContent,
    /** What can be picked right now. */
    picks: () => [...(byId.get('menu')!.hidden ? [] : items.map((i) => i.textContent)), ...(byId.get('leave')!.hidden ? [] : ['OPEN THE PROGRAM, FINISH LATER'])],
  };
  s.say('version', { current: '3.2.0' });
  return s;
}
/** Up to the question about version 3.3.0. */
function asked() {
  const s = splash();
  s.say('check', { result: 'found', version: '3.3.0' });
  s.wait(1600);
  assert.deepEqual(s.picks(), ['UPDATE NOW', 'LATER']);
  return s;
}

test('up to date: the lines play and the splash ends when the window is ready', () => {
  const s = splash();
  s.say('check', { result: 'none' });
  s.wait(5000);
  assert.deepEqual(s.answers, []);
  s.say('ready');
  s.wait(1500);
  assert.deepEqual(s.answers, ['done']);
});

test('during the download the program can be opened, with the keyboard or the mouse', () => {
  for (const leave of [(s: ReturnType<typeof splash>) => s.key('Enter'), (s: ReturnType<typeof splash>) => s.key('Escape'), (s: ReturnType<typeof splash>) => s.click('leave')]) {
    const s = asked();
    s.click(0);
    s.say('progress', { percent: 12 });
    assert.deepEqual(s.picks(), ['OPEN THE PROGRAM, FINISH LATER']);
    assert.equal(s.line(), 'REWINDING NEW TAPE v3.3.0...');
    s.wait(60_000); // a download that stands still
    assert.deepEqual(s.picks(), ['OPEN THE PROGRAM, FINISH LATER']);
    leave(s);
    assert.deepEqual(s.answers, ['update', 'background']);
    assert.deepEqual(s.picks(), []);
    // the download goes on without the splash showing it, and the program opens
    s.say('progress', { percent: 50 });
    s.say('ready');
    s.wait(3000);
    assert.deepEqual(s.answers, ['update', 'background', 'done']);
  }
});

test('the key press or double click that picked UPDATE NOW does not leave the download again', () => {
  const s = asked();
  s.key('Enter');
  s.key('Enter', true);
  s.wait(300);
  s.key('Enter');
  s.click('leave');
  s.wait(5000);
  s.key('Enter', true);
  assert.deepEqual(s.answers, ['update']);
});

test('a download that failed can be tried again or left', () => {
  const s = asked();
  s.click(0);
  s.wait(1000);
  s.say('failed');
  assert.deepEqual(s.picks(), ['RETRY', 'LATER']);
  s.key('Enter');
  assert.deepEqual(s.answers, ['update', 'retry']);
  assert.deepEqual(s.picks(), ['OPEN THE PROGRAM, FINISH LATER']);
  s.say('failed');
  s.key('Escape');
  s.say('ready');
  s.wait(3000);
  assert.deepEqual(s.answers, ['update', 'retry', 'later', 'done']);
});

test('once the installer is started there is nothing left to pick', () => {
  const s = asked();
  s.click(0);
  s.say('progress', { percent: 99 });
  s.wait(1000);
  s.say('installing');
  assert.equal(s.line(), 'EJECTING...');
  assert.deepEqual(s.picks(), []);
  s.key('Escape');
  s.click('leave');
  assert.deepEqual(s.answers, ['update']);
});
