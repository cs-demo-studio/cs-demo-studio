// The real updater library (electron-updater, not a stand-in) with electron/updates.ts, against a
// made-up GitHub on 127.0.0.1: what the library reads from latest.yml must be what the signature
// check compares, and what it downloads must be what is installed.
//   node test/updates-library.test.ts
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { UpdateStatus } from '../src/app/desktop.ts';
import { Updates, type UpdaterLibrary } from '../electron/updates.ts';
import { updateConfigText } from '../tools/write-update-config.ts';
import { tidy } from './tidy.ts';

const require = createRequire(import.meta.url);
const { NsisUpdater } = require('electron-updater/out/NsisUpdater.js');
const { ElectronHttpExecutor } = require('electron-updater/out/electronHttpExecutor.js');

const dir = mkdtempSync(path.join(os.tmpdir(), 'kzds-library-test-'));
const servers: http.Server[] = [];
after(async () => { for (const s of servers) { s.closeAllConnections(); s.close(); } await tidy(dir); });

const PKG = JSON.parse(readFileSync(path.join(import.meta.dirname, '..', 'package.json'), 'utf8'));
const { owner, repo } = PKG.build.publish[0];
const NAME = 'CS-Demo-Studio-Setup-3.3.0.exe';
const INSTALLER = Buffer.alloc(400_000, 'made-up installer ');
const sha = (b: Uint8Array) => createHash('sha512').update(b).digest('base64');
const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const KEYS = [publicKey.export({ type: 'spki', format: 'der' }).toString('base64')];
const YML = `version: 3.3.0\nfiles:\n  - url: ${NAME}\n    sha512: ${sha(INSTALLER)}\n    size: ${INSTALLER.length}\npath: ${NAME}\nsha512: ${sha(INSTALLER)}\nreleaseDate: '2026-12-26T01:02:03.004Z'\n`;

/** A program with the real library whose requests end up at a web server of this test. */
async function program(files: Record<string, string | Buffer>, o: { keys?: string[]; first?: Record<string, string> } = {}) {
  const base = mkdtempSync(path.join(dir, 'p-'));
  const at = `/${owner}/${repo}/releases`;
  const seen: Record<string, number> = {};
  const asked: http.IncomingHttpHeaders[] = [];
  const srv = http.createServer((q, r) => {
    asked.push(q.headers);
    const url = q.url!.split('?')[0];
    if (url === `${at}.atom`) { r.end(`<?xml version="1.0"?><feed><entry><title>3.3.0</title><link href="https://github.com/${owner}/${repo}/releases/tag/v3.3.0"/><content>notes</content></entry></feed>`); return; }
    if (url === `${at}/latest`) { r.end(JSON.stringify({ tag_name: 'v3.3.0' })); return; }
    const name = url.replace(`${at}/download/v3.3.0/`, '');
    // a second answer that is not the first one: what the library got is not what the check gets
    const body = (seen[name] = (seen[name] ?? 0) + 1) === 1 ? o.first?.[name] ?? files[name] : files[name];
    if (body === undefined) { r.statusCode = 404; r.end('Not Found'); return; }
    r.setHeader('Content-Length', Buffer.byteLength(body));
    r.end(body);
  });
  servers.push(srv);
  await new Promise<void>((r) => { srv.listen(0, '127.0.0.1', r); });
  const { port } = srv.address() as AddressInfo;
  const config = path.join(base, 'app-update.yml');
  writeFileSync(config, updateConfigText(PKG.build.publish[0], PKG.name));
  const library = new NsisUpdater(null, {
    version: '3.2.0', name: PKG.name, isPackaged: true, appUpdateConfigPath: config, userDataPath: base, baseCachePath: base,
    whenReady: async () => {}, onQuit() {}, quit() {}, relaunch() {},
  });
  library.logger = null;
  library.httpExecutor = new (class extends ElectronHttpExecutor {
    createRequest(options: http.RequestOptions, callback: (r: http.IncomingMessage) => void) {
      return http.request({ host: '127.0.0.1', port, path: options.path, method: options.method, headers: options.headers }, callback);
    }
    addRedirectHandlers() {}
  })();
  const started: string[][] = [];
  library.spawnLog = async (file: string, args: string[]) => { started.push([file, ...args]); return true; };
  // after this the library asks Electron to quit, which is not here
  library.quitAndInstall = (silent: boolean, run: boolean) => { library.install(silent, run); };
  const states: UpdateStatus[] = [], log: string[] = [];
  const updates = new Updates({
    library: library as UpdaterLibrary, mode: 'installed', current: '3.2.0', keys: o.keys ?? KEYS,
    get: async (url) => { const r = await fetch(url); return { status: r.status, body: new Uint8Array(await r.arrayBuffer()) }; },
    address: (tag, file) => `http://127.0.0.1:${port}${at}/download/${tag}/${file}`, wait: async () => {},
    changed: (s) => { states.push(s); }, log: (level, text) => { log.push(`${level} ${text}`); },
  });
  const until = async (...want: UpdateStatus['state'][]) => {
    for (let i = 0; i < 1500 && !want.includes(updates.status.state); i++) await new Promise((r) => { setTimeout(r, 10); });
    assert.ok(want.includes(updates.status.state), `${updates.status.state}, not ${want}: ${log.join('\n')}`);
  };
  return { updates, library, states, log, started, asked, base, until, pending: path.join(base, `${PKG.name}-updater`, 'pending', NAME) };
}
const good = { 'latest.yml': YML, 'latest.yml.sig': sign(null, Buffer.from(YML), privateKey).toString('base64'), [NAME]: INSTALLER };

