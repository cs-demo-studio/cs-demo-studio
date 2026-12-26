// Saved edits, one JSON file per demo: <data folder>/edits/<key>.json. The key is made from what is
// in the demo (src/core/demoid.ts), so nothing here depends on where the demo is or what it is called.
//
// These files are a person's work:
// - a file is replaced in one step (writeFileSafely), so a crash or a full disk leaves the old one;
// - before the first change in a run of the program, and then at most every ten minutes, the version
//   that is about to be replaced is kept as edits/older/<key>/<date and time>.json. The newest 20
//   stay, and the ones that versions before 3.2 made, which have no date: they are other edits of the demo,
//   not earlier states of these. The page can ask for a version to be kept at any time (keep=1, or keepnext=1
//   for the one it sends), and it also happens when the file on disk is not the one the page last saw
//   (two windows on one demo);
// - before much of the work is taken away, the fullest state since the last version that was kept is kept
//   too, whenever that was, and also when the work goes piece by piece (see "much less than before");
// - a file that is damaged is put aside, and the newest older version that can be read is answered in
//   its place;
// - a file made by a newer version of the program is never replaced.
//
// What is in a record is the page's business (src/highlights/record.ts). Here it only has to be a
// JSON object with a version number.
import type { IncomingMessage, ServerResponse } from 'node:http';
import { constants, promises as fsp } from 'node:fs';
import path from 'node:path';
import { plainFileError, readJsonFile, renameWithRetry, writeFileSafely } from './files.ts';
import { DATA_DIR } from './paths.ts';

export const EDITS_DIR = path.join(DATA_DIR, 'edits');

/** How many older versions of a demo's edits stay, and how often one is kept while a demo is edited. */
export const OLDER_KEPT = 20;
export const KEEP_EVERY_MS = 10 * 60_000;
/** The largest record that is taken (a long movie with many camera keys is about 1 MB). */
const MAX_BYTES = 32 * 1024 * 1024;
const BODY_WAIT_MS = 15_000;

const KEY = /^[0-9a-f]{32}(-\d{1,7})?$/;
const SHORT_KEY_FILE = /^([0-9a-f]{32}-\d{1,7})\.json$/;
const OLDER_NAME = /^\d{4}-\d{2}-\d{2}-\d{6}-\d{3}(-\d{1,4})?$/;

/** A saved project as far as this module looks at it. */
interface SavedRecord { version: number; savedAt?: unknown; movie?: unknown; manual?: unknown; trims?: unknown; drafts?: unknown; discarded?: unknown }

/** An older version as the list shows it. */
export interface OlderVersion {
  name: string;
  /** When it was saved (ISO), null for edits made with a version before 3.2, which did not say. */
  date: string | null;
  /** Clips on the movie timeline, and how many different clips they were cut from. */
  items: number;
  clips: number;
  /** Clips that are not in the movie and not as the program found them either: added by hand, trimmed,
   *  with an edit that waits, thrown away. */
  others: number;
  /** For one without a date: when it was found (ISO). It was made before that. */
  found?: string;
}

/** What is saved for a demo. `instead` is set when the file itself was damaged or gone: the record is
 *  the newest older version then, and this says of when. */
export type LoadedEdits =
  | { state: 'found'; record: unknown; older: number; instead?: { why: 'damaged' | 'gone'; date: string | null } }
  | { state: 'none'; damaged?: true };

class EditsError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

const NEWER = 'The edits of this demo were made with a newer version of the program. They stay as they are.';
const TOO_LARGE = 'The edits of this demo are too large to be saved.';
const NOT_EDITS = 'These are no saved edits.';

const codeOf = (err: unknown): string => (err as NodeJS.ErrnoException | undefined)?.code ?? '';
const sleep = (ms: number) => new Promise<void>((r) => { setTimeout(r, ms); });

const fileOf = (key: string): string => path.join(EDITS_DIR, `${key}.json`);
const olderDir = (key: string): string => path.join(EDITS_DIR, 'older', key);
const olderFile = (key: string, name: string): string => path.join(olderDir(key), `${name}.json`);

function isRecord(v: unknown): v is SavedRecord {
  return !!v && typeof v === 'object' && !Array.isArray(v) && Number.isInteger((v as SavedRecord).version) && (v as SavedRecord).version > 0;
}

// ------------------------------------------------------------------ one demo at a time

const turns = new Map<string, Promise<unknown>>();

