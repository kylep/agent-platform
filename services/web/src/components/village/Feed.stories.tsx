import type { Meta, StoryObj } from "@storybook/react-vite";
import Feed from "./Feed";
import { fixtureEvents } from "./village.fixtures";

const NOW = Date.parse("2026-12-08T17:30:00Z");
const names = { pai: "Pai", kai: "Kai", olu: "Olu", r1: "Pip", r2: "Moss" };
const faces = { pai: "🌻", kai: "🎈", olu: "🦊", r1: "🐳", r2: "🌱" };

const meta: Meta<typeof Feed> = { title: "Village/Feed", component: Feed,
  args: { events: fixtureEvents(NOW).reverse(), nowMs: NOW, names, faces, onFocus: () => {} } };
export default meta;
type Story = StoryObj<typeof Feed>;

export const SessionSoFar: Story = {};
export const Empty: Story = { args: { events: [] } };
