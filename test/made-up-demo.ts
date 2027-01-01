// A made-up Counter-Strike 1.6 demo, built in memory with the program's own writers, so that the tests
// can open a demo on any PC. It is laid out like the ones the game and HLTV proxies write: a loading
// segment, a full update, then deltas. Nothing in it comes from a real match, and the same options give
// the same bytes.
//   const demo = makeDemo({ hltv: true });    demo.bytes, and what the program must read out of them
//   node test/made-up-demo.ts <file.dem> [--hltv] [--map <name>]    writes the default match and prints
//                                             as JSON how much of it the window must show
import type { Vec3 } from '../src/contract/types.ts';
import { MsgWriter } from '../src/demo/bitwriter.ts';
import { DeltaDesc, DT_ANGLE, DT_FLOAT, DT_INTEGER, DT_SHORT, DT_SIGNED, DT_TIMEWINDOW_8, type DeltaField } from '../src/demo/delta.ts';
import * as P from '../src/demo/protocol.ts';

export type Side = 'T' | 'CT';

export interface MadeUpKill {
  /** Demo time in seconds. */
  time: number;
  /** Player numbers, from 1. Killer 0 is the world (a fall). */
  killer: number;
  victim: number;
  headshot?: boolean;
  /** The name in the kill message: "ak47" (the default), "knife", "grenade", "world" ... */
  weapon?: string;
}

/** A planted bomb. It goes off BOMB_SECONDS later, unless it is defused (at the time `defused`) or the
 *  round is won before that. */
export interface MadeUpPlant { time: number; slot: number; defused?: number }

export interface MadeUpOptions {
  map?: string;
  /** Recorded by an HLTV proxy. Otherwise a player recorded it himself. */
  hltv?: boolean;
  /** The number of that player: 4, or the last one when there are fewer. */
  recorder?: number;
  /** Length in seconds. The rounds share it evenly. */
  seconds?: number;
  rounds?: number;
  /** Rounds (from 1) that nobody wins: the game is restarted in them, as before a match begins, and
   *  every score is 0 again. */
  restarts?: number[];
  /** From this round on everybody plays for the other side. When the game is restarted in it, the
   *  score of the teams goes on afterwards, as match plugins do it at half time. */
  swap?: number;
  /** Frames a second. */
  fps?: number;
  /** One name per player, 31 bytes at most as in the game. The first half are the Terrorists. */
  players?: string[];
  kills?: MadeUpKill[];
  plants?: MadeUpPlant[];
  /** Somebody is hit and has so much health left (only a proxy is told that of everybody). */
  hits?: { time: number; slot: number; health: number }[];
  /** The server hides everybody's health from the proxy, as some do: it is only in the game's own message about a hit. */
  hideHealth?: boolean;
}

export interface MadeUpRound {
  start: number;
  freezeEnd: number;
  /** When it was decided, or the game was restarted. */
  end: number;
  /** Null when the game was restarted in it. */
  winner: Side | null;
  reason: string;
  plant: MadeUpPlant | null;
  /** The score of the teams when it starts and after it. */
  before: Record<Side, number>;
  score: Record<Side, number>;
}

export interface MadeUpDemo {
  bytes: Uint8Array;
  server: string;
  /** With the side each one starts on. */
  players: { slot: number; name: string; team: Side }[];
  rounds: MadeUpRound[];
  kills: Required<MadeUpKill>[];
  /** Where a player is at a demo time: the middle of his body, 36 units over the floor. */
  placeOf(slot: number, time: number): Vec3;
}

/** How much of the default match the program must show. */
export const DEFAULT_SHOWS = { players: 10, rounds: 4, clips: 5 };

const NAMES = [
  'Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo',
  'Foxtrot', 'Golf with a name of 31 letters.', 'Hotel', 'India', 'Juliett',
];

// Four rounds of 30 seconds, players 1 to 5 against 6 to 10. The clips in it: player 1's three kills in
// the first round, player 7 alone against two in the second, player 4's headshot in the third. Nobody
// else has two kills within 12 seconds or a headshot.
const KILLS: MadeUpKill[] = [
  { time: 8, killer: 1, victim: 6, headshot: true },
  { time: 10.5, killer: 8, victim: 3, weapon: 'm4a1' },
  { time: 12, killer: 1, victim: 7 },
  { time: 15, killer: 1, victim: 8, headshot: true },
  { time: 18, killer: 2, victim: 9 },
  { time: 21, killer: 4, victim: 10 },

  { time: 36, killer: 2, victim: 6 },
  { time: 38, killer: 8, victim: 3, weapon: 'm4a1' },
  { time: 40, killer: 5, victim: 8 },
  { time: 42, killer: 9, victim: 4, weapon: 'usp' },
  { time: 44, killer: 1, victim: 9 },
  { time: 46, killer: 10, victim: 1, weapon: 'm4a1' },
  { time: 49, killer: 2, victim: 10 },
  { time: 52, killer: 7, victim: 5, weapon: 'm4a1' },
  { time: 55, killer: 7, victim: 2, weapon: 'm4a1' },

  { time: 68, killer: 4, victim: 9, headshot: true, weapon: 'deagle' },
  { time: 75, killer: 6, victim: 2, weapon: 'usp' },
  { time: 80, killer: 5, victim: 6 },

  { time: 96, killer: 3, victim: 7, weapon: 'grenade' },
  { time: 99, killer: 10, victim: 5, weapon: 'knife' },
  { time: 102, killer: 9, victim: 1, weapon: 'usp' },
  { time: 105, killer: 6, victim: 2, weapon: 'm4a1' },
  { time: 107, killer: 8, victim: 4, weapon: 'm4a1' },
  { time: 111.5, killer: 10, victim: 3, weapon: 'm4a1' },
];
const PLANTS: MadeUpPlant[] = [{ time: 70, slot: 2 }];

