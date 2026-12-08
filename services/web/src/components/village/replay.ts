// Types and pure helpers for the village replay (plan §9 Replay; GEN-11 U10).
// The payload is GET /api/village/replay/:ref, built server-side by
// village/recap.py from public events, snapshots and shared marks only.

import type { VCharacter, VObject } from "./MapCanvas";

export const TICK_HZ = 4;                 // engine ticks per second of game time
export const SPEECH_TICKS = 8 * TICK_HZ;  // a line stays over a head for 8 s of game time

export type RFrameActor = { id: string; name?: string | null; x: number; y: number;
  now?: string | null; say?: string | null; blocked_reason?: string | null;
  thinking?: boolean | null; owner?: string | null; wish?: string | null };
export type RObject = VObject & { ready?: boolean; filled?: number; size?: number;
  owner?: string | null };
export type RFrame = { tick: number; kind?: string | null; characters: RFrameActor[];
  residents: RFrameActor[]; objects: RObject[]; weather: { raining: boolean } | null };
export type REvent = { seq: number; tick: number; kind: string; actor: string | null;
  subjects: string[]; public_text: string | null; data: Record<string, unknown> };
export type TodayItem = { seq: number; tick: number; kind: string; actor: string | null;
  object: string | null; caption: string };
export type StripItem = { kind: string; verb: string; object: string; actor: string | null;
  tick: number; sentence: string; before: RObject | null; after: RObject | null };
export type Moment = { agent: string; tick: number; x: number; y: number; sentence: string;
  from_tick: number; to_tick: number };
export type Highlights = {
  built: { actor: string | null; object: string | null; what: string; tick: number }[];
  wishes: { actor: string | null; text: string; tick: number }[];
  visits: { text: string; who: string[]; tick: number }[];
  invitations: { actor: string | null; text: string; tick: number }[];
  moments: { agent: string; sentence: string; tick: number }[];
  prompt_changes: { agent: string; state: string; kind: string | null; tick: number }[];
  by_character: Record<string, { built: number; placed: number; said: number }>;
  counts?: Record<string, number>;
};
export type Recap = { session_id: string; day: string | null; kind: string | null;
  headline: string; quiet: boolean; today: TodayItem[];
  since_last_time: { items: StripItem[]; empty: string | null }; highlights: Highlights };
export type RSession = { id: string; day: string; kind: string; state: string;
  length_min: number; started_at: string | null; ended_at: string | null;
  end_reason: string | null };
export type Replay = {
  session: RSession; recap: Recap; tick_start: number; tick_end: number;
  /** Frames are far apart (old days keep one a minute, or only open/close). */
  approximate: boolean; max_gap_s: number;
  map: { w?: number; h?: number } | null; places: Record<string, [number, number]> | null;
  faces: Record<string, string>; frames: RFrame[]; events: REvent[]; moments: Moment[];
  plan: { seconds: number; pause_s: number; ticks_per_s: number;
    pauses: { tick: number; caption: string }[] };
  new_objects: string[];
};
export type Day = { session: RSession; recap: Recap | null };

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** The two frames around `tick` and how far between them we are. */
function around(frames: RFrame[], tick: number): [RFrame, RFrame, number] | null {
  if (frames.length === 0) return null;
  if (tick <= frames[0].tick) return [frames[0], frames[0], 0];
  const last = frames[frames.length - 1];
  if (tick >= last.tick) return [last, last, 0];
  let lo = 0, hi = frames.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (frames[mid].tick <= tick) lo = mid; else hi = mid;
  }
  const a = frames[lo], b = frames[hi];
  return [a, b, b.tick === a.tick ? 0 : (tick - a.tick) / (b.tick - a.tick)];
}

function tween(a: RFrameActor[], b: RFrameActor[], t: number): RFrameActor[] {
  const next = new Map(b.map((x) => [x.id, x]));
  return a.map((x) => {
    const y = next.get(x.id);
    return y ? { ...x, x: lerp(x.x, y.x, t), y: lerp(x.y, y.y, t) } : x;
  }).concat(b.filter((y) => !a.some((x) => x.id === y.id) && t >= 0.5));
}

/** The latest line each actor said within the last SPEECH_TICKS. */
export function speechAt(events: REvent[], tick: number): Map<string, string> {
  const out = new Map<string, string>();
  for (const e of events) {
    if (e.tick > tick) break;
    if (e.actor && (e.kind === "say" || e.kind === "tell") && e.public_text
        && tick - e.tick <= SPEECH_TICKS) out.set(e.actor, e.public_text);
  }
  return out;
}

export type Scene = { characters: VCharacter[]; residents: VCharacter[]; objects: RObject[];
  raining: boolean };

/** What the map shows at `tick`: positions tweened between snapshots, speech over heads. */
export function sceneAt(r: Replay, tick: number): Scene {
  const at = around(r.frames, tick);
  if (!at) return { characters: [], residents: [], objects: [], raining: false };
  const [a, b, t] = at;
  const said = speechAt(r.events, tick);
  const dress = (x: RFrameActor): VCharacter => ({
    id: x.id, name: x.name ?? undefined, x: x.x, y: x.y,
    face: r.faces[x.id] || undefined,
    now: said.has(x.id) ? `“${said.get(x.id)}”` : (x.now ?? undefined),
    blocked_reason: x.blocked_reason ?? null, thinking: false,
  });
  return {
    characters: tween(a.characters, b.characters, t).map(dress),
    residents: tween(a.residents, b.residents, t).map(dress),
    objects: (t < 0.5 ? a : b).objects,
    raining: Boolean((t < 0.5 ? a : b).weather?.raining),
  };
}

const PLANNED = new Set(["project_started", "goals_set", "invite", "guess_made", "wish_created",
  "rain_notice", "no_big_jobs", "walk_to_square", "plan_dropped"]);
const SAID = new Set(["say", "tell", "chatter", "pull_set", "moment_marked"]);

/** Captions keep what happened apart from what someone only means to do. */
export function captionKind(kind: string): "done" | "planned" | "said" {
  return SAID.has(kind) ? "said" : PLANNED.has(kind) ? "planned" : "done";
}

/** The newest `n` story events at or before `tick`, newest first. */
export function captionsAt(events: REvent[], tick: number, n = 4): REvent[] {
  const out: REvent[] = [];
  for (let i = events.length - 1; i >= 0 && out.length < n; i--) {
    const e = events[i];
    if (e.tick <= tick && e.public_text) out.push(e);
  }
  return out;
}

/** mm:ss of game time since the session began. */
export function clock(tick: number, start: number): string {
  const s = Math.max(0, Math.round((tick - start) / TICK_HZ));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export const displayName = (id: string | null | undefined) =>
  id ? id.charAt(0).toUpperCase() + id.slice(1) : "Someone";
