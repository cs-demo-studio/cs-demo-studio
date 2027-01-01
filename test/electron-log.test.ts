// The installed program's log and the text of a problem report (electron/log.ts, electron/report.ts).
//   node test/electron-log.test.ts
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { logConsole, StudioLog } from '../electron/log.ts';
import { graphicsLines, programLines, reportText, userNameFilter } from '../electron/report.ts';
import { tidy } from './tidy.ts';

const dir = mkdtempSync(path.join(os.tmpdir(), 'kzds-log-test-'));
after(() => tidy(dir));
const read = (folder: string, name = 'studio.log') => readFileSync(path.join(folder, name), 'utf8');
async function until(what: () => boolean): Promise<void> {
  for (const t = performance.now(); !what();) {
    assert.ok(performance.now() - t < 15_000, `did not happen: ${what}`);
    await new Promise((r) => { setTimeout(r, 10); });
  }
}

/** The last lines, once everything is in the file. (The program waits for the disk for a second at most. Here it may take longer,
 *  when other tests keep the PC busy.) */
async function lastLines(log: StudioLog, count: number): Promise<string[]> {
  const from = performance.now(), state = log as unknown as { folder: string | null; busy: boolean; waiting: string[]; broken: boolean };
  for (;;) {
    const lines = await log.lastLines(count);
    if (!state.folder || state.broken || (!state.busy && !state.waiting.length)) return lines;
    assert.ok(performance.now() - from < 15_000, 'the log is not written');
  }
}

test('lines from before the folder is known are written too, with date and time', async () => {
  const folder = path.join(dir, 'a', 'logs');
  const log = new StudioLog({ date: () => new Date(2026, 0, 2, 3, 4, 5) });
  log.start('Program 1.0');
  log.write('info', '[export] begin');
  log.open(folder);
  log.write('error', 'went wrong\n  at one\n  at two');
  assert.deepEqual(await lastLines(log, 60), [
    '2026-01-02 03:04:05 [start] Program 1.0',
    '2026-01-02 03:04:05 [export] begin',
    '2026-01-02 03:04:05 ERROR: went wrong',
    '      at one',
    '      at two',
  ]);
  assert.equal(read(folder).split('\n').length, 6);
});

test('the log is two files of at most the limit, each with what the PC is at its top', async () => {
  const folder = path.join(dir, 'b');
  const limit = 20_000;
  let clock = 0;
  const log = new StudioLog({ limit, clock: () => clock });
  log.start('Program 1.0', 'Graphics card: made up');
  log.open(folder);
  for (let i = 0; i < 2000; i++) {
    clock += 100; // slow enough for every line to count
    log.write('info', `line ${i} ${'x'.repeat(60)}`);
    if (i % 50 === 0) await lastLines(log, 1);
  }
  const last = await lastLines(log, 60);
  assert.deepEqual(readdirSync(folder).sort(), ['studio.log', 'studio.old.log']);
  for (const f of ['studio.log', 'studio.old.log']) {
    assert.ok(statSync(path.join(folder, f)).size <= limit, `${f} has ${statSync(path.join(folder, f)).size} bytes`);
    assert.match(read(folder, f).split('\n')[0], /\[start\] Program 1\.0$/);
    assert.match(read(folder, f).split('\n')[1], /\[start\] Graphics card: made up$/);
  }
  assert.ok(statSync(path.join(folder, 'studio.old.log')).size > limit / 2);
  assert.match(last.at(-1)!, /line 1999 /);
  // the newest lines, also when they reach into the older file
  const numbers = (await lastLines(log, 250)).map((l) => /line (\d+) /.exec(l)?.[1]).filter(Boolean).map(Number);
  assert.equal(numbers.at(-1), 1999);
  assert.ok(numbers.length > 200);
  assert.ok(numbers.every((n, i) => !i || n === numbers[i - 1] + 1), 'no line is missing or in the wrong place');
});

test('a file that is already full is put aside at the start', async () => {
  const folder = path.join(dir, 'c');
  mkdirSync(folder);
  writeFileSync(path.join(folder, 'studio.log'), 'old\n'.repeat(500));
  const log = new StudioLog({ limit: 2000 });
  log.open(folder);
  log.write('info', 'new');
  await lastLines(log, 1);
  assert.match(read(folder), /^\S+ \S+ new\n$/);
  assert.equal(read(folder, 'studio.old.log'), 'old\n'.repeat(500));
});

