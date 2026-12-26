// A made-up update for development runs (KZDS_SPLASH_TEST=found, see electron/main.ts): version 9.9.9
// is out, its first download breaks off, the second one arrives, and its installer never starts.
// Nothing is downloaded, written or run.
import { EventEmitter } from 'node:events';
import type { UpdaterLibrary } from './updates.ts';

export class MadeUpUpdate extends EventEmitter implements UpdaterLibrary {
  autoDownload = false;
  autoInstallOnAppQuit = false;
  disableWebInstaller = true;
  requestHeaders = null;
  private tries = 0;

  async checkForUpdates(): Promise<void> {
    await new Promise((r) => { setTimeout(r, 900); });
    this.emit('update-available', { version: '9.9.9' });
  }

  async downloadUpdate(): Promise<void> {
    const breaks = this.tries++ === 0;
    let percent = 0;
    const t = setInterval(() => {
      percent += 4;
      if (breaks && percent > 45) { clearInterval(t); this.emit('error', new Error('net::ERR_CONNECTION_RESET')); return; }
      if (percent >= 100) { clearInterval(t); this.emit('update-downloaded', { version: '9.9.9' }); return; }
      this.emit('download-progress', { percent });
    }, 250);
  }

  quitAndInstall(): void { /* the installer does not start */ }
}
