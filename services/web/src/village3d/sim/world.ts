// The things in the village: the newest snapshot plus every event since it.
import { asMaterial } from "./acting.ts";
import { type RawEvent, type RawFrame, type RawObject, type RawSource, type RawWorld, type Tile } from "./data.ts";
import { LANDMARKS } from "./nav.ts";

const RIPE_TICKS = 8 * 60 * 4;
const KIND_OF: Record<string, string> = { sit: "bench", shelter: "shelter", store: "chest", carry: "handcart", dry: "drying_rack",
  grow: "garden_bed", look: "ornament" };
export const SOURCE_MAX: Record<string, number> = { tree: 3, reed_patch: 4, stone_pile: 12, seed_spot: 2, clay_bank: 8 };

export interface Thing extends RawObject {
  slots: { m: string | null; filled: boolean }[]; planted: number | null; ripe: number; load: number }
export interface Piece { id: string; m: string; x: number; y: number; special: string | null }
export type DayAct = "opening" | "middle" | "finale";
const asAct = (v: unknown): DayAct | null => (v === "opening" || v === "middle" || v === "finale" ? v : null);
/** Where the actor stood and what it was doing, for events that don't say. */
export interface Ctx { tile: Tile | null; op: string | null; target: string | null; carry: string[] }

const list = (v: unknown): string[] => (Array.isArray(v) ? v.filter((s) => typeof s === "string") : []);

export class World {
  objects = new Map<string, Thing>();
  loose = new Map<string, Piece>();
  sources = new Map<string, RawSource>();
  projects = new Map<string, string>();
  places: Record<string, number[]> = LANDMARKS;
  paths: number[][] = [];
  bridge: number[][] = [];
  raining = false;
  wetness = 0;
  /** The show: the day's act, the shared build, rare finds by piece id, and what is lit for the party. */
  act: DayAct | null = null;
  centre: string | null = null;
  finds = new Map<string, string>();
  lit = new Set<string>();
  baseTick = -Infinity;
  /** The events left something unknown (where a new project stands): fetch /state again. */
  stale = false;
  private log: [RawEvent, Ctx][] = [];

  load(raw: RawWorld, tick: number) {
    this.baseTick = tick;
    this.stale = false;
    this.setObjects(raw.objects ?? []);
    this.setLoose(raw.loose ?? []);
    if (raw.show !== undefined) this.act = asAct(raw.show?.act);
    this.centre = raw.show?.centrepiece ?? this.newestCentre();
    if (raw.show?.celebrating) this.light(this.centre ? [this.centre] : []);
    if (raw.sources) this.sources = new Map(raw.sources.map((s) => [s.id, { ...s }]));
    this.projects = new Map((raw.projects ?? []).filter((p) => p.object_id).map((p) => [p.id, p.object_id as string]));
    if (raw.places && Object.keys(raw.places).length) this.places = raw.places;
    this.paths = (raw.paths ?? []).map((t) => [...t]);
    this.bridge = (raw.bridge ?? []).map((t) => [...t]);
    this.noteBridges();
    if (raw.weather) { this.raining = !!raw.weather.raining; this.wetness = (raw.weather.wetness ?? 0) / 100; }
    this.log = this.log.filter(([e]) => e.tick > tick);
    for (const [e, ctx] of this.log) this.change(e, ctx);
  }

  setObjects(rows: RawObject[]) {
    this.objects = new Map(rows.map((o) => [o.id, this.thing(o)]));
    this.noteBridges();
  }

  setLoose(rows: NonNullable<RawWorld["loose"]>) {
    for (const p of rows) if (p.special) this.finds.set(p.id, p.special);
    this.loose = new Map(rows.map((p) => [p.id, { id: p.id, m: p.m ?? "wood", x: p.x, y: p.y, special: this.finds.get(p.id) ?? null }]));
  }

