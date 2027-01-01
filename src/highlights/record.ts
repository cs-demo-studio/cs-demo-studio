// What is saved of the edits of a demo, and how a saved record and the clips found in the demo now
// become the project again. Pure functions (no DOM, no storage): loading, saving and undo all go
// through readProject and writeProject, and the tests run them in Node.
//
// The clips are found anew each time a demo opens, and what is found can change: another version of
// the program, a map that is missing, another setting in the game's config. The edits do not depend
// on it. For every clip a record refers to there is, in this order:
//   - the found clip with that id;
//   - else a found clip of the same player that has all of its kills: the edit moves over;
//   - else the clip as it was when it was edited, from the copy in the record (`clips`);
//   - else (records from before 3.2 have no copies) a clip made from the times of the edits.
// What still has no place, for example past the end of a shorter copy of the demo, is written back as
// it was. Opening and saving a project never loses anything of it.
//
// Records are version 7 since 3.2. Older ones are brought up to date when they are read (./convert.ts):
//   - version 6 (1.6 to 3.1), 5 (1.5) and 4 (1.4): nothing to change;
//   - version 3 (1.3): the speed effects of every item become its speed line (speedToLine);
//   - version 2 (1.2): that, and zooms become field of view keys and still free cameras become
//     one-key paths (upgradeItem).
// A record of a later version is shown as far as it is understood and never written over (./store.ts).
//
// Whether two records hold the same work is told by workText: versions before 3.2 may go on working on a
// demo that has its edits here by now, and they write a record anew also when nothing was done.
import { keepAtEnd } from './holds.ts';
import { crc32 } from '../clips/zip.ts';
import type { DemoTimeline } from '../contract/types.ts';
import { coverageOf, multiKillLabel } from '../demo/analysis.ts';
import { speedToLine, upgradeItem } from './convert.ts';
import type { DemoPart } from './demoexport.ts';
import { addClip, cloneEffect, isRawDraft, killsOf, MIN_PIECE, newId, readEffect, readWaits, removeClip, round3, sameTime, trimClip, validEffect, type Cut } from './edit.ts';
import { checkSpeedLine, cloneSpeedLine } from './speedline.ts';
import {
  TRANSITION_ORDER,
  type DraftItem, type Highlight, type HighlightEffect, type HighlightKind, type Movie, type MovieItem, type MovieMarker, type SpeedLine, type StitchTransition,
} from './types.ts';

/** The version of the records this program writes. */
export const RECORD_VERSION = 7;

interface Range { start: number; end: number }

/** A rough cut as it is saved. `whole`: with the waiting that the clip leaves out by itself (since 3.5). */
type SavedCut = Range & { whole?: true };

/** The demo a record belongs to. The record is found by the demo's key (src/core/demoid.ts); this is
 *  for people and for later. */
export interface SavedDemo {
  file: string;
  /** Where it was opened from last ('' when only its name was known: dropped into the window). */
  path: string;
  /** Bytes, 0 when not known. */
  size: number;
  seconds: number;
  game: 'cs16';
}

/** The .studio.json next to the demo that was read or put aside: its checksum. */
export interface SidecarNote { checksum: string }

/** What versions before 3.2 had of the demo when their storage was looked at last (./oldstorage.ts). They may
 *  have gone on there since, so it is looked at whenever the demo is opened; this tells what is new. */
export interface SeenBefore {
  /** For each of their records of this demo, by its place: the checksums (workSum) of the work in it, as it
   *  is and as 3.1 writes it by itself, and the one of the record. */
  seen: Record<string, string[]>;
  /** The checksum of the work in this record as it was taken over. While it is still the same, nothing was
   *  changed here since. Missing: there was nothing to take over. */
  taken?: string;
  /** Their records of every demo that were looked at (a mark for each, ./oldstorage.ts), the one that was looked at
   *  longest ago first. A new one may be a copy of this demo under another name. */
  listed?: string;
}

export interface SavedProject {
  version: typeof RECORD_VERSION;
  fileName: string;
  /** The recorded end of the demo (DemoInfo.recordedEnd). */
  endTime: number;
  /** Rough cuts of found clips that differ from the one they were found with. */
  trims: Record<string, SavedCut>;
  /** Clips added by hand, whole. */
  manual: Highlight[];
  /** Clips thrown away on the Clips screen. */
  discarded: string[];
  movie: Movie;
  /** Pieces waiting with a clip that is not on the timeline, or not all of it (see DraftItem). */
  drafts: Record<string, DraftItem[]>;
  /** Set when the record was made from a 1.x record. */
  convertedFrom?: 1;
  /** Every found clip that carries an edit, as the search found it, and the ones in the list that
   *  the search does not find any more. */
  clips: Highlight[];
  sidecar?: SidecarNote;
  /** Edits that were saved elsewhere before are not all here or among the older versions: they could
   *  not be read when this record was started, or not be kept. They are looked for again when the
   *  demo is opened (./store.ts). */
  unread?: true;
  /** Versions before 3.2 had more edits of this demo than the ones that were taken over. They are
   *  among the older versions; the panel says so until the user has looked there. */
  more?: true;
  before?: SeenBefore;
  demo?: SavedDemo;
  /** When (ISO) and by which version of the program it was saved. */
  savedAt?: string;
  savedBy?: string;
}

/** The edges of a range that had to be moved into the demo (a shorter copy of it is open), as they
 *  were saved. */
interface Edge { start?: { shown: number; was: number }; end?: { shown: number; was: number } }

