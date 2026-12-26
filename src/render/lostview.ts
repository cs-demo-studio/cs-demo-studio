// The graphics card can take the 3D view away: a driver restart or update, sometimes waking up from
// sleep. Drawing then does nothing and reports nothing, so whoever needs a real picture asks here.
// The browser gives the view back by itself (three.js asks for that and sets its state up again).

/** The part of the 3D context that is asked. */
export interface LostGl {
  isContextLost(): boolean;
  readPixels(x: number, y: number, width: number, height: number, format: number, type: number, pixels: Uint8Array): void;
  readonly RGBA: number;
  readonly UNSIGNED_BYTE: number;
}

export class LostView {
  private gl: LostGl;
  /** Between the two events. The browser's own answer changes a little earlier than the events
   *  come, and three.js can draw again only after the second one. */
  private gone = false;

  /** Make it after the renderer: three.js then hears each event first. `back` runs when the view
   *  is there again, before anybody is told so. */
  constructor(canvas: EventTarget, gl: LostGl, back: () => void = () => {}) {
    this.gl = gl;
    canvas.addEventListener('webglcontextlost', () => { this.gone = true; });
    canvas.addEventListener('webglcontextrestored', () => {
      // (it can be taken away again before this event has come round)
      if (gl.isContextLost()) return;
      try { back(); } catch (err) { console.error('[viewer] the 3D view came back, but not all of it', err); }
      this.gone = false;
    });
  }

  get lost(): boolean { return this.gone || this.gl.isContextLost(); }

  /** Whether the card is there right now, after everything drawn so far. The page is told of a restart
   *  up to some tenths of a second late. Until then nothing says so: only a question that has to be
   *  answered by the card itself, here one pixel of the canvas, stays without an answer. */
  answers(): boolean {
    if (this.lost) return false;
    const { gl } = this, pixel = new Uint8Array(4).fill(1);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
    // (no pixel of a picture is that close to see-through, and an empty canvas is all zeros)
    return pixel[3] !== 1;
  }

  /** Waits until the view can be drawn again: true as soon as it can, false when it is still gone
   *  after `ms`. */
  async restored(ms: number): Promise<boolean> {
    const until = performance.now() + ms;
    while (this.lost) {
      const left = until - performance.now();
      if (left <= 0) return false;
      await new Promise<void>((r) => { setTimeout(r, Math.min(100, left)); });
    }
    return true;
  }
}
