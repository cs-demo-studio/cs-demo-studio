// A page to export videos in, without a browser: canvases that remember what was drawn on them, a graphics
// card that can go away, video and sound encoders that fail or hang, a local server in memory, and a clock
// that does not wait. The real exporter runs on it.
//
// What a picture shows can be followed all the way into the file: every encoded picture says which frame it is
// and whether it was drawn on a card that was there from its beginning to its end (`picturesIn`).
//
// The stand-ins do what was measured on Windows with Chromium 156 when the graphics process is started again:
// the page hears of it a moment late, the graphics card's encoder reports an error, the processor's gives back
// the pictures it had not read yet as black ones, reports an error too or never answers again
// (encoding.afterCard), everything drawn before is lost, and the third time the 3D view does not come back. In
// two things they are worse than that: right before the page hears of it every fence says "done", and the
// processor's encoder gives back black pictures at any moment of a video, not only in its first ones.
import type { AppContext, RenderOptions } from '../src/contract/modules.ts';
import type { RenderJob } from '../src/highlights/types.ts';

// ---------------------------------------------------------------- the clock

const real = { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout, setInterval: globalThis.setInterval, clearInterval: globalThis.clearInterval, setImmediate: globalThis.setImmediate };

interface Timer { at: number; order: number; fn: () => void; every: number }

/** The time of the page. It goes from one timer to the next as soon as nothing else is left to do. */
export class Clock {
  now = 5_000;
  private timers = new Map<number, Timer>();
  private count = 0;

  install(): void {
    const g = globalThis as unknown as Record<string, unknown>;
    const add = (fn: () => void, ms: number, every: number) => {
      const id = ++this.count;
      this.timers.set(id, { at: this.now + Math.max(0, ms || 0), order: id, fn, every });
      // (what the local server gets has to be one of Node)
      return { id, ref() {}, unref() {} };
    };
    g.setTimeout = (fn: (...a: unknown[]) => void, ms = 0, ...a: unknown[]) => add(() => fn(...a), ms, -1);
    g.setInterval = (fn: () => void, ms = 0) => add(fn, ms, Math.max(1, ms));
    g.clearTimeout = g.clearInterval = (t?: { id: number }) => { if (t) this.timers.delete(t.id); };
    g.MessageChannel = class {
      port1 = { onmessage: null as ((ev: unknown) => void) | null };
      port2 = { postMessage: (data: unknown) => { add(() => this.port1.onmessage?.({ data }), 0, -1); } };
    };
    Object.defineProperty(performance, 'now', { configurable: true, value: () => this.now });
  }

  uninstall(): void {
    Object.assign(globalThis, real);
    delete (performance as { now?: unknown }).now;
  }

  /** The PC sleeps for `ms`: everything that was due meanwhile comes at once afterwards. */
  sleep(ms: number): void { this.now += ms; }

  /** Runs the page until `work` is over. Fails when it is not within `limit` ms of the page's time, or when
   *  nothing is left that could end it. */
  async run<T>(work: Promise<T>, limit = 3_600_000): Promise<T> {
    let over = false;
    work.then(() => { over = true; }, () => { over = true; });
    const end = this.now + limit;
    let since = process.hrtime.bigint();
    while (!over) {
      await new Promise<void>((r) => { real.setImmediate(r); });
      if (over) break;
      let next: [number, Timer] | null = null;
      for (const t of this.timers) if (!next || t[1].at < next[1].at || (t[1].at === next[1].at && t[1].order < next[1].order)) next = t;
      if (!next) {
        // (something outside the page may still be at work)
        if (process.hrtime.bigint() - since > 5_000_000_000n) throw new Error('nothing is left that could end this');
        continue;
      }
      since = process.hrtime.bigint();
      const [id, t] = next;
      this.now = Math.max(this.now, t.at);
      if (this.now > end) throw new Error(`still going on after ${limit} ms`);
      if (t.every < 0) this.timers.delete(id); else { t.at = this.now + t.every; t.order = ++this.count; }
      t.fn();
    }
    return work;
  }
}

export const clock = new Clock();
export const pause = (ms: number): Promise<void> => new Promise((r) => { setTimeout(r, ms); });

// ---------------------------------------------------------------- the graphics card

