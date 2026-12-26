// The program's pages on GitHub. The updater reads the same repository (build.publish in
// package.json).

export const REPO_URL = 'https://github.com/dungeonmasterx69420/kill-zone-studio';

/** What is new in a version, and its files to download. */
export function releasePage(version: string): string {
  return `${REPO_URL}/releases/tag/v${encodeURIComponent(version)}`;
}

/** One file of a release. */
export function releaseFile(tag: string, file: string): string {
  return `${REPO_URL}/releases/download/${encodeURIComponent(tag)}/${encodeURIComponent(file)}`;
}

/** The form for a problem report (.github/ISSUE_TEMPLATE/bug_report.yml). */
export const REPORT_PAGE = `${REPO_URL}/issues/new?template=bug_report.yml`;
