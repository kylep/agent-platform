// Hard-surface bits built from primitives. Material names index ../palette.ts.
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

const Q = Math.PI / 2;
const at = (g, p = [0, 0, 0], r = [0, 0, 0], s = [1, 1, 1]) => g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(...p), new THREE.Quaternion().setFromEuler(new THREE.Euler(...r)), new THREE.Vector3(...s)));
const cyl = (a, b, h, n = 24) => new THREE.CylinderGeometry(a, b, h, n);
const pill = (r, h, n = 14) => new THREE.CapsuleGeometry(r, h, 5, n);
const ball = (n = 20) => new THREE.SphereGeometry(1, n, Math.round(n * 0.7));
const tor = (R, r, a = Q * 4, n = 28) => new THREE.TorusGeometry(R, r, 8, n, a);
const box = (w, h, d, r = 0) => (r ? new RoundedBoxGeometry(w, h, d, 2, r) : new THREE.BoxGeometry(w, h, d));
export const merge = (l) => mergeGeometries(l.map((g) => { const o = g.index ? g.toNonIndexed() : g; for (const k of Object.keys(o.attributes)) if (k !== "position" && k !== "normal") o.deleteAttribute(k); return o; }));

/** [{ node, bone, at, rot, scale, prims: [[material, geometry]] }] in authoring space */
export function props(id, j) {
  if (id === "pai") return [
    { node: "watch", bone: "watch", at: j.watch, rot: [0.18, 0.5, 0.1], prims: [
      ["brass", merge([at(cyl(0.135, 0.135, 0.055, 32), [0, -0.12, 0.02], [Q, 0, 0]), at(tor(0.135, 0.022), [0, -0.12, 0.045]), at(cyl(0.028, 0.028, 0.06), [0, 0.035, 0.02]), at(tor(0.036, 0.012), [0, 0.08, 0.02])])],
      ["dial", at(cyl(0.118, 0.118, 0.012, 32), [0, -0.12, 0.05], [Q, 0, 0])],
      ["ink", merge([at(pill(0.0095, 0.066, 6), [0, -0.085, 0.06]), at(pill(0.0095, 0.04, 6), [0.025, -0.12, 0.06], [0, 0, Q])])]] },
    { node: "chain", bone: "hips", at: [0.15, 0.42, 0.43], rot: [0.15, 0.3, 0], prims: [["brass", at(tor(0.11, 0.014, Q * 2), [0, 0.02, 0.0], [0, 0, Q * 2])]] },
  ];
  if (id === "kai") {
    // folding wooden ruler, half open, worn across the back like a quiver
    const seg = [], tick = [], pin = []; let x = 0, y = 0; const L = 0.42;
    [2.05, 1.05, 2.05, 1.05].forEach((a, i) => {
      const dx = Math.cos(a) * L, dy = Math.sin(a) * L, z = (i % 2) * 0.03;
      seg.push(at(box(L + 0.06, 0.1, 0.028, 0.012), [x + dx / 2, y + dy / 2, z], [0, 0, a]));
      for (let t = 1; t < 7; t++) { const h = t % 2 ? 0.032 : 0.056; tick.push(at(box(0.012, h, 0.032), [x + (dx * t) / 7 - Math.sin(a) * (0.048 - h / 2), y + (dy * t) / 7 + Math.cos(a) * (0.048 - h / 2), z], [0, 0, a])); }
      x += dx; y += dy; if (i < 3) pin.push(at(cyl(0.03, 0.03, 0.075, 16), [x, y, 0.015], [Q, 0, 0]));
    });
    return [{ node: "ruler", bone: "chest", at: [-0.13, 0.3, -0.36], rot: [0.05, 0.12, 0.5], prims: [["wood", merge(seg)], ["ink", merge(tick)], ["brass", merge(pin)]] }];
  }
  if (id === "olu") return [
    { node: "spyglass", bone: "chest", at: [0.36, 0.42, 0.42], rot: [0.35, 0, -0.75], scale: 1.45, prims: spyglass() },
    { node: "strap", bone: "chest", at: [0, 0.6, -0.02], rot: [0.06, 0, 0.8], prims: [["leather", at(tor(0.532, 0.03, Q * 4, 56), [0, 0, 0], [Q, 0, 0], [1, 0.965, 0.92])]] },
    { node: "chalk", bone: "head", at: [-0.42, 2.0, 0.24], rot: [0.5, 0.2, 1.0], prims: [["chalk", merge([at(cyl(0.05, 0.05, 0.34, 18)), at(cyl(0.032, 0.05, 0.04, 18), [0, 0.19, 0])])]] },
  ];
  if (id === "ivo") return [{ node: "bow", bone: "chest", at: [0, 0.86, 0.37], rot: [-0.3, 0, 0], prims: [["bow", merge([at(ball(), [0, 0, 0.03], [0, 0, 0], [0.06, 0.066, 0.055]), ...[1, -1].map((s) => at(new THREE.SphereGeometry(1, 18, 12), [s * 0.125, 0, 0], [0, 0, s * 0.12], [0.105, 0.085, 0.045]))])]] }];
  if (id === "tessa") {
    const petals = Array.from({ length: 6 }, (_, i) => { const a = (i / 6) * Q * 4; return at(ball(14), [Math.cos(a) * 0.088, Math.sin(a) * 0.088, 0], [0, 0, a], [0.075, 0.056, 0.026]); });
    return [{ node: "flower", bone: "head", at: [-0.3, 1.97, 0.4], rot: [-0.55, -0.3, 0.2], scale: 1.75, prims: [["petal", merge(petals)], ["pollen", at(ball(14), [0, 0, 0.014], [0, 0, 0], [0.05, 0.05, 0.034])], ["leaf", at(ball(14), [0.13, -0.09, -0.02], [0, 0, -0.6], [0.11, 0.052, 0.016])]] }];
  }
  return [];
}
function spyglass() {
  return [["brass", merge([at(cyl(0.075, 0.075, 0.18), [0, 0, 0]), at(cyl(0.056, 0.056, 0.17), [0, 0.16, 0]), at(tor(0.075, 0.016), [0, -0.09, 0], [Q, 0, 0]), at(tor(0.073, 0.016), [0, 0.09, 0], [Q, 0, 0]), at(tor(0.056, 0.014), [0, 0.245, 0], [Q, 0, 0])])], ["leather", at(cyl(0.081, 0.081, 0.1))], ["lens", merge([at(ball(), [0, -0.09, 0], [0, 0, 0], [0.066, 0.02, 0.066]), at(ball(), [0, 0.245, 0], [0, 0, 0], [0.048, 0.014, 0.048])])]];
}

