// The render queue at work: the list the Export screen shows, kept in storage, and "Render all",
// which renders the waiting entries one after another under one progress dialog.
//
// An entry is rendered from its own frozen job (./queue.ts), never from the project, so the
// project may have changed since, or belong to another demo. An entry of a demo that is not open
// has that demo opened first; that happens between two exports, when no export is running (a
// demo cannot be opened during one). The entries of the open demo go first, so a demo is loaded
// once. A demo that was dropped into the window has no path to open it from: its entries are
// passed over until it is the open demo again. When the run is over the demo that was open before
// it is opened again.
//
// The game records over a file of the same name, so an entry also knows what is in its demo
// (QueueEntry.demoKey): when another one has that place now, the entry fails and says so.
//
// For Windows a run is one piece of work from its first moment to its last, also while the next demo
// loads (desktop().setBusy): the PC stays awake, and closing the program asks first.
import type { StudioApp } from '../app/app.ts';
import { desktop } from '../app/desktop.ts';
import { demoIsLoading, openDemo, type DemoSource } from '../app/loaddemo.ts';
import { clearEl, el, Modal, Progress, statusText, vgButton } from '../clips/dom.ts';
import { exportJob } from '../clips/exporter.ts';
import type { DemoEntry } from '../contract/modules.ts';
import type { DemoId } from '../core/demoid.ts';
import { demoExportName, FrameThumb, saveDemoParts } from '../highlights/exportdialog.ts';
import type { Project } from '../highlights/project.ts';
import {
  blockedReason, countState, demoIsOpen, entryMakes, isItsDemo, makeEntry, moveEntry, nextToRender, otherDemoText, patchEntry, removeEntry, requeue, runSummary,
  withoutDone, type OpenDemo, type QueueEntry,
} from './queue.ts';
import { QueueStore } from './queuestore.ts';

const isAbort = (err: unknown): boolean => (err as Error)?.name === 'AbortError';
const messageOf = (err: unknown): string => String((err as Error)?.message ?? err);

export class ExportQueue {
  /** The entries in the order they are rendered. Replaced, never changed in place. */
  entries: QueueEntry[] = [];
  /** "Render all" is going. */
  running = false;
  /** Resolves when the saved queue is in, or could not be read for a while. */
  readonly loaded: Promise<void>;

  private app: StudioApp;
  private project: Project;
  private store: QueueStore;
  private listeners = new Set<() => void>();
  private ctrl: AbortController | null = null;
  /** OpenDemo.keys of the demo that is open, the keys that were compared with it, and the end of that. */
  private known = { id: null as DemoId | null, keys: [] as readonly string[], asked: new Set<string>(), asking: Promise.resolve() };

  constructor(app: StudioApp, project: Project) {
    this.app = app;
    this.project = project;
    this.store = new QueueStore((saved) => {
      // (anything added before the saved queue came in goes after it)
      const fresh = this.entries.filter((e) => !saved.some((s) => s.id === e.id));
      this.entries = [...saved, ...fresh];
      if (fresh.length) this.store.save(this.entries);
      this.emit();
    }, () => this.emit());
    this.loaded = this.store.ready;
  }

  on(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => { this.listeners.delete(cb); };
  }

  private emit(): void {
    const some = this.entries.length > 0;
    if (this.app.exportsWait !== some) { this.app.exportsWait = some; this.app.emit('state'); }
    for (const cb of [...this.listeners]) {
      try { cb(); } catch (err) { console.error('[queue] listener failed', err); }
    }
  }

  /** What is wrong with keeping the queue, as a sentence; '' when all is well. */
  problem(): string { return this.store.problem; }

  /** The window is about to close: see QueueStore.saveForClose. */
  saveForClose(): Promise<void> { return this.store.saveForClose(); }

  /** Replace the list, tell the screen, and save it (`save` false for a change of progress only). */
  private set(list: QueueEntry[], save = true): void {
    if (list === this.entries) return;
    this.entries = list;
    if (save) this.store.save(list);
    this.emit();
  }

