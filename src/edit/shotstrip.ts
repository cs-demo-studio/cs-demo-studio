// The strip of cameras of a play (a "shot" in the code is a stretch with one camera; the panel says camera,
// because a shot in Counter-Strike is something else): a picture for each stretch, as wide as it is long in the movie, with the
// kills where they happen and the playhead on it. The pieces of a clip that follow each other in the
// movie are one play: a clip that was split, and a kill that is shown again after it.
// A press or a drag on it moves the playhead there, and the stretch under the playhead is the one the
// camera settings change. A drag on the border between two moves the change from one to the other.
import type { StudioApp } from '../app/app.ts';
import { el, fmtLength } from '../clips/dom.ts';
import { cloneEffect } from '../highlights/edit.ts';
import type { Project } from '../highlights/project.ts';
import type { Highlight, HighlightKill, MovieItem } from '../highlights/types.ts';
import { flightSymbol, loopSymbol, type CameraPics } from './pics.ts';
import { flights, isAgain, isEyes, killNumber, moveCut, shotIndexAt, shotsOf, type Shot } from './shots.ts';

export interface StripOf {
  /** The pieces of the play, in the order of the movie, and the one that is picked. */
  items: readonly MovieItem[];
  item: MovieItem;
  clip: Highlight;
  /** The kill that is picked. */
  kill: HighlightKill | null;
  /** The camera settings are open: the stretch they are of is marked. */
  open: boolean;
  /** Which camera of the picked item that is (cameraNow). */
  on: number;
  name: (slot: number) => string;
}

/** One stretch: camera `i` of its item, from `a` to `b` in movie seconds counted from the item's start. */
interface Block { item: MovieItem; shot: Shot; i: number; a: number; b: number; box?: HTMLElement }

/** A picture for about this many pixels: the shape of the movie at the height of the strip. */
const FRAME_W = 96;
/** The narrowest a stretch is drawn, and the narrowest that has room for "First person". */
const LEAST_W = 43, WORDS_W = 66;
/** Pixels on either side of a border that take hold of it. */
const GRAB = 5;
/** Two kills nearer than this many pixels share one flag. */
const FLAG_W = 15;

/** What a camera is called, in a word or two. */
export function shotName(s: Shot, own: number, name: (slot: number) => string): string {
  const e = s.effect;
  if (!e || isEyes(s, own)) return 'First person';
  switch (e.mode) {
    case 'pov':
    case 'victim': return `${name(e.slot)}'s eyes`;
    case 'path': return (e.keys?.length ?? 0) > 1 ? 'Path' : 'Still camera';
    case 'above': return 'From above';
    // (somebody else from outside: who it is says more than how)
    default: return e.slot !== own ? `On ${name(e.slot)}` : flights(s).in ? 'Fly in' : flights(s).out ? 'Fly out' : e.mode === 'orbit' ? 'Orbit' : 'Follow';
  }
}

/** The pieces of the item's clip right before and after it in the movie, the item among them. */
export function playOf(items: readonly MovieItem[], item: MovieItem): MovieItem[] {
  let a = items.indexOf(item), b = a;
  if (a < 0) return [item];
  while (a > 0 && items[a - 1].clipId === item.clipId) a--;
  while (b + 1 < items.length && items[b + 1].clipId === item.clipId) b++;
  return items.slice(a, b + 1);
}

export class ShotStrip {
  private app: StudioApp;
  private project: Project;
  private pics: CameraPics;
  private pick: () => void;
  private row: HTMLElement | null = null;
  private blocks: Block[] = [];
  /** The stretch the settings are of. */
  private cur: Block | null = null;
  /** What the strip shows, as text: it is drawn anew only when that changes. */
  private key = '';
  /** The picked item, as the strip was drawn. */
  private item: MovieItem | null = null;

  /** `pick` is called when the strip is pressed. */
  constructor(app: StudioApp, project: Project, pics: CameraPics, pick: () => void) {
    this.app = app;
    this.project = project;
    this.pics = pics;
    this.pick = pick;
  }

