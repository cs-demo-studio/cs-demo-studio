// The saved edits of demos, as the project loads and saves them. Since 3.2 they are one file per demo
// on the local server (./editsapi.ts, server/edits.ts), under a key made from what is in the demo
// (src/core/demoid.ts); what is in a record is ./record.ts.
//
// Loading looks at, in this order:
//   - what this run of the program could not write yet;
//   - the demo's file;
//   - the file of the same recording from when the game was still making it;
//   - the browser storage of 3.1 and older (./oldstorage.ts, only read). It is asked once for every
//     demo, also when the recording had a file: what it has goes to the older versions then.
// "Could not be read" is never taken for "there is nothing": it is tried again for two seconds, then
// the answer is `failed`, and nothing is written until a read has worked.
//
// Saving: one write per demo at a time, and the newest state wins. A state counts as saved when the
// server said so. After a failure it is tried again after 1, 2, 5, 10 and then every 30 seconds, also
// when another demo is open by then; meanwhile `problem` says what is wrong.
//
// Other edits of the demo that were found while it was loaded go to its older versions, after the
// edits themselves. Until they are all there the record in the file is marked `unread`: should the
// program end before that, they are looked for again the next time.
import type { DemoId } from '../core/demoid.ts';
import { isStartOf, recordingKey } from '../core/demoid.ts';
import { httpEdits, isRefused, nowhere, type EditsApi, type EditsAnswer, type OlderVersion, type SaveRequest } from './editsapi.ts';
import { findOldEdits, OldStorageError, type DemoToFind } from './oldstorage.ts';
import { checkProject, newerRecord, RECORD_VERSION, recordVersion, workIn, type SavedProject } from './record.ts';

export interface DemoToLoad extends DemoToFind {
  /** The demo's key, and its first bytes (null for a demo without a file). */
  key: string;
  id: DemoId | null;
}

/** Where the edits came from: `run` = not written yet, `file`, `older` = an older version in place of a
 *  damaged or missing file, `recording` = the file of the same recording from when the game was still
 *  making it, `before` = the browser storage of 3.1 and older. */
export type EditsSource = 'run' | 'file' | 'older' | 'recording' | 'before';

export type Loaded =
  | {
    kind: 'found'; record: SavedProject; source: EditsSource;
    /** How many older versions there are. */
    older: number;
    /** Set when the file was damaged or gone: the older version's date (null: it does not say). */
    instead?: { why: 'damaged' | 'gone'; date: string | null };
    /** A 1.x record that was converted just now. */
    converted?: boolean;
    /** More edits of this demo, for the older versions. */
    others?: unknown[];
    /** Some of `others` are from versions before 3.2, which had more than one place for the edits of a demo. */
    more?: boolean;
    /** The file was marked `unread`, and everything it had missed is in `others` now. */
    late?: boolean;
  }
  | { kind: 'none'; damaged: boolean }
  /** Made by a later version: shown as far as this one understands it, and never written over. */
  | { kind: 'newer'; record: SavedProject }
  /** There is something, but it cannot be used. */
  | { kind: 'broken'; raw: unknown; older: number }
  /** `skippable`: it is the storage of old versions that cannot be read; the demo has no file yet. */
  | { kind: 'failed'; reason: string; skippable: boolean };

/** Why the edits of a demo are not being saved. */
export interface SaveProblem {
  /** The demo's key and its file name. */
  key: string;
  file: string;
  reason: string;
  /** The edits themselves are saved: only older versions of them could not be kept. */
  saved: boolean;
}

interface Entry {
  key: string;
  file: string;
  /** The newest state that was loaded or handed over, as JSON without when and by what it was saved. */
  latest: string;
  /** A state that is not written yet, and the one that is being written. */
  waiting: Write | null;
  sending: Write | null;
  /** Records to put among the older versions. */
  others: unknown[];
  /** The record in the file when it is marked `unread` because `others` were still to come: it is
   *  written once more, without the mark, when they are there. */
  marked: SavedProject | null;
  /** `savedAt` of the version in the file. */
  base: string;
  writing: Promise<void> | null;
  failures: number;
  reason: string;
  timer: ReturnType<typeof setTimeout> | null;
}

interface Write { record: SavedProject; keep: boolean; keepNext: boolean }

export interface SaveOptions {
  /** Put the version that is replaced among the older ones. */
  keep?: boolean;
  /** Put this one there when it is replaced. */
  keepNext?: boolean;
  /** More versions to put there. */
  others?: unknown[];
}

/** Pauses between the tries to read (ms), about two seconds together. A place that takes longer than
 *  READ_LONGEST to fail is not tried again by itself. */
const READ_AGAIN = [200, 400, 600, 800];
const READ_LONGEST = 6_000;
/** Pauses after a write that failed (seconds); the last one from then on. */
const WRITE_AGAIN = [1, 2, 5, 10, 30];

