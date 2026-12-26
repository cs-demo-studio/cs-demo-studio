// Waiting for things that may never come: an encoder that has stopped answering, a graphics card that
// is away, a disk that is slow. Every wait of an export goes through here, so Cancel ends all of them.
// No DOM: runs in Node for the tests.

export function abortError(): Error {
  return new DOMException('The export was cancelled', 'AbortError');
}

export function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw abortError();
}

export function pause(ms: number): Promise<void> {
  return new Promise<void>((r) => { setTimeout(r, ms); });
}

/** Rejects with an AbortError as soon as `signal` aborts (the work itself is told through the same
 *  signal and stops on its own, or its result is dropped). */
export function untilAborted<T>(work: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  if (!signal) return work;
  if (signal.aborted) { work.catch(() => { /* cancelled */ }); return Promise.reject(abortError()); }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(abortError());
    signal.addEventListener('abort', onAbort, { once: true });
    work.then(
      (v) => { signal.removeEventListener('abort', onAbort); resolve(v); },
      (e: unknown) => { signal.removeEventListener('abort', onAbort); reject(signal.aborted ? abortError() : e); },
    );
  });
}

let channel: MessageChannel | null = null;
const turns: (() => void)[] = [];

/** Lets the page do what has come up (a click on Cancel, news of the graphics card, its own drawing)
 *  and goes on right after it. Unlike a timer it is not slowed down in a hidden window. */
export function turn(): Promise<void> {
  if (typeof MessageChannel !== 'function') return pause(0);
  if (!channel) {
    channel = new MessageChannel();
    channel.port1.onmessage = () => { turns.shift()?.(); if (!turns.length) inUse(false); };
  }
  return new Promise<void>((resolve) => {
    turns.push(resolve);
    inUse(true);
    channel!.port2.postMessage(null);
  });
}

/** (In Node an open port keeps a program from ending; browsers have neither of these.) */
function inUse(on: boolean): void {
  const port = channel!.port1 as unknown as { ref?(): void; unref?(): void };
  if (on) port.ref?.(); else port.unref?.();
}

/** The longest step between two looks that counts as time in which something could have come. */
const STEP_MS = 1000;

/**
 * Says when something has stood still for too long. Only time in which the PC was awake counts: a sleep
 * shows up as one very long step between two looks.
 */
export class Patience {
  private limitMs: number;
  private waited = 0;
  private last = performance.now();
  private seen = NaN;

  constructor(limitMs: number) { this.limitMs = limitMs; }

  /** One more look. `count` is how much has come so far: while it moves there is nothing to complain
   *  about. True once it has stood still for the whole limit. */
  over(count: number): boolean {
    const now = performance.now();
    if (count === this.seen) this.waited += Math.min(now - this.last, STEP_MS);
    else { this.seen = count; this.waited = 0; }
    this.last = now;
    return this.waited >= this.limitMs;
  }
}

/** Waits for `work` and says for how long, in time the PC was awake and by the clock. */
export async function timed<T>(work: Promise<T>): Promise<{ value: T; awake: number; clock: number }> {
  const t0 = performance.now();
  let awake = 0, last = t0;
  const step = () => { const now = performance.now(); awake += Math.min(now - last, STEP_MS); last = now; };
  const timer = setInterval(step, 250);
  try {
    const value = await work;
    step();
    return { value, awake, clock: last - t0 };
  } finally {
    clearInterval(timer);
  }
}
