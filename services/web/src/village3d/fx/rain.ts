// Rain: every drop you see falling lands exactly where its splash opens.
// Drops sit on a pattern fixed to the world, so nothing slides when the
// camera moves.
import { BufferAttribute, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, ShaderMaterial, Vector2 } from "three";
import type { Texture } from "three";
import { ATLAS_GLSL, cell } from "./icons";
import { premultiplied } from "./particles";
import { C, lin } from "./palette";
import { HEIGHT_GLSL, hash } from "./util";

const DROPS = 420;
const SPAN = 34;

const vertex = /* glsl */ `
  uniform float uTime, uAmount, uStreaks;
  uniform vec2 uFocus;
  ${HEIGHT_GLSL}
  attribute vec4 seed;
  attribute float part; // 0 splash, 1 ring, 2 falling drop
  varying vec2 vUv;
  varying float vPart, vA;
  float h1(float n) { return fract(sin(n) * 43758.5453); }
  void main() {
    float period = 0.75 + seed.z * 0.5;
    float k = uTime / period + seed.w;
    float n = floor(k), age = (k - n) * period;
    float id = mod(n, 97.0) * 7.31 + seed.x * 311.7;
    vec2 base = vec2(h1(id), h1(id + 17.3)) * ${SPAN}.0;
    vec2 xz = base + ${SPAN}.0 * floor((uFocus - base) / ${SPAN}.0 + 0.5);
    float edge = 1.0 - smoothstep(${SPAN / 2 - 5}.0, ${SPAN / 2}.0, max(abs(xz.x - uFocus.x), abs(xz.y - uFocus.y)));
    vec3 p = vec3(xz.x, ground(xz), xz.y);
    vUv = vec2(position.x + 0.5, 0.5 - position.y);
    vPart = part;
    vA = edge;
    float on = step(seed.y, uAmount);
    float dist = distance(cameraPosition, p);
    float boost = clamp(dist / 20.0, 1.0, 2.0);
    float fall = 0.32, hit = age - fall;
    if (on < 0.5 || edge <= 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
    if (part < 0.5) {
      float u = hit / 0.3;
      if (u < 0.0 || u > 1.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
      vec4 mv = viewMatrix * vec4(p, 1.0);
      float s = 0.34 * boost;
      mv.xy += vec2(position.x * s * (0.6 + 0.6 * u), (position.y + 0.42) * s * sin(3.14159 * pow(u, 0.7)) * 1.1);
      gl_Position = projectionMatrix * mv;
      mv.z += 0.35;
      vec4 q = projectionMatrix * mv; gl_Position.z = q.z / q.w * gl_Position.w;
    } else if (part < 1.5) {
      float u = hit / 0.5;
      if (u < 0.0 || u > 1.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
      float s = mix(0.12, 0.72, 1.0 - (1.0 - u) * (1.0 - u)) * boost;
      p += vec3(position.x * s, 0.06, -position.y * s);
      gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
      vA *= (1.0 - u) * 0.7;
    } else {
      float u = age / fall;
      if (u > 1.0 || uStreaks < 0.5) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
      p += vec3(0.9, 11.0, 0.2) * (1.0 - u);
      vec4 a = viewMatrix * vec4(p, 1.0);
      vec4 b = viewMatrix * vec4(p + vec3(0.9, 11.0, 0.2) * 0.085, 1.0);
      vec2 d = normalize(b.xy - a.xy + vec2(0.0, 1e-4));
      vec4 mv = mix(a, b, position.y + 0.5);
      mv.xy += vec2(d.y, -d.x) * position.x * 0.045 * boost;
      gl_Position = projectionMatrix * mv;
      vA *= 0.62 * smoothstep(0.0, 0.25, u);
    }
  }
`;
const fragment = /* glsl */ `
  ${ATLAS_GLSL}
  uniform vec3 uTint;
  varying vec2 vUv;
  varying float vPart, vA;
  void main() {
    float a;
    vec3 c = uTint;
    if (vPart > 1.5) a = smoothstep(0.5, 0.15, abs(vUv.x - 0.5)) * smoothstep(0.0, 0.7, vUv.y);
    else { vec4 t = atlas(vPart < 0.5 ? ${cell("crown")}.0 : ${cell("ring")}.0, vUv, 0.0); a = t.a; c *= t.rgb; }
    a *= vA;
    gl_FragColor = vec4(c, a);
    #include <colorspace_fragment>
    gl_FragColor.rgb *= a;
  }
`;

export class Rain {
  readonly mesh: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  readonly focus = new Vector2();
  constructor(atlas: Texture, height: Texture, streaks: boolean) {
    const g = new InstancedBufferGeometry();
    const pos: number[] = [], part: number[] = [], idx: number[] = [];
    for (let q = 0; q < 3; q++) {
      pos.push(-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0);
      part.push(q, q, q, q);
      idx.push(q * 4, q * 4 + 1, q * 4 + 2, q * 4, q * 4 + 2, q * 4 + 3);
    }
    g.setAttribute("position", new BufferAttribute(new Float32Array(pos), 3));
    g.setAttribute("part", new BufferAttribute(new Float32Array(part), 1));
    g.setIndex(idx);
    const seed = new Float32Array(DROPS * 4);
    for (let i = 0; i < seed.length; i++) seed[i] = hash(i, 5.5);
    g.setAttribute("seed", new InstancedBufferAttribute(seed, 4));
    g.instanceCount = DROPS;
    this.mesh = new Mesh(g, premultiplied(new ShaderMaterial({
      vertexShader: vertex, fragmentShader: fragment,
      uniforms: {
        uTime: { value: 0 }, uAmount: { value: 0 }, uFocus: { value: this.focus }, uStreaks: { value: streaks ? 1 : 0 },
        uAtlas: { value: atlas }, uHeight: { value: height }, uTint: { value: lin(C.splash) },
      },
    })));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 19;
  }
  update(time: number, amount: number) {
    this.mesh.visible = amount > 0.001;
    this.mesh.material.uniforms.uTime.value = time % 1800;
    this.mesh.material.uniforms.uAmount.value = amount;
  }
  dispose() {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
