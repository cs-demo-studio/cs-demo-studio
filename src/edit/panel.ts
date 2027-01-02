// The side panel of the Edit screen, from top to bottom:
//
//   - the movie: its clips as pictures, and between them how one goes over into the next;
//   - the picked clip's cameras as a strip of pictures (shotstrip.ts), with ready-made angles;
//   - the board: a line for each other effect and a square for each kill, the whole clip and the marked
//     range. A click on a square puts the effect there, and what is there can be clicked;
//   - the settings of what is picked, always in this place;
//   - the buttons that never move: see the clip raw, copy, reset, and on to the export.
//
// The clip in the panel is the one under the playhead: what is seen is what is changed. The names, the
// order and the colours of the lines are those of the timeline's lanes (rows.ts).
//
// Everything can be done from the keyboard. Tab goes from part to part, the arrows go round in one, Enter
// presses, Delete takes away, and Ctrl with an arrow moves a clip or the start of a camera. The panel is
// drawn anew when something changes, and the control that had the keyboard has it again (data-k).
import type { StudioApp } from '../app/app.ts';
import { isTyping } from '../app/cameracontrol.ts';
import { el, fmtLength, vgButton, vgCheck } from '../clips/dom.ts';
import { BUILDUP_PARTS, buildupTitle, NO_BUILDUP_TITLE, PART_LABEL, type BuildupPart } from '../highlights/buildup.ts';
import { roundText } from '../highlights/edit.ts';
import type { Project } from '../highlights/project.ts';
import type { Thumbs } from '../highlights/thumbs.ts';
import { TRANSITION_LABEL, TRANSITION_ORDER, type Highlight, type HighlightKill, type Hold, type MovieItem } from '../highlights/types.ts';
import { focusByKeys } from '../ui/ownkeys.ts';
import { nameOfSlot } from '../ui/players.ts';
import { addCamera, cameraLength, cameraNow, canAddCamera, canRemoveCamera, copyCamera, flyCamera, killOf, lasting, NEW_LENGTHS, newLength, nudgeCamera, putCamera, removeCamera, secondsOf, setNewLength, type CameraNow } from './cameras.ts';
import { choice, clockText, refill, ROUND, swatch } from './controls.ts';
import { arrowLeft, arrowRight, CameraPics, joinSymbol, loopSymbol, symbol } from './pics.ts';
import { canCopy, isOn, isWhole, killsIn, LINES, partAt, partsOf, ROW_COLOR, ROW_LABEL, ROW_TITLE, shortValue, valueText, victimSpan, whenOnKill, whereAll, type LineId, type Part, type Place, type RowId } from './rows.ts';
import { RowSettings } from './settings.ts';
import { againItem, againKill, angleCamera, angleSpan, isAgain, isEyes, killNumber, shotsOf, type AngleKind, type CameraEffect } from './shots.ts';
import { playOf, ShotStrip, shotName } from './shotstrip.ts';

type Scope = 'kill' | 'clip' | 'range';
type Span = { start: number; end: number };
/** What is picked in the board: a kill, the whole clip or a range, the clip's kills, the marked range, and what the
 *  open line has there. */
interface At { scope: Scope; place: Place; kills: HighlightKill[]; n: number; range: Span | null; part: Part | null }
/** A line of a menu; null when it cannot be done here, 'head' for a line that only says something. */
type Choice = [string, (() => void) | null, 'head'?];
/** A line of a menu with a few values side by side: it stays open when one is picked. */
interface Values { label: string; options: readonly (readonly [string, string, string?])[]; value: () => string; pick: (v: string) => void }

/** Seconds before and after a transition that are played when it is picked. */
const AROUND_JOIN = 1;
/** Seconds the playhead can be away from a picked effect that is on no kill before it is not meant any more. */
const NEAR = 0.5;
const over = (part: Span, k: HighlightKill): boolean => k.time >= part.start - 0.02 && k.time <= part.end + 0.02;
const nearestTo = <T>(all: readonly T[], away: (x: T) => number): T | null => all.reduce<T | null>((best, x) => (best === null || away(x) < away(best) - 1e-6 ? x : best), null);
/** The narrowest square of the board. With more kills than fit side by side they are wider, and it scrolls. */
const CELL_W = 30, FIT = 8, WIDE_CELL_W = 48;

export class EditPanel {
  readonly el: HTMLElement;
  private app: StudioApp;
  private project: Project;
  private thumbs: Thumbs;
  private pics: CameraPics;
  private settings: RowSettings;
  private strip: ShotStrip;
  /** The transition that is picked (the item that comes in with it). */
  private join: string | null = null;
  /** What the user chose; null: the kill when the clip has one, else the whole clip. */
  private scope: Scope | null = null;
  /** The kill that was clicked. The playhead tells which one is meant, but not of two at the same moment. */
  private kill: HighlightKill | null = null;
  /** A control is changing its effect: the panel is not drawn anew under the mouse. */
  private quiet = false;
  /** A slider is held: it has to stay the same one until it is let go, whatever changes meanwhile (with the speed the
   *  whole movie gets longer). `late`: something did, and is drawn then. */
  private held = false;
  private late = false;
  /** Everything the panel shows, as text, to see whether it changed, and the clips and effects it was drawn for:
   *  undo puts new ones in their place, and the buttons must not change the old ones. */
  private key = '';
  private drawnFor: readonly object[] = [];
  /** The moment of the picked clip the panel was drawn for. While the movie plays it stays: what a button does is
   *  what the panel shows, not what is on screen a little later. */
  private shown: { item: string; t: number } | null = null;
  /** Parts that are drawn anew only when what they show has changed: following the playhead has to be quick. */
  private kept = new Map<string, { key: string; of: readonly object[]; el: HTMLElement }>();
  private lastSel = '';
  /** A stretch of the speed line that is picked: a moment in it. (It is no effect with a name of its own.) */
  private stretch: { item: string; at: number } | null = null;
  /** Where the playhead was, and whether the movie played since then. */
  private lastT = -1;
  private ran = false;
  /** Movie time at which a part that is played stops. */
  private stopAt: number | null = null;
  /** The squares of the board by line and column, for the arrows, and where the keyboard is in it. */
  private grid: HTMLElement[][] = [];
  private gridAt: [number, number] = [0, 0];
  /** The clip that is dragged to another place. */
  private dragged: string | null = null;

  constructor(app: StudioApp, project: Project, thumbs: Thumbs) {
    this.app = app;
    this.project = project;
    this.thumbs = thumbs;
    this.pics = new CameraPics(app);
    this.pics.busy = () => project.exporting;
    this.el = el('div.ep.vg-scroll', { 'aria-label': 'Edit', role: 'region', 'data-keys': 'Delete Backspace' });
    this.settings = new RowSettings(app, project, this.pics, {
      edited: () => this.edited(),
      quietly: (act) => { this.quiet = true; try { act(); } finally { this.quiet = false; } },
      rebuild: () => { this.key = ''; project.changed(); project.commit(); },
      strip: () => this.drawStrip(),
    });
    this.strip = new ShotStrip(app, project, this.pics, () => { this.open = 'camera'; this.update(); });
    project.panelPick = { on: () => this.somethingOn(), text: () => this.pickText(), takeOff: () => this.takeOff() };
    this.el.addEventListener('keydown', (ev) => this.onKey(ev));
    // whatever is clicked here except a clip itself: Delete is for that now, and not for the clip. (Nothing is
    // drawn anew yet: the button that is being pressed has to stay.)
    this.el.addEventListener('pointerdown', (ev) => {
      if ((ev.target as HTMLElement).matches('input[type=range]')) this.hold();
      const s = project.sel;
      if (s?.kind === 'item' && !(ev.target as HTMLElement).closest('.ep-top')) { project.sel = { ...s, by: 'panel' }; this.lastSel = JSON.stringify(project.sel); }
    }, true);
    project.on(() => this.update());
    app.on('state', () => { if (app.state.playing) this.ran = true; else this.stopAt = null; this.update(); });
    app.on('tick', () => this.tick());
    // (how many pictures the strip has, and where its needle is, go by its width)
    window.addEventListener('resize', () => { this.key = ''; this.update(); });
    this.update();
  }

  /** The effect whose settings are open; the timeline lights its lane, and its keys open one too. */
  private get open(): RowId | null { return this.project.openRow; }
  private set open(row: RowId | null) { this.project.openRow = row; if (row) this.join = null; }

  private tick(): void {
    const { app, project: p } = this;
    if (app.state.screen !== 'edit') return;
    if (app.state.playing) {
      this.strip.needle();
      if (this.stopAt !== null && p.outTime() >= this.stopAt) { this.stopAt = null; app.pause(); }
    } else if (Math.abs(p.outTime() - this.lastT) > 1e-3) this.update();
  }

  // ------------------------------------------------------------ keeping up

  update(): void {
    const p = this.project;
    if (this.app.state.screen !== 'edit') return;
    if (this.held) { this.late = true; return; }
    this.el.inert = p.exporting;
    if (this.followPlayhead()) { p.emit(); return; }
    this.followPick();
    if (this.join && !(p.items().findIndex((x) => x.id === this.join) > 0)) this.join = null;
    const mine = this.item(), key = JSON.stringify([this.app.timeline ? 1 : 0, p.ready, p.waitText, p.exporting, p.items(), !!mine && p.canStartOver(mine.clipId), p.range, p.sel, p.fly, p.outTime().toFixed(2), mine && this.timeOf(mine).toFixed(3), this.scope, this.open, p.buildupOpen, this.join]);
    const drawn = p.items().flatMap((it) => [it, ...it.effects]);
    if (key === this.key && drawn.length === this.drawnFor.length && drawn.every((x, i) => x === this.drawnFor[i])) return;
    this.key = key;
    if (this.quiet) return;
    this.drawnFor = drawn;
    const item = this.item(), at = item ? this.placeNow(item, p.clipOf(item)).place : null;
    p.openKill = item && at?.kind === 'kill' ? { item: item.id, time: at.kill.time } : null;
    const had = this.hasKeys();
    this.draw();
    had?.();
  }

