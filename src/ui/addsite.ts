// "Add a site": the address of a web site that has demos, or of a single demo. It stays open while the
// program looks at the address, and says so when there is nothing. When the demos are on another page of
// the site, the person picks it from a list: the program opens no link of a site by itself.
import type { DemoSite, SiteDemo, SitePages } from '../contract/sites.ts';
import type { SitesApi } from '../app/sitesapi.ts';
import { errorText, h, setText } from './dom.ts';
import { button, Dialog, ListView } from './widgets.ts';

export type Added = { site: DemoSite; sites: DemoSite[] } | { demo: SiteDemo };

const HINT = 'Best is the page with the list of demos. The address of a single demo works too: it is downloaded and opened.';

/** Nobody has read a list sooner than this. */
const SEEN_MS = 500;

interface Row {
  name: string;
  url: string;
  /** The page that was asked, with the few demos it has. */
  here?: DemoSite;
}

/** "/demos/?server=2": the host stands above the list. */
function shortAddress(url: string, host: string): string {
  const u = new URL(url), path = u.pathname + u.search;
  let said = path;
  try { said = decodeURI(path); } catch { /* as it is */ }
  return u.host.replace(/^www\./, '') === host.replace(/^www\./, '') ? said : u.host + said;
}

function question(p: SitePages): string {
  if (p.site) return `This page has ${p.demos} demo${p.demos === 1 ? '' : 's'}. Is the whole list on another page?`;
  if (p.about) return `This page of ${p.name} is about demos, but the program finds none on it. Some sites draw their list with a script, which only a web browser can do. If the demos are on another page, pick it.`;
  return `This page of ${p.name} has no demos. Which page has them?`;
}

/** Resolves with what was added, null when the person changed their mind. `gone`: the window below has closed,
 *  because a demo opens for example. */
export function askForSite(api: SitesApi, gone: AbortSignal): Promise<Added | null> {
  return new Promise((resolve) => {
    let looking = false, choosing = false, host = '', shownAt = -Infinity;
    const left = () => { if (looking) void api.leave().catch(() => {}); resolve(null); };
    const input = h('input.vg-input', { type: 'text', spellcheck: false, placeholder: 'the10man.net' });
    const status = h('div.vg-label-dim.addsite-status', null, HINT);
    const d = new Dialog('Add a site', { width: 440, onClose: left });
    const add = button('Add this site', () => void go(), { isDefault: true, cls: 'dlg-btn' });
    const cancel = button('Cancel', () => { d.close(); left(); }, { cls: 'dlg-btn' });
    const list = new ListView<Row>([
      { key: 'name', title: 'Page', value: (r) => r.name, title_: (r) => r.name },
      { key: 'url', title: 'Address', width: 190, value: (r) => shortAddress(r.url, host), title_: (r) => r.url },
    ], { onSelect: () => label(), onActivate: () => void go() });
    list.el.classList.add('addsite-pages');
    list.el.hidden = true;

    const label = (): void => setText(add, choosing && !list.selected?.here ? 'Look there' : 'Add this site');
    /** Shows the pages to pick from, or takes them away. */
    const choose = (p: SitePages | null): void => {
      choosing = !!p;
      list.el.hidden = !p;
      if (p) {
        host = new URL(p.pages[0].url).host;
        const rows: Row[] = [...(p.site ? [{ name: `This page (${p.demos})`, url: p.site.url, here: p.site }] : []), ...p.pages];
        list.setRows(rows);
        setText(status, question(p));
        list.select(rows[p.pick + (p.site ? 1 : 0)]);
        d.fit();
        list.el.focus();
        shownAt = performance.now();
      }
      label();
    };
    const busy = (on: boolean): void => { looking = add.disabled = input.readOnly = on; };

    const go = async (): Promise<void> => {
      // (the second click of a double click on "Add this site", or Enter pressed twice, is not meant for the list that has just come)
      if (add.disabled || performance.now() - shownAt < SEEN_MS) return;
      const row = choosing ? list.selected : null, address = row ? row.url : input.value.trim();
      if (!address) { input.focus(); return; }
      busy(true);
      try {
        let added: Added;
        if (row?.here) added = await addIt(row.here);
        else {
          if (row) input.value = address;
          setText(status, `Looking for demos on ${address.replace(/^https?:\/\//i, '').split('/')[0]}...`);
          const found = await api.look(address);
          // (it was closed meanwhile: nothing is added)
          if (!d.isOpen) return;
          if ('pages' in found) { busy(false); choose(found.pages); return; }
          added = 'demo' in found ? found : await addIt(found.site);
        }
        d.close();
        resolve(added);
      } catch (err) {
        if (!d.isOpen) { resolve(null); return; }
        busy(false);
        cancel.disabled = false;
        d.setClosable(true);
        setText(status, errorText(err));
        // (another page can still be picked)
        if (choosing) { list.el.focus(); return; }
        input.focus();
        input.select();
      }
    };
    /** From here on it is added, and there is nothing to cancel any more. */
    const addIt = async (site: DemoSite): Promise<Added> => {
      looking = false;
      d.setClosable(false);
      cancel.disabled = true;
      return { site, sites: await api.add(site.id) };
    };

    input.addEventListener('input', () => { choose(null); setText(status, HINT); });
    input.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); void go(); } });
    gone.addEventListener('abort', () => { if (d.isOpen) { d.close(); if (!cancel.disabled) left(); } }, { once: true });
    d.body.insertBefore(h('div.addsite', null, h('div.vg-label', null, 'Enter the address of the site you wish to add.'), input, status, list.el), d.buttons);
    d.buttons.append(add, cancel);
    d.open();
    input.focus();
  });
}
