// Local API used by the app (mounted into the Vite dev server and served by server/main.ts).
// Game files, demo list, demo bytes, settings, video export (server/export.ts), Explorer, sharing a
// clip (server/share.ts), and the app window lifecycle (so server/main.ts can quit when the window closes).
// See docs/DESIGN.md, "Server API".
import './env.ts';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { promises as fsp, createReadStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import path from 'node:path';
import { handleExportRoutes, isNetworkPath } from './export.ts';
import { DATA_DIR, DEFAULT_OUTPUT_DIR, DEFAULT_DOWNLOAD_DIR } from './paths.ts';
import { detectGameDir, gameNear, isGameDir, isLaterGame, USUAL_GAME_DIR } from './gamedir.ts';
import { readDemoMap } from './demohead.ts';
import { heldByAnother, plainFileError, putAside, readJsonFile, renameWithRetry, writeJsonFile } from './files.ts';
import { openedFile } from './opened.ts';
import { downloadedDemoFiles, setDownloadDir } from './sources/downloads.ts';
import { siteRoutes } from './sources/routes.ts';
import { contentFile, contentRoutes, isFetched } from './content.ts';
import { EDITS_DIR, editsRoutes } from './edits.ts';
import { shareRoutes } from './share.ts';
import { APP_NAME } from '../src/core/product.ts';
import { SIDECAR_BYTES } from '../src/core/sidecar.ts';

export interface StudioConfig {
  gameDir: string;          // Half-Life folder (contains hl.exe, cstrike, valve)
  demoDirs: string[];       // extra folders to list demos from (cstrike is always listed)
  outputDir: string;        // where exported videos go
  downloadDir: string;      // where demos downloaded from match sites go (always listed)
  /** Fetch files a demo's server required and no game folder has, from the address in the demo. */
  fetchServerFiles: boolean;
}

const CONFIG_FILE = path.join(DATA_DIR, 'settings.json');
export const SEARCH_DIRS = ['cstrike', 'cstrike_downloads', 'valve', 'valve_downloads'];

/** The settings in use, once the file was read. */
let configCache: StudioConfig | null = null;
/** What the settings file holds: only what the person chose. A game folder in it can be another one than
 *  the one in use (its drive is not connected). */
let configSaved: SavedConfig = {};
let configLoading: Promise<StudioConfig> | null = null;
/** Settings to go on with while the file cannot be read. It is looked at again after `until`. */
let stopgap: { config: StudioConfig; until: number } | null = null;
/** What the person should be told about the settings, '' for nothing. Gone once they are saved. */
let configNote = '';

type SavedConfig = Partial<StudioConfig>;

/** How long a settings file that another program has open is waited for. */
const HELD_WAIT_MS = 3_000;

class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

export async function loadConfig(): Promise<StudioConfig> {
  if (configCache) return configCache;
  if (stopgap && performance.now() < stopgap.until) return stopgap.config;
  // the first requests of a page come together: read the file once
  configLoading ??= readConfig().finally(() => { configLoading = null; });
  return configLoading;
}

/** The settings file as it is now. `lost`: there was one, but nothing in it could be used, and it was put
 *  aside under that name. null: another program has it open, and nobody knows what is in it. */
async function readSettings(waitMs: number): Promise<{ saved: SavedConfig; there: boolean; lost: string | null } | null> {
  const until = performance.now() + waitMs;
  for (;;) {
    const r = await readJsonFile(CONFIG_FILE);
    if (r.kind === 'none') return { saved: {}, there: false, lost: null };
    if (r.kind === 'found' && !Array.isArray(r.value)) return { saved: rightKinds(r.value as Record<string, unknown>), there: true, lost: null };
    // a damaged file is only given up once it is put aside
    const aside = r.kind === 'damaged' ? r.keptAs : r.kind === 'found' ? await putAside(CONFIG_FILE) : null;
    if (aside) return { saved: {}, there: false, lost: aside };
    if (performance.now() >= until) return null;
    await new Promise((done) => setTimeout(done, 200));
  }
}

/** The settings of a file. One of the wrong kind counts as not there, except that server files are not
 *  fetched unless the file says so clearly. */
function rightKinds(v: Record<string, unknown>): SavedConfig {
  const s: Record<string, unknown> = { ...v };
  for (const k of ['gameDir', 'outputDir', 'downloadDir']) if (typeof s[k] !== 'string' || !(s[k] as string).trim()) delete s[k];
  if (Array.isArray(s.demoDirs)) s.demoDirs = s.demoDirs.filter((d) => typeof d === 'string' && d.trim()); else delete s.demoDirs;
  if (s.fetchServerFiles !== undefined) s.fetchServerFiles = s.fetchServerFiles === true;
  return s as SavedConfig;
}

/** The settings the program works with: what was chosen, and for the rest what it finds by itself. */
async function inUse(saved: SavedConfig): Promise<StudioConfig> {
  const chosen = process.env.CS16_DIR || saved.gameDir || '';
  return {
    gameDir: chosen && await isGameDir(chosen) ? chosen : (await detectGameDir()) || chosen || USUAL_GAME_DIR,
    demoDirs: saved.demoDirs ?? [],
    outputDir: saved.outputDir ?? DEFAULT_OUTPUT_DIR,
    downloadDir: saved.downloadDir ?? DEFAULT_DOWNLOAD_DIR,
    fetchServerFiles: saved.fetchServerFiles ?? true,
  };
}

function useConfig(cfg: StudioConfig): StudioConfig {
  configCache = cfg;
  stopgap = null;
  configNote = '';
  setDownloadDir(cfg.downloadDir);
  return cfg;
}

async function readConfig(waitMs = stopgap ? 0 : HELD_WAIT_MS): Promise<StudioConfig> {
  const r = await readSettings(waitMs);
  if (!r) {
    // Most likely it is whole. Nothing is written, and it is read again soon.
    if (!stopgap) console.warn(`[settings] ${CONFIG_FILE} cannot be read right now`);
    const config = stopgap?.config ?? await inUse({ fetchServerFiles: false });
    stopgap = { config, until: performance.now() + 500 };
    setDownloadDir(config.downloadDir);
    return config;
  }
  if (stopgap) console.log('[settings] the file could be read again');
  // the person may have switched it off: after losing the settings it waits until they looked
  configSaved = r.lost ? { fetchServerFiles: false } : r.saved;
  const cfg = useConfig(await inUse(configSaved));
  if (r.lost) {
    configNote = 'Your settings could not be read and were reset. Please look at them once. Getting missing server files is switched off until you switch it on again.';
    console.warn(`[settings] ${CONFIG_FILE} was damaged; the settings were reset`);
    // when that cannot be written, the next start finds the damaged file again and says it again
    await writeJsonFile(CONFIG_FILE, configSaved).catch(async (err: unknown) => {
      console.warn(`[settings] could not be written: ${(err as Error)?.message ?? err}`);
      await renameWithRetry(r.lost!, CONFIG_FILE, 1_000).catch(() => {});
    });
  }
  return cfg;
}

async function isDir(p: string): Promise<boolean> {
  try { return (await fsp.stat(p)).isDirectory(); } catch { return false; }
}

/** Windows paths: case, slash direction and a slash at the end do not matter. */
const samePath = (a: string, b: string): boolean => {
  const plain = (p: string) => p.trim().replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase();
  return plain(a) === plain(b);
};

/** A folder as it was typed. (Explorer copies a path with quotes around it.) */
const typed = (p: string): string => p.trim().replace(/^"+|"+$/g, '').trim();

/** What a settings change changes. The rest is not looked at, let alone written: a game folder on a drive
 *  that is not connected, or a video folder nobody ever chose, stays what it is in the file. */
async function changesOf(next: Partial<StudioConfig>, cur: StudioConfig): Promise<SavedConfig> {
  const out: SavedConfig = {};
  const folder = (v: unknown, now: string): string | undefined => (typeof v === 'string' && !samePath(typed(v), now) ? typed(v) : undefined);
  const game = folder(next.gameDir, cur.gameDir), meant = game && (await gameNear(game) ?? game);
  if (meant !== undefined && !samePath(meant, cur.gameDir)) out.gameDir = meant;
  const video = folder(next.outputDir, cur.outputDir);
  if (video !== undefined) out.outputDir = video;
  const downloads = folder(next.downloadDir, cur.downloadDir);
  if (downloads !== undefined) out.downloadDir = downloads;
  if (Array.isArray(next.demoDirs)) {
    const dirs = next.demoDirs.filter((d) => typeof d === 'string').map(typed).filter(Boolean);
    if (dirs.length !== cur.demoDirs.length || dirs.some((d, i) => d !== cur.demoDirs[i])) out.demoDirs = dirs;
  }
  if (typeof next.fetchServerFiles === 'boolean' && next.fetchServerFiles !== cur.fetchServerFiles) out.fetchServerFiles = next.fetchServerFiles;
  return out;
}

/** Checks a change; throws ApiError(400) with a message for the Settings dialog. */
async function checkChange(c: SavedConfig, cur: StudioConfig): Promise<void> {
  const changed: [string, string][] = (c.demoDirs ?? []).filter((d) => !cur.demoDirs.some((x) => samePath(x, d))).map((d) => ['demo folder', d]);
  if (c.gameDir !== undefined) changed.push(['game folder', c.gameDir]);
  if (c.downloadDir !== undefined) changed.push(['download folder', c.downloadDir]);
  if (c.outputDir !== undefined) changed.push(['video folder', c.outputDir]);
  // checked first: looking at \\server\share makes Windows contact that computer
  for (const [what, p] of changed) if (p && isNetworkPath(p)) throw new ApiError(400, `The ${what} ${p} is on another computer. Use a folder on this PC or a mapped drive letter.`);
  for (const [what, p] of changed) {
    if (!path.isAbsolute(p)) throw new ApiError(400, `The ${what} ${p ? `"${p}" ` : ''}must be a full path, for example ${EXAMPLE[what]}`);
  }
  if (c.gameDir !== undefined && !(await isGameDir(c.gameDir))) throw new ApiError(400, await whyNoGame(c.gameDir));
}

/** Why a folder that was picked is not the game's. */
async function whyNoGame(dir: string): Promise<string> {
  if (await isLaterGame(dir)) return `This is a later Counter-Strike (Source, Global Offensive or 2), not 1.6: ${dir}.`;
  if (await isDir(path.join(dir, 'cstrike'))) return `The "cstrike" in this folder has no maps and no models in it: ${dir}.`;
  return `There is no "cstrike" in this folder: ${dir}.`;
}
const EXAMPLE: Record<string, string> = {
  'game folder': 'C:\\Program Files (x86)\\Steam\\steamapps\\common\\Half-Life',
  'video folder': 'C:\\Users\\you\\Videos',
  'download folder': 'C:\\Users\\you\\Downloads',
  'demo folder': 'D:\\demos',
};

const HELD_ERROR = 'Another program is using the settings file. Try again in a moment.';

/** One after the other: each builds on what the one before has written. */
let saving: Promise<unknown> = Promise.resolve();
export function saveConfig(next: Partial<StudioConfig>): Promise<StudioConfig> {
  const mine = saving.then(() => save(next));
  saving = mine.catch(() => {});
  return mine;
}

async function save(next: Partial<StudioConfig>): Promise<StudioConfig> {
  await loadConfig();
  if (!configCache) await readConfig(HELD_WAIT_MS);
  // the file as it is now: another window may have changed it
  const r = configCache && await readSettings(HELD_WAIT_MS);
  if (!r) throw new ApiError(503, HELD_ERROR);
  let cur = configCache!;
  if (r.there && JSON.stringify(r.saved) !== JSON.stringify(configSaved)) {
    configSaved = r.saved;
    cur = await inUse(configSaved);
  }
  const changes = await changesOf(next, cur);
  await checkChange(changes, cur);
  const saved: SavedConfig = { ...configSaved, ...changes };
  // written first: what the program uses and what it finds at the next start are the same
  if (!r.there || Object.keys(changes).length) {
    try { await writeJsonFile(CONFIG_FILE, saved); } catch (err) {
      throw new ApiError(500, heldByAnother(err) ? HELD_ERROR : plainFileError(err, 'the program\'s data folder'));
    }
  }
  configSaved = saved;
  return useConfig({ ...cur, ...changes });
}

/** Looks for the game once more: it may have been installed since the program was started, or the drive with it
 *  connected. */
async function lookForGame(quick: boolean): Promise<StudioConfig> {
  const cfg = await loadConfig();
  if (!configCache || await isGameDir(cfg.gameDir)) return cfg;
  await detectGameDir(quick ? 'quick' : 'everywhere');
  const { gameDir } = await inUse(configSaved);
  return configCache = { ...configCache, gameDir };
}

/** Nobody has worked with the program on this PC yet: there are no settings, no edits, and no log of an earlier
 *  start (electron/main.ts says so in KZDS_STARTED_BEFORE). */
async function isFirstStart(): Promise<boolean> {
  const none = (p: string) => fsp.stat(p).then(() => false, (err: NodeJS.ErrnoException) => err.code === 'ENOENT');
  return !process.env.KZDS_STARTED_BEFORE && !stopgap && !configNote && await none(CONFIG_FILE) && await none(EDITS_DIR);
}

/** What /api/config answers: the settings and what the Settings dialog says about them. */
async function configAnswer(cfg: StudioConfig): Promise<StudioConfig & { gameFound: boolean; firstStart: boolean; missingDemoDirs: string[]; missingGameDir?: string; unread?: true; note?: string }> {
  // a drive that is not connected can take Windows long to answer for: that is "not there" too
  const soon = (d: string) => Promise.race([isDir(d), new Promise<boolean>((r) => { setTimeout(() => r(false), 1_500).unref(); })]);
  const there = await Promise.all(cfg.demoDirs.map(soon));
  const chosen = process.env.CS16_DIR ? undefined : configSaved.gameDir, gameFound = await isGameDir(cfg.gameDir);
  return {
    ...cfg,
    // false when no Counter-Strike 1.6 was found (gameDir is then only a guess, or what was chosen once)
    gameFound,
    firstStart: await isFirstStart(),
    missingDemoDirs: cfg.demoDirs.filter((_, i) => !there[i]),
    ...(chosen && !(gameFound && samePath(chosen, cfg.gameDir)) ? { missingGameDir: chosen } : {}),
    ...(stopgap ? { unread: true as const } : {}),
    ...(configNote ? { note: configNote } : {}),
  };
}

/** Relative game path -> absolute file, searching cstrike, cstrike_downloads, valve, valve_downloads,
 *  then the program's own folder of fetched server files (server/content.ts). */
export async function resolveGameFile(rel: string): Promise<string | null> {
  const clean = rel.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!clean || clean.split('/').some((p) => p === '..' || p.includes(':'))) return null;
  const cfg = await loadConfig();
  for (const dir of SEARCH_DIRS) {
    const full = path.join(cfg.gameDir, dir, clean);
    try {
      const st = await fsp.stat(full);
      if (st.isFile()) return full;
    } catch { /* try next */ }
  }
  return contentFile(clean);
}

