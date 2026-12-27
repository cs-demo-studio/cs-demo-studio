// Angles are [pitch, yaw, roll] in degrees, as ./goldsrc.ts explains. Without the 3D library: the worker that
// reads demos uses this too.
import type { Vec3 } from '../contract/types.ts';

const DEG = Math.PI / 180;

/** GoldSrc AngleVectors: forward, right, up unit vectors for [pitch, yaw, roll] degrees. */
export function angleVectors(a: Vec3): { forward: Vec3; right: Vec3; up: Vec3 } {
  const sy = Math.sin(a[1] * DEG), cy = Math.cos(a[1] * DEG);
  const sp = Math.sin(a[0] * DEG), cp = Math.cos(a[0] * DEG);
  const sr = Math.sin(a[2] * DEG), cr = Math.cos(a[2] * DEG);
  return {
    forward: [cp * cy, cp * sy, -sp],
    right: [-sr * sp * cy + cr * sy, -sr * sp * sy - cr * cy, -sr * cp],
    up: [cr * sp * cy + sr * sy, cr * sp * sy - sr * cy, cr * cp],
  };
}
