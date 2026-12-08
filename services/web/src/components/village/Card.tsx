import { Link } from "react-router-dom";
import { Button } from "@ap/ui/button";
import { Chip } from "@ap/ui/chip";
import { faceOf, stepText, type VCharacter } from "./MapCanvas";
import { CHARACTER_SERIES } from "./MiniRender";

// "What am I watching?" (plan §9): the intro sentence plus one real plan per
// character in its own public words (the latest goals line or speech), or,
// failing that, what it is visibly doing. Closable, and the page reopens it.
// Below it on the page, the cast: one row per character saying what it is
// doing now, what is next, and what is in its way.
// All text is rendered as React text nodes.

export type CardProps = {
  characters: VCharacter[];
  /** a public line per character id: its goals line or latest speech */
  plans: Record<string, string>;
  onFollow: (id: string) => void;
  onWatchAll: () => void;
  onClose: () => void;
};

export const glossaryHref = (term: string) => `/village/glossary#${term.replace(/[^a-z]+/gi, "-").toLowerCase()}`;

const names = (cs: VCharacter[]) => {
  const n = cs.map((c) => c.name || c.id);
  return n.length <= 1 ? n.join("") : `${n.slice(0, -1).join(", ")} and ${n[n.length - 1]}`;
};

export function visibleLine(c: VCharacter): string {
  if (c.blocked_reason) return `is stuck: ${c.blocked_reason}.`;
  if (c.thinking) return "is thinking about what to do next.";
  if (c.now) return `is ${c.now.replace(/^(is )/, "")}.`;
  const next = c.steps?.[0];
  return next ? `is about to ${stepText(next)}.` : "is standing still for now.";
}

export default function Card({ characters, plans, onFollow, onWatchAll, onClose }: CardProps) {
  return (
    <section aria-labelledby="village-card-title" className="village-card">
      <div className="flex items-start gap-2">
        <h2 id="village-card-title" className="m-0 grow text-base font-semibold">What am I watching?</h2>
        <Button size="sm" variant="secondary" onClick={onClose} aria-label="Close the intro">Close</Button>
      </div>
      <p className="mt-2 mb-3 text-sm">
        {characters.length === 0
          ? "A small village where AI characters will live and build. Nobody has arrived yet."
          : <>{characters.length === 1 ? "One AI " : `${characters.length} AI `}
            <Link to={glossaryHref("character")}>{characters.length === 1 ? "character" : "characters"}</Link>
            {", "}{names(characters)}, share a small village. Each picks its own{" "}
            <Link to={glossaryHref("project")}>projects</Link>, gathers wood, reeds and stone, and builds
            them piece by piece. The camera follows whoever is building; a speech bubble means someone
            is talking.</>}
      </p>
      {characters.length > 0 && (
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {characters.map((c) => (
            <li key={c.id} className="village-card-row">
              <span aria-hidden className="village-face" style={{ background: seriesVar(characters, c.id) }}>{faceOf(c)}</span>
              <span className="min-w-0">
                <strong>{c.name || c.id}</strong>{" "}
                {plans[c.id] ? <>plans: <q>{plans[c.id]}</q></> : visibleLine(c)}
              </span>
              <Button size="sm" variant="secondary" onClick={() => onFollow(c.id)}>Follow {c.name || c.id}</Button>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        <Button size="sm" onClick={onWatchAll}>Watch everyone</Button>
      </div>
    </section>
  );
}

export function seriesVar(characters: { id: string }[], id: string): string {
  const i = Math.max(0, characters.findIndex((c) => c.id === id));
  return `var(${CHARACTER_SERIES[i % CHARACTER_SERIES.length]})`;
}

/** The cast: who is doing what, what is next, and what is in the way. */
export function Cast({ characters, plans, followed, onFollow }: {
  characters: VCharacter[]; plans: Record<string, string>; followed: string | null;
  onFollow: (id: string) => void;
}) {
  if (characters.length === 0) return null;
  return (
    <ul aria-label="Characters" className="village-cast">
      {characters.map((c) => (
        <li key={c.id} className="village-cast-item" data-followed={c.id === followed || undefined}>
          <div className="flex items-center gap-2">
            <span aria-hidden className="village-face" style={{ background: seriesVar(characters, c.id) }}>{faceOf(c)}</span>
            <strong className="grow">{c.name || c.id}</strong>
            {c.blocked_reason ? <Chip variant="danger">blocked</Chip>
              : c.thinking ? <Chip variant="accent">thinking</Chip>
              : c.steps?.length ? <Chip variant="ok">working</Chip> : <Chip>idle</Chip>}
          </div>
          <p className="village-cast-now">
            {c.blocked_reason ? <span className="text-danger">Stuck: {c.blocked_reason}</span>
              : c.now || (c.thinking ? "Thinking about what to do next…" : "Standing still.")}
          </p>
          {plans[c.id] && <p className="village-cast-plan">“{plans[c.id]}”</p>}
          {c.steps && c.steps.length > 0 && (
            <ol className="village-cast-steps" aria-label={`${c.name || c.id}'s next steps`}>
              {c.steps.slice(0, 3).map((s, i) => <li key={i}>{stepText(s)}</li>)}
            </ol>
          )}
          <Button size="sm" variant="link" onClick={() => onFollow(c.id)}
                  aria-label={`Follow ${c.name || c.id}`}>
            {c.id === followed ? "Following" : "Follow"}
          </Button>
        </li>
      ))}
    </ul>
  );
}
