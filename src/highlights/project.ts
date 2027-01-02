// The project of the open demo: the clips (found automatically plus the ones added by hand) with
// their rough cuts, the movie on the Edit screen's timeline, what is picked on each screen, undo,
// saving, and the preview that plays in the main view. The panels and timelines of the three
// screens draw from it and change it through its methods; every change ends in emit().
import type { Screen, StudioApp } from '../app/app.ts';
import type { CameraSpec } from '../contract/modules.ts';
import type { DemoTimeline, Vec3 } from '../contract/types.ts';
import { clampFov, FOV_NORMAL } from '../clips/campath.ts';
import { appMoveWorld, createJobSource, type JobSource, type LookFrom } from '../clips/compositor.ts';
import type { MoveWorld } from '../clips/moves.ts';
import { readOutput } from '../clips/output.ts';
import { planJob, type JobPlan, type LayerSpec, type Moment as DemoMoment, type PlannedPiece } from '../clips/plan.ts';
import { holdsIn, outputLength } from '../clips/speed.ts';
import { desktop } from '../app/desktop.ts';
import { nameKey, textChecksum, type DemoId } from '../core/demoid.ts';
import { angleVectors } from '../core/goldsrc.ts';
import { shotIndexAt, shotsOf } from '../edit/shots.ts';
import { formatDate } from '../ui/dom.ts';
import { MIN_SHOWN_COVERAGE } from './config.ts';
import { ALL_PARTS, buildupOf, BUILDUP_PARTS, hasPicture, isBuildup, type Buildup, type BuildupPart, type FromAbove, type PartSet } from './buildup.ts';
import { buildupsOf, changeBuildup, partOfEffect, partsFor, partsIn, type Remembered } from './buildupedits.ts';
import { detectHighlights } from './detect.ts';
import { demoParts, partFromSidecar, rawPart, readSidecar, type DemoPart } from './demoexport.ts';
import {
  addClip, addMarker, cameraBehind, cameraKey, clipState, comingBack, focusKey, focusValuesAt, followParts, followRoughCut, fovKey, highlightName, inMovie,
  isEditedItem, isFocus, isKeyed, isPath, isRawDraft, isTrimmed, itemsOfClip, jobForClip, jobForItems, keyAt, keyReaches, keysOf, killsOf, liesRaw, makeEffect, manualHighlight, MIN_PIECE,
  moveItem, moveKey, moveToPath, newFocus, newFov, newId, newPath, overWaits, piecesOf, putBack, putCameraKey, putFocusKey, putFovKey, removeClip, removeEffect, removeKey,
  removeMarker, resetClip, round3, splitItem, standIn, stateText, takeOff, trimClip, trimItem, type CameraPose, type ClipState, type Cut, 
} from './edit.ts';
import type { OlderVersion } from './editsapi.ts';
import { addHold, BEFORE_CLOSE, changeHold, closingHold, HOLD_REACH, removeHold } from './holds.ts';
import { layPieces } from './pieces.ts';
import {
  checkProject, dropRest, emptyState, importClip, isImported, projectIsEmpty, readProject, recordVersion, RECORD_VERSION, relistTwins,
  sortHighlights, workSum, writeProject, type ProjectState, type SavedDemo, type SavedProject,
} from './record.ts';
import {
  addPoint, cloneSpeedLine, emptyLine, hasMore, keepLength, pointAt, removePoint, scalePoints, slowStretch, SLOW_FACTOR,
} from './speedline.ts';
import { EditsStore, onFlushProjectSaves, type Loaded, type SaveOptions } from './store.ts';
import {
  DEFAULT_OUTPUT,
  type CameraKey, type DraftItem, type EffectKey, type EffectOf, type EffectType, type FocusKey, type FovKey, type Highlight, type HighlightEffect, type Hold, type HoldCard,
  type KeyedEffect, type Movie, type MovieItem, type MovieMarker, type RenderJob, type SpeedLine, type SpeedPoint, type StitchTransition,
} from './types.ts';

export { sortHighlights };

const OUTPUT_KEY = 'kzds.highlights.output';
const FORMAT_KEY = 'kzds.highlights.format';
/** The parts that a buildup does not get (BuildupPart), as they were taken off last. */
const PARTS_KEY = 'kzds.highlights.buildup.off';
const UNDO_STEPS = 100;
/** So many trims are remembered with the state they started from. */
const TRIM_ROOTS = 300;
/** The program waits three seconds for the last save before it closes: say in time that it did not work. */
export const CLOSE_SAVE_MS = 2500;

/** What an export makes: a video, or demo files cut from the open demo. */
export type ExportFormat = 'mp4' | 'dem';

/** What the Export screen exports: the movie, or one clip by itself. */
export type ExportTarget = { kind: 'movie' } | { kind: 'clip'; id: string };

/** A marked range of the movie, in movie seconds. */
export interface Range { a: number | null; b: number | null }
/** A moment of the demo in one item of the movie (DemoMoment: and how long it has been on the screen where the demo
 *  stands still). */
interface Moment extends DemoMoment { item: string }
/** The same, for where the playhead should be. */
type Place = { id: string } & DemoMoment;

/**
 * What is picked on the Edit screen. `by` says when it was not the clip or the effect itself that was
 * clicked: 'panel' is something of it in the side panel (a square, a camera, a transition), and Delete takes
 * that off, never the clip; 'playhead' is the clip that is on screen, which nobody picked: Delete does nothing.
 */
export type EditSelection =
  | { kind: 'item'; id: string; by?: 'panel' | 'playhead' }
  | { kind: 'effect'; item: string; id: string; by?: 'panel' }
  /** One key of a camera path, a field of view effect or a focus effect (`effect` is the effect's id). */
  | { kind: 'key'; item: string; effect: string; key: string }
  /** One point of an item's speed line. */
  | { kind: 'speed'; item: string; point: string }
  /** A hold of an item's speed line. */
  | { kind: 'hold'; item: string; id: string }
  | { kind: 'marker'; id: string }
  | null;

/** An edit of an item's speed line that is under way (a drag, a slider): the line and the item's
 *  length on screen as they were when it began. */
export interface SpeedEdit {
  item: string;
  line: SpeedLine;
  length: number;
}

/** What keeping an item's length came to on the last edit of its speed line. */
export interface SpeedNote {
  item: string;
  /** Seconds on screen the item should have kept, and the seconds it has. */
  wanted: number;
  got: number;
}

/** A moment marked on the movie timeline, in movie time. */
export interface TimelineMark {
  /** Movie (output) seconds. */
  t: number;
  kind: 'kill' | 'headshot' | 'death' | 'bomb' | 'marker';
  /** The item it is in, and its demo time. */
  item: string;
  demo: number;
  /** A marker's id. */
  id?: string;
  /** For the tooltip: "Kill: rook", "Bomb planted". */
  label: string;
}

/** Something about the saved edits that every screen has to show, and what can be done about it. */
export interface EditsNotice {
  text: string;
  actions: { label: string; title: string; run: () => void }[];
}

/** The edits next to the open demo (<name>.studio.json), with the checksum of the file. */
interface Sidecar { part: DemoPart; checksum: string }

interface DemoState extends ProjectState {
  /** What its edits are saved under (src/core/demoid.ts); '' until it is known. */
  key: string;
  id: DemoId | null;
  fileName: string;
  /** Its path in the demo list, or the file name of a demo that was dropped into the window. */
  path: string;
  endTime: number;
  /** For the saved record. */
  facts: SavedDemo;
  /** The highlights as detection found them (never changed). */
  detected: Highlight[];
  /** Detection and the saved edits are both in. */
  ready: boolean;
  /** The saved edits could not be read. The clips stay locked, and nothing is written, until they can
   *  be. `skippable`: it is the storage of versions before 3.2. */
  failed: { reason: string; skippable: boolean } | null;
  /** Nothing is saved: the edits were made with a newer version of the program, or something in
   *  them cannot be used (`raw` when they are not in the demo's file yet). */
  locked: { why: 'newer' } | { why: 'broken'; raw: unknown } | null;
  /** Keep the version in the demo's file when it is replaced next: the user is about to replace all
   *  of it. */
  keep: boolean;
  /** The file next to the demo that the user does not want to be asked about (keepMine): its checksum. */
  leftAlone?: string;
  /** Ends the reading of its saved edits. */
  stop: AbortController;
}

/** A change of a clip's buildup: what the clip had before it (its parts, its pieces, the order of the movie), and how it has left the clip
 *  and the movie (`side`: its pieces follow each other). `cut`: how the clip was trimmed on the Clips screen, `whole`: it was taken off in
 *  one go, `starts`, `ends` and `holds`: the edges and the pauses that the change gave the pieces. `base` and `result`: the saved state before
 *  it and after it (base null: too long ago to be undone), `ticks`: the parts for the next buildup, before it and after it. */
interface PartsChange {
  of: DemoTimeline; clip: string; cut: string; base: string | null; result: string | null; ticks: [BuildupPart[], BuildupPart[]]; whole: boolean; starts: number[]; ends: number[]; holds: string[];
  parts: PartSet; pieces: DraftItem[]; order: string[]; left: string; then: string[]; side: boolean;
}

/** How a clip is trimmed on the Clips screen. */
const cutOf = (h: Highlight): string => JSON.stringify([h.start, h.end, !!h.whole]);
/** What is worked out once of a clip: its whole buildup, every stretch that it can show from above, and the parts that it gets, by the ones
 *  that were ticked last. */
interface Story { whole: Buildup | null; above: FromAbove[]; coming: Map<string, PartSet> }

/** A moment of the demo in the items of a clip; one that none of them shows is the nearest one that is shown. */
function nearestIn(on: readonly MovieItem[], from: { demo: number; into: number }): PartAt | null {
  const at = on.find((it) => from.demo >= it.start && from.demo < it.end), [next] = on.filter((it) => it.start > from.demo).sort((a, b) => a.start - b.start), last = on.reduce<MovieItem | null>((a, it) => (!a || it.end > a.end ? it : a), null);
  return at ? { item: at, demo: from.demo, into: from.into } : next ? { item: next, demo: next.start, into: 0 } : last ? { item: last, demo: last.end - 0.001, into: 0 } : null;
}

/** A part of a buildup in the movie: the item it is in, the moment that shows it (`into`: seconds into the pause there), and what it is. */
export interface PartAt { item: MovieItem; demo: number; into: number; hold?: Hold; effect?: HighlightEffect }

const BOMB_LABEL: Record<string, string> = { planted: 'Bomb planted', defused: 'Bomb defused', exploded: 'Bomb exploded' };

const MORE_EDITS = 'There are more edits of this demo, made with a version before 3.2. They are under "Earlier versions...".';

export class Project {
  readonly app: StudioApp;
  private demo: DemoState | null = null;

  // ---- Clips screen
  private selectedId: string | null = null;
  /** Marked range on the Clips screen (demo times) for a new clip. */
  marks: { a: number | null; b: number | null } = { a: null, b: null };
  /** Show clips where the player was mostly outside the recorder's view. */
  showHidden = false;
  /** Show the clips that were thrown away. */
  showDiscarded = false;

  // ---- Edit screen
  /** What is picked on the movie timeline. */
  sel: EditSelection = null;
  /** The row of the side panel that is open: its lane is lit on the movie timeline. */
  get openRow(): EffectType | 'speed' | 'pause' | null { return this.row; }
  set openRow(row: EffectType | 'speed' | 'pause' | null) { this.row = row; if (row) this.buildupOpen = false; }
  private row: EffectType | 'speed' | 'pause' | null = null;
  /** In the place of a row: the settings of the picked clip's buildup. */
  buildupOpen = false;
  /** The kill the side panel puts effects on: its mark stands out on the movie timeline. */
  openKill: { item: string; time: number } | null = null;
  /** What the side panel of the Edit screen does for Delete (an EditSelection by 'panel'): is something on where it
   *  was clicked last, what that is, and take it off. */
  panelPick: { on: () => boolean; text: () => string; takeOff: () => void } | null = null;
  /** The range that is marked: its two ends in movie time, the moments of the demo they are on, and the plan of
   *  the movie the times are of. */
  private rangeNow: Range = { a: null, b: null };
  private rangeOn: { a: Moment | null; b: Moment | null; plan: JobPlan | null } = { a: null, b: null, plan: null };
  /** The view shows the movie's moment from the fly camera (app.state.camera, free) with the
   *  camera paths drawn in it, in place of the movie as it will be exported. */
  fly = false;
  /** Set when the last edit of a speed line could not keep its item's length (see keepLength in
   *  ./speedline.ts); the Edit screen says so. */
  speedNote: SpeedNote | null = null;
  /** The Edit screen shows the movie raw just now (showRaw). */
  private raw = false;
  /** Where the movie was when that began. */
  private rawFrom: Place | null = null;
  /** Draws over the fly camera's picture (the camera paths; set by the Edit screen's path view). */
  flyOverlay: LookFrom['over'] | null = null;
  /** The camera the Clips screen had before the fly camera took its place. */
  private clipsCamera: CameraSpec | null = null;

  // ---- Export screen
  target: ExportTarget = { kind: 'movie' };
  /** An export is running (buttons are off). */
  exporting = false;
  output: RenderJob['output'] = loadOutput();
  /** The last export format the user picked (MP4 by default). */
  format: ExportFormat = loadFormat();

  /** A message for the Clips panel (detection failed...). */
  message = '';
  /** What there was to say about the edits of this demo when it was opened (see notes). */
  private said: string[] = [];
  /** The file next to the demo holds other edits than the ones saved here (useSidecar, keepMine). */
  sidecarOffer: Sidecar | null = null;

  /** The open demo and its map as the orbit and follow cameras read them. */
  readonly world: MoveWorld;
  private source: JobSource | null = null;
  /** What the source plays: `${screen}|${job as JSON}`. */
  private sourceKey = '';
  private screen: Screen;
  private listeners = new Set<() => void>();
  private store: EditsStore;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private rebuildQueued = false;
  /** The movie's job and plan; dropped on every change. */
  private planCache: { plan: JobPlan | null; job: RenderJob | null } | null = null;
  /** Where the playhead should be once the preview is rebuilt: an item ('': whichever has it) and its demo time. */
  private pendingSeek: Place | null = null;
  /** The demo whose list started with the clips of the one who recorded it. */
  private ownFirst: DemoState | null = null;
  /** For every state of a clip that a trim has made: the one it started from (cutTo). */
  private trimRoots = new Map<string, ClipState>();
  // undo: the project as JSON before each step
  private undoStack: string[] = [];
  private redoStack: string[] = [];
  private committed = '';
  private commitTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(app: StudioApp, store = new EditsStore()) {
    this.app = app;
    this.store = store;
    this.world = appMoveWorld(app);
    this.screen = app.state.screen;
    app.on('timeline', () => this.openDemo());
    app.on('state', () => {
      if (app.state.screen !== this.screen) {
        this.screen = app.state.screen;
        this.screenChanged();
        return;
      }
      // the view went back to the demo ("Back to the demo"): leave the clip
      if (this.source && app.frameSource !== this.source) this.dropPreview();
    });
    store.on(() => this.emit());
    onFlushProjectSaves(() => this.flush());
    addEventListener('pagehide', () => store.leave(() => this.saveNow()));
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') this.saveNow(); });
    this.openDemo();
  }

  on(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => { this.listeners.delete(cb); };
  }

  emit(): void {
    for (const cb of [...this.listeners]) {
      try { cb(); } catch (err) { console.error('[project] listener failed', err); }
    }
  }

