// "Add a site": the address of a web site that has demos, or of a single demo. It stays open while the
// program looks at the address, and says so when there is nothing.
import type { DemoSite, SiteDemo } from '../contract/sites.ts';
import type { SitesApi } from '../app/sitesapi.ts';
import { errorText, h, setText } from './dom.ts';
import { button, Dialog } from './widgets.ts';

export type Added = { site: DemoSite; sites: DemoSite[] } | { demo: SiteDemo };

/** Resolves with what was added, null when the person changed their mind. */
export function askForSite(api: SitesApi): Promise<Added | null> {
  return new Promise((resolve) => {
    const input = h('input.vg-input', { type: 'text', spellcheck: false, placeholder: 'the10man.net' });
    const status = h('div.vg-label-dim.addsite-status', null, HINT);
    const d = new Dialog('Add a site', { width: 440, onClose: () => resolve(null) });
    const add = button('Add this site', () => void look(), { isDefault: true, cls: 'dlg-btn' });
    const cancel = button('Cancel', () => { d.close(); resolve(null); }, { cls: 'dlg-btn' });

    const look = async (): Promise<void> => {
      const address = input.value.trim();
      if (!address || add.disabled) { input.focus(); return; }
      add.disabled = input.readOnly = true;
      setText(status, `Looking for demos on ${address.replace(/^https?:\/\//i, '').split('/')[0]}...`);
      try {
        const found = await api.look(address);
        // (it was closed meanwhile: nothing is added)
        if (!d.isOpen) return;
        const added: Added = 'demo' in found ? found : { site: found.site, sites: await api.add(found.site.id) };
        d.close();
        resolve(added);
      } catch (err) {
        setText(status, errorText(err));
        add.disabled = input.readOnly = false;
        input.focus();
        input.select();
      }
    };

    input.addEventListener('input', () => setText(status, HINT));
    input.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); void look(); } });
    d.body.insertBefore(h('div.addsite', null, h('div.vg-label', null, 'Enter the address of the site you wish to add.'), input, status), d.buttons);
    d.buttons.append(add, cancel);
    d.open();
    input.focus();
  });
}

const HINT = 'Best is the page with the list of demos. The address of a single demo works too: it is downloaded and opened.';
