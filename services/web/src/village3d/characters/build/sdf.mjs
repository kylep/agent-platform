// Signed-distance modelling: soft blended shapes -> one smooth skinned mesh.
// Shapes live in rest-pose world space (T-pose, facing +z, the figure's left is +x).
import { MeshoptSimplifier } from "meshoptimizer";

export const len = Math.hypot;
export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const mix = (a, b, t) => a + (b - a) * t;
export const step = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
export const smin = (a, b, k) => { if (k <= 0) return Math.min(a, b); const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k * 0.25; };
export const smax = (a, b, k) => -smin(-a, -b, k);

function rotate(x, y, z, r) {
  // inverse of an XYZ euler rotation
  let c = Math.cos(r[2]), s = Math.sin(r[2]); [x, y] = [c * x + s * y, -s * x + c * y];
  c = Math.cos(r[1]); s = Math.sin(r[1]); [x, z] = [c * x - s * z, s * x + c * z];
  c = Math.cos(r[0]); s = Math.sin(r[0]); [y, z] = [c * y + s * z, -s * y + c * z];
  return [x, y, z];
}
export const ellipsoid = (c, r, rot) => (x, y, z) => {
  x -= c[0]; y -= c[1]; z -= c[2];
  if (rot) [x, y, z] = rotate(x, y, z, rot);
  const a = len(x / r[0], y / r[1], z / r[2]);
  const b = len(x / (r[0] * r[0]), y / (r[1] * r[1]), z / (r[2] * r[2]));
  return b < 1e-6 ? -Math.min(...r) : (a * (a - 1)) / b;
};
// capsule whose radius goes ra -> rb; flat < 1 squashes it along z
export const cone = (a, b, ra, rb, flat = 1) => (x, y, z) => {
  const bx = b[0] - a[0], by = b[1] - a[1], bz = (b[2] - a[2]) / flat;
  const px = x - a[0], py = y - a[1], pz = (z - a[2]) / flat;
  const h = clamp((px * bx + py * by + pz * bz) / (bx * bx + by * by + bz * bz), 0, 1);
  return (len(px - bx * h, py - by * h, pz - bz * h) - mix(ra, rb, h)) * (flat < 1 ? Math.max(flat, 0.55) : 1);
};

/** part: { f, bone | bones(x,y,z)->[[name,w]..], k } ; field = smooth union in order. */
export function field(parts) {
  return (x, y, z) => { let d = 1e3; for (const p of parts) { const e = p.f(x, y, z); d = p.cut ? smax(d, -e, p.k ?? 0.03) : smin(d, e, p.k ?? 0.05); } return d; };
}

export function polygonise(f, box, cell) {
  const [x0, y0, z0, x1, y1, z1] = box;
  const nx = Math.ceil((x1 - x0) / cell) + 1, ny = Math.ceil((y1 - y0) / cell) + 1, nz = Math.ceil((z1 - z0) / cell) + 1;
  const g = new Float32Array(nx * ny * nz), at = (i, j, k) => i + nx * (j + ny * k);
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) g[at(i, j, k)] = f(x0 + i * cell, y0 + j * cell, z0 + k * cell);
  const id = new Int32Array(nx * ny * nz).fill(-1), pos = [], idx = [];
  const C = []; for (let c = 0; c < 8; c++) C.push([c & 1, (c >> 1) & 1, c >> 2]);
  const E = []; for (let a = 0; a < 8; a++) for (const b of [1, 2, 4]) if (!(a & b)) E.push([a, a | b]);
  for (let k = 0; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    const v = C.map(([a, b, c]) => g[at(i + a, j + b, k + c)]);
    let m = 0; for (let c = 0; c < 8; c++) if (v[c] < 0) m++;
    if (m === 0 || m === 8) continue;
    let n = 0, sx = 0, sy = 0, sz = 0;
    for (const [a, b] of E) if (v[a] < 0 !== v[b] < 0) { const t = v[a] / (v[a] - v[b]); sx += mix(C[a][0], C[b][0], t); sy += mix(C[a][1], C[b][1], t); sz += mix(C[a][2], C[b][2], t); n++; }
    id[at(i, j, k)] = pos.length / 3;
    pos.push(x0 + (i + sx / n) * cell, y0 + (j + sy / n) * cell, z0 + (k + sz / n) * cell);
  }
  const quad = (a, b, c, d, flip) => { if (flip) idx.push(a, c, b, a, d, c); else idx.push(a, b, c, a, c, d); };
  for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
    const s = g[at(i, j, k)] < 0;
    if (s !== g[at(i + 1, j, k)] < 0) quad(id[at(i, j - 1, k - 1)], id[at(i, j, k - 1)], id[at(i, j, k)], id[at(i, j - 1, k)], !s);
    if (s !== g[at(i, j + 1, k)] < 0) quad(id[at(i - 1, j, k - 1)], id[at(i - 1, j, k)], id[at(i, j, k)], id[at(i, j, k - 1)], !s);
    if (s !== g[at(i, j, k + 1)] < 0) quad(id[at(i - 1, j - 1, k)], id[at(i, j - 1, k)], id[at(i, j, k)], id[at(i - 1, j, k)], !s);
  }
  return { pos, idx };
}
export function grad(f, x, y, z, e = 0.004) {
  const g = [f(x + e, y, z) - f(x - e, y, z), f(x, y + e, z) - f(x, y - e, z), f(x, y, z + e) - f(x, y, z - e)];
  const l = len(...g) || 1; return [g[0] / l, g[1] / l, g[2] / l, l / (2 * e)];
}

