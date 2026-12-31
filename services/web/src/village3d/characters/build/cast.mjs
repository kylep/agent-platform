// What each villager is made of: huge soft head, tiny round body, stubby noodle limbs.
// Pure geometry; every colour is a layer index into ../palette.ts. Units: a figure is ~2.2 tall, facing +z, its left is +x.
import { ellipsoid as el, cone, smin, smax, len, step, field } from "./sdf.mjs";

const both = (fn) => [fn(1, "l"), fn(-1, "r")];
const X = (f) => (x, y, z) => f(Math.abs(x), y, z); // mirror a mask
const Q = Math.PI / 2;

/** lift: extra leg length. rest(): joints in authoring space, where the hips never move and the floor sits at -lift. */
export const LIFT = { olu: 0.3 };
export function rest(id) {
  const lift = LIFT[id] ?? 0, wide = { olu: 0.05, ivo: 0.05, ben: 0.05, pai: 0.02 }[id] ?? 0;
  const j = { floor: -lift, hips: [0, 0.42, 0], chest: [0, 0.76, 0], head: [0, 0.98, -0.02] };
  for (const [s, d] of [[1, "l"], [-1, "r"]]) {
    j["armA" + d] = [s * (0.33 + wide), 0.79, 0.02]; j["armB" + d] = [s * (0.54 + wide), 0.73, 0.02]; j["hand" + d] = [s * (0.76 + wide), 0.67, 0.02];
    j["leg" + d] = [s * 0.2, 0.36, 0]; j["foot" + d] = [s * 0.21, 0.145 - lift, 0];
  }
  return j;
}
export const PARENT = { hips: null, chest: "hips", head: "chest", armAl: "chest", armBl: "chest", handl: "chest", armAr: "chest", armBr: "chest", handr: "chest", legl: null, legr: null, footl: null, footr: null };

const torso = (_x, y) => { const a = step(0.5, 0.86, y); return [["hips", 1 - a], ["chest", a]].filter((w) => w[1] > 0.001); };
function limbs(j, { arm = 0.115, wrist = 0.11, hand = [0.14, 0.135, 0.14], leg = 0.13, foot = [0.172, 0.13, 0.232], thumb = true, k = 0.05 } = {}) {
  return both((s, d) => {
    const A = j["armA" + d], B = j["armB" + d], H = j["hand" + d], L = j["leg" + d], F = j["foot" + d];
    return [
      { f: cone(A, B, arm, (arm + wrist) / 2), bone: "armA" + d, k }, { f: cone(B, H, (arm + wrist) / 2, wrist * 0.95), bone: "armB" + d, k: 0.02 },
      { f: el([H[0] + s * 0.03, H[1] - 0.01, H[2]], hand), bone: "hand" + d, k: 0.03 },
      ...(thumb ? [{ f: el([H[0], H[1] + 0.02, H[2] + hand[2] * 0.88], [0.055, 0.05, 0.06]), bone: "hand" + d, k: 0.05 }] : []),
      { f: cone(L, [F[0], F[1] + 0.02, F[2]], leg, leg * 0.92), bone: "leg" + d, k },
      { f: fmax(el([F[0], j.floor + foot[1] * 0.92, F[2] + 0.065], foot), (_x, y) => j.floor + 0.005 - y, 0.05), bone: "foot" + d, k: 0.04 },
    ];
  }).flat();
}
const fmax = (a, b, k) => (x, y, z) => smax(a(x, y, z), b(x, y, z), k);
const belly = (r = [0.33, 0.33, 0.3], y = 0.54) => (x, yy, z) => smax(el([0, y, 0.24], r)(x, yy, z), 0.05 - z, 0.02);
const noise = (x, y, z) => Math.sin(x * 31) * Math.sin(y * 37 + 1) * Math.sin(z * 29 + 2);
const neck = (r, y = 0.93, t = 0.085, squash = 0.8, lean = 0.1) => (x, yy, z) => len((len(x, z * 1.12) - r) * squash, yy - y + z * lean) - t;
const front = (f, z0) => (x, y, z) => f(x, y, 0) + (z < z0 ? 0.3 : 0);
const base = (r = [0.46, 0.5, 0.39], y = 0.6) => ({ f: el([0, y, 0], r), bones: torso, k: 0 });
const dome = (r, y = 1.5, z = 0) => ({ f: el([0, y, z], r), bone: "head", k: 0 });

