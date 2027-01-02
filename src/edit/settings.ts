// The settings of the camera and of the other lines, for the clip and the place that are picked. An
// effect that is off shows the settings it would start with (the ones it had there, when it was taken
// off before): the first change turns it on.
import type { StudioApp } from '../app/app.ts';
import { clampFov, FOV_MAX, FOV_MIN, FOV_NORMAL } from '../clips/campath.ts';
import { el, fmtLength, vgCheck, vgSelect } from '../clips/dom.ts';
import { clampFocusDistance, FOCUS_MAX, FOCUS_MIN } from '../clips/focus.ts';
import { isMoveMode, MOVE_DEFAULTS, MOVE_LIMITS, moveSettings } from '../clips/moves.ts';
import { SPEED_MAX, SPEED_MIN, speedAt } from '../clips/speed.ts';
import { cloneEffect, fmtFov, isKeyed, keysOf, newId, victimsOf } from '../highlights/edit.ts';
import type { Project, SpeedEdit } from '../highlights/project.ts';
import { addPoint, easeRoom, roundSpeed, scalePoints, setPointEase, slowStretch } from '../highlights/speedline.ts';
import { HOLD_MAX, HOLD_MIN, HOLD_SECONDS } from '../highlights/holds.ts';
import type { CameraMode, EffectKey, EffectOf, FocusKey, Highlight, HighlightEffect, Hold, HoldCard, KeyedEffect, MovieItem, SpeedLine, SpeedPoint } from '../highlights/types.ts';
import { nameOfSlot } from '../ui/players.ts';
import { cameraLength, CAMERAS, eyesAfter, killOf, lengthChange, setCamera, wayDown, type CameraNow } from './cameras.ts';
import { choice, clockText, line, navLine, ROUND, sliderLine } from './controls.ts';
import type { CameraPics } from './pics.ts';
import { CARD_TEXT, copyToClip, copyToKill, cutTo, effectAt, fovOf, isWhole, killsIn, partAt, partsOf, pauseAt, SLOW_START, spanAt, wholeStretch, zoomOf, type EffectLine, type LineId, type Part, type Place, type RowId } from './rows.ts';
import { flights, isEyes, ownEffect, shotsOf, type Shot } from './shots.ts';

const PAUSED_NOTE = 'Shows while the movie is paused and in the exported video.';
const ENDS_NOTE = 'To make it longer or shorter, drag the ends of its bar on the timeline.';
/** The cameras as their pictures name them. */
const CAMERA_TEXT: Record<CameraMode, readonly [string, string]> = {
  pov: ['First person', 'Through the eyes of a player'],
  victim: ['Victim', 'Through the eyes of the player who is killed'],
  follow: ['Follow', 'Behind and above the player, looking where they look'],
  orbit: ['Orbit', 'Circles the player and keeps looking at them'],
  above: ['From above', 'The map from high up, with everybody who is alive and the bomb'],
  path: ['Path', 'A camera you fly yourself, from keyframe to keyframe. Picked on an orbit or a follow camera it takes over their flight'],
};
/** The same where the window is narrow. */
const CAMERA_SHORT: Record<CameraMode, string> = { pov: 'Eyes', victim: 'Victim', follow: 'Follow', orbit: 'Orbit', above: 'Above', path: 'Path' };
const percent = (v: number): string => `${Math.round(v * 100)}%`;
const units = (v: number): string => String(Math.round(v));
const degrees = (v: number): string => `${Math.round(v)}\u00b0`;
/** Where an orbit starts, seen from the player: a word for the four sides, else degrees. */
const side = (v: number): string => ({ 0: 'Behind', 90: 'Right', 180: 'Front', [-180]: 'Front', [-90]: 'Left' } as Record<number, string>)[Math.round(v)] ?? degrees(v);
const near = (a: number, b: number): boolean => Math.abs(a - b) < 0.012;
const note = (text: string): HTMLElement => el('div.ep-note', null, text);

export interface RowContext {
  item: MovieItem;
  clip: Highlight;
  place: Place;
  part: Part | null;
}

/** What the panel does for its settings. */
export interface SettingsHost {
  /** A control changed its effect and shows it already. */
  edited: () => void;
  /** Do something without the panel being drawn anew: the slider that is dragged has to stay. */
  quietly: (act: () => void) => void;
  /** The settings themselves have to change. */
  rebuild: () => void;
  /** A camera got longer or shorter: the strip of cameras shows it while the slider is still held. */
  strip: () => void;
}

/** What was taken off a place: the effect as it was, the points of a slow stretch, or the pause. */
type Taken = { effect: HighlightEffect } | { points: SpeedPoint[] } | { hold: Hold };

export class RowSettings {
  private app: StudioApp;
  private project: Project;
  private pics: CameraPics;
  private host: SettingsHost;
  private speedEdit: SpeedEdit | null = null;
  /** The control that is worked put its effect on the clip: when it is let go the settings are drawn anew. */
  private born = false;
  /** What was taken off, by row, clip and place: put on again it has its settings back. */
  private taken = new Map<string, Taken>();

  constructor(app: StudioApp, project: Project, pics: CameraPics, host: SettingsHost) {
    this.app = app;
    this.project = project;
    this.pics = pics;
    this.host = host;
  }

  /** A slider or a box was let go. */
  private done(): void {
    this.speedEdit = null;
    this.project.commit();
    if (this.born) { this.born = false; this.host.rebuild(); }
  }

  build(row: LineId, c: RowContext): HTMLElement[] {
    // (a drag that ended without a word, because its slider is gone)
    this.speedEdit = null;
    switch (row) {
      case 'fov': return this.zoom(c);
      case 'focus': return this.focus(c);
      case 'speed': return this.speed(c);
      case 'xray': return this.xray(c);
      case 'hud': return this.hud(c);
      case 'blur': return this.blur(c);
      case 'pause': return this.pause(c);
      case 'alive': return [el('div.ep-hint', null, 'Everybody who is alive where it begins. Who dies after that gets a skull.'), note(ENDS_NOTE)];
    }
  }

