// Two ways to feed the sim without a live village: a past day from /replay,
// which loops for as long as it is watched, and a raw stream recording.
import type { SceneModel } from "../types.ts";
import { type RawActor, type RawEvent, type RawFrame, type RawObject, type RawSession, type RawSource, type RawState, type RawWorld, TICK_HZ } from "./data.ts";
import { VillageSim } from "./sim.ts";
import { startingSources } from "./world.ts";

export interface RawReplay { tick_start?: number; tick_end?: number; places?: Record<string, number[]> | null;
  frames: RawFrame[]; events: RawEvent[] }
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

export function createReplay(terrain: string[], replay: RawReplay, opts: ReplayOptions = {}): ReplayDriver {
  const frames = [...replay.frames].sort((a, b) => a.tick - b.tick), pause = opts.pause ?? 25, loop = opts.loop ?? true;
  const events = replay.events.filter((e) => !e.superseded).sort((a, b) => a.seq - b.seq);
  if (!frames.length) frames.push({ tick: replay.tick_start ?? 0, characters: [], residents: [], objects: [] });
  const sources = opts.sources ?? startingSources(terrain);

  // Story time: long quiet gaps shrink, but never below what the walking in them needs.
  const map = new VillageSim(terrain).nav, bridges = frames.flatMap((f) => f.objects ?? []).filter((o) => o.kind === "footbridge");
  map.setOverlays(bridges.map((o) => [o.x, o.y]), []);
  const need = frames.slice(1).map((f, i) => {
    const old = new Map([...(frames[i].characters ?? []), ...(frames[i].residents ?? [])].map((a) => [a.id, a]));
    let far = 0;
    for (const a of [...(f.characters ?? []), ...(f.residents ?? [])] as RawActor[]) {
      const p = old.get(a.id);
      if (p && (p.x !== a.x || p.y !== a.y)) far = Math.max(far, map.findPath([p.x, p.y], [a.x, a.y])?.length ?? 0);
    }
    return far ? far / 1.45 + 0.5 : 0;
  });
  const real = frames.slice(1).map((f, i) => (f.tick - frames[i].tick) / TICK_HZ);
  const shrink = (cap: number) => real.map((g, i) => Math.max(need[i], Math.min(g, cap)));
  let lo = 0.5, hi = 120;
  for (let i = 0; i < 30; i++) {
    const mid = (lo + hi) / 2;
    if (shrink(mid).reduce((s, g) => s + g, 0) > (opts.seconds ?? 600)) hi = mid; else lo = mid;
  }
  const at = [0];
  for (const g of shrink(lo)) at.push(at[at.length - 1] + g);
  const length = at[at.length - 1], duration = length + pause;
  /** Original tick → story seconds. Ticks outside the frames (a crop planted yesterday) run on at the first or last pace. */
  const story = (tick: number): number => {
    let i = 0;
    while (i < frames.length - 2 && frames[i + 1].tick <= tick) i++;
    const a = frames[i], b = frames[i + 1];
    if (!b || tick < frames[0].tick) return at[0] + (tick - frames[0].tick) / TICK_HZ;
    if (tick > b.tick) return at[i + 1] + (tick - b.tick) / TICK_HZ;
    return at[i] + (at[i + 1] - at[i]) * (tick - a.tick) / Math.max(1, b.tick - a.tick);
  };
  const original = (s: number): number => {
    let i = 0;
    while (i < at.length - 2 && at[i + 1] <= s) i++;
    if (at.length < 2) return frames[0].tick;
    const f = Math.min(1, Math.max(0, (s - at[i]) / Math.max(0.01, at[i + 1] - at[i])));
    return Math.round(frames[i].tick + (frames[i + 1].tick - frames[i].tick) * f);
  };

  const objectsFor = (rows: RawObject[] | null | undefined, base: number) => rows?.map((o) => (o.crop ? { ...o, crop: {
    ripe_at: (base + story(o.crop.ripe_at)) * TICK_HZ, planted_at: o.crop.planted_at == null ? null : (base + story(o.crop.planted_at)) * TICK_HZ } } : o));
  const stage = (f: RawFrame, base: number): RawWorld => ({ characters: f.characters, residents: f.residents, objects: objectsFor(f.objects, base) ?? [],
    sources: sources.map((s) => ({ ...s })), loose: [], places: replay.places, weather: f.weather });

  let sim: VillageSim, showing = 0, fed = 0, clock = 0, last: number | null = null;

  /** Hand over showing `n` from second `from` on; what came before is already in the frame it starts with. */
  const feed = (n: number, from: number) => {
    const base = n * duration;
    frames.forEach((f, i) => { if (at[i] > from) sim.onFrame({ ...f, tick: (base + at[i]) * TICK_HZ, objects: objectsFor(f.objects, base) }); });
    let closes = from >= length;
    for (const e of events) {
      const t = Math.min(length, Math.max(0, story(e.tick)));
      if (t < from) continue;
      if (e.kind === "session_closed") closes = true;
      sim.onEvent({ ...e, seq: e.seq + n * SEQ_STRIDE, tick: (base + t) * TICK_HZ });
    }
    if (!closes) sim.onEvent({ seq: (n + 1) * SEQ_STRIDE - 1, tick: (base + length) * TICK_HZ, kind: "session_closed" });
    fed = n + 1;
  };
  const begin = (s: number) => {
    let i = 0;
    while (i < at.length - 1 && at[i + 1] <= s) i++;
    sim = new VillageSim(terrain, { clock: "manual" });
    sim.loadState({ session: { state: s < length ? "live" : "closed" }, snapshot: { state: { ...stage(frames[i], 0), tick: s * TICK_HZ } } });
    feed(0, s);
    showing = 0;
    clock = s;
    last = null;
  };
  begin(0);

  return {
    duration,
    position: () => clock - showing * duration,
    tick: () => original(clock - showing * duration),
    seek: (s) => begin(Math.min(duration - 0.1, Math.max(0, s))),
    sample(now) {
      if (last !== null) clock += Math.max(0, now - last);
      last = now;
      if (!loop) clock = Math.min(clock, duration - 0.01);
      while (clock >= (showing + 1) * duration) showing++;
      // The next showing begins where this one ends: same people, same spots, the morning's things.
      while (loop && clock > fed * duration - 5) {
        const n = fed, base = n * duration;
        sim.reset(base, stage(frames[0], base));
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
