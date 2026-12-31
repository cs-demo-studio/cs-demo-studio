// Sharing a clip in the installed program (electron/main.ts with stand-ins, ./fake/program.ts): Windows encrypts the
// sign-in, nothing of it is in the log or in a problem report, closing asks while a clip is shared, and the link gets onto
// the clipboard.
//   node test/electron-share.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { ShareState, SignIn, SignInAnswer } from '../src/contract/share.ts';
import { CLIP_SITE_OPEN } from '../src/core/links.ts';
import { madeUpVideo } from './export-calls.ts';
import { clipSite, type ClipSite } from './fake/clipsite.ts';
import { start, until, wait, type Program, type StartOptions } from './fake/program.ts';

/** A program and a clip site for one test. */
async function program(o: StartOptions, fn: (p: Program, site: ClipSite) => Promise<void>): Promise<void> {
  const site = await clipSite();
  process.env.KZDS_SITE = site.url;
  const p = await start(o);
  try {
    // (`files`: the splash is switched off in them)
    if (o.files) await until(() => p.main()!.visible); else await p.play();
    await fn(p, site);
  } finally {
    delete process.env.KZDS_SITE;
    await p.end();
    await site.close();
  }
}
/** What the page asks of the local server. */
async function ask<T>(p: Program, route: string, body: BodyInit | null = '{}', method = 'POST'): Promise<T> {
  const type = typeof body === 'string' ? 'application/json' : 'application/octet-stream';
  const r = await p.e.protocol.handler!(new Request(`http://kzds.localhost/api/share${route}`, method === 'GET' ? {} : { method, headers: { 'Content-Type': type }, body }));
  assert.ok(r.ok, `${route}: ${r.status}`);
  return (r.status === 204 ? undefined : await r.json()) as T;
}
const who = async (p: Program): Promise<string | null> => (await ask<ShareState>(p, '', null, 'GET')).name;
async function signIn(p: Program, site: ClipSite): Promise<void> {
  const { id, url } = await ask<SignIn>(p, '/signin');
  await site.browse(url);
  await until(async () => (await ask<SignInAnswer>(p, `/signin?id=${id}`, null, 'GET')).state === 'done');
}
/** A share whose upload stands still in the middle of the video, or with `whole` goes on to its end. */
async function sharing(p: Program, site: ClipSite, whole = false): Promise<string> {
  const { id } = await ask<{ id: string }>(p, '/begin'), video = madeUpVideo(), file = `/file`, q = `id=${id}.video`;
  await ask(p, `${file}/begin?share=${id}&name=video`);
  await ask(p, `${file}/append?${q}&at=0`, new Blob([video.file as Uint8Array<ArrayBuffer>]));
  await ask(p, `${file}/finish?${q}`, '');
  for (const n of ['picture', 'thumb']) await ask(p, `/picture?id=${id}&name=${n}`, new Blob([Uint8Array.of(0xff, 0xd8, 0xff)]));
  site.trouble = (what) => (!whole && what.startsWith('PUT') ? 'silent' : undefined);
  await ask(p, `/send?id=${id}`, JSON.stringify({ title: 'Nightjar 4K on de_inferno', listed: false, map: 'de_inferno', player: 'Nightjar', badges: [], kills: [], seconds: 1.5, width: 1920, height: 1080, fps: 60 }));
  await until(() => site.asked.some((x) => x.startsWith('PUT')));
  return id;
}
const files = (p: Program): string[] => { const dir = path.join(p.userData, 'tmp', 'share'); return existsSync(dir) ? readdirSync(dir) : []; };

