// The rows of the Edit screen's side panel (src/edit/rows.ts): one order, one name and one colour for
// the panel and the timeline, where a new effect goes, and what a row says about a clip.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  canCopy, copyToClip, copyToKill, cutTo, effectAt, fovOf, isWhole, killsIn, LINES, partAt, partsOf, pauseAt, ROW_COLOR, ROW_LABEL, ROW_TITLE, ROWS, shortValue, spanAt, speedParts, valueText, whereAll, wholeStretch, zoomOf, zoomText, type Place, type RowId,
} from '../src/edit/rows.ts';
import { makeFovCurve } from '../src/clips/campath.ts';
import { newMove, validEffect } from '../src/highlights/edit.ts';
import { addPoint, emptyLine, slowStretch } from '../src/highlights/speedline.ts';
import type { Highlight, HighlightEffect, HighlightKill, MovieItem } from '../src/highlights/types.ts';

const kill = (time: number, victim: number): HighlightKill => ({ time, victim, weapon: 'usp', headshot: false, tags: [] });
const KILLS = [kill(103, 5), kill(103, 6), kill(105.7, 7), kill(109.1, 8), kill(115, 9)];
const clip = {
  id: 'c', kind: 'multi', badges: ['ACE'], slot: 2, playerName: 'arlo', round: 3, liveRound: 3, kills: KILLS,
  autoStart: 100, autoEnd: 117, start: 100, end: 117, coverage: 1,
} as Highlight;
const item = (effects: HighlightEffect[] = []): MovieItem => ({ id: 'i', clipId: 'c', start: 100, end: 117, effects, transitionIn: 'cut' });
const on = (n: number): Place => ({ kind: 'kill', n, kill: KILLS[n] });
const WHOLE: Place = { kind: 'clip' };
const name = (slot: number): string => `p${slot}`;
const effects = LINES.filter((r) => r !== 'speed' && r !== 'pause');

test('the nine rows each have a name, a colour of their own and a title', () => {
  assert.deepEqual(ROWS.map((r) => ROW_LABEL[r]), ['Camera', 'Zoom', 'Focus', 'Speed', 'Pause', 'X-ray', 'Hide HUD', 'Motion blur', 'Players left']);
  assert.equal(new Set(ROWS.map((r) => ROW_COLOR[r])).size, 9);
  for (const r of ROWS) assert.ok(ROW_TITLE[r]);
});

