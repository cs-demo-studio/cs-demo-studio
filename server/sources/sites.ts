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
import type { DemoSite, SitePages } from '../../src/contract/sites.ts';
import { isPublicAddress, mayAsk } from '../address.ts';
import { EntryFile, pause, PlainError } from '../files.ts';
import { DATA_DIR } from '../paths.ts';
import { parseMatchTable } from './killzone.ts';
import { isPassing } from './links.ts';
import { demoAt, type MaybeNext, type OtherPage, readDemoPage, type ReadOptions } from './page.ts';
import { type Answer, ask, BY_HAND, connectionError, patience, refusal } from './web.ts';

export interface Site extends DemoSite {
  /** The host of a site in the person's own network, else ''. */
  local: string;
  paging?: string;
}

/** A demo as its site lists it. */
export interface Listed {
  id: string;
  name: string;
  /** The name is the one of the file. */
  file: boolean;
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
  { id: 'nyc', name: 'kill-zone.net', url: 'https://nyc.kill-zone.net/stats/', matches: true, local: '' },
  { id: 'the10man.net', name: 'the10man.net', url: 'https://the10man.net/demos/', matches: false, local: '' },
];
/** Demos whose own address was typed in. They belong to no site. */
export const LINK = 'link';

/** An added site by its id, or a built-in one that the person removed. `paging`: the question of its addresses that the person
 *  has called the one for the next page. */
interface Saved { url?: string; matches?: boolean; local?: boolean; removed?: boolean; paging?: string }
const saved = new EntryFile<Saved>(path.join(DATA_DIR, 'demo-sites.json'));

/** A list stays as it is for so long, unless the person presses Refresh. */
const FRESH_MS = 60_000;
const MAX_PAGE_BYTES = 4 * 1024 * 1024;
const MAX_LISTED = 20_000;
/** Pages in a row without a new demo, after which a list is over. */
const EMPTY_PAGES = 3;

/** Test runs of the installed program: no site is asked, lists are empty and downloads fail. */
export function siteOff(): boolean { return process.env.KZDS_KZ_OFFLINE === '1'; }

// ------------------------------------------------------------------ which sites there are

const withoutWww = (host: string): string => host.replace(/^www\./i, '');
const nameOf = (u: URL): string => withoutWww(domainToUnicode(u.hostname) || u.hostname) + (u.port ? `:${u.port}` : '');
const idOf = (u: URL): string => withoutWww(u.host) + u.pathname + u.search;

