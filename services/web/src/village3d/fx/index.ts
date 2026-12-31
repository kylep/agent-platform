// The effects layer: bubbles, bursts, flags, rain and sound for a SceneModel.
//
//   const fx = createFx({ ground });
//   scene.add(fx.root);
//   fx.update(dt, model, camera, headOf);   // after the camera has moved
//   button.onclick = () => fx.sound.enable();
import { Group, Vector3 } from "three";
import type { PerspectiveCamera } from "three";
import type { ActorView, Cue, FxLayer, Ground, Icon, SceneModel } from "../types";
import { Bubbles } from "./bubbles";
import { Bursts } from "./bursts";
import { Flags } from "./flags";
import { atlasTexture } from "./icons";
import { Particles } from "./particles";
import { Rain } from "./rain";
import { Sound } from "./sound";
import { clamp, heightTexture } from "./util";

export interface FxOptions {
  ground: Ground;
  /** A 0x colour per character, for the stripe on their flags. */
  accentOf?: (actor: string) => number;
  /** Points along the stream, for the sound of water. */
  water?: readonly { x: number; z: number }[];
  /** Falling drops; turn off if the world draws its own. Default true. */
  streaks?: boolean;
}

export interface Fx extends FxLayer {
  /**
   * The bubbles, a child of `root`. With tone mapping or depth of field in a
   * composer, move this into a scene of its own drawn last, so white stays white.
   */
  overlay: Group;
  sound: Sound;
  /** Forget everything on screen, for a jump in time. */
  reset(): void;
}

/** Pictures that pop above a head, or above the spot, when a cue arrives. */
const EMOTE: Partial<Record<Cue["type"], { icon: Icon; glow?: boolean; hold?: number; own?: boolean }>> = {
  idea: { icon: "idea", glow: true, hold: 2 },
  meet: { icon: "heart" },
  invite: { icon: "chat" },
  accepted: { icon: "check" },
  declined: { icon: "cross" },
  blocked: { icon: "annoyed" },
  refused: { icon: "annoyed" },
  failed: { icon: "sweat" },
  guess: { icon: "flag" },
  guess_right: { icon: "star", glow: true },
  guess_wrong: { icon: "sweat" },
  tool_broken: { icon: "exclaim" },
  repaired: { icon: "hammer" },
  wish: { icon: "star" },
  wish_granted: { icon: "star", glow: true, hold: 2.2, own: true },
  project_started: { icon: "hammer", hold: 1.8, own: true },
  built: { icon: "star", glow: true, hold: 3, own: true },
  ripe: { icon: "carrot", own: true },
  rain_soon: { icon: "rain" },
};
/** Cues that show the picture they carry rather than their usual one. */
const CARRIES = new Set<Cue["type"]>(["built", "project_started", "wish", "wish_granted", "ripe"]);
const STRIDE = 0.62;

class Walker { travelled = 0; left = false; snore = -1 }