  private hold(): void {
    const ends = ['pointerup', 'pointercancel', 'blur'];
    const off = (): void => {
      for (const e of ends) window.removeEventListener(e, off, true);
      // (the slider says that it was let go right after this)
      setTimeout(() => { this.held = false; if (this.late) { this.late = false; this.update(); } });
    };
    this.held = true;
    for (const e of ends) window.addEventListener(e, off, true);
  }

  /** Something is picked in the panel: a square, a camera, a transition. */
  private choose(sel: NonNullable<Project['sel']>, more: { join?: string | null; stretch?: { item: string; at: number } | null } = {}): void {
    this.project.sel = sel;
    this.join = more.join ?? null;
    this.stretch = more.stretch ?? null;
    this.lastSel = JSON.stringify(sel);
  }

  /** What is worked on is what is on screen. The clip under the playhead is the picked one: the first when the
   *  screen opens, and the next one when the playhead moves on. In the clip a picked effect stays picked until the
   *  playhead is moved away from it by hand; playing the movie to look at it does not count. */
  private followPlayhead(): boolean {
    const p = this.project, t = p.outTime(), moved = Math.abs(t - this.lastT) > 1e-3, byHand = moved && !this.ran;
    this.lastT = t;
    if (this.app.state.playing) return false;
    this.ran = false;
    if (!p.ready || p.exporting || !p.items().length) return false;
    const under = p.itemAt(t)?.item ?? null, picked = p.selectedItem();
    const follow = (it: MovieItem): boolean => { this.choose({ kind: 'item', id: it.id, by: 'playhead' }); this.scope = null; return true; };
    if (!picked) return follow(under ?? p.items()[0]);
    if (!moved) return false;
    const join = this.join ? p.pieceOf(this.join) : null;
    if (join && t > join.outStart - AROUND_JOIN - 0.2 && t < join.outStart + join.transitionIn.duration + AROUND_JOIN + 0.2) return false;
    const demo = p.timeIn(picked.id);
    if (demo === null) return under ? follow(under) : false;
    if (!byHand || !this.hasLeft(picked, demo)) return false;
    this.choose({ kind: 'item', id: picked.id, by: 'playhead' });
    return true;
  }

  /** The playhead, at demo time t of the item, is not at the effect any more that is picked. */
  private hasLeft(item: MovieItem, t: number): boolean {
    const p = this.project, e = p.selectedEffect()?.effect, still = p.selectedHold()?.hold.time, point = p.selectedSpeedPoint()?.point.time ?? this.stretch?.at;
    if (e?.type === 'camera') return t < e.start - 0.0005 || t > e.end + 0.02;
    // (a pause is a moment, whatever the speed of the clip around it is)
    const part: Span | null = e ?? (still !== undefined ? { start: still, end: still } : point === undefined ? null : partsOf('speed', item).find((x) => point >= x.start - 1e-6 && point <= x.end + 1e-6) ?? { start: point, end: point });
    if (!part || (t >= part.start - NEAR && t <= part.end + NEAR)) return false;
    const kill = nearestTo(killsIn(p.clipOf(item), item), (k) => Math.abs(k.time - t));
    return !kill || !over(part, kill);
  }

  /** An effect, a key or a speed point picked on the timeline opens its settings, and any pick there closes those of
   *  a transition. */
  private followPick(): void {
    const p = this.project, s = p.sel, now = JSON.stringify(s);
    if (now === this.lastSel) return;
    this.lastSel = now;
    this.join = this.stretch = null;
    if (s?.kind === 'effect' || s?.kind === 'key') this.open = p.selectedEffect()?.effect.type ?? this.open;
    else if (s?.kind === 'speed') this.open = 'speed';
    else if (s?.kind === 'hold') this.open = 'pause';
  }

  /** A control changed its effect and shows it: everything but the controls stays as it is. */
  private edited(): void {
    this.quiet = true;
    try { this.project.changed(); } finally { this.quiet = false; }
    const item = this.item(), clip = this.project.clipOf(item), row = this.open;
    if (!item || !clip || !row || row === 'camera') return;
    const { part } = this.placeNow(item, clip), square = this.el.querySelector('.ep-on.is-picked');
    if (square && part) square.textContent = shortValue(row, part);
  }

  /** The strip of cameras and the line above the settings, while the slider of a camera's length is held. */
  private drawStrip(): void {
    const item = this.item(), clip = this.project.clipOf(item), was = this.el.querySelector('.ep-shots'), says = this.el.querySelector('.vg-group-title span');
    if (!item || !clip || !was) return;
    const now = this.cameras(item, clip), c = this.camera(item);
    if (now !== was) refill(this.el, ...[...this.el.childNodes].map((x) => (x === was ? now : x)));
    if (says && c) says.textContent = this.cameraText(c);
  }

  /** What a camera is called and how long it lasts, in seconds of video. */
  private cameraText(c: CameraNow): string {
    return `${shotName(c.shot, c.clip.slot, this.name)}, ${(cameraLength(this.project, c)?.now ?? secondsOf(this.project, c)).toFixed(1)} s`;
  }

  /** The control that is worked with the keyboard now, as a way to give it back after the panel was drawn
   *  anew. (One that was clicked does not get it back: the next key is a shortcut.) */
  private hasKeys(): (() => void) | null {
    const on = document.activeElement as HTMLElement | null;
    if (!on || !focusByKeys() || !this.el.contains(on)) return null;
    if (on.closest('.ep-board')) return () => this.grid[this.gridAt[0]]?.[this.gridAt[1]]?.focus({ preventScroll: true });
    const k = on.closest<HTMLElement>('[data-k]')?.dataset.k, label = on.getAttribute('aria-label') ?? '';
    return () => {
      const all = [...this.el.querySelectorAll<HTMLElement>('[data-k], [aria-label]')];
      const same = (k ? all.find((x) => x.dataset.k === k) : null) ?? all.find((x) => !!label && x.tagName === on.tagName && x.getAttribute('aria-label') === label);
      // (what was removed: the one that is picked in the same row)
      const near = k ? all.find((x) => x.dataset.k?.split(':')[0] === k.split(':')[0] && x.tabIndex === 0) : null;
      (same ?? near)?.focus({ preventScroll: true });
    };
  }

  // ------------------------------------------------------------ what is picked

  private item(): MovieItem | null { return this.project.selectedItem() ?? this.project.items()[0] ?? null; }

  /** The moment of a clip the panel is about: where the playhead is in it, else its start. */
  private timeOf(item: MovieItem): number {
    if (this.app.state.playing && this.shown?.item === item.id) return this.shown.t;
    return this.project.timeIn(item.id) ?? item.start;
  }

  private camera(item: MovieItem): CameraNow | null { return cameraNow(this.project, item, this.timeOf(item)); }

  private name = (slot: number): string => { const tl = this.app.timeline; return tl ? nameOfSlot(tl, slot, this.item()?.start ?? 0) : `player ${slot}`; };

  /** What an effect line has picked of its own: the effect that is picked, or the one a picked key or speed point is of. */
  private pickedPart(row: LineId, item: MovieItem): Part | null {
    const p = this.project, parts = partsOf(row, item), sel = p.selectedEffect(), point = p.selectedSpeedPoint();
    if (row === 'pause') { const own = p.selectedHold(); return own?.item === item ? parts.find((x) => x.hold === own.hold) ?? null : null; }
    if (row !== 'speed') return sel?.item === item && sel.effect.type === row ? parts.find((x) => x.effect === sel.effect) ?? null : null;
    const at = point?.item === item ? point.point.time : this.stretch?.item === item.id ? this.stretch.at : null;
    return at === null ? null : parts.find((x) => at >= x.start - 1e-6 && at <= x.end + 1e-6) ?? null;
  }

  private placeNow(item: MovieItem, clip: Highlight | null): At {
    const p = this.project, kills = killsIn(clip, item), t = this.timeOf(item), mark = p.marked().find((x) => x.item === item);
    const range = mark ? { start: mark.start, end: mark.end } : null, row = this.open && this.open !== 'camera' ? this.open : null;
    // a camera from outside that ends before a kill is about that one, also when the kill before is nearer
    const cam = this.open === 'camera' && clip ? this.camera(item) : null, ends = !!cam && !isEyes(cam.shot, clip!.slot) && !kills.some((k) => k.time >= cam.shot.start && k.time < cam.shot.end);
    const about = ends ? killOf(clip!, cam!.shot) : null;
    const nearest = (of: readonly HighlightKill[]): HighlightKill | null => {
      if (about && of.includes(about)) return about;
      const k = nearestTo(of, (x) => Math.abs(x.time - t)), same = this.kill;
      return k && same && of.includes(same) && Math.abs(same.time - k.time) < 0.02 ? same : k;
    };
    const at = (scope: Scope, kill: HighlightKill | null, span: Span | null, part?: Part): At => {
      const place: Place = scope === 'kill' ? { kind: 'kill', n: kills.indexOf(kill!), kill: kill! } : scope === 'range' ? { kind: 'range', ...span! } : { kind: 'clip' };
      return { scope, place, kills, n: kills.indexOf(kill ?? nearest(kills)!), range, part: part ?? (row ? partAt(row, item, place) : null) };
    };
    // an effect that is picked has its settings here, also when another kill is nearer to the playhead
    const own = row ? this.pickedPart(row, item) : null;
    if (own) {
      const on = range && isOn(own, range) ? [] : kills.filter((k) => over(own, k));
      return isWhole(own, item) ? at('clip', null, null, own) : on.length ? at('kill', nearest(on), null, own) : at('range', null, { start: own.start, end: own.end }, own);
    }
    let scope: Scope = this.scope ?? (range ? 'range' : kills.length ? 'kill' : 'clip');
    if (scope === 'range' && !range) scope = kills.length ? 'kill' : 'clip';
    if (scope === 'kill' && !kills.length) scope = 'clip';
    return at(scope, scope === 'kill' ? nearest(kills) : null, range);
  }