const FREEZE_SECONDS = 3;
const BOMB_SECONDS = 14;
/** From the end of a round to the next one, at least. */
const PAUSE_SECONDS = 5;
/** A restart of the game is announced this long before. */
const RESTART_SECONDS = 3;
/** How long a round lasts by the server's clock. */
const ROUND_SECONDS = 105;
/** The server's clock at the start of the demo. */
const SERVER_START = 1000;
const MAX_CLIENTS = 32;
/** An HLTV proxy takes the last player number. */
const PROXY = MAX_CLIENTS;
/** Number of the planted bomb among the entities. */
const BOMB_ENTITY = 40;
/** How many frames back the deltas of a frame point. A proxy sits next to the server, a player's game
 *  first has to tell the server what it got. */
const BACK_PROXY = 1, BACK_PLAYER = 8;

/** Open ground of de_dust2 (bomb site B): room for both teams, and a clear line between all of them. */
const GROUND: Vec3 = [-1728, 2080, 0];

interface Weapon { file: string; id: number; sequence: number; menu: [number, number]; clip: number; ammo: number }
/** By the name in the kill message: file name, weapon number, aiming animation, place in the weapon
 *  menu, rounds in the clip and ammo type (-1 = none). */
const WEAPONS: Record<string, Weapon> = {
  ak47: { file: 'ak47', id: 28, sequence: 80, menu: [0, 1], clip: 30, ammo: 2 },
  m4a1: { file: 'm4a1', id: 22, sequence: 33, menu: [0, 6], clip: 30, ammo: 4 },
  deagle: { file: 'deagle', id: 26, sequence: 19, menu: [1, 1], clip: 7, ammo: 8 },
  usp: { file: 'usp', id: 16, sequence: 19, menu: [1, 4], clip: 12, ammo: 6 },
  knife: { file: 'knife', id: 29, sequence: 75, menu: [2, 1], clip: -1, ammo: -1 },
  grenade: { file: 'hegrenade', id: 4, sequence: 27, menu: [3, 1], clip: -1, ammo: 12 },
};
const GUN: Record<Side, Weapon> = { T: WEAPONS.ak47, CT: WEAPONS.m4a1 };
const PLAYER_MODELS: Record<Side, string[]> = { T: ['leet', 'terror', 'arctic', 'guerilla'], CT: ['gign', 'urban', 'gsg9', 'sas'] };
/** Animations every player model has: standing, running, dying, dying of a headshot. */
const STAND = 1, RUN = 4, DIE = 101, DIE_HEAD = 104;
/** What every shot carries: the bullet's spread, and 1.5 degrees of kick. */
const SPREAD = [0.02, -0.01], KICK = 150;

// ------------------------------------------------------------------ the match

