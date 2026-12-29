// Makes the sample match that comes with the program (assets/sample/) out of a recorded one: it cuts a
// stretch out of an HLTV demo and leaves out who played in it and where.
//   node tools/make-sample-demo.ts <match.dem> <from> <to> <out.dem.gz>      (demo times in seconds)
//
// Only what the picture, the sound and the scoreboard need goes into the new file (KEPT, KEPT_OF_THE_GAME).
// Everything else stays out, whatever it is: chat, console lines, addresses, Steam IDs, the hashes of
// the players' keys, spray logos, voices. The players get the names of NAMES, and spectators and proxies
// are gone. A model of the server's own gives way to the one of the game and its sounds are silent, so nobody
// lacks a file for it.
//
// What stays is the match itself: the movement, the shots, the sounds, the clock and the numbers of the players
// are the recording's own. So somebody who has the same recording can find it by them.
//
// It prints every text that is left in the new file. Read them: a server can put one anywhere, for example into
// the name of a place or an icon.
import { DemoParser } from '../src/demo/parser.ts';
import { MsgWriter } from '../src/demo/bitwriter.ts';
import { finalize } from '../src/demo/finalize.ts';
import { decodeText, Msg } from '../src/demo/reader.ts';
import { trimDemo } from '../src/demo/writer.ts';
import * as P from '../src/demo/protocol.ts';

/** The names of the players, in the order of their numbers. (The pictures of the project have them too.) */
export const NAMES = ['arlo', 'Nightjar', 'piko', 'Vesper', 'dune', 'Marlow', 'kestrel', 'Juno', 'rook', 'Tamsin', 'ember', 'Otis', 'finch', 'Quill', 'sable', 'Wren'];

/** Messages of the engine that go in as they are: events, sounds, the time, entities, lights ... */
const KEPT = new Set([3, 5, 6, 7, 10, 12, 14, 15, 16, 17, 18, 20, 21, 22, 24, 25, 29, 32, 35, 36, 37, 38, 39, 40, 41, 42, 44, 47, 48, 50, 54, 55]);
const TEMP_ENTITY = 23, TEXT_ENTITY = 29, SERVER_INFO = 11, USER_INFO = 13, RESOURCE_LIST = 43, DIRECTOR = 51;
/** What the director of an HLTV may say: an event, a mode, a camera. (Not its texts, commands and sounds.) */
const DIRECTOR_KEPT = new Set([1, 2, 3, 4, 5, 11, 12]);

/** Messages of the game that go in as they are. */
const KEPT_OF_THE_GAME = new Set([
  'AmmoX', 'ArmorType', 'BarTime', 'BarTime2', 'Battery', 'BombDrop', 'BombPickup', 'Brass', 'ClCorpse', 'Crosshair', 'CurWeapon',
  'Damage', 'DeathMsg', 'FlashBat', 'Flashlight', 'Health', 'HideWeapon', 'HLTV', 'ItemStatus', 'Money', 'NVGToggle', 'ReloadSound',
  'ResetHUD', 'RoundTime', 'Scenario', 'ScreenFade', 'ScreenShake', 'SendAudio', 'SetFOV', 'ShadowIdx', 'ShowTimer', 'StatusIcon',
  'StatusValue', 'TeamScore', 'Train', 'WeaponList',
]);
/** The models of the game's players. (A server can give somebody one of his own, with his name on it.) */
const PLAYER_MODELS = new Set(['arctic', 'gign', 'gsg9', 'guerilla', 'leet', 'militia', 'sas', 'spetsnaz', 'terror', 'urban', 'vip']);
/** The same, when they are about somebody who plays: they begin with the number of a player. */
const KEPT_OF_A_PLAYER = new Set(['Account', 'HealthInfo', 'Location', 'Radar', 'ScoreAttrib', 'ScoreInfo', 'Spectator', 'TeamInfo']);

export interface CleanOptions {
  /** What stands where the name of the server was. */
  server: string;
  /** The game's own file for one of the server's list ("models/v_usp.mdl"), the same name when it is one,
   *  null when there is none like it. */
  fileOf: (name: string, type: number) => string | null;
}

