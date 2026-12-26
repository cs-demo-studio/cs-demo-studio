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

/** A picture that comes early or late moves the next one along by this share of it. So the limit goes
 *  with a screen that runs a little beside it: at 60, screens of 59.94, 60.05 and 61 Hz show every
 *  picture and one of 119.88 Hz every second one. */
const FOLLOW = 0.1;
/** The screen's own step is evened out by this share of every call: single ones come early or late. */
const EVEN = 0.1;
/** After so many milliseconds without a call the screen's own step is found out anew. */
const BREAK = 100;

/**
 * Lets pictures through at most `perSecond` times a second, as evenly as the screen's own steps allow:
 * of the moments at which the screen can show a picture it takes the one nearest to when the next is
 * due. It has to be asked at every one of them.
 */
export class Pace {
  /** When the last picture was due, in milliseconds. */
  private due = -Infinity;
  /** The last call, and milliseconds between two of them (0: not known yet). */
  private asked = -Infinity;
  private own = 0;

  /** `now`: the time the screen shows its next picture (milliseconds, rising). */
  ready(now: number, perSecond: number): boolean {
    const since = now - this.asked;
    this.asked = now;
    this.own = since > BREAK ? 0 : this.own ? this.own + (since - this.own) * EVEN : since;
    if (!(perSecond > 0)) { this.due = now; return true; }
    const step = 1000 / perSecond, late = now - this.due - step;
    if (late < -this.own / 2) return false;
    // What is left over is carried on, so a 144 Hz screen gets 60 and not 48. After a break it starts
    // from here instead of catching up.
    this.due = late < step ? this.due + step + late * FOLLOW : now;
    return true;
  }
}
