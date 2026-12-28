// The web sites with demos: the ones the program comes with, the ones the person added
// (<data>/demo-sites.json), and the lists of their demos. A site is asked only when the person does
// something: opens its tab, adds it, presses Refresh, downloads a demo.
//
// The program knows the table of matches of kill-zone.net (killzone.ts). On any other site it looks for
// links to demos (page.ts), so a site can be added by its address alone.
import dns from 'node:dns';
import net from 'node:net';
import path from 'node:path';
import { domainToUnicode } from 'node:url';
import type { DemoSite } from '../../src/contract/sites.ts';
import { isPublicAddress, mayAsk } from '../address.ts';
import { EntryFile, PlainError } from '../files.ts';
import { DATA_DIR } from '../paths.ts';
import { parseMatchTable } from './killzone.ts';
import { demoAt, readDemoPage } from './page.ts';
import { type Answer, ask, connectionError, patience, refusal } from './web.ts';

/** `local`: a site in the person's own network. */
export interface Site extends DemoSite { local: boolean }

/** A demo as its site lists it. */
export interface Listed {
  id: string;
  name: string;
  map: string;
  date: string;
  size: number;
  /** The link to the file, and the page that has the link. */
  url: string;
  page: string;
  match?: { id: number; scoreA: number; scoreB: number; server: string };
}

/** (The ids are in the list of downloaded demos of older versions: "nyc/69".) */
export const BUILT_IN: Site[] = [
  { id: 'nyc', name: 'kill-zone.net', url: 'https://nyc.kill-zone.net/stats/', matches: true, local: false },
  { id: 'the10man.net', name: 'the10man.net', url: 'https://the10man.net/demos/', matches: false, local: false },
];
/** Demos whose own address was typed in. They belong to no site. */
export const LINK = 'link';

/** An added site by its id, or a built-in one that the person removed. */
interface Saved { url?: string; matches?: boolean; local?: boolean; removed?: boolean }
const saved = new EntryFile<Saved>(path.join(DATA_DIR, 'demo-sites.json'));

/** A list stays as it is for so long, unless the person presses Refresh. */
const FRESH_MS = 60_000;
const MAX_PAGE_BYTES = 4 * 1024 * 1024;
const MAX_LISTED = 20_000;

/** Test runs of the installed program: no site is asked, lists are empty and downloads fail. */
export function siteOff(): boolean { return process.env.KZDS_KZ_OFFLINE === '1'; }

// ------------------------------------------------------------------ which sites there are

const withoutWww = (host: string): string => host.replace(/^www\./i, '');
const nameOf = (u: URL): string => withoutWww(domainToUnicode(u.hostname) || u.hostname) + (u.port ? `:${u.port}` : '');
const idOf = (u: URL): string => withoutWww(u.host) + u.pathname + u.search;

/** What the tabs of two lists of one host say: "nasgamers.com/pug-demos" and "nasgamers.com/dm-demos". */
function tellApart(sites: Site[]): Site[] {
  const parts = sites.map((s) => new URL(s.url).pathname.split('/').filter(Boolean));
  return sites.map((s, i) => {
    const same = parts.filter((_, j) => sites[j].name === s.name);
    if (same.length < 2) return s;
    const at = parts[i].findIndex((p, k) => same.some((o) => o[k] !== p));
    let part = parts[i][at] ?? '';
    try { part = decodeURIComponent(part); } catch { /* as it is */ }
    return part ? { ...s, name: `${s.name}/${part.length > 24 ? `${part.slice(0, 22)}...` : part}` } : s;
  });
}

/** Every site in the order of the tabs. */
export async function allSites(): Promise<Site[]> {
  const entries = await saved.entries();
  const out = BUILT_IN.filter((s) => !entries[s.id]?.removed);
  for (const [id, e] of Object.entries(entries)) {
    const url = typeof e?.url === 'string' ? mayAsk(e.url, e.local === true) : null;
    if (url instanceof URL) out.push({ id, name: nameOf(url), url: url.href, matches: e.matches === true, local: e.local === true });
  }
  return tellApart(out);
}

