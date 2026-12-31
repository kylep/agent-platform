// The effects layer: bubbles, bursts, flags, rain and sound for a SceneModel.
//
//   const fx = createFx({ ground });
//   scene.add(fx.root);
//   fx.update(dt, model, camera, headOf);   // after the camera has moved
//   button.onclick = () => fx.sound.enable();
import { Group } from "three";
import type { Vector3 } from "three";
import type { ActorView, Cue, FxLayer, Ground, Icon, SceneModel } from "../types";
import { Bubbles } from "./bubbles";
import { Bursts, PARTY, giftTime } from "./bursts";
import { Flags } from "./flags";
import { atlasTexture } from "./icons";
import { Particles } from "./particles";
import { Rain } from "./rain";
import { Sound } from "./sound";
import { View, clamp, heightTexture } from "./util";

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
  prize: { icon: "prize", glow: true, hold: 4, own: true },
  party: { icon: "party", glow: true, hold: 3.5, own: true },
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
  const view = new View();
  const party = { at: -1e6, next: 0, x: 0, z: 0 };
  let last = NaN, wasRaining = false, rainTurned = -100;

  // Flags perform on a change of state, wherever the cue is.
  let now = 0;
  flags.onTurn = (right, x, y, z, dx, dz) => {
    if (right) bursts.flagRight(now, x, y, z);
    else bursts.flagWrong(now, x, y, z, dx, dz);
  };
  bursts.onRocket = (x, z, delay, seed) => sound.rocket(x, z, delay, seed);
  bubbles.onBeat = (actor, x, _y, z, beat) => sound.syllable(actor, x, z, beat);

  function reset() {
    particles.clear();
    bursts.clear();
    party.at = -1e6;
    bubbles.clear();
    flags.clear();
    walkers.clear();
    last = NaN;
    rainTurned = -100;
  }

  function play(c: Cue, m: SceneModel, headOf: (a: string) => Vector3 | null) {
    const h = c.actor === null ? null : headOf(c.actor);
    const y = ground.heightAt(c.x, c.z);
    const hx = h ? h.x : c.x, hy = h ? h.y : y + 1.5, hz = h ? h.z : c.z;
    const other = c.other ? headOf(c.other) : null;
    bursts.play(c, hx, hy, hz, other, view, m.act);
    if (c.type === "party") { party.at = c.at; party.next = 1; party.x = c.x; party.z = c.z; }
    if (c.type === "gift" && c.other && other) {
      bubbles.emote("heart", c.at + giftTime(Math.hypot(other.x - hx, other.z - hz)), c.other, other.x, other.y, other.z, false, 1.8);
    }
    const e = EMOTE[c.type];
    if (e) {
      const icon = c.icon && CARRIES.has(c.type) ? c.icon : e.icon;
      const free = e.own || !h;
      bubbles.emote(icon, c.at, free ? null : c.actor, free ? c.x : hx, free ? y + 2.4 : hy, free ? c.z : hz, e.glow ?? false, e.hold ?? 1.5);
      if (c.type === "meet" && c.other && other) bubbles.emote("heart", c.at + 0.12, c.other, other.x, other.y, other.z, false);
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
    if (a.asleep && a.want?.icon !== "sleep") {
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

    view.read(camera, ground.heightAt(camera.position.x, camera.position.z));
    for (let i = 0; i < model.cues.length; i++) {
      const c = model.cues[i];
      if (time - c.at < 4) play(c, model, headOf);
    }
    for (let i = 0; i < model.actors.length; i++) walk(model.actors[i], dt, time, model.wetness, headOf);
    while (party.next * PARTY.step <= time - party.at && party.next * PARTY.step < PARTY.length) {
      bursts.party(party.at, party.next, party.x, party.z, view);
      party.next++;
    }
    flags.update(time, model.flags);

    if (model.raining !== wasRaining) { wasRaining = model.raining; rainTurned = time; }
    const since = time - rainTurned;
    const amount = model.raining ? clamp(since / 2.5, 0, 1) : 1 - clamp(since / 2, 0, 1);
    // Rain falls where the camera looks.
    rain.focus.set(view.pos.x + view.forward.x * view.reach, view.pos.z + view.forward.z * view.reach);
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
