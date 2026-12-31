// Guess flags. A guess is a yellow flag in the ground; a right one spins up
// green, a wrong one teeters and falls over. One lit, shadow-casting
// instanced draw call.
import {
  BufferAttribute, BufferGeometry, CylinderGeometry, DoubleSide, DynamicDrawUsage, InstancedBufferGeometry,
  InstancedInterleavedBuffer, InterleavedBufferAttribute, Mesh, MeshDepthMaterial, MeshStandardMaterial, PlaneGeometry,
  RGBADepthPacking, SphereGeometry,
} from "three";
import type { Texture, WebGLProgramParametersWithUniforms } from "three";
import type { Ground, SceneModel } from "../types";
import { ATLAS_GLSL, cell } from "./icons";
import { ACCENTS, C, lin } from "./palette";
import { clamp, hashString, lerp, smooth, springIn, springOut, wobble } from "./util";

const MAX = 64;
const STRIDE = 16;
const OUT = 0.35;
const SIZE = 0.78;
type State = "waiting" | "right" | "wrong";

class Flag {
  id = "";
  used = false;
  seen = false;
  state: State = "waiting";
  since = 0;
  turned = -1e6;
  until = Infinity;
  x = 0; y = 0; z = 0;
  seed = 0;
  accent = 0xffffff;
}

function geometry(): InstancedBufferGeometry {
  const parts: [BufferGeometry, number][] = [];
  const pole = new CylinderGeometry(0.036, 0.048, 1.62, 8, 1);
  pole.translate(0, 0.76, 0);
  parts.push([pole, 0]);
  const ball = new SphereGeometry(0.095, 12, 8);
  ball.translate(0, 1.62, 0);
  parts.push([ball, 1]);
  const cloth = new PlaneGeometry(0.96, 0.62, 14, 3);
  cloth.translate(0.5, 1.2, 0);
  parts.push([cloth, 2]);
  const pos: number[] = [], nor: number[] = [], uv: number[] = [], part: number[] = [], idx: number[] = [];
  for (const [g, k] of parts) {
    const base = pos.length / 3;
    pos.push(...(g.getAttribute("position").array as Float32Array));
    nor.push(...(g.getAttribute("normal").array as Float32Array));
    uv.push(...(g.getAttribute("uv").array as Float32Array));
    for (let i = 0; i < g.getAttribute("position").count; i++) part.push(k);
    for (const i of g.getIndex()!.array) idx.push(i + base);
    g.dispose();
  }
  const out = new InstancedBufferGeometry();
  out.setAttribute("position", new BufferAttribute(new Float32Array(pos), 3));
  out.setAttribute("normal", new BufferAttribute(new Float32Array(nor), 3));
  out.setAttribute("clothUv", new BufferAttribute(new Float32Array(uv), 2));
  out.setAttribute("part", new BufferAttribute(new Float32Array(part), 1));
  out.setIndex(idx);
  return out;
}

const POSE = /* glsl */ `
  attribute vec2 clothUv;
  attribute float part;
  attribute vec4 f0; // base position, turn
  attribute vec4 f1; // scale, stretch, lean, lean direction
  attribute vec4 f2; // flutter, droop, colour sweep, clock
  attribute vec4 f3; // accent, picture + 100 * state
  vec3 rotY(vec3 v, float a) { float c = cos(a), s = sin(a); return vec3(c * v.x + s * v.z, v.y, -s * v.x + c * v.z); }
  vec3 pose(vec3 v, bool dir) {
    if (!dir) v *= vec3(f1.x / sqrt(f1.y), f1.x * f1.y, f1.x / sqrt(f1.y));
    v = rotY(v, f0.w);
    v = rotY(v, -f1.w);
    float c = cos(f1.z), s = sin(f1.z);
    v = vec3(c * v.x + s * v.y, -s * v.x + c * v.y, v.z);
    v = rotY(v, f1.w);
    return dir ? v : v + f0.xyz;
  }
  float ripple(float x) { return sin(x * 6.6 - f2.w * 6.2) * 0.1 * smoothstep(0.0, 0.5, x) * f2.x; }
  vec3 clothAt(vec3 p) {
    if (part < 1.5) return p;
    p.z += ripple(p.x);
    p.y += -p.x * p.x * 0.42 * f2.y + sin(p.x * 5.0 - f2.w * 6.2) * 0.02 * f2.x;
    p.x *= 1.0 - 0.3 * f2.y;
    return p;
  }
`;

