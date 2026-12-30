// The AppContext implementation: playback state, events, and the main loop that advances demo time,
// renders the viewer and the HUD overlay when there is something new to see, and drives the live
// sound.
import type { GameFS } from '../core/gamefs.ts';
import type { DemoId } from '../core/demoid.ts';
import type {
  AppContext, AppState, CameraResult, CameraSpec, CsHud, FrameSource, GameAudioApi, HudOptions, Listener,
  MapModel, ServerApiClient, ViewerApi,
} from '../contract/modules.ts';
import type { DemoTimeline } from '../contract/types.ts';
import type { ServerFilesReport } from './serverfiles.ts';
import type { AnalysisModule } from './modules.ts';
import { ErrorLine } from './errorline.ts';
import { Pace, pictureRate, PictureWatch } from './pictures.ts';
import { TimelineStats } from './stats.ts';
import { listenerFor } from '../clips/audioplan.ts';
import { onCanvasBack, paintAgain } from '../core/canvas.ts';
import { deadRecorder } from '../core/goldsrc.ts';

type EventName = 'timeline' | 'state' | 'tick';

/** Where the main loop draws: the letterboxed view area (set by the UI). */
export interface ViewSurface {
  /** CSS pixel size of the letterboxed picture. */
  size(): { width: number; height: number };
  /** 2D canvas on top of the viewer canvas (HUD, or the whole picture when a FrameSource is active). */
  readonly overlay: HTMLCanvasElement;
}

/** What the view says while there is no game, with a demo or without. */
export const NO_GAME = 'Counter-Strike 1.6 was not found: no picture and no sound.';

/** Problems shown by the UI in the area they belong to. */
export interface ModuleProblems {
  viewer: string | null;
  /** Counter-Strike 1.6 was not found: nothing else is said about the files that are missing then. */
  game: string | null;
  map: string | null;
  /** The models of the demo could not be loaded. */
  models: string | null;
  hud: string | null;
  audio: string | null;
  analysis: string | null;
  /** The picture, or the HUD on it, could not be drawn just now; gone again once it works. */
  render: string | null;
  hudDraw: string | null;
}

/** Milliseconds without two requests for a picture close together after which nobody can see the
 *  window, and the step of the timer that runs meanwhile. */
const UNSEEN_AFTER = 250;
const UNSEEN_STEP = 50;

export const SPEEDS = [0.25, 0.5, 1, 2, 4, 8];

/** The three screens a video is made on, in order. */
export type Screen = 'clips' | 'edit' | 'export';
export const SCREENS: Screen[] = ['clips', 'edit', 'export'];

/** AppState plus the app shell's own view settings. */
export interface StudioState extends AppState {
  /** CS 1.6 radar in the HUD (saved in localStorage) */
  showRadar: boolean;
  /** Draw the game's scoreboard at the times the player had it open while recording (saved in
   *  localStorage; off unless it was switched on). */
  showScoreboard: boolean;
  /** Turn the picture white when a flashbang blinds a player whose own whiteout the demo does not
   *  hold (every player of an HLTV demo): worked out from the grenade. The game shows none there.
   *  Saved in localStorage; on unless it was switched off. */
  showWhiteout: boolean;
  /** Player picked in the left panel whose clips the Clips panel shows; null = everybody. */
  highlightPlayer: number | null;
  /** The screen on show. */
  screen: Screen;
}

const RADAR_KEY = 'studio.radar';
const SCOREBOARD_KEY = 'studio.scoreboard';
const WHITEOUT_KEY = 'studio.whiteout';

/** The saved radar setting; on unless it was switched off (the game draws the radar by default). */
function savedRadar(): boolean {
  try { return localStorage.getItem(RADAR_KEY) !== '0'; } catch { return true; }
}

/** The saved scoreboard setting: off unless it was switched on. */
function savedScoreboard(): boolean {
  try { return localStorage.getItem(SCOREBOARD_KEY) === '1'; } catch { return false; }
}

/** The saved whiteout setting: on unless it was switched off. */
function savedWhiteout(): boolean {
  try { return localStorage.getItem(WHITEOUT_KEY) !== '0'; } catch { return true; }
}

