// The program has one name, also where a file cannot import it, and what an older version left under
// the old name stays in use.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { dataFolder, ownFolder, removeOldUpdaterFolder } from '../server/names.ts';
import { APP_NAME, OLD_APP_NAME } from '../src/core/product.ts';
import { start, until } from './fake/program.ts';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (f: string): string => readFileSync(path.join(ROOT, f), 'utf8');

/** A folder of its own for one test. */
function inFolder<T>(work: (dir: string) => T): T {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'kzds-name-'));
  const tidy = () => rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  let r: T;
  try { r = work(dir); } catch (err) { tidy(); throw err; }
  if (r instanceof Promise) return r.finally(tidy) as T;
  tidy();
  return r;
}

test('every place that cannot import the name has the same one', () => {
  const pkg = JSON.parse(read('package.json'));
  const files = APP_NAME.replaceAll(' ', '-');
  assert.deepEqual([pkg.productName, pkg.build.productName, pkg.build.nsis.shortcutName, pkg.build.nsis.uninstallDisplayName, pkg.author], Array(5).fill(APP_NAME));
  assert.equal(pkg.name, files.toLowerCase(), 'the folder of a new installation');
  assert.equal(JSON.parse(read('package-lock.json')).name, pkg.name);
  assert.deepEqual([pkg.build.win.artifactName, pkg.build.nsis.artifactName], [`${files}-\${version}-portable.\${ext}`, `${files}-Setup-\${version}.\${ext}`]);
  for (const page of ['index.html', 'electron/splash/index.html']) assert.ok(read(page).includes(`<title>${APP_NAME}</title>`), page);
  const manifest = JSON.parse(read('public/manifest.webmanifest'));
  assert.deepEqual([manifest.name, manifest.short_name], [APP_NAME, APP_NAME]);
  assert.ok(read('tools/smoke-report.ps1').includes(`page.title -ne '${APP_NAME}'`), 'the launch check waits for this title');
  for (const flow of ['ci', 'release']) {
    const text = read(`.github/workflows/${flow}.yml`);
    assert.ok(text.includes(`release/win-unpacked/${APP_NAME}.exe`) && text.includes(`Programs\\${pkg.name}\\${APP_NAME}.exe`), flow);
  }
});

test('the old name is nowhere else', () => {
  // what is about the past, and what has to know the old name to find old things again
  const may = [/^CHANGELOG\.md$/, /^docs\/release-notes\//, /^src\/core\/product\.ts$/, /^server\/names\.ts$/, /^test\/product-name\.test\.ts$/, /^tools\/upgrade-test\.ts$/];
  const left: string[] = [];
  const look = (dir: string): void => {
    for (const e of readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
      const f = path.posix.join(dir, e.name);
      if (e.isDirectory()) { if (!/^(node_modules|dist|dist-electron|release|data|review|\.git|\.claude|\.vscode)$/.test(e.name)) look(f); continue; }
      if (!/\.(ts|cjs|js|css|html|json|webmanifest|md|yml|ps1|cmd|svg|py|example)$/.test(e.name) || may.some((m) => m.test(f))) continue;
      read(f).split('\n').forEach((line, i) => {
        // a line about the old version may name it; the format of the edits file keeps its name
        if (/\b3\.1\b|\bold\b/.test(line)) return;
        if (/kill-?zone[ -]demo[ -]studio|kill-?zone studio/i.test(line.replace('kill-zone-demo-studio/demo-sidecar', ''))) left.push(`${f}:${i + 1}`);
      });
    }
  };
  look('');
  assert.deepEqual(left, []);
});

test('videos and downloaded demos: the folder that is there is used, a new one has the new name', () => inFolder((dir) => {
  const now = path.join(dir, APP_NAME), before = path.join(dir, OLD_APP_NAME);
  assert.equal(ownFolder(dir), now);
  mkdirSync(before);
  assert.equal(ownFolder(dir), before);
  mkdirSync(now);
  assert.equal(ownFolder(dir), now);
}));

test('settings and edits: the folder of version 3.1 is used until the program has worked in one of its own', () => inFolder((dir) => {
  const now = path.join(dir, APP_NAME), before = path.join(dir, OLD_APP_NAME);
  assert.equal(dataFolder(dir), now, 'a new PC');
  mkdirSync(before);
  assert.equal(dataFolder(dir), before);
  // an empty folder with the new name must not hide the edits in the old one
  mkdirSync(path.join(now, 'Local Storage'), { recursive: true });
  assert.equal(dataFolder(dir), before);
  // somebody who began with the new name and then tried an old version
  mkdirSync(path.join(now, 'logs'));
  assert.equal(dataFolder(dir), now);
}));

test('the program itself goes on in the folder of version 3.1', async () => {
  const settings = '{"hudColor":"made up"}';
  const p = await start({ oldFolder: true, files: { 'settings.json': settings } });
  try {
    await p.play();
    assert.equal(path.basename(p.userData), OLD_APP_NAME);
    await until(() => p.log().includes('[start]'));
    assert.equal(p.e.app.getPath('userData'), p.userData);
    assert.equal(process.env.KZDS_DATA_DIR, p.userData, 'settings and edits are read there');
    assert.equal(readFileSync(path.join(p.userData, 'settings.json'), 'utf8'), settings);
    assert.equal(existsSync(path.join(p.data, 'appData', APP_NAME)), false, 'no second folder');
  } finally { await p.end(); }
});

test('the updater folder of version 3.1 is emptied, and nothing next to it', () => inFolder(async (dir) => {
  await removeOldUpdaterFolder(dir); // nothing there
  for (const f of ['killzone-demo-studio-updater/pending/old.exe', 'cs-demo-studio-updater/installer.exe', 'another-updater/a.exe']) {
    mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    writeFileSync(path.join(dir, f), 'x');
  }
  await removeOldUpdaterFolder(dir);
  assert.deepEqual(readdirSync(dir).sort(), ['another-updater', 'cs-demo-studio-updater']);
}));