  private pickItem(i: number): void {
    const p = this.project, it = p.items()[i];
    if (!it) return;
    this.app.pause();
    // (the clip itself: Delete takes it off now)
    this.choose({ kind: 'item', id: it.id });
    p.seekItem(it.id, it.start);
    p.emit();
  }

  /** Pick the transition into an item, or none. */
  private pickJoin(id: string | null): void {
    const p = this.project, item = id ?? this.item()?.id;
    if (id) { p.openRow = null; p.buildupOpen = false; this.app.pause(); }
    if (item) this.choose({ kind: 'item', id: item, by: 'panel' }, { join: id });
    p.emit();
  }

  /** Go to a column of the board: the whole clip, a kill or the marked range. The playhead goes to the kill, and
   *  into the range, away from its ends, where an effect on it comes in and goes out. */
  private go(item: MovieItem, s: Scope, kill: HighlightKill | null, row: RowId | null = this.open): void {
    const p = this.project, t = p.timeIn(item.id) ?? -1, range = s === 'range' ? p.marked().find((x) => x.item === item) : null;
    this.scope = s;
    this.kill = kill;
    this.choose({ kind: 'item', id: item.id, by: 'panel' });
    this.open = row;
    if (kill) { this.app.pause(); p.seekItem(item.id, kill.time); }
    else if (range && !(t > range.start + 0.3 && t < range.end - 0.3)) { this.app.pause(); p.seekItem(item.id, (range.start + range.end) / 2); }
    p.emit();
  }

  // ------------------------------------------------------------ drawing

  private draw(): void {
    const p = this.project, item = this.item(), clip = p.clipOf(item);
    if (!p.ready || !item || !clip) {
      this.grid = [];
      refill(this.el, el('div.ep-empty', null, !this.app.timeline ? 'No demo is open.' : !p.ready ? p.waitText : 'No clips in the movie yet. Keep some on the Clips screen: tick the box on their picture.'), this.foot(null));
      return;
    }
    this.shown = { item: item.id, t: this.timeOf(item) };
    const into = this.join ? p.item(this.join) : null, items = p.items(), at = this.placeNow(item, clip), reelAt = this.el.querySelector('.ep-reelstrip')?.scrollLeft ?? 0, boardAt = this.el.querySelector('.ep-boardbox')?.scrollLeft ?? 0;
    const reel = this.keep('reel', [items.map((it) => [it.id, it.transitionIn, fmtLength(p.itemOutLength(it))]), item.id, this.join, p.exporting], [clip, ...items], () => this.reel(item));
    const board = this.keep('board', [item, p.outOf(item.id, item.start).toFixed(1), at.scope, at.n, at.range, at.part && [at.part.start, at.part.end, at.part.effect?.id], this.apart(item, at).map((x) => x?.start), this.open, p.exporting, !!this.app.hud?.killIcon('ak47', false)], [item, clip, ...item.effects], () => this.board(item, clip));
    refill(this.el, reel.el, this.title(item, clip), this.cameras(item, clip), board.el, into ? this.joinBox(into) : p.buildupOpen ? this.buildupBox(item, clip) : this.box(item, clip), this.foot(item));
    if (reel.made) this.show(this.el.querySelector<HTMLElement>('.ep-reelstrip'), into ? '.ep-join.is-on' : '.ep-clip.is-on', reelAt, 30);
    if (board.made) this.show(this.el.querySelector<HTMLElement>('.ep-boardbox'), '.ep-bh.is-on', boardAt, 110);
    this.strip.needle();
  }

  /** A part of the panel as it was drawn last, when it shows the same (`key`) of the same clips (`of`); else drawn
   *  anew. */
  private keep(name: string, key: unknown, of: readonly object[], make: () => HTMLElement): { el: HTMLElement; made: boolean } {
    const text = JSON.stringify(key), old = this.kept.get(name);
    if (old && old.key === text && old.el.isConnected && old.of.length === of.length && old.of.every((x, i) => x === of[i])) return { el: old.el, made: false };
    const el = make();
    this.kept.set(name, { key: text, of, el });
    return { el, made: true };
  }

  /** Scroll a row back to where it was, and as far as the picked thing in it needs. */
  private show(box: HTMLElement | null, picked: string, was: number, room: number): void {
    if (!box) return;
    box.scrollLeft = was;
    const on = box.querySelector<HTMLElement>(picked);
    if (!on || box.scrollWidth <= box.clientWidth) return;
    const a = box.getBoundingClientRect(), b = on.getBoundingClientRect();
    if (b.left < a.left + room) box.scrollLeft += b.left - a.left - room;
    else if (b.right > a.right - 8) box.scrollLeft += b.right - a.right + 8;
  }

  private icon(face: Node, title: string, act: (() => void) | null, cls = 'ep-nav'): HTMLButtonElement {
    const b = el(`button.vg-button.${cls}` as 'button', { type: 'button', title, 'aria-label': title }, face);
    b.disabled = !act;
    if (act) b.addEventListener('click', act);
    return b;
  }

  // ------------------------------------------------------------ the movie

  private clipName(clip: Highlight | null): string { return clip ? `${clip.playerName}, ${roundText(clip)}` : 'Clip'; }

  private reel(item: MovieItem): HTMLElement {
    const p = this.project, items = p.items(), at = items.indexOf(item), off = p.exporting;
    const strip = el('div.ep-reelstrip', { role: 'group', 'aria-label': 'The clips of the movie. Left and right go from clip to clip, Control with left or right moves a clip, Delete takes it off', 'data-keys': 'ArrowLeft ArrowRight Home End Delete Backspace' });
    items.forEach((it, i) => {
      if (i) {
        const on = this.join === it.id;
        const j = el('button.ep-join', { type: 'button', title: `${TRANSITION_LABEL[it.transitionIn]} into clip ${i + 1}. Click to change it`, 'aria-label': `${TRANSITION_LABEL[it.transitionIn]} into clip ${i + 1}`, 'aria-pressed': String(on), 'data-k': `join:${it.id}`, tabIndex: on ? 0 : -1 }, joinSymbol(it.transitionIn));
        j.classList.toggle('is-on', on);
        // (a click shows it right away, the arrows of the keyboard only pick it)
        j.addEventListener('click', () => { this.pickJoin(on ? null : it.id); if (!on) this.playJoin(it.id); });
        strip.append(j);
      }
      const clip = p.clipOf(it), on = it === item, again = !!clip && isAgain(items, it);
      const face = el('button.ep-clip', { type: 'button', title: `${this.clipName(clip)}. Click to go there, drag it to another place`, 'aria-current': on ? 'true' : null, 'data-k': `clip:${it.id}`, tabIndex: on && !this.join ? 0 : -1 },
        this.picture(clip, it), this.badge(it, clip, again), el('span.ep-clipi', null, String(i + 1)), el('span', null, clip?.playerName ?? 'Clip'), el('span.ep-clipl', null, fmtLength(p.itemOutLength(it))));
      if (!off) face.setAttribute('draggable', 'true');
      face.classList.toggle('is-on', on);
      face.addEventListener('click', () => this.pickItem(i));
      this.dragClip(face, it.id, i);
      const x = el('button.ep-clipx', { type: 'button', title: p.isOneOfSeveral(it) ? 'Take this piece off the movie. It waits with its clip' : 'Take this clip off the movie. Its edit waits on the Clips screen', 'aria-label': 'Take off the movie', tabIndex: -1 }, 'r');
      x.disabled = off;
      x.addEventListener('click', () => { p.removeItem(it.id); });
      strip.append(el('span.ep-frame', null, face, on ? x : null));
    });
    // (a round is one clip in several parts)
    const clips = new Set(items.map((it) => it.clipId)).size;
    return el('div.ep-top', null,
      el('div.ep-cap', null, el('b', null, 'Movie'), el('span', null, `${clips} clip${clips === 1 ? '' : 's'}${clips < items.length ? ` in ${items.length} parts` : ''}${items.length === 1 ? '' : '. Drag one to change their order'}`)),
      el('div.ep-reel', null,
        this.scrollsReel(this.icon(arrowLeft(), 'The clip before', at > 0 ? () => this.pickItem(at - 1) : null, 'ep-reelgo'), strip, -1), strip,
        this.scrollsReel(this.icon(arrowRight(), 'The next clip', at + 1 < items.length ? () => this.pickItem(at + 1) : null, 'ep-reelgo'), strip, 1)));
  }

  /** A clip that is dragged over an arrow scrolls the row that way: it can be put beside clips that are out of sight. */
  private scrollsReel(arrow: HTMLElement, strip: HTMLElement, dir: -1 | 1): HTMLElement {
    // (a button that is off gets no drag: the box around it does)
    const box = el('span.ep-reelside', null, arrow);
    box.addEventListener('dragover', () => { if (this.dragged) strip.scrollLeft += dir * 14; });
    return box;
  }

  /** What a clip is, on its picture; a kill that is shown once more says so. */
  private badge(it: MovieItem, clip: Highlight | null, again: boolean): HTMLElement {
    if (!clip || !again) return el('span.ep-badge', null, clip?.badges[0] ?? (clip?.liveRound ? `Round ${clip.liveRound}` : 'Clip'));
    const kill = againKill(clip, it);
    return el('span.ep-badge.is-again', { title: 'Shown once more' }, loopSymbol(), kill ? `Kill ${killNumber(clip, kill)}` : 'Again');
  }

