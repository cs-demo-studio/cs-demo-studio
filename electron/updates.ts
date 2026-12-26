// The state of updates, as Settings and the start-up splash show it. It turns the updater library's
// events into that state and stands between it and the person: nothing downloads or installs unless
// they said so, and with keys (electron/updatekeys.ts) a new version is only offered once its
// signature was checked, and only installed when the downloaded file is still the signed one.
import { promises as fsp } from 'node:fs';
import type { UpdateStatus } from '../src/app/desktop.ts';
import { checkRelease, hashFile, type CheckOptions, type FoundUpdate, type Get, type SignedFile } from './updatecheck.ts';
import { downloadProblem, signatureProblem, updateProblem } from './updatetext.ts';

/** What is used of electron-updater's autoUpdater. */
export interface UpdaterLibrary {
  autoDownload: boolean;
  autoInstallOnAppQuit: boolean;
  disableWebInstaller: boolean;
  requestHeaders: Record<string, string> | null;
  on(event: string, listener: (...args: any[]) => void): unknown;
  checkForUpdates(): Promise<unknown>;
  downloadUpdate(): Promise<unknown>;
  quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean): void;
}

export interface UpdateParts {
  library: UpdaterLibrary;
  /** `portable`: checks only, there is nothing an installer could update. `off`: development and
   *  test runs do nothing at all. */
  mode: 'installed' | 'portable' | 'off';
  /** This program's version. */
  current: string;
  keys: readonly string[];
  /** For the signature check: a request, and the address of a file of the release with this tag. */
  get: Get;
  address: (tag: string, file: string) => string;
  wait?: CheckOptions['wait'];
  changed: (s: UpdateStatus) => void;
  log: (level: 'info' | 'warn' | 'error', text: string) => void;
  /** Tests shorten these. */
  checkMs?: number;
  stallMs?: number;
}

/** The library waits for GitHub without an end. After this the check counts as failed; an answer
 *  that still comes is taken. */
const CHECK_MS = 60_000;
/** A download without any news for this long is shown as standing still. */
const STALL_MS = 60_000;

export class Updates {
  status: UpdateStatus;
  private p: UpdateParts;
  /** The version that can be downloaded, and with keys what is signed about it. */
  private offer: { version: string; signed: SignedFile | null } | null = null;
  /** Grows with every check, so an answer that is out of date is dropped. */
  private round = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private file: string | null = null;

  constructor(p: UpdateParts) {
    this.p = p;
    this.status = this.full({ state: p.mode === 'off' ? 'dev' : 'idle' });
    const lib = p.library;
    lib.autoDownload = false;
    lib.autoInstallOnAppQuit = false;
    // this program's installer never fetches a second file
    lib.disableWebInstaller = true;
    // The library makes up a number for every copy, keeps it and sends it along, so that versions can be
    // handed out step by step. That is not done here, and nobody shall be told apart: it goes out empty.
    lib.requestHeaders = { 'x-user-staging-id': '' };
    if (p.mode === 'off') return;
    lib.on('update-not-available', () => {
      if (this.holdsUpdate()) return;
      this.round++;
      this.offer = null;
      this.set({ state: 'none' });
    });
    lib.on('update-available', (found: FoundUpdate) => { void this.found(found); });
    lib.on('download-progress', (d: { percent: number }) => {
      if (this.status.state !== 'downloading') return;
      this.set({ state: 'downloading', version: this.offer?.version, percent: d.percent });
      this.watchDownload();
    });
    lib.on('update-downloaded', (d: { version: string; downloadedFile?: string }) => {
      if (this.status.state !== 'downloading' || !this.offer) return;
      if (d.version !== this.offer.version) {
        const wrong = `version ${JSON.stringify(d.version)} came instead of ${this.offer.version}`;
        p.log('error', wrong);
        this.downloadFailed(new Error(wrong));
        return;
      }
      this.file = d.downloadedFile ?? null;
      this.set({ state: 'ready', version: d.version });
    });
    lib.on('error', (err: unknown) => {
      p.log('error', text(err));
      if (this.status.state === 'checking') this.checkFailed(err);
      else if (this.status.state === 'downloading') this.downloadFailed(err);
    });
  }

  private full(s: Omit<UpdateStatus, 'current' | 'portable'>): UpdateStatus {
    return { ...s, current: this.p.current, ...(this.p.mode === 'portable' ? { portable: true } : {}) };
  }

  private set(s: Omit<UpdateStatus, 'current' | 'portable'>): void {
    clearTimeout(this.timer);
    this.status = this.full(s);
    this.p.changed(this.status);
  }

