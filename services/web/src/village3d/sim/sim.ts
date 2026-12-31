// The director's stage: raw game data in, smooth expressive people out.
//
// The sim plays about a second behind the newest data, so it always knows the
// next few steps. Each actor owns a little clock (`t`) that may fall behind the
// village clock while its feet catch up, so nobody picks up a stone before
// reaching it. Nothing here reads the wall clock or a random number.
import type { ActorView, Cue, Emotion, Icon, Motion, SceneModel } from "../types.ts";
import { asMaterial, captionStep, type Habit, habitOf, HANDS_ON, kindIcon, opMotion, patience, REACTIONS, reasonIcon, SITTING, textIcon } from "./acting.ts";
import { byId, clamp, hash, type RawActor, type RawEvent, type RawFrame, type RawSession, type RawState, type RawStep, type RawWorld, TICK_HZ, type Tile, turn } from "./data.ts";
import { Layout, type Spot, spotsAt } from "./layout.ts";
import { centre, Nav, type Pt } from "./nav.ts";
import { type Ctx, SOURCE_MAX, startingSources, World } from "./world.ts";

const STEP = 1 / 60;
const LEAD = 0.6;              // how far ahead of itself an actor looks along its track
const MAX_LAG = 5;             // an actor's clock may trail the village by this much
const WALK = 1.45, HURRY = 2.1, RUN = 3.3;
const ELBOW = 0.98;            // nobody comes closer than this
const ROOM = 1.12;             // standing places are this far apart
const LEARN_MS = 0.9;          // seconds of visible work before its result shows

export interface SimOptions {
  /** "live" follows the arrival of frames; "manual" just runs at the pace of `sample`. */
  clock?: "live" | "manual";
  /** Seconds to stay behind the newest frame (live). */
  delay?: number;
  /** How far people wander when nothing is asked of them, in tiles. */
  roam?: number;
}

interface Way { t: number; x: number; y: number }
interface Desc { t: number; now: string | null | undefined; steps: RawStep[] | null | undefined; blocked: string | null | undefined;
  thinking: boolean; carry: string[] | null }
interface Act { from: number; until: number; motion: Motion | null; emotion: Emotion | null; icon: Icon | null;
  mood: "want" | "waiting" | "talking"; face: string | Pt | null; rank: number }
interface Focus { id: string; kind: string; what: "object" | "source" | "actor" | "piece" | "place"; at: Pt }
interface Fill { kind: "work" | "chat" | "stroll"; until: number; focus: Focus | null; at: Pt | null; motion: Motion; with: string | null; begun: boolean }

interface Actor {
  id: string; kind: "character" | "resident"; name: string; role: string | null;
  x: number; z: number; h: number; v: number;
  t: number; track: Way[]; descs: Desc[]; events: RawEvent[];
  route: Pt[] | null; leg: number; goal: Pt | null; goalLeft: number;
  spot: (Spot & { key: string; tile: string }) | null; settled: number | null; seated: boolean;
  step: { id: string | null; op: string; target: string | null; habit: boolean } | null;
  stepEnds: number | null; greeted: number;
  now: string; carry: string[]; carryKnown: boolean; thinking: boolean;
  blocked: { reason: string; since: number } | null;
  acts: Act[]; pause: number; restSince: number; stuck: number; side: number;
  exit: Pt | null; wasRaining: boolean;
  fill: Fill | null; fillN: number; nextFill: number; gone: number | null;
}

interface Later { t: number; run: () => void }
interface Flag { id: string; actor: string; x: number; z: number; state: "waiting" | "right" | "wrong"; until: number }

const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.z - b.z);
const toward = (a: Pt, b: Pt) => Math.atan2(b.x - a.x, b.z - a.z);
const insert = <T extends { t?: number; tick?: number }>(a: T[], v: T, key: (x: T) => number) => {
  let i = a.length;
  while (i > 0 && key(a[i - 1]) > key(v)) i--;
  a.splice(i, 0, v);
};

export class VillageSim {
  readonly nav: Nav;
  readonly world = new World();
  private layout: Layout;
  private rows: string[];
  private manual: boolean;
  private roam: number;
  private fixedDelay: number | undefined;

  private actors = new Map<string, Actor>();
  private time = 0;              // simulation seconds: never jumps, never goes back
  private T = 0;                 // village clock in seconds (tick / 4)
  private last: number | null = null;
  private offset: number | null = null;     // village seconds minus the caller's clock
  private gap = 0.5;             // seconds between frames, as they come
  private frameTick = -Infinity;
  private quietBefore = -Infinity;          // events before this are history: no show
  private isLive = false;
  private loaded = false;
  private seen = new Set<number>();
  private global: Later[] = [];
  private cues: Cue[] = [];
  private laterCues: Cue[] = [];
  private flags: Flag[] = [];
  private met = new Map<string, { at: number; apart: boolean }>();
  private talkUntil = new Map<string, number>();
  private lastCue = new Map<string, number>();
  private loosePos = new Map<string, Pt & { tile: string }>();
  private wet = 0;
  private homeOf: Map<string, Spot & { sleep: boolean }> | null = null;

  constructor(terrain: string[], opts: SimOptions = {}) {
    this.rows = terrain;
    this.nav = new Nav(terrain);
    this.layout = new Layout(this.nav);
    this.manual = opts.clock === "manual";
    this.roam = opts.roam ?? (this.manual ? 7 : 4);
    this.fixedDelay = opts.delay;
  }

  private get live() { return this.isLive; }
  private set live(v: boolean) {
    if (v === this.isLive) return;
    this.isLive = v;
    this.homeOf = null;
    for (const a of this.actors.values()) { a.spot = null; a.fill = null; a.nextFill = this.time + 6 + hash(a.id) % 20; }
  }

  // --- input ------------------------------------------------------------------

  /** The first call sets the stage; later calls refresh it without disturbing anyone. */
  loadState(state: RawState) {
    const raw = state.snapshot?.state ?? {}, tick = raw.tick ?? state.snapshot?.frame_tick ?? state.snapshot?.tick ?? 0;
    // `characters` may be newer than the objects: the API lays the latest frame over the snapshot.
    const worldTick = state.snapshot?.tick ?? tick;
    const live = state.session?.state === "live" || state.session?.state === "closing";
    if (this.loaded) {
      this.at(tick / TICK_HZ, () => { this.setWorld(raw, worldTick); });
      this.onSession(state.session);
      this.onFrame({ tick, characters: raw.characters, residents: raw.residents });
      return;
    }
    this.loaded = true;
    this.live = live;
    this.frameTick = tick;
    this.T = tick / TICK_HZ;
    this.time = this.T;
    this.quietBefore = tick - 1;
    if (!raw.sources?.length) raw.sources = startingSources(this.rows);
    this.setWorld(raw, worldTick);
    this.wet = this.world.wetness;
    const people = [...(raw.characters ?? []).map((a) => ({ ...a, kind: "character" })),
      ...(raw.residents ?? []).map((a) => ({ ...a, kind: "resident" }))];
    if (!people.length) (state.rules?.players ?? ["pai", "kai", "olu"]).forEach((id) =>
      people.push({ id, kind: "character", x: 32, y: 20 }));
    for (const p of people) this.enter(p, p.kind as Actor["kind"], this.T);
    this.settleAll();
  }

  onSession(s: RawSession | null | undefined) {
    if (!s?.state) return;
    const live = s.state === "live" || s.state === "closing";
    // Follow the data to its end first: the last frames are still a second away.
    if (live) this.live = true;
    else this.at(Math.max(this.T, this.frameTick / TICK_HZ), () => { this.live = false; });
  }

