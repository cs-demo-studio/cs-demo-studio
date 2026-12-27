// Stand-ins for the tests of saved edits: the real project, store and local server on a throwaway data
// folder, an IndexedDB in memory (what 3.1 and older left behind), a made-up demo with bytes, and an
// app that opens and closes demos the way src/app/app.ts does. No 3D view, no page.
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { CameraSpec, FrameSource, MapModel } from '../src/contract/modules.ts';
import type { DemoTimeline, KillEvent, PlayerState, RoundInfo, Team } from '../src/contract/types.ts';
import { demoIdOf, ID_BYTES, type DemoId } from '../src/core/demoid.ts';
import { convertOldRecord, type OldSavedHighlights } from '../src/highlights/convert.ts';
import { detectHighlights } from '../src/highlights/detect.ts';
import { asFoundBefore, checkProject, type SavedProject } from '../src/highlights/record.ts';
import type { Highlight, HighlightEffect } from '../src/highlights/types.ts';
import { doNotFlush, tidy } from './tidy.ts';

export const wait = (ms = 5) => new Promise<void>((r) => { setTimeout(r, ms); });

// ---------------------------------------------------------------- the local server

await doNotFlush();
export const dataDir = mkdtempSync(path.join(os.tmpdir(), 'kzds-project-test-'));
process.env.KZDS_DATA_DIR = dataDir;
const { handleApi } = await import('../server/api.ts');
export const { EDITS_DIR, editsSettled } = await import('../server/edits.ts');
/** The part of the server that keeps the edits, by the key of a demo for which it was started again. */
const restarted = new Map<string, typeof import('../server/edits.ts')>();
const server = http.createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://x'), own = restarted.get(url.searchParams.get('key') ?? '');
  void (own && url.pathname.startsWith('/api/edits') ? own.editsRoutes(req, res, url) : handleApi(req, res));
});
await new Promise<void>((r) => { server.listen(0, '127.0.0.1', r); });
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

/** Every request of the page, and a way to answer one in the server's place: an error sentence, a
 *  whole answer, or 'gone' for none at all. */
export const net = {
  log: [] as string[],
  answer: null as ((method: string, url: string) => string | { status: number; text: string } | null) | null,
};
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = String(input), method = init?.method ?? 'GET';
  net.log.push(`${method} ${url}`);
  const said = net.answer?.(method, url) ?? null;
  if (said === 'gone') throw new TypeError('Failed to fetch');
  if (said !== null && typeof said === 'object') return new Response(said.text, { status: said.status });
  if (said !== null) return new Response(JSON.stringify({ error: said }), { status: 500 });
  return realFetch(url.startsWith('/') ? base + url : url, init);
};
export const puts = () => net.log.filter((x) => x.startsWith('PUT')).length;

let starts = 0;
/** The whole program ends and is started again, not only its page: the server knows nothing any more of what
 *  was done with this demo. */
export async function restartServer(key: string): Promise<void> {
  await (restarted.get(key)?.editsSettled ?? editsSettled)();
  restarted.set(key, await import(`../server/edits.ts?start=${++starts}`) as typeof import('../server/edits.ts'));
}

/** Every program that was started. */
const programs: ProjectT[] = [];

/** Ends the server; call it when all tests are done. */
export async function close(): Promise<void> {
  // (what a failed test left unsaved would be tried again for ever)
  net.answer = () => ({ status: 200, text: '{"older":0}' });
  for (const p of programs) await p.flush().catch(() => {});
  server.closeAllConnections();
  await new Promise((r) => { server.close(r); });
  await editsSettled();
  for (const s of restarted.values()) await s.editsSettled();
  await tidy(dataDir);
}

const fileOf = (key: string) => path.join(EDITS_DIR, `${key}.json`);
/** The record in a demo's file (null: no file). */
export function onDisk(key: string): any { // eslint-disable-line @typescript-eslint/no-explicit-any
  try { return JSON.parse(readFileSync(fileOf(key), 'utf8')); } catch { return null; }
}
export function toDisk(key: string, record: unknown): void {
  writeFileSync(fileOf(key), typeof record === 'string' ? record : JSON.stringify(record));
}
/** The records of a demo's earlier versions, the oldest name first. */
export function olderOnDisk(key: string): any[] { // eslint-disable-line @typescript-eslint/no-explicit-any
  const dir = path.join(EDITS_DIR, 'older', key);
  try { return readdirSync(dir).sort().map((f) => JSON.parse(readFileSync(path.join(dir, f), 'utf8'))); } catch { return []; }
}

