// What a shared clip is in numbers and words (src/share/plan.ts): sizes and bit rates for short and long clips, the title, the
// moments of the kills in the finished video, and the frame for the picture.
//   node test/share-plan.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AAC_BITRATE, crfFor, videoBitrate } from '../src/clips/mp4/codec.ts';
import { expectedBytes } from '../src/clips/output.ts';
import { planJob } from '../src/clips/plan.ts';
import { SMALL_FROM, VIDEO_MOST } from '../src/contract/share.ts';
import { againItem } from '../src/edit/shots.ts';
import { jobForClip, jobForItems, newItem, roundText } from '../src/highlights/edit.ts';
import { DEFAULT_OUTPUT, type Highlight, type MovieItem, type RenderJob, type StitchTransition } from '../src/highlights/types.ts';
import {
  factsFor, framesOf, killsIn, line, pictureFrame, previewOutput, previewPart, shareOutput, smallerOutput, smallOutput, Steps, titleFor, tooLong, tooShort, uploadBytes,
  uploadText,
} from '../src/share/plan.ts';

type Output = RenderJob['output'];
const near = (a: number, b: number, eps: number, what = ''): void => assert.ok(Math.abs(a - b) <= eps, `${what} expected ${b}, got ${a}`);
const rate = (o: Output): number => videoBitrate(o.width, o.height, o.fps, o.crf);

let ids = 0;
/** A clip of a player with kills at these moments of the demo. */
function clip(start: number, end: number, kills: number[], more: Partial<Highlight> = {}): Highlight {
  return {
    id: `auto:${++ids}`, kind: 'multi', badges: ['4K', '1v1 clutch'], slot: 3, playerName: 'Nightjar', round: 5, liveRound: 4,
    kills: kills.map((time, i) => ({ time, victim: 6 + i, weapon: i % 2 ? 'ak47' : 'deagle', headshot: i % 2 === 0, tags: [] })),
    autoStart: start, autoEnd: end, start, end, coverage: 1, ...more,
  };
}
const NAMES = ['', 'rook', 'moss', 'Nightjar', 'Ash', 'Dune', 'kestrel', 'Wren', 'Flint', 'sable', 'Quill'];
const nameAt = (slot: number): string => NAMES[slot] ?? '';
function movie(clips: Highlight[], items: MovieItem[]): { job: RenderJob; clipOf: (id: string) => Highlight | null } {
  const clipOf = (id: string): Highlight | null => clips.find((c) => c.id === id) ?? null;
  return { job: jobForItems(items, clipOf, DEFAULT_OUTPUT, 'x.dem', 'movie'), clipOf };
}
const moments = (m: ReturnType<typeof movie>): number[] => killsIn(planJob(m.job), m.clipOf, nameAt).map((k) => k.at);

// ------------------------------------------------------------------ the video

test('the video has the shape of the View, 60 frames a second and about 10 Mbit/s, whatever the Export screen has', () => {
  const from: Output = { width: 1080, height: 1920, fps: 240, crf: 6, samples: 64, hud: 'feed', view: 'widest' };
  const wide = shareOutput('16:9', from), classic = shareOutput('4:3', DEFAULT_OUTPUT);
  assert.deepEqual(wide, { width: 1920, height: 1080, fps: 60, crf: 24, samples: 64, hud: 'feed' });
  assert.deepEqual(classic, { width: 1440, height: 1080, fps: 60, crf: 24 });
  assert.equal(rate(wide), 10_000_000);
  near(rate(classic), 8_060_000, 10_000);
});

test('the crf for a bit rate is the other way round of the bit rate for a crf', () => {
  for (const [w, h, fps, bps] of [[1920, 1080, 60, 10e6], [1280, 720, 60, 5.4e6], [960, 720, 30, 1.84e6], [1920, 1080, 30, 12e6]]) near(videoBitrate(w, h, fps, crfFor(w, h, fps, bps)), bps, 5_000);
  assert.equal(crfFor(1920, 1080, 60, 20e6), 18);
});

test('about how much goes to the site: the video, the smaller one and the preview', () => {
  const o = shareOutput('16:9', DEFAULT_OUTPUT), small = (seconds: number): number => expectedBytes(smallOutput(o, seconds), seconds);
  near(uploadBytes(o, 10), expectedBytes(o, 10) + small(10) + 900_000, 1);
  near(uploadBytes(o, 1), expectedBytes(o, 1) + small(1) + 150_000, 1);
  // (a clip of 24 seconds)
  near(uploadBytes(o, 24), 30.6e6 + 12.1e6 + 0.9e6, 0.1e6);
  assert.ok(uploadBytes(o, 180) > 260e6 && uploadBytes(o, 180) < 280e6, `${uploadBytes(o, 180)}`);
});

