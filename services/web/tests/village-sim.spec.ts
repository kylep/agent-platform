// The village simulation layer on small made-up worlds. No page is opened.
import { expect, test } from "@playwright/test";
import { createReplay, createSim, type RawEvent, type RawFrame, type RawState } from "../src/village3d/sim/index.ts";
import type { Cue, SceneModel } from "../src/village3d/types.ts";

const TERRAIN = Array.from({ length: 40 }, (_, y) => Array.from({ length: 64 }, (_, x) =>
  (y === 6 ? "S" : y < 6 ? "F" : x > 44 && x < 52 && y > 11 && y < 19 ? "P" : "G")).join(""));
const bridge = { id: "o5", kind: "footbridge", x: 30, y: 6, ready: true, filled: 1, size: 1 };
const bench = (id: string) => ({ id, kind: "bench", x: 32, y: 20, ready: true, filled: 2, size: 2 });

function state(over: Record<string, unknown> = {}, live = true): RawState {
  return { session: { state: live ? "live" : "closed" }, snapshot: { tick: 400, state: { tick: 400,
    characters: [{ id: "pai", x: 20, y: 20 }], residents: [{ id: "ben", x: 38, y: 27 }], objects: [bridge],
    sources: [{ id: "tree1", kind: "tree", material: "wood", x: 20, y: 18, amount: 3 }], loose: [], weather: { raining: false }, ...over } } };
}
const event = (seq: number, tick: number, kind: string, data: Record<string, unknown> = {}, more: Partial<RawEvent> = {}): RawEvent =>
  ({ seq, tick, kind, actor: "pai", subjects: [], public_text: "", data, ...more });
const frame = (tick: number, x: number, y: number, more: object = {}): RawFrame =>
  ({ tick, characters: [{ id: "pai", x, y, ...more }], residents: [{ id: "ben", x: 38, y: 27 }] });

/** Run for `secs`, checking that nobody jumps or gets wet. */
function run(sim: { sample(t: number): SceneModel }, from: number, secs: number, feed?: (t: number) => void) {
  const cues: Cue[] = [], last = new Map<string, { x: number; z: number }>();
  let jump = 0, wet = 0;            // `expect` is too slow to call for every frame
  let model = sim.sample(from);
  for (let i = 1; i <= secs * 60; i++) {
    feed?.(from + i / 60);
    model = sim.sample(from + i / 60);
    cues.push(...model.cues);
    for (const a of model.actors) {
      const p = last.get(a.id), code = TERRAIN[Math.floor(a.z + 20)][Math.floor(a.x + 32)];
      if (p) jump = Math.max(jump, Math.hypot(a.x - p.x, a.z - p.z));
      if (code === "P" || (code === "S" && Math.floor(a.x + 32) !== 30)) wet++;
      last.set(a.id, a);
    }
  }
  expect(jump).toBeLessThan(0.1);
  expect(wet).toBe(0);
  return { model, cues };
}

test("a walk over the stream takes the bridge", () => {
  const sim = createSim(TERRAIN, { clock: "manual" });
  sim.loadState(state());
  sim.onFrame(frame(600, 40, 3));
  const { model } = run(sim, 0, 60);
  const pai = model.actors[0];
  expect(Math.hypot(pai.x - 8.5, pai.z + 16.5)).toBeLessThan(6);
});

test("only news changes the things: not old, repeated or superseded events", () => {
  const sim = createSim(TERRAIN, { clock: "manual" });
  sim.loadState(state({ loose: [{ id: "p1", m: "stone", x: 20, y: 20 }] }));
  sim.onEvent(event(1, 390, "pickup", { material: "stone", from: "p1" }));
  sim.onEvent(event(2, 410, "pickup", { material: "wood", from: "tree1" }, { superseded: true }));
  let m = run(sim, 0, 8).model;
  expect(m.loose.map((p) => p.id)).toEqual(["p1"]);
  expect(m.sources[0].fullness).toBe(1);
  const take = event(3, 436, "pickup", { material: "stone", from: "p1" });
  sim.onEvent(take);
  sim.onEvent(take);
  const taken = run(sim, 8, 8);
  expect(taken.model.loose).toEqual([]);
  expect(taken.model.actors[0].carry).toBe("stone");
  expect(taken.cues.filter((c) => c.type === "pickup")).toHaveLength(1);
  sim.onEvent(event(4, 470, "drop", { pieces: ["p1"], materials: ["stone"], x: 20, y: 20 }));
  m = run(sim, 16, 8).model;
  expect(m.loose).toMatchObject([{ id: "p1", m: "stone" }]);
  expect(m.actors[0].carry).toBeNull();
});

