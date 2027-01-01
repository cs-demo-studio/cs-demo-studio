// The window "Share clip" from the click to the link: the real window (src/share/window.ts), the real exporter on a made-up
// page (./export-stand.ts), the real local server and a clip site that keeps to the contract (./fake/clipsite.ts). The
// clock of the page does not wait, only the requests to the site take their real time.
//   node test/share-window.test.ts
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { after, afterEach, beforeEach, test } from 'node:test';
import { existsSync, mkdtempSync, readdirSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import type { Highlight, RenderJob } from '../src/highlights/types.ts';
import { app as standApp, Canvas, card, clock, encoding, frames, job as standJob, pause, phase, picturesIn, reset, sounding, timeline, view } from './export-stand.ts';
import { clipSite, type Clip, type ClipSite, type Trouble } from './fake/clipsite.ts';
import { SmallElement, smallPage } from './small-dom.ts';
import { tidy } from './tidy.ts';

const dir = mkdtempSync(path.join(os.tmpdir(), 'kzds-share-window-')), DATA = path.join(dir, 'data'), SHARES = path.join(DATA, 'tmp', 'share');
Object.assign(process.env, { KZDS_DATA_DIR: DATA, KZDS_VIDEOS_DIR: path.join(dir, 'videos'), KZDS_KZ_OFFLINE: '1' });

// (what only the build can load: styles, and the list of the program's modules)
registerHooks({ load: (url, context, next) => (/\.css$|\/src\/app\/modules\.ts$/.test(url) ? { format: 'module', source: 'export const loadModule = null;', shortCircuit: true } : next(url, context)) });
const { key } = smallPage();
/** How large a JPEG gets. */
let jpegBytes = (_quality: number, _width: number): number => 90_000;
/** A canvas that is an element of the page and remembers what was drawn on it. */
function canvas(): SmallElement {
  const el = new SmallElement('canvas'), c = new Canvas();
  for (const k of ['width', 'height', 'shows'] as const) Object.defineProperty(el, k, { get: () => c[k], set: (v: never) => { c[k] = v; } });
  return Object.assign(el, {
    getContext: (kind: string) => c.getContext(kind),
    addEventListener: (ev: string, f: () => void, o?: { signal?: AbortSignal }) => c.addEventListener(ev, f, o),
    toBlob: (cb: (b: Blob) => void, type: string, quality: number) => { cb(new Blob([Uint8Array.of(0xff, 0xd8), `${c.shows} ${c.width}x${c.height};`, new Uint8Array(jpegBytes(quality, c.width))], { type })); },
  }) as unknown as SmallElement;
}
const page = globalThis.document as unknown as { body: SmallElement; createElement(tag: string): unknown; execCommand(): boolean };
page.createElement = (tag) => (tag === 'canvas' ? canvas() : new SmallElement(tag));
page.execCommand = () => false;

const { handleApi } = await import('../server/api.ts');
const server = await import('../server/share.ts');
const { patience } = await import('../server/clipsite.ts');
/** The page and its local server without a network between them. */
async function ask(url: string, init: RequestInit = {}): Promise<Response> {
  init.signal?.throwIfAborted();
  const body = init.body instanceof Blob ? Buffer.from(await init.body.arrayBuffer()) : Buffer.from(String(init.body ?? ''));
  const req = Object.assign(Readable.from(body.length ? [body] : []), { method: init.method ?? 'GET', url, headers: { host: '127.0.0.1:1', 'content-type': new Headers(init.headers).get('content-type') ?? '' } });
  let text = '', done = (): void => {};
  const ended = new Promise<void>((r) => { done = r; });
  const res = { statusCode: 200, headersSent: false, setHeader() {}, end(t?: string) { this.headersSent = true; text = t ?? ''; done(); } };
  await handleApi(req as unknown as IncomingMessage, res as unknown as ServerResponse);
  await ended;
  return new Response(res.statusCode === 204 ? null : text, { status: res.statusCode });
}
globalThis.fetch = ask as typeof fetch;
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { sendBeacon: (url: string) => { void ask(url, { method: 'POST' }); return true; } } });

const { HttpServerApi } = await import('../src/app/api.ts');
const { SAMPLE } = await import('../src/app/sample.ts');
const { openDemo } = await import('../src/app/loaddemo.ts');
const { exportRunning, NO_SOUND_NOTE } = await import('../src/clips/exporter.ts');
const { forgetEncoders } = await import('../src/clips/mp4/webcodecs.ts');
const { ShareApi } = await import('../src/share/api.ts');
const { openShare, SAMPLE_CLIP } = await import('../src/share/window.ts');
const { Dialog } = await import('../src/ui/widgets.ts');
// (the texts of the small page are no nodes that could be changed)
Dialog.prototype.setTitle = function (t) { (this.titleEl as unknown as SmallElement).childNodes[0] = t; };
type Places = Parameters<typeof openShare>[0];

clock.install();
let site: ClipSite, step = 10;
const { log, info, warn, error } = console;
const said: string[] = [];
/** What Windows was told, what the browser was given to open, and what is on the clipboard. */
let busy: ({ what: string; progress: number } | null)[] = [], opened: string[] = [], clipboard = '', copies = true;
beforeEach(async () => {
  reset();
  forgetEncoders();
  encoding.bytes = (c) => (c.bitrate ?? 0) / 8 / (c.framerate ?? 60);
  jpegBytes = () => 90_000;
  // (the clock of the page runs ahead of the site, so nothing here is over by it)
  Object.assign(patience, { browserMs: 1e12, lateMs: 1e12, quickMs: 1e12, endMs: 1e12 });
  localStorage.removeItem('kzds.shareListed');
  site = await clipSite();
  process.env.KZDS_SITE = site.url;
  [busy, opened, clipboard, copies] = [[], [], '', true];
  Object.assign(globalThis, { kzds: { openExternal: (u: string) => { opened.push(u); }, copy: async (t: string) => { if (copies) clipboard = t; return copies; }, setBusy: (b: never) => { busy.push(b); } } });
  console.log = console.info = console.warn = console.error = (...a: unknown[]) => { said.push(a.map((x) => (x instanceof Error ? x.stack : String(x))).join(' ')); };
});
afterEach(async () => {
  site.trouble = () => {};
  site.speed = Infinity;
  for (const w of windows()) w.remove();
  await clock.run((async () => { await server.stopAllShares(); await ask('/api/share/signout', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }); while (server.activeShareCount()) await pause(10); })(), Infinity);
  await site.close();
  Object.assign(console, { log, info, warn, error });
});
after(async () => { clock.uninstall(); await tidy(dir); });