export class StudioApp implements AppContext {
  readonly fs: GameFS;
  readonly api: ServerApiClient;
  viewer: ViewerApi;
  timeline: DemoTimeline | null = null;
  map: MapModel | null = null;
  hud: CsHud | null = null;
  audio: GameAudioApi | null = null;
  analysis: AnalysisModule | null = null;
  stats: TimelineStats | null = null;
  state: StudioState = {
    demoPath: null,
    time: 0,
    playing: false,
    speed: 1,
    watched: 0,
    camera: { mode: 'pov', slot: 0 },
    xray: false,
    showHud: true,
    showViewModel: true,
    showRadar: savedRadar(),
    showScoreboard: savedScoreboard(),
    showWhiteout: savedWhiteout(),
    highlightPlayer: null,
    screen: 'clips',
    volume: 0.8,
  };
  readonly problems: ModuleProblems = { viewer: null, game: null, map: null, models: null, hud: null, audio: null, analysis: null, render: null, hudDraw: null };

  /** Last camera the viewer used (for free camera start, audio listener, "not in demo" note). */
  lastCamera: CameraResult | null = null;
  /** Clip or movie preview that has taken over the view, and its output time. */
  frameSource: FrameSource | null = null;
  /** Output seconds per real second while a preview plays; negative plays backwards (J / K / L). */
  frameRate = 1;
  /** The open demo when it came from a file dropped or picked in the page (null for demos listed by
   *  the server, whose path is state.demoPath). Demo file exports read it again from here. */
  demoFile: File | null = null;
  /** What the open demo is known by, whatever its file is called: its saved edits are kept under it
   *  (src/core/demoid.ts). Null for a demo that did not come from a file. Set by setDemo. */
  demoId: DemoId | null = null;
  /** The JSON of the "<name>.studio.json" found next to the open demo (a demo file export), or null.
   *  Set before the 'timeline' event; the Highlights editor restores the edits from it. */
  demoSidecar: unknown = null;
  /** The open demo's server files that are missing or were fetched while it opened (the "Server
   *  files" window). Set before the 'timeline' event. */
  serverFiles: ServerFilesReport | null = null;
  /** There is something in the render queue (src/highlights/index.ts says so), so the Export screen has something to
   *  show without a demo too. A change is a 'state' event. */
  exportsWait = false;
  frameTime = 0;
  /** Held Tab: draw the scoreboard. */
  scoreboardHeld = false;
  /** Called every frame before rendering with the real elapsed seconds (camera movement). */
  beforeRender: ((dt: number) => void) | null = null;
  /** The preview is looked at from the fly camera (state.camera, in free mode): the camera keys
   *  and the mouse move it while the preview owns the view. Set by the Edit screen. */
  flyPreview = false;
  /** The View setting, which the view itself looks after (src/ui/viewarea.ts). A shared video has this shape. */
  aspect: '16:9' | '4:3' = '16:9';
  /** Width over height the view is letterboxed to in place of its own View setting, or null. The
   *  Export screen sets it to the shape of the video that will be made (setViewShape). */
  viewShape: number | null = null;
  /** Never create an AudioContext (tests: ?mute=1). */
  readonly muted: boolean;

  private surface: ViewSurface | null = null;
  private listeners: Record<EventName, Set<() => void>> = { timeline: new Set(), state: new Set(), tick: new Set() };
  private audioCtx: AudioContext | null = null;
  private lastNow = 0;
  /** When the screen last asked for a picture, and when it last did so twice in a row. */
  private askedAt = -Infinity;
  private seenAt = -Infinity;
  /** The last call of the timer below, and whether that one came late. */
  private timedAt = -Infinity;
  private late = false;
  /** Nobody has seen the window since the last picture. */
  private unseen = true;
  private pace = new Pace();
  private picture = new PictureWatch();
  /** ViewerApi.changes after the last picture drawn here. */
  private viewerSeen: number | undefined = undefined;
  /** The graphics card took the last picture away. */
  private wasLost = false;
  private sized = { w: 0, h: 0, dpr: 0, cw: 0, ch: 0 };
  private renderErrors = 0;
  private hudErrors = 0;
  private audioErrors = 0;
  private renderLine = new ErrorLine((t) => { this.problems.render = t; });
  private hudLine = new ErrorLine((t) => { this.problems.hudDraw = t; });
  private audioLine = new ErrorLine((t) => { this.problems.audio = t; });
  private running = false;

