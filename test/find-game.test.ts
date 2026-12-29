// Finding the game (server/gamedir.ts, POST /api/game), with made-up folders and a made-up registry: Steam
// libraries, a copy that some installer put anywhere, folders with letters that a console loses, later games
// that are not 1.6, and what somebody means who picks a folder near the game.
//   node test/find-game.test.ts
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, unlinkSync, writeFileSync } from 'node:fs';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { tidy } from './tidy.ts';

// (Windows may give the name of the temporary folder in its short form)
const root = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'kzds-find-test-')));
after(() => tidy(root));
const at = (...parts: string[]): string => path.join(root, ...parts);
const folder = (...parts: string[]): string => { mkdirSync(at(...parts), { recursive: true }); return at(...parts); };
/** A folder with Counter-Strike 1.6 in it. */
function game(...parts: string[]): string {
  folder(...parts, 'cstrike', 'maps');
  folder(...parts, 'valve', 'models');
  writeFileSync(at(...parts, 'cstrike', 'liblist.gam'), 'game "Counter-Strike"');
  return at(...parts);
}

// where the program looks while a test says so, and where it keeps its settings
const LATER = at('later', 'Half-Life');
process.env.KZDS_DATA_DIR = at('data');
process.env.KZDS_GAME_DIRS = LATER;
delete process.env.CS16_DIR;
const { detectGameDir, findGameDirs, gameNear, isGameDir, isLaterGame, registry, valuesIn } = await import('../server/gamedir.ts');
delete process.env.KZDS_GAME_DIRS;

// nothing of this PC is looked at
const looked: string[] = [], realStat = fs.promises.stat;
fs.promises.stat = ((p: string, ...a: []) => {
  looked.push(String(p));
  return path.normalize(String(p)).toLowerCase().startsWith(root.toLowerCase()) ? realStat.call(fs.promises, p, ...a) : Promise.reject(Object.assign(new Error('not there'), { code: 'ENOENT' }));
}) as typeof realStat;

const realQuery = registry.query;
/** The registry: values by "key|name". What a console makes of a value stands in `lost`. */
let values: Record<string, string | string[]> = {}, lost: Record<string, string> = {}, asked: string[] = [];
registry.query = async (words, utf8 = false) => {
  const [key, ...rest] = words, name = rest.at(-1)!;
  asked.push(`${rest.includes('/s') ? 'all of ' : ''}${key}|${name}${utf8 ? ' utf8' : ''}`);
  const v = (!utf8 && lost[`${key}|${name}`]) || values[`${key}|${name}`];
  return v ? [v].flat().map((x, i) => `\r\n${key}\\${i}\r\n    ${name}    REG_SZ    ${x}\r\n`).join('') + '\r\nEnd of search: 1 match(es) found.\r\n' : '';
};
const STEAM = 'HKCU\\Software\\Valve\\Steam|SteamPath', INSTALLED = 'HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall|InstallLocation';
const reset = (): void => { values = {}; lost = {}; asked = []; looked.length = 0; };

test('what "reg query" prints: the texts of one name, without the quotes some installers write', () => {
  const printed = 'HKEY_LOCAL_MACHINE\\x\r\n    InstallLocation    REG_SZ    C:\\Program Files\\A b\\\r\n    InstallLocationOld    REG_SZ    C:\\no\r\n    InstallLocation    REG_EXPAND_SZ    "D:\\C"\r\n    InstallLocation    REG_SZ    \r\n';
  assert.deepEqual(valuesIn(printed, 'InstallLocation'), ['C:\\Program Files\\A b\\', 'D:\\C']);
  assert.deepEqual(valuesIn('', 'InstallLocation'), []);
});

test('where Windows does not start reg.exe or cmd.exe there is no answer, and no error either', async () => {
  const windows = folder('windows'), before = process.env.SystemRoot;
  folder('windows', 'System32');
  // (a file that is no program cannot be started, like one that a security program holds back)
  for (const f of ['reg.exe', 'cmd.exe']) writeFileSync(at('windows', 'System32', f), 'no program');
  process.env.SystemRoot = windows;
  try {
    assert.equal(await realQuery(['HKCU\\Software\\Valve\\Steam', '/v', 'SteamPath']), '');
    assert.equal(await realQuery(['HKCU\\Software\\Valve\\Steam', '/v', 'SteamPath'], true), '');
  } finally { process.env.SystemRoot = before; }
});