const windows = (): SmallElement[] => page.body.querySelectorAll('.vg-modal-layer');
/** What can be read: not what is hidden. */
const seen = (el: SmallElement | undefined): string => (!el || el.hidden ? '' : el.childNodes.map((c) => (typeof c === 'string' ? c : seen(c))).join(''));
const NAMES = ['', 'rook', 'moss', 'Nightjar', 'Ash', 'Dune', 'kestrel', 'Wren', 'Flint', 'sable', 'Quill'];

function clip(kills: number[], more: Partial<Highlight> = {}): Highlight {
  return {
    id: 'auto:3', kind: 'multi', badges: ['4K', '1v1 clutch'], slot: 3, playerName: 'Nightjar', round: 5, liveRound: 4,
    kills: kills.map((time, i) => ({ time, victim: 6 + i, weapon: 'deagle', headshot: i === 0, tags: [] })), autoStart: 100, autoEnd: 104, start: 100, end: 104, coverage: 1, ...more,
  };
}

interface Setup { seconds?: number; kills?: number[]; movie?: boolean; clip?: Partial<Highlight>; job?: RenderJob; app?: Record<string, unknown>; state?: Record<string, unknown> }
interface Shown {
  places: Places;
  /** Everything the window says; '' when it is closed. */
  text(): string;
  /** The line at its bottom: who is signed in, how far it is, or what went wrong. */
  line(): string;
  /** All of these lines so far, a run of frames or MB as one. */
  lines: string[];
  title(): SmallElement;
  tick(): SmallElement;
  buttons(): string[];
  button(text: string): SmallElement;
  press(text: string): void;
  until(what: string | RegExp | (() => unknown)): Promise<void>;
  /** The person signs in in their browser. */
  browse(say?: 'allow' | 'cancel'): Promise<void>;
  closed: boolean;
}
async function open(o: Setup = {}): Promise<Shown> {
  const h = clip(o.kills ?? [101, 102.5], o.clip), seconds = o.seconds ?? 4;
  const job = o.job ?? standJob(seconds, { width: 1280, height: 720, fps: 30, crf: 6 }, { highlightId: h.id, slot: 3, killTimes: h.kills.map((k) => k.time) });
  const tl = { ...timeline, info: { ...timeline.info, mapName: 'de_inferno' }, nameAt: (slot: number) => NAMES[slot] ?? '' };
  const app = standApp(new HttpServerApi(), { timeline: tl, state: { demoPath: 'C:\\x.dem', ...o.state }, aspect: '16:9', pause() { paused = true; }, ...o.app }) as unknown as Places['app'];
  let paused = false;
  const project = { jobOf: () => job, byId: (id: string) => (id === h.id ? h : null), exporting: false, emit() {} } as unknown as Places['project'];
  const thumbs = { show: (_h: Highlight, img: HTMLImageElement) => { img.src = 'data:picture'; } };
  const s: Shown = {
    places: { app, project, thumbs, api: new ShareApi() }, lines: [], closed: false,
    text: () => seen(windows()[0]),
    line: () => windows()[0]?.querySelector('.share-line')?.querySelector('span')?.textContent ?? '',
    title: () => windows()[0].querySelector('input')!, tick: () => windows()[0].querySelector('.vg-check')!.querySelector('input')!,
    buttons: () => windows()[0]?.querySelectorAll('.dlg-btn').map((b) => `${b.textContent}${b.disabled ? ' (off)' : ''}${b.classList.contains('is-default') ? ' <' : ''}`) ?? [],
    button: (text) => { const b = windows()[0]?.querySelectorAll('button').find((x) => x.textContent === text); assert.ok(b, `no button "${text}" in: ${s.text()}`); return b; },
    press: (text) => s.button(text).click(),
    async until(what) {
      const is = typeof what === 'function' ? what : () => (typeof what === 'string' ? s.text().includes(what) : what.test(s.text()));
      const t = process.hrtime.bigint();
      while (!is()) {
        assert.ok(process.hrtime.bigint() - t < 30_000_000_000n, `did not come: ${what}, but: ${s.text()} | ${said.slice(-6).join(' | ')}`);
        const now = s.line().replace(/[\d.]+ of/, 'n of').replace(/, .* left/, '');
        if (now && s.lines.at(-1) !== now) s.lines.push(now);
        await pause(step);
      }
    },
    async browse(say) { await s.until(() => opened.length); await site.browse(opened.pop()!, say); },
  };
  void openShare(s.places, o.movie ? { kind: 'movie' } : { kind: 'clip', id: h.id }).then(() => { s.closed = true; });
  await pause(5);
  if (windows().length && !/sample/.test(s.text())) {
    assert.equal(paused, true, 'nothing plays behind the window');
    await s.until(/signed in|up to 3 minutes|too short/);
  }
  return s;
}
/** Runs a test with the clock of the page. It goes on in small steps while the site is waited for, and not to the next thing
 *  that is due at once, however far away that is. */
