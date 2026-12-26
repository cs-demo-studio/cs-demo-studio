// Game files that are there but cannot be used, because what is in them is damaged. Whoever finds one
// notes it here, and opening a demo looks at the notes (src/app/loaddemo.ts): a file that was fetched from
// the demo's server is deleted, so that it is missing again and can be fetched once more.
import { normalizeGamePath } from './gamefs.ts';

const noted = new Set<string>();

export function noteDamaged(path: string): void { noted.add(normalizeGamePath(path)); }

/** The game paths noted since the last call. */
export function takeDamaged(): string[] {
  const all = [...noted];
  noted.clear();
  return all;
}
