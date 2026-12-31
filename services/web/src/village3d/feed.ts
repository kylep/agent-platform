// Connects the page to the game: the saved state, then the live stream. When
// nobody is playing it reports the last closed session, for the replay.
import { api } from "../api";

export interface FeedHandlers {
  onState(state: unknown): void;
  onFrame(frame: unknown): void;
  onEvent(event: unknown): void;
  onSession(session: { id: string; state: string } | null): void;
  onStatus(status: "live" | "offline" | "signed-out"): void;
}

interface StateReply { session: { id: string; state: string } | null; last_seq: number; terrain?: string[] | null }

const REFRESH_MS = 10_000;
const RETRY_MIN = 2_000, RETRY_MAX = 60_000;

export const isRunning = (s: { state: string } | null) => s?.state === "live" || s?.state === "closing";

export function openFeed(h: FeedHandlers): { close(): void } {
  let source: EventSource | null = null;
  let cursor = 0, attempt = 0, closed = false;
  let retry = 0, poll = 0;
  let session: { id: string; state: string } | null = null;

  const refresh = async (terrain = false) => {
    const s = await api<StateReply>(`/api/village/state${terrain ? "" : "?terrain=false"}`);
    if (closed) return;
    if (terrain) cursor = s.last_seq;
    session = s.session;
    h.onSession(session);
    h.onState(s);
  };

  const connect = () => {
    if (closed || document.visibilityState === "hidden") return;
    source?.close();
    const es = source = new EventSource(`/api/village/stream?after=${cursor}`, { withCredentials: true });
    es.onopen = () => { attempt = 0; h.onStatus("live"); };
    es.addEventListener("session", (m) => {
      const next = JSON.parse((m as MessageEvent).data);
      const changed = next.id !== session?.id || next.state !== session?.state;
      session = next;
      h.onSession(next);
      if (changed) void refresh().catch(() => {});
    });
    es.addEventListener("frame", (m) => h.onFrame(JSON.parse((m as MessageEvent).data)));
    es.addEventListener("event", (m) => {
      const e = JSON.parse((m as MessageEvent).data);
      if (e.seq <= cursor) return;
      cursor = e.seq;
      h.onEvent(e);
    });
    es.onerror = () => {
      es.close();
      if (closed || es !== source) return;
      h.onStatus("offline");
      // EventSource hides the status code, so ask a cheap route whether we are signed in.
      fetch("/api/village/settings", { credentials: "include" }).then((r) => {
        if (r.status === 401 || r.status === 403) { h.onStatus("signed-out"); return; }
        again();
      }).catch(again);
    };
  };
  const again = () => {
    if (closed) return;
    window.clearTimeout(retry);
    retry = window.setTimeout(connect, Math.min(RETRY_MAX, RETRY_MIN * 2 ** attempt++));
  };
  const visibility = () => {
    if (document.visibilityState === "hidden") source?.close();
    else void refresh().catch(() => {}).finally(connect);
  };

  void refresh(true).then(connect).catch(() => { h.onStatus("offline"); again(); });
  poll = window.setInterval(() => {
    if (document.visibilityState === "visible" && isRunning(session)) void refresh().catch(() => {});
  }, REFRESH_MS);
  document.addEventListener("visibilitychange", visibility);

  return {
    close() {
      closed = true;
      source?.close();
      window.clearTimeout(retry);
      window.clearInterval(poll);
      document.removeEventListener("visibilitychange", visibility);
    },
  };
}