export interface DemoEntry { name: string; path: string; size: number; mtime: number; map: string }

/** Demos in cstrike, the download folder and the extra demo folders, plus earlier downloads that are
 *  still on disk in a former download folder. Newest first. */
export async function listDemos(): Promise<DemoEntry[]> {
  const cfg = await loadConfig();
  // the video folder too: demo file exports are saved there
  const dirs = [path.join(cfg.gameDir, 'cstrike'), cfg.downloadDir, ...cfg.demoDirs, cfg.outputDir];
  const files: string[] = [];
  for (const dir of dirs) {
    let names: string[] = [];
    try { names = await fsp.readdir(dir); } catch { continue; }
    for (const n of names) if (n.toLowerCase().endsWith('.dem')) files.push(path.join(dir, n));
  }
  files.push(...await downloadedDemoFiles());
  const out: DemoEntry[] = [];
  const seen = new Set<string>();
  for (const full of files) {
    const key = path.normalize(full).toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const entry = await entryOf(full);
    if (entry) out.push(entry);
  }
  out.sort((a, b) => b.mtime - a.mtime);
  return out;
}

/** A file as an entry of the demo list; null when it is not there, or cannot be read. */
async function entryOf(full: string): Promise<DemoEntry | null> {
  try {
    const st = await fsp.stat(full);
    return st.isFile() ? { name: path.basename(full), path: full, size: st.size, mtime: st.mtimeMs, map: await readDemoMap(full) } : null;
  } catch { return null; }
}

