// The project of the open demo and the panels of the three screens that work on it: Clips (the
// clip list and the rough cut timeline), Edit (the tools and the movie timeline) and Export.
// main.ts mounts them once the app is up.
import type { StudioApp } from '../app/app.ts';
import { isTyping } from '../app/cameracontrol.ts';
import { desktop } from '../app/desktop.ts';
import { PathView } from '../edit/pathview.ts';
import { MovieTimeline } from '../edit/timeline.ts';
import { EditPanel } from '../edit/panel.ts';
import '../edit/panel.css';
import { ExportPanel } from '../export/panel.ts';
import { ExportQueue } from '../export/queuerun.ts';
import { Sharing } from '../share/sharing.ts';
import { openShare } from '../share/window.ts';
import { mountEditsNotice } from './notice.ts';
import { ClipsPanel } from './panel.ts';
import { Project } from './project.ts';
import { onFlushProjectSaves } from './store.ts';
import { Thumbs } from './thumbs.ts';
import { ClipTimeline } from './timeline.ts';

export interface ProjectHosts {
  /** Clips screen: the right column. */
  clipsPanel: HTMLElement;
  /** Clips screen: under the main view. */
  clipTimeline: HTMLElement;
  /** Edit screen: the right column. */
  editTools: HTMLElement;
  /** Edit screen: under the main view. */
  editTimeline: HTMLElement;
  /** Export screen: the right column. */
  exportPanel: HTMLElement;
  /** Every screen: the line about the saved edits, under the top bar. */
  editsNotice: HTMLElement;
  /** The picture of the main view (the Edit screen draws its camera paths in it). */
  view: HTMLElement;
}

export function mountHighlights(hosts: ProjectHosts, app: StudioApp): Project {
  const project = new Project(app);
  const thumbs = new Thumbs(app);
  thumbs.busy = () => project.exporting;
  const sharing = new Sharing((target, api) => { void openShare({ app, project, thumbs, api }, target); });
  hosts.clipsPanel.replaceChildren(new ClipsPanel(app, project, thumbs, sharing).el);
  hosts.clipTimeline.replaceChildren(new ClipTimeline(app, project).el);
  hosts.editTools.replaceChildren(new EditPanel(app, project, thumbs).el);
  hosts.editTimeline.replaceChildren(new MovieTimeline(app, project).el);
  const queue = new ExportQueue(app, project);
  // (what is lined up can be looked at and rendered before a demo is open)
  queue.on(() => {
    const some = queue.entries.length > 0;
    if (some !== app.exportsWait) { app.exportsWait = some; app.emit('state'); }
  });
  hosts.exportPanel.replaceChildren(new ExportPanel(app, project, queue, sharing).el);
  mountEditsNotice(hosts.editsNotice, project);
  // the window waits for the last edits and the queue before it closes, and asks when they cannot be saved
  desktop()?.onBeforeClose?.(() => project.saveForClose());
  desktop()?.onBeforeClose?.(() => queue.saveForClose());
  // (the same before the page is loaded anew; the project has said so itself)
  onFlushProjectSaves(() => queue.saveForClose());
  // window.studioQueue next to window.studioProject, for poking at it from the devtools console
  (window as unknown as { studioQueue: unknown }).studioQueue = queue;

  // the camera paths in the 3D view while the Edit screen's fly camera is on
  new PathView(app, project, hosts.view);

  // undo and redo work on every screen
  window.addEventListener('keydown', (ev) => {
    if (isTyping(ev) || !(ev.ctrlKey || ev.metaKey) || ev.altKey) return;
    if (document.querySelector('.vg-modal-layer')) return;
    const k = ev.key.toLowerCase();
    if (k === 'z' && !ev.shiftKey) project.undo();
    else if (k === 'y' || (k === 'z' && ev.shiftKey)) project.redo();
    else return;
    ev.preventDefault();
  });
  return project;
}