  constructor(fs: GameFS, api: ServerApiClient, viewer: ViewerApi, opts: { muted?: boolean } = {}) {
    this.fs = fs;
    this.api = api;
    this.viewer = viewer;
    this.muted = !!opts.muted;
    onCanvasBack(() => this.redraw());
  }

  // ---------------------------------------------------------------- events

  on(event: EventName, cb: () => void): () => void {
    this.listeners[event].add(cb);
    return () => { this.listeners[event].delete(cb); };
  }

  emit(event: EventName): void {
    for (const cb of [...this.listeners[event]]) {
      try { cb(); } catch (err) { console.error(`[app] ${event} listener failed`, err); }
    }
  }

  // ---------------------------------------------------------------- state

  set(patch: Partial<StudioState>): void {
    const prev = this.state;
    const next: StudioState = { ...prev, ...patch };
    next.speed = SPEEDS.includes(next.speed) ? next.speed : Math.min(8, Math.max(0.25, next.speed));
    next.volume = Math.min(1, Math.max(0, next.volume));
    if (patch.time !== undefined) next.time = this.clampTime(patch.time);
    this.state = next;
    if (patch.volume !== undefined) this.audio?.setVolume(next.volume);
    if ((patch.time !== undefined && patch.time !== prev.time) || (patch.playing === false && prev.playing)) this.audio?.stopAll();
    if (patch.playing && !prev.playing) this.ensureAudioContext();
    if (patch.showRadar !== undefined && patch.showRadar !== prev.showRadar) {
      try { localStorage.setItem(RADAR_KEY, next.showRadar ? '1' : '0'); } catch { /* storage off */ }
    }
    if (patch.showScoreboard !== undefined && patch.showScoreboard !== prev.showScoreboard) {
      try { localStorage.setItem(SCOREBOARD_KEY, next.showScoreboard ? '1' : '0'); } catch { /* storage off */ }
    }
    if (patch.showWhiteout !== undefined && patch.showWhiteout !== prev.showWhiteout) {
      try { localStorage.setItem(WHITEOUT_KEY, next.showWhiteout ? '1' : '0'); } catch { /* storage off */ }
    }
    this.emit('state');
  }

  private clampTime(t: number): number {
    const tl = this.timeline;
    if (!tl || !Number.isFinite(t)) return this.state.time;
    return Math.min(tl.info.endTime, Math.max(tl.info.startTime, t));
  }

  seek(time: number): void {
    if (this.frameSource) {
      this.frameTime = Math.min(this.frameSource.duration, Math.max(0, time));
      this.emit('state');
      return;
    }
    this.set({ time });
  }

  /** The demo time on the screen: the clip's or the movie's while one has the view. */
  shownTime(): number {
    return this.frameSource?.demoAt?.(this.frameTime) ?? this.state.time;
  }

  /**
   * Go to a moment of the demo itself: a round, a kill. A clip that plays on the Clips screen is left
   * for it. The Edit and Export screens show a movie, which has no rounds: nothing happens there.
   */
  goTo(time: number): void {
    if (!this.frameSource) this.seek(time);
    else if (this.state.screen === 'clips') this.leaveClip({ time });
  }

  /** From the clip that has the view to the demo, which goes on playing if the clip did. The clip is
   *  let go as with "Back to the demo"; how it was trimmed and whether it is kept stays. */
  private leaveClip(patch: Partial<StudioState>): void {
    this.frameSource = null;
    this.frameRate = 1;
    this.frameTime = 0;
    this.audio?.stopAll();
    this.set(patch);
  }

  play(): void {
    if (this.frameSource) {
      this.frameRate = 1;
      if (this.frameTime >= this.frameSource.duration - 1e-3) this.frameTime = 0;
      this.set({ playing: true });
      return;
    }
    const tl = this.timeline;
    if (!tl) return;
    if (this.state.time >= tl.info.endTime - 0.05) this.set({ time: tl.info.startTime, playing: true });
    else this.set({ playing: true });
  }

  pause(): void {
    if (this.state.playing) this.set({ playing: false });
  }

  togglePlay(): void {
    if (this.state.playing) this.pause(); else this.play();
  }

