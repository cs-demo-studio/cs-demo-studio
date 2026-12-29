// Client for the routes of the web sites with demos (server/sources/routes.ts): the sites, their lists
// and downloads.
import type { DemoSite, Looked, SiteChoice, SiteJob, SiteList } from '../contract/sites.ts';

async function getJson<T>(r: Response, what: string): Promise<T> {
  if (!r.ok) {
    let msg = `${what} failed (HTTP ${r.status}).`;
    try {
      // the server's errors are plain sentences
      const body = await r.json() as { error?: string };
      if (body?.error) msg = /[.!?]$/.test(body.error) ? body.error : `${what} failed: ${body.error}.`;
    } catch { /* not JSON */ }
    throw new Error(msg);
  }
  return r.json() as Promise<T>;
}

/** JSON body: the server only does something for requests a browser cannot send from another site. */
const post = (url: string): Promise<Response> => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });

/** The `n`th choice of a job that asked. */
export interface Answer { job: string; n: number }
export type Fetched = (SiteJob & { state: 'done'; file: string }) | (SiteJob & { state: 'asks'; choices: SiteChoice[] });

export class SitesApi {
  async sites(): Promise<DemoSite[]> {
    return getJson(await fetch('/api/sites'), 'Reading the list of sites');
  }

  /** The demos of a site. `how`: the list as it was read a moment ago, read anew, or with one more page. */
  async demos(site: string, how: 'known' | 'refresh' | 'more' = 'known'): Promise<SiteList> {
    return getJson(await fetch(`/api/sites/demos?site=${encodeURIComponent(site)}${how === 'known' ? '' : `&${how}=1`}`), 'Reading the list');
  }

  /** The person says that the link that may lead to the next page does: the list with that page. */
  async trust(site: string): Promise<SiteList> { return getJson(await post(`/api/sites/trust?site=${encodeURIComponent(site)}`), 'Reading the list'); }

  /** What there is at an address. Nothing is added yet. */
  async look(address: string): Promise<Looked> {
    return getJson(await post(`/api/sites/look?address=${encodeURIComponent(address)}`), 'Looking for demos');
  }

  /** Nobody waits for `look` any more: the site is asked no further. */
  async leave(): Promise<void> { await post('/api/sites/leave'); }

  /** Adds a site that `look` has found, or takes one away. Both answer with the sites there are then. */
  async add(site: string): Promise<DemoSite[]> { return getJson(await post(`/api/sites/add?site=${encodeURIComponent(site)}`), 'Adding the site'); }
  async remove(site: string): Promise<DemoSite[]> { return getJson(await post(`/api/sites/remove?site=${encodeURIComponent(site)}`), 'Removing the site'); }

  /** `answer`: which of the choices of a job that ended with a question it is. */
  async download(site: string, demo: string, answer?: Answer): Promise<SiteJob> {
    return getJson(await post(`/api/sites/download?site=${encodeURIComponent(site)}&demo=${encodeURIComponent(demo)}${answer ? `&job=${encodeURIComponent(answer.job)}&choice=${answer.n}` : ''}`), 'Starting the download');
  }

  async job(id: string): Promise<SiteJob> {
    return getJson(await fetch(`/api/sites/job?id=${encodeURIComponent(id)}`), 'Download');
  }

  /** Stops a download: the server ends the transfer, deletes the partial files and the job ends as
   *  'error' with the error "Stopped.", or stays 'done' when it was complete already. Answers with it
   *  once the files are gone. An unknown job (the server was restarted) is not an error: null. */
  async cancel(jobId: string): Promise<SiteJob | null> {
    const r = await post(`/api/sites/cancel?id=${encodeURIComponent(jobId)}`);
    return r.status === 404 ? null : getJson(r, 'Stopping the download');
  }

  /** Downloads a demo and waits until it is unpacked; answers with the finished job, or with one that asks
   *  which download on the page about the demo it is. When `signal` aborts, the download is stopped on the
   *  server (cancel) and an AbortError is thrown, unless the demo was complete in that very moment. */
  async fetchDemo(site: string, demo: string, onProgress: (job: SiteJob) => void, signal?: AbortSignal, answer?: Answer): Promise<Fetched> {
    const stopped = () => new DOMException('Stopped', 'AbortError');
    const complete = (j: SiteJob | null): j is Fetched => (j?.state === 'done' && !!j.file) || (j?.state === 'asks' && !!j.choices?.length);
    if (signal?.aborted) throw stopped();
    let job = await this.download(site, demo, answer);
    try {
      for (;;) {
        if (signal?.aborted) throw stopped();
        onProgress(job);
        if (complete(job)) return job;
        if (job.state === 'error') throw new Error(job.error ?? 'The download failed.');
        await wait(250, signal);
        job = await this.job(job.id);
      }
    } catch (err) {
      if (!signal?.aborted) throw err;
      const last = await this.cancel(job.id).catch((e: unknown) => { console.warn('[sites] stopping the download failed', e); return null; });
      if (last?.state === 'done' && complete(last)) return last;
      throw stopped();
    }
  }
}

/** Waits `ms`, or less when `signal` aborts. */
function wait(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) { resolve(); return; }
    const done = () => { clearTimeout(timer); signal?.removeEventListener('abort', done); resolve(); };
    const timer = setTimeout(done, ms);
    signal?.addEventListener('abort', done, { once: true });
  });
}
