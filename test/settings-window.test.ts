// The Settings window (src/ui/settings.ts): it sends only what was changed in it, and says which folders are
// not there and when it does not show the person's own settings.
//   node test/settings-window.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ServerApiClient, StudioConfig } from '../src/contract/modules.ts';
import { smallPage, type SmallElement } from './small-dom.ts';

/** What the local server answers, by route; it does not answer anything else. */
const answers: Record<string, () => unknown> = {};
Object.assign(globalThis, {
  localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  fetch: async (url: string) => {
    if (!answers[url]) throw new Error('no server here');
    const a = answers[url]();
    return new Response(a === undefined ? null : JSON.stringify(a), { status: a === undefined ? 204 : 200 });
  },
});
smallPage();
const { openSettings } = await import('../src/ui/settings.ts');

const HL = 'C:\\games\\hl';
const base: StudioConfig = { gameDir: HL, demoDirs: ['D:\\demos', 'E:\\more demos'], outputDir: 'C:\\videos', downloadDir: 'C:\\down', fetchServerFiles: true };

const body = () => (globalThis as unknown as { document: { body: SmallElement } }).document.body;
const turn = () => new Promise((r) => { setTimeout(r, 5); });
const windows = () => body().querySelectorAll('.vg-modal-layer');
const NOT_FOUND = 'Counter-Strike 1.6 was not found. Choose the game folder, the one with "cstrike" in it.';
interface Shown {
  /** Game folder, demo folders, download folder, video folder. */
  fields: SmallElement[];
  fetch: SmallElement;
  /** What the window sent, one entry for each OK. */
  sent: Partial<StudioConfig>[];
  /** The lines of text in it. */
  says: () => string[];
  press(text: string): Promise<void>;
}
async function open(t: { after: (f: () => void) => void }, cfg: Partial<StudioConfig> = {}, answer: (patch: Partial<StudioConfig>) => Partial<StudioConfig> = () => ({})): Promise<Shown> {
  const sent: Partial<StudioConfig>[] = [], now = { ...base, ...cfg };
  const api = { config: async () => now, saveConfig: async (patch: Partial<StudioConfig>) => { sent.push(patch); return { ...now, ...patch, ...answer(patch) }; } } as unknown as ServerApiClient;
  const done = openSettings(api);
  await turn();
  const el = windows()[0], press = async (text: string) => { windows().at(-1)!.querySelectorAll('.dlg-btn').find((b) => b.textContent === text)!.click(); await turn(); };
  t.after(async () => { while (windows().length) await press(windows().length > 1 ? 'OK' : 'Cancel').catch(() => windows().at(-1)!.remove()); await done; });
  return {
    fields: el.querySelectorAll('.settings-field').map((f) => f.querySelector('input,textarea')!), fetch: el.querySelector('.settings-files')!.querySelector('input')!, sent, press,
    says: () => el.querySelectorAll('.settings-note,.settings-dirs-note,.settings-status').filter((x) => !x.hidden && x.textContent).map((x) => x.textContent),
  };
}

test('it sends what was changed in it, and nothing else', async (t) => {
  const cases: [string, (s: Shown) => void, Partial<StudioConfig>][] = [
    ['nothing', () => {}, {}],
    ['only spaces and an empty line', (s) => { s.fields[0].value = ` ${HL} `; s.fields[1].value += '\n\n'; }, {}],
    ['the game folder', (s) => { s.fields[0].value = 'E:\\hl'; }, { gameDir: 'E:\\hl' }],
    ['one demo folder less', (s) => { s.fields[1].value = 'E:\\more demos'; }, { demoDirs: ['E:\\more demos'] }],
    ['the download folder', (s) => { s.fields[2].value = 'E:\\down'; }, { downloadDir: 'E:\\down' }],
    ['the video folder', (s) => { s.fields[3].value = 'E:\\videos'; }, { outputDir: 'E:\\videos' }],
    ['no server files', (s) => { s.fetch.checked = false; }, { fetchServerFiles: false }],
  ];
  for (const [what, act, patch] of cases) {
    const s = await open(t);
    assert.deepEqual(s.fields.map((f) => f.value), [HL, 'D:\\demos\nE:\\more demos', 'C:\\down', 'C:\\videos']);
    assert.deepEqual(s.says(), []);
    act(s);
    await s.press('OK');
    assert.deepEqual([s.sent, windows().length], [[patch], 0], what);
  }
});

