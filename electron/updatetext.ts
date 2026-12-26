// What Settings says about a failed update check or download. The Settings line reads
// "Could not check for updates: <text>" or "Version 1.2.3 is out. The last download failed: <text>";
// the full error goes to updates.log instead.

export type UpdateProblem = { state: 'none' } | { state: 'error'; text: string };

const NONE: UpdateProblem = { state: 'none' };
const NO_ANSWER_TEXT = 'GitHub did not answer. The program tries again later.';
const NO_ANSWER: UpdateProblem = { state: 'error', text: NO_ANSWER_TEXT };
const OFFLINE = /net::ERR_(INTERNET_DISCONNECTED|NAME_NOT_RESOLVED|NAME_RESOLUTION_FAILED|ADDRESS_UNREACHABLE|NETWORK_CHANGED|NETWORK_ACCESS_DENIED)\b/;

/** The HTTP status of an error, also when electron-updater 6.8 wrapped it: a failed releases/latest
 *  request becomes ERR_UPDATER_LATEST_VERSION_NOT_FOUND ("Unable to find latest version on GitHub
 *  ... HttpError: 404 Not Found ..."), which GitHubProvider wraps again in
 *  ERR_UPDATER_INVALID_RELEASE_FEED. */
function httpStatus(e: { statusCode?: number } | null | undefined, msg: string): number | null {
  if (typeof e?.statusCode === 'number') return e.statusCode;
  if (/^\d{3}\b/.test(msg)) return Number(msg.slice(0, 3));
  if (/Unable to find latest version on GitHub/.test(msg)) {
    const m = /\bHttpError: (\d{3})\b/.exec(msg);
    if (m) return Number(m[1]);
  }
  return null;
}

/** A missing releases repo or a repo without releases counts as "this is the newest version". */
export function updateProblem(err: unknown): UpdateProblem {
  const e = err as { code?: string; statusCode?: number; message?: string } | null | undefined;
  const msg = String(e?.message ?? err);
  // network errors first: they can also arrive inside the wrapped releases/latest error
  if (OFFLINE.test(msg)) return { state: 'error', text: 'no internet connection.' };
  if (/net::ERR_|timed out|due to timeout/.test(msg)) return NO_ANSWER;
  // a releases repo without any release: its releases.atom has no <entry>, and GitHubProvider
  // throws ERR_XML_MISSED_ELEMENT "No published versions on GitHub"
  if (e?.code === 'ERR_XML_MISSED_ELEMENT' || e?.code === 'ERR_UPDATER_NO_PUBLISHED_VERSIONS' || /No published versions on GitHub/.test(msg)) return NONE;
  // latest.yml not uploaded yet (a release being made)
  if (e?.code === 'ERR_UPDATER_CHANNEL_FILE_NOT_FOUND') return NONE;
  const status = httpStatus(e, msg);
  // 404: no releases repo, or releases/latest has nothing (only drafts or pre-releases)
  if (status === 404) return NONE;
  if (status !== null && (status >= 500 || status === 429 || status === 403)) return NO_ANSWER;
  if (/checksum mismatch/i.test(msg)) return { state: 'error', text: 'the download was damaged. The program tries again later.' };
  return { state: 'error', text: 'unexpected error.' };
}

/** Why the check for the maker's signature found nothing out: there is a newer version, so "this is
 *  the newest version" is never the answer. */
export function signatureProblem(err: unknown): string {
  const p = updateProblem(err);
  return p.state === 'error' ? p.text : NO_ANSWER_TEXT;
}

/** Why a download of an update failed. */
export function downloadProblem(err: unknown): string {
  const e = err as { code?: string; statusCode?: number; message?: string } | null | undefined;
  const msg = String(e?.message ?? err);
  if (OFFLINE.test(msg)) return 'the internet connection was lost.';
  if (/net::ERR_|aborted by the server|timed out|ECONNRESET|EPIPE/i.test(msg)) return 'the connection to GitHub broke off.';
  if (/checksum mismatch/i.test(msg)) return 'the file arrived damaged.';
  const code = e?.code ?? /^(E[A-Z]{3,}):/.exec(msg)?.[1];
  if (code === 'ENOSPC') return 'the disk is full.';
  if (code === 'EACCES' || code === 'EPERM' || code === 'EBUSY') return 'Windows did not let the program save the file. Often a virus scanner is the reason.';
  const status = e?.statusCode ?? Number(/, status (\d{3})\b/.exec(msg)?.[1] ?? /^(\d{3})\b/.exec(msg)?.[1] ?? 0);
  if (status >= 400) return 'GitHub did not give the file out. Try again later.';
  return 'unexpected error.';
}
