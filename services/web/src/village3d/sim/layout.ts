// Where things stand. The world puts every object of a place on one tile; here
// they are set out around it: seats face the middle, roofs stand at the back,
// garden beds make rows, and the four ways in stay open.
import { MAP_H, MAP_W } from "../types.ts";
import { byId, type RawObject } from "./data.ts";
import { centre, LANDMARKS, type Box, type Nav, type Pt } from "./nav.ts";

export interface Placed extends Box { tile: string; kind: string }

/** Half width and half depth of each kind, before rotation. */
export const FOOTPRINT: Record<string, [number, number]> = {
  bench: [0.75, 0.32], shelter: [1.1, 0.9], garden_bed: [0.75, 0.55], drying_rack: [0.8, 0.4], chest: [0.45, 0.35],
  handcart: [0.45, 0.7], ornament: [0.4, 0.4], gate: [0.8, 0.2], footbridge: [0.5, 0.9],
};
const TALL = new Set(["shelter", "drying_rack", "gate"]);
const FACING: Record<string, number> = { south: 0, east: Math.PI / 2, north: Math.PI, west: -Math.PI / 2 };
const LANE = 0.6;

/** A point given in an object's own frame (+z is its front) as a world point. */
export const local = (o: Box, lx: number, lz: number): Pt => ({
  x: o.x + lx * Math.cos(o.rot) + lz * Math.sin(o.rot), z: o.z - lx * Math.sin(o.rot) + lz * Math.cos(o.rot) });

/** Do two boxes come closer than `gap`? (separating axes) */
export function near(a: Box, b: Box, gap: number): boolean {
  for (const rot of [a.rot, a.rot + Math.PI / 2, b.rot, b.rot + Math.PI / 2]) {
    const ax = Math.cos(rot), az = -Math.sin(rot);
    const reach = (o: Box) => Math.abs(Math.cos(o.rot) * ax - Math.sin(o.rot) * az) * o.hx
      + Math.abs(Math.sin(o.rot) * ax + Math.cos(o.rot) * az) * o.hz;
    if (Math.abs((b.x - a.x) * ax + (b.z - a.z) * az) >= reach(a) + reach(b) + gap) return false;
  }
  return true;
}

export class Layout {
  readonly placed = new Map<string, Placed>();
  private nav: Nav;
  constructor(nav: Nav) { this.nav = nav; }

  /** Place what is new or moved, keep everything else where it was. True when something changed. */
  update(objects: RawObject[], sources: Pt[], places: Record<string, number[]> = LANDMARKS): boolean {
    let changed = false;
    const ids = new Map(objects.map((o) => [o.id, o]));
    for (const [id, p] of this.placed) {
      const o = ids.get(id);
      if (!o || p.tile !== `${o.x},${o.y}` || p.kind !== (o.kind ?? "")) { this.placed.delete(id); changed = true; }
    }
    for (const o of [...objects].sort(byId)) {
      if (this.placed.has(o.id)) continue;
      this.placed.set(o.id, this.place(o, sources, places));
      changed = true;
    }
    if (changed) this.nav.setFurniture([...this.placed.values()].filter((p) => p.kind !== "footbridge"));
    return changed;
  }

