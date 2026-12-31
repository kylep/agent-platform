import * as T from 'three'
import type { Ground, SceneModel } from '../types'
import { air } from './paint'
import { sky } from './stage'
import { landscape } from './land'
import { greenery, wilds } from './grove'
import { village, outskirts, sails } from './village'
import { abs, cos, ease, max, min, PI, reset, sin, Studio } from './studio'
import { sun as sunlight, milk, steel } from './palette'
import { buildings } from './objects'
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
  const fill = new T.HemisphereLight(milk, steel, 2.18)
  const bounce = new T.DirectionalLight(milk, 1.16)
  bounce.position.set(.4, .52, 1)
  root.add(sun, sun.target, dome, fill, bounce)
  const scenery = new Studio(root)
  const g = landscape(root, scenery, terrain)
  greenery(scenery, g)
  const smoke = village(scenery, g)
  wilds(scenery, g)
  const millY = outskirts(scenery, g)
  scenery.reserve()
  const props = buildings(scenery, g)
  const motion = life(root, scenery, g, smoke)
  function setTimeOfDay(hour: number) {
    const h = abs(12 - hour)
    air.day.value = ease(7.76, 5.31, h)
    air.gold.value = ease(2.21, 5.95, h) * ease(7.6, 6.08, h)
    air.sunDir.value.set(.97 * sin((hour - 13.75) * PI / 12), .46 + .54 * max(0, cos(h * PI / 12)), -.64).normalize()
  }
  setTimeOfDay(10.7)
  function update(dt: number, model: SceneModel) {
    air.clock.value = model.time
    air.rain.value = model.raining ? 1 : 0
    air.wet.value = model.wetness
    sun.intensity = (.19 + 2.28 * air.day.value) * (1 - .79 * air.rain.value)
    fill.intensity = .53 + 1.55 * air.day.value
    g.setBridge(model.bridge)
    bounce.intensity = .4 + .76 * air.day.value
    scenery.startMotion()
    for (let i = 0; i < model.actors.length; i++) {
      const a = model.actors[i]
      scenery.ao(a.x, g.heightAt(a.x, a.z) + .026, a.z, .81, .592)
    }
    props.update(dt, model)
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
    scenery.prepare(camera)
  }
  function dispose() {
    scenery.dispose(); motion.dispose(); g.dispose()
    dome.geometry.dispose(); dome.material.dispose(); sun.shadow.dispose()
    delete root.userData.prepare
    root.removeFromParent(); root.clear()
  }
  return { root, sun, ground: g, update, setTimeOfDay, objectTop: props.objectTop, sourceAt: props.sourceAt, dispose }
}
