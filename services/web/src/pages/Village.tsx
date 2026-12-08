import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { api, apiErrorMessage } from "../api";
import { Banner } from "@ap/ui/banner";
import { Button } from "@ap/ui/button";
import { Chip, chipStatusVariant } from "@ap/ui/chip";
import { useTitle } from "../lib/title";
import MapCanvas, { faceOf, type VCharacter, type VObject, type VSource } from "../components/village/MapCanvas";
import ChangesPanel, { TrialTags, type VChange, type VTrial } from "../components/village/ChangesPanel";
import Card, { Cast } from "../components/village/Card";
import Feed, { type FeedEvent } from "../components/village/Feed";
import MiniRender from "../components/village/MiniRender";
import SinceLastTime, { type Strip } from "../components/village/SinceLastTime";
import { VillageSound } from "../components/village/Sound";
import {
  cameraAttr, cameraOnEvent, cameraTick, followCharacter, initialCamera, lookAt,
  projectsTouched, wholeVillage, type CameraState, type CamProject, type CamWorld,
} from "../components/village/Camera";
import { DEFAULT_VIEWER_SETTINGS, type ViewerSettings } from "./VillageSettings";

// The Live page (plan §9). The camera follows the action (Camera.ts), the
// cast says who is doing what and why, speech shows as bubbles, and the feed
// reads like a story. Data: GET /api/village/state (snapshot + static
// terrain), the recent events, then the SSE stream. All text is rendered as
// React text nodes; nothing private is ever in these payloads (§10).

type Session = { id: string; day: string; kind: string; state: string; length_min: number;
  started_at: string | null; end_reason: string | null };
type Snap = { map?: { w?: number; h?: number };
  characters?: VCharacter[] | Record<string, VCharacter>; residents?: VCharacter[];
  objects?: VObject[]; sources?: VSource[]; projects?: CamProject[];
  places?: Record<string, number[]>; weather?: { raining?: boolean } };
type State = { session: Session | null; last_seq: number; terrain?: string[];
  snapshot: { tick: number; state: Snap } | null };
type Admin = { runs: { id: string; persona: string; role: string; state: string; attempt: number }[];
  personas: Record<string, { think_ms_p50: number | null; cycles: number; last_wait: string | null }> };
type Frame = { characters: { id: string; x: number; y: number; now?: string }[] };

const EVENTS_MAX = 300;
const SPEECH_MS = 8_000;
const TICK_MS = 250;
const REFRESH_MS = 10_000;
const REFRESH_KINDS = new Set(["project_started", "object_first_ready", "project_cancelled",
  "object_moved", "object_dismantled", "step_blocked", "step_unblocked", "goals_set",
  "queue_edited", "resident_created", "character_joined"]);

const asList = (c: VCharacter[] | Record<string, VCharacter> | undefined): VCharacter[] =>
  Array.isArray(c) ? c : Object.entries(c ?? {}).map(([id, v]) => ({ ...v, id }));
const evTime = (e: FeedEvent) => (e.at ? Date.parse(e.at) : Date.now());

