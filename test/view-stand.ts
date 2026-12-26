// A played screen for StudioApp (src/app/app.ts): its clock, a 3D view, a HUD and a mixer that only
// write down what they were asked for. Minutes of playing take milliseconds, and a test sees every
// picture that was drawn.
import type { CameraResult, CameraSpec, FrameSource, Listener, RenderOptions } from '../src/contract/modules.ts';
import type { DemoTimeline, Snapshot } from '../src/contract/types.ts';
import { mockTimeline } from './ui-mock.ts';

const g = globalThis as unknown as Record<string, unknown>;

// ---------------------------------------------------------------- the clock, the screen and timers

/** Milliseconds; performance.now() answers with it. */
export const clock = { now: 1000 };
performance.now = () => clock.now;

let frames: ((t: number) => void)[] = [];
g.requestAnimationFrame = (f: (t: number) => void) => { frames.push(f); return frames.length; };

const store = new Map<string, string>();
g.localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); }, removeItem: (k: string) => { store.delete(k); } };
g.window ??= globalThis;
g.devicePixelRatio = 1;

/** Events a canvas gets when the graphics card restarts. */
export class StandCanvas extends EventTarget {
  width = 300;
  height = 150;
  /** The browser has emptied it and it cannot be drawn on yet. */
  lost = false;
  copies = 0;
  clears = 0;
  /** Draws nothing; every other call and setting of a 2D context is taken without a word. */
  private ctx = new Proxy({
    drawImage: () => { this.copies++; }, clearRect: () => { this.clears++; }, isContextLost: () => this.lost,
  } as Record<string, unknown>, { get: (o, k) => (k in o ? o[k as string] : () => {}), set: (o, k, v) => { o[k as string] = v; return true; } });
  getContext() { return this.ctx; }
  toDataURL() { return `data:${this.width}x${this.height}`; }
}

// ---------------------------------------------------------------- the parts of the app

export interface Picture { time: number; camera: CameraSpec; opts: RenderOptions; at: number }

export class StandViewer {
  readonly canvas = new StandCanvas();
  changes = 0;
  lost = false;
  /** The graphics card is gone, and nobody has been told yet. */
  dead = false;
  pictures: Picture[] = [];
  /** Set to make the next pictures fail. */
  fails: string | null = null;
  answers() { return !this.lost && !this.dead; }
  async restored() { return !this.lost; }
  setMap() { this.changes++; }
  async setTimeline() { this.changes++; }
  setSize(w: number, h: number, pr = 1) { this.changes++; this.canvas.width = Math.round(w * pr); this.canvas.height = Math.round(h * pr); }
  render(snap: Snapshot, camera: CameraSpec, opts: RenderOptions): CameraResult {
    this.changes++;
    if (this.fails) throw new Error(this.fails);
    this.pictures.push({ time: snap.time, camera, opts, at: clock.now });
    const origin: [number, number, number] = camera.mode === 'free' ? camera.origin : [snap.time, 0, 0];
    return { origin, angles: [0, 0, 0], fovY: 74, slot: camera.mode === 'free' ? null : camera.slot, present: true };
  }
  project() { return null; }
  dispose() {}
}

export class StandHud {
  draws = 0;
  fails: string | null = null;
  draw() { this.draws++; if (this.fails) throw new Error(this.fails); }
  killIcon() { return null; }
}

export interface SoundCall { time: number; playing: boolean; rate: number; listener: Listener; at: number }

export class StandAudio {
  calls: SoundCall[] = [];
  stops = 0;
  volume = 1;
  fails: string | null = null;
  async preload() {}
  update(_ctx: unknown, time: number, playing: boolean, rate: number, listener: Listener) {
    if (this.fails) throw new Error(this.fails);
    this.calls.push({ time, playing, rate, listener, at: clock.now });
  }
  stopAll() { this.stops++; }
  setVolume(v: number) { this.volume = v; }
  async renderOffline(): Promise<never> { throw new Error('not here'); }
}