test('less than half a second is nothing to share', () => {
  assert.deepEqual([0.1, 0.49, 0.5, 3].map(tooShort), [true, true, false, false]);
});

test('up to three minutes, also for the length that is shown', () => {
  for (const s of [1, 24, 179.9, 180, 180.49]) assert.equal(tooLong(s), false, `${s}`);
  for (const s of [180.5, 181, 200]) assert.equal(tooLong(s), true, `${s}`);
});

test('the smaller video has 720 lines and about 4 Mbit/s with its sound, also in the 4:3 View', () => {
  const from: Output = { ...DEFAULT_OUTPUT, samples: 8, hud: 'feed' };
  for (const seconds of [0.5, 2, 24, 60, 90]) {
    const wide = smallOutput(shareOutput('16:9', from), seconds), classic = smallOutput(shareOutput('4:3', from), seconds);
    assert.deepEqual([wide.width, wide.height, wide.fps, wide.samples, wide.hud], [1280, 720, 60, 8, 'feed']);
    assert.deepEqual([classic.width, classic.height, classic.fps], [960, 720, 60]);
    assert.deepEqual([rate(wide), rate(classic)], [3_850_000, 3_100_000], `${seconds} s`);
  }
});

test('short and long clips: the video stays below the limit of the site, and the smaller one below its own', () => {
  for (const view of ['16:9', '4:3'] as const) {
    const main = shareOutput(view, DEFAULT_OUTPUT);
    for (const seconds of [2, 24, 37, 45, 60, 90, 114, 118, 150, 180.49]) {
      const what = `${view}, ${seconds} s`;
      assert.ok(expectedBytes(main, seconds) < 0.9 * VIDEO_MOST, what);
      const small = smallOutput(main, seconds), bytes = expectedBytes(small, seconds), most = view === '4:3' ? 3_100_000 : 3_850_000;
      assert.deepEqual([small.width, small.height], [view === '4:3' ? 960 : 1280, 720], what);
      // as good as it is for a short clip, or as fits
      assert.ok(bytes < 0.96 * SMALL_FROM && (rate(small) === most || (rate(small) < most && bytes > 45_000_000)), `${what}: ${bytes}`);
      // 60 frames as long as that leaves 3 Mbit/s for the pictures
      const at60 = (8 * 46e6) / seconds - AAC_BITRATE;
      assert.equal(small.fps, at60 * 0.99 >= 3e6 ? 60 : 30, `${what}: ${at60}`);
      assert.ok(rate(small) >= (small.fps === 60 ? 3e6 : 1.8e6), what);
    }
  }
  assert.deepEqual([smallOutput(shareOutput('16:9', DEFAULT_OUTPUT), 60).fps, smallOutput(shareOutput('16:9', DEFAULT_OUTPUT), 180).fps], [60, 30]);
});

test('the preview: six seconds with the kill of the picture in them, small, and never more than the video has', () => {
  const part = (seconds: number, picture: number): number[] => { const p = previewPart(seconds, picture); return [Math.round(1000 * p.from) / 1000, p.seconds]; };
  // (the picture is taken 0.15 s after a kill)
  assert.deepEqual([part(30, 10.15), part(30, 0.65), part(30, 29.65), part(4, 3.15)], [[8, 6], [0, 6], [24, 6], [0, 4]]);
  for (const view of ['16:9', '4:3'] as const) {
    const o = previewOutput(shareOutput(view, { ...DEFAULT_OUTPUT, samples: 8, hud: 'feed' }), 6);
    assert.deepEqual([o.width, o.height, o.fps, o.samples, o.hud], [view === '4:3' ? 480 : 640, 360, 30, 8, 'feed']);
    assert.ok(expectedBytes(o, 6) <= 900_000, `${expectedBytes(o, 6)}`);
  }
});

test('an encoder that gives more than it is asked for is asked for less', () => {
  const main = shareOutput('16:9', DEFAULT_OUTPUT);
  const honest = smallOutput(main, 150), greedy = smallOutput(main, 150, 1.25);
  near(1.25 * expectedBytes(greedy, 150), expectedBytes(honest, 150), 300_000);
  // (a short one is far from the limit, and keeps its quality)
  assert.deepEqual(smallOutput(main, 20, 1.25), smallOutput(main, 20));
  const again = smallerOutput(main, 180, 1.3);
  assert.ok(1.3 * expectedBytes(again, 180) < 0.95 * VIDEO_MOST);
  assert.deepEqual([again.width, again.height, again.fps], [1920, 1080, 60]);
});

// ------------------------------------------------------------------ words

