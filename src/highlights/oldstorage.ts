// The edits that versions before 3.2 kept in the browser's IndexedDB: the database "kzds-projects"
// (1.2 to 3.1, record versions 2 to 6) and "kzds-highlights" (1.0 and 1.1). They are only read. Nothing
// here writes, upgrades or deletes them, or makes them on a PC that never had them: an older copy of
// the program on the same PC keeps its own state, and going back to it works.
//
// Those versions kept a record under the path of the demo, or under the bare file name of one that was
// dropped into the window, and forgot it when the file was moved, renamed or opened the other way.
// So every record is looked at, and all that belong to the open demo are found (closeness).
//
// They may go on working on a demo that has a file with edits by now, so they are asked for whenever a demo
// is opened. For one with a file that must be quick, also next to hundreds of large records: the list of
// them is read, then the records that lie where this demo has or had one, and of the others only the
// ones that were not there the last time. (One of those may be a copy of the demo under another name.)
import { crc32 } from '../clips/zip.ts';
import type { DemoTimeline } from '../contract/types.ts';
import { convertOldRecord, type OldSavedHighlights } from './convert.ts';
import { checkProject, RECORD_VERSION, recordVersion, rewrittenBy31, textSum, workIn, workSum, type SavedProject } from './record.ts';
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
/** How long the records that were not there the last time may hold up a demo that has a file (ms). Hundreds of
 *  ordinary ones are read in that time; the ones that are left are looked at when it is opened again. */
const OTHERS_MS = 200;

/** The open demo, as the old records can be compared with it. */
export interface DemoToFind {
  /** The path from the demo list, or the file name of a demo that was dropped into the window. */
  path: string;
  fileName: string;
  tl: DemoTimeline;
  /** The clips found in it. */
  detected: readonly Highlight[];
}

/** What is known already for a demo that has a file with edits. */
export interface KnownOld {
  /** Where it had a record, and where it was opened from. */
  places: readonly string[];
  /** The records that were looked at before (OldFinds). */
  listed?: string;
}

/** An old record that belongs to the open demo. */
export interface OldRecord {
  /** Where it lies: its key, for one of 1.x with "1.x:" before it. */
  place: string;
  /** How it belongs to the demo (closeness). */
  close: number;
  /** As it was saved (one of 1.x: converted). */
  raw: unknown;
  /** What it says; null when something in it cannot be used, or when a later version made it. */
  project: SavedProject | null;
  newer: boolean;
  /** One of 1.x that was converted just now. */
  converted: boolean;
  /** How much work is in it, -1 when that cannot be told. */
  amount: number;
  /** The checksums of its work: as it is, and as 3.1 writes it by itself. The last one is of the record itself. */
  work: string[];
}

export interface OldFinds {
  records: OldRecord[];
  /** Which records there are, of every demo, as far as they were looked at: a mark (markOf) for each. Missing when
   *  there is no such storage. */
  listed?: string;
}

/** The order in which they are shown: what 3.1 showed when the demo was opened from this place, else the
 *  one with the most work in it. */
export function closestFirst(records: readonly OldRecord[]): OldRecord[] {
  // what the user knows comes first, however much there is elsewhere
  const place = (r: OldRecord): number => (r.close <= 2 && r.amount > 0 ? r.close : 3);
  return [...records].sort((a, b) => place(a) - place(b) || b.amount - a.amount || a.close - b.close);
}

// ---------------------------------------------------------------- the databases

/** A promise for the end of `work`, which has to say `alive` at least every ANSWER_MS. */
function inTime<T>(work: (resolve: (v: T) => void, reject: (err: unknown) => void, alive: () => void) => void): Promise<T> {
  return new Promise((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const end = (how: () => void): void => { clearTimeout(timer); how(); };
    const alive = (): void => { clearTimeout(timer); timer = setTimeout(() => reject(unreadable('no answer')), ANSWER_MS); };
    alive();
    try { work((v) => end(() => resolve(v)), (err) => end(() => reject(unreadable(err))), alive); } catch (err) { end(() => reject(unreadable(err))); }
  });
}

/** Opens a database; null when it is not there. */
function openDb(name: string): Promise<IDBDatabase | null> {
  let late = false;
  return inTime<IDBDatabase | null>((resolve, reject) => {
    const req = indexedDB.open(name);
    let absent = false;
    // it was not there: do not make it
    req.onupgradeneeded = () => { absent = true; req.transaction?.abort(); };
    req.onerror = () => { if (absent) resolve(null); else reject(req.error); };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => db.close();
      if (!late && db.objectStoreNames.contains(STORE)) resolve(db); else { db.close(); resolve(null); }
    };
  }).finally(() => { late = true; });
}

interface OldDb { name: string; db: IDBDatabase }

/** Runs `use` with the databases that are there, and closes them. */
async function withDbs<T>(use: (dbs: OldDb[]) => Promise<T>): Promise<T> {
  // (a browser that has no such list, or cannot tell: opening finds out)
  const there = await inTime<IDBDatabaseInfo[] | null>((resolve) => { void Promise.resolve(indexedDB.databases?.()).then((l) => resolve(l ?? null), () => resolve(null)); });
  const names = [PROJECTS_DB, HIGHLIGHTS_DB].filter((n) => !there || there.some((d) => d.name === n));
  const dbs: OldDb[] = [];
  try {
    for (const name of names) {
      const db = await openDb(name);
      if (db) dbs.push({ name, db });
    }
    return await use(dbs);
  } finally { for (const { db } of dbs) db.close(); }
}