  private placeKey(row: LineId, item: MovieItem, place: Place): string {
    return [row, item.id, place.kind === 'kill' ? place.kill.time.toFixed(2) : place.kind === 'range' ? `${place.start.toFixed(2)}-${place.end.toFixed(2)}` : 'clip'].join('|');
  }

  /** The effect a row starts with at a place: as it was when it was taken off there, else a new one. */
  private fresh(row: EffectLine, c: Pick<RowContext, 'item' | 'clip' | 'place'>): HighlightEffect {
    const old = this.taken.get(this.placeKey(row, c.item, c.place));
    const e = old && 'effect' in old ? old.effect : null;
    // (the whole clip can have become longer or shorter meanwhile)
    if (e && c.place.kind === 'clip') return copyToClip(e, { start: e.start, end: e.end, slot: c.clip.slot }, { start: c.item.start, end: c.item.end, slot: c.clip.slot });
    if (e && e.end > c.item.start && e.start < c.item.end) return { ...cloneEffect(e), id: newId('fx-') };
    const made = effectAt(row, c.place, c.clip, c.item, this.app.timeline);
    this.project.aimFocus(made, c.item, c.clip);
    return made;
  }

  /** Turn a row on at a place with the settings it starts with. A marked range can reach other clips: they
   *  get their part. */
  turnOn(row: LineId, c: Pick<RowContext, 'item' | 'clip' | 'place'>): void {
    const p = this.project;
    if (c.place.kind === 'range' && p.marked().length > 1 && row !== 'pause') { if (row === 'speed') p.slowDown(); else p.addEffect(row); return; }
    const key = this.placeKey(row, c.item, c.place), old = this.taken.get(key);
    if (row === 'pause') {
      const was = old && 'hold' in old ? old.hold : null;
      // (on a kill the picture alone stands still; at the start of something the question is who is left)
      const card = was ? was.card : c.place.kind === 'kill' ? undefined : { kind: 'situation' } as const;
      p.addHold(card, { item: c.item, demo: pauseAt(c.place, c.item) }, { seconds: was?.seconds, hideHud: was ? was.hideHud : card ? true : undefined });
      this.taken.delete(key);
      return;
    }
    if (row === 'speed') {
      if (!old || !('points' in old) || !this.putPoints(c.item, old.points)) this.slow(c, null);
      p.commit();
      p.emit();
    } else {
      const made = this.fresh(row, c);
      c.item.effects.push(made);
      p.sel = { kind: 'effect', item: c.item.id, id: made.id, by: 'panel' };
      p.changed();
      p.commit();
    }
    this.taken.delete(key);
  }

  /** Put the points of a slow stretch back; false when others are in the way. */
  private putPoints(item: MovieItem, points: readonly SpeedPoint[]): boolean {
    const p = this.project, a = points[0]?.time ?? 0, b = points[points.length - 1]?.time ?? 0;
    if (!points.length || b < item.start || a > item.end || item.speed?.points.some((x) => x.time >= a - 1e-6 && x.time <= b + 1e-6)) return false;
    const edit = p.speedEditStart(item.id), made = points.map((x) => ({ ...x, id: newId('sp-') }));
    return !!edit && p.speedEditStep(edit, (l) => { l.points = [...l.points, ...made].sort((x, y) => x.time - y.time); return made.map((x) => x.id); });
  }

  /** Take what a row has at a place off the clip. */
  turnOff(row: LineId, c: Pick<RowContext, 'item' | 'place'> & { part: Part }): void {
    const p = this.project, key = this.placeKey(row, c.item, c.place);
    if (row === 'speed') {
      // (all of the stretch: a trim can have cut it, and what lies outside of the clip now would come back with it)
      const all = c.item.speed?.points ?? [], { start, end } = wholeStretch(c.item.speed, c.part);
      const gone = all.length === 1 ? all : all.filter((x) => x.time >= start - 1e-6 && x.time <= end + 1e-6);
      if (gone.length) this.taken.set(key, { points: gone.map((x) => ({ ...x })) });
      p.sel = { kind: 'item', id: c.item.id, by: 'panel' };
      if (gone.length === all.length) { p.resetSpeed(c.item.id); return; }
      const edit = p.speedEditStart(c.item.id), ids = new Set(gone.map((x) => x.id));
      if (edit) p.speedEditStep(edit, (l) => { l.points = l.points.filter((x) => !ids.has(x.id)); return []; });
      p.commit();
      p.emit();
      return;
    }
    if (row === 'pause') {
      if (c.part.hold) { this.taken.set(key, { hold: { ...c.part.hold } }); p.removeHold(c.item.id, c.part.hold.id); }
      return;
    }
    if (c.part.effect) this.taken.set(key, { effect: cloneEffect(c.part.effect) });
    this.without(c.item, [c.part.effect]);
  }

  /** Take everything a row has off a clip. */
  turnOffAll(row: LineId, item: MovieItem): void {
    const key = this.placeKey(row, item, { kind: 'clip' }), effects = partsOf(row, item).flatMap((x) => x.effect ?? []);
    if (row === 'speed') { this.project.sel = { kind: 'item', id: item.id, by: 'panel' }; this.project.resetSpeed(item.id); return; }
    if (row === 'pause') { this.project.removeHolds(item.id); return; }
    this.taken.delete(key);
    this.without(item, effects);
  }

  private without(item: MovieItem, gone: readonly (HighlightEffect | null)[]): void {
    const p = this.project;
    item.effects = item.effects.filter((e) => !gone.includes(e));
    p.sel = { kind: 'item', id: item.id, by: 'panel' };
    p.changed();
    p.commit();
  }