  /** Movie seconds from the start of an item to demo time t. */
  private out(item: MovieItem, t: number): number {
    const piece = this.project.pieceOf(item.id);
    return piece ? piece.outAt(Math.min(piece.clip.demoEnd, Math.max(piece.clip.demoStart, t))) : t - item.start;
  }

  build(of: StripOf): HTMLElement {
    const { item, clip } = of, all = this.project.items(), was = this.blocks;
    this.item = item;
    this.blocks = of.items.flatMap((it) => shotsOf(it).map((shot, i) => ({ item: it, shot, i, a: this.out(it, shot.start), b: this.out(it, shot.end) })));
    const width = this.row?.isConnected && this.row.clientWidth > 0 ? this.row.clientWidth : 410;
    const length = Math.max(0.1, this.blocks.reduce((n, x) => n + x.b - x.a, 0)), on = this.blocks.find((x) => x.item === item && x.i === of.on) ?? null;
    this.cur = on;
    const key = JSON.stringify([of.items, item.id, clip.id, of.kill?.time ?? null, of.open, on ? this.blocks.indexOf(on) : -1, width, all.map((x) => x.id), this.blocks.map((x) => [x.a, x.b])]);
    if (key === this.key && this.row?.isConnected) { this.blocks.forEach((x, i) => { x.box = was[i].box; }); return this.row; }
    this.key = key;
    const row = el('div.ep-shots', { role: 'group', 'data-keys': 'ArrowLeft ArrowRight Home End Delete Backspace',
      'aria-label': 'The cameras of this play, in the order they are seen. Left and right go from one to the next, Control with left or right moves where it starts, Delete removes it' });
    this.blocks.forEach((x, n) => {
      const s = x.shot, eyes = isEyes(s, clip.slot), name = shotName(s, clip.slot, of.name), px = Math.max(LEAST_W, (width * (x.b - x.a)) / length);
      const inside = clip.kills.filter((k) => k.time >= s.start && k.time < s.end), film = el('span.ep-campic');
      const pictures = Math.max(1, Math.round(px / FRAME_W)), again = isAgain(all, x.item), picked = of.open && x === on;
      for (let k = 0; k < pictures; k++) {
        const img = el('img', { alt: '', draggable: false });
        this.pics.show({ clip, time: this.moment(s, inside, eyes, k, pictures), mode: s.effect?.mode ?? 'pov', slot: s.effect?.slot ?? clip.slot, effect: s.effect, real: true }, img);
        film.append(img);
      }
      const block = el('button.ep-cam', { type: 'button', 'data-k': `cam:${x.item.id}:${x.i}`, tabIndex: x === (on ?? this.blocks[0]) ? 0 : -1,
        'aria-label': `Camera ${n + 1} of ${this.blocks.length}: ${name}${again ? ', shown once more' : ''}, ${(x.b - x.a).toFixed(1)} seconds`, title: `${name}${again ? ', shown once more' : ''}, ${fmtLength(x.b - x.a)}. Press or drag to move the playhead, drag a border to move it`, 'aria-pressed': String(picked) },
        // (a short stretch in first person: its picture says it)
        film, px < WORDS_W && name === 'First person' ? null : el('span.ep-camname', null, name));
      block.style.flexGrow = String(Math.max(0.01, x.b - x.a));
      block.classList.toggle('is-on', picked);
      block.classList.toggle('is-aside', of.items.length > 1 && x.item !== item);
      block.classList.toggle('is-next', x.i === 0 && n > 0);
      if (x.i === 0 && again) block.append(el('span.ep-again', { title: 'Shown once more' }, loopSymbol()));
      this.flags(block, x, inside, clip, of.kill, px);
      // the camera flies on into the next stretch instead of a cut
      const next = this.blocks[n + 1];
      if (next?.item === x.item && ((flights(s).in && isEyes(next.shot, clip.slot)) || (flights(next.shot).out && eyes))) {
        block.classList.add('is-joined');
        block.append(el('span.ep-flight', { title: 'Flies on without a cut' }, flightSymbol()));
      }
      // (Enter: a click that no pointer made)
      block.addEventListener('click', (ev) => { if (!ev.detail) this.go(x); });
      x.box = block;
      row.append(block);
    });
    row.append(el('i.ep-needle'));
    row.addEventListener('pointermove', (ev) => { if (!ev.buttons) row.style.cursor = this.borderAt(ev.clientX) >= 0 ? 'ew-resize' : ''; });
    row.addEventListener('pointerdown', (ev) => this.press(ev));
    this.row = row;
    return row;
  }