test('a signed release goes all the way: found, checked, downloaded, looked at again, started', async () => {
  const p = await program(good);
  p.updates.check();
  await p.until('available');
  assert.equal(p.updates.download(), true);
  await p.until('ready');
  assert.deepEqual(readFileSync(p.pending), INSTALLER);
  assert.equal(await p.updates.fileIsGood(), true);
  p.updates.install();
  assert.deepEqual(p.started, [[p.pending, '--updated', '--force-run']]);
});

test('nothing in the requests tells one copy from another', async () => {
  const p = await program(good);
  p.updates.check();
  await p.until('available');
  p.updates.download();
  await p.until('ready');
  assert.ok(p.asked.length >= 5, `${p.asked.length} requests`);
  // the library keeps its number for this copy here
  const number = readFileSync(path.join(p.base, '.updaterId'), 'utf8').trim();
  assert.match(number, /^[0-9a-f-]{36}$/);
  for (const headers of p.asked) {
    assert.ok(!JSON.stringify(headers).includes(number), JSON.stringify(headers));
    assert.ok(!headers['x-user-staging-id'], 'empty, or not there');
  }
});

test('the same without keys, as in 3.1.0', async () => {
  const p = await program({ 'latest.yml': YML, [NAME]: INSTALLER }, { keys: [] });
  p.updates.check();
  await p.until('available');
  p.updates.download();
  await p.until('ready');
  assert.equal(await p.updates.fileIsGood(), true);
});

test('a file that was swapped on this PC is thrown away and downloaded again', async () => {
  const p = await program(good);
  p.updates.check();
  await p.until('available');
  p.updates.download();
  await p.until('ready');
  writeFileSync(p.pending, Buffer.alloc(INSTALLER.length, 'something else '));
  assert.equal(await p.updates.fileIsGood(), false);
  assert.equal(existsSync(p.pending), false);
  // the library remembers the file it had; it must fetch a new one
  assert.equal(p.updates.download(), true);
  await p.until('ready');
  assert.deepEqual(readFileSync(p.pending), INSTALLER);
  assert.equal(await p.updates.fileIsGood(), true);
});

test('a release that was changed on GitHub is refused, whichever part of it', async () => {
  const evil = Buffer.alloc(400_000, 'evil installer ');
  const yml = YML.replaceAll(sha(INSTALLER), sha(evil));
  // latest.yml and installer replaced: the signature does not fit any more
  const a = await program({ ...good, 'latest.yml': yml, [NAME]: evil });
  a.updates.check();
  await a.until('unsigned');
  assert.equal(a.updates.download(), false);
  // the library is given another latest.yml than the one the signature is checked for
  const b = await program({ ...good, [NAME]: evil }, { first: { 'latest.yml': yml } });
  b.updates.check();
  await b.until('unsigned', 'available');
  assert.equal(b.updates.status.state, 'unsigned');
  assert.match(b.log.join('\n'), /not offered: the updater has the file/);
  // with a second file for the installer to bring along
  const c = await program(good, { first: { 'latest.yml': `${YML}packages:\n  x64:\n    size: 10\n    sha512: ${sha(evil)}\n    path: evil.7z\n` } });
  c.updates.check();
  await c.until('unsigned', 'available');
  assert.equal(c.updates.status.state, 'unsigned');
  // only the installer replaced: it does not fit latest.yml
  const d = await program({ ...good, [NAME]: evil });
  d.updates.check();
  await d.until('available');
  d.updates.download();
  await d.until('available', 'ready');
  for (let i = 0; i < 500 && !d.updates.status.error; i++) await new Promise((r) => { setTimeout(r, 10); });
  assert.deepEqual(d.updates.status, { state: 'available', current: '3.2.0', version: '3.3.0', error: 'The last download failed: the file arrived damaged.' });
});

test('a release without its signature file is not offered', async () => {
  const { 'latest.yml.sig': _gone, ...rest } = good;
  const p = await program(rest);
  p.updates.check();
  await p.until('unsigned');
});

test('what the library reads from the latest.yml of a real release is what the check compares', async () => {
  const { parseUpdateInfo } = require('electron-updater/out/providers/Provider.js');
  const { difference, installerOf, readLatest } = await import('../electron/updatecheck.ts');
  // written by electron-builder 26 for version 3.1.0
  const text = `version: 3.1.0
files:
  - url: CS-Demo-Studio-Setup-3.1.0.exe
    sha512: L9INj3ZeKCb1UiOyyM/4i6cEPlzxNJ+Q0A5wWw1m9LFeZzltBVakqV9dmJ8gNFCyVhZdv3pT8ntkpKfUu58suw==
    size: 113575306
path: CS-Demo-Studio-Setup-3.1.0.exe
sha512: L9INj3ZeKCb1UiOyyM/4i6cEPlzxNJ+Q0A5wWw1m9LFeZzltBVakqV9dmJ8gNFCyVhZdv3pT8ntkpKfUu58suw==
releaseDate: '2026-12-20T20:45:54.828Z'
`;
  assert.equal(difference(parseUpdateInfo(text, 'latest.yml', ''), readLatest(text)), null);
  assert.equal(installerOf(readLatest(text)).size, 113575306);
});
