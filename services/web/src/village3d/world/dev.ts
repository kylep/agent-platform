import { models, populate } from './catalogue'
import { Vector3 } from 'three'
import { createStage, createWorld } from './index'
import type { SceneModel, ObjectView } from '../types'
import { terrain, sources } from './fixture'
const params = new URLSearchParams(location.search)
const stage = createStage(document.querySelector('canvas')!)
const world = createWorld(terrain)
stage.scene.add(world.root)
const focus = new Vector3()
const views: Record<string, number[]> = {
  town: [-6.04, 4.02, 12.014, -7.51, .302, .24, 27],
  street: [-6.01, 3.456, 11.18, -7.44, .432, .09, 25],
  roofs: [-4.81, 11.46, 10.11, -7.537, .16, -.413, 37],
  bakery: [-5.16, 1.746, .08, -6.669, .511, -5.37, 16],
  green: [-7.64, 1.58, 6.93, -7.617, .404, -.066, 24],
  lane: [-8.264, 1.47, 8.84, -6.94, .49, 1.73, 22],
  terrace: [-6.435, 2.621, 3.316, -7.64, .444, -2.981, 26],
  parade: [-5.461, 2.118, 9.436, -7.38, .462, 1.15, 28],
  quay: [-7.911, 1.24, 9.08, -6.856, .548, 4.03, 18],
  carry: [2.18, 1.22, 7.33, 1.24, .966, 1.67, 24],
  banquet: [3.07, 3.468, 8.01, 0, 1.39, 0, 26],
  concert: [2.432, 2.053, 9.456, 0, 2.12, 0, 30],
  orrery: [3.421, 2.402, 10.98, 0, 2.354, 0, 30],
  wishes: [3.266, 2.12, 8.772, 0, 1.732, 0, 29],
  beacon: [3.21, 2.55, 9.26, .14, 1.91, -.14, 30],
  friends: [1.17, 1.37, 6.56, -.147, .964, 1.39, 30],
  portrait: [1.48, 1.49, 5.91, 1.24, .92, 1.6, 28],
  toys: [-6.97, 1.09, 2.81, -8.25, .532, -.78, 27],
  peg: [-1.13, 1.95, 4.02, 0, .56, 0, 31],
  canopy: [-17.4, 3.24, -.84, -20.89, 3.69, -6, 31],
  festival: [-2.11, 2.58, 9.9, 0, 1.89, .324, 32],
  flag: [3.15, 1.28, 4.92, 3.45, 1.42, .026, 34],
  live: [3.3, 4.32, 9.6, .41, 1.13, .086, 40],
  boat: [17.03, 1.28, -.19, 19.34, .354, -4.11, 28],
  lanes: [-6.28, 1.49, 3.94, -7.66, .437, -.45, 29],
  sunlit: [-.521, 1.46, -2.944, 1.24, .917, 1.6, 27],
  balloon: [4, 6, -4, 7.4, 8.43, -20, 36],
  hero: [-5.1, 10.41, 18.56, 1.64, 1.4, -1.41, 33],
  square: [1.64, 3.87, 8.89, .37, 1.27, -1.69, 31],
  garden: [-8.14, 2.37, 17.39, -9.5, .824, 10.53, 30],
  pond: [13.64, 3.18, 4.23, 13.16, .77, -4.73, 36],
  woods: [-19.32, 2.08, 1.56, -20.86, 1.21, -5.79, 32],
  workshop: [4.38, 3.64, 15.91, 6.5, 1.81, 5.41, 35],
  stream: [2.31, 2.21, -8.79, -1.63, .46, -13.41, 34],
  hill: [19.05, 8.31, 26.69, 27.64, 7.71, 12.9, 40],
  aerial: [4, 50, 40, 1.7, 0, 0, 44]
}
const raining = params.get('rain') === '1'
const model: SceneModel = { act: null, time: 0, actors: [], objects: [], loose: [], sources, paths: [], flags: [], cues: [], live: true, bridge: true, raining, wetness: raining ? 1 : 0 }
function add(kind: string, x: number, z: number, rotation = 0, growth: number | null = null, count = 3) {
  const o: ObjectView = { theme: null, centrepiece: false, special: false, lit: false, design: null, words: [], id: kind + model.objects.length, kind, x, z, rotation, ready: true, growth, cracked: false, broken: false, rackLoad: 3, colour: null, slots: Array.from({ length: count }, () => ({ filled: true, m: null })) }
  model.objects.push(o)
  return o
}
add('garden_bed', -9.5, 10.5, -.07, 1)
add('garden_bed', -10.87, 8.96, .09, .18)
add('garden_bed', -8.54, 8.89, -.11, .69)
add('bench', -2.42, .67, 1.07)
add('bench', 3.43, .95, -1.05)
add('shelter', -2.61, -1.76, .54)
add('drying_rack', 3.43, -1.78, -.64)
add('handcart', 4.74, 7.87, .36)
add('chest', 8.07, 7.67, -.34)
add('footbridge', -1.5, -13.5, 0, null, 4)
const mode = params.get('mode')
if (mode === 'party' || mode === 'site') {
  const tower = add('ornament', 0, 0, 0, null, 12)
  tower.centrepiece = true
  tower.design = params.get('centre') ?? 'lantern_tower'
  if (mode === 'site') {
    tower.ready = false
    tower.slots.forEach((p, i) => p.filled = i < Number(params.get('built') ?? 1))
  }
  model.objects[4].z = -1.06
  add('ornament', 3.18, .1, .1, null, 4).theme = 'flag'
  for (const [i, name] of ['house', 'mill', 'well', 'market_stall'].entries()) {
    const toy = add(i ? 'ornament' : 'shelter', -9.12 + i * 1.13, i % 2 ? -.64 : -.34, .31 - .23 * i, null, i ? 6 : 3)
    toy.design = 'tiny_' + name
    toy.theme = 'tiny'
  }
  model.loose.push({ id: 'rare', m: 'stone', design: 'fallen_star', special: true, x: 2.21, z: 1.09 })
}
if (mode === 'stress') {
  model.objects.length = 0
  for (let i = 0; i < 120; i++) {
    const kind = ['garden_bed', 'bench', 'ornament', 'shelter', 'gate', 'chest', 'handcart', 'drying_rack'][i % 8]
    const o = add(kind, (i % 15 - 7) * 2.15, (Math.floor(i / 15) - 4) * 2.14, Math.sin(i), 1, 6)
    o.lit = i % 3 === 0
    if (kind === 'ornament') o.theme = i % 3 ? 'tiny' : 'flag'
  }
}
function exhibit(d: string) { populate(model, d, views) }
if (mode === 'town' || mode === 'crowd') exhibit(mode)
const stats = { exhibit, models, ready: false, calls: 0, triangles: 0, stage, world, model, view, draw }
export type Preview = typeof stats
Object.assign(window, { __scene: stats })
function view(name: string, hour = Number(params.get('tod') ?? 10.7), rain = raining) {
  const [x, y, z, tx, ty, tz, fov] = views[name] ?? views.hero
  world.setTimeOfDay(hour)
  model.raining = rain; model.wetness = rain || params.has('after') ? 1 : 0
  focus.set(tx, ty, tz)
  stage.camera.position.set(x, y, z)
  stage.camera.lookAt(focus)
  stage.camera.fov = fov
  stage.camera.updateProjectionMatrix()
}
function draw(t: number) {
  const dt = Math.min(.1, Math.max(0, t - model.time))
  model.time = t
  world.update(dt, model)
  stage.render(focus, dt)
  stats.calls = stage.renderer.info.render.calls
  stats.triangles = stage.renderer.info.render.triangles
  stats.ready = true
}
view(params.get('cam') ?? 'hero')
if (params.has('finale')) {
  model.act = 'finale'
  model.objects.forEach(o => o.lit = o.ready)
  world.update(Number(params.get('finale')), model)
}
draw(Number(params.get('t') ?? 0))
if (!params.has('t')) {
  const start = performance.now()
  function frame(now: number) { draw((now - start) / 1000); requestAnimationFrame(frame) }
  requestAnimationFrame(frame)
}
