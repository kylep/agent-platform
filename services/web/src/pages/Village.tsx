import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { api, apiErrorMessage } from "../api";
import { Banner } from "@ap/ui/banner";
import { Button } from "@ap/ui/button";
import { Chip, chipStatusVariant } from "@ap/ui/chip";
import { useTitle } from "../lib/title";
import MapCanvas, { faceOf, type VCharacter, type VObject, type VSource } from "../components/village/MapCanvas";
import { TrialTags, type VTrial } from "../components/village/ChangesPanel";
import Card, { Cast } from "../components/village/Card";
import Feed, { isFeedKind, SPEECH_KINDS, type FeedEvent } from "../components/village/Feed";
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
type Frame = { session_id?: string; tick?: number;
  characters: (Partial<VCharacter> & { id: string; x: number; y: number })[];
  residents?: { id: string; x: number; y: number; owner?: string | null }[] };

const STORY_MAX = 300;
const SPEECH_MAX = 100;
const SPEECH_MS = 8_000;
const TICK_MS = 250;
const REFRESH_MS = 10_000;
const REFRESH_DEBOUNCE_MS = 500;
const RETRY_MIN_MS = 3_000;
const RETRY_MAX_MS = 60_000;
const ACTIVITY_MAX = 200;
const REFRESH_KINDS = new Set(["project_started", "object_first_ready", "project_cancelled",
  "object_moved", "object_dismantled", "step_blocked", "step_unblocked", "goals_set",
  "queue_edited", "resident_created", "character_joined"]);

const asList = (c: VCharacter[] | Record<string, VCharacter> | undefined): VCharacter[] =>
  Array.isArray(c) ? c : Object.entries(c ?? {}).map(([id, v]) => ({ ...v, id }));
const evTime = (e: FeedEvent) => (e.at ? Date.parse(e.at) : Date.now());

/** Newest-first, de-duplicated by seq, capped. */
function pushCapped(cur: FeedEvent[], ev: FeedEvent, cap: number): FeedEvent[] {
  if (cur.some((e) => e.seq === ev.seq)) return cur;
  const next = [ev, ...cur];
  if (next.length > 1 && next[1].seq > ev.seq) next.sort((a, b) => b.seq - a.seq);
  return next.slice(0, cap);
}

/** Feed events go to their own bounded buffer: story, speech, or chatter. */
type Buffers = { story: FeedEvent[]; speech: FeedEvent[]; chatter: FeedEvent[] };
function bufferOf(kind: string): keyof Buffers | null {
  if (kind === "chatter") return "chatter";
  if (SPEECH_KINDS.has(kind)) return "speech";
  return isFeedKind(kind) ? "story" : null;
}
const CAPS: Record<keyof Buffers, number> = { story: STORY_MAX, speech: SPEECH_MAX, chatter: SPEECH_MAX };

/** A character's latest public plan: its goals line, else its latest speech. Never rolls off. */
type Plan = { text: string; seq: number; goals: boolean };
function nextPlans(cur: Record<string, Plan>, ev: FeedEvent): Record<string, Plan> {
  if (!ev.actor || !ev.public_text || (ev.kind !== "goals_set" && ev.kind !== "say")) return cur;
  const goals = ev.kind === "goals_set";
  const old = cur[ev.actor];
  if (old && (old.seq > ev.seq || (old.goals && !goals))) return cur;   // goals beat speech
  return { ...cur, [ev.actor]: { text: ev.public_text, seq: ev.seq, goals } };
}

/** Activity only for projects still being built, and never more than ACTIVITY_MAX. */
function pruneActivity(act: Map<string, number>, w: CamWorld) {
  const open = new Set(w.projects.filter((p) => !p.state || p.state === "building").map((p) => p.id));
  if (w.projects.length) for (const id of [...act.keys()]) if (!open.has(id)) act.delete(id);
  if (act.size > ACTIVITY_MAX) {
    const oldest = [...act.entries()].sort((a, b) => a[1] - b[1]).slice(0, act.size - ACTIVITY_MAX);
    for (const [id] of oldest) act.delete(id);
  }
}

/** The page is visible (the stream, clocks, polling and sound pause while hidden). */
function useVisible(): boolean {
  const [v, setV] = useState(() => typeof document === "undefined" || document.visibilityState !== "hidden");
  useEffect(() => {
    const on = () => setV(document.visibilityState !== "hidden");
    document.addEventListener("visibilitychange", on);
    return () => document.removeEventListener("visibilitychange", on);
  }, []);
  return v;
}

