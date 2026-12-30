// The 3D view: viewer canvas + HUD overlay canvas, letterboxed to 16:9 or 4:3 inside the area
// (on the Export screen: to the shape of the video that will be made, StudioApp.viewShape),
// plus the notes that belong to the view (module errors, "not in this demo right now"). As long as
// no demo is open the start screen (electron/splash) goes on in it, with the way to a demo.
import type { StudioApp, ViewSurface } from '../app/app.ts';
import { desktop } from '../app/desktop.ts';
import { APP_NAME } from '../core/product.ts';
import { h, setText, toggleClass } from './dom.ts';
import { absentReason } from './players.ts';
import { button } from './widgets.ts';

export type Aspect = '16:9' | '4:3';

/** After this many seconds a 3D view that is gone is not expected back by itself any more. */
const LOST_LONG = 20;

/** What the view says while the graphics card has taken it away, `seconds` after it went. */
export function lostText(seconds: number): string {
  return seconds < LOST_LONG
    ? 'The graphics card restarted. The picture comes back in a moment.'
    : 'The graphics card restarted. Close and open the program if the picture does not come back.';
}

export interface ViewActions {
  openDemos: () => void;
  openSample: () => void;
  /** The window that says what to do about it. */
  findGame: () => void;
}

/** The tape has stopped: the start screen in large. Its picture and its lines are in app.css (.view-empty). */
function emptyView(actions: ViewActions): HTMLElement {
  const name = APP_NAME.toUpperCase(), last = name.lastIndexOf(' '), version = desktop()?.version;
  const osd = (corner: string, text: string): HTMLElement => h(`div.osd.${corner}` as 'div', null, text);
  return h('div.view-empty', null,
    h('div.view-empty-man'),
    h('div.view-empty-title', { 'aria-hidden': 'true' }, h('b', null, name.slice(0, last)), h('i', null, name.slice(last + 1))),
    h('div.view-empty-lines'),
    osd('is-stop', 'STOP'),
    osd('is-counter', 'SP 0:00:00'),
    osd('is-date', `SEP.15 2003${version ? ` \u00b7 v${version}` : ''}`),
    h('div.view-empty-menu', null,
      h('button.osd.is-game', { type: 'button', title: 'Counter-Strike 1.6 was not found: what to do about it', onclick: actions.findGame }, 'FIND THE GAME'),
      h('button.osd.is-open', { type: 'button', title: 'Choose a demo to open', onclick: actions.openDemos }, 'OPEN A DEMO'),
      h('button.osd.is-sample', { type: 'button', title: 'Two rounds that come with the program, to try everything with', onclick: actions.openSample }, 'SAMPLE MATCH')));
}

export class ViewArea implements ViewSurface {
  readonly el: HTMLElement;
  readonly stage: HTMLElement;
  readonly overlay: HTMLCanvasElement;
  private app: StudioApp;
  private notes: HTMLElement;
  private findGame: HTMLButtonElement;
  private presence: HTMLElement;
  private center: HTMLElement;
  /** Shown in the top bar whenever the view is not the demo itself: on the Edit and Export
   *  screens, and while a clip plays on the Clips screen. */
  readonly backBtn: HTMLButtonElement;
  private aspect: Aspect;
  private rect = { width: 0, height: 0 };
  private lastNoteKey = '';
  /** The shape the stage was last laid out to (StudioApp.viewShape). */
  private shape: number | null = null;
  /** When the 3D view was first seen to be gone (0 = it is there). */
  private lostAt = 0;

  constructor(app: StudioApp, aspect: Aspect, actions: ViewActions) {
    this.app = app;
    this.aspect = app.aspect = aspect;
    this.overlay = h('canvas.view-overlay');
    this.notes = h('div.view-notes');
    this.findGame = button('Find the game...', () => actions.findGame(), { cls: 'is-small', title: 'What to do about it' });
    this.presence = h('div.view-presence');
    this.center = h('div.view-center');
    this.backBtn = button('Back to the demo', () => app.backToDemo(), { title: 'Return to watching the demo, where you left it' });
    this.backBtn.classList.add('view-back');
    this.stage = h('div.view-stage', null, app.viewer.canvas, this.overlay, this.presence);
    app.viewer.canvas.classList.add('view-viewer');
    this.el = h('div.view-area', null, this.stage, emptyView(actions), this.center, this.notes);
    new ResizeObserver(() => this.layout()).observe(this.el);
    app.on('tick', () => this.updateNotes());
    app.on('state', () => {
      this.updateBack();
      if (app.viewShape !== this.shape) this.layout();
    });
    app.on('timeline', () => this.updateBack());
    this.updateBack();
  }

