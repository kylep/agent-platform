// Joins the pieces: the simulation says what is happening, the director says
// where to look, and the world, the cast and the effects show it.
import { Raycaster, Scene, Vector3 } from "three";
import { CAST, type CastId, type Character, createCharacter, loadCharacters } from "./characters";
import { createDirector } from "./director";
import { createFx } from "./fx";
import { watchScenery } from "./sight";
import type { ActorView, Cue, SceneModel } from "./types";
import { createStage, createWorld } from "./world";

export interface VillageScene {
  play(sample: (now: number) => SceneModel): void;
  follow(id: string | null): void;
  setSound(on: boolean): void;
  setTimeOfDay(hour: number | null): void;
  onPick(handler: (id: string | null) => void): void;
  /** Called once if drawing keeps failing, so the page can say so instead of freezing. */
  onBroken(handler: () => void): void;
  dispose(): void;
}

const isCast = (id: string): id is CastId => (CAST as string[]).includes(id);
/** Someone new borrows a look, always the same one. */
const lookOf = (id: string): CastId => {
  if (isCast(id)) return id;
  let n = 0;
  for (const ch of id) n = (n * 31 + ch.charCodeAt(0)) >>> 0;
  return CAST[3 + (n % (CAST.length - 3))];
};
/** Everyone is drawn a little smaller than modelled, so a tile holds one body. */
const BODY = .8;

/** Where the stream and the pond can be heard. */
const WATER = [-28, -20, -12, -4, 4, 12, 20, 28].map((x) => ({ x, z: -13.5 })).concat([{ x: 16.5, z: -4.5 }]);
/** The finale is held at dusk, when fireworks and lanterns look their best. */
const DUSK = 18.9;

/** Short beats that should not be cut off by the next sample. */
const BUILT: Cue["type"][] = ["built", "wish_granted", "close"];
/** A village day passes in 24 minutes, and never gets darker than a warm dusk while people play. */
const hourAt = (t: number, live: boolean) => (live ? 9.5 + 9.3 * (.5 - .5 * Math.cos((t / 1440) * Math.PI * 2)) : 18.6);

