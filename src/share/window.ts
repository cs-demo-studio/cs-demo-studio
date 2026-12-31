// "Share clip" and "Share movie": a title and one tick, then Upload. The person signs in in the browser when nobody is, the
// video is made and sent under one bar, and at the end the window has the link.
//
// It is one window from the first moment to the last, and what the person has typed stays in it. When something goes wrong
// it says so in a sentence, and "Try again" goes on where it was: a video that is made is not made again. Cancel leaves
// nothing behind at any moment, here or on the site.
import './share.css';
import type { StudioApp } from '../app/app.ts';
import { desktop } from '../app/desktop.ts';
import { whenDemoOpens } from '../app/loaddemo.ts';
import { SAMPLE } from '../app/sample.ts';
import { appMoveWorld } from '../clips/compositor.ts';
import { fmtLength } from '../clips/dom.ts';
import { outputText, sizeText } from '../clips/output.ts';
import { planJob } from '../clips/plan.ts';
import { pause, throwIfAborted, untilAborted } from '../clips/wait.ts';
import { TITLE_MOST, type ShareFacts, type ShareStatus } from '../contract/share.ts';
import { FrameThumb } from '../highlights/exportdialog.ts';
import type { ExportTarget, Project } from '../highlights/project.ts';
import type { Thumbs } from '../highlights/thumbs.ts';
import type { Highlight, RenderJob } from '../highlights/types.ts';
import { copyText } from '../ui/clipboard.ts';
import { clear, errorText, h, setText, toggleClass } from '../ui/dom.ts';
import { button, checkBox, Dialog, messageBox, ProgressBar } from '../ui/widgets.ts';
import type { ShareApi } from './api.ts';
import { makeShare, MAKING, type Made } from './make.ts';
import { factsFor, killsIn, pictureFrame, previewPart, sendingCost, shareOutput, Steps, titleFor, tooLong, tooShort, uploadBytes, uploadText } from './plan.ts';

export const SAMPLE_CLIP = 'This is a clip of the sample match. Share one from a demo of your own.';
/** The last choice of the tick. */
const LISTED_KEY = 'kzds.shareListed';
/** Between two looks at the browser's answer, and at an upload. */
const ANSWER_MS = 500, STATUS_MS = 250;
const ALIVE_MS = 60_000;
/** An Enter this soon after the window has opened belongs to the button that opened it. */
const ENTER_MS = 500;

/** What the window needs of the program. */
export interface SharePlaces {
  app: StudioApp;
  project: Pick<Project, 'jobOf' | 'byId' | 'exporting' | 'emit'>;
  thumbs: Pick<Thumbs, 'show'>;
  api: ShareApi;
}

/** Opens the window for a clip or the movie. */
export async function openShare(places: SharePlaces, target: ExportTarget): Promise<void> {
  const { app, project } = places, movie = target.kind === 'movie', job = project.jobOf(target);
  if (app.state.demoPath === SAMPLE.path) { await messageBox(movie ? 'Share movie' : 'Share clip', SAMPLE_CLIP); return; }
  if (!job || !app.timeline || project.exporting) return;
  // (its sound would go on behind the window)
  app.pause();
  await new ShareWindow(places, job, movie).closed;
}

/** The person said no in the browser: back to the window as it was. */
class SaidNo extends Error {}

class ShareWindow {
  readonly closed: Promise<void>;
  private places: SharePlaces;
  private timeline: StudioApp['timeline'];
  /** What the video is made of, and what is known about it. */
  private job: RenderJob;
  private seconds: number;
  private frame: number;
  private facts: Omit<ShareFacts, 'title' | 'listed'>;
  private suggestion: string;

  /** The share on the local server, once there is one, and what was made for it. */
  private share = '';
  private made: Made | null = null;
  private first: Highlight | undefined;
  /** Who is signed in as far as the program knows; undefined while it has to ask the site. */
  private name: string | null | undefined;
  /** What the site is called. */
  private host = 'the clip site';
  /** What runs now. */
  private work: AbortController | null = null;
  /** How often Upload or Try again was pressed. */
  private goes = 0;
  private alive: ReturnType<typeof setInterval> | undefined;
  private ended = false;

  private dlg: Dialog;
  private title: HTMLInputElement;
  private listed: ReturnType<typeof checkBox>;
  private picture: HTMLElement;
  private still = h('img', { alt: '', draggable: 'false' });
  private about = h('div.vg-label-dim');
  private line = h('div.share-line', { role: 'status' });
  private bar = new ProgressBar();
  private form: HTMLElement;
  private link = h('input.vg-input', { type: 'text', readOnly: true, spellcheck: false });
  private page: HTMLElement;
  private forget: () => void;
  private resolve!: () => void;

