// An export in the page (src/clips/exporter.ts) through everything that can go wrong on the way: the
// graphics card goes away, encoders fail or hang, the disk is full or has too little room, Cancel at every
// moment. The real exporter on a made-up page (./export-stand.ts), whose clock does not wait.
//   node test/export-page.test.ts
import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { app, Canvas, card, clock, encoding, frames, job, listenersLeft, pause, picturesIn, reset, server, sounding, timeline, view, type Server } from './export-stand.ts';

clock.install();
after(() => clock.uninstall());
const { exportJob, exportRunning, NO_AAC_NOTE, NO_MAP_NOTE, NO_SOUND_NOTE, PROCESSOR_NOTE } = await import('../src/clips/exporter.ts');
const { encoderEra, encoderOffers, forgetEncoders, pickH264 } = await import('../src/clips/mp4/webcodecs.ts');
const { Card } = await import('../src/clips/card.ts');
const { StubViewer } = await import('../src/app/stubviewer.ts');
type Result = Awaited<ReturnType<typeof exportJob>>;
type Extras = NonNullable<Parameters<typeof exportJob>[4]>;

const { log, info, warn, error } = console;
let said: string[] = [];
beforeEach(() => {
  reset();
  forgetEncoders();
  said = [];
  console.info = console.warn = console.error = (...a: unknown[]) => { said.push(a.map((x) => (x instanceof Error ? x.message : String(x))).join(' ')); };
});
after(() => Object.assign(console, { log, info, warn, error }));

interface Run {
  result: Result | null;
  error: Error | null;
  api: Server;
  /** What the window said, one after the other; a picture is "Frame". */
  said: string[];
  /** How far the bar was at each of them. */
  bar: number[];
  /** The page's time it took. */
  ms: number;
  pictures: ReturnType<typeof picturesIn>;
}
interface Setup { seconds?: number; job?: ReturnType<typeof job>; api?: Server; app?: Record<string, unknown>; signal?: AbortSignal; extras?: Extras; on?: (label: string) => void; limit?: number }

async function run(o: Setup = {}): Promise<Run> {
  const api = o.api ?? server(), texts: string[] = [], bar: number[] = [], t0 = clock.now;
  let result: Result | null = null, failure: Error | null = null;
  const work = exportJob(o.job ?? job(o.seconds ?? 3), app(api, o.app), (f, label) => {
    const text = label.replace(/^Frame \d+ of .* left/, 'Frame').replace(/ · \d+%/, '').replace(/ · \d+ s/, '');
    if (texts.at(-1) !== text) { texts.push(text); bar.push(f); }
    o.on?.(label);
  }, o.signal, o.extras);
  try { result = await clock.run(work, o.limit ?? 900_000); } catch (err) { failure = err as Error; }
  const run: Run = { result, error: failure, api, said: texts, bar, ms: clock.now - t0, pictures: api.files.size ? picturesIn([...api.files.values()][0]) : [] };
  // whatever happened: nothing is left behind (once the last answers are in)
  await clock.run(pause(100));
  assert.equal(exportRunning(), false);
  assert.equal(api.open, 0, 'no file is left open');
  assert.equal(frames.open, 0, 'every picture was given back');
  assert.equal(listenersLeft(), 0, 'nobody listens to the viewer any more');
  return run;
}

const at = (index: number, from = 100, fps = 60): string => `@${(from + index / fps).toFixed(4)}`;
const moments = (count: number): string[] => Array.from({ length: count }, (_, i) => at(i));
/** The video has every picture once, in order, and each shows its own moment. */
function complete(r: Run, count = 180): void {
  assert.ok(r.result, `it was made (${r.error?.message})`);
  assert.deepEqual(r.pictures.map((p) => p.index), Array.from({ length: count }, (_, i) => i));
  assert.deepEqual(r.pictures.filter((p) => p.shows !== at(p.index)), []);
  assert.ok(r.pictures[0].key && r.pictures[120]?.key !== false, 'key pictures every two seconds');
  assert.deepEqual(said.filter((l) => l.includes('the video encoder gave')), [], 'and it knows how many there are');
}
/** No encoder was ever given a picture that was drawn on a card that was not there. */
const nothingBlack = (): void => assert.deepEqual(encoding.made.flatMap((e) => e.pictures).filter((p) => !/^[@~]/.test(p.shows)), []);
const noEncoderOf = (kind: 'hardware' | 'software'): void => assert.ok(!encoding.made.some((e) => e.hardware === (kind === 'hardware')));
const CARD = 'The graphics card stopped working during the export. The video was not made. Try again; if it happens again, a driver update may help.';
const failed = (r: Run, message: string | RegExp): void => {
  assert.equal(r.result, null);
  if (typeof message === 'string') assert.equal(r.error?.message, message); else assert.match(r.error?.message ?? '', message);
  assert.equal(r.api.files.size, 0);
};
const onlySoftware = (): void => { encoding.supports = (c) => c.hardwareAcceleration === 'prefer-software'; };
/** Does `what` right before picture `n` of the 3D view is drawn. */
const before = (n: number, what: () => void): void => { const was = view.onRender; view.onRender = (k, opts) => { was?.(k, opts); if (k === n) what(); }; };

// ------------------------------------------------------------------ an ordinary export

test('an ordinary export: every picture once, in order, with its own moment', async () => {
  const r = await run();
  complete(r);
  assert.equal(r.result!.frames, 180);
  assert.equal(r.result!.sound, true);
  assert.equal(r.result!.note, undefined);
  assert.deepEqual([encoding.made.length, encoding.made[0].hardware, sounding.encodes], [1, true, 1]);
  assert.deepEqual(r.said.slice(0, 2), ['Looking into the video folder', 'Starting the encoder']);
  assert.match(r.said.at(-1)!, /^Done: 180 frames/);
  assert.deepEqual([...r.bar].sort((a, b) => a - b), r.bar, 'the bar never goes back');
});