function ask<T>({ db }: OldDb, what: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return inTime((resolve, reject) => {
    const req = what(db.transaction(STORE, 'readonly').objectStore(STORE));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/** Hands every record of a database to `each`, one after the other. */
function walk({ db }: OldDb, each: (key: IDBValidKey, value: unknown) => void): Promise<void> {
  return inTime((resolve, reject, alive) => {
    const cursor = db.transaction(STORE, 'readonly').objectStore(STORE).openCursor();
    cursor.onerror = () => reject(cursor.error);
    cursor.onsuccess = () => {
      const c = cursor.result;
      if (!c) { resolve(); return; }
      alive();
      // (an exception in here would end the walk without an answer)
      try { each(c.key, c.value); } catch (err) { console.warn('[edits] an old record was passed over', err); }
      c.continue();
    };
  });
}

// ---------------------------------------------------------------- whose record it is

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

/** A record as one of the open demo; null when it is another demo's, or none. */
function recordOf(db: string, key: IDBValidKey, value: unknown, demo: DemoToFind): OldRecord | null {
  if (!value || typeof value !== 'object') return null;
  const close = closeness(String(key), value as Record<string, unknown>, demo);
  if (close === null) return null;
  const { detected, tl } = demo, converted = db === HIGHLIGHTS_DB;
  const convert = (v: OldSavedHighlights): SavedProject => convertOldRecord(v, detected, tl.info.startTime, tl.info.endTime);
  let project: SavedProject | null = null, amount = -1;
  // (the same record is the same work, also on a day on which the search finds other clips)
  let work = [textSum(JSON.stringify(value))];
  // what cannot be read counts as broken, not as missing
  try {
    let made: SavedProject | null, by31: SavedProject | null;
    if (converted) {
      const v = value as OldSavedHighlights;
      if (v.version !== 1 || !v.edits || typeof v.edits !== 'object' || !Array.isArray(v.manual)) return null;
      made = convert(v);
      // (3.1 converts only what is on clips it finds)
      const ids = new Set([...detected, ...v.manual].map((h) => h?.id)), checked = Array.isArray(v.checked) ? v.checked : [];
      by31 = convert({ ...v, edits: Object.fromEntries(Object.entries(v.edits).filter(([id]) => ids.has(id))), checked: checked.filter((id) => ids.has(id)) });
    } else if (recordVersion(value) === null) return null;
    else made = by31 = checkProject(value);
    if (made && by31) {
      work = [...new Set([workSum(made, detected), workSum(rewrittenBy31(by31, detected, tl), detected), ...work])];
      amount = workIn(made);
      project = made;
    }
  } catch (err) { console.error('[edits] an old record could not be read', err); }
  return {
    place: placeOf(db, key), close, raw: project && converted ? project : value, project, converted, newer: (recordVersion(value) ?? 0) > RECORD_VERSION, amount, work,
  };
}

// ---------------------------------------------------------------- looking

const placeOf = (db: string, key: IDBValidKey): string => (db === HIGHLIGHTS_DB ? `1.x:${String(key)}` : String(key));

/** A record in a list of the ones that were looked at: five hex digits. */
const MARK = 5;
const markOf = (place: string): string => crc32(new TextEncoder().encode(place)).toString(16).padStart(8, '0').slice(0, MARK);

/** The edits that versions before 3.2 saved for this demo. `known`: it has a file with edits (see above). Rejects
 *  with an OldStorageError when that cannot be told. */
export async function findOldEdits(demo: DemoToFind, known?: KnownOld): Promise<OldFinds> {
  if (typeof indexedDB === 'undefined') return { records: [] };
  return withDbs(async (dbs) => {
    if (!dbs.length) return { records: [] };
    const list: { from: OldDb; key: IDBValidKey; place: string }[] = [];
    for (const from of dbs) for (const key of await ask(from, (s) => s.getAllKeys())) list.push({ from, key, place: placeOf(from.name, key) });

    const records: OldRecord[] = [], keys = new Set<string>(), looked = new Set<string>();
    const take = (from: OldDb, key: IDBValidKey, value: unknown): void => {
      looked.add(placeOf(from.name, key));
      // (1.2 and later converted a record when they opened its demo: then theirs is the one that counts)
      const r = from.name === HIGHLIGHTS_DB && keys.has(String(key)) ? null : recordOf(from.name, key, value, demo);
      if (r) { keys.add(String(key)); records.push(r); }
    };
    if (known) {
      const mine = [demo.path, demo.fileName, ...known.places], marks = known.listed?.match(new RegExp(`.{${MARK}}`, 'g')) ?? [];
      const near = list.filter((x) => mine.some((m) => samePath(m, x.place) || samePath(m, String(x.key))));
      for (const { from, key } of near) take(from, key, await ask(from, (s) => s.get(key)));
      const before = new Set(marks), until = performance.now() + OTHERS_MS;
      for (const { from, key, place } of list) {
        if (looked.has(place)) continue;
        if (before.has(markOf(place))) looked.add(place);
        else if (performance.now() < until) take(from, key, await ask(from, (s) => s.get(key)));
      }
    } else for (const from of dbs) await walk(from, (key, value) => take(from, key, value));
    return { records, listed: list.filter((x) => looked.has(x.place)).map((x) => markOf(x.place)).sort().join('') };
  });
}
