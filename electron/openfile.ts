// A demo that is opened from Explorer, with a double-click or with "Open with": Windows starts the program with
// the path of the file, also when it is running already (main.ts).
import { statSync } from 'node:fs';
import path from 'node:path';

function isFile(file: string): boolean {
  try { return statSync(file).isFile(); } catch { return false; }
}

/** The file among the words a start has behind the name of the program, with its whole path; null when there is none.
 *  Of several it is the last one. A demo that is not there any more counts as well: then that can be said. */
export function fileIn(words: readonly string[], folder: string): string | null {
  return words.filter((w) => w && !w.startsWith('-')).map((w) => path.resolve(folder, w)).filter((f) => isFile(f) || /\.dem$/i.test(f)).at(-1) ?? null;
}

/** The same words without any file, for a start that opens another one or none. */
export function withoutFiles(words: readonly string[], folder: string): string[] { return words.filter((w) => !fileIn([w], folder)); }

/** What a second start hands over to the program that is running (requestSingleInstanceLock). One of version 3.7 and older
 *  hands over nothing. */
export function handedOver(more: unknown): string | null {
  const file = (more as { file?: unknown } | null | undefined)?.file;
  return typeof file === 'string' && file ? file : null;
}
