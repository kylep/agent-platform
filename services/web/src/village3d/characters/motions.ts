import type { CastId } from './palette'

export type Motion = 'idle' | 'walk' | 'run' | 'sit' | 'sleep' | 'dig' | 'chop' | 'hammer' | 'plant' | 'pickup' | 'place' | 'look' | 'wait' | 'talk' | 'wave' | 'cheer'
export type Emotion = 'neutral' | 'happy' | 'annoyed' | 'sad' | 'curious' | 'surprised' | 'love'
export type V3 = [number, number, number]
export type Tool = 'shovel' | 'axe' | 'hammer' | 'can' | 'sprout'

/** A whole-body pose on a ~2.2 unit figure facing +z with its left at +x. Angles in radians: +x pitches forward, +y turns left, +z leans right. */
export interface Pose {
  /** figure offset and turn, pivoting at the belly */
  p: V3; r: V3
  hip: V3; hipR: V3; chest: V3; head: V3; headP: V3
  /** squash (<1) and stretch (>1) */
  sq: [number]
  hl: V3; hr: V3; hlR: V3; hrR: V3
  fl: V3; fr: V3; flR: V3; frR: V3
  tool: V3; toolR: V3; item: V3
  /** riders a motion may ask for: closed lids, ear lift, wing speed, tail wag, mouth flap */
  lid: [number]; ear: [number]; buzz: [number]; wag: [number]; talk: [number]
}
export const base = (): Pose => ({
  p: [0, 0, 0], r: [0, 0, 0], hip: [0, 0, 0], hipR: [0, 0, 0], chest: [0, 0, 0], head: [0, 0, 0], headP: [0, 0, 0], sq: [1],
  hl: [0.55, 0.5, 0.17], hr: [-0.55, 0.5, 0.17], hlR: [0, 0, 0], hrR: [0, 0, 0],
  fl: [0.21, 0.145, 0], fr: [-0.21, 0.145, 0], flR: [0, 0.12, 0], frR: [0, -0.12, 0],
  tool: [0, 0.6, 0.5], toolR: [0, 0, 0], item: [0, 0.66, 0.68],
  lid: [0], ear: [0], buzz: [0], wag: [0.35], talk: [0],
})
export const KEYS = Object.keys(base()) as (keyof Pose)[]

export interface Trait { tempo: number; waddle: number; lift: number; stride: number; bounce: number; sway: number; walk: number; run: number }
const T = (tempo: number, waddle: number, lift: number, stride: number, bounce: number, sway: number, walk: number, run: number): Trait => ({ tempo, waddle, lift, stride, bounce, sway, walk, run })
/** walk and run are ground speeds in units per second at full size. */
export const TRAIT: Record<CastId, Trait> = {
  pai: T(0.72, 0.19, 0.12, 0.22, 0.03, 0, 0.75, 1.5),
  kai: T(1.2, 0.05, 0.15, 0.24, 0.075, 0, 1.45, 3),
  olu: T(1.1, 0.07, 0.17, 0.27, 0.06, 0.2, 1.3, 2.7),
  mara: T(1.1, 0.05, 0.16, 0.25, 0.1, 0, 1.4, 3),
  ivo: T(0.78, 0.12, 0.11, 0.22, 0.03, 0, 0.95, 1.9),
  tessa: T(1.25, 0.09, 0.1, 0.19, 0.045, 0, 1.2, 2.4),
  ben: T(0.85, 0.13, 0.12, 0.24, 0.035, 0, 1.05, 2.1),
  neri: T(1.2, 0.2, 0.08, 0.14, 0.03, 0, 0.9, 1.8),
  sol: T(1.15, 0.06, 0.15, 0.24, 0.08, 0, 1.35, 2.9),
}
/** Seconds of one pass; loops repeat it, one-shots stop there. `hits` are contact moments. */
export const CLIP: Partial<Record<Motion, { dur: number; once?: boolean; hits: number[]; tool?: Tool }>> = {
  dig: { dur: 1.7, hits: [0.62, 1.22], tool: 'shovel' },
  chop: { dur: 1.25, hits: [0.62], tool: 'axe' },
  hammer: { dur: 0.72, hits: [0.36], tool: 'hammer' },
  plant: { dur: 3.4, hits: [1, 1.7, 2.1], tool: 'sprout' },
  pickup: { dur: 1.15, once: true, hits: [0.5] },
  place: { dur: 1.1, once: true, hits: [0.52] },
}