  /** A replay frame: how things stood at that moment. */
  setFrame(f: RawFrame) {
    if (f.objects) this.setObjects(f.objects);
    if (f.loose) this.setLoose(f.loose);
    if (f.paths) this.paths = f.paths.map((t) => [...t]);
    if (f.weather) this.raining = !!f.weather.raining;
    const left = Array.isArray(f.sources) ? f.sources.map((s) => [s.id, s.amount] as const) : Object.entries(f.sources ?? {});
    for (const [id, n] of left) { const s = this.sources.get(id); if (s && typeof n === "number") s.amount = n; }
  }

  private newestCentre(): string | null {
    const n = (o: Thing) => (o.ready ? 0 : 1e6) + Number(/\d+$/.exec(o.id)?.[0] ?? 0);
    const best = [...this.objects.values()].filter((o) => o.centrepiece).sort((p, q) => n(q) - n(p))[0] as Thing | undefined;
    return best?.id ?? null;
  }
  private light(ids: string[]) {
    for (const id of ids) if (this.objects.get(id)?.ready) this.lit.add(id);
  }

  private thing(o: RawObject): Thing {
    const old = this.objects.get(o.id);
    const slots = o.slots?.map((s) => ({ m: s.m ?? null, filled: !!s.filled }))
      ?? Array.from({ length: o.size ?? 0 }, (_, i) => ({ m: old?.slots[i]?.m ?? null, filled: i < (o.filled ?? 0) }));
    // A field that is missing (not null) means an older server: keep what the events taught us.
    const crop = o.crop === undefined ? (old ? { planted: old.planted, ripe: old.ripe } : { planted: null, ripe: 0 })
      : o.crop ? { planted: o.crop.planted_at ?? o.crop.ripe_at - RIPE_TICKS, ripe: o.crop.ripe_at } : { planted: null, ripe: 0 };
    return { ...o, name: o.name ?? old?.name, centrepiece: o.centrepiece ?? old?.centrepiece ?? false, special: o.special ?? old?.special ?? null, slots, ...crop, load: o.rack === undefined ? old?.load ?? 0 : o.rack?.load ?? 0,
      cracked: o.cracked ?? old?.cracked ?? false, broken: o.broken ?? old?.broken ?? false };
  }

  private noteBridges() {
    for (const o of this.objects.values())
      if (o.kind === "footbridge" && o.ready && !this.bridge.some((t) => t[0] === o.x && t[1] === o.y)) this.bridge.push([o.x, o.y]);
  }

  growth(o: Thing, tick: number): number | null {
    if (o.planted === null) return null;
    return Math.min(1, Math.max(0, (tick - o.planted) / Math.max(1, o.ripe - o.planted)));
  }

  objectOf(e: RawEvent): Thing | null {
    for (const id of [e.data?.object, ...(e.subjects ?? [])]) {
      if (typeof id !== "string") continue;
      const o = this.objects.get(id) ?? this.objects.get(this.projects.get(id) ?? "");
      if (o) return o;
    }
    return null;
  }

  /** The bed a plant or harvest step means: the one named, else the nearest that fits. */
  bed(target: string | null, tile: Tile | null, planted: boolean): Thing | null {
    const o = target ? this.objects.get(target) : undefined;
    if (o?.kind === "garden_bed") return o;
    const from = target && this.places[target] ? this.places[target] : tile;
    if (!from) return null;
    let best: Thing | null = null, bd = 4;
    for (const b of this.objects.values()) {
      if (b.kind !== "garden_bed" || !b.ready || (b.planted !== null) !== planted) continue;
      const d = Math.max(Math.abs(b.x - from[0]), Math.abs(b.y - from[1]));
      if (d < bd) { bd = d; best = b; }
    }
    return best;
  }

  apply(e: RawEvent, ctx: Ctx) {
    if (e.tick <= this.baseTick) return;
    this.log.push([e, ctx]);
    this.change(e, ctx);
  }

  private spill(id: string, m: string | null, x: number, y: number) {
    this.loose.set(id, { id, m: m ?? "wood", x, y, special: this.finds.get(id) ?? null });
  }

