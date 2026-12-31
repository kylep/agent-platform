import { Vector3 } from 'three'
import type { Material, ObjectView, SceneModel } from '../types'
import * as c from './palette'
import { air } from './paint'
import { decorate, site } from './builds'
import { design, drawDesign, heightOf } from './designs'
import { lane } from './town'
import { bluebird } from './life'
import { orchard, cattails } from './grove'
import { type Land, pave } from './land'
import { cos, ease, min, pick, PI, rand, reset, sin, Studio, tau } from './studio'

const tint: Record<Material, number> = { wood: c.oak, reeds: c.straw, rope: c.linen, clay: c.clay, stone: c.stones[1], seeds: c.honey }
const heights: Record<string, number> = { bench: 1, shelter: 2.42, garden_bed: .91, gate: 2.01, handcart: 1.05, chest: .84, footbridge: .94, ornament: 1.39, drying_rack: 1.59 }
const crossing: ObjectView = { id: 'bridge', theme: null, centrepiece: false, special: false, lit: false, design: null, words: [], kind: 'footbridge', x: -1.5, z: -13.5, rotation: 0, ready: true, slots: [], colour: null, cracked: false, broken: false, growth: null, rackLoad: 0 }

function carrot(b: Studio, x: number, z: number, g: number, detailed: boolean) {
  const size = .47 + g * .53, h = .312 + ease(.31, 1, g) * .249
  b.push(x, h, z, rand(-.32, .32), size, rand(-.164, .164))
  if (g > .28) {
    const r = .034 + .154 * ease(.28, .98, g)
    b.piece('ball', c.peach, 0, -.12, 0, r, .18, r)
    b.piece('cone', c.peach, 0, -.299, 0, r * .927, .362, r * .927, 'clay', PI)
    if (detailed) for (let i = 0; i < 3; i++) b.piece('pip', c.clay, (i % 2 ? 1 : -1) * r * .4, -.073 - i * .058, r * .872, r * .37, .011, .009)
  }
  const count = !detailed || g < .21 ? 2 : g < .59 ? 4 : 7
  for (let j = 0; j < count; j++) {
    const a = j * tau / count
    b.push(0, .021, 0, a, 1, 0, .66 + .37 * sin(2.4 * j))
    b.piece('bud', c.leaves[j % c.leaves.length], 0, .17, 0, .098, .215, .061, 'leaf')
    if (detailed) b.piece('pip', c.lime, 0, .108, .045, .014, .145, .013, 'leaf')
    b.pop()
  }
  b.pop()
}

function bundle(b: Studio, m: Material) {
  switch (m) {
    case 'seeds':
      b.piece('bud', c.linen, 0, .154, 0, .203, .188, .175)
      b.piece('cone', c.linen, 0, .345, 0, .091, .146, .091, 'clay', PI)
      b.piece('ring', c.wood, 0, .302, 0, .078, .078, .078, 'clay', 0, 0, PI / 2)
      b.piece('pip', c.fern, 0, .154, .161, .053, .107, .03, 'leaf', -.66)
      break
    case 'clay': case 'stone':
      for (let i = 0; i < 3; i++) b.piece('bud', m === 'clay' ? c.clay : c.stones[i], (i - 1) * .116, i === 1 ? .207 : .089, 0, .134, .116, .139)
      break
    case 'rope':
      for (let i = 0; i < 4; i++) b.piece('ring', c.straw, 0, .038 + i * .047, 0, .171, .171, .171, 'clay', 0, 0, PI / 2)
      break
    default: {
      const r = m === 'wood' ? .089 : .045
      for (let j = 0; j < 2; j++) for (let k = -1; k <= 1; k++) {
        const y = r + j * 1.72 * r
        b.link(tint[m], -.35, y, k * r * 1.8, .35, y, k * r * 1.8, r)
        if (m === 'wood') b.link(c.cut, .351, y, k * r * 1.8, .354, y, k * r * 1.8, r * .82)
      }
      for (let k = -1; k <= 1; k += 2) b.piece('ring', c.linen, k * .193, r * 1.87, 0, r * 3.1, r * 2.17, r * 3.1, 'clay', 0, PI / 2)
    }
  }
}

