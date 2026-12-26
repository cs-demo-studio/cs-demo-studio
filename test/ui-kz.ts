// Open Demo dialog with a made-up kill-zone site (test/ui-kz.html). Every request to /api/kz/ is
// answered here and never reaches the local server or the network; an unknown kz route answers
// 404. The other server routes are not used (the demo list comes from a stub ServerApiClient).
//   #9001  87.6 MB, 2 MB per poll, the size is known from the third poll on: Stop
//   #9002  stopped by the server (another window pressed Stop): the job turns to "Stopped."
//   #9003  the site fails: the job turns to an error
//   #9004  1.5 MB, finishes and opens
// ?selftest=1 runs them and writes the results as JSON into <pre id="result">, with what is wrong in "wrong".
import '../src/ui/vgui.css';
import '../src/ui/app.css';
import type { DemoEntry, ServerApiClient } from '../src/contract/modules.ts';
import type { KzJob, KzMatch } from '../src/app/kzapi.ts';
import { DemoBrowser, downloadSize } from '../src/ui/demobrowser.ts';
import type { ListView } from '../src/ui/widgets.ts';

const MB = 1024 * 1024;
const SIZES: Record<number, number> = { 9001: Math.round(87.6 * MB), 9002: 40 * MB, 9003: 50 * MB, 9004: Math.round(1.5 * MB) };

const MATCHES: KzMatch[] = [9001, 9002, 9003, 9004].map((id) => ({
  site: 'test', id, date: '2026-12-06 20:00', map: 'de_inferno', scoreA: 7, scoreB: 16, server: 'Test server',
  demoUrls: [`https://kz.test/demos/${id}.zip`], pageUrl: `https://kz.test/stats/match/${id}`, localFile: null,
}));

interface FakeJob extends KzJob { polls: number; failAt?: number }
const jobs = new Map<string, FakeJob>();
const calls: string[] = [];
let nextJob = 1;
const realFetch = window.fetch.bind(window);

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function publicJob(j: FakeJob): KzJob {
  const { polls: _p, failAt: _f, ...job } = j;
  return { ...job };
}

window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href);
  if (!url.pathname.includes('/api/kz/')) return realFetch(input, init);
  const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
  calls.push(`${method} ${url.pathname}${url.search}`);
  const id = url.searchParams.get('id') ?? '';
  switch (url.pathname) {
    case '/api/kz/sites':
      return json(200, [{ id: 'test', name: 'Test site (made up)', url: 'https://kz.test/stats/' }]);
    case '/api/kz/matches':
      return json(200, MATCHES.map((m) => ({ ...m })));
    case '/api/kz/download': {
      if (method !== 'POST') return json(405, { error: 'POST only.' });
      const match = Number(id);
      if (!SIZES[match]) return json(404, { error: 'No such match.' });
      const job: FakeJob = { id: `job${nextJob++}`, site: 'test', match, state: 'downloading', received: 0, total: 0, file: null, error: null, polls: 0 };
      if (match === 9003) job.failAt = 3;
      jobs.set(job.id, job);
      return json(200, publicJob(job));
    }
    case '/api/kz/job': {
      const job = jobs.get(id);
      if (!job) return json(404, { error: 'No such download.' });
      job.polls++;
      if (job.state === 'downloading') {
        const size = SIZES[job.match];
        if (job.polls >= 3) job.total = size;
        job.received = Math.min(size, job.received + 2 * MB);
        if (job.failAt && job.polls >= job.failAt) { job.state = 'error'; job.error = 'The site did not answer.'; }
        else if (job.received >= size) job.state = 'unpacking';
      } else if (job.state === 'unpacking') {
        job.state = 'done';
        job.file = `C:\\KZ test\\match_${job.match}.dem`;
      }
      return json(200, publicJob(job));
    }
    case '/api/kz/cancel': {
      if (method !== 'POST') return json(405, { error: 'POST only.' });
      const job = jobs.get(id);
      if (!job) return json(404, { error: 'No such download.' });
      if (job.state === 'downloading' || job.state === 'unpacking') { job.state = 'error'; job.error = 'Stopped.'; }
      return json(200, {});
    }
    default:
      return json(404, { error: 'Not a route of the test site.' });
  }
};

const opened: DemoEntry[] = [];
const api = {
  demos: async () => [] as DemoEntry[],
} as unknown as ServerApiClient;

// the dialog keeps its last tab in localStorage: put the value back afterwards
const TAB_KEY = 'kzds.openDemoTab.used';
const savedTab = localStorage.getItem(TAB_KEY);
localStorage.setItem(TAB_KEY, 'kz');
const browser = new DemoBrowser({ api, onOpen: async (d) => { opened.push(d); return 'open'; }, onFile: () => {}, onSettings: () => {} });
if (savedTab === null) localStorage.removeItem(TAB_KEY); else localStorage.setItem(TAB_KEY, savedTab);
(window as unknown as { kzTest: unknown }).kzTest = { browser, jobs, calls, opened };

