// Traces through the hulls of the map (0: a line through the BSP nodes and their leaves, 1 and 3: a player's box
// through the clip nodes) and R_LightPoint.
import type { Vec3 } from '../../contract/types.ts';
import { CONTENTS_SKY, CONTENTS_SOLID, endsEverywhere, type BspFile } from '../../formats/bsp.ts';
import type { GammaTables } from './gamma.ts';
import { sampleFaceLight, sampleFaceRaw, type FaceSurfaces } from './lightmap.ts';

const DIST_EPSILON = 0.03125;

export interface TraceResult { fraction: number; endPos: Vec3; normal: Vec3 | null }

function isSolid(contents: number): boolean {
  return contents === CONTENTS_SOLID || contents === CONTENTS_SKY;
}

export class WorldTracer {
  private bsp: BspFile;
  private head: number;
  // trace state (one trace at a time; traces are synchronous)
  private allSolid = true;
  private startSolid = false;
  private fraction = 1;
  private end: Vec3 = [0, 0, 0];
  private normal: Vec3 | null = null;
  private curHead = 0;
  // the tree it goes through: the nodes and what their leaves hold, or the clip nodes, whose ends say it themselves
  private plane: ArrayLike<number>;
  private child: ArrayLike<number>;
  private leaves: ArrayLike<number> | null;
  private hulls: boolean | null = null;

  constructor(bsp: BspFile) {
    this.bsp = bsp;
    this.head = bsp.models[0].headNode[0];
    this.plane = bsp.nodePlane;
    this.child = bsp.nodeChildren;
    this.leaves = bsp.leafContents;
  }

  /** Contents of the leaf containing p (CONTENTS_*). */
  pointContents(p: Vec3, node = this.head): number {
    const { nodePlane, nodeChildren, planes, leafContents } = this.bsp;
    while (node >= 0) {
      const pl = nodePlane[node] * 4;
      const d = p[0] * planes[pl] + p[1] * planes[pl + 1] + p[2] * planes[pl + 2] - planes[pl + 3];
      node = nodeChildren[node * 2 + (d >= 0 ? 0 : 1)];
    }
    return leafContents[-(node + 1)];
  }

  /** Leaf index containing p. */
  pointLeaf(p: Vec3): number {
    const { nodePlane, nodeChildren, planes } = this.bsp;
    let node = this.head;
    while (node >= 0) {
      const pl = nodePlane[node] * 4;
      const d = p[0] * planes[pl] + p[1] * planes[pl + 1] + p[2] * planes[pl + 2] - planes[pl + 3];
      node = nodeChildren[node * 2 + (d >= 0 ? 0 : 1)];
    }
    return -(node + 1);
  }

  /** Head node of brush model `model` (hull 0), -1 when there is no such model. */
  modelHead(model: number): number {
    const m = this.bsp.models[model];
    return m ? m.headNode[0] : -1;
  }

  trace(start: Vec3, end: Vec3, head = this.head): TraceResult {
    this.curHead = head;
    this.allSolid = true;
    this.startSolid = false;
    this.fraction = 1;
    this.end = [end[0], end[1], end[2]];
    this.normal = null;
    this.check(head, 0, 1, [start[0], start[1], start[2]], [end[0], end[1], end[2]]);
    if (this.allSolid) return { fraction: 0, endPos: [start[0], start[1], start[2]], normal: null };
    if (this.fraction >= 1) return { fraction: 1, endPos: [end[0], end[1], end[2]], normal: null };
    return { fraction: this.fraction, endPos: this.end, normal: this.normal };
  }

  /**
   * The same for a box: hull 1 is a player who stands (32 x 32 x 72 units), 3 one who crouches (36 high), 0 a point;
   * `start` and `end` are the middle of it, in the model's own space. A brush model that is not near is not looked
   * at. In a map whose clip nodes are damaged a box gets nowhere (fraction 0 and no normal, as inside a wall).
   */
  traceHull(hull: number, start: Vec3, end: Vec3, model = 0): TraceResult {
    const { models, clipnodePlane, clipnodeChildren, nodePlane, nodeChildren, leafContents } = this.bsp;
    const m = models[model], count = clipnodePlane.length;
    const far = !m || (model > 0 && [0, 1, 2].some((k) => Math.min(start[k], end[k]) > m.maxs[k] + 40 || Math.max(start[k], end[k]) < m.mins[k] - 40));
    // (a model without clip nodes of its own names the one behind the last)
    if (far || (hull > 0 && m.headNode[hull] >= count)) return { fraction: 1, endPos: [end[0], end[1], end[2]], normal: null };
    if (hull === 0) return this.trace(start, end, m.headNode[0]);
    this.hulls ??= endsEverywhere(clipnodeChildren, models.flatMap((x) => [x.headNode[1], x.headNode[3]]).filter((h) => h < count));
    if (!this.hulls) return { fraction: 0, endPos: [start[0], start[1], start[2]], normal: null };
    this.plane = clipnodePlane; this.child = clipnodeChildren; this.leaves = null;
    const r = this.trace(start, end, m.headNode[hull]);
    this.plane = nodePlane; this.child = nodeChildren; this.leaves = leafContents;
    return r;
  }

