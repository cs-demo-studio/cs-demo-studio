// What a clip has in it, in a few words, for the list of clips and the box of the picked one. Pure (no DOM), so the
// tests run it in Node.
import { partsOf } from './edit.ts';
import type { Highlight, HighlightKill } from './types.ts';

/** Kills with one weapon closer than this (seconds) are one shot or one grenade. */
const ONE_SHOT = 0.05;
const GUN_NAME: Record<string, string> = { deagle: 'the Deagle', usp: 'the USP', glock18: 'the Glock', glock: 'the Glock', awp: 'the AWP', scout: 'the Scout', knife: 'the knife' };

const seconds = (s: number): string => (s < 9.95 ? `${Math.max(0.1, s).toFixed(1)} s` : `${Math.round(s)} s`);

/** What a clip has, in a few words: "5 kills, 4 of them in 6.4 s, 5 headshots with the Deagle". The badges say the rest.
 *  A kill that was trimmed away does not count. */
export function factsOf(h: Highlight): string {
  const parts = partsOf(h), ks = h.kills.filter((k) => parts.some((p) => k.time >= p.start && k.time <= p.end));
  if (!ks.length) return 'no kill';
  const out: string[] = [];
  // the most kills that came right after one another
  let best: HighlightKill[] = [], run: HighlightKill[] = [];
  for (const k of ks) {
    run = run.length && k.time - run[run.length - 1].time <= 3 ? [...run, k] : [k];
    if (run.length > best.length) best = run;
  }
  const fast = best.length > 1 && best[best.length - 1].time - best[0].time >= ONE_SHOT ? seconds(best[best.length - 1].time - best[0].time) : '';
  if (ks.length === 1) out.push('1 kill');
  else if (fast && best.length === ks.length) out.push(`${ks.length} kills in ${fast}`);
  else out.push(`${ks.length} kills`, ...(fast ? [`${best.length} of them in ${fast}`] : []));
  const heads = ks.filter((k) => k.headshot).length, gun = ks.every((k) => k.weapon === ks[0].weapon) ? GUN_NAME[ks[0].weapon] : undefined;
  const head = heads ? `${heads} headshot${heads === 1 ? '' : 's'}` : '';
  if (gun && heads === ks.length) out.push(`${ks.length === 1 ? 'a headshot' : head} with ${gun}`);
  else out.push(...(head ? [head] : []), ...(gun ? [`${ks.length === 1 ? '' : 'all '}with ${gun}`] : []));
  const count = (has: (k: HighlightKill) => boolean, text: string): void => {
    const n = ks.filter(has).length;
    if (n) out.push(ks.length === 1 ? text : `${n} ${text}`);
  };
  let most: HighlightKill[] = [], one: HighlightKill[] = [];
  for (const k of ks) {
    one = one.length && k.time - one[0].time < ONE_SHOT && k.weapon === one[0].weapon ? [...one, k] : [k];
    if (one.length > most.length) most = one;
  }
  if (most.length > 1) out.push(`${most.length} with one ${most[0].weapon === 'grenade' ? 'grenade' : 'shot'}`);
  count((k) => k.tags.includes('wallbang'), 'through a wall');
  count((k) => k.tags.includes('smoke'), 'through smoke');
  count((k) => k.tags.includes('noscope'), 'without the scope');
  count((k) => k.tags.includes('jump'), 'in a jump');
  if (!gun) count((k) => k.weapon === 'knife', 'with the knife');
  return out.join(', ');
}