function run(name: string, fn: () => Promise<void>, ms = 10): void {
  test(name, { timeout: 120_000 }, async () => {
    step = ms;
    const steps = setInterval(() => {}, ms);
    try { await clock.run(fn(), Infinity); } finally { clearInterval(steps); }
  });
}
/** Somebody who has signed in earlier. */
async function signedIn(): Promise<void> {
  const { url } = await new ShareApi().signIn();
  await site.browse(url);
  while ((await new ShareApi().state()).name === null) await pause(10);
  site.asked.length = 0;
}
const online = (): Clip[] => [...site.clips.values()].filter((c) => c.online);
const wrong = (what: string, trouble: Trouble, times = Infinity): void => { site.trouble = (w, n) => (w === what && n <= times ? trouble : undefined); };
async function nothingLeft(s: Shown): Promise<void> {
  await s.until(() => s.closed);
  assert.equal(busy.at(-1) ?? null, null, 'nobody is asked about it any more');
  await s.until(() => !exportRunning() && server.activeShareCount() === 0);
  assert.deepEqual([windows().length, site.clips.size, existsSync(SHARES) ? readdirSync(SHARES) : [], s.places.project.exporting, frames.open], [0, 0, [], false, 0]);
  assert.equal(busy.at(-1) ?? null, null);
  assert.ok(!said.some((l) => l.includes('nothing was heard of the page')), 'at once, and not after ten minutes');
}
/** What the picture of a clip shows: the moment of the demo, and its size. */
const shows = (c: Clip, name: string): string => /^..(.*?);/s.exec(c.files.get(name)!.toString('latin1'))![1];

// ------------------------------------------------------------------ the window before Upload

run('it shows what is shared, and waits for Upload', async () => {
  const s = await open();
  assert.equal(windows()[0].querySelector('.vg-frame-title')!.textContent, 'Share clip');
  assert.equal(s.title().value, 'Nightjar 4K on de_inferno');
  assert.equal(s.tick().checked, true);
  assert.match(s.text(), /Show it on the home pageWithout the tick it is in no list\. People need the link to watch it\./);
  assert.match(s.text(), /1920 x 1080, 60 fps, 0:04, about 7\.4 MB to upload/);
  assert.equal(s.line(), `You are not signed in to ${new URL(site.url).host}. Your browser opens when you press Upload.`);
  assert.deepEqual(s.buttons(), ['Upload <', 'Cancel']);
  assert.equal(windows()[0].querySelector('img')!.getAttribute('src') ?? (windows()[0].querySelector('img') as unknown as { src: string }).src, 'data:picture');
  assert.deepEqual([site.asked, opened, view.renders], [[], [], 0], 'and nothing goes anywhere before that');
  s.press('Cancel');
  await nothingLeft(s);
  assert.deepEqual(site.asked, []);
});

run('a movie, a 4:3 View, and a clip that somebody has marked by hand', async () => {
  let s = await open({ movie: true });
  assert.deepEqual([windows()[0].querySelector('.vg-frame-title')!.textContent, s.title().value], ['Share movie', 'Movie on de_inferno']);
  s.press('Cancel');
  s = await open({ app: { aspect: '4:3' }, clip: { badges: ['Manual'] } });
  assert.match(s.text(), /1440 x 1080, 60 fps, 0:04/);
  assert.equal(s.title().value, 'Nightjar on de_inferno');
  s.press('Cancel');
});

run('a clip that is longer than three minutes cannot be uploaded, and the window says why', async () => {
  const s = await open({ seconds: 200 });
  assert.equal(s.line(), 'A shared clip can be up to 3 minutes long. This one is 3:20.');
  assert.deepEqual(s.buttons(), ['Upload (off) <', 'Cancel']);
  s.title().press('Enter');
  await pause(500);
  assert.deepEqual([view.renders, opened.length], [0, 0]);
  s.press('Cancel');
  const just = await open({ seconds: 180 });
  assert.deepEqual(just.buttons(), ['Upload <', 'Cancel']);
  just.press('Cancel');
});

run('a clip that is hardly there cannot be uploaded either', async () => {
  const s = await open({ seconds: 0.3, kills: [] });
  assert.deepEqual([s.line(), s.buttons()], ['This clip is too short to share.', ['Upload (off) <', 'Cancel']]);
  s.press('Cancel');
});

run('the Enter that has opened the window uploads nothing, held down or pressed twice; a later one does, also on the tick', async () => {
  await signedIn();
  const s = await open();
  s.title().press('Enter');
  for (let i = 0; i < 20; i++) { s.title().press('Enter', { repeat: true }); await pause(50); }
  assert.deepEqual([site.asked, s.buttons()], [[], ['Upload <', 'Cancel']]);
  s.tick().press('Enter');
  await s.until('Clip shared');
  s.press('Close');
});

run('a clip of the sample match: a message, and nothing else', async () => {
  for (const movie of [false, true]) {
    const s = await open({ movie, state: { demoPath: SAMPLE.path } });
    assert.equal(windows()[0].querySelector('.vg-frame-body')!.textContent, `${SAMPLE_CLIP}OK`);
    assert.equal(SAMPLE_CLIP, 'This is a clip of the sample match. Share one from a demo of your own.');
    s.press('OK');
    await s.until(() => s.closed);
  }
  assert.deepEqual(site.asked, []);
});

run('another demo is opened while the window waits: it closes', async () => {
  const s = await open();
  void openDemo({ exporting: () => false, pause() {} } as unknown as Parameters<typeof openDemo>[0], { kind: 'file', file: { name: 'other.dem', arrayBuffer: () => new Promise(() => {}) } as unknown as File });
  await s.until(() => s.closed);
  assert.deepEqual(site.asked, []);
});

// ------------------------------------------------------------------ the whole way