/** Everything done with the files of one demo happens one after the other, in the order it was asked for. */
function inTurn<T>(key: string, work: () => Promise<T>): Promise<T> {
  const p = (turns.get(key) ?? Promise.resolve()).then(work, work);
  turns.set(key, p);
  void p.catch(() => {}).then(() => { if (turns.get(key) === p) turns.delete(key); });
  return p;
}

// ------------------------------------------------------------------ reading

/** Why the edits could not be read. (The files have no names a person knows: the folder has.) */
function readProblem(err: unknown): string {
  switch (codeOf(err)) {
    case 'EACCES': case 'EPERM': return `Windows does not let the program read ${EDITS_DIR}.`;
    case 'EBUSY': return 'Another program is using the file they are in.';
    default: return plainFileError(err, EDITS_DIR);
  }
}

/** A record on disk. A file that holds none is put aside; one that cannot be read or put aside is an
 *  error, so nobody takes it for "no edits". */
async function readRecord(file: string): Promise<{ kind: 'found'; record: SavedRecord } | { kind: 'none' } | { kind: 'damaged' }> {
  for (let pause = 50; ; pause *= 2) {
    const r = await readJsonFile(file);
    if (r.kind === 'none') return r;
    if (r.kind === 'failed') {
      // a virus scanner or a backup has it for a moment
      if (['EBUSY', 'EPERM', 'EACCES'].includes(codeOf(r.error)) && pause <= 400) { await sleep(pause); continue; }
      throw new EditsError(500, readProblem(r.error));
    }
    if (r.kind === 'found' && isRecord(r.value)) return { kind: 'found', record: r.value };
    let aside = r.kind === 'damaged' && r.keptAs !== null;
    if (r.kind === 'found') {
      // JSON, but not a record
      try { await renameWithRetry(file, `${file.replace(/\.json$/, '')}.damaged.json`, 1_000); aside = true; } catch { /* said below */ }
    }
    if (!aside) throw new EditsError(500, 'The file they are in is damaged, and another program is using it.');
    return { kind: 'damaged' };
  }
}

/** The names of a demo's older versions, newest first. */
async function olderNames(key: string): Promise<string[]> {
  let names: string[];
  try {
    names = await fsp.readdir(olderDir(key));
  } catch (err) {
    if (codeOf(err) === 'ENOENT') return [];
    throw new EditsError(500, readProblem(err));
  }
  return names.filter((n) => n.endsWith('.json')).map((n) => n.slice(0, -5)).filter((n) => OLDER_NAME.test(n)).sort().reverse();
}

/** How many there are, for a page that has its answer already: it is not worth an error. */
const countOlder = (key: string): Promise<number> => olderNames(key).then((n) => n.length, () => 0);

const dateOf = (r: SavedRecord): string | null => (typeof r.savedAt === 'string' && Number.isFinite(Date.parse(r.savedAt)) ? r.savedAt : null);

export function loadEdits(key: string): Promise<LoadedEdits> {
  return inTurn(key, async () => {
    const now = await readRecord(fileOf(key));
    if (now.kind === 'found') return { state: 'found', record: now.record, older: await countOlder(key) };
    const names = await olderNames(key);
    let best: SavedRecord | null = null;
    for (const name of names) {
      try {
        const o = await readRecord(olderFile(key, name));
        if (o.kind !== 'found') continue;
        best ??= o.record;
        // (one without a date holds other edits: only when there is nothing else)
        if (dateOf(o.record) === null) continue;
        best = o.record;
        break;
      } catch (err) { console.warn('[edits] an older version could not be read', err); }
    }
    if (best) return { state: 'found', record: best, older: names.length, instead: { why: now.kind === 'damaged' ? 'damaged' : 'gone', date: dateOf(best) } };
    return now.kind === 'damaged' ? { state: 'none', damaged: true } : { state: 'none' };
  });
}

/** The keys of the demos that were shorter than 1 MiB when they were edited (they may have grown since). */
export async function shortKeys(): Promise<string[]> {
  let names: string[];
  try {
    names = await fsp.readdir(EDITS_DIR);
  } catch (err) {
    if (codeOf(err) === 'ENOENT') return [];
    throw new EditsError(500, readProblem(err));
  }
  return names.map((n) => SHORT_KEY_FILE.exec(n)?.[1]).filter((k) => k !== undefined);
}

const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const keys = (v: unknown): string[] => (v && typeof v === 'object' && !Array.isArray(v) ? Object.keys(v) : []);
const of = (v: unknown, field: string): unknown => (v as Record<string, unknown> | null | undefined)?.[field];

