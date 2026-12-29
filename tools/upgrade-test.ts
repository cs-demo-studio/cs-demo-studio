// Upgrades a real older version of the program to this one and looks whether everything a person had is
// still there: settings, clips, the movie with every kind of edit, the render queue. It drives the real
// programs with a made-up demo and needs no game.
//
//   node tools/upgrade-test.ts --old "<3.1.0 portable>\Kill-Zone Demo Studio.exe" --new "release\win-unpacked\CS Demo Studio.exe"
//     Both run hidden, one after the other, on one throwaway data folder. Nothing on the PC changes.
//
//   node tools/upgrade-test.ts --install --old <setup of the old version>.exe --new <setup>.exe
//     Installs the old version, lets its own updater fetch and install the new one (from a server on
//     this PC instead of GitHub), and looks at the files, the shortcuts and the list of programs too.
//     It installs and removes the program, so it only runs on GitHub's machines (.github/workflows/ci.yml).
import assert from 'node:assert/strict';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { createReadStream, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { APP_NAME, OLD_APP_NAME } from '../src/core/product.ts';
import { makeDemo } from '../test/made-up-demo.ts';
import { tidy } from '../test/tidy.ts';

const PORT = 9407;
const PAGE = 'http://kzds.localhost/';
const DEMO = 'upgrade';
const sleep = (ms: number) => new Promise<void>((r) => { setTimeout(r, ms); });

async function until<T>(what: string, seconds: number, find: () => T | Promise<T>): Promise<NonNullable<T>> {
  for (const end = Date.now() + seconds * 1000; ; await sleep(200)) {
    const found = await Promise.resolve().then(find).catch(() => null);
    if (found) return found;
    if (Date.now() > end) throw new Error(`${what} did not come within ${seconds} seconds`);
  }
}

// ------------------------------------------------------------------ driving a program

/** One page of a running program, over the DevTools protocol. */
class Page {
  private socket: WebSocket;
  private asked = new Map<number, (answer: { error?: unknown; result: any }) => void>();
  private last = 0;
  private constructor(socket: WebSocket) {
    this.socket = socket;
    socket.onmessage = (m) => {
      const d = JSON.parse(String(m.data));
      this.asked.get(d.id)?.(d);
      this.asked.delete(d.id);
    };
  }

  /** The page whose address contains `address`. */
  static async find(address: string, seconds: number): Promise<Page> {
    const target = await until(`the page ${address}`, seconds, async () => {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json() as { type: string; url: string; webSocketDebuggerUrl: string }[];
      return list.find((t) => t.type === 'page' && t.url.includes(address));
    });
    const socket = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise<void>((ok, bad) => { socket.onopen = () => ok(); socket.onerror = () => bad(new Error('no connection to the page')); });
    return new Page(socket);
  }

  private send(method: string, params: object): Promise<any> {
    return new Promise((ok, bad) => {
      const id = ++this.last;
      const limit = setTimeout(() => { this.asked.delete(id); bad(new Error(`the page did not answer: ${method}`)); }, 60_000);
      this.asked.set(id, (d) => { clearTimeout(limit); if (d.error) bad(new Error(JSON.stringify(d.error))); else ok(d.result); });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }

  async run<T>(expression: string): Promise<T> {
    const r = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value as T;
  }

  /** Runs a function of this file in the page. */
  call<A extends unknown[], T>(fn: (...a: A) => T | Promise<T>, ...a: A): Promise<T> {
    return this.run(`(${fn.toString()})(...${JSON.stringify(a)})`);
  }

  leave(): void { this.socket.close(); }
}

/** The environment without what the shell of this test adds. PowerShell 7 hands its module folders on, and
 *  with them the installer's own calls of Windows PowerShell fail, so it would go another way than at home. */
function asOnAnyPC(): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(process.env).filter(([k]) => k.toLowerCase() !== 'psmodulepath'));
}

/** Starts a program. `data`: hidden, with this data folder. Without it: as a person starts it. */
function startProgram(exe: string, env: Record<string, string>, data?: string): ChildProcess {
  const all: NodeJS.ProcessEnv = { ...asOnAnyPC(), ...env, ...(data ? { KZDS_SMOKE: 'hold', KZDS_SMOKE_DIR: data } : {}) };
  delete all.ELECTRON_RUN_AS_NODE;
  return spawn(exe, [`--remote-debugging-port=${PORT}`], { env: all, stdio: 'ignore', windowsHide: !!data });
}

const ended = (p: ChildProcess): Promise<void> => new Promise((r) => { if (p.exitCode !== null || p.signalCode !== null) r(); else p.once('exit', () => r()); });

/** Closes the window as a person does and waits for the end of the program. */
/** `last`: what is still done in the page in the very moment before. */
async function closeProgram(p: ChildProcess, page: Page, last = ''): Promise<void> {
  void page.run(`${last}window.close()`).catch(() => { /* gone with its answer */ });
  const ok = await Promise.race([ended(p).then(() => true), sleep(30_000).then(() => false)]);
  page.leave();
  if (!ok) { p.kill(); throw new Error('the program did not end within 30 seconds after its window was closed'); }
}

/** A window that nobody sees is hardly ever asked for a picture, so the page asks itself. */
const askForPictures = () => { window.requestAnimationFrame = (draw) => window.setTimeout(() => draw(performance.now()), 33); };

/** In the page: opens the demo from the list "On this PC", as a person does it. */
async function openFromList(name: string): Promise<string> {
  const wait = (ms: number) => new Promise((r) => { setTimeout(r, ms); });
  const all = (what: string, within: ParentNode = document) => [...within.querySelectorAll<HTMLElement>(what)];
  const studio = () => (window as any).studio, project = () => (window as any).studioProject;
  for (let i = 0; i < 300 && !document.querySelector('.demobrowser-body'); i++) {
    if (i === 60) all('button').find((b) => b.textContent === 'Open Demo...')?.click();
    await wait(100);
  }
  const list = document.querySelector<HTMLElement>('.demobrowser-body');
  if (!list) return 'the Open Demo window did not come';
  all('.vg-tab', list).find((t) => t.textContent === 'On this PC')?.click();
  let row: HTMLElement | undefined;
  for (let i = 0; i < 100 && !row; i++) {
    await wait(100);
    row = all('.vg-list-row', list).find((r) => r.offsetParent && r.firstElementChild?.textContent === name);
  }
  if (!row) return `the demo is not in the list: ${list.innerText.slice(0, 300)}`;
  for (const type of ['mousedown', 'mouseup', 'click', 'dblclick']) row.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true }));
  for (let i = 0; i < 600; i++) {
    await wait(100);
    if (studio()?.timeline?.info.fileName === `${name}.dem` && project()?.ready && !/Loading /.test(document.body.innerText)) { await wait(300); return ''; }
  }
  return `the demo did not open: ${document.body.innerText.slice(0, 300)}`;
}

