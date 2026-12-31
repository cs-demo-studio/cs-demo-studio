// Who vouches for a web site (server/authorities.ts): sites whose certificate comes from an authority that only Windows knows,
// as behind a virus scanner that looks into secure connections. Both sites and certificates are made here.
//   node test/authorities.test.ts
import assert from 'node:assert/strict';
import { after, afterEach, beforeEach, mock, test } from 'node:test';
import { mkdtempSync } from 'node:fs';
import https from 'node:https';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import tls from 'node:tls';
import { certificate, type Certificate } from './fake/certificate.ts';
import { tidy } from './tidy.ts';

const dir = mkdtempSync(path.join(os.tmpdir(), 'kzds-authorities-test-'));
after(() => tidy(dir));
Object.assign(process.env, { KZDS_DATA_DIR: dir, KZDS_KZ_OFFLINE: '0' });
const { ask, connectionError } = await import('../server/sources/web.ts');
const { askSite } = await import('../server/clipsite.ts');
const content = await import('../server/content.ts');

const NODES = tls.getCACertificates('default'), read = tls.getCACertificates.bind(tls);
/** What Windows knows in this test, and how often the program has looked. */
let windows: Certificate[] = [], looks = 0;
const said: string[] = [];
const open: https.Server[] = [];
beforeEach(() => {
  windows = [];
  looks = said.length = 0;
  tls.setDefaultCACertificates(NODES);
  mock.method(tls, 'getCACertificates', (which: 'default' | 'system') => { if (which !== 'system') return read(which); looks++; return windows.map((c) => c.pem); });
  for (const how of ['log', 'warn'] as const) mock.method(console, how, (...a: unknown[]) => { said.push(a.map(String).join(' ')); });
});
afterEach(() => {
  mock.restoreAll();
  tls.setDefaultCACertificates(NODES);
  for (const server of open.splice(0)) { server.close(); server.closeAllConnections(); }
});

