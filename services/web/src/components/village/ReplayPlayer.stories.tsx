import type { Meta, StoryObj } from "@storybook/react-vite";
import ReplayPlayer from "./ReplayPlayer";
import RecapCard, { DaysList } from "./RecapCard";
import type { Day, Recap, REvent, RFrame, Replay } from "./replay";

// A deterministic one-hour day: Pai builds the footbridge, Mo's wish comes
// true, Kai and Olu meet at the dock, two characters share a moment.

const END = 14400;
const bridge = { id: "o1", kind: "footbridge", name: "the footbridge", x: 30, y: 6, ready: true,
  owner: "pai", filled: 6, size: 6 };
const rack = { id: "o2", kind: "drying_rack", name: "the rack", x: 38, y: 27, ready: true,
  owner: "olu", filled: 4, size: 4 };

function frame(tick: number, t: number): RFrame {
  return {
    tick, kind: tick === 0 ? "open" : tick === END ? "close" : "periodic",
    characters: [
      { id: "kai", name: "Kai", x: 34 + 7 * t, y: 22 - 7 * t, now: "walking to the dock" },
      { id: "olu", name: "Olu", x: 38 - 4 * t, y: 27 - 5 * t, now: "drying reeds" },
      { id: "pai", name: "Pai", x: 10 + 20 * t, y: 14 - 8 * t, now: t < 0.6 ? "carrying wood" : "fitting planks" },
    ],
    residents: [{ id: "mo", name: "Mo", x: 22 + 6 * t, y: 30 - 22 * t, owner: "pai" },
                { id: "tam", name: "Tam", x: 33, y: 21, owner: "kai" }],
    objects: t < 0.5 ? [rack] : [rack, { ...bridge, ready: t >= 1, filled: Math.round(6 * t) }],
    weather: { raining: t > 0.3 && t < 0.4 },
  };
}

const frames = Array.from({ length: 25 }, (_, i) => frame(i * 600, i / 24));
const ev = (seq: number, tick: number, kind: string, actor: string | null, text: string): REvent =>
  ({ seq, tick, kind, actor, subjects: [], public_text: text, data: {} });
const events: REvent[] = [
  ev(1, 0, "session_opened", null, "the session began"),
  ev(2, 200, "project_started", "pai", "Pai plans: a footbridge to the far bank"),
  ev(3, 900, "say", "kai", "Anyone seen the reeds?"),
  ev(4, 2400, "invite", "kai", "Kai invites Olu: tea at the dock?"),
  ev(5, 2600, "invite_answered", "olu", "Olu accepted Kai's invitation"),
  ev(6, 4400, "rain_started", null, "it started to rain"),
  ev(7, 6000, "visit_started", "kai", "Kai and Olu meet at the dock"),
  ev(8, 6100, "moment_marked", "olu", "Olu: the pond was so still"),
  ev(9, 7200, "piece_placed", "pai", "Pai fitted wood into the footbridge"),
  ev(10, 12000, "object_first_ready", "pai", "the footbridge is ready"),
  ev(11, 12100, "say", "pai", "It holds!"),
  ev(12, 12600, "wish_granted", "mo", "Mo's wish came true: a way across"),
  ev(13, 13000, "moment_marked", "pai", "Pai: Mo ran straight across"),
  ev(14, 14400, "session_closed", null, "the session ended"),
];

const recap: Recap = {
  session_id: "s1", day: "2026-12-01", kind: "daily",
  headline: "Pai built the footbridge; a wish came true; two neighbours met; 2 shared moments.",
  quiet: false,
  today: [{ seq: 10, tick: 12000, kind: "object_first_ready", actor: "pai", object: "o1",
            caption: "the footbridge is ready" },
          { seq: 12, tick: 12600, kind: "wish_granted", actor: "mo", object: "o1",
            caption: "Mo's wish came true: a way across" }],
  since_last_time: { empty: null, items: [{ kind: "object_first_ready", verb: "built", object: "o1",
    actor: "pai", tick: 12000, sentence: "the footbridge is ready", before: null, after: bridge }] },
  highlights: {
    built: [{ actor: "pai", object: "o1", what: "the footbridge", tick: 12000 }],
    wishes: [{ actor: "mo", text: "Mo's wish came true: a way across", tick: 12600 }],
    visits: [{ text: "Kai and Olu meet at the dock", who: ["kai", "olu"], tick: 6000 }],
    invitations: [{ actor: "kai", text: "Kai invites Olu: tea at the dock?", tick: 2400 },
                  { actor: "olu", text: "Olu accepted Kai's invitation", tick: 2600 }],
    moments: [{ agent: "olu", sentence: "the pond was so still", tick: 6100 },
              { agent: "pai", sentence: "Mo ran straight across", tick: 13000 }],
    prompt_changes: [{ agent: "olu", state: "applied", kind: "trial", tick: 14400 }],
    by_character: { pai: { built: 1, placed: 6, said: 1 } },
  },
};

