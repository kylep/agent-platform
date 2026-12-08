import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@ap/ui/button";
import { Chip } from "@ap/ui/chip";
import { Input, Select } from "@ap/ui/field";
import MapCanvas from "./MapCanvas";
import RecapCard from "./RecapCard";
import {
  TICK_HZ, captionKind, captionsAt, clock, displayName, sceneAt, type Moment, type Replay,
} from "./replay";

// "Today in one minute" (plan §9 Replay): a closed session played back on the
// live map from its snapshots and public events. One-minute mode fits the day
// into about 60 s and holds 2 s on each Today-so-far event; normal speed and
// faster are there too, plus a scrubber from noon to close. When it ends the
// new things are outlined, then "a moment from each character" plays each
// shared mark's clip with its exact sentence. All text is React text nodes.

export type Mode = "minute" | "x1" | "x4" | "x16";
const MODES: { value: Mode; label: string }[] = [
  { value: "minute", label: "Today in one minute" },
  { value: "x1", label: "Normal speed" },
  { value: "x4", label: "4× speed" },
  { value: "x16", label: "16× speed" },
];
const MULT: Record<Exclude<Mode, "minute">, number> = { x1: 1, x4: 4, x16: 16 };
const KIND_CHIP = { done: "ok", planned: "neutral", said: "accent" } as const;

export type ReplayPlayerProps = {
  replay: Replay;
  autoPlay?: boolean;
  /** Stories: start at this tick. */
  initialTick?: number;
  initialMode?: Mode;
  /** Stories: start held on this Today-so-far caption. */
  initialHold?: string;
  /** Stories: start inside this character's moment. */
  initialMoment?: string;
  /** The viewer's "Looping" setting: start over a few seconds after the end. */
  loop?: boolean;
  /** The viewer's "Character moments" setting: offer a moment from each character at the end. */
  moments?: boolean;
};

const LOOP_PAUSE_MS = 3_000;
const LOOP_PAUSE_MOMENTS_MS = 10_000;

