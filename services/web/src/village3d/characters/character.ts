import * as THREE from 'three'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { clone } from 'three/examples/jsm/utils/SkeletonUtils.js'
import benUrl from '../assets/characters/ben.glb?url'
import ivoUrl from '../assets/characters/ivo.glb?url'
import kaiUrl from '../assets/characters/kai.glb?url'
import kitUrl from '../assets/characters/kit.glb?url'
import maraUrl from '../assets/characters/mara.glb?url'
import neriUrl from '../assets/characters/neri.glb?url'
import oluUrl from '../assets/characters/olu.glb?url'
import paiUrl from '../assets/characters/pai.glb?url'
import solUrl from '../assets/characters/sol.glb?url'
import tessaUrl from '../assets/characters/tessa.glb?url'
import { Glyphs, type GlyphKind } from './glyphs'
import { dress, wingMaterial } from './materials'
import { act, base, clamp, CLIP, drive, ease, FACE, KEYS, MOTION, TAU, TRAIT, type Ctx, type Drive, type Emotion, type Face, type Motion, type Pose, type Tool, type V3 } from './motions'
import type { CastId } from './palette'

const URLS: Record<CastId, string> = { pai: paiUrl, kai: kaiUrl, olu: oluUrl, mara: maraUrl, ivo: ivoUrl, tessa: tessaUrl, ben: benUrl, neri: neriUrl, sol: solUrl }
export const CAST = Object.keys(URLS) as CastId[]
/** Overall size of each figure: the turtle is small, the elephant and bear are big. */
const SIZE: Record<CastId, number> = { pai: 0.82, kai: 0.8, olu: 0.84, mara: 0.84, ivo: 1, tessa: 0.72, ben: 1.02, neri: 0.76, sol: 0.8 }

export interface MotionOptions {
  /** ground speed in world units per second, so feet do not slide (walk, run) */
  speed?: number
  /** crossfade seconds */
  fade?: number
  /** seat height in world units for 'sit'; 0 sits on the ground */
  seat?: number
  /** overrides the tool in the paws, or null for none */
  tool?: Tool | null
  /** material taken up by 'pickup' or set down by 'place' at the moment of contact */
  item?: string
  /** contact moments: shovel bites, axe lands, hammer strikes, item leaves or touches the ground */
  onHit?: () => void
  /** one-shot motions (pickup, place) call this at the end, then settle into idle */
  onDone?: () => void
}
export interface CharacterOptions { /** hearts, notes, "!", "?", z's above the head; default true */ glyphs?: boolean; seed?: number }
export interface Character {
  id: CastId
  root: THREE.Group
  /** natural ground speeds in world units per second */
  speed: { walk: number; run: number }
  /** world height to the top of the head, for labels */
  height: number
  update(dt: number): void
  setMotion(motion: Motion, opts?: MotionOptions): void
  setEmotion(emotion: Emotion): void
  setCarry(material: string | null): void
  lookAt(target: THREE.Vector3 | null): void
  dispose(): void
}

let loaded: { cast: Map<CastId, THREE.Group>; kit: Map<string, THREE.Object3D> } | undefined
let loading: Promise<void> | undefined
/** Fetch and prepare the cast. Call once, before createCharacter. */
export function loadCharacters(): Promise<void> {
  return (loading ??= (async () => {
    const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
    const [kit, ...figures] = await Promise.all([kitUrl, ...CAST.map((id) => URLS[id])].map((u) => loader.loadAsync(u)))
    dress(kit!.scene)
    loaded = { cast: new Map(CAST.map((id, i) => [id, figures[i]!.scene])), kit: new Map(kit!.scene.children.map((o) => [o.name, o])) }
  })().catch((e: unknown) => { loading = undefined; throw e }))
}

/** Material names the village may use -> item models. Anything unknown is carried in a basket. */
const ITEM: Record<string, string> = {
  wood: 'wood', log: 'wood', logs: 'wood', timber: 'wood', stick: 'wood', branch: 'wood', plank: 'plank', planks: 'plank', board: 'plank', stone: 'stone', rock: 'stone', pebble: 'stone', ore: 'stone',
  clay: 'clay', brick: 'clay', bricks: 'clay', reed: 'reed', reeds: 'reed', straw: 'reed', thatch: 'reed', fibre: 'reed', fiber: 'reed', grass: 'reed', hay: 'reed', flower: 'flower', flowers: 'flower', seed: 'flower', herb: 'flower',
}
const GRIP: Record<Tool, [V3 | null, V3 | null]> = { shovel: [[-0.03, 0.42, 0], [0.03, -0.02, 0]], axe: [[-0.02, -0.12, 0], [0.03, 0.17, 0]], hammer: [[0, -0.04, 0], null], can: [[0, 0.14, 0], null], sprout: [null, null] }

