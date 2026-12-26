// When the view gets a new picture: only when there is something new to see (PictureWatch), and about
// so many times a second (Pace, "Pictures per second" in Settings). No clock and no page in here, so the
// tests can play every screen.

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

/** About how many pictures a second the view draws while something moves; 0 = as fast as the screen. */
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

/** A picture stands for a whole number of the screen's own steps, always the same one: two and then three jerk.
 *  It is the number that comes closest to the limit, and when two are about as close the smaller one. So at
 *  60 a screen of 75 or 90 Hz shows every picture, 100 and 144 Hz every second one, 165 Hz every third. */
const FASTER = 0.55;
/** Another number has to be closer by this much before it takes the place of the one in use. */
const STAY = 0.03;
/** The last calls tell how long the screen's own step is. */
const CALLS = 24;
/** So many milliseconds without a call say nothing about it. */
const BREAK = 100;

/** Lets about `perSecond` pictures a second through, evenly. It has to be asked whenever the screen can show
 *  a new one. */
export class Pace {
  private asked = -Infinity;
  /** Milliseconds between the last calls. */
  private gaps: number[] = [];
  /** Steps of the screen since the last picture, and from one picture to the next. */
  private passed = 0;
  private every = 1;

  /** `now`: the time the screen shows its next picture (milliseconds, rising). */
  ready(now: number, perSecond: number): boolean {
    const gap = now - this.asked;
    this.asked = now;
    const goesOn = gap > 0 && gap <= BREAK;
    if (goesOn && this.gaps.push(gap) > CALLS) this.gaps.shift();
    if (!(perSecond > 0) || !goesOn) { this.passed = 0; return true; }

    // A page that was busy has missed some of the screen's moments, so a call may be several steps after the
    // one before. One of the shorter ones is a single step, and all of them together tell it exactly.
    const single = [...this.gaps].sort((a, b) => a - b)[this.gaps.length >> 2];
    const steps = (ms: number, step: number): number => Math.max(1, Math.round(ms / step));
    const step = this.gaps.reduce((sum, g) => sum + g, 0) / this.gaps.reduce((n, g) => n + steps(g, single), 0);
    this.passed += steps(gap, step);
    const wanted = 1000 / perSecond / step;
    if (wanted - this.every > FASTER + STAY || this.every - wanted > 1 - FASTER + STAY) this.every = Math.max(1, Math.ceil(wanted - FASTER));
    if (this.passed < this.every) return false;
    this.passed = 0;
    return true;
  }
}