/** In the page of the old version: what a person does over some evenings, one of each kind. */
async function workWithTheOldOne(demoFolder: string): Promise<string[]> {
  const app = (window as any).studio, P = (window as any).studioProject, queue = (window as any).studioQueue;
  const wait = (ms: number) => new Promise((r) => { setTimeout(r, ms); });
  const done: string[] = [];
  const did = (what: string, ok: unknown) => { done.push(ok ? what : `NOT ${what}`); };
  // settings of the program and of the view
  const saved = await fetch('/api/config', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ demoDirs: [demoFolder], fetchServerFiles: false }) });
  did('settings', saved.ok);
  app.set({ showRadar: false, showScoreboard: true });

  // the Clips screen: a clip trimmed, two of one's own, one thrown away
  const [first, second] = P.all();
  P.trimClip(first, first.start + 0.8, first.end - 0.4); P.commit();
  const own = P.addManual(20, 26), bad = P.addManual(30, 33);
  P.discard(bad.id);
  for (const h of [second, first, own]) P.keep(h.id, true);
  did('three clips in the movie', P.items().length === 3);

  // the Edit screen
  app.set({ screen: 'edit' }); app.pause(); await wait(500);
  const pick = (i: number) => { P.range = { a: null, b: null }; P.sel = { kind: 'item', id: P.items()[i].id }; };
  /** Puts the playhead into a clip. A PC without a graphics card takes its time to get there. */
  const at = async (i: number, seconds: number) => {
    const it = P.items()[i];
    for (let n = 0; n < 60; n++) {
      if (n % 20 === 0) P.seekItem(it.id, it.start + seconds);
      await wait(200);
      const now = P.itemAt(P.outTime());
      if (now?.item.id === it.id && Math.abs(now.demo - it.start - seconds) < 0.1) return;
    }
  };
  for (const type of ['xray', 'hud', 'blur', 'fov', 'focus', 'camera']) { pick(0); did(`effect ${type}`, P.addEffect(type)); }
  await at(1, 1);
  for (const kind of ['orbit', 'follow', 'push', 'victim']) { did(`camera move ${kind}`, P.addMove(kind)); await at(1, 1); }
  await at(2, 3);
  did('split', P.splitAtPlayhead()); await wait(200);
  P.setTransition(P.items()[1].id, 'fade'); P.setTransition(P.items()[2].id, 'whip');
  pick(3); did('slow motion', P.slowDown());
  did('speed point', P.addSpeedPointAt(P.items()[1].id, P.items()[1].start + 2));
  await at(1, 1.5); did('marker', P.addMarkerAtPlayhead());
  P.moveItem(P.items()[3].id, 1);
  P.setOutput({ width: 1280, height: 720 });
  did('queue', queue.addTarget());
  // an edited clip that is taken off the movie again: its edit waits with it
  P.keep(second.id, false);
  did('a waiting edit', P.demo.drafts[second.id]);
  await wait(1000);
  await P.flush();
  return done;
}

