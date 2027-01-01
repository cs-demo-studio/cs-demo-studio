// The project on a made-up demo with saved edits in memory: nothing is read from or written to a disk or a server.
import assert from 'node:assert/strict';
import type { CameraSpec, FrameSource, MapModel } from '../src/contract/modules.ts';
import type { DemoTimeline, KillEvent, PlayerState, RoundInfo, Team } from '../src/contract/types.ts';
import type { DemoId } from '../src/core/demoid.ts';
import type { EditsApi } from '../src/highlights/editsapi.ts';
import { EditsStore } from '../src/highlights/store.ts';
const g = globalThis as unknown as Record<string, unknown>;
g.addEventListener = () => {};
g.requestAnimationFrame = (cb: () => void) => setTimeout(cb, 0);
g.document = { visibilityState: 'visible', addEventListener: () => {}, createElement: () => ({ width: 2, height: 2, getContext: () => ({}) }) };
const { Project } = await import('../src/highlights/project.ts');
export type ProjectT = InstanceType<typeof Project>;
export const wait = (ms = 5) => new Promise<void>((r) => { setTimeout(r, ms); });
export interface Demo { tl: DemoTimeline; id: DemoId | null }
export interface OpenOptions { path?: string; sidecar?: unknown; map?: MapModel | null }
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


/** What is saved, by demo. */
export const disk = new Map<string, unknown>();
const api: EditsApi = {
  load: async (key) => (disk.has(key) ? { state: 'found', record: structuredClone(disk.get(key)), older: 0 } : { state: 'none' }),
  save: async (key, r) => { disk.set(key, JSON.parse(r.body)); return 0; }, sendLast: () => {}, addOlder: async () => 0, listOlder: async () => [],
  oneOlder: async () => { throw new Error('none'); }, shortKeys: async () => [],
};
export async function open(tl: DemoTimeline, sidecar?: unknown): Promise<{ app: FakeApp; p: ProjectT }> {
  const app = new FakeApp(), p = new Project(app as never, new EditsStore(api));
  app.show({ tl, id: null }, { path: 'match.dem', sidecar });
  for (let i = 0; !p.ready && i < 1000; i++) await wait(5);
  assert.ok(p.ready);
  return { app, p };
}
