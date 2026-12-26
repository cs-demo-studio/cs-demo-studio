// The real 3D view (src/render/viewer.ts) on a 3D context that draws nothing: what it says when a game
// file arrives late, when somebody draws with it, and when the graphics card has restarted.
//   node test/viewer-comes-back.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import type { MapModel, RenderOptions } from '../src/contract/modules.ts';
import { mockTimeline } from './ui-mock.ts';

const g = globalThis as unknown as Record<string, unknown>;
g.self ??= globalThis;
g.window ??= globalThis;

/** Takes every call. The constants are numbers of its own, the questions get the answers three.js needs. */
class StandGl {
  /** The browser knows that it is gone, and: the card is gone and nothing has said so yet. */
  gone = false;
  dead = false;
  private numbers = new Map<string, number>();
  readonly api: Record<string, unknown>;
  constructor() {
    const answers: Record<string, (...a: never[]) => unknown> = {
      isContextLost: () => this.gone,
      getContextAttributes: () => ({ alpha: true }),
      getExtension: (name: string) => (/float/.test(name) ? {} : null),
      getShaderPrecisionFormat: () => ({ precision: 23, rangeMin: 127, rangeMax: 127 }),
      getParameter: (n: number) => (n === this.number('VERSION') ? 'WebGL 2.0' : n === this.number('VIEWPORT') || n === this.number('SCISSOR_BOX') ? new Int32Array([0, 0, 300, 150]) : 16),
      getProgramParameter: (_p: unknown, n: number) => (n === this.number('ACTIVE_UNIFORMS') || n === this.number('ACTIVE_ATTRIBUTES') ? 0 : true),
      getShaderParameter: () => true, getProgramInfoLog: () => '', getShaderInfoLog: () => '',
      readPixels: (...a: unknown[]) => { if (!this.dead) (a[6] as Uint8Array).set([9, 9, 9, 255]); },
    };
    this.api = new Proxy({}, {
      get: (_o, k) => (typeof k !== 'string' ? undefined : /^[A-Z0-9_]+$/.test(k) ? this.number(k) : answers[k] ?? (k.startsWith('create') ? () => ({}) : () => null)),
    });
  }
  private number(name: string): number { if (!this.numbers.has(name)) this.numbers.set(name, 1000 + this.numbers.size); return this.numbers.get(name)!; }
}

class ViewCanvas extends EventTarget {
  readonly gl = new StandGl();
  clientWidth = 0; clientHeight = 0; style = {};
  /** How often its size was set, also to what it was. */
  sized = 0;
  private w = 300;
  height = 150;
  get width() { return this.w; }
  set width(v: number) { this.w = v; this.sized++; }
  getContext() { return this.gl.api; }
  setAttribute() {}
}

const { Viewer } = await import('../src/render/viewer.ts');

/** A viewer whose game files arrive when they are given. */
function open() {
  const canvas = new ViewCanvas(), waiting = new Map<string, (b: Uint8Array | null) => void>();
  const view = new Viewer(canvas as never, { read: (p) => new Promise((r) => { waiting.set(p, r); }), readText: () => new Promise(() => {}) });
  view.setSize(320, 180, 1);
  return { canvas, view, waiting, said: () => [view.changes, view.contents] };
}
const turn = () => new Promise((r) => { setTimeout(r, 5); });
const OPTS: RenderOptions = { time: 100, xray: false, showViewModel: false, fov: 90 };
const free = { mode: 'free' as const, origin: [0, 0, 0] as [number, number, number], angles: [0, 0, 0] as [number, number, number] };

test('a game file that arrives late: a view at rest looks again, and a picture that was kept is made again', async () => {
  const { waiting, said } = open();
  const [changes, contents] = said(), [first] = waiting.values();
  assert.ok(waiting.size > 10, 'sprites and models are on their way');
  await turn();
  assert.deepEqual(said(), [changes, contents], 'nothing yet');
  first(null);
  await turn();
  assert.deepEqual(said(), [changes + 1, contents + 1]);
});

test('a picture drawn and another size are told to a view at rest, and only another map to kept pictures as well', () => {
  const { view, said } = open();
  const [changes, contents] = said();
  view.render(mockTimeline().sample(100), free, OPTS);
  assert.deepEqual(said(), [changes + 1, contents]);
  view.setSize(300, 150, 1);
  assert.deepEqual(said(), [changes + 2, contents]);
  view.setMap({ name: 'x', world: new THREE.Group(), sky: null, entities: [], bounds: { min: [0, 0, 0], max: [1, 1, 1] } } as unknown as MapModel);
  assert.deepEqual(said(), [changes + 3, contents + 1]);
});

test('back after a restart: the canvas gets its size again, sums are dropped, and everybody draws anew', () => {
  const { canvas, view, said } = open();
  const [changes, contents] = said(), { sized } = canvas, epoch = view.blend!.epoch;
  canvas.gl.gone = true;
  canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
  assert.equal(view.lost, true);
  canvas.gl.gone = false;
  canvas.dispatchEvent(new Event('webglcontextrestored'));
  assert.equal(view.lost, false);
  // (without this the browser goes on handing out its empty copy of the canvas from before)
  assert.ok(canvas.sized > sized, 'the size was set although it is the same');
  assert.deepEqual([canvas.width, canvas.height], [320, 180]);
  assert.ok(view.blend!.epoch > epoch);
  assert.deepEqual(said(), [changes + 1, contents + 1]);
});

test('whether the card is still there: it has to answer itself', () => {
  const { canvas, view } = open();
  assert.equal(view.answers(), true);
  canvas.gl.dead = true;
  assert.deepEqual([view.lost, view.answers()], [false, false]);
});
