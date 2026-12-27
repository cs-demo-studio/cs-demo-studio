// The saved edits of demos, as the project loads and saves them. Since 3.2 they are one file per demo
// on the local server (./editsapi.ts, server/edits.ts), under a key made from what is in the demo
// (src/core/demoid.ts); what is in a record is ./record.ts.
//
// Loading looks at, in this order:
//   - what this run of the program could not write yet;
//   - the demo's file;
//   - the file of the same recording from when the game was still making it;
//   - the browser storage of 3.1 and older (./oldstorage.ts, only read).
// "Could not be read" is never taken for "there is nothing": it is tried again for two seconds, then
// the answer is `failed`, and nothing is written until a read has worked.
//
// The browser storage is asked for a demo that has a file as well (weigh): somebody may have gone back to
// 3.1, or have tried this version next to it, and have worked on there. What is new there since the last
// time is shown when nothing was changed here after they were taken over; else it goes to the older versions.
// The record in the file notes what was seen there (SeenBefore). A storage that cannot be read, or does not
// answer soon, never keeps such a demo from opening. It is asked again the next time.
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
import { closestFirst, findOldEdits, OldStorageError, type DemoToFind, type OldFinds, type OldRecord } from './oldstorage.ts';
import {
  checkProject, editedIn, importedIn, newerRecord, readProject, RECORD_VERSION, recordVersion, rewrittenBy31, workIn, workSum, workText, writeProject,
  type SavedProject, type SeenBefore,
} from './record.ts';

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
    /** `savedAt` of the version in the demo's file; missing when there is none. */
    base?: string;
    /** The record takes the place of that version, which has work in it: keep it. */
    keep?: boolean;
    /** How many older versions there are. */
    older: number;
    /** Set when the file was damaged or gone: the older version's date (null: it does not say). */
    instead?: { why: 'damaged' | 'gone'; date: string | null };
    /** A 1.x record that was converted just now. */
    converted?: boolean;
    /** More edits of this demo, for the older versions. */
    others?: unknown[];
    /** Some of `others` were made with versions before 3.2. */
    more?: boolean;
    /** The edits are the ones in the file, but not what the record says of other ones: it was marked `unread` and
     *  everything it had missed is in `others` now, or versions before 3.2 have changed something since. */
    late?: boolean;
  }
  | { kind: 'none'; damaged: boolean; before?: SeenBefore }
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
   *  written once more, without the mark, when they are there. Also one to be written for what it says of
   *  other edits only (note). */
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

type Found = Extract<Loaded, { kind: 'found' }>;

/** Pauses between the tries to read (ms), about two seconds together. A place that takes longer than
 *  READ_LONGEST to fail is not tried again by itself. */
const READ_AGAIN = [200, 400, 600, 800];
const READ_LONGEST = 6_000;
/** How long a demo that has a file waits for the browser storage (ms), and how long after that took
 *  longer once. */
const OLD_WAIT = 2_000, OLD_WAIT_AGAIN = 300;
/** Pauses after a write that failed (seconds); the last one from then on. */
const WRITE_AGAIN = [1, 2, 5, 10, 30];

const textOf = (err: unknown): string => String((err as Error | undefined)?.message ?? err);

/** The demo with the clips that came with an edits file, also the ones that its own edits (`p`) hold. */
const withClips = (demo: DemoToLoad, p: SavedProject): DemoToLoad => ({ ...demo, imported: [...demo.imported ?? [], ...importedIn(p)] });

/** The answer when it comes within `ms`, else undefined. */
function within<T>(p: Promise<T>, ms: number): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve(undefined), ms);
    p.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

/** What a record says about the edits that versions before 3.2 have: `seen` until now, and `records` that are to be
 *  noted. */
function notesOf(seen: SeenBefore['seen'], records: readonly OldRecord[], taken: string | undefined, listed: string | undefined): SeenBefore | undefined {
  const all = { ...seen, ...Object.fromEntries(records.map((r) => [r.place, [...new Set([r.sums.work, r.sums.by31, r.sums.record])]])) };
  if (listed === undefined && taken === undefined && !Object.keys(all).length) return undefined;
  return { seen: all, ...(taken === undefined ? {} : { taken }), ...(listed === undefined ? {} : { listed }) };
}

