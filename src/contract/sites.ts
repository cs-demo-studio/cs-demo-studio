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

/** What there is at an address: a site with a list of demos (nothing is added yet), a demo, or other pages. */
export type Looked = { site: DemoSite } | { demo: SiteDemo } | { pages: SitePages };

/** A page without the list of demos, and the pages it links to: the person picks the one that has it. No link of a site is
 *  opened without a click. */
export interface SitePages {
  /** What the site is called: "clan.test". */
  name: string;
  /** Its page calls itself one of demos, but the program finds none on it. */
  about: boolean;
  /** The likeliest first. */
  pages: { name: string; url: string }[];
  /** The page has some demos, as front pages have the latest ones: the site with them, and how many they are. */
  site: DemoSite | null;
  demos: number;
  /** Which of `pages` is suggested, -1 for the page itself. */
  pick: number;
}

/** The demos of a site as far as its pages were read. */
export interface SiteList {
  demos: SiteDemo[];
  /** There is another page. */
  more: boolean;
  /** A link of the page that may lead to the next one, when the program cannot tell: what it says, and its address. */
  maybe?: { name: string; url: string };
}

/** One of the downloads on the page about a demo. */
export interface SiteChoice {
  name: string;
  map: string;
  date: string;
  size: number;
}

export interface SiteJob {
  id: string;
  site: string;
  /** SiteDemo.id */
  demo: string;
  /** "asks": it has ended with a question (`choices`), and the answer begins another job. */
  state: 'downloading' | 'unpacking' | 'done' | 'asks' | 'error';
  /** Bytes so far. */
  received: number;
  /** Bytes in all once known, 0 before (or when the site does not say). */
  total: number;
  file: string | null;
  /** The new files on this PC. (The same demo can have been there already, from another link.) */
  made: string[];
  /** How many demos the file held besides this one. They are in the download folder too. */
  others: number;
  /** The site has a page about the demo, and the program cannot tell which download on it is the one: these are there, the
   *  likeliest first. */
  choices?: SiteChoice[];
  /** Something speaks for the first of them. */
  likely?: boolean;
  /** A plain sentence; "Stopped." when the download was stopped. */
  error: string | null;
}