  /** The kills of a stretch; those too near to each other for a flag each share one. */
  private flags(block: HTMLElement, x: Block, inside: readonly HighlightKill[], clip: Highlight, picked: HighlightKill | null, px: number): void {
    const groups: { at: number; kills: HighlightKill[] }[] = [];
    for (const k of inside) {
      const at = (this.out(x.item, k.time) - x.a) / Math.max(1e-6, x.b - x.a), last = groups[groups.length - 1];
      if (last && (at - last.at) * px < FLAG_W) last.kills.push(k); else groups.push({ at, kills: [k] });
    }
    for (const g of groups) {
      const first = killNumber(clip, g.kills[0]), last = killNumber(clip, g.kills[g.kills.length - 1]), text = first === last ? String(first) : `${first}-${last}`, flag = el('span.ep-flag', { title: `Kill ${text}` }, text);
      flag.classList.toggle('is-on', !!picked && g.kills.includes(picked));
      flag.style.left = `${g.at * 100}%`;
      block.append(flag);
    }
  }

  /** The moment picture k of n of a stretch shows: a kill just before it happens, or the middle of its part
   *  (of a flight, where the player is still seen from outside). */
  private moment(s: Shot, inside: readonly HighlightKill[], eyes: boolean, k: number, n: number): number {
    const part = (s.end - s.start) / n, from = s.start + part * k;
    const kill = eyes || s.effect?.mode === 'victim' ? inside.find((x) => x.time >= from && x.time < from + part) : undefined;
    const at = kill ? kill.time - 0.08 : from + part * (n > 1 ? 0.5 : flights(s).in ? 0.3 : flights(s).out ? 0.75 : 0.5);
    return Math.min(s.end - 0.03, Math.max(s.start + 0.03, at));
  }

  /** Where the playhead is: in the picked piece of the play when it is in that, else in another one. */
  private at(): { b: Block; t: number } | null {
    for (const id of [this.item?.id, ...new Set(this.blocks.map((x) => x.item.id))]) {
      const t = id ? this.project.timeIn(id) : null, mine = this.blocks.filter((x) => x.item.id === id);
      if (t !== null && mine.length) return { b: mine[shotIndexAt(mine.map((x) => x.shot), t)], t };
    }
    return null;
  }

  // ------------------------------------------------------------ the pointer

  /** The block whose left border x is on, when that is a border between two cameras of one item (-1: none). */
  private borderAt(x: number): number {
    return this.blocks.findIndex((b) => b.i > 0 && !!b.box?.isConnected && Math.abs(b.box.getBoundingClientRect().left - x) <= GRAB);
  }

