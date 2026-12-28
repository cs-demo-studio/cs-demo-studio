// One web site in the Open Demo window: the list of its demos, what is looked for in it, and how far it
// was read. The site is only asked when the person does something: opens its tab or presses "Refresh".
// A list of several pages is read page by page while its tab shows, so the first demos are there at once.
import type { DemoSite, SiteDemo, SiteJob, SiteList } from '../contract/sites.ts';
import type { SitesApi } from '../app/sitesapi.ts';
import { errorText, formatBytes, h, setText } from './dom.ts';
import { button, type Column, ListView, messageBox } from './widgets.ts';

export interface SiteTabOptions {
  api: SitesApi;
  /** Whether the person sees this tab right now. */
  inView: () => boolean;
  /** The download of a demo that runs right now. */
  job: (d: SiteDemo) => SiteJob | null;
  onSelect: () => void;
  /** Double-click or Enter. */
  onActivate: (d: SiteDemo) => void;
  onRemove: () => void;
}

/** So many pages are read without a click. */
const PAGES = 10;

/** When each demo was recorded, for sorting. Some have no date that the program can read ("Today", "3 hours ago"): they stay where the
 *  site has them, which is on top of a list with the newest first. */
export function momentsOf(demos: readonly SiteDemo[]): Map<string, string> {
  const dated = demos.filter((d) => d.date), out = new Map<string, string>();
  const oldestFirst = dated.length > 1 && dated[0].date < dated[dated.length - 1].date ? demos : [...demos].reverse();
  let last = ' ';
  // ("~" stands behind every digit, and a space before them)
  oldestFirst.forEach((d, i) => { if (d.date) last = d.date; out.set(d.id, d.date || `${last}~${String(i).padStart(6, '0')}`); });
  return out;
}

export class SiteTab {
  readonly site: DemoSite;
  readonly panel: HTMLElement;
  private o: SiteTabOptions;
  private list: ListView<SiteDemo>;
  private status = h('div.vg-label-dim.demobrowser-status');
  private moreBtn = button('Read more', () => void (this.maybe ? this.readMaybe(this.maybe) : this.read('more')), { title: 'Read the next pages of the list' });
  private filter: HTMLInputElement;
  private all: SiteDemo[] = [];
  /** What the column "Date" sorts by. */
  private moments = new Map<string, string>();
  /** The list was read, and there is more of it. */
  private loaded = false;
  private more = false;
  /** A link that may lead to more of it. */
  private maybe: SiteList['maybe'];
  /** Pages that were read since the list was read anew, and so many are read without another click. */
  private pages = 0;
  private limit = PAGES;
  /** Tells the reading that goes on from one that is over. */
  private turn = 0;
  private reading = false;

