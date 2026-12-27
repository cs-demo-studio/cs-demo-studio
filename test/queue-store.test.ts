// The saved render queue (src/export/queuestore.ts) on a browser storage that fails: a queue that could not be
// read is never taken for an empty one and never written over, and what is not saved is said. The storage is
// a stand-in, and so is the clock.
//   node test/queue-store.test.ts
import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import type { RenderJob } from '../src/highlights/types.ts';
import { makeEntry, type QueueEntry } from '../src/export/queue.ts';
import { clock, pause } from './export-stand.ts';

/** The browser storage: what is in it, and how often it fails from now on. */
const disk = { record: undefined as unknown, opens: 0, gets: 0, puts: 0, silent: false, written: 0, slow: 1 };
interface Request { result?: unknown; error?: unknown; onsuccess?(): void; onerror?(): void }
let connection: Record<string, unknown> & { onclose?(): void } | null = null;
const broken = (): DOMException => new DOMException('Internal error.', 'UnknownError');
(globalThis as unknown as { indexedDB: unknown }).indexedDB = {
  open() {
    const req: Request = {};
    if (disk.silent) return req;
    setTimeout(() => {
      if (disk.opens > 0) { disk.opens--; req.error = broken(); req.onerror?.(); return; }
      req.result = connection = { objectStoreNames: { contains: () => true }, close() {}, transaction };
      req.onsuccess?.();
    }, disk.slow);
    return req;
  },
};
function transaction(_: string, mode: string): unknown {
  const tx: { error: unknown; oncomplete?(): void; onerror?(): void } = { error: null };
  const end = (fails: 'gets' | 'puts', work: () => void): Request => {
    const req: Request = {};
    setTimeout(() => {
      if (disk[fails] > 0) { disk[fails]--; tx.error = broken(); tx.onerror?.(); return; }
      work();
      req.result = fails === 'gets' ? structuredClone(disk.record) : undefined;
      tx.oncomplete?.();
    }, disk.slow);
    return req;
  };
  return Object.assign(tx, {
    objectStore: () => ({
      get: () => end('gets', () => {}),
      put(value: unknown) {
        assert.equal(mode, 'readwrite');
        const kept = structuredClone(value);
        return end('puts', () => { disk.record = kept; disk.written++; });
      },
    }),
  });
}

const { QueueStore } = await import('../src/export/queuestore.ts');

const { warn } = console;
clock.install();
after(() => { clock.uninstall(); console.warn = warn; });
beforeEach(() => {
  // every test opens the storage anew
  connection?.onclose?.();
  Object.assign(disk, { record: undefined, opens: 0, gets: 0, puts: 0, silent: false, written: 0, slow: 1 });
  console.warn = () => {};
});

const DEMO = 'C:\\demos\\a.dem';
const job = (name: string): RenderJob => ({
  name, demoPath: DEMO, output: { width: 1920, height: 1080, fps: 60, crf: 18 },
  clips: [{ id: 'c', highlightId: 'c', slot: 1, demoStart: 1, demoEnd: 5, killTimes: [], effects: [], transitionIn: { type: 'cut', duration: 0 } }],
} as unknown as RenderJob);
const entry = (id: string): QueueEntry => makeEntry({ name: id, format: 'mp4', demoPath: DEMO, demoName: 'a.dem', reopen: true, demoKey: 'k', job: job(id) }, id)!;
const saved = (...ids: string[]) => ({ version: 1, entries: ids.map(entry) });
const names = (v: unknown = disk.record): string[] => ((v as { entries?: { id: string }[] })?.entries ?? []).map((e) => e.id);

function open() {
  const got: string[][] = [], said: string[] = [];
  const store: InstanceType<typeof QueueStore> = new QueueStore((list) => { got.push(names({ entries: list })); }, () => { said.push(store.problem); });
  return { store, got, said };
}
const later = (ms: number) => clock.run(pause(ms));

test('nothing saved, then a list is kept', async () => {
  const { store, got, said } = open();
  await clock.run(store.ready);
  assert.deepEqual(got, [[]]);
  store.save([entry('a')]);
  store.save([entry('a'), entry('b')]);
  await clock.run(store.settled());
  assert.deepEqual([names(), (disk.record as { version: number }).version, said, store.problem], [['a', 'b'], 1, [], '']);
});

test('a queue that is there comes back, also when the first tries to read it fail', async () => {
  for (const fault of ['opens', 'gets'] as const) {
    disk.record = saved('a', 'b');
    disk[fault] = 3;
    const { store, got, said } = open();
    await clock.run(store.ready);
    assert.deepEqual([got, said], [[['a', 'b']], []], fault);
    assert.equal(disk.written, 0);
  }
});

test('a queue that cannot be read for a while is not written over, and that is said', async () => {
  disk.record = saved('old');
  disk.gets = 7;
  const { store, got, said } = open();
  const t0 = clock.now;
  await clock.run(store.ready);
  assert.ok(clock.now - t0 <= 3_100, 'the queue can be used after three seconds');
  assert.deepEqual(got, []);
  assert.match(store.problem, /^The saved queue could not be read\./);
  // what is added meanwhile would replace it
  store.save([entry('new')]);
  await later(1_000);
  assert.deepEqual([names(), disk.written], [['old'], 0]);
  await later(60_000);
  assert.deepEqual([got, store.problem, said.length], [[['old']], '', 2]);
  store.save([entry('old'), entry('new')]);
  await clock.run(store.settled());
  assert.deepEqual(names(), ['old', 'new']);
});

