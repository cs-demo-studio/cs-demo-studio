// The things the Edit screen can put on a clip, as the side panel and the timeline show them:
// one order, one name and one colour for each, where a new one goes (a kill, the whole clip, the
// marked range) and what is on at such a place now.
// Pure functions (no DOM), so the tests run them in Node.
import { FOV_NORMAL, makeFovCurve } from '../clips/campath.ts';
import { PUSH_IN, pushInKeys } from '../clips/moves.ts';
import { holdsIn, speedAt } from '../clips/speed.ts';
import { cameraBehind, cloneEffect, fitKeys, fmtSpeed, focusAimText, focusKey, focusValuesAt, fovKey, makeEffect, MIN_KEY_GAP, MIN_PIECE, NEW_FOV, newFov, newId, round3, VICTIM_VIEW, WHOLE_SLACK } from '../highlights/edit.ts';
import { SLOW_FACTOR } from '../highlights/speedline.ts';
import type { DemoTimeline } from '../contract/types.ts';
import type { EffectOf, EffectType, FocusKey, FovKey, Highlight, HighlightEffect, HighlightKill, Hold, MovieItem, SpeedLine } from '../highlights/types.ts';

export type RowId = EffectType | 'speed' | 'pause';

export const ROWS: readonly RowId[] = ['camera', 'fov', 'focus', 'speed', 'pause', 'xray', 'hud', 'blur', 'alive'];

/** The lines of the side panel's board: all but the camera, which has the strip of pictures above it. */
export type LineId = Exclude<RowId, 'camera'>;
/** The lines that are effects; speed is a line of points, and a pause is a moment of that line at which the demo stands
 *  still (a hold). */
export type EffectLine = Exclude<LineId, 'speed' | 'pause'>;
export const LINES = ROWS.filter((r): r is LineId => r !== 'camera');

export const ROW_LABEL: Record<RowId, string> = {
  camera: 'Camera', fov: 'Zoom', focus: 'Focus', speed: 'Speed', pause: 'Pause', xray: 'X-ray', hud: 'Hide HUD', blur: 'Motion blur', alive: 'Players left',
};

/** As quiet as the rest of the menu, and still light enough for black text on them (5 to 1 and more)
 *  and to stand out from the dark lanes. */
export const ROW_COLOR: Record<RowId, string> = {
  camera: 'rgb(192,120,104)', fov: 'rgb(190,150,76)', focus: 'rgb(88,168,152)', speed: 'rgb(164,146,194)',
  pause: 'rgb(198,142,168)', xray: 'rgb(108,156,190)', hud: 'rgb(124,168,106)', blur: 'rgb(172,166,144)', alive: 'rgb(182,178,92)',
};

export const ROW_TITLE: Record<RowId, string> = {
  camera: 'Whose eyes, or which camera, the clip is seen through',
  fov: 'Zoom the first person view in and out',
  focus: 'Depth of field: a player or a distance is sharp, the rest blurs',
  speed: 'Slow motion and fast motion',
  xray: 'See players through walls',
  hud: 'Hide the HUD, the kill feed or the crosshair',
  blur: 'Motion blur as a camera makes it',
  pause: 'The picture stands still for some seconds. It can show who is still alive, or how the round ended',
  alive: 'A row of faces at the top: who is still alive in both teams',
};

// ---------------------------------------------------------------- places

/** Where a new effect goes. */
export type Place =
  | { kind: 'kill'; n: number; kill: HighlightKill }
  | { kind: 'clip' }
  | { kind: 'range'; start: number; end: number };

/** Demo seconds a new effect covers before and after the kill it is put on. */
const AROUND_KILL: Record<LineId, { lead: number; tail: number }> = {
  fov: { lead: PUSH_IN.lead, tail: PUSH_IN.tail },
  focus: { lead: 1, tail: 0.6 },
  speed: { lead: 0.6, tail: 0.4 },
  xray: { lead: 1, tail: 0.3 },
  hud: { lead: 1.5, tail: 1 },
  blur: { lead: 1, tail: 0.6 },
  // (right after the kill: it is on the picture)
  pause: { lead: -0.01, tail: 0.01 },
  alive: { lead: 1.5, tail: 1 },
};