test('Windows encrypts the sign-in, and it is nowhere else: not in the log, a report, the settings, or in what the page gets', () => program({}, async (p, site) => {
  const file = path.join(p.userData, 'clip-site.json');
  writeFileSync(path.join(p.userData, 'settings.json'), '{"demoDirs":["D:\\\\demos"]}');
  await signIn(p, site);
  assert.equal(await who(p), 'jean');
  const [token] = site.tokens.keys(), kept = readFileSync(file, 'utf8');
  assert.deepEqual(Object.keys(JSON.parse(kept)), ['site', 'sealed']);
  await sharing(p, site);
  await until(() => p.log().includes('[share]'));
  const report = await p.page.kzds.getReport(['Open demo: de_inferno, 34:12']);
  for (const [where, text] of Object.entries({ file: kept, log: p.log(), report, settings: readFileSync(path.join(p.userData, 'settings.json'), 'utf8'), page: JSON.stringify(await ask(p, '', null, 'GET')) })) {
    for (const s of [...site.secrets, 'Nightjar', ...(where === 'page' ? [] : ['jean'])]) assert.ok(!text.includes(s), `${s} in the ${where}`);
  }
  assert.ok(site.secrets.size >= 4 && site.secrets.has(token));
  // the same person on this PC finds it at the next start
  assert.equal(Buffer.from(JSON.parse(kept).sealed, 'base64').map((x) => x ^ 0x5a).toString(), JSON.stringify({ token, name: 'jean' }));
}));

test('where Windows cannot encrypt, the sign-in is kept until the program ends, and never written down', () => program({}, async (p, site) => {
  p.e.safeStorage.works = false;
  await signIn(p, site);
  assert.equal(await who(p), 'jean');
  assert.equal(existsSync(path.join(p.userData, 'clip-site.json')), false);
  await until(() => p.log().includes('Windows cannot encrypt the sign-in'));
}));

test('closing while a clip is shared asks first; closing all the same gives it up, here and on the site', () => program({}, async (p, site) => {
  await signIn(p, site);
  await sharing(p, site);
  p.page.kzds.setBusy({ what: 'share', progress: 0.7 });
  assert.equal(p.e.awake.size, 1, 'Windows stays awake');
  p.e.answers.push('Keep sharing');
  p.main()!.close();
  await until(() => p.e.boxes.length === 1);
  assert.deepEqual(p.e.boxes[0], { message: 'A clip is still being shared.', detail: 'Quit now? The clip is not shared then.', buttons: ['Keep sharing', 'Quit'], on: 'main' });
  await wait(50);
  assert.deepEqual([p.e.app.ended, site.clips.size, files(p).length], [false, 1, 1]);
  p.e.answers.push('Quit');
  p.main()!.close();
  await until(() => p.e.app.ended);
  assert.deepEqual([site.clips.size, files(p)], [0, []]);
  assert.equal(site.asked.at(-1), 'DELETE /api/clips/<clip>');
}));

test('the clip gets onto the site while the question stands there: it goes by itself, and the program stays open', () => program({}, async (p, site) => {
  await signIn(p, site);
  await sharing(p, site, true);
  p.page.kzds.setBusy({ what: 'share', progress: 0.9 });
  p.main()!.close();
  await until(() => p.e.boxes.length === 1);
  assert.ok(!p.e.events.some((x) => x.startsWith('box gone')));
  p.page.kzds.setBusy(null);
  await until(() => p.e.events.includes('box gone: A clip is still being shared.'));
  await until(() => [...site.clips.values()].some((c) => c.online));
  await wait(50);
  assert.deepEqual([p.e.app.ended, [...site.clips.values()].map((c) => c.online)], [false, [true]]);
  // the next time there is nothing to ask, and the clip stays where it is
  p.main()!.close();
  await until(() => p.e.app.ended);
  assert.deepEqual([p.e.boxes.length, site.clips.size], [1, 1]);
}));

test('"Quit" in the moment when the clip got onto the site: it is not shared, as the question said', () => program({}, async (p, site) => {
  await signIn(p, site);
  await sharing(p, site, true);
  // (the page looks four times a second, and has not seen it yet)
  p.page.kzds.setBusy({ what: 'share', progress: 0.9 });
  await until(() => [...site.clips.values()].some((c) => c.online));
  p.e.answers.push('Quit');
  p.main()!.close();
  await until(() => p.e.app.ended);
  assert.deepEqual([p.e.boxes.length, site.clips.size, files(p)], [1, 0, []]);
}));