  constructor(places: SharePlaces, job: RenderJob, movie: boolean) {
    const { app, project, thumbs } = places, tl = this.timeline = app.timeline!;
    this.places = places;
    this.closed = new Promise((r) => { this.resolve = r; });
    this.job = { ...job, output: shareOutput(app.aspect, job.output) };
    const plan = planJob(this.job, appMoveWorld(app)), clips = [...new Set(this.job.clips.map((c) => project.byId(c.highlightId)))].filter((c): c is Highlight => !!c);
    const { output } = this.job, kills = killsIn(plan, (id) => project.byId(id), (slot, t) => tl.nameAt(slot, t));
    this.seconds = plan.duration;
    // (only through a player's eyes there is a flashbang to be blinded by)
    const { showWhiteout } = this.job.show ?? app.state;
    this.frame = pictureFrame(plan, kills, output.fps, (t) => Math.max(0, ...plan.at(t).layers.map(({ camera: c, demoTime }) => (c.mode === 'pov' ? app.viewer.covered?.(c.slot, demoTime, showWhiteout) ?? 0 : 0))));
    this.facts = factsFor(plan, output, clips, tl.info.mapName, kills);
    this.suggestion = titleFor(clips, tl.info.mapName, movie);

    this.dlg = new Dialog(movie ? 'Share movie' : 'Share clip', { width: 600, onClose: () => this.leave() });
    this.title = h('input.vg-input', { type: 'text', spellcheck: false, maxLength: TITLE_MOST, placeholder: this.suggestion });
    this.title.value = this.suggestion;
    this.listed = checkBox('Show it on the home page', wasListed(), () => {});
    this.form = h('div.share-main', null, h('label.vg-label', null, 'Title', this.title), this.listed.el,
      h('div.vg-label-dim', null, 'Without the tick it is in no list. People need the link to watch it.'));
    const since = performance.now();
    this.form.addEventListener('keydown', (ev) => {
      if (ev.key !== 'Enter') return;
      ev.preventDefault();
      if (!ev.repeat && performance.now() - since > ENTER_MS) this.dlg.buttons.querySelector<HTMLElement>('.is-default')?.click();
    });
    this.page = h('div.share-main', { hidden: true });
    this.picture = h('div.share-picture', null, this.still);
    setText(this.about, `${outputText(output)}, ${fmtLength(this.seconds)}, about ${sizeText(uploadBytes(output, this.seconds))} to upload`);
    this.dlg.body.insertBefore(h('div.share', null, h('div.share-top', null, this.picture, this.form, this.page), this.about, this.bar.el, this.line), this.dlg.buttons);
    // another demo takes the place of the one that this clip is from; a video that is made does not need it any more
    this.forget = whenDemoOpens(() => { if (!this.made) this.cancel(); });
    addEventListener('pagehide', this.gone);
    this.ready();
    this.dlg.open();
    this.title.focus();
    this.title.select();
    this.first = clips[0];
    if (this.first) thumbs.show(this.first, this.still);
  }

  // ------------------------------------------------------------------ what it shows

  /** The buttons at the bottom; the first one that is not Cancel or Close is the default. */
  private buttons(...list: [string, () => void, boolean?][]): HTMLButtonElement[] {
    const made = list.map(([text, act, isDefault]) => button(text, act, { cls: 'dlg-btn', isDefault }));
    clear(this.dlg.buttons);
    this.dlg.buttons.append(...made);
    return made;
  }

  /** The title and the tick can be changed, or not while something runs. */
  private open(on: boolean): void {
    // (what is selected in the field would stay lit up)
    if (!on) globalThis.getSelection?.()?.removeAllRanges();
    this.title.disabled = this.listed.input.disabled = !on;
    this.dlg.setClosable(on);
  }

  private say(text: string, ...more: HTMLElement[]): void {
    this.line.replaceChildren(h('span', null, text), ...more);
    this.dlg.fit();
  }

  /** Before Upload: who is signed in, or that the clip is too long or too short. */
  private ready(): void {
    this.bar.el.hidden = true;
    toggleClass(this.line, 'is-problem', false);
    this.open(true);
    const [upload] = this.buttons(['Upload', () => void this.go(), true], ['Cancel', () => this.cancel()]);
    if (tooLong(this.seconds) || tooShort(this.seconds)) {
      upload.disabled = true;
      toggleClass(this.line, 'is-problem', true);
      this.say(tooShort(this.seconds) ? 'This clip is too short to share.' : `A shared clip can be up to 3 minutes long. This one is ${fmtLength(this.seconds)}.`);
      return;
    }
    this.say('');
    this.unlessGone(this.places.api.state().then((s) => { this.host = s.host; return s; }), ({ name }) => { this.whoIsThere(name); });
  }

