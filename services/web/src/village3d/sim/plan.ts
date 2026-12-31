// A past day retold in minutes. Time is squeezed where little happens and runs
// at its own pace around the moments that matter. Nobody could walk every trip
// of the day that fast, so each actor acts out the most telling ones that fit;
// the rest still change the village, just unseen.
import { type RawActor, type RawEvent, type RawFrame, type RawSource, TICK_HZ, type Tile } from "./data.ts";
import { LANDMARKS, type Nav } from "./nav.ts";

const PACE = 1.75;             // tiles a second people manage on a trip, bends and all
const GRACE = 1;               // the sim lets an actor run a little late

export interface PlanInput { frames: RawFrame[]; events: RawEvent[]; sources: RawSource[]; places?: Record<string, number[]> | null }

/** Original tick → story seconds. */
export class Clock {
  private at: number[] = [0];
  readonly start: number;
  readonly length: number;
  /** `lead`: seconds before the day begins; `seconds`: the whole showing. */
  constructor(input: PlanInput, seconds: number, lead: number) {
    const ticks = [...input.frames.map((f) => f.tick), ...input.events.map((e) => e.tick)];
    this.start = Math.min(...ticks);
    const n = Math.max(1, Math.ceil((Math.max(...ticks) - this.start) / TICK_HZ)), sec = (tick: number) => Math.round((tick - this.start) / TICK_HZ);
    // How fast each second of the day passes: `floor` is the least it may have, the rest is shared out.
    const floor = new Float64Array(n), atLeast = (from: number, to: number, v: number) => {
      for (let i = Math.max(0, from); i < Math.min(n, to); i++) floor[i] = Math.max(floor[i], v);
    };
    const find = (kind: string, ok: (e: RawEvent) => boolean = () => true) => input.events.find((e) => e.kind === kind && ok(e));
    const centre = find("act_started")?.data?.object, raised = find("object_first_ready", (e) => centre !== undefined && e.data?.object === centre);
    if (centre !== undefined) {              // raising the shared build together gets about two minutes
      const end = raised ? sec(raised.tick) + 4 : Math.min(n, 240);
      atLeast(0, end, Math.min(1, 130 / end));
    }
    const party = find("celebration");
    if (party) atLeast(sec(party.tick) - 3, n, Math.min(1, 50 / Math.max(1, n - sec(party.tick))));
    const big = input.events.filter((e) => ["gift_given", "prize_found", "prize_taken", "act_started", "wish_granted"].includes(e.kind) || (e.kind === "visit_started" && e.data?.together));
    const half = Math.min(5, seconds * 0.35 / 2 / Math.max(1, big.length));
    for (const e of big) atLeast(Math.round(sec(e.tick) - half), Math.round(sec(e.tick) + half), 1);
    let lo = 0.02, hi = 1;
    for (let k = 0; k < 24; k++) {
      const mid = (lo + hi) / 2;
      if (floor.reduce((s, f) => s + Math.max(f, mid), 0) > seconds - lead) hi = mid; else lo = mid;
    }
    this.at = [lead];
    for (let i = 0; i < n; i++) this.at.push(this.at[i] + Math.max(floor[i], lo));
    this.length = this.at[n];
  }
  /** Ticks outside the day (a crop planted yesterday) run on in real time. */
  story(tick: number): number {
    const s = (tick - this.start) / TICK_HZ, n = this.at.length - 1;
    if (s <= 0) return this.at[0] + s;
    if (s >= n) return this.at[n] + s - n;
    const i = Math.floor(s);
    return this.at[i] + (this.at[i + 1] - this.at[i]) * (s - i);
  }
  original(t: number): number {
    let i = 0;
    while (i < this.at.length - 2 && this.at[i + 1] <= t) i++;
    return Math.round(this.start + (i + Math.min(1, Math.max(0, (t - this.at[i]) / Math.max(0.01, (this.at[i + 1] ?? t + 1) - this.at[i])))) * TICK_HZ);
  }
}

/** One thing an actor is seen doing, at one place. */
interface Stop { t: number; x: number; y: number; work: number; op: string | null; target: string | null; events: RawEvent[]; carry: string[] | null; near: number }
export interface Guide { id: string; kind: "character" | "resident"; t: number; row: RawActor }
export interface Plan { guides: Guide[]; events: (RawEvent & { t: number })[] }

