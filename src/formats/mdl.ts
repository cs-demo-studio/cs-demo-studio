// GoldSrc studio model reader (MDL version 10, "IDST").
//
// Covers everything the viewer needs: bones, bone controllers, attachments, hitboxes, sequences
// (with external sequence group files "<name>01.mdl"), the run-length "anim value" encoding,
// textures (8-bit + palette, also from an external "<name>T.mdl"), skin families, body parts with
// their submodels, and meshes decoded from triangle strips / fans into plain triangle lists.
//
// Pure data, no Three.js: it also runs in Node (node file.ts) for checks.
//
// A model can come from a stranger. In a real one every list has a place of its own, so everything that
// is read fits into the file once (class Reads); in one made to take all the memory many lists name the
// same place.
//
// Layout notes (studio.h of the Half-Life SDK, all little endian):
//   studiohdr_t        244 bytes  (offsets below)
//   mstudiobone_t      112 bytes  name[32] parent flags bonecontroller[6] value[6] scale[6]
//   mstudiobonecontroller_t 24    bone type start end rest index
//   mstudiobbox_t       32 bytes  bone group bbmin bbmax
//   mstudioseqgroup_t  104 bytes  label[32] name[64] unused1 data
//   mstudioseqdesc_t   176 bytes
//   mstudioevent_t      76 bytes  frame event type options[64]
//   mstudioattachment_t 88 bytes  name[32] type bone org vectors[3]
//   mstudioanim_t       12 bytes  unsigned short offset[6] (per bone, per blend)
//   mstudiobodyparts_t  76 bytes  name[64] nummodels base modelindex
//   mstudiomodel_t     112 bytes  name[64] type radius nummesh meshindex numverts vertinfoindex vertindex
//                                 numnorms norminfoindex normindex numgroups groupindex
//   mstudiomesh_t       20 bytes  numtris triindex skinref numnorms normindex
//   mstudiotexture_t    80 bytes  name[64] flags width height index
import { cString } from '../core/gamefs.ts';
import type { GameFS } from '../core/gamefs.ts';

export type V3 = [number, number, number];

// Texture flags (mstudiotexture_t.flags).
export const STUDIO_NF_FLATSHADE = 0x0001;
export const STUDIO_NF_CHROME = 0x0002;
export const STUDIO_NF_FULLBRIGHT = 0x0004;
export const STUDIO_NF_NOMIPS = 0x0008;
export const STUDIO_NF_ALPHA = 0x0010;
export const STUDIO_NF_ADDITIVE = 0x0020;
export const STUDIO_NF_MASKED = 0x0040;

// Sequence flags.
export const STUDIO_LOOPING = 0x0001;

// Motion / controller types.
export const STUDIO_X = 0x0001;
export const STUDIO_Y = 0x0002;
export const STUDIO_Z = 0x0004;
export const STUDIO_XR = 0x0008;
export const STUDIO_YR = 0x0010;
export const STUDIO_ZR = 0x0020;
export const STUDIO_TYPES = 0x7fff;
export const STUDIO_RLOOP = 0x8000;

export interface MdlBone {
  name: string;
  parent: number;
  flags: number;
  /** Controller list index per channel (x y z xr yr zr), -1 = none. */
  controller: [number, number, number, number, number, number];
  value: [number, number, number, number, number, number];
  scale: [number, number, number, number, number, number];
}

export interface MdlBoneController {
  bone: number;
  type: number;
  start: number;
  end: number;
  rest: number;
  /** 0..3 = entity controller byte, 4 = mouth. */
  index: number;
}

export interface MdlAttachment { name: string; type: number; bone: number; org: V3; vectors: [V3, V3, V3] }
export interface MdlHitbox { bone: number; group: number; bbmin: V3; bbmax: V3 }
export interface MdlEvent { frame: number; event: number; type: number; options: string }

export interface MdlSequence {
  index: number;
  label: string;
  fps: number;
  flags: number;
  activity: number;
  actWeight: number;
  events: MdlEvent[];
  numFrames: number;
  motionType: number;
  motionBone: number;
  linearMovement: V3;
  bbmin: V3;
  bbmax: V3;
  numBlends: number;
  blendType: [number, number];
  blendStart: [number, number];
  blendEnd: [number, number];
  blendParent: number;
  seqGroup: number;
  entryNode: number;
  exitNode: number;
  nodeFlags: number;
  nextSeq: number;
  /** Offset of the mstudioanim_t array inside the sequence group data. */
  animIndex: number;
}

