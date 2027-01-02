// The launch check of a built program (KZDS_SMOKE=1; tools/smoke-windows.ps1 starts it). In the hidden
// window it does what a person does first: it waits for the main window and the window of the first start,
// opens the sample match that comes with the program, then the demo that KZDS_SMOKE_DEMO names from the list
// of Open Demo, counts the players, rounds and clips on screen and ticks a clip for the movie. Then it loads the page again, opens the demo once more and looks whether
// the tick is still there. Meanwhile it notes what the program itself says does not work. It prints one
// line, KZDS_SMOKE {...}, and the program quits. It only tells what it saw; whether that is good enough
// is for the script to say.
//
// Started with a demo, as Windows does it after a double-click on one, it only looks whether that demo comes up by itself
// and plays (tools/double-click-windows.ps1). Windows starts the program then, and nobody can read what it prints:
// KZDS_SMOKE_REPORT is a file that gets the line as well.
import { writeFileSync } from 'node:fs';
import type { BrowserWindow, WebContents } from 'electron';

/** A demo on screen. */
interface Shown { name: string; title: string; players: number; rounds: number; clips: number }

/** What was on screen. */
interface Seen {
  /** The page when its first window was there, or { error } when there is no page to ask. */
  page: Record<string, unknown>;
  /** The windows that came up, in order: at the first start "CS Demo Studio", or "Counter-Strike 1.6" when no
   *  game was found, then Open Demo. */
  windows?: string[];
  /** The sample match, opened from the start screen at the first start. */
  sample?: Shown | null;
  demo?: Shown | null;
  /** The demo the program was started with, and whether it plays. */
  file?: string;
  plays?: boolean;
  /** Whether the first clip has a tick (not there without a clip). */
  ticked?: boolean;
  /** Whether that is still so after the page was loaded again. */
  saved?: boolean;
  /** What the program said does not work (StudioApp.problems), also when it took it back. */
  problems?: string[];
  /** What did not come in time, '' when everything did. */
  missing?: string;
}

/** The page gets this long for all of it. The script waits three minutes for the program. */
const PAGE_SECONDS = 165;
/** As many different errors, and as many warnings, are in the report. */
const LOG_LINES = 500;

/** Prints the report, with `program` in front of it, and quits. `file`: the name of the demo the program was started with. */
export function smokeTest(w: BrowserWindow, program: Record<string, string>, quit: () => void, file = ''): void {
  void checkPage(w.webContents, process.env.KZDS_SMOKE_DEMO ?? '', file).then((report) => {
    const line = JSON.stringify({ ...program, ...report });
    process.stdout.write(`KZDS_SMOKE ${line}\n`);
    if (process.env.KZDS_SMOKE_REPORT) writeFileSync(process.env.KZDS_SMOKE_REPORT, line);
    quit();
  });
}

/** What the page shows and says, from the moment it is loaded, and the lines of its console. */
export function checkPage(page: WebContents, demo: string, file = ''): Promise<Seen & { log: string[] }> {
  const log = new Set<string>(), count = { error: 0, warning: 0 };
  let left = 0;
  const note = (kind: 'error' | 'warning', text: string): void => {
    const line = `${kind}: ${text}`;
    // a part that fails with every frame says the same again and again
    if (log.has(line)) return;
    if (++count[kind] > LOG_LINES) left++; else log.add(line);
  };
  const look = async (edit: boolean): Promise<Seen> => {
    await new Promise<void>((loaded) => { page.once('did-finish-load', () => loaded()); });
    return page.executeJavaScript(`(${lookAround.toString()})(${JSON.stringify(demo)}, ${edit}, ${JSON.stringify(file)})`) as Promise<Seen>;
  };
  const lookTwice = async (): Promise<Seen> => {
    const first = await look(true);
    if (file) return first;
    if (first.missing || first.ticked === undefined) return first;
    // an edit is saved when the program has it the next time it starts
    const again = look(false);
    page.reload();
    const { problems = [], ticked, missing } = await again;
    return {
      ...first, saved: ticked === first.ticked, problems: [...new Set([...first.problems ?? [], ...problems])],
      missing: missing && `${missing}, after the page was loaded again`,
    };
  };
  return new Promise((resolve) => {
    const tell = (seen: Seen): void => {
      clearTimeout(limit);
      // what is left out could be anything, so it counts as an error
      if (left) log.add(`error: ${left} more lines are left out here`);
      resolve({ ...seen, log: [...log] });
    };
    page.on('console-message', (ev) => { if (ev.level === 'error' || ev.level === 'warning') note(ev.level, ev.message); });
    page.on('preload-error', (_ev, _file, err) => note('error', `the bridge to the page failed: ${err.message}`));
    page.on('did-fail-load', (_ev, _code, what, url, isMainFrame) => { if (isMainFrame) tell({ page: { error: `${url} did not load: ${what}` } }); });
    page.on('render-process-gone', (_ev, d) => tell({ page: { error: `the page ended: ${d.reason}` } }));
    const limit = setTimeout(() => tell({ page: { error: `the page did not answer within ${PAGE_SECONDS} seconds` } }), PAGE_SECONDS * 1000);
    // (when the page has crashed, the event that says so comes a moment later)
    lookTwice().then(tell, (err: unknown) => { setTimeout(() => tell({ page: { error: String(err) } }), 1000); });
  });
}

/** Runs in the page: its text is handed over, so it can use nothing from outside of it. `edit`: tick the
 *  first clip (or take its tick away) and wait until that is saved. `file`: the demo that comes up by itself. */
