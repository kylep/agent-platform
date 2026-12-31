// Where one can walk. `findPath` is the engine's own tile search
// (village/mapdata.py find_path); `Nav` adds furniture and finer paths on top.
import { MAP_H, MAP_W, tileX, tileZ } from "../types.ts";
import type { Tile } from "./data.ts";

export interface Pt { x: number; z: number }

const COST: Record<string, number> = { G: 10, W: 14, H: 16, R: 13, A: 10, D: 8, N: 10, K: 8, Q: 8, T: 8, F: 10, B: 8 };
export const LANDMARKS: Record<string, Tile> = {
  square: [32, 20], pond: [46, 15], dock: [41, 15], garden: [22, 30], workshop: [38, 27], woods: [10, 14],
  hillside: [56, 30], shore: [43, 17], stream: [20, 6], far_bank: [30, 3], bridge_site: [30, 6], pile: [34, 22],
};

/** A binary heap of number tuples, ordered like Python orders them. */
class Heap {
  private a: number[][] = [];
  get size() { return this.a.length; }
  private less(p: number[], q: number[]) {
    for (let i = 0; i < p.length; i++) if (p[i] !== q[i]) return p[i] < q[i];
    return false;
  }
  push(v: number[]) {
    const a = this.a;
    let i = a.push(v) - 1;
    while (i > 0) {
      const up = (i - 1) >> 1;
      if (!this.less(a[i], a[up])) break;
      [a[i], a[up]] = [a[up], a[i]];
      i = up;
    }
  }
  pop(): number[] {
    const a = this.a, top = a[0], last = a.pop() as number[];
    if (a.length) {
      a[0] = last;
      for (let i = 0; ;) {
        let k = i;
        for (const c of [2 * i + 1, 2 * i + 2]) if (c < a.length && this.less(a[c], a[k])) k = c;
        if (k === i) break;
        [a[i], a[k]] = [a[k], a[i]];
        i = k;
      }
    }
    return top;
  }
}

const CELL = 0.5, GW = MAP_W * 2, GH = MAP_H * 2;
const FINE = 8, FW = MAP_W * FINE, FH = MAP_H * FINE;
const WATER_MARGIN = 0.14;
const cellX = (i: number) => (i + 0.5) * CELL - MAP_W / 2;
const cellZ = (j: number) => (j + 0.5) * CELL - MAP_H / 2;

export interface Box { x: number; z: number; rot: number; hx: number; hz: number }

export class Nav {
  private bridge = new Set<number>();
  private paths = new Set<number>();
  private water = new Uint8Array(FW * FH);
  private blocked = new Uint8Array(FW * FH);
  private boxes: Box[] = [];
  private rows: string[];

  constructor(rows: string[]) {
    this.rows = rows;
    this.stampWater();
  }

  setOverlays(bridge: number[][], paths: number[][]) {
    const key = (t: number[]) => t[1] * MAP_W + t[0];
    const before = [...this.bridge].join();
    this.bridge = new Set(bridge.map(key));
    this.paths = new Set(paths.map(key));
    if ([...this.bridge].join() !== before) this.stampWater();
  }

  terrain(x: number, y: number): string {
    if (x < 0 || y < 0 || x >= MAP_W || y >= MAP_H) return "S";
    const k = y * MAP_W + x;
    return this.bridge.has(k) ? "B" : this.paths.has(k) ? "T" : (this.rows[y]?.[x] ?? "G");
  }
  passable(x: number, y: number): boolean {
    const t = this.terrain(x, y);
    return t !== "S" && t !== "P";
  }
  /** Is this world point water (or off the map)? `m` widens the test. */
  wet(x: number, z: number, m = 0): boolean {
    const at = (px: number, pz: number) =>
      !this.passable(Math.floor(px + MAP_W / 2), Math.floor(pz + MAP_H / 2));
    return m === 0 ? at(x, z) : at(x - m, z - m) || at(x + m, z - m) || at(x - m, z + m) || at(x + m, z + m);
  }