const replay: Replay = {
  session: { id: "s1", day: "2026-12-01", kind: "daily", state: "closed", length_min: 60,
             started_at: "2026-12-01T17:00:00Z", ended_at: "2026-12-01T18:00:00Z", end_reason: "time" },
  recap, tick_start: 0, tick_end: END, approximate: false, max_gap_s: 60, map: { w: 64, h: 40 }, places: { dock: [41, 15], pond: [46, 15], square: [32, 20], woods: [10, 14], workshop: [38, 27], bridge_site: [30, 6] },
  faces: { pai: "🦉", kai: "🦊", olu: "🐢" }, frames, events,
  moments: [{ agent: "olu", tick: 6100, x: 41, y: 15, sentence: "the pond was so still",
              from_tick: 6080, to_tick: 6120 },
            { agent: "pai", tick: 13000, x: 30, y: 6, sentence: "Mo ran straight across",
              from_tick: 12980, to_tick: 13020 }],
  plan: { seconds: 60, pause_s: 2, ticks_per_s: END / 60,
          pauses: recap.today.map((t) => ({ tick: t.tick, caption: t.caption })) },
  new_objects: ["o1"],
};

const quietRecap: Recap = { ...recap, headline: "A quiet day in the village.", quiet: true, today: [],
  since_last_time: { items: [], empty: "Nothing new was built last session." },
  highlights: { built: [], wishes: [], visits: [], invitations: [], moments: [], prompt_changes: [],
                by_character: {} } };
const quiet: Replay = { ...replay, recap: quietRecap, moments: [], new_objects: [],
  approximate: true, max_gap_s: 3600,
  events: [events[0], ev(2, 900, "say", "kai", "Nice weather."), events[13]],
  frames: [frame(0, 0), frame(END, 0.1)],
  plan: { seconds: 15, pause_s: 2, ticks_per_s: END / 15, pauses: [] } };

const meta: Meta<typeof ReplayPlayer> = { title: "Village/ReplayPlayer", component: ReplayPlayer,
  args: { replay } };
export default meta;
type Story = StoryObj<typeof ReplayPlayer>;

export const AtNoon: Story = {};
export const MidDay: Story = { args: { initialTick: 6050 } };
export const HeldOnTodaySoFar: Story = { args: { initialTick: 12000, initialHold: "the footbridge is ready" } };
export const NormalSpeed: Story = { args: { initialTick: 900, initialMode: "x1" } };
export const EndedWithMoments: Story = { args: { initialTick: END } };
export const PlayingAMoment: Story = { args: { initialMoment: "olu" } };
export const QuietDay: Story = { args: { replay: quiet, initialTick: END } };
export const Playing: Story = { args: { autoPlay: true } };
export const OldDayApproximate: Story = { args: { initialTick: 6000,
  replay: { ...replay, approximate: true, max_gap_s: 600 } } };

const days: Day[] = [
  { session: { ...replay.session, id: "s3", day: "2026-12-03", state: "rest", length_min: 0,
               end_reason: "Rest day: this week's AI budget is 85% used" }, recap: null },
  { session: { ...replay.session, id: "s2", day: "2026-12-02", kind: "test", length_min: 8 },
    recap: quietRecap },
  { session: replay.session, recap },
];

export const RecapBusy: StoryObj<typeof RecapCard> = { name: "Recap card",
  render: () => <RecapCard recap={recap} onSeek={() => {}} /> };
export const RecapQuiet: StoryObj<typeof RecapCard> = { name: "Recap card (quiet day)",
  render: () => <RecapCard recap={quietRecap} /> };
export const Days: StoryObj<typeof DaysList> = { name: "Past days",
  render: () => <DaysList days={days} activeId="s1" /> };
export const DaysEmpty: StoryObj<typeof DaysList> = { name: "Past days (none yet)",
  render: () => <DaysList days={[]} /> };
export const DaysLoading: StoryObj<typeof DaysList> = { name: "Past days (loading)",
  render: () => <DaysList days={[]} loading /> };
