// Updates of the installed program: the maker's signature (electron/updatecheck.ts), the states the
// splash and Settings show (electron/updates.ts) and the sentences (electron/updatetext.ts). The
// updater library and GitHub are made up; nothing here reaches the network.
//   node test/updates.test.ts
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createHash, generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkRelease, difference, hashFile, installerOf, MISSING_WAITS_MS, readLatest, signatureIsGood, smallFiles, type Verdict } from '../electron/updatecheck.ts';
import { UPDATE_KEYS } from '../electron/updatekeys.ts';
import { Updates, type UpdateParts, type UpdaterLibrary } from '../electron/updates.ts';
import { downloadProblem, signatureProblem, updateProblem } from '../electron/updatetext.ts';
import type { UpdateStatus } from '../src/app/desktop.ts';
import { tidy } from './tidy.ts';

const dir = mkdtempSync(path.join(os.tmpdir(), 'kzds-updates-test-'));
after(() => tidy(dir));
const later = (ms = 0) => new Promise<void>((r) => { setTimeout(r, ms); });

// ------------------------------------------------------------------ a made-up release

const INSTALLER = Buffer.alloc(5000, 7);
const sha = (b: Uint8Array) => createHash('sha512').update(b).digest('base64');
const NAME = 'Studio-Setup-3.3.0.exe';
/** latest.yml as electron-builder writes it. */
const latest = (o: { version?: string; name?: string; sha512?: string; size?: number } = {}) => {
  const { version = '3.3.0', name = NAME, sha512 = sha(INSTALLER), size = INSTALLER.length } = o;
  return `version: ${version}\nfiles:\n  - url: ${name}\n    sha512: ${sha512}\n    size: ${size}\npath: ${name}\nsha512: ${sha512}\nreleaseDate: '2026-12-26T01:02:03.004Z'\n`;
};
/** What the updater library makes of that file. */
const found = (o: Parameters<typeof latest>[0] = {}) => {
  const { version = '3.3.0', name = NAME, sha512 = sha(INSTALLER), size = INSTALLER.length } = o;
  return { tag: `v${version}`, version, files: [{ url: name, sha512, size }], path: name, sha512, releaseDate: '2026-12-26T01:02:03.004Z', releaseName: 'x', releaseNotes: '<p>x</p>' };
};
const pair = () => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  return { line: publicKey.export({ type: 'spki', format: 'der' }).toString('base64'), privateKey };
};
const main = pair(), spare = pair(), stranger = pair();
const KEYS = [main.line, spare.line];
const signed = (text: string, by: { privateKey: KeyObject } = main) => sign(null, Buffer.from(text), by.privateKey).toString('base64') + '\n';

/** GitHub: the files of releases by "<tag>/<file>". A number is an HTTP status, an Error a request
 *  that fails; a list gives its answers one after the other. */
type Answer = string | Uint8Array | number | Error;
function github(files: Record<string, Answer | Answer[]>) {
  const asked: string[] = [];
  const waits: number[] = [];
  return {
    asked, waits,
    address: (tag: string, file: string) => `${tag}/${file}`,
    wait: async (ms: number) => { waits.push(ms); },
    get: async (url: string) => {
      asked.push(url);
      const f = files[url] ?? 404;
      const a = Array.isArray(f) ? (f.length > 1 ? f.shift()! : f[0]) : f;
      if (a instanceof Error) throw a;
      return typeof a === 'number' ? { status: a, body: new Uint8Array() } : { status: 200, body: Buffer.from(a as string) };
    },
  };
}
async function judge(files: Record<string, Answer | Answer[]>, o: { info?: ReturnType<typeof found>; keys?: string[] } = {}): Promise<Verdict & { waits: number[] }> {
  const g = github(files);
  const v = await checkRelease(o.info ?? found(), { keys: o.keys ?? KEYS, get: g.get, address: (f) => g.address('v3.3.0', f), wait: g.wait });
  return { ...v, waits: g.waits };
}

// ------------------------------------------------------------------ the signature