test('a picture says how long it lasts, so that it comes out the same when it is drawn once more', async () => {
  const lasts: (number | undefined)[] = [];
  view.onRender = (_, opts) => { lasts.push(opts.frameTime); };
  await run({ job: job(1, { fps: 120 }, { speed: { points: [{ id: 's', time: 100, speed: 0.5, easeIn: 0, easeOut: 0 }], keepLength: false } }) });
  assert.deepEqual(lasts, Array(240).fill(0.5 / 120));
});

test('the folder is looked into and the file begun before the sound is mixed', async () => {
  const order: string[] = [];
  const api = server();
  api.refuse = (what) => { order.push(what); return null; };
  await run({ api, on: (l) => { if (/Mixing/.test(l) && order.at(-1) !== 'mix') order.push('mix'); } });
  assert.deepEqual(order.slice(0, 3), ['room', 'begin', 'mix']);
});

test('without fences the pictures get there just the same', async () => {
  card.mute = true;
  complete(await run());
  nothingBlack();
});

test('a card that says no when it is asked, although it is there, costs no video', async () => {
  card.denies = true;
  const r = await run();
  complete(r);
  assert.ok(encoding.made.length === 1 && r.ms < 5_000, `${r.ms} ms`);
  sessionStorage.setItem('kzds.exportMethod', 'ffmpeg');
  const old = await run({ api: Object.assign(server(), { ffmpeg: true }), seconds: 1 });
  assert.deepEqual(old.api.jpegs, moments(60), old.error?.message);
});

test('a card that is far behind with drawing is waited for', async () => {
  card.behind = 400;
  complete(await run({ seconds: 1 }), 60);
});

// ------------------------------------------------------------------ the graphics card goes away

for (const heard of [0, 1, 25, 70]) {
  test(`the 3D view goes away in the middle and comes back${heard ? ` (the page hears of it ${heard} ms late)` : ''}: nothing black, nothing missing, the encoder goes on`, async () => {
    view.drawMs = 5;
    before(80, () => { card.take({ heard }); setTimeout(() => card.give(), 900); });
    const r = await run();
    complete(r);
    nothingBlack();
    assert.equal(encoding.made.length, 1);
    assert.deepEqual(encoding.made[0].pictures.map((p) => p.index), r.pictures.map((p) => p.index), 'the encoder got each picture once');
    assert.ok(r.said.includes('Waiting for the graphics card...'));
    assert.equal(r.result!.note, undefined);
  });
}

for (const kind of ['hardware', 'software'] as const) {
  for (const at of [0, 1, 80, 179]) {
    test(`the graphics process is started again at picture ${at} (${kind} encoder): another encoder goes on in the same file`, async () => {
      if (kind === 'software') onlySoftware();
      view.drawMs = 5;
      before(at, () => { card.take({ all: true, heard: 60 }); setTimeout(() => card.give(), 900); });
      const r = await run();
      complete(r);
      nothingBlack();
      noEncoderOf(kind === 'hardware' ? 'software' : 'hardware');
      assert.equal(encoding.made.length, 2);
      const [first, second] = encoding.made;
      assert.ok(second.pictures[0].key, 'it begins with a key picture');
      assert.equal(second.pictures.at(-1)!.index, 179);
      assert.ok(second.pictures[0].index <= (first.pictures.at(-1)?.index ?? 0) + 1);
      assert.equal(r.api.log.filter((x) => x === 'begin').length, 1, 'in the same file');
      assert.equal(sounding.encodes, 1);
      assert.equal(r.result!.note, undefined, 'the video has nothing to excuse');
      assert.ok(r.ms < 15_000, 'a dead encoder is not waited for');
    });
  }
}

test('it goes away while the last pictures are still in the encoder', async () => {
  onlySoftware();
  encoding.encodeMs = 200;
  before(179, () => { setTimeout(() => card.take({ all: true, heard: 30 }), 40); setTimeout(() => card.give(), 900); });
  const r = await run();
  complete(r);
  assert.equal(encoding.made.length, 2);
});

test('the processor\'s encoder gives back black pictures when the graphics process has ended: none gets into the video', async () => {
  // measured: 400 to 700 ms later, when the page has heard of it (60 to 306 ms). Before that would be worse
  for (const after of [5, 60, 400, 700, 'fails', 'silent'] as const) {
    for (const heard of [1, 70, 300]) {
      for (const n of [2, 90, 179]) {
        reset();
        forgetEncoders();
        onlySoftware();
        encoding.afterCard = after;
        view.drawMs = 5;
        before(n, () => { card.take({ all: true, heard }); setTimeout(() => card.give(), heard + 900); });
        const r = await run(), what = `picture ${n}, ${after}, heard after ${heard} ms`;
        assert.deepEqual(r.pictures.map((p) => p.shows), moments(180), `${what}: ${r.error?.message}`);
        assert.deepEqual([encoding.made.length, r.api.log.filter((x) => x === 'begin').length], [2, 1], what);
      }
    }
  }
});

test('... also when they are the last ones, and the encoder is done with all of them before the page hears of it', async () => {
  onlySoftware();
  encoding.encodeMs = 40;
  encoding.afterCard = 5;
  let given = 0;
  before(179, () => {
    setTimeout(() => card.take({ all: true, heard: 290 }), 60);
    setTimeout(() => { given = encoding.made[0].pictures.length; }, 340);
    setTimeout(() => card.give(), 1_500);
  });
  const r = await run();
  complete(r);
  assert.deepEqual([given, encoding.made.length], [180, 2]);
});

