// A made-up match as the program sees it once a demo is open: rounds, kills, shots and the bomb, for the tests of what is
// worked out from them (clips, buildups, graphics). No demo file is read.
import type { BombEvent, DemoTimeline, EffectEvent, KillEvent, PlayerState, RoundInfo, ShotEvent, Team } from '../src/contract/types.ts';

// Slots 1..5 are T, 6..10 CT. Everyone is alive from the round start until a kill names him.
export const teamOf = (slot: number): Team => (slot <= 5 ? 'T' : 'CT');

export function round(over: Partial<RoundInfo> & { number: number }): RoundInfo {
  const start = over.startTime ?? over.number * 200;
  return {
    liveNumber: over.number, warmup: false, startTime: start, freezeEndTime: start + 5, endTime: start + 120,
    winner: 'T', reason: '#Terrorists_Win', scoreT: 0, scoreCT: 0, bombPlantTime: null, ...over,
  };
}

export function kill(time: number, killer: number, victim: number, over: Partial<KillEvent> = {}): KillEvent {
  return {
    time, round: 0, killer, victim, headshot: false, weapon: 'ak47', teamKill: false,
    killerTeam: teamOf(killer), victimTeam: teamOf(victim), killerOrigin: null, victimOrigin: null, ...over,
  };
}

export interface Fake {
  rounds: RoundInfo[];
  kills: KillEvent[];
  shots?: ShotEvent[];
  effects?: EffectEvent[];
  bomb?: BombEvent[];
  endTime?: number;
  /** Per player state overrides (origin, ducking, gait, ...). */
  state?: (slot: number, t: number) => Partial<PlayerState> | null;
  fovAt?: (slot: number, t: number) => number | null;
  healthAt?: (slot: number, t: number) => number | null;
  clockAt?: DemoTimeline['roundClockAt'];
}

export function fakeTimeline(f: Fake): DemoTimeline {
  // fill in each kill's round from the round times
  for (const k of f.kills) {
    if (!k.round) k.round = f.rounds.find((r) => k.time >= r.startTime && k.time < r.startTime + 200)?.number ?? 0;
  }
  const roundAt = (t: number) => {
    let cur: RoundInfo | null = null;
    for (const r of f.rounds) if (r.startTime <= t) cur = r;
    return cur;
  };
  const alive = (slot: number, t: number) => {
    const r = roundAt(t);
    if (!r) return false;
    return !f.kills.some((k) => k.victim === slot && k.round === r.number && k.time <= t);
  };
  const slots = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  const playerAt = (slot: number, t: number): PlayerState => ({
    slot, present: true, alive: alive(slot, t), team: teamOf(slot), origin: [slot * 100, 0, 0], viewAngles: [0, 0, 0],
    velocity: [0, 0, 0], ducking: false, distance: 0, modelIndex: 0, model: '', sequence: 0, gaitSequence: 3, frame: 0,
    frameRate: 1, animTime: 0, blending: [0, 0], controller: [0, 0, 0, 0], weaponModel: null, weapon: null, effects: 0,
    renderMode: 0, renderAmt: 0, renderFx: 0, skin: 0, body: 0, health: null, armor: null, money: null, hasBomb: false,
    hasDefuser: false, ...(f.state?.(slot, t) ?? {}),
  });
  const tl = {
    info: {
      fileName: 'fake.dem', mapName: 'de_fake', gameDir: 'cstrike', demoProtocol: 5, netProtocol: 48, serverName: '',
      maxClients: 32, recorderSlot: 0, hltv: true, startTime: 0, endTime: f.endTime ?? 2000, frameCount: 0, skyName: '',
    },
    players: slots.map((slot) => ({
      slot, userId: slot, name: `p${slot}`, steamId: null, team: teamOf(slot), isRecorder: false, isBot: false, model: '',
      names: [{ time: 0, name: `p${slot}` }], teams: [{ time: 0, team: teamOf(slot) }], coverage: 1,
    })),
    rounds: f.rounds,
    kills: f.kills,
    shots: f.shots ?? [],
    sounds: [],
    effects: f.effects ?? [],
    chat: [],
    screenFades: [],
    bombEvents: f.bomb ?? [],
    resources: { models: [], sounds: [], events: [], decals: [] },
    sample: (time: number) => ({ time, frameIndex: 0, players: slots.map((s) => playerAt(s, time)), entities: [], pov: null }),
    playerAt,
    roundAt,
    roundClockAt: f.clockAt ?? (() => ({ round: null, phase: 'none' as const, secondsLeft: 0 })),
    teamAt: (slot: number) => teamOf(slot),
    nameAt: (slot: number) => `p${slot}`,
    aliveAt: (team: Team, t: number) => slots.filter((s) => teamOf(s) === team && alive(s, t)),
    recorderHudAt: () => null,
    healthAt: f.healthAt ?? (() => null),
    fovAt: f.fovAt ?? (() => null),
  };
  return tl as DemoTimeline;
}
