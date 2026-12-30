// Clips that the person has given up, until they are deleted on the clip site.
//
// The connection can be gone in just that moment, and then the clip may even be online: it broke while the site put it
// there. So a clip is noted down before the site is asked to delete it, and struck out when that is done. What is left is
// asked for again every minute, before the next clip is shared, and at the next start of the program.
//
// The file (clip-site-delete.json in the data folder) has the numbers of the clips in it, and no name: only a digest that
// shows whether the person who is signed in is the one whose clips they are.
import { createHash } from 'node:crypto';
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { askSite, patience, SiteError } from './clipsite.ts';
import { codeOf, writeJsonFile } from './files.ts';
import { DATA_DIR } from './paths.ts';
import { signedIn, type Account } from './signin.ts';

interface Owed { clip: string; site: string; whose: string; since: number }

const FILE = path.join(DATA_DIR, 'clip-site-delete.json');
/** Longer than that nobody asks for it, and for no more than so many. */
const KEPT_MS = 30 * 24 * 3_600_000, MOST = 50;

const digest = (who: Account): string => createHash('sha256').update(`${who.site} ${who.name}`).digest('hex').slice(0, 24);

/** null: the file was not read yet. */
let list: Owed[] | null = null;
let turn: Promise<void> = Promise.resolve();
let timer: ReturnType<typeof setInterval> | null = null;

async function read(): Promise<Owed[]> {
  if (list) return list;
  const v = await fsp.readFile(FILE, 'utf8').then((t): unknown => JSON.parse(t)).catch(() => null);
  return list ??= (Array.isArray(v) ? v as Partial<Owed>[] : []).filter((o): o is Owed => !!o && typeof o.site === 'string' && typeof o.whose === 'string' && /^[\w-]{1,64}$/.test(o.clip ?? '') && Number(o.since) > Date.now() - KEPT_MS);
}

/** Changes the list, here and in the file, one change after the other. */
function change(to: (l: Owed[]) => Owed[]): Promise<void> {
  return turn = turn.then(async () => {
    const before = await read(), now = to(before);
    if (now === before) return;
    list = now;
    if (!now.length && timer) { clearInterval(timer); timer = null; }
    try { if (now.length) await writeJsonFile(FILE, now, 1_000); else await fsp.rm(FILE, { force: true }); } catch (err) {
      console.warn(`[share] what is still to be deleted on the site could not be noted down (${codeOf(err) || (err as Error).name})`);
    }
  });
}

/** This clip of theirs is to be deleted there. */
export function owe(clip: string, who: Account): Promise<void> {
  return change((l) => (l.some((o) => o.clip === clip) ? l : [...l, { clip, site: who.site, whose: digest(who), since: Date.now() }].slice(-MOST)));
}

/** It is deleted there, or it is wanted after all. */
export function settle(clip: string): Promise<void> {
  return change((l) => (l.some((o) => o.clip === clip) ? l.filter((o) => o.clip !== clip) : l));
}

/** Asks the site for each of them that belongs to the person who is signed in, until it does not answer. True when one was
 *  deleted. */
export async function payUp(): Promise<boolean> {
  const all = await read(), who = all.length ? await signedIn() : null, whose = who && digest(who);
  let some = false;
  for (const { clip } of all.filter((o) => o.whose === whose)) {
    try {
      await askSite('DELETE', `/api/clips/${clip}`, { token: who!.token, silentMs: patience.askMs });
      some = true;
    } catch (err) {
      // (a site that says no says so the next time as well)
      if (!(err instanceof SiteError) || err.trouble !== 'refused') break;
    }
    await settle(clip);
  }
  return some;
}

/** Keeps asking as long as something is left. `busy`: a clip is on its way right now, which could be the same one. */
export async function payLater(busy: () => boolean): Promise<void> {
  if (!(await read()).length) return;
  timer ??= setInterval(() => { if (!busy()) void payUp(); }, patience.owedMs);
  timer.unref?.();
}