test('it goes away twice', async () => {
  for (const processor of [false, true]) {
    reset();
    forgetEncoders();
    if (processor) onlySoftware();
    view.drawMs = 5;
    for (const n of [40, 260]) before(n, () => { card.take({ all: true, heard: 20 }); setTimeout(() => card.give(), 900); });
    const r = await run({ seconds: 6 });
    complete(r, 360);
    nothingBlack();
    assert.equal(encoding.made.length, 3);
    // (the encoder of the card may be what takes it down. The one of the processor is not, and that says nothing about the card's)
    assert.equal(r.result!.note, processor ? undefined : PROCESSOR_NOTE);
    encoding.supports = () => true;
    encoding.made = [];
    view.onRender = null;
    forgetEncoders();
    complete(await run());
    assert.deepEqual(encoding.made.map((e) => e.hardware), [processor]);
  }
});

/** An export that stands still because the disk does: 48 MB wait for it. `meanwhile` runs then. Returns how many
 *  pictures were drawn until then, too. */
async function standstill(meanwhile: () => Promise<void>): Promise<{ r: Run; drawn: number }> {
  encoding.bytes = 1_000_000;
  const api = server(), append = api.exportFileAppend as (...a: unknown[]) => Promise<void>;
  let stuck = true, drawn = 0;
  Object.assign(api, { exportFileAppend: async (...a: unknown[]) => { while (stuck) await pause(20); return append(...a); } });
  const watch = async (): Promise<void> => {
    do { drawn = view.renders; await pause(300); } while (!drawn || drawn !== view.renders);
    await meanwhile();
    await pause(500);
    stuck = false;
  };
  const [r] = await Promise.all([run({ api }), watch()]);
  return { r, drawn };
}

test('it goes away while the export waits for the disk, and is back before anybody has looked', async () => {
  const { drawn } = await standstill(async () => {});
  assert.ok(drawn > 40 && drawn < 80, `it stands still after ${drawn} pictures`);
  for (const all of [false, true]) {
    for (const kind of ['hardware', 'software'] as const) {
      reset();
      forgetEncoders();
      if (kind === 'software') onlySoftware();
      // the last pictures before it stands still are drawn into nothing, and the page hears of it only then
      before(drawn - 2, () => { card.view = false; if (all) card.flat = false; });
      const { r } = await standstill(async () => { card.take({ all }); await pause(50); card.give(0); });
      complete(r);
      nothingBlack();
      assert.equal(encoding.made.length, all ? 2 : 1, `${kind}, ${all ? 'all of it' : 'the view'}`);
      assert.equal(r.result!.note, undefined);
    }
  }
});

test('it goes away while the sound is mixed: the encoder is made when it is back', async () => {
  for (const kind of ['hardware', 'software'] as const) {
    reset();
    forgetEncoders();
    if (kind === 'software') onlySoftware();
    let gone = false;
    const r = await run({ on: (l) => { if (!gone && l.startsWith('Mixing')) { gone = true; card.take({ all: true }); setTimeout(() => card.give(), 3_000); } } });
    complete(r);
    assert.ok(r.said.includes('Waiting for the graphics card...') && r.ms < 10_000, `${r.ms} ms`);
    assert.equal(encoding.made.length, 1);
  }
});

/** A clip whose pictures are averaged from many samples. */
const blurred = () => job(1, { samples: 16 }, { effects: [{ id: 'f', type: 'focus', start: 0, end: 1e6, keys: [{ id: 'k', time: 100, slot: 0, distance: 300, strength: 1 }] }] });

test('a blurred picture whose samples were not all drawn is made again from its beginning', async () => {
  before(16 * 20 + 7, () => { card.take(); setTimeout(() => card.give(), 700); });
  const r = await run({ job: blurred() });
  assert.deepEqual(r.pictures.map((p) => p.shows), Array(60).fill('~16'), `all sixteen samples (${r.error?.message})`);
  nothingBlack();
  assert.equal(view.renders, 60 * 16 + 8, 'it stops at the sample that found out, and only this picture is drawn again');
});

test('it does not come back: after 20 seconds the export ends and says so', async () => {
  before(80, () => card.take({ all: true, heard: 50 }));
  const r = await run();
  failed(r, CARD);
  noEncoderOf('software');
  assert.equal(encoding.made.length, 1, 'no second try');
  assert.ok(r.ms > 20_000 && r.ms < 25_000, `${r.ms} ms`);
  assert.equal(r.said.at(-1), 'Waiting for the graphics card...');
  assert.deepEqual(r.api.log.slice(-1), ['cancel']);
});

test('it is away from the start', async () => {
  card.take({ all: true });
  setTimeout(() => card.give(), 3_000);
  complete(await run());
  reset();
  card.take({ all: true });
  const r = await run();
  failed(r, 'The graphics card does not answer, so the video cannot be made. Close the program and open it again; if that does not help, a driver update may.');
  assert.ok(!r.api.log.includes('begin') && r.ms < 25_000);
});

test('there is no 3D view at all: no black video is made of that', async () => {
  // (it could not start, or the page was loaded anew after the graphics card had gone for good)
  const viewer = new StubViewer(new Canvas() as unknown as HTMLCanvasElement);
  const r = await run({ app: { viewer } });
  failed(r, 'The graphics card does not answer, so the video cannot be made. Close the program and open it again; if that does not help, a driver update may.');
  assert.deepEqual([r.api.log, r.ms, encoding.asked], [[], 0, 0], 'said at once');
});

