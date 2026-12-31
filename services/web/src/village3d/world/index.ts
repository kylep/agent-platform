import * as T from 'three'
import type { Ground, SceneModel } from '../types'
import { air } from './paint'
import { sky } from './stage'
import { landscape } from './land'
import { greenery, wilds } from './grove'
import { village, outskirts, sails } from './village'
import { abs, cos, ease, max, min, PI, reset, sin, Studio } from './studio'
import { sun as sunlight, milk, steel, evening, twilight } from './palette'
import { prizeTracker } from './prizes'
import { buildings } from './objects'
import { festival } from './festival'
import { life } from './life'
export { batch, paint } from './paint'
export { createStage } from './stage'

export interface World {
  root: T.Group
  sun: T.DirectionalLight
  ground: Ground
  update(dt: number, model: SceneModel): void
  setTimeOfDay(hour: number): void
  objectTop(id: string): T.Vector3 | null
  sourceAt(id: string): T.Vector3 | null
  dispose(): void
}
export function createWorld(terrain: string[]): World {
  reset()
  const root = new T.Group(), sun = new T.DirectionalLight(sunlight, 1), dome = sky()
  sun.castShadow = true
  sun.shadow.mapSize.set(2048, 2048)
  sun.shadow.normalBias = .023
  sun.shadow.bias = -.00022
  sun.shadow.radius = 3.25
  const fill = new T.HemisphereLight(milk, steel, 1.53)
  const bounce = new T.DirectionalLight(milk, 1.16)
  bounce.position.set(.4, .52, 1)
  const lantern = new T.PointLight(evening, 0, 7, 1.64)
  root.add(lantern, sun, sun.target, dome, fill, bounce)
  const scenery = new Studio(root)
  const g = landscape(root, scenery, terrain)
  greenery(scenery, g)
  const smoke = village(scenery, g)
  wilds(scenery, g)
  const millY = outskirts(scenery, g)
  scenery.reserve()
  const props = buildings(scenery, g)
  const prizes = prizeTracker(scenery,g)
  const motion = life(root, scenery, g, smoke)
  const cool = new T.Color(twilight), warm = new T.Color(evening)
  let hour = 10.7
  air.fete.value = 0
  function setTimeOfDay(h: number) { hour = h }
  function light(dt: number, model: SceneModel) {
    const f = air.fete.value = max(0, min(1, air.fete.value + dt * (model.act === 'finale' ? .136 : -.28)))
    const dusk = ease(0, .94, f)
    const h = abs(12 - hour)
    const natural = ease(7.76, 5.31, h)
    air.day.value = natural * (1 - dusk)
    air.night.value = ease(.21, .015, natural)
    air.gold.value = max(ease(2.21, 5.95, h) * ease(7.6, 6.08, h), sin(f * PI)) * (1 - dusk * .82)
    air.sunDir.value.set(.97 * sin((hour - 13.75) * PI / 12), .46 + .54 * max(0, cos(h * PI / 12)), -.64).normalize()
    const day = air.day.value
    sun.intensity = (.31 + 1.29 * day) * (1 - .79 * air.rain.value)
    fill.intensity = 1.01 + .52 * day
    bounce.intensity = 1.65 - .62 * day
    air.beacon.value.set(.5, 2.27, -1.6)
    for (let i = 0; i < model.objects.length; i++) {
      const obj = model.objects[i]
      if (obj.centrepiece && obj.ready) {
        air.beacon.value.set(obj.x, 2.24 + g.heightAt(obj.x, obj.z), obj.z)
        break
      }
    }
    lantern.position.copy(air.beacon.value)
    lantern.intensity = (1 - day) * (7.31 + .36 * sin(model.time * 4.189))
    sun.color.setHex(sunlight).lerp(cool, 1 - day)
    fill.color.setHex(milk).lerp(cool, 1 - day)
    bounce.color.setHex(milk).lerp(warm, 1 - day)
  }
  function update(dt: number, model: SceneModel) {
    air.clock.value = model.time
    air.rain.value = model.raining ? 1 : 0
    air.wet.value = model.wetness
    light(dt, model)
    g.setBridge(model.bridge)
    scenery.startMotion()
    for (let i = 0; i < model.actors.length; i++) {
      const a = model.actors[i]
      scenery.ao(a.x, g.heightAt(a.x, a.z) + .026, a.z, .81, .592)
    }
    festival(scenery)
    props.update(dt, model)
    prizes.update(model)
    motion.update(model)
    sails(scenery, millY, model.time)
  }
  root.userData.prepare = (camera: T.PerspectiveCamera, focus: T.Vector3) => {
    const radius = min(48, max(9, air.focalLength.value * .694))
    const shadow = sun.shadow.camera
    if (shadow.right !== radius) {
      shadow.left = shadow.bottom = -radius; shadow.top = shadow.right = radius
      shadow.near = .5; shadow.far = 139
      shadow.updateProjectionMatrix()
    }
    sun.target.position.copy(focus)
    sun.position.copy(focus).addScaledVector(air.sunDir.value, 67)
    prizes.prepare(root.parent)
    scenery.prepare(camera)
  }
  function dispose() {
    prizes.release(); scenery.dispose(); motion.dispose(); g.dispose()
    dome.geometry.dispose(); dome.material.dispose(); sun.shadow.dispose()
    delete root.userData.prepare
    root.removeFromParent(); root.clear()
  }
  return { root, sun, ground: g, update, setTimeOfDay, objectTop: props.objectTop, sourceAt: props.sourceAt, dispose }
}