// ---------------------------------------------------------------- the browser storage of 3.1 and older

/** database -> key -> record. */
export const browser = new Map<string, Map<string, unknown>>();
/** How many opens and reads fail from now on, whether opening never answers, how long every read takes (ms),
 *  and how often something was opened for writing. */
export const browserFaults = { open: 0, read: 0, silent: false, slow: 0, writes: 0 };
/** The keys of the records that were read, in order. */
export const browserReads: string[] = [];
export function inBrowser(db: string, key: string, record: unknown): void {
  if (!browser.has(db)) browser.set(db, new Map());
  browser.get(db)!.set(key, structuredClone(record));
}
interface Req { result: unknown; error: unknown; onsuccess?: () => void; onerror?: () => void; onupgradeneeded?: () => void; transaction?: { abort(): void } }
const failed = () => new DOMException('Internal error opening backing store for indexedDB.open.', 'UnknownError');
(globalThis as unknown as { indexedDB: unknown }).indexedDB = {
  databases: async () => [...browser.keys()].map((name) => ({ name, version: 1 })),
  open(name: string) {
    const req: Req = { result: null, error: null };
    if (browserFaults.silent) return req;
    setTimeout(() => {
      if (browserFaults.open > 0) { browserFaults.open--; req.error = failed(); req.onerror?.(); return; }
      if (!browser.has(name)) {
        let aborted = false;
        req.transaction = { abort: () => { aborted = true; } };
        req.onupgradeneeded?.();
        assert.ok(aborted, `the database ${name} would have been made`);
        req.error = new DOMException('aborted', 'AbortError');
        req.onerror?.();
        return;
      }
      const rows = [...browser.get(name)!];
      const after = (what: () => void): void => { if (browserFaults.slow) setTimeout(what, browserFaults.slow); else setImmediate(what); };
      const answer = (what: () => unknown): Req => {
        const r: Req = { result: null, error: null };
        after(() => {
          if (browserFaults.read > 0) { browserFaults.read--; r.error = failed(); r.onerror?.(); return; }
          r.result = what();
          r.onsuccess?.();
        });
        return r;
      };
      const read = (i: number) => { browserReads.push(rows[i][0]); return structuredClone(rows[i][1]); };
      const store = {
        getAllKeys: () => answer(() => rows.map(([key]) => key)),
        get: (key: string) => answer(() => { const i = rows.findIndex(([k]) => k === key); return i < 0 ? undefined : read(i); }),
        openCursor() {
          const cur: Req = { result: null, error: null };
          let i = 0;
          const next = () => after(() => {
            if (browserFaults.read > 0) { browserFaults.read--; cur.error = failed(); cur.onerror?.(); return; }
            cur.result = i < rows.length ? { key: rows[i][0], value: read(i), continue: () => { i++; next(); } } : null;
            cur.onsuccess?.();
          });
          next();
          return cur;
        },
      };
      req.result = {
        objectStoreNames: { contains: () => true }, close() {},
        transaction: (_: string, mode: string) => { if (mode !== 'readonly') browserFaults.writes++; return { objectStore: () => store }; },
      };
      req.onsuccess?.();
    }, 0);
    return req;
  },
};

// ---------------------------------------------------------------- the page

const g = globalThis as unknown as Record<string, unknown>;
/** The page's listeners; pagehide() is what the browser does when the page goes away. */
const listeners: Record<string, (() => void)[]> = {};
g.location = { href: base };
g.addEventListener = (ev: string, cb: () => void) => { (listeners[ev] ??= []).push(cb); };
g.requestAnimationFrame = (cb: () => void) => setTimeout(cb, 0);
g.document = { visibilityState: 'visible', addEventListener: () => {}, createElement: () => ({ width: 2, height: 2, getContext: () => ({}) }) };
export function pagehide(): void { for (const cb of listeners.pagehide?.splice(0) ?? []) cb(); }

const { Project } = await import('../src/highlights/project.ts');
export type ProjectT = InstanceType<typeof Project>;