  /** One thing to do later, unless the state changes before. */
  private after(ms: number, todo: () => void): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(todo, ms);
    this.timer.unref?.();
  }

  /** Checking again would hide a download under way or "Restart and update". */
  private holdsUpdate(): boolean { return this.status.state === 'downloading' || this.status.state === 'ready'; }

  // ---------------------------------------------------------------- check

  check(): void {
    if (this.p.mode === 'off' || this.status.state === 'checking' || this.holdsUpdate()) { this.p.changed(this.status); return; }
    if (!this.round && !this.p.keys.length) this.p.log('warn', 'this copy has no keys: signatures of updates are not checked');
    this.round++;
    this.set({ state: 'checking' });
    this.after(this.p.checkMs ?? CHECK_MS, () => this.checkFailed(new Error('Request timed out')));
    const round = this.round;
    // errors come as an "error" event as well
    this.p.library.checkForUpdates().catch((err) => { if (round === this.round && this.status.state === 'checking') this.checkFailed(err); });
  }

  private checkFailed(err: unknown): void {
    this.round++;
    // what an earlier check found is still there to get
    if (this.offer) { this.set({ state: 'available', version: this.offer.version }); return; }
    const p = updateProblem(err);
    this.set(p.state === 'error' ? { state: 'error', error: p.text } : { state: 'none' });
  }

  private async found(update: FoundUpdate): Promise<void> {
    if (this.holdsUpdate()) return;
    // from here on the library would download this version, whatever was offered before
    this.offer = null;
    const round = ++this.round;
    if (!this.p.keys.length) {
      this.offer = { version: update.version, signed: null };
      this.set({ state: 'available', version: update.version });
      return;
    }
    if (this.status.state !== 'checking') this.set({ state: 'checking' }); else clearTimeout(this.timer);
    const tag = /^v?\d+\.\d+\.\d+[0-9A-Za-z.-]*$/.test(update.tag ?? '') ? update.tag! : `v${update.version}`;
    const v = await checkRelease(update, { keys: this.p.keys, get: this.p.get, address: (file) => this.p.address(tag, file), wait: this.p.wait });
    if (round !== this.round) return;
    if (v.kind === 'signed') {
      this.p.log('info', `version ${v.file.version} is signed by the maker: ${v.file.name}, ${v.file.size} bytes, sha512 ${v.file.sha512}`);
      this.offer = { version: v.file.version, signed: v.file };
      this.set({ state: 'available', version: v.file.version });
    } else if (v.kind === 'not signed') {
      this.p.log('error', `version ${JSON.stringify(update.version)} (${tag}) is not offered: ${v.why}`);
      // the number only: nobody has vouched for the rest of that text
      this.set({ state: 'unsigned', version: /^\d+\.\d+\.\d+/.exec(update.version)?.[0] });
    } else {
      this.p.log('warn', `the signature of version ${JSON.stringify(update.version)} could not be checked: ${text(v.error)}`);
      this.set({ state: 'error', error: signatureProblem(v.error) });
    }
  }

  // ---------------------------------------------------------------- download

  /** Downloads the version that is offered. False when there is none. */
  download(): boolean {
    if (this.p.mode !== 'installed' || this.status.state !== 'available' || !this.offer) return false;
    this.set({ state: 'downloading', version: this.offer.version, percent: 0 });
    this.watchDownload();
    this.p.library.downloadUpdate().catch((err) => { if (this.status.state === 'downloading') this.downloadFailed(err); });
    return true;
  }

  private watchDownload(): void {
    this.after(this.p.stallMs ?? STALL_MS, () => {
      this.p.log('warn', 'nothing of the update has arrived for a while');
      this.set({ ...this.status, stalled: true });
    });
  }

  /** The download failed: the update is still there to get. */
  private downloadFailed(err: unknown): void {
    this.set({ state: 'available', version: this.offer?.version, error: `The last download failed: ${downloadProblem(err)}` });
  }

  // ---------------------------------------------------------------- install

  /** Right before the installer is started: whether the downloaded file is still there and still the
   *  signed one. When it is not, it is deleted and the state says why. */
  async fileIsGood(): Promise<boolean> {
    if (this.status.state !== 'ready' || !this.offer) return false;
    const { version, signed } = this.offer;
    if (!signed && this.p.keys.length) return false; // cannot happen, and must not
    let problem = 'The downloaded file is gone, so it was not installed. Often a virus scanner has removed it.';
    if (this.file) {
      try {
        if (!signed) { await fsp.access(this.file); return true; }
        const is = await hashFile(this.file);
        if (is.sha512 === signed.sha512 && is.size === signed.size) return true;
        this.p.log('error', `${this.file} is not the signed file: ${is.size} bytes, sha512 ${is.sha512}`);
        problem = 'The downloaded file was changed on this PC, so it was not installed.';
      } catch (err) {
        this.p.log('error', `${this.file} cannot be read: ${text(err)}`);
      }
      // the library would take a file that is there without looking into it again
      await fsp.rm(this.file, { force: true }).catch(() => {});
    } else if (!signed) {
      return true;
    }
    this.file = null;
    this.set({ state: 'available', version, error: problem });
    return false;
  }

  /** Starts the installer; the library quits the program right after it. */
  install(): void { this.p.library.quitAndInstall(false, true); }

  /** The program is still running although the installer should have been started. */
  installFailed(): void {
    if (this.status.state !== 'ready') return;
    this.set({ state: 'available', version: this.status.version, error: 'It could not be installed.' });
  }
}

function text(err: unknown): string {
  return err instanceof Error ? err.stack ?? err.message : String((err as { message?: string } | null)?.message ?? err);
}
