// "Open Demo" dialog with two tabs:
//  - On this PC: the demos from /api/demos (game folder, demo folders, downloads), sortable,
//    double-click to open. A .dem file dropped anywhere on the window is opened too (mainwindow.ts).
//  - kill-zone.net: the match list of the kill-zone pug stats site; "Download and open" fetches the
//    match's HLTV demo into the download folder and opens it. The site is only contacted when the person
//    does something: opens this tab or presses "Refresh", or opens the dialog while this is its tab.
// The dialog opens on the tab used last, the first time on "On this PC". When the program shows it by
// itself at the start, that is no reason to contact the site.
import type { DemoEntry, ServerApiClient } from '../contract/modules.ts';
import type { OpenResult } from '../app/loaddemo.ts';
import { KillZoneApi, type KzJob, type KzMatch, type KzSite } from '../app/kzapi.ts';
import { errorText, formatBytes, formatDate, h, pickDemoFiles, setText } from './dom.ts';
import { DownloadLines, type DownloadLine } from './downloads.ts';
import { button, Dialog, ListView, messageBox, Tabs } from './widgets.ts';
import { desktop } from '../app/desktop.ts';

export interface DemoBrowserOptions {
  api: ServerApiClient;
  /** Opens a demo, and answers how that ended. */
  onOpen: (d: DemoEntry) => Promise<OpenResult>;
  onSettings: () => void;
  /** Called with a File chosen with the "Browse..." button. */
  onFile: (f: File, sidecar?: File) => void;
  /** The window has opened, and has closed again (`chosen`: a demo is being opened). */
  onShown?: () => void;
  onClosed?: (chosen: boolean) => void;
  /** The downloads, for the main window. None while this window shows them itself. */
  onDownloads?: (lines: DownloadLine[]) => void;
}

/** A download that runs, or has ended and was not looked at yet. */
interface Download {
  match: KzMatch;
  /** How far it is; null once it has ended. */
  job: KzJob | null;
  stop: AbortController;
  /** The window was closed since it began: the demo is offered and does not open by itself. */
  leftAlone: boolean;
  /** The demo, once it is there. */
  demo?: DemoEntry;
  /** Why it did not work. */
  failed?: string;
  /** The demo is being opened. */
  opening?: boolean;
}

/** The tab used last, 'pc' or 'kz'. (Versions before 3.2 kept a number under "kzds.openDemoTab"
 *  that was always the one of the kill-zone.net tab.) */
const TAB_KEY = 'kzds.openDemoTab.used';
const TAB_LOCAL = 0;
const TAB_KZ = 1;

function savedTab(): number {
  try { return localStorage.getItem(TAB_KEY) === 'kz' ? TAB_KZ : TAB_LOCAL; } catch { return TAB_LOCAL; }
}

const NO_DEMOS = 'The program looks in your Counter-Strike folder, in the download folder and in the demo folders of Settings. "Browse..." opens a demo from anywhere, and kill-zone.net has the demos of its matches.';

export class DemoBrowser {
  private dlg: Dialog;
  private tabs: Tabs;
  private opts: DemoBrowserOptions;
  private kz = new KillZoneApi();
  private openBtn: HTMLButtonElement;
  private pageBtn: HTMLButtonElement;
  private browseBtn: HTMLButtonElement;

  // On this PC
  private list: ListView<DemoEntry>;
  private status: HTMLElement;
  private filter: HTMLInputElement;
  private all: DemoEntry[] = [];

  // kill-zone.net
  private sites: KzSite[] = [];
  private site = 'nyc';
  private siteSelect: HTMLSelectElement;
  private kzList: ListView<KzMatch>;
  private kzStatus: HTMLElement;
  private kzFilter: HTMLInputElement;
  private kzAll: KzMatch[] = [];
  private kzLoaded = false;
  private kzReading = false;
  private downloads = new Map<string, Download>(); // by "site/id"
  private downloadLines = new DownloadLines();

