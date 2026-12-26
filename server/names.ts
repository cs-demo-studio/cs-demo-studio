// The program's own folders. Up to version 3.1 it had another name, and a folder with that name stays
// in use: nothing is moved, nobody has to look for their videos, and an older version still finds
// what it left. Only where there is none is a new one made, with the new name.
import { existsSync, readdirSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import { APP_NAME, OLD_APP_NAME } from '../src/core/product.ts';

/** The names in a folder; none when it is not there or cannot be read. */
function namesIn(dir: string): string[] {
  try { return readdirSync(dir); } catch { return []; }
}

/** The program's folder in Videos or Downloads. One with the new name counts once there is a video or a
 *  demo in it: an empty one, or one somebody unpacked the program into, must not hide the old one. */
export function ownFolder(parent: string): string {
  const now = path.join(parent, APP_NAME), before = path.join(parent, OLD_APP_NAME);
  return existsSync(before) && !namesIn(now).some((n) => /\.(mp4|dem)$/i.test(n)) ? before : now;
}

/** Settings or edits. (The log does not count: every start writes one, also the first one on a new PC,
 *  before the person has put their old folder back.) */
function hasWork(dir: string): boolean {
  return existsSync(path.join(dir, 'settings.json')) || namesIn(path.join(dir, 'edits')).length > 0;
}

/** The folder with settings and edits in %APPDATA%. `other` is one that has some too and is not used:
 *  the one with the old name, when the program has worked in both. */
export function dataFolder(appData: string): { folder: string; other: string | null } {
  const now = path.join(appData, APP_NAME), before = path.join(appData, OLD_APP_NAME);
  if (!existsSync(before)) return { folder: now, other: null };
  if (!hasWork(now)) return { folder: before, other: null };
  return { folder: now, other: hasWork(before) || namesIn(path.join(before, 'IndexedDB')).length > 0 ? before : null };
}

/** The updater keeps downloaded installers in a folder that is named after the package. Under the new
 *  name nothing uses, or empties, the one of version 3.1 (two installers, over 200 MB). */
export async function removeOldUpdaterFolder(localAppData: string): Promise<void> {
  await rm(path.join(localAppData, 'killzone-demo-studio-updater'), { recursive: true, force: true, maxRetries: 3 });
}