export function createFx(options: FxOptions): Fx {
  const { ground } = options;
  const atlas = atlasTexture();
  const height = heightTexture(ground);
  const particles = new Particles(atlas, height);
  const bursts = new Bursts(particles, ground);
  const bubbles = new Bubbles(atlas);
  const flags = new Flags(atlas, ground, options.accentOf);
  const rain = new Rain(atlas, height, options.streaks ?? true);
  const sound = new Sound(options.water);

  const root = new Group();
  root.name = "fx";
  const overlay = new Group();
  overlay.name = "fx-overlay";
  overlay.add(bubbles.mesh);
  root.add(flags.mesh, rain.mesh, particles.mesh, overlay);

  const walkers = new Map<string, Walker>();
  const forward = new Vector3();
  let last = NaN, wasRaining = false, rainTurned = -100;

  // Flags perform on a change of state, wherever the cue is.
  let now = 0;
  flags.onTurn = (right, x, y, z, dx, dz) => {
    if (right) bursts.flagRight(now, x, y, z);
    else bursts.flagWrong(now, x, y, z, dx, dz);
  };
  bubbles.onBeat = (actor, x, _y, z, beat) => sound.syllable(actor, x, z, beat);

  function reset() {
    particles.clear();
    bubbles.clear();
    flags.clear();
    walkers.clear();
    last = NaN;
    rainTurned = -100;
  }

  function play(c: Cue, headOf: (a: string) => Vector3 | null) {
    const h = c.actor === null ? null : headOf(c.actor);
    const y = ground.heightAt(c.x, c.z);
    const hx = h ? h.x : c.x, hy = h ? h.y : y + 1.5, hz = h ? h.z : c.z;
    bursts.play(c, hx, hy, hz);
    const e = EMOTE[c.type];
    if (e) {
      const icon = c.icon && CARRIES.has(c.type) ? c.icon : e.icon;
      const free = e.own || !h;
      bubbles.emote(icon, c.at, free ? null : c.actor, free ? c.x : hx, free ? y + 2.4 : hy, free ? c.z : hz, e.glow ?? false, e.hold ?? 1.5);
      if (c.type === "meet" && c.other) {
        const o = headOf(c.other);
        if (o) bubbles.emote("heart", c.at + 0.12, c.other, o.x, o.y, o.z, false);
      }
    }
    sound.cue(c);
  }

  function walk(a: ActorView, dt: number, time: number, wet: number, headOf: (a: string) => Vector3 | null) {
    let w = walkers.get(a.id);
    if (!w) walkers.set(a.id, (w = new Walker()));
    if (a.motion === "walk" || a.motion === "run") {
      w.travelled += a.speed * dt;
      const stride = a.motion === "run" ? STRIDE * 1.4 : STRIDE;
      if (w.travelled > stride) {
        w.travelled %= stride;
        w.left = !w.left;
        sound.step(a, w.left, wet);
        if (a.motion === "run") {
          const s = w.left ? 0.13 : -0.13;
          bursts.heel(time, a.x + Math.cos(a.heading) * s - Math.sin(a.heading) * 0.2, a.z - Math.sin(a.heading) * s - Math.cos(a.heading) * 0.2, s * 9);
        }
      }
    } else w.travelled = STRIDE * 0.6;
    if (a.asleep) {
      const n = Math.floor(time / 1.3 + a.id.length * 0.37);
      if (n !== w.snore) {
        w.snore = n;
        const h = headOf(a.id);
        if (h) bursts.snore(time, h.x + 0.2, h.y - 0.1, h.z, n & 1);
      }
    }
  }

  function update(dt: number, model: SceneModel, camera: { position: Vector3 }, headOf: (actor: string) => Vector3 | null) {
    const time = model.time;
    now = time;
    // A jump means the player skipped: start clean rather than replay.
    if (time < last - 0.001 || time > last + 5) reset();
    if (Number.isNaN(last)) { wasRaining = model.raining; rainTurned = time - 100; }
    last = time;

    for (let i = 0; i < model.cues.length; i++) {
      const c = model.cues[i];
      if (time - c.at < 4) play(c, headOf);
    }
    for (let i = 0; i < model.actors.length; i++) walk(model.actors[i], dt, time, model.wetness, headOf);
    flags.update(time, model.flags);

    if (model.raining !== wasRaining) { wasRaining = model.raining; rainTurned = time; }
    const since = time - rainTurned;
    const amount = model.raining ? clamp(since / 2.5, 0, 1) : 1 - clamp(since / 2, 0, 1);
    const cam = camera as PerspectiveCamera;
    if (cam.isPerspectiveCamera) {
      // Rain falls where the camera looks.
      cam.updateWorldMatrix(true, false);
      const e = cam.matrixWorld.elements;
      forward.set(-e[8], -e[9], -e[10]);
      const reach = Math.min(forward.y < -0.05 ? cam.position.y / -forward.y : 24, 24);
      rain.focus.set(cam.position.x + forward.x * reach, cam.position.z + forward.z * reach);
    } else rain.focus.set(camera.position.x, camera.position.z - 12);
    rain.update(time, amount);
    particles.update(time);
    bubbles.update(dt, time, model.actors, camera, headOf);
    sound.update(model, camera, amount);
  }

  function dispose() {
    root.removeFromParent();
    overlay.removeFromParent();
    particles.dispose();
    bubbles.dispose();
    flags.dispose();
    rain.dispose();
    sound.dispose();
    atlas.dispose();
    height.dispose();
  }

  return { root, overlay, sound, reset, update, dispose };
}
