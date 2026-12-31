import * as THREE from 'three'
import { plainMaterial } from './materials'
import { ease } from './motions'
import { GLYPH } from './palette'

export type GlyphKind = 'heart' | 'note' | 'bang' | 'query' | 'huff' | 'zed' | 'tear'

function extrude(draw: (s: THREE.Shape) => void, extra: THREE.BufferGeometry[] = []) {
  const s = new THREE.Shape(); draw(s)
  const g = new THREE.ExtrudeGeometry(s, { depth: 0.05, bevelSize: 0.022, bevelThickness: 0.03, bevelSegments: 3, curveSegments: 14 }); g.translate(0, 0, -0.025)
  return [g as THREE.BufferGeometry, ...extra]
}
const tube = (pts: [number, number][], r: number) => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map(([x, y]) => new THREE.Vector3(x, y, 0))), 24, r, 10)
const dot = (x: number, y: number, r: number, sy = 1) => new THREE.SphereGeometry(r, 16, 12).scale(1, sy, 0.8).translate(x, y, 0)
const poly = (p: [number, number][]) => extrude((s) => { p.forEach(([x, y], i) => (i ? s.lineTo(x, y) : s.moveTo(x, y))); s.closePath() })

const SHAPES: Record<GlyphKind, () => THREE.BufferGeometry[]> = {
  heart: () => extrude((s) => { s.moveTo(0, -0.17); s.bezierCurveTo(-0.08, -0.09, -0.2, 0, -0.18, 0.1); s.bezierCurveTo(-0.16, 0.2, -0.03, 0.2, 0, 0.1); s.bezierCurveTo(0.03, 0.2, 0.16, 0.2, 0.18, 0.1); s.bezierCurveTo(0.2, 0, 0.08, -0.09, 0, -0.17) }),
  note: () => [dot(-0.07, -0.13, 0.085, 0.8), new THREE.CylinderGeometry(0.024, 0.024, 0.34, 10).translate(-0.005, 0.03, 0), tube([[-0.005, 0.19], [0.06, 0.12], [0.12, 0.08], [0.11, -0.02]], 0.03), dot(0.11, -0.02, 0.03), dot(-0.005, 0.2, 0.03)],
  bang: () => [new THREE.CylinderGeometry(0.085, 0.045, 0.27, 18).translate(0, 0.1, 0), dot(0, 0.235, 0.086, 0.7), dot(0, -0.035, 0.046), dot(0, -0.17, 0.066)],
  query: () => [tube([[-0.12, 0.1], [-0.09, 0.2], [0.02, 0.23], [0.11, 0.15], [0.07, 0.04], [0, -0.01], [0, -0.07]], 0.043), dot(-0.12, 0.1, 0.043), dot(0, -0.07, 0.043), dot(0, -0.19, 0.055)],
  huff: () => [dot(0, 0, 0.1), dot(0.1, 0.03, 0.075), dot(-0.09, 0.02, 0.07), dot(0.03, 0.09, 0.08)],
  zed: () => poly([[-0.11, 0.13], [0.11, 0.13], [0.11, 0.075], [-0.03, -0.075], [0.11, -0.075], [0.11, -0.13], [-0.11, -0.13], [-0.11, -0.075], [0.03, 0.075], [-0.11, 0.075]]),
  tear: () => [new THREE.LatheGeometry([[0, -0.09], [0.055, -0.07], [0.075, -0.025], [0.055, 0.03], [0.02, 0.09], [0, 0.13]].map(([x, y]) => new THREE.Vector2(x, y)), 16)],
}
const cache = new Map<GlyphKind, THREE.BufferGeometry[]>()
const life: Record<GlyphKind, [life: number, gap: number]> = { heart: [1.9, 0.55], note: [1.8, 0.75], bang: [1.5, 9], query: [2.4, 3.6], huff: [0.9, 1.5], zed: [3.2, 1.25], tear: [1.2, 1.4] }

/** Little symbols that pop out above a head: readable from across the village without a word. */
export class Glyphs {
  root = new THREE.Group()
  kind: GlyphKind | null = null
  private live: { o: THREE.Group; kind: GlyphKind; t: number; x: number; spin: number; from: THREE.Vector3 | null }[] = []
  private n = 0

  /** Returns seconds until the next one. */
  spawn(kind: GlyphKind, rand: () => number): number {
    let geo = cache.get(kind)
    if (!geo) cache.set(kind, (geo = SHAPES[kind]()))
    const o = new THREE.Group()
    for (const g of geo) { const m = new THREE.Mesh(g, plainMaterial(kind === 'huff' ? 'chalk' : 'tomato', GLYPH[kind])); m.castShadow = kind !== 'tear'; o.add(m) }
    this.root.add(o)
    const side = this.n++ % 2 ? 1 : -1
    this.live.push({ o, kind, t: 0, x: kind === 'zed' ? 0.3 : side * (0.25 + rand() * 0.3), spin: rand() * 6, from: null })
    return life[kind][1]
  }
  /** `tall` is how far `head` sits above an earless crown; tears and huffs start lower. */
  update(dt: number, head: THREE.Vector3, tall: number) {
    for (const g of [...this.live]) {
      g.t += dt; g.from ??= head.clone()
      const L = life[g.kind][0], u = g.t / L, { o } = g
      if (u >= 1) { this.live.splice(this.live.indexOf(g), 1); o.removeFromParent(); continue }
      const pop = ease(0, 0.12, u) * (1 + 0.5 * Math.sin(Math.min(1, u / 0.22) * Math.PI)) * (1 - ease(0.75, 1, u)), base = g.from
      o.scale.setScalar(Math.max(0.001, pop) * 1.25)
      if (g.kind === 'bang' || g.kind === 'query') { o.position.set(head.x + (g.kind === 'query' ? 0.35 : 0), head.y + 0.95 + 0.04 * Math.sin(g.t * 6), head.z); o.rotation.z = 0.16 * Math.sin(g.t * 7) * (1 - u); }
      else if (g.kind === 'huff') { const s = Math.sign(g.x); o.position.set(head.x + s * (0.72 + 0.4 * ease(0, 1, u)), head.y - tall + 0.2 + 0.25 * u, head.z); o.scale.multiplyScalar(0.8 + 0.7 * u) }
      else if (g.kind === 'tear') { const s = Math.sign(g.x); o.position.set(head.x + s * (0.42 + 0.25 * u), head.y - tall - 0.02 + 0.25 * u - 1.3 * u * u, head.z + 0.55); o.scale.multiplyScalar(0.95) }
      else if (g.kind === 'zed') { o.position.set(base.x + 0.45 + 0.35 * u + 0.08 * Math.sin(g.t * 2.4), base.y - tall + 0.8 + 1.6 * u, base.z + 0.1); o.scale.multiplyScalar(0.7 + 0.75 * u); o.rotation.z = 0.2 * Math.sin(g.t * 2) }
      else { o.position.set(base.x + g.x + 0.12 * Math.sin(g.t * 3 + g.spin), base.y + 0.72 + 0.95 * u, base.z); o.rotation.set(0, 0.5 * Math.sin(g.t * 2.6 + g.spin), 0.22 * Math.sin(g.t * 3.3 + g.spin)) }
    }
  }
  dispose() { this.live.length = 0; this.root.clear(); this.root.removeFromParent() }
}