  // ------------------------------------------------------------ the same elsewhere

  /**
   * Put what a row has on one kill on the other kills of these items; what the row had there goes. The copies and the
   * effect itself never lie over each other: with kills in quick succession each one ends where the next begins, and
   * a kill that one of them covers already has it.
   */
  copyToKills(row: LineId, item: MovieItem, clip: Highlight, place: Place, part: Part, on: readonly MovieItem[]): void {
    const p = this.project;
    if (place.kind !== 'kill') return;
    if (part.hold) {
      const by = part.hold.time - place.kill.time;
      for (const it of on) for (const kill of killsIn(p.clipOf(it), it)) if (kill !== place.kill) p.putHold(it, kill.time + by, part.hold);
      p.changed();
      p.commit();
      return;
    }
    const from = { kill: place.kill, clip }, covers = (s: { start: number; end: number }, t: number): boolean => t >= s.start - 0.02 && t <= s.end + 0.02;
    const points = row === 'speed' ? this.stretchOf(item, part) : [];
    for (const it of on) {
      const h = p.clipOf(it);
      if (!h) continue;
      const taken: { start: number; end: number }[] = it === item ? [{ start: part.start, end: part.end }] : [];
      const kills = killsIn(h, it).filter((k) => !taken.some((x) => covers(x, k.time)));
      const old = kills.map((kill) => partAt(row, it, { kind: 'kill', n: 0, kill })).filter((x): x is Part => !!x && (x.effect ? x.effect !== part.effect : !taken.some((y) => x.start < y.end && x.end > y.start)) && !isWhole(x, it));
      const edit = row === 'speed' ? p.speedEditStart(it.id) : null, slow: string[] = [];
      if (row !== 'speed') it.effects = it.effects.filter((e) => !old.some((x) => x.effect === e));
      const put = (line: SpeedLine | null): void => {
        if (line) for (const x of old) line.points = line.points.filter((k) => k.time < x.start - 1e-6 || k.time > x.end + 1e-6);
        for (const kill of kills) {
          const t = kill.time, by = t - place.kill.time;
          if (taken.some((x) => covers(x, t))) continue;
          const lo = Math.max(it.start, ...taken.filter((x) => x.end <= t).map((x) => x.end)), hi = Math.min(it.end, ...taken.filter((x) => x.start >= t).map((x) => x.start));
          if (line) {
            const a = Math.max(lo, part.start + by), b = Math.min(hi, part.end + by);
            if (b - a < 0.1) continue;
            slow.push(...this.putStretch(line, points, by, a, b, part.speed));
            taken.push({ start: a, end: b });
          } else {
            const whole = part.effect ? copyToKill(part.effect, from, { kill, clip: h }, it) : null, made = whole && cutTo(whole, lo, hi);
            if (!made || !covers(made, t)) continue;
            it.effects.push(made);
            taken.push({ start: made.start, end: made.end });
          }
        }
      };
      if (edit) p.speedEditStep(edit, (l) => { put(l); return slow; }); else if (row !== 'speed') put(null);
    }
    p.changed();
    p.commit();
  }

  /** The points of a slow stretch of a clip. */
  private stretchOf(item: MovieItem, part: Part): SpeedPoint[] {
    const { start, end } = wholeStretch(item.speed, part);
    return (item.speed?.points ?? []).filter((x) => x.time >= start - 1e-6 && x.time <= end + 1e-6);
  }

  /** Put a stretch like that one `by` seconds on into a line, between a and b: with its own points where all of it has
   *  room, else a plain one. Returns the ids of its points. */
  private putStretch(line: SpeedLine, points: readonly SpeedPoint[], by: number, a: number, b: number, speed: number): string[] {
    const first = points[0], last = points[points.length - 1];
    if (points.length > 2 && Math.abs(first.time + by - a) < 0.002 && Math.abs(last.time + by - b) < 0.002) {
      // (it begins and ends at the speed the clip has there)
      const made = points.map((x) => ({ ...x, id: newId('sp-'), time: Math.round((x.time + by) * 1000) / 1000, speed: x === first ? roundSpeed(speedAt(line, a - 1e-6)) : x === last ? roundSpeed(speedAt(line, b)) : x.speed }));
      line.points = [...line.points.filter((x) => x.time < a || x.time > b), ...made].sort((x, y) => x.time - y.time);
      return made.map((x) => x.id);
    }
    const made = slowStretch(line, a, b);
    for (const x of made.slice(1, -1)) x.speed = speed;
    return made.map((x) => x.id);
  }

  /** Put what covers a whole clip on other whole clips, in place of what the row has there. */
  copyToClips(row: RowId, item: MovieItem, clip: Highlight, part: Part, on: readonly MovieItem[]): void {
    const p = this.project;
    for (const it of on) {
      const h = p.clipOf(it);
      if (!h) continue;
      if (row === 'speed') {
        const edit = p.speedEditStart(it.id);
        if (edit) p.speedEditStep(edit, (l) => { l.points = []; return [addPoint(l, it.start, part.speed).id]; });
      } else if (part.hold) p.putHold(it, it.start, part.hold);
      else if (part.effect) {
        it.effects = [...it.effects.filter((e) => e.type !== row), copyToClip(part.effect, { ...item, slot: clip.slot }, { ...it, slot: h.slot })];
      }
    }
    p.changed();
    p.commit();
  }

  // ------------------------------------------------------------ helpers

  /** The effect the controls change, and what to call before a change: it puts a new one on the clip. */
  private live<T extends EffectLine>(row: T, c: RowContext): { e: EffectOf<T>; on: () => void } {
    const p = this.project;
    let born = !!c.part?.effect;
    const e = c.part?.effect ?? this.fresh(row, c);
    return {
      e: e as EffectOf<T>,
      on: () => {
        if (born) return;
        born = this.born = true;
        this.taken.delete(this.placeKey(row, c.item, c.place));
        c.item.effects.push(e);
        p.sel = { kind: 'effect', item: c.item.id, id: e.id, by: 'panel' };
      },
    };
  }

