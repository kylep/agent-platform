// Picture bubbles. The bubble itself (body, tail, shadow, waiting ring) is a
// distance field in the shader, so it stays crisp at any size; the picture
// comes from the atlas. All bubbles are one instanced draw call.
import {
  DynamicDrawUsage, InstancedInterleavedBuffer, InterleavedBufferAttribute, Matrix4, Mesh, ShaderMaterial, Vector2, Vector4,
} from "three";
import type { InstancedBufferGeometry, PerspectiveCamera, Texture, Vector3 } from "three";
import type { ActorView, Icon } from "../types";
import { ATLAS_GLSL, cell } from "./icons";
import { C, lin } from "./palette";
import { premultiplied, quad } from "./particles";
import { clamp, hash, hashString, lerp, smooth, springIn, springOut, wobble } from "./util";

const MAX = 48;
const STRIDE = 16;
const STYLE = { speech: 0, thought: 1, waiting: 2, bare: 3 } as const;
/** Seconds of waiting until a bubble is fully impatient. */
const PATIENCE = 14;
const OUT = 0.26;

/** Small talk is about these. */
const CHATTER: readonly Icon[] = ["heart", "sun", "carrot", "note", "tree", "star", "rain", "sprout", "eye", "hammer", "question", "bench", "chat", "ornament"];

