// Downloads of demos from the web sites of sites.ts into the download folder. A site sends a demo in a zip
// file or as it is; the .dem files are unpacked and the zip is not kept. A download can be stopped (POST
// /api/sites/cancel); its partial files are deleted. Quitting the program stops running downloads the same
// way (stopAllDownloads), and markers in <data>/kz-parts name the partial files of each running download so
// the next start deletes what a crash left behind.
import { promises as fsp, createReadStream, createWriteStream, existsSync } from 'node:fs';
import type { FileHandle } from 'node:fs/promises';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGunzip } from 'node:zlib';
import path from 'node:path';
import type { SiteJob } from '../../src/contract/sites.ts';
import { codeOf, EntryFile, heldByAnother, makeFolder, plainFileError, PlainError, renameWithRetry } from '../files.ts';
import { readDemoMap } from '../demohead.ts';
import { DATA_DIR, DEFAULT_DOWNLOAD_DIR } from '../paths.ts';
import { BROKEN_ZIP, unpackEntry, zipEntries } from '../unzip.ts';
import { readDemoPage } from './page.ts';
import { decodePage, findDemo, listed, siteOff } from './sites.ts';
import { type Answer, ask, BY_HAND, connectionError, headerText, ofConnecting, patience, refusal } from './web.ts';

// (the names are from when kill-zone.net was the only site; older versions read these too)
const INDEX_FILE = path.join(DATA_DIR, 'killzone-downloads.json');
/** <pid>-<job id>.json per running download: { parts: [absolute .part paths] } */
const PART_MARKS = path.join(DATA_DIR, 'kz-parts');
let downloadDir = DEFAULT_DOWNLOAD_DIR;
export function setDownloadDir(dir: string): void { downloadDir = dir; }

/** Where each downloaded demo is: "nyc/12" -> absolute .dem path. Next to it is what the list said about it at
 *  the time: a site can put another demo behind the same link later ("last.dem"). */
const downloads = new EntryFile<string>(INDEX_FILE);
const keyOf = (site: string, demo: string): string => `${site}/${demo}`;
const noteOf = (key: string): string => `${key} as listed`;
const saidOf = (d: { date: string; size: number }): string => `${d.date} ${d.size}`;
/** A demo in the log, which people send with a report: without its address, because that can have a key in it. */
const inLog = (site: string, demo: string): string => `${listed(site, demo)?.name ?? 'a demo'} from ${site.split(/[/?]/)[0]}`;
/** Whether a note can be about this demo. What the list left out then or leaves out now is no difference: "Today,
 *  21:05" is a date two days later. */
function agrees(note: string, d: { date: string; size: number }): boolean {
  const at = note.lastIndexOf(' '), date = note.slice(0, at), size = Number(note.slice(at + 1));
  return (date.startsWith(d.date) || d.date.startsWith(date)) && (!size || !d.size || size === d.size);
}

async function existing(file: unknown): Promise<string | null> {
  if (typeof file !== 'string' || !file.toLowerCase().endsWith('.dem')) return null;
  try { return (await fsp.stat(file)).isFile() ? file : null; } catch { return null; }
}

/** Downloaded demos that are still on disk, wherever the download folder was at the time. The demo
 *  list includes them, so they stay openable after the download folder changes. */
export async function downloadedDemoFiles(): Promise<string[]> {
  const files = await Promise.all(Object.values(await downloads.entries()).map((f) => existing(f)));
  return files.filter((f): f is string => !!f);
}

/** The downloaded file of each of these demos of a site, null for one that is not on this PC, or that was
 *  another one when it was downloaded. */
export async function localFiles(site: string, demos: { id: string; date: string; size: number }[]): Promise<(string | null)[]> {
  const all = await downloads.entries();
  return Promise.all(demos.map((d) => {
    const key = keyOf(site, d.id), said = all[noteOf(key)];
    // (an address that was typed, of something that does not say how long it is: nobody knows whether it is still the same)
    return all[key] && !(site === 'link' && !d.size) && (said === undefined || agrees(said, d)) ? existing(all[key]) : null;
  }));
}