const textOf = (err: unknown): string => String((err as Error | undefined)?.message ?? err);

export class EditsStore {
  private api: EditsApi;
  private entries = new Map<string, Entry>();
  private listeners = new Set<() => void>();
  /** How many older versions each demo has, as far as it is known. */
  private older = new Map<string, number>();
  /** The last states are being collected (leave): nothing is started any more. */
  private leaving = false;

  constructor(api: EditsApi = typeof location === 'undefined' ? nowhere : httpEdits) {
    this.api = api;
  }

  /** Called when saving starts or stops failing, and when there is a first older version. */
  on(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => { this.listeners.delete(cb); };
  }

  private emit(): void {
    for (const cb of [...this.listeners]) {
      try { cb(); } catch (err) { console.error('[edits] listener failed', err); }
    }
  }

  // ------------------------------------------------------------ loading

  /** The saved edits of a demo. Gives up early (as `failed`) when `signal` fires. */
  async load(demo: DemoToLoad, signal: AbortSignal): Promise<Loaded> {
    // what is written does not need to be remembered
    for (const e of [...this.entries.values()]) if (e.key !== demo.key && !e.writing && !e.waiting && !e.others.length && !e.marked) this.entries.delete(e.key);
    const e = this.entries.get(demo.key);
    while (e?.writing) await e.writing;
    // its last state could not be written: it is newer than anything on the disk
    if (e?.waiting) return { kind: 'found', record: e.waiting.record, source: 'run', older: this.olderCount(demo.key) };
    // (a damaged file is put aside by the first look: the next one does not see it any more)
    const seen = { damaged: false };
    const since = performance.now();
    for (let i = 0; ; i++) {
      try {
        return await this.look(demo, seen);
      } catch (err) {
        console.warn('[edits] the saved edits could not be read', err);
        if (i >= READ_AGAIN.length || signal.aborted || performance.now() - since > READ_LONGEST) return { kind: 'failed', reason: textOf(err), skippable: err instanceof OldStorageError };
        await new Promise<void>((done) => {
          const t = setTimeout(done, READ_AGAIN[i]);
          signal.addEventListener('abort', () => { clearTimeout(t); done(); }, { once: true });
        });
      }
    }
  }

  private async look(demo: DemoToLoad, seen: { damaged: boolean }): Promise<Loaded> {
    const file = await this.api.load(demo.key);
    if (file.state === 'found') {
      this.older.set(demo.key, file.older);
      const got = this.understand(file, file.instead ? 'older' : 'file');
      return got.kind === 'found' && got.record.unread ? await this.lateLook(got, demo) : got;
    }
    seen.damaged ||= !!file.damaged;
    /** What is found elsewhere stands in for a file that was damaged. */
    const instead = (r: SavedProject): Pick<Extract<Loaded, { kind: 'found' }>, 'instead'> => (
      seen.damaged ? { instead: { why: 'damaged', date: r.savedAt ?? null } } : {});
    const earlier = await this.whileRecording(demo);
    if (earlier) {
      const got = this.understand({ ...earlier.answer, older: 0 }, 'recording');
      if (got.kind !== 'found') return got;
      try {
        return { ...instead(got.record), ...got, ...await this.everythingElse(demo, earlier.key) };
      } catch (err) {
        console.warn('[edits] not all of the other edits of this demo could be read', err);
        return { ...instead(got.record), ...got, record: { ...got.record, unread: true } };
      }
    }
    const old = await findOldEdits(demo);
    if (old?.kind === 'found') {
      return {
        kind: 'found', record: old.best, source: 'before', older: 0, converted: old.converted, others: old.others, more: old.others.length > 0, ...instead(old.best),
      };
    }
    if (old?.kind === 'newer') return { kind: 'newer', record: newerRecord(old.raw) };
    if (old?.kind === 'broken') return { kind: 'broken', raw: old.raw, older: 0 };
    return { kind: 'none', damaged: seen.damaged };
  }

  /** The file is marked `unread`: the old storage could not be read when it was started, or not all of
   *  what was found could be put among the older versions. Look again. (What is there is not added twice.) */
  private async lateLook(got: Extract<Loaded, { kind: 'found' }>, demo: DemoToLoad): Promise<Loaded> {
    try {
      const earlier = await this.whileRecording(demo);
      const { others, more } = await this.everythingElse(demo, earlier?.key ?? null);
      const { unread: _, ...record } = got.record;
      return { ...got, record, late: true, more, others: earlier ? [earlier.answer.record, ...others] : others };
    } catch {
      return got; // still not: next time
    }
  }

