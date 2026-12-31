// Run via Node's native TypeScript support, with the web workspace's Vite server running.
import type { Preview } from './dev'
import type { Material } from '../types'
import type { InstancedMesh } from 'three'
import { readFileSync, writeFileSync } from 'node:fs'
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
  page.on('pageerror', e => { console.error(e.message); errors.push(e.message) })
  await page.goto((env.ORIGIN ?? 'http://127.0.0.1:5173') + '/src/village3d/world/dev.html?t=3&' + (env.PARAMS ?? ''))
  await page.waitForFunction(() => window.__scene?.ready, null, { timeout: 20000 })
  if (env.SHEET) {
    const png = await page.evaluate((ideas) => {
      const s = window.__scene
      const names = ideas ? ideas.split(',') : s.models
      const sheet = document.createElement('canvas')
      const ctx = sheet.getContext('2d')!
      const w = innerWidth, h = innerHeight, gap = Math.round(w * .018)
      sheet.width = (w + gap) * 5 + gap
      sheet.height = (h + gap) * Math.ceil(names.length / 5) + gap
      ctx.fillStyle = 'linen'
      ctx.fillRect(0, 0, sheet.width, sheet.height)
      for (const [j, d] of names.entries()) {
        s.exhibit(d)
        s.view(d === 'street' ? 'street' : 'catalogue')
        s.draw(3); s.draw(3.1)
        const o = s.model.objects[0]
        const x = (w + gap) * (j % 5) + gap, y = (h + gap) * Math.floor(j / 5) + gap
        ctx.save()
        ctx.beginPath(); ctx.roundRect(x, y, w, h, gap * 1.33); ctx.clip()
        ctx.drawImage(s.stage.renderer.domElement, x, y, w, h)
        ctx.restore()
        if (o && d !== 'street') {
          o.ready = false
          for (const slot of o.slots) slot.filled = false
          s.draw(3.2)
          function outlines() {
            let count = 0
            s.world.root.traverse(obj => {
              const m = obj as InstancedMesh
              if (m.visible && m.isInstancedMesh && !Array.isArray(m.material) && m.material.name === 'ghost') count += m.count
            })
            return count
          }
          let last = outlines()
          for (const slot of o.slots) {
            slot.filled = true; s.draw(3.24)
            const now = outlines()
            if (now >= last) throw Error('missing stage ' + d + ' ' + o.slots.indexOf(slot))
            last = now
          }
          if (last) throw Error('outlines after completion ' + d)
        }
      }
      return sheet.toDataURL()
    }, env.IDEAS ?? '')
    assert.deepEqual(errors, [])
    writeFileSync(env.OUT + '/' + env.SHEET + '.png', Buffer.from(png.split(',')[1], 'base64'))
    console.log('Sheet rendered and all construction stages passed')
  }
  if (env.TEST) console.log(await page.evaluate(() => {
    const s = window.__scene, m = s.model, w = s.world
    const assert = (ok: unknown, what: string) => { if (!ok) throw Error(what) }
    assert(w.sourceAt(m.sources[0].id) && !w.sourceAt('missing'), 'sources')
    assert(w.objectTop(m.objects[0].id) && !w.objectTop('missing'), 'objects')
    const bed = m.objects[0]
    for (const p of m.objects) { p.ready = false; p.slots[1].filled = false }
    s.view('garden')
    s.draw(3.15)
    function countStyle(style = 'ghost') {
      let count = 0
      w.root.traverse(object => {
        const mesh = object as InstancedMesh
        if (mesh.isInstancedMesh && mesh.visible && !Array.isArray(mesh.material) && mesh.material.name === style) count += mesh.count
      })
      return count
    }
    assert(countStyle() > 0, 'unfilled slots have outlines')
    assert(w.ground.heightAt(-1.5, -13.5) > .1, 'bridge')
    m.bridge = false
    s.draw(3.2)
    assert(w.ground.heightAt(-1.5, -13.5) < 0, 'water')
    m.objects.splice(1)
    m.sources.forEach(p => p.fullness = 0)
    m.loose = (['seeds', 'stone', 'wood', 'reeds', 'clay', 'rope'] as Material[]).map((m, i) => ({ m, special: i === 5, design: null, id: 'l' + i, x: -11 + .5 * i, z: 11.4 }))
    m.paths = [{ x: -9, z: 8 }]
    for (const kind of ['garden_bed', 'ornament', 'handcart', 'shelter', 'bench', 'chest', 'gate', 'drying_rack', 'footbridge', 'unknown']) {
      bed.kind = kind
      bed.slots = Array.from({ length: 12 }, (_, i) => ({ m: m.loose[i % 6].m, filled: i % 2 === 0 }))
      bed.ready = false; bed.cracked = false; bed.broken = false
      s.draw(m.time + .1)
      assert(countStyle() > 0, 'missing outline ' + kind)
      bed.slots.forEach(p => p.filled = true)
      s.draw(m.time + .1); s.draw(m.time + .18)
      assert(!countStyle(), 'leftover outline ' + kind)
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
    bed.x = 0; bed.z = 0; bed.kind = 'ornament'
    bed.centrepiece = true; bed.ready = false
    m.loose.length = 0
    s.view('beacon')
    bed.slots.forEach(slot => slot.filled = false)
    s.draw(m.time + .1)
    let before = countStyle()
    for (const slot of bed.slots) {
      slot.filled = true
      s.draw(m.time + .1)
      const after = countStyle()
      assert(after < before, 'each tower slot contributes geometry')
      before = after
    }
    assert(!before, 'tower complete')
    bed.ready = bed.lit = bed.special = true
    m.act = 'finale'
    const day = w.sun.intensity
    const bulbs = countStyle('glow')
    for (let i = 0; i < 4; i++) w.update(1, m)
    s.draw(m.time + .1)
    const halfway = countStyle('glow')
    assert(halfway > bulbs && w.sun.intensity < day, 'first lamps at dusk')
    for (let i = 0; i < 4; i++) w.update(1, m)
    s.draw(m.time + .1)
    assert(countStyle('glow') > halfway, 'late lamps')
    m.act = 'opening'
    w.update(4, m)
    assert(w.sun.intensity === day, 'daylight returns')
    bed.centrepiece = false
    for (const theme of ['tiny', 'flag'] as const) {
      bed.theme = theme
      bed.ready = false
      bed.slots[0].filled = false
      s.draw(m.time + .12)
      assert(countStyle() > 0, theme + ' partial')
      bed.ready = bed.slots[0].filled = true
      s.draw(m.time + .12)
      assert(!countStyle(), theme + ' complete')
    }
    m.objects.length = 0; m.sources.length = 0
    s.draw(m.time + .5)
    assert(!w.objectTop(bed.id) && !w.sourceAt('tree1'), 'removals')
    w.dispose()
    assert(!w.root.parent && !w.root.children.length, 'world resources')
    s.stage.dispose()
    return 'tower, festival lights, themes, assembly, attachment, loose materials, wear, repairs, bridge and depletion OK'
  }))
  if (env.TEST) await page.reload()
  await page.waitForFunction(() => window.__scene?.ready)
  if (env.FIXTURE) console.log(await page.evaluate(async state => {
    const path = '/src/village3d/sim/index.ts'
    const { createSim } = await import(path)
    const s = window.__scene, sim = createSim(state.terrain)
    sim.loadState(state)
    Object.assign(s.model, sim.sample(0))
    return s.model.objects.map(o => [o.id, o.x, o.z, o.design])
  }, JSON.parse(readFileSync(env.FIXTURE, 'utf8'))))
  if (env.CAST) await page.evaluate(async side => {
    const path = '/src/village3d/characters/index.ts'
    const { createCharacter, loadCharacters } = await import(path)
    await loadCharacters()
    const s = window.__scene
    for (const [id, x, z, yaw] of [['kai', 1.24, 1.6, -.43], ['pai', -1.58, 1.24, .425], ['olu', -.203, 1.485, .316]] as const) {
      if (side === 'sun' && id !== 'kai') continue
      const actor = createCharacter(id, { glyphs: false })
      actor.root.scale.multiplyScalar(.8)
      actor.root.position.set(x, s.world.ground.heightAt(x, z), z)
      actor.root.rotation.y = side === 'sun' ? -2.64 : yaw
      s.stage.scene.add(actor.root)
      s.model.actors.push({
        id, kind: 'character', x, z, heading: yaw, speed: 0, motion: 'idle', emotion: 'happy',
        carry: null, want: null, lookAt: null, asleep: false
      })
      actor.setMotion('idle')
      actor.setEmotion('happy')
      actor.update(.05)
    }
  }, env.CAST)
  if (env.HAND) await page.evaluate(async d => {
    const path = '/src/village3d/characters/index.ts'
    const { createCharacter, loadCharacters } = await import(path)
    await loadCharacters()
    const s = window.__scene
    s.exhibit(d)
    s.draw(2.8)
    s.model.loose.length = 0
    const x = 1.24, z = 1.6
    const actor = createCharacter('kai', { glyphs: false })
    actor.root.scale.multiplyScalar(.8)
    actor.root.position.set(x, s.world.ground.heightAt(x, z), z)
    actor.root.rotation.y = .15
    actor.setCarry('stone')
    actor.setEmotion('happy')
    actor.setMotion('idle')
    for (let i = 0; i < 18; i++)actor.update(.03)
    s.stage.scene.add(actor.root)
    s.model.actors.push({ id: 'kai', kind: 'character', x, z, heading: .15, speed: 0, motion: 'idle', emotion: 'happy', carry: 'stone', want: null, lookAt: null, asleep: false })
    s.model.cues.push({ actor: 'kai', at: 3, type: 'prize', x, z, interest: 1 })
    s.draw(3)
    s.model.cues.length = 0
    s.draw(3.03)
    const item = actor.root.getObjectByName('item_stone')
    if (!item || item.visible) throw Error('prize did not replace carried stone')
    s.model.actors[0].carry = null
    s.draw(3.05)
    if (!item.visible) throw Error('carried material was not restored')
    s.exhibit(d)
    s.draw(3.055)
    s.model.loose.length = 0
    s.model.actors[0].carry = 'stone'
    s.model.cues.push({ actor: 'kai', at: 3.06, type: 'prize', x, z, interest: 1 })
    s.draw(3.06)
    s.model.cues.length = 0
    s.draw(3.08)
    if (item.visible) throw Error('second pickup failed')
  }, env.HAND)
  const cameras = argv.length > 2 ? argv.slice(2) : ['hero', 'garden', 'square', 'pond', 'workshop', 'woods', 'aerial']
  for (const key of env.SHEET ? [] : cameras) {
    const stats = await page.evaluate(key => {
      const [cam, hour, rain] = key.split('-')
      const s = window.__scene
      s.view(cam, hour ? Number(hour) : undefined, rain === 'rain')
      s.draw(3.09)
      s.draw(3.1)
      const gl = s.stage.renderer.getContext()
      const ext = gl.getExtension('WEBGL_debug_renderer_info')
      return { calls: s.calls, triangles: s.triangles, device: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : null }
    }, key)
    console.log(key, stats)
    if (env.PROFILE) console.log(await page.evaluate(() => {
      const s = window.__scene
      s.draw(3.12)
      const totals: Record<string, number> = {}
      s.world.root.traverse(obj => {
        const m = obj as InstancedMesh
        if (!m.isInstancedMesh || !m.visible) return
        const label = m.geometry.type + '/' + (Array.isArray(m.material) ? '' : m.material.name)
        const tris = m.count * (m.geometry.index?.count ?? m.geometry.attributes.position.count) / 3
        totals[label] = (totals[label] || 0) + tris * (m.castShadow ? 2 : 1)
      })
      return Object.entries(totals).sort((a, b) => b[1] - a[1]).slice(0, 12)
    }))
    assert(stats.calls > 0 && stats.calls < 200)
    if (env.OUT) await page.screenshot({ path: env.OUT + '/' + key + '.png' })
    if (env.BENCH) console.log(await page.evaluate(async () => {
      const s = window.__scene, frames: number[] = []
      let total = 0
      for (let i = 0; i < 125; i++) {
        const t = await new Promise<number>(requestAnimationFrame)
        if (i >= 15) frames.push(t)
        s.stage.camera.position.x += .003
        const start = performance.now()
        s.draw(4 + i / 60)
        if (i >= 15) total += performance.now() - start
      }
      return { frameCPUms: (total / frames.length).toFixed(2), fps: Math.round(109000 / (frames.at(-1)! - frames[0])) }
    }))

  }
  assert.deepEqual(errors, [])
} finally { await browser.close() }
