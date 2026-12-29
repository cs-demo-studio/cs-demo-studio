// The program has one name, also where a file cannot import it, and what an older version left under
// the old name stays in use.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { mock, test } from 'node:test';
import { dataFolder, ownFolder, removeOldUpdaterFolder } from '../server/names.ts';
import { newsOf, notSaid } from '../electron/said.ts';
import { APP_NAME, OLD_APP_NAME } from '../src/core/product.ts';
import { start, until, wait } from './fake/program.ts';
import { tidy } from './tidy.ts';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (f: string): string => readFileSync(path.join(ROOT, f), 'utf8');

/** A folder of its own for one test. */
async function inFolder<T>(work: (dir: string) => T | Promise<T>): Promise<T> {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'kzds-name-'));
  try { return await work(dir); } finally { await tidy(dir); }
}

test('every place that cannot import the name has the same one', () => {
  const pkg = JSON.parse(read('package.json'));
  const files = APP_NAME.replaceAll(' ', '-');
  assert.deepEqual([pkg.productName, pkg.build.productName, pkg.build.nsis.shortcutName, pkg.build.nsis.uninstallDisplayName, pkg.author], Array(5).fill(APP_NAME));
  assert.equal(pkg.name, files.toLowerCase(), 'the folder of a new installation');
  assert.equal(JSON.parse(read('package-lock.json')).name, pkg.name);
  assert.deepEqual([pkg.build.win.artifactName, pkg.build.nsis.artifactName], [`${files}-\${version}-portable.\${ext}`, `${files}-Setup-\${version}.\${ext}`]);
  for (const page of ['index.html', 'electron/splash/index.html']) assert.ok(read(page).includes(`<title>${APP_NAME}</title>`), page);
  const manifest = JSON.parse(read('assets/public/manifest.webmanifest'));
  assert.deepEqual([manifest.name, manifest.short_name], [APP_NAME, APP_NAME]);
  assert.ok(read('tools/smoke-report.ps1').includes(`page.title -ne '${APP_NAME}'`), 'the launch check waits for this title');
  for (const flow of ['ci', 'release']) {
    const text = read(`.github/workflows/${flow}.yml`);
    assert.ok(text.includes(`release/win-unpacked/${APP_NAME}.exe`) && text.includes(`Programs\\${pkg.name}\\${APP_NAME}.exe`), flow);
  }
});