class Emitter {
  private cbs = new Map<string, Set<() => void>>();
  addEventListener(ev: string, cb: () => void, o?: { signal?: AbortSignal }): void {
    if (!this.cbs.has(ev)) this.cbs.set(ev, new Set());
    this.cbs.get(ev)!.add(cb);
    o?.signal?.addEventListener('abort', () => this.removeEventListener(ev, cb));
  }
  removeEventListener(ev: string, cb: () => void): void { this.cbs.get(ev)?.delete(cb); }
  emit(ev: string): void { for (const cb of [...this.cbs.get(ev) ?? []]) cb(); }
  listeners(): number { return [...this.cbs.values()].reduce((n, s) => n + s.size, 0); }
}

/** What is on a canvas: something drawn on a card that was there, or nothing. */
const BLACK = 'black';

export const card = {
  /** The 3D view can be drawn, and so can the canvases of the page. */
  view: true, flat: true,
  /** The page knows that the view is gone. */
  heard: false, flatHeard: false,
  /** A fence is "done" on a card that is gone, from right before the page hears of it. */
  lies: false,
  /** Milliseconds the card is behind with drawing. */
  behind: 3,
  /** It cannot say when it is done (no fences). */
  mute: false,
  /** It says that it is not there when it is asked, although it is. */
  denies: false,
  takes: 0,
  /** Restarts of the graphics process. After the third one there is no 3D view any more. */
  restarts: 0,
  /** Takes the 3D view away. `heard`: how long until the page knows. `all`: the whole graphics process, with
   *  the canvases and every encoder. `flatLater`: how much later the page hears of the canvases. */
  take(o: { heard?: number; all?: boolean; flatLater?: number } = {}): void {
    this.view = false;
    this.takes++;
    if (o.all) { this.flat = false; this.restarts++; for (const e of encoders) e.cardGone(); }
    const tell = () => {
      this.heard = true;
      viewCanvas.emit('webglcontextlost');
      const flat = (): void => { this.flatHeard = true; for (const c of canvases) { c.shows = BLACK; c.emit('contextlost'); } };
      if (o.all) { if (o.flatLater) setTimeout(flat, o.flatLater); else flat(); }
    };
    if (o.heard) setTimeout(() => { this.lies = true; setTimeout(tell, 0); }, o.heard); else tell();
  },
  /** Gives everything back: the canvases first, the 3D view half a second later. */
  give(ms = 500): void {
    this.flat = true;
    this.flatHeard = this.lies = false;
    for (const c of canvases) c.emit('contextrestored');
    if (this.restarts < 3) setTimeout(() => { this.view = true; this.heard = false; viewCanvas.emit('webglcontextrestored'); }, ms);
  },
  reset(): void { Object.assign(this, { view: true, flat: true, heard: false, flatHeard: false, lies: false, behind: 3, mute: false, denies: false, takes: 0, restarts: 0 }); },
};

const canvases = new Set<Canvas>();

export class Canvas extends Emitter {
  width: number;
  height: number;
  shows = BLACK;
  private flatCtx: unknown = null;
  constructor(width = 300, height = 150) { super(); this.width = width; this.height = height; canvases.add(this); }
  getContext(kind: string): unknown {
    if (kind === 'webgl2') return this === viewCanvas ? gl : null;
    return (this.flatCtx ??= this.context2d());
  }
  toBlob(cb: (b: Blob) => void): void { const shows = this.shows; setTimeout(() => cb(new Blob([shows], { type: 'image/jpeg' })), 2); }
  private context2d(): unknown {
    const at = this; // eslint-disable-line @typescript-eslint/no-this-alias
    const own = {
      canvas: this, globalAlpha: 1,
      isContextLost: () => card.flatHeard,
      fillRect(_x: number, _y: number, w: number, h: number) { if (w >= at.width && h >= at.height && own.globalAlpha === 1) at.shows = BLACK; },
      drawImage(src: Canvas) { if (card.flat) at.shows = own.globalAlpha < 1 && at.shows !== BLACK ? `${at.shows}+${src.shows}` : src.shows; },
      createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    };
    return new Proxy(own as Record<string, unknown>, { get: (t, k) => (k in t ? t[k as string] : () => {}), set: (t, k, v) => { t[k as string] = v; return true; } });
  }
}

