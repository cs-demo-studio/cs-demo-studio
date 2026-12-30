// Thumbnail pictures of clips: one raw frame (no effects) at the first kill that can be seen, rendered
// through the same engine as the preview, a few at a time between the main view's frames, and kept
// for as long as the demo is open.
import type { StudioApp } from '../app/app.ts';
import { createJobSource } from '../clips/compositor.ts';
import { clearest, near } from './clearest.ts';
import { jobForClip, partsOf } from './edit.ts';
import type { Highlight } from './types.ts';

export const THUMB_W = 320;
export const THUMB_H = 180;

export class Thumbs {
  private app: StudioApp;
  private cache = new Map<string, string>();
  private waiting = new Map<string, { h: Highlight; img: HTMLImageElement[] }>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  /** Thumbnails are off while an export runs (it needs the viewer). */
  busy: () => boolean = () => false;

  constructor(app: StudioApp) {
    this.app = app;
    app.on('timeline', () => { this.cache.clear(); this.waiting.clear(); });
  }

  /** The moment the thumbnail shows: a beat before the first kill, else the middle. While a flashbang covers that, a beat
   *  before the next kill that can be seen, or the nearest moment that is in the clip. */
  private momentOf(h: Highlight): number {
    const { viewer, state } = this.app, last = Math.max(h.start, h.end - 0.05), parts = partsOf(h);
    const kills = h.kills.filter((k) => k.time >= h.start && k.time <= h.end).map((k) => Math.min(last, Math.max(h.start, k.time - 0.15)));
    if (!kills.length) kills.push(Math.min(last, (h.start + h.end) / 2));
    return clearest([...kills, ...near(kills[0], h.start, last).filter((t) => parts.some((p) => t >= p.start && t < p.end))], (t) => viewer.covered?.(h.slot, t, state.showWhiteout) ?? 0);
  }

  private keyOf(h: Highlight): string {
    return `${h.id}@${this.momentOf(h).toFixed(2)}`;
  }

  /** Fill `img` with the highlight's picture now or as soon as it is drawn. */
  show(h: Highlight, img: HTMLImageElement): void {
    const key = this.keyOf(h);
    const url = this.cache.get(key);
    if (url) { img.src = url; return; }
    const w = this.waiting.get(key);
    if (w) w.img.push(img); else this.waiting.set(key, { h, img: [img] });
    this.schedule(30);
  }

  private schedule(ms: number): void {
    if (this.timer) return;
    this.timer = setTimeout(() => { this.timer = null; this.next(); }, ms);
  }

  private next(): void {
    if (!this.waiting.size || !this.app.timeline) return;
    // (while the graphics card restarts every picture would come out black)
    if (this.busy() || this.app.exporting() || this.app.viewer.lost) { this.schedule(1000); return; }
    // skip pictures whose card left the panel
    for (const [key, w] of this.waiting) {
      w.img = w.img.filter((i) => i.isConnected);
      if (!w.img.length) this.waiting.delete(key);
    }
    const first = this.waiting.entries().next();
    if (first.done) return;
    const [key, w] = first.value;
    this.waiting.delete(key);
    let url: string | null = null;
    try { url = this.render(w.h); } catch (err) { console.warn('[highlights] thumbnail failed', err); }
    const { viewer } = this.app;
    if (viewer.lost || viewer.answers?.() === false) {
      // The graphics card restarted, and the page may not have heard of it yet: this one is black, and
      // it would stay so for as long as the demo is open. Once more, later.
      this.waiting.set(key, w);
    } else if (url) {
      this.cache.set(key, url);
      for (const i of w.img) i.src = url;
    }
    // gentler while a highlight or the demo plays
    this.schedule(this.app.state.playing ? 250 : 40);
  }

  private render(h: Highlight): string | null {
    const t = this.momentOf(h);
    const raw: Highlight = { ...h, start: Math.max(h.start, t - 0.05), end: Math.min(h.end, t + 0.05) };
    if (!(raw.end > raw.start)) return null;
    const src = createJobSource(jobForClip(raw, null, { width: THUMB_W, height: THUMB_H, fps: 30, crf: 23 }, ''), this.app, { pixelRatio: 1 });
    try {
      const c = document.createElement('canvas');
      c.width = THUMB_W;
      c.height = THUMB_H;
      const g = c.getContext('2d');
      if (!g) return null;
      src.draw(g, THUMB_W, THUMB_H, Math.min(src.duration, 0.05));
      return c.toDataURL('image/jpeg', 0.82);
    } finally {
      src.dispose();
    }
  }
}