test('it comes back only for moments: that is not longer than 20 seconds together', async () => {
  let timer: ReturnType<typeof setInterval> | undefined;
  before(80, () => {
    card.take();
    timer = setInterval(() => { card.heard = false; setTimeout(() => { card.heard = true; }, 150); }, 7_000);
  });
  const r = await run({ limit: 200_000 });
  clearInterval(timer);
  await clock.run(pause(200));
  failed(r, CARD);
  assert.ok(r.ms > 20_000 && r.ms < 30_000, `${r.ms} ms`);
});

test('it is there and never gets done with a picture', async () => {
  card.behind = 1e12;
  const r = await run();
  failed(r, CARD);
  noEncoderOf('software');
  assert.ok(r.ms > 60_000 && r.ms < 70_000, `${r.ms} ms`);
});

test('a canvas that cannot be drawn on tells of a restart also without an event', () => {
  let away = false;
  const c = new Card(app(null).viewer, {} as HTMLCanvasElement, { flat: () => away });
  assert.deepEqual([c.gone, c.restarted], [false, false]);
  away = true;
  assert.deepEqual([c.gone, c.restarted], [true, true]);
  c.dispose();
});

test('the PC sleeps while the card is away: the time does not count', async () => {
  before(80, () => { card.take(); setTimeout(() => { clock.sleep(3 * 3_600_000); setTimeout(() => card.give(), 4_000); }, 2_000); });
  complete(await run({ limit: 1e9 }));
});

test('it goes away again and again at the same picture: that ends too', async () => {
  for (const all of [false, true]) {
    reset();
    forgetEncoders();
    const from = clock.now + 600;
    view.onRender = () => { if (card.view && clock.now > from) { card.take({ all, heard: 5 }); setTimeout(() => card.give(100), 300); } };
    const r = await run();
    failed(r, CARD);
    assert.ok(r.ms < 60_000, `${r.ms} ms`);
  }
});

test('the card\'s encoder takes the whole graphics process down: after the second time the processor makes the video', async () => {
  // (the third time would be the end of the 3D view)
  for (const crashes of [0, 100, 150]) {
    reset();
    forgetEncoders();
    encoding.hardware = { crashes };
    const r = await run();
    complete(r);
    nothingBlack();
    assert.equal(card.restarts, 2);
    assert.equal(r.result!.note, PROCESSOR_NOTE);
    assert.deepEqual(encoding.made.map((e) => e.hardware), [true, true, false]);
  }
});

test('it does so when it is only tried out: also for what the Export screen offers', async () => {
  encoding.tries = (c) => (c.hardwareAcceleration === 'prefer-hardware' ? 'crashes' : 'works');
  const r = await run();
  complete(r);
  noEncoderOf('hardware');
  assert.equal(card.restarts, 2);
  reset();
  forgetEncoders();
  encoding.tries = (c) => (c.hardwareAcceleration === 'prefer-hardware' ? 'crashes' : 'works');
  const answers: string[] = [];
  for (let i = 0; i < 6; i++) {
    answers.push(await clock.run(encoderOffers(1920, 1080, 60)));
    await clock.run(pause(3_000));
    forgetEncoders(); // the 3D view came back
  }
  assert.equal(card.restarts, 2);
  assert.equal(answers.at(-1), 'yes');
});

test('when all is back, the page has a moment to paint its canvases again, whichever came last', async () => {
  for (const last of ['the view', 'the canvases']) {
    reset();
    forgetEncoders();
    let back = 0, next = 0;
    before(80, () => {
      card.take({ all: true });
      if (last === 'the canvases') setTimeout(() => { card.view = true; card.heard = false; }, 500);
      setTimeout(() => { card.give(last === 'the view' ? 400 : 0); }, 900);
      setTimeout(() => { back = clock.now; }, last === 'the view' ? 1_300 : 900);
    });
    before(81, () => { next = clock.now; });
    complete(await run());
    assert.ok(back && next - back >= 200 && next - back < 400, `${last}: ${next - back} ms`);
  }
});

test('the canvases do not come back although the view does', async () => {
  before(80, () => { card.take({ all: true }); setTimeout(() => { card.give(); card.flatHeard = true; }, 500); });
  failed(await run(), CARD);
});

test('the second encoder writes another kind of stream: the video starts again from the beginning', async () => {
  before(80, () => { card.take({ all: true, heard: 20 }); encoding.otherStream = true; setTimeout(() => card.give(), 900); });
  const r = await run();
  complete(r);
  assert.deepEqual(r.api.log.filter((x) => /begin|cancel|finish/.test(x)), ['begin', 'cancel', 'begin', 'finish']);
  assert.equal(sounding.encodes, 1, 'the sound is there already');
  assert.ok(r.said.some((l) => l.includes('The graphics card restarted, and the video starts again from the beginning.')));
  noEncoderOf('software');
});

// ------------------------------------------------------------------ the encoder fails or hangs

for (const n of [0, 1, 31, 179]) {
  test(`the graphics card's encoder dies at picture ${n}: once more with the processor, and it is said`, async () => {
    encoding.hardware = { dies: n };
    const r = await run();
    complete(r);
    assert.equal(r.result!.note, PROCESSOR_NOTE);
    assert.match(r.result!.encoder, /software/);
    assert.ok(r.said.some((l) => l.endsWith('The graphics card stopped encoding. Starting again with the processor.')));
    assert.deepEqual(encoding.made.map((e) => e.hardware), [true, false]);
    assert.deepEqual(r.api.log.filter((x) => /begin|cancel|finish/.test(x)), ['begin', 'cancel', 'begin', 'finish'], 'the first file goes');
    assert.equal(sounding.encodes, 1);
  });
}

