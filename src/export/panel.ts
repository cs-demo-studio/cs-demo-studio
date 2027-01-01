// The right column of the Export screen: what is exported (the movie, or one clip sent here from
// the Clips screen), the format and its settings (size, view of a vertical picture, frame rate,
// quality, HUD, blur quality), the Export button, the button for sharing, and the render queue.
//
// Sizes and frame rates are only offered when this PC's video encoder takes them: every
// combination is tried once per run of the program with a one-frame encode (encoderOffers), the
// first time the Export screen is shown. What the encoder refuses is greyed out; what has not
// been tried yet is greyed out too, for the few seconds that takes. A size the graphics card
// cannot draw the 3D view at (its largest drawing buffer is smaller) is greyed out as well.
// Only an encoder's own "no" counts: a try that went wrong is made again a few seconds later, and
// again when the screen is opened the next time. When the graphics card restarted, or its encoder is
// not used any more (leaveHardware), all of them are tried anew.
import './export.css';
import type { StudioApp } from '../app/app.ts';
import { BLUR_SAMPLES_CHOICES, clampSamples } from '../clips/blur.ts';
import { clearEl, el, fmtLength, vgButton, vgGroup } from '../clips/dom.ts';
import { videoBitrate } from '../clips/mp4/codec.ts';
import { encoderEra, encoderOffers, forgetEncoders } from '../clips/mp4/webcodecs.ts';
import {
  degreesAcross, expectedBytes, HUD_MODES, isVertical, nearestOffered, nothingOffered, OUTPUT_FPS, OUTPUT_SIZES, QUALITY_STEPS, sizeText, supportKey,
  VIEW_STEPS,
} from '../clips/output.ts';
import { planJob } from '../clips/plan.ts';
import { againKill, isAgain, killNumber } from '../edit/shots.ts';
import { demoRangeOf, type DemoPart } from '../highlights/demoexport.ts';
import { highlightName, roundText } from '../highlights/edit.ts';
import { runDemoExport, runExport } from '../highlights/exportdialog.ts';
import type { ExportFormat, Project } from '../highlights/project.ts';
import type { Highlight, HudMode, VerticalView } from '../highlights/types.ts';
import type { Sharing } from '../share/sharing.ts';
import { errorText } from '../ui/dom.ts';
import { messageBox } from '../ui/widgets.ts';
import { entryMakes, stateText, type QueueEntry } from './queue.ts';
import type { ExportQueue } from './queuerun.ts';

const FORMATS: [ExportFormat, string][] = [['mp4', 'MP4'], ['dem', 'Demo file (.dem)']];
const BLUR_LABEL = ['Fast', 'Good', 'Best'];
const BLUR_QUALITY: [string, string][] = BLUR_SAMPLES_CHOICES.map((n, i) => [String(n), `${BLUR_LABEL[i]} (${n} pictures a frame)`]);
const BLUR_TITLE = 'How many pictures of the demo each frame with motion blur or focus is averaged from. '
  + 'More is smoother and takes longer to export. Frames without those effects take as long as ever.';
const QUALITY_TITLE = 'The bit rate of the video. Higher keeps more detail and makes a larger file.';
const HUD_TITLE = 'The HUD of the whole video. "As edited" follows each clip\'s own HUD effects; the other two also take the radar, chat and scoreboard away.';
const VIEW_TITLE = 'How much of the scene a vertical picture shows. "As in the game" is the middle of what the player saw, as tall as the game\'s picture.';
const DEMO_NOTE = 'A demo holds raw game data, so effects, speed changes, pauses, camera paths and transitions are not included.';
const CUTS_NOTE = 'This clip has cuts inside it. A demo cannot skip time, so it plays from the first kept moment to the last.';
const CUTS_NOTE_MANY = 'Some clips have cuts inside them. A demo cannot skip time, so each plays from its first kept moment to its last.';
const ZIP_NOTE = 'Each clip is saved as its own demo, numbered in this order, in one .zip. Transitions are not included.';
const EMPTY_NOTE = 'The movie is empty. Keep clips on the Clips screen, or send one clip here with its Export button.';
const NO_SOUND_NOTE = 'The sounds of this demo could not be loaded: videos are exported without sound.';
const CHECKING_NOTE = 'Checking what this PC\'s video encoder can do...';
const REFUSED_NOTE = 'Greyed out sizes and frame rates are more than this PC\'s video encoder or graphics card can do.';
const GAPS_NOTE = 'Some sizes and frame rates could not be checked. They are checked again when you come back to this screen.';
const SIZE_TITLE = 'How long the video will be and about how large its file. A lower quality or a smaller size makes it smaller.';
/** A format whose try went wrong is tried again after a pause, a few times. */
const ENCODER_ROUNDS = 4, ENCODER_PAUSE_MS = 3_000;

