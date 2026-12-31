import { type Assembly, tower } from './builds'
import { type Studio, cos, sin, PI, tau } from './studio'
import { lamp, halo, strand } from './festival'
import { band, bloom, cake, note } from './craft'
import * as c from './palette'

function feast({ b, part, end }: Assembly, color: number, t: number) {
  for (let j = 0; j < 2; j++) {
    part(j, 12)
    const x = j ? 1 : -1
    b.piece('box', c.wood, x, .486, 0, .201, .984, 1.32)
    b.piece('box', c.cut, x, .118, 0, .312, .219, 1.57)
    b.piece('star', c.honey, x * 1.12, .366, 0, .197, .197, .132, 'clay', 0, PI / 2)
    end()
  }
  part(2, 12)
  b.piece('box', c.oak, 0, .91, 0, 3.28, .221, 1.69)
  b.piece('box', c.cut, 0, .966, 0, 3.38, .105, 1.756)
  end()
  part(3, 12)
  b.piece('box', c.milk, 0, 1.034, 0, 3.36, .064, 1.79)
  for (let j = -1; j <= 1; j += 2) {
    b.piece('box', c.linen, 0, .896, j * .875, 3.36, .324, .077)
    for (let i = -6; i <= 6; i++) b.piece('bud', i % 2 ? c.milk : c.scarlet, i * .253, .804, j * .902, .146, .183, .043)
  }
  b.piece('board', color, 0, 1.079, 0, .926, .027, 1.82)
  end()
  for (let i = 0; i < 4; i++) {
    part(4 + i, 12)
    b.push(i % 2 ? 1.053 : -1.053, 1.068, i < 2 ? .484 : -.484)
    b.piece('pole', c.turquoise, 0, .028, 0, .344, .065, .344)
    b.piece('pole', c.milk, 0, .07, 0, .317, .046, .317)
    if (i === 0 || i === 3) {
      for (let k = -1; k <= 1; k++) {
        b.piece('ball', c.tan, 0, .161, k * .147, .252, .094, .095, 'clay', 0, -.11)
        for (let d = -1; d <= 1; d++)b.piece('pip', c.linen, d * .112, .248, k * .147, .022, .012, .067, 'clay', 0, -.56)
      }
    } else for (let k = 0; k < 6; k++)b.piece('bud', k % 2 ? c.scarlet : c.peach, .174 * sin(k * 2.4), .172 + k * .022, .174 * cos(k * 2.4), .123)
    b.pop(); end()
  }
  part(8, 12)
  b.push(0, 1.094, 0, 0, .81); cake(b, t); b.pop()
  end()
  for (let i = 0; i < 2; i++) {
    part(9 + i, 12)
    const x = i ? 1.51 : -1.51
    b.piece('pole', c.wood, x, 1.968, -.721, .04, 1.81, .04)
    b.piece('star', c.butter, x, 2.922, -.721, .178)
    lamp(b, x, 2.377, -.721, .182, .87)
    for (let k = -1; k <= 1; k += 2) {
      b.piece('pole', c.rose, x * .956, 1.22, k * .33, .091, .3, .091)
      b.piece('pole', c.honey, x * .956, 1.367, k * .33, .096, .036, .096)
    }
    end()
  }
  part(11, 12)
  strand(b, -1.51, 2.751, -.72, 1.51, 2.751, -.72, .282, 12, .059, 0)
  for (let j = -4; j <= 4; j++)b.piece('flag', c.confetti[(j + 4) % 6], j * .291, 2.264 + j * j * .011, -.71, .132, .296, .036, 'flag')
  end()
}

