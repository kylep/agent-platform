// Decides what the viewer looks at. Each shot is chosen for a reason (someone is
// building, two people met, it started to rain), framed like a film shot, and
// held long enough to understand. Time-driven, so replays frame the same way.
import type { ActorView, Cue, SceneModel } from "./types";

export type ShotKind = "wide" | "follow" | "two" | "close" | "place" | "crane";

export interface Framing {
  /** What the lens points at and focuses on. */
  x: number; y: number; z: number;
  distance: number;
  /** Radians around the subject; 0 looks from the south. */
  yaw: number;
  /** Radians above the horizon. */
  pitch: number;
  fov: number;
  kind: ShotKind;
  /** True on the first frame of a hard cut. */
  cut: boolean;
}

interface Shot {
  kind: ShotKind;
  actors: string[];
  x: number; z: number;
  until: number;
  start: number;
  yaw: number; drift: number;
  distance: number; push: number;
  pitch: number;
  interest: number;
}

const HOLD: Record<ShotKind, number> = { wide: 8, follow: 11, two: 9, close: 5, place: 7, crane: 9 };
const MIN_HOLD = 2.8;
const CUT_DISTANCE = 9; // further than this we cut, closer we glide

// A small deterministic generator, so a given moment always gets the same angle.
const noise = (n: number) => {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
};

const smooth = (k: number, dt: number) => 1 - Math.exp(-k * dt);

const LIVELY: Partial<Record<ActorView["motion"], number>> = {
  cheer: 1, hammer: .9, dig: .85, chop: .85, plant: .8, place: .9, pickup: .6, talk: .75, wave: .8,
  run: .55, walk: .35, look: .35, wait: .2, idle: .1, sit: .15, sleep: .05,
};

/** How much of the view from a camera to a subject is open: 1 clear, 0 blocked. */
export type Sight = (camera: { x: number; y: number; z: number }, subject: { x: number; y: number; z: number }) => number;

const TURNS = 16;
const LIFTS = [0, .22, .42];  // when every low angle is blocked, look over what is in the way
const CLEAR = .85;

export interface Director {
  update(dt: number, model: SceneModel): Framing;
  follow(id: string | null): void;
  readonly following: string | null;
  /** Who the current shot is about. */
  readonly subjects: string[];
  /** How open the view was at the last update, 0 to 1. */
  readonly open: number;
}

