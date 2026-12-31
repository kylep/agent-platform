import { type Assembly } from './builds'
import { cake, spyglass } from './craft'
import { PI, sin } from './studio'
import * as c from './palette'

export const ideas: Record<string, number> = {
  boat: 1.6, kite: 2.35, swing: 2.16, bridge: .84, cake: 1.49, piano: 1.38,
  slide: 1.69, statue: 1.65, telescope: 1.89, treehouse: 2.57
}
const nouns: Record<string, string> = { ship: 'boat', sailboat: 'boat', dinghy: 'boat', swings: 'swing', footbridge: 'bridge', cupcake: 'cake', keyboard: 'piano', sculpture: 'statue', monument: 'statue', spyglass: 'telescope', treefort: 'treehouse', tree: 'treehouse', library: 'reading_nook', books: 'reading_nook', picnic: 'picnic_seat', lantern: 'workshop_lantern', lamp: 'workshop_lantern', sign: 'little_signpost', mailbox: 'wish_box', flag: 'flag', well: 'wishing_well', windmill: 'tiny_mill', bakery: 'tiny_bakery', stool: 'mending_stool', sundial: 'sundial' }
export function hint(words: string[]) {
  for (let j = 0; j < words.length; j++) {
    const w = words[j]
    if (Object.hasOwn(ideas, w)) return w
    if (Object.hasOwn(nouns, w)) return nouns[w]
  }
  return ''
}