function well({ b, part, end }: Assembly, color: number, t: number) {
  for (let j = 0; j < 3; j++) {
    part(j, 12)
    for (let i = 0; i < 14; i++) {
      const a = (i + (j % 2) * .5) * tau / 14
      b.piece('box', c.stones[(i + j) % 4], .811 * sin(a), .172 + j * .306, .811 * cos(a), .371, .312, .318, 'clay', 0, a)
    }
    end()
  }
  part(3, 12)
  b.piece('pole', c.lake, 0, .699, 0, .693, .153, .693, 'glaze')
  band(b, c.linen, .954, .869)
  for (let j = 0; j < 12; j++) b.piece('pole', c.honey, .51 * sin(j * 2.4), .783, .51 * cos(j * 2.4), .07, .022, .07, 'glow')
  end()
  for (let j = -1; j <= 1; j += 2) {
    part(j === 1 ? 5 : 4, 12)
    b.piece('box', c.wood, j * .871, 1.89, 0, .188, 2.086, .223)
    b.link(c.tan, j * .871, 2.077, 0, j * .266, 2.931, 0, .064)
    b.piece('box', c.cut, j * .87, 1.154, 0, .231, .311, .262)
    end()
  }
  part(6, 12)
  b.link(c.bark, -1.207, 2.124, 0, 1.094, 2.124, 0, .095)
  b.link(c.oak, -1.223, 2.124, 0, -1.223, 1.771, 0, .065)
  b.link(c.honey, -1.223, 1.771, 0, -1.46, 1.771, 0, .065)
  for (let i = -3; i <= 3; i++)b.piece('ring', c.straw, i * .057, 2.124, 0, .124, .124, .211, 'clay', 0, PI / 2)
  end()
  part(7, 12)
  const h = 1.161 + .257 * sin(.837 * t)
  b.link(c.straw, 0, 2.063, .11, 0, h + .297, .11, .024)
  b.push(0, h, .11)
  b.piece('pole', c.oak, 0, 0, 0, .219, .369, .219)
  band(b, c.iron, .116, .214); band(b, c.iron, -.116, .214)
  b.piece('ring', c.brass, 0, .231, 0, .208)
  b.piece('star', c.butter, 0, 0, .221, .103)
  b.pop(); end()
  for (let k = -1; k <= 1; k += 2) {
    part(k === 1 ? 9 : 8, 12)
    b.push(.581 * k, 2.98, 0, 0, 1, -k * .596)
    for (let i = -3; i <= 3; i++)b.piece('box', i % 2 ? color : c.jade, 0, 0, i * .279, 1.532, .195, .295)
    b.piece('box', c.cut, 0, -.027, .997, 1.585, .227, .138)
    b.pop(); end()
  }
  part(10, 12)
  b.piece('box', c.honey, 0, 3.424, 0, .171, .161, 2.182)
  b.piece('star', c.butter, 0, 3.511, 1.114, .279, .279, .262, 'glow')
  for (let k = -1; k <= 1; k += 2)lamp(b, k * 1.131, 2.363, .717, .179, 1)
  end()
  part(11, 12)
  for (let i = 0; i < 11; i++) {
    const a = (i - 5) * .208
    b.piece('bud', c.fern, .947 * sin(a), .914, .947 * cos(a), .175, .121, .153, 'leaf')
    if (i % 2 === 0) bloom(b, 1.052 * sin(a), .973, 1.052 * cos(a), .159, i % 4 ? c.rose : c.milk)
  }
  end()
}

function horn(b: Studio) {
  b.piece('ring', c.honey, 0, .357, 0, .274)
  b.push(.235, .732, 0, 0, 1, -.731)
  b.piece('cone', c.honey, 0, 0, 0, .247, .594, .247, 'clay', PI)
  b.piece('pole', c.brass, 0, .305, 0, .224, .028, .224)
  band(b, c.honey, .31, .233)
  b.pop()
}

function bandstand({ b, part, end }: Assembly, color: number, t: number) {
  part(0, 12)
  b.piece('pole', c.wood, 0, .153, 0, 1.251, .324, 1.251)
  b.piece('pole', c.tan, 0, .351, 0, 1.222, .11, 1.222)
  band(b, c.honey, .173, 1.115)
  end()
  part(1, 12)
  b.piece('box', c.tan, 0, .098, 1.278, 1.158, .209, .477)
  b.piece('box', c.oak, 0, .272, 1.115, .976, .164, .341)
  end()
  for (let j = 0; j < 4; j++) {
    part(2 + j, 12)
    const x = j % 2 ? .892 : -.892, z = j < 2 ? .563 : -.563
    b.piece('pole', c.milk, x, 1.506, z, .096, 2.271, .096)
    for (let k = -1; k <= 1; k += 2) {
      b.piece('pole', color, x, 1.506 + k * .961, z, .143, .307, .143)
      b.piece('pole', c.honey, x, 1.506 + k * .792, z, .128, .076, .128)
    }
    end()
  }
  part(6, 12)
  b.piece('pole', color, 0, 2.648, 0, 1.397, .228, 1.397)
  for (let j = 0; j < 24; j++) {
    const a = tau * j / 24
    b.piece('bud', j % 2 ? c.milk : c.rose, 1.248 * sin(a), 2.535, 1.248 * cos(a), .174, .192, .174)
  }
  end()
  part(7, 12)
  b.piece('ball', c.ruby, 0, 2.747, 0, 1.303, .73, 1.303)
  for (let i = 0; i < 12; i++) {
    b.push(0, 2.762, 0, i * PI / 6)
    b.piece('ball', i % 2 ? c.scarlet : c.linen, 0, .279, .631, .329, .346, .794, 'clay', 0, 0, .467)
    b.pop()
  }
  end()
  part(8, 12)
  b.piece('pole', c.honey, 0, 3.435, 0, .201, .137, .201)
  b.push(0, 3.871, 0, .33 * sin(t), .931, .164); note(b, c.honey); b.pop()
  end()
  part(9, 12)
  b.piece('pole', c.scarlet, 0, .689, .217, .416, .55, .416)
  b.piece('pole', c.milk, 0, .986, .217, .431, .067, .431)
  for (let i = -2; i <= 2; i++)b.piece('board', c.linen, .37 * sin(i * .71), .721, .226 + .37 * cos(i * .71), .064, .507, .082, 'clay', i % 2 ? .427 : -.427)
  for (let k = -1; k <= 1; k += 2)b.link(c.wood, .372 * k, 1.071, .536, -.158 * k, 1.086, .014, .036)
  end()
  part(10, 12)
  b.push(.314, .426, -.33, -.54, 1.23); horn(b); b.pop()
  b.push(-.46, .419, -.139, PI + .46, .964); horn(b); b.pop()
  end()
  part(11, 12)
  strand(b, -.895, 2.448, .682, .895, 2.448, .682, .197, 10, .061, 0)
  for (let j = -1; j <= 1; j++) {
    b.push(.412 * j, 1.726 + .133 * sin(j * 2 + t * 3), .193, 0, .356, j * .29)
    note(b, j === 0 ? c.lagoon : c.ruby); b.pop()
  }
  end()
}

