// The Open Demo window (src/ui/demobrowser.ts): the tab it opens on, when kill-zone.net is contacted, and
// downloads, one line each, in the window and in the main window. With a made-up site: nothing here
// reaches the network.
//   node test/open-demo-window.test.ts
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import type { DemoEntry, ServerApiClient } from '../src/contract/modules.ts';
import type { OpenResult } from '../src/app/loaddemo.ts';
import type { KzJob, KzMatch } from '../src/app/kzapi.ts';
import type { DownloadLine } from '../src/ui/downloads.ts';
import { smallPage, SmallEvent, type SmallElement } from './small-dom.ts';

const page = smallPage();
const saved = new Map<string, string>();
Object.assign(globalThis, { localStorage: { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => { saved.set(k, v); }, removeItem: (k: string) => { saved.delete(k); } } });
const { DemoBrowser } = await import('../src/ui/demobrowser.ts');
const { DownloadLines } = await import('../src/ui/downloads.ts');
const { droppedFiles, watchFileDrops } = await import('../src/ui/filedrop.ts');

// ------------------------------------------------------------------ the made-up site

const MB = 1024 * 1024;
let jobs: Record<number, KzJob> = {};
let asked: string[] = [];
const match = (id: number): KzMatch => ({ site: 'nyc', id, date: '2026-12-05 23:46', map: id === 11 ? 'de_dust2' : 'de_nuke', scoreA: 16, scoreB: 10, server: 'x', demoUrls: [], pageUrl: `https://kz.test/${id}`, localFile: null });
globalThis.fetch = (async (input: string) => {
  const url = new URL(input, 'http://x'), id = url.searchParams.get('id') ?? '';
  asked.push(url.pathname);
  const json = (body: unknown) => new Response(JSON.stringify(body));
  switch (url.pathname) {
    case '/api/kz/sites': return json([{ id: 'nyc', name: 'made-up site', url: 'https://kz.test/stats/' }]);
    case '/api/kz/matches': return json([11, 12].map(match));
    case '/api/kz/download': return json(jobs[Number(id)] = { id, site: 'nyc', match: Number(id), state: 'downloading', received: MB, total: 100 * MB, file: null, error: null });
    case '/api/kz/job': return json(jobs[Number(id)]);
    // (one that has ended stays as it is)
    case '/api/kz/cancel': if (jobs[Number(id)].state !== 'done') jobs[Number(id)] = { ...jobs[Number(id)], state: 'error', error: 'Stopped.' }; return json(jobs[Number(id)]);
    default: throw new Error(`nobody answers ${url.pathname}`);
  }
}) as unknown as typeof fetch;
const kzAsked = () => asked.filter((u) => u.startsWith('/api/kz/')).length;
const fileOf = (id: number) => `D:\\demos\\match${id}.dem`;
const ends = (id: number) => { jobs[id] = { ...jobs[id], state: 'done', received: 100 * MB, file: fileOf(id) }; };
const fails = (id: number, error: string) => { jobs[id] = { ...jobs[id], state: 'error', error }; };

const wait = (ms: number) => new Promise<void>((r) => { setTimeout(r, ms); });
async function until(what: string, f: () => boolean): Promise<void> {
  for (let i = 0; i < 300; i++) { if (f()) return; await wait(10); }
  assert.fail(`did not come: ${what}`);
}

// ------------------------------------------------------------------ the window as a person sees it