export const BUILD = {
  pai(j) {
    const b = [base([0.46, 0.47, 0.38], 0.58), ...limbs(j, { hand: [0.185, 0.085, 0.165], thumb: false, foot: [0.19, 0.12, 0.25] }), { f: cone([0, 0.26, -0.34], [0, 0.17, -0.6], 0.1, 0.025), bone: "hips", k: 0.08 },
      { f: cone([0, 0.8, 0], [0, 1.15, 0.02], 0.25, 0.27), bones: (_x, y) => { const t = step(0.85, 1.05, y); return [["chest", 1 - t], ["head", t]].filter((w) => w[1] > 0.001); }, k: 0.08 }];
    const cy = 0.7, rx = 0.77, ry = 0.66;
    const C = [[0, 1.06], [0, 0.69], [0, 0.32], [0.38, 0.9], [0.39, 0.47], [-0.38, 0.9], [-0.39, 0.47]];
    const groove = (x, y) => { let a = 9, c = 9; for (const [p, q] of C) { const d = len(x - p, y - q); if (d < a) { c = a; a = d; } else if (d < c) c = d; } return (c - a) / 2; };
    const rr = (x, y) => len(x / rx, (y - cy) / ry);
    const shell = (x, y, z) => { const r = rr(x, y); return smax(el([0, cy, -0.17], [rx, ry, 0.5])(x, y, z), z + 0.16, 0.05) + (r < 0.86 ? (1 - step(0, 0.05, groove(x, y))) * 0.03 * step(0.88, 0.78, r) : 0); };
    const rim = (x, y, z) => len((rr(x, y) - 1.0) * 0.62, z + 0.17) - 0.082;
    const spots = [[0, 2.09, 0.2, 0.13], [0.27, 2.02, 0.08, 0.1], [-0.27, 2.02, 0.08, 0.1], [0.05, 2.1, -0.12, 0.1], [0.47, 1.86, -0.12, 0.12], [-0.47, 1.86, -0.12, 0.12], [0.24, 1.94, -0.35, 0.13], [-0.24, 1.94, -0.35, 0.13], [0.62, 1.62, -0.24, 0.1], [-0.62, 1.62, -0.24, 0.1], [0, 1.7, -0.58, 0.14], [0.4, 1.6, -0.5, 0.11], [-0.4, 1.6, -0.5, 0.11]];
    const bf = b[0].f;
    return {
      meshes: [
        { name: "body", parts: b, layers: [belly([0.36, 0.42, 0.32], 0.55), (x, y, z) => Math.max(Math.abs(((y - 0.18) / 0.15) % 1 - 0.5) < 0.42 ? 0.05 : -0.012, belly([0.34, 0.4, 0.32], 0.55)(x, y, z)), X((x, y, z) => Math.min(...[[0.62, 0.05, 0.05], [0.75, -0.06, 0.045], [0.84, 0.05, 0.04]].map(([a, c, r]) => len(x - a, z - c, y < 0.68 ? 0.2 : 0) - r)))], tris: 4600 },
        { name: "head", parts: [dome([0.71, 0.58, 0.58], 1.52, 0.03), { f: el([0, 1.36, 0.24], [0.5, 0.3, 0.4]), bone: "head", k: 0.2 }], layers: [(x, y, z) => el([0, 1.2, 0.42], [0.55, 0.3, 0.6])(x, y, z), (x, y, z) => Math.min(...spots.map(([a, c, e, r]) => len(x - a, y - c, z - e) - r))], tris: 3400 },
        { name: "shell", mat: "shell", parts: [{ f: shell, bone: "shell", k: 0 }, { f: rim, bone: "shell", k: 0.02 }], layers: [(x, y, z) => Math.max(rim(x, y, z) - 0.01, 0.86 - rr(x, y)), (x, y) => (rr(x, y) < 0.86 ? groove(x, y) - 0.024 : 0.12), (x, y) => (rr(x, y) < 0.86 ? 0.105 - groove(x, y) : 0.12)], tris: 4600 },
        { name: "belt", mat: "canvas", parts: [{ f: (x, y, z) => smax(bf(x, y, z) - 0.035, Math.abs(y - 0.4) - 0.07, 0.03), bones: torso, k: 0 }, { f: el([-0.27, 0.37, 0.33], [0.13, 0.135, 0.1]), bone: "hips", k: 0.02 }, { f: el([-0.46, 0.38, 0.05], [0.09, 0.12, 0.12]), bone: "hips", k: 0.02 }], layers: [(x, y, z) => (Math.min(len(x + 0.27, z - 0.33) - 0.16, len(x + 0.47, z - 0.05) - 0.15) < 0 ? Math.abs(y - 0.425) - 0.012 : 0.1), (x, y, z) => len(x + 0.28, y - 0.4, z - 0.45) - 0.032], tris: 2200 },
      ],
      face: { y: 1.5, x: 0.3, w: 0.114, h: 0.157, mouthY: 1.3, mouthW: 0.12, cheek: [0.47, 1.335], brow: 0.23, nostrils: 1.41 },
    };
  },
  kai(j) {
    const T = ["tail1", "tail2", "tail3", "tail4", "tail5"].map((n) => j[n]);
    const e = [j.ear1l, j.ear2l, j.ear3l];
    const inner = (x, y) => cone([e[0][0] + 0.03, e[0][1] + 0.13, 0], [e[2][0] - 0.03, e[2][1] - 0.16, 0], 0.2, 0.04)(x, y, 0);
    const along = (x, y, z) => { const a = T[2], c = T[4], d = c.map((v, i) => v - a[i]), l = len(...d); return ((x - a[0]) * d[0] + (y - a[1]) * d[1] + (z - a[2]) * d[2]) / l / l; };
    return {
      meshes: [
        { name: "body", parts: [base([0.42, 0.48, 0.36], 0.59), ...limbs(j), { f: cone(T[0], T[1], 0.1, 0.23), bone: "tail1", k: 0.08 }, { f: cone(T[1], T[2], 0.23, 0.33), bone: "tail2", k: 0.1 }, { f: cone(T[2], T[3], 0.33, 0.28), bone: "tail3", k: 0.1 }, { f: cone(T[3], T[4], 0.28, 0.04), bone: "tail4", k: 0.1 }],
          layers: [belly([0.3, 0.36, 0.3], 0.56), X((x, y, z) => Math.min(len(x - j.handl[0] - 0.05, y - j.handl[1], z - 0.05) - 0.175, len(Math.max(0, x - 0.4), Math.max(0, -z - 0.22)) + y - 0.19)), (x, y, z) => (z > -0.3 ? 0.2 : (0.5 - along(x, y, z)) * 0.75 + Math.sin(Math.atan2(x - 1.05, z + 0.55) * 6) * 0.03)], tris: 6200 },
        { name: "head", parts: [dome([0.75, 0.59, 0.58]), ...both((s) => ({ f: cone([s * 0.48, 1.36, 0.08], [s * 0.76, 1.27, 0.02], 0.27, 0.1), bone: "head", k: 0.2 })), { f: el([0, 1.34, 0.5], [0.23, 0.155, 0.2]), bone: "head", k: 0.12 },
          { f: cone([0.02, 2.02, 0.2], [-0.05, 2.18, 0.3], 0.09, 0.02), bone: "head", k: 0.06 }, { f: cone([-0.1, 2.02, 0.14], [-0.21, 2.13, 0.2], 0.08, 0.02), bone: "head", k: 0.05 },
          ...both((s, d) => [{ f: cone(j["ear1" + d], j["ear2" + d], 0.29, 0.31, 0.42), bone: "ear1" + d, k: 0.07 }, { f: cone(j["ear2" + d], j["ear3" + d], 0.3, 0.05, 0.42), bone: "ear2" + d, k: 0.03 }]).flat(),
          ...both((s, d) => ({ f: cone([s * (e[0][0] + 0.03), e[0][1] + 0.16, 0.2], [s * (e[2][0] - 0.04), e[2][1] - 0.22, 0.15], 0.17, 0.03), bone: "ear1" + d, k: 0.05, cut: true }))],
          layers: [X((x, y, z) => smin(el([0, 1.26, 0.55], [0.36, 0.22, 0.5])(x, y, z), el([0.52, 1.18, 0.1], [0.5, 0.22, 0.7])(x, y, z), 0.12)), X(front(inner, e[0][2] + 0.03)), X((x, y) => (y > 2.2 ? e[2][1] - 0.2 - y : 0.2))], tris: 5400 },
        { name: "scarf", mat: "cloth", parts: [{ f: neck(0.3, 0.93), bone: "chest", k: 0 }, { f: cone([0, 0.84, 0.36], [0, 0.66, 0.39], 0.15, 0.03, 0.4), bone: "chest", k: 0.04 }], layers: [], tris: 1000, cell: 0.03 },
      ],
      face: { y: 1.47, x: 0.3, w: 0.112, h: 0.162, mouthY: 1.3, mouthW: 0.1, omega: true, cheek: [0.5, 1.31], brow: 0.23, nose: { y: 1.42, r: [0.07, 0.05, 0.045] } },
    };
  },
  olu(j) {
    const c = 0.6, ant = field([{ f: cone(j.ant1l, j.ant2l, 0.05, 0.034), k: 0 }, { f: cone(j.ant2l, j.ant3l, 0.034, 0.05), k: 0 }, { f: el(j.ant3l, [0.1, 0.1, 0.1]), k: 0 }]);
    const tuft = Array.from({ length: 11 }, (_, i) => { const a = (i / 11) * 4 * Q; return { f: el([Math.sin(a) * 0.4, 0.95, Math.cos(a) * 0.36], [0.155, 0.14, 0.155]), k: 0.04 }; }), ruff = field(tuft);
    return {
      meshes: [
        { name: "body", parts: [{ f: el([0, c, -0.02], [0.53, 0.5, 0.47]), bones: torso, k: 0 }, { f: cone([0, 0.42, -0.4], [0, 0.3, -0.66], 0.12, 0.012), bone: "hips", k: 0.06 }, { f: ruff, bone: "chest", k: 0.02 },
          ...limbs(j, { arm: 0.066, wrist: 0.062, hand: [0.128, 0.122, 0.128], leg: 0.07, foot: [0.15, 0.125, 0.2], k: 0.03 })],
          layers: [(x, y, z) => { const t = y - c + z * 0.12; return len(x, z) > 0.56 || y < 0.12 ? 0.2 : Math.min(Math.abs(t - 0.04) - 0.085, Math.abs(t + 0.29) - 0.08); }, X((x, y, z) => Math.min(0.56 - x, y - 0.13, len(x, y - 0.28, z + 0.66) - 0.13)), (x, y, z) => ruff(x, y, z) - 0.012], tris: 6400 },
        { name: "head", parts: [dome([0.67, 0.565, 0.56], 1.5), ...both((s, d) => [{ f: cone(j["ant1" + d], j["ant2" + d], 0.038, 0.032), bone: "ant1" + d, k: 0.04 }, { f: cone(j["ant2" + d], j["ant3" + d], 0.032, 0.03), bone: "ant2" + d, k: 0.01 }, { f: el(j["ant3" + d], [0.1, 0.1, 0.1]), bone: "ant2" + d, k: 0.04 }]).flat()],
          layers: [X((x, y, z) => smin(el([0.24, 1.5, 0.5], [0.34, 0.33, 0.5])(x, y, z), el([0, 1.3, 0.5], [0.4, 0.24, 0.5])(x, y, z), 0.1)), (x, y, z) => Math.min(z + 0.12 - (y - 1.5) * 0.3, ant(Math.abs(x), y, z) - 0.02)], tris: 3800 },
      ],
      face: { y: 1.5, x: 0.265, w: 0.119, h: 0.166, mouthY: 1.29, mouthW: 0.1, cheek: [0.43, 1.33], brow: 0.24 },
    };
  },
  mara(j) {
    const a = j.ear1l, m = j.ear2l, e = j.ear3l, b = base([0.43, 0.48, 0.37], 0.59);
    return {
      meshes: [
        { name: "body", parts: [b, ...limbs(j, { foot: [0.165, 0.125, 0.27] }), { f: el([0, 0.36, -0.42], [0.18, 0.18, 0.16]), bone: "tail1", k: 0.02 }], layers: [(x, y, z) => len(x, y - 0.36, z + 0.42) - 0.19], tris: 4200 },
        { name: "head", parts: [dome([0.71, 0.59, 0.57]), ...both((s) => ({ f: el([s * 0.32, 1.32, 0.12], [0.36, 0.26, 0.34]), bone: "head", k: 0.16 })), ...both((s) => ({ f: el([s * 0.1, 1.33, 0.53], [0.15, 0.11, 0.1]), bone: "head", k: 0.07 })), ...both((s, d) => [{ f: cone(j["ear1" + d], j["ear2" + d], 0.155, 0.185, 0.55), bone: "ear1" + d, k: 0.1 }, { f: cone(j["ear2" + d], j["ear3" + d], 0.185, 0.14, 0.55), bone: "ear2" + d, k: 0.03 }]).flat()],
          layers: [X((x, y, z) => smin(el([0.12, 1.28, 0.6], [0.26, 0.19, 0.3])(x, y, z), el([0, 1.75, 0.5], [0.08, 0.42, 0.5])(x, y, z), 0.08)), X(front((x, y) => Math.min(cone([a[0], a[1] + 0.05, 0], [m[0], m[1], 0], 0.075, 0.105)(x, y, 0), cone([m[0], m[1], 0], [e[0], e[1], 0], 0.105, 0.07)(x, y, 0)), a[2] + 0.02))], tris: 4400 },
        dungarees(b.f, j),
      ],
      face: { y: 1.48, x: 0.29, w: 0.109, h: 0.157, mouthY: 1.3, mouthW: 0.085, omega: true, cheek: [0.48, 1.31], brow: 0.23, nose: { y: 1.4, r: [0.05, 0.035, 0.035], mat: "pinknose" } },
    };
  },
  ivo(j) {
    const b = base([0.49, 0.5, 0.42], 0.6);
    return {
      meshes: [
        { name: "body", parts: [b, ...limbs(j, { arm: 0.13, wrist: 0.13, hand: [0.15, 0.145, 0.15], leg: 0.16, foot: [0.195, 0.15, 0.225], thumb: false }), { f: cone(j.tail1, j.tail2, 0.04, 0.03), bone: "tail1", k: 0.05 }, { f: el(j.tail2, [0.06, 0.09, 0.06]), bone: "tail1", k: 0.02 }],
          layers: [X((x, y, z) => Math.min(...[-0.095, 0, 0.095].map((o) => len(x - j.footl[0] - o, (y - 0.06) * 0.9, z - 0.27 + Math.abs(o) * 0.4) - 0.045)))], tris: 4000 },
        { name: "head", parts: [dome([0.68, 0.59, 0.57]), { f: el([0, 1.32, 0.14], [0.52, 0.32, 0.42]), bone: "head", k: 0.18 }, ...both((s, d) => ({ f: el([s * 1.0, 1.55, -0.08], [0.46, 0.5, 0.075], [0, s * 0.3, s * 0.12]), bone: "ear1" + d, k: 0.08 })), { f: cone(j.trunk1, j.trunk2, 0.17, 0.13), bone: "trunk1", k: 0.12 }, { f: cone(j.trunk2, j.trunk3, 0.13, 0.108), bone: "trunk2", k: 0.03 }, { f: cone(j.trunk3, j.trunk4, 0.108, 0.105), bone: "trunk3", k: 0.03 }],
          layers: [X((x, y, z) => Math.max(el([1.02, 1.54, 0], [0.34, 0.38, 0.4])(x, y, 0), -0.04 - z - (x - 0.9) * 0.3, 0.6 - x)), (x, y, z) => len(x - j.trunk4[0], y - j.trunk4[1], z - j.trunk4[2]) - 0.115 + (z < j.trunk4[2] + 0.02 ? 0.1 : 0)], tris: 5400 },
        { name: "vest", mat: "cloth", parts: [{ f: (x, y, z) => smax(smax(b.f(x, y, z) - 0.038, Math.abs(y - 0.66) - 0.31, 0.06), 0.1 + Math.max(0, 0.5 - y) * 0.5 + Math.max(0, y - 0.74) * 0.6 - (z < 0 ? 1 : Math.abs(x)), 0.09), bones: torso, k: 0 }], layers: [(_x, y) => Math.abs(y - 0.41) - 0.022], tris: 2600 },
      ],
      face: { y: 1.58, x: 0.33, w: 0.105, h: 0.148, mouthY: 1.2, mouthX: 0.24, mouthW: 0.075, cheek: [0.49, 1.38], brow: 0.22 },
    };
  },
  tessa(j) {
    const b = base([0.44, 0.48, 0.38], 0.59);
    const cap = (x, y, z) => z - 0.24 + Math.max(0, 1.5 - y) * 0.55 - Math.max(0, y - 1.78) * 1.3 + Math.abs(Math.sin(Math.atan2(x, y - 1.45) * 4.5)) * 0.07;
    return {
      meshes: [
        { name: "body", parts: [b, ...limbs(j, { foot: [0.16, 0.12, 0.21] }), { f: el([0, 0.62, -0.18], [0.44, 0.5, 0.32]), bones: torso, k: 0.05 }], layers: [(x, y, z) => (Math.abs(x) > 0.5 || y < 0.16 ? 0.2 : z + 0.08), belly([0.31, 0.34, 0.3], 0.52)], tris: 3600 },
        { name: "head", parts: [dome([0.7, 0.58, 0.56], 1.49), { f: cone([0, 1.36, 0.4], [0, 1.41, 0.76], 0.2, 0.06), bone: "head", k: 0.14 }, ...both((s, d) => ({ f: el([s * 0.52, 1.93, 0.14], [0.16, 0.16, 0.075]), bone: "ear1" + d, k: 0.04 }))], layers: [(x, y, z) => (len(Math.abs(x) - 0.52, y - 1.93, z - 0.16) < 0.19 ? 0.1 : cap(x, y, z)), X(front((x, y) => len(x - 0.52, y - 1.93) - 0.095, 0.15))], tris: 3400 },
      ],
      spikes: { head: { f: el([0, 1.49, 0], [0.7, 0.58, 0.56]), c: [0, 1.49, 0], test: (x, y, z) => cap(x, y, z) < -0.05 && len(Math.abs(x) - 0.52, y - 1.93, z - 0.1) > 0.17, n: 92, l: 0.32, r: 0.112, bone: "head" }, back: { c: [0, 0.64, -0.05], f: el([0, 0.62, -0.18], [0.44, 0.5, 0.32]), test: (_x, y, z) => z < -0.16 && y > 0.25, n: 42, l: 0.24, r: 0.1, bone: "chest" } },
      face: { y: 1.47, x: 0.29, w: 0.105, h: 0.150, mouthY: 1.2, mouthW: 0.085, cheek: [0.46, 1.31], brow: 0.22, nose: { y: 1.42, r: [0.075, 0.065, 0.06] } },
    };
  },
  ben(j) {
    const b = base([0.5, 0.5, 0.43], 0.6);
    return {
      meshes: [
        { name: "body", parts: [b, ...limbs(j, { arm: 0.13, wrist: 0.125, hand: [0.155, 0.15, 0.155], leg: 0.15, foot: [0.19, 0.14, 0.24] }), { f: el([0, 0.36, -0.44], [0.13, 0.13, 0.12]), bone: "tail1", k: 0.02 }], layers: [], tris: 4000 },
        { name: "head", parts: [dome([0.77, 0.6, 0.58]), { f: el([0, 1.33, 0.46], [0.29, 0.21, 0.23]), bone: "head", k: 0.06 }, ...both((s, d) => ({ f: el([s * 0.56, 1.99, -0.02], [0.24, 0.24, 0.12]), bone: "ear1" + d, k: 0.05 }))], layers: [(x, y, z) => el([0, 1.32, 0.52], [0.305, 0.22, 0.24])(x, y, z), X(front((x, y) => len(x - 0.56, y - 1.99) - 0.14, 0.02))], tris: 3800 },
        dungarees(b.f, j),
      ],
      face: { y: 1.53, x: 0.31, w: 0.103, h: 0.144, mouthY: 1.29, mouthW: 0.1, omega: true, cheek: [0.53, 1.37], brow: 0.22, nose: { y: 1.43, r: [0.095, 0.066, 0.05] } },
    };
  },
  neri(j) {
    const hat = (x, y, z) => 1.8 - y + z * 0.2, D = [0.68, 0.59, 0.57];
    return {
      meshes: [
        { name: "body", parts: [base([0.48, 0.52, 0.42], 0.58), ...limbs(j, { arm: 0.1, wrist: 0.1, hand: [0.19, 0.075, 0.16], leg: 0.12, foot: [0.2, 0.1, 0.27], thumb: false }), { f: cone([0, 0.24, -0.36], [0, 0.14, -0.58], 0.12, 0.03), bone: "hips", k: 0.08 }], layers: [belly([0.38, 0.46, 0.34], 0.54), X((x, y, z) => (z < -0.2 || x > 0.45 ? 0.2 : y - 0.17))], tris: 4000 },
        { name: "head", parts: [dome(D), { f: el([0, 1.37, 0.6], [0.13, 0.075, 0.16]), bone: "head", k: 0.02 }], layers: [X((x, y, z) => smin(el([0.25, 1.47, 0.5], [0.33, 0.31, 0.5])(x, y, z), el([0, 1.24, 0.5], [0.44, 0.22, 0.5])(x, y, z), 0.05) + (z < 0.0 ? 0.3 : 0)), (x, y, z) => el([0, 1.37, 0.62], [0.142, 0.085, 0.17])(x, y, z)], tris: 3400 },
        { name: "hat", mat: "knit", parts: [{ f: (x, y, z) => smax(el([0, 1.54, -0.02], [0.715, 0.66, 0.61])(x, y, z) - Math.abs(Math.sin(Math.atan2(x, z) * 13)) * 0.014, hat(x, y, z), 0.05), bone: "head", k: 0 }, { f: (x, y, z) => { const h = Math.abs(hat(x, y, z)) - 0.06; return len(Math.max(0, h), (len(x / 0.635, z / 0.535) - 1) * 0.55) - 0.062; }, bone: "head", k: 0 }, { f: (x, y, z) => len(x, y - 2.3, z + 0.06) - 0.17 + noise(x, y, z) * 0.035, bone: "head", k: 0.01 }], layers: [(x, y, z) => Math.min(Math.abs(hat(x, y, z)) - 0.13, len(x, y - 2.3, z + 0.06) - 0.2)], tris: 3600, cell: 0.03 },
      ],
      face: { y: 1.5, x: 0.27, w: 0.105, h: 0.150, mouthY: 1.21, mouthW: 0.07, cheek: [0.45, 1.33], brow: 0.20 },
    };
  },
  sol(j) {
    const petals = (n, o, R, z, r, L) => Array.from({ length: n }, (_, i) => { const a = (i / n) * 4 * Q + o, s = Math.sin(a), c = Math.cos(a); return { f: cone([s * R, 1.5 + c * R * 0.88, z], [s * (R + L), 1.5 + c * (R + L) * 0.9, z - 0.06], r, r * 0.62, 0.75), bone: "mane", k: 0.05 }; });
    return {
      meshes: [
        { name: "body", parts: [base([0.42, 0.47, 0.36], 0.58), ...limbs(j), ...[1, 2, 3].map((i) => ({ f: cone(j["tail" + i], j["tail" + (i + 1)], 0.055, 0.05), bone: "tail" + i, k: 0.05 })), { f: cone(j.tail4, j.tail5, 0.15, 0.03), bone: "tail3", k: 0.03 }], layers: [belly([0.29, 0.34, 0.3], 0.54), (x, y, z) => len(x - j.tail4[0], y - j.tail4[1] - 0.05, z - j.tail4[2]) - 0.21 + (z > j.tail4[2] + 0.2 ? 0.2 : 0)], tris: 4400 },
        { name: "head", parts: [dome([0.61, 0.54, 0.53], 1.48, 0.07), ...both((s) => ({ f: el([s * 0.1, 1.31, 0.53], [0.15, 0.115, 0.12]), bone: "head", k: 0.06 })), ...both((s, d) => ({ f: el([s * 0.47, 1.93, 0.16], [0.17, 0.17, 0.09]), bone: "ear1" + d, k: 0.04 }))], layers: [X((x, y, z) => el([0.09, 1.27, 0.6], [0.23, 0.17, 0.3])(x, y, z)), X(front((x, y) => len(x - 0.47, y - 1.93) - 0.1, 0.2))], tris: 3600 },
        { name: "mane", parts: [{ f: el([0, 1.5, -0.14], [0.66, 0.6, 0.44]), bone: "mane", k: 0 }, ...petals(11, 0, 0.56, 0.0, 0.235, 0.24), ...petals(9, 0.35, 0.46, -0.28, 0.24, 0.24)], layers: [(x, y) => 0.83 - len(x, (y - 1.5) * 1.1)], tris: 4800, cell: 0.032 },
        { name: "scarf", mat: "cloth", parts: [{ f: neck(0.31, 0.92), bone: "chest", k: 0 }, { f: cone([0, 0.83, 0.36], [0, 0.64, 0.38], 0.16, 0.03, 0.4), bone: "chest", k: 0.04 }], layers: [], tris: 1000, cell: 0.03 },
      ],
      face: { y: 1.48, x: 0.245, w: 0.103, h: 0.148, mouthY: 1.29, mouthW: 0.085, omega: true, cheek: [0.41, 1.32], brow: 0.22, nose: { y: 1.385, r: [0.065, 0.045, 0.04], mat: "brownnose" } },
    };
  },
};

