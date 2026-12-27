// Export dialog: renders one job (the movie or a single clip) to MP4 with progress, a small
// picture of the frame being made, cancel, and "Show in folder" at the end; or cuts the clips out
// of the open demo as demo files (runDemoExport). The render queue (src/export/queuerun.ts) uses
// the same pieces without these dialogs: the small picture (FrameThumb) and saveDemoParts.
//
// While either of them works, Windows stays awake, the taskbar shows how far it is, and closing the
// program asks first (desktop().setBusy, from the first moment to whatever ends it).
import type { StudioApp } from '../app/app.ts';
import { desktop } from '../app/desktop.ts';
import { asExport, exportJob } from '../clips/exporter.ts';
import { askChoice, clearEl, el, Modal, Progress, statusText, vgButton } from '../clips/dom.ts';
import { thumbSize } from '../clips/output.ts';
import { downloadDemo, saveDemoSidecar, saveExportFile } from '../app/api.ts';
import { demoIdOf, isStartOf } from '../core/demoid.ts';
import { trimDemoInWorker } from '../demo/client.ts';
import { makeZip } from '../clips/zip.ts';
import { demoRangeOf, makeSidecar, numberedName, SIDECAR_EXT, type DemoPart } from './demoexport.ts';
import { highlightName } from './edit.ts';
import type { RenderJob } from './types.ts';

/** The small picture of the frame being made: every eighth frame, fitted into a box of the
 *  frame's own shape. */
export class FrameThumb {
  readonly el: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D | null;

  constructor(width: number, height: number) {
    this.el = el('canvas', { style: 'display:block;margin:8px auto 0;background:#000;border:1px solid;border-color:var(--BorderDark) var(--BorderBright) var(--BorderBright) var(--BorderDark)' });
    this.ctx = this.el.getContext('2d');
    this.fit(width, height);
  }

  /** Make the box the shape of a w x h frame (the next export of a queue may have another). */
  fit(width: number, height: number): void {
    const s = thumbSize(width, height);
    if (this.el.width !== s.width || this.el.height !== s.height) {
      this.el.width = s.width;
      this.el.height = s.height;
    }
    this.el.style.width = `${s.width}px`;
    this.el.style.height = `${s.height}px`;
  }

  clear(): void {
    if (!this.ctx) return;
    this.ctx.fillStyle = '#000';
    this.ctx.fillRect(0, 0, this.el.width, this.el.height);
  }

  /** ExportExtras.onFrame */
  readonly onFrame = (canvas: HTMLCanvasElement, n: number): void => {
    const g = this.ctx;
    if (!g || n % 8 !== 0) return;
    const W = this.el.width, H = this.el.height;
    const r = canvas.width / canvas.height;
    const w = r >= W / H ? W : Math.round(H * r), h = r >= W / H ? Math.round(W / r) : H;
    g.fillStyle = '#000';
    g.fillRect(0, 0, W, H);
    g.drawImage(canvas, (W - w) / 2, (H - h) / 2, w, h);
  };
}

/** Tells Windows that an export is running; null when it has ended. */
function busy(progress: number | null): void {
  desktop()?.setBusy?.(progress === null ? null : { what: 'export', progress });
}

/** The disk has less room than the video needs, or hardly more. */
async function askRoom(text: string): Promise<boolean> {
  return await askChoice('Little room on the disk', text, ['Export anyway', 'Cancel']) === 0;
}