test('for the rest of the run the graphics card does not encode any more, also for what is offered', async () => {
  const era = encoderEra();
  assert.equal(await clock.run(encoderOffers(3840, 2160, 60)), 'yes');
  encoding.hardware = { dies: 5 };
  complete(await run());
  assert.notEqual(encoderEra(), era, 'the Export screen looks again');
  encoding.hardware = {};
  encoding.made = [];
  const next = await run();
  complete(next);
  assert.equal(next.result!.note, undefined, 'that was said once');
  noEncoderOf('hardware');
  // a format that only the graphics card can make is not offered any more
  encoding.supports = (c) => c.hardwareAcceleration === 'prefer-hardware' || c.width < 3000;
  forgetEncoders();
  assert.equal(await clock.run(encoderOffers(3840, 2160, 60)), 'no');
  assert.equal(await clock.run(encoderOffers(1920, 1080, 60)), 'yes');
});

for (const [where, n] of [['in the middle', 100], ['at the last pictures', 177]] as const) {
  test(`the encoder hangs ${where}: after 30 seconds the processor takes over`, async () => {
    encoding.hardware = { hangs: n };
    const r = await run();
    complete(r);
    assert.equal(r.result!.note, PROCESSOR_NOTE);
    assert.ok(r.ms > 30_000 && r.ms < 40_000, `${r.ms} ms`);
  });
}

test('an encoder that takes every picture and gives nothing back is found out before all are drawn', async () => {
  encoding.swallows = true;
  encoding.hardware = { hangs: 0 };
  const r = await run({ seconds: 30 });
  complete(r, 1800);
  assert.ok(encoding.made[0].pictures.length < 400, `${encoding.made[0].pictures.length} pictures`);
});

test('the time the PC sleeps does not count for a hanging encoder', async () => {
  encoding.hardware = { hangs: 100 };
  let awake = 0;
  const t0 = clock.now;
  setTimeout(() => { awake = clock.now; clock.sleep(8 * 3_600_000); }, 10_000);
  const r = await run({ limit: 1e9 });
  complete(r);
  const without = r.ms - 8 * 3_600_000;
  assert.ok(awake - t0 === 10_000 && without > 29_000 && without < 40_000, `${without} ms awake`);
});

test('no other encoder: the first error, with what may help', async () => {
  encoding.supports = (c) => c.hardwareAcceleration === 'prefer-hardware';
  encoding.hardware = { dies: 50 };
  failed(await run(), 'The video encoder failed: Encoding error. Try again; if it happens again, a driver update may help.');
  assert.equal(encoding.made.length, 1);
  // trying again makes sense: it is the only one there is
  encoding.hardware = {};
  complete(await run());
  // but not when it takes the graphics card down
  reset();
  forgetEncoders();
  encoding.supports = (c) => c.hardwareAcceleration === 'prefer-hardware';
  encoding.hardware = { crashes: 50 };
  failed(await run(), 'The video encoder failed: the graphics card restarted under it. Try again; if it happens again, a driver update may help.');
  failed(await run(), /^This PC has no video encoder the program can use, so the video cannot be made\. Start the program again/);
  assert.equal(card.restarts, 2);
});

test('the processor fails as well, or from the start: that is the end', async () => {
  encoding.hardware = { dies: 50 };
  encoding.software = { dies: 60 };
  failed(await run(), /^The video encoder failed: Encoding error\. Try again/);
  assert.equal(encoding.made.length, 2);
  reset();
  forgetEncoders();
  onlySoftware();
  encoding.software = { hangs: 60 };
  failed(await run(), 'The video encoder failed: nothing came back for 30 seconds. Try again; if it happens again, a driver update may help.');
  assert.equal(encoding.made.length, 1);
});

// ------------------------------------------------------------------ Cancel

const cancels: [string, (go: () => void) => Setup | void][] = [
  ['while the folder is looked into', (go) => { const api = server(); Object.assign(api, { exportRoom: () => { go(); return new Promise(() => {}); } }); return { api }; }],
  ['while an encoder is tried out that hangs', (go) => { encoding.tries = () => 'hangs'; setTimeout(go, 3_000); }],
  ['while the file is begun', (go) => { const api = server(); api.refuse = (w) => { if (w === 'begin') go(); return null; }; return { api }; }],
  ['while the sound is mixed', (go) => ({ on: (l) => { if (/^Mixing/.test(l)) go(); } })],
  ['while the sound encoder hangs', (go) => { sounding.hangs = true; setTimeout(go, 5_000); }],
  ['at a picture', (go) => { before(90, go); }],
  ['while the encoder hangs', (go) => { encoding.hardware = { hangs: 50 }; setTimeout(go, 9_000); }],
  ['while the encoder hangs over the last pictures', (go) => { encoding.hardware = { hangs: 178 }; setTimeout(go, 9_000); }],
  ['while the graphics card is away', (go) => { before(90, () => { card.take({ all: true }); setTimeout(go, 4_000); }); }],
  ['while a slow disk is waited for', (go) => { const api = server(); api.msPerMb = 1e6; setTimeout(go, 9_000); return { api, job: job(3000) }; }],
  ['while the last bytes are written', (go) => { const api = server(); Object.assign(api, { exportFileWrite: () => { go(); return new Promise(() => {}); } }); return { api }; }],
];
for (const [when, setup] of cancels) {
  test(`Cancel ${when}`, async () => {
    const ctrl = new AbortController();
    let pressed = 0;
    const o = setup(() => { if (!pressed) { pressed = clock.now; ctrl.abort(); } }) ?? {};
    const r = await run({ ...o, signal: ctrl.signal });
    assert.equal(r.error?.name, 'AbortError', r.error?.message ?? 'it was not cancelled');
    assert.ok(pressed && clock.now - pressed <= 300, `it took ${clock.now - pressed} ms`);
    assert.equal(r.api.files.size, 0);
    const begun = r.api.log.filter((x) => x === 'begin').length;
    assert.equal(r.api.log.filter((x) => x === 'cancel').length, begun, 'what was begun is taken back');
    assert.ok(encoding.made.length <= 1, 'and nothing is started again');
  });
}