test("a build goes up piece by piece, then everyone cheers", () => {
  const sim = createSim(TERRAIN, { clock: "manual" });
  sim.loadState(state({ objects: [bridge, { id: "o9", kind: "bench", x: 21, y: 20, ready: false, slots: [{ m: "wood", filled: false }] }] }));
  sim.onEvent(event(1, 420, "piece_placed", { object: "o9", slot: 0, material: "wood" }));
  sim.onEvent(event(2, 420, "object_first_ready", { object: "o9", kind: "bench" }));
  const { model, cues } = run(sim, 0, 12);
  expect(model.objects.find((o) => o.id === "o9")).toMatchObject({ ready: true, slots: [{ m: "wood", filled: true }] });
  expect(cues.map((c) => c.type)).toEqual(expect.arrayContaining(["piece_placed", "built"]));
});

test("waiting turns from curious to annoyed", () => {
  const sim = createSim(TERRAIN, { clock: "manual" });
  sim.loadState(state());
  for (let t = 404; t < 700; t += 2) sim.onFrame(frame(t, 20, 20, { now: "", blocked_reason: "waiting for wood" }));
  const early = run(sim, 0, 6).model.actors[0], late = run(sim, 6, 42).model.actors[0];
  expect(early).toMatchObject({ motion: "wait", emotion: "curious", want: { icon: "wood", mood: "waiting" } });
  expect(late.emotion).toBe("annoyed");
});

test("unknown kinds, ops and materials pass", () => {
  const sim = createSim(TERRAIN);
  sim.loadState(state({ objects: [{ id: "o1", kind: "windmill", x: 25, y: 25, ready: true }], sources: [{ id: "s", kind: "geyser", x: 5, y: 9 }] }));
  sim.onEvent(event(1, 401, "alien_landing", { x: 3 }));
  sim.onEvent(event(2, 401, "step_started", { op: "juggle" }, { public_text: "Pai: juggle" }));
  sim.onFrame(frame(402, 20, 20, { carry: ["plutonium"], steps: [{ op: "juggle", state: "active" }] }));
  const { model } = run(sim, 0, 4);
  expect(model.actors[0].carry).toBeNull();
  expect(model.objects[0].kind).toBe("windmill");
});

test("between sessions the village is full and at rest", () => {
  const crowd = ["ivo", "mara", "neri", "sol", "tessa"].map((id) => ({ id, x: 32, y: 20 }));
  const sim = createSim(TERRAIN);
  sim.loadState(state({ residents: crowd, objects: [bridge, bench("o1"), bench("o2"), { ...bench("o3"), kind: "shelter" }] }, false));
  const first = sim.sample(0);
  expect(first.live).toBe(false);
  expect(first.actors.some((a) => a.asleep)).toBe(true);
  expect(first.actors.filter((a) => a.motion === "sit").length).toBeGreaterThan(2);
  run(sim, 0, 60);
  const empty = createSim(TERRAIN);
  empty.loadState({ session: null, snapshot: null });
  expect(empty.sample(0).actors.length).toBeGreaterThan(0);
});

test("objects on one tile stand apart and leave its middle free", () => {
  const sim = createSim(TERRAIN);
  sim.loadState(state({ objects: Array.from({ length: 10 }, (_, i) => bench(`o${i + 1}`)) }));
  const { objects } = sim.sample(0);
  objects.forEach((a, i) => {
    expect(Math.hypot(a.x - 0.5, a.z - 0.5)).toBeGreaterThan(1.5);
    for (const b of objects.slice(i + 1)) expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(1.2);
  });
});

test("a replay loops without a jump, the same way each time", () => {
  const day = { frames: [frame(1000, 32, 20), frame(1240, 20, 10), frame(1480, 32, 20)],
    events: [event(1, 1100, "say", {}, { public_text: "Pai: what a sunny day" }), event(2, 1480, "session_closed", {}, { actor: null })] };
  const play = () => { const r = createReplay(TERRAIN, day, { seconds: 40, pause: 12 }); return { r, ...run(r, 0, r.duration * 2.5) }; };
  const a = play(), b = play();
  expect(a.model).toEqual(b.model);
  expect(a.cues.filter((c) => c.type === "talk" && c.interest > 0.3).length).toBeGreaterThanOrEqual(2);
  a.r.seek(a.r.duration - 5);
  expect(a.r.sample(0).live).toBe(false);
});

// --- the show ---------------------------------------------------------------

const tower = { id: "o20", kind: "ornament", name: "A lantern tower", x: 31, y: 21, ready: false, centrepiece: true,
  slots: [{ m: "wood", filled: false }, { m: "stone", filled: false }] };
