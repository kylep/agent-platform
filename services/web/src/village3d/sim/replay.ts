// Two ways to feed the sim without a live village: a past day from /replay,
// which loops for as long as it is watched, and a raw stream recording.
import type { SceneModel } from "../types.ts";
import { type RawActor, type RawEvent, type RawFrame, type RawObject, type RawSession, type RawSource, type RawState, type RawWorld, TICK_HZ } from "./data.ts";
import { Nav } from "./nav.ts";
import { Clock, plan } from "./plan.ts";
import { VillageSim } from "./sim.ts";
import { startingSources } from "./world.ts";

export interface RawReplay { tick_start?: number; tick_end?: number; places?: Record<string, number[]> | null;
  frames: RawFrame[]; events: RawEvent[]; sources?: RawSource[] | null }
export interface ReplayOptions {
  /** About how long one showing of the day should take, in seconds. */
  seconds?: number;
  /** The quiet time together before it starts over. */
  pause?: number;
  loop?: boolean;
  /** The sources of a current GET /state; otherwise the map's own. */
  sources?: RawSource[];
}
export interface ReplayDriver {
  /** Seconds in one showing, the pause included. */
  duration: number;
  /** Where in the showing we are, in seconds. */
  position(): number;
  /** The original tick shown now, for captions and a clock. */
  tick(): number;
  seek(seconds: number): void;
  sample(now: number): SceneModel;
}

const SEQ_STRIDE = 1e9;
const LEAD = 7;                // the village at rest, then the opening, before the day's first step

export function createReplay(terrain: string[], replay: RawReplay, opts: ReplayOptions = {}): ReplayDriver {
  const frames = [...replay.frames].sort((a, b) => a.tick - b.tick), pause = opts.pause ?? 38, loop = opts.loop ?? true;
  const events = replay.events.filter((e) => !e.superseded).sort((a, b) => a.seq - b.seq);
  if (!frames.length) frames.push({ tick: replay.tick_start ?? 0, characters: [], residents: [], objects: [] });
  const sources = opts.sources ?? startingSources(terrain).map((s) => ({ ...s, ...replay.sources?.find((r) => r.id === s.id) }));
  const map = new Nav(terrain);
  map.setOverlays(frames.flatMap((f) => f.objects ?? []).filter((o) => o.kind === "footbridge").map((o) => [o.x, o.y]), []);
  const input = { frames, events, sources, places: replay.places };
  const clock0 = new Clock(input, opts.seconds ?? 600, LEAD), day = plan(input, clock0, map);
  const length = clock0.length, duration = length + pause, first = frames[0].tick;
  const at = frames.map((f, i) => (!i ? 0 : f.tick > first ? clock0.story(f.tick) : 3.2));
  const opening = events.find((e) => e.kind === "act_started")?.data?.object, main = typeof opening === "string" ? opening : null;
  /** The curtain rises on people at rest; the day is announced, then they set off. */
  const when = (e: RawEvent & { t: number }): number => (e.t > LEAD + 0.3 || e.seq < 0 ? Math.min(length, e.t)
    : e.kind === "object_moved" ? 0 : e.kind === "session_opened" ? 1.5 : ["act_started", "project_started"].includes(e.kind) ? 3.2 : Math.max(LEAD, e.t));

  const objectsFor = (rows: RawObject[] | null | undefined, base: number) => rows?.map((o) => (o.crop ? { ...o, crop: {
    ripe_at: (base + clock0.story(o.crop.ripe_at)) * TICK_HZ, planted_at: o.crop.planted_at == null ? null : (base + clock0.story(o.crop.planted_at)) * TICK_HZ } } : o));
  /** The things of a frame, without its people: they follow the plan. */
  const set = (f: RawFrame, base: number, t: number): RawFrame => ({ tick: (base + t) * TICK_HZ, objects: objectsFor(f.objects, base), loose: f.loose, sources: f.sources, paths: f.paths, weather: f.weather });
  const amounts = (f: RawFrame) => sources.map((s) => ({ ...s, amount: (f.sources && !Array.isArray(f.sources) ? f.sources[s.id] : undefined) ?? s.amount }));
  const stage = (f: RawFrame, base: number, act: string | null, centre: string | null): RawWorld => ({ characters: f.characters, residents: f.residents, objects: objectsFor(f.objects, base) ?? [],
    sources: amounts(f), loose: f.loose ?? [], paths: f.paths, places: replay.places, weather: f.weather, show: { act, centrepiece: centre } });

  let sim: VillageSim, showing = 0, fed = 0, clock = 0, last: number | null = null;

  /** Hand over showing `n` from second `from` on; what came before is already in the frame it starts with. */
  const feed = (n: number, from: number) => {
    const base = n * duration;
    frames.forEach((f, i) => { if (at[i] > from) sim.onFrame(set(f, base, at[i])); });
    for (const g of day.guides) if (g.t > from) sim.guide(g.row, g.kind, (base + g.t) * TICK_HZ);
    let closes = from >= length;
    for (const e of day.events) {
      const t = when(e);
      if (t < from) continue;
      if (e.kind === "session_closed") closes = true;
      sim.onEvent({ ...e, seq: e.seq < 0 ? e.seq - n * SEQ_STRIDE : e.seq + n * SEQ_STRIDE, tick: (base + t) * TICK_HZ });
    }
    if (from < 1 && !events.some((e) => e.kind === "session_opened")) sim.onEvent({ seq: (n + 1) * SEQ_STRIDE - 2, tick: (base + 1.5) * TICK_HZ, kind: "session_opened" });
    if (!closes) sim.onEvent({ seq: (n + 1) * SEQ_STRIDE - 1, tick: (base + length) * TICK_HZ, kind: "session_closed" });
    fed = n + 1;
  };
  const begin = (s: number) => {
    let i = 0;
    while (i < at.length - 1 && at[i + 1] <= s) i++;
    sim = new VillageSim(terrain, { clock: "manual" });
    const f: RawFrame = { ...frames[i] }, where = new Map<string, RawActor>();
    for (const g of day.guides) if (g.t <= s) where.set(g.id, g.row);
    const put = (rows: RawActor[] | null | undefined) => rows?.map((a) => ({ ...a, carry: undefined, ...where.get(a.id) }));
    f.characters = put(f.characters);
    f.residents = put(f.residents);
    let act: string | null = null, centre = main, party = false;
    for (const e of day.events) if (when(e) < s) {
      if (e.kind === "act_started") { act = String(e.data?.act); centre = typeof e.data?.object === "string" ? e.data.object : centre; }
      if (e.kind === "celebration") party = true;
    }
    const world = stage(f, 0, act, centre);
    if (party && world.show) world.show.celebrating = true;
    sim.loadState({ session: { state: s >= 1.5 && s < length ? "live" : "closed" }, snapshot: { state: { ...world, tick: s * TICK_HZ } } });
    feed(0, s);
    showing = 0;
    clock = s;
    last = null;
  };
  begin(0);

  return {
    duration,
    position: () => clock - showing * duration,
    tick: () => clock0.original(clock - showing * duration),
    seek: (s) => begin(Math.min(duration - 0.1, Math.max(0, s))),
    sample(now) {
      if (last !== null) clock += Math.max(0, now - last);
      last = now;
      if (!loop) clock = Math.min(clock, duration - 0.01);
      while (clock >= (showing + 1) * duration) showing++;
      // The next showing begins where this one ends: same people, same spots, the morning's things.
      while (loop && clock > fed * duration - 5) {
        const n = fed, base = n * duration;
        sim.reset(base, stage(frames[0], base, null, main));
        feed(n, -1);
      }
      return sim.sample(now);
    },
  };
}

