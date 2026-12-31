import { type Studio, PI, sin, cos, tau } from './studio'
import * as c from './palette'

// Small fittings shared by the full-size village and Kai's toys.
export function band(b: Studio, color: number, y: number, radius: number) {
  b.piece('ring', color, 0, y, 0, radius, radius, radius * .41, 'clay', 0, 0, PI / 2)
}

export function bell(b: Studio, s: number) {
  b.piece('ring', c.brass, 0, s * .87, 0, s * .278)
  b.piece('ball', c.honey, 0, s * .19, 0, s * .592, s * .607, s * .592, 'glaze')
  b.piece('cone', c.honey, 0, -s * .09, 0, s * .796, s * 1.14, s * .796)
  b.piece('pole', c.brass, 0, -s * .54, 0, s * .838, s * .156, s * .838)
  b.piece('ball', c.bark, 0, -s * .678, 0, s * .216)
}

export function books(b: Studio, n: number, size: number) {
  for (let i = 0; i < n; i++) {
    const x = (i - (n - 1) / 2) * size * .31, h = size * (.88 + .112 * sin(i * 4))
    b.piece('box', c.covers[i % 7], x, h * .5, 0, size * .288, h, size * .657)
    b.piece('board', c.linen, x, h * .72, size * .334, size * .225, size * .078, size * .033)
  }
}

export function bloom(b: Studio, x: number, y: number, z: number, r: number, color: number) {
  for (let i = 0; i < 5; i++) b.piece('bud', color, x + sin(i * tau / 5) * r * .59, y + cos(i * tau / 5) * r * .59, z, r * .463, r * .463, r * .31)
  b.piece('bud', c.honey, x, y, z + r * .178, r * .43)
}

export function parcel(b: Studio, color: number) {
  b.piece('box', color, 0, .38, 0, 1, .76, .78)
  b.piece('board', c.linen, 0, .388, 0, .137, .816, .843)
  b.piece('board', c.linen, 0, .394, 0, 1.052, .144, .842)
  for (let j = -1; j <= 1; j += 2)b.piece('ring', c.scarlet, j * .146, .847, 0, .16, .094, .22, 'clay', j * .436)
}

export function spyglass(b: Studio) {
  b.piece('pole', c.bark, 0, -.39, 0, .129, .32, .129)
  b.piece('pole', c.honey, 0, .05, 0, .186, .733, .186, 'glaze')
  b.piece('pole', c.brass, 0, .386, 0, .244, .156, .244)
  b.piece('bud', c.glass, 0, .475, 0, .204, .048, .204, 'glaze')
  b.piece('bud', c.foam, .084, .518, 0, .051, .012, .076)
}

export function note(b: Studio, color: number) {
  for (let j = -1; j <= 1; j += 2) {
    b.piece('ball', color, j * .268 - .094, -.282 + j * .047, 0, .212, .148, .109, 'clay', .29)
    b.piece('board', color, j * .268, .033 + j * .047, 0, .091, .673, .11)
  }
  b.piece('box', color, 0, .337, 0, .636, .16, .111, 'clay', .173)
}

export function cake(b: Studio, time: number) {
  b.piece('pole', c.milk, 0, .061, 0, .681, .092, .681)
  for (let j = 0; j < 2; j++) {
    const r = .576 - j * .191, y = .264 + j * .321
    b.piece('pole', c.blush, 0, y, 0, r, .333, r)
    b.piece('pole', c.milk, 0, y + .136, 0, r + .012, .099, r + .012)
    for (let i = 0; i < 10; i++) {
      const a = tau * i / 10
      b.piece('bud', i % 2 ? c.scarlet : c.milk, sin(a) * (r - .043), y + .21, cos(a) * (r - .043), .087, .101, .087)
    }
  }
  b.piece('pole', c.lake, 0, .922, 0, .042, .338, .042)
  b.piece('bud', c.honey, 0, 1.154, 0, .066, .124, .057, 'glow', sin(time * 6.28) * .18)
}