/** HLTV demos of a whole match are about 100 MB; anything far bigger is not a match demo. */
const MAX_DOWNLOAD_BYTES = 1024 * 1024 * 1024;
const MAX_DEMO_BYTES = 2 * 1024 * 1024 * 1024;
const MAX_PAGE_BYTES = 4 * 1024 * 1024;
/** Demos in one zip. */
const MAX_DEMOS = 100;
const TOO_BIG = 'The demo file on the site is too big to be a match demo.';

/** SiteJob.error of a download stopped by the player. */
export const STOPPED = 'Stopped.';

/** Plain sentence for a failed request, stream or file operation. */
function plainError(err: unknown, folder: string, site: string): string {
  if (err instanceof PlainError) return err.message;
  if (ofConnecting(err)) return connectionError(err, site)!;
  const code = codeOf(err), ofFile = !!(err as NodeJS.ErrnoException | undefined)?.path;
  if (code === 'ENOSPC') return `There is not enough free disk space in ${folder}.`;
  if (heldByAnother(err)) return 'Another program has the downloaded demo open, often a virus scanner. Try again.';
  if (code === 'EACCES' || code === 'EPERM' || code === 'EROFS') return `The program cannot write to ${folder}. Choose another download folder in Settings.`;
  // (a virus scanner that takes a file away, or keeps everybody from opening it, says nothing more than that)
  if ((code === 'ENOENT' || code === 'UNKNOWN') && existsSync(folder)) return 'The downloaded file was removed or blocked, often by a virus scanner. Try again.';
  if (/^(ENOENT|ENOTDIR|ENODEV|ENXIO|EIO|UNKNOWN|EBADF)$/.test(code) || (ofFile && code)) return `${plainFileError(err, folder)} Choose another download folder in Settings.`;
  if (code.startsWith('Z_')) return BROKEN_ZIP;
  if (code === 'ECONNRESET' || code === 'ERR_STREAM_PREMATURE_CLOSE' || (err as Error | undefined)?.name === 'AbortError') return 'The download was interrupted. Try again.';
  return connectionError(err, site) ?? `The download failed (${String((err as Error)?.message ?? err).replace(/[.\s]+$/, '')}).`;
}