test('the chosen game folder is not there: it is named, and OK does not put another one in its place', async (t) => {
  const s = await open(t, { missingGameDir: 'Q:\\Half-Life', missingDemoDirs: ['E:\\more demos'] });
  assert.deepEqual(s.says(), ['Not there right now: Q:\\Half-Life. Until it is back, the program uses the folder above.', 'Not there right now: E:\\more demos']);
  await s.press('OK');
  assert.deepEqual(s.sent, [{}]);
  // nor is there another one: it stays the person's own choice, and OK asks nothing
  const none = await open(t, { gameDir: 'Q:\\Half-Life', missingGameDir: 'Q:\\Half-Life', gameFound: false });
  assert.deepEqual(none.says(), [NOT_FOUND, 'Not there right now: Q:\\Half-Life']);
  await none.press('OK');
  assert.deepEqual([windows().length, none.sent], [0, [{}]]);
});

test('the game was not found: OK does not pass for a yes to the folder that was only guessed', async (t) => {
  const s = await open(t, { gameFound: false });
  const asks = () => windows()[1]?.querySelector('.vg-frame-body')!.textContent ?? '';
  await s.press('OK');
  assert.match(asks(), /^Counter-Strike 1\.6 is not in C:\\games\\hl\./);
  await s.press('Choose the folder');
  assert.deepEqual([windows().length, s.sent.length, s.says()], [1, 0, [NOT_FOUND]], 'the window stays and says why, and nothing was saved');
  // the other settings can be changed all the same
  s.fields[3].value = 'E:\\videos';
  await s.press('OK');
  await s.press('Go on without it');
  assert.deepEqual([windows().length, s.sent], [0, [{ outputDir: 'E:\\videos' }]]);
  // a folder that was typed or picked is looked at by the server
  const other = await open(t, { gameFound: false });
  other.fields[0].value = 'E:\\hl';
  await other.press('OK');
  assert.deepEqual([windows().length, other.sent], [0, [{ gameDir: 'E:\\hl' }]]);
});

test('the guessed folder typed in another way is still the guessed one', async (t) => {
  for (const same of ['c:\\Games\\HL', 'C:\\games\\hl\\', 'C:/games/hl', '"C:\\games\\hl"']) {
    const s = await open(t, { gameFound: false });
    s.fields[0].value = same;
    await s.press('OK');
    assert.deepEqual([windows().length, s.sent.length], [2, 0], same);
    await s.press('Go on without it');
    assert.equal(windows().length, 0);
  }
});

test('settings that cannot be read right now: it says that these are not the person\'s own', async (t) => {
  const s = await open(t, { unread: true, gameFound: false, note: 'something else' });
  assert.deepEqual(s.says(), ['Another program is using the settings file. These are not your settings. Close this window and open it again in a moment.']);
  await s.press('OK');
  assert.equal(windows().length, 0, 'and it asks nothing about a folder that may not be theirs');
});

test('a note about the settings is at the top', async (t) => {
  assert.deepEqual((await open(t, { note: 'Your settings were reset.' })).says(), ['Your settings were reset.']);
});

test('what could not be saved is said, and the window stays with what was typed', async (t) => {
  let refuses = true;
  const s = await open(t, {}, () => { if (refuses) throw new Error('The demo folder "demos" must be a full path.'); return {}; });
  s.fields[1].value = 'demos';
  await s.press('OK');
  assert.deepEqual([s.says(), windows().length, s.fields[1].value], [['The demo folder "demos" must be a full path.'], 1, 'demos']);
  refuses = false;
  await s.press('OK');
  assert.deepEqual([s.sent.length, windows().length], [2, 0]);
});