export interface MdlSeqGroup { label: string; name: string; data: number }

export interface MdlTexture {
  name: string;
  flags: number;
  width: number;
  height: number;
  /** width * height palette indices. */
  indices: Uint8Array;
  /** 256 RGB entries. */
  palette: Uint8Array;
}

export interface MdlMesh {
  /** Skin reference (index into a skin family row). */
  skinRef: number;
  /** Triangle list: 3 corners per triangle, 4 numbers per corner: vertex index, normal index, s, t (texels). */
  tris: Int16Array;
  numTris: number;
}

export interface MdlSubModel {
  name: string;
  boundingRadius: number;
  /** 3 floats per vertex, in the space of the vertex's bone. */
  vertices: Float32Array;
  vertBones: Uint8Array;
  normals: Float32Array;
  normBones: Uint8Array;
  meshes: MdlMesh[];
}

export interface MdlBodyPart { name: string; base: number; models: MdlSubModel[] }

/** Decoded animation of one sequence blend: numFrames * numBones * 6 floats (x y z, xr yr zr radians). */
export interface MdlAnim { numFrames: number; numBones: number; data: Float32Array }

export class StudioModel {
  name = '';
  eyePosition: V3 = [0, 0, 0];
  min: V3 = [0, 0, 0];
  max: V3 = [0, 0, 0];
  bbmin: V3 = [0, 0, 0];
  bbmax: V3 = [0, 0, 0];
  flags = 0;
  bones: MdlBone[] = [];
  controllers: MdlBoneController[] = [];
  hitboxes: MdlHitbox[] = [];
  sequences: MdlSequence[] = [];
  seqGroups: MdlSeqGroup[] = [];
  textures: MdlTexture[] = [];
  /** numSkinFamilies rows of numSkinRef texture indices. */
  skinFamilies: Int16Array[] = [];
  numSkinRef = 0;
  bodyParts: MdlBodyPart[] = [];
  attachments: MdlAttachment[] = [];
  /** Bone index by name (lower case). */
  boneByName = new Map<string, number>();

  /** Raw bytes of the main file and of each sequence group file (index = group, 0 = main file). */
  private groupData: (Uint8Array | null)[] = [];
  private animCache = new Map<number, MdlAnim | null>();
  /** Bytes in animCache. */
  private animBytes = 0;

  constructor(groupData: (Uint8Array | null)[]) {
    this.groupData = groupData;
  }

  /** Decoded animation for a sequence and blend; null when its sequence group file is missing. */
  anim(seq: number, blend = 0): MdlAnim | null {
    const key = seq * 16 + blend;
    if (this.animCache.has(key)) return this.animCache.get(key) ?? null;
    const sd = this.sequences[seq];
    let res: MdlAnim | null = null;
    if (sd) {
      const b = Math.max(0, Math.min(sd.numBlends - 1, blend));
      const data = this.groupData[sd.seqGroup] ?? null;
      if (data) {
        const base = (sd.seqGroup === 0 ? (this.seqGroups[0]?.data ?? 0) : 0) + sd.animIndex + b * this.bones.length * 12;
        res = decodeAnim(data, base, this.bones, Math.max(1, sd.numFrames));
      }
    }
    this.animCache.set(key, res);
    this.animBytes += res?.data.byteLength ?? 0;
    // the ones decoded first go when it gets too much: they are decoded again when they are needed
    for (const [k, a] of this.animCache) {
      if (this.animBytes <= MAX_ANIM_BYTES || k === key) break;
      this.animCache.delete(k);
      this.animBytes -= a?.data.byteLength ?? 0;
    }
    return res;
  }

  /** First sequence whose label matches (case-insensitive), or -1. */
  findSequence(test: (label: string) => boolean): number {
    for (let i = 0; i < this.sequences.length; i++) if (test(this.sequences[i].label.toLowerCase())) return i;
    return -1;
  }
}

