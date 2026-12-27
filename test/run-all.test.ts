// The test runner itself (test/run-all.ts), on made-up test files: what each prints stays together, a
// failure is named, and neither a test that hangs nor a program a test leaves behind can hold it up.
//   node test/run-all.test.ts
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { tidy } from './tidy.ts';

const dir = mkdtempSync(path.join(os.tmpdir(), 'kzds-runner-test-'));
after(() => tidy(dir));

/** Runs the runner on a folder with these test files. */
function runAll(files: Record<string, string>, seconds = 120): { code: number | null; out: string; took: number; folder: string } {
  const folder = mkdtempSync(path.join(dir, 'tests-'));
  writeFileSync(path.join(folder, 'package.json'), '{ "type": "module" }');
  for (const [name, text] of Object.entries(files)) writeFileSync(path.join(folder, name), text);
  const started = performance.now();
  const r = spawnSync(process.execPath, [path.join(import.meta.dirname, 'run-all.ts'), folder, String(seconds)], { encoding: 'utf8', windowsHide: true, timeout: 60_000 });
  return { code: r.status, out: r.stdout, took: (performance.now() - started) / 1000, folder };
}
const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true; } catch { return false; } };
const pidIn = (file: string): number => Number(readFileSync(file, 'utf8'));

/** Prints twenty lines with a pause after each, so that two of them would mix. */
const slowly = (word: string): string => `for (let i = 0; i < 20; i++) { console.log('${word} ' + i); await new Promise((r) => setTimeout(r, 15)); }`;
/** Starts a program that would run for a minute with the test's own output, and notes its number. As long as it
 *  runs it writes into beat.txt. */
const starts = (options: string): string => `import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
const beats = 'const beat = () => require("fs").writeFileSync(process.argv[1], String(process.hrtime.bigint())); beat(); setInterval(beat, 50); setTimeout(() => process.exit(), 60000);';
const child = spawn(process.execPath, ['-e', beats, import.meta.dirname + '/beat.txt'], { stdio: 'inherit', windowsHide: true${options} });
writeFileSync(import.meta.dirname + '/child.txt', String(child.pid));`;

test('all good: exit code 0, every file once, what it printed in one piece', () => {
  const { code, out } = runAll({ 'a.test.ts': slowly('one'), 'b.test.ts': slowly('two'), 'c.test.ts': 'const n: number = 1; console.error(`a line for errors ${n}`);', 'helper.ts': 'console.log("not a test")' });
  assert.equal(code, 0);
  assert.match(out, /\n3 of 3 test files passed\n$/);
  for (const word of ['one', 'two']) assert.ok(out.includes(Array.from({ length: 20 }, (_, i) => `${word} ${i}\n`).join('')), `${word}: ${out}`);
  assert.match(out, /\n# a\.test\.ts \(\d+\.\d s\)\none 0\n/);
  assert.match(out, /\n# c\.test\.ts \(\d+\.\d s\)\na line for errors 1\n/);
  assert.doesNotMatch(out, /not a test/);
});

test('a test that fails and one that hangs are named, and the others still run', async () => {
  const { code, out, took, folder } = runAll({
    'a-bad.test.ts': 'console.log("before the failure"); process.exitCode = 3;',
    'b-hangs.test.ts': `${starts('')}\nconsole.log('waiting for ever'); setInterval(() => {}, 1000);`,
    'c-throws.test.ts': 'throw new Error("made up");',
    'd-good.test.ts': 'console.log("still here");',
  }, 5);
  assert.equal(code, 1);
  assert.match(out, /\n1 of 4 test files passed; failed: a-bad\.test\.ts, b-hangs\.test\.ts, c-throws\.test\.ts\n$/);
  assert.match(out, /before the failure\na-bad\.test\.ts failed \(exit code 3\)\n/);
  assert.match(out, /waiting for ever\nb-hangs\.test\.ts did not end within 5 seconds and was stopped\n/);
  assert.match(out, /Error: made up/);
  assert.match(out, /still here/);
  assert.ok(took < 40, `${took} s`);
  if (process.platform === 'win32') {
    // (not told by its number, which another program may have by now)
    const file = path.join(folder, 'beat.txt'), beat = () => (existsSync(file) ? readFileSync(file, 'utf8') : ''), last = beat();
    await new Promise((r) => { setTimeout(r, 500); });
    assert.equal(beat(), last, 'what it started ends with it');
  }
});

test('a test that leaves a program behind does not hold up the run', () => {
  const { code, out, took, folder } = runAll({ 'a.test.ts': `${starts(', detached: true')}\nchild.unref();\nconsole.log('done');` });
  const pid = path.join(folder, 'child.txt');
  try {
    assert.equal(code, 0);
    assert.match(out, /\ndone\n\n1 of 1 test files passed\n$/);
    assert.ok(took < 40, `${took} s`);
  } finally { if (existsSync(pid) && alive(pidIn(pid))) process.kill(pidIn(pid)); }
});