test('the old name is nowhere else', () => {
  // what is about the past, and what has to know the old name to find old things again
  const may = [/^docs\/CHANGELOG\.md$/, /^docs\/release-notes\//, /^src\/core\/product\.ts$/, /^server\/names\.ts$/, /^test\/product-name\.test\.ts$/, /^tools\/upgrade-test\.ts$/];
  const left: string[] = [];
  const look = (dir: string): void => {
    for (const e of readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
      const f = path.posix.join(dir, e.name);
      if (e.isDirectory()) { if (!/^(node_modules|dist|dist-electron|release|data|review|\.(?!github$).*)$/.test(e.name)) look(f); continue; }
      // (.env is a developer's own file, which Git ignores)
      if (!/[^/]\.(ts|cjs|js|css|html|json|webmanifest|md|yml|ps1|cmd|svg|py|env)$/.test(e.name) || may.some((m) => m.test(f))) continue;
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

test('videos and downloaded demos: the old folder is used until there is something in a new one', () => inFolder((dir) => {
  const now = path.join(dir, APP_NAME), before = path.join(dir, OLD_APP_NAME);
  assert.equal(ownFolder(dir), now);
  mkdirSync(before);
  assert.equal(ownFolder(dir), before);
  // an empty folder, or one the program was unpacked into, must not hide the demos in the old one
  mkdirSync(now);
  assert.equal(ownFolder(dir), before);
  writeFileSync(path.join(now, `${APP_NAME}.exe`), '');
  assert.equal(ownFolder(dir), before);
  writeFileSync(path.join(now, 'my clip.MP4'), '');
  assert.equal(ownFolder(dir), now);
}));

test('settings and edits: the folder of version 3.1 is used until there is work in one with the new name', async () => {
  const work = {
    nothing: () => {},
    'a log only': (d: string) => mkdirSync(path.join(d, 'logs'), { recursive: true }),
    'browser storage only': (d: string) => { mkdirSync(path.join(d, 'IndexedDB', 'x'), { recursive: true }); mkdirSync(path.join(d, 'edits'), { recursive: true }); },
    settings: (d: string) => { mkdirSync(d); writeFileSync(path.join(d, 'settings.json'), '{}'); },
    edits: (d: string) => { mkdirSync(path.join(d, 'edits'), { recursive: true }); writeFileSync(path.join(d, 'edits', 'a.json'), '{}'); },
  };
  type Kind = keyof typeof work | 'not there';
  // what is in the folder with the new name, what is in the old one: which is used, and whether the other is spoken of
  const expected: [Kind, Kind, 'now' | 'before', boolean][] = [];
  for (const old of ['nothing', 'a log only', 'browser storage only', 'settings', 'edits'] as const) {
    for (const mine of ['not there', 'nothing', 'a log only', 'browser storage only'] as const) expected.push([mine, old, 'before', false]);
    for (const mine of ['settings', 'edits'] as const) expected.push([mine, old, 'now', !['nothing', 'a log only'].includes(old)]);
  }
  for (const mine of [...Object.keys(work), 'not there'] as Kind[]) expected.push([mine, 'not there', 'now', false]);
  for (const [mine, old, used, other] of expected) await inFolder((dir) => {
    const at = { now: path.join(dir, APP_NAME), before: path.join(dir, OLD_APP_NAME) };
    for (const [kind, d] of [[mine, at.now], [old, at.before]] as const) {
      if (kind === 'nothing') mkdirSync(d); else if (kind !== 'not there') work[kind](d);
    }
    assert.deepEqual(dataFolder(dir), { folder: at[used], other: other ? at.before : null }, `new name: ${mine}, old name: ${old}`);
  });
});

test('the program itself goes on in the folder of version 3.1, and says once that it has a new name', async () => {
  const settings = '{"hudColor":"made up"}';
  const first = await start({ oldFolder: true, files: { 'settings.json': settings }, answers: ['OK'] });
  try {
    await first.play();
    await until(() => first.e.boxes.length === 1);
    assert.deepEqual([first.e.boxes[0].message, first.e.boxes[0].buttons], [`${OLD_APP_NAME} is now called ${APP_NAME}.`, ['OK']]);
    assert.equal(first.main()!.visible, true, 'over the window of the program');
    assert.equal(path.basename(first.userData), OLD_APP_NAME);
    assert.equal(first.e.app.getPath('userData'), first.userData);
    assert.equal(process.env.KZDS_DATA_DIR, first.userData, 'settings and edits are read there');
    assert.equal(readFileSync(path.join(first.userData, 'settings.json'), 'utf8'), settings);
    assert.equal(existsSync(path.join(first.data, 'appData', APP_NAME)), false, 'no second folder');
    await until(() => existsSync(path.join(first.userData, 'said.json')));
    assert.deepEqual(notSaid(path.join(first.userData, 'said.json'), newsOf(first.userData, null)), [], 'and never again');
  } finally { await first.end(); }
  const second = await start({ oldFolder: true, files: { 'said.json': '["new name"]' } });
  try {
    await second.play();
    await until(() => second.main()?.visible);
    assert.deepEqual(second.e.boxes, []);
  } finally { await second.end(); }
});

test('a second folder with edits is said once, and is in the log', async () => {
  const p = await start({ files: { 'settings.json': '{}' }, otherWork: true });
  try {
    await p.play();
    await until(() => p.e.boxes.length === 1);
    const old = path.join(p.data, 'appData', OLD_APP_NAME);
    assert.equal(p.e.boxes[0].message, 'There are two folders with settings and edits.');
    assert.ok(p.e.boxes[0].detail.includes(p.userData) && p.e.boxes[0].detail.includes(old));
    await until(() => /warning: \[start\] there are settings and edits in a second folder, which is not used: /.test(p.log()));
  } finally { await p.end(); }
});

test('a new PC, a portable copy of a new user and a test run say nothing', async () => {
  for (const o of [{}, { portable: true }, { env: { KZDS_SMOKE: 'hold' }, oldFolder: true }]) {
    const p = await start(o);
    try {
      if ('env' in o) await until(() => p.main()); else { await p.play(); await until(() => p.main()?.visible); }
      await wait(50);
      assert.deepEqual(p.e.boxes, []);
    } finally { await p.end(); }
  }
});

test('an installed copy empties the updater folder of version 3.1 a minute after its start; a portable one does not', async () => {
  for (const portable of [false, true]) {
    mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
    const p = await start({ portable, localFiles: ['killzone-demo-studio-updater/pending/old.exe', 'cs-demo-studio-updater/installer.exe'], files: { 'splash.json': '{"enabled":false}' } });
    try {
      await until(() => p.main()?.visible);
      const there = () => readdirSync(path.join(p.data, 'localAppData')).sort();
      mock.timers.tick(59_000);
      await wait(100);
      assert.equal(there().length, 2, 'not at once: the installer may still be running from there');
      mock.timers.tick(1_500);
      if (portable) { await wait(200); assert.equal(there().length, 2); } else await until(() => there().length === 1);
      assert.ok(there().includes('cs-demo-studio-updater'));
    } finally { await p.end(); mock.timers.reset(); }
  }
});

test('a run from source with a made-up update leaves the updater folder of the installed program alone', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const p = await start({ env: { KZDS_SPLASH_TEST: 'found' }, setup: { packaged: false }, localFiles: ['killzone-demo-studio-updater/pending/old.exe'], files: { 'splash.json': '{"enabled":false}' } });
  try {
    await until(() => p.main()?.visible);
    mock.timers.tick(61_000);
    await wait(200);
    assert.ok(existsSync(path.join(p.data, 'localAppData', 'killzone-demo-studio-updater', 'pending', 'old.exe')));
  } finally { await p.end(); mock.timers.reset(); }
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