/** In the page: everything a person has, in the same shape for both versions. */
async function whatIsThere(): Promise<Record<string, unknown>> {
  const app = (window as any).studio, P = (window as any).studioProject, queue = (window as any).studioQueue;
  const r3 = (x: number) => Math.round(x * 1000) / 1000;
  const d = P.demo;
  for (let i = 0; i < 50 && !queue.entries?.length; i++) await new Promise((r) => { setTimeout(r, 100); });
  return JSON.parse(JSON.stringify({
    settings: await (await fetch('/api/config')).json(),
    view: { radar: app.state.showRadar, scoreboard: app.state.showScoreboard, output: P.output },
    clips: d.all.map((h: any) => ({ id: h.id, kind: h.kind, badges: h.badges, slot: h.slot, kills: h.kills.length, start: r3(h.start), end: r3(h.end), autoStart: r3(h.autoStart), autoEnd: r3(h.autoEnd) })),
    thrownAway: [...d.discarded].sort(),
    movie: d.movie.items.map((i: any) => ({ ...i, start: r3(i.start), end: r3(i.end) })),
    markers: d.movie.markers,
    waiting: Object.fromEntries(Object.entries<any[]>(d.drafts).map(([id, list]) => [id, list.map((x) => ({ start: r3(x.start), end: r3(x.end), effects: x.effects, speed: x.speed }))])),
    queue: queue.entries.map((e: any) => ({ id: e.id, name: e.name, format: e.format, demoPath: e.demoPath, demoName: e.demoName, job: e.job, state: e.state })),
  }));
}

/** Opens the demo in a program that has started and says what is there. */
async function look(page: Page): Promise<Record<string, any>> {
  await until('the program', 60, () => page.run('!!(window.studio && window.studioProject && window.studioQueue)'));
  await page.call(askForPictures);
  const problem = await page.call(openFromList, DEMO);
  if (problem) throw new Error(problem);
  return page.call(whatIsThere);
}

/** What may differ between the versions: folders the new one names itself, lines it adds to the settings, and since
 *  3.3 how much time a found clip has around its kills, as long as nobody has done anything with it. Since 3.5 there
 *  is a clip for every whole round as well. */
function sameWork(now: Record<string, any>, before: Record<string, any>, who: string): void {
  const { settings: a, ...restNow } = withoutFoundRanges(now), { settings: b, ...restBefore } = withoutFoundRanges(before);
  for (const k of ['gameDir', 'demoDirs', 'outputDir', 'downloadDir', 'fetchServerFiles']) assert.deepEqual(a[k], b[k], `${who}: the setting ${k}`);
  assert.deepEqual(restNow, restBefore, `${who}: the clips, the movie and the queue`);
}

function withoutFoundRanges(all: Record<string, any>): Record<string, any> {
  const used = new Set([...all.movie.map((it: any) => it.clipId), ...Object.keys(all.waiting)]);
  return {
    ...all, clips: all.clips.filter((h: any) => h.kind !== 'round').map((h: any) => {
      const { autoStart, autoEnd, start, end, ...c } = h;
      return h.kind === 'manual' ? h : used.has(h.id) || start !== autoStart || end !== autoEnd ? { ...c, start, end } : c;
    }),
  };
}