  /** "Back to the demo" shows whenever the view is not the demo itself. */
  private updateBack(): void {
    const app = this.app;
    this.backBtn.hidden = !app.timeline || (app.state.screen === 'clips' && !app.frameSource);
  }

  /** The viewer was replaced (real viewer after the stub, or the other way round). */
  replaceViewerCanvas(old: HTMLCanvasElement): void {
    old.replaceWith(this.app.viewer.canvas);
    this.app.viewer.canvas.classList.add('view-viewer');
  }

  setAspect(a: Aspect): void {
    this.aspect = this.app.aspect = a;
    this.layout();
  }

  getAspect(): Aspect { return this.aspect; }

  size(): { width: number; height: number } {
    return this.rect;
  }

  private layout(): void {
    const W = this.el.clientWidth, H = this.el.clientHeight;
    this.shape = this.app.viewShape;
    const ar = this.shape ?? (this.aspect === '16:9' ? 16 / 9 : 4 / 3);
    let w = W, hh = Math.round(W / ar);
    if (hh > H) { hh = H; w = Math.round(H * ar); }
    this.rect = { width: Math.max(0, w), height: Math.max(0, hh) };
    Object.assign(this.stage.style, {
      left: `${Math.floor((W - w) / 2)}px`,
      top: `${Math.floor((H - hh) / 2)}px`,
      width: `${w}px`,
      height: `${hh}px`,
    });
  }

  /** Messages shown in the view; cheap to call every frame (only touches the DOM on change). */
  private updateNotes(): void {
    const app = this.app;
    const p = app.problems;
    const hasDemo = !!app.timeline;
    const lines: string[] = [];
    if (p.viewer) lines.push(p.viewer);
    if (p.game) lines.push(p.game);
    else {
      if (hasDemo && p.map) lines.push(p.map);
      if (hasDemo && p.models) lines.push(p.models);
      if (p.hud) lines.push(p.hud);
    }
    if (hasDemo && p.hudDraw) lines.push(p.hudDraw);
    if (hasDemo && p.render) lines.push(p.render);
    const key = lines.join('\n');
    if (key !== this.lastNoteKey) {
      this.lastNoteKey = key;
      this.notes.replaceChildren(...lines.map((l) => h('div', null, l, l === p.game ? this.findGame : null)));
    }
    toggleClass(this.el, 'has-demo', hasDemo);
    toggleClass(this.el, 'no-game', !!p.game);

    // the camera's player has no data in the demo at this moment: say so instead of pretending
    let presence = '';
    if (hasDemo && !app.frameSource && app.lastCamera && app.state.camera.mode !== 'free' && !app.lastCamera.present) {
      const tl = app.timeline!;
      const slot = app.lastCamera.slot ?? app.state.watched;
      const name = tl.nameAt(slot, app.state.time) || `Player ${slot}`;
      const why = absentReason(tl.info);
      presence = `${name} is not in this demo right now${why ? ` (${why})` : ''}.`;
    }
    setText(this.presence, presence);
    this.presence.hidden = !presence;

    let center = '';
    if (!app.viewer.lost) this.lostAt = 0;
    else this.lostAt ||= performance.now();
    if (exporting(app)) center = 'Exporting a video...';
    else if (hasDemo && this.lostAt) center = lostText((performance.now() - this.lostAt) / 1000);
    setText(this.center, center);
    this.center.hidden = !center;
  }
}

function exporting(app: StudioApp): boolean {
  const api = app.api as { activeExports?: number };
  return (api.activeExports ?? 0) > 0;
}