  /** What is at a point in the tree of the trace that runs. */
  private at(p: Vec3, node: number): number {
    const { planes } = this.bsp;
    while (node >= 0) {
      const pl = this.plane[node] * 4;
      const d = p[0] * planes[pl] + p[1] * planes[pl + 1] + p[2] * planes[pl + 2] - planes[pl + 3];
      node = this.child[node * 2 + (d >= 0 ? 0 : 1)];
    }
    return this.leaves ? this.leaves[-(node + 1)] : node;
  }

  /** SV_RecursiveHullCheck. Returns false when the trace was stopped. */
  private check(num: number, p1f: number, p2f: number, p1: Vec3, p2: Vec3): boolean {
    const { planes, planeTypes } = this.bsp;
    const nodePlane = this.plane, nodeChildren = this.child;
    if (num < 0) {
      const contents = this.leaves ? this.leaves[-(num + 1)] : num;
      if (!isSolid(contents)) this.allSolid = false;
      else this.startSolid = true;
      return true;
    }
    const pi = nodePlane[num];
    const pl = pi * 4;
    const nx = planes[pl], ny = planes[pl + 1], nz = planes[pl + 2], dist = planes[pl + 3];
    const type = planeTypes[pi];
    let t1: number, t2: number;
    if (type < 3) {
      t1 = p1[type] - dist;
      t2 = p2[type] - dist;
    } else {
      t1 = nx * p1[0] + ny * p1[1] + nz * p1[2] - dist;
      t2 = nx * p2[0] + ny * p2[1] + nz * p2[2] - dist;
    }
    if (t1 >= 0 && t2 >= 0) return this.check(nodeChildren[num * 2], p1f, p2f, p1, p2);
    if (t1 < 0 && t2 < 0) return this.check(nodeChildren[num * 2 + 1], p1f, p2f, p1, p2);

    // put the crosspoint DIST_EPSILON units on the near side
    let frac = t1 < 0 ? (t1 + DIST_EPSILON) / (t1 - t2) : (t1 - DIST_EPSILON) / (t1 - t2);
    if (frac < 0) frac = 0;
    if (frac > 1) frac = 1;
    let midf = p1f + (p2f - p1f) * frac;
    let mid: Vec3 = [p1[0] + frac * (p2[0] - p1[0]), p1[1] + frac * (p2[1] - p1[1]), p1[2] + frac * (p2[2] - p1[2])];
    const side = t1 < 0 ? 1 : 0;

    // move up to the node
    if (!this.check(nodeChildren[num * 2 + side], p1f, midf, p1, mid)) return false;

    if (!isSolid(this.at(mid, nodeChildren[num * 2 + (side ^ 1)]))) {
      // go past the node
      return this.check(nodeChildren[num * 2 + (side ^ 1)], midf, p2f, mid, p2);
    }
    if (this.allSolid) return false; // never got out of the solid area

    // the other side of the node is solid: this is the impact point
    this.normal = side === 0 ? [nx, ny, nz] : [-nx, -ny, -nz];
    // back off until the point is outside solid (asked this way round it also ends for places that are no
    // numbers, which a damaged demo can have)
    while (isSolid(this.at(mid, this.curHead))) {
      frac -= 0.1;
      if (!(frac >= 0)) {
        this.fraction = midf;
        this.end = mid;
        return false;
      }
      midf = p1f + (p2f - p1f) * frac;
      mid = [p1[0] + frac * (p2[0] - p1[0]), p1[1] + frac * (p2[1] - p1[1]), p1[2] + frac * (p2[2] - p1[2])];
    }
    this.fraction = midf;
    this.end = mid;
    return false;
  }
}

