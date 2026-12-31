// Builds the cast GLBs. Everything is modelled here from code: no third-party art.
//   NODE_PATH=<node_modules with @gltf-transform/{core,extensions,functions}, meshoptimizer, three, esbuild> sh build.sh [id ...]
import { Document, NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { meshopt, weld } from "@gltf-transform/functions";
import { MeshoptDecoder, MeshoptEncoder } from "meshoptimizer";
import fs from "node:fs";
import path from "node:path";
import * as THREE from "three";
import { BUILD, LIFT, PARENT, extras, rest } from "./cast.mjs";
import { field, grad, skin, smin } from "./sdf.mjs";
import { kit, merge, props, spikes } from "./props.mjs";

const OUT = process.env.OUT;
await Promise.all([MeshoptEncoder.ready, MeshoptDecoder.ready]);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ "meshopt.encoder": MeshoptEncoder, "meshopt.decoder": MeshoptDecoder });
const only = process.argv.slice(2), want = (n) => !only.length || only.includes(n);
const V = (a) => new THREE.Vector3(...a);

class Glb {
  constructor() { this.doc = new Document(); this.buf = this.doc.createBuffer(); this.scene = this.doc.createScene(); this.mats = {}; this.tris = 0; }
  acc(type, arr) { return this.doc.createAccessor().setType(type).setArray(arr).setBuffer(this.buf); }
  material(n) { return (this.mats[n] ??= this.doc.createMaterial(n)); }
  mesh(name, prims) {
    const mesh = this.doc.createMesh(name);
    for (const [mat, geo] of prims) {
      const g = geo.index ? geo.toNonIndexed() : geo, p = this.doc.createPrimitive().setMaterial(this.material(mat)), a = g.attributes;
      p.setAttribute("POSITION", this.acc("VEC3", Float32Array.from(a.position.array))).setAttribute("NORMAL", this.acc("VEC3", Float32Array.from(a.normal.array)));
      if (a.color) p.setAttribute("COLOR_0", this.acc("VEC3", Float32Array.from(a.color.array)));
      mesh.addPrimitive(p); this.tris += a.position.count / 3;
    }
    return mesh;
  }
  async save(name) {
    await this.doc.transform(weld(), meshopt({ encoder: MeshoptEncoder, level: "medium", quantizePosition: 14, quantizeNormal: 10, quantizeGeneric: 10, quantizeWeight: 8, quantizeColor: 8 }));
    const b = await io.writeBinary(this.doc); fs.writeFileSync(path.join(OUT, name + ".glb"), b);
    console.log(name, Math.round(this.tris), "tris", (b.length / 1024).toFixed(0), "KB");
  }
}

if (want("kit")) { const g = new Glb(); for (const [n, prims] of Object.entries(kit())) g.scene.addChild(g.doc.createNode(n).addChild(g.doc.createNode(n + "_mesh").setMesh(g.mesh(n, prims)))); await g.save("kit"); }
for (const id of Object.keys(BUILD)) if (want(id)) await figure(id);