  private slider(on: () => void, label: string, min: number, max: number, step: number, value: number, text: (v: number) => string, set: (v: number) => void,
    more: { read?: (n: number) => number; even?: boolean; title?: string; normal?: number } = {}): HTMLElement {
    return sliderLine({ label, min, max, step, value, text, ...more, set: (v) => { on(); set(v); this.host.edited(); }, done: () => this.done() });
  }

  /** A moment of a clip as the clock over the timeline has it: "0:48.3". */
  private clock(item: MovieItem, demo: number): string { return clockText(this.project.outOf(item.id, demo)); }

  /** Previous, diamond, next over the keys a row has in the whole clip. `picked` is the key that is meant: the picked
   *  one, else the one at the playhead, else (with `of`) the one of that effect nearest to it. The line names it. */
  private keys(c: Pick<RowContext, 'item'>, type: 'camera' | 'fov' | 'focus', key: string, add: () => void, why = '', of: KeyedEffect | null = null): { nav: HTMLElement; picked: { e: KeyedEffect; k: EffectKey } | null } {
    const p = this.project, t = p.timeIn(c.item.id);
    const all = c.item.effects.filter((e): e is KeyedEffect => e.type === type && isKeyed(e))
      .flatMap((e) => keysOf(e).map((k) => ({ e, k }))).filter(({ k }) => k.time >= c.item.start && k.time <= c.item.end)
      .sort((a, b) => a.k.time - b.k.time);
    const here = t === null ? null : all.find(({ k }) => near(k.time, t)) ?? null;
    const go = (x: { e: KeyedEffect; k: EffectKey } | undefined): (() => void) | null => (x ? () => p.selectKey(c.item.id, x.e.id, x.k.id) : null);
    const sel = p.sel?.kind === 'key' ? p.sel.key : null;
    const next = of && t !== null ? all.filter(({ e }) => e === of).sort((a, b) => Math.abs(a.k.time - t) - Math.abs(b.k.time - t))[0] ?? null : null;
    const picked = all.find(({ k }) => k.id === sel) ?? here ?? next;
    const text = picked ? `Keyframe ${all.indexOf(picked) + 1} of ${all.length}, at ${this.clock(c.item, picked.k.time)}` : all.length ? `${all.length} keyframe${all.length === 1 ? '' : 's'}` : 'No keyframes';
    // (the only key of an effect is the effect: it goes with "Take off")
    const only = !!here && keysOf(here.e).length < 2;
    const nav = navLine({
      label: 'Keyframes', text, hint: !picked, lit: !!here, what: 'keyframe', key,
      why: here ? 'The only keyframe: without it there is no effect' : t === null ? 'The playhead is not in this clip' : why,
      prev: t === null ? null : go([...all].reverse().find(({ k }) => k.time < t - 0.012)),
      next: t === null ? null : go(all.find(({ k }) => k.time > t + 0.012)),
      toggle: here ? (only ? null : () => { p.removeKey(c.item.id, here.e.id, here.k.id); }) : !why && t !== null ? add : null,
    });
    return { nav, picked };
  }

  // ------------------------------------------------------------ the rows

  /** The cameras as pictures of the moment, and the settings of the one that is on. */
  camera(c: CameraNow): HTMLElement[] {
    const tl = this.app.timeline!, p = this.project, { item, clip, shot } = c;
    const e = shot.effect, mode: CameraMode = e?.mode ?? 'pov', victims = victimsOf(clip), about = killOf(clip, shot, c.t);
    const victim = e?.mode === 'victim' ? e.slot : about?.victim ?? victims[0] ?? 0;
    const moment = about && about.time >= shot.start && about.time < shot.end ? about.time - 0.15 : (shot.start + shot.end) / 2;
    const tiles = el('div.ep-tiles', { role: 'radiogroup', 'aria-label': 'Camera', 'data-keys': ROUND }, ...CAMERAS.map((m, i) => {
      const img = el('img', { alt: '', draggable: false }), [text, title] = CAMERA_TEXT[m], on = m === mode;
      const slot = m === 'victim' ? victim || clip.slot : e && (on || (isMoveMode(m) && isMoveMode(e.mode))) ? e.slot : clip.slot;
      this.pics.show({ clip, time: moment, mode: m, slot, effect: on ? e : null }, img);
      const b = el('button.ep-tile', { type: 'button', role: 'radio', title: m === 'victim' && !victims.length ? 'Nobody is killed in this clip' : `${title} (${i + 1})`, 'aria-checked': String(on), 'data-k': `tile:${m}`, tabIndex: on ? 0 : -1 }, el('span.ep-pic', null, img), el('span', { 'data-short': CAMERA_SHORT[m] }, text));
      b.classList.toggle('is-on', on);
      b.disabled = p.exporting || (m === 'victim' && !victims.length);
      b.addEventListener('click', () => setCamera(p, tl, m, { item, when: c.t }));
      return b;
    }));
    const length = this.length(c), out: HTMLElement[] = length ? [tiles, length] : [tiles], t = shot.start;
    const names = (slots: number[]): [string, string][] => slots.map((s) => [String(s), nameOfSlot(tl, s, t)]);
    const playing = tl.players.filter((pl) => pl.team === 'T' || pl.team === 'CT').map((pl) => pl.slot);
    const who = (label: string, slots: number[], slot: number, title: string): void => {
      out.push(line(label, vgSelect(names([...new Set([...slots, slot])]), String(slot), (v) => { setCamera(p, tl, mode, { item, slot: Number(v), when: c.t }); }, title)));
    };
    if (mode === 'pov') who('Player', [clip.slot, ...playing], e?.slot ?? clip.slot, 'The player whose eyes these are');
    else if (mode === 'victim' && e) who('Victim', victims, e.slot, 'The player whose eyes these are');
    else if (e && isMoveMode(mode)) this.move(c, e, mode, who, out);
    else if (e && mode === 'above') this.above(c, e, who, out);
    else if (e) this.path(c, e, out);
    return out;
  }