/** Parts of a record that have no place in the open demo, as they were. */
interface Rest {
  /** `before`: the ids of the items before it on the timeline, the nearest first. */
  items: { raw: object; before: string[] }[];
  markers: object[];
  /** `at`: its place among the pieces that wait with the clip. */
  drafts: Record<string, { raw: object; at: number }[]>;
  trims: Record<string, SavedCut>;
  discarded: string[];
  manual: unknown[];
  clips: unknown[];
}

/** The edits of the open demo as the program works on them. */
export interface ProjectState {
  /** Every clip: the found ones with their rough cuts, the ones the search did not find again but
   *  that have edits, and the ones added by hand. */
  all: Highlight[];
  discarded: string[];
  movie: Movie;
  drafts: Record<string, DraftItem[]>;
  convertedFrom?: 1;
  sidecar?: SidecarNote;
  unread?: true;
  more?: true;
  before?: SeenBefore;
  rest: Rest;
  /** By item id, or clip id for a rough cut. */
  edges: Map<string, Edge>;
}

const obj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

// ---------------------------------------------------------------- records

/** The version number of a raw record, or null when it is none. */
export function recordVersion(raw: unknown): number | null {
  return obj(raw) && Number.isInteger(raw.version) && (raw.version as number) > 0 ? raw.version as number : null;
}

export function emptyRecord(fileName: string, endTime: number): SavedProject {
  return { version: RECORD_VERSION, fileName, endTime, trims: {}, manual: [], discarded: [], movie: { items: [], markers: [] }, drafts: {}, clips: [] };
}

export function projectIsEmpty(p: SavedProject): boolean {
  return !Object.keys(p.trims).length && !p.manual.length && !p.discarded.length && !p.movie.items.length && !Object.keys(p.drafts).length;
}

/** How much work is in a record, to tell which of two is worth more. */
export function workIn(p: SavedProject): number {
  const piece = (x: Partial<MovieItem>): number => {
    const effects = Array.isArray(x?.effects) ? x.effects : [];
    const keys = effects.reduce((n, e) => n + (Array.isArray((e as { keys?: unknown[] })?.keys) ? (e as { keys: unknown[] }).keys.length : 0), 0);
    return 2 + effects.length * 2 + keys + (x?.speed?.points?.length ?? 0) + 2 * (x?.speed?.holds?.length ?? 0) + (x?.transitionIn && x.transitionIn !== 'cut' ? 1 : 0);
  };
  const waiting = Object.values(p.drafts).flatMap((l) => (Array.isArray(l) ? l : []));
  return [...p.movie.items, ...waiting].reduce((n, x) => n + piece(x), 0)
    + p.movie.markers.length + Object.keys(p.trims).length + p.manual.length * 2 + p.discarded.length * 0.1;
}

/** A raw record as one of today, or null when it is none, or one of a later version (newerRecord
 *  reads that). The raw record is not changed. */
export function checkProject(raw: unknown): SavedProject | null {
  const version = recordVersion(raw);
  const v = raw as Partial<Omit<SavedProject, 'version'>>;
  if (version === null || version < 2 || version > RECORD_VERSION || typeof v.fileName !== 'string') return null;
  const fresh = <T extends { start: number; end: number; effects?: unknown }>(it: T): T => (
    !obj(it) ? it : version === 2 ? upgradeItem(it) : version === 3 ? speedToLine(it) : it);
  const drafts: SavedProject['drafts'] = {};
  if (obj(v.drafts)) {
    for (const [id, list] of Object.entries(v.drafts)) if (Array.isArray(list)) drafts[id] = list.map(fresh);
  }
  const note: unknown = v.sidecar, before = readSeen(v.before);
  return {
    version: RECORD_VERSION,
    fileName: v.fileName,
    endTime: fin(v.endTime) ? v.endTime : 0,
    trims: obj(v.trims) ? v.trims as SavedProject['trims'] : {},
    manual: Array.isArray(v.manual) ? v.manual : [],
    discarded: Array.isArray(v.discarded) ? v.discarded.filter((x) => typeof x === 'string') : [],
    movie: {
      items: obj(v.movie) && Array.isArray(v.movie.items) ? v.movie.items.map(fresh) : [],
      markers: obj(v.movie) && Array.isArray(v.movie.markers) ? v.movie.markers : [],
    },
    drafts,
    clips: Array.isArray(v.clips) ? v.clips : [],
    ...(v.convertedFrom === 1 ? { convertedFrom: 1 as const } : {}),
    ...(obj(note) && typeof note.checksum === 'string' ? { sidecar: { checksum: note.checksum } } : {}),
    ...(v.unread === true ? { unread: true as const } : {}),
    ...(v.more === true ? { more: true as const } : {}),
    ...(before ? { before } : {}),
    ...(obj(v.demo) ? { demo: v.demo } : {}),
    ...(typeof v.savedAt === 'string' ? { savedAt: v.savedAt } : {}),
    ...(typeof v.savedBy === 'string' ? { savedBy: v.savedBy } : {}),
  };
}

function readSeen(raw: unknown): SeenBefore | null {
  if (!obj(raw)) return null;
  const seen: SeenBefore['seen'] = {};
  for (const [place, sums] of Object.entries(obj(raw.seen) ? raw.seen : {})) if (Array.isArray(sums)) seen[place] = sums.map(String);
  return { seen, ...(typeof raw.taken === 'string' ? { taken: raw.taken } : {}), ...(typeof raw.listed === 'string' ? { listed: raw.listed } : {}) };
}

/** What this version understands of a record of a later one (at least an empty project). */
export function newerRecord(raw: unknown): SavedProject {
  return checkProject({ ...(raw as object), version: RECORD_VERSION }) ?? emptyRecord('', 0);
}

