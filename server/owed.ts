// Clips that the person has given up, until the clip site has deleted them.
//
// The connection can be gone in just that moment, and then the clip may even be online: it broke while the site put it
// there. So a clip is noted down before the site is asked to delete it, and struck out only when the site says that this is
// done. What is left is asked for again after a minute and then less and less often, before the next clip is shared, and at
// the next start of the program.
//
// What was given up once is never handed out again. When the site still has it and takes a new clip for the same, the old
// one goes first (./share.ts). So whatever is noted down here can be deleted at any time.
//
// The file (clip-site-delete.json in the data folder) has the numbers of the clips and the site in it, and nothing else about
// them. Whose they are is not in it either: the site itself deletes a clip only for the person who shared it.
import path from 'node:path';
import { askSite, patience, siteAddress, SiteError } from './clipsite.ts';
import { EntryFile } from './files.ts';
import { DATA_DIR } from './paths.ts';
import { forget, signedIn, type Account } from './signin.ts';

interface Owed { site: string; since: number }

const file = new EntryFile<Owed>(path.join(DATA_DIR, 'clip-site-delete.json'));
/** After that nobody asks for it any more. */
const KEPT_MS = 30 * 24 * 3_600_000;
/** The pause doubles each time, up to so many times the first one. */
const LONGEST = 60;

let timer: ReturnType<typeof setTimeout> | null = null, tries = 0;

const noted = async (): Promise<[string, Owed][]> => Object.entries(await file.entries()).filter(([clip, o]) => /^[\w-]{1,64}$/.test(clip) && typeof o?.site === 'string');

/** This clip is to be deleted there. */
export async function owe(clip: string, site: string): Promise<void> {
  tries = 0;
  await file.change((all) => { if (Object.hasOwn(all, clip)) return false; all[clip] = { site, since: Date.now() }; return true; });
}

/** Whether it is. */
export async function owes(clip: string): Promise<boolean> { return (await noted()).some(([c]) => c === clip); }

/** The site has deleted it. */
export function settle(clip: string): Promise<void> {
  return file.change((all) => { if (!Object.hasOwn(all, clip)) return false; delete all[clip]; return true; });
}

/** Asks the site to delete what is left, with the key of this person. True when something was. */
export async function payUp(who: Account): Promise<boolean> {
  let some = false;
  for (const [clip, { site, since }] of await noted()) {
    if (site !== who.site || site !== siteAddress()) continue;
    if (!(since > Date.now() - KEPT_MS)) { await settle(clip); continue; }
    try { await askSite('DELETE', `/api/clips/${clip}`, { token: who.token, silentMs: patience.askMs }); } catch (err) {
      const of = err instanceof SiteError ? err : null;
      if (of?.trouble === 'signed out') await forget(who);
      // (a no is for this clip alone. Most often it is 404: the clip of somebody else who was signed in here)
      else if (of?.status) continue;
      break;
    }
    await settle(clip);
    some = true;
  }
  return some;
}

/** The same as the person who is signed in, and again later for what is still left then. */
export async function payAll(): Promise<boolean> {
  if (!(await noted()).length) return false;
  const who = await signedIn(), some = !!who && await payUp(who);
  if ((await noted()).length) payLater();
  return some;
}

/** Asks again after a while. */
export function payLater(): void {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => { timer = null; void payAll(); }, patience.owedMs * Math.min(LONGEST, 2 ** tries++));
  timer.unref?.();
}