const gl = {
  SYNC_GPU_COMMANDS_COMPLETE: 1, SYNC_STATUS: 2, SIGNALED: 3, MAX_VIEWPORT_DIMS: 4, MAX_RENDERBUFFER_SIZE: 5, MAX_TEXTURE_SIZE: 6,
  flush() {}, deleteSync() {}, getParameter: () => 16_384, isContextLost: () => card.heard,
  // (what was not done when the card went away never will be)
  fenceSync: () => (card.mute ? null : { at: card.view ? clock.now + card.behind : Infinity, takes: card.takes }),
  getSyncParameter: (s: { at: number; takes: number }) => (card.lies || (s.takes === card.takes && clock.now >= s.at) ? 3 : 0),
};

const viewCanvas = new Canvas(960, 540);
/** Called before every picture of the 3D view, with how many there were and how it is to be drawn. */
export const view = {
  onRender: null as ((n: number, opts: Partial<RenderOptions>) => void) | null, renders: 0, drawMs: 0, waits: [] as number[],
  /** ViewerApi.covered: how much of the picture a flashbang covers. */
  covered: (_slot: number, _time: number, _whiteout?: boolean): number => 0,
};

const viewer = {
  canvas: viewCanvas,
  get lost() { return card.heard; },
  answers: () => card.view && !card.heard && !card.denies,
  covered: (slot: number, time: number, whiteout?: boolean) => view.covered(slot, time, whiteout),
  async restored(ms: number) {
    view.waits.push(ms);
    for (const until = clock.now + ms; card.heard;) { if (clock.now >= until) return false; await pause(Math.min(100, until - clock.now)); }
    return true;
  },
  setSize(w: number, h: number, pr = 1) { viewCanvas.width = Math.round(w * pr); viewCanvas.height = Math.round(h * pr); },
  render(snap: { time: number }, _camera?: unknown, opts: Partial<RenderOptions> = {}) {
    const n = view.renders++;
    view.onRender?.(n, opts);
    clock.now += view.drawMs;
    viewCanvas.shows = card.view ? `@${snap.time.toFixed(4)}` : BLACK;
    return { origin: [0, 0, 0], angles: [0, 0, 0], fovY: 74, slot: 1, present: true };
  },
  blend: {
    epoch: 0, sum: [[], []] as string[][],
    begin(slot: number) { this.sum[slot] = []; },
    add(slot: number, snap: { time: number }) { const r = viewer.render(snap); this.sum[slot].push(viewCanvas.shows); return r; },
    count(slot: number) { return this.sum[slot].length; },
    show(slot: number) { viewCanvas.shows = card.view && !this.sum[slot].includes(BLACK) ? `~${this.sum[slot].length}` : BLACK; },
  },
  setMap() {}, async setTimeline() {}, project: () => null, dispose() {},
};

// ---------------------------------------------------------------- the video encoders

export type Trouble = { dies?: number; hangs?: number; crashes?: number };
/** How the encoders behave: `dies` and `hangs` at that picture of a video; with `crashes` it takes the whole
 *  graphics process down. */
export const encoding = {
  hardware: {} as Trouble, software: {} as Trouble,
  /** The same for one video of several: what it says goes before the two above. */
  only: (_c: VideoEncoderConfig): Trouble | undefined => undefined,
  /** How many videos the graphics card encodes at a time. An encoder has its place once its first picture is done; one more
   *  fails there. */
  places: Infinity,
  /** Pictures an encoder works on at the same time, how long one takes, and how large it gets. */
  capacity: 5, encodeMs: 4, bytes: 2000 as number | ((c: VideoEncoderConfig) => number),
  /** It takes every picture it is given, however far behind it is. */
  swallows: false,
  /** What the processor's encoder does when the graphics process has ended: it gives back black pictures from
   *  this many ms on, says that it failed, or never answers again. */
  afterCard: 400 as number | 'fails' | 'silent',
  supports: (_c: VideoEncoderConfig): boolean => true,
  /** What a try with one picture does. */
  tries: (_c: VideoEncoderConfig): 'works' | 'dies' | 'hangs' | 'crashes' => 'works',
  /** The parameter sets of the next encoder are other ones. */
  otherStream: false,
  /** Every encoder that was made for a video, in order. */
  made: [] as { hardware: boolean; height: number; pictures: { index: number; shows: string; key: boolean }[] }[],
  asked: 0,
  reset(): void { Object.assign(this, { hardware: {}, software: {}, only: () => undefined, places: Infinity, capacity: 5, encodeMs: 4, bytes: 2000, swallows: false, afterCard: 400, supports: () => true, tries: () => 'works', otherStream: false, made: [], asked: 0 }); encoders.clear(); },
};
/** Video files that are open: then an encoder is for the video, before it is only tried out. */
export const phase = { files: 0 };
const exporting = (): boolean => phase.files > 0;

