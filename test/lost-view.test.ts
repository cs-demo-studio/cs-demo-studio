// Noticing that the 3D view was taken away and given back (src/render/lostview.ts).
//   node test/lost-view.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LostView } from '../src/render/lostview.ts';

function view(back?: () => void): { canvas: EventTarget; gl: { gone: boolean; isContextLost(): boolean }; v: LostView } {
  const canvas = new EventTarget();
  const gl = { gone: false, isContextLost() { return this.gone; } };
  return { canvas, gl, v: new LostView(canvas, gl, back) };
}

test('a view that is there needs no waiting', async () => {
  const { v } = view();
  assert.equal(v.lost, false);
  const t = performance.now();
  assert.equal(await v.restored(1_000), true);
  assert.ok(performance.now() - t < 50);
});

test('it is lost from the first sign until three.js has set it up again', () => {
  const { canvas, gl, v } = view();
  gl.gone = true; // the browser knows before the event comes
  assert.equal(v.lost, true);
  canvas.dispatchEvent(new Event('webglcontextlost'));
  gl.gone = false; // back, but the event that three.js waits for is still on its way
  assert.equal(v.lost, true);
  canvas.dispatchEvent(new Event('webglcontextrestored'));
  assert.equal(v.lost, false);
});

test('waiting ends when it comes back, or when the time is up', async () => {
  const { canvas, gl, v } = view();
  gl.gone = true;
  canvas.dispatchEvent(new Event('webglcontextlost'));
  assert.equal(await v.restored(150), false);
  setTimeout(() => { gl.gone = false; canvas.dispatchEvent(new Event('webglcontextrestored')); }, 120);
  const t = performance.now();
  assert.equal(await v.restored(5_000), true);
  assert.ok(performance.now() - t < 1_000);
});

test('it is ready before anybody is told that it is back', () => {
  const seen: boolean[] = [];
  const w: { v?: LostView } = {};
  const { canvas, gl, v } = view(() => { seen.push(w.v!.lost); });
  w.v = v;
  gl.gone = true;
  canvas.dispatchEvent(new Event('webglcontextlost'));
  gl.gone = false;
  canvas.dispatchEvent(new Event('webglcontextrestored'));
  assert.deepEqual(seen, [true]);
  assert.equal(v.lost, false);
});

test('taken away again before it was back: still gone until it really is', () => {
  let made = 0;
  const { canvas, gl, v } = view(() => { made++; });
  gl.gone = true;
  canvas.dispatchEvent(new Event('webglcontextlost'));
  canvas.dispatchEvent(new Event('webglcontextrestored')); // late: the card has restarted once more
  assert.deepEqual([v.lost, made], [true, 0]);
  canvas.dispatchEvent(new Event('webglcontextlost'));
  gl.gone = false;
  assert.equal(v.lost, true);
  canvas.dispatchEvent(new Event('webglcontextrestored'));
  assert.deepEqual([v.lost, made], [false, 1]);
});

test('something that goes wrong while it is made ready does not leave it gone for ever', () => {
  const { canvas, v } = view(() => { throw new Error('made up'); });
  const real = console.error, said: string[] = [];
  console.error = (...a) => { said.push(a.join(' ')); };
  canvas.dispatchEvent(new Event('webglcontextlost'));
  canvas.dispatchEvent(new Event('webglcontextrestored'));
  console.error = real;
  assert.equal(v.lost, false);
  assert.match(said.join(), /made up/);
});
