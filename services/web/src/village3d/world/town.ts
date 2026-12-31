import type { ObjectView } from '../types'
import { type Assembly, miniature } from './builds'
import { bell, books, bloom } from './craft'
import { halo, lamp, strand } from './festival'
import { air } from './paint'
import { PI, sin, cos, type Studio } from './studio'
import * as c from './palette'

const roofs: Record<string, number> = {
  tiny_house: c.scarlet, tiny_well: c.jade, tiny_inn: c.ruby, tiny_bakery: c.peach, tiny_library: c.lagoon,
  tiny_market_stall: c.rose, tiny_bell_tower: c.jade, tiny_town_hall: c.scarlet, tiny_boathouse: c.turquoise
}

function cottage({ b, part, end }: Assembly, d: string, paint: number, t: number) {
  const inn = d === 'tiny_inn', bake = d === 'tiny_bakery', library = d === 'tiny_library'
  const pier = d === 'tiny_boathouse', clock = d === 'tiny_town_hall', chime = d === 'tiny_bell_tower'
  const w = chime ? .218 : inn || clock ? .461 : .404, h = chime ? .817 : inn ? .708 : .552
  part(0, 8)
  b.piece('ball', pier ? c.lake : c.fern, 0, .037, pier ? .114 : 0, w + .191, .084, pier ? .583 : .476)
  b.piece('box', pier ? c.oak : c.cut, 0, .101, 0, 2 * w + .052, .098, .623)
  end()
  part(1, 8)
  b.piece('box', inn ? c.plaster : c.linen, 0, .309, 0, 2 * w, .356, .513)
  if (pier) {
    b.piece('box', c.jade, 0, .284, .244, .489, .283, .067)
    for (let j = -1; j <= 1; j += 2)b.piece('box', c.tan, j * .351, .118, .418, .149, .059, .478)
  } else {
    b.piece('box', paint, 0, .226, .26, .178, .217, .048)
    b.piece('ball', paint, 0, .321, .26, .09, .092, .024)
    b.piece('bud', c.honey, .051, .238, .286, .021)
  }
  end()
  for (let j = 0; j < 2; j++) {
    part(2 + j, 8)
    const x = (j ? 1 : -1) * (w - .12)
    if (!pier && !chime) {
      b.piece('box', c.wood, x, .313, .262, .166, .191, .034)
      b.piece('board', c.glass, x, .313, .285, .124, .151, .03, 'window')
      b.piece('board', c.milk, x, .313, .304, .025, .156, .019)
      b.piece('board', c.milk, x, .313, .304, .134, .021, .021)
    }
    for (let k = -1; k <= 1; k += 2)b.piece('box', c.wood, (j ? 1 : -1) * (w - .016), h * .5 + .052, k * .25, .058, h - .076, .057)
    end()
  }
  part(4, 8)
  b.piece('box', c.oak, 0, .473, 0, 2 * w + .054, .067, .58)
  if (chime) {
    b.push(0, .648, 0, 0, 1, .364 * sin(3.14 * t)); bell(b, .185); b.pop()
  } else if (pier) {
    b.push(0, .138, .476, -.166)
    b.piece('ball', c.scarlet, 0, .011, 0, .26, .079, .082)
    b.piece('pole', c.bark, 0, .223, 0, .01, .419, .01)
    b.piece('sail', c.milk, .012, .111, 0, .177, .297, .029, 'sail')
    b.piece('sail', c.butter, -.012, .111, 0, .121, .215, .029, 'sail', 0, PI)
    b.pop()
  } else if (inn) {
    b.piece('box', c.plaster, 0, .571, 0, 2 * w, .22, .526)
    for (let j = -1; j <= 1; j++) {
      b.piece('box', c.glass, j * .27, .577, .266, .149, .153, .033, 'window')
      b.piece('box', c.wood, j * .27, .577, .288, .021, .161, .026)
    }
  } else if (clock) {
    for (let j = 0; j < 4; j++)b.piece('pole', c.milk, (j - 1.5) * .223, .303, .34, .041, .337, .041)
    b.piece('box', c.milk, 0, .489, .331, .869, .065, .163)
  } else if (library) {
    b.piece('box', c.wood, 0, .276, .331, .669, .345, .126)
    for (let j = 0; j < 2; j++) {
      b.push(0, .122 + j * .163, .417); books(b, 10, .163); b.pop()
      b.piece('board', c.tan, 0, .112 + j * .163, .417, .664, .025, .136)
    }
  } else if (bake) {
    for (let j = -3; j <= 3; j++) {
      const col = j % 2 ? c.ruby : c.milk
      b.piece('box', col, j * .112, .432, .385, .113, .062, .293, 'clay', 0, 0, .312)
      b.piece('bud', col, j * .112, .385, .526, .058, .067, .034)
    }
    b.piece('box', c.wood, 0, .185, .411, .737, .111, .171)
    for (let j = -2; j <= 2; j++)b.piece('bud', c.tan, j * .127, .273, .415, .061, .046, .085)
  }
  end()
  for (let j = 0; j < 2; j++) {
    part(5 + j, 8)
    const k = j ? 1 : -1
    if (chime) {
      if (j) b.piece('cone', paint, 0, .941, 0, .386, .307, .386)
      else b.piece('pole', c.honey, 0, .795, 0, .359, .047, .359)
    } else {
      b.piece('box', paint, k * w * .527, h + .066, 0, w * 1.46, .109, .729, 'clay', -k * .467)
      b.piece('box', c.milk, k * w * .527, h + .058, .367, w * 1.406, .063, .029, 'clay', -k * .467)
      b.piece('box', c.linen, k * .057, h - .033, 0, .272, .268, .488, 'clay', k * .77)
    }
    end()
  }
  part(7, 8)
  if (chime) b.piece('bud', c.honey, 0, 1.119, 0, .064)
  if (clock) {
    b.piece('box', c.milk, 0, .771, .129, .309, .417, .32)
    b.piece('cone', c.jade, 0, 1.053, .122, .274, .17, .274)
    b.piece('ring', c.brass, 0, .854, .302, .126)
    b.link(c.indigo, 0, .843, .315, 0, .949, .315, .013)
    b.link(c.indigo, 0, .843, .315, .069, .808, .315, .013)
    b.piece('star', c.honey, 0, 1.137, .122, .059)
  }
  if (bake) {
    b.piece('ball', c.tan, 0, .832, .092, .325, .134, .139, 'clay', .107)
    for (let j = -1; j <= 1; j++)b.piece('bud', c.linen, .126 * j, .879 + .012 * j, .203, .026, .072, .019, 'clay', -.44)
  }
  if (library) {
    for (let k = -1; k <= 1; k += 2) {
      b.push(.123 * k, .827, 0, 0, 1, k * .388)
      b.piece('box', c.ruby, 0, 0, 0, .287, .041, .299)
      b.piece('box', c.milk, 0, .043, 0, .281, .054, .287)
      b.pop()
    }
  }
  if (inn) {
    b.link(c.wood, .341, .736, .243, .601, .736, .243, .028)
    lamp(b, .551, .564, .243, .109, .796)
    b.piece('box', c.clay, -.273, .846, -.108, .145, .37, .142)
    b.piece('box', c.linen, -.273, 1.01, -.108, .173, .071, .181)
  }
  if (pier) {
    b.piece('ring', c.scarlet, 0, .611, .379, .115, .115, .178)
    for (let j = 0; j < 4; j++) b.piece('bud', c.milk, .115 * sin(PI * j / 2), .611 + .115 * cos(PI * j / 2), .381, .026)
  }
  end()
}