/** When an effect that is put on a kill begins and ends. */
export function whenOnKill(row: LineId): string {
  const { lead, tail } = AROUND_KILL[row];
  if (row === 'pause') return 'when it happens';
  return `from ${lead.toFixed(1)} s before it to ${tail.toFixed(1)} s after it`;
}

type Span = { start: number; end: number };

/** The kills of a clip's player inside one of its pieces, in order. */
export function killsIn(h: Highlight | null, item: Span): HighlightKill[] {
  return h ? h.kills.filter((k) => k.time >= item.start && k.time <= item.end) : [];
}

/** The demo seconds a new effect of a row covers at a place, inside the item. */
export function spanAt(row: LineId, place: Place, item: Span): Span {
  if (place.kind === 'clip') return { start: item.start, end: item.end };
  let a: number, b: number;
  if (place.kind === 'range') { a = place.start; b = place.end; }
  else { a = place.kill.time - AROUND_KILL[row].lead; b = place.kill.time + AROUND_KILL[row].tail; }
  const start = Math.max(item.start, Math.min(a, item.end - MIN_PIECE));
  return { start: round3(start), end: round3(Math.min(item.end, Math.max(b, start + MIN_PIECE))) };
}

/** Where a pause goes that is put on a place: on the kill, at the start of the clip, where the range begins. */
export function pauseAt(place: Place, item: Span): number {
  // (a pause has no length in the demo: it needs no room before the end of the clip, as an effect does)
  if (place.kind === 'kill') return round3(Math.min(item.end, place.kill.time - AROUND_KILL.pause.lead));
  return place.kind === 'clip' ? item.start : spanAt('pause', place, item).start;
}

/** A new effect for a line at a place, with the settings it starts with. */
export function effectAt(row: EffectLine, place: Place, h: Highlight, item: Span, tl: DemoTimeline | null): HighlightEffect {
  const s = spanAt(row, place, item);
  if (row === 'fov' && place.kind === 'kill') {
    // in on the kill and out again
    const keys = pushInKeys(place.kill.time, item.start, item.end).map((k) => fovKey(k.time, k.fov));
    const e: EffectOf<'fov'> = { id: newId('fx-'), ...s, type: 'fov', keys };
    fitKeys(e);
    return e;
  }
  // (the whole clip closer: one key holds it, and what the slider does is seen wherever the playhead is)
  if (row === 'fov' && place.kind === 'clip') return newFov(s.start, s.end, fovKey(s.start, NEW_FOV));
  const e = makeEffect(row, h, s.start, s.end, tl);
  if (e.type === 'xray' && place.kind === 'kill') e.look = 'flash';
  // (on the one who dies in this kill, not in one just before it)
  if (e.type === 'focus' && place.kind === 'kill') e.keys[0].slot = place.kill.victim;
  return e;
}

/** The span of a victim's view of a kill, as the ready-made move has it. */
export function victimSpan(kill: HighlightKill, item: Span): Span {
  const start = Math.max(item.start, Math.min(kill.time - VICTIM_VIEW.lead, item.end - MIN_PIECE));
  return { start: round3(start), end: round3(Math.max(Math.min(item.end, kill.time + VICTIM_VIEW.tail), start + MIN_PIECE)) };
}

// ---------------------------------------------------------------- what is on

/** An effect, a stretch of the speed line that is not normal speed, or a pause (which begins and ends at one moment of the
 *  demo), as a part of its clip. */
export interface Part extends Span { effect: HighlightEffect | null; speed: number; hold?: Hold }
type Has = Span & { hold?: Hold };

/** The stretches of a speed line inside an item that are not at normal speed. */
export function speedParts(line: SpeedLine | undefined, item: Span): Part[] {
  const pts = line?.points ?? [];
  if (!pts.some((p) => p.speed !== 1)) return [];
  const cuts = [item.start, ...pts.map((p) => p.time).filter((t) => t > item.start && t < item.end), item.end];
  const out: Part[] = [];
  for (let i = 0; i + 1 < cuts.length; i++) {
    const a = cuts[i], b = cuts[i + 1];
    const seen = [a, (a + b) / 2, b].map((t) => speedAt(line, Math.min(b - 1e-4, Math.max(a + 1e-4, t))));
    const far = seen.reduce((x, y) => (Math.abs(Math.log(y)) > Math.abs(Math.log(x)) ? y : x), 1);
    if (Math.abs(far - 1) < 0.005) continue;
    const last = out[out.length - 1];
    if (last && Math.abs(last.end - a) < 1e-6) {
      last.end = b;
      if (Math.abs(Math.log(far)) > Math.abs(Math.log(last.speed))) last.speed = far;
    } else out.push({ start: a, end: b, effect: null, speed: far });
  }
  return out;
}