const { sin, cos, max, min, abs, PI, floor } = Math
export const TAU = PI * 2
export const clamp = (v: number, a = 0, b = 1) => min(b, max(a, v))
export const ease = (a: number, b: number, t: number) => { const x = clamp((t - a) / (b - a)); return x * x * (3 - 2 * x) }
export const pulse = (a: number, b: number, c: number, d: number, t: number) => ease(a, b, t) * (1 - ease(c, d, t))
/** Smooth keyframes: [time, value] pairs. */
export function keys(t: number, k: [number, number][]): number {
  if (t <= k[0]![0]) return k[0]![1]
  for (let i = 1; i < k.length; i++) if (t <= k[i]![0]) return k[i - 1]![1] + (k[i]![1] - k[i - 1]![1]) * ease(k[i - 1]![0], k[i]![0], t)
  return k[k.length - 1]![1]
}
/** Accelerates into the end: for strikes. */
const snap = (a: number, b: number, t: number) => { const x = clamp((t - a) / (b - a)); return x * x * x }
const mod = (a: number, b: number) => ((a % b) + b) % b
/** Move a hand (or anything) part of the way to a spot. */
const to = (v: V3, q: V3, k: number) => { for (let i = 0; i < 3; i++) v[i] = v[i]! + (q[i]! - v[i]!) * k }

export interface Ctx { id: CastId; trait: Trait; phase: number; seat: number; still: number }

function gait(o: Pose, c: Ctx, run: number) {
  const { waddle, lift, stride, bounce, sway } = c.trait, a = c.phase * TAU, k = 1 + run * 0.55
  for (const [s, f, fr, h] of [[1, o.fl, o.flR, o.hl], [-1, o.fr, o.frR, o.hr]] as [number, V3, V3, V3][]) {
    const b = s * sin(a), up = max(0, s * cos(a))
    f[2] += b * stride * k; f[1] += up ** 1.2 * lift * k + max(0, -b) * 0.04 * run
    fr[0] += -b * 0.42 * k + up * 0.25
    h[2] -= b * (0.22 + run * 0.12); h[1] += abs(b) * 0.05 + run * 0.18; h[0] += s * run * 0.03
  }
  const beat = abs(cos(a)), land = abs(sin(a))
  o.hip[1] += bounce * beat * k - 0.02
  o.p[1] += run * beat ** 1.5 * bounce * 2.2
  o.sq[0] += (beat - 0.5) * bounce * (0.9 + run)
  o.hipR[2] += sin(a) * -waddle; o.r[2] += cos(a) * waddle * 0.55
  o.hip[0] += cos(a) * waddle * 0.32
  o.chest[1] += sin(a) * 0.12 * k; o.head[1] -= sin(a) * 0.08
  o.head[2] -= cos(a) * waddle * 0.55; o.head[0] += 0.05 * sin(a * 2 - 0.9) * k - run * 0.1
  o.chest[0] += 0.05 + run * 0.2; o.hipR[0] += run * 0.08
  o.ear[0] -= run * 0.35 + 0.1 * land; o.wag[0] += 0.35
  if (sway) {
    const z = sin(a * 0.5)
    o.p[0] += z * sway; o.r[1] += cos(a * 0.5) * 0.34; o.r[2] -= z * 0.13; o.p[1] += 0.05 + 0.04 * sin(a * 1.5); o.buzz[0] = 0.75
  }
}

function idle(o: Pose, t: number, c: Ctx) {
  const w = t * c.trait.tempo
  o.hip[0] += 0.03 * sin(w * 1.1); o.hipR[2] += 0.03 * sin(w * 1.1); o.head[2] += -0.045 * sin(w * 1.1 - 0.4)
  o.head[0] += 0.025 * sin(w * 2.2 - 0.6)
  for (const [h, s] of [[o.hl, 1], [o.hr, -1]] as [V3, number][]) { h[1] += 0.02 * sin(w * 2.2 - 0.5); h[0] += s * 0.012 * sin(w * 2.2) }
}

