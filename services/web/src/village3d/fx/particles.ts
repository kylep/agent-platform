// One instanced draw call for every burst in the village. A particle is
// written once, when it is born; the shader works out where it is from its
// age, so any given time always looks the same.
import {
  AddEquation, CustomBlending, DynamicDrawUsage, InstancedBufferGeometry, InstancedInterleavedBuffer,
  InterleavedBufferAttribute, BufferAttribute, Mesh, OneFactor, OneMinusSrcAlphaFactor, ShaderMaterial,
} from "three";
import type { Texture } from "three";
import type { Icon } from "../types";
import { ATLAS_GLSL, cell } from "./icons";
import type { Sprite } from "./icons";
import { lin } from "./palette";
import { HEIGHT_GLSL } from "./util";

const MAX = 4096;
const STRIDE = 20;
const DEAD = -1e6;

export const MODE = { face: 0, flat: 1, tumble: 2, streak: 3, drift: 4, flap: 5, shaft: 6 } as const;
/** How size and opacity run over a lifetime. */
export const ENV = { pop: 0, grow: 1, puff: 2, twinkle: 3, fade: 4, hold: 5 } as const;

const vertex = /* glsl */ `
  uniform float uTime;
  ${HEIGHT_GLSL}
  attribute vec4 i0; // position, birth
  attribute vec4 i1; // velocity, life
  attribute vec4 i2; // start size, end size, gravity, drag
  attribute vec4 i3; // cell, rotation, spin, mode + 8 * envelope
  attribute vec4 i4; // colour, floor(alpha * 100) + additive
  varying vec2 vUv;
  varying vec4 vTint;
  varying float vAdd;
  varying float vCell;
  varying float vRise;

  float back(float t) { float q = clamp(t, 0.0, 1.0) - 1.0; return 1.0 + 2.9 * q * q * q + 1.9 * q * q; }

  void main() {
    float age = uTime - i0.w, life = i1.w;
    if (age < 0.0 || age >= life) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
    float u = age / life;
    float env = floor(i3.w / 8.0), mode = i3.w - env * 8.0;
    float k = i2.w, g = i2.z;
    float e = k > 0.001 ? (1.0 - exp(-k * age)) / k : age;
    float fall = k > 0.001 ? (age - e) / k : 0.5 * age * age;
    vec3 p = i0.xyz + i1.xyz * e;
    p.y -= g * fall;
    vec3 vel = i1.xyz * exp(-k * age) - vec3(0.0, g * (k > 0.001 ? (1.0 - exp(-k * age)) / k : age), 0.0);

    float s, a = 1.0;
    if (env < 0.5) s = mix(i2.x, i2.y, u) * back(age / min(0.24, life * 0.4)) * (1.0 - smoothstep(0.62, 1.0, u));
    else if (env < 1.5) { s = mix(i2.x, i2.y, 1.0 - pow(1.0 - u, 3.2)); a = 1.0 - smoothstep(0.25, 1.0, u); }
    else if (env < 2.5) { s = mix(i2.x, i2.y, 1.0 - pow(1.0 - u, 3.0)) * (1.0 - smoothstep(0.38, 1.0, u)); }
    else if (env < 3.5) { s = i2.x * sin(3.14159 * pow(u, 0.6)) * (0.8 + 0.2 * sin(age * 26.0 + i3.y * 9.0)); }
    else if (env < 4.5) { s = mix(i2.x, i2.y, u); a = smoothstep(0.0, 0.16, u) * (1.0 - smoothstep(0.45, 1.0, u)); }
    else { s = mix(i2.x, i2.y, u) * back(age / 0.3) * (1.0 - smoothstep(0.93, 1.0, u)); }

    // Far away, particles stop shrinking so the moment still reads.
    float dist = distance(cameraPosition, p);
    s *= clamp(dist / 20.0, 1.0, 2.6);
    // Nothing may drift across the lens and fill the screen.
    a *= mode > 3.5 && mode < 4.5 ? smoothstep(4.5, 7.5, dist) : smoothstep(1.5, 4.0, dist);
    if (a <= 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }

    float rot = i3.y + i3.z * age;
    float light = 1.0;
    float floorY = ground(p.xz);
    if (mode > 1.5 && mode < 2.5) {
      float landed = 1.0 - smoothstep(0.02, 0.5, p.y - floorY);
      float swing = min(age * 1.4, 1.0) * (1.0 - landed);
      p.x += sin(age * 2.7 + i3.y * 7.0) * 0.28 * swing;
      p.z += cos(age * 2.1 + i3.y * 5.0) * 0.22 * swing;
      p.y = max(p.y, floorY + 0.05);
    }
    if (mode > 3.5 && mode < 4.5) {
      p.x += sin(age * 0.7 + i3.y * 40.0) * 0.4;
      p.z += cos(age * 0.55 + i3.y * 31.0) * 0.4;
      rot = i3.y + sin(age * 1.1 + i3.y * 50.0) * 0.1;
    }
    vec2 c = position.xy;
    vUv = vec2(c.x + 0.5, 0.5 - c.y);
    vCell = i3.x;
    vRise = 9.0;
    vec4 clip;
    if (mode > 0.5 && mode < 1.5) {
      float cr = cos(rot), sr = sin(rot);
      vec2 o = vec2(c.x * cr - c.y * sr, c.x * sr + c.y * cr) * s;
      vec3 w = vec3(p.x + o.x, 0.0, p.z - o.y);
      w.y = max(ground(w.xz), floorY) + 0.05 + (p.y - floorY);
      clip = projectionMatrix * viewMatrix * vec4(w, 1.0);
    } else {
      vec4 mv = viewMatrix * vec4(p, 1.0);
      vec2 o = c * s;
      if (mode > 5.5) {
        // Stands on its spot, along the world's up.
        vec2 d = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xy + vec2(0.0, 1e-4));
        o.y = (c.y + 0.5) * s * 3.6;
        o = vec2(o.x * d.y + o.y * d.x, -o.x * d.x + o.y * d.y);
      } else if (mode > 2.5 && mode < 3.5) {
        vec2 d = (viewMatrix * vec4(vel, 0.0)).xy;
        float sp = length(d);
        d = sp > 0.001 ? d / sp : vec2(0.0, 1.0);
        o.y *= 1.0 + min(sp * 0.12, 1.4);
        o = vec2(o.x * d.y + o.y * d.x, -o.x * d.x + o.y * d.y);
      } else {
        if (mode > 4.5) {
          // Wing beats in bursts, with a glide between.
          float beat = sin(age * 13.0 + i3.y * 30.0) * smoothstep(-0.5, 0.2, sin(age * 1.7 + i3.y * 20.0));
          o.y = (c.y + abs(c.x) * beat * 0.9) * s;
        } else if (mode > 1.5 && mode < 2.5) {
          float f = cos(age * (6.0 + fract(i3.y * 3.7) * 5.0) + i3.y * 11.0);
          o.x *= abs(f) * 0.86 + 0.14;
          light = 0.92 + 0.16 * f;
        }
        float cr = cos(rot), sr = sin(rot);
        o = vec2(o.x * cr - o.y * sr, o.x * sr + o.y * cr);
      }
      mv.xy += o;
      // Light fades out as it nears the ground instead of being cut off by it.
      if (env > 3.5 && env < 4.5 && mode < 0.5) vRise = p.y + o.x * viewMatrix[1][0] + o.y * viewMatrix[1][1] - floorY;
      clip = projectionMatrix * mv;
      // Test depth a little nearer than drawn: soft shapes do not get sliced
      // by the ground. Rays and rainbows stay behind the thing they frame.
      mv.z += env > 3.5 && env < 4.5 ? -0.6 : 0.2 + 0.55 * s;
      vec4 near = projectionMatrix * mv;
      clip.z = near.z / near.w * clip.w;
    }
    gl_Position = clip;
    float al = floor(i4.w);
    vAdd = i4.w - al;
    vTint = vec4(i4.rgb * light, a * al * 0.01);
  }
`;
const fragment = /* glsl */ `
  ${ATLAS_GLSL}
  varying vec2 vUv;
  varying vec4 vTint;
  varying float vAdd;
  varying float vCell;
  varying float vRise;
  void main() {
    vec4 t = atlas(floor(vCell + 0.5), vUv, -0.4);
    float a = t.a * vTint.a * smoothstep(0.0, 1.1, vRise);
    gl_FragColor = vec4(t.rgb * vTint.rgb, a);
    #include <colorspace_fragment>
    gl_FragColor = vec4(gl_FragColor.rgb * a, a * (1.0 - vAdd));
  }
`;