// ---------------------------------------------------------------- a made-up demo

const teamOf = (slot: number): Team => (slot <= 5 ? 'T' : 'CT');
/** Kill times in a demo are 32 bit floats. */
export const f32 = (x: number): number => new Float32Array([x])[0];

export interface KillSpec { t: number; by: number; dies: number; hs?: boolean }
/** `recorded`: the last recorded frame, when the demo plays on after it to `end`. */
export interface DemoSpec { kills?: KillSpec[]; rounds?: number; end?: number; recorded?: number; start?: number; name?: string }

/** Two players' 2K, a wallbang without a headshot, and headshots, over three rounds of 200 seconds. */
export const KILLS: KillSpec[] = [
  { t: 220.0371, by: 1, dies: 6 }, { t: 224.13, by: 1, dies: 7 }, { t: 250.52, by: 2, dies: 8, hs: true },
  { t: 421.77, by: 7, dies: 2, hs: true }, { t: 424.01, by: 7, dies: 3 }, { t: 430.3, by: 1, dies: 8, hs: true },
  { t: 640.9, by: 3, dies: 9, hs: true }, { t: 641.4, by: 3, dies: 10 }, { t: 649.4, by: 3, dies: 6 },
];

export function timeline(spec: DemoSpec = {}): DemoTimeline {
  const rounds: RoundInfo[] = Array.from({ length: spec.rounds ?? 3 }, (_, i) => ({
    number: i + 1, liveNumber: i + 1, warmup: false, startTime: (i + 1) * 200, freezeEndTime: (i + 1) * 200 + 5, endTime: (i + 1) * 200 + 120, winner: 'T' as Team,
    reason: '#Terrorists_Win', scoreT: 0, scoreCT: 0, bombPlantTime: null,
  }));
  const end = spec.end ?? 900.1234;
  const kills = (spec.kills ?? KILLS).filter((k) => k.t <= end).map((k) => ({
    time: f32(k.t), round: Math.min(rounds.length, Math.max(1, Math.floor(k.t / 200))), killer: k.by, victim: k.dies, headshot: !!k.hs, weapon: 'ak47', teamKill: false,
    killerTeam: teamOf(k.by), victimTeam: teamOf(k.dies), killerOrigin: null, victimOrigin: null,
  } as KillEvent));
  const slots = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  const roundAt = (t: number) => rounds.findLast((r) => r.startTime <= t) ?? null;
  const alive = (slot: number, t: number) => !kills.some((k) => k.victim === slot && k.round === roundAt(t)?.number && k.time <= t);
  const playerAt = (slot: number, t: number) => ({
    slot, present: true, alive: alive(slot, t), team: teamOf(slot), origin: [slot * 100, 0, 0], viewAngles: [0, 0, 0], velocity: [0, 0, 0], ducking: false, gaitSequence: 3,
  } as unknown as PlayerState);
  return {
    info: { fileName: spec.name ?? 'match.dem', mapName: 'de_made', recorderSlot: 0, hltv: true, startTime: spec.start ?? 0, endTime: end, ...(spec.recorded ? { recordedEnd: spec.recorded } : {}), maxClients: 32 },
    players: slots.map((slot) => ({ slot, name: `p${slot}`, team: teamOf(slot) })),
    rounds, kills, shots: [], sounds: [], effects: [], chat: [], screenFades: [], bombEvents: [], resources: { models: [], sounds: [], events: [], decals: [] },
    sample: (time: number) => ({ time, frameIndex: 0, players: slots.map((s) => playerAt(s, time)), entities: [], pov: null }),
    playerAt, roundAt, teamAt: teamOf, nameAt: (slot: number) => `p${slot}`, aliveAt: (team: Team, t: number) => slots.filter((s) => teamOf(s) === team && alive(s, t)),
    fovAt: () => null,
  } as unknown as DemoTimeline;
}

/** A wall between the players of the made-up demo: a kill at 250.52 without a headshot counts only with the map. */
export const WALLBANG: DemoSpec = { kills: KILLS.map((k) => (k.t === 250.52 ? { ...k, hs: false } : k)) };
export const wall = { traceLine: (a: number[], b: number[]) => {
  const f = (x: number) => (x - a[0]) / (b[0] - a[0]);
  const hits = [f(501), f(506)].filter((x) => x > 0 && x < 1);
  const at = hits.length ? Math.min(...hits) : 1;
  return { fraction: at, endPos: [a[0] + (b[0] - a[0]) * at, a[1], a[2]], normal: null };
} } as unknown as MapModel;

