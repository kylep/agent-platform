import type { Meta, StoryObj } from "@storybook/react-vite";
import MiniRender from "./MiniRender";
import { fixtureSnapshot, fixtureTerrain } from "./village.fixtures";

const snap = fixtureSnapshot();
const meta: Meta<typeof MiniRender> = { title: "Village/MiniRender", component: MiniRender,
  args: { label: "Minimap", terrain: fixtureTerrain(), objects: snap.objects, characters: snap.characters,
          width: 192, height: 120 } };
export default meta;
type Story = StoryObj<typeof MiniRender>;

export const Minimap: Story = { args: { viewport: { x: 31, y: 21, w: 36, h: 22 } } };
export const CroppedAfter: Story = { args: { crop: { x: 37, y: 27, r: 7 }, highlight: { x: 37, y: 27 },
  width: 96, height: 66 } };
