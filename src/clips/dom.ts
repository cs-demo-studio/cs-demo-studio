// Small DOM helpers for the Highlights panel (VGUI classes come from src/ui/vgui.css).

type Attrs = Record<string, string | number | boolean | null | undefined | ((ev: Event) => void)>;
type Child = Node | string | number | null | undefined | false;

/** el('div.vg-group', { title: 'x', onclick: fn }, child, 'text') */
export function el<K extends keyof HTMLElementTagNameMap>(tagAndClasses: K | `${K}.${string}`, attrs?: Attrs | null, ...children: (Child | Child[])[]): HTMLElementTagNameMap[K] {
  const [tag, ...classes] = tagAndClasses.split('.');
  const node = document.createElement(tag as K);
  if (classes.length) node.className = classes.join(' ');
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === null || v === undefined || v === false) continue;
      if (typeof v === 'function') node.addEventListener(k.replace(/^on/, ''), v as EventListener);
      else if (k === 'class') node.className = (node.className ? node.className + ' ' : '') + String(v);
      else if (k === 'style') node.setAttribute('style', String(v));
      else if (k in node && typeof (node as unknown as Record<string, unknown>)[k] !== 'object') (node as unknown as Record<string, unknown>)[k] = v;
      else node.setAttribute(k, v === true ? '' : String(v));
    }
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    node.append(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c);
  }
  return node;
}

export function clearEl(node: Element): void {
  while (node.firstChild) node.removeChild(node.firstChild);
}

export function vgButton(text: string, onClick: () => void, opts: { title?: string; isDefault?: boolean; small?: boolean; disabled?: boolean } = {}): HTMLButtonElement {
  const b = el('button.vg-button', { type: 'button', title: opts.title ?? null });
  if (opts.isDefault) b.classList.add('is-default');
  if (opts.small) b.classList.add('is-small');
  b.disabled = !!opts.disabled;
  b.textContent = text;
  b.addEventListener('click', () => { if (!b.disabled) onClick(); });
  return b;
}

export function vgCheck(label: string, checked: boolean, onChange: (v: boolean) => void, title?: string): { label: HTMLLabelElement; input: HTMLInputElement } {
  const input = el('input', { type: 'checkbox' });
  input.checked = checked;
  input.addEventListener('change', () => onChange(input.checked));
  const lab = el('label.vg-check', { title: title ?? null }, input, label);
  return { label: lab, input };
}

export function vgSelect<T extends string>(options: [T, string][], value: T, onChange: (v: T) => void, title?: string): HTMLSelectElement {
  const s = el('select.vg-select', { title: title ?? null });
  for (const [v, text] of options) {
    const o = el('option', { value: v }, text);
    if (v === value) o.selected = true;
    s.append(o);
  }
  // picked with the mouse, the list gives the keyboard back: the next key is a shortcut, not another choice
  let clicked = false;
  s.addEventListener('pointerdown', () => { clicked = true; });
  s.addEventListener('keydown', () => { clicked = false; });
  s.addEventListener('change', () => { if (clicked) s.blur(); onChange(s.value as T); });
  return s;
}

export function vgField(label: string, ...controls: (Node | null)[]): HTMLElement {
  return el('div.vg-field', null, el('span.vg-label', { style: 'width:96px' }, label), ...controls);
}

export function vgGroup(title: string, ...children: (Node | null)[]): HTMLElement {
  return el('div.vg-group', null, el('div.vg-group-title', null, title), ...children);
}

/** A small modal question; resolves with the index of the button pressed (Escape = the last one). `until` gets
 *  a function that takes the question away, as Escape does, for when what it is about goes away meanwhile; it
 *  answers with how to take that back. */
export function askChoice(title: string, text: string, buttons: string[], until?: (away: () => void) => () => void): Promise<number> {
  return new Promise((resolve) => {
    const dlg = new Modal(title, 360, { closeBox: true });
    const finish = (i: number) => {
      off?.();
      removeEventListener('keydown', onKey, true);
      dlg.close();
      resolve(i);
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape') return;
      ev.preventDefault();
      ev.stopPropagation();
      finish(buttons.length - 1);
    };
    const off = until?.(() => finish(buttons.length - 1));
    dlg.onCloseBox = () => finish(buttons.length - 1);
    dlg.body.append(el('div.vg-label', { style: 'white-space:normal;margin:4px 0 2px' }, text));
    buttons.forEach((b, i) => dlg.buttons.append(vgButton(b, () => finish(i), { isDefault: i === 0 })));
    addEventListener('keydown', onKey, true);
    dlg.open();
    (dlg.buttons.firstElementChild as HTMLButtonElement | null)?.focus();
  });
}

