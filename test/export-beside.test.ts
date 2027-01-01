// The smaller video that an export makes of the same pictures (src/clips/beside.ts): it has every picture, costs no second
// drawing, and whatever goes wrong with it is no matter for the export. The real exporter on a made-up page
// (./export-stand.ts), whose clock does not wait.
//   node test/export-beside.test.ts
import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { app, card, clock, encodersLeft, encoding, frames, job, listenersLeft, pause, picturesIn, reset, server, sounding, view, type Server, type Trouble } from './export-stand.ts';

clock.install();
after(() => clock.uninstall());
const { exportJob, exportRunning, PROCESSOR_NOTE } = await import('../src/clips/exporter.ts');
const { forgetEncoders } = await import('../src/clips/mp4/webcodecs.ts');
type Result = Awaited<ReturnType<typeof exportJob>>;

const { info, warn } = console;
let said: string[] = [];
beforeEach(() => {
  reset();
  forgetEncoders();
  said = [];
  console.info = console.warn = (...a: unknown[]) => { said.push(a.map((x) => (x instanceof Error ? x.message : String(x))).join(' ')); };
});
after(() => Object.assign(console, { info, warn }));

interface Setup { seconds?: number; fps?: number; video?: Server; small?: Server; signal?: AbortSignal; app?: Record<string, unknown> }
interface Both {
  result: Result | null;
  error: Error | null;
  /** The pictures of the export and of the smaller one. */
  video: ReturnType<typeof picturesIn>;
  small: ReturnType<typeof picturesIn>;
  /** The files themselves. */
  files: [Buffer | undefined, Buffer | undefined];
  servers: [Server, Server];
  /** When it was over, and how long it took. */
  over: number;
  ms: number;
}
/** An export of 1920 x 1080 with one of 1280 x 720 beside it. */
async function both(o: Setup = {}): Promise<Both> {
  const servers: [Server, Server] = [o.video ?? server(), o.small ?? server()], t0 = clock.now, j = job(o.seconds ?? 3);
  let result: Result | null = null, error: Error | null = null;
  const beside = { output: { ...j.output, width: 1280, height: 720, fps: o.fps ?? 60, crf: 27 }, api: servers[1] as never };
  try { result = await clock.run(exportJob(j, app(servers[0], o.app), () => {}, o.signal, { beside, forSite: true }), 900_000); } catch (err) { error = err as Error; }
  const over = clock.now, files = servers.map((s) => { const [f] = s.files.values(); return f && Buffer.from(f); }) as Both['files'];
  // whatever happened: nothing is left behind (once the last answers are in, and the tries that hang are over)
  await clock.run(pause(60_000));
  assert.deepEqual([exportRunning(), servers[0].open, servers[1].open, frames.open, encodersLeft(), listenersLeft()], [false, 0, 0, 0, 0, 0]);
  assert.equal(result?.besideBytes, files[1]?.length, 'it says how large the smaller one is, if there is one');
  return { result, error, files, servers, over, ms: over - t0, video: files[0] ? picturesIn(files[0]) : [], small: files[1] ? picturesIn(files[1]) : [] };
}

const at = (time: number): string => `@${(100 + time).toFixed(4)}`;
/** The export has every picture once, in order, and each shows its own moment. */
function whole(b: Both, count = 180): void {
  assert.deepEqual(b.video.map((p) => p.shows), Array.from({ length: count }, (_, i) => at(i / 60)), b.error?.message);
}
/** ... and so has the smaller one. */
function bothWhole(b: Both, count = 180): void {
  whole(b, count);
  assert.deepEqual(b.small, b.video);
}
/** There is only the export, and nobody has to hear of the other one. */
function alone(b: Both, count = 180): void {
  whole(b, count);
  assert.deepEqual([b.small.length, b.result!.besideBytes, b.result!.note], [0, undefined, undefined]);
  assert.equal(b.servers[1].log.filter((x) => x === 'begin').length, b.servers[1].log.filter((x) => x === 'cancel').length, 'what was begun of it is taken back');
}
/** The encoders that were used, by the height of their pictures. */
const used = (): string[] => encoding.made.map((e) => `${e.height} ${e.hardware ? 'card' : 'processor'}`);
/** Something goes wrong with the smaller one only. */
const smallOne = (t: Trouble): void => { encoding.only = (c) => (c.height === 720 ? t : undefined); };
/** Does `what` right before picture `n` of the 3D view is drawn. */
const before = (n: number, what: () => void): void => { view.onRender = (k) => { if (k === n) what(); }; };
const sizeIn = (f: Buffer): number[] => [0, 2].map((i) => f.readUInt16BE(f.indexOf('avc1', f.indexOf('stsd')) + 28 + i));

