// CS Demo Studio: boots the app shell and the other modules (see docs/DESIGN.md).
// URL options: ?mute=1 never plays sound, ?demo=<file name> opens that demo at start.
import './ui/vgui.css';
import './ui/app.css';
import { HttpGameFS } from './core/gamefs.ts';
import { APP_NAME } from './core/product.ts';
import type { ViewerApi } from './contract/modules.ts';
import { HttpServerApi } from './app/api.ts';
import { NO_GAME, StudioApp } from './app/app.ts';
import { openDemo, waitWhilePicking, whenDemoOpens } from './app/loaddemo.ts';
import { loadModule } from './app/modules.ts';
import { demoAt, SAMPLE } from './app/sample.ts';
import { desktop } from './app/desktop.ts';
import { StubViewer } from './app/stubviewer.ts';
import { DemoBrowser } from './ui/demobrowser.ts';
import { errorText, h } from './ui/dom.ts';
import { loadMarlett } from './ui/gameres.ts';
import { MainWindow } from './ui/mainwindow.ts';
import { openDemoFacts, setReportFacts } from './ui/report.ts';
import { openSettings } from './ui/settings.ts';
import { showWelcome, welcomeWaits, type WelcomeChoice } from './ui/welcome.ts';
import { messageBox } from './ui/widgets.ts';

