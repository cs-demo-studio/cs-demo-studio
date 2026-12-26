// The launch check of a built program (KZDS_SMOKE=1; tools/smoke-windows.ps1 starts it). In the hidden
// window it does what a person does first: it waits for the main window and the Open Demo window, opens
// the demo that KZDS_SMOKE_DEMO names from the list, and counts the players, rounds and clips on screen.
// Then it prints one line, KZDS_SMOKE {...}, and the program quits. It only tells what it saw; whether
// that is good enough is for the script to say.
import { app, type BrowserWindow } from 'electron';

/** What was on screen. */
interface Seen {
  /** The page when its first window was there, or { error } when there is no page to ask. */
  page: Record<string, unknown>;
  /** The windows that came up, in order: Settings when no game was found, then Open Demo. */
  windows?: string[];
  demo?: { name: string; title: string; players: number; rounds: number; clips: number } | null;
  /** What did not come in time, '' when everything did. */
  missing?: string;
}

/** The page gets this long for all of it. The script waits three minutes for the program. */
const PAGE_SECONDS = 165;
/** A part that fails with every frame must not make the report endless. */
const LOG_LINES = 500;

export function smokeTest(w: BrowserWindow, at: { url: string; server: string }): void {
  const log: string[] = [];
  const note = (line: string): void => { if (log.length < LOG_LINES) log.push(line); };
  let told = false;
  const tell = (seen: Seen): void => {
    if (told) return;
    told = true;
    process.stdout.write(`KZDS_SMOKE ${JSON.stringify({ ...at, version: app.getVersion(), userData: app.getPath('userData'), ...seen, log })}\n`);
    app.quit();
  };
  const page = w.webContents;
  page.on('console-message', (ev) => { if (ev.level === 'error' || ev.level === 'warning') note(`${ev.level}: ${ev.message}`); });
  page.on('preload-error', (_ev, _file, err) => note(`error: the bridge to the page failed: ${err.message}`));
  page.on('did-fail-load', (_ev, _code, what, url, isMainFrame) => { if (isMainFrame) tell({ page: { error: `${url} did not load: ${what}` } }); });
  page.on('render-process-gone', (_ev, d) => tell({ page: { error: `the page ended: ${d.reason}` } }));
  setTimeout(() => tell({ page: { error: `the page did not answer within ${PAGE_SECONDS} seconds` } }), PAGE_SECONDS * 1000);
  page.once('did-finish-load', () => {
    page.executeJavaScript(`(${lookAround.toString()})(${JSON.stringify(process.env.KZDS_SMOKE_DEMO ?? '')})`)
      // (when the page has crashed, the event that says so comes a moment later)
      .then((seen: Seen) => tell(seen), (err: unknown) => { setTimeout(() => tell({ page: { error: String(err) } }), 1000); });
  });
}

/** Runs in the page: its text is handed over, so it can use nothing from outside of it. */
async function lookAround(demo: string): Promise<Seen> {
  const windows: string[] = [];
  const seen: Seen = { page: {}, windows, demo: null, missing: '' };
  const all = (what: string, within: ParentNode = document): HTMLElement[] => [...within.querySelectorAll<HTMLElement>(what)];
  const shown = (el?: Element): boolean => !!el && el.getClientRects().length > 0;
  // only windows on screen: the hint for dropped files has a title of its own and is always in the page
  const openWindow = (title: string): HTMLElement | undefined => all('.vg-modal-layer').find((l) => shown(l) && l.querySelector('.vg-frame-title')?.textContent === title);
  const press = (within: HTMLElement, text: string): void => all('button', within).find((b) => b.textContent === text)?.click();
  const pause = (ms: number): Promise<void> => new Promise((r) => { setTimeout(r, ms); });
  const until = async <X>(what: string, seconds: number, find: () => X | undefined | false): Promise<X> => {
    seen.missing = what;
    for (const end = Date.now() + seconds * 1000; ; await pause(50)) {
      const found = find();
      if (found) { seen.missing = ''; return found; }
      if (Date.now() > end) throw new Error(what);
    }
  };
  const json = (url: string): Promise<unknown> => fetch(url).then((r) => r.json()).catch((err: unknown) => String(err));
  const look = async (): Promise<void> => {
    const bridge = (window as { kzds?: { version?: string } }).kzds;
    seen.page = {
      title: document.title, origin: location.origin, bridge: bridge?.version ?? false,
      dialogs: all('.vg-frame-title').map((e) => e.textContent),
      text: document.body.innerText.slice(0, 300),
      config: await json('/api/config'), kzSites: await json('/api/kz/sites'),
    };
  };

  try {
    await until('the main window', 30, () => shown(all('.studio')[0]) && all('.studio-title')[0]?.textContent);
    await until('the layout of the main window', 5, () => getComputedStyle(all('.studio')[0]).display === 'grid');
    const settings = await until('the first window', 20, () => openWindow('Open Demo') ? 'no' : openWindow('Settings'));
    await look();
    if (settings !== 'no') { windows.push('Settings'); press(settings, 'Cancel'); }
    const list = await until('the Open Demo window', 20, () => openWindow('Open Demo'));
    windows.push('Open Demo');
    if (demo) {
      const name = demo.replace(/\.dem$/i, '');
      press(list, 'On this PC');
      const row = await until(`${demo} in the list`, 20, () => all('.vg-list-row', list).find((r) => r.firstElementChild?.textContent === name));
      row.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      press(list, 'Open');
      await until(`${demo} on screen`, 60, () => {
        const problem = all('.loading-info.is-error')[0]?.textContent;
        if (problem) { seen.missing = `${demo} on screen (${problem})`; throw new Error(problem); }
        const project = (window as { studioProject?: { ready: boolean } }).studioProject;
        return document.title.startsWith(demo) && !all('.vg-modal-layer').length && project?.ready;
      });
      // whatever goes wrong while the first pictures are drawn belongs into the report too
      await pause(1500);
      seen.demo = {
        name: demo, title: all('.studio-title')[0]?.textContent ?? '',
        players: all('.players-row:not(.players-all)').length, rounds: all('.rounds-list .vg-list-row').length, clips: all('.hl-card').length,
      };
    }
  } catch (err) {
    seen.missing ||= String(err);
    if (!('title' in seen.page)) await look();
  }
  return seen;
}
