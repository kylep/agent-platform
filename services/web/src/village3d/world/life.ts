import * as T from 'three'
import type { SceneModel } from '../types'
import { type Land, waterY } from './land'
import { Studio, sin, cos, PI, tau, rand, max } from './studio'
import { air } from './paint'
import * as c from './palette'

// World-anchored billboards. The whole meadow of fireflies and the rain move on the GPU.
function veil(root: T.Group, mode: 'rain' | 'dust' | 'shaft', n: number) {
  const plane = new T.PlaneGeometry(1, 1)
  const geo = new T.InstancedBufferGeometry()
  geo.setIndex(plane.index)
  geo.setAttribute('position', plane.attributes.position)
  geo.setAttribute('uv', plane.attributes.uv)
  const origin = new T.InstancedBufferAttribute(new Float32Array(n * 3), 3)
  geo.setAttribute('origin', origin)
  geo.instanceCount = n
  const mat = new T.ShaderMaterial({
    uniforms: air, transparent: true, depthWrite: false,
    blending: mode === 'rain' ? T.NormalBlending : T.AdditiveBlending,
    vertexShader: `
      attribute vec3 origin;
      varying vec2 v;
      varying float strength;
      uniform float clock,rain,day,fete,focalLength;
      void main(){
        vec3 p=origin;
        float i=float(gl_InstanceID);
        float phase=i*3.1;
        float t=clock*(1.+.18*sin(i));
        float size;
        v=uv-.5;
        ${mode === 'rain' ? `
          float u=fract(t*.91+p.y);
          p+=vec3(.72*u,10.-11.*u,.19*u);
          vec4 mv=viewMatrix*vec4(p,1.);
          mv.xy+=vec2(position.x*.014-position.y*.026,position.y*.341);
          strength=.33*rain*smoothstep(0.,.5,p.y)*(1.-smoothstep(12.,34.,-mv.z));
        `: mode === 'shaft' ? `
          p.x+=sin(t*.23+phase)*.23;
          vec4 mv=viewMatrix*vec4(p,1.);
          mv.xy+=vec2(position.x*(.22+.16*sin(i))-.56*position.y,position.y)*7.;
          strength=(.12+.04*sin(phase+t*.46))*day*(1.-rain);
        `: `
          p+=vec3(.68*sin(t*.51+phase),.32*sin(.88*t+i),.56*cos(.49*t+phase));
          float rise=fract(.28*p.y+.086*t);
          p.y=mix(p.y, .084+4.2*rise,fete);
          float pulse=.5+.5*sin(phase+2.2*t);
          size=(.58+.54*pulse)*mix(.41,.037,day);
          vec4 mv=viewMatrix*vec4(p,1.);
          mv.xy+=position.xy*size;
          strength=mix(1.,(.3+.7*smoothstep(focalLength*.78,focalLength,-mv.z))*smoothstep(.01,.18,rise)*(1.-smoothstep(.68,1.,rise)),fete)*(.18+pulse)*smoothstep(.6,2.7,-mv.z)*(1.-smoothstep(9.,24.,-mv.z))*(1.-rain);
        `}
        gl_Position=projectionMatrix*mv;
      }`,
    fragmentShader: `
      varying vec2 v; varying float strength; uniform float day;
      void main(){
        float r=length(v);
        ${mode === 'rain' ? `
          gl_FragColor=vec4(.72,.88,1.,strength*(1.-smoothstep(.19,.5,r)));
        `: mode === 'shaft' ? `
          gl_FragColor=vec4(1.,.85,.34,strength*(1.-smoothstep(0.,.5,abs(v.x)))*(1.-smoothstep(.23,.5,abs(v.y))));
        `: `
          float a=mix(exp(-r*10.)+.91*(1.-smoothstep(.021,.074,r)),1.-smoothstep(.19,.46,r),day);
          gl_FragColor=vec4(1.,.89,.29,a*strength);
        `}
      }`
  })
  const mesh = new T.Mesh(geo, mat)
  for (let i = 0; i < n; i++) {
    const shaft = mode === 'shaft', dust = mode === 'dust'
    origin.setXYZ(i, shaft ? (i < 5 ? -22.3 + i * .72 : rand(-28, -12)) : rand(-33, 33), shaft ? 3.14 : rand(.16, dust ? 3.51 : 1),
      shaft ? (i < 5 ? -4.9 - .6 * i : rand(-10, 4)) : rand(-20, 20))
  }
  mesh.frustumCulled = false
  root.add(mesh)
  return { mesh, dispose() { geo.dispose(); plane.dispose(); mat.dispose() } }
}