/** Everything that happens, before a byte is written. All times are times of the demo's frames. */
function planMatch(o: MadeUpOptions) {
  const { hltv = false, map = 'de_dust2', fps = 30, seconds = 120, rounds: count = 4, players: names = NAMES, restarts = [], swap = Infinity } = o;
  const frames = Math.round(seconds * fps), each = seconds / count;
  const timeOf = (frame: number): number => Math.fround(frame / fps);
  const snap = (t: number): number => timeOf(Math.round(t * fps));
  if (each < FREEZE_SECONDS + PAUSE_SECONDS + 1) throw new Error(`rounds of ${each} seconds are too short`);
  if (names.length < 2 || names.length >= MAX_CLIENTS) throw new Error(`${names.length} players`);
  for (const n of names) if (bytesOf(n).length > 31) throw new Error(`the game has room for 31 bytes of a name: ${n}`);
  for (const n of restarts) if (!(n >= 1 && n < count)) throw new Error(`no round follows a restart in round ${n}`);
  if (o.swap !== undefined && !(swap > 1 && swap <= count)) throw new Error(`the sides cannot change in round ${swap}`);

  const players = names.map((name, i) => ({ slot: i + 1, name, team: (i < names.length / 2 ? 'T' : 'CT') as Side }));
  /** The one who records: a player, or the proxy. */
  const recorder = hltv ? PROXY : o.recorder ?? Math.min(4, names.length);
  if (!hltv && !players[recorder - 1]) throw new Error(`no player ${recorder} to record`);
  /** The side of a player in round n (from 0). */
  const sideIn = (slot: number, n: number): Side => (n + 1 < swap ? players[slot - 1].team : players[slot - 1].team === 'T' ? 'CT' : 'T');
  const inTime = <E extends { time: number }>(list: E[]): E[] => list
    .filter((e) => Math.round(e.time * fps) < frames).map((e) => ({ ...e, time: snap(e.time) })).sort((a, b) => a.time - b.time);
  const isDefault = !o.kills && names.length === NAMES.length;
  const kills = inTime(o.kills ?? (isDefault ? KILLS : [])).map((k) => ({ headshot: false, weapon: 'ak47', ...k }));
  const plants = inTime(o.plants ?? (isDefault ? PLANTS : [])).map((p) => ({ ...p, ...(p.defused === undefined ? {} : { defused: snap(p.defused) }) }));
  const hits = inTime(o.hits ?? []), hideHealth = !!o.hideHealth;
  for (const k of kills) if (!players[k.victim - 1] || (k.killer && !players[k.killer - 1])) throw new Error(`no such player in the kill at ${k.time}`);

  const rounds: MadeUpRound[] = [];
  /** Per round: when each player died. */
  const deaths: Map<number, number>[] = [];
  let score: Record<Side, number> = { T: 0, CT: 0 };
  for (let n = 0; n < count; n++) {
    const start = snap(n * each), freezeEnd = snap(n * each + FREEZE_SECONDS), next = n + 1 < count ? snap((n + 1) * each) : Infinity;
    const plant = plants.find((p) => p.time >= start && p.time < next) ?? null, restarted = restarts.includes(n + 1);
    // the time runs out or the bomb goes off, unless it is defused or a team is dead before
    let end = snap((n + 1) * each - PAUSE_SECONDS), winner: Side | null = 'CT', reason = '#Target_Saved';
    if (plant) {
      const goesOff = snap(plant.time + BOMB_SECONDS), { defused = Infinity } = plant;
      if (Math.min(goesOff, defused) > end) throw new Error(`the bomb of ${plant.time} cannot go off in its round`);
      if (defused <= plant.time) throw new Error(`the bomb of ${plant.time} is defused before it is planted`);
      if (defused < goesOff) { end = defused; reason = '#Bomb_Defused'; } else { end = goesOff; winner = 'T'; reason = '#Target_Bombed'; }
    }
    const died = new Map<number, number>();
    let won = !!plant;
    for (const k of kills) {
      if (k.time < start || k.time >= next) continue;
      if (k.time < freezeEnd) throw new Error(`nobody dies in the freeze time, as at ${k.time}`);
      if (died.has(k.victim)) throw new Error(`player ${k.victim} is dead already at ${k.time}`);
      died.set(k.victim, k.time);
      const side = sideIn(k.victim, n);
      if (k.time > end || players.some((p) => sideIn(p.slot, n) === side && !died.has(p.slot))) continue;
      won = true;
      // a planted bomb still goes off when all Terrorists are dead
      if (side === 'CT') { end = k.time; winner = 'T'; reason = '#Terrorists_Win'; }
      else if (!plant || k.time < plant.time) { end = k.time; winner = 'CT'; reason = '#CTs_Win'; }
    }
    if (restarted) {
      if (won) throw new Error(`round ${n + 1} is won before the game is restarted`);
      end = Math.min(next, snap(next - RESTART_SECONDS) + RESTART_SECONDS); winner = null; reason = '#Game_will_restart_in';
    }
    if (n + 1 === swap) score = { T: score.CT, CT: score.T };
    const before = score;
    if (winner) score = { ...score, [winner]: score[winner] + 1 };
    rounds.push({ start, freezeEnd, end, winner, reason, plant, before, score });
    deaths.push(died);
    if (restarted && n + 1 !== swap) score = { T: 0, CT: 0 };
  }

  const numberAt = (time: number): number => { let n = 0; while (n + 1 < count && rounds[n + 1].start <= time) n++; return n; };
  const roundAt = (time: number): MadeUpRound => rounds[numberAt(time)];
  const teamOf = (slot: number, time: number): Side => sideIn(slot, numberAt(time));
  /** The game was restarted right before the round of this moment. */
  const isRestarted = (time: number): boolean => restarts.includes(numberAt(time));
  /** The last restart before this moment: kills and money are counted from there. */
  const gameStart = (time: number): number => { let n = numberAt(time); while (n && !restarts.includes(n)) n--; return rounds[n].start; };
  const diedAt = (slot: number, time: number): number => deaths[numberAt(time)].get(slot) ?? Infinity;
  /** The kill a player makes next in this round. */
  const nextKill = (slot: number, time: number) => kills.find((k) => k.killer === slot && k.time >= time && numberAt(k.time) === numberAt(time));

  /** On the start line until the freeze time is over, then a run towards the others and small circles.
   *  The dead lie where they fell. */
  const placeOf = (slot: number, time: number): Vec3 => {
    const moved = Math.max(0, Math.min(time, diedAt(slot, time)) - roundAt(time).freezeEnd);
    const out = Math.min(1, moved / 1.5), angle = moved * 2 + slot, side = teamOf(slot, time) === 'T' ? -1 : 1;
    const mates = players.filter((p) => teamOf(p.slot, time) === teamOf(slot, time)), last = mates.length - 1;
    const lane = (slot - mates[0].slot - last / 2) * (320 / Math.max(4, last));
    return [
      GROUND[0] + side * (310 - 160 * out) + 40 * out * Math.cos(angle),
      GROUND[1] + lane + 40 * out * Math.sin(angle),
      GROUND[2] + 36,
    ];
  };
  /** He looks at the player he kills next, else straight ahead. */
  const yawOf = (slot: number, time: number): number => {
    const t = Math.min(time, diedAt(slot, time)), k = nextKill(slot, t);
    if (!k || k.victim === slot) return teamOf(slot, time) === 'T' ? 0 : 180;
    const from = placeOf(slot, t), to = placeOf(k.victim, t);
    return (Math.atan2(to[1] - from[1], to[0] - from[0]) * 180) / Math.PI;
  };
  /** In his hands: what he kills with next, else his team's rifle. */
  const weaponOf = (slot: number, time: number): Weapon => WEAPONS[nextKill(slot, time)?.weapon ?? ''] ?? GUN[teamOf(slot, time)];
  /** Whom the recording player watches: 0 while he lives, then a team mate, then anybody. */
  const watchedAt = (time: number): number => {
    if (time < diedAt(recorder, time)) return 0;
    const living = players.filter((p) => time < diedAt(p.slot, time));
    return (living.find((p) => teamOf(p.slot, time) === teamOf(recorder, time)) ?? living[0] ?? players[recorder - 1]).slot;
  };
  const modelOf = (slot: number, time: number): string => PLAYER_MODELS[teamOf(slot, time)][slot % 4];

  const models = [
    `maps/${map}.bsp`, ...[...PLAYER_MODELS.T, ...PLAYER_MODELS.CT].map((n) => `models/player/${n}/${n}.mdl`),
    ...Object.values(WEAPONS).flatMap((w) => [`models/p_${w.file}.mdl`, `models/v_${w.file}.mdl`]),
    'models/w_c4.mdl', 'sprites/bloodspray.spr', 'sprites/blood.spr', 'sprites/zerogxplode.spr',
  ];
  return {
    hltv, recorder, map, server: 'Made-up server', models, fps, frames, timeOf, players, rounds, kills, teamOf, roundAt, isRestarted, gameStart, diedAt,
    placeOf, yawOf, weaponOf, watchedAt, modelOf, hits, hideHealth,
  };
}
type Match = ReturnType<typeof planMatch>;

// ------------------------------------------------------------------ files, messages, descriptions

const SOUNDS = ['player/die1.wav'];
const EVENTS = Object.values(WEAPONS).map((w) => `events/${w.file}.sc`);
/** The number of a file in the server's list (from 1). */
function fileNumber(list: string[], file: string): number {
  if (!list.includes(file)) throw new Error(`${file} is not in the list`);
  return list.indexOf(file) + 1;
}