  constructor(opts: DemoBrowserOptions) {
    this.opts = opts;
    this.dlg = new Dialog('Open Demo', { width: 760, height: 520, onClose: () => this.closed(false) });

    // ---------------------------------------------------------------- kill-zone.net tab
    this.kzList = new ListView<KzMatch>([
      { key: 'id', title: 'Match', width: 62, value: (m) => `#${m.id}`, sort: (m) => m.id, title_: (m) => m.pageUrl },
      { key: 'date', title: 'Date', width: 128, value: (m) => m.date, sort: (m) => m.date },
      { key: 'map', title: 'Map', value: (m) => m.map, sort: (m) => m.map.toLowerCase() },
      { key: 'score', title: 'Score', width: 70, align: 'center', value: (m) => `${m.scoreA} : ${m.scoreB}`, sort: (m) => m.scoreA + m.scoreB },
      { key: 'server', title: 'Server', width: 110, value: (m) => m.server, sort: (m) => m.server.toLowerCase() },
      { key: 'local', title: 'Demo', width: 96, value: (m) => this.kzState(m), sort: (m) => (m.localFile ? 1 : 0), title_: (m) => this.kzStateTitle(m) },
    ], {
      onSelect: () => this.updateButtons(),
      // a match on this PC opens at once; a download is a deliberate choice
      onActivate: (m) => void (m.localFile ? this.openMatch(m) : this.askDownload(m)),
      emptyText: 'No matches.',
      sortKey: 'id',
      sortAsc: false,
    });
    this.kzList.el.classList.add('demobrowser-list');
    this.kzStatus = h('div.vg-label-dim.demobrowser-status');
    this.kzFilter = h('input.vg-input.demobrowser-filter', { type: 'text', placeholder: 'Map or match #' });
    this.kzFilter.addEventListener('input', () => {
      if (this.kzLoaded) this.applyKzFilter(); else if (!this.kzReading) void this.refreshKz();
    });
    this.siteSelect = h('select.vg-select.demobrowser-site');
    this.siteSelect.addEventListener('change', () => { this.site = this.siteSelect.value; void this.refreshKz(); });
    const kzPanel = h('div.demobrowser-main', null,
      h('div.demobrowser-row', null,
        h('div.vg-field', null, h('label.vg-label', { style: 'width:auto' }, 'Site:'), this.siteSelect),
        h('div.vg-field', null, h('label.vg-label', { style: 'width:auto' }, 'Find:'), this.kzFilter)),
      this.kzList.el,
      this.kzStatus,
    );

    // ---------------------------------------------------------------- On this PC tab
    this.list = new ListView<DemoEntry>([
      { key: 'name', title: 'Demo', value: (d) => d.name.replace(/\.dem$/i, ''), sort: (d) => d.name.toLowerCase(), title_: (d) => d.path },
      { key: 'map', title: 'Map', width: 130, value: (d) => d.map || '?', sort: (d) => d.map.toLowerCase() },
      { key: 'date', title: 'Date', width: 130, value: (d) => formatDate(d.mtime), sort: (d) => d.mtime },
      { key: 'size', title: 'Size', width: 74, align: 'right', value: (d) => formatBytes(d.size), sort: (d) => d.size },
    ], {
      onSelect: () => this.updateButtons(),
      onActivate: (d) => void this.open(d),
      emptyText: 'No demos found on this PC.',
      sortKey: 'date',
      sortAsc: false,
    });
    this.list.el.classList.add('demobrowser-list');
    this.status = h('div.vg-label-dim.demobrowser-status');
    this.filter = h('input.vg-input.demobrowser-filter', { type: 'text', placeholder: 'Name or map' });
    this.filter.addEventListener('input', () => this.applyFilter());
    const localPanel = h('div.demobrowser-main', null,
      h('div.vg-field', null, h('label.vg-label', { style: 'width:auto' }, 'Find:'), this.filter),
      this.list.el,
      this.status,
    );

    // ---------------------------------------------------------------- tabs and buttons
    // a demo, or a demo and its .studio.json edits file picked together
    const fileInput = h('input', { type: 'file', accept: '.dem,.json', multiple: true, style: 'display:none' });
    fileInput.addEventListener('change', () => {
      const { dem, sidecar } = pickDemoFiles([...(fileInput.files ?? [])]);
      fileInput.value = '';
      if (dem) { this.close(true); opts.onFile(dem, sidecar); }
    });
    this.tabs = new Tabs('demobrowser-tabs');
    this.tabs.active = savedTab();
    this.tabs.add('On this PC', localPanel, () => this.tabShown(TAB_LOCAL));
    this.tabs.add('kill-zone.net', kzPanel, () => this.tabShown(TAB_KZ));

    this.openBtn = button('Open', () => this.activate(), { isDefault: true, cls: 'dlg-btn' });
    this.pageBtn = button('Match page', () => this.showMatchPage(), { cls: 'dlg-btn', title: 'Open the match stats in your web browser' });
    this.browseBtn = button('Browse...', () => fileInput.click(), { cls: 'dlg-btn', title: 'Open a .dem file from anywhere' });
    this.dlg.body.classList.add('demobrowser-body');
    this.dlg.body.insertBefore(this.tabs.el, this.dlg.buttons);
    this.dlg.body.insertBefore(this.downloadLines.el, this.dlg.buttons);
    this.dlg.buttons.append(
      button('Settings...', () => opts.onSettings(), { cls: 'dlg-btn', title: 'Game folder, demo folders, download and video folders' }),
      this.browseBtn,
      this.pageBtn,
      button('Refresh', () => void (this.tabs.active === TAB_KZ ? this.refreshKz(true) : this.refresh()), { cls: 'dlg-btn' }),
      h('span', { style: 'flex:1' }),
      this.openBtn,
      button('Cancel', () => this.close(), { cls: 'dlg-btn' }),
      fileInput,
    );
    this.updateButtons();
  }

