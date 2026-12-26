// Noticing that the 3D view was taken away and given back (src/render/lostview.ts).
//   node test/lost-view.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LostView } from '../src/render/lostview.ts';

function view(): { canvas: EventTarget; gl: { gone: boolean; isContextLost(): boolean }; v: LostView } {
  const canvas = new EventTarget();
  const gl = { gone: false, isContextLost() { return this.gone; } };
  return { canvas, gl, v: new LostView(canvas, gl) };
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