export function town(a: Assembly, o: ObjectView, t: number, d: string) {
  const b = a.b, paint = (o.colour && c.colours[o.colour]) || roofs[d] || c.ruby
  if (d === 'tiny_bakery' || d === 'tiny_inn' || d === 'tiny_bell_tower' || d === 'tiny_library' || d === 'tiny_town_hall' || d === 'tiny_boathouse') cottage(a, d, paint, t)
  else miniature(a, o, paint, t, d)
  if (!a.ready) return
  const dusk = 1 - air.day.value
  if (d === 'tiny_inn') for (let j = 0; j < 3; j++) {
    const u = (t * .583 + j / 3) % 1
    b.piece('bud', c.linen, -.273 + u * u * .199, 1.05 + .134 * u, -.108, .047 * sin(PI * u))
  }
  if (d === 'tiny_house' || d === 'tiny_inn' || d === 'tiny_town_hall' || d === 'tiny_mill' || d === 'tiny_library') {
    const side = d === 'tiny_house' || d === 'tiny_mill' ? 1 : -1
    b.push(side * .551, 0, -.166)
    b.piece('pole', c.wood, 0, .182, 0, .034, .366, .034)
    b.piece('ball', c.fern, 0, .403, 0, .172, .232, .168)
    b.piece('ball', c.leaf, .064, .471, .034, .133, .179, .132)
    for (let j = -1; j <= 1; j++)b.piece('bud', c.peach, .117 * j, .389 + .063 * sin(j * 4), .144, .049)
    b.pop()
    for (let j = 0; j < 4; j++)b.piece('box', c.milk, side * (.296 + j * .098), .105, .348, .067, .218, .041)
    b.piece('board', c.tan, side * .448, .121, .331, .398, .042, .049)
  }
  const pier = d === 'tiny_boathouse'
  if (!pier) {
    b.piece('bud', c.leaf, -.395, .133, .187, .117, .119, .116, 'leaf')
    bloom(b, -.391, .172, .293, .086, c.rose)
  }
  const x = pier ? .389 : .461
  b.piece('pole', c.wood, x, .213, .355, .019, .339, .019)
  lamp(b, x, .411, .355, .071, .232 + .798 * dusk)
  if (dusk > .1) {
    halo(b, 0, .323, .33, .33 * dusk)
    halo(b, x, .051, .366, .39 * dusk)
  }
  if (o.lit) strand(b, -.39, .493, .329, .39, .493, .329, .091, 8, .022, 0)
}