const people = ["ivo", "mara", "neri", "sol", "tessa"].map((id) => ({ id, x: 32, y: 20 }));

test("captions name the build", () => {
  const sim = createSim(TERRAIN);
  const named = (id: string, name: string, x: number) => ({ id, kind: "ornament", name, x, y: 30, ready: true });
  sim.loadState(state({ objects: [tower, named("o1", "A thank-you wall", 10), named("o2", "A flag: it rains, 2 times", 14), named("o3", "A tiny bakery", 18), named("o4", "The Owl's café for 3 friends", 24)],
    loose: [{ id: "p9", m: "stone", x: 20, y: 20, special: "the blue driftglass" }], show: { act: "opening", centrepiece: "o20" } }));
  const m = sim.sample(0), of = (id: string) => m.objects.find((o) => o.id === id);
  expect(m.act).toBe("opening");
  expect(of("o20")).toMatchObject({ design: "lantern_tower", centrepiece: true, theme: null });
  expect(of("o1")).toMatchObject({ design: "thank_you_wall", words: ["thank", "you", "wall"] });
  expect(of("o2")).toMatchObject({ design: "flag", theme: "flag" });
  expect(of("o3")).toMatchObject({ design: "tiny_bakery", theme: "tiny" });
  expect(of("o4")).toMatchObject({ design: null, words: ["owl", "café", "friends"] });
  expect(m.loose[0]).toMatchObject({ special: true, design: "blue_driftglass" });
});

test("a gift changes hands face to face", () => {
  const sim = createSim(TERRAIN, { clock: "manual" });
  sim.loadState(state({ characters: [{ id: "pai", x: 20, y: 20, carry: ["wood"] }, { id: "kai", x: 26, y: 20 }], residents: [] }));
  sim.onFrame({ tick: 430, characters: [{ id: "pai", x: 25, y: 20 }, { id: "kai", x: 26, y: 20 }] });
  sim.onEvent(event(1, 436, "gift_given", { to: "kai", materials: ["wood"], pieces: ["p1"], swap: false, x: 26, y: 20 }, { subjects: ["kai"] }));
  let done: SceneModel | null = null;
  for (let i = 0; i < 1500 && !done; i++) { const m = sim.sample(i / 60); if (m.cues.some((c) => c.type === "gift" && c.other === "kai")) done = m; }
  const [pai, kai] = (done as SceneModel | null)?.actors ?? [];
  expect(Math.hypot(pai.x - kai.x, pai.z - kai.z)).toBeLessThan(1.7);
  expect(Math.cos(pai.heading - Math.atan2(kai.x - pai.x, kai.z - pai.z))).toBeGreaterThan(0.9);
});

test("the party stands in an arc round the shared build and leaves the front open", () => {
  const sim = createSim(TERRAIN, { clock: "manual" });
  sim.loadState(state({ residents: people, characters: [{ id: "pai", x: 32, y: 20 }], objects: [{ ...tower, ready: true }, bench("o1"), bench("o2")], show: { act: "finale", centrepiece: "o20" } }));
  sim.onEvent(event(1, 420, "celebration", { objects: ["o20"], object: "o20", lit: true }, { actor: null }));
  const { model, cues } = run(sim, 0, 25);
  expect(cues.filter((c) => c.type === "party").length).toBeGreaterThan(1);
  expect(model.objects.find((o) => o.id === "o20")).toMatchObject({ lit: true, x: 0.5, z: 0.5 });
  for (const a of model.actors) {
    expect(Math.hypot(a.x - 0.5, a.z - 0.5)).toBeLessThan(4.6);
    expect(Math.abs(Math.atan2(a.x - 0.5, a.z - 0.5))).toBeGreaterThan(0.6);
    expect(["cheer", "wave", "talk"]).toContain(a.motion);
  }
});

test("a rare find is announced, taken and held up", () => {
  const sim = createSim(TERRAIN, { clock: "manual" });
  sim.loadState(state());
  sim.onEvent(event(1, 410, "prize_found", { piece: "p7", x: 21, y: 20 }, { actor: null, subjects: ["p7"], public_text: "the striped shell turned up near the dock: there is only one" }));
  expect(run(sim, 0, 5).model.loose).toMatchObject([{ id: "p7", special: true, design: "striped_shell" }]);
  sim.onEvent(event(2, 440, "pickup", { material: "stone", from: "p7", piece: "p7" }));
  sim.onEvent(event(3, 440, "prize_taken", { piece: "p7" }, { subjects: ["p7"] }));
  const { model, cues } = run(sim, 5, 12);
  expect(model.loose).toEqual([]);
  expect(cues.find((c) => c.type === "prize" && c.actor === "pai")?.interest).toBe(1);
});