  private change(e: RawEvent, ctx: Ctx) {
    const d = e.data ?? {}, o = this.objectOf(e);
    switch (e.kind) {
      case "pickup": {
        const from = String(d.from ?? e.subjects?.[0] ?? ""), src = this.sources.get(from);
        if (src) { src.amount = Math.max(0, (src.amount ?? 1) - 1); break; }
        if (this.loose.delete(from) || !ctx.tile) break;
        // A piece we only guessed at (harvest seeds have no ids): take the likeness instead.
        for (const p of this.loose.values())
          if (p.id.includes(":") && p.m === d.material && Math.abs(p.x - ctx.tile[0]) + Math.abs(p.y - ctx.tile[1]) <= 3) { this.loose.delete(p.id); break; }
        break;
      }
      case "drop": {
        const ids = list(d.pieces ?? e.subjects), ms = list(d.materials);
        const x = typeof d.x === "number" ? d.x : ctx.tile?.[0], y = typeof d.y === "number" ? d.y : ctx.tile?.[1];
        if (x !== undefined && y !== undefined) ids.forEach((id, i) => this.spill(id, ms[i] ?? ctx.carry[i] ?? null, x, y));
        break;
      }
      case "piece_placed": {
        if (!o) { this.stale = true; break; }
        const i = typeof d.slot === "number" ? d.slot : o.slots.findIndex((s) => !s.filled && (!s.m || s.m === d.material));
        while (i >= o.slots.length && i < 24) o.slots.push({ m: null, filled: false });
        const find = this.finds.get(e.subjects?.[1] ?? "");
        if (find) o.special = find;
        if (o.slots[i]) o.slots[i] = { m: asMaterial(d.material) ?? o.slots[i].m, filled: true };
        break;
      }
      case "project_started": {
        const id = typeof d.object === "string" ? d.object : null;
        if (!id) break;
        if (!e.actor) this.centre = id;           // nobody's own: the whole village builds it
        if (this.objects.has(id)) break;
        const kind = typeof d.kind === "string" ? d.kind : KIND_OF[String(d.function)] ?? "unknown", ms = list(d.slots);
        const said = /^(?:\w+ plans: |The village begins )(.+)$/.exec(e.public_text ?? "")?.[1];
        if (typeof d.project === "string") this.projects.set(d.project, id);
        const base = { id, kind, name: said, centrepiece: !e.actor, ready: false, filled: 0, size: ms.length || Number(d.size) || 2,
          ...(ms.length ? { slots: ms.map((m) => ({ m, filled: false })) } : {}) };
        if (typeof d.x === "number" && typeof d.y === "number") { this.objects.set(id, this.thing({ ...base, x: d.x, y: d.y })); break; }
        this.stale = true;               // an older server: its place is not in the event
        if (ctx.tile) this.objects.set(id, this.thing({ ...base, x: ctx.tile[0], y: ctx.tile[1] }));
        break;
      }
      case "object_first_ready":
        if (!o) { this.stale = true; break; }
        o.ready = true;
        if (typeof d.kind === "string") o.kind = d.kind;
        for (const s of o.slots) s.filled = true;
        this.noteBridges();
        break;
      case "object_moved":
        if (o && typeof d.x === "number" && typeof d.y === "number") { o.x = d.x; o.y = d.y; } else this.stale = true;
        break;
      case "object_dismantled": case "project_cancelled":
        if (!o) break;
        o.slots.forEach((s, i) => { if (s.filled) this.spill(`${e.seq}:${i}`, s.m, o.x, o.y); });
        this.objects.delete(o.id);
        if (o.kind === "footbridge") this.bridge = this.bridge.filter((t) => t[0] !== o.x || t[1] !== o.y);
        break;
      case "object_worn": if (o) o.cracked = true; break;
      case "object_repaired": if (o) { o.cracked = false; o.broken = false; } break;
      case "object_used":
        if (o?.kind === "drying_rack") o.load = Math.min(4, ctx.carry.filter((m) => m === "reeds").length || 1);
        break;
      case "rack_done":
        if (!o) break;
        for (let i = 0; i < Math.max(1, o.load); i++) this.spill(`${e.seq}:${i}`, "rope", o.x, o.y);
        o.load = 0;
        break;
      case "garden_ripe":
        if (o) { o.planted ??= e.tick - RIPE_TICKS; o.ripe = e.tick; }
        break;
      case "shared_meal":
        if (!o || !e.actor) break;
        o.planted = null;
        for (let i = 0; i < 2; i++) this.spill(`${e.seq}:${i}`, "seeds", ctx.tile?.[0] ?? o.x, ctx.tile?.[1] ?? o.y);
        break;
      case "step_done": {
        const op = d.op ?? ctx.op, target = typeof d.target === "string" ? d.target : ctx.target;
        if (op === "plant") {
          const bed = this.bed(target, ctx.tile, false);
          if (bed) { bed.planted = e.tick; bed.ripe = e.tick + RIPE_TICKS; }
        } else if (op === "place" && target?.startsWith("tile:")) {
          const t = target.slice(5).split(",").map(Number);
          if (t.length === 2 && t.every(Number.isFinite)) this.paths.push(t);
        }
        break;
      }
      case "source_refilled": case "stones_washed_ashore": {
        const s = this.sources.get(e.subjects?.[0] ?? "");
        if (s) s.amount = Math.min(SOURCE_MAX[s.kind ?? ""] ?? 4, (s.amount ?? 0) + (Number(d.amount) || 1));
        break;
      }
      case "act_started":
        this.act = asAct(d.act) ?? this.act;
        if (typeof d.object === "string") this.centre = d.object;
        if (d.act === "opening") this.lit.clear();
        break;
      case "prize_found": {
        const id = String(d.piece ?? e.subjects?.[0] ?? "");
        this.finds.set(id, typeof d.name === "string" ? d.name : /^(.+?) turned up/.exec(e.public_text ?? "")?.[1] ?? "find");
        if (typeof d.x === "number" && typeof d.y === "number") this.spill(id, "stone", d.x, d.y);
        break;
      }
      case "celebration":
        this.light(list(d.objects ?? e.subjects));
        if (d.lit && this.centre) this.light([this.centre]);
        break;
      case "rain_started": this.raining = true; break;
      case "rain_stopped": this.raining = false; break;
    }
  }
}