export async function createVillageScene(canvas: HTMLCanvasElement, terrain: string[]): Promise<VillageScene> {
  const stage = createStage(canvas);
  await loadCharacters();
  const world = createWorld(terrain);
  stage.scene.add(world.root);
  const fx = createFx({ ground: world.ground, streaks: false, water: WATER });
  stage.scene.add(fx.root);
  const overlay = new Scene();        // drawn after the finishing pass, so white stays white
  overlay.add(fx.overlay);
  const scenery = watchScenery(world.root);
  const director = createDirector(scenery.sight);

  const people = new Map<string, Character>();
  const motions = new Map<string, string>();
  const heads = new Map<string, Vector3>();
  const focus = new Vector3(), look = new Vector3(), at = new Vector3();
  let sample: ((now: number) => SceneModel) | null = null;
  let hour: number | null = null, shown: number | null = null, frame = 0, last = 0, closed = false;
  let bad = 0, broken: (() => void) | null = null;
  let pick: ((id: string | null) => void) | null = null;
  let model: SceneModel | null = null;

  const headOf = (id: string) => heads.get(id) ?? null;

  function person(a: ActorView): Character {
    let p = people.get(a.id);
    if (!p) {
      p = createCharacter(lookOf(a.id), { glyphs: false });
      p.root.scale.multiplyScalar(BODY);
      people.set(a.id, p);
      heads.set(a.id, new Vector3());
      stage.scene.add(p.root);
    }
    return p;
  }

  function act(dt: number, m: SceneModel) {
    for (const [id, p] of people) if (!m.actors.some((a) => a.id === id)) {
      p.root.removeFromParent();
      p.dispose();
      people.delete(id); motions.delete(id); heads.delete(id);
    }
    const party = m.cues.find((c) => BUILT.includes(c.type));
    for (const a of m.actors) {
      const p = person(a), y = world.ground.heightAt(a.x, a.z);
      p.root.position.set(a.x, y, a.z);
      p.root.rotation.y = a.heading;
      const moving = a.motion === "walk" || a.motion === "run";
      const key = `${a.motion}:${moving ? a.speed.toFixed(1) : ""}`;
      if (motions.get(a.id) !== key) {
        motions.set(a.id, key);
        p.setMotion(a.motion, moving ? { speed: a.speed / BODY } : a.motion === "sit" ? { seat: 0 } : {});
      }
      p.setEmotion(party && Math.hypot(party.x - a.x, party.z - a.z) < 12 ? "happy" : a.emotion);
      p.setCarry(a.carry);
      p.lookAt(a.lookAt ? look.set(a.lookAt.x, world.ground.heightAt(a.lookAt.x, a.lookAt.z) + .7, a.lookAt.z) : null);
      p.update(dt);
      heads.get(a.id)!.set(a.x, y + p.height * BODY, a.z);
    }
  }

  function aim(dt: number, m: SceneModel) {
    scenery.refresh(m.time);
    const f = director.update(dt, m);
    const ground = world.ground.heightAt(f.x, f.z);
    focus.set(f.x, ground + f.y, f.z);
    const flat = Math.cos(f.pitch) * f.distance;
    const cam = stage.camera;
    // A little hand-held drift, so a still shot is never frozen.
    const t = m.time;
    cam.position.set(
      f.x + Math.sin(f.yaw) * flat + .05 * Math.sin(t * .43),
      focus.y + Math.sin(f.pitch) * f.distance + .035 * Math.sin(t * .61 + 1),
      f.z + Math.cos(f.yaw) * flat,
    );
    cam.position.y = Math.max(cam.position.y, world.ground.heightAt(cam.position.x, cam.position.z) + 1.2);
    if (cam.fov !== f.fov) { cam.fov = f.fov; cam.updateProjectionMatrix(); }
    cam.lookAt(focus);
  }

  function step(dt: number, now: number) {
    if (!sample) return;
    const m = model = sample(now);
    // The sun glides to wherever the day's story wants it.
    const want = hour ?? (m.act === "finale" ? DUSK : m.act === "opening" ? 9 : hourAt(m.time, m.live));
    shown = shown === null || Math.abs(want - shown) > 14 ? want : shown + (want - shown) * (1 - Math.exp(-dt / 7));
    world.setTimeOfDay(shown);
    world.update(dt, m);
    act(dt, m);
    aim(dt, m);
    fx.update(dt, m, stage.camera, headOf);
    stage.render(focus, dt);
    const r = stage.renderer;
    r.autoClear = false;
    r.render(overlay, stage.camera);
    r.autoClear = true;
  }

  function loop(ms: number) {
    if (closed) return;
    frame = requestAnimationFrame(loop);
    const dt = Math.min(.1, Math.max(0, (ms - last) / 1000));
    last = ms;
    // One bad frame is skipped; two seconds of them means something is really wrong.
    try { step(dt, ms / 1000); bad = 0; } catch (e) {
      if (bad++ === 0) console.error("village frame failed", e);
      if (bad > 120) { closed = true; broken?.(); }
    }
  }
  frame = requestAnimationFrame((ms) => { last = ms; loop(ms); });

  // Click a villager to follow them; click anywhere else to hand back to the director.
  const click = (e: MouseEvent) => {
    if (!model) return;
    const box = canvas.getBoundingClientRect();
    const px = ((e.clientX - box.left) / box.width) * 2 - 1, py = 1 - ((e.clientY - box.top) / box.height) * 2;
    let best: string | null = null, near = .09;
    for (const a of model.actors) {
      const h = heads.get(a.id);
      if (!h) continue;
      at.copy(h); at.y -= .5;
      at.project(stage.camera);
      const d = Math.hypot((at.x - px) * stage.camera.aspect * .6, at.y - py);
      if (at.z < 1 && d < near) { near = d; best = a.id; }
    }
    pick?.(best);
  };
  canvas.addEventListener("click", click);

  // For screenshots and measurements: a fixed moment, and what it cost to draw.
  (window as unknown as Record<string, unknown>).__village = {
    get model() { return model; },
    get info() { const i = stage.renderer.info.render; return { calls: i.calls, triangles: i.triangles }; },
    get camera() { return director.following; },
    /** Share of the shot's people the lens can really see, by rays at their bodies: `hard` counts what melts too. */
    seen() {
      const eye = stage.camera.position, ray = new Raycaster(), to = new Vector3();
      world.root.updateMatrixWorld();
      let all = 0, clear = 0, hard = 0;
      for (const id of director.subjects) {
        const h = heads.get(id);
        if (!h) continue;
        for (const [across, down] of [[0, .3], [0, .8], [.3, .55], [-.3, .55]]) {
          to.set(h.x, h.y - down, h.z).sub(eye);
          const flat = Math.hypot(to.x, to.z) || 1;
          to.x += (-to.z / flat) * across; to.z += (to.x / flat) * across;
          const far = to.length();
          ray.set(eye, to.normalize()); ray.far = far - .35;
          const hits = ray.intersectObject(world.root, true).map((x) => x.distance / far);
          all++;
          if (!hits.length) hard++;
          if (!hits.some((d) => d > .8)) clear++;
        }
      }
      return all ? { clear: clear / all, hard: hard / all, open: director.open, time: model?.time ?? 0 } : null;
    },
    pause() { cancelAnimationFrame(frame); },
    step,
  };

  return {
    play(next) { sample = next; shown = null; fx.reset(); },
    follow: (id) => director.follow(id),
    setSound(on) { if (on) void fx.sound.enable(); else fx.sound.disable(); },
    setTimeOfDay(h) { hour = h; },
    onPick(handler) { pick = handler; },
    onBroken(handler) { broken = handler; },
    dispose() {
      closed = true;
      cancelAnimationFrame(frame);
      canvas.removeEventListener("click", click);
      for (const p of people.values()) p.dispose();
      fx.dispose(); world.dispose(); stage.dispose();
    },
  };
}
