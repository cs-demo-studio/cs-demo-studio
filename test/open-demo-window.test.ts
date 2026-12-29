// The Open Demo window (src/ui/demobrowser.ts): the tab it opens on, when a site is contacted, the lists of
// the sites, adding and removing one, and downloads, one line each, in the window and in the main window.
// With made-up sites: nothing here reaches the network.
//   node test/open-demo-window.test.ts
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import type { DemoEntry, ServerApiClient } from '../src/contract/modules.ts';
import type { DemoSite, SiteDemo, SiteJob } from '../src/contract/sites.ts';
import type { OpenResult } from '../src/app/loaddemo.ts';
import type { DownloadLine } from '../src/ui/downloads.ts';
import { smallPage, SmallEvent, type SmallElement } from './small-dom.ts';

const page = smallPage();
const saved = new Map<string, string>();
Object.assign(globalThis, { localStorage: { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => { saved.set(k, v); }, removeItem: (k: string) => { saved.delete(k); } } });
const { DemoBrowser } = await import('../src/ui/demobrowser.ts');
const { DownloadLines } = await import('../src/ui/downloads.ts');
const { downloadSize, momentsOf } = await import('../src/ui/sitetab.ts');
const { droppedFiles, watchFileDrops } = await import('../src/ui/filedrop.ts');

// ------------------------------------------------------------------ the made-up sites

const MB = 1024 * 1024;
let jobs: Record<string, SiteJob> = {};
/** What was asked of the server: paths, and the query of what is about sites. */
let asked: string[] = [];
let sites: DemoSite[] = [];
/** The pages of each site: names of demos, or an error. */
let pages: Record<string, (string[] | Error)[]> = {};
/** What `look` finds at an address; it can take its time. */
let looks: Record<string, () => object | Promise<object>> = {};
/** What is on this PC already (the id of a demo: its file), and what adding a site waits for. */
let local: Record<string, string> = {};
let adding: Promise<Error | null> | null = null;
let read: Record<string, number> = {};
/** How long (ms) a site takes for a page. */
let slow = 0;
/** A link of a site that may lead to its next page. */
let maybe: Record<string, { name: string; url: string }> = {};
const match = (id: number): SiteDemo => ({ site: 'nyc', id: String(id), name: `match #${id}`, map: id === 11 ? 'de_dust2' : 'de_nuke', date: '2026-12-05 23:46', size: 0, page: `https://kz.test/${id}`, localFile: null, match: { id, scoreA: 16, scoreB: 10, server: 'x' } });
const file = (site: string, name: string, i: number): SiteDemo => ({ site, id: `https://${site}/${name}`, name, map: name.split('-')[1] ?? '', date: `2026-12-${10 + i}`, size: (i + 1) * MB, page: `https://${site}/demos/`, localFile: null });
globalThis.fetch = (async (input: string) => {
  const url = new URL(input, 'http://x'), q = (k: string) => url.searchParams.get(k) ?? '';
  asked.push(url.pathname === '/api/sites/job' ? url.pathname : url.pathname + decodeURIComponent(url.search));
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  switch (url.pathname) {
    case '/api/sites': return json(sites);
    case '/api/sites/demos': {
      const site = q('site');
      if (slow) await wait(slow);
      if (site === 'nyc') return json({ demos: [11, 12].map(match), more: false });
      if (q('refresh') || !read[site]) read[site] = 1; else if (q('more')) read[site]++;
      const got = pages[site].slice(0, read[site]), bad = got.find((x) => x instanceof Error);
      if (bad) { read[site]--; return json({ error: (bad as Error).message }, 502); }
      // (a site with a page that only the person can call the next one)
      const doubt = maybe[site] && read[site] === 1 && pages[site].length > 1;
      return json({ demos: (got as string[][]).flat().map((n, i) => file(site, n, i)).map((d) => ({ ...d, localFile: local[d.id] ?? null })), more: !doubt && read[site] < pages[site].length, ...(doubt ? { maybe: maybe[site] } : {}) });
    }
    case '/api/sites/trust': { const site = q('site'); read[site]++; return json({ demos: pages[site].slice(0, read[site]).flatMap((x) => x as string[]).map((n, i) => ({ ...file(site, n, i), localFile: null })), more: read[site] < pages[site].length }); }
    case '/api/sites/look': { const r = await looks[q('address')](); return r instanceof Error ? json({ error: r.message }, 502) : json(r); }
    case '/api/sites/leave': return json({});
    case '/api/sites/add': { const bad = await adding; if (bad) return json({ error: bad.message }, 502); }
      return json(sites = [...sites, { id: q('site'), name: q('site'), url: `https://${q('site')}/`, matches: false }]);
    case '/api/sites/remove': return json(sites = sites.filter((s) => s.id !== q('site')));
    case '/api/sites/download': return json(jobs[q('demo')] = { id: q('demo'), site: q('site'), demo: q('demo'), state: 'downloading', received: MB, total: 100 * MB, file: null, made: [], others: 0, error: null });
    case '/api/sites/job': return json(jobs[q('id')]);
    // (one that has ended stays as it is)
    case '/api/sites/cancel': if (!['done', 'asks'].includes(jobs[q('id')].state)) jobs[q('id')] = { ...jobs[q('id')], state: 'error', error: 'Stopped.' }; return json(jobs[q('id')]);
    default: throw new Error(`nobody answers ${url.pathname}`);
  }
}) as unknown as typeof fetch;
/** Requests that make the server ask a site. */
const contacts = () => asked.filter((u) => /^\/api\/sites\/(?:demos|look|download)/.test(u));
const fileOf = (id: number) => `D:\\demos\\match${id}.dem`;
const ends = (id: number | string, file = fileOf(Number(id)), others = 0, made = [file]) => { jobs[id] = { ...jobs[id], state: 'done', received: 100 * MB, file, made, others }; };
const fails = (id: number, error: string) => { jobs[id] = { ...jobs[id], state: 'error', error }; };

const wait = (ms: number) => new Promise<void>((r) => { setTimeout(r, ms); });
async function until(what: string, f: () => boolean): Promise<void> {
  for (let i = 0; i < 300; i++) { if (f()) return; await wait(10); }
  assert.fail(`did not come: ${what}`);
}