export async function runExport(app: StudioApp, job: RenderJob, title: string): Promise<void> {
  const ctrl = new AbortController();
  const dlg = new Modal(title, 460);
  const label = el('div.vg-label', { style: 'white-space:nowrap;overflow:hidden;text-overflow:ellipsis' }, job.name);
  const bar = new Progress();
  const status = statusText();
  const thumb = new FrameThumb(job.output.width, job.output.height);
  const cancel = vgButton('Cancel', () => { ctrl.abort(); cancel.disabled = true; status.textContent = 'Cancelling...'; });
  dlg.body.append(label, bar.el, thumb.el, status);
  dlg.buttons.append(cancel);
  dlg.open();

  let file: string | null = null;
  try {
    busy(0);
    const res = await exportJob(job, app, (f, text) => {
      bar.set(f);
      busy(f);
      if (!ctrl.signal.aborted) status.textContent = text;
    }, ctrl.signal, { onFrame: thumb.onFrame, askRoom });
    file = res.file;
    console.info(`[highlights] exported ${res.file}: ${res.frames} frames in ${res.seconds.toFixed(1)} s${res.sound ? '' : ', no sound'}`);
    dlg.setTitle('Video exported');
    bar.set(1);
    // (a note that says where the file is does not need the place above it)
    status.textContent = [res.note?.includes(res.file) ? '' : res.file, res.note].filter(Boolean).join('\n');
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') {
      dlg.setTitle('Export cancelled');
      status.textContent = 'Nothing was saved.';
    } else {
      console.error('[highlights] export failed', err);
      dlg.setTitle('Export failed');
      status.textContent = String((err as Error)?.message ?? err);
    }
  } finally {
    busy(null);
  }
  clearEl(dlg.buttons);
  if (file) {
    const f = file;
    dlg.buttons.append(vgButton('Show in folder', () => { app.api.reveal(f).catch((e: unknown) => { status.textContent = String((e as Error)?.message ?? e); }); }, { isDefault: true }));
  }
  dlg.buttons.append(vgButton('Close', () => dlg.close()));
}

/**
 * Windows-safe demo file name without dots: the game's playdemo only adds ".dem" to a name that
 * has no dot in it, so "scrollPolice. round 1" would not open.
 */