function balloon(b: Studio, t: number) {
  const a = t * .028
  b.push(5 + 27 * sin(a), 10.47 + .83 * sin(t * .29), -23 + 3 * cos(a), .21 * sin(a * 3), 1.84, .051 * sin(t * .67))
  for (let j = 0; j < 12; j++) {
    b.push(0, 0, 0, PI * j / 6)
    b.piece('stripe', j % 2 ? c.milk : j % 4 ? c.scarlet : c.peach, 0, 0, 0, 1)
    b.piece('bud', c.honey, 0, -.39, .817, .057)
    b.link(c.straw, 0, -.39, .817, .246, -.52, .713, .017)
    b.link(c.straw, .246, -.52, .713, .409, -.39, .708, .017)
    if (j % 3 === 0) b.link(c.bark, 0, -1.19, .267, 0, -1.873, .239, .017)
    b.pop()
  }
  b.piece('pole', c.turquoise, 0, -1.226, 0, .307, .134, .307)
  b.piece('pole', c.tan, 0, -1.986, 0, .264, .342, .264)
  b.piece('pole', c.wood, 0, -1.84, 0, .291, .075, .291)
  b.piece('bud', c.flame, 0, -1.326, -.087, .064, .096, .064, 'glow')
  bluebird(b, t, 0, -1.801, .187, .404)
  b.pop()
}

function sailboat(b: Studio, t: number) {
  const x = 18.93 + .58 * sin(.41 * t), z = -4.5 + .88 * cos(.41 * t)
  b.push(x, waterY + .041 + .028 * sin(PI * t), z, -.33 + .54 * sin(t * .41), 1, .067 * sin(t * 2.094))
  b.piece('ball', c.scarlet, 0, -.037, 0, .731, .205, .332)
  b.piece('ball', c.milk, 0, .061, 0, .71, .177, .327)
  b.piece('ball', c.oak, 0, .132, 0, .625, .124, .274)
  b.piece('pole', c.wood, 0, .771, 0, .026, 1.22, .026)
  b.piece('sail', c.linen, .036, .327, 0, .57, .959, 1, 'sail')
  b.piece('sail', c.turquoise, -.038, .329, 0, .509, .765, 1, 'sail', 0, PI)
  b.piece('banner', c.scarlet, 0, 1.332, 0, .32, .152, .33, 'silk')
  b.pop()
  b.piece('ripple', c.foam, x, waterY + .012, z, .866, .477, .079, 'splash', 0, -.33 + .54 * sin(t * .41), PI / 2)
}

