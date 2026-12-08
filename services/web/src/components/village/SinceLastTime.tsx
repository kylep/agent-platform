import { Button } from "@ap/ui/button";
import MiniRender, { type MiniMap } from "./MiniRender";
import type { StripItem } from "./replay";

// The Since-last-time strip (plan §9): up to 3 things the last closed session
// built, moved or took apart, each a before/after mini-render (the object in
// the session's open and close snapshots) plus one sentence. Clicking one
// points the camera there. Built server side by village/recap.py
// (GET /api/village/recap → last_closed.since_last_time).
// All text is rendered as React text nodes.

export type Strip = { items: StripItem[]; empty: string | null };

export const EMPTY_SENTENCE = "Nothing new was built last session.";

export type SinceLastTimeProps = {
  strip: Strip; map?: MiniMap; terrain?: string[];
  onGo: (x: number, y: number) => void; onHide?: () => void;
};

const spot = (it: StripItem) => it.after ?? it.before;

export default function SinceLastTime({ strip, map, terrain, onGo, onHide }: SinceLastTimeProps) {
  const shown = strip.items.filter((it) => spot(it)).slice(0, 3);
  return (
    <section aria-labelledby="village-since-title" className="village-since">
      <div className="flex items-center gap-2">
        <h2 id="village-since-title" className="m-0 grow text-sm font-semibold">Since last time</h2>
        {onHide && <Button size="sm" variant="link" onClick={onHide}>Hide</Button>}
      </div>
      {shown.length === 0
        ? <p className="m-0 mt-1 text-sm text-muted">{strip.empty || EMPTY_SENTENCE}</p>
        : <ul className="village-since-list">
            {shown.map((it) => {
              const at = spot(it)!;
              const crop = { x: at.x, y: at.y, r: 7 };
              return (
                <li key={`${it.object}-${it.tick}`}>
                  <Button variant="secondary" className="village-since-item" onClick={() => onGo(at.x, at.y)}
                          aria-label={`${it.sentence} Show it on the map.`}>
                    <span className="flex items-center gap-1" aria-hidden>
                      <MiniRender label="before" map={map} terrain={terrain}
                                  objects={it.before ? [it.before] : []} crop={crop} width={64} height={44} />
                      <span className="text-subtle">→</span>
                      <MiniRender label="after" map={map} terrain={terrain}
                                  objects={it.after ? [it.after] : []} crop={crop}
                                  highlight={{ x: at.x, y: at.y }} width={64} height={44} />
                    </span>
                    <span className="village-since-sentence">{it.sentence}</span>
                  </Button>
                </li>
              );
            })}
          </ul>}
    </section>
  );
}