  onFrame(f: RawFrame) {
    if (!this.loaded) this.loadState({ snapshot: { tick: f.tick, state: { ...f, tick: f.tick } as RawWorld }, session: { state: "live" } });
    const t = f.tick / TICK_HZ;
    if (f.tick < this.frameTick - 200) this.forget();           // a new session restarted the count
    else if (f.tick <= this.frameTick) return;
    if (Number.isFinite(this.frameTick)) {
      const gap = t - this.frameTick / TICK_HZ;
      if (gap < 10) this.gap += (gap - this.gap) * (gap > this.gap ? 0.5 : 0.1);
    }
    this.frameTick = f.tick;
    if (!this.manual && this.last !== null) {
      const o = t - this.last;
      this.offset = this.offset === null || Math.abs(o - this.offset) > 8 ? o : this.offset + (o - this.offset) * 0.15;
      if (Math.abs(t - this.T) > 20) this.jumpTo(t - this.delay());
    }
    for (const [rows, kind] of [[f.characters, "character"], [f.residents, "resident"]] as const)
      for (const r of rows ?? []) this.follow(r, kind, t);
    if (f.objects || f.weather) this.at(t, () => {
      if (f.objects) { this.world.setObjects(f.objects); this.relayout(); }
      if (f.weather) this.world.raining = !!f.weather.raining;
    });
  }

  onEvent(e: RawEvent) {
    if (e.superseded || this.seen.has(e.seq)) return;
    this.seen.add(e.seq);
    if (!REACTIONS[e.kind] && !["step_started", "step_done", "step_skipped", "visit_started", "visit_ended", "invite_answered",
      "guess_resolved", "object_worn", "source_refilled", "stones_washed_ashore"].includes(e.kind)) return;
    const a = e.actor ? this.actors.get(e.actor) : undefined;
    if (a) insert(a.events, e, (x) => x.tick);
    else this.at(e.tick / TICK_HZ, () => this.globalEvent(e));
  }

  /** An event told of something only a fresh GET /state can place. True at most every 10 s; answer with `loadState`. */
  wantsState(): boolean { return this.world.stale && !this.manual && !this.recently("state", 10); }

  /** At village second `t`, set the things back to `raw` (a replay starting over). People stay where they are. */
  reset(t: number, raw: RawWorld) {
    this.at(t, () => { this.setWorld(raw, t * TICK_HZ - 1); this.loosePos.clear(); this.flags = []; this.seen.clear(); });
  }

  /** Everything still to come is dropped; people stay exactly where they are. */
  forget() {
    this.global = [];
    this.frameTick = -Infinity;
    for (const a of this.actors.values()) { a.track = a.track.slice(-1); a.descs = []; a.events = []; }
  }

  // --- the clock ----------------------------------------------------------------

  private delay() { return this.fixedDelay ?? clamp(this.gap + LEAD, 1.1, 3); }

  sample(now: number): SceneModel {
    const dt = this.last === null ? 0 : Math.max(0, now - this.last);
    this.last = now;
    if (dt > 3) {                               // the page slept: catch up unseen
      this.time += dt;
      this.jumpTo(this.manual ? this.T + dt : this.live && this.offset !== null ? now + this.offset - this.delay() : this.T + dt);
      this.settleAll();
      this.cues = this.cues.filter((c) => c.at > this.time - 1);
    } else if (dt > 0) {
      const n = Math.ceil(dt / STEP - 1e-6);
      let rate = 1;
      if (!this.manual && this.live && this.offset !== null) rate = clamp(1 + 0.3 * (now + this.offset - this.delay() - this.T), 0.7, 1.6);
      for (let i = 0; i < n; i++) this.step(dt / n, rate);
    }
    return this.model();
  }

  private at(t: number, run: () => void) { insert(this.global, { t, run }, (x) => x.t); }

  private runGlobal() {
    while (this.global.length && this.global[0].t <= this.T) (this.global.shift() as Later).run();
  }

  /** Move the village clock without acting out what lies between. */
  private jumpTo(t: number) {
    this.quietBefore = Math.max(this.quietBefore, t * TICK_HZ - 4);
    this.T = t;
    this.runGlobal();
    for (const a of this.actors.values()) {
      a.t = t;
      this.catchUp(a);
      a.fill = null;
    }
  }

  private step(h: number, rate: number) {
    this.time += h;
    this.T += h * rate;
    this.runGlobal();
    this.wet = clamp(this.wet + (this.world.raining ? h : -h) / 25, 0, 1);
    const all = [...this.actors.values()];
    for (const a of all) {
      this.advance(a, h * rate);
      this.decide(a);
      this.walk(a, h, all);
    }
    this.separate(all, h);
    this.meetings(all);
    for (const a of all) if (a.gone !== null && this.time > a.gone) this.actors.delete(a.id);
    for (let i = this.laterCues.length - 1; i >= 0; i--)
      if (this.laterCues[i].at <= this.time) this.cues.push(...this.laterCues.splice(i, 1));
    this.flags = this.flags.filter((f) => f.until > this.time);
  }

  // --- people come in, and follow their tracks ------------------------------------

  private enter(r: RawActor, kind: Actor["kind"], t: number): Actor {
    const c = centre([r.x, r.y]);
    const a: Actor = { id: r.id, kind, name: r.name ?? r.id, role: r.role ?? null, x: c.x, z: c.z, h: 0, v: 0,
      t, track: [{ t, x: r.x, y: r.y }], descs: [], events: [], route: null, leg: 0, goal: null, goalLeft: 0,
      spot: null, settled: null, seated: false, step: null, stepEnds: null, greeted: -99, now: "", carry: [], carryKnown: false, thinking: false, blocked: null,
      acts: [], pause: 0, restSince: this.time, stuck: 0, side: hash(r.id) % 2 ? 1 : -1, exit: null, wasRaining: this.world.raining, fill: null, fillN: 0,
      nextFill: this.time + 4 + hash(r.id) % 9, gone: null };
    this.actors.set(r.id, a);
    this.describe(a, this.desc(r, t));
    return a;
  }

  private desc(r: RawActor, t: number): Desc {
    return { t, now: r.now, steps: r.steps, blocked: r.blocked_reason, thinking: !!r.thinking, carry: r.carry ?? null };
  }

  /** Lay the way from the last known tile to this one, tile by tile, as the engine walks it. */
  private follow(r: RawActor, kind: Actor["kind"], t: number) {
    let a = this.actors.get(r.id);
    if (!a) {
      this.at(t, () => { if (!this.actors.has(r.id)) this.place(this.enter(r, kind, this.T)); });
      return;
    }
    a = a as Actor;
    if (r.role) a.role = r.role;
    a.descs.push(this.desc(r, t));
    const p = a.track[a.track.length - 1];
    if (p.x === r.x && p.y === r.y) {
      const before = a.track[a.track.length - 2];
      if (before && before.x === p.x && before.y === p.y) p.t = t; else a.track.push({ t, x: r.x, y: r.y });
      return;
    }
    const way = this.nav.findPath([p.x, p.y], [r.x, r.y]) ?? [[r.x, r.y] as Tile];
    const start = Math.max(p.t, t - way.length / 1.45 - 0.2);
    if (start > p.t + 0.01) a.track.push({ t: start, x: p.x, y: p.y });
    way.forEach(([x, y], i) => a.track.push({ t: start + (t - start) * (i + 1) / way.length, x, y }));
  }

  /** The tile position at `t`, whether it is on the move then, and the tile ahead. */
  private trackAt(a: Actor, t: number): { x: number; y: number; moving: boolean; ahead: Way } {
    const tr = a.track;
    let i = 0;
    while (i < tr.length - 1 && tr[i + 1].t <= t) i++;
    const p = tr[i], q = tr[i + 1];
    if (!q) return { x: p.x, y: p.y, moving: false, ahead: p };
    if (p.x === q.x && p.y === q.y) {
      const next = tr[i + 2];                       // a breath between two walks is not a stop
      return { x: p.x, y: p.y, moving: !!next && q.t - p.t < 1 && i > 0, ahead: next && q.t - t < 0.4 ? next : q };
    }
    const f = clamp((t - p.t) / Math.max(0.01, q.t - p.t), 0, 1), next = tr[i + 2] ?? q;
    return { x: p.x + (q.x - p.x) * f, y: p.y + (q.y - p.y) * f, moving: true, ahead: f > 0.5 ? next : q };
  }
  private tile(a: Actor): Tile {
    const p = this.trackAt(a, a.t);
    return [Math.round(p.x), Math.round(p.y)];
  }
  /** When the track next leaves the spot it is on; Infinity when it isn't known to. */
  private leaves(a: Actor): number {
    for (let i = 0; i < a.track.length - 1; i++) {
      const p = a.track[i], q = a.track[i + 1];
      if (q.t > a.t && (p.x !== q.x || p.y !== q.y)) return Math.max(p.t, a.t);
    }
    return Infinity;
  }