async function figure(id) {
  const lift = LIFT[id] ?? 0, g = new Glb(), { doc } = g, root = doc.createNode(id); g.scene.addChild(root);
  const J = rest(id), parent = { ...PARENT };
  for (const [n, p, at] of extras(id)) { parent[n] = p; J[n] = at; }
  const names = Object.keys(parent), nodes = {}, world = {};
  for (const n of names) {
    // arm joints point along the arm so the runtime can stretch them
    const m = n.match(/^arm([AB])([lr])$/), q = new THREE.Quaternion();
    if (m) { const to = J[(m[1] === "A" ? "armB" : "hand") + m[2]]; q.setFromUnitVectors(new THREE.Vector3(m[2] === "l" ? 1 : -1, 0, 0), V(to).sub(V(J[n])).normalize()); }
    world[n] = new THREE.Matrix4().compose(V(J[n]).setY(J[n][1] + lift), q, new THREE.Vector3(1, 1, 1));
    const p = parent[n] && world[parent[n]], l = p ? p.clone().invert().multiply(world[n]) : world[n], t = new THREE.Vector3(), r = new THREE.Quaternion(), s = new THREE.Vector3();
    l.decompose(t, r, s);
    nodes[n] = doc.createNode(n).setTranslation(t.toArray()).setRotation(r.toArray()); (p ? nodes[parent[n]] : root).addChild(nodes[n]);
  }
  const sk = doc.createSkin(id).setInverseBindMatrices(g.acc("MAT4", new Float32Array(names.flatMap((n) => world[n].clone().invert().elements))));
  for (const n of names) sk.addJoint(nodes[n]);

  const def = BUILD[id](J), occ = field(def.meshes.flatMap((m) => m.parts).filter((p) => !p.cut && !/^(arm|hand)/.test(p.bone ?? "")).map((p) => ({ f: p.f, k: 0 })));
  for (const m of def.meshes) {
    const f = field(m.parts), a = await skin({ parts: m.parts, f, box: bounds(f), cell: m.cell ?? 0.026, layers: m.layers, joints: names, occluder: m.mat === "shell" ? f : (x, y, z) => smin(f(x, y, z), occ(x, y, z), 0), tris: m.tris });
    for (let i = 1; i < a.POSITION.length; i += 3) a.POSITION[i] += lift;
    const prim = doc.createPrimitive().setIndices(g.acc("SCALAR", a.index)).setMaterial(g.material(m.mat ?? "fur"));
    for (const [k, t] of [["POSITION", "VEC3"], ["NORMAL", "VEC3"], ["_MASKA", "VEC4"], ["_MASKB", "VEC4"], ["JOINTS_0", "VEC4"], ["WEIGHTS_0", "VEC4"]]) prim.setAttribute(k, g.acc(t, a[k]));
    root.addChild(doc.createNode("skin_" + m.name).setMesh(doc.createMesh("skin_" + m.name).addPrimitive(prim)).setSkin(sk)); g.tris += a.index.length / 3;
  }
  const add = (name, bone, m, prims) => {
    const l = world[bone].clone().invert().multiply(new THREE.Matrix4().makeTranslation(0, lift, 0)).multiply(m), t = new THREE.Vector3(), r = new THREE.Quaternion(), s = new THREE.Vector3();
    l.decompose(t, r, s);
    // the mesh sits one node down so quantisation never touches the pivot
    nodes[bone].addChild(doc.createNode(name).addChild(doc.createNode(name + "_mesh").setMesh(g.mesh(name, prims))).setTranslation(t.toArray()).setRotation(r.toArray()).setScale(s.toArray()));
  };
  for (const p of props(id, J)) add(p.node, p.bone, place(p.at, p.rot, p.scale ?? 1), p.prims);
  for (const [k, s] of Object.entries(def.spikes ?? {})) add("spikes_" + k, s.bone, new THREE.Matrix4(), [["spike", spikes(s, grad)]]);
  face(def, add);
  await g.save(id);
}
function place(p, r = [0, 0, 0], s = 1) { return new THREE.Matrix4().compose(V(p), new THREE.Quaternion().setFromEuler(new THREE.Euler(...r)), new THREE.Vector3(s, s, s)); }
function bounds(f) {
  const s = 0.06, b = [9, 9, 9, -9, -9, -9];
  for (let z = -1.5; z < 1.5; z += s) for (let y = -0.6; y < 3.3; y += s) for (let x = -1.8; x < 1.8; x += s) if (f(x, y, z) < s) [x, y, z].forEach((v, k) => { b[k] = Math.min(b[k], v); b[k + 3] = Math.max(b[k + 3], v); });
  return b.map((v, k) => v + (k < 3 ? -0.08 : 0.08));
}

