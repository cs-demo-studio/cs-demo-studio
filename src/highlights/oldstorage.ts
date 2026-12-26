// The edits that versions before 3.2 kept in the browser's IndexedDB: the database "kzds-projects"
// (1.2 to 3.1, record versions 2 to 6) and "kzds-highlights" (1.0 and 1.1). They are only read. Nothing
// here writes, upgrades or deletes them, or makes them on a PC that never had them: an older copy of
// the program on the same PC keeps its own state, and going back to it works.
//
// Those versions kept a record under the path of the demo, or under the bare file name of one that was
// dropped into the window, and forgot it when the file was moved, renamed or opened the other way.
// So every record is looked at, and all that belong to the open demo are found (closeness).
import type { DemoTimeline } from '../contract/types.ts';
import { convertOldRecord, type OldSavedHighlights } from './convert.ts';
import { checkProject, RECORD_VERSION, recordVersion, workIn, type SavedProject } from './record.ts';
import type { Highlight } from './types.ts';

const PROJECTS_DB = 'kzds-projects';
const HIGHLIGHTS_DB = 'kzds-highlights';
const STORE = 'demos';

/** The old storage could not be read (which is not the same as "nothing there"). */
export class OldStorageError extends Error {}

function unreadable(cause: unknown): OldStorageError {
  console.warn('[edits] the browser storage could not be read', cause);
  return new OldStorageError('The place where versions before 3.2 kept them could not be opened. Is the disk full?');
}

/** Longest wait for an answer of the browser storage (ms). One that never answers must not keep the
 *  clips of the demo away for good. */
const ANSWER_MS = 8_000;

function inTime<T>(p: Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(unreadable('no answer')), ANSWER_MS);
    p.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

/** The open demo, as the old records can be compared with it. */
export interface DemoToFind {
  /** The path from the demo list, or the file name of a demo that was dropped into the window. */
  path: string;
  fileName: string;
  tl: DemoTimeline;
  /** The clips found in it. */
  detected: readonly Highlight[];
}

export type OldEdits =
  /** `best` is what 3.1 showed when the demo was opened from this place, and if it had nothing there,
   *  the record with the most work in it. `converted`: a 1.x record that was converted just now.
   *  `others` belong to this demo too, as they were saved (1.x ones converted). */
  | { kind: 'found'; best: SavedProject; converted: boolean; others: unknown[] }
  | { kind: 'newer'; raw: unknown }
  /** There is a record, but something in it cannot be used. */
  | { kind: 'broken'; raw: unknown };

/** Hand every record of a database to `each`. A database that is not there has none. */
function scan(name: string, each: (key: string, value: unknown) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const fail = (err: unknown): void => reject(unreadable(err));
    let absent = false;
    try {
      const req = indexedDB.open(name);
      // it was not there: do not make it
      req.onupgradeneeded = () => { absent = true; req.transaction?.abort(); };
      req.onerror = () => { if (absent) resolve(); else fail(req.error); };
      req.onsuccess = () => {
        const db = req.result;
        const done = (end: () => void): void => { db.close(); end(); };
        db.onversionchange = () => db.close();
        try {
          if (!db.objectStoreNames.contains(STORE)) { done(resolve); return; }
          const cursor = db.transaction(STORE, 'readonly').objectStore(STORE).openCursor();
          cursor.onerror = () => done(() => fail(cursor.error));
          cursor.onsuccess = () => {
            const c = cursor.result;
            if (!c) { done(resolve); return; }
            // (an exception in here would end the walk without an answer)
            try { each(String(c.key), c.value); } catch (err) { console.warn('[edits] an old record was passed over', err); }
            c.continue();
          };
        } catch (err) { done(() => fail(err)); }
      };
    } catch (err) { fail(err); }
  });
}

const samePath = (a: string, b: string): boolean => a.replaceAll('/', '\\').toLowerCase() === b.replaceAll('/', '\\').toLowerCase();

/** The moments of kills that a record names (in the ids of its clips), as [player, time]. */
function killsNamed(raw: Record<string, unknown>): { slot: number; time: number; clutch: boolean }[] {
  const keys = (x: unknown): string[] => (x && typeof x === 'object' ? Object.keys(x) : []);
  const list = (x: unknown): unknown[] => (Array.isArray(x) ? x : []);
  const ids = [
    ...list((raw.movie as { items?: unknown } | undefined)?.items).map((it) => String((it as { clipId?: unknown } | null)?.clipId)),
    ...keys(raw.drafts), ...keys(raw.trims), ...keys(raw.edits), ...list(raw.checked).map(String), ...list(raw.discarded).map(String),
  ];
  return ids.flatMap((id) => {
    const m = /^auto:(\d+):\d+:([a-z]+):(-?\d+(?:\.\d+)?)$/.exec(id);
    return m ? [{ slot: Number(m[1]), time: Number(m[3]), clutch: m[2] === 'clutch' }] : [];
  });
}

