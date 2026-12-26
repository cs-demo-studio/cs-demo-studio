// "Server files" window: the files the demo's server required that are missing (with what is shown
// in their place and why they are not there) and the files fetched while the demo opened. "Try
// again" asks the address in the demo once more for the missing ones.
import type { StudioApp } from '../app/app.ts';
import { reopenDemo, whenDemoOpens } from '../app/loaddemo.ts';
import { mergeReport, NO_ANSWER, prepareServerFiles } from '../app/serverfiles.ts';
import { errorText, formatBytes, h, setText } from './dom.ts';
import { button, Dialog } from './widgets.ts';

/** Closes the window that is on show, and stops what it is fetching. */
let closeOpen: (() => void) | null = null;

/** `changed`: the open demo has a new report. `said`: what came of asking again. */
export function openServerFiles(app: StudioApp, changed: () => void, said = ''): void {
  const report = app.serverFiles, tl = app.timeline;
  if (!report || !tl) return;
  closeOpen?.();
  const stop = new AbortController();
  // it is about the open demo: when another one begins to open, it goes
  const off = whenDemoOpens(() => leave());
  const leave = () => { stop.abort(); off(); dlg.close(); if (closeOpen === leave) closeOpen = null; };
  const dlg = new Dialog('Server files', { width: 640, onClose: leave });
  closeOpen = leave;
  const parts: (Node | null)[] = [
    h('div.vg-label-dim.sf-line', null, report.address ? `Download address in the demo: ${report.address}` : 'The demo names no download address.'),
  ];
  if (report.missing.length) {
    parts.push(
      h('div.vg-label.sf-head', null, `Missing (${report.missing.length})`),
      h('div.vg-list.sf-list', null,
        h('div.vg-list-header', null, h('span.sf-file', null, 'File'), h('span.sf-instead', null, 'In its place'), h('span.sf-why', null, 'Why')),
        ...report.missing.map((f) => h('div.vg-list-row', null,
          h('span.sf-file', { title: f.path }, f.path), h('span.sf-instead', { title: f.standIn }, f.standIn), h('span.sf-why', { title: f.why }, f.why))),
      ),
    );
  }
  if (report.fetched.length) {
    const total = report.fetched.reduce((sum, f) => sum + f.bytes, 0);
    parts.push(
      h('div.vg-label.sf-head', null, `Fetched (${report.fetched.length}, ${formatBytes(total)})`),
      h('div.vg-list.sf-list', null,
        ...report.fetched.map((f) => h('div.vg-list-row', null, h('span.sf-file', { title: f.path }, f.path), h('span.num.sf-size', null, formatBytes(f.bytes)))),
      ),
    );
  }
  if (!report.missing.length && !report.fetched.length) parts.push(h('div.vg-label.sf-head', null, 'Every file the server required is on this PC.'));
  const status = h('div.vg-label-dim.sf-status', null, said || (report.late ? 'Files have come since the demo was opened. Open it again to see them.'
    : report.missing.some((f) => f.why === NO_ANSWER) ? 'The address did not answer in time. "Try again" waits longer for it.' : ''));
  dlg.body.insertBefore(h('div.sf-body', null, ...parts, status), dlg.buttons);
  if (report.missing.length && report.address) {
    const again = button('Try again', async () => {
      again.disabled = true;
      try {
        const now = await prepareServerFiles(tl, (text, f) => setText(status, f === null ? text : `${text} ${Math.floor(f * 100)}%`), stop.signal, { again: true });
        if (stop.signal.aborted) return;
        app.serverFiles = mergeReport(report, now);
        changed();
        const n = now.fetched.length;
        openServerFiles(app, changed, n ? `${n === 1 ? 'One file is' : `${n} files are`} here now. Open the demo again to see ${n === 1 ? 'it' : 'them'}.`
          : `Nothing new was found.${report.late ? ' Open the demo again to see the files that came before.' : ''}`);
      } catch (err) {
        if (!stop.signal.aborted) { setText(status, errorText(err)); again.disabled = false; }
      }
    }, { cls: 'dlg-btn', title: 'Ask the address in the demo for the missing files once more' });
    dlg.buttons.append(again);
  }
  // as long as the open demo does not show everything that is there
  if (report.late) {
    dlg.buttons.append(button('Open the demo again', () => { leave(); void reopenDemo(app); }, { cls: 'dlg-btn', title: 'Load the demo once more, with the files that are here now' }));
  }
  dlg.buttons.append(button('Close', leave, { isDefault: true, cls: 'dlg-btn' }));
  dlg.open();
}