test('a release signed with the main or the spare key is taken', async () => {
  for (const by of [main, spare]) {
    const v = await judge({ 'v3.3.0/latest.yml': latest(), 'v3.3.0/latest.yml.sig': signed(latest(), by) });
    assert.deepEqual(v, { kind: 'signed', file: { version: '3.3.0', name: NAME, size: 5000, sha512: sha(INSTALLER) }, waits: [] });
  }
});

test('a signature by another key, over other bytes or that is none is refused', async () => {
  const yml = latest();
  for (const [why, files] of Object.entries({
    'another key': { 'v3.3.0/latest.yml': yml, 'v3.3.0/latest.yml.sig': signed(yml, stranger) },
    'one byte changed': { 'v3.3.0/latest.yml': yml + ' ', 'v3.3.0/latest.yml.sig': signed(yml) },
    'other line endings': { 'v3.3.0/latest.yml': yml.replaceAll('\n', '\r\n'), 'v3.3.0/latest.yml.sig': signed(yml) },
    'the signature of an older release': { 'v3.3.0/latest.yml': yml, 'v3.3.0/latest.yml.sig': signed(latest({ version: '3.2.0' })) },
    'an empty signature': { 'v3.3.0/latest.yml': yml, 'v3.3.0/latest.yml.sig': '' },
    'a web page': { 'v3.3.0/latest.yml': yml, 'v3.3.0/latest.yml.sig': '<html>Not Found</html>' },
    'half a signature': { 'v3.3.0/latest.yml': yml, 'v3.3.0/latest.yml.sig': signed(yml).slice(0, 40) },
  } as Record<string, Record<string, string>>)) {
    assert.equal((await judge(files)).kind, 'not signed', why);
  }
  // keys that cannot be read let nothing through
  const good = { 'v3.3.0/latest.yml': yml, 'v3.3.0/latest.yml.sig': signed(yml) };
  assert.equal((await judge(good, { keys: ['not a key'] })).kind, 'not signed');
  assert.equal((await judge(good, { keys: ['not a key', main.line] })).kind, 'signed');
  // a key of another kind
  const ec = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  assert.equal(signatureIsGood(Buffer.from(yml), signed(yml), [ec.publicKey.export({ type: 'spki', format: 'der' }).toString('base64')]), false);
});

test('what the updater is about to use must be what is signed', async () => {
  const files = { 'v3.3.0/latest.yml': latest(), 'v3.3.0/latest.yml.sig': signed(latest()) };
  const other = sha(Buffer.from('other'));
  const cases: [string, object][] = [
    ['another hash', found({ sha512: other })],
    ['another size', found({ size: 1 })],
    ['another name', found({ name: 'Other-Setup-3.3.0.exe' })],
    ['another version', found({ version: '9.9.9' })],
    ['a hash in the list only', { ...found(), files: [{ url: NAME, sha512: other, size: 5000 }] }],
    ['a second file before it', { ...found(), files: [{ url: 'x64.exe', sha512: other, size: 5 }, ...found().files] }],
    ['a second file after it', { ...found(), files: [...found().files, { url: 'studio-x64.exe', sha512: other, size: 5 }] }],
    ['a second file next to the installer', { ...found(), packages: { x64: { path: 'evil.7z', sha512: other } } }],
    ['administrator rights', { ...found(), files: [{ ...found().files[0], isAdminRightsRequired: true }] }],
    ['no list of files', { ...found(), files: undefined }],
  ];
  for (const [why, info] of cases) assert.equal((await judge(files, { info: info as never })).kind, 'not signed', why);
  assert.equal(difference(found(), readLatest(latest())), null);
});

test('a missing signature is asked for again before it counts as missing', async () => {
  const yml = latest();
  const never = await judge({ 'v3.3.0/latest.yml': yml });
  assert.equal(never.kind, 'not signed');
  assert.deepEqual(never.waits, MISSING_WAITS_MS);
  const late = await judge({ 'v3.3.0/latest.yml': yml, 'v3.3.0/latest.yml.sig': [404, 404, signed(yml)] });
  assert.equal(late.kind, 'signed');
  assert.equal(late.waits.length, 2);
});

