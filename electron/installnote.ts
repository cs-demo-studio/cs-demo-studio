// A note from one start of the program to the next: which version is being installed. The installer
// runs when this program has ended, so only the next start can see whether it worked. The updater
// library says nothing when the installer is blocked or taken away, often by a virus scanner.
import { readFileSync, rmSync, writeFileSync } from 'node:fs';

export interface InstallNote {
  /** The version that is being installed, and the one that was running. */
  version: string;
  from: string;
  /** When the installer was started (Date.now()). */
  at: number;
  /** A demo that was opened from Explorer and that nobody has seen yet: the next start opens it. */
  file?: string;
}

/** Written at once, not later: the program ends right after it. */
export function writeInstallNote(file: string, note: InstallNote): void {
  try { writeFileSync(file, JSON.stringify(note)); } catch (err) { console.warn('[updates] no note for the next start:', err); }
}

export function removeInstallNote(file: string): void {
  try { rmSync(file, { force: true }); } catch { /* it is looked at again */ }
}

/** The installation that did not work: the program is still the version it was before. The note stays
 *  until the person was told. A note that is done with, or that cannot be read, is removed. */
export function failedInstall(file: string, current: string): InstallNote | null {
  let raw: string;
  try { raw = readFileSync(file, 'utf8'); } catch { return null; }
  try {
    const n = JSON.parse(raw) as Partial<InstallNote> | null;
    if (typeof n?.version === 'string' && /^\d+\.\d+\.\d+[0-9A-Za-z.-]*$/.test(n.version) && n.from === current && n.version !== current) {
      return { version: n.version, from: n.from, at: Number(n.at) || 0 };
    }
  } catch { /* not a note */ }
  removeInstallNote(file);
  return null;
}

/** A demo waits this long for the new version. The installer needs less than a minute. */
const WAITS_MS = 10 * 60_000;

/** The demo in the note. It is there for one start only. */
export function waitingDemo(file: string, now = Date.now()): string | null {
  try {
    const { file: demo, ...note } = JSON.parse(readFileSync(file, 'utf8')) as InstallNote;
    if (typeof demo !== 'string') return null;
    writeInstallNote(file, note);
    return Math.abs(now - Number(note.at)) < WAITS_MS ? demo : null;
  } catch { return null; }
}

/** The installer needs a moment and stops the old program by itself. Before this has passed, an old
 *  version that is running again says nothing yet about the installation. */
const SETTLE_MS = 30_000;

/** How long to wait before the person is told. */
export function settleTime(note: InstallNote, now = Date.now()): number {
  return Math.min(SETTLE_MS, Math.max(0, note.at + SETTLE_MS - now));
}