run('the whole way: signing in, making, uploading, the link', async () => {
  // (long enough to be read)
  wrong('GET /api/program/me', 'late');
  const s = await open();
  s.press('Upload');
  await s.until('Sign in in your browser, then come back here.');
  assert.deepEqual(s.buttons(), ['Cancel']);
  assert.ok(s.title().disabled && s.tick().disabled);
  assert.equal(view.renders, 0, 'no video is made before it is known for whom');
  assert.deepEqual([...busy], [null], 'waiting for a person is no work');
  await s.until(() => opened.length);
  assert.ok(opened[0].startsWith(`${site.url}/connect?challenge=`));
  await s.browse();
  await s.until('Clip shared');
  const [c] = online();
  // the window at its end
  assert.deepEqual([windows()[0].querySelector('.vg-frame-title')!.textContent, s.buttons()], ['Clip shared', ['Copy link', 'Open page <', 'Close']]);
  await s.until('The link is copied.');
  const link = windows()[0].querySelectorAll('input').at(-1)!;
  assert.deepEqual([link.value, clipboard], [`${site.url}/c/${c.id}`, `${site.url}/c/${c.id}`]);
  assert.doesNotMatch(s.text(), /before|No sound/);
  // what it said on the way
  const connecting = `Connecting to ${new URL(site.url).host}...`;
  assert.deepEqual(s.lines, [connecting, 'Sign in in your browser, then come back here.', connecting, 'Making the video...', 'Making the video... n of 240 frames', 'Uploading... n of 7.7 MB']);
  // Windows was told all the time, and the bar never went back
  const went = busy.slice(1, -1).map((b) => { assert.equal(b?.what, 'share'); return b!.progress; });
  assert.deepEqual([...went].sort((a, b) => a - b), went);
  assert.ok(went[0] === 0 && went.some((p) => p > 0.1 && p < 0.4) && went.at(-1)! > 0.5 && busy.at(-1) === null, `${went}`);
  // what the site has
  assert.deepEqual({ ...c.said, files: 0 }, {
    title: 'Nightjar 4K on de_inferno', listed: true, map: 'de_inferno', player: 'Nightjar', badges: ['4K', '1v1 clutch'],
    kills: [{ at: 1, weapon: 'deagle', headshot: true, victim: 'kestrel', killer: 'Nightjar' }, { at: 2.5, weapon: 'deagle', headshot: false, victim: 'Wren', killer: 'Nightjar' }],
    seconds: 4, width: 1920, height: 1080, fps: 60, files: 0,
  });
  // the picture is a frame of the video: 0.15 s after the first kill. Nothing was drawn for it alone, only 120 pictures of
  // the preview after the 240 of the video
  assert.deepEqual([shows(c, 'picture'), shows(c, 'thumb')], ['@101.1500 1280x720', '@101.1500 640x360']);
  assert.equal(view.renders, 360);
  // the buttons
  s.press('Open page');
  assert.deepEqual(opened, [link.value]);
  clipboard = '';
  s.press('Copy link');
  await s.until(() => clipboard === link.value);
  s.press('Close');
  await s.until(() => s.closed && server.activeShareCount() === 0);
  assert.deepEqual([windows().length, online().length, readdirSync(SHARES), existsSync(path.join(dir, 'videos'))], [0, 1, [], false]);
  assert.equal(s.places.project.exporting, false);
});

run('who is signed in is said, and can sign out', async () => {
  await signedIn();
  const s = await open();
  assert.equal(s.line(), `You are signed in to ${new URL(site.url).host} as jean.`);
  s.press('Sign out');
  await s.until('You are not signed in to ');
  assert.equal((page as unknown as { activeElement: SmallElement }).activeElement, s.button('Upload'), 'the button that had the keyboard is gone');
  await s.until(() => site.tokens.size === 0);
  s.press('Cancel');
});

run('Upload right after Sign out: what is said to the sign-out late does not stand over what runs', async () => {
  await signedIn();
  const s = await open(), { api } = s.places, out = api.signOut.bind(api);
  let answer = (): void => {};
  api.signOut = async () => { await out(); await new Promise<void>((r) => { answer = r; }); };
  s.press('Sign out');
  s.press('Upload');
  await s.until('Sign in in your browser, then come back here.');
  answer();
  await pause(50);
  assert.deepEqual([s.line(), s.buttons()], ['Sign in in your browser, then come back here.', ['Cancel']]);
  await s.browse();
  await s.until('Clip shared');
  s.press('Close');
});

run('... nor over the reason why it did not work', async () => {
  await signedIn();
  const s = await open();
  let answer = (): void => {};
  s.places.api.signOut = () => new Promise<void>((r) => { answer = r; });
  wrong('GET /api/program/me', { status: 422, error: 'Not this one.' });
  s.press('Sign out');
  s.press('Upload');
  await s.until('Not this one.');
  answer();
  await pause(50);
  assert.deepEqual([s.line(), s.buttons()], ['Not this one.', ['Try again <', 'Cancel']]);
  s.press('Cancel');
});

run('the title and the tick go along, Enter is Upload, and the tick is remembered', async () => {
  await signedIn();
  let s = await open();
  s.title().value = '  My clip  ';
  s.tick().checked = false;
  await pause(600);
  s.title().press('Enter');
  await s.until('Clip shared');
  assert.deepEqual([online()[0].said.title, online()[0].said.listed], ['My clip', false]);
  assert.deepEqual(opened, [], 'nobody had to sign in');
  s.press('Close');
  // an empty title is the one that stands there in grey
  s = await open({ seconds: 3 });
  assert.equal(s.tick().checked, false);
  s.title().value = '  ';
  s.tick().checked = true;
  s.press('Upload');
  await s.until('Clip shared');
  assert.deepEqual([online()[1].said.title, online()[1].said.listed], ['Nightjar 4K on de_inferno', true]);
  s.press('Close');
  assert.equal((await open()).tick().checked, true);
});

run('the same clip once more: the site has it already, and the link is the one from then', async () => {
  await signedIn();
  let s = await open();
  s.press('Upload');
  await s.until('The link is copied.');
  const { id } = online()[0];
  s.press('Close');
  clock.now += 5_000_000; // (the file does not say when it was made)
  s = await open();
  s.press('Upload');
  await s.until('The link is copied.');
  assert.match(s.text(), /Clip sharedYou have shared this clip before\. This is its link\.The link is copied\./);
  assert.equal(clipboard, `${site.url}/c/${id}`);
  assert.equal(site.asked.filter((x) => x === 'PUT /api/clips/<clip>/video').length, 1);
  s.press('Close');
});

