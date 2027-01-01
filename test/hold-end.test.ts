// A clip that ends with a pause: the pause is its last picture in every frame rate, nothing sounds after it, and the clip that comes
// in with a transition meanwhile keeps its sound in one piece.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { soundRuns } from '../src/audio/runs.ts';
import { buildAudioPlan } from '../src/clips/audioplan.ts';
import { planJob } from '../src/clips/plan.ts';
import { momentAtSegments, outAtSegments, outputLength, speedSegments } from '../src/clips/speed.ts';
import { addHold } from '../src/highlights/holds.ts';
import { emptyLine, shiftSpeedLine } from '../src/highlights/speedline.ts';
import type { Hold, RenderClip, RenderJob, SpeedLine } from '../src/highlights/types.ts';

const near = (a: number, b: number, eps = 1e-9, m = ''): void => assert.ok(Math.abs(a - b) <= eps, `${m} ${a} is not ${b}`);
const clip = (id: string, start: number, end: number, speed?: SpeedLine, fade = 0): RenderClip => ({ id, highlightId: id.slice(0, 1), slot: 1, demoStart: start, demoEnd: end, killTimes: [], effects: [], ...(speed ? { speed } : {}), transitionIn: { type: fade ? 'fade' : 'cut', duration: fade } });
const job = (clips: RenderClip[], fps = 60): RenderJob => ({ name: 'x', demoPath: 'x.dem', clips, output: { width: 1280, height: 720, fps, crf: 18 } });
const ending = (start: number, end: number, seconds = 3, points: SpeedLine['points'] = []): SpeedLine => { const line = { ...emptyLine(), points }; addHold(line, end, { start, end }, { kind: 'result' }, seconds); return line; };

test('the clock of a clip that ends with a pause', () => {
  const line = ending(100, 106), segs = speedSegments(line, 100, 106), { time } = line.holds![0];
  near(time, 105.999); assert.equal(segs.length, 2); assert.ok(segs[1].hold);
  near(outputLength(line, 100, 106), 5.999 + 3);
  near(outAtSegments(segs, time), 5.999); near(outAtSegments(segs, time, 1.5), 7.499); near(outAtSegments(segs, time, 99), 8.999); near(outAtSegments(segs, 106), 8.999); near(outAtSegments(segs, 103), 3);
  for (const t of [5.999, 7, 8.999, 20]) { const m = momentAtSegments(segs, t, 100); near(m.demo, time); near(m.into, Math.min(t, 8.999) - 5.999); }
  // one that is a picture before the end goes to the end as well; one that is further in stays, with what follows on it
  near(addHold(emptyLine(), 105.985, { start: 100, end: 106 }).time, 105.999); near(addHold(emptyLine(), 105.9, { start: 100, end: 106 }).time, 105.9);
  const early = emptyLine(); addHold(early, 105.9, { start: 100, end: 106 }, undefined, 2); near(outputLength(early, 100, 106), 8);
});

test('the last picture of a video is the pause, in every frame rate and wherever the clip ends', () => {
  for (const fps of [30, 60, 120, 240]) for (let i = 0; i < 300; i++) {
    const end = 106 + i * 0.0137, plan = planJob(job([clip('a', 100, end, ending(100, end))], fps)), frames = Math.round(plan.duration * fps);
    assert.ok(plan.at((frames - 1) / fps).layers[0].hold, `${fps} fps, the clip ends at ${end}`);
  }
});

test('nothing sounds after the last pause, also when the clip plays slowly there', () => {
  for (const speed of [1, 0.5, 0.1]) for (const back of [0, 0.03, 0.05]) for (let i = 0; i < 400; i++) {
    const end = 106 + i * 0.0137, line = ending(100, end, 3, speed === 1 ? [] : [{ id: 's', time: 100, speed, easeIn: 0, easeOut: 0 }]);
    if (back) line.holds![0].time = Math.round((end - back) * 1000) / 1000;
    const j = job([clip('a', 100, end, line)]), plan = buildAudioPlan(j, planJob(j), null);
    assert.equal(plan.segments.length, 1, `speed ${speed}, ${back} s before the end at ${end}`);
  }
  // with more of the demo after it the sound goes on
  const line = ending(100, 106); line.holds![0].time = 105;
  const j = job([clip('a', 100, 106, line)]), plan = buildAudioPlan(j, planJob(j), null);
  assert.deepEqual(plan.segments.map((s) => !!s.resumes), [false, true]);
});

test('a pause shortly before a transition leaves the sound of the next clip in one piece', () => {
  for (const time of [111.8, 111.5, 111.3, 105]) {
    const line: SpeedLine = { ...emptyLine(), holds: [{ id: 'h', time, seconds: 3 } as Hold] }, j = job([clip('a', 100, 112, line), clip('b', 200, 212, undefined, 0.5)]), runs = soundRuns(buildAudioPlan(j, planJob(j), null));
    const b = runs.filter((r) => r.demoStart >= 200);
    assert.equal(b.length, 1, `pause at ${time}`); near(b[0].end - b[0].start, 12, 1e-6);
  }
});

test('the card at the end counts from the pause before it, wherever that one is, and from the beginning of the clip', () => {
  const ask = (time: number): SpeedLine => ({ ...emptyLine(), holds: [{ id: 'q', time, seconds: 3, card: { kind: 'situation' } }] });
  const counts = (clips: RenderClip[]) => { const plan = planJob(job(clips)); return plan.at(plan.duration).layers.at(-1)!.hold!.counts; };
  const last = ending(120, 126);
  assert.deepEqual(counts([clip('a1', 100, 110, ask(103)), clip('a2', 120, 126, last)]), { since: 103, from: 100 });
  assert.deepEqual(counts([clip('a1', 100, 110, ask(105)), clip('a2', 120, 126, last)]), { since: 105, from: 100 }, 'it was moved');
  assert.deepEqual(counts([clip('b1', 100, 110, ask(103)), clip('a2', 120, 126, last)]), { since: 120, from: 120 }, 'the one of another clip does not count');
  // in a demo that begins later the times are other ones: nothing in the edit has to know
  const moved = shiftSpeedLine(last, -50);
  assert.deepEqual(counts([clip('a1', 50, 60, shiftSpeedLine(ask(103), -50)), clip('a2', 70, 76, moved)]), { since: 53, from: 50 });
  assert.deepEqual(moved.holds![0].card, { kind: 'result' });
});