interface Site { url: string; asked: string[]; connections: number }
/** A site with this certificate, and what it shows of those above it. */
async function site(cert: Certificate, above: Certificate[] = []): Promise<Site> {
  const s: Site = { url: '', asked: [], connections: 0 };
  const server = https.createServer({ key: cert.key.export({ type: 'pkcs8', format: 'pem' }), cert: [cert, ...above].map((c) => c.pem).join('') }, async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    s.asked.push(`${req.method} ${req.url} ${body}`.trim());
    res.end(req.url!.endsWith('.bsp') ? Buffer.concat([Buffer.from([30, 0, 0, 0]), Buffer.alloc(60)]) : '{"name":"jean"}');
  });
  server.on('connection', () => { s.connections++; });
  open.push(server);
  await new Promise<void>((r) => { server.listen(0, '127.0.0.1', r); });
  s.url = `https://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return s;
}
const get = async (s: Site): Promise<number> => { const r = await ask(`${s.url}/list`, { signal: AbortSignal.timeout(5_000), local: '127.0.0.1' }); r.body.resume(); return r.status; };
const code = (err: unknown): string => (err as NodeJS.ErrnoException).code!;
/** The certificates that count now and did not at the start, by their place in the list of Windows. */
const added = (): number[] => {
  const line = (pem: string): string => pem.replace(/\s/g, ''), at = new Map(windows.map((c, i) => [line(c.pem), i])), before = new Set(NODES.map(line));
  return read('default').map(line).filter((l) => !before.has(l)).map((l) => at.get(l) ?? -1).sort();
};

test('an authority that nobody knows: the site is asked once, and the sentence says what the reason can be', async () => {
  const s = await site(certificate('127.0.0.1', { by: certificate('Nobody knows me'), site: true }));
  const err = await get(s).catch((e: unknown) => e);
  assert.match(code(err), /^UNABLE_TO_/);
  assert.equal(connectionError(err, 'clips.test'), 'The program does not trust the connection to clips.test, because its security certificate was not accepted. The reason can be a mistake of the site, a wrong date or time on this PC, or a virus scanner or network that looks into secure connections.');
  assert.deepEqual([s.connections, s.asked, looks, said], [1, [], 1, []]);
});

test('Windows knows the authority: the request gets through, and from then on every one does at once', async () => {
  const scanner = certificate('Scanner Root'), one = await site(certificate('127.0.0.1', { by: scanner, site: true })), two = await site(certificate('127.0.0.1', { by: scanner, site: true }));
  windows = [certificate('Something else'), scanner];
  assert.equal(await get(one), 200);
  assert.deepEqual([one.connections, one.asked, looks], [2, ['GET /list'], 1]);
  assert.deepEqual(said, ['[web] a certificate was not accepted: 2 more authorities that Windows knows count from now on']);
  assert.deepEqual([await get(one), await get(two), one.connections, two.connections, looks], [200, 200, 3, 1, 1]);
});

test('nothing in the list of Windows is new: the site is not asked a second time', async () => {
  // (Windows has the same certificates, with other line breaks)
  windows = NODES.slice(0, 5).map((pem) => ({ ...certificate('x'), pem: `${pem.trim().replace(/\n/g, '\r\n')}\n\n` }));
  const s = await site(certificate('127.0.0.1', { by: certificate('Nobody knows me'), site: true }));
  for (let i = 1; i <= 2; i++) {
    assert.match(await get(s).catch(code) as string, /^UNABLE_TO_/);
    assert.deepEqual([s.connections, looks, added(), said], [i, i, [], []]);
  }
});

test('several requests at the same time: all of them get through', async () => {
  const scanner = certificate('Scanner Root'), s = await site(certificate('127.0.0.1', { by: scanner, site: true }));
  windows = [scanner];
  assert.deepEqual(await Promise.all(Array.from({ length: 6 }, () => get(s))), Array(6).fill(200));
  assert.equal(said.length, 1);
});

test('Node knows the authority of a site: the list of Windows is not looked at', async () => {
  const known = certificate('Known to Node'), s = await site(certificate('127.0.0.1', { by: known, site: true }));
  tls.setDefaultCACertificates([...NODES, known.pem]);
  assert.deepEqual([await get(s), s.connections, looks], [200, 1, 0]);
});

test('of the list of Windows only authorities count, and only roots that are valid now', async () => {
  // As Windows has it for the authority of the clip site: an expired certificate with the name and the key of the real one,
  // signed by another root. The program's own Node takes the first with the right name.
  const root = certificate('The Root'), other = certificate('Another Root'), scanner = certificate('Scanner Root'), { key } = root;
  const between = certificate('The Root', { key, by: other }), expired = certificate('The Root', { key, by: other, days: [-900, -10] }), old = certificate('The Root', { key, days: [-900, -10] }), later = certificate('The Root', { key, days: [10, 900] });
  // (and one that somebody trusts for a box in their own network: it may not vouch for other sites)
  const box = certificate('A box at home', { site: true });
  windows = [expired, old, later, between, { ...root, pem: 'no certificate' }, box, root, scanner];
  const s = await site(certificate('127.0.0.1', { by: scanner, site: true }));
  assert.equal(await get(s), 200);
  assert.deepEqual(added(), [6, 7]);
  assert.equal(await get(await site(certificate('127.0.0.1', { by: root, site: true }))), 200);
  // (plain Node would refuse this anyway, the program's own Node would not)
  assert.notEqual(await get(await site(certificate('127.0.0.1', { by: box, site: true }))).catch(code), 200);
});

test('a site whose own certificate is wrong stays wrong, whoever has signed it', async () => {
  const scanner = certificate('Scanner Root');
  windows = [scanner];
  const expired = await site(certificate('127.0.0.1', { by: scanner, site: true, days: [-30, -1] })), unnamed = await site(certificate('127.0.0.1', { by: scanner }));
  assert.equal(await get(expired).catch(code), 'CERT_HAS_EXPIRED');
  assert.equal(await get(unnamed).catch(code), 'ERR_TLS_CERT_ALTNAME_INVALID');
  assert.deepEqual([expired.asked, unnamed.asked], [[], []]);
  assert.match(connectionError(Object.assign(new Error('made up'), { code: 'ERR_TLS_CERT_ALTNAME_INVALID' }), 'clips.test')!, /certificate was not accepted/);
});

test('the list of Windows cannot be read: the log says so, and the connection stays refused', async () => {
  const s = await site(certificate('127.0.0.1', { by: certificate('Scanner Root'), site: true }));
  mock.method(tls, 'getCACertificates', (which: string) => { if (which === 'system') throw new Error('made up'); return NODES; });
  assert.match(await get(s).catch(code) as string, /^UNABLE_TO_/);
  assert.deepEqual([s.connections, said], [1, ['[web] the authorities of Windows could not be read: Error: made up']]);
});

test('the clip site behind such a scanner: what is sent arrives, and once', async (t) => {
  const scanner = certificate('Scanner Root'), s = await site(certificate('127.0.0.1', { by: scanner, site: true }));
  windows = [scanner];
  process.env.KZDS_SITE = s.url;
  t.after(() => { delete process.env.KZDS_SITE; });
  assert.deepEqual(await askSite('POST', '/api/clips', { json: { title: 'made up' } }), { status: 200, body: { name: 'jean' } });
  assert.deepEqual(s.asked, ['POST /api/clips {"title":"made up"}']);
});

test('the files of a game server too', async () => {
  const scanner = certificate('Scanner Root'), s = await site(certificate('127.0.0.1', { by: scanner, site: true }));
  windows = [scanner];
  const maps = ['maps/one.bsp', 'maps/two.bsp', 'maps/three.bsp'], job = content.startContentJob(`${s.url}/cstrike`, maps.map((m) => ({ path: m, name: m })), async () => false, { allowLocal: true });
  assert.ok(typeof job === 'object', String(job));
  await content.contentJobFinished(job.id);
  assert.deepEqual([job.fetched.map((f) => f.path).sort(), job.failed, s.asked.sort()], [[...maps].sort(), [], maps.map((m) => `GET /cstrike/${m}`).sort()]);
});
