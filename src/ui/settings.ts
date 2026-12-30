// Settings dialog: game folder, extra demo folders, download and video folders, whether missing
// server files are fetched (saved via /api/config), who is signed in on the clip site, plus the program
// version and update check when running as the installed program.
import type { ServerApiClient, StudioConfig } from '../contract/modules.ts';
import { errorText, formatBytes, h, setText } from './dom.ts';
import { button, checkBox, Dialog, messageBox } from './widgets.ts';
import { clearContent, contentUsage } from '../app/serverfiles.ts';
import { clipSiteRow } from '../share/settingsrow.ts';
import { desktop } from '../app/desktop.ts';
import { pictureRateRow } from './picturerate.ts';
import { updateSection } from './updates.ts';

export interface SettingsOptions {
  onSaved?: (cfg: StudioConfig, gameDirChanged: boolean) => void;
}

/** Windows folder paths: case, slash direction, a trailing slash and the quotes Explorer copies along do not matter. */
export function samePath(a: string, b: string): boolean {
  const norm = (p: string) => p.trim().replace(/^"+|"+$/g, '').trim().replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase();
  return norm(a) === norm(b);
}

/** What the dialog says at its top while the game is not found. */
const NO_GAME = 'Counter-Strike 1.6 was not found. Choose the game folder, the one with "cstrike" in it.';

/** What the dialog says at its top while the settings file cannot be read. */
const UNREAD = 'Another program is using the settings file. These are not your settings. Close this window and open it again in a moment.';

/** "Not there right now: D:\demos" for the line under the demo folders. */
export function missingText(dirs: string[]): string {
  return dirs.length ? `Not there right now: ${dirs.join(', ')}` : '';
}

/** The dialog being opened or shown; a second call (double-click) gets the same one. */
let current: Promise<void> | null = null;

/** Opens the Settings dialog (one at a time); resolves when it is closed. */
export function openSettings(api: ServerApiClient, opts: SettingsOptions = {}): Promise<void> {
  current ??= showSettings(api, opts).finally(() => { current = null; });
  return current;
}