export interface CleanResult {
  bytes: Uint8Array;
  /** Old name -> new name. */
  names: Map<string, string>;
  /** Every text about people and the server that was in the demo. None of them may be in the new one. */
  secrets: Set<string>;
  /** How many messages of each kind stayed out. */
  left: Map<string, number>;
  /** The server's own files, with what took their place. */
  files: Map<string, string | null>;
}

/** Words that say nothing about anybody. (They are in the game's own lines too: "#Terrorists_Win".) */
const ORDINARY = /^(hltv|cstrike|(counter-)?terrorists?|spectators?|unassigned|protocol|version)$/i;

const HEADER = 544, DIRECTORY_ENTRY = 92, FRAME_HEAD = 9, LENGTH_AT = P.INFO_SIZE + P.SEQINFO_SIZE;
const encoder = new TextEncoder();
const text = (w: MsgWriter, s: string): void => { w.bytes(encoder.encode(s)); w.u8(0); };

/** A frame of the old demo and the messages that go into the new one. */
interface Kept { segment: number; at: number; size: number; type: number; time: number; body: Uint8Array[] }

class Cleaner extends DemoParser {
  readonly kept: Kept[] = [];
  readonly names = new Map<string, string>();
  readonly secrets = new Set<string>();
  readonly left = new Map<string, number>();
  readonly files = new Map<string, string | null>();
  private options: CleanOptions;
  private newName: Map<number, string>;

  /** `newName`: the players by their numbers. */
  constructor(bytes: Uint8Array, newName: Map<number, string>, options: CleanOptions) {
    super(bytes, {});
    this.newName = newName;
    this.options = options;
  }

  /** Something in the demo could not be read: what comes after it is not known. */
  get isSound(): boolean { return !this.errors && !this.skippedBytes && !this.cutOff; }

  protected override onFrame(segment: number, at: number, size: number, type: number, time: number): boolean {
    // the network frames, and the marks where a part begins and ends. (The rest is what the keys and the
    // screen of the one who recorded did; a proxy has none.)
    if (type <= 2 || type === 5) this.kept.push({ segment, at, size, type, time, body: [] });
    return false;
  }

  protected override onMessage(id: number, start: number, end: number): void {
    const body = id < 64 ? this.ofTheEngine(id, start, end) : this.ofTheGame(id, start, end);
    if (body) { this.kept.at(-1)!.body.push(body); return; }
    const name = id < 64 ? P.SVC_NAMES[id] : this.userMsgs[id]?.name ?? String(id);
    this.left.set(name, (this.left.get(name) ?? 0) + 1);
    this.noteTexts(start, end);
  }

  private ofTheEngine(id: number, start: number, end: number): Uint8Array | null {
    const b = this.b;
    if (KEPT.has(id)) return b.slice(start, end);
    if (id === TEMP_ENTITY) return b[start + 1] === TEXT_ENTITY ? null : b.slice(start, end);
    if (id === DIRECTOR) return DIRECTOR_KEPT.has(b[start + 2]) ? b.slice(start, end) : null;
    if (id === SERVER_INFO) {
      const texts = this.textsOf(start + 32, end), w = new MsgWriter();
      this.secrets.add(texts[1]);
      w.bytes(b.slice(start, start + 32));
      text(w, texts[0]); text(w, this.options.server); text(w, texts[2]); text(w, ''); w.u8(0);
      return w.finish();
    }
    if (id === USER_INFO) return this.userInfo(start, end);
    if (id === RESOURCE_LIST) return this.resourceList(start, end);
    return null;
  }