export default function ReplayPlayer({ replay: r, autoPlay = false, initialTick, initialMode = "minute",
  initialHold, initialMoment, loop = false, moments = true }: ReplayPlayerProps) {
  const start = r.tick_start, end = Math.max(r.tick_end, r.tick_start);
  const firstMoment = r.moments.find((m) => m.agent === initialMoment) ?? null;
  const [tick, setTick] = useState(firstMoment?.tick ?? initialTick ?? start);
  const [playing, setPlaying] = useState(autoPlay);
  const [mode, setMode] = useState<Mode>(firstMoment ? "x1" : initialMode);
  const [hold, setHold] = useState<string | null>(initialHold ?? null);
  const [moment, setMoment] = useState<Moment | null>(firstMoment);
  const [skipMoments, setSkipMoments] = useState(false);
  const tickRef = useRef(tick);
  const holdUntil = useRef(0);
  const held = useRef(new Set<number>());
  tickRef.current = tick;

  const ended = tick >= end && !playing && moment === null;
  const scene = useMemo(() => sceneAt(r, tick), [r, tick]);
  const captions = useMemo(() => captionsAt(r.events, tick), [r.events, tick]);

  useEffect(() => {
    if (!playing) return;
    let raf = 0, last = performance.now();
    const stopAt = moment ? moment.to_tick : end;
    const step = (now: number) => {
      const dt = Math.min(0.25, (now - last) / 1000);
      last = now;
      if (now < holdUntil.current) { raf = requestAnimationFrame(step); return; }
      setHold(null);
      const rate = mode === "minute" ? r.plan.ticks_per_s : TICK_HZ * MULT[mode];
      const from = tickRef.current;
      let to = Math.min(stopAt, from + rate * dt);
      if (mode === "minute" && moment === null) {
        const p = r.plan.pauses.find((x) => x.tick > from && x.tick <= to && !held.current.has(x.tick));
        if (p) {
          to = p.tick;
          held.current.add(p.tick);
          holdUntil.current = now + r.plan.pause_s * 1000;
          setHold(p.caption);
        }
      }
      tickRef.current = to;
      setTick(to);
      if (to >= stopAt) {
        setPlaying(false);
        if (moment) {             // back to the end, where every moment stays reachable
          setMoment(null);
          tickRef.current = end;
          setTick(end);
        }
        return;
      }
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [playing, mode, moment, end, r]);

  const play = () => {
    if (tickRef.current >= end) { held.current.clear(); setTick(start); tickRef.current = start; }
    setPlaying(true);
  };
  const seek = (t: number) => {
    const to = Math.max(start, Math.min(end, t));
    held.current = new Set(r.plan.pauses.filter((p) => p.tick <= to).map((p) => p.tick));
    holdUntil.current = 0;
    setHold(null); setMoment(null);
    tickRef.current = to;
    setTick(to);
  };
  const playMoment = (m: Moment) => {
    holdUntil.current = 0;
    setHold(null); setMode("x1"); setMoment(m);
    setTick(m.from_tick); tickRef.current = m.from_tick;
    setPlaying(true);
  };

  const showMoments = moments && !skipMoments && r.moments.length > 0;
  useEffect(() => {
    if (!loop || !ended) return;
    const id = window.setTimeout(() => {
      held.current.clear(); holdUntil.current = 0;
      tickRef.current = start; setTick(start); setPlaying(true);
    }, showMoments ? LOOP_PAUSE_MOMENTS_MS : LOOP_PAUSE_MS);
    return () => window.clearTimeout(id);
  }, [loop, ended, showMoments, start]);

  const outlined = ended || tick >= end ? r.new_objects : [];
  const following = moment?.agent ?? null;

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <section aria-label="Replay" className="min-w-0">
        <div className="relative">
          <MapCanvas map={r.map ?? undefined} characters={scene.characters} residents={scene.residents}
                     objects={scene.objects} outlined={outlined} follow={following} places={r.places}
                     whole={following === null} />
          <div className="pointer-events-none absolute left-2 top-2 flex flex-wrap gap-2">
            <Chip>{clock(tick, start)} / {clock(end, start)}</Chip>
            {scene.raining && <Chip variant="accent">raining</Chip>}
            {mode === "minute" && playing && <Chip variant="neutral">today in one minute</Chip>}
          </div>
          {(hold || moment) &&
            <div role="status"
                 className="absolute inset-x-2 bottom-2 rounded-lg border border-accent bg-surface p-3 text-center">
              {moment
                ? <><div className="text-xs text-subtle">A moment from {displayName(moment.agent)}</div>
                    <div className="text-lg font-semibold">“{moment.sentence}”</div></>
                : <div className="text-lg font-semibold"><span aria-hidden="true">★ </span>{hold}</div>}
            </div>}
        </div>

        <div className="mt-2 flex flex-wrap items-center gap-2">
          {playing
            ? <Button size="sm" onClick={() => setPlaying(false)}>Pause</Button>
            : <Button size="sm" onClick={play}>{tick >= end ? "Play again" : "Play"}</Button>}
          <Select aria-label="Speed" value={mode} className="w-auto"
                  onChange={(e) => { setMoment(null); setMode(e.target.value as Mode); }}>
            {MODES.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
          </Select>
          <Button size="sm" variant="secondary" onClick={() => seek(start)}>Noon</Button>
          <Input type="range" aria-label="Scrub through the session" min={start} max={end} step={1}
                 value={Math.round(tick)} onChange={(e) => seek(Number(e.target.value))}
                 className="min-w-[10rem] flex-1 border-0 bg-transparent p-0 accent-accent" />
          <Button size="sm" variant="secondary" onClick={() => seek(end)}>Close</Button>
        </div>

        {r.approximate &&
          <p className="m-0 mt-2 text-xs text-subtle">
            Motion is approximate: only one snapshot every {Math.round(r.max_gap_s / 60) || 1} min
            survives for this day, so walks are drawn as straight lines between them.
          </p>}

        <ul aria-label="Captions" aria-live="polite"
            className="m-0 mt-3 flex min-h-[6rem] list-none flex-col gap-1 p-0 text-sm">
          {captions.length === 0
            ? <li className="text-muted">{r.recap.quiet ? "A quiet day." : "The session is about to begin."}</li>
            : captions.map((e, i) => {
              const kind = captionKind(e.kind);
              return <li key={e.seq} className={i === 0 ? "" : "text-muted"}>
                <Chip variant={KIND_CHIP[kind]} className="mr-2">{kind}</Chip>{e.public_text}
              </li>;
            })}
        </ul>

        {ended && r.new_objects.length > 0 &&
          <p className="m-0 mt-2 text-sm">
            New today, outlined on the map: {r.new_objects.length === 1 ? "one thing" : `${r.new_objects.length} things`}.
            Drag the slider back to noon to see the village before.
          </p>}

        {ended && showMoments &&
          <section aria-label="A moment from each character"
                   className="mt-3 rounded-lg border border-border bg-surface p-3">
            <div className="mb-2 flex items-center gap-2">
              <h2 className="m-0 grow text-sm font-semibold">A moment from each character</h2>
              <Button size="sm" variant="link" onClick={() => setSkipMoments(true)}>Skip</Button>
            </div>
            <ul className="m-0 flex list-none flex-col gap-2 p-0">
              {r.moments.map((m) => <li key={m.agent} className="flex items-start gap-2">
                <Button size="sm" variant="secondary" onClick={() => playMoment(m)}
                        aria-label={`Play ${displayName(m.agent)}'s moment`}>Play</Button>
                <span className="text-sm"><strong>{displayName(m.agent)}</strong> “{m.sentence}”</span>
              </li>)}
            </ul>
          </section>}
      </section>
      <aside className="flex flex-col gap-4">
        <RecapCard recap={r.recap} onSeek={seek} />
      </aside>
    </div>
  );
}
