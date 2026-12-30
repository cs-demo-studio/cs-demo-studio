// Sharing a clip on the clip site: what the page (src/share/) and the local server (server/share.ts) tell each other.

/** GET /api/share */
export interface ShareState {
  /** There is a site to share on. Without one nothing of this shows. */
  open: boolean;
  /** What it is called in a sentence: "clips.pugstars.xyz". */
  host: string;
  /** Who is signed in there, null for nobody. */
  name: string | null;
}

/** The browser is to open `url`; the answer is asked for by `id`. */
export interface SignIn { id: string; url: string }

/** `cancelled`: the person said no in the browser. `late`: nothing came for ten minutes. */
export interface SignInAnswer { state: 'waiting' | 'done' | 'cancelled' | 'late' | 'failed'; error?: string }

/** The videos of a clip: the video itself, a smaller one when that is large, and some seconds of it for the lists of the
 *  site, small and without sound. */
export type ShareVideo = 'video' | 'small' | 'preview';
/** The files of a clip: its videos, its picture, and the same picture for lists. */
export type ShareFile = ShareVideo | 'picture' | 'thumb';

export interface ShareKill {
  /** Seconds in the finished video. */
  at: number;
  weapon: string;
  headshot: boolean;
  victim: string;
  /** The player of the clip it is from. The site shows it when a movie has several. */
  killer: string;
}

/** What the site is told about a clip. */
export interface ShareFacts {
  title: string;
  /** On the home page, in the lists and in the search; false: in none of them, so people need the link. */
  listed: boolean;
  map: string;
  player: string;
  badges: string[];
  kills: ShareKill[];
  seconds: number;
  width: number;
  height: number;
  fps: number;
}

export interface ShareStatus {
  /** `making`: the files come from the page. `signed out`: the site does not know the program any more; after signing in
   *  it goes on where it was. */
  state: 'making' | 'sending' | 'done' | 'failed' | 'signed out';
  /** Bytes on their way to the site, of all of them. */
  sent: number;
  total: number;
  /** The connection broke, and it is tried again in a moment. */
  again?: boolean;
  /** `done`: the page of the clip, and whether it was there before. */
  url?: string;
  before?: boolean;
  /** `failed`: a sentence for the person. */
  error?: string;
  /** ... and the video itself is gone, so it has to be made again. */
  lost?: boolean;
}

// The limits of the site that both sides look at.

/** Characters of a title. */
export const TITLE_MOST = 80;
/** A video that is larger needs a smaller one beside it, which has to be under this (bytes). */
export const SMALL_FROM = 48_000_000;
/** The largest video (bytes), picture and small picture. */
export const VIDEO_MOST = 260_000_000;
export const PREVIEW_MOST = 3_000_000;
export const PICTURE_MOST = 600_000;
export const THUMB_MOST = 150_000;
