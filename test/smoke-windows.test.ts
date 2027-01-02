// The launch check of a built program: the script (tools/smoke-windows.ps1) tried on stand-ins for the
// program, and what it makes of the reports of good and broken ones (tools/smoke-report.ps1). Every kind
// of broken one has to be refused. Windows only. How the program makes its report is tried in
// test/smoke-page.test.ts.
//   node test/smoke-windows.test.ts
import assert from 'node:assert/strict';
import { after, describe, test } from 'node:test';
import { spawn } from 'node:child_process';
import { closeSync, existsSync, lstatSync, mkdtempSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { NO_GAME } from '../src/app/app.ts';
import { SAMPLE, SAMPLE_FACTS } from '../src/app/sample.ts';
import type { GameFS } from '../src/core/gamefs.ts';
import { APP_NAME } from '../src/core/product.ts';
import { loadHud } from '../src/hud/index.ts';
import { loadMap } from '../src/render/map/index.ts';
import { DEFAULT_SHOWS } from './made-up-demo.ts';
import { tidy } from './tidy.ts';

const VERSION = '9.8.7';
const TOOLS = path.join(import.meta.dirname, '..', 'tools');
const windows = process.platform === 'win32';
const dir = mkdtempSync(path.join(os.tmpdir(), 'kzds-smoke-test-'));
after(() => tidy(dir));

/** The PowerShells of this PC: the workflows use pwsh, Windows itself brings powershell. */
const shells = !windows ? [] : ['pwsh', 'powershell'].filter((name) => (process.env.PATH ?? '').split(';').some((folder) => {
  try { lstatSync(path.join(folder, `${name}.exe`)); return true; } catch { return false; }
}));

let started = 0;
function powershell(shell: string, script: string, ...args: string[]): Promise<{ code: number | null; out: string }> {
  // What it prints goes into a file. Pipes stay open for seconds after its end on a busy PC, until the
  // console that Windows starts for it is gone too.
  const file = path.join(dir, `output ${++started}.txt`), output = openSync(file, 'w');
  return new Promise((resolve, reject) => {
    const p = spawn(shell, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, ...args], { windowsHide: true, stdio: ['ignore', output, output] });
    p.on('error', reject);
    p.on('exit', (code) => { closeSync(output); resolve({ code, out: readFileSync(file, 'utf8') }); });
  });
}

/** Runs the check on a program; gives its exit code, all it printed and the problems it named. */
async function check(program: string, { shell = shells[0], seconds = 60 } = {}): Promise<{ code: number | null; out: string; problems: string[] }> {
  const { code, out } = await powershell(shell, path.join(TOOLS, 'smoke-windows.ps1'), '-Exe', program, '-Version', VERSION, '-Seconds', String(seconds));
  const lines = out.split(/\r?\n/), at = lines.indexOf('problems:') + 1, problems: string[] = [];
  for (let i = at; at && lines[i]?.startsWith('  '); i++) problems.push(lines[i].trim());
  return { code, out, problems };
}

/** The problems with each of these reports, without starting anything for them: that would take minutes
 *  on a busy PC. */
async function judge(reports: unknown[], shell: string): Promise<string[][]> {
  const list = path.join(dir, `reports for ${shell}.json`), script = path.join(dir, 'judge.ps1');
  writeFileSync(list, JSON.stringify({ reports, shows: DEFAULT_SHOWS }));
  writeFileSync(script, `param([string]$Tools, [string]$List)
. "$Tools\\smoke-report.ps1"
$all = Get-Content -LiteralPath $List -Raw -Encoding UTF8 | ConvertFrom-Json
foreach ($r in $all.reports) { ConvertTo-Json -Compress -InputObject @(Get-ReportProblem $r '${VERSION}' $all.shows) }
`);
  const { out } = await powershell(shell, script, '-Tools', TOOLS, '-List', list), lines = out.trim().split(/\r?\n/);
  assert.equal(lines.length, reports.length, out);
  return lines.map((l) => JSON.parse(l) as string[]);
}

let programs = 0;
/** A program that runs these lines of a batch file. */
function program(...lines: string[]): string {
  const file = path.join(dir, `program ${++programs}.cmd`);
  writeFileSync(file, ['@echo off', ...lines, ''].join('\r\n'));
  return file;
}
/** A program that prints this report. */
function reports(report: unknown): string {
  const text = path.join(dir, `report ${programs + 1}.txt`);
  writeFileSync(text, `KZDS_SMOKE ${JSON.stringify(report)}\n`);
  return program(`type "${text}"`);
}