  /**
   * Shuttle a preview like an editor's J / K / L keys: 1 plays forwards, -1 backwards, and the
   * same direction again doubles the speed (up to 8x); 0 stops. Without a preview it plays or
   * pauses the demo.
   */
  shuttle(dir: -1 | 0 | 1): void {
    const src = this.frameSource;
    if (dir === 0) { this.pause(); return; }
    if (!src) { if (dir > 0) this.play(); else this.pause(); return; }
    const same = this.state.playing && Math.sign(this.frameRate) === dir;
    this.frameRate = dir * (same ? Math.min(8, Math.abs(this.frameRate) * 2) : 1);
    if (dir > 0 && this.frameTime >= src.duration - 1e-3) this.frameTime = 0;
    if (dir < 0 && this.frameTime <= 1e-3) this.frameTime = src.duration;
    if (this.state.playing) this.emit('state'); else this.set({ playing: true });
  }

  /** Watch a player. A clip that shows somebody else is left for the demo, at the moment that is on
   *  the screen. */
  watch(slot: number): void {
    const cam = this.state.camera;
    const camera: CameraSpec = cam.mode === 'chase' ? { ...cam, slot } : { mode: 'pov', slot };
    const clip = this.state.screen === 'clips' ? this.frameSource : null;
    if (clip && clip.eyesAt?.(this.frameTime) !== slot) this.leaveClip({ time: this.shownTime(), watched: slot, camera });
    else this.set({ watched: slot, camera });
  }

  setFrameSource(src: FrameSource | null, playFrom = 0): void {
    this.frameSource = src;
    this.frameRate = 1;
    this.frameTime = src ? Math.min(src.duration, Math.max(0, playFrom)) : 0;
    this.audio?.stopAll();
    this.set({ playing: !!src });
  }

  /** From any screen: back to watching the demo on the Clips screen, at the time it was left. */
  backToDemo(): void {
    // the screen first: the Clips screen may start playing its picked clip, which is then let go
    if (this.state.screen !== 'clips') this.set({ screen: 'clips' });
    if (this.frameSource) this.setFrameSource(null);
  }

  /** Give the view the shape of a picture (width over height), or with null its own again. */
  setViewShape(shape: number | null): void {
    const next = shape !== null && Number.isFinite(shape) && shape > 0 ? shape : null;
    if (next === this.viewShape) return;
    this.viewShape = next;
    this.emit('state');
  }

  /** An export is running (between exportBegin and exportEnd/Cancel through this.api). */
  exporting(): boolean {
    return ((this.api as { activeExports?: number }).activeExports ?? 0) > 0;
  }

  attachSurface(s: ViewSurface): void {
    this.surface = s;
    paintAgain(s.overlay, () => this.redraw());
  }

  // ---------------------------------------------------------------- demo

  /** Drop the current demo (before loading another). */
  closeDemo(): void {
    this.audio?.stopAll();
    if (this.frameSource) this.setFrameSource(null);
    try { this.viewer.setMap(null); } catch (err) { console.warn('[app] viewer.setMap(null) failed', err); }
    try {
      this.viewer.setTimeline(null).catch((err: unknown) => console.warn('[app] viewer.setTimeline(null) failed', err));
    } catch (err) { console.warn('[app] viewer.setTimeline(null) failed', err); }
    try { this.map?.dispose(); } catch (err) { console.warn('[app] map.dispose failed', err); }
    this.timeline = null;
    this.stats = null;
    this.map = null;
    this.audio = null;
    this.lastCamera = null;
    for (const l of [this.renderLine, this.hudLine, this.audioLine]) l.reset();
    this.problems.map = null;
    this.problems.models = null;
    this.problems.audio = null;
    this.renderErrors = this.hudErrors = this.audioErrors = 0;
    this.demoFile = null;
    this.demoId = null;
    this.demoSidecar = null;
    this.serverFiles = null;
    this.state = { ...this.state, demoPath: null, playing: false, time: 0, screen: 'clips' };
    this.emit('timeline');
    this.emit('state');
  }