  get isOpen(): boolean { return this.dlg.isOpen; }

  /** `atStart`: the program shows the window by itself, nobody has asked for anything yet. */
  async show(atStart = false): Promise<void> {
    if (!this.dlg.isOpen) {
      this.dlg.open();
      this.opts.onShown?.();
      this.showDownloads();
    }
    if (this.tabs.active === TAB_KZ) {
      this.kzList.el.focus();
      if (atStart) setText(this.kzStatus, 'Press "Refresh" to read the match list of kill-zone.net.');
      await Promise.all([atStart ? null : this.refreshKz(), this.refresh()]);
    } else {
      this.list.el.focus();
      await this.refresh();
    }
  }

  /** `chosen`: a demo is opened next (from here, or one dropped on the window). */
  close(chosen = false): void {
    if (!this.dlg.isOpen) return;
    this.dlg.close();
    this.closed(chosen);
  }

  private closed(chosen: boolean): void {
    // downloads go on, but none of them opens its demo by itself any more
    for (const d of this.downloads.values()) if (d.job) d.leftAlone = true;
    this.showDownloads();
    this.opts.onClosed?.(chosen);
  }

  /** Reload the "On this PC" list (also after settings change). */
  async refresh(): Promise<void> {
    setText(this.status, 'Looking for demos...');
    try {
      this.all = await this.opts.api.demos();
      this.applyFilter();
    } catch (err) {
      this.all = [];
      this.list.setRows([]);
      setText(this.status, errorText(err));
    }
  }

  /** A tab was clicked: it is the one the window opens on from now on. */
  private tabShown(idx: number): void {
    try { localStorage.setItem(TAB_KEY, idx === TAB_KZ ? 'kz' : 'pc'); } catch { /* storage off */ }
    if (idx === TAB_KZ && !this.kzLoaded && this.dlg.isOpen) void this.refreshKz();
    this.updateButtons();
  }

  private updateButtons(): void {
    if (!this.openBtn) return; // during construction
    const kzTab = this.tabs.active === TAB_KZ;
    this.pageBtn.hidden = !kzTab;
    if (kzTab) {
      const m = this.kzList.selected;
      const busy = !!m && !!this.running(m);
      setText(this.openBtn, m && !m.localFile ? 'Download and open' : 'Open');
      this.openBtn.disabled = !m || busy;
      this.pageBtn.disabled = !m;
    } else {
      setText(this.openBtn, 'Open');
      this.openBtn.disabled = !this.list.selected;
    }
  }

  private activate(): void {
    if (this.tabs.active === TAB_KZ) {
      if (this.kzList.selected) void this.openMatch(this.kzList.selected);
    } else if (this.list.selected) {
      void this.open(this.list.selected);
    }
  }

  /** Opens a demo. The offer of a download is used up once its demo is open, however that came. */
  private async open(d: DemoEntry): Promise<void> {
    const offers = [...this.downloads.values()].filter((x) => x.demo?.path === d.path);
    for (const x of offers) x.opening = true;
    this.close(true);
    this.showDownloads();
    const opened = await this.opts.onOpen(d) === 'open';
    for (const x of offers) { x.opening = false; if (opened) this.forget(x); }
    this.showDownloads();
  }

