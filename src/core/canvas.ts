// Canvases that are painted once and kept: HUD sprites, timelines, the scope's rings.
//
// When the graphics card restarts (a driver update, sometimes waking up from sleep) every canvas of
// the page comes back empty. The browser says so with a "contextrestored" event at the canvas and
// leaves the rest to the page, so whoever keeps a painted canvas has to paint it again.

const watchers = new Set<() => void>();

/** Calls `cb` after a kept canvas has been painted again: pictures made from it are out of date. */
export function onCanvasBack(cb: () => void): () => void {
  watchers.add(cb);
  return () => { watchers.delete(cb); };
}

/** Calls `paint` whenever the browser had to empty this canvas. */
export function paintAgain(canvas: HTMLCanvasElement, paint: () => void): void {
  // (the stand-ins for a canvas in the tests have no events)
  canvas.addEventListener?.('contextrestored', () => {
    paint();
    for (const cb of [...watchers]) cb();
  });
}

/** A canvas with what `paint` puts on it, also after the graphics card restarted. Null when the
 *  browser gives no 2D canvas. */
export function keptCanvas(width: number, height: number, paint: (g: CanvasRenderingContext2D) => void): HTMLCanvasElement | null {
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  const g = c.getContext('2d');
  if (!g) return null;
  paint(g);
  paintAgain(c, () => paint(g));
  return c;
}
