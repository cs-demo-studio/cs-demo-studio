// What src/highlights/index.ts joins together, on a small page: the last edits before the window closes, the line
// that says when edits are not saved, and the queue that is there again at the next start.
//   node test/mounted.test.ts
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { after, test } from 'node:test';
import { A, close, FakeApp, net, newDemo, onDisk, wait } from './edits-fixtures.ts';
import { SmallElement, smallPage } from './small-dom.ts';

registerHooks({
  load(url, context, next) {
    if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true };
    if (url.endsWith('/src/app/modules.ts')) return { format: 'module', source: 'export const loadModule = async () => { throw new Error("not here"); };', shortCircuit: true };
    return next(url, context);
  },
});
smallPage();
/** The browser storage of the render queue (the one of the edits is in edits-fixtures.ts, and is only read). It
 *  takes its time. */
const queueDb = new Map<unknown, unknown>(), edits = globalThis.indexedDB;
let slow = 0, full = false;
(globalThis as unknown as { indexedDB: object }).indexedDB = {
  databases: () => edits.databases(),
  open(name: string) {
    if (name !== 'kzds-export-queue') return edits.open(name);
    const req = { result: null as unknown, onsuccess: undefined as (() => void) | undefined };
    let write = () => {};
    const store = { get: (k: string) => ({ result: queueDb.get(k) }), put: (v: unknown, k: string) => { const kept = structuredClone(v); write = () => { queueDb.set(k, kept); }; return { result: k }; } };
    const transaction = () => { const tx = { objectStore: () => store, oncomplete: undefined as (() => void) | undefined, onerror: undefined as (() => void) | undefined }; setTimeout(() => { if (full) { tx.onerror?.(); return; } write(); tx.oncomplete?.(); }, slow); return tx; };
    setTimeout(() => { req.result = { objectStoreNames: { contains: () => true }, close() {}, transaction }; req.onsuccess?.(); }, 0);
    return req;
  },
};
after(close);
const { mountHighlights } = await import('../src/highlights/index.ts');
const { flushProjectSaves } = await import('../src/highlights/store.ts');

test('the last edits, the line about them and the queue are joined to the window', async () => {
  const saves: (() => Promise<void>)[] = [];
  (globalThis as unknown as { kzds: object }).kzds = { onBeforeClose: (f: () => Promise<void>) => { saves.push(f); }, setBusy() {} };
  const names = ['clipsPanel', 'clipTimeline', 'editTools', 'editTimeline', 'exportPanel', 'editsNotice', 'view'] as const;
  const hosts = Object.fromEntries(names.map((n) => [n, new SmallElement('div')])) as Record<(typeof names)[number], SmallElement>;
  const app = Object.assign(new FakeApp(), { redraw() {}, exporting: () => false, exportsWait: false, problems: {}, api: { demos: async () => [], config: async () => ({}) } }), demo = await newDemo();
  const project = mountHighlights(hosts as never, app as never);
  app.show(demo, { path: 'C:\\demos\\match.dem' });
  for (let i = 0; i < 400 && !project.ready; i++) await wait(5);
  assert.equal(saves.length, 2, 'the page wants to be asked before the window closes: for the edits and for the queue');
  project.keep(A, true);
  await saves[0]();
  assert.equal(onDisk(demo.id!.key).movie.items.length, 1);
  net.answer = (m) => (m === 'PUT' ? 'The disk is full.' : null);
  project.keep(A, false);
  await assert.rejects(saves[0](), /The disk is full\./);
  assert.match(hosts.editsNotice.textContent, /Your edits are not being saved\. The disk is full\./);
  net.answer = null;
  // what is added to the render queue right before the window closes is there at the next start
  const queue = (globalThis as unknown as { studioQueue: { loaded: Promise<void>; addTarget(): unknown } }).studioQueue;
  await queue.loaded;
  project.setTarget({ kind: 'clip', id: A });
  assert.equal(app.exportsWait, false);
  slow = 200;
  assert.ok(queue.addTarget());
  await Promise.all(saves.map((save) => save()));
  assert.equal(([...queueDb.values()][0] as { entries: unknown[] } | undefined)?.entries.length, 1);
  assert.equal(app.exportsWait, true, 'and the Export screen can be opened without a demo');
  // the same before the page is loaded anew
  const { warn } = console;
  console.warn = () => {};
  full = true;
  assert.ok(queue.addTarget());
  await assert.rejects(flushProjectSaves(), /The export queue could not be saved\./);
  full = false;
  project.keep(A, true);
  await flushProjectSaves();
  console.warn = warn;
  assert.deepEqual([([...queueDb.values()][0] as { entries: unknown[] }).entries.length, onDisk(demo.id!.key).movie.items.length], [2, 1]);
});
