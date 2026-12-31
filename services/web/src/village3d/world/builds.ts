import type { ObjectView } from '../types'
import * as c from './palette'
import { air } from './paint'
import { halo, lamp, strand } from './festival'
import { cos, PI, sin, tau, type Studio } from './studio'

export interface Assembly {
  ready: boolean
  b: Studio
  part(i: number, total: number, base?: number): number
  end(): void
}

export function tower({ b, part, end }: Assembly, accent: number, time: number) {
  const dark = 1 - air.day.value
  part(0, 12)
  b.piece('pole', c.wood, 0, .1, 0, .685, .214, .685)
  b.piece('pole', c.cut, 0, .218, 0, .661, .064, .661)
  end()
  part(1, 12)
  b.piece('pole', accent, 0, .493, 0, .538, .511, .538)
  for (let j = 0; j < 12; j++) {
    b.push(0, .486, 0, j * tau / 12)
    b.piece('board', c.mint, 0, 0, .536, .144, .144, .03, 'clay', PI / 4)
    b.piece('pip', c.honey, 0, 0, .56, .043)
    b.pop()
  }
  end()
  part(2, 12)
  b.piece('cone', c.wood, 0, .983, 0, .462, .561, .462)
  b.piece('pole', c.honey, 0, .777, 0, .579, .102, .579)
  b.piece('pole', c.tan, 0, 1.018, 0, .317, .43, .317)
  end()
  part(3, 12)
  b.piece('cone', accent, 0, 1.192, 0, .629, .424, .629, 'clay', PI)
  b.piece('pole', c.wood, 0, 1.415, 0, .716, .183, .716)
  b.piece('pole', c.honey, 0, 1.525, 0, .688, .058, .688)
  end()
  for (let j = 0; j < 3; j++) {
    part(4 + j, 12)
    for (let k = 0; k < 2; k++) {
      b.push(0, 0, 0, (j + .5 + k * 3) * PI / 3)
      b.piece('pole', c.bark, 0, 2.097, .614, .058, 1.156, .058)
      for (let d = -1; d <= 1; d += 2) {
        b.piece('pole', c.cut, 0, 2.09 + d * .45, .614, .086, .157, .086)
        b.link(c.oak, 0, 2.09 + d * .232, .614, .243, 2.09 + d * .531, .469, .03)
        b.link(c.oak, 0, 2.09 + d * .232, .614, -.243, 2.09 + d * .531, .469, .03)
      }
      b.pop()
    }
    end()
  }
  part(7, 12)
  b.piece('ball', c.flame, 0, 2.088, 0, .52, .587, .52, 'glow')

  for (let j = 0; j < 6; j++) {
    b.push(0, 2.088, 0, j * PI / 3)
    b.piece('star', c.linen, 0, 0, .504, .236, .236, .113, 'glow')
    halo(b, 0, 0, .52, .47 + .66 * dark + .051 * sin(2 * time))
    b.pop()
  }
  end()
  part(8, 12)
  b.piece('pole', accent, 0, 2.697, 0, .809, .178, .809)
  for (let j = 0; j < 18; j++) {
    const a = j * PI / 9
    b.piece('bud', j % 2 ? c.honey : c.linen, .72 * sin(a), 2.627, .72 * cos(a), .136, .128, .136)
  }
  end()
  part(9, 12)
  for (let j = 0; j < 6; j++) {
    b.push(0, 2.74, 0, (j + .5) * PI / 3)
    b.link(c.bark, 0, 0, .692, 0, .051, 1.041, .041)
    b.push(0, .051, 1.027, 0, 1, .118 * sin(2.094 * time + j))
    b.link(c.wood, 0, 0, 0, 0, -.223, 0, .017)
    lamp(b, 0, -.345, 0, .143, .51 + dark * .66, j % 2 ? c.peach : c.honey)
    b.pop(); b.pop()
  }
  end()
  part(10, 12)
  b.piece('cone', c.scarlet, 0, 3.019, 0, .993, .586, .993)
  b.piece('cone', c.roof[1], 0, 3.292, 0, .549, .53, .549)
  b.piece('pole', c.honey, 0, 3.551, 0, .167, .118, .167)
  for (let j = 0; j < 20; j++) {
    const a = j * PI / 10
    b.piece('ball', j % 2 ? c.roof[2] : c.scarlet, .731 * sin(a), 2.875, .731 * cos(a), .154, .125, .365, 'clay', 0, a, .562)
  }
  end()
  part(11, 12)
  b.piece('pole', c.tan, 0, 3.744, 0, .046, .433, .046)
  b.push(0, 3.954, 0, .47 * sin(time * 1.047))
  b.piece('star', c.tan, 0, 0, 0, .47, .47, .336)
  b.piece('star', c.butter, 0, 0, 0, .427, .427, .427, 'glow')
  b.piece('star', c.honey, 0, 0, 0, .287, .287, .521, 'glow')
  halo(b, 0, 0, .092, .32 + dark * .57)
  b.pop()
  end()
}