/** One line of the list of what will be exported. */
interface Row { name: string; badge: string; length: string }

/** A select whose options can be greyed out. */
function pick<T extends string>(options: [T, string, boolean?][], value: T, onChange: (v: T) => void, title?: string): HTMLSelectElement {
  const s = el('select.vg-select', { title: title ?? null });
  for (const [v, text, off] of options) {
    const o = el('option', { value: v }, text);
    // the picked one stays readable even when it cannot be picked again
    o.disabled = !!off && v !== value;
    if (v === value) o.selected = true;
    s.append(o);
  }
  s.addEventListener('change', () => onChange(s.value as T));
  return s;
}

/** "20 Mbit/s", "6.5 Mbit/s" */
function rateText(bits: number): string {
  const m = bits / 1e6;
  return `${m >= 10 ? Math.round(m) : Math.round(m * 10) / 10} Mbit/s`;
}

export class ExportPanel {
  readonly el: HTMLElement;
  private app: StudioApp;
  private project: Project;
  private queue: ExportQueue;
  private sharing: Sharing | undefined;
  /** A dim line for "No demo open." and the like; hidden once there is something to show. */
  private head: HTMLElement;
  private body: HTMLElement;
  /** Under what scrolls: how large it gets, the queue and the export itself. */
  private foot: HTMLElement;
  /** What the panel shows now, as JSON: it is rebuilt only when this changes. */
  private key = '';
  /** What the encoder said to each size and frame rate so far (supportKey). */
  private support = new Map<string, boolean>();
  /** 'no': not asked yet, 'busy': asking, 'done', 'gaps': some have not answered. */
  private checked: 'no' | 'busy' | 'done' | 'gaps' = 'no';
  /** encoderEra() of the answers. */
  private era = encoderEra();
  /** The longest side the graphics card draws the 3D view at; 0 = not asked yet. */
  private maxSide = 0;

  constructor(app: StudioApp, project: Project, queue: ExportQueue, sharing?: Sharing) {
    this.app = app;
    this.project = project;
    this.queue = queue;
    this.sharing = sharing;
    this.head = el('div.ex-head.vg-label-dim');
    this.body = el('div.hl-tools.vg-scroll');
    this.foot = el('div.hl-foot');
    this.el = el('div.ex-panel', null, el('div.hl-label', null, 'Export'), this.head, this.body, this.foot);
    project.on(() => this.render());
    queue.on(() => this.render());
    sharing?.on(() => this.render());
    app.on('state', () => this.render());
    app.viewer.canvas.addEventListener?.('webglcontextrestored', () => {
      // what was asked while the graphics card was away says nothing about it
      forgetEncoders();
      this.render();
    });
    this.render();
  }

  // ------------------------------------------------------------ what the encoder can do

  /** Ask the encoder about every size and frame rate that has no answer yet, the picked size first. */
  private checkEncoder(): void {
    if (this.era !== encoderEra()) {
      this.era = encoderEra();
      this.support.clear();
      this.checked = 'no';
    }
    if (this.checked !== 'no') return;
    this.checked = 'busy';
    void this.askEncoder(this.era);
  }