  private applyFilter(): void {
    const q = this.filter.value.trim().toLowerCase();
    const rows = q ? this.all.filter((d) => d.name.toLowerCase().includes(q) || d.map.toLowerCase().includes(q)) : this.all;
    this.list.setRows(rows, (a, b) => a.path === b.path);
    this.updateButtons();
    const total = this.all.reduce((s, d) => s + d.size, 0);
    setText(this.status, q
      ? `${rows.length} of ${this.all.length} demos match.`
      : this.all.length ? `${this.all.length} demo${this.all.length === 1 ? '' : 's'}, ${formatBytes(total)}.` : NO_DEMOS);
  }

  // ---------------------------------------------------------------- kill-zone.net

  private running(m: KzMatch): KzJob | null {
    return this.downloads.get(`${m.site}/${m.id}`)?.job ?? null;
  }

  private kzState(m: KzMatch): string {
    const job = this.running(m);
    if (job) {
      if (job.state === 'unpacking') return 'Unpacking...';
      return job.total > 0 ? `${Math.floor((job.received / job.total) * 100)}%` : formatBytes(job.received);
    }
    return m.localFile ? 'On this PC' : '';
  }

  private kzStateTitle(m: KzMatch): string {
    const job = this.running(m);
    return job && job.state === 'downloading' ? downloadSize(job) : '';
  }

  private siteHost(): string {
    const site = this.sites.find((s) => s.id === this.site);
    try { return site ? new URL(site.url).host : 'kill-zone.net'; } catch { return 'kill-zone.net'; }
  }

  /** The row object for a match in the current list (the list is replaced on every refresh). */
  private currentRow(m: KzMatch): KzMatch | undefined {
    return this.kzAll.find((x) => x.site === m.site && x.id === m.id);
  }

  private async refreshKz(force = false): Promise<void> {
    setText(this.kzStatus, 'Reading the match list...');
    this.kzStatus.title = '';
    this.kzReading = true;
    try {
      if (!this.sites.length) {
        this.sites = await this.kz.sites();
        this.siteSelect.replaceChildren(...this.sites.map((s) => h('option', { value: s.id }, s.name)));
        if (!this.sites.some((s) => s.id === this.site) && this.sites[0]) this.site = this.sites[0].id;
        this.siteSelect.value = this.site;
        this.siteSelect.disabled = this.sites.length < 2;
      }
      this.kzAll = await this.kz.matches(this.site, force);
      this.kzLoaded = true;
      this.applyKzFilter();
    } catch (err) {
      // keep the rows of the last good read, so a match on this PC can still be opened here
      this.kzLoaded = false;
      if (!this.kzAll.length) this.kzList.setRows([]);
      setText(this.kzStatus, `Could not read the match list from ${this.siteHost()}. Check your internet connection and press Refresh.`);
      this.kzStatus.title = errorText(err);
    } finally {
      this.kzReading = false;
    }
  }

