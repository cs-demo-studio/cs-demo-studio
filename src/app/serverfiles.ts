// The server's own files of a demo, while it opens: ask the local server which of them no folder
// has, have the missing ones fetched from the address in the demo (server/content.ts does the
// fetching and all the checks), and keep a report for the "Server files" window.
import type { DemoTimeline } from '../contract/types.ts';
import { cleanAddress, neededFiles, standIn, type ServerFile, type ServerFileKind } from '../core/serverfiles.ts';

export interface MissingServerFile {
  path: string;
  kind: ServerFileKind;
  /** Why it is not there: "No download address", "Not at the address (HTTP 404)", ... */
  why: string;
  /** What is shown or played in its place. */
  standIn: string;
}

export interface ServerFilesReport {
  /** The download address the demo names, '' when none. */
  address: string;
  /** Files the server required that are still not there. */
  missing: MissingServerFile[];
  /** Files fetched for this demo. */
  fetched: { path: string; bytes: number }[];
  /** Some of them came after the demo was opened: it has to be opened once more to show them. */
  late?: boolean;
}

interface Job {
  id: string;
  state: 'running' | 'done' | 'stopped';
  total: number;
  done: number;
  bytes: number;
  current: string;
  fetched: { path: string; bytes: number }[];
  failed: { path: string; reason: string }[];
}

/** Waits, or not any longer once `cut` fires. */
function sleep(ms: number, cut?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const t = setTimeout(done, cut?.aborted ? 20 : ms);
    function done() { clearTimeout(t); cut?.removeEventListener('abort', done); resolve(); }
    if (!cut?.aborted) cut?.addEventListener('abort', done);
  });
}

async function postJson(url: string, body: unknown, signal?: AbortSignal): Promise<Response> {
  return fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal });
}

async function errorOf(r: Response): Promise<string> {
  try { return String(((await r.json()) as { error?: string }).error ?? `HTTP ${r.status}`); } catch { return `HTTP ${r.status}`; }
}

export const NO_ANSWER = 'The address does not answer';

/** A fetch's short reason as a line of the list. */
export function whyText(reason: string): string {
  const http = /^HTTP (\d+)$/.exec(reason);
  if (http) {
    const code = Number(http[1]);
    if (code === 404 || code === 410) return `Not at the address (${reason})`;
    if (code === 401 || code === 403) return `The address refused (${reason})`;
    return `The address answered ${reason}`;
  }
  switch (reason) {
    case 'no connection': case 'no answer': return NO_ANSWER;
    case 'closed': return 'The address closed the connection';
    case 'skipped': return 'You did not wait for it';
    case 'address refused': return 'The address is not on the internet';
    case 'empty file': return 'The address sent an empty file';
    default: return `Not fetched: ${reason}`;
  }
}

export interface PrepareOptions {
  /** Fires when the person would rather open the demo without the files still on their way. */
  skip?: AbortSignal;
  /** Files are being fetched from the address in the demo (true), or not any more. */
  fetching?: (on: boolean) => void;
  /** The person asks for it: wait longer for an address that does not answer. */
  again?: boolean;
}

/**
 * Find the demo's server files and fetch the missing ones. Never throws for a file problem (the
 * demo opens without the file); throws AbortError when `signal` fires.
 */