/** How much is in a record, in clips. */
function countClips({ movie, manual, trims, drafts, discarded }: SavedRecord): Pick<OlderVersion, 'items' | 'clips' | 'others'> {
  const items = list(of(movie, 'items')).map((it) => of(it, 'clipId')), clips = new Set(items);
  const others = [...list(manual).map((h) => of(h, 'id')), ...keys(trims), ...keys(drafts), ...list(discarded)].filter((id) => !clips.has(id));
  return { items: items.length, clips: clips.size, others: new Set(others).size };
}

export async function listOlder(key: string): Promise<OlderVersion[]> {
  const out: OlderVersion[] = [];
  for (const name of await olderNames(key)) {
    try {
      const r = await readRecord(olderFile(key, name));
      if (r.kind !== 'found') continue;
      const date = dateOf(r.record), found = name.replace(/^(.{10})-(..)(..)(..)-(...).*$/, '$1T$2:$3:$4.$5Z');
      out.push({ name, date, ...countClips(r.record), ...(date === null ? { found } : {}) });
    } catch (err) { console.warn('[edits] an older version could not be read', err); }
  }
  return out;
}

export async function oneOlder(key: string, name: string): Promise<unknown> {
  const r = await readRecord(olderFile(key, name));
  if (r.kind !== 'found') throw new EditsError(404, 'This earlier version is not there any more.');
  return r.record;
}

// ------------------------------------------------------------------ writing

/** Why a file could not be written. When the new one was written next to it and only could not take its
 *  place, Windows says "not permitted" also for a file that another program has open. */
async function writeProblem(err: unknown, file: string): Promise<string> {
  const e = err as NodeJS.ErrnoException;
  if (e?.syscall !== 'rename' || !['EPERM', 'EACCES'].includes(codeOf(e))) return plainFileError(err, EDITS_DIR);
  const writable = await fsp.access(file, constants.W_OK).then(() => true, () => false);
  return writable ? 'Another program is using the file they are saved in. If this stays, close that program.' : `Windows does not let the program write to ${EDITS_DIR}.`;
}

/** When a version of a demo's edits was last kept, or its file was made (ms). */
const keptAt = new Map<string, number>();

/** "2026-12-26-184205-317": the time a version was saved (UTC), as its file name. */
function olderName(savedAt: string | null): string {
  let t = savedAt === null ? NaN : Date.parse(savedAt);
  if (!(t > 0 && t < Date.UTC(10_000, 0))) t = Date.now();
  const iso = new Date(t).toISOString();
  return `${iso.slice(0, 10)}-${iso.slice(11, 19).replaceAll(':', '')}-${iso.slice(20, 23)}`;
}

/** Whether an older version says when it was saved, by its file, as far as that was looked up. */
const isDated = new Map<string, boolean>();

/** An older version that may go when there are newer ones: it says when it was saved, so it is not of a version
 *  before 3.2. (One that cannot be read at the moment stays.) */
async function mayGo(file: string): Promise<boolean> {
  let dated = isDated.get(file);
  if (dated === undefined) {
    try { dated = dateOf(JSON.parse(await fsp.readFile(file, 'utf8')) as SavedRecord) !== null; } catch { return false; }
    isDated.set(file, dated);
  }
  return dated;
}

/** Keeps a version among the older ones and lets the ones over OLDER_KEPT go. Returns its file, or
 *  null when the same version is there already. */
async function keepOlder(key: string, record: SavedRecord): Promise<string | null> {
  const text = JSON.stringify(record);
  const base = olderName(dateOf(record));
  const names = await olderNames(key);
  let name = base;
  for (let n = 2; names.includes(name); n++) {
    if (await fsp.readFile(olderFile(key, name), 'utf8').catch(() => '') === text) return null;
    name = `${base}-${n}`;
  }
  const file = olderFile(key, name);
  await writeFileSafely(file, text);
  if (names.length < OLDER_KEPT) return file;
  let n = 0;
  for (const old of [...names, name].sort().reverse()) {
    // (the one that was kept just now stays, also when its state is the oldest)
    if (!await mayGo(olderFile(key, old)) || ++n <= OLDER_KEPT || old === name) continue;
    await fsp.rm(olderFile(key, old), { force: true }).catch(() => {});
  }
  return file;
}

// ------------------------------------------------------------------ much less than before
//
// Somebody keeps clips for some minutes, takes everything off by mistake and closes the program: undo is gone
// then, and ten minutes were not over. So the fullest state since the last version that was kept is
// remembered (in memory, nothing more is written), and it is kept before a state with much less in it takes
// its place. Going down piece by piece is one emptying: once the fullest state is kept, a later one only counts
// when it has something that is not in the kept one.