// What the program itself says without the game: its own loaders, with folders that have nothing in them.
const nothing = { read: async () => null, readText: async () => null } as unknown as GameFS;
const said = async (load: Promise<unknown>): Promise<string> => load.then(() => '', (err: Error) => err.message);
const MISSING: string[] = [], warn = console.warn;
console.warn = (...words) => { MISSING.push(`warning: ${words.join(' ')}`); };
const NO_MAP = `Map de_dust2 not shown: ${await said(loadMap(nothing, 'de_dust2'))}`;
const NO_HUD = await said(loadHud(nothing)), NO_HUD_LINE = `error: [studio] HUD unavailable Error: ${NO_HUD}`;
console.warn = warn;
/** Warnings of the browser itself, as they come without a graphics card. */
const BROWSER = [
  'warning: [.WebGL-0x611c0043b600]GL Driver Message (OpenGL, Performance, GL_CLOSE_PATH_NV, High): GPU stall due to ReadPixels',
  'warning: []Automatic fallback to software WebGL has been deprecated.', 'warning: Electron Security Warning (Insecure Resources) This renderer process\nloads resources',
];
interface Shown { name: string; title: string; players: number; rounds: number; clips: number }
/** What the program reports at its first start on a PC without the game. */
const good = () => ({
  url: 'http://kzds.localhost/', server: 'http://127.0.0.1:1/', version: VERSION, userData: 'x',
  page: {
    title: 'CS Demo Studio', origin: 'http://kzds.localhost', bridge: VERSION as string | false, dialogs: ['Open Demo', 'Counter-Strike 1.6'],
    text: 'Open Demo...\nClips\nEdit\nExport\nNo demo open', config: { outputDir: 'C:\\x', gameFound: false, firstStart: true } as object | string, sites: [],
  } as Record<string, unknown>,
  windows: ['Counter-Strike 1.6', 'Open Demo'],
  sample: { name: SAMPLE.name, title: 'Sample match  ·  de_inferno', ...SAMPLE_FACTS } as Shown | null,
  demo: { name: 'made-up.dem', title: 'made-up  ·  de_dust2', ...DEFAULT_SHOWS } as Shown | null,
  saved: true,
  problems: [`HUD: ${NO_HUD}`, NO_MAP, NO_GAME],
  missing: '',
  log: [
    ...BROWSER, ...MISSING, 'warning: [viewer] sprite not found: sprites/blood.spr', 'warning: [audio] 11 of 11 sounds not found or unreadable: player/die1.wav',
    NO_HUD_LINE, 'error: ResizeObserver loop completed with undelivered notifications.',
  ],
});
type Report = ReturnType<typeof good>;

/** The same on a PC with the game. */
const withGame = (): Report => {
  const r = good();
  r.page.config = { outputDir: 'C:\\x', gameFound: true, firstStart: true };
  Object.assign(r, { windows: [APP_NAME, 'Open Demo'], problems: [], log: BROWSER.slice() });
  return r;
};