async function boot(): Promise<void> {
  const params = new URLSearchParams(location.search);
  const root = document.getElementById('app')!;
  // tell the desktop server this window is open; it quits a few seconds after the last one closes
  const pageId = Math.random().toString(36).slice(2);
  const hello = () => { void fetch(`/api/hello?id=${pageId}`, { method: 'POST' }).catch(() => {}); };
  hello();
  window.addEventListener('pageshow', (ev) => { if (ev.persisted) hello(); });
  window.addEventListener('pagehide', () => navigator.sendBeacon(`/api/bye?id=${pageId}`));
  void loadMarlett();
  const fs = new HttpGameFS();
  const api = new HttpServerApi();

  // the 3D viewer first: AppContext.viewer must exist from the start
  let viewer: ViewerApi;
  let viewerProblem: string | null = null;
  try {
    const mod = await loadModule('viewer');
    viewer = new mod.Viewer(document.createElement('canvas'), fs);
  } catch (err) {
    viewerProblem = errorText(err).startsWith('3D viewer') ? errorText(err) : `3D viewer: ${errorText(err)}`;
    console.error('[studio] viewer unavailable', err);
    viewer = new StubViewer(document.createElement('canvas'));
  }

  const app = new StudioApp(fs, api, viewer, { muted: params.get('mute') === '1' });
  app.problems.viewer = viewerProblem;
  (window as unknown as { studio: StudioApp }).studio = app;

  const browser: DemoBrowser = new DemoBrowser({
    api,
    onOpen: (d) => openDemo(app, { kind: 'server', entry: d }),
    onFile: (f, sidecar) => void openDemo(app, { kind: 'file', file: f, sidecar }),
    onSettings: () => settings(),
    ...waitWhilePicking(app),
    onDownloads: (lines) => win.downloads.show(lines),
  });
  setReportFacts(async () => {
    const found = (await api.config()).gameFound !== false;
    return [...openDemoFacts(app), `Counter-Strike 1.6: ${found ? 'found' : 'not found'}`];
  });
  const settings = () => void openSettings(api, {
    onSaved: (cfg, gameChanged) => {
      if (browser.isOpen) void browser.refresh();
      // (it was not found when the page was loaded, and is there now)
      const came = !!app.problems.game && cfg.gameFound;
      if (gameChanged || came) {
        void messageBox('Settings', came ? 'Counter-Strike 1.6 was found.' : 'The game folder changed.', ['Reload now', 'Later'])
          .then((i) => { if (i === 0) void reloadPage(); });
      }
    },
  });

  const openSample = async (): Promise<void> => {
    browser.close(true);
    if (await openDemo(app, { kind: 'server', entry: SAMPLE }) === 'open') app.play();
  };
  /** The window of the first start, also when the game is looked for. One at a time. */
  let welcoming = false;
  const welcome = async (): Promise<WelcomeChoice> => {
    if (welcoming) return 'closed';
    welcoming = true;
    // (without the game: it may have come since the program was started)
    const noGame = !!app.problems.game, now = await (noGame ? api.findGame() : api.config()).catch(() => null);
    let choice: WelcomeChoice = 'closed';
    if (noGame && now?.gameFound) choice = 'game'; else if (now) choice = await showWelcome(api, now, whenDemoOpens);
    welcoming = false;
    const next = later;
    later = '';
    if (next && choice === 'closed') void openFromExplorer(next);
    else if (next && (choice === 'sample' || choice === 'demos')) desktop()?.fileTaken?.(next);
    if (choice === 'sample') void openSample();
    else if (choice === 'demos') void browser.show();
    else if (choice === 'settings') settings();
    else if (choice === 'game') void reloadPage();
    return choice;
  };

  /** The demo that was opened from Explorer last, with a double-click or "Open with", and one that waits until the window
   *  that asks for the game is closed. */
  let wanted = '', later = '';
  const openFromExplorer = async (file: string): Promise<void> => {
    if (welcoming && app.problems.game) { later = file; return; }
    wanted = file;
    desktop()?.fileTaken?.(file);
    browser.close(true);
    const entry = await demoAt(api, file).catch((err: unknown) => { console.warn('[studio] the demo from Explorer could not be asked for', err); return null; });
    if (wanted !== file) return;
    if (!entry) { void messageBox('Open Demo', `${file.split(/[\\/]/).pop()} is not there any more, or Windows does not let the program read it.`); return; }
    if (await openDemo(app, { kind: 'server', entry }) !== 'open') return;
    // (the window can still be behind the splash)
    await desktop()?.whenShown?.();
    if (app.state.demoPath === entry.path) app.play();
  };

  const win = new MainWindow(app, {
    openBrowser: () => void browser.show(),
    openSample: () => void openSample(),
    findGame: () => void welcome(),
    openSettings: settings,
    openFile: (f, sidecar) => { browser.close(true); void openDemo(app, { kind: 'file', file: f, sidecar }); },
  });
  root.replaceChildren(win.el);
  app.start();

  // HUD (needs only the game files)
  loadModule('hud')
    .then((m) => m.loadHud(fs))
    .then((hud) => { app.hud = hud; app.problems.hud = null; })
    .catch((err) => { app.problems.hud = `HUD: ${errorText(err).replace(/^HUD: /, '')}`; console.error('[studio] HUD unavailable', err); });

  // round analysis (kills per round)
  loadModule('analysis')
    .then((m) => { app.analysis = m; app.problems.analysis = null; app.emit('state'); })
    .catch((err) => { app.problems.analysis = errorText(err); app.emit('state'); console.warn('[studio] analysis unavailable', err); });

  // the project and the panels of the three screens are src/highlights/, src/edit/ and src/export/
  loadModule('highlights')
    .then((m) => {
      try {
        // window.studioProject next to window.studio, for poking at it from the devtools console
        (window as unknown as { studioProject: unknown }).studioProject = m.mountHighlights({ ...win.hosts, view: win.view.stage }, app);
      } catch (err) {
        throw new Error(`Clips: mountHighlights failed (${errorText(err)}).`);
      }
    })
    .catch((err) => {
      console.error('[studio] clips and editing unavailable', err);
      win.hosts.clipsPanel.replaceChildren(h('div.module-error', null, `Clips and editing are not available.\n\n${errorText(err)}`));
    });

  const cfg = await api.config().catch((err: unknown) => {
    console.warn('[studio] the settings could not be asked for', err);
    return null;
  });
  if (cfg?.unread) {
    if (await messageBox('Settings', UNREAD, ['Try again', 'Go on']) === 0) { location.reload(); return; }
  } else if (cfg?.note) await messageBox('Settings', cfg.note);
  // (while the settings cannot be read, the right folder is most likely in them)
  if (cfg?.gameFound === false && !cfg.unread) app.problems.game = NO_GAME;

  const file = await desktop()?.onFile?.((f) => void openFromExplorer(f)) ?? null;
  if (file) {
    // Without the game there is no map to see, so that is looked for first. The demo waits in the program meanwhile, also
    // while the page is loaded again with another game folder.
    const choice = cfg?.gameFound === false && !cfg.unread ? await welcome() : 'closed';
    if (wanted) return;
    if (choice === 'closed') void openFromExplorer(file); else if (choice === 'sample' || choice === 'demos') desktop()?.fileTaken?.(file);
    return;
  }

  const auto = params.get('demo');
  if (auto) {
    try {
      const list = await api.demos();
      const hit = list.find((d) => d.name === auto || d.path === auto || d.name === `${auto}.dem`);
      if (hit) { void openDemo(app, { kind: 'server', entry: hit }); return; }
      void messageBox('Open Demo', `No demo called "${auto}" in the demo folders.`);
    } catch (err) {
      void messageBox('Open Demo', errorText(err));
    }
  }
  if (!cfg?.unread && welcomeWaits(cfg)) void welcome();
  else void browser.show(true);
}

const UNREAD = 'Another program is using the settings file, so your settings cannot be read right now. Nothing in them was changed.\n\nWait a moment and press "Try again". If you go on without them, the program uses its own folders for now and gets no server files.';

/** Load the page again, once the last changes are saved. When they cannot be, the user decides. */
async function reloadPage(): Promise<void> {
  // (when the module does not load there is nothing to save)
  const save = await import('./highlights/store.ts').then((m) => m.flushProjectSaves, () => async () => {});
  try {
    await save();
  } catch (err) {
    const i = await messageBox('Settings', `Your last changes could not be saved. ${errorText(err)}`, ['Do not reload', 'Reload anyway']);
    if (i !== 1) return;
  }
  location.reload();
}

boot().catch((err) => {
  console.error('[studio] boot failed', err);
  document.getElementById('app')!.replaceChildren(h('div.module-error', { style: 'padding:20px' }, `${APP_NAME} could not start: ${errorText(err)}`));
});
