// Client for the routes of sharing a clip (server/share.ts). What goes wrong is an Error with a sentence for the person.
import { ask, post, postJson } from '../app/api.ts';
import type { ShareFacts, ShareState, ShareStatus, SignIn, SignInAnswer } from '../contract/share.ts';

const WHAT = 'Sharing the clip';
const url = (route: string, id?: string, more = ''): string => `/api/share${route && `/${route}`}${id === undefined ? '' : `?id=${encodeURIComponent(id)}${more}`}`;

async function get<T>(route: string, id?: string, signal?: AbortSignal): Promise<T> {
  return (await ask(url(route, id), { signal }, WHAT)).json() as Promise<T>;
}
async function send<T>(route: string, body: unknown = {}, id?: string, signal?: AbortSignal): Promise<T> {
  return (await ask(url(route, id), { ...postJson(body), signal }, WHAT)).json() as Promise<T>;
}

export class ShareApi {
  /** Whether there is a site, and who is signed in there. Asks nobody but the program itself. */
  state(): Promise<ShareState> { return get(''); }

  /** Asks the site who is signed in there, null for nobody. When they cannot share a clip of about so many bytes now, it
   *  throws why. */
  async check(bytes: number, signal: AbortSignal): Promise<string | null> { return (await send<{ name: string | null }>('check', { bytes }, undefined, signal)).name; }

  signIn(): Promise<SignIn> { return send('signin'); }
  signInAnswer(id: string): Promise<SignInAnswer> { return get('signin', id); }
  async stopSignIn(id: string): Promise<void> { await ask(url('signin/stop', id), post(), WHAT); }
  async signOut(): Promise<void> { await ask(url('signout'), postJson({}), 'Signing out'); }

  /** A new share, by its number. */
  async begin(): Promise<string> { return (await send<{ id: string }>('begin')).id; }
  async picture(id: string, name: 'picture' | 'thumb', jpeg: Blob, signal: AbortSignal): Promise<void> {
    await ask(url('picture', id, `&name=${name}`), { ...post(jpeg, 'image/jpeg'), signal }, WHAT);
  }

  /** Begins to send it to the site, or goes on with that. */
  send(id: string, facts: ShareFacts): Promise<ShareStatus> { return send('send', facts, id); }
  status(id: string): Promise<ShareStatus> { return get('status', id); }
  /** The page is still there, and so is the person who may want to try again. */
  async alive(id: string): Promise<void> { await ask(url('alive', id), post(), WHAT); }
  /** Gives it up: nothing is left of it here, nor on the site. */
  async cancel(id: string): Promise<void> { await ask(url('cancel', id), post(), WHAT); }
  /** The person has seen the end of it. */
  async close(id: string): Promise<void> { await ask(url('close', id), post(), WHAT); }
  /** The page goes away: the same as Cancel, unless the clip is on the site already. */
  leave(id: string): void { navigator.sendBeacon(url('close', id)); }
}