// bib overalls hugging a torso: trousers, bib, straps, pocket, two buttons
function dungarees(b, j) {
  const legs = field(both((_s, d) => ({ f: cone(j["leg" + d], [j["foot" + d][0], 0.2, 0], 0.13, 0.13), k: 0.02 })));
  const f = (x, y, z) => { const ax = Math.abs(x), bib = Math.max(ax - 0.24, y - 0.83, -z), strap = Math.max(Math.abs(ax - 0.21) - 0.058, y - 1.2); return smin(smax(b(x, y, z) - 0.034, Math.min(y - 0.55, bib, strap), 0.03), smax(legs(x, y, z) - 0.04, Math.max(y - 0.5, 0.215 - y), 0.03), 0.05); };
  const bones = (x, y, z) => { const t = step(0.36, 0.24, y), l = x > 0 ? "legl" : "legr"; return [...torso(x, y, z).map(([n, w]) => [n, w * (1 - t)]), [l, t]].filter((w) => w[1] > 0.001); };
  return { name: "overalls", mat: "cloth", parts: [{ f, bones, k: 0 }], layers: [(x, y, z) => (z > 0.2 ? Math.max(Math.abs(x) - 0.14, Math.abs(y - 0.56 - x * x) - 0.09) : 0.1), X((x, y, z) => (z > 0 ? len(x - 0.21, y - 0.79) - 0.042 : 0.1))], tris: 4400 };
}

