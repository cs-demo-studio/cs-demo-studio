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
// - before much of the work is taken away, the fullest state and the last one before it began to go are
//   kept as well, whenever that is and also when it goes piece by piece (see "much less than before").
//   Their names end with "-full", and they have a few places of their own;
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
/** Of the ones that were kept before much was taken away the newest three stay, and of the others the seven with the
 *  most in them (not one with only a clip or two). Somebody who tries things out makes and empties many movies,
 *  and must push out neither the ordinary versions nor the movie that all began with. */
export const FULL_NEWEST = 3, FULL_LARGEST = 7;
const FEW = 3;
/** The largest record that is taken (a long movie with many camera keys is about 1 MB). */
const MAX_BYTES = 32 * 1024 * 1024;
const BODY_WAIT_MS = 15_000;

const KEY = /^[0-9a-f]{32}(-\d{1,7})?$/;
const SHORT_KEY_FILE = /^([0-9a-f]{32}-\d{1,7})\.json$/;
const OLDER_NAME = /^\d{4}-\d{2}-\d{2}-\d{6}-\d{3}(-\d{1,4})?(-full)?$/;
/** The end of the name of a version that was kept before much was taken away. */
const FULL = '-full';

/** A saved project as far as this module looks at it. */
interface SavedRecord { version: number; savedAt?: unknown; movie?: unknown; manual?: unknown; trims?: unknown; drafts?: unknown; discarded?: unknown; clips?: unknown }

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

/** Keeps a version among the older ones; `full`: because much of it is about to go. `made` is false when the same
 *  version is there already. */
async function keepOlder(key: string, record: SavedRecord, full = false): Promise<{ name: string; made: boolean }> {
  const text = JSON.stringify(record), base = olderName(dateOf(record)), names = await olderNames(key);
  let name = base;
  for (let n = 2; ; n++) {
    const there = names.filter((x) => x === name || x === name + FULL);
    if (!there.length) break;
    for (const x of there) if (await fsp.readFile(olderFile(key, x), 'utf8').catch(() => '') === text) return { name: x, made: false };
    name = `${base}-${n}`;
  }
  if (full) name += FULL;
  await writeFileSafely(olderFile(key, name), text);
  return { name, made: true };
}

/** What was looked up of the older versions, by their files: whether one says when it was saved, and how much is in it. */
const looks = new Map<string, { dated: boolean; size: number }>();

/** One that cannot be read at the moment gives null. */
async function lookAt(file: string): Promise<{ dated: boolean; size: number } | null> {
  let look = looks.get(file);
  if (!look) {
    try {
      const record = JSON.parse(await fsp.readFile(file, 'utf8')) as SavedRecord;
      look = { dated: dateOf(record) !== null, size: sizeOf(amountOf(record)) };
    } catch { return null; }
    looks.set(file, look);
  }
  return look;
}

/** Lets the older versions over the limits go, but none of `mine`: they were kept just now, and one may be the state of
 *  hours ago. One without a date is of a version before 3.2 and stays, and so does one that cannot be read at the moment. */
async function clearOlder(key: string, mine: readonly string[]): Promise<void> {
  const names = await olderNames(key), go: string[] = [];
  const over = async (some: string[], limit: number): Promise<{ name: string; size: number }[]> => {
    const all: { name: string; size: number }[] = [];
    if (some.length > limit) {
      for (const name of some) {
        const look = await lookAt(olderFile(key, name));
        if (look?.dated) all.push({ name, size: look.size });
      }
    }
    return all.slice(limit);
  };
  for (const { name } of await over(names.filter((n) => !n.endsWith(FULL)), OLDER_KEPT)) go.push(name);
  const others = await over(names.filter((n) => n.endsWith(FULL)), FULL_NEWEST);
  const largest = others.filter((x) => x.size >= FEW).sort((a, b) => b.size - a.size).slice(0, FULL_LARGEST);
  for (const x of others) if (!largest.includes(x)) go.push(x.name);
  for (const name of go.filter((n) => !mine.includes(n))) {
    await fsp.rm(olderFile(key, name), { force: true }).catch(() => {});
    looks.delete(olderFile(key, name));
    watched.get(key)?.kept.delete(name);
  }
}

