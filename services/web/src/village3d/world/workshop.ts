import type { Assembly } from './builds'
import { band, bloom, parcel } from './craft'
import { halo } from './festival'
import { PI, cos, sin, type Studio } from './studio'
import * as c from './palette'

function tool(b: Studio, i: number) {
  b.piece('pole', c.tan, 0, 0, 0, .041, .635, .041)
  b.piece('pole', c.ruby, 0, -.206, 0, .047, .232, .047)
  if (i === 0) b.piece('box', c.iron, 0, .271, 0, .34, .166, .156)
  if (i === 1) {
    b.piece('box', c.steel, 0, .259, 0, .231, .304, .047)
    b.piece('bud', c.steel, 0, .403, 0, .116, .109, .026)
  }
  if (i === 2) {
    b.piece('board', c.steel, 0, .217, 0, .336, .069, .076)
    for (let j = -1; j <= 1; j++)b.piece('board', c.steel, .139 * j, .318, 0, .062, .24, .065)
  }
}

function card(b: Studio, i: number, heart: boolean) {
  b.piece('box', i % 2 ? c.linen : c.milk, 0, 0, 0, .376, .418, .037)
  if (heart) {
    for (let k = -1; k <= 1; k += 2)b.piece('bud', c.confetti[i % 6], k * .052, -.027, .028, .072, .134, .029, 'clay', -k * .601)
  } else if (i === 0) {
    b.piece('cone', c.peach, 0, -.046, .046, .082, .209, .042, 'clay', 2.663)
    b.piece('bud', c.leaf, .073, .069, .051, .048, .082, .031, 'clay', -.583)
  } else if (i === 1) {
    b.push(0, -.018, .067, 0, .39, -.586); tool(b, 0); b.pop()
  } else b.piece('star', c.honey, 0, -.034, .047, .154)
  b.piece('bud', c.confetti[(i + 1) % 6], 0, .174, .042, .048)
}

