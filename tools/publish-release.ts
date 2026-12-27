// Signs and publishes a release that the Release workflow has made as a draft.
//   node tools/publish-release.ts <version> --key <file of the main key> [--dry-run]
// Run it in the folder the version was tagged in. It
//  1. downloads the draft's files and compares the installer with latest.yml;
//  2. checks GitHub's build attestation: built by this repository's Release workflow, from the
//     commit that the tag names in this folder; and that the upgrade of a real 3.1.0 to this commit
//     has worked (the job "upgrade" of ci.yml);
//  3. signs latest.yml with the key (electron/updatecheck.ts says what for) and uploads the
//     signature as latest.yml.sig;
//  4. downloads everything once more and looks at it the way an installed copy will;
//  5. asks, and publishes.
// With --dry-run nothing is uploaded or published. It needs the GitHub command line tool (gh), signed
// in to an account that may publish releases. The key file can also be named in KZDS_UPDATE_KEY.
import { createPrivateKey, sign, type KeyObject } from 'node:crypto';
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, promises as fsp, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { checkRelease, hashFile, installerOf, readLatest, signatureIsGood, type FoundUpdate } from '../electron/updatecheck.ts';
import { publicLine } from './update-key.ts';
import { startedItself } from './started.ts';

const ROOT = path.resolve(import.meta.dirname, '..');
const WORKFLOW = '.github/workflows/release.yml';
const SIGNATURE = 'latest.yml.sig';
/** The name of the job in .github/workflows/ci.yml that upgrades an installed 3.1.0. */
export const UPGRADE_CHECK = 'Upgrade from 3.1.0 (Windows)';

/** What the steps need from outside; the tests bring their own. */
export interface Outside {
  /** Runs a command and gives back what it prints; throws with its message when it fails. */
  gh(...args: string[]): Promise<string>;
  git(...args: string[]): Promise<string>;
  ask(question: string): Promise<string>;
  say(line: string): void;
  /** An empty folder for the downloads. */
  folder: string;
}

export interface Release { version: string; keyFile: string; dryRun: boolean }