  /** The picture of a clip of the movie: its first kill. A round is there in several parts, each has its own. */
  private picture(clip: Highlight | null, it: MovieItem): HTMLElement {
    const img = el('img', { alt: '', draggable: false });
    if (clip) this.thumbs.show({ ...clip, start: it.start, end: it.end }, img);
    return el('span.ep-thumb', null, img);
  }

  /** Drag a clip onto another one to put it there. */
  private dragClip(face: HTMLElement, id: string, index: number): void {
    const p = this.project, marks = ['is-drop', 'is-drop-after'];
    face.addEventListener('dragstart', (ev) => {
      this.dragged = id;
      if (ev.dataTransfer) { ev.dataTransfer.setData('text/x-ep-clip', id); ev.dataTransfer.effectAllowed = 'move'; }
    });
    face.addEventListener('dragend', () => { this.dragged = null; });
    face.addEventListener('dragover', (ev) => {
      if (!this.dragged || this.dragged === id || !ev.dataTransfer?.types.includes('text/x-ep-clip')) return;
      ev.preventDefault();
      // dragged to the right it lands behind this clip, to the left before it
      face.classList.add(p.items().findIndex((it) => it.id === this.dragged) < index ? 'is-drop-after' : 'is-drop');
    });
    face.addEventListener('dragleave', () => face.classList.remove(...marks));
    face.addEventListener('drop', (ev) => {
      ev.preventDefault();
      face.classList.remove(...marks);
      const from = this.dragged;
      this.dragged = null;
      if (from && from !== id) p.moveItem(from, index);
    });
  }

  private joinBox(it: MovieItem): HTMLElement {
    const p = this.project, i = p.items().indexOf(it);
    const tiles = el('div.ep-joins', { role: 'radiogroup', 'aria-label': 'Transition', 'data-keys': ROUND }, ...TRANSITION_ORDER.map((t) => {
      const on = it.transitionIn === t;
      const b = el('button.vg-button', { type: 'button', role: 'radio', 'aria-checked': String(on), 'data-k': `trans:${t}`, tabIndex: on ? 0 : -1 }, joinSymbol(t), el('span', null, TRANSITION_LABEL[t]));
      b.classList.toggle('is-active', on);
      b.disabled = p.exporting;
      b.addEventListener('click', () => { p.setTransition(it.id, t); this.playJoin(it.id); });
      return b;
    }));
    return this.frame(['Transition', el('span', null, `clip ${i} to clip ${i + 1}`)], [], tiles);
  }

  /** The switch of a buildup, and a tick for each of its parts. */
  private buildupBox(item: MovieItem, clip: Highlight): HTMLElement {
    const p = this.project, on = p.buildupOn(clip.id), why = p.buildupWhy(clip.id), can = on.size > 0 || p.canBuildUp(clip.id);
    const seconds = (kind: 'situation' | 'result'): string => { const h = p.items().filter((x) => x.clipId === clip.id).flatMap((x) => x.speed?.holds ?? []).find((x) => x.card?.kind === kind); return h ? `, ${h.seconds.toFixed(1)} s` : ''; };
    const TEXT: Record<BuildupPart, string> = {
      asked: `The picture stops${seconds('situation')}`, map: 'Where everybody is', waits: 'From above, up to 4x', faces: 'The faces at the top', ended: `The picture stops${seconds('result')}`,
    };
    // (what this clip cannot have at all makes no difference)
    const ticked = p.nextParts, next = BUILDUP_PARTS.every((x) => on.has(x) === ticked.has(x) || why[x]) ? 'The next buildup gets the same parts.'
      : BUILDUP_PARTS.every((x) => ticked.has(x)) ? 'The next buildup gets all parts.' : 'The next buildup gets the parts that you ticked last.';
    const lines = BUILDUP_PARTS.map((part) => {
      const label = PART_LABEL[part], text = TEXT[part], no = on.has(part) ? null : why[part], c = vgCheck(label, on.has(part), (v) => { this.app.pause(); p.setBuildupPart(clip.id, part, v); }, no ?? `${text}. ${on.has(part) ? 'Take the tick away to leave it out' : 'Tick it to have it in the clip'}`);
      c.input.disabled = p.exporting || !!no;
      c.input.dataset.k = `buildup:${part}`;
      const change = on.has(part) ? vgButton('Change', () => this.changePart(clip, part), { small: true, disabled: p.exporting, title: `The settings of this part: ${label}` }) : null;
      if (change) change.dataset.k = `change:${part}`;
      return el('div.ep-part', { class: no ? 'is-not' : null }, c.label, el('span', null, no ?? text), change);
    });
    const flip = vgButton(on.size ? 'Take off' : 'Put on', () => { this.app.pause(); if (on.size) p.takeOffBuildup(clip.id); else p.addBuildup(clip.id); }, {
      small: true, disabled: p.exporting || !can, title: on.size ? 'Take the whole buildup off. What you have done in the clip itself stays. Put on again right away it is as it was' : can ? 'Put it on again' : NO_BUILDUP_TITLE,
    });
    flip.dataset.k = 'flip';
    const all = vgButton('Tick all', () => { this.app.pause(); p.fillBuildup(clip.id); }, { small: true, disabled: p.exporting, title: 'Put on every part that this clip can have' });
    all.dataset.k = 'flip:all';
    const box = this.frame(['Buildup', el('span', null, on.size ? `of clip ${p.items().indexOf(item) + 1}` : 'off')], on.size && BUILDUP_PARTS.some((x) => !on.has(x) && !why[x]) ? [all, flip] : [flip], ...lines,
      el('div.ep-note', null, on.size ? next : 'Put it on, or tick only what you want.'));
    box.classList.toggle('is-off', !on.size);
    return box;
  }

  /** The box of the buildup, and the first picture of it on the screen. */
  private showBuildup(clip: Highlight): void {
    const p = this.project, on = p.buildupOn(clip.id), first = BUILDUP_PARTS.find((x) => on.has(x)), at = first ? p.buildupPart(clip.id, first) : null;
    p.openRow = null;
    p.buildupOpen = true;
    this.join = null;
    // (Delete is about the buildup now, and not about a clip that was clicked before)
    const item = at?.item ?? this.item();
    if (item) p.sel = { kind: 'item', id: item.id, by: 'panel' };
    if (at) p.seekItem(at.item.id, at.demo, at.into);
    p.emit();
  }

  /** To the settings of one part of a buildup. The playhead goes to where it can be seen. */
  private changePart(clip: Highlight, part: BuildupPart): void {
    const p = this.project, at = p.buildupPart(clip.id, part);
    if (!at) return;
    const { item, hold, effect } = at;
    this.app.pause();
    p.seekItem(item.id, at.demo, at.into);
    // (of a long wait the speed is what counts: its camera has a bar of its own)
    this.choose(hold ? { kind: 'hold', item: item.id, id: hold.id } : effect && part !== 'waits' ? { kind: 'effect', item: item.id, id: effect.id, by: 'panel' } : { kind: 'item', id: item.id, by: 'panel' },
      { stretch: part === 'waits' ? { item: item.id, at: at.demo } : null });
    this.open = hold ? 'pause' : part === 'waits' ? 'speed' : effect!.type;
    p.emit();
  }

  /** Play a transition, from a second before it to a second after it. */
  private playJoin(id: string): void {
    const p = this.project, i = p.items().findIndex((x) => x.id === id), before = p.pieceOf(p.items()[i - 1]?.id ?? ''), piece = p.pieceOf(id);
    if (!before || !piece) return;
    const from = Math.max(before.outStart, piece.outStart - AROUND_JOIN), stop = piece.outStart + piece.transitionIn.duration + AROUND_JOIN;
    this.app.pause();
    const at = before.momentAt(from - before.outStart);
    p.seekItem(before.clip.id, at.demo, at.into);
    // (the picture is made anew first, and the seek waits for it)
    setTimeout(() => {
      if (this.join !== id || this.app.state.screen !== 'edit' || this.app.state.playing || p.exporting) return;
      this.app.togglePlay();
      this.stopAt = Math.min(stop, p.movieLength() - 0.02);
    }, 120);
  }

  // ------------------------------------------------------------ the cameras

  /** Whose clip it is (room for the longest name the game allows), and the ready-made angles. */
  private title(item: MovieItem, clip: Highlight): HTMLElement {
    const p = this.project, { place, kills } = this.placeNow(item, clip), kill = place.kind === 'kill' ? place.kill : null;
    const again = isAgain(p.items(), item) ? againKill(clip, item) : null;
    const add = vgButton('Add camera', () => this.menu(add, this.angles(item, clip), this.el.querySelector<HTMLElement>('.ep-shots') ?? add), { title: 'Ready-made cameras for the picked kill, the kill once more, and a camera that you fly yourself', disabled: p.exporting });
    add.append(symbol('M1 1h8L5 6z', 10, 7));
    add.dataset.k = 'angle';
    const play = this.icon(symbol('M1 1v10l9-5z', 11, 12), kill ? 'Play this kill, from two seconds before it' : 'Play the clip', () => {
      this.app.pause();
      p.seekItem(item.id, Math.max(item.start, kill ? kill.time - 2 : item.start));
      this.app.togglePlay();
    }, 'ep-play');
    play.append(kill ? `Kill ${killNumber(clip, kill)}` : 'Clip');
    play.dataset.k = 'play';
    const what = again ? `kill ${killNumber(clip, again)} again` : clip.liveRound ? `round ${clip.liveRound}` : '';
    const out = p.itemOutLength(item), length = Math.abs(out - (item.end - item.start)) > 0.05 ? `${fmtLength(out)} (${fmtLength(item.end - item.start)} of the demo)` : fmtLength(out);
    const all = [clip.playerName, what, clip.badges.join(', '), `${kills.length} kill${kills.length === 1 ? '' : 's'}`, length].filter(Boolean).join(', ');
    const has = p.hasBuildup(clip.id);
    const build = vgButton(has ? 'Buildup' : 'Add buildup', () => { this.app.pause(); if (has) this.showBuildup(clip); else p.addBuildup(clip.id); }, { title: has ? 'What the buildup of this clip is made of, and the switch to take it off' : p.canBuildUp(clip.id) ? buildupTitle(p.comingParts(clip.id)) : NO_BUILDUP_TITLE, disabled: p.exporting || !(has || p.canBuildUp(clip.id)) });
    build.dataset.k = 'buildup';
    return el('div.ep-title', null, el('div.ep-who', { title: all }, el('b', null, clip.playerName), el('span', null, what)), el('div.ep-acts', null, build, add, play));
  }

