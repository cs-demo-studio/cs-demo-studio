// Web sites with demos: what the server (server/sources/) and the Open Demo window tell each other.

export interface DemoSite {
  id: string;
  /** What its tab says: "the10man.net". */
  name: string;
  /** The page with the list. */
  url: string;
  /** Its list is one of matches, with score and server. */
  matches: boolean;
}

export interface SiteDemo {
  site: string;
  /** Tells it from the other demos of the site. */
  id: string;
  /** "THE10MAN_20261227_0232-de_tuscan", "match #69". */
  name: string;
  /** '' when the site does not say. */
  map: string;
  /** "2026-12-27 02:32", '' when the site does not say. */
  date: string;
  /** In bytes, as exactly as the site says it. 0 when it does not. */
  size: number;
  /** The page of the site for a web browser: the one about the match, else the one that lists the demo. */
  page: string;
  /** The downloaded .dem on this PC. */
  localFile: string | null;
  match?: { id: number; scoreA: number; scoreB: number; server: string };
}

/** The demos of a site as far as its pages were read. */
export interface SiteList {
  demos: SiteDemo[];
  /** There is another page. */
  more: boolean;
}

export interface SiteJob {
  id: string;
  site: string;
  /** SiteDemo.id */
  demo: string;
  state: 'downloading' | 'unpacking' | 'done' | 'error';
  /** Bytes so far. */
  received: number;
  /** Bytes in all once known, 0 before (or when the site does not say). */
  total: number;
  file: string | null;
  /** The new files on this PC. (The same demo can have been there already, from another link.) */
  made: string[];
  /** How many demos the file held besides this one. They are in the download folder too. */
  others: number;
  /** A plain sentence; "Stopped." when the download was stopped. */
  error: string | null;
}