  /** How long a camera lasts, in seconds of video. */
  private length(c: CameraNow): HTMLElement | null {
    const p = this.project, l = cameraLength(p, c);
    if (!l) return null;
    const stays = l.edge === 'start' ? 'It ends where it does now and begins earlier or later' : 'It begins where it does now and ends earlier or later';
    let change: ReturnType<typeof lengthChange> = null;
    return sliderLine({
      label: 'Length', min: l.min, max: l.max, step: 0.1, by: 0.1, value: l.now, even: true, text: (v) => `${v.toFixed(1)} s`, disabled: p.exporting || l.max - l.min < 0.05,
      title: l.again ? 'How long the kill is shown once more, in seconds of video. It begins earlier or later' : `How long this camera is on, in seconds of video. ${stays}`,
      set: (v, step) => {
        // (from the cameras as they are when the slider is taken: the settings below it can have changed them since)
        change ??= lengthChange(p, { ...c, shots: shotsOf(c.item), shot: shotsOf(c.item)[c.i] ?? c.shot });
        this.born = true;
        this.host.quietly(() => change?.(v > l.max - 0.05 ? l.max : Math.round(v * 10) / 10, step));
        this.host.strip();
      },
      done: () => { change = null; this.done(); },
    });
  }

  /** The settings of an orbit or a follow camera. */
  private move(c: CameraNow, e: EffectOf<'camera'>, mode: 'orbit' | 'follow', who: (label: string, slots: number[], slot: number, title: string) => void, out: HTMLElement[]): void {
    const { clip, shot, shots, i } = c, L = MOVE_LIMITS, now = moveSettings(mode, e.move);
    const set = (change: (m: NonNullable<EffectOf<'camera'>['move'] & object>) => void): void => change(e.move ??= {});
    const nothing = (): void => { /* it is on */ };
    // a flight joins this camera to the first person of the same player beside it
    const fly = Math.round(Math.min(1.6, (shot.end - shot.start) * 0.75) * 100) / 100;
    const joins = (beside: Shot | undefined): boolean => isEyes(beside, e.slot) && (e.slot === clip.slot || !!beside?.effect);
    const box = (text: string, k: 'flyIn' | 'flyOut', can: boolean, title: string): HTMLElement => {
      const b = vgCheck(text, can && !!flights(shot)[k === 'flyIn' ? 'in' : 'out'], (v) => {
        // (at the very end of the effect: that can lie under the camera beside it)
        const own = v ? ownEffect(c.item, shot, this.project.world) ?? e : e;
        own.move ??= {};
        if (v) own.move[k] = fly; else delete own.move[k];
        this.host.rebuild();
      }, can ? title : `${title}. It is not here`);
      b.input.disabled = !can;
      b.input.dataset.k = `set:${k}`;
      return b.label;
    };
    const before = joins(shots[i - 1]), after = joins(shots[i + 1]);
    if (before || after) out.push(line('Flight', el('div.ep-checks', null,
      box('Out of the eyes', 'flyOut', before, 'Instead of a cut the camera comes out of the player\'s eyes. What is before it has to be in first person'),
      box('Into the eyes', 'flyIn', after, 'Instead of a cut the camera flies into the player\'s eyes. What comes after it has to be in first person'))));
    who('Player', [clip.slot, ...victimsOf(clip)], e.slot, 'The player the camera is on');
    out.push(
      this.slider(nothing, 'Distance', L.distance.min, L.distance.max, 2, Math.round(now.distance), units, (v) => set((m) => { m.distance = v; }), { normal: MOVE_DEFAULTS[mode].distance, title: 'Units from the player to the camera. A player is 72 units tall' }),
      this.slider(nothing, 'Height', L.height.min, L.height.max, 2, Math.round(now.height), units, (v) => set((m) => { m.height = v; }), { normal: MOVE_DEFAULTS[mode].height, title: 'Units above the player\'s eyes. Less than 0 is below them' }));
    if (mode !== 'orbit') return;
    let clockwise = now.turn < 0, size = Math.max(5, Math.round(Math.abs(now.turn)));
    const turn = (): void => set((m) => { m.turn = clockwise ? -size : size; });
    out.push(
      this.slider(nothing, 'Turn', 5, L.turn, 5, size, degrees, (v) => { size = v; turn(); }, { normal: MOVE_DEFAULTS.orbit.turn, title: 'How far the camera goes round the player. 360 is once round' }),
      this.slider(nothing, 'Starts at', -180, 180, 5, Math.round(now.startAngle), side, (v) => set((m) => { m.startAngle = v; }),
        { normal: 0, title: 'Where on the circle the camera starts: 0 is behind the player, 90 at their right, 180 in front, -90 at their left' }),
      line('Direction', choice([['cw', 'Clockwise', 'Seen from above'], ['ccw', 'Counter-clockwise', 'Seen from above']] as const, clockwise ? 'cw' : 'ccw', (v) => { clockwise = v === 'cw'; turn(); this.host.rebuild(); })));
  }

