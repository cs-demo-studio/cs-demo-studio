// An error line of the view ("The HUD failed to draw: ..."). It shows from the first failure until the
// thing has worked for a second, so what one odd moment of a damaged demo did can be read and then
// goes away. While the picture on the screen is the one that failed, it stays.

/** Seconds without a failure after which the line goes away. */
const GONE_AFTER = 1;

export class ErrorLine {
  private put: (text: string | null) => void;
  private text: string | null = null;
  private failing = false;
  private good = 0;

  /** `put` shows the line, or with null takes it away. */
  constructor(put: (text: string | null) => void) { this.put = put; }

  failed(text: string): void {
    this.failing = true;
    this.good = 0;
    if (text === this.text) return;
    this.text = text;
    this.put(text);
  }

  worked(): void { this.failing = false; }

  /** `dt` seconds went by. */
  pass(dt: number): void {
    if (this.text === null || this.failing) return;
    this.good += dt;
    if (this.good >= GONE_AFTER) this.reset();
  }

  /** Take the line away at once (another demo). */
  reset(): void {
    this.failing = false;
    this.good = 0;
    if (this.text === null) return;
    this.text = null;
    this.put(null);
  }
}