  private async askEncoder(era: number): Promise<void> {
    const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
    const o = this.project.output;
    const sizes = [...OUTPUT_SIZES].sort((a, b) => Number(b.width === o.width && b.height === o.height) - Number(a.width === o.width && a.height === o.height));
    let left = 0;
    for (let round = 0; round < ENCODER_ROUNDS && (left || !round); round++) {
      if (round) await wait(ENCODER_PAUSE_MS);
      left = 0;
      for (const s of sizes) {
        for (const fps of OUTPUT_FPS) {
          const key = supportKey(s.width, s.height, fps);
          if (this.support.has(key)) continue;
          // an export has the encoder to itself
          while (this.project.exporting) await wait(500);
          const offer = this.drawable(s.width, s.height) ? await encoderOffers(s.width, s.height, fps) : 'no';
          // these answers do not count any more: from the start
          if (era !== encoderEra()) { this.render(); return; }
          if (offer === 'failed') left++; else this.support.set(key, offer === 'yes');
        }
        this.render();
      }
    }
    this.checked = left ? 'gaps' : 'done';
    // settings from another PC, or an encoder that changed: move to the nearest format that works
    // (not away from one that has not answered)
    const now = this.project.output, near = nearestOffered(this.support, now);
    if (near !== now) this.project.setOutput({ width: near.width, height: near.height, fps: near.fps });
    this.render();
  }

  /** The 3D view can be drawn at this size: the graphics card's limits for a drawing buffer and
   *  for the textures a frame with motion blur is averaged in. A viewer without WebGL (the stub
   *  shown when the 3D view could not start) says nothing, and every size counts as fine. */
  private drawable(width: number, height: number): boolean {
    if (!this.maxSide) {
      this.maxSide = Infinity;
      try {
        const gl = this.app.viewer.canvas.getContext('webgl2');
        if (gl) {
          const view = gl.getParameter(gl.MAX_VIEWPORT_DIMS) as Int32Array | null;
          const sides = [gl.getParameter(gl.MAX_RENDERBUFFER_SIZE), gl.getParameter(gl.MAX_TEXTURE_SIZE), view?.[0], view?.[1]];
          for (const s of sides) if (typeof s === 'number' && s > 0) this.maxSide = Math.min(this.maxSide, s);
        }
      } catch { /* no limits known */ }
    }
    return Math.max(width, height) <= this.maxSide;
  }

  /** The check is over, with or without gaps. */
  private get over(): boolean { return this.checked === 'done' || this.checked === 'gaps'; }

  /** A size at a frame rate cannot be picked: the encoder refused it, or has not answered yet. When there is
   *  nothing it takes, all can be picked, and the export says why it cannot be made. */
  private off(width: number, height: number, fps: number): boolean {
    if (this.over && ![...this.support.values()].includes(true)) return false;
    return this.support.get(supportKey(width, height, fps)) !== true;
  }

  /** Seconds of video the export makes. */
  private seconds(clip: Highlight | null): number {
    if (!clip) return this.project.movieLength();
    const job = this.project.targetJob();
    return job ? planJob(job).duration : 0;
  }

  // ------------------------------------------------------------ the panel