/** Second-order follow: critically damped at z = 1, bouncy below. */
class Spring {
  v = 0
  x: number
  f: number
  z: number
  constructor(x: number, f: number, z: number) { this.x = x; this.f = f; this.z = z }
  to(target: number, dt: number) {
    const w = TAU * this.f, n = Math.ceil(dt / 0.012), h = dt / n
    for (let i = 0; i < n; i++) { this.v += (w * w * (target - this.x) - 2 * this.z * w * this.v) * h; this.x += this.v * h }
    return this.x
  }
}

const MAX_BEND = 0.85
/** One floppy joint: its tip is a weight on a spring, dragged about by whatever the body does. */
class Floppy {
  bone: THREE.Object3D
  tip: THREE.Vector3
  rest: THREE.Quaternion
  aim = new THREE.Euler()
  pos = new THREE.Vector3()
  vel = new THREE.Vector3()
  fresh = true
  stiff: number
  damp: number
  sag: number
  constructor(bone: THREE.Object3D, tip: THREE.Vector3, stiff: number, damp: number, sag: number) { this.bone = bone; this.tip = tip; this.rest = bone.quaternion.clone(); this.stiff = stiff; this.damp = damp; this.sag = sag }
  update(dt: number) {
    const { bone, tip } = this, parent = bone.parent!
    bone.quaternion.setFromEuler(this.aim).multiply(this.rest)
    bone.updateMatrix(); bone.matrixWorld.multiplyMatrices(parent.matrixWorld, bone.matrix)
    const goal = _a.copy(tip).applyMatrix4(bone.matrixWorld), from = _b.setFromMatrixPosition(bone.matrixWorld), len = goal.distanceTo(from)
    if (this.fresh || this.pos.distanceTo(goal) > len * 2.5) { this.pos.copy(goal); this.vel.set(0, 0, 0); this.fresh = false }
    const n = Math.ceil(dt / 0.009), h = dt / n
    for (let i = 0; i < n; i++) {
      this.vel.addScaledVector(_c.subVectors(goal, this.pos), this.stiff * h); this.vel.y -= this.sag * h
      this.vel.multiplyScalar(Math.exp(-this.damp * h)); this.pos.addScaledVector(this.vel, h)
    }
    // turn the joint so it points at the weight, never more than ~50 degrees off
    const want = _c.subVectors(goal, from).normalize(), got = _d.subVectors(this.pos, from).normalize()
    const off = got.angleTo(want)
    if (off > MAX_BEND) { got.lerpVectors(want, got, Math.sin(MAX_BEND) / (Math.sin(MAX_BEND) + Math.max(0.05, Math.sin(off - MAX_BEND)))).normalize(); this.vel.multiplyScalar(0.8) }
    this.pos.copy(from).addScaledVector(got, len)
    _q.setFromRotationMatrix(_m.extractRotation(parent.matrixWorld)).invert()
    want.applyQuaternion(_q); got.applyQuaternion(_q)
    bone.quaternion.premultiply(_q.setFromUnitVectors(want, got))
    bone.updateMatrix(); bone.matrixWorld.multiplyMatrices(parent.matrixWorld, bone.matrix)
  }
}
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _d = new THREE.Vector3(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _m = new THREE.Matrix4(), _e = new THREE.Euler(0, 0, 0, 'YXZ')

function rng(seed: number) { let s = seed >>> 0; return () => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 } }
const mixPose = (a: Pose, b: Pose, k: number) => { for (const key of KEYS) { const x = a[key], y = b[key]; for (let i = 0; i < x.length; i++) x[i] = x[i]! + (y[i]! - x[i]!) * k } return a }
const mixDrive = (a: Drive, b: Drive, k: number) => {
  for (const key of ['wagAmp', 'wagHz', 'wing', 'droop', 'cross', 'shell', 'watch'] as const) a[key] += (b[key] - a[key]) * k
  for (const key of ['ear', 'tail'] as const) for (let i = 0; i < 3; i++) a[key][i] = a[key][i]! + (b[key][i]! - a[key][i]!) * k
  return a
}

function wing(len: number, wide: number) {
  // polar patch: uv.x runs from the middle to the rim, uv.y around it
  const R = 6, S = 40, p: number[] = [], uv: number[] = [], idx: number[] = []
  for (let i = 0; i <= R; i++) for (let k = 0; k <= S; k++) {
    const r = i / R, a = (k / S) * TAU, x = Math.cos(a), y = Math.sin(a)
    p.push(len * (0.5 + 0.5 * x * r), wide * y * r * (0.72 + 0.34 * x) + len * 0.06 * x * r, 0.05 * len * (1 - r * r)); uv.push(r, k / S)
  }
  for (let i = 0; i < R; i++) for (let k = 0; k < S; k++) { const a = i * (S + 1) + k, b = a + S + 1; idx.push(a, b, b + 1, a, b + 1, a + 1) }
  const g = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(p, 3)).setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals()
  return g
}