  /** The map from above: who it is about, and whether it comes down to them. */
  private above(c: CameraNow, e: EffectOf<'camera'>, who: (label: string, slots: number[], slot: number, title: string) => void, out: HTMLElement[]): void {
    const can = eyesAfter(c, e.slot), { shot, item } = c, title = 'At its end the camera comes down to the player, and their own view opens there. What comes after it has to be in first person';
    const b = vgCheck('Into the eyes', can && !!flights(shot).in, (v) => {
      // (at the very end of the effect: that can lie under the camera beside it)
      const own = v ? ownEffect(item, shot, this.project.world) ?? e : e;
      if (v) own.move = { ...own.move, flyIn: Math.min(wayDown(this.project, item, own.end), (own.end - own.start) / 2) }; else delete own.move?.flyIn;
      this.host.rebuild();
    }, can ? title : `${title}. It is not here`);
    b.input.disabled = !can;
    b.input.dataset.k = 'set:flyIn';
    who('Player', [c.clip.slot, ...victimsOf(c.clip)], e.slot, 'Where one floor lies over another, this player\'s is shown, and the camera can come down to them. The white ring is on the player of the clip');
    out.push(line('At its end', el('div.ep-checks', null, b.label)), note('Names, health and the bomb are on it as far as the demo knows them.'));
  }

  /** A camera path: the fly camera, the path's keys and their field of view. */
  private path(c: CameraNow, e: EffectOf<'camera'>, out: HTMLElement[]): void {
    const p = this.project;
    const { nav, picked } = this.keys({ item: c.item }, 'camera', 'C', () => { p.addCameraKey(); }, p.fly ? '' : 'Turn on the fly camera first (F): a keyframe is put where it is', isKeyed(e) ? e : null);
    const fly = choice([['off', 'Movie', 'The movie as it will be exported (F)'], ['on', 'Fly camera', 'Fly to where the camera should be (F): W A S D to move, Q and E down and up, Shift faster, drag the view to look around. C puts a keyframe there, or on a keyframe moves it there. The numbered squares in the view are the keyframes and can be dragged']] as const, p.fly ? 'on' : 'off', (v) => p.setFly(v === 'on'));
    const key = picked?.e === e ? picked.k : e.keys?.[0];
    out.push(line('View', fly, 'One keyframe is a camera that stands still, more make it fly from one to the next'), nav);
    if (key && 'fov' in key) {
      out.push(this.zoomSlider(() => { /* it is on */ }, key.fov, (fov) => { key.fov = fov; if (p.fly) p.setFlyPose({ fov }); }));
    }
  }

  private zoom(c: RowContext): HTMLElement[] {
    const { e, on } = this.live('fov', c);
    const { nav, picked } = this.keys(c, 'fov', 'V', () => { this.project.addFovKey(); }, this.project.fly ? 'Turn off the fly camera first (F)' : '');
    // no key picked: all the keys that are zoomed in as far as it goes
    const low = Math.min(...e.keys.map((k) => k.fov)), high = Math.max(...e.keys.map((k) => k.fov)), far = low < FOV_NORMAL ? low : high;
    const own = picked && picked.e === e ? [picked.k as { fov: number }] : e.keys.filter((k) => k.fov === far);
    return [nav, this.zoomSlider(on, own[0].fov, (fov) => { for (const k of own) k.fov = fov; }), note(e.keys.length > 1 ? 'To make it longer or shorter, drag its keyframes on the timeline.' : ENDS_NOTE)];
  }

  /** How much closer things are than in the game's normal view. (Stored as the field of view.) */
  private zoomSlider(on: () => void, fov: number, set: (fov: number) => void): HTMLElement {
    return this.slider(on, 'Zoom', zoomOf(FOV_MAX), zoomOf(FOV_MIN), 0.01, zoomOf(fov), (z) => `${z.toFixed(2)}x`, (z) => set(Math.round(clampFov(fovOf(z)) * 10) / 10),
      { even: true, normal: 1, title: `1x is the game's normal view, more is closer, less is wider. (In the game's words: a field of view of ${fmtFov(fov)}, ${FOV_NORMAL} is normal)` });
  }

  private focus(c: RowContext): HTMLElement[] {
    const tl = this.app.timeline!, p = this.project;
    const { e, on } = this.live('focus', c);
    const { nav, picked } = this.keys(c, 'focus', 'G', () => { p.addFocusKey(); }, '', e);
    const key = (picked && picked.e === e ? picked.k : e.keys[0]) as FocusKey;
    const name = (slot: number) => nameOfSlot(tl, slot, e.start);
    const playing = tl.players.filter((pl) => pl.team === 'T' || pl.team === 'CT').map((pl) => pl.slot);
    const slots = [...new Set([...victimsOf(c.clip), c.clip.slot, ...playing, ...(key.slot > 0 ? [key.slot] : [])])];
    const out = [nav, line('Focus on', vgSelect([['0', 'A distance'], ...slots.map((s) => [String(s), name(s)] as [string, string])] as [string, string][], String(key.slot > 0 ? key.slot : 0), (v) => {
      on();
      const slot = Number(v);
      const there = slot === 0 ? p.focusDistanceOf(c.item.id, key.slot, key.time) : null;
      if (there !== null) key.distance = Math.round(clampFocusDistance(there));
      key.slot = slot;
      this.host.rebuild();
    }, 'What is sharp: a player, or a distance in front of the camera. With two keyframes on two players the focus goes from one to the other'))];
    const far = key.slot > 0 ? p.focusDistanceOf(c.item.id, key.slot, key.time) : null;
    if (key.slot > 0) out.push(line('Distance', el('span.ep-says', null, far === null ? 'These are the player\'s own eyes' : `${name(key.slot)} is ${Math.round(far)} units away`), 'How far the player is from the camera at this keyframe. A player is 72 units tall'));
    if (key.slot <= 0) {
      out.push(this.slider(on, 'Distance', FOCUS_MIN, FOCUS_MAX, 1, key.distance, units, (v) => { key.distance = Math.round(clampFocusDistance(v)); },
        { even: true, title: 'Units in front of the camera. A player is 72 units tall' }));
    }
    out.push(this.slider(on, 'Blur', 0, 1, 0.05, key.strength, percent, (v) => { key.strength = Math.round(v * 100) / 100; },
      { normal: 0.5, read: (n) => n / 100, title: 'How much things nearer and farther than the focus blur' }), note(`${PAUSED_NOTE} ${ENDS_NOTE}`));
    return out;
  }