// ------------------------------------------------------------------ what it is

test('it has every picture of the export, for no more drawing, and the same sound', async () => {
  encoding.bytes = (c) => (c.bitrate ?? 0) / 8 / (c.framerate ?? 60);
  const b = await both(), [video, small] = b.files;
  bothWhole(b);
  assert.equal(view.renders, 180, 'each was drawn once');
  assert.deepEqual([sizeIn(video!), sizeIn(small!)], [[1920, 1080], [1280, 720]]);
  assert.ok(small!.length < 0.3 * video!.length && small!.length > 1e6, `${small!.length} of ${video!.length}`);
  assert.equal(sounding.encodes, 1, 'the sound was made once');
  for (const f of [video!, small!]) assert.ok(f.includes('SOUND') && f.indexOf('moov') < f.indexOf('mdat'));
  assert.deepEqual(b.result!.note, undefined);
  assert.equal(encoding.asked, 2, 'nobody else was asked about encoders');
});

test('it can have half the pictures, and is never longer than the export', async () => {
  for (const seconds of [3, 3 + 1 / 60, 1 / 60]) {
    reset();
    const b = await both({ seconds, fps: 30 }), count = Math.round(60 * seconds);
    whole(b, count);
    const half = Math.max(1, Math.floor(count / 2));
    assert.deepEqual(b.small.map((p) => [p.index, p.shows]), Array.from({ length: half }, (_, i) => [i, at(i / 30)]), `${count} pictures`);
    assert.ok(b.small[0].key && b.small[60]?.key !== false, 'a key picture every two seconds');
  }
});

test('a frame rate that does not fit: no smaller one', async () => { alone(await both({ fps: 50 })); });

test('without a sound both have a silent track', async () => {
  sounding.none = true;
  const b = await both();
  bothWhole({ ...b, result: null });
  for (const f of b.files) assert.ok(f!.includes('mp4a') && f!.includes('SoundHandler'));
});

test('neither of them says when it was made', async () => {
  const { now } = Date, one = await both({ seconds: 1 });
  Date.now = () => now() + 86_400_000;
  try { assert.deepEqual((await both({ seconds: 1 })).files, one.files); } finally { Date.now = now; }
});

test('a server that is slower for the smaller one: the export waits, and its pictures do not pile up', async () => {
  const small = server();
  small.msPerMb = 400;
  encoding.bytes = 60_000;
  let most = 0;
  view.onRender = () => { most = Math.max(most, frames.open); };
  const b = await both({ seconds: 20, small });
  bothWhole(b, 1200);
  assert.ok(most < 20, `${most} pictures at a time`);
  assert.ok(small.largest <= 16 * 2 ** 20);
});

// ------------------------------------------------------------------ the place at the graphics card

test('the card encodes one video at a time: the export keeps its encoder, and there is no smaller one', async () => {
  encoding.places = 1;
  const b = await both();
  alone(b);
  assert.deepEqual(used(), ['1080 card', '720 card'], 'the export was there first');
  // and the card is not blamed for it
  encoding.places = Infinity;
  encoding.made = [];
  bothWhole(await both());
  assert.deepEqual(used(), ['1080 card', '720 card']);
});

test('the card does not take the size of the export: the processor makes that, and the card the smaller one', async () => {
  encoding.supports = (c) => c.height !== 1080 || c.hardwareAcceleration === 'prefer-software';
  bothWhole(await both());
  assert.deepEqual(used(), ['1080 processor', '720 card']);
  // (unless only the processor is to be used)
  encoding.made = [];
  sessionStorage.setItem('kzds.exportMethod', 'software');
  bothWhole(await both());
  assert.deepEqual(used(), ['1080 processor', '720 processor']);
});