async function lookAround(demo: string, edit: boolean, file = ''): Promise<Seen> {
  // what src/main.ts and src/highlights/index.ts leave on the window
  const program = window as unknown as {
    kzds?: { version?: string };
    studio?: { problems: Record<string, string | null>; lastCamera: unknown; state?: { playing: boolean } };
    studioProject?: { ready: boolean; flush(): Promise<void> };
  };
  const windows: string[] = [], said = new Set<string>();
  const seen: Seen = { page: {}, windows, sample: null, demo: null, missing: '' };
  const all = (what: string, within: ParentNode = document): HTMLElement[] => [...within.querySelectorAll<HTMLElement>(what)];
  const shown = (el?: Element): boolean => !!el && el.getClientRects().length > 0;
  // only windows on screen: the hint for dropped files has a title of its own and is always in the page
  const openWindow = (title: string): HTMLElement | undefined => all('.vg-modal-layer').find((l) => shown(l) && l.querySelector('.vg-frame-title')?.textContent === title);
  const press = (within: HTMLElement | undefined, text: string): void => all('button', within).find((b) => b.textContent === text)?.click();
  const tick = (): HTMLInputElement | undefined => all('.hl-card .hl-check')[0] as HTMLInputElement | undefined;
  const pause = (ms: number): Promise<void> => new Promise((r) => { setTimeout(r, ms); });
  const until = async <X>(what: string, seconds: number, find: () => X | undefined | null | false): Promise<X> => {
    seen.missing = what;
    for (const end = Date.now() + seconds * 1000; ; await pause(50)) {
      const found = find();
      if (found) { seen.missing = ''; return found; }
      if (Date.now() > end) throw new Error(what);
    }
  };
  /** Waits until this demo is there with its clips and its picture, and counts what is shown of it. */
  const opened = async (name: string): Promise<Shown> => {
    await until(`${name} on screen`, 60, () => {
      const problem = all('.loading-info.is-error')[0]?.textContent;
      if (problem) { seen.missing = `${name} on screen (${problem})`; throw new Error(problem); }
      return document.title.startsWith(name) && !all('.vg-modal-layer').length && program.studioProject?.ready;
    });
    await until('the first picture of the demo', 20, () => program.studio?.lastCamera);
    // whatever goes wrong while the next ones are drawn belongs in the report too
    if (edit) await pause(1500);
    // (the list of a person's own recording starts with their own clips)
    all('.players-all')[0]?.click();
    return {
      name, title: all('.studio-title')[0]?.textContent ?? '',
      players: all('.players-row:not(.players-all)').length, rounds: all('.rounds-list .vg-list-row').length, clips: all('.hl-card').length,
    };
  };
  const json = (url: string): Promise<unknown> => fetch(url).then((r) => r.json()).catch((err: unknown) => String(err));
  const look = async (): Promise<void> => {
    seen.page = {
      title: document.title, origin: location.origin, bridge: program.kzds?.version ?? false,
      dialogs: all('.vg-frame-title').map((e) => e.textContent),
      text: document.body.innerText.slice(0, 300),
      config: await json('/api/config'), sites: await json('/api/sites'),
    };
  };
  // A window that nobody can see is hardly ever asked for a picture. The check looks at it, so it asks.
  window.requestAnimationFrame = (draw) => window.setTimeout(() => draw(performance.now()), 33);

  try {
    await until('the main window', 30, () => shown(all('.studio')[0]) && all('.studio-title')[0]?.textContent);
    await until('the layout of the main window', 5, () => getComputedStyle(all('.studio')[0]).display === 'grid');
    const problems = await until("the program's list of what does not work", 5, () => program.studio?.problems);
    for (const part of Object.keys(problems)) {
      let now = problems[part];
      const hear = (text: string | null): void => { now = text; if (text) said.add(text); };
      hear(now);
      Object.defineProperty(problems, part, { get: () => now, set: hear });
    }
    if (file) {
      // (without the game its window comes first)
      const noGame = await until('the demo, or the window about the game', 30, () => openWindow('Counter-Strike 1.6') ?? (openWindow(`Loading ${file}`) || document.title.startsWith(file) ? 'none' : null));
      await look();
      if (typeof noGame !== 'string') { windows.push('Counter-Strike 1.6'); press(noGame, 'Go on without the game'); }
      seen.file = file;
      seen.demo = await opened(file);
      await until(`${file} playing`, 20, () => program.studio?.state?.playing);
      seen.plays = true;
      seen.problems = [...said];
      return seen;
    }
    const first = await until('the first window', 20, () => ['Open Demo', 'CS Demo Studio', 'Counter-Strike 1.6'].find(openWindow));
    await look();
    if (first !== 'Open Demo') {
      windows.push(first);
      press(openWindow(first), first === 'CS Demo Studio' ? 'Close' : 'Go on without the game');
      if (edit) {
        press(undefined, 'SAMPLE MATCH');
        seen.sample = await opened('Sample match.dem');
      }
      press(undefined, 'Open Demo...');
    }
    const list = await until('the Open Demo window', 20, () => openWindow('Open Demo'));
    windows.push('Open Demo');
    if (demo) {
      const name = demo.replace(/\.dem$/i, '');
      press(list, 'On this PC');
      const row = await until(`${demo} in the list`, 20, () => all('.vg-list-row', list).find((r) => r.firstElementChild?.textContent === name));
      row.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      press(list, 'Open');
      seen.demo = await opened(demo);
      const before = tick()?.checked;
      if (edit && before !== undefined) {
        tick()?.click();
        await until('the tick at the first clip', 5, () => tick()?.checked === !before);
        const saving = program.studioProject!.flush().catch((err: unknown) => { said.add(String((err as Error)?.message ?? err)); });
        await Promise.race([saving, pause(20_000)]);
      }
      seen.ticked = tick()?.checked;
    }
  } catch (err) {
    seen.missing ||= String(err);
    if (!('title' in seen.page)) await look();
  }
  seen.problems = [...said];
  return seen;
}
