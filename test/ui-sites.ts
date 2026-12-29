// The Open Demo dialog with made-up sites, to look at in a web browser (test/ui-sites.html). Every request
// to /api/sites is answered here and never reaches the local server or the network.
//   kill-zone.test   a list of matches; #9001 is 87.6 MB, #9003 fails
//   ten.test         files on four pages; the program cannot tell which download is the 1st, the 2nd and the 3rd demo
//   slow.test        two seconds for each page
//   shut.test        does not let programs in
// "Add a site..." finds one at any address with a dot in it, nothing at "none.test", pages to pick from at "clan.test", and
// three demos and such pages at "front.test".
import '../src/ui/vgui.css';
import '../src/ui/app.css';
import type { DemoEntry, ServerApiClient } from '../src/contract/modules.ts';
import type { DemoSite, Looked, SiteDemo, SiteJob, SiteList } from '../src/contract/sites.ts';
import { DemoBrowser } from '../src/ui/demobrowser.ts';

const MB = 1024 * 1024, MAPS = ['de_dust2', 'de_inferno', 'de_nuke', 'de_train', 'de_tuscan'];
const wait = (ms: number) => new Promise<void>((r) => { setTimeout(r, ms); });
const siteOf = (name: string): DemoSite => ({ id: name, name, url: `https://${name}/demos/`, matches: name.startsWith('kill-zone') });
let sites = ['kill-zone.test', 'ten.test', 'slow.test', 'shut.test', ...Array.from({ length: Number(new URLSearchParams(location.search).get('more') ?? 0) }, (_, i) => `community-${i + 1}.example.test`)].map(siteOf);

function demosOf(site: string): SiteDemo[] {
  return Array.from({ length: site.startsWith('kill-zone') ? 4 : 36 }, (_, i) => {
    const map = MAPS[i % 5], day = String(28 - (i % 28)).padStart(2, '0'), id = site.startsWith('kill-zone') ? 9004 - i : i;
    const common = { site, id: String(id), map, date: `2026-12-${day} 20:${String(i).padStart(2, '0')}`, page: `https://${site}/${id}`, localFile: null };
    return site.startsWith('kill-zone') ? { ...common, name: `match #${id}`, size: 0, match: { id, scoreA: 7, scoreB: 16, server: 'Test server' } }
      : { ...common, name: `GAME_202612${day}_20${String(i).padStart(2, '0')}-${map}`, size: (6 + (i % 9)) * MB };
  });
}

/** What stands on the pages about some demos. */
const CHOICES: Record<string, Partial<SiteJob>> = {
  0: { likely: true, choices: [{ name: 'Rapid vs Nexus: HLTV', map: 'de_dust2', date: '2026-12-28 20:00', size: 45.2 * MB }, { name: 'Rapid vs Nexus: POV', map: 'de_dust2', date: '2026-12-28 20:00', size: 12.8 * MB }, { name: 'Head to head: 12.10.2026 Rapid vs Nexus de_dust2 16:9', map: 'de_dust2', date: '2026-10-12', size: 0 }] },
  1: { likely: false, choices: Array.from({ length: 24 }, (_, i) => ({ name: `Wolves vs ${['Orbit', 'Kings', 'Titans', 'A team with a name that is far too long for this column'][i % 4]}`, map: MAPS[i % 5], date: '', size: 0 })) },
  2: { likely: true, choices: [{ name: 'Clutch: Download now', map: '', date: '', size: 0 }] },
};

const pagesRead = new Map<string, number>(), trusted = new Set<string>(), jobs = new Map<string, SiteJob>();
async function answer(path: string, q: (k: string) => string): Promise<[number, unknown]> {
  const site = q('site');
  switch (path) {
    case '': return [200, sites];
    case '/trust':
    case '/demos': {
      if (path === '/trust') trusted.add(site);
      if (site === 'shut.test') return [502, { error: 'shut.test does not let programs in (HTTP 403). Download the demo with your web browser, unpack it, and drop the .dem on this window.' }];
      await wait(site === 'slow.test' ? 2000 : 300);
      const asks = site === 'ten.test' && !trusted.has(site), n = q('more') || path === '/trust' ? (pagesRead.get(site) ?? 0) + 1 : q('refresh') ? 1 : pagesRead.get(site) ?? 1, all = demosOf(site);
      pagesRead.set(site, n);
      return [200, { demos: all.slice(0, n * 10), more: !asks && n * 10 < all.length, ...(asks ? { maybe: { name: '2', url: `https://${site}/demos.php?nr=2` } } : {}) } satisfies SiteList];
    }
    case '/look': {
      await wait(1500);
      const host = q('address').replace(/^https?:\/\//, '').split('/')[0];
      if (/^(?:clan|front)\.test\/?$/.test(q('address'))) {
        const names = ['HLTV demos', 'Demos of the public server', 'Matches', 'Forum', 'Clan', 'Servers', 'Ranking', 'Guestbook', 'A page with a very long name that does not fit into its column', 'Contact'];
        const pages = names.map((name, i) => ({ name, url: `https://${host}/${i ? `index.php?site=${name.toLowerCase().replace(/ /g, '-')}` : 'hltv/'}` }));
        return [200, { pages: { name: host, about: false, demos: host === 'front.test' ? 3 : 0, site: host === 'front.test' ? siteOf(host) : null, pages, pick: 0 } } satisfies Looked];
      }
      return host.includes('.') && host !== 'none.test' ? [200, { site: siteOf(host) }] : [502, { error: `No demos were found on ${host}. Try the address of the page that has the links to the demos.` }];
    }
    case '/leave': return [200, {}];
    case '/add': return [200, sites = [...sites.filter((s) => s.id !== site), siteOf(site)]];
    case '/remove': return [200, sites = sites.filter((s) => s.id !== site)];
    case '/download': {
      const demo = q('demo'), job: SiteJob = { id: `${site} ${demo}`, site, demo, state: 'downloading', received: 0, total: 0, file: null, made: [], others: 0, error: null };
      if (site === 'ten.test' && CHOICES[demo] && !q('job')) Object.assign(job, { state: 'asks', ...CHOICES[demo] });
      jobs.set(job.id, job);
      return [200, job];
    }
    case '/job': {
      const job = jobs.get(q('id'))!;
      if (job.state === 'unpacking') Object.assign(job, { state: 'done', file: `C:\\made up\\${job.demo}.dem` });
      if (job.state === 'downloading') {
        job.received += 2 * MB;
        if (job.received > 6 * MB) job.total = 87.6 * MB;
        if (job.demo === '9003' && job.total) Object.assign(job, { state: 'error', error: 'The site did not answer.' });
        if (job.total && job.received >= job.total) job.state = 'unpacking';
      }
      return [200, { ...job }];
    }
    case '/cancel': { const job = jobs.get(q('id'))!; if (job.state !== 'done') Object.assign(job, { state: 'error', error: 'Stopped.' }); return [200, job]; }
    default: return [404, { error: 'Not a route of the made-up sites.' }];
  }
}

const realFetch = window.fetch.bind(window);
window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href);
  if (!url.pathname.startsWith('/api/sites')) return realFetch(input, init);
  const [status, body] = await answer(url.pathname.slice('/api/sites'.length), (k) => url.searchParams.get(k) ?? '');
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
};

const browser = new DemoBrowser({
  api: { demos: async () => [] as DemoEntry[] } as unknown as ServerApiClient,
  onOpen: async (d) => { console.log('opened', d.path); return 'open'; }, onFile: () => {}, onSettings: () => {},
});
void browser.show();
