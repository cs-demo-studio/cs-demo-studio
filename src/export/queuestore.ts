// The saved render queue: one record in the browser's IndexedDB (database "kzds-export-queue"). A queued
// movie holds every clip with its edits, which can be more than localStorage takes. Version 3.1 and older
// read and write the same record. Without IndexedDB the queue lives only while the program runs.
//
// "Could not be read" is never taken for "there is none": reading is tried again until it has worked, and
// nothing is written before that, or the next change would replace a queue that is still there. A queue
// that a later version has saved is never written over at all. A write that fails is tried again too.
// Meanwhile `problem` says what is wrong (the Export screen shows it).
import { isNewerQueue, restoreQueue, saveQueue, unreadEntries, type QueueEntry } from './queue.ts';

const DB_NAME = 'kzds-export-queue';
const STORE = 'queue';
const KEY = 'queue';

/** Pauses between the first tries to read (ms), about two seconds together, and after them and after
 *  writes that failed (seconds; the last one from then on). */
const READ_AGAIN = [200, 400, 600, 800];
const LATER = [1, 2, 5, 10, 30];
/** A storage that never answers must not keep the queue waiting for good. */
const ANSWER_MS = 8_000;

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
  /** Resolves when the queue was read, or after the first tries to: then the queue can be used. */
  readonly ready: Promise<void>;
  /** 'closed': there is a queue of a later version, which is not written over. */
  private state: 'reading' | 'open' | 'closed' = 'reading';
  /** Entries in the storage that this version cannot read. */
  private rest: unknown[] = [];
  /** The newest list that is not written yet. */
  private waiting: QueueEntry[] | null = null;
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
    this.ready = this.read();
  }

  private say(problem: string): void {
    if (problem === this.problem) return;
    this.problem = problem;
    this.changed();
  }

  private async read(): Promise<void> {
    if (typeof indexedDB === 'undefined') { this.state = 'closed'; return; }
    for (let i = 0; !(await this.tryRead()); i++) {
      if (i < READ_AGAIN.length) { await wait(READ_AGAIN[i]); continue; }
      this.say(NOT_READ);
      this.readLater(0);
      return;
    }
  }

  private readLater(tries: number): void {
    setTimeout(() => {
      void this.tryRead().then((worked) => { if (!worked) this.readLater(tries + 1); });
    }, LATER[Math.min(tries, LATER.length - 1)] * 1000);
  }

  private async tryRead(): Promise<boolean> {
    let raw: unknown;
    try { raw = await once('readonly', (s) => s.get(KEY)); } catch (err) {
      console.warn('[queue] the saved queue could not be read', err);
      return false;
    }
    if (isNewerQueue(raw)) {
      this.state = 'closed';
      this.say(NEWER);
      return true;
    }
    const saved = restoreQueue(raw);
    this.rest = unreadEntries(raw, saved);
    this.state = 'open';
    this.say('');
    this.got(saved);
    return true;
  }

  /** Keeps this list; the newest one is the one that stays. Before the saved queue was read there is
   *  nothing to keep: the list does not have its entries. */
  save(list: QueueEntry[]): void {
    if (this.state !== 'open') return;
    this.waiting = list;
    this.write();
  }

  /** Resolves when nothing is being written any more. */
  async settled(): Promise<void> {
    while (this.writing) await this.writing;
  }

  private write(): void {
    if (this.state !== 'open' || this.writing) return;
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    this.writing = this.writeAll().finally(() => {
      this.writing = null;
      // (a list that came in the very last moment)
      if (this.waiting && !this.timer) this.write();
    });
  }

  private async writeAll(): Promise<void> {
    while (this.waiting) {
      const list = this.waiting;
      this.waiting = null;
      try {
        await once('readwrite', (s) => s.put(saveQueue(list, this.rest), KEY));
      } catch (err) {
        console.warn('[queue] the render queue could not be saved', err);
        this.waiting ??= list;
        this.say(NOT_SAVED);
        this.timer = setTimeout(() => { this.timer = null; this.write(); }, LATER[Math.min(this.failures++, LATER.length - 1)] * 1000);
        return;
      }
      this.failures = 0;
      this.say('');
    }
  }
}