const vertex = /* glsl */ `
  uniform vec2 uView;
  attribute vec4 b0; // anchor, radius in px
  attribute vec4 b1; // centre offset in px, style, impatience
  attribute vec4 b2; // cell, icon scale, icon rotation, pop scale
  attribute vec4 b3; // squash, glow, seconds, opacity
  varying vec2 vP;
  varying vec2 vTip;
  varying vec4 vB2;
  varying vec4 vB3;
  varying vec3 vR; // radius, style, impatience
  void main() {
    vec4 clip = projectionMatrix * viewMatrix * vec4(b0.xyz, 1.0);
    float R = b0.w;
    vec2 tip = -b1.xy;
    vec2 pad = vec2(R * (b1.z > 2.5 ? 2.3 : 1.75));
    vec2 px = mix(min(-pad, tip - 6.0), max(pad, tip + 6.0), position.xy + 0.5);
    vP = px;
    vTip = tip;
    vR = vec3(R, b1.z, b1.w);
    vB2 = b2;
    vB3 = b3;
    // Grow from the head, not from the middle of the bubble.
    vec2 at = b1.xy + tip + (px - tip) * b2.w;
    gl_Position = vec4(clip.xy / clip.w + at * 2.0 / uView, 0.0, 1.0);
  }
`;
const fragment = /* glsl */ `
  uniform vec3 uFill, uUnder, uRim, uHot, uWarm, uShadow, uGlow;
  ${ATLAS_GLSL}
  varying vec2 vP;
  varying vec2 vTip;
  varying vec4 vB2;
  varying vec4 vB3;
  varying vec3 vR;
  float smin(float a, float b, float k) { float h = max(k - abs(a - b), 0.0) / k; return min(a, b) - h * h * k * 0.25; }
  float body(vec2 p, float R, float style) {
    if (style > 0.5 && style < 1.5) {
      // Cloud: a ring of soft lobes that breathe a little.
      float d = length(p) - R * 0.86;
      for (int i = 0; i < 8; i++) {
        float a = (float(i) + 0.5) * 0.7854 + 0.06 * sin(vB3.z * 1.3 + float(i) * 2.0);
        d = smin(d, length(p - vec2(cos(a) * 1.06, sin(a)) * R * 0.71) - R * 0.41, R * 0.1);
      }
      return d;
    }
    vec2 q = abs(p) - vec2(R * 1.06, R) + R * 0.74;
    return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - R * 0.74;
  }
  float shape(vec2 p, float R, float style) {
    float d = body(p, R, style);
    float len = max(length(vTip), 1.0);
    vec2 dir = vTip / len;
    if (style > 0.5 && style < 1.5) {
      float gap = max(len - R * 1.12, 4.0);
      d = min(d, length(p - dir * (R * 1.12 + gap * 0.30)) - R * 0.17);
      return min(d, length(p - dir * (R * 1.12 + gap * 0.82)) - R * 0.095);
    }
    // Tail: a cone from inside the body to just above the head.
    float along = clamp(dot(p, dir) / len, 0.0, 1.0);
    float start = min(R * 0.5 / len, 0.9);
    float w = mix(R * 0.34, 1.2, clamp((along - start) / (1.0 - start), 0.0, 1.0));
    return smin(d, length(p - vTip * clamp(along, start, 0.96)) - w, R * 0.22);
  }
  vec4 over(vec4 top, vec4 under) { return top + under * (1.0 - top.a); }
  void main() {
    float R = vR.x, style = vR.y, hot = vR.z;
    vec4 col = vec4(0.0);
    float aa = 0.75 * fwidth(vP.x);
    vec2 ip = vP / vec2(1.0 + vB3.x, 1.0 - vB3.x);
    bool bare = style > 2.5;
    if (!bare) {
      float d = shape(ip, R, style);
      float drop = shape(ip + vec2(0.0, R * 0.13), R, style);
      col = vec4(uShadow, 1.0) * 0.3 * (1.0 - smoothstep(-R * 0.12, R * 0.26, drop));
      vec3 fill = mix(uUnder, uFill, smoothstep(-R, R * 0.1, ip.y));
      fill = mix(fill, uWarm, hot * 0.55);
      vec3 rim = mix(uRim, uHot, smoothstep(0.55, 1.0, hot));
      float edge = R * 0.055;
      fill = mix(fill, rim, smoothstep(-edge - aa, -edge + aa, d) * 0.9);
      if (style > 1.5) {
        // Patience running out, clockwise from the top.
        float b = body(ip, R, style);
        float turn = fract(atan(ip.x, ip.y) / 6.28318 + 1.0);
        float band = smoothstep(R * 0.055 + aa, R * 0.055 - aa, abs(b + R * 0.14));
        fill = mix(fill, uHot, band * (1.0 - smoothstep(hot - 0.004, hot + 0.004, turn)));
      }
      col = over(vec4(fill, 1.0) * (1.0 - smoothstep(-aa, aa, d)), col);
    } else if (vB3.y > 0.0) {
      // Beams turning slowly behind a bright idea.
      float r = length(vP) / (R * 2.2);
      float beam = smoothstep(0.1, 0.5, cos((atan(vP.y, vP.x) + vB3.z * 0.5) * 10.0));
      col = vec4(uGlow, 1.0) * (1.0 - smoothstep(0.35, 1.0, r)) * (0.35 + 0.55 * beam) * vB3.y;
    }
    float s = R * (bare ? 2.45 : 1.98) * max(vB2.y, 0.001);
    float cr = cos(vB2.z), sr = sin(vB2.z);
    vec2 q = vec2(ip.x * cr + ip.y * sr, -ip.x * sr + ip.y * cr) / s;
    vec2 uv = vec2(q.x + 0.5, 0.5 - q.y);
    float c = floor(vB2.x + 0.5);
    if (bare) {
      // White sticker edge, from a blurred copy of the picture.
      float halo = blurred(c, uv, 0.05);
      float drop = blurred(c, uv - vec2(0.0, 0.03), 0.075);
      col = over(vec4(uShadow, 1.0) * 0.34 * smoothstep(0.0, 0.5, drop), col);
      col = over(vec4(1.0) * smoothstep(0.03, 0.14, halo), col);
    }
    vec4 ic = atlas(c, uv, -0.6);
    col = over(vec4(ic.rgb, 1.0) * ic.a, col);
    col *= vB3.w;
    gl_FragColor = vec4(col.rgb / max(col.a, 1e-4), col.a);
    #include <colorspace_fragment>
    gl_FragColor.rgb *= gl_FragColor.a;
  }
`;

class Slot {
  seed = 0;
  used = false;
  /** Bare pictures only follow their actor; a bubble belongs to it. */
  bare = false;
  actor: string | null = null;
  icon: Icon = "chat";
  mood: "want" | "waiting" | "talking" = "want";
  glow = false;
  since = 0;
  iconSince = 0;
  until = Infinity;
  beat = -1;
  wanted = false;
  ax = 0; ay = 0; az = 0;
  // Screen layout, in px.
  px = 0; py = 0; depth = 0; R = 30;
  restX = 0; restY = 0; cx = 0; cy = 0; ox = 0; oy = 0;
  placed = false;
}