/** Things held in the paws. Tools: grip at the origin, shaft up +y, working face +z. Items: centred, resting on the arms. */
export function kit() {
  const shaft = (r, h) => at(pill(r, h), [0, h * 0.28, 0]);
  const blade = new THREE.ExtrudeGeometry(new THREE.Shape([[-0.15, 0.2], [0.15, 0.2], [0.16, -0.02], [0.09, -0.17], [0, -0.23], [-0.09, -0.17], [-0.16, -0.02]].map((p) => new THREE.Vector2(...p))), { depth: 0.025, bevelSize: 0.022, bevelThickness: 0.02, bevelSegments: 3 });
  const wedge = new THREE.ExtrudeGeometry(new THREE.Shape([[0, 0.085], [0.13, 0.1], [0.28, 0.2], [0.31, 0], [0.28, -0.2], [0.13, -0.1], [0, -0.085]].map((p) => new THREE.Vector2(...p))), { depth: 0.05, bevelSize: 0.022, bevelThickness: 0.025, bevelSegments: 3 });
  const log = (x, y, r, l, tilt = 0) => [at(cyl(r, r, l, 20), [x, y, 0], [Q, 0, Q + tilt]), ...[1, -1].map((s) => [x + s * (l / 2 + 0.001), y, r, tilt])];
  const L = [log(0, -0.09, 0.115, 0.78), log(0, -0.09, 0.115, 0.7), log(0, 0.09, 0.11, 0.74)];
  const zs = [0.12, -0.12, 0];
  const logs = merge(L.map((l, i) => l[0].translate(0, 0, zs[i]))), ends = merge(L.flatMap((l, i) => l.slice(1).map(([x, y, r]) => at(cyl(r * 0.86, r * 0.86, 0.02, 18), [x, y, zs[i]], [0, 0, Q]))));
  const rock = (p, s, k) => { const g = new THREE.IcosahedronGeometry(1, 3), a = g.attributes.position; for (let i = 0; i < a.count; i++) { const v = new THREE.Vector3().fromBufferAttribute(a, i), q = 0.86 + 0.09 * Math.sin(v.x * 4 + k) * Math.cos(v.y * 3.4 + k) + 0.07 * Math.sin(v.z * 5 + k * 2); a.setXYZ(i, v.x * q, v.y * q, v.z * q); } g.computeVertexNormals(); return at(g, p, [k, k * 2, 0], s); };
  const stem = (x, h, lean) => at(cyl(0.012, 0.014, h, 8), [x + lean * h * 0.5, h / 2, 0], [0, 0, -lean]);
  const leaf = (p, r) => at(ball(14), p, r, [0.105, 0.05, 0.022]);
  const canBody = at(cyl(0.15, 0.17, 0.26, 28), [0, 0, 0]);
  return {
    tool_shovel: [["wood", merge([shaft(0.034, 0.78), at(pill(0.034, 0.14), [0, 0.64, 0], [0, 0, Q])])], ["steel", at(blade, [0, -0.36, -0.012])]],
    tool_axe: [["wood", shaft(0.036, 0.72)], ["steel", at(wedge, [0.0, 0.5, -0.025])], ["tomato", at(box(0.12, 0.2, 0.11, 0.03), [0, 0.5, 0])]],
    tool_hammer: [["wood", shaft(0.034, 0.5)], ["steel", merge([at(cyl(0.085, 0.085, 0.13, 24), [0.13, 0.4, 0], [0, 0, Q]), at(cyl(0.07, 0.085, 0.1, 24), [-0.11, 0.4, 0], [0, 0, Q])])], ["tomato", at(box(0.13, 0.13, 0.13, 0.03), [0.01, 0.4, 0])]],
    tool_can: [["teal", merge([canBody, at(cyl(0.03, 0.045, 0.34, 14), [0, 0.06, 0.27], [0.95, 0, 0]), at(tor(0.13, 0.022, Q * 2), [0, 0.13, 0], [0, Q, 0])])], ["brass", at(cyl(0.085, 0.035, 0.07, 20), [0, 0.18, 0.43], [0.95, 0, 0])]],
    tool_sprout: [["soil", at(ball(16), [0, 0, 0], [0, 0, 0], [0.11, 0.075, 0.11])], ["leaf", merge([at(cyl(0.016, 0.02, 0.18, 8), [0, 0.13, 0]), leaf([0.09, 0.24, 0], [0, 0, 0.5]), leaf([-0.09, 0.23, 0], [0, 0, -0.5])])]],
    item_wood: [["bark", logs], ["endgrain", ends]],
    item_plank: [["wood", merge([[0, 0, 0], [0.02, 0.085, 0.04], [-0.02, 0.17, 0]].map(([x, y, z], i) => at(box(0.86, 0.075, 0.3, 0.02), [x, y - 0.09, z], [0, (i - 1) * 0.07, 0])))]],
    item_stone: [["stone", merge([rock([-0.14, -0.02, 0], [0.2, 0.17, 0.18], 1), rock([0.16, -0.03, 0.03], [0.18, 0.15, 0.17], 2.3), rock([0.01, 0.14, 0], [0.17, 0.14, 0.15], 4)])]],
    item_clay: [["clay", merge([[-0.15, -0.06, 0], [0.16, -0.06, 0.02], [0, 0.085, 0]].map((p, i) => at(box(0.29, 0.13, 0.2, 0.03), p, [0, (i - 1) * 0.15, 0])))]],
    item_reed: [["straw", merge([...Array.from({ length: 11 }, (_, i) => at(pill(0.028, 0.72, 8), [0, Math.sin(i * 2.4) * 0.085, Math.cos(i * 2.4) * 0.085], [0, Math.sin(i * 5) * 0.09, Q + Math.cos(i * 3) * 0.07]))])], ["tomato", merge([-0.13, 0.13].map((x) => at(tor(0.105, 0.024), [x, 0, 0], [0, Q, 0])))]],
    item_flower: [["leaf", merge([-0.1, 0, 0.1].map((x, i) => stem(x, 0.3 + (i % 2) * 0.08, x)))], ["petal", merge([-0.14, 0, 0.14].flatMap((x, i) => Array.from({ length: 6 }, (_, k) => { const a = (k / 6) * Q * 4; return at(ball(10), [x + Math.cos(a) * 0.062, 0.33 + (i % 2) * 0.1 + Math.sin(a) * 0.062, 0.03], [0, 0, a], [0.05, 0.038, 0.02]); })))], ["pollen", merge([-0.14, 0, 0.14].map((x, i) => at(ball(10), [x, 0.33 + (i % 2) * 0.1, 0.05], [0, 0, 0], [0.036, 0.036, 0.024])))]],
    item_basket: [["straw", merge([at(cyl(0.27, 0.21, 0.24, 28), [0, 0, 0]), at(tor(0.27, 0.036), [0, 0.12, 0], [Q, 0, 0]), at(tor(0.235, 0.024), [0, -0.03, 0], [Q, 0, 0])])], ["tomato", merge([[0.09, 0.02], [-0.1, 0.06], [0, -0.11], [-0.03, 0.05]].map(([x, z], i) => at(ball(14), [x, 0.13 + (i === 3 ? 0.09 : 0), z], [0, 0, 0], [0.105, 0.1, 0.105])))]],
  };
}

