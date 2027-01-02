// The controls of the Edit screen's side panel. Every line has the same three columns (name, control,
// value), so what stands under one another lines up.
import { el } from '../clips/dom.ts';
import { focusByKeys } from '../ui/ownkeys.ts';
import { arrowLeft, arrowRight, diamond } from './pics.ts';

export interface SliderOf {
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
  text: (v: number) => string;
  /** What was typed into the box as a value (a plain number by default). */
  read?: (typed: number) => number;
  /** Even steps for even factors: half and double are the same distance from one. */
  even?: boolean;
  /** What an arrow key changes the value by, when the slider's own steps are smaller than what is told apart. */
  by?: number;
  /** The value that changes nothing, or the one it starts with: it has a mark under the slider. */
  normal?: number;
  title?: string;
  disabled?: boolean;
  /** `step`: an arrow key did it. */
  set: (v: number, step?: boolean) => void;
  done: () => void;
}

/** Name, slider and a box with the value that can be typed into. */
export function sliderLine(o: SliderOf): HTMLElement {
  const span = Math.log(o.max / o.min);
  const place = (v: number): number => (o.even ? Math.round((Math.log(v / o.min) / span) * 1000) : v);
  const input = el('input.vg-slider', { type: 'range', min: o.even ? 0 : o.min, max: o.even ? 1000 : o.max, step: o.even ? 1 : o.step, 'aria-label': o.label });
  const box = el('input.vg-input.ep-num', { type: 'text', inputmode: 'decimal', 'aria-label': `${o.label}, value` });
  input.value = String(place(o.value));
  box.value = o.text(o.value);
  input.disabled = box.disabled = !!o.disabled;
  const share = (v: number): number => (o.even ? place(v) / 1000 : (v - o.min) / Math.max(1e-9, o.max - o.min));
  if (o.normal !== undefined) { input.classList.add('has-normal'); input.style.setProperty('--at', String(Math.min(1, Math.max(0, share(o.normal))))); }
  let now = o.value;
  input.addEventListener('input', () => {
    now = o.even ? o.min * Math.exp((Number(input.value) / 1000) * span) : Number(input.value);
    box.value = o.text(now);
    o.set(now);
  });
  input.addEventListener('change', o.done);
  const { by } = o;
  if (by) input.addEventListener('keydown', (ev) => {
    const way = ev.key === 'ArrowRight' || ev.key === 'ArrowUp' ? 1 : ev.key === 'ArrowLeft' || ev.key === 'ArrowDown' ? -1 : 0;
    // (the arrows are the timeline's when the slider was only clicked)
    if (!way || !focusByKeys()) return;
    ev.preventDefault();
    now = Math.min(o.max, Math.max(o.min, Math.round(now / by + way) * by));
    input.value = String(place(now));
    box.value = o.text(now);
    o.set(now, true);
    o.done();
  });
  box.addEventListener('change', () => {
    const typed = parseFloat(box.value.replace(',', '.'));
    if (Number.isFinite(typed)) {
      now = Math.min(o.max, Math.max(o.min, o.read ? o.read(typed) : typed));
      input.value = String(place(now));
      o.set(now);
      o.done();
    }
    box.value = o.text(now);
  });
  box.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') box.blur(); });
  return el('div.ep-line', { title: o.title ?? null }, el('label', null, o.label), input, box);
}

/** The arrows go round in a group of choices. */
export const ROUND = 'ArrowLeft ArrowRight ArrowUp ArrowDown Home End';

/** A few choices side by side, all as wide as each other. */
export function choice<T extends string>(options: readonly (readonly [T, string, string?])[], value: T | null, pick: (v: T) => void, disabled: readonly T[] = []): HTMLElement {
  const stop = options.some(([v]) => v === value) ? value : options[0]?.[0];
  return el('div.ep-choice', { role: 'radiogroup', 'data-keys': ROUND }, ...options.map(([v, text, title]) => {
    const b = el('button.vg-button', { type: 'button', role: 'radio', title: title ?? null, 'aria-checked': String(v === value), 'data-k': `choice:${v}`, tabIndex: v === stop ? 0 : -1 }, text);
    b.classList.toggle('is-active', v === value);
    b.disabled = disabled.includes(v);
    b.addEventListener('click', () => pick(v));
    return b;
  }));
}

/** A line with a name and anything that takes the other two columns. */
export function line(label: string, control: HTMLElement, title?: string): HTMLElement {
  if (!control.getAttribute('aria-label')) control.setAttribute('aria-label', label);
  return el('div.ep-line.is-wide', { title: title ?? null }, el('label', null, label), control);
}

export interface NavOf {
  label: string;
  /** "Keyframe 2 of 3, at 0:48.3"; without one, how many there are. */
  text: string;
  /** Say what the diamond is for (when the text names none). */
  hint: boolean;
  /** The playhead is on one. */
  lit: boolean;
  what: string;
  /** The key on the keyboard that puts one, and why there can be none here. */
  key: string;
  why: string;
  prev: (() => void) | null;
  next: (() => void) | null;
  toggle: (() => void) | null;
}

/** Previous, the diamond that puts one at the playhead or takes it away, next. */
export function navLine(o: NavOf): HTMLElement {
  const button = (k: string, face: Node, title: string, act: (() => void) | null): HTMLButtonElement => {
    const b = el('button.vg-button.ep-nav', { type: 'button', title, 'aria-label': title, 'data-k': `nav:${k}` }, face);
    b.disabled = !act;
    if (act) b.addEventListener('click', act);
    return b;
  };
  const mid = button('here', diamond(o.lit), !o.toggle ? o.why : o.lit ? `Take this ${o.what} away` : `Put a ${o.what} at the playhead (${o.key})`, o.toggle);
  mid.classList.toggle('is-lit', o.lit);
  return line(o.label, el('div.ep-navs', null, button('before', arrowLeft(), `To the ${o.what} before`, o.prev), mid, button('next', arrowRight(), `To the next ${o.what}`, o.next),
    el('span.ep-navtext', null, o.text, ...(o.hint && o.toggle && !o.lit ? ['. ', diamond(false), ' adds one'] : []))));
}

/** "0:03.2": a time of the movie, everywhere on the Edit screen. */
export function clockText(s: number): string {
  const tenths = Math.round(Math.max(0, s) * 10);
  return `${Math.floor(tenths / 600)}:${((tenths % 600) / 10).toFixed(1).padStart(4, '0')}`;
}

/** The colour of a row, as its lane on the timeline has it. */
export function swatch(color: string): HTMLElement {
  const i = el('i.ep-dot');
  i.style.setProperty('--c', color);
  return i;
}

/** Make these the children of a box. Those that are in it already are not touched, so they stay as far scrolled
 *  as they are and keep the keyboard. */
export function refill(box: HTMLElement, ...children: (Node | null | undefined | false)[]): void {
  const want = children.filter((x): x is Node => !!x);
  for (const c of [...box.childNodes]) if (!want.includes(c)) box.removeChild(c);
  want.forEach((c, i) => { const at = box.childNodes[i] ?? null; if (at !== c) box.insertBefore(c, at); });
}