function patch(shader: WebGLProgramParametersWithUniforms, atlas: Texture, lit: boolean) {
  shader.vertexShader = shader.vertexShader
    .replace("#include <common>", `#include <common>\n${POSE}\nvarying vec2 vCloth; varying vec3 vAccent; varying vec3 vFlag; varying float vPart;`)
    .replace("#include <begin_vertex>", "vec3 transformed = pose(clothAt(position), false);\nvCloth = clothUv; vAccent = f3.rgb; vPart = part; vFlag = vec3(f3.w, f2.z, 0.0);");
  if (!lit) return;
  shader.vertexShader = shader.vertexShader.replace("#include <beginnormal_vertex>", `
    vec3 objectNormal = normal;
    if (part > 1.5) objectNormal = normalize(vec3(-(ripple(position.x + 0.02) - ripple(position.x - 0.02)) / 0.04, 0.0, 1.0));
    objectNormal = pose(objectNormal, true);
  `);
  shader.uniforms.uAtlas = { value: atlas };
  shader.uniforms.uWait = { value: lin(C.flagWait) };
  shader.uniforms.uRight = { value: lin(C.green) };
  shader.uniforms.uWrong = { value: lin(C.flagWrong) };
  shader.uniforms.uPole = { value: lin(C.pole) };
  shader.fragmentShader = shader.fragmentShader
    .replace("#include <common>", `#include <common>\n${ATLAS_GLSL}\nuniform vec3 uWait, uRight, uWrong, uPole;\nvarying vec2 vCloth; varying vec3 vAccent; varying vec3 vFlag; varying float vPart;`)
    .replace("#include <color_fragment>", `
      if (vPart > 1.5) {
        float state = floor(vFlag.x / 100.0), pic = vFlag.x - state * 100.0;
        // The new colour sweeps out from the pole.
        float swept = 1.0 - smoothstep(vFlag.y * 1.3 - 0.12, vFlag.y * 1.3, vCloth.x);
        vec3 cloth = mix(uWait, state > 1.5 ? uWrong : uRight, state > 0.5 ? swept : 0.0);
        // A stripe at the pole says whose guess it is.
        cloth = mix(vAccent, cloth, smoothstep(0.10, 0.125, vCloth.x));
        float mirrored = gl_FrontFacing ? vCloth.x : 1.12 - vCloth.x;
        vec2 q = (vec2(mirrored, 1.0 - vCloth.y) - vec2(0.56, 0.5)) * vec2(0.96, 0.62) / 0.56 + 0.5;
        float shown = state > 0.5 && swept > 0.5 ? pic : ${cell("flagQ")}.0;
        cloth = mix(cloth, vec3(1.0), atlas(shown, q, -0.5).a);
        diffuseColor.rgb = cloth;
      } else diffuseColor.rgb = vPart > 0.5 ? vAccent : uPole;
    `);
}

export class Flags {
  readonly mesh: Mesh<InstancedBufferGeometry, MeshStandardMaterial>;
  onTurn: ((right: boolean, x: number, y: number, z: number, dx: number, dz: number) => void) | null = null;
  private readonly data = new Float32Array(MAX * STRIDE);
  private readonly buf = new InstancedInterleavedBuffer(this.data, STRIDE, 1);
  private readonly slots: Flag[] = [];
  private readonly ground: Ground;
  private readonly accentOf: (actor: string) => number;
  private readonly known: string[] = [];
  private first = true;

  constructor(atlas: Texture, ground: Ground, accentOf?: (actor: string) => number) {
    this.ground = ground;
    this.accentOf = accentOf ?? ((a) => {
      let i = this.known.indexOf(a);
      if (i < 0) i = this.known.push(a) - 1;
      return ACCENTS[i % ACCENTS.length];
    });
    this.buf.setUsage(DynamicDrawUsage);
    const g = geometry();
    for (let i = 0; i < 4; i++) g.setAttribute("f" + i, new InterleavedBufferAttribute(this.buf, 4, i * 4));
    g.instanceCount = 0;
    const m = new MeshStandardMaterial({ roughness: 0.75, side: DoubleSide });
    m.onBeforeCompile = (s) => patch(s, atlas, true);
    m.customProgramCacheKey = () => "village-flag";
    this.mesh = new Mesh(g, m);
    const depth = new MeshDepthMaterial({ depthPacking: RGBADepthPacking, side: DoubleSide });
    depth.onBeforeCompile = (s) => patch(s, atlas, false);
    depth.customProgramCacheKey = () => "village-flag-depth";
    this.mesh.customDepthMaterial = depth;
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = false;
    this.mesh.frustumCulled = false;
    for (let i = 0; i < MAX; i++) this.slots.push(new Flag());
  }

  clear() {
    for (let i = 0; i < MAX; i++) this.slots[i].used = false;
    this.first = true;
  }

  private find(id: string): Flag | null {
    let free: Flag | null = null;
    for (let i = 0; i < MAX; i++) {
      const f = this.slots[i];
      if (f.used && f.id === id) return f;
      if (!f.used && !free) free = f;
    }
    if (free) { free.used = false; free.id = id; }
    return free;
  }

