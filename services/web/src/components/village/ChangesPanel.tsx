import { useState } from "react";
import { Banner } from "@ap/ui/banner";
import { Button } from "@ap/ui/button";
import { Chip, StatusChip } from "@ap/ui/chip";
import { ConfirmDialog } from "@ap/ui/dialog";

// Kyle's undo list (plan §6.2, §9 Changes): newest first, each entry with its
// clip ("one moment, not proof") or "written away from play", the section diff,
// its state and Undo. Changes that touch the persona's purpose-line words are
// flagged loudly; lapsed and superseded entries fold under one line. Data:
// GET /api/village/changes (admin). All text is rendered as React text nodes.

export type ClipEvent = { seq: number; tick: number; kind: string; actor: string | null;
  public_text: string | null };
export type VChange = {
  id: string; agent: string; session_id: string; kind: "permanent" | "trial"; state: string;
  note: string | null; section_before: string; section_after: string;
  agent_version: number | null; in_force: boolean; created_at: string | null;
  applied_at: string | null; core_words: string[]; later_undoable: number;
  clip: { label: string; sentence: string; tick: number; events: ClipEvent[] } | null;
  clip_label: string;
};
export type VTrial = { agent: string; change_id: string; has_clip: boolean; tag: string };

const UNDOABLE = new Set(["pending", "applied", "kept", "renewed"]);
const FOLDED = new Set(["lapsed", "superseded"]);
const name = (agent: string) => agent.charAt(0).toUpperCase() + agent.slice(1);

function Section({ label, text }: { label: string; text: string }) {
  return (
    <div className="min-w-0">
      <div className="mb-1 text-xs font-semibold text-subtle">{label}</div>
      <pre className="m-0 max-h-48 overflow-auto whitespace-pre-wrap rounded border border-border
                      bg-canvas p-2 text-xs text-default">{text || "(empty)"}</pre>
    </div>
  );
}

function Entry({ change, onAsk }: { change: VChange; onAsk: (c: VChange) => void }) {
  return (
    <li className="rounded-lg border border-border bg-surface p-3" data-change={change.id}>
      <div className="mb-2 flex flex-wrap items-center gap-2 text-sm">
        <strong>{name(change.agent)}</strong>
        <Chip variant={change.kind === "trial" ? "warn" : "neutral"}>{change.kind}</Chip>
        <StatusChip status={change.state} />
        {change.in_force && <Chip variant="ok">in force</Chip>}
        {change.note && <span className="text-muted">{change.note}</span>}
        <span className="grow" />
        {UNDOABLE.has(change.state) &&
          <Button size="sm" variant="danger" onClick={() => onAsk(change)}>
            {change.state === "pending" ? "Cancel" : "Undo"}
          </Button>}
      </div>
      {change.core_words.length > 0 &&
        <Banner variant="danger">
          Touches core purpose: {change.core_words.join(", ")}
        </Banner>}
      <div className="mt-2 grid gap-2 md:grid-cols-2">
        <Section label="Before" text={change.section_before} />
        <Section label="After" text={change.section_after} />
      </div>
      <div className="mt-2 text-sm">
        {change.clip
          ? <figure className="m-0">
              <figcaption className="text-muted">
                Clip ({change.clip_label}): “{change.clip.sentence}”
              </figcaption>
              {change.clip.events.length > 0 &&
                <ul className="m-0 mt-1 list-none p-0 text-xs text-subtle">
                  {change.clip.events.filter((e) => e.public_text).map((e) =>
                    <li key={e.seq}>{e.actor ? `${e.actor}: ` : ""}{e.public_text}</li>)}
                </ul>}
            </figure>
          : <span className="text-subtle">{change.clip_label}</span>}
      </div>
    </li>
  );
}

export default function ChangesPanel({ changes, onUndo, loading }: {
  changes: VChange[]; onUndo: (id: string) => Promise<void>; loading?: boolean;
}) {
  const [asking, setAsking] = useState<VChange | null>(null);
  const [busy, setBusy] = useState(false);
  const [showFolded, setShowFolded] = useState(false);
  const shown = changes.filter((c) => !FOLDED.has(c.state));
  const folded = changes.filter((c) => FOLDED.has(c.state));

  const confirm = async () => {
    if (!asking) return;
    setBusy(true);
    try { await onUndo(asking.id); } finally { setBusy(false); setAsking(null); }
  };

  return (
    <section aria-label="Changes" className="rounded-lg border border-border bg-surface p-3">
      <h2 className="mb-2 text-sm font-semibold">Changes</h2>
      {loading
        ? <p className="text-sm text-muted">Loading…</p>
        : changes.length === 0
          ? <p className="text-sm text-muted">No one has changed how they play yet.</p>
          : <ul className="m-0 flex list-none flex-col gap-2 p-0">
              {shown.map((c) => <Entry key={c.id} change={c} onAsk={setAsking} />)}
            </ul>}
      {folded.length > 0 &&
        <div className="mt-2">
          <Button variant="link" aria-expanded={showFolded}
                  onClick={() => setShowFolded((v) => !v)}>
            {folded.length} lapsed or replaced {folded.length === 1 ? "change" : "changes"}
          </Button>
          {showFolded &&
            <ul className="m-0 mt-2 flex list-none flex-col gap-2 p-0">
              {folded.map((c) => <Entry key={c.id} change={c} onAsk={setAsking} />)}
            </ul>}
        </div>}
      <ConfirmDialog
        open={asking !== null}
        title={asking?.state === "pending" ? "Cancel this change?" : "Undo this change?"}
        confirmLabel={busy ? "Working…" : asking?.state === "pending" ? "Cancel change" : "Undo"}
        onConfirm={() => void confirm()}
        onCancel={() => setAsking(null)}
      >
        {asking && <>
          {asking.state === "pending"
            ? `${name(asking.agent)}'s pending change will not apply at close.`
            : `${name(asking.agent)}'s "how I play" section goes back to what it was before this change.`}
          {asking.later_undoable > 0 &&
            ` ${asking.later_undoable} later section ${asking.later_undoable === 1 ? "edit is" : "edits are"} dropped too.`}
        </>}
      </ConfirmDialog>
    </section>
  );
}

// "Olu is trying slower walks": one tag per trial in force (Live page).
export function TrialTags({ trials }: { trials: VTrial[] }) {
  if (trials.length === 0) return null;
  return (
    <ul aria-label="Trials" className="m-0 flex list-none flex-wrap gap-2 p-0">
      {trials.map((t) => <li key={t.change_id}><Chip variant="warn">{t.tag}</Chip></li>)}
    </ul>
  );
}