// --- a recorded stream -------------------------------------------------------------------

export interface Recorded { at: number; kind: "session" | "event" | "frame"; data: unknown }
/** Lines of "<unix time> <SSE line>". */
export function parseRecording(text: string): Recorded[] {
  const out: Recorded[] = [];
  let kind = "";
  for (const line of text.split("\n")) {
    const m = /^(\d+(?:\.\d+)?) (event|data): (.*)$/.exec(line);
    if (!m) continue;
    if (m[2] === "event") kind = m[3].trim();
    else if (kind === "session" || kind === "event" || kind === "frame") {
      try { out.push({ at: Number(m[1]), kind, data: JSON.parse(m[3]) }); } catch { /* a line cut short by the end of the recording */ }
    }
  }
  return out;
}

/** Plays a recording as if it were arriving now. `sample` takes any steadily rising clock, in seconds. */
export function createRecordingPlayer(terrain: string[], state: RawState, recording: Recorded[]) {
  const sim = new VillageSim(terrain);
  sim.loadState(state);
  let i = 0, start: number | null = null;
  const first = recording[0]?.at ?? 0, end = recording[recording.length - 1]?.at ?? 0;
  return {
    sim, duration: end - first,
    sample(now: number): SceneModel {
      start ??= now;
      const model = sim.sample(now);
      for (; i < recording.length && recording[i].at - first <= now - start; i++) {
        const r = recording[i];
        if (r.kind === "frame") sim.onFrame(r.data as RawFrame);
        else if (r.kind === "event") sim.onEvent(r.data as RawEvent);
        else sim.onSession(r.data as RawSession);
      }
      return model;
    },
  };
}
