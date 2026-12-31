import type { ObjectView } from '../types'
import { flag, type Assembly } from './builds'
import { landmark } from './square'
import { town } from './town'
import { workshop } from './workshop'
import { lookout } from './lookout'
import { hint, ideas, invention } from './inventions'

export const landmarks: Record<string, number> = { lantern_tower: 4.39, long_supper_table: 3.14, wishing_well: 3.81, music_stand: 4.36, star_pole: 4.9 }
export const tools: Record<string, number> = { job_board: 1.918, workbench: 1.2, wish_box: 1.118, tool_rack: 1.534, mending_stool: 1.15, workshop_lantern: 2.379, paint_shed: 2.349, parcel_shelf: 1.54, thank_you_wall: 1.96, sharpening_wheel: 1.44 }
export const others: Record<string, number> = { lookout_post: 3.207, rain_gauge: 2.312, star_chart_table: 1.588, wind_sock: 2.681, sundial: 2.103, sample_shelf: 1.698, little_signpost: 1.603, picnic_seat: 1.389, reading_nook: 2.413 }
export function design(o: ObjectView) {
  if (o.design) return o.design
  if (o.theme === 'flag') return 'flag'
  if (o.centrepiece) return 'lantern_tower'
  if (o.theme === 'tiny') {
    if (o.words?.includes('mill')) return 'tiny_mill'
    if (o.words?.includes('well')) return 'tiny_well'
    if (o.words?.includes('bakery')) return 'tiny_bakery'
    if (o.words?.includes('boat')) return 'tiny_boathouse'
    return 'tiny'
  }
  if (o.kind === 'footbridge') return ''
  return o.words?.length ? hint(o.words) : ''
}
export function heightOf(d: string, seed: number) {
  if (d.startsWith('tiny')) return 1.15
  if (d === 'flag') return 2.46 + seed % 5 * .1
  return landmarks[d] ?? tools[d] ?? others[d] ?? ideas[d]
}
export function drawDesign(a: Assembly, o: ObjectView, d: string, accent: number, seed: number, time: number) {
  if (landmarks[d]) landmark(a, d, accent, time)
  else if (d.startsWith('tiny')) town(a, o, time, d)
  else if (d === 'flag') flag(a, accent, seed, time)
  else if (tools[d]) workshop(a, d, accent, time)
  else if (others[d]) lookout(a, d, accent, time)
  else if (ideas[d]) invention(a, d, accent, time)
  else return false
  return true
}
