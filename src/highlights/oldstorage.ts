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
// them is read, then every record that lies under a name this demo has or had, wherever that is. Of the
// others the ones that were not there the last time come first (one may be a copy of the demo under another
// name), and then a few of the rest in turns: the game records over the same file name again and again, so a
// place that had another demo's edits may have this one's by now.
import { crc32 } from '../clips/zip.ts';
import type { DemoTimeline } from '../contract/types.ts';
import { convertOldRecord, type OldSavedHighlights } from './convert.ts';
import { asFoundBefore, checkProject, importedIn, RECORD_VERSION, recordVersion, rewrittenBy31, textSum, workIn, workSum, type SavedProject } from './record.ts';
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
/** How long the records of other names may hold up a demo that has a file (ms): the ones that were not there the last
 *  time, and what is left of the shorter time for the rest. Hundreds of ordinary ones are read in that time. The
 *  ones that are left are looked at when it is opened again. */
const OTHERS_MS = 200, AGAIN_MS = 60;

/** The open demo, as the old records can be compared with it. */
export interface DemoToFind {
  /** The path from the demo list, or the file name of a demo that was dropped into the window. */
  path: string;
  fileName: string;
  tl: DemoTimeline;
  /** The clips found in it. */
  detected: readonly Highlight[];
  /** The clips that came with an edits file next to it (importedIn), as far as they are known. A demo file that was
   *  cut out of another demo has one, and no other cut has the same. */
  imported?: readonly string[];
}

/** What is known already for a demo that has a file with edits. */
export interface KnownOld {
  /** Where it had a record, where it was opened from, and what it was called. */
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
  /** Checksums: of its work, of its work after 3.1 wrote it by itself, and of the record as it is. */
  sums: { work: string; by31: string; record: string };
}

export interface OldFinds {
  records: OldRecord[];
  /** Which records there are, of every demo, as far as they were looked at: a mark (markOf) for each, the one that was
   *  looked at longest ago first. Missing when there is no such storage. */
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

/** A kill that a record names: in the id of a found clip, or whole in a clip that was added. */
interface NamedKill { slot: number; time: number; clutch?: boolean; victim?: unknown; headshot?: unknown }

const list = (x: unknown): unknown[] => (Array.isArray(x) ? x : []);

function killsNamed(raw: Record<string, unknown>, { startTime, endTime }: DemoTimeline['info']): { found: NamedKill[]; own: NamedKill[] } {
  const keys = (x: unknown): string[] => (x && typeof x === 'object' ? Object.keys(x) : []);
  const ids = [
    ...list((raw.movie as { items?: unknown } | undefined)?.items).map((it) => String((it as { clipId?: unknown } | null)?.clipId)),
    ...keys(raw.drafts), ...keys(raw.trims), ...keys(raw.edits), ...list(raw.checked).map(String), ...list(raw.discarded).map(String),
  ];
  return {
    found: ids.flatMap((id) => {
      const m = /^auto:(\d+):\d+:([a-z]+):(-?\d+(?:\.\d+)?)$/.exec(id);
      return m ? [{ slot: Number(m[1]), time: Number(m[3]), clutch: m[2] === 'clutch' }] : [];
    }),
    // (a clip that was exported with less than all of its kills still has the others with it)
    own: (list(raw.manual) as (Partial<Highlight> | null)[]).flatMap((h) => (list(h?.kills) as (Partial<Highlight['kills'][number]> | null)[])
      .flatMap((k) => (k && k.time! >= startTime && k.time! <= endTime ? [{ slot: Number(h!.slot), time: k.time!, victim: k.victim, headshot: k.headshot }] : []))),
  };
}

const isInDemo = (n: NamedKill, tl: DemoTimeline): boolean => tl.kills.some((k) => (
  // (a clutch starts with the death of the last teammate, whoever killed him)
  Math.abs(k.time - n.time) < 0.05 && (n.clutch || (k.killer === n.slot && (n.victim ?? k.victim) === k.victim && (n.headshot ?? k.headshot) === k.headshot))));

/**
 * How a stored record belongs to the open demo, the closest first, or null when it is another demo's:
 * 1 kept under this path, 2 under the same path in other letter case, 3 under the bare file name,
 * 4 under another path with the same file name (all of the same length, to half a second; a record
 * that is only found by the name must not name kills of which none is in this demo); 5 under another
 * name but of exactly the same length and not without a kill in common, or of nearly the same with every kill it
 * names in this demo (it was renamed); 6 under this path or file name and shorter, with every kill it names in
 * this demo (it was opened while the game was still recording it).
 *
 * Demo files that were cut out of other demos are often exactly as long as each other, with the kill at the same
 * moment. The clip of the edits file next to each tells them apart.
 */
function closeness(key: string, raw: Record<string, unknown>, demo: DemoToFind): number | null {
  const { fileName, endTime } = raw;
  const end = demo.tl.info.recordedEnd ?? demo.tl.info.endTime;
  if (typeof fileName !== 'string' || typeof endTime !== 'number') return null;
  const near = Math.abs(endTime - end) <= 0.5;
  const here = samePath(key, demo.path), byName = samePath(key, demo.fileName);
  const { found, own } = killsNamed(raw, { ...demo.tl.info, endTime: end }), named = [...found, ...own], there = named.filter((n) => isInDemo(n, demo.tl)).length;
  const cuts = importedIn({ manual: list(raw.manual) as Highlight[] }), mine = demo.imported ?? [];
  const sameCut = cuts.length && mine.length ? cuts.some((id) => mine.includes(id)) : null;
  if (near && samePath(fileName, demo.fileName)) {
    if (!(sameCut ?? (!named.length || there > 0)) && !(here && /[\\/]/.test(key))) return null;
    return key === demo.path ? 1 : here ? 2 : byName ? 3 : 4;
  }
  // (one that was cut out of another demo was never recorded under this name)
  const grown = endTime < end && (here || byName || (!cuts.length && samePath(fileName, demo.fileName)));
  if (sameCut === false || (!near && !grown)) return null;
  if (Math.abs(endTime - end) < 1e-6) return !named.length || there > 0 ? 5 : null;
  if (near) return found.length > 1 && there === named.length ? 5 : null;
  return named.length > 0 && there === named.length ? 6 : null;
}

/** A record as one of the open demo; null when it is another demo's, or none. */
function recordOf(db: string, key: IDBValidKey, value: unknown, demo: DemoToFind): OldRecord | null {
  if (!value || typeof value !== 'object') return null;
  const close = closeness(String(key), value as Record<string, unknown>, demo);
  if (close === null) return null;
  const { detected, tl } = demo, converted = db === HIGHLIGHTS_DB;
  const convert = (v: OldSavedHighlights): SavedProject => convertOldRecord(v, asFoundBefore(detected), tl.info.startTime, tl.info.recordedEnd ?? tl.info.endTime);
  let project: SavedProject | null = null, amount = -1;
  const record = textSum(JSON.stringify(value));
  let sums = { work: record, by31: record, record };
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
      sums = { work: workSum(made, detected), by31: workSum(rewrittenBy31(by31, detected, tl), detected), record };
      amount = workIn(made);
      project = made;
    }
  } catch (err) { console.error('[edits] an old record could not be read', err); }
  return {
    place: placeOf(db, key), close, raw: project && converted ? project : value, project, converted, newer: (recordVersion(value) ?? 0) > RECORD_VERSION, amount, sums,
  };
}

