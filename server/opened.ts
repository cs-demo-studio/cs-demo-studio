// The demos that were opened from Explorer, with a double-click or "Open with". They lie wherever their owner has them,
// so the demo list does not know them, and the render queue has to find them again the next day. Only the program
// itself says that one was opened (electron/main.ts): the page is given these and the listed ones, and no other file
// of this PC.
import path from 'node:path';
import { EntryFile } from './files.ts';
import { DATA_DIR } from './paths.ts';

/** As many are remembered, the last ones. */
const MOST = 200;
/** When each of them was opened last, by its whole path. */
const opened = new EntryFile<number>(path.join(DATA_DIR, 'opened-demos.json'));
/** Those of this start of the program: nobody waits for the file. */
const now = new Set<string>();

/** The same file: Windows does not tell upper and lower case apart. */
const same = (a: string, b: string): boolean => path.normalize(a).toLowerCase() === path.normalize(b).toLowerCase();

/** This demo was opened from Explorer. */
export function noteOpened(file: string): void {
  now.add(file);
  void opened.change((all) => {
    for (const f of Object.keys(all)) if (same(f, file)) delete all[f];
    all[file] = Date.now();
    for (const f of Object.keys(all).sort((a, b) => all[b] - all[a]).slice(MOST)) delete all[f];
    return true;
  }).catch((err: unknown) => console.warn('[opened] the demo is only remembered until the program ends:', err));
}

/** The path of a demo that was opened from Explorer, null for any other file. */
export async function openedFile(file: string): Promise<string | null> {
  if (!path.isAbsolute(file)) return null;
  return [...now].find((f) => same(f, file)) ?? Object.keys(await opened.entries()).find((f) => same(f, file)) ?? null;
}