/**
 * R_LightPoint: follow a line from `p` 2048 units down through the nodes, take the first world face
 * it crosses that has a lightmap, and sample that lightmap (bilinear) with the world's light curve.
 * Returns 0..1 per channel; [0, 0, 0] when nothing is below the point.
 */
export class LightProbe {
  private bsp: BspFile;
  private surf: FaceSurfaces;
  private tables: GammaTables;
  private faceLit: Uint8Array;
  private tmp: [number, number, number] = [0, 0, 0];

  /** faceLit[f] = 1 for faces that carry a lightmap (not sky / water / tool faces). */
  constructor(bsp: BspFile, surf: FaceSurfaces, tables: GammaTables, faceLit: Uint8Array) {
    this.bsp = bsp;
    this.surf = surf;
    this.tables = tables;
    this.faceLit = faceLit;
  }

  setTables(tables: GammaTables): void {
    this.tables = tables;
  }

  lightAt(p: Vec3): [number, number, number] {
    const end: Vec3 = [p[0], p[1], p[2] - 2048];
    const r = this.recurse(this.bsp.models[0].headNode[0], p, end);
    if (!r) return [0, 0, 0];
    return [this.tmp[0] / 255, this.tmp[1] / 255, this.tmp[2] / 255];
  }

  private raw = false;

  /** The raw light of the floor below `p` (one luxel, before any curve), as models are lit by it. */
  lightRawAt(p: Vec3): [number, number, number] {
    const end: Vec3 = [p[0], p[1], p[2] - 2048];
    this.raw = true;
    try {
      if (!this.recurse(this.bsp.models[0].headNode[0], p, end)) return [0, 0, 0];
    } finally {
      this.raw = false;
    }
    return [this.tmp[0], this.tmp[1], this.tmp[2]];
  }

  /** Light (as drawn, 0..1) of the first lit face of a model that the line start -> end crosses, null when none. */
  lightOnLine(model: number, start: Vec3, end: Vec3): [number, number, number] | null {
    const m = this.bsp.models[model];
    if (!m || !this.recurse(m.headNode[0], start, end)) return null;
    return [this.tmp[0] / 255, this.tmp[1] / 255, this.tmp[2] / 255];
  }

  private recurse(node: number, start: Vec3, end: Vec3): boolean {
    const b = this.bsp;
    if (node < 0) return false;
    const pl = b.nodePlane[node] * 4;
    const nx = b.planes[pl], ny = b.planes[pl + 1], nz = b.planes[pl + 2], d = b.planes[pl + 3];
    const front = start[0] * nx + start[1] * ny + start[2] * nz - d;
    const back = end[0] * nx + end[1] * ny + end[2] * nz - d;
    const side = front < 0 ? 1 : 0;
    if ((back < 0 ? 1 : 0) === side) return this.recurse(b.nodeChildren[node * 2 + side], start, end);
    const frac = front / (front - back);
    const mid: Vec3 = [start[0] + (end[0] - start[0]) * frac, start[1] + (end[1] - start[1]) * frac, start[2] + (end[2] - start[2]) * frac];
    // front side first
    if (this.recurse(b.nodeChildren[node * 2 + side], start, mid)) return true;
    // impact on this node's faces
    const first = b.nodeFirstFace[node], count = b.nodeNumFaces[node];
    const tv = b.texinfoVecs;
    for (let i = 0; i < count; i++) {
      const f = first + i;
      if (!this.faceLit[f]) continue;
      const o = b.faceTexinfo[f] * 8;
      const s = mid[0] * tv[o] + mid[1] * tv[o + 1] + mid[2] * tv[o + 2] + tv[o + 3];
      const t = mid[0] * tv[o + 4] + mid[1] * tv[o + 5] + mid[2] * tv[o + 6] + tv[o + 7];
      const ds = s - this.surf.texMinS[f], dt = t - this.surf.texMinT[f];
      if (ds < 0 || dt < 0) continue;
      if (ds > (this.surf.lmW[f] - 1) * 16 || dt > (this.surf.lmH[f] - 1) * 16) continue;
      return this.raw ? sampleFaceRaw(b, this.surf, f, s, t, this.tmp) : sampleFaceLight(b, this.surf, this.tables, f, s, t, this.tmp);
    }
    // back side
    return this.recurse(b.nodeChildren[node * 2 + (side ^ 1)], mid, end);
  }
}
