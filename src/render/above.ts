// Draws the map from above (src/clips/above.ts) on the graphics card: the world seen by a camera so high that it looks flat. The
// surfaces of the map leave out what is higher than a player's head over the floor of that place, and everything where nobody can
// be (CUT_GLSL, in the shaders of src/render/map/materials.ts). That leaves holes where the walls are. A second pass over the
// whole picture fills them with one colour and puts a line round every floor.
import * as THREE from 'three';
import { ABOVE_HIGH, ABOVE_ROOM, abovePose, NO_FLOOR, type AboveView, type Ground } from '../clips/above.ts';
import type { Vec3 } from '../contract/types.ts';

/** What the surfaces of the map know of it: one object for all of them. uCut 0 = nothing is left out. */
export const cutUniforms = {
  uCut: { value: 0 },
  uGround: { value: null as THREE.DataTexture | null },
  /** The corner of the squares and their size together (units). */
  uGroundAt: { value: new THREE.Vector4(0, 0, 1, 1) },
};
export const CUT_GLSL = /* glsl */ `
uniform float uCut;
uniform highp sampler2D uGround;
uniform vec4 uGroundAt;
bool cutAway(vec3 at) {
  if (uCut <= 0.0) return false;
  vec2 g = (at.xy - uGroundAt.xy) / uGroundAt.zw;
  if (any(lessThan(g, vec2(0.0))) || any(greaterThanEqual(g, vec2(1.0)))) return true;
  float z = texture2D(uGround, g).r;
  return z < ${(NO_FLOOR / 2).toFixed(1)} || at.z > z + uCut;
}
`;

/** The deepest floor of a map, and what may stand over the highest one (units). */
const DEEP = 8192, OVER = 512;
/** The colours of the program's menus: a dark olive for the walls, a light one for the line. */
const WALL = [0.07, 0.082, 0.058], LINE = [0.667, 0.702, 0.58];

export class AboveRenderer {
  readonly camera = new THREE.PerspectiveCamera(10, 1, 1, 2);
  private target: THREE.WebGLRenderTarget | null = null;
  private scene = new THREE.Scene();
  private material = new THREE.ShaderMaterial({
    vertexShader: 'varying vec2 vUv; void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: `
      uniform sampler2D tColor, tDepth; uniform vec2 px; uniform float k; uniform vec3 wall, line; varying vec2 vUv;
      float floorAt(vec2 uv) { return texture2D(tDepth, uv).x < 0.999999 ? 1.0 : 0.0; }
      void main() {
        float here = floorAt(vUv), near = 0.0, wide = 0.0;
        for (int i = 0; i < 12; i++) {
          float a = float(i) * 0.5235988; vec2 d = vec2(cos(a), sin(a)) * px * k;
          near += floorAt(vUv + d * 1.5) / 12.0;
          wide += floorAt(vUv + d * 10.0 + vec2(0.0, 4.0) * px * k) / 12.0;
        }
        vec3 c = texture2D(tColor, vUv).rgb;
        // (black is what a map has where nobody is to look: on the tops of its walls)
        float seen = smoothstep(0.008, 0.05, max(c.r, max(c.g, c.b)));
        c = (mix(vec3(dot(c, vec3(0.299, 0.587, 0.114))), c, 0.72) * 0.84 - 0.5) * 1.06 + 0.5;
        vec3 all = mix(wall * (1.0 - 0.75 * wide), c, seen * smoothstep(0.3, 0.7, mix(here, near, 0.6)));
        float rim = smoothstep(0.02, 0.4, near) * (1.0 - smoothstep(0.6, 0.98, near));
        gl_FragColor = vec4(mix(all, line, rim * 0.75), 1.0);
      }`,
    uniforms: { tColor: { value: null }, tDepth: { value: null }, px: { value: new THREE.Vector2() }, k: { value: 1 }, wall: { value: new THREE.Vector3(...WALL) }, line: { value: new THREE.Vector3(...LINE) } },
    depthTest: false, depthWrite: false,
  });
  /** The floors as the graphics card has them, by the ground they are of. */
  private floors: { of: Ground; texture: THREE.DataTexture } | null = null;

  constructor() {
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.material);
    quad.frustumCulled = false;
    this.scene.add(quad);
  }

  /** Puts the camera where `view` says; where that is, in the terms of the other cameras. */
  aim(view: AboveView, aspect: number): { origin: Vec3; angles: Vec3; fovY: number } {
    const cam = this.camera, fovY = THREE.MathUtils.radToDeg(2 * Math.atan(view.wide / aspect / 2 / ABOVE_HIGH));
    cam.fov = fovY;
    cam.aspect = aspect;
    cam.near = ABOVE_HIGH - (view.ground ? view.ground.top + ABOVE_ROOM + OVER : DEEP);
    cam.far = ABOVE_HIGH + DEEP;
    cam.updateProjectionMatrix();
    return { ...abovePose(view), fovY };
  }

  /** Draws `world` as the camera sees it onto the canvas, with the floors of `ground`. */
  draw(r: THREE.WebGLRenderer, world: THREE.Scene, ground: Ground | null): void {
    const size = r.getDrawingBufferSize(new THREE.Vector2()), w = Math.max(1, size.x), h = Math.max(1, size.y);
    if (!this.target || this.target.width !== w || this.target.height !== h) {
      this.drop();
      this.target = new THREE.WebGLRenderTarget(w, h, { samples: 4, depthTexture: new THREE.DepthTexture(w, h, THREE.UnsignedIntType), generateMipmaps: false });
    }
    if (ground && this.floors?.of !== ground) {
      this.floors?.texture.dispose();
      const texture = new THREE.DataTexture(ground.floor, ground.w, ground.h, THREE.RedFormat, THREE.FloatType);
      texture.minFilter = texture.magFilter = THREE.NearestFilter;
      texture.needsUpdate = true;
      this.floors = { of: ground, texture };
    }
    const u = this.material.uniforms;
    r.setRenderTarget(this.target);
    r.setClearColor(0x000000, 1);
    r.clear(true, true, true);
    if (ground && this.floors) {
      cutUniforms.uGround.value = this.floors.texture;
      cutUniforms.uGroundAt.value.set(ground.x, ground.y, ground.w * ground.cell, ground.h * ground.cell);
      cutUniforms.uCut.value = ABOVE_ROOM;
    }
    try { r.render(world, this.camera); } finally { cutUniforms.uCut.value = 0; }
    r.setRenderTarget(null);
    r.clear(true, true, true);
    u.tColor.value = this.target.texture;
    u.tDepth.value = this.target.depthTexture;
    u.px.value.set(1 / w, 1 / h);
    u.k.value = Math.min(w, h) / 1080;
    r.render(this.scene, this.camera);
  }

  /** The canvas has another size: the picture of the old one goes, a large export leaves nothing on the graphics card. */
  fit(r: THREE.WebGLRenderer): void {
    const size = r.getDrawingBufferSize(new THREE.Vector2());
    if (this.target && (this.target.width !== size.x || this.target.height !== size.y)) this.drop();
  }

  /** The picture it draws into is given back (another size, or the graphics card was away). */
  drop(): void {
    this.target?.depthTexture?.dispose();
    this.target?.dispose();
    this.target = null;
  }

  dispose(): void {
    this.drop();
    this.floors?.texture.dispose();
    this.floors = null;
    this.material.dispose();
  }
}
