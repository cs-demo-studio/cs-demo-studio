// The first bytes of a recording of the game.
import { promises as fsp } from 'node:fs';

/** The map that a demo says it was recorded on, '' for a file that is no demo. */
export async function readDemoMap(file: string): Promise<string> {
  const fh = await fsp.open(file, 'r');
  try {
    const buf = Buffer.alloc(276);
    await fh.read(buf, 0, 276, 0);
    if (buf.toString('latin1', 0, 8) !== 'HLDEMO\0\0') return '';
    const raw = buf.subarray(16, 276);
    const z = raw.indexOf(0);
    return raw.toString('latin1', 0, z < 0 ? raw.length : z);
  } finally { await fh.close(); }
}