export default function Village() {
  useTitle("Village");
  const visible = useVisible();
  const [session, setSession] = useState<Session | null>(null);
  const [snap, setSnap] = useState<Snap>({});
  const [terrain, setTerrain] = useState<string[] | undefined>();
  const [chars, setChars] = useState<VCharacter[]>([]);
  const [buffers, setBuffers] = useState<Buffers>({ story: [], speech: [], chatter: [] });
  const [planMap, setPlanMap] = useState<Record<string, Plan>>({});
  const [admin, setAdmin] = useState<Admin | null>(null);
  const [trials, setTrials] = useState<VTrial[]>([]);
  const [settings, setSettings] = useState<ViewerSettings>(DEFAULT_VIEWER_SETTINGS);
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const [since, setSince] = useState<Strip | null>(null);
  const [sinceHidden, setSinceHidden] = useState(false);
  const [cardOpen, setCardOpen] = useState<boolean | null>(null);
  const [cam, setCam] = useState<CameraState | null>(null);
  const [speech, setSpeech] = useState<Record<string, { text: string; until: number }>>({});
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [error, setError] = useState<string | null>(null);
  const [live, setLive] = useState(false);
  const [signedOut, setSignedOut] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const cursor = useRef(0);
  const activity = useRef(new Map<string, number>());
  const sessionId = useRef<string | null>(null);
  const recenter = useRef(false);        // a new session: re-pick the camera once its state lands
  const sound = useRef(new VillageSound(DEFAULT_VIEWER_SETTINGS));

  const world: CamWorld = useMemo(() => ({
    w: snap.map?.w ?? 64, h: snap.map?.h ?? 40, characters: chars,
    objects: snap.objects ?? [], projects: snap.projects ?? [],
  }), [snap, chars]);
  const worldRef = useRef(world);
  worldRef.current = world;

  // Snapshot refreshes: trailing-debounced, one request in flight, and a
  // response older than the newest one applied is dropped.
  const refresh = useRef({ timer: 0, inflight: false, again: false, issued: 0, applied: 0 });
  const applyState = useCallback((st: State) => {
    setSession(st.session);
    if (st.session) sessionId.current = st.session.id;
    if (st.terrain) setTerrain(st.terrain);
    const s = st.snapshot?.state ?? {};
    setSnap(s);
    setChars(asList(s.characters));
    if (recenter.current) {
      recenter.current = false;
      const w: CamWorld = { w: s.map?.w ?? 64, h: s.map?.h ?? 40, characters: asList(s.characters),
                            objects: s.objects ?? [], projects: s.projects ?? [] };
      setCam(initialCamera(w, activity.current, Date.now()));
    }
  }, []);
  const fetchState = useCallback(async (withTerrain: boolean): Promise<State | null> => {
    const r = refresh.current;
    const id = ++r.issued;
    const st = await api<State>(`/api/village/state${withTerrain ? "" : "?terrain=false"}`);
    if (id < r.applied) return null;                 // a newer response already landed
    r.applied = id;
    applyState(st);
    return st;
  }, [applyState]);
  const requestRefresh = useCallback(() => {
    const r = refresh.current;
    window.clearTimeout(r.timer);
    r.timer = window.setTimeout(function run() {
      if (r.inflight) { r.again = true; return; }
      r.inflight = true;
      fetchState(false).catch(() => {}).finally(() => {
        r.inflight = false;
        if (r.again) { r.again = false; run(); }
      });
    }, REFRESH_DEBOUNCE_MS);
  }, [fetchState]);
  useEffect(() => () => window.clearTimeout(refresh.current.timer), []);

  const noteEvent = useCallback((ev: FeedEvent, at: number, w: CamWorld) => {
    for (const p of projectsTouched(ev, w)) activity.current.set(p, Math.max(activity.current.get(p) ?? 0, at));
  }, []);

  const keep = useCallback((evs: FeedEvent[]) => {
    setBuffers((cur) => {
      const next = { ...cur };
      for (const ev of evs) {
        const b = bufferOf(ev.kind);
        if (b) next[b] = pushCapped(next[b], ev, CAPS[b]);
      }
      return next;
    });
    setPlanMap((cur) => evs.reduce(nextPlans, cur));
  }, []);

  const loadSide = useCallback(() => {
    api<Admin>("/api/village/admin").then(setAdmin).catch(() => {});
    api<{ trials: VTrial[] }>("/api/village/trials").then((r) => setTrials(r.trials)).catch(() => {});
  }, []);

  // First load: state, then the recent backlog of events, then the stream.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const st = await fetchState(true);
        if (!st) return;
        cursor.current = st.last_seq;
        const from = Math.max(0, st.last_seq - 200);
        const r = await api<{ events: FeedEvent[] }>(`/api/village/events?after=${from}&limit=200`)
          .catch(() => ({ events: [] as FeedEvent[] }));
        if (cancelled) return;
        const s = st.snapshot?.state ?? {};
        const w: CamWorld = { w: s.map?.w ?? 64, h: s.map?.h ?? 40, characters: asList(s.characters),
                              objects: s.objects ?? [], projects: s.projects ?? [] };
        for (const ev of r.events) noteEvent(ev, evTime(ev), w);
        keep(r.events);
        setCam(initialCamera(w, activity.current, Date.now()));
        setError(null);
      } catch (e) { setError(apiErrorMessage(e, "Could not load the village.")); }
      if (!cancelled) setLoaded(true);
    })();
    api<{ settings: ViewerSettings }>("/api/village/settings")
      .then((r) => { const v = { ...DEFAULT_VIEWER_SETTINGS, ...r.settings }; setSettings(v);
                     setSettingsLoaded(true); setCardOpen((cur) => cur ?? v.intro_card); })
      .catch(() => setCardOpen((cur) => cur ?? true));
    // the strip is the last CLOSED session's; before any session has closed there is none
    type RecapOut = { since_last_time?: Strip } | null;
    api<{ current: RecapOut; last_closed: RecapOut }>("/api/village/recap")
      .then((r) => setSince(r.last_closed?.since_last_time ?? null))
      .catch(() => setSince(null));
    loadSide();
    return () => { cancelled = true; };
  }, [fetchState, keep, loadSide, noteEvent]);

  useEffect(() => { sound.current.settings = settings; }, [settings]);
  useEffect(() => () => sound.current.close(), []);
  useEffect(() => {
    if (!settings.sound) return;           // a saved "on" still needs one gesture to play
    const unlock = () => sound.current.unlock();
    window.addEventListener("pointerdown", unlock, { once: true });
    return () => window.removeEventListener("pointerdown", unlock);
  }, [settings.sound]);
  useEffect(() => { if (visible) sound.current.resume(); else sound.current.suspend(); }, [visible]);

  const onEvent = useCallback((ev: FeedEvent) => {
    const now = Date.now();
    keep([ev]);
    noteEvent(ev, now, worldRef.current);
    setCam((c) => (c ? cameraOnEvent(c, ev, worldRef.current, now) : c));
    if ((ev.kind === "say" || ev.kind === "tell") && ev.actor && ev.public_text) {
      const who = ev.actor, text = ev.public_text;
      setSpeech((s) => ({ ...s, [who]: { text, until: now + SPEECH_MS } }));
    }
    if (ev.kind !== "chatter" || settings.resident_chatter) sound.current.forEvent(ev.kind, ev.public_text);
    if (REFRESH_KINDS.has(ev.kind)) requestRefresh();
  }, [keep, noteEvent, requestRefresh, settings.resident_chatter]);
  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;

  // A tab left open across sessions: yesterday's story, plans, speech and
  // camera activity belong to yesterday.
  const onSession = useCallback((s: Session) => {
    const changed = sessionId.current !== null && s.id !== sessionId.current;
    sessionId.current = s.id;
    setSession(s);
    if (!changed) return;
    setBuffers({ story: [], speech: [], chatter: [] });
    setPlanMap({});
    setSpeech({});
    activity.current.clear();
    recenter.current = true;
    requestRefresh();
    type RecapOut = { since_last_time?: Strip } | null;
    api<{ current: RecapOut; last_closed: RecapOut }>("/api/village/recap")
      .then((r) => setSince(r.last_closed?.since_last_time ?? null)).catch(() => {});
  }, [requestRefresh]);
  const onSessionRef = useRef(onSession);
  onSessionRef.current = onSession;

  // The stream: open while the page is visible and signed in; back off with
  // jitter on errors (3 s doubling to 60 s), stop for good on 401/403.
  useEffect(() => {
    if (!loaded || !visible || signedOut) return;
    let es: EventSource | null = null;
    let retry: number | undefined;
    let attempt = 0;
    let stopped = false;
    const open = () => {
      es = new EventSource(`/api/village/stream?after=${cursor.current}`, { withCredentials: true });
      es.onopen = () => { attempt = 0; setLive(true); };
      es.onerror = () => {
        setLive(false); es?.close();
        if (stopped) return;
        // EventSource hides the status: ask a cheap route whether we are still signed in
        fetch("/api/village/settings", { credentials: "include" }).then((r) => {
          if (stopped) return;
          if (r.status === 401 || r.status === 403) { setSignedOut(true); return; }
          const base = Math.min(RETRY_MAX_MS, RETRY_MIN_MS * 2 ** attempt);
          attempt += 1;
          retry = window.setTimeout(open, base * (0.5 + Math.random()));
        }).catch(() => {
          if (stopped) return;
          const base = Math.min(RETRY_MAX_MS, RETRY_MIN_MS * 2 ** attempt);
          attempt += 1;
          retry = window.setTimeout(open, base * (0.5 + Math.random()));
        });
      };
      es.addEventListener("session", (m) => onSessionRef.current(JSON.parse((m as MessageEvent).data)));
      es.addEventListener("event", (m) => {
        const ev = JSON.parse((m as MessageEvent).data) as FeedEvent;
        if (ev.seq <= cursor.current) return;
        cursor.current = ev.seq;
        onEventRef.current(ev);
      });
      es.addEventListener("frame", (m) => {
        const fr = JSON.parse((m as MessageEvent).data) as Frame;
        if (fr.session_id && sessionId.current && fr.session_id !== sessionId.current) return;
        if (fr.residents) {
          const res = new Map(fr.residents.map((r) => [r.id, r]));
          setSnap((cur) => ({ ...cur, residents: (cur.residents ?? []).map((r) => ({ ...r, ...(res.get(r.id) ?? {}) })) }));
        }
        setChars((cur) => {
          const byId = new Map(fr.characters.map((c) => [c.id, c]));
          const known = cur.map((c) => ({ ...c, ...(byId.get(c.id) ?? {}) }));
          const extra = fr.characters.filter((c) => !cur.some((k) => k.id === c.id));
          return [...known, ...extra];
        });
      });
    };
    open();
    return () => { stopped = true; es?.close(); setLive(false); if (retry) window.clearTimeout(retry); };
  }, [loaded, visible, signedOut]);

  const running = session?.state === "live" || session?.state === "closing";

  // The director's clock: track the subject, end close-ups, cut away from stalls.
  useEffect(() => {
    if (!visible) return;
    const id = window.setInterval(() => {
      const now = Date.now();
      pruneActivity(activity.current, worldRef.current);
      setCam((c) => (c ? cameraTick(c, worldRef.current, activity.current, now) : c));
      setSpeech((s) => {
        const left = Object.entries(s).filter(([, v]) => v.until > now);
        return left.length === Object.keys(s).length ? s : Object.fromEntries(left);
      });
    }, TICK_MS);
    const clock = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => { window.clearInterval(id); window.clearInterval(clock); };
  }, [visible]);

  // Steps and blocked reasons come from the snapshot: keep it fresh while live and watched.
  useEffect(() => {
    if (!running || !visible || !loaded) return;
    requestRefresh();                        // catch up after being hidden
    const id = window.setInterval(requestRefresh, REFRESH_MS);
    return () => window.clearInterval(id);
  }, [running, visible, loaded, requestRefresh]);

  const control = async (path: string) => {
    try { await api(path, { method: "POST" }); requestRefresh(); loadSide(); }
    catch (e) { setError(apiErrorMessage(e, "That control is not available yet.")); }
  };


  const toggleSound = async () => {
    const on = !settings.sound;
    const next = { ...settings, sound: on };
    if (on) { sound.current.settings = next; sound.current.unlock(); sound.current.play("ready"); }
    setSettings(next);
    // only the changed key, and only once the saved settings are known
    if (!settingsLoaded) return;
    try { await api("/api/village/settings", { method: "PUT", body: JSON.stringify({ sound: on }) }); }
    catch { /* the toggle still works for this visit */ }
  };

  const events = useMemo(() => [...buffers.story, ...buffers.speech, ...buffers.chatter]
    .sort((a, b) => b.seq - a.seq), [buffers]);
  const plans = useMemo(() => Object.fromEntries(
    Object.entries(planMap).map(([k, v]) => [k, v.text])), [planMap]);
  const objectNames = useMemo(() => Object.fromEntries(
    (snap.objects ?? []).map((o) => [o.id, o.name || o.kind || "a build"])), [snap.objects]);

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
        <Chip variant={live ? "ok" : "neutral"}>{live ? "watching live" : signedOut ? "signed out" : visible ? "reconnecting" : "paused"}</Chip>
        {snap.weather?.raining && <Chip variant="warn">raining</Chip>}
        <span className="grow" />
        <nav aria-label="Village pages" className="flex gap-3 text-sm">
          <Link to="/village/replay">Replay</Link>
          <Link to="/village/changes">Changes</Link>
          <Link to="/village/glossary">Glossary</Link>
          <Link to="/village/settings">Settings</Link>
        </nav>
      </div>

      {error && <Banner variant="danger">{error}</Banner>}
      {signedOut && <Banner variant="danger">
        Your session has ended, so the live view stopped. <Link to="/login">Sign in again</Link> to keep watching.
      </Banner>}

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
          <Feed events={events} nowMs={nowMs} names={names} faces={faces} objects={objectNames}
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
    </div>
  );
}