test('no connection, a server error or a missing latest.yml is a failed check and no accusation', async () => {
  const yml = latest(), sig = signed(yml);
  for (const [why, files] of Object.entries({
    'no connection': { 'v3.3.0/latest.yml': new Error('net::ERR_INTERNET_DISCONNECTED'), 'v3.3.0/latest.yml.sig': sig },
    'no connection for the signature': { 'v3.3.0/latest.yml': yml, 'v3.3.0/latest.yml.sig': new Error('net::ERR_CONNECTION_RESET') },
    'GitHub is busy': { 'v3.3.0/latest.yml': 503, 'v3.3.0/latest.yml.sig': 503 },
    'too many requests': { 'v3.3.0/latest.yml': yml, 'v3.3.0/latest.yml.sig': 429 },
    'nothing there yet': {},
  } as Record<string, Record<string, Answer>>)) {
    const v = await judge(files);
    assert.equal(v.kind, 'failed', why);
    assert.match(signatureProblem((v as { error: Error }).error), /^(GitHub did not answer\. The program tries again later\.|no internet connection\.)$/, why);
  }
  // signed by the maker, but this version cannot read it
  assert.equal((await judge({ 'v3.3.0/latest.yml': 'a: b\n', 'v3.3.0/latest.yml.sig': signed('a: b\n') })).kind, 'failed');
});

test('fetching the two files: nothing large, nothing endless, and "not found" is what it is', async () => {
  const at = (r: () => Response) => smallFiles(async (_url, init) => {
    assert.deepEqual([init.cache, init.credentials], ['no-store', 'omit'], 'nothing is kept, and nobody is told who asks');
    return r();
  })('https://x/latest.yml');
  assert.deepEqual(await at(() => new Response('version: 1')), { status: 200, body: Buffer.from('version: 1') });
  assert.deepEqual(await at(() => new Response(null)), { status: 200, body: Buffer.alloc(0) });
  // GitHub's page for a missing file has 225 KB
  assert.deepEqual(await at(() => new Response('x'.repeat(225_815), { status: 404 })), { status: 404, body: new Uint8Array() });
  let sent = 0;
  const endless = () => new Response(new ReadableStream({ pull(c) { sent++; c.enqueue(new Uint8Array(50_000)); } }));
  await assert.rejects(at(endless), /too large/);
  assert.ok(sent < 10);
  const slow = smallFiles((_url, init) => new Promise((_r, reject) => { init.signal!.addEventListener('abort', () => reject(init.signal!.reason)); }), 30);
  const err = await slow('https://x/latest.yml').catch((e: unknown) => e);
  assert.equal(signatureProblem(err), 'GitHub did not answer. The program tries again later.');
});

test('latest.yml is read the way electron-builder writes it', () => {
  const l = readLatest(latest().replaceAll('\n', '\r\n'));
  assert.deepEqual(l, { version: '3.3.0', files: [{ url: NAME, sha512: sha(INSTALLER), size: '5000' }], path: NAME, sha512: sha(INSTALLER) });
  assert.deepEqual(installerOf(l), { version: '3.3.0', name: NAME, size: 5000, sha512: sha(INSTALLER) });
  assert.equal(readLatest(latest({ name: "'It''s-3.3.0.exe'" })).path, "It's-3.3.0.exe");
  for (const bad of ['', 'version: 3.3\nfiles:\n  - url: a.exe\n', 'version: 3.3.0\n', latest() + 'version: 9.9.9\n', 'version: 3.3.0\nfiles:\n    url: a.exe\n']) assert.throws(() => readLatest(bad), JSON.stringify(bad));
  for (const bad of [latest({ sha512: 'x' }), latest({ size: 0 }), latest({ name: 'a.zip' }), latest().replace('path:', `  - url: b.exe\n    sha512: ${sha(INSTALLER)}\n    size: 3\npath:`)]) assert.throws(() => installerOf(readLatest(bad)));
});