function cosmos({ b, part, end }: Assembly, color: number, t: number) {
  part(0, 12)
  b.piece('pole', c.indigo, 0, .196, 0, .9, .391, .9)
  b.piece('pole', c.honey, 0, .12, 0, .917, .106, .917)
  end()
  part(1, 12)
  b.piece('cone', color, 0, .651, 0, .826, .558, .826)
  for (let j = 0; j < 9; j++)b.piece('star', c.butter, .821 * sin(j * tau / 9), .342, .821 * cos(j * tau / 9), .144, .144, .137, 'glow', 0, j * tau / 9)
  end()
  for (let j = 0; j < 3; j++) {
    part(j + 2, 12)
    b.piece('pole', c.indigo, 0, 1.313 + j * .827, 0, .137, .85, .137)
    b.piece('pole', c.honey, 0, .915 + j * .827, 0, .188, .16, .188)
    end()
  }
  for (let j = 0; j < 3; j++) {
    part(5 + j, 12)
    const r = .721 + j * .241
    b.push(0, 1.536 + .686 * j, 0, t * (j % 2 ? -.524 : .419) + j * 2, 1, .346 * (j % 2 ? -1 : 1))
    b.piece('orbit', c.honey, 0, 0, 0, r, r, .668, 'clay', 0, 0, PI / 2)
    b.piece('ball', j === 1 ? c.turquoise : j === 2 ? c.rose : c.peach, r, 0, 0, .222, .222, .222, 'glaze')
    b.piece('ring', c.linen, r, 0, 0, .328, .328, .131, 'clay', 0, 0, 1.12)
    b.piece('star', c.butter, -r, 0, 0, .289, .289, .284, 'glow')
    halo(b, -r, 0, 0, .479)
    b.pop(); end()
  }
  part(8, 12)
  b.piece('ball', c.honey, 0, 3.329, 0, .284)
  b.piece('orbit', c.brass, 0, 3.792, 0, .744, .744, .776)
  end()
  part(9, 12)
  b.piece('star', c.honey, 0, 3.868, 0, .934)
  end()
  part(10, 12)
  for (let k = -1; k <= 1; k += 2)b.piece('star', c.butter, 0, 3.868, .204 * k, .721, .721, .292, 'glow')
  halo(b, 0, 3.868, .286, 1.472); end()
  part(11, 12)
  for (let j = 0; j < 9; j++) {
    const a = tau * j / 9 + t * .419
    b.piece('bud', c.milk, sin(a) * .984, 3.815 + cos(a) * .966, 0, .05 + .04 * sin(t * 2.094 + j), .116, .059, 'glow', -a)
  }
  end()
}

export function landmark(a: Assembly, name: string, color: number, t: number) {
  switch (name) {
    case 'long_supper_table': return feast(a, c.ruby, t)
    case 'wishing_well': return well(a, color, t)
    case 'music_stand': return bandstand(a, c.lagoon, t)
    case 'star_pole': return cosmos(a, color, t)
    default: return tower(a, color, t)
  }
}