  /** What comes of an answer that is only good for the window as it is now: after Upload it says something else. */
  private unlessGone<T>(answer: Promise<T>, then: (v: T) => void): void {
    const { goes } = this, still = (): boolean => goes === this.goes && !this.ended;
    answer.then((v) => { if (still()) then(v); }, (err: unknown) => { if (still()) this.problem(err); });
  }

  private whoIsThere(name: string | null): void {
    this.name = name;
    if (name === null) { this.say(`You are not signed in to ${this.host}. Your browser opens when you press Upload.`); return; }
    this.say(`You are signed in to ${this.host} as ${name}.`, button('Sign out', () => this.unlessGone(this.places.api.signOut(), () => {
      this.whoIsThere(null);
      // (the button that had the keyboard is gone)
      this.dlg.buttons.querySelector<HTMLElement>('.is-default')?.focus();
    }), { cls: 'is-small' }));
  }

  /** Something runs: the bar with what it is, or only a line. */
  private running(text: string, bar: boolean): void {
    this.open(false);
    toggleClass(this.line, 'is-problem', false);
    this.bar.el.hidden = !bar;
    this.buttons(['Cancel', () => this.cancel()]);
    this.say(text);
  }

  private problem(err: unknown): void {
    if (this.ended) return;
    this.bar.el.hidden = true;
    this.open(true);
    toggleClass(this.line, 'is-problem', true);
    const [again] = this.buttons(['Try again', () => void this.go(), true], ['Cancel', () => this.cancel()]);
    this.say(errorText(err));
    again.focus();
  }

  /** The clip is on the site. */
  private async shared(url: string, before: boolean): Promise<void> {
    this.dlg.setTitle('Clip shared');
    this.dlg.setClosable(true);
    this.form.hidden = this.about.hidden = this.bar.el.hidden = this.line.hidden = true;
    this.page.hidden = false;
    this.link.value = url;
    const copied = h('div.vg-label', { role: 'status' });
    this.page.append(...before ? [h('div.vg-label', null, 'You have shared this clip before. This is its link.')] : [], this.link, copied,
      ...(this.made?.notes ?? []).map((n) => h('div.vg-label-dim', null, n)));
    const copy = async (): Promise<boolean> => {
      const done = await copyText(this.link);
      setText(copied, done ? 'The link is copied.' : 'Press Ctrl+C to copy the link.');
      return done;
    };
    const [, openPage] = this.buttons(['Copy link', () => void copy()], ['Open page', () => openInBrowser(url), true], ['Close', () => { this.dlg.close(); this.leave(); }]);
    this.dlg.fit();
    // (when it could not be copied the link is selected, and stays so)
    if (await copy()) openPage.focus();
  }

  // ------------------------------------------------------------------ from Upload to the link

  /** Upload and Try again: everything that is still missing, one after the other. */
  private async go(): Promise<void> {
    if (this.work || this.ended) return;
    this.goes++;
    const { api } = this.places, work = this.work = new AbortController(), { signal } = work, steps = new Steps();
    try {
      localStorage.setItem(LISTED_KEY, this.listed.checked ? '1' : '0');
    } catch { /* storage off */ }
    const facts = { ...this.facts, title: this.title.value.trim() || this.suggestion, listed: this.listed.checked };
    try {
      this.bar.set(0);
      for (let signIns = 0; ;) {
        throwIfAborted(signal);
        if (this.name === null) {
          if (++signIns > 2) throw new Error('The site does not take your sign-in. Try again later.');
          await this.signIn(signal);
          this.name = undefined;
        }
        // (the site is asked first whether they may share one more clip of this size, so that no video is made for nothing)
        this.busy(0);
        this.running(`Connecting to ${this.host}...`, true);
        this.name = await api.check(this.made?.bytes ?? uploadBytes(this.job.output, this.seconds), signal);
        if (this.name === null) continue;
        this.made ??= await this.make(steps, signal);
        const end = await this.send(facts, this.made.bytes, steps, signal);
        if (end.state === 'done') { await this.shared(end.url!, !!end.before); return; }
        if (end.state !== 'signed out') throw new Error(end.error);
        this.name = null;
      }
    } catch (err) {
      if (this.ended) return;
      if (err instanceof SaidNo) this.ready();
      else {
        await this.stillThere();
        this.problem(err);
      }
    } finally {
      this.work = null;
      this.busy(null);
    }
  }

  /** Windows stays awake while a clip is made and sent, the taskbar shows how far it is, and closing the program asks first. */
  private busy(progress: number | null): void {
    // (after Cancel the encoder takes a moment to stop, but nobody is to be asked about that)
    if (progress === null || !this.ended) desktop()?.setBusy?.(progress === null ? null : { what: 'share', progress });
  }