test('an error of every drawn picture leaves a few lines, and their number', async () => {
  let clock = 0;
  const log = new StudioLog({ clock: () => clock });
  log.write('info', 'before');
  for (let i = 0; i < 60 * 60 * 10; i++) { // ten minutes
    log.write('error', 'cannot draw');
    clock += 1000 / 60;
  }
  const lines = await lastLines(log, 200);
  assert.ok(lines.length <= 7, lines.join('\n'));
  assert.match(lines[0], /before$/);
  assert.match(lines[2], /ERROR: cannot draw \(and \d+ more times before this\)$/);
  assert.match(lines.at(-1)!, /\[log\] \d+ more times: cannot draw$/);
});

test('an error that is written at once every time it comes costs no more lines than any other', async () => {
  const folder = path.join(dir, 'at-once');
  let clock = 0;
  const log = new StudioLog({ clock: () => clock });
  log.open(folder);
  log.write('info', 'before');
  for (let i = 0; i < 60 * 60; i++) { // a minute
    log.write('error', 'nothing caught this error: made up\n    at x (main.mjs:1:1)');
    log.flushSync();
    clock += 1000 / 60;
  }
  const lines = read(folder).split('\n').filter(Boolean);
  assert.match(lines[0], /before$/);
  assert.match(lines[1], /ERROR: nothing caught this error: made up$/);
  assert.ok(lines.length <= 7, lines.join('\n'));
  assert.match((await lastLines(log, 60)).at(-1)!, /\[log\] \d+ more times: nothing caught this error: made up$/);
});

test('the last line is the last one, also after a flood, and says before it what was only counted', () => {
  const folder = path.join(dir, 'last');
  const log = new StudioLog({ clock: () => 0 });
  log.open(folder);
  for (let i = 0; i < 500; i++) { log.write('info', `line ${i}`); log.write('warn', 'the same'); }
  log.end('the program has ended');
  const lines = read(folder).split('\n').filter(Boolean);
  assert.match(lines.at(-1)!, /the program has ended$/);
  assert.match(lines.at(-2)!, /\[log\] 499 more times: the same$/);
  assert.match(lines.at(-3)!, /\d+ more lines came too fast/);
  log.end();
  assert.equal(read(folder).split('\n').filter(Boolean).length, lines.length, 'nothing twice');
});

test('lines that differ but come too fast are counted, and the log goes on afterwards', async () => {
  let clock = 0;
  const log = new StudioLog({ clock: () => clock });
  for (let i = 0; i < 5000; i++) log.write('warn', `picture ${i}`);
  clock += 20_000;
  log.write('info', 'later');
  const lines = await lastLines(log, 200);
  assert.match(lines.at(-2)!, /4800 more lines came too fast/);
  assert.match(lines.at(-1)!, /later$/);
});

test('nothing that is wrong with the disk reaches the program', async () => {
  // a file stands where the folder should be
  const taken = path.join(dir, 'taken');
  writeFileSync(taken, 'x');
  const log = new StudioLog();
  log.open(taken);
  log.write('info', 'one');
  log.write('error', 'two');
  assert.match((await log.lastLines(5)).join('\n'), /one\n.*ERROR: two$/);
  log.flushSync();
  assert.equal(readFileSync(taken, 'utf8'), 'x');
  // and once the disk is there again the log goes on, with what waited
  const back = path.join(dir, 'back');
  writeFileSync(back, 'x');
  let clock = 0;
  const later = new StudioLog({ clock: () => clock });
  later.open(back);
  later.write('info', 'while it was away');
  await lastLines(later, 1);
  rmSync(back);
  clock += 60_000;
  later.write('info', 'afterwards');
  // (the file is there a moment before its lines are)
  await until(() => existsSync(path.join(back, 'studio.log')) && read(back).includes('afterwards'));
  assert.match(read(back), /while it was away\n.*afterwards\n$/);
  // endless lines while nothing can be written stay a small amount of memory
  for (let i = 0; i < 20_000; i++) log.start(`line ${i}`);
  assert.ok((log as unknown as { waiting: string[] }).waiting.length <= 2000);
});

test('the older file being held by another program costs old lines only', async (t) => {
  const folder = path.join(dir, 'held');
  mkdirSync(path.join(folder, 'studio.old.log'), { recursive: true }); // cannot be replaced by a rename
  writeFileSync(path.join(folder, 'studio.log'), 'old\n'.repeat(500));
  const log = new StudioLog({ limit: 2000 });
  log.open(folder);
  log.write('info', 'new');
  t.diagnostic((await log.lastLines(3)).join(' | '));
  assert.match(read(folder), /^\S+ \S+ new\n$/);
});