// ---------------------------------------------------------------- clips

/** Kills closer than this (seconds) are the same kill. */
const SAME_KILL = 0.05;

/** A copy of a clip for the list or a record; the range it had before version 3.3 (`foundAs`) stays with the found one. */
export function cloneClip({ foundAs: _, ...h }: Highlight): Highlight {
  return { ...h, badges: [...h.badges], kills: h.kills.map((k) => ({ ...k, tags: [...k.tags] })), ...(h.waits ? { waits: h.waits.map((w) => ({ ...w })) } : {}) };
}

/** The range a found clip had for the version that saved an edit without a copy of the clip (before 3.2). */
const foundBefore = (h: Highlight): Cut => h.foundAs ?? { start: h.autoStart, end: h.autoEnd, waits: h.waits };

/** Rounds are joined to one clip since 3.5. */
const isRound = (id: string): boolean => readAutoId(id)?.kind === 'round';

/** The found clips as versions before 3.3 found them. */
export function asFoundBefore(detected: readonly Highlight[]): Highlight[] {
  return detected.filter((h) => !isRound(h.id)).map((h) => { const r = foundBefore(h); return { ...h, autoStart: r.start, autoEnd: r.end, ...r }; });
}

/** By round, then the time the clip was found at (so a trim does not move it in the list), then player. A whole round
 *  stands before the clips that lie in it. */
export function sortHighlights(list: Highlight[]): void {
  list.sort((a, b) => (a.round || 1e9) - (b.round || 1e9) || a.autoStart - b.autoStart || a.slot - b.slot || Number(b.kind === 'round') - Number(a.kind === 'round'));
}

/** A clip from a record (one added by hand, or the copy of a found one), or null when it is not whole.
 *  The range it was made with is rounded like every other one: before 3.2 that of a clip from a
 *  .studio.json was not. */
function readClip(raw: unknown): Highlight | null {
  if (!obj(raw)) return null;
  const m = raw as Partial<Highlight>;
  if (typeof m.id !== 'string' || !m.id || !fin(m.autoStart) || !fin(m.autoEnd) || !fin(m.slot) || !Array.isArray(m.kills)) return null;
  const own = fin(m.start) && fin(m.end) && m.end > m.start, waits = readWaits(m.waits, round3(m.autoStart), round3(m.autoEnd));
  return {
    id: m.id, kind: typeof m.kind === 'string' ? m.kind : 'manual', badges: Array.isArray(m.badges) ? m.badges.map(String) : ['Manual'],
    slot: m.slot, playerName: String(m.playerName ?? ''), round: fin(m.round) ? m.round : 0, liveRound: fin(m.liveRound) ? m.liveRound : 0,
    kills: m.kills.filter((k) => obj(k) && fin(k.time)).map((k) => ({ ...k, tags: Array.isArray(k.tags) ? [...k.tags] : [] })),
    autoStart: round3(m.autoStart), autoEnd: round3(m.autoEnd), start: own ? m.start! : m.autoStart, end: own ? m.end! : m.autoEnd, coverage: fin(m.coverage) ? m.coverage : 1,
    ...(waits ? { waits, ...(m.whole === true ? { whole: true } : {}) } : {}),
  };
}

/** What the id of a found clip says: "auto:<slot>:<round>:<kind>:<first kill>" (./detect.ts). */
function readAutoId(id: string): { slot: number; kind: HighlightKind; time: number } | null {
  const m = /^auto:(\d+):\d+:([a-z]+):(-?\d+(?:\.\d+)?)$/.exec(id);
  return m ? { slot: Number(m[1]), kind: m[2] as HighlightKind, time: Number(m[3]) } : null;
}

/** Two found clips are of the same kind, player and moment (their round numbers may differ). */
function sameMoment(a: string, b: string): boolean {
  const x = readAutoId(a), y = readAutoId(b);
  return !!x && !!y && x.slot === y.slot && x.kind === y.kind && Math.abs(x.time - y.time) < SAME_KILL;
}

/** What is known of a clip the search did not find: whose it is and its kills. */
interface Lost { id: string; slot: number; kills: number[] }

/** The same without a copy of the clip: the player and the first kill are in its id, the others are
 *  the player's kills in the part of the demo its edits are on. */
function lostClip(id: string, range: Range, tl: DemoTimeline): Lost | null {
  const was = readAutoId(id);
  if (!was) return null;
  const until = was.kind === 'special' ? was.time + SAME_KILL : range.end;
  return { id, slot: was.slot, kills: killsOf(tl, was.slot, was.time - SAME_KILL, until).map((k) => k.time) };
}

/**
 * The found clip an edit moves over to when its own clip is not found: one of the same player that
 * has all of its kills and that no other edit is on. A clip with only some of the kills is not it:
 * the edit would lose the others (its name, its kill marks, the victims to choose from). Nor is the
 * whole round it lies in: that one is another clip next to it.
 */
function heirOf(was: Lost, found: readonly Highlight[], taken: ReadonlySet<string>): Highlight | null {
  let best: Highlight | null = null;
  for (const h of found) {
    if (h.slot !== was.slot || taken.has(h.id) || (isRound(h.id) && !isRound(was.id))) continue;
    const same = was.kills.length ? was.kills.every((t) => h.kills.some((k) => Math.abs(k.time - t) < SAME_KILL)) : sameMoment(was.id, h.id);
    if (same && (!best || h.kills.length < best.kills.length)) best = h;
  }
  return best;
}

/** An edit is on the parts the round had when it was made (`was`, the copy in the record), wherever the search puts their
 *  edges now. Around them the round can have more parts by now: the demo was still being recorded. (3.4 and older leave
 *  the waits out of the copy.) */