/** The game's own messages: how many bytes follow, 255 = a byte with the length comes first. */
const MESSAGES = {
  ServerName: 255, TeamInfo: 255, ScoreInfo: 9, ScoreAttrib: 2, TeamScore: 255, DeathMsg: 255, TextMsg: 255, SendAudio: 255, SayText: 255,
  RoundTime: 2, ShowTimer: 0, BombDrop: 7, BombPickup: 0,
  ResetHUD: 0, Health: 1, Battery: 2, Money: 5, WeaponList: 255, CurWeapon: 3, AmmoX: 2, SpecHealth2: 2,   // to a player only
  HLTV: 2, HealthInfo: 5,                                                                                  // to a proxy only
};
type Message = keyof typeof MESSAGES;
const MESSAGE_NAMES = Object.keys(MESSAGES) as Message[];
/** Message numbers from here on are the game's own. */
const FIRST_MESSAGE = 64;

const fieldOf = (type: number, signed = false) => (name: string, bits: number, pre = 1): DeltaField => ({ name, type, signed, bits, pre, post: 1, offset: 0, size: 1 });
const float = fieldOf(DT_FLOAT, true), ufloat = fieldOf(DT_FLOAT), int = fieldOf(DT_INTEGER, true), uint = fieldOf(DT_INTEGER);
const short = fieldOf(DT_SHORT), angle = fieldOf(DT_ANGLE), stamp = fieldOf(DT_TIMEWINDOW_8);
/** The fields the program reads, with the sizes of the game's delta.lst. */
const PLAYER = new DeltaDesc('entity_state_player_t', [
  stamp('animtime', 8), ufloat('frame', 8), float('origin[0]', 18, 32), angle('angles[0]', 16), angle('angles[1]', 16), float('origin[1]', 18, 32),
  float('origin[2]', 18, 32), uint('gaitsequence', 8), uint('sequence', 8), uint('modelindex', 10), short('solid', 3), uint('weaponmodel', 10), float('framerate', 8, 16), uint('body', 8),
]);
const ENTITY = new DeltaDesc('entity_state_t', [
  stamp('animtime', 8), float('origin[0]', 16, 8), angle('angles[1]', 16), float('origin[1]', 16, 8), float('origin[2]', 16, 8), uint('sequence', 8), uint('modelindex', 10),
]);
const CLIENT = new DeltaDesc('clientdata_t', [
  float('origin[0]', 21, 128), float('origin[1]', 21, 128), float('origin[2]', 21, 128), uint('m_iId', 5), float('health', 10), uint('viewmodel', 10),
  uint('weapons', 32), ufloat('fov', 8), uint('iuser1', 3), uint('iuser2', 6),
]);
const WEAPON = new DeltaDesc('weapon_data_t', [int('m_iClip', 10), uint('m_iId', 5)]);
const EVENT = new DeltaDesc('event_t', [uint('entindex', 11), float('fparam1', 20, 100), float('fparam2', 20, 100), int('iparam1', 18), int('iparam2', 18)]);

function record(d: DeltaDesc, values: Record<string, number>): Float64Array {
  const r = d.record();
  for (const [name, v] of Object.entries(values)) {
    if (!d.has(name)) throw new Error(`${d.name} has no field ${name}`);
    r[d.index(name)] = v;
  }
  return r;
}
/** DeltaDesc.encode, for values that must fit. */
function encode(w: MsgWriter, d: DeltaDesc, rec: Float64Array, base: Float64Array | null, server: number): void {
  if (d.encode(w, rec, base, server)) throw new Error(`a value does not fit into ${d.name}`);
}
const same = (a: Float64Array, b: Float64Array | undefined): boolean => !!b && a.every((v, i) => v === b[i]);

const encoder = new TextEncoder();
function bytesOf(s: string): Uint8Array { return encoder.encode(s); }
/** n bytes that start with s. */
function padded(n: number, s = ''): Uint8Array { const b = new Uint8Array(n); b.set(bytesOf(s)); return b; }
function text(w: MsgWriter, s: string): void { w.bytes(bytesOf(s)); w.u8(0); }
function place(w: MsgWriter, at: Vec3): void { for (const v of at) w.u16(Math.round(v * 8)); }

function message(w: MsgWriter, name: Message, fill?: (body: MsgWriter) => void): void {
  const body = new MsgWriter();
  fill?.(body);
  const size = MESSAGES[name];
  if (size !== 255 && body.length !== size) throw new Error(`${name} takes ${size} bytes, not ${body.length}`);
  w.u8(FIRST_MESSAGE + MESSAGE_NAMES.indexOf(name));
  if (size === 255) w.u8(body.length);
  w.bytes(body.finish());
}

// ------------------------------------------------------------------ what comes while the map loads

/** What a player is before anything else is known of him. */
const BASELINE = record(PLAYER, { framerate: 1, sequence: STAND, solid: 3 });

/** Name and model of a player. */
function writeInfo(w: MsgWriter, slot: number, info: string): void { w.u8(13); w.u8(slot - 1); w.i32(100 + slot); text(w, info); w.bytes(padded(16)); }
function writePlayer(w: MsgWriter, match: Match, slot: number, time: number): void {
  writeInfo(w, slot, `\\name\\${match.players[slot - 1].name}\\model\\${match.modelOf(slot, time)}`);
}