test('the keys in this program can be read, and there are none or at least two', () => {
  assert.ok(UPDATE_KEYS.length !== 1, 'a main key needs a spare one');
  assert.equal(new Set(UPDATE_KEYS).size, UPDATE_KEYS.length);
  for (const k of UPDATE_KEYS) assert.match(k, /^MCowBQYDK2VwAyEA[A-Za-z0-9+/]{43}=$/);
  assert.match(main.line, /^MCowBQYDK2VwAyEA[A-Za-z0-9+/]{43}=$/); // what such a key looks like
});

// ------------------------------------------------------------------ the states

class Library extends EventEmitter implements UpdaterLibrary {
  autoDownload = true;
  autoInstallOnAppQuit = true;
  disableWebInstaller = false;
  requestHeaders: Record<string, string> | null = null;
  checks = 0;
  downloads = 0;
  installs: unknown[][] = [];
  /** What GitHub answers to a check: an event and its argument. */
  answer: [string, unknown] | null = ['update-available', found()];
  checkForUpdates() {
    this.checks++;
    this.emit('checking-for-update');
    const a = this.answer;
    if (!a) return new Promise(() => {}); // no answer, ever
    this.emit(...a);
    return a[0] === 'error' ? Promise.reject(a[1]) : Promise.resolve();
  }
  downloadUpdate() { this.downloads++; return new Promise<void>(() => {}); }
  quitAndInstall(...a: unknown[]) { this.installs.push(a); }
}
/** What the errors of a real check look like. */
const OFFLINE = new Error('net::ERR_INTERNET_DISCONNECTED');

function program(o: Partial<UpdateParts> & { files?: Record<string, Answer | Answer[]> } = {}) {
  const lib = new Library();
  const states: UpdateStatus[] = [];
  const log: string[] = [];
  const g = github(o.files ?? { 'v3.3.0/latest.yml': latest(), 'v3.3.0/latest.yml.sig': signed(latest()) });
  const updates = new Updates({
    library: lib, mode: 'installed', current: '3.2.0', keys: KEYS, get: g.get, address: g.address, wait: g.wait,
    changed: (s) => states.push({ ...s }), log: (level, t) => log.push(`${level} ${t}`), ...o,
  });
  return { lib, states, log, g, updates, names: () => states.map((s) => s.state) };
}
const setup = (name: string, bytes: Uint8Array = INSTALLER) => { const f = path.join(dir, name); writeFileSync(f, bytes); return f; };

test('a signed update: offered after the check, downloaded and installed only when asked', async () => {
  const p = program();
  assert.equal(p.lib.autoDownload, false);
  assert.equal(p.lib.autoInstallOnAppQuit, false);
  assert.equal(p.lib.disableWebInstaller, true);
  assert.deepEqual(p.updates.status, { state: 'idle', current: '3.2.0' });
  p.updates.check();
  assert.equal(p.updates.status.state, 'checking');
  assert.equal(p.updates.download(), false, 'nothing can be downloaded before the signature is checked');
  await later(5);
  assert.deepEqual(p.updates.status, { state: 'available', current: '3.2.0', version: '3.3.0' });
  assert.deepEqual(p.g.asked, ['v3.3.0/latest.yml', 'v3.3.0/latest.yml.sig']);
  assert.equal(p.lib.downloads, 0);
  assert.equal(p.updates.download(), true);
  p.lib.emit('download-progress', { percent: 40 });
  assert.deepEqual(p.updates.status, { state: 'downloading', current: '3.2.0', version: '3.3.0', percent: 40 });
  assert.equal(p.updates.download(), false);
  const file = setup('good.exe');
  p.lib.emit('update-downloaded', { version: '3.3.0', downloadedFile: file });
  assert.equal(p.updates.status.state, 'ready');
  assert.equal(await p.updates.fileIsGood(), true);
  assert.deepEqual(p.names(), ['checking', 'available', 'downloading', 'downloading', 'ready']);
  p.updates.check(); // would hide "Restart and update"
  assert.equal(p.lib.checks, 1);
  p.updates.install();
  assert.deepEqual(p.lib.installs, [[false, true]]);
});