function waitsThen(was: Highlight | undefined, now: Highlight): Highlight['waits'] {
  if (!was?.waits) return now.waits;
  const around = (now.waits ?? []).flatMap((w) => [{ start: w.start, end: Math.min(w.end, was.autoStart) }, { start: Math.max(w.start, was.autoEnd), end: w.end }]);
  return [...was.waits, ...around.filter((w) => w.end > w.start)].sort((a, b) => a.start - b.start);
}

/** A clip for edits whose clip is gone and was not saved along: over the part of the demo they are on,
 *  of the player their clip id names, with the kills that player has there. */
function clipFromEdits(id: string, range: Range, tl: DemoTimeline): Highlight | null {
  const was = readAutoId(id);
  if (!was) return null;
  const start = round3(Math.max(tl.info.startTime, range.start)), end = round3(Math.min(tl.info.endTime, range.end));
  const kills = killsOf(tl, was.slot, start, end);
  const round = tl.roundAt(kills[0]?.time ?? (start + end) / 2) ?? tl.roundAt(start);
  const many = multiKillLabel(kills.length);
  const badges = was.kind === 'clutch' ? ['Clutch', many] : [many || (kills[0]?.headshot ? 'Headshot' : 'Kill')];
  return {
    id, kind: was.kind, badges: badges.filter(Boolean), slot: was.slot, playerName: tl.nameAt(was.slot, start) || `Player ${was.slot}`,
    round: round?.number ?? 0, liveRound: round?.liveNumber ?? 0, kills, autoStart: start, autoEnd: end, start, end, coverage: coverageOf(tl, was.slot, start, end),
  };
}

/** The clip came with a .studio.json (./demoexport.ts). */
export function isImported(h: Highlight): boolean {
  return h.kind === 'manual' && h.id.startsWith('manual:import:');
}

/** The ids of the clips in a record that came with a .studio.json. */
export function importedIn(p: Pick<SavedProject, 'manual'>): string[] {
  return p.manual.flatMap((raw) => { const h = readClip(raw); return h && isImported({ ...h, kind: 'manual' }) ? [h.id] : []; });
}

/** The ids of the clips that a record has edits of, in the movie, waiting or as a trim. */
export function editedIn(p: SavedProject): string[] {
  return [...(p.movie.items as unknown[]).filter(obj).map((it) => String(it.clipId)), ...Object.keys(p.drafts), ...Object.keys(p.trims)];
}

/** A found clip that shows the same moment as an imported one: the same player and a kill in common, for a whole
 *  round all of its kills. A clutch can be won without one: then it is a clip of the same kind in the same part of
 *  the demo. */
function isTwin(h: Highlight, imported: Highlight): boolean {
  if (h.kind === 'manual' || h.slot !== imported.slot) return false;
  if (imported.kills.length && h.kind === 'round') return h.kills.length > 0 && h.kills.every((k) => imported.kills.some((m) => Math.abs(m.time - k.time) < SAME_KILL));
  if (imported.kills.length) return h.kills.some((k) => imported.kills.some((m) => Math.abs(m.time - k.time) < SAME_KILL));
  const was = readAutoId(imported.id.replace(/^manual:(import:)+/, ''));
  const both = Math.min(h.autoEnd, imported.autoEnd) - Math.max(h.autoStart, imported.autoStart);
  // (a round without a kill is a clutch)
  const kindOf = (k: HighlightKind | undefined): HighlightKind | undefined => (k === 'round' && !h.kills.length ? 'clutch' : k);
  return !!was && kindOf(was.kind) === kindOf(h.kind) && both > Math.min(h.autoEnd - h.autoStart, imported.autoEnd - imported.autoStart) / 2;
}

// ---------------------------------------------------------------- record -> project

function emptyRest(): Rest {
  return { items: [], markers: [], drafts: {}, trims: {}, discarded: [], manual: [], clips: [] };
}

export function emptyState(detected: readonly Highlight[]): ProjectState {
  const all = detected.map(cloneClip);
  sortHighlights(all);
  return { all, discarded: [], movie: { items: [], markers: [] }, drafts: {}, rest: emptyRest(), edges: new Map() };
}

export interface ReadResult {
  state: ProjectState;
  /** Clips with edits that the search did not find and that are in the list all the same. */
  kept: number;
  /** Clips with edits that have no place in this demo; they are only written back. */
  hidden: number;
}

/** Put a record on the clips found in the demo now. Values are checked; a bad one costs what it is
 *  part of (a key, an effect), never the rest. */