function duck(b: Studio, t: number, x: number, z: number, s: number, a: number) {
  const chick = s < .8, coat = chick ? c.butter : c.milk
  b.push(x, waterY + .064 + .023 * sin(3.4 * t), z, a, s, .058 * sin(2.4 * t), .043 * sin(3 * t))
  b.piece('ball', coat, 0, .066, 0, .293, .251, .418)
  b.piece('bud', coat, 0, .16, -.31, .164, .124, .212, 'clay', 0, 0, .43)
  b.push(0, .359, .223, sin(1.7 * t) * .309 + .17)
  b.piece('ball', coat, 0, 0, 0, .252, .236, .248)
  b.piece('bud', c.peach, 0, -.038, .233, .142, .065, .152)
  for (let k = -1; k <= 1; k += 2) {
    b.piece('bud', c.ink, k * .159, .047, .191, .027, .038, .026, 'glaze')
    b.piece('pip', c.blush, k * .193, -.021, .16, .044, .018, .023, 'clay', 0, k * .84)
  }
  b.pop()
  for (let k = -1; k <= 1; k += 2) b.piece('bud', chick ? c.honey : c.linen, k * .247, .107, -.064, .076, .143, .243, 'clay', 0, 0, .27)
  b.pop()
}
// A perched bluebird. Shoulders lift on each breath, head turns ahead of the body.
export function bluebird(b: Studio, t: number, x: number, y: number, z: number, a: number, coat = c.blue) {
  const nod = max(0, sin(1.37 * t)) ** 9
  b.push(x, y, z, a, .83)
  for (let k = -1; k <= 1; k += 2) b.piece('bud', c.peach, .082 * k, .023, .044, .042, .032, .086)
  b.push(0, .181 + .013 * sin(t * 4), 0, 0, 1, .05 * cos(t * 2), nod * .52)
  b.piece('ball', coat, 0, 0, 0, .194, .185, .219)
  b.piece('bud', c.milk, 0, -.031, .112, .158, .151, .149)
  b.piece('bud', coat, 0, .05, -.217, .099, .056, .169, 'clay', 0, 0, .488 + .2 * sin(4 * t))
  for (let k = -1; k <= 1; k += 2) b.piece('bud', c.turquoise, .176 * k, 0, -.031, .056, .116, .158, 'clay', 0, 0, .34)
  b.push(0, .209, .071, .52 * sin(t * .93) + .11 * sin(t * 4))
  b.piece('ball', coat, 0, 0, 0, .189, .178, .193)
  b.piece('bud', c.honey, 0, -.036, .194, .072, .044, .086)
  for (let k = -1; k <= 1; k += 2) {
    b.piece('bud', c.ink, .105 * k, .007, .156, .023, sin(t * 2.8) > .986 ? .006 : .034, .026, 'glaze')
    b.piece('bud', coat, .028 * k, .169, -.037, .031, .068, .044, 'clay', k * .25, 0, -.66)
  }
  b.pop(); b.pop(); b.pop()
}
function butterfly(b: Studio, t: number, x: number, y: number, z: number, i: number) {
  b.push(x + .694 * sin(.93 * t + i), y + .42 * sin(1.3 * t + i * 8) + .081 * cos(4 * t), z + .644 * cos(t + i),
    .81 * sin(1.48 * t + i), 1, .52 * cos(1.94 * t + i), -.56)
  b.piece('bud', c.plum, 0, 0, 0, .024, .082, .029)
  for (let k = -1; k <= 1; k += 2) {
    const color = c.wings[i % 5]
    b.push(0, 0, 0, k * 1.17 * sin(26 * t + i))
    b.piece('bud', color, k * .09, .049, 0, .079, .114, .026, 'clay', -k * .59)
    b.piece('bud', color, k * .076, -.056, 0, .059, .061, .021)
    b.piece('pip', c.milk, k * .113, .068, .024, .026)
    b.pop()
  }
  b.pop()
}
const flocks = [[-11.25, 11.32], [-7.21, 10.41], [-10.57, 7.11], [-3.64, 2.78], [2.04, -2.64],
[-1.78, -1.12], [7.62, 8.83], [10.79, -3.01], [16.32, -6.81], [-21.49, -4.81], [-19.48, -5.24],
[-22.67, -2.75], [-13, -11.8], [-1.48, -14.67], [9.83, -.54], [4.64, 5.11]]
export function life(root: T.Group, b: Studio, g: Land, smoke: T.Vector3[]) {
  const rain = veil(root, 'rain', 5200), dust = veil(root, 'dust', 3470), shafts = veil(root, 'shaft', 23)
  function update(m: SceneModel) {
    const t = m.time
    balloon(b, t)
    sailboat(b, t)
    rain.mesh.visible = m.raining
    dust.mesh.visible = !m.raining
    shafts.mesh.visible = !m.raining && air.day.value > .04
    for (let j = 0; j < smoke.length; j++) for (let i = 0; i < 7; i++) {
      const p = smoke[j], u = (t / 5 + i / 7 + j * .234) % 1
      b.piece('bud', c.milk, p.x + 1.48 * u * u, p.y + 2.4 * u, p.z + .12 * sin(t + u * 5), .298 * sin(PI * u))
    }
    if (air.day.value > .31 && !m.raining) for (let i = 0; i < flocks.length; i++) {
      butterfly(b, t, flocks[i][0], 1.03 + .24 * sin(i * 7), flocks[i][1], i)
    }
    if (air.day.value > .25) {
      bluebird(b, t, -21.1, g.land(-20.77, -6.17) + .806, -5.91, .65)
      bluebird(b, t + 1.34, 8.718, 2.079, -5.32, 1.08, c.peach)
      bluebird(b, t + 3.1, 5.59, .953, 6.49, .37)
      bluebird(b, t + 1.3, -10.596, .911, 7.492, .63)
    }
    for (let i = 0; i < 9; i++) {
      const a = t * .143 + i * .061 + Math.floor(i / 3) * 2.08
      b.push(23 * sin(a) + sin(i) * .74, 6.66 + 1.261 * sin(t * .58 + i), 14 * cos(a), a + PI / 2, .82, 0, .099 * sin(t + i))
      b.piece('bud', c.milk, 0, 0, 0, .091, .087, .238)
      for (let k = -1; k <= 1; k += 2) {
        const angle = k * (.69 * sin(t * 11 + i) + .13)
        b.piece('bud', c.milk, k * .232 * cos(angle), k * .232 * sin(angle), 0, .26, .043, .102, 'clay', angle)
      }
      b.piece('bud', c.honey, 0, 0, .24, .054, .037, .079)
      b.pop()
    }
    for (let i = 0; i < 3; i++) {
      const a = t * .24 - i * .461 + 1.176, x = 14.74 + 2.61 * cos(a), z = -4.78 + 1.34 * sin(a) + .186 * sin(i * 3.9)
      duck(b, t + i, x, z, i ? .643 : 1.04, Math.atan2(-2.41 * sin(a), 1.25 * cos(a)))
      const u = (t * .85 + .4 * i) % 1, r = .243 + .416 * u
      b.piece('ripple', c.foam, x + .23 * sin(a), waterY + .008, z - .12 * cos(a), r, .91 * r, .052 * (1 - u), 'splash', 0, 0, PI / 2)
    }
    for (let i = 0; i < 6; i++) {
      const a = i * 2.4, u = (t * .37 + i * .32) % 1, r = .056 + u * .537
      const x = 16.43 + 4.19 * cos(a), z = -4.61 + 2.37 * sin(a)
      b.piece('ripple', c.foam, x, waterY + .009, z, r, r, .041 * (1 - u), 'splash', 0, 0, PI / 2)
    }
    for (let i = 0; i < 220; i++) {
      const x = -32 + ((i * 3.76 + t * .71) % 64), z = g.stream(x) + .45 * cos(i * 5)
      b.piece('pip', c.foam, x, waterY + .013, z, .052 + .083 * max(0, sin(4 * t + i)), .014, .032, 'splash')
    }
    for (let i = 0; i < 36; i++) {
      const a = tau * i / 9, u = (t * 1.24 + i * .183) % 1, d = .827 + .202 * Math.sqrt(u)
      b.piece('pip', c.foam, .5 + sin(a) * d, 1.503 - u * u * 1.08, -3.66 + cos(a) * d, .039, .068, .044, 'splash')
      b.piece('pip', c.foam, .5 + sin(a + i) * (.87 + .176 * u), .419 + .19 * sin(u * PI), -3.66 + cos(a + i) * (.87 + .176 * u), .029)
    }
  }
  return { update, dispose() { rain.dispose(); dust.dispose(); shafts.dispose() } }
}
