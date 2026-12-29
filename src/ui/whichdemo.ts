// "Which download is it?": a site has a page about the demo, and the program cannot tell which download on it
// is the one. The person picks it, as on the page itself.
import type { SiteChoice } from '../contract/sites.ts';
import { formatBytes, h, setText } from './dom.ts';
import { button, type Column, Dialog, ListView } from './widgets.ts';

/** Nobody has read a list sooner than this. */
const SEEN_MS = 500;
const ROW = 19;

function question(demo: string, n: number, likely: boolean): string {
  if (n === 1) return `The page about ${demo} has one download, ${likely ? 'and the program cannot tell whether it is this demo.' : 'but it seems to be something else.'}`;
  return `The page about ${demo} has ${n} downloads, ${likely ? 'and the program cannot tell which one is this demo. The likeliest is marked.' : 'but none of them seems to be this demo. If one is, pick it.'}`;
}

/** Resolves with the number of the choice, null when the person changed their mind. `gone`: the window below has closed. */
export function askWhich(demo: string, choices: readonly SiteChoice[], likely: boolean, gone: AbortSignal): Promise<number | null> {
  return new Promise((resolve) => {
    if (gone.aborted) { resolve(null); return; }
    const d = new Dialog('Which download is it?', { width: 560, onClose: () => resolve(null) }), end = (n: number | null): void => { if (!d.isOpen) return; d.close(); resolve(n); };
    let shownAt = Infinity;
    // (the Enter or the second click that has just started the download is not meant for this list)
    const take = (): void => { if (list.selected && performance.now() - shownAt > SEEN_MS) end(choices.indexOf(list.selected)); };
    const columns: Column<SiteChoice>[] = [
      { key: 'map', title: 'Map', width: 104, value: (c) => c.map },
      { key: 'date', title: 'Date', width: 116, value: (c) => c.date },
      { key: 'size', title: 'Size', width: 70, align: 'right', value: (c) => (c.size ? formatBytes(c.size) : '') },
    ];
    const list = new ListView<SiteChoice>([
      { key: 'name', title: 'Download', value: (c) => c.name, title_: (c) => c.name },
      ...columns.filter((col) => choices.some((c) => col.value(c))),
    ], { onSelect: () => { open.disabled = !list.selected; }, onActivate: take });
    list.el.style.height = `${ROW * (Math.min(Math.max(choices.length, 3), 10) + 1) + 6}px`;
    const open = button('Download and open', take, { isDefault: true, cls: 'dlg-btn' }), text = h('div.vg-label.whichdemo-text');
    setText(text, question(demo, choices.length, likely));
    d.body.insertBefore(h('div.whichdemo', null, text, list.el), d.buttons);
    d.buttons.append(open, button('Cancel', () => end(null), { cls: 'dlg-btn' }));
    list.setRows([...choices]);
    list.select(likely ? choices[0] : null);
    gone.addEventListener('abort', () => end(null), { once: true });
    d.open();
    list.el.focus();
    shownAt = performance.now();
  });
}
