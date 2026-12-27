// The folder that a test made for itself goes at its end. Right after a file was written another program,
// mostly a virus scanner, may hold it for a moment. rmSync fails at once then, whatever maxRetries says
// (Node 24), and a test that passed would fail over it.
import { promises as fsp, rmSync } from 'node:fs';

// (a test may have put a clock of its own in place of this one)
const realTimeout = setTimeout;

/** Deletes a folder with everything in it. Waits up to ten seconds for files that are held. */
export async function tidy(folder: string): Promise<void> {
  for (let tries = 100; ; tries--) {
    try { rmSync(folder, { recursive: true, force: true }); return; } catch (err) { if (!tries) throw err; }
    await new Promise<void>((r) => { realTimeout(r, 100); });
  }
}

/** A saved file is flushed to the disk before it takes its name (server/files.ts), which is what takes the time
 *  of a test that saves thousands of times. What is in a test's own folder does not have to survive a power cut. */
export async function doNotFlush(): Promise<void> {
  const fh = await fsp.open(process.execPath);
  Object.getPrototypeOf(fh).sync = async () => {};
  await fh.close();
}
