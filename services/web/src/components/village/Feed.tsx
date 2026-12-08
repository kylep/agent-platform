import { Button } from "@ap/ui/button";
import { Chip } from "@ap/ui/chip";

// The side feed (plan §9): finished work, failures, changed plans, habits,
// speech, weather, and prompt-change notes (shown one minute after the change
// applies), as a story rather than a log. Step-by-step noise (walking, picking
// up, the planner's status) stays on the map; runs of the same thing by the
// same character fold into one line ("Kai fitted 3 pieces into the bench").
// All text is rendered as React text nodes.

export type FeedEvent = { seq: number; kind: string; actor: string | null;
  public_text: string | null; at?: string | null; subjects?: string[];
  data?: Record<string, unknown>; superseded?: boolean };

type Category = { label: string; tone: "ok" | "warn" | "danger" | "accent" | "neutral" };

const C = {
  built: { label: "built", tone: "ok" },
  first: { label: "first use", tone: "ok" },
  trouble: { label: "trouble", tone: "danger" },
  plan: { label: "plan", tone: "accent" },
  habit: { label: "habit", tone: "neutral" },
  said: { label: "said", tone: "neutral" },
  weather: { label: "weather", tone: "warn" },
  social: { label: "together", tone: "accent" },
  mind: { label: "prompt", tone: "warn" },
  session: { label: "session", tone: "neutral" },
} satisfies Record<string, Category>;

const KINDS: Record<string, Category> = {
  piece_placed: C.built, object_first_ready: C.built, project_started: C.plan,
  object_moved: C.built, object_dismantled: C.built, object_repaired: C.built,
  rack_done: C.built, garden_ripe: C.built, tool_repaired: C.built,
  object_first_use: C.first, shared_meal: C.first, wish_granted: C.first, guess_resolved: C.first,
  step_failed: C.trouble, step_blocked: C.trouble, tool_broken: C.trouble,
  project_cancelled: C.trouble, plan_dropped: C.plan, wish_expired: C.trouble,
  goals_set: C.plan, queue_edited: C.plan, tomorrow_written: C.plan, wish_created: C.plan,
  habit_started: C.habit, habits_edited: C.habit, resident_created: C.habit,
  say: C.said, tell: C.said, invite: C.social, invite_answered: C.social, chatter: C.said,
  visit_started: C.social, keepsake_added: C.social, pull_set: C.social, moment_marked: C.social,
  consent_given: C.social, guess_made: C.social,
  rain_notice: C.weather, rain_started: C.weather, rain_stopped: C.weather,
  stones_washed_ashore: C.weather,
  prompt_change_applied: C.mind, prompt_change_undone: C.mind, prompt_change_lapsed: C.mind,
  trial_kept: C.mind, trial_renewed: C.mind,
  session_opened: C.session, session_closing: C.session, session_closed: C.session,
  character_joined: C.session, no_big_jobs: C.session, walk_to_square: C.session,
};

/** Whether the feed shows this kind at all (the page keeps only these). */
export const isFeedKind = (kind: string) => kind in KINDS;
/** Spoken kinds: the page buffers them apart so speech can't push the story out. */
export const SPEECH_KINDS = new Set(["say", "tell", "chatter"]);

/** A prompt change appears in the feed only a minute after it applies. */
export const PROMPT_NOTE_DELAY_MS = 60_000;

export type FeedItem = FeedEvent & { count: number; category: Category };

export function feedItems(events: FeedEvent[], nowMs: number, opts: { chatter?: boolean } = {}): FeedItem[] {
  const out: FeedItem[] = [];
  for (const e of events) {      // newest first
    const category = KINDS[e.kind];
    if (!category || e.superseded) continue;
    if (e.kind === "chatter" && opts.chatter === false) continue;
    if (e.kind === "prompt_change_applied" && e.at && nowMs - Date.parse(e.at) < PROMPT_NOTE_DELAY_MS) continue;
    const prev = out[out.length - 1];
    const obj = e.data?.object;
    if (prev && e.kind === "piece_placed" && prev.kind === "piece_placed" && prev.actor === e.actor
        && typeof obj === "string" && typeof prev.data?.object === "string" && prev.data.object === obj) {
      prev.count += 1;
      continue;
    }
    out.push({ ...e, count: 1, category });
  }
  return out;
}

export function ago(at: string | null | undefined, nowMs: number): string {
  if (!at) return "";
  const s = Math.max(0, Math.round((nowMs - Date.parse(at)) / 1000));
  if (s < 10) return "just now";
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  return `${Math.round(s / 3600)}h ago`;
}

function line(it: FeedItem, objects: Record<string, string>): string {
  const text = it.public_text || it.kind.replace(/_/g, " ");
  if (it.count > 1 && it.kind === "piece_placed") {
    const what = objects[String(it.data?.object)] || "the same build";
    return `fitted ${it.count} pieces into ${what}`;
  }
  return text;
}

export type FeedProps = {
  events: FeedEvent[]; nowMs: number; names: Record<string, string>;
  faces: Record<string, string>; chatter?: boolean;
  /** object id → its public name, for folded runs of pieces */
  objects?: Record<string, string>;
  onFocus?: (actor: string) => void; max?: number;
};

export default function Feed({ events, nowMs, names, faces, chatter = true, objects = {}, onFocus,
  max = 40 }: FeedProps) {
  const items = feedItems(events, nowMs, { chatter }).slice(0, max);
  return (
    <section aria-label="Feed" className="village-feed">
      <h2 className="m-0 mb-2 text-sm font-semibold">What happened</h2>
      {items.length === 0
        ? <p className="text-sm text-muted">Nothing yet. Finished work, trouble, plans and speech show up here.</p>
        : <ol className="village-feed-list">
            {items.map((it) => {
              const who = it.actor ? names[it.actor] ?? it.actor : null;
              const text = line(it, objects);
              const startsWithName = Boolean(who && text.startsWith(who));
              const spoken = it.kind === "say" || it.kind === "tell" || it.kind === "chatter";
              const rest = startsWithName ? text.slice(who!.length)
                : spoken ? `${who ? ": " : ""}“${text}”`
                : it.kind === "goals_set" ? `${who ? " plans: " : ""}${text}`
                : `${who ? " " : ""}${text}`;
              return (
                <li key={it.seq} className="village-feed-item" data-kind={it.kind}>
                  <span aria-hidden className="village-feed-face">{it.actor ? faces[it.actor] ?? "·" : "·"}</span>
                  <div className="min-w-0 grow">
                    <div className="flex items-center gap-2">
                      <Chip variant={it.category.tone}>{it.category.label}</Chip>
                      <span className="text-xs text-subtle">{ago(it.at, nowMs)}</span>
                    </div>
                    <p className={spoken ? "village-feed-text village-feed-speech" : "village-feed-text"}>
                      {who && onFocus && it.actor
                        ? <Button size="bare" variant="link" onClick={() => onFocus(it.actor!)}>{who}</Button>
                        : who && <strong>{who}</strong>}
                      {rest}
                    </p>
                  </div>
                </li>
              );
            })}
          </ol>}
    </section>
  );
}
