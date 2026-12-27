// The owner's tools for signed releases (tools/update-key.ts, tools/publish-release.ts) with a
// made-up GitHub and Git, and what the Release workflow may do.  node test/release-tools.test.ts
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { after, test } from 'node:test';
import { createHash, createPrivateKey, generateKeyPairSync } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { signatureIsGood } from '../electron/updatecheck.ts';
import { cloudFolderOf, gitFolderOf, KEY_FILES, makeKeys, PUBLIC_FILE, publicLine } from '../tools/update-key.ts';
import { keysIn, publishRelease, readArgs, releaseFiles, UPGRADE_CHECK, type Outside } from '../tools/publish-release.ts';
import { tidy } from './tidy.ts';

const ROOT = path.resolve(import.meta.dirname, '..');
const dir = mkdtempSync(path.join(os.tmpdir(), 'kzds-release-test-'));
after(() => tidy(dir));
let n = 0;
const folder = () => { const d = path.join(dir, String(++n)); mkdirSync(d); return d; };

// ------------------------------------------------------------------ the keys

test('two different keys are made, and what is printed fits the files', () => {
  const at = path.join(folder(), 'new', 'keys');
  const lines = makeKeys(at);
  assert.deepEqual(readdirSync(at).sort(), [...Object.values(KEY_FILES), PUBLIC_FILE].sort());
  assert.notEqual(lines.main, lines.spare);
  for (const k of ['main', 'spare'] as const) assert.equal(publicLine(createPrivateKey(readFileSync(path.join(at, KEY_FILES[k])))), lines[k]);
  // the file to copy from: only the public halves, as electron/updatekeys.ts has them
  const open = readFileSync(path.join(at, PUBLIC_FILE), 'utf8');
  assert.deepEqual(keysIn(`export const UPDATE_KEYS = [\n${open}];`), [lines.main, lines.spare]);
  assert.match(open, /^ {2}'[^']+', \/\/ main, \d{4}-\d\d-\d\d\n {2}'[^']+', \/\/ spare, \d{4}-\d\d-\d\d\n$/);
});

test('what the tool prints has the public halves and nothing of the private ones, and the names of the files say which is which', () => {
  const at = path.join(folder(), 'keys');
  const said = spawnSync(process.execPath, [path.join(ROOT, 'tools', 'update-key.ts'), at], { encoding: 'utf8' });
  assert.deepEqual([said.status, said.stderr], [0, '']);
  assert.ok(said.stdout.includes(readFileSync(path.join(at, PUBLIC_FILE), 'utf8')));
  for (const name of Object.values(KEY_FILES)) {
    assert.match(name, /^SECRET-/);
    const secret = readFileSync(path.join(at, name), 'utf8').split('\n').filter((l) => l && !l.startsWith('-----'));
    assert.ok(secret.length && secret.every((l) => !said.stdout.includes(l.trim())));
  }
});

test('a key that is there is never written over', () => {
  for (const name of Object.values(KEY_FILES)) {
    const at = folder();
    writeFileSync(path.join(at, name), 'my key');
    assert.throws(() => makeKeys(at), /not written over/);
    assert.deepEqual(readdirSync(at), [name]);
    assert.equal(readFileSync(path.join(at, name), 'utf8'), 'my key');
  }
});

test('keys are not made in a Git folder, not even through a link', () => {
  assert.throws(() => makeKeys(path.join(ROOT, 'build', 'keys')), /in the Git folder/);
  assert.equal(existsSync(path.join(ROOT, 'build', 'keys')), false);
  const at = folder();
  assert.equal(gitFolderOf(at), null);
  mkdirSync(path.join(at, 'repo', '.git'), { recursive: true });
  mkdirSync(path.join(at, 'repo', 'sub'));
  symlinkSync(path.join(at, 'repo', 'sub'), path.join(at, 'link'), 'junction');
  assert.throws(() => makeKeys(path.join(at, 'link')), /in the Git folder/);
  assert.throws(() => makeKeys(path.join(at, 'link', 'deeper', 'still')), /in the Git folder/);
  assert.deepEqual(readdirSync(path.join(at, 'repo', 'sub')), []);
});

