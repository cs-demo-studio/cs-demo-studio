// "Add a site": the address of a web site that has demos, or of a single demo. It stays open while the
// program looks at the address, and says so when there is nothing.
import type { DemoSite, SiteDemo } from '../contract/sites.ts';
import type { SitesApi } from '../app/sitesapi.ts';
import { errorText, h, setText } from './dom.ts';
import { button, Dialog } from './widgets.ts';

export type Added = { site: DemoSite; sites: DemoSite[] } | { demo: SiteDemo };

const HINT = 'Best is the page with the list of demos. The address of a single demo works too: it is downloaded and opened.';

/** Resolves with what was added, null when the person changed their mind. `gone`: the window below has closed,
 *  because a demo opens for example. */
export function askForSite(api: SitesApi, gone: AbortSignal): Promise<Added | null> {
  return new Promise((resolve) => {
    let looking = false;
    const left = () => { if (looking) void api.leave().catch(() => {}); resolve(null); };
    const input = h('input.vg-input', { type: 'text', spellcheck: false, placeholder: 'the10man.net' });
    const status = h('div.vg-label-dim.addsite-status', null, HINT);
    const d = new Dialog('Add a site', { width: 440, onClose: left });
    const add = button('Add this site', () => void look(), { isDefault: true, cls: 'dlg-btn' });
    const cancel = button('Cancel', () => { d.close(); left(); }, { cls: 'dlg-btn' });

    const look = async (): Promise<void> => {
      const address = input.value.trim();
      if (!address || add.disabled) { input.focus(); return; }
      add.disabled = input.readOnly = looking = true;
      setText(status, `Looking for demos on ${address.replace(/^https?:\/\//i, '').split('/')[0]}...`);
      try {
        const found = await api.look(address);
        looking = false;
        // (it was closed meanwhile: nothing is added)
        if (!d.isOpen) return;
        // from here on it is added, and there is nothing to cancel any more
        d.setClosable(false);
        cancel.disabled = true;
        const added: Added = 'demo' in found ? found : { site: found.site, sites: await api.add(found.site.id) };
        d.close();
        resolve(added);
      } catch (err) {
        if (!d.isOpen) { resolve(null); return; }
        looking = add.disabled = cancel.disabled = input.readOnly = false;
        d.setClosable(true);
        setText(status, errorText(err));
        input.focus();
        input.select();
      }
    };

    input.addEventListener('input', () => setText(status, HINT));
    input.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); void look(); } });
    gone.addEventListener('abort', () => { if (d.isOpen) { d.close(); if (!cancel.disabled) left(); } }, { once: true });
    d.body.insertBefore(h('div.addsite', null, h('div.vg-label', null, 'Enter the address of the site you wish to add.'), input, status), d.buttons);
    d.buttons.append(add, cancel);
    d.open();
    input.focus();
  });
}