// Each home joins its nearest earlier neighbour, keeping all ten doors connected.
export function lane(b: Studio, all: ObjectView[], i: number) {
  const o = all[i]
  let near: ObjectView | undefined, dist = 31
  for (let j = 0; j < i; j++) {
    const p = all[j]
    if (p.theme !== 'tiny' && !p.design?.startsWith('tiny_')) continue
    const d = (p.x - o.x) ** 2 + (p.z - o.z) ** 2
    if (d < dist) { dist = d; near = p }
  }
  if (!near || dist < .64) return
  const x = near.x - o.x, z = near.z - o.z, n = Math.ceil(Math.sqrt(dist) * 4), angle = Math.atan2(x, z)
  for (let j = 1; j < n; j++) {
    const u = j / n, offset = .168 * sin(PI * u)
    if (j % 4 === 2) {
      const edge = offset + (j % 8 === 2 ? 1 : -1) * .296
      const X = o.x + x * u + edge * cos(angle), Z = o.z + z * u - edge * sin(angle)
      b.piece('bud', c.fern, X, .042, Z, .119, .087, .116)
      bloom(b, X, .102, Z + .061, .067, j % 8 === 2 ? c.butter : c.milk)
    }
    b.piece('box', c.paving[j % 4], o.x + x * u + offset * cos(angle), .009, o.z + z * u - offset * sin(angle), .396 + .033 * cos(j), .057, .24, 'clay', 0, angle + .112 * sin(j))
  }
}