export function flag({ b, part, end }: Assembly, accent: number, seed: number, time: number) {
  const h = 2.1 + .1 * (seed % 5)
  part(0, 4)
  b.piece('pole', c.wood, 0, .092, 0, .305, .193, .305)
  b.piece('cone', accent, 0, .239, 0, .233, .177, .233)
  end()
  part(1, 4)
  b.piece('pole', c.cut, 0, h / 2, 0, .057, h, .057)
  for (let i = 0; i < 4; i++) b.piece('pole', accent, 0, h - .19 * i - .08, 0, .063, .084, .063)
  end()
  part(2, 4)
  b.piece('banner', accent, .041, h - .413, 0, 1.08, .64, 1, 'silk')
  end()
  part(3, 4)
  b.piece('bud', c.honey, 0, h, 0, .128)
  b.piece('star', c.butter, 0, h + .187, 0, .178)
  b.piece('bud', c.peach, 0, h + .187, .039, .044, .044, .029, 'clay', .1 * sin(time))
  end()
}

export function site(b: Studio, o: ObjectView) {
  const x = o.centrepiece ? .72 : o.kind === 'ornament' ? .42 : .806
  const z = o.centrepiece ? .68 : o.kind === 'bench' ? .362 : .512
  for (let k = -1; k <= 1; k += 2) {
    for (let j = -1; j <= 1; j += 2) {
      b.piece('pole', c.cut, x * k, .152, z * j, .042, .317, .042)
      b.piece('pole', c.scarlet, x * k, .295, z * j, .049, .091, .049)
      b.link(c.straw, x * k, .223, z * j, x * k, .156, 0, .014)
      b.link(c.straw, x * k, .221, z * j, 0, .142, z * j, .014)
    }
  }
  b.push(-x * .67, .089, z, -.142, .89, .067, -.39)
  b.piece('box', c.cut, 0, .219, 0, .584, .431, .086)
  b.piece('board', c.blueprint, 0, .219, .049, .529, .368, .03)
  for (let k = -1; k <= 1; k += 2) {
    b.link(c.foam, 0, .353, .068, .159 * k, .225, .068, .012)
    b.link(c.foam, .109 * k, .245, .068, .109 * k, .113, .068, .011)
    b.piece('bud', c.honey, .22 * k, .359, .077, .023)
  }
  b.link(c.foam, -.13, .113, .068, .13, .113, .068, .012)
  b.pop()
  for (let j = 0; j < 3; j++) b.piece('box', j % 2 ? c.oak : c.tan, x * .589, .052 + j * .098, z - .054, .52, .091, .218, 'clay', 0, j * .091)
  b.piece('board', c.linen, x * .589, .313, z - .054, .074, .029, .23)
}