test('an update without a good signature is not offered, whatever is pressed', async () => {
  for (const files of [{ 'v3.3.0/latest.yml': latest() }, { 'v3.3.0/latest.yml': latest(), 'v3.3.0/latest.yml.sig': signed(latest(), stranger) }] as Record<string, string>[]) {
    const p = program({ files });
    p.updates.check();
    await later(5);
    assert.deepEqual(p.updates.status, { state: 'unsigned', current: '3.2.0', version: '3.3.0' });
    assert.equal(p.updates.download(), false);
    assert.equal(p.lib.downloads, 0);
    assert.match(p.log.join('\n'), /error version "3\.3\.0" \(v3\.3\.0\) is not offered: /);
    // it is looked at again, and a signature that has come since then counts
    p.updates.check();
    assert.equal(p.lib.checks, 2);
    await later(5);
  }
});

test('the text of an unsigned version is not shown to anybody', async () => {
  const version = '9.9.9-call.0800.123456';
  const p = program({ files: {} });
  p.lib.answer = ['update-available', { ...found({ version }), tag: '../../x' }];
  p.updates.check();
  await later(5);
  assert.deepEqual(p.updates.status.state, 'error');
  assert.ok(p.g.asked.every((u) => u.startsWith(`v${version}/`)), p.g.asked.join(' '));
  const q = program({ files: { [`v${version}/latest.yml`]: latest({ version }) } });
  q.lib.answer = p.lib.answer;
  q.updates.check();
  await later(5);
  assert.deepEqual(q.updates.status, { state: 'unsigned', current: '3.2.0', version: '9.9.9' });
});

test('a newer version without a signature takes the place of one that was offered', async () => {
  const p = program({ files: { 'v3.3.0/latest.yml': latest(), 'v3.3.0/latest.yml.sig': signed(latest()), 'v3.4.0/latest.yml': latest({ version: '3.4.0' }), 'v3.4.0/latest.yml.sig': signed(latest({ version: '3.4.0' }), stranger) } });
  p.updates.check();
  await later(5);
  assert.equal(p.updates.status.state, 'available');
  // the library now has 3.4.0 in hand: "Download update" must not fetch it
  p.lib.answer = ['update-available', found({ version: '3.4.0' })];
  p.updates.check();
  assert.equal(p.updates.download(), false);
  await later(5);
  assert.deepEqual(p.updates.status, { state: 'unsigned', current: '3.2.0', version: '3.4.0' });
  assert.equal(p.updates.download(), false);
  // a check without a connection does not bring the old offer back either
  p.lib.answer = ['error', OFFLINE];
  p.updates.check();
  assert.equal(p.updates.status.state, 'error');
  assert.equal(p.updates.download(), false);
});

test('without keys everything is as it was, and the log says so', async () => {
  const p = program({ keys: [], files: {} });
  p.updates.check();
  assert.deepEqual(p.updates.status, { state: 'available', current: '3.2.0', version: '3.3.0' });
  assert.deepEqual(p.g.asked, []);
  assert.match(p.log[0], /signatures of updates are not checked/);
  assert.equal(p.updates.download(), true);
  p.lib.emit('update-downloaded', { version: '3.3.0', downloadedFile: setup('nokeys.exe', Buffer.from('anything')) });
  assert.equal(await p.updates.fileIsGood(), true);
});

test('a file that was changed after the download is not installed, and deleted', async () => {
  const p = program();
  p.updates.check();
  await later(5);
  p.updates.download();
  const file = setup('changed.exe', Buffer.concat([INSTALLER, Buffer.from('!')]));
  p.lib.emit('update-downloaded', { version: '3.3.0', downloadedFile: file });
  assert.equal(await p.updates.fileIsGood(), false);
  assert.deepEqual(p.updates.status, { state: 'available', current: '3.2.0', version: '3.3.0', error: 'The downloaded file was changed on this PC, so it was not installed.' });
  assert.equal(existsSync(file), false);
  assert.equal(p.updates.download(), true, 'it can be downloaded again');
  // the same size, one byte different
  const swapped = Buffer.from(INSTALLER);
  swapped[100] = 1;
  p.lib.emit('update-downloaded', { version: '3.3.0', downloadedFile: setup('swapped.exe', swapped) });
  assert.equal(await p.updates.fileIsGood(), false);
});