interface Inside {
  kzList: ListView<KzMatch>;
  kzAll: KzMatch[];
  kzStatus: HTMLElement;
  openMatch(m: KzMatch): Promise<void>;
}
const b = browser as unknown as Inside;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
async function until(fn: () => boolean, ms = 8000): Promise<boolean> {
  const t0 = performance.now();
  while (!fn()) {
    if (performance.now() - t0 > ms) return false;
    await sleep(25);
  }
  return true;
}

/** The lines about the downloads in the window. */
const lines = () => [...document.querySelectorAll<HTMLElement>('.download-line')];
const line = (id: number) => lines().find((l) => l.textContent?.includes(`#${id}`));
const lineText = (id: number) => line(id)?.querySelector('span')?.textContent ?? '';
const stopButton = (id: number) => [...(line(id)?.querySelectorAll('button') ?? [])].find((x) => x.textContent === 'Stop');

async function selftest(): Promise<void> {
  const res: Record<string, unknown> = {}, wrong: string[] = [];
  const check = (what: string, ok: boolean, is: unknown) => { res[what] = is; if (!ok) wrong.push(what); };
  await browser.show();
  await until(() => b.kzAll.length > 0);
  const status = () => b.kzStatus.textContent ?? '';
  const row = (id: number) => b.kzAll.find((m) => m.id === id)!;
  const cell = (id: number) => {
    const rows = [...b.kzList.el.querySelectorAll<HTMLElement>('.vg-list-row')];
    const last = [...(rows.find((el) => el.children[0]?.textContent === `#${id}`)?.children ?? [])].at(-1) as HTMLElement | undefined;
    return `${last?.textContent ?? ''}|${last?.title ?? ''}`;
  };
  const sizes = [downloadSize({ received: Math.round(12.3 * MB), total: Math.round(87.6 * MB) }), downloadSize({ received: 3 * MB, total: 0 }), downloadSize({ received: 300 * 1024, total: 900 * 1024 })];
  check('sizeFormat', sizes.join() === '12.3 of 87.6 MB,3.0 MB,300 KB of 900 KB', sizes);
  check('rowsShown', b.kzAll.length === 4, b.kzAll.length);
  check('noLineAtStart', !lines().length, lines().length);

  // 1. #9001: size shown once known, then Stop
  const p1 = b.openMatch(row(9001));
  check('stopShown', await until(() => !!stopButton(9001)), lineText(9001));
  check('sizeUnknown', await until(() => /: \d+(\.\d)? MB$/.test(lineText(9001))), lineText(9001));
  check('sizeKnown', await until(() => /of 87\.6 MB$/.test(lineText(9001))), lineText(9001));
  check('column', /^\d+%\|.* of 87\.6 MB$/.test(cell(9001)), cell(9001));
  stopButton(9001)!.click();
  check('stopping', lineText(9001) === 'Stopping the download of match #9001...' && !stopButton(9001), lineText(9001));
  await p1;
  check('afterStop', status() === 'Match #9001: download stopped.' && !lines().length, status());
  const job1 = [...jobs.values()].find((j) => j.match === 9001)!;
  check('stoppedOnTheServer', calls.filter((c) => c.startsWith('POST /api/kz/cancel')).length === 1 && job1.error === 'Stopped.', `${job1.state}: ${job1.error}`);
  const polls = job1.polls;
  await sleep(800);
  check('notAskedAfterStop', job1.polls === polls, job1.polls - polls);
  check('columnAfterStop', cell(9001) === '|', cell(9001));

  // 2. #9002: the server stops it
  const p2 = b.openMatch(row(9002));
  await until(() => [...jobs.values()].some((j) => j.match === 9002 && j.polls >= 2));
  const job2 = [...jobs.values()].find((j) => j.match === 9002)!;
  job2.state = 'error';
  job2.error = 'Stopped.';
  await p2;
  check('serverStopped', status() === 'Match #9002: download stopped.' && !lines().length, status());

  // 3. #9003: the site fails; the line stays until it is closed
  await b.openMatch(row(9003));
  check('failed', lineText(9003) === 'Match #9003 (de_inferno) could not be downloaded: The site did not answer.', lineText(9003));

  // 4. #9004: finishes and opens
  await b.openMatch(row(9004));
  check('opened', opened.map((d) => d.path).join() === 'C:\\KZ test\\match_9004.dem' && !browser.isOpen, opened.map((d) => d.path));
  check('unknownKzCalls', !calls.some((c) => !/^(GET \/api\/kz\/(sites|matches|job)|POST \/api\/kz\/(download|cancel))\b/.test(c)), calls.length);
  const pre = document.createElement('pre');
  pre.id = 'result';
  pre.textContent = JSON.stringify({ wrong, ...res }, null, 1);
  document.body.append(pre);
}

if (new URLSearchParams(location.search).get('selftest') === '1') {
  selftest().catch((err) => {
    const pre = document.createElement('pre');
    pre.id = 'result';
    pre.textContent = `selftest failed: ${(err as Error)?.stack ?? err}`;
    document.body.append(pre);
  });
} else {
  void browser.show();
}