/** Rounded spines over the part of a surface where test() holds. */
export function spikes({ f, c, test, n, l, r }, grad) {
  const out = [], golden = Math.PI * (3 - Math.sqrt(5)), total = n * 2.1;
  for (let i = 0; i < total; i++) {
    const y = 1 - (2 * (i + 0.5)) / total, q = Math.sqrt(1 - y * y), a = golden * i, d = [Math.cos(a) * q, y, Math.sin(a) * q];
    let t = 1.2; for (let s = 0; s < 40; s++) t -= f(c[0] + d[0] * t, c[1] + d[1] * t, c[2] + d[2] * t) * 0.8;
    const p = d.map((v, k) => c[k] + v * t); if (!test(...p)) continue;
    const g = grad(f, ...p), w = 0.85 + 0.3 * Math.abs(Math.sin(i * 12.9));
    const up = new THREE.Vector3(g[0], g[1] + 0.1, g[2] - 0.35).normalize();
    const m = new THREE.Matrix4().compose(new THREE.Vector3(...p).addScaledVector(up, l * w * 0.3), new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), up), new THREE.Vector3(1, w, 1));
    out.push(new THREE.LatheGeometry([[r, -l * 0.4], [r * 0.95, -l * 0.05], [r * 0.68, l * 0.33], [r * 0.32, l * 0.56], [r * 0.12, l * 0.63], [0.0001, l * 0.645]].map((v) => new THREE.Vector2(...v)), 6).applyMatrix4(m));
  }
  return merge(out);
}