run('a smaller video goes along for phones and Discord, out of the same pictures', async () => {
  await signedIn();
  const s = await open({ seconds: 20, kills: [110] });
  assert.match(s.text(), /0:20, about 35 MB to upload/);
  s.press('Upload');
  await s.until('Clip shared');
  const [c] = online(), video = c.files.get('video')!, small = c.files.get('small')!;
  assert.deepEqual([...c.files.keys()], ['video', 'small', 'preview', 'picture', 'thumb']);
  assert.deepEqual(picturesIn(small).map((p) => p.shows), picturesIn(video).map((p) => p.shows));
  assert.equal(view.renders, 1200 + 180, 'only the preview was drawn anew');
  assert.ok(small.length > 9.5e6 && small.length < 10.5e6 && video.length > 25e6, `${small.length}, ${video.length}`);
  const size = (f: Buffer): number[] => [28, 30].map((n) => f.readUInt16BE(f.indexOf('avc1', f.indexOf('stsd')) + n));
  assert.deepEqual([size(video), size(small)], [[1920, 1080], [1280, 720]]);
  assert.ok(small.includes('SOUND'));
  s.press('Close');
});

run('a long clip: the smaller video has half the pictures and stays below 48 MB, and the person sees one video being made', async () => {
  await signedIn();
  const s = await open({ seconds: 150, kills: [130] });
  assert.match(s.text(), /2:30, about 227 MB to upload/);
  s.press('Upload');
  const totals = new Set<string>(), counted: number[] = [];
  await s.until(() => { const m = /(\d+) of (\d+) frames/.exec(s.line()); if (m) { counted.push(Number(m[1])); totals.add(m[2]); } return /Clip shared/.test(s.text()); });
  const [c] = online(), small = c.files.get('small')!;
  assert.ok(c.files.get('video')!.length > 180e6 && small.length < 48e6 && small.length > 40e6, `${c.files.get('video')!.length}, ${small.length}`);
  assert.deepEqual([picturesIn(small).length, picturesIn(small)[4_499].shows], [4_500, '@249.9667']);
  assert.deepEqual([...totals], ['9000']);
  assert.ok(counted.at(-1)! > 8_900, counted.join(' '));
  assert.deepEqual([...counted].sort((a, b) => a - b), counted);
  const went = busy.filter((b) => b).map((b) => b!.progress);
  assert.deepEqual([...went].sort((a, b) => a - b), went);
  assert.equal(shows(c, 'picture'), '@130.1500 1280x720');
  s.press('Close');
});

run('the graphics card encodes one video at a time: the smaller one is made by itself after the other', async () => {
  await signedIn();
  encoding.places = 1;
  const s = await open({ seconds: 20, kills: [110] }), counted: string[] = [];
  s.press('Upload');
  await s.until(() => { const m = /\d+ of \d+ frames/.exec(s.line()); if (m) counted.push(m[0]); return /Clip shared/.test(s.text()); });
  const [c] = online();
  assert.deepEqual([...c.files.keys()], ['video', 'small', 'preview', 'picture', 'thumb']);
  assert.deepEqual(picturesIn(c.files.get('small')!).map((p) => p.shows), picturesIn(c.files.get('video')!).map((p) => p.shows));
  assert.equal(view.renders, 1200 + 1200 + 180);
  // its frames are counted on, and the bar never goes back
  assert.ok(counted.some((x) => x.endsWith(' of 1200 frames')) && counted.at(-1)!.endsWith(' of 2400 frames'), counted.at(-1));
  const went = busy.filter((b) => b).map((b) => b!.progress);
  assert.deepEqual([...went].sort((a, b) => a - b), went);
  assert.doesNotMatch(s.text(), /graphics card/, 'the video has nothing to excuse');
  s.press('Close');
});

run('the smaller video takes the graphics card down: that happens once, then the processor makes it, and nobody has to hear of it', async () => {
  await signedIn();
  for (const trouble of [{ crashes: 130 }, { hangs: 130 }]) {
    reset();
    forgetEncoders();
    encoding.bytes = (c) => (c.bitrate ?? 0) / 8 / (c.framerate ?? 60);
    // (here the stand cannot see that a file is open)
    phase.files = 1;
    encoding.only = (c) => (c.height === 720 && c.hardwareAcceleration === 'prefer-hardware' ? trouble : undefined);
    const s = await open({ seconds: 6, clip: { id: JSON.stringify(trouble) } });
    s.press('Upload');
    await s.until('Clip shared');
    const c = online().at(-1)!;
    assert.deepEqual([...c.files.keys()], ['video', 'small', 'preview', 'picture', 'thumb']);
    assert.deepEqual(picturesIn(c.files.get('small')!).map((p) => p.shows), picturesIn(c.files.get('video')!).map((p) => p.shows));
    assert.equal(card.restarts, trouble.crashes ? 1 : 0);
    assert.doesNotMatch(s.text(), /graphics card|processor/);
    s.press('Close');
    await s.until(() => s.closed);
  }
});

run('the card has one place, and fails with the smaller video by itself: the processor makes it, and the card does the rest as before', async () => {
  await signedIn();
  phase.files = 1;
  encoding.places = 1;
  encoding.only = (c) => (c.height === 720 && c.hardwareAcceleration === 'prefer-hardware' ? { dies: 100 } : undefined);
  const s = await open({ seconds: 6 });
  s.press('Upload');
  await s.until('Clip shared');
  assert.deepEqual([...online()[0].files.keys()], ['video', 'small', 'preview', 'picture', 'thumb']);
  assert.doesNotMatch(s.text(), /graphics card|processor/, 'the video was made by the card');
  assert.equal(sessionStorage.getItem('kzds.hardwareEncoderOut'), null);
  assert.ok(encoding.made.at(-1)!.hardware && encoding.made.at(-1)!.height === 360, 'the preview too');
  s.press('Close');
});