test('the title is written from the demo', () => {
  assert.equal(titleFor([clip(0, 9, [3])], 'de_inferno', false), 'Nightjar 4K on de_inferno');
  assert.equal(titleFor([clip(0, 9, [3], { badges: ['1v3 clutch', '3K'] })], 'de_nuke', false), 'Nightjar 1v3 clutch on de_nuke');
  for (const badges of [[], ['Manual']]) assert.equal(titleFor([clip(0, 9, [3], { badges })], 'de_inferno', false), 'Nightjar on de_inferno');
  assert.equal(titleFor([clip(0, 9, [3]), clip(20, 29, [23])], 'de_inferno', true), 'Movie on de_inferno');
  assert.equal(titleFor([clip(0, 9, [3])], '', false), 'Nightjar 4K');
  const long = titleFor([clip(0, 9, [3], { playerName: 'x'.repeat(31) })], `de_${'y'.repeat(60)}`, false);
  assert.equal(long.length, 80);
});

test('a name fits into one line, and nothing is cut in half', () => {
  assert.equal(line('  a\nb\u0007\u0000  c ', 64), 'a b c');
  assert.equal(line('x'.repeat(63) + '\u{1F600}', 64), 'x'.repeat(63));
  assert.equal(line('x'.repeat(62) + '\u{1F600}', 64), 'x'.repeat(62) + '\u{1F600}');
  assert.equal(line('ab cd', 3), 'ab');
});

test('how much of it is on its way', () => {
  assert.equal(uploadText(12 * 2 ** 20, 30 * 2 ** 20), 'Uploading... 12 of 30 MB');
  assert.equal(uploadText(0, 9 * 2 ** 20), 'Uploading... 0.0 of 9.0 MB');
});

// ------------------------------------------------------------------ the kills in the finished video

test('the kills have their moments in the video, with weapon, headshot and the name of the victim', () => {
  const h = clip(100, 112, [103.42, 106.5]), job = jobForClip(h, null, DEFAULT_OUTPUT, 'x.dem');
  assert.deepEqual(killsIn(planJob(job), () => h, nameAt), [
    { at: 3.42, weapon: 'deagle', headshot: true, victim: 'kestrel', killer: 'Nightjar' }, { at: 6.5, weapon: 'ak47', headshot: false, victim: 'Wren', killer: 'Nightjar' },
  ]);
  assert.equal(roundText(h), 'round 4');
});

test('... also when the clip leaves out the waiting, and kills outside of the clip are none of it', () => {
  const h = clip(100, 140, [90, 103, 132, 145], { waits: [{ start: 106, end: 129 }] });
  assert.deepEqual(killsIn(planJob(jobForClip(h, null, DEFAULT_OUTPUT, 'x.dem')), () => h, nameAt).map((k) => k.at), [3, 9]);
});

test('... in slow motion', () => {
  const h = clip(100, 110, [102, 104, 108]), item = newItem(h);
  // half as fast from 103 to 105, with hard changes: the second kill is 1 s of demo into it, the third behind it
  item.speed = { keepLength: false, points: [[103, 1], [103, 0.5], [105, 0.5], [105, 1]].map(([time, speed], i) => ({ id: `s${i}`, time, speed, easeIn: 0, easeOut: 0 })) };
  assert.deepEqual(moments(movie([h], [item])), [2, 5, 10]);
});

test('... with cuts and transitions, which let two clips run over one another', () => {
  const a = clip(100, 110, [105]), b = clip(200, 208, [203]), c = clip(300, 306, [304]);
  const items = (t: StitchTransition): MovieItem[] => [a, b, c].map((h) => ({ ...newItem(h), transitionIn: t }));
  assert.deepEqual(moments(movie([a, b, c], items('cut'))), [5, 13, 22]);
  // a crossfade takes 0.6 s from both, so everything after it comes that much sooner
  assert.deepEqual(moments(movie([a, b, c], items('fade'))), [5, 12.4, 20.8]);
  // a piece of a clip that was cut out takes its kill along
  const pieces = [{ ...newItem(a), id: 'p1', end: 103 }, { ...newItem(a), id: 'p2', start: 104 }];
  assert.deepEqual(moments(movie([a], pieces)), [4]);
});

test('a kill that is shown once more in slow motion is still one kill, where it is seen first', () => {
  const h = clip(100, 110, [103, 106]), item = newItem(h);
  const again = againItem(item, h, h.kills[0], { min: 0, max: 1000 }, { mode: 'victim' });
  const m = movie([h], [item, again]);
  assert.ok(planJob(m.job).duration > 10.5);
  assert.deepEqual(moments(m), [3, 6]);
  // (in the other order the slow one is the first)
  assert.deepEqual(moments(movie([h], [again, item])), [3, 10.2]);
});