  private cameras(item: MovieItem, clip: Highlight): HTMLElement {
    const { place } = this.placeNow(item, clip), play = playOf(this.project.items(), item);
    // (a clip cut into very many pieces: the picked one alone)
    const items = play.reduce((n, it) => n + shotsOf(it).length, 0) > 9 ? [item] : play;
    return this.strip.build({ items, item, clip, kill: place.kind === 'kill' ? place.kill : null, open: this.open === 'camera', on: this.camera(item)?.i ?? 0, name: this.name });
  }

  /** The cameras to add: how long a new one lasts, ready-made ones for the picked kill (null where there is no room for
   *  one), the kill once more, and one from the playhead on. */
  private angles(item: MovieItem, clip: Highlight): (Choice | Values)[] {
    const p = this.project, { kills, n } = this.placeNow(item, clip), kill = kills[n];
    const out: (Choice | Values)[] = [{
      label: 'Length', value: () => String(newLength()), pick: (v) => setNewLength(Number(v)),
      options: NEW_LENGTHS.map((s) => (s ? [String(s), `${s} s`, `A camera that you add here lasts ${s} second${s === 1 ? '' : 's'} of video, if there is room for it`] as const
        : ['0', 'Auto', 'As long as suits it: a good two seconds before a kill, and another camera until the next one'] as const)),
    }];
    if (kill) {
      const who = this.name(kill.victim), number = killNumber(clip, kill);
      const lay = (kind: AngleKind, i: number): (() => void) | null => {
        const s = angleSpan(kind, kills, i, item);
        return s ? () => {
          const long = newLength(), on = (long ? angleSpan(kind, kills, i, item, lasting(p, item, long)) : null) ?? s;
          // (shown where the new picture can be seen: a flight out begins in the eyes)
          putCamera(p, item, angleCamera(kind, kills[i], clip.slot, on, p.world), kind === 'fly-out' ? (on.end - on.start) * 0.7 : 0.02, kind === 'fly-out' ? 'end' : 'start');
        } : null;
      };
      const again = (camera: Parameters<typeof againItem>[4]): (() => void) => () => {
        this.open = 'camera';
        // (not from before the kill ahead of it: one kill, once more. But that kill itself has to be seen)
        const { min, max } = p.limits(), ahead = clip.kills[number - 2];
        p.addAfter(item.id, againItem(item, clip, kill, { min: ahead ? Math.max(min, Math.min(ahead.time + 0.15, kill.time - 0.5)) : min, max }, camera, undefined, newLength()));
      };
      out.push([`In this clip, for kill ${number}`, null, 'head'],
        [`Fly into the player's eyes before kill ${number}`, lay('fly-in', n)],
        [`Look at ${who} before kill ${number}`, lay('enemy', n)],
        [`See kill ${number} through ${who}'s eyes`, () => {
          const s = victimSpan(kill, item), ahead = kills[n - 1], long = newLength();
          // (the kill itself is always in it)
          const from = long ? Math.max(item.start, Math.min(lasting(p, item, long).start(s.end), kill.time - 0.3)) : s.start;
          const e: CameraEffect = { id: `fx-${Date.now().toString(36)}`, type: 'camera', mode: 'victim', slot: kill.victim, start: ahead ? Math.max(from, Math.min(ahead.time + 0.3, kill.time - 0.3)) : from, end: s.end };
          putCamera(p, item, e, Math.max(0.02, kill.time - e.start - 0.3), 'start');
        }],
        ['Fly out of the player\'s eyes after the last kill', lay('fly-out', kills.length - 1)],
        ['Once more after this clip, in slow motion', null, 'head'],
        [`Kill ${number} through ${who}'s eyes`, again({ mode: 'victim' })],
        [`Kill ${number} from behind ${clip.playerName}`, again({ mode: 'follow' })]);
    }
    const ranged = p.marked().length > 0, can = canAddCamera(p, item);
    out.push([ranged ? 'On the marked range' : 'From the playhead on', null, 'head'],
      ['Another camera (N)', can ? () => { addCamera(p, true, newLength()); } : null],
      ['A camera that you fly yourself', () => { flyCamera(p, this.app.timeline, item, newLength()); }]);
    return out;
  }

  /** The settings of the camera under the playhead. */
  private cameraBox(item: MovieItem, clip: Highlight): HTMLElement {
    const p = this.project, c = this.camera(item);
    if (!c) return this.frame(['Camera'], []);
    const ranged = p.marked().length > 0;
    const add = vgButton(ranged ? 'New camera on range' : 'New camera here', () => { addCamera(p); }, { small: true, disabled: !canAddCamera(p, item), title: `${ranged ? 'The marked range gets a camera of its own' : 'From the playhead on the clip can have another camera'}. The clip itself is not cut (N)` });
    add.dataset.k = 'newcam';
    const out = vgButton('Remove', () => { removeCamera(p, item, c.t); }, { small: true, disabled: p.exporting || !canRemoveCamera(c), title: c.shots.length < 2 ? 'Remove this camera: the clip is in first person again' : 'Remove this camera: the one before it goes on instead' });
    out.dataset.k = 'nocam';
    return this.frame([swatch(ROW_COLOR.camera), 'Camera', el('span', null, this.cameraText(c))], [add, out], ...this.settings.camera(c));
  }

  // ------------------------------------------------------------ the board

  /** When something is on, as the clock over the timeline has it: "0:46.1 to 0:48.2". */
  private clock(item: MovieItem, s: Span & { hold?: Hold }): string { const p = this.project; return `${clockText(p.outOf(item.id, s.start))} to ${clockText(s.hold ? p.outOf(item.id, s.start, s.hold.seconds) : p.outOfEnd(item.id, s.end))}`; }

  /** What a line has away from the kills, not on the whole clip. */
  private away(row: LineId, item: MovieItem, kills: readonly HighlightKill[]): Part[] {
    return partsOf(row, item).filter((x) => !isWhole(x, item) && !kills.some((k) => over(x, k)));
  }

  /** Of that, for each line the part that has the last column's square: the picked one, else the nearest to the
   *  playhead. While a range is marked the column is for the range. */
  private apart(item: MovieItem, at: At): (Part | null)[] {
    const t = this.project.timeIn(item.id) ?? item.start, own = (x: Part): boolean => !!at.part && x.effect === at.part.effect && x.start === at.part.start;
    return LINES.map((row) => {
      if (at.range) return null;
      const all = this.away(row, item, at.kills);
      return (this.open === row ? all.find(own) : null) ?? nearestTo(all, (x) => Math.max(x.start - t, t - x.end, 0));
    });
  }