/** A folder with a made-up game (enough for the settings) and the made-up demo. */
function prepare(run: string, demos: string): Record<string, string> {
  mkdirSync(path.join(run, 'game', 'cstrike', 'maps'), { recursive: true });
  mkdirSync(path.join(run, 'my demos'), { recursive: true });
  mkdirSync(demos, { recursive: true });
  writeFileSync(path.join(demos, `${DEMO}.dem`), makeDemo().bytes);
  return { CS16_DIR: path.join(run, 'game'), KZDS_KZ_OFFLINE: '1' };
}

const step = (text: string) => console.log(text);
/** Deletes the folder of a run. What the run said counts, also when something still holds a file in there. */
const putAway = (run: string) => tidy(run).catch((err: Error) => step(`The folder ${run} stays there: ${err.message}`));

// ------------------------------------------------------------------ both programs hidden, one data folder

async function onOneFolder(old: string, now: string): Promise<void> {
  const run = mkdtempSync(path.join(os.tmpdir(), 'kzds-upgrade-'));
  const running: ChildProcess[] = [];
  try {
    const data = path.join(run, 'data'), downloads = path.join(run, 'downloads'), videos = path.join(run, 'videos');
    const env = { ...prepare(run, path.join(downloads, OLD_APP_NAME)), KZDS_DOWNLOADS_DIR: downloads, KZDS_VIDEOS_DIR: videos };
    mkdirSync(path.join(videos, OLD_APP_NAME), { recursive: true });
    // another demo, which the new version only opens before the old one goes on with it
    const OTHER = 'another';
    writeFileSync(path.join(downloads, OLD_APP_NAME, `${OTHER}.dem`), makeDemo({ seconds: 90, rounds: 3, kills: [
      { time: 9, killer: 2, victim: 7, headshot: true }, { time: 12, killer: 2, victim: 8 }, { time: 40, killer: 6, victim: 1, headshot: true }, { time: 70, killer: 3, victim: 9, headshot: true },
    ] }).bytes);
    const session = async <T>(exe: string, work: (page: Page) => Promise<T>, last?: string): Promise<T> => {
      const p = startProgram(exe, env, data);
      running.push(p);
      const page = await Page.find(PAGE, 60);
      const r = await work(page);
      await closeProgram(p, page, last);
      return r;
    };
    /** The clips in the movie of the open demo. */
    const movie = (page: Page): Promise<string[]> => page.run('studioProject.items().map((it) => it.clipId)');
    /** Opens the other demo after the first one and does something with it. */
    const withOther = async (page: Page, work = ''): Promise<string[]> => {
      await page.run(`[...document.querySelectorAll('button')].find((b) => b.textContent === 'Open Demo...').click()`);
      const problem = await page.call(openFromList, OTHER);
      if (problem) throw new Error(problem);
      if (work) await page.run(work);
      return movie(page);
    };
    /** A clip more, and the first one off the movie. */
    const goOn = (from: number): string => `(() => { const P = studioProject, h = P.addManual(${from}, ${from + 4}); P.keep(h.id, true); P.removeItem(P.items()[0].id); return P.flush(); })()`;

    let otherBefore: string[] = [];
    const before = await session(old, async (page) => {
      await look(page);
      const done = await page.call(workWithTheOldOne, path.join(run, 'my demos'));
      step(`old version: ${done.join(', ')}`);
      assert.deepEqual(done.filter((d) => d.startsWith('NOT ')), [], 'the old version could not do all of it');
      const there = await page.call(whatIsThere);
      otherBefore = await withOther(page, '(() => { const P = studioProject; for (const h of P.all().slice(0, 2)) P.keep(h.id, true); return P.flush(); })()');
      return there;
    });
    assert.ok((before.movie as unknown[]).length === 3 && (before.queue as unknown[]).length === 1, 'the old version has a movie and a queue');
    assert.equal(otherBefore.length, 2);

    const changed = await session(now, async (page) => {
      sameWork(await look(page), before, 'new version, first start');
      step('new version: everything is there');
      // and it goes on working with it
      await page.run(goOn(40));
      const there = await page.call(whatIsThere);
      assert.deepEqual(await withOther(page), otherBefore, 'new version: the other demo');
      return there;
    });
    assert.notDeepEqual(changed.movie, before.movie);
    // the last change, an undo, comes right before the window is closed: only the closing itself saves it
    await session(now, async (page) => {
      sameWork(await look(page), changed, 'new version, second start');
      await page.run('(() => { const P = studioProject; P.keep(P.items()[0].clipId, false); P.commit(); return P.flush(); })()');
    }, 'studioProject.undo(); ');
    step('new version: its own changes are there after another start');
    assert.ok(readdirSync(path.join(data, 'edits')).some((f) => f.endsWith('.json')), 'the edits are in files');

    // somebody goes back: the old version finds what it left, untouched, and he works on there
    const [there, otherThere] = await session(old, async (page) => {
      sameWork(await look(page), before, 'old version again');
      step('old version again: everything is as it left it');
      await page.run(goOn(50));
      return [await movie(page), await withOther(page, goOn(60))];
    });
    // and comes again: on the first demo there is work of both, on the other one only of the old version
    await session(now, async (page) => {
      sameWork(await look(page), changed, 'new version again');
      const said = await page.run<string>(`document.querySelector('.hl-tools').innerText`);
      assert.match(said, /There are more edits of this demo.*Earlier versions/s, 'the Clips panel says so');
      const older = await page.run<string[][]>(`(async () => {
        const P = studioProject, { list } = await P.olderVersions(), one = (name) => fetch('/api/edits/older?' + new URLSearchParams({ key: P.demo.key, name })).then((r) => r.json());
        return Promise.all(list.map(async (v) => (await one(v.name)).movie.items.map((it) => it.clipId)));
      })()`);
      assert.ok(older.some((m) => JSON.stringify(m) === JSON.stringify(there)), `the work of the old version is among the earlier ones: ${JSON.stringify({ there, older })}`);
      assert.deepEqual(await withOther(page), otherThere, 'new version again: the newer work on the other demo is on the screen');
      assert.notDeepEqual(otherThere, otherBefore);
    });
    step('new version again: the change from right before it was closed is there; it tells of the work that was done in the old one, and shows it where it did nothing itself');
  } finally {
    for (const p of running) if (p.exitCode === null) p.kill();
    await sleep(500);
    await putAway(run);
  }
}

