// Hands out a replay's events and frames as its clock passes them, and starts
// over when it loops, for everything on the page that is not the scene itself.
import type { RawEvent, RawFrame, RawReplay } from "./sim";

export interface ReaderHandlers { onEvent(e: RawEvent): void; onFrame(f: RawFrame): void; onRewind(): void }

export function readReplay(replay: RawReplay, tick: () => number, h: ReaderHandlers): { close(): void } {
  const events = [...replay.events].sort((a, b) => a.tick - b.tick), frames = [...replay.frames].sort((a, b) => a.tick - b.tick);
  let i = 0, j = 0, last = -Infinity;
  const step = () => {
    const now = tick();
    if (now < last - 40) { i = j = 0; h.onRewind(); }
    last = now;
    while (j < frames.length && frames[j].tick <= now) h.onFrame(frames[j++]);
    while (i < events.length && events[i].tick <= now) h.onEvent(events[i++]);
  };
  const timer = window.setInterval(step, 250);
  return { close: () => window.clearInterval(timer) };
}
