// What the tests of the buildup share: things that somebody does in a clip, and what is seen of a clip at every moment of it.
import { holdsIn, speedAt } from '../src/clips/speed.ts';
import { partsOf } from '../src/highlights/edit.ts';
import { addHold } from '../src/highlights/holds.ts';
import { cutOut } from '../src/highlights/pieces.ts';
import { slowStretch } from '../src/highlights/speedline.ts';
import type { DraftItem, Highlight } from '../src/highlights/types.ts';

const r3 = (x: number): number => Math.round(x * 1000) / 1000;
/** The pieces of a clip as it is found. */
export const rawOf = (h: Highlight): DraftItem[] => partsOf(h).map((x, i) => ({ id: `it-${i}`, ...x, effects: [] }));
const pieceAt = (pieces: readonly DraftItem[], t: number): DraftItem | undefined => pieces.find((p) => t >= p.start && t < p.end);

/** What somebody does at a kill (at time k). Each works on the raw clip and on one with a buildup, and changes no edge. */
export const WORK: Record<string, (pieces: DraftItem[], k: number) => DraftItem[]> = {
  xray: (pieces, k) => { pieceAt(pieces, k)?.effects.push({ id: 'x-ray', type: 'xray', start: r3(k - 0.6), end: r3(k + 0.5), strength: 1, look: 'steady' }); return pieces; },
  slow: (pieces, k) => {
    const p = pieceAt(pieces, k); if (!p) return pieces;
    const own = ([[k - 0.4, 1], [k - 0.3, 0.5], [k + 0.3, 0.5], [k + 0.4, 1]] as const).map(([t, speed], i) => ({ id: `slow-${i}`, time: r3(t), speed, easeIn: 0, easeOut: 0 }));
    p.speed = { keepLength: false, ...p.speed, points: [...p.speed?.points ?? [], ...own].sort((a, b) => a.time - b.time) };
    return pieces;
  },
  marker: (pieces, k) => { const p = pieceAt(pieces, k); if (p) p.markers = [...p.markers ?? [], { id: 'mark', time: r3(k + 0.2) }]; return pieces; },
  zoom: (pieces, k) => { pieceAt(pieces, k)?.effects.push({ id: 'zoom', type: 'fov', start: r3(k - 0.5), end: r3(k + 0.4), keys: [{ id: 'z-1', time: r3(k - 0.5), fov: 90, ease: 'smooth' }, { id: 'z-2', time: r3(k + 0.4), fov: 50, ease: 'smooth' }] } as never); return pieces; },
  hud: (pieces) => { for (const p of pieces) p.effects.push({ id: `hud-${p.start}`, type: 'hud', start: p.start, end: p.end, hud: false, killFeed: true, crosshair: false } as never); return pieces; },
  split: (pieces, k) => pieces.flatMap((p) => (k + 0.45 > p.start + 0.2 && k + 0.45 < p.end - 0.2 ? cutOut(p, { start: r3(k + 0.45), end: r3(k + 0.45) }).map((x, i) => (i ? { ...x, id: 'split' } : x)) : [p])),
};

/** What is seen of the clip: at every moment whether it is shown, how fast, from where and with what, and the pauses and markers. */
export function seenOf(pieces: readonly DraftItem[], hud = true): { at: Map<number, string>; pauses: string; marks: string } {
  const at = new Map<number, string>();
  for (const p of pieces) for (let i = Math.ceil(p.start * 20 - 1e-6); i / 20 < p.end - 1e-6; i++) {
    const t = i / 20, on = p.effects.filter((e) => t >= e.start && t < e.end);
    at.set(i, [speedAt(p.speed, t).toFixed(3), ...on.map((e) => (e.type === 'camera' ? `${e.mode} ${e.start}-${e.end}` : e.type === 'alive' ? `faces since ${e.start}` : e.type)).filter((x) => hud || x !== 'hud').sort()].join(', '));
  }
  const pauses = pieces.flatMap((p) => holdsIn(p.speed?.holds, p.start, p.end).map((x) => `${x.time} ${x.seconds} ${x.card?.kind} ${!!x.hideHud}`)).sort().join('; ');
  return { at, pauses, marks: pieces.flatMap((p) => p.markers?.map((m) => m.time) ?? []).sort().join() };
}