export class EditsStore {
  private api: EditsApi;
  private entries = new Map<string, Entry>();
  private listeners = new Set<() => void>();
  /** How many older versions each demo has, as far as it is known. */
  private older = new Map<string, number>();
  /** The browser storage did not answer in time when it was asked last. */
  private oldIsSlow = false;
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
      return got.kind === 'found' ? await this.lookBack(got, file.record, demo) : got;
    }
    seen.damaged ||= !!file.damaged;
    /** What is found elsewhere stands in for a file that was damaged. */
    const instead = (r: SavedProject): Pick<Found, 'instead'> => (seen.damaged ? { instead: { why: 'damaged', date: r.savedAt ?? null } } : {});
    const earlier = await this.whileRecording(demo);
    if (earlier) {
      const got = this.understand({ ...earlier.answer, older: 0 }, 'recording');
      if (got.kind !== 'found') return got;
      const stand: Found = { ...instead(got.record), ...got };
      try {
        const older = await this.everyOlder(earlier.key);
        return await this.weigh(stand, earlier.answer.record, await findOldEdits(withClips(demo, got.record)), demo, older);
      } catch (err) {
        console.warn('[edits] not all of the other edits of this demo could be read', err);
        return { ...stand, record: { ...got.record, unread: true } };
      }
    }
    const { records, listed } = await findOldEdits(demo);
    const newer = records.find((r) => r.newer);
    if (newer) return { kind: 'newer', record: newerRecord(newer.raw) };
    const [best, ...rest] = closestFirst(records), before = notesOf({}, records, undefined, listed);
    if (!best) return { kind: 'none', damaged: seen.damaged, ...(before ? { before } : {}) };
    if (!best.project) return { kind: 'broken', raw: best.raw, older: 0 };
    const works = new Set([best.sums.work]);
    const others = rest.filter((r) => r.amount !== 0 && !works.has(r.sums.work) && !!works.add(r.sums.work));
    return {
      kind: 'found', record: { ...best.project, before }, source: 'before', older: 0, converted: best.converted, others: others.map((r) => r.raw), more: others.length > 0,
      ...instead(best.project),
    };
  }

  /** The demo has a file (`raw` is the record in it, `got` what it says): look whether there is more by now. When
   *  the file is marked `unread`, not everything that was found before is among the older versions yet. (What
   *  is there is not added twice.) */
  private async lookBack(got: Found, raw: unknown, demo: DemoToLoad): Promise<Found> {
    try {
      const { before, demo: was, fileName } = got.record;
      const places = [...Object.keys(before?.seen ?? {}), fileName, ...[was?.path, was?.file].filter((x) => typeof x === 'string' && !!x) as string[]];
      const finds = await within(findOldEdits(withClips(demo, got.record), { places, listed: before?.listed }), this.oldIsSlow ? OLD_WAIT_AGAIN : OLD_WAIT);
      this.oldIsSlow = !finds;
      if (!finds) throw new Error('the browser storage did not answer in time');
      const earlier = got.record.unread ? await this.whileRecording(demo) : null;
      return await this.weigh(got, raw, finds, demo, earlier ? [earlier.answer.record, ...await this.everyOlder(earlier.key)] : []);
    } catch (err) {
      console.warn('[edits] it could not be told whether an older version has more edits of this demo; next time', err);
      return got;
    }
  }

  /**
   * Put what versions before 3.2 have of the demo by now (`finds`) next to its edits from a file (`raw` is the
   * record as it is there, `got` what it says). `others` are more edits for the older versions.
   */
  private async weigh(got: Found, raw: unknown, finds: OldFinds, demo: DemoToLoad, others: unknown[]): Promise<Found> {
    const { unread, before, ...record } = got.record;
    const seen = before?.seen ?? {}, sums = Object.values(seen).flat();
    // (3.1 writes a record anew by itself: in the same place, and what it made of one of 1.x to a new one. What it would
    // make of this one now does not count: what is on clips that are not found here today would be missing.)
    const isNew = (r: OldRecord): boolean => ![r.sums.work, r.sums.record].some((x) => (seen[r.place] ?? sums).includes(x));
    let news = finds.records.filter((r) => r.amount !== 0 && (unread || isNew(r)));
    let best: OldRecord | undefined;
    if (news.length) {
      /** The work as it is on the clips of this demo, whichever version saved it; null when it cannot be put there. */
      const shown = (p: SavedProject | null): string | null => {
        try {
          if (!p) return null;
          const now = writeProject(readProject(p, demo.detected, demo.tl).state, demo.detected, '', 0);
          // (a clip that is not found today has the range of its edits, so a trim of it is in that range)
          const kept = now.clips.filter((c) => !demo.detected.some((h) => h.id === c.id)).map((c) => [c.id, c.autoStart, c.autoEnd].join());
          return workText(now, demo.detected) + kept.sort().join(';');
        } catch (err) {
          console.error('[edits] a record could not be put on the clips', err);
          return null;
        }
      };
      const works = new Map(news.map((r) => [r, shown(r.project)])), texts = new Map(news.map((r) => [r, works.get(r) ?? JSON.stringify(r.raw)]));
      const have = new Set([shown(got.record) ?? JSON.stringify(raw)]);
      news = news.filter((r) => !have.has(texts.get(r)!));
      // still what was taken over, or what this very record said the last time: both were at the same point then (the
      // user took it from the older versions, or did the same on both sides), and only the other one went on
      const mine = workSum(got.record, demo.detected), taken = before?.taken === undefined ? !workIn(got.record) : before.taken === mine;
      const goesOn = (r: OldRecord): boolean => isNew(r) && (taken || !!seen[r.place]?.includes(mine));
      if (!got.instead) best = closestFirst(news.filter(goesOn)).find((r) => works.get(r));
      if (best) have.add(texts.get(best)!);
      if (news.some((r) => r !== best)) for (const o of [...others, ...await this.everyOlder(demo.key)]) have.add(shown(checkProject(o)) ?? JSON.stringify(o));
      news = news.filter((r) => !have.has(texts.get(r)!) && !!have.add(texts.get(r)!));
    }
    // (also one that says what another one says already: it may go on by itself)
    const noted = finds.records.filter((r) => isNew(r) || !seen[r.place]);
    const notes = notesOf(seen, noted, before?.taken, finds.listed ?? before?.listed), more = news.length > 0;
    const add = [...others, ...news.map((r) => r.raw)];
    if (best) {
      const now = best.project!, imported = importedIn(now);
      // the file next to the demo was read, unless what came out of it is not in these edits
      const sidecar = importedIn(got.record).every((id) => imported.includes(id)) ? record.sidecar : undefined;
      // 3.1 throws edits out by itself when it does not find their clip: they are only in the version that gives way. (It
      // has found every clip that there are edits of in its own record, also one that is not found here today.)
      const edits = (p: SavedProject): string => workText({ ...p, discarded: [] }, demo.detected);
      const itFound = editedIn(now).filter((id) => id.startsWith('auto:')).map((id) => ({ id }));
      const lost = edits(rewrittenBy31(got.record, [...demo.detected, ...itFound], demo.tl)) !== edits(got.record);
      return {
        kind: 'found', record: { ...now, before: notes, ...(sidecar ? { sidecar } : {}) }, source: 'before', older: got.older, converted: best.converted,
        ...(workIn(got.record) ? { others: [raw, ...add], keep: true } : { others: add }), more: more || lost || !!record.more, ...(got.base === undefined ? {} : { base: got.base }),
      };
    }
    const late = !!unread || add.length > 0 || JSON.stringify(notes) !== JSON.stringify(before);
    return { ...got, record: { ...record, ...(notes ? { before: notes } : {}) }, others: add, more, late: got.source === 'file' && late };
  }

  private async everyOlder(key: string): Promise<unknown[]> {
    const all: unknown[] = [];
    for (const o of await this.api.listOlder(key)) all.push(await this.api.oneOlder(key, o.name));
    return all;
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
    return { kind: 'found', record, source, older: a.older, ...(source === 'file' ? { base: record.savedAt ?? '' } : {}), ...(a.instead ? { instead: a.instead } : {}) };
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

  /** The demo's file holds these edits, only what the record says of other ones is out of date. It is written
   *  once more, and nobody is told should that fail: the same is found out again the next time. */
  note(key: string, file: string, content: SavedProject, facts: Pick<SavedProject, 'demo' | 'savedAt' | 'savedBy'>): void {
    const e = this.entry(key, file);
    e.latest = JSON.stringify(content);
    e.marked = { ...content, ...facts };
    this.start(e);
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

/** Who has something to save: the project its edits, the render queue its list. */
const savers = new Set<() => Promise<void>>();

export function onFlushProjectSaves(fn: () => Promise<void>): void {
  savers.add(fn);
}

/** Save what is waiting and wait until it is written, for example before the page is loaded again.
 *  Rejects, with a sentence, when it could not be written. */
export async function flushProjectSaves(): Promise<void> {
  await Promise.all([...savers].map((save) => save()));
}