run('a smaller video that cannot be made at all: most clips go without it, a large one cannot be shared', async () => {
  await signedIn();
  encoding.supports = (c) => c.height !== 720 || c.framerate !== 60;
  let s = await open({ seconds: 20, kills: [110] });
  s.press('Upload');
  await s.until('Clip shared');
  assert.deepEqual([...online()[0].files.keys()], ['video', 'preview', 'picture', 'thumb']);
  assert.ok(said.some((l) => l.includes('goes without a smaller video')));
  assert.doesNotMatch(s.text(), /smaller/i, 'and nothing that the person has to know');
  s.press('Close');
  await s.until(() => s.closed);
  s = await open({ seconds: 60, kills: [130] });
  s.press('Upload');
  await s.until("This PC's video encoder cannot make 1280 x 720 at 60 frames a second.");
  assert.deepEqual([online().length, s.buttons()], [1, ['Try again <', 'Cancel']]);
  s.press('Cancel');
  await s.until(() => s.closed && server.activeShareCount() === 0);
});

run('Cancel while the smaller video is made by itself: nothing is left', async () => {
  await signedIn();
  encoding.places = 1;
  const s = await open({ seconds: 20 });
  s.press('Upload');
  await s.until(() => view.renders > 1_500);
  s.press('Cancel');
  await nothingLeft(s);
});

run('the lists of the site get a preview: six seconds around the first kill, small and without sound', async () => {
  await signedIn();
  let s = await open({ seconds: 20, kills: [110, 118] });
  s.press('Upload');
  await s.until('Clip shared');
  let c = online()[0], file = c.files.get('preview')!, p = picturesIn(file);
  assert.deepEqual([p.length, p[0].shows, p[60].shows, p.at(-1)!.shows], [180, '@108.0000', '@110.0000', '@113.9667']);
  assert.ok(p[0].key && file.length > 500_000 && file.length < 900_000, `${file.length}`);
  assert.deepEqual([file.includes('mp4a'), file.includes('SOUND'), c.files.get('video')!.includes('mp4a')], [false, false, true]);
  assert.deepEqual([file.readUInt16BE(file.indexOf('avc1', file.indexOf('stsd')) + 28), file.readUInt16BE(file.indexOf('avc1', file.indexOf('stsd')) + 30)], [640, 360]);
  s.press('Close');
  await s.until(() => s.closed);
  // in the shape of the video, and never beyond its end
  s = await open({ seconds: 20, kills: [119.5], app: { aspect: '4:3' }, clip: { id: 'auto:9' } });
  s.press('Upload');
  await s.until('Clip shared');
  [, c] = online();
  file = c.files.get('preview')!;
  p = picturesIn(file);
  assert.deepEqual([p.length, p[0].shows, p.at(-1)!.shows, file.readUInt16BE(file.indexOf('avc1', file.indexOf('stsd')) + 28)], [180, '@114.0000', '@119.9667', 480]);
  s.press('Close');
});

run('a preview that cannot be made is no reason not to share', async () => {
  await signedIn();
  encoding.supports = (c) => c.height !== 360;
  let s = await open();
  s.press('Upload');
  await s.until('Clip shared');
  assert.deepEqual([...online()[0].files.keys()], ['video', 'small', 'picture', 'thumb']);
  assert.ok(said.some((l) => l.includes('goes without a preview')));
  assert.doesNotMatch(s.text(), /preview/i, 'and nothing that the person has to know');
  s.press('Close');
  await s.until(() => s.closed);
  // but Cancel is Cancel, also while it is made
  encoding.supports = () => true;
  s = await open({ seconds: 5 });
  s.press('Upload');
  await s.until(() => view.renders > 240 + 300 + 20); // (the first video, the second one, and some of its preview)
  s.press('Cancel');
  await s.until(() => s.closed);
  await s.until(() => !exportRunning() && server.activeShareCount() === 0);
  assert.deepEqual([online().length, readdirSync(SHARES), frames.open], [1, [], 0]);
});

run('an encoder that gives more than it is asked for: the smaller video of a long clip is made until it fits', async () => {
  await signedIn();
  // (the last three are far below the limit when they are asked for, and with these encoders above it)
  for (const [seconds, aspect, large, more, again] of [[110, '16:9', 1.12, 1.12, 3_300], [110, '16:9', 1, 1.12, 3_300], [60, '16:9', 1.7, 1.7, 3_600], [60, '16:9', 1, 1.7, 3_600], [88, '4:3', 1.4, 1.4, 2_640]] as const) {
    view.renders = 0;
    encoding.bytes = (c) => ((c.height === 1080 ? large : more) * (c.bitrate ?? 0)) / 8 / (c.framerate ?? 60) + (c.height === 720 ? 1_000 : 0);
    const what = `${seconds} s, ${large}, ${more}`, s = await open({ seconds, app: { aspect }, clip: { id: `auto:${what}` } });
    s.press('Upload');
    await s.until('Clip shared');
    const small = online().at(-1)!.files.get('small')!.length;
    assert.ok(small < 48e6 && small > 40e6, `${what}: ${small}`);
    // (some with half the pictures, because there is less left for each of them)
    assert.equal(view.renders, 60 * seconds + again + 180, `${what}: once by itself, and that did it`);
    s.press('Close');
    await s.until(() => s.closed);
  }
});

run('a picture that would be too large is made with less quality', async () => {
  await signedIn();
  jpegBytes = (quality, width) => quality * width * (width > 1000 ? 700 : 400);
  const s = await open();
  s.press('Upload');
  await s.until('Clip shared');
  const { picture, thumb } = online()[0].said.files;
  assert.ok(picture.bytes <= 600_000 && picture.bytes > 500_000 && thumb.bytes <= 150_000 && thumb.bytes > 120_000, JSON.stringify([picture, thumb]));
  s.press('Close');
});