/** Kai's habit: stop with one paw up and listen. */
function pawUp(o: Pose, k: number, t: number) {
  o.fr[1] += 0.12 * k; o.fr[2] += 0.12 * k; o.frR[0] += 0.5 * k
  o.hr[0] += 0.12 * k; o.hr[1] += (0.18 + 0.012 * sin(t * 7)) * k; o.hr[2] += 0.26 * k; o.hrR[0] -= 0.7 * k
  o.hip[0] += 0.07 * k; o.head[2] += 0.17 * k; o.ear[0] += 0.5 * k
}

function stoop(o: Pose, t: number, hit: number) {
  const pre = pulse(0, 0.12, 0.12, 0.25, t), d = pulse(0.1, hit - 0.06, hit + 0.06, hit + 0.45, t), rise = pulse(hit + 0.2, hit + 0.42, hit + 0.45, hit + 0.62, t)
  o.hip[1] -= 0.17 * d; o.hipR[0] += 0.4 * d; o.head[0] += 0.12 * d; o.sq[0] += 0.05 * pre - 0.07 * d + 0.06 * rise
  o.fl[0] += 0.06 * d; o.fr[0] -= 0.06 * d; o.hip[2] -= 0.08 * d; o.ear[0] -= 0.3 * d - rise * 0.4
  o.item = [0, 0.66 - 0.3 * d + 0.05 * rise, 0.68 + 0.06 * d]; o.hl = [0.36, 0.58 - 0.28 * d, 0.58 + 0.06 * d]; o.hr = [-0.36, 0.58 - 0.28 * d, 0.58 + 0.06 * d]
}

