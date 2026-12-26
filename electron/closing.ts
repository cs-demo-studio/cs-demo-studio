// Closing the program without losing anything: ask while a video is being made, let the page save,
// ask when it could not. electron/main.ts gives the parts, then closes the window and stops the work
// after it. Restarting for an update goes the same way.
import type { Busy } from './busy.ts';

/** How long the page may take to save before the person is asked whether to close without its answer. */
export const SAVE_MS = 3000;

export type Saved =
  | { kind: 'saved' }
  | { kind: 'failed'; reason: string }
  /** The page is stuck. */
  | { kind: 'no answer' }
  /** Its process has ended: there is nobody left who could save. */
  | { kind: 'gone' };

export interface LeaveParts {
  /** What is being made right now, null for nothing. */
  working(): Busy['what'] | null;
  /** "A video is still being exported": true to stop it and go on. */
  confirmStop(what: Busy['what']): Promise<boolean>;
  save(): Promise<Saved>;
  /** "Your last edits could not be saved": true to go on without them. */
  confirmUnsaved(reason: string): Promise<boolean>;
  /** "The program does not answer": true to close it without its last edits. */
  confirmStuck(): Promise<boolean>;
}

/** Everything that has to happen before the window may close. `stay`: the person wants to keep the
 *  program open. `go`: close it. `go at once`: close it without asking the page, which is stuck. */
export async function prepareToLeave(p: LeaveParts): Promise<'stay' | 'go' | 'go at once'> {
  const what = p.working();
  if (what && !(await p.confirmStop(what))) return 'stay';
  const saved = await p.save();
  if (saved.kind === 'failed' && !(await p.confirmUnsaved(saved.reason))) return 'stay';
  if (saved.kind === 'no answer' && !(await p.confirmStuck())) return 'stay';
  return saved.kind === 'no answer' || saved.kind === 'gone' ? 'go at once' : 'go';
}

/** Asks the page to save and waits for its answer. The page says once that it has something to save
 *  (window.kzds.onBeforeClose); without that, or once the page is gone, there is nothing to wait for. */
export class PageSave {
  private send: (id: number) => void;
  private limitMs: number;
  private wanted = false;
  private id = 0;
  private waiting: { id: number; done: (s: Saved) => void }[] = [];

  constructor(send: (id: number) => void, limitMs = SAVE_MS) {
    this.send = send;
    this.limitMs = limitMs;
  }

  /** The page has something to save when the window closes. */
  want(): void { this.wanted = true; }

  ask(): Promise<Saved> {
    if (!this.wanted) return Promise.resolve({ kind: 'saved' });
    const id = ++this.id;
    return new Promise((resolve) => {
      const timer = setTimeout(() => done({ kind: 'no answer' }), this.limitMs);
      const done = (s: Saved) => {
        clearTimeout(timer);
        this.waiting = this.waiting.filter((w) => w.id !== id);
        resolve(s);
      };
      this.waiting.push({ id, done });
      try { this.send(id); } catch { done({ kind: 'gone' }); }
    });
  }

  /** The page's answer: null when everything is saved, else why not. */
  answer(id: unknown, problem: unknown): void {
    const w = this.waiting.find((x) => x.id === id);
    w?.done(problem === null || problem === undefined ? { kind: 'saved' } : { kind: 'failed', reason: plainReason(problem) });
  }

  /** The page was loaded anew, or its process ended. */
  gone(): void {
    this.wanted = false;
    for (const w of [...this.waiting]) w.done({ kind: 'gone' });
  }
}

/** A reason the page gave, fit for a message box; empty when it says nothing a person can use. */
function plainReason(problem: unknown): string {
  const t = String(problem).replace(/^(Uncaught )?([A-Z]\w*)?Error: /, '').replace(/\s+/g, ' ').trim();
  return /^(undefined|null|\[object \w+\])?$/.test(t) ? '' : t.slice(0, 400);
}

/** Waits for `work`, but not longer than `ms`. */
export function atMost(ms: number, work: Promise<unknown>): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    void work.catch(() => {}).then(() => { clearTimeout(timer); resolve(); });
  });
}