  /** What there is of a demo's edits next to the ones that are shown: the older versions from while it was
   *  recorded (`recording` is the key it had then), and what versions before 3.2 kept. */
  private async everythingElse(demo: DemoToLoad, recording: string | null): Promise<{ others: unknown[]; more: boolean }> {
    const others: unknown[] = [];
    if (recording) for (const o of await this.api.listOlder(recording)) others.push(await this.api.oneOlder(recording, o.name));
    const old = await findOldEdits(demo);
    const before = !old ? [] : old.kind !== 'found' ? [old.raw] : [...workIn(old.best) ? [old.best] : [], ...old.others];
    return { others: [...others, ...before], more: before.length > 0 };
  }

  /** The file of the same recording from when the game was still making it, and its key; the last one
   *  when there are several. */
  private async whileRecording({ id }: DemoToLoad): Promise<{ key: string; answer: Extract<EditsAnswer, { state: 'found' }> } | null> {
    if (!id) return null;
    const last = await recordingKey(id);
    if (last) {
      const answer = await this.api.load(last);
      if (answer.state === 'found') return { key: last, answer };
    }
    // from when it was shorter than 1 MiB
    const long = (key: string): number => Number(key.split('-')[1]);
    for (const key of (await this.api.shortKeys()).filter((k) => long(k) < id.size).sort((a, b) => long(b) - long(a))) {
      if (!(await isStartOf(key, id))) continue;
      const answer = await this.api.load(key);
      if (answer.state === 'found') return { key, answer };
    }
    return null;
  }

  /** A record from a file, whichever version made it. */
  private understand(a: Extract<EditsAnswer, { state: 'found' }>, source: EditsSource): Loaded {
    if ((recordVersion(a.record) ?? 0) > RECORD_VERSION) return { kind: 'newer', record: newerRecord(a.record) };
    let record: SavedProject | null = null;
    try { record = checkProject(a.record); } catch (err) { console.error('[edits] the saved edits could not be used', err); }
    if (!record) return { kind: 'broken', raw: a.record, older: a.older };
    return { kind: 'found', record, source, older: a.older, ...(a.instead ? { instead: a.instead } : {}) };
  }

  // ------------------------------------------------------------ older versions

  olderCount(key: string): number { return this.older.get(key) ?? 0; }

  async listOlder(key: string): Promise<OlderVersion[]> {
    const list = await this.api.listOlder(key);
    this.older.set(key, list.length);
    return list;
  }

  oneOlder(key: string, name: string): Promise<unknown> { return this.api.oneOlder(key, name); }

  // ------------------------------------------------------------ saving

  private entry(key: string, file: string): Entry {
    let e = this.entries.get(key);
    if (!e) {
      e = { key, file, latest: '', waiting: null, sending: null, others: [], marked: null, base: '', writing: null, failures: 0, reason: '', timer: null };
      this.entries.set(key, e);
    }
    e.file = file;
    return e;
  }

  /** The version in the demo's file was read: it is from `savedAt` ('' for no file). */
  seen(key: string, file: string, savedAt: string): void {
    this.entry(key, file).base = savedAt;
  }

  /** The project shows `content`, and that is what the demo's file holds: nothing to write until it
   *  changes. */
  unchanged(key: string, file: string, content: SavedProject): void {
    this.entry(key, file).latest = JSON.stringify(content);
  }

  /** The date of the newest state that was read or handed over. */
  savedAt(key: string): string | undefined {
    const e = this.entries.get(key);
    return (e?.waiting ?? e?.sending)?.record.savedAt ?? (e?.base || undefined);
  }

  /**
   * Save a state of a demo's edits. Returns false when it is the one that was handed over or loaded
   * last: then there is nothing to do. `facts` say which demo, when and by what.
   */
  save(key: string, file: string, content: SavedProject, facts: Pick<SavedProject, 'demo' | 'savedAt' | 'savedBy'>, opts: SaveOptions = {}): boolean {
    const e = this.entry(key, file);
    e.others.push(...opts.others ?? []);
    const latest = JSON.stringify(content);
    const changed = latest !== e.latest;
    if (changed) {
      e.latest = latest;
      this.passOver(e, e.waiting);
      e.waiting = { record: { ...content, ...facts }, keep: !!opts.keep || !!e.waiting?.keep, keepNext: !!opts.keepNext };
    }
    if (!this.leaving) this.start(e);
    return changed;
  }

  /** A newer state takes the place of `w`, which did not reach the disk. Was it to be kept when it is
   *  replaced, it goes to the older versions by itself. */
  private passOver(e: Entry, w: Write | null): void {
    if (w?.keepNext) e.others.push(w.record);
  }

  private start(e: Entry): void {
    if (e.writing || (!e.waiting && !e.others.length && !e.marked)) return;
    if (e.timer) { clearTimeout(e.timer); e.timer = null; }
    e.writing = this.write(e).finally(() => {
      e.writing = null;
      // a state that was handed over while the last answer was on its way
      if (!e.timer) this.start(e);
    });
  }

