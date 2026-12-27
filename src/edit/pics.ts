// The small pictures of the Edit screen's side panel: what each camera choice shows at a moment of
// the clip, drawn by the same engine as the movie, and the symbols of keys and transitions.
import type { StudioApp } from '../app/app.ts';
import { createJobSource } from '../clips/compositor.ts';
import { MOVE_DEFAULTS } from '../clips/moves.ts';
import { cameraBehind, cloneEffect, jobForClip } from '../highlights/edit.ts';
import type { CameraMode, EffectOf, Highlight, HighlightEffect, StitchTransition } from '../highlights/types.ts';

export const PIC_W = 176;
export const PIC_H = 99;

/** One picture: a camera choice at a demo time. `effect` is the clip's own camera effect there, when
 *  it is of that kind: the picture then has its settings. `real`: exactly what the movie shows there. */
export interface PicOf { clip: Highlight; time: number; mode: CameraMode; slot: number; effect: EffectOf<'camera'> | null; real?: boolean }

export class CameraPics {
  private app: StudioApp;
  private cache = new Map<string, string>();
  private waiting = new Map<string, { of: PicOf; img: HTMLImageElement[] }>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  busy: () => boolean = () => false;

  constructor(app: StudioApp) {
    this.app = app;
    app.on('timeline', () => { this.cache.clear(); this.waiting.clear(); });
  }

  show(of: PicOf, img: HTMLImageElement): void {
    const key = JSON.stringify([of.clip.id, of.time.toFixed(2), of.mode, of.slot, of.effect?.move ?? null, of.effect?.mode === 'path' ? of.effect.keys : null, of.real ? [of.effect?.start, of.effect?.end] : 0]);
    const url = this.cache.get(key);
    if (url) { img.src = url; return; }
    const w = this.waiting.get(key);
    if (w) w.img.push(img); else this.waiting.set(key, { of, img: [img] });
    this.schedule(60);
  }

  private schedule(ms: number): void {
    this.timer ??= setTimeout(() => { this.timer = null; this.next(); }, ms);
  }

  private next(): void {
    if (!this.waiting.size || !this.app.timeline) return;
    if (this.busy() || this.app.exporting() || this.app.viewer.lost || this.app.state.playing) { this.schedule(400); return; }
    for (const [key, w] of this.waiting) {
      w.img = w.img.filter((i) => i.isConnected);
      if (!w.img.length) this.waiting.delete(key);
    }
    const first = this.waiting.entries().next();
    if (first.done) return;
    const [key, w] = first.value;
    this.waiting.delete(key);
    try {
      const url = this.render(w.of), { viewer } = this.app;
      // (the graphics card restarted, and the page may not have heard of it yet: this one is black. Once more, later)
      if (viewer.lost || viewer.answers?.() === false) this.waiting.set(key, w);
      else if (url) {
        this.cache.set(key, url);
        for (const i of w.img) i.src = url;
      }
    } catch (err) { console.warn('[edit] camera picture failed', err); }
    this.schedule(30);
  }

  private render(of: PicOf): string | null {
    const tl = this.app.timeline;
    if (!tl) return null;
    const { clip, mode, slot } = of;
    const t = of.real ? of.time : Math.min(clip.end - 0.06, Math.max(clip.start + 0.06, of.time));
    const base = { id: 'pic', start: t - 1, end: t + 1, type: 'camera' as const, mode, slot };
    let camera: EffectOf<'camera'>;
    if (of.real && of.effect) camera = cloneEffect(of.effect);
    else if (mode === 'path') {
      camera = of.effect?.keys?.length ? { ...of.effect }
        : { ...base, keys: [{ id: 'k', time: t, ...this.above(slot, t), fov: 90 }] };
    } else if (mode === 'orbit') {
      // (two thirds of the way round: beside the player, where an orbit is not a follow camera)
      camera = { ...base, start: t - 1, end: t + 0.6, move: { ...MOVE_DEFAULTS.orbit, ...of.effect?.move } };
    } else if (mode === 'follow') camera = { ...base, move: { ...MOVE_DEFAULTS.follow, ...of.effect?.move } };
    else camera = base;
    const effects: HighlightEffect[] = [camera, { id: 'hud', start: t - 1, end: t + 1, type: 'hud', hud: false, killFeed: false, crosshair: mode === 'pov' || mode === 'victim' }];
    const raw: Highlight = { ...clip, start: t - 0.05, end: t + 0.05 };
    const src = createJobSource(jobForClip(raw, [{ start: raw.start, end: raw.end, effects }], { width: PIC_W, height: PIC_H, fps: 30, crf: 23 }, ''), this.app, { pixelRatio: 1 });
    try {
      const c = document.createElement('canvas');
      c.width = PIC_W;
      c.height = PIC_H;
      const g = c.getContext('2d');
      if (!g) return null;
      src.draw(g, PIC_W, PIC_H, 0.05);
      if (mode === 'path' && !of.real) drawPath(g);
      return c.toDataURL('image/jpeg', 0.88);
    } finally { src.dispose(); }
  }