// ---------------------------------------------------------------- looking

const placeOf = (db: string, key: IDBValidKey): string => (db === HIGHLIGHTS_DB ? `1.x:${String(key)}` : String(key));

/** The file name in a place or a key. */
const nameIn = (place: string): string => place.replace(/^1\.x:/, '').replace(/^.*[\\/]/s, '').toLowerCase();

/** A record in a list of the ones that were looked at: five hex digits. */
const MARK = 5;
const markOf = (place: string): string => crc32(new TextEncoder().encode(place)).toString(16).padStart(8, '0').slice(0, MARK);

/** A record in the list of keys. */
interface Listed { from: OldDb; key: IDBValidKey; mark: string }

/** The edits that versions before 3.2 saved for this demo. `known`: it has a file with edits (see above). Rejects
 *  with an OldStorageError when that cannot be told. */
export async function findOldEdits(demo: DemoToFind, known?: KnownOld): Promise<OldFinds> {
  if (typeof indexedDB === 'undefined') return { records: [] };
  return withDbs(async (dbs) => {
    if (!dbs.length) return { records: [] };
    const all: Listed[] = [];
    for (const from of dbs) for (const key of await ask(from, (s) => s.getAllKeys())) all.push({ from, key, mark: markOf(placeOf(from.name, key)) });

    const records: OldRecord[] = [], keys = new Set<string>(), looked = new Set<string>();
    const take = (from: OldDb, key: IDBValidKey, value: unknown): void => {
      looked.add(markOf(placeOf(from.name, key)));
      // (1.2 and later converted a record when they opened its demo: then theirs is the one that counts)
      const r = from.name === HIGHLIGHTS_DB && keys.has(String(key)) ? null : recordOf(from.name, key, value, demo);
      if (r) { keys.add(String(key)); records.push(r); }
    };
    const marks = known?.listed?.match(new RegExp(`.{${MARK}}`, 'g')) ?? [];
    if (known) {
      const read = async (some: readonly Listed[], ms: number): Promise<void> => {
        const until = performance.now() + ms;
        for (const { from, key } of some) if (performance.now() < until) take(from, key, await ask(from, (s) => s.get(key)));
      };
      const names = new Set([demo.path, demo.fileName, ...known.places].map(nameIn)), turn = new Map(marks.map((m, i) => [m, i]));
      const mine = all.filter((x) => names.has(nameIn(String(x.key)))), others = all.filter((x) => !mine.includes(x));
      await read(mine, Infinity);
      const since = performance.now();
      await read(others.filter((x) => !turn.has(x.mark)), OTHERS_MS);
      await read(others.filter((x) => turn.has(x.mark)).sort((a, b) => turn.get(a.mark)! - turn.get(b.mark)!), AGAIN_MS - (performance.now() - since));
    } else for (const from of dbs) await walk(from, (key, value) => take(from, key, value));
    const there = new Set(all.map((x) => x.mark)), before = marks.filter((m) => there.has(m)), rest = before.filter((m) => !looked.has(m));
    // (when all of them were read the order says nothing, and the file does not have to be written for it)
    return { records, listed: (rest.length ? [...rest, ...looked] : [...before, ...[...looked].filter((m) => !before.includes(m))]).join('') };
  });
}