/** Only a plain file name: no folders, no drive letters, no "..". */
function safeName(name: string): string {
  const base = name.replace(/\\/g, '/').split('/').pop() ?? '';
  // (Windows drops dots and spaces at the end, and a name like "con.dem" is a device)
  let end = base.length;
  while (end && '. '.includes(base[end - 1])) end--;
  const clean = base.slice(0, end).replace(/[<>:"|?*\x00-\x1f\u202a-\u202e\u2066-\u2069]/g, '_').replace(/^(con|prn|aux|nul|com\d|lpt\d)(?=\.|$)/i, '_$1');
  if (!clean) throw new PlainError('The demo has an unusable file name.');
  // (180 letters leave room for " (2)" and the ending)
  const ending = /(?:\.dem)?(?:\.\w{2,4})?$/i.exec(clean)![0];
  return clean.slice(0, -ending.length || undefined).slice(0, 180) + ending;
}

// ------------------------------------------------------------------ jobs

const jobs = new Map<string, SiteJob>();
/** For the jobs that ended with a question: the addresses to choose from, and the page that has them. */
const offered = new Map<string, { urls: string[]; page: string }>();
/** What the person answered: the `n`th choice of a job. */
export interface Answered { job: string; n: number }

/** A download that has not ended yet. `ctrl` aborts its requests and file streams (stop, stall);
 *  `done` settles once its partial files are deleted and the job has its final state. `marker`
 *  names its partial files for cleanStaleDownloads. */
interface Run { ctrl: AbortController; stopped: boolean; done: Promise<void>; marker: string; parts: string[] }
const runs = new Map<string, Run>(); // job id -> run

export function getJob(id: string): SiteJob | null { return jobs.get(id) ?? null; }

/** Downloads that have not ended yet. */
export function activeDownloadCount(): number { return runs.size; }

export function startDownload(site: string, demo: string, answer?: Answered): SiteJob {
  // a second request for the same demo gets the running job (unless that one is being stopped)
  const running = [...jobs.values()].find((j) => j.site === site && j.demo === demo && (j.state === 'downloading' || j.state === 'unpacking') && !runs.get(j.id)?.stopped);
  if (running) return running;
  // (only what the page had: nobody can have the program fetch another address)
  const asked = answer && jobs.get(answer.job), from = answer && offered.get(answer.job), url = from?.urls[answer!.n];
  if (answer && (!url || asked?.site !== site || asked.demo !== demo)) throw new PlainError('The program was started anew since it asked. Download the demo once more.');
  const chosen = url ? { url, page: from!.page } : null;
  const job: SiteJob = { id: `d${jobs.size + 1}`, site, demo, state: 'downloading', received: 0, total: 0, file: null, made: [], others: 0, error: null };
  jobs.set(job.id, job);
  const folder = downloadDir;
  const run: Run = { ctrl: new AbortController(), stopped: false, done: Promise.resolve(), marker: path.join(PART_MARKS, `${process.pid}-${job.id}.json`), parts: [] };
  runs.set(job.id, run);
  run.done = cleanStaleDownloads().then(() => runDownload(job, run, folder, chosen)).catch((err) => {
    job.state = 'error';
    job.error = run.stopped ? STOPPED : plainError(err, folder, 'The site');
    if (!run.stopped && !(err instanceof PlainError)) console.warn(`[sites] download of ${inLog(job.site, job.demo)} failed: ${String((err as Error)?.message ?? err)} -> ${job.error}`);
  }).finally(() => { runs.delete(job.id); });
  return job;
}

/** Stops a download: the transfer or unpacking ends, its partial files are deleted and the job ends
 *  as an error with the text STOPPED. Answers once that is done (at most 15 s). A job that has
 *  already ended stays as it is. null: no such job. */
export async function stopDownload(id: string): Promise<SiteJob | null> {
  const job = jobs.get(id);
  if (!job) return null;
  const run = runs.get(id);
  if (run) await stopRuns([run], 15_000);
  return job;
}

/** Stops every running download like stopDownload (the program is quitting). Answers once their
 *  partial files are deleted, or after `waitMs`. Returns how many were stopped. */
export async function stopAllDownloads(waitMs = 5_000): Promise<number> {
  const all = [...runs.values()];
  await stopRuns(all, waitMs);
  return all.length;
}

async function stopRuns(list: Run[], waitMs: number): Promise<void> {
  if (!list.length) return;
  for (const run of list) { run.stopped = true; run.ctrl.abort(); }
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([Promise.all(list.map((r) => r.done)), new Promise<void>((resolve) => { timer = setTimeout(resolve, waitMs); })]);
  clearTimeout(timer);
}

// ------------------------------------------------------------------ partial files

/** Deletes a partial file. Windows can refuse for a moment after the stream writing it was stopped.
 *  false: it is still there. */
async function removePart(file: string): Promise<boolean> {
  for (let attempt = 0; ; attempt++) {
    try {
      await fsp.rm(file, { force: true });
      return true;
    } catch (err) {
      const code = codeOf(err);
      if (attempt >= 20 || (code !== 'EBUSY' && code !== 'EPERM')) {
        console.warn(`[sites] could not delete ${file}: ${(err as Error).message}`);
        return false;
      }
      await new Promise((r) => setTimeout(r, 100));
    }
  }
}

let partCount = 0;
/** The name of another partial file of a running download, noted in its marker (see cleanStaleDownloads).
 *  No two downloads write into the same one, whatever names their sites give. */
async function newPart(run: Run, dir: string, name: string): Promise<string> {
  const file = path.join(dir, `${name}.${process.pid}-${++partCount}.part`);
  run.parts.push(file);
  try {
    await fsp.mkdir(PART_MARKS, { recursive: true });
    await fsp.writeFile(run.marker, JSON.stringify({ parts: run.parts }));
  } catch (err) {
    console.warn(`[sites] could not write ${run.marker}: ${(err as Error).message}`);
  }
  return file;
}

function processAlive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch (err) { return (err as NodeJS.ErrnoException).code === 'EPERM'; }
}

let staleCleanup: Promise<void> | null = null;

/** Deletes the partial files named by markers of program runs that are no longer running (closed
 *  by force or crashed during a download). A file that a running program's marker also names is
 *  kept. Runs once; downloads start after it. */
export function cleanStaleDownloads(): Promise<void> {
  staleCleanup ??= (async () => {
    let names: string[] = [];
    try { names = await fsp.readdir(PART_MARKS); } catch { return; }
    const own = new Set([...runs.values()].map((r) => path.basename(r.marker)));
    const marks: { file: string; parts: string[]; live: boolean }[] = [];
    for (const n of names) {
      const pid = Number(/^(\d+)-/.exec(n)?.[1]);
      if (!n.endsWith('.json') || !pid) continue;
      const file = path.join(PART_MARKS, n);
      let parts: string[] = [];
      try {
        const j = JSON.parse(await fsp.readFile(file, 'utf8')) as { parts?: unknown };
        if (Array.isArray(j.parts)) parts = j.parts.filter((p): p is string => typeof p === 'string' && path.isAbsolute(p) && p.toLowerCase().endsWith('.part'));
      } catch { /* unreadable marker: removed below */ }
      marks.push({ file, parts, live: pid === process.pid ? own.has(n) : processAlive(pid) });
    }
    const inUse = new Set(marks.filter((m) => m.live).flatMap((m) => m.parts.map((p) => p.toLowerCase())));
    for (const m of marks) {
      if (m.live) continue;
      let clean = true;
      for (const p of m.parts) {
        if (inUse.has(p.toLowerCase()) || !(await fsp.stat(p).then(() => true, () => false))) continue;
        if (await removePart(p)) console.log(`[sites] removed the partial file of a download that did not finish: ${p}`);
        else clean = false;
      }
      if (clean) await fsp.rm(m.file, { force: true }).catch(() => {});
    }
  })().catch((err) => { console.warn(`[sites] cleaning up partial downloads failed: ${(err as Error).message}`); });
  return staleCleanup;
}

// ------------------------------------------------------------------ what a file is, and what it is called

type Kind = 'empty' | 'demo' | 'newer' | 'zip' | 'gz' | 'packed' | 'page' | 'other';

async function kindOf(file: string): Promise<Kind> {
  const head = Buffer.alloc(512);
  const fh = await fsp.open(file, 'r');
  const { bytesRead } = await fh.read(head, 0, 512, 0).finally(() => fh.close());
  const s = head.toString('latin1', 0, bytesRead);
  if (!bytesRead) return 'empty';
  if (s.startsWith('HLDEMO')) return 'demo';
  if (/^(?:HL2DEMO|PBDEMS2)/.test(s)) return 'newer';
  if (/^PK(?:\x03\x04|\x05\x06)/.test(s)) return 'zip';
  if (s.startsWith('\x1f\x8b')) return 'gz';
  if (/^(?:Rar!|7z\xbc\xaf|BZh|\xfd7zXZ)/.test(s)) return 'packed';
  return /^(?:\xef\xbb\xbf)?\s*<(?:!--|(?:!doctype|\?xml|html|head|body|script|style|link|meta|title|br|b|p|a|div|span|h\d|ul|table|font|center)\b)/i.test(s) ? 'page' : 'other';
}

/** What the site calls the file. */
function nameOfFile(a: Answer, listed: string): string {
  const said = headerText(String(a.headers['content-disposition'] ?? ''));
  const coded = /filename\*\s*=\s*utf-8''([^;]+)/i.exec(said)?.[1], quoted = /filename\s*=\s*(?:"([^"]*)"|([^;]+))/i.exec(said);
  const last = a.url.pathname.split('/').pop() ?? '';
  for (const n of [coded && plainPart(coded), quoted?.[1] ?? quoted?.[2]?.trim(), plainPart(last)]) if (n && /\.(?:dem|zip|gz)$/i.test(n)) return n;
  return listed.replace(/[\\/]/g, '-');
}
function plainPart(s: string): string { try { return decodeURIComponent(s); } catch { return s; } }

