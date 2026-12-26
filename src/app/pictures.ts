// When the view gets a new picture: only when there is something new to see (PictureWatch), and at
// most so many times a second (Pace, "Pictures per second" in Settings). No clock and no page in
// here, so the tests can play every screen.

// ---------------------------------------------------------------- something new

/**
 * Pictures drawn after the last change. The second one is needed: things the game shows for one
 * drawn frame (a muzzle flash) stay as long as the step from the picture before, and only the
 * second picture of a moment is no longer a step away from another one.
 */
const SETTLE = 2;

/**
 * Whether the picture on the screen is still the right one. It compares everything a picture depends
 * on with what it was for the last one, so nobody has to say that something has changed; again() is
 * for what has no value that could be compared.
 */
export class PictureWatch {
  private last: readonly unknown[] = [];
  private left = SETTLE;

  /** `now` is everything the picture depends on, always in the same order. True: draw it. */
  wants(now: readonly unknown[]): boolean {
    const last = this.last;
    if (now.length !== last.length || now.some((v, i) => !Object.is(v, last[i]))) {
      this.last = [...now];
      this.left = SETTLE;
    }
    return this.left > 0;
  }

  /** The picture that wants() asked for was drawn. `more`: it is still being worked on, the next one
   *  will be better (a paused frame with motion blur). */
  drew(more = false): void {
    if (!more) this.left = Math.max(0, this.left - 1);
  }

  /** The picture on the screen may be wrong although nothing in the list has changed. */
  again(): void { this.left = SETTLE; }
}

// ---------------------------------------------------------------- so many a second

/** The choices in Settings; 0 = as fast as the screen. */
export const PICTURE_RATES: readonly number[] = [30, 60, 120, 0];
const DEFAULT_RATE = 60;
const RATE_KEY = 'studio.pictures';

let rate: number | null = null;

/** Pictures a second the view draws at most while something moves; 0 = as fast as the screen. */
export function pictureRate(): number {
  if (rate === null) {
    rate = DEFAULT_RATE;
    try {
      const saved = localStorage.getItem(RATE_KEY);
      if (saved !== null && PICTURE_RATES.includes(Number(saved))) rate = Number(saved);
    } catch { /* storage off */ }
  }
  return rate;
}

/** Set and remember it (on this PC, like the other settings of the view). */
export function setPictureRate(n: number): void {
  if (!PICTURE_RATES.includes(n)) return;
  rate = n;
  try { localStorage.setItem(RATE_KEY, String(n)); } catch { /* storage off */ }
}

/** A screen this much faster than the limit still gets every picture (59.94 and 60 Hz, 61 Hz). */
const SLACK = 0.03;

/** Lets pictures through at most `perSecond` times a second, as evenly as the screen's own steps allow. */
export class Pace {
  /** When the last picture was due, in milliseconds. */
  private due = -Infinity;

  /** `now`: the time the screen shows its next picture (milliseconds, rising). */
  ready(now: number, perSecond: number): boolean {
    if (!(perSecond > 0)) { this.due = now; return true; }
    const step = 1000 / perSecond;
    const late = now - this.due - step;
    if (late < -step * SLACK) return false;
    // Between two pictures of the screen the rest is carried over, so a 144 Hz screen gets 60 and
    // not 48. Near enough to the screen's own step it follows the screen, and after a break it starts
    // from here instead of catching up.
    this.due = late > step * SLACK && late < step ? this.due + step : now;
    return true;
  }
}
