import * as c from './palette'
import { type Land, waterY } from './land'
import { abs, cos, pick, PI, rand, sin, sqrt, Studio, tau } from './studio'

export function flower(b: Studio, x: number, y: number, z: number, s: number, color: number, lily = false) {
  if (x > -11 && x < -5 && z > -6.5 && z < 5) s *= .39
  const variation = sin(x * 138.4 + z * 57.9)
  const h = lily ? .04 : rand(.24, .59) * s * (1 + variation * .16)
  b.piece('flower', color, x, y + h * .671, z, .157 * s, .121 * s, .157 * s, 'leaf')
  if (!lily) {
    b.piece('pip', c.fern, x, y + h * .48, z, .021, h * .61, .021, 'leaf')
    for (let k = -1; k <= 1; k += 2) b.piece('pip', pick(c.leaves), x + k * .063 * s, y + h * .4, z, .064 * s, .145 * s, .051 * s, 'leaf', -k * .8)
  }
  b.push(x, y + h, z, rand(-.97, .97), s, rand(-.54, .54), lily ? -1.31 : rand(-.92, -.29))
  const count = lily ? 8 : variation < -.45 ? 5 : variation < .4 ? 7 : 4
  for (let i = 0; i < count; i++) {
    const a = tau * i / count
    b.piece('petal', color, sin(a) * .085, cos(a) * .085, .012, .33 / count, .09 - .023 * variation, .052, 'petals', -a, 0, .34 + .26 * variation)
  }
  b.piece('petal', c.honey, 0, 0, .073, .062, .062, .046, 'petals')
  b.pop()
}
export function flowers(b: Studio, g: Land, x: number, z: number, n: number, r: number, scale = 1) {
  const palette = [pick(c.petals), pick(c.petals), pick(c.petals), c.milk, c.butter]
  for (let j = 0; j < n; j++) {
    const a = rand(0, tau), d = r * sqrt(rand()), u = x + d * cos(a), v = z + d * sin(a)
    if (g.coast(u, v) < .06 || 'QTKPD'.includes(g.tile(u, v))) continue
    // Edge the beds and the fountain, leaving the planting rows clear.
    const nearBed = u > -12.8 && u < -6.15 && v > 8.03 && v < 9.52
    const dz = nearBed ? 7.59 + .24 * sin(u * 4 + v) : (u - .5) ** 2 + (v + 3.66) ** 2 < 2.14 ? -5.24 : v
    flower(b, u, g.land(u, dz), dz, rand(.49, 1.16) * scale, pick(palette))
  }
}
export function shrub(b: Studio, x: number, y: number, z: number, r: number) {
  b.ao(x, y + .014, z, 2 * r, 1.46 * r)
  for (let j = 0; j < 6; j++) {
    const dx = x + rand(-r, r), dz = z + rand(-r, r) * .63, h = r * rand(.42, .93)
    b.piece('bud', pick(c.leaves), dx, y + .13, dz, h, h, h, 'leaf')
    for (let k = 0; k < 7; k++) {
      const a = rand(0, tau)
      b.piece('pip', pick(c.tips), dx + h * .72 * sin(a), y + .15 + h * .68, dz + h * .72 * cos(a), .1, .18, .093, 'leaf', rand(-1, 1))
    }
  }
}
export function cattails(b: Studio, x: number, y: number, z: number, num: number) {
  for (let i = 0; i < num; i++) {
    const dx = x + rand(-.32, .32), dz = z + rand(-.27, .27), h = rand(.39, .89), a = rand(-.16, .16)
    b.link(c.pine, dx, y - .21, dz, dx + a, y + h, dz, .018, 'leaf')
    b.piece('bud', c.wood, dx + a, y + h, dz, .064, .172, .062, 'leaf', -a)
    for (let j = -1; j <= 1; j += 2) b.piece('bud', pick(c.leaves), dx + j * .08, y + .09, dz, .076, h * .76, .061, 'leaf', -j * rand(.23, .71))
  }
}