function writeLoading(w: MsgWriter, match: Match): void {
  const { hltv, map, players, models } = match;
  w.u8(11);   // serverinfo
  w.i32(48); w.i32(1); w.i32(0); w.bytes(padded(16));
  w.u8(MAX_CLIENTS); w.u8(match.recorder - 1); w.u8(1);
  text(w, 'cstrike'); text(w, hltv ? 'HLTV' : match.server); text(w, `maps/${map}.bsp`); text(w, ''); w.u8(0);
  if (hltv) { w.u8(50); w.u8(0); }   // hltv: a proxy records

  for (const d of [PLAYER, ENTITY, CLIENT, WEAPON, EVENT]) {
    w.u8(14);   // deltadescription
    text(w, d.name); w.u16(d.fields.length);
    w.startBits();
    for (const f of d.fields) {
      w.bits(1, 3); w.bits(0x7f, 8);   // all seven parts of the field follow
      w.bits(f.type + (f.signed ? DT_SIGNED : 0), 32); w.bitString(f.name); w.bits(f.offset, 16); w.bits(f.size, 8); w.bits(f.bits, 8);
      w.bits(f.pre * 4000, 32); w.bits(f.post * 4000, 32);
    }
    w.endBits();
  }
  MESSAGE_NAMES.forEach((name, i) => { w.u8(39); w.u8(FIRST_MESSAGE + i); w.u8(MESSAGES[name]); w.bytes(padded(16, name)); });

  w.u8(44);   // newmovevars, the last of them the colour and the direction of the sun and the sky's name
  for (let i = 0; i < 16; i++) w.f32(0);
  w.u8(1); w.f32(0); w.f32(0);
  for (const v of [255, 255, 200, 0.5, 0.5, -0.7]) w.f32(v);
  text(w, 'des');

  for (const p of players) writePlayer(w, match, p.slot, 0);
  if (hltv) writeInfo(w, PROXY, '\\name\\HLTV\\*hltv\\1');

  w.u8(43);   // resourcelist
  w.startBits();
  w.bits(models.length + SOUNDS.length + EVENTS.length, 12);
  for (const [type, list] of [[P.RT_MODEL, models], [P.RT_SOUND, SOUNDS], [P.RT_EVENTSCRIPT, EVENTS]] as const) {
    list.forEach((file, i) => { w.bits(type, 4); w.bitString(file); w.bits(i + 1, 12); w.bits(1000, 24); w.bits(0, 3); w.bit1(0); });
  }
  w.bit1(0);
  w.endBits();

  w.u8(22);   // spawnbaseline
  w.startBits();
  for (const p of players) { w.bits(p.slot, 11); w.bits(1, 2); encode(w, PLAYER, BASELINE, null, SERVER_START); }
  w.bits(0xffff, 16); w.bits(0, 6);
  w.endBits();
}

// ------------------------------------------------------------------ entities

/** The entities of a frame by their numbers, in order. */
type Entities = Map<number, Float64Array>;

/** An animation's time stamp, in the steps a server sends it in. */
const stampOf = (server: number): number => Math.fround(Math.trunc(Math.fround(server * 100)) / 100);
const serverTime = (time: number): number => Math.fround(SERVER_START + time);

function entitiesAt(match: Match, time: number): Entities {
  const { hltv, models, players, kills, roundAt, diedAt, placeOf, weaponOf, modelOf } = match;
  const out: Entities = new Map(), round = roundAt(time);
  for (const { slot } of players) {
    const died = diedAt(slot, time), dead = time >= died, frozen = time < round.freezeEnd;
    // a server sends a player only what is near him: here the other team, once the freeze time is over
    if (!hltv && !dead && frozen && match.teamOf(slot, time) !== match.teamOf(match.recorder, time)) continue;
    const [x, y, z] = placeOf(slot, time), weapon = weaponOf(slot, time), model = modelOf(slot, time);
    const head = kills.some((k) => k.victim === slot && k.time === died && k.headshot);
    out.set(slot, record(PLAYER, {
      'origin[0]': x, 'origin[1]': y, 'origin[2]': z, 'angles[1]': match.yawOf(slot, time), framerate: 1,
      modelindex: fileNumber(models, `models/player/${model}/${model}.mdl`),
      ...(dead
        ? { animtime: stampOf(serverTime(died)), sequence: head ? DIE_HEAD : DIE }
        : { body: slot === round.plant?.slot && time < round.plant.time ? 1 : 0,   // the C4 on his back
          animtime: stampOf(serverTime(time)), sequence: weapon.sequence, gaitsequence: frozen ? STAND : RUN, solid: 3, weaponmodel: fileNumber(models, `models/p_${weapon.file}.mdl`) }),
    }));
  }
  const bomb = round.plant;
  if (bomb && time >= bomb.time && time < round.end) {
    const [x, y] = placeOf(bomb.slot, bomb.time);
    out.set(BOMB_ENTITY, record(ENTITY, { animtime: stampOf(serverTime(time)), 'origin[0]': x, 'origin[1]': y, 'origin[2]': GROUND[2], modelindex: fileNumber(models, 'models/w_c4.mdl') }));
  }
  return out;
}

/** All entities (packetentities), or with an earlier frame only what is different (deltapacketentities). */
function writeEntities(w: MsgWriter, now: Entities, base: { seq: number; entities: Entities } | null, server: number): void {
  w.u8(base ? 41 : 40);
  w.u16(now.size);
  if (base) w.u8(base.seq);
  w.startBits();
  let before = 0;
  for (const num of [...new Set([...now.keys(), ...(base?.entities.keys() ?? [])])].sort((a, b) => a - b)) {
    const rec = now.get(num), old = base?.entities.get(num);
    if (rec && same(rec, old)) continue;
    if (base) w.bit1(rec ? 0 : 1);   // 1 = it is gone
    // the number: one more than the last (a full update only), up to 63 more, or written out
    const step = num - before;
    before = num;
    if (!base) w.bit1(step === 1 ? 1 : 0);
    if (base || step !== 1) { w.bit1(step < 64 ? 0 : 1); if (step < 64) w.bits(step, 6); else w.bits(num, 11); }
    if (!rec) continue;
    w.bit1(0);              // not a beam
    if (!base) w.bit1(0);   // not like another entity of this frame
    if (num <= MAX_CLIENTS) encode(w, PLAYER, rec, old ?? BASELINE, server);
    else encode(w, ENTITY, rec, old ?? null, server);
  }
  w.bits(0, 16);
  w.endBits();
}

// ------------------------------------------------------------------ what the game says