  /** Install a loaded demo (viewer map/models already set up by the loader). */
  setDemo(tl: DemoTimeline, map: MapModel | null, audio: GameAudioApi | null, demoPath: string, demoId: DemoId | null = null): void {
    this.timeline = tl;
    this.demoId = demoId;
    this.stats = new TimelineStats(tl);
    this.map = map;
    this.audio = audio;
    audio?.setVolume(this.state.volume);
    const playing = tl.players.filter((p) => p.team === 'T' || p.team === 'CT');
    const recorder = tl.players.find((p) => p.slot === tl.info.recorderSlot);
    // HLTV demos have no recorder: start on the player with the most kills
    const kills = new Map<number, number>();
    for (const k of tl.kills) if (k.killer !== k.victim) kills.set(k.killer, (kills.get(k.killer) ?? 0) + 1);
    const top = playing.slice().sort((a, b) => (kills.get(b.slot) ?? 0) - (kills.get(a.slot) ?? 0))[0];
    const watched = recorder?.slot ?? top?.slot ?? tl.players[0]?.slot ?? 0;
    const firstRound = tl.rounds.find((r) => !r.warmup) ?? tl.rounds[0];
    const start = firstRound ? Math.max(tl.info.startTime, firstRound.freezeEndTime - 3) : tl.info.startTime;
    this.state = {
      ...this.state,
      demoPath,
      time: Math.min(start, tl.info.endTime),
      playing: false,
      watched,
      camera: { mode: 'pov', slot: watched },
      highlightPlayer: null,
      screen: 'clips',
    };
    this.emit('timeline');
    this.emit('state');
  }

  // ---------------------------------------------------------------- audio

  private ensureAudioContext(): void {
    if (this.muted || this.audioCtx) {
      if (this.audioCtx?.state === 'suspended') void this.audioCtx.resume();
      return;
    }
    try {
      this.audioCtx = new AudioContext({ latencyHint: 'interactive' });
    } catch (err) {
      this.problems.audio = `Sound is off: the browser refused an AudioContext (${(err as Error).message}).`;
    }
  }

  // ---------------------------------------------------------------- main loop