test('nor in a folder that is copied to the internet', () => {
  const at = realpathSync.native(folder());
  for (const name of ['OneDrive', 'OneDrive - Made up', 'Dropbox', 'Google Drive', 'iCloudDrive']) {
    const inside = path.join(at, name, 'Desktop', 'keys');
    assert.throws(() => makeKeys(inside), (err: Error) => err.message.includes(`is in ${path.join(at, name)}, which is copied to the internet`), name);
    assert.equal(existsSync(path.join(at, name)), false);
  }
  // Windows names the folder, whatever it is called, and a link may lead into it
  mkdirSync(path.join(at, 'my things', 'papers'), { recursive: true });
  symlinkSync(path.join(at, 'my things', 'papers'), path.join(at, 'papers'), 'junction');
  for (const key of ['OneDrive', 'OneDriveConsumer', 'OneDriveCommercial']) {
    const env = { [key]: path.join(at, 'my things') };
    assert.deepEqual([path.join(at, 'my things'), path.join(at, 'papers', 'keys'), path.join(at, 'my things too'), at].map((d) => cloudFolderOf(d, env)), [env[key], env[key], null, null]);
  }
  assert.equal(cloudFolderOf(at, { OneDrive: path.join(at, 'not there') }), null);
});

test('a drive that is not there, or an empty one, is said in words', () => {
  const free = [...'ZYXWVUTSRQPONMLKJIHGFED'].map((c) => `${c}:\\`).find((d) => !existsSync(d));
  assert.ok(free);
  assert.throws(() => makeKeys(`${free}keys`), { message: `There is no drive ${free}, or nothing is in it. Name a folder on a drive this PC has, for example C:\\update-keys.` });
});

// ------------------------------------------------------------------ publishing

const PKG = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const REPO = `${PKG.build.publish[0].owner}/${PKG.build.publish[0].repo}`;
const COMMIT = 'c'.repeat(40), OLD = 'a'.repeat(40);
const EXE = releaseFiles(PKG, '3.3.0').installer;

const keyFolder = folder();
const KEYS = makeKeys(keyFolder);
const MAIN = path.join(keyFolder, KEY_FILES.main), SPARE = path.join(keyFolder, KEY_FILES.spare);
const source = (...keys: string[]) => `// '${KEYS.spare}' in a comment does not count\nexport const UPDATE_KEYS: readonly string[] = [\n${keys.map((k) => `  '${k}',\n`).join('')}];\n`;

interface World {
  releases: { tag_name: string; draft: boolean; prerelease: boolean; assets?: { name: string }[] }[];
  /** "<commit>:<file>" */
  git: Record<string, string>;
  tags: Record<string, string>;
  /** The checks GitHub ran on the tag's commit. */
  checks: { name: string; status: string; conclusion: string | null }[];
  /** What the person types. */
  answer: string;
  /** Called before each gh command: something changes behind the tool's back. */
  before?: (args: string[], files: string) => void;
}
function world(change: (w: World, files: string) => void = () => {}) {
  const files = folder(), work = folder();
  const exe = Buffer.alloc(4000, 3);
  const sha512 = createHash('sha512').update(exe).digest('base64');
  writeFileSync(path.join(files, EXE), exe);
  writeFileSync(path.join(files, `${EXE}.blockmap`), 'map');
  writeFileSync(path.join(files, releaseFiles(PKG, '3.3.0').all.find((f) => f.endsWith('.zip'))!), 'zip');
  writeFileSync(path.join(files, 'latest.yml'), `version: 3.3.0\nfiles:\n  - url: ${EXE}\n    sha512: ${sha512}\n    size: 4000\npath: ${EXE}\nsha512: ${sha512}\nreleaseDate: '2026-12-26T01:02:03.004Z'\n`);
  const w: World = {
    releases: [{ tag_name: 'v3.3.0', draft: true, prerelease: false }, { tag_name: 'v3.2.0', draft: false, prerelease: false }],
    tags: { 'v3.3.0': COMMIT, 'v3.2.0': OLD },
    git: {
      [`${COMMIT}:package.json`]: JSON.stringify({ ...PKG, version: '3.3.0' }),
      [`${COMMIT}:electron/updatekeys.ts`]: source(KEYS.main, KEYS.spare),
      [`${OLD}:electron/updatekeys.ts`]: source(KEYS.main, KEYS.spare),
    },
    checks: [{ name: 'Build and test (Windows)', status: 'completed', conclusion: 'success' }, { name: UPGRADE_CHECK, status: 'completed', conclusion: 'success' }],
    answer: '3.3.0',
  };
  change(w, files);
  const calls: string[] = [], said: string[] = [];
  const o: Outside = {
    folder: work,
    say: (l) => { said.push(l); },
    ask: async (q) => { said.push(q); return w.answer; },
    git: async (...a) => {
      if (a[0] === 'rev-parse') { const c = w.tags[a[2].replace('refs/tags/', '').replace('^{commit}', '')]; if (c) return `${c}\n`; }
      if (a[0] === 'show' && w.git[a[1]] !== undefined) return w.git[a[1]];
      throw new Error(`fatal: ${a.join(' ')}`);
    },
    gh: async (...a) => {
      w.before?.(a, files);
      calls.push(a.slice(0, 2).join(' '));
      const at = (flag: string) => a[a.indexOf(flag) + 1];
      if (a[0] === 'api' && a[1].includes('/check-runs')) { assert.equal(a[1], `repos/${REPO}/commits/${COMMIT}/check-runs?per_page=100`); return JSON.stringify({ check_runs: w.checks }); }
      if (a[0] === 'api') { assert.equal(a[1], `repos/${REPO}/releases?per_page=100`); return JSON.stringify(w.releases); }
      if (a[0] === 'attestation') {
        assert.deepEqual(a.slice(3), ['--repo', REPO, '--signer-workflow', `${REPO}/.github/workflows/release.yml`, '--source-ref', 'refs/tags/v3.3.0', '--source-digest', COMMIT, '--deny-self-hosted-runners']);
        assert.ok(existsSync(a[2]));
        return '';
      }
      assert.equal(a[2], 'v3.3.0');
      assert.equal(at('--repo'), REPO);
      if (a[1] === 'download') { cpSync(files, at('--dir'), { recursive: true }); return ''; }
      if (a[1] === 'upload') { cpSync(a[3], path.join(files, path.basename(a[3]))); return ''; }
      if (a[1] === 'edit') { assert.ok(a.includes('--draft=false') && a.includes('--latest')); w.releases[0].draft = false; return ''; }
      if (a[1] === 'view') return JSON.stringify({ isDraft: w.releases[0].draft, url: 'https://example.com/v3.3.0' });
      throw new Error(`gh ${a.join(' ')}`);
    },
  };
  return { o, w, files, calls, said, changed: () => calls.filter((c) => c === 'release upload' || c === 'release edit') };
}
const release = (o: object = {}) => ({ version: '3.3.0', keyFile: MAIN, dryRun: false, ...o });