// Eyes, lids, brows, blush and mouths, all draped on the head surface
function face(def, add) {
  const F = def.face, head = field(def.meshes.find((m) => m.name === "head").parts);
  const hit = (x, y) => { let z = 1.6; for (let i = 0; i < 260; i++) { const d = head(x, y, z); if (d < 0.0005) break; z -= d * 0.7; if (z < -0.3) break; } return z; };
  const on = (x, y, o) => { const z = hit(x, y), g = grad(head, x, y, z, 0.012); return [x + g[0] * o, y + g[1] * o, z + g[2] * o]; };
  const tube = (pts, r, n = 16) => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map(V)), n, r, 6);
  const stroke = (fn, r, o = 0.004, n = 15) => { const pts = Array.from({ length: n }, (_, i) => on(...fn(i / (n - 1)), o)); return merge([tube(pts, r), ...[pts[0], pts.at(-1)].map((p) => new THREE.SphereGeometry(r, 7, 5).translate(...p))]); };
  const paint = (g, fn) => { const p = g.attributes.position, c = new Float32Array(p.count * 3); for (let i = 0; i < p.count; i++) c.set(fn(p.getX(i), p.getY(i), i), i * 3); g.setAttribute("color", new THREE.BufferAttribute(c, 3)); return g; };
  const join = (l) => { const o = new THREE.BufferGeometry(), s = l.map((g) => (g.index ? g.toNonIndexed() : g)); for (const k of ["position", "normal", "color"]) o.setAttribute(k, new THREE.BufferAttribute(Float32Array.from(s.flatMap((g) => [...g.attributes[k].array])), 3)); return o; };
  const I = new THREE.Matrix4();

  for (const [s, d] of [[1, "l"], [-1, "r"]]) {
    const ex = s * F.x, z = hit(ex, F.y), n = grad(head, ex, F.y, z, 0.03), nrm = new THREE.Vector3(n[0] * 0.8, n[1] * 0.5, Math.max(n[2], 0.5)).normalize();
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), nrm);
    const eye = (k) => new THREE.Matrix4().compose(new THREE.Vector3(ex, F.y, z).addScaledVector(nrm, -0.004), q, new THREE.Vector3(F.w * k, F.h * k, 0.058 * k));
    // vertex colour: red = warm glow low in the iris, green = catch-light
    const spot = (x, y, r, k) => { const zz = Math.sqrt(1 - x * x - y * y), h = new THREE.SphereGeometry(r, 10, 7).scale(1, 0.9, 0.3); h.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3(x, y, zz * 1.5).normalize())).translate(x, y, zz); return paint(h, () => [0, k, 0]); };
    add("eye" + d, "head", eye(1), [["eye", join([paint(new THREE.SphereGeometry(1, 26, 18), (x, y) => [Math.max(0, Math.min(1, (-y - 0.1 - x * x * 0.3) * 1.3)), 0, 0]), spot(-0.26, 0.4, 0.34, 1), spot(0.34, -0.42, 0.17, 0.85)])]]);
    add("lid" + d, "head", eye(1.13), [["lid", merge([new THREE.SphereGeometry(1, 20, 7, 0, Math.PI * 2, 0, Math.PI / 2)])], ["ink", merge([new THREE.TorusGeometry(1, 0.085, 5, 18, Math.PI).rotateX(Math.PI / 2)])]]);
    add("joy" + d, "head", I, [["ink", stroke((t) => [ex + (t - 0.5) * 2.1 * F.w, F.y - F.h * 0.1 + (Math.pow(Math.sin(t * Math.PI), 0.8) - 0.5) * F.h * 0.85], 0.023, 0.012)]]);
    const bx = ex * 1.02, by = F.y + F.brow, bp = on(bx, by, 0);
    const br = Array.from({ length: 7 }, (_, i) => { const t = i / 6 - 0.5; return on(bx + t * 0.11, by + 0.014 * (1 - 4 * t * t), 0.006).map((v, k) => v - bp[k]); });
    add("brow" + d, "head", place(bp), [["brow", merge([tube(br, 0.03, 8).scale(1, 1, 1), ...[br[0], br.at(-1)].map((p) => new THREE.SphereGeometry(0.03, 8, 6).translate(...p))])]]);
    // blush: a soft disc plus two little shine dashes
    const cx = s * F.cheek[0], cy = F.cheek[1], disc = new THREE.RingGeometry(0.0001, 1, 24, 3), p = disc.attributes.position, fade = [];
    for (let i = 0; i < p.count; i++) { fade.push(1 - Math.hypot(p.getX(i), p.getY(i))); p.setXYZ(i, ...on(cx + p.getX(i) * 0.115, cy + p.getY(i) * 0.068, 0.006)); }
    disc.computeVertexNormals(); paint(disc, (_x, _y, i) => [fade[i], 0, 0]);
    const dash = (o) => paint(stroke((t) => [cx + o + (t - 0.5) * 0.018, cy + (t - 0.5) * 0.045], 0.0085, 0.006, 4), () => [1, 1, 0]);
    add("cheek" + d, "head", I, [["blush", join([disc, dash(-0.028), dash(0.03)])]]);
  }
  if (F.nose) add("nose", "head", place([0, F.nose.y, hit(0, F.nose.y) + F.nose.r[2] * 0.15]), [[F.nose.mat ?? "nose", new THREE.SphereGeometry(1, 24, 16).scale(...F.nose.r)]]);
  if (F.nostrils) add("nose", "head", I, [["ink", merge([-0.045, 0.045].map((x) => new THREE.SphereGeometry(0.0135, 10, 8).translate(...on(x, F.nostrils, 0))))]]);

  const mx = F.mouthX ?? 0, my = F.mouthY, w = F.mouthW, r = 0.0165;
  const M = (n, prims) => { const c = on(mx, my, 0); for (const [, g] of prims) g.translate(-c[0], -c[1], -c[2]); add("mouth_" + n, "head", place(c), prims); };
  const bow = (h, k = 1) => (t) => [mx + (t - 0.5) * 2 * w * k, my + (Math.sin(t * Math.PI) - 0.5) * h];
  const omega = (t) => { const u = Math.abs(t * 2 - 1); return [mx + (t - 0.5) * 2 * w, my + 0.03 - Math.pow(Math.sin(Math.min(1, u * 1.0) * Math.PI), 0.8) * 0.05]; };
  M("smile", [["ink", stroke(F.omega ? omega : bow(-w * 0.62), r, 0.004, 21)]]);
  M("frown", [["ink", stroke(bow(w * 0.6, 0.75), r)]]);
  M("flat", [["ink", stroke((t) => [mx + (t - 0.5) * 2 * w * 0.75, my + Math.sin(t * Math.PI * 2) * 0.008 + (t - 0.5) * 0.02], r)]]);
  const patch = (shape, o, rx, ry) => { const R = 4, S = 24, p = [], t = []; for (let i = 0; i <= R; i++) for (let k = 0; k < S; k++) { const a = (k / S) * Math.PI * 2, [x, y] = shape(Math.cos(a), Math.sin(a)); p.push(on(mx + (x * rx * i) / R, my + (y * ry * i) / R, o)); } for (let i = 0; i < R; i++) for (let k = 0; k < S; k++) { const a = i * S + k, b = i * S + ((k + 1) % S), c = a + S, e = b + S; t.push(p[a], p[c], p[e], p[a], p[e], p[b]); } const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.BufferAttribute(Float32Array.from(t.flat()), 3)); g.computeVertexNormals(); return g; };
  M("open", [["mouth", patch((c, s) => [c * (s > 0 ? 1 : 0.94), s > 0 ? s * 0.3 : s], 0.008, w * 0.95, w * 1.05)], ["tongue", patch((c, s) => [c * 0.6, s * 0.34 - 0.58], 0.013, w * 0.95, w * 1.05)]]);
  M("o", [["mouth", patch((c, s) => [c, s], 0.008, w * 0.42, w * 0.54)]]);
}