function v3(dv: DataView, o: number): V3 {
  return [dv.getFloat32(o, true), dv.getFloat32(o + 4, true), dv.getFloat32(o + 8, true)];
}

/** Decode the run-length "anim value" streams of every bone for one blend into plain floats. */
function decodeAnim(bytes: Uint8Array, base: number, bones: MdlBone[], numFrames: number): MdlAnim {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const nb = bones.length;
  const out = new Float32Array(numFrames * nb * 6);
  const raw = new Float32Array(numFrames);
  for (let b = 0; b < nb; b++) {
    const bone = bones[b];
    const animOfs = base + b * 12;
    for (let c = 0; c < 6; c++) {
      const off = animOfs + 2 * c + 2 <= bytes.length ? dv.getUint16(animOfs + 2 * c, true) : 0;
      if (off === 0) {
        for (let f = 0; f < numFrames; f++) out[(f * nb + b) * 6 + c] = bone.value[c];
        continue;
      }
      // Walk the spans: header byte "valid" (stored values), byte "total" (frames covered);
      // frames past "valid" repeat the last stored value.
      let p = animOfs + off;
      let f = 0;
      raw.fill(0);
      let guard = 0;
      while (f < numFrames && p + 2 <= bytes.length && guard++ < 100000) {
        const valid = bytes[p];
        const total = bytes[p + 1];
        if (total === 0) break;
        for (let k = 0; k < total && f < numFrames; k++, f++) {
          const vi = k < valid ? k : valid - 1;
          const vp = p + 2 + vi * 2;
          raw[f] = vi >= 0 && vp + 2 <= bytes.length ? dv.getInt16(vp, true) : 0;
        }
        p += 2 + valid * 2;
      }
      // Frames never reached (bad data) keep the last value.
      for (let k = f; k < numFrames; k++) raw[k] = f > 0 ? raw[f - 1] : 0;
      for (let k = 0; k < numFrames; k++) out[(k * nb + b) * 6 + c] = bone.value[c] + raw[k] * bone.scale[c];
    }
  }
  return { numFrames, numBones: nb, data: out };
}

/** What no model comes near. In brackets the most that 2160 models of the game, its mods and its servers
 *  have, all parts of the model together. */
const MAX_BONES = 128;                    // the viewer draws no more (124)
const MAX_LIST = 5_000;                   // of anything else: movements (345), hitboxes (91), meshes (82), textures (50) ...
const MAX_TRIANGLES = 500_000;            // (34,542)
const MAX_POINTS = 500_000;               // (19,029)
const MAX_EVENTS = 5_000;                 // (353)
const MAX_FRAMES = 10_000;                // of one movement (501)
const MAX_POSES = 250_000;                // frames times bones of one movement (38,076)
const MAX_ANIM_BYTES = 64 * 1024 * 1024;  // of the decoded movements that are kept (all of a model: 31 MB)

/** What is read from a model file, added up: never more than there is. */
class Reads {
  private readonly size: number;
  private left: number;
  constructor(bytes: Uint8Array) { this.size = this.left = bytes.length; }

  take(what: string, bytes: number): void {
    this.left -= bytes;
    if (this.left < 0) throw new Error(`The model file is damaged (its ${what} do not fit into it).`);
  }

  /** The count of a list, when its records from `index` on are inside the file. */
  list(what: string, count: number, index: number, size: number, most = MAX_LIST): number {
    if (count <= 0) return 0;
    if (count > most || index < 0 || index + count * size > this.size) throw new Error(`The model file is damaged (its ${what} do not fit into it).`);
    this.take(what, count * size);
    return count;
  }
}

function readTextures(bytes: Uint8Array, dv: DataView, reads: Reads, num: number, index: number): MdlTexture[] {
  const out: MdlTexture[] = [];
  for (let i = 0; i < num; i++) {
    const o = index + i * 80;
    const name = cString(bytes, o, 64);
    const flags = dv.getInt32(o + 64, true);
    const width = dv.getInt32(o + 68, true);
    const height = dv.getInt32(o + 72, true);
    const dataOfs = dv.getInt32(o + 76, true);
    const n = width * height;
    if (width <= 0 || height <= 0 || dataOfs < 0 || dataOfs + n + 768 > bytes.length) {
      out.push({ name, flags, width: 1, height: 1, indices: new Uint8Array(1), palette: new Uint8Array(768) });
      continue;
    }
    reads.take('textures', n + 768);
    out.push({
      name, flags, width, height,
      indices: bytes.slice(dataOfs, dataOfs + n),
      palette: bytes.slice(dataOfs + n, dataOfs + n + 768),
    });
  }
  return out;
}

