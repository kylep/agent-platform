// What game facts look like when a person acts them out: step ops, blocked
// reasons, captions and events become motions, moods and pictures.
import type { Cue, Emotion, Icon, Material, Motion } from "../types.ts";

export const MATERIALS = new Set<string>(["wood", "reeds", "stone", "seeds", "clay", "rope"]);
export const asMaterial = (m: unknown): Material | null => (typeof m === "string" && MATERIALS.has(m) ? m as Material : null);

const KIND_ICONS = new Set<string>(["bench", "shelter", "chest", "handcart", "drying_rack", "garden_bed", "ornament", "footbridge", "gate"]);
export const kindIcon = (kind: string | null | undefined): Icon => (kind && KIND_ICONS.has(kind) ? kind as Icon : "hammer");

export const OPS = new Set(["walk", "pickup", "carry_to", "drop", "place", "dismantle", "repair", "use", "visit", "rest", "look",
  "say", "wait_for", "plant", "harvest", "set_aside", "keepsake"]);
/** Ops whose result is visible, so the actor must be standing at the thing first. */
export const HANDS_ON = new Set(["pickup", "drop", "place", "dismantle", "repair", "use", "plant", "harvest", "keepsake"]);
export const SITTING = new Set(["rest", "visit", "use"]);

/** The motion of doing `op` at a thing of `kind` (an object or source kind). */
export function opMotion(op: string, kind: string | null): Motion {
  switch (op) {
    case "pickup": return kind === "tree" || kind === "reed_patch" ? "chop"
      : kind === "stone_pile" || kind === "clay_bank" ? "dig" : "pickup";
    case "drop": case "set_aside": case "keepsake": case "carry_to": return "place";
    case "place": case "repair": return "hammer";
    case "dismantle": return "chop";
    case "give": return "place";
    case "plant": return "plant";
    case "harvest": return "pickup";
    case "use": case "visit": return kind === "bench" || kind === "shelter" ? "sit" : kind === "drying_rack" ? "place" : "look";
    case "rest": return "sit";
    case "look": return "look";
    case "say": return "talk";
    case "wait_for": return "wait";
    default: return "idle";
  }
}

/** A caption that is really a step: "rest o4", or "skipping X until Y, rest o8 first". */
export function captionStep(now: string | null | undefined): { op: string; target: string | null } | null {
  const text = /^skipping .*, (.+?)(?: first)?$/.exec(now ?? "")?.[1] ?? now ?? "";
  const m = /^([a-z_]+)(?: (\S+))?$/.exec(text.trim());
  return m && OPS.has(m[1]) ? { op: m[1], target: m[2] ?? null } : null;
}

export interface Habit { motions: Motion[]; near: string[] }
/** How a resident's routine looks: the motions it cycles through and what it stands by. */
export function habitOf(now: string | null | undefined, role?: string | null): Habit | null {
  const t = `${now ?? ""} ${now ? "" : role ?? ""}`.toLowerCase();
  if (!t.trim() || /asleep/.test(t)) return null;
  const table: [RegExp, Habit][] = [
    [/^(building|helping|lending|a present|asking|meeting)/, { motions: ["look", "idle"], near: [] }],
    [/talking|meal/, { motions: ["talk", "idle"], near: [] }],
    [/rest|break|enjoy|sit/, { motions: ["sit"], near: ["bench", "shelter"] }],
    [/harvest/, { motions: ["pickup", "look"], near: ["garden_bed"] }],
    [/garden|tend|plant|seed/, { motions: ["plant", "look", "dig", "idle"], near: ["garden_bed"] }],
    [/carve|name/, { motions: ["look", "hammer", "idle"], near: ["bench", "ornament", "gate"] }],
    [/wait/, { motions: ["wait", "look", "idle"], near: [] }],
    [/mend|repair|fix|tool|crack/, { motions: ["hammer", "look", "idle"], near: ["drying_rack", "shelter"] }],
    [/path|mark/, { motions: ["look", "place", "idle"], near: [] }],
    [/stone|pile|haul|carr/, { motions: ["place", "idle", "look"], near: ["stone_pile"] }],
    [/reed|dry|rope/, { motions: ["place", "look"], near: ["drying_rack", "reed_patch"] }],
    [/watch|look|listen|mind/, { motions: ["look", "idle"], near: [] }],
  ];
  return table.find(([re]) => re.test(t))?.[1] ?? null;
}

