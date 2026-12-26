// Kill-Zone Demo Studio: boots the app shell and the other modules (see docs/DESIGN.md).
// URL options: ?mute=1 never plays sound, ?demo=<file name> opens that demo at start.
import './ui/vgui.css';
import './ui/app.css';
import { HttpGameFS } from './core/gamefs.ts';
import type { StudioConfig, ViewerApi } from './contract/modules.ts';
import { HttpServerApi } from './app/api.ts';
import { StudioApp } from './app/app.ts';
import { openDemo } from './app/loaddemo.ts';
import { loadModule } from './app/modules.ts';
import { StubViewer } from './app/stubviewer.ts';
import { DemoBrowser } from './ui/demobrowser.ts';
import { errorText, h } from './ui/dom.ts';
import { loadMarlett, menuBackground } from './ui/gameres.ts';
import { MainWindow } from './ui/mainwindow.ts';
import { openDemoFacts, setReportFacts } from './ui/report.ts';
import { openSettings } from './ui/settings.ts';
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

  // the open demo waits while another one is being chosen
  let wasPlaying = false;
  const browser: DemoBrowser = new DemoBrowser({
    api,
    onOpen: (d) => void openDemo(app, { kind: 'server', entry: d }),
    onFile: (f, sidecar) => void openDemo(app, { kind: 'file', file: f, sidecar }),
    onSettings: () => settings(),
    onShown: () => { wasPlaying = app.state.playing; app.pause(); },
    onClosed: (chosen) => { if (wasPlaying && !chosen) app.play(); wasPlaying = false; },
    onDownload: (line, open) => win.showDownload(line, open),
  });
  setReportFacts(async () => {
    const found = (await api.config()).gameFound !== false;
    return [...openDemoFacts(app), `Counter-Strike 1.6: ${found ? 'found' : 'not found'}`];
  });
  const settings = () => void openSettings(api, {
    onSaved: (_cfg, gameChanged) => {
      if (browser.isOpen) void browser.refresh();
      if (gameChanged) {
        void messageBox('Settings', 'The game folder changed.', ['Reload now', 'Later'])
          .then((i) => { if (i === 0) void reloadPage(); });
      }
    },
  });

  const win = new MainWindow(app, {
    openBrowser: () => void browser.show(),
    openSettings: settings,
    openFile: (f, sidecar) => { browser.close(true); void openDemo(app, { kind: 'file', file: f, sidecar }); },
  });
  root.replaceChildren(win.el);
  app.start();

  // the game's main menu picture behind the empty view
  menuBackground(fs).then((url) => win.view.setBackground(url), () => {});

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
    console.warn('[studio] /api/config could not be read; looking for the game files instead', err);
    return null;
  });
  if (cfg?.unread) {
    if (await messageBox('Settings', UNREAD, ['Try again', 'Go on']) === 0) { location.reload(); return; }
  } else if (cfg?.note) await messageBox('Settings', cfg.note);
  // no game files (first run on a PC where the game folder was not found): ask for the folder first
  // (while the settings cannot be read, the right folder is most likely in them)
  if (!cfg?.unread && !(await gameFilesFound(cfg, fs))) {
    await openSettings(api, {
      note: 'Counter-Strike 1.6 was not found. Choose the Half-Life folder.',
      onSaved: (_cfg, gameChanged) => { if (gameChanged) location.reload(); },
    });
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
  void browser.show();
}

const UNREAD = 'Another program is using the settings file, so your settings cannot be read right now. Nothing in them was changed.\n\nWait a moment and press "Try again". If you go on without them, the program uses its own folders for now and gets no server files.';

/** Load the page again, once the last edits are saved. When they cannot be, the user decides. */
async function reloadPage(): Promise<void> {
  // (when the module does not load there is nothing to save)
  const save = await import('./highlights/store.ts').then((m) => m.flushProjectSaves, () => async () => {});
  try {
    await save();
  } catch (err) {
    const i = await messageBox('Settings', `Your last edits could not be saved. ${errorText(err)}`, ['Do not reload', 'Reload anyway']);
    if (i !== 1) return;
  }
  location.reload();
}

/** Whether the game folder in the settings has Counter-Strike 1.6. The server says so in /api/config
 *  (gameFound); a server without that field is asked for two game files instead. */
async function gameFilesFound(cfg: StudioConfig | null, fs: HttpGameFS): Promise<boolean> {
  if (typeof cfg?.gameFound === 'boolean') return cfg.gameFound;
  const found = await Promise.all(['liblist.gam', 'sprites/hud.txt'].map((p) => fs.read(p).then((b) => !!b, () => false)));
  return found.some(Boolean);
}

boot().catch((err) => {
  console.error('[studio] boot failed', err);
  document.getElementById('app')!.replaceChildren(h('div.module-error', { style: 'padding:20px' }, `Kill-Zone Demo Studio could not start: ${errorText(err)}`));
});