export function orchard(b: Studio, x: number, y: number, z: number, s: number, fruit = 0, forest = false, full = 1, detail = true) {
  b.push(x, y, z, rand(0, tau), s)
  b.obstruction(1.85 * s, 5.17 * s)
  const tall = forest ? 1.25 : 1
  b.ao(0, .016, 0, 2.25, 1.86)
  b.piece('pole', forest ? c.bark : c.wood, 0, .196, 0, .375, .52, .375)
  b.piece('pole', c.cut, 0, .459, 0, .308, .013, .308)
  for (let k = -1; k <= 1; k += 2) {
    for (let i = 0; i < 3; i++) b.piece('bud', forest ? c.bark : c.wood, k * .31, .11, i * .28 - .26, .347, .151, .144, 'clay', -k * .44)
  }
  if (full <= 0) { b.pop(); return }
  const trunk = 2.57 * tall * (.7 + .3 * full)
  b.piece('pole', forest ? c.bark : c.wood, 0, trunk * .51, 0, .289, trunk, .289)
  for (let k = -1; k <= 1; k += 2) b.link(forest ? c.bark : c.wood, 0, trunk * .49, 0, k * .79, trunk, 0, .162)
  const n = detail ? 14 : 7
  for (let i = 0; i < n; i++) {
    const h = i / n, a = i * 2.4, l = 1.21 * sqrt(1 - h * h)
    const bx = sin(a) * l, by = trunk + h * 1.79, bz = cos(a) * l
    const r = (detail ? 1.02 : 1.31) * (.48 + .52 * full)
    if (i / n > full + .12) continue
    b.piece('crown', pick(forest ? c.dark : c.canopy), bx, by, bz, r, r * (1 + .089 * sin(a)), r, 'crown', a)
    if (!detail) continue
    for (let j = 0; j < 12; j++) {
      const v = rand(-1, 1), angle = rand(0, tau), rad = sqrt(1 - v * v) * r
      const dx = bx + rad * sin(angle), dy = by + v * r, dz = bz + rad * cos(angle)
      if (j === 1 && fruit) {
        b.piece('bud', fruit, dx, dy - .107, dz, .184, .178, .181, 'glaze')
        b.piece('pip', c.pine, dx + .061, dy + .066, dz, .053, .123, .074, 'leaf', -.96)
      } else {
        const tint = pick(forest ? c.leaves : c.tips)
        b.push(dx, dy, dz, angle, 1, 0, rand(0, 2) * .22 - v)
        b.piece('pip', tint, .081, .053, 0, .104, .195, .061, 'leaf', -.84)
        b.piece('pip', tint, -.064, .065, .021, .088, .157, .064, 'leaf', .54)
        b.pop()
      }
    }
  }
  b.pop()
}
function spruce(b: Studio, x: number, y: number, z: number, s: number) {
  b.push(x, y, z, 0, s)
  b.obstruction(1.26 * s, 4.9 * s)
  b.piece('pole', c.bark, 0, .98, 0, .21, 2, .21)
  for (let j = 0; j < 3; j++) {
    const r = 1.35 - .244 * j
    b.piece('cone', c.dark[j], 0, 1.95 + j * .99, 0, r, 2.19, r, 'leaf')
    for (let i = 0; i < 7; i++) {
      const a = tau * i / 7
      b.piece('bud', c.dark[j], sin(a) * r * .75, 1.09 + j * .99, cos(a) * r * .75, r * .49, .51, r * .49, 'leaf')
    }
  }
  b.pop()
}
function mushroom(b: Studio, x: number, y: number, z: number, s: number) {
  b.push(x, y, z, rand(-.4, .4), s, rand(-.21, .21))
  b.piece('bud', c.linen, 0, .21, 0, .135, .27, .135)
  b.piece('ball', c.scarlet, 0, .408, 0, .325, .234, .325)
  b.piece('bud', c.milk, 0, .328, 0, .316, .084, .316)
  for (let i = 0; i < 8; i++) {
    const a = i * 2.4, r = sqrt(1 - (i / 8) ** 2)
    b.piece('pip', c.milk, sin(a) * r * .31, .421 + .214 * i / 8, cos(a) * r * .31, .054)
  }
  b.pop()
}
export function greenery(b: Studio, g: Land) {
  for (let i = 0; i < 66500; i++) {
    const x = rand(-34, 34), z = rand(-21, 21), t = g.tile(x, z)
    if ('QSTKPD'.includes(t) || g.coast(x, z) < .09) continue
    const h = rand(.052, .22) * (x > -10 && x < -4.8 && z > -6.1 && z < 5 ? .29 : 1) * (t === 'A' ? .39 : t === 'N' ? .62 : 1)
    b.piece('tuft', pick(t === 'W' ? c.leaves : c.grass), x, g.land(x, z) - .005, z, h, h, h, 'grass', 0, rand(0, tau))
    if (i % 13 === 0) b.piece('pip', pick(c.petals), x, g.land(x, z) + .024, z, .048, .022, .039)
  }
  for (let i = 0; i < 260; i++) {
    const x = rand(-34, 34), z = rand(-22, 21)
    if (!'GHFW'.includes(g.tile(x, z))) continue
    flowers(b, g, x, z, 16, rand(.58, 1.52))
  }
  for (const [x, z, n, r] of [
    [-12.15, 11.54, 32, .88], [-6.46, 11.52, 27, .65], [-11.4, 12.69, 32, .8], [-7.79, 12.91, 31, .85],
    [-11.77, 9.19, 29, .64], [-6.43, 8.9, 31, .64], [-10.7, 8.01, 23, .72], [-8.94, 7.48, 21, .82],
    [-4.3, 3.5, 43, 1.24], [4.15, 4.5, 22, .92], [-3.74, -1.66, 37, .82], [4.36, -2.88, 43, 1.24],
    [7.94, 9.51, 33, .82], [4.17, 8.97, 24, .66], [9.08, 7.62, 44, .86], [7.72, -3.16, 40, .97],
    [10.15, -1.12, 34, .94], [9.6, -6.14, 38, .77], [-21.12, -3.6, 32, .86], [-18.7, -5, 27, .97]
  ]) flowers(b, g, x, z, n, r)
  for (const [x, z, r] of [
    [-12.69, 11.84, .61], [-6.25, 11.88, .55], [-12.53, 8.39, .86], [-7.32, 7.19, .79], [-9, 6.56, .71],
    [4.4, 3.64, .6], [-4.45, 3.2, .72], [-4.16, -1.44, .43], [2.62, -3.71, .87], [4.92, -3.23, .61],
    [8.63, 6.3, .74], [9.23, 8.93, .66], [3.98, 5.77, .62], [7.73, -2.23, .57], [9.2, -7.4, .81],
    [-17.55, -6.6, 1], [-23.4, -4.2, .88], [-20, -7.71, .74], [-19.48, -2.84, .63]
  ]) shrub(b, x, g.land(x, z), z, r)
  for (const [x, z, s] of [
    [-14.46, 7.44, 1.03], [-5.57, 5.28, .92], [-10.88, 4.15, .85], [-15.46, 13.09, 1.18],
    [-4.82, -5.09, .95], [4.75, -5.74, 1.21], [7.92, -8.47, .96], [1.06, -9.98, .97],
    [-8.73, -8.27, .92], [-11.9, -11, .97], [10.66, 4.84, 1.16], [14.81, 6.3, 1.1],
    [20.77, 2.88, 1.04], [24.9, -6.44, 1.21], [19.65, -10.85, .93], [12.72, -10.68, .94],
    [3.55, -17.53, 1.21], [-6.39, -17.7, .92], [.36, 15.61, 1.04], [10.78, 15.5, .97]
  ]) orchard(b, x, g.land(x, z), z, s, pick([c.scarlet, c.peach, c.honey]))
  for (let i = 0; i < 52; i++) {
    const x = rand(-30, -12), z = rand(-11.31, 7.16)
    if (g.tile(x, z) !== 'W' || abs(x + 20.68) < 2.96 && abs(z + 3.49) < 5) continue
    if (i % 5 === 0) spruce(b, x, g.land(x, z), z, rand(.86, 1.51))
    else shrub(b, x, g.land(x, z), z, rand(.52, 1.17))
  }
  for (let i = 0; i < 87; i++) {
    const x = rand(-29, -11), z = rand(-11, 7)
    for (let j = 0; j < 3; j++) {
      const dx = x + rand(-.4, .4), dz = z + rand(-.29, .29)
      mushroom(b, dx, g.land(dx, dz), dz, rand(.29, .85))
    }
  }
  for (let i = 0; i < 177; i++) {
    const x = rand(-51, 51), z = rand(-39, 39)
    if (abs(x) < 31 && abs(z) < 21 || g.coast(x, z) < .6) continue
    if (i % 2) spruce(b, x, g.land(x, z), z, rand(.86, 1.87))
    else orchard(b, x, g.land(x, z), z, rand(.81, 1.72), 0, i % 3 === 0, 1, false)
  }
  for (let i = 0; i < 64; i++) {
    const a = tau * i / 64, r = rand(47, 59)
    b.piece('ball', pick(c.hills), cos(a) * r, -4, sin(a) * r, rand(7, 14), rand(9, 19), 10)
    b.piece('cloud', c.milk, cos(a) * r, rand(11, 21), sin(a) * r, rand(3, 9), rand(1, 2.4), 3)
  }
  for (let i = 0; i < 95; i++) {
    const x = rand(10, 22.6), z = rand(-8.4, -.7), r = rand(.127, .36)
    if (g.coast(x, z) > -.29 || abs(x - 17.34) < 3.06 && abs(z + 4.5) < 1.67) continue
    b.piece('bud', pick(c.leaves), x, waterY + .014, z, r, .032, r * .86)
    if (i % 3 === 0) flower(b, x, waterY + .06, z, .86, pick([c.rose, c.blush, c.milk]), true)
  }
  for (let i = 0; i < 53; i++) {
    const x = rand(-33, 33), z = g.stream(x)
    if (abs(x + 1.5) > 2) cattails(b, x, waterY, z + (i % 2 ? .58 : -.57), 3)
  }
  for (let i = 0; i < 14; i++) {
    const a = rand(-PI / 2, PI / 2)
    cattails(b, 16.5 + 5.51 * cos(a), waterY, -4.5 + 3.46 * sin(a), 5)
  }
}