export function readProject(saved: SavedProject, detected: readonly Highlight[], tl: DemoTimeline): ReadResult {
  const min = tl.info.startTime, max = tl.info.endTime;
  const rest = emptyRest();
  const edges: ProjectState['edges'] = new Map();
  const found = new Map(detected.map((h) => [h.id, h]));
  const inDemo = (p: unknown): p is Range & Record<string, unknown> => (
    obj(p) && fin(p.start) && fin(p.end) && Math.min(max, p.end) - Math.max(min, p.start) >= MIN_PIECE / 2);
  const noteEdge = (id: string, side: 'start' | 'end', shown: number, was: number): void => {
    if (!sameTime(shown, was)) edges.set(id, { ...edges.get(id), [side]: { shown, was } });
  };
  /** Set a clip's rough cut, inside the demo. */
  const cut = (h: Highlight, r: Range): void => {
    trimClip(h, r.start, r.end, min, max);
    noteEdge(h.id, 'start', h.start, r.start);
    noteEdge(h.id, 'end', h.end, r.end);
  };

  // ---- the clips the user added
  const own = new Map<string, Highlight>();
  for (const raw of saved.manual) {
    const h = readClip(raw);
    if (!h || own.has(h.id) || found.has(h.id) || !inDemo(h)) { rest.manual.push(raw); continue; }
    h.kind = 'manual';
    cut(h, { start: h.start, end: h.end });
    own.set(h.id, h);
  }

  // ---- the edits, by the clip they are on
  const pieces = new Map<string, Range>();
  const spread = (id: string, p: Range): void => {
    const r = pieces.get(id);
    pieces.set(id, r ? { start: Math.min(r.start, p.start), end: Math.max(r.end, p.end) } : { start: p.start, end: p.end });
  };
  for (const it of saved.movie.items as unknown[]) if (inDemo(it) && typeof it.clipId === 'string') spread(it.clipId, it);
  for (const [id, list] of Object.entries(saved.drafts)) for (const p of list as unknown[]) if (inDemo(p)) spread(id, p);
  const trims = new Map<string, Range>(), whole = new Set<string>();
  for (const [id, t] of Object.entries(saved.trims) as [string, unknown][]) {
    if (inDemo(t) && t.end > t.start) { trims.set(id, t); if (t.whole === true) whole.add(id); }
    else if (obj(t) && fin(t.start) && fin(t.end)) rest.trims[id] = { start: t.start, end: t.end, ...(t.whole === true ? { whole: true as const } : {}) };
  }
  const wanted = new Set([...pieces.keys(), ...trims.keys()]);

  // ---- which clip of the list each of them is on
  const copies = new Map<string, Highlight>();
  for (const raw of saved.clips) {
    const h = readClip(raw);
    if (h && !copies.has(h.id)) copies.set(h.id, h);
  }
  const clipOf = new Map<string, string>();
  const taken = new Set([...wanted, ...saved.discarded].filter((id) => found.has(id)));
  const extra: Highlight[] = [];
  const cuts = new Map<string, Range>();
  const missing: { id: string; lost: Lost | null; on: Range; was: Range | undefined }[] = [];
  for (const id of wanted) {
    if (own.has(id)) { clipOf.set(id, id); continue; }
    const copy = copies.get(id), trim = trims.get(id), on = pieces.get(id);
    // the rough cut the edits were made on: without a trim, the range the clip was found with then
    const was = trim ?? (on && copy ? { start: copy.autoStart, end: copy.autoEnd } : on && found.has(id) ? foundBefore(found.get(id)!) : undefined);
    if (found.has(id)) {
      clipOf.set(id, id);
      if (was) cuts.set(id, was);
      continue;
    }
    const all = trim && on ? { start: Math.min(trim.start, on.start), end: Math.max(trim.end, on.end) } : on ?? trim!;
    missing.push({ id, lost: copy ? { id, slot: copy.slot, kills: copy.kills.map((k) => k.time) } : lostClip(id, all, tl), on: all, was });
  }
  // the ones with the most kills choose first: a clip of one kill must not take the place of one of three
  missing.sort((a, b) => (b.lost?.kills.length ?? 0) - (a.lost?.kills.length ?? 0));
  for (const { id, lost, on, was } of missing) {
    const heir = lost && heirOf(lost, detected, taken);
    if (heir) {
      taken.add(heir.id);
      clipOf.set(id, heir.id);
      cuts.set(heir.id, was ?? on);
      continue;
    }
    const again = copies.get(id) ?? clipFromEdits(id, on, tl);
    if (!again) continue;
    clipOf.set(id, id);
    extra.push(again);
    if (was) cuts.set(id, was);
  }
  const kept = extra.length;
  for (const [id, copy] of copies) {
    if (wanted.has(id) || found.has(id)) continue;
    // a clip that was kept once and has no edit any more: it stays in the list until it is found again
    if (!inDemo({ start: copy.autoStart, end: copy.autoEnd })) rest.clips.push(copy);
    else if (!heirOf({ id, slot: copy.slot, kills: copy.kills.map((k) => k.time) }, detected, new Set())) extra.push(copy);
  }

  // ---- the list
  const edited = new Set(clipOf.values());
  const imported = [...own.values()].filter(isImported);
  const all = [...detected.filter((h) => edited.has(h.id) || !imported.some((m) => isTwin(h, m))).map(cloneClip), ...extra, ...own.values()];
  for (const h of all) {
    if (own.has(h.id)) continue;
    h.start = h.autoStart;
    h.end = h.autoEnd;
    const r = cuts.get(h.id);
    // (only a trim the user made is taken to the last digit)
    const asFound = r && (trims.has(h.id) ? r.start === h.autoStart && r.end === h.autoEnd : sameTime(r.start, h.autoStart) && sameTime(r.end, h.autoEnd));
    if (r && !asFound) cut(h, r);
    if (edited.has(h.id) && isRound(h.id)) h.waits = waitsThen(copies.get(h.id), h);
    if (h.waits && [...whole].some((id) => clipOf.get(id) === h.id)) h.whole = true;
  }
  sortHighlights(all);
  const listed = new Set(all.map((h) => h.id));
  const discarded: string[] = [];
  for (const id of saved.discarded) {
    const now = listed.has(id) ? id : clipOf.get(id) ?? detected.find((h) => !taken.has(h.id) && sameMoment(id, h.id))?.id;
    if (now === undefined || !listed.has(now)) rest.discarded.push(id);
    else if (!discarded.includes(now)) discarded.push(now);
  }

  // ---- the movie
  const ids = new Set<string>();
  const idOf = (v: unknown): string => {
    const id = typeof v === 'string' && v && !ids.has(v) ? v : newId('it-');
    ids.add(id);
    return id;
  };
  const piece = (id: string, p: Range & Record<string, unknown>): Pick<MovieItem, 'start' | 'end' | 'effects' | 'speed'> => {
    const start = round3(Math.max(min, p.start)), end = round3(Math.min(max, p.end));
    noteEdge(id, 'start', start, p.start);
    noteEdge(id, 'end', end, p.end);
    const speed = checkSpeedLine(p.speed);
    keepAtEnd(speed, round3(p.end), end);
    const effects = (Array.isArray(p.effects) ? p.effects : []).map(readEffect).filter((e): e is HighlightEffect => !!e);
    return { start, end, effects, ...(speed ? { speed } : {}) };
  };
  const into = (v: unknown): StitchTransition => (TRANSITION_ORDER.includes(v as StitchTransition) ? v as StitchTransition : 'cut');
  const movie: Movie = { items: [], markers: [] };
  const before: string[] = [];
  for (const it of saved.movie.items as unknown[]) {
    if (!obj(it)) continue;
    const clipId = clipOf.get(String(it.clipId));
    if (!clipId || !inDemo(it)) {
      rest.items.push({ raw: clipId ? { ...it, clipId } : it, before: [...before] });
      before.unshift(String(it.id));
      continue;
    }
    const id = idOf(it.id);
    movie.items.push({ id, clipId, ...piece(id, it), transitionIn: into(it.transitionIn) });
    before.unshift(id);
  }
  for (const m of saved.movie.markers as unknown[]) {
    if (!obj(m) || typeof m.id !== 'string' || !fin(m.time)) continue;
    if (movie.items.some((it) => it.id === m.itemId)) movie.markers.push({ id: m.id, itemId: String(m.itemId), time: m.time });
    else if (rest.items.some((r) => (r.raw as { id?: unknown }).id === m.itemId)) rest.markers.push(m);
  }

  // ---- what waits with the clips
  const drafts: ProjectState['drafts'] = {};
  for (const [was, list] of Object.entries(saved.drafts)) {
    const clipId = clipOf.get(was);
    for (const p of list as unknown[]) {
      if (!obj(p)) continue;
      if (!clipId || !inDemo(p)) {
        const id = clipId ?? was, there = rest.drafts[id] ??= [];
        there.push({ raw: p, at: there.length + (drafts[id]?.length ?? 0) });
        continue;
      }
      const id = idOf(p.id);
      const transitionIn = into(p.transitionIn);
      const markers = (Array.isArray(p.markers) ? p.markers as unknown[] : []).flatMap((m) => (obj(m) && typeof m.id === 'string' && fin(m.time) ? [{ id: m.id, time: m.time }] : []));
      (drafts[clipId] ??= []).push({
        id, ...piece(id, p), ...(transitionIn !== 'cut' ? { transitionIn } : {}), ...(markers.length ? { markers } : {}),
        ...(typeof p.after === 'string' ? { after: p.after } : {}),
      });
    }
  }

  const hidden = new Set([...rest.items.map((r) => String((r.raw as { clipId?: unknown }).clipId)), ...Object.keys(rest.drafts),
    ...rest.manual.map((m) => String((m as { id?: unknown } | null)?.id))].filter((id) => !listed.has(id)));
  return {
    state: {
      all, discarded, movie, drafts, rest, edges,
      ...(saved.convertedFrom ? { convertedFrom: saved.convertedFrom } : {}),
      ...(saved.sidecar ? { sidecar: { ...saved.sidecar } } : {}),
      ...(saved.unread ? { unread: true as const } : {}),
      ...(saved.more ? { more: true as const } : {}),
      ...(saved.before ? { before: saved.before } : {}),
    },
    kept,
    hidden: hidden.size,
  };
}

