// The raw shapes the simulation reads: GET /api/village/state, the stream's
// `session`, `event` and `frame` messages, and /api/village/replay frames.
// Everything newer than the first release is optional, and unknown values pass.

export const TICK_HZ = 4;

export type Tile = [number, number];
export interface RawStep { op?: string | null; target?: string | null; say?: string | null;
  state?: string | null; blocked_reason?: string | null }
export interface RawActor { id: string; name?: string | null; kind?: string | null; x: number; y: number;
  now?: string | null; say?: string | null; steps?: RawStep[] | null; blocked_reason?: string | null;
  thinking?: boolean | null; role?: string | null; carry?: string[] | null; cart?: boolean | null }
export interface RawObject { id: string; kind?: string | null; name?: string | null; x: number; y: number;
  ready?: boolean | null; filled?: number | null; size?: number | null;
  slots?: { m?: string | null; filled?: boolean | null }[] | null;
  cracked?: boolean | null; broken?: boolean | null;
  decor?: { facing?: string | null; colour?: string | null } | null;
  crop?: { ripe_at: number; planted_at?: number | null } | null;
  rack?: { load?: number | null; done_at?: number | null } | null;
  centrepiece?: boolean | null; special?: string | null }
export interface RawSource { id: string; kind?: string | null; material?: string | null; x: number; y: number;
  amount?: number | null }
export interface RawLoose { id: string; m?: string | null; x: number; y: number; special?: string | null }
export interface RawWorld { tick?: number | null; characters?: RawActor[] | null; residents?: RawActor[] | null;
  objects?: RawObject[] | null; sources?: RawSource[] | null; loose?: RawLoose[] | null;
  projects?: { id: string; object_id?: string | null; state?: string | null }[] | null;
  paths?: number[][] | null; bridge?: number[][] | null; places?: Record<string, number[]> | null;
  weather?: { raining?: boolean | null; wetness?: number | null } | null;
  show?: { act?: string | null; centrepiece?: string | null; celebrating?: boolean | null } | null }
export interface RawSession { id?: string; state?: string | null }
export interface RawState { session?: RawSession | null;
  snapshot?: { tick?: number | null; frame_tick?: number | null; state?: RawWorld | null } | null;
  rules?: { players?: string[] | null } | null; terrain?: string[] | null }
export interface RawFrame { session_id?: string; tick: number; characters?: RawActor[] | null;
  residents?: RawActor[] | null; objects?: RawObject[] | null; weather?: RawWorld["weather"];
  loose?: RawLoose[] | null; sources?: Record<string, number | null> | RawSource[] | null; paths?: number[][] | null }
export interface RawEvent { seq: number; tick: number; kind: string; actor?: string | null;
  subjects?: string[] | null; public_text?: string | null; data?: Record<string, unknown> | null;
  superseded?: boolean | null;
  /** Set by the replay: the thing changes, but nobody had time to be seen doing it. */
  mute?: boolean }

/** A stable small number for an id, so choices differ per actor but never per run. */
export function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  h ^= h >>> 15;
  return (Math.imul(h, 2246822507) ^ (h >>> 13)) >>> 0;
}
export const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
/** The shortest signed turn from angle `a` to angle `b`. */
export function turn(a: number, b: number): number {
  const d = (b - a) % (Math.PI * 2);
  return d > Math.PI ? d - Math.PI * 2 : d < -Math.PI ? d + Math.PI * 2 : d;
}
/** "o2" before "o10". */
export function byId(a: { id: string }, b: { id: string }): number {
  const n = (s: string) => Number(/\d+$/.exec(s)?.[0] ?? 0);
  return n(a.id) - n(b.id) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}