  /** The demo that is open, as the queue needs to know it. */
  nowOpen(): OpenDemo {
    const app = this.app, id = app.timeline ? app.demoId : null;
    return { path: app.timeline ? app.state.demoPath : null, fromFile: !!app.demoFile, size: app.demoFile?.size ?? 0, ...(id ? { keys: this.keysOf(id) } : {}) };
  }

  /** What the entries of dropped demos know this one by. An entry that was made while the game was still
   *  recording has an earlier key: comparing that takes a moment, and the list is told when it is one. */
  private keysOf(id: DemoId): readonly string[] {
    if (this.known.id !== id) this.known = { id, keys: [id.key], asked: new Set([id.key]), asking: Promise.resolve() };
    const k = this.known;
    for (const e of this.entries) {
      if (e.reopen || !e.demoKey || k.asked.has(e.demoKey)) continue;
      k.asked.add(e.demoKey);
      const is = isItsDemo(e, id).catch(() => false);
      k.asking = k.asking.then(async () => {
        if (!(await is)) return;
        k.keys = [...k.keys, e.demoKey];
        if (k === this.known) this.emit();
      });
    }
    return k.keys;
  }

  /** Resolves when all entries were compared with the demo that is open. */
  private async compared(): Promise<void> {
    this.nowOpen();
    await this.known.asking;
  }

  /** Why an entry cannot be rendered right now ('' when it can). */
  blocked(e: QueueEntry): string {
    return e.state === 'waiting' ? blockedReason(e, this.nowOpen()) : '';
  }

  /** How many entries "Render all" would render now. */
  renderable(): number {
    const open = this.nowOpen();
    return this.entries.filter((e) => e.state === 'waiting' && !blockedReason(e, open)).length;
  }

  // ------------------------------------------------------------ changes

  /** Put what the Export screen shows (the movie or the clip, with the format and settings picked)
   *  at the end of the queue. Returns the entry, or null when there is nothing to export. */
  addTarget(): QueueEntry | null {
    const app = this.app, p = this.project;
    const tl = app.timeline, path = app.state.demoPath;
    if (!tl || !path || !p.ready) return null;
    const video = p.format === 'mp4';
    const job = video ? p.targetJob() : null;
    const { showRadar, showScoreboard, showWhiteout } = app.state;
    const entry = makeEntry({
      name: job?.name ?? p.targetName(),
      format: p.format,
      demoPath: path,
      demoName: tl.info.fileName,
      reopen: !app.demoFile,
      demoSize: app.demoFile?.size ?? 0,
      demoKey: app.demoId?.key,
      // the video shows what the person sees now, whatever the boxes say when it is made
      job: job && { ...job, show: { showRadar, showScoreboard, showWhiteout } },
      parts: video ? null : p.targetParts(),
    });
    if (!entry) return null;
    this.set([...this.entries, entry]);
    return entry;
  }

  private idle(id: string): boolean {
    return this.entries.find((e) => e.id === id)?.state !== 'rendering';
  }

  remove(id: string): void {
    if (this.idle(id)) this.set(removeEntry(this.entries, id));
  }

  move(id: string, dir: -1 | 1): void {
    this.set(moveEntry(this.entries, id, dir));
  }

  /** Put a failed, cancelled or finished entry back in line. */
  again(id: string): void {
    this.set(requeue(this.entries, id));
  }

  removeDone(): void {
    this.set(withoutDone(this.entries));
  }

  reveal(id: string): Promise<void> {
    const file = this.entries.find((e) => e.id === id)?.file;
    return file ? this.app.api.reveal(file) : Promise.resolve();
  }

  /** Stop the entry that is rendering; the ones after it stay waiting. */
  cancel(): void {
    this.ctrl?.abort();
  }

  // ------------------------------------------------------------ render all

  /** What is open now, as something openDemo can open again; null when no demo is open or the
   *  demo list no longer has it. */
  private async sourceOfOpen(): Promise<{ open: OpenDemo; source: DemoSource } | null> {
    const app = this.app;
    const open = this.nowOpen();
    if (!open.path) return null;
    if (app.demoFile) return { open, source: { kind: 'file', file: app.demoFile } };
    const entry = await this.findDemo(open.path);
    return entry ? { open, source: { kind: 'server', entry } } : null;
  }