  private advance(a: Actor, dt: number) {
    const lag = this.T - a.t;
    let to = Math.min(this.T, a.t + dt * (lag > 0.05 ? 1.3 : 1));
    if (a.pause > this.time && lag < 2.5) to = Math.min(to, a.t);
    if (lag < MAX_LAG) {
      // Wait for the feet: don't show a result, or walk off, before the work was seen.
      const due = a.events.find((e) => this.handsOn(e)), leave = this.leaves(a);
      const busy = !!due || (a.step !== null && HANDS_ON.has(a.step.op));
      const ready = a.settled !== null && this.time - a.settled > LEARN_MS && !a.fill;
      if (busy && !ready && !this.trackAt(a, a.t).moving && this.focus(a)) to = Math.min(to, Math.max(a.t, Math.min(due ? due.tick / TICK_HZ : Infinity, leave) - 0.02));
    }
    a.t = Math.max(a.t, to);
    this.catchUp(a);
    if (a.stepEnds !== null && a.t > a.stepEnds) { a.step = null; a.stepEnds = null; }      // steps follow each other a tick apart
  }
  private handsOn(e: RawEvent): boolean {
    return ["pickup", "drop", "piece_placed", "object_first_ready", "object_repaired", "tool_repaired", "object_used", "shared_meal",
      "object_dismantled"].includes(e.kind) || (e.kind === "step_done" && e.data?.op === "plant");
  }

  private catchUp(a: Actor) {
    while (a.track.length > 2 && a.track[1].t < a.t - 1) a.track.shift();
    while (a.descs.length || a.events.length) {
      const d = a.descs[0]?.t ?? Infinity, e = (a.events[0]?.tick ?? Infinity) / TICK_HZ;
      if (Math.min(d, e) > a.t) break;
      if (e <= d) this.actorEvent(a, a.events.shift() as RawEvent); else this.describe(a, a.descs.shift() as Desc);
    }
  }

  private describe(a: Actor, d: Desc) {
    if (typeof d.now === "string") a.now = d.now;
    a.thinking = d.thinking;
    if (d.carry) { a.carry = d.carry; a.carryKnown = true; }
    if (d.steps || d.now !== undefined) {
      const live = d.steps?.find((s) => s.state === "active"), cap = live?.op ? { op: live.op, target: live.target ?? null } : captionStep(d.now);
      if (cap) {
        if (!a.step || a.step.op !== cap.op || a.step.target !== cap.target) a.step = { id: null, ...cap, habit: false };
        a.stepEnds = null;
      } else if (a.step && !a.step.habit) a.stepEnds ??= a.t + 0.7;
    }
    if (d.blocked) {
      if (a.blocked?.reason !== d.blocked) a.blocked = { reason: d.blocked, since: this.time };
    } else if (d.blocked === null) a.blocked = null;
  }

  // --- events -----------------------------------------------------------------------

  private ctx(a: Actor | null): Ctx {
    return { tile: a ? this.tile(a) : null, op: a?.step?.op ?? null, target: a?.step?.target ?? null, carry: a ? [...a.carry] : [] };
  }

  private change(e: RawEvent, a: Actor | null) {
    const before = this.world.objects.size, bridge = this.world.bridge.length, paths = this.world.paths.length;
    this.world.apply(e, this.ctx(a));
    if (before !== this.world.objects.size || bridge !== this.world.bridge.length || paths !== this.world.paths.length
      || e.kind === "object_moved" || e.kind === "object_first_ready") this.relayout();
  }

  private globalEvent(e: RawEvent) {
    const quiet = e.tick <= this.quietBefore, o = this.world.objectOf(e), r = REACTIONS[e.kind];
    if (e.actor && !this.actors.has(e.actor)) {
      const x = Number(e.data?.x ?? 32), y = Number(e.data?.y ?? 20);
      if (e.kind === "character_joined") this.place(this.enter({ id: e.actor, x, y }, "character", this.T));
    }
    this.change(e, null);
    if (e.kind === "session_opened") this.live = true;
    if (e.kind === "session_closed") this.live = false;
    if (quiet || !r) return;
    const p = o ? this.where(o.id) : e.kind.startsWith("tool_") ? centre(this.world.places.workshop ?? [38, 27]) : centre(this.world.places.square ?? [32, 20]);
    const icon = this.icon(e, r, null);
    if (r.cue && (e.kind !== "shared_meal" || !this.recently(`meal:${o?.id}`, 20)))
      this.cue({ type: r.cue, actor: e.actor ?? null, object: o?.id ?? null, icon: icon ?? undefined, ...p, interest: r.interest ?? 0.3 });
    const who = r.all ? [...this.actors.values()] : e.kind === "tool_broken" || e.kind === "garden_ripe" || e.kind === "rack_done"
      ? [...this.actors.values()].filter((a) => dist(a, p) < 4) : [];
    for (const a of who) if (!this.sleeping(a)) this.act(a, { motion: r.motion ?? null, emotion: r.emotion ?? "happy", icon: hash(a.id + e.seq) % 3 || !r.all ? icon : null,
      face: r.all ? null : p, delay: (hash(a.id + e.kind) % 10) / 12, secs: r.secs ?? 2, rank: 1 });
  }

  private actorEvent(a: Actor, e: RawEvent) {
    const d = e.data ?? {}, quiet = e.tick <= this.quietBefore, o = this.world.objectOf(e);
    const text = e.public_text ?? "";
    this.change(e, a);
    if (quiet) {                    // history: the snapshot already shows what came of it
      if (e.kind === "step_blocked" && a.blocked && a.blocked.reason === d.reason) a.blocked.since = Math.min(a.blocked.since, this.time - (a.t - e.tick / TICK_HZ));
      return;
    }
    if (e.kind === "step_started") {
      a.stepEnds = null;
      const m = /^[^:]+: ([a-z_]+)(?: (\S+))?$/.exec(text), op = typeof d.op === "string" ? d.op : m?.[1] ?? "idle";
      a.step = { id: e.subjects?.[0] ?? null, op, target: m && m[1] === op ? m[2] ?? null : a.step?.op === op ? a.step.target : null, habit: !!d.habit };
    }
    if (e.kind === "visit_started") {
      const who = (e.subjects ?? []).filter((s) => s !== a.id && this.actors.has(s));
      if (d.together && who[0]) {
        this.greet(a, this.actors.get(who[0]) as Actor, 0.9);
      } else if (e.subjects?.[0]) {
        a.stepEnds = null;
        a.step = { id: null, op: "visit", target: e.subjects[0], habit: true };
        if (who[0]) this.greet(a, this.actors.get(who[0]) as Actor, 0.6);
      }
      return;
    }
    if (e.kind === "visit_ended") { if (a.step?.op === "visit") a.stepEnds = a.t + 0.7; return; }
    if (e.kind === "invite_answered") {
      const yes = d.reply === "accept", from = this.actors.get(e.subjects?.[0] ?? "");
      if (from) this.talk(a, from, yes ? "check" : "cross", yes ? "happy" : "sad", 2.4, null);
      this.cue({ type: yes ? "accepted" : "declined", actor: a.id, other: from?.id ?? null, icon: yes ? "check" : "cross", x: a.x, z: a.z, interest: 0.55 });
      return;
    }
    if (e.kind === "guess_resolved") { this.guessed(a, e); return; }
    if (/^step_(done|failed|skipped)$/.test(e.kind)) {
      const op = d.op ?? a.step?.op;
      if (a.step && (a.step.id === null || a.step.id === e.subjects?.[0])) a.stepEnds = a.t + 0.7;
      if (e.kind === "step_done" && op === "plant") {
        if (!a.carryKnown) a.carry = a.carry.filter((m) => m !== "seeds");
        const bed = this.nearestObject(a, "garden_bed", 3);
        this.cue({ type: "planted", actor: a.id, object: bed?.id ?? null, icon: "sprout", x: a.x, z: a.z, interest: 0.45 });
        this.act(a, { emotion: "happy", icon: "sprout", secs: 1.8, rank: 2 });
      }
      this.flags.forEach((f) => { if (f.id === e.subjects?.[0]) f.until = Math.min(f.until, this.time + 12); });
    }
    if (!a.carryKnown) {
      if (e.kind === "pickup" && typeof d.material === "string") a.carry = [...a.carry, d.material].slice(-6);
      if (e.kind === "drop") a.carry = [];
      if (e.kind === "piece_placed") a.carry = a.carry.slice(0, -1);
    }
    if (e.kind === "step_blocked") {
      const reason = String(d.reason ?? text.split("blocked: ")[1] ?? "");
      if (a.blocked?.reason !== reason) a.blocked = { reason, since: this.time };
    }
    if (e.kind === "step_unblocked") a.blocked = null;
    const r = REACTIONS[e.kind];
    if (!r) return;
    // The same trouble again within half a minute is not news.
    if (["step_blocked", "queue_edited", "command_refused", "guess_made"].includes(e.kind)
      && this.recently(`${a.id}:${e.kind}:${e.kind === "step_blocked" ? a.blocked?.reason : ""}`, e.kind === "step_blocked" ? 30 : 8)) return;
    const icon = this.icon(e, r, o?.kind ?? null);
    if (e.kind === "guess_made") this.plantFlag(a, e.subjects?.[0] ?? String(e.seq));
    if (e.kind === "resident_retired") { const r2 = this.actors.get(e.subjects?.[0] ?? ""); if (r2) r2.gone = this.time + 6; }
    const who = [d.to, ...(e.subjects ?? [])].map((s) => this.actors.get(String(s))).find((b) => b && b !== a)
      ?? (r.talk ? this.neighbour(a, 3.5) : null);
    if (r.talk) {
      this.talk(a, who ?? null, icon, r.emotion ?? "happy", r.secs ?? 2.6, r.cue ? { type: r.cue, interest: r.interest ?? 0.3 } : null, r.motion);
      return;
    }
    if (r.cue) this.cue({ type: r.cue, actor: a.id, object: o?.id ?? null, icon: icon ?? undefined, x: a.x, z: a.z, interest: r.interest ?? 0.3 });
    this.act(a, { motion: r.motion ?? null, emotion: r.emotion ?? null, icon, mood: r.mood, secs: r.secs ?? 2, rank: 3, face: o ? this.where(o.id) : null });
    if (e.kind === "object_first_ready" || e.kind === "wish_granted" || e.kind === "moment_marked")
      for (const b of this.actors.values()) if (b !== a && !this.sleeping(b) && dist(a, b) < 6)
        this.act(b, { motion: "cheer", emotion: "happy", icon: "heart", face: a.id, delay: 0.3 + (hash(b.id) % 8) / 10, secs: 2.2, rank: 2 });
  }

