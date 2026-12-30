// The moment of a clip for its picture: a flashbang that covers it leaves nothing to see. No DOM: runs in Node for the tests.

/** Up to this share of white a picture can still be seen well. */
const ENOUGH = 0.3;

/** The first of these moments at which nothing covers the picture, else the one at which the least does. They come in the
 *  order in which they are wanted. `covered`: how much of the picture is hidden at a moment, 0 to 1. */
export function clearest(moments: readonly number[], covered: (moment: number) => number): number {
  let best = moments[0], least = Infinity;
  for (const m of moments) {
    const c = covered(m);
    if (c < least) [best, least] = [m, c];
    if (c <= ENOUGH) break;
  }
  return best;
}

/** A moment for every half second from `start` to `end`, the ones near `from` first. */
export function near(from: number, start: number, end: number): number[] {
  const all: number[] = [];
  for (let t = start; t <= end; t += 0.5) all.push(t);
  return all.sort((a, b) => Math.abs(a - from) - Math.abs(b - from));
}
