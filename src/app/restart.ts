// "Restart and update" in Settings, up to the moment the program takes over (window.kzds.installUpdate).
// The program then goes the way of every closing: it asks the page to save once more, and the person
// when that did not work (electron/closing.ts). Here the waiting edits get more time than that.

/** Longest wait for the edits to be written before the program is asked to restart anyway. */
export const FLUSH_TIMEOUT_MS = 15_000;

export interface RestartParts {
  exportRunning(): boolean;
  /** Writes the edits that wait. */
  flushProjectSaves(): Promise<void>;
  /** Hands over to the program, which closes and starts the installer. */
  installUpdate(): void;
}

/** `exporting`: nothing was done, a video is being made. The others hand over to the program. */
export type RestartResult = 'exporting' | 'saved' | 'not saved' | 'too slow';

export async function restartForUpdate(p: RestartParts, limitMs = FLUSH_TIMEOUT_MS): Promise<RestartResult> {
  if (p.exportRunning()) return 'exporting';
  let result: RestartResult = 'saved';
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<'too slow'>((r) => { timer = setTimeout(() => r('too slow'), limitMs); });
  try {
    result = await Promise.race([p.flushProjectSaves().then(() => 'saved' as const), timeout]);
    if (result === 'too slow') console.warn(`[updates] the edits were not written within ${limitMs / 1000} s`);
  } catch (err) {
    console.warn('[updates] saving the edits before the restart failed', err);
    result = 'not saved';
  } finally {
    clearTimeout(timer);
  }
  // an export may have started while the edits were written
  if (p.exportRunning()) return 'exporting';
  p.installUpdate();
  return result;
}