  private icon(e: RawEvent, r: { icon?: Icon | "text" }, kind: string | null): Icon | null {
    if (r.icon !== "text") return r.icon ?? null;
    const m = asMaterial(e.data?.material ?? (Array.isArray(e.data?.materials) ? e.data.materials[0] : null));
    if (m && e.kind !== "step_blocked") return m;
    if (kind && KINDLY.has(e.kind)) return kindIcon(kind);
    if (e.kind === "step_blocked") return reasonIcon(String(e.data?.reason ?? (e.public_text ?? "").split("blocked: ")[1] ?? ""));
    return textIcon((e.public_text ?? "").replace(/^\w+: /, ""));
  }

  private recently(key: string, secs: number): boolean {
    const at = this.lastCue.get(key);
    if (at !== undefined && this.time - at < secs) return true;
    this.lastCue.set(key, this.time);
    return false;
  }

  private cue(c: Omit<Cue, "at">, delay = 0) { this.laterCues.push({ ...c, at: this.time + delay }); }

  private act(a: Actor, o: { motion?: Motion | null; emotion?: Emotion | null; icon?: Icon | null; mood?: Act["mood"];
    face?: Act["face"]; delay?: number; secs: number; rank: number }) {
    const from = this.time + (o.delay ?? 0);
    a.acts = a.acts.filter((x) => x.until > this.time);
    a.acts.push({ from, until: from + o.secs, motion: o.motion ?? null, emotion: o.emotion ?? null, icon: o.icon ?? null,
      mood: o.mood ?? "want", face: o.face ?? null, rank: o.rank });
  }
  private acting(a: Actor): Act | null {
    let best: Act | null = null;
    for (const x of a.acts) if (x.from <= this.time && x.until > this.time && (!best || x.rank > best.rank || (x.rank === best.rank && x.from > best.from))) best = x;
    return best;
  }

  /** One says something, the other listens; lines between the same people take turns. */
  private talk(a: Actor, b: Actor | null, icon: Icon | null, emotion: Emotion, secs: number, cue: { type: Cue["type"]; interest: number } | null, motion: Motion = "talk") {
    const start = Math.min(this.time + 6, Math.max(this.time, this.talkUntil.get(a.id) ?? 0, b ? this.talkUntil.get(b.id) ?? 0 : 0));
    const delay = start - this.time;
    this.talkUntil.set(a.id, start + secs);
    if (b) this.talkUntil.set(b.id, start + secs);
    const near = b && dist(a, b) < 5 ? b : null;
    this.act(a, { motion, emotion, icon, mood: "talking", face: near?.id ?? null, delay, secs, rank: 4 });
    if (near && !this.sleeping(near)) this.act(near, { motion: "idle", emotion: "curious", face: a.id, delay: delay + 0.15, secs: secs + 0.2, rank: 2 });
    if (cue) this.cue({ ...cue, actor: a.id, other: b?.id ?? null, icon: icon ?? undefined, x: a.x, z: a.z }, delay);
  }

  /** Two people meet: stop, face, wave, and have a word. */
  private greet(a: Actor, b: Actor, interest: number, chat = true) {
    const key = a.id < b.id ? `${a.id}|${b.id}` : `${b.id}|${a.id}`;
    const again = this.time - (this.met.get(key)?.at ?? -999) < 300;
    this.met.set(key, { at: this.time, apart: false });
    const near = dist(a, b) < 4;
    a.greeted = b.greeted = this.time;
    [a, b].forEach((p, i) => {
      if (near) p.pause = this.time + 1.5;
      this.act(p, { motion: "wave", emotion: "happy", icon: i ? null : "heart", mood: "talking", face: (i ? a : b).id, delay: i * 0.25, secs: 1.35, rank: 3 });
      this.talkUntil.set(p.id, this.time + 1.5);
    });
    this.cue({ type: "meet", actor: a.id, other: b.id, icon: "heart", x: (a.x + b.x) / 2, z: (a.z + b.z) / 2, interest: again ? interest * 0.4 : interest });
    if (chat) this.smallTalk(a, b, 2);
  }
  private smallTalk(a: Actor, b: Actor, lines: number) {
    const icons: Icon[] = this.world.raining ? ["rain", "chat", "heart", "shelter"] : ["chat", "sun", "heart", "note", "sprout", "star", "tree"];
    for (let i = 0; i < lines; i++) {
      const [p, q] = i % 2 ? [b, a] : [a, b];
      this.talk(p, q, icons[hash(p.id + q.id + Math.floor(this.time) + i) % icons.length], "happy", 2.1, null);
    }
  }

