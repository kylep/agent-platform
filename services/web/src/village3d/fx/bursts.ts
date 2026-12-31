// What each cue looks like in the world. One function per kind of moment,
// each a short score for the particle brush.
import { Vector3 } from "three";
import type { Cue, Ground, Icon, SceneModel } from "../types";
import { C, CONFETTI } from "./palette";
import { ENV, MODE } from "./particles";
import type { Particles } from "./particles";
import { Rng, clamp, hash, hashString, lerp } from "./util";
import type { View } from "./util";

const TAU = Math.PI * 2;
/** Big soft lights cover many pixels; only one set of them burns at a time. */
const LIGHTS = 3.4;

/** How long a present is in the air, for a given distance. */
export const giftTime = (distance: number) => clamp(0.65 + distance * 0.09, 0.75, 1.5);

/** The finale is planned in short steps, so it can follow the camera. */
export const PARTY = { step: 0.25, length: 20 } as const;
const ROCKETS = [C.pink, C.sky, C.gold, C.lime, C.violet, C.coral, C.white] as const;
/** Slow start, a breather, then everything at once. */
const rocketsAt = (t: number, k: number) => (t < 1 ? 0 : t > 16 ? (t < 19 ? 1 : 0) : t > 8.2 && t < 9.8 ? 0 : k % (t < 8 ? 4 : 3) === 0 ? 1 : 0);

/** The colour of the crumbs a material leaves behind. */
const crumb = (icon: Icon | undefined): number => {
  switch (icon) {
    case "wood": return C.bark;
    case "stone": return C.stone;
    case "clay": return C.clay;
    case "seeds": return C.woodLight;
    case "rope": return C.straw;
    case "reeds": return C.reed;
    default: return C.wood;
  }
};

export class Bursts {
  private readonly p: Particles;
  private readonly ground: Ground;
  private readonly r = new Rng();
  private readonly at = new Vector3();
  private lightsOut = -1e6;
  /** Told of each rocket: where, how long until it opens, and a seed. */
  onRocket: ((x: number, z: number, delay: number, seed: number) => void) | null = null;
  constructor(p: Particles, ground: Ground) { this.p = p; this.ground = ground; }

  clear() { this.lightsOut = -1e6; }

  /** `hx, hy, hz` is just above the head of whoever did it; `to` is the other's head. */
  play(cue: Cue, hx: number, hy: number, hz: number, to: Vector3 | null, view: View, act: SceneModel["act"]) {
    const { x, z } = cue, y = this.ground.heightAt(x, z);
    this.p.now = cue.at;
    this.r.seed(hashString(cue.type) ^ ((hash(cue.at, x, z) * 4294967296) | 0));
    switch (cue.type) {
      case "pickup": this.dust(x, y, z, 7, 0.75); this.leaves(x, y, z, 6, cue.icon); break;
      case "drop": this.dust(x, y, z, 8, 0.8); this.crumbs(x, y, z, 5, crumb(cue.icon)); break;
      case "planted": this.crumbs(x, y, z, 9, C.soil); this.leaves(x, y, z, 3, "reeds"); this.twinkles(x, y + 0.5, z, 4, 0.5, C.lemon, 0.25); break;
      case "piece_placed": this.thunk(x, y, z, cue.icon); break;
      case "project_started": this.started(x, y, z); break;
      case "built": this.celebrate(x, y, z); break;
      case "harvest": this.harvest(x, y, z); break;
      case "ripe": this.halo(x, y, z, C.gold, 1.5); this.twinkles(x, y + 0.6, z, 7, 0.7, C.yellow, 0.8); break;
      case "meet": this.hearts(x, Math.max(hy, y + 1.2), z, 7); break;
      case "accepted": this.hearts(hx, hy, hz, 4); this.twinkles(hx, hy, hz, 4, 0.5, C.lemon, 0.3); break;
      case "talk": this.notes(hx, hy, hz, 2); break;
      case "invite": this.notes(hx, hy, hz, 4); break;
      case "declined": this.sigh(hx, hy, hz); break;
      case "blocked": case "refused": this.steam(hx, hy, hz, 4); break;
      case "failed": this.steam(hx, hy, hz, 3); this.dust(x, y, z, 6, 0.7); break;
      case "guess": this.crumbs(x, y, z, 7, C.soil); this.dust(x, y, z, 5, 0.6); break;
      case "guess_right": this.halo(x, y, z, C.green, 1.8); this.starPop(hx, hy, hz, 6, C.yellow); break;
      case "guess_wrong": this.sigh(hx, hy, hz); break;
      case "idea": this.starPop(hx, hy + 0.4, hz, 7, C.yellow); break;
      case "tool_broken": this.snap(x, y + 0.8, z); this.steam(hx, hy, hz, 2); break;
      case "repaired": this.halo(x, y, z, C.teal, 1.9); this.twinkles(x, y + 0.7, z, 9, 0.8, C.white, 0.7); break;
      case "wish": this.wish(hx, hy, hz); break;
      case "wish_granted": this.granted(x, y, z); break;
      case "gift": this.gift(hx, hy, hz, to); break;
      case "prize": this.prize(x, y, z); break;
      case "act": this.wave(view, act); break;
      case "party": this.celebrate(x, y, z); break;
      case "rain_soon": this.gust(x, y, z); break;
      case "rain_start": this.firstDrops(x, z); break;
      case "rain_stop": this.rainbow(x, y, z); break;
      case "moment": this.halo(x, y, z, C.pink, 2.2); this.petals(x, y + 2.4, z, 12); break;
      case "open": this.sunrise(x, y, z); break;
      case "close": this.nightfall(x, y, z); break;
    }
  }