/** The public keys in a text of electron/updatekeys.ts. */
export function keysIn(source: string): string[] {
  const code = source.split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');
  return [...code.matchAll(/['"`](MCowBQYDK2VwAyEA[A-Za-z0-9+/]{43}=)['"`]/g)].map((m) => m[1]);
}

/** The files a version must have, by the names in its package.json. */
export function releaseFiles(pkg: { build: { nsis: { artifactName: string }; win: { artifactName: string } } }, version: string): { installer: string; all: string[] } {
  const name = (pattern: string, ext: string) => pattern.replaceAll('${version}', version).replaceAll('${ext}', ext);
  const installer = name(pkg.build.nsis.artifactName, 'exe');
  return { installer, all: [installer, `${installer}.blockmap`, 'latest.yml', name(pkg.build.win.artifactName, 'zip')].sort() };
}

function readKey(file: string): KeyObject {
  let text: Buffer;
  try { text = readFileSync(file); } catch { throw new Error(`The key file ${file} cannot be read. Is the USB stick or the drive connected?`); }
  try {
    const key = createPrivateKey(text);
    if (key.asymmetricKeyType === 'ed25519') return key;
  } catch { /* said below */ }
  throw new Error(`${file} is not a key that tools/update-key.ts made.`);
}

/** Looks at the downloaded files; gives back their hashes. */
async function checkFiles(dir: string, version: string, expected: ReturnType<typeof releaseFiles>, signed: boolean): Promise<Map<string, string>> {
  const want = signed ? [...expected.all, SIGNATURE].sort() : expected.all;
  const have = readdirSync(dir).sort();
  const missing = want.filter((f) => !have.includes(f)), extra = have.filter((f) => !want.includes(f));
  if (missing.length) throw new Error(`The draft has no ${missing.join(', ')}.`);
  if (extra.length) throw new Error(`The draft has files nobody expects: ${extra.join(', ')}.`);
  const hashes = new Map<string, string>();
  for (const f of have) hashes.set(f, (await hashFile(path.join(dir, f))).sha512);

  const latest = readLatest(readFileSync(path.join(dir, 'latest.yml'), 'utf8'));
  const file = installerOf(latest);
  if (latest.version !== version) throw new Error(`latest.yml is for version ${latest.version}, not ${version}.`);
  if (file.name !== expected.installer || latest.path !== file.name || latest.sha512 !== file.sha512 || latest.files.length !== 1) throw new Error('latest.yml does not name the installer and nothing else.');
  const is = await hashFile(path.join(dir, file.name));
  if (is.sha512 !== file.sha512 || is.size !== file.size) throw new Error('The installer is not the one in latest.yml: its size or its sha512 is different.');
  return hashes;
}

/** What an installed copy with these keys makes of the files in a folder. */
async function asInstalledCopy(dir: string, keys: readonly string[]): Promise<void> {
  const l = readLatest(readFileSync(path.join(dir, 'latest.yml'), 'utf8'));
  const found: FoundUpdate = { version: l.version, files: l.files, path: l.path, sha512: l.sha512 };
  const v = await checkRelease(found, { keys, address: (f) => path.join(dir, f), wait: async () => {}, get: async (f) => ({ status: 200, body: readFileSync(f) }) });
  if (v.kind !== 'signed') throw new Error(`An installed copy would not take this release: ${v.kind === 'failed' ? v.error.message : v.why}.`);
}

export async function publishRelease(r: Release, o: Outside): Promise<'published' | 'not published' | 'dry run'> {
  const { version } = r;
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`"${version}" is not a version like 3.2.0.`);
  const tag = `v${version}`;
  const key = readKey(r.keyFile);
  const line = publicLine(key);

  // the tag in this folder is what was released; GitHub's copy of it is not asked
  const commitOf = (t: string) => o.git('rev-parse', '--verify', `refs/tags/${t}^{commit}`).then((x) => x.trim(), () => '');
  const commit = await commitOf(tag);
  if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error(`There is no tag ${tag} in this folder. Publish from the folder where you made it.`);
  const at = (what: string, file: string) => o.git('show', `${what}:${file}`);
  const pkg = JSON.parse(await at(commit, 'package.json'));
  if (pkg.version !== version) throw new Error(`The tag ${tag} is on version ${pkg.version}.`);
  const { owner, repo } = pkg.build.publish[0];
  const repository = `${owner}/${repo}`;
  const expected = releaseFiles(pkg, version);
  /** Versions from before there were keys do not have the file. */
  const keysOf = (what: string) => at(what, 'electron/updatekeys.ts').then(keysIn, () => [] as string[]);
  const keys = await keysOf(commit);
  if (!keys.length) throw new Error(`Version ${version} was built without keys in electron/updatekeys.ts. Put the lines from tools/update-key.ts there and release again.`);
  if (!keys.includes(line)) throw new Error(`The key in ${r.keyFile} is not one of those in electron/updatekeys.ts of version ${version}.`);

  o.say(`Version ${version} of ${repository}, commit ${commit.slice(0, 12)}`);
  const releases = JSON.parse(await o.gh('api', `repos/${repository}/releases?per_page=100`)) as { tag_name: string; draft: boolean; prerelease: boolean; assets?: { name: string }[] }[];
  const mine = releases.filter((x) => x.tag_name === tag);
  if (!mine.length) throw new Error(`GitHub has no release ${tag}. Has the Release workflow finished?`);
  if (mine.length > 1) throw new Error(`GitHub has ${mine.length} releases for ${tag}. Delete the ones that are wrong on the Releases page, then start again.`);
  if (!mine[0].draft) {
    if (mine[0].assets?.some((a) => a.name === SIGNATURE)) throw new Error(`Version ${version} is published already.`);
    throw new Error(`Version ${version} is published, but without the maker's signature. Copies from 3.2.0 on refuse it, older ones offer it without a check. Make it a draft again, then start this once more:\n  gh release edit ${tag} --draft --repo ${repository}`);
  }

  // copies out there know only the keys they were built with
  const newest = releases.find((x) => !x.draft && !x.prerelease)?.tag_name;
  if (newest) {
    const built = await commitOf(newest);
    if (!built) throw new Error(`The tag ${newest} of the version people have now is not in this folder. Get it with "git fetch --tags", then start again.`);
    const known = await keysOf(built);
    if (known.length && !known.includes(line)) throw new Error(`Copies of ${newest} do not know this key and would refuse the update. Sign it with a key they know.`);
  }

  // the CI of main tests the upgrade beside the Release workflow, which does not wait for it
  const { check_runs: checks } = JSON.parse(await o.gh('api', `repos/${repository}/commits/${commit}/check-runs?per_page=100`)) as { check_runs: { name: string; status: string; conclusion: string | null }[] };
  const upgrade = checks.filter((c) => c.name === UPGRADE_CHECK);
  if (!upgrade.length) throw new Error(`GitHub has not tested the upgrade from 3.1.0 to this commit. Push it to main and wait for the check "${UPGRADE_CHECK}".`);
  if (!upgrade.some((c) => c.conclusion === 'success')) {
    throw new Error(upgrade.some((c) => c.status !== 'completed') ? `The check "${UPGRADE_CHECK}" is still running. Wait until it has passed.` : `The check "${UPGRADE_CHECK}" has failed for this commit. Look at it on the Actions page, and do not publish this version.`);
  }
  o.say('The upgrade from 3.1.0 to this commit has worked on GitHub.');

  const first = path.join(o.folder, 'draft'), second = path.join(o.folder, 'signed');
  for (const d of [first, second]) mkdirSync(d);
  o.say('Downloading the files of the draft...');
  await o.gh('release', 'download', tag, '--repo', repository, '--dir', first);
  rmSync(path.join(first, SIGNATURE), { force: true }); // of an earlier try
  const hashes = await checkFiles(first, version, expected, false);
  o.say('The installer is the one in latest.yml.');

  for (const f of expected.all) {
    await o.gh('attestation', 'verify', path.join(first, f), '--repo', repository, '--signer-workflow', `${repository}/${WORKFLOW}`,
      '--source-ref', `refs/tags/${tag}`, '--source-digest', commit, '--deny-self-hosted-runners');
  }
  o.say(`GitHub's attestation: all files were built by ${WORKFLOW} from this commit.`);

  const yml = readFileSync(path.join(first, 'latest.yml'));
  const signature = sign(null, yml, key).toString('base64');
  if (!signatureIsGood(yml, signature, [line])) throw new Error('The signature that was just made is not good. Nothing was uploaded.');
  writeFileSync(path.join(first, SIGNATURE), `${signature}\n`);
  await asInstalledCopy(first, keys);
  o.say('latest.yml is signed.');
  if (r.dryRun) {
    o.say('Dry run: everything is in order. Nothing was uploaded or published.');
    return 'dry run';
  }

  await o.gh('release', 'upload', tag, path.join(first, SIGNATURE), '--clobber', '--repo', repository);
  o.say('The signature is uploaded. Looking at GitHub\'s copy once more...');
  await o.gh('release', 'download', tag, '--repo', repository, '--dir', second);
  const again = await checkFiles(second, version, expected, true);
  for (const [f, sha512] of hashes) if (again.get(f) !== sha512) throw new Error(`${f} on GitHub has changed since a moment ago. Do not publish this draft; look at who changed it.`);
  await asInstalledCopy(second, keys);
  o.say('GitHub has the same files, and an installed copy would take them.');

  const said = (await o.ask(`Everybody with the program gets version ${version} offered now. Type ${version} to publish it: `)).trim();
  if (said !== version) {
    o.say('Not published. The draft stays on GitHub, with its signature.');
    return 'not published';
  }
  await o.gh('release', 'edit', tag, '--draft=false', '--latest', '--repo', repository);
  const now = JSON.parse(await o.gh('release', 'view', tag, '--repo', repository, '--json', 'isDraft,url')) as { isDraft: boolean; url: string };
  if (now.isDraft) throw new Error('GitHub still shows it as a draft. Look at the Releases page.');
  o.say(`Published: ${now.url}`);
  return 'published';
}

function run(command: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(command, args, { cwd: ROOT, maxBuffer: 64 * 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => {
      if (!err) { resolve(stdout); return; }
      const missing = (err as NodeJS.ErrnoException).code === 'ENOENT';
      reject(new Error(missing ? `${command} is not installed, or not found.` : `${command} ${args.slice(0, 2).join(' ')} failed:\n${(stderr || err.message).trim()}`));
    });
  });
}

/** The arguments of the command line. */
export function readArgs(argv: string[], env: Record<string, string | undefined> = process.env): Release {
  const rest = [...argv];
  const take = (flag: string) => { const i = rest.indexOf(flag); return i < 0 ? null : rest.splice(i, 2)[1] ?? ''; };
  const keyFile = take('--key') ?? env.KZDS_UPDATE_KEY ?? '';
  const dry = rest.indexOf('--dry-run');
  if (dry >= 0) rest.splice(dry, 1);
  if (rest.length !== 1 || rest[0].startsWith('-') || !keyFile) throw new Error('usage: node tools/publish-release.ts <version> --key <file of the main key> [--dry-run]');
  return { version: rest[0].replace(/^v/, ''), keyFile, dryRun: dry >= 0 };
}

async function main(): Promise<void> {
  const release = readArgs(process.argv.slice(2));
  const folder = mkdtempSync(path.join(os.tmpdir(), 'kzds-release-'));
  const lines = createInterface({ input: process.stdin, output: process.stdout });
  try {
    await publishRelease(release, {
      folder, say: (l) => console.log(l),
      // no answer, because there is nobody at the keyboard, is no yes
      ask: (q) => new Promise((resolve) => { lines.once('close', () => resolve('')); lines.question(q).then(resolve, () => resolve('')); }),
      gh: (...a) => run('gh', a), git: (...a) => run('git', a),
    });
  } finally {
    lines.close();
    // (a virus scanner can hold a file for a moment; that is no reason to say that something went wrong)
    await fsp.rm(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }).catch(() => console.log(`This folder can be deleted: ${folder}`));
  }
}

if (startedItself(import.meta.filename)) {
  main().catch((err) => { console.error(`\n${(err as Error).message}`); process.exitCode = 1; });
}
