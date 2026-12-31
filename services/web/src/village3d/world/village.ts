import type { Vector3 } from 'three'
import * as c from './palette'
import { type Land } from './land'
import { flower, flowers, shrub } from './grove'
import { abs, cos, pick, PI, rand, sin, Studio, tau } from './studio'

function windowBox(b: Studio, accent: number) {
  b.piece('box', c.bark, 0, 0, 0, .87, 1, .14)
  b.piece('box', c.glass, 0, 0, .065, .723, .84, .106, 'window')
  b.piece('board', c.milk, 0, 0, .127, .057, .86, .035)
  b.piece('board', c.milk, 0, .025, .127, .747, .058, .036)
  for (const k of [-1, 1]) {
    b.piece('box', accent, k * .527, 0, .05, .186, .933, .079)
    for (let j = -2; j <= 2; j++) b.piece('board', accent, k * .527, j * .16, .094, .152, .096, .031)
  }
  b.piece('box', c.wood, 0, -.535, .178, .998, .224, .288)
  b.piece('board', c.cut, 0, -.459, .182, 1.064, .071, .333)
  for (let i = 0; i < 9; i++) b.piece('bud', pick([c.fern, c.rose, c.butter]), rand(-.414, .414), rand(-.393, -.25), .228, .123)
}
function lantern(b: Studio, x: number, y: number, z: number) {
  b.piece('pole', c.iron, x, y + .31, z, .038, .35, .038)
  b.piece('box', c.flame, x, y, z, .24, .36, .24, 'window')
  b.piece('cone', c.iron, x, y + .226, z, .244, .18, .244)
  b.piece('pole', c.iron, x, y - .19, z, .166, .086, .166)
  for (let i = 0; i < 4; i++) {
    const a = PI / 4 + PI * i / 2
    b.piece('pole', c.iron, x + .147 * cos(a), y, z + .147 * sin(a), .02, .36, .02)
  }
}
function fence(b: Studio, x: number, z: number, n: number, ry = 0) {
  b.push(x, 0, z, ry)
  for (let i = 0; i < n; i++) {
    const h = rand(.77, .93)
    b.piece('box', c.linen, i * .45, h / 2, 0, .31, h, .136, 'clay', rand(-.05, .05))
    b.piece('pip', c.wood, i * .45, .625, .073, .025)
  }
  for (const y of [.24, .617]) b.piece('board', c.tan, (n - 1) * .225, y, -.101, n * .45, .126, .099)
  b.pop()
}
function roof(b: Studio, palette: number[], work = false) {
  b.piece('board', c.plaster, 0, 2.14, 0, 2.71, 2.71, 2.58, 'clay', PI / 4)
  for (const s of [-1, 1]) {
    b.push(1.065 * s, 3.052, 0, 0, 1, -s * .73)
    b.piece('box', c.bark, 0, 0, 0, 3.108, .218, 3.47)
    for (let i = 0; i < 7; i++) for (let j = 0; j < 10; j++) {
      b.piece('board', pick(palette), (i - 3) * .438 * s, .163 - i * .013, (j - 4.5) * .36, .551, .235, .39)
    }
    b.piece('box', work ? c.wood : c.cut, 0, -.026, 1.747, 3.15, .217, .177)
    b.pop()
  }
  for (let i = 0; i < 10; i++) b.piece('pole', palette[0], 0, 4.113, (i - 4.5) * .36, .188, .392, .188, 'clay', 0, 0, PI / 2)
}
function cottage(b: Studio, smoke: Vector3[], palette: number[], accent: number, work = false) {
  b.obstruction(2.18, 4.3)
  b.ao(0, .022, 0, 3.8, 2.97)
  b.piece('box', c.plaster, 0, 1.11, 0, 3.72, 2.41, 2.65)
  b.piece('box', c.bark, 0, .153, 0, 3.86, .33, 2.74)
  roof(b, palette, work)
  for (const s of [-1, 1]) {
    b.piece('board', c.wood, 1.751 * s, 1.18, 1.279, .156, 2.32, .153)
    b.push(s * 1.85, 1.31, 0, s * PI / 2)
    windowBox(b, accent); b.pop()
    if (!work) {
      b.push(s * 1.124, 1.266, 1.336)
      windowBox(b, accent); b.pop()
    }
  }
  if (!work) {
    for (const [color, r, z] of [[c.bark, .536, 1.347], [accent, .446, 1.411]]) {
      b.piece('box', color, 0, .712, z, 2 * r, 1.424, .179)
      b.piece('ball', color, 0, 1.392, z, r, r, .095)
    }
    b.piece('bud', c.honey, .302, .781, 1.52, .081, .081, .081, 'glaze')
    b.piece('ring', c.milk, 0, 1.377, 1.519, .186, .186, .186)
    b.piece('box', c.paving[1], 0, .05, 1.65, 1.39, .17, .59)
    b.piece('ring', c.bark, 0, 2.718, 1.331, .434)
    b.piece('ball', c.glass, 0, 2.718, 1.304, .417, .417, .079, 'window')
    for (const a of [0, PI / 2]) b.piece('board', c.milk, 0, 2.718, 1.398, .782, .059, .071, 'clay', a)
    lantern(b, .66, 1.72, 1.58)
  }
  b.piece('box', c.bark, 1.25, 3.445, -.51, .51, 1.56, .575)
  b.piece('box', palette[0], 1.25, 4.15, -.51, .662, .27, .69)
  b.piece('box', c.ink, 1.25, 4.3, -.51, .47, .03, .47)
  smoke.push(b.point(1.25, 4.31, -.51))
}
function workshop(b: Studio, smoke: Vector3[]) {
  b.push(6.65, 0, 4.32, -.067, 1.08)
  cottage(b, smoke, c.slate, c.scarlet, true)
  b.piece('box', c.bark, 0, 1.21, 1.315, 3.31, 2.02, .168)
  for (let i = -6; i <= 6; i++) b.piece('board', i % 2 ? c.wood : c.oak, i * .238, 1.2, 1.406, .231, 1.82, .06)
  for (let i = -5; i <= 5; i++) {
    const color = i % 2 ? c.scarlet : c.linen
    b.piece('box', color, i * .327, 2.14, 1.911, .338, .153, 1.29, 'clay', 0, 0, .285)
    b.piece('bud', color, i * .327, 1.919, 2.517, .175, .176, .08)
  }
  for (const k of [-1, 1]) {
    b.piece('pole', c.wood, k * 1.6, .983, 2.413, .089, 2.04, .089)
    b.piece('box', c.bark, k * 1.23, .38, 1.94, .181, .74, .647)
    b.piece('board', c.cut, k * 1.235, .368, 2.276, .098, .1, .05)
    lantern(b, k * 1.38, 1.55, 2.11)
  }
  b.piece('box', c.cut, 0, .795, 1.951, 3.026, .166, .875)
  b.piece('board', c.wood, 0, .646, 2.11, 2.731, .176, .255)
  b.piece('box', c.iron, .73, 1.041, 1.998, .416, .324, .37)
  b.piece('box', c.steel, .73, 1.242, 1.998, .824, .162, .441)
  b.piece('cone', c.steel, 1.217, 1.242, 1.998, .169, .348, .169, 'clay', -PI / 2)
  b.piece('pole', c.turquoise, -1, 1.057, 1.98, .199, .35, .199)
  for (let i = -1; i <= 1; i++) {
    b.link(c.tan, -1, 1, 1.98, -1 + i * .192, 1.55, 1.91, .041)
    b.piece('bud', c.flags[i + 1], -1 + i * .192, 1.56, 1.91, .067, .115, .07)
  }
  for (let i = -1; i <= 1; i++) {
    b.piece('board', c.linen, i * .392, 1.36, 1.6, .071, .53, .09, 'clay', i * .15)
    b.piece('box', c.iron, i * .392 - .034 * i, 1.55, 1.6, .301, .143, .13, 'clay', i * .15)
  }
  b.push(-.071, .914, 2.218, .246)
  b.piece('pole', c.wood, 0, .024, 0, .058, .69, .058, 'clay', PI / 2)
  b.piece('box', c.iron, .257, .037, 0, .175, .163, .346)
  b.piece('board', c.steel, .257, .037, .175, .163, .153, .039)
  b.pop()
  for (const k of [-1, 1]) {
    b.piece('bud', c.honey, k * .414, 2.951, 1.466, .043)
    b.piece('bud', c.bark, k * 1.23, .626, 2.247, .036)
  }
  // Painted, brass-rimmed mallet medallion.
  b.piece('pole', c.wood, 0, 2.948, 1.358, .607, .163, .607, 'clay', 0, 0, PI / 2)
  b.piece('ring', c.honey, 0, 2.948, 1.45, .548)
  b.push(0, 2.948, 1.492, 0, 1, -.58)
  b.piece('box', c.cut, 0, -.074, 0, .135, .65, .115)
  b.piece('box', c.milk, 0, .226, 0, .538, .242, .132)
  b.pop()
  for (let j = 0; j < 3; j++) for (let i = 0; i < 3 - j; i++) {
    const x = 2.04 + .39 * i + j * .195, y = .195 + j * .337
    b.piece('pole', c.wood, x, y, 1.18, .204, 1.56, .204, 'clay', 0, 0, PI / 2)
    b.piece('pole', c.cut, x, y, 1.971, .158, .033, .158, 'clay', 0, 0, PI / 2)
    b.piece('ring', c.oak, x, y, 1.99, .09)
  }
  b.pop()
}
function garland(b: Studio, x: number, z: number, span: number, ry: number) {
  b.push(x, 0, z, ry)
  const h = 3.79
  for (const u of [0, span]) {
    b.piece('pole', c.wood, u, h / 2, 0, .079, h, .079)
    b.piece('bud', c.honey, u, h + .09, 0, .127)
    b.piece('pole', c.bark, u, .231, 0, .15, .465, .15)
    b.link(c.wood, u, 2.81, 0, u, 2.81, .49, .058)
    lantern(b, u, 2.366, .433)
  }
  const n = Math.floor(span / .51)
  for (let i = 0; i < n; i++) {
    const h0 = h - .62 * sin(PI * i / n), h1 = h - .62 * sin(PI * (i + 1) / n)
    b.link(c.wood, span * i / n, h0, 0, span * (i + 1) / n, h1, 0, .019)
    b.piece('flag', c.flags[i % c.flags.length], span * (i + .5) / n, (h0 + h1) / 2 - .221, 0, .221, .439, .04, 'flag', Math.atan((h1 - h0) * n / span))
  }
  b.pop()
}
function fountain(b: Studio) {
  b.push(.5, 0, -3.66)
  b.ao(0, .018, 0, 2.62, 2.39)
  for (let i = 0; i < 18; i++) {
    const a = tau * i / 18
    b.piece('box', pick(c.paving), sin(a) * 1.22, .207, cos(a) * 1.22, .44, .444, .385, 'clay', 0, a)
    b.piece('box', c.linen, sin(a) * 1.22, .448, cos(a) * 1.22, .448, .127, .436, 'clay', 0, a)
  }
  b.piece('pole', c.lake, 0, .247, 0, 1.162, .331, 1.162, 'splash')
  b.piece('pole', c.rocks[1], 0, .812, 0, .297, 1.32, .297)
  for (const [r, y] of [[.548, .528], [.367, .74], [.413, 1.143], [.858, 1.389], [.266, 1.751]]) {
    b.piece('bud', c.paving[2], 0, y, 0, r, .18, r)
  }
  b.piece('pole', c.lake, 0, 1.494, 0, .729, .094, .729, 'splash')
  for (let i = 0; i < 9; i++) {
    const a = tau * i / 9
    b.push(0, 0, 0, a)
    b.link(c.mint, 0, 1.54, .63, 0, 1.485, .822, .047, 'splash')
    b.link(c.mint, 0, 1.485, .822, 0, 1.335, .937, .044, 'splash')
    b.link(c.mint, 0, 1.335, .937, 0, .431, 1.027, .041, 'splash')
    b.piece('bud', c.foam, 0, .425, 1.027, .11, .057, .11)
    b.pop()
  }
  // The golden duck is the village weather vane.
  b.push(0, 1.961, 0, -.56)
  b.piece('ball', c.honey, 0, .063, 0, .412, .342, .451, 'glaze')
  b.piece('ball', c.butter, 0, .464, .161, .335, .328, .345, 'glaze')
  b.piece('bud', c.peach, 0, .419, .488, .196, .083, .172)
  for (const s of [-1, 1]) {
    b.piece('bud', c.ink, .163 * s, .515, .444, .034, .052, .035)
    b.piece('bud', c.butter, .361 * s, .113, -.066, .124, .193, .307, 'clay', 0, 0, .33)
    b.piece('bud', c.honey, s * .07, .795, .121, .055, .145, .061, 'clay', -s * .48)
  }
  b.pop(); b.pop()
}
function dock(b: Studio) {
  b.push(10.28, 0, -4.5)
  for (let j = -5; j <= 5; j++) {
    b.piece('box', j % 2 ? c.oak : c.tan, j * .352, .073, 0, .346, .175, 1.745, 'clay', 0, rand(-.021, .021))
    for (const k of [-1, 1]) b.piece('pip', c.bark, j * .352, .161, .653 * k, .037, .013, .037)
    for (let i = 0; i < 3; i++) b.piece('pip', c.wood, j * .352 + rand(-.125, .125), .163, rand(-.43, .43), .009, .003, rand(.069, .3))
  }
  for (const k of [-1, 1]) {
    for (const x of [-1.58, .02, 1.62]) {
      b.piece('pole', c.wood, x, .069, k * .815, .125, 1.329, .125)
      b.piece('pole', c.cut, x, .742, k * .815, .103, .021, .103)
      for (let i = 0; i < 3; i++) b.piece('ring', c.linen, x, .533 + i * .041, k * .815, .127, .127, .127, 'clay', 0, 0, PI / 2)
    }
    for (let j = 0; j < 12; j++) {
      b.link(c.linen, -1.58 + j * 3.2 / 12, .59 - .216 * abs(sin(tau * j / 12)), k * .815, -1.58 + (j + 1) * 3.2 / 12, .59 - .216 * abs(sin(tau * (j + 1) / 12)), k * .815, .027)
    }
  }
  b.piece('ring', c.scarlet, .11, .379, .982, .348)
  for (let i = 0; i < 4; i++) {
    const a = PI * i / 2
    b.piece('bud', c.milk, .11 + .346 * sin(a), .379 + .346 * cos(a), .982, .099, .06, .063, 'clay', -a)
  }
  b.piece('pole', c.wood, -1.58, 1, -.82, .083, 2.1, .083)
  b.link(c.wood, -1.58, 2, -.82, -1.03, 2, -.82, .051)
  lantern(b, -1.13, 1.582, -.82)
  b.pop()
}
export function village(b: Studio, g: Land) {
  const smoke: Vector3[] = []
  for (const [x, z, a, s, t] of [
    [-11.79, 4.43, .236, 1, 0], [-3.28, -7.09, .159, 1.22, 0], [7.84, -11.06, -.314, 1.08, 1],
    [-7.17, -10.53, .359, .84, 1], [16.41, -11.33, -.224, .96, 0], [26.22, -1.71, -.57, 1.15, 2],
    [-16.1, -17.78, .138, 1.19, 0], [.56, -18.64, .124, 1.12, 2], [23.78, -17.88, -.418, 1.1, 1],
    [-23.35, 11.45, .295, 1.23, 0], [15.28, 13.85, -.28, 1, 1], [-3.54, 16.83, -.343, 1.16, 2]
  ]) {
    b.push(x, g.land(x, z), z, a, s)
    cottage(b, smoke, [c.roof, c.slate, c.pink][t], [c.turquoise, c.scarlet, c.turquoise][t])
    b.pop()
    flowers(b, g, x - 1.58, z + 1.62, 23, .66)
    shrub(b, x + 1.99, g.land(x + 1.99, z + 1.37), z + 1.37, .63)
  }
  for (const [x, z, n, a] of [[-13.33, 7.84, 7, .13], [-9.25, 7.18, 9, -.12], [-12.75, 10.07, 6, PI / 2],
  [-4.76, -4.88, 8, .08], [1.93, -4.42, 8, -.17], [6.41, -7.36, 7, .32], [9.51, 6.93, 6, .21],
  [12.21, -9.21, 9, .086], [18, -9.03, 7, -.21]]) fence(b, x, z, n, a)
  workshop(b, smoke)
  fountain(b)
  garland(b, -4.22, -2.82, 9.09, .04)
  dock(b)
  b.push(-7.28, 0, 9.82, .12, .86)
  b.piece('pole', c.turquoise, 0, .288, 0, .295, .557, .295)
  b.piece('ring', c.turquoise, .308, .337, 0, .223)
  b.piece('ring', c.turquoise, 0, .58, 0, .267)
  b.link(c.turquoise, -.23, .189, 0, -.67, .613, 0, .067)
  b.piece('cone', c.honey, -.679, .633, 0, .152, .162, .152, 'clay', -2.35)
  b.pop()
  flower(b, -6.05, .01, 9.71, 1, c.scarlet)
  return smoke
}

