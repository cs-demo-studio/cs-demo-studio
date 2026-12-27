// "Report a problem..." in Settings: shows the text the program has put together (electron/report.ts:
// version, Windows, graphics card, the end of the log) with what the page knows. The person reads it,
// copies it and pastes it into the form on GitHub. Nothing is sent by itself.
import type { DesktopBridge } from '../app/desktop.ts';
import type { StudioApp } from '../app/app.ts';
import { REPORT_PAGE } from '../core/links.ts';
import { errorText, formatDuration, h } from './dom.ts';
import { button, Dialog } from './widgets.ts';

/** What the page adds to a report, given once at the start (src/main.ts). */
let pageFacts: () => Promise<string[]> = async () => [];
export function setReportFacts(facts: () => Promise<string[]>): void { pageFacts = facts; }

/** What is open in the program, as lines of the report. */
export function openDemoFacts(app: Pick<StudioApp, 'timeline' | 'problems'>): string[] {
  const i = app.timeline?.info;
  const problems = Object.values(app.problems).filter((p): p is string => !!p);
  return [
    i ? `Open demo: ${i.mapName}, ${formatDuration((i.recordedEnd ?? i.endTime) - i.startTime)}, ${i.hltv ? 'HLTV demo' : 'own recording'}` : 'Open demo: none',
    ...problems.map((p) => `Shown in the view: ${p}`),
  ];
}

export async function openReport(d: DesktopBridge): Promise<void> {
  const text = h('textarea.vg-input.report-text', { readOnly: true, spellcheck: false, value: 'One moment...' });
  const dlg = new Dialog('Report a problem', { width: 680 });
  let shown: ReturnType<typeof setTimeout> | undefined;
  const copy = button('Copy', async () => {
    copy.textContent = await copyText(text) ? 'Copied' : 'Press Ctrl+C';
    clearTimeout(shown);
    shown = setTimeout(() => { copy.textContent = 'Copy'; }, 3000);
  }, { isDefault: true, cls: 'dlg-btn' });
  copy.disabled = true;
  dlg.body.insertBefore(h('div.report-body', null,
    h('div.vg-label', null, 'This is what a report says about the program, this PC and what happened last. Read it first: names of demos and videos can be in it.'),
    text,
    h('div.vg-label', null, 'Nothing is sent by itself. Press Copy, open the report page and paste it there.'),
  ), dlg.buttons);
  dlg.buttons.append(
    copy,
    button('Open log folder', () => d.openLogFolder()),
    button('Open the report page', () => d.openExternal(REPORT_PAGE)),
    button('Close', () => dlg.close(), { cls: 'dlg-btn' }),
  );
  dlg.open();
  try {
    text.value = await d.getReport(await pageFacts().catch((err) => [`The page could not say what is open: ${errorText(err)}`]));
    copy.disabled = false;
  } catch (err) {
    text.value = `The report could not be put together: ${errorText(err)}`;
  }
  // what went wrong last is at the end
  text.scrollTop = text.scrollHeight;
}

/** False: the text is selected, but the clipboard could not be reached. */
async function copyText(box: HTMLTextAreaElement): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(box.value);
    return true;
  } catch {
    box.focus();
    box.select();
    return document.execCommand('copy');
  }
}