const encoders = new Set<VideoEncoderStand>();
const aborted = () => new DOMException('Aborted', 'AbortError');
const dead = () => new DOMException('Encoding error.', 'OperationError');
const MAGIC = 'PICTURE:';

class VideoEncoderStand extends Emitter {
  static async isConfigSupported(config: VideoEncoderConfig) { encoding.asked++; return { supported: encoding.supports(config), config }; }
  state = 'unconfigured';
  private init: VideoEncoderInit;
  private config!: VideoEncoderConfig;
  private waiting: { index: number; frame: { timestamp: number; duration: number; shows: string }; key: boolean }[] = [];
  private active = 0;
  private count = 0;
  private flushes: { resolve: () => void; reject: (e: unknown) => void }[] = [];
  private mute = false;
  /** From when on it gives back what it finds on a card that has nothing any more. */
  private black: number | null = null;
  private own: (typeof encoding.made)[number] | null = null;
  hasPlace = false;
  private stream = 0;
  constructor(init: VideoEncoderInit) { super(); this.init = init; encoders.add(this); }
  private get hardware() { return this.config.hardwareAcceleration === 'prefer-hardware'; }
  get encodeQueueSize() { return encoding.swallows ? 0 : this.waiting.length; }
  configure(config: VideoEncoderConfig) {
    this.config = config;
    this.state = 'configured';
    // (without a graphics process it is no use from the start)
    if (!card.flat) this.noCard();
    this.stream = encoding.otherStream ? 1 : 0;
    if (exporting()) encoding.made.push(this.own = { hardware: this.hardware, height: config.height, pictures: [] });
  }
  encode(frame: { timestamp: number; duration: number; shows: string }, o?: { keyFrame?: boolean }) {
    if (this.state !== 'configured') throw new DOMException("Failed to execute 'encode' on 'VideoEncoder': Cannot call 'encode' on a closed codec.", 'InvalidStateError');
    const index = Math.round((frame.timestamp * (this.config.framerate ?? 60)) / 1e6);
    this.own?.pictures.push({ index, shows: frame.shows, key: !!o?.keyFrame });
    this.waiting.push({ index, frame: { ...frame, timestamp: frame.timestamp, duration: frame.duration, shows: frame.shows }, key: !!o?.keyFrame });
    this.pump();
  }
  private pump() {
    if (this.state !== 'configured') return;
    let moved = false;
    while (this.active < encoding.capacity && this.waiting.length) {
      const w = this.waiting.shift()!, n = this.count++;
      this.active++;
      moved = true;
      const plan: Trouble = !this.own ? {} : encoding.only(this.config) ?? (this.hardware ? encoding.hardware : encoding.software);
      const tried = this.own ? 'works' : encoding.tries(this.config);
      if (this.mute || tried === 'hangs' || (plan.hangs !== undefined && w.index >= plan.hangs)) continue; // taken, never given back
      if (tried === 'crashes' || (plan.crashes !== undefined && w.index >= plan.crashes)) {
        setTimeout(() => { if (this.state === 'configured' && !this.mute) { card.take({ all: true, heard: 1 }); setTimeout(() => card.give(), 900); } }, encoding.encodeMs);
        continue;
      }
      if (tried === 'dies' || (plan.dies !== undefined && w.index >= plan.dies)) { setTimeout(() => this.fail(), encoding.encodeMs); continue; }
      setTimeout(() => this.finish(w, n), encoding.encodeMs);
    }
    if (moved) setTimeout(() => this.emit('dequeue'), 0);
  }
  private finish(w: (typeof this.waiting)[number], n: number) {
    if (this.state !== 'configured' || this.mute) return;
    if (this.hardware && !this.hasPlace) {
      if ([...encoders].filter((e) => e.hasPlace && e.state === 'configured').length >= encoding.places) { this.fail(); return; }
      this.hasPlace = true;
    }
    const { index, frame, key } = w;
    if (this.black !== null) {
      if (clock.now < this.black) { setTimeout(() => this.finish(w, n), this.black - clock.now); return; }
      frame.shows = BLACK;
    }
    this.active--;
    const text = new TextEncoder().encode(`${MAGIC}${index}|${frame.shows}|${key ? 'key' : 'delta'};`);
    const { bytes } = encoding, size = typeof bytes === 'number' ? bytes : Math.round(bytes(this.config));
    const data = new Uint8Array(key ? 3 * size : size);
    data.set(text);
    const description = Uint8Array.from([1, 0x64, 0, 0x28, 0xff, 0xe1, 0, 4, 0x67, 0x64, this.stream, 0x28, 1, 0, 2, 0x68, 0xee]);
    this.init.output({ byteLength: data.length, type: key ? 'key' : 'delta', timestamp: frame.timestamp, duration: frame.duration, copyTo: (to: Uint8Array) => to.set(data) } as unknown as EncodedVideoChunk,
      n === 0 ? { decoderConfig: { codec: this.config.codec, description, colorSpace: { primaries: 'bt709', transfer: 'bt709', matrix: 'bt709', fullRange: false } } } as EncodedVideoChunkMetadata : {});
    this.pump();
    this.settle();
  }
  private fail() {
    if (this.state !== 'configured') return;
    this.state = 'closed';
    this.init.error(dead());
    this.settle(aborted());
  }
  /** The graphics process has ended: the card's own encoder says so. */
  cardGone() {
    if (this.state !== 'configured') return;
    this.noCard();
    if (this.hardware || encoding.afterCard === 'fails') setTimeout(() => this.fail(), 1);
  }
  private noCard() {
    const { afterCard } = encoding;
    if (this.hardware || typeof afterCard === 'string') this.mute = true; else this.black = clock.now + afterCard;
  }
  private settle(err?: unknown) {
    if (err) { for (const f of this.flushes.splice(0)) f.reject(err); return; }
    if (!this.active && !this.waiting.length) for (const f of this.flushes.splice(0)) f.resolve();
  }
  flush() {
    if (this.state !== 'configured') return Promise.reject(new DOMException('closed', 'InvalidStateError'));
    return new Promise<void>((resolve, reject) => { this.flushes.push({ resolve, reject }); this.settle(); });
  }
  close() { this.state = 'closed'; encoders.delete(this); this.settle(aborted()); }
}

