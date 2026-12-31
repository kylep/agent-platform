import * as THREE from 'three'
import { EYE, LOOK, PLAIN, RIM, SOFT, WING, WING_VEIN, type CastId } from './palette'

type Shader = Parameters<THREE.Material['onBeforeCompile']>[0]
const rgb = (hex: number) => new THREE.Color(hex)

/** Vinyl-toy finish on top of the scene's own lights: warm wrap past the terminator, a soft rim, tinted occlusion. */
function toy(shader: Shader, ao: string) {
  Object.assign(shader.uniforms, { uWarm: { value: rgb(RIM.warm) }, uSky: { value: rgb(RIM.sky) }, uShade: { value: rgb(RIM.shade) } })
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\nuniform vec3 uWarm; uniform vec3 uSky; uniform vec3 uShade;')
    .replace('#include <opaque_fragment>', `
      {
        vec3 vdir = normalize(vViewPosition);
        float fres = pow(1. - clamp(dot(vdir, normal), 0., 1.), 3.);
        float up = .5 + .5 * dot(normal, normalize((viewMatrix * vec4(0., 1., 0., 0.)).xyz));
        #if NUM_DIR_LIGHTS > 0
          vec3 sun = directionalLights[0].direction;
          float nl = dot(normal, sun);
          float wrap = clamp((nl + .55) / 1.55, 0., 1.) - clamp(nl, 0., 1.);
          vec3 glow = diffuseColor.rgb * uWarm * directionalLights[0].color * wrap * .16;
          glow += diffuseColor.rgb * uWarm * directionalLights[0].color * fres * smoothstep(-.4, .7, nl) * .14;
          outgoingLight += glow;
        #endif
        outgoingLight += fres * up * uSky * mix(vec3(.18), diffuseColor.rgb, .5) * .34;
        outgoingLight *= mix(uShade, vec3(1.), ${ao});
      }
      #include <opaque_fragment>`)
}

