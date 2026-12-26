// A stand-in for electron-updater: the test says what GitHub answers and whether the installer
// starts. quitAndInstall does what electron-updater 6.8.11 does: the installer is started, a failure
// is usually told to nobody, and the program is asked to quit either way.
import { EventEmitter } from 'node:events';
import { app, events } from './electron.ts';

class Library extends EventEmitter {
  autoDownload = true;
  autoInstallOnAppQuit = true;
  disableWebInstaller = false;
  logger: unknown = null;
  /** What a check finds: an event with its argument, or null for no answer at all. */
  finds: [string, unknown] | null = ['update-not-available', {}];
  /** starts, blocked (nobody is told), or refused: the library itself cannot even try. */
  installer: 'starts' | 'blocked' | 'refused' = 'starts';
  async checkForUpdates() {
    events.push('check');
    this.emit('checking-for-update');
    if (this.finds) { const f = this.finds; setImmediate(() => this.emit(...f)); }
  }
  async downloadUpdate() { events.push('download'); }
  quitAndInstall() {
    events.push(`installer ${this.installer}`);
    if (this.installer === 'refused') this.emit('error', new Error("No update filepath provided, can't quit and install"));
    else setImmediate(() => app.quit());
  }
}
export const autoUpdater = new Library();
export default { autoUpdater };
