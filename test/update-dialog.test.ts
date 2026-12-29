// The page's side of updates and reports: what Settings says in every state, "Restart and update" up
// to the moment the program takes over, and the addresses it opens.  node test/update-dialog.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { restartForUpdate } from '../src/app/restart.ts';
import { releaseFile, releasePage, REPO_URL, REPORT_PAGE } from '../src/core/links.ts';
import type { UpdateStatus } from '../src/app/desktop.ts';
import { openDemoFacts } from '../src/ui/report.ts';
import { markNewVersion, statusText, updateSection } from '../src/ui/updates.ts';
import { SmallElement, smallPage } from './small-dom.ts';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (f: string) => readFileSync(path.join(ROOT, f), 'utf8').replace(/\r\n/g, '\n');
const wait = (ms: number) => new Promise<void>((r) => { setTimeout(r, ms); });

/** A page with an export and edits as given, and what happened in order. */
function page(o: { exporting?: () => boolean; save?: () => Promise<void> }) {
  const log: string[] = [];
  return {
    log,
    exportRunning: o.exporting ?? (() => false),
    flushProjectSaves: async () => { log.push('save'); await o.save?.(); log.push('saved'); },
    installUpdate: () => { log.push('install'); },
  };
}

test('Restart and update writes the edits first, then hands over', async () => {
  const p = page({ save: () => wait(30) });
  assert.equal(await restartForUpdate(p), 'saved');
  assert.deepEqual(p.log, ['save', 'saved', 'install']);
});

test('while a video is exported nothing happens, also when it began during the saving', async () => {
  const p = page({ exporting: () => true });
  assert.equal(await restartForUpdate(p), 'exporting');
  assert.deepEqual(p.log, []);
  let running = false;
  const q = page({ exporting: () => running, save: async () => { running = true; } });
  assert.equal(await restartForUpdate(q), 'exporting');
  assert.deepEqual(q.log, ['save', 'saved']);
});

test('edits that cannot be saved, or not in time: the program is asked, and asks the person itself', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const p = page({ save: () => Promise.reject(new Error('The disk is full.')) });
  assert.equal(await restartForUpdate(p), 'not saved');
  assert.deepEqual(p.log, ['save', 'install']);
  const q = page({ save: () => new Promise(() => {}) });
  assert.equal(await restartForUpdate(q, 40), 'too slow');
  assert.deepEqual(q.log, ['save', 'install']);
});

test('the buttons in Settings fit the state of the update, and do what they say', async (t) => {
  smallPage();
  const did: string[] = [], tell: ((s: UpdateStatus) => void)[] = [];
  Object.assign(globalThis, { kzds: {
    version: '3.2.0', getUpdateStatus: async () => ({ state: 'idle', current: '3.2.0' }), onUpdate: (cb: (typeof tell)[number]) => { tell.push(cb); return () => {}; },
    checkForUpdates: async () => { did.push('check'); }, downloadUpdate: () => { did.push('download'); }, installUpdate: () => { did.push('install'); }, openExternal: (url: string) => { did.push(url); },
  } });
  t.after(() => { delete (globalThis as { kzds?: unknown }).kzds; });
  const settings = new SmallElement('button');
  settings.textContent = 'Settings...';
  markNewVersion(settings as unknown as HTMLButtonElement);
  const el = updateSection() as unknown as SmallElement;
  await wait(1);
  const shown = () => el.querySelectorAll('button').filter((b) => !b.hidden && !b.disabled && b.textContent !== 'Report a problem...').map((b) => b.textContent);
  const NEW = 'Settings (update)', page = releasePage('3.3.0');
  const cases: [Partial<UpdateStatus> & { state: UpdateStatus['state'] }, string[], string][] = [
    [{ state: 'idle' }, ['Check for updates'], 'Settings...'],
    [{ state: 'checking' }, [], 'Settings...'],
    [{ state: 'none' }, ['Check for updates'], 'Settings...'],
    [{ state: 'available', version: '3.3.0' }, ['Check for updates', 'What is new', 'Download update'], NEW],
    [{ state: 'available', version: '3.3.0', portable: true }, ['Check for updates', 'Open the download page'], NEW],
    [{ state: 'downloading', version: '3.3.0', percent: 5 }, ['What is new'], NEW],
    [{ state: 'ready', version: '3.3.0' }, ['Check for updates', 'What is new', 'Restart and update'], NEW],
    [{ state: 'unsigned', version: '3.3.0' }, ['Check for updates'], 'Settings...'],
    [{ state: 'error', error: 'no net' }, ['Check for updates'], 'Settings...'],
  ];
  for (const [s, buttons, label] of cases) {
    for (const cb of tell) cb({ current: '3.2.0', ...s });
    assert.deepEqual([shown(), settings.textContent], [buttons, label], JSON.stringify(s));
    for (const [name, does] of [['Check for updates', 'check'], ['Download update', 'download'], ['What is new', page], ['Open the download page', page], ['Restart and update', 'install']]) {
      if (!buttons.includes(name)) continue;
      did.length = 0;
      el.querySelectorAll('button').find((b) => b.textContent === name)!.click();
      for (let i = 0; i < 200 && !did.length; i++) await wait(10);
      assert.deepEqual(did, [does], name);
    }
  }
});