test('a downloaded file that a virus scanner took away is said, with and without keys', async () => {
  for (const keys of [KEYS, []]) {
    const p = program({ keys });
    p.updates.check();
    await later(5);
    p.updates.download();
    const file = setup('gone.exe');
    p.lib.emit('update-downloaded', { version: '3.3.0', downloadedFile: file });
    rmSync(file);
    assert.equal(await p.updates.fileIsGood(), false);
    assert.match(p.updates.status.error!, /gone.*virus scanner/);
    assert.equal(p.updates.status.state, 'available');
  }
});

test('a file nobody asked for is not offered', async () => {
  const p = program({ keys: [] });
  p.lib.emit('update-available', { version: '3.3.0' });
  p.lib.emit('update-downloaded', { version: '3.3.0', downloadedFile: setup('unasked.exe') });
  assert.equal(p.updates.status.state, 'available');
});

test('a version that is not the signed one is not installed', async () => {
  const p = program();
  p.updates.check();
  await later(5);
  p.updates.download();
  p.lib.emit('update-downloaded', { version: '9.9.9', downloadedFile: setup('other.exe') });
  assert.equal(p.updates.status.state, 'available');
  assert.equal(await p.updates.fileIsGood(), false);
});

test('a download that fails says why and can be tried again', async () => {
  const p = program();
  p.updates.check();
  await later(5);
  p.updates.download();
  p.lib.emit('download-progress', { percent: 40 });
  p.lib.emit('error', new Error('net::ERR_CONNECTION_RESET'));
  assert.deepEqual(p.updates.status, { state: 'available', current: '3.2.0', version: '3.3.0', error: 'The last download failed: the connection to GitHub broke off.' });
  assert.equal(p.updates.download(), true);
  assert.equal(p.updates.status.error, undefined);
  assert.equal(p.lib.downloads, 2);
});

test('a download that stands still says so, and goes on when something arrives', async () => {
  const p = program({ stallMs: 30 });
  p.updates.check();
  await later(5);
  p.updates.download();
  p.lib.emit('download-progress', { percent: 12 });
  await later(60);
  assert.deepEqual(p.updates.status, { state: 'downloading', current: '3.2.0', version: '3.3.0', percent: 12, stalled: true });
  p.lib.emit('download-progress', { percent: 13 });
  assert.equal(p.updates.status.stalled, undefined);
  p.lib.emit('update-downloaded', { version: '3.3.0', downloadedFile: setup('slow.exe') });
  await later(60);
  assert.equal(p.updates.status.state, 'ready');
});

test('a check that gets no answer ends, and a late answer still counts', async () => {
  const p = program({ checkMs: 30 });
  p.lib.answer = null;
  p.updates.check();
  p.updates.check(); // one at a time
  assert.equal(p.lib.checks, 1);
  await later(60);
  assert.deepEqual(p.updates.status, { state: 'error', current: '3.2.0', error: 'GitHub did not answer. The program tries again later.' });
  p.lib.emit('update-available', found());
  await later(5);
  assert.equal(p.updates.status.state, 'available');
});

test('a later check without a connection does not take the offer away', async () => {
  const p = program();
  p.updates.check();
  await later(5);
  p.lib.answer = ['error', OFFLINE];
  p.updates.check();
  assert.equal(p.updates.status.state, 'available');
  assert.equal(p.updates.download(), true);
  const q = program();
  q.lib.answer = ['error', OFFLINE];
  q.updates.check();
  assert.deepEqual(q.updates.status, { state: 'error', current: '3.2.0', error: 'no internet connection.' });
  await later(5);
  assert.equal(q.updates.status.state, 'error');
});

test('an old answer about a signature does not count once something else is known', async () => {
  let release = (): void => {};
  const p = program({ checkMs: 20, wait: () => new Promise((r) => { release = r; }), files: { 'v3.3.0/latest.yml': latest(), 'v3.3.0/latest.yml.sig': [404, signed(latest())] } });
  p.updates.check();
  await later(5);
  assert.equal(p.updates.status.state, 'checking');
  p.lib.emit('update-not-available', {});
  assert.equal(p.updates.status.state, 'none');
  release();
  await later(5);
  assert.equal(p.updates.status.state, 'none');
  assert.equal(p.updates.download(), false);
});

