import * as T from 'three'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import { air, paint } from './paint'
import * as c from './palette'

export const { PI, sin, cos, sqrt, abs, min, max } = Math, tau = 2 * PI
export function ease(a: number, b: number, t: number) {
  const x = max(0, min(1, (t - a) / (b - a)))
  return x * x * (3 - 2 * x)
}
let seed = 1
export function reset(n = 78352) { seed = n }
export function rand(a = 0, b = 1) {
  seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
  return a + (b - a) * seed / 4294967296
}
export const pick = (a: number[]) => a[Math.floor(rand(0, a.length))]

function tuft() {
  const geo = new T.BufferGeometry(), pos: number[] = [], indices: number[] = []
  for (let i = 0; i < 4; i++) {
    const a = i * 2.4, x = sin(a), z = cos(a), y = .88 + .28 * sin(8 * i), u = i * 5
    pos.push(-z * .18, 0, x * .18, z * .18, 0, -x * .18, x * .24 - z * .112, y * .6, z * .24 + x * .112,
      x * .24 + z * .112, y * .6, z * .24 - x * .112, x * .6, y, z * .6)
    indices.push(u, u + 1, u + 2, u + 2, u + 1, u + 3, u + 2, u + 3, u + 4)
  }
  geo.setAttribute('position', new T.Float32BufferAttribute(pos, 3))
  geo.setIndex(indices); geo.computeVertexNormals()
  return geo
}
function relief() {
  const g = new T.BoxGeometry(1, 1, 1, 2, 2, 2), p = g.attributes.position, n = g.attributes.normal
  const v = new T.Vector3()
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i).normalize()
    n.setXYZ(i, v.x, v.y, v.z)
    const k = (abs(p.getX(i)) + abs(p.getY(i)) + abs(p.getZ(i)) > .51 ? .9 : 1)
    p.setXYZ(i, k * p.getX(i), k * p.getY(i), k * p.getZ(i))
  }
  return g
}
function starShape() {
  const outline = new T.Shape()
  for (let j = 0; j < 10; j++) {
    const a = j * PI / 5, r = j % 2 ? .49 : .86
    if (j) outline.lineTo(sin(a) * r, cos(a) * r)
    else outline.moveTo(0, r)
  }
  outline.closePath()
  return new T.ExtrudeGeometry(outline, { depth: .22, bevelSize: .085, bevelThickness: .13, bevelSegments: 2 }).center()
}
function crown() {
  const g = new T.SphereGeometry(1, 24, 16), p = g.attributes.position
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i)
    const r = 1 + .043 * sin(7 * x + 2 * y) * cos(8 * z + y) + .039 * sin(8 * y - 3 * z) * cos(6 * x + z)
    p.setXYZ(i, x * r, y * r, z * r)
  }
  g.computeVertexNormals()
  return g
}
function banner() {
  const g = new T.PlaneGeometry(1, 1, 22, 10), p = g.attributes.position
  for (let i = 0; i < p.count; i++) {
    const u = p.getX(i) + .5, v = p.getY(i)
    p.setX(i, u - (.5 - abs(v)) * .49 * ease(.69, 1, u))
  }
  return g
}

