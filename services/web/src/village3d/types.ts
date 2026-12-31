// The shared contract between the simulation (what is happening), the world
// (what it looks like), the effects and the camera director.
//
// World space: one unit is one tile. Tile (x, y) has its centre at
// (x - 31.5, height, y - 19.5); +x is east, +z is south, +y is up.
import type { Object3D, Vector3 } from "three";

export const MAP_W = 64;
export const MAP_H = 40;
export const tileX = (x: number) => x - (MAP_W - 1) / 2;
export const tileZ = (y: number) => y - (MAP_H - 1) / 2;

export type Material = "wood" | "reeds" | "stone" | "seeds" | "clay" | "rope";
export type Motion =
  | "idle" | "walk" | "run" | "sit" | "sleep" | "dig" | "chop" | "hammer" | "plant"
  | "pickup" | "place" | "look" | "wait" | "talk" | "wave" | "cheer";
export type Emotion = "neutral" | "happy" | "annoyed" | "sad" | "curious" | "surprised" | "love";

/** A picture shown above a head. Never words. */
export type Icon =
  | Material | "heart" | "idea" | "question" | "exclaim" | "annoyed" | "sweat" | "note" | "sleep"
  | "hourglass" | "check" | "cross" | "carrot" | "sprout" | "rain" | "hammer" | "saw" | "tree"
  | "bench" | "shelter" | "chest" | "handcart" | "drying_rack" | "garden_bed" | "ornament"
  | "footbridge" | "gate" | "chat" | "flag" | "sun" | "eye" | "star" | "gift" | "prize" | "party";

export interface ActorView {
  id: string;
  kind: "character" | "resident";
  x: number;            // world units, already smoothed along a walkable path
  z: number;
  heading: number;      // radians, 0 faces +z (towards the camera's default side)
  speed: number;        // units per second
  motion: Motion;
  emotion: Emotion;
  carry: Material | null;
  /** What they want or are waiting for, as a picture; null hides the bubble. */
  want: { icon: Icon; mood: "want" | "waiting" | "talking" } | null;
  lookAt: { x: number; z: number } | null;
  asleep: boolean;
}

export interface ObjectView {
  id: string;
  kind: string;
  x: number;            // laid out so objects sharing a tile stand side by side
  z: number;
  rotation: number;
  ready: boolean;
  slots: { m: Material | null; filled: boolean }[];
  colour: string | null;
  /** The shared build everyone starts the day with. */
  centrepiece: boolean;
  /** A theme read from the caption: Kai's miniature village, Olu's guess flags. */
  theme: "tiny" | "flag" | null;
  /**
   * Which build this is, from its caption: "job_board", "tiny_bakery", "lantern_tower",
   * "star_chart_table"... null when a player made up something of their own.
   */
  design: string | null;
  /** The caption's words in lower case, so an invented build can hint at what it is. */
  words: string[];
  /** Holds a rare find, or is lit up for the finale. */
  special: boolean;
  lit: boolean;
  cracked: boolean;
  broken: boolean;
  /** 0 = just planted, 1 = ripe; null = nothing planted. */
  growth: number | null;
  rackLoad: number;
}

/** Something that just happened and deserves a visible moment. */
export interface Cue {
  type:
    | "pickup" | "drop" | "piece_placed" | "project_started" | "built" | "harvest" | "ripe" | "planted"
    | "meet" | "talk" | "invite" | "accepted" | "declined" | "blocked" | "failed" | "refused"
    | "guess" | "guess_right" | "guess_wrong" | "idea" | "tool_broken" | "repaired" | "wish"
    | "wish_granted" | "gift" | "prize" | "act" | "party" | "rain_soon" | "rain_start" | "rain_stop" | "moment" | "open" | "close";
  at: number;           // simulation seconds
  actor: string | null;
  other?: string | null;
  object?: string | null;
  icon?: Icon;
  x: number;
  z: number;
  /** 0 to 1: how much the camera should care. */
  interest: number;
}

export interface SceneModel {
  time: number;         // simulation seconds, smooth
  actors: ActorView[];
  objects: ObjectView[];
  loose: { id: string; m: Material; x: number; z: number; special: boolean; design: string | null }[];
  sources: { id: string; kind: string; x: number; z: number; fullness: number }[];
  flags: { id: string; actor: string; x: number; z: number; state: "waiting" | "right" | "wrong" }[];
  paths: { x: number; z: number }[];
  bridge: boolean;
  raining: boolean;
  wetness: number;      // 0 to 1
  /** The day's shape: building together, own projects, then the tour and party. */
  act: "opening" | "middle" | "finale" | null;
  live: boolean;        // false between sessions: everyone relaxes or sleeps
  cues: Cue[];          // new since the previous call, each delivered once
}

export interface Ground {
  heightAt(x: number, z: number): number;
}

export interface FxLayer {
  root: Object3D;
  update(dt: number, model: SceneModel, camera: { position: Vector3 }, headOf: (actor: string) => Vector3 | null): void;
  dispose(): void;
}