test('the portable copy checks and offers nothing to download by itself', async () => {
  const p = program({ mode: 'portable' });
  p.updates.check();
  await later(5);
  assert.deepEqual(p.updates.status, { state: 'available', current: '3.2.0', version: '3.3.0', portable: true });
  assert.equal(p.updates.download(), false);
  assert.equal(p.lib.downloads, 0);
});

test('development and test runs ask nobody', () => {
  const p = program({ mode: 'off' });
  p.updates.check();
  assert.equal(p.lib.checks, 0);
  assert.equal(p.lib.autoDownload, false);
  assert.deepEqual(p.states, [{ state: 'dev', current: '3.2.0' }]);
});

test('an installer that was not started is said', async () => {
  const p = program();
  p.updates.check();
  await later(5);
  p.updates.download();
  p.lib.emit('update-downloaded', { version: '3.3.0', downloadedFile: setup('blocked.exe') });
  p.lib.emit('error', new Error("No update filepath provided, can't quit and install"));
  assert.equal(p.updates.status.state, 'ready');
  p.updates.installFailed();
  assert.deepEqual(p.updates.status, { state: 'available', current: '3.2.0', version: '3.3.0', error: 'It could not be installed.' });
  p.updates.installFailed();
  assert.equal(p.states.at(-1)!.state, 'available');
});

test('size and hash of a file are those in latest.yml', async () => {
  assert.deepEqual(await hashFile(setup('hash.exe')), { sha512: sha(INSTALLER), size: 5000 });
  await assert.rejects(hashFile(path.join(dir, 'none.exe')), /ENOENT/);
});

// ------------------------------------------------------------------ the sentences

test('why a download failed is said in words', () => {
  const code = (c: string, m: string) => Object.assign(new Error(m), { code: c });
  for (const [err, said] of [
    [new Error('net::ERR_NAME_NOT_RESOLVED'), 'the internet connection was lost.'],
    [new Error('net::ERR_HTTP2_PROTOCOL_ERROR'), 'the connection to GitHub broke off.'],
    [new Error('Request has been aborted by the server'), 'the connection to GitHub broke off.'],
    [code('ENOSPC', 'ENOSPC: no space left on device, write'), 'the disk is full.'],
    [new Error('ENOSPC: no space left on device, write'), 'the disk is full.'],
    [code('EPERM', "EPERM: operation not permitted, rename 'a' -> 'b'"), 'Windows did not let the program save the file. Often a virus scanner is the reason.'],
    [code('ERR_CHECKSUM_MISMATCH', 'sha512 checksum mismatch, expected x, got y'), 'the file arrived damaged.'],
    [new Error('Cannot download "https://github.com/x/y.exe", status 404: Not Found'), 'GitHub did not give the file out. Try again later.'],
    [Object.assign(new Error('503 Service Unavailable'), { statusCode: 503 }), 'GitHub did not give the file out. Try again later.'],
    [new Error('something else'), 'unexpected error.'],
    [undefined, 'unexpected error.'],
  ] as const) assert.equal(downloadProblem(err), said, String(err));
});

test('why a check failed is said as before', () => {
  assert.deepEqual(updateProblem(new Error('net::ERR_INTERNET_DISCONNECTED')), { state: 'error', text: 'no internet connection.' });
  assert.deepEqual(updateProblem(new Error('net::ERR_CONNECTION_REFUSED')), { state: 'error', text: 'GitHub did not answer. The program tries again later.' });
  assert.deepEqual(updateProblem(new Error('Request timed out')), { state: 'error', text: 'GitHub did not answer. The program tries again later.' });
  assert.deepEqual(updateProblem(Object.assign(new Error('x'), { code: 'ERR_UPDATER_CHANNEL_FILE_NOT_FOUND' })), { state: 'none' });
  assert.equal(signatureProblem(Object.assign(new Error('HTTP 404 for latest.yml'), { statusCode: 404 })), 'GitHub did not answer. The program tries again later.');
});
