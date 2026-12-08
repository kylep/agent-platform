import type { Meta, StoryObj } from "@storybook/react-vite";
import MapCanvas, { type VCharacter } from "./MapCanvas";
import { fixtureSnapshot, fixtureTerrain } from "./village.fixtures";

const meta: Meta<typeof MapCanvas> = { title: "Village/MapCanvas", component: MapCanvas };
export default meta;
type Story = StoryObj<typeof MapCanvas>;

const snap = fixtureSnapshot();
const world = { map: snap.map, terrain: fixtureTerrain(), characters: snap.characters as VCharacter[],
  residents: snap.residents as VCharacter[], objects: snap.objects, sources: snap.sources, places: snap.places };

export const WholeVillage: Story = { args: { ...world, view: { x: 32, y: 20, zoom: 1 } } };
export const FollowingAProject: Story = { args: { ...world, view: { x: 31, y: 21, zoom: 1.8 }, follow: "pai" } };
export const ZoomedOnAPiece: Story = { args: { ...world, view: { x: 30, y: 21, zoom: 3.6 }, zoomOn: "o-bench", follow: "pai" } };
export const Speaking: Story = { args: { ...world, view: { x: 31, y: 18, zoom: 1.8 },
  speech: { pai: "Kai, could you spare a rope? The bench is nearly done." } } };
export const Empty: Story = { args: { characters: [], objects: [], terrain: fixtureTerrain() } };