/** Extra joints: [name, parent, position]. The last joint of a chain only marks its tip. */
export function extras(id) {
  const out = [];
  const chain = (names, parent, pts) => names.forEach((n, i) => out.push([n, i ? names[i - 1] : parent, pts[i]]));
  const pair = (names, parent, pts) => { for (const [s, d] of [[1, "l"], [-1, "r"]]) chain(names.map((n) => n + d), parent, pts.map(([x, y, z]) => [x * s, y, z])); };
  const perk = (x, y, z, h = 0.2) => pair(["ear1", "ear2"], "head", [[x, y, z], [x * 1.15, y + h, z]]);
  if (id === "pai") { chain(["shell"], "chest", [[0, 0.68, -0.14]]); chain(["watch"], "hips", [[0.25, 0.42, 0.42]]); }
  if (id === "kai") {
    pair(["ear1", "ear2", "ear3"], "head", [[0.46, 1.95, -0.02], [0.61, 2.29, -0.03], [0.82, 2.84, -0.05]]);
    chain(["tail1", "tail2", "tail3", "tail4", "tail5"], "hips", [[0, 0.38, -0.26], [0.42, 0.36, -0.48], [0.88, 0.56, -0.56], [1.1, 0.96, -0.54], [1.04, 1.5, -0.46]]);
  }
  if (id === "olu") { pair(["ant1", "ant2", "ant3"], "head", [[0.2, 2.03, 0.1], [0.28, 2.33, 0.16], [0.47, 2.5, 0.3]]); pair(["wing1"], "chest", [[0.16, 0.86, -0.42]]); pair(["wing2"], "chest", [[0.16, 0.68, -0.44]]); }
  if (id === "mara") { pair(["ear1", "ear2", "ear3"], "head", [[0.24, 2.0, -0.03], [0.32, 2.42, -0.05], [0.42, 2.92, -0.03]]); chain(["tail1", "tail2"], "hips", [[0, 0.36, -0.3], [0, 0.36, -0.55]]); }
  if (id === "ivo") { pair(["ear1", "ear2"], "head", [[0.6, 1.58, -0.03], [1.35, 1.6, -0.2]]); chain(["trunk1", "trunk2", "trunk3", "trunk4"], "head", [[0, 1.4, 0.5], [0, 1.24, 0.78], [0, 1.03, 0.9], [0, 0.94, 1.09]]); chain(["tail1", "tail2"], "hips", [[0, 0.44, -0.38], [0, 0.18, -0.6]]); }
  if (id === "tessa") { perk(0.5, 1.84, 0.12); }
  if (id === "ben") { perk(0.5, 1.85, 0); chain(["tail1", "tail2"], "hips", [[0, 0.36, -0.36], [0, 0.36, -0.5]]); }
  if (id === "sol") { perk(0.42, 1.84, 0.14); chain(["mane"], "head", [[0, 1.5, 0]]); chain(["tail1", "tail2", "tail3", "tail4", "tail5"], "hips", [[0, 0.36, -0.28], [0.22, 0.32, -0.56], [0.55, 0.46, -0.7], [0.72, 0.78, -0.66], [0.72, 1.12, -0.58]]); }
  return out;
}
