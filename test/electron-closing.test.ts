// Closing the installed program: what is asked, how the page saves, what is stopped, and what
// "a video is being made" does to Windows (electron/closing.ts, electron/busy.ts, server/content.ts).
//   node test/electron-closing.test.ts
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { existsSync, mkdtempSync, readdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { BusyState, readBusy } from '../electron/busy.ts';
import { atMost, PageSave, prepareToLeave, type LeaveParts, type Saved } from '../electron/closing.ts';
import { tidy } from './tidy.ts';

// the server keeps its files under KZDS_DATA_DIR: point it at a folder of this run before it loads
const dataDir = mkdtempSync(path.join(os.tmpdir(), 'kzds-closing-test-'));
process.env.KZDS_DATA_DIR = dataDir;
process.env.KZDS_KZ_OFFLINE = '0';
const content = await import('../server/content.ts');
after(() => tidy(dataDir));

/** The parts of a close, with a list of what happened. */
function parts(o: { working?: 'export' | 'queue'; stop?: boolean; saved?: Saved; unsaved?: boolean; stuck?: boolean }): LeaveParts & { log: string[] } {
  const log: string[] = [];
  return {
    log,
    working: () => o.working ?? null,
    confirmStop: async (what) => { log.push(`ask about the ${what}`); return !!o.stop; },
    save: async () => { log.push('save'); return o.saved ?? { kind: 'saved' }; },
    confirmUnsaved: async (reason) => { log.push(`not saved: ${reason}`); return !!o.unsaved; },
    confirmStuck: async () => { log.push('no answer'); return !!o.stuck; },
  };
}

test('closing saves first', async () => {
  const p = parts({});
  assert.equal(await prepareToLeave(p), 'go');
  assert.deepEqual(p.log, ['save']);
});

test('while a video or the queue is made it is asked about first', async () => {
  const stay = parts({ working: 'export', stop: false });
  assert.equal(await prepareToLeave(stay), 'stay');
  assert.deepEqual(stay.log, ['ask about the export']);
  const go = parts({ working: 'queue', stop: true });
  assert.equal(await prepareToLeave(go), 'go');
  assert.deepEqual(go.log, ['ask about the queue', 'save']);
});

test('edits that could not be saved keep the program open unless the person says otherwise', async () => {
  const saved: Saved = { kind: 'failed', reason: 'The disk is full.' };
  const stay = parts({ saved });
  assert.equal(await prepareToLeave(stay), 'stay');
  assert.deepEqual(stay.log, ['save', 'not saved: The disk is full.']);
  const go = parts({ saved, unsaved: true });
  assert.equal(await prepareToLeave(go), 'go');
  assert.deepEqual(go.log, ['save', 'not saved: The disk is full.']);
});

test('a page that does not answer: the person is asked, and then it is closed without asking the page again', async () => {
  const stay = parts({ saved: { kind: 'no answer' } });
  assert.equal(await prepareToLeave(stay), 'stay');
  const go = parts({ saved: { kind: 'no answer' }, stuck: true });
  assert.equal(await prepareToLeave(go), 'go at once');
  assert.deepEqual([stay.log, go.log], [['save', 'no answer'], ['save', 'no answer']]);
});

test('a page whose process has ended is no reason to ask', async () => {
  const p = parts({ saved: { kind: 'gone' } });
  assert.equal(await prepareToLeave(p), 'go at once');
  assert.deepEqual(p.log, ['save']);
});

test('a page that has nothing to save is not waited for', async () => {
  const page = new PageSave(() => assert.fail('it was asked'), 60_000);
  assert.deepEqual(await page.ask(), { kind: 'saved' });
});

test('the page is waited for until it answers', { timeout: 20_000 }, async () => {
  const asked: number[] = [];
  const page = new PageSave((id) => asked.push(id), 60_000);
  page.want();
  let answer: Saved | null = null;
  void page.ask().then((s) => { answer = s; });
  await new Promise((r) => { setTimeout(r, 30); });
  assert.equal(answer, null);
  page.answer(asked[0] + 1, null); // not an answer to this question
  await Promise.resolve();
  assert.equal(answer, null);
  page.answer(asked[0], null);
  await new Promise((r) => { setImmediate(r); });
  assert.deepEqual(answer, { kind: 'saved' });
  // and every close asks again
  const next = page.ask();
  assert.equal(asked.length, 2);
  page.answer(asked[1], 'Error: The disk is full.');
  assert.deepEqual(await next, { kind: 'failed', reason: 'The disk is full.' });
});

test('a reason nobody can read is left out', async () => {
  for (const [given, shown] of [['undefined', ''], ['[object Object]', ''], ['', ''], ['TypeError: x is not a function', 'x is not a function'], ['Windows does not let\n the program write.', 'Windows does not let the program write.'], [new Error('made up'), 'made up']] as const) {
    let id = 0;
    const page = new PageSave((n) => { id = n; });
    page.want();
    const s = page.ask();
    page.answer(id, given);
    assert.deepEqual(await s, { kind: 'failed', reason: shown });
  }
});

test('a page that hangs is given up after the limit, one that is gone at once', { timeout: 20_000 }, async () => {
  const page = new PageSave(() => {}, 60);
  page.want();
  let t = performance.now();
  assert.deepEqual(await page.ask(), { kind: 'no answer' });
  assert.ok(performance.now() - t >= 50);
  const slow = new PageSave(() => {}, 60_000);
  slow.want();
  t = performance.now();
  const waiting = slow.ask();
  slow.gone();
  assert.deepEqual(await waiting, { kind: 'gone' });
  assert.ok(performance.now() - t < 20_000);
  // the page that comes after it has not said yet that it has something to save
  assert.deepEqual(await slow.ask(), { kind: 'saved' });
  // a window that cannot be reached any more
  const dead = new PageSave(() => { throw new Error('Object has been destroyed'); }, 60_000);
  dead.want();
  assert.deepEqual(await dead.ask(), { kind: 'gone' });
});

test('stopping the work never keeps the program from closing', { timeout: 20_000 }, async () => {
  const t = performance.now();
  await atMost(50, new Promise(() => {}));
  await atMost(60_000, Promise.reject(new Error('made up')));
  await atMost(60_000, Promise.resolve(3));
  assert.ok(performance.now() - t < 15_000);
});

// ------------------------------------------------------------------ busy

function busy() {
  const log: string[] = [];
  let awake = 0;
  const state = new BusyState({
    stayAwake: () => { awake++; log.push('awake'); return () => { awake--; log.push('may sleep'); }; },
    showProgress: (p) => log.push(`bar ${p === undefined ? 'off' : p}`),
    finished: () => log.push('finished'),
  });
  return { state, log, awake: () => awake };
}

test('Windows stays awake from the first to the last sign of work, and once', () => {
  const b = busy();
  b.state.set({ what: 'export', progress: null });
  b.state.set({ what: 'queue', progress: 0.25 });
  b.state.set({ what: 'queue', progress: 0.5 });
  assert.equal(b.awake(), 1);
  b.state.set(null);
  assert.equal(b.awake(), 0);
  assert.deepEqual(b.log, ['awake', 'bar null', 'bar 0.25', 'bar 0.5', 'may sleep', 'bar off', 'finished']);
  b.state.set(null);
  assert.equal(b.log.length, 7, 'nothing ends twice');
  assert.equal(b.state.now, null);
});

test('a page that is gone ends it without a word', () => {
  const b = busy();
  b.state.set({ what: 'export', progress: 0.1 });
  b.state.reset();
  assert.equal(b.awake(), 0);
  assert.deepEqual(b.log, ['awake', 'bar 0.1', 'may sleep', 'bar off']);
  // and it can begin again, from the same place
  b.state.set({ what: 'export', progress: 0.1 });
  assert.equal(b.awake(), 1);
  assert.equal(b.log.at(-1), 'bar 0.1');
});

test('progress for every picture does not go to the taskbar for every picture', () => {
  const b = busy();
  for (let i = 0; i <= 10_000; i++) b.state.set({ what: 'export', progress: i / 10_000 });
  assert.ok(b.log.length <= 203, String(b.log.length));
  assert.equal(b.log.at(-1), 'bar 1');
});

test('what the page sends is checked', () => {
  assert.equal(readBusy(null), null);
  assert.equal(readBusy(undefined), null);
  assert.equal(readBusy('export'), null);
  assert.deepEqual(readBusy({ what: 'queue', progress: 0.5 }), { what: 'queue', progress: 0.5 });
  assert.deepEqual(readBusy({ what: 'share', progress: 0.5 }), { what: 'share', progress: 0.5 });
  assert.deepEqual(readBusy({ what: 'export', progress: null }), { what: 'export', progress: null });
  assert.deepEqual(readBusy({ what: 'x', progress: 7 }), { what: 'export', progress: 1 });
  assert.deepEqual(readBusy({ what: 'export', progress: NaN }), { what: 'export', progress: null });
  assert.deepEqual(readBusy({ what: 'export', progress: -1 }), { what: 'export', progress: 0 });
});

// ------------------------------------------------------------------ server files

test('quitting stops fetching server files and leaves no half file', async () => {
  // a server that sends the beginning of each file and then nothing more
  const map = Buffer.alloc(300_000);
  map.writeUInt32LE(30, 0);
  const srv = http.createServer((_q, r) => { r.writeHead(200, { 'Content-Length': 50_000_000 }); r.write(map); });
  after(() => { srv.closeAllConnections(); srv.close(); });
  await new Promise<void>((r) => { srv.listen(0, '127.0.0.1', r); });
  const files = Array.from({ length: 6 }, (_, i) => ({ path: `maps/made_up${i}.bsp`, name: `maps/made_up${i}.bsp` }));
  const job = content.startContentJob(`http://127.0.0.1:${(srv.address() as AddressInfo).port}/cs`, files, async () => false, { allowLocal: true });
  if (typeof job === 'string') throw new Error(job);
  const maps = path.join(content.CONTENT_DIR, 'maps');
  const half = () => (existsSync(maps) ? readdirSync(maps).filter((n) => n.endsWith('.part')) : []);
  for (let i = 0; i < 200 && half().length < 4; i++) await new Promise((r) => { setTimeout(r, 10); });
  assert.equal(half().length, 4);
  assert.equal(content.activeContentJobs(), 1);
  await content.stopAllContentJobs();
  assert.deepEqual(readdirSync(maps), []);
  assert.equal(content.activeContentJobs(), 0);
  assert.equal(job.state, 'stopped');
  await content.stopAllContentJobs(); // and with nothing to stop
});