function readSkins(dv: DataView, reads: Reads, numSkinRef: number, numFamilies: number, skinIndex: number): Int16Array[] {
  const fams: Int16Array[] = [];
  // (models that keep their textures in a second file have families of no entries here)
  const count = reads.list('skins', numFamilies, numSkinRef > 0 ? skinIndex : 0, Math.max(0, numSkinRef) * 2);
  for (let f = 0; f < count; f++) {
    const row = new Int16Array(Math.max(0, numSkinRef));
    for (let r = 0; r < row.length; r++) row[r] = dv.getInt16(skinIndex + (f * numSkinRef + r) * 2, true);
    fams.push(row);
  }
  return fams;
}

export interface ParseMdlOptions {
  /** Bytes of "<name>T.mdl" when the main file has no textures. */
  textureFile?: Uint8Array | null;
  /** Bytes of "<name>01.mdl", "<name>02.mdl", ... (index 1 = group 1). */
  seqGroupFiles?: (Uint8Array | null)[];
}

/** Parse a studio model. Throws on a file that is not a version 10 studio model. */
export function parseMdl(bytes: Uint8Array, opts: ParseMdlOptions = {}): StudioModel {
  if (bytes.length < 244) throw new Error('Studio model file is too short');
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const ident = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  if (ident !== 'IDST') throw new Error(`Not a studio model (magic "${ident}")`);
  const version = dv.getInt32(4, true);
  if (version !== 10) throw new Error(`Studio model version ${version} is not supported (GoldSrc models are version 10)`);
  const i32 = (o: number) => dv.getInt32(o, true);
  const reads = new Reads(bytes);

  const groupData: (Uint8Array | null)[] = [bytes];
  const sg = opts.seqGroupFiles ?? [];
  const numSeqGroups = reads.list('sequence groups', i32(172), i32(176), 104);
  for (let g = 1; g < numSeqGroups; g++) groupData[g] = sg[g] ?? null;

  const m = new StudioModel(groupData);
  m.name = cString(bytes, 8, 64);
  m.eyePosition = v3(dv, 76);
  m.min = v3(dv, 88);
  m.max = v3(dv, 100);
  m.bbmin = v3(dv, 112);
  m.bbmax = v3(dv, 124);
  m.flags = i32(136);

  // Bones.
  const boneIndex = i32(144), numBones = reads.list('bones', i32(140), boneIndex, 112, MAX_BONES);
  for (let i = 0; i < numBones; i++) {
    const o = boneIndex + i * 112;
    const name = cString(bytes, o, 32);
    const ctl = [0, 1, 2, 3, 4, 5].map((k) => i32(o + 40 + k * 4)) as MdlBone['controller'];
    const value = [0, 1, 2, 3, 4, 5].map((k) => dv.getFloat32(o + 64 + k * 4, true)) as MdlBone['value'];
    const scale = [0, 1, 2, 3, 4, 5].map((k) => dv.getFloat32(o + 88 + k * 4, true)) as MdlBone['scale'];
    const parent = i32(o + 32);
    if (parent >= i) throw new Error('The model file is damaged (a bone hangs on one that comes later).');
    m.bones.push({ name, parent, flags: i32(o + 36), controller: ctl, value, scale });
    m.boneByName.set(name.toLowerCase(), i);
  }

  // Bone controllers.
  const ctlIndex = i32(152), numCtl = reads.list('controllers', i32(148), ctlIndex, 24);
  for (let i = 0; i < numCtl; i++) {
    const o = ctlIndex + i * 24;
    m.controllers.push({
      bone: i32(o), type: i32(o + 4),
      start: dv.getFloat32(o + 8, true), end: dv.getFloat32(o + 12, true),
      rest: i32(o + 16), index: i32(o + 20),
    });
  }

  // Hitboxes.
  const hbIndex = i32(160), numHb = reads.list('hitboxes', i32(156), hbIndex, 32);
  for (let i = 0; i < numHb; i++) {
    const o = hbIndex + i * 32;
    m.hitboxes.push({ bone: i32(o), group: i32(o + 4), bbmin: v3(dv, o + 8), bbmax: v3(dv, o + 20) });
  }

  // Sequence groups.
  const sgIndex = i32(176);
  for (let i = 0; i < numSeqGroups; i++) {
    const o = sgIndex + i * 104;
    m.seqGroups.push({ label: cString(bytes, o, 32), name: cString(bytes, o + 32, 64), data: i32(o + 100) });
  }

  // Sequences.
  const seqIndex = i32(168), numSeq = reads.list('sequences', i32(164), seqIndex, 176);
  let eventsLeft = MAX_EVENTS;
  for (let i = 0; i < numSeq; i++) {
    const o = seqIndex + i * 176;
    const numEvents = i32(o + 48), eventIndex = i32(o + 52);
    const events: MdlEvent[] = [];
    for (let e = 0; e < numEvents && eventIndex > 0 && eventsLeft-- > 0; e++) {
      const eo = eventIndex + e * 76;
      if (eo + 76 > bytes.length) break;
      events.push({ frame: i32(eo), event: i32(eo + 4), type: i32(eo + 8), options: cString(bytes, eo + 12, 64) });
    }
    const numFrames = i32(o + 56);
    m.sequences.push({
      index: i,
      label: cString(bytes, o, 32),
      fps: dv.getFloat32(o + 32, true),
      flags: i32(o + 36),
      activity: i32(o + 40),
      actWeight: i32(o + 44),
      events,
      // (more pictures than any model has: it is shown standing still)
      numFrames: numFrames <= MAX_FRAMES && numFrames * numBones <= MAX_POSES ? numFrames : 1,
      motionType: i32(o + 68),
      motionBone: i32(o + 72),
      linearMovement: v3(dv, o + 76),
      bbmin: v3(dv, o + 96),
      bbmax: v3(dv, o + 108),
      numBlends: Math.max(1, i32(o + 120)),
      animIndex: i32(o + 124),
      blendType: [i32(o + 128), i32(o + 132)],
      blendStart: [dv.getFloat32(o + 136, true), dv.getFloat32(o + 140, true)],
      blendEnd: [dv.getFloat32(o + 144, true), dv.getFloat32(o + 148, true)],
      blendParent: i32(o + 152),
      seqGroup: i32(o + 156),
      entryNode: i32(o + 160),
      exitNode: i32(o + 164),
      nodeFlags: i32(o + 168),
      nextSeq: i32(o + 172),
    });
  }

  // Textures and skins: from the main file, or from "<name>T.mdl" when the main file has none.
  const numTex = reads.list('textures', i32(180), i32(184), 80);
  if (numTex > 0) {
    m.textures = readTextures(bytes, dv, reads, numTex, i32(184));
    m.numSkinRef = i32(192);
    m.skinFamilies = readSkins(dv, reads, m.numSkinRef, i32(196), i32(200));
  } else if (opts.textureFile && opts.textureFile.length >= 244) {
    const tb = opts.textureFile;
    const tdv = new DataView(tb.buffer, tb.byteOffset, tb.byteLength);
    const treads = new Reads(tb);
    m.textures = readTextures(tb, tdv, treads, treads.list('textures', tdv.getInt32(180, true), tdv.getInt32(184, true), 80), tdv.getInt32(184, true));
    m.numSkinRef = tdv.getInt32(192, true);
    m.skinFamilies = readSkins(tdv, treads, m.numSkinRef, tdv.getInt32(196, true), tdv.getInt32(200, true));
  }

  // Body parts, submodels, meshes.
  const bpIndex = i32(208), numBp = reads.list('body parts', i32(204), bpIndex, 76);
  const so = { models: 0, meshes: 0, points: 0, triangles: 0 };
  for (let i = 0; i < numBp; i++) {
    const o = bpIndex + i * 76;
    const bp: MdlBodyPart = { name: cString(bytes, o, 64), base: Math.max(1, i32(o + 68)), models: [] };
    const modelIndex = i32(o + 72), numModels = reads.list('models', i32(o + 64), modelIndex, 112);
    for (let k = 0; k < numModels; k++) bp.models.push(readSubModel(bytes, dv, reads, so, modelIndex + k * 112));
    m.bodyParts.push(bp);
  }

  // Attachments.
  const attIndex = i32(216), numAtt = reads.list('attachments', i32(212), attIndex, 88);
  for (let i = 0; i < numAtt; i++) {
    const o = attIndex + i * 88;
    m.attachments.push({
      name: cString(bytes, o, 32), type: i32(o + 32), bone: i32(o + 36), org: v3(dv, o + 40),
      vectors: [v3(dv, o + 52), v3(dv, o + 64), v3(dv, o + 76)],
    });
  }
  return m;
}