export const MOTION: Record<Motion, (o: Pose, t: number, c: Ctx) => void> = {
  idle(o, t, c) {
    idle(o, t, c)
    if (c.id === 'kai') pawUp(o, pulse(2.2, 2.5, 3.9, 4.2, mod(t, 6.4)), t)
    if (c.id === 'olu') { o.buzz[0] = pulse(1.6, 1.7, 2.2, 2.5, mod(t, 4.3)); o.p[1] += 0.12 * o.buzz[0] }
    if (c.id === 'pai') { const k = pulse(3, 3.6, 5, 5.6, mod(t, 7)); o.head[0] += 0.1 * k; o.hipR[1] += 0.12 * k }
  },
  walk(o, t, c) {
    gait(o, c, 0)
    if (c.still > 0.001) pawUp(o, c.still, t)
  },
  run(o, _t, c) {
    gait(o, c, 1)
    if (c.id === 'olu') { o.p[1] += 0.22; o.buzz[0] = 1 }
  },
  sit(o, t, c) {
    const k = c.seat > 0.2 ? 1 : 0
    o.p[1] += c.seat; o.hip[1] -= 0.11; o.hipR[0] -= 0.1; o.chest[0] += 0.08
    for (const [s, f, r, q] of [[1, o.fl, o.flR, 0], [-1, o.fr, o.frR, 1.9]] as [number, V3, V3, number][]) {
      const swing = sin(t * 2.4 * c.trait.tempo + q)
      f[0] += s * 0.06; f[1] += k ? 0 : 0.045; f[2] += 0.42 + k * 0.06 * swing
      r[0] += -(k ? 0.5 : 1.15) + swing * (k ? 0.3 : 0.05); r[1] += s * 0.2; r[2] += k ? 0 : -s * 0.12 * swing
    }
    o.hl = [0.44, 0.4, 0.36]; o.hr = [-0.44, 0.4, 0.36]
    o.head[2] += 0.06 * sin(t * 0.9); o.head[0] += 0.03 * sin(t * 1.7); o.hipR[2] += 0.025 * sin(t * 0.9)
  },
  sleep(o, t, c) {
    const b = sin(t * 1.5)
    if (c.id === 'pai') {
      // tucked into the shell like a loaf
      o.r[0] += 0.62; o.p = [0, -0.2, -0.05]; o.headP = [0, -0.2 + 0.012 * b, -0.12]; o.head[0] -= 0.25
      o.fl = [0.34, 0.33, 0.12]; o.fr = [-0.34, 0.33, 0.12]; o.flR[0] -= 0.6; o.frR[0] -= 0.6; o.hl = [0.5, 0.5, 0.32]; o.hr = [-0.5, 0.5, 0.32]
    } else if (c.id === 'kai') {
      // folded up round the tail
      MOTION.sit(o, 0, { ...c, seat: 0 })
      o.hipR[2] -= 0.12; o.chest[0] += 0.2; o.head[0] += 0.02 + 0.02 * b; o.head[2] += 0.32; o.headP = [0.06, -0.14, 0.02]; o.hl = [0.3, 0.4, 0.44]; o.hr = [-0.24, 0.38, 0.46]
    } else {
      o.r[0] -= 1.4; o.r[2] += 0.05; o.p = [0, -0.02, 0.35]; o.head[0] += 0.12; o.head[2] += 0.16
      o.hl = [0.34, 0.62, 0.4 + 0.015 * b]; o.hr = [-0.34, 0.62, 0.4 + 0.015 * b]; o.fl[0] += 0.05; o.fr[0] -= 0.05; o.flR[1] += 0.35; o.frR[1] -= 0.35
    }
    o.lid[0] = 1; o.wag[0] = 0; o.ear[0] = -0.35; o.sq[0] += 0.022 * b
  },
  dig(o, t) {
    // plant, stamp, lever up, fling
    const u = mod(t, 1.7), fling = pulse(1, 1.2, 1.3, 1.6, u), stamp = pulse(0.62, 0.72, 0.8, 0.95, u)
    const down = keys(u, [[0, 0], [0.3, -0.35], [0.45, -0.35], [0.62, 1], [0.95, 1], [1.12, 0.25], [1.25, -0.6], [1.45, -0.5], [1.7, 0]])
    o.tool = [-0.08 + fling * 0.24, 0.62 - 0.17 * max(0, down) + fling * 0.12 - min(0, down) * 0.1, 0.66 + 0.02 * down]
    o.toolR = [-0.68 + down * 0.14 - fling * 0.62, fling * 0.75, -0.16 + fling * 0.25]
    o.hipR[0] += 0.1 + 0.16 * max(0, down); o.hip[1] -= 0.06 * max(0, down); o.hipR[1] += fling * 0.5; o.chest[1] += fling * 0.3
    o.head[0] += 0.12 * down; o.sq[0] += 0.05 * -down + 0.05 * fling
    o.fr[1] += stamp * 0.12 + pulse(0.45, 0.58, 0.6, 0.66, u) * 0.18; o.fr[2] += 0.1 * pulse(0.4, 0.6, 0.95, 1.2, u); o.fl[2] -= 0.08
  },
  chop(o, t) {
    // wind up over the right side, whip across, bite, wrench free
    const u = mod(t, 1.25), back = ease(0, 0.4, u) * (1 - snap(0.46, 0.62, u)), hit = snap(0.46, 0.62, u) * (1 - ease(0.82, 1.2, u))
    const jolt = pulse(0.61, 0.63, 0.66, 0.85, u), hold = pulse(0.3, 0.42, 0.44, 0.5, u), a = -1.15 * back + 0.35 * hit - hold * 0.12
    o.hipR[1] += a * 0.55; o.chest[1] += a * 0.55; o.head[1] -= a * 0.85
    o.tool = [-0.44 * back + 0.02, 0.66 + 0.2 * back + 0.02 * jolt, 0.62 - 0.14 * back]
    o.toolR = [0.35 - 0.5 * back + 0.95 * hit + 0.02 * jolt * sin(u * 90), -0.4 + 0.2 * hit, 0.75 * back - 0.2 * (1 - back) + 0.1 * hit]
    o.hip[0] += -0.07 * back + 0.05 * hit; o.hip[1] -= 0.05 * hit + 0.03 * back; o.p[2] += 0.05 * hit
    o.fl[2] += 0.16; o.fr[2] -= 0.12; o.fl[0] += 0.05; o.fr[0] -= 0.06; o.flR[1] += 0.2
    o.sq[0] += 0.06 * back - 0.09 * jolt; o.head[0] += 0.1 * jolt; o.ear[0] -= 0.5 * jolt; o.lid[0] = 0.55 * jolt
  },
  hammer(o, t) {
    const u = mod(t, 0.72), up = ease(0, 0.24, u) * (1 - snap(0.26, 0.36, u)) + ease(0.42, 0.72, u) * 0.18, jolt = pulse(0.35, 0.37, 0.4, 0.55, u)
    o.tool = [-0.36, 0.5 + 0.36 * up, 0.62 - 0.05 * up]; o.toolR = [1.25 - 1.55 * up, 0.18, 0.05]
    o.hl = [0.34, 0.42, 0.56]; o.hipR[0] += 0.12 - 0.08 * up; o.chest[1] += -0.16 + 0.14 * up
    o.head[0] += 0.16 - 0.06 * up + 0.05 * jolt; o.head[1] -= 0.12
    o.hip[1] -= 0.05 + 0.03 * jolt; o.sq[0] += 0.04 * up - 0.05 * jolt; o.fl[2] += 0.08; o.fr[2] -= 0.06; o.ear[0] -= 0.25 * jolt; o.lid[0] = 0.4 * jolt
  },
  plant(o, t) {
    // kneel, tuck the sprout in, pat pat, then a pleased little hop
    const u = mod(t, 3.4), d = pulse(0, 0.7, 2.4, 2.9, u), pat = u > 1.4 && u < 2.3 ? abs(sin(((u - 1.4) / 0.4) * PI)) : 0, set = ease(0.6, 1, u)
    o.hip[1] -= 0.16 * d; o.hipR[0] += 0.42 * d; o.chest[0] += 0.12 * d; o.head[0] += 0.1 * d; o.hip[2] -= 0.08 * d
    o.fl[2] += 0.14 * d; o.fr[2] -= 0.2 * d; o.frR[0] += 0.7 * d; o.fr[1] += 0.04 * d
    o.tool = [0, 0.62 - 0.3 * set, 0.58 + 0.12 * set]
    o.hl = [0.24 + 0.05 * pat, 0.64 - 0.26 * d + 0.13 * pat, 0.58 + 0.08 * d]; o.hr = [-0.24 - 0.05 * pat, 0.64 - 0.26 * d + 0.13 * pat, 0.58 + 0.08 * d]
    const joy = pulse(2.6, 2.85, 3, 3.35, u)
    o.p[1] += 0.12 * sin(clamp((u - 2.75) / 0.4) * PI); o.sq[0] += 0.05 * joy - 0.04 * d; o.wag[0] += joy; o.ear[0] += joy * 0.5
  },
  pickup(o, t) { stoop(o, t, 0.5) },
  place(o, t) { stoop(o, t, 0.52) },
  look(o, t, c) {
    idle(o, t, c)
    const a = keys(mod(t, 5.6), [[0, 0], [0.5, 0.75], [1.9, 0.75], [2.4, -0.1], [2.9, -0.75], [4.4, -0.75], [5, 0], [5.6, 0]])
    o.hipR[1] += a * 0.35; o.chest[1] += a * 0.3; o.head[1] += c.id === 'olu' ? a * 0.1 : a * 0.35; o.chest[0] += 0.08; o.ear[0] += 0.6
    if (c.id === 'olu') { o.tool = [-0.27, 1.5, 0.74]; o.hr = [-0.46, 1.2, 0.72]; o.hl = [0.5, 0.5, 0.25]; o.head[2] -= 0.08; o.fr[2] += 0.1 }
    else if (c.id === 'kai') { pawUp(o, 0.8, t); o.head[2] += 0.08 * sin(t * 1.3) }
    else { o.hr = [-0.62, 1.22, 0.5]; o.hrR = [0.2, 0, 0.5]; o.fl[2] += 0.08 }
    o.sq[0] += 0.03
  },
  wait(o, t, c) {
    // weight on one hip, foot tapping, glancing around
    const flip = keys(mod(t, 7), [[0, 1], [3, 1], [3.5, -1], [6.5, -1], [7, 1]]), tap = max(0, sin(t * 6)) * ease(0.4, 0.8, mod(t, 3.5))
    o.hip[0] += 0.07 * flip; o.hipR[2] += 0.09 * flip; o.head[2] -= 0.1 * flip; o.head[1] += 0.28 * sin(t * 0.7) * ease(0, 1, t)
    const f = flip > 0 ? o.frR : o.flR
    f[0] -= 0.42 * tap * abs(flip)
    o.hl = [0.36, 0.42, 0.42]; o.hr = c.id === 'olu' ? [-0.58, 0.46, 0.05] : [-0.36, 0.42, 0.42]; o.sq[0] += 0.01 * sin(t * 2)
  },
  talk(o, t, c) {
    const w = t * (0.8 + c.trait.tempo * 0.5), a = sin(w * 3.1) * sin(w * 1.3 + 1), b = sin(w * 2.7 + 2) * sin(w * 1.1)
    o.talk[0] = sin(w * 1.4) > -0.85 ? clamp(0.5 + 0.6 * sin(w * 13) * sin(w * 4.3 + 1) + 0.25 * sin(w * 21)) : 0
    o.hl = [0.5 + 0.08 * a, 0.68 + 0.17 * a, 0.42]; o.hr = [-0.5 - 0.08 * b, 0.68 + 0.17 * b, 0.42]; o.hlR[0] -= 0.4; o.hrR[0] -= 0.4
    o.head[0] += 0.09 * sin(w * 3.4) - 0.03; o.head[2] += 0.09 * sin(w * 1.7); o.head[1] += 0.08 * sin(w * 1.2)
    o.hip[1] += 0.015 * abs(sin(w * 3.4)); o.sq[0] += 0.02 * sin(w * 6.8); o.ear[0] += 0.2; o.wag[0] += 0.3
  },
  wave(o, t, c) {
    const k = ease(0, 0.28, t), a = sin(t * 9.5)
    o.hl = [0.55 + (0.36 + 0.13 * a) * k, 0.5 + 0.62 * k - abs(a) * 0.03, 0.17 + 0.22 * k]; o.hlR[2] = (0.5 - 0.5 * a) * k
    o.hipR[2] -= 0.08 * k; o.head[2] -= (0.13 + 0.03 * a) * k; o.hip[0] -= 0.05 * k; o.hip[1] += 0.03 * abs(sin(t * 4.75))
    o.sq[0] += 0.05 * pulse(0.15, 0.3, 0.32, 0.6, t) - 0.05 * pulse(0, 0.08, 0.1, 0.2, t); o.ear[0] += 0.6 * k; o.wag[0] += k
    if (c.id === 'olu') { o.buzz[0] = k; o.p[1] += 0.1 * k }
  },
  cheer(o, t, c) {
    // crouch, spring, hang, land with a squash
    const T0 = 0.78 / (0.65 + c.trait.tempo * 0.35), u = mod(t, T0) / T0, fly = clamp((u - 0.22) / 0.62), h = 4 * fly * (1 - fly)
    const crouch = pulse(0, 0.12, 0.14, 0.24, u) + pulse(0.82, 0.88, 0.92, 1, u) * 0.8, k = ease(0, 0.2, t)
    const big = c.id === 'pai' || c.id === 'ivo' ? 0.2 : c.id === 'olu' ? 0.5 : 0.36, n = floor(t / T0) % 2 ? 1 : -1
    o.p[1] += h * big; o.sq[0] += -0.13 * crouch + 0.09 * h; o.hip[1] -= 0.07 * crouch
    const y = 0.72 + 0.42 * k + 0.14 * h - 0.2 * crouch, x = 0.84 - 0.05 * h
    o.hl = [x, y, 0.28]; o.hr = [-x, y, 0.28]; o.hlR[2] = 0.7; o.hrR[2] = -0.7
    o.fl[0] += 0.06 * h; o.fr[0] -= 0.06 * h; o.flR[0] += 0.5 * h; o.frR[0] += 0.5 * h; o.fl[1] += 0.03 * h; o.fr[1] += 0.03 * h
    o.head[0] -= 0.13 * k; o.head[2] += 0.12 * n * h; o.r[2] += 0.06 * n * h; o.ear[0] += 0.5 * h - 0.3; o.wag[0] += 1.2; o.buzz[0] = 1
  },
}