/** The whole slow (or fast) stretch a part of an item belongs to: a trim can have cut it, and its points lie outside. */
export function wholeStretch(line: SpeedLine | undefined, part: Span): Span {
  const pts = line?.points ?? [], first = pts[0]?.time ?? part.start, last = pts[pts.length - 1]?.time ?? part.end;
  const mid = (part.start + part.end) / 2, all = speedParts(line, { start: Math.min(first, part.start) - 1, end: Math.max(last, part.end) + 1 });
  const own = all.find((x) => mid >= x.start && mid <= x.end);
  return own ? { start: own.start, end: own.end } : part;
}

/** Everything a row has on an item, in time order. */
export function partsOf(row: RowId, item: MovieItem): Part[] {
  if (row === 'speed') return speedParts(item.speed, item);
  if (row === 'pause') return holdsIn(item.speed?.holds, item.start, item.end).map((h) => ({ start: h.time, end: h.time, effect: null, speed: 1, hold: h }));
  return item.effects.filter((e) => e.type === row && e.end > item.start && e.start < item.end)
    .map((e) => ({ start: Math.max(item.start, e.start), end: Math.min(item.end, e.end), effect: e, speed: 1 }))
    .sort((a, b) => a.start - b.start);
}

/** On the whole clip; of a pause: at its start. */
export function isWhole(p: Has, item: Span): boolean {
  if (p.hold) return p.start <= item.start + WHOLE_SLACK;
  return p.start <= item.start + WHOLE_SLACK && p.end >= item.end - WHOLE_SLACK;
}

/** A moment is inside a part, give or take a frame. */
function covers(p: Span, t: number): boolean { return t >= p.start - 0.02 && t <= p.end + 0.02; }

/** The part begins and ends where the span does: it was put on that range. */
export function isOn(p: Has, s: Span): boolean { return Math.abs(p.start - s.start) < 0.03 && (!!p.hold || Math.abs(p.end - s.end) < 0.03); }

/** What a row has at a place: on a kill what covers it, on a range what was put on it or else what reaches
 *  into it, for the whole clip what covers all of it. The later effect wins where two cover the same
 *  moment, as on screen. */
export function partAt(row: RowId, item: MovieItem, place: Place): Part | null {
  const all = partsOf(row, item);
  if (place.kind === 'clip') return all.find((p) => isWhole(p, item)) ?? null;
  const own = place.kind === 'range' ? all.filter((p) => isOn(p, place)).pop() : null;
  if (own) return own;
  const hit = place.kind === 'kill'
    ? all.filter((p) => covers(p, place.kill.time))
    : all.filter((p) => p.end > place.start + 0.02 && p.start < place.end - 0.02);
  if (row === 'speed' || row === 'pause' || hit.length < 2) return hit[0] ?? null;
  return hit.reduce((a, b) => (item.effects.indexOf(b.effect!) > item.effects.indexOf(a.effect!) ? b : a));
}

/** "Whole clip", "Kill 4", "Kills 2, 4", or the seconds of the clip it covers: where everything in
 *  `parts` is. `before`: how many kills of the clip come before this piece of it. */
export function whereAll(parts: readonly Part[], item: Span, kills: readonly HighlightKill[], before = 0): string {
  if (!parts.length) return '';
  const whole = parts.find((p) => isWhole(p, item));
  if (whole) return whole.hold ? 'Start of the clip' : 'Whole clip';
  const on: number[] = [];
  let other: Part | null = null;
  for (const p of parts) {
    const hit = kills.flatMap((k, i) => (covers(p, k.time) ? [before + i + 1] : []));
    if (hit.length) on.push(...hit); else other ??= p;
  }
  const n = [...new Set(on)].sort((a, b) => a - b);
  if (!n.length) return `${(other!.start - item.start).toFixed(1)} to ${(other!.end - item.start).toFixed(1)} s`;
  const row = n.length > 2 && n[n.length - 1] - n[0] === n.length - 1;
  return `${n.length === 1 ? 'Kill' : 'Kills'} ${row ? `${n[0]} to ${n[n.length - 1]}` : n.join(', ')}`;
}