async function siteById(id: string): Promise<Site> {
  const site = (await allSites()).find((s) => s.id === id);
  if (!site) throw new PlainError('This site is not in the list any more.');
  return site;
}

export async function removeSite(id: string): Promise<void> {
  await saved.change((all) => {
    if (BUILT_IN.some((s) => s.id === id)) all[id] = { removed: true }; else delete all[id];
    return true;
  });
  shelves.delete(id);
}

// ------------------------------------------------------------------ reading a page

/** What a file that is no page begins with: demos, zip and other packed files. */
const FILE_START = /^(?:HLDEMO|HL2DEMO|PBDEMS2|PK\x03\x04|\x1f\x8b|Rar!|7z\xbc\xaf|BZh)/;

/** The page as text; null when it is a file. Older sites write in the letters of their country. */
async function textOf(a: Answer): Promise<string | null> {
  const chunks: Buffer[] = [];
  let bytes = 0, start = '';
  for await (const c of a.body as AsyncIterable<Buffer>) {
    chunks.push(c);
    bytes += c.length;
    if (start.length < 8) {
      start = Buffer.concat(chunks).toString('latin1', 0, 8);
      if (FILE_START.test(start)) return null;
    }
    if (bytes > MAX_PAGE_BYTES) break;
  }
  const all = Buffer.concat(chunks);
  const said = /charset\s*=\s*["']?([\w-]+)/i;
  const charset = said.exec(String(a.headers['content-type'] ?? ''))?.[1] ?? said.exec(all.toString('latin1', 0, 2048))?.[1];
  try { return new TextDecoder(charset ?? 'utf-8', { fatal: !charset }).decode(all); } catch { return all.toString(charset ? 'utf8' : 'latin1'); }
}

/** Asks for a page. `html` is null when the address is that of a file. */
async function askPage(address: string, site: { name: string; local: boolean }, stop?: AbortSignal, waitMs = patience.page): Promise<{ url: string; html: string | null }> {
  const timeout = AbortSignal.timeout(waitMs);
  try {
    const a = await ask(address, { signal: stop ? AbortSignal.any([timeout, stop]) : timeout, local: site.local });
    if (a.status !== 200) { a.body.destroy(); throw new PlainError(refusal(a.status, site.name, `${site.name} has no page at this address.`)); }
    return { url: a.url.href, html: await textOf(a) };
  } catch (err) {
    if (err instanceof PlainError) throw err;
    if (timeout.aborted) throw new PlainError(`${site.name} did not answer. Check your internet connection and try again.`);
    throw new PlainError(connectionError(err, site.name) ?? `Reading the list of ${site.name} failed (${String((err as Error)?.message ?? err).replace(/[.\s]+$/, '')}).`);
  }
}

interface List { matches: boolean; demos: Listed[]; files: boolean; next: string | null; near: string[] }

export function readList(html: string, address: string): List {
  const matches = parseMatchTable(html, address);
  if (matches.length) {
    return {
      matches: true, files: true, next: null, near: [],
      demos: matches.map((m) => ({
        id: String(m.id), name: `match #${m.id}`, map: m.map, date: m.date, size: 0, url: m.demoUrl, page: m.pageUrl,
        match: { id: m.id, scoreA: m.scoreA, scoreB: m.scoreB, server: m.server },
      })),
    };
  }
  const p = readDemoPage(html, address);
  return { ...p, matches: false, demos: p.demos.map((d) => ({ ...d, id: d.url, page: address })) };
}

// ------------------------------------------------------------------ the lists

/** What was read of a site's list so far. */
interface Shelf { at: number; demos: Map<string, Listed>; next: string | null; pages: Set<string> }
const shelves = new Map<string, Shelf>();
/** One request after the other for each site. */
const turns = new Map<string, Promise<unknown>>();
function inTurn<R>(id: string, work: () => Promise<R>): Promise<R> {
  const mine = (turns.get(id) ?? Promise.resolve()).then(work);
  turns.set(id, mine.catch(() => {}));
  return mine;
}

function shelve(shelf: Shelf, page: { url: string; list: List }): void {
  const before = shelf.demos.size;
  shelf.pages.add(page.url);
  for (const d of page.list.demos) if (!shelf.demos.has(d.id) && shelf.demos.size < MAX_LISTED) shelf.demos.set(d.id, d);
  const { next } = page.list;
  // (a page that brings nothing new, or leads back, is the last one)
  shelf.next = next && shelf.demos.size > before && !shelf.pages.has(next) ? next : null;
}

/** The demos of a site as far as they were read. `more`: read one more page of the list. */
export async function listDemos(id: string, o: { refresh?: boolean; more?: boolean; stop?: AbortSignal } = {}): Promise<{ site: Site; demos: Listed[]; more: boolean }> {
  const site = await siteById(id);
  if (siteOff()) return { site, demos: [], more: false };
  return inTurn(id, async () => {
    let shelf = shelves.get(id);
    if (o.more && shelf?.next) {
      const at = shelf.next;
      const page = await askPage(at, site, o.stop);
      shelf.pages.add(at);
      if (page.html === null) shelf.next = null; else shelve(shelf, { url: page.url, list: readList(page.html, page.url) });
    } else if (!shelf || o.refresh || (!o.more && Date.now() - shelf.at > FRESH_MS)) {
      const page = await askPage(site.url, site, o.stop);
      if (page.html === null) throw new PlainError(`${site.name} sent a file instead of a page.`);
      const list = readList(page.html, page.url), before = o.refresh ? undefined : shelf;
      shelf = { at: Date.now(), demos: new Map(), next: null, pages: new Set([site.url]) };
      shelve(shelf, { url: page.url, list });
      // new demos come first: when the first page reaches those that were read before, the rest is still right
      if (before && list.next && list.demos.some((d) => before.demos.has(d.id))) {
        for (const [k, d] of before.demos) if (!shelf.demos.has(k)) shelf.demos.set(k, d);
        shelf = { ...before, at: shelf.at, demos: shelf.demos };
      }
      shelves.set(id, shelf);
    }
    return { site, demos: [...shelf.demos.values()], more: !!shelf.next };
  });
}

/** A demo that a site lists, to download it. */
export async function findDemo(id: string, demo: string, stop: AbortSignal): Promise<{ demo: Listed; name: string; local: boolean }> {
  if (id !== LINK && !shelves.has(id)) await listDemos(id, { stop });
  const hit = shelves.get(id)?.demos.get(demo);
  if (id === LINK && hit) { const u = new URL(hit.url); return { demo: hit, name: nameOf(u), local: await isLocal(u.hostname) }; }
  const site = await siteById(id);
  if (!hit) throw new PlainError(`${site.name} does not list this demo any more. Press Refresh.`);
  return { demo: hit, name: site.name, local: site.local };
}

// ------------------------------------------------------------------ adding a site

/** Whether a host is this PC or one of the local network. */
async function isLocal(hostname: string): Promise<boolean> {
  const host = hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(host)) return !isPublicAddress(host);
  const found = await dns.promises.lookup(host, { all: true }).catch(() => []);
  return found.some((a) => !isPublicAddress(a.address));
}