/** "1:07" for output seconds. */
export function fmtLength(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** Segmented VGUI progress bar. */
export class Progress {
  readonly el: HTMLElement;
  private bar: HTMLElement;
  constructor() {
    this.bar = el('div.vg-progress-bar', { style: 'width:0' });
    this.el = el('div.vg-progress', null, this.bar);
  }
  set(fraction: number): void {
    const f = Math.max(0, Math.min(1, fraction || 0));
    const inner = this.el.clientWidth - 6;
    if (inner > 0) {
      const segs = Math.floor((inner + 2) / 8);
      this.bar.style.width = `${Math.round(segs * f) * 8}px`;
    } else {
      this.bar.style.width = `${(f * 100).toFixed(1)}%`;
    }
  }
}

/** What a window says under its bar: how far it is, the file it made, or what went wrong. A long list of
 *  failed exports scrolls, so the buttons under it stay on the screen. */
export function statusText(): HTMLElement {
  return el('div.vg-label-dim.vg-status.vg-scroll');
}

/** A modal VGUI frame centred on the window. It stays inside when the window gets smaller or its text longer.
 *  With `closeBox` the title bar gets the game's close box (it calls onCloseBox, or close()); with `draggable`
 *  the frame moves by its title bar. */
export class Modal {
  readonly layer: HTMLElement;
  readonly frame: HTMLElement;
  readonly body: HTMLElement;
  readonly buttons: HTMLElement;
  readonly titleEl: HTMLElement;
  private titleText: Text;
  onCloseBox: (() => void) | null = null;
  private stayInside = (): void => { const r = this.frame.getBoundingClientRect(); this.moveTo(r.left, r.top); };
  private grows = new ResizeObserver(this.stayInside);
  constructor(title: string, width: number, opts: { closeBox?: boolean; draggable?: boolean } = {}) {
    this.titleText = document.createTextNode(title);
    this.titleEl = el('div.vg-frame-title', null, this.titleText);
    if (opts.closeBox) {
      const x = el('button.vg-frame-close', { type: 'button', title: 'Close' });
      x.addEventListener('click', () => { if (this.onCloseBox) this.onCloseBox(); else this.close(); });
      this.titleEl.append(x);
    }
    this.buttons = el('div.vg-frame-buttons');
    this.body = el('div.vg-frame-body');
    this.frame = el('div.vg-frame', { style: `width:${width}px` }, this.titleEl, this.body);
    this.layer = el('div.vg-modal-layer', null, this.frame);
    if (opts.draggable) this.makeDraggable();
  }
  setTitle(t: string): void { this.titleText.textContent = t; }
  open(): void {
    this.body.append(this.buttons);
    document.body.append(this.layer);
    const r = this.frame.getBoundingClientRect();
    this.frame.style.left = `${Math.max(0, Math.round((innerWidth - r.width) / 2))}px`;
    this.frame.style.top = `${Math.max(0, Math.round((innerHeight - r.height) / 2.4))}px`;
    addEventListener('resize', this.stayInside);
    this.grows.observe(this.frame);
  }
  /** Put the frame's top left corner at (x, y), kept inside the window. */
  moveTo(x: number, y: number): void {
    const r = this.frame.getBoundingClientRect();
    this.frame.style.left = `${Math.round(Math.min(Math.max(0, x), Math.max(0, innerWidth - r.width)))}px`;
    this.frame.style.top = `${Math.round(Math.min(Math.max(0, y), Math.max(0, innerHeight - r.height)))}px`;
  }
  close(): void {
    this.layer.remove();
    removeEventListener('resize', this.stayInside);
    this.grows.disconnect();
  }
  private makeDraggable(): void {
    this.titleEl.addEventListener('pointerdown', (ev) => {
      if ((ev.target as HTMLElement).closest('button') || ev.button !== 0) return;
      const r = this.frame.getBoundingClientRect();
      const dx = ev.clientX - r.left, dy = ev.clientY - r.top;
      this.titleEl.setPointerCapture(ev.pointerId);
      const move = (e: PointerEvent) => {
        this.frame.style.left = `${Math.min(Math.max(0, e.clientX - dx), innerWidth - 40)}px`;
        this.frame.style.top = `${Math.min(Math.max(0, e.clientY - dy), innerHeight - 26)}px`;
      };
      const up = () => {
        this.titleEl.removeEventListener('pointermove', move);
        this.titleEl.removeEventListener('pointerup', up);
        this.titleEl.removeEventListener('pointercancel', up);
      };
      this.titleEl.addEventListener('pointermove', move);
      this.titleEl.addEventListener('pointerup', up);
      this.titleEl.addEventListener('pointercancel', up);
    });
  }
}