// ---------------------------------------------------------------- project -> record

/** The record of a project: everything readProject needs to give the same project again. */
export function writeProject(p: ProjectState, detected: readonly Highlight[], fileName: string, endTime: number): SavedProject {
  const found = new Set(detected.map((h) => h.id));
  const edge = (id: string, side: 'start' | 'end', value: number): number => {
    const e = p.edges.get(id)?.[side];
    return e && e.shown === value ? e.was : value;
  };
  const range = (id: string, r: Range): Range => ({ start: edge(id, 'start', r.start), end: edge(id, 'end', r.end) });
  const speedOf = (x: { id?: string; end: number; speed?: SpeedLine }): { speed?: SpeedLine } => {
    const speed = x.speed && cloneSpeedLine(x.speed);
    keepAtEnd(speed, x.end, edge(x.id ?? '', 'end', x.end));
    return speed ? { speed } : {};
  };

  const trims: SavedProject['trims'] = {};
  const manual: Highlight[] = [], clips: Highlight[] = [];
  const onTimeline = new Set(p.movie.items.map((it) => it.clipId));
  for (const h of p.all) {
    const r = range(h.id, h);
    if (h.kind === 'manual') { manual.push({ ...cloneClip(h), ...r }); continue; }
    const trimmed = r.start !== h.autoStart || r.end !== h.autoEnd || !!h.whole;
    if (trimmed) trims[h.id] = h.whole ? { ...r, whole: true } : r;
    if (trimmed || onTimeline.has(h.id) || p.drafts[h.id] || !found.has(h.id)) {
      const { whole: _, ...copy } = cloneClip(h);
      clips.push({ ...copy, start: h.autoStart, end: h.autoEnd });
    }
  }

  const items: MovieItem[] = p.movie.items.map((it) => ({
    id: it.id, clipId: it.clipId, ...range(it.id, it), effects: it.effects.map(cloneEffect), ...speedOf(it), transitionIn: it.transitionIn,
  }));
  for (const r of p.rest.items) {
    const at = r.before.map((id) => items.findIndex((it) => it.id === id)).find((i) => i >= 0) ?? -1;
    items.splice(at + 1, 0, r.raw as MovieItem);
  }
  const drafts: SavedProject['drafts'] = {};
  for (const [id, list] of Object.entries(p.drafts)) {
    drafts[id] = list.map((x) => ({
      ...(x.id ? { id: x.id } : {}), ...range(x.id ?? '', x), effects: x.effects.map(cloneEffect), ...speedOf(x),
      ...(x.transitionIn ? { transitionIn: x.transitionIn } : {}), ...(x.markers ? { markers: x.markers.map((m) => ({ ...m })) } : {}),
      ...(x.after !== undefined ? { after: x.after } : {}),
    }));
  }
  for (const [id, list] of Object.entries(p.rest.drafts)) {
    const all = drafts[id] ??= [];
    for (const { raw, at } of list) all.splice(at, 0, raw as DraftItem);
  }

  return {
    version: RECORD_VERSION,
    fileName,
    endTime,
    trims: { ...p.rest.trims, ...trims },
    manual: [...manual, ...p.rest.manual as Highlight[]],
    discarded: [...p.discarded, ...p.rest.discarded],
    movie: { items, markers: [...p.movie.markers.map((m) => ({ ...m })), ...p.rest.markers as MovieMarker[]] },
    drafts,
    clips: [...clips, ...p.rest.clips as Highlight[]],
    ...(p.convertedFrom ? { convertedFrom: p.convertedFrom } : {}),
    ...(p.sidecar ? { sidecar: { ...p.sidecar } } : {}),
    ...(p.unread ? { unread: true as const } : {}),
    ...(p.more ? { more: true as const } : {}),
    ...(p.before ? { before: p.before } : {}),
  };
}