  private stampWater() {
    for (let j = 0; j < FH; j++) for (let i = 0; i < FW; i++)
      this.water[j * FW + i] = this.wet((i + 0.5) / FINE - MAP_W / 2, (j + 0.5) / FINE - MAP_H / 2, WATER_MARGIN) ? 1 : 0;
    this.setFurniture(this.boxes);
  }

  setFurniture(boxes: Box[]) {
    this.boxes = boxes;
    this.blocked.set(this.water);
    for (const b of boxes) {
      const hx = b.hx + 0.22, hz = b.hz + 0.22, r = Math.hypot(hx, hz), c = Math.cos(b.rot), s = Math.sin(b.rot);
      const lo = (v: number, half: number) => Math.floor((v - r + half) * FINE);
      const n = Math.ceil(2 * r * FINE) + 1;
      for (let j = lo(b.z, MAP_H / 2), je = j + n; j <= je; j++) for (let i = lo(b.x, MAP_W / 2), ie = i + n; i <= ie; i++) {
        if (i < 0 || j < 0 || i >= FW || j >= FH) continue;
        const dx = (i + 0.5) / FINE - MAP_W / 2 - b.x, dz = (j + 0.5) / FINE - MAP_H / 2 - b.z;
        if (Math.abs(dx * c - dz * s) <= hx && Math.abs(dx * s + dz * c) <= hz) this.blocked[j * FW + i] = 1;
      }
    }
  }