/** How much bigger things look than at the game's normal view (field of view 90), and the field of view for that. */
export function zoomOf(fov: number): number { return 1 / Math.tan((fov * Math.PI) / 360); }
export function fovOf(zoom: number): number { return (360 / Math.PI) * Math.atan(1 / zoom); }

/** "1.7x" for a field of view of 60; of several keys the one that is zoomed in as far as it goes. */
export function zoomText(keys: readonly { fov: number }[]): string {
  const low = Math.min(...keys.map((k) => k.fov)), high = Math.max(...keys.map((k) => k.fov));
  return `${zoomOf(low < FOV_NORMAL ? low : high).toFixed(1)}x`;
}

/** What a row is set to, in a word or two. */
export function valueText(row: RowId, p: Part | null, name: (slot: number) => string, own: number): string {
  if (!p) return row === 'camera' ? 'First person' : 'Off';
  if (row === 'speed') return fmtSpeed(Math.round(p.speed * 100) / 100);
  if (p.hold) return `${pauseText(p.hold)}${p.hold.card ? `, ${CARD_TEXT[p.hold.card.kind].toLowerCase()}` : ''}`;
  const e = p.effect!;
  switch (e.type) {
    case 'camera':
      if (e.mode === 'pov') return e.slot === own ? 'First person' : `Eyes of ${name(e.slot)}`;
      if (e.mode === 'path') return (e.keys?.length ?? 0) > 1 ? `Path, ${e.keys!.length} keyframes` : 'Still camera';
      if (e.mode === 'above') return 'From above';
      if (e.mode !== 'victim' && (e.move?.flyIn || e.move?.flyOut)) return e.move.flyIn ? 'Fly in' : 'Fly out';
      return e.mode === 'victim' ? 'Victim' : e.mode === 'orbit' ? 'Orbit' : 'Follow';
    case 'fov': {
      return zoomText(e.keys);
    }
    case 'focus': return `${focusAimText(e.keys[0], name)}, ${Math.round(e.keys[0].strength * 100)}%`;
    case 'xray': return `${e.look === 'flash' ? 'Flash, ' : ''}${Math.round(e.strength * 100)}%`;
    case 'hud': {
      const off = [!e.hud && 'HUD', !e.killFeed && 'kill feed', !e.crosshair && 'crosshair'].filter(Boolean);
      return off.length === 3 ? 'All of it' : off.length ? off.join(', ').replace(/^k/, 'K').replace(/^c/, 'C') : 'Nothing';
    }
    case 'blur': return `${Math.round(e.shutter * 100)}%`;
    case 'alive': return 'On';
  }
}

/** What a pause can show, in words. */
export const CARD_TEXT = { situation: 'Who is left', result: 'How it ended' } as const;
export const pauseText = (h: Hold): string => `${Math.round(h.seconds * 10) / 10} s`;

/** The same in the few letters that fit a square of the board. */
export function shortValue(row: RowId, p: Part): string {
  if (row === 'speed') return fmtSpeed(Math.round(p.speed * 100) / 100);
  if (p.hold) return pauseText(p.hold).replace(' ', '');
  const e = p.effect!;
  switch (e.type) {
    case 'camera': return { pov: 'Eyes', victim: 'Victim', path: 'Path', orbit: 'Orbit', follow: 'Follow', above: 'Above' }[e.mode];
    case 'fov': {
      return zoomText(e.keys);
    }
    case 'focus': return `${Math.round(e.keys[0].strength * 100)}%`;
    case 'xray': return e.look === 'flash' ? 'Flash' : `${Math.round(e.strength * 100)}%`;
    case 'hud': return e.hud || e.killFeed || e.crosshair ? 'Part' : 'All';
    case 'blur': return `${Math.round(e.shutter * 100)}%`;
    case 'alive': return 'On';
  }
}

/** The speed a new slow motion starts with. */
export const SLOW_START = SLOW_FACTOR;
export { cameraBehind };

// ---------------------------------------------------------------- the same on other kills and clips