  /** A slow stretch at a place; for the whole clip one point holds it. Put on (`speed` null) it is half as fast as the
   *  clip is there, else it has the speed of the slider. Returns the ids of the points that have it. */
  private slow(c: Pick<RowContext, 'item' | 'place'>, speed: number | null): string[] {
    const p = this.project, s = spanAt('speed', c.place, c.item), edit = p.speedEditStart(c.item.id);
    let own: string[] = [];
    if (!edit) return own;
    p.sel = { kind: 'item', id: c.item.id, by: 'panel' };
    p.speedEditStep(edit, (l) => {
      if (c.place.kind !== 'clip') {
        const made = slowStretch(l, s.start, s.end, SLOW_START), slow = made.slice(1, -1);
        if (speed !== null) for (const x of slow) x.speed = speed;
        own = slow.map((x) => x.id);
        return made.map((x) => x.id);
      }
      // slower than normal in places already: all of it goes slower
      if (l.points.length && speed === null) scalePoints(l, l.points.map((x) => x.id), SLOW_START);
      else { l.points = []; addPoint(l, c.item.start, speed ?? SLOW_START); }
      own = l.points.map((x) => x.id);
      return own;
    });
    return own;
  }

  private speed(c: RowContext): HTMLElement[] {
    const p = this.project, { item, part } = c;
    const id = item.id, t = p.timeIn(item.id);
    const pts = (): SpeedPoint[] => p.item(id)?.speed?.points ?? [];
    const inside = pts().filter((x) => x.time >= item.start && x.time <= item.end);
    const here = t === null ? null : inside.find((x) => near(x.time, t)) ?? null;
    const sel = p.selectedSpeedPoint();
    const picked = sel && sel.item === item ? sel.point : here;
    const go = (x: SpeedPoint | undefined): (() => void) | null => (x ? () => p.selectSpeedPoint(id, x.id) : null);
    const n = picked ? inside.indexOf(picked) + 1 : 0;
    const nav = navLine({
      label: 'Points', what: 'point', hint: !n, lit: !!here, key: 'R', why: 'The playhead is not in this clip',
      text: n ? `Point ${n} of ${inside.length}, at ${this.clock(item, picked!.time)}` : inside.length ? `${inside.length} point${inside.length === 1 ? '' : 's'}` : 'No points',
      prev: t === null ? null : go([...inside].reverse().find((x) => x.time < t - 0.012)),
      next: t === null ? null : go(inside.find((x) => x.time > t + 0.012)),
      toggle: here ? () => { p.removeSpeedPoint(id, here.id); } : t !== null ? () => { p.addSpeedPoint(); } : null,
    });
    // no point picked: every point of the stretch that has its speed
    const stretch = part ? inside.filter((x) => x.time >= part.start - 1e-6 && x.time <= part.end + 1e-6 && Math.abs(x.speed - part.speed) < 0.006) : [];
    const own = picked ? [picked.id] : stretch.map((x) => x.id);
    const first = picked ?? stretch[0] ?? null;
    const step = (change: (l: { points: SpeedPoint[] }) => boolean): void => {
      this.speedEdit ??= p.speedEditStart(id);
      if (this.speedEdit) this.host.quietly(() => { p.speedEditStep(this.speedEdit!, (l) => (change(l) ? own : null)); });
      this.host.edited();
    };
    const done = (): void => this.done();
    let born = own.length > 0;
    // (the whole clip, slower in places: "Put on" makes all of it slower, and the slider has no point to change)
    const mixed = !born && c.place.kind === 'clip' && inside.length > 0;
    const speed = sliderLine({
      label: 'Speed', min: SPEED_MIN, max: SPEED_MAX, step: 0.05, even: true, normal: 1, value: first?.speed ?? SLOW_START, text: (v) => `${roundSpeed(v)}x`,
      title: '1x is normal speed, less is slow motion', disabled: mixed,
      set: (v) => {
        const s = roundSpeed(v);
        if (!born) {
          born = this.born = true;
          this.host.quietly(() => { own.push(...this.slow(c, s)); });
          this.host.edited();
          return;
        }
        step((l) => { let hit = false; for (const x of l.points) if (own.includes(x.id) && x.speed !== s) { x.speed = s; hit = true; } return hit; });
      },
      done,
    });
    const out = [nav, speed];
    const line0 = item.speed;
    const ease = (label: string, side: 'in' | 'out', title: string): HTMLElement => {
      const at = side === 'in' ? own[0] : own[own.length - 1];
      const point = inside.find((x) => x.id === at) ?? null;
      const room = line0 && point ? easeRoom(line0, point.id, side) : 0;
      const value = point ? Math.min(room, side === 'in' ? point.easeIn : point.easeOut) : 0;
      return sliderLine({
        label, min: 0, max: Math.max(0.01, Math.round(room * 100) / 100), step: 0.01, value, text: (v) => `${v.toFixed(2)} s`, title, disabled: !(room > 0),
        set: (v) => step((l) => setPointEase(l as never, at, side, v)), done,
      });
    };
    out.push(ease('Smooth in', 'in', 'How long the speed takes to change on the way in. 0 is a straight ramp'), ease('Smooth out', 'out', 'How long the speed takes to change on the way out. 0 is a straight ramp'));
    const keep = vgCheck(`Keep the clip ${fmtLength(p.itemOutLength(item))} long`, !!item.speed?.keepLength, (v) => p.setKeepLength(id, v), 'The rest of the clip gets faster or slower to make up for a change here, as far as 0.1x and 4x allow');
    keep.input.dataset.k = 'set:keep';
    out.push(line('', keep.label));
    const short = p.speedNote && p.speedNote.item === id ? p.speedNote : null;
    if (mixed) out.push(note('This clip is slower or faster in places. "Put on" makes all of it half as fast; for one place pick its square.'));
    else if (short) out.push(el('div.ep-note', null, `The length could not be kept: ${short.got.toFixed(2)} s now, it was ${short.wanted.toFixed(2)} s. The rest of the clip can only go from 0.1x to 4x.`));
    else if (part && c.place.kind !== 'clip') out.push(note('To make it longer or shorter, drag its points on the timeline.'));
    return out;
  }