async function sameContent(a: string, b: string): Promise<boolean> {
  const open: FileHandle[] = [];
  try {
    for (const f of [a, b]) open.push(await fsp.open(f, 'r'));
    const [x, y] = await Promise.all(open.map((f) => f.stat()));
    if (x.size !== y.size) return false;
    const one = Buffer.alloc(1024 * 1024), two = Buffer.alloc(1024 * 1024);
    for (let at = 0; at < x.size; at += one.length) {
      const [r, s] = await Promise.all([open[0].read(one, 0, one.length, at), open[1].read(two, 0, two.length, at)]);
      if (r.bytesRead !== s.bytesRead || !one.subarray(0, r.bytesRead).equals(two.subarray(0, s.bytesRead))) return false;
    }
    return true;
  } catch { return false; } finally { for (const f of open) await f.close().catch(() => {}); }
}

let placing: Promise<unknown> = Promise.resolve();
/** Gives a demo its name in the download folder, one demo after the other: the name that it came with, or
 *  "name (2).dem" when that is the one of another demo. Many sites call every file the same. `fresh`: it was
 *  not there yet. */
function place(part: string, dir: string, name: string, signal: AbortSignal): Promise<{ file: string; fresh: boolean }> {
  let begun = false;
  const mine = placing.then(async () => {
    begun = true;
    if (signal.aborted) throw new PlainError(STOPPED);
    for (let n = 1; ; n++) {
      const file = path.join(dir, n > 1 ? name.replace(/\.dem$/i, (e) => ` (${n})${e}`) : name);
      const there = await fsp.stat(file).then((s) => s, (err) => { if (codeOf(err) === 'ENOENT') return null; throw err; });
      if (!there) { await renameWithRetry(part, file, undefined, signal); return { file, fresh: true }; }
      if (there.isFile() && await sameContent(file, part)) { await removePart(part); return { file, fresh: false }; }
    }
  });
  placing = mine.catch(() => {});
  // (the one before can wait long for a file that another program holds: Stop does not wait with it)
  const stopped = new Promise<never>((_, no) => { signal.addEventListener('abort', () => { if (!begun) no(new PlainError(STOPPED)); }, { once: true }); });
  return Promise.race([mine, stopped]);
}