// ---------------------------------------------------------------- the sound

export const sounding = {
  /** The demo's sounds could not be loaded at all. */
  none: false,
  supported: true,
  /** How often encoding the sound fails; it hangs instead with `hangs`. */
  fails: 0, hangs: false,
  /** How long the mix takes. */
  mixMs: 400,
  /** How often the sound of a video was encoded. */
  encodes: 0,
  reset(): void { Object.assign(this, { none: false, supported: true, fails: 0, hangs: false, mixMs: 400, encodes: 0 }); },
};

class AudioEncoderStand extends Emitter {
  static async isConfigSupported(config: AudioEncoderConfig) { return { supported: sounding.supported, config }; }
  state = 'unconfigured';
  encodeQueueSize = 0;
  private init: AudioEncoderInit;
  private samples = 0;
  private out = 0;
  private broken = false;
  constructor(init: AudioEncoderInit) { super(); this.init = init; }
  configure() {
    this.state = 'configured';
    if (exporting()) sounding.encodes++;
    if (exporting() && sounding.fails > 0) { sounding.fails--; this.broken = true; }
  }
  encode(d: { numberOfFrames: number }) { this.samples += d.numberOfFrames; }
  async flush() {
    if (sounding.hangs && exporting()) await new Promise(() => {});
    await pause(5);
    if (this.broken) { this.state = 'closed'; this.init.error(new DOMException('Encoding error.', 'EncodingError')); throw aborted(); }
    for (; this.out * 1024 < this.samples; this.out++) {
      this.init.output({ byteLength: 8, timestamp: Math.round((this.out * 1024e6) / 48000), duration: Math.round(1024e6 / 48000), copyTo: (to: Uint8Array) => to.set(new TextEncoder().encode('SOUND')) } as unknown as EncodedAudioChunk,
        this.out === 0 ? { decoderConfig: { codec: 'mp4a.40.2', sampleRate: 48000, numberOfChannels: 2, description: Uint8Array.of(0x11, 0x90) } } : {});
    }
  }
  close() { this.state = 'closed'; }
}

