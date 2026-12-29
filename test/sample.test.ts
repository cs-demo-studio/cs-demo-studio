// The sample match (assets/sample/, src/app/sample.ts): what the windows say about it is true, it is opened like
// any other demo, and no name, ID or address of a player or a server is in it. And the tool that made it
// (tools/make-sample-demo.ts), tried on a made-up match with every kind of text a server and its players leave
// in a demo.
//   node test/sample.test.ts
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import { downloadDemo, fetchDemoSidecar } from '../src/app/api.ts';
import { demoAt, readSample, SAMPLE, SAMPLE_FACTS, SAMPLE_LOOP, SAMPLE_PICTURE, SAMPLE_TEXT } from '../src/app/sample.ts';
import { neededFiles } from '../src/core/serverfiles.ts';
import { MsgWriter } from '../src/demo/bitwriter.ts';
import { finalize } from '../src/demo/finalize.ts';
import { DemoParser } from '../src/demo/parser.ts';
import * as P from '../src/demo/protocol.ts';
import { Timeline } from '../src/demo/timeline.ts';
import { detectHighlights } from '../src/highlights/detect.ts';
import { cleanDemo, NAMES, textsIn, textsLeft } from '../tools/make-sample-demo.ts';
import { formatDuration } from '../src/ui/dom.ts';
import { makeDemo } from './made-up-demo.ts';

const ROOT = path.resolve(import.meta.dirname, '..');
const packed = readFileSync(path.join(ROOT, 'assets/sample/sample-match.dem.gz')), bytes = new Uint8Array(gunzipSync(packed));
/** What a person could read in it: guns, models of the game's players, the bomb icon, the sky. */
const SAMPLE_WORDS = ['ak47', 'bombticking', 'cstrike', 'deagle', 'galil', 'glock18', 'green', 'gsg9', 'leet', 'mac10', 'maps/de_inferno.bsp', 'urban', 'usp'];
const open = (b: Uint8Array): Timeline => new Timeline(finalize(new DemoParser(b, { fileName: SAMPLE.name }).run(), 0));

test('what the windows say about the sample match is true', () => {
  const tl = open(bytes);
  assert.deepEqual([tl.info.mapName, bytes.length, tl.info.hltv, tl.info.cutOff, tl.info.skippedBytes], [SAMPLE.map, SAMPLE.size, true, false, 0]);
  assert.equal(formatDuration(tl.info.endTime - tl.info.startTime), SAMPLE_FACTS.length);
  assert.deepEqual(tl.rounds.map((r) => [r.liveNumber, r.winner]), [[1, 'T'], [2, 'CT']]);
  assert.deepEqual([tl.players.length, tl.rounds.length], [SAMPLE_FACTS.players, SAMPLE_FACTS.rounds]);
  // the list of the Clips screen: the clips of a round that is one clip itself are in it
  const found = detectHighlights(tl), whole = new Set(found.filter((h) => h.kind === 'round').map((h) => `${h.slot}:${h.round}`));
  assert.equal(found.filter((h) => h.kind === 'round' || !whole.has(`${h.slot}:${h.round}`)).length, SAMPLE_FACTS.clips);
  const { players, rounds, clips, length } = SAMPLE_FACTS, word = (n: number) => ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'][n];
  assert.ok(SAMPLE_TEXT.toLowerCase().startsWith(`${word(rounds)} rounds on ${SAMPLE.map}, ${length} long. the program has found ${word(clips)} clips in them.`), SAMPLE_TEXT);
  // the launch check of a built program waits for the same
  assert.ok(readFileSync(path.join(ROOT, 'tools/smoke-report.ps1'), 'utf8').includes(`$sample = @{ players = ${players}; rounds = ${rounds}; clips = ${clips} }`));
  // the round clock runs from the first moment, which is in a freeze time
  assert.deepEqual([1, 20, 70].map((t) => tl.roundClockAt(t).phase), ['freeze', 'live', 'freeze']);
});

