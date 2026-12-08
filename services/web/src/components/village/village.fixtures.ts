// A deterministic three-player village for the stories and
// tests/village.spec.ts: the public shapes api/village.py serves
// (/api/village/state, /events, /recap), plus a private token planted where
// a careless UI would print it (an unknown field, event data) so the spec can
// prove it never reaches the page.

export const PRIVATE_TOKEN = "PRIVATE-TOKEN-5521";

/** village/mapdata.py's fixed 64x40 terrain, same rules, one letter per tile. */
export function fixtureTerrain(): string[] {
  const W = 64, H = 40;
  const g = Array.from({ length: H }, () => Array.from({ length: W }, () => "G"));
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    if (y <= 5) g[y][x] = "F";
    else if (y === 6) g[y][x] = "S";
    else if (x >= 3 && x <= 20 && y >= 8 && y <= 26 && (x * 7 + y * 13) % 5 !== 0) g[y][x] = "W";
    else if (x >= 50 && y >= 24) g[y][x] = "H";
  }
  const cx = 48, cy = 15;
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    const d = (x - cx) ** 2 / 36 + (y - cy) ** 2 / 16;
    const ring = (x - cx) ** 2 / 64 + (y - cy) ** 2 / 36;
    if (d <= 1) g[y][x] = "P";
    else if (ring <= 1 && x <= cx) g[y][x] = "R";
    else if ((x - cx) ** 2 / 100 + (y - cy) ** 2 / 64 <= 1 && g[y][x] === "G") g[y][x] = "A";
  }
  const fill = (x0: number, x1: number, y0: number, y1: number, c: string) => {
    for (let y = y0; y <= y1; y += 1) for (let x = x0; x <= x1; x += 1) g[y][x] = c;
  };
  fill(28, 36, 17, 23, "Q"); fill(36, 40, 26, 28, "K"); fill(20, 25, 28, 32, "N");
  fill(37, 47, 20, 20, "T"); fill(32, 32, 24, 30, "T"); fill(33, 35, 27, 27, "T"); fill(26, 31, 30, 30, "T");
  g[15][41] = g[15][42] = "D";
  return g.map((r) => r.join(""));
}

const iso = (msAgo: number, now: number) => new Date(now - msAgo).toISOString();

export function fixtureSnapshot() {
  return {
    tick: 4210, map: { w: 64, h: 40 },
    characters: [
      { id: "kai", name: "Kai", kind: "character", x: 29, y: 8, now: "carrying wood to the footbridge",
        say: "", thinking: false, blocked_reason: null, planner: "idle",
        notes: PRIVATE_TOKEN,
        steps: [{ op: "walk", target: "bridge_site", state: "running" }, { op: "place", target: "footbridge" },
                { op: "gather", target: "wood" }, { op: "walk", target: "woods" }] },
      { id: "olu", name: "Olu", kind: "character", x: 39, y: 26, now: "", say: "", thinking: true,
        blocked_reason: null, planner: "thinking",
        steps: [{ op: "use", target: "drying_rack" }] },
      { id: "pai", name: "Pai", kind: "character", x: 31, y: 21, now: "fitting stone into the bench",
        say: "", thinking: false, blocked_reason: "waiting for rope", planner: "idle",
        steps: [{ op: "place", target: "bench", state: "blocked", blocked_reason: "waiting for rope" },
                { op: "walk", target: "pile" }, { op: "say", target: null }] },
    ],
    residents: [
      { id: "r1", name: "Pip", kind: "resident", owner: "pai", x: 34, y: 22, now: "sorting the pile" },
      { id: "r2", name: "Moss", kind: "resident", owner: "olu", x: 23, y: 30, now: "watering seeds" },
    ],
    objects: [
      { id: "o-bench", kind: "bench", name: "a stone bench by the square", x: 30, y: 21, ready: false,
        owner: "pai", filled: 3, size: 6 },
      { id: "o-bridge", kind: "footbridge", name: "a footbridge to the far bank", x: 30, y: 6, ready: false,
        owner: "kai", filled: 1, size: 4 },
      { id: "o-rack", kind: "drying_rack", name: "Olu's drying rack", x: 37, y: 27, ready: true,
        owner: "olu", filled: 4, size: 4 },
    ],
    projects: [
      { id: "p-bench", owner: "pai", caption: "stone bench", state: "building", object_id: "o-bench" },
      { id: "p-bridge", owner: "kai", caption: "footbridge", state: "building", object_id: "o-bridge" },
      { id: "p-rack", owner: "olu", caption: "drying rack", state: "done", object_id: "o-rack" },
    ],
    sources: [
      { id: "s1", kind: "grove", material: "wood", x: 12, y: 16, amount: 9 },
      { id: "s2", kind: "reedbed", material: "reeds", x: 42, y: 12, amount: 6 },
      { id: "s3", kind: "quarry", material: "stone", x: 56, y: 32, amount: 12 },
      { id: "s4", kind: "claypit", material: "clay", x: 44, y: 20, amount: 5 },
    ],
    weather: { raining: false, wetness: 0 },
    places: { square: [32, 20], pond: [46, 15], dock: [41, 15], garden: [22, 30], workshop: [38, 27],
              woods: [10, 14], hillside: [56, 30], shore: [43, 17], stream: [20, 6], far_bank: [30, 3],
              bridge_site: [30, 6], pile: [34, 22] },
  };
}