  /** Open ground: not water, not under furniture. */
  free(x: number, z: number): boolean {
    const i = Math.floor((x + MAP_W / 2) * FINE), j = Math.floor((z + MAP_H / 2) * FINE);
    return i >= 0 && j >= 0 && i < FW && j < FH && this.blocked[j * FW + i] === 0;
  }
  clear(a: Pt, b: Pt): boolean {
    const n = Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 0.1) || 1;
    for (let i = 0; i <= n; i++) if (!this.free(a.x + (b.x - a.x) * i / n, a.z + (b.z - a.z) * i / n)) return false;
    return true;
  }
  /** The open point nearest to (x, z), searched in rings. */
  nearestFree(x: number, z: number): Pt {
    if (this.free(x, z)) return { x, z };
    for (let r = 0.2; r < 6; r += 0.2) for (let k = 0; k < 16; k++) {
      const p = { x: x + Math.sin(k * Math.PI / 8) * r, z: z + Math.cos(k * Math.PI / 8) * r };
      if (this.free(p.x, p.z)) return p;
    }
    return { x, z };
  }

  /** The engine's A*: tiles after `start`, [] when already there, null when there is no way. */
  findPath(start: Tile, goal: Tile, stop = 0): Tile[] | null {
    const [gx, gy] = goal;
    const done = (x: number, y: number) =>
      Math.max(Math.abs(x - gx), Math.abs(y - gy)) <= stop && this.passable(x, y);
    if (done(...start)) return [];
    const open = new Heap(), g = new Map<number, number>(), came = new Map<number, number>();
    const key = (x: number, y: number) => y * MAP_W + x;
    open.push([0, 0, start[0], start[1]]);
    g.set(key(...start), 0);
    for (let seen = 0; open.size && seen <= 6000; seen++) {
      const [, , x, y] = open.pop();
      if (done(x, y)) {
        const out: Tile[] = [];
        for (let k: number | undefined = key(x, y); k !== undefined; k = came.get(k)) out.push([k % MAP_W, Math.floor(k / MAP_W)]);
        out.pop();
        return out.reverse();
      }
      for (const [dx, dy] of [[0, -1], [1, 0], [0, 1], [-1, 0]]) {
        const nx = x + dx, ny = y + dy;
        if (!this.passable(nx, ny)) continue;
        const cost = (g.get(key(x, y)) as number) + (COST[this.terrain(nx, ny)] ?? 10);
        if (cost >= (g.get(key(nx, ny)) ?? Infinity)) continue;
        g.set(key(nx, ny), cost);
        came.set(key(nx, ny), key(x, y));
        const h = Math.max(0, Math.abs(nx - gx) + Math.abs(ny - gy) - stop) * 8;
        open.push([cost + h, h, nx, ny]);
      }
    }
    return null;
  }

  /** A walkable polyline between two world points, around water and furniture. */
  route(from: Pt, to: Pt): Pt[] | null {
    if (this.clear(from, to)) return [from, to];
    const a = this.nearestFree(from.x, from.z), b = this.nearestFree(to.x, to.z);
    const cells = this.search(a, b);
    if (!cells) return null;
    const raw = [a, ...cells, b], out: Pt[] = [from];
    if (a.x !== from.x || a.z !== from.z) out.push(a);
    for (let i = 0; i < raw.length - 1;) {
      let j = Math.min(raw.length - 1, i + 24);
      while (j > i + 1 && !this.clear(raw[i], raw[j])) j--;
      out.push(raw[j]);
      i = j;
    }
    if (b.x !== to.x || b.z !== to.z) out.push(to);
    return out;
  }

  private search(a: Pt, b: Pt): Pt[] | null {
    const ci = (x: number) => Math.floor((x + MAP_W / 2) / CELL), cj = (z: number) => Math.floor((z + MAP_H / 2) / CELL);
    const cell = (p: Pt): number | null => {
      let best: number | null = null, bd = Infinity;
      for (let j = cj(p.z) - 1; j <= cj(p.z) + 1; j++) for (let i = ci(p.x) - 1; i <= ci(p.x) + 1; i++) {
        const c = { x: cellX(i), z: cellZ(j) }, d = Math.hypot(c.x - p.x, c.z - p.z);
        if (i >= 0 && j >= 0 && i < GW && j < GH && d < bd && this.clear(p, c)) { bd = d; best = j * GW + i; }
      }
      return best;
    };
    const s = cell(a), e = cell(b);
    if (s === null || e === null) return null;
    const ei = e % GW, ej = Math.floor(e / GW);
    const g = new Float64Array(GW * GH).fill(Infinity), came = new Int32Array(GW * GH).fill(-1);
    const open = new Heap();
    g[s] = 0;
    open.push([0, 0, s]);
    while (open.size) {
      const k = open.pop()[2];
      if (k === e) {
        const out: Pt[] = [];
        for (let c = k; c >= 0; c = came[c]) out.push({ x: cellX(c % GW), z: cellZ(Math.floor(c / GW)) });
        return out.reverse();
      }
      const i = k % GW, j = Math.floor(k / GW);
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        const ni = i + di, nj = j + dj;
        if ((!di && !dj) || ni < 0 || nj < 0 || ni >= GW || nj >= GH) continue;
        const x = cellX(ni), z = cellZ(nj);
        if (!this.free(x, z) || !this.free(x - di * CELL / 2, z - dj * CELL / 2)) continue;
        if (di && dj && (!this.free(x, z - dj * CELL) || !this.free(x - di * CELL, z))) continue;
        const cost = g[k] + (di && dj ? Math.SQRT2 : 1) * (COST[this.terrain(ni >> 1, nj >> 1)] ?? 10) / 10;
        const n = nj * GW + ni;
        if (cost >= g[n] - 1e-4) continue;
        g[n] = cost;
        came[n] = k;
        const ax = Math.abs(ni - ei), az = Math.abs(nj - ej), h = (Math.max(ax, az) + 0.414 * Math.min(ax, az)) * 0.8;
        open.push([cost + h, h, n]);
      }
    }
    return null;
  }
}

export const centre = (t: readonly number[]): Pt => ({ x: tileX(t[0]), z: tileZ(t[1]) });