export function invention({ b, part, end }: Assembly, d: string, color: number, t: number) {
  // Twelve groups also let a player make a long recipe for a small prop.
  for (let j = 0; j < 12; j++) {
    part(j, 12)
    const k = j % 2 ? 1 : -1
    switch (d) {
      case 'boat':
        if (j === 0) b.piece('ball', color, 0, .248, 0, .863, .247, .435)
        else if (j === 1) b.piece('ball', c.linen, 0, .37, 0, .839, .147, .427)
        else if (j === 2) b.piece('pole', c.wood, 0, .954, 0, .039, 1.239, .039)
        else if (j === 3) b.piece('sail', c.milk, .047, .546, 0, .671, .921, .21, 'sail')
        else if (j === 4) b.piece('sail', c.ruby, -.061, .543, 0, .588, .69, .24, 'sail', 0, PI)
        else if (j === 11) b.piece('banner', color, 0, 1.521, 0, .417, .149, .329, 'silk')
        else b.piece('bud', c.honey, (j - 7.5) * .213, .339, .423 - .051 * (j - 7.5) ** 2, .051)
        break
      case 'kite':
        if (j < 7) {
          const y = .211 * j
          b.link(c.wood, .155 * sin(y * 4), y, 0, .155 * sin((y + .211) * 4), y + .211, 0, .021)
          b.piece('flag', c.confetti[j % 6], .155 * sin(y * 4), y + .074, 0, .109, .174, .04, 'flag', k * PI / 2)
        } else {
          b.push(-.106, 1.786, 0, .151 * sin(t), 1, .245)
          if (j < 9) b.piece('flag', j === 7 ? color : c.honey, 0, k * .303, 0, .469, .621, .061, 'clay', k > 0 ? PI : 0)
          if (j === 9) b.piece('board', c.wood, 0, 0, .06, .021, 1.26, .037)
          if (j === 10) b.piece('board', c.wood, 0, 0, .06, .951, .032, .037)
          if (j === 11) b.piece('star', c.milk, 0, 0, .109, .189)
          b.pop()
        }
        break
      case 'swing':
        if (j < 4) b.link(c.oak, k * .739, 0, j < 2 ? .462 : -.462, k * .739, 1.994, 0, .067)
        else if (j === 4) b.piece('box', color, 0, 2.011, 0, 1.867, .167, .163)
        else {
          b.push(0, 2, 0, 0, 1, 0, .237 * sin(2.094 * t))
          if (j < 7) b.piece('pole', c.straw, k * .419, -.794, 0, .029, 1.591, .029)
          else if (j < 10) b.piece('box', color, 0, -1.573, (j - 8) * .151, 1.036, .131, .152)
          else b.piece('bud', c.honey, k * .419, -1.51, 0, .067)
          b.pop()
        }
        break
      case 'bridge':
        if (j < 10) b.piece('box', j % 2 ? color : c.cut, (j - 4.5) * .207, .138 + .212 * sin(j * PI / 9), 0, .211, .159, 1.098, 'clay', .32 - .073 * j)
        else {
          for (let u = -1; u <= 1; u += 2)b.piece('pole', c.wood, .892 * u, .382, .481 * k, .075, .782, .075)
          b.link(c.wood, -.89, .685, .481 * k, .892, .685, .481 * k, .037)
        }
        break
      case 'cake':
        if (j === 0) b.piece('pole', color, 0, .11, 0, .503, .226, .503)
        else if (j < 11) b.piece('bud', j % 2 ? c.milk : c.rose, .566 * sin(j * .628), .192, .566 * sin(j * .628 + PI / 2), .182, .111, .184)
        else { b.push(0, .219, 0); cake(b, t); b.pop() }
        break
      case 'piano':
        if (j === 0) b.piece('box', c.plum, 0, .658, 0, 1.572, 1.316, .619)
        else if (j === 1) {
          b.piece('box', color, 0, 1.318, 0, 1.674, .123, .724)
          b.piece('box', c.brass, 0, .676, .463, 1.503, .074, .477)
          for (let u = -1; u <= 1; u += 2) {
            b.piece('board', c.wood, u * .73, .401, .571, .096, .708, .127)
            b.piece('board', c.honey, u * .084, .103, .357, .084, .057, .213)
            b.piece('board', c.linen, u * .157, 1.078, .337, .302, .207, .046, 'clay', u * .081)
          }
        }
        else {
          b.piece('board', c.milk, (j - 6.5) * .144, .746, .497, .133, .086, .367)
          if (j % 3) b.piece('board', c.ink, (j - 6) * .144, .819, .431, .081, .074, .246)
        }
        break
      case 'slide':
        if (j < 2) b.piece('pole', c.oak, -.562, .776, k * .282, .064, 1.548, .064)
        else if (j < 7) b.link(c.tan, -.553, (j - 1) * .252, -.313, -.553, (j - 1) * .252, .313, .047)
        else if (j === 7) b.piece('box', c.honey, .164, .748, 0, 1.861, .098, .594, 'clay', -.74)
        else if (j < 10) b.piece('box', color, .164, .826, k * .294, 1.88, .193, .081, 'clay', -.74)
        else b.piece('ball', c.honey, k * .737 + .149, k < 0 ? 1.39 : .131, 0, .278, .103, .369)
        break
      case 'statue':
        if (j === 0) b.piece('pole', c.stones[1], 0, .164, 0, .556, .333, .556)
        else if (j === 1) b.piece('ball', c.honey, 0, .739, 0, .448, .493, .36, 'glaze')
        else if (j === 2) b.piece('ball', c.honey, 0, 1.123, .072, .428, .372, .391)
        else if (j < 5) b.piece('bud', c.ink, k * .167, 1.191, .423, .048)
        else if (j === 5) b.piece('ball', c.peach, 0, 1.058, .483, .217, .075, .176)
        else if (j < 8) b.piece('ball', c.brass, k * .41, .721, 0, .167, .298, .19, 'glaze', k * .41)
        else if (j < 10) b.piece('ball', c.peach, k * .213, .381, .173, .164, .087, .266)
        else if (j === 10) b.piece('pole', color, 0, 1.474, .061, .302, .071, .302)
        else b.piece('bud', color, 0, 1.531, .061, .206, .131, .215)
        break
      case 'telescope':
        if (j < 3) b.link(c.oak, .599 * sin(j * 2.094), .022, .599 * sin(j * 2.094 + PI / 2), 0, 1.141, 0, .06)
        else if (j === 3) b.piece('ball', color, 0, 1.139, 0, .172)
        else {
          b.push(0, 1.342, 0, .946 + .173 * sin(t), 1.47, 0, 1.056)
          if (j === 4) spyglass(b)
          else b.piece('pole', j % 2 ? color : c.brass, 0, (j - 8) * .075, 0, .197, .037, .197)
          b.pop()
        }
        break
      case 'treehouse':
        if (j === 0) b.piece('pole', c.wood, 0, .657, 0, .208, 1.31, .208)
        else if (j < 4) b.piece('ball', c.leaves[j], .539 * sin(j * 2.4), 1.628 + j * .116, -.362, .589, .566, .5)
        else if (j === 4) b.piece('box', c.tan, 0, 1.08, .203, 1.482, .177, 1.038)
        else if (j === 5) b.piece('box', c.plaster, 0, 1.476, .323, .924, .742, .644)
        else if (j < 8) b.piece('box', color, .277 * k, 1.923, .349, .759, .137, .912, 'clay', -k * .565)
        else if (j === 8) b.piece('box', color, 0, 1.366, .654, .301, .446, .067)
        else {
          b.piece('box', c.cut, 0, .247 + (j - 9) * .312, .752, .438, .056, .083)
          if (j !== 11) b.link(c.wood, .18 * k, 0, .813, .18 * k, 1.106, .69, .033)
        }
    }
    end()
  }
}
