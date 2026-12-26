// Program version and updates. These exist only in the installed program, where
// electron/preload.cjs puts a small bridge on window.kzds (src/app/desktop.ts); in a plain browser (npm run dev) this
// shows a note instead and nothing else changes. The start-up splash asks about a new version
// (electron/splash/); after that nothing pops up: the Settings button says that there is a new
// version, and Settings has the update state and the buttons to download and install it.
import { desktop, type UpdateStatus } from '../app/desktop.ts';
import { restartForUpdate, type RestartParts } from '../app/restart.ts';
import { releasePage } from '../core/links.ts';
import { APP_NAME } from '../core/product.ts';
import { h, setText } from './dom.ts';
import { openReport } from './report.ts';
import { button, messageBox } from './widgets.ts';

export function statusText(s: UpdateStatus): string {
  const version = s.version ?? '';
  switch (s.state) {
    case 'checking': return 'Checking for updates...';
    case 'none': return 'This is the newest version.';
    case 'available': return `Version ${version} is out.${s.error ? ` ${s.error}` : ''}${s.portable ? ' This portable copy does not update itself: get the new one from the download page.' : ''}`;
    case 'downloading': return `Downloading version ${version}... ${Math.round(s.percent ?? 0)}%${s.stalled ? '. Nothing has arrived for a minute. If it stays like this, close the program, start it and try again.' : ''}`;
    case 'ready': return `Version ${version} is downloaded.`;
    case 'unsigned': return `There is a newer version${version ? ` (${version})` : ''}, but it does not carry the maker's signature, so the program does not install it. You can go on using this one. The program looks again later.`;
    case 'error': return `Could not check for updates: ${s.error ?? 'unknown error'}`;
    case 'dev': return 'Updates are only checked in the installed program.';
    default: return '';
  }
}

/** Whether a new version is there to get. */
const isNew = (s: UpdateStatus) => s.state === 'available' || s.state === 'downloading' || s.state === 'ready';

/** The quiet sign of a new version: "Settings (update)" on the button of the main window. */
export function markNewVersion(settings: HTMLButtonElement): void {
  const d = desktop();
  if (!d) return;
  const { textContent: label, title } = settings;
  const show = (s: UpdateStatus) => {
    setText(settings, isNew(s) ? 'Settings (update)' : label);
    settings.title = isNew(s) ? `Version ${s.version} is out` : title;
  };
  d.onUpdate(show);
  void d.getUpdateStatus().then(show, () => {});
}

/** The "Program" group for the Settings dialog: version, update state, Check / What is new /
 *  Download / Restart buttons, "Report a problem..." and `extra` (the start-up splash switch, which
 *  the dialog saves with OK). */
export function updateSection(extra?: HTMLElement): HTMLElement {
  const d = desktop();
  const group = h('div.vg-group.settings-updates', null, h('div.vg-group-title', null, 'Program'));
  if (!d) {
    group.append(h('div.vg-label-dim', null, 'Version: development build'));
    return group;
  }
  const line = h('div.vg-label', null, `${APP_NAME} ${d.version}`);
  const state = h('div.vg-label-dim');
  const restart = button('Restart and update', async () => {
    restart.disabled = true;
    try {
      const work = await clipsWork();
      const r = await restartForUpdate({ ...work, installUpdate: () => d.installUpdate() });
      if (r === 'exporting') await messageBox('Restart and update', 'A video is being exported. Restart when it has finished.');
    } finally {
      restart.disabled = false;
    }
  }, { isDefault: true });
  const check = button('Check for updates', () => { void d.checkForUpdates(); });
  const download = button('Download update', () => d.downloadUpdate(), { isDefault: true });
  // both open the page of the new version, which has what is new and the files
  let version = '';
  const openPage = () => { if (version) d.openExternal(releasePage(version)); };
  const news = button('What is new', openPage, { title: 'Opens the page of the new version in your browser' });
  const page = button('Open the download page', openPage, { isDefault: true, title: 'Opens the page of the new version in your browser' });
  for (const b of [restart, download, news, page]) b.hidden = true;
  const show = (s: UpdateStatus) => {
    setText(state, statusText(s));
    version = isNew(s) ? s.version ?? '' : '';
    restart.hidden = s.state !== 'ready';
    download.hidden = s.state !== 'available' || !!s.portable;
    page.hidden = s.state !== 'available' || !s.portable;
    news.hidden = !isNew(s) || !!s.portable;
    check.disabled = s.state === 'checking' || s.state === 'downloading';
  };
  void d.getUpdateStatus().then(show);
  const off = d.onUpdate(show);
  // stop listening when the dialog is removed
  const obs = new MutationObserver(() => { if (!group.isConnected) { off(); obs.disconnect(); } });
  queueMicrotask(() => obs.observe(document.body, { childList: true, subtree: true }));
  const report = button('Report a problem...', () => void openReport(d),
    { title: 'Shows the version, this PC and the last lines of the log, to copy into a report. Nothing is sent by itself.' });
  group.append(line, state, h('div.settings-buttons', null, check, news, download, page, restart),
    h('div.settings-buttons.is-apart', null, extra, report));
  return group;
}

// ------------------------------------------------------------------ before the restart

/** The parts of the Highlights module a restart has to wait for, loaded when needed: the same module
 *  instances the Highlights panel uses. When they cannot load, no export can be running and no edits
 *  are waiting. */
async function clipsWork(): Promise<Omit<RestartParts, 'installUpdate'>> {
  try {
    const [exporter, store] = await Promise.all([import('../clips/exporter.ts'), import('../highlights/store.ts')]);
    return { exportRunning: exporter.exportRunning, flushProjectSaves: store.flushProjectSaves };
  } catch (err) {
    console.warn('[updates] the Highlights module could not be loaded', err);
    return { exportRunning: () => false, flushProjectSaves: async () => {} };
  }
}
