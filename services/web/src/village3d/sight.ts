// Lets the camera know what stands in its way. Every sizeable instanced piece
// of the world is a box in its own space; a view is open when the lines from
// the lens to the subject miss all of them, and nothing crowds the lens.
import { type InstancedMesh, Matrix4, type Mesh, type Object3D } from "three";
import type { Sight } from "./director";

const MIN_EXTENT = .55;      // smaller things may pass in front
const LENS = 1.15;           // keep this much air around the camera
const STALE = 6;             // seconds before buildings are measured again

interface Box { inv: Float32Array; lo: [number, number, number]; hi: [number, number, number]; cx: number; cy: number; cz: number; reach: number }

export interface Watcher { sight: Sight; refresh(time: number): void }

export function watchScenery(root: Object3D): Watcher {
  let boxes: Box[] = [];
  let measured = -Infinity;
  const m = new Matrix4(), inv = new Matrix4();

  function refresh(time: number) {
    if (Math.abs(time - measured) < STALE) return;
    measured = time;
    boxes = [];
    root.updateMatrixWorld();
    root.traverse((o) => {
      const mesh = o as InstancedMesh & Mesh;
      if (!mesh.isMesh || !mesh.visible) return;
      if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
      const b = mesh.geometry.boundingBox!;
      const ex = (b.max.x - b.min.x) / 2, ey = (b.max.y - b.min.y) / 2, ez = (b.max.z - b.min.z) / 2;
      const ox = (b.max.x + b.min.x) / 2, oy = (b.max.y + b.min.y) / 2, oz = (b.max.z + b.min.z) / 2;
      for (let i = 0; i < (mesh.isInstancedMesh ? mesh.count : 1); i++) {
        if (mesh.isInstancedMesh) mesh.getMatrixAt(i, m); else m.identity();
        const e = m.elements;
        const sx = Math.hypot(e[0], e[1], e[2]) * ex, sy = Math.hypot(e[4], e[5], e[6]) * ey, sz = Math.hypot(e[8], e[9], e[10]) * ez;
        const big = Math.max(sx, sy, sz), mid = sx + sy + sz - big - Math.min(sx, sy, sz);
        if (big < MIN_EXTENT || mid < .07 || big > 9) continue;
        m.premultiply(mesh.matrixWorld);
        const cx = e[0] * ox + e[4] * oy + e[8] * oz + e[12], cy = e[1] * ox + e[5] * oy + e[9] * oz + e[13], cz = e[2] * ox + e[6] * oy + e[10] * oz + e[14];
        const reach = Math.hypot(sx, sy, sz);
        if (cy + reach < .75) continue;            // paving, low plants
        inv.copy(m).invert();
        boxes.push({ inv: new Float32Array(inv.elements), lo: [b.min.x, b.min.y, b.min.z], hi: [b.max.x, b.max.y, b.max.z], cx, cy, cz, reach });
      }
    });
  }

  /** Does the segment a-b pass through the box? */
  function hits(b: Box, ax: number, ay: number, az: number, bx: number, by: number, bz: number): boolean {
    const e = b.inv;
    let lo = 0, hi = 1;
    for (let k = 0; k < 3; k++) {
      const p = e[k] * ax + e[4 + k] * ay + e[8 + k] * az + e[12 + k];
      const d = e[k] * (bx - ax) + e[4 + k] * (by - ay) + e[8 + k] * (bz - az);
      if (Math.abs(d) < 1e-7) { if (p < b.lo[k] || p > b.hi[k]) return false; continue; }
      let t0 = (b.lo[k] - p) / d, t1 = (b.hi[k] - p) / d;
      if (t0 > t1) { const s = t0; t0 = t1; t1 = s; }
      if (t0 > lo) lo = t0;
      if (t1 < hi) hi = t1;
      if (lo > hi) return false;
    }
    return true;
  }

  const sight: Sight = (from, to) => {
    const dx = to.x - from.x, dy = to.y - from.y, dz = to.z - from.z;
    const len = Math.hypot(dx, dy, dz) || 1;
    // Across the view, for a second and third line to either side of the subject.
    const side = Math.hypot(dx, dz) || 1, wx = (-dz / side) * .62, wz = (dx / side) * .62;
    let mid = true, left = true, right = true, wideL = true, wideR = true, top = true;
    for (const b of boxes) {
      const k = Math.min(1, Math.max(0, ((b.cx - from.x) * dx + (b.cy - from.y) * dy + (b.cz - from.z) * dz) / (len * len)));
      const near = Math.hypot(from.x + dx * k - b.cx, from.y + dy * k - b.cy, from.z + dz * k - b.cz);
      if (near > b.reach + 2.6) continue;
      const lens = Math.hypot(from.x - b.cx, from.y - b.cy, from.z - b.cz);
      if (lens < b.reach + LENS && hits(b, from.x - LENS, from.y, from.z, from.x + LENS, from.y, from.z)) return 0;
      if (lens < b.reach + LENS && hits(b, from.x, from.y - LENS * .6, from.z - LENS, from.x, from.y + LENS * .6, from.z + LENS)) return 0;
      // Stop short of the subject: the bench they sit on is not in the way. A trunk
      // or a wall that rises above their head is, right up to them.
      const upTo = b.cy + b.reach * .7 > to.y + .9 ? 1 - Math.min(.1, .4 / len) : .9;
      const ex = from.x + dx * upTo, ey = from.y + dy * upTo, ez = from.z + dz * upTo;
      if (mid && hits(b, from.x, from.y, from.z, ex, ey, ez)) mid = false;
      if (left && hits(b, from.x + wx * 1.6, from.y, from.z + wz * 1.6, ex + wx, ey, ez + wz)) left = false;
      if (right && hits(b, from.x - wx * 1.6, from.y, from.z - wz * 1.6, ex - wx, ey, ez - wz)) right = false;
      if (!mid && !left && !right) return 0;
      // The nearer half of the picture's edges: a roof there swallows the frame.
      const hx = from.x + dx * .55, hy = from.y + dy * .55, hz = from.z + dz * .55;
      if (wideL && hits(b, from.x, from.y, from.z, hx + wx * 2.5, hy, hz + wz * 2.5)) wideL = false;
      if (wideR && hits(b, from.x, from.y, from.z, hx - wx * 2.5, hy, hz - wz * 2.5)) wideR = false;
      if (top && hits(b, from.x, from.y, from.z, hx, hy + 1.1, hz)) top = false;
    }
    return (mid ? .4 : 0) + (left ? .14 : 0) + (right ? .14 : 0) + (wideL ? .12 : 0) + (wideR ? .12 : 0) + (top ? .08 : 0);
  };
  return { sight, refresh };
}