const PC = 'On this PC', KZ = 'kill-zone.net';
interface Window_ {
  browser: InstanceType<typeof DemoBrowser>;
  el: SmallElement;
  /** What was opened, and how that ends. */
  opened: string[];
  ending: { result: OpenResult; wait?: Promise<void> };
  /** The lines of the main window. */
  main: InstanceType<typeof DownloadLines>;
  closed: boolean[];
}
function program(demos: DemoEntry[] = []): Window_ {
  const opened: string[] = [], closed: boolean[] = [], main = new DownloadLines();
  const ending: Window_['ending'] = { result: 'open' };
  const browser = new DemoBrowser({
    api: { demos: async () => demos } as unknown as ServerApiClient,
    onOpen: async (d) => { opened.push(d.path); await ending.wait; return ending.result; },
    onFile: () => {}, onSettings: () => {},
    onClosed: (chosen) => { closed.push(chosen); },
    onDownloads: (lines: DownloadLine[]) => main.show(lines),
  });
  const el = (browser as unknown as { dlg: { layer: SmallElement } }).dlg.layer;
  return { browser, el, opened, ending, main, closed };
}
const tab = (w: Window_) => w.el.querySelectorAll('.vg-tab').find((t) => t.classList.contains('is-active'))!.textContent;
const clickTab = (w: Window_, name: string) => w.el.querySelectorAll('.vg-tab').find((t) => t.textContent === name)!.click();
const buttons = (el: SmallElement) => el.querySelectorAll('.vg-button').filter((b) => !b.hidden);
const press = (el: SmallElement, name: string) => { const b = buttons(el).find((x) => x.textContent === name); assert.ok(b, `no button "${name}"`); b.click(); };
/** What a double click gives a row, and what it gets when only the second click comes to it. */
const secondClick = (r: SmallElement): void => { for (const type of ['mousedown', 'mouseup', 'click', 'dblclick']) r.dispatchEvent(new SmallEvent(type, { detail: 2 })); };
const twice = (r: SmallElement): void => { for (const type of ['mousedown', 'mouseup', 'click']) r.dispatchEvent(new SmallEvent(type, { detail: 1 })); secondClick(r); };
const row = (w: Window_, id: number) => w.el.querySelectorAll('.vg-list-row').find((r) => r.children[0]?.textContent === `#${id}`)!;
const status = (w: Window_) => w.el.querySelectorAll('.demobrowser-status')[tab(w) === KZ ? 1 : 0].textContent;
/** The lines about downloads in this element, with their buttons. */
const lines = (el: SmallElement) => el.querySelectorAll('.download-line').map((l) => [l.children[0].textContent, ...buttons(l).map((b) => b.textContent)].join(' | '));
const inMain = (w: Window_) => { const el = w.main.el as unknown as SmallElement; assert.equal(el.hidden, !el.children.length); return lines(el); };
const inWindow = (w: Window_) => lines(w.el);
async function start(w: Window_, id: number): Promise<void> {
  row(w, id).dispatchEvent(new SmallEvent('mousedown'));
  press(w.el, 'Download and open');
  await until(`the line of #${id}`, () => inWindow(w).some((l) => l.includes(`#${id} `) && l.includes('of 100.0 MB')));
}
async function onKz(w: Window_): Promise<void> {
  await w.browser.show();
  clickTab(w, KZ);
  await until('the matches', () => !!row(w, 11));
}

beforeEach(() => { saved.clear(); jobs = {}; asked = []; });

// ------------------------------------------------------------------ tabs

test('a folder dropped on the window is told from the files, whatever its name', () => {
  type Drop = Parameters<typeof droppedFiles>[0];
  /** What a browser hands over: a folder is among the files too, and there may be text with them. */
  const drop = (...names: string[]) => ({
    files: names.map((n) => ({ name: n.replace(/\/$/, '') })),
    items: [{ kind: 'string' }, ...names.map((n) => ({ kind: 'file', webkitGetAsEntry: () => ({ isDirectory: n.endsWith('/') }) }))],
  }) as unknown as Drop;
  const seen = (d: Drop) => { const r = droppedFiles(d); return [r.files.map((f) => f.name), r.folders]; };
  assert.deepEqual(seen(drop('a.dem', 'a.studio.json')), [['a.dem', 'a.studio.json'], false]);
  assert.deepEqual(seen(drop('my demos/')), [[], true]);
  assert.deepEqual(seen(drop('old.dem/', 'b.dem')), [['b.dem'], true]);
  assert.deepEqual(seen({ files: [{ name: 'c.dem' }], items: [] } as unknown as Drop), [['c.dem'], false]);
  assert.deepEqual(seen(null), [[], false]);
});