test('Cancel before anything has begun, and with a server that does not answer', async () => {
  const none = await run({ signal: AbortSignal.abort() });
  assert.equal(none.error?.name, 'AbortError');
  assert.deepEqual(none.api.log, []);
  const ctrl = new AbortController(), api = server(), real = api.exportFileCancel as (id: string) => Promise<void>;
  Object.assign(api, { exportFileCancel: async (id: string) => { await real(id); await new Promise(() => {}); } });
  before(50, () => ctrl.abort());
  const t = clock.now, r = await run({ api, signal: ctrl.signal });
  assert.equal(r.error?.name, 'AbortError');
  assert.ok(clock.now - t < 8_000);
});

test('Cancel when only the name is missing: the waiting ends, and the video is there', async () => {
  const api = server(), ctrl = new AbortController();
  let let_go = () => {};
  api.naming = () => new Promise((r) => { let_go = r; });
  const cancel = api.exportFileCancel as (id: string) => Promise<void>;
  Object.assign(api, { exportFileCancel: async (id: string) => { await cancel(id); let_go(); } });
  const r = await run({ api, signal: ctrl.signal, on: (l) => { if (/Waiting for another program/.test(l)) ctrl.abort(); } });
  complete(r);
  assert.ok(r.said.includes('The video is complete. Waiting for another program to let go of it...'));
});

// ------------------------------------------------------------------ the disk

test('the disk gets full, at the start or in the middle: said at once, and no second try', async () => {
  for (const room of [10_000, 9_000_000]) {
    reset();
    encoding.bytes = 40_000;
    const api = server();
    api.room = room;
    const r = await run({ api, seconds: 20 });
    failed(r, 'The disk is full. There is no room left for D:\\Videos\\test clip.mp4. Choose another video folder in Settings.');
    assert.equal(encoding.made.length, 1);
    assert.deepEqual(r.api.log.slice(-1), ['cancel']);
    assert.ok(view.renders < 1200, 'it does not go on drawing');
  }
});

test('the disk gets full while the encoder hangs: that is what is said, and at once', async () => {
  encoding.bytes = 60_000;
  encoding.hardware = { hangs: 100 };
  const api = server();
  api.room = 100_000;
  api.msPerMb = 500;
  const r = await run({ api });
  failed(r, /^The disk is full\./);
  assert.equal(encoding.made.length, 1);
  assert.ok(r.ms < 6_000, `${r.ms} ms`);
});

test('too little room, or hardly enough, is asked about before anything is made; the queue gets the reason', async () => {
  const disk = (free: number | null) => { const api = server(); api.free = free; return api; };
  const LESS = 'This video needs about 7.2 MB and D: has 4.8 MB free.', TIGHT = 'This video needs about 7.2 MB and D: has 7.6 MB free. That may not be enough.';
  for (const [free, text] of [[5_000_000, LESS], [8_000_000, TIGHT]] as const) {
    const asked: string[] = [];
    let r = await run({ api: disk(free), extras: { askRoom: async (text) => { asked.push(text); return true; } } });
    complete(r);
    assert.deepEqual(asked, [text]);
    r = await run({ api: disk(free), extras: { askRoom: async () => false } });
    assert.equal(r.error?.name, 'AbortError');
    assert.deepEqual(r.api.log, ['room']);
  }
  sounding.encodes = 0;
  const r = await run({ api: disk(5_000_000) });
  failed(r, LESS);
  assert.deepEqual([r.api.log, sounding.encodes], [['room'], 0], 'nothing was rendered for it');
  complete(await run({ api: disk(8_000_000) }));
  // enough room, and a drive that does not say
  for (const free of [13_000_000, null]) complete(await run({ api: disk(free), extras: { askRoom: () => assert.fail('nothing to ask') } }));
});

test('a video folder that is not there is said at once', async () => {
  const api = server();
  api.refuse = (what) => (what === 'room' ? new Error('Q:\\Videos is not there. Is the drive connected? Choose another video folder in Settings.') : null);
  const r = await run({ api });
  failed(r, /^Q:\\Videos is not there/);
  assert.deepEqual([r.said, encoding.asked], [['Looking into the video folder'], 0]);
});

// ------------------------------------------------------------------ what the encoder can do

test('a size or rate the encoder refuses is said as that; no encoder at all is another matter', async () => {
  const uhd = job(1, { width: 3840, height: 2160, fps: 240 });
  encoding.supports = (c) => !(c.width === 3840 && c.framerate === 240);
  const refused = 'This PC\'s video encoder cannot make 3840 x 2160 at 240 frames a second. Pick a smaller size or frame rate.';
  failed(await run({ job: uhd }), refused);
  encoding.supports = () => false;
  forgetEncoders();
  failed(await run({ job: uhd }), /^This PC has no video encoder the program can use/);
  // that was only for a moment
  encoding.supports = () => true;
  assert.equal((await run({ job: uhd })).error, null);
});