export type BeatListener = (actor: string, x: number, y: number, z: number, beat: number) => void;

export class Bubbles {
  readonly mesh: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  /** Called on every syllable of a talking bubble. */
  onBeat: BeatListener | null = null;

  private readonly data = new Float32Array(MAX * STRIDE);
  private readonly buf = new InstancedInterleavedBuffer(this.data, STRIDE, 1);
  private readonly slots: Slot[] = [];
  private readonly byActor = new Map<string, Slot>();
  private readonly order: Slot[] = [];
  private readonly view = new Vector2(1280, 720);
  private readonly viewport = new Vector4();
  private readonly vp = new Matrix4();
  private readonly inverse = new Matrix4();
  private seen: PerspectiveCamera | null = null;

  constructor(atlas: Texture) {
    this.buf.setUsage(DynamicDrawUsage);
    this.view.set(window.innerWidth, window.innerHeight);
    const g = quad();
    for (let i = 0; i < 4; i++) g.setAttribute("b" + i, new InterleavedBufferAttribute(this.buf, 4, i * 4));
    g.instanceCount = 0;
    const m = premultiplied(new ShaderMaterial({
      vertexShader: vertex, fragmentShader: fragment,
      uniforms: {
        uAtlas: { value: atlas }, uView: { value: this.view },
        uFill: { value: lin(C.white) }, uUnder: { value: lin(C.bubbleUnder) }, uRim: { value: lin(C.bubbleRim) },
        uHot: { value: lin(C.coral) }, uWarm: { value: lin(C.blush) }, uShadow: { value: lin(C.shadow) }, uGlow: { value: lin(C.lemon) },
      },
    }));
    m.depthTest = false;
    this.mesh = new Mesh(g, m);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1000;
    this.mesh.onBeforeRender = (r, _scene, cam) => {
      r.getCurrentViewport(this.viewport);
      const dpr = r.getPixelRatio();
      this.view.set(this.viewport.z / dpr, this.viewport.w / dpr);
      this.seen = cam as PerspectiveCamera;
    };
    for (let i = 0; i < MAX; i++) this.slots.push(new Slot());
  }

  clear() {
    for (let i = 0; i < MAX; i++) this.slots[i].used = false;
    this.byActor.clear();
  }

  private take(bare: boolean, time: number): Slot | null {
    for (let i = 0; i < MAX; i++) {
      const s = this.slots[i];
      if (s.used) continue;
      s.used = true;
      s.bare = bare;
      s.since = s.iconSince = time;
      s.until = Infinity;
      s.beat = -1;
      s.mood = "want";
      s.placed = s.glow = false;
      s.ox = s.oy = 0;
      return s;
    }
    return null;
  }

  /** A picture that pops up with no bubble around it, then goes. */
  emote(icon: Icon, at: number, actor: string | null, x: number, y: number, z: number, glow: boolean, hold = 1.5) {
    // One at a time per head: the newest news wins.
    for (let i = 0; i < MAX; i++) {
      const o = this.slots[i];
      if (o.used && o.bare && actor !== null && o.actor === actor && o.until > at) o.until = at;
    }
    const s = this.take(true, at);
    if (!s) return;
    s.icon = icon;
    s.actor = actor;
    s.glow = glow;
    s.until = at + hold;
    s.seed = hash(at, x, z);
    s.ax = x; s.ay = y; s.az = z;
  }

  private sync(actors: ActorView[], time: number, headOf: (a: string) => Vector3 | null) {
    for (let i = 0; i < MAX; i++) this.slots[i].wanted = false;
    for (let i = 0; i < actors.length; i++) {
      const a = actors[i];
      if (!a.want) continue;
      let s = this.byActor.get(a.id) ?? null;
      if (!s || !s.used || s.bare || s.actor !== a.id || s.until !== Infinity) {
        s = this.take(false, time);
        if (!s) continue;
        s.actor = a.id;
        s.seed = (hashString(a.id) % 9973) / 9973;
        s.icon = a.want.icon;
        s.mood = a.want.mood;
        this.byActor.set(a.id, s);
      }
      if (s.mood !== a.want.mood) { s.mood = a.want.mood; s.iconSince = time; s.beat = -1; }
      if (s.icon !== a.want.icon) { s.icon = a.want.icon; s.iconSince = time; }
      s.wanted = true;
    }
    for (let i = 0; i < MAX; i++) {
      const s = this.slots[i];
      if (!s.used) continue;
      if (!s.bare && !s.wanted && s.until === Infinity) s.until = time;
      if (time > s.until + OUT) { s.used = false; continue; }
      const h = s.actor === null ? null : headOf(s.actor);
      if (h) { s.ax = h.x; s.ay = h.y; s.az = h.z; }
    }
  }

