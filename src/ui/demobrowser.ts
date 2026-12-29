// "Open Demo" dialog. Its tabs:
//  - On this PC: the demos from /api/demos (game folder, demo folders, downloads), sortable,
//    double-click to open. A .dem file dropped anywhere on the window is opened too (mainwindow.ts).
//  - one for each web site with demos (sitetab.ts), also those the person added with "Add a site...".
//    "Download and open" fetches a demo into the download folder and opens it. A site is only contacted
//    when the person does something: opens its tab or presses "Refresh", or opens the dialog while this
//    is its tab.
// The dialog opens on the tab used last, the first time on "On this PC". When the program shows it by
// itself at the start, that is no reason to contact a site.
import type { DemoEntry, ServerApiClient } from '../contract/modules.ts';
import type { DemoSite, SiteDemo, SiteJob } from '../contract/sites.ts';
import type { OpenResult } from '../app/loaddemo.ts';
import { SAMPLE } from '../app/sample.ts';
import { type Answer, type Fetched, SitesApi } from '../app/sitesapi.ts';
import { desktop } from '../app/desktop.ts';
import { askForSite } from './addsite.ts';
import { errorText, formatBytes, formatDate, h, pickDemoFiles, setText } from './dom.ts';
import { DownloadLines, type DownloadLine } from './downloads.ts';
import { downloadSize, SiteTab } from './sitetab.ts';
import { askWhich } from './whichdemo.ts';
import { button, Dialog, ListView, messageBox, Tabs } from './widgets.ts';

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
  of: SiteDemo;
  /** How far it is; null once it has ended. */
  job: SiteJob | null;
  stop: AbortController;
  /** The window was closed since it began: the demo is offered and does not open by itself. */
  leftAlone: boolean;
  /** The demo, once it is there, and how many came in the same file. */
  demo?: DemoEntry;
  others?: number;
  /** The page about it has several downloads, and the person has to say which one it is. */
  asks?: Extract<Fetched, { state: 'asks' }>;
  /** Why it did not work. */
  failed?: string;
  /** The demo is being opened, or the person is being asked: no line for it. */
  opening?: boolean;
}

/** The tab used last: 'pc', or the id of a site. (Up to 3.3 there was one site, kept as 'kz'; it still is, for
 *  who goes back to such a version. Versions before 3.2 kept a number under "kzds.openDemoTab" that was
 *  always the one of its tab.) */
const TAB_KEY = 'kzds.openDemoTab.used';
const PC = 'pc';

function savedTab(): string {
  try { const t = localStorage.getItem(TAB_KEY) || PC; return t === 'kz' ? 'nyc' : t; } catch { return PC; }
}

const NO_DEMOS = 'You have no demos here yet. The program looks in your Counter-Strike folder, in the download folder and in the demo folders of Settings. "Browse..." opens a demo from anywhere, and the other tabs have the demos of web sites.';

const keyOf = (d: SiteDemo): string => `${d.site}/${d.id}`;
/** "match #69 (de_dust2)"; the map only when the name does not say it. */
const called = (d: SiteDemo): string => (d.map && !d.name.toLowerCase().includes(d.map.toLowerCase()) ? `${d.name} (${d.map})` : d.name);
/** The same at the beginning of a sentence. */
const Called = (d: SiteDemo): string => called(d).replace(/^match /, 'Match ');

export class DemoBrowser {
  private dlg: Dialog;
  private tabs: Tabs;
  private opts: DemoBrowserOptions;
  private api = new SitesApi();
  private openBtn: HTMLButtonElement;
  private pageBtn: HTMLButtonElement;
  private browseBtn: HTMLButtonElement;

  // On this PC
  private list: ListView<DemoEntry>;
  private status: HTMLElement;
  private filter: HTMLInputElement;
  private all: DemoEntry[] = [];

  // the web sites
  private sites = new Map<string, SiteTab>();
  /** Their tabs are there. */
  private ready: Promise<void>;
  private shownBefore = false;
  private downloads = new Map<string, Download>(); // by keyOf
  /** "Add a site" is open. */
  private adding: AbortController | null = null;
  /** "Which download is it?" is open. */
  private asking: AbortController | null = null;
  private downloadLines = new DownloadLines();

