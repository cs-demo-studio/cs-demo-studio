// The program's pages on GitHub, the page of the game and the web site for shared clips. The updater reads the same
// repository (build.publish in package.json).

export const REPO_URL = 'https://github.com/cs-demo-studio/cs-demo-studio';

/** What is new in a version, and its files to download. */
export function releasePage(version: string): string {
  return `${REPO_URL}/releases/tag/v${encodeURIComponent(version)}`;
}

/** One file of a release. */
export function releaseFile(tag: string, file: string): string {
  return `${REPO_URL}/releases/download/${encodeURIComponent(tag)}/${encodeURIComponent(file)}`;
}

/** Counter-Strike 1.6 in the shop of Steam. */
export const GAME_PAGE = 'https://store.steampowered.com/app/10/CounterStrike/';

/** The form for a problem report (.github/ISSUE_TEMPLATE/bug_report.yml). */
export const REPORT_PAGE = `${REPO_URL}/issues/new?template=bug_report.yml`;

/** The web site for shared clips, and whether it is open. While it is not, the program shows nothing of sharing. Only the
 *  local server reads these (server/clipsite.ts); KZDS_SITE=<address> in the environment switches another address on. */
export const CLIP_SITE = 'https://clips.pugstars.xyz';
export const CLIP_SITE_OPEN: boolean = false;