  // ------------------------------------------------------------ demo

  get ready(): boolean { return !!this.demo?.ready; }

  private openDemo(): void {
    this.saveNow();
    this.demo?.stop.abort();
    this.dropPreview(false);
    this.selectedId = null;
    this.sel = null;
    this.speedNote = null;
    this.range = { a: null, b: null };
    this.marks = { a: null, b: null };
    // a new demo starts in first person (the app set its camera already)
    this.fly = false;
    this.clipsCamera = null;
    this.app.flyPreview = false;
    this.target = { kind: 'movie' };
    this.message = '';
    this.said = [];
    this.sidecarOffer = null;
    this.undoStack = [];
    this.trimRoots.clear();
    this.redoStack = [];
    this.planCache = null;
    // (they hold the demo they are about)
    this.reload = this.goOn = () => {};
    const tl = this.app.timeline;
    this.stories = { of: null, by: new Map() };
    this.why = null;
    this.changes = [];
    this.buildupOpen = false;
    if (!tl) { this.demo = null; this.emit(); return; }
    const id = this.app.demoId ?? null, fileName = tl.info.fileName, path = this.app.state.demoPath ?? fileName;
    const recordedEnd = tl.info.recordedEnd ?? tl.info.endTime;
    const d: DemoState = {
      ...emptyState([]), key: '', id, fileName, path, endTime: recordedEnd, detected: [], ready: false, failed: null, locked: null, keep: false,
      facts: { file: fileName, path: this.app.demoFile ? '' : path, size: id?.size ?? 0, seconds: recordedEnd - tl.info.startTime, game: 'cs16' },
      stop: new AbortController(),
    };
    // a demo file export opened with its .studio.json next to it
    const beside = this.app.demoSidecar;
    this.demo = d;
    this.emit();
    // detection takes a moment on a long demo: let the window draw first
    setTimeout(() => {
      if (this.demo !== d || this.app.timeline !== tl) return;
      try {
        d.detected = detectHighlights(tl, this.app.map);
      } catch (err) {
        console.error('[project] detection failed', err);
        this.message = 'The program could not look for clips in this demo. "Report a problem..." in Settings shows why. You can still add clips of your own.';
      }
      void this.load(d, tl, beside);
    }, 30);
  }

  /** Get the saved edits of the demo and put them on its clips. */
  private async load(d: DemoState, tl: DemoTimeline, beside: unknown): Promise<void> {
    d.failed = null;
    this.emit();
    let got: Loaded;
    let sidecar: Sidecar | 'useless' | null = null;
    try {
      d.key ||= d.id?.key ?? await nameKey(d.fileName, d.endTime);
      sidecar = await this.readBeside(tl, beside);
      const imported = sidecar && sidecar !== 'useless' ? [sidecar.part.clip.id] : [];
      got = await this.store.load({ key: d.key, id: d.id, path: d.path, fileName: d.fileName, tl, detected: d.detected, imported }, d.stop.signal);
    } catch (err) {
      console.error('[project] the saved edits could not be read', err);
      got = { kind: 'failed', reason: '', skippable: false };
    }
    if (this.demo !== d || this.app.timeline !== tl) return;
    this.said = sidecar === 'useless' ? ['The edits file next to this demo could not be used.'] : [];
    const usable = sidecar === 'useless' ? null : sidecar;
    if (got.kind === 'failed') {
      d.failed = { reason: got.reason, skippable: got.skippable };
      this.reload = () => { if (this.demo === d && d.failed) void this.load(d, tl, beside); };
      this.goOn = () => { if (this.demo === d && d.failed) this.start(d, tl, { kind: 'none', damaged: false }, usable, true); };
      this.emit();
      return;
    }
    try {
      this.start(d, tl, got, usable);
    } catch (err) {
      // a mistake in here must not take the clips away, and must not write over what is saved
      console.error('[project] the saved edits could not be put on the clips', err);
      Object.assign(d, emptyState(d.detected));
      d.locked ??= { why: 'broken', raw: got.kind === 'found' && got.source !== 'file' ? got.record : null };
      d.ready = true;
      this.planCache = null;
      this.emit();
    }
  }

  /** The clip in the .studio.json next to the demo: null without such a file, 'useless' when there is
   *  one that cannot be used. */
  private async readBeside(tl: DemoTimeline, json: unknown): Promise<Sidecar | 'useless' | null> {
    if (json === null || json === undefined) return null;
    try {
      const s = readSidecar(json);
      if (s) return { part: partFromSidecar(s, tl.info.startTime, tl.info.endTime), checksum: await textChecksum(JSON.stringify(json)) };
    } catch (err) { console.error('[project] the edits file next to the demo could not be used', err); }
    return 'useless';
  }

  /** The saved edits are in (or there are none): put them on the clips and unlock the list. Edits that
   *  could not be used are not written over. */
  private start(d: DemoState, tl: DemoTimeline, got: Exclude<Loaded, { kind: 'failed' }>, sidecar: Sidecar | null, unread = false): void {
    if (got.kind === 'broken') d.locked = { why: 'broken', raw: got.raw };
    if (got.kind === 'newer') d.locked = { why: 'newer' };
    if (got.kind === 'found' || got.kind === 'newer') {
      try {
        const { kept, hidden } = this.putOn(d, tl, got.record);
        if (kept === 1) this.said.push('1 clip with your edits was not found by this version of the program. It is kept as you left it.');
        else if (kept) this.said.push(`${kept} clips with your edits were not found by this version of the program. They are kept as you left them.`);
        if (hidden === 1) this.said.push('1 clip with your edits has no place in this demo. It is not shown, but it stays saved.');
        else if (hidden) this.said.push(`${hidden} clips with your edits have no place in this demo. They are not shown, but they stay saved.`);
        if (!d.facts.path && got.record.demo?.path) d.facts.path = String(got.record.demo.path);
      } catch (err) {
        console.error('[project] the saved edits could not be used', err);
        d.locked ??= { why: 'broken', raw: got.kind === 'found' && got.source !== 'file' ? got.record : null };
        Object.assign(d, emptyState(d.detected));
      }
    } else Object.assign(d, emptyState(d.detected));
    if (unread) d.unread = true;
    if (got.kind === 'none' && got.before) d.before = got.before;

    /** The state on the clips is not in the demo's file yet. */
    let write = false;
    if (got.kind === 'found' && !d.locked) {
      write = got.source !== 'file' || !!got.late;
      if (got.more) d.more = true;
      const from = got.instead?.date ? formatDate(Date.parse(got.instead.date)) : 'before version 3.2';
      if (got.instead) this.said.push(`${got.instead.why === 'damaged' ? 'The saved edits of this demo were damaged.' : 'The file with the edits of this demo is gone.'} These are the ones from ${from}.`);
      if (got.converted) this.said.push('Edits made in an earlier version were converted. The old data is still on this PC.');
    } else if (got.kind === 'none' && got.damaged) {
      this.said.push('The saved edits of this demo were damaged and could not be read. There is no earlier version of them.');
    }

    let imported: Highlight | null = null;
    if (sidecar && !d.locked && d.sidecar?.checksum !== sidecar.checksum) {
      // edits saved for this demo win; the file only fills a demo that has none
      if (projectIsEmpty(this.record(d))) {
        try {
          imported = importClip(d, sidecar.part, sidecar.checksum);
          write = true;
          console.info('[project] edits restored from the file next to the demo');
        } catch (err) {
          console.error('[project] the edits file next to the demo could not be used', err);
          Object.assign(d, emptyState(d.detected));
          this.said.push('The edits file next to this demo could not be used.');
        }
      } else if (this.sameEdits(sidecar.part)) d.sidecar = { checksum: sidecar.checksum };
      else this.sidecarOffer = sidecar;
    }

    const found = got.kind === 'found' ? got : null;
    // the edits as they were taken over: while they stay like this, what an older version changes counts
    if (imported || (found?.source === 'before' && !d.locked)) d.before = { seen: {}, ...d.before, taken: workSum(this.record(d), d.detected) };

    d.failed = null;
    d.ready = true;
    this.planCache = null;
    this.committed = this.fingerprint();
    if (found?.base !== undefined) this.store.seen(d.key, d.fileName, found.base);
    if (write) {
      // what came from elsewhere is kept when the first change replaces it, and so is the version in the file
      // when it takes its place now; `others` are more edits that were found for this demo
      const elsewhere = !!imported || found?.source === 'before' || found?.source === 'recording';
      d.keep ||= !!found?.keep;
      // (looked for again: the edits themselves are the ones in the file, so they keep their date)
      const savedAt = found?.late && !imported ? found.record.savedAt : undefined;
      if (savedAt && !found?.others?.length) this.store.note(d.key, d.fileName, this.record(d), { demo: d.facts, savedAt, savedBy: programVersion() });
      else this.saveNow({ keepNext: elsewhere, others: found?.others }, savedAt);
    } else if (!d.locked) this.store.unchanged(d.key, d.fileName, this.record(d));
    if (imported && this.screen === 'clips') this.select(imported.id, false);
    else this.startWithOwn(d, tl);
    this.syncPreview();
    this.emit();
  }

  /** In a recording of their own people look for their own clips: the list starts with them. */
  private startWithOwn(d: DemoState, tl: DemoTimeline): void {
    const own = tl.info.hltv ? 0 : tl.info.recorderSlot;
    if (this.ownFirst === d || !own || this.player() !== null || !d.all.some((h) => h.slot === own)) return;
    this.ownFirst = d;
    this.app.set({ highlightPlayer: own });
  }

  /** The demo's edits hold the clip of the file next to it with the same edit (3.1 and older did not
   *  note that they had read the file). */
  private sameEdits(part: DemoPart): boolean {
    const h = this.byId(part.clip.id);
    if (!h) return false;
    // (older versions kept nothing after the recorded end)
    const until = round3(this.demo!.endTime);
    const plain = (list: readonly DraftItem[]): string => JSON.stringify(list.map(({ start, end, effects, speed }) => [start, Math.min(end, until), effects, speed ?? null]));
    return plain(this.clipItems(h) ?? rawPart(h).items) === plain(part.items);
  }

  /** Put a saved project on the clips found in the demo. Nothing changes when it cannot be used. */
  private putOn(d: DemoState, tl: DemoTimeline, saved: SavedProject): { kept: number; hidden: number } {
    const r = readProject(saved, d.detected, tl);
    delete d.convertedFrom;
    delete d.sidecar;
    delete d.unread;
    delete d.more;
    delete d.before;
    Object.assign(d, r.state);
    this.planCache = null;
    return r;
  }

  /** Put another state of the edits in the place of this one (undo, an earlier version). What is still
   *  to be read or to be looked at, what was seen of older versions, and a file next to the demo that is
   *  to be left alone, stays as it is. */
  private putInstead(d: DemoState, tl: DemoTimeline, saved: SavedProject): void {
    const { unread, more, before, leftAlone } = d;
    this.putOn(d, tl, { ...saved, unread, more, before, ...(leftAlone ? { sidecar: { checksum: leftAlone } } : {}) });
  }

  // ------------------------------------------------------------ what there is to say about the saved edits

  /** What there is to say about the edits of this demo, for the Clips panel. */
  get notes(): string[] {
    return this.demo?.more && this.hasOlder() ? [...this.said, MORE_EDITS] : this.said;
  }

  /** Try to read the saved edits again, and go on without them (both set while that failed). */
  private reload: () => void = () => {};
  private goOn: () => void = () => {};

  /** What every screen has to show about the saved edits; null when all is well. */
  notice(): EditsNotice | null {
    const d = this.demo;
    if (d?.failed) {
      return {
        text: `Your edits of this demo could not be read. ${d.failed.reason}`.trim(),
        actions: [
          { label: 'Try again', title: 'Read the saved edits again', run: () => this.reload() },
          ...(d.failed.skippable ? [{
            label: 'Go on without them', run: () => this.goOn(),
            title: 'Show the clips without the edits that versions before 3.2 saved. They are looked for again the next time this demo is opened.',
          }] : []),
        ],
      };
    }
    const bad = this.store.problem(d?.key ?? '');
    if (bad) {
      const edits = `Your edits ${bad.key === d?.key ? '' : `of ${bad.file} `}are`;
      return {
        text: bad.saved ? `${edits} saved, but earlier versions of them could not be kept. ${bad.reason}` : `${edits} not being saved. ${bad.reason}`,
        actions: [{ label: 'Try again', title: 'Save them now. It is also tried again by itself.', run: () => this.store.tryAgain() }],
      };
    }
    if (d?.locked?.why === 'newer') {
      return { text: 'These edits were made with a newer version of the program. They are shown as far as this version understands them, and nothing is saved.', actions: [] };
    }
    if (d?.locked) {
      return {
        text: 'The saved edits of this demo are damaged and could not be used. They stay as they are, and nothing is saved for this demo.',
        actions: [{ label: 'Start without them', title: 'Start this demo without edits. The damaged ones are kept as an earlier version.', run: () => this.startWithout() }],
      };
    }
    return null;
  }

  /** What the panels show in place of the clips until `ready`. */
  get waitText(): string {
    return this.demo?.failed ? 'The clips are shown as soon as your edits have been read.' : 'Looking for clips...';
  }

  /** Give up saved edits that cannot be used: they go to the older versions, and saving is on again. */
  private startWithout(): void {
    const d = this.demo;
    if (!d?.ready || d.locked?.why !== 'broken' || this.exporting) return;
    const raw = d.locked.raw;
    d.locked = null;
    d.keep = true;
    this.saveNow({ others: raw ? [raw] : [] });
    this.emit();
  }

  // ------------------------------------------------------------ earlier versions, and the file next to the demo

  /** There are older versions of this demo's edits to go back to. */
  hasOlder(): boolean {
    const d = this.demo;
    return !!d?.ready && d.locked?.why !== 'newer' && this.store.olderCount(d.key) > 0;
  }

  /** The older versions of the open demo's edits, the newest first, and how to go back to one. Both
   *  reject with a sentence. */
  async olderVersions(): Promise<{ list: OlderVersion[]; use: (name: string) => Promise<void> }> {
    const d = this.demo;
    if (!d) return { list: [], use: async () => {} };
    const list = await this.store.listOlder(d.key);
    // the user sees them now: it is not said again
    if (this.demo === d && d.more && list.length) this.noteDown(() => { delete d.more; });
    return { list, use: (name) => this.useOlder(d, name) };
  }

  /** Put an older version in the place of the edits: one undo step, saved as usual (the version it
   *  replaces is kept). */
  private async useOlder(d: DemoState, name: string): Promise<void> {
    const tl = this.app.timeline;
    if (this.demo !== d || !d.ready || !tl || d.locked?.why === 'newer' || this.exporting) return;
    // the last change is written first: what is replaced is kept as it is now
    await this.flush().catch(() => {});
    const raw = await this.store.oneOlder(d.key, name);
    if (this.demo !== d || this.app.timeline !== tl || this.exporting) return;
    if ((recordVersion(raw) ?? 0) > RECORD_VERSION) throw new Error('This earlier version was made with a newer version of the program.');
    this.commit();
    let saved: SavedProject | null = null;
    try {
      saved = checkProject(raw);
      // (the file next to the demo was read or put aside all the same)
      if (saved) this.putInstead(d, tl, { ...saved, sidecar: d.sidecar ?? saved.sidecar });
    } catch (err) { console.error('[project] an older version could not be used', err); saved = null; }
    if (!saved) throw new Error('This earlier version is damaged and cannot be used.');
    const damaged = d.locked?.why === 'broken' ? d.locked.raw : null;
    d.locked = null;
    d.keep = true;
    this.afterReplace();
    this.commit();
    this.saveNow({ others: damaged ? [damaged] : [] });
  }