  update(time: number, flags: SceneModel["flags"]) {
    for (let i = 0; i < MAX; i++) this.slots[i].seen = false;
    for (let i = 0; i < flags.length; i++) {
      const v = flags[i], f = this.find(v.id);
      if (!f) continue;
      if (!f.used || f.until !== Infinity) {
        f.used = true;
        f.until = Infinity;
        f.state = v.state;
        // Flags that were there before we looked do not perform.
        f.since = this.first ? time - 100 : time;
        f.turned = v.state === "waiting" ? -1e6 : time - 100;
        f.seed = (hashString(v.id) % 9973) / 9973;
        f.accent = this.accentOf(v.actor);
      }
      f.seen = true;
      f.x = v.x; f.z = v.z; f.y = this.ground.heightAt(v.x, v.z);
      if (f.state !== v.state) {
        f.state = v.state;
        f.turned = time;
        if (v.state !== "waiting" && this.onTurn) {
          const a = this.side(f);
          this.onTurn(v.state === "right", f.x, f.y, f.z, Math.cos(a), -Math.sin(a));
        }
      }
    }
    this.first = false;
    let n = 0;
    for (let i = 0; i < MAX; i++) {
      const f = this.slots[i];
      if (!f.used) continue;
      if (!f.seen && f.until === Infinity) f.until = time;
      if (time > f.until + OUT) { f.used = false; continue; }
      this.write(n++, f, time);
    }
    this.mesh.geometry.instanceCount = n;
    this.mesh.visible = n > 0;
    if (n > 0) this.buf.needsUpdate = true;
  }

  /** Falls to the left or the right, a touch towards the viewer. */
  private side(f: Flag) { return f.seed < 0.5 ? -0.25 : Math.PI + 0.25; }

  private write(i: number, f: Flag, time: number) {
    const d = this.data, k = i * STRIDE, c = lin(f.accent);
    const age = time - f.since, t = time - f.turned;
    let scale = time > f.until ? springOut(time - f.until, OUT) : springIn(age, 0.85);
    let stretch = 1 + wobble(age, 15, 6) * 0.3;
    let lean = wobble(age - 0.12, 13, 4) * 0.22 + Math.sin(time * 1.1 + f.seed * 9) * 0.025;
    let turn = -0.35 + f.seed * 0.3, flutter = 1, droop = 0.12, sweep = 0, state = 0;
    if (f.state === "right") {
      state = 1;
      // Crouch, leap, two quick turns, and a proud flutter ever after.
      stretch *= 1 - 0.3 * smooth(0, 0.1, t) * (1 - smooth(0.1, 0.2, t)) + wobble(t - 0.16, 14, 4.5) * 0.36;
      scale *= 1 + 0.14 * springIn(t - 0.14);
      turn += Math.PI * 4 * (1 - Math.pow(1 - clamp((t - 0.12) / 0.75, 0, 1), 3));
      sweep = smooth(0.12, 0.5, t);
      flutter = 1 + 0.9 * Math.exp(-Math.max(t, 0) * 1.4);
      droop = 0;
    } else if (f.state === "wrong") {
      state = 2;
      // Teeter, give up, bounce once.
      const u = clamp((t - 0.3) / 0.36, 0, 1);
      const bounce = t > 0.66 ? Math.abs(wobble(t - 0.66, 11, 5.5)) * 0.42 : 0;
      lean = Math.sin(t * 17) * 0.13 * smooth(0, 0.12, t) * (1 - smooth(0.26, 0.42, t)) + 1.5 * u * u - bounce;
      sweep = smooth(0, 0.4, t);
      flutter = lerp(1, 0.16, smooth(0.3, 1, t));
      droop = 0.12 + 0.6 * smooth(0, 0.3, t) * (1 - smooth(0.45, 0.8, t));
      // Ends flat on the grass, cloth towards the viewer.
      const down = this.side(f);
      turn = lerp(turn, down < 1 ? down - 1.67 : down - 4.61, u);
    }
    d[k] = f.x; d[k + 1] = f.y + (f.state === "wrong" ? 0.05 * smooth(0.4, 0.7, t) : 0); d[k + 2] = f.z; d[k + 3] = turn;
    d[k + 4] = Math.max(scale * SIZE, 0.0001); d[k + 5] = stretch; d[k + 6] = lean; d[k + 7] = this.side(f);
    d[k + 8] = flutter; d[k + 9] = droop; d[k + 10] = sweep; d[k + 11] = (time + f.seed * 5) % 1000;
    d[k + 12] = c.r; d[k + 13] = c.g; d[k + 14] = c.b;
    d[k + 15] = (state === 2 ? cell("flagX") : cell("flagV")) + 100 * state;
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.mesh.customDepthMaterial?.dispose();
  }
}
