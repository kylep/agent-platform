import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { Banner } from "@ap/ui/banner";
import { api, apiErrorMessage } from "../api";
import { useTitle } from "../lib/title";
import ReplayPlayer from "../components/village/ReplayPlayer";
import { DaysList } from "../components/village/RecapCard";
import type { Day, Replay } from "../components/village/replay";
import { DEFAULT_VIEWER_SETTINGS, type ViewerSettings } from "./VillageSettings";

// Replay (plan §9): "Today in one minute" for a closed session, plus the past
// days list with each day's recap. `/village/replay` plays the newest closed
// session; `/village/replay/:ref` takes a session id or a day (YYYY-MM-DD).
// Data: GET /api/village/days and GET /api/village/replay/:ref (admin).

export default function VillageReplay() {
  const { ref = "latest" } = useParams<{ ref: string }>();
  const [replay, setReplay] = useState<Replay | null>(null);
  const [days, setDays] = useState<Day[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [settings, setSettings] = useState<ViewerSettings>(DEFAULT_VIEWER_SETTINGS);
  useTitle("Replay", replay?.session.day, "Village");

  useEffect(() => {
    api<{ days: Day[] }>("/api/village/days").then((r) => setDays(r.days)).catch(() => setDays([]));
    api<{ settings: ViewerSettings }>("/api/village/settings")
      .then((r) => setSettings({ ...DEFAULT_VIEWER_SETTINGS, ...r.settings })).catch(() => {});
  }, []);

  useEffect(() => {
    let gone = false;
    setReplay(null);
    setError(null);
    api<Replay>(`/api/village/replay/${encodeURIComponent(ref)}`)
      .then((r) => { if (!gone) setReplay(r); })
      .catch((e) => {
        if (!gone) setError(apiErrorMessage(e, "There is no finished session to replay yet."));
      });
    return () => { gone = true; };
  }, [ref]);

  return (
    <div className="page page-wide">
      <h1>Village replay</h1>
      <p className="mb-3 text-sm text-muted">
        {replay
          ? `${replay.session.day} · ${replay.session.kind} · ${replay.session.length_min} min`
          : "Today in one minute: a finished session, played back."}
      </p>
      {error && <Banner variant="danger">{error}</Banner>}
      <div className="grid gap-4 xl:grid-cols-[16rem_minmax(0,1fr)]">
        <div className="order-2 xl:order-1">
          <DaysList days={days ?? []} loading={days === null} activeId={replay?.session.id} />
        </div>
        <div className="order-1 min-w-0 xl:order-2">
          {replay
            ? <ReplayPlayer key={replay.session.id} replay={replay} autoPlay
                            loop={settings.looping} moments={settings.character_moments} />
            : !error && <p className="text-sm text-muted">Loading the replay…</p>}
        </div>
      </div>
    </div>
  );
}
