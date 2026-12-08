import { Link } from "react-router-dom";
import { Chip, chipStatusVariant } from "@ap/ui/chip";
import { Button } from "@ap/ui/button";
import { displayName, type Day, type Recap } from "./replay";

// The day recap (plan §9: Today so far, Since last time, highlights) and the
// past-days list. Built by village/recap.py from public rows only; all text is
// rendered as React text nodes.

function List({ title, items }: { title: string; items: { key: string; text: string }[] }) {
  if (items.length === 0) return null;
  return (
    <div>
      <h3 className="m-0 mb-1 text-xs font-semibold uppercase tracking-wide text-subtle">{title}</h3>
      <ul className="m-0 flex list-none flex-col gap-1 p-0 text-sm">
        {items.map((i, n) => <li key={`${n}-${i.key}`}>{i.text}</li>)}
      </ul>
    </div>
  );
}

const CHANGE_WORDS: Record<string, string> = {
  applied: "changed how they play", lapsed: "let a trial lapse", reverted: "went back",
  undone: "had a change undone", trial_kept: "kept a trial", trial_renewed: "renewed a trial",
};

export default function RecapCard({ recap, onSeek }: {
  recap: Recap; onSeek?: (tick: number) => void;
}) {
  const h = recap.highlights;
  return (
    <section aria-label="Recap" className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-3">
      <p className="m-0 text-base font-semibold">{recap.headline}</p>
      {recap.today.length > 0 &&
        <div>
          <h3 className="m-0 mb-1 text-xs font-semibold uppercase tracking-wide text-subtle">Today so far</h3>
          <ol className="m-0 flex list-none flex-col gap-1 p-0">
            {recap.today.map((t, n) => <li key={`${n}-${t.seq}`}>
              {onSeek
                ? <Button variant="link" className="text-left" onClick={() => onSeek(t.tick)}>
                    <span aria-hidden="true">★ </span>{t.caption}
                  </Button>
                : <span className="text-sm"><span aria-hidden="true">★ </span>{t.caption}</span>}
            </li>)}
          </ol>
        </div>}
      <List title="Since last time" items={recap.since_last_time.items.map((i) => ({
        key: `${i.kind}-${i.object}`,
        text: i.before && i.after && (i.before.x !== i.after.x || i.before.y !== i.after.y)
          ? `${i.sentence} (from ${i.before.x},${i.before.y} to ${i.after.x},${i.after.y})`
          : i.sentence }))} />
      {!recap.quiet && recap.since_last_time.empty &&
        <p className="m-0 text-sm text-muted">{recap.since_last_time.empty}</p>}
      <List title="Built" items={h.built.map((b) => ({ key: `b${b.tick}${b.object}`,
        text: `${displayName(b.actor)} built ${b.what}` }))} />
      <List title="Wishes granted" items={h.wishes.map((w) => ({ key: `w${w.tick}`, text: w.text }))} />
      <List title="Visits" items={h.visits.map((v) => ({ key: `v${v.tick}`, text: v.text }))} />
      <List title="Invitations" items={h.invitations.map((v) => ({ key: `i${v.tick}${v.actor}`,
        text: v.text }))} />
      <List title="Shared moments" items={h.moments.map((m) => ({ key: `m${m.tick}${m.agent}`,
        text: `${displayName(m.agent)}: “${m.sentence}”` }))} />
      <List title="How they play" items={h.prompt_changes.map((c) => ({ key: `c${c.tick}${c.agent}`,
        text: `${displayName(c.agent)} ${CHANGE_WORDS[c.state] ?? c.state}${c.kind === "trial" && c.state === "applied" ? " (a trial)" : ""}` }))} />
    </section>
  );
}

/** Past sessions, newest first; rest and skipped days say why. */
export function DaysList({ days, activeId, loading }: {
  days: Day[]; activeId?: string | null; loading?: boolean;
}) {
  return (
    <nav aria-label="Past days" className="rounded-lg border border-border bg-surface p-3">
      <h2 className="m-0 mb-2 text-sm font-semibold">Past days</h2>
      {loading
        ? <p className="m-0 text-sm text-muted">Loading…</p>
        : days.length === 0
          ? <p className="m-0 text-sm text-muted">No finished sessions yet.</p>
          : <ul className="m-0 flex list-none flex-col gap-2 p-0">
              {days.map(({ session: s, recap }) => {
                const active = s.id === activeId;
                const body = <>
                  <span className="flex flex-wrap items-center gap-2">
                    <strong className="text-sm">{s.day}</strong>
                    {s.kind === "test" && <Chip>test</Chip>}
                    {s.state !== "closed" && <Chip variant={chipStatusVariant(s.state)}>{s.state}</Chip>}
                  </span>
                  <span className="block text-sm text-muted">
                    {recap ? recap.headline : s.end_reason || "No session that day."}
                  </span>
                </>;
                return <li key={s.id}>
                  {s.state === "closed"
                    ? <Link to={`/village/replay/${encodeURIComponent(s.id)}`}
                            aria-current={active ? "page" : undefined}
                            className={`block rounded border p-2 no-underline ${active
                              ? "border-accent bg-raised" : "border-transparent hover:border-border"}`}>
                        {body}
                      </Link>
                    : <div className="p-2">{body}</div>}
                </li>;
              })}
            </ul>}
    </nav>
  );
}