/** The game's messages of a frame. */
function writeNews(w: MsgWriter, match: Match, frame: number, time: number): void {
  const { hltv, players, rounds, kills, models, teamOf, placeOf } = match;
  const round = match.roundAt(time);
  /** The scoreboard line of a player after the first n kills. */
  const scoreInfo = (slot: number, n: number): void => {
    const past = kills.slice(0, n).filter((k) => k.time >= match.gameStart(time)), deaths = past.filter((k) => k.victim === slot).length;
    // (killing a team mate or himself costs one)
    const frags = past.reduce((sum, k) => sum + (k.killer !== slot ? 0 : teamOf(k.victim, k.time) === teamOf(slot, k.time) ? -1 : 1), 0);
    message(w, 'ScoreInfo', (b) => { b.u8(slot); b.u16(frags); b.u16(deaths); b.u16(0); b.u16(teamOf(slot, time) === 'T' ? 1 : 2); });
  };
  const teamScores = (score: Record<Side, number>): void => {
    for (const side of ['CT', 'T'] as const) message(w, 'TeamScore', (b) => { text(b, side === 'T' ? 'TERRORIST' : 'CT'); b.u16(score[side]); });
  };
  const status = (slot: number, flags: number): void => message(w, 'ScoreAttrib', (b) => { b.u8(slot); b.u8(flags); });
  const health = (slot: number, value: number): void => message(w, 'HealthInfo', (b) => { b.u8(slot); b.i32(match.hideHealth ? -1 : value); });
  const centre = (...lines: string[]): void => message(w, 'TextMsg', (b) => { b.u8(4); for (const line of lines) text(b, line); });
  const radio = (line: string): void => message(w, 'SendAudio', (b) => { b.u8(0); text(b, line); b.u16(100); });
  const roundTime = (seconds: number): void => message(w, 'RoundTime', (b) => b.u16(seconds));
  const explosion = (at: Vec3): void => { w.u8(23); w.u8(17); place(w, at); w.u16(fileNumber(models, 'sprites/zerogxplode.spr')); w.u8(30); w.u8(200); };

  if (frame === 0) {
    message(w, 'ServerName', (b) => text(b, match.server));
    if (!hltv) {
      for (const g of Object.values(WEAPONS)) message(w, 'WeaponList', (b) => { text(b, `weapon_${g.file}`); for (const v of [g.ammo, 90, -1, -1, ...g.menu, g.id, 0]) b.u8(v); });
    }
  }
  if (time === round.start) {
    message(w, 'BombPickup');
    message(w, 'ShowTimer');
    for (const { slot } of players) {
      // other clothes for the other side
      if (time && match.modelOf(slot, time) !== match.modelOf(slot, match.timeOf(frame - 1))) writePlayer(w, match, slot, time);
      status(slot, slot === round.plant?.slot && !hltv ? 2 : 0);   // 2 = has the bomb: a proxy is not told
      message(w, 'TeamInfo', (b) => { b.u8(slot); text(b, teamOf(slot, time) === 'T' ? 'TERRORIST' : 'CT'); });
      scoreInfo(slot, kills.filter((k) => k.time < time).length);
      if (hltv) health(slot, 100);
    }
    // a restart sets the clock and the score; a match plugin puts the score back
    if (match.isRestarted(time)) { teamScores({ T: 0, CT: 0 }); if (hltv) roundTime(FREEZE_SECONDS); }
    teamScores(round.before);
    // a proxy is told that the round is new, a player how long he has to wait
    if (hltv) for (const v of [0x80 | 100, 0]) message(w, 'HLTV', (b) => { b.u8(0); b.u8(v); });
    else { message(w, 'ResetHUD'); roundTime(FREEZE_SECONDS); }
  }
  if (time === round.freezeEnd) { radio('%!MRAD_LOCKNLOAD'); roundTime(ROUND_SECONDS); }

  kills.forEach((k, n) => {
    if (k.time !== time) return;
    const at = placeOf(k.victim, time);
    message(w, 'DeathMsg', (b) => { b.u8(k.killer); b.u8(k.victim); b.u8(k.headshot ? 1 : 0); text(b, k.weapon); });
    scoreInfo(k.victim, n + 1);
    if (k.killer) scoreInfo(k.killer, n + 1);
    status(k.victim, 1);   // 1 = dead
    if (hltv) health(k.victim, 0);
    writeSound(w, k.victim, 'player/die1.wav', at);
    w.u8(23); w.u8(115); place(w, at);   // blood
    w.u16(fileNumber(models, 'sprites/bloodspray.spr')); w.u16(fileNumber(models, 'sprites/blood.spr')); w.u8(247); w.u8(k.headshot ? 14 : 8);
    if (k.weapon === 'grenade') explosion(at);
  });

  // (the top bit: it is health, and no field of view)
  for (const h of match.hits) if (hltv && h.time === time) { health(h.slot, h.health); message(w, 'HLTV', (b) => { b.u8(h.slot); b.u8(0x80 | h.health); }); }

  if (round.plant && time === round.plant.time) {
    const { slot } = round.plant, [x, y] = placeOf(slot, time);
    message(w, 'BombDrop', (b) => { place(b, [x, y, GROUND[2]]); b.u8(1); });
    status(slot, 0);
    centre('#Bomb_Planted');
    radio('%!MRAD_BOMBPL');
  }
  if (round.winner && time === round.end) {
    if (round.plant && round.reason === '#Target_Bombed') explosion(placeOf(round.plant.slot, round.plant.time));
    teamScores(round.score);
    centre(round.reason);
    if (round.reason === '#Bomb_Defused') radio('%!MRAD_BOMBDEF');
    radio(round.winner === 'T' ? '%!MRAD_terwin' : '%!MRAD_ctwin');
  }
  if (!round.winner && time === match.timeOf(Math.round((round.end - RESTART_SECONDS) * match.fps))) centre(round.reason, String(RESTART_SECONDS), 'SECONDS');
  if (frame === match.frames - 1) message(w, 'SayText', (b) => { b.u8(players.length); text(b, '#Cstrike_Chat_All'); text(b, ''); text(b, 'gg'); });
}

/** A sound a player makes. */
function writeSound(w: MsgWriter, slot: number, file: string, at: Vec3): void {
  w.u8(6);
  w.startBits();
  w.bits(2, 9); w.bits(51, 8); w.bits(2, 3); w.bits(slot, 11); w.bits(fileNumber(SOUNDS, file), 8);   // 2 = with an attenuation, 51 / 64
  const eighths = at.map((v) => Math.round(Math.abs(v) * 8));
  for (const e of eighths) w.bit1(e);
  eighths.forEach((e, i) => {
    if (!e) return;
    w.bit1(e >> 3); w.bit1(e & 7); w.bit1(at[i] < 0 ? 1 : 0);
    if (e >> 3) w.bits(e >> 3, 12);
    if (e & 7) w.bits(e & 7, 3);
  });
  w.endBits();
}

