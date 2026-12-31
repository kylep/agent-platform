import * as T from 'three'
import * as c from './palette'
import { paint } from './paint'
import { abs, cos, ease, max, min, pick, rand, sin, Studio, tau } from './studio'

export const waterY = -.215
export function landscape(parent: T.Group, b: Studio, terrain: string[]) {
  const tile = (x: number, z: number) => terrain[Math.floor(z + 20)]?.[Math.floor(x + 32)] || 'G'
  const stream = (x: number) => -13.5 + .079 * sin(x * 1.23) + .046 * sin(x * 2.7) + .11 * sin(x * .47)
  function coast(x: number, z: number) {
    let d = abs(z - stream(x)) - .539 - .049 * sin(3 * x)
    if (z > -11 && z < 2 && x > 8 && x < 25) {
      // Smooth the discrete pond mask while preserving every water tile centre.
      const u = x - .5 + .11 * sin(z * 2.6), v = z - .5 + .12 * sin(x * 2.1), i = Math.floor(u), j = Math.floor(v)
      let sum = 0
      for (let a = i - 1; a <= i + 2; a++) for (let k = j - 1; k <= j + 2; k++) {
        if (tile(a + .5, k + .5) === 'P') sum += max(0, 1.27 - abs(u - a)) * max(0, 1.27 - abs(v - k))
      }
      d = min(d, .905 - sum * .77)
    }
    return d
  }
  function land(x: number, z: number) {
    const hill = ease(16, 26, x) * ease(2, 13, z) * (2.75 + .55 * sin(.48 * x) + .27 * cos(z * .61))
    const margin = ease(0, 9, max(abs(x) - 30, abs(z) - 17))
    const rolling = margin * (1.68 + 1.15 * sin(.24 * x + .31 * z) + .63 * sin(.5 * z)) +
      .34 * ease(-10, -20, x) * (.5 + .5 * cos(x * .8 + sin(z * .55)))
    const d = coast(x, z)
    return (hill + rolling) * ease(-.15, 1.4, d) - .51 * (1 - ease(-.31, .22, d))
  }
  let bridge = false
  function heightAt(x: number, z: number) {
    if (bridge && abs(x + 1.5) < .81 && abs(z + 13.5) < 1.52) return .085 + .19 * cos((z + 13.5) * 1.03)
    if (abs(z + 4.5) < .87 && x > 8.35 && x < 12.24) return .16
    const t = tile(x, z)
    return max(t === 'P' || t === 'S' ? waterY : 0, land(x, z)) + (t === 'T' || t === 'Q' ? .042 : 0)
  }
  const color = new T.Color(), end = new T.Color()
  const geometries: T.BufferGeometry[] = []
  function patch(x0: number, z0: number, w: number, d: number, n: number, water = false) {
    const positions: number[] = [], indices: number[] = [], colors: number[] = []
    for (let j = 0; j <= d * n; j++) for (let i = 0; i <= w * n; i++) {
      const x = x0 + i / n, z = z0 + j / n, dist = coast(x, z), t = tile(x, z)
      positions.push(x, water ? waterY : land(x, z), z)
      if (water) color.setHex(c.shallows).lerp(end.setHex(c.deep), ease(0, -.91, dist))
      else {
        color.setHex(t === 'Q' || t === 'K' ? c.loam : t === 'A' ? c.sand : t === 'W' ? c.mossy : c.turf)
        if (t === 'W') color.lerp(end.setHex(c.shadow), .35 + .34 * sin(x * 1.1 + z))
        color.lerp(end.setHex(c.loam), 1 - ease(.03, .26, dist))
      }
      colors.push(color.r, color.g, color.b)
      if (i && j) {
        const p = j * (w * n + 1) + i
        indices.push(p - w * n - 2, p - 1, p, p, p - w * n - 1, p - w * n - 2)
      }
    }
    const g = new T.BufferGeometry()
    g.setAttribute('position', new T.Float32BufferAttribute(positions, 3))
    g.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
    g.setIndex(indices); g.computeVertexNormals()
    const mesh = new T.Mesh(g, paint(c.white, water ? 'water' : 'meadow'))
    mesh.receiveShadow = true; parent.add(mesh); geometries.push(g)
  }
  patch(-84, -74, 168, 148, 1)
  // Replace the coarse centre with finely sampled lips at the waterline.
  const base = geometries[0], idx = base.getIndex()!, remainder: number[] = []
  for (let i = 0; i < idx.count; i += 6) {
    const k = idx.getX(i), x = k % 169 - 84, z = Math.floor(k / 169) - 74
    if (x >= -44 && x < 44 && z >= -16 && z < -11 || x >= 8 && x < 26 && z >= -11 && z < 3) continue
    for (let j = 0; j < 6; j++) remainder.push(idx.getX(i + j))
  }
  base.setIndex(remainder)
  patch(-44, -16, 88, 5, 6); patch(8, -11, 18, 14, 7)
  patch(-44, -15, 88, 3, 3, true); patch(9, -10, 16, 12, 5, true)
  for (let j = 0; j < 40; j++) for (let i = 0; i < 64; i++) {
    const t = terrain[j][i], x = i - 31.5, z = j - 19.5
    if (t === 'Q' || t === 'T' || t === 'K') pave(b, x, z, t === 'Q', t === 'K')
  }
  for (let i = 0; i < 580; i++) {
    let x = rand(-39, 39), z = stream(x) + (rand() < .5 ? -1 : 1) * rand(.446, .734)
    if (i > 360) {
      const a = rand(0, tau)
      x = 16.5 + cos(a) * rand(4.4, 6.7); z = -4.5 + sin(a) * rand(2.6, 4.3)
      if (abs(coast(x, z)) > .56) continue
    }
    const r = rand(.08, .34)
    b.piece('bud', pick(c.rocks), x, -.193, z, r, r * .86, r * .82, 'clay', rand(-.32, .32), rand(0, tau))
    if (i % 7 === 0) b.piece('bud', c.moss, x, -.19 + r * .65, z, r * .86, r * .34, r * .64, 'leaf')
  }
  return { tile, land, coast, stream, heightAt, setBridge(on: boolean) { bridge = on }, dispose() { for (const g of geometries) g.dispose() } }
}
export type Land = ReturnType<typeof landscape>
export function pave(b: Studio, x: number, z: number, square = false, work = false, y = 0) {
  if (square || work) {
    for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) {
      const dx = (i - .5) * .5 + (j ? .12 : 0)
      b.piece('box', pick(work ? c.rocks : c.paving), x + dx, y - .038, z + (j - .5) * .5, .49, rand(.14, .174), .489, 'clay', 0, rand(-.039, .039))
    }
  } else {
    for (let i = -1; i <= 1; i++) {
      b.piece('bud', pick(c.paving), x + i * .303, y - .04, z + rand(-.09, .09), rand(.25, .36), .1, rand(.38, .52), 'clay', 0, rand(-.35, .35))
    }
  }
}
