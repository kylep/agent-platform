import type { Meta, StoryObj } from "@storybook/react-vite";
import SinceLastTime from "./SinceLastTime";
import { fixtureSince, fixtureTerrain } from "./village.fixtures";

const meta: Meta<typeof SinceLastTime> = { title: "Village/SinceLastTime", component: SinceLastTime,
  args: { strip: fixtureSince, terrain: fixtureTerrain(), onGo: () => {}, onHide: () => {} } };
export default meta;
type Story = StoryObj<typeof SinceLastTime>;

export const TwoThingsBuilt: Story = {};
export const NothingNew: Story = { args: { strip: { items: [], empty: null } } };