g.AudioContext = class { state = 'running'; get currentTime() { return clock.now / 1000; } async resume() {} };

/** A clip or a movie that draws nothing and says what it was asked for. */
export class StandClip implements FrameSource {
  duration: number;
  draws: number[] = [];
  /** Draws of one moment until its picture is finished (a paused frame with motion blur). */
  samples: number;
  lost = false;
  fails: string | null = null;
  private last = NaN;
  private left = 0;
  constructor(duration = 8, samples = 0) { this.duration = duration; this.samples = samples; }
  get settled() { return this.left === 0; }
  draw(_ctx: unknown, _w: number, _h: number, t: number) {
    if (this.fails) throw new Error(this.fails);
    this.left = t === this.last ? Math.max(0, this.left - 1) : this.samples;
    this.last = t;
    this.draws.push(t);
  }
}

export type App = InstanceType<typeof import('../src/app/app.ts')['StudioApp']>;

export interface Stand {
  app: App;
  viewer: StandViewer;
  hud: StandHud;
  audio: StandAudio;
  overlay: StandCanvas;
  tl: DemoTimeline;
  /** Size of the view; change it to resize the window. */
  size: { width: number; height: number };
  /** The screen hands over the time its picture began, so many milliseconds ago. */
  lag: number;
  /** Let the screen run at `hz` pictures a second for `seconds`. 0 = it asks for none. */
  run(seconds: number, hz?: number): void;
  /** The page is busy with something else for `seconds`: neither the screen nor a timer gets a turn. */
  busy(seconds: number): void;
  /** Pictures of the demo and of a clip drawn since the last time this was asked. */
  drawn(): number;
}

/** A program with a demo open, paused, its first pictures drawn. */
export async function openStand(opts: { muted?: boolean; demo?: boolean } = {}): Promise<Stand> {
  const { StudioApp } = await import('../src/app/app.ts');
  const viewer = new StandViewer(), hud = new StandHud(), audio = new StandAudio(), overlay = new StandCanvas(), tl = mockTimeline();
  const size = { width: 1280, height: 720 };
  const app = new StudioApp({ read: async () => null, readText: async () => null }, {} as never, viewer as never, { muted: opts.muted ?? false });
  app.hud = hud;
  app.attachSurface({ size: () => ({ ...size }), overlay: overlay as never });

  // the loop's own timer, on the played clock
  const timers: { every: number; next: number; f: () => void }[] = [];
  const real = globalThis.setInterval;
  g.setInterval = (f: () => void, every: number) => { timers.push({ every, next: clock.now + every, f }); return timers.length; };
  frames = [];
  app.start();
  g.setInterval = real;

  let nextScreen = clock.now;
  const run = (seconds: number, hz = 60) => {
    const end = clock.now + seconds * 1000, step = hz > 0 ? 1000 / hz : Infinity;
    nextScreen = Math.min(nextScreen, clock.now + step);
    for (;;) {
      const due = Math.min(nextScreen, ...timers.map((t) => t.next));
      if (due > end) break;
      clock.now = due;
      for (const t of timers) if (t.next <= due) { t.next += t.every; t.f(); }
      if (nextScreen <= due) {
        nextScreen += step;
        const q = frames;
        frames = [];
        for (const f of q) f(due - stand.lag);
      }
    }
    clock.now = end;
    if (hz <= 0) nextScreen = end;
  };
  const busy = (seconds: number) => {
    clock.now += seconds * 1000;
    for (const t of timers) t.next = Math.max(t.next, clock.now);
    nextScreen = Math.max(nextScreen, clock.now);
  };
  let seen = 0;
  const total = () => viewer.pictures.length + (app.frameSource instanceof StandClip ? app.frameSource.draws.length : 0);
  const stand: Stand = { app, viewer, hud, audio, overlay, tl, size, lag: 3, run, busy, drawn: () => { const n = total() - seen; seen = total(); return n; } };
  if (opts.demo !== false) {
    app.setDemo(tl, null, audio, 'mock.dem');
    run(0.5);
    stand.drawn();
  }
  return stand;
}