  private render(): void {
    const p = this.project, tl = this.app.timeline;
    const clip = p.target.kind === 'clip' ? p.byId(p.target.id) : null;
    const movie = !clip;
    const dem = p.format === 'dem';
    const count = new Set(p.items().map((it) => it.clipId)).size;
    const movieLength = fmtLength(p.movieLength());
    // the demo files a demo export makes; for one clip also the items it is exported with
    const parts = dem || clip ? p.targetParts() : [];
    const cuts = dem && parts.some((part) => demoRangeOf(part.items).hasCuts);
    const rows = this.rows(parts, clip, dem);
    const canExport = dem ? parts.length > 0 : movie ? p.movieLength() > 0 : true;
    const q = this.queue;
    const open = q.nowOpen();
    if (tl && p.ready && this.app.state.screen === 'export') this.checkEncoder();
    else if (this.checked === 'gaps') this.checked = 'no';
    const seconds = tl && p.ready && !dem ? this.seconds(clip) : 0;
    // the text, not the seconds, goes into the key: those change with every step of a drag on the Edit screen
    const makes = seconds > 0 ? `${fmtLength(seconds)}, about ${sizeText(expectedBytes(p.output, seconds))}` : '';
    const key = JSON.stringify([
      !!tl, p.ready || p.waitText, p.exporting, p.output, p.format, clip ? highlightName(clip) : null, !!this.app.audio,
      count, movieLength, rows, parts.length, cuts, canExport, makes,
      this.checked, this.support.size, open, q.running, q.problem(), !!this.sharing?.open,
      q.entries.map((e) => [e.id, e.state, e.state === 'rendering' ? Math.round(e.progress * 100) : 0, e.note]),
    ]);
    if (key === this.key) return;
    this.key = key;

    const keep = this.body.scrollTop;
    clearEl(this.body);
    clearEl(this.foot);
    this.foot.hidden = !tl || !p.ready;
    this.head.hidden = !!tl && p.ready;
    this.head.textContent = !tl ? 'No demo open.' : !p.ready ? p.waitText : '';
    if (!tl || !p.ready) {
      // the queue does not need the open demo: it can be looked at and run without one
      if (q.entries.length || q.problem()) this.body.append(this.queueGroup());
      return;
    }

    // ---- what
    const options: ['movie' | 'clip', string][] = [['movie', `Movie (${count} clip${count === 1 ? '' : 's'}, ${movieLength})`]];
    if (clip) options.push(['clip', `Clip: ${highlightName(clip)}`]);
    const what = pick(options, clip ? 'clip' : 'movie', (v) => { if (v === 'movie') p.setTarget({ kind: 'movie' }); },
      'The whole movie, or the one clip sent here from the Clips screen');
    what.disabled = p.exporting;
    const list = el('div.vg-list.ex-list');
    rows.forEach((r, i) => {
      list.append(el('div.vg-list-row', null,
        movie ? el('span.ex-n', null, String(i + 1)) : null,
        el('span.ex-name', null, r.name),
        r.badge ? el('span.ex-badge', null, r.badge) : null,
        el('span.num.ex-len', null, r.length)));
    });
    this.body.append(vgGroup('What',
      el('div.hl-field.ex-what', null, what),
      rows.length ? list : null,
      movie && !rows.length ? el('div.vg-label-dim.hl-note', null, EMPTY_NOTE) : null));

    // ---- format and quality
    const o = p.output;
    const note = (text: string) => el('div.vg-label-dim.hl-note', null, text);
    const format = pick(FORMATS, p.format, (v) => p.setFormat(v), 'What the export makes');
    format.disabled = p.exporting;
    const fields: (Node | null)[] = [this.field('Format', format)];
    if (!dem) {
      const size = pick(
        OUTPUT_SIZES.map((s): [string, string, boolean] => [`${s.width}x${s.height}`, s.label, OUTPUT_FPS.every((fps) => this.off(s.width, s.height, fps))]),
        `${o.width}x${o.height}`,
        (v) => {
          const [width, height] = v.split('x').map(Number);
          // keep the frame rate when the new size has it, else the nearest one it has
          const near = this.over ? nearestOffered(this.support, { width, height, fps: o.fps }) : { width, height, fps: o.fps };
          p.setOutput(near.width === width && near.height === height ? near : { width, height });
        });
      const view = isVertical(o) ? pick(
        VIEW_STEPS.map((s): [VerticalView, string] => [s.id, `${s.label} (${Math.round(degreesAcross(o.width, o.height, s.widen))} degrees across)`]),
        o.view ?? 'game', (v) => p.setOutput({ view: v }), VIEW_TITLE) : null;
      const fps = pick(
        OUTPUT_FPS.map((n): [string, string, boolean] => [String(n), `${n} fps`, this.off(o.width, o.height, n)]),
        String(o.fps), (v) => p.setOutput({ fps: Number(v) }));
      const quality = pick(
        QUALITY_STEPS.map((s): [string, string] => [String(s.crf), `${s.label} (${rateText(videoBitrate(o.width, o.height, o.fps, s.crf))})`]),
        String(o.crf), (v) => p.setOutput({ crf: Number(v) }), QUALITY_TITLE);
      const hud = pick(HUD_MODES.map((m): [HudMode, string] => [m.id, m.label]), o.hud ?? 'edit', (v) => p.setOutput({ hud: v }), HUD_TITLE);
      const blur = pick(BLUR_QUALITY, String(clampSamples(o.samples)), (v) => p.setOutput({ samples: Number(v) }), BLUR_TITLE);
      for (const s of [size, view, fps, quality, hud, blur]) if (s) s.disabled = p.exporting;
      const refused = this.over && !nothingOffered(this.support) && [...this.support.values()].includes(false);
      fields.push(
        this.field('Size', size),
        view ? this.field('View', view) : null,
        this.field('Frame rate', fps),
        this.field('Quality', quality),
        this.field('HUD', hud),
        this.field('Blur quality', blur),
        this.checked === 'busy' ? note(CHECKING_NOTE) : refused ? note(REFUSED_NOTE) : null,
        this.checked === 'gaps' ? note(GAPS_NOTE) : null,
        this.app.audio ? null : note(NO_SOUND_NOTE));
    } else {
      fields.push(
        note(DEMO_NOTE),
        cuts ? note(parts.length > 1 ? CUTS_NOTE_MANY : CUTS_NOTE) : null,
        movie && parts.length > 1 ? note(ZIP_NOTE) : null);
    }
    this.body.append(vgGroup('Format and quality', ...fields));

    // ---- go
    const zip = dem && parts.length > 1;
    const go = vgButton(dem ? (zip ? 'Export demos (.zip)' : 'Export demo (.dem)') : movie ? 'Export movie' : 'Export clip', () => { void this.run(); }, {
      disabled: p.exporting || !canExport,
      title: !canExport ? 'There is nothing to export yet'
        : zip ? 'Save each clip as its own demo, numbered in this order, in one .zip'
        : dem ? 'Save this part of the demo as a .dem file'
        : movie ? 'Render the movie, every clip in this order, to one MP4'
        : 'Render this clip with its edits to an MP4',
    });
    const add = vgButton('Add to queue', () => { this.queue.addTarget(); }, {
      disabled: p.exporting || !canExport,
      title: !canExport ? 'There is nothing to export yet' : 'Line this export up as it is now, to render it later with the others in the queue',
    });
    go.classList.add('is-next-step');
    if (makes) this.foot.append(el('div.hl-foot-line', null, el('span', { title: SIZE_TITLE }, makes)));
    // (sharing always makes a video of its own, whatever the format above says)
    const share = this.sharing?.open ? vgButton(movie ? 'Share movie...' : 'Share clip...', () => this.sharing!.start(p.target), {
      disabled: p.exporting || (movie && !(p.movieLength() > 0)), title: this.sharing.hint(movie ? 'movie' : 'clip'),
    }) : null;
    this.foot.append(share ? el('div.ex-ways', null, add, share) : add, go);

    // ---- queue
    this.body.append(this.queueGroup());
    this.body.scrollTop = keep;
  }