export async function prepareServerFiles(
  tl: Pick<DemoTimeline, 'resources'>, onProgress: (text: string, fraction: number | null) => void, signal: AbortSignal, opts: PrepareOptions = {},
): Promise<ServerFilesReport> {
  const address = cleanAddress(tl.resources.downloadUrl);
  const report: ServerFilesReport = { address, missing: [], fetched: [] };
  const files = neededFiles(tl.resources);
  if (!files.length) return report;
  onProgress("Looking for the server's files...", null);
  let missing: ServerFile[];
  let fetchAllowed = false;
  try {
    const r = await postJson('/api/content/check', { files: files.map((f) => f.path) }, signal);
    if (!r.ok) throw new Error(await errorOf(r));
    const body = await r.json() as { missing: string[]; fetchAllowed?: boolean };
    const gone = new Set(body.missing);
    missing = files.filter((f) => gone.has(f.path));
    fetchAllowed = body.fetchAllowed !== false;
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') throw err;
    console.warn("[studio] the server's files could not be checked", err);
    return report;
  }
  if (!missing.length) return report;

  const why = new Map<string, string>();
  const all = (text: string) => { for (const f of missing) why.set(f.path, text); };
  if (!address) all('The demo names no download address');
  else if (!fetchAllowed) all('Getting missing files is switched off in Settings');
  else {
    try {
      const r = await postJson('/api/content/fetch', {
        address, files: missing.map((f) => ({ path: f.path, name: f.name })), keep: files.map((f) => f.path), again: !!opts.again,
      }, signal);
      if (!r.ok) {
        all(await errorOf(r));
      } else {
        let job = await r.json() as Job;
        const cancel = () => { void fetch(`/api/content/cancel?id=${encodeURIComponent(job.id)}`, { method: 'POST' }).catch(() => {}); };
        signal.addEventListener('abort', cancel, { once: true });
        opts.skip?.addEventListener('abort', cancel, { once: true });
        opts.fetching?.(true);
        try {
          while (job.state === 'running') {
            onProgress(`Getting the server's files (${job.done} of ${job.total})...`, job.total ? job.done / job.total : null);
            await sleep(250, opts.skip);
            if (signal.aborted) throw new DOMException('Stopped', 'AbortError');
            const jr = await fetch(`/api/content/job?id=${encodeURIComponent(job.id)}`, { signal });
            if (!jr.ok) break;
            job = await jr.json() as Job;
          }
        } finally {
          signal.removeEventListener('abort', cancel);
          opts.skip?.removeEventListener('abort', cancel);
          opts.fetching?.(false);
        }
        report.fetched = job.fetched;
        if (opts.skip?.aborted) all(whyText('skipped'));
        const got = new Set(job.fetched.map((f) => f.path));
        for (const f of job.failed) why.set(f.path, whyText(f.reason));
        for (const f of missing) if (!got.has(f.path) && !why.has(f.path)) why.set(f.path, 'Not fetched');
        missing = missing.filter((f) => !got.has(f.path));
        console.info(`[studio] server files from ${address}: ${job.fetched.length} fetched, ${missing.length} still missing`);
      }
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') throw err;
      console.warn("[studio] the server's files could not be fetched", err);
      all('Not fetched');
    }
  }
  report.missing = missing.map((f) => ({ path: f.path, kind: f.kind, why: why.get(f.path) ?? 'Not fetched', standIn: standIn(f) }));
  return report;
}

/**
 * Once the map is loaded (or not): texture files only count as missing when the map lacks textures
 * (servers list texture files that nobody has and no map needs), and without the map itself its
 * texture files and sky pictures do not matter.
 */
export function settleReport(report: ServerFilesReport, map: { loaded: boolean; missingTextures: number }): ServerFilesReport {
  const keep = (f: MissingServerFile) => {
    if (f.kind === 'wad') return map.loaded && map.missingTextures > 0;
    if (f.kind === 'sky') return map.loaded;
    return true;
  };
  return { ...report, missing: report.missing.filter(keep) };
}

/** The report of an open demo after its missing files were asked for once more. */
export function mergeReport(before: ServerFilesReport, now: ServerFilesReport): ServerFilesReport {
  const still = new Map(now.missing.map((f) => [f.path, f]));
  return {
    address: before.address,
    missing: before.missing.flatMap((f) => still.get(f.path) ?? []),
    fetched: [...before.fetched, ...now.fetched],
    late: before.late || now.fetched.length > 0,
  };
}

/** Files that a demo could not use because they are damaged. Fetched ones are deleted and count as missing,
 *  so "Try again" gets them once more. A file of the person's own game folder stays. `gone`: the paths of
 *  the deleted ones. */
export async function dropDamaged(
  tl: Pick<DemoTimeline, 'resources'>, report: ServerFilesReport, damaged: string[],
): Promise<{ report: ServerFilesReport; gone: string[] }> {
  if (!damaged.length) return { report, gone: [] };
  let gone: string[] = [];
  try {
    const r = await postJson('/api/content/damaged', { files: damaged });
    if (r.ok) gone = ((await r.json()) as { gone: string[] }).gone;
  } catch (err) {
    console.warn('[studio] damaged files could not be deleted', err);
  }
  const lost = neededFiles(tl.resources).filter((f) => gone.includes(f.path))
    .map((f) => ({ path: f.path, kind: f.kind, why: 'The file was damaged', standIn: standIn(f) }));
  const others = <T extends { path: string }>(list: T[]) => list.filter((f) => !gone.includes(f.path));
  return { report: { ...report, missing: [...others(report.missing), ...lost], fetched: others(report.fetched) }, gone };
}

/** "3 server files missing" for the top bar, '' when there is nothing to say. */
export function reportNote(report: ServerFilesReport | null): string {
  if (!report) return '';
  const n = report.missing.length;
  if (n) return `${n} server file${n === 1 ? '' : 's'} missing`;
  const g = report.fetched.length;
  return g ? `${g} server file${g === 1 ? '' : 's'} fetched` : '';
}

/** Size of the folder of fetched files. */
export async function contentUsage(): Promise<{ files: number; bytes: number }> {
  const r = await fetch('/api/content/cache');
  if (!r.ok) throw new Error(await errorOf(r));
  return r.json();
}

/** Delete every fetched file. */
export async function clearContent(): Promise<void> {
  const r = await fetch('/api/content/cache', { method: 'DELETE' });
  if (!r.ok) throw new Error(await errorOf(r));
}
