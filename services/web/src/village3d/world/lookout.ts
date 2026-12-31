import type { Assembly } from './builds'
import { band, books, spyglass, bloom } from './craft'
import { lamp, halo } from './festival'
import { PI, sin, cos, tau } from './studio'
import * as c from './palette'

export function lookout(a: Assembly, d: string, color: number, t: number) {
  const { b, part, end } = a
  switch (d) {
    case 'lookout_post':
      for (let j = -1; j <= 1; j += 2) {
        part(j === 1 ? 1 : 0, 6)
        for (let k = -1; k <= 1; k += 2)b.link(c.wood, .494 * j, 0, .463 * k, .392 * j, 1.49, .381 * k, .076)
        b.link(c.tan, .446 * j, .283, -.429, .38 * j, 1.385, .383, .052)
        end()
      }
      part(2, 6)
      b.piece('box', color, 0, 1.467, 0, 1.207, .177, 1.099)
      for (let k = -1; k <= 1; k += 2)b.piece('box', c.tan, k * .436, 1.848, 0, .111, .113, 1.04)
      end()
      part(3, 6)
      for (let k = -1; k <= 1; k += 2) {
        b.link(c.oak, .29 * k, .011, .82, .29 * k, 1.59, .5, .054)
        for (let j = -1; j <= 1; j += 2)b.piece('pole', c.wood, .439 * k, 1.884, j * .432, .043, .737, .043)
      }
      for (let j = 0; j < 5; j++)b.link(c.cut, -.29, .243 + .278 * j, .77 - j * .056, .29, .243 + .278 * j, .77 - j * .056, .044)
      end()
      part(4, 6)
      b.piece('pole', c.brass, 0, 1.987, 0, .068, .886, .068)
      b.push(0, 2.45, 0, .962 + .234 * sin(t), 1.21, 0, 1.28); spyglass(b); b.pop()
      end()
      part(5, 6)
      b.piece('pole', c.tan, -.435, 2.477, -.437, .03, 1.439, .03)
      b.piece('banner', c.scarlet, -.438, 2.982, -.429, .624, .323, .561, 'silk')
      end(); return
    case 'rain_gauge':
      part(0, 5)
      b.piece('pole', c.lagoon, 0, .104, 0, .419, .201, .419); end()
      part(1, 5)
      b.piece('pole', c.mint, 0, .726, 0, .284, 1.108, .284, 'glaze'); end()
      part(2, 5)
      b.piece('pole', c.blue, 0, .457, 0, .299, .566, .299, 'glaze')
      band(b, c.foam, .726, .287); end()
      part(3, 5)
      for (let j = 0; j < 9; j++)b.piece('board', c.indigo, -.056, .299 + .108 * j, .297, j % 2 ? .106 : .222, .027, .019)
      b.piece('cone', c.turquoise, 0, 1.408, 0, .426, .309, .426, 'clay', PI)
      band(b, c.blue, 1.56, .411); end()
      part(4, 5)
      for (let j = -1; j <= 1; j++) {
        b.piece('ball', c.foam, j * .232, 2.069, .011, .211, .222 - j * j * .077, .163)
        const u = (t * 1.047 + .3 * j + 1) % 1
        b.piece('bud', c.blue, .218 * j, 1.954 - u * .381, .06, .052, .084, .052, 'glaze')
      }
      end(); return
    case 'star_chart_table': case 'sundial': {
      const chart = d === 'star_chart_table'
      part(0, 6)
      b.piece('pole', chart ? c.wood : c.stones[0], 0, .097, 0, .515, .183, .515)
      end()
      part(1, 6)
      b.piece('cone', chart ? c.oak : c.stones[1], 0, .453, 0, .344, .59, .344)
      band(b, c.brass, .231, .326); end()
      b.push(0, .852, 0, 0, 1, 0, chart ? .705 : .302)
      part(2, 6)
      b.piece('pole', c.brass, 0, 0, 0, .681, .176, .681); end()
      part(3, 6)
      b.piece('pole', chart ? c.indigo : c.linen, 0, .098, 0, .619, .036, .619)
      for (let j = 0; j < 16; j++) {
        const u = tau * j / 16
        b.piece('board', chart ? c.honey : c.bark, .54 * sin(u), .127, .54 * cos(u), .034, .034, j % 2 ? .061 : .123, 'clay', 0, u)
      }
      end()
      part(4, 6)
      if (chart) {
        let x = -.38, z = .059
        for (let j = 0; j < 6; j++) {
          const X = -.249 + j * .129, Z = .177 * cos(j * 1.386)
          b.link(c.mint, x, .135, z, X, .135, Z, .012)
          b.piece('star', c.butter, X, .155, Z, .078, .078, .078, 'glow', 0, 0, -PI / 2)
          x = X; z = Z
        }
      } else b.piece('sail', c.brass, -.192, .137, 0, .611, .568, .01, 'sail')
      end()
      part(5, 6)
      if (chart) {
        b.push(.112, .325, -.272, .101, .692, 0, 1.31); spyglass(b); b.pop()
        halo(b, 0, .204, 0, .498, c.blue)
      } else {
        b.piece('ball', c.honey, -.191, .815, 0, .178)
        for (let j = 0; j < 8; j++)b.piece('bud', c.honey, -.191 + .256 * sin(j * PI / 4), .815 + .256 * cos(j * PI / 4), 0, .034, .064, .034, 'clay', -j * PI / 4)
      }
      end(); b.pop(); return
    }
    case 'wind_sock':
      part(0, 5)
      b.piece('cone', c.lagoon, 0, .153, 0, .36, .322, .36); end()
      part(1, 5)
      b.piece('pole', c.tan, 0, 1.258, 0, .054, 2.48, .054)
      b.piece('bud', c.honey, 0, 2.548, 0, .117); end()
      b.push(0, 2.316, 0, .337 * sin(t * 1.047), 1, .127 * sin(t * 2.094) - .15)
      part(2, 5)
      for (let j = -1; j <= 1; j += 2)b.link(c.bark, 0, 0, 0, .368, .234 * j, 0, .016)
      b.piece('ring', c.iron, .381, 0, 0, .247, .247, .247, 'clay', 0, PI / 2); end()
      for (let j = 0; j < 2; j++) {
        part(3 + j, 5)
        for (let i = 3 * j; i < 3 * j + 3; i++) {
          const r = .241 - i * .024
          b.piece('pole', i % 2 ? c.milk : c.scarlet, .48 + i * .178, .014 * i * sin(3.14 * t - i * .51), 0, r, .197, r, 'clay', PI / 2)
        }
        end()
      }
      b.pop(); return
    case 'sample_shelf':
      for (let j = -1; j <= 1; j += 2) {
        part(j === 1 ? 1 : 0, 6); b.piece('box', c.wood, j * .568, .618, 0, .129, 1.248, .47); end()
      }
      part(2, 6)
      for (let j = 0; j < 3; j++)b.piece('box', c.cut, 0, .17 + j * .552, 0, 1.342, .104, .545)
      end()
      for (let i = 0; i < 3; i++) {
        part(i + 3, 6)
        for (let j = 0; j < 2; j++) {
          const x = (i - 1) * .338, y = .401 + j * .552
          b.piece('pole', c.confetti[i + j * 3], x, y, 0, .136, .284, .136, 'glaze')
          b.piece('ball', c.confetti[i + j * 3], x, y + .136, 0, .137, .069, .137, 'glaze')
          b.piece('pole', c.tan, x, y + .211, 0, .088, .086, .088)
          b.piece('board', c.linen, x, y, .133, .152, .114, .021)
          b.piece('bud', c.confetti[i + j * 3], x, y, .151, .032)
        }
        end()
      }
      if (a.ready) { b.push(0, 1.405, 0, .756, .471, 0, PI / 2); spyglass(b); b.pop() }
      return
    case 'little_signpost':
      part(0, 3)
      b.piece('pole', c.wood, 0, .713, 0, .079, 1.421, .079)
      b.piece('cone', c.tan, 0, .117, 0, .206, .229, .206); end()
      for (let k = -1; k <= 1; k += 2) {
        part(k === 1 ? 2 : 1, 3)
        b.push(k * .115, .957 + .217 * k, .088, 0, 1, k * .083)
        b.piece('box', k === 1 ? color : c.lagoon, 0, 0, 0, .904, .29, .115)
        b.piece('flag', k === 1 ? color : c.lagoon, k * .566, 0, 0, .211, .257, .047, 'clay', PI / 2 * k)
        if (k === 1) b.piece('star', c.butter, 0, 0, .067, .131)
        else bloom(b, 0, 0, .081, .119, c.milk)
        b.pop(); end()
      }
      if (a.ready) b.piece('bud', c.honey, 0, 1.467, 0, .117)
      return
    case 'picnic_seat':
      for (let k = -1; k <= 1; k += 2) {
        part(k === 1 ? 1 : 0, 5)
        for (let j = -1; j <= 1; j += 2)b.link(c.wood, .5 * k, .042, .504 * j, .5 * k, .738, -.13 * j, .072)
        end()
        part(k === 1 ? 3 : 2, 5)
        b.piece('box', color, 0, .364, k * .429, 1.608, .116, .289); end()
      }
      part(4, 5)
      b.piece('box', c.tan, 0, .758, 0, 1.513, .148, .623)
      for (let i = 0; i < 6; i++)for (let j = 0; j < 4; j++)b.piece('board', (i + j) % 2 ? c.milk : c.scarlet, -.67 + i * .154, .848, -.242 + j * .16, .158, .023, .164)
      end()
      if (a.ready) {
        b.piece('box', c.oak, .411, 1, 0, .49, .336, .396)
        b.piece('ring', c.tan, .411, 1.176, 0, .183)
        for (let i = -1; i <= 1; i++)b.piece('bud', i ? c.peach : c.scarlet, -.244 + i * .169, .932, .073 * i, .108)
      }
      return
    case 'reading_nook':
      part(0, 6); b.piece('box', c.wood, 0, .144, 0, 1.787, .302, 1.171); end()
      part(1, 6); b.piece('box', c.jade, 0, 1.08, -.472, 1.696, 1.621, .197); end()
      part(2, 6); b.piece('box', color, 0, .388, .09, 1.615, .233, .911)
      b.piece('box', c.rose, -.51, .668, -.13, .479, .451, .203, 'clay', .24); end()
      part(3, 6); b.piece('box', c.cut, 0, 1.076, -.31, 1.663, .092, .482)
      b.push(-.16, 1.123, -.229); books(b, 9, .423); b.pop(); end()
      part(4, 6)
      for (let j = -1; j <= 1; j += 2) {
        b.piece('pole', c.wood, j * .78, 1.018, .438, .076, 1.987, .076)
        b.piece('box', c.turquoise, j * .455, 2.021, 0, 1.131, .182, 1.332, 'clay', -j * .482)
      }
      end()
      part(5, 6)
      for (let k = -1; k <= 1; k += 2) {
        b.push(.221 + .135 * k, .53, .295, 0, 1, .258 * k, .154)
        b.piece('box', c.ruby, 0, 0, 0, .29, .045, .392)
        b.piece('box', c.milk, 0, .053, 0, .257, .067, .368)
        b.pop()
      }
      lamp(b, .593, 1.434, .177, .149, 1)
      b.link(c.wood, .593, 1.622, .177, .593, 2.011, .177, .016); end()
  }
}