  private board(item: MovieItem, clip: Highlight): HTMLElement {
    const at = this.placeNow(item, clip), { scope, place, kills, n, range, part: now } = at, off = this.project.exporting, apart = this.apart(item, at);
    // the last column is there while a range is marked, or when the clip has an effect away from its kills
    const ranged = !!range || apart.some(Boolean);
    const cols: { s: Scope; kill: HighlightKill | null; what: string; can: boolean }[] = [
      ...kills.map((k) => ({ s: 'kill' as const, kill: k, what: `kill ${killNumber(clip, k)}`, can: true })),
      { s: 'clip', kill: null, what: 'the whole clip', can: true },
      ...(ranged ? [{ s: 'range' as const, kill: null, what: 'the marked range', can: !!range }] : []),
    ];
    const grid = el('div.ep-board', { role: 'group', 'aria-label': 'Effects by kill', 'data-keys': 'ArrowLeft ArrowRight ArrowUp ArrowDown Home End Delete Backspace' });
    const least = kills.length > FIT ? WIDE_CELL_W : CELL_W;
    grid.style.gridTemplateColumns = `97px ${kills.length ? `repeat(${kills.length}, minmax(${least}px, 1fr)) 46px` : 'minmax(0, 1fr)'}${ranged ? (kills.length ? ' 46px' : ' minmax(0, 1fr)') : ''}`;
    if (kills.length) grid.style.minWidth = `${97 + kills.length * (least + 1) + (ranged ? 2 : 1) * 47 + 2}px`;
    // (an effect that is picked, away from the kills and from the marked range, is in no column)
    const picked = (c: (typeof cols)[number]): boolean => scope === c.s && (c.s !== 'kill' || c.kill === kills[n]) && !(place.kind === 'range' && range && !isOn(place, range));
    this.grid = Array.from({ length: LINES.length + 1 }, () => []);
    const put = <T extends HTMLElement>(node: T, row: number, from: number, to = from): T => {
      node.style.gridArea = `${row + 1} / ${from + 1} / ${row + 2} / ${to + 2}`;
      grid.append(node);
      // (an effect takes the place of the empty squares it covers)
      for (let c = from; c <= to; c++) { this.grid[row][c]?.remove(); this.grid[row][c] = node; }
      const col = from;
      node.addEventListener('focus', () => { if (this.grid[this.gridAt[0]]?.[this.gridAt[1]] !== node) this.gridAt = [row, col]; });
      return node;
    };
    // the head: a column for each kill, as the kill feed has it
    grid.append(el('span.ep-bname', null, kills.length ? 'Kill' : ''));
    cols.forEach((c, i) => {
      const k = c.kill, at = k ? ` at ${clockText(this.project.outOf(item.id, k.time))}` : '';
      const face = k ? [el('span', null, String(killNumber(clip, k))), el('span.ep-bn', null, this.killIcon(k), k.headshot ? this.headshot() : null), this.victim(k)]
        : c.s === 'clip' ? [el('span', null, 'Whole'), el('span', null, 'clip')] : range ? [el('span', null, 'Marked'), el('span', null, 'range')] : [el('span', null, 'Other'), el('span', null, 'part')];
      const b = el('button.ep-bh', { type: 'button', tabIndex: -1, 'aria-pressed': String(picked(c)),
        title: k ? `Kill ${killNumber(clip, k)}: ${k.weapon}${k.headshot ? ', headshot' : ''}, ${this.name(k.victim)},${at}` : c.s === 'clip' ? 'Effects on the whole clip' : range ? 'Effects on the marked range' : 'This clip has effects away from its kills. Mark a range on the timeline to add more' }, ...face);
      b.classList.toggle('is-on', picked(c));
      b.classList.toggle('is-off', !c.can);
      b.addEventListener('click', () => { if (c.can) this.go(item, c.s, k); });
      put(b, 0, i + 1);
    });
    LINES.forEach((row, r) => {
      const open = this.open === row, parts = partsOf(row, item), marked = (x: Part): boolean => !!range && isOn(x, range);
      const label = el('button.ep-bl', { type: 'button', title: ROW_TITLE[row], tabIndex: -1, 'aria-expanded': String(open), onclick: () => { this.choose({ kind: 'item', id: item.id, by: 'panel' }); this.open = row; this.project.emit(); } }, swatch(ROW_COLOR[row]), ROW_LABEL[row]);
      label.classList.toggle('is-open', open);
      put(label, r + 1, 0);
      cols.forEach((c, i) => {
        const what = `${ROW_LABEL[row]} on ${c.what}`;
        const b = el('button.ep-cell', { type: 'button', title: c.kill ? `${what}, ${whenOnKill(row)}` : what, 'aria-label': what, 'aria-pressed': 'false', tabIndex: -1 });
        b.style.setProperty('--c', ROW_COLOR[row]);
        b.disabled = !c.can || off;
        b.classList.toggle('is-covered', !!c.kill && parts.some((x) => (isWhole(x, item) || marked(x)) && over(x, c.kill!)));
        b.classList.toggle('is-col', picked(c));
        b.classList.toggle('is-picked', open && picked(c) && !now);
        b.addEventListener('click', () => {
          this.go(item, c.s, c.kill, row);
          this.settings.turnOn(row, { item, clip, place: c.s === 'clip' ? { kind: 'clip' } : c.s === 'range' ? { kind: 'range', ...range! } : { kind: 'kill', n: kills.indexOf(c.kill!), kill: c.kill! } });
        });
        put(b, r + 1, i + 1);
      });
      const away = this.away(row, item, kills);
      // a kill has the square of what shows there; the same effect over kills beside each other is one square
      const here = kills.map((k) => { const x = partAt(row, item, { kind: 'kill', n: 0, kill: k }); return x && !isWhole(x, item) && !marked(x) ? x : null; });
      const same = (a: Part | null, b: Part): boolean => !!a && a.start === b.start && a.effect === b.effect;
      const runs: { part: Part; on: number[] }[] = [];
      here.forEach((x, i) => { if (x) { const last = runs[runs.length - 1]; if (last && same(x, last.part) && same(here[i - 1], x)) last.on.push(i); else runs.push({ part: x, on: [i] }); } });
      for (const part of parts) if (isWhole(part, item) || marked(part) || !kills.some((k) => over(part, k))) runs.push({ part, on: [] });
      for (const { part, on } of runs) {
        const whole = isWhole(part, item);
        const from = whole ? kills.length + 1 : on.length ? on[0] + 1 : kills.length + 2, to = on.length ? on[on.length - 1] + 1 : from;
        // (one square for all that is away from the kills)
        const other = !whole && !on.length && !marked(part);
        if (other && !(apart[r]?.start === part.start && apart[r]?.effect === part.effect)) continue;
        const more = other && away.length > 1 ? away.length - 1 : 0, seconds = this.clock(item, part);
        const text = `${ROW_LABEL[row]}: ${valueText(row, part, this.name, clip.slot)}`, where = marked(part) ? 'Marked range' : other ? seconds : whereAll([part], item, kills, kills.length ? killNumber(clip, kills[0]) - 1 : 0);
        const b = el('button.ep-on', { type: 'button', 'aria-pressed': 'true', title: `${text}, ${where === seconds ? seconds : `${where.toLowerCase()}, ${seconds}`}${more ? `. ${more} more on the timeline` : ''}`, 'aria-label': `${text}, ${where}`, tabIndex: -1 }, shortValue(row, part));
        if (more) b.dataset.more = `+${more}`;
        b.style.setProperty('--c', ROW_COLOR[row]);
        b.classList.toggle('is-picked', open && !!now && now.start === part.start && now.effect === part.effect);
        b.addEventListener('click', () => this.pickPart(row, item, part, whole ? 'clip' : on.length ? 'kill' : 'range', kills[on[0]] ?? null));
        put(b, r + 1, from, to);
      }
    });
    // Tab comes to the square that is picked, the arrows go on from there
    const col = Math.max(1, cols.findIndex(picked) + 1), row = this.open && this.open !== 'camera' ? LINES.indexOf(this.open) + 1 : 0;
    const stop = this.grid[row]?.[col] ?? this.grid[0][1];
    if (stop) stop.tabIndex = 0;
    if (!this.el.querySelector('.ep-board')?.contains(document.activeElement)) this.gridAt = [row, col];
    return el('div.ep-boardbox', null, grid);
  }

  /** Pick what a square shows. The playhead goes to it, unless it is in it already. */
  private pickPart(row: LineId, item: MovieItem, part: Part, s: Scope, kill: HighlightKill | null): void {
    const p = this.project, t = p.timeIn(item.id), away = s === 'range' && !p.marked().some((x) => x.item === item);
    if (part.hold) { this.app.pause(); p.seekItem(item.id, part.start, part.hold.seconds / 2); }
    else if (t === null || t < part.start || t > part.end) { this.app.pause(); p.seekItem(item.id, kill ? kill.time : (part.start + part.end) / 2); }
    this.scope = away ? null : s;
    this.choose(part.effect ? { kind: 'effect', item: item.id, id: part.effect.id, by: 'panel' } : part.hold ? { kind: 'hold', item: item.id, id: part.hold.id } : { kind: 'item', id: item.id, by: 'panel' },
      { stretch: part.effect || part.hold ? null : { item: item.id, at: (part.start + part.end) / 2 } });
    this.open = row;
    p.emit();
  }

  private killIcon(kill: HighlightKill): HTMLElement {
    const box = el('span.ep-gun'), icon = this.app.hud?.killIcon(kill.weapon, false);
    if (icon) box.append(icon); else box.textContent = kill.weapon;
    return box;
  }

  /** The game's own headshot sign. */
  private headshot(): HTMLElement | null {
    const both = this.app.hud?.killIcon('ak47', true), one = this.app.hud?.killIcon('ak47', false);
    if (!both || !one || both.width <= one.width) return null;
    const c = document.createElement('canvas');
    c.width = both.width - one.width;
    c.height = both.height;
    c.getContext('2d')?.drawImage(both, -one.width, 0);
    return el('span.ep-gun', { title: 'Headshot' }, c);
  }

  /** Who was killed, in the colour of their team. */
  private victim(kill: HighlightKill): HTMLElement {
    const team = this.app.timeline?.kills.find((k) => k.victim === kill.victim && Math.abs(k.time - kill.time) < 0.02)?.victimTeam;
    return el('span.ep-bv', { class: team === 'T' ? 'team-t' : team === 'CT' ? 'team-ct' : null }, this.name(kill.victim));
  }

  // ------------------------------------------------------------ the settings, always under the board

  private box(item: MovieItem, clip: Highlight): HTMLElement {
    const p = this.project, row = this.open, { place, kills, part, range } = this.placeNow(item, clip);
    if (!row) {
      return this.frame(['Pick something above'], [], el('div.ep-hint', null, 'Click a picture in the strip to change the camera there, or a + to put an effect on that kill.'),
        el('div.ep-hint', null, 'For another part of the clip, drag over it on an empty line of the timeline, or set Mark in and Mark out there.'));
    }
    if (row === 'camera') return this.cameraBox(item, clip);
    const number = place.kind === 'kill' ? `Kill ${killNumber(clip, place.kill)}` : '', first = kills.length ? killNumber(clip, kills[0]) - 1 : 0;
    const where = part && !(range && isOn(part, range)) ? (isWhole(part, item) || kills.some((k) => over(part, k)) ? whereAll([part], item, kills, first) : this.clock(item, part)) : number || (place.kind === 'range' ? 'Marked range' : 'Whole clip');
    const text = `${where.toLowerCase()}${place.kind === 'kill' && where === number ? `, ${this.name(place.kill.victim)}` : ''}${part ? '' : ': off'}`;
    const button = (label: string, title: string, k: string, act: () => void): HTMLElement => { const b = vgButton(label, act, { small: true, disabled: p.exporting, title }); b.dataset.k = k; return b; };
    const buttons = [part ? button('Take off', 'Take it off here. Put on again it has its settings back', 'flip', () => this.settings.turnOff(row, { item, place, part })) : button('Put on', `Put it on ${place.kind === 'kill' ? 'this kill' : place.kind === 'range' ? 'the marked range' : 'the whole clip'}`, 'flip', () => this.settings.turnOn(row, { item, clip, place }))];
    // (what is on elsewhere in the clip, all of it at once)
    const there = place.kind === 'clip' && !part ? partsOf(row, item) : [];
    if (there.length) buttons.unshift(button('Take off all', `Take ${ROW_LABEL[row]} off everywhere in this clip: ${whereAll(there, item, kills, first).toLowerCase()}`, 'all', () => this.settings.turnOffAll(row, item)));
    const box = this.frame([swatch(ROW_COLOR[row]), ROW_LABEL[row], el('span', null, text)], buttons, ...this.settings.build(row, { item, clip, place, part }));
    box.classList.toggle('is-off', !part);
    return box;
  }