/** How much of it a model has so far. */
interface SoFar { models: number; meshes: number; points: number; triangles: number }

function count(so: SoFar, what: keyof SoFar, more: number, most: number): void {
  so[what] += more;
  if (so[what] > most) throw new Error(`The model file is damaged (it has more than ${most} ${what}).`);
}

function readSubModel(bytes: Uint8Array, dv: DataView, reads: Reads, so: SoFar, o: number): MdlSubModel {
  const i32 = (p: number) => dv.getInt32(p, true);
  const name = cString(bytes, o, 64);
  const boundingRadius = dv.getFloat32(o + 68, true);
  const meshIndex = i32(o + 76), numMesh = reads.list('meshes', i32(o + 72), meshIndex, 20);
  const vertInfo = i32(o + 84), vertIndex = i32(o + 88), numVerts = reads.list('points', i32(o + 80), vertIndex, 12, MAX_POINTS);
  const normInfo = i32(o + 96), normIndex = i32(o + 100), numNorms = reads.list('normals', i32(o + 92), normIndex, 12, MAX_POINTS);
  count(so, 'models', 1, MAX_LIST);
  count(so, 'meshes', numMesh, MAX_LIST);
  count(so, 'points', numVerts + numNorms, MAX_POINTS * 2);
  const vertices = new Float32Array(numVerts * 3);
  for (let i = 0; i < numVerts * 3; i++) vertices[i] = dv.getFloat32(vertIndex + i * 4, true);
  const normals = new Float32Array(numNorms * 3);
  for (let i = 0; i < numNorms * 3; i++) normals[i] = dv.getFloat32(normIndex + i * 4, true);
  const vertBones = bytes.slice(vertInfo, vertInfo + numVerts);
  const normBones = bytes.slice(normInfo, normInfo + numNorms);
  const meshes: MdlMesh[] = [];
  for (let k = 0; k < numMesh; k++) {
    const mo = meshIndex + k * 20;
    const triIndex = i32(mo + 4);
    const skinRef = i32(mo + 8);
    const mesh = decodeTriCmds(bytes, dv, reads, triIndex, skinRef, numVerts, numNorms);
    count(so, 'triangles', mesh.numTris, MAX_TRIANGLES);
    meshes.push(mesh);
  }
  return { name, boundingRadius, vertices, vertBones, normals, normBones, meshes };
}