test('an encoder that gives nothing back for long does not hold up the smaller one for ever', async () => {
  Object.assign(encoding, { capacity: 200, swallows: true, encodeMs: 3_000 });
  let most = 0;
  view.onRender = () => { most = Math.max(most, frames.open); };
  const b = await both({ seconds: 4 });
  bothWhole(b, 240);
  assert.ok(most <= 40, `${most} pictures waited`);
});

test('a video that is over before its encoder has given anything back', async () => {
  encoding.encodeMs = 2_000;
  bothWhole(await both({ seconds: 0.1 }), 6);
});

// ------------------------------------------------------------------ something goes wrong with it

for (const [what, trouble] of [['fails at its first picture', { dies: 0 }], ['fails in the middle', { dies: 90 }], ['fails at its last picture', { dies: 179 }], ['stops answering', { hangs: 50 }], ['stops answering at the end', { hangs: 178 }]] as [string, Trouble][]) {
  test(`its encoder ${what}: the export is made as if nothing was`, async () => {
    smallOne(trouble);
    const b = await both();
    alone(b);
    assert.deepEqual(used(), ['1080 card', '720 card'], 'and with the encoder that it had');
    assert.equal(view.renders, 180);
    assert.ok(b.ms < 14_000, `${b.ms} ms`);
    assert.ok(said.some((l) => l.includes('the smaller video beside this one is given up')), 'the log knows of it');
    // the next time the processor does it, unless the card had no place for it from the start
    encoding.only = () => undefined;
    encoding.made = [];
    bothWhole(await both());
    assert.deepEqual(used(), ['1080 card', trouble.dies === 0 ? '720 card' : '720 processor']);
  });
}

test('its encoder takes the graphics process down: the export goes on without it', async () => {
  smallOne({ crashes: 60 });
  const b = await both();
  alone(b);
  assert.deepEqual(used(), ['1080 card', '720 card', '1080 card']);
});

test('the graphics card restarts while it encodes the smaller one too: for the rest of the run the processor does that', async () => {
  // (the encoders say so at once, the page hears of it later, and of its canvases last: that is how it was in the real program)
  for (const [heard, flatLater] of [[0, 0], [60, 0], [0, 40], [60, 40]]) {
    reset();
    forgetEncoders();
    view.drawMs = 5;
    before(80, () => { card.take({ all: true, heard, flatLater }); setTimeout(() => card.give(), 900); });
    alone(await both());
    encoding.made = [];
    view.onRender = null;
    bothWhole(await both());
    assert.deepEqual(used(), ['1080 card', '720 processor'], `heard after ${heard} ms, of the canvases ${flatLater} ms later`);
  }
  // the program is started again
  sessionStorage.clear();
  encoding.made = [];
  bothWhole(await both());
  assert.deepEqual(used(), ['1080 card', '720 card']);
  // ... and it is no reason when only the view went away, or when the processor made the smaller one
  for (const all of [false, true]) {
    reset();
    forgetEncoders();
    if (all) encoding.supports = (c) => c.height !== 720 || c.hardwareAcceleration === 'prefer-software';
    before(80, () => { card.take({ all }); setTimeout(() => card.give(), 900); });
    alone(await both());
    view.onRender = null;
    encoding.supports = () => true;
    forgetEncoders();
    encoding.made = [];
    bothWhole(await both());
    assert.deepEqual(used(), ['1080 card', '720 card']);
  }
});

test('trying the encoder of the smaller one takes the graphics card down: that happens once, and the card goes on with everything else', async () => {
  for (const byItself of [false, true]) {
    reset();
    forgetEncoders();
    encoding.tries = (c) => (c.height === 720 && c.hardwareAcceleration === 'prefer-hardware' ? 'crashes' : 'works');
    const small = async (): Promise<void> => {
      const j = job(1, { width: 1280, height: 720, crf: 27 }), r = await clock.run(exportJob(j, app(server()), () => {}, undefined, { forSite: true, smaller: true }));
      assert.match(r.encoder, /software/);
    };
    if (byItself) await small(); else alone(await both());
    assert.equal(card.restarts, 1);
    encoding.made = [];
    // from now on nobody tries it any more: neither beside an export nor by itself
    bothWhole(await both());
    await small();
    bothWhole(await both());
    assert.deepEqual(used(), ['1080 card', '720 processor', '720 processor', '1080 card', '720 processor']);
    assert.equal(card.restarts, 1);
  }
});

