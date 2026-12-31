import * as c from './palette'
import { air } from './paint'
import { ease, max, PI, sin, type Studio } from './studio'

export function halo(b: Studio, x: number, y: number, z: number, r: number, tint = c.flame) {
  if (!b.ghost && r > .01) b.piece('plane', tint, x, y, z, r, r, r, 'halo')
}

export function lamp(b: Studio, x: number, y: number, z: number, r: number, power: number, tint = c.honey) {
  b.piece('ball', tint, x, y, z, r, r * 1.17, r, power > .15 ? 'glow' : 'clay')
  for (let k = -1; k <= 1; k += 2) {
    b.piece('pole', c.wood, x, y + k * r * 1.13, z, r * .56, r * .25, r * .56)
  }
  b.piece('bud', c.scarlet, x, y - r * 1.51, z, r * .18, r * .36, r * .18)
  halo(b, x, y, z, r * 4.2 * power, c.flame)
}

// A wave runs down the cable. The bulbs share the same meshes at all light levels.
export function strand(b: Studio, x: number, y: number, z: number, X: number, Y: number, Z: number,
  sag: number, count: number, size: number, start: number, duration = 0) {
  let px = x, py = y, pz = z
  for (let j = 1; j <= count; j++) {
    const u = j / count, dx = x + u * (X - x), dz = z + u * (Z - z), dy = y + u * (Y - y) - sin(PI * u) * sag
    b.link(c.bark, px, py, pz, dx, dy, dz, size * .17)
    if (j < count) {
      const power = duration ? max(ease(0, .045, air.fete.value - start - u * duration), air.night.value) : 1
      const tint = c.lamps[j % c.lamps.length]
      if (size > .06 && j % 5 === 2) {
        b.link(c.bark, dx, dy, dz, dx, dy - .13, dz, .014)
        lamp(b, dx, dy - .28, dz, .146, power, tint)
      } else {
        b.piece('bud', tint, dx, dy - size, dz, size, size * 1.26, size, power > .1 ? 'glow' : 'clay')
        halo(b, dx, dy - size, dz, size * 4.6 * power, tint)
      }
    }
    px = dx; py = dy; pz = dz
  }
}

export function festival(b: Studio) {
  strand(b, -4.22, 3.77, -2.82, 4.86, 3.77, -3.18, 1.12, 24, .074, .19, .35)
  strand(b, -4.22, 3.77, -2.82, -11.32, 4.16, 4.8, .85, 23, .073, .52, .35)
  strand(b, 4.86, 3.77, -3.18, 6.65, 4.2, 4.32, .97, 18, .072, .51, .38)
  const f = ease(.73, .05, air.day.value)
  halo(b, -4.2, 2.36, -2.38, .97 * f)
  halo(b, 4.88, 2.36, -2.75, .97 * f)
}
