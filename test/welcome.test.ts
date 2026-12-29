// The window of the first start (src/ui/welcome.ts) on a small page: when it comes up, what it says with the
// game and without it, and where each button leads.
//   node test/welcome.test.ts
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import type { DemoEntry, ServerApiClient, StudioConfig } from '../src/contract/modules.ts';
import { smallPage, type SmallElement } from './small-dom.ts';

const page = smallPage();
/** A browser storage. */
class Store {
  readonly has = new Map<string, string>();
  get length(): number { return this.has.size; }
  getItem(k: string): string | null { return this.has.get(k) ?? null; }
  setItem(k: string, v: string): void { this.has.set(k, v); }
  removeItem(k: string): void { this.has.delete(k); }
}
const local = new Store();
Object.assign(globalThis, { localStorage: local });
const { demosText, showWelcome, welcomeWaits } = await import('../src/ui/welcome.ts');
const { SAMPLE_TEXT } = await import('../src/app/sample.ts');

const body = () => (globalThis as unknown as { document: { body: SmallElement } }).document.body;
const turn = () => new Promise((r) => { setTimeout(r, 5); });
const HL = 'C:\\Steam\\steamapps\\common\\Half-Life';
const found: StudioConfig = { gameDir: HL, demoDirs: [], outputDir: 'C:\\v', downloadDir: 'C:\\d', gameFound: true, firstStart: true }, missing: StudioConfig = { ...found, gameFound: false };
const demo = (mtime: string): DemoEntry => ({ name: 'a.dem', path: 'C:\\a.dem', size: 1, mtime: Date.parse(mtime), map: 'de_nuke' });

interface Shown {
  el: SmallElement;
  /** What the person chose, null while the window is open. */
  chose: () => string | null;
  /** Where the program was asked to look: a folder, 'everywhere', or 'quick' (where the game usually is). */
  asked: string[];
  /** A demo begins to open. */
  demoOpens: () => void;
  press(text: string): Promise<void>;
  problem: () => string;
}
async function open(cfg: StudioConfig, { demos = [] as DemoEntry[] | Error, answer = (() => missing) as (dir?: string) => StudioConfig | Error | Promise<StudioConfig> } = {}): Promise<Shown> {
  const asked: string[] = [];
  const api = {
    demos: async () => { if (demos instanceof Error) throw demos; return demos; },
    findGame: async ({ dir, quick }: { dir?: string; quick?: boolean } = {}) => { asked.push(dir ?? (quick ? 'quick' : 'everywhere')); const r = answer(dir); if (r instanceof Error) throw r; return r; },
  } as unknown as ServerApiClient;
  let chose: string | null = null;
  const closers = new Set<() => void>();
  void showWelcome(api, cfg, (close) => { closers.add(close); return () => { closers.delete(close); }; }).then((c) => { chose = c; assert.equal(closers.size, 0); });
  await turn();
  const el = body().querySelector('.vg-modal-layer')!;
  return {
    el, asked, demoOpens: () => { for (const close of [...closers]) close(); }, chose: () => chose, problem: () => el.querySelector('.welcome-problem')!.textContent,
    press: async (text) => { const b = el.querySelectorAll('button').find((x) => x.textContent === text); assert.ok(b, `no button "${text}"`); b.click(); await turn(); },
  };
}
const desktop = (o: object | undefined): void => { Object.assign(globalThis, { kzds: o }); };
const says = (s: Shown): string => s.el.querySelector('.welcome')!.textContent;
/** The person comes back to the program from another one. */
const back = async (): Promise<void> => { page.key('', { type: 'focus' }); await turn(); };

beforeEach(() => { local.has.clear(); desktop(undefined); for (const l of body().querySelectorAll('.vg-modal-layer')) l.remove(); });

test('it comes up at the first start, and always while there is no game', () => {
  assert.equal(welcomeWaits(found), true);
  assert.equal(welcomeWaits(missing), true);
  assert.equal(welcomeWaits({ ...missing, firstStart: false }), true);
  // somebody has worked with the program: there are settings or edits, or something is in the storage of the page
  assert.equal(welcomeWaits({ ...found, firstStart: false }), false);
  local.setItem('kzds.openDemoTab.used', 'pc');
  assert.equal(welcomeWaits(found), false);
  assert.equal(welcomeWaits(missing), true);
  // the settings could not be asked for
  assert.equal(welcomeWaits(null), false);
});