// Low stepping stones lead from the doorsteps back into the common.
export function outskirts(b: Studio, g: Land) {
  for (const [x0, z0, x1, z1, bend] of [
    [-1.5, -12.31, .07, -5.9, .8], [-1.5, -14.89, .23, -17.07, -.37],
    [-11.35, 6.14, -10.1, 7.63, -.13], [-21.95, 13.19, -12.22, 10.37, -1.05],
    [-2.94, 18.02, .5, 11.16, 1.41], [14.62, 15.57, 7.68, 9.88, -1.42], [24.94, -.35, 17.16, 2.29, -.97],
    [11.97, 1.29, 9.17, -4.24, .91], [7.36, -9.16, 4.9, -3.46, .26],
    [-7.2, -8.48, -10.7, -5.66, -.53], [-15.19, -16.32, -3.39, -15.83, .68]
  ]) {
    const n = Math.ceil(Math.hypot(x1 - x0, z1 - z0) * 1.81)
    for (let i = 0; i < n; i++) {
      const u = i / n, x = x0 + (x1 - x0) * u + bend * sin(PI * u), z = z0 + (z1 - z0) * u - bend * sin(PI * u)
      if (g.coast(x, z) < .29) continue
      b.piece('bud', pick(c.paving), x, g.land(x, z) - .033, z, rand(.33, .56), .071, rand(.29, .43), 'clay', 0, rand(0, tau))
    }
  }
  // A little grist mill on the ridge.
  const y = g.land(28.41, 12.41)
  b.push(28.41, y, 12.41, -.55, 1.22)
  b.obstruction(1.89, 7.4)
  b.piece('pole', c.plaster, 0, 1.71, 0, 1.55, 4.736, 1.55)
  b.piece('pole', c.wood, 0, .32, 0, 1.61, 1.58, 1.61)
  b.piece('pole', c.wood, 0, 3.872, 0, 1.796, .366, 1.796)
  b.piece('cone', c.scarlet, 0, 4.972, 0, 2.036, 2.311, 2.036)
  b.piece('ball', c.honey, 0, 6.164, 0, .316)
  b.piece('pole', c.wood, 0, 6.681, 0, .045, 1.1, .045)
  b.piece('flag', c.scarlet, .416, 7.006, 0, .236, .842, .033, 'flag', PI / 2)
  b.piece('ring', c.milk, 0, 1.542, 1.681, .195)
  b.piece('box', c.paving[2], 0, .122, 1.81, 1.6, .289, .63)
  for (let i = 0; i < 12; i++) {
    b.push(0, 0, 0, i * PI / 6)
    b.piece('box', c.wood, 0, 1.559, 1.533, .104, 1.181, .076)
    b.pop()
  }
  b.piece('box', c.turquoise, 0, .846, 1.483, 1.017, 1.745, .317)
  b.piece('ball', c.turquoise, 0, 1.671, 1.483, .529, .528, .17)
  b.piece('bud', c.honey, .345, 1.014, 1.681, .08)
  for (let i = 0; i < 6; i++) {
    b.push(0, 2.699, 0, i * PI / 3, .75)
    b.push(0, 0, 2.01); windowBox(b, c.scarlet); b.pop()
    b.pop()
  }
  b.pop()
  return y
}
export function sails(b: Studio, y: number, t: number) {
  b.push(28.41, y, 12.41, -.55, 1.22)
  b.obstruction(1.89, 7.4)
  b.push(0, 3.951, 2.091, 0, 1, -t * .187)
  for (let i = 0; i < 4; i++) {
    b.push(0, 0, 0, 0, 1, i * PI / 2)
    b.piece('box', c.bark, 0, 1.61, 0, .128, 3.433, .143)
    b.piece('box', c.linen, .422, 2.148, 0, .757, 2.334, .074)
    for (let j = 0; j < 6; j++) b.piece('board', c.tan, .398, 1 + j * .458, .059, .926, .067, .082)
    b.pop()
  }
  b.piece('ball', c.honey, 0, 0, .128, .316, .316, .199)
  b.pop(); b.pop()
}