test('only the encoder\'s own "no" counts: after an error or a silence it is asked again', async () => {
  const ask = () => clock.run(encoderOffers(2560, 1440, 60));
  for (const trouble of ['dies', 'hangs'] as const) {
    encoding.tries = () => trouble;
    assert.equal(await ask(), 'failed', trouble);
    failed(await run({ job: job(1, { width: 2560, height: 1440 }) }), trouble === 'dies' ? /cannot make|no video encoder/ : /no video encoder/);
    encoding.tries = () => 'works';
    assert.equal(await ask(), 'yes', `after ${trouble}`);
    forgetEncoders();
  }
  // the graphics card's encoder did not get through its try: the processor for now, not for good
  encoding.tries = (c) => (c.hardwareAcceleration === 'prefer-hardware' ? 'dies' : 'works');
  const pick = async () => (await clock.run(pickH264(1920, 1080, 60)))?.hardware;
  assert.equal(await pick(), false);
  encoding.tries = () => 'works';
  const asked = encoding.asked;
  assert.equal(await pick(), false, 'the export right after the check does not wait for it again');
  assert.equal(encoding.asked, asked);
  clock.sleep(130_000);
  assert.equal(await pick(), true);
  const sure = encoding.asked;
  clock.sleep(3_600_000);
  await pick();
  assert.equal(encoding.asked, sure, 'what worked is remembered');
  // a "no" of the encoder itself
  encoding.supports = (c) => c.width < 2000;
  assert.equal(await ask(), 'no');
});

test('an encoder that hangs in its try does not hold up the export for long, and Cancel not at all', async () => {
  encoding.tries = (c) => (c.hardwareAcceleration === 'prefer-hardware' ? 'hangs' : 'works');
  const r = await run();
  complete(r);
  assert.match(r.result!.encoder, /software/);
  assert.ok(r.ms < 30_000, `${r.ms} ms`);
});

test('the bit rate check of the higher qualities ends too when the encoder hangs, and does not keep a wrong answer', async () => {
  const pick = async () => (await clock.run(pickH264(1920, 1080, 60, 6)))?.hardware;
  // one picture works, the half second of noise does not
  let n = 0;
  encoding.tries = (c) => (c.hardwareAcceleration === 'prefer-hardware' && ++n > 1 ? 'hangs' : 'works');
  assert.equal(await pick(), false);
  encoding.tries = () => 'works';
  clock.sleep(130_000);
  assert.equal(await pick(), false, 'here it gives far less than it is asked for: that is an answer');
});

test('the bit rate of the processor\'s encoder at high frame rates: a measure that failed is made again', async () => {
  // it spends four times what it is asked for at 240 frames a second
  onlySoftware();
  encoding.bytes = Math.round((8e6 * 4) / 8 / 240);
  let failing = true;
  encoding.tries = (c) => (c.width === 640 && failing ? 'dies' : 'works');
  const rate = async () => (await clock.run(pickH264(1920, 1080, 240)))!.config.bitrate!;
  const asked = await rate();
  failing = false;
  assert.equal(await rate(), asked, 'the export right after the check does not wait for it again');
  clock.sleep(130_000);
  const measured = await rate();
  assert.ok(Math.abs(measured - asked / 4) < asked / 100, `${measured} for ${asked}`);
  clock.sleep(3_600_000);
  const tried = encoding.asked;
  assert.deepEqual([await rate(), encoding.asked], [measured, tried]);
});

// ------------------------------------------------------------------ sound, map, slow exports

test('the sound encoder fails once: once more; twice: the export ends with the reason', async () => {
  sounding.fails = 1;
  const r = await run();
  complete(r);
  assert.deepEqual([r.result!.sound, r.result!.note, sounding.encodes], [true, undefined, 2]);
  reset();
  sounding.fails = 9;
  failed(await run(), 'The sound encoder failed: Encoding error. Try again; if it happens again, a driver update may help.');
  assert.equal(sounding.encodes, 2);
  reset();
  sounding.hangs = true;
  const hung = await run();
  failed(hung, /^The sound encoder failed: nothing came back for 30 seconds\./);
});

test('a video without sound or without its map says so', async () => {
  sounding.supported = false;
  let r = await run();
  complete(r);
  assert.deepEqual([r.result!.sound, r.result!.note], [false, NO_AAC_NOTE]);
  assert.doesNotMatch(NO_AAC_NOTE, /adds it/, 'the Media Feature Pack does not help');
  reset();
  sounding.none = true;
  r = await run({ app: { map: null } });
  complete(r);
  assert.deepEqual([r.result!.sound, r.result!.note], [false, `${NO_SOUND_NOTE}\n${NO_MAP_NOTE}`]);
  encoding.hardware = { dies: 5 };
  r = await run({ app: { map: null } });
  assert.equal(r.result!.note, `${PROCESSOR_NOTE}\n${NO_SOUND_NOTE}\n${NO_MAP_NOTE}`);
});

test('a video that could not get its name says where it is', async () => {
  const api = server(), finish = api.exportFileFinish as (id: string) => Promise<{ file: string; bytes: number }>;
  Object.assign(api, { exportFileFinish: async (id: string) => ({ ...await finish(id), note: 'only its name is missing' }) });
  assert.equal((await run({ api })).result!.note, 'only its name is missing');
});

test('an export that is slower than anything says that it is still there', async () => {
  view.drawMs = 20_000;
  const r = await run({ seconds: 1, limit: 1e9 });
  complete(r, 60);
  assert.ok(r.api.log.filter((x) => x === 'alive').length >= 15, 'the server gives up one it hears nothing of for ten minutes');
});

test('the page has its turns between two pictures: a click is not kept waiting', async () => {
  view.drawMs = 400;
  encoding.encodeMs = 1;
  let longest = 0, last = clock.now, ticks = 0;
  const timer = setInterval(() => { longest = Math.max(longest, clock.now - last); last = clock.now; ticks++; }, 5);
  try { await run({ seconds: 0.5 }); } finally { clearInterval(timer); }
  assert.ok(ticks > 25 && longest <= 410, `${longest} ms without a turn`);
});