test('a movie with clips of two players says of each kill whose it is', () => {
  const a = clip(100, 110, [105]), b = clip(200, 208, [203, 204], { slot: 4, playerName: 'Vesper' }), m = movie([a, b], [newItem(a), newItem(b)]);
  assert.deepEqual(killsIn(planJob(m.job), m.clipOf, nameAt).map((k) => k.killer), ['Nightjar', 'Vesper', 'Vesper']);
});

test('no more than 40, in the order of the video', () => {
  const h = clip(0, 100, Array.from({ length: 60 }, (_, i) => 1 + i)), k = killsIn(planJob(jobForClip(h, null, DEFAULT_OUTPUT, '')), () => h, nameAt);
  assert.deepEqual([k.length, k[0].at, k[39].at], [40, 1, 40]);
});

// ------------------------------------------------------------------ the picture

test('the picture is a moment after the first kill, or the middle', () => {
  const plan = { duration: 12 }, kill = (at: number) => [{ at, weapon: 'awp', headshot: false, victim: 'x', killer: 'y' }];
  assert.equal(pictureFrame(plan, kill(3.42), 60), Math.round(3.57 * 60));
  assert.equal(pictureFrame(plan, [], 60), 360);
  assert.equal(framesOf(plan, 60), 720);
  assert.equal(pictureFrame(plan, kill(11.95), 60), 719, 'not behind the end');
  assert.equal(pictureFrame({ duration: 0.01 }, [], 60), 0);
});

test('a flashbang covers the first kill: the picture is the next kill that can be seen, else the nearest moment, else the clearest one', () => {
  const plan = { duration: 12 }, kills = [3, 4, 8].map((at) => ({ at, weapon: 'awp', headshot: false, victim: 'x', killer: 'y' })), at = (white: (t: number) => number): number => pictureFrame(plan, kills, 60, white) / 60;
  near(at((t) => (t < 3.5 ? 0.9 : 0.1)), 4.15, 0.01, 'the second kill');
  near(at((t) => (t < 7 ? 1 : 0)), 8.15, 0.01, 'the third kill');
  near(at((t) => (t > 3 ? 1 : 0.2)), 3, 0.01, 'the nearest moment without it');
  near(at((t) => (t > 11 ? 0.6 : 0.9)), 11.5, 0.01, 'white all the time: where it is least');
  near(at(() => 0.29), 3.15, 0.01, 'a little white is no reason');
  near(at(() => 1), 3.15, 0.01);
});

// ------------------------------------------------------------------ what the site is told

test('what the site is told about a clip and about a movie', () => {
  const h = clip(100, 123.85, [103.42], { badges: ['4K', '1v1 clutch', 'Manual'] }), output = shareOutput('16:9', DEFAULT_OUTPUT);
  const plan = planJob(jobForClip(h, null, output, 'x.dem')), kills = killsIn(plan, () => h, nameAt);
  assert.deepEqual(factsFor(plan, output, [h], 'de_inferno', kills), {
    map: 'de_inferno', player: 'Nightjar', badges: ['4K', '1v1 clutch'], kills, seconds: 23.85, width: 1920, height: 1080, fps: 60,
  });
  const others = [h, clip(200, 210, [203], { playerName: 'Vesper', badges: ['ACE'] }), clip(300, 310, [303], { badges: ['Headshot', 'Wallbang', 'Noscope'] })];
  const f = factsFor(plan, output, others, 'de_inferno', []);
  assert.deepEqual([f.player, f.badges], ['', ['4K', '1v1 clutch', 'ACE', 'Headshot']], 'a movie of several players has none of its own');
  assert.equal(factsFor(plan, output, [h, h], 'de_inferno', []).player, 'Nightjar');
  const odd = factsFor(plan, output, [clip(0, 1, [], { playerName: '\u0001'.repeat(3) + 'x'.repeat(99), badges: ['b'.repeat(30)] })], 'm'.repeat(99), []);
  assert.deepEqual([odd.player.length, odd.map.length, odd.badges[0].length], [64, 64, 20]);
});

// ------------------------------------------------------------------ the bar

test('one bar for all steps: it never goes back, and is full at the end, also when a step comes that nobody expected', () => {
  const s = new Steps(), seen: number[] = [];
  const run = (cost: number, after: number): void => { s.begin(cost, after); for (const f of [0, 0.5, 0.4, 1, NaN]) seen.push(s.set(f)); };
  run(10, 30);
  near(s.at, 0.25, 1e-9);
  run(20, 20);
  near(s.at, 0.625, 1e-9);
  run(10, 0);
  assert.equal(s.at, 1);
  run(5, 5);
  assert.equal(s.at, 1);
  assert.deepEqual([...seen].sort((a, b) => a - b), seen);
});
