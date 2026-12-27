// Who gets a key, a control or the shortcuts of the window (src/ui/ownkeys.ts).
//   node test/own-keys.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { focusByKeys, ownsKey, watchFocus } from '../src/ui/ownkeys.ts';
import { SmallElement, smallPage } from './small-dom.ts';

smallPage();
watchFocus(globalThis as never);
const doc = (globalThis as unknown as { document: { body: SmallElement; activeElement: SmallElement | null } }).document;

function make(tag: string, attrs: Record<string, string> = {}, inside: SmallElement = doc.body): SmallElement {
  const e = new SmallElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  inside.append(e);
  return e;
}
const owns = (on: SmallElement, key: string): boolean => ownsKey({ key, target: on } as never);
/** Reach a control with Tab. */
const tab = (e: SmallElement): SmallElement => { doc.body.press('Tab'); doc.activeElement = null; e.focus(); return e; };

test('a slider has the arrows when it was reached with Tab, and nothing else', () => {
  const s = make('input');
  s.type = 'range';
  tab(s);
  assert.equal(focusByKeys(), true);
  assert.deepEqual(['ArrowLeft', 'ArrowUp', 'Home', 'End', 'PageUp'].map((k) => owns(s, k)), [true, true, true, true, true]);
  assert.deepEqual([' ', 'Delete', 'n', '1'].map((k) => owns(s, k)), [false, false, false, false]);
});

test('a group has the keys it names, a group in a group its own and then those of the outer one', () => {
  const outer = make('div', { 'data-keys': 'Delete Backspace' }), row = make('div', { 'data-keys': 'ArrowLeft ArrowRight' }, outer), b = make('button', {}, row), other = make('button', {}, outer);
  tab(b);
  assert.deepEqual(['ArrowLeft', 'Delete', 'ArrowUp', ' '].map((k) => owns(b, k)), [true, true, false, false]);
  tab(other);
  assert.deepEqual(['ArrowLeft', 'Delete'].map((k) => owns(other, k)), [false, true]);
});

test('after a click the keys are shortcuts again, whatever was clicked', () => {
  const row = make('div', { 'data-keys': 'ArrowLeft Delete' }), b = make('button', {}, row);
  tab(b);
  assert.equal(owns(b, 'Delete'), true);
  doc.activeElement = null;
  doc.body.point();
  b.focus();
  assert.equal(focusByKeys(), false);
  assert.equal(owns(b, 'Delete'), false);
  assert.equal(owns(b, 'ArrowLeft'), false);
  b.press('ArrowLeft');
  assert.equal(owns(b, 'ArrowLeft'), false, 'a key press does not change how it got there');
});

test('an open menu has its keys also when it was opened with the mouse', () => {
  const menu = make('div', { role: 'menu', 'data-keys': 'ArrowDown Escape' }), b = make('button', {}, menu);
  doc.activeElement = null;
  doc.body.point();
  b.focus();
  assert.deepEqual([owns(b, 'ArrowDown'), owns(b, 'Delete')], [true, false]);
});

test('nothing has the keyboard: the window has every key', () => {
  assert.equal(ownsKey({ key: 'Delete', target: null } as never), false);
  assert.equal(owns(doc.body, 'Delete'), false);
});