// ------------------------------------------------------------------ the window as a person sees it

const PC = 'On this PC', KZ = 'kill-zone.net', TEN = 'ten.test';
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
function program(demos: DemoEntry[] = [], slow?: () => Promise<void>): Window_ {
  const opened: string[] = [], closed: boolean[] = [], main = new DownloadLines();
  const ending: Window_['ending'] = { result: 'open' };
  const browser = new DemoBrowser({
    api: { demos: async () => { await slow?.(); return demos; } } as unknown as ServerApiClient,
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
/** What the tab that shows has: its panel, the line under its list, the first cell of each row. */
const shown = (w: Window_) => w.el.querySelectorAll('.vg-tabpanel').find((p) => !p.hidden)!;
const status = (w: Window_) => shown(w).querySelectorAll('.demobrowser-status')[0].textContent;
const rows = (w: Window_) => shown(w).querySelectorAll('.vg-list-row').map((r) => r.children[0].textContent);
const tabs = (w: Window_) => w.el.querySelectorAll('.vg-tab').map((t) => t.textContent);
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

beforeEach(() => {
  saved.clear(); jobs = {}; asked = []; read = {}; looks = {}; local = {}; adding = null; maybe = {};
  sites = [{ id: 'nyc', name: KZ, url: 'https://nyc.kill-zone.net/stats/', matches: true }, { id: TEN, name: TEN, url: `https://${TEN}/demos/`, matches: false }];
  pages = { [TEN]: [['a-de_nuke', 'b-de_train']] };
});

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

test('the first start shows the demos of this PC, and says where they are looked for; no site is contacted', async () => {
  const w = program();
  await w.browser.show(true);
  assert.equal(tab(w), PC);
  assert.match(status(w), /^You have no demos here yet\. The program looks in your Counter-Strike folder/);
  assert.deepEqual(buttons(w.el).map((b) => b.textContent).filter((x) => ['Browse...', 'Settings...', 'Open', 'Cancel'].includes(x)), ['Settings...', 'Browse...', 'Open', 'Cancel']);
  assert.deepEqual([tabs(w), contacts()], [[PC, KZ, TEN], []]);
  clickTab(w, KZ);
  await until('the matches', () => !!row(w, 11));
  assert.ok(buttons(w.el).some((b) => b.textContent === 'Browse...'));
});

test('somebody without a demo finds the sample match in the list; with one of their own it is not there', async () => {
  const w = program();
  await w.browser.show(true);
  assert.deepEqual(rows(w), ['Sample match']);
  assert.deepEqual(shown(w).querySelectorAll('.vg-list-row')[0].children.map((c) => c.textContent), ['Sample match', 'de_inferno', '', '6.6 MB']);
  const find = shown(w).querySelector('.demobrowser-filter')!;
  for (const [typed, there] of [['inferno', 1], ['nuke', 0], ['', 1]] as const) {
    find.value = typed;
    find.dispatchEvent(new SmallEvent('input'));
    assert.equal(rows(w).length, there, typed);
    assert.match(status(w), /^You have no demos here yet/);
  }
  twice(shown(w).querySelectorAll('.vg-list-row')[0]);
  await until('the demo', () => w.opened.length === 1);
  assert.deepEqual([w.opened, w.closed], [['Sample match.dem'], [true]]);
  const mine = program([{ name: 'mine.dem', path: 'C:\\mine.dem', size: 5, mtime: 1, map: 'de_nuke' }]);
  await mine.browser.show(true);
  assert.deepEqual([rows(mine), status(mine)], [['mine'], '1 demo, 5 B.']);
});

test('the tab used last is there again at the next start, and its site is contacted only after a click', async () => {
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
    assert.deepEqual([tab(w), contacts()], [KZ, []], what);
    assert.equal(status(w), 'Press "Refresh" to read the list of kill-zone.net.');
    act(w);
    await until(`the matches after ${what}`, () => !!row(w, 11));
    assert.deepEqual(contacts(), [`/api/sites/demos?site=nyc${what === 'Refresh' ? '&refresh=1' : ''}`], what);
    w.browser.close();
    asked = [];
  }
  const w = program();
  clickTab(w, PC);
  assert.equal(tab(program()), PC);
  // (up to version 3.3 there was one site, which such a version still finds; and one that is gone has no tab)
  await until('the tabs', () => tabs(w).length === 3);
  clickTab(w, KZ);
  assert.equal(saved.get('kzds.openDemoTab.used'), 'kz');
  for (const [key, name] of [['kz', KZ], [TEN, TEN], ['gone.test', PC]]) {
    saved.set('kzds.openDemoTab.used', key);
    const again = program();
    await again.browser.show(true);
    assert.equal(tab(again), name, key);
  }
});

// ------------------------------------------------------------------ downloads

test('how far a download is: of how much, once that is known', () => {
  for (const [received, total, text] of [[12.3 * MB, 87.6 * MB, '12.3 of 87.6 MB'], [3 * MB, 0, '3.0 MB'], [300 * 1024, 900 * 1024, '300 KB of 900 KB']] as [number, number, string][]) assert.equal(downloadSize({ received, total }), text);
});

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
  assert.equal(inWindow(w)[0], 'Stopping the download of match #11 (de_dust2)...');
  press(w.el, 'Cancel');
  const seen = new Set<string>();
  await until('the end', () => { seen.add(inMain(w).join()); return inMain(w).length === 1; });
  assert.ok(![...seen].some((l) => l.includes('could not')), [...seen].join(' / '));
  assert.deepEqual([inMain(w), jobs[11].state, jobs[12].state], [['Downloading match #12 (de_nuke): 1.0 of 100.0 MB | Stop'], 'error', 'downloading']);
  await w.browser.show();
  // stopped by the server, for example from another window
  fails(12, 'Stopped.');
  await until('the end of the second', () => !inWindow(w).length);
  assert.equal(status(w), 'Match #12 (de_nuke): download stopped.');
});

test('Stop pressed when the demo was complete already: it is offered, not called stopped, and does not open', async () => {
  const w = program();
  await onKz(w);
  await start(w, 11);
  ends(11);
  press(w.el, 'Stop');
  await until('the offer', () => inWindow(w)[0].includes('is downloaded'));
  assert.deepEqual([w.opened, w.browser.isOpen, status(w)], [[], true, '2 matches on kill-zone.net, 1 downloaded.']);
});

