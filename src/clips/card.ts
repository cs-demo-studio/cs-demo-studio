// The graphics card during an export. A driver restart, a driver update or a wake-up can take it away at
// any moment, and drawing then does nothing and reports nothing: the pictures are black.
//
// What happens when the graphics process is started again (measured on Windows 10, Chromium 156):
//   - the page hears of it a moment late, after it has drawn a few more pictures into nothing. So a
//     picture is good only when the card itself has said that it is done with it (mark, passed) and the
//     view is still there after that;
//   - every video and sound encoder that was running is done for (`restarted`). The graphics card's own
//     encoder says so. The processor's says so too, or never answers again. In the first moments of a video
//     it does neither: about half a second later it gives back the pictures it had been given, all of them
//     black (./pictures.ts sees to that);
//   - the 2D canvases come back after half a second and the 3D view after a whole one, all of them empty.
// When only the 3D view was taken away the encoders go on.
import type { ViewerApi, ViewerBlend } from '../contract/modules.ts';
import { pause, Patience, timed, untilAborted } from './wait.ts';

/** How long an export waits for the graphics card to come back (time the PC was awake). */
const BACK_MS = 20_000;
/** How much longer the canvases may take, and a moment for the parts of the page that paint theirs again. */
const CANVAS_MS = 5_000, SETTLE_MS = 200;
/** An encoder, or the card itself when it is asked, can tell of a loss a moment before the page hears of it. */
export const NEWS_MS = 1_000;

export const CARD_GONE_MESSAGE = 'The graphics card stopped working during the export. The video was not made. Try again; if it happens again, a driver update may help.';
/** It was away before the export began (after the third restart within an hour Chromium does without it), or
 *  there has been no 3D view since the page was loaded. */
export const CARD_AWAY_MESSAGE = 'The graphics card does not answer, so the video cannot be made. Close the program and open it again; if that does not help, a driver update may.';

/** The view went away while a picture was made: the picture is worth nothing. */
export class CardLost extends Error {
  constructor() { super(CARD_GONE_MESSAGE); }
}

export interface CardOptions {
  /** More canvases an export draws on: true while one of them cannot be drawn on. */
  flat?: () => boolean;
  backMs?: number;
}

export class Card {
  /** The viewer for the pictures of an export: every drawing call looks before and after whether the
   *  view is there, and throws CardLost when it is not. */
  readonly viewer: ViewerApi;
  /** The graphics process itself was started again: no encoder from before then is of any use. */
  restarted = false;
  private real: ViewerApi;
  private flat: () => boolean;
  private backMs: number;
  private away = false;
  /** It was there at some moment of this export. */
  private seen = false;
  private listening = new AbortController();
  private gl: WebGL2RenderingContext | null | undefined;

  /** `canvas`: the one the finished pictures are on. */
  constructor(viewer: ViewerApi, canvas: HTMLCanvasElement, opts: CardOptions = {}) {
    this.real = viewer;
    this.flat = opts.flat ?? (() => false);
    this.backMs = opts.backMs ?? BACK_MS;
    this.viewer = watched(viewer);
    // it may be gone and back again while the export waits for something else
    const { signal } = this.listening;
    viewer.canvas.addEventListener?.('webglcontextlost', () => { this.away = true; }, { signal });
    canvas.addEventListener?.('contextlost', () => { this.away = this.restarted = true; }, { signal });
  }

  /** It is away, or was since the last back(): what is not finished has to be made again. */
  get gone(): boolean {
    if (this.flat()) this.away = this.restarted = true;
    if (this.real.lost) this.away = true;
    if (!this.away) this.seen = true;
    return this.away;
  }

  /** Whether it goes away within `ms`. */
  async goes(ms: number): Promise<boolean> {
    for (let t = 0; t < ms && !this.gone; t += 25) await pause(25);
    return this.gone;
  }

  /** Waits until pictures can be drawn again. Throws the sentence for the person when they cannot. */
  async back(signal: AbortSignal | undefined): Promise<void> {
    const never = (): Error => new Error(this.seen ? CARD_GONE_MESSAGE : CARD_AWAY_MESSAGE);
    let left = this.backMs;
    const all = new Patience(this.backMs + CANVAS_MS);
    while (this.gone) {
      if (this.real.lost) {
        const { value: there, awake, clock } = await timed(untilAborted(this.real.restored(left), signal));
        left -= awake;
        // (when the PC slept meanwhile, the time was up before anything could have come back)
        if (!there && (clock - awake < 1_000 || left <= 0)) throw never();
      }
      // the canvases of the page have their own time, and when they are there other parts paint theirs again
      const flat = this.flat();
      await untilAborted(pause(flat ? 50 : SETTLE_MS), signal);
      if (!flat && !this.real.lost && !this.flat()) this.away = false;
      else if (all.over(0)) throw never();
    }
  }

  /** A mark behind everything that was drawn so far; null where the card cannot make one. */
  mark(): WebGLSync | null {
    try {
      this.gl ??= this.real.canvas.getContext('webgl2');
      const mark = this.gl?.fenceSync?.(this.gl.SYNC_GPU_COMMANDS_COMPLETE, 0) ?? null;
      if (mark) this.gl!.flush();
      return mark;
    } catch { return null; }
  }

  /** The card is done with everything before the mark. It may have gone away right after that, so ask a turn
   *  later whether it is still there. */
  passed(mark: WebGLSync | null): boolean {
    if (!mark) return true;
    const gl = this.gl!;
    if (gl.getSyncParameter(mark, gl.SYNC_STATUS) !== gl.SIGNALED) return false;
    gl.deleteSync(mark);
    return true;
  }

  /** Asks the card itself, which takes half a millisecond, but knows of a loss before the page does: what was
   *  taken from the card before a yes is good. (A no without any news after it is not believed.) */
  async answers(): Promise<boolean> {
    return (!this.gone && this.real.answers?.() !== false) || !(await this.goes(NEWS_MS));
  }

  dispose(): void { this.listening.abort(); }
}

function watched(v: ViewerApi): ViewerApi {
  const draw = <T>(work: () => T): T => {
    if (v.lost) throw new CardLost();
    const r = work();
    if (v.lost) throw new CardLost();
    return r;
  };
  const blend = (b: ViewerBlend): ViewerBlend => ({
    get epoch() { return b.epoch; },
    begin: (slot) => draw(() => b.begin(slot)),
    add: (slot, snap, camera, opts) => draw(() => b.add(slot, snap, camera, opts)),
    count: (slot) => b.count(slot),
    show: (slot) => draw(() => b.show(slot)),
  });
  return {
    get canvas() { return v.canvas; },
    get blend() { return v.blend ? blend(v.blend) : v.blend; },
    get lost() { return v.lost; },
    get contents() { return v.contents; },
    render: (snap, camera, opts) => draw(() => v.render(snap, camera, opts)),
    setSize: (width, height, pixelRatio) => v.setSize(width, height, pixelRatio),
    setMap: (map) => v.setMap(map),
    setTimeline: (tl) => v.setTimeline(tl),
    project: (point) => v.project(point),
    restored: (ms) => v.restored(ms),
    dispose: () => v.dispose(),
  };
}
