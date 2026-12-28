// The list of matches on the stats pages of kill-zone.net (https://nyc.kill-zone.net/stats/): it says the
// score and the server too. (Other sites are read by page.ts.)
import { decodeEntities } from './page.ts';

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

const textIn = (s: string): string => decodeEntities(s.replace(/<[^<>]*>/g, ' ')).replace(/\s+/g, ' ').trim();

/** A row of the table is far shorter. (The page can be one of any site, and one made to hang the program.) */
const MAX_ROW = 10_000;

/** The "Recent matches" table of a stats page; none on any other page. */
export function parseMatchTable(html: string, address: string): KzMatch[] {
  const out: KzMatch[] = [];
  if (!html.includes('"/stats/match/')) return out;
  for (let end = 0, at = html.indexOf('<tr>'); at >= 0; at = html.indexOf('<tr>', end)) {
    end = html.indexOf('</tr>', at);
    if (end < 0) break;
    const row = html.slice(at + 4, end);
    if (row.length > MAX_ROW) continue;
    const link = /<a href="(\/stats\/match\/(\d+))">([^<]+)<\/a>/.exec(row);
    if (!link) continue;
    const cells = [...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((c) => c[1]);
    if (cells.length < 4) continue;
    const scores = /(\d+)\s*<\/span>\s*-\s*<span[^>]*>\s*(\d+)/.exec(cells[2]) ?? /(\d+)\s*-\s*(\d+)/.exec(textIn(cells[2]));
    out.push({
      id: Number(link[2]),
      date: textIn(link[3]),
      map: textIn(cells[1]),
      scoreA: scores ? Number(scores[1]) : 0,
      scoreB: scores ? Number(scores[2]) : 0,
      server: textIn(cells[3]),
      // (a match has its first demo at this address, also when the page does not link it)
      demoUrl: new URL(/href="(\/stats\/match\/\d+\/demo\/\d+)"/.exec(row)?.[1] ?? `${link[1]}/demo/1`, address).href,
      pageUrl: new URL(link[1], address).href,
    });
  }
  return out;
}