const OP: Record<string, string> = { pickup: "pickup", drop: "drop", piece_placed: "place", object_first_ready: "place", object_repaired: "repair", tool_repaired: "repair",
  object_used: "use", object_first_use: "use", shared_meal: "harvest", object_dismantled: "dismantle", gift_given: "drop", visit_started: "visit" };

export function plan(input: PlanInput, clock: Clock, nav: Nav): Plan {
  const { frames, events } = input, places: Record<string, number[]> = { ...LANDMARKS, ...input.places };
  const kinds = new Map<string, "character" | "resident">();
  for (const f of frames) {
    for (const a of f.characters ?? []) kinds.set(a.id, "character");
    for (const a of f.residents ?? []) kinds.set(a.id, "resident");
  }
  const sources = new Map(input.sources.map((s) => [s.id, [s.x, s.y] as Tile]));
  const things = new Map<string, Tile>(), pieces = new Map<string, Tile>();
  const centre = events.find((e) => e.kind === "act_started")?.data?.object;
  const party = events.find((e) => e.kind === "celebration")?.tick ?? Infinity;
  const stops = new Map<string, Stop[]>([...kinds.keys()].map((id) => [id, []]));

  const far = (a: Tile, b: Tile): number => {
    const flat = Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]);
    // Straight across the grid unless water may be in the way.
    if (flat < 3 || ((a[1] > 6) === (b[1] > 6) && Math.max(a[0], b[0]) < 40)) return flat;
    return nav.findPath(a, b)?.length ?? 999;
  };
  /** Room for `s` between its neighbours in time? Then it is in. */
  const fit = (id: string, s: Stop): boolean => {
    const mine = stops.get(id);
    if (!mine) return false;
    let i = mine.length;
    while (i > 0 && mine[i - 1].t > s.t) i--;
    const p = mine[i - 1], q = mine[i], trip = (a: Stop, b: Stop) => Math.max(0, far([a.x, a.y], [b.x, b.y]) - a.near - b.near) * 0.88 / PACE;
    const grace = (a: Stop) => (a.events[0]?.kind === "gift_given" ? 0 : GRACE);
    if (p && s.t - p.t + grace(s) < trip(p, s) + s.work) return false;
    if (q && q.t - s.t + grace(q) < trip(s, q) + q.work) return false;
    mine.splice(i, 0, s);
    return true;
  };

  // Where each event happened, reading the day in order so moved and dropped things are found.
  type Wish = { id: string; rank: number; stop: Stop; piece: string | null; e: RawEvent };
  const wishes: Wish[] = [], lastPick = new Map<string, Wish>(), needs = new Map<Wish, Wish>();
  const muted = new Set<number>();
  let f = 0;
  const look = (tick: number) => {
    for (; f < frames.length && frames[f].tick <= tick; f++) {
      for (const o of frames[f].objects ?? []) things.set(o.id, [o.x, o.y]);
      for (const p of frames[f].loose ?? []) pieces.set(p.id, [p.x, p.y]);
    }
  };
  for (const e of events) {
    look(e.tick);
    const d = e.data ?? {}, xy: Tile | null = typeof d.x === "number" && typeof d.y === "number" ? [d.x, d.y] : null;
    const oid = [d.object, ...(e.subjects ?? [])].find((s): s is string => typeof s === "string" && things.has(s));
    if (e.kind === "project_started" && xy && typeof d.object === "string") things.set(d.object, xy);
    if (e.kind === "object_moved" && xy && oid) things.set(oid, xy);
    if (e.kind === "prize_found" && xy) pieces.set(String(d.piece), xy);
    if (e.kind === "drop" && xy) for (const p of (d.pieces as string[] | undefined) ?? []) pieces.set(p, xy);
    const op = OP[e.kind] ?? (e.kind === "step_done" && d.op === "plant" ? "plant" : null);
    if (!op || !e.actor || !kinds.has(e.actor) || d.together) continue;
    if (e.tick >= party) { muted.add(e.seq); continue; }
    let at: Tile | null, target: string | null = null, near = 1;
    if (e.kind === "pickup") { target = String(d.from ?? ""); at = sources.get(target) ?? pieces.get(target) ?? null; near = 0; }
    else if (e.kind === "drop" || e.kind === "gift_given") { at = xy; near = 0; target = e.kind === "gift_given" ? String(d.to ?? e.subjects?.[0]) : null; }
    else if (e.kind === "tool_repaired") { at = places.workshop as Tile; target = e.subjects?.[0] ?? null; }
    else { target = oid ?? (typeof d.target === "string" ? d.target : e.subjects?.[0] ?? null); at = target ? things.get(target) ?? (places[target] as Tile | undefined) ?? null : null; }
    if (!at) { muted.add(e.seq); continue; }
    const prize = e.kind === "pickup" && events.some((x) => x.kind === "prize_taken" && x.data?.piece === (d.piece ?? d.from));
    const main = d.object !== undefined && d.object === centre;
    const rank = e.kind === "gift_given" || prize ? 9 : e.kind === "object_first_ready" ? 8 : main && e.kind === "piece_placed" ? 7
      : e.kind === "piece_placed" ? 4 : e.kind === "object_first_use" || e.kind === "shared_meal" || op === "plant" ? 3 : e.kind === "pickup" ? 0 : e.kind === "drop" ? 1 : 2;
    const stop: Stop = { t: clock.story(e.tick), x: at[0], y: at[1], op, target, events: [e], carry: null, near,
      work: prize ? 1.5 : op === "visit" ? 1 : op === "repair" ? 2.4 : 1.1 };
    const w: Wish = { id: e.actor, rank, stop, e, piece: e.kind === "pickup" ? String(d.piece ?? d.from) : e.kind === "piece_placed" ? e.subjects?.[1] ?? null : null };
    // The last piece and "it is ready" are one moment.
    const twin = wishes[wishes.length - 1];
    if (twin && twin.id === w.id && twin.e.tick === e.tick && twin.stop.target === target && op === "place") { twin.stop.events.push(e); twin.rank = Math.max(twin.rank, rank); continue; }
    if (e.kind === "pickup" && w.piece) lastPick.set(w.piece, w);
    if (e.kind === "piece_placed" && w.piece && lastPick.has(w.piece)) { needs.set(w, lastPick.get(w.piece) as Wish); }
    wishes.push(w);
  }

  // The frames say where everyone was, too: the first and last count, those between only if there is time.
  const every = frames.flatMap((fr) => [...(fr.characters ?? []), ...(fr.residents ?? [])].map((a) => ({ fr, a })));
  const frameStop = (fr: RawFrame, a: RawActor, t = clock.story(fr.tick)): Stop => ({ t, x: a.x, y: a.y, work: 0, op: null, target: null, events: [], carry: null, near: 0 });
  for (const { fr, a } of every) if (fr === frames[0]) (stops.get(a.id) as Stop[]).push(frameStop(fr, a, 0), frameStop(fr, a));
  if (party < Infinity) for (const id of kinds.keys())
    fit(id, { t: clock.story(party) + 1, x: (places.square)[0], y: (places.square)[1], work: 0, op: null, target: null, events: [], carry: null, near: 0 });

  const done = new Set<Wish>();
  const act = (w: Wish) => {
    if (done.has(w)) return true;
    if (w.e.kind === "gift_given") {         // it takes two: the other has to be there as well
      const to = String(w.stop.target), wait: Stop = { ...w.stop, t: w.stop.t + 3.6, work: 0, op: null, target: null, events: [] };
      const before: Stop = { ...wait, t: w.stop.t - 0.5 };
      const mine = stops.get(to), copy = mine ? [...mine] : [];
      if (!fit(to, before) || !fit(to, wait)) { if (mine) stops.set(to, copy); return false; }
      if (!fit(w.id, w.stop)) { stops.set(to, copy); return false; }
      fit(w.id, { ...wait });
    } else if (!fit(w.id, w.stop)) return false;
    done.add(w);
    const from = needs.get(w);
    if (from) act(from);                     // show where the piece came from, if there is time
    return true;
  };
  for (const w of [...wishes].sort((p, q) => q.rank - p.rank || p.e.seq - q.e.seq)) if (w.rank > 0) act(w);
  for (const { fr, a } of every) if (fr !== frames[0] && fr.tick < party) fit(a.id, frameStop(fr, a));

  // Write it down: tracks, the steps between, and what is in their hands.
  const out: Plan = { guides: [], events: [] };
  let seq = -1;
  const say = (t: number, actor: string, kind: string, data: Record<string, unknown>) => out.events.push({ seq: seq--, t, tick: 0, kind, actor, subjects: [], data });
  const shown = new Set([...done].flatMap((w) => w.stop.events.map((e) => e.seq)));
  for (const w of wishes) for (const e of w.stop.events) if (!shown.has(e.seq)) muted.add(e.seq);
  const placed = new Set([...done].filter((w) => w.e.kind === "piece_placed").map((w) => w.piece));
  for (const [id, mine] of stops) {
    let at: Tile = mine.length ? [mine[0].x, mine[0].y] : [32, 20], since = 0, hands: string[] = [];
    mine.forEach((s, i) => {
      let to: Tile = [s.x, s.y];
      if (s.near) {                          // stand beside a thing, on the side one comes from
        let bd = Infinity;
        for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
          const d = Math.abs(s.x + dx - at[0]) + Math.abs(s.y + dy - at[1]);
          if ((dx || dy) && nav.passable(s.x + dx, s.y + dy) && d < bd) { bd = d; to = [s.x + dx, s.y + dy]; }
        }
      }
      const go = Math.max(since, s.t - s.work - far(at, to) / PACE - 0.6), arrive = Math.max(since + 0.05, s.t - s.work);
      const before = hands;
      for (const e of s.events) {
        const m = String(e.data?.material ?? "wood");
        if (e.kind === "pickup" && (placed.has(String(e.data?.piece ?? e.data?.from)) || mine.slice(i).some((q) => q.op === "drop"))) hands = [...hands, m].slice(-6);
        if (e.kind === "pickup" && events.some((x) => x.kind === "prize_taken" && x.data?.piece === e.data?.piece)) hands = [...hands, m];
        if (e.kind === "piece_placed") {
          if (!hands.includes(m)) say(go, id, "_carry", { materials: [...hands, m] });       // fetched off stage
          else { const k = hands.indexOf(m); hands = hands.filter((_, j) => j !== k); }
        }
        if (e.kind === "drop" || e.kind === "gift_given") {
          if (!before.length) say(go, id, "_carry", { materials: e.data?.materials ?? ["wood"] });
          hands = [];
        }
      }
      if (s.op) {
        say(go, id, "step_started", { op: s.op, target: s.target, habit: true });
        say(s.t + 0.15, id, "step_done", { op: s.op, target: s.target });
        say(s.t + 0.05, id, "_carry", { materials: hands });
      }
      if (go > since + 0.05 && (to[0] !== at[0] || to[1] !== at[1])) out.guides.push({ id, kind: kinds.get(id) as Guide["kind"], t: go, row: { id, x: at[0], y: at[1] } });
      out.guides.push({ id, kind: kinds.get(id) as Guide["kind"], t: arrive, row: { id, x: to[0], y: to[1] } });
      if (s.t > arrive + 0.05) out.guides.push({ id, kind: kinds.get(id) as Guide["kind"], t: s.t, row: { id, x: to[0], y: to[1] } });
      at = to;
      since = Math.max(arrive, s.t);
    });
  }
  // What people said they were doing keeps the quiet stretches in character.
  for (const { fr, a } of every) if (typeof a.now === "string" && !/^asleep/.test(a.now))
    say(clock.story(fr.tick), a.id, "_now", { now: a.now });
  for (const e of events) {
    if (e.kind === "step_started" || (e.kind === "step_done" && e.data?.op !== "plant") || e.kind === "step_blocked") continue;
    out.events.push({ ...e, t: Math.max(0, clock.story(e.tick)), ...(muted.has(e.seq) ? { mute: true } : {}) });
  }
  out.guides.sort((p, q) => p.t - q.t);
  out.events.sort((p, q) => p.t - q.t || (p.seq < 0 ? 0 : p.seq) - (q.seq < 0 ? 0 : q.seq));
  return out;
}