export function quad(): InstancedBufferGeometry {
  const g = new InstancedBufferGeometry();
  g.setAttribute("position", new BufferAttribute(new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]), 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  return g;
}

export function premultiplied(m: ShaderMaterial): ShaderMaterial {
  m.transparent = true;
  m.depthWrite = false;
  m.toneMapped = false;
  m.blending = CustomBlending;
  m.blendEquation = AddEquation;
  m.blendSrc = OneFactor;
  m.blendDst = OneMinusSrcAlphaFactor;
  return m;
}

export class Particles {
  readonly mesh: Mesh<InstancedBufferGeometry, ShaderMaterial>;

  // The brush: set what the next particles look like, then call `put`.
  sprite: number = 0;
  size = 0.3;
  end = 0.3;
  life = 1;
  gravity = 0;
  drag = 0;
  spin = 0;
  mode: number = MODE.face;
  env: number = ENV.pop;
  tint = 0xffffff;
  alpha = 1;
  add = 0;
  now = 0;

  private readonly data = new Float32Array(MAX * STRIDE);
  private readonly buf: InstancedInterleavedBuffer;
  private readonly range = { start: 0, count: 0 };
  private head = 0;
  private from = -1;
  private wrapped = false;
  private epoch = 0;
  private lastDeath = DEAD;

