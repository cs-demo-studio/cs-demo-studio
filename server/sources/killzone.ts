// The list of matches on the stats pages of kill-zone.net (https://nyc.kill-zone.net/stats/): it says the
// score and the server too. (Other sites are read by page.ts.)
import { mapsInText } from './facts.ts';
import { type El, plain, readDoc } from './html.ts';

export interface KzMatch {
  id: number;
  date: string;          // "2026-12-05 23:46" (site time)
  map: string;
  scoreA: number;        // team that started T
  scoreB: number;
  server: string;
  demoUrl: string;
  pageUrl: string;
}

const MATCH = /^\/stats\/match\/(\d{1,9})\/?$/;

/** The "Recent matches" table of a stats page; none on any other page. */
export function parseMatchTable(html: string, address: string): KzMatch[] {
  if (!html.includes('/stats/match/')) return [];
  const doc = readDoc(html, address), out: KzMatch[] = [], rows = new Map<El, El[]>(), done = new Set<El>();
  const rowOf = (el: El): El | null => { for (let e: El | null = el; e; e = e.up) if (e.tag === 'tr') return e; return null; };
  for (const { el: c } of doc.cells) { const row = rowOf(c); if (row) { const cells = rows.get(row); if (cells) cells.push(c); else rows.set(row, [c]); } }
  const links = doc.links.flatMap((link) => { try { const url = new URL(link.href, doc.base), row = rowOf(link.el); return row ? [{ link, url, row }] : []; } catch { return []; } });
  const demos = new Map<El, string>();
  for (const { url, row } of links) if (!demos.has(row) && /^\/stats\/match\/\d{1,9}\/demo\/\d+\/?$/.test(url.pathname)) demos.set(row, url.href);
  for (const { link, url, row } of links) {
    const id = MATCH.exec(url.pathname)?.[1], cells = rows.get(row)?.slice(0, 12).map((c) => plain(doc.text.slice(c.from, Math.min(c.to, c.from + 200)))) ?? [];
    if (!id || done.has(row) || cells.length < 4) continue;
    done.add(row);
    const at = cells.findIndex((c) => /^\d{1,3} ?[-:] ?\d{1,3}$/.test(c)), [a, b] = at < 0 ? [0, 0] : cells[at].split(/[-:]/).map(Number);
    out.push({
      id: Number(id),
      date: plain(doc.text.slice(link.el.from, Math.min(link.el.to, link.el.from + 100))),
      map: cells.find((c) => mapsInText(c)[0] === c.toLowerCase()) ?? cells[1],
      scoreA: a,
      scoreB: b,
      server: cells[at < 0 ? 3 : at + 1] ?? '',
      // (a match has its first demo at this address, also when the page does not link it)
      demoUrl: demos.get(row) ?? new URL(`/stats/match/${id}/demo/1`, url).href,
      pageUrl: new URL(url.pathname, url).href,
    });
  }
  return out;
}
