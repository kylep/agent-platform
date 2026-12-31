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
const model: SceneModel = { time: 0, actors: [], objects: [], loose: [], sources, paths: [], flags: [], cues: [], live: true, bridge: true, raining, wetness: raining ? 1 : 0 }
function add(kind: string, x: number, z: number, rotation = 0, growth: number | null = null, count = 3) {
  const o: ObjectView = { id: kind + model.objects.length, kind, x, z, rotation, ready: true, growth, cracked: false, broken: false, rackLoad: 3, colour: null, slots: Array.from({ length: count }, () => ({ filled: true, m: null })) }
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
const stats = { ready: false, calls: 0, triangles: 0, stage, world, model, view, draw }
export type Preview = typeof stats
Object.assign(window, { __scene: stats })
function view(name: string, hour = Number(params.get('tod') ?? 10.7), rain = raining) {
  const [x, y, z, tx, ty, tz, fov] = views[name] ?? views.hero
  world.setTimeOfDay(hour)
  model.raining = rain; model.wetness = rain ? 1 : 0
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
draw(Number(params.get('t') ?? 0))
if (!params.has('t')) {
  const start = performance.now()
  function frame(now: number) { draw((now - start) / 1000); requestAnimationFrame(frame) }
  requestAnimationFrame(frame)
}