  /** A camera up behind a player, looking down at them: the picture under the drawn path. */
  private above(slot: number, t: number): { origin: [number, number, number]; angles: [number, number, number] } {
    const { origin, angles } = cameraBehind(this.app.timeline!, slot, t);
    return { origin: [origin[0], origin[1], origin[2] + 30], angles: [angles[0] + 10, angles[1], 0] };
  }
}

/** A flight over the picture: the line of a camera path with its keys. */
function drawPath(g: CanvasRenderingContext2D): void {
  g.fillStyle = 'rgba(20,24,16,0.45)';
  g.fillRect(0, 0, PIC_W, PIC_H);
  const at = (u: number): [number, number] => [18 + u * 140, 74 - Math.sin(u * 2.6) * 46 - u * 6];
  g.lineWidth = 3;
  g.strokeStyle = 'rgb(255,176,0)';
  g.beginPath();
  for (let i = 0; i <= 40; i++) { const [x, y] = at(i / 40); if (i) g.lineTo(x, y); else g.moveTo(x, y); }
  g.stroke();
  for (const u of [0, 0.36, 0.72, 1]) {
    const [x, y] = at(u), r = 9;
    g.beginPath();
    g.moveTo(x, y - r); g.lineTo(x + r, y); g.lineTo(x, y + r); g.lineTo(x - r, y);
    g.closePath();
    g.fillStyle = 'rgb(255,255,255)';
    g.strokeStyle = 'rgb(31,31,31)';
    g.lineWidth = 2;
    g.fill();
    g.stroke();
  }
}

const NS = 'http://www.w3.org/2000/svg';

/** A drawn symbol in the colour of the text around it. */
export function symbol(d: string, w: number, h: number, fill = true): SVGSVGElement {
  const s = document.createElementNS(NS, 'svg');
  s.setAttribute('width', String(w));
  s.setAttribute('height', String(h));
  s.setAttribute('viewBox', `0 0 ${w} ${h}`);
  s.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(NS, 'path');
  p.setAttribute('d', d);
  p.setAttribute('fill-rule', 'evenodd');
  p.setAttribute('fill', fill ? 'currentColor' : 'none');
  if (!fill) { p.setAttribute('stroke', 'currentColor'); p.setAttribute('stroke-width', '1.4'); }
  s.append(p);
  return s;
}

export const arrowLeft = (): SVGSVGElement => symbol('M7 1v10L1 6z', 8, 12);
export const arrowRight = (): SVGSVGElement => symbol('M1 1v10l6-5z', 8, 12);
/** The camera goes on without a cut. */
export const flightSymbol = (): SVGSVGElement => symbol('M1 5h6V2l5 4.5L7 11V8H1z', 13, 13);
/** Once more. */
export const loopSymbol = (): SVGSVGElement => symbol('M6 2.2V0l4 3.2-4 3.2V4.2a2.9 2.9 0 1 0 2.9 2.9h2A4.9 4.9 0 1 1 6 2.2z', 12, 12);
export const diamond = (lit: boolean): SVGSVGElement => symbol('M7 1.2 12.8 7 7 12.8 1.2 7z', 14, 14, lit);

/** How two clips meet, on 24 x 16: the one going out at the left, the one coming in at the right. */
export function joinSymbol(t: StitchTransition): SVGSVGElement {
  switch (t) {
    case 'cut': return symbol('M1 2h9v12H1zM14 2h9v12h-9z', 24, 16);
    case 'fade': return symbol('M1 2h10l-10 12zM23 14H13L23 2zM12.5 3.6 21 14H3z', 24, 16);
    // (an empty frame between the two: black)
    case 'dip_black': return symbol('M1 2h5v12H1zM18 2h5v12h-5zM8 2h8v12H8zM9.4 3.4v9.2h5.2V3.4z', 24, 16);
    case 'whip': return symbol('M1 3h14v2H1zM6 7h16v2H6zM2 11h13v2H2z', 24, 16);
    case 'zoom': return symbol('M1 2h7v2H3v3H1zM23 2h-7v2h5v3h2zM1 14h7v-2H3V9H1zM23 14h-7v-2h5V9h2zM9 6h6v4H9z', 24, 16);
    case 'glitch': return symbol('M1 2h15v3H1zM7 6.5h16v3H7zM3 11h13v3H3z', 24, 16);
  }
}