  /** A little kick of dust at a running heel. */
  heel(at: number, x: number, z: number, side: number) {
    const p = this.p;
    p.now = at;
    p.use("puff", C.dust, 0.1, 0.5);
    p.end = 0.32; p.env = ENV.puff; p.drag = 3; p.alpha = 0.9;
    p.put(x, this.ground.heightAt(x, z) + 0.08, z, 0, 0.5, 0, 0, side);
  }

  /** A sleeper's Z drifting up. */
  snore(at: number, x: number, y: number, z: number, k: number) {
    const p = this.p;
    p.now = at;
    p.use("zed", C.sky, 0.22, 2.6);
    p.end = 0.55; p.drag = 0.3; p.spin = k ? 0.16 : -0.16;
    p.put(x, y, z, k ? 0.24 : 0.1, 0.5, 0.05, 0, k ? -0.3 : 0.25);
  }

  flagRight(at: number, x: number, y: number, z: number) {
    this.p.now = at;
    this.r.seed((hash(at, x, z) * 4294967296) | 0);
    this.halo(x, y, z, C.lime, 1.7);
    this.starPop(x, y + 1, z, 7, C.yellow);
    this.confetti(x, y + 0.9, z, 16, 2.6, 0.12);
  }
  flagWrong(at: number, x: number, y: number, z: number, dx: number, dz: number) {
    this.p.now = at + 0.62;
    this.r.seed((hash(at, x, z) * 4294967296) | 0);
    this.dust(x + dx * 0.9, y, z + dz * 0.9, 6, 0.6);
  }