export function fixtureEvents(now = Date.now()) {
  const ev = (seq: number, msAgo: number, kind: string, actor: string | null, text: string,
              data: Record<string, unknown> = {}, subjects: string[] = []) =>
    ({ seq, session_id: "s1", tick: 4000 + seq * 10, kind, actor, subjects, public_text: text,
       data, superseded: false, at: iso(msAgo, now) });
  return [
    ev(1, 600_000, "session_opened", null, "The village wakes up."),
    ev(2, 540_000, "goals_set", "pai", "Finish the bench so everyone has a place to sit"),
    ev(3, 520_000, "goals_set", "kai", "Get a footbridge across the stream before the rain"),
    ev(4, 400_000, "object_first_ready", "olu", "Olu's drying rack is ready", { object: "o-rack" }, ["o-rack"]),
    ev(5, 300_000, "say", "olu", "The rack is up. Bring me your wet reeds!", { line: "x", note: PRIVATE_TOKEN }),
    ev(6, 200_000, "piece_placed", "kai", "Kai fitted wood into footbridge", { object: "o-bridge" }, ["o-bridge"]),
    ev(7, 90_000, "piece_placed", "pai", "Pai fitted stone into stone bench", { object: "o-bench" }, ["o-bench"]),
    ev(8, 80_000, "piece_placed", "pai", "Pai fitted stone into stone bench", { object: "o-bench" }, ["o-bench"]),
    ev(9, 70_000, "habit_started", "r1", "Pip started a habit: when the pile is messy, sort it"),
    ev(10, 40_000, "step_blocked", "pai", "Pai is blocked: waiting for rope", {}, ["st1"]),
    ev(11, 20_000, "say", "pai", "Kai, could you spare a rope? The bench is nearly done."),
    ev(12, 10_000, "piece_placed", "pai", "Pai fitted stone into stone bench", { object: "o-bench" }, ["o-bench"]),
  ];
}

/** last_closed.since_last_time as village/recap.py builds it. */
export const fixtureSince = {
  empty: null,
  items: [
    { kind: "object_first_ready", verb: "built", object: "o-rack", actor: "olu", tick: 3100,
      sentence: "Olu's drying rack is ready", before: null,
      after: { id: "o-rack", kind: "drying_rack", name: "Olu's drying rack", x: 37, y: 27, ready: true } },
    { kind: "object_moved", verb: "moved", object: "o-cart", actor: "kai", tick: 3300,
      sentence: "Kai moved the handcart to the dock",
      before: { id: "o-cart", kind: "handcart", name: "a handcart", x: 34, y: 22, ready: true },
      after: { id: "o-cart", kind: "handcart", name: "a handcart", x: 40, y: 15, ready: true } },
  ],
};

export function fixtureState(now = Date.now()) {
  return {
    session: { id: "s1", day: "2026-12-08", kind: "test", state: "live", length_min: 30,
               planned_start: iso(700_000, now), planned_end: null, started_at: iso(600_000, now),
               ended_at: null, end_reason: null },
    snapshot: { tick: 4210, kind: "periodic", state_hash: "h", last_applied_seq: 12, at: iso(1000, now),
                state: fixtureSnapshot() },
    last_seq: 12, terrain: fixtureTerrain(), now: new Date(now).toISOString(),
    rules: { spectator_queue_visibility: "next5", players: ["pai", "kai", "olu"],
             session_start_local: "12:00", session_tz: "America/Toronto" },
  };
}