/** How much is in a record: pieces in the movie; clips that were added, trimmed or edited; and what was done
 *  inside them (effects and their keys, speed points, transitions, markers). */
interface Amount { movie: number; clips: number; inside: number }
const KINDS = ['movie', 'clips', 'inside'] as const;
/** This much at least has to go, so that a clip or an effect more or less is no more than editing. */
const LEAST: Amount = { movie: 2, clips: 2, inside: 8 };
/** Somebody who tries things out makes a movie and empties it many times, and must not fill all places with that: in
 *  the time of one ordinary version, no more than this many are kept that have at least as much in them, and
 *  fewer of small ones (less than SMALL in them) and of a clip that was made raw again. */
const MOST = 6, MOST_SMALL = 3, SMALL = 5;

interface State { record: SavedRecord; amount: Amount }
const sizeOf = ({ amount: a }: State): number => a.movie + a.clips + a.inside;

interface Fullest {
  /** For each kind, the state with the most of it that no kept version covers. */
  top: { [K in keyof Amount]?: State };
  /** What is in the versions that were kept last (thingsIn); null when none was in this run. */
  kept: Set<string> | null;
  /** The versions that were kept because much was going: when (ms), and how much is in them. */
  lately: { at: number; size: number }[];
}
const fullest = new Map<string, Fullest>();

const waitingIn = (drafts: unknown): [string, unknown][] => keys(drafts).flatMap((id) => list(of(drafts, id)).map((x): [string, unknown] => [id, x]));

function stateOf(record: SavedRecord): State {
  const { movie, manual, trims, drafts } = record;
  const items = list(of(movie, 'items')), waiting = waitingIn(drafts).map(([, x]) => x);
  const done = (x: unknown): number => (
    list(of(x, 'effects')).reduce<number>((n, e) => n + 1 + list(of(e, 'keys')).length, 0) + list(of(of(x, 'speed'), 'points')).length
    + (of(x, 'transitionIn') && of(x, 'transitionIn') !== 'cut' ? 1 : 0) + list(of(x, 'markers')).length);
  const once = new Set<unknown>(), clips = new Set<unknown>([...list(manual).map((h) => of(h, 'id')), ...keys(trims), ...keys(drafts)]);
  for (const it of items) {
    const id = of(it, 'clipId');
    if (done(it) || once.has(id)) clips.add(id);
    once.add(id);
  }
  return { record, amount: { movie: items.length, clips: clips.size, inside: [...items, ...waiting].reduce<number>((n, x) => n + done(x), 0) + list(of(movie, 'markers')).length } };
}

/** Everything that is in a record, each thing as a text: the pieces of the clips (in the movie or waiting), their
 *  effects and speeds, clips that were added, trims. */
function thingsIn({ movie, manual, trims, drafts }: SavedRecord): Set<string> {
  const text = (...v: unknown[]): string => JSON.stringify(v, (k, x: unknown) => (k === 'id' ? undefined : x));
  const piece = ([clip, x]: [unknown, unknown]): string[] => [
    text('piece', clip, of(x, 'start'), of(x, 'end'), of(x, 'transitionIn') ?? 'cut'), ...of(x, 'speed') ? [text('speed', clip, of(x, 'speed'))] : [],
    ...list(of(x, 'effects')).map((e) => text('effect', clip, e)),
  ];
  return new Set([
    ...[...list(of(movie, 'items')).map((it): [unknown, unknown] => [of(it, 'clipId'), it]), ...waitingIn(drafts)].flatMap(piece),
    ...list(manual).map((h) => text('own', of(h, 'id'), of(h, 'start'), of(h, 'end'))), ...keys(trims).map((id) => text('trim', id, of(trims, id))),
  ]);
}

/** Much of one kind goes when `now` takes the place of `then`: more than half of it. */
const goes = (kind: keyof Amount, then: State | undefined, now: Amount): then is State => (
  !!then && now[kind] < then.amount[kind] / 2 && then.amount[kind] - now[kind] >= LEAST[kind]);