/** Returns typed arrays ready for a glTF primitive. */
export async function skin({ parts, f = field(parts), box, cell = 0.024, layers = [], joints, occluder = f, tris = 6000, blend = 0.035 }) {
  await MeshoptSimplifier.ready;
  const { pos, idx } = polygonise(f, box, cell), n = pos.length / 3;
  const P = new Float32Array(n * 3), N = new Float32Array(n * 3), A = new Float32Array(n * 4), B = new Float32Array(n * 4);
  const J = new Uint8Array(n * 4), W = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    let x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2], g;
    for (let s = 0; s < 3; s++) { g = grad(f, x, y, z); const d = clamp(f(x, y, z) / Math.max(g[3], 0.4), -cell, cell) * 0.8; x -= g[0] * d; y -= g[1] * d; z -= g[2] * d; }
    g = grad(f, x, y, z);
    P.set([x, y, z], i * 3); N.set(g.slice(0, 3), i * 3);
    let ao = 0; for (const [h, w] of [[0.03, 1.6], [0.08, 1.2], [0.16, 0.8], [0.3, 0.45]]) ao += w * Math.max(0, h - occluder(x + g[0] * h, y + g[1] * h, z + g[2] * h)) / h;
    const m = layers.map((l) => clamp(-l(x, y, z, g) / 0.12, -1, 1)); while (m.length < 7) m.push(-1);
    A.set(m.slice(0, 4), i * 4); B.set([...m.slice(4, 7), clamp(1 - ao * 0.3, 0, 1)], i * 4);
    const w = new Map(), ds = parts.filter((p) => !p.cut).map((p) => [p, p.f(x, y, z)]), lo = Math.min(...ds.map((d) => d[1]));
    for (const [p, d] of ds) { const q = Math.exp(-(d - lo) / blend); if (q < 0.01) continue; for (const [b, v] of p.bones ? p.bones(x, y, z) : [[p.bone, 1]]) w.set(b, (w.get(b) ?? 0) + q * v); }
    const top = [...w].sort((a, b) => b[1] - a[1]).slice(0, 4), sum = top.reduce((s, t) => s + t[1], 0);
    top.forEach(([b, v], c) => { const j = joints.indexOf(b); if (j < 0) throw Error("no joint " + b); J[i * 4 + c] = j; W[i * 4 + c] = v / sum; });
  }
  const attrs = new Float32Array(n * 11);
  for (let i = 0; i < n; i++) attrs.set([...N.subarray(i * 3, i * 3 + 3), ...A.subarray(i * 4, i * 4 + 4), ...B.subarray(i * 4, i * 4 + 4)], i * 11);
  let I = new Uint32Array(idx);
  if (I.length > tris * 3) [I] = MeshoptSimplifier.simplifyWithAttributes(I, P, 3, attrs, 11, [0.6, 0.6, 0.6, 0.25, 0.25, 0.25, 0.25, 0.25, 0.25, 0.25, 0.1], null, tris * 3, 0.05, ["LockBorder"]);
  const [map, used] = MeshoptSimplifier.compactMesh(I);
  const pick = (a, s) => { const o = new a.constructor(used * s); for (let i = 0; i < n; i++) if (map[i] !== 0xffffffff) for (let c = 0; c < s; c++) o[map[i] * s + c] = a[i * s + c]; return o; };
  // skins with more than one dominant material edge stay crisp: masks are distances, thresholded per pixel
  return { index: I, POSITION: pick(P, 3), NORMAL: pick(N, 3), _MASKA: pick(A, 4), _MASKB: pick(B, 4), JOINTS_0: pick(J, 4), WEIGHTS_0: pick(W, 4) };
}