test('black text on every colour is at least 5 to 1, and every colour stands out from the lanes', () => {
  const lum = (rgb: string): number => {
    const [r, g, b] = rgb.match(/\d+/g)!.map(Number).map((c) => c / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const ratio = (a: string, b: string): number => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  for (const r of ROWS) {
    assert.ok(ratio(ROW_COLOR[r], 'rgb(16,16,16)') >= 5, `${r}: ${ratio(ROW_COLOR[r], 'rgb(16,16,16)').toFixed(2)}`);
    assert.ok(ratio(ROW_COLOR[r], 'rgb(48,55,42)') >= 3, `${r}: ${ratio(ROW_COLOR[r], 'rgb(48,55,42)').toFixed(2)}`);
  }
});

test('a new effect covers the whole clip, the marked range, or a stretch around the kill inside the clip', () => {
  for (const r of LINES.filter((x) => x !== 'pause')) {
    assert.deepEqual(spanAt(r, WHOLE, item()), { start: 100, end: 117 });
    assert.deepEqual(spanAt(r, { kind: 'range', start: 104, end: 106 }, item()), { start: 104, end: 106 });
    KILLS.forEach((k, n) => {
      const s = spanAt(r, on(n), item());
      assert.ok(s.start >= 100 && s.end <= 117 && s.start < k.time && s.end > k.time, `${r} on kill ${n + 1}`);
    });
  }
  // a kill on the very edge of the clip
  const edge = spanAt('xray', { kind: 'kill', n: 0, kill: kill(100, 5) }, { start: 100, end: 100.5 });
  assert.ok(edge.start === 100 && edge.end <= 100.5 && edge.end > 100);
});

test('every row makes an effect that can be saved, and finds it again at its place', () => {
  for (const r of effects) {
    for (const place of [on(3), WHOLE, { kind: 'range', start: 104, end: 106 } as Place]) {
      const e = effectAt(r, place, clip, item(), null);
      assert.equal(e.type, r);
      assert.ok(validEffect(e), `${r}, ${place.kind}`);
      const it = item([e]);
      assert.equal(partAt(r, it, place)?.effect, e, `${r}, ${place.kind}`);
      assert.equal(partAt(r, item(), place), null);
    }
  }
});

test('a pause is found at the kill, at the start of the clip and where a range begins', () => {
  const range = { kind: 'range', start: 107, end: 108 } as const, it = item();
  const holds = [WHOLE, on(3), range].map((place, i) => ({ id: `h${i}`, time: pauseAt(place, it), seconds: 2 + i }));
  assert.equal(holds[0].time, 100);
  assert.ok(holds[1].time > KILLS[3].time && holds[1].time < KILLS[3].time + 0.02, 'right after the kill: it is on the picture');
  it.speed = { points: [], keepLength: false, holds: holds.map((h, i) => ({ ...h, ...(i ? {} : { card: { kind: 'situation' as const } }) })) };
  assert.deepEqual([WHOLE, on(3), range].map((place) => partAt('pause', it, place)?.hold?.id), ['h0', 'h1', 'h2']);
  assert.equal(partAt('pause', it, on(0)), null);
  const parts = partsOf('pause', it);
  assert.deepEqual(parts.map((p) => p.hold!.id), ['h0', 'h2', 'h1']);
  assert.deepEqual(parts.map((p) => valueText('pause', p, name, 2)), ['2 s, who is left', '4 s', '3 s']);
  assert.equal(shortValue('pause', parts[0]), '2s');
  assert.deepEqual([parts[0], parts[2]].map((p) => whereAll([p], it, KILLS)), ['Start of the clip', 'Kill 4']);
  // (one at the very end of a clip that was split belongs to the next piece)
  assert.equal(partsOf('pause', { ...it, end: holds[1].time }).length, 2);
});

test('a pause on a kill comes after the kill, also when the clip ends right after it', () => {
  const at = { time: 112, victim: 7 } as HighlightKill;
  for (const after of [0.005, 0.02, 0.05, 0.09, 0.5]) {
    const end = at.time + after, time = pauseAt({ kind: 'kill', n: 0, kill: at }, { start: 100, end });
    assert.ok(time > at.time && time <= end, `the clip ends ${after} s after it: the pause is at ${time}`);
  }
});

test('on a kill an x-ray flashes and a zoom goes in and out again', () => {
  const x = effectAt('xray', on(2), clip, item(), null);
  assert.ok(x.type === 'xray' && x.look === 'flash');
  const whole = effectAt('xray', WHOLE, clip, item(), null);
  assert.ok(whole.type === 'xray' && whole.look === 'steady');
  const z = effectAt('fov', on(3), clip, item(), null);
  assert.deepEqual(z.type === 'fov' && z.keys.map((k) => k.fov), [90, 60, 90]);
  // over the whole clip it stays in: one key holds it
  const all = effectAt('fov', WHOLE, clip, item(), null);
  assert.deepEqual([all.start, all.end, all.type === 'fov' && all.keys.map((k) => k.fov)], [100, 117, [60]]);
  // over a marked range it goes in and out at its ends
  const part = effectAt('fov', { kind: 'range', start: 104, end: 106 }, clip, item(), null);
  assert.deepEqual([part.start, part.end, part.type === 'fov' && part.keys.map((k) => k.fov)], [104, 106, [90, 60, 60, 90]]);
});

test('where a row is on: kills by number, the whole clip, else the seconds of the clip', () => {
  const kills = killsIn(clip, item());
  const where = (r: RowId, list: HighlightEffect[]): string => whereAll(partsOf(r, item(list)), item(), kills);
  assert.equal(where('xray', []), '');
  assert.equal(where('xray', [effectAt('xray', on(3), clip, item(), null)]), 'Kill 4');
  // two kills of one grenade: an effect on one is on both
  assert.equal(where('xray', [effectAt('xray', on(0), clip, item(), null)]), 'Kills 1, 2');
  assert.equal(where('xray', [effectAt('xray', on(4), clip, item(), null), effectAt('xray', on(2), clip, item(), null)]), 'Kills 3, 5');
  assert.equal(where('blur', [effectAt('blur', { kind: 'range', start: 102, end: 110 }, clip, item(), null)]), 'Kills 1 to 4');
  assert.equal(where('hud', [effectAt('hud', WHOLE, clip, item(), null)]), 'Whole clip');
  assert.equal(where('hud', [effectAt('hud', { kind: 'range', start: 111, end: 113 }, clip, item(), null)]), '11.0 to 13.0 s');
});

test('where two effects cover the same kill, the later one counts, as on screen', () => {
  const a = effectAt('blur', WHOLE, clip, item(), null), b = effectAt('blur', on(3), clip, item(), null);
  assert.equal(partAt('blur', item([a, b]), on(3))?.effect, b);
  assert.equal(partAt('blur', item([b, a]), on(3))?.effect, a);
  assert.equal(partAt('blur', item([b, a]), WHOLE)?.effect, a);
});

test('the speed line is told as stretches that are not at normal speed', () => {
  const it = item();
  assert.deepEqual(speedParts(undefined, it), []);
  const line = emptyLine();
  slowStretch(line, 108.5, 109.5, 0.5);
  slowStretch(line, 114.4, 115.4, 0.25);
  it.speed = line;
  const parts = partsOf('speed', it);
  assert.equal(parts.length, 2);
  assert.deepEqual(parts.map((p) => p.speed), [0.5, 0.25]);
  assert.equal(partAt('speed', it, on(3))?.speed, 0.5);
  assert.equal(partAt('speed', it, on(2)), null);
  assert.equal(whereAll(parts, it, KILLS), 'Kills 4, 5');
  assert.equal(valueText('speed', parts[1], name, 2), '0.25x');
  // one point holds its speed over the whole clip
  const all = item();
  all.speed = emptyLine();
  addPoint(all.speed, 100, 2);
  assert.ok(isWhole(partsOf('speed', all)[0], all));
  assert.equal(shortValue('speed', partsOf('speed', all)[0]), '2x');
});

test('zoom is told as how much closer things are, whatever the field of view is called', () => {
  assert.equal(zoomText([{ fov: 60 }]), '1.7x');
  assert.equal(zoomText([{ fov: 90 }]), '1.0x');
  assert.equal(zoomText([{ fov: 90 }, { fov: 40 }, { fov: 90 }]), '2.7x');
  for (const fov of [10, 40, 60, 90, 120, 150]) assert.ok(Math.abs(fovOf(zoomOf(fov)) - fov) < 1e-9, String(fov));
  assert.ok(Math.abs(fovOf(2) - 53.13) < 0.01);
});

test('an effect that is cut to a smaller room shows there what it showed, and a focus keeps its players', () => {
  const z: HighlightEffect = { id: 'z', type: 'fov', start: 104, end: 107, keys: [{ id: 'a', time: 104, fov: 90 }, { id: 'b', time: 105.5, fov: 60 }, { id: 'c', time: 107, fov: 90 }] };
  const before = makeFovCurve(z.keys)!, cut = cutTo(z, 104.6, 106)!;
  assert.deepEqual([cut.start, cut.end, cut.keys.length], [104.6, 106, 3]);
  assert.ok(Math.abs(cut.keys[0].fov - before.at(104.6)) < 0.06 && cut.keys[1].fov === 60 && Math.abs(cut.keys[2].fov - before.at(106)) < 0.06);
  assert.deepEqual(z.keys.map((k) => k.time), [104, 105.5, 107], 'the effect itself is not touched');
  const f: HighlightEffect = { id: 'f', type: 'focus', start: 100, end: 110, keys: [{ id: 'a', time: 102, slot: 5, distance: 100, strength: 0.5 }, { id: 'b', time: 108, slot: 6, distance: 100, strength: 0.5 }] };
  assert.deepEqual(cutTo(f, 101, 104)!.keys.map((k) => k.slot), [5, 5]);
  assert.deepEqual(cutTo(f, 107.5, 109)!.keys.map((k) => k.slot), [6, 6]);
  assert.equal(cutTo(f, 109.99, 120), null, 'too little is left');
  const x: HighlightEffect = { id: 'x', type: 'xray', start: 100, end: 110, strength: 1, look: 'flash' };
  assert.deepEqual([cutTo(x, 90, 104)!.start, cutTo(x, 90, 104)!.end], [100, 104]);
});

test('a slow stretch that a trim has cut is known as a whole', () => {
  const l = emptyLine();
  slowStretch(l, 103, 105);
  slowStretch(l, 108, 109);
  const part = speedParts(l, { start: 104, end: 117 })[0];
  assert.deepEqual([part.start, part.end], [104, 105]);
  assert.deepEqual(wholeStretch(l, part), { start: 103, end: 105 });
  assert.deepEqual(wholeStretch(l, { start: 106, end: 107 }), { start: 106, end: 107 }, 'at normal speed there is none');
});

test('a row says in words what it is set to', () => {
  const say = (e: HighlightEffect): string => valueText(e.type, { start: 0, end: 1, effect: e, speed: 1 }, name, 2);
  assert.equal(valueText('camera', null, name, 2), 'First person');
  assert.equal(valueText('blur', null, name, 2), 'Off');
  const base = { id: 'x', start: 0, end: 1 };
  assert.equal(say({ ...base, type: 'camera', mode: 'pov', slot: 2 }), 'First person');
  assert.equal(say({ ...base, type: 'camera', mode: 'pov', slot: 7 }), 'Eyes of p7');
  assert.equal(say({ ...base, type: 'camera', mode: 'victim', slot: 7 }), 'Victim');
  assert.equal(say({ ...base, type: 'hud', hud: false, killFeed: false, crosshair: false }), 'All of it');
  assert.equal(say({ ...base, type: 'hud', hud: true, killFeed: false, crosshair: true }), 'Kill feed');
  assert.equal(say({ ...base, type: 'xray', strength: 0.5, look: 'flash' }), 'Flash, 50%');
  assert.equal(say({ ...base, type: 'fov', keys: [{ id: 'a', time: 0, fov: 90 }, { id: 'b', time: 1, fov: 40 }] }), '2.7x');
  assert.equal(say({ ...base, type: 'focus', keys: [{ id: 'a', time: 0, slot: 0, distance: 400, strength: 0.5 }] }), '400 units, 50%');
});

test('copied to another kill, an effect is as far around it and on its players', () => {
  const own = { slot: 2 }, other = { slot: 4 };
  const from = { kill: KILLS[3], clip: own };
  const victim: HighlightEffect = { id: 'v', start: 107.1, end: 109.4, type: 'camera', mode: 'victim', slot: 8 };
  const there = copyToKill(victim, from, { kill: KILLS[2], clip: own }, item())!;
  assert.deepEqual([there.start, there.end, there.type === 'camera' && there.slot], [103.7, 106, 7]);
  assert.notEqual(there.id, 'v');
  assert.equal(victim.slot, 8);
  // a follow camera on the player follows the player of the other clip
  const follow = newMove('follow', 2, 107, 110);
  const k = kill(205, 11);
  const next = copyToKill(follow, from, { kill: k, clip: other }, { start: 200, end: 210 })!;
  assert.ok(next.type === 'camera' && next.mode === 'follow' && next.slot === 4);
  // the zoom keeps its keys and their distances; the focus goes to whom is killed there
  const z = effectAt('fov', on(3), clip, item(), null), zc = copyToKill(z, from, { kill: KILLS[2], clip: own }, item())!;
  assert.ok(z.type === 'fov' && zc.type === 'fov');
  assert.deepEqual(zc.keys.map((x) => x.fov), [90, 60, 90]);
  zc.keys.forEach((x, i) => assert.ok(Math.abs(x.time - z.keys[i].time + 3.4) < 0.002));
  assert.ok(zc.keys.every((x, i) => x.id !== z.keys[i].id));
  const f = effectAt('focus', on(3), clip, item(), null), fc = copyToKill(f, from, { kill: k, clip: other }, { start: 200, end: 210 })!;
  assert.ok(f.type === 'focus' && f.keys[0].slot === 8 && fc.type === 'focus' && fc.keys[0].slot === 11);
  for (const e of [there, next, zc, fc]) assert.ok(validEffect(e));
  // a kill whose stretch is not in the clip any more
  assert.equal(copyToKill(victim, from, { kill: kill(130, 5), clip: own }, item()), null);
});

test('copied to another whole clip, an effect covers it and its keys are spread the same way', () => {
  const z = effectAt('fov', WHOLE, clip, item(), null);
  const c = copyToClip(z, { start: 100, end: 117, slot: 2 }, { start: 300, end: 308.5, slot: 4 });
  assert.ok(z.type === 'fov' && c.type === 'fov' && validEffect(c));
  assert.deepEqual([c.start, c.end], [300, 308.5]);
  assert.deepEqual(c.keys.map((k) => k.fov), z.keys.map((k) => k.fov));
  c.keys.forEach((k, i) => assert.ok(Math.abs((k.time - 300) * 2 - (z.keys[i].time - 100)) < 0.003));
  assert.equal(canCopy({ start: 0, end: 1, speed: 1, effect: { id: 'p', start: 0, end: 1, type: 'camera', mode: 'path', slot: 2, keys: [] } }), false);
  assert.equal(canCopy({ start: 0, end: 1, speed: 1, effect: z }), true);
});