test('what waits is written at once when the program ends, once', async () => {
  const folder = path.join(dir, 'end');
  const log = new StudioLog();
  log.open(folder);
  log.write('info', 'first');
  log.flushSync();
  assert.match(read(folder), /first\n$/);
  // also while a write is under way
  log.write('info', 'second');
  void (log as unknown as { flush(): Promise<void> }).flush();
  log.write('info', 'third');
  log.flushSync();
  await new Promise((r) => { setTimeout(r, 300); });
  assert.deepEqual(read(folder).split('\n').filter(Boolean).map((l) => l.split(' ').pop()), ['first', 'second', 'third']);
});

test('a text whose writing has just begun when the program ends is there all the same', async () => {
  const folder = path.join(dir, 'midway');
  const log = new StudioLog();
  log.open(folder);
  const inside = log as unknown as { flush(): Promise<void>; writing: object | null };
  for (let i = 0; i < 40; i++) {
    log.write('info', `text ${i}`);
    const done = inside.flush();
    while (!inside.writing) await new Promise((r) => { setImmediate(r); });
    for (let turns = i % 4; turns > 0 && inside.writing; turns--) await new Promise((r) => { setImmediate(r); });
    log.flushSync();
    assert.match(read(folder), new RegExp(`text ${i}\\n`));
    await done;
  }
  const texts = read(folder).split('\n').filter(Boolean).map((l) => Number(l.split(' ').pop()));
  assert.deepEqual([...new Set(texts)], Array.from({ length: 40 }, (_, i) => i));
  assert.ok(texts.length <= 80, 'at most twice');
});

test('a log folder that is emptied while the program runs is filled again', async () => {
  const folder = path.join(dir, 'emptied');
  const log = new StudioLog();
  log.start('Program 1.0');
  log.open(folder);
  await lastLines(log, 1);
  rmSync(folder, { recursive: true });
  log.write('info', 'still here');
  await lastLines(log, 1);
  assert.match(read(folder), /Program 1\.0\n.*still here\n$/);
});

test('the console of the program goes into the log and is still printed', async () => {
  const printed: unknown[][] = [];
  const target = { debug() {}, info() {}, log: (...a: unknown[]) => { printed.push(a); }, warn() {}, error() { throw new Error('the console is gone'); } } as unknown as Console;
  const log = new StudioLog();
  logConsole(log, target);
  target.log('[content] %d files', 3);
  target.error('failed:', new Error('made up'));
  assert.deepEqual(printed, [['[content] %d files', 3]]);
  const text = (await lastLines(log, 20)).join('\n');
  assert.match(text, /\[content\] 3 files\n/);
  assert.match(text, /ERROR: failed: Error: made up\n\s+at /);
});

test('printing something never fails, whatever it is', async () => {
  const log = new StudioLog();
  const target = { debug() {}, info() {}, log() {}, warn() {}, error() {} } as unknown as Console;
  logConsole(log, target);
  const inspected = { [Symbol.for('nodejs.util.inspect.custom')]() { throw new Error('made up'); } };
  const text = { toString() { throw new Error('made up'); } };
  target.error('[crash] nothing caught this error:', inspected);
  target.warn('%s is not there', text);
  target.log(Object.create(null), Symbol('x'), new Proxy({}, { get() { throw new Error('made up'); } }));
  const lines = (await lastLines(log, 20)).map((l) => l.slice(20));
  assert.equal(lines[0], 'ERROR: [crash] nothing caught this error: (something that cannot be shown)');
  assert.equal(lines[1], 'warning: %s is not there { toString: [Function: toString] }', 'what can be shown is shown');
  assert.equal(lines.length, 3);
});