/**
 * Triangle commands: int16 count (> 0 strip, < 0 fan, 0 end), then count corners of
 * (vertex, normal, s, t). Converted to a triangle list with the strip winding alternated
 * the way OpenGL does it.
 */
function decodeTriCmds(bytes: Uint8Array, dv: DataView, reads: Reads, p: number, skinRef: number, numVerts: number, numNorms: number): MdlMesh {
  const out: number[] = [];
  const corner: number[][] = [];
  let guard = 0;
  while (p + 2 <= bytes.length && guard++ < 65536) {
    let n = dv.getInt16(p, true);
    p += 2;
    if (n === 0) break;
    const fan = n < 0;
    if (fan) n = -n;
    reads.take('triangles', 2 + n * 8);
    corner.length = 0;
    for (let i = 0; i < n; i++, p += 8) {
      if (p + 8 > bytes.length) break;
      const v = dv.getInt16(p, true), nn = dv.getInt16(p + 2, true);
      corner.push([
        Math.max(0, Math.min(numVerts - 1, v)), Math.max(0, Math.min(numNorms - 1, nn)),
        dv.getInt16(p + 4, true), dv.getInt16(p + 6, true),
      ]);
    }
    for (let i = 2; i < corner.length; i++) {
      let a: number[], b: number[], c: number[];
      if (fan) { a = corner[0]; b = corner[i - 1]; c = corner[i]; }
      else if (i % 2 === 0) { a = corner[i - 2]; b = corner[i - 1]; c = corner[i]; }
      else { a = corner[i - 1]; b = corner[i - 2]; c = corner[i]; }
      out.push(...a, ...b, ...c);
    }
  }
  return { skinRef, tris: Int16Array.from(out), numTris: out.length / 12 };
}