  private async signIn(signal: AbortSignal): Promise<void> {
    const { api } = this.places;
    // (waiting for a person is no work)
    this.busy(null);
    this.running(`Connecting to ${this.host}...`, false);
    const { id, url } = await api.signIn();
    try {
      throwIfAborted(signal);
      this.say('Sign in in your browser, then come back here.');
      openInBrowser(url);
      for (;;) {
        await untilAborted(pause(ANSWER_MS), signal);
        const { state, error } = await api.signInAnswer(id);
        if (state === 'done') return;
        if (state === 'cancelled') throw new SaidNo();
        if (state !== 'waiting') throw new Error(error ?? 'You did not sign in within ten minutes. "Try again" opens your browser once more.');
      }
    } finally { void api.stopSignIn(id).catch(() => { /* it ends by itself */ }); }
  }

  private async make(steps: Steps, signal: AbortSignal): Promise<Made> {
    const { app, api, project, thumbs } = this.places, { output } = this.job;
    if (app.timeline !== this.timeline) throw new Error('Another demo is open now. Open the one of this clip and share it from there.');
    this.running(MAKING, true);
    if (!this.share) {
      const share = await api.begin();
      // (Cancel was quicker, and did not know of it)
      if (signal.aborted) void api.cancel(share).catch(() => { /* it has no files */ });
      throwIfAborted(signal);
      this.share = share;
      this.alive = setInterval(() => { api.alive(share).catch(() => { /* the next step says why */ }); }, ALIVE_MS);
    }
    const thumb = new FrameThumb(output.width, output.height);
    thumb.el.style.margin = '0';
    project.exporting = true;
    project.emit();
    try {
      return await makeShare(app, api, {
        share: this.share, job: this.job, seconds: this.seconds, picture: this.frame, part: previewPart(this.seconds, this.frame / output.fps), steps, signal,
        say: (text) => { if (!signal.aborted) this.say(text); },
        moved: () => { this.bar.set(steps.at); this.busy(steps.at); },
        // (the picture of the clip gives way once there is a frame to see)
        onFrame: (canvas, n) => { thumb.onFrame(canvas, n); if (!thumb.el.parentNode) this.picture.replaceChildren(thumb.el); },
      });
    } finally {
      this.picture.replaceChildren(this.still);
      project.exporting = false;
      project.emit();
      if (this.first && !this.still.src) thumbs.show(this.first, this.still);
    }
  }

  private async send(facts: ShareFacts, bytes: number, steps: Steps, signal: AbortSignal): Promise<ShareStatus> {
    const { api } = this.places;
    steps.begin(sendingCost(bytes), 0);
    this.running(uploadText(0, bytes), true);
    await api.send(this.share, facts);
    for (;;) {
      throwIfAborted(signal);
      const s = await api.status(this.share);
      throwIfAborted(signal);
      if (s.lost) this.made = null;
      if (s.state !== 'sending') return s;
      this.bar.set(steps.set(s.sent / Math.max(1, s.total)));
      this.busy(steps.at);
      this.say(s.again ? 'The connection broke. It is tried again in a moment.' : uploadText(s.sent, s.total));
      await untilAborted(pause(STATUS_MS), signal);
    }
  }

  /** What was made is kept by the local server. When that has given it up, everything has to be made again. */
  private async stillThere(): Promise<void> {
    if (!this.share || await this.places.api.alive(this.share).then(() => true, () => false)) return;
    clearInterval(this.alive);
    this.share = '';
    this.made = null;
  }

  // ------------------------------------------------------------------ the end

  private cancel(): void {
    this.dlg.close();
    this.leave();
  }

  /** The window has closed. What is not on the site by now is given up. */
  private leave(): void {
    if (this.ended) return;
    this.ended = true;
    const { api } = this.places, done = !this.page.hidden;
    this.work?.abort();
    this.busy(null);
    clearInterval(this.alive);
    this.forget();
    removeEventListener('pagehide', this.gone);
    if (this.share) void (done ? api.close(this.share) : api.cancel(this.share)).catch((err: unknown) => { console.warn('[share] the local server did not hear of the end', errorText(err)); });
    this.resolve();
  }

  private gone = (): void => { if (this.share) this.places.api.leave(this.share); };
}

function wasListed(): boolean {
  try { return localStorage.getItem(LISTED_KEY) !== '0'; } catch { return true; }
}

function openInBrowser(url: string): void {
  const d = desktop();
  if (d) d.openExternal(url); else window.open(url, '_blank', 'noopener');
}
