// Small seeded maths shared by the effects. Nothing here allocates.
import { DataTexture, FloatType, LinearFilter, RedFormat, Vector3 } from "three";
import type { PerspectiveCamera } from "three";
import { MAP_H, MAP_W } from "../types";
import type { Ground } from "../types";

export const clamp = (x: number, a: number, b: number) => (x < a ? a : x > b ? b : x);
export const smooth = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** 0 to 1 with a springy overshoot; exact 0 before it starts. */
export const springIn = (t: number, speed = 1) => {
  if (t <= 0) return 0;
  const s = t * speed;
  return 1 - Math.exp(-8.5 * s) * Math.cos(17 * s);
};
/** 1 to 0 with a small wind-up first. */
export const springOut = (t: number, dur: number) => {
  const u = clamp(t / dur, 0, 1);
  return Math.max(0, 1 + 1.9 * u * (1 - u) - u * u * u);
};
/** A decaying wobble, for squash and stretch. */
export const wobble = (t: number, freq: number, decay: number) =>
  t < 0 ? 0 : Math.exp(-decay * t) * Math.sin(freq * t);

export function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}
/** One number in 0..1 from up to three numbers. */
export function hash(a: number, b = 0, c = 0): number {
  let h = Math.imul((a * 1000) | 0, 374761393) ^ Math.imul((b * 1000) | 0, 668265263) ^ Math.imul((c * 1000) | 0, 1274126177);
  h = Math.imul(h ^ (h >>> 15), 2246822519);
  h = Math.imul(h ^ (h >>> 13), 3266489917);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export class Rng {
  private s = 1;
  seed(n: number) { this.s = n | 0; }
  next(): number {
    this.s = (this.s + 0x6d2b79f5) | 0;
    let t = Math.imul(this.s ^ (this.s >>> 15), 1 | this.s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  range(a: number, b: number) { return a + (b - a) * this.next(); }
  sign() { return this.next() < 0.5 ? -1 : 1; }
}

/** Where the camera is and what it can see, for things staged for the viewer. */
export class View {
  readonly pos = new Vector3(0, 7, 14);
  readonly right = new Vector3(1, 0, 0);
  readonly up = new Vector3(0, 1, 0);
  readonly forward = new Vector3(0, -0.4, -0.9);
  /** Half the height and width of the picture at distance 1. */
  tall = 0.27;
  wide = 0.47;
  /** Distance along the view to the ground it looks at. */
  reach = 15;

  read(camera: { position: Vector3 }, groundY: number) {
    const cam = camera as PerspectiveCamera;
    this.pos.copy(cam.position);
    if (!cam.isPerspectiveCamera) return;
    cam.updateWorldMatrix(true, false);
    const e = cam.matrixWorld.elements;
    this.right.set(e[0], e[1], e[2]);
    this.up.set(e[4], e[5], e[6]);
    this.forward.set(-e[8], -e[9], -e[10]);
    this.tall = Math.tan((cam.fov * Math.PI) / 360);
    this.wide = this.tall * cam.aspect;
    this.reach = clamp(this.forward.y < -0.05 ? (this.pos.y - groundY) / -this.forward.y : 24, 5, 26);
  }
  /** The world point at a place in the picture (-1..1 each way) and a depth. */
  point(out: Vector3, nx: number, ny: number, depth: number): Vector3 {
    return out.copy(this.pos).addScaledVector(this.forward, depth)
      .addScaledVector(this.right, nx * this.wide * depth).addScaledVector(this.up, ny * this.tall * depth);
  }
}

const PER_TILE = 2;
/** Ground height for the shaders, two samples per tile. */
export function heightTexture(ground: Ground): DataTexture {
  const w = MAP_W * PER_TILE, h = MAP_H * PER_TILE;
  const data = new Float32Array(w * h);
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      data[j * w + i] = ground.heightAt((i + 0.5) / PER_TILE - MAP_W / 2, (j + 0.5) / PER_TILE - MAP_H / 2);
    }
  }
  const t = new DataTexture(data, w, h, RedFormat, FloatType);
  t.minFilter = t.magFilter = LinearFilter;
  t.needsUpdate = true;
  return t;
}
export const HEIGHT_GLSL = /* glsl */ `
  uniform sampler2D uHeight;
  float ground(vec2 xz) { return texture2D(uHeight, xz / vec2(${MAP_W}.0, ${MAP_H}.0) + 0.5).r; }
`;