  /** Take the edits of the file next to the demo: its clip replaces what is here for the same clip. */
  useSidecar(): void {
    const d = this.demo, s = this.sidecarOffer;
    if (!d?.ready || !s || this.exporting) return;
    this.commit();
    const h = importClip(d, s.part, s.checksum);
    this.sidecarOffer = null;
    d.keep = true;
    this.afterReplace();
    this.commit();
    if (this.screen === 'clips') this.select(h.id, false);
  }

  /** Keep the edits as they are; the file next to the demo is not offered again until it changes. */
  keepMine(): void {
    const d = this.demo, s = this.sidecarOffer;
    if (!d?.ready || !s) return;
    this.sidecarOffer = null;
    d.leftAlone = s.checksum;
    this.noteDown(() => { d.sidecar = { checksum: s.checksum }; });
  }

  /** Change something in the record that is no edit: there is nothing to undo, and the edits keep their
   *  date (the version in the file is not one to go back to). */
  private noteDown(change: () => void): void {
    this.commit();
    this.saveNow();
    change();
    this.committed = this.fingerprint();
    this.saveNow({}, this.store.savedAt(this.demo?.key ?? ''));
    this.emit();
  }

  // ------------------------------------------------------------ saving and undo

  private record(d: DemoState): SavedProject {
    return writeProject(d, d.detected, d.fileName, d.endTime);
  }

  private fingerprint(): string {
    const d = this.demo;
    return d ? JSON.stringify(this.record(d)) : '';
  }

  /** The date of a state that is saved now. No two states have the same one: by it the server knows a save that
   *  is only sent again. */
  private dateNow(): string {
    const now = Date.now(), last = Date.parse(this.store.savedAt(this.demo?.key ?? '') ?? '');
    return new Date(last >= now && last < now + 1000 ? last + 1 : now).toISOString();
  }

  /** Hand the edits to the store, which writes them when they changed. */
  saveNow(opts: Pick<SaveOptions, 'keepNext' | 'others'> = {}, savedAt = this.dateNow()): void {
    if (this.saveTimer) { clearTimeout(this.saveTimer); this.saveTimer = null; }
    const d = this.demo;
    if (!d || !d.ready || d.locked) return;
    const facts = { demo: d.facts, savedAt, savedBy: programVersion() };
    if (this.store.save(d.key, d.fileName, this.record(d), facts, { ...opts, keep: d.keep })) d.keep = false;
  }