test('the line about dropping a demo goes away when the file is gone, also when nothing was "left"', async () => {
  const heard = new Map<string, (ev: SmallEvent) => void>(), real = globalThis.addEventListener, said: boolean[] = [], dropped: unknown[] = [];
  Object.assign(globalThis, { addEventListener: (type: string, f: (ev: SmallEvent) => void) => { heard.set(type, f); } });
  try { watchFileDrops((on) => { if (said.at(-1) !== on) said.push(on); }, (d) => { dropped.push(d); }); } finally { Object.assign(globalThis, { addEventListener: real }); }
  const drag = (type: string, types = ['Files']) => { const ev = new SmallEvent(type, { dataTransfer: { types, dropEffect: '' } }); heard.get(type)?.(ev); return ev; };
  const later = (ms: number) => new Promise((r) => { setTimeout(r, ms); });
  assert.equal(drag('dragover', ['text/plain']).defaultPrevented, false);
  assert.deepEqual(said, [], 'a piece of text is no file');
  // a file over the window for a second, then out of it: "dragover" ends, and that is all there is
  for (let i = 0; i < 10; i++) { assert.equal(drag('dragover').defaultPrevented, true); await later(100); }
  assert.deepEqual(said, [true]);
  await later(600);
  assert.deepEqual(said, [true, false]);
  drag('dragover');
  drag('drop');
  assert.deepEqual([said, dropped.length], [[true, false, true, false], 1]);
  await later(600);
  assert.equal(said.length, 4);
});

test('the first start shows the demos of this PC, and says where they are looked for; the site is not contacted', async () => {
  const w = program();
  await w.browser.show(true);
  assert.equal(tab(w), PC);
  assert.match(status(w), /^The program looks in your Counter-Strike folder/);
  assert.deepEqual(buttons(w.el).map((b) => b.textContent).filter((x) => ['Browse...', 'Settings...', 'Open', 'Cancel'].includes(x)), ['Settings...', 'Browse...', 'Open', 'Cancel']);
  assert.equal(kzAsked(), 0);
  clickTab(w, KZ);
  await until('the matches', () => !!row(w, 11));
  assert.ok(buttons(w.el).some((b) => b.textContent === 'Browse...'));
});

test('the tab used last is there again at the next start, and the site is contacted only after a click', async () => {
  // (a number that versions before 3.2 always wrote says nothing)
  saved.set('kzds.openDemoTab', '0');
  assert.equal(tab(program()), PC);
  await onKz(program());
  asked = [];
  for (const [what, act] of [
    ['Refresh', (w: Window_) => press(w.el, 'Refresh')],
    ['a click on the tab', (w: Window_) => clickTab(w, KZ)],
    ['closing and opening the window', (w: Window_) => { press(w.el, 'Cancel'); void w.browser.show(); }],
    ['typing into Find', (w: Window_) => { const f = w.el.querySelectorAll('.demobrowser-filter')[1]; for (const v of ['1', '11']) { f.value = v; f.dispatchEvent(new SmallEvent('input')); } }],
  ] as [string, (w: Window_) => void][]) {
    const w = program();
    await w.browser.show(true);
    await wait(20);
    assert.deepEqual([tab(w), kzAsked()], [KZ, 0], what);
    assert.equal(status(w), 'Press "Refresh" to read the match list of kill-zone.net.');
    act(w);
    await until(`the matches after ${what}`, () => !!row(w, 11));
    assert.equal(asked.filter((u) => u === '/api/kz/matches').length, 1, what);
    w.browser.close();
    asked = [];
  }
  const w = program();
  clickTab(w, PC);
  assert.equal(tab(program()), PC);
});

// ------------------------------------------------------------------ downloads

test('a download with the window open opens its demo when it is there', async () => {
  const w = program();
  await onKz(w);
  await start(w, 11);
  assert.deepEqual([inWindow(w), inMain(w)], [['Downloading match #11 (de_dust2): 1.0 of 100.0 MB | Stop'], []]);
  ends(11);
  await until('the demo', () => w.opened.length === 1);
  await wait(20);
  assert.deepEqual([w.opened, w.browser.isOpen, inMain(w)], [[fileOf(11)], false, []]);
});

