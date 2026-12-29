// Tuning for automatic highlights. Change the numbers here; nothing else hard-codes them.
import type { KillTag } from './types.ts';

/** Kills of one player in the same round with at most this many seconds between one kill and the
 *  next become one multi-kill clip (2K, 3K, 4K, ACE). When more time passes, the clip of the round
 *  leaves the waiting between them out. */
export const MULTIKILL_GAP = 12;

/** Less waiting than this between two parts of a round is not worth a cut (seconds). */
export const WAIT_LEAST = 2;

/** A clip in which the player was in the demo less than this share of the time is hidden until the user asks for it,
 *  and a round with a part like that is not joined (client recordings lose players outside the recorder's view). */
export const MIN_SHOWN_COVERAGE = 0.5;

/** Seconds of demo an automatic clip has before its first kill and after its last one, at least: enough to
 *  see what is going on and how it ended, also when a transition takes half a second of it. */
export const CLIP_PAD_BEFORE = 3;
export const CLIP_PAD_AFTER = 3;
/** When the player is killed soon after his last kill, a clip ends before that if it has this much by then. */
export const CLIP_PAD_LEAST = 2;

/** A clip does not start or end in the middle of a fight. While the player fires, is hit or dies around
 *  an edge, the edge moves away from the kills, by CALM_REACH seconds at most, to a moment with this much
 *  calm: from the start to the first shot, from the last shot (or the player's death) to the end, and
 *  outside of the clip next to either edge. */
export const CALM_START = 1;
export const CALM_END = 1.5;
export const CALM_OUTSIDE = 0.5;
export const CALM_REACH = 3;

/** Which kills go into one clip is worked out with this much around them, the range clips had before
 *  version 3.3. It stays what it is: a clip's id is made of its kills, and saved edits name that id. */
export const FOUND_PAD_BEFORE = 3;
export const FOUND_PAD_AFTER = 2;

/** A won round counts as a clutch when the player was the last one alive on the team against at
 *  least this many enemies (1 = 1v1 counts). */
export const CLUTCH_MIN_ENEMIES = 1;

/** A clutch clip starts at the moment the player was left alone, but never more than this many
 *  seconds before his first kill after that moment (so a long wait for the enemy is not kept). */
export const CLUTCH_MAX_LEAD = 10;

/** A single kill that is not part of a multi-kill or a clutch becomes a highlight only when it has
 *  one of these tags. Remove a tag here to stop that kind of kill from making clips. */
export const SPECIAL_KILLS: KillTag[] = ['headshot', 'wallbang', 'noscope', 'smoke', 'jump'];

/** Badge text of each special-kill tag. */
export const KILL_TAG_LABEL: Record<KillTag, string> = {
  headshot: 'Headshot',
  wallbang: 'Wallbang',
  noscope: 'Noscope',
  smoke: 'Through smoke',
  jump: 'Jump shot',
};