test('the Windows user name is taken out of paths', () => {
  const hide = userNameFilter('C:\\Users\\Jo Smith', 'jsmith');
  assert.equal(hide('open C:\\Users\\Jo Smith\\Videos\\a.mp4'), 'open C:\\Users\\<user>\\Videos\\a.mp4');
  assert.equal(hide('open c:/users/jo smith/Videos'), 'open c:/users/<user>/Videos');
  assert.equal(hide('"C:\\\\Users\\\\Jo Smith\\\\Videos"'), '"C:\\\\Users\\\\<user>\\\\Videos"');
  assert.equal(hide('file:///C:/Users/Jo%20Smith/a.js:12'), 'file:///C:/Users/<user>/a.js:12');
  assert.equal(hide('/api/demo?path=C%3A%5CUsers%5CJo%20Smith%5Ca.dem'), '/api/demo?path=C%3A%5CUsers%5C<user>%5Ca.dem');
  assert.equal(hide('C:\\Users\\JOSMIT~1\\AppData\\Local\\Temp'), 'C:\\Users\\<user>\\AppData\\Local\\Temp');
  assert.equal(hide('D:\\jsmith\\demos and E:\\Backup\\Jo Smith'), 'D:\\<user>\\demos and E:\\Backup\\<user>');
  assert.equal(hide('C:\\Users\\Jo Smith is not there.'), 'C:\\Users\\<user> is not there.');
  // somebody else's folder, and a user folder in another place
  assert.equal(hide('C:\\Users\\Another One\\x'), 'C:\\Users\\<user>\\x');
  assert.equal(userNameFilter('E:\\Profiles\\jo', 'jo')('E:\\Profiles\\jo\\x'), 'E:\\Profiles\\<user>\\x');
  // nothing else changes
  for (const t of ['C:\\Users\\Public\\Videos\\a.mp4', 'jsmithson\\x and D:\\jsmiths\\y', 'maps/de_dust2.bsp', 'jsmith killed bot with ak47']) assert.equal(hide(t), t);
  assert.equal(hide(hide('C:\\Users\\Jo Smith\\a')), 'C:\\Users\\<user>\\a');
  assert.equal(userNameFilter('', '')('C:\\x'), 'C:\\x');
  assert.equal(userNameFilter('C:\\Users\\a+b (c)$1', 'x')('D:\\a+b (c)$1\\y'), 'D:\\<user>\\y');
  assert.equal(userNameFilter('C:\\Users\\\ud800', 'x')('C:\\Users\\\ud800\\y'), 'C:\\Users\\<user>\\y');
});

test('the log itself never holds the user name', async () => {
  const folder = path.join(dir, 'names');
  const log = new StudioLog({ clean: userNameFilter('C:\\Users\\Jo Smith', 'jsmith') });
  log.open(folder);
  log.write('info', '[export] saved -> C:\\Users\\Jo Smith\\Videos\\a.mp4');
  log.flushSync();
  assert.match(read(folder), /C:\\Users\\<user>\\Videos\\a\.mp4\n$/);
});

test('the report has the PC, the open demo and the last 60 lines', () => {
  const about = [
    ...programLines({ name: 'Program', version: '3.2.0', kind: 'portable copy' }),
    ...graphicsLines({ gpuDevice: [
      { vendorId: 0x10de, deviceId: 0x1f02, deviceString: 'NVIDIA GeForce RTX 2070', driverVersion: '32.0.16.2124' },
      { vendorId: 0x1414, deviceId: 0x8c, deviceString: 'Microsoft Basic Render Driver', driverVersion: '10.0.1' },
    ] }, { webgl: 'enabled', video_encode: 'disabled_software', raw_draw: 'disabled_off_ok' }),
  ];
  const text = reportText(about, ['Open demo: de_inferno, 34:12', 7, '', 'Game: found\n'], Array.from({ length: 100 }, (_, i) => `line ${i}`));
  const lines = text.split('\n');
  assert.equal(lines[0], 'Program 3.2.0 (portable copy)');
  assert.match(text, /\nMemory: \d+\.\d GB \(\d+\.\d GB free\)\nProcessor: .*\d+ threads\n/);
  assert.match(text, /\nGraphics card: NVIDIA GeForce RTX 2070, driver 32\.0\.16\.2124\nGraphics features: webgl enabled, video_encode disabled_software\n/);
  assert.match(text, /\nOpen demo: de_inferno, 34:12\nGame: found\n\nLast 60 lines of the log:\nline 40\n/);
  assert.equal(lines.at(-1), 'line 99');
  // a page that says too much does not push the rest away
  assert.equal(reportText([], Array(100).fill('from the page'), []).match(/from the page/g)!.length, 20);
});

test('graphics facts that are missing or strange do not break the report', () => {
  assert.deepEqual(graphicsLines(null, null), ['Graphics card: not known']);
  assert.deepEqual(graphicsLines({ gpuDevice: [null, 3, { vendorId: 4098, deviceId: 26657 }] }, 'x'), ['Graphics card: vendor 0x1002, device 0x6821']);
  // only Windows' stand-in: no driver for the real card
  assert.deepEqual(graphicsLines({ gpuDevice: [{ vendorId: 0x1414, deviceString: 'Microsoft Basic Render Driver' }] }, {}), ['Graphics card: Microsoft Basic Render Driver']);
  assert.ok(existsSync(dir));
});