test('a storage that never answers holds nobody up', async () => {
  disk.silent = true;
  const { store, got } = open();
  const t0 = clock.now;
  await clock.run(store.ready);
  assert.ok(clock.now - t0 <= 3_100);
  assert.notEqual(store.problem, '');
  await later(20_000);
  assert.deepEqual(got, []);
  // it does in the end
  disk.silent = false;
  disk.record = saved('old');
  await later(60_000);
  assert.deepEqual([got, store.problem], [[['old']], '']);
});

test('a write that fails is said and tried again; the newest list is the one that is kept', async () => {
  const { store, said } = open();
  await clock.run(store.ready);
  disk.puts = 3;
  store.save([entry('a')]);
  await later(100);
  assert.match(store.problem, /^The queue is not being saved\./);
  store.save([entry('b')]);
  await later(20_000);
  assert.deepEqual([names(), store.problem], [['b'], '']);
  assert.equal(said.length, 2, 'said once, and taken back once');
  // the newer one may have come while the write that failed was under way
  disk.slow = 50;
  disk.puts = 1;
  store.save([entry('old')]);
  await later(20);
  store.save([entry('new')]);
  await later(20_000);
  assert.deepEqual(names(), ['new']);
  // and a connection that is gone is opened anew
  disk.puts = 1;
  disk.opens = 2;
  store.save([entry('c')]);
  await later(20_000);
  assert.deepEqual(names(), ['c']);
});

test('changes while a write is under way: the last one is written after it', async () => {
  const { store } = open();
  await clock.run(store.ready);
  disk.slow = 50;
  store.save([entry('a')]);
  await later(20);
  for (const id of ['b', 'c', 'd']) store.save([entry(id)]);
  await clock.run(store.settled());
  assert.deepEqual([names(), disk.written], [['d'], 2]);
});

test('the queue of a later version stays as it is', async () => {
  disk.record = { version: 2, entries: [{ id: 'x', kind: 'something new' }] };
  const before = structuredClone(disk.record);
  const { store, got } = open();
  await clock.run(store.ready);
  store.save([entry('a')]);
  await later(60_000);
  assert.deepEqual([disk.record, disk.written, got], [before, 0, []]);
  assert.match(store.problem, /newer version/);
});

test('entries that cannot be read stay in the storage behind the others', async () => {
  const odd = { id: 'odd', format: 'gif', demoPath: DEMO };
  disk.record = { version: 1, entries: [entry('a'), odd, entry('b')] };
  const { store, got } = open();
  await clock.run(store.ready);
  assert.deepEqual(got, [['a', 'b']]);
  store.save([entry('b')]);
  await clock.run(store.settled());
  assert.deepEqual((disk.record as { entries: unknown[] }).entries[1], odd);
  assert.deepEqual(names(), ['b', 'odd']);
});

test('without a browser storage the queue lives as long as the window', async () => {
  const g = globalThis as { indexedDB?: unknown }, real = g.indexedDB;
  delete g.indexedDB;
  try {
    const { store } = open();
    await clock.run(store.ready);
    store.save([entry('a')]);
    assert.equal(store.problem, '');
  } finally { g.indexedDB = real; }
});

// ---------------------------------------------------------------- before the window closes

const done = (id: string): QueueEntry => ({ ...entry(id), state: 'done', file: `C:\\videos\\${id}.mp4` });
const LOST = /^Error: The export queue could not be saved\.$/;

test('before the window closes the newest list is written, also when the storage is slow', async () => {
  const { store } = open();
  await clock.run(store.ready);
  await clock.run(store.saveForClose());
  disk.slow = 700;
  store.save([entry('a')]);
  await later(10);
  store.save([entry('a'), entry('b')]);
  await clock.run(store.saveForClose());
  assert.deepEqual(names(), ['a', 'b']);
});

test('an export that is lined up and cannot be saved is told of before the window closes, one that is done is not', async () => {
  const { store } = open();
  await clock.run(store.ready);
  // it is tried once more at that moment
  disk.puts = 2;
  store.save([entry('a')]);
  await later(100);
  await assert.rejects(clock.run(store.saveForClose()), LOST);
  await clock.run(store.saveForClose());
  assert.deepEqual(names(), ['a']);
  // and a storage that does not answer is not waited for longer than the window waits
  disk.slow = 60_000;
  const t0 = clock.now;
  store.save([entry('a'), entry('b')]);
  await assert.rejects(clock.run(store.saveForClose()), LOST);
  assert.ok(clock.now - t0 < 3_000, `${clock.now - t0} ms`);
  store.save([done('a'), done('b')]);
  await clock.run(store.saveForClose());
});

test('the same while the saved queue cannot be read, and when it is one of a later version', async () => {
  disk.record = saved('old');
  disk.gets = 7;
  const { store } = open();
  await clock.run(store.ready);
  await clock.run(store.saveForClose());
  store.save([entry('new')]);
  await assert.rejects(clock.run(store.saveForClose()), LOST);
  await later(60_000);
  await clock.run(store.saveForClose());
  disk.record = { version: 2, entries: [] };
  const later_ = open().store;
  await clock.run(later_.ready);
  await clock.run(later_.saveForClose());
  later_.save([entry('a')]);
  await assert.rejects(clock.run(later_.saveForClose()), LOST);
});