test('a draft that is in order is signed, looked at again and published', async () => {
  const t = world();
  assert.equal(await publishRelease(release(), t.o), 'published');
  assert.deepEqual(t.calls, ['api repos/' + REPO + '/releases?per_page=100', `api repos/${REPO}/commits/${COMMIT}/check-runs?per_page=100`, 'release download', ...Array(4).fill(`attestation verify`), 'release upload', 'release download', 'release edit', 'release view']);
  assert.ok(signatureIsGood(readFileSync(path.join(t.files, 'latest.yml')), readFileSync(path.join(t.files, 'latest.yml.sig'), 'utf8'), [KEYS.main]));
  assert.match(t.said.at(-1)!, /^Published: https/);
});

test('--dry-run checks everything and changes nothing on GitHub', async () => {
  const t = world();
  assert.equal(await publishRelease(release({ dryRun: true }), t.o), 'dry run');
  assert.deepEqual(t.changed(), []);
  assert.equal(existsSync(path.join(t.files, 'latest.yml.sig')), false);
  assert.equal(t.calls.filter((c) => c === 'attestation verify').length, 4);
});

test('anything but the version typed in full is no yes', async () => {
  for (const answer of ['', 'y', 'yes', '3.3', '3.2.0']) {
    const t = world((w) => { w.answer = answer; });
    assert.equal(await publishRelease(release(), t.o), 'not published');
    assert.deepEqual(t.changed(), ['release upload']);
  }
  const t = world((w) => { w.answer = ' 3.3.0\r\n'; });
  assert.equal(await publishRelease(release(), t.o), 'published');
});

test('an earlier try can be repeated', async () => {
  const t = world((_w, files) => { writeFileSync(path.join(files, 'latest.yml.sig'), 'half'); });
  assert.equal(await publishRelease(release(), t.o), 'published');
});