  /** Write what is waiting until there is nothing left or a write fails: the newest state, then the
   *  records for the older versions. */
  private async write(e: Entry): Promise<void> {
    const had = this.olderCount(e.key);
    try {
      while (e.waiting || e.others.length || e.marked) {
        if (e.waiting) await this.writeState(e, e.waiting);
        else if (e.others.length) await this.writeOther(e);
        else await this.takeMarkOff(e);
      }
    } catch (err) {
      this.putBack(e);
      e.reason = textOf(err);
      const pause = WRITE_AGAIN[Math.min(e.failures, WRITE_AGAIN.length - 1)];
      e.failures++;
      console.warn(`[edits] ${e.waiting ? 'the edits' : 'older versions of the edits'} of ${e.file} could not be saved, next try in ${pause} s`, err);
      e.timer = setTimeout(() => { e.timer = null; this.start(e); }, pause * 1000);
      this.emit();
      return;
    }
    const failed = e.failures > 0;
    e.failures = 0;
    e.reason = '';
    if (failed || (!had && this.olderCount(e.key))) this.emit();
  }

  private async writeState(e: Entry, w: Write): Promise<void> {
    e.sending = w;
    e.waiting = null;
    const request = this.request(e, w), marked = e.others.length > 0;
    this.older.set(e.key, await this.api.save(e.key, request));
    e.base = w.record.savedAt ?? '';
    e.sending = null;
    e.marked = marked && !w.record.unread ? w.record : null;
  }

  private async writeOther(e: Entry): Promise<void> {
    try {
      this.older.set(e.key, await this.api.addOlder(e.key, JSON.stringify(e.others[0])));
    } catch (err) {
      if (!isRefused(err)) throw err;
      console.warn('[edits] an older version could not be kept', err);
    }
    e.others.shift();
  }

  /** Every older version is there: the record in the file does not need its mark any more. */
  private async takeMarkOff(e: Entry): Promise<void> {
    const record = e.marked!;
    this.older.set(e.key, await this.api.save(e.key, this.request(e, { record, keep: false, keepNext: false })));
    if (e.marked === record) e.marked = null;
  }

  /** The state that could not be written waits again, unless there is a newer one by now. */
  private putBack(e: Entry): void {
    const sent = e.sending, newer = e.waiting;
    e.sending = null;
    if (!sent) return;
    if (newer) this.passOver(e, sent);
    e.waiting = newer ? { ...newer, keep: newer.keep || sent.keep } : sent;
  }

  private request(e: Entry, w: Write): SaveRequest {
    const record: SavedProject = e.others.length ? { ...w.record, unread: true } : w.record;
    return { body: JSON.stringify(record), keep: w.keep, keepNext: w.keepNext, base: e.base };
  }

  /** What is wrong with saving; null when all is well. Edits that are not saved come before older
   *  versions that are not, and the open demo before others. */
  problem(openKey: string): SaveProblem | null {
    const isSaved = (e: Entry): boolean => !e.waiting && !e.sending;
    const bad = [...this.entries.values()].filter((e) => e.failures > 0 && (!isSaved(e) || e.others.length > 0))
      .sort((a, b) => Number(isSaved(a)) - Number(isSaved(b)) || Number(b.key === openKey) - Number(a.key === openKey));
    const e = bad[0];
    return e ? { key: e.key, file: e.file, reason: e.reason, saved: isSaved(e) } : null;
  }

  /** Try to write now what could not be written. */
  tryAgain(): void {
    for (const e of this.entries.values()) this.start(e);
  }

  /** Write everything that is waiting now. Rejects, with a sentence, when an edit could not be written. */
  async flush(): Promise<void> {
    this.tryAgain();
    const all = [...this.entries.values()];
    for (const e of all) while (e.writing) await e.writing;
    const bad = all.find((e) => e.waiting);
    if (bad) throw new Error(bad.reason);
  }

  /** The page is going away: `last` hands over what is still to be saved, and everything that is not
   *  written yet is sent without waiting for an answer. */
  leave(last: () => void): void {
    this.leaving = true;
    try { last(); } finally { this.leaving = false; }
    for (const e of this.entries.values()) {
      const w = e.waiting ?? e.sending;
      if (w) this.api.sendLast(e.key, this.request(e, w));
    }
  }
}

/** Saves the edits the project has waiting (set by the project). */
let saveWaiting: (() => Promise<void>) | null = null;

export function onFlushProjectSaves(fn: () => Promise<void>): void {
  saveWaiting = fn;
}

/** Save what is waiting and wait until it is written, for example before the page is loaded again.
 *  Rejects, with a sentence, when it could not be written. */
export async function flushProjectSaves(): Promise<void> {
  await saveWaiting?.();
}