/** The bytes of demo number `n` (a header and then noise). */
export function bytesOf(n: number, length = ID_BYTES + 1000): Uint8Array {
  const b = new Uint8Array(length);
  let x = n * 7919 + 1;
  for (let i = 0; i < length; i++) { x = (x * 1103515245 + 12345) & 0x7fffffff; b[i] = x >> 16; }
  b.set(new TextEncoder().encode('HLDEMO\0\0'));
  b.set([0, 0, 0, 0], 540);
  return b;
}

export interface Demo { tl: DemoTimeline; id: DemoId | null }
let demos = 0;
/** A demo of its own: nothing is saved for it yet. */
export async function newDemo(spec: DemoSpec = {}): Promise<Demo> {
  return { tl: timeline(spec), id: await demoIdOf(bytesOf(++demos)) };
}

// ---------------------------------------------------------------- a stand-in for the app

export interface OpenOptions {
  /** Its path in the demo list; without one it was dropped into the window. */
  path?: string;
  sidecar?: unknown;
  map?: MapModel | null;
}

export class FakeApp {
  timeline: DemoTimeline | null = null;
  map: MapModel | null = null;
  hud = null;
  audio = null;
  demoFile: unknown = null;
  demoId: DemoId | null = null;
  demoSidecar: unknown = null;
  viewer = { canvas: { width: 2, height: 2 }, setSize() {}, render: () => ({ origin: [0, 0, 0], angles: [0, 0, 0], fovY: 74, slot: 1, present: true }), project: () => null };
  state = {
    demoPath: null as string | null, time: 0, playing: false, speed: 1, watched: 1, camera: { mode: 'pov', slot: 1 } as CameraSpec,
    highlightPlayer: null as number | null, screen: 'clips',
  };
  frameSource: FrameSource | null = null;
  frameTime = 0;
  frameRate = 1;
  flyPreview = false;
  setViewShape(): void {}
  private cbs: Record<string, Set<() => void>> = { timeline: new Set(), state: new Set(), tick: new Set() };
  on(ev: string, cb: () => void) { this.cbs[ev].add(cb); return () => { this.cbs[ev].delete(cb); }; }
  emit(ev: string) { for (const cb of [...this.cbs[ev]]) cb(); }
  set(patch: Record<string, unknown>) { this.state = { ...this.state, ...patch }; this.emit('state'); }
  seek(t: number) {
    if (this.frameSource) this.frameTime = Math.min(this.frameSource.duration, Math.max(0, t)); else this.state = { ...this.state, time: t };
    this.emit('state');
  }
  play() { this.set({ playing: true }); }
  pause() { if (this.state.playing) this.set({ playing: false }); }
  togglePlay() { this.set({ playing: !this.state.playing }); }
  setFrameSource(src: FrameSource | null, from = 0) {
    this.frameSource = src;
    this.frameTime = src ? Math.min(src.duration, Math.max(0, from)) : 0;
    this.set({ playing: !!src });
  }
  closeDemo() {
    if (this.frameSource) this.setFrameSource(null);
    this.timeline = this.map = this.demoFile = this.demoId = null;
    this.demoSidecar = null;
    this.state = { ...this.state, demoPath: null, playing: false, time: 0, screen: 'clips' };
    this.emit('timeline');
    this.emit('state');
  }
  /** closeDemo and setDemo of src/app/app.ts; does not wait for the saved edits. */
  show(demo: Demo, o: OpenOptions = {}) {
    this.closeDemo();
    this.timeline = demo.tl;
    this.map = o.map ?? null;
    this.demoId = demo.id;
    this.demoFile = o.path === undefined ? {} : null;
    this.demoSidecar = o.sidecar ?? null;
    this.state = { ...this.state, demoPath: o.path ?? demo.tl.info.fileName, screen: 'clips' };
    this.emit('timeline');
    this.emit('state');
  }
}

export interface Program { app: FakeApp; p: ProjectT; open: (demo: Demo, o?: OpenOptions) => Promise<ProjectT> }