/** Every reason to stop, with nothing changed on GitHub (or only the signature uploaded). */
const STOPS: [string, RegExp, (w: World, files: string) => void, object?, string[]?][] = [
  ['no such release', /GitHub has no release v3\.3\.0/, (w) => { w.releases.shift(); }],
  ['published already', /published already/, (w) => { w.releases[0].draft = false; w.releases[0].assets = [{ name: 'latest.yml.sig' }]; }],
  ['published on the web page, without a signature', /without the maker's signature.*gh release edit v3\.3\.0 --draft --repo/s, (w) => { w.releases[0].draft = false; }],
  ['two drafts', /2 releases for v3\.3\.0/, (w) => { w.releases.push({ ...w.releases[0] }); }],
  ['no tag in this folder', /no tag v3\.3\.0 in this folder/, (w) => { delete w.tags['v3.3.0']; }],
  ['a tag on another version', /is on version 3\.2\.9/, (w) => { w.git[`${COMMIT}:package.json`] = JSON.stringify({ ...PKG, version: '3.2.9' }); }],
  ['a version built without keys', /built without keys/, (w) => { w.git[`${COMMIT}:electron/updatekeys.ts`] = source(); }],
  ['a key the version does not have', /not one of those in electron\/updatekeys\.ts/, (w) => { w.git[`${COMMIT}:electron/updatekeys.ts`] = source(KEYS.spare); }],
  ['a key that people\'s copies do not know', /Copies of v3\.2\.0 do not know this key/, (w) => { w.git[`${OLD}:electron/updatekeys.ts`] = source(KEYS.spare); }],
  ['the tag of people\'s copies is missing', /git fetch --tags/, (w) => { delete w.tags['v3.2.0']; }],
  ['a file is missing', /The draft has no .*blockmap/, (_w, f) => { rmSync(path.join(f, `${EXE}.blockmap`)); }],
  ['a file too many', /nobody expects: evil\.exe/, (_w, f) => { writeFileSync(path.join(f, 'evil.exe'), 'x'); }],
  ['another installer', /not the one in latest\.yml/, (_w, f) => { writeFileSync(path.join(f, EXE), Buffer.alloc(4000, 4)); }],
  ['a longer installer', /not the one in latest\.yml/, (_w, f) => { writeFileSync(path.join(f, EXE), Buffer.alloc(4001, 3)); }],
  ['latest.yml of another version', /latest\.yml is for version 3\.2\.0/, (_w, f) => { const y = path.join(f, 'latest.yml'); writeFileSync(y, readFileSync(y, 'utf8').replace('version: 3.3.0', 'version: 3.2.0')); }],
  ['latest.yml names another file', /does not name the installer/, (_w, f) => { const y = path.join(f, 'latest.yml'); writeFileSync(y, readFileSync(y, 'utf8').replace(`url: ${EXE}`, 'url: other.exe')); }],
  ['an upgrade that nobody has tested', /has not tested the upgrade/, (w) => { w.checks.pop(); }],
  ['an upgrade test that is still running', /is still running/, (w) => { w.checks[1] = { name: UPGRADE_CHECK, status: 'in_progress', conclusion: null }; }],
  ['an upgrade test that failed', /has failed for this commit/, (w) => { w.checks[1].conclusion = 'failure'; }],
  ['no attestation', /attestation verify failed/, (w) => { w.before = (a) => { if (a[0] === 'attestation') throw new Error('gh attestation verify failed:\nno attestations found'); }; }],
  ['files that change after the signature', /has changed since a moment ago/, (w) => { w.before = (a, f) => { if (a[1] === 'upload') writeFileSync(path.join(f, `${EXE}.blockmap`), 'other'); }; }, {}, ['release upload']],
  ['a signature somebody else puts there', /An installed copy would not take this release/, (w) => { let up = false; w.before = (a, f) => { if (a[1] === 'download' && up) writeFileSync(path.join(f, 'latest.yml.sig'), `${'A'.repeat(86)}==\n`); if (a[1] === 'upload') up = true; }; }, {}, ['release upload']],
  ['no version', /is not a version/, () => {}, { version: '3.3' }],
  ['no key file', /cannot be read/, () => {}, { keyFile: path.join(dir, 'none.pem') }],
];
for (const [name, says, change, more = {}, changed = []] of STOPS) {
  test(`stops: ${name}`, async () => {
    const t = world(change);
    await assert.rejects(publishRelease(release(more), t.o), says);
    assert.deepEqual(t.changed(), changed);
    assert.equal(t.w.releases.some((r) => r.tag_name === 'v3.3.0' && !r.draft) && !name.startsWith('published '), false);
  });
}

test('the spare key works like the main one, and a file that is no key is refused', async () => {
  const t = world();
  assert.equal(await publishRelease(release({ keyFile: SPARE }), t.o), 'published');
  const other = path.join(folder(), 'rsa.pem');
  writeFileSync(other, generateKeyPairSync('rsa', { modulusLength: 1024 }).privateKey.export({ type: 'pkcs8', format: 'pem' }));
  for (const keyFile of [other, path.join(ROOT, 'package.json')]) await assert.rejects(publishRelease(release({ keyFile }), world().o), /not a key that/);
});

test('the first version with keys can be published while people have one without', async () => {
  const t = world((w) => { delete w.git[`${OLD}:electron/updatekeys.ts`]; });
  assert.equal(await publishRelease(release(), t.o), 'published');
});

test('the command line', () => {
  assert.deepEqual(readArgs(['3.3.0', '--key', 'k.pem'], {}), { version: '3.3.0', keyFile: 'k.pem', dryRun: false });
  assert.deepEqual(readArgs(['--dry-run', '--key', 'k.pem', 'v3.3.0'], {}), { version: '3.3.0', keyFile: 'k.pem', dryRun: true });
  assert.deepEqual(readArgs(['3.3.0'], { KZDS_UPDATE_KEY: 'e.pem' }), { version: '3.3.0', keyFile: 'e.pem', dryRun: false });
  for (const bad of [[], ['3.3.0'], ['3.3.0', '--key'], ['3.3.0', '--key', 'k', '--dryrun'], ['3.3.0', '3.4.0', '--key', 'k']]) assert.throws(() => readArgs(bad, {}), /usage/);
});

test('started through a linked folder, the tools say what is missing instead of doing nothing', () => {
  const link = path.join(folder(), 'linked');
  symlinkSync(ROOT, link, 'junction');
  try {
    for (const tool of ['update-key.ts', 'publish-release.ts']) {
      const r = spawnSync(process.execPath, [path.join(link, 'tools', tool)], { encoding: 'utf8' });
      assert.match(r.stderr, /usage: node tools\//, tool);
      assert.equal(r.status, 1, tool);
    }
  } finally { rmSync(link, { force: true }); } // the link, not what it leads to
});

// ------------------------------------------------------------------ the workflow

test('the job that upgrades a real 3.1.0 has the name that publishing looks for', () => {
  const ci = readFileSync(path.join(ROOT, '.github', 'workflows', 'ci.yml'), 'utf8').replace(/\r\n/g, '\n');
  assert.ok(ci.includes(`  upgrade:\n    name: ${UPGRADE_CHECK}\n`));
  assert.match(ci, /node tools\/upgrade-test\.ts --install --old .* --new /);
  assert.match(ci, /push:\n    branches: \[main\]/);
});

test('the Release workflow makes a draft only, and what the build runs cannot write to GitHub', () => {
  const text = readFileSync(path.join(ROOT, '.github', 'workflows', 'release.yml'), 'utf8').replace(/\r\n/g, '\n').replace(/^ *#.*\n/gm, '');
  // every action is pinned to a commit, with its version next to it
  const uses = [...text.matchAll(/uses: (.*)/g)].map((m) => m[1]);
  assert.ok(uses.length >= 5);
  for (const u of uses) assert.match(u, /^[\w-]+\/[\w-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+$/);
  // rights: none by themselves, reading for the job that runs the project's code and its packages
  assert.match(text, /^permissions: \{\}$/m);
  const jobs = Object.fromEntries(text.slice(text.indexOf('\njobs:\n') + 7).split(/^ {2}(?=\w+:$)/m).filter(Boolean).map((j) => [j.slice(0, j.indexOf(':')), j]));
  assert.deepEqual(Object.keys(jobs), ['build', 'draft']);
  assert.match(jobs.build, /permissions:\n {6}contents: read\n {4}steps:/);
  assert.doesNotMatch(jobs.build, /: write|secrets\.|github\.token|GITHUB_TOKEN/);
  assert.match(jobs.build, /persist-credentials: false/);
  assert.doesNotMatch(jobs.draft, /checkout|npm |node /);
  // a draft, which only the owner publishes
  assert.equal(text.match(/gh release create/g)!.length, 1);
  assert.match(jobs.draft, /gh release create [^\n]*--draft /);
  assert.doesNotMatch(text, /--draft=false|gh release edit/);
  assert.match(jobs.draft, /attest-build-provenance@.*\n +with:\n +subject-path: handover\/files\/\*\n/);
  // the files that tools/publish-release.ts looks for
  for (const f of releaseFiles(PKG, '$env:VERSION').all) assert.ok(jobs.build.includes(`"${f}"`), f);
});
