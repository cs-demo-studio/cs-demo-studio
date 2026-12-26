// The launch check of a built program (tools/smoke-windows.ps1), tried on stand-ins that print the
// report of a good or a broken program: every kind of broken one has to be refused. Windows only.
//   node test/smoke-windows.test.ts
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DEFAULT_SHOWS } from './made-up-demo.ts';

const VERSION = '9.8.7';
const SCRIPT = path.join(import.meta.dirname, '..', 'tools', 'smoke-windows.ps1');
const skip = process.platform !== 'win32' && 'needs Windows';
const dir = mkdtempSync(path.join(os.tmpdir(), 'kzds-smoke-test-'));
after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

/** The PowerShells of this PC: the workflows use pwsh, Windows itself brings powershell. */
const shells = skip ? [] : ['pwsh', 'powershell'].filter((s) => spawnSync('where', [s], { windowsHide: true }).status === 0);

/** Runs the check on a program; gives its exit code, all it printed and the problems it named. */
function check(program: string, { shell = shells[0], seconds = 60, version = VERSION } = {}): Promise<{ code: number | null; out: string; problems: string[] }> {
  return new Promise((resolve) => {
    const p = spawn(shell, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', SCRIPT, '-Exe', program, '-Version', version, '-Seconds', String(seconds)], { windowsHide: true });
    let out = '';
    for (const s of [p.stdout, p.stderr]) s.setEncoding('utf8').on('data', (d: string) => { out += d; });
    p.on('close', (code) => {
      const lines = out.split(/\r?\n/), at = lines.indexOf('problems:') + 1;
      const problems: string[] = [];
      for (let i = at; at && lines[i]?.startsWith('  '); i++) problems.push(lines[i].trim());
      resolve({ code, out, problems });
    });
  });
}

let programs = 0;
/** A program that runs these lines of a batch file. */
function program(...lines: string[]): string {
  const file = path.join(dir, `program ${++programs}.cmd`);
  writeFileSync(file, ['@echo off', ...lines, ''].join('\r\n'));
  return file;
}
/** A program that prints this report. */
function reports(report: unknown, ...before: string[]): string {
  const text = path.join(dir, `report ${programs + 1}.txt`);
  writeFileSync(text, [...before, `KZDS_SMOKE ${JSON.stringify(report)}`, ''].join('\n'));
  return program(`type "${text}"`);
}

const NO_HUD = 'error: [studio] HUD unavailable Error: sprites/hud.txt not found in the game folders';
/** What the program reports on a PC without the game, where Settings comes first. */
const good = () => ({
  url: 'http://kzds.localhost/', server: 'http://127.0.0.1:1/', version: VERSION, userData: 'x',
  page: {
    title: 'Kill-Zone Demo Studio', origin: 'http://kzds.localhost', bridge: VERSION as string | false, dialogs: ['Open Demo', 'Settings'],
    text: 'Open Demo...\nClips\nEdit\nExport\nNo demo open', config: { outputDir: 'C:\\x', gameFound: false } as object | string, kzSites: [],
  } as Record<string, unknown>,
  windows: ['Settings', 'Open Demo'],
  demo: { name: 'made-up.dem', title: 'made-up  ·  de_dust2', ...DEFAULT_SHOWS } as { name: string; title: string; players: number; rounds: number; clips: number } | null,
  missing: '',
  log: ['warning: [viewer] sprite not found: sprites/blood.spr', NO_HUD, 'error: ResizeObserver loop completed with undelivered notifications.'],
});
type Report = ReturnType<typeof good>;

test('a good program passes, without the game and with it, in every PowerShell of this PC', { skip }, async () => {
  const withGame = good();
  withGame.page.config = { outputDir: 'C:\\x', gameFound: true };
  withGame.windows = ['Open Demo'];
  withGame.log = [];
  for (const shell of shells) {
    const [without, withIt, broken] = await Promise.all([good(), withGame, { ...good(), demo: null }].map((r) => check(reports(r), { shell })));
    for (const { code, out, problems } of [without, withIt]) {
      assert.deepEqual([code, problems], [0, []], `${shell}: ${out}`);
      assert.match(out, /Smoke test passed\./);
    }
    assert.deepEqual([broken.code, broken.problems], [1, ['made-up.dem was not opened']], `${shell}: ${broken.out}`);
  }
});

/** What is broken, the report of it, and the problems the check has to name. */
const BROKEN: [string, (r: Report) => void, (string | RegExp)[]][] = [
  ['the window stays empty', (r) => { r.page.text = ''; r.windows = []; r.demo = null; r.missing = 'the main window'; }, ['did not come: the main window']],
  ['a page that says it could not start', (r) => { r.page.text = 'Kill-Zone Demo Studio could not start: x is not a function'; r.missing = 'the main window'; r.demo = null; }, ['the page says that it could not start', 'did not come: the main window']],
  ['the hint for dropped files is taken for the Open Demo window', (r) => { r.windows = ['Settings']; r.demo = null; }, ['the Open Demo window did not come']],
  ['the demo does not open', (r) => { r.demo = null; r.missing = 'made-up.dem on screen (broken)'; r.log.push('error: [studio] opening the demo failed Error: broken'); }, ['did not come: made-up.dem on screen (broken)', "the page reported 'error: [studio] opening the demo failed Error: broken'"]],
  ['the demo was not even tried', (r) => { r.demo = null; }, ['made-up.dem was not opened']],
  ['a player is missing', (r) => { r.demo!.players = 9; }, ['9 players on screen, expected 10']],
  ['no rounds and no clips', (r) => { r.demo!.rounds = 0; r.demo!.clips = 0; }, ['0 rounds on screen, expected 4', '0 clips on screen, expected 3']],
  ['a script error', (r) => { r.log.push('error: Uncaught TypeError: x is not a function\n    at boot'); }, ["the page reported 'error: Uncaught TypeError: x is not a function'"]],
  ['a script the page may not run', (r) => { r.log = ['warning: Loading the script \'x.js\' violates the following Content Security Policy directive: "script-src \'none\'"']; }, [/^the page reported 'warning: Loading the script/]],
  ['a script of the wrong kind', (r) => { r.log = ['warning: Failed to load module script: Expected a JavaScript module script']; }, [/^the page reported 'warning: Failed to load module script/]],
  ['no HUD although the game is there', (r) => { r.page.config = { outputDir: 'C:\\x', gameFound: true }; }, [`the page reported '${NO_HUD}'`]],
  ['the same error in every frame, and six more', (r) => { r.log = [...Array.from({ length: 300 }, () => 'error: again'), ...'abcdef'.split('').map((c) => `error: ${c}`)]; },
    ["the page reported 'error: again'", "the page reported 'error: a'", "the page reported 'error: b'", "the page reported 'error: c'", "the page reported 'error: d'", 'and 2 more errors']],
  ['another version', (r) => { r.version = '9.8.6'; r.page.bridge = '9.8.6'; }, ['version is 9.8.6, expected 9.8.7', "desktop bridge answered '9.8.6'"]],
  ['no bridge to the desktop', (r) => { r.page.bridge = false; }, ["desktop bridge answered 'False'"]],
  ['a local server that does not answer', (r) => { r.page.config = 'TypeError: Failed to fetch'; }, ['the local server did not return the settings']],
  ['a page that crashed', (r) => { r.page = { error: 'the page ended: crashed' }; r.demo = null; r.windows = []; }, ['page error: the page ended: crashed']],
];

test('a broken program is refused, and the check says what is wrong with it', { skip }, async () => {
  const wrong: string[] = [], queue = BROKEN.slice();
  // (four at a time: each needs a second)
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const [name, change, expected] = next, report = good();
      change(report);
      const { code, out, problems } = await check(reports(report));
      const said = problems.length === expected.length && expected.every((e, i) => (typeof e === 'string' ? problems[i] === e : e.test(problems[i])));
      if (code !== 1 || !said || /Smoke test passed/.test(out)) wrong.push(`${name}: exit code ${code}, problems ${JSON.stringify(problems)}`);
    }
  }));
  assert.deepEqual(wrong, []);
});

test('a program without a report, one that says nothing and one that never ends are refused', { skip }, async () => {
  // the last one even prints a good report, but hangs when it should quit; the check stops it with all it started
  const pid = path.join(dir, 'pid.txt'), js = path.join(dir, 'hang.cjs');
  writeFileSync(js, `require('fs').writeFileSync(${JSON.stringify(pid)}, String(process.pid)); console.log('KZDS_SMOKE ' + ${JSON.stringify(JSON.stringify(good()))}); setInterval(() => {}, 1000);`);
  const [failed, silent, hangs] = await Promise.all([
    check(program('echo KZDS_SMOKE_FAILED no free port')), check(program('rem')), check(program(`"${process.execPath}" "${js}"`), { seconds: 3 }),
  ]);
  assert.deepEqual([failed.code, failed.problems], [1, ['the program did not print its KZDS_SMOKE report']]);
  assert.match(failed.out, /no free port/, 'what it printed is in the log');
  assert.deepEqual([silent.code, silent.problems], [1, ['the program did not print its KZDS_SMOKE report']]);
  assert.deepEqual([hangs.code, hangs.problems], [1, ['the program did not finish its smoke test within 3 seconds']]);
  assert.throws(() => process.kill(Number(readFileSync(pid, 'utf8')), 0), 'it is stopped');
});

test('the program gets the made-up demo and folders of its own, and nothing of them is left', { skip }, async () => {
  const seen = path.join(dir, 'seen.json'), js = path.join(dir, 'look.cjs');
  writeFileSync(js, `
    const fs = require('fs'), path = require('path'), e = process.env;
    const demo = path.join(e.KZDS_DOWNLOADS_DIR, 'Kill-Zone Demo Studio', e.KZDS_SMOKE_DEMO);
    fs.writeFileSync(path.join(e.KZDS_SMOKE_DIR, 'settings.json'), '{}');
    fs.writeFileSync(${JSON.stringify(seen)}, JSON.stringify({ smoke: e.KZDS_SMOKE, demo, size: fs.statSync(demo).size, magic: fs.readFileSync(demo).toString('latin1', 0, 6), folders: [e.KZDS_SMOKE_DIR, e.KZDS_DOWNLOADS_DIR, e.KZDS_VIDEOS_DIR] }));
    console.log('KZDS_SMOKE ' + ${JSON.stringify(JSON.stringify(good()))});`);
  const { code, out } = await check(program(`"${process.execPath}" "${js}"`));
  assert.equal(code, 0, out);
  const saw = JSON.parse(readFileSync(seen, 'utf8')) as { smoke: string; demo: string; size: number; magic: string; folders: string[] };
  assert.deepEqual([saw.smoke, path.basename(saw.demo), saw.magic], ['1', 'made-up.dem', 'HLDEMO']);
  assert.ok(saw.size > 1e6);
  const run = path.dirname(saw.folders[0]);
  assert.match(path.basename(run), /^kzds-launch-check-/);
  assert.ok(saw.folders.every((f) => path.dirname(f) === run));
  assert.equal(existsSync(run), false, 'the folder of the run is deleted');
});