/** Start the program (again): a new page on the same data folder and the same browser storage. */
export function start(): Program {
  const app = new FakeApp();
  const p = new Project(app as never);
  programs.push(p);
  return {
    app, p,
    open: async (demo, o) => {
      app.show(demo, o);
      for (const t0 = Date.now(); !p.ready && Date.now() - t0 < 6000;) await wait(5);
      assert.ok(p.ready, `the demo is ready (${p.notice()?.text ?? 'no notice'})`);
      return p;
    },
  };
}

/** The program ends here: what it could not save is gone, and it does not try again. */
export function quit(p: ProjectT): void {
  const { store } = p as unknown as { store: { entries: Map<string, { timer: ReturnType<typeof setTimeout> | null }>; start: () => void; save: () => boolean } };
  store.start = () => {};
  store.save = () => false;
  for (const e of store.entries.values()) if (e.timer) clearTimeout(e.timer);
  store.entries.clear();
}

/** Save, start again and open the demo: what a user finds the next day. */
export async function nextDay(p: ProjectT, demo: Demo, o?: OpenOptions): Promise<Program> {
  await p.flush();
  const again = start();
  await again.open(demo, o);
  return again;
}

/** Everything the project holds of the edits, to compare one with another field by field. (As JSON,
 *  which has no negative zero; the order of what was thrown away means nothing.) */
export function edits(p: ProjectT) {
  const d = (p as unknown as { demo: Record<string, unknown> }).demo;
  const discarded = [...d.discarded as string[]].sort();
  return JSON.parse(JSON.stringify({ clips: d.all, discarded, movie: d.movie, waiting: d.drafts, sidecar: d.sidecar, convertedFrom: d.convertedFrom, unread: d.unread })) as {
    clips: Highlight[]; discarded: string[]; movie: ReturnType<ProjectT['movie']>; waiting: Record<string, unknown>; sidecar?: unknown; convertedFrom?: unknown; unread?: unknown;
  };
}

/** Go to the Edit screen with the movie paused. */
export async function editScreen(x: Pick<Program, 'app'>): Promise<void> {
  x.app.set({ screen: 'edit' });
  x.app.pause();
  await wait();
}

// ---------------------------------------------------------------- 3.1 on the same PC

const xray = (id: string, from: number, to: number): HighlightEffect => ({ id, type: 'xray', start: from, end: to, strength: 1, look: 'steady' });

/** A record as 3.1 saves it. */
export type Record31 = Pick<SavedProject, 'fileName' | 'endTime' | 'trims' | 'manual' | 'discarded' | 'movie' | 'drafts' | 'convertedFrom'> & { version: 6 };

/** One with the first `n` clips of the made-up demo in the movie, each with an effect. */
export function v6(demo: Demo, n: number, over: object = {}): Record31 {
  const at = [[A, 217.0371, 226.1301], [B, 247.52, 252.52], [C, 418.77, 426.01], [D, 427.3, 432.3]] as const;
  return {
    version: 6, fileName: demo.tl.info.fileName, endTime: demo.tl.info.endTime, trims: {}, manual: [], discarded: [], drafts: {},
    movie: { items: at.slice(0, n).map(([clipId, from, to], i) => ({ id: `it-${i + 1}`, clipId, start: from, end: to, effects: [xray(`x${i}`, from + 1, from + 2)], transitionIn: 'cut' })), markers: [] }, ...over,
  };
}

/**
 * A day in 3.1. It takes the record that lies under the place the demo is opened from, or converts the one of 1.x,
 * and puts it on the clips it finds: what is on others is dropped and ranges are rounded. `work` is what the person
 * does. It is saved when something was changed, and by itself when an older version had made it; one with nothing in
 * it is deleted. A record of another demo at that place is replaced. (Compared with the code of 3.1.0 on random edits.)
 */
