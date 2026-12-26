import { realpathSync } from 'node:fs';

/** Whether `file` (import.meta.filename) was started itself, as in "node tools/x.ts", and not just
 *  imported. In a linked folder the command line has another path to the same file, so the real one
 *  is compared; otherwise the script would do nothing there and say nothing. */
export function startedItself(file: string): boolean {
  try { return realpathSync(process.argv[1]) === file; } catch { return false; }
}
