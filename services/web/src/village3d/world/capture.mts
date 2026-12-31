// Run via Node's native TypeScript support, with the web workspace's Vite server running.
import type { Preview } from './dev'
import type { Material } from '../types'
import type { InstancedMesh } from 'three'
import { env, argv } from 'node:process'
import { chromium } from 'playwright'
import { strict as assert } from 'node:assert'

declare global { interface Window { __scene: Preview } }
const browser = await chromium.launch({ channel: 'chromium', args: ['--enable-gpu', '--use-angle=metal'] })
try {
  const width = Number(env.W || 1728)
  const page = await browser.newPage({ viewport: { width, height: Math.round(width / 1.6) } })
  const errors: string[] = []
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()) })
  page.on('pageerror', e => errors.push(e.message))
  await page.goto((env.ORIGIN ?? 'http://127.0.0.1:5173') + '/src/village3d/world/dev.html?t=3')
  await page.waitForFunction(() => window.__scene?.ready, null, { timeout: 20000 })
  if (env.TEST) console.log(await page.evaluate(() => {
    const s = window.__scene, m = s.model, w = s.world
    const assert = (ok: unknown, what: string) => { if (!ok) throw Error(what) }
    assert(w.sourceAt(m.sources[0].id) && !w.sourceAt('missing'), 'sources')
    assert(w.objectTop(m.objects[0].id) && !w.objectTop('missing'), 'objects')
    const bed = m.objects[0]
    for (const p of m.objects) { p.ready = false; p.slots[1].filled = false }
    s.view('garden')
    s.draw(3.15)
    function ghostCount() {
      let count = 0
      w.root.traverse(object => {
        const mesh = object as InstancedMesh
        if (mesh.isInstancedMesh && mesh.visible && !Array.isArray(mesh.material) && mesh.material.name === 'ghost') count += mesh.count
      })
      return count
    }
    assert(ghostCount() > 0, 'unfilled slots have outlines')
    assert(w.ground.heightAt(-1.5, -13.5) > .1, 'bridge')
    m.bridge = false
    s.draw(3.2)
    assert(w.ground.heightAt(-1.5, -13.5) < 0, 'water')
    m.objects.splice(1)
    m.sources.forEach(p => p.fullness = 0)
    m.loose = (['seeds', 'stone', 'wood', 'reeds', 'clay', 'rope'] as Material[]).map((m, i) => ({ m, id: 'l' + i, x: -11 + .5 * i, z: 11.4 }))
    m.paths = [{ x: -9, z: 8 }]
    for (const kind of ['garden_bed', 'ornament', 'handcart', 'shelter', 'bench', 'chest', 'gate', 'drying_rack', 'footbridge', 'unknown']) {
      bed.kind = kind
      bed.slots = Array.from({ length: 12 }, (_, i) => ({ m: m.loose[i % 6].m, filled: i % 2 === 0 }))
      bed.ready = false; bed.cracked = false; bed.broken = false
      s.draw(m.time + .1)
      assert(ghostCount() > 0, 'missing outline ' + kind)
      bed.slots.forEach(p => p.filled = true)
      s.draw(m.time + .1); s.draw(m.time + .18)
      assert(!ghostCount(), 'leftover outline ' + kind)
      bed.ready = true; bed.colour = 'grey'
      s.draw(m.time + .4)
      bed.cracked = true
      s.draw(m.time + .1)
      bed.broken = true
      s.draw(m.time + .1)
      bed.cracked = bed.broken = false
      s.draw(m.time + .5)
      w.root.traverse(object => {
        const o = object as InstancedMesh
        if (o.isInstancedMesh && o.visible) for (let i = 0; i < o.count * 16; i++)
          assert(Number.isFinite(o.instanceMatrix.array[i]), 'bad matrix ' + kind)
      })
    }
    m.objects.length = 0; m.sources.length = 0
    s.draw(m.time + .5)
    assert(!w.objectTop(bed.id) && !w.sourceAt('tree1'), 'removals')
    w.dispose()
    assert(!w.root.parent && !w.root.children.length, 'world resources')
    s.stage.dispose()
    return 'assembly, attachment, loose materials, wear, repairs, bridge and depletion OK'
  }))
  if (env.TEST) await page.reload()
  await page.waitForFunction(() => window.__scene?.ready)
  const cameras = argv.length > 2 ? argv.slice(2) : ['hero', 'garden', 'square', 'pond', 'workshop', 'woods', 'aerial']
  for (const key of cameras) {
    const stats = await page.evaluate(key => {
      const [cam, hour, rain] = key.split('-')
      const s = window.__scene
      s.view(cam, hour ? Number(hour) : undefined, rain === 'rain')
      s.draw(3.1)
      const gl = s.stage.renderer.getContext()
      const ext = gl.getExtension('WEBGL_debug_renderer_info')
      return { calls: s.calls, triangles: s.triangles, device: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : null }
    }, key)
    console.log(key, stats)
    assert(stats.calls > 0 && stats.calls < 200)
    if (env.OUT) await page.screenshot({ path: env.OUT + '/' + key + '.png' })
    if (env.BENCH) console.log(await page.evaluate(async () => {
      const s = window.__scene, frames: number[] = []
      for (let i = 0; i < 125; i++) {
        const t = await new Promise<number>(requestAnimationFrame)
        if (i >= 15) frames.push(t)
        s.stage.camera.position.x += .003
        s.draw(4 + i / 60)
      }
      return { fps: Math.round(109000 / (frames.at(-1)! - frames[0])) }
    }))

  }
  assert.deepEqual(errors, [])
} finally { await browser.close() }