export function decorate(b: Studio, o: ObjectView, h: number, t: number) {
  if (o.special) {
    const y = h + .184 + .07 * sin(t * 2.094)
    b.piece('star', c.butter, 0, y, 0, .161, .161, .161, 'glow', .142, t * 1.047)
    halo(b, 0, y, 0, .64)
  }
  if (o.lit && o.centrepiece && o.ready && (!o.design || o.design === 'lantern_tower')) {
    for (let j = 0; j < 12; j++) {
      const a = j * PI / 6
      const x = .633 * sin(a), z = .633 * cos(a)
      b.piece('bud', c.lamps[j % 5], x, .767, z, .057, .068, .057, 'glow')
      halo(b, x, .767, z, .245)
    }
  }
  if (o.theme === 'tiny' || o.design?.startsWith('tiny_')) return
  if (o.lit && o.design && !o.centrepiece) {
    const y = Math.min(.34, h * .35)
    strand(b, -.453, y, .453, .453, y, .453, .079, 7, .032, 0)
    for (let k = -1; k <= 1; k += 2) {
      b.piece('pole', c.wood, .453 * k, y * .5, .453, .019, y, .019)
      lamp(b, .453 * k, y + .089, .453, .073, 1)
    }
    return
  }
  if (o.lit && !o.centrepiece) {
    const w = o.theme ? .344 : o.kind === 'chest' ? .415 : .662
    const y = o.theme ? .47 : o.kind === 'garden_bed' ? .34 : h * .878
    const z = o.theme ? .342 : o.kind === 'shelter' ? 1.1 : o.kind === 'bench' ? -.13 : o.kind === 'garden_bed' ? .64 : .387
    strand(b, -w, y, z, w, y, z, .143, 8, .043, 0)
    for (let k = -1; k <= 1; k += 2) {
      b.link(c.wood, k * w, .089, z, k * w, y, z, .021)
      lamp(b, k * w, y + .116, z, .094, 1)
    }
  }
}