// ---------------------------------------------------------------- the same work or not

const rounded = (r: Range): Range => ({ start: round3(r.start), end: round3(r.end) });

/** JSON without the ids of pieces, effects and keys, and with the fields of an object in one order. */
function plainJson(value: unknown): string {
  return JSON.stringify(value, (_, v: unknown) => (
    obj(v) ? Object.fromEntries(Object.keys(v).filter((k) => k !== 'id').sort().map((k) => [k, v[k]])) : v));
}

/**
 * The work in a record as a text: the same text is the same work. What says nothing about the work is left
 * out: the ids of pieces, effects and keys (a record of 1.x has none, so everybody who converts it makes
 * his own), digits behind the thousandth, trims to the range the clip was found with, waiting pieces that
 * say no more than the raw clip, and what the record says about itself (when and by what it was saved,
 * for which file). `detected` are the clips found in the demo now. An edge where a clip is found now is given as
 * the one where versions before 3.3 found it: the same clip put in the movie here and there is the same work, and
 * the text of an old record stays the one that 3.2 has saved a checksum of.
 */
export function workText(p: SavedProject, detected: readonly Highlight[]): string {
  const clips = (list: readonly unknown[]): Highlight[] => list.flatMap((raw) => readClip(raw) ?? []);
  const now = new Map(detected.map((h) => [h.id, h]));
  const old = (clip: unknown, r: Range): Range => {
    const h = now.get(String(clip)), was = h && foundBefore(h);
    return {
      start: was && h.autoStart !== was.start && sameTime(r.start, h.autoStart) ? was.start : r.start,
      end: was && h.autoEnd !== was.end && sameTime(r.end, h.autoEnd) ? was.end : r.end,
    };
  };
  const found = new Map<string, Cut>([...clips(p.clips), ...detected].map((h) => [h.id, foundBefore(h)]));
  const own = clips(p.manual);
  const trimmed = Object.entries(p.trims).flatMap(([id, t]) => (obj(t) ? [[id, { ...old(id, t as Range), waits: found.get(id)?.waits, whole: t.whole === true }] as const] : []));
  const cuts = new Map<string, Cut>([...found, ...own.map((h) => [h.id, h] as const), ...trimmed]);
  const piece = (clip: unknown, x: Record<string, unknown>, markers: unknown[]): DraftItem => ({
    ...rounded(old(clip, { start: Number(x.start), end: Number(x.end) })),
    effects: (Array.isArray(x.effects) ? x.effects : []).flatMap((e) => readEffect(e) ?? []),
    speed: checkSpeedLine(x.speed),
    transitionIn: TRANSITION_ORDER.includes(x.transitionIn as StitchTransition) ? x.transitionIn as StitchTransition : 'cut',
    markers: markers.flatMap((m) => (obj(m) && fin(m.time) ? [{ id: '', time: m.time }] : [])).sort((a, b) => a.time - b.time),
  });
  const markers = (p.movie.markers as unknown[]).filter(obj);
  const items = (p.movie.items as unknown[]).filter(obj);
  const movie = items.map((it) => ({ clip: it.clipId, ...piece(it.clipId, it, markers.filter((m) => m.itemId === it.id)) }));
  const inMovie = new Set(movie.map((it) => it.clip));
  const waiting = Object.entries(p.drafts).flatMap(([clip, list]) => {
    const raw = (list as unknown[]).filter(obj), pieces = raw.map((x) => piece(clip, x, Array.isArray(x.markers) ? x.markers : []));
    const cut = cuts.get(clip);
    if (!pieces.length || (cut && !inMovie.has(clip) && isRawDraft(pieces, cut))) return [];
    return [[clip, pieces.map((x, i) => (raw[i].after === undefined ? x : { ...x, cutOut: true }))] as const];
  });
  const trims = trimmed.flatMap(([clip, t]) => {
    const was = found.get(clip);
    return was && sameTime(was.start, t.start) && sameTime(was.end, t.end) && !t.whole ? [] : [[clip, round3(t.start), round3(t.end), ...(t.whole ? ['whole'] : [])] as const];
  });
  const byName = (a: readonly unknown[], b: readonly unknown[]): number => (String(a[0]) < String(b[0]) ? -1 : 1);
  return plainJson([
    movie, waiting.sort(byName), trims.sort(byName),
    own.map((h) => [h.id, h.slot, h.autoStart, h.autoEnd, round3(h.start), round3(h.end), ...(h.whole ? ['whole'] : [])]).sort(byName),
    [...new Set(p.discarded)].sort(),
  ]);
}