test('it stays the first start until the person has been through it, also when the program is closed meanwhile', async () => {
  const later = { ...found, firstStart: false };
  (await open(found)).el.remove();
  assert.equal(welcomeWaits(later), true);
  await (await open(found)).press('Close');
  assert.equal(welcomeWaits(later), false);
  // the game is not there: when it comes, the window with the sample match follows
  local.has.clear();
  await (await open(missing)).press('Go on without the game');
  assert.equal(welcomeWaits(later), true);
  // somebody who has worked with the program before gets on with Open Demo
  local.has.clear();
  const old = await open({ ...missing, firstStart: false }, { answer: () => later });
  await old.press('Look again');
  assert.deepEqual([old.chose(), welcomeWaits(later), local.length], ['game', false, 0]);
});

test('with the game: the sample match, the person\'s demos, and the folder the game is in', async () => {
  const s = await open(found, { demos: [demo('2026-12-01T12:00'), demo('2026-12-24T12:00'), demo('2026-11-01T12:00')] });
  assert.equal(s.el.querySelector('.vg-frame-title')!.childNodes[0], 'CS Demo Studio');
  assert.ok(says(s).startsWith(`Sample match${SAMPLE_TEXT}Watch the sample match`), says(s));
  assert.match(says(s), /3 on this PC, the newest from 2026-12-24\./);
  assert.ok(says(s).includes(HL));
  // Enter is the sample match
  assert.equal(s.el.querySelector('.is-default')!.textContent, 'Watch the sample match');
  await s.press('Watch the sample match');
  assert.deepEqual([s.chose(), body().querySelectorAll('.vg-modal-layer').length], ['sample', 0]);
  assert.equal(welcomeWaits(found), false, 'once is enough');
});

test('every way out leads where it says, and the window does not come again', async () => {
  for (const [press, chose] of [['Open a demo...', 'demos'], ['Close', 'closed']] as const) {
    local.has.clear();
    const s = await open(found);
    await s.press(press);
    assert.deepEqual([s.chose(), welcomeWaits(found)], [chose, false], press);
  }
  local.has.clear();
  const x = await open(found);
  x.el.querySelector('.vg-frame-close')!.click();
  await turn();
  assert.deepEqual([x.chose(), welcomeWaits(found)], ['closed', false]);
  local.has.clear();
  const picture = await open(found);
  picture.el.querySelector('.welcome-picture')!.click();
  await turn();
  assert.equal(picture.chose(), 'sample');
});

test('a demo that is dropped on the program takes the window away', async () => {
  for (const [cfg, stays] of [[found, false], [missing, true]] as const) {
    local.has.clear();
    const s = await open(cfg);
    s.demoOpens();
    await turn();
    assert.deepEqual([s.chose(), body().querySelectorAll('.vg-modal-layer').length, welcomeWaits(cfg)], ['closed', 0, stays]);
  }
});

test('Tab stays in the window', async () => {
  const s = await open(found), all = s.el.querySelectorAll('button').filter((b) => b.tabIndex !== -1 || !b.classList.contains('welcome-picture'));
  for (const b of all) b.tabIndex = 0;
  const at = () => (globalThis as unknown as { document: { activeElement: SmallElement } }).document.activeElement;
  const [first, last] = [all[0], all.at(-1)!];
  last.focus();
  assert.equal(at().press('Tab').defaultPrevented, false);
  assert.equal(at(), first, 'from the last button to the first');
  at().press('Tab', { shiftKey: true });
  assert.equal(at(), last, 'and back');
  all[1].focus();
  at().press('Tab');
  assert.equal(at(), all[1], 'between them the browser goes on by itself');
});

test('no demos yet, one, or none that can be listed', async () => {
  assert.match(demosText([]), /^None on this PC yet\. "Open a demo\.\.\." also has demos from web sites\. To record your own, type "record name"/);
  assert.equal(demosText([demo('2026-12-24T12:00')]), '1 on this PC, from 2026-12-24.');
  const s = await open(found, { demos: new Error('Listing demos failed (HTTP 500)') });
  assert.match(says(s), /Listing demos failed \(HTTP 500\)/);
});

test('without the game: why it is needed, and "Look again" says how that went', async () => {
  let there = false;
  const s = await open(missing, { answer: () => (there ? { ...found } : missing) });
  assert.equal(s.el.querySelector('.vg-frame-title')!.childNodes[0], 'Counter-Strike 1.6');
  assert.match(says(s), /^Counter-Strike 1\.6 was not foundA demo is not a video: .* so without the game the picture is black and there is no sound\./);
  assert.ok(!says(s).includes('Sample match'));
  await s.press('Look again');
  assert.deepEqual([s.asked, s.problem(), s.chose()], [['everywhere'], 'It is still not found. Choose the folder yourself.', null]);
  there = true;
  await s.press('Look again');
  assert.equal(s.chose(), 'game');
  // the page loads again and goes on with the sample match, although there may be settings now
  assert.equal(welcomeWaits({ ...found, firstStart: false }), true);
});

