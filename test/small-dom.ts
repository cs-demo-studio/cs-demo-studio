// A very small page for running parts of the UI in Node: elements with classes, texts, titles and
// events that bubble. It does no layout and no drawing.

export class SmallEvent {
  type: string;
  defaultPrevented = false;
  target: unknown = null;
  stopped = false;
  [k: string]: unknown;
  constructor(type: string, init: Record<string, unknown> = {}) { this.type = type; Object.assign(this, init); }
  preventDefault() { this.defaultPrevented = true; }
  stopPropagation() { this.stopped = true; }
}

type Listener = (ev: SmallEvent) => void;

export class SmallElement {
  readonly tagName: string;
  parentNode: SmallElement | null = null;
  childNodes: (SmallElement | string)[] = [];
  private classes = new Set<string>();
  private attrs = new Map<string, string>();
  private listeners = new Map<string, Listener[]>();
  style: Record<string, unknown> = {};
  dataset: Record<string, string> = {};
  hidden = false; disabled = false; checked = false; selected = false; type = ''; title = ''; tabIndex = -1;
  private typed: string | null = null;
  /** What was typed or picked; a list shows its selected choice, or the first. */
  get value(): string {
    if (this.typed !== null) return this.typed;
    return this.tagName === 'SELECT' ? (this.children.find((o) => o.selected) ?? this.children[0])?.value ?? '' : '';
  }
  set value(v: string) { this.typed = String(v); }
  width = 300; height = 150; scrollTop = 0; scrollLeft = 0; clientWidth = 600; clientHeight = 300; offsetTop = 0; offsetLeft = 0; offsetHeight = 18; offsetWidth = 40;
  constructor(tag: string) { this.tagName = tag.toUpperCase(); }
  readonly classList = {
    add: (...c: string[]) => { for (const x of c) this.classes.add(x); },
    remove: (...c: string[]) => { for (const x of c) this.classes.delete(x); },
    contains: (c: string) => this.classes.has(c),
    toggle: (c: string, on = !this.classes.has(c)) => { if (on) this.classes.add(c); else this.classes.delete(c); return on; },
  };
  get className() { return [...this.classes].join(' '); }
  set className(v: string) { this.classes = new Set(v.split(/\s+/).filter(Boolean)); }
  get children(): SmallElement[] { return this.childNodes.filter((c): c is SmallElement => c instanceof SmallElement); }
  get firstChild() { return this.childNodes[0] ?? null; }
  get offsetParent(): SmallElement | null { return this.parentNode; }
  get textContent(): string { return this.childNodes.map((c) => (typeof c === 'string' ? c : c.textContent)).join(''); }
  set textContent(v: string) { this.childNodes = v ? [v] : []; }
  append(...cs: (SmallElement | string | { frag: (SmallElement | string)[] })[]) {
    for (const c of cs) {
      if (typeof c === 'object' && 'frag' in c) { this.append(...c.frag.splice(0)); continue; }
      if (c instanceof SmallElement) { c.parentNode?.removeChild(c); c.parentNode = this; }
      this.childNodes.push(c);
    }
  }
  insertBefore(c: SmallElement, before: SmallElement) {
    this.append(c);
    this.childNodes.splice(this.childNodes.indexOf(before), 0, this.childNodes.pop()!);
  }
  removeChild(c: SmallElement | string) { this.childNodes = this.childNodes.filter((x) => x !== c); if (c instanceof SmallElement) c.parentNode = null; }
  remove() { this.parentNode?.removeChild(this); }
  replaceChildren(...cs: (SmallElement | string)[]) { for (const c of [...this.childNodes]) this.removeChild(c); this.append(...cs); }
  setAttribute(k: string, v: string) { this.attrs.set(k, v); if (k.startsWith('data-')) this.dataset[k.slice(5).replace(/-(\w)/g, (_m, x: string) => x.toUpperCase())] = v; }
  getAttribute(k: string) { return this.attrs.get(k) ?? null; }
  removeAttribute(k: string) { this.attrs.delete(k); }
  /** A tag, classes, or one [attribute]; several with commas. */
  matches(sel: string): boolean {
    return sel.split(',').some((part) => {
      const s = part.trim();
      if (s.startsWith('[')) return this.attrs.has(s.slice(1, -1));
      const [tag, ...classes] = s.split('.');
      return (!tag || this.tagName === tag.toUpperCase()) && classes.every((c) => this.classes.has(c));
    });
  }
  closest(sel: string): SmallElement | null { return this.matches(sel) ? this : this.parentNode?.closest(sel) ?? null; }
  querySelectorAll(sel: string): SmallElement[] {
    return this.children.flatMap((c) => [...(c.matches(sel) ? [c] : []), ...c.querySelectorAll(sel)]);
  }
  querySelector(sel: string): SmallElement | null { return this.querySelectorAll(sel)[0] ?? null; }
  addEventListener(type: string, f: Listener) { this.listeners.set(type, [...(this.listeners.get(type) ?? []), f]); }
  removeEventListener(type: string, f: Listener) { this.listeners.set(type, (this.listeners.get(type) ?? []).filter((x) => x !== f)); }
  dispatchEvent(ev: SmallEvent): boolean {
    ev.target ??= this;
    for (let n: SmallElement | null = this; n && !ev.stopped; n = n.parentNode) for (const f of n.listeners.get(ev.type) ?? []) f.call(n, ev);
    return !ev.defaultPrevented;
  }
  click() { if (!this.disabled) this.dispatchEvent(new SmallEvent('click')); }
  focus() {} blur() {} scrollIntoView() {} setPointerCapture() {} releasePointerCapture() {} hasPointerCapture() { return false; }
  getBoundingClientRect() { return { left: 0, top: 0, width: this.clientWidth, height: this.clientHeight }; }
  getContext() { return new Proxy({} as Record<string, unknown>, { get: (o, k) => (k in o ? o[k as string] : () => ({ width: 0 })), set: (o, k, v) => { o[k as string] = v; return true; } }); }
}

/** Puts the page in place; returns what sends a key press to the window. */
export function smallPage(): { key: (key: string, more?: Record<string, unknown>) => SmallEvent } {
  const g = globalThis as unknown as Record<string, unknown>;
  const win = new SmallElement('window'), body = new SmallElement('body');
  g.document = {
    body, activeElement: body, visibilityState: 'visible', title: '',
    createElement: (t: string) => new SmallElement(t), createTextNode: (t: string) => t, createDocumentFragment: () => { const frag: (SmallElement | string)[] = []; return { frag, append: (...c: (SmallElement | string)[]) => { frag.push(...c); } }; },
    querySelector: (s: string) => body.querySelector(s), querySelectorAll: (s: string) => body.querySelectorAll(s), addEventListener() {},
  };
  g.window = globalThis;
  g.innerWidth = 1100;
  g.innerHeight = 680;
  g.addEventListener = (t: string, f: Listener) => win.addEventListener(t, f);
  g.removeEventListener = (t: string, f: Listener) => win.removeEventListener(t, f);
  g.HTMLElement = SmallElement;
  g.Node = SmallElement;
  g.ResizeObserver = class { observe() {} disconnect() {} };
  g.MutationObserver = class { observe() {} disconnect() {} };
  return { key: (key, more = {}) => { const ev = new SmallEvent('keydown', { key, shiftKey: false, ctrlKey: false, altKey: false, metaKey: false, target: body, ...more }); win.dispatchEvent(ev); return ev; } };
}