/** The demo the page asks for: one of the list, by its path or its name, or one that was opened from Explorer. */
async function findDemo(p: string): Promise<DemoEntry | null> {
  const hit = (await listDemos()).find((d) => d.path === p || d.name === p || (path.isAbsolute(p) && samePath(d.path, p)));
  if (hit) return hit;
  const own = await openedFile(p);
  return own ? entryOf(own) : null;
}

function sendJson(res: ServerResponse, code: number, body: unknown) {
  res.statusCode = code;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

const FILE_TYPES: Record<string, string> = {
  '.ico': 'image/x-icon', '.ttf': 'font/ttf', '.wav': 'audio/wav', '.txt': 'text/plain; charset=iso-8859-1',
  '.res': 'text/plain; charset=iso-8859-1', '.bmp': 'image/bmp', '.tga': 'image/x-tga',
};

async function sendFile(res: ServerResponse, file: string, cache: boolean) {
  const st = await fsp.stat(file);
  res.statusCode = 200;
  res.setHeader('Content-Type', FILE_TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream');
  res.setHeader('Content-Length', String(st.size));
  // the player's .cfg files change when they play, fetched files can be fetched anew; game data does not change
  res.setHeader('Cache-Control', cache && !/\.cfg$/i.test(file) ? 'max-age=3600' : 'no-store');
  // pipeline closes the file also when the page stops reading (demo load cancelled, page closed)
  await pipeline(createReadStream(file), res);
}

/** The object a page sent. JSON only: another site cannot send that without a CORS preflight, which is never
 *  allowed. */
async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  if (!/^application\/json\b/i.test(req.headers['content-type'] ?? '')) throw new ApiError(415, 'The body must be JSON (Content-Type: application/json)');
  let body: unknown;
  try { body = JSON.parse((await readBody(req, 64 * 1024)).toString('utf8') || '{}'); } catch (err) {
    throw err instanceof ApiError ? err : new ApiError(400, 'Body must be JSON');
  }
  if (!body || typeof body !== 'object') throw new ApiError(400, 'Body must be JSON');
  return body as Record<string, unknown>;
}

async function readBody(req: IncomingMessage, limit: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let n = 0;
  for await (const c of req) {
    n += (c as Buffer).length;
    if (n > limit) throw new ApiError(413, `Body larger than ${limit} bytes`);
    chunks.push(c as Buffer);
  }
  return Buffer.concat(chunks);
}

/** Extra route handlers registered by other server modules (export, open folder, ...). */
export type RouteHandler = (req: IncomingMessage, res: ServerResponse, url: URL) => Promise<boolean>;
const extraRoutes: RouteHandler[] = [];
export function addRoutes(h: RouteHandler) { extraRoutes.push(h); }

// ------------------------------------------------------------------ app windows

/** Open app pages (by id from /api/hello). server/main.ts sets onChange to quit when none are left. */
export const pageEvents: { onChange: ((open: number) => void) | null } = { onChange: null };
const openPages = new Set<string>();

// ------------------------------------------------------------------ request checks

const LOCAL_HOST = /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i;

/** Page origins other than the server's own address that may use the API (the installed program
 *  shows its page at a fixed address and forwards the requests here). */
const pageOrigins = new Set<string>();
export function allowPageOrigin(origin: string): void { pageOrigins.add(origin.toLowerCase()); }

/** Only the app's own pages may use the API: no other web site, no other local port, no sandboxed
 *  or file:// page (Origin "null"), no DNS rebinding. Requests without Origin and Sec-Fetch-Site
 *  come from programs on this PC (tests, tools), not from a browser page. */
function allowed(req: IncomingMessage): boolean {
  const host = (req.headers.host ?? '').toLowerCase();
  if (!LOCAL_HOST.test(host)) return false;
  // sent by current browsers on every request: "same-origin" from the app's pages, "none" when
  // the address is typed in; another site or port gives "cross-site" / "same-site"
  const site = req.headers['sec-fetch-site'];
  if (site !== undefined && site !== 'same-origin' && site !== 'none') return false;
  const origin = req.headers.origin?.toLowerCase();
  if (origin !== undefined && origin !== `http://${host}` && !pageOrigins.has(origin)) return false;
  return true;
}

export async function handleApi(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
  const url = new URL(req.url ?? '/', 'http://localhost');
  if (!url.pathname.startsWith('/api/')) return false;
  if (!allowed(req)) { sendJson(res, 403, { error: `${APP_NAME} only answers its own pages` }); return true; }
  try {
    for (const h of extraRoutes) if (await h(req, res, url)) return true;
    if (url.pathname.startsWith('/api/sites')) { await loadConfig(); if (await siteRoutes(req, res, url)) return true; }
    if (await handleExportRoutes(req, res, url, async () => (await loadConfig()).outputDir)) return true;
    if (await editsRoutes(req, res, url)) return true;
    if (await shareRoutes(req, res, url)) return true;
    if (await contentRoutes(req, res, url, {
      find: resolveGameFile,
      fetchAllowed: async () => (await loadConfig()).fetchServerFiles,
    })) return true;
    switch (url.pathname) {
      case '/api/file': {
        const rel = url.searchParams.get('path') ?? '';
        const file = await resolveGameFile(rel);
        if (!file && url.searchParams.get('optional') === '1') {
          // a file that is often missing (the player's .cfg files): 204 without a body, so the
          // browser logs no failed request
          res.statusCode = 204;
          res.setHeader('Cache-Control', 'no-store');
          res.end();
          return true;
        }
        if (!file) { sendJson(res, 404, { error: 'not found', path: rel }); return true; }
        await sendFile(res, file, !isFetched(file));
        return true;
      }
      case '/api/game': {
        // looks for the game once more: in the folder a person picked, or everywhere
        if (req.method !== 'POST') { sendJson(res, 405, { error: '/api/game takes POST' }); return true; }
        const { dir, quick } = await readJson(req), picked = typeof dir === 'string' ? typed(dir) : '';
        // (also when it is the folder that is in use already, which nothing is saved for)
        if (path.isAbsolute(picked) && !isNetworkPath(picked) && !(await gameNear(picked))) throw new ApiError(400, await whyNoGame(picked));
        sendJson(res, 200, await configAnswer(picked ? await saveConfig({ gameDir: picked }) : await lookForGame(quick === true)));
        return true;
      }
      case '/api/demos':
        sendJson(res, 200, await listDemos());
        return true;
      case '/api/demo': {
        const hit = await findDemo(url.searchParams.get('path') ?? '');
        if (!hit) { sendJson(res, 404, { error: 'demo not found' }); return true; }
        await sendFile(res, hit.path, false);
        return true;
      }
      case '/api/demo/entry': {
        // the line of the demo list for one demo, also when it was opened from Explorer; 204 when it is not there
        const hit = await findDemo(url.searchParams.get('path') ?? '');
        if (hit) sendJson(res, 200, hit); else { res.statusCode = 204; res.setHeader('Cache-Control', 'no-store'); res.end(); }
        return true;
      }
      case '/api/demo/sidecar': {
        // "<name>.studio.json" next to such a demo (a demo file export from this program): its
        // JSON, or 204 when there is none. (The demo and the file may be a stranger's.)
        const hit = await findDemo(url.searchParams.get('path') ?? '');
        if (!hit) { sendJson(res, 404, { error: 'demo not found' }); return true; }
        const file = hit.path.replace(/\.dem$/i, '') + '.studio.json';
        let text: string | null = null, large = false;
        try {
          large = (await fsp.stat(file)).size > SIDECAR_BYTES;
          if (!large) text = await fsp.readFile(file, 'utf8');
        } catch { /* none */ }
        if (large) { sendJson(res, 422, { error: 'the sidecar file is too large' }); return true; }
        if (text === null) { res.statusCode = 204; res.setHeader('Cache-Control', 'no-store'); res.end(); return true; }
        try { sendJson(res, 200, JSON.parse(text)); } catch { sendJson(res, 422, { error: 'the sidecar file is not valid JSON' }); }
        return true;
      }
      case '/api/config': {
        let cfg: StudioConfig;
        if (req.method === 'PUT') {
          cfg = await saveConfig(await readJson(req) as Partial<StudioConfig>);
        } else if (req.method === 'GET' || req.method === 'HEAD') {
          cfg = await loadConfig();
        } else {
          sendJson(res, 405, { error: '/api/config takes GET or PUT' });
          return true;
        }
        sendJson(res, 200, await configAnswer(cfg));
        return true;
      }
      case '/api/hello':
      case '/api/bye': {
        const id = (url.searchParams.get('id') ?? '').slice(0, 64);
        if (id) {
          if (url.pathname === '/api/hello') openPages.add(id); else openPages.delete(id);
          pageEvents.onChange?.(openPages.size);
        }
        res.statusCode = 204;
        res.end();
        return true;
      }
    }
    sendJson(res, 404, { error: 'unknown endpoint ' + url.pathname });
    return true;
  } catch (err) {
    const status = err instanceof ApiError ? err.status : 500;
    if (!res.headersSent) sendJson(res, status, { error: String((err as Error)?.message ?? err) });
    else res.end();
    return true;
  }
}

/** Connect-style middleware for the Vite dev server. */
export function apiMiddleware() {
  return (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    handleApi(req, res).then((handled) => { if (!handled) next(); }, () => next());
  };
}
