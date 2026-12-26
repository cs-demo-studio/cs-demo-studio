// The program's own folders. Up to version 3.1 it had another name, and a folder with that name stays
// in use: nothing is moved, nobody has to look for their videos, and an older version still finds
// what it left. Only where there is none is a new one made, with the new name.
import { existsSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import { APP_NAME, OLD_APP_NAME } from '../src/core/product.ts';

/** The program's folder in `parent`. */
export function ownFolder(parent: string): string {
  const now = path.join(parent, APP_NAME), before = path.join(parent, OLD_APP_NAME);
  return !existsSync(now) && existsSync(before) ? before : now;
}

/** The folder with settings and edits in %APPDATA%. A folder with the new name counts only when the
 *  program has worked in it: every start writes a log there. An empty one, whoever made it, must
 *  never hide the edits in the old one. */
export function dataFolder(appData: string): string {
  const now = path.join(appData, APP_NAME), before = path.join(appData, OLD_APP_NAME);
  const used = ['logs', 'edits', 'settings.json'].some((f) => existsSync(path.join(now, f)));
  return !used && existsSync(before) ? before : now;
}

/** The updater keeps downloaded installers in a folder that is named after the package. Under the new
 *  name nothing uses, or empties, the one of version 3.1 (two installers, over 200 MB). */
export async function removeOldUpdaterFolder(localAppData: string): Promise<void> {
  await rm(path.join(localAppData, 'killzone-demo-studio-updater'), { recursive: true, force: true, maxRetries: 3 });
}