/** How a mood shows on the face. joy swaps the eyes for closed happy arcs. */
export interface Face { lid: number; tilt: number; joy: number; eye: number; browY: number; browR: number; blush: number; mouth: 'smile' | 'frown' | 'flat' | 'open' | 'o' }
const F = (o: Partial<Face>): Face => ({ lid: 0, tilt: 0, joy: 0, eye: 1, browY: 0, browR: 0.1, blush: 1, mouth: 'smile', ...o })
export const FACE: Record<Emotion, Face> = {
  neutral: F({}),
  happy: F({ joy: 1, mouth: 'open', browY: 0.03, blush: 1.15 }),
  annoyed: F({ lid: 0.46, tilt: 0.3, browY: -0.05, browR: -0.5, mouth: 'flat', blush: 0.8 }),
  sad: F({ lid: 0.26, tilt: -0.34, browY: 0.02, browR: 0.6, mouth: 'frown', eye: 1.04 }),
  curious: F({ eye: 1.1, browY: 0.05, browR: 0.2, mouth: 'o' }),
  surprised: F({ eye: 1.24, browY: 0.08, browR: 0.1, mouth: 'o' }),
  love: F({ joy: 1, mouth: 'smile', blush: 1.35, browY: 0.02 }),
}

/** Ear, tail, wing and shell drive. Ear angles are for the figure's left side and get mirrored. */
export interface Drive { ear: V3; tail: V3; wagAmp: number; wagHz: number; wing: number; droop: number; cross: number; shell: number; watch: number }
export const drive = (): Drive => ({ ear: [0, 0, 0], tail: [0, 0, 0], wagAmp: 0, wagHz: 1.4, wing: 0, droop: 0, cross: 0, shell: 0, watch: 0 })