// ------------------------------------------------------------------ much less than before
//
// Somebody keeps clips for some minutes, takes everything off by mistake and closes the program: undo is gone
// then, and ten minutes were not over. So two kinds of states are remembered (in memory, nothing more is
// written) and kept before one with much less in it takes their place:
// - the one with the most in it, of all that no version covers and of the ones since the last version was kept;
// - the last one before the work began to go: after it things were only taken away. A movie that had one clip
//   more at first, and was then put in order and cut, is worth more than what it was before.
// What is only left of a version that was kept is not kept again. One such state is, when it stood for a minute:
// taking clips and pieces off is how a movie is cut, too. So an emptying makes one version or two, however many
// steps it takes and however long.

/** How much is in a record: pieces in the movie; clips that were added, trimmed or edited; what was done inside
 *  them (effects and their keys, speed points, transitions, markers); clips that were thrown away. */
interface Amount { movie: number; clips: number; inside: number; off: number }
const KINDS = ['movie', 'clips', 'inside', 'off'] as const;
/** This much at least has to go, so that a clip or an effect more or less is no more than editing. */
const LEAST: Amount = { movie: 2, clips: 2, inside: 8, off: 5 };
/** One number for all of it: a clip that was worked on counts for more than one that was only ticked. */
const sizeOf = (a: Amount): number => a.movie + 3 * a.clips + a.inside + a.off / 4;

const waitingIn = (drafts: unknown): [string, unknown][] => keys(drafts).flatMap((id) => list(of(drafts, id)).map((x): [string, unknown] => [id, x]));

/** Tells for a piece of a clip its range as a text, '' when it is all of the clip (its rough cut), and null when that is
 *  not known. */
function cutsIn({ manual, trims, clips }: SavedRecord): (clip: unknown, piece: unknown) => string | null {
  const whole = new Map<unknown, [start: unknown, end: unknown]>();
  for (const h of list(clips)) whole.set(of(h, 'id'), [of(h, 'autoStart'), of(h, 'autoEnd')]);
  for (const h of list(manual)) whole.set(of(h, 'id'), [of(h, 'start'), of(h, 'end')]);
  for (const id of keys(trims)) whole.set(id, [of(of(trims, id), 'start'), of(of(trims, id), 'end')]);
  const same = (a: unknown, b: unknown): boolean => Math.abs(Number(a) - Number(b)) < 0.0015;
  return (clip, piece) => {
    const all = whole.get(clip), start = of(piece, 'start'), end = of(piece, 'end');
    return !all ? null : same(all[0], start) && same(all[1], end) ? '' : `${start}-${end}`;
  };
}

function amountOf(record: SavedRecord): Amount {
  const { movie, manual, trims, drafts, discarded } = record, cutOf = cutsIn(record);
  const items = list(of(movie, 'items')), waiting = waitingIn(drafts).map(([, x]) => x);
  const done = (x: unknown): number => (
    list(of(x, 'effects')).reduce<number>((n, e) => n + 1 + list(of(e, 'keys')).length, 0) + list(of(of(x, 'speed'), 'points')).length
    + (of(x, 'transitionIn') && of(x, 'transitionIn') !== 'cut' ? 1 : 0) + list(of(x, 'markers')).length);
  const once = new Set<unknown>(), clips = new Set<unknown>([...list(manual).map((h) => of(h, 'id')), ...keys(trims), ...keys(drafts)]);
  for (const it of items) {
    const id = of(it, 'clipId');
    if (done(it) || cutOf(id, it) || once.has(id)) clips.add(id);
    once.add(id);
  }
  return {
    movie: items.length, clips: clips.size, off: new Set(list(discarded)).size,
    inside: [...items, ...waiting].reduce<number>((n, x) => n + done(x), 0) + list(of(movie, 'markers')).length,
  };
}

/** What is in a record, piece by piece, so that two can be compared. */
interface Content {
  /** The pieces in the movie, in their order. (A piece that is all of its clip is what is left of any other one.) */
  movie: { clip: unknown; cut: string }[];
  /** Each thing that was done, as a text: the pieces of the clips (in the movie or waiting), their effects, keys,
   *  speeds, transitions and markers, clips that were added, trims. */
  things: Set<string>;
  /** The clips there is something of in `things`, and the ones that were thrown away. */
  clips: Set<unknown>;
  off: Set<unknown>;
}

