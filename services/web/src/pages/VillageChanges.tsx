import { useCallback, useEffect, useState } from "react";
import { Banner } from "@ap/ui/banner";
import { api, apiErrorMessage } from "../api";
import { useTitle } from "../lib/title";
import ChangesPanel, { TrialTags, type VChange, type VTrial } from "../components/village/ChangesPanel";

// Changes (plan §9, admin): Kyle's undo list as a full page. Each entry has
// its clip, the "how I play" section diff, its state and Undo (§6.2).
// Data: GET /api/village/changes and /api/village/trials.

export default function VillageChanges() {
  useTitle("Changes", "Village");
  const [changes, setChanges] = useState<VChange[] | null>(null);
  const [trials, setTrials] = useState<VTrial[]>([]);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await api<{ changes: VChange[] }>("/api/village/changes?limit=100");
      setChanges(r.changes);
      setError(null);
    } catch (e) {
      setChanges([]);
      setError(apiErrorMessage(e, "Could not load the changes."));
    }
    api<{ trials: VTrial[] }>("/api/village/trials").then((r) => setTrials(r.trials)).catch(() => {});
  }, []);

  useEffect(() => { void load(); }, [load]);

  const undo = async (id: string) => {
    try { await api(`/api/village/changes/${encodeURIComponent(id)}/undo`, { method: "POST" }); }
    catch (e) { setError(apiErrorMessage(e, "Could not undo that change.")); }
    await load();
  };

  return (
    <div className="page">
      <h1>Village changes</h1>
      <p className="mb-3 text-sm text-muted">
        How each character changed the way they play, newest first. A clip is one moment, not proof.
      </p>
      {error && <Banner variant="danger">{error}</Banner>}
      {trials.length > 0 && <div className="mb-3"><TrialTags trials={trials} /></div>}
      <ChangesPanel changes={changes ?? []} loading={changes === null} onUndo={undo} />
    </div>
  );
}