test('the encoder of the smaller one takes the graphics card down when that is made by itself: that happens once, too', async () => {
  for (const crashes of [30, 400]) {
    reset();
    forgetEncoders();
    encoding.only = (c) => (c.height === 720 && c.hardwareAcceleration === 'prefer-hardware' ? { crashes } : undefined);
    const api = server(), r = await clock.run(exportJob(job(12, { width: 1280, height: 720, crf: 27 }), app(api), () => {}, undefined, { forSite: true, smaller: true }), 900_000);
    assert.match(r.encoder, /software/);
    assert.deepEqual(picturesIn([...api.files.values()][0]).map((p) => p.shows), Array.from({ length: 720 }, (_, i) => at(i / 60)));
    assert.equal(card.restarts, 1, `at picture ${crashes}`);
    encoding.made = [];
    bothWhole(await both());
    assert.deepEqual(used(), ['1080 card', '720 processor']);
  }
});

test('the processor makes the smaller one by itself, and the graphics card restarts meanwhile: it goes on with that', async () => {
  encoding.supports = (c) => c.hardwareAcceleration === 'prefer-software';
  before(80, () => { card.take({ all: true, heard: 60 }); setTimeout(() => card.give(), 960); });
  const api = server(), r = await clock.run(exportJob(job(3, { width: 1280, height: 720, crf: 27 }), app(api), () => {}, undefined, { forSite: true, smaller: true }), 900_000);
  assert.deepEqual(picturesIn([...api.files.values()][0]).map((p) => p.shows), Array.from({ length: 180 }, (_, i) => at(i / 60)));
  assert.deepEqual([r.note, card.restarts], [undefined, 1]);
});

test('the graphics card goes down with every encoder of its own: the third restart never comes, and the export is made', async () => {
  encoding.tries = (c) => (c.height === 720 && c.hardwareAcceleration === 'prefer-hardware' ? 'crashes' : 'works');
  encoding.hardware = { crashes: 30 };
  const b = await both();
  whole(b);
  assert.deepEqual([b.result!.note, card.restarts], [PROCESSOR_NOTE, 2]);
  // without a smaller one it gets its second chance, as always
  reset();
  forgetEncoders();
  sessionStorage.clear();
  encoding.hardware = { crashes: 30 };
  const r = await clock.run(exportJob(job(3), app(server()), () => {}), 900_000);
  assert.deepEqual([r.note, card.restarts, used()], [PROCESSOR_NOTE, 2, ['1080 card', '1080 card', '1080 processor']]);
});

test('the graphics card goes down with an encoder of its own, and Cancel comes while it is waited for: that counts all the same', async () => {
  for (const byItself of [false, true]) {
    reset();
    forgetEncoders();
    encoding.only = (c) => (c.height === 720 && c.hardwareAcceleration === 'prefer-hardware' ? { crashes: 60 } : undefined);
    const cancelled = async (): Promise<void> => {
      const ctrl = new AbortController(), heard = (_: number, label: string): void => { if (/^Waiting for the graphics card/.test(label)) ctrl.abort(); };
      const j = job(3, byItself ? { width: 1280, height: 720, crf: 27 } : {}), beside = { output: { ...j.output, width: 1280, height: 720, fps: 60, crf: 27 }, api: server() as never };
      await assert.rejects(clock.run(exportJob(j, app(server()), heard, ctrl.signal, { forSite: true, ...(byItself ? { smaller: true } : { beside }) }), 900_000), { name: 'AbortError' });
      await clock.run(pause(60_000));
    };
    await cancelled();
    assert.equal(card.restarts, 1);
    // the next time it goes down once more at most, and both are made
    encoding.made = [];
    const b = await both();
    whole(b);
    assert.deepEqual([used(), card.restarts], byItself ? [['1080 card', '720 card', '1080 processor', '720 processor'], 2] : [['1080 card', '720 processor'], 1]);
    bothWhole(b);
  }
});

