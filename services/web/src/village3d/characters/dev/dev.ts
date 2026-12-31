// Cast viewer. `npx vite services/web` then /src/village3d/characters/dev/index.html
//   who=pai,kai | all       motion=walk[,run..]   emotion=happy[,..]   t=1.5 (frozen; omit to play live)
//   times=0.1,0.3,0.5 (one figure per time)       yaw=0.5   dist=8   high=0.25   carry=wood   look=x,y,z   gap=2.2
//   cols=4 (grid of small views, one per combination, instead of a row)            walk=1 (moves across the ground)
import * as THREE from 'three'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { CAST, createCharacter, loadCharacters, type CastId, type Character, type Emotion, type Motion } from '../index'
import { STAGE } from '../palette'

const q = new URLSearchParams(location.search), num = (k: string, d: number) => Number(q.get(k) ?? d), list = (k: string, d: string) => (q.get(k) ?? d).split(',')
const who = q.get('who') === 'all' || !q.get('who') ? CAST : (list('who', 'pai') as CastId[])
const motions = list('motion', 'idle') as Motion[], moods = list('emotion', 'neutral') as Emotion[]
const frozen = q.has('t') || q.has('times'), times = q.has('times') ? list('times', '1').map(Number) : [num('t', 1)]

const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true })
renderer.setPixelRatio(Math.min(2, devicePixelRatio)); renderer.setSize(innerWidth, innerHeight)
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap
renderer.toneMapping = THREE.NeutralToneMapping; renderer.toneMappingExposure = 1
document.body.append(renderer.domElement)

const scene = new THREE.Scene()
scene.background = new THREE.Color(STAGE.sky)
scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture; scene.environmentIntensity = 0.35
scene.add(new THREE.HemisphereLight(STAGE.hemiSky, STAGE.hemiGround, 1.35))
const sun = new THREE.DirectionalLight(STAGE.sun, 2.7)
sun.position.set(-7, 11, 9); sun.castShadow = true; sun.shadow.mapSize.set(4096, 4096); sun.shadow.normalBias = 0.03; sun.shadow.bias = -0.0004; sun.shadow.radius = 5
scene.add(sun)
const ground = new THREE.Mesh(new THREE.CircleGeometry(90, 64).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: STAGE.grass, roughness: 0.95 }))
ground.receiveShadow = true; scene.add(ground)

await loadCharacters()
const spec: { id: CastId; motion: Motion; mood: Emotion; t: number }[] = []
for (const id of who) for (const motion of motions) for (const mood of moods) for (const t of times) spec.push({ id, motion, mood, t })
const cols = num('cols', 0), gap = num('gap', 2.2), cells = cols > 0
const cast: Character[] = spec.map(({ id, motion, mood, t }, i) => {
  const c = createCharacter(id)
  c.root.position.x = (i - (spec.length - 1) / 2) * (cells ? 12 : gap); c.root.rotation.y = num('yaw', 0)
  scene.add(c.root)
  if (q.has('carry')) c.setCarry(q.get('carry'))
  if (q.has('look')) { const [x = 0, y = 1, z = 5] = list('look', '').map(Number); c.lookAt(new THREE.Vector3(c.root.position.x + x, y, z)) }
  // settle for a second first so springs start from rest
  if (frozen) { for (let k = 0; k < 60; k++) c.update(1 / 60) }
  c.setMotion(motion, motion === 'pickup' || motion === 'place' ? { item: q.get('item') ?? 'wood' } : { seat: num('seat', 0) }); c.setEmotion(mood)
  if (frozen) for (let k = Math.round(t * 60); k > 0; k--) { c.update(1 / 60); if (q.has('walk')) c.root.translateZ(c.speed[motion === 'run' ? 'run' : 'walk'] / 60) }
  return c
})

const camera = new THREE.PerspectiveCamera(num('fov', 28), innerWidth / innerHeight, 0.1, 300), dist = num('dist', 8.5), high = num('high', 0.22), aim = num('aim', 1)
function draw() {
  const w = innerWidth, h = innerHeight
  if (!cells) { camera.position.set(0, aim + Math.sin(high) * dist, Math.cos(high) * dist); camera.lookAt(0, aim, 0); sun.shadow.camera.left = -14; sun.shadow.camera.right = 14; sun.shadow.camera.top = 8; sun.shadow.camera.bottom = -8; sun.shadow.camera.updateProjectionMatrix(); renderer.render(scene, camera); return }
  const rows = Math.ceil(cast.length / cols), cw = w / cols, ch = h / rows
  renderer.setScissorTest(true); camera.aspect = cw / ch; camera.updateProjectionMatrix()
  Object.assign(sun.shadow.camera, { left: -3, right: 3, top: 3, bottom: -3 }); sun.shadow.camera.updateProjectionMatrix()
  cast.forEach((c, i) => {
    const x = (i % cols) * cw, y = h - (Math.floor(i / cols) + 1) * ch, p = c.root.position, cx = p.x, cz = p.z
    camera.position.set(cx, aim + Math.sin(high) * dist, cz + Math.cos(high) * dist); camera.lookAt(cx, aim, cz)
    sun.position.set(cx - 7, 11, cz + 9); sun.target.position.set(cx, 0.8, cz); sun.target.updateMatrixWorld()
    renderer.setViewport(x, y, cw, ch); renderer.setScissor(x, y, cw, ch); renderer.render(scene, camera)
  })
}
if (frozen) draw()
else { let last = performance.now(); renderer.setAnimationLoop((now) => { const dt = (now - last) / 1000; last = now; for (const c of cast) c.update(dt); draw() }) }
Object.assign(window, { cast, ready: true, stats: { triangles: renderer.info.render.triangles, calls: renderer.info.render.calls } })