test('the game in a Steam library on another drive, also when letters of the Steam folder get lost in a console', async () => {
  reset();
  const steam = folder('Программы', 'Steam'), hl = game('Игры', 'steamapps', 'common', 'Half-Life');
  folder('Программы', 'Steam', 'steamapps');
  writeFileSync(path.join(steam, 'steamapps', 'libraryfolders.vdf'), `"libraryfolders"\n{\n "0" { "path" "${steam.replaceAll('\\', '\\\\')}" }\n "1" { "path" "${at('Игры').replaceAll('\\', '\\\\')}" }\n}\n`);
  values[STEAM] = steam.replaceAll('\\', '/');
  assert.deepEqual(await findGameDirs(), [hl]);
  assert.ok(!asked.some((a) => a.includes('utf8') || a.startsWith('all of')), 'the folder is there, so nothing else is asked');
  lost[STEAM] = steam.replace('Программы', '?????????');
  asked = [];
  assert.deepEqual(await findGameDirs(), [hl]);
  assert.ok(asked.includes(`${STEAM} utf8`));
});

test('a copy that an installer put anywhere is found by what the installers wrote down', async () => {
  reset();
  const cs = game('Oyunlar', 'Yazılım', 'cs strike');
  folder('Another program');
  values[INSTALLED] = [at('Another program'), '\\\\other-pc\\share\\Half-Life', 'relative\\folder', at('gone'), `${cs}\\`];
  lost[INSTALLED] = 'C:\\Games\\Yaz\ufffdl\ufffdm\\cs strike';
  assert.deepEqual(await findGameDirs(), [cs]);
  assert.deepEqual(asked.filter((a) => a.includes(INSTALLED)), [`all of ${INSTALLED}`, `all of ${INSTALLED} utf8`]);
  // (without lost letters once is enough, and a quick look leaves the list alone)
  lost = {};
  asked = [];
  assert.deepEqual(await findGameDirs(), [cs]);
  assert.deepEqual(asked.filter((a) => a.includes(INSTALLED)), [`all of ${INSTALLED}`]);
  asked = [];
  assert.deepEqual(await findGameDirs(true), []);
  assert.ok(!asked.some((a) => a.startsWith('all of')));
  assert.deepEqual(looked.filter((p) => /^[\\/]{2}/.test(p)), [], 'no other computer is asked');
  // it is the last thing that is looked at
  game('Steam2', 'steamapps', 'common', 'Half-Life');
  values[STEAM] = at('Steam2');
  asked = [];
  assert.deepEqual(await findGameDirs(), [at('Steam2', 'steamapps', 'common', 'Half-Life')]);
  assert.ok(!asked.some((a) => a.startsWith('all of')));
});

test('a later Counter-Strike and an empty folder are not the game', async () => {
  reset();
  const cs = game('kinds', 'cs16');
  // Counter-Strike: Source has a cstrike folder too
  folder('kinds', 'Counter-Strike Source', 'cstrike', 'maps');
  writeFileSync(at('kinds', 'Counter-Strike Source', 'cstrike', 'gameinfo.txt'), '"GameInfo"');
  folder('kinds', 'Counter-Strike Global Offensive', 'game', 'csgo');
  folder('kinds', 'old GO', 'csgo');
  // Half-Life, and what was left of a Counter-Strike
  folder('kinds', 'empty', 'cstrike');
  folder('kinds', 'empty', 'valve', 'models');
  // (an engine that others wrote for 1.6 puts such a file into its folder as well)
  const other = game('kinds', 'other engine');
  writeFileSync(path.join(other, 'cstrike', 'gameinfo.txt'), 'title "Counter-Strike"');
  for (const [name, is, later] of [['cs16', true, false], ['other engine', true, false], ['Counter-Strike Source', false, true], ['Counter-Strike Global Offensive', false, true], ['old GO', false, true], ['empty', false, false], ['not there', false, false]] as const) {
    assert.deepEqual([await isGameDir(at('kinds', name)), await isLaterGame(at('kinds', name))], [is, later], name);
  }
  assert.equal(await isLaterGame(at('kinds', 'Counter-Strike Source', 'cstrike')), true);
  assert.equal(await isLaterGame(path.join(cs, 'cstrike')), false);
});

test('the game folder is meant by somebody who picks one in it, or one that has it in it', async () => {
  reset();
  const hl = game('S', 'steamapps', 'common', 'Half-Life'), mine = game('Games', 'My CS');
  folder('Games', 'Something else', 'deep', 'down');
  for (const [picked, meant] of [
    [hl, hl], [path.join(hl, 'cstrike'), hl], [path.join(hl, 'cstrike', 'maps'), hl], [path.join(hl, 'valve'), hl],
    [at('S'), hl], [at('S', 'steamapps'), hl], [at('S', 'steamapps', 'common'), hl], [at('Games'), mine],
    [at('Games', 'Something else'), null], [at('Games', 'Something else', 'deep', 'down'), null], [at('not there'), null], ['\\\\other-pc\\share\\Half-Life\\cstrike', null],
  ] as const) assert.equal(await gameNear(picked), meant, picked);
  assert.deepEqual(looked.filter((p) => /^[\\/]{2}/.test(p)), [], 'no other computer is asked');
});