export default function Village() {
  useTitle("Village");
  const [session, setSession] = useState<Session | null>(null);
  const [snap, setSnap] = useState<Snap>({});
  const [terrain, setTerrain] = useState<string[] | undefined>();
  const [chars, setChars] = useState<VCharacter[]>([]);
  const [events, setEvents] = useState<FeedEvent[]>([]);
  const [admin, setAdmin] = useState<Admin | null>(null);
  const [changes, setChanges] = useState<VChange[] | null>(null);
  const [trials, setTrials] = useState<VTrial[]>([]);
  const [settings, setSettings] = useState<ViewerSettings>(DEFAULT_VIEWER_SETTINGS);
  const [since, setSince] = useState<Strip | null>(null);
  const [sinceHidden, setSinceHidden] = useState(false);
  const [cardOpen, setCardOpen] = useState<boolean | null>(null);
  const [cam, setCam] = useState<CameraState | null>(null);
  const [speech, setSpeech] = useState<Record<string, { text: string; until: number }>>({});
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [error, setError] = useState<string | null>(null);
  const [live, setLive] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const cursor = useRef(0);
  const activity = useRef(new Map<string, number>());
  const sound = useRef(new VillageSound(DEFAULT_VIEWER_SETTINGS));

  const world: CamWorld = useMemo(() => ({
    w: snap.map?.w ?? 64, h: snap.map?.h ?? 40, characters: chars,
    objects: snap.objects ?? [], projects: snap.projects ?? [],
  }), [snap, chars]);
  const worldRef = useRef(world);
  worldRef.current = world;

  const loadState = useCallback(async () => {
    const st = await api<State>("/api/village/state");
    setSession(st.session);
    if (st.terrain) setTerrain(st.terrain);
    const s = st.snapshot?.state ?? {};
    setSnap(s);
    setChars(asList(s.characters));
    return st;
  }, []);

  const noteEvent = useCallback((ev: FeedEvent, at: number, w: CamWorld) => {
    for (const p of projectsTouched(ev, w)) activity.current.set(p, Math.max(activity.current.get(p) ?? 0, at));
  }, []);

  const loadSide = useCallback(() => {
    api<Admin>("/api/village/admin").then(setAdmin).catch(() => {});
    api<{ changes: VChange[] }>("/api/village/changes").then((r) => setChanges(r.changes))
      .catch(() => setChanges([]));
    api<{ trials: VTrial[] }>("/api/village/trials").then((r) => setTrials(r.trials)).catch(() => {});
  }, []);

  // First load: state, then the recent backlog of events, then the stream.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const st = await loadState();
        cursor.current = st.last_seq;
        const from = Math.max(0, st.last_seq - 200);
        const r = await api<{ events: FeedEvent[] }>(`/api/village/events?after=${from}&limit=200`)
          .catch(() => ({ events: [] as FeedEvent[] }));
        if (cancelled) return;
        const s = st.snapshot?.state ?? {};
        const w: CamWorld = { w: s.map?.w ?? 64, h: s.map?.h ?? 40, characters: asList(s.characters),
                              objects: s.objects ?? [], projects: s.projects ?? [] };
        for (const ev of r.events) noteEvent(ev, evTime(ev), w);
        setEvents([...r.events].reverse().slice(0, EVENTS_MAX));
        setCam(initialCamera(w, activity.current, Date.now()));
        setError(null);
      } catch (e) { setError(apiErrorMessage(e, "Could not load the village.")); }
      if (!cancelled) setLoaded(true);
    })();
    api<{ settings: ViewerSettings }>("/api/village/settings")
      .then((r) => { const v = { ...DEFAULT_VIEWER_SETTINGS, ...r.settings }; setSettings(v);
                     setCardOpen((cur) => cur ?? v.intro_card); })
      .catch(() => setCardOpen((cur) => cur ?? true));
    // the strip is the last CLOSED session's; before any session has closed there is none
    type RecapOut = { since_last_time?: Strip } | null;
    api<{ current: RecapOut; last_closed: RecapOut }>("/api/village/recap")
      .then((r) => setSince(r.last_closed?.since_last_time ?? null))
      .catch(() => setSince(null));
    loadSide();
    return () => { cancelled = true; };
  }, [loadState, loadSide, noteEvent]);

  useEffect(() => { sound.current.settings = settings; }, [settings]);
  useEffect(() => () => sound.current.close(), []);
  useEffect(() => {
    if (!settings.sound) return;           // a saved "on" still needs one gesture to play
    const unlock = () => sound.current.unlock();
    window.addEventListener("pointerdown", unlock, { once: true });
    return () => window.removeEventListener("pointerdown", unlock);
  }, [settings.sound]);

  const onEvent = useCallback((ev: FeedEvent) => {
    const now = Date.now();
    setEvents((cur) => cur.some((e) => e.seq === ev.seq) ? cur : [ev, ...cur].slice(0, EVENTS_MAX));
    noteEvent(ev, now, worldRef.current);
    setCam((c) => (c ? cameraOnEvent(c, ev, worldRef.current, now) : c));
    if ((ev.kind === "say" || ev.kind === "tell") && ev.actor && ev.public_text) {
      const who = ev.actor, text = ev.public_text;
      setSpeech((s) => ({ ...s, [who]: { text, until: now + SPEECH_MS } }));
    }
    if (ev.kind !== "chatter" || settings.resident_chatter) sound.current.forEvent(ev.kind, ev.public_text);
    if (REFRESH_KINDS.has(ev.kind)) void loadState().catch(() => {});
  }, [noteEvent, loadState, settings.resident_chatter]);
  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;

  useEffect(() => {
    if (!loaded) return;
    let es: EventSource | null = null;
    let retry: number | undefined;
    const open = () => {
      es = new EventSource(`/api/village/stream?after=${cursor.current}`, { withCredentials: true });
      es.onopen = () => setLive(true);
      es.onerror = () => { setLive(false); es?.close(); retry = window.setTimeout(open, 3000); };
      es.addEventListener("session", (m) => setSession(JSON.parse((m as MessageEvent).data)));
      es.addEventListener("event", (m) => {
        const ev = JSON.parse((m as MessageEvent).data) as FeedEvent;
        if (ev.seq <= cursor.current) return;
        cursor.current = ev.seq;
        onEventRef.current(ev);
      });
      es.addEventListener("frame", (m) => {
        const fr = JSON.parse((m as MessageEvent).data) as Frame;
        setChars((cur) => {
          const byId = new Map(fr.characters.map((c) => [c.id, c]));
          const known = cur.map((c) => ({ ...c, ...(byId.get(c.id) ?? {}) }));
          const extra = fr.characters.filter((c) => !cur.some((k) => k.id === c.id));
          return [...known, ...extra];
        });
      });
    };
    open();
    return () => { es?.close(); if (retry) window.clearTimeout(retry); };
  }, [loaded]);

  const running = session?.state === "live" || session?.state === "closing";

  // The director's clock: track the subject, end close-ups, cut away from stalls.
  useEffect(() => {
    const id = window.setInterval(() => {
      const now = Date.now();
      setCam((c) => (c ? cameraTick(c, worldRef.current, activity.current, now) : c));
      setSpeech((s) => {
        const keep = Object.entries(s).filter(([, v]) => v.until > now);
        return keep.length === Object.keys(s).length ? s : Object.fromEntries(keep);
      });
    }, TICK_MS);
    const clock = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => { window.clearInterval(id); window.clearInterval(clock); };
  }, []);

  // Steps and blocked reasons come from the snapshot: keep it fresh while live.
  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => void loadState().catch(() => {}), REFRESH_MS);
    return () => window.clearInterval(id);
  }, [running, loadState]);

  const control = async (path: string) => {
    try { await api(path, { method: "POST" }); await loadState(); loadSide(); }
    catch (e) { setError(apiErrorMessage(e, "That control is not available yet.")); }
  };

  const undo = async (id: string) => {
    try { await api(`/api/village/changes/${encodeURIComponent(id)}/undo`, { method: "POST" }); }
    catch (e) { setError(apiErrorMessage(e, "Could not undo that change.")); }
    loadSide();
  };

  const toggleSound = async () => {
    const next = { ...settings, sound: !settings.sound };
    if (next.sound) { sound.current.settings = next; sound.current.unlock(); sound.current.play("ready"); }
    setSettings(next);
    try { await api("/api/village/settings", { method: "PUT", body: JSON.stringify(next) }); }
    catch { /* the toggle still works for this visit */ }
  };

  const plans = useMemo(() => {
    const goals: Record<string, string> = {}, said: Record<string, string> = {};
    for (const e of events) {                     // newest first
      if (!e.actor || !e.public_text) continue;
      if (e.kind === "goals_set") goals[e.actor] ??= e.public_text;
      else if (e.kind === "say") said[e.actor] ??= e.public_text;
    }
    return { ...said, ...goals };                 // a goals line beats speech
  }, [events]);

  const names = useMemo(() => Object.fromEntries(
    [...chars, ...(snap.residents ?? [])].map((c) => [c.id, c.name || c.id])), [chars, snap.residents]);
  const faces = useMemo(() => Object.fromEntries(
    [...chars, ...(snap.residents ?? [])].map((c) => [c.id, faceOf(c)])), [chars, snap.residents]);
  const speechText = useMemo(() => Object.fromEntries(
    Object.entries(speech).map(([k, v]) => [k, v.text])), [speech]);

  const follow = (id: string) => setCam(followCharacter(worldRef.current, id, Date.now()));
  const followProject = () => setCam(initialCamera(worldRef.current, activity.current, Date.now()));
  const watchAll = () => setCam(wholeVillage(worldRef.current, Date.now()));
  const look = (x: number, y: number) => setCam(lookAt(worldRef.current, x, y, Date.now()));

  const followedProject = cam?.mode === "project" ? world.projects.find((p) => p.id === cam.target) : undefined;
  const followedObj = followedProject ? (snap.objects ?? []).find((o) => o.id === followedProject.object_id) : undefined;
  const followedChar = cam?.mode === "character" ? cam.target
    : cam?.mode === "project" ? followedProject?.owner ?? null : null;
  const progress = followedObj?.size ? ` ${followedObj.filled ?? 0} of ${followedObj.size} pieces in.` : "";

  return (
    <div className="page village-page">
      <div className="village-head">
        <h1 className="m-0">Village</h1>
        {session
          ? <><Chip variant={chipStatusVariant(session.state)}>{session.state}</Chip>
              <span className="text-sm text-muted">{session.day} · {session.kind} · {session.length_min} min</span></>
          : <span className="text-sm text-muted">No session yet.</span>}
        <Chip variant={live ? "ok" : "neutral"}>{live ? "watching live" : "reconnecting"}</Chip>
        {snap.weather?.raining && <Chip variant="warn">raining</Chip>}
        <span className="grow" />
        <nav aria-label="Village pages" className="flex gap-3 text-sm">
          <Link to="/village/glossary">Glossary</Link>
          <Link to="/village/settings">Settings</Link>
        </nav>
      </div>

      {error && <Banner variant="danger">{error}</Banner>}

      <div className="village-toolbar" role="toolbar" aria-label="Camera">
        <Button size="sm" variant={cam?.mode === "project" ? "primary" : "secondary"}
                aria-pressed={cam?.mode === "project"} onClick={followProject}>Follow a project</Button>
        <Button size="sm" variant={cam?.mode === "whole" ? "primary" : "secondary"}
                aria-pressed={cam?.mode === "whole"} onClick={watchAll}>Whole village</Button>
        <span className="grow" />
        <Button size="sm" variant="secondary" aria-pressed={settings.sound} onClick={() => void toggleSound()}>
          {settings.sound ? "Sound on" : "Sound off"}
        </Button>
        {cardOpen === false &&
          <Button size="sm" variant="secondary" onClick={() => setCardOpen(true)}>What am I watching?</Button>}
      </div>

      <div className="village-grid">
        <div className="village-main">
          <div className="village-stage" data-camera={cam ? cameraAttr(cam) : undefined}>
            <MapCanvas map={snap.map} terrain={terrain} characters={chars} residents={snap.residents}
                       objects={snap.objects} sources={snap.sources} places={snap.places}
                       view={cam} zoomOn={cam?.zoomOn ?? null} follow={followedChar}
                       speech={speechText} onPick={(id) => (id ? follow(id) : undefined)} />
            {cam && (
              <p className="village-caption" role="status">
                {cam.caption}{cam.mode === "project" && !cam.caption.includes("stalled") ? progress : ""}
              </p>
            )}
            {cam?.notice && <p className="village-notice" role="status">{cam.notice}</p>}
            <div className="village-minimap">
              <MiniRender label="Minimap: click to look somewhere" map={snap.map} terrain={terrain}
                          objects={snap.objects} characters={chars}
                          viewport={cam && cam.mode !== "whole"
                            ? { x: cam.x, y: cam.y, w: (snap.map?.w ?? 64) / cam.zoom, h: (snap.map?.h ?? 40) / cam.zoom }
                            : null}
                          onPick={look} width={128} height={80} />
            </div>
          </div>
          <Cast characters={chars} plans={plans} followed={followedChar} onFollow={follow} />
          <div className="mt-2"><TrialTags trials={trials} /></div>
        </div>
        <aside className="village-side">
          {cardOpen && (
            <Card characters={chars} plans={plans} onFollow={(id) => { follow(id); setCardOpen(false); }}
                  onWatchAll={() => { watchAll(); setCardOpen(false); }} onClose={() => setCardOpen(false)} />
          )}
          {settings.since_last_time && since !== null && !sinceHidden && (
            <SinceLastTime strip={since} map={snap.map} terrain={terrain} onGo={look}
                           onHide={() => setSinceHidden(true)} />
          )}
          <Feed events={events} nowMs={nowMs} names={names} faces={faces}
                chatter={settings.resident_chatter} onFocus={follow} />
          <section aria-label="Admin" className="village-panel">
            <div className="mb-2 flex items-center gap-2">
              <h2 className="m-0 grow text-sm font-semibold">Runs</h2>
              <Button size="sm" variant="secondary" disabled={running}
                      onClick={() => void control("/api/village/sessions/test")}>Start test</Button>
              <Button size="sm" variant="danger" disabled={!running || !session}
                      onClick={() => session && void control(`/api/village/sessions/${session.id}/stop`)}>Stop</Button>
            </div>
            {!admin || admin.runs.length === 0
              ? <p className="text-sm text-muted">No runs this session.</p>
              : <ul className="m-0 flex list-none flex-col gap-1 p-0 text-sm">
                  {admin.runs.map((r) => <li key={r.id}>
                    {r.persona} {r.role} <Chip variant={chipStatusVariant(r.state)}>{r.state}</Chip>
                    {" "}attempt {r.attempt}
                    {admin.personas[r.persona]?.think_ms_p50 != null &&
                      <span className="text-muted"> · think p50 {admin.personas[r.persona].think_ms_p50} ms</span>}
                  </li>)}
                </ul>}
          </section>
        </aside>
      </div>
      <div className="mt-4">
        <ChangesPanel changes={changes ?? []} loading={changes === null} onUndo={undo} />
      </div>
    </div>
  );
}