/** The shot of a kill, when a gun or a knife made it. */
const shotOf = (k: MadeUpKill): string | null => (k.killer && k.weapon !== 'grenade' && k.weapon && WEAPONS[k.weapon] ? `events/${WEAPONS[k.weapon].file}.sc` : null);

/** The other players' shots of a frame. They name the shooter by his place in the frame's entities. */
function writeShots(w: MsgWriter, match: Match, entities: Entities, time: number): void {
  for (const k of match.kills) {
    const script = shotOf(k);
    if (k.time !== time || !script || k.killer === match.recorder) continue;
    w.u8(3);
    w.startBits();
    w.bits(1, 5); w.bits(fileNumber(EVENTS, script), 10);
    w.bit1(1); w.bits([...entities.keys()].indexOf(k.killer), 11);
    w.bit1(1); encode(w, EVENT, record(EVENT, { entindex: k.killer, fparam1: SPREAD[0], fparam2: SPREAD[1], iparam1: KICK }), null, 0);
    w.bit1(0);   // without a delay
    w.endBits();
  }
}

// ------------------------------------------------------------------ the recording player

/** The guns he has in the course of the demo, by their numbers. */
function gunsOf(match: Match): Weapon[] {
  const { recorder, kills, rounds } = match;
  const all = [...rounds.map((r) => GUN[match.teamOf(recorder, r.start)]), ...kills.filter((k) => k.killer === recorder).map((k) => WEAPONS[k.weapon])];
  return [...new Set(all)].filter((g) => g?.clip > 0).sort((a, b) => a.id - b.id);
}
/** The rounds left in the clip of one of them: full at the start of a round, one less with every shot. */
function clipAt(match: Match, gun: Weapon, time: number): number {
  const { start } = match.roundAt(time);
  return gun.clip - match.kills.filter((k) => k.killer === match.recorder && WEAPONS[k.weapon] === gun && k.time >= start && k.time <= time).length;
}

/** What his HUD shows. */
function hudAt(match: Match, time: number) {
  const { recorder } = match, watched = match.watchedAt(time), weapon = match.weaponOf(recorder, time);
  const won = match.kills.filter((k) => k.killer === recorder && k.time <= time && k.time >= match.gameStart(time)).length;
  return { watched, health: watched ? 0 : 100, money: 800 + 300 * won, weapon, clip: weapon.clip < 0 ? -1 : clipAt(match, weapon, time) };
}

/** The numbers on his HUD that changed since the last frame, all of them at the start of a round. */
function writeHud(w: MsgWriter, match: Match, frame: number, time: number): void {
  const now = hudAt(match, time), old = time === match.roundAt(time).start ? null : hudAt(match, match.timeOf(frame - 1));
  if (!old) message(w, 'Battery', (b) => b.u16(100));
  if (now.health !== old?.health) message(w, 'Health', (b) => b.u8(now.health));
  if (now.money !== old?.money) message(w, 'Money', (b) => { b.i32(now.money); b.u8(1); });
  if (now.health && (now.weapon !== old?.weapon || now.clip !== old.clip)) {
    message(w, 'CurWeapon', (b) => { b.u8(1); b.u8(now.weapon.id); b.u8(now.clip); });
    if (now.clip >= 0) message(w, 'AmmoX', (b) => { b.u8(now.weapon.ammo); b.u8(90); });
  }
  if (now.watched && now.watched !== old?.watched) message(w, 'SpecHealth2', (b) => { b.u8(100); b.u8(now.watched); });
}

/** Where he is to the server and to his own game: once he is dead, with the player he watches. */
const ownPlace = (match: Match, time: number): Vec3 => match.placeOf(match.watchedAt(time) || match.recorder, time);

/** His client data and the clips of his guns, as the difference to an earlier frame. */
function writeClient(w: MsgWriter, match: Match, time: number, base: Frame | null): Pick<Frame, 'client' | 'weapons'> {
  const { watched, health, weapon } = hudAt(match, time), [x, y, z] = ownPlace(match, time), guns = gunsOf(match);
  const client = record(CLIENT, {
    'origin[0]': x, 'origin[1]': y, 'origin[2]': z, health, fov: 90, m_iId: weapon.id, viewmodel: viewModel(match, time),
    weapons: watched ? 0 : [weapon, WEAPONS.knife, ...guns].reduce((bits, g) => bits | (1 << g.id), 0), iuser1: watched ? 4 : 0, iuser2: watched,
  });
  const weapons = new Map(guns.map((g) => [g.id, record(WEAPON, { m_iId: g.id, m_iClip: clipAt(match, g, time) })]));
  w.startBits();
  w.bit1(base ? 1 : 0);
  if (base) w.bits(base.seq & 255, 8);
  encode(w, CLIENT, client, base?.client ?? null, 0);
  for (const [id, now] of weapons) {
    const old = base?.weapons.get(id);
    if (same(now, old)) continue;
    w.bit1(1); w.bits(id, 6);
    encode(w, WEAPON, now, old ?? null, 0);
  }
  w.bit1(0);
  w.endBits();
  return { client, weapons };
}

/** The camera: his own eyes, while he is dead those of the player he watches, for a proxy a fixed place. */
function viewAt(match: Match, time: number): { eye: Vec3; yaw: number } {
  if (match.hltv) return { eye: [GROUND[0], GROUND[1] - 200, GROUND[2] + 120], yaw: 90 };
  const [x, y, z] = ownPlace(match, time);
  return { eye: [x, y, z + 17], yaw: match.yawOf(match.watchedAt(time) || match.recorder, time) };
}
function viewModel(match: Match, time: number): number {
  return fileNumber(match.models, `models/v_${match.weaponOf(match.watchedAt(time) || match.recorder, time).file}.mdl`);
}

// ------------------------------------------------------------------ the file

/** What a later frame needs to know of this one to be written as the difference to it. */
interface Frame { seq: number; entities: Entities; client: Float64Array | null; weapons: Map<number, Float64Array> }