function layered(colors: number[], soft: number[] = [], finish: 'fur' | 'shell' | 'cloth' | 'canvas' | 'knit') {
  const n = colors.length - 1
  const coat = finish === 'shell'
  const m = new THREE.MeshPhysicalMaterial({ color: colors[0], roughness: coat ? 0.34 : finish === 'fur' ? 0.62 : 0.78, clearcoat: coat ? 0.7 : finish === 'fur' ? 0.12 : 0, clearcoatRoughness: coat ? 0.22 : 0.5 })
  const weave = finish === 'cloth' || finish === 'canvas' || finish === 'knit'
  m.onBeforeCompile = (s) => {
    s.uniforms.uLayer = { value: Array.from({ length: 7 }, (_, i) => rgb(colors[i + 1] ?? colors[0]!)) }
    s.uniforms.uSoft = { value: Array.from({ length: 7 }, (_, i) => soft[i] ?? 0.008) }
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 _maska; attribute vec4 _maskb; varying vec4 vMa; varying vec4 vMb;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvMa = _maska; vMb = _maskb;')
    const pick = Array.from({ length: n }, (_, i) => `diffuseColor.rgb = mix(diffuseColor.rgb, uLayer[${i}], cover(${i < 4 ? `vMa[${i}]` : `vMb[${i - 4}]`}, uSoft[${i}]));`).join('\n')
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
      varying vec4 vMa; varying vec4 vMb; uniform vec3 uLayer[7]; uniform float uSoft[7];
      float cover(float m, float soft) { float w = max(fwidth(m), soft / .12); return smoothstep(-w, w, m); }`)
      .replace('#include <color_fragment>', `${pick}\n${weave ? 'diffuseColor.rgb *= 1.04;' : ''}`)
    toy(s, '(.3 + .7 * smoothstep(0., .9, vMb.w))')
  }
  m.customProgramCacheKey = () => `layered${n}${finish}`
  return m
}

function eye(glow: number) {
  const m = new THREE.MeshPhysicalMaterial({ color: EYE.ball, roughness: 0.12, clearcoat: 1, clearcoatRoughness: 0.04, vertexColors: true })
  m.onBeforeCompile = (s) => {
    s.uniforms.uGlow = { value: rgb(glow) }
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform vec3 uGlow;')
      .replace('#include <color_fragment>', 'diffuseColor.rgb = mix(diffuseColor.rgb, uGlow, vColor.r * .8);')
      .replace('#include <opaque_fragment>', 'outgoingLight += uGlow * vColor.r * .22; outgoingLight = mix(outgoingLight, vec3(1.), vColor.g);\n#include <opaque_fragment>')
  }
  m.customProgramCacheKey = () => 'eye'
  return m
}

function blush(color: number) {
  const m = new THREE.MeshStandardMaterial({ color, roughness: 0.8, vertexColors: true, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1 })
  m.onBeforeCompile = (s) => {
    s.fragmentShader = s.fragmentShader.replace('#include <color_fragment>', 'diffuseColor.a = smoothstep(0., .5, vColor.r) * .95; diffuseColor.rgb = mix(diffuseColor.rgb, vec3(1., .86, .78), vColor.g);')
  }
  m.customProgramCacheKey = () => 'blush'
  return m
}

const plain = new Map<string, THREE.Material>()
export function plainMaterial(name: string, tint?: number): THREE.Material {
  const key = name + (tint ?? '')
  let m = plain.get(key)
  if (!m) {
    const [color, roughness, metalness, clearcoat] = PLAIN[name] ?? PLAIN.ink!
    const p = new THREE.MeshPhysicalMaterial({ color: tint ?? color, roughness, metalness, clearcoat, clearcoatRoughness: 0.2 })
    p.onBeforeCompile = (s) => toy(s, '1.')
    p.customProgramCacheKey = () => 'toy'
    plain.set(key, (m = p))
  }
  return m
}

let wing: THREE.Material | undefined
/** Pale, see-through, slightly iridescent. */
export function wingMaterial() {
  if (wing) return wing
  const m = new THREE.MeshPhysicalMaterial({ color: WING, roughness: 0.18, transparent: true, opacity: 0.78, side: THREE.DoubleSide, depthWrite: false, iridescence: 1, iridescenceIOR: 1.35, clearcoat: 1, emissive: WING, emissiveIntensity: 0.3 })
  m.onBeforeCompile = (s) => {
    s.uniforms.uVein = { value: rgb(WING_VEIN) }
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vW;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvW = uv;')
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vW; uniform vec3 uVein;')
      .replace('#include <color_fragment>', `float edge = smoothstep(.8, .97, vW.x);
        float a = vW.y * 6.2832; float vein = smoothstep(.93, .99, abs(cos(a * 2.5 + vW.x * .8))) * smoothstep(1., .3, vW.x);
        diffuseColor.rgb = mix(diffuseColor.rgb, uVein, max(edge * .55, vein * .5)); diffuseColor.a = mix(diffuseColor.a, .95, max(edge * .8, vein * .4));`)
  }
  m.customProgramCacheKey = () => 'wing'
  return (wing = m)
}

/** Swap the named GLB materials for the real ones. */
export function dress(root: THREE.Object3D, id?: CastId) {
  const look = id && LOOK[id], own = new Map<string, THREE.Material>()
  root.traverse((o) => {
    const mesh = o as THREE.Mesh
    if (!mesh.isMesh) return
    const name = (mesh.material as THREE.Material).name
    const part = mesh.name.startsWith('skin_') ? mesh.name.slice(5) : '', key = part || name
    let m = own.get(key)
    if (!m) {
      if (look && part) m = layered(look.meshes[part]!, SOFT[part], name as 'fur')
      else if (look && name === 'eye') m = eye(look.glow)
      else if (look && name === 'blush') m = blush(look.blush)
      else if (look && name === 'lid') m = plainMaterial('brow', look.lid)
      else if (look && name === 'brow') m = plainMaterial('brow', look.brow)
      else m = plainMaterial(name)
      own.set(key, m)
    }
    mesh.material = m
    mesh.castShadow = !['blush', 'ink', 'brow', 'mouth', 'tongue', 'eye', 'lid'].includes(name)
    mesh.receiveShadow = name !== 'eye' && name !== 'blush'
    if ((mesh as THREE.SkinnedMesh).isSkinnedMesh) mesh.frustumCulled = false
  })
}