test('no name, ID or address of a player or a server is in it, and it asks no server for files', () => {
  const tl = open(bytes);
  assert.deepEqual(tl.players.map((p) => [p.name, p.names.length, p.steamId]), tl.players.map((_, i) => [NAMES[i], 1, null]));
  assert.equal(tl.players.length, 10);
  assert.deepEqual([tl.chat.length, tl.resources.downloadUrl, tl.info.serverName], [0, '', 'Sample match']);
  // addresses, Steam IDs and the marks of match plugins, also between the bytes
  assert.deepEqual(textsIn(bytes, ['.net/', '.com/', 'www.', 'discord', 'pug]', 'hltv.', 'amxx', '*sid', '*fid']), []);
  // every text that is left, but the names of messages, places and radio lines of the game, and of its files
  const usual = /^(#\w*|%!\w+|weapon_\w+|[A-Z][A-Za-z]{2,15}2?)$/, ours = new Set([...NAMES.map((n) => `\\name\\${n}\\model\\`), 'Sample match']);
  const left = textsLeft(bytes, () => true).filter((t) => !usual.test(t) && !ours.has(t.replace(/(\\model\\)\w+$/, '$1')));
  assert.deepEqual([...new Set(left.map((t) => t.trim()))].sort(), SAMPLE_WORDS);
  // every file it names is one that comes with the game: no folder of a server's own
  const own = neededFiles(tl.resources).filter((f) => !/^(maps\/de_inferno\.bsp|models\/([^/]+|player\/[^/]+\/[^/]+|shield\/[^/]+)\.mdl|sprites\/[^/]+\.spr|sound\/(ambience|buttons|common|debris|doors|events|garg|hostage|items|plats|player|radio|storm|vox|weapons|x)\/[^/]+\.wav)$/.test(f.path));
  assert.deepEqual(own.map((f) => f.path), []);
});

test('it is small, and the pictures of it are there', () => {
  assert.ok(packed.length < 1.5e6 && bytes.length < 10e6);
  for (const [url, size] of [[SAMPLE_LOOP, 500_000], [SAMPLE_PICTURE, 80_000]] as const) {
    const file = readFileSync(new URL(url));
    assert.ok(file.length > 1000 && file.length < size, `${url}: ${file.length}`);
  }
});

test('it is read like a demo of the list, whether the server unpacks it or not', async () => {
  const real = globalThis.fetch, asked: string[] = [];
  let answer: () => Response = () => new Response(new Uint8Array(packed));
  globalThis.fetch = (async (url: string) => { asked.push(url); return answer(); }) as typeof fetch;
  try {
    assert.deepEqual(await readSample(), bytes);
    answer = () => new Response(bytes.slice());
    assert.deepEqual(await downloadDemo(SAMPLE.path, () => {}, new AbortController().signal), bytes);
    assert.ok(asked.every((u) => u.endsWith('/assets/sample/sample-match.dem.gz')), asked.join());
    asked.length = 0;
    assert.equal(await fetchDemoSidecar(SAMPLE.path), null);
    assert.deepEqual(asked, []);
    answer = () => new Response('', { status: 404 });
    await assert.rejects(readSample(), /The sample match is missing\. Install the program again\./);
  } finally { globalThis.fetch = real; }
});

test('its path finds it again without the list; the others come from the list', async () => {
  const mine = { ...SAMPLE, path: 'D:\\demos\\Sample match.dem' };
  let lists = 0;
  const api = { demos: async () => { lists++; return [mine]; } };
  assert.deepEqual([await demoAt(api, SAMPLE.path), lists], [SAMPLE, 0]);
  assert.deepEqual([await demoAt(api, mine.path), await demoAt(api, 'D:\\gone.dem'), lists], [mine, null, 2]);
});

// ------------------------------------------------------------------ the tool

const encoder = new TextEncoder();
/** Messages: numbers are bytes, texts end with a 0. */
function message(...parts: (number | string | Uint8Array)[]): Uint8Array {
  const w = new MsgWriter();
  for (const p of parts) if (typeof p === 'number') w.u8(p); else if (typeof p === 'string') { w.bytes(encoder.encode(p)); w.u8(0); } else w.bytes(p);
  return w.finish();
}
const joined = (...parts: Uint8Array[]): Uint8Array => { const w = new MsgWriter(); for (const p of parts) w.bytes(p); return w.finish(); };

/** The demo with these messages at the end of its loading part and in the middle of the match. */
function withMessages(demo: Uint8Array, loading: Uint8Array, playback: Uint8Array): Uint8Array {
  const v = new DataView(demo.buffer), directory = v.getInt32(540, true), entry = (i: number) => directory + 4 + i * 92, LENGTH = 9 + P.INFO_SIZE + P.SEQINFO_SIZE;
  const [load, play] = [0, 1].map((i) => v.getInt32(entry(i) + 84, true));
  // a network frame somewhere behind the first one of the match (frames of the kinds 2 to 5 have a fixed length)
  let at = play;
  for (let n = 0; n < 200;) {
    const type = demo[at];
    if (type === 1 && ++n === 200) break;
    at += type === 1 ? LENGTH + 4 + v.getInt32(at + LENGTH, true) : type === 4 ? 9 + 32 : 9;
  }
  const end = (frame: number) => frame + LENGTH + 4 + v.getInt32(frame + LENGTH, true);
  const out = joined(demo.slice(0, end(load)), loading, demo.slice(end(load), end(at)), playback, demo.slice(end(at))), o = new DataView(out.buffer);
  o.setInt32(load + LENGTH, v.getInt32(load + LENGTH, true) + loading.length, true);
  o.setInt32(at + loading.length + LENGTH, v.getInt32(at + LENGTH, true) + playback.length, true);
  const moved = directory + loading.length + playback.length, place = (i: number) => moved + 4 + i * 92;
  o.setInt32(540, moved, true);
  o.setInt32(place(0) + 88, v.getInt32(entry(0) + 88, true) + loading.length, true);
  o.setInt32(place(1) + 84, play + loading.length, true);
  o.setInt32(place(1) + 88, v.getInt32(entry(1) + 88, true) + playback.length, true);
  return out;
}

test('the tool: the same match, and none of the texts that players and server left in it', () => {
  const names = ['Zdravko', 'Petronella', 'xXslayerXx', 'gurkensalat', 'Ære Øst', 'plutonium', 'mortadella', 'Каспер', 'vodkamartini', 'nobody99'];
  const made = makeDemo({ hltv: true, players: names }), id = new Uint8Array(16).fill(7), key = 'mysteryvalue', sid = '76561198012345678';
  const NAMED = 200, custom = (n: number, name: string, size: number): Uint8Array => message(39, n, size, joined(encoder.encode(name), new Uint8Array(16 - name.length)));
  const list = new MsgWriter();   // a second resource list, with files of the server's own in it
  list.u8(43); list.startBits(); list.bits(3, 12);
  for (const [i, file] of ['models/secretpack/v_usp_neon.mdl', 'models/secretpack/hat.mdl', 'models/v_ak47.mdl'].entries()) { list.bits(P.RT_MODEL, 4); list.bitString(file); list.bits(300 + i, 12); list.bits(9, 24); list.bits(0, 3); list.bit1(0); }
  list.bit1(0); list.endBits();
  const info = (slot: number, name: string): Uint8Array => message(13, slot - 1, 9, 0, 0, 0, `\\name\\${name}\\*sid\\${sid}\\model\\vipmodel99\\lang\\${key}`, id);
  const texts = joined(
    message(8, 'Server cfg by grandmaster'), message(9, 'connect 203.0.113.7:27015;setinfo pw hunter22'), message(26, 'brought to you by sponsorware'),
    message(56, 'http://files.secretserver.example/cstrike'), message(46, 2, 3, 'tempdecal.wad', 1, 0, 9, 0, 0, 0, 4, id),
    message(53, 3, 9, 0, encoder.encode('voicedata')), message(52, 'voice_speex', 5), message(58, 1, 0, 0, 0, 'cl_secretcvar'),
    message(23, 29, new Uint8Array(20), 'visit www.secretserver.example'),
    message(51, 1 + 12, 10, 'exec evil.cfg'.slice(0, 11)), info(3, 'renamedguy'));
  const game = joined(
    custom(NAMED, 'MOTD', 255), custom(NAMED + 1, 'HudText', 255), custom(NAMED + 2, 'SayText', 255), custom(NAMED + 3, 'TextMsg', 255), custom(NAMED + 4, 'ServerName', 255), custom(NAMED + 5, 'ClCorpse', 255),
    message(NAMED, 9, 'welcome!'), message(NAMED + 1, 10, 'clanwars!'), message(NAMED + 2, 14, 2, '%s', 'mybigchat'), message(NAMED + 3, 16, 4, '[#pug] R', 'secre'), message(NAMED + 4, 13, 'secretsrv #1'), message(NAMED + 5, 13, 'corpsemodel', 1));
  const loading = joined(texts, list.finish()), full = withMessages(made.bytes, loading, joined(game, texts, info(11, 'spectatorguy')));

  const secrets = [...names, made.server, sid, key, 'grandmaster', '203.0.113.7:27015', 'hunter22', 'sponsorware', 'files.secretserver.example', 'tempdecal', 'voicedata', 'voice_speex', 'cl_secretcvar', 'www.secretserver.example', 'exec evil', 'renamedguy', 'spectatorguy', 'welcome!', 'clanwars', 'mybigchat', '[#pug]', 'secretsrv', 'secretpack', 'vipmodel99', 'corpsemodel'];
  // (the check itself sees every one of them, also in the resource list, which is written bit by bit)
  const seen = textsIn(full, secrets);
  assert.deepEqual(secrets.filter((s) => !seen.includes(s)), []);
  const bare = withMessages(made.bytes, message(), message());
  assert.deepEqual(textsIn(bare, ['ZDRAVKO', 'Каспер', 'somebody else']), ['ZDRAVKO', 'Каспер']);

  const clean = cleanDemo(full, { server: 'Quiet place', fileOf: (name) => (name.startsWith('models/secretpack/v_usp') ? 'models/v_usp.mdl' : name.includes('secretpack') ? null : name) });
  assert.deepEqual(textsIn(clean.bytes, [...secrets, ...clean.secrets]), []);
  assert.deepEqual([...clean.files], [['models/secretpack/v_usp_neon.mdl', 'models/v_usp.mdl'], ['models/secretpack/hat.mdl', null]]);

  const [a, b] = [made.bytes, clean.bytes].map((x) => finalize(new DemoParser(x, {}).run(), 0));
  assert.deepEqual(b.players.map((p) => p.name), NAMES.slice(0, 10));
  assert.deepEqual(b.players.map((p) => [p.slot, p.team, p.steamId]), a.players.map((p) => [p.slot, p.team, null]));
  assert.deepEqual([b.info.serverName, b.info.mapName, b.info.frameCount, b.info.hltv], ['Quiet place', a.info.mapName, a.info.frameCount, true]);
  for (const what of ['rounds', 'kills', 'shots', 'sounds', 'effects', 'bombEvents'] as const) {
    const plain = (x: object[]) => x.map((o) => Object.fromEntries(Object.entries(o).filter(([k]) => !/name/i.test(k))));
    assert.ok(a[what].length, what);
    assert.deepEqual(plain(b[what]), plain(a[what]), what);
  }
  assert.deepEqual([b.chat.length, b.resources.downloadUrl], [0, '']);
});

test('the tool takes no demo that a player recorded himself, and none that it cannot read to the end', () => {
  const options = { server: 'x', fileOf: (name: string) => name };
  assert.throws(() => cleanDemo(makeDemo().bytes, options), /Only a demo of an HLTV/);
  // (what comes after a message that is not one could be anything)
  const odd = withMessages(makeDemo({ hltv: true }).bytes, message(), message(63, 'who knows'));
  assert.throws(() => cleanDemo(odd, options), /cannot be read/);
});
