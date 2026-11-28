import type { Meta, StoryObj } from "@storybook/react-vite";
import ChangesPanel, { TrialTags, type VChange } from "./ChangesPanel";

const meta: Meta<typeof ChangesPanel> = { title: "Village/ChangesPanel", component: ChangesPanel,
  args: { onUndo: async () => {} } };
export default meta;
type Story = StoryObj<typeof ChangesPanel>;

const base: Omit<VChange, "id" | "state" | "kind"> = {
  agent: "pai", session_id: "s1", note: null, agent_version: 7, in_force: false,
  section_before: "I carry wood first, then reeds.", section_after: "I fetch reeds early.",
  created_at: "2026-11-28T17:40:00Z", applied_at: "2026-11-28T18:00:05Z", core_words: [],
  later_undoable: 0, clip: null, clip_label: "written away from play",
};

const changes: VChange[] = [
  { ...base, id: "c4", agent: "olu", kind: "trial", state: "pending", agent_version: null,
    applied_at: null, note: "slower walks", section_before: "", section_after: "I walk slowly." },
  { ...base, id: "c3", kind: "permanent", state: "applied", in_force: true, later_undoable: 0,
    clip: { label: "one moment, not proof", sentence: "the reeds ran out at the dock", tick: 4120,
      events: [{ seq: 1, tick: 4118, kind: "say", actor: "pai", public_text: "No reeds left." },
               { seq: 2, tick: 4121, kind: "step_blocked", actor: "pai",
                 public_text: "Pai is waiting for reeds" }] },
    clip_label: "one moment, not proof" },
  { ...base, id: "c2", agent: "kai", kind: "trial", state: "renewed", in_force: true,
    note: "carving at night", core_words: ["focus"], later_undoable: 1,
    section_before: "I protect Kyle's focus.", section_after: "I carve names all day." },
  { ...base, id: "c1", kind: "trial", state: "lapsed", note: "racing the rain" },
  { ...base, id: "c0", kind: "permanent", state: "superseded" },
];

export const WithChanges: Story = { args: { changes } };
export const CoreWordsFlagged: Story = { args: { changes: [changes[2]] } };
export const OnlyFolded: Story = { args: { changes: changes.slice(3) } };
export const FoldedExpanded: Story = { args: { changes, initialShowFolded: true } };
export const Failed: Story = { args: { changes: [
  { ...base, id: "c5", kind: "permanent", state: "failed", agent_version: null, applied_at: null,
    reason: "not applied: the prompt's how-I-play markers are malformed" }] } };
export const ConfirmUndo: Story = { args: { changes, initialAsking: "c2" } };
export const ConfirmCancel: Story = { args: { changes, initialAsking: "c4" } };
export const Empty: Story = { args: { changes: [] } };
export const Loading: Story = { args: { changes: [], loading: true } };

export const Trials: StoryObj<typeof TrialTags> = {
  render: () => <TrialTags trials={[
    { agent: "olu", change_id: "c4", has_clip: true, tag: "Olu is trying slower walks" },
    { agent: "kai", change_id: "c2", has_clip: false, tag: "Kai is trying carving at night" },
  ]} />,
};

export const TrialsLongText: StoryObj<typeof TrialTags> = {
  render: () => <TrialTags trials={[
    { agent: "olu", change_id: "c6", has_clip: true,
      tag: "Olu is trying to walk the long way round the pond every morning so the reeds " +
           "near the dock get a rest before the afternoon harvest" },
    { agent: "pai", change_id: "c7", has_clip: false, tag: "Pai is trying a new way to play" },
  ]} />,
};
