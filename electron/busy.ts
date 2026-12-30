// A video or the render queue is being made, or a clip is being shared: Windows stays awake (the screen
// may turn off), the taskbar button shows how far it is, and closing asks first. The page says so with
// window.kzds.setBusy; electron/main.ts gives the parts.

export interface Busy {
  what: 'export' | 'queue' | 'share';
  /** 0 to 1, null when it is not known. */
  progress: number | null;
}

export interface BusyParts {
  /** Keeps Windows from going to sleep until the returned function is called. */
  stayAwake(): () => void;
  /** On the taskbar button: 0 to 1, null for "working", undefined to take it away. */
  showProgress(progress: number | null | undefined): void;
  /** It has ended by itself: draw attention when the person is somewhere else. */
  finished(): void;
}

/** What the page sent, checked. Null: nothing is being made. */
export function readBusy(v: unknown): Busy | null {
  if (!v || typeof v !== 'object') return null;
  const { what, progress } = v as { what?: unknown; progress?: unknown };
  return {
    what: what === 'queue' || what === 'share' ? what : 'export',
    progress: typeof progress === 'number' && Number.isFinite(progress) ? Math.min(1, Math.max(0, progress)) : null,
  };
}

export class BusyState {
  now: Busy | null = null;
  private parts: BusyParts;
  private sleepAgain: (() => void) | null = null;
  private shown: number | null | undefined;

  constructor(parts: BusyParts) { this.parts = parts; }

  set(b: Busy | null): void {
    if (!b) { this.end(true); return; }
    this.now = b;
    this.sleepAgain ??= this.parts.stayAwake();
    // the page may say so for every picture; the taskbar shows no more than half percents
    const p = b.progress === null ? null : Math.round(b.progress * 200) / 200;
    if (p === this.shown) return;
    this.shown = p;
    this.parts.showProgress(p);
  }

  /** The page that was working is gone. */
  reset(): void { this.end(false); }

  private end(finished: boolean): void {
    if (!this.now) return;
    this.now = null;
    this.sleepAgain?.();
    this.sleepAgain = null;
    this.shown = undefined;
    this.parts.showProgress(undefined);
    if (finished) this.parts.finished();
  }
}
