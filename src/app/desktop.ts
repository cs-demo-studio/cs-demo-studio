// The bridge the installed program puts on window.kzds (electron/preload.cjs). In a plain browser
// (npm run dev, npm start) there is none, and everything here answers "not there".

export interface UpdateStatus {
  /** `available`: a new version is out and can be downloaded. `unsigned`: there is one, but it does
   *  not carry the maker's signature and is not offered. `dev`: not the installed program. */
  state: 'idle' | 'checking' | 'none' | 'available' | 'downloading' | 'ready' | 'unsigned' | 'error' | 'dev';
  current: string;          // installed version
  version?: string;         // the new version, when there is one
  percent?: number;         // download progress 0..100
  stalled?: boolean;        // downloading, but nothing has arrived for a minute
  /** `error`: why the check failed. `available`: a sentence about the last try to get it. */
  error?: string;
  /** The portable copy: it checks, but new versions come from the download page. */
  portable?: boolean;
}

export interface DesktopBridge {
  version: string;
  /** `title` is what the window of Windows says at its top. */
  pickFolder(start?: string, title?: string): Promise<string | null>;
  checkForUpdates(): Promise<void>;
  downloadUpdate(): void;
  installUpdate(): void;
  getSplash(): Promise<boolean>;
  setSplash(on: boolean): void;
  getUpdateStatus(): Promise<UpdateStatus>;
  onUpdate(cb: (s: UpdateStatus) => void): () => void;
  openExternal(url: string): void;
  /** Puts a text on the clipboard, also while the window is behind others. False when another program holds it. */
  copy?(text: string): Promise<boolean>;
  /** The window is about to close: `save` is waited for before it does. When it fails, or has not answered
   *  after 3 seconds, the person is asked. */
  onBeforeClose(save: () => Promise<void>): void;
  /** A video or the render queue is being made, or a clip is being shared (null: not any more). Windows stays
   *  awake meanwhile, closing asks first, and the taskbar button shows the progress (0 to 1, null when unknown). */
  setBusy(busy: { what: 'export' | 'queue' | 'share'; progress: number | null } | null): void;
  /** A demo that is opened from Explorer, by its whole path. The answer is the one the program was started with (null:
   *  none), or one that came before the page asked; `cb` gets every later one. */
  onFile?(cb: (file: string) => void): Promise<string | null>;
  /** The page begins to open it, or nobody wants it any more: it is not handed over again after a reload. */
  fileTaken?(file: string): void;
  /** Resolves when the window is on the screen. */
  whenShown?(): Promise<void>;
  /** The text for a problem report: version, Windows, graphics card and the last lines of the log.
   *  `page`: a few lines the page knows (the open demo, whether the game was found). */
  getReport(page?: string[]): Promise<string>;
  openLogFolder(): void;
}

export function desktop(): DesktopBridge | null {
  return (window as unknown as { kzds?: DesktopBridge }).kzds ?? null;
}
