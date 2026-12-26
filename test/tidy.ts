// The folder that a test made for itself goes at its end. Right after a file was written another program,
// mostly a virus scanner, may hold it for a moment. rmSync fails at once then, whatever maxRetries says
// (Node 24), and a test that passed would fail over it.
import { rmSync } from 'node:fs';

// (a test may have put a clock of its own in place of this one)
const realTimeout = setTimeout;

/** Deletes a folder with everything in it. Waits up to ten seconds for files that are held. */
export async function tidy(folder: string): Promise<void> {
  for (let tries = 100; ; tries--) {
    try { rmSync(folder, { recursive: true, force: true }); return; } catch (err) { if (!tries) throw err; }
    await new Promise<void>((r) => { realTimeout(r, 100); });
  }
}