test('a download that ends after the window was closed is offered, and opens nothing by itself', async () => {
  const w = program();
  await onKz(w);
  await start(w, 11);
  press(w.el, 'Cancel');
  assert.deepEqual(inMain(w), ['Downloading match #11 (de_dust2): 1.0 of 100.0 MB | Stop']);
  // the window is looked at once more meanwhile: the line is there then, and the demo still does not open
  await w.browser.show();
  assert.deepEqual([inWindow(w), inMain(w)], [['Downloading match #11 (de_dust2): 1.0 of 100.0 MB | Stop'], []]);
  ends(11);
  await until('the offer', () => inWindow(w)[0].includes('is downloaded'));
  assert.deepEqual([w.opened, w.browser.isOpen], [[], true]);
  page.key('Escape');
  assert.deepEqual(inMain(w), ['Match #11 (de_dust2) is downloaded. | Open it | x']);
  // the offer is used up when the demo is open, not when it is cancelled
  w.ending.result = 'cancelled';
  press(w.main.el as unknown as SmallElement, 'Open it');
  assert.deepEqual(inMain(w), [], 'while it opens');
  await wait(20);
  assert.deepEqual(inMain(w), ['Match #11 (de_dust2) is downloaded. | Open it | x']);
  w.ending.result = 'open';
  press(w.main.el as unknown as SmallElement, 'Open it');
  await wait(20);
  assert.deepEqual([w.opened, inMain(w)], [[fileOf(11), fileOf(11)], []]);
});

test('two downloads: each has its line, and the offer of the first stays while the second goes on', async () => {
  const w = program();
  await onKz(w);
  await start(w, 11);
  await start(w, 12);
  assert.deepEqual(inWindow(w), ['Downloading match #11 (de_dust2): 1.0 of 100.0 MB | Stop', 'Downloading match #12 (de_nuke): 1.0 of 100.0 MB | Stop']);
  press(w.el, 'Cancel');
  ends(11);
  await until('the offer', () => inMain(w)[0].includes('is downloaded'));
  const open = buttons(w.main.el as unknown as SmallElement)[0];
  for (let i = 2; i < 5; i++) {
    jobs[12].received = i * MB;
    await until('progress of the second', () => inMain(w)[1] === `Downloading match #12 (de_nuke): ${i}.0 of 100.0 MB | Stop`);
    assert.equal(inMain(w)[0], 'Match #11 (de_dust2) is downloaded. | Open it | x');
  }
  assert.equal(buttons(w.main.el as unknown as SmallElement)[0], open, 'the button is the same one all the time: no click is lost');
  fails(12, 'There is not enough free disk space in D:\\demos.');
  await until('the failure', () => inMain(w)[1].includes('could not'));
  assert.deepEqual(inMain(w), ['Match #11 (de_dust2) is downloaded. | Open it | x', 'Match #12 (de_nuke) could not be downloaded: There is not enough free disk space in D:\\demos. | x']);
  // also in the window, until they are closed or tried again
  await w.browser.show();
  assert.equal(inWindow(w).length, 2);
  await start(w, 12);
  assert.deepEqual(inWindow(w)[1], 'Downloading match #12 (de_nuke): 1.0 of 100.0 MB | Stop');
  press(w.el, 'Cancel');
  buttons(w.main.el as unknown as SmallElement).find((b) => b.textContent === 'x')!.click();
  assert.deepEqual(inMain(w), ['Downloading match #12 (de_nuke): 1.0 of 100.0 MB | Stop']);
  ends(12);
  await until('the second offer', () => inMain(w)[0].includes('#12 (de_nuke) is downloaded'));
  assert.deepEqual(w.opened, []);
});