/** How far above the neck the symbols start, clear of tall ears. */
const TALL: Partial<Record<CastId, number>> = { kai: 1.15, mara: 1.3, olu: 1, neri: 0.85, sol: 0.75, tessa: 0.72 }
const FREE: Motion[] = ['idle', 'wait', 'talk', 'look', 'cheer', 'wave']

export function createCharacter(id: CastId, options: CharacterOptions = {}): Character {
  const source = loaded?.cast.get(id)
  if (!source) throw new Error(`createCharacter('${id}'): await loadCharacters() first`)
  const kit = loaded!.kit, trait = TRAIT[id], size = SIZE[id], rand = rng(options.seed ?? [...id].reduce((s, ch) => s * 31 + ch.charCodeAt(0), 7))

  const model = clone(source), fig = new THREE.Group(), squash = new THREE.Group(), root = new THREE.Group()
  root.name = id; root.add(fig); fig.add(squash); squash.add(model); root.scale.setScalar(size)
  dress(model, id)
  const get = (n: string) => model.getObjectByName(n), bone = (n: string) => { const o = get(n); if (!o) throw new Error(`${id}: no joint ${n}`); return o }
  const hips = bone('hips'), chest = bone('chest'), head = bone('head')
  head.scale.setScalar(1.07)
  const restHips = hips.position.clone(), restChest = chest.position.clone(), restHead = head.position.clone(), lift = restHips.y - 0.42

  // stubby noodle limbs: every segment is placed, turned and stretched between two points
  const sides = ([['l', 1], ['r', -1]] as const).map(([d, s]) => {
    const A = bone('armA' + d), B = bone('armB' + d), H = bone('hand' + d), L = bone('leg' + d), Ft = bone('foot' + d)
    return { d, s, A, B, H, L, Ft, axis: new THREE.Vector3(s, 0, 0), shoulder: A.position.clone(), la: A.position.distanceTo(B.position), lb: B.position.distanceTo(H.position), restB: B.quaternion.clone().invert(), hipAt: L.position.clone().sub(restHips), ll: L.position.distanceTo(Ft.position), legDir: Ft.position.clone().sub(L.position).normalize() }
  })

  const floppy: Floppy[] = [], ears: { f: Floppy; s: number; i: number }[] = [], tails: Floppy[] = [], trunk: Floppy[] = []
  const chain = (names: string[], stiff: number, damp: number, sag: number, into: (f: Floppy, i: number) => void) => names.forEach((n, i) => {
    const b = get(n), next = get(names[i + 1] ?? '')
    if (b && next) { const f = new Floppy(b, next.position.clone(), stiff * (1 - i * 0.12), damp, sag); floppy.push(f); into(f, i) }
  })
  const quick = id === 'ben' || id === 'tessa' || id === 'sol'
  for (const [d, s] of [['l', 1], ['r', -1]] as const) {
    chain(['ear1' + d, 'ear2' + d, 'ear3' + d], quick ? 900 : 330, quick ? 16 : 7, 0.6, (f, i) => ears.push({ f, s, i }))
    chain(['ant1' + d, 'ant2' + d, 'ant3' + d], 420, 5, 0.3, (f, i) => ears.push({ f, s, i }))
  }
  chain(['tail1', 'tail2', 'tail3', 'tail4', 'tail5'], 190, 6, 0.5, (f) => tails.push(f))
  chain(['trunk1', 'trunk2', 'trunk3', 'trunk4'], 260, 7, 1, (f) => trunk.push(f))
  const mane = get('mane'), shell = get('shell'), watch = get('watch'), watchRest = watch?.position.clone(), watchQ = watch?.quaternion.clone()
  const wings = [['wing1l', 1, 0], ['wing1r', -1, 0], ['wing2l', 1, 1], ['wing2r', -1, 1]].flatMap(([n, s, low]) => {
    const b = get(n as string); if (!b) return []
    const m = new THREE.Mesh(wing(low ? 0.72 : 1.02, low ? 0.24 : 0.34), wingMaterial()); m.scale.x = s as number; m.renderOrder = 2; b.add(m)
    return [{ b, s: s as number, low: low as number }]
  })
  const spyglass = get('spyglass'), spyRest = spyglass && { parent: spyglass.parent!, p: spyglass.position.clone(), q: spyglass.quaternion.clone() }

  // face
  const eyes = (['l', 'r'] as const).map((d) => {
    const eye = bone('eye' + d), lid = bone('lid' + d), joy = bone('joy' + d), brow = bone('brow' + d), cheek = bone('cheek' + d), roll = new THREE.Group()
    for (const c of [...lid.children]) roll.add(c)
    lid.add(roll)
    return { s: d === 'l' ? 1 : -1, eye, lid, joy, brow, cheek, roll, scale: eye.scale.clone(), at: eye.position.clone(), browAt: brow.position.clone(), browQ: brow.quaternion.clone() }
  })
  const mouths = new Map(['smile', 'frown', 'flat', 'open', 'o'].map((n) => { const o = bone('mouth_' + n); return [n, { o, scale: o.scale.clone() }] }))

  // paws: a tool, or something carried
  const toolHolder = new THREE.Group(), itemHolder = new THREE.Group()
  hips.add(toolHolder, itemHolder)
  let tool: Tool | null = null, toolPop = 0, item: string | null = null, itemPop = 0
  const showTool = (t: Tool | null) => { if (t === tool) return; tool = t; toolHolder.clear(); toolPop = 0; if (t) { const o = kit.get('tool_' + t)!.clone(); o.traverse((m) => { m.castShadow = true }); toolHolder.add(o) } }
  const showItem = (m: string | null) => { if (m === item) return; item = m; if (m) { itemHolder.clear(); itemPop = 0; itemHolder.add(kit.get('item_' + (ITEM[m.toLowerCase()] ?? 'basket'))!.clone()) } }

  const glyphs = options.glyphs === false ? null : new Glyphs()
  if (glyphs) root.add(glyphs.root)

  let time = rand() * 0.01, motion: Motion = 'idle', opts: MotionOptions = {}, mt = 0, prev: { m: Motion; t: number; o: MotionOptions } | null = null, fade = 1, fadeLen = 0.3
  let emotion: Emotion = 'neutral', et = 0, was: Emotion = 'neutral', wt = 0, ek = 1
  let phase = rand(), free = 1, blinkAt = 0.9 + rand() * 1.6, blink = 0, glance = 0, glanceAt = 1.5, still = 0, flap = 0, nextGlyph = 0, dead = false
  const look = { target: null as THREE.Vector3 | null, yaw: new Spring(0, 1.7, 0.85), pitch: new Spring(0, 1.7, 0.9), k: 0 }
  const sq = new Spring(1, 3.6, 0.42), nod = [new Spring(0, 3.4, 0.55), new Spring(0, 3.2, 0.6), new Spring(0, 2.9, 0.5)], bob = new Spring(0, 3.2, 0.45)
  const face = { ...FACE.neutral }, faceS = { lid: new Spring(0, 4, 0.8), tilt: new Spring(0, 4, 0.8), eye: new Spring(1, 4.2, 0.45), browY: new Spring(0, 4, 0.5), browR: new Spring(0.1, 4, 0.55), blush: new Spring(1, 2, 1) }
  let wagPhase = 0

  const sample = (m: Motion, t: number, o: MotionOptions) => { const p = base(); MOTION[m](p, t, { id, trait, phase, seat: (o.seat ?? 0) / size, still } satisfies Ctx); return p }

  function limb(b: THREE.Object3D, from: THREE.Vector3, to: THREE.Vector3, axis: THREE.Vector3, len: number, along: 'x' | 'y') {
    const d = _d.subVectors(to, from), l = Math.max(d.length(), 0.02), k = l / len, thin = clamp(1 / Math.sqrt(k), 0.8, 1.12)
    b.position.copy(from); b.quaternion.setFromUnitVectors(axis, d.multiplyScalar(1 / l)); b.scale.set(thin, thin, thin); b.scale[along] = k
  }

  function hits(m: Motion, a: number, b: number) {
    const c = CLIP[m]; if (!c) return
    for (const h of c.hits) {
      const n = c.once ? 0 : Math.floor((b - h) / c.dur), at = h + n * c.dur
      if (n >= 0 && a < at && b >= at) { if (m === 'pickup' && opts.item) showItem(opts.item); if (m === 'place') showItem(null); opts.onHit?.() }
    }
  }

  function step(dt: number) {
    time += dt; et += dt; wt += dt
    if (prev) prev.t += dt
    const before = mt; mt += dt
    hits(motion, before, mt)
    const clip = CLIP[motion]
    if (clip?.once && mt >= clip.dur) { const done = opts.onDone; api.setMotion('idle', { fade: 0.2 }); done?.() }
    fade = Math.min(1, fade + dt / fadeLen); if (fade >= 1) prev = null
    ek = Math.min(1, ek + dt / 0.28)

    // gait phase follows ground speed; Kai now and then freezes mid-step to listen
    if (motion === 'walk' || motion === 'run') {
      const run = motion === 'run', natural = trait[run ? 'run' : 'walk'] * size, v = opts.speed ?? natural
      if (id === 'kai' && opts.speed === 0) still = Math.min(1, still + dt * 5); else still = Math.max(0, still - dt * 5)
      phase += dt * v / (4 * trait.stride * (run ? 2.1 : 1) * size) * (run ? 0.92 : 1) * (1 - still)
    } else { still = Math.max(0, still - dt * 5) }

    const k = ease(0, 1, fade)
    let pose = sample(motion, mt, opts)
    if (prev) pose = mixPose(sample(prev.m, prev.t, prev.o), pose, k)
    free += ((FREE.includes(motion) ? 1 : 0) - free) * (1 - Math.exp(-dt * 9))
    const ctx: Ctx = { id, trait, phase, seat: 0, still }, asleep = pose.lid[0] * (motion === 'sleep' ? 1 : 0)
    const d = drive(), d0 = drive(), loaded01 = item ? 0.35 : 1
    act(emotion, et, pose, d, ctx, free * ek * loaded01 * (1 - asleep))
    if (ek < 1) { act(was, wt, pose, d0, ctx, free * (1 - ek) * loaded01 * (1 - asleep)); mixDrive(d0, d, ek); Object.assign(d, d0) }

    // figure, squash
    fig.rotation.set(pose.r[0], pose.r[1], pose.r[2], 'YXZ')
    const pivot = _a.set(0, 0.62 + lift, 0), p2 = _b.copy(pivot).applyEuler(fig.rotation)
    fig.position.set(pose.p[0] + pivot.x - p2.x, pose.p[1] + pivot.y - p2.y, pose.p[2] + pivot.z - p2.z)
    const s = clamp(sq.to(pose.sq[0] + 0.012 * Math.sin(time * 2.1 * trait.tempo + 1), dt), 0.7, 1.35)
    squash.scale.set(1 / Math.sqrt(s), s, 1 / Math.sqrt(s))

    // spine
    const b = bob.to(pose.hip[1], dt)
    hips.position.set(restHips.x + pose.hip[0], restHips.y + pose.hip[1], restHips.z + pose.hip[2]); hips.quaternion.setFromEuler(_e.set(pose.hipR[0], pose.hipR[1], pose.hipR[2], 'YXZ'))
    chest.quaternion.setFromEuler(_e.set(pose.chest[0], pose.chest[1], pose.chest[2], 'YXZ')); chest.position.copy(restChest)

    // head: motion, idle glances, tracking
    if (time > glanceAt) { glance = rand() < 0.45 ? 0 : (rand() - 0.5) * 0.9; glanceAt = time + 1.2 + rand() * 2.6; if (rand() < 0.6) blinkAt = time }
    look.k += ((look.target ? 1 : 0) - look.k) * (1 - Math.exp(-dt * 5))
    let yaw = glance * free * (1 - look.k) * (motion === 'look' || motion === 'wave' ? 0 : 1) * (emotion === 'annoyed' && id === 'pai' ? 0 : 1), pitch = 0
    if (look.target) {
      root.updateWorldMatrix(true, false)
      const v = _a.copy(look.target).applyMatrix4(_m.copy(root.matrixWorld).invert()); v.y -= 1.5 + lift
      const turn = pose.r[1] + pose.hipR[1] + pose.chest[1]
      yaw = clamp(Math.atan2(v.x, v.z) - turn, -1.15, 1.15); pitch = clamp(-Math.atan2(v.y, Math.hypot(v.x, v.z)), -0.55, 0.5)
      if (Math.abs(Math.atan2(v.x, v.z)) > 2.5) yaw = pitch = 0
    }
    const awake = 1 - asleep
    const ly = look.yaw.to(yaw * awake, dt), lp = look.pitch.to(pitch * awake, dt)
    head.position.set(restHead.x + pose.headP[0], restHead.y + pose.headP[1] + (b - pose.hip[1]) * 0.6, restHead.z + pose.headP[2])
    head.quaternion.setFromEuler(_e.set(nod[0]!.to(pose.head[0], dt) + lp, nod[1]!.to(pose.head[1], dt) + ly, nod[2]!.to(pose.head[2], dt) - ly * 0.12, 'YXZ'))
    hips.updateMatrix(); chest.updateMatrix()

    // tool and carried item own the paws
    toolPop = Math.min(1, toolPop + dt * 6); itemPop = clamp(itemPop + (item ? dt * 6 : -dt * 9))
    const pop = (x: number) => x * (1 + 0.35 * Math.sin(x * Math.PI))
    toolHolder.position.set(pose.tool[0], pose.tool[1] - 0.42, pose.tool[2]); toolHolder.quaternion.setFromEuler(_e.set(pose.toolR[0], pose.toolR[1], pose.toolR[2], 'YXZ')); toolHolder.scale.setScalar(Math.max(0.001, pop(toolPop)))
    itemHolder.position.set(pose.item[0], pose.item[1] - 0.42 - 0.04 * Math.abs(b), pose.item[2]); itemHolder.scale.setScalar(Math.max(0.001, pop(itemPop))); itemHolder.visible = itemPop > 0
    itemHolder.rotation.z = -pose.hipR[2] * 0.5
    if (tool) {
      const g = GRIP[tool], w = prev && !CLIP[prev.m]?.tool ? k : 1
      ;[g[1], g[0]].forEach((grip, i) => {
        if (!grip) return
        const h = i ? pose.hr : pose.hl; _a.set(...grip).applyQuaternion(toolHolder.quaternion).add(_b.set(...pose.tool))
        h[0] += (_a.x - h[0]) * w; h[1] += (_a.y - h[1]) * w; h[2] += (_a.z - h[2]) * w
      })
    }
    if (itemPop > 0) for (const [h, sgn] of [[pose.hl, 1], [pose.hr, -1]] as const) { const x = [sgn * 0.33, pose.item[1] - 0.1, pose.item[2] - 0.06]; for (let i = 0; i < 3; i++) h[i] = h[i]! + (x[i]! - h[i]!) * itemPop }

    // limbs
    const toChest = _m.copy(chest.matrix).invert()
    sides.forEach((q, i) => {
      const left = i === 0, h = left ? pose.hl : pose.hr, hr = left ? pose.hlR : pose.hrR, f = left ? pose.fl : pose.fr, fr = left ? pose.flR : pose.frR
      const H = new THREE.Vector3(h[0], h[1] - 0.42, h[2]).applyMatrix4(toChest), S = q.shoulder, full = q.la + q.lb, reach = H.distanceTo(S)
      if (reach > full * 1.55) H.sub(S).multiplyScalar((full * 1.55) / reach).add(S)
      const slack = Math.sqrt(Math.max(0, (full * full - H.distanceToSquared(S)) / 4)), mid = new THREE.Vector3().addVectors(S, H).multiplyScalar(0.5).add(_a.set(q.s * 0.7, -0.55, -0.35).normalize().multiplyScalar(slack * 0.75))
      limb(q.A, S, mid, q.axis, q.la, 'x'); limb(q.B, mid, H, q.axis, q.lb, 'x')
      q.H.position.copy(H); q.H.quaternion.copy(q.B.quaternion).multiply(q.restB).multiply(_q.setFromEuler(_e.set(hr[0], hr[1], hr[2], 'XYZ')))
      const hipAt = new THREE.Vector3().copy(q.hipAt).applyMatrix4(hips.matrix), foot = new THREE.Vector3(f[0], f[1], f[2])
      q.Ft.position.copy(foot); q.Ft.quaternion.setFromEuler(_e.set(fr[0], fr[1], fr[2], 'YXZ'))
      const ankle = _c.set(0, 0.03, -0.01).applyQuaternion(q.Ft.quaternion).add(foot)
      limb(q.L, hipAt, ankle, q.legDir, q.ll, 'y')
    })

    // ears, tail, wings, shell
    wagPhase += dt * (0.7 + d.wagHz * (d.wagAmp > 0 ? 1 : 0.6)) * trait.tempo
    const w = Math.sin(wagPhase * TAU), wv = Math.sin(wagPhase * TAU - 1), amp = Math.max(pose.wag[0] * 0.32, d.wagAmp)
    const perk = pose.ear[0], flick = Math.max(0, Math.sin(time * 1.31 + 2) - 0.985) * 40
    for (const { f, s: sd, i } of ears) {
      const g = i ? 0.55 : 1
      if (id === 'olu') f.aim.set((0.35 * d.droop + d.cross * 0.15 - perk * 0.12) * g, 0, sd * g * (d.cross * (i ? 1.5 : 0.62) + d.ear[2] * 0.4 + 0.05 * Math.sin(time * 2.3 + sd)))
      else if (id === 'ivo') f.aim.set(0, sd * (0.22 * Math.sin(time * 1.9) + d.ear[2] * 0.55 - perk * 0.35 - d.wagAmp * 0.6 * w), -sd * d.ear[2] * 0.25)
      else f.aim.set((d.ear[0] - perk * 0.12) * g + (sd > 0 ? flick * 0.12 : 0), d.ear[1] * sd * g, -sd * (d.ear[2] - perk * 0.12) * g)
    }
    tails.forEach((f, i) => f.aim.set(d.tail[0] * (i ? 0.3 : 1) + (id === 'kai' && motion === 'sleep' ? 0.1 : 0), (d.tail[1] + amp * (i ? wv * 0.5 : w)) * (i ? 0.5 : 1) + (id === 'kai' ? asleep * (i ? -0.6 : -1.1) : 0), d.tail[2] * (i ? 0.3 : 0.6) + amp * 0.25 * wv - (id === 'kai' ? asleep * (i ? 0.25 : 0.3) : 0)))
    trunk.forEach((f, i) => f.aim.set((emotion === 'happy' ? -0.35 : emotion === 'sad' ? 0.18 : emotion === 'surprised' ? -0.3 : 0) * (i ? 0.8 : 0.5) + 0.05 * Math.sin(time * 1.6 - i), 0, 0.1 * Math.sin(time * 1.1 - i * 0.7)))
    if (mane) { const m = 1 + 0.02 * Math.sin(time * 2.2) + (emotion === 'surprised' ? 0.12 : emotion === 'happy' ? 0.05 : 0) * ek; mane.scale.setScalar(m); mane.rotation.z = -nod[2]!.v * 0.012 }
    const buzz = clamp(Math.max(pose.buzz[0], d.wing) * (1 - d.droop))
    flap += dt * (3 + buzz * 105)
    for (const { b: wb, s: sd, low } of wings) {
      const beat = Math.sin(flap - low * 0.8) * (0.07 + 0.55 * buzz)
      wb.rotation.set(-0.12 - 0.25 * d.droop, sd * (0.42 + beat + 0.35 * d.droop), sd * ((low ? -0.28 : 0.42) - d.droop * (low ? 0.75 : 1.35) + buzz * 0.1), 'ZYX')
    }
    if (shell) { shell.rotation.z = 0.11 * Math.sin(time * 26) * Math.max(0, d.shell) + 0.03 * nod[2]!.v * 0.1; shell.rotation.x = Math.min(0, d.shell) * 0.35; shell.scale.setScalar(1 + 0.05 * Math.max(0, d.shell) * Math.abs(Math.sin(time * 13)) - Math.min(0, d.shell) * 0.2) }
    if (watch) {
      watch.position.copy(watchRest!).lerp(_a.set(0.2, 0.22, 0.86), d.watch); watch.quaternion.copy(watchQ!).slerp(_q.setFromEuler(_e.set(-0.45, 0, 0)), d.watch); watch.rotation.z += (1 - d.watch) * (0.12 * Math.sin(time * 2.6) - pose.hipR[2] * 1.4); watch.scale.setScalar(1 + 0.35 * d.watch)
    }
    if (spyglass && spyRest) {
      const up = motion === 'look' && k > 0.35
      if (up && spyglass.parent !== toolHolder) { toolHolder.add(spyglass); spyglass.position.set(0, 0, 0); spyglass.rotation.set(Math.PI / 2, 0, 0) } else if (!up && spyglass.parent === toolHolder) { spyRest.parent.add(spyglass); spyglass.position.copy(spyRest.p); spyglass.quaternion.copy(spyRest.q) }
    }
    root.updateWorldMatrix(true, false); fig.updateMatrixWorld(true)
    for (const f of floppy) f.update(dt)

    setFace(dt, pose, asleep)
    emitGlyphs(dt, asleep)
  }

  function setFace(dt: number, pose: Pose, asleep: number) {
    const f: Face = FACE[emotion]
    face.lid = faceS.lid.to(f.lid, dt); face.tilt = faceS.tilt.to(f.tilt, dt); face.eye = faceS.eye.to(f.eye, dt); face.browY = faceS.browY.to(f.browY, dt); face.browR = faceS.browR.to(f.browR, dt); face.blush = faceS.blush.to(f.blush, dt)
    if (time > blinkAt) { blink = 0.19; blinkAt = time + (rand() < 0.18 ? 0.26 : 1.7 + rand() * 3.2) }
    blink = Math.max(0, blink - dt)
    const bl = blink > 0 ? ease(0.19, 0.12, blink) * ease(0, 0.09, blink) : 0
    // moods with closed arcs switch in the middle of a blink-length beat; Pai's stare never blinks
    const cheer = motion === 'cheer' && emotion !== 'annoyed' && emotion !== 'sad', joy = (f.joy > 0 || cheer) && ek > 0.4 && !asleep
    const close = Math.max(joy ? 0 : bl, pose.lid[0], face.lid * (1 - asleep), ek < 0.5 && f.joy ? ease(0.1, 0.4, ek) : 0)
    for (const e of eyes) {
      const n = joy, open = !n
      e.joy.visible = n; e.eye.visible = open && close < 0.97; e.lid.visible = open && close > 0.03
      const wide = face.eye
      e.eye.scale.set(e.scale.x * wide, e.scale.y * wide, e.scale.z * (1 - 0.42 * ease(0, 0.4, close))); e.eye.position.copy(e.at); e.eye.position.x += look.yaw.x * 0.02
      e.lid.position.copy(e.eye.position); e.lid.scale.set(e.eye.scale.x * 1.1, e.eye.scale.y * 1.1, e.scale.z * (1.02 - 0.36 * ease(0.6, 1, close)))
      // -80 deg tucks the half-dome into the head, +80 covers the eye
      e.roll.rotation.set(-1.45 + close * 2.85, 0, 0); e.roll.rotation.order = 'ZXY'; e.roll.rotation.z = e.s * face.tilt * (1 - Math.max(asleep, bl))
      e.brow.position.copy(e.browAt); e.brow.position.y += face.browY - bl * 0.012; e.brow.quaternion.copy(e.browQ).multiply(_q2.setFromAxisAngle(_c.set(0, 0, 1), -e.s * face.browR))
      e.cheek.visible = face.blush > 0.2
    }
    let m: string = f.mouth, open = 1
    if (asleep > 0.5) { m = 'smile' } else if (cheer) m = 'open'
    else if (pose.talk[0] > 0.12) { m = 'open'; open = 0.35 + 0.75 * pose.talk[0] }
    else if (motion === 'talk') m = emotion === 'happy' ? 'smile' : f.mouth === 'open' ? 'smile' : f.mouth
    else if (motion === 'wave' && emotion === 'neutral') m = 'open'
    for (const [n, q] of mouths) { q.o.visible = n === m; if (n === m) { const y = m === 'open' ? open : 1, grow = 0.6 + 0.4 * ease(0, 0.6, ek); q.o.scale.set(q.scale.x * grow * (1.12 - 0.12 * y), q.scale.y * y * grow, q.scale.z) } }
  }

  function emitGlyphs(dt: number, asleep: number) {
    if (!glyphs) return
    const kind: GlyphKind | null = asleep > 0.5 ? 'zed' : emotion === 'happy' ? 'note' : emotion === 'love' ? 'heart' : emotion === 'annoyed' ? 'huff' : emotion === 'sad' ? 'tear' : emotion === 'curious' ? 'query' : emotion === 'surprised' ? 'bang' : null
    if (kind !== glyphs.kind) { glyphs.kind = kind; nextGlyph = time + 0.12 }
    if (kind && time >= nextGlyph) {
      const wait = glyphs.spawn(kind, rand); nextGlyph = kind === 'bang' ? Infinity : time + wait
    }
    // glyphs ride above the head, wherever the pose put it
    _a.set(0, TALL[id] ?? 0.62, 0.15).applyMatrix4(head.matrixWorld).applyMatrix4(_m.copy(root.matrixWorld).invert())
    glyphs.update(dt, _a, (TALL[id] ?? 0.62) - 0.62)
  }

  const api: Character = {
    id, root, speed: { walk: trait.walk * size, run: trait.run * size }, height: (1.5 + (TALL[id] ?? 0.62) + lift) * size,
    update(dt) {
      if (dead) return
      let left = Math.min(dt, 0.25)
      while (left > 1e-6) { const h = Math.min(left, 1 / 30); step(h); left -= h }
    },
    setMotion(m, o = {}) {
      if (m === motion && !CLIP[m]?.once) { opts = { ...opts, ...o }; return }
      prev = { m: motion, t: mt, o: opts }; motion = m; opts = o; mt = 0; fade = 0; fadeLen = Math.max(0.01, o.fade ?? (m === 'walk' || m === 'run' ? 0.22 : 0.3))
      showTool(o.tool !== undefined ? o.tool : (CLIP[m]?.tool ?? null))
      if (m === 'place' && o.item) showItem(o.item)
    },
    setEmotion(e) { if (e === emotion) return; was = emotion; wt = et; emotion = e; et = 0; ek = 0 },
    setCarry(m) { showItem(m) },
    lookAt(t) { look.target = t ? (look.target ?? new THREE.Vector3()).copy(t) : null },
    dispose() {
      dead = true; root.removeFromParent(); glyphs?.dispose()
      model.traverse((o) => { const s = o as THREE.SkinnedMesh; if (s.isSkinnedMesh) { s.skeleton.dispose(); (s.material as THREE.Material).dispose() } })
    },
  }
  step(1 / 60)
  return api
}