  private queueSave(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.saveNow(), 400);
  }

  /** Save now and wait until it is written. Rejects, with a sentence, when it could not be. */
  async flush(): Promise<void> {
    this.saveNow();
    await this.store.flush();
  }

  /** The same for closing the program, with an answer before it stops waiting. */
  async saveForClose(): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('Saving them is taking longer than usual.')), CLOSE_SAVE_MS);
    });
    try { await Promise.race([this.flush(), late]); } finally { clearTimeout(timer); }
  }

  /**
   * Close the undo step: everything changed since the last commit is undone together. Called by
   * itself half a second after the last change; the timelines call it when a drag ends.
   */
  commit(): void {
    if (this.commitTimer) { clearTimeout(this.commitTimer); this.commitTimer = null; }
    if (!this.demo?.ready) return;
    const now = this.fingerprint();
    if (now === this.committed) return;
    this.undoStack.push(this.committed);
    // (a change of a buildup that is too long ago to be undone stays a part of what there is)
    if (this.undoStack.length > UNDO_STEPS) { const gone = this.undoStack.shift(); for (const c of this.changes) if (c.base === gone) c.base = null; }
    this.redoStack = [];
    this.committed = now;
  }

  /** There is a step to undo (a change still waiting for its commit counts). */
  canUndo(): boolean { return this.undoStack.length > 0 || this.commitTimer !== null; }
  canRedo(): boolean { return this.redoStack.length > 0; }

  undo(): void {
    if (this.exporting) return;
    this.commit();
    const prev = this.undoStack.pop();
    if (prev === undefined) return;
    this.redoStack.push(this.committed);
    this.tickAgain(this.changes.find((x) => x.base === prev && x.result === this.committed)?.ticks[0]);
    this.restoreSnapshot(prev);
  }

  redo(): void {
    if (this.exporting) return;
    this.commit();
    const next = this.redoStack.pop();
    if (next === undefined) return;
    this.undoStack.push(this.committed);
    this.tickAgain(this.changes.find((x) => x.base === this.committed && x.result === next)?.ticks[1]);
    this.restoreSnapshot(next);
  }

  private restoreSnapshot(json: string): void {
    const d = this.demo, tl = this.app.timeline;
    if (!d || !tl) return;
    this.putInstead(d, tl, JSON.parse(json) as SavedProject);
    this.committed = this.fingerprint();
    this.afterReplace();
  }

  /** The whole project was replaced: drop picks of things that are gone, save and redraw. */
  private afterReplace(): void {
    if (this.selectedId && !this.byId(this.selectedId)) this.selectedId = null;
    if (this.sel?.kind === 'item' && !this.item(this.sel.id)) this.sel = null;
    if (this.sel?.kind === 'effect' && !this.item(this.sel.item)?.effects.some((e) => e.id === (this.sel as { id: string }).id)) this.sel = null;
    if (this.sel?.kind === 'key' && !this.selectedKey()) this.sel = null;
    if (this.sel?.kind === 'speed' && !this.selectedSpeedPoint()) this.sel = null;
    if (this.sel?.kind === 'hold' && !this.selectedHold()) this.sel = null;
    if (this.sel?.kind === 'marker' && !this.movie().markers.some((m) => m.id === (this.sel as { id: string }).id)) this.sel = null;
    this.speedNote = null;
    if (this.target.kind === 'clip' && !this.byId(this.target.id)) this.target = { kind: 'movie' };
    this.planCache = null;
    this.queueSave();
    this.syncPreview();
    this.emit();
  }

  /** Something in the project changed: save it, open an undo step and redraw the preview at the
   *  same moment (once per frame while dragging). */
  private touch(): void {
    this.planCache = null;
    this.queueSave();
    if (this.commitTimer) clearTimeout(this.commitTimer);
    this.commitTimer = setTimeout(() => this.commit(), 500);
    if (!this.rebuildQueued) {
      this.rebuildQueued = true;
      requestAnimationFrame(() => {
        this.rebuildQueued = false;
        this.syncPreview();
        this.emit();
      });
    }
    this.emit();
  }

  // ------------------------------------------------------------ clips (the Clips screen)

  all(): Highlight[] { return this.demo?.all ?? []; }

  byId(id: string | null): Highlight | null {
    if (!id) return null;
    return this.demo?.all.find((h) => h.id === id) ?? null;
  }

  /** Player picked in the left panel, or null for everybody. */
  player(): number | null { return this.app.state.highlightPlayer; }

  isDiscarded(id: string): boolean { return !!this.demo?.discarded.includes(id); }

  /**
   * Clips shown for the picked player (or everybody), by round then time. A clip that lies in the clip of its
   * whole round is not listed by itself, unless something is done with it. The ones with low
   * coverage only when showHidden (`hidden` counts the others) or when an edit is on them, the thrown
   * away ones only when showDiscarded (`discarded` counts them all).
   */
  visible(): { list: Highlight[]; hidden: number; discarded: number } {
    const slot = this.player(), mine = this.listed().filter((h) => slot === null || h.slot === slot);
    const thrown = mine.filter((h) => this.isDiscarded(h.id));
    const rest = mine.filter((h) => !this.isDiscarded(h.id));
    const shown = rest.filter((h) => this.showHidden || h.kind === 'manual' || h.coverage >= MIN_SHOWN_COVERAGE || h.id === this.selectedId || this.kept(h.id) || this.clipEdited(h.id));
    const list = this.showDiscarded ? mine.filter((h) => shown.includes(h) || thrown.includes(h)) : shown;
    return { list, hidden: rest.length - shown.length, discarded: thrown.length };
  }

  /** The clips without the ones that lie in the clip of their whole round. One that something is done with is there by
   *  itself all the same. */
  listed(): Highlight[] {
    const roundOf = (h: Highlight): string => `${h.slot}:${h.round}`, all = this.all();
    const rounds = new Set(all.filter((h) => h.kind === 'round').map(roundOf));
    return all.filter((h) => h.kind === 'round' || h.kind === 'manual' || !rounds.has(roundOf(h))
      || h.id === this.selectedId || isTrimmed(h) || this.isDiscarded(h.id) || this.kept(h.id) || this.clipEdited(h.id));
  }

  /** The clip picked on the Clips screen. */
  selected(): Highlight | null { return this.byId(this.selectedId); }

  /** Pick a clip on the Clips screen and play it in the main view (null: back to the demo). */
  select(id: string | null, play = true): void {
    const h = this.byId(id);
    this.marks = { a: null, b: null };
    this.selectedId = h?.id ?? null;
    this.syncPreview(0);
    if (h && this.previewing()) { if (play) this.app.play(); else this.app.pause(); }
    this.emit();
  }

  /** The demo's start and end (limits for trims and effects). */
  limits(): { min: number; max: number } {
    const tl = this.app.timeline;
    return tl ? { min: tl.info.startTime, max: tl.info.endTime } : { min: 0, max: 0 };
  }

  /** Set a clip's rough cut; an edge jumps over waiting that is left out. Its items on the timeline whose edge sat on
   *  the old edge follow. */
  trimClip(h: Highlight, start: number, end: number): void {
    const d = this.demo;
    if (!d) return;
    const { min, max } = this.limits(), to = { ...h }, cut = overWaits(h, start, end);
    trimClip(to, cut.start, cut.end, min, max);
    if (h.start === to.start && h.end === to.end) return;
    this.cutTo(d, h, () => { h.start = to.start; h.end = to.end; });
    this.touch();
  }

  /**
   * A change of the rough cut. Where the pieces of a clip end up must not depend on the way: not on what a handle has
   * passed while it was dragged, and not on the number of trims. So each one starts from the state in which the person
   * left the clip before the first of them. That is remembered for every state that a trim has made: any other change,
   * and an undo of the trims, leads to a state that is not among them, or to one that is, with its own beginning.
   */
  private cutTo(d: DemoState, h: Highlight, change: () => void): void {
    const now = stateText(d.movie, h, d.drafts[h.id]), root = this.trimRoots.get(now) ?? clipState(d.movie, h, d.drafts[h.id]);
    // (a step in the middle of a drag: nothing leads back to it)
    if (this.commitTimer) this.trimRoots.delete(now);
    const waiting = putBack(d.movie, h, root), was = { ...h };
    if (waiting.length) d.drafts[h.id] = waiting; else delete d.drafts[h.id];
    change();
    // (a found clip knows its kills; one that the user marked has the ones that lie in it)
    if (h.kind === 'manual' && !isImported(h) && this.app.timeline) h.kills = killsOf(this.app.timeline, h.slot, h.start, h.end);
    if (h.start !== was.start || h.end !== was.end) this.followCut(d, h, was);
    this.fixPicks();
    this.trimRoots.set(stateText(d.movie, h, d.drafts[h.id]), root);
    if (this.trimRoots.size > TRIM_ROOTS) this.trimRoots.delete(this.trimRoots.keys().next().value!);
  }

  /** "Reset trim" has something to do. (The waiting in an edited clip is the business of the Edit screen.) */
  trimmed(h: Highlight): boolean { return isTrimmed(this.clipEdited(h.id) ? { ...h, whole: false } : h); }

  /** Back to the detected (or marked) range. */
  resetClip(h: Highlight): void {
    const d = this.demo;
    if (!d || !this.trimmed(h)) return;
    const whole = h.whole && this.clipEdited(h.id), was = { ...h };
    if (h.whole && !whole) { delete h.whole; this.followCut(d, h, was); }
    this.cutTo(d, h, () => { resetClip(h); if (whole) h.whole = true; });
    this.touch();
    this.commit();
  }

  /** Show the waiting between the parts of a round as well, or leave it out again. Not in one that is edited: what is
   *  on the timeline would not go along. */
  setWhole(h: Highlight, on: boolean): void {
    const d = this.demo;
    if (!d || this.exporting || !h.waits || !!h.whole === on || this.clipEdited(h.id)) return;
    const was = { ...h };
    if (on) h.whole = true; else delete h.whole;
    this.followCut(d, h, was);
    this.touch();
    this.commit();
  }

  /** A clip has another rough cut than it `was`: what is on the timeline of it goes along. */
  private followCut(d: DemoState, h: Highlight, was: Highlight): void {
    const tl = this.app.timeline, on = piecesOf(d.movie, h.id), above = this.storyOf(was).above, waits = on.length ? [] : d.drafts[h.id] ?? [], parts = partsIn(on.length ? on : waits, above);
    // (one with a buildup gets the buildup of its new cut, also while it waits. The row of faces alone changes nothing of what is shown)
    if (tl && BUILDUP_PARTS.some((x) => x !== 'faces' && parts.has(x)) && !waits.some((w) => w.after !== undefined)) {
      const pieces = changeBuildup(tl, h, on.length ? on : waits, parts, !on.length || this.together(h.id), this.rememberedOf(h), was);
      if (on.length) layPieces(d.movie, h, pieces); else if (isRawDraft(pieces, h)) delete d.drafts[h.id]; else d.drafts[h.id] = pieces.map((p) => ({ id: newId('it-'), ...p }));
      this.fixPicks();
      return;
    }
    if (!h.waits) { followRoughCut(d.movie, h, was.start, was.end, d.drafts[h.id]); return; }
    const now = followParts(d.movie, h, was, d.drafts[h.id]);
    // (what waits and says no more than the raw clip is no edit)
    if (now.length && (inMovie(d.movie, h.id) || !isRawDraft(now, h))) d.drafts[h.id] = now; else delete d.drafts[h.id];
    this.fixPicks();
  }

  /** The marked range as a new clip of the watched player; picks it. */
  addManual(a: number, b: number): Highlight | null {
    const tl = this.app.timeline, d = this.demo;
    if (!tl || !d?.ready) return null;
    if (Math.abs(b - a) < MIN_PIECE) return null;
    const slot = this.app.state.watched || this.player() || tl.players[0]?.slot || 0;
    const h = manualHighlight(tl, slot, a, b);
    d.all.push(h);
    sortHighlights(d.all);
    this.marks = { a: null, b: null };
    this.touch();
    this.commit();
    this.select(h.id);
    return h;
  }

  /** Delete a clip the user added (its items leave the timeline too). */
  removeManual(id: string): void {
    const d = this.demo;
    const h = this.byId(id);
    if (!d || !h || h.kind !== 'manual') return;
    if (this.selectedId === id) this.selectedId = null;
    if (this.target.kind === 'clip' && this.target.id === id) this.target = { kind: 'movie' };
    d.all = d.all.filter((x) => x.id !== id);
    d.discarded = d.discarded.filter((x) => x !== id);
    removeClip(d.movie, id);
    delete d.drafts[id];
    dropRest(d, id);
    // the clip that the search found for the same kills is listed again
    if (isImported(h)) relistTwins(d, h, d.detected);
    this.fixPicks();
    this.touch();
    this.commit();
  }

  // ---- keep or throw away

  /** The clip is on the movie timeline. */
  kept(id: string): boolean { return !!this.demo && inMovie(this.demo.movie, id); }

  /** The clip has an edit: on the timeline (cut up, effects, a transition) or pieces waiting with it. A round lies
   *  there in its parts, and anything else is an edit of it. */
  clipEdited(id: string): boolean {
    const d = this.demo;
    if (!d) return false;
    if (d.drafts[id]) return true;
    const items = itemsOfClip(d.movie, id), h = this.byId(id);
    return items.some(isEditedItem) || (h?.waits ? items.length > 0 && !liesRaw(d.movie, id, h) : items.length > 1);
  }

  /** Keep a clip (put it at the end of the movie, with the edit that waits with it) or take it off the
   *  movie again. One that is taken off and kept again is as it was: pieces that had been cut out of it
   *  stay out. */
  keep(id: string, on?: boolean): void {
    const d = this.demo, h = this.byId(id);
    if (!d || !h) return;
    const has = inMovie(d.movie, id);
    const want = on ?? !has;
    if (want === has) return;
    if (want) {
      d.discarded = d.discarded.filter((x) => x !== id);
      this.putOnTimeline(d, h);
    } else this.takeOffTimeline(d, id);
    this.fixPicks();
    this.touch();
    this.commit();
  }

  private putOnTimeline(d: DemoState, h: Highlight): void {
    const waiting = d.drafts[h.id] ?? [], back = comingBack(waiting);
    const made = addClip(d.movie, h, back);
    if (back.length < waiting.length) d.drafts[h.id] = back.length ? waiting.filter((p) => !back.includes(p)) : standIn(waiting, made);
    else delete d.drafts[h.id];
  }

  /** Take a clip, or with `itemId` one piece of it, off the timeline. Its edit waits with the clip:
   *  every piece with its effects, speed, transition and markers. */
  private takeOffTimeline(d: DemoState, clipId: string, itemId?: string): void {
    const left = takeOff(d.movie, clipId, d.drafts[clipId], itemId);
    const h = this.byId(clipId);
    // a raw clip leaves nothing behind
    if (!left.length || (h && !inMovie(d.movie, clipId) && isRawDraft(left, h))) delete d.drafts[clipId];
    else d.drafts[clipId] = left;
  }

  /** Keep every shown clip from `fromId` to `toId` (shift-click). */
  keepRange(fromId: string, toId: string): void {
    const d = this.demo;
    if (!d) return;
    const list = this.visible().list;
    const a = list.findIndex((h) => h.id === fromId), b = list.findIndex((h) => h.id === toId);
    if (a < 0 || b < 0) { this.keep(toId, true); return; }
    for (let i = Math.min(a, b); i <= Math.max(a, b); i++) {
      const h = list[i];
      if (inMovie(d.movie, h.id) || this.isDiscarded(h.id)) continue;
      this.putOnTimeline(d, h);
    }
    this.touch();
    this.commit();
  }

  /** Throw a clip away (it leaves the list and the movie) or bring it back. */
  discard(id: string, on = true): void {
    const d = this.demo, h = this.byId(id);
    if (!d || !h || on === d.discarded.includes(id)) return;
    if (on) {
      d.discarded.push(id);
      this.takeOffTimeline(d, id);
      if (this.selectedId === id && !this.showDiscarded) this.selectedId = null;
    } else d.discarded = d.discarded.filter((x) => x !== id);
    this.fixPicks();
    this.touch();
    this.commit();
  }

  // ------------------------------------------------------------ the movie (the Edit screen)

  movie(): Movie { return this.demo?.movie ?? EMPTY_MOVIE; }

  items(): MovieItem[] { return this.movie().items; }

  item(id: string | null): MovieItem | null {
    if (!id) return null;
    return this.movie().items.find((it) => it.id === id) ?? null;
  }

  clipOf(it: MovieItem | null): Highlight | null { return it ? this.byId(it.clipId) : null; }

  /** The item picked on the timeline (also the item of a picked effect, key or speed point). */
  selectedItem(): MovieItem | null {
    const s = this.sel;
    if (s?.kind === 'marker') return this.item(this.movie().markers.find((m) => m.id === s.id)?.itemId ?? null);
    return s?.kind === 'item' ? this.item(s.id) : s ? this.item(s.item) : null;
  }

  /** The effect picked on the timeline (also the effect of a picked key). */
  selectedEffect(): { item: MovieItem; effect: HighlightEffect } | null {
    const s = this.sel;
    if (s?.kind !== 'effect' && s?.kind !== 'key') return null;
    const id = s.kind === 'key' ? s.effect : s.id;
    const item = this.item(s.item);
    const effect = item?.effects.find((e) => e.id === id);
    return item && effect ? { item, effect } : null;
  }

  /** The key picked on the timeline, in the 3D view or in the tools. */
  selectedKey(): { item: MovieItem; effect: KeyedEffect; key: EffectKey } | null {
    const s = this.sel;
    if (s?.kind !== 'key') return null;
    const item = this.item(s.item);
    const effect = item?.effects.find((e) => e.id === s.effect);
    const key = keysOf(effect).find((k) => k.id === s.key);
    return item && isKeyed(effect) && key ? { item, effect, key } : null;
  }

  private demoPath(): string { return this.app.state.demoPath ?? this.app.timeline?.info.fileName ?? ''; }

  private baseName(): string {
    const tl = this.app.timeline;
    return tl ? tl.info.fileName.replace(/\.dem$/i, '') : 'movie';
  }

  /** The movie's render job (null when the timeline is empty). */
  movieJob(): RenderJob | null {
    const items = this.items();
    if (!items.length) return null;
    const job = jobForItems(items, (id) => this.byId(id), this.output, this.demoPath(), this.targetNameOf('movie'));
    return job.clips.length ? job : null;
  }

  /** The movie laid out in movie time (null when the timeline is empty). plan.pieces[i].clip.id is
   *  the id of the item piece i shows. */
  moviePlan(): JobPlan | null {
    if (!this.planCache) {
      const job = this.movieJob();
      this.planCache = { job, plan: job ? planJob(job, this.world) : null };
    }
    return this.planCache.plan;
  }

  /** Where an item is in movie time. */
  pieceOf(itemId: string): PlannedPiece | null {
    return this.moviePlan()?.pieces.find((p) => p.clip.id === itemId) ?? null;
  }

  /** Movie time of demo time `demo` of an item (clamped to the item). Where the demo stands still that is when it comes
   *  on the screen, or `into` seconds after it. */
  outOf(itemId: string, demo: number, into = 0): number {
    const p = this.pieceOf(itemId);
    if (!p) return 0;
    const d = Math.min(p.clip.demoEnd, Math.max(p.clip.demoStart, demo));
    return Math.min(p.outEnd, p.outStart + p.outAt(d, into));
  }

  /** Where something ends in the movie that is on up to demo time `demo` of an item. The pause that ends a clip has no demo after it:
   *  what is on up to that moment is on in the pause. */
  outOfEnd(itemId: string, demo: number): number {
    const p = this.pieceOf(itemId), last = p?.segments.at(-1)?.hold;
    return p && last && demo >= last.time - 1e-6 ? p.outEnd : this.outOf(itemId, demo);
  }

  /** The item on screen at movie time t and its demo time there. */
  itemAt(t: number): ({ item: MovieItem } & DemoMoment) | null {
    const plan = this.moviePlan(), job = this.planCache?.job;
    const at = plan?.demoAt(t);
    const item = at && job ? this.item(job.clips[at.clip]?.id ?? null) : null;
    return at && item ? { item, demo: at.demo, into: at.into } : null;
  }

  /** Demo time of the playhead in an item; null when it is not in it. While one clip goes over into the
   *  next the playhead is in both. */
  timeIn(itemId: string): number | null { return this.momentIn(itemId)?.demo ?? null; }

  /** The same with how long that moment has been on the screen. */
  private momentIn(itemId: string): DemoMoment | null {
    const p = this.pieceOf(itemId), t = this.outTime();
    if (!p || !this.previewing() || t < p.outStart - 1e-6) return null;
    const last = p.outEnd >= this.movieLength() - 1e-6;
    return t < p.outEnd - 1e-6 || (last && t <= p.outEnd + 1e-6) ? p.momentAt(Math.max(0, t - p.outStart)) : null;
  }

  /** What the keys work on: the picked item while the playhead is in it, else the item on screen. */
  here(): ({ item: MovieItem } & DemoMoment) | null {
    const picked = this.selectedItem(), at = picked ? this.momentIn(picked.id) : null;
    return picked && at ? { item: picked, ...at } : this.itemAt(this.outTime());
  }

  /** The movie's length in movie seconds. */
  movieLength(): number { return this.moviePlan()?.duration ?? 0; }

  /** Movie time on screen (0 when the movie is not playing in the view). */
  outTime(): number {
    const src = this.previewing();
    if (!src || !this.raw) return src ? this.app.frameTime : 0;
    // shown raw the movie runs by another clock: where this moment is in the movie as it is edited
    const at = this.rawNow();
    return at ? this.outOf(at.id, at.demo, at.into) : 0;
  }

  /** Where the raw movie is, as a moment of the edited one. (It does not stand still anywhere: in a hold it stays where
   *  it was left.) */
  private rawNow(): Place | null {
    const src = this.previewing(), at = src?.plan.demoAt(this.app.frameTime), id = at && src?.job.clips[at.clip].id, from = this.rawFrom;
    return at && id ? { id, demo: at.demo, into: from?.id === id && Math.abs(from.demo - at.demo) < 1e-6 ? from.into : 0 } : null;
  }

  /** Show the movie on the Edit screen without effects and speed changes, at the moment it is at (a
   *  button that is held), and back. Nothing of the edit changes. */
  showRaw(on: boolean): void {
    if (on === this.raw || (on && this.screen !== 'edit')) return;
    const at = on ? this.itemAt(this.outTime()) : null;
    if (on) this.rawFrom = at && { id: at.item.id, demo: at.demo, into: at.into }; else this.pendingSeek = this.rawNow();
    this.raw = on;
    this.syncPreview();
  }

  /** Show movie time t. */
  seekOut(t: number): void {
    if (this.previewing()) this.app.seek(t);
  }

  /** Show demo time `demo` of an item (after the preview is rebuilt, when a change is waiting). */
  seekItem(itemId: string, demo: number, into = 0): void {
    if (this.rebuildQueued) { this.pendingSeek = { id: itemId, demo, into }; return; }
    this.seekOut(this.outOf(itemId, demo, into));
  }

  /** An item or effect was changed in place (a slider, a drag): save, undo step, redraw. */
  changed(): void { this.touch(); }

  /** Split the item under the playhead there; picks the second half. */
  splitAtPlayhead(): boolean {
    const d = this.demo;
    const at = this.here();
    if (!d || !at) return false;
    const second = splitItem(d.movie, at.item.id, at.demo);
    if (!second) return false;
    // a piece that waits behind the item waits behind its second half now, and an end that lies past
    // the end of this demo went along with that half
    for (const w of d.drafts[at.item.clipId] ?? []) if (w.after === at.item.id) w.after = second.id;
    const end = d.edges.get(at.item.id)?.end;
    if (end) d.edges.set(second.id, { end });
    this.sel = { kind: 'item', id: second.id };
    this.touch();
    this.commit();
    return true;
  }

  /** Put an item right after another one (a kill that is shown again) and pick it. */
  addAfter(itemId: string, it: MovieItem): boolean {
    const d = this.demo, at = d ? d.movie.items.findIndex((x) => x.id === itemId) : -1;
    if (!d || at < 0 || this.exporting) return false;
    d.movie.items.splice(at + 1, 0, it);
    this.sel = { kind: 'item', id: it.id };
    this.touch();
    this.commit();
    this.seekItem(it.id, it.start);
    return true;
  }

  /** Other pieces of the item's clip are on the timeline too. */
  isOneOfSeveral(it: MovieItem): boolean { return itemsOfClip(this.movie(), it.clipId).length > 1; }

  /** Take an item off the movie; the rest closes up. Its edit waits with the clip: with the last piece
   *  of a clip all of them come back when the clip is ticked again. */
  removeItem(id: string): boolean {
    const d = this.demo, it = this.item(id);
    if (!d || !it) return false;
    this.takeOffTimeline(d, it.clipId, id);
    this.fixPicks();
    this.range = { a: null, b: null };
    this.touch();
    this.commit();
    return true;
  }

  /** The clip has something that startOver would take away: a cut, an effect, a speed change, a
   *  transition, a marker, a piece that waits, or another range than on the Clips screen. */
  canStartOver(clipId: string): boolean {
    const d = this.demo, h = this.byId(clipId);
    return !!d && !!h && (!!d.drafts[clipId] || (inMovie(d.movie, clipId) && !liesRaw(d.movie, clipId, h)));
  }

  /** Throw a clip's edit away: it is on the timeline raw again, where its first piece was, with the
   *  start and end it has on the Clips screen. One undo step. */
  startOver(clipId: string): boolean {
    const d = this.demo, h = this.byId(clipId);
    if (!d || !h || this.exporting || !this.canStartOver(clipId)) return false;
    const was = this.here(), at = d.movie.items.findIndex((it) => it.clipId === clipId);
    removeClip(d.movie, clipId);
    delete d.drafts[clipId];
    dropRest(d, clipId);
    this.speedNote = null;
    if (at >= 0) this.sel = { kind: 'item', id: addClip(d.movie, h, null, at)[0].id, by: 'panel' };
    this.fixPicks();
    this.range = { a: null, b: null };
    this.touch();
    this.commit();
    // (the clip can be shorter now: the playhead stays at its moment in it)
    const there = was?.item.clipId === clipId ? nearestIn(itemsOfClip(d.movie, clipId), was) : null;
    if (there) this.seekItem(there.item.id, there.demo, there.into);
    return true;
  }

  // ------------------------------------------------------------ what led to a clip (./buildup.ts)

  /** The parts of a buildup that a clip has in the movie, also those that somebody has put there by hand. */
  buildupOn(clipId: string): PartSet { const on = itemsOfClip(this.movie(), clipId); return on.length ? partsIn(on, this.storyOf(this.byId(clipId)).above) : new Set(); }
  /** With the row of faces alone it has none yet: whoever has put that on wants a buildup as well. */
  hasBuildup(clipId: string): boolean { return isBuildup(this.buildupOn(clipId)); }

  /** The clip can get a buildup, or come back with the one that waits with it. */
  canBuildUp(clipId: string): boolean {
    return !this.exporting && !this.hasBuildup(clipId) && (isBuildup(partsIn(comingBack(this.demo?.drafts[clipId]), this.storyOf(this.byId(clipId)).above)) || !!this.buildupOf(clipId));
  }

  /** The whole buildup of a clip, and every stretch that it can show from above. Worked out once for the range the clip has: the panels ask
   *  with every picture. */
  private stories: { of: DemoTimeline | null; by: Map<string, Story> } = { of: null, by: new Map() };
  private storyOf(h: Highlight | null): Story {
    const tl = this.app.timeline;
    if (!h || !tl) return { whole: null, above: [], coming: new Map() };
    if (this.stories.of !== tl || this.stories.by.size > 60) this.stories = { of: tl, by: new Map() };
    const key = JSON.stringify([h.id, cutOf(h)]), known = this.stories.by.get(key), story: Story = known ?? { whole: buildupOf(tl, h), above: buildupsOf(tl, h).flatMap((b) => b.above), coming: new Map() };
    if (!known) this.stories.by.set(key, story);
    return story;
  }
  private buildupOf(clipId: string): Buildup | null { return this.storyOf(this.byId(clipId)).whole; }

  /** What can be ticked for a clip in the movie, by part: null, or why it is not there and cannot be put on. */
  buildupWhy(clipId: string): Record<BuildupPart, string | null> {
    const h = this.byId(clipId), tl = this.app.timeline, was = h ? piecesOf(this.movie(), clipId) : [], now = JSON.stringify(was), key = JSON.stringify([clipId, h && cutOf(h), now, this.undoStack.length]);
    if (this.why?.of === tl && this.why.key === key && this.why.changes === this.changes) return this.why.is;
    const { above } = this.storyOf(h), on = partsIn(was, above), all = h && tl ? partsFor(tl, h) : on, one = (part: BuildupPart): string | null => {
      // (one that was just taken off can always come back)
      if (on.has(part) || (h && this.backTo(h, now, new Set([...on, part])))) return null;
      if (!h || !tl || !all.size) return 'There is nothing to tell about this clip';
      if (!all.has(part)) return part === 'waits' ? 'There is none in this clip' : part === 'map' ? 'No time for it: the fight goes on' : 'There is nothing to tell about this clip';
      return partsIn(changeBuildup(tl, h, was, new Set([...on, part]), this.together(clipId), this.rememberedOf(h)), above).has(part) ? null : 'Something else or a cut is there';
    };
    const is = Object.fromEntries(BUILDUP_PARTS.map((x) => [x, one(x)])) as Record<BuildupPart, string | null>;
    this.why = { of: tl, key, changes: this.changes, is };
    return is;
  }
  private why: { of: DemoTimeline | null; key: string; changes: PartsChange[]; is: Record<BuildupPart, string | null> } | null = null;

  /** The pieces of a clip follow each other in the movie. */
  private together(clipId: string): boolean {
    const { items } = this.movie(), on = itemsOfClip(this.movie(), clipId), at = items.indexOf(on[0]);
    return on.every((it, i) => items[at + i] === it);
  }

  /** What a buildup is made of: what was ticked last, for the next clip and the next demo as well. */
  private parts: Set<BuildupPart> = loadParts();

  /** The parts that the next buildup gets. (When no picture was left ticked it is all of them: else somebody presses the button, and sees
   *  nothing happen.) */
  get nextParts(): PartSet { return hasPicture(this.parts) ? this.parts : ALL_PARTS; }

  /** The same for this clip: all of them, too, when it can have none of the pictures among them. */
  comingParts(clipId: string): PartSet {
    const h = this.byId(clipId), tl = this.app.timeline, next = this.nextParts;
    if (!h || !tl) return next;
    const { coming } = this.storyOf(h), key = [...next].join(), known = coming.get(key);
    if (known) return known;
    const can = partsFor(tl, h, next), parts = hasPicture(new Set([...next].filter((x) => can.has(x)))) ? next : ALL_PARTS;
    coming.set(key, parts);
    return parts;
  }

  private tickAgain(parts: readonly BuildupPart[] | undefined): void { if (parts) { this.parts = new Set(parts); saveParts(this.parts); } }

  /** Lays its buildup on a clip and opens its settings. What is on already stays. A clip that is not in the movie goes into it. One step to
   *  undo. */
  addBuildup(clipId: string): boolean {
    const d = this.demo, h = this.byId(clipId), tl = this.app.timeline;
    if (!d || !h || !tl || !this.canBuildUp(clipId)) return false;
    return this.rebuild(clipId, null, () => {
      d.discarded = d.discarded.filter((x) => x !== clipId);
      if (!inMovie(d.movie, clipId)) this.putOnTimeline(d, h);
      if (this.hasBuildup(clipId)) return;
      // (taken off in one go, and nothing was done in the clip since then: the same one again)
      const [off] = this.past(clipId), same = off?.whole && off.left === JSON.stringify(piecesOf(d.movie, clipId)) && off.cut === cutOf(h) && isBuildup(off.parts);
      const ticks = this.nextParts, want = same ? off.parts : this.comingParts(clipId);
      this.layParts(d, h, new Set([...this.buildupOn(clipId), ...want]), { ticks });
      // (somebody's own camera can be where the only picture of it goes)
      if (!this.hasBuildup(clipId)) this.layParts(d, h, ALL_PARTS, { ticks });
    });
  }

  /** Every part that the clip can have. The next buildup gets all of them as well. One step to undo. */
  fillBuildup(clipId: string): boolean {
    const d = this.demo, h = this.byId(clipId), on = this.buildupOn(clipId), why = this.buildupWhy(clipId);
    let more = BUILDUP_PARTS.filter((x) => !on.has(x) && !why[x]);
    if (!d || !h || this.exporting || !inMovie(d.movie, clipId) || !more.length) return false;
    return this.rebuild(clipId, null, () => {
      // (one after the other, the one that was taken off last first: so each is as it was, with what somebody has changed in it)
      while (more.length) {
        const now = this.buildupOn(clipId), pieces = JSON.stringify(piecesOf(d.movie, clipId)), part = more.find((x) => this.backTo(h, pieces, new Set([...now, x]))) ?? more[0];
        this.layParts(d, h, new Set([...now, part]), { ticks: ALL_PARTS });
        more = more.filter((x) => x !== part);
      }
    });
  }

  /** One part of a clip's buildup on or off. The next buildup gets the same parts. One step to undo. */
  setBuildupPart(clipId: string, part: BuildupPart, on: boolean): boolean {
    const d = this.demo, h = this.byId(clipId), want = new Set(this.buildupOn(clipId));
    if (!d || !h || this.exporting || want.has(part) === on) return false;
    return this.rebuild(clipId, on ? part : 'none', () => {
      const ticks = new Set(this.parts);
      for (const set of [want, ticks]) if (on) set.add(part); else set.delete(part);
      this.layParts(d, h, want, { ticks });
    });
  }

  /** The whole buildup off. What somebody has done in the clip itself stays. One step to undo. */
  takeOffBuildup(clipId: string): boolean {
    const d = this.demo, h = this.byId(clipId), on = this.buildupOn(clipId);
    if (!d || !h || this.exporting || !on.size) return false;
    // (a row of faces that was there before the buildup is no part of it, when no buildup has laid it)
    const before = isBuildup(on) && on.has('faces') ? this.past(clipId).find((x) => !isBuildup(x.parts))?.pieces : undefined;
    const own = before?.some((p) => p.effects.some((e) => e.type === 'alive' && !this.laidRows.has(e.id)));
    return this.rebuild(clipId, 'none', () => this.layParts(d, h, new Set<BuildupPart>(own ? ['faces'] : []), { whole: true }));
  }

  /** The rows of faces that a buildup has laid, by their ids, since the program was started. */
  private laidRows = new Set<string>();

  /** The other clips of the movie get the parts that the buildup of this one has. Of a part that this one cannot have they keep what they
   *  have. Returns how many did. One step to undo. */
  copyBuildup(clipId: string): number {
    const d = this.demo, h = this.byId(clipId), tl = this.app.timeline, on = this.buildupOn(clipId);
    if (!d || !h || !tl || this.exporting || !on.size) return 0;
    this.commit();
    const can = partsFor(tl, h), before = JSON.stringify(d.movie.items);
    let n = 0;
    for (const id of new Set(d.movie.items.map((it) => it.clipId))) {
      const other = this.byId(id), has = this.buildupOn(id);
      if (id === clipId || !other || !this.buildupOf(id)) continue;
      this.layParts(d, other, new Set(BUILDUP_PARTS.filter((x) => on.has(x) || (!can.has(x) && (has.size ? has : this.parts).has(x)))));
      n++;
    }
    if (JSON.stringify(d.movie.items) !== before) { this.touch(); this.commit(); }
    for (const c of this.changes) c.result ??= this.committed;
    return n;
  }

  /** A change of a clip's buildup as one step to undo. After it the playhead is where `part` can be seen, or where it was in the clip. */
  private rebuild(clipId: string, part: BuildupPart | 'none' | null, lay: () => void): boolean {
    this.commit();
    const at = this.here(), from = at && this.clipOf(at.item)?.id === clipId ? at : null, ticked = [...this.parts], had = new Set(this.changes);
    lay();
    // (one step can have several changes: with each of them one is back at what was ticked before the step)
    for (const c of this.changes) if (!had.has(c)) c.ticks = [ticked, c.ticks[1]];
    this.seeBuildup(clipId, part, from);
    for (const c of this.changes) c.result ??= this.committed;
    return true;
  }

  /** A clip gets these parts of its buildup and no others. Each change is kept in mind: what is taken off and put on again is as it was,
   *  with everything that somebody has changed in it. */
  private layParts(d: DemoState, h: Highlight, want: PartSet, { whole = false, ticks = this.parts as PartSet } = {}): void {
    const tl = this.app.timeline, was = piecesOf(d.movie, h.id);
    if (!tl || !was.length) return;
    const order = (): string[] => d.movie.items.map((it) => it.id), before = order(), back = this.backTo(h, JSON.stringify(was), want);
    layPieces(d.movie, h, back?.pieces ?? changeBuildup(tl, h, was, want, this.together(h.id), this.rememberedOf(h)));
    // (pieces that were moved apart are where they were, when nothing was moved since)
    if (back && before.join() === back.then.join() && order().every((id) => back.order.includes(id))) d.movie.items.sort((x, y) => back.order.indexOf(x.id) - back.order.indexOf(y.id));
    const then = piecesOf(d.movie, h.id), given = (key: 'start' | 'end'): number[] => then.map((p) => p[key]).filter((x) => !was.some((p) => p[key] === x));
    const holds = (of: readonly DraftItem[]): string[] => of.flatMap((p) => p.speed?.holds?.map((x) => x.id) ?? []), had = holds(was);
    const rows = (of: readonly DraftItem[]): string[] => of.flatMap((p) => p.effects.filter((e) => e.type === 'alive').map((e) => e.id)), old = rows(was);
    // (a clip that is laid out anew has a new row in place of somebody's own)
    if (!back && old.every((id) => this.laidRows.has(id))) for (const id of rows(then)) if (!old.includes(id)) this.laidRows.add(id);
    const change: PartsChange = {
      of: tl, clip: h.id, cut: cutOf(h), base: this.committed, result: null, ticks: [[...this.parts], [...ticks]], whole, starts: given('start'), ends: given('end'), holds: holds(then).filter((x) => !had.includes(x)),
      parts: partsIn(was, this.storyOf(h).above), pieces: was, order: before, left: JSON.stringify(then), then: order(), side: this.together(h.id),
    };
    this.tickAgain([...ticks]);
    // (what was undone does not come back after this. Of each clip the one before its buildup stays, however long ago that was)
    const list = [change, ...this.past()];
    this.changes = list.filter((x, i) => i < 40 || (!isBuildup(x.parts) && list.findIndex((y) => y.clip === x.clip && !isBuildup(y.parts)) === i));
  }
  private changes: PartsChange[] = [];

  /** The changes of buildups that are part of what there is now: none that was undone. (One without a result is being made.) */
  private past(clipId?: string): PartsChange[] {
    return this.changes.filter((x) => x.of === this.app.timeline && (!clipId || x.clip === clipId) && (x.result === null || x.base === null || this.undoStack.includes(x.base)));
  }

  /** The change that leads back to these parts of a clip, when nothing else was done in it since. `now`: its pieces as they are. */
  private backTo(h: Highlight, now: string, want: PartSet): PartsChange | undefined {
    const side = this.together(h.id), cut = cutOf(h);
    return this.past(h.id).find((x) => x.cut === cut && x.left === now && x.side === side && BUILDUP_PARTS.every((p) => x.parts.has(p) === want.has(p)));
  }

  /** What the changes say of a clip: its pieces before it got its buildup (trimmed as it was on the Clips screen since then), and what the
   *  buildup has given it. */
  private rememberedOf(h: Highlight): Remembered {
    const tl = this.app.timeline, mine = this.past(h.id), first = mine.find((x) => !isBuildup(x.parts)), cut = first && JSON.parse(first.cut) as [number, number, boolean];
    const before = first && first.cut !== cutOf(h) && cut && tl ? changeBuildup(tl, h, first.pieces, new Set(), true, {}, { ...h, start: cut[0], end: cut[1], whole: cut[2] || undefined }) : first?.pieces;
    return { before, starts: mine.flatMap((x) => x.starts), ends: mine.flatMap((x) => x.ends), holds: mine.flatMap((x) => x.holds) };
  }

  /** Opens the settings of a clip's buildup, and goes to where a part of it can be seen (null: the first that there is, 'none': the
   *  playhead stays where it is in the clip, `from`: where it was there before its pieces changed). The change before it is one step to undo. */
  seeBuildup(clipId: string, part: BuildupPart | 'none' | null, from: { demo: number; into: number } | null = null): void {
    const on = itemsOfClip(this.movie(), clipId), now = this.buildupOn(clipId), want = part ?? BUILDUP_PARTS.find((x) => now.has(x)) ?? 'none', at = want === 'none' ? (from && nearestIn(on, from)) : this.momentOf(on, want);
    const item = at?.item ?? on.find((it) => it === this.selectedItem()) ?? on[0];
    this.buildupOpen = !!item;
    this.openRow = null;
    this.sel = item ? { kind: 'item', id: item.id, by: 'panel' } : null;
    this.range = { a: null, b: null };
    this.speedNote = null;
    this.fixPicks();
    this.touch();
    this.commit();
    if (at) this.seekItem(at.item.id, at.demo, at.into);
  }

  /** One part of a clip's buildup, to change it: what it is, and where it can be seen. */
  buildupPart(clipId: string, part: BuildupPart): PartAt | null { return this.momentOf(itemsOfClip(this.movie(), clipId), part); }

  /** Where a part of a buildup can be seen in the items of its clip. */
  private momentOf(on: readonly MovieItem[], part: BuildupPart): PartAt | null {
    const { above } = this.storyOf(this.clipOf(on[0]));
    // (the row of faces: when the first one of them has died)
    if (part === 'faces') {
      for (const item of on) for (const e of item.effects) {
        const kill = e.type === 'alive' ? this.clipOf(item)?.kills.find((k) => k.time >= Math.max(item.start, e.start) && k.time < Math.min(item.end, e.end) - 0.5) : undefined;
        if (kill) return { item, demo: kill.time + 0.4, into: 0, effect: e };
      }
    }
    for (const item of on) {
      const hold = holdsIn(item.speed?.holds, item.start, item.end).find((x) => x.card?.kind === (part === 'asked' ? 'situation' : part === 'ended' ? 'result' : null));
      if (hold) return { item, demo: hold.time, into: part === 'asked' ? hold.seconds / 2 : hold.seconds - 0.2, hold };
      const e = item.effects.find((x) => x.end > item.start && x.start < item.end && partOfEffect(x, item.speed, above) === part);
      if (e) return { item, demo: Math.max(item.start, e.start) + (Math.min(item.end, e.end) - Math.max(item.start, e.start)) * (part === 'faces' ? 0.9 : 0.3), into: 0, effect: e };
    }
    // (a long wait whose camera somebody has taken off)
    if (part === 'waits') for (const x of above) for (const item of on) if (x.kind === 'wait' && x.start >= item.start && x.end <= item.end && partsIn([{ ...item, effects: [] }], [x]).has('waits')) return { item, demo: x.start + (x.end - x.start) * 0.3, into: 0 };
    return null;
  }

  /** There is something that Delete takes away. */
  canDelete(): boolean {
    const s = this.sel;
    if (!s || !this.demo || this.exporting) return false;
    return 'by' in s && s.by ? s.by === 'panel' && !!this.panelPick?.on() : true;
  }

  /** Delete what is picked: an item, an effect, a key, a speed point or a marker, or what is on where the side
   *  panel was clicked. A clip goes only when it was clicked itself. */
  deleteSelection(): boolean {
    const s = this.sel;
    if (!s || !this.canDelete()) return false;
    const done = this.deleteThat(s), now = this.sel;
    // something else can be on at the same place, an x-ray on the whole clip under the one on a kill: nobody picked
    // that, so pressing Delete twice does not take it as well
    if (now?.kind === 'item' && now.by === 'panel' && this.canDelete()) { this.sel = { ...now, by: 'playhead' }; this.emit(); }
    return done;
  }

  private deleteThat(s: NonNullable<EditSelection>): boolean {
    if ('by' in s && s.by) { this.panelPick?.takeOff(); return true; }
    if (s.kind === 'item') return this.removeItem(s.id);
    if (s.kind === 'effect') return this.removeEffect(s.item, s.id);
    if (s.kind === 'key') return this.removeKey(s.item, s.effect, s.key);
    if (s.kind === 'speed') return this.removeSpeedPoint(s.item, s.point);
    if (s.kind === 'hold') return this.removeHold(s.item, s.id);
    return this.removeMarker(s.id);
  }

  /** Move one edge of an item to demo time t (a drag: the caller commits when it ends). */
  trimItem(id: string, edge: 'start' | 'end', t: number): void {
    const it = this.item(id);
    if (!it) return;
    const { min, max } = this.limits();
    const a = it.start, b = it.end;
    trimItem(it, edge, t, min, max);
    if (it.start !== a || it.end !== b) this.touch();
  }

  /** Q / W: trim the start or the end of the item under the playhead to the playhead. */
  trimToPlayhead(edge: 'start' | 'end'): boolean {
    const at = this.here();
    if (!at) return false;
    const before = edge === 'start' ? at.item.start : at.item.end;
    // (on a still picture: the clip ends with it, so the demo plays on for a moment that is shorter than a frame. The pause that
    // ends the clip comes along, and goes after this one)
    const closing = closingHold(at.item), after = closing && Math.abs(closing.time - at.demo) > 1e-6 ? HOLD_REACH : 0;
    this.trimItem(at.item.id, edge, edge === 'end' && at.into > 0 ? at.demo + 0.001 + after : at.demo);
    this.commit();
    if (edge === 'start') this.seekOut(this.outOf(at.item.id, at.item.start));
    return (edge === 'start' ? at.item.start : at.item.end) !== before;
  }

  /** Move an item to index `to` of the timeline. */
  moveItem(id: string, to: number): boolean {
    const d = this.demo;
    if (!d) return false;
    const from = d.movie.items.findIndex((it) => it.id === id);
    if (!moveItem(d.movie, from, to)) return false;
    this.range = { a: null, b: null };
    this.touch();
    this.commit();
    return true;
  }

  /** How an item comes in after the one before it, or several of them: one step to undo. */
  setTransition(of: string | readonly string[], t: StitchTransition): void {
    const items = (typeof of === 'string' ? [of] : of).map((id) => this.item(id)).filter((it): it is MovieItem => !!it && it.transitionIn !== t);
    if (!items.length || this.exporting) return;
    for (const it of items) it.transitionIn = t;
    this.touch();
    this.commit();
  }

  /** The range picked on the movie timeline (movie seconds) for new effects. It stays on the moments that were
   *  marked: when the movie gets longer or shorter before it or in it, its times go along. */
  get range(): Range {
    const { a, b, plan } = this.rangeOn, now = this.rangeNow, next = a || b ? this.moviePlan() : plan;
    if (next === plan) return now;
    const at = (m: Moment | null): number | null => (m && this.item(m.item) && this.pieceOf(m.item) ? this.outOf(m.item, m.demo, m.into) : null);
    const x = at(a), y = at(b);
    // (a clip is gone, or the two ends changed places: there is no such range any more)
    const gone = (a && x === null) || (b && y === null) || (x !== null && y !== null && (y - x) * ((now.b ?? 0) - (now.a ?? 0)) < 0);
    if (gone) this.range = { a: null, b: null };
    else { this.rangeNow = { a: x, b: y }; this.rangeOn = { a, b, plan: next }; }
    return this.rangeNow;
  }
  set range(r: Range) {
    const plan = this.moviePlan(), swap = r.a !== null && r.b !== null && r.b < r.a;
    // the first end belongs to the clip that begins there, the last one to the clip that ends there
    const moment = (t: number | null, first: boolean): Moment | null => {
      if (t === null || !plan) return null;
      const near = Math.min(plan.duration - 1e-6, Math.max(0, t + (first ? 1e-4 : -1e-4)));
      const p = this.pieceOf(this.itemAt(near)?.item.id ?? '');
      return p ? { item: p.clip.id, ...p.momentAt(Math.min(p.outEnd, Math.max(p.outStart, t)) - p.outStart) } : null;
    };
    this.rangeNow = { a: r.a, b: r.b };
    this.rangeOn = { a: moment(r.a, !swap), b: moment(r.b, swap), plan };
  }

  /** The picked range as demo seconds of every item it reaches; empty without one. */
  marked(): { item: MovieItem; start: number; end: number }[] {
    const { a, b } = this.range, spans: { item: MovieItem; start: number; end: number }[] = [];
    if (a === null || b === null || Math.abs(b - a) <= 0.05) return spans;
    const lo = Math.min(a, b), hi = Math.max(a, b);
    for (const p of this.moviePlan()?.pieces ?? []) {
      const from = Math.max(lo, p.outStart), to = Math.min(hi, p.outEnd);
      const item = this.item(p.clip.id);
      if (!item || to - from < 0.02) continue;
      const last = p.momentAt(to - p.outStart);
      let start = p.demoAt(from - p.outStart), end = last.demo;
      // (the pause that ends a clip has no demo after it, so an effect is on in all of it or not at all: when half of it is marked, or
      // nothing else is. One pixel of it before the clip that follows is not meant)
      const still = p.segments.at(-1);
      if (still?.hold && end >= still.hold.time - 1e-6) {
        const inside = start >= still.hold.time - 1e-6, much = to - Math.max(from, p.outStart + still.outStart) >= (still.outEnd - still.outStart) / 2;
        if (inside && !much && hi > p.outEnd + 1e-6) continue;
        end = inside || much ? item.end : round3(still.hold.time - BEFORE_CLOSE);
      }
      // (marked while the demo stands still: the shortest stretch that is on meanwhile. At the end of the clip it begins before the pause)
      if (last.into > 0 && end - start < MIN_PIECE) { end = Math.min(item.end, end + MIN_PIECE); start = Math.max(item.start, Math.min(start, round3(end - MIN_PIECE))); }
      else if (last.into > 0 && !(still?.hold && last.demo >= still.hold.time - 1e-6)) {
        // (a pause in the middle of the clip: on in it when half of it is marked. An effect ends a thousandth after its moment then)
        const on = p.segments.find((g) => g.hold && Math.abs(g.hold.time - last.demo) < 1e-6);
        if (on && to - Math.max(from, p.outStart + on.outStart) >= (on.outEnd - on.outStart) / 2) end = round3(end + 0.001);
      }
      if (end - start >= MIN_PIECE / 2) spans.push({ item, start, end });
    }
    return spans;
  }

  /**
   * Add an effect. Over the picked range when there is one (every item it reaches gets its part),
   * else over the whole picked item, else over the whole item under the playhead. Picks the first.
   */
  addEffect(type: EffectType): HighlightEffect | null {
    const tl = this.app.timeline, plan = this.moviePlan();
    if (!tl || !plan) return null;
    const freeCam = this.flyPose(), { a, b } = this.range;
    const spans = this.marked();
    if (a === null || b === null || Math.abs(b - a) <= 0.05) {
      const item = this.selectedItem() ?? this.itemAt(this.outTime())?.item ?? null;
      if (item) spans.push({ item, start: item.start, end: item.end });
    }
    let first: { item: MovieItem; effect: HighlightEffect } | null = null;
    for (const s of spans) {
      const h = this.byId(s.item.clipId);
      if (!h) continue;
      const effect = makeEffect(type, h, s.start, s.end, tl, freeCam);
      this.aimFocus(effect, s.item, h);
      s.item.effects.push(effect);
      first ??= { item: s.item, effect };
    }
    if (!first) return null;
    this.sel = { kind: 'effect', item: first.item.id, id: first.effect.id };
    this.touch();
    this.commit();
    return first.effect;
  }

  /** A camera that looks at the scene from outside (a path, an orbit) is most often on the clip's own player: a new
   *  focus starts on that player then. */
  aimFocus(e: HighlightEffect, item: MovieItem, h: Pick<Highlight, 'slot'>): void {
    if (e.type === 'focus' && this.pieceOf(item.id)?.cameraAt(Math.max(e.start, item.start)).mode === 'free') e.keys[0].slot = h.slot;
  }

  /**
   * Turn an orbit or a follow camera into a camera path with the same flight (moveToPath), so its
   * keys can be changed by hand. The effect stays picked.
   */
  moveToPath(itemId: string, effectId: string): boolean {
    const effect = this.item(itemId)?.effects.find((e) => e.id === effectId);
    if (!effect || !this.app.timeline || this.exporting) return false;
    if (!moveToPath(effect, this.world)) return false;
    this.sel = { kind: 'effect', item: itemId, id: effectId };
    this.touch();
    this.commit();
    return true;
  }

  removeEffect(itemId: string, id: string): boolean {
    const it = this.item(itemId);
    if (!it || !removeEffect(it, id)) return false;
    if ((this.sel?.kind === 'effect' && this.sel.id === id) || (this.sel?.kind === 'key' && this.sel.effect === id)) this.sel = { kind: 'item', id: itemId, by: 'panel' };
    this.touch();
    this.commit();
    return true;
  }

  // ------------------------------------------------------------ the fly camera and keys

  /**
   * Look at the movie's moment from a camera the user flies (W A S D and the mouse, as on the
   * Clips screen), with the camera paths drawn in the view. It starts where the movie's camera is.
   * Off, and whenever the movie plays: the view shows the movie as it will be exported.
   */
  setFly(on: boolean): void {
    const app = this.app;
    if (on === this.fly) return;
    if (!on) {
      this.fly = false;
      app.flyPreview = false;
      const back = this.clipsCamera ?? { mode: 'pov' as const, slot: app.state.watched };
      this.clipsCamera = null;
      app.set({ camera: back });
      this.emit();
      return;
    }
    const src = this.previewing();
    if (this.screen !== 'edit' || !src || this.exporting) return;
    this.clipsCamera = app.state.camera;
    this.fly = true;
    app.flyPreview = true;
    app.set({ camera: { mode: 'free', ...this.movieCamera() } });
    this.emit();
  }

  /** Where the movie's own camera is at the playhead: the path camera, or the first person
   *  view's place and direction (without its roll). */
  private movieCamera(): { origin: Vec3; angles: Vec3; fov: number } {
    const src = this.previewing(), tl = this.app.timeline;
    const spec = src?.plan.at(this.app.frameTime);
    const layer: LayerSpec | null = spec?.transition ? (spec.transition.progress < 0.5 ? spec.transition.from : spec.transition.to) : spec?.layers[0] ?? null;
    const cam = layer?.camera;
    // (the camera from above is so high that nobody would find the way down: from behind the player then)
    if (cam?.mode === 'free' && !cam.above) return { origin: [...cam.origin], angles: [...cam.angles], fov: clampFov(cam.fov ?? FOV_NORMAL) };
    const seen = src?.lastCamera;
    if (seen && cam?.mode !== 'free') return { origin: [...seen.origin], angles: [seen.angles[0], seen.angles[1], 0], fov: FOV_NORMAL };
    const behind = tl && layer ? cameraBehind(tl, layer.hudSlot, layer.demoTime) : { origin: [0, 0, 64] as Vec3, angles: [15, 0, 0] as Vec3 };
    return { ...behind, fov: FOV_NORMAL };
  }

  /** The fly camera's place, direction and field of view (null while it is off). */
  flyPose(): Required<CameraPose> | null {
    const cam = this.app.state.camera;
    if (!this.fly || cam.mode !== 'free') return null;
    return { origin: [...cam.origin] as Vec3, angles: [...cam.angles] as Vec3, fov: clampFov(cam.fov ?? FOV_NORMAL) };
  }

  /** Put the fly camera somewhere (a picked key's place, a field of view from the tools). */
  setFlyPose(pose: Partial<CameraPose>): void {
    const cam = this.app.state.camera;
    if (!this.fly || cam.mode !== 'free') return;
    this.app.set({
      camera: {
        mode: 'free',
        origin: pose.origin ? [...pose.origin] as Vec3 : cam.origin,
        angles: pose.angles ? [...pose.angles] as Vec3 : cam.angles,
        fov: clampFov(pose.fov ?? cam.fov ?? FOV_NORMAL),
      },
    });
  }

  /** What the preview is looked at from on the Edit screen (null: the movie as exported). While
   *  the movie plays it is always the movie itself, so Play shows what the keys made; paused, the
   *  fly camera has the view again. */
  private lookFrom(): LookFrom | null {
    const cam = this.app.state.camera;
    if (!this.fly || cam.mode !== 'free' || this.app.state.playing) return null;
    return { camera: cam, over: this.flyOverlay ?? undefined };
  }

  /**
   * The effect of an item a new key at demo time t goes into: the picked one, else the one whose
   * span holds t (the later in the list wins, as on screen), else the nearest in time; null when
   * the item has none that reaches t (keyReaches): the key then starts an effect of its own.
   */
  private keyTarget<E extends KeyedEffect>(item: MovieItem, t: number, is: (e: HighlightEffect) => e is E): E | null {
    const picked = this.selectedEffect();
    if (picked && picked.item === item && is(picked.effect) && keyReaches(item, picked.effect, t)) return picked.effect;
    const all = item.effects.filter(is).filter((e) => keyReaches(item, e, t));
    const holding = [...all].reverse().find((e) => t >= e.start && t <= e.end);
    if (holding) return holding;
    let best: E | null = null, bd = Infinity;
    for (const e of all) {
      const d = t < e.start ? e.start - t : t - e.end;
      if (d < bd) { bd = d; best = e; }
    }
    return best;
  }

  /**
   * A camera key at the playhead with the fly camera's place, direction and field of view. On a
   * key of the path it replaces that key. The first key of an item makes its path: a still camera
   * from the key to the end of the camera that is on, until a second key gives it somewhere to go.
   */
  addCameraKey(): CameraKey | null {
    // while the movie plays the view is the movie, not the fly camera: nothing to take a key from
    const pose = this.app.state.playing ? null : this.flyPose();
    const at = this.here();
    const h = at ? this.byId(at.item.clipId) : null;
    if (!this.demo || !pose || !at || !h || this.exporting) return null;
    const t = round3(at.demo);
    let e = this.keyTarget(at.item, t, isPath);
    let key: CameraKey;
    if (e) key = putCameraKey(e, t, pose);
    else {
      key = cameraKey(t, pose);
      // (as long as the camera that is on there, and not over the ones after it)
      const shots = shotsOf(at.item), end = shots[shotIndexAt(shots, t)].end;
      e = newPath(h.slot, Math.min(t, end - MIN_PIECE), end, key);
      at.item.effects.push(e);
    }
    this.sel = { kind: 'key', item: at.item.id, effect: e.id, key: key.id };
    this.touch();
    this.commit();
    return key;
  }

  /** Where a new effect from demo time t on ends: where the next one of its kind begins, else at the end of the item. */
  private untilNext(item: MovieItem, type: EffectType, t: number): number {
    return Math.min(item.end, ...item.effects.filter((e) => e.type === type && e.start > t).map((e) => e.start));
  }

  /** The number of the camera key at the playhead, which addCameraKey moves to where the fly camera is; null when it
   *  puts a new one. */
  cameraKeyHere(): number | null {
    const at = this.here(), t = at ? round3(at.demo) : 0, e = at ? this.keyTarget(at.item, t, isPath) : null, k = e ? keyAt(e, t) : null;
    return e && k ? keysOf(e).indexOf(k) + 1 : null;
  }

  /**
   * A field of view key at the playhead for the first person view, with the field of view the
   * picture has there (so the key itself changes nothing until its value is set). On a key of the
   * effect it picks that key. The first key of an item makes its effect.
   */
  addFovKey(): FovKey | null {
    const at = this.here();
    if (!this.demo || !at || this.exporting) return null;
    const t = round3(at.demo);
    const now = this.pieceOf(at.item.id)?.fovAt(t) ?? FOV_NORMAL;
    let e = this.keyTarget(at.item, t, (x): x is EffectOf<'fov'> => x.type === 'fov');
    // a key that is already there keeps its value and is only picked
    const there = e ? keyAt(e, t) as FovKey | null : null;
    let key: FovKey;
    if (there) key = there;
    else if (e) key = putFovKey(e, t, now);
    else {
      key = fovKey(t, now);
      const end = this.untilNext(at.item, 'fov', t);
      e = newFov(Math.min(t, end - MIN_PIECE), end, key);
      at.item.effects.push(e);
    }
    this.sel = { kind: 'key', item: at.item.id, effect: e!.id, key: key.id };
    if (there) { this.emit(); return key; }
    this.touch();
    this.commit();
    return key;
  }

  /**
   * A focus key at the playhead, on what the focus is on there and with the strength it has there
   * (so the key itself changes nothing until it is set). On a key of the effect it picks that
   * key. The first key of an item makes its effect: a focus from the key to the end of the item.
   */
  addFocusKey(): FocusKey | null {
    const at = this.here();
    const h = at ? this.byId(at.item.clipId) : null;
    if (!this.demo || !at || !h || this.exporting) return null;
    const t = round3(at.demo);
    let e = this.keyTarget(at.item, t, isFocus);
    const there = e ? keyAt(e, t) as FocusKey | null : null;
    let key: FocusKey;
    if (there) key = there;
    else if (e) key = putFocusKey(e, t, focusValuesAt(e, t));
    else {
      const end = this.untilNext(at.item, 'focus', t), start = Math.min(t, end - MIN_PIECE);
      const made = makeEffect('focus', h, start, end, this.app.timeline) as EffectOf<'focus'>;
      key = focusKey(t, made.keys[0]);
      e = newFocus(start, end, key);
      at.item.effects.push(e);
    }
    this.sel = { kind: 'key', item: at.item.id, effect: e!.id, key: key.id };
    if (there) { this.emit(); return key; }
    this.touch();
    this.commit();
    return key;
  }

  /**
   * How far the head of a player is in front of the movie's camera at a demo time of an item
   * (units along the way the camera looks), null when the demo knows nothing of the player or the
   * camera is the player's own eyes. The focus tools show it, and a key that goes from a player
   * to a fixed distance starts there.
   */
  focusDistanceOf(itemId: string, slot: number, demo: number): number | null {
    const piece = this.pieceOf(itemId);
    const head = slot > 0 ? this.world.headAt(slot, demo) : null;
    if (!piece || !head) return null;
    const cam = piece.cameraAt(demo);
    let origin: Vec3 | null = null, angles: Vec3 | null = null;
    if (cam.mode === 'free') { origin = cam.origin; angles = cam.angles; }
    else if (cam.mode === 'pov' && cam.slot !== slot) {
      const p = this.app.timeline?.playerAt(cam.slot, demo);
      origin = this.world.headAt(cam.slot, demo);
      angles = p ? p.viewAngles : null;
    }
    if (!origin || !angles) return null;
    const fwd = angleVectors(angles).forward;
    const d = (head[0] - origin[0]) * fwd[0] + (head[1] - origin[1]) * fwd[1] + (head[2] - origin[2]) * fwd[2];
    return d > 0 ? d : null;
  }

  /** The effect and key of these ids, when they are there. */
  private findKey(itemId: string, effectId: string, keyId: string): { item: MovieItem; effect: KeyedEffect; key: EffectKey } | null {
    const item = this.item(itemId);
    const effect = item?.effects.find((e) => e.id === effectId);
    const key = keysOf(effect).find((k) => k.id === keyId);
    return item && isKeyed(effect) && key ? { item, effect, key } : null;
  }

  /** Pick a key: the playhead goes to it, and the fly camera (when it is on) goes to a camera
   *  key's place, so it can be aimed again and stored with C. */
  selectKey(itemId: string, effectId: string, keyId: string, seek = true, moveFly = true): void {
    const hit = this.findKey(itemId, effectId, keyId);
    if (!hit) return;
    this.sel = { kind: 'key', item: itemId, effect: effectId, key: keyId };
    if (seek) { this.app.pause(); this.seekItem(itemId, hit.key.time); }
    if (moveFly && 'origin' in hit.key) this.setFlyPose(hit.key);
    this.emit();
  }

  /** Move a key in time (a drag: the caller commits when it ends). It stops at its neighbours. */
  moveKeyTime(itemId: string, effectId: string, keyId: string, t: number): boolean {
    const hit = this.findKey(itemId, effectId, keyId);
    const { min, max } = this.limits();
    if (!hit || !moveKey(hit.effect, keyId, t, min, max)) return false;
    this.touch();
    return true;
  }

  /** Move a camera key to another place (a drag in the 3D view: the caller commits). */
  setKeyOrigin(itemId: string, effectId: string, keyId: string, origin: Vec3): boolean {
    const hit = this.findKey(itemId, effectId, keyId);
    if (!hit || !('origin' in hit.key) || !origin.every((v) => Number.isFinite(v))) return false;
    hit.key.origin = origin.map(round3) as Vec3;
    this.touch();
    return true;
  }

  /** Take a key out. The effect goes with its last key. */
  removeKey(itemId: string, effectId: string, keyId: string): boolean {
    const hit = this.findKey(itemId, effectId, keyId);
    if (!hit || !removeKey(hit.effect, keyId)) return false;
    if (!hit.effect.keys.length) return this.removeEffect(itemId, effectId);
    if (this.sel?.kind === 'key' && this.sel.key === keyId) this.sel = { kind: 'effect', item: itemId, id: effectId };
    this.touch();
    this.commit();
    return true;
  }

  // ------------------------------------------------------------ the speed line

  /** The speed point picked on the timeline or in the tools. */
  selectedSpeedPoint(): { item: MovieItem; point: SpeedPoint } | null {
    const s = this.sel;
    if (s?.kind !== 'speed') return null;
    const item = this.item(s.item);
    const point = item?.speed?.points.find((p) => p.id === s.point);
    return item && point ? { item, point } : null;
  }

  /** Seconds of video an item takes by itself, at the speeds of its line and with its holds. */
  itemOutLength(it: Pick<MovieItem, 'start' | 'end' | 'speed'>): number {
    return outputLength(it.speed, it.start, it.end);
  }

  /** Pick a speed point; the playhead goes to it. */
  selectSpeedPoint(itemId: string, pointId: string, seek = true): void {
    const it = this.item(itemId);
    const point = it?.speed?.points.find((p) => p.id === pointId);
    if (!it || !point) return;
    this.sel = { kind: 'speed', item: itemId, point: pointId };
    if (seek) { this.app.pause(); this.seekItem(itemId, Math.min(it.end, Math.max(it.start, point.time))); }
    this.emit();
  }

  /**
   * Begin an edit of an item's speed line. Every step of the edit (speedEditStep) is applied to
   * the line as it is now, and the length that "keep the clip's length" keeps is the one the item
   * has now, so a drag can go to a limit and come back without the length drifting.
   */
  speedEditStart(itemId: string): SpeedEdit | null {
    const it = this.item(itemId);
    if (!it || this.exporting) return null;
    return { item: itemId, line: it.speed ? cloneSpeedLine(it.speed) : emptyLine(), length: this.itemOutLength(it) };
  }

  /**
   * One step of an edit of a speed line: `change` edits a copy of the line the edit began with and
   * returns the ids of the points it is editing (null: nothing to do). With "keep the clip's
   * length" on, the other points then make up for the change (keepLength); speedNote says when
   * they could not. A drag or a slider commits when it ends.
   */
  speedEditStep(edit: SpeedEdit, change: (line: SpeedLine) => readonly string[] | null): boolean {
    const it = this.item(edit.item);
    if (!it || this.exporting) return false;
    const line = cloneSpeedLine(edit.line);
    const fixed = change(line);
    if (!fixed) return false;
    let note: SpeedNote | null = null;
    if (line.keepLength && !keepLength(line, it.start, it.end, edit.length, new Set(fixed))) {
      note = { item: it.id, wanted: edit.length, got: outputLength(line, it.start, it.end) };
    }
    const noteChanged = JSON.stringify(note) !== JSON.stringify(this.speedNote);
    this.speedNote = note;
    if (JSON.stringify(line) === JSON.stringify(it.speed ?? emptyLine())) {
      if (noteChanged) this.emit();
      return false;
    }
    this.setSpeedLine(it, line);
    this.touch();
    return true;
  }

  /** Put a line on an item; a line with nothing to say is taken off. */
  private setSpeedLine(it: MovieItem, line: SpeedLine): void {
    if (hasMore(line)) it.speed = line;
    else delete it.speed;
  }

  /** An edit of a speed line in one go (a button, a key): one undo step. */
  private speedOnce(itemId: string, change: (line: SpeedLine) => readonly string[] | null): boolean {
    const edit = this.speedEditStart(itemId);
    if (!edit || !this.speedEditStep(edit, change)) return false;
    this.commit();
    return true;
  }

  /** R: a speed point at the playhead. */
  addSpeedPoint(): SpeedPoint | null {
    const at = this.here();
    if (!this.demo || !at) return null;
    return this.addSpeedPointAt(at.item.id, at.demo);
  }

  /**
   * A speed point at demo time t of an item, with the speed the line has there, so nothing changes
   * until the point is moved. On a point that is already there it picks that point.
   */
  addSpeedPointAt(itemId: string, t: number): SpeedPoint | null {
    const it = this.item(itemId);
    if (!it || this.exporting) return null;
    const time = round3(Math.min(it.end, Math.max(it.start, t)));
    const there = it.speed ? pointAt(it.speed, time) : null;
    const made: { point: SpeedPoint | null } = { point: null };
    if (!there) {
      this.speedOnce(itemId, (line) => {
        made.point = addPoint(line, time);
        return [made.point.id];
      });
    }
    const point = there ?? made.point;
    if (!point) return null;
    this.sel = { kind: 'speed', item: itemId, point: point.id };
    this.emit();
    return point;
  }

  /** Take a speed point out. */
  removeSpeedPoint(itemId: string, pointId: string): boolean {
    if (!this.speedOnce(itemId, (line) => (removePoint(line, pointId) ? [] : null))) return false;
    if (this.sel?.kind === 'speed' && this.sel.point === pointId) this.sel = { kind: 'item', id: itemId, by: 'panel' };
    this.emit();
    return true;
  }

  /** Back to normal speed: every point of an item's speed line goes. */
  resetSpeed(itemId: string): boolean {
    const it = this.item(itemId);
    if (!it?.speed?.points.length || this.exporting) return false;
    this.setSpeedLine(it, { ...it.speed, points: [] });
    this.speedNote = null;
    if (this.sel?.kind === 'speed' && this.sel.item === itemId) this.sel = { kind: 'item', id: itemId, by: 'panel' };
    this.touch();
    this.commit();
    return true;
  }

  /** Turn "keep the clip's length" on or off for an item. */
  setKeepLength(itemId: string, on: boolean): void {
    const it = this.item(itemId);
    if (!it || this.exporting || !!it.speed?.keepLength === on) return;
    this.setSpeedLine(it, { ...it.speed ?? emptyLine(), keepLength: on });
    this.speedNote = null;
    this.touch();
    this.commit();
  }

  /**
   * Slow motion in one go. Over the picked range (every item it reaches gets its part): the range
   * plays at half the speed it had, easing in and out (slowStretch). Without a range: the whole
   * picked item, else the whole item under the playhead, plays at half its speed.
   */
  slowDown(): boolean {
    const plan = this.moviePlan();
    if (!plan || this.exporting) return false;
    let first: { item: string; point: string } | null = null;
    const { a, b } = this.range;
    const ranged = a !== null && b !== null && Math.abs(b - a) > 0.05;
    if (ranged) {
      const lo = Math.min(a, b), hi = Math.max(a, b);
      for (const p of plan.pieces) {
        const outA = Math.max(lo, p.outStart), outB = Math.min(hi, p.outEnd);
        const item = this.item(p.clip.id);
        if (!item || outB - outA < 0.02) continue;
        const start = p.demoAt(outA - p.outStart), end = p.demoAt(outB - p.outStart);
        if (end - start < MIN_PIECE / 2) continue;
        const edit = this.speedEditStart(item.id);
        let slow = '';
        if (edit && this.speedEditStep(edit, (line) => {
          const made = slowStretch(line, start, end);
          slow = made[1].id;
          return made.map((x) => x.id);
        })) first ??= { item: item.id, point: slow };
      }
    } else {
      const item = this.selectedItem() ?? this.itemAt(this.outTime())?.item ?? null;
      const edit = item ? this.speedEditStart(item.id) : null;
      let whole = '';
      if (item && edit && this.speedEditStep(edit, (line) => {
        if (!line.points.length) addPoint(line, item.start, SLOW_FACTOR);
        else scalePoints(line, line.points.map((x) => x.id), SLOW_FACTOR);
        whole = line.points[0].id;
        return line.points.map((x) => x.id);
      })) first = { item: item.id, point: whole };
    }
    if (!first) return false;
    this.sel = { kind: 'speed', ...first };
    this.commit();
    this.emit();
    return true;
  }

  // ------------------------------------------------------------ holds

  /** The hold picked on the timeline. */
  selectedHold(): { item: MovieItem; hold: Hold } | null {
    const s = this.sel, item = s?.kind === 'hold' ? this.item(s.item) : null, hold = item?.speed?.holds?.find((h) => s?.kind === 'hold' && h.id === s.id);
    return item && hold ? { item, hold } : null;
  }

  /** The demo stands still at the playhead, or at demo time t of an item (a hold that is there is picked). "Keep the
   *  clip's length" is about the speeds: a hold makes the clip longer. */
  addHold(card?: HoldCard, where: { item: MovieItem; demo: number } | null = this.here(), more: { seconds?: number; hideHud?: true; /** More follows that is the same step to undo. */ goesOn?: boolean } = {}): Hold | null {
    if (!this.demo || !where || this.exporting) return null;
    const { item } = where, line = item.speed ?? emptyLine(), h = addHold(line, where.demo, item, card, more.seconds);
    if (more.hideHud) h.hideHud = true;
    item.speed = line;
    this.sel = { kind: 'hold', item: item.id, id: h.id };
    this.touch();
    if (!more.goesOn) this.commit();
    // (to where its graphic can be seen)
    this.seekItem(item.id, h.time, h.seconds / 2);
    return h;
  }

  /** The same pause at another moment of an item, in place of one that is there (the caller commits). */
  putHold(item: MovieItem, demo: number, like: Hold): void {
    const line = item.speed ?? emptyLine(), { id: _, time: __, ...rest } = like, h = addHold(line, demo, item);
    changeHold(line, h.id, { card: undefined, hideHud: undefined, ...structuredClone(rest) }, item);
    item.speed = line;
  }

  /** Pick a pause and go to where its graphic can be seen. */
  selectHold(itemId: string, id: string): void {
    const h = this.item(itemId)?.speed?.holds?.find((x) => x.id === id);
    if (!h) return;
    this.app.pause();
    this.sel = { kind: 'hold', item: itemId, id };
    this.seekItem(itemId, h.time, h.seconds / 2);
    this.emit();
  }

  /** Another time, length or graphic for a hold (a drag, a slider: the caller commits when it ends). */
  changeHold(itemId: string, id: string, to: Partial<Omit<Hold, 'id'>>): boolean {
    const it = this.item(itemId);
    if (!it?.speed || this.exporting || !changeHold(it.speed, id, to, it)) return false;
    this.touch();
    return true;
  }

  removeHold(itemId: string, id: string): boolean {
    const it = this.item(itemId);
    if (!it?.speed || this.exporting || !removeHold(it.speed, id)) return false;
    this.setSpeedLine(it, it.speed);
    if (this.sel?.kind === 'hold' && this.sel.id === id) this.sel = { kind: 'item', id: itemId, by: 'panel' };
    this.touch();
    this.commit();
    return true;
  }

  /** Every pause of an item goes. */
  removeHolds(itemId: string): boolean {
    const it = this.item(itemId), ids = (it?.speed?.holds ?? []).map((h) => h.id);
    if (!it?.speed || !ids.length || this.exporting) return false;
    for (const id of ids) removeHold(it.speed, id);
    this.setSpeedLine(it, it.speed);
    if (this.sel?.kind === 'hold' && this.sel.item === itemId) this.sel = { kind: 'item', id: itemId, by: 'panel' };
    this.touch();
    this.commit();
    return true;
  }

  /** M: a marker at the playhead. */
  addMarkerAtPlayhead(): MovieMarker | null {
    const d = this.demo;
    const at = this.here();
    if (!d || !at) return null;
    const m = addMarker(d.movie, at.item.id, at.demo);
    if (m) { this.touch(); this.commit(); }
    return m;
  }

  removeMarker(id: string): boolean {
    const d = this.demo;
    if (!d || !removeMarker(d.movie, id)) return false;
    if (this.sel?.kind === 'marker' && this.sel.id === id) this.sel = null;
    this.touch();
    this.commit();
    return true;
  }

  /** The moments marked on the movie timeline, in movie time order: the kills and deaths of each
   *  item's player, the bomb, and the user's markers. */
  timelineMarks(): TimelineMark[] {
    const tl = this.app.timeline, plan = this.moviePlan(), d = this.demo;
    if (!tl || !plan || !d) return [];
    const out: TimelineMark[] = [];
    for (const p of plan.pieces) {
      const item = p.clip.id, a = p.clip.demoStart, b = p.clip.demoEnd;
      const h = this.byId(p.clip.highlightId);
      const at = (demo: number): number => Math.min(p.outEnd, p.outStart + p.outAt(demo));
      const inside = (t: number): boolean => t >= a && t <= b;
      if (h) {
        for (const k of h.kills) {
          if (inside(k.time)) out.push({ t: at(k.time), kind: k.headshot ? 'headshot' : 'kill', item, demo: k.time, label: `Kill: ${tl.nameAt(k.victim, k.time) || `player ${k.victim}`}${k.headshot ? ' (headshot)' : ''}` });
        }
        for (const k of tl.kills) {
          if (k.victim === h.slot && inside(k.time)) out.push({ t: at(k.time), kind: 'death', item, demo: k.time, label: `${h.playerName} dies` });
        }
      }
      for (const e of tl.bombEvents) {
        const label = BOMB_LABEL[e.type];
        if (label && inside(e.time)) out.push({ t: at(e.time), kind: 'bomb', item, demo: e.time, label });
      }
      for (const m of d.movie.markers) {
        if (m.itemId === item && inside(m.time)) out.push({ t: at(m.time), kind: 'marker', item, demo: m.time, id: m.id, label: 'Marker' });
      }
    }
    return out.sort((x, y) => x.t - y.t);
  }

  /** Go to the mark before (-1) or after (1) the playhead. */
  jumpMark(dir: -1 | 1): void {
    const t = this.outTime();
    const marks = this.timelineMarks();
    const hit = dir > 0 ? marks.find((m) => m.t > t + 0.02) : [...marks].reverse().find((m) => m.t < t - 0.02);
    if (hit) { this.app.pause(); this.seekOut(hit.t); }
  }

  /** Go to the item edge before (-1) or after (1) the playhead. */
  jumpEdge(dir: -1 | 1): void {
    const plan = this.moviePlan();
    if (!plan) return;
    const t = this.outTime();
    const edges = [...plan.pieces.map((p) => p.outStart), plan.duration];
    const hit = dir > 0 ? edges.find((e) => e > t + 0.02) : [...edges].reverse().find((e) => e < t - 0.02);
    if (hit !== undefined) { this.app.pause(); this.seekOut(Math.min(hit, Math.max(0, plan.duration - 1e-3))); }
  }

  /** Drop picks of items that are gone. */
  private fixPicks(): void {
    const s = this.sel;
    if (s?.kind === 'item' && !this.item(s.id)) this.sel = null;
    else if ((s?.kind === 'effect' || s?.kind === 'key' || s?.kind === 'speed' || s?.kind === 'hold') && !this.item(s.item)) this.sel = null;
    else if (s?.kind === 'marker' && !this.movie().markers.some((m) => m.id === s.id)) this.sel = null;
  }

  // ------------------------------------------------------------ export (the Export screen)

  setTarget(t: ExportTarget): void {
    this.target = t.kind === 'clip' && !this.byId(t.id) ? { kind: 'movie' } : t;
    this.syncPreview(0);
    this.emit();
  }

  /** Send one clip straight to the Export screen. */
  exportClip(id: string): void {
    if (!this.byId(id)) return;
    this.target = { kind: 'clip', id };
    if (this.app.state.screen === 'export') { this.syncPreview(0); this.emit(); } else this.app.set({ screen: 'export' });
  }

  /** The items a clip has by itself: its items on the timeline, the ones it gets when it is ticked, or
   *  null for a raw clip. */
  private clipItems(h: Highlight): DraftItem[] | null {
    const d = this.demo;
    if (!d) return null;
    const items = inMovie(d.movie, h.id) ? piecesOf(d.movie, h.id) : comingBack(d.drafts[h.id]);
    return items.length ? items : null;
  }

  /** The render job of what the Export screen exports (null when there is nothing). */
  targetJob(): RenderJob | null { return this.jobOf(this.target); }

  /** The render job of the movie, or of one clip by itself with its edits (null when there is nothing). */
  jobOf(t: ExportTarget): RenderJob | null {
    if (t.kind === 'movie') return this.movieJob();
    const h = this.byId(t.id);
    return h ? jobForClip(h, this.clipItems(h), this.output, this.demoPath()) : null;
  }

  /** The demo files the target exports as, in order. */
  targetParts(): DemoPart[] {
    if (this.target.kind === 'movie') return demoParts(this.items(), (id) => this.byId(id));
    const h = this.byId(this.target.id);
    if (!h) return [];
    const items = this.clipItems(h);
    return [items ? { clip: h, items } : rawPart(h)];
  }

  /** File name base of the target (no extension). */
  targetName(): string {
    return this.targetNameOf(this.target.kind);
  }

  private targetNameOf(kind: ExportTarget['kind']): string {
    const h = kind === 'clip' && this.target.kind === 'clip' ? this.byId(this.target.id) : null;
    return h ? highlightName(h) : `${this.baseName()} movie`;
  }

  setFormat(f: ExportFormat): void {
    this.format = f;
    try { localStorage.setItem(FORMAT_KEY, f); } catch { /* storage off */ }
    this.syncShape();
    this.emit();
  }

  setOutput(o: Partial<RenderJob['output']>): void {
    this.output = readOutput({ ...this.output, ...o });
    try { localStorage.setItem(OUTPUT_KEY, JSON.stringify(this.output)); } catch { /* storage off */ }
    this.syncShape();
    this.syncPreview();
    this.emit();
  }

  /** On the Export screen the view has the shape of the video that will be made, so a vertical or
   *  4:3 export is seen with its own framing; the other screens keep the View setting. */
  private syncShape(): void {
    const o = this.output;
    this.app.setViewShape(this.screen === 'export' && this.format === 'mp4' ? o.width / o.height : null);
  }

  // ------------------------------------------------------------ preview in the main view

  /** The job the main view plays on this screen (null: the demo itself). */
  private screenJob(): RenderJob | null {
    if (!this.demo?.ready) return null;
    if (this.screen === 'edit') {
      const made = this.movieJob();
      if (!made) return null;
      // (the view of this screen is never upright, whatever the video will be: the map from above is laid out for what is seen)
      const { output } = made, job = output.height > output.width ? { ...made, output: { ...output, width: 1920, height: 1080 } } : made;
      // (with hard cuts: without its pauses a clip would end in the middle of a transition into the next one)
      return this.raw ? { ...job, clips: job.clips.map(({ speed: _, ...c }) => ({ ...c, effects: [], transitionIn: { type: 'cut', duration: 0 } })) } : job;
    }
    if (this.screen === 'export') return this.targetJob();
    const h = this.selected();
    return h ? jobForClip(h, null, this.output, this.demoPath()) : null;
  }

  private screenChanged(): void {
    this.app.pause();
    // the fly camera belongs to the Edit screen: the other screens show their own picture
    this.setFly(false);
    this.commit();
    this.syncShape();
    this.syncPreview(0);
    this.emit();
  }

  /**
   * Make the main view play what this screen shows. A job that changed is rebuilt at the moment
   * that was on screen (the same demo time of the same item); `from` starts it at that movie time.
   */
  private syncPreview(from?: number): void {
    const job = this.screenJob();
    const old = this.source;
    const wanted = this.pendingSeek;
    this.pendingSeek = null;
    if (!job) {
      if (old) this.dropPreview(false, false);
      return;
    }
    const key = `${this.screen}|${JSON.stringify(job)}`;
    if (old && key === this.sourceKey && this.app.frameSource === old) {
      const i = wanted ? partOf(job, wanted) : -1;
      if (from !== undefined) this.app.seek(from);
      else if (wanted && i >= 0) this.app.seek(old.plan.outAt(i, wanted.demo, wanted.into));
      return;
    }
    // where the playhead is, by item and demo time
    let at: Place | null = wanted;
    const playing = this.app.state.playing && this.app.frameSource === old && from === undefined;
    if (!at && old && this.app.frameSource === old && from === undefined) {
      const hit = old.plan.demoAt(this.app.frameTime);
      const clip = hit ? old.job.clips[hit.clip] : null;
      // (a clip on the Clips screen can have more or fewer parts now)
      if (hit && clip) at = { id: this.screen === 'clips' ? '' : clip.id, demo: hit.demo, into: hit.into };
    }
    // only the Edit screen can look at its movie from the fly camera
    // playing, frames are drawn once each; paused, a frame with motion blur or depth of field is
    // worked up to the picture an export makes
    const blend = () => (this.app.state.playing ? 'off' as const : 'refine' as const);
    const src = createJobSource(job, this.app, this.screen === 'edit' ? { lookFrom: () => this.lookFrom(), blend } : { blend });
    let start = from ?? 0;
    if (at) {
      const i = partOf(job, at);
      start = i >= 0 ? src.plan.outAt(i, at.demo, at.into) : Math.min(this.app.frameTime, Math.max(0, src.duration - 1e-3));
    }
    this.source = src;
    this.sourceKey = key;
    this.app.setFrameSource(src, start);
    if (!playing) this.app.pause();
    old?.dispose();
  }

  /** Stop the preview. `leaveClip`: the view went back to the demo, so the picked clip is let go. */
  private dropPreview(emit = true, leaveClip = true): void {
    const old = this.source;
    if (!old) return;
    this.source = null;
    this.sourceKey = '';
    if (this.app.frameSource === old) this.app.setFrameSource(null);
    old.dispose();
    if (leaveClip && this.screen === 'clips' && this.selectedId) {
      this.selectedId = null;
      this.marks = { a: null, b: null };
    }
    if (emit) this.emit();
  }

  /** The preview playing in the main view, if any. */
  previewing(): JobSource | null {
    return this.source && this.app.frameSource === this.source ? this.source : null;
  }

  /** Demo time on screen (the preview's, else the demo's). */
  demoTime(): number {
    const src = this.previewing();
    if (src) {
      const at = src.plan.demoAt(this.app.frameTime);
      if (at) return at.demo;
    }
    return this.app.state.time;
  }

  /** Clips screen: show demo time t, inside the picked clip while one plays, else in the demo. */
  seekDemo(t: number): void {
    const src = this.previewing();
    if (src && this.screen === 'clips') {
      // a trim is waiting to be drawn: go there once the clip is rebuilt
      if (this.rebuildQueued) this.pendingSeek = { id: '', demo: t, into: 0 };
      else this.app.seek(src.plan.outAt(partOf(src.job, { id: '', demo: t }), t));
      return;
    }
    if (!src) this.app.seek(t);
  }
}

