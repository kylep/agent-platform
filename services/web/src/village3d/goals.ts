// What each villager is after, gathered from the same data the scene plays:
// the day's shared goal, their own goal in their own words, and the build
// they are working on, piece by piece.
import type { RawEvent, RawFrame, RawState } from "./sim";

export interface Goal {
  id: string;
  name: string;
  /** Their own words if they said some, else the day's shared goal. */
  aim: string | null;
  /** What they are doing right now. */
  now: string | null;
  build: { name: string; shared: boolean; pieces: { material: string; filled: boolean }[]; done: boolean } | null;
  built: number;
}

type RawObject = NonNullable<RawFrame["objects"]>[number] & { owner?: string | null };
interface Build { id: string; name: string; owner: string | null; shared: boolean; ready: boolean; slots: { material: string; filled: boolean }[]; seen: number }

const BUSY = new Set(["", "asleep", "rest", "resting"]);

export class GoalBook {
  private builds = new Map<string, Build>();
  private aims = new Map<string, string>();
  private doing = new Map<string, { name: string; now: string | null }>();
  private finished = new Map<string, Set<string>>();
  private day: string | null = null;

  clear() { this.builds.clear(); this.aims.clear(); this.doing.clear(); this.finished.clear(); this.day = null; }

  state(s: RawState) {
    const w = s.snapshot?.state;
    if (w) this.frame({ tick: s.snapshot?.tick ?? 0, characters: w.characters, residents: w.residents, objects: w.objects });
  }

  frame(f: Pick<RawFrame, "tick" | "characters" | "residents" | "objects">) {
    for (const a of [...(f.characters ?? []), ...(f.residents ?? [])]) {
      const old = this.doing.get(a.id);
      this.doing.set(a.id, { name: a.name ?? old?.name ?? a.id.charAt(0).toUpperCase() + a.id.slice(1), now: a.now ?? old?.now ?? null });
    }
    for (const o of (f.objects ?? []) as RawObject[]) {
      const slots = (o.slots ?? []).map((s) => ({ material: s.m ?? "wood", filled: !!s.filled }));
      const old = this.builds.get(o.id);
      // A snapshot can be older than a piece we have already seen go in.
      if (old && old.slots.length === slots.length && !o.ready) slots.forEach((s, i) => { s.filled ||= old.slots[i].filled; });
      this.builds.set(o.id, { id: o.id, name: o.name ?? "Something new", owner: o.owner ?? null, shared: !!o.centrepiece,
        ready: !!o.ready || !!old?.ready, slots, seen: old?.seen ?? f.tick });
    }
  }

  event(e: RawEvent) {
    const d = e.data ?? {};
    if (e.kind === "act_started") this.day = e.public_text ?? null;
    else if (e.kind === "goals_set" && e.actor && e.public_text) {
      const own = `${e.actor.charAt(0).toUpperCase()}${e.actor.slice(1)}: `;
      this.aims.set(e.actor, e.public_text.startsWith(own) ? e.public_text.slice(own.length) : e.public_text);
    } else if (e.kind === "piece_placed") {
      const b = this.builds.get(String(d.object)), i = Number(d.slot);
      if (b?.slots[i]) { b.slots[i].filled = true; b.seen = e.tick; }
    } else if (e.kind === "project_started" && typeof d.object === "string" && !this.builds.has(d.object)) {
      const text = e.public_text ?? "", at = text.search(/\b(an?|the) /i);
      const name = at >= 0 ? text.slice(at) : "Something new";
      this.builds.set(d.object, { id: d.object, name: name.charAt(0).toUpperCase() + name.slice(1), owner: e.actor ?? null, shared: !e.actor, ready: false, seen: e.tick,
        slots: (Array.isArray(d.slots) ? d.slots : []).map((m) => ({ material: String(m), filled: false })) });
    } else if (e.kind === "object_first_ready") {
      const id = String(d.object ?? e.subjects?.[0]), b = this.builds.get(id), who = String(d.owner ?? b?.owner ?? e.actor ?? "");
      if (b) { b.ready = true; b.seen = e.tick; for (const s of b.slots) s.filled = true; }
      if (who) this.finished.set(who, (this.finished.get(who) ?? new Set()).add(id));
    }
  }

  of(id: string): Goal {
    const all = [...this.builds.values()], mine = all.filter((b) => b.owner === id).sort((a, b) => b.seen - a.seen);
    const b = mine.find((x) => !x.ready && x.slots.length) ?? all.find((x) => x.shared && !x.ready)
      ?? mine.find((x) => this.finished.get(id)?.has(x.id)) ?? null;
    const a = this.doing.get(id), now = a?.now && !BUSY.has(a.now) ? a.now.replace(/ (An?|The) /g, (m) => m.toLowerCase()) : null;
    return {
      id, name: a?.name ?? id, aim: this.aims.get(id) ?? this.day, now,
      build: b ? { name: b.name, shared: b.shared, pieces: b.slots, done: b.ready } : null,
      built: this.finished.get(id)?.size ?? 0,
    };
  }
}