/** What the tabs of two lists of one host say: "nasgamers.com/pug-demos" and "nasgamers.com/dm-demos". */
function tellApart(sites: Site[]): Site[] {
  const parts = sites.map((s) => { const u = new URL(s.url); return [...u.pathname.split('/'), ...u.search.slice(1).split('&')].filter(Boolean); });
  return sites.map((s, i) => {
    const same = parts.filter((_, j) => sites[j].name === s.name);
    if (same.length < 2) return s;
    const others = same.filter((o) => o !== parts[i]), at = parts[i].findIndex((p, k) => others.every((o) => o[k] !== p));
    let part = parts[i][at] ?? parts[i].find((p, k) => others.some((o) => o[k] !== p)) ?? '';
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
    if (url instanceof URL) out.push({ id, name: nameOf(url), url: url.href, matches: e.matches === true, local: e.local === true ? url.hostname : '', paging: typeof e.paging === 'string' ? e.paging : '' });
  }
  return tellApart(out);
}

/** Waits a moment while another program has the list of sites open, so no tab is missing at the start. */
export async function sitesRead(waitMs = 3_000): Promise<void> {
  for (const until = performance.now() + waitMs; ; await pause(200)) {
    await saved.entries();
    if (!saved.held || performance.now() >= until) return;
  }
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

interface Page {
  url: string;
  /** How long the answer says that it is. */
  size: number;
  /** null when the address is that of a file. */
  html: string | null;
  charset?: string;
}

/** The page as text; null when it is a file. Older sites write in the letters of their country. */
async function textOf(a: Answer): Promise<Omit<Page, 'url' | 'size'>> {
  const chunks: Buffer[] = [];
  let bytes = 0, start = '';
  for await (const c of a.body as AsyncIterable<Buffer>) {
    chunks.push(c);
    bytes += c.length;
    if (start.length < 8) {
      start = Buffer.concat(chunks).toString('latin1', 0, 8);
      if (FILE_START.test(start)) return { html: null };
    }
    if (bytes > MAX_PAGE_BYTES) break;
  }
  return decodePage(Buffer.concat(chunks).subarray(0, MAX_PAGE_BYTES), String(a.headers['content-type'] ?? ''));
}

/** The text of a page in the letters that it is written in. `type`: the Content-Type of the answer. */
export function decodePage(all: Buffer, type: string): { html: string; charset?: string } {
  const said = /charset\s*=\s*["']?([\w-]+)/i;
  const charset = said.exec(type)?.[1] ?? said.exec(all.toString('latin1', 0, 2048))?.[1];
  try { return { html: new TextDecoder(charset ?? 'utf-8', { fatal: !charset }).decode(all), charset }; } catch {
    return charset ? { html: all.toString('utf8') } : { html: all.toString('latin1'), charset: 'windows-1252' };
  }
}

/** The site was there, but had no page for the program. */
class Refused extends PlainError {}

/** Asks for a page. */
async function askPage(address: string, site: { name: string; local: string }, stop?: AbortSignal, waitMs = patience.page): Promise<Page> {
  const timeout = AbortSignal.timeout(waitMs);
  try {
    const a = await ask(address, { signal: stop ? AbortSignal.any([timeout, stop]) : timeout, local: site.local });
    if (a.status !== 200) { a.body.destroy(); throw new Refused(refusal(a.status, site.name, `${site.name} has no page at this address.`)); }
    return { url: a.url.href, size: Number(a.headers['content-length']) || 0, ...await textOf(a) };
  } catch (err) {
    if (err instanceof PlainError) throw err;
    if (timeout.aborted) throw new PlainError(`${site.name} did not answer. Check your internet connection and try again.`);
    throw new PlainError(connectionError(err, site.name) ?? `Reading the list of ${site.name} failed (${String((err as Error)?.message ?? err).replace(/[.\s]+$/, '')}).`);
  }
}

interface List { matches: boolean; demos: Listed[]; files: boolean; next: string | null; maybe: MaybeNext | null; number: number; pages: OtherPage[]; inside: string[]; about: boolean }

/** Questions by which a link is only good for a while: until when, and a signature. A link without them and without the
 *  number of a session is the same at every visit, and a demo is known by it. Anything else says which demo it is:
 *  "last.dem?v=1798331000", and "?hash=..." when nothing says until when it is good. */
const UNTIL = /^(?:x-[a-z]+-(?:expires|date|signature)|expires?|exp|e|ex|se|until|hdnts|policy|signature|sig|verify)$/i;
const SIGNED = /^(?:x-[a-z]+-[\w-]+|awsaccesskeyid|googleaccessid|ossaccesskeyid|key-pair-id|md5|hash|hmac|sp|sv|sr|st|is|hm)$/i;
// (the short ones are common names, so they need the length of a moment or of a signature)
const isUntil = (k: string, v: string): boolean => UNTIL.test(k) && (v.length >= 8 || /^x-/i.test(k));
/** What of a link's questions is only for a while. */
function passes(u: URL): (k: string, v: string) => boolean {
  const signed = [...u.searchParams].some(([k, v]) => isUntil(k, v));
  return (k, v) => isPassing(k, v) || (signed && (UNTIL.test(k) || SIGNED.test(k)));
}
function lastingLink(href: string): string {
  const u = new URL(href), gone = passes(u), all = [...u.searchParams], stay = all.filter(([k, v]) => !gone(k, v));
  if (stay.length === all.length && !/;jsessionid=/i.test(u.pathname)) return href;
  u.search = new URLSearchParams(stay).toString();
  u.pathname = u.pathname.replace(/;jsessionid=[^/]*/i, '');
  return u.href;
}

export function readList(html: string, address: string, o: ReadOptions = {}): List {
  const matches = parseMatchTable(html, address);
  if (matches.length) {
    return {
      matches: true, files: true, next: null, maybe: null, number: 1, pages: [], inside: [], about: true,
      demos: matches.map((m) => ({
        id: String(m.id), name: `match #${m.id}`, file: false, map: m.map, date: m.date, size: 0, url: m.demoUrl, page: m.pageUrl,
        match: { id: m.id, scoreA: m.scoreA, scoreB: m.scoreB, server: m.server },
      })),
    };
  }
  const p = readDemoPage(html, address, o), ids = p.demos.map((d) => lastingLink(d.url)), times = new Map<string, number>();
  for (const id of ids) times.set(id, (times.get(id) ?? 0) + 1);
  return { ...p, matches: false, demos: p.demos.map((d, i) => ({ ...d, id: times.get(ids[i]) === 1 ? ids[i] : d.url, page: address })) };
}

// ------------------------------------------------------------------ the lists

/** What was read of a site's list so far. */
interface Shelf {
  at: number;
  demos: Map<string, Listed>;
  next: string | null;
  /** A link that may lead to the next page: only the person can tell. */
  maybe: MaybeNext | null;
  /** The addresses that were read, the number of the last page, and how many brought nothing new in a row. */
  pages: Set<string>;
  number: number;
  empty: number;
  /** What the list had before it was read anew, until it is read to its end again: these demos can still be downloaded. */
  old?: Map<string, Listed>;
}
const newShelf = (address: string): Shelf => ({ at: Date.now(), demos: new Map(), next: null, maybe: null, pages: new Set([address]), number: 1, empty: 0 });
const shelves = new Map<string, Shelf>();
/** One request after the other for each site. */
const turns = new Map<string, Promise<unknown>>();
function inTurn<R>(id: string, work: () => Promise<R>): Promise<R> {
  const mine = (turns.get(id) ?? Promise.resolve()).then(work);
  turns.set(id, mine.catch(() => {}));
  return mine;
}

function shelve(shelf: Shelf, address: string, list: List): void {
  const before = shelf.demos.size;
  shelf.pages.add(address);
  shelf.number = list.number;
  for (const d of list.demos) if (!shelf.demos.has(d.id) && shelf.demos.size < MAX_LISTED) shelf.demos.set(d.id, d);
  // (a blog has pages without a demo in between; a list that leads back is over)
  shelf.empty = shelf.demos.size > before ? 0 : shelf.empty + 1;
  shelf.next = list.next && !shelf.pages.has(list.next) && shelf.empty < EMPTY_PAGES ? list.next : null;
  shelf.maybe = !shelf.next && list.maybe && !shelf.pages.has(list.maybe.url) ? list.maybe : null;
  if (!shelf.next) shelf.old = undefined;
}

type Read = { site: Site; demos: Listed[]; more: boolean; maybe: MaybeNext | null };
/** Refresh was pressed and is not answered yet: who presses it again gets the same answer. */
const refreshing = new Map<string, Promise<Read>>();

/** The demos of a site as far as they were read. `more`: read one more page of the list. `trust`: the person says that the link
 *  that may be the next page is it. */
export async function listDemos(id: string, o: { refresh?: boolean; more?: boolean; trust?: boolean; stop?: AbortSignal } = {}): Promise<Read> {
  const site = await siteById(id);
  if (siteOff()) return { site, demos: [], more: false, maybe: null };
  const shelf = shelves.get(id), maybe = shelf?.maybe;
  if (o.trust && shelf && maybe) {
    const had = shelf.demos.size;
    Object.assign(shelf, { next: maybe.url, maybe: null });
    const r = await read({ ...site, paging: maybe.key }, { more: true, stop: o.stop }).catch((err) => { Object.assign(shelf, { next: null, maybe }); throw err; });
    // One that brings no other demo was not the next page: the list ends here, and the answer is not kept.
    if (shelves.get(id) === shelf && shelf.demos.size === had) { Object.assign(shelf, { next: null, maybe: null }); return { ...r, site, more: false, maybe: null }; }
    await saved.change((all) => { if (all[id]) all[id] = { ...all[id], paging: maybe.key }; return !!all[id]; });
    return { ...r, site: { ...site, paging: maybe.key } };
  }
  if (!o.refresh) return read(site, o);
  let mine = refreshing.get(id);
  if (!mine) {
    mine = read(site, o);
    refreshing.set(id, mine);
    void mine.catch(() => {}).then(() => { refreshing.delete(id); });
  }
  return mine;
}

function read(site: Site, o: { refresh?: boolean; more?: boolean; stop?: AbortSignal }): Promise<Read> {
  const { id } = site;
  return inTurn(id, async () => {
    let shelf = shelves.get(id);
    if (o.more && shelf?.next) {
      const at = shelf.next, page = await askPage(at, site, o.stop);
      shelf.pages.add(at);
      if (page.html === null) shelf.next = null; else shelve(shelf, page.url, readList(page.html, page.url, { charset: page.charset, number: shelf.number + 1, trusted: site.paging }));
    } else if (!shelf || o.refresh || (!o.more && Date.now() - shelf.at > FRESH_MS)) {
      const page = await askPage(site.url, site, o.stop);
      if (page.html === null) throw new PlainError(`${site.name} sent a file instead of a page.`);
      const list = readList(page.html, page.url, { charset: page.charset, trusted: site.paging }), before = shelf;
      shelf = { ...newShelf(site.url), old: before?.demos };
      shelve(shelf, page.url, list);
      // Most lists have the new demos first. When the page goes over into what was read before, the rest is still
      // right, and only its end is read once more: a thread has its new demos there.
      // (not when its links are only good for a while)
      const signed = !!before && [...before.demos.values()].some((d) => [...new URL(d.url).searchParams].some(([k, v]) => isUntil(k, v)));
      const known = before && !signed && !o.refresh && list.next ? [...before.demos.keys()] : [], from = list.demos.findIndex((d) => d.id === known[0]);
      if (before && from >= 0 && list.demos.slice(from).every((d, i) => d.id === known[i])) {
        for (const [k, d] of before.demos) if (!shelf.demos.has(k)) shelf.demos.set(k, d);
        shelf = { ...before, at: shelf.at, demos: shelf.demos, ...(before.next ? {} : { next: [...before.pages].at(-1)!, number: before.number - 1, empty: 0 }) };
      }
      shelves.set(id, shelf);
    }
    return { site, demos: [...shelf.demos.values()], more: !!shelf.next, maybe: shelf.maybe };
  });
}

/** What the list says about a demo, when it was read already. */
export function listed(id: string, demo: string): Listed | undefined { const s = shelves.get(id); return s?.demos.get(demo) ?? s?.old?.get(demo); }

/** The hosts of demos by their own address that are in the person's network. */
const localLinks = new Map<string, string>();

/** A demo that a site lists, to download it. */
export async function findDemo(id: string, demo: string, stop: AbortSignal): Promise<{ demo: Listed; name: string; local: string }> {
  if (id !== LINK && !shelves.has(id)) await listDemos(id, { stop });
  const hit = listed(id, demo);
  if (id === LINK && hit) return { demo: hit, name: nameOf(new URL(hit.url)), local: localLinks.get(hit.id) ?? '' };
  const site = await siteById(id);
  if (!hit) throw new PlainError(`${site.name} does not list this demo any more. Press Refresh.`);
  return { demo: hit, name: site.name, local: site.local };
}

// ------------------------------------------------------------------ adding a site

/** Whether a host is this PC or one of the local network. (One with an address on the internet, too, is not.) */
export async function isLocal(hostname: string): Promise<boolean> {
  const host = hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(host)) return !isPublicAddress(host);
  if (/(?:^|\.)localhost$/i.test(host)) return true;
  const found = await dns.promises.lookup(host, { all: true }).catch(() => []);
  return found.length > 0 && found.every((a) => !isPublicAddress(a.address));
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

/** The addresses that pages have offered, each with the host of its site when that is in the person's network, else ''. The
 *  person picks one by its name, so it is not one that they know: it may not lead into their network. */
const offered = new Map<string, string>();
const isFront = (u: URL): boolean => /^\/(?:index\.\w+)?$/i.test(u.pathname) && !u.search;

/** "Add a site" looks at one address at a time, and at none once its window is closed. */
let looking: AbortController | null = null;
export function stopLooking(): void { looking?.abort(); looking = null; }

/** How good a page is as the list of a site: one that goes on is the whole list, not just the latest demos. */
const worth = (l: List): number => (l.demos.length + (l.next && l.demos.length ? 1_000 : 0)) * (l.files ? 10 : 1);

/** Looks for a list of demos at an address. Nothing is added yet (addSite), so the person can still change
 *  their mind. When it is the address of a demo itself, the answer is that demo. When the demos are on another page, the
 *  answer has the pages to pick from: the program opens none of them by itself. */
export async function lookAt(typed: string): Promise<{ site: DemoSite } | { demo: Listed } | { pages: SitePages }> {
  const tries = typedAddresses(typed), first = tries[0];
  const builtIn = (u: URL): Site | undefined => BUILT_IN.find((s) => {
    const own = new URL(s.url), [a, b] = [withoutWww(own.host), withoutWww(u.host)];
    return (a === b || (b.includes('.') && a.endsWith(`.${b}`))) && (u.pathname === '/' || `${u.pathname}/`.replace('//', '/') === own.pathname);
  });
  const mine = builtIn(first);
  if (mine) return { site: { id: mine.id, name: mine.name, url: mine.url, matches: mine.matches } };
  if (siteOff()) throw new PlainError('Test run: no site is asked.');
  stopLooking();
  const { signal } = looking = new AbortController();

  const by = offered.get(first.href), where = { name: nameOf(first), local: (by === undefined || by === first.hostname) && await isLocal(first.hostname) ? first.hostname : '' };
  let page: Page;
  // (a firewall can swallow what is asked of the "https" that a site does not have)
  try { page = await askPage(first.href, where, signal, tries[1] ? Math.min(8_000, patience.page) : patience.page); } catch (err) {
    if (!tries[1]) throw err;
    // (what a site answers says more than that it has no "https")
    page = await askPage(tries[1].href, where, signal).catch((second) => { throw second instanceof Refused && !(err instanceof Refused) ? second : err; });
  }
  if (page.html === null) return { demo: shelveLink(page.url, where.local, page.size) };

  let best = { url: page.url, list: readList(page.html, page.url, { charset: page.charset }) }, about = best.list.about;
  const pages = [...best.list.pages];
  // What a web browser shows inside the page, or goes on to from it, belongs to it: old sites are made of frames.
  for (const address of best.list.inside) {
    const near = await askPage(address, where, signal).catch(() => null);
    if (signal.aborted) throw new PlainError('Stopped.');
    if (!near?.html) continue;
    const list = readList(near.html, near.url, { charset: near.charset });
    about ||= list.about;
    pages.push(...list.pages);
    if (worth(list) > worth(best.list)) best = { url: near.url, list };
  }
  // The front page of a site often has only the latest demos, and one or two links that may be demos are no list: then a page
  // of demos, matches or files can have more.
  const n = best.list.demos.length, few = (!best.list.files && n < 3) || (n < 30 && (isFront(first) || isFront(new URL(best.url))));
  const others = [...new Map(pages.filter((p) => p.url !== best.url && typeof mayAsk(p.url, new URL(p.url).hostname === where.local) !== 'string').map((p) => [p.url, p])).values()].filter((p) => !n || (few && p.mark > 1)).sort((a, b) => b.mark - a.mark);
  if (!n && !others.length) {
    throw new PlainError(about ? `${where.name} has a page about demos, but the program finds none on it. Some sites draw their list with a script, which only a web browser can do. ${BY_HAND}`
      : `No demos were found on ${where.name}. Try the address of the page that has the links to the demos.`);
  }
  const site = n ? remember(best.url, best.list, where.local, builtIn) : null;
  if (site && !others.length) return { site };
  if (offered.size > 5_000) offered.clear();
  for (const p of others) offered.set(p.url, where.local);
  // (a list that goes on is more likely the whole one than a page of files)
  const pick = site && best.list.next && n >= 10 && others[0].mark < 3 ? -1 : 0;
  return { pages: { name: where.name, about: about && !n, demos: n, site, pages: others.map(({ name, url }) => ({ name, url })), pick } };
}

/** Keeps what was found until it is added. */
function remember(address: string, list: List, local: string, builtIn: (u: URL) => Site | undefined): DemoSite {
  const url = new URL(address), own = builtIn(url);
  if (own) { const { id, name, matches } = own; return { id, name, url: own.url, matches }; }
  const id = idOf(url), shelf = newShelf(address);
  shelve(shelf, address, list);
  lookedAt.set(id, { entry: { url: url.href, matches: list.matches, local: !!local && url.hostname === local }, shelf });
  return { id, name: nameOf(url), url: url.href, matches: list.matches };
}

/** Adds a site that lookAt has found. (A built-in one that was removed comes back.) */
export async function addSite(id: string): Promise<void> {
  const found = lookedAt.get(id), own = BUILT_IN.some((s) => s.id === id);
  if (!found && !own) throw new PlainError('Look at the site first.');
  await saved.change((all) => { if (own) delete all[id]; else all[id] = found!.entry; return true; });
  // (one that was there already has read more of its list)
  if (found && !shelves.has(id)) shelves.set(id, found.shelf);
  lookedAt.delete(id);
}

/** A demo by its own address. `local`: the host, when it is in the person's network. (With its size another demo that
 *  is put at the same address later is told from it.) */
function shelveLink(address: string, local: string, size: number): Listed {
  const url = new URL(address), said = demoAt(url);
  const demo: Listed = { ...said, name: said.name || nameOf(url), id: url.href, page: url.href, size };
  const shelf = shelves.get(LINK) ?? newShelf('');
  shelves.set(LINK, shelf);
  shelf.demos.set(demo.id, demo);
  if (local && url.hostname === local) localLinks.set(demo.id, local);
  return demo;
}