test('the tick for the splash is saved with the rest: not when a folder is refused, and not by itself', async (t) => {
  const told: boolean[] = [];
  Object.assign(globalThis, { kzds: { getSplash: async () => true, setSplash: (on: boolean) => { told.push(on); }, getUpdateStatus: async () => ({ state: 'none' }), onUpdate: () => () => {}, version: '3.2.0' } });
  t.after(() => { delete (globalThis as { kzds?: unknown }).kzds; });
  let refuses = true;
  const refuse = () => { if (refuses) throw new Error('no'); return {}; };
  const tick = () => windows()[0].querySelectorAll('label').find((l) => l.textContent.includes('Show the splash at start'))!.querySelector('input')!;
  let s = await open(t, {}, refuse);
  assert.equal(tick().checked, true);
  tick().checked = false;
  await s.press('OK');
  await s.press('Cancel');
  assert.deepEqual([windows().length, told], [0, []]);
  refuses = false;
  s = await open(t, {}, refuse);
  await s.press('OK');
  assert.deepEqual(told, []);
  s = await open(t, {}, refuse);
  tick().checked = false;
  await s.press('OK');
  assert.deepEqual(told, [false]);
});

test('the splash asks about a new version only in the installed program, and only there its tooltip says so', async (t) => {
  t.after(() => { delete (globalThis as { kzds?: unknown }).kzds; });
  for (const [status, asks] of [[{ state: 'none' }, true], [{ state: 'available', version: '9.9.9', portable: true }, false], [{ state: 'dev' }, false]] as const) {
    Object.assign(globalThis, { kzds: { getSplash: async () => true, setSplash() {}, getUpdateStatus: async () => status, onUpdate: () => () => {}, version: '3.2.0' } });
    const s = await open(t);
    const label = windows()[0].querySelectorAll('label').find((l) => l.textContent.includes('Show the splash at start'))!;
    assert.equal(/asks whether to install it/.test(label.title), asks, JSON.stringify(status));
    await s.press('Cancel');
  }
});

test('the clip site: who is signed in there, and the way out; nothing of it without a site', async (t) => {
  t.after(() => { for (const k of Object.keys(answers)) delete answers[k]; });
  const row = () => windows()[0].querySelector('.settings-site')!, shown = () => row().querySelectorAll('label,span,button').filter((x) => !x.hidden).map((x) => x.textContent);
  let s = await open(t);
  assert.equal(row().hidden, true, 'the server does not answer');
  await s.press('Cancel');
  answers['/api/share'] = () => ({ open: false, host: '', name: null });
  s = await open(t);
  assert.equal(row().hidden, true);
  await s.press('Cancel');
  answers['/api/share'] = () => ({ open: true, host: 'clips.test', name: null });
  s = await open(t);
  assert.deepEqual([row().hidden, shown()], [false, ['Clip site', 'Not signed in. You sign in when you share a clip.']]);
  await s.press('Cancel');
  answers['/api/share'] = () => ({ open: true, host: 'clips.test', name: 'jean' });
  let out = 0;
  answers['/api/share/signout'] = () => { out++; return undefined; };
  s = await open(t);
  assert.deepEqual(shown(), ['Clip site', 'Signed in as jean', 'Sign out']);
  row().querySelector('button')!.click();
  await turn();
  assert.deepEqual([out, shown()], [1, ['Clip site', 'Not signed in. You sign in when you share a clip.']]);
  await s.press('OK');
  assert.deepEqual(s.sent, [{}], 'it is none of the settings');
});

test('a demo folder that was just added and is not there is named once, one from before is not', async (t) => {
  const s = await open(t, { missingDemoDirs: ['E:\\more demos'] }, (p) => ({ missingDemoDirs: ['E:\\more demos', ...(p.demoDirs?.includes('Q:\\x') ? ['Q:\\x'] : [])] }));
  s.fields[1].value += '\nQ:\\x';
  await s.press('OK');
  assert.equal(windows().length, 1);
  assert.match(body().textContent, /Not there right now: Q:\\x\s+It stays in the list, and the demos show up as soon as the folder is there\./);
});
