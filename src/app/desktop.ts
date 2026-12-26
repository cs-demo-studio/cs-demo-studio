// The bridge the installed program puts on window.kzds (electron/preload.cjs). In a plain browser
// (npm run dev, npm start) there is none, and everything here answers "not there".

export interface UpdateStatus {
  state: 'idle' | 'checking' | 'none' | 'available' | 'downloading' | 'ready' | 'error' | 'dev' | 'portable';
  current: string;          // installed version
  version?: string;         // the new version, when there is one
  percent?: number;         // download progress 0..100
  notes?: string;           // release notes (plain text)
  error?: string;
}

export interface DesktopBridge {
  version: string;
  pickFolder(start?: string): Promise<string | null>;
  pickFile(filters?: { name: string; extensions: string[] }[]): Promise<string | null>;
  checkForUpdates(): Promise<void>;
  downloadUpdate(): void;
  installUpdate(): void;
  getSplash(): Promise<boolean>;
  setSplash(on: boolean): void;
  getUpdateStatus(): Promise<UpdateStatus>;
  onUpdate(cb: (s: UpdateStatus) => void): () => void;
  openExternal(url: string): void;
  /** The window is about to close: `save` is waited for (a few seconds at most) before it does. */
  onBeforeClose(save: () => Promise<void>): void;
  /** A video or the render queue is being made (null: not any more). Windows stays awake meanwhile,
   *  closing asks first, and the taskbar button shows the progress (0 to 1, null when unknown). */
  setBusy(busy: { what: 'export' | 'queue'; progress: number | null } | null): void;
  /** The text for a problem report: version, Windows, graphics card and the last lines of the log. */
  getReport(): Promise<string>;
  openLogFolder(): void;
}

export function desktop(): DesktopBridge | null {
  return (window as unknown as { kzds?: DesktopBridge }).kzds ?? null;
}