  /** A group box, as the game's options have them: its name stands in the frame, its buttons too. */
  private frame(title: (Node | string)[], buttons: HTMLElement[], ...lines: HTMLElement[]): HTMLElement {
    const box = el('div.vg-group.ep-group', null, el('div.vg-group-title', null, ...title), buttons.length ? el('div.ep-corner', null, ...buttons) : null, ...lines);
    box.classList.toggle('has-two', buttons.length > 1);
    return box;
  }

  // ------------------------------------------------------------ the buttons at the bottom

  private foot(item: MovieItem | null): HTMLElement {
    const p = this.project, n = p.items().length, off = p.exporting;
    const what = !item ? '' : this.join ? 'transition' : p.buildupOpen ? 'buildup' : this.open ? ROW_LABEL[this.open] : '', copies = !!what && this.copyChoices().some((x) => x[1]), edited = !!item && p.canStartOver(item.clipId);
    // (a path is made of places on the map, and the other kill happened somewhere else)
    const flown = !!item && !this.join && this.open === 'camera' && this.camera(item)?.shot.effect?.mode === 'path';
    // (without clips the next step is to get some)
    const none = !!this.app.timeline && p.ready && !n, seconds = n ? p.movieLength() : 0;
    return this.keep('foot', [item?.id, n, off, what, copies, flown, edited, none, seconds.toFixed(2), !!this.app.hud?.clock], [], () => this.drawFoot(item, { n, off, what, copies, flown, edited, none, seconds })).el;
  }