  constructor(site: DemoSite, o: SiteTabOptions) {
    this.site = { ...site };
    this.o = o;
    const state: Column<SiteDemo> = { key: 'local', title: 'Download', width: 96, value: (d) => this.stateOf(d), sort: (d) => (d.localFile ? 1 : 0), title_: (d) => this.progressOf(d) };
    this.list = new ListView<SiteDemo>(site.matches ? [
      { key: 'id', title: 'Match', width: 62, value: (d) => (d.match ? `#${d.match.id}` : ''), sort: (d) => d.match?.id ?? 0, title_: (d) => d.page },
      { key: 'date', title: 'Date', width: 128, value: (d) => d.date, sort: (d) => d.date },
      { key: 'map', title: 'Map', value: (d) => d.map, sort: (d) => d.map.toLowerCase() },
      { key: 'score', title: 'Score', width: 70, align: 'center', value: (d) => (d.match ? `${d.match.scoreA} : ${d.match.scoreB}` : ''), sort: (d) => (d.match ? d.match.scoreA + d.match.scoreB : 0) },
      { key: 'server', title: 'Server', width: 110, value: (d) => d.match?.server ?? '', sort: (d) => (d.match?.server ?? '').toLowerCase() },
      state,
    ] : [
      { key: 'name', title: 'Demo', value: (d) => d.name, sort: (d) => d.name.toLowerCase(), title_: (d) => d.name },
      { key: 'map', title: 'Map', width: 130, value: (d) => d.map, sort: (d) => d.map.toLowerCase(), title_: (d) => d.map },
      { key: 'date', title: 'Date', width: 128, value: (d) => d.date, sort: (d) => this.moments.get(d.id) ?? d.date },
      { key: 'size', title: 'Size', width: 74, align: 'right', value: (d) => (d.size ? formatBytes(d.size) : ''), sort: (d) => d.size },
      state,
    ], {
      onSelect: () => o.onSelect(),
      onActivate: (d) => o.onActivate(d),
      emptyText: site.matches ? 'No matches.' : 'No demos.',
      sortKey: site.matches ? 'id' : 'date',
      sortAsc: false,
    });
    this.list.el.classList.add('demobrowser-list');
    this.filter = h('input.vg-input.demobrowser-filter', { type: 'text', placeholder: site.matches ? 'Map or match #' : 'Name, map or date' });
    this.filter.addEventListener('input', () => { if (this.loaded || this.all.length) this.showRows(); else if (!this.reading) void this.read(); });
    this.panel = h('div.demobrowser-main', null,
      h('div.demobrowser-row', null,
        h('div.vg-field', null, h('label.vg-label', { style: 'width:auto' }, 'Find:'), this.filter),
        h('span', { style: 'flex:1' }),
        button('Remove site', () => o.onRemove(), { title: 'Take this site out of this window' })),
      this.list.el,
      h('div.demobrowser-row', null, this.status, h('span', { style: 'flex:1' }), this.moreBtn));
    this.moreBtn.hidden = true;
  }

  get selected(): SiteDemo | null { return this.list.selected; }
  focus(): void { this.list.el.focus(); }
  say(text: string): void { setText(this.status, text); }
  /** Another list of the same host came or went, so the tab has another name. */
  rename(name: string): void {
    if (name === this.site.name) return;
    this.site.name = name;
    if (this.loaded) this.showRows();
  }

  /** The tab was opened: reads the list, or goes on where it stopped when the tab was left. */
  shown(): void { if (!this.reading && (!this.loaded || (this.more && this.moreBtn.hidden))) void this.read(); }

  /** Reads the list, page by page. `refresh`: also when it was read a moment ago; `more`: goes on behind
   *  what is there, also after so many pages. */
  async read(how: 'known' | 'refresh' | 'more' | 'trust' = 'known'): Promise<void> {
    const mine = ++this.turn;
    this.reading = true;
    this.moreBtn.hidden = true;
    // (the end of a list that is known is only looked at once more)
    const on = how === 'more' || how === 'trust';
    if (on || (how === 'known' && this.loaded && !this.more)) this.limit = this.pages + PAGES;
    let got = false;
    try {
      this.say(on ? `${this.count()} so far. Reading on...` : 'Reading the list...');
      for (let next = how; ; next = 'more') {
        const r: SiteList = next === 'trust' ? await this.o.api.trust(this.site.id) : await this.o.api.demos(this.site.id, next);
        if (mine !== this.turn) return;
        // (a list that got shorter begins anew)
        if (next === 'refresh' || !this.pages || (next === 'known' && r.demos.length < this.all.length)) { this.pages = 1; this.limit = PAGES; } else if (next === 'more' || next === 'trust') this.pages++;
        got = this.loaded = true;
        this.all = r.demos;
        this.moments = momentsOf(r.demos);
        this.more = r.more;
        this.maybe = r.more ? undefined : r.maybe;
        this.showRows();
        this.moreBtn.hidden = !this.maybe;
        if (!r.more || !this.o.inView()) break;
        if (this.pages >= this.limit) { this.moreBtn.hidden = false; break; }
        this.say(`${this.count()} so far. Reading on...`);
      }
      this.reading = false;
      this.showRows();
    } catch (err) {
      if (mine !== this.turn) return;
      this.reading = false;
      // the rows of the last good read stay, so a demo on this PC can still be opened here
      if (got || on) { this.moreBtn.hidden = !this.more && !this.maybe; this.say(`${this.count()} so far. ${errorText(err)}`); return; }
      this.loaded = false;
      if (!this.all.length) this.list.setRows([]);
      this.say(errorText(err));
    }
  }