  private meetings(all: Actor[]) {
    for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
      const a = all[i], b = all[j], d = dist(a, b), key = a.id < b.id ? `${a.id}|${b.id}` : `${b.id}|${a.id}`;
      const m = this.met.get(key);
      if (d > 3.5) { if (m) m.apart = true; else this.met.set(key, { at: -99, apart: true }); continue; }
      if (d > 1.75 || !m?.apart || this.time - m.at < 90) continue;
      if (this.sleeping(a) || this.sleeping(b) || this.acting(a)?.rank === 4 || this.acting(b)?.rank === 4) continue;
      const walkers = [a, b].filter((p) => p.v > 0.3);
      if (!walkers.length || walkers.some((p) => this.T - p.t > 2) || this.nav.terrain(...this.tileOf(a)) === "B") continue;
      if (this.time - Math.max(a.greeted, b.greeted) < 14) continue;
      this.greet(a, b, 0.4, walkers.every((p) => this.leaves(p) > p.t + 5));
    }
  }

  // --- guesses -------------------------------------------------------------------------

  private plantFlag(a: Actor, id: string) {
    const mine = this.flags.filter((f) => f.actor === a.id && f.state === "waiting");
    if (mine.length >= 3) mine[0].until = this.time;
    for (let r = 0.7; r < 3; r += 0.3) for (let k = 0; k < 8; k++) {
      const an = (k + hash(id) % 8) * Math.PI / 4, x = a.x + Math.sin(an) * r, z = a.z + Math.cos(an) * r;
      if (!this.nav.free(x, z) || this.flags.some((f) => dist(f, { x, z }) < 0.5) || (r < 2 && [...this.actors.values()].some((b) => dist(b, { x, z }) < 0.6))) continue;
      this.flags.push({ id, actor: a.id, x, z, state: "waiting", until: this.time + 240 });
      return;
    }
  }
  private guessed(a: Actor, e: RawEvent) {
    const f = this.flags.find((x) => x.id === e.subjects?.[0]), ok = e.data?.ok;
    if (typeof ok !== "boolean") {            // nothing settled it: a shrug
      if (f) f.until = this.time + 2;
      this.act(a, { emotion: "curious", icon: "question", secs: 2, rank: 3 });
      return;
    }
    if (f) { f.state = ok ? "right" : "wrong"; f.until = this.time + 14; }
    this.cue({ type: ok ? "guess_right" : "guess_wrong", actor: a.id, icon: ok ? "check" : "cross", x: a.x, z: a.z, interest: 0.75 });
    this.act(a, { motion: ok ? "cheer" : "look", emotion: ok ? "happy" : "sad", icon: ok ? "check" : "cross", secs: 2.8, rank: 4 });
  }

  // --- the set ----------------------------------------------------------------------------

  private setWorld(raw: RawWorld, tick: number) { this.world.load(raw, tick); this.relayout(); }

  private relayout() {
    this.nav.setOverlays(this.world.bridge, this.world.paths);
    const src = [...this.world.sources.values()].map((s) => centre([s.x, s.y]));
    if (!this.layout.update([...this.world.objects.values()], src, this.world.places)) return;
    this.homeOf = null;
    {      for (const a of this.actors.values()) if (a.spot) a.spot.key = "";       // look for a place again
    }
  }
  private where(id: string): Pt {
    const p = this.layout.placed.get(id);
    return p ? { x: p.x, z: p.z } : { x: 0, z: 0 };
  }
  private tileOf(p: Pt): Tile { return [Math.floor(p.x + 32), Math.floor(p.z + 20)]; }

  private piecePos(p: { id: string; x: number; y: number }): Pt {
    const tile = `${p.x},${p.y}`, old = this.loosePos.get(p.id);
    if (old?.tile === tile) return old;
    const c = centre([p.x, p.y]), busy = Object.values(this.world.places).some((q) => q[0] === p.x && q[1] === p.y);
    let at: Pt = this.nav.nearestFree(c.x, c.z);
    const others = [...this.loosePos.entries()].filter(([id]) => id !== p.id).map(([, q]) => q);
    for (let i = busy ? 12 : 1; i < 160; i++) {          // a sunflower spiral, leaving the middle of a place open
      const r = 0.3 * Math.sqrt(i), q = { x: c.x + Math.sin(i * 2.39996) * r, z: c.z + Math.cos(i * 2.39996) * r };
      if (this.nav.free(q.x, q.z) && !others.some((o) => dist(o, q) < 0.4)) { at = q; break; }
    }
    this.loosePos.set(p.id, { ...at, tile });
    return at;
  }

  // --- where to stand ------------------------------------------------------------------------

  private nearestObject(p: Pt, kind: string, within: number) {
    let best = null as { id: string; kind: string } | null, bd = within;
    for (const [id, o] of this.layout.placed) {
      const d = dist(o, p);
      if (o.kind === kind && d < bd) { bd = d; best = { id, kind }; }
    }
    return best;
  }

  private resolve(a: Actor, target: string | null, op: string): Focus | null {
    const tile = this.tile(a), close = (x: number, y: number, r = 2) => Math.max(Math.abs(x - tile[0]), Math.abs(y - tile[1])) <= r;
    const object = (id: string): Focus | null => {
      const o = this.world.objects.get(id) ?? this.world.objects.get(this.world.projects.get(id) ?? "");
      return o && close(o.x, o.y) ? { id: o.id, kind: o.kind ?? "", what: "object", at: this.where(o.id) } : null;
    };
    const source = (id: string): Focus | null => {
      const s = this.world.sources.get(id);
      return s && close(s.x, s.y, 1) ? { id, kind: s.kind ?? "", what: "source", at: centre([s.x, s.y]) } : null;
    };
    const piece = (id: string): Focus | null => {
      const p = this.world.loose.get(id);
      return p && close(p.x, p.y, 1) ? { id, kind: p.m, what: "piece", at: this.piecePos(p) } : null;
    };
    if (op === "plant" || op === "harvest") {
      const bed = this.world.bed(target, tile, op === "harvest") ?? this.world.bed(target, tile, op !== "harvest");
      return bed ? object(bed.id) : null;
    }
    if (!target) return null;
    const t = target.toLowerCase().split(">")[0], bare = t.split(":").pop() as string;
    const who = this.actors.get(t) ?? [...this.actors.values()].find((b) => b.name.toLowerCase() === t);
    if (who && who !== a && dist(who, centre(tile)) < 3) return { id: who.id, kind: "actor", what: "actor", at: who };
    if (asMaterial(t)) {
      for (const s of this.world.sources.values()) if (s.material === t && s.x === tile[0] && s.y === tile[1]) return source(s.id);
      for (const p of this.world.loose.values()) if (p.m === t && close(p.x, p.y, 1)) return piece(p.id);
      return null;
    }
    return object(bare) ?? source(bare) ?? piece(bare);
  }

  /** The thing this actor is busy with right now, if it is within reach. */
  private focus(a: Actor): (Focus & { op: string }) | null {
    const due = a.events.find((e) => this.handsOn(e));
    if (due && due.tick / TICK_HZ - a.t < 3) {
      const op = { pickup: "pickup", drop: "drop", piece_placed: "place", object_first_ready: "place", object_repaired: "repair",
        object_used: "use", shared_meal: "harvest", step_done: "plant", object_dismantled: "dismantle" }[due.kind];
      const target = typeof due.data?.from === "string" ? due.data.from : this.world.objectOf(due)?.id ?? (due.kind === "step_done" ? a.step?.target ?? null : null);
      const f = op ? this.resolve(a, target, op) : null;
      if (f && op) return { ...f, op };
    }
    if (!a.step) return null;
    const f = this.resolve(a, a.step.target, a.step.op);
    return f ? { ...f, op: a.step.op } : null;
  }

  private spotsFor(a: Actor, f: Focus | null, sit: boolean, tile: Tile): Spot[] {
    const c = centre(tile), out: Spot[] = [];
    const ring = (o: Pt, radii: number[], n: number, face: boolean) => {
      const start = face ? toward(o, a) : 0;
      for (const r of radii) for (let k = 0; k < n; k++) {
        const an = start + (k % 2 ? -1 : 1) * Math.ceil(k / 2) * Math.PI * 2 / n;
        const p = { x: o.x + Math.sin(an) * r, z: o.z + Math.cos(an) * r };
        out.push({ ...p, face: face ? toward(p, o) : null, seat: false, entry: null });
      }
    };
    const placed = f?.what === "object" ? this.layout.placed.get(f.id) : undefined;
    if (placed && placed.kind !== "footbridge") out.push(...spotsAt(placed, sit));
    else if (f?.what === "source") ring(f.at, [0.95, 1.2], 8, true);
    else if (f?.what === "actor") ring(this.actors.get(f.id)?.spot ?? f.at, [0.95, 1.2], 8, true);
    else if (f?.what === "piece") ring(f.at, [0.4, 0.6], 8, true);
    out.push({ ...c, face: null, seat: false, entry: null });
    ring(c, [0.95, 1.5, 2.1, 2.7, 3.4, 4.2], 12, false);
    return out;
  }

  private choose(a: Actor, spots: Spot[], key: string, tile: string) {
    const others = [...this.actors.values()].filter((b) => b !== a && b.spot);
    const ok = (s: Spot) => {
      if (s.seat ? s.entry && !this.nav.free(s.entry.x, s.entry.z) : !this.nav.free(s.x, s.z)) return false;
      return !others.some((b) => dist(b.spot as Spot, s) < (s.seat && b.spot?.seat ? 0.7 : ROOM));
    };
    const s = spots.find(ok) ?? { ...this.nav.nearestFree(a.x, a.z), face: null, seat: false, entry: null };
    a.spot = { ...s, key, tile };
    a.settled = null;
    this.goTo(a, s, s.entry);
  }

  private goTo(a: Actor, p: Pt, entry: Pt | null = null) {
    if (a.goal && dist(a.goal, p) < 0.02) {
      if (!a.route) this.arrive(a);
      return;
    }
    a.goal = { x: p.x, z: p.z };
    const from: Pt = { x: a.x, z: a.z }, dest = entry ?? p;
    let head: Pt[] = [];
    const out = a.seated && a.exit ? a.exit : null;
    if (out) head = [from];
    const way = this.nav.route(out ?? from, dest) ?? null;
    a.seated = false;
    a.route = way ? [...head, ...way, ...(entry ? [{ x: p.x, z: p.z }] : [])] : null;
    if (!way) a.goal = null;
    a.leg = 1;
    a.settled = null;
  }

  // --- what to do next -----------------------------------------------------------------------

  private decide(a: Actor) {
    if (!this.live) { this.atHome(a); return; }
    const p = this.trackAt(a, a.t + LEAD);
    if (p.moving) {
      a.spot = null;
      a.fill = null;
      const c = centre([p.ahead.x, p.ahead.y]);
      this.goTo(a, this.nav.nearestFree(c.x, c.z));
      a.goalLeft = dist(c, centre([p.x, p.y]));
      return;
    }
    a.goalLeft = 0;
    const tile: Tile = [Math.round(p.x), Math.round(p.y)], name = tile.join();
    let f: (Focus & { op: string }) | Focus | null = this.focus(a), sit = false;
    if (f && "op" in f) sit = SITTING.has(f.op) && opMotion(f.op, f.kind) === "sit";
    if (!f) {
      const habit = this.habit(a);
      for (const kind of habit?.near ?? []) {
        f = this.thingNear(centre(tile), kind);
        if (f) { sit = habit?.motions[0] === "sit"; break; }
      }
      if (!f && a.step?.op === "rest") {
        f = this.thingNear(centre(tile), "bench");
        sit = true;
      }
    }
    this.fillTime(a, tile);
    if (a.fill) { this.follows(a, a.fill, tile, name); return; }
    const key = `${name}|${f?.id ?? ""}|${sit}`;
    if (a.spot?.key === key) return;
    if (!f && a.spot && a.spot.key && !a.spot.key.startsWith("fill") && a.spot.tile === name) { a.spot.key = key; return; }
    this.choose(a, this.spotsFor(a, f, sit, tile), key, name);
  }

  private follows(a: Actor, fill: Fill, tile: Tile, name: string) {
    const key = `fill${a.fillN}`;
    if (a.spot?.key !== key) {
      const spots = fill.at ? [{ ...this.nav.nearestFree(fill.at.x, fill.at.z), face: null, seat: false, entry: null }] : [];
      this.choose(a, [...spots, ...this.spotsFor(a, fill.focus, fill.motion === "sit", tile)], key, name);
    }
    if (a.settled === null || fill.begun) return;
    fill.begun = true;
    const b = fill.with ? this.actors.get(fill.with) : undefined;
    if (b && dist(a, b) < 2.2 && !this.sleeping(b)) {
      this.cue({ type: "talk", actor: a.id, other: b.id, icon: "chat", x: a.x, z: a.z, interest: 0.2 });
      this.smallTalk(a, b, 3);
    } else if (b) fill.until = this.time;
  }

  private habit(a: Actor): Habit | null { return a.step && !a.step.habit ? null : habitOf(a.now, a.role); }

  private thingNear(p: Pt, kind: string, within = 4.2): Focus | null {
    const o = this.nearestObject(p, kind, within);
    if (o) return { id: o.id, kind, what: "object", at: this.where(o.id) };
    for (const s of this.world.sources.values()) {
      const at = centre([s.x, s.y]);
      if (s.kind === kind && dist(at, p) < within) return { id: s.id, kind, what: "source", at };
    }
    return null;
  }

  /** Nobody stands like a post: between duties they potter, chat with a neighbour or stroll. */
  private fillTime(a: Actor, tile: Tile) {
    const due = a.events.find((e) => this.handsOn(e)), free = Math.min(this.live ? this.leaves(a) : Infinity, due ? due.tick / TICK_HZ : Infinity) - a.t;
    const duty = this.live && ((a.step && HANDS_ON.has(a.step.op)) || free < 3);
    if (a.fill && (duty || this.time > a.fill.until || this.world.raining !== a.wasRaining)) {
      a.fill = null;
      const resting = !this.live || a.step?.op === "rest" || a.step?.op === "visit";
      a.nextFill = this.time + (resting ? 12 : 5) + hash(a.id + a.fillN) % (resting ? 14 : 8);
    }
    a.wasRaining = this.world.raining;
    if (a.fill || duty || a.settled === null || this.time < a.nextFill || this.acting(a) || this.sleeping(a)) return;
    a.nextFill = this.time + 4;
    const n = hash(`${a.id}~${a.fillN + 1}`), dice = n % 10, home = this.live ? centre(tile) : a.spot ?? centre(tile);
    const begin = (f: Omit<Fill, "begun" | "until">, far: number, stay: number) => {
      if (free < far * 2 / WALK + stay * 0.6) return false;
      a.fillN++;
      a.fill = { ...f, begun: false, until: this.time + Math.min(far / 1.1 + stay, free - far / WALK) };
      return true;
    };
    if (dice < 4) {
      let b: Actor | null = null, bd = Math.max(4, this.roam * 0.8);
      for (const o of this.actors.values()) {
        const d = dist(o, a);
        if (o !== a && d < bd && o.settled !== null && !o.fill && !this.sleeping(o) && !this.acting(o) && this.leaves(o) - o.t > 8) { bd = d; b = o; }
      }
      if (b && begin({ kind: "chat", with: b.id, focus: { id: b.id, kind: "actor", what: "actor", at: b }, at: null, motion: "idle" }, bd, 7.5)) {
        b.nextFill = Math.max(b.nextFill, this.time + bd + 8);
        return;
      }
    }
    if (dice >= 7 && (this.manual || !this.live) && !this.world.raining) {
      for (let k = 0; k < 8; k++) {
        const an = hash(`${n}/${k}`) % 628 / 100, r = 3 + hash(`${k}/${n}`) % 100 / 100 * (this.roam - 3);
        const at = { x: home.x + Math.sin(an) * r, z: home.z + Math.cos(an) * r };
        if (this.nav.free(at.x, at.z) && this.nav.clear(at, this.nav.nearestFree(home.x, home.z)) && begin({ kind: "stroll", with: null, focus: null, at, motion: "look" }, r, 4)) return;
      }
    }
    if (this.live && !this.manual && a.step?.op === "rest") return;       // resting is resting
    const things: Focus[] = [];
    const reach = Math.min(this.roam, 6);
    for (const [id, o] of this.layout.placed) if (o.kind !== "footbridge" && dist(o, home) < reach) things.push({ id, kind: o.kind, what: "object", at: this.where(id) });
    for (const s of this.world.sources.values()) if (dist(centre([s.x, s.y]), home) < reach) things.push({ id: s.id, kind: s.kind ?? "", what: "source", at: centre([s.x, s.y]) });
    const f = things.length ? things[(n >>> 8) % things.length] : null;
    if (!f) return;
    const ways: Record<string, Motion[]> = { garden_bed: ["plant", "dig", "look"], stone_pile: ["look", "dig"], tree: ["look"], reed_patch: ["look", "pickup"],
      bench: ["sit"], shelter: ["hammer", "sit", "look"], drying_rack: ["place", "look"] };
    const motions = ways[f.kind] ?? ["look"];
    begin({ kind: "work", with: null, focus: f, at: null, motion: motions[(n >>> 12) % motions.length] }, dist(f.at, a), 7 + n % 6);
  }

  // --- between sessions ---------------------------------------------------------------------

  /** Seats around the square for the quiet hours: benches, a sleeper under each roof, then a ring on the grass. */
  private homes(): Map<string, Spot & { sleep: boolean }> {
    if (this.homeOf) return this.homeOf;
    const sq = centre(this.world.places.square ?? [32, 20]), awake: Spot[] = [], beds: Spot[] = [];
    for (const [, o] of [...this.layout.placed].map(([id, o]) => [{ id }, o] as const).sort((p, q) => byId(p[0], q[0]))) {
      if (dist(o, sq) > 9 || (o.kind !== "bench" && o.kind !== "shelter")) continue;
      (o.kind === "bench" ? awake : beds).push(...spotsAt(o, true).filter((s) => s.seat && s.entry && this.nav.free(s.entry.x, s.entry.z)));
    }
    for (const r of [1.35, 2.2, 3.1]) for (let k = 0; k < 6; k++) {
      const an = (k + 0.5) * Math.PI / 3 + (r > 2 ? Math.PI / 6 : 0), p = { x: sq.x + Math.sin(an) * r, z: sq.z + Math.cos(an) * r };
      if (this.nav.free(p.x, p.z) && !awake.some((s) => dist(s, p) < ROOM || (s.entry && dist(s.entry, p) < ROOM))) awake.push({ ...p, face: toward(p, sq), seat: false, entry: null });
    }
    // Neighbours on every bench first would leave the ring empty: fill one, then the other.
    const seats = awake.filter((s) => s.seat), ring = awake.filter((s) => !s.seat), order: Spot[] = [];
    while (seats.length || ring.length) order.push(...seats.splice(0, 2), ...ring.splice(0, 1));
    const map = new Map<string, Spot & { sleep: boolean }>();
    [...this.actors.values()].sort((a, b) => hash(a.id) - hash(b.id)).forEach((a, i) => {
      const bed = i % 3 === 2 ? beds.shift() : undefined, s = bed ?? order.shift();
      if (s) map.set(a.id, { ...s, sleep: !!bed });
    });
    this.homeOf = map;
    return map;
  }

  private atHome(a: Actor) {
    a.goalLeft = 0;
    a.step = null;
    a.blocked = null;
    const home = this.homes().get(a.id), tile = this.tileOf(home ?? a);
    this.fillTime(a, tile);
    if (a.fill) { this.follows(a, a.fill, tile, "home"); return; }
    if (a.spot?.key === "home" || !home) return;
    a.spot = { ...home, key: "home", tile: "home" };
    this.goTo(a, home, home.entry);
  }

  private sleeping(a: Actor): boolean {
    if (a.settled === null || a.fill) return false;
    if (!this.live) return !!this.homes().get(a.id)?.sleep || /^asleep/.test(a.now) && hash(a.id) % 2 === 0;
    if (/^asleep/.test(a.now)) return true;
    // A long rest under a roof turns into a nap.
    return a.step?.op === "rest" && a.seated && this.time - a.settled > 60 && this.focus(a)?.kind === "shelter";
  }

  private neighbour(a: Actor, within: number): Actor | null {
    let best: Actor | null = null, bd = within;
    for (const b of this.actors.values()) {
      const d = dist(a, b);
      if (b !== a && d < bd && !this.sleeping(b)) { bd = d; best = b; }
    }
    return best;
  }

  // --- feet ------------------------------------------------------------------------------------

  /** Put someone where they belong without walking there: the first look, or after a long nap of the page. */
  private place(a: Actor) {
    this.decide(a);
    if (a.spot) { a.x = a.spot.x; a.z = a.spot.z; this.arrive(a); a.settled = this.time - 5; } else if (a.goal) { a.x = a.goal.x; a.z = a.goal.z; a.route = null; }
    a.v = 0;
    a.h = this.facing(a);
  }
  private settleAll() {
    this.homeOf = null;
    for (const a of this.actors.values()) { a.spot = null; a.goal = null; a.route = null; a.seated = false; a.acts = []; }
    for (const a of this.actors.values()) this.place(a);
  }

  private arrive(a: Actor) {
    a.route = null;
    if (!a.spot || dist(a, a.spot) > 0.15) return;
    a.settled = this.time;
    a.seated = a.spot.seat;
    a.exit = a.spot.entry;
  }

  private facing(a: Actor): number {
    if (a.seated && a.spot?.face != null) return a.spot.face;
    const act = this.acting(a), at = typeof act?.face === "string" ? this.actors.get(act.face) : act?.face;
    if (at && dist(at, a) > 0.05) return toward(a, at);
    if (a.spot?.face != null) return a.spot.face;
    if (a.settled !== null && !this.sleeping(a)) {
      const b = this.neighbour(a, 1.9);
      if (b && b.v < 0.2) return toward(a, b);
    }
    return (hash(a.id + (a.spot?.key ?? "")) % 100 - 50) / 60;        // mostly towards the viewer
  }

  private walk(a: Actor, h: number, all: Actor[]) {
    const pts = a.route, held = a.pause > this.time;
    if (!pts || (held && a.v < 0.05)) {
      a.v = 0;
      const d = turn(a.h, this.facing(a));
      a.h += clamp(d * 5, -4, 4) * h;
      return;
    }
    // Which stretch of the route are we on, and how much is left?
    const end = pts.length - 1;
    const along = (i: number) => {
      const p = pts[i - 1], q = pts[i], l2 = (q.x - p.x) ** 2 + (q.z - p.z) ** 2;
      return l2 < 1e-9 ? 1 : ((a.x - p.x) * (q.x - p.x) + (a.z - p.z) * (q.z - p.z)) / l2;
    };
    while (a.leg < end && (along(a.leg) >= 1 || dist(a, pts[a.leg]) < 0.25)) a.leg++;
    let left = dist(a, pts[a.leg]);
    for (let i = a.leg; i < end; i++) left += dist(pts[i], pts[i + 1]);
    // Aim a little way down the route, so corners come out round.
    const f = clamp(along(a.leg), 0, 1), p = pts[a.leg - 1], q = pts[a.leg];
    let aim: Pt = { x: p.x + (q.x - p.x) * f, z: p.z + (q.z - p.z) * f }, look = 0.5;
    for (let i = a.leg; i <= end; i++) {
      const d = dist(aim, pts[i]);
      if (d >= look) { aim = { x: aim.x + (pts[i].x - aim.x) * look / d, z: aim.z + (pts[i].z - aim.z) * look / d }; break; }
      look -= d;
      aim = pts[i];
    }
    let want = WALK;
    if (!a.spot) {
      const behind = left - a.goalLeft;
      want = behind > 4 ? RUN : clamp(behind / LEAD, 0.7, HURRY);
    } else if (a.fill || !this.live) want = 1.15;
    else if (this.T - a.t > 0.6 || left > 6) want = HURRY;
    want = held ? 0 : Math.min(want, Math.sqrt(4 * left) + 0.03);
    let dir = toward(a, aim);
    if (left > 0.5) dir += this.dodge(a, all, dir);
    const d = turn(a.h, dir), spin = clamp(d * 9, -6.5, 6.5) * h;
    a.h += Math.abs(spin) > Math.abs(d) ? d : spin;
    want *= clamp(Math.cos(d), 0.04, 1);
    a.v += clamp(want - a.v, -6 * h, 3.2 * h);
    if (left < Math.max(0.01, a.v * h * 1.05)) {
      a.x = pts[end].x; a.z = pts[end].z;
      a.v = 0;
      this.arrive(a);
      return;
    }
    // The last hand's breadth is a straight step, so nobody circles their own spot.
    const course = left < 0.3 ? toward(a, aim) : a.h;
    const x = a.x + Math.sin(course) * a.v * h, z = a.z + Math.cos(course) * a.v * h;
    if (!this.nav.wet(x, z, 0.05)) { a.x = x; a.z = z; } else {
      const back = toward(a, pts[a.leg]), bx = a.x + Math.sin(back) * a.v * h, bz = a.z + Math.cos(back) * a.v * h;
      a.h += clamp(turn(a.h, back) * 9, -6.5, 6.5) * h;
      if (!this.nav.wet(bx, bz, 0.05)) { a.x = bx; a.z = bz; } else a.v = 0;
    }
    a.stuck = a.v < 0.25 && want > 0.3 ? a.stuck + h : Math.max(0, a.stuck - h);
  }

  /** Lean aside for whoever is ahead: keep right for people coming, pass standing ones on the open side. */
  private dodge(a: Actor, all: Actor[], dir: number): number {
    let lean = 0;
    for (const b of all) {
      if (b === a) continue;
      const dx = b.x - a.x, dz = b.z - a.z, ahead = dx * Math.sin(dir) + dz * Math.cos(dir), side = dx * Math.cos(dir) - dz * Math.sin(dir);
      if (ahead <= 0.05 || ahead > 1.6 || Math.abs(side) > 0.8) continue;
      const coming = b.v > 0.2 && Math.cos(b.h - dir) < 0;
      const away = coming ? -1 : Math.abs(side) > 0.06 ? -Math.sign(side) : a.side;
      lean += away * (1 - ahead / 1.6) * (1 - Math.abs(side) / 0.8) * 2;
    }
    return clamp(lean, -1.25, 1.25);
  }

  /** Bodies are solid: whoever is walking gives way. */
  private separate(all: Actor[], h: number) {
    for (let round = 0; round < 3; round++) for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
      const a = all[i], b = all[j], d = dist(a, b);
      if (d >= ELBOW) continue;
      const mass = (p: Actor) => (p.route && !(p.pause > this.time) ? 1 : p.seated ? 0 : p.settled !== null ? 0.02 : 0.3);
      let wa = mass(a), wb = mass(b);
      if (wa + wb === 0) continue;
      [wa, wb] = [wa / (wa + wb), wb / (wa + wb)];
      const an = d > 0.01 ? toward(b, a) : hash(a.id) % 6, push = Math.min(ELBOW - d, 4 * h);
      // A nudge along the shoulder too, so two who meet head on slide past each other.
      for (const [p, w, s] of [[a, wa, 1], [b, wb, -1]] as const) {
        const nx = Math.sin(an) * s, nz = Math.cos(an) * s, k = p.route ? 0.5 * p.side : 0;
        const x = p.x + (nx + nz * k) * push * w, z = p.z + (nz - nx * k) * push * w;
        if (!this.nav.wet(x, z, 0.05)) { p.x = x; p.z = z; }
      }
    }
    for (const a of all) if (a.stuck > 1.2) { a.stuck = 0; a.side = -a.side; a.goal = null; if (a.spot) a.spot.key = ""; }
  }

  // --- the picture --------------------------------------------------------------------------------

  private view(a: Actor): ActorView {
    const asleep = this.sleeping(a), act = asleep ? null : this.acting(a), f = this.live ? this.focus(a) : null;
    const walking = a.v > 0.15, there = a.settled !== null;
    let motion: Motion = "idle", emotion: Emotion = "neutral", want: ActorView["want"] = null, look: Pt | null = null;
    const idleWait = a.blocked !== null && (!a.step || a.step.op === "wait_for") && !a.fill;
    const pat = a.blocked ? patience(this.time - a.blocked.since) : null;
    const beat = this.time + hash(a.id) % 17;
    if (walking) motion = a.v > 2.5 ? "run" : "walk";
    else if (act?.motion && !(a.seated && act.motion === "look")) motion = act.motion;
    else if (asleep) motion = "sleep";
    else if (!there) motion = "idle";
    else if (a.fill) motion = a.fill.motion;
    else if (!this.live) motion = "sit";
    else if (idleWait) motion = "wait";
    else if (a.seated) motion = "sit";
    else if (a.step && !a.step.habit && a.step.op !== "walk") motion = opMotion(a.step.op, f?.kind ?? null);
    else {
      const ms = this.habit(a)?.motions ?? (a.thinking ? ["look"] : ["idle", "look", "idle"]);
      motion = ms[Math.floor(beat / 4.5) % ms.length] as Motion;
    }
    if (motion === "talk" && !act) motion = beat % 6 < 2.4 ? "talk" : "idle";       // a group takes turns

    if (act?.emotion) emotion = act.emotion;
    else if (pat && (idleWait || beat % 16 < 6)) emotion = pat.emotion;
    else if (!asleep && (motion === "sit" || a.fill) && beat % 20 < 9) emotion = "happy";
    if (act) want = act.icon ? { icon: act.icon, mood: act.mood } : null;
    else if (asleep) want = { icon: "sleep", mood: "want" };
    else if (a.blocked && pat && (idleWait || beat % 16 < 6)) want = { icon: pat.icon ?? reasonIcon(a.blocked.reason), mood: "waiting" };
    else if (this.live && a.step && HANDS_ON.has(a.step.op) && !a.fill) {
      const icon = this.aim(a.step.op, a.step.target, f);
      if (icon) want = { icon, mood: "want" };
    } else if (a.thinking && beat % 12 < 4) want = { icon: "idea", mood: "want" };

    if (act?.face) look = typeof act.face === "string" ? this.actors.get(act.face) ?? null : act.face;
    else if (!walking && !asleep) {
      if (a.fill?.focus) look = a.fill.focus.what === "actor" ? this.actors.get(a.fill.focus.id) ?? null : a.fill.focus.at;
      else if (f && !a.seated) look = f.at;
      else look = this.neighbour(a, 2.6);
    }
    return { id: a.id, kind: a.kind, x: a.x, z: a.z, heading: turn(0, a.h), speed: a.v, motion, emotion, want, asleep,
      carry: asMaterial(a.carry[a.carry.length - 1]), lookAt: look ? { x: look.x, z: look.z } : null };
  }

  private aim(op: string, target: string | null, f: Focus | null): Icon | null {
    if (op === "plant") return "sprout";
    if (op === "harvest") return "carrot";
    if (op === "repair") return target?.endsWith("saw") ? "saw" : "hammer";
    if (op === "keepsake") return "heart";
    if (op === "pickup") return asMaterial(target) ?? asMaterial(this.world.sources.get(target ?? "")?.material) ?? (f?.what === "piece" ? asMaterial(f.kind) : null);
    const o = this.world.objects.get(target ?? "");
    return o ? kindIcon(o.kind) : null;
  }

  private model(): SceneModel {
    const w = this.world, tick = this.T * TICK_HZ, at = (id: string) => this.layout.placed.get(id);
    const cues = this.cues.sort((a, b) => a.at - b.at);
    this.cues = [];
    return {
      time: this.time,
      actors: [...this.actors.values()].map((a) => this.view(a)),
      objects: [...w.objects.values()].map((o) => ({
        id: o.id, kind: o.kind ?? "unknown", ...this.where(o.id), rotation: at(o.id)?.rot ?? 0, ready: !!o.ready,
        slots: o.slots.map((s) => ({ m: asMaterial(s.m), filled: s.filled })), colour: o.decor?.colour ?? null,
        cracked: !!o.cracked, broken: !!o.broken, growth: w.growth(o, tick), rackLoad: o.load })),
      loose: [...w.loose.values()].flatMap((p) => { const m = asMaterial(p.m); return m ? [{ id: p.id, m, ...xz(this.piecePos(p)) }] : []; }),
      sources: [...w.sources.values()].map((s) => ({ id: s.id, kind: s.kind ?? "unknown", ...centre([s.x, s.y]),
        fullness: clamp((s.amount ?? 1) / (SOURCE_MAX[s.kind ?? ""] ?? Math.max(1, s.amount ?? 1)), 0, 1) })),
      flags: this.flags.map(({ id, actor, x, z, state }) => ({ id, actor, x, z, state })),
      paths: w.paths.map((t) => centre(t)),
      bridge: w.bridge.length > 0, raining: w.raining, wetness: this.wet, live: this.live, cues,
    };
  }
}

const xz = (p: Pt): Pt => ({ x: p.x, z: p.z });
const KINDLY = new Set(["project_started", "object_first_ready", "object_moved", "object_dismantled"]);
