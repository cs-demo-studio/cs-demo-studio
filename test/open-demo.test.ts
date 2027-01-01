// Opens a made-up demo (test/made-up-demo.ts) with the real parser and checks what a person would see of
// it: map, players, rounds, kills, scoreboard, HUD, where everybody is, and the clips. As recorded by a
// player and by an HLTV proxy, damaged, cut off, and cut with the program's own demo writer. No game needed.
//   node test/open-demo.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DemoTimeline, Vec3 } from '../src/contract/types.ts';
import type { TimelineData } from '../src/contract/modules.ts';
import { killsByRound } from '../src/demo/analysis.ts';
import { createTimeline, parseDemo } from '../src/demo/index.ts';
import { DemoParser } from '../src/demo/parser.ts';
import { trimDemo } from '../src/demo/writer.ts';
import { detectHighlights } from '../src/highlights/detect.ts';
import { carries } from '../src/hud/hud.ts';
import { DEFAULT_SHOWS, makeDemo, type MadeUpDemo } from './made-up-demo.ts';
import { tidy } from './tidy.ts';

const T = [1, 2, 3, 4, 5], CT = [6, 7, 8, 9, 10];
/** Delta recorded the default match himself. */
const RECORDER = 4;
const GOLF = 'Golf with a name of 31 letters.';
const NAMES = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot', GOLF, 'Hotel', 'India', 'Juliett'];

function open(bytes: Uint8Array): DemoTimeline {
  const tl = createTimeline(parseDemo(bytes, { fileName: 'made-up.dem' }));
  tl.setInterp?.(0.01);
  return tl;
}
const stats = (bytes: Uint8Array) => (parseDemo(bytes) as unknown as { stats: { errors: number; userMsgErrors: number; missingDeltaBase: number } }).stats;

const own = makeDemo(), hltv = makeDemo({ hltv: true });
const BOTH: [string, MadeUpDemo, DemoTimeline][] = [["a player's recording", own, open(own.bytes)], ['an HLTV demo', hltv, open(hltv.bytes)]];
const ownTl = BOTH[0][2], hltvTl = BOTH[1][2];