/** A short checksum of a text, to tell whether it is still the same. */
export function textSum(text: string): string {
  const bytes = new TextEncoder().encode(text);
  return `${bytes.length.toString(36)}-${crc32(bytes).toString(36)}`;
}

/** The checksum of the work in a record. */
export const workSum = (p: SavedProject, detected: readonly Highlight[]): string => textSum(workText(p, detected));

/**
 * What 3.1 makes of a record when it opens it and writes it again, which it does by itself with the ones of
 * 1.0 to 1.5 and else after any change: everything on clips that its search does not find is gone, and an
 * effect with one bad key. `now` are the clips that are found; it did not know whole rounds.
 */
export function rewrittenBy31(p: SavedProject, now: readonly Pick<Highlight, 'id'>[], tl: DemoTimeline): SavedProject {
  const detected = now.filter((h) => !isRound(h.id));
  const min = tl.info.startTime, max = tl.info.recordedEnd ?? tl.info.endTime;
  const ids = new Set(detected.map((h) => h.id));
  const manual = p.manual.filter((raw) => !!readClip(raw) && !ids.has(raw.id));
  for (const h of manual) ids.add(h.id);
  const left = <T extends DraftItem>(list: readonly T[]): T[] => (list as readonly unknown[])
    .filter((x): x is T => obj(x) && fin(x.start) && fin(x.end) && Math.min(max, x.end) - Math.max(min, x.start) >= MIN_PIECE / 2)
    .map((x) => ({ ...x, start: Math.max(min, x.start), end: Math.min(max, x.end), effects: (Array.isArray(x.effects) ? x.effects : []).filter(validEffect) }));
  const items = left(p.movie.items).filter((it) => ids.has(it.clipId));
  const inMovie = new Set(items.map((it) => it.clipId));
  return {
    ...p, manual, clips: [], discarded: p.discarded.filter((id) => ids.has(id)),
    trims: Object.fromEntries(Object.entries(p.trims).filter(([id]) => detected.some((h) => h.id === id))),
    movie: { items, markers: p.movie.markers.filter((m) => items.some((it) => it.id === m?.itemId)) },
    drafts: Object.fromEntries(Object.entries(p.drafts).filter(([id]) => ids.has(id) && !inMovie.has(id)).map(([id, list]) => [id, left(list)])),
  };
}

// ---------------------------------------------------------------- the edits next to a demo file

/**
 * Put the clip of a .studio.json on the list, with its edit. It takes the place of the found clip of
 * the same kills and of the same clip from an earlier file, also on the timeline; what the user did
 * with those is dropped (the caller makes it one undo step).
 */
export function importClip(p: ProjectState, part: DemoPart, checksum: string): Highlight {
  const h = cloneClip(part.clip);
  const items = part.items.map((x) => ({ ...x, id: newId('it-') }));
  const gone = new Set(p.all.filter((x) => x.id === h.id || isTwin(x, h)).map((x) => x.id));
  const at = p.movie.items.findIndex((it) => gone.has(it.clipId));
  for (const id of gone) {
    removeClip(p.movie, id);
    delete p.drafts[id];
    dropRest(p, id);
  }
  p.discarded = p.discarded.filter((id) => !gone.has(id));
  p.all = [...p.all.filter((x) => !gone.has(x.id)), h];
  sortHighlights(p.all);
  if (at >= 0) addClip(p.movie, h, items, at);
  else if (!isRawDraft(items, h)) p.drafts[h.id] = items;
  p.sidecar = { checksum };
  return h;
}

/** An imported clip was removed: the found clips it stood for are listed again, unless another
 *  imported one stands for them too. */
export function relistTwins(p: ProjectState, gone: Highlight, detected: readonly Highlight[]): void {
  const others = p.all.filter(isImported);
  const back = detected.filter((h) => isTwin(h, gone) && !p.all.some((x) => x.id === h.id) && !others.some((m) => isTwin(h, m)));
  p.all = [...back.map(cloneClip), ...p.all];
  sortHighlights(p.all);
}

/** Forget what was only kept for a clip that the user removed or started over. */
export function dropRest(p: ProjectState, clipId: string): void {
  const r = p.rest;
  const gone = new Set(r.items.filter((x) => (x.raw as { clipId?: unknown }).clipId === clipId).map((x) => (x.raw as { id?: unknown }).id));
  r.items = r.items.filter((x) => (x.raw as { clipId?: unknown }).clipId !== clipId);
  r.markers = r.markers.filter((m) => !gone.has((m as { itemId?: unknown }).itemId));
  r.clips = r.clips.filter((c) => (c as { id?: unknown }).id !== clipId);
  delete r.drafts[clipId];
  delete r.trims[clipId];
}
