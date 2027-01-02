// The sample match that comes with the program: two rounds of a real match with other names in it, made by
// tools/make-sample-demo.ts. It is for the first try, and for everybody who has no demo at hand.
import type { DemoEntry, ServerApiClient } from '../contract/modules.ts';

/** It is opened like a demo of the list. No file has this path: theirs begin with a drive. */
export const SAMPLE: DemoEntry = { name: 'Sample match.dem', path: 'Sample match.dem', size: 6923224, mtime: 0, map: 'de_inferno' };

/** What the window of the first start says about it (test/sample.test.ts counts them). */
export const SAMPLE_TEXT = 'Two rounds on de_inferno, 2:14 long. The program has found eight clips in them. They are listed on the right, and a click plays one. "Export this clip..." and then "Export clip" saves it as a video.';
export const SAMPLE_FACTS = { players: 10, rounds: 2, clips: 8, length: '2:14' };

const PACKED = new URL('../../assets/sample/sample-match.dem.gz', import.meta.url).href;
/** A few seconds of it that go round and round, and one picture for who has moving ones switched off. */
export const SAMPLE_LOOP = new URL('../../assets/sample/sample-match.avif', import.meta.url).href;
export const SAMPLE_PICTURE = new URL('../../assets/sample/sample-match.jpg', import.meta.url).href;

/** The bytes of the demo. */
export async function readSample(signal?: AbortSignal): Promise<Uint8Array> {
  const r = await fetch(PACKED, { signal });
  if (!r.ok) throw new Error('The sample match is missing. Install the program again.');
  const packed = await r.blob(), start = new Uint8Array(await packed.slice(0, 2).arrayBuffer());
  // (some servers unpack such a file themselves)
  if (start[0] !== 0x1f || start[1] !== 0x8b) return new Uint8Array(await packed.arrayBuffer());
  return new Uint8Array(await new Response(packed.stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
}

/** The demo at this path: one of the list, one that was opened from Explorer, or the sample match. Null when it is not
 *  there any more. */
export async function demoAt(api: Pick<ServerApiClient, 'demos' | 'demo'>, path: string): Promise<DemoEntry | null> {
  if (path === SAMPLE.path) return SAMPLE;
  return api.demo ? api.demo(path) : (await api.demos()).find((d) => d.path === path) ?? null;
}