function demoFileName(name: string): string {
  return name.replace(/[<>:"/\\|?*.\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120) || 'highlight';
}

/** The name a demo file export is saved under (one demo: "<name>.dem", several: "<name>.zip"). */
export function demoExportName(name: string, count: number): string {
  return count > 1 ? `${name}.zip` : `${demoFileName(name)}.dem`;
}

/**
 * Demo file export: one clip becomes "<name>.dem" with "<name>.studio.json" next to it; several
 * (a movie) become "<name>.zip" holding "01 <clip>.dem" ... in timeline order, each with its
 * .studio.json. The demo is cut in a worker from the open demo's bytes. Returns the saved file,
 * whether a clip had cuts inside it (which a demo cannot skip), and what the person should know about
 * what was left out ('' = nothing was). An abort rejects with an AbortError.
 */
export function saveDemoParts(
  app: StudioApp,
  hs: DemoPart[],
  name: string,
  report: (fraction: number, text: string) => void,
  signal: AbortSignal,
): Promise<{ file: string; cuts: boolean; left: string }> {
  return asExport(() => cutDemoParts(app, hs, name, report, signal));
}

async function cutDemoParts(
  app: StudioApp,
  parts: DemoPart[],
  name: string,
  report: (fraction: number, text: string) => void,
  signal: AbortSignal,
): Promise<{ file: string; cuts: boolean; left: string }> {
  const tl = app.timeline;
  if (!tl) throw new Error('No demo is open.');
  const sourceName = tl.info.fileName;
  // a demo file holds what was recorded, and the program plays on a little after that
  const hs = parts.filter((p) => demoRangeOf(p.items).start < (tl.info.recordedEnd ?? tl.info.endTime));
  if (!hs.length) throw new Error('This part comes after the end of the recording, so a demo file would have nothing in it. A video can show it.');
  report(0, 'Reading the demo file...');
  const bytes = await readDemoAgain(app, (f) => report(0.2 * f, 'Reading the demo file...'), signal);
  const ranges = hs.map((p) => demoRangeOf(p.items));
  const cutting = (n: number): string => (hs.length > 1 ? `Cutting demo ${n + 1} of ${hs.length}...` : 'Cutting the demo...');
  report(0.2, cutting(0));
  const results = await trimDemoInWorker(bytes, ranges.map((r) => ({ start: r.start, end: r.end })), (n) => {
    report(0.2 + 0.7 * n / hs.length, cutting(Math.min(n, hs.length - 1)));
  }, signal);
  const sidecars = hs.map((h, i) => makeSidecar(h, sourceName, ranges[i], results[i].offset));
  report(0.9, 'Saving...');
  let file: string;
  if (hs.length === 1) {
    file = await saveExportFile(demoFileName(name), '.dem', results[0].bytes);
    await saveDemoSidecar(file, sidecars[0]);
  } else {
    const enc = new TextEncoder();
    const entries = hs.flatMap((h, i) => {
      const base = demoFileName(numberedName(i, hs.length, highlightName(h.clip)));
      return [
        { name: `${base}.dem`, data: results[i].bytes },
        { name: `${base}${SIDECAR_EXT}`, data: enc.encode(JSON.stringify(sidecars[i], null, 2)) },
      ];
    });
    file = await saveExportFile(name, '.zip', makeZip(entries));
  }
  for (const r of results) {
    if (r.problems) console.warn(`[highlights] demo export: ${r.problems} fields did not read back as written`);
  }
  console.info(`[highlights] demo export ${file}: ${results.map((r) => `${r.frames} frames, ${r.leadIn} lead-in, ${r.stateMessages} state messages`).join('; ')}`);
  return { file, cuts: ranges.some((r) => r.hasCuts), left: hs.length < parts.length ? 'A clip that comes after the end of the recording was left out: a demo file has nothing of it.' : '' };
}

/** The bytes of the open demo, read from its file once more. The game may have recorded another demo over it
 *  since: that one is not cut. */
async function readDemoAgain(app: StudioApp, progress: (fraction: number) => void, signal: AbortSignal): Promise<Uint8Array> {
  const path = app.state.demoPath ?? '', id = app.demoId;
  let bytes: Uint8Array;
  if (app.demoFile) {
    // (a file that has changed since it was dropped cannot be read any more)
    try { bytes = new Uint8Array(await app.demoFile.arrayBuffer()); } catch (err) {
      console.warn('[highlights] the dropped demo could not be read again', err);
      throw new Error(`${app.demoFile.name} was changed, moved or deleted since you opened it. Open it again.`);
    }
  } else if (path) bytes = await downloadDemo(path, (n, total) => progress(n / total), signal);
  else throw new Error('The open demo file cannot be read again.');
  if (id) {
    const now = await demoIdOf(bytes);
    if (now.key !== id.key && !(await isStartOf(id.key, now))) throw new Error(`The file at ${path} is another demo now, so the one that is open here cannot be cut any more.`);
  }
  return bytes;
}

/** saveDemoParts with its dialog: progress, cancel, and how to play the demo at the end. */
export async function runDemoExport(app: StudioApp, hs: DemoPart[], name: string, title: string): Promise<void> {
  const ctrl = new AbortController();
  const dlg = new Modal(title, 460);
  const label = el('div.vg-label', { style: 'white-space:nowrap;overflow:hidden;text-overflow:ellipsis' }, demoExportName(name, hs.length));
  const bar = new Progress();
  const status = statusText();
  const cancel = vgButton('Cancel', () => { ctrl.abort(); cancel.disabled = true; status.textContent = 'Cancelling...'; });
  dlg.body.append(label, bar.el, status);
  dlg.buttons.append(cancel);
  dlg.open();

  let file: string | null = null;
  try {
    busy(0);
    const res = await saveDemoParts(app, hs, name, (f, text) => {
      bar.set(f);
      busy(f);
      if (!ctrl.signal.aborted) status.textContent = text;
    }, ctrl.signal);
    file = res.file;
    const several = /\.zip$/i.test(file);
    dlg.setTitle(several ? 'Demos exported' : 'Demo exported');
    bar.set(1);
    const cuts = res.cuts;
    status.textContent = [
      file,
      several
        ? 'To play one in Counter-Strike 1.6, unzip it into the cstrike folder and type playdemo with the demo name in quotes.'
        : `To play it in Counter-Strike 1.6, put it in the cstrike folder and type: playdemo "${file.replace(/^.*[\\/]/, '').replace(/\.dem$/i, '')}"`,
      cuts ? 'Cuts inside a clip are not skipped: the demo plays from its first moment to its last.' : '',
      res.left,
    ].filter(Boolean).join('\n');
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') {
      dlg.setTitle('Export cancelled');
      status.textContent = 'Nothing was saved.';
    } else {
      console.error('[highlights] demo export failed', err);
      dlg.setTitle('Export failed');
      status.textContent = String((err as Error)?.message ?? err);
    }
  } finally {
    busy(null);
  }
  clearEl(dlg.buttons);
  if (file) {
    const f = file;
    dlg.buttons.append(vgButton('Show in folder', () => { app.api.reveal(f).catch((e: unknown) => { status.textContent = String((e as Error)?.message ?? e); }); }, { isDefault: true }));
  }
  dlg.buttons.append(vgButton('Close', () => dlg.close()));
}
