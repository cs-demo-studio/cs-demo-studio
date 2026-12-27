// A canvas that really paints, for tests that look at what a frame shows: rectangles and other
// canvases, moved, scaled, see-through, added and multiplied, with the soft edges a blur gives them.
// Every pixel takes the nearest one of its source, so the same calls always give the same picture.
// And a 3D view that paints another picture for every player, moment and place of the lens.
import type { CameraResult, CameraSpec, RenderOptions, ViewerBlend } from '../src/contract/modules.ts';
import type { Snapshot } from '../src/contract/types.ts';

type Colour = ArrayLike<number>;
const clamp01 = (x: number): number => Math.min(1, Math.max(0, x));

/** '#000', '#fff', 'rgb(r, g, b)', 'rgba(r, g, b, a)' as red, green, blue and alpha, 0 to 1. */
function colourOf(css: string): Colour {
  if (css[0] === '#') return [...[...css.slice(1)].map((c) => parseInt(c, 16) / 15), 1];
  const n = css.slice(css.indexOf('(') + 1).split(',').map(parseFloat);
  const a = n[3] ?? 1;
  return [(n[0] / 255) * a, (n[1] / 255) * a, (n[2] / 255) * a, a];
}

class PaintContext {
  globalAlpha = 1;
  globalCompositeOperation = 'source-over';
  filter = 'none';
  fillStyle = '#000';
  private canvas: PaintCanvas;
  private scale: [number, number] = [1, 1];
  private move: [number, number] = [0, 0];
  constructor(canvas: PaintCanvas) { this.canvas = canvas; }
  setTransform(a: number, _b: number, _c: number, d: number, e: number, f: number) { this.scale = [a, d]; this.move = [e, f]; }
  isContextLost() { return this.canvas.lost; }
  save() {} restore() {} fillText() {}
  fillRect(x: number, y: number, w: number, h: number) { const c = colourOf(this.fillStyle); this.paint(x, y, w, h, () => c); }
  drawImage(src: PaintCanvas, ...n: number[]) {
    const [sx, sy, sw, sh, dx, dy, dw, dh] = n.length === 8 ? n : [0, 0, src.width, src.height, n[0], n[1], n[2] ?? src.width, n[3] ?? src.height];
    const near = (v: number, size: number) => Math.min(size - 1, Math.max(0, Math.floor(v)));
    this.paint(dx, dy, dw, dh, (u, v) => { const i = (near(sy + v * sh, src.height) * src.width + near(sx + u * sw, src.width)) * 4; return src.pixels.subarray(i, i + 4); });
  }
  private paint(x: number, y: number, w: number, h: number, colour: (u: number, v: number) => Colour) {
    const { pixels, width, height } = this.canvas, [a, d] = this.scale, [e, f] = this.move;
    // (a straight ramp where the browser has a bell curve)
    const soft = this.filter === 'none' ? 0 : 2.5 * parseFloat(this.filter.slice(5));
    const cover = (from: number, size: number, k: number) => (soft ? clamp01((Math.min(from, size - from) * k) / (2 * soft) + 0.5) : from >= 0 && from < size ? 1 : 0);
    for (let Y = 0; Y < height; Y++) {
      const v = (Y + 0.5 - f) / d - y, down = cover(v, h, d);
      if (!down) continue;
      for (let X = 0; X < width; X++) {
        const u = (X + 0.5 - e) / a - x, k = down * cover(u, w, a) * this.globalAlpha;
        if (!k) continue;
        const s = colour(clamp01(u / w), clamp01(v / h)), i = (Y * width + X) * 4, sa = s[3] * k, da = pixels[i + 3];
        for (let c = 0; c < 4; c++) {
          const from = s[c] * k, to = pixels[i + c];
          pixels[i + c] = this.globalCompositeOperation === 'lighter' ? Math.min(1, from + to)
            : this.globalCompositeOperation === 'multiply' && c < 3 ? from * to + from * (1 - da) + to * (1 - sa) : from + to * (1 - sa);
        }
      }
    }
  }
}