test('the card only encodes the smaller one, and goes down with it: that counts for its next video', async () => {
  encoding.supports = (c) => c.height !== 1080 || c.hardwareAcceleration === 'prefer-software';
  encoding.only = (c) => (c.height === 720 && c.hardwareAcceleration === 'prefer-hardware' ? { crashes: 60 } : undefined);
  alone(await both());
  assert.deepEqual(used(), ['1080 processor', '720 card', '1080 processor']);
  // (the same size in an export by itself)
  encoding.made = [];
  const r = await clock.run(exportJob(job(3, { width: 1280, height: 720 }), app(server()), () => {}), 900_000);
  assert.deepEqual([r.note, used(), card.restarts], [PROCESSOR_NOTE, ['720 card', '720 processor'], 2]);
});

test('the encoder of the smaller one only failed: that costs the card\'s encoder nothing for other videos', async () => {
  for (const [byItself, trouble, encoders] of [
    [false, { dies: 60 }, ['card', 'card']], [false, { crashes: 60 }, ['card', 'processor']], [true, { dies: 60 }, ['card', 'card']], [true, { crashes: 60 }, ['card', 'processor']],
  ] as const) {
    reset();
    forgetEncoders();
    encoding.only = (c) => (c.height === 720 && c.hardwareAcceleration === 'prefer-hardware' ? trouble : undefined);
    if (byItself) await clock.run(exportJob(job(3, { width: 1280, height: 720, crf: 27 }), app(server()), () => {}, undefined, { forSite: true, smaller: true }), 900_000);
    else alone(await both());
    encoding.only = () => undefined;
    encoding.made = [];
    // the card restarts once under a usual export, for a reason of its own
    before(400, () => { card.take({ all: true }); setTimeout(() => card.give(), 900); });
    const r = await clock.run(exportJob(job(9), app(server()), () => {}), 900_000);
    assert.deepEqual(encoding.made.map((e) => (e.hardware ? 'card' : 'processor')), encoders, `${byItself ? 'by itself' : 'beside an export'}, ${JSON.stringify(trouble)}`);
    assert.equal(r.note, encoders[1] === 'card' ? undefined : PROCESSOR_NOTE);
  }
});

test('the graphics card restarts while the encoder of the processor is tried: that says nothing about the one of the card', async () => {
  encoding.supports = (c) => c.height !== 720 || c.hardwareAcceleration === 'prefer-software';
  encoding.tries = (c) => (c.height === 720 ? 'crashes' : 'works');
  alone(await both());
  Object.assign(encoding, { supports: () => true, tries: () => 'works', made: [] });
  forgetEncoders();
  bothWhole(await both());
  assert.deepEqual(used(), ['1080 card', '720 card']);
});

test('the graphics card restarts while the encoder of the smaller one is waited for, which never answers again: the export sees to it at once', async () => {
  for (const n of [40, 90, 150]) {
    reset();
    forgetEncoders();
    // (the processor's encoder gives no sign of it, and it is always behind a little)
    encoding.supports = (c) => c.height !== 720 || c.hardwareAcceleration === 'prefer-software';
    Object.assign(encoding, { afterCard: 'silent', capacity: 1, encodeMs: 5 });
    view.drawMs = 2;
    before(n, () => { card.take({ all: true, heard: 60 }); setTimeout(() => card.give(), 960); });
    const b = await both();
    alone(b);
    assert.ok(b.ms < 5_000, `picture ${n}: ${b.ms} ms`);
  }
});

for (const all of [false, true]) {
  for (const n of [0, 1, 80, 179]) {
    test(`${all ? 'the graphics process is started again' : 'the 3D view goes away'} at picture ${n}: the export goes on, and the smaller one is given up`, async () => {
      view.drawMs = 5;
      before(n, () => { card.take({ all, heard: 60 }); setTimeout(() => card.give(), 900); });
      const b = await both();
      alone(b);
      assert.equal(used().filter((x) => x === '1080 card').length, all ? 2 : 1);
    });
  }
}