test('Stop stops one download, and is no failure, also when the window is closed right after it', async () => {
  const w = program();
  await onKz(w);
  await start(w, 11);
  await start(w, 12);
  press(w.el, 'Stop');
  assert.equal(inWindow(w)[0], 'Stopping the download of match #11...');
  press(w.el, 'Cancel');
  const seen = new Set<string>();
  await until('the end', () => { seen.add(inMain(w).join()); return inMain(w).length === 1; });
  assert.ok(![...seen].some((l) => l.includes('could not')), [...seen].join(' / '));
  assert.deepEqual([inMain(w), jobs[11].state, jobs[12].state], [['Downloading match #12 (de_nuke): 1.0 of 100.0 MB | Stop'], 'error', 'downloading']);
  await w.browser.show();
  // stopped by the server, for example from another window
  fails(12, 'Stopped.');
  await until('the end of the second', () => !inWindow(w).length);
  assert.equal(status(w), 'Match #12: download stopped.');
});

test('Stop pressed when the demo was complete already: it is offered, not called stopped, and does not open', async () => {
  const w = program();
  await onKz(w);
  await start(w, 11);
  ends(11);
  press(w.el, 'Stop');
  await until('the offer', () => inWindow(w)[0].includes('is downloaded'));
  assert.deepEqual([w.opened, w.browser.isOpen, status(w)], [[], true, '2 matches on kz.test, 1 downloaded.']);
});

test('a question about a download that is still there when another one has opened its demo does what it says', async () => {
  const w = program(), body = (globalThis as unknown as { document: { body: SmallElement } }).document.body;
  await onKz(w);
  await start(w, 11);
  twice(row(w, 12));
  const question = () => body.querySelectorAll('.vg-frame').find((f) => f.textContent.includes('Download the demo of match #12'));
  assert.ok(question());
  ends(11);
  await until('the demo', () => w.opened.length === 1);
  assert.equal(w.browser.isOpen, false);
  press(question()!, 'Download and open');
  await until('its line', () => inMain(w)[0]?.includes('of 100.0 MB'));
  assert.deepEqual(inMain(w), ['Downloading match #12 (de_nuke): 1.0 of 100.0 MB | Stop']);
  // (it never takes the place of the demo that has just opened, also when the window is looked at once more)
  await w.browser.show();
  ends(12);
  await until('the offer', () => inWindow(w)[0].includes('is downloaded'));
  await wait(20);
  assert.deepEqual([w.opened, w.browser.isOpen], [[fileOf(11)], true]);
  press(w.el, 'Cancel');
  assert.deepEqual(inMain(w), ['Match #12 (de_nuke) is downloaded. | Open it | x']);
});

test('a demo opened from the list uses up its offer too', async () => {
  const w = program([{ name: 'match11.dem', path: fileOf(11), size: 5, mtime: 1, map: 'de_dust2' }]);
  await onKz(w);
  await start(w, 11);
  press(w.el, 'Cancel');
  ends(11);
  await until('the offer', () => inMain(w)[0]?.includes('is downloaded'));
  await w.browser.show();
  clickTab(w, PC);
  twice(w.el.querySelectorAll('.vg-list-row').find((r) => r.children[0].textContent === 'match11')!);
  await wait(20);
  assert.deepEqual([w.opened, inMain(w), w.closed.at(-1)], [[fileOf(11)], [], true]);
});

test('the second click of the double click that opened the window opens no demo', async () => {
  const w = program([{ name: 'match11.dem', path: fileOf(11), size: 5, mtime: 1, map: 'de_dust2' }]);
  await onKz(w);
  clickTab(w, PC);
  const demo = () => w.el.querySelectorAll('.vg-list-row').find((r) => r.children[0].textContent === 'match11')!;
  // the browser gives it to the row that lies under the mouse by then, also when that row was clicked some time before
  demo().dispatchEvent(new SmallEvent('mousedown', { detail: 1 }));
  await wait(1_050);
  secondClick(demo());
  await wait(20);
  assert.deepEqual([w.opened, w.browser.isOpen], [[], true]);
  twice(demo());
  await wait(20);
  assert.deepEqual(w.opened, [fileOf(11)]);
});