  /** The program opens such a link only when the person says so: on the page of a server it can also start or stop something. */
  private async readMaybe(link: { name: string; url: string }): Promise<void> {
    const u = new URL(link.url), text = `Is "${link.name}" the next page of this list? The link leads to ${u.host}${u.pathname}${u.search}. The program cannot tell, and on the page of a game server such a link can also do something else.`;
    // ("Cancel" has the keyboard: the Enter that pressed "Read more" may still be held down)
    if (await messageBox('Open Demo', text, ['Cancel', 'Read it']) === 1) await this.read('trust');
  }

  /** What was found for "Find", and how much there is. */
  showRows(): void {
    const q = this.filter.value.trim().toLowerCase();
    const found = (d: SiteDemo): boolean => (d.match ? d.map.toLowerCase().includes(q) || String(d.match.id) === q.replace(/^#/, '') : `${d.name} ${d.map} ${d.date}`.toLowerCase().includes(q));
    const rows = q ? this.all.filter(found) : this.all;
    this.list.setRows(rows, (a, b) => a.id === b.id);
    this.o.onSelect();
    if (this.reading) return;
    const have = this.all.filter((d) => d.localFile).length;
    this.say(q ? `${rows.length} of ${this.count()}.` : `${this.count()} on ${this.site.name}${this.more ? ' so far' : ''}${have ? `, ${have} downloaded` : ''}.${this.maybe ? ' There may be more.' : ''}`);
  }

  private count(): string {
    const n = this.all.length;
    return this.site.matches ? `${n} match${n === 1 ? '' : 'es'}` : `${n} demo${n === 1 ? '' : 's'}`;
  }

  /** A download goes on or has ended (`file`: with the demo): the row shows it. (The list may have been
   *  read again since the download began, so the row is looked up.) */
  update(d: SiteDemo, file?: string): void {
    const row = this.all.find((x) => x.id === d.id);
    if (!row) return;
    if (file) row.localFile = file;
    this.list.refreshRow(row);
  }

  /** A new file has this name now: the demos that were in it before are gone. */
  lost(file: string, but: SiteDemo | null): void {
    for (const d of this.all) if (d.localFile?.toLowerCase() === file.toLowerCase() && (d.site !== but?.site || d.id !== but?.id)) { d.localFile = null; this.list.refreshRow(d); }
  }

  private stateOf(d: SiteDemo): string {
    const job = this.o.job(d);
    if (!job) return d.localFile ? 'On this PC' : '';
    if (job.state === 'unpacking') return 'Unpacking...';
    return job.total > 0 ? `${Math.floor((job.received / job.total) * 100)}%` : formatBytes(job.received);
  }

  private progressOf(d: SiteDemo): string {
    const job = this.o.job(d);
    return job?.state === 'downloading' ? downloadSize(job) : '';
  }
}

/** "12.3 of 87.6 MB" once the size is known (job.total), before that what has arrived ("12.3 MB"). */
export function downloadSize(job: Pick<SiteJob, 'received' | 'total'>): string {
  const MB = 1024 * 1024;
  if (!(job.total > 0)) return formatBytes(job.received);
  if (job.total < MB) return `${formatBytes(job.received)} of ${formatBytes(job.total)}`;
  return `${(job.received / MB).toFixed(1)} of ${(job.total / MB).toFixed(1)} MB`;
}