  private press(ev: PointerEvent): void {
    const p = this.project;
    if (ev.button !== 0 || p.exporting) return;
    ev.preventDefault();
    this.app.pause();
    const n = this.borderAt(ev.clientX), x0 = ev.clientX;
    let act = (x: number): void => this.scrub(x), done = (): void => { /* nothing to keep */ };
    if (n > 0) {
      // the strip is drawn anew while the border moves: the scale of the start holds
      const b = this.blocks[n], before = this.blocks[n - 1], id = b.item.id, piece = p.pieceOf(id);
      const perPixel = (b.b - before.a) / Math.max(1, b.box!.getBoundingClientRect().right - before.box!.getBoundingClientRect().left);
      // (from the cameras as they were at every step: a path that was cut off is whole again on the way back)
      const cameras = b.item.effects.map(cloneEffect);
      act = (x) => {
        const item = p.item(id);
        if (item) item.effects = cameras.map(cloneEffect);
        const at = item && piece ? moveCut(item, b.i, piece.demoAt(Math.max(before.a, Math.min(b.b, b.a + (x - x0) * perPixel)))) : null;
        if (at !== null) { p.changed(); p.seekItem(id, at + 0.01); }
      };
      done = () => p.commit();
      this.choose(b);
      p.seekItem(id, b.shot.start + 0.01);
      document.body.style.cursor = 'ew-resize';
    } else this.scrub(x0);
    const move = (e: PointerEvent): void => act(e.clientX);
    const off = (): void => {
      for (const x of ['pointerup', 'pointercancel', 'blur']) window.removeEventListener(x, off);
      window.removeEventListener('pointermove', move);
      document.body.style.cursor = '';
      done();
    };
    window.addEventListener('pointermove', move);
    for (const x of ['pointerup', 'pointercancel', 'blur']) window.addEventListener(x, off);
    this.pick();
  }

  /** This camera is picked: its effect stands out on the timeline, and Delete takes the camera out, not the clip. */
  private choose(x: Block): void {
    const { effect } = x.shot;
    this.project.sel = effect ? { kind: 'effect', item: x.item.id, id: effect.id, by: 'panel' } : { kind: 'item', id: x.item.id, by: 'panel' };
  }

  /** Go to a camera: to its start, or to where a flight out of the eyes can be seen. */
  private go(x: Block): void {
    const p = this.project, { start, end } = x.shot;
    this.app.pause();
    this.choose(x);
    p.seekItem(x.item.id, start + (flights(x.shot).out ? (end - start) * 0.7 : Math.min(0.02, (end - start) / 2)));
    p.emit();
    this.pick();
  }

  /** To the camera `by` places on from the one under the playhead (as far as there are any). */
  step(by: number): void {
    const at = this.cur, i = at ? this.blocks.indexOf(at) : 0, to = this.blocks[Math.max(0, Math.min(this.blocks.length - 1, i + by))];
    if (to && to !== at) this.go(to);
  }

  /** Move the playhead to where x is on the strip. */
  private scrub(x: number): void {
    const p = this.project, shown = this.blocks.filter((b) => b.box?.isConnected);
    const b = shown.find((y) => x < y.box!.getBoundingClientRect().right) ?? shown[shown.length - 1];
    if (!b) return;
    const box = b.box!.getBoundingClientRect(), s = b.shot, piece = p.pieceOf(b.item.id);
    const k = Math.min(1, Math.max(0, (x - box.left) / Math.max(1, box.width)));
    const at = piece ? piece.momentAt(b.a + (b.b - b.a) * k) : { demo: s.start + (s.end - s.start) * k, into: 0 };
    this.choose(b);
    p.seekItem(b.item.id, at.into > 0 ? at.demo : Math.min(s.end - 0.005, Math.max(s.start, at.demo)), at.into);
    p.emit();
  }

  /** Put the line of the playhead where it is now; also while the movie plays. */
  needle(): void {
    const line = this.row?.querySelector<HTMLElement>('.ep-needle');
    if (!this.row?.isConnected || !line) return;
    const at = this.at(), box = at?.b.box;
    line.hidden = !box;
    if (!at || !box) return;
    // (by the clock of the movie: where the demo stands still the needle goes on)
    const { b, t } = at, piece = this.project.pieceOf(b.item.id), out = piece ? this.project.outTime() - piece.outStart : this.out(b.item, t);
    line.style.left = `${box.offsetLeft + box.offsetWidth * Math.min(1, Math.max(0, (out - b.a) / Math.max(1e-6, b.b - b.a)))}px`;
  }
}
