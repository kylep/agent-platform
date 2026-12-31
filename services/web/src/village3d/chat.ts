// What people say, as lines for the chat window. Lines arrive in bursts, so
// they are let out one at a time, at about the pace someone would speak.
import type { RawEvent } from "./sim";

export interface ChatLine { id: number; who: string | null; name: string; text: string; kind: "say" | "chatter" | "news" }

/** Moments worth a line of their own, between the talking. */
const NEWS = new Set(["act_started", "object_first_ready", "gift_given", "prize_found", "prize_taken", "celebration"]);
const GAP_MS = 1100;
const KEEP = 150;
const STALE_MS = 25_000;

const title = (id: string) => id.charAt(0).toUpperCase() + id.slice(1);
type Spoken = RawEvent & { public_text?: string | null };

export function toLine(e: Spoken): Omit<ChatLine, "id"> | null {
  const text = e.public_text?.trim();
  if (!text) return null;
  const said = e.kind === "say" || e.kind === "tell" || e.kind === "chatter";
  if (!said && !NEWS.has(e.kind ?? "")) return null;
  if (!said || !e.actor) return { who: null, name: "", text, kind: "news" };
  const name = title(e.actor);
  // The game writes "Ben: hello" for neighbours; the window shows the name itself.
  const own = `${name}: `;
  return { who: e.actor, name, text: text.startsWith(own) ? text.slice(own.length) : text, kind: e.kind === "chatter" ? "chatter" : "say" };
}

export interface Chat {
  hear(event: Spoken): void;
  clear(): void;
  close(): void;
}

export function createChat(show: (update: (lines: ChatLine[]) => ChatLine[]) => void): Chat {
  let waiting: { line: Omit<ChatLine, "id">; at: number }[] = [];
  let id = 0;
  const timer = window.setInterval(() => {
    const now = performance.now();
    waiting = waiting.filter((w) => now - w.at < STALE_MS); // too late to be part of the scene
    const next = waiting.shift();
    if (next) show((lines) => [...lines, { ...next.line, id: ++id }].slice(-KEEP));
  }, GAP_MS);
  return {
    hear(e) {
      const line = toLine(e);
      if (!line) return;
      // The players' own words and big news go ahead of small talk.
      const entry = { line, at: performance.now() };
      const i = line.kind === "chatter" ? -1 : waiting.findIndex((w) => w.line.kind === "chatter");
      if (i < 0) waiting.push(entry); else waiting.splice(i, 0, entry);
    },
    clear() { waiting = []; show(() => []); },
    close() { window.clearInterval(timer); },
  };
}

/** Hands out a replay's events as its clock passes them, and starts over when it loops. */
export function replayChat(events: Spoken[], tick: () => number, chat: Chat): { close(): void } {
  const list = events.filter((e) => toLine(e)).sort((a, b) => (a.tick ?? 0) - (b.tick ?? 0));
  let i = 0, last = -Infinity;
  const timer = window.setInterval(() => {
    const now = tick();
    if (now < last - 40) { i = 0; chat.clear(); }
    last = now;
    while (i < list.length && (list[i].tick ?? 0) <= now) chat.hear(list[i++]);
  }, 250);
  return { close: () => window.clearInterval(timer) };
}