/** What is broken, the report of it, and the problems the check has to name. */
const BROKEN: [string, (r: Report) => Report | void, (string | RegExp)[]][] = [
  ['the window stays empty', (r) => { r.page.text = ''; r.windows = []; r.demo = null; r.missing = 'the main window'; }, ['did not come: the main window']],
  ['a page that says it could not start', (r) => { r.page.text = 'CS Demo Studio could not start: x is not a function'; r.missing = 'the main window'; r.demo = null; }, ['the page says that it could not start', 'did not come: the main window']],
  ['the hint for dropped files is taken for the Open Demo window', (r) => { r.windows = [APP_NAME]; r.demo = null; }, ['the Open Demo window did not come']],
  ['the window of the first start does not come', () => ({ ...withGame(), windows: ['Open Demo'], sample: null }), ['the window of the first start did not come']],
  ['the window about the missing game does not come', (r) => { r.windows = ['Open Demo']; r.sample = null; r.page.config = { outputDir: 'C:\\x', gameFound: false, firstStart: false }; }, ['the window of the first start did not come']],
  ['the sample match was not even tried', (r) => { r.sample = null; }, ['the sample match was not opened']],
  ['a clip of the sample match is missing', (r) => { r.sample!.clips--; }, [`${SAMPLE_FACTS.clips - 1} clips of the sample match on screen, expected ${SAMPLE_FACTS.clips}`]],
  ['the demo does not open', (r) => { r.demo = null; r.missing = 'made-up.dem on screen (broken)'; r.log.push('error: [studio] opening the demo failed Error: broken'); }, ['did not come: made-up.dem on screen (broken)', "the page reported 'error: [studio] opening the demo failed Error: broken'"]],
  ['the demo was not even tried', (r) => { r.demo = null; }, ['the demo was not opened']],
  ['a player is missing', (r) => { r.demo!.players = 9; }, ['9 players on screen, expected 10']],
  ['no rounds and no clips', (r) => { r.demo!.rounds = 0; r.demo!.clips = 0; }, [`0 rounds on screen, expected ${DEFAULT_SHOWS.rounds}`, `0 clips on screen, expected ${DEFAULT_SHOWS.clips}`]],
  ['a script error', (r) => { r.log.push('error: Uncaught TypeError: x is not a function\n    at boot'); }, ["the page reported 'error: Uncaught TypeError: x is not a function'"]],
  ['a script the page may not run', (r) => { r.log = ['warning: Loading the script \'x.js\' violates the following Content Security Policy directive: "script-src \'none\'"']; }, [/^the page reported 'warning: Loading the script/]],
  ['a script of the wrong kind', (r) => { r.log = ['warning: Failed to load module script: Expected a JavaScript module script']; }, [/^the page reported 'warning: Failed to load module script/]],
  ['a map part that does not load', (r) => { r.problems[1] = 'Map de_dust2 not shown: Map loader: src/render/map/index.ts failed to load (x).'; }, ["the program says 'Map de_dust2 not shown: Map loader: src/render/map/index.ts failed to load (x).'"]],
  ['no map and no HUD although the game is there', () => ({ ...withGame(), problems: [NO_GAME, NO_MAP, `HUD: ${NO_HUD}`], log: [NO_HUD_LINE] }), [`the program says '${NO_GAME}'`, `the program says '${NO_MAP}'`, `the program says 'HUD: ${NO_HUD}'`, `the page reported '${NO_HUD_LINE}'`]],
  ['no game sound, and models that could not be loaded', (r) => { r.problems.push('No game sound: broken', 'Models could not be loaded: broken'); }, ["the program says 'No game sound: broken'", "the program says 'Models could not be loaded: broken'"]],
  ['edits that are not saved', (r) => { r.saved = false; }, ['an edit was gone after the page was loaded again']],
  ['a report that does not say whether edits are saved', (r) => { delete (r as Partial<Report>).saved; }, ['an edit was gone after the page was loaded again']],
  ['parts that only warn', (r) => { r.log.push('warning: [queue] the render queue could not be opened; it is kept only while the program runs Error: x', 'warning: [studio] analysis unavailable Error: x'); },
    ["the page reported 'warning: [queue] the render queue could not be opened; it is kept only while the program runs Error: x'", "the page reported 'warning: [studio] analysis unavailable Error: x'"]],
  ['a model that is there and cannot be read', (r) => { r.log.push('warning: [viewer] studio model models/p_ak47.mdl failed to load: x'); }, ["the page reported 'warning: [viewer] studio model models/p_ak47.mdl failed to load: x'"]],
  ['the same error twice, and six more', (r) => { r.log = ['again', 'again', ...'abcdef'].map((text) => `error: ${text}`); },
    ["the page reported 'error: again'", "the page reported 'error: a'", "the page reported 'error: b'", "the page reported 'error: c'", "the page reported 'error: d'", 'and 2 more']],
  ['another version', (r) => { r.version = '9.8.6'; r.page.bridge = '9.8.6'; }, ['version is 9.8.6, expected 9.8.7', "desktop bridge answered '9.8.6'"]],
  ['no bridge to the desktop', (r) => { r.page.bridge = false; }, ["desktop bridge answered 'False'"]],
  ['a local server that does not answer', (r) => { r.page.config = 'TypeError: Failed to fetch'; }, ['the local server did not return the settings']],
  ['a page that crashed', (r) => { r.page = { error: 'the page ended: crashed' }; r.demo = null; r.windows = []; }, ['page error: the page ended: crashed']],
];

// Everything at once: on a busy PC each start of a program waits for its turn, so in a row they would
// add up to minutes.
describe('the launch check', { concurrency: true, skip: !windows && 'needs Windows' }, () => {
  test('what is wrong with a program, going by its report', async () => { await Promise.all(shells.map(async (shell) => {
    const cases: [string, Report, (string | RegExp)[]][] = [
      ['good, without the game', good(), []], ['good, with the game', withGame(), []], ['good, used before', { ...withGame(), page: { ...withGame().page, config: { outputDir: 'C:\\x', gameFound: true, firstStart: false } }, windows: ['Open Demo'], sample: null }, []],
    ];
    // started with a demo, as by a double-click on one: no window of its own, and no sample match
    const file = (more: object): Report => Object.assign(withGame(), { windows: [], sample: null, saved: undefined, file: 'made-up.dem', plays: true }, more) as unknown as Report;
    cases.push(['started with a demo', file({}), []], ['started with a demo that does not play', file({ plays: false }), ['the demo does not play']],
      ['started with a demo, and another one opened', file({ demo: { ...good().demo!, players: 3 } }), ['3 players on screen, expected 10']]);
    for (const [name, change, expected] of BROKEN) { const r = good(); cases.push([name, change(r) ?? r, expected]); }
    const problems = await judge(cases.map(([, report]) => report), shell), wrong: string[] = [];
    cases.forEach(([name, , expected], i) => {
      const said = problems[i].length === expected.length && expected.every((e, k) => (typeof e === 'string' ? problems[i][k] === e : e.test(problems[i][k])));
      if (!said) wrong.push(`${name}: ${JSON.stringify(problems[i])}`);
    });
    assert.deepEqual(wrong, [], shell);
  })); });

  test('a good program gets the made-up demo and folders of its own, and passes', async () => { await Promise.all(shells.map(async (shell) => {
    const seen = path.join(dir, `seen by ${shell}.json`), js = path.join(dir, `look ${shell}.cjs`);
    writeFileSync(js, `
      const fs = require('fs'), path = require('path'), e = process.env;
      const demo = path.join(e.KZDS_DOWNLOADS_DIR, 'CS Demo Studio', e.KZDS_SMOKE_DEMO);
      fs.writeFileSync(path.join(e.KZDS_SMOKE_DIR, 'settings.json'), '{}');
      fs.writeFileSync(${JSON.stringify(seen)}, JSON.stringify({ smoke: e.KZDS_SMOKE, demo, size: fs.statSync(demo).size, magic: fs.readFileSync(demo).toString('latin1', 0, 6), folders: [e.KZDS_SMOKE_DIR, e.KZDS_DOWNLOADS_DIR, e.KZDS_VIDEOS_DIR] }));
      console.log('KZDS_SMOKE ' + ${JSON.stringify(JSON.stringify(good()))});`);
    const { code, out, problems } = await check(program(`"${process.execPath}" "${js}"`), { shell });
    assert.deepEqual([code, problems], [0, []], `${shell}: ${out}`);
    assert.match(out, /^Smoke test passed\./m);
    const saw = JSON.parse(readFileSync(seen, 'utf8')) as { smoke: string; demo: string; size: number; magic: string; folders: string[] };
    assert.deepEqual([saw.smoke, path.basename(saw.demo), saw.magic], ['1', 'made-up.dem', 'HLDEMO']);
    assert.ok(saw.size > 1e6);
    const run = path.dirname(saw.folders[0]);
    assert.match(path.basename(run), /^kzds-launch-check-/);
    assert.ok(saw.folders.every((f) => path.dirname(f) === run));
    assert.equal(existsSync(run), false, 'the folder of the run is deleted');
  })); });

  test('a program with a bad report is refused', async () => { await Promise.all(shells.map(async (shell) => {
    const { code, out, problems } = await check(reports({ ...good(), demo: null, saved: false }), { shell });
    assert.deepEqual([code, problems], [1, ['the demo was not opened']], `${shell}: ${out}`);
    assert.doesNotMatch(out, /^Smoke test passed/m);
  })); });

  test('so is one without a report', async () => {
    const { code, out, problems } = await check(program('echo KZDS_SMOKE_FAILED no free port'));
    assert.deepEqual([code, problems], [1, ['the program did not print its KZDS_SMOKE report']]);
    assert.match(out, /no free port/, 'what it printed is in the log');
  });

  test('and one that never ends, which is stopped', async () => {
    // it even prints a good report, but hangs when it should quit; the check stops it with all it started
    const file = path.join(dir, 'beat.txt'), js = path.join(dir, 'hang.cjs');
    writeFileSync(js, `const beat = () => require('fs').writeFileSync(${JSON.stringify(file)}, String(process.hrtime.bigint())); beat(); console.log('KZDS_SMOKE ' + ${JSON.stringify(JSON.stringify(good()))}); setInterval(beat, 50);`);
    const { code, problems } = await check(program(`"${process.execPath}" "${js}"`), { seconds: 5 });
    assert.deepEqual([code, problems], [1, ['the program did not finish its smoke test within 5 seconds']]);
    // (not told by its number, which another program may have by now; on a very busy PC it was stopped before it began)
    const beat = () => (existsSync(file) ? readFileSync(file, 'utf8') : ''), last = beat();
    await new Promise((r) => { setTimeout(r, 500); });
    assert.equal(beat(), last, 'it is stopped');
  });
});