test('the answer is kept until somebody asks to look again', async () => {
  reset();
  values[STEAM] = at('Steam3');
  assert.equal(await detectGameDir('everywhere'), null);
  const hl = game('Steam3', 'steamapps', 'common', 'Half-Life');
  assert.equal(await detectGameDir(), null);
  assert.equal(await detectGameDir('quick'), hl);
  assert.equal(await detectGameDir(), hl);
});

test('POST /api/game: a first start without the game, the wrong folders, and the game that comes later', async () => {
  reset();
  process.env.KZDS_GAME_DIRS = LATER;
  await detectGameDir('everywhere');
  const api = await import('../server/api.ts');
  const server = http.createServer((req, res) => void api.handleApi(req, res));
  await new Promise<void>((r) => { server.listen(0, '127.0.0.1', () => r()); });
  try {
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
    type Answer = { gameDir: string; gameFound: boolean; firstStart: boolean; missingGameDir?: string; error?: string };
    const config = async () => (await fetch(`${base}/config`)).json() as Promise<Answer>;
    const find = async (body: object, type = 'application/json') => { const r = await fetch(`${base}/game`, { method: 'POST', headers: { 'Content-Type': type }, body: JSON.stringify(body) }); return { status: r.status, ...await r.json() as Answer }; };
    const settings = at('data', 'settings.json');

    const first = await config();
    assert.deepEqual([first.gameDir, first.gameFound, first.firstStart, first.missingGameDir], [LATER, false, true, undefined]);
    const again = await find({});
    assert.deepEqual([again.status, again.gameFound, again.firstStart, existsSync(settings)], [200, false, true, false]);
    for (const [picked, why] of [
      [at('Games', 'Something else'), /^There is no "cstrike" in this folder: .*Something else\.$/],
      [at('kinds', 'empty'), /^The "cstrike" in this folder has no maps and no models in it: .*empty\.$/],
      [at('kinds', 'Counter-Strike Source'), /^This is a later Counter-Strike \(Source, Global Offensive or 2\), not 1\.6: .*Counter-Strike Source\.$/],
      [at('kinds', 'Counter-Strike Source', 'cstrike'), /^This is a later Counter-Strike/],
      ['\\\\other-pc\\share\\Half-Life', /is on another computer/],
      ['Half-Life', /must be a full path/],
    ] as const) {
      const r = await find({ dir: picked });
      assert.equal(r.status, 400, picked);
      assert.match(r.error!, why);
    }
    // the folder that is assumed anyway, without the game in it
    folder('later', 'Half-Life', 'valve');
    const assumed = await find({ dir: LATER });
    assert.deepEqual([assumed.status, assumed.error], [400, `There is no "cstrike" in this folder: ${LATER}.`]);
    assert.equal((await fetch(`${base}/game`)).status, 405);
    assert.equal((await find({}, 'text/plain')).status, 415);
    assert.equal(existsSync(settings), false, 'nothing of all that was saved');

    // it was installed meanwhile: the program finds it, and what it found by itself is not written down
    game('later', 'Half-Life');
    const came = await find({});
    assert.deepEqual([came.status, came.gameDir, came.gameFound, came.firstStart, existsSync(settings)], [200, LATER, true, true, false]);
    assert.equal((await config()).gameFound, true);

    // a folder that is picked is the person's own choice
    const picked = await find({ dir: at('S') });
    assert.deepEqual([picked.status, picked.gameDir, picked.gameFound, picked.firstStart], [200, at('S', 'steamapps', 'common', 'Half-Life'), true, false]);
    assert.deepEqual(JSON.parse(readFileSync(settings, 'utf8')), { gameDir: at('S', 'steamapps', 'common', 'Half-Life') });
    // who has started the program before is not new here, also without settings and edits
    unlinkSync(settings);
    assert.equal((await config()).firstStart, true);
    process.env.KZDS_STARTED_BEFORE = '1';
    assert.equal((await config()).firstStart, false);
    delete process.env.KZDS_STARTED_BEFORE;
  } finally { server.close(); delete process.env.KZDS_GAME_DIRS; }
});

test('a chosen folder that is gone is named, also when there is no other game', async () => {
  reset();
  process.env.KZDS_GAME_DIRS = at('nowhere');
  await detectGameDir('everywhere');
  writeFileSync(at('data', 'settings.json'), JSON.stringify({ gameDir: 'Q:\\Games\\CS' }));
  const again = '?again', api = await import(`../server/api.ts${again}`) as typeof import('../server/api.ts');
  const server = http.createServer((req, res) => void api.handleApi(req, res));
  await new Promise<void>((r) => { server.listen(0, '127.0.0.1', () => r()); });
  try {
    const now = await (await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/config`)).json() as Record<string, unknown>;
    assert.deepEqual([now.gameFound, now.gameDir, now.missingGameDir, now.firstStart], [false, 'Q:\\Games\\CS', 'Q:\\Games\\CS', false]);
  } finally { server.close(); delete process.env.KZDS_GAME_DIRS; }
});