// ------------------------------------------------------------------ one download

/** `chosen`: the download on the page about the demo that the person picked, and that page. */
async function runDownload(job: SiteJob, run: Run, dir: string, chosen: { url: string; page: string } | null): Promise<void> {
  // the download was stopped: end here (the caller turns any error into STOPPED)
  const checkStop = () => { if (run.stopped) throw new PlainError(STOPPED); };
  checkStop();
  // (One that the person picked is noted as that download, not as the demo of the row: the row asks again, for another map or after a
  // wrong pick.)
  const key = keyOf(job.site, job.demo) + (chosen ? ` ${chosen.url}` : ''), known = chosen ? undefined : listed(job.site, job.demo);
  const have = known ? (await localFiles(job.site, [known]))[0] : await existing((await downloads.entries())[key]);
  if (have) { job.file = have; job.state = 'done'; return; }
  if (siteOff()) throw new PlainError('Test run: no site is asked.');
  const { ctrl } = run;
  const { demo, name, local } = await findDemo(job.site, job.demo, ctrl.signal);
  checkStop();
  // Who is asked: the site, or the other host where its files lie.
  let site = name;
  const hostOf = (address: string): string => new URL(address).host.replace(/^www\./, '');
  const asks = (address: string): void => { const host = hostOf(address); site = host === hostOf(demo.page) ? name : host; };

  // no answer, or no more data once the file is on its way: give up
  let timer: ReturnType<typeof setTimeout> | null = null;
  let stalled = '';
  const arm = (ms: number, why: string) => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => { stalled = why; ctrl.abort(); }, ms);
  };
  /** Fetches one file into the download folder. */
  const fetchFile = async (url: string, from: string): Promise<{ part: string; name: string; url: string; type: string }> => {
    asks(url);
    arm(patience.answer, `${site} did not answer. Check your internet connection and try again.`);
    const a = await ask(url, { signal: ctrl.signal, local, from });
    asks(a.url.href);
    const silent = `The download stopped: ${site} sent nothing for ${patience.stall / 1000} seconds. Try again.`;
    if (a.status !== 200) { a.body.destroy(); throw new PlainError(refusal(a.status, site, `${site} has no demo file for ${demo.name}.`)); }
    // with a Content-Encoding the length is that of the packed bytes, not of what arrives here
    job.received = 0;
    job.total = a.headers['content-encoding'] ? 0 : Number(a.headers['content-length'] ?? 0) || 0;
    if (job.total > MAX_DOWNLOAD_BYTES) { a.body.destroy(); throw new PlainError(TOO_BIG); }
    const name = safeName(nameOfFile(a, demo.name));
    const part = await newPart(run, dir, name);
    arm(patience.stall, silent);
    const counter = new Transform({
      transform(chunk: Buffer, _enc, cb) {
        job.received += chunk.length;
        if (job.received > MAX_DOWNLOAD_BYTES) { cb(new PlainError(TOO_BIG)); return; }
        arm(patience.stall, silent);
        cb(null, chunk);
      },
    });
    await pipeline(a.body, counter, createWriteStream(part), { signal: ctrl.signal });
    if (timer) clearTimeout(timer);
    checkStop();
    if (job.total && job.received !== job.total) throw new PlainError('The download was interrupted. Try again.');
    return { part, name, url: a.url.href, type: String(a.headers['content-type'] ?? '') };
  };

  try {
    await makeFolder(dir);
    const link = chosen ?? { url: demo.url, page: demo.page };
    let got = await fetchFile(link.url, link.page), kind = await kindOf(got.part);
    const noDemo = (): string => `${site} sent a web page instead of a demo. ${BY_HAND}`;
    // whether the file has the name of the listed demo or was picked by the person, or was found on the page about it in another way
    let named = true;
    if (kind === 'page') {
      // The link led to a page about the demo. That is good for one more step, to its file (onedemo.ts), or for a question.
      const { html, charset } = (await fsp.stat(got.part)).size <= MAX_PAGE_BYTES ? decodePage(await fsp.readFile(got.part), got.type) : { html: '', charset: undefined };
      const { file, choices, likely } = readDemoPage(html, got.url, { one: { ...demo, ...link }, charset });
      if (!file && choices.length) {
        offered.set(job.id, { urls: choices.map((c) => c.url), page: got.url });
        Object.assign(job, { state: 'asks', choices: choices.map(({ name, map, date, size }) => ({ name, map, date, size })), likely } satisfies Partial<SiteJob>);
        return;
      }
      if (!file) throw new PlainError(noDemo());
      named = file.named;
      got = await fetchFile(file.url, got.url);
      kind = await kindOf(got.part);
    }

    job.state = 'unpacking';
    // the demos in it, still under the name of a partial file
    let made: { part: string; name: string }[] = [];
    if (kind === 'zip') {
      const entries = (await zipEntries(got.part)).filter((e) => /\.dem$/i.test(e.name) && !/(?:^|\/)(?:__MACOSX\/|\._)/.test(e.name));
      if (!entries.length) throw new PlainError('The zip file from the site holds no demo.');
      if (entries.length > MAX_DEMOS) throw new PlainError(`The zip file from the site holds ${entries.length} demos. The program takes ${MAX_DEMOS} at most.`);
      if (entries.reduce((n, e) => n + e.size, 0) > MAX_DEMO_BYTES) throw new PlainError('The demo in the zip file is too big to be a match demo.');
      for (const e of entries) {
        const name = safeName(e.name), part = await newPart(run, dir, name);
        await unpackEntry(got.part, e, part, ctrl.signal);
        made.push({ part, name });
      }
    } else if (kind === 'gz') {
      const name = safeName(`${got.name.replace(/(?:\.dem)?(?:\.gz)?$/i, '')}.dem`), part = await newPart(run, dir, name);
      let bytes = 0;
      const limit = new Transform({ transform(chunk: Buffer, _enc, cb) { bytes += chunk.length; cb(bytes > MAX_DEMO_BYTES ? new PlainError(TOO_BIG) : null, chunk); } });
      await pipeline(createReadStream(got.part), createGunzip(), limit, createWriteStream(part), { signal: ctrl.signal });
      made.push({ part, name });
    } else if (kind === 'demo' || kind === 'newer') {
      made.push({ part: got.part, name: safeName(`${got.name.replace(/(?:\.dem)?(?:\.(?:zip|gz|rar|7z|bz2))?$/i, '')}.dem`) });
    } else if (kind === 'empty') {
      throw new PlainError(`${site} sent an empty file. Try again later.`);
    } else if (kind === 'packed') {
      throw new PlainError(`${site} sent a file that the program cannot unpack. ${BY_HAND}`);
    } else {
      throw new PlainError(kind === 'page' ? noDemo() : `${site} sent something that is neither a zip file nor a demo.`);
    }
    // (a "demos.tar.gz" is packed too, and a name that ends in ".dem" is no proof)
    const kinds = await Promise.all(made.map((m) => kindOf(m.part)));
    if (kinds.includes('newer')) throw new PlainError('This is a demo of a newer Counter-Strike (Source, CS:GO or CS2). The program opens demos of Counter-Strike 1.6.');
    made = made.filter((_, i) => kinds[i] === 'demo');
    if (!made.length) throw new PlainError(kind === 'zip' ? 'The zip file from the site holds no demo.' : `${site} sent something that is neither a zip file nor a demo.`);

    if (!named && demo.map) {
      const maps = (await Promise.all(made.map((m) => readDemoMap(m.part)))).map((m) => (/^[\w$!@.-]{2,64}$/.test(m) ? m.toLowerCase() : ''));
      if (maps.every((m) => m && !m.startsWith(demo.map) && !demo.map.startsWith(m))) throw new PlainError(`The page about this demo has another one, on ${maps[0]}. ${BY_HAND}`);
    }

    // a stop counts until the demos have their names; after that they are complete and kept
    checkStop();
    const placed: { file: string; fresh: boolean }[] = [];
    for (const m of made) placed.push(await place(m.part, dir, m.name, ctrl.signal));
    const plain = (p: unknown): string => path.normalize(String(p)).toLowerCase(), fresh = new Set(placed.filter((p) => p.fresh).map((p) => plain(p.file)));
    await downloads.change((all) => {
      // a demo that had this name before is gone: what was noted for it is another demo now
      for (const [k, f] of Object.entries(all)) if (fresh.has(plain(f))) { delete all[k]; delete all[noteOf(k)]; }
      all[key] = placed[0].file;
      all[noteOf(key)] = saidOf(demo);
      // (the others are known too, also when the download folder is another one later)
      placed.forEach((p, i) => { if (i) all[`${key} +${i}`] = p.file; });
      return true;
    });
    job.others = placed.length - 1;
    job.made = placed.filter((p) => p.fresh).map((p) => p.file);
    job.file = placed[0].file;
    job.state = 'done';
  } catch (err) {
    if (stalled && !run.stopped) throw new PlainError(stalled);
    if (err instanceof PlainError) throw err;
    const said = plainError(err, dir, site);
    if (!run.stopped) console.warn(`[sites] download of ${inLog(job.site, job.demo)} failed: ${String((err as Error)?.message ?? err)} -> ${said}`);
    throw new PlainError(said);
  } finally {
    if (timer) clearTimeout(timer);
    // the zip is not kept, and nothing half-written stays in the download folder; the marker stays
    // when a file could not be deleted, so the next start tries again
    let clean = true;
    for (const p of run.parts) clean = (await removePart(p)) && clean;
    if (clean) await fsp.rm(run.marker, { force: true }).catch(() => {});
  }
}