interface State extends Content {
  record: SavedRecord;
  amount: Amount;
  /** When it came (ms). */
  at: number;
  /** It stood for RESTED_MS. */
  rested?: boolean;
  /** It is from before the last version that was kept. */
  old?: boolean;
}
const RESTED_MS = 60_000;

function stateOf(record: SavedRecord): State {
  const { movie, manual, trims, drafts, discarded } = record, cutOf = cutsIn(record);
  const things = new Set<string>(), clips = new Set<unknown>();
  const put = (...thing: [what: string, clip: unknown, ...more: unknown[]]): void => {
    clips.add(thing[1]);
    things.add(JSON.stringify(thing));
  };
  // (ids say nothing: a clip that is ticked again may have others)
  const bare = (x: unknown, over: object = {}): unknown => (x && typeof x === 'object' ? { ...x, id: undefined, ...over } : x);
  const piece = (clip: unknown, x: unknown): Content['movie'][number] => {
    for (const e of list(of(x, 'effects'))) {
      const own = list(of(e, 'keys'));
      // (the range of one with keys follows them)
      put('effect', clip, bare(e, own.length ? { start: 0, end: 0, keys: 0 } : {}));
      for (const k of own) put('key', clip, of(e, 'type'), bare(k));
    }
    for (const p of list(of(of(x, 'speed'), 'points'))) put('speed', clip, bare(p));
    if (of(of(x, 'speed'), 'keepLength')) put('length', clip);
    if (of(x, 'transitionIn') && of(x, 'transitionIn') !== 'cut') put('into', clip, of(x, 'transitionIn'));
    for (const m of list(of(x, 'markers'))) put('marker', clip, of(m, 'time'));
    const cut = cutOf(clip, x) ?? `${of(x, 'start')}-${of(x, 'end')}`;
    put('piece', clip);
    if (cut) put('cut', clip, cut);
    return { clip, cut };
  };
  const items = list(of(movie, 'items')), clipOf = new Map(items.map((it) => [of(it, 'id'), of(it, 'clipId')]));
  const order = items.map((it) => piece(of(it, 'clipId'), it));
  for (const m of list(of(movie, 'markers'))) put('marker', clipOf.get(of(m, 'itemId')), of(m, 'time'));
  for (const [clip, x] of waitingIn(drafts)) piece(clip, x);
  for (const h of list(manual)) put('own', of(h, 'id'), of(h, 'start'), of(h, 'end'));
  for (const id of keys(trims)) put('trim', id, of(trims, id));
  return { record, amount: amountOf(record), at: Date.now(), movie: order, things, clips, off: new Set(list(discarded)) };
}

/** `a` is what is left of `b` after things were taken away (a clip of the movie may have been thrown away), or the same. */
function isLeftOf(a: Content, b: Content): boolean {
  let at = -1;
  for (const p of a.movie) {
    at = b.movie.findIndex((q, i) => i > at && q.clip === p.clip && (!p.cut || q.cut === p.cut));
    if (at < 0) return false;
  }
  for (const x of a.things) if (!b.things.has(x)) return false;
  for (const id of a.off) if (!b.off.has(id) && !b.clips.has(id)) return false;
  return true;
}

interface Watched {
  /** The state in the file, as far as it came in this run. */
  now?: State;
  /** The states that may have to be kept, the oldest first. After the last one things were only taken away. */
  states: State[];
  /** What is in the last versions that were kept in this run (KNOWN at most), by their names. `less`: it was only what
   *  was left of another one. */
  kept: Map<string, Content & { less?: boolean }>;
}
const watched = new Map<string, Watched>();
const KNOWN = 5;

/** The state with the most of a kind, the last one when there are several. */
const most = (states: readonly State[], kind: keyof Amount): State | undefined => (
  states.reduce<State | undefined>((a, b) => (b.amount[kind] > 0 && b.amount[kind] >= (a?.amount[kind] ?? 0) ? b : a), undefined));

/** More than half of one kind goes when `now` takes the place of `then`. */
const halfGoes = (kind: keyof Amount, then: State, now: Amount): boolean => (
  now[kind] < then.amount[kind] / 2 && then.amount[kind] - now[kind] >= LEAST[kind]);