/** The person says yes to ending without the clip, and then the program stays open all the same. */
const STAYS: [string, StartOptions, (p: Program) => Promise<void>][] = [
  ['the edits cannot be saved', {}, async (p) => {
    p.page.kzds.onBeforeClose(() => Promise.reject(new Error('The disk is full.')));
    p.e.answers.push('Quit', 'Keep the program open');
    p.main()!.close();
  }],
  ['the page does not answer', {}, async (p) => {
    p.page.kzds.onBeforeClose(() => new Promise(() => {}));
    p.e.answers.push('Quit', 'Wait');
    p.main()!.close();
  }],
  ['the file of the update is gone', { finds: ['update-available', { version: '9.9.9' }], files: { 'splash.json': '{"enabled":false}' } }, async (p) => {
    const is = async (state: string): Promise<boolean> => (await p.page.kzds.getUpdateStatus()).state === state;
    await p.page.kzds.checkForUpdates();
    await until(() => is('available'));
    p.page.kzds.downloadUpdate();
    p.updater.emit('update-downloaded', { version: '9.9.9', downloadedFile: path.join(p.data, 'gone.exe') });
    await until(() => is('ready'));
    p.e.answers.push('Restart and update');
    p.page.kzds.installUpdate();
    await until(() => is('available'));
  }],
];
for (const [why, o, way] of STAYS) {
  test(`they end the program without the clip, but ${why}: the program stays open, and the clip goes on`, () => program(o, async (p, site) => {
    await signIn(p, site);
    const id = await sharing(p, site);
    p.page.kzds.setBusy({ what: 'share', progress: 0.7 });
    await way(p);
    await until(() => !p.e.answers.length);
    await wait(100);
    assert.deepEqual([p.e.app.ended, p.main()!.visible, site.clips.size, files(p).length], [false, true, 1, 1]);
    assert.equal((await ask<{ state: string }>(p, `/status?id=${id}`, null, 'GET')).state, 'sending');
  }));
}

test('... and when it is on the site by the next time, it stays there', () => program({}, async (p, site) => {
  await signIn(p, site);
  await sharing(p, site, true);
  p.page.kzds.setBusy({ what: 'share', progress: 0.9 });
  await STAYS[0][2](p);
  await until(() => !p.e.answers.length && [...site.clips.values()].some((c) => c.online));
  await wait(50);
  p.page.kzds.setBusy(null);
  p.e.answers.push('Close anyway');
  p.main()!.close();
  await until(() => p.e.app.ended);
  assert.deepEqual([p.e.boxes.length, site.clips.size], [3, 1]);
}));

test('a site that does not answer any more does not keep the program from closing', () => program({}, async (p, site) => {
  await signIn(p, site);
  await sharing(p, site);
  site.trouble = () => 'silent';
  const from = performance.now();
  p.main()!.close();
  await until(() => p.e.app.ended);
  assert.ok(performance.now() - from < 8_000, `${performance.now() - from} ms`);
  assert.deepEqual(files(p), []);
}));

test('the page has crashed: what it was sharing is given up', () => program({ answers: ['Reload'] }, async (p, site) => {
  await signIn(p, site);
  await sharing(p, site);
  p.main()!.webContents.crash();
  await until(() => site.clips.size === 0 && !files(p).length);
  assert.equal(p.e.app.ended, false);
}));

test('the link gets onto the clipboard, and it is said when it does not', () => program({}, async (p) => {
  assert.equal(await p.page.kzds.copy!('https://clips.test/c/abc'), true);
  assert.equal(p.e.clipboard.text, 'https://clips.test/c/abc');
  p.e.clipboard.held = true;
  assert.equal(await p.page.kzds.copy!('https://clips.test/c/other'), false);
  assert.equal(await p.page.kzds.copy!(5 as unknown as string), false);
}));

test('without the switch the program has nothing of it, and asks no site', async () => {
  // (once it is turned, this in the environment does the same)
  if (CLIP_SITE_OPEN) process.env.KZDS_SITE = 'off';
  const p = await start({});
  try {
    await p.play();
    assert.deepEqual(await ask(p, '', null, 'GET'), { open: false, host: '', name: null });
    assert.deepEqual(p.e.events.filter((x) => /browser/.test(x)), []);
    assert.doesNotMatch(p.log(), /share/);
  } finally {
    delete process.env.KZDS_SITE;
    await p.end();
  }
});