/** RGBA pixels of a studio texture. Masked textures: index 255 is transparent (its colour is taken from neighbours to avoid dark fringes). */
export function textureRgba(t: MdlTexture): Uint8Array {
  const n = t.width * t.height;
  const rgba = new Uint8Array(n * 4);
  const pal = t.palette;
  const masked = (t.flags & STUDIO_NF_MASKED) !== 0;
  for (let i = 0; i < n; i++) {
    const idx = t.indices[i];
    rgba[i * 4] = pal[idx * 3];
    rgba[i * 4 + 1] = pal[idx * 3 + 1];
    rgba[i * 4 + 2] = pal[idx * 3 + 2];
    rgba[i * 4 + 3] = masked && idx === 255 ? 0 : 255;
  }
  if (masked) {
    // Give transparent texels the average colour of opaque neighbours so filtering does not bleed the key colour.
    const w = t.width, h = t.height;
    const src = rgba.slice();
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (src[i * 4 + 3] !== 0) continue;
        let r = 0, g = 0, b = 0, c = 0;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const xx = x + dx, yy = y + dy;
            if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
            const j = yy * w + xx;
            if (src[j * 4 + 3] === 0) continue;
            r += src[j * 4]; g += src[j * 4 + 1]; b += src[j * 4 + 2]; c++;
          }
        }
        if (c > 0) { rgba[i * 4] = r / c; rgba[i * 4 + 1] = g / c; rgba[i * 4 + 2] = b / c; }
        else { rgba[i * 4] = 0; rgba[i * 4 + 1] = 0; rgba[i * 4 + 2] = 0; }
      }
    }
  }
  return rgba;
}

/** A model that is there and cannot be used. `file`: the one that is damaged, the model's own or the one
 *  with its textures. */
export class DamagedModel extends Error {
  readonly file: string;
  constructor(file: string, cause: Error) { super(cause.message, { cause }); this.file = file; }
}

/**
 * Load a studio model with its companion files through the game file system:
 * "<name>T.mdl" when the model keeps its textures outside, "<name>01.mdl".. for sequence groups.
 * null when it is not there; throws DamagedModel when it is, and cannot be used.
 */
export async function loadStudioModel(fs: GameFS, path: string): Promise<StudioModel | null> {
  const bytes = await fs.read(path);
  if (!bytes) return null;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 244 || dv.getInt32(4, true) !== 10) throw new DamagedModel(path, new Error('Not a model of the game'));
  const stem = path.replace(/\.mdl$/i, '');
  const pictures = `${stem}T.mdl`;
  let textureFile: Uint8Array | null = null;
  if (dv.getInt32(180, true) === 0) {
    textureFile = await fs.read(pictures) ?? await fs.read(`${stem}t.mdl`);
  }
  const numSeqGroups = dv.getInt32(172, true);
  const seqGroupFiles: (Uint8Array | null)[] = [null];
  const loads: Promise<void>[] = [];
  for (let g = 1; g < numSeqGroups && g < 100; g++) {
    loads.push(fs.read(`${stem}${String(g).padStart(2, '0')}.mdl`).then((b) => { seqGroupFiles[g] = b; }));
  }
  await Promise.all(loads);
  try {
    return parseMdl(bytes, { textureFile, seqGroupFiles });
  } catch (err) {
    // which of the two is it? The model's own file can be read without the other one
    let file = path;
    if (textureFile) try { parseMdl(bytes, { seqGroupFiles }); file = pictures; } catch { /* its own */ }
    throw new DamagedModel(file, err as Error);
  }
}