test('every state of an update has a sentence that says what to do', () => {
  const now = { current: '3.2.0', version: '3.3.0' };
  const said = [
    statusText({ state: 'available', ...now }),
    statusText({ state: 'available', ...now, error: 'The last download failed: the disk is full.' }),
    statusText({ state: 'available', ...now, portable: true }),
    statusText({ state: 'downloading', ...now, percent: 12.4 }),
    statusText({ state: 'downloading', ...now, percent: 12.4, stalled: true }),
    statusText({ state: 'ready', ...now }),
    statusText({ state: 'unsigned', ...now }),
    statusText({ state: 'unsigned', current: '3.2.0' }),
    statusText({ state: 'none', current: '3.2.0' }),
    statusText({ state: 'error', current: '3.2.0', error: 'no internet connection.' }),
    statusText({ state: 'checking', current: '3.2.0' }),
    statusText({ state: 'dev', current: '3.2.0' }),
  ];
  assert.deepEqual(said.slice(0, 6), [
    'Version 3.3.0 is out.',
    'Version 3.3.0 is out. The last download failed: the disk is full.',
    'Version 3.3.0 is out. This portable copy does not update itself: get the new one from the download page.',
    'Downloading version 3.3.0... 12%',
    'Downloading version 3.3.0... 12%. Nothing has arrived for a minute. If it stays like this, close the program, start it and try again.',
    'Version 3.3.0 is downloaded.',
  ]);
  assert.match(said[6], /^There is a newer version \(3\.3\.0\), but it does not carry the maker's signature, so the program does not install it\./);
  assert.match(said[7], /^There is a newer version, but /);
  for (const s of said) { assert.ok(s.length > 10); assert.doesNotMatch(s, /undefined|null|[\u2013\u2014]/); }
});

test('the addresses are those of the repository the updater reads, and the form is there', () => {
  const [pub] = JSON.parse(read('package.json')).build.publish;
  assert.equal(REPO_URL, `https://github.com/${pub.owner}/${pub.repo}`);
  assert.equal(releasePage('3.3.0'), `${REPO_URL}/releases/tag/v3.3.0`);
  assert.equal(releaseFile('v3.3.0', 'latest.yml.sig'), `${REPO_URL}/releases/download/v3.3.0/latest.yml.sig`);
  assert.equal(releasePage('../../evil'), `${REPO_URL}/releases/tag/v..%2F..%2Fevil`);
  const form = new URL(REPORT_PAGE).searchParams.get('template')!;
  assert.match(read(`.github/ISSUE_TEMPLATE/${form}`), /id: report\n(.*\n)*?\s+description: .*Report a problem/);
});

test('the report names the open demo and what the view complains about', () => {
  const none = { viewer: null, game: null, map: null, hud: null, audio: null, analysis: null, render: null, models: null, hudDraw: null };
  assert.deepEqual(openDemoFacts({ timeline: null, problems: none }), ['Open demo: none']);
  const timeline = { info: { mapName: 'de_inferno', startTime: 100, endTime: 2152.4, hltv: true } } as never;
  assert.deepEqual(openDemoFacts({ timeline, problems: { ...none, hud: 'HUD: sprites/hud.txt not found in the game folders' } }), [
    'Open demo: de_inferno, 34:12, HLTV demo', 'Shown in the view: HUD: sprites/hud.txt not found in the game folders']);
});