run('the graphics card restarts in the moment of the picture: the picture is not a black one', async () => {
  await signedIn();
  view.drawMs = 5;
  view.onRender = (n) => { if (n === 69) { view.onRender = null; card.take({ all: true, heard: 60 }); setTimeout(() => card.give(), 900); } };
  const s = await open();
  s.press('Upload');
  await s.until('Clip shared');
  assert.equal(shows(online()[0], 'picture'), '@101.1500 1280x720');
  s.press('Close');
});

run('a flashbang goes off at the first kill: the picture is the second one, and the preview begins there', async () => {
  await signedIn();
  const asked: unknown[][] = [];
  view.covered = (...a) => { asked.push(a); return a[1] < 108 ? 0.8 : 0; };
  const s = await open({ seconds: 20, kills: [105, 112], state: { showWhiteout: true } });
  s.press('Upload');
  await s.until('Clip shared');
  assert.deepEqual([shows(online()[0], 'picture'), shows(online()[0], 'thumb')], ['@112.1500 1280x720', '@112.1500 640x360']);
  assert.equal(picturesIn(online()[0].files.get('preview')!)[0].shows, '@110.0000');
  assert.deepEqual(asked.map(([slot, , whiteout]) => [slot, whiteout]), [[3, true], [3, true]]);
  s.press('Close');
});

run('... but a camera beside the player is not blinded by it', async () => {
  await signedIn();
  view.covered = (_slot, t) => (t < 108 ? 0.8 : 0);
  const player = { slot: 3, team: 'CT', alive: true, present: false, ducking: false, origin: [0, 0, 0], viewAngles: [0, 0, 0] };
  const tl = { ...timeline, info: { ...timeline.info, mapName: 'de_inferno' }, nameAt: () => '', playerAt: () => player };
  const orbit = { id: 'e', type: 'camera', mode: 'orbit', slot: 3, start: 100, end: 120, move: {} };
  const s = await open({ kills: [105, 112], app: { timeline: tl, map: null }, job: standJob(20, {}, { highlightId: 'auto:3', slot: 3, killTimes: [105, 112], effects: [orbit] }) });
  s.press('Upload');
  await s.until('Clip shared');
  assert.match(shows(online()[0], 'picture'), /^@105\.1500 /);
  s.press('Close');
});

run('without a sound the video has a silent track, and the person is told', async () => {
  await signedIn();
  sounding.none = true;
  const s = await open();
  s.press('Upload');
  await s.until('Clip shared');
  assert.ok(s.text().includes(NO_SOUND_NOTE));
  const video = online()[0].files.get('video')!;
  assert.ok(video.includes('mp4a') && video.includes('SoundHandler'));
  s.press('Close');
  sounding.none = false;
  sounding.supported = false;
  const n = await open({ seconds: 3 });
  n.press('Upload');
  await n.until('Clip shared');
  assert.match(n.text(), /No sound: this PC has no sound encoder the program can use\.[^.]*\.(?!.*ffmpeg)/);
  assert.ok(online()[1].files.get('video')!.includes('mp4a'));
  n.press('Close');
});

// ------------------------------------------------------------------ when something goes wrong

run('the site says no: its sentence, and "Try again" does not make the video once more', async () => {
  await signedIn();
  wrong('POST /api/clips', { status: 422, error: 'This title is not allowed. Choose another one.' });
  const s = await open();
  s.press('Upload');
  await s.until('This title is not allowed. Choose another one.');
  assert.deepEqual(s.buttons(), ['Try again <', 'Cancel']);
  assert.equal(windows()[0].querySelector('.share-line')!.classList.contains('is-problem'), true);
  assert.equal(busy.at(-1), null);
  assert.equal(s.title().disabled, false, 'the title can be changed');
  const drawn = view.renders;
  site.trouble = () => {};
  s.title().value = 'Another title';
  s.press('Try again');
  await s.until('Clip shared');
  assert.deepEqual([view.renders, online()[0].said.title], [drawn, 'Another title']);
  s.press('Close');
});

run('no clip is left for today: that is said before a video is made, also right after signing in', async () => {
  site.uploadsLeft = 0;
  const s = await open();
  s.press('Upload');
  await s.browse();
  await s.until('You cannot share any more clips today. Try again tomorrow.');
  assert.deepEqual([view.renders, site.clips.size, s.buttons()], [0, 0, ['Try again <', 'Cancel']]);
  // the next day; and nobody has to sign in for it once more
  site.uploadsLeft = 1;
  s.press('Try again');
  await s.until('Clip shared');
  assert.deepEqual(opened, []);
  s.press('Close');
});

run('a site that does not take its own sign-in: the browser does not open for ever', async () => {
  wrong('GET /api/program/me', { status: 401 });
  const s = await open();
  s.press('Upload');
  await s.browse();
  await s.browse();
  await s.until('The site does not take your sign-in. Try again later.');
  assert.deepEqual([opened, view.renders], [[], 0]);
  s.press('Cancel');
  await nothingLeft(s);
});

run('no connection at all is said before a video is made', async () => {
  await signedIn();
  const { host } = new URL(site.url);
  await site.close();
  const s = await open();
  s.press('Upload');
  await s.until(`${host} could not be reached. Check your internet connection.`);
  assert.equal(view.renders, 0);
  s.press('Cancel');
  await s.until(() => s.closed);
});

run('there is no room for a clip of this size: the site says so, and no video is made for it', async () => {
  await signedIn();
  Object.assign(site, { uploadsLeft: 0, why: 'Your clips can take 5 GB here, and there is not enough of it left for this one.' });
  const s = await open();
  s.press('Upload');
  await s.until(site.why!);
  // (the line above says "about 7.4 MB to upload")
  assert.deepEqual([view.renders, site.about.length, (Number(site.about[0]) / 2 ** 20).toFixed(1)], [0, 1, '7.4']);
  s.press('Cancel');
  await nothingLeft(s);
});

