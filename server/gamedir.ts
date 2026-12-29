// Finds the Half-Life folder (the one holding cstrike and valve) on someone else's PC: Steam installs
// (any Steam library), then common non-Steam CS 1.6 folders, then the folders of everything that was
// installed. And it makes the game's folder out of one near it that a person picked.
import { execFile } from 'node:child_process';
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { isNetworkPath } from './export.ts';

const windowsTool = (name: string): string => path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', name);

/** The registry of Windows (the tests put their own in its place). */
export const registry = {
  /** What "reg query" prints for these words, '' when there is nothing. It writes in the old code page of a
   *  console, which loses letters of other languages. `utf8` has the console changed first: it is one of its
   *  own (windowsHide), and nobody else's changes with it. */
  query(words: string[], utf8 = false): Promise<string> {
    if (process.platform !== 'win32') return Promise.resolve('');
    const reg = windowsTool('reg.exe'), options = { windowsHide: true, timeout: 4000, maxBuffer: 16 * 1024 * 1024 };
    return new Promise<string>((resolve) => {
      const done = (err: Error | null, out: string | Buffer): void => resolve(err ? '' : String(out));
      if (!utf8) execFile(reg, ['query', ...words], options, done);
      else {
        const line = `"${windowsTool('chcp.com')}" 65001>nul & "${reg}" query ${words.map((w) => `"${w}"`).join(' ')}`;
        execFile(windowsTool('cmd.exe'), ['/d', '/s', '/c', `"${line}"`], { ...options, windowsVerbatimArguments: true }, done);
      }
    }).catch(() => ''); // (a security program does not let it start: the usual folders are looked at all the same)
  },
};

/** The texts that values of this name have in what "reg query" prints. */
export function valuesIn(printed: string, name: string): string[] {
  return [...printed.matchAll(new RegExp(`^\\s+${name}\\s+REG_(?:EXPAND_)?SZ\\s+(.*\\S)`, 'gim'))].map((m) => m[1].replace(/^"+|"+$/g, '')).filter(Boolean);
}

const isThere = (p: string): Promise<boolean> => fsp.stat(p).then(() => true, () => false);
const isDir = (p: string): Promise<boolean> => fsp.stat(p).then((s) => s.isDirectory(), () => false);

/** A folder out of the registry. */
async function regFolder(key: string, name: string): Promise<string | null> {
  const [dir] = valuesIn(await registry.query([key, '/v', name]), name);
  if (!dir || isNetworkPath(dir) || await isDir(dir)) return dir ?? null;
  // it is not there: it may be another one, with the letters that got lost
  return valuesIn(await registry.query([key, '/v', name], true), name)[0] ?? dir;
}

const UNINSTALL = ['HKLM\\SOFTWARE\\WOW6432Node', 'HKLM\\SOFTWARE', 'HKCU\\Software'].map((k) => `${k}\\Microsoft\\Windows\\CurrentVersion\\Uninstall`);

/** The folders of everything that was installed on this PC, as the installers wrote them down. */
async function installedFolders(): Promise<string[]> {
  const ask = async (utf8: boolean): Promise<string[]> => (await Promise.all(UNINSTALL.map((key) => registry.query([key, '/s', '/v', 'InstallLocation'], utf8))))
    .flatMap((p) => valuesIn(p, 'InstallLocation')).filter((p) => path.isAbsolute(p));
  const folders = await ask(false);
  // (no name has a "?", and U+FFFD is what is left of a letter)
  return folders.some((p) => /[?\ufffd]/.test(p)) ? ask(true) : folders;
}

/** Counter-Strike: Source keeps its files in a folder of the same name, but they are of another kind. */
const isSource = async (dir: string): Promise<boolean> => await isThere(path.join(dir, 'cstrike', 'gameinfo.txt')) && !(await isThere(path.join(dir, 'cstrike', 'liblist.gam')));

export async function isGameDir(dir: string): Promise<boolean> {
  if (!(await isDir(path.join(dir, 'cstrike'))) || await isSource(dir)) return false;
  // a real install has maps or models; an empty cstrike folder does not count
  return await isDir(path.join(dir, 'cstrike', 'maps')) || await isDir(path.join(dir, 'cstrike', 'models'));
}

/** A Counter-Strike that came after 1.6 is in this folder, or this is a folder of it. */
export async function isLaterGame(dir: string): Promise<boolean> {
  for (const d of [dir, path.dirname(dir)]) if (await isSource(d) || await isDir(path.join(d, 'csgo')) || await isDir(path.join(d, 'game', 'csgo'))) return true;
  return false;
}

/** The game folder that somebody means who picked this one: it, one above it (cstrike, or a folder in there),
 *  or one below it (Steam, a Steam library, the folder with all the games). Null when there is none. */