function track() {
  return { id: '', seed: 0, ready: false, finished: -100, pos: new Vector3(), filled: 0, times: new Float32Array(32) }
}
type Track = ReturnType<typeof track>
export function buildings(b: Studio, g: Land) {
  // Reuse the animation records and attachment points, even if the feed replaces its objects.
  const records = Array.from({ length: 128 }, track), sources = Array.from({ length: 128 }, track)
  const bridgeState = track()
  bridgeState.times.fill(-100)
  let nObjects = 0, nSources = 0
  function find(list: Track[], n: number, id: string) {
    for (let i = 0; i < n; i++) if (list[i].id === id) return list[i].pos
    return null
  }
  let current = crossing, state = records[0], accent = c.turquoise, time = 0
  function part(i: number, parts: number, base = c.oak) {
    const list = current.slots, slot = Math.floor(i * list.length / parts), s = list[slot]
    b.ghost = s ? !s.filled : !current.ready
    const age = time - state.times[slot]
    const pop = !b.ghost && age >= 0 && age < .64 ? Math.exp(-7 * Math.max(0, age - .13)) : 0
    const drop = pop && age < .13 ? 1 - (age / .13) ** 2 : 0
    const impact = pop * cos(27 * (age - .13)) * ease(.09, .13, age)
    const sy = 1 - impact * .141 + drop * .053
    const fall = current.broken && i >= parts / 2
    b.push(0, fall ? -.07 : .38 * drop, fall ? .14 : 0, 0, 1 + .092 * impact, fall ? -.24 : .061 * drop, fall ? .29 : 0, sy * (fall ? .57 : 1))
    return current.colour && i >= parts / 2 ? accent : s?.m ? tint[s.m] : base
  }
  function end() { b.pop(); b.ghost = false }
  const assembly = { b, part, end, ready: false }
  function construct(o: ObjectView, d = '') {
    const ready = o.ready && !o.broken, kind = o.kind
    const seed = state.seed, detailed = b.detail(o.x, state.pos.y, o.z)
    accent = (o.colour && c.colours[o.colour]) || (o.centrepiece ? c.turquoise : c.lacquer[seed % c.lacquer.length])
    const painted = o.colour ? accent : c.timber[seed % c.timber.length]
    let parts = 4
    let color: number
    b.ao(0, .015, 0, kind === 'garden_bed' ? 1.51 : 1.27, kind === 'footbridge' ? 1.87 : .92)
    assembly.ready = ready
    if (d && drawDesign(assembly, o, d, accent, seed, time)) {
      if (o.cracked || o.broken) for (let i = 0; i < 5; i++) b.piece('board', i % 2 ? c.tan : c.wood, rand(-.562, .562), .083, rand(.348, .73), .217, .065, .056, 'clay', .32, rand(0, tau))
      return
    }
    switch (kind) {
      case 'garden_bed':
        part(0, 4)
        b.piece('box', c.soil, 0, .126, 0, 1.54, .244, 1.052)
        if (detailed) for (let j = 0; j < 76; j++) {
          const r = rand(.035, .118)
          b.piece('bud', pick(c.clods), rand(-.68, .68), .237, rand(-.433, .433), r, r * .57, r)
        }
        end()
        for (let k = -1; k <= 1; k += 2) {
          color = part(k === 1 ? 2 : 1, 4, painted)
          b.piece('box', color, 0, .142, .518 * k, 1.628, .284, .095)
          b.piece('board', c.cut, 0, .273, .518 * k, 1.628, .046, .103)
          if (detailed) for (let j = 0; j < 12; j++) b.piece('pip', j % 2 ? c.wood : c.tan, rand(-.589, .589), rand(.036, .228), k * .567, rand(.047, .143), .008, .004)
          end()
        }
        color = part(3, 4, painted)
        for (let k = -1; k <= 1; k += 2) {
          b.piece('box', color, k * .769, .142, 0, .101, .282, 1.05)
          for (let j = -1; j <= 1; j += 2) {
            b.piece('box', c.wood, k * .747, .163, j * .515, .143, .332, .146)
            b.piece('board', c.cut, k * .747, .329, j * .515, .146, .031, .151)
            b.piece('bud', c.bark, k * .747, .162, j * .596, .029)
          }
        }
        end()
        if (ready) {
          b.push(-.532, .251, .413, .14, .78, .16)
          b.piece('board', c.tan, 0, .213, 0, .074, .46, .05)
          b.piece('box', c.wood, 0, .411, 0, .471, .358, .085)
          b.piece('box', c.milk, 0, .411, .041, .418, .304, .049)
          b.piece('cone', c.peach, 0, .38, .08, .073, .18, .04, 'clay', PI - .48)
          for (let i = -1; i <= 1; i++) b.piece('pip', c.fern, .059 + i * .036, .494, .086, .026, .065, .024, 'leaf', -i * .66)
          b.pop()
          reset(seed + 17)
          if (o.growth !== null) for (let i = -1; i <= 1; i++) for (let k = -1; k <= 1; k += 2) carrot(b, i * .469, k * .206, o.growth, detailed)
        }
        break
      case 'bench': {
        for (let k = -1; k <= 1; k += 2) {
          color = part(k === 1 ? 1 : 0, 4, c.wood)
          b.piece('box', color, k * .554, .182, 0, .174, .367, .541)
          b.piece('box', color, k * .554, .511, -.24, .093, .819, .097, 'clay', 0, 0, -.126)
          end()
        }
        part(2, 4, painted)
        const stone = o.slots[0]?.m === 'stone'
        for (let i = -1; i <= 1; i++) b.piece('box', stone ? c.stones[seed % 4] : painted, 0, .387, i * .209, 1.511, .11, .196)
        end()
        part(3, 4, painted)
        if (seed % 3 === 0) {
          for (let j = -3; j <= 3; j++) b.piece('box', j % 2 ? painted : accent, j * .203, .694, -.244, .19, .56 - .018 * j * j, .114, 'clay', 0, 0, -.126)
        } else {
          for (let i = 0; i < 2; i++) b.piece('box', i || seed % 3 === 1 ? accent : painted, 0, .659 + i * .203, -.232 - i * .03, 1.51, .184, .095)
          if (seed % 2) b.piece('star', c.butter, 0, .845, -.19, .114)
        }
        end()
        if (ready) {
          if (detailed) for (let k = -1; k <= 1; k += 2) for (let i = 0; i < 2; i++) b.piece('pip', c.bark, .554 * k, .659 + i * .203, -.18 - i * .03, .029)
          if (seed % 4 === 0 && air.day.value > .3) bluebird(b, time, .32, .951, -.251, .58)
        }
        break
      }
      case 'shelter':
        for (let k = -1; k <= 1; k += 2) {
          color = part(k === 1 ? 1 : 0, 4, c.wood)
          for (let j = -1; j <= 1; j += 2) {
            b.piece('pole', color, k * .905, .91, j * .706, .077, 1.82, .077)
            b.piece('pole', c.bark, k * .905, .158, j * .706, .115, .326, .115)
          }
          b.piece('box', color, k * .508, .285, 0, .998, .167, 1.62)
          end()
          part(k === 1 ? 3 : 2, 4, c.straw)
          b.push(k * .609, 2.031, 0, 0, 1, -k * .488)
          for (let i = -5; i <= 5; i++) b.piece('box', (i + seed) % 3 ? accent : c.linen, 0, 0, i * .187, 1.452, .193, .205)
          b.piece('box', c.wood, 0, -.063, 1.034, 1.472, .145, .128)
          b.pop(); end()
        }
        if (ready) {
          b.piece('box', accent, 0, 2.371, 0, .199, .175, 2.214)
          for (let i = -3; i <= 3; i++) b.piece('flag', c.flags[(i + 3 + seed) % 5], i * .227, 1.802 + .02 * i * i, 1, .109, .22, .029, 'flag')
        }
        break
      case 'chest': case 'handcart': {
        const cart = kind === 'handcart', y = cart ? .417 : .123, d = cart ? .511 : .325
        color = part(0, 4, c.wood)
        b.piece('box', color, 0, y, 0, .869, .178, d * 2)
        end()
        for (let k = -1; k <= 1; k += 2) {
          color = part(k === 1 ? 2 : 1, 4, painted)
          for (let j = 0; j < 2; j++) {
            b.piece('box', color, 0, y + .142 + j * .162, d * k, .902, .154, .086)
            b.piece('box', color, .422 * k, y + .142 + j * .162, 0, .079, .154, 2 * d)
          }
          if (cart) {
            b.piece('board', c.wood, k * .348, .384, .79, .076, .078, 1.272, 'clay', 0, 0, -.14)
            b.piece('ring', c.bark, k * .519, .324, 0, .298, .298, .298, 'clay', 0, PI / 2)
            for (let j = 0; j < 4; j++) b.piece('board', c.cut, k * .519, .324, 0, .062, .612, .051, 'clay', 0, 0, j * PI / 4)
            b.piece('bud', c.honey, k * .563, .324, 0, .092)
          }
          end()
        }
        color = part(3, 4, painted)
        if (cart) b.link(color, -.578, .324, 0, .578, .324, 0, .074)
        else b.piece('box', color, 0, .609, 0, .976, .189, .778)
        end()
        if (ready) {
          for (let k = -1; k <= 1; k += 2) b.piece('board', c.iron, .352 * k, y + .216, d + .053, .068, .557, .047)
          if (cart) { b.push(0, .483, 0, .09); bundle(b, 'wood'); b.pop() }
          else b.piece('box', c.honey, 0, .486, .421, .187, .221, .073)
        }
        break
      }
      case 'gate': case 'drying_rack': {
        const gate = kind === 'gate', h = gate ? 1.814 : 1.394
        for (let k = -1; k <= 1; k += 2) {
          color = part(k === 1 ? 1 : 0, 4, c.wood)
          b.piece('pole', color, .711 * k, h * .5, 0, .077, h, .077)
          b.piece('box', color, .711 * k, .105, 0, .207, .217, .638)
          end()
        }
        for (let i = 0; i < 2; i++) {
          color = part(2 + i, 4, gate ? painted : c.cut)
          b.piece('box', color, 0, h - i * (gate ? .168 : .604), 0, 1.689, .117, .122)
          end()
        }
        if (ready && !gate) {
          for (let j = -1; j <= 1; j += 2) b.piece('ring', c.linen, j * .711, h - .076, 0, .085, .085, .085, 'clay', 0, 0, PI / 2)
        }
        if (ready && gate) {
          for (let i = -3; i <= 3; i++) b.piece('flag', c.flags[(i + 3 + seed) % 5], i * .189, h - .316, .05, .087, .179, .024, 'flag')
        } else if (ready) {
          for (let j = 0; j < min(o.rackLoad, 8); j++) {
            const x = (j % 4 - 1.5) * .31, y = h - .234 - .601 * Math.floor(j / 4)
            for (let i = -2; i <= 2; i++) b.piece('bud', i % 2 ? c.straw : c.tan, x + i * .046, y, .062, .036, .246, .044, 'leaf', i * .064)
            b.piece('board', c.linen, x, y + .093, .108, .262, .054, .058)
          }
        }
        break
      }
      case 'footbridge':
        parts = 10
        for (let i = 0; i < 10; i++) {
          const z = (i - 4.5) * .306, h = .016 + .19 * cos(z * 1.03)
          color = part(i, 10, painted)
          b.piece('box', color, 0, h, z, 1.637, .136, .304, 'clay', 0, 0, .195 * sin(z * 1.03))
          if (i % 3 === 0) for (let k = -1; k <= 1; k += 2) b.piece('pole', c.bark, k * .713, h + .287, z, .077, .873, .077)
          end()
          if (ready && i < 9) for (let k = -1; k <= 1; k += 2) b.link(c.cut, k * .713, h + .659, z, k * .713, .675 + .19 * cos((z + .306) * 1.03), z + .306, .051)
        }
        break
      default:
        color = part(0, 4, c.stones[1]); b.piece('box', color, 0, .102, 0, .732, .226, .731); end()
        color = part(1, 4, c.tan); b.piece('pole', color, 0, .528, 0, .112, .884, .112); end()
        color = part(2, 4, accent); b.piece('box', color, 0, .993, 0, .557, .549, .516); end()
        color = part(3, 4, c.scarlet)
        for (let k = -1; k <= 1; k += 2) b.piece('box', color, k * .169, 1.332, 0, .483, .097, .649, 'clay', -k * .64)
        end()
        if (ready) {
          b.piece('bud', c.ink, 0, 1.047, .256, .121, .121, .027)
          b.link(c.cut, 0, .891, .261, 0, .891, .47, .026)
          if (seed % 3 === 1) b.piece('star', c.honey, 0, 1.335, .336, .118)
          if (seed % 3 === 2) b.piece('banner', accent, 0, 1.61, 0, .453, .217, .344, 'silk')
          if (seed % 3 === 2) b.piece('pole', c.tan, 0, 1.556, 0, .023, .341, .023)
          if (seed % 3 === 0) bluebird(b, time, 0, .928, .364, .32)
        }
    }
    if (o.slots.length > parts && (detailed || !ready)) {
      for (let i = 0; i < o.slots.length; i++) {
        color = part(i, o.slots.length, c.honey)
        const span = kind === 'handcart' || kind === 'chest' ? .94 : 1.61
        const w = span / o.slots.length
        const depth = kind === 'bench' ? .71 : kind === 'shelter' ? 1.53 : 1.08
        b.piece('box', color, w * (i + .5) - span * .5, .048, 0, w * .96, .104, depth)
        b.piece('pip', c.cut, w * (i + .5) - span * .5, .057, depth * .5, .026)
        end()
      }
    }
    if (o.cracked || o.broken) {
      const h = kind === 'bench' ? .413 : kind === 'garden_bed' ? .179 : kind === 'footbridge' ? .242 : (heights[kind] ?? 1) * .65
      const face = kind === 'garden_bed' ? .574 : kind === 'chest' ? .383 : kind === 'handcart' ? .562 : kind === 'shelter' ? .799 : .317
      b.piece('board', c.ink, .153, h + .034, face, .028, .119, .029, 'clay', .47)
      b.piece('board', c.bark, .163, h - .059, face, .033, .119, .037, 'clay', -.63)
      for (let i = 0; i < 6; i++) b.piece('board', i % 2 ? c.wood : c.cut, rand(-.71, .71), .078, rand(.36, .65), .203, .071, .049, 'clay', .359, rand(0, tau))
    }
  }
  function update(_dt: number, m: SceneModel) {
    time = m.time
    let bridge = false
    nObjects = m.objects.length
    for (let i = 0; i < nObjects; i++) {
      const o = m.objects[i], span = records.length
      if (i >= span) records.push(track())
      state = records[i]
      if (state.id !== o.id) {
        for (let j = i + 1; j < span; j++) if (records[j].id === o.id) {
          records[i] = records[j]; records[j] = state; state = records[i]; break
        }
      }
      const fresh = state.id !== o.id
      if (fresh) {
        state.ready = o.ready; state.finished = -100; state.times.fill(-100); state.id = o.id; state.filled = 0
        let seed = 2522
        for (let k = 0; k < o.id.length; k++) seed = (Math.imul(seed, 31) + o.id.charCodeAt(k)) >>> 0
        state.seed = seed
      }
      let bits = 0
      for (let j = 0; j < o.slots.length; j++) if (o.slots[j].filled) {
        bits |= 1 << j
        if (!fresh && !(state.filled & (1 << j))) state.times[j] = time
      }
      if (o.ready && !state.ready) state.finished = time
      state.ready = o.ready
      state.filled = bits
      const cross = o.kind === 'footbridge', y = cross ? 0 : g.heightAt(o.x, o.z)
      bridge ||= cross
      const d = design(o)
      const height = heightOf(d, state.seed) ?? heights[o.kind] ?? 1.5
      if (d.startsWith('tiny') && o.ready) lane(b, m.objects, i)
      state.pos.set(o.x, y + height * (o.broken ? .61 : 1), o.z)
      reset(state.seed)
      b.push(o.x, y, o.z, o.rotation)
      if (height > 1.53) b.obstruction(o.centrepiece ? .77 : o.theme ? .294 : .96, height)
      if (!o.ready && !cross) site(b, o)
      current = o; construct(o, d)
      decorate(b, o, height, time)
      const u = (time - state.finished) / .88
      if (o.ready && u >= 0 && u < 1) {
        const r = (o.centrepiece ? 1.6 : o.theme === 'tiny' ? .47 : .823) * (.65 + .48 * u)
        for (let j = 0; j < 8; j++) {
          const angle = j * PI / 4 + .52 * u
          const size = .089 * sin(PI * u) * (.8 + .3 * cos(j * 3))
          b.piece('star', j % 2 ? c.butter : c.milk, r * sin(angle), height * (.43 + .57 * u) + .142 * cos(j * 4), r * cos(angle), size, size, size, 'glow', angle)
        }
      }
      b.pop()
    }
    if (!bridge && m.bridge) {
      state = bridgeState; current = crossing
      b.push(crossing.x, 0, crossing.z); construct(crossing); b.pop()
    }
    nSources = m.sources.length
    for (let i = 0; i < nSources; i++) {
      reset(562 + i)
      const s = m.sources[i], x = s.x, z = s.z, f = s.fullness, y = g.heightAt(x, z)
      if (i >= sources.length) sources.push(track())
      sources[i].id = s.id
      sources[i].pos.set(x, y + (s.kind === 'tree' ? 1.06 : .42), z)
      if (s.kind === 'tree') orchard(b, x, y, z, .9 + rand(-.09, .198), 0, true, f)
      else if (s.kind === 'reed_patch') cattails(b, x, y, z, Math.ceil(f * 7))
      else if (s.kind === 'seed_spot') {
        for (let j = 0; j < Math.ceil(6 * f); j++) {
          const dx = x + rand(-.34, .34), dz = z + rand(-.24, .24), h = rand(.32, .63)
          b.piece('pole', c.fern, dx, y + h / 2, dz, .018, h, .018, 'leaf')
          b.piece('bud', c.straw, dx, y + h, dz, .068, .167, .068, 'leaf', .16)
        }
      } else {
        for (let j = 0; j < Math.ceil(12 * f); j++) {
          const a = j * 2.4, r = .59 - j * .039
          b.piece('bud', s.kind === 'clay_bank' ? c.clay : pick(c.stones), x + sin(a) * r, y + .071 + j * .048, z + cos(a) * r, .301, .251, .293)
        }
      }
    }
    for (let i = 0; i < m.loose.length; i++) {
      const p = m.loose[i]
      b.push(p.x, g.heightAt(p.x, p.z), p.z, i * 2.4)
      b.ao(0, .014, 0, .55, .467)
      if (!p.special) bundle(b, p.m)
      b.pop()
    }
    reset(712)
    for (let i = 0; i < m.paths.length; i++) {
      const p = m.paths[i]
      if (!'TQ'.includes(g.tile(p.x, p.z))) pave(b, p.x, p.z, false, false, g.heightAt(p.x, p.z))
    }
  }
  return { update, objectTop: (id: string) => find(records, nObjects, id), sourceAt: (id: string) => find(sources, nSources, id) }
}
