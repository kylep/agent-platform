import type { Meta, StoryObj } from "@storybook/react-vite";
import Card, { Cast } from "./Card";
import type { VCharacter } from "./MapCanvas";
import { fixtureSnapshot } from "./village.fixtures";

const characters = fixtureSnapshot().characters as VCharacter[];
const plans = { pai: "Finish the bench so everyone has a place to sit",
                kai: "Get a footbridge across the stream before the rain" };
const noop = () => {};

const meta: Meta<typeof Card> = { title: "Village/Card", component: Card,
  args: { characters, plans, onFollow: noop, onWatchAll: noop, onClose: noop } };
export default meta;
type Story = StoryObj<typeof Card>;

export const WithPlans: Story = {};
export const NothingSaidYet: Story = { args: { plans: {} } };
export const NobodyHereYet: Story = { args: { characters: [], plans: {} } };
export const TheCast: Story = {
  render: () => <Cast characters={characters} plans={plans} followed="pai" onFollow={noop} />,
};