const distance = (a: Vec3, b: Vec3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
/** How far off the place of a fallen player may be. The game of a player who records looks through other
 *  eyes from the moment he dies, so his own body is kept where the frame before had it. */
const slack = (tl: DemoTimeline, slot: number): number => (slot === tl.info.recorderSlot ? 7 : 0.1);
const near = (a: number, b: number, eps: number, what: string): void => assert.ok(Math.abs(a - b) <= eps, `${what}: ${a}, expected ${b}`);
/** The kills as the kill feed tells them, `shift` seconds later. */
const feed = (tl: DemoTimeline, shift = 0): string[] => tl.kills.map((k) => `${(k.time + shift).toFixed(2)} ${k.killerName || 'nobody'} ${k.weapon}${k.headshot ? ' headshot' : ''} ${k.victimName}`);
/** The clips without the whole rounds: what versions before 3.5 found. */
const clips = (tl: DemoTimeline, shift = 0, rounds = false) => detectHighlights(tl, null).filter((h) => (h.kind === 'round') === rounds).map((h) => [h.playerName, h.badges.join(' + '), +(h.start + shift).toFixed(2), +(h.end + shift).toFixed(2)]);

const FEED = [
  `8.00 Alpha ak47 headshot Foxtrot`, `10.50 Hotel m4a1 Charlie`, `12.00 Alpha ak47 ${GOLF}`, `15.00 Alpha ak47 headshot Hotel`, `18.00 Bravo ak47 India`, `21.00 Delta ak47 Juliett`,
  `36.00 Bravo ak47 Foxtrot`, `38.00 Hotel m4a1 Charlie`, `40.00 Echo ak47 Hotel`, `42.00 India usp Delta`, `44.00 Alpha ak47 India`, `46.00 Juliett m4a1 Alpha`,
  `49.00 Bravo ak47 Juliett`, `52.00 ${GOLF} m4a1 Echo`, `55.00 ${GOLF} m4a1 Bravo`,
  `68.00 Delta deagle headshot India`, `75.00 Foxtrot usp Bravo`, `80.00 Echo ak47 Foxtrot`,
  `96.00 Charlie grenade ${GOLF}`, `99.00 Juliett knife Echo`, `102.00 India usp Alpha`, `105.00 Foxtrot m4a1 Bravo`, `107.00 Hotel m4a1 Delta`, `111.50 Juliett m4a1 Charlie`,
];
const CLIPS = [['Alpha', '3K', 5, 18], [GOLF, '1v2 clutch + 2K', 46, 58], ['Delta', 'Headshot', 65, 71]];
/** Two plain kills far apart in one round: together they are a clip. */
const ROUNDS = [['Bravo', '2K', 33, 52], ['Juliett', '2K', 96, 114.5]];

test('the made-up demo is small and always the same', () => {
  assert.ok(own.bytes.length > 1e6 && own.bytes.length < 4e6, `${own.bytes.length} bytes`);
  assert.deepEqual(makeDemo().bytes, own.bytes);
  assert.equal(new TextEncoder().encode(GOLF).length, 31, 'the longest name the game has room for');
});

for (const [kind, demo, tl] of BOTH) {
  test(`${kind}: every message is read, and every update finds the one it builds on`, () => {
    const s = stats(demo.bytes);
    assert.deepEqual([s.errors, s.userMsgErrors, s.missingDeltaBase], [0, 0, 0]);
    assert.deepEqual([tl.info.cutOff, tl.info.skippedBytes], [false, 0]);
  });

  test(`${kind}: map, server and length`, () => {
    const i = tl.info;
    assert.deepEqual([i.mapName, i.gameDir, i.serverName, i.netProtocol, i.skyName, i.maxClients], ['de_dust2', 'cstrike', 'Made-up server', 48, 'des', 32]);
    assert.deepEqual([i.hltv, i.recorderSlot], kind === 'an HLTV demo' ? [true, 0] : [false, RECORDER]);
    assert.deepEqual(i.sky, { color: [255, 255, 200], vec: [0.5, 0.5, Math.fround(-0.7)] }, 'the sun');
    assert.deepEqual([i.startTime, i.frameCount], [0, 3600]);
    near(i.endTime, 120 - 1 / 30, 1e-4, 'end');
  });

  test(`${kind}: the players with names, teams and models`, () => {
    assert.deepEqual(tl.players.map((p) => [p.slot, p.userId, p.name, p.team, p.coverage]), NAMES.map((name, i) => [i + 1, 101 + i, name, i < 5 ? 'T' : 'CT', 1]));
    assert.equal(tl.players.length, DEFAULT_SHOWS.players);
    assert.deepEqual(tl.players.filter((p) => p.isRecorder).map((p) => p.name), tl === ownTl ? ['Delta'] : []);
    const at = tl.sample(10);
    assert.deepEqual(at.players.map((p) => p.slot), [...T, ...CT]);
    assert.equal(at.players[0].model, 'models/player/terror/terror.mdl');
    assert.equal(at.players[5].model, 'models/player/gsg9/gsg9.mdl');
  });

  test(`${kind}: the rounds with start, freeze end, end, winner and score`, () => {
    assert.deepEqual(
      tl.rounds.map((r) => [r.number, r.liveNumber, r.startTime, r.freezeEndTime, r.endTime, r.winner, r.reason, r.scoreT, r.scoreCT, r.bombPlantTime]),
      [
        [1, 1, 0, 3, 21, 'T', '#Terrorists_Win', 1, 0, null],
        [2, 2, 30, 33, 55, 'CT', '#CTs_Win', 1, 1, null],
        [3, 3, 60, 63, 84, 'T', '#Target_Bombed', 2, 1, 70],
        [4, 4, 90, 93, 111.5, 'CT', '#CTs_Win', 2, 2, null],
      ],
    );
    assert.equal(tl.rounds.length, DEFAULT_SHOWS.rounds);
    assert.deepEqual([20, 22, 56, 85, 119].map((t) => tl.teamScoreAt?.(t)), [{ T: 0, CT: 0 }, { T: 1, CT: 0 }, { T: 1, CT: 1 }, { T: 2, CT: 1 }, { T: 2, CT: 2 }]);
    const clock = (t: number) => { const c = tl.roundClockAt(t); return [c.round?.number, c.phase, Math.round(c.secondsLeft)]; };
    assert.deepEqual([1, 3, 20, 25, 72].map(clock), [[1, 'freeze', 2], [1, 'live', 105], [1, 'live', 88], [1, 'over', 87], [3, 'bomb', 12]]);
  });

  test(`${kind}: the kills with names, weapon, headshot and place`, () => {
    assert.deepEqual(feed(tl), FEED);
    for (const k of tl.kills) {
      assert.deepEqual([k.killerTeam, k.victimTeam, k.teamKill, k.round], [k.killer < 6 ? 'T' : 'CT', k.victim < 6 ? 'T' : 'CT', false, Math.floor(k.time / 30) + 1]);
      assert.ok(distance(k.victimOrigin!, demo.placeOf(k.victim, k.time)) < slack(tl, k.victim), `victim at ${k.time}`);
      assert.ok(distance(k.killerOrigin!, demo.placeOf(k.killer, k.time)) < 0.1, `killer at ${k.time}`);
    }
    assert.deepEqual(killsByRound(tl, 1).map((r) => [r.kills, r.headshots, r.label, r.died]), [[3, 2, '3K', false], [1, 0, '', true], [0, 0, '', false], [0, 0, '', true]]);
  });

  test(`${kind}: the scoreboard and who is alive`, () => {
    const score = (t: number) => tl.players.map((p) => { const s = tl.scoreInfoAt!(p.slot, t)!; return `${s.frags}-${s.deaths}`; }).join(' ');
    assert.equal(score(1), '0-0 0-0 0-0 0-0 0-0 0-0 0-0 0-0 0-0 0-0');
    assert.equal(score(29), '3-0 1-0 0-1 1-0 0-0 0-1 0-1 1-1 0-1 0-1');
    assert.equal(score(119), '4-2 3-3 1-3 2-2 2-2 2-3 2-2 3-2 2-3 3-2');
    assert.deepEqual([tl.aliveAt('T', 2), tl.aliveAt('CT', 2)], [T, CT]);
    assert.deepEqual([tl.aliveAt('T', 49.5), tl.aliveAt('CT', 49.5)], [[2, 5], [7]]);
    assert.deepEqual([tl.aliveAt('T', 56), tl.aliveAt('CT', 56)], [[], [7]]);
    assert.deepEqual([tl.aliveAt('T', 61), tl.aliveAt('CT', 61)], [T, CT], 'everybody is back in the next round');
  });

  test(`${kind}: everybody is where he was, moves, and lies where he fell`, () => {
    // in a player's own recording the game draws the others an update and a bit behind
    const behind = (slot: number) => (tl === ownTl && slot !== RECORDER ? 0.04 : 0);
    for (const t of [1.5, 4, 6.5, 13, 34.2, 47, 64, 78, 95]) {
      for (const p of tl.sample(t).players) {
        if (!p.present) continue;
        const most = p.alive ? 0.5 : slack(tl, p.slot);
        assert.ok(distance(p.origin, demo.placeOf(p.slot, t - behind(p.slot))) < most, `player ${p.slot} at ${t}: ${p.origin}`);
      }
    }
    for (const slot of [...T, ...CT]) {
      const from = tl.playerAt(slot, 3)!, to = tl.playerAt(slot, 4.6)!;
      assert.ok(distance(from.origin, to.origin) > 100, `player ${slot} runs`);
      assert.ok(Math.hypot(...tl.playerAt(slot, 6)!.velocity) > 70, `player ${slot} has a speed`);
      assert.ok(tl.playerAt(slot, 7)!.distance > tl.playerAt(slot, 5)!.distance + 150, `player ${slot} covers ground`);
      const way = Array.from({ length: 240 }, (_, i) => tl.playerAt(slot, i / 2)!.distance);
      assert.ok(way.every((d, i) => !i || d >= way[i - 1]), `the way of player ${slot} never gets shorter`);
      assert.equal(tl.playerAt(slot, 7)!.ducking, false);
    }
    if (tl === hltvTl) assert.deepEqual([7.9, 8].map((t) => tl.playerAt(6, t)!.sequence), [33, 104], 'he falls the moment he is hit');
    const dead = tl.playerAt(6, 20)!;
    assert.deepEqual([dead.alive, dead.sequence, dead.gaitSequence, dead.weapon], [false, 104, 0, null], 'fallen, hit in the head');
    assert.ok(distance(dead.origin, demo.placeOf(6, 8)) < 0.1);
    const doing = (slot: number, t: number) => { const p = tl.playerAt(slot, t)!; return [p.alive, p.sequence, p.gaitSequence, p.frameRate, p.weapon]; };
    assert.deepEqual([1, 7].map((slot) => doing(slot, 7)), [[true, 80, 4, 1, 'ak47'], [true, 33, 4, 1, 'm4a1']]);
    assert.deepEqual(doing(2, 1), [true, 80, 1, 1, 'ak47'], 'he stands until the freeze time is over');
    assert.deepEqual([tl.playerAt(4, 67)!.weapon, tl.playerAt(10, 98)!.weapon, tl.playerAt(3, 95)!.weapon], ['deagle', 'knife', 'hegrenade']);
    // the shooter looks at the player he hits
    for (const k of tl.kills) {
      const a = demo.placeOf(k.killer, k.time), b = demo.placeOf(k.victim, k.time), yaw = (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI;
      const off = ((tl.playerAt(k.killer, k.time + behind(k.killer))!.viewAngles[1] - yaw + 540) % 360) - 180;
      near(off, 0, 1, `kill at ${k.time}, degrees off`);
    }
  });

  test(`${kind}: the bomb, shots, sounds, blood and chat`, () => {
    const at = demo.placeOf(2, 70);
    assert.deepEqual(tl.bombEvents.map((b) => [b.time, b.type, b.slot]), [[70, 'planted', 2], [84, 'exploded', null]]);
    for (const b of tl.bombEvents) near(distance(b.origin!, [at[0], at[1], 0]), 0, 0.2, `where it was ${b.type}`);
    assert.deepEqual([69, 71, 83, 85].map((t) => tl.sample(t).entities.map((e) => `${e.index} ${e.kind} ${e.model}`)), [[], ['40 studio models/w_c4.mdl'], ['40 studio models/w_c4.mdl'], []]);
    assert.deepEqual([65, 71].map((t) => carries(tl.playerAt(2, t)).bomb), [true, false]);
    assert.ok(tl.effects.some((e) => e.type === 'bomb_explosion' && e.time === 84));

    const shots = tl.kills.filter((k) => k.weapon !== 'grenade');
    assert.deepEqual(tl.shots.map((s) => [s.time, s.slot, s.weapon]), shots.map((k) => [k.time, k.killer, k.weapon]));
    for (const s of tl.shots) {
      assert.ok(distance(s.origin, demo.placeOf(s.slot, s.time)) < 0.1, `shot at ${s.time}`);
      near(s.spread![0], 0.02, 1e-6, 'spread');
      near(s.spread![1], -0.01, 1e-6, 'spread');
      assert.deepEqual(s.punch, [1.5, 0]);
    }
    assert.deepEqual(tl.sounds.map((s) => [s.time, s.entity, s.sample]), tl.kills.map((k) => [k.time, k.victim, 'player/die1.wav']));
    for (const s of tl.sounds) assert.ok(distance(s.origin!, demo.placeOf(s.entity, s.time)) < 0.2, `sound at ${s.time}`);
    const blood = tl.effects.filter((e) => e.type === 'blood');
    assert.deepEqual(blood.map((e) => e.time), tl.kills.map((k) => k.time));
    assert.deepEqual(blood[0].data, { te: 'sprite', sprite: 'sprites/bloodspray.spr', drop: 'sprites/blood.spr', color: 247, scale: 14 });

    assert.deepEqual(tl.chat.map((c) => [tl.nameAt(c.slot, c.time), c.text, c.dead, c.teamOnly]), [['Juliett', 'gg', false, false]]);
    assert.deepEqual(tl.textMessages!.map((m) => [m.time, m.place, m.args[0]]), [
      [21, 'center', '#Terrorists_Win'], [55, 'center', '#CTs_Win'], [70, 'center', '#Bomb_Planted'], [84, 'center', '#Target_Bombed'], [111.5, 'center', '#CTs_Win'],
    ]);
    const GO = '%!MRAD_LOCKNLOAD', T_WIN = '%!MRAD_terwin', CT_WIN = '%!MRAD_ctwin';
    assert.deepEqual(tl.audioMessages!.map((m) => [m.time, m.sound]), [
      [3, GO], [21, T_WIN], [33, GO], [55, CT_WIN], [63, GO], [70, '%!MRAD_BOMBPL'], [84, T_WIN], [93, GO], [111.5, CT_WIN],
    ]);
  });

  test(`${kind}: the clips the search finds`, () => {
    assert.deepEqual([clips(tl), clips(tl, 0, true)], [CLIPS, ROUNDS]);
    const all = detectHighlights(tl, null), found = all.filter((h) => h.kind !== 'round');
    assert.equal(all.length, DEFAULT_SHOWS.clips);
    // saved edits are kept under these ids
    assert.deepEqual(found.map((h) => h.id), ['auto:1:1:multi:8.00', 'auto:7:2:clutch:52.00', 'auto:4:3:special:68.00']);
    assert.deepEqual(found.map((h) => [h.kind, h.liveRound, h.coverage]), [['multi', 1, 1], ['clutch', 2, 1], ['special', 3, 1]]);
    assert.deepEqual(found[0].kills.map((k) => [k.time, k.victim, k.weapon, k.tags]), [[8, 6, 'ak47', ['headshot']], [12, 7, 'ak47', []], [15, 8, 'ak47', ['headshot']]]);
  });

  test(`${kind}: a copy with rubbish in the middle loses nothing but the damaged moment`, () => {
    // 3000 bytes are five frames: at moments without a kill or a round change
    const FILLS: [string, (i: number) => number][] = [['rubbish', (i) => (i * 37 + (i >> 5)) & 255], ['zeros', () => 0], ['ones', () => 255]];
    for (const [what, fill] of FILLS) {
      for (const at of [5.5, 25, 47.5, 58.5, 88, 116]) {
        const bad = demo.bytes.slice(), from = Math.round((demo.bytes.length * at) / 120);
        for (let i = 0; i < 3000; i++) bad[from + i] = fill(i);
        const d = open(bad), name = `${what} at ${at} s`;
        assert.ok(d.info.skippedBytes! >= 2000 && d.info.skippedBytes! < 6000, `${name}: ${d.info.skippedBytes} bytes skipped`);
        assert.deepEqual(feed(d), FEED, name);
        assert.deepEqual(clips(d), CLIPS, name);
        assert.deepEqual(d.rounds.map((r) => [r.startTime, r.endTime, r.winner]), tl.rounds.map((r) => [r.startTime, r.endTime, r.winner]), name);
        near(d.info.recordedEnd!, tl.info.recordedEnd!, 1e-6, name);
        // Where the living walk is sent with every step. What did not change since the lost frames (a
        // height on flat ground, a weapon) is not sent again, so that is not asked for here.
        for (const p of d.sample(118.5).players) {
          const [x, y] = tl.playerAt(p.slot, 118.5)!.origin;
          if (p.alive && p.present) near(Math.hypot(p.origin[0] - x, p.origin[1] - y), 0, 1, `${name}: player ${p.slot}`);
        }
      }
    }
  });

  test(`${kind}: a recording that was never closed plays up to where it stops`, () => {
    // the game writes the place of the directory last: 0 until then
    const unclosed = (length: number): DemoTimeline => {
      const copy = demo.bytes.slice(0, length);
      new DataView(copy.buffer).setInt32(540, 0, true);
      return open(copy);
    };
    const whole = unclosed(demo.bytes.length);
    assert.equal(whole.info.cutOff, true);
    assert.deepEqual(feed(whole), FEED);
    assert.deepEqual(clips(whole), CLIPS);

    // three lengths in a row, so that at least two of them end inside a frame
    for (const length of [0, 100, 300].map((more) => Math.round((demo.bytes.length * 72) / 120) + more)) {
      const part = unclosed(length), { endTime, cutOff, skippedBytes } = part.info;
      assert.deepEqual([cutOff, skippedBytes], [true, 0]);
      near(endTime, 72, 1.5, 'the end');
      assert.deepEqual(feed(part), FEED.slice(0, 16));
      assert.deepEqual(clips(part), CLIPS);
      assert.deepEqual(part.rounds.map((r) => [r.startTime, r.winner]), [[0, 'T'], [30, 'CT'], [60, null]]);
      for (const slot of [1, 4, 7]) assert.ok(distance(part.playerAt(slot, 71)!.origin, tl.playerAt(slot, 71)!.origin) < 0.01);
    }
  });

  test(`${kind}: a part cut out with the program's own writer has the same kills at the shifted times`, () => {
    for (const [start, end] of [[45, 58], [50, 75], [0, 16], [100, 130]]) {
      const cut = trimDemo(demo.bytes, { start, end }), part = open(cut.bytes), name = `${start} to ${end} s`;
      const s = stats(cut.bytes);
      assert.deepEqual([cut.problems, s.errors, s.userMsgErrors, s.missingDeltaBase], [0, 0, 0, 0], name);
      assert.deepEqual([part.info.cutOff, part.info.mapName, part.info.serverName, part.info.hltv], [false, 'de_dust2', 'Made-up server', tl.info.hltv], name);
      near(cut.offset, start, 0.04, name);
      near(part.info.recordedEnd! + cut.offset, Math.min(end, tl.info.recordedEnd!), 0.04, name);
      assert.deepEqual(feed(part, cut.offset), FEED.filter((line) => Number.parseFloat(line) >= start && Number.parseFloat(line) <= end), name);
      assert.deepEqual(part.players.map((p) => [p.slot, p.name, p.team]), tl.players.map((p) => [p.slot, p.name, p.team]), name);
      // the first moment and one in the middle: who lives, the scoreboard, where everybody is
      for (const t of [0.1, 6]) {
        const then = t + cut.offset;
        for (const team of ['T', 'CT'] as const) assert.deepEqual(part.aliveAt(team, t), tl.aliveAt(team, then), `${name}: alive at ${then}`);
        assert.deepEqual(part.teamScoreAt?.(t), tl.teamScoreAt?.(then), name);
        for (const p of part.sample(t).players) {
          const q = tl.playerAt(p.slot, then)!;
          assert.deepEqual(part.scoreInfoAt?.(p.slot, t), tl.scoreInfoAt?.(p.slot, then), `${name}: score of player ${p.slot}`);
          // a recording that starts while its player is dead does not know where he fell
          if (p.slot === tl.info.recorderSlot && !q.alive) continue;
          assert.deepEqual([p.present, p.sequence, p.weapon, p.model], [q.present, q.sequence, q.weapon, q.model], `${name}: player ${p.slot}`);
          assert.ok(distance(p.origin, q.origin) < 1, `${name}: place of player ${p.slot}`);
        }
      }
    }
    // the clutch is still one, and a round that starts inside starts at the same moment
    const clutch = trimDemo(demo.bytes, { start: 45, end: 58 });
    assert.deepEqual(clips(open(clutch.bytes), clutch.offset), [CLIPS[1]]);
    const across = trimDemo(demo.bytes, { start: 50, end: 75 });
    assert.deepEqual(open(across.bytes).rounds.map((r) => [Math.round(r.startTime + across.offset), Math.round(r.freezeEndTime + across.offset), r.winner]), [[50, 50, 'CT'], [60, 63, null]]);
  });
}

test('a demo with an older network protocol says so, and a file that is no demo, too', () => {
  const old = own.bytes.slice();
  new DataView(old.buffer).setInt32(12, 47, true);
  assert.throws(() => parseDemo(old), { message: 'This demo has the network protocol 47, from before the update of October 2008. The program only opens demos with the protocol 48.' });
  assert.throws(() => parseDemo(new TextEncoder().encode('a letter')), { message: 'This is not a demo of Counter-Strike 1.6.' });
});

test('who is alive is also known from the kills and the round starts alone', () => {
  // the same demo with the status messages under a name nobody knows
  const bytes = own.bytes.slice(), name = [...new TextEncoder().encode('ScoreAttrib')];
  const at = bytes.findIndex((_, i) => name.every((c, k) => bytes[i + k] === c));
  bytes[at] = 'X'.charCodeAt(0);
  const tl = open(bytes);
  assert.equal(tl.playerAt(2, 65)!.hasBomb, false, 'the status messages are gone');
  for (const t of [2, 9, 29, 31, 49.5, 56, 61, 76, 119]) assert.deepEqual([tl.aliveAt('T', t), tl.aliveAt('CT', t)], [ownTl.aliveAt('T', t), ownTl.aliveAt('CT', t)], `at ${t}`);
  assert.deepEqual(clips(tl), CLIPS);
});

test("a player's recording: the part cut out carries his guns on", () => {
  // nothing in the program reads these records, the game does when it plays the part
  class Weapons extends DemoParser {
    seen = new Map<string, string>();
    protected override netFrame(q: number, time: number): void {
      super.netFrame(q, time);
      const guns = this.wRing[this.incomingSeq & 255]?.map((r, id) => (r ? `${id}: ${[...r]}` : '')).filter(Boolean).join(' ');
      if (this.inPlayback) this.seen.set(this.serverTime.toFixed(3), guns ?? '');
    }
  }
  const read = (bytes: Uint8Array) => { const p = new Weapons(bytes); p.run(); return p.seen; };
  const all = read(own.bytes), part = read(trimDemo(own.bytes, { start: 62, end: 72 }).bytes);
  // number 26, the Desert Eagle, and 28, the AK-47: rounds in the clip and once more the number
  assert.deepEqual(['1007.000', '1025.000', '1062.000', '1071.000'].map((t) => all.get(t)), ['26: 7,26,0 28: 30,28,0', '26: 7,26,0 28: 29,28,0', '26: 7,26,0 28: 30,28,0', '26: 6,26,0 28: 30,28,0']);
  assert.ok(part.size > 300);
  for (const [t, guns] of part) assert.equal(guns, all.get(t), `server time ${t}`);
});

test("a player's recording: his own HUD, his eyes, and what he could not see", () => {
  const hud = (t: number) => { const h = ownTl.recorderHudAt(t)!; return [h.health, h.armor, h.money, h.weapon, h.clip, h.reserve]; };
  assert.deepEqual(hud(5), [100, 100, 800, 'ak47', 30, 90]);
  assert.deepEqual(hud(22), [100, 100, 1100, 'ak47', 29, 90], 'he has killed Juliett');
  assert.deepEqual(hud(31), [100, 100, 1100, 'ak47', 30, 90], 'a full clip in the next round');
  assert.equal(hud(43)[0], 0);
  assert.deepEqual([hud(66), hud(69)], [[100, 100, 1100, 'deagle', 7, 90], [100, 100, 1400, 'ak47', 30, 90]], 'the pistol for one shot');
  const eyes = ownTl.sample(7).pov!, me = own.placeOf(RECORDER, 7);
  assert.deepEqual([eyes.viewModel, eyes.spectating, eyes.viewEntity, eyes.fov], ['models/v_ak47.mdl', false, RECORDER, 90]);
  assert.ok(distance(eyes.origin, [me[0], me[1], me[2] + 17]) < 5, 'the camera is in his head');
  assert.equal(ownTl.sample(66).pov!.viewModel, 'models/v_deagle.mdl');

  // Dead from 42 on: he watches Alpha, whose health the game then tells him, and Bravo when Alpha dies
  // too. His game says that he is where they are; his body stays where he fell.
  const dead = ownTl.sample(43).pov!, alpha = own.placeOf(1, 43);
  assert.deepEqual([dead.spectating, dead.viewEntity, ownTl.healthAt(1, 43), ownTl.healthAt(5, 43)], [true, 1, 100, null]);
  assert.ok(distance(dead.origin, [alpha[0], alpha[1], alpha[2] + 17]) < 5);
  assert.deepEqual([47, 56].map((t) => ownTl.sample(t).pov!.viewEntity), [2, 7]);
  assert.deepEqual([43, 47, 56].map((t) => distance(ownTl.playerAt(RECORDER, t)!.origin, own.placeOf(RECORDER, 42)) < 7), [true, true, true]);
  assert.equal(ownTl.sample(61).pov!.spectating, false, 'alive again in the next round');

  // the other team comes into view when the freeze time is over; until then its players keep their place
  assert.deepEqual([1, 31, 61].map((t) => ownTl.sample(t).players.filter((p) => p.present).map((p) => p.slot)), [T, T, T]);
  assert.deepEqual(ownTl.sample(3.1).players.filter((p) => p.present).map((p) => p.slot), [...T, ...CT]);
  assert.ok(distance(ownTl.playerAt(6, 31)!.origin, own.placeOf(6, 29)) < 0.1);
});

test("an HLTV demo: no own view, everybody in every frame, and everybody's health", () => {
  assert.equal(hltvTl.recorderHudAt(5), null);
  assert.equal(hltvTl.sample(5).pov, null);
  assert.ok([1, 31, 61, 119].every((t) => hltvTl.sample(t).players.every((p) => p.present)));
  assert.deepEqual([6, 9].map((slot) => hltvTl.healthAt(slot, 20)), [0, 0]);
  assert.deepEqual([1, 10].map((slot) => hltvTl.healthAt(slot, 20)), [100, 100]);
});

test('the worker hands the page the same demo, with its progress', async () => {
  // the page's side of src/demo/client.ts: a message in, messages out, the arrays handed over
  const got: { type: string; f?: number; data?: TimelineData; message?: string }[] = [];
  const scope = { onmessage: null as ((ev: unknown) => void) | null, postMessage: (m: never, transfer?: ArrayBuffer[]) => { got.push(structuredClone(m, { transfer })); } };
  (globalThis as { self?: unknown }).self = scope;
  try { await import('../src/demo/worker.ts'); } finally { delete (globalThis as { self?: unknown }).self; }
  scope.onmessage!({ data: { bytes: own.bytes.slice(), fileName: 'made-up.dem' } });
  const last = got.pop()!, steps = got.map((m) => m.f!);
  assert.ok(steps.length > 20 && steps.every((f, i) => i === 0 || f >= steps[i - 1]) && steps.at(-1) === 1, 'progress goes up to 1');
  assert.equal(last.type, 'done');
  const tl = createTimeline(last.data!);
  assert.equal(tl.info.fileName, 'made-up.dem');
  assert.deepEqual(feed(tl), FEED);
  assert.deepEqual(clips(tl), CLIPS);
  tl.setInterp?.(0.01);
  assert.deepEqual([tl.sample(50), tl.sample(72.3), tl.recorderHudAt(50)], [ownTl.sample(50), ownTl.sample(72.3), ownTl.recorderHudAt(50)]);
  // a file that is no demo comes back as an error, not as silence
  scope.onmessage!({ data: { bytes: new TextEncoder().encode('This is a letter, not a demo.'), fileName: 'letter.dem' } });
  assert.equal(got.at(-1)!.type, 'error');
  assert.ok(got.at(-1)!.message);
});

test('other matches: map, players, rounds, team kills and falls', () => {
  const names = ['Ære', 'Zoë 2', 'ÆØÅæøåÆØÅæøå', 'solo'];
  const demo = makeDemo({
    map: 'de_nuke', seconds: 40, rounds: 2, fps: 20, players: names,
    kills: [
      { time: 6.52, killer: 1, victim: 2 }, { time: 9, killer: 0, victim: 3, weapon: 'world' }, { time: 11, killer: 4, victim: 1, weapon: 'awp', headshot: true },
      { time: 30, killer: 2, victim: 3, weapon: 'usp' },
    ],
  });
  const tl = open(demo.bytes);
  assert.deepEqual([tl.info.mapName, tl.info.frameCount], ['de_nuke', 800]);
  assert.deepEqual(tl.players.map((p) => [p.name, p.team]), [['Ære', 'T'], ['Zoë 2', 'T'], ['ÆØÅæøåÆØÅæøå', 'CT'], ['solo', 'CT']]);
  assert.deepEqual(feed(tl), ['6.50 Ære ak47 Zoë 2', '9.00 nobody world ÆØÅæøåÆØÅæøå', '11.00 solo awp headshot Ære', '30.00 Zoë 2 usp ÆØÅæøåÆØÅæøå']);
  assert.deepEqual(tl.kills.map((k) => k.teamKill), [true, false, false, false]);
  assert.deepEqual(tl.players.map((p) => tl.scoreInfoAt!(p.slot, 39)), [{ frags: -1, deaths: 1 }, { frags: 1, deaths: 1 }, { frags: 0, deaths: 2 }, { frags: 1, deaths: 0 }]);
  assert.deepEqual(tl.rounds.map((r) => [r.startTime, r.freezeEndTime, r.endTime, r.winner, r.reason]), [[0, 3, 11, 'CT', '#CTs_Win'], [20, 23, 35, 'CT', '#Target_Saved']]);
  // the last man of a team that wins, in the second round without a kill of his own
  assert.deepEqual(clips(tl), [['solo', '1v1 clutch', 6, 14], ['solo', '1v2 clutch', 27, 38]]);

  // a bomb that goes off, and one that is planted in a round won before that: its clock runs like the first
  const bombs = open(makeDemo({ seconds: 60, rounds: 2, players: names, plants: [{ time: 8, slot: 1 }, { time: 40, slot: 2 }], kills: [{ time: 44, killer: 1, victim: 3 }, { time: 45, killer: 1, victim: 4 }] }).bytes);
  assert.deepEqual(bombs.rounds.map((r) => [r.bombPlantTime, r.endTime, r.winner, r.reason]), [[8, 22, 'T', '#Target_Bombed'], [40, 45, 'T', '#Terrorists_Win']]);
  assert.deepEqual([12, 42, 46].map((t) => { const c = bombs.roundClockAt(t); return [c.phase, Math.round(c.secondsLeft)]; }), [['bomb', 10], ['bomb', 12], ['over', 0]]);

  // the last of them recorded it, for want of a fourth player; another one when asked for
  assert.deepEqual([names.slice(0, 2), names].map((players) => open(makeDemo({ players, seconds: 20, rounds: 1 }).bytes).info.recorderSlot), [2, 4]);
  assert.equal(open(makeDemo({ seconds: 20, rounds: 1, recorder: 9 }).bytes).info.recorderSlot, 9);

  assert.throws(() => makeDemo({ players: ['a', 'x'.repeat(32)] }), /31 bytes/);
  assert.throws(() => makeDemo({ recorder: 11 }), /no player 11/);
  assert.throws(() => makeDemo({ kills: [{ time: 5, killer: 1, victim: 6 }, { time: 6, killer: 2, victim: 6 }] }), /dead already/);
  assert.throws(() => makeDemo({ kills: [{ time: 31, killer: 1, victim: 6 }] }), /freeze time/);
  assert.throws(() => makeDemo({ restarts: [4] }), /no round follows/);
  assert.throws(() => makeDemo({ swap: 5 }), /cannot change in round 5/);
  assert.throws(() => makeDemo({ plants: [{ time: 40, slot: 1, defused: 39 }] }), /defused before it is planted/);
  assert.throws(() => makeDemo({ restarts: [1] }), /won before/, 'the default match has a winner in every round');
});

for (const hltv of [false, true]) {
  test(`a match as pug servers play it, ${hltv ? 'an HLTV demo' : "a player's recording"}: warm-up, a defused bomb, half time`, () => {
    // The warm-up ends with a restart. After two rounds the sides change, the game is restarted once
    // more, and the server gets the score back.
    const demo = makeDemo({
      hltv, seconds: 180, rounds: 6, restarts: [1, 4], swap: 4, recorder: 2, players: NAMES.slice(0, 6), plants: [{ time: 38, slot: 1, defused: 47 }],
      kills: [
        { time: 10, killer: 1, victim: 4 }, { time: 12, killer: 1, victim: 5, headshot: true },
        { time: 70, killer: 6, victim: 1, weapon: 'm4a1' }, { time: 72, killer: 6, victim: 2, weapon: 'm4a1' }, { time: 75, killer: 6, victim: 3, weapon: 'm4a1' },
        { time: 130, killer: 1, victim: 4 }, { time: 131, killer: 2, victim: 5, weapon: 'usp' }, { time: 135, killer: 1, victim: 6 },
        { time: 160, killer: 5, victim: 5, weapon: 'grenade' },
      ],
    });
    const tl = open(demo.bytes), s = stats(demo.bytes);
    assert.deepEqual([s.errors, s.userMsgErrors, s.missingDeltaBase], [0, 0, 0]);
    assert.deepEqual(tl.rounds.map((r) => [r.number, r.liveNumber, r.warmup, r.startTime, r.endTime, r.winner, r.reason, r.scoreT, r.scoreCT]), [
      [1, 0, true, 0, 30, null, '#Game_will_restart_in', 0, 0],
      [2, 1, false, 30, 47, 'CT', '#Bomb_Defused', 0, 1],
      [3, 2, false, 60, 75, 'CT', '#CTs_Win', 0, 2],
      [4, 0, true, 90, 120, null, '#Game_will_restart_in', 2, 0],
      [5, 3, false, 120, 135, 'CT', '#CTs_Win', 2, 1],
      [6, 4, false, 150, 175, 'CT', '#Target_Saved', 2, 2],
    ]);
    assert.deepEqual(tl.bombEvents.map((b) => [b.time, b.type, b.slot]), [[38, 'planted', 1], [47, 'defused', null]]);
    assert.deepEqual([46, 48].map((t) => tl.sample(t).entities.length), [1, 0], 'the bomb is gone');

    // who played for which side, and in whose clothes
    const FIRST = [1, 2, 3], SECOND = [4, 5, 6];
    assert.deepEqual([80, 100, 122].map((t) => tl.aliveAt('T', t)), [[], SECOND, SECOND]);
    assert.deepEqual([80, 100, 122].map((t) => tl.aliveAt('CT', t)), [SECOND, FIRST, FIRST]);
    assert.deepEqual(tl.kills.map((k) => [k.killerTeam, k.victimTeam, k.teamKill]), [
      ['T', 'CT', false], ['T', 'CT', false], ['CT', 'T', false], ['CT', 'T', false], ['CT', 'T', false],
      ['CT', 'T', false], ['CT', 'T', false], ['CT', 'T', false], ['T', 'T', false],
    ]);
    assert.deepEqual(tl.players[0].teams, [{ time: 0, team: 'T' }, { time: 90, team: 'CT' }]);
    assert.deepEqual([65, 125].map((t) => tl.playerAt(1, t)!.model), ['models/player/terror/terror.mdl', 'models/player/urban/urban.mdl']);

    // the scoreboard starts again with the game; the clips leave out the rounds that do not count
    const score = (t: number) => tl.players.map((p) => { const i = tl.scoreInfoAt!(p.slot, t)!; return `${i.frags}-${i.deaths}`; }).join(' ');
    assert.deepEqual([29, 31, 119, 121, 179].map(score), [
      '2-0 0-0 0-0 0-1 0-1 0-0', '0-0 0-0 0-0 0-0 0-0 0-0', '0-1 0-1 0-1 0-0 0-0 3-0', '0-0 0-0 0-0 0-0 0-0 0-0', '2-0 1-0 0-0 0-1 -1-2 0-1',
    ]);
    assert.deepEqual(detectHighlights(tl, null).map((h) => [h.playerName, h.badges.join(' + '), h.liveRound, h.start, h.end]), [['Foxtrot', '3K', 2, 67, 78], ['Alpha', '2K', 3, 127, 138]]);
    // (his own grenade is no kill of his)
    assert.deepEqual(killsByRound(tl, 5).map((r) => [r.kills, r.died]), [[0, true], [0, false], [0, false], [0, false], [0, true], [0, true]]);
  });
}

test('after a restart the match goes on when the sides have changed, else another one begins', () => {
  // three rounds, a restart in the fourth, two more; the server counts from 0 again
  const play = (swap?: number) => open(makeDemo({ seconds: 72, rounds: 6, restarts: [4], swap, kills: [] }).bytes).rounds.map((r) => `${r.liveNumber} ${r.scoreT}:${r.scoreCT}`);
  assert.deepEqual(play(5), ['1 0:1', '2 0:2', '3 0:3', '0 0:3', '4 0:1', '5 0:2']);
  assert.deepEqual(play(), ['1 0:1', '2 0:2', '3 0:3', '0 0:3', '0 0:1', '0 0:2'], 'the longer match counts');
});

test('as a program it writes the demo, also when the project is in a linked folder', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'kzds-made-up-')), link = path.join(dir, 'link');
  try {
    symlinkSync(path.join(import.meta.dirname, '..'), link, 'junction');
    for (const [name, root, args] of [['plain', path.join(import.meta.dirname, '..'), []], ['linked', link, ['--hltv', '--map', 'de_nuke']]] as const) {
      const file = path.join(dir, `${name}.dem`), r = spawnSync(process.execPath, [path.join(root, 'test', 'made-up-demo.ts'), file, ...args], { encoding: 'utf8', windowsHide: true });
      assert.deepEqual([r.status, r.stdout.trim()], [0, JSON.stringify(DEFAULT_SHOWS)], `${name}: ${r.stderr}`);
      assert.deepEqual(new Uint8Array(readFileSync(file)), name === 'plain' ? own.bytes : makeDemo({ hltv: true, map: 'de_nuke' }).bytes, name);
    }
  } finally {
    // (the link first: what it leads to must stay)
    rmSync(link, { recursive: false, force: true });
    await tidy(dir);
  }
});