/** The states to keep before one with `now` in it takes the place of the last. */
function muchFuller({ top, lately }: Fullest, now: Amount): State[] {
  // (nothing is left: also of a single clip)
  const all = now.movie + now.clips ? undefined : top.movie ?? top.clips;
  const clips = new Set([all, ...(['movie', 'clips'] as const).map((kind) => (goes(kind, top[kind], now) ? top[kind] : undefined))]);
  const recent = lately.filter((k) => Math.abs(Date.now() - k.at) < KEEP_EVERY_MS);
  return [...new Set([...clips, goes('inside', top.inside, now) ? top.inside : undefined])].filter((s) => s !== undefined)
    .filter((s) => recent.filter((k) => k.size >= sizeOf(s)).length < (clips.has(s) && sizeOf(s) >= SMALL ? MOST : MOST_SMALL));
}

/** These states are among the older versions now: what is no fuller does not have to be. */
function covered(f: Fullest, states: readonly State[]): void {
  f.kept = new Set(states.flatMap((s) => [...thingsIn(s.record)]));
  for (const kind of KINDS) if (states.some((s) => s.amount[kind] >= (f.top[kind]?.amount[kind] ?? 0))) delete f.top[kind];
}

/** `state` is in the file now (or was, and its copy had to go again: `anew`). */
function remember(f: Fullest, state: State, anew = false): void {
  if (anew) f.kept = null;
  let isNew: boolean | undefined;
  for (const kind of KINDS) {
    const t = f.top[kind], n = state.amount[kind];
    if (t ? n < t.amount[kind] : !n) continue;
    if (t || (isNew ??= !f.kept || [...thingsIn(state.record)].some((x) => !f.kept!.has(x)))) f.top[kind] = state;
  }
}

export interface SaveOptions {
  /** Keep the version that is replaced, whenever the last one was kept. */
  keep?: boolean;
  /** Keep this version when it is replaced (edits that came from an older version of the program). */
  keepNext?: boolean;
  /** `savedAt` of the version the page last read or wrote ('' for none, undefined: it does not say). */
  base?: string;
}

/** Replaces the saved edits of a demo. Answers how many older versions there are then. */
async function replaceEdits(key: string, record: unknown, opts: SaveOptions): Promise<{ older: number }> {
  if (!isRecord(record)) throw new EditsError(400, NOT_EDITS);
  const file = fileOf(key);
  const now = await readRecord(file), next = stateOf(record);
  const full = fullest.get(key) ?? { top: {}, kept: null, lately: [] };
  fullest.set(key, full);
  // the same save sent twice (its answer got lost, or the page was closing) replaces nothing
  const saved = now.kind === 'found' ? dateOf(now.record) : null, again = saved !== null && saved === dateOf(record);
  const kept: State[] = [];
  /** The copy of the version that is replaced, when the edits need its room on the disk more. */
  let spare: { file: string; state: State } | null = null;
  if (now.kind === 'found') {
    if (now.record.version > record.version) throw new EditsError(409, NEWER);
    const last = keptAt.get(key);
    const strange = opts.base !== undefined && opts.base !== (saved ?? '');
    // the page sends the version it last saw once more, without a mark; another window has saved since
    if (strange && opts.base === dateOf(record)) return { older: await countOlder(key) };
    if (!again && (opts.keep || strange || last === undefined || Math.abs(Date.now() - last) >= KEEP_EVERY_MS)) {
      const state = stateOf(now.record), { items, others } = countClips(now.record);
      try {
        // (one with nothing in it is not worth a place)
        if (opts.keep || items || others) {
          const made = await keepOlder(key, now.record);
          kept.push(state);
          covered(full, kept);
          if (made && !muchFuller({ top: { movie: state, clips: state, inside: state }, kept: null, lately: [] }, next.amount).length) spare = { file: made, state };
        }
        keptAt.set(key, Date.now());
      } catch (err) {
        // the newest state is worth more than an older copy: go on
        console.warn('[edits] the version before this one could not be kept', err);
        remember(full, state);
      }
    }
  }
  if (!again) {
    for (const state of muchFuller(full, next.amount)) {
      // (not without it: what is in the file is worth more than the little that is left)
      let made: string | null;
      try { made = await keepOlder(key, state.record); } catch (err) { throw err instanceof EditsError ? err : new EditsError(500, await writeProblem(err, file)); }
      kept.push(state);
      covered(full, kept);
      if (made) full.lately.push({ at: Date.now(), size: sizeOf(state) });
    }
  }
  const text = JSON.stringify(record);
  try {
    await writeFileSafely(file, text).catch(async (err: unknown) => {
      if (codeOf(err) !== 'ENOSPC' || !spare) throw err;
      await fsp.rm(spare.file, { force: true });
      keptAt.delete(key);
      remember(full, spare.state, true);
      await writeFileSafely(file, text);
    });
  } catch (err) {
    throw new EditsError(500, await writeProblem(err, file));
  }
  if (!again) remember(full, next);
  // what was made just now is not worth an older version at the next change, unless the page says so
  if (opts.keepNext) keptAt.delete(key);
  else if (now.kind !== 'found') keptAt.set(key, Date.now());
  return { older: await countOlder(key) };
}