/** The map's own trees, reeds, stones, seeds and clay (mapdata.starting_sources), for replays, which carry none. */
export function startingSources(rows: string[]): RawSource[] {
  const tiles = (code: string): Tile[] => rows.flatMap((r, y) => [...r].flatMap((c, x): Tile[] => (c === code ? [[x, y]] : [])));
  const nearest = (codes: string, x: number, y: number): Tile => {
    let best: Tile = [x, y], bd = Infinity;
    rows.forEach((r, yy) => [...r].forEach((c, xx) => {
      const d = Math.abs(x - xx) + Math.abs(y - yy);
      if (codes.includes(c) && d < bd) { bd = d; best = [xx, yy]; }
    }));
    return best;
  };
  const out: RawSource[] = [];
  const add = (kind: string, material: string, at: Tile[]) => at.forEach(([x, y], i) =>
    out.push({ id: `${kind}${i + 1}`, kind, material, x, y, amount: SOURCE_MAX[kind] }));
  add("tree", "wood", tiles("W").filter(([x, y]) => (x * 3 + y * 5) % 11 === 0).slice(0, 12));
  const reeds = tiles("R"), step = Math.max(1, Math.floor(reeds.length / 6));
  add("reed_patch", "reeds", reeds.filter((_, i) => i % step === 0).slice(0, 6));
  add("stone_pile", "stone", [nearest("AG", 47, 20)]);
  add("seed_spot", "seeds", ([[22, 12], [22, 22], [40, 12], [36, 14]] as Tile[]).map(([x, y]) => nearest("G", x, y)));
  add("clay_bank", "clay", [[30, 3]]);
  return out;
}