  /**
   * The loop runs with the screen (requestAnimationFrame), at about "Pictures per second" in Settings
   * (Pace). Every step lets time go on, draws the view when there is something new to see, feeds the
   * sound and tells the panels ('tick').
   *
   * A minimised window is asked for one picture a second or none. That is how it is noticed here (the
   * program keeps the page awake for exports, so the browser never calls it hidden): then a timer
   * takes over, which lets the demo and its sound go on and draws nothing.
   */
  start(): void {
    if (this.running) return;
    this.running = true;
    const loop = (now: number) => {
      this.screenAsks(now);
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
    setInterval(() => this.outOfSight(), UNSEEN_STEP);
  }

  /** The screen can show a new picture at `now`. */
  private screenAsks(now: number): void {
    // the first call after a break may be the one a minimised window gets a second: wait for the next
    if (performance.now() - this.askedAt < UNSEEN_AFTER) {
      const due = this.pace.ready(now, pictureRate());
      // (a picture that somebody else left on the 3D canvas is not left there for a moment)
      if (due || this.unseen || this.viewerMoved()) this.step(now, true);
      this.seenAt = performance.now();
    }
    this.askedAt = performance.now();
  }

  private outOfSight(): void {
    const now = performance.now();
    // the page itself was busy for a moment: the screen could not ask either, and gets its chance first
    const late = now - this.timedAt > UNSEEN_AFTER;
    if (late && !this.late) this.seenAt = now;
    this.late = late;
    this.timedAt = now;
    if (now - this.seenAt < UNSEEN_AFTER) return;
    this.unseen = true;
    this.step(now, false);
  }

  private step(now: number, seen: boolean): void {
    const dt = this.lastNow ? Math.min(seen ? 0.25 : 2, Math.max(0, (now - this.lastNow) / 1000)) : 0;
    // (the screen's clock may be a little behind the timer's)
    this.lastNow = Math.max(this.lastNow, now);
    if (seen && this.unseen) {
      this.unseen = false;
      this.picture.again();
    }
    try {
      this.frame(dt, seen);
    } catch (err) {
      console.error('[app] frame failed', err);
    }
  }

  /** The camera the viewer should use now. */
  cameraSpec(): CameraSpec {
    const c = this.state.camera;
    if (c.mode !== 'free' && c.slot === 0 && this.state.watched) return { ...c, slot: this.state.watched };
    return c;
  }

  /** `dt` seconds later. `seen`: somebody can see the window. */
  private frame(dt: number, seen = true): void {
    const surf = this.surface;
    if (!surf) { this.emit('tick'); return; }

    // an export renders through the same viewer: leave it alone until the export ends
    if (this.exporting()) {
      if (this.state.playing) {
        this.state = { ...this.state, playing: false };
        this.audio?.stopAll();
        this.emit('state');
      }
      this.emit('tick');
      return;
    }

    this.advance(dt);
    // (while a preview plays the view is the movie itself, and the fly camera waits where it is)
    if (this.timeline && (!this.frameSource || (this.flyPreview && !this.state.playing))) this.beforeRender?.(dt);
    const drawn = seen && this.drawView(surf);
    const sound = this.problems.audio;
    this.playSound(drawn);
    for (const l of [this.renderLine, this.hudLine, this.audioLine]) l.pass(dt);
    // ("no sound" next to the volume follows the state, not every step)
    if (this.problems.audio !== sound) this.emit('state');
    this.emit('tick');
  }

  /** The demo, or the preview that has the view, goes on while it plays, and stops at its end. */
  private advance(dt: number): void {
    if (!this.state.playing) return;
    const src = this.frameSource, tl = this.timeline;
    if (src) {
      this.frameTime += dt * this.frameRate;
      if (this.frameRate < 0 ? this.frameTime > 0 : this.frameTime < src.duration) return;
      this.frameTime = this.frameRate < 0 ? 0 : src.duration;
      this.frameRate = 1;
      this.state = { ...this.state, playing: false };
    } else {
      if (!tl) return;
      const t = this.state.time + dt * this.state.speed;
      if (t < tl.info.endTime) { this.state = { ...this.state, time: t }; return; }
      this.state = { ...this.state, time: tl.info.endTime, playing: false };
    }
    this.audio?.stopAll();
    this.emit('state');
  }

  // ---------------------------------------------------------------- the picture

  /** Draw the view again although nothing drawView() compares has changed: what is drawn over it did
   *  (the camera paths of the Edit screen), or a canvas had to be painted anew. */
  redraw(): void { this.picture.again(); }

  /** Somebody else drew with the viewer (a clip picture, an export that has ended), or a game file
   *  arrived, or the 3D view came back. */
  private viewerMoved(): boolean {
    return this.viewer.changes !== this.viewerSeen && !this.viewer.lost && !this.exporting();
  }

  /**
   * Draw the view if the picture on the screen is not the right one any more. This is the one place
   * that decides it: the list below holds everything a picture depends on. The state is a new object
   * after every change, also after the ones that send no event (camera keys, dragging the view); a
   * clip or a movie that was edited is a new source. True when the view could be drawn.
   */
  private drawView(surf: ViewSurface): boolean {
    const { width, height } = surf.size();
    const dpr = window.devicePixelRatio || 1;
    const overlay = surf.overlay, ctx = overlay.getContext('2d');
    const src = this.frameSource, tl = this.timeline;
    // the graphics card restarted: a picture drawn now would be lost (the view says so, ViewArea)
    if (this.viewer.lost || src?.lost || ctx?.isContextLost?.()) { this.wasLost = true; return false; }
    if (this.wasLost || this.viewerMoved()) { this.wasLost = false; this.picture.again(); }
    if (!this.picture.wants([
      this.state, src, this.frameTime, this.flyPreview, this.scoreboardHeld,
      tl, this.map, this.hud, this.viewer, width, height, dpr,
    ])) return true;

    const pw = Math.max(1, Math.round(width * dpr)), ph = Math.max(1, Math.round(height * dpr));
    if (overlay.width !== pw || overlay.height !== ph) { overlay.width = pw; overlay.height = ph; }
    try {
      // a clip or movie preview owns the view
      if (src) { if (ctx && width > 0 && height > 0) this.drawPreview(src, ctx, pw, ph); }
      else if (!tl) ctx?.clearRect(0, 0, pw, ph);
      else if (width >= 2 && height >= 2) this.drawDemo(tl, ctx, pw, ph, width, height, dpr);
    } finally {
      this.viewerSeen = this.viewer.changes;
      this.picture.drew(src?.settled === false);
    }
    return true;
  }

  private drawPreview(src: FrameSource, ctx: CanvasRenderingContext2D, pw: number, ph: number): void {
    try {
      src.draw(ctx, pw, ph, this.frameTime);
      this.renderLine.worked();
      // (that line is about the demo's own picture, which is not the one on the screen any more)
      this.hudLine.worked();
    } catch (err) {
      if (this.renderErrors++ === 0) console.error('[app] FrameSource.draw failed', err);
      this.renderLine.failed(`The preview failed to draw: ${(err as Error).message}`);
    }
  }

  private drawDemo(tl: DemoTimeline, ctx: CanvasRenderingContext2D | null, pw: number, ph: number, width: number, height: number, dpr: number): void {
    // keep the viewer at the view size; re-apply if someone else (the exporter) resized it
    const c = this.viewer.canvas;
    if (this.sized.w !== width || this.sized.h !== height || this.sized.dpr !== dpr || c.width !== this.sized.cw || c.height !== this.sized.ch) {
      this.viewer.setSize(width, height, dpr);
      this.sized = { w: width, h: height, dpr, cw: c.width, ch: c.height };
    }

    const time = this.state.time;
    const camera = this.cameraSpec();
    let snap;
    try {
      tl.viewStep = 0;
      snap = tl.sample(time);
    } catch (err) {
      if (this.renderErrors++ === 0) console.error('[app] timeline.sample failed', err);
      this.renderLine.failed(`The demo could not be sampled at ${time.toFixed(2)} s: ${(err as Error).message}`);
      return;
    }
    try {
      this.lastCamera = this.viewer.render(snap, camera, {
        time,
        xray: this.state.xray,
        showViewModel: this.state.showViewModel,
        fov: 90,
        flashWhiteout: this.state.showWhiteout,
      });
      this.renderLine.worked();
    } catch (err) {
      if (this.renderErrors++ === 0) console.error('[app] viewer.render failed', err);
      this.renderLine.failed(`The 3D view failed to draw: ${(err as Error).message}`);
    }

    if (!ctx) return;
    ctx.clearRect(0, 0, pw, ph);
    if (!this.state.showHud || !this.hud) { this.hudLine.worked(); return; }
    const opts: HudOptions = {
      status: true,
      killFeed: true,
      crosshair: camera.mode === 'pov',
      scoreboard: this.scoreboardHeld,
      recordedScoreboard: this.state.showScoreboard && camera.mode === 'pov',
      spectatorBars: camera.mode === 'pov' && deadRecorder(tl, time, this.state.watched),
      radar: this.state.showRadar,
      scale: 1,
    };
    try {
      // The game adds its HUD sprites to the picture. That needs the picture under them, so the
      // 3D frame is copied onto the overlay first (the overlay then covers the viewer's canvas).
      const frame = this.viewer.canvas;
      if (frame.width > 0 && frame.height > 0) ctx.drawImage(frame, 0, 0, pw, ph);
      this.hud.draw(ctx, pw, ph, tl, time, this.state.watched, opts);
      this.hudLine.worked();
    } catch (err) {
      if (this.hudErrors++ === 0) console.error('[app] hud.draw failed', err);
      this.hudLine.failed(`The HUD failed to draw: ${(err as Error).message}`);
    }
  }

  // ---------------------------------------------------------------- the sound

  /**
   * Feed the live mixer. A clip or the movie sounds as its export will: the mixer gets the plan the
   * export is mixed from. Backwards (J) is silent. `drawn`: the view shows this moment, so the
   * camera it used is the listener's.
   */
  private playSound(drawn: boolean): void {
    const audio = this.audio, ctx = this.audioCtx, tl = this.timeline;
    if (!audio || !ctx || !tl) return;
    const { time, playing, speed } = this.state;
    try {
      const src = this.frameSource;
      if (src) {
        const plan = playing ? src.sound : null;
        if (plan) audio.updateVideo?.(ctx, plan, this.frameTime, this.frameRate);
      } else {
        const camera = this.cameraSpec();
        const cam = this.lastCamera;
        const listener: Listener = drawn && cam
          ? { origin: cam.origin, angles: cam.angles, slot: camera.mode === 'pov' ? cam.slot : null }
          : listenerFor(tl, camera, time);
        audio.update(ctx, time, playing, speed, listener);
      }
      this.audioLine.worked();
    } catch (err) {
      if (this.audioErrors++ === 0) console.error('[app] audio.update failed', err);
      this.audioLine.failed(`Game sound failed: ${(err as Error).message}`);
    }
  }
}
