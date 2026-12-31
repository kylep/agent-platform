import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Button } from "@ap/ui/button";
import { api } from "../api";
import { useTitle } from "../lib/title";
import ChatWindow from "../components/village/ChatWindow";
import GoalCard from "../components/village/GoalCard";
import { type ChatLine, createChat } from "../village3d/chat";
import { type Goal, GoalBook } from "../village3d/goals";
import { readReplay } from "../village3d/reader";
import { isRunning, openFeed } from "../village3d/feed";
import { createReplay, createSim, type RawEvent, type RawFrame, type RawReplay, type RawState } from "../village3d/sim";
import type { VillageScene as Scene } from "../village3d/scene";

// The village as a film: one full-screen 3D scene, no reading needed. While the
// characters play it shows them live; otherwise it replays their last session.
// Details, plans and the event list are on the Details page.

const PLAYERS = [
  { id: "pai", name: "Pai", face: "🐢" },
  { id: "kai", name: "Kai", face: "🦊" },
  { id: "olu", name: "Olu", face: "🐝" },
];

/** The scene plays about this far behind the game, so the talk waits for it. */
const SCENE_DELAY_MS = 2000;

type Mode = "loading" | "live" | "replay" | "resting" | "unavailable" | "signed-out";

export default function VillageScene() {
  useTitle("Village");
  const canvas = useRef<HTMLCanvasElement>(null);
  const scene = useRef<Scene | null>(null);
  const [mode, setMode] = useState<Mode>("loading");
  const [following, setFollowing] = useState<string | null>(null);
  const [sound, setSound] = useState(false);
  const [lines, setLines] = useState<ChatLine[]>([]);
  const [goal, setGoal] = useState<Goal | null>(null);
  const book = useRef(new GoalBook());

  const follow = useCallback((id: string | null) => {
    setFollowing(id);
    scene.current?.follow(id);
  }, []);

  // The goal card follows whoever you follow.
  useEffect(() => {
    if (!following) { setGoal(null); return; }
    const read = () => setGoal(book.current.of(following));
    read();
    const timer = window.setInterval(read, 500);
    return () => window.clearInterval(timer);
  }, [following]);

  useEffect(() => {
    const el = canvas.current!;
    let stop = false;
    let feed: { close(): void } | null = null;
    let reading: { close(): void } | null = null;
    const chat = createChat(setLines);
    const goals = book.current;

    (async () => {
      const first = await api<RawState & { terrain: string[]; session: { state: string } | null }>("/api/village/state");
      const { createVillageScene } = await import("../village3d/scene");
      if (stop) return;
      const made = await createVillageScene(el, first.terrain);
      if (stop) { made.dispose(); return; }
      scene.current = made;
      made.onPick(follow);
      made.onBroken(() => setMode("unavailable"));

      const sim = createSim(first.terrain);
      let showing: "live" | "replay" | null = null;
      const showLive = () => {
        if (showing === "live") return;
        showing = "live";
        reading?.close();
        reading = null;
        chat.clear();
        goals.clear();
        made.play((now) => sim.sample(now));
        setMode("live");
      };
      const showReplay = async () => {
        if (showing === "replay") return;
        showing = "replay";
        try {
          const recap = await api<{ last_closed: { session_id: string } | null }>("/api/village/recap");
          const id = recap.last_closed?.session_id;
          if (!id) throw new Error("nothing recorded yet");
          const data = await api<RawReplay>(`/api/village/replay/${id}`);
          const replay = createReplay(first.terrain, data);
          if (stop || showing !== "replay") return;
          made.play((now) => replay.sample(now));
          goals.clear();
          reading = readReplay(data, () => replay.tick(), {
            onEvent: (e) => { chat.hear(e); goals.event(e); },
            onFrame: (f) => goals.frame(f),
            onRewind: () => { chat.clear(); goals.clear(); },
          });
          setMode("replay");
        } catch {
          if (stop || showing !== "replay") return;
          made.play((now) => sim.sample(now));   // nothing to replay: the village at rest
          setMode("resting");
        }
      };

      feed = openFeed({
        onState: (s) => {
          sim.loadState(s as RawState);
          if (showing === "live") goals.state(s as RawState);
        },
        onFrame: (f) => {
          sim.onFrame(f as RawFrame);
          if (showing === "live") goals.frame(f as RawFrame);
        },
        onEvent: (e) => {
          sim.onEvent(e as RawEvent);
          if (showing === "live") window.setTimeout(() => { chat.hear(e as RawEvent); goals.event(e as RawEvent); }, SCENE_DELAY_MS);
        },
        onSession: (s) => {
          if (s) sim.onSession(s as never);
          if (isRunning(s)) showLive(); else void showReplay();
        },
        onStatus: (s) => { if (s === "signed-out") setMode("signed-out"); },
      });
    })().catch(() => { if (!stop) setMode("unavailable"); });

    return () => {
      stop = true;
      feed?.close();
      reading?.close();
      chat.close();
      scene.current?.dispose();
      scene.current = null;
    };
  }, [follow]);

  const toggleSound = () => {
    scene.current?.setSound(!sound);
    setSound(!sound);
  };

  return (
    <div className="village-film">
      <h1 className="sr-only">Village</h1>
      <canvas ref={canvas} role="img" aria-label="The village, seen by a camera that follows the characters" />
      {mode === "loading" && <p className="village-film-note" role="status">Waking the village…</p>}
      {mode === "unavailable" && (
        <p className="village-film-note" role="alert">
          The 3D village could not start. <Link to="/village/details">Open the details page</Link>
        </p>
      )}
      {mode === "signed-out" && (
        <p className="village-film-note" role="alert">You are signed out. <Link to="/login">Sign in again</Link></p>
      )}
      <Link to="/" className="village-film-exit">← Console</Link>
      <ChatWindow lines={lines} />
      {goal && <GoalCard goal={goal} />}
      <div className="village-film-bar">
        {mode === "live" && <span className="village-film-live">Live</span>}
        {mode === "replay" && <span className="village-film-replay" title="The last session, on a loop">Replay</span>}
        {PLAYERS.map((p) => (
          <Button key={p.id} size="sm" variant={following === p.id ? "primary" : "secondary"}
                  aria-pressed={following === p.id} aria-label={`Follow ${p.name}`} title={p.name}
                  onClick={() => follow(following === p.id ? null : p.id)}>{p.face}</Button>
        ))}
        <Button size="sm" variant="secondary" aria-pressed={sound} aria-label={sound ? "Sound on" : "Sound off"}
                onClick={toggleSound}>{sound ? "🔊" : "🔇"}</Button>
        <Link to="/village/details" aria-label="Details" title="Details">⋯</Link>
      </div>
    </div>
  );
}