/** Acting on top of the motion. `full` is 1 when the body is free (standing about), 0 when it is busy. */
export function act(e: Emotion, t: number, o: Pose, d: Drive, c: Ctx, full: number) {
  const id = c.id
  if (e === 'happy') {
    d.ear = [-0.12, 0, -0.16]; d.wagAmp = 0.5; d.wagHz = 2.6; o.head[0] -= 0.06 * full
    if (id === 'pai') {
      const u = mod(t, 4.2), w = pulse(0, 0.15, 1.1, 1.5, u), n = pulse(1.5, 2, 3.4, 3.9, u)
      d.shell = w; o.hipR[1] += 0.13 * sin(t * 15) * w * full; o.hip[0] += 0.03 * sin(t * 15 + 1) * w * full; o.sq[0] -= 0.03 * w * full
      o.head[0] += (0.17 + 0.17 * sin((u - 1.5) * TAU * 0.62 - 1.2)) * n * full
    } else if (id === 'olu') {
      const u = mod(t, 4.4), a = ease(0.32, 1.25, u), k = pulse(0.25, 0.45, 1.1, 1.35, u), pre = pulse(0, 0.18, 0.2, 0.34, u), land = pulse(1.28, 1.36, 1.4, 1.62, u)
      d.wing = 1
      o.r[0] -= u < 1.3 ? a * TAU * full : 0; o.p[1] += (0.75 * k + 0.45 * sin(a * PI) + 0.05 * abs(sin(t * 3))) * full; o.p[2] -= 0.35 * sin(a * TAU) * full
      o.sq[0] += (-0.13 * pre + 0.05 * k - 0.1 * land) * full
      for (const h of [o.hl, o.hr]) { h[1] += 0.3 * k * full; h[0] += Math.sign(h[0]) * 0.18 * k * full }
    } else {
      const u = mod(t, id === 'kai' ? 2.4 : 2), f = clamp((u - 0.16) / 0.36), h = 4 * f * (1 - f), pre = pulse(0, 0.1, 0.12, 0.2, u) + pulse(0.5, 0.56, 0.58, 0.72, u) * 0.8
      o.p[1] += h * (id === 'ivo' || id === 'ben' ? 0.14 : 0.26) * full; o.sq[0] += (0.07 * h - 0.1 * pre) * full; o.head[2] += 0.1 * sin(t * 2.6) * full
      for (const x of [o.hl, o.hr]) { x[1] += (0.12 + 0.2 * h) * full; x[0] += Math.sign(x[0]) * 0.1 * full }
      if (id === 'kai') { d.wagAmp = 0.75; d.wagHz = 1.5; d.ear = [-0.2, 0, -0.22] }
    }
  } else if (e === 'annoyed') {
    o.wag[0] = 0; o.head[0] += 0.08 * full
    if (id === 'pai') {
      // half into the shell; up comes the watch, tap, tap; then the stare
      const u = mod(t, 5.6), q = pulse(0, 0.35, 5, 5.5, u) * full, k = pulse(0.7, 1.15, 3, 3.5, u) * full
      const tap = (pulse(1.4, 1.5, 1.52, 1.66, u) + pulse(1.8, 1.9, 1.92, 2.06, u)) * full
      o.headP[1] -= 0.27 * q; o.headP[2] -= 0.2 * q; o.sq[0] -= 0.04 * q; o.hip[1] -= 0.03 * q; d.shell = -0.25 * q; d.watch = k
      to(o.hl, [0.27, 0.42, 0.7], k); to(o.hr, [-0.3, 0.6, 0.62], k)
      o.hr[0] += 0.34 * tap; o.hr[1] -= 0.05 * tap; o.hr[2] += 0.12 * tap; o.head[0] += 0.2 * k - 0.04 * tap - 0.12 * (q - k)
    } else if (id === 'kai') {
      d.ear = [-0.75, 0.3, 1]; d.tail = [0.1, 0.5 * sin(t * 1.7), 0.35 * sin(t * 1.7 - 0.6)]; o.head[2] += 0.05 * full
      o.hl[2] -= 0.12 * full; o.hr[2] -= 0.12 * full
    } else if (id === 'olu') {
      d.droop = 1; d.cross = 1; o.head[2] += 0.06 * full; o.hl[1] -= 0.05 * full; o.hr[1] -= 0.05 * full; o.buzz[0] = 0
    } else {
      d.ear = [-0.4, 0, 0.55]; to(o.hl, [0.52, 0.46, -0.02], full); to(o.hr, [-0.52, 0.46, -0.02], full)
      o.frR[0] -= 0.45 * max(0, sin(t * 9)) * full; o.head[1] += 0.12 * full
    }
  } else if (e === 'sad') {
    d.ear = [0.12, 0, 0.75]; d.droop = 0.8; o.wag[0] = 0; d.tail = [0.35, 0, 0]
    o.head[0] += 0.2 * full + 0.02 * sin(t * 1.3); o.head[2] += 0.07 * sin(t * 0.8) * full; o.chest[0] += 0.09 * full; o.sq[0] -= 0.035 * full; o.headP[1] -= 0.04 * full
    o.hl[0] -= 0.08 * full; o.hr[0] += 0.08 * full; o.hl[1] -= 0.06 * full; o.hr[1] -= 0.06 * full
    if (id === 'pai') o.headP[2] -= 0.08 * full
  } else if (e === 'curious') {
    const s = keys(mod(t, 4), [[0, 0], [0.4, 1], [1.8, 1], [2.2, -1], [3.6, -1], [4, 0]])
    d.ear = [-0.05, 0, -0.18 * s]; o.ear[0] += 0.5; o.head[2] += 0.24 * s * full; o.chest[0] += 0.12 * full; o.headP[2] += 0.05 * full; o.hl[2] += 0.12 * full; o.hr[2] += 0.12 * full
  } else if (e === 'surprised') {
    const j = clamp((t - 0.06) / 0.34), h = 4 * j * (1 - j), k = ease(0, 0.1, t), w = k * full * (1 - ease(1.1, 2, t) * 0.6)
    d.ear = [0, 0, -0.16 * k]; d.wing = h; o.ear[0] += k; o.p[1] += 0.26 * h * full; o.sq[0] += (0.13 * h - 0.1 * pulse(0.38, 0.44, 0.46, 0.65, t)) * full; o.head[0] -= 0.12 * w
    to(o.hl, [0.66, 0.92, 0.36], w); to(o.hr, [-0.66, 0.92, 0.36], w)
  } else if (e === 'love') {
    d.ear = [0, 0, 0.12]; d.wagAmp = 0.5; d.wagHz = 1.6; d.wing = 0.35
    o.hipR[2] += 0.09 * sin(t * 2.6) * full; o.hip[0] += 0.04 * sin(t * 2.6) * full; o.head[2] += 0.13 * sin(t * 2.6 - 0.5) * full; o.head[0] -= 0.03 * full
    to(o.hl, [0.15, 0.7, 0.6], full); to(o.hr, [-0.15, 0.7, 0.6], full)
  }
}