function kit() {
  const sphere = new T.SphereGeometry(1, 12, 8), oval = new T.SphereGeometry(1, 8, 6)
  const small = new T.SphereGeometry(1, 6, 4), tiny = new T.IcosahedronGeometry(1, 0)
  const soft = new RoundedBoxGeometry(1, 1, 1, 1, .13), block = new T.BoxGeometry(), rounded = relief()
  const pole = new T.CylinderGeometry(1, 1, 1, 10), stick = new T.CylinderGeometry(1, 1, 1, 6)
  const twig = new T.CylinderGeometry(1, 1, 1, 4), farCone = new T.CylinderGeometry(.21, 1, 1, 6)
  const cone = new T.CylinderGeometry(.21, 1, 1, 12), ring = new T.TorusGeometry(1, .14, 6, 22)
  const pennant = new T.ConeGeometry(1, 1, 4).rotateZ(PI)
  const star = new T.SphereGeometry(1, 5, 3), ripple = new T.TorusGeometry(1, .032, 3, 29)
  const cloth = banner(), cloud = new T.SphereGeometry(1, 18, 12)
  const orbit = new T.TorusGeometry(1, .046, 6, 42)
  const hoop = new T.TorusGeometry(1, .14, 4, 12)
  const slice = new T.LatheGeometry([[.28, -1.26], [.34, -.94], [.79, -.45], [.99, 0], [.98, .41],
  [.84, .714], [.54, .934], [.25, 1.03], [0, 1.06]].map(([x, y]) => new T.Vector2(x, y)), 5, 0, PI / 6)
  const clothSail = new T.ShapeGeometry(new T.Shape([new T.Vector2(), new T.Vector2(.99, .043), new T.Vector2(0, 1)]))
  const biscuit = starShape(), blade = tuft(), plane = new T.PlaneGeometry(2, 2).rotateX(-PI / 2)
  return {
    orbit: [orbit, orbit, orbit], cloud: [cloud, cloud, cloud], stripe: [slice, slice, slice], banner: [cloth, cloth, cloth], sail: [clothSail, clothSail, clothSail],
    petal: [oval, tiny, tiny], star: [biscuit, biscuit, biscuit], crown: [crown(), sphere, small], ball: [sphere, oval, small], bud: [oval, small, tiny], pip: [small, tiny, tiny],
    box: [soft, rounded, block], board: [rounded, block, block], pole: [pole, stick, twig],
    cone: [cone, farCone, farCone], ring: [ring, hoop, hoop], flag: [pennant, pennant, pennant],
    ripple: [ripple, ripple, ripple], flower: [star, star, star], tuft: [blade, blade, blade], plane: [plane, plane, plane]
  }
}
type Shape = keyof ReturnType<typeof kit>
const up = new T.Vector3(0, 1, 0), vec = new T.Vector3(), rotation = new T.Quaternion(), angles = new T.Euler()
const size = new T.Vector3(), pos = new T.Vector3(), mat = new T.Matrix4(), pigment = new T.Color()

// Builders record local transforms once. Flatten the visible pieces into a few
// instanced draws, selecting detail by projected size before uploading.
class Pieces {
  data = new Float32Array(20 * 128)
  count = 0
  add(matrix: T.Matrix4, color: number, anchor: number) {
    const i = this.count++ * 20
    if (i === this.data.length) {
      const larger = new Float32Array(2 * i)
      larger.set(this.data); this.data = larger
    }
    matrix.toArray(this.data, i)
    pigment.setHex(color).toArray(this.data, i + 16)
    this.data[i + 19] = anchor
  }
}

