// Runs every unit test file (test/*.test.ts) with plain Node, a few side by side, and fails when any of
// them fails. What a file prints comes in one piece when it has ended. A file that has not ended after
// five minutes is stopped and counts as failed, so a test that hangs cannot hold up the whole run. (The
// longest one takes about 40 seconds, and three times that on a PC that is busy with something else.)
//   node test/run-all.ts [folder] [seconds]
import { spawn } from 'node:child_process';
import { readdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(process.argv[2] ?? import.meta.dirname);
const seconds = Number(process.argv[3] ?? 300);
const files = readdirSync(dir).filter((f) => f.endsWith('.test.ts')).sort();
const failed: string[] = [];

function run(file: string): Promise<void> {
  return new Promise((resolve) => {
    const started = performance.now(), output: Buffer[] = [];
    const child = spawn(process.execPath, [path.join(dir, file)], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    for (const stream of [child.stdout, child.stderr]) stream.on('data', (part: Buffer) => { output.push(part); });
    let problem = '', told = false;
    const end = (): void => {
      if (told) return;
      told = true;
      clearTimeout(limit);
      child.stdout.destroy();
      child.stderr.destroy();
      if (problem) failed.push(file);
      const took = `${((performance.now() - started) / 1000).toFixed(1)} s`;
      process.stdout.write(`\n# ${file} (${took})\n${Buffer.concat(output).toString('utf8')}${problem ? `${problem}\n` : ''}`);
      resolve();
    };
    const limit = setTimeout(() => {
      problem = `${file} did not end within ${seconds} seconds and was stopped`;
      child.kill('SIGKILL');   // on Windows the programs it started end with it
      setTimeout(end, 5000);   // should the system not let go of it
    }, seconds * 1000);
    child.on('error', (err) => { problem = `${file} could not be started: ${err.message}`; end(); });
    child.on('exit', (code, signal) => {
      if (code !== 0) problem ||= `${file} failed (${signal ?? `exit code ${code}`})`;
      // the output is whole on 'close'; a program the test left running would keep that from coming
      setTimeout(end, 1000);
    });
    child.on('close', end);
  });
}

const queue = files.slice();
await Promise.all(Array.from({ length: Math.min(4, os.availableParallelism()) }, async () => {
  for (let file = queue.shift(); file; file = queue.shift()) await run(file);
}));
failed.sort();
const summary = `\n${files.length - failed.length} of ${files.length} test files passed${failed.length ? `; failed: ${failed.join(', ')}` : ''}\n`;
process.stdout.write(summary, () => process.exit(failed.length ? 1 : 0));