/** Adds a version that was found elsewhere (the browser storage of 3.1 and older) to the older ones. */
async function addToOlder(key: string, record: unknown): Promise<{ older: number }> {
  if (!isRecord(record)) throw new EditsError(400, NOT_EDITS);
  const text = JSON.stringify(record);
  let there = false;
  for (const name of await olderNames(key)) there ||= await fsp.readFile(olderFile(key, name), 'utf8').catch(() => '') === text;
  if (!there) await keepOlder(key, record);
  return { older: await countOlder(key) };
}

export const saveEdits = (key: string, record: unknown, opts: SaveOptions = {}) => inTurn(key, () => replaceEdits(key, record, opts));
export const addOlder = (key: string, record: unknown) => inTurn(key, () => addToOlder(key, record));

/** Resolves when nothing is being read or written any more. */
export async function editsSettled(): Promise<void> {
  while (turns.size) await Promise.allSettled([...turns.values()]);
}

// ------------------------------------------------------------------ routes

function sendJson(res: ServerResponse, code: number, body: unknown): void {
  res.statusCode = code;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  // JSON only: another site cannot send that without a CORS preflight, which is never allowed
  if (!/^application\/json\b/i.test(req.headers['content-type'] ?? '')) throw new EditsError(415, 'The body must be JSON (Content-Type: application/json)');
  if (Number(req.headers['content-length'] ?? 0) > MAX_BYTES) throw new EditsError(413, TOO_LARGE);
  const chunks: Buffer[] = [];
  let n = 0;
  // the demo's other requests wait for this one: a body that stops coming must not hold them up
  const stalled = setTimeout(() => req.destroy(new Error('the rest of the request did not come')), BODY_WAIT_MS);
  try {
    for await (const c of req) {
      n += (c as Buffer).length;
      if (n > MAX_BYTES) throw new EditsError(413, TOO_LARGE);
      chunks.push(c as Buffer);
    }
  } finally {
    clearTimeout(stalled);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new EditsError(400, 'Body must be JSON'); }
}

/** GET and PUT /api/edits, GET and POST /api/edits/older, GET /api/edits/keys. */
export async function editsRoutes(req: IncomingMessage, res: ServerResponse, url: URL): Promise<boolean> {
  const what = url.pathname;
  if (what !== '/api/edits' && !what.startsWith('/api/edits/')) return false;
  const method = req.method ?? 'GET';
  try {
    if (what === '/api/edits/keys') {
      if (method !== 'GET') throw new EditsError(405, 'GET only');
      sendJson(res, 200, await shortKeys());
      return true;
    }
    if (what !== '/api/edits' && what !== '/api/edits/older') throw new EditsError(404, `unknown endpoint ${what}`);
    const key = url.searchParams.get('key') ?? '';
    if (!KEY.test(key)) throw new EditsError(400, 'This is not the key of a demo.');
    const name = url.searchParams.get('name');
    if (what === '/api/edits') {
      if (method === 'GET') sendJson(res, 200, await loadEdits(key));
      else if (method === 'PUT') {
        // the turn is taken now, not when the whole body is there: the save that was sent last wins
        const q = url.searchParams;
        const opts = { keep: q.get('keep') === '1', keepNext: q.get('keepnext') === '1', base: q.get('base') ?? undefined };
        sendJson(res, 200, await inTurn(key, async () => replaceEdits(key, await readJson(req), opts)));
      } else throw new EditsError(405, 'GET or PUT');
    } else if (method === 'POST') sendJson(res, 200, await inTurn(key, async () => addToOlder(key, await readJson(req))));
    else if (method !== 'GET') throw new EditsError(405, 'GET or POST');
    else if (name === null) sendJson(res, 200, await listOlder(key));
    else {
      if (!OLDER_NAME.test(name)) throw new EditsError(400, 'This is not an earlier version.');
      sendJson(res, 200, await oneOlder(key, name));
    }
  } catch (err) {
    if (res.headersSent) { res.end(); return true; }
    if (err instanceof EditsError) sendJson(res, err.status, { error: err.message });
    else sendJson(res, 500, { error: plainFileError(err, EDITS_DIR) });
  }
  return true;
}