const audio = {
  async preload(on?: (f: number) => void) { on?.(1); },
  async renderOffline(plan: { duration: number; sampleRate: number; segments: { outStart: number; listenerAt(t: number): unknown }[] }, o?: { signal?: AbortSignal }) {
    await pause(sounding.mixMs);
    for (const s of plan.segments) s.listenerAt(s.outStart);
    o?.signal?.throwIfAborted();
    const length = Math.ceil(plan.duration * plan.sampleRate), data = new Float32Array(length);
    return { length, duration: plan.duration, sampleRate: plan.sampleRate, numberOfChannels: 2, getChannelData: () => data };
  },
};

// ---------------------------------------------------------------- the server, in memory

export interface Server {
  /** What was asked of it, in order. */
  log: string[];
  /** The files it has made: name to bytes. */
  files: Map<string, Uint8Array>;
  /** Bytes the disk still has room for, and how long a write takes for a MB. */
  room: number;
  msPerMb: number;
  free: number | null;
  /** Rejects the request that `log` would get this line for. */
  refuse: (what: string) => Error | null;
  largest: number;
  /** Runs before the finished file gets its name. */
  naming: (() => Promise<void>) | null;
  open: number;
  /** The same, as the page's own client counts it: the live view rests meanwhile. */
  activeExports: number;
  /** The old way: the server has an ffmpeg, the pictures it got, and how many bytes of sound. */
  ffmpeg: boolean;
  jpegs: string[];
  wav: number;
}

export function server(): Server & Record<string, unknown> {
  const files = new Map<string, Uint8Array>();
  const running = new Map<string, { name: string; bytes: Uint8Array; size: number }>(), old = new Set<string>();
  let count = 0;
  const s = {
    log: [] as string[], files, room: Infinity, msPerMb: 0, free: null as number | null, refuse: (_: string): Error | null => null, largest: 0, naming: null as (() => Promise<void>) | null,
    get open() { return running.size + old.size; },
    get activeExports() { return running.size + old.size; },
    ffmpeg: false, jpegs: [] as string[], wav: 0,
    async exportRoom() { note('room'); return { folder: 'D:\\Videos', disk: 'D:', free: s.free }; },
    async ffmpegAvailable() { return s.ffmpeg; },
    async exportBegin(r: { name: string }) {
      note('old begin');
      if (!s.ffmpeg) throw new Error('ffmpeg could not start: spawn ffmpeg ENOENT');
      const id = `o${++count}`;
      old.add(id);
      return { id, name: r.name };
    },
    async exportFrame(_id: string, n: number, image: Blob) { note('old frame'); s.jpegs[n] = await image.text(); },
    async exportAudio(_id: string, wav: Blob) { note('old audio'); s.wav = wav.size; },
    async exportEnd(id: string) { note('old end'); old.delete(id); return { file: 'D:\\Videos\\old way.mp4' }; },
    async exportCancel(id: string) { note('old cancel'); old.delete(id); },
    async exportFileBegin(r: { name: string }) {
      note('begin');
      phase.files++;
      const id = `f${++count}`;
      running.set(id, { name: `D:\\Videos\\${r.name}.mp4`, bytes: new Uint8Array(1 << 16), size: 0 });
      await pause(1);
      return { id, file: running.get(id)?.name ?? '' };
    },
    async exportFileAppend(id: string, at: number, data: Blob) {
      const f = running.get(id);
      if (!f) throw new Error('This export was stopped in the meantime. Start it again.');
      if (at !== f.size) throw new Error(`Append at byte ${at}, but the file has ${f.size} bytes`);
      note('append');
      s.largest = Math.max(s.largest, data.size);
      if (s.msPerMb) await pause((data.size / 2 ** 20) * s.msPerMb);
      if (f.size + data.size > s.room) throw new Error(`The disk is full. There is no room left for ${f.name}. Choose another video folder in Settings.`);
      const bytes = new Uint8Array(await data.arrayBuffer());
      if (f.size + bytes.length > f.bytes.length) { const more = new Uint8Array(Math.max(f.bytes.length * 2, f.size + bytes.length)); more.set(f.bytes); f.bytes = more; }
      f.bytes.set(bytes, f.size);
      f.size += bytes.length;
    },
    async exportFileWrite(id: string, at: number, data: Blob) { note('write'); running.get(id)!.bytes.set(new Uint8Array(await data.arrayBuffer()), at); },
    async exportFileAlive() { note('alive'); },
    async exportFileFinish(id: string) {
      const f = running.get(id)!;
      note('finish');
      await s.naming?.();
      phase.files--;
      running.delete(id);
      files.set(f.name, f.bytes.slice(0, f.size));
      return { file: f.name, bytes: f.size };
    },
    async exportFileCancel(id: string) { note('cancel'); if (!s.naming && running.delete(id)) phase.files--; },
  };
  const note = (what: string): void => { s.log.push(what); const err = s.refuse(what); if (err) throw err; };
  return s as Server & Record<string, unknown>;
}