const PICTURES: [RegExp, Icon][] = [
  [/ripe|harvest|meal|carrot|dinner/, "carrot"], [/growing|plant|garden|bed\b|sprout/, "sprout"], [/rain|wet|soak/, "rain"],
  [/hammer|repair|mend|crack|broken/, "hammer"], [/\bsaw\b/, "saw"], [/cross the stream|bridge/, "footbridge"], [/shelter|roof/, "shelter"],
  [/bench|seat|ledge|\bsit\b/, "bench"], [/\bcart\b|haul/, "handcart"], [/rack/, "drying_rack"], [/chest/, "chest"],
  [/\bgate\b|fence/, "gate"], [/ornament|carv/, "ornament"], [/seed/, "seeds"], [/reed/, "reeds"], [/stone/, "stone"], [/clay/, "clay"],
  [/rope/, "rope"], [/wood|plank/, "wood"], [/tree|woods/, "tree"], [/sun|day|morning/, "sun"], [/love|thank|together|friend/, "heart"],
  [/idea|try|trial|hunch/, "idea"], [/tired|back aches|hauling/, "sweat"], [/look|see|watch/, "eye"], [/\?/, "question"],
];
export function textIcon(text: string | null | undefined, fallback: Icon = "chat"): Icon {
  const t = (text ?? "").toLowerCase();
  return PICTURES.find(([re]) => re.test(t))?.[1] ?? fallback;
}

