// Who gets a key: a control that is worked with the keyboard, or the shortcuts of the window.
//
// The arrows step the movie by one frame, and Delete takes away what is picked. In a slider, or in a row of
// pictures that was reached with Tab, the same keys belong to that control. After a click they do not: the
// shortcuts go on working whatever was clicked last. So it counts how a control got the keyboard, which is
// looked at when it gets it. (The browser's :focus-visible does not tell: it is on for a clicked button too
// as soon as any key is pressed.)
//
// A group of controls says with the attribute data-keys which keys it uses ("ArrowLeft ArrowRight Delete"); it
// can be inside another one that uses more. An open menu has its keys however it was opened.

const SLIDER = /^(Arrow|Page|Home$|End$)/;
let pressed = false, byKeys = false;

/** Look at how controls get the keyboard; once, when the window is made. */
export function watchFocus(on: Pick<Window, 'addEventListener'>): void {
  on.addEventListener('pointerdown', () => { pressed = false; }, true);
  on.addEventListener('keydown', () => { pressed = true; }, true);
  on.addEventListener('focusin', () => { byKeys = pressed; }, true);
}

/** The control that has the keyboard got it from the keyboard: with Tab, or an arrow from the one beside it. */
export function focusByKeys(): boolean { return byKeys; }

/** The key belongs to the control that has the keyboard. */
export function ownsKey(ev: Pick<KeyboardEvent, 'key' | 'target'>): boolean {
  const t = ev.target as HTMLElement | null;
  if (!t || typeof t.closest !== 'function') return false;
  let group = t.closest('[data-keys]');
  while (group && !(group.getAttribute('data-keys') ?? '').split(' ').includes(ev.key)) group = group.parentElement?.closest('[data-keys]') ?? null;
  if (group?.getAttribute('role') === 'menu') return true;
  if (!byKeys) return false;
  return !!group || (t.tagName === 'INPUT' && (t as HTMLInputElement).type === 'range' && SLIDER.test(ev.key));
}