export class PaintCanvas extends EventTarget {
  /** Red, green, blue and alpha of every pixel, 0 to 1 (the colours are already times alpha). */
  pixels = new Float64Array(0);
  /** The browser has emptied it and it cannot be drawn on yet. */
  lost = false;
  private w: number;
  private h: number;
  private ctx = new PaintContext(this);
  constructor(w = 300, h = 150) { super(); this.w = w; this.h = h; this.empty(); }
  get width() { return this.w; }
  set width(v: number) { this.w = v; this.empty(); }
  get height() { return this.h; }
  set height(v: number) { this.h = v; this.empty(); }
  empty() { this.pixels = new Float64Array(this.w * this.h * 4); }
  getContext() { return this.ctx; }
}

/** How far two pictures of one size are apart at most (0 to 1). */
export function apart(a: Float64Array, b: Float64Array): number {
  let most = a.length === b.length ? 0 : 1;
  for (let i = 0; i < a.length; i++) most = Math.max(most, Math.abs(a[i] - b[i]));
  return most;
}

export class PaintViewer {
  readonly canvas = new PaintCanvas();
  changes = 0;
  contents = 0;
  lost = false;
  /** The graphics card is gone, and nobody has been told yet: everything drawn is black. */
  dead = false;
  /** A model that is there, or still on its way: it covers the lower half of the picture. */
  model = true;
  /** One plain colour instead of a picture, or one for each column of it. */
  plain: Colour | ((x: number) => Colour) | null = null;
  /** Pictures drawn, and what each one costs (called for every one). */
  pictures = 0;
  cost: () => void = () => {};
  answers() { return !this.lost && !this.dead; }
  async restored() { return !this.lost; }
  setMap() {}
  async setTimeline() {}
  setSize(w: number, h: number, pr = 1) { this.changes++; this.canvas.width = Math.round(w * pr); this.canvas.height = Math.round(h * pr); this.sums.epoch++; }
  render(snap: Snapshot, camera: CameraSpec, opts: RenderOptions): CameraResult {
    this.changes++;
    this.pictures++;
    this.cost();
    const { pixels, width: w, height: h } = this.canvas, who = camera.mode === 'free' ? 0 : camera.slot, t = snap.time;
    const part = (x: number) => x - Math.floor(x);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const c = (typeof this.plain === 'function' ? this.plain(x) : this.plain) ?? [part((x / w) * 2 + who * 0.37 + t * 0.9 + (opts.lens?.x ?? 0) * 0.1), part(y / h + t * 1.3), this.model && y * 2 > h ? 0.9 : 0.2, 1];
        for (let k = 0; k < 4; k++) pixels[(y * w + x) * 4 + k] = this.answers() ? c[k] : k === 3 ? 1 : 0;
      }
    }
    return { origin: [0, 0, 0], angles: [0, 0, 0], fovY: 74, slot: who || null, present: true };
  }
  private sums = { epoch: 0, slots: [0, 1].map(() => ({ sum: new Float64Array(0), n: 0 })) };
  readonly blend: ViewerBlend = ((view: PaintViewer) => ({
    get epoch() { return view.sums.epoch; },
    begin(slot: number) { view.sums.slots[slot] = { sum: new Float64Array(view.canvas.pixels.length), n: 0 }; },
    add(slot: number, snap: Snapshot, camera: CameraSpec, opts: RenderOptions) {
      const r = view.render(snap, camera, opts), s = view.sums.slots[slot];
      view.canvas.pixels.forEach((v, i) => { s.sum[i] += v; });
      s.n++;
      return r;
    },
    count: (slot: number) => view.sums.slots[slot].n,
    show(slot: number) { view.changes++; const s = view.sums.slots[slot]; s.sum.forEach((v, i) => { view.canvas.pixels[i] = v / s.n; }); },
  }))(this);
  project() { return null; }
  dispose() {}
}
