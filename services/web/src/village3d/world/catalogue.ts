import type { SceneModel, ObjectView } from '../types'
import { heightOf, landmarks, tools, others } from './designs'
import { ideas } from './inventions'

const towns = ['tiny_house', 'tiny_well', 'tiny_mill', 'tiny_market_stall', 'tiny_bell_tower', 'tiny_inn', 'tiny_bakery', 'tiny_library', 'tiny_town_hall', 'tiny_boathouse']
const coords = [[25, 18], [23, 20], [25, 22], [26, 20], [23, 24], [23, 16], [25, 14], [22, 18], [26, 16], [26, 24]]
const finds = ['blue_driftglass', 'old_brass_bell', 'striped_shell', 'fallen_star']
export const models = [...Object.keys(landmarks), ...Object.keys(tools), ...towns, 'flag', ...Object.keys(others), ...finds, 'street']
const slots: Record<string, number> = {
  job_board: 3, workbench: 5, wish_box: 4, tool_rack: 6, mending_stool: 5, workshop_lantern: 6, paint_shed: 8, parcel_shelf: 6, thank_you_wall: 8, sharpening_wheel: 6,
  tiny_house: 3, tiny_well: 4, tiny_mill: 6, tiny_market_stall: 5, tiny_bell_tower: 7, tiny_inn: 6, tiny_bakery: 5, tiny_library: 6, tiny_town_hall: 8, tiny_boathouse: 5,
  flag: 4, lookout_post: 6, rain_gauge: 5, star_chart_table: 6, wind_sock: 5, sundial: 6, sample_shelf: 6, little_signpost: 3, picnic_seat: 5, reading_nook: 6
}

function object(d: string, x: number, z: number): ObjectView {
  const count = slots[d] ?? 12, invented = !!ideas[d]
  return {
    x, z, id: d, kind: 'ornament', theme: d === 'flag' ? 'flag' : towns.includes(d) ? 'tiny' : null, design: invented ? null : d, words: invented ? [d] : [],
    centrepiece: !!landmarks[d], special: false, lit: false, rotation: 0, ready: true, growth: null, colour: null, cracked: false, broken: false, rackLoad: 0,
    slots: Array.from({ length: count }, () => ({ m: null, filled: true }))
  }
}

export function populate(model: SceneModel, mode: string, views: Record<string, number[]>) {
  model.objects.length = 0
  model.loose.length = 0
  if (mode === 'town' || mode === 'street') {
    for (const [i, d] of towns.entries()) {
      const [x, z] = coords[i]
      model.objects.push(object(d, x - 31.5, z - 19.5))
    }
    return
  }
  if (mode === 'crowd') {
    for (let j = 0; j < 120; j++) {
      const o = object(models[j % 35], (j % 15 - 7) * 2.96, (Math.floor(j / 15) - 4) * 3.31)
      o.id = 'sample' + j; o.rotation = .2 * Math.sin(j); o.lit = true
      model.objects.push(o)
    }
    return
  }
  const rare = finds.includes(mode), mini = towns.includes(mode)
  const shop = !!tools[mode], outdoor = !!others[mode] || mode === 'flag'
  const x = mini ? -7.5 : rare ? -6.75 : shop ? 6.47 : outdoor ? -7.1 : 0, z = mini || rare ? .6 : shop ? 7.69 : outdoor ? 1.51 : 1.42
  if (rare) model.loose.push({ id: 'stone', design: mode, m: 'stone', special: true, x, z })
  else model.objects.push(object(mode, x, z))
  const h = rare ? .691 : mode === 'flag' ? 2.91 : heightOf(mode, 0) ?? 1.8
  const size = rare ? 1.028 : mini ? 1.474 : Math.max(1.84, h * 1.255)
  const yaw = mode === 'wind_sock' ? -.254 : shop ? -.177 : mini ? .253 : outdoor ? .16 : .313
  const pitch = mode === 'long_supper_table' ? .388 : mini ? .255 : mode === 'star_chart_table' ? .338 : shop ? .342 : outdoor ? .221 : .173
  const shift = mode === 'wind_sock' ? .639 : mode === 'flag' ? .399 : 0
  const distance = Math.max(size * 2.5, 10.4)
  const y = .039 + h * .49
  views.catalogue = [x + shift + Math.sin(yaw) * distance, y + pitch * distance, z + Math.cos(yaw) * distance, x + shift, y, z, Math.atan(size * .5 / distance) * 360 / Math.PI]
}