  private dust(x: number, y: number, z: number, n: number, reach: number) {
    const { p, r } = this;
    const a0 = r.range(0, TAU);
    for (let i = 0; i < n; i++) {
      const a = a0 + (i / n) * TAU + r.range(-0.25, 0.25), v = reach * r.range(2.6, 3.8);
      p.use("puff", i % 3 ? C.dust : C.dustShade, 0.16, r.range(0.55, 0.85));
      p.end = r.range(0.36, 0.56); p.env = ENV.puff; p.drag = 4.5; p.gravity = -0.7; p.spin = r.range(-0.5, 0.5);
      p.put(x + Math.cos(a) * 0.15, y + 0.12, z + Math.sin(a) * 0.15, Math.cos(a) * v, r.range(0.2, 0.9), Math.sin(a) * v, 0, r.range(-0.4, 0.4));
    }
  }
  private leaves(x: number, y: number, z: number, n: number, icon?: Icon) {
    const { p, r } = this;
    for (let i = 0; i < n; i++) {
      const a = r.range(0, TAU), v = r.range(0.7, 1.7), chip = i % 3 === 2;
      p.use(chip ? "shard" : "leafS", chip ? crumb(icon) : i % 2 ? C.leaf : C.orange, chip ? 0.17 : r.range(0.26, 0.36), r.range(1.3, 1.9));
      p.mode = MODE.tumble; p.drag = 1.6; p.gravity = 3.6; p.spin = r.range(-3, 3);
      p.put(x, y + 0.35, z, Math.cos(a) * v, r.range(2.6, 3.9), Math.sin(a) * v, r.range(0, 0.06), r.range(0, TAU));
    }
  }
  private crumbs(x: number, y: number, z: number, n: number, col: number) {
    const { p, r } = this;
    for (let i = 0; i < n; i++) {
      const a = r.range(0, TAU), v = r.range(0.6, 1.8);
      p.use(i % 2 ? "shard" : "dot", col, r.range(0.1, 0.19), r.range(0.5, 0.75));
      p.gravity = 11; p.spin = r.range(-8, 8);
      p.put(x, y + 0.15, z, Math.cos(a) * v, r.range(2.2, 3.6), Math.sin(a) * v, 0, r.range(0, TAU));
    }
  }
  private halo(x: number, y: number, z: number, col: number, size: number) {
    const p = this.p;
    p.use("ring", col, 0.3, 0.75);
    p.end = size * 1.5; p.env = ENV.grow; p.mode = MODE.flat;
    p.put(x, y, z, 0, 0, 0);
    p.use("glow", col, size * 0.6, 0.7);
    p.end = size * 1.5; p.env = ENV.grow; p.mode = MODE.flat; p.alpha = 0.7;
    p.put(x, y, z, 0, 0, 0);
  }
  private twinkles(x: number, y: number, z: number, n: number, reach: number, col: number, spread: number) {
    const { p, r } = this;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU + r.range(-0.4, 0.4), q = reach * r.range(0.6, 1.15);
      p.use("spark", i % 2 ? col : C.white, r.range(0.3, 0.55), r.range(0.5, 0.85));
      p.env = ENV.twinkle; p.spin = 0.8;
      p.put(x + Math.cos(a) * q, y + r.range(-0.4, 0.7) * reach, z + Math.sin(a) * q, 0, 0.35, 0, r.range(0, spread));
    }
  }
  /** Stars thrown outwards that hang for a beat, then blink out. */
  private starPop(x: number, y: number, z: number, n: number, col: number) {
    const { p, r } = this;
    const a0 = r.range(0, TAU);
    for (let i = 0; i < n; i++) {
      const a = a0 + (i / n) * TAU, v = r.range(3.2, 4.4);
      p.use("star5", i % 2 ? col : C.white, r.range(0.28, 0.44), r.range(0.65, 0.95));
      p.drag = 4.6; p.gravity = 1.6; p.spin = r.range(-4, 4);
      p.put(x, y, z, Math.cos(a) * v, Math.sin(a) * v * 0.8 + 1, Math.sin(a + 1) * v * 0.35, 0, r.range(0, TAU));
    }
  }
  private hearts(x: number, y: number, z: number, n: number) {
    const { p, r } = this;
    for (let i = 0; i < n; i++) {
      p.use("heartS", i % 3 === 0 ? C.red : i % 3 === 1 ? C.pink : C.blush, r.range(0.3, 0.54), r.range(1.2, 1.7));
      p.drag = 1.5; p.gravity = -0.7; p.spin = r.range(-0.4, 0.4);
      p.put(x + r.range(-0.25, 0.25), y + 0.1, z + r.range(-0.1, 0.1), ((i + 0.5) / n - 0.5) * 5, r.range(1.7, 3.1), 0, i * 0.09, r.range(-0.35, 0.35));
    }
  }
  private notes(x: number, y: number, z: number, n: number) {
    const { p, r } = this;
    for (let i = 0; i < n; i++) {
      p.use("noteS", i % 2 ? C.sky : C.violet, 0.44, 1.2);
      p.drag = 1.2; p.gravity = -0.5; p.spin = r.range(-0.5, 0.5);
      p.put(x, y + 0.1, z, r.range(0.5, 1) * (i % 2 ? 1 : -1), r.range(0.9, 1.4), 0, i * 0.16, r.range(-0.3, 0.3));
    }
  }
  /** Steam from both ears. */
  private steam(x: number, y: number, z: number, n: number) {
    const { p, r } = this;
    for (let i = 0; i < n * 2; i++) {
      const s = i % 2 ? 1 : -1, row = i >> 1;
      p.use("steam", C.steam, 0.2, 0.85);
      p.end = 0.55 + row * 0.05; p.env = ENV.puff; p.drag = 3; p.gravity = -1.6; p.spin = -s * 0.7;
      p.put(x + s * 0.35, y - 0.35, z, s * r.range(2, 2.7), r.range(0.5, 1), 0.2, row * 0.17, r.range(-0.4, 0.4));
    }
  }
  private sigh(x: number, y: number, z: number) {
    const p = this.p;
    p.use("steam", C.stoneLight, 0.16, 1);
    p.end = 0.5; p.env = ENV.puff; p.drag = 1.8; p.gravity = 0.4;
    p.put(x + 0.35, y - 0.5, z + 0.15, 1.1, -0.2, 0.2);
    p.use("drop", C.sky, 0.24, 0.8);
    p.gravity = 4;
    p.put(x - 0.42, y - 0.1, z + 0.1, -0.5, 0.8, 0, 0.1);
  }

  private thunk(x: number, y: number, z: number, icon?: Icon) {
    const { p, r } = this;
    // Impact: a hard white star for a few frames, then a squashed dust ring.
    p.use("rays", C.white, 1.1, 0.24);
    p.end = 2; p.env = ENV.grow;
    p.put(x, y + 0.5, z, 0, 0, 0, 0, r.range(0, TAU));
    p.use("ring", C.white, 0.4, 0.42);
    p.end = 2.5; p.env = ENV.grow; p.mode = MODE.flat;
    p.put(x, y, z, 0, 0, 0);
    this.dust(x, y, z, 10, 1.05);
    this.crumbs(x, y + 0.2, z, 5, crumb(icon));
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * TAU + r.range(-0.3, 0.3), v = r.range(2.6, 3.6);
      p.use("spark", i % 2 ? C.yellow : C.white, r.range(0.36, 0.6), r.range(0.55, 0.85));
      p.env = ENV.twinkle; p.drag = 4.5;
      p.put(x, y + 0.6, z, Math.cos(a) * v, r.range(1.5, 3.4), Math.sin(a) * v * 0.6, 0.05 + r.range(0, 0.12));
    }
  }
  private started(x: number, y: number, z: number) {
    const { p, r } = this;
    this.halo(x, y, z, C.sky, 2.6);
    this.dust(x, y, z, 8, 1);
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * TAU;
      p.use("spark", i % 2 ? C.sky : C.white, 0.42, 0.9);
      p.env = ENV.twinkle; p.drag = 1.2;
      p.put(x + Math.cos(a) * 1.15, y + 0.15, z + Math.sin(a) * 1.15, 0, r.range(1.6, 2.2), 0, i * 0.05);
    }
  }
  private confetti(x: number, y: number, z: number, n: number, power: number, delay: number, lean = 0) {
    const { p, r } = this;
    for (let i = 0; i < n; i++) {
      const a = r.range(0, TAU), v = power * Math.sqrt(r.next()) * 0.62;
      const kind = i % 7 === 0 ? "streamer" : i % 5 === 0 ? "dot" : "rect";
      p.use(kind, CONFETTI[(r.next() * CONFETTI.length) | 0], kind === "streamer" ? 0.36 : kind === "dot" ? 0.15 : r.range(0.17, 0.25), r.range(2.2, 3.7));
      p.mode = MODE.tumble; p.drag = 1.9; p.gravity = 3.4; p.spin = r.range(-3, 3);
      p.put(x, y, z, Math.cos(a) * v + lean, power * r.range(0.75, 1.35), Math.sin(a) * v, delay + r.range(0, 0.1), r.range(0, TAU));
    }
  }
  private firework(x: number, y: number, z: number, col: number, delay: number, n: number) {
    const { p, r } = this;
    p.use("glow", col, 0.6, 0.45);
    p.end = 3; p.env = ENV.grow; p.alpha = 0.8; p.add = 0.4;
    p.put(x, y, z, 0, 0, 0, delay);
    for (let ring = 0; ring < 2; ring++) {
      const m = ring ? n >> 1 : n, v = ring ? 3.4 : 6.4;
      for (let i = 0; i < m; i++) {
        const a = (i / m) * TAU + ring * 0.2;
        p.use(ring ? "star5" : "drop", ring ? C.white : col, ring ? 0.26 : 0.2, r.range(0.8, 1.05));
        p.end = p.size * 0.7; p.mode = ring ? MODE.face : MODE.streak; p.drag = 3.4; p.gravity = 2.2; p.spin = ring ? 3 : 0;
        p.put(x, y, z, Math.cos(a) * v, Math.sin(a) * v, r.range(-1, 1), delay);
      }
    }
  }
  private celebrate(x: number, y: number, z: number) {
    const { p, r } = this;
    // Light first: a flash, slow rays behind the new thing, three rings.
    if (p.now > this.lightsOut) {
      this.lightsOut = p.now + LIGHTS;
      this.lights(x, y, z);
    }
    for (let i = 0; i < 3; i++) {
      p.use("ring", i === 0 ? C.white : i === 1 ? C.gold : C.pink, 0.5, 0.95);
      p.end = 6.5 - i * 0.9; p.env = ENV.grow; p.mode = MODE.flat;
      p.put(x, y, z, 0, 0, 0, i * 0.15);
    }
    this.dust(x, y, z, 16, 2);
    this.confetti(x, y + 0.9, z, 80, 7, 0.06);
    this.confetti(x - 1.3, y + 0.3, z + 0.4, 36, 7.4, 0.32, -1.6);
    this.confetti(x + 1.3, y + 0.3, z + 0.4, 36, 7.4, 0.42, 1.6);
    this.starPop(x, y + 1.4, z, 12, C.gold);
    this.firework(x - 2.1, y + 4.1, z - 0.6, C.pink, 0.55, 20);
    this.firework(x + 2.2, y + 4.6, z - 0.6, C.sky, 0.95, 20);
    this.firework(x + 0.1, y + 5.4, z - 0.9, C.gold, 1.35, 24);
    for (let i = 0; i < 18; i++) {
      p.use("spark", i % 3 ? C.white : C.yellow, r.range(0.45, 0.9), r.range(0.5, 0.9));
      p.env = ENV.twinkle; p.spin = 0.7;
      p.put(x + r.range(-1.7, 1.7), y + r.range(0.3, 2.6), z + r.range(0.2, 1.2), 0, 0.2, 0, 0.3 + i * 0.13);
    }
  }
  private lights(x: number, y: number, z: number) {
    const p = this.p;
    p.use("rays", C.cream, 8, 3.4);
    p.end = 10.5; p.env = ENV.fade; p.spin = 0.22; p.add = 0.3;
    p.put(x, y + 1.3, z, 0, 0, 0);
    p.use("rays", C.lemon, 5.5, 3);
    p.end = 7.5; p.env = ENV.fade; p.spin = -0.3; p.add = 0.2;
    p.put(x, y + 1.3, z, 0, 0, 0, 0.1, 0.3);
    p.use("glow", C.white, 1.5, 0.5);
    p.end = 6.5; p.env = ENV.grow; p.add = 0.4;
    p.put(x, y + 1, z, 0, 0, 0);
  }
  /** A present flies over in an arc and bursts open into hearts. */
  private gift(x: number, y: number, z: number, to: Vector3 | null) {
    const { p, r } = this;
    const tx = to ? to.x : x, ty = to ? to.y : y + 0.5, tz = to ? to.z : z;
    const T = giftTime(Math.hypot(tx - x, tz - z)), g = 9, y0 = y - 0.1;
    const vx = (tx - x) / T, vy = (ty + 0.1 - y0) / T + 0.5 * g * T, vz = (tz - z) / T;
    p.use("gift", C.white, 0.9, T + 0.04);
    p.env = ENV.hold; p.gravity = g; p.spin = (vx < 0 ? 1 : -1) * (TAU / T) * (to ? 1 : 0);
    p.put(x, y0, z, vx, vy, vz);
    for (let i = 1; i < 16; i++) {
      const t = (i / 16) * T;
      p.use("spark", i % 2 ? C.lemon : C.white, r.range(0.28, 0.5), 0.6);
      p.env = ENV.twinkle; p.gravity = 0.8;
      p.put(x + vx * t + r.range(-0.12, 0.12), y0 + vy * t - 0.5 * g * t * t + r.range(-0.12, 0.12), z + vz * t, 0, 0, 0, t);
    }
    const at = p.now;
    p.now = at + T;
    this.starPop(tx, ty + 0.1, tz, 10, C.gold);
    this.hearts(tx, ty, tz, 8);
    this.confetti(tx, ty, tz, 18, 3, 0);
    p.now = at;
  }
  /** Something rare: a soft shaft of light and slow glints. */
  private prize(x: number, y: number, z: number) {
    const { p, r } = this;
    p.use("shaft", C.gold, 2.7, 6.5);
    p.end = 3.1; p.env = ENV.fade; p.mode = MODE.shaft; p.add = 0.1;
    p.put(x, y, z, 0, 0, 0);
    p.use("shaft", C.cream, 1.5, 5.8);
    p.end = 1.2; p.env = ENV.fade; p.mode = MODE.shaft; p.add = 0.35;
    p.put(x, y, z, 0, 0, 0, 0.3);
    for (let i = 0; i < 4; i++) {
      p.use("ring", i % 2 ? C.white : C.gold, 0.4, 1.9);
      p.end = 3; p.env = ENV.grow; p.mode = MODE.flat; p.alpha = 0.8;
      p.put(x, y, z, 0, 0, 0, i * 1.2);
    }
    for (let i = 0; i < 30; i++) {
      const a = i * 2.4, q = r.range(0.25, 0.95);
      p.use("spark", i % 3 ? C.lemon : C.white, r.range(0.28, 0.66), r.range(1, 1.6));
      p.env = ENV.twinkle; p.spin = 0.5;
      p.put(x + Math.cos(a) * q, y + r.range(0.1, 1), z + Math.sin(a) * q, 0, r.range(0.5, 1), 0, i * 0.16);
    }
  }
  /** A new part of the day: petals and a few birds cross the picture. */
  private wave(view: View, act: SceneModel["act"]) {
    const { p, r, at } = this;
    const a = act === "finale" ? C.amber : act === "middle" ? C.lime : C.pink;
    const b = act === "finale" ? C.coral : C.white;
    for (let i = 0; i < 64; i++) {
      const depth = view.reach * r.range(0.45, 1.15), nx = r.range(-1.55, -1.02);
      view.point(at, nx, r.range(-0.5, 1.25), depth);
      const v = (view.wide * depth * 2.6) / r.range(3.2, 4.4);
      p.use(act === "middle" && i % 3 ? "leafS" : "petal", i % 3 ? a : b, r.range(0.022, 0.034) * depth, r.range(3.8, 5));
      p.end = p.size; p.env = ENV.hold; p.mode = MODE.tumble; p.gravity = 0.12; p.spin = r.range(-2, 2);
      p.put(at.x, at.y, at.z, view.right.x * v, view.right.y * v + r.range(-0.3, 0.3), view.right.z * v, (i / 64) * 1.7 + r.range(0, 0.25), r.range(0, TAU));
    }
    for (let i = 0; i < 7; i++) {
      // A loose arrowhead, the leader first.
      const row = (i + 1) >> 1, side = i % 2 ? 1 : -1, depth = view.reach * 0.62;
      view.point(at, -1.15 - row * 0.1, 0.42 + side * row * 0.11 + r.range(-0.02, 0.02), depth);
      const v = (view.wide * depth * 2.7) / 4.4;
      p.use("bird", C.white, 0.052 * depth, 5.6);
      p.env = ENV.hold; p.mode = MODE.flap;
      p.put(at.x, at.y, at.z, view.right.x * v + view.up.x * 0.14, view.right.y * v + view.up.y * 0.14, view.right.z * v + view.up.z * 0.14, 0.35, r.range(-0.12, 0.12));
    }
  }

  /**
   * One step of the finale. Lanterns belong to the village; rockets, paper and
   * streamers are staged for wherever the camera is, so no shot misses them.
   */
  party(start: number, k: number, x: number, z: number, view: View) {
    const { p, r, at } = this;
    const t = k * PARTY.step;
    p.now = start + t;
    r.seed((hash(start, k, 11) * 4294967296) | 0);
    if (rocketsAt(t, k)) {
      const depth = view.reach * r.range(0.46, 0.66), side = k % 2 ? 1 : -1;
      this.rocket(view, side * r.range(0.12, 0.8), r.range(0.3, 0.74), depth, (hash(k, 3) * 6) | 0, ROCKETS[(k * 5) % ROCKETS.length], ROCKETS[(k * 3 + 2) % ROCKETS.length], t > 16 ? 0.85 : 1);
    }
    // Lanterns let go two at a time, all round the party.
    if (t >= 0.5 && t < 14.5) {
      for (let i = 0; i < (k % 2 ? 1 : 2); i++) {
        const a = r.range(0, TAU), q = 2.5 + 8 * Math.sqrt(r.next()), lx = x + Math.cos(a) * q, lz = z + Math.sin(a) * q;
        p.use("lantern", C.white, r.range(0.8, 1.25), r.range(9, 12));
        p.env = ENV.hold; p.mode = MODE.drift; p.gravity = -0.07;
        p.put(lx, this.ground.heightAt(lx, lz) + 0.7, lz, r.range(-0.1, 0.25), r.range(0.45, 0.75), r.range(-0.12, 0.12), r.range(0, 0.25), r.range(-0.12, 0.12));
      }
    }
    // Every four seconds a curtain of paper comes down across the picture...
    if (k % 16 < 6 && t < 18) {
      for (let i = 0; i < 14; i++) {
        const depth = view.reach * r.range(0.4, 0.95);
        view.point(at, r.range(-1.1, 1.1), r.range(1.05, 1.3), depth);
        p.use(i % 5 === 0 ? "dot" : "rect", CONFETTI[(r.next() * CONFETTI.length) | 0], r.range(0.016, 0.024) * depth, r.range(4, 5.4));
        p.mode = MODE.tumble; p.env = ENV.hold; p.drag = 1.6; p.gravity = 2.7; p.spin = r.range(-3, 3);
        p.put(at.x, at.y, at.z, r.range(-0.5, 0.5), -1, r.range(-0.5, 0.5), r.range(0, 0.25), r.range(0, TAU));
      }
    }
    // ...and between the curtains, streamers shoot up from both corners.
    if (k % 16 === 9 || k % 16 === 11) {
      const side = k % 16 === 9 ? -1 : 1;
      for (let i = 0; i < 26; i++) {
        const depth = view.reach * r.range(0.55, 0.8), power = view.tall * depth * r.range(2.6, 5.2), lean = -side * r.range(0.15, 0.75) * power;
        view.point(at, side * 1.05, -0.95, depth);
        at.y = Math.max(at.y, this.ground.heightAt(at.x, at.z) + 0.2);
        p.use(i % 3 ? "streamer" : "star5", CONFETTI[i % CONFETTI.length], (i % 3 ? 0.055 : 0.03) * depth, r.range(2.2, 3.4));
        p.mode = MODE.tumble; p.drag = 1.7; p.gravity = 3.2; p.spin = r.range(-2.5, 2.5);
        p.put(at.x, at.y, at.z, view.right.x * lean + view.up.x * power, view.right.y * lean + view.up.y * power, view.right.z * lean + view.up.z * power, r.range(0, 0.2), r.range(0, TAU));
      }
    }
  }

  /** A streak climbs, stops, and opens into a picture facing the viewer. */
  private rocket(view: View, nx: number, ny: number, depth: number, shape: number, col: number, trim: number, scale: number) {
    const { p, r, at } = this;
    view.point(at, nx, ny, depth);
    at.y = Math.max(at.y, this.ground.heightAt(at.x, at.z) + 2);
    const { x, y, z } = at, R = view.right, U = view.up;
    const rise = 0.5;
    this.onRocket?.(x, z, rise, p.now);
    const size = view.tall * depth * scale;
    for (let i = 0; i < 9; i++) {
      const u = i / 8, e = 1 - (1 - u) * (1 - u);
      p.use("spark", i % 2 ? C.lemon : C.white, size * (0.05 + 0.05 * u), 0.42);
      p.env = ENV.twinkle;
      p.put(x, y - (1 - e) * size * 0.95, z, 0, 0, 0, u * rise);
    }
    p.use("glow", col, size * 0.3, 0.5);
    p.end = size * 1.15; p.env = ENV.grow; p.alpha = 0.75; p.add = 0.4;
    p.put(x, y, z, 0, 0, 0, rise);
    const willow = shape === 4, n = shape === 1 ? 40 : 30, drag = willow ? 2.2 : 3.4;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU + 0.1;
      let c = Math.cos(a), s = Math.sin(a), q = 0.52;
      if (shape === 1) {
        const h = Math.sin(a);
        c = h * h * h * 1.05;
        s = (13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a)) / 15.5;
      } else if (shape === 2) q *= 0.62 + 0.38 * Math.abs(1 - ((i / n) * 10) % 2);
      else if (shape === 3) q *= i % 2 ? 1 : 0.58;
      else if (willow) q *= lerp(0.6, 1.1, r.next());
      const v = q * size * drag, plain = shape === 1 || shape === 2;
      p.use(plain ? "dot" : "drop", shape === 3 && i % 2 ? trim : willow ? C.gold : col, size * (plain ? 0.075 : 0.095), willow ? r.range(1.5, 2) : r.range(1.15, 1.4));
      p.end = p.size * 0.6; p.mode = plain ? MODE.face : MODE.streak; p.env = ENV.hold; p.drag = drag; p.gravity = willow ? 2.2 : 0.7;
      p.put(x, y, z, (R.x * c + U.x * s) * v, (R.y * c + U.y * s) * v, (R.z * c + U.z * s) * v, rise);
      // It goes out in glitter, exactly where the sparks have got to.
      if (i % 2 === 0) {
        p.use("spark", i % 4 ? C.white : trim, size * r.range(0.1, 0.19), r.range(0.45, 0.8));
        p.env = ENV.twinkle; p.gravity = 0.5;
        p.put(x + (R.x * c + U.x * s) * q * size, y + (R.y * c + U.y * s) * q * size - (willow ? 0.7 : 0.15), z + (R.z * c + U.z * s) * q * size, 0, 0, 0, rise + 0.95 + r.range(0, 0.35));
      }
    }
  }
  private harvest(x: number, y: number, z: number) {
    const p = this.p;
    this.crumbs(x, y, z, 9, C.soil);
    this.dust(x, y, z, 7, 0.8);
    this.halo(x, y, z, C.gold, 1.8);
    for (let i = 0; i < 3; i++) {
      p.use("carrot", C.white, 0.72, 1.15);
      p.gravity = 9; p.spin = (i - 1) * -2.6;
      p.put(x + (i - 1) * 0.2, y + 0.3, z, (i - 1) * 1.5, 5.2 - Math.abs(i - 1) * 0.5, 0.3, i * 0.07, (i - 1) * 0.3);
    }
    this.leaves(x, y, z, 6, "reeds");
    this.twinkles(x, y + 1, z, 7, 0.8, C.yellow, 0.4);
  }
  private snap(x: number, y: number, z: number) {
    const { p, r } = this;
    p.use("rays", C.amber, 0.9, 0.28);
    p.end = 1.9; p.env = ENV.grow;
    p.put(x, y, z, 0, 0, 0);
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * TAU;
      p.use("shard", i % 2 ? C.stoneLight : C.bark, r.range(0.16, 0.3), r.range(0.8, 1.1));
      p.gravity = 9; p.spin = r.range(-12, 12);
      p.put(x, y, z, Math.cos(a) * r.range(1.4, 2.6), r.range(2.4, 4.2), Math.sin(a) * 1.6, 0, a);
    }
  }
  private wish(x: number, y: number, z: number) {
    const { p, r } = this;
    // Glitter winds up round the star that pops above the head.
    for (let i = 0; i < 16; i++) {
      const u = i / 15, a = u * 7;
      p.use("spark", i % 2 ? C.lemon : C.violet, 0.62 - u * 0.14, 0.8);
      p.env = ENV.twinkle;
      p.put(x + Math.cos(a) * (0.45 + u * 0.35), y + 0.2 + u * 2.3, z + Math.sin(a) * 0.3, 0, -0.3, 0, u * 0.95 + r.range(0, 0.04));
    }
  }
  private granted(x: number, y: number, z: number) {
    const { p, r } = this;
    this.halo(x, y, z, C.violet, 2.8);
    // A shooting star comes in from the side and bursts.
    for (let i = 0; i < 14; i++) {
      const u = i / 13, last = i === 13;
      p.use(last ? "star5" : "spark", i % 2 ? C.lemon : C.white, last ? 0.9 : 0.4 + u * 0.45, 0.6);
      p.env = last ? ENV.pop : ENV.twinkle;
      p.put(x - 4 * (1 - u), y + 1.4 + 3.4 * (1 - u), z, 0, -0.2, 0, u * 0.35);
    }
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * TAU, v = r.range(3.2, 5);
      p.use("star5", i % 3 === 0 ? C.pink : i % 3 === 1 ? C.yellow : C.violet, r.range(0.36, 0.58), r.range(0.9, 1.3));
      p.drag = 3; p.gravity = 2; p.spin = r.range(-4, 4);
      p.put(x, y + 1.3, z, Math.cos(a) * v, Math.sin(a) * v + 1.2, r.range(-1, 1), 0.38, a);
    }
    this.twinkles(x, y + 1.2, z, 10, 1.2, C.lemon, 1.3);
  }
  private gust(x: number, y: number, z: number) {
    const { p, r } = this;
    for (let i = 0; i < 9; i++) {
      p.use("leafS", i % 2 ? C.leaf : C.amber, r.range(0.24, 0.36), r.range(1.5, 2.1));
      p.mode = MODE.tumble; p.drag = 0.7; p.gravity = 0.7; p.spin = r.range(-4, 4);
      p.put(x - 2.2 + r.range(-0.6, 0.6), y + r.range(0.3, 1.5), z + r.range(-1.2, 1.2), r.range(3, 4.6), r.range(0.5, 1.4), 0, r.range(0, 0.5), r.range(0, TAU));
    }
    for (let i = 0; i < 3; i++) {
      p.use("swirl", C.white, 0.7, 1.1);
      p.end = 1.1; p.env = ENV.fade; p.drag = 0.8; p.spin = -1.4;
      p.put(x - 1.7, y + 0.8 + i * 0.6, z + (i - 1) * 0.7, 3.4, 0.1, 0, i * 0.2);
    }
  }
  private firstDrops(x: number, z: number) {
    const { p, r } = this;
    for (let i = 0; i < 16; i++) {
      const px = x + r.range(-2, 2), pz = z + r.range(-2, 2), d = r.range(0, 0.8), py = this.ground.heightAt(px, pz);
      p.use("drop", C.sky, 0.38, 0.3);
      p.env = ENV.twinkle; p.gravity = 14;
      p.put(px, py + 2.3, pz, 0, -5.4, 0, d);
      p.use("crown", C.splash, 0.2, 0.38);
      p.end = 0.62;
      p.put(px, py + 0.2, pz, 0, 0.2, 0, d + 0.28);
      p.use("ring", C.white, 0.15, 0.6);
      p.end = 1.1; p.env = ENV.grow; p.mode = MODE.flat;
      p.put(px, py, pz, 0, 0, 0, d + 0.28);
    }
  }
  private rainbow(x: number, y: number, z: number) {
    const p = this.p;
    p.use("rainbow", C.white, 11, 6);
    p.end = 11.6; p.env = ENV.fade; p.alpha = 0.85;
    p.put(x, y + 3.2, z - 2.5, 0, 0, 0);
    this.twinkles(x, y + 1, z, 12, 2.4, C.white, 1.5);
  }
  private petals(x: number, y: number, z: number, n: number) {
    const { p, r } = this;
    for (let i = 0; i < n; i++) {
      p.use("petal", i % 3 ? C.pink : C.white, r.range(0.2, 0.32), r.range(2, 2.8));
      p.mode = MODE.tumble; p.drag = 1.4; p.gravity = 1.5; p.spin = r.range(-1.5, 1.5);
      p.put(x + r.range(-1.4, 1.4), y + r.range(-0.4, 0.4), z + r.range(-0.9, 0.9), r.range(-0.4, 0.4), 0.8, 0, r.range(0, 0.6), r.range(0, TAU));
    }
  }
  private sunrise(x: number, y: number, z: number) {
    const p = this.p;
    p.use("rays", C.lemon, 5, 3.2);
    p.end = 8; p.env = ENV.fade; p.spin = 0.2; p.alpha = 0.85; p.add = 0.3;
    p.put(x, y + 2.9, z, 0, 0, 0);
    p.use("sun", C.white, 1.5, 2.8);
    p.drag = 2.4; p.spin = 0.35;
    p.put(x, y + 1.8, z, 0, 2.8, 0);
    this.petals(x, y + 2.8, z, 12);
  }
  private nightfall(x: number, y: number, z: number) {
    const { p, r } = this;
    for (let i = 0; i < 14; i++) {
      const big = i % 4 === 0;
      p.use(big ? "star5" : "spark", i % 2 ? C.lemon : C.violet, r.range(0.3, 0.55), r.range(1.2, 1.9));
      p.env = big ? ENV.pop : ENV.twinkle; p.spin = 0.5;
      p.put(x + r.range(-1.8, 1.8), y + r.range(1, 3.2), z + r.range(-1, 1), 0, 0.22, 0, i * 0.09);
    }
  }
}