/** Why someone can't go on, as the picture of what would help. */
export function reasonIcon(reason: string): Icon {
  const r = reason.toLowerCase();
  if (/set that aside|taken|took|is gone|no use/.test(r)) return "cross";
  if (/hands full/.test(r)) return "sweat";
  if (/no way|don't know|nobody|unknown/.test(r)) return "question";
  if (/isn't finished/.test(r)) return "hammer";
  if (/^waiting for [A-Z]|^[A-Z]\w+ is /.test(reason)) return "chat";
  return textIcon(r, "hourglass");
}

/** Waiting wears people down: curious, then restless, then cross. */
export function patience(s: number): { emotion: Emotion; icon: Icon | null } {
  if (s < 12) return { emotion: "curious", icon: null };
  const beat = s % 9 < 3;
  if (s < 30) return { emotion: "neutral", icon: beat ? "hourglass" : null };
  return { emotion: "annoyed", icon: beat ? "annoyed" : null };
}

export interface Reaction {
  cue?: Cue["type"]; interest?: number; icon?: Icon | "text"; secs?: number;
  motion?: Motion; emotion?: Emotion; mood?: "want" | "waiting" | "talking";
  talk?: boolean;          // turn to the person it is about, who listens
  all?: boolean;           // everyone reacts, not just the actor
}
/** Every event worth showing. Bookkeeping kinds are left out on purpose. */
export const REACTIONS: Record<string, Reaction> = {
  session_opened: { cue: "open", interest: 0.8, all: true, emotion: "happy", motion: "wave", secs: 1.6 },
  session_closed: { cue: "close", interest: 0.7 },
  walk_to_square: { all: true, emotion: "happy", icon: "flag", secs: 2.5 },
  character_joined: { cue: "meet", interest: 0.8, icon: "heart", emotion: "happy", motion: "wave", secs: 2.5 },
  step_failed: { cue: "failed", interest: 0.4, icon: "cross", emotion: "sad", secs: 2.6 },
  step_blocked: { cue: "blocked", interest: 0.3, icon: "text", emotion: "curious", mood: "waiting", secs: 2.5 },
  step_unblocked: { icon: "check", emotion: "happy", secs: 1.8 },
  queue_edited: { cue: "idea", interest: 0.12, icon: "idea", emotion: "curious", secs: 1.8 },
  command_refused: { cue: "refused", interest: 0.12, icon: "sweat", emotion: "surprised", secs: 1.6 },
  plan_dropped: { icon: "cross", emotion: "sad", secs: 2.5 },
  pickup: { cue: "pickup", interest: 0.35, icon: "text", motion: "pickup", emotion: "happy", secs: 1.1 },
  drop: { cue: "drop", interest: 0.25, icon: "text", motion: "place", secs: 0.9 },
  piece_placed: { cue: "piece_placed", interest: 0.5, icon: "text", motion: "hammer", emotion: "happy", secs: 1.2 },
  set_aside: { icon: "star", motion: "place", secs: 1.2 },
  consent_given: { icon: "heart", emotion: "love", secs: 2.2, talk: true },
  project_started: { cue: "project_started", interest: 0.6, icon: "text", motion: "look", emotion: "curious", secs: 2.6 },
  project_cancelled: { icon: "cross", emotion: "sad", secs: 2.5 },
  object_first_ready: { cue: "built", interest: 1, icon: "text", motion: "cheer", emotion: "happy", secs: 3.2 },
  object_first_use: { cue: "moment", interest: 0.6, icon: "heart", emotion: "love", secs: 2.5 },
  object_used: { icon: "note", emotion: "happy", secs: 2 },
  object_moved: { cue: "moment", interest: 0.4, icon: "text", motion: "place", emotion: "happy", secs: 1.8 },
  object_dismantled: { cue: "moment", interest: 0.45, icon: "text", motion: "chop", secs: 1.5 },
  object_repaired: { cue: "repaired", interest: 0.5, icon: "hammer", motion: "cheer", emotion: "happy", secs: 1.8 },
  tool_repaired: { cue: "repaired", interest: 0.5, icon: "text", motion: "cheer", emotion: "happy", secs: 1.8 },
  tool_broken: { cue: "tool_broken", interest: 0.6, icon: "text", emotion: "surprised", secs: 2.5 },
  keepsake_added: { cue: "moment", interest: 0.55, icon: "heart", motion: "place", emotion: "love", secs: 2.4 },
  rack_done: { cue: "moment", interest: 0.4, icon: "rope" },
  garden_ripe: { cue: "ripe", interest: 0.5, icon: "carrot" },
  shared_meal: { cue: "harvest", interest: 0.6, icon: "carrot", motion: "cheer", emotion: "happy", secs: 2 },
  guess_made: { cue: "guess", interest: 0.35, icon: "question", motion: "look", emotion: "curious", secs: 2.4 },
  prize_taken: { cue: "prize", interest: 0.95, icon: "prize" },
  say: { cue: "talk", interest: 0.35, icon: "text", talk: true, secs: 2.8 },
  tell: { cue: "talk", interest: 0.45, icon: "text", talk: true, secs: 2.8 },
  chatter: { cue: "talk", interest: 0.35, icon: "text", talk: true, secs: 2.8 },
  pull_set: { icon: "flag", motion: "wave", secs: 2.2 },
  invite: { cue: "invite", interest: 0.6, icon: "heart", motion: "wave", emotion: "happy", talk: true, secs: 2.8 },
  goals_set: { cue: "idea", interest: 0.2, icon: "idea", emotion: "happy", secs: 2.2 },
  habits_edited: { icon: "idea", talk: true, secs: 2.2 },
  resident_created: { cue: "meet", interest: 0.8, icon: "heart", motion: "wave", emotion: "happy", talk: true, secs: 3 },
  resident_retired: { icon: "heart", motion: "wave", emotion: "sad", talk: true, secs: 3 },
  wish_created: { cue: "wish", interest: 0.6, icon: "text", emotion: "love", mood: "want", secs: 3.5 },
  wish_granted: { cue: "wish_granted", interest: 0.9, icon: "heart", motion: "cheer", emotion: "love", secs: 3.2 },
  wish_expired: { emotion: "sad", icon: "cross", secs: 2 },
  rain_notice: { cue: "rain_soon", interest: 0.4, icon: "rain", all: true, emotion: "curious", motion: "look", secs: 2 },
  rain_started: { cue: "rain_start", interest: 0.6, icon: "rain", all: true, emotion: "surprised", secs: 2 },
  rain_stopped: { cue: "rain_stop", interest: 0.5, icon: "sun", all: true, emotion: "happy", secs: 2 },
  moment_marked: { cue: "moment", interest: 0.8, icon: "star", emotion: "love", secs: 3.2 },
  reflection_started: { icon: "idea", emotion: "curious", motion: "look", secs: 4 },
  reflection_done: { cue: "idea", interest: 0.35, icon: "idea", emotion: "happy", secs: 2.4 },
  tomorrow_written: { icon: "note", emotion: "happy", secs: 2 },
  prompt_change_applied: { cue: "idea", interest: 0.35, icon: "star", emotion: "happy", secs: 2.4 },
  trial_kept: { cue: "idea", interest: 0.35, icon: "star", emotion: "happy", secs: 2.4 },
  trial_renewed: { icon: "idea", secs: 2 },
};
