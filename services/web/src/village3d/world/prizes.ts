import type { Object3D } from 'three'
import type { SceneModel } from '../types'
import type { Land } from './land'
import { bell } from './craft'
import { halo } from './festival'
import { PI, sin, cos, type Studio } from './studio'
import * as c from './palette'

export function jewel(b: Studio, name: string, t: number) {
  let hue = c.flame
  switch (name) {
    case 'blue_driftglass':
      hue = c.blue
      b.piece('ball', c.lagoon, 0, 0, 0, .154, .211, .125, 'glaze', -.39)
      b.piece('bud', c.blue, .027, .033, .067, .126, .154, .079, 'glow', -.39)
      b.piece('bud', c.foam, .056, .102, .136, .023, .047, .021, 'glow', -.53)
      break
    case 'striped_shell':
      hue = c.blush
      for (let j = -4; j <= 4; j++) {
        const a = j * .273
        b.piece('ball', j % 2 ? c.rose : c.linen, .113 * sin(a), -.113 + .113 * cos(a), 0, .048, .171, .07, 'glaze', -a)
      }
      b.piece('ball', c.milk, 0, -.102, .094, .077, .077, .077, 'glaze')
      break
    case 'old_brass_bell': bell(b, .231); break
    default:
      b.piece('star', c.honey, 0, 0, 0, .268, .268, .242, 'glow', .178)
      for (let k = -1; k <= 1; k += 2)b.piece('star', c.linen, 0, 0, .064 * k, .183, .183, .104, 'glow', .178)
  }
  halo(b, 0, 0, .063, .497, hue)
  for (let j = 0; j < 3; j++) {
    const u = t * 2.094 + j * 2.4, s = .032 + .024 * sin(2 * u)
    b.piece('star', c.milk, .289 * sin(u), .136 + .18 * cos(u), .098, s, s, s, 'glow', u)
  }
}

// Only one prize is loose at a time. Carry contains the base material,
// so retain the design through the prize_taken cue and the subsequent walk.
export function prizeTracker(b: Studio, g: Land) {
  let name = '', who = '', stone: Object3D | undefined, x = 0, z = 0, time = 0, seen = false, picked = -100
  function release() {
    if (stone) stone.visible = true
    stone = undefined
  }
  function update(m: SceneModel) {
    release()
    time = m.time
    // The actor cue and the change to the loose pile can arrive on adjacent ticks.
    for (let i = 0; i < m.cues.length; i++) {
      const cue = m.cues[i]
      if (cue.type === 'prize' && cue.actor) { who = cue.actor; picked = time }
      if (who === cue.actor && who && (cue.type === 'drop' || cue.type === 'piece_placed')) { name = ''; who = ''; seen = false }
    }
    let loose = false
    for (let i = 0; i < m.loose.length; i++) {
      const p = m.loose[i]
      if (!p.special) continue
      name = p.design ?? 'fallen_star'; loose = true; seen = false
      if (time - picked > 1 || time < picked) who = ''
      b.push(p.x, g.heightAt(p.x, p.z) + .317 + .039 * sin(time * 2.094), p.z, .487 * sin(time * 1.047))
      jewel(b, name, time)
      b.pop()
    }
    if (loose || !name) return
    for (let i = 0; i < m.actors.length; i++) {
      const a = m.actors[i]
      if (a.id !== who) continue
      if (a.carry === 'stone') { x = a.x; z = a.z; seen = true; return }
      if (seen) { name = ''; who = '' }
    }
    seen = false
  }
  function prepare(scene: Object3D | null) {
    if (!scene || !who || !seen) return
    for (let j = 0; j < scene.children.length; j++) {
      const root = scene.children[j]
      if (!root.name || Math.abs(root.position.x - x) + Math.abs(root.position.z - z) > .003) continue
      stone = root.getObjectByName('item_stone')
      if (!stone?.parent?.visible) continue
      stone.visible = false
      stone.parent.updateWorldMatrix(true, false)
      b.frame(stone.parent.matrixWorld)
      b.push(0, 0, 0, 0, 1.246, 0, PI * .022)
      jewel(b, name, time)
      b.pop(); b.pop()
      return
    }
  }
  return { update, prepare, release }
}