/** The first thing that is not the same in two clips, or null. */
export function firstDifference(a: readonly DraftItem[], b: readonly DraftItem[], hud = true): string | null {
  const x = seenOf(a, hud), y = seenOf(b, hud);
  for (const i of [...new Set([...x.at.keys(), ...y.at.keys()])].sort((p, q) => p - q)) if (x.at.get(i) !== y.at.get(i)) return `at ${i / 20}: ${x.at.get(i) ?? 'not shown'} | ${y.at.get(i) ?? 'not shown'}`;
  return x.pauses !== y.pauses ? `pauses: ${x.pauses} | ${y.pauses}` : x.marks !== y.marks ? `markers: ${x.marks} | ${y.marks}` : null;
}

// ---------------------------------------------------------------- work at random places

/** Somebody works in the clip: one thing at a random place, with a name to find it by. Returns the pieces, or null when there was no room for it. */
export function doSomething(pieces: DraftItem[], rnd: (n: number) => number, name: string): DraftItem[] | null {
  const i = rnd(pieces.length), p = pieces[i], t = r3(p.start + 0.3 + (rnd(1000) / 1000) * (p.end - p.start - 1.6));
  if (p.end - p.start < 3) return null;
  switch (rnd(9)) {
    case 0: p.effects.push({ id: name, type: 'xray', start: t, end: r3(t + 0.7), strength: 1, look: 'steady' }); return pieces;
    case 1: if (p.effects.some((e) => e.type === 'camera' && e.start < t + 1 && e.end > t)) return null; p.effects.push({ id: name, type: 'camera', mode: 'orbit', slot: 1, start: t, end: r3(t + 1) }); return pieces;
    case 2: p.markers = [...p.markers ?? [], { id: name, time: t }]; return pieces;
    case 3: { const line = p.speed ?? { points: [], keepLength: false }; if (Math.abs(speedAt(line, t) - 1) > 1e-6 || line.points.some((q) => q.time > t - 0.1 && q.time < t + 1.1) || Math.abs(speedAt(line, t + 1) - 1) > 1e-6) return null; slowStretch(line, t, r3(t + 1)); p.speed = line; return pieces; }
    case 4: { const line = p.speed ?? { points: [], keepLength: false }, x = addHold(line, t, p); if (x.card) return null; x.id = name; p.speed = line; return pieces; }
    case 5: p.start = r3(p.start + 0.2 + rnd(900) / 1000); return pieces;
    case 6: p.end = r3(p.end - 0.2 - rnd(900) / 1000); return pieces;
    case 7: { const [a, b] = cutOut(p, { start: t, end: t }); return [...pieces.slice(0, i), a, { ...b, id: `${name}-half` }, ...pieces.slice(i + 1)]; }
    default: return pieces.length > 1 && !p.markers?.length && !p.speed?.holds?.some((x) => !x.card) && !p.effects.some((e) => e.id.startsWith('own')) ? pieces.filter((x) => x !== p) : null;
  }
}

/** What is wrong with these pieces as they are, or null. */
export function faultIn(pieces: readonly DraftItem[]): string | null {
  for (const p of pieces) {
    if (!(p.end - p.start >= 0.099)) return `a piece of ${p.end - p.start} s at ${p.start}`;
    const bad = p.effects.find((e) => !(e.end > e.start)); if (bad) return `${bad.type} from ${bad.start} to ${bad.end}`;
    const points = p.speed?.points ?? []; if (points.some((q, i) => i && q.time < points[i - 1].time)) return 'the speed line is out of order';
    const cameras = p.effects.filter((e) => e.type === 'camera').sort((a, b) => a.start - b.start); if (cameras.some((e, i) => i && e.start < cameras[i - 1].end - 0.002)) return `two cameras at once at ${p.start}`;
  }
  const sorted = [...pieces].sort((a, b) => a.start - b.start), over = sorted.find((p, i) => i && p.start < sorted[i - 1].end - 1e-6);
  return over ? `two pieces at once at ${over.start}` : null;
}