export function wilds(b: Studio, g: Land) {
  for (const [x, z] of [
    [-26, 3.8], [-28.16, -.8], [-25.42, -2.51], [-23.62, 1.24], [-20.88, 4.52], [-18.43, 2.39], [-16.48, -.4],
    [-14, 4], [-13.62, -2.38], [-15.6, 5.81], [-12.32, 2], [-11.89, -5.43], [-22.84, -10.64], [-19.47, -10.66],
    [-23.17, -16.28], [-11.71, -17.92], [-8.13, -15.99], [-4.48, -19.52], [8.02, -18.63], [15.9, -17.41],
    [12.71, -16.44], [18.33, -18.71], [27.23, -12.06], [31.55, -8.01], [28.21, -18.95],
    [-29.64, 14.8], [-25.74, 16.8], [-19.1, 15.41], [-16.36, 16.55], [-12.7, 18.11], [-7.28, 18.29],
    [3.3, 18.61], [8.41, 19.14], [13.87, 18.73], [21.48, 17.19], [24.87, 15.93], [30.91, 5.38], [21.47, 7.41]
  ]) {
    if (rand() < .29) spruce(b, x, g.land(x, z), z, rand(1, 1.58))
    else orchard(b, x, g.land(x, z), z, rand(.84, 1.32), 0, x < -10 && z < 7, 1, false)
    shrub(b, x + 1, g.land(x + 1, z + 1), z + 1, .93)
    flowers(b, g, x - .71, z + 1.37, 17, 1.42)
  }
  for (let j = 0; j < 4; j++) for (let i = 0; i < 6; i++) {
    const x = 21.73 + i * .69 + .28 * j, z = 10.88 + j * .721
    flowers(b, g, x, z, 8, .55, 1.44)
  }
  // An old moss-covered log and fly agarics on the forest floor.
  b.push(-20.77, g.land(-20.77, -6.17), -6.17, .591, 1, .121)
  b.piece('pole', c.bark, 0, .371, 0, .411, 2.471, .411, 'clay', PI / 2)
  b.piece('pole', c.cut, -1.239, .371, 0, .334, .04, .334, 'clay', PI / 2)
  b.piece('ring', c.oak, -1.266, .371, 0, .213, .213, .213, 'clay', 0, PI / 2)
  for (let i = 0; i < 8; i++) b.piece('bud', pick(c.leaves), rand(-1, 1), .723, rand(-.213, .167), .252, .119, .233, 'leaf')
  b.pop()
  for (const [x, z, s] of [[-20.27, -5.92, 1.69], [-21.01, -5.61, 1.17], [-20.33, -5.44, .73], [-22.43, -6, .81]]) {
    mushroom(b, x, g.land(x, z), z, s)
  }
}