export function createDirector(sight: Sight = () => 1, home = { x: 0, z: 2 }): Director {
  let shot: Shot | null = null;
  let followed: string | null = null;
  let count = 0;
  let lastSeen = new Map<string, number>();
  let blockedFor = 0, openNow = 1;
  const now: Framing = { x: home.x, y: .8, z: home.z, distance: 24, yaw: 0, pitch: .5, fov: 30, kind: "wide", cut: true };

  const find = (m: SceneModel, id: string | null | undefined) => m.actors.find((a) => a.id === id);

  function start(m: SceneModel, s: Partial<Shot> & Pick<Shot, "kind" | "x" | "z">, interest: number) {
    count += 1;
    const r = noise(count), side = noise(count + 50) < .5 ? -1 : 1;
    const base = { wide: [20, .5], follow: [9.5, .4], two: [7.8, .32], close: [5.8, .24], place: [10, .42], crane: [14, .55] }[s.kind];
    shot = {
      actors: [], start: m.time, until: m.time + HOLD[s.kind],
      yaw: 0, drift: side * (.012 + r * .014),
      distance: base[0], push: s.kind === "crane" ? -.05 : .035, pitch: base[1], interest, ...s,
    };
    shot.yaw = angle(m, shot, side * (.18 + r * .5));
    for (const id of shot.actors) lastSeen.set(id, m.time);
  }

  /** Walks around the subject and takes the best view: nothing in the way, faces towards us. */
  function angle(m: SceneModel, s: Shot, wanted: number): number {
    const low = s.pitch;
    let best = { yaw: wanted, total: -Infinity, open: 0 }, pitch = low;
    for (const lift of LIFTS) {
      s.pitch = Math.min(1.02, low + lift);
      const found = around(m, s, wanted);
      if (found.total - lift * 1.5 > best.total) { best = found; best.total -= lift * 1.5; pitch = s.pitch; }
      if (best.open >= CLEAR) break;
    }
    s.pitch = pitch;
    let yaw = best.yaw;
    // Take the short way round from where the camera is.
    while (yaw - now.yaw > Math.PI) yaw -= Math.PI * 2;
    while (yaw - now.yaw < -Math.PI) yaw += Math.PI * 2;
    return yaw;
  }

  function around(m: SceneModel, s: Shot, wanted: number) {
    const seen = s.actors.map((id) => find(m, id)).filter((a): a is ActorView => !!a);
    const flat = Math.cos(s.pitch) * s.distance, up = Math.sin(s.pitch) * s.distance;
    let best = wanted, score = -Infinity, open = 0;
    for (let i = 0; i < TURNS; i++) {
      const yaw = wanted + (i / TURNS) * Math.PI * 2;
      const cam = { x: s.x + Math.sin(yaw) * flat, y: up + .8, z: s.z + Math.cos(yaw) * flat };
      const targets = seen.length ? seen : [{ x: s.x, z: s.z }];
      let v = 0;
      for (const a of targets) v += sight(cam, { x: a.x, y: 1, z: a.z }) / targets.length;
      const view = v;
      for (const o of m.actors) {
        if (seen.includes(o)) continue;
        const k = ((o.x - cam.x) * (s.x - cam.x) + (o.z - cam.z) * (s.z - cam.z)) / (flat * flat || 1);
        if (k > .05 && k < .93 && Math.hypot(cam.x + (s.x - cam.x) * k - o.x, cam.z + (s.z - cam.z) * k - o.z) < .75) v -= .3;
      }
      let faces = 0;
      for (const a of seen) faces += Math.cos(yaw - a.heading) / seen.length;
      // Three-quarter views flatter a face more than looking it straight in the eye.
      const total = v * 5 + Math.min(faces, .8) * 1.5 + Math.cos(yaw) * .45 - Math.abs(Math.sin(yaw - now.yaw)) * .2;
      if (total > score) { score = total; best = yaw; open = view; }
    }
    return { yaw: best, total: score, open };
  }

  /** Too many people for a portrait: step back and look down a little. */
  function crowd(m: SceneModel, x: number, z: number, interest: number): boolean {
    const near = m.actors.filter((a) => Math.hypot(a.x - x, a.z - z) < 3.6);
    if (near.length < 5) return false;
    const cx = near.reduce((n, a) => n + a.x, 0) / near.length, cz = near.reduce((n, a) => n + a.z, 0) / near.length;
    start(m, { kind: "crane", x: cx, z: cz }, interest);
    return true;
  }

  function fromCue(m: SceneModel, c: Cue) {
    if (c.type === "party" || c.type === "act") return start(m, { kind: c.type === "party" ? "crane" : "wide", x: c.x, z: c.z }, c.interest);
    if (crowd(m, c.x, c.z, c.interest)) return;
    const a = find(m, c.actor), b = find(m, c.other);
    const pair = a && b && Math.hypot(a.x - b.x, a.z - b.z) < 5;
    if (c.type === "built" || c.type === "open" || c.type === "wish_granted")
      return start(m, { kind: "crane", x: c.x, z: c.z, actors: a ? [a.id] : [] }, c.interest);
    if (pair) return start(m, { kind: "two", x: c.x, z: c.z, actors: [a.id, b.id] }, c.interest);
    if (c.type === "rain_start") return start(m, { kind: "wide", x: c.x, z: c.z }, c.interest);
    if (a) return start(m, { kind: c.interest > .75 ? "close" : "follow", x: a.x, z: a.z, actors: [a.id] }, c.interest);
    return start(m, { kind: "place", x: c.x, z: c.z }, c.interest);
  }

  /** Nothing special happened: watch whoever is most alive and least seen. */
  function pick(m: SceneModel) {
    const main = m.actors.filter((a) => a.kind === "character" && !a.asleep);
    const pool = main.length ? main : m.actors;
    if (!pool.length || (count > 0 && count % 5 === 0)) {
      const c = pool[0] ?? home;
      return start(m, { kind: "wide", x: (c.x + home.x) / 2, z: (c.z + home.z) / 2 }, .2);
    }
    let best = pool[0], score = -1;
    for (const a of pool) {
      const wait = Math.min(1, (m.time - (lastSeen.get(a.id) ?? -60)) / 45);
      const s = (LIVELY[a.motion] ?? .1) + wait * .9;
      if (s > score) { best = a; score = s; }
    }
    if (crowd(m, best.x, best.z, .3)) return;
    const near = m.actors.find((o) => o.id !== best.id && Math.hypot(o.x - best.x, o.z - best.z) < 3);
    if (near) return start(m, { kind: "two", x: best.x, z: best.z, actors: [best.id, near.id] }, .3);
    start(m, { kind: count % 3 === 0 ? "close" : "follow", x: best.x, z: best.z, actors: [best.id] }, .3);
  }

  function update(dt: number, m: SceneModel): Framing {
    now.cut = false;
    if (m.time + 1 < (shot?.start ?? 0)) { shot = null; lastSeen = new Map(); } // the replay was rewound
    const age = shot ? m.time - shot.start : Infinity;
    let top: Cue | null = null;
    for (const c of m.cues) if (!top || c.interest > top.interest) top = c;
    if (followed) {
      const a = find(m, followed);
      if (a && (!shot || shot.actors[0] !== followed || m.time > shot.until))
        start(m, { kind: "follow", x: a.x, z: a.z, actors: [a.id] }, 1);
    } else if (top && top.interest >= .45 && age > MIN_HOLD && top.interest > (shot?.interest ?? 0) * Math.max(.3, 1 - age / 9)) {
      fromCue(m, top);
    } else if (!shot || m.time > shot.until) pick(m);

    const s = shot!;
    const t = m.time - s.start;
    const seen = s.actors.map((id) => find(m, id)).filter((a): a is ActorView => !!a);
    let tx = s.x, tz = s.z, spread = 0, lead = 0;
    if (seen.length) {
      tx = seen.reduce((n, a) => n + a.x, 0) / seen.length;
      tz = seen.reduce((n, a) => n + a.z, 0) / seen.length;
      spread = Math.max(...seen.map((a) => Math.hypot(a.x - tx, a.z - tz)));
      if (seen.length === 1 && seen[0].speed > .2) { // leave room in front of someone walking
        lead = 1.1;
        tx += Math.sin(seen[0].heading) * lead;
        tz += Math.cos(seen[0].heading) * lead;
      }
    }
    const ease = Math.min(1, t / HOLD[s.kind]);
    const dist = (s.distance + spread * 1.6) * (1 - s.push * ease * 2.2);
    const yaw = s.yaw + s.drift * t, pitch = s.pitch + (s.kind === "crane" ? -.12 * ease : 0);
    const y = s.kind === "close" ? 1.15 : s.kind === "two" ? 1 : .8;
    const jump = Math.hypot(tx - now.x, tz - now.z) > CUT_DISTANCE;
    if (t < dt * 1.5 && (jump || count === 1 || Math.abs(yaw - now.yaw) > .9)) {
      Object.assign(now, { x: tx, y, z: tz, distance: dist, yaw, pitch, cut: true });
    } else {
      const k = smooth(t < 1.2 ? 2.2 : 3, dt), slow = smooth(1.7, dt);
      now.x += (tx - now.x) * k; now.z += (tz - now.z) * k; now.y += (y - now.y) * slow;
      now.distance += (dist - now.distance) * slow;
      now.yaw += (yaw - now.yaw) * slow; now.pitch += (pitch - now.pitch) * slow;
    }
    // Something came between us: find a new angle, as a cut, once it is clearly not passing by.
    const flat = Math.cos(now.pitch) * now.distance;
    const lens = { x: now.x + Math.sin(now.yaw) * flat, y: now.y + Math.sin(now.pitch) * now.distance, z: now.z + Math.cos(now.yaw) * flat };
    const open = openNow = seen.length ? Math.min(...seen.map((a) => sight(lens, { x: a.x, y: 1, z: a.z }))) : sight(lens, now);
    blockedFor = open < .5 ? blockedFor + dt : 0;
    if (blockedFor > .25 && t > .5) {
      blockedFor = -1;
      s.x = tx; s.z = tz;
      const next = angle(m, s, s.yaw + .7);
      s.yaw = next - s.drift * t;
      now.yaw = next; now.pitch = s.pitch; now.x = tx; now.z = tz; now.cut = true;
    }
    now.fov = s.kind === "close" ? 27 : s.kind === "wide" ? 32 : 30;
    now.kind = s.kind;
    return now;
  }

  return {
    update,
    follow(id) { followed = id; shot = null; },
    get following() { return followed; },
    get subjects() { return shot?.actors ?? []; },
    get open() { return openNow; },
  };
}