test('a question about a download that is still there when another one has opened its demo does what it says', async () => {
  const w = program(), body = (globalThis as unknown as { document: { body: SmallElement } }).document.body;
  await onKz(w);
  await start(w, 11);
  twice(row(w, 12));
  const question = () => body.querySelectorAll('.vg-frame').find((f) => f.textContent.includes('Download match #12 (de_nuke) and open it?'));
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

// ------------------------------------------------------------------ the lists of the sites

async function onTen(w: Window_): Promise<void> {
  await w.browser.show();
  clickTab(w, TEN);
  await until('the end of the list', () => /on ten\.test/.test(status(w)));
}
const find = (w: Window_, text: string) => { const f = shown(w).querySelector('.demobrowser-filter')!; f.value = text; f.dispatchEvent(new SmallEvent('input')); };

test('a site that lists files: name, map, date and size, newest first, and what "Find" looks at', async () => {
  const w = program();
  await onTen(w);
  assert.deepEqual(shown(w).querySelectorAll('.vg-list-row').map((r) => r.children.map((c) => c.textContent)), [['b-de_train', 'de_train', '2026-12-11', '2.0 MB', ''], ['a-de_nuke', 'de_nuke', '2026-12-10', '1.0 MB', '']]);
  assert.equal(status(w), '2 demos on ten.test.');
  for (const [text, found] of [['nuke', ['a-de_nuke']], ['B-', ['b-de_train']], ['12-11', ['b-de_train']], ['x', []], ['', ['b-de_train', 'a-de_nuke']]] as [string, string[]][]) {
    find(w, text);
    assert.deepEqual([rows(w), status(w)], [found, text ? `${found.length} of 2 demos.` : '2 demos on ten.test.'], text);
  }
  // only this site was asked
  assert.deepEqual(contacts(), [`/api/sites/demos?site=${TEN}`]);
  shown(w).querySelectorAll('.vg-list-row')[0].dispatchEvent(new SmallEvent('mousedown'));
  // (there is no page about this demo alone, and the button does not promise one)
  assert.ok(buttons(w.el).some((b) => b.textContent === 'Web page' && !b.disabled && b.title === 'Open the page of the site that has this demo in its list, in your web browser'));
  press(w.el, 'Download and open');
  const id = `https://${TEN}/b-de_train`;
  await until('its line', () => inWindow(w)[0]?.includes('of 100.0 MB'));
  assert.deepEqual([inWindow(w), shown(w).querySelectorAll('.vg-list-row')[0].children[4].textContent], [['Downloading b-de_train: 1.0 of 100.0 MB | Stop'], '1%']);
  ends(id, 'D:\\demos\\b.dem');
  await until('the demo', () => w.opened.length === 1);
  assert.deepEqual(w.opened, ['D:\\demos\\b.dem']);
});

test('a list of several pages: the first demos are there at once, and the rest follows while the tab shows', async () => {
  pages[TEN] = Array.from({ length: 13 }, (_, i) => [`m${i}`]);
  const w = program();
  await onTen(w);
  // ten pages, then the person is asked
  assert.deepEqual([rows(w).length, status(w), buttons(shown(w)).map((b) => b.textContent)], [10, '10 demos on ten.test so far.', ['Remove site', 'Read more']]);
  press(shown(w), 'Read more');
  await until('the rest', () => status(w) === '13 demos on ten.test.');
  assert.deepEqual([contacts().length, buttons(shown(w)).map((b) => b.textContent)], [13, ['Remove site']]);
  // leaving the tab stops it, coming back goes on
  asked = [];
  slow = 15;
  press(w.el, 'Refresh');
  await until('the first page', () => rows(w).length < 13);
  clickTab(w, PC);
  await wait(50);
  const before = contacts().length;
  await wait(50);
  assert.ok(before < 10 && contacts().length === before, `${before} pages`);
  slow = 0;
  clickTab(w, TEN);
  await until('all of it', () => /on ten\.test/.test(status(w)) && rows(w).length >= 10);
});

test('opening the window again does not read further pages, and "Read more" does', async () => {
  pages[TEN] = Array.from({ length: 30 }, (_, i) => [`m${i}`]);
  const w = program();
  await onTen(w);
  for (let i = 0; i < 3; i++) {
    asked = [];
    press(w.el, 'Cancel');
    await w.browser.show();
    assert.deepEqual([rows(w).length, contacts().length, buttons(shown(w)).map((b) => b.textContent)], [10, 1, ['Remove site', 'Read more']]);
  }
  press(shown(w), 'Read more');
  await until('the next ten', () => status(w) === '20 demos on ten.test so far.');
});

test('a demo without a date that can be read stays where the site has it: "Today" is on top, not at the end', () => {
  const sorted = (...dates: string[]) => { const all = dates.map((date, i) => ({ ...file(TEN, `d${i}`, i), date })), at = momentsOf(all); return all.sort((a, b) => (at.get(a.id)! < at.get(b.id)! ? 1 : -1)).map((d) => d.name).join(' '); };
  assert.equal(sorted('', '', '2026-12-26 21:40', '2026-12-25', '', '2026-12-24'), 'd0 d1 d2 d3 d4 d5');
  // the oldest first, as in a thread of a forum
  assert.equal(sorted('', '2026-12-24', '2026-12-25', '', '2026-12-26 21:40', ''), 'd5 d4 d3 d2 d1 d0');
  assert.equal(sorted('', '', ''), 'd0 d1 d2');
  assert.equal(sorted('', '2026-12-26', ''), 'd0 d1 d2');
});

test('a link that may lead to the next page: the person is asked, and no page is read before', async () => {
  pages[TEN] = [['a-de_nuke'], ['b-de_train'], ['c-de_cbble']];
  maybe[TEN] = { name: '2', url: `https://${TEN}/demos.php?nr=2` };
  const w = program(), box = () => body().querySelectorAll('.vg-frame').find((f) => f.textContent.includes('the next page of this list'));
  await w.browser.show();
  clickTab(w, TEN);
  await until('the first page', () => status(w) === `1 demo on ${TEN}. There may be more.`);
  press(shown(w), 'Read more');
  assert.match(box()!.textContent, /Is "2" the next page of this list\? The link leads to ten\.test\/demos\.php\?nr=2\./);
  // (the Enter that pressed "Read more" may be held down: it does not say yes)
  assert.equal((globalThis as unknown as { document: { activeElement: SmallElement } }).document.activeElement.textContent, 'Cancel');
  press(box()!, 'Cancel');
  await wait(20);
  assert.deepEqual([status(w), asked.filter((u) => u.includes('trust')).length], [`1 demo on ${TEN}. There may be more.`, 0]);
  press(shown(w), 'Read more');
  press(box()!, 'Read it');
  await until('all pages', () => status(w) === `3 demos on ${TEN}.`);
  assert.deepEqual([buttons(shown(w)).some((b) => b.textContent === 'Read more'), rows(w).length], [false, 3]);
});

test('a site that does not answer says so, and the demos that were read stay', async () => {
  pages[TEN] = [new Error('ten.test did not answer.')];
  const w = program();
  await w.browser.show();
  clickTab(w, TEN);
  await until('the error', () => status(w) === 'ten.test did not answer.');
  assert.deepEqual(rows(w), []);
  pages[TEN] = [['a'], new Error('ten.test answered with an error (HTTP 500).')];
  press(w.el, 'Refresh');
  await until('the error of the second page', () => status(w) === '1 demo so far. ten.test answered with an error (HTTP 500).');
  assert.deepEqual([rows(w), buttons(shown(w)).map((b) => b.textContent)], [['a'], ['Remove site', 'Read more']]);
  pages[TEN][1] = ['b'];
  press(shown(w), 'Read more');
  await until('the rest', () => status(w) === '2 demos on ten.test.');
  pages[TEN][0] = new Error('ten.test did not answer.');
  press(w.el, 'Refresh');
  await until('the error', () => status(w) === 'ten.test did not answer.');
  assert.deepEqual(rows(w), ['b', 'a']);
});

// ------------------------------------------------------------------ adding and removing a site

const body = () => (globalThis as unknown as { document: { body: SmallElement } }).document.body;
const addWindow = () => body().querySelectorAll('.vg-frame').find((f) => f.querySelector('.addsite'));
function type(address: string): void {
  const input = addWindow()!.querySelector('.addsite')!.children[1];
  input.value = address;
  press(addWindow()!, 'Add this site');
}
const said = () => addWindow()!.querySelector('.addsite-status')!.textContent;

test('adding a site: its tab opens with its list, and it is there at the next start', async () => {
  looks = { 'none.test': () => new Error('No demos were found on none.test.'), 'https://new.test/demos/': () => ({ site: { id: 'new.test', name: 'new.test', url: 'https://new.test/', matches: false } }) };
  pages['new.test'] = [['x-de_cbble']];
  const w = program();
  await w.browser.show();
  press(w.el, 'Add a site...');
  type('  ');
  assert.deepEqual(contacts(), [], 'nothing was typed');
  // what does not work is said in the window, and it can be tried again there
  type('none.test');
  assert.equal(said(), 'Looking for demos on none.test...');
  await until('the answer', () => said() === 'No demos were found on none.test.');
  type('https://new.test/demos/');
  assert.equal(said(), 'Looking for demos on new.test...');
  await until('its list', () => tab(w) === 'new.test' && status(w) === '1 demo on new.test.');
  assert.deepEqual([addWindow(), tabs(w), rows(w)], [undefined, [PC, KZ, TEN, 'new.test'], ['x-de_cbble']]);
  const again = program();
  await again.browser.show(true);
  assert.deepEqual([tab(again), tabs(again)], ['new.test', [PC, KZ, TEN, 'new.test']]);
});

// The pages of a site to pick from: what each row says, which one is picked, and what the button does.
const listOfPages = () => addWindow()!.querySelector('.addsite-pages')!;
const offered = () => listOfPages().querySelectorAll('.vg-list-row').map((r) => r.children.map((c) => c.textContent).join(' | '));
const picked = () => listOfPages().querySelectorAll('.vg-list-row').find((r) => r.classList.contains('is-selected'))?.children[0].textContent;
const pick = (name: string) => listOfPages().querySelectorAll('.vg-list-row').find((r) => r.children[0].textContent === name)!;
/** The list is there, and has been long enough to be read. */
const seen = async (what: string) => { await until(what, () => !listOfPages().hidden); await wait(520); };
const siteAt = (id: string): DemoSite => ({ id, name: id, url: `https://${id}/`, matches: false });

test('the demos are on another page of the site: it is picked from a list, and no page is asked without a click', async () => {
  looks = {
    'clan.test': () => ({ pages: { name: 'clan.test', about: false, demos: 0, site: null, pages: [{ name: 'HLTV demos', url: 'https://clan.test/hltv/?server=2' }, { name: 'Forum', url: 'https://forum.clan.test/' }], pick: 0 } }),
    'https://forum.clan.test/': () => new Error('No demos were found on forum.clan.test.'),
    'https://clan.test/hltv/?server=2': () => ({ site: siteAt('clan.test/hltv/?server=2') }),
  };
  pages['clan.test/hltv/?server=2'] = [['x-de_cbble']];
  const w = program();
  await w.browser.show();
  press(w.el, 'Add a site...');
  assert.equal(listOfPages().hidden, true);
  type('clan.test');
  await seen('the pages');
  assert.deepEqual([said(), offered(), picked()], ['This page of clan.test has no demos. Which page has them?', ['HLTV demos | /hltv/?server=2', 'Forum | forum.clan.test/'], 'HLTV demos']);
  assert.deepEqual(contacts(), ['/api/sites/look?address=clan.test']);
  // a page that has none either: another one can be picked
  pick('Forum').dispatchEvent(new SmallEvent('mousedown'));
  press(addWindow()!, 'Look there');
  assert.equal(said(), 'Looking for demos on forum.clan.test...');
  await until('the answer', () => said() === 'No demos were found on forum.clan.test.');
  assert.deepEqual([listOfPages().hidden, picked()], [false, 'Forum']);
  twice(pick('HLTV demos'));
  await until('its list', () => tab(w) === 'clan.test/hltv/?server=2' && status(w) === '1 demo on clan.test/hltv/?server=2.');
  assert.deepEqual([addWindow(), rows(w), contacts().filter((u) => u.includes('look')).length], [undefined, ['x-de_cbble'], 3]);
});

test('a page with a few demos: another page is suggested, and it can be added as it is', async () => {
  looks = {
    'clan.test': () => ({ pages: { name: 'clan.test', about: false, demos: 3, site: siteAt('clan.test'), pages: [{ name: 'Demos', url: 'https://clan.test/demos/' }], pick: 0 } }),
    'https://clan.test/demos/': () => ({ pages: { name: 'clan.test', about: true, demos: 0, site: null, pages: [{ name: 'Public #1', url: 'https://clan.test/demos/1' }], pick: 0 } }),
  };
  pages['clan.test'] = [['x-de_cbble']];
  const w = program();
  await w.browser.show();
  press(w.el, 'Add a site...');
  type('clan.test');
  await seen('the pages');
  assert.deepEqual([said(), offered(), picked()], ['This page has 3 demos. Is the whole list on another page?', ['This page (3) | /', 'Demos | /demos/'], 'Demos']);
  // the page that was picked can have other pages, too
  press(addWindow()!, 'Look there');
  await until('its pages', () => offered().length === 1);
  await wait(520);
  assert.match(said(), /^This page of clan\.test is about demos, but the program finds none on it\./);
  // another address begins anew
  const input = addWindow()!.querySelector('.addsite')!.children[1];
  input.value = 'clan.test';
  input.dispatchEvent(new SmallEvent('input'));
  assert.deepEqual([listOfPages().hidden, said().startsWith('Best is the page')], [true, true]);
  press(addWindow()!, 'Add this site');
  await seen('the pages again');
  pick('This page (3)').dispatchEvent(new SmallEvent('mousedown'));
  press(addWindow()!, 'Add this site');
  await until('its tab', () => tab(w) === 'clan.test');
  assert.deepEqual([addWindow(), left()], [undefined, 0]);
});

test('a double click on "Add this site", Enter pressed twice or held down open no page of the list that has just come', async () => {
  const page = (n: number) => ({ pages: { name: 'clan.test', about: true, demos: 0, site: null, pages: [{ name: 'HLTV an', url: `https://clan.test/hltv/${n}` }], pick: 0 } });
  looks = { 'clan.test': () => page(1), 'https://clan.test/hltv/1': () => page(2), 'https://clan.test/hltv/2': () => page(3) };
  const w = program(), looked = () => contacts().filter((u) => u.includes('look')).length, enter = (repeat = false) => listOfPages().dispatchEvent(new SmallEvent('keydown', { key: 'Enter', repeat }));
  await w.browser.show();
  press(w.el, 'Add a site...');
  type('clan.test');
  await until('the pages', () => !listOfPages().hidden);
  press(addWindow()!, 'Look there');
  enter();
  await wait(200);
  press(addWindow()!, 'Look there');
  assert.equal(looked(), 1);
  await wait(340);
  for (let i = 0; i < 3; i++) enter(true);
  assert.equal(looked(), 1, 'the key is held down');
  enter();
  await until('the page that was picked', () => looked() === 2);
  press(addWindow()!, 'Cancel');
});

test('a list that goes on is suggested itself, and other pages can still be picked', async () => {
  looks = { 'clan.test': () => ({ pages: { name: 'clan.test', about: false, demos: 25, site: siteAt('clan.test'), pages: [{ name: 'Downloads', url: 'https://clan.test/downloads/' }], pick: -1 } }) };
  pages['clan.test'] = [['x-de_cbble']];
  const w = program();
  await w.browser.show();
  press(w.el, 'Add a site...');
  type('clan.test');
  await seen('the pages');
  assert.deepEqual([offered(), picked()], [['This page (25) | /', 'Downloads | /downloads/'], 'This page (25)']);
  press(addWindow()!, 'Add this site');
  await until('its tab', () => tab(w) === 'clan.test');
});

test('Cancel while the program looks at the site: nothing is added', async () => {
  let answer!: (r: object) => void;
  looks = { 'slow.test': () => new Promise((r) => { answer = r; }) };
  const w = program();
  await w.browser.show();
  press(w.el, 'Add a site...');
  type('slow.test');
  await until('the question', () => !!answer);
  press(addWindow()!, 'Cancel');
  answer({ site: { id: 'slow.test', name: 'slow.test', url: 'https://slow.test/', matches: false } });
  await wait(30);
  assert.deepEqual([addWindow(), tab(w), tabs(w), asked.filter((u) => u.startsWith('/api/sites/add'))], [undefined, PC, [PC, KZ, TEN], []]);
});

const left = () => asked.filter((u) => u === '/api/sites/leave').length;

test('"Add a site" closes with the window below it, and the site is asked no further', async () => {
  looks = { 'slow.test': () => new Promise(() => {}) };
  const w = program();
  for (const [what, times] of [['', 0], ['slow.test', 1]] as [string, number][]) {
    await w.browser.show();
    press(w.el, 'Add a site...');
    if (what) type(what);
    // (a demo was dropped on the window, for example)
    w.browser.close(true);
    assert.deepEqual([addWindow(), left(), w.browser.isOpen], [undefined, times, false]);
  }
  await w.browser.show();
  press(w.el, 'Add a site...');
  press(addWindow()!, 'Cancel');
  press(w.el, 'Add a site...');
  type('slow.test');
  press(addWindow()!, 'Cancel');
  assert.deepEqual([addWindow(), left(), w.browser.isOpen], [undefined, 2, true]);
});

test('once a site is found it is being added: there is nothing to cancel until that has ended', async () => {
  let answer!: (e: Error | null) => void;
  adding = new Promise((r) => { answer = r; });
  looks = { 'new.test': () => ({ site: { id: 'new.test', name: 'new.test', url: 'https://new.test/', matches: false } }) };
  pages['new.test'] = [['x-de_cbble']];
  const w = program(), cancel = () => buttons(addWindow()!).find((b) => b.textContent === 'Cancel')!;
  await w.browser.show();
  press(w.el, 'Add a site...');
  type('new.test');
  await until('the site to be added', () => asked.some((u) => u.startsWith('/api/sites/add')));
  page.key('Escape');
  assert.deepEqual([!!addWindow(), cancel().disabled, addWindow()!.querySelector('.vg-frame-close')!.hidden], [true, true, true]);
  // a full disk, for example
  answer(new Error('Your list of sites cannot be saved.'));
  await until('the reason', () => said() === 'Your list of sites cannot be saved.');
  assert.deepEqual([cancel().disabled, addWindow()!.querySelector('.vg-frame-close')!.hidden, tabs(w)], [false, false, [PC, KZ, TEN]]);
  adding = null;
  type('new.test');
  await until('its tab', () => tab(w) === 'new.test');
  assert.equal(left(), 0);
});

test('the keyboard is back in the window below when "Add a site" or a question closes', async () => {
  const at = () => (globalThis as unknown as { document: { activeElement: SmallElement } }).document.activeElement;
  looks = { 'new.test': () => ({ site: { id: 'new.test', name: 'new.test', url: 'https://new.test/', matches: false } }) };
  pages['new.test'] = [['x-de_cbble']];
  const w = program(), add = () => buttons(w.el).find((b) => b.textContent === 'Add a site...')!;
  await w.browser.show();
  add().focus();
  add().click();
  assert.ok(addWindow()!.contains(at()));
  press(addWindow()!, 'Cancel');
  assert.equal(at(), add());
  add().click();
  type('new.test');
  await until('its list', () => status(w) === '1 demo on new.test.');
  assert.equal(at(), shown(w).querySelector('.vg-list'));
  press(shown(w), 'Remove site');
  press(body().querySelectorAll('.vg-frame').find((f) => f.textContent.includes('Remove new.test'))!, 'Remove');
  await until('the end of the tab', () => tabs(w).length === 3);
  await wait(5);
  assert.deepEqual([tab(w), at() === shown(w).querySelector('.vg-list')], [PC, true]);
});

test('a site gets another name when a second list of it is added: in the tab, under the list and in the question', async () => {
  looks = { 'ten.test/cup': () => { sites = sites.map((s) => (s.id === TEN ? { ...s, name: 'ten.test/pug' } : s)); return { site: { id: 'ten.test/cup', name: 'ten.test/cup', url: 'https://ten.test/cup/', matches: false } }; } };
  pages['ten.test/cup'] = [['x-de_cbble']];
  const w = program();
  await onTen(w);
  press(w.el, 'Add a site...');
  type('ten.test/cup');
  await until('its tab', () => tab(w) === 'ten.test/cup');
  clickTab(w, 'ten.test/pug');
  assert.deepEqual([tabs(w), status(w)], [[PC, KZ, 'ten.test/pug', 'ten.test/cup'], '2 demos on ten.test/pug.']);
  press(shown(w), 'Remove site');
  const question = body().querySelectorAll('.vg-frame').find((f) => f.textContent.includes('Remove ten.test/pug from this window?'));
  press(question!, 'Cancel');
});

test('the address of a single demo: it is downloaded and opened, and no site is added', async () => {
  const demo = { ...file('link', 'cup-de_nuke', 0), site: 'link', map: '' };
  looks = { 'https://far.test/cup-de_nuke.dem.zip': () => ({ demo }) };
  const w = program();
  await w.browser.show();
  press(w.el, 'Add a site...');
  type('https://far.test/cup-de_nuke.dem.zip');
  await until('its line', () => inWindow(w)[0] === 'Downloading cup-de_nuke: 1.0 of 100.0 MB | Stop');
  ends(demo.id, 'D:\\demos\\cup.dem');
  await until('the demo', () => w.opened.length === 1);
  assert.deepEqual([w.opened, tabs(w)], [['D:\\demos\\cup.dem'], [PC, KZ, TEN]]);
});

test('removing a site asks first, and no other site is contacted by it', async () => {
  const w = program(), question = () => body().querySelectorAll('.vg-frame').find((f) => f.textContent.includes('Remove ten.test from this window?'));
  await onTen(w);
  press(shown(w), 'Remove site');
  press(question()!, 'Cancel');
  await wait(20);
  assert.deepEqual([tab(w), tabs(w)], [TEN, [PC, KZ, TEN]]);
  press(shown(w), 'Remove site');
  press(question()!, 'Remove');
  asked = [];
  await until('the end of the tab', () => tabs(w).length === 2);
  await wait(20);
  assert.deepEqual([tab(w), tabs(w), sites.map((s) => s.id), contacts()], [PC, [PC, KZ], ['nyc'], []]);
});

test('the list of sites that could not be read at the start is asked for when the window opens again', async () => {
  const all = sites;
  sites = [];
  saved.set('kzds.openDemoTab.used', TEN);
  const w = program();
  await w.browser.show(true);
  assert.deepEqual([tabs(w), tab(w)], [[PC], PC]);
  press(w.el, 'Cancel');
  sites = all;
  await w.browser.show();
  await until('the tabs', () => tabs(w).length === 3);
  assert.deepEqual([tab(w), saved.get('kzds.openDemoTab.used'), contacts()], [PC, TEN, []]);
  // a second window of the program has added one and removed another meanwhile
  press(w.el, 'Cancel');
  sites = [all[1], { id: 'new.test', name: 'new.test', url: 'https://new.test/', matches: false }];
  await w.browser.show();
  await until('the other tabs', () => tabs(w).includes('new.test'));
  assert.deepEqual([tabs(w), contacts()], [[PC, TEN, 'new.test'], []]);
  // a server that does not answer takes none of them away
  const real = globalThis.fetch;
  globalThis.fetch = (async (url: string) => (url === '/api/sites' ? new Response('{"error":"busy"}', { status: 500 }) : real(url))) as typeof fetch;
  try { press(w.el, 'Cancel'); await w.browser.show(); await wait(20); } finally { globalThis.fetch = real; }
  assert.deepEqual(tabs(w), [PC, TEN, 'new.test']);
});

test('no demo opens after the window was closed while the program looked for its file', async () => {
  let go: (() => void) | null = null, hold = false;
  local = { [`https://${TEN}/b-de_train`]: 'D:\\demos\\b.dem' };
  const w = program([], () => (hold ? new Promise<void>((r) => { go = r; }) : Promise.resolve()));
  await onTen(w);
  shown(w).querySelectorAll('.vg-list-row')[0].dispatchEvent(new SmallEvent('mousedown'));
  hold = true;
  press(w.el, 'Open');
  await until('the search', () => !!go);
  press(w.el, 'Cancel');
  go!();
  await wait(20);
  assert.deepEqual([w.opened, w.closed], [[], [false]]);
});

test('a list that was read to its end stays complete, however often the window is opened', async () => {
  pages[TEN] = [['a-de_nuke'], ['b-de_train']];
  const w = program(), real = globalThis.fetch;
  await onTen(w);
  // (after a while the server offers the last page once more: a thread has its new demos there)
  let last = false;
  globalThis.fetch = (async (url: string) => {
    if (!url.startsWith('/api/sites/demos')) return real(url);
    const { demos } = await (await real(`/api/sites/demos?site=${TEN}`)).json() as { demos: SiteDemo[] };
    last = !last;
    return new Response(JSON.stringify({ demos, more: last }));
  }) as typeof fetch;
  try {
    for (let i = 0; i < 14; i++) {
      press(w.el, 'Cancel');
      await w.browser.show();
      await until('the end of the list', () => /on ten\.test/.test(status(w)));
      assert.deepEqual([status(w), buttons(shown(w)).map((b) => b.textContent)], ['2 demos on ten.test.', ['Remove site']], `opening ${i + 2}`);
    }
  } finally { globalThis.fetch = real; }
});

test('a new demo that took the name of an old one: only it is "On this PC", in every tab', async () => {
  const path = 'D:\\demos\\hltv.dem';
  sites = [...sites, { id: 'other.test', name: 'other.test', url: 'https://other.test/', matches: false }];
  pages['other.test'] = [['c-de_aztec']];
  local = { [`https://${TEN}/a-de_nuke`]: path, 'https://other.test/c-de_aztec': path.toUpperCase() };
  const w = program(), states = () => shown(w).querySelectorAll('.vg-list-row').map((r) => r.children[4].textContent);
  await w.browser.show();
  clickTab(w, 'other.test');
  await until('its list', () => rows(w).length === 1);
  clickTab(w, TEN);
  await until('the list', () => rows(w).length === 2);
  assert.deepEqual(states(), ['', 'On this PC']);
  shown(w).querySelectorAll('.vg-list-row')[0].dispatchEvent(new SmallEvent('mousedown'));
  press(w.el, 'Download and open');
  await until('its line', () => inWindow(w).some((l) => l.includes('of 100.0 MB')));
  // (the window is closed, so that no list is read again)
  w.browser.close();
  ends(`https://${TEN}/b-de_train`, path);
  await until('the demo', () => inMain(w)[0]?.startsWith('b-de_train is downloaded.'));
  assert.deepEqual(states(), ['On this PC', '']);
  clickTab(w, 'other.test');
  assert.deepEqual(states(), ['']);
  // also when it is the second one of a zip
  const v = program();
  local = { [`https://${TEN}/a-de_nuke`]: 'D:\\demos\\map2.dem' };
  await onTen(v);
  shown(v).querySelectorAll('.vg-list-row')[0].dispatchEvent(new SmallEvent('mousedown'));
  press(v.el, 'Download and open');
  await until('its line', () => inWindow(v).some((l) => l.includes('of 100.0 MB')));
  v.browser.close();
  ends(`https://${TEN}/b-de_train`, 'D:\\demos\\map1.dem', 1, ['D:\\demos\\map1.dem', 'D:\\demos\\map2.dem']);
  await until('the demo', () => inMain(v)[0]?.startsWith('b-de_train is downloaded.'));
  assert.deepEqual(shown(v).querySelectorAll('.vg-list-row').map((r) => r.children[4].textContent), ['On this PC', '']);
});

test('a site of matches whose page says less than it did: what is there is shown, and nothing else', async () => {
  const w = program(), real = globalThis.fetch;
  globalThis.fetch = (async (url: string) => (url.startsWith('/api/sites/demos') ? new Response(JSON.stringify({ demos: [{ ...match(11), match: undefined }], more: false })) : real(url))) as typeof fetch;
  try { await w.browser.show(); clickTab(w, KZ); await until('the row', () => rows(w).length === 1); } finally { globalThis.fetch = real; }
  assert.deepEqual(shown(w).querySelectorAll('.vg-list-row')[0].children.map((c) => c.textContent), ['', '2026-12-05 23:46', 'de_dust2', '', '', '']);
});

test('a file with several demos opens none by itself: they are shown in the list of this PC', async () => {
  const entry = (n: number): DemoEntry => ({ name: `map${n}.dem`, path: `D:\\demos\\map${n}.dem`, size: 5, mtime: n, map: 'de_nuke' });
  const pc: DemoEntry[] = [entry(1)], w = program(pc);
  await onTen(w);
  shown(w).querySelectorAll('.vg-list-row')[0].dispatchEvent(new SmallEvent('mousedown'));
  press(w.el, 'Download and open');
  await until('its line', () => inWindow(w).length === 1);
  pc.push(entry(2), entry(3));
  ends(`https://${TEN}/b-de_train`, 'D:\\demos\\map2.dem', 1);
  await until('the list of this PC', () => tab(w) === PC);
  await wait(20);
  assert.deepEqual([w.opened, inWindow(w), rows(w), status(w)], [[], [], ['map3', 'map2', 'map1'], 'b-de_train had 2 demos in it. One of them is marked, the others are in this list too.']);
  assert.equal(shown(w).querySelectorAll('.vg-list-row').find((r) => r.classList.contains('is-selected'))!.children[0].textContent, 'map2');
});

// ------------------------------------------------------------------ "Which download is it?"

const pageBody = () => (globalThis as unknown as { document: { body: SmallElement } }).document.body;
const asking = () => pageBody().querySelectorAll('.vg-frame').find((f) => f.querySelectorAll('.whichdemo').length);
/** The page about a match has several downloads: the job ends with a question. */
const asks = (id: number, likely = true, names = ['Rapid vs Nexus: HLTV', 'Rapid vs Nexus: POV']) => { jobs[id] = { ...jobs[id], state: 'asks', likely, choices: names.map((name, i) => ({ name, map: '', date: '', size: i ? 0 : 45 * MB })) }; };
const saidThere = () => { const f = asking()!; return [f.querySelectorAll('.whichdemo-text')[0].textContent, ...f.querySelectorAll('.vg-list-row').map((r) => (r.classList.contains('is-selected') ? '* ' : '') + r.children.map((c) => c.textContent).filter(Boolean).join(' | '))]; };
const answers = () => asked.filter((u) => u.includes('/download') && u.includes('choice='));

test('the program cannot tell which download it is: the person picks one, and only that is fetched and opened', async () => {
  const w = program();
  await onKz(w);
  await start(w, 11);
  asks(11);
  await until('the question', () => !!asking());
  assert.deepEqual(saidThere(), ['The page about match #11 (de_dust2) has 2 downloads, and the program cannot tell which one is this demo. The likeliest is marked.', '* Rapid vs Nexus: HLTV | 45.0 MB', 'Rapid vs Nexus: POV']);
  assert.deepEqual([w.opened, answers(), inWindow(w)], [[], [], []]);
  // the second click of the double click that began the download, or an Enter pressed twice, picks nothing
  const list = asking()!.querySelectorAll('.vg-list')[0], [first, second] = asking()!.querySelectorAll('.vg-list-row');
  twice(first);
  list.dispatchEvent(new SmallEvent('keydown', { key: 'Enter' }));
  press(asking()!, 'Download and open');
  assert.deepEqual([!!asking(), answers()], [true, []]);
  await wait(540);
  secondClick(second);
  assert.deepEqual(answers(), [], 'a click that began somewhere else');
  twice(second);
  await until('its line', () => inWindow(w).some((l) => l.includes('of 100.0 MB')));
  assert.deepEqual([asking(), answers()], [undefined, ['/api/sites/download?site=nyc&demo=11&job=11&choice=1']]);
  ends(11);
  await until('the demo', () => w.opened.length === 1);
  assert.deepEqual([w.opened, w.browser.isOpen, inMain(w)], [[fileOf(11)], false, []]);
  // the row is not tied to what was picked: it can be asked about once more
  await w.browser.show();
  await until('the matches', () => !!row(w, 11));
  assert.equal(row(w, 11).children.at(-1)!.textContent, '');
  await start(w, 11);
  asks(11);
  await until('the question', () => !!asking());
  press(asking()!, 'Cancel');
});

test('nothing speaks for any of the downloads: none is marked, and "Cancel", Escape or the close box end it', async () => {
  const w = program();
  await onKz(w);
  const ends_ = [() => press(asking()!, 'Cancel'), () => page.key('Escape'), () => asking()!.querySelectorAll('.vg-frame-close')[0].click()];
  for (const [i, end] of ends_.entries()) {
    await start(w, 11);
    asks(11, false, i ? ['Kings vs Orbit'] : ['Kings vs Orbit', 'Titans vs 4Fun']);
    await until('the question', () => !!asking());
    assert.deepEqual(saidThere(), i ? ['The page about match #11 (de_dust2) has one download, but it seems to be something else.', 'Kings vs Orbit | 45.0 MB'] : ['The page about match #11 (de_dust2) has 2 downloads, but none of them seems to be this demo. If one is, pick it.', 'Kings vs Orbit | 45.0 MB', 'Titans vs 4Fun']);
    const open = buttons(asking()!).find((b) => b.textContent === 'Download and open') as SmallElement & { disabled: boolean };
    assert.equal(open.disabled, true);
    asking()!.querySelectorAll('.vg-list')[0].dispatchEvent(new SmallEvent('keydown', { key: 'ArrowDown' }));
    assert.deepEqual([open.disabled, saidThere()[1]], [false, '* Kings vs Orbit | 45.0 MB']);
    end();
    await wait(20);
    assert.deepEqual([asking(), w.browser.isOpen, inWindow(w), answers(), w.opened], [undefined, true, [], [], []]);
  }
});

test('the window was closed before the question came: it waits as a line, and "Choose..." brings both back', async () => {
  const w = program();
  await onKz(w);
  await start(w, 11);
  press(w.el, 'Cancel');
  asks(11);
  await until('the line', () => inMain(w)[0]?.includes('cannot tell'));
  assert.deepEqual([asking(), inMain(w)], [undefined, ['Match #11 (de_dust2): the program cannot tell which download on its page it is. | Choose... | x']]);
  press(w.main.el as unknown as SmallElement, 'Choose...');
  await until('the question', () => !!asking());
  assert.deepEqual([w.browser.isOpen, inWindow(w), inMain(w)], [true, [], []]);
  await wait(540);
  asking()!.querySelectorAll('.vg-list')[0].dispatchEvent(new SmallEvent('keydown', { key: 'Enter' }));
  await until('its line', () => inWindow(w).some((l) => l.includes('of 100.0 MB')));
  assert.deepEqual(answers(), ['/api/sites/download?site=nyc&demo=11&job=11&choice=0']);
  ends(11);
  await until('the demo', () => w.opened.length === 1);
  assert.deepEqual([w.opened, inMain(w)], [[fileOf(11)], []]);
});

test('two questions come one after the other, and one that lost its window is still there as a line', async () => {
  const w = program();
  await onKz(w);
  await start(w, 11);
  await start(w, 12);
  asks(11);
  asks(12);
  await until('the question', () => !!asking() && inWindow(w).length === 1);
  await wait(300);
  const first = saidThere()[0].includes('#11') ? 11 : 12, second = 23 - first;
  assert.deepEqual([pageBody().querySelectorAll('.whichdemo').length, inWindow(w).length, inWindow(w)[0].includes(`#${second} `), inWindow(w)[0].endsWith('| Choose... | x')], [1, 1, true, true]);
  // another demo opens meanwhile (one was dropped on the window)
  w.browser.close(true);
  await wait(20);
  assert.deepEqual([asking(), inMain(w).length, inMain(w).every((l) => l.endsWith('| Choose... | x')), answers()], [undefined, 2, true, []]);
});

test('Stop pressed in the moment in which the question comes: nothing is asked', async () => {
  const w = program();
  await onKz(w);
  await start(w, 11);
  asks(11);
  press(w.el, 'Stop');
  await until('the end', () => !inWindow(w).length);
  await wait(50);
  assert.deepEqual([asking(), status(w), w.opened], [undefined, 'Match #11 (de_dust2): download stopped.', []]);
});