// ------------------------------------------------------------------ the old way, through ffmpeg

test('no video encoder in the page, or no sound encoder: ffmpeg makes the video when the server has one', async () => {
  for (const missing of ['video', 'sound']) {
    reset();
    forgetEncoders();
    if (missing === 'video') encoding.supports = () => false; else sounding.supported = false;
    const api = server();
    api.ffmpeg = true;
    const r = await run({ api, seconds: 1 });
    assert.deepEqual([r.result?.encoder, r.result?.sound, r.result?.note], ['ffmpeg', true, undefined], r.error?.message);
    assert.deepEqual(api.jpegs, moments(60));
    assert.ok(api.wav > 48_000);
    assert.ok(!api.log.includes('begin'), missing);
  }
  // none there either
  reset();
  forgetEncoders();
  encoding.supports = () => false;
  failed(await run(), /^This PC has no video encoder the program can use/);
  sessionStorage.setItem('kzds.exportMethod', 'ffmpeg');
  failed(await run(), 'ffmpeg could not be started, so the video cannot be made.');
});

test('through ffmpeg: the graphics card goes away in the middle, Cancel, a video without sound', async () => {
  const old = (): Server => { sessionStorage.setItem('kzds.exportMethod', 'ffmpeg'); return Object.assign(server(), { ffmpeg: true }); };
  let r!: Run;
  for (const heard of [0, 1, 60]) {
    for (const n of [0, 30, 59]) {
      reset();
      before(n, () => { card.take({ all: true, heard }); setTimeout(() => card.give(), 900); });
      r = await run({ api: old(), seconds: 1 });
      assert.deepEqual(r.api.jpegs, moments(60), `heard ${heard} ms after picture ${n}: ${r.error?.message}`);
      assert.ok(r.said.includes('Waiting for the graphics card...'));
    }
  }
  reset();
  before(30, () => card.take({ all: true }));
  failed(await run({ api: old(), seconds: 1 }), CARD);
  reset();
  const ctrl = new AbortController();
  before(30, () => ctrl.abort());
  r = await run({ api: old(), seconds: 1, signal: ctrl.signal });
  assert.deepEqual([r.error?.name, r.api.log.includes('old cancel')], ['AbortError', true]);
  reset();
  sounding.none = true;
  r = await run({ api: old(), seconds: 1 });
  assert.deepEqual([r.result!.sound, r.result!.note, r.api.wav], [false, NO_SOUND_NOTE, 0]);
});

test('a video for a web site: the index in front, the same file for the same pictures, words of its own, and always a sound track', async () => {
  const { now } = Date, texts: string[] = [];
  const frameText = (n: number, all: number, left: number): string => { assert.ok(n <= all && left >= 0); return `${n} of ${all}`; };
  const made = async (later: number, extras: Extras = { forSite: true, frameText }): Promise<{ r: Run; file: Buffer }> => {
    Date.now = () => now() + later;
    try {
      const r = await run({ extras, on: (l) => { if (/^\d+ of \d+$/.test(l)) texts.push(l); } }), file = Buffer.from([...r.api.files.values()][0]);
      return { r, file };
    } finally { Date.now = now; }
  };
  const one = await made(0), two = await made(86_400_000);
  complete(one.r);
  assert.equal(texts.at(-1), '180 of 180');
  assert.equal(one.r.result!.bytes, one.file.length);
  assert.ok(one.file.equals(two.file), 'it does not say when it was made');
  assert.ok(!(await made(0, {})).file.equals((await made(86_400_000, {})).file), 'one that is exported does');
  const at = (box: string): number => one.file.indexOf(box, 0, 'latin1');
  assert.ok(at('moov') > 0 && at('moov') < at('mdat'));
  // the sounds could not be loaded, or there is no encoder for them
  sounding.none = true;
  const none = await made(0);
  sounding.none = false;
  sounding.supported = false;
  const without = await made(0);
  for (const { r, file } of [none, without]) {
    complete(r);
    assert.equal(r.result!.sound, false);
    assert.ok(file.includes('mp4a') && file.includes(Buffer.from([0x21, 0x00, 0x49, 0x90, 0x02, 0x19, 0x00, 0x23, 0x80, 0x21, 0x00, 0x49])), 'silence, frame after frame');
  }
  assert.equal(none.r.result!.note, NO_SOUND_NOTE);
  assert.equal(without.r.result!.note, NO_AAC_NOTE.replace(' With ffmpeg installed the video gets its sound.', ''), 'ffmpeg is no help here');
});

test('the processor\'s encoder on demand, as the checks of the program ask for it', async () => {
  sessionStorage.setItem('kzds.exportMethod', 'software');
  const r = await run({ seconds: 1 });
  complete(r, 60);
  noEncoderOf('hardware');
  assert.equal(r.result!.note, undefined);
});

test('nothing to export, and no demo', async () => {
  const none = await run({ job: { ...job(1), clips: [] } });
  failed(none, 'There is nothing to export: every clip is empty.');
  assert.deepEqual(none.api.log, []);
  failed(await run({ app: { timeline: null } }), /^Open the demo/);
});

test('another demo is opened in the middle', async () => {
  const over: Record<string, unknown> = {};
  before(50, () => { over.timeline = { ...timeline }; });
  const live = app(server()) as unknown as Record<string, unknown>;
  Object.defineProperty(live, 'timeline', { get: () => over.timeline ?? timeline });
  await assert.rejects(clock.run(exportJob(job(3), live as never, () => {})), /^Error: Another demo was opened during the export\.$/);
  assert.equal(frames.open, 0);
});