export async function gameNear(dir: string): Promise<string | null> {
  if (isNetworkPath(dir)) return null;
  const above = [dir];
  for (let up = path.dirname(dir); above.length < 4 && up !== above.at(-1); up = path.dirname(up)) above.push(up);
  for (const d of above) if (await isGameDir(d)) return d;
  const inside = await fsp.readdir(dir, { withFileTypes: true }).catch(() => []);
  const below = ['Half-Life', 'common\\Half-Life', 'steamapps\\common\\Half-Life', ...inside.filter((e) => e.isDirectory()).slice(0, 1000).map((e) => e.name)];
  for (const name of below) if (await isGameDir(path.join(dir, name))) return path.join(dir, name);
  return null;
}

/** Steam library folders from steamapps/libraryfolders.vdf ("path" entries). */
async function steamLibraries(steamRoot: string): Promise<string[]> {
  const libs = [steamRoot];
  try {
    const vdf = await fsp.readFile(path.join(steamRoot, 'steamapps', 'libraryfolders.vdf'), 'utf8');
    for (const m of vdf.matchAll(/"path"\s+"([^"]+)"/g)) libs.push(m[1].replace(/\\\\/g, '\\'));
  } catch { /* old Steam or no file */ }
  return [...new Set(libs.map((l) => path.normalize(l)))];
}

/** Every Half-Life folder found, best first. `quick`: without the folders of the installed programs, which are
 *  the last to be looked at. (A test names the only folders to look at in KZDS_GAME_DIRS.) */
export async function findGameDirs(quick = false): Promise<string[]> {
  const only = process.env.KZDS_GAME_DIRS, found: string[] = [], seen = new Set<string>();
  const look = async (folders: string[]): Promise<void> => {
    for (const c of folders) {
      const key = c.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      // settings refuse \\server\share folders, and looking there makes Windows contact that computer
      if (isNetworkPath(c)) continue;
      if (!(await isGameDir(c))) continue;
      const dir = onDiskPath(c, await fsp.realpath(c).catch(() => c));
      if (found.some((f) => f.toLowerCase() === dir.toLowerCase())) continue;
      found.push(dir);
    }
  };
  if (only !== undefined) { await look(only.split(';').filter(Boolean)); return found; }
  const candidates: string[] = [];
  const steamRoots = [
    ...await Promise.all([
      regFolder('HKCU\\Software\\Valve\\Steam', 'SteamPath'),
      regFolder('HKLM\\SOFTWARE\\WOW6432Node\\Valve\\Steam', 'InstallPath'),
      regFolder('HKLM\\SOFTWARE\\Valve\\Steam', 'InstallPath'),
    ]),
    'C:\\Program Files (x86)\\Steam',
    'C:\\Program Files\\Steam',
  ].filter((p): p is string => !!p).map((p) => path.normalize(p));
  for (const root of [...new Set(steamRoots)]) {
    for (const lib of await steamLibraries(root)) candidates.push(path.join(lib, 'steamapps', 'common', 'Half-Life'));
  }
  // non-Steam builds keep cstrike next to hl.exe / cstrike.exe
  const nonSteamNames = ['Counter-Strike 1.6', 'Counter-Strike', 'CS 1.6', 'Counter Strike 1.6', 'cs16', 'Half-Life'];
  for (const drive of ['C:', 'D:', 'E:', 'F:']) {
    for (const base of ['', 'Games', 'Program Files (x86)', 'Program Files', 'Program Files (x86)\\Valve', 'Program Files\\Valve']) {
      for (const n of nonSteamNames) candidates.push(path.join(drive + '\\', base, n));
    }
  }
  const nonSteamReg = await regFolder('HKCU\\Software\\Valve\\Half-Life', 'InstallPath');
  if (nonSteamReg) candidates.unshift(nonSteamReg);

  await look(candidates);
  if (!found.length && !quick) await look(await installedFolders());
  return found;
}

/** `dir` with its folder names as they are on disk (Steam keeps SteamPath in lower case), taken
 *  from `real` (fs.realpath of dir) only when that stays on the same drive: on a mapped network
 *  drive realpath gives the \\server\share path, on a subst drive the folder it stands for. The
 *  drive letter is upper case either way. */
export function onDiskPath(dir: string, real: string): string {
  const sameRoot = !isNetworkPath(real) && path.win32.parse(real).root.toLowerCase() === path.win32.parse(dir).root.toLowerCase();
  return (sameRoot ? real : dir).replace(/^[a-z]:/, (d) => d.toUpperCase());
}

/** Where the game most likely is: what Settings shows while it is not found. */
export const USUAL_GAME_DIR = process.env.KZDS_GAME_DIRS?.split(';')[0] || 'C:\\Program Files (x86)\\Steam\\steamapps\\common\\Half-Life';

let cached: Promise<string | null> | null = null;

/** The first Half-Life folder found, or null. Kept until it is asked to look `again`. */
export function detectGameDir(again: false | 'everywhere' | 'quick' = false): Promise<string | null> {
  if (again || !cached) cached = findGameDirs(again === 'quick').then((d) => d[0] ?? null, () => null);
  return cached;
}