  constructor(opts: DemoBrowserOptions) {
    this.opts = opts;
    this.dlg = new Dialog('Open Demo', { width: 760, height: 520, onClose: () => this.closed(false) });

    // ---------------------------------------------------------------- On this PC tab
    this.list = new ListView<DemoEntry>([
      { key: 'name', title: 'Demo', value: (d) => d.name.replace(/\.dem$/i, ''), sort: (d) => d.name.toLowerCase(), title_: (d) => d.path },
      { key: 'map', title: 'Map', width: 130, value: (d) => d.map || '?', sort: (d) => d.map.toLowerCase() },
      { key: 'date', title: 'Date', width: 130, value: (d) => (d.mtime ? formatDate(d.mtime) : ''), sort: (d) => d.mtime },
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
    this.tabs = new Tabs('demobrowser-tabs', button('Add a site...', () => void this.addSite(), { cls: 'demobrowser-add', title: 'Add another web site that has demos' }));
    this.tabs.active = savedTab();
    this.tabs.add(PC, 'On this PC', localPanel, () => this.tabShown(PC));
    this.ready = this.loadSites();

    this.openBtn = button('Open', () => this.activate(), { isDefault: true, cls: 'dlg-btn' });
    this.pageBtn = button('Web page', () => this.showPage(), { cls: 'dlg-btn' });
    this.browseBtn = button('Browse...', () => fileInput.click(), { cls: 'dlg-btn', title: 'Open a .dem file from anywhere' });
    this.dlg.body.classList.add('demobrowser-body');
    this.dlg.body.insertBefore(this.tabs.el, this.dlg.buttons);
    this.dlg.body.insertBefore(this.downloadLines.el, this.dlg.buttons);
    this.dlg.buttons.append(
      button('Settings...', () => opts.onSettings(), { cls: 'dlg-btn', title: 'Game folder, demo folders, download and video folders' }),
      this.browseBtn,
      this.pageBtn,
      button('Refresh', () => void (this.siteTab?.read('refresh') ?? this.refresh()), { cls: 'dlg-btn' }),
      h('span', { style: 'flex:1' }),
      this.openBtn,
      button('Cancel', () => this.close(), { cls: 'dlg-btn' }),
      fileInput,
    );
    this.updateButtons();
  }

  get isOpen(): boolean { return this.dlg.isOpen; }

  /** The site whose tab shows, null on "On this PC". */
  private get siteTab(): SiteTab | null { return this.sites.get(this.tabs.active) ?? null; }

  /** `atStart`: the program shows the window by itself, nobody has asked for anything yet. */
  async show(atStart = false): Promise<void> {
    if (!this.dlg.isOpen) {
      this.dlg.open();
      this.opts.onShown?.();
      this.showDownloads();
      // (at the start another program can have had the list of sites open)
      if (this.shownBefore) void this.ready.then(() => this.loadSites());
      this.shownBefore = true;
    }
    await this.ready;
    const site = this.siteTab;
    if (site) {
      site.focus();
      if (atStart) site.say(`Press "Refresh" to read the list of ${site.site.name}.`);
      await Promise.all([atStart ? null : site.read(), this.refresh()]);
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
    this.adding?.abort();
    this.asking?.abort();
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
  private tabShown(key: string): void {
    try { localStorage.setItem(TAB_KEY, key === 'nyc' ? 'kz' : key); } catch { /* storage off */ }
    if (this.dlg.isOpen) this.siteTab?.shown();
    this.updateButtons();
  }

  private async loadSites(): Promise<void> {
    try { this.setSites(await this.api.sites()); } catch (err) { console.warn('[sites]', errorText(err)); if (!this.sites.size) this.setSites([]); }
  }

  /** One tab for each site. */
  private setSites(sites: DemoSite[]): void {
    for (const id of [...this.sites.keys()]) if (!sites.some((s) => s.id === id)) { this.sites.delete(id); this.tabs.remove(id); }
    for (const site of sites) {
      const there = this.sites.get(site.id);
      if (there) { there.rename(site.name); this.tabs.setTitle(site.id, site.name); continue; }
      const tab = new SiteTab(site, {
        api: this.api,
        inView: () => this.dlg.isOpen && this.tabs.active === site.id,
        job: (d) => this.downloads.get(keyOf(d))?.job ?? null,
        onSelect: () => this.updateButtons(),
        // a demo on this PC opens at once; a download is a deliberate choice
        onActivate: (d) => void (d.localFile ? this.openSiteDemo(d) : this.askDownload(d)),
        onRemove: () => void this.removeSite(tab.site),
      });
      this.sites.set(site.id, tab);
      this.tabs.add(site.id, site.name, tab.panel, () => this.tabShown(site.id), site.url);
    }
    if (!this.tabs.has(this.tabs.active)) this.tabs.turnTo(PC);
    this.updateButtons();
  }

  private async addSite(): Promise<void> {
    this.adding = new AbortController();
    const added = await askForSite(this.api, this.adding.signal);
    this.adding = null;
    if (!added) return;
    if ('demo' in added) { await this.openSiteDemo(added.demo); return; }
    this.setSites(added.sites);
    this.tabs.show(added.site.id);
    if (this.dlg.isOpen) this.siteTab?.focus();
  }

  private async removeSite(site: DemoSite): Promise<void> {
    const text = `Remove ${site.name} from this window? The demos you downloaded stay on this PC, and "Add a site..." brings the site back.`;
    if (await messageBox('Open Demo', text, ['Remove', 'Cancel']) !== 0) return;
    try { this.setSites(await this.api.remove(site.id)); } catch (err) { this.sites.get(site.id)?.say(errorText(err)); return; }
    if (this.dlg.isOpen) this.list.el.focus();
  }

  private updateButtons(): void {
    if (!this.openBtn) return; // during construction
    const site = this.siteTab;
    this.pageBtn.hidden = !site;
    if (site) {
      const d = site.selected;
      setText(this.pageBtn, site.site.matches ? 'Match page' : 'Web page');
      this.pageBtn.title = site.site.matches ? 'Open the page about the match in your web browser' : 'Open the page of the site that has this demo in its list, in your web browser';
      setText(this.openBtn, d && !d.localFile ? 'Download and open' : 'Open');
      this.openBtn.disabled = !d || !!this.downloads.get(keyOf(d))?.job;
      this.pageBtn.disabled = !d;
    } else {
      setText(this.openBtn, 'Open');
      this.openBtn.disabled = !this.list.selected;
    }
  }

  private activate(): void {
    const site = this.siteTab;
    if (site) {
      if (site.selected) void this.openSiteDemo(site.selected);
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
    // (who has no demo yet finds the sample match here)
    const demos = this.all.length ? this.all : [SAMPLE];
    const rows = q ? demos.filter((d) => d.name.toLowerCase().includes(q) || d.map.toLowerCase().includes(q)) : demos;
    this.list.setRows(rows, (a, b) => a.path === b.path);
    this.updateButtons();
    const total = this.all.reduce((s, d) => s + d.size, 0);
    setText(this.status, !this.all.length ? NO_DEMOS : q
      ? `${rows.length} of ${this.all.length} demos match.`
      : `${this.all.length} demo${this.all.length === 1 ? '' : 's'}, ${formatBytes(total)}.`);
  }

  // ---------------------------------------------------------------- demos of web sites

  private showPage(): void {
    const page = this.siteTab?.selected?.page;
    if (!page) return;
    const d = desktop();
    if (d) d.openExternal(page);
    else window.open(page, '_blank', 'noopener');
  }

  /** Double-click or Enter on a demo that is not on this PC: ask before downloading it. */
  private async askDownload(d: SiteDemo): Promise<void> {
    if (this.downloads.get(keyOf(d))?.job) return;
    const choice = await messageBox('Open Demo', `Download ${called(d)}${d.size ? ` (${formatBytes(d.size)})` : ''} and open it?`, ['Download and open', 'Cancel']);
    // (also when another download has opened its demo meanwhile, which closes this window: then this one is offered)
    if (choice === 0) await this.openSiteDemo(d);
  }

  /** `answer`: the download that the person picked on the page about the demo. */
  private async openSiteDemo(of: SiteDemo, answer?: Answer): Promise<void> {
    if (this.downloads.get(keyOf(of))?.job) return;
    if (of.localFile) {
      const entry = await this.entryFor(of.localFile, of);
      // (looking for it can take a while, and the window may have been closed meanwhile)
      if (this.dlg.isOpen) void this.open(entry);
      return;
    }
    const d: Download = {
      of, stop: new AbortController(), leftAlone: !this.dlg.isOpen,
      job: { id: '', site: of.site, demo: of.id, state: 'downloading', received: 0, total: 0, file: null, made: [], others: 0, error: null },
    };
    // (what was left of an earlier try is over)
    this.downloads.set(keyOf(of), d);
    this.showDownloads();
    this.updateButtons();
    const tab = () => this.sites.get(of.site);
    let stopped = false;
    try {
      const got = await this.api.fetchDemo(of.site, of.id, (job) => {
        if (d.stop.signal.aborted) return; // it says that it is being stopped until it is
        d.job = job;
        this.showDownloads();
        tab()?.update(of);
      }, d.stop.signal, answer);
      if (got.state === 'asks') d.asks = got;
      else {
        const { file, made, others } = got;
        // (a picked one is not the demo of the row for good: the next time the program asks again)
        if (!answer) of.localFile = file;
        for (const m of made) for (const t of this.sites.values()) t.lost(m, m === file ? of : null);
        tab()?.update(of, answer ? undefined : file);
        await this.refresh();
        d.demo = await this.entryFor(file, of);
        d.others = others;
      }
    } catch (err) {
      // Stop here (AbortError), or the server stopped the job ("Stopped.")
      stopped = (err as Error)?.name === 'AbortError' || /^stopped\.?$/i.test(errorText(err).trim());
      if (stopped) this.forget(d); else d.failed = errorText(err);
    }
    d.job = null;
    tab()?.showRows();
    if (stopped) tab()?.say(`${Called(of)}: download stopped.`);
    // the person may have gone on with something else, or pressed Stop a moment too late: then the demo is offered, not opened
    if (d.demo && !d.leftAlone && !d.stop.signal.aborted && this.dlg.isOpen) { await this.openDownloaded(d); return; }
    this.showDownloads();
    if (d.asks && !d.leftAlone && !d.stop.signal.aborted && this.dlg.isOpen) await this.ask(d);
  }

  /** The person says which download on the page about a demo it is. (One question at a time: the others wait as lines.) */
  private async ask(d: Download): Promise<void> {
    if (this.asking || !d.asks) return;
    const gone = this.asking = new AbortController();
    d.opening = true;
    if (!this.dlg.isOpen) { void this.show(); await this.ready; }
    this.showDownloads();
    const { id: job, choices, likely } = d.asks, n = await askWhich(called(d.of), choices, !!likely, gone.signal);
    this.asking = null;
    d.opening = false;
    if (n !== null) { await this.openSiteDemo(d.of, { job, n }); return; }
    // ("Cancel" is an answer too. When this window went away because another demo opened, the question is still there as a line.)
    if (!gone.signal.aborted) this.forget(d);
    this.showDownloads();
  }

  /** Opens a downloaded demo. When its file had several, the person chooses one in the list of this PC. */
  private async openDownloaded(d: Download): Promise<void> {
    if (!d.others) { await this.open(d.demo!); return; }
    this.forget(d);
    this.showDownloads();
    this.tabs.show(PC);
    if (!this.dlg.isOpen) await this.show();
    this.filter.value = '';
    this.list.sortBy('date', false);
    this.applyFilter();
    this.list.select(this.all.find((x) => x.path === d.demo!.path) ?? null, true);
    setText(this.status, `${Called(d.of)} had ${d.others + 1} demos in it. One of them is marked, the others are in this list too.`);
  }

  private forget(d: Download): void {
    if (this.downloads.get(keyOf(d.of)) === d) this.downloads.delete(keyOf(d.of));
  }

  /** The lines about the downloads, in this window or in the main window. */
  private showDownloads(): void {
    const lines = [...this.downloads].filter(([, d]) => !d.opening).map(([key, d]): DownloadLine => {
      const close = () => { this.forget(d); this.showDownloads(); };
      if (d.job) {
        const stopping = d.stop.signal.aborted, unpacking = d.job.state === 'unpacking';
        return {
          key,
          text: stopping ? `Stopping the download of ${called(d.of)}...` : unpacking ? `Unpacking ${called(d.of)}...` : `Downloading ${called(d.of)}: ${downloadSize(d.job)}`,
          progress: unpacking ? 1 : d.job.total > 0 ? d.job.received / d.job.total : 0,
          stop: stopping ? undefined : () => { d.stop.abort(); this.showDownloads(); },
        };
      }
      if (d.demo) return { key, text: `${Called(d.of)} is downloaded.`, open: () => void this.openDownloaded(d), close };
      if (d.asks) return { key, text: `${Called(d.of)}: the program cannot tell which download on its page it is.`, choose: () => void this.ask(d), close };
      return { key, text: `${Called(d.of)} could not be downloaded: ${d.failed}`, close };
    });
    this.downloadLines.show(this.dlg.isOpen ? lines : []);
    this.opts.onDownloads?.(this.dlg.isOpen ? [] : lines);
  }

  /** The demo list entry for a downloaded file (falls back to what the site says). */
  private async entryFor(file: string, of: SiteDemo): Promise<DemoEntry> {
    const norm = (p: string) => p.replace(/\//g, '\\').toLowerCase();
    let hit = this.all.find((d) => norm(d.path) === norm(file));
    if (!hit) {
      try { this.all = await this.opts.api.demos(); } catch { /* use the fallback */ }
      hit = this.all.find((d) => norm(d.path) === norm(file));
    }
    return hit ?? { name: file.split(/[\\/]/).pop() ?? file, path: file, size: 0, mtime: Date.now(), map: of.map };
  }
}
