import { type SimOptions, VillageSim } from "./sim.ts";

export const createSim = (terrain: string[], opts?: SimOptions) => new VillageSim(terrain, opts);
export { createRecordingPlayer, createReplay, parseRecording } from "./replay.ts";
export type { RawReplay, Recorded, ReplayDriver, ReplayOptions } from "./replay.ts";
export type { RawEvent, RawFrame, RawSession, RawState } from "./data.ts";
export type { SimOptions, VillageSim } from "./sim.ts";
export { FOOTPRINT } from "./layout.ts";