  private applyKzFilter(): void {
    const q = this.kzFilter.value.trim().toLowerCase().replace(/^#/, '');
    const rows = q ? this.kzAll.filter((m) => m.map.toLowerCase().includes(q) || String(m.id) === q) : this.kzAll;
    this.kzList.setRows(rows, (a, b) => a.site === b.site && a.id === b.id);
    this.updateButtons();
    const have = this.kzAll.filter((m) => m.localFile).length;
    this.kzStatus.title = '';
    setText(this.kzStatus, q
      ? `${rows.length} of ${this.kzAll.length} matches.`
      : `${this.kzAll.length} match${this.kzAll.length === 1 ? '' : 'es'} on ${this.siteHost()}${have ? `, ${have} downloaded` : ''}.`);
  }

  private showMatchPage(): void {
    const m = this.kzList.selected;
    if (!m) return;
    const d = desktop();
    if (d) d.openExternal(m.pageUrl);
    else window.open(m.pageUrl, '_blank', 'noopener');
  }

  /** Double-click or Enter on a match that is not on this PC: ask before downloading it. */
  private async askDownload(m: KzMatch): Promise<void> {
    if (this.running(m)) return;
    const choice = await messageBox('Open Demo', `Download the demo of match #${m.id} (${m.map}) and open it?`, ['Download and open', 'Cancel']);
    // (also when another download has opened its demo meanwhile, which closes this window: then this one is offered)
    if (choice === 0) await this.openMatch(m);
  }

  private async openMatch(m: KzMatch): Promise<void> {
    if (this.running(m)) return;
    if (m.localFile) {
      void this.open(await this.entryFor(m.localFile, m));
      return;
    }
    const d: Download = {
      match: m, stop: new AbortController(), leftAlone: !this.dlg.isOpen,
      job: { id: '', site: m.site, match: m.id, state: 'downloading', received: 0, total: 0, file: null, error: null },
    };
    // (what was left of an earlier try is over)
    this.downloads.set(`${m.site}/${m.id}`, d);
    this.showDownloads();
    this.updateButtons();
    let stopped = false;
    try {
      const file = await this.kz.fetchDemo(m.site, m.id, (job) => {
        if (d.stop.signal.aborted) return; // it says that it is being stopped until it is
        d.job = job;
        this.showDownloads();
        // the list may have been read again since the download started: update the row shown now
        const row = this.currentRow(m);
        if (row) this.kzList.refreshRow(row);
      }, d.stop.signal);
      m.localFile = file;
      const row = this.currentRow(m);
      if (row) row.localFile = file;
      void this.refresh();
      d.demo = await this.entryFor(file, m);
    } catch (err) {
      // Stop here (AbortError), or the server stopped the job ("Stopped.")
      stopped = (err as Error)?.name === 'AbortError' || /^stopped\.?$/i.test(errorText(err).trim());
      if (stopped) this.forget(d); else d.failed = errorText(err);
    }
    d.job = null;
    this.applyKzFilter();
    if (stopped) setText(this.kzStatus, `Match #${m.id}: download stopped.`);
    // the person may have gone on with something else, or pressed Stop a moment too late: then the demo is offered, not opened
    if (d.demo && !d.leftAlone && !d.stop.signal.aborted && this.dlg.isOpen) await this.open(d.demo);
    else this.showDownloads();
  }

  private forget(d: Download): void {
    const key = `${d.match.site}/${d.match.id}`;
    if (this.downloads.get(key) === d) this.downloads.delete(key);
  }

  /** The lines about the downloads, in this window or in the main window. */
  private showDownloads(): void {
    const lines = [...this.downloads].filter(([, d]) => !d.opening).map(([key, d]): DownloadLine => {
      const m = d.match, close = () => { this.forget(d); this.showDownloads(); };
      if (d.job) {
        const stopping = d.stop.signal.aborted, unpacking = d.job.state === 'unpacking';
        return {
          key,
          text: stopping ? `Stopping the download of match #${m.id}...` : unpacking ? `Unpacking match #${m.id} (${m.map})...` : `Downloading match #${m.id} (${m.map}): ${downloadSize(d.job)}`,
          progress: unpacking ? 1 : d.job.total > 0 ? d.job.received / d.job.total : 0,
          stop: stopping ? undefined : () => { d.stop.abort(); this.showDownloads(); },
        };
      }
      if (d.demo) return { key, text: `Match #${m.id} (${m.map}) is downloaded.`, open: () => void this.open(d.demo!), close };
      return { key, text: `Match #${m.id} (${m.map}) could not be downloaded: ${d.failed}`, close };
    });
    this.downloadLines.show(this.dlg.isOpen ? lines : []);
    this.opts.onDownloads?.(this.dlg.isOpen ? [] : lines);
  }

  /** The demo list entry for a downloaded file (falls back to what the match list knows). */
  private async entryFor(file: string, m: KzMatch): Promise<DemoEntry> {
    const norm = (p: string) => p.replace(/\//g, '\\').toLowerCase();
    let hit = this.all.find((d) => norm(d.path) === norm(file));
    if (!hit) {
      try { this.all = await this.opts.api.demos(); } catch { /* use the fallback */ }
      hit = this.all.find((d) => norm(d.path) === norm(file));
    }
    return hit ?? { name: file.split(/[\\/]/).pop() ?? file, path: file, size: 0, mtime: Date.now(), map: m.map };
  }
}

/** "12.3 of 87.6 MB" once the size is known (job.total), before that what has arrived ("12.3 MB"). */
export function downloadSize(job: Pick<KzJob, 'received' | 'total'>): string {
  const MB = 1024 * 1024;
  if (!(job.total > 0)) return formatBytes(job.received);
  if (job.total < MB) return `${formatBytes(job.received)} of ${formatBytes(job.total)}`;
  return `${(job.received / MB).toFixed(1)} of ${(job.total / MB).toFixed(1)} MB`;
}