test('coming back from Steam looks for the game without a word, until it is there', async () => {
  let there = false;
  const s = await open(missing, { answer: () => (there ? found : missing) });
  await back();
  assert.deepEqual([s.asked, s.problem(), s.chose()], [['quick'], '', null]);
  there = true;
  await back();
  assert.deepEqual([s.asked, s.chose()], [['quick', 'quick'], 'game']);
  await back();
  assert.equal(s.asked.length, 2, 'the window is gone, and nobody looks any more');
});

test('choosing the folder: a wrong one is said and the window stays, the right one goes on', async () => {
  const picks: (string | null)[] = [null, 'D:\\Games\\CS2', 'D:\\Games'], started: (string | undefined)[] = [];
  desktop({ pickFolder: async (start?: string) => { started.push(start); return picks.shift(); } });
  const s = await open(missing, { answer: (dir) => (dir === 'D:\\Games' ? { ...found, gameDir: 'D:\\Games\\CS' } : new Error('This is a later Counter-Strike: D:\\Games\\CS2.')) });
  await s.press('Choose the game folder...');
  assert.deepEqual([s.asked, s.problem(), s.chose()], [[], '', null], 'nothing was picked');
  await s.press('Choose the game folder...');
  assert.deepEqual([s.asked, s.problem(), s.chose()], [['D:\\Games\\CS2'], 'This is a later Counter-Strike: D:\\Games\\CS2.', null]);
  await s.press('Choose the game folder...');
  assert.deepEqual([s.asked, s.chose()], [['D:\\Games\\CS2', 'D:\\Games'], 'game']);
  assert.deepEqual(started, [undefined, undefined, undefined]);
});

test('the folder that was picked is looked in, although the program looks by itself when it gets the focus back', async () => {
  // the window for picking a folder has closed: the program has the focus again, and the answer comes a moment later
  let pick!: (dir: string) => void;
  desktop({ pickFolder: () => new Promise<string>((r) => { pick = r; }) });
  const s = await open(missing, { answer: (dir) => (dir ? { ...found, gameDir: dir } : missing) });
  await s.press('Choose the game folder...');
  await back();
  pick('D:\\CS');
  await turn();
  assert.deepEqual([s.asked, s.chose()], [['D:\\CS'], 'game']);
  // a search by itself that has begun before is waited for
  let answer!: (c: StudioConfig) => void;
  const slow = await open(missing, { answer: (dir) => (dir ? { ...found, gameDir: dir } : new Promise((r) => { answer = r; })) });
  await back();
  await slow.press('Choose the game folder...');
  pick('E:\\CS');
  await turn();
  assert.deepEqual([slow.asked, slow.chose()], [['quick'], null]);
  answer(missing);
  await turn();
  assert.deepEqual([slow.asked, slow.chose()], [['quick', 'E:\\CS'], 'game']);
});

test('another folder although the game was found: the same one changes nothing', async () => {
  const picks = [HL, 'E:\\CS'], started: (string | undefined)[] = [];
  desktop({ pickFolder: async (start?: string) => { started.push(start); return picks.shift(); } });
  const s = await open(found, { answer: (dir) => ({ ...found, gameDir: dir! }) });
  await s.press('Another folder...');
  assert.deepEqual([s.asked, s.problem(), s.chose()], [[HL], '', null]);
  await s.press('Another folder...');
  assert.deepEqual([s.chose(), started], ['game', [HL, HL]]);
  // a wrong one is said beside the folder that stays in use, not beside the sample match
  desktop({ pickFolder: async () => 'E:\\Games' });
  const wrong = await open(found, { answer: () => new Error('There is no "cstrike" in this folder: E:\\Games.') });
  await wrong.press('Another folder...');
  assert.ok(wrong.el.querySelectorAll('.welcome-row').at(-1)!.textContent.includes(`${HL}There is no "cstrike" in this folder: E:\\Games.`));
});

test('a game on a drive that is not connected: that drive is named', async () => {
  const s = await open({ ...missing, gameDir: 'Q:\\CS', missingGameDir: 'Q:\\CS', firstStart: false });
  assert.match(says(s), /It is not in Q:\\CS any more\. If the game was moved, choose its new folder\./);
  await s.press('Go on without the game');
  assert.deepEqual([s.chose(), local.length], ['closed', 0], 'the window comes again as long as there is no game');
});

test('in a browser, which has no window for picking a folder, Settings does that', async () => {
  const s = await open(missing);
  await s.press('Choose the game folder...');
  assert.equal(s.chose(), 'settings');
});

test('the page of the game in the shop of Steam opens in the web browser', async () => {
  const opened: string[] = [];
  desktop({ openExternal: (url: string) => { opened.push(url); } });
  const s = await open(missing);
  await s.press('Steam page...');
  assert.deepEqual([opened, s.chose()], [['https://store.steampowered.com/app/10/CounterStrike/'], null]);
});
