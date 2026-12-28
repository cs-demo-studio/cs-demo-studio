// /api/sites: the web sites with demos, their lists, and downloads from them.
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { DemoSite, Looked, SiteDemo, SiteList } from '../../src/contract/sites.ts';
import { getJob, localFiles, startDownload, stopDownload } from './downloads.ts';
import { addSite, allSites, LINK, listDemos, type Listed, lookAt, removeSite, sitesRead, stopLooking } from './sites.ts';

function json(res: ServerResponse, code: number, body: unknown): true {
  res.statusCode = code;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
  return true;
}

const forPage = ({ id, name, url, matches }: DemoSite): DemoSite => ({ id, name, url, matches });

async function withFiles(site: string, demos: Listed[]): Promise<SiteDemo[]> {
  const files = await localFiles(site, demos);
  return demos.map(({ id, name, map, date, size, page, match }, i) => ({ site, id, name, map, date, size, page, localFile: files[i], ...(match ? { match } : {}) }));
}

/** GET /api/sites, GET /api/sites/demos?site=[&refresh=1][&more=1], POST /api/sites/look?address=,
 *  POST /api/sites/leave (looks no further), POST /api/sites/trust?site= (reads on where `maybe` leads), POST /api/sites/add?site=, POST /api/sites/remove?site=, POST /api/sites/download?site=&demo=,
 *  GET /api/sites/job?id=, POST /api/sites/cancel?id= */
export async function siteRoutes(req: IncomingMessage, res: ServerResponse, url: URL): Promise<boolean> {
  if (url.pathname !== '/api/sites' && !url.pathname.startsWith('/api/sites/')) return false;
  const q = (name: string): string => url.searchParams.get(name) ?? '';
  const does = /^\/api\/sites\/(?:look|leave|trust|add|remove|download|cancel)$/.test(url.pathname);
  if (does) {
    if (req.method !== 'POST') return json(res, 405, { error: 'POST only' });
    // JSON only, so a page on another site cannot start downloads without a CORS preflight
    if (!/^application\/json\b/i.test(req.headers['content-type'] ?? '')) return json(res, 415, { error: 'The body must be JSON (Content-Type: application/json)' });
  }
  try {
    switch (url.pathname) {
      case '/api/sites':
        await sitesRead();
        return json(res, 200, (await allSites()).map(forPage));
      case '/api/sites/demos': {
        const { site, demos, more, maybe } = await listDemos(q('site'), { refresh: q('refresh') === '1', more: q('more') === '1' });
        return json(res, 200, { demos: await withFiles(site.id, demos), more, ...(maybe ? { maybe: { name: maybe.name, url: maybe.url } } : {}) } satisfies SiteList);
      }
      case '/api/sites/trust': {
        const { site, demos, more } = await listDemos(q('site'), { more: true, trust: true });
        return json(res, 200, { demos: await withFiles(site.id, demos), more } satisfies SiteList);
      }
      case '/api/sites/look': {
        const r = await lookAt(q('address'));
        return json(res, 200, ('demo' in r ? { demo: (await withFiles(LINK, [r.demo]))[0] } : r) satisfies Looked);
      }
      case '/api/sites/leave':
        stopLooking();
        return json(res, 200, {});
      case '/api/sites/add':
        await addSite(q('site'));
        return json(res, 200, (await allSites()).map(forPage));
      case '/api/sites/remove':
        await removeSite(q('site'));
        return json(res, 200, (await allSites()).map(forPage));
      case '/api/sites/download':
        return json(res, 200, startDownload(q('site'), q('demo')));
      case '/api/sites/job': {
        const job = getJob(q('id'));
        return json(res, job ? 200 : 404, job ?? { error: 'no such job' });
      }
      case '/api/sites/cancel': {
        const job = await stopDownload(q('id'));
        return json(res, job ? 200 : 404, job ?? { error: 'no such job' });
      }
    }
    return json(res, 404, { error: 'unknown endpoint' });
  } catch (err) {
    return json(res, 502, { error: String((err as Error)?.message ?? err) });
  }
}