/** How many kills a record names, and how many of them are in the demo. */
function killsInDemo(raw: Record<string, unknown>, tl: DemoTimeline): { named: number; there: number } {
  const named = killsNamed(raw);
  // (a clutch starts with the death of the last teammate, whoever killed him)
  const there = named.filter((n) => tl.kills.some((k) => Math.abs(k.time - n.time) < 0.05 && (n.clutch || k.killer === n.slot)));
  return { named: named.length, there: there.length };
}

/**
 * How a stored record belongs to the open demo, the closest first, or null when it is another demo's:
 * 1 kept under this path, 2 under the same path in other letter case, 3 under the bare file name,
 * 4 under another path with the same file name (all of the same length, to half a second; a record
 * that is only found by the name must not name kills of which none is in this demo); 5 under another
 * name but of exactly the same length, or of nearly the same with every kill it names in this demo (it
 * was renamed); 6 under this path or name and shorter, with every kill it names in this demo (it was
 * opened while the game was still recording it).
 */
function closeness(key: string, raw: Record<string, unknown>, demo: DemoToFind): number | null {
  const { fileName, endTime } = raw;
  const end = demo.tl.info.endTime;
  if (typeof fileName !== 'string' || typeof endTime !== 'number') return null;
  const near = Math.abs(endTime - end) <= 0.5;
  const here = samePath(key, demo.path), byName = samePath(key, demo.fileName);
  const { named, there } = killsInDemo(raw, demo.tl);
  if (near && samePath(fileName, demo.fileName)) {
    if (named && !there && !(here && /[\\/]/.test(key))) return null;
    return key === demo.path ? 1 : here ? 2 : byName ? 3 : 4;
  }
  if (!near && !(endTime < end && (here || byName))) return null;
  if (near) return (Math.abs(endTime - end) < 1e-6 ? !named || there > 0 : named > 1 && there === named) ? 5 : null;
  return named > 0 && there === named ? 6 : null;
}

/** The edits that versions before 3.2 saved for this demo; null when there are none. Rejects with an
 *  OldStorageError when that cannot be told. */
export async function findOldEdits(demo: DemoToFind): Promise<OldEdits | null> {
  if (typeof indexedDB === 'undefined') return null;
  const names = new Set([PROJECTS_DB, HIGHLIGHTS_DB]);
  try {
    // (a browser that has no such list: opening finds out)
    const there = indexedDB.databases ? await inTime(indexedDB.databases()) : null;
    if (there) for (const n of [...names]) if (!there.some((d) => d.name === n)) names.delete(n);
  } catch (err) { if (err instanceof OldStorageError) throw err; /* else opening finds out */ }

  const hits: { raw: unknown; close: number; converted: boolean; text: string; project: SavedProject | null }[] = [];
  const taken = new Set<string>();
  /** `read` makes a project of the record; what it cannot read counts as broken, not as missing. */
  const hit = (key: string, raw: Record<string, unknown>, converted: boolean, read: () => SavedProject | null): void => {
    const close = closeness(key, raw, demo);
    if (close === null) return;
    taken.add(key);
    let project: SavedProject | null = null;
    try { project = read(); } catch (err) { console.error('[edits] an old record could not be read', err); }
    hits.push({ raw: converted ? project ?? raw : raw, close, converted, text: JSON.stringify(raw), project });
  };
  if (names.has(PROJECTS_DB)) {
    await inTime(scan(PROJECTS_DB, (key, value) => {
      if (recordVersion(value) !== null) hit(key, value as Record<string, unknown>, false, () => checkProject(value));
    }));
  }
  if (names.has(HIGHLIGHTS_DB)) {
    await inTime(scan(HIGHLIGHTS_DB, (key, value) => {
      const v = value as Partial<OldSavedHighlights> | null;
      // (1.2 and later converted a record when they opened its demo: then theirs is the one that counts)
      if (!v || v.version !== 1 || !v.edits || typeof v.edits !== 'object' || !Array.isArray(v.manual) || taken.has(key)) return;
      hit(key, v as Record<string, unknown>, true, () => (
        convertOldRecord(v as OldSavedHighlights, demo.detected, demo.tl.info.startTime, demo.tl.info.endTime)));
    }));
  }
  const newer = hits.find((h) => (recordVersion(h.raw) ?? 0) > RECORD_VERSION);
  if (newer) return { kind: 'newer', raw: newer.raw };
  const work = (h: { project: SavedProject | null }): number => (h.project ? workIn(h.project) : -1);
  // what the user knows comes first, however much there is elsewhere
  const place = (h: (typeof hits)[number]): number => (h.close <= 2 && work(h) > 0 ? h.close : 3);
  hits.sort((a, b) => place(a) - place(b) || work(b) - work(a) || a.close - b.close);
  const [best, ...others] = hits;
  if (!best) return null;
  if (!best.project) return { kind: 'broken', raw: best.raw };
  const texts = new Set([best.text]);
  return {
    kind: 'found',
    best: best.project,
    converted: best.converted,
    others: others.filter((h) => work(h) !== 0 && !texts.has(h.text) && !!texts.add(h.text)).map((h) => h.raw),
  };
}