  private drawFoot(item: MovieItem | null, { n, off, what, copies, flown, edited, none, seconds }: { n: number; off: boolean; what: string; copies: boolean; flown: boolean; edited: boolean; none: boolean; seconds: number }): HTMLElement {
    const p = this.project;
    const raw = vgButton('Hold to see raw clip', () => { /* it works while it is held */ }, { title: 'Hold it down to see the clip without any of its effects', disabled: !item || off });
    raw.dataset.k = 'raw';
    const hold = (until: string[]): void => {
      const end = (): void => { p.showRaw(false); for (const ev of until) window.removeEventListener(ev, end); };
      for (const ev of until) window.addEventListener(ev, end);
      p.showRaw(true);
    };
    raw.addEventListener('pointerdown', (ev) => { if (ev.button === 0) hold(['pointerup', 'pointercancel', 'blur']); });
    raw.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); if (!ev.repeat) hold(['keyup', 'blur']); } });
    const copy = vgButton(what ? `Copy ${what} to...` : 'Copy to...', () => this.menu(copy, this.copyChoices(), 'above'),
      { title: copies ? 'Put the same on the other kills of this clip, or on every clip of the movie' : flown ? 'A camera that you fly belongs to its place on the map and cannot be copied' : what ? 'There is nothing to copy: it is not on here, or there is no other place for it' : 'Click something that is on first: a square, a camera or a transition', disabled: off || !copies });
    copy.dataset.k = 'copy';
    const reset = vgButton('Reset clip', () => { if (item) p.startOver(item.clipId); }, { title: 'Make this clip raw again: no effects, cameras, cuts and markers, and the start and end from the Clips screen. Undo brings it all back', disabled: off || !edited });
    reset.dataset.k = 'reset';
    // the next step, always in this corner
    const main = el('button.vg-button.is-next-step', { type: 'button', title: none ? 'Back to the Clips screen' : 'On to the Export screen', 'data-k': 'main' }, none ? 'Go to Clips' : 'Export movie');
    main.disabled = !n && !none;
    main.addEventListener('click', () => { if (n) p.setTarget({ kind: 'movie' }); this.app.set({ screen: n ? 'export' : 'clips' }); });
    // the length of the movie in the digits of the game's own round clock
    const clock = n ? this.app.hud?.clock?.(seconds) : null, length = `The movie is ${fmtLength(seconds)} long`;
    return el('div.ep-foot', null, el('div.ep-three', null, raw, copy, reset),
      el('div.ep-go', null, clock ? el('span.ep-clock', { title: length, role: 'img', 'aria-label': length }, clock) : null, main));
  }

  /** Where what is open can go: what the menu says, and what it does (null: not possible here). */
  private copyChoices(): Choice[] {
    const p = this.project, item = this.item(), clip = p.clipOf(item), row = this.open, into = this.join ? p.item(this.join) : null;
    if (into) return [['Between all clips of the movie', p.items().length > 2 ? () => { p.setTransition(p.items().slice(1).map((x) => x.id), into.transitionIn); } : null]];
    if (item && clip && p.buildupOpen) return [['Every clip of the movie', p.buildupOn(clip.id).size > 0 && p.items().some((x) => x.clipId !== clip.id) ? () => { p.copyBuildup(clip.id); } : null]];
    if (!item || !clip || !row) return [];
    // (what is shown once more has a camera and a speed for that: they stay)
    const own = row === 'camera' || row === 'speed', others = p.items().filter((it) => it !== item && !(own && isAgain(p.items(), it)));
    if (row === 'camera') {
      const c = this.camera(item), e = c?.shot.effect ?? null, first = p.items().filter((it) => it === item || !isAgain(p.items(), it));
      if (!c || !e || e.mode === 'path') return [];
      if (c.shots.length === 1) return [['Every clip of the movie', others.length ? () => this.settings.copyToClips(row, item, clip, { start: item.start, end: item.end, effect: e, speed: 1 }, others) : null]];
      const kill = killOf(clip, c.shot);
      return [['The other kills of this clip', kill && killsIn(clip, item).length > 1 ? () => { copyCamera(p, c, [item]); } : null],
        ['Every kill of the movie', kill && first.length > 1 ? () => { copyCamera(p, c, first); } : null]];
    }
    const { place, kills, part } = this.placeNow(item, clip);
    const whole = !!part && isWhole(part, item), can = canCopy(part) && (whole || place.kind === 'kill');
    // (a pause goes to the start of each other clip: not to every part of one that is cut into some, nor to a kill that is shown once more)
    const to = whole && part?.hold ? others.filter((it) => it.clipId !== item.clipId && p.items().find((x) => x.clipId === it.clipId) === it) : others;
    return [
      ['The other kills of this clip', can && !whole && kills.length > 1 ? () => this.settings.copyToKills(row, item, clip, place, part!, [item]) : null],
      [whole ? 'Every clip of the movie' : 'Every kill of the movie', can && to.length ? () => (whole ? this.settings.copyToClips(row, item, clip, part!, to)
        : this.settings.copyToKills(row, item, clip, place, part!, [item, ...others])) : null],
    ];
  }

  /** A menu at a button, as the game's own drop-down menus are: above it, or under another part of the panel. */
  private menu(button: HTMLElement, choices: readonly (Choice | Values)[], where: 'above' | HTMLElement): void {
    document.querySelector('.ep-menu')?.remove();
    const at = button.getBoundingClientRect(), k = button.dataset.k;
    const menu = el('div.vg-menu.ep-menu', { role: 'menu', 'data-keys': 'ArrowUp ArrowDown Home End Escape' });
    const { items, movie } = { items: [...this.project.items()], movie: JSON.stringify(this.project.items()) };
    // (its lines are for the clips as they are now: with an undo or another demo it goes)
    const watch = (): void => { const now = this.project.items(); if (this.app.state.screen !== 'edit' || now.length !== items.length || now.some((x, i) => x !== items[i]) || JSON.stringify(now) !== movie) close(); };
    const off = [this.project.on(watch), this.app.on('state', watch)];
    const close = (): void => { menu.remove(); for (const f of off.splice(0)) f(); window.removeEventListener('pointerdown', away, true); window.removeEventListener('blur', close); };
    const back = (): void => { close(); (button.isConnected ? button : this.el.querySelector<HTMLElement>(`[data-k="${k}"]`))?.focus({ preventScroll: true }); };
    const away = (ev: Event): void => { if (!menu.contains(ev.target as Node)) close(); };
    const values = ({ label, options, value, pick }: Values): HTMLElement => {
      const row = el('div.ep-menupick');
      const draw = (): void => {
        const all = choice(options, value(), (v) => { pick(v); draw(); row.querySelector<HTMLElement>('.is-active')?.focus(); });
        all.setAttribute('aria-label', label);
        row.replaceChildren(el('span', null, label), all);
      };
      draw();
      return row;
    };
    for (const x of choices) {
      if (!Array.isArray(x)) { menu.append(values(x)); continue; }
      const [text, act, head] = x;
      if (head) { menu.append(el('div.ep-menuhead', { role: 'presentation' }, text)); continue; }
      const b = el('button.vg-menu-item', { type: 'button', role: 'menuitem' }, text);
      b.disabled = !act;
      if (act) b.addEventListener('click', () => { back(); act(); });
      menu.append(b);
    }
    menu.addEventListener('keydown', (ev) => {
      // (of the values side by side the one that is on: left and right go to the others)
      const all = [...menu.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')].filter((b) => b.tabIndex >= 0), on = document.activeElement as HTMLButtonElement, i = all.indexOf(on);
      const to = ev.key === 'ArrowDown' ? i + 1 : ev.key === 'ArrowUp' ? i - 1 : ev.key === 'Home' ? 0 : ev.key === 'End' ? all.length - 1 : null;
      const beside = [...(on?.closest?.('.ep-menupick')?.querySelectorAll<HTMLButtonElement>('button') ?? [])], by = ev.key === 'ArrowRight' ? 1 : ev.key === 'ArrowLeft' ? -1 : 0;
      if (ev.key === 'Escape' || ev.key === 'Tab') back();
      else if (by && beside.length) beside[(beside.indexOf(on) + by + beside.length) % beside.length].click();
      else if (to !== null) all[(to + all.length) % all.length]?.focus();
      else return;
      ev.preventDefault();
      ev.stopPropagation();
    });
    document.body.append(menu);
    menu.style.left = `${Math.max(4, Math.min(at.left, window.innerWidth - menu.offsetWidth - 6))}px`;
    if (where === 'above') menu.style.bottom = `${window.innerHeight - at.top + 2}px`; else menu.style.top = `${where.getBoundingClientRect().bottom + 2}px`;
    window.addEventListener('pointerdown', away, true);
    window.addEventListener('blur', close);
    menu.querySelector<HTMLButtonElement>('.vg-menu-item:not(:disabled)')?.focus();
  }

  // ------------------------------------------------------------ the keyboard

  private onKey(ev: KeyboardEvent): void {
    const t = ev.target as HTMLElement, k = ev.key;
    if (ev.altKey || ev.metaKey) return;
    // (held down it takes one thing away, not one after the other)
    if (ev.repeat && (k === 'Delete' || k === 'Backspace') && !isTyping(ev)) { ev.preventDefault(); ev.stopPropagation(); return; }
    let done = false;
    if (k === 'Enter' && t.tagName === 'INPUT' && (t as HTMLInputElement).type === 'checkbox') { t.click(); done = true; }
    else if (t.closest('.ep-board')) done = !ev.ctrlKey && this.boardKey(k);
    else if (t.closest('.ep-reelstrip')) done = this.reelKey(t, k, ev.ctrlKey);
    else if (t.closest('.ep-shots')) done = this.camerasKey(k, ev.ctrlKey, ev.shiftKey);
    else if (t.closest('[role=radiogroup]')) done = !ev.ctrlKey && this.radioKey(t, k);
    // (anywhere else Delete takes off what the settings are of, never the clip)
    if (!done && focusByKeys() && !isTyping(ev) && (k === 'Delete' || k === 'Backspace')) { if (t.closest('.ep-group')) this.takeOff(); done = true; }
    if (!done) return;
    ev.preventDefault();
    ev.stopPropagation();
  }

  /** What is picked in the panel, for the line of text over the timeline. */
  private pickText(): string {
    const p = this.project, item = this.item(), clip = p.clipOf(item), row = this.open, into = this.join ? p.item(this.join) : null;
    if (into) return `Transition into clip ${p.items().indexOf(into) + 1}: ${TRANSITION_LABEL[into.transitionIn]}`;
    if (item && clip && p.buildupOpen) return `Buildup of ${clip.playerName}'s clip: ${p.buildupOn(clip.id).size ? 'on' : 'off'}`;
    if (!item || !clip || !row) return '';
    if (row === 'camera') { const c = this.camera(item); return c ? `Camera: ${this.cameraText(c)}` : ''; }
    const { part, place } = this.placeNow(item, clip);
    return `${ROW_LABEL[row]}${place.kind === 'kill' ? ` on kill ${killNumber(clip, place.kill)}` : ''}: ${part ? `${valueText(row, part, this.name, clip.slot)}, ${this.clock(item, part)}` : 'off'}`;
  }

  /** Something is on where the panel was clicked last: a transition, a camera, or an effect at the picked place. */
  private somethingOn(): boolean {
    const p = this.project, item = this.item(), row = this.open;
    if (!item || p.exporting) return false;
    if (this.join) return p.item(this.join)?.transitionIn !== 'cut';
    if (p.buildupOpen) return p.buildupOn(item.clipId).size > 0;
    if (row === 'camera') { const c = this.camera(item); return !!c && canRemoveCamera(c); }
    return !!row && !!this.placeNow(item, p.clipOf(item)).part;
  }

  /** Take that off: a hard cut in place of the transition, the camera before this one, or no effect. */
  private takeOff(): void {
    const p = this.project, item = this.item(), row = this.open;
    if (!item || !this.somethingOn()) return;
    if (this.join) { p.setTransition(this.join, 'cut'); return; }
    if (p.buildupOpen) { p.takeOffBuildup(item.clipId); return; }
    if (row === 'camera') { removeCamera(p, item, this.timeOf(item)); return; }
    const { place, part } = this.placeNow(item, p.clipOf(item));
    if (row && part) this.settings.turnOff(row, { item, place, part });
  }

  /** Arrows from square to square; Enter is a click on it, Delete takes off what is there. */
  private boardKey(k: string): boolean {
    const [r, c] = this.gridAt, at = this.grid[r]?.[c], rows = this.grid.length, cols = this.grid[1]?.length ?? 0;
    if (k === 'Delete' || k === 'Backspace') {
      if (at?.classList.contains('ep-on')) { at.click(); this.takeOff(); }
      return true;
    }
    const step = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0], Home: [0, -99], End: [0, 99] }[k];
    if (!step) return false;
    let r2 = Math.max(0, Math.min(rows - 1, r + step[0])), c2 = Math.max(r2 ? 0 : 1, Math.min(cols - 1, c + step[1]));
    // (an effect over several kills is one square)
    while (step[1] && Math.abs(step[1]) === 1 && this.grid[r2][c2] === at && c2 + step[1] >= (r2 ? 0 : 1) && c2 + step[1] < cols) c2 += step[1];
    const to = this.grid[r2]?.[c2];
    if (!to) { r2 = r; c2 = c; }
    this.gridAt = [r2, c2];
    to?.focus();
    return true;
  }

  /** The clips and what is between them: the arrows go to the next one, with Control they move the clip. */
  private reelKey(t: HTMLElement, k: string, ctrl: boolean): boolean {
    const p = this.project, items = p.items(), [kind, id] = (t.closest<HTMLElement>('[data-k]')?.dataset.k ?? '').split(':'), i = items.findIndex((x) => x.id === id);
    if (i < 0) return false;
    const by = k === 'ArrowLeft' ? -1 : k === 'ArrowRight' ? 1 : 0;
    if (ctrl) {
      if (!by || kind !== 'clip' || p.exporting) return false;
      if (items[i + by]) p.moveItem(id, i + by);
      return true;
    }
    if (k === 'Delete' || k === 'Backspace') { if (kind === 'clip' && !p.exporting) p.removeItem(id); else if (kind === 'join') this.takeOff(); return true; }
    if (k === 'Home') { this.focusAfter(`clip:${items[0].id}`, () => this.pickItem(0)); return true; }
    if (k === 'End') { this.focusAfter(`clip:${items[items.length - 1].id}`, () => this.pickItem(items.length - 1)); return true; }
    if (!by) return false;
    // clip 1, the join into 2, clip 2, the join into 3, ...
    if (kind === 'clip') {
      const join = items[by > 0 ? i + 1 : i];
      if (join && (by > 0 || i > 0)) this.focusAfter(`join:${join.id}`, () => this.pickJoin(join.id));
    } else this.focusAfter(`clip:${items[by > 0 ? i : i - 1].id}`, () => this.pickItem(by > 0 ? i : i - 1));
    return true;
  }

  /** The cameras: the arrows go to the next one, with Control they move where this one starts. */
  private camerasKey(k: string, ctrl: boolean, shift: boolean): boolean {
    const by = k === 'ArrowLeft' ? -1 : k === 'ArrowRight' ? 1 : 0;
    if (ctrl) { if (by) nudgeCamera(this.project, by * (shift ? 0.5 : 0.1), this.item()); return !!by; }
    if (k === 'Delete' || k === 'Backspace') { this.takeOff(); return true; }
    if (by) this.strip.step(by);
    else if (k === 'Home' || k === 'End') this.strip.step(k === 'Home' ? -99 : 99);
    else return false;
    this.el.querySelector<HTMLElement>('.ep-cam[tabindex="0"]')?.focus({ preventScroll: true });
    return true;
  }

  /** One of several: the arrows pick the next one. */
  private radioKey(t: HTMLElement, k: string): boolean {
    const all = [...(t.closest('[role=radiogroup]')?.querySelectorAll<HTMLButtonElement>('[role=radio]:not(:disabled)') ?? [])], i = all.indexOf(t.closest('[role=radio]') as HTMLButtonElement);
    const to = k === 'ArrowRight' || k === 'ArrowDown' ? i + 1 : k === 'ArrowLeft' || k === 'ArrowUp' ? i - 1 : k === 'Home' ? 0 : k === 'End' ? all.length - 1 : null;
    if (to === null || i < 0) return false;
    const next = all[(to + all.length) % all.length];
    this.focusAfter(next.dataset.k ?? '', () => next.click());
    return true;
  }

  /** Do something that draws the panel anew, and give the keyboard to what is there then. */
  private focusAfter(k: string, act: () => void): void {
    act();
    if (k) this.el.querySelector<HTMLElement>(`[data-k="${k}"]`)?.focus({ preventScroll: true });
  }
}