class Pool {
  fixed = new Pieces()
  moving = new Pieces()
  meshes: T.InstancedMesh[] = []
  fixedCount = [0, 0, 0]
  matrixRanges = Array.from({ length: 3 }, () => ({ start: 0, count: 0 }))
  colorRanges = Array.from({ length: 3 }, () => ({ start: 0, count: 0 }))
  shape: Shape
  style: string
  constructor(shape: Shape, style: string) {
    this.shape = shape; this.style = style
  }
}
export class Studio {
  private geometry = kit()
  private pools: Pool[] = []
  private lookup = new Map<Shape, Map<string, Pool>>()
  private stack = Array.from({ length: 24 }, () => new T.Matrix4())
  private level = 0
  private dynamic = false
  private last = new T.Vector3(Infinity, 0, 0)
  // Use the last lens only to choose the detail of small ornaments. The current
  // view still culls and renders the full silhouette, including on a camera cut.
  detail(x: number, y: number, z: number) {
    if (!this.lastFov) return true
    return ((x - this.last.x) ** 2 + (y - this.last.y) ** 2 + (z - this.last.z) ** 2) * this.lastFov ** 2 < 22
  }
  private forward = new T.Vector3()
  private lastFov = 0
  private aspect = 0
  private anchors = new Float32Array(6 * 512)
  private anchor = 0
  private anchorCount = 0
  private fixedAnchors = 0
  private anchorLevel = 0
  // Hide entire foreground trees or buildings if the camera passes through
  // them. Test a vertical capsule once per prop, not once per leaf.
  obstruction(radius: number, height: number) {
    this.anchor = ++this.anchorCount
    this.anchorLevel = this.level
    const i = this.anchor * 6, a = this.anchors, e = this.stack[this.level].elements
    a[i] = e[12]; a[i + 1] = e[13]; a[i + 2] = e[14]; a[i + 3] = radius; a[i + 4] = height
  }
  private sightlines(camera: T.PerspectiveCamera) {
    const a = this.anchors, e = camera.matrixWorldInverse.elements
    for (let i = 6; i <= this.anchorCount * 6; i += 6) {
      const x = a[i], y = a[i + 1] + a[i + 4] * .56, z = a[i + 2], r = a[i + 3]
      const d = -(x * e[2] + y * e[6] + z * e[10] + e[14])
      const side = abs(x * e[0] + y * e[4] + z * e[8] + e[12])
      const vertical = abs(x * e[1] + y * e[5] + z * e[9] + e[13])
      const focus = air.focusPoint.value
      const close = (focus.x - x) ** 2 + (focus.z - z) ** 2 < (r + 1.76) ** 2 || d > 14
      a[i + 5] = !close && d < air.focalLength.value - 1.3 && d > -r && side < r + .35 && vertical < a[i + 4] * .45 ? 1 : 0
    }
  }
  private layer = new T.Group()
  private shade = new T.ShaderMaterial({
    transparent: true, depthWrite: false,
    vertexShader: `varying vec2 p;
      void main(){p=uv*2.-1.;gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.);}`,
    fragmentShader: `varying vec2 p;
      void main(){float a=max(0.,1.-length(p));gl_FragColor=vec4(.055,.016,.028,.57*a*a);}`
  })
  private halo = new T.ShaderMaterial({
    transparent: true, blending: T.AdditiveBlending, depthWrite: false,
    vertexShader: `varying vec2 p; varying vec3 tint;
      void main(){
        vec4 v=modelViewMatrix*instanceMatrix[3];
        p=uv*2.-1.;
        tint=instanceColor*smoothstep(.45,1.5,-v.z);
        v.xy+=p*length(instanceMatrix[0].xyz);
        v.z+=length(instanceMatrix[0].xyz)*.23;
        gl_Position=projectionMatrix*v;
      }`,
    fragmentShader: `varying vec2 p; varying vec3 tint;
      void main(){
        float a=max(0.,1.-length(p));
        gl_FragColor=vec4(tint,a*a*(.3+.64*a*a*a));
      }`
  })
  ghost = false
  constructor(parent: T.Object3D) { parent.add(this.layer) }
  reserve() {
    // The director samples the solid scenery immediately, before a camera
    // exists. Publish the trees and architecture before view-dependent packing.
    for (const p of this.pools) {
      if (!['crown', 'ball', 'bud', 'box', 'board', 'cone', 'pole'].includes(p.shape)) continue
      const mesh = this.make(p, 0, p.fixed.count + 32)
      mesh.count = p.fixed.count
      for (let i = 0; i < mesh.count; i++) {
        mesh.setMatrixAt(i, mat.fromArray(p.fixed.data, 20 * i))
        mesh.setColorAt(i, pigment.fromArray(p.fixed.data, 20 * i + 16))
      }
    }
    this.fixedAnchors = this.anchorCount
    this.pool('plane', 'halo').moving.data = new Float32Array(20 * 1536)
    this.pool('bud', 'glow').moving.data = new Float32Array(20 * 1536)
    this.pool('star', 'glow')
    this.pool('ball', 'glow')
    this.pool('sail', 'sail')
    this.pool('banner', 'silk')
    this.pool('box', 'window')
    this.pool('pole', 'window')
    // Size for the village's normal population before the first simulation tick.
    // Exceptionally large user assemblies can grow the backing stores.
    for (const shape of Object.keys(this.geometry) as Shape[]) {
      for (const style of ['clay', 'leaf', 'glaze', 'shade', 'splash', 'flag', 'ghost']) {
        const n = shape === 'pip' ? 4096 : shape === 'bud' ? 2048 : 512
        this.pool(shape, style).moving.data = new Float32Array(20 * n)
      }
    }
  }
  startMotion() {
    this.dynamic = true
    this.anchorCount = this.fixedAnchors
    for (let i = 0; i < this.pools.length; i++) this.pools[i].moving.count = 0
  }
  private pool(shape: Shape, style: string) {
    let list = this.lookup.get(shape)
    if (!list) { list = new Map(); this.lookup.set(shape, list) }
    let p = list.get(style)
    if (!p) { p = new Pool(shape, style); this.pools.push(p); list.set(style, p) }
    return p
  }
  private add(shape: Shape, color: number, style: string) {
    const p = this.pool(shape, this.ghost ? 'ghost' : style)
    const target = this.dynamic ? p.moving : p.fixed
    target.add(mat.premultiply(this.stack[this.level]), color, this.anchor)
  }
  frame(world: T.Matrix4) {
    this.stack[++this.level].copy(world)
  }
  push(x: number, y: number, z: number, ry = 0, s = 1, rz = 0, rx = 0, sy = s, sz = s) {
    rotation.setFromEuler(angles.set(rx, ry, rz, 'YXZ'))
    mat.compose(pos.set(x, y, z), rotation, size.set(s, sy, sz))
    this.stack[this.level + 1].multiplyMatrices(this.stack[this.level], mat)
    this.level++
  }
  pop() {
    if (this.level === this.anchorLevel) this.anchor = 0
    this.level--
  }
  point(x: number, y: number, z: number) { return new T.Vector3(x, y, z).applyMatrix4(this.stack[this.level]) }
  piece(shape: Shape, color: number, x: number, y: number, z: number, a: number, b = a, d = a, style = 'clay', rz = 0, ry = 0, rx = 0) {
    rotation.setFromEuler(angles.set(rx, ry, rz, 'YXZ'))
    mat.compose(pos.set(x, y, z), rotation, size.set(a, b, d))
    this.add(shape, color, style)
  }
  link(color: number, x: number, y: number, z: number, X: number, Y: number, Z: number, r: number, style = 'clay') {
    vec.set(X - x, Y - y, Z - z)
    const len = vec.length()
    rotation.setFromUnitVectors(up, vec.normalize())
    mat.compose(pos.set((x + X) / 2, (y + Y) / 2, (z + Z) / 2), rotation, size.set(r, len, r))
    this.add('pole', color, style)
  }
  ao(x: number, y: number, z: number, w: number, d: number) {
    this.piece('plane', c.shade, x, y, z, w, 1, d, 'shade')
  }
  private make(p: Pool, k: number, count: number) {
    const old = p.meshes[k]
    if (old) { old.removeFromParent(); old.dispose() }
    const geometry = this.geometry[p.shape][k]
    const m = new T.InstancedMesh(geometry, p.style === 'shade' ? this.shade : p.style === 'halo' ? this.halo : paint(c.white, p.style), count)
    m.instanceMatrix.setUsage(T.DynamicDrawUsage)
    m.setColorAt(0, pigment)
    m.instanceColor!.setUsage(T.DynamicDrawUsage)
    m.receiveShadow = true
    const small = p.shape === 'bud' || p.shape === 'board' || p.shape === 'pole' || p.shape === 'ring'
    const fine = p.shape === 'cloud' || p.shape === 'flag' || p.shape === 'star' || p.shape === 'tuft' ||
      p.shape === 'plane' || p.shape === 'pip' || p.shape === 'petal' || p.shape === 'flower'
    m.castShadow = !(fine || small && k === 2 || p.style === 'glaze' || p.style === 'leaf' && k > 0 ||
      p.style === 'glow' || p.style === 'ghost' || p.style === 'splash')
    m.frustumCulled = false
    this.layer.add(m)
    return p.meshes[k] = m
  }
  prepare(camera: T.PerspectiveCamera) {
    camera.getWorldDirection(vec)
    const fov = Math.tan(camera.fov * PI / 360)
    const changed = this.aspect !== camera.aspect || this.last.distanceToSquared(camera.position) > .04 || this.forward.dot(vec) < .9998 || abs(fov - this.lastFov) > .004

    this.sightlines(camera)
    if (changed) { this.aspect = camera.aspect; this.last.copy(camera.position); this.forward.copy(vec); this.lastFov = fov }
    const e = camera.matrixWorldInverse.elements
    for (let j = 0; j < this.pools.length; j++) {
      const p = this.pools[j]

      const cap = p.fixed.count + p.moving.count
      if (!cap && !p.meshes.length) continue
      // Static instances occupy the front of every buffer. Upload only the
      // animated tail while the camera remains inside the same culling margin.
      const geo = this.geometry[p.shape]
      const levels = geo[0] === geo[2] ? 1 : geo[1] === geo[2] ? 2 : 3
      const rebuild = changed || !p.meshes.length || p.meshes[0].instanceMatrix.count < cap
      for (let i = 0; i < levels; i++) {
        let m = p.meshes[i]
        if (!m || m.instanceMatrix.count < cap) m = this.make(p, i, p.fixed.count + max(32, p.moving.count * 2))
        m.count = rebuild ? 0 : p.fixedCount[i]
      }
      const fine = p.shape === 'pip' || p.shape === 'petal'
      const margin = p.shape === 'ball' || p.shape === 'cloud' || p.shape === 'crown' ? 9 :
        p.shape === 'tuft' || fine || p.shape === 'flower' ? .96 : 4
      for (let pass = rebuild ? 0 : 1; pass < 2; pass++) {
        const pieces = pass ? p.moving : p.fixed, data = pieces.data
        for (let i = 0; i < pieces.count * 20; i += 20) {
          if (this.anchors[data[i + 19] * 6 + 5]) continue
          const x = data[i + 12], y = data[i + 13], z = data[i + 14]
          const depth = -(x * e[2] + y * e[6] + z * e[10] + e[14]), span = depth * fov
          if (depth < -margin || abs(x * e[0] + y * e[4] + z * e[8] + e[12]) > span * camera.aspect + margin ||
            abs(x * e[1] + y * e[5] + z * e[9] + e[13]) > span + margin) continue
          if (p.shape === 'flower' && span <= 7.2 || fine && span > 7.2 ||
            p.shape === 'tuft' && span > 4.95 || p.shape === 'plane' && span > 36) continue
          if (span > 6 && (p.shape === 'bud' || p.shape === 'pole' || p.shape === 'board')) {
            // Don't submit sub-pixel caps, pebbles or twine.
            const width2 = data[i] ** 2 + data[i + 1] ** 2 + data[i + 2] ** 2
            if (width2 < .000012 * span * span) continue
          }
          const detail = p.shape === 'crown' ? span : span * 1.36
          const k = levels === 1 || detail < 3.4 ? 0 : detail < 7.1 || levels === 2 ? 1 : 2
          const m = p.meshes[k], id = m.count++
          const matrices = m.instanceMatrix.array, colors = m.instanceColor!.array
          for (let h = 0; h < 16; h++) matrices[id * 16 + h] = data[i + h]
          colors[id * 3] = data[i + 16]; colors[id * 3 + 1] = data[i + 17]; colors[id * 3 + 2] = data[i + 18]
        }
        if (!pass) for (let k = 0; k < levels; k++) p.fixedCount[k] = p.meshes[k].count
      }
      for (let i = 0; i < p.meshes.length; i++) {
        const m = p.meshes[i]
        m.visible = m.count > 0
        const start = rebuild ? 0 : p.fixedCount[i]
        if (m.count === start) continue
        const matrices = p.matrixRanges[i], colors = p.colorRanges[i]
        matrices.start = start * 16
        matrices.count = (m.count - start) * 16
        colors.start = start * 3
        colors.count = (m.count - start) * 3
        m.instanceMatrix.clearUpdateRanges()
        m.instanceMatrix.updateRanges.push(matrices)
        m.instanceMatrix.needsUpdate = true
        m.instanceColor!.clearUpdateRanges()
        m.instanceColor!.updateRanges.push(colors)
        m.instanceColor!.needsUpdate = true
      }
    }
  }
  dispose() {
    for (const p of this.pools) for (const m of p.meshes) m.dispose()
    for (const g of new Set(Object.values(this.geometry).flat())) g.dispose()
    this.pools.length = 0
    this.lookup.clear()
    this.shade.dispose(); this.halo.dispose()
    this.layer.removeFromParent()
  }
}