  /** The moments at which the picture stands still, the length of one, and what is over it meanwhile. */
  private pause(c: RowContext): HTMLElement[] {
    const p = this.project, { item, part } = c, id = item.id, t = p.timeIn(id), all = partsOf('pause', item).flatMap((x) => x.hold ?? []);
    const here = t === null ? null : all.find((h) => Math.abs(h.time - t) < 0.02) ?? null, now = part?.hold ?? null, n = now ? all.indexOf(now) + 1 : 0;
    const go = (h: Hold | undefined): (() => void) | null => (h ? () => p.selectHold(id, h.id) : null);
    const nav = navLine({
      label: 'Pauses', what: 'pause', hint: !n, lit: !!here, key: 'P', why: 'The playhead is not in this clip',
      text: n ? `Pause ${n} of ${all.length}, at ${this.clock(item, now!.time)}` : all.length ? `${all.length} pause${all.length === 1 ? '' : 's'}` : 'No pauses',
      prev: t === null ? null : go([...all].reverse().find((h) => h.time < t - 0.012)), next: t === null ? null : go(all.find((h) => h.time > t + 0.012)),
      toggle: here ? () => { p.removeHold(id, here.id); } : t !== null ? () => { p.addHold(); } : null,
    });
    let hold = now;
    const card: HoldCard | undefined = now ? now.card : c.place.kind === 'kill' ? undefined : { kind: 'situation' };
    /** A control is used: where there is no pause yet there is one now. */
    const on = (): Hold | null => {
      if (!hold) { this.born = true; this.host.quietly(() => { hold = p.addHold(card, { item, demo: pauseAt(c.place, item) }, { ...(card ? { hideHud: true } : {}), goesOn: true }); }); }
      return hold;
    };
    const set = (to: Partial<Omit<Hold, 'id'>>): void => { const h = on(); if (h) this.host.quietly(() => { p.changeHold(id, h.id, to); }); };
    const length = sliderLine({
      label: 'Length', min: HOLD_MIN, max: HOLD_MAX, step: 0.1, value: now?.seconds ?? HOLD_SECONDS, normal: HOLD_SECONDS, text: (v) => `${v.toFixed(1)} s`, title: 'How long the picture stands still',
      set: (v) => { set({ seconds: v }); this.host.edited(); }, done: () => this.done(),
    });
    const shows = choice([['none', 'Picture', 'The picture alone'], ['situation', CARD_TEXT.situation, 'Everybody who is still alive in both teams, with health, weapon and bomb, the score and the time'],
      ['result', CARD_TEXT.result, 'The same after the fight: who died and by what, the kills, and how the round ended']] as const, card?.kind ?? 'none', (v) => {
      set({ card: v === 'none' ? undefined : { kind: v }, hideHud: v === 'none' ? undefined : true });
      this.host.rebuild();
    });
    const box = vgCheck('Hide the HUD meanwhile', now ? !!now.hideHud : !!card, (v) => { set({ hideHud: v ? true : undefined }); this.host.rebuild(); });
    box.input.dataset.k = 'set:hidehud';
    return [nav, length, line('Shows', shows), line('', box.label), ...(now ? [note('Drag its bar on the timeline to another moment, or its right end to make it longer.')] : [])];
  }

  private xray(c: RowContext): HTMLElement[] {
    const { e, on } = this.live('xray', c);
    return [
      line('Look', choice([['steady', 'Steady', 'On for as long as it lasts'], ['flash', 'Flash', 'Pops in bright and fades out, to show how close it was']] as const, e.look,
        (v) => { on(); e.look = v; this.host.rebuild(); })),
      this.slider(on, 'Strength', 0.1, 1, 0.05, e.strength, percent, (v) => { e.strength = Math.round(v * 100) / 100; }, { normal: 1, read: (n) => n / 100 }),
      note(ENDS_NOTE),
    ];
  }

  private hud(c: RowContext): HTMLElement[] {
    const { e, on } = this.live('hud', c), off = !c.part;
    const box = (text: string, k: 'hud' | 'killFeed' | 'crosshair', title: string): HTMLElement => {
      // (while it is off nothing is hidden: the first tick hides this one alone)
      const b = vgCheck(text, !off && !e[k], (v) => { if (off) e.hud = e.killFeed = e.crosshair = true; on(); e[k] = !v; this.host.rebuild(); }, title);
      b.input.dataset.k = `set:${k}`;
      return b.label;
    };
    return [line('Hide', el('div.ep-checks', null,
      box('HUD', 'hud', 'Health, armour, money, ammo and the round timer'), box('Kill feed', 'killFeed', 'Kill messages at the top right'), box('Crosshair', 'crosshair', 'Crosshair and the scope'))), note(ENDS_NOTE)];
  }

  private blur(c: RowContext): HTMLElement[] {
    const { e, on } = this.live('blur', c);
    return [this.slider(on, 'Amount', 0, 1, 0.05, e.shutter, percent, (v) => { e.shutter = Math.round(v * 100) / 100; },
      { normal: 0.5, read: (n) => n / 100, title: 'How long the shutter is open in each frame. 50% is the look of a film camera' }), note(`${PAUSED_NOTE} ${ENDS_NOTE}`)];
  }
}

