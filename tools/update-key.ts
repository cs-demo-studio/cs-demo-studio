// Makes the two keys that sign updates (Ed25519): the main one, used for every release, and a spare
// one for the day the main one is lost.
//   node tools/update-key.ts <folder>
// The private halves are written into that folder, which must not be in a Git folder or in one that is
// copied to the internet, and never over a key that is already there. The public halves are the two lines
// for electron/updatekeys.ts: they are printed, and are in a file of their own. What the keys are for is in
// electron/updatecheck.ts; a release is signed with tools/publish-release.ts.
import { createPrivateKey, createPublicKey, generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { signatureIsGood } from '../electron/updatecheck.ts';
import { startedItself } from './started.ts';

/** The private halves. The names say so, for whoever opens the folder to copy a line out of it. */
export const KEY_FILES = { main: 'SECRET-update-key-main.pem', spare: 'SECRET-update-key-spare.pem' };
/** The public halves. */
export const PUBLIC_FILE = 'public-lines.txt';

/** The public half of a key, as electron/updatekeys.ts has it. */
export function publicLine(key: KeyObject): string {
  return createPublicKey(key).export({ type: 'spki', format: 'der' }).toString('base64');
}

/** Where `dir` really is: links are followed. The folder itself may not exist yet, its drive has to. */
function realFolder(dir: string): string {
  let at = path.resolve(dir), rest = '';
  while (!existsSync(at)) {
    if (path.dirname(at) === at) throw new Error(`There is no drive ${at}, or nothing is in it. Name a folder on a drive this PC has, for example C:\\update-keys.`);
    rest = path.join(path.basename(at), rest);
    at = path.dirname(at);
  }
  return path.join(realpathSync.native(at), rest);
}

/** The Git folder `dir` is in, or null. */
export function gitFolderOf(dir: string): string | null {
  for (let at = realFolder(dir); ; at = path.dirname(at)) {
    if (existsSync(path.join(at, '.git'))) return at;
    if (path.dirname(at) === at) return null;
  }
}

/** The folder around `dir` that is copied to the internet by itself, or null. */
export function cloudFolderOf(dir: string, env: Record<string, string | undefined> = process.env): string | null {
  const at = realFolder(dir), inside = (folder: string) => !/^\.\.([\\/]|$)/.test(path.relative(folder, at)) && !path.isAbsolute(path.relative(folder, at));
  const known = [env.OneDrive, env.OneDriveConsumer, env.OneDriveCommercial].find((f) => f && existsSync(f) && inside(realpathSync.native(f)));
  return known ?? /^.*?[\\/](?:onedrive|dropbox|google ?drive|my drive|icloud)[^\\/]*/i.exec(at)?.[0] ?? null;
}

/** The two lines for electron/updatekeys.ts. */
const publicLines = (main: string, spare: string): string => {
  const today = new Date().toISOString().slice(0, 10);
  return `  '${main}', // main, ${today}\n  '${spare}', // spare, ${today}\n`;
};

/** Makes both keys in `dir` and gives back their public halves. */
export function makeKeys(dir: string): { main: string; spare: string } {
  const folder = path.resolve(dir);
  const git = gitFolderOf(folder);
  if (git) throw new Error(`${folder} is in the Git folder ${git}. A private key must never get into a repository: choose a folder outside of it.`);
  const cloud = cloudFolderOf(folder);
  if (cloud) throw new Error(`${folder} is in ${cloud}, which is copied to the internet. Whoever gets into that account could sign updates: choose another folder, for example C:\\update-keys.`);
  const files = [path.join(folder, KEY_FILES.main), path.join(folder, KEY_FILES.spare)];
  const there = files.find((f) => existsSync(f));
  if (there) throw new Error(`There is a key already: ${there}. It is not written over. Without it no update can be signed any more that people's copies take.`);
  mkdirSync(folder, { recursive: true });
  const lines: string[] = [];
  const made: string[] = [];
  try {
    for (const file of files) {
      const { privateKey } = generateKeyPairSync('ed25519');
      writeFileSync(file, privateKey.export({ type: 'pkcs8', format: 'pem' }), { flag: 'wx', mode: 0o600 });
      made.push(file);
      // what is on the disk has to work, not what is in memory
      const read = createPrivateKey(readFileSync(file));
      const line = publicLine(read);
      if (!signatureIsGood(Buffer.from('test'), sign(null, Buffer.from('test'), read).toString('base64'), [line])) throw new Error(`the key in ${file} does not work`);
      lines.push(line);
    }
    writeFileSync(path.join(folder, PUBLIC_FILE), publicLines(lines[0], lines[1]));
  } catch (err) {
    for (const f of made) rmSync(f, { force: true });
    throw err;
  }
  return { main: lines[0], spare: lines[1] };
}

function main(): void {
  const dir = process.argv[2];
  if (!dir || dir.startsWith('-') || process.argv.length > 3) throw new Error('usage: node tools/update-key.ts <folder outside the repository>');
  const keys = makeKeys(dir);
  const folder = path.resolve(dir);
  console.log(`Two keys are in ${folder}. What is in these two files is secret:
  ${KEY_FILES.main}   signs every release (tools/publish-release.ts)
  ${KEY_FILES.spare}  only for the day the main one is lost

These two lines are public. They go between the brackets in electron/updatekeys.ts, and are in
${PUBLIC_FILE} too:

${publicLines(keys.main, keys.spare)}
Then:
1. Move ${KEY_FILES.spare} to a USB stick or another place that is not this PC.
2. Keep a copy of ${KEY_FILES.main} there too.
3. Never put either of them, or what is in them, into the repository, a chat, a mail or a cloud folder.
   Whoever has one can make an update that every copy of the program takes. If it happened before a
   release was signed, delete both and make new ones.`);
}

if (startedItself(import.meta.filename)) {
  try { main(); } catch (err) { console.error((err as Error).message); process.exitCode = 1; }
}