async function showSettings(api: ServerApiClient, opts: SettingsOptions): Promise<void> {
  let cfg: StudioConfig;
  try {
    cfg = await api.config();
  } catch (err) {
    await messageBox('Settings', `The settings could not be read: ${errorText(err)}`);
    return;
  }

  let closed!: () => void;
  const whenClosed = new Promise<void>((r) => { closed = r; });
  const dlg = new Dialog('Settings', { width: 560, onClose: () => closed() });
  const close = () => { dlg.close(); closed(); };
  const game = h('input.vg-input', { type: 'text', spellcheck: false, title: 'The Half-Life folder with cstrike and valve' });
  const demos = h('textarea.vg-input', { rows: 4, spellcheck: false, placeholder: 'One folder per line', title: 'The cstrike folder is always listed' });
  const out = h('input.vg-input', { type: 'text', spellcheck: false, title: 'Exported videos and demo files' });
  const dl = h('input.vg-input', { type: 'text', spellcheck: false, title: 'Demos downloaded from web sites' });
  const status = h('div.vg-label-dim.settings-status');
  // server files: fetch on or off, how much has been fetched, and a button to delete it
  const fetchFiles = checkBox('Get missing server files', cfg.fetchServerFiles !== false, () => {},
    'A demo lists the maps, models, sounds and sprites its server required. Files that are in no game folder are fetched from the download address in the demo into this program\'s own folder. Nothing is written into the game folders.');
  const fetched = h('div.vg-label-dim');
  // the start-up splash (installed program only); saved with OK like the rest
  const d = desktop();
  const splash = d ? checkBox('Show the splash at start', true, () => {}, 'The camcorder screen when the program starts.') : null;
  let splashWas: boolean | null = null;
  if (d && splash) {
    void d.getSplash().then((on) => { splash.checked = splashWas = on; }, () => {});
    // (a portable copy is not asked: it cannot install anything)
    void d.getUpdateStatus().then((s) => { if (!s.portable && s.state !== 'dev') splash.el.title += ' It also checks for a new version and asks whether to install it.'; }, () => {});
  }
  const removeFetched = button('Delete fetched files', async () => {
    removeFetched.disabled = true;
    try { await clearContent(); } catch (err) { setText(status, errorText(err)); status.className = 'vg-label settings-status is-error'; }
    await showFetched();
  }, { title: 'Delete every file this program fetched for demos. They are fetched again when a demo needs them.' });
  const showFetched = async () => {
    try {
      const u = await contentUsage();
      setText(fetched, u.files ? `${u.files} file${u.files === 1 ? '' : 's'} fetched, ${formatBytes(u.bytes)}` : 'Nothing fetched yet');
      removeFetched.disabled = !u.files;
    } catch {
      setText(fetched, '');
      removeFetched.disabled = true;
    }
  };
  removeFetched.disabled = true;
  void showFetched();
  const pictures = pictureRateRow();
  // "Browse..." opens the system folder picker in the installed program (not in a plain browser).
  const browse = (input: HTMLInputElement | HTMLTextAreaElement, append = false) => {
    const d = desktop();
    if (!d) return null;
    return button('Browse...', async () => {
      const picked = await d.pickFolder(input.value.split(/\r?\n/)[0] || undefined, input === game ? 'The folder with "cstrike" in it' : undefined);
      if (!picked) return;
      input.value = append && input.value.trim() ? input.value.trimEnd() + '\n' + picked : picked;
    }, { cls: 'settings-browse' });
  };
  const notThere = h('div.vg-label-dim.settings-dirs-note', { hidden: !cfg.missingDemoDirs?.length }, missingText(cfg.missingDemoDirs ?? []));
  const gameNotThere = h('div.vg-label-dim.settings-dirs-note', { hidden: !cfg.missingGameDir }, `${missingText([cfg.missingGameDir ?? ''])}${cfg.gameFound === false ? '' : '. Until it is back, the program uses the folder above.'}`);
  // The game was not found: the folder in the field is only a guess. (One that was chosen and is not there right
  // now is named under the field. While the settings cannot be read, nobody knows the right one.)
  const guessed = cfg.gameFound === false && !cfg.missingGameDir && !cfg.unread;
  const note = cfg.unread ? UNREAD : cfg.note ?? (cfg.gameFound === false ? NO_GAME : undefined);
  const field = (label: string, ctl: HTMLInputElement | HTMLTextAreaElement, append = false) => h('div.settings-field', null,
    h('div.vg-field', null, h('label.vg-label', null, label), ctl, browse(ctl, append)));
  dlg.body.insertBefore(h('div.settings-body', null,
    note ? h('div.vg-label.settings-note', null, note) : null,
    field('Game folder', game),
    gameNotThere,
    field('Demo folders', demos, true),
    notThere,
    field('Download folder', dl),
    field('Video folder', out),
    h('div.settings-files', null, fetchFiles.el, fetched, removeFetched),
    pictures.el,
    clipSiteRow(),
    updateSection(splash?.el),
    status,
  ), dlg.buttons);
  game.value = cfg.gameDir;
  demos.value = cfg.demoDirs.join('\n');
  out.value = cfg.outputDir;
  dl.value = cfg.downloadDir;

  const save = async () => {
    // only what was changed here: the rest may have been changed elsewhere, or not be the person's choice
    const patch: Partial<StudioConfig> = {};
    const dirs = demos.value.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
    if (game.value.trim() !== cfg.gameDir) patch.gameDir = game.value.trim();
    if (dirs.join('\n') !== cfg.demoDirs.join('\n')) patch.demoDirs = dirs;
    if (out.value.trim() !== cfg.outputDir) patch.outputDir = out.value.trim();
    if (dl.value.trim() !== cfg.downloadDir) patch.downloadDir = dl.value.trim();
    if (fetchFiles.checked !== (cfg.fetchServerFiles !== false)) patch.fetchServerFiles = fetchFiles.checked;
    ok.disabled = true;
    try {
      // OK must not sound like a yes to it
      if (guessed && samePath(game.value, cfg.gameDir)) {
        const goOn = await messageBox('Settings', `Counter-Strike 1.6 is not in ${cfg.gameDir}.\n\nThe program takes maps, models and sounds from the game. Without it there is no picture and no sound.`, ['Choose the folder', 'Go on without it']) === 1;
        if (!goOn) { game.focus(); return; }
      }
      setText(status, 'Saving...');
      status.className = 'vg-label-dim settings-status';
      const saved = await api.saveConfig(patch);
      if (splash && splashWas !== null && splash.checked !== splashWas) d!.setSplash(splash.checked);
      pictures.save();
      close();
      opts.onSaved?.(saved, !samePath(saved.gameDir, cfg.gameDir));
      // a folder that was just added and is not there may also be a typing mistake
      const gone = (saved.missingDemoDirs ?? []).filter((dir) => !cfg.demoDirs.some((x) => samePath(x, dir)));
      if (gone.length) void messageBox('Settings', `${missingText(gone)}\n\n${gone.length > 1 ? 'They stay' : 'It stays'} in the list, and the demos show up as soon as the folder is there.`);
    } catch (err) {
      setText(status, errorText(err));
      status.className = 'vg-label settings-status is-error';
    } finally {
      ok.disabled = false;
    }
  };
  const ok = button('OK', () => void save(), { isDefault: true, cls: 'dlg-btn' });
  dlg.buttons.append(ok, button('Cancel', () => close(), { cls: 'dlg-btn' }));
  dlg.open();
  game.focus();
  return whenClosed;
}