export function makeDemo(options: MadeUpOptions = {}): MadeUpDemo {
  const match = planMatch(options), { hltv, map, recorder } = match;
  const out = new MsgWriter();
  const frameHeader = (type: number, time: number, frame: number): void => { out.u8(type); out.f32(time); out.i32(frame); };

  /** A network frame: the recording game's view, the numbers of the packet, the packet. */
  const netFrame = (type: number, time: number, frame: number, seq: number, body: Uint8Array): void => {
    const info = new DataView(new ArrayBuffer(P.INFO_SIZE)), { eye, yaw } = viewAt(match, time);
    const floats = (at: number, ...v: number[]) => v.forEach((x, i) => info.setFloat32(at + i * 4, x, true));
    const ints = (...v: [number, number][]) => v.forEach(([at, x]) => info.setInt32(at, x, true));
    floats(P.RP_VIEWORG, ...eye); floats(P.RP_VIEWANGLES, 0, yaw, 0); floats(P.RP_CL_VIEWANGLES, 0, yaw, 0); floats(P.RP_VIEWHEIGHT, 0, 0, 17);
    floats(P.RP_SIMORG, ...(hltv ? eye : ownPlace(match, time))); floats(P.RP_FRAMETIME, 1 / match.fps); floats(P.RP_TIME, time);
    ints([P.RP_ONGROUND, 1], [P.RP_SPECTATOR, hltv ? 1 : 0], [P.RP_MAXCLIENTS, MAX_CLIENTS], [P.RP_VIEWENTITY, recorder], [P.RP_PLAYERNUM, recorder - 1]);
    if (!hltv) ints([P.INFO_VIEWMODEL, viewModel(match, time)]);
    frameHeader(type, time, frame);
    out.bytes(new Uint8Array(info.buffer));
    for (const n of [seq, seq, 0, 0, seq, 0, 0]) out.i32(n);
    out.i32(body.length);
    out.bytes(body);
  };

  // the header; the place of the directory follows at the end
  out.bytes(padded(8, 'HLDEMO')); out.i32(5); out.i32(48); out.bytes(padded(260, map)); out.bytes(padded(260, 'cstrike')); out.i32(0); out.i32(0);
  const loadingAt = out.length, loading = new MsgWriter();
  writeLoading(loading, match);
  netFrame(0, 0, 0, 1, loading.finish());
  frameHeader(5, 0, 0);
  const playbackAt = out.length;
  frameHeader(2, 0, 0);

  const frames: Frame[] = [];
  for (let i = 0; i < match.frames; i++) {
    const time = match.timeOf(i), server = serverTime(time), seq = i + 2;
    // everything is sent in full until a frame that far back is there
    const base = frames[i - (hltv ? BACK_PROXY : BACK_PLAYER)] ?? null, entities = entitiesAt(match, time);
    const w = new MsgWriter();
    w.u8(7); w.f32(server);
    w.u8(15);   // clientdata: the number alone for a proxy
    frames.push({ seq, entities, client: null, weapons: new Map(), ...(hltv ? {} : writeClient(w, match, time, base)) });
    writeEntities(w, entities, base, server);
    writeShots(w, match, entities, time);
    writeNews(w, match, i, time);
    if (!hltv) writeHud(w, match, i, time);
    netFrame(1, time, i + 1, seq, w.finish());

    // his own shots: the server does not send them to him, his game writes them down itself
    for (const k of match.kills) {
      const script = shotOf(k);
      if (k.time !== time || k.killer !== recorder || !script) continue;
      const shot = new DataView(new ArrayBuffer(84)), args = 12;
      shot.setInt32(4, fileNumber(EVENTS, script), true);
      shot.setInt32(args + 4, recorder, true);
      [...match.placeOf(recorder, time), 0, match.yawOf(recorder, time)].forEach((v, j) => shot.setFloat32(args + 8 + j * 4, v, true));
      SPREAD.forEach((v, j) => shot.setFloat32(args + 48 + j * 4, v, true));
      shot.setInt32(args + 56, KICK, true);
      frameHeader(6, time, i + 1);
      out.bytes(new Uint8Array(shot.buffer));
    }
    // the view once more: place, angles, the weapons he has (left out here), the field of view
    const { eye, yaw } = viewAt(match, time);
    frameHeader(4, time, i + 1);
    for (const v of [...eye, 0, yaw, 0]) out.f32(v);
    out.i32(0); out.f32(90);
  }
  const end = match.timeOf(match.frames - 1);
  frameHeader(5, end, match.frames);

  const directoryAt = out.length;
  const entry = (type: number, name: string, seconds: number, count: number, from: number, to: number): void => {
    out.i32(type); out.bytes(padded(64, name)); out.i32(0); out.i32(-1); out.f32(seconds); out.i32(count); out.i32(from); out.i32(to - from);
  };
  out.i32(2);
  entry(0, 'LOADING', 0, 0, loadingAt, playbackAt);
  entry(1, 'Playback', end, match.frames, playbackAt, directoryAt);
  const bytes = out.finish();
  new DataView(bytes.buffer).setInt32(540, directoryAt, true);
  return { bytes, server: match.server, players: match.players, rounds: match.rounds, kills: match.kills, placeOf: match.placeOf };
}

if (typeof process !== 'undefined' && import.meta.filename && process.argv[1]) {
  const { existsSync, realpathSync, writeFileSync } = await import('node:fs');
  // run as a program (the project may be in a linked folder: this file has its real path)
  if (existsSync(process.argv[1]) && realpathSync(process.argv[1]) === import.meta.filename) {
    const args = process.argv.slice(2), at = args.indexOf('--map');
    const map = at >= 0 ? args.splice(at, 2)[1] : undefined;
    const file = args.find((a) => !a.startsWith('--'));
    if (!file) { console.error('usage: node test/made-up-demo.ts <file.dem> [--hltv] [--map <name>]'); process.exit(2); }
    writeFileSync(file, makeDemo({ hltv: args.includes('--hltv'), map }).bytes);
    console.log(JSON.stringify(DEFAULT_SHOWS));
  }
}