export function workshop(a: Assembly, d: string, color: number, t: number) {
  const { b, part, end } = a
  switch (d) {
    case 'job_board': case 'thank_you_wall': {
      const thanks = d === 'thank_you_wall', n = thanks ? 8 : 3
      for (let j = 0; j < 2; j++) {
        part(j, n)
        const x = j ? .573 : -.573
        b.piece('box', c.wood, x, .797, 0, .141, 1.614, .14)
        b.piece('box', c.tan, x, .101, 0, .258, .23, .576)
        b.piece('bud', color, x, 1.637, 0, .121)
        end()
      }
      part(2, n)
      b.piece('box', c.bark, 0, 1.044, 0, 1.559, thanks ? 1.14 : .926, .147)
      b.piece('box', thanks ? c.rose : c.jade, 0, 1.044, .081, 1.443, thanks ? 1.032 : .801, .051)
      if (!thanks) for (let i = 0; i < 3; i++) {
        b.push((i - 1) * .444, 1.019, .127, 0, 1, (i - 1) * .192); card(b, i, false); b.pop()
      }
      end()
      if (thanks) for (let j = 0; j < 5; j++) {
        part(j + 3, n)
        b.push((j < 3 ? j - 1 : j - 3.5) * .448, j < 3 ? .797 : 1.279, .128, 0, 1, .136 * sin(j * 5))
        card(b, j, true); b.pop(); end()
      }
      if (a.ready) {
        b.piece('box', thanks ? c.ruby : color, 0, 1.679, 0, 1.792, .136, .416)
        if (thanks) for (let i = -1; i <= 1; i++)bloom(b, i * .425, 1.747, .154, .182, i ? c.rose : c.butter)
        else b.piece('star', c.honey, 0, 1.675, .228, .232)
      }
      return
    }
    case 'workbench':
      for (let j = 0; j < 2; j++) {
        part(j, 5)
        for (let k = -1; k <= 1; k += 2)b.piece('box', c.wood, j ? .595 : -.595, .371, k * .255, .151, .751, .166)
        end()
      }
      part(2, 5)
      b.piece('box', c.oak, 0, .711, 0, 1.671, .182, .876)
      b.piece('box', c.cut, 0, .805, 0, 1.691, .071, .905)
      end()
      part(3, 5)
      b.piece('box', color, 0, .533, 0, 1.147, .211, .697)
      for (let k = -1; k <= 1; k += 2)b.piece('bud', c.honey, k * .282, .524, .37, .062)
      b.piece('board', c.blueprint, .183, .852, .051, .691, .018, .446, 'clay', 0, .093)
      end()
      part(4, 5)
      b.piece('box', c.iron, -.581, .889, .328, .337, .252, .46)
      b.piece('board', c.steel, -.581, 1.023, .489, .376, .096, .081)
      b.link(c.steel, -.581, .719, .581, -.581, 1.1, .581, .025)
      b.piece('bud', c.honey, -.581, .917, .571, .082)
      b.push(.364, .939, -.129, .944, .911, 0, PI / 2); tool(b, 0); b.pop()
      end(); return
    case 'wish_box':
      part(0, 4)
      b.piece('box', c.bark, 0, .083, 0, .933, .171, .762)
      end()
      part(1, 4)
      b.piece('box', color, 0, .432, 0, .827, .587, .684)
      for (let j = -1; j <= 1; j += 2)b.piece('box', c.honey, j * .336, .443, 0, .068, .607, .728)
      end()
      part(2, 4)
      b.piece('box', c.ruby, 0, .764, 0, .964, .163, .814)
      b.piece('box', c.ink, 0, .852, 0, .584, .02, .128)
      end()
      part(3, 4)
      b.piece('box', c.milk, 0, .939, 0, .474, .262, .04, 'clay', -.146)
      for (let k = -1; k <= 1; k += 2)b.link(c.tan, 0, .918, .032, .21 * k, 1.046 - .032 * k, .032, .013)
      b.piece('star', c.honey, 0, .943, .056, .072)
      b.piece('star', c.butter, 0, .47, .376, .231, .231, .176, 'glow')
      halo(b, 0, .47, .4, .42)
      end(); return
    case 'tool_rack': case 'parcel_shelf': {
      const rack = d === 'tool_rack'
      for (let i = 0; i < 2; i++) {
        part(i, 6)
        b.piece('box', c.wood, i ? .563 : -.563, .753, 0, .119, 1.488, .395)
        b.piece('box', color, i ? .563 : -.563, .116, 0, .214, .231, .627)
        end()
      }
      part(2, 6)
      b.piece('box', c.oak, 0, .263, 0, 1.24, .092, .539)
      b.piece('box', color, 0, rack ? 1.12 : .817, 0, 1.313, rack ? .276 : .085, rack ? .14 : .562)
      b.piece('box', c.tan, 0, 1.448, 0, 1.382, .11, .598)
      end()
      for (let i = 0; i < 3; i++) {
        part(i + 3, 6)
        if (rack) {
          b.push((i - 1) * .362, .892, .182, 0, 1.123, .096 * cos(i * 4)); tool(b, i); b.pop()
          b.piece('bud', c.honey, (i - 1) * .362 - .092, 1.044, .249, .051)
        } else {
          b.push(i === 2 ? 0 : (i - .5) * .476, i === 2 ? .874 : .311, 0, .139 * i, i === 2 ? .513 : .428)
          parcel(b, c.confetti[(i + 1) % 6]); b.pop()
        }
        end()
      }
      return
    }
    case 'mending_stool':
      for (let i = 0; i < 3; i++) {
        part(i, 5)
        const x = .327 * sin(i * 2.094), z = .327 * cos(i * 2.094)
        b.link(c.wood, x, .023, z, x * .689, .457, z * .689, .067); end()
      }
      part(3, 5)
      b.piece('pole', c.oak, 0, .442, 0, .451, .128, .451)
      b.piece('ball', c.ruby, 0, .523, 0, .441, .142, .441)
      for (let j = 0; j < 18; j++)b.piece('pip', c.linen, .428 * sin(j * .349), .551, .428 * cos(j * .349), .042, .014, .015, 'clay', 0, j * .349)
      end()
      part(4, 5)
      b.piece('ball', c.rose, -.128, .79, -.02, .183)
      for (let j = -1; j <= 1; j++) b.piece('ring', c.blush, -.128, .79, -.02, .171, .174, .193, 'clay', j * .53, PI / 2)
      for (let k = -1; k <= 1; k += 2)b.link(c.steel, -.126, .822, -.036, -.126 + k * .177, 1.15, -.12, .017)
      b.piece('pole', c.lake, .166, .743, .084, .076, .244, .076)
      for (let k = -1; k <= 1; k += 2)b.piece('pole', c.tan, .166, .743 + k * .11, .084, .092, .034, .092)
      end(); return
    case 'workshop_lantern':
      part(0, 6)
      b.piece('pole', c.iron, 0, .131, 0, .362, .247, .362); end()
      part(1, 6)
      b.piece('pole', c.jade, 0, .599, 0, .115, .828, .115)
      band(b, c.honey, .369, .141); end()
      part(2, 6)
      b.piece('pole', c.iron, 0, .996, 0, .386, .133, .386); end()
      part(3, 6)
      b.piece('ball', c.flame, 0, 1.393, 0, .374, .466, .374, 'glow')
      halo(b, 0, 1.422, .298, .786); end()
      part(4, 6)
      for (let j = 0; j < 4; j++)b.piece('pole', c.iron, .29 * sin(.785 + j * PI / 2) * 1.28, 1.412, .29 * cos(.785 + j * PI / 2) * 1.28, .032, .81, .032)
      b.piece('cone', c.jade, 0, 1.922, 0, .509, .366, .509); end()
      part(5, 6)
      b.piece('ring', c.brass, 0, 2.197, 0, .149)
      b.piece('star', c.milk, 0, 1.41, .375, .185, .185, .134, 'glow'); end(); return
    case 'paint_shed':
      for (let j = 0; j < 2; j++) {
        part(j, 8)
        b.piece('box', c.turquoise, j ? .794 : -.794, .856, 0, .114, 1.699, 1.197)
        b.piece('box', c.cut, j ? .794 : -.794, .872, .624, .137, 1.751, .126); end()
      }
      part(2, 8)
      b.piece('box', c.jade, 0, .873, -.543, 1.578, 1.712, .126)
      b.piece('box', c.tan, 0, .748, .326, 1.544, .141, .743)
      end()
      for (let k = -1; k <= 1; k += 2) {
        part(k === 1 ? 4 : 3, 8)
        b.piece('box', c.ruby, k * .49, 1.945, 0, 1.21, .156, 1.647, 'clay', -k * .501)
        b.piece('box', c.linen, k * .49, 1.928, .825, 1.24, .141, .135, 'clay', -k * .501); end()
      }
      for (let i = 0; i < 3; i++) {
        part(i + 5, 8)
        const x = (i - 1) * .452
        b.piece('pole', c.steel, x, .996, .433, .17, .348, .17)
        b.piece('pole', c.confetti[i], x, 1.157, .433, .186, .087, .186)
        b.piece('bud', c.confetti[i], x + .043, 1.056, .607, .043, .104, .027)
        b.push(x, 1.197, .433, 0, 1, (i - 1) * .468)
        b.piece('pole', c.tan, 0, .156, 0, .036, .439, .036)
        b.piece('box', c.linen, 0, .412, 0, .132, .189, .091)
        b.piece('box', c.confetti[i], 0, .482, 0, .133, .074, .093)
        b.pop(); end()
      }
      if (a.ready) for (let i = -3; i <= 3; i++)b.piece('flag', c.confetti[(i + 3) % 6], i * .207, 1.72, .817, .109, .234, .033, 'flag')
      return
    case 'sharpening_wheel':
      for (let k = -1; k <= 1; k += 2) {
        part(k === 1 ? 1 : 0, 6)
        b.piece('box', c.oak, 0, .082, k * .25, 1.17, .164, .142)
        for (let j = -1; j <= 1; j += 2)b.link(c.tan, j * .43, .113, k * .25, 0, .78, k * .25, .061)
        end()
      }
      part(2, 6)
      b.piece('pole', c.stones[0], 0, .781, 0, .541, .311, .541, 'clay', 0, 0, PI / 2); end()
      part(3, 6)
      b.piece('ring', c.steel, 0, .781, 0, .494, .494, 1.02)
      b.link(c.bark, 0, .78, -.414, 0, .78, .428, .091); end()
      part(4, 6)
      b.push(0, .78, .439, 0, 1, t * 1.047)
      b.piece('board', c.brass, 0, .163, 0, .093, .396, .056)
      b.link(c.wood, 0, .316, 0, 0, .316, .247, .051)
      b.piece('bud', c.honey, 0, 0, 0, .113)
      b.pop(); end()
      part(5, 6)
      b.piece('box', color, .441, .728, .226, .233, .118, .392)
      b.piece('box', c.steel, .576, .951, .178, .174, .483, .062, 'clay', -.45)
      b.piece('pole', c.wood, .726, 1.251, .178, .066, .26, .066, 'clay', -.45)
      end()
      if (a.ready) for (let j = 0; j < 3; j++)b.piece('star', c.butter, .558 + j * .099, 1.104 + .059 * sin(t * 9 + j), .248, .047 + .028 * sin(t * 8 + j), .079, .042, 'glow')
  }
}
