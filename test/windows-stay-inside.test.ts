// The windows inside the program stay where their buttons can be reached: when the program's window gets
// smaller, and when the text in them gets longer (Modal in src/clips/dom.ts: the export, the render queue).
// And what gives way in the top bar when there is little room.
//   node test/windows-stay-inside.test.ts
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { smallPage, SmallElement, SmallEvent } from './small-dom.ts';

smallPage();
const observers = new Set<{ tell: () => void }>();
Object.assign(globalThis, {
  ResizeObserver: class {
    tell: () => void;
    constructor(tell: () => void) { this.tell = tell; }
    observe() { observers.add(this); }
    disconnect() { observers.delete(this); }
  },
});
const { askChoice, Modal } = await import('../src/clips/dom.ts');

const g = globalThis as unknown as { innerWidth: number; innerHeight: number; dispatchEvent?: unknown };
/** The program's window gets another size. */
let windowEvents: SmallElement;
function size(width: number, height: number): void {
  Object.assign(g, { innerWidth: width, innerHeight: height });
  windowEvents.dispatchEvent(new SmallEvent('resize'));
}

/** An open window of 460 by `height` points, which can change. */
function open(height: number) {
  const m = new Modal('Exporting', 460), box = { width: 460, height };
  const frame = m.frame as unknown as SmallElement;
  Object.assign(frame, { getBoundingClientRect: () => ({ left: parseFloat(String(frame.style.left ?? 0)) || 0, top: parseFloat(String(frame.style.top ?? 0)) || 0, ...box }) });
  // (the small page keeps the events of the window to itself: take part in them)
  const add = globalThis.addEventListener;
  windowEvents = new SmallElement('window');
  Object.assign(globalThis, {
    addEventListener: (t: string, f: (ev: SmallEvent) => void) => windowEvents.addEventListener(t, f),
    removeEventListener: (t: string, f: (ev: SmallEvent) => void) => windowEvents.removeEventListener(t, f),
  });
  m.open();
  const place = () => [parseFloat(String(frame.style.left)), parseFloat(String(frame.style.top))];
  return { m, box, place, done() { m.close(); Object.assign(globalThis, { addEventListener: add }); } };
}

test('the window of an export stays inside when the program gets smaller', () => {
  Object.assign(g, { innerWidth: 1920, innerHeight: 1017 });
  const w = open(300);
  assert.deepEqual(w.place(), [730, 299]);
  size(1084, 1001);
  assert.deepEqual(w.place(), [624, 299]);
  size(1084, 500);
  assert.deepEqual(w.place(), [624, 200]);
  size(1920, 1017);
  assert.deepEqual(w.place(), [624, 200], 'it does not jump about');
  w.done();
  size(300, 300);
  assert.deepEqual(w.place(), [624, 200], 'a closed one is left alone');
});

test('a text that gets longer does not push the buttons out of the program', () => {
  Object.assign(g, { innerWidth: 1366, innerHeight: 700 });
  const w = open(200);
  const [, top] = w.place();
  w.box.height = 600;
  for (const o of observers) o.tell();
  assert.equal(w.place()[1], 100);
  assert.ok(top > 100);
  w.done();
  assert.equal(observers.size, 0);
});

test('a question goes away with what it is about, and that is no yes', async () => {
  const open = () => (globalThis as unknown as { document: { body: SmallElement } }).document.body.querySelectorAll('.vg-modal-layer').length;
  let away = () => {}, watched = 0;
  const ask = () => askChoice('Remove clip', 'Delete this clip you added?', ['Remove', 'Cancel'], (f) => { away = f; watched++; return () => { watched--; }; });
  let answer = ask();
  assert.deepEqual([open(), watched], [1, 1]);
  away();
  assert.deepEqual([await answer, open(), watched], [1, 0, 0]);
  answer = ask();
  (globalThis as unknown as { document: { body: SmallElement } }).document.body.querySelectorAll('.vg-button')[0].click();
  assert.deepEqual([await answer, open(), watched], [0, 0, 0], 'and nobody is told of a question that was answered');
});

test('in the top bar the name of the demo gives way, and the notes beside it keep every letter', () => {
  const css = readFileSync(new URL('../src/ui/app.css', import.meta.url), 'utf8');
  const gives = (name: string) => Number(new RegExp(`\\.${name} \\{[^}]*?flex: 0 (\\d+) auto`).exec(css)![1]);
  // each gives its part of what is missing, by its number and its width; a note that is short of a 64th of a point ends in "..."
  const name = 300 * gives('studio-title'), note = 160 * gives('studio-title-note');
  assert.ok((240 * note) / (name + note) < 1 / 64, `${(240 * note) / (name + note)} points`);
});
