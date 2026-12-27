// The saved render queue: one record in the browser's IndexedDB (database "kzds-export-queue"). A queued
// movie holds every clip with its edits, which can be more than localStorage takes. Version 3.1 and older
// read and write the same record. Without IndexedDB the queue lives only while the program runs.
//
// "Could not be read" is never taken for "there is none": reading is tried again until it has worked, and
// nothing is written before that, or the next change would replace a queue that is still there. A queue
// that a later version has saved is never written over at all. A write that fails is tried again too.
// Meanwhile `problem` says what is wrong (the Export screen shows it).
//
// A page that goes away breaks off what it is writing. So the window waits for the queue before it closes
// (saveForClose), and asks when work that is lined up would be lost.
import { isNewerQueue, restoreQueue, saveQueue, unreadEntries, type QueueEntry } from './queue.ts';

const DB_NAME = 'kzds-export-queue';
const STORE = 'queue';
const KEY = 'queue';

/** Pauses after a try that failed (ms); the last one from then on. */
const READ_AGAIN = [200, 400, 600, 800, 1_000, 2_000, 5_000, 10_000, 30_000];
const WRITE_AGAIN = [1_000, 2_000, 5_000, 10_000, 30_000];
const after = (pauses: number[], tries: number): number => pauses[Math.min(tries, pauses.length - 1)];
/** So long the queue is waited for before it can be used without its saved entries, and before that is said. */
const READY_MS = 3_000;
/** A storage that never answers must not keep the queue waiting for good. */
const ANSWER_MS = 8_000;
/** So long the window waits for the queue before it closes (electron/closing.ts waits 3 seconds for the page). */
const CLOSE_MS = 2_500;

const NOT_READ = 'The saved queue could not be read. It is tried again; until then changes are not saved.';
const NOT_SAVED = 'The queue is not being saved. It is tried again; until it works, changes are lost when you close the program.';
const NEWER = 'The queue was saved by a newer version of the program. It stays as it is, and what you add here is not saved.';

const wait = (ms: number) => new Promise<void>((r) => { setTimeout(r, ms); });

let db: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  db ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
    };
    req.onsuccess = () => {
      const d = req.result;
      const gone = () => { db = null; };
      d.onversionchange = () => { d.close(); gone(); };
      d.onclose = gone;
      resolve(d);
    };
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('blocked by another window'));
  });
  // (the next try opens it anew)
  db.catch(() => { db = null; });
  return db;
}

/** One transaction; rejects when it fails or does not answer. */
async function once(mode: IDBTransactionMode, ask: (s: IDBObjectStore) => IDBRequest): Promise<unknown> {
  const work = openDb().then((d) => new Promise<unknown>((resolve, reject) => {
    const tx = d.transaction(STORE, mode);
    const req = ask(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = tx.onabort = () => reject(tx.error ?? req.error ?? new Error('the transaction ended'));
  }));
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([work, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('no answer')), ANSWER_MS); })]);
  } catch (err) {
    // (a connection that is broken stays broken)
    db = null;
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export class QueueStore {
  /** What is wrong, as a sentence; '' when all is well. */
  problem = '';
  /** Resolves when the queue was read, or after three seconds: then the queue can be used. */
  readonly ready: Promise<void>;
  /** 'closed': there is a queue of a later version, which is not written over. */
  private state: 'reading' | 'open' | 'closed' = 'reading';
  /** Entries in the storage that this version cannot read. */
  private rest: unknown[] = [];
  /** The newest list, until it is written. */
  private waiting: QueueEntry[] | null = null;
  /** The newest list while nothing can be written (the saved queue was not read yet, or is a later version's). */
  private refused: QueueEntry[] = [];
  private writing: Promise<void> | null = null;
  private failures = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private got: (saved: QueueEntry[]) => void;
  private changed: () => void;

  /** `got` takes the saved entries (once, when they are read) and saves the list when there is more in it
   *  by then. `changed` is called when `problem` changes. */
  constructor(got: (saved: QueueEntry[]) => void, changed: () => void) {
    this.got = got;
    this.changed = changed;
    if (typeof indexedDB === 'undefined') { this.state = 'closed'; this.ready = Promise.resolve(); return; }
    this.ready = new Promise<void>((resolve) => {
      const timer = setTimeout(() => { this.say(NOT_READ); resolve(); }, READY_MS);
      void this.read().then(() => { clearTimeout(timer); resolve(); });
    });
  }

  private say(problem: string): void {
    if (problem === this.problem) return;
    this.problem = problem;
    this.changed();
  }

  private async read(): Promise<void> {
    for (let i = 0; !(await this.tryRead()); i++) await wait(after(READ_AGAIN, i));
  }

  private async tryRead(): Promise<boolean> {
    let raw: unknown, saved: QueueEntry[];
    try {
      raw = await once('readonly', (s) => s.get(KEY));
      saved = restoreQueue(raw);
    } catch (err) {
      console.warn('[queue] the saved queue could not be read', err);
      return false;
    }
    if (isNewerQueue(raw)) {
      this.state = 'closed';
      this.say(NEWER);
      return true;
    }
    this.rest = unreadEntries(raw, saved);
    this.state = 'open';
    this.refused = []; // (`got` saves it with the others)
    this.say('');
    this.got(saved);
    return true;
  }

  /** Keeps this list; the newest one is the one that stays. Before the saved queue was read there is
   *  nothing to keep: the list does not have its entries. */
  save(list: QueueEntry[]): void {
    if (this.state !== 'open') { this.refused = list; return; }
    this.waiting = list;
    this.write();
  }

  /** Resolves when nothing is being written any more. */
  async settled(): Promise<void> {
    while (this.writing) await this.writing;
  }

  /** Before the window closes: resolves when the newest list is written, rejects with the reason when an
   *  export that is not done would be gone at the next start. */
  async saveForClose(): Promise<void> {
    if (this.waiting) this.write();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<void>((resolve) => { timer = setTimeout(resolve, CLOSE_MS); });
    try { await Promise.race([this.settled(), late]); } finally { clearTimeout(timer); }
    if ((this.waiting ?? this.refused).some((e) => e.state !== 'done')) throw new Error('The export queue could not be saved.');
  }

  private write(): void {
    if (this.writing) return;
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    this.writing = this.writeAll().finally(() => {
      this.writing = null;
      // (a list that came in the very last moment)
      if (this.waiting && !this.timer) this.write();
    });
  }

  private async writeAll(): Promise<void> {
    for (let list = this.waiting; list; list = this.waiting) {
      try {
        await once('readwrite', (s) => s.put(saveQueue(list, this.rest), KEY));
      } catch (err) {
        console.warn('[queue] the render queue could not be saved', err);
        this.say(NOT_SAVED);
        this.timer = setTimeout(() => { this.timer = null; this.write(); }, after(WRITE_AGAIN, this.failures++));
        return;
      }
      // (a newer one may have come meanwhile)
      if (this.waiting === list) this.waiting = null;
      this.failures = 0;
      this.say('');
    }
  }
}