run('the program cannot reach the site: it says so before the browser opens, and Try again goes on', async () => {
  wrong('GET /api/program/me', 'break');
  const s = await open(), { host } = new URL(site.url);
  s.press('Upload');
  await s.until(`Connecting to ${host}...`);
  assert.deepEqual(s.buttons(), ['Cancel']);
  await s.until(`The connection to ${host} was interrupted. Try again.`);
  assert.deepEqual([opened, view.renders, s.buttons(), s.title().disabled], [[], 0, ['Try again <', 'Cancel'], false]);
  site.trouble = () => {};
  s.press('Try again');
  await s.browse();
  await s.until('Clip shared');
  s.press('Close');
});

run('the connection breaks in the middle: it says so, and goes on by itself', async () => {
  await signedIn();
  wrong('PUT /api/clips/<clip>/video', 'break', 3);
  const s = await open();
  s.press('Upload');
  await s.until('Clip shared');
  assert.ok(s.lines.includes('The connection broke. It is tried again in a moment.'), s.lines.join(' | '));
  s.press('Close');
});

run('the graphics card does not come back: the sentence of the export, and the next try makes the video', async () => {
  await signedIn();
  let once = true;
  view.onRender = (n) => { if (n === 50 && once) { once = false; card.take({ all: true, heard: 20 }); } };
  const s = await open();
  s.press('Upload');
  await s.until('The graphics card stopped working during the export.');
  assert.deepEqual([s.buttons(), s.places.project.exporting, site.asked.filter((x) => x !== 'GET /api/program/me')], [['Try again <', 'Cancel'], false, []]);
  card.give();
  s.press('Try again');
  await s.until('Clip shared');
  s.press('Close');
});

run('signed out in the middle: the browser opens, and the upload goes on with the video that is there', async () => {
  await signedIn();
  wrong('PUT /api/clips/<clip>/picture', { status: 401 }, 1);
  const s = await open();
  s.press('Upload');
  await s.until('Sign in in your browser, then come back here.');
  const drawn = view.renders;
  assert.equal(busy.at(-1), null);
  await s.browse();
  await s.until('Clip shared');
  assert.deepEqual([view.renders, site.asked.filter((x) => x.startsWith('PUT') && x.endsWith('video')).length], [drawn, 1]);
  s.press('Close');
});

run('No in the browser: the window is as it was, and Upload opens the browser again', async () => {
  const s = await open();
  s.title().value = 'My clip';
  s.press('Upload');
  await s.browse('cancel');
  await s.until(`You are not signed in to ${new URL(site.url).host}. Your browser opens when you press Upload.`);
  assert.deepEqual([s.buttons(), s.title().value, s.title().disabled, view.renders], [['Upload <', 'Cancel'], 'My clip', false, 0]);
  s.press('Upload');
  await s.browse();
  await s.until('Clip shared');
  s.press('Close');
});

run('nobody signs in for ten minutes', async () => {
  patience.browserMs = 600_000;
  const s = await open(), from = clock.now;
  s.press('Upload');
  await s.until('You did not sign in within ten minutes. "Try again" opens your browser once more.');
  assert.ok(clock.now - from >= 600_000 && clock.now - from < 610_000);
  opened.length = 0;
  patience.browserMs = 1e12;
  s.press('Try again');
  await s.browse();
  await s.until('Clip shared');
  s.press('Close');
}, 100);

run('a clipboard that another program holds: the window does not say that the link is copied', async () => {
  await signedIn();
  copies = false;
  const s = await open();
  s.press('Upload');
  await s.until('Press Ctrl+C to copy the link.');
  assert.doesNotMatch(s.text(), /is copied/);
  s.press('Close');
});

// ------------------------------------------------------------------ Cancel

for (const [when, what] of [
  ['while the browser is open', 'Sign in in your browser'],
  ['before the first frame', 'Making the video...'],
  ['in the middle of the video', /[1-9]\d* of 240 frames/],
  ['while it is uploaded', 'Uploading...'],
] as const) {
  run(`Cancel ${when}: the window closes, and nothing is left here or on the site`, async () => {
    if (when !== 'while the browser is open') await signedIn();
    view.drawMs = 5;
    site.trouble = (w) => { if (w.startsWith('PUT')) site.speed = 3_000_000; };
    const s = await open();
    s.press('Upload');
    await s.until(what);
    if (when === 'while it is uploaded') await s.until(() => site.asked.some((x) => x.startsWith('PUT')));
    s.press('Cancel');
    await nothingLeft(s);
  });
}

run('Cancel in the moment when the share begins: the local server does not keep it', async () => {
  await signedIn();
  const s = await open(), { api } = s.places, begin = api.begin.bind(api);
  api.begin = async () => { const id = await begin(); s.press('Cancel'); return id; };
  s.press('Upload');
  await nothingLeft(s);
  await pause(1_000);
  assert.equal(view.renders, 0);
});

run('the page goes away in the middle of it: the same as Cancel', async () => {
  await signedIn();
  site.trouble = (w) => { if (w.startsWith('PUT')) site.speed = 3_000_000; };
  const s = await open();
  s.press('Upload');
  await s.until(() => site.asked.some((x) => x.startsWith('PUT')));
  key('', { type: 'pagehide' });
  await s.until(() => server.activeShareCount() === 0);
  assert.deepEqual([site.clips.size, readdirSync(SHARES)], [0, []]);
});

test('nothing of a clip is in what the page and the server have said', () => {
  const text = said.join('\n');
  assert.ok(said.length > 100);
  for (const s of ['Nightjar', 'kestrel', 'My clip', 'Another title', 'jean', '/c/', ...site.secrets]) assert.ok(!text.includes(s), `${s} in: ${said.find((l) => l.includes(s))}`);
});