  /** The render queue: one block per entry, and the buttons of the whole queue. */
  private queueGroup(): HTMLElement {
    const q = this.queue, p = this.project;
    const busy = p.exporting;
    const open = q.nowOpen();
    const list = el('div.vg-inset.ex-queue');
    q.entries.forEach((e, i) => list.append(this.queueRow(e, i, open.path)));
    const ready = q.renderable();
    const all = vgButton('Render all', () => { void q.renderAll(); }, {
      isDefault: false, disabled: busy || !ready,
      title: ready ? 'Render every waiting export, one after another' : 'Nothing in the queue is waiting to be rendered',
    });
    const anyDone = q.entries.some((e) => e.state === 'done');
    const clear = anyDone ? vgButton('Remove finished', () => q.removeDone(), { disabled: busy, title: 'Take the finished exports off the list. The files stay.' }) : null;
    return vgGroup('Queue',
      q.problem() ? el('div.ex-q-problem', null, q.problem()) : null,
      q.entries.length ? list : el('div.vg-label-dim.hl-note', null, 'Nothing is lined up.'),
      q.entries.length ? el('div.hl-row.ex-queue-go', null, all, clear) : null);
  }

  private queueRow(e: QueueEntry, index: number, openPath: string | null): HTMLElement {
    const q = this.queue;
    const busy = this.project.exporting;
    const last = index === q.entries.length - 1;
    const other = e.demoPath !== openPath;
    const blocked = q.blocked(e);
    const small = (text: string, onClick: () => void, title: string, disabled = false) => vgButton(text, onClick, { small: true, title, disabled: busy || disabled });
    const buttons = el('div.hl-row.ex-q-btns', null,
      small('Up', () => q.move(e.id, -1), 'Render this one earlier', index === 0),
      small('Down', () => q.move(e.id, 1), 'Render this one later', last),
      small('Remove', () => q.remove(e.id), e.state === 'done' ? 'Take this off the list. The file stays.' : 'Take this off the queue'),
      e.state === 'done' ? small('Show in folder', () => { q.reveal(e.id).catch((err: unknown) => messageBox('Export queue', errorText(err))); }, e.file ?? '') : null,
      e.state === 'failed' || e.state === 'cancelled' ? small('Try again', () => q.again(e.id), 'Put this back in line') : null);
    return el(`div.ex-q-row.is-${e.state}`, null,
      el('div.ex-q-top', null,
        el('span.ex-q-name', { title: e.name }, e.name),
        el('span.ex-q-state', null, e.state === 'failed' ? 'Failed' : stateText(e))),
      el('div.ex-q-makes.vg-label-dim', null, other ? `${entryMakes(e)}, from ${e.demoName}` : entryMakes(e)),
      e.state === 'failed' && e.note ? el('div.ex-q-note', null, e.note) : null,
      e.state === 'done' && e.note ? el('div.ex-q-note.vg-label-dim', null, e.note) : null,
      blocked ? el('div.ex-q-note.vg-label-dim', null, blocked) : null,
      buttons);
  }