  private async findDemo(path: string): Promise<DemoEntry | null> {
    try {
      return (await this.app.api.demos()).find((d) => d.path === path) ?? null;
    } catch (err) {
      console.warn('[queue] the demo list could not be read', err);
      return null;
    }
  }

  /**
   * Render every waiting entry under one progress dialog (the order: nextToRender). A failed
   * entry is marked and the next one starts; Cancel stops the entry that is rendering and ends the
   * run with the rest still waiting. Cancel while a demo loads ends it too, with that entry waiting.
   */
  async renderAll(): Promise<void> {
    const app = this.app, p = this.project;
    if (this.running || p.exporting) return;
    await this.loaded;
    await this.compared();
    if (this.running || p.exporting || !this.renderable()) return;
    this.running = true;
    p.exporting = true;
    const total = this.renderable();
    const busy = (progress: number) => desktop()?.setBusy?.({ what: 'queue', progress });
    busy(0);
    p.emit();
    this.emit();
    // the exports render through the main view's viewer: stop the preview from playing meanwhile
    app.pause();

    const ctrl = new AbortController();
    this.ctrl = ctrl;
    const dlg = new Modal('Rendering the queue', 460);
    const label = el('div.vg-label', { style: 'white-space:nowrap;overflow:hidden;text-overflow:ellipsis' }, '');
    const makes = el('div.vg-label-dim', { style: 'margin:2px 0 6px' }, '');
    const bar = new Progress();
    const thumb = new FrameThumb(16, 9);
    const status = statusText();
    const cancel = vgButton('Cancel', () => { ctrl.abort(); cancel.disabled = true; status.textContent = 'Cancelling...'; },
      { title: 'Stop this export. The ones after it stay in the queue.' });
    dlg.body.append(label, makes, bar.el, thumb.el, status);
    dlg.buttons.append(cancel);
    dlg.open();
    const say = (text: string) => { if (!ctrl.signal.aborted) status.textContent = text; };

    let started = 0, done = 0;
    /** The entries that failed in this run, for the lines at the end. */
    const failed: string[] = [];
    let lastFile: string | null = null;
    /** Why the run itself broke off, which no entry is to blame for. */
    let broken = '';
    try {
      const before = await this.sourceOfOpen();
      /** The path of the open demo when this run has read it from the disk itself. */
      let fresh = '';
      while (!ctrl.signal.aborted) {
        const next = nextToRender(this.entries, this.nowOpen());
        if (!next) break;
        const id = next.id;
        started++;
        const at = Math.min(started, total);
        label.textContent = `${at} of ${total}: ${next.name}`;
        makes.textContent = entryMakes(next);
        thumb.el.hidden = next.format !== 'mp4';
        if (next.job) thumb.fit(next.job.output.width, next.job.output.height);
        thumb.clear();
        bar.set((at - 1) / total);
        busy((at - 1) / total);
        const fail = (why: string) => {
          failed.push(id);
          this.set(patchEntry(this.entries, id, { state: 'failed', progress: 0, note: why }));
        };

        // the entry's demo, opened while no export is running. When the open one has the right place but is
        // another demo, the file may have changed since it was opened: it is read once more
        const open = demoIsOpen(next, this.nowOpen());
        if (!open || (next.reopen && next.demoPath !== fresh && !(await isItsDemo(next, app.demoId)))) {
          say(`Opening ${next.demoName}...`);
          const entry = await this.findDemo(next.demoPath);
          if (!entry) { fail(`${next.demoName} is not in the demo folders any more.`); continue; }
          const opened = await openDemo(app, { kind: 'server', entry }, ctrl.signal);
          if (opened === 'cancelled') ctrl.abort();
          if (ctrl.signal.aborted) break;
          fresh = next.demoPath;
          if (opened !== 'open' || !demoIsOpen(next, this.nowOpen())) { fail(`${next.demoName} could not be opened.`); continue; }
          app.pause();
        }
        if (!(await isItsDemo(next, app.demoId))) { fail(otherDemoText(next)); continue; }
        // (Cancel right between two of them: this one has not begun)
        if (ctrl.signal.aborted) break;

        this.set(patchEntry(this.entries, id, { state: 'rendering', progress: 0, note: '', file: null }));
        let shown = -1;
        const report = (f: number, text: string) => {
          const whole = (at - 1 + Math.min(1, Math.max(0, f))) / total;
          bar.set(whole);
          busy(whole);
          say(text);
          // the list shows whole percents: tell it when that number moves
          const pct = Math.round(f * 100);
          if (pct !== shown) {
            shown = pct;
            this.set(patchEntry(this.entries, id, { progress: f }), false);
          }
        };
        try {
          let file: string, note = '';
          if (next.format === 'mp4') {
            const res = await exportJob(next.job!, app, report, ctrl.signal, { onFrame: thumb.onFrame });
            file = res.file;
            note = res.note ?? '';
            console.info(`[queue] exported ${res.file}: ${res.frames} frames in ${res.seconds.toFixed(1)} s${res.sound ? '' : ', no sound'}`);
          } else {
            const res = await saveDemoParts(app, next.parts!, next.name, report, ctrl.signal);
            file = res.file;
            note = res.cuts ? 'Cuts inside a clip are not skipped: the demo plays from its first moment to its last.' : '';
          }
          done++;
          lastFile = file;
          this.set(patchEntry(this.entries, id, { state: 'done', progress: 1, file, note }));
        } catch (err) {
          if (isAbort(err) || ctrl.signal.aborted) {
            this.set(patchEntry(this.entries, id, { state: 'cancelled', progress: 0 }));
            break;
          }
          console.error(`[queue] ${next.format === 'mp4' ? next.name : demoExportName(next.name, next.parts?.length ?? 1)} failed`, err);
          fail(messageOf(err));
        }
      }

      // back to the demo that was open before the run (unless the person is opening another one)
      if (before && !sameDemo(before.open, this.nowOpen()) && !demoIsLoading()) {
        status.textContent = 'Opening the demo you had open...';
        cancel.disabled = true;
        const ok = await openDemo(app, before.source) === 'open';
        if (ok) app.set({ screen: 'export' });
      }
    } catch (err) {
      console.error('[queue] the run broke off', err);
      broken = messageOf(err);
    } finally {
      this.ctrl = null;
      this.running = false;
      p.exporting = false;
      desktop()?.setBusy?.(null);
      p.emit();
      this.emit();
    }

    const stopped = ctrl.signal.aborted || !!broken;
    const waiting = countState(this.entries, 'waiting');
    dlg.setTitle(stopped ? 'Queue stopped' : 'Queue finished');
    label.textContent = runSummary(done, failed.length, waiting);
    makes.textContent = '';
    thumb.el.hidden = true;
    bar.set(stopped ? 0 : 1);
    const lines: string[] = broken ? [broken] : [];
    if (lastFile && done === 1) lines.push(lastFile);
    for (const e of this.entries) {
      if (e.state === 'failed' && failed.includes(e.id)) lines.push(`${e.name}: ${e.note || 'failed'}`);
      else if (e.state === 'waiting' && blockedReason(e, this.nowOpen())) lines.push(`${e.name}: ${blockedReason(e, this.nowOpen())}`);
    }
    status.textContent = lines.join('\n');
    clearEl(dlg.buttons);
    if (lastFile) {
      const f = lastFile;
      dlg.buttons.append(vgButton('Show in folder', () => { app.api.reveal(f).catch((e: unknown) => { status.textContent = messageOf(e); }); }, { isDefault: true }));
    }
    dlg.buttons.append(vgButton('Close', () => dlg.close()));
  }
}

function sameDemo(a: OpenDemo, b: OpenDemo): boolean {
  return a.path === b.path && a.fromFile === b.fromFile && a.size === b.size;
}
