// Plays a stream recording and a /replay response through the village sim and
// measures what a viewer would notice: jumps, wet feet, people inside each other.
//   node tests/village-sim.check.ts <dir with state.json, stream.txt, replay.json>
import { existsSync, readFileSync } from "node:fs";
import { createRecordingPlayer, createReplay, parseRecording } from "../src/village3d/sim/index.ts";
import type { SceneModel } from "../src/village3d/types.ts";

const dir = process.argv[2];
const read = (f: string) => readFileSync(`${dir}/${f}`, "utf8");
const state = JSON.parse(read("state.json")), rows: string[] = state.terrain;

function measure(name: string, secs: number, sample: (t: number) => SceneModel) {
  let maxStep = 0, slides = 0, sideways = 0, wet = 0, overlaps = 0, closest = 9, still = 0, walk = 0, total = 0, spins = 0, longest = 0, ms = 0, worst = 0, print = 0;
  const gifts: number[] = [];
  let far = 0, atWork = 0;
  const cues: Record<string, number> = {}, motions: Record<string, number> = {}, icons: Record<string, number> = {}, moods: Record<string, number> = {};
  const last = new Map<string, { x: number; z: number; h: number; since: number }>(), clashes = new Map<string, number>(), speeds: number[] = [];
  for (let i = 0; i < secs * 60; i++) {
    const t0 = performance.now(), m = sample(i / 60), took = performance.now() - t0;
    ms += took; worst = Math.max(worst, took);
    for (const c of m.cues) {
      cues[c.type] = (cues[c.type] ?? 0) + 1;
      const p = m.actors.find((a) => a.id === c.actor), q = m.actors.find((a) => a.id === c.other);
      if (c.type === "gift" && p && q) gifts.push(+Math.hypot(p.x - q.x, p.z - q.z).toFixed(1));
      if ((c.type === "pickup" || c.type === "piece_placed" || c.type === "built") && p) {
        const o = m.objects.find((x) => x.id === c.object), near = o ? Math.hypot(p.x - o.x, p.z - o.z) : 0;
        if (near > 2.6) far++;
        if (o) atWork++;
      }
    }
    for (const a of m.actors) {
      total++;
      motions[a.motion] = (motions[a.motion] ?? 0) + 1;
      moods[a.emotion] = (moods[a.emotion] ?? 0) + 1;
      if (a.want) icons[a.want.icon] = (icons[a.want.icon] ?? 0) + 1;
      print = (Math.imul(print, 31) + Math.round(a.x * 1e4) + Math.round(a.z * 1e4) * 7) | 0;
      const p = last.get(a.id), d = p ? Math.hypot(a.x - p.x, a.z - p.z) : 0;
      maxStep = Math.max(maxStep, d);
      if (a.speed > 0.15) { walk++; speeds.push(a.speed); }
      if (d > 0.008 && a.motion !== "walk" && a.motion !== "run") slides++;
      if (p && d > 0.01 && Math.cos(Math.atan2(a.x - p.x, a.z - p.z) - a.heading) < 0.6) sideways++;
      if (p && Math.abs(Math.atan2(Math.sin(a.heading - p.h), Math.cos(a.heading - p.h))) > 0.15) spins++;
      const since = p && a.speed === 0 ? p.since : i;
      longest = Math.max(longest, (i - since) / 60);
      if (a.speed === 0) still++;
      last.set(a.id, { x: a.x, z: a.z, h: a.heading, since });
      const tx = Math.floor(a.x + 32), ty = Math.floor(a.z + 20), t = rows[ty]?.[tx];
      if ((t === "S" && !(m.bridge && tx === 30 && ty === 6)) || t === "P" || !t) wet++;
    }
    for (let p = 0; p < m.actors.length; p++) for (let q = p + 1; q < m.actors.length; q++) {
      const a = m.actors[p], b = m.actors[q], d = Math.hypot(a.x - b.x, a.z - b.z);
      closest = Math.min(closest, d);
      if (d < 0.9 && i > 60) { overlaps++; const k = `${a.id}/${b.id}`; clashes.set(k, (clashes.get(k) ?? 0) + 1); }
    }
  }
  speeds.sort((a, b) => a - b);
  const pct = (o: Record<string, number>) => Object.entries(o).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${(v * 100 / total).toFixed(1)}%`).join(", ");
  console.log(`\n== ${name}: ${secs.toFixed(0)} s`);
  console.log({ maxStep: +maxStep.toFixed(4), slides, sideways, spins, wet, overlaps, closest: +closest.toFixed(3), walking: `${(walk * 100 / total).toFixed(1)}%`,
    longestStill: +longest.toFixed(0), medianSpeed: speeds[speeds.length >> 1]?.toFixed(2), p95: speeds[Math.floor(speeds.length * 0.95)]?.toFixed(2),
    msPerFrame: +(ms / secs / 60).toFixed(3), worstMs: +worst.toFixed(1), print });
  console.log({ giftDistances: gifts.join(" "), builtBesideIt: `${atWork - far}/${atWork}` });
  if (clashes.size) console.log("clashes", Object.fromEntries(clashes));
  console.log("cues", cues, "\nmotions", pct(motions), "\nemotions", pct(moods), "\nicons", pct(icons));
  if (maxStep > 0.4 || wet || overlaps) process.exitCode = 1;
  return print;
}

const recording = parseRecording(read("stream.txt"));
const live = () => { const p = createRecordingPlayer(rows, state, recording); return measure("recording", p.duration, (t) => p.sample(t)); };
if (live() !== live()) { console.error("NOT deterministic"); process.exitCode = 1; }
if (existsSync(`${dir}/replay.json`)) {
  const r = createReplay(rows, JSON.parse(read("replay.json")));
  measure("replay, twice round", r.duration * 2 + 30, (t) => r.sample(t));
}
const closed = createReplay(rows, { frames: [], events: [] });
console.log("empty replay actors:", closed.sample(0).actors.length);