  update(dt: number, time: number, actors: ActorView[], camera: { position: Vector3 }, headOf: (a: string) => Vector3 | null) {
    this.sync(actors, time, headOf);
    const given = camera as PerspectiveCamera;
    const cam = given.isPerspectiveCamera ? given : this.seen;
    const order = this.order;
    order.length = 0;
    const W = this.view.x, H = this.view.y;
    const ui = clamp(H / 900, 0.75, 1.35);
    if (cam) {
      cam.updateWorldMatrix(true, false);
      this.inverse.copy(cam.matrixWorld).invert();
      this.vp.multiplyMatrices(cam.projectionMatrix, this.inverse);
    }
    const e = this.vp.elements;
    for (let i = 0; i < MAX; i++) {
      const s = this.slots[i];
      if (!s.used || time < s.since) continue;
      const w = cam ? e[3] * s.ax + e[7] * s.ay + e[11] * s.az + e[15] : 15;
      if (w < 0.3) { s.placed = false; continue; }
      s.depth = w;
      s.px = cam ? ((e[0] * s.ax + e[4] * s.ay + e[8] * s.az + e[12]) / w) * 0.5 * W : 0;
      s.py = cam ? ((e[1] * s.ax + e[5] * s.ay + e[9] * s.az + e[13]) / w) * 0.5 * H : 0;
      // Nearly constant on screen; a close-up gets a slightly larger one.
      s.R = 34 * ui * clamp(Math.pow(15 / Math.max(w, 1), 0.3), 1, 1.5) * (s.bare ? 0.86 : 1);
      // Far ones first, so the nearest is drawn on top.
      let k = order.length;
      order.push(s);
      while (k > 0 && order[k - 1].depth < s.depth) { order[k] = order[k - 1]; k--; }
      order[k] = s;
    }
    this.layout(dt, time, W, H);
    this.write(time);
  }

  private layout(dt: number, time: number, W: number, H: number) {
    const o = this.order, n = o.length;
    for (let i = 0; i < n; i++) {
      const s = o[i];
      let aside = false;
      if (s.bare && s.actor !== null) {
        const b = this.byActor.get(s.actor);
        aside = b !== undefined && b.used && !b.bare && b.actor === s.actor && b.until === Infinity;
      }
      s.restX = aside ? s.R * 2.5 : 0;
      s.restY = aside ? s.R * 1.1 : s.R * (s.bare ? 1.35 : 1.72);
      s.cx = s.px + s.restX;
      s.cy = s.py + s.restY;
    }
    // Neighbours share the space by leaning apart; tails keep pointing home.
    for (let pass = 0; pass < 24; pass++) {
      for (let i = 0; i < n; i++) {
        const a = o[i];
        for (let j = i + 1; j < n; j++) {
          const b = o[j];
          const need = (a.R + b.R) * (a.bare || b.bare ? 1.24 : 1.15);
          let dx = b.cx - a.cx;
          const dy = b.cy - a.cy;
          if (Math.abs(dx) >= need || Math.abs(dy) >= need) continue;
          if (Math.abs(dx) < 2) dx = a.seed < b.seed ? 2 : -2;
          const d = Math.hypot(dx, dy * 0.8);
          if (d >= need) continue;
          const push = ((need - d) * 0.5) / d;
          a.cx -= dx * push; b.cx += dx * push;
          a.cy -= dy * push * 0.5; b.cy += dy * push * 0.5;
        }
        if (pass < 14) {
          a.cx += (a.px + a.restX - a.cx) * 0.06;
          a.cy += (a.py + a.restY - a.cy) * 0.06;
        }
        // Never down over the head it belongs to, never off the edge.
        a.cy = Math.max(a.cy, a.py + a.restY * 0.8);
        if (Math.abs(a.px) < W / 2 && Math.abs(a.py) < H / 2) {
          a.cx = clamp(a.cx, -W / 2 + a.R * 1.3, W / 2 - a.R * 1.3);
          a.cy = Math.min(a.cy, H / 2 - a.R * 1.3);
        }
      }
    }
    const follow = 1 - Math.exp(-14 * Math.max(dt, 0));
    for (let i = 0; i < n; i++) {
      const s = o[i];
      const tx = s.cx - s.px, ty = s.cy - s.py;
      if (!s.placed || time - s.since < 0.04) { s.ox = tx; s.oy = ty; s.placed = true; }
      else { s.ox = lerp(s.ox, tx, follow); s.oy = lerp(s.oy, ty, follow); }
    }
  }