/** What was typed as addresses to try: without "https://" the site may still be one without it. */
function typedAddresses(typed: string): URL[] {
  const text = typed.trim();
  const whole = /^[a-z][a-z0-9+.-]*:\/\//i.test(text);
  const found = (whole ? [text] : [`https://${text}`, `http://${text}`]).map((a) => mayAsk(a, true));
  const url = found[0];
  // (one word is a search, or the "C:" of a folder; a PC of the local network needs its "http://")
  const oneWord = !whole && url instanceof URL && !url.port && !/\.|^localhost$/i.test(url.hostname);
  if (!text || typeof url === 'string' || oneWord) throw new PlainError(`"${text.slice(0, 100)}" is not the address of a web site. One looks like this: the10man.net`);
  for (const u of found) if (u instanceof URL) u.hash = '';
  return found.filter((u): u is URL => u instanceof URL);
}

/** What lookAt has found, until it is added. */
const lookedAt = new Map<string, { entry: Saved; shelf: Shelf }>();

/** Looks for a list of demos at an address. Nothing is added yet (addSite), so the person can still change
 *  their mind. When it is the address of a demo itself, the answer is that demo. */
export async function lookAt(typed: string): Promise<{ site: DemoSite } | { demo: Listed }> {
  const tries = typedAddresses(typed), first = tries[0];
  const builtIn = (u: URL): Site | undefined => BUILT_IN.find((s) => {
    const own = new URL(s.url), [a, b] = [withoutWww(own.host), withoutWww(u.host)];
    return (a === b || (b.includes('.') && a.endsWith(`.${b}`))) && (u.pathname === '/' || `${u.pathname}/`.replace('//', '/') === own.pathname);
  });
  const mine = builtIn(first);
  if (mine) return { site: mine };
  if (siteOff()) throw new PlainError('Test run: no site is asked.');

  const where = { name: nameOf(first), local: await isLocal(first.hostname) };
  let page: { url: string; html: string | null };
  // (a firewall can swallow what is asked of the "https" that a site does not have)
  try { page = await askPage(first.href, where, undefined, tries[1] ? Math.min(8_000, patience.page) : patience.page); } catch (err) {
    if (!tries[1]) throw err;
    page = await askPage(tries[1].href, where).catch(() => { throw err; });
  }
  if (page.html === null) return { demo: shelveLink(page.url) };

  let found = { url: page.url, list: readList(page.html, page.url) };
  // not the page with the demos: one that it links to may be
  if (!found.list.files) {
    for (const address of found.list.near) {
      const near = await askPage(address, where).catch(() => null);
      if (!near?.html) continue;
      const list = readList(near.html, near.url);
      if (list.files || (list.demos.length && !found.list.demos.length)) found = { url: near.url, list };
      if (list.files) break;
    }
  }
  if (!found.list.demos.length) throw new PlainError(`No demos were found on ${where.name}. Try the address of the page that has the links to the demos.`);
  const url = new URL(found.url), own = builtIn(url);
  if (own) return { site: own };
  const id = idOf(url), shelf: Shelf = { at: Date.now(), demos: new Map(), next: null, pages: new Set([found.url]) };
  shelve(shelf, found);
  lookedAt.set(id, { entry: { url: url.href, matches: found.list.matches, local: where.local }, shelf });
  return { site: { id, name: nameOf(url), url: url.href, matches: found.list.matches } };
}

/** Adds a site that lookAt has found. (A built-in one that was removed comes back.) */
export async function addSite(id: string): Promise<void> {
  const found = lookedAt.get(id), own = BUILT_IN.some((s) => s.id === id);
  if (!found && !own) throw new PlainError('Look at the site first.');
  await saved.change((all) => { if (own) delete all[id]; else all[id] = found!.entry; return true; });
  if (found) shelves.set(id, found.shelf);
  lookedAt.delete(id);
}

/** A demo by its own address. */
function shelveLink(address: string): Listed {
  const url = new URL(address), said = demoAt(url);
  const demo: Listed = { ...said, name: said.name || nameOf(url), id: url.href, page: url.href };
  const shelf = shelves.get(LINK) ?? { at: 0, demos: new Map<string, Listed>(), next: null, pages: new Set<string>() };
  shelves.set(LINK, shelf);
  shelf.demos.set(demo.id, demo);
  return demo;
}