  /**
   * What will be exported, in order. A video: every item of the movie, or the one clip. Demo
   * files: one line per file, as neighbouring items of the same clip go into one demo.
   */
  private rows(parts: DemoPart[], clip: Highlight | null, dem: boolean): Row[] {
    const p = this.project;
    const row = (h: Highlight | null, seconds: number): Row => ({
      name: h ? `${h.playerName}, ${roundText(h)}` : 'Clip', badge: h?.badges[0] ?? '', length: fmtLength(seconds),
    });
    if (dem || clip) {
      const info = this.app.timeline?.info, recorded = info?.recordedEnd ?? info?.endTime ?? Infinity;
      return parts.map((part) => {
        const r = demoRangeOf(part.items);
        // a demo plays from its first moment to its last; a video only what the items keep
        return row(part.clip, dem ? Math.max(0, Math.min(r.end, recorded) - r.start) : part.items.reduce((sum, it) => sum + p.itemOutLength(it), 0));
      });
    }
    // (as long as each is in the movie, slow motion and all; a kill that is shown once more says so)
    return p.items().map((it) => {
      const h = p.clipOf(it), again = h && isAgain(p.items(), it) ? againKill(h, it) : null, made = row(h, p.itemOutLength(it));
      return h && again ? { ...made, name: `${h.playerName}, kill ${killNumber(h, again)} again` } : made;
    });
  }

  private field(label: string, ...controls: (Node | null)[]): HTMLElement {
    return el('div.hl-field', null, el('label', null, label), ...controls);
  }

  private async run(): Promise<void> {
    const p = this.project;
    if (p.exporting) return;
    const movie = p.target.kind === 'movie';
    if (p.format === 'dem') {
      const parts = p.targetParts();
      if (!parts.length) return;
      await this.whileExporting(() => runDemoExport(this.app, parts, p.targetName(), parts.length > 1 ? `Exporting ${parts.length} demos` : 'Exporting demo'));
      return;
    }
    const job = p.targetJob();
    if (!job) return;
    // the export renders through the main view's viewer: stop the preview from playing meanwhile
    this.app.pause();
    await this.whileExporting(() => runExport(this.app, job, movie ? 'Exporting movie' : 'Exporting clip'));
  }

  /** Run an export with the project marked as exporting, so every panel turns its buttons off. */
  private async whileExporting(work: () => Promise<void>): Promise<void> {
    const p = this.project;
    p.exporting = true;
    p.emit();
    try {
      await work();
    } finally {
      p.exporting = false;
      p.emit();
    }
  }
}