// ------------------------------------------------------------------ installed, with the real updater

const powershell = (script: string): string => execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', env: asOnAnyPC() }).trim();

interface Installed {
  programs: { DisplayName: string; DisplayVersion: string; Publisher: string }[];
  links: { place: string; name: string; target: string }[];
}

/** What Windows knows of the program: the list of programs, and the shortcuts. */
function installed(): Installed {
  const list = (script: string) => { const v = JSON.parse(powershell(`${script}; if ($found) { ConvertTo-Json @($found) } else { '[]' }`)); return Array.isArray(v) ? v : [v]; };
  return {
    programs: list(`$found = Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*' | Where-Object { $_.DisplayName -like '*Demo Studio*' } | Select-Object DisplayName, DisplayVersion, Publisher`),
    links: list(`$shell = New-Object -ComObject WScript.Shell; $found = foreach ($place in 'Desktop', 'Programs') { Get-ChildItem -LiteralPath ([Environment]::GetFolderPath($place)) -Filter '*Demo Studio*.lnk' -Recurse | ForEach-Object { [pscustomobject]@{ place = $place; name = $_.BaseName; target = $shell.CreateShortcut($_.FullName).TargetPath } } }`),
  };
}

/** The files of a release on a server of this PC, for the updater of the old version. */
async function releaseServer(folder: string, setup: string): Promise<{ url: string; close(): void }> {
  const may = ['latest.yml', path.basename(setup), `${path.basename(setup)}.blockmap`];
  const srv = http.createServer((req, res) => {
    const name = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname.slice(1));
    const file = path.join(folder, name);
    if (!may.includes(name) || !existsSync(file)) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'Content-Length': statSync(file).size });
    createReadStream(file).pipe(res);
  });
  await new Promise<void>((r) => { srv.listen(0, '127.0.0.1', r); });
  return { url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}/`, close: () => { srv.close(); srv.closeAllConnections(); } };
}

const isRunning = (exe: string): boolean => powershell(`@(Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -eq '${exe.replaceAll("'", "''")}' }).Count`) !== '0';

/** The window a person sees of a program: its title and width, or null while there is none. */
function windowOf(exe: string): { title: string; width: number } | null {
  const text = powershell(`Add-Type -Namespace Seen -Name Win -MemberDefinition '[DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h); [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r); public struct RECT { public int Left, Top, Right, Bottom; }';
    $p = Get-Process | Where-Object { $_.Path -eq '${exe.replaceAll("'", "''")}' -and $_.MainWindowHandle -ne 0 } | Select-Object -First 1;
    if ($p -and [Seen.Win]::IsWindowVisible($p.MainWindowHandle)) { $r = New-Object Seen.Win+RECT; [void][Seen.Win]::GetWindowRect($p.MainWindowHandle, [ref]$r); ConvertTo-Json @{ title = $p.MainWindowTitle; width = $r.Right - $r.Left } } else { 'null' }`);
  return JSON.parse(text);
}

/** Waits until the window of the program is on the screen. (The start screen comes first, and is small.) */
async function seen(exe: string): Promise<void> {
  const w = await until('the window of the new version', 90, () => { const x = windowOf(exe); return x && x.width > 600 ? x : null; });
  assert.ok(w.title.endsWith(APP_NAME), `the window is called "${w.title}"`);
}

/** Asks a program we did not start ourselves to close its window, until it is gone. */
async function closeByName(exe: string): Promise<void> {
  for (let i = 0; i < 20 && isRunning(exe); i++) {
    try { execFileSync('taskkill', ['/IM', path.basename(exe)], { stdio: 'ignore' }); } catch { /* some of its processes have no window */ }
    await sleep(3000);
  }
  assert.ok(!isRunning(exe), `${path.basename(exe)} did not close`);
}

async function withInstallers(oldSetup: string, newSetup: string): Promise<void> {
  if (process.env.GITHUB_ACTIONS !== 'true') throw new Error('--install installs and removes the program with its shortcuts, so it only runs on GitHub. Without --install both versions run hidden on a folder of their own.');
  const version = JSON.parse(readFileSync(path.join(import.meta.dirname, '..', 'package.json'), 'utf8')).version as string;
  const folder = path.join(process.env.LOCALAPPDATA!, 'Programs', 'killzone-demo-studio');
  const oldExe = path.join(folder, `${OLD_APP_NAME}.exe`), newExe = path.join(folder, `${APP_NAME}.exe`);
  const oldData = path.join(process.env.APPDATA!, OLD_APP_NAME);
  const run = mkdtempSync(path.join(os.tmpdir(), 'kzds-upgrade-'));
  const env = prepare(run, path.join(os.homedir(), 'Downloads', OLD_APP_NAME));

  execFileSync(oldSetup, ['/S'], { env: asOnAnyPC() });
  const first = installed();
  assert.deepEqual(first.programs.map((p) => p.DisplayName), [OLD_APP_NAME]);
  assert.deepEqual(first.links.map((l) => [l.place, l.name, l.target]), [['Desktop', OLD_APP_NAME, oldExe], ['Programs', OLD_APP_NAME, oldExe]]);
  step(`installed ${OLD_APP_NAME} ${first.programs[0].DisplayVersion}`);
  // a shortcut of one's own, and a pin on the taskbar (which is a shortcut in this folder)
  const pins = path.join(process.env.APPDATA!, 'Microsoft', 'Internet Explorer', 'Quick Launch', 'User Pinned', 'TaskBar');
  mkdirSync(pins, { recursive: true });
  const own = [path.join(run, 'demos.lnk'), path.join(pins, `${OLD_APP_NAME}.lnk`)];
  for (const f of own) powershell(`$l = (New-Object -ComObject WScript.Shell).CreateShortcut('${f}'); $l.TargetPath = '${oldExe}'; $l.Save()`);

  // some work, in the very folder an ordinary start uses
  let p = startProgram(oldExe, env, oldData);
  let page = await Page.find(PAGE, 90);
  await look(page);
  const done = await page.call(workWithTheOldOne, path.join(run, 'my demos'));
  assert.deepEqual(done.filter((d) => d.startsWith('NOT ')), [], 'the old version could not do all of it');
  const before = await page.call(whatIsThere);
  await closeProgram(p, page);
  step(`old version: ${done.join(', ')}`);

  // its own updater, which reads a server of this PC instead of GitHub
  const server = await releaseServer(path.dirname(newSetup), newSetup);
  writeFileSync(path.join(folder, 'resources', 'app-update.yml'), `provider: generic\nurl: ${server.url}\nupdaterCacheDirName: killzone-demo-studio-updater\n`);
  p = startProgram(oldExe, env);
  page = await Page.find('splash/index.html', 60);
  await until('the question about the update', 60, () => page.run(`!document.getElementById('menu').hidden && document.querySelector('#menu .item').textContent === 'UPDATE NOW'`));
  await page.run(`document.querySelector('#menu .item').click()`);
  page.leave();
  step('old version: UPDATE NOW');
  const log = path.join(oldData, 'logs', 'studio.log');
  await until('the new version', 240, () => existsSync(log) && readFileSync(log, 'utf8').includes(`${APP_NAME} ${version} (installed)`));
  server.close();
  await seen(newExe);
  await closeByName(newExe);
  // (it asks the real GitHub for the next version, whose answer says nothing about this upgrade)
  const wrong = readFileSync(log, 'utf8').split('\n').filter((l) => /\bERROR\b/.test(l) && !/ResizeObserver loop|hud\.txt not found|\[updates\]/.test(l));
  assert.deepEqual(wrong, [], 'errors in the log of the first start');
  step(`the updater installed ${APP_NAME} ${version} and started it`);

  const after = installed();
  assert.deepEqual(after.programs, [{ DisplayName: APP_NAME, DisplayVersion: version, Publisher: APP_NAME }], 'one program in the list, with the new name');
  assert.deepEqual(after.links.map((l) => [l.place, l.name, l.target]), [['Desktop', APP_NAME, newExe], ['Programs', APP_NAME, newExe]], 'the shortcuts start the new program');
  assert.deepEqual([existsSync(newExe), existsSync(path.join(folder, '..', 'cs-demo-studio'))], [true, false], 'it is in the folder of the old one');
  // (electron/build/installer.nsh) the old file name is a second name of the program, so these still start it
  assert.ok(existsSync(oldExe) && statSync(oldExe, { bigint: true }).ino === statSync(newExe, { bigint: true }).ino, 'the old file name leads to the new program');
  for (const f of own) assert.ok(existsSync(f), `${f} is still there`);
  assert.equal(existsSync(path.join(process.env.APPDATA!, APP_NAME)), false, 'and it goes on in the old data folder');

  p = startProgram(newExe, env);
  page = await Page.find(PAGE, 90);
  sameWork(await look(page), before, 'new version');
  await seen(newExe);
  await closeProgram(p, page);
  step('new version: everything is there');

  // somebody goes back with the setup of the old version, and comes again with the one of the new
  execFileSync(oldSetup, ['/S'], { env: asOnAnyPC() });
  assert.deepEqual(installed(), first, 'back in the old version, with icons that start it');
  execFileSync(newSetup, ['/S'], { env: asOnAnyPC() });
  assert.deepEqual(installed(), after, 'and in the new one again');
  step(`back to ${OLD_APP_NAME} with its own setup, and forward again`);

  // the second name and the icon on the desktop are deleted: the next update does not bring the icon back
  rmSync(oldExe);
  powershell(`Remove-Item -LiteralPath (Join-Path ([Environment]::GetFolderPath('Desktop')) '${APP_NAME}.lnk')`);
  execFileSync(newSetup, ['/S'], { env: asOnAnyPC() });
  assert.deepEqual(installed(), { ...after, links: after.links.filter((l) => l.place !== 'Desktop') }, 'the icons are kept as they are');
  for (const f of own) assert.ok(existsSync(f), `${f} is still there`);
  step('the next update leaves icons and pins alone');

  execFileSync(path.join(folder, `Uninstall ${APP_NAME}.exe`), ['/S'], { env: asOnAnyPC() });
  // (the uninstaller goes on in a copy of itself)
  await until('the end of the uninstaller', 60, () => !existsSync(newExe) && installed().programs.length === 0);
  assert.deepEqual(installed().links, []);
  assert.ok(existsSync(path.join(oldData, 'edits')), 'settings and edits stay when the program is removed');
  step('removed, and the data is still there');
  rmSync(own[1], { force: true });
  await putAway(run);
}

// ------------------------------------------------------------------

const { values } = parseArgs({ options: { old: { type: 'string' }, new: { type: 'string' }, install: { type: 'boolean' }, installed: { type: 'boolean' } } });
if (values.installed) console.log(JSON.stringify(installed(), null, 1));
else if (!values.old || !values.new) { console.error('usage: node tools/upgrade-test.ts [--install] --old <exe> --new <exe>'); process.exit(2); }
else {
  const [old, now] = [path.resolve(values.old), path.resolve(values.new)];
  for (const f of [old, now]) if (!existsSync(f)) { console.error(`not found: ${f}`); process.exit(2); }
  await (values.install ? withInstallers(old, now) : onOneFolder(old, now));
  console.log('Upgrade test passed.');
}