/** The encoded pictures of a file in the order they are in it. */
export function picturesIn(file: Uint8Array): { index: number; shows: string; key: boolean }[] {
  const text = Buffer.from(file.buffer, file.byteOffset, file.length).toString('latin1');
  return [...text.matchAll(/PICTURE:(\d+)\|([^|;]*)\|(key|delta);/g)].map((m) => ({ index: Number(m[1]), shows: m[2], key: m[3] === 'key' }));
}

// ---------------------------------------------------------------- the page

const storage = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, String(v)); }, removeItem: (k: string) => { m.delete(k); }, clear: () => m.clear() };
};

Object.assign(globalThis, {
  document: { createElement: () => new Canvas() }, OffscreenCanvas: Canvas, localStorage: storage(), sessionStorage: storage(),
  VideoFrame: class {
    timestamp: number;
    duration: number;
    shows: string;
    private closed = false;
    constructor(src: Canvas, o: { timestamp: number; duration?: number }) { this.timestamp = o.timestamp; this.duration = o.duration ?? 0; this.shows = src.shows; frames.open++; }
    close() { if (!this.closed) { this.closed = true; frames.open--; } }
  },
  VideoEncoder: VideoEncoderStand, AudioEncoder: AudioEncoderStand,
  AudioData: class { numberOfFrames: number; constructor(o: { numberOfFrames: number }) { this.numberOfFrames = o.numberOfFrames; } close() {} },
});
/** Video frames that were made and not closed: each holds a picture on the graphics card. */
export const frames = { open: 0 };

export const timeline = {
  viewStep: 0, info: { recorderSlot: 1, maxClients: 10, startTime: 0, endTime: 100_000 },
  sample: (time: number) => ({ time, players: [], entities: [], pov: null }), playerAt: () => null,
};

/** The app with a demo open. */
export function app(api: unknown, over: Record<string, unknown> = {}): AppContext {
  return { timeline, map: {}, viewer, hud: null, audio: sounding.none ? null : audio, state: {}, api, ...over } as unknown as AppContext;
}

export function job(seconds: number, output: Partial<RenderJob['output']> = {}, clip: Record<string, unknown> = {}): RenderJob {
  return {
    name: 'test clip', demoPath: 'x.dem', output: { width: 1920, height: 1080, fps: 60, crf: 18, ...output },
    clips: [{ id: 'a', highlightId: 'a', slot: 1, demoStart: 100, demoEnd: 100 + seconds, killTimes: [], effects: [], transitionIn: { type: 'cut', duration: 0 }, ...clip }],
  };
}

/** Every test starts with a new run of the program (forgetEncoders() comes on top of it). */
export function reset(): void {
  sessionStorage.clear();
  card.reset();
  encoding.reset();
  sounding.reset();
  Object.assign(view, { onRender: null, renders: 0, drawMs: 0, waits: [], covered: () => 0 });
  frames.open = phase.files = 0;
}

export const listenersLeft = (): number => viewCanvas.listeners();
/** Encoders that nobody has closed, and that have not failed. */
export const encodersLeft = (): number => [...encoders].filter((e) => e.state !== 'closed').length;
