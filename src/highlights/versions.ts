// "Earlier versions": the older versions of the open demo's edits (server/edits.ts keeps them) and
// going back to one of them.
import { whenDemoOpens } from '../app/loaddemo.ts';
import { errorText, formatDate, h, setText } from '../ui/dom.ts';
import { button, Dialog, ListView, messageBox } from '../ui/widgets.ts';
import type { OlderVersion } from './editsapi.ts';
import type { Project } from './project.ts';

export async function openVersions(project: Project): Promise<void> {
  // it is about the open demo: when another one begins to open, it goes, or does not come up at all
  let dlg: Dialog | null = null, over = false;
  const leave = (): void => { over = true; off(); dlg?.close(); };
  const off = whenDemoOpens(leave);
  let older: Awaited<ReturnType<Project['olderVersions']>>;
  try {
    older = await project.olderVersions();
  } catch (err) {
    if (!over) await messageBox('Earlier versions', errorText(err));
    off();
    return;
  }
  if (over) return;
  dlg = new Dialog('Earlier versions', { width: 540, onClose: leave });
  const status = h('div.vg-label-dim.versions-status', null, `Undo brings back what you have now. It is also kept as an earlier version.${
    older.list.some((v) => !v.date) ? ' The ones that say "before" were made with a version before 3.2.' : ''}`);
  const take = async (v: OlderVersion | null): Promise<void> => {
    if (!v || use.disabled) return;
    use.disabled = true;
    try {
      await older.use(v.name);
      leave();
    } catch (err) {
      setText(status, errorText(err));
      use.disabled = false;
    }
  };
  const list = new ListView<OlderVersion>([
    // (several of those may have come one after the other, so the list says when each was found)
    { key: 'date', title: 'Saved', value: (v) => (v.date ? formatDate(Date.parse(v.date)) : v.found ? `Before ${formatDate(Date.parse(v.found))}` : 'Before version 3.2') },
    { key: 'items', title: 'Clips in the movie', width: 120, align: 'right', value: (v) => String(v.items) },
    { key: 'clips', title: 'Clips kept', width: 90, align: 'right', value: (v) => String(v.clips) },
    // (added by hand, trimmed, with an edit but not in the movie, thrown away)
    { key: 'others', title: 'Other clips changed', width: 130, align: 'right', value: (v) => String(v.others) },
  ], { emptyText: 'There are no earlier versions.', onSelect: (v) => { use.disabled = !v; }, onActivate: (v) => void take(v) });
  const use = button('Use this one', () => void take(list.selected), { isDefault: true, cls: 'dlg-btn' });
  use.disabled = true;
  list.setRows(older.list);
  dlg.body.insertBefore(h('div.versions-body', null, list.el, status), dlg.buttons);
  dlg.buttons.append(use, button('Close', leave, { cls: 'dlg-btn' }));
  dlg.open();
  list.select(older.list[0] ?? null);
  list.el.focus();
}