export function dayIn31(demo: Demo, o: OpenOptions, work: (r: Record31, clips: Highlight[]) => void = () => {}): void {
  const { fileName, startTime: min, endTime, recordedEnd: max = endTime } = demo.tl.info, key = o.path ?? fileName;
  const clips = asFoundBefore(detectHighlights(demo.tl, o.map)), found = new Set(clips.map((h) => h.id));
  const round = (x: number) => Math.round(x * 1000) / 1000;
  const of = <T>(db: string): T | null => {
    const r = browser.get(db)?.get(key) as { fileName: string; endTime: number } | undefined;
    return r && r.fileName === fileName && Math.abs(r.endTime - max) <= 0.5 ? structuredClone(r) as T : null;
  };
  const read = (p: SavedProject): Record31 => {
    const ids = new Set([...found, ...p.manual.map((h) => h.id)]);
    const piece = <T extends { start: number; end: number }>(x: T): T => ({ ...x, start: round(Math.max(min, x.start)), end: round(Math.min(max, x.end)) });
    const items = p.movie.items.filter((it) => ids.has(it.clipId)).map(piece), on = new Set(items.map((it) => it.clipId));
    return {
      version: 6, fileName, endTime: max, trims: Object.fromEntries(Object.entries(p.trims).filter(([id]) => found.has(id)).map(([id, t]) => [id, piece(t)])),
      manual: p.manual.map(piece), discarded: p.discarded.filter((id) => ids.has(id)),
      movie: { items, markers: p.movie.markers.filter((m) => items.some((it) => it.id === m.itemId)) },
      drafts: Object.fromEntries(Object.entries(p.drafts).filter(([id]) => ids.has(id) && !on.has(id)).map(([id, list]) => [id, list.map(piece)])),
      ...(p.convertedFrom ? { convertedFrom: 1 as const } : {}),
    };
  };
  const saved = of<{ version: number }>('kzds-projects'), first = saved ? null : of<OldSavedHighlights>('kzds-highlights');
  let r = read(checkProject(saved ?? v6(demo, 0))!);
  if (first) {
    const known = (id: string) => found.has(id) || first.manual.some((m) => m.id === id);
    r = read(convertOldRecord({ ...first, edits: Object.fromEntries(Object.entries(first.edits).filter(([id]) => known(id))), checked: first.checked.filter(known) }, clips, min, max));
    // (3.1 found the very range that 1.x had saved, to the last digit: that is no trim)
    for (const h of clips) if (r.trims[h.id]?.start === h.autoStart && r.trims[h.id].end === h.autoEnd) delete r.trims[h.id];
  }
  const before = JSON.stringify(r);
  work(r, clips);
  if (JSON.stringify(r) === before && !first && !(saved && saved.version < 6)) return;
  const nothing = !Object.keys(r.trims).length && !r.manual.length && !r.discarded.length && !r.movie.items.length && !Object.keys(r.drafts).length;
  if (nothing && !r.convertedFrom) browser.get('kzds-projects')?.delete(key); else inBrowser('kzds-projects', key, r);
}

let made31 = 0;
/** What a person does in 3.1: put a clip in the movie, take one off, add one of his own. */
export const in31 = {
  add: (id: string) => (r: Record31, clips: Highlight[]): void => {
    const { kills } = clips.find((x) => x.id === id)!;
    // (the range of a clip was not rounded there until the demo was opened again)
    r.movie.items.push({ id: `it-31-${++made31}`, clipId: id, start: kills[0].time - 3, end: kills.at(-1)!.time + 2, effects: [], transitionIn: 'cut' });
  },
  takeOff: (id: string) => (r: Record31): void => {
    r.movie.items = r.movie.items.filter((it) => it.clipId !== id);
    r.movie.markers = r.movie.markers.filter((m) => r.movie.items.some((it) => it.id === m.itemId));
  },
  own: (from: number, to: number) => (r: Record31): void => {
    const id = `manual:31-${++made31}`;
    r.manual.push({ id, kind: 'manual', badges: ['Manual'], slot: 1, playerName: 'p1', round: 1, liveRound: 1, kills: [], autoStart: from, autoEnd: to, start: from, end: to, coverage: 1 });
    r.movie.items.push({ id: `it-31-${made31}`, clipId: id, start: from, end: to, effects: [], transitionIn: 'cut' });
  },
};

/** The clips the search finds in the made-up demo. */
export const A = 'auto:1:1:multi:220.04', B = 'auto:2:1:special:250.52', C = 'auto:7:2:multi:421.77', D = 'auto:1:2:special:430.30', E = 'auto:3:3:multi:640.90';