  private ofTheGame(id: number, start: number, end: number): Uint8Array | null {
    const b = this.b, m = this.userMsgs[id];
    if (!m) return null;
    const at = start + 1 + (m.size === 255 ? 1 : 0);
    if (m.name === 'ClCorpse' && !PLAYER_MODELS.has(this.textsOf(at, end)[0])) return null;
    if (KEPT_OF_THE_GAME.has(m.name)) return b.slice(start, end);
    if (KEPT_OF_A_PLAYER.has(m.name)) return this.newName.has(b[at]) ? b.slice(start, end) : null;
    if (m.name === 'ServerName') {
      this.secrets.add(this.textsOf(at, end)[0]);
      const w = new MsgWriter();
      w.u8(id); w.u8(this.options.server.length + 1); text(w, this.options.server);
      return w.finish();
    }
    // the game's own lines ("#Bomb_Planted"), and a number in them. Whatever else is a text of the server.
    if (m.name === 'TextMsg') return this.textsOf(at + 1, end).every((t) => /^(#\w+|\d*)$/.test(t)) ? b.slice(start, end) : null;
    return null;
  }

  private textsOf(start: number, end: number): string[] {
    const out: string[] = [];
    for (let at = start; at < end;) {
      let to = at;
      while (to < end && this.b[to] !== 0) to++;
      out.push(decodeText(this.b, at, to));
      at = to + 1;
    }
    return out;
  }

  private noteTexts(start: number, end: number): void {
    for (const t of this.textsOf(start, end)) for (const word of t.split(/[^\p{L}\p{N}:/._-]+/u)) if (word.length > 7) this.secrets.add(word);
  }

  /** Name and model, for the players only. The Steam ID, the settings and the hash of the key stay out. */
  private userInfo(start: number, end: number): Uint8Array | null {
    const slot = this.b[start + 1] + 1, parts = this.textsOf(start + 6, end - 16)[0].split('\\'), info = new Map<string, string>();
    for (let i = 1; i + 1 < parts.length; i += 2) info.set(parts[i], parts[i + 1]);
    for (const key of ['name', '*sid', '*fid']) if (info.get(key)) this.secrets.add(info.get(key)!);
    const name = this.newName.get(slot);
    if (!name) return null;
    if (info.get('name')) this.names.set(info.get('name')!, name);
    const model = info.get('model') ?? '', w = new MsgWriter();
    w.u8(USER_INFO); w.u8(slot - 1); w.i32(slot);
    text(w, `\\name\\${name}\\model\\${PLAYER_MODELS.has(model) ? model : 'gsg9'}`);
    w.bytes(new Uint8Array(16));
    return w.finish();
  }

  /** The numbers of the files stay as they are: everything in the demo names a file by its number. */
  private resourceList(start: number, end: number): Uint8Array {
    const m = new Msg(this.b), list: { type: number; name: string; index: number; size: number }[] = [];
    m.setRange(start + 1, end);
    m.startBits();
    for (let n = m.bits(12); n > 0; n--) {
      const type = m.bits(4), name = m.bitString(), index = m.bits(12), size = m.bits(24), flags = m.bits(3);
      if (flags & 4) for (let k = 0; k < 16; k++) m.bits(8);
      if (m.bit1()) for (let k = 0; k < 32; k++) m.bits(8);
      // (files that nothing refers to by a number: the sky, the overview, texts)
      if (type === P.RT_GENERIC) continue;
      // parts of the map, sentences, decals and scripts are no files
      const own = type !== P.RT_SOUND && type !== P.RT_MODEL || /^[*!]/.test(name) ? name : this.options.fileOf(name, type);
      if (own !== name) { this.files.set(name, own); this.secrets.add(name); }
      if (own) list.push({ type, name: own, index, size: own === name ? size : 0 });
    }
    const w = new MsgWriter();
    w.u8(RESOURCE_LIST);
    w.startBits();
    w.bits(list.length, 12);
    for (const r of list) { w.bits(r.type, 4); w.bitString(r.name); w.bits(r.index, 12); w.bits(r.size, 24); w.bits(0, 3); w.bit1(0); }
    w.bit1(0);
    w.endBits();
    return w.finish();
  }

  /** The new demo: header, frames, directory. */
  build(): Uint8Array {
    const b = this.b, out = new MsgWriter();
    // (behind a name in the header can stand whatever the memory held)
    const padded = (s: string, n: number): Uint8Array => { const a = new Uint8Array(n); a.set(encoder.encode(s)); return a; };
    out.bytes(b.slice(0, 16)); out.bytes(padded(this.mapName, 260)); out.bytes(padded(this.gameDir, 260)); out.bytes(b.slice(536, 540)); out.i32(0);
    const segments: { from: number; to: number; frames: number; time: number }[] = [];
    for (const f of this.kept) {
      const seg = segments[f.segment] ??= { from: out.length, to: 0, frames: 0, time: 0 };
      if (f.type > 1) out.bytes(b.slice(f.at, f.at + f.size));
      else {
        const length = f.body.reduce((n, x) => n + x.length, 0);
        // (the view of the one who recorded: a proxy has none, and what is in there is not looked at)
        out.bytes(b.slice(f.at, f.at + FRAME_HEAD)); out.bytes(new Uint8Array(P.INFO_SIZE)); out.bytes(b.slice(f.at + FRAME_HEAD + P.INFO_SIZE, f.at + FRAME_HEAD + LENGTH_AT));
        out.i32(length);
        for (const x of f.body) out.bytes(x);
        seg.frames++;
      }
      seg.to = out.length;
      seg.time = f.time;
    }
    const directory = out.length;
    out.i32(segments.length);
    segments.forEach((s, i) => {
      out.i32(i ? 1 : 0); out.bytes(padded(i ? 'Playback' : 'LOADING', DIRECTORY_ENTRY - 28)); out.i32(0); out.i32(-1);
      out.f32(i ? s.time : 0); out.i32(i ? s.frames : 0); out.i32(s.from); out.i32(s.to - s.from);
    });
    const bytes = out.finish();
    new DataView(bytes.buffer).setInt32(HEADER - 4, directory, true);
    return bytes;
  }
}

/** The same match without anything that says who played and where. */
export function cleanDemo(bytes: Uint8Array, options: CleanOptions): CleanResult {
  const before = finalize(new DemoParser(bytes, {}).run(), 0);
  if (!before.info.hltv) throw new Error('Only a demo of an HLTV has everybody in it and nobody\'s own screen.');
  const playing = before.players.filter((p) => p.team === 'T' || p.team === 'CT').sort((a, b) => a.slot - b.slot);
  if (playing.length > NAMES.length) throw new Error(`${playing.length} players, but only ${NAMES.length} names.`);
  const cleaner = new Cleaner(bytes, new Map(playing.map((p, i) => [p.slot, NAMES[i]])), options);
  cleaner.run();
  if (!cleaner.isSound) throw new Error('A part of the demo cannot be read.');
  const { names, secrets, left, files } = cleaner;
  return { bytes: cleaner.build(), names, secrets, left, files };
}

/** Which of these texts are somewhere in the bytes, in small or capital letters and also between two bytes
 *  (parts of a demo are written bit by bit). Addresses and Steam IDs are always looked for. */
export function textsIn(bytes: Uint8Array, texts: Iterable<string>): string[] {
  const look = [...new Set([...texts].map((t) => t.trim()).filter((t) => t.length > 3 && !ORDINARY.test(t)))], found = new Set<string>(), decoder = new TextDecoder('latin1');
  /** One letter for each byte, the plain ones small. */
  const plain = (b: Uint8Array): string => decoder.decode(b.map((x) => (x > 64 && x < 91 ? x + 32 : x)));
  const forms = new Map(look.map((t) => [t, [t, t.toLowerCase(), t.toUpperCase()].map((x) => plain(encoder.encode(x)))]));
  const shifted = new Uint8Array(bytes.length);
  for (let by = 0; by < 8; by++) {
    for (let i = 0; i < bytes.length; i++) shifted[i] = (bytes[i] >> by) | ((bytes[i + 1] ?? 0) << (8 - by));
    const all = plain(shifted);
    for (const [t, as] of forms) if (as.some((x) => all.includes(x))) found.add(t);
    for (const m of all.matchAll(/https?:\/\/[ -~]*|steam_[0-5]:[01]:\d+|7656119\d{10}|\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/g)) found.add(m[0]);
  }
  return [...found];
}

/** Every text that a person could read in the messages of a demo, and the files of its list that `known` does
 *  not say yes to. (Entities, events and sounds are bits, and light styles are patterns.) */
export function textsLeft(bytes: Uint8Array, known: (name: string, type: number) => boolean): string[] {
  const texts = new Set<string>(), decoder = new TextDecoder('latin1');
  class Reader extends DemoParser {
    protected override onMessage(id: number, start: number, end: number): void {
      if (id >= 64 || [SERVER_INFO, USER_INFO, 36, 39, 44].includes(id)) for (const [t] of decoder.decode(this.b.subarray(start + 1, end)).matchAll(/[ -~]{3,}/g)) texts.add(t);
    }
    get files() { return this.resourceFiles; }
  }
  const reader = new Reader(bytes, {});
  reader.run();
  for (const f of reader.files) if (!known(f.name, f.type)) texts.add(f.name);
  return [...texts].sort();
}

if (typeof process !== 'undefined' && import.meta.filename && process.argv[1]) {
  const { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } = await import('node:fs');
  if (existsSync(process.argv[1]) && realpathSync(process.argv[1]) === import.meta.filename) {
    const path = await import('node:path'), { gzipSync } = await import('node:zlib'), { detectGameDir } = await import('../server/gamedir.ts');
    const [demo, from, to, file] = process.argv.slice(2);
    if (!file) { console.error('usage: node tools/make-sample-demo.ts <match.dem> <from> <to> <out.dem.gz>'); process.exit(2); }
    const game = process.env.CS16_DIR || await detectGameDir();
    if (!game) throw new Error('Counter-Strike 1.6 was not found: it says which files are the game\'s own. (CS16_DIR names its folder.)');
    // (cstrike_downloads has the files of servers)
    const isThere = (name: string): boolean => ['cstrike', 'valve'].some((d) => existsSync(path.join(game, d, name)));
    const fileOf = (name: string, type: number): string | null => {
      const inGame = type === P.RT_SOUND ? `sound/${name}` : name;
      if (isThere(inGame)) return name;
      // another look for a gun: "models/pack/v_usp_new.mdl"
      for (let gun = /([pvw]_[a-z0-9_]+)\.mdl$/i.exec(name)?.[1].toLowerCase() ?? ''; gun.length > 2; gun = gun.replace(/_?[^_]*$/, '')) if (isThere(`models/${gun}.mdl`)) return `models/${gun}.mdl`;
      // (a sound is played by its number: a silent one)
      return type === P.RT_SOUND ? 'common/null.wav' : null;
    };
    const cut = trimDemo(new Uint8Array(readFileSync(demo)), { start: Number(from), end: Number(to) });
    const clean = cleanDemo(cut.bytes, { server: 'Sample match', fileOf });
    const still = textsIn(clean.bytes, clean.secrets);
    console.log(`${new Set(clean.names.values()).size} players have other names. Left out: ${[...clean.left].map(([k, n]) => `${k} ${n}`).join(', ')}`);
    console.log(`Files of the server: ${[...clean.files].map(([a, b]) => `${a} -> ${b ?? 'none'}`).join(', ') || 'none'}`);
    if (still.length) { console.error(`NOT WRITTEN. Still in it: ${still.join(', ')}`); process.exit(1); }
    const usual = /^(#\w*|%!\w+|weapon_\w+|[A-Z][A-Za-z]{2,15}2?)$/;
    const known = (name: string, type: number) => (type === P.RT_MODEL || type === P.RT_SOUND ? fileOf(name, type) === name : type === P.RT_EVENTSCRIPT && /^events\/\w+\.sc$/.test(name)) || type === P.RT_DECAL && /^(\{[\w#-]+|reflect1)$/.test(name) || /^[*!]/.test(name);
    console.log(`The texts that are left (names of messages, places and radio lines of the game are not listed):\n  ${textsLeft(clean.bytes, known).filter((t) => !usual.test(t)).join('\n  ')}`);
    const packed = gzipSync(clean.bytes, { level: 9 });
    mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
    writeFileSync(file, packed);
    console.log(`${file}: ${packed.length} bytes, ${clean.bytes.length} unpacked`);
  }
}
