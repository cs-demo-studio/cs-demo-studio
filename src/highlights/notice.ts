// The line under the top bar about the saved edits: they are not being saved, could not be read, or
// were made with a newer version. It is there on every screen until that is over.
import { el, vgButton } from '../clips/dom.ts';
import type { Project } from './project.ts';

export function mountEditsNotice(host: HTMLElement, project: Project): void {
  host.setAttribute('role', 'alert');
  let shown = '';
  const render = (): void => {
    const n = project.notice();
    const key = n ? JSON.stringify([n.text, n.actions.map((a) => a.label)]) : '';
    if (key === shown) return;
    shown = key;
    host.hidden = !n;
    host.replaceChildren(...(n ? [el('span', null, n.text), ...n.actions.map((a) => vgButton(a.label, a.run, { small: true, title: a.title }))] : []));
  };
  project.on(render);
  render();
}