  private place(o: RawObject, sources: Pt[], places: Record<string, number[]>): Placed {
    const kind = o.kind ?? "", c = centre([o.x, o.y]), [hx, hz] = FOOTPRINT[kind] ?? [0.6, 0.6];
    const make = (x: number, z: number, rot: number): Placed => ({ x, z, rot, hx, hz, tile: `${o.x},${o.y}`, kind });
    if (kind === "footbridge") return make(c.x, c.z, 0);
    const spots = Object.values(places).map(centre);
    const isPlace = Object.values(places).some((p) => p[0] === o.x && p[1] === o.y);
    const taken = [...this.placed.values()];
    const bed = kind === "garden_bed", tall = TALL.has(kind);
    const fits = (p: Placed): boolean => {
      for (let u = -1; u <= 1; u += 0.5) for (let v = -1; v <= 1; v += 0.5) {
        const q = local(p, u * hx, v * hz), i = Math.floor(q.x + MAP_W / 2), j = Math.floor(q.z + MAP_H / 2);
        if (this.nav.wet(q.x, q.z, 0.15) || "TBD".includes(this.nav.terrain(i, j))) return false;
        if (isPlace && Math.hypot(q.x - c.x, q.z - c.z) < 7       // the four ways into the place
          && (Math.abs(q.z - c.z) < LANE || (!bed && Math.abs(q.x - c.x) < LANE))) return false;
        if (spots.some((s) => Math.hypot(q.x - s.x, q.z - s.z) < 0.6)) return false;
        if (sources.some((s) => Math.hypot(q.x - s.x, q.z - s.z) < 1)) return false;
      }
      return !taken.some((t) => near(p, t, 0.7));
    };
    if (!isPlace) {
      const alone = make(c.x, c.z, FACING[o.decor?.facing ?? ""] ?? 0);
      if (fits(alone)) return alone;
    }
    if (bed) for (const dz of [-1.75, 1.75, -3.6, 3.6]) for (const dx of [0, -2.3, 2.3, -4.6, 4.6]) {
      const p = make(c.x + dx, c.z + dz, 0);
      if (fits(p)) return p;
    }
    // Angles count from the camera's side: roofs and racks go behind, low seats left, right and in
    // front. Nearer is better, and so is balance between the two sides.
    const want = Math.PI * (tall ? 0.8 : 0.38), first = tall ? 3.3 : 2.5;
    const side = (x: number) => taken.filter((t) => t.tile === `${o.x},${o.y}` && TALL.has(t.kind) === tall && (t.x - c.x) * x > 0).length;
    const more = { left: Math.max(0, side(-1) - side(1)), right: Math.max(0, side(1) - side(-1)) };
    const tries: { cost: number; p: Placed }[] = [];
    for (let r = first; r < 9; r += 0.55) for (let i = -23; i <= 24; i++) {
      const a = i * Math.PI / 24, x = c.x + Math.sin(a) * r, z = c.z + Math.cos(a) * r;
      if (r < 6 && (tall ? Math.abs(a) < Math.PI * 0.45 : Math.abs(a) > Math.PI * 0.8)) continue;
      tries.push({ cost: (r - first) * 0.3 + Math.abs(Math.abs(a) - want) * 0.5 + (a < 0 ? more.left : more.right) * 0.8 + i * 1e-4,
        p: make(x, z, Math.atan2(c.x - x, c.z - z)) });
    }
    tries.sort((p, q) => p.cost - q.cost);
    const best = tries.find((t) => fits(t.p));
    if (best) return best.p;
    return make(c.x, c.z, 0);
  }
}

export interface Spot { x: number; z: number; face: number | null; seat: boolean; entry: Pt | null }

/** The places to be at an object, best first: seats for resting, else around its edge. */
export function spotsAt(o: Placed, sitting: boolean): Spot[] {
  const out: Spot[] = [];
  const add = (lx: number, lz: number, seat = false) => {
    const p = local(o, lx, lz);
    out.push({ ...p, face: seat ? o.rot : Math.atan2(o.x - p.x, o.z - p.z), seat,
      entry: seat ? local(o, lx, o.hz + 0.5) : null });
  };
  if (sitting && o.kind === "bench") { add(-0.37, 0, true); add(0.37, 0, true); }
  if (sitting && o.kind === "shelter") { add(-0.45, 0.1, true); add(0.45, 0.1, true); }
  const e = 0.5;
  add(0, o.hz + e);
  if (o.hx > 0.6) { add(0.77, o.hz + e); add(-0.77, o.hz + e); }
  add(o.hx + e, 0); add(-o.hx - e, 0); add(0, -o.hz - e);
  return out;
}