  constructor(atlas: Texture, height: Texture) {
    this.buf = new InstancedInterleavedBuffer(this.data, STRIDE, 1);
    this.buf.setUsage(DynamicDrawUsage);
    const g = quad();
    for (let i = 0; i < 5; i++) g.setAttribute("i" + i, new InterleavedBufferAttribute(this.buf, 4, i * 4));
    g.instanceCount = MAX;
    const m = premultiplied(new ShaderMaterial({
      vertexShader: vertex, fragmentShader: fragment,
      uniforms: { uTime: { value: 0 }, uAtlas: { value: atlas }, uHeight: { value: height } },
    }));
    this.mesh = new Mesh(g, m);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 20;
    this.clear();
  }

  clear() {
    for (let i = 0; i < MAX; i++) this.data[i * STRIDE + 3] = DEAD;
    this.lastDeath = DEAD;
    this.all();
  }
  private all() {
    this.wrapped = true;
    this.from = 0;
  }

  /** Back to a plain brush with this picture. */
  use(name: Icon | Sprite, tint: number, size: number, life: number): this {
    this.sprite = cell(name);
    this.tint = tint;
    this.size = this.end = size;
    this.life = life;
    this.gravity = this.drag = this.spin = this.add = 0;
    this.alpha = 1;
    this.mode = MODE.face;
    this.env = ENV.pop;
    return this;
  }

  put(x: number, y: number, z: number, vx: number, vy: number, vz: number, delay = 0, rot = 0) {
    const d = this.data, o = this.head * STRIDE, c = lin(this.tint);
    const birth = this.now + delay - this.epoch;
    d[o] = x; d[o + 1] = y; d[o + 2] = z; d[o + 3] = birth;
    d[o + 4] = vx; d[o + 5] = vy; d[o + 6] = vz; d[o + 7] = this.life;
    d[o + 8] = this.size; d[o + 9] = this.end; d[o + 10] = this.gravity; d[o + 11] = this.drag;
    d[o + 12] = this.sprite; d[o + 13] = rot; d[o + 14] = this.spin; d[o + 15] = this.mode + 8 * this.env;
    d[o + 16] = c.r; d[o + 17] = c.g; d[o + 18] = c.b;
    d[o + 19] = Math.round(this.alpha * 100) + Math.min(this.add, 0.99);
    if (birth + this.life > this.lastDeath) this.lastDeath = birth + this.life;
    if (this.from < 0) this.from = this.head;
    if (++this.head === MAX) { this.head = 0; this.wrapped = true; }
  }

  update(time: number) {
    // Times are stored relative to a nearby epoch: 32-bit floats would
    // otherwise stutter after a day of simulation.
    const shift = time - this.epoch;
    if (shift > 2000 || shift < 0) {
      this.epoch += shift;
      this.lastDeath -= shift;
      for (let i = 0; i < MAX; i++) this.data[i * STRIDE + 3] -= shift;
      this.all();
    }
    const t = time - this.epoch;
    this.mesh.material.uniforms.uTime.value = t;
    this.mesh.visible = t < this.lastDeath;
    if (this.from >= 0) {
      const r = this.range;
      if (this.wrapped) { r.start = 0; r.count = MAX * STRIDE; }
      else { r.start = this.from * STRIDE; r.count = (this.head - this.from) * STRIDE; }
      // A range that has not been uploaded yet (nothing was drawn) must grow.
      if (this.buf.updateRanges.length > 0 && !this.wrapped) { r.start = 0; r.count = MAX * STRIDE; }
      this.buf.updateRanges.length = 0;
      this.buf.updateRanges.push(r);
      this.buf.needsUpdate = true;
      this.from = -1;
      this.wrapped = false;
    }
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