test('the encoder of the export fails: the processor makes both', async () => {
  encoding.only = (c) => (c.height === 1080 && c.hardwareAcceleration === 'prefer-hardware' ? { dies: 90 } : undefined);
  const b = await both();
  bothWhole(b);
  assert.equal(b.result!.note, PROCESSOR_NOTE);
  assert.deepEqual(used(), ['1080 card', '720 card', '1080 processor', '720 processor']);
  assert.deepEqual(b.servers[1].log.filter((x) => x === 'begin' || x === 'cancel' || x === 'finish'), ['begin', 'cancel', 'begin', 'finish']);
});

test('no encoder takes its size: its file is not even begun', async () => {
  encoding.supports = (c) => c.height !== 720;
  const b = await both();
  alone(b);
  assert.deepEqual(b.servers[1].log, []);
});

test('its file cannot be begun, written or finished: the export is made all the same', async () => {
  for (const step of ['begin', 'append', 'write', 'finish']) {
    reset();
    const small = server();
    small.refuse = (what) => (what === step ? new Error('The disk is full.') : null);
    const b = await both({ small });
    whole(b);
    assert.deepEqual([b.small.length, b.result!.besideBytes, b.result!.note], [0, undefined, undefined], step);
    assert.ok(said.some((l) => l.includes('The disk is full.')), step);
    said = [];
  }
});

test('the disk has room for the export only: it is made without the smaller one', async () => {
  // (3 seconds: 7.6 MB and 1.5 MB, and as much to spare as an export by hand wants without asking)
  for (const [free, small] of [[15_600_000, 1], [15_300_000, 0], [9_200_000, 0]]) {
    const video = server();
    video.free = free;
    const b = await both({ video });
    if (small) { bothWhole(b); continue; }
    alone(b);
    assert.deepEqual(b.servers[1].log, []);
  }
  const video = server();
  video.free = 7_000_000;
  assert.match((await both({ video })).error?.message ?? '', /^This video needs about 7\.\d MB and D: has 6\.7 MB free\.$/);
});

// ------------------------------------------------------------------ Cancel

const cancels: [string, (go: () => void) => Setup | void][] = [
  ['while its encoder is tried out', (go) => { encoding.tries = (c) => (c.height === 720 ? 'hangs' : 'works'); setTimeout(go, 3_000); }],
  ['while its file is begun', (go) => { const small = server(); small.refuse = (w) => { if (w === 'begin') go(); return null; }; return { small }; }],
  ['while its pictures wait for the encoder of the export', (go) => { Object.assign(encoding, { capacity: 200, encodeMs: 5_000 }); before(20, go); }],
  ['in the middle', (go) => { before(90, go); }],
  ['while its encoder hangs', (go) => { smallOne({ hangs: 50 }); setTimeout(go, 9_000); }],
  ['while its encoder hangs over the last pictures', (go) => { smallOne({ hangs: 178 }); setTimeout(go, 9_000); }],
  ['while its slow server is waited for', (go) => { const small = server(); small.msPerMb = 1e6; encoding.bytes = 60_000; setTimeout(go, 20_000); return { small, seconds: 60 }; }],
];
for (const [when, setup] of cancels) {
  test(`Cancel ${when}: nothing is left of both`, async () => {
    const ctrl = new AbortController();
    let pressed = 0;
    const o = setup(() => { if (!pressed) { pressed = clock.now; ctrl.abort(); } }) ?? {}, b = await both({ ...o, signal: ctrl.signal });
    assert.equal(b.error?.name, 'AbortError', b.error?.message ?? 'it was not cancelled');
    assert.ok(pressed && b.over - pressed <= 300, `it took ${b.over - pressed} ms`);
    for (const s of b.servers) assert.deepEqual([s.files.size, s.log.filter((x) => x === 'begin').length], [0, s.log.filter((x) => x === 'cancel').length]);
    assert.ok(!said.some((l) => l.includes('given up')), 'and nobody complains about it');
  });
}

test('Cancel when only its end is missing: the export is there, and the smaller one is not', async () => {
  const ctrl = new AbortController(), small = server();
  Object.assign(small, { exportFileWrite: () => { ctrl.abort(); return new Promise(() => {}); } });
  const b = await both({ small, signal: ctrl.signal });
  whole(b);
  assert.deepEqual([b.small.length, b.result!.besideBytes], [0, undefined]);
});