/** Much goes: more than half of one kind, or all there was. */
const muchGoes = (then: State, now: Amount): boolean => (
  KINDS.some((kind) => halfGoes(kind, then, now)) || (KINDS.every((kind) => !now[kind]) && KINDS.some((kind) => then.amount[kind] > 0)));

/** The states to keep before one with `now` in it takes the place of the last, the one with the most in it first. */
function muchFuller({ states }: Watched, now: Amount): State[] {
  const since = states.filter((s) => !s.old), last = states.at(-1);
  const keep = KINDS.flatMap((kind) => [most(states, kind), most(since, kind)].filter((s) => s && halfGoes(kind, s, now)));
  if (last && muchGoes(last, now)) keep.push(last);
  return states.filter((s) => keep.includes(s)).sort((a, b) => sizeOf(b.amount) - sizeOf(a.amount));
}

/** A state does not have to be kept when `kept` is. */
const isIn = (state: State, kept: Content & { less?: boolean }): boolean => (
  isLeftOf(state, kept) && (!state.rested || !!kept.less || isLeftOf(kept, state)));

/** `state` is among the older versions now. */
function covered(w: Watched, name: string, state: State): void {
  const { movie, things, clips, off } = state;
  const less = [...w.kept.values(), ...w.states].some((s) => isLeftOf(state, s) && !isLeftOf(s, state)), kept = { movie, things, clips, off, less };
  w.kept.set(name, kept);
  for (const first of w.kept.keys()) if (w.kept.size > KNOWN) w.kept.delete(first);
  w.states = w.states.filter((s) => !isIn(s, kept));
  for (const s of w.states) s.old = true;
}

/** `state` may have to be kept later. */
function watch(w: Watched, state: State): void {
  const states = [...w.states.filter((s) => s !== state), state], since = states.filter((s) => !s.old);
  const needed = new Set([state, ...KINDS.flatMap((kind) => [most(states, kind), most(since, kind)])]);
  w.states = states.filter((s) => needed.has(s));
}

/** `state` is in the file now. */
function remember(w: Watched, state: State): void {
  const last = w.states.at(-1);
  w.now = state;
  if (!last || !isLeftOf(state, last)) watch(w, state);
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
  const w: Watched = watched.get(key) ?? { states: [], kept: new Map() };
  watched.set(key, w);
  // the same save sent twice (its answer got lost, or the page was closing) replaces nothing
  const saved = now.kind === 'found' ? dateOf(now.record) : null, again = saved !== null && saved === dateOf(record);
  if (!again && w.now && Date.now() - w.now.at >= RESTED_MS) {
    w.now.rested = true;
    watch(w, w.now);
  }
  const kept: string[] = [];
  /** The copy of the version that is replaced, when the edits need its room on the disk more. */
  let spare: { name: string; state: State } | null = null;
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
          const { name, made } = await keepOlder(key, now.record);
          kept.push(name);
          covered(w, name, state);
          if (made && !muchGoes(state, next.amount)) spare = { name, state };
        }
        keptAt.set(key, Date.now());
      } catch (err) {
        // the newest state is worth more than an older copy: go on
        console.warn('[edits] the version before this one could not be kept', err);
        remember(w, state);
      }
    }
  }
  if (!again) {
    for (const state of muchFuller(w, next.amount)) {
      if ([...w.kept.values()].some((k) => isIn(state, k))) continue;
      // (not without it: what is in the file is worth more than the little that is left)
      try {
        const { name } = await keepOlder(key, state.record, true);
        kept.push(name);
        covered(w, name, state);
      } catch (err) { throw err instanceof EditsError ? err : new EditsError(500, await writeProblem(err, file)); }
    }
  }
  if (kept.length) await clearOlder(key, kept).catch((err: unknown) => { console.warn('[edits] no older version could be let go', err); });
  const text = JSON.stringify(record);
  try {
    await writeFileSafely(file, text).catch(async (err: unknown) => {
      if (codeOf(err) !== 'ENOSPC' || !spare) throw err;
      await fsp.rm(olderFile(key, spare.name), { force: true });
      keptAt.delete(key);
      w.kept.delete(spare.name);
      remember(w, spare.state);
      await writeFileSafely(file, text);
    });
  } catch (err) {
    throw new EditsError(500, await writeProblem(err, file));
  }
  if (!again) remember(w, next);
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
  if (!there) await clearOlder(key, [(await keepOlder(key, record)).name]);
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