const EMPTY_MOVIE: Movie = { items: [], markers: [] };

/** The clip of a job that is meant: the one with this id, or without an id the one that has this demo time. In the
 *  waiting between two parts it is the next one. */
function partOf(job: RenderJob, at: { id: string; demo: number }): number {
  if (at.id) return job.clips.findIndex((c) => c.id === at.id);
  const i = job.clips.findIndex((c) => at.demo < c.demoEnd);
  return i < 0 ? job.clips.length - 1 : i;
}

/** The version of the installed program ('' in a plain browser). */
function programVersion(): string {
  return typeof window === 'undefined' ? '' : desktop()?.version ?? '';
}

function loadFormat(): ExportFormat {
  try { return localStorage.getItem(FORMAT_KEY) === 'dem' ? 'dem' : 'mp4'; } catch { return 'mp4'; }
}

/** What a buildup is made of: everything but what was taken off last. */
function loadParts(): Set<BuildupPart> {
  let off: unknown = null;
  try { off = JSON.parse(localStorage.getItem(PARTS_KEY) ?? 'null'); } catch { /* all of them */ }
  return new Set(BUILDUP_PARTS.filter((x) => !(Array.isArray(off) && off.includes(x))));
}

function saveParts(parts: PartSet): void {
  try { localStorage.setItem(PARTS_KEY, JSON.stringify(BUILDUP_PARTS.filter((x) => !parts.has(x)))); } catch { /* storage off */ }
}

/** The output settings as they were saved (every field checked, see readOutput; settings saved
 *  before 1.7 have no quality step, HUD rule or view and get the defaults for those). */
function loadOutput(): RenderJob['output'] {
  try {
    return readOutput(JSON.parse(localStorage.getItem(OUTPUT_KEY) ?? 'null'));
  } catch { /* use the default */ }
  return { ...DEFAULT_OUTPUT };
}
