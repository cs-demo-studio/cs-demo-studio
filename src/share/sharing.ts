// Whether there is a clip site to share on: the buttons for it are only there when there is one. The page does not know that
// itself, the local server says so (server/clipsite.ts).
import type { ExportTarget } from '../highlights/project.ts';
import { errorText } from '../ui/dom.ts';
import { ShareApi } from './api.ts';

export class Sharing {
  readonly api: ShareApi;
  open = false;
  /** Opens the window for a clip or the movie. */
  readonly start: (target: ExportTarget) => void;
  private host = '';
  private listeners = new Set<() => void>();

  constructor(start: (target: ExportTarget, api: ShareApi) => void, api = new ShareApi()) {
    this.api = api;
    this.start = (target) => start(target, api);
    api.state().then((s) => {
      if (!s.open) return;
      this.open = true;
      this.host = s.host;
      for (const cb of this.listeners) cb();
    }, (err: unknown) => { console.warn('[share] it is not known whether there is a clip site', errorText(err)); });
  }

  on(cb: () => void): void { this.listeners.add(cb); }

  /** What a button for it does, for its tooltip. */
  hint(what: 'clip' | 'movie'): string { return `Upload this ${what} to ${this.host} and get a link to it`; }
}