  private write(time: number) {
    const o = this.order, d = this.data;
    for (let i = 0; i < o.length; i++) {
      const s = o[i], k = i * STRIDE;
      const age = time - s.since;
      const leaving = time > s.until;
      const pop = leaving ? springOut(time - s.until, OUT) : springIn(age);
      const ph = s.seed * 40;
      let icon = s.icon, ia = time - s.iconSince, rot = 0, hot = 0, sx = 0, squash = wobble(age, 17, 7) * 0.16;
      let dy = Math.sin(time * 2.3 + ph) * s.R * 0.07;
      let style: number = STYLE.speech;
      if (s.bare) {
        style = STYLE.bare;
        rot = wobble(age, 15, 4) * 0.35;
        dy += smooth(0, 1.4, age) * s.R * 0.3;
      } else if (s.mood === "want") {
        style = STYLE.thought;
        rot = Math.sin(time * 1.5 + ph) * 0.08;
      } else if (s.mood === "waiting") {
        style = STYLE.waiting;
        hot = clamp((time - s.iconSince) / PATIENCE, 0, 1);
        // Impatience comes in shudders, closer together and harder each time.
        const gap = lerp(2.4, 0.75, hot);
        const u = ((time + ph) % gap) / gap;
        const shiver = smooth(0, 0.08, u) * (1 - smooth(0.22, 0.42, u)) * (0.3 + 0.7 * hot);
        sx = Math.sin(time * 46) * s.R * 0.13 * shiver;
        rot = Math.sin(time * 38 + 1) * 0.2 * shiver;
        dy += shiver * s.R * 0.1;
      } else {
        // Simlish: a new picture every beat, the real subject every third.
        const len = 0.62 + 0.16 * s.seed;
        const t = (time + ph) / len, beat = Math.floor(t);
        ia = (t - beat) * len;
        const pick = CHATTER[(hash(beat, s.seed) * CHATTER.length) | 0];
        icon = beat % 3 === 0 ? s.icon : pick === s.icon ? "chat" : pick;
        rot = (hash(beat, s.seed, 3) - 0.5) * 0.3 * Math.exp(-ia * 3);
        squash += wobble(ia, 20, 8) * 0.1;
        dy += wobble(ia, 11, 6) * s.R * 0.16;
        if (beat !== s.beat) {
          s.beat = beat;
          if (this.onBeat && s.actor !== null && !leaving) this.onBeat(s.actor, s.ax, s.ay, s.az, beat);
        }
      }
      d[k] = s.ax; d[k + 1] = s.ay; d[k + 2] = s.az; d[k + 3] = s.R;
      d[k + 4] = s.ox + sx; d[k + 5] = s.oy + dy; d[k + 6] = style; d[k + 7] = hot;
      d[k + 8] = cell(icon);
      d[k + 9] = age < 0.3 && s.mood !== "talking" ? 1 : 0.45 + 0.55 * springIn(ia + 0.02, 1.25);
      d[k + 10] = rot; d[k + 11] = pop;
      d[k + 12] = squash;
      d[k + 13] = s.glow ? smooth(0, 0.2, age) * (1 - smooth(s.until - 0.3, s.until, time)) : 0;
      d[k + 14] = time % 1000; d[k + 15] = leaving ? 1 - smooth(OUT * 0.6, OUT, time - s.until) : 1;
    }
    this.mesh.geometry.instanceCount = o.length;
    this.mesh.visible = o.length > 0;
    this.buf.needsUpdate = true;
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
