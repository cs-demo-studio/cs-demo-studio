// "Clip site" in the Settings window: who is signed in there, and the way out.
import { errorText, h, setText } from '../ui/dom.ts';
import { button } from '../ui/widgets.ts';
import { ShareApi } from './api.ts';

/** The line for the window. It stays hidden while there is no site. */
export function clipSiteRow(api = new ShareApi()): HTMLElement {
  const who = h('span.vg-label-dim'), row = h('div.settings-site', { hidden: true });
  const show = (name: string | null): void => { setText(who, name === null ? 'Not signed in. You sign in when you share a clip.' : `Signed in as ${name}`); out.hidden = name === null; };
  const out = button('Sign out', async () => {
    out.disabled = true;
    try { await api.signOut(); show(null); } catch (err) { setText(who, errorText(err)); }
    out.disabled = false;
  }, { title: 'The program forgets who you are on the clip site. You sign in again when you share the next clip.' });
  row.append(h('div.vg-field', null, h('label.vg-label', null, 'Clip site'), who, out));
  api.state().then((s) => { show(s.name); row.hidden = !s.open; }, () => { /* then there is nothing to show */ });
  return row;
}