/** A kill, and the clip whose player made it. */
export interface KillOf { kill: HighlightKill; clip: Pick<Highlight, 'slot'> }

/** Can what a row has be put on another kill or clip? A camera path cannot: its keys are places on the
 *  map, and the other kill happened somewhere else. */
export function canCopy(p: Part | null): boolean {
  return !!p && !(p.effect?.type === 'camera' && p.effect.mode === 'path');
}

/** The player of another kill (or clip) that stands for `slot` of this one: the one who is killed
 *  for the one who is killed, else the one who kills. Anybody else stays who they are. */
function standIn(slot: number, from: KillOf | null, to: KillOf | null, own: { from: number; to: number }): number {
  if (from && to && slot === from.kill.victim) return to.kill.victim;
  return slot === own.from ? own.to : slot;
}

/**
 * A copy of an effect for another kill: as far before and after it as the effect was around its own
 * kill, inside the item, and on the players of that kill. Null when nothing of it is inside the item.
 */
export function copyToKill(e: HighlightEffect, from: KillOf, to: KillOf, item: Span): HighlightEffect | null {
  const by = to.kill.time - from.kill.time;
  const start = round3(Math.max(item.start, e.start + by)), end = round3(Math.min(item.end, e.end + by));
  if (end - start < MIN_PIECE) return null;
  return remade(e, start, end, (t) => t + by, (slot) => standIn(slot, from, to, { from: from.clip.slot, to: to.clip.slot }));
}

/** A copy of an effect that covers a whole clip, for another whole clip: its keys are spread over it as
 *  they were. */
export function copyToClip(e: HighlightEffect, from: Span & { slot: number }, to: Span & { slot: number }): HighlightEffect {
  const scale = (to.end - to.start) / Math.max(1e-6, from.end - from.start);
  return remade(e, to.start, to.end, (t) => to.start + (t - from.start) * scale, (slot) => standIn(slot, null, null, { from: from.slot, to: to.slot }));
}

/** An effect cut to the room there is for it, showing what it showed there: where keys are cut off there is one with
 *  what they came to. Null when too little is left. */
export function cutTo<E extends HighlightEffect>(e: E, start: number, end: number): E | null {
  const a = round3(Math.max(e.start, start)), b = round3(Math.min(e.end, end)), c = cloneEffect(e);
  if (b - a < MIN_PIECE) return null;
  c.start = a;
  c.end = b;
  if (e.type === 'fov' && c.type === 'fov' && e.keys.length > 1) {
    const curve = makeFovCurve(e.keys), at = (t: number): FovKey => fovKey(t, Math.round((curve?.at(t) ?? FOV_NORMAL) * 10) / 10);
    c.keys = [...(a > e.start ? [at(a)] : []), ...c.keys.filter((k) => between(k.time, a, b, e)), ...(b < e.end ? [at(b)] : [])];
    fitKeys(c);
  } else if (e.type === 'focus' && c.type === 'focus') {
    const at = (t: number): FocusKey => focusKey(t, focusValuesAt(e, t));
    c.keys = [...(e.keys.some((k) => k.time < a) ? [at(a)] : []), ...c.keys.filter((k) => between(k.time, a, b, e)), ...(e.keys.some((k) => k.time > b) ? [at(b)] : [])];
    fitKeys(c);
  } else if (c.type === 'fov') fitKeys(c);
  return c;
}

/** A key that stays when an effect is cut to [a, b]: not right at a cut, there is one already. */
function between(t: number, a: number, b: number, e: Span): boolean {
  return (a === e.start ? t >= a : t > a + MIN_KEY_GAP) && (b === e.end ? t <= b : t < b - MIN_KEY_GAP);
}

function remade(e: HighlightEffect, start: number, end: number, time: (t: number) => number, slot: (s: number) => number): HighlightEffect {
  const c = cloneEffect(e);
  c.id = newId('fx-');
  c.start = start;
  c.end = end;
  if (c.type === 'camera') { c.slot = slot(c.slot); delete c.keys; }
  if (c.type === 'fov' || c.type === 'focus') {
    for (const k of c.keys) {
      k.id = newId('ky-');
      k.time = round3(time(k.time));
      if ('slot' in k && k.slot > 0) k.slot = slot(k.slot);
    }
    fitKeys(c);
  }
  return c;
}