// Painted houses on little mossy islands, all at the same dollhouse scale.
export function miniature({ b, part, end }: Assembly, o: ObjectView, accent: number, t: number, d: string) {
  const mill = d === 'tiny_mill' || (d === 'tiny' && o.kind === 'ornament' && o.slots.length === 6)
  const well = d === 'tiny_well' || (d === 'tiny' && o.kind === 'ornament' && o.slots.length === 4)
  const stall = d === 'tiny_market_stall' || (d === 'tiny' && o.kind === 'chest')
  const ready = o.ready && !o.broken, roof = mill ? c.scarlet : accent
  part(0, 8)
  b.piece('ball', c.fern, 0, .036, 0, .531, .094, .463)
  b.piece('pole', c.lime, 0, .092, 0, .426, .066, .396)
  end()
  part(1, 8)
  if (well) {
    b.piece('pole', c.stones[3], 0, .226, 0, .315, .223, .315)
    b.piece('pole', c.lake, 0, .342, 0, .268, .02, .268, 'glaze')
    for (let j = 0; j < 10; j++) {
      const a = PI * j / 5
      b.piece('box', c.stones[j % 4], .287 * sin(a), .334, .287 * cos(a), .18, .083, .087, 'clay', 0, a)
    }
  } else if (stall) b.piece('box', c.tan, 0, .231, 0, .69, .235, .47)
  else b.piece('box', c.plaster, 0, mill ? .431 : .339, 0, mill ? .44 : .649, mill ? .67 : .46, .477)
  end()
  for (let k = -1; k <= 1; k += 2) {
    part(k === -1 ? 2 : 3, 8)
    if (well || stall) {
      b.piece('pole', c.wood, .277 * k, .484, -.078, .029, .442, .029)
      if (stall) for (let j = -1; j <= 1; j++) b.piece('bud', k === 1 ? c.scarlet : c.peach, .154 * k, .376, j * .117, .069)
    } else {
      b.piece('box', c.wood, k * .205, .359, .247, .138, .175, .041)
      b.piece('board', c.glass, k * .205, .359, .269, .105, .138, .022, 'window')
      b.piece('board', c.linen, k * .205, .359, .289, .017, .146, .013)
    }
    end()
  }
  part(4, 8)
  if (well) {
    b.link(c.bark, -.294, .518, -.08, .294, .518, -.08, .024)
    b.piece('pole', c.honey, 0, .438, -.081, .079, .117, .079)
    b.piece('ring', c.brass, 0, .486, -.081, .075)
  } else if (stall) {
    b.piece('box', c.cut, 0, .309, .234, .718, .067, .081)
  } else {
    b.piece('box', accent, 0, .236, .261, .133, .239, .052)
    b.piece('bud', c.honey, .044, .232, .291, .02)
  }
  end()
  for (let k = -1; k <= 1; k += 2) {
    part(k === -1 ? 5 : 6, 8)
    const h = mill ? .837 : well || stall ? .712 : .632
    if (!well && !stall) b.piece('box', c.plaster, 0, h - .111, 0, .26, .26, .47, 'clay', PI / 4)
    for (let j = -2; j <= 2; j++) b.piece('box', stall && j % 2 ? c.linen : roof, k * (mill ? .153 : .212), h, j * .127, mill ? .402 : .529, .097, .138, 'clay', -k * .579)
    end()
  }
  part(7, 8)
  if (mill) {
    b.push(0, .691, .351, 0, 1, t * .524)
    for (let j = 0; j < 4; j++) {
      b.push(0, 0, 0, 0, 1, j * PI / 2)
      b.piece('board', c.wood, 0, .181, 0, .037, .359, .035)
      b.piece('box', c.milk, .057, .247, 0, .096, .222, .031)
      b.piece('board', c.scarlet, .057, .321, .023, .096, .042, .016)
      b.pop()
    }
    b.piece('bud', c.honey, 0, 0, .041, .068)
    b.pop()
  } else if (stall || well) b.piece('pole', c.honey, 0, .886, 0, .05, .079, .05)
  else {
    b.piece('box', c.clay, .167, .79, -.079, .128, .283, .135)
    b.piece('box', c.linen, .167, .911, -.079, .164, .071, .162)
    if (ready) for (let j = 0; j < 3; j++) {
      const u = (t * .43 + j / 3) % 1
      b.piece('bud', c.milk, .167 + u * u * .29, .988 + u * .173, -.081, .064 * sin(PI * u))
    }
  }
  end()
  if (!ready) return
  for (let k = -1; k <= 1; k += 2) {
    b.piece('bud', c.leaf, k * .331, .164, .239, .124, .141, .089, 'leaf')
    b.piece('bud', c.leaf, k * .411, .167, .107, .114, .097, .117, 'leaf')
    b.piece('pip', c.rose, k * .328, .227, .307, .046)
    halo(b, k * .2, .366, .285, (1 - air.day.value) * .29)
  }
  if (!well && !stall) {
    // Mini Pai can just about fit through the door, if the hat comes off.
    b.push(-.128, .117, .386, -.59, .91)
    b.piece('ball', c.pine, 0, .047, -.026, .076, .069, .079)
    b.piece('ball', c.lime, 0, .083, .039, .061)
    for (let k = -1; k <= 1; k += 2) {
      b.piece('pip', c.ink, k * .024, .093, .095, .009)
      b.piece('pip', c.lime, k * .059, .014, .007, .031)
    }
    b.piece('pole', c.honey, 0, .143, .039, .104, .016, .104)
    b.piece('bud', c.straw, 0, .154, .039, .068, .041, .068)
    if (mill) {
      b.piece('cone', c.peach, .117, .113, .077, .058, .214, .058, 'clay', PI - .521)
      for (let k = -1; k <= 1; k += 2) b.piece('pip', c.leaf, .181 + .021 * k, .237, .077, .024, .059, .018, 'leaf', -.42 - k * .39)
    }
    b.pop()
  }
}
