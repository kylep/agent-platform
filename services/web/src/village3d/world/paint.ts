import * as T from 'three'
import { white } from './palette'

export const air = {
  beacon: { value: new T.Vector3() }, clock: { value: 0 }, sunDir: { value: new T.Vector3(-.59, 1, -.64).normalize() },
  night: { value: 0 }, fete: { value: 0 }, day: { value: 1 }, gold: { value: 0 }, rain: { value: 0 }, wet: { value: 0 },
  focusPoint: { value: new T.Vector3() }, focalLength: { value: 10 }
}

const cache = new Map<string, T.MeshLambertMaterial>()
const uniforms = `
  uniform float clock,day,fete,gold,rain,wet,focalLength;
  uniform vec3 sunDir,focusPoint,beacon;
  varying vec3 wp,local;
  varying float height,lamplight;
`
export function paint<M extends T.Material>(color: M, style?: string): M
export function paint(color: T.ColorRepresentation, style?: string): T.MeshLambertMaterial
export function paint(color: T.ColorRepresentation | T.Material, style = 'clay') {
  if (color instanceof T.Material) return color
  const key = (color instanceof T.Color ? color.getHex() : color) + '/' + style
  let m = cache.get(key)
  if (m) return m
  m = new T.MeshLambertMaterial({ color, side: style === 'grass' || style === 'sail' || style === 'silk' ? T.DoubleSide : T.FrontSide, vertexColors: style === 'meadow' || style === 'water' })
  m.name = style
  if (style === 'ghost') {
    m.transparent = true
    m.opacity = .22
    m.depthWrite = false
  }
  m.customProgramCacheKey = () => style
  m.onBeforeCompile = s => {
    Object.assign(s.uniforms, air)
    const leaf = style === 'leaf' || style === 'crown' || style === 'petals', grass = style === 'grass'
    s.vertexShader = uniforms + s.vertexShader.replace('#include <project_vertex>', `
      vec4 w=vec4(transformed,1.);
      ${style === 'silk' ? `
        w.z+=.138*sin(4.188*clock-5.*position.x)*position.x;
        w.y+=.062*sin(4.188*clock-3.*position.x)*position.x;
      ` : ''}
      #ifdef USE_INSTANCING
        w=instanceMatrix*w;
      #endif
      w=modelMatrix*w;
      height=position.y; local=position;
      ${leaf || grass || style === 'flag' ? `
        float gust=sin(w.x*1.9+w.z*1.1+clock*2.0944)+.5*sin(w.z*3.4-w.x*2.1+clock*3.77);
        w.x+=gust*${grass ? '.053*max(0.,height)' : '.033'};
        w.z+=${style === 'flag' ? '.12' : '.016'}*gust;` : ''}
      wp=w.xyz;
      lamplight=0.;
      if(day<.95||rain>.05){
        // Pools of lantern light on paving, shutters and leaves.
        vec3 u=w.xyz;
        vec3 toward=beacon-u;
        lamplight+=1.22/(1.+.38*dot(toward,toward));
        if(abs(u.x-2.)<18. && abs(u.z+1.5)<13. && u.y<5.) for(int i=0;i<9;i++){
          vec3 lamp=i==0?vec3(-4.22,2.09,-2.4):i==1?vec3(4.84,2.09,-2.69):
            i==2?vec3(-2.74,1.34,-5.22):i==3?vec3(-11.34,1.23,6.):
            i==4?vec3(6.58,1.67,6.91):i==5?vec3(9.,1.47,-5.32):
            i==6?vec3(15.81,1.4,-9.77):i==7?vec3(.5,1.52,-3.66):vec3(7.1,1.4,-9.6);
          vec3 delta=lamp-u;
          lamplight+=max(0.,1.-smoothstep(.02,15.,dot(delta,delta)))*1.42/(1.+.62*dot(delta,delta));
        }
      }
      vec4 mvPosition=viewMatrix*w;
      gl_Position=projectionMatrix*mvPosition;`)
    s.fragmentShader = uniforms + s.fragmentShader
      .replace('#include <shadowmap_pars_fragment>', '#include <shadowmap_pars_fragment>\n#include <shadowmask_pars_fragment>')
      .replace(/#include <lights_lambert_fragment>[\s\S]*?#include <opaque_fragment>/, `
      ${style === 'meadow' || style === 'water' ? '' : `
        // Whatever stands between the lens and the subject melts away.
        vec3 axis=focusPoint-cameraPosition, off=wp-cameraPosition;
        float span=length(axis), along=dot(off,axis)/span;
        float away=length(off-axis*(along/span))/max(.01,along);
        float melt=(1.-smoothstep(.19,.33,away))*(1.-smoothstep(span*${leaf ? '.9' : '.76'},span*${leaf ? '1.04' : '.9'},along))*smoothstep(-.55,.05,wp.y-focusPoint.y);
        ${leaf ? 'melt=max(melt,(1.-smoothstep(1.,2.1,length(wp-focusPoint)))*smoothstep(-.7,-.2,wp.y-focusPoint.y));' : ''}
        melt=max(melt,1.-smoothstep(1.9,3.7,along));
        // A low lens on Kai's street sees the whole miniature block as its subject.
        // Keep the toys and paving solid while full-size trees still yield to the lens.
        if(focusPoint.y<.8 && wp.y<1.24 && wp.x> -10.4 && wp.x< -4.8 &&
           wp.z> -6.2 && wp.z<5.3 && along>2.) melt=0.;
        // On a portrait of a landmark its near eave belongs to the subject.
        if(length(focusPoint.xz-beacon.xz)<.82 && length(wp.xz-beacon.xz)<2.02 && along>2.) melt=0.;
        if(melt>fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711,.005837))))+.004) discard;
      `}
      vec3 n=normalize((vec4(normal,0.)*viewMatrix).xyz);
      vec3 v=normalize(cameraPosition-wp);
      vec3 albedo=diffuseColor.rgb;
      ${style === 'silk' ? `
        vec2 mark=vec2((local.x-.37)*1.62,local.y);
        float a=atan(mark.x,mark.y);
        float star=1.-smoothstep(.195,.21,length(mark)*(1.-.32*cos(a*5.)));
        float seam=1.-smoothstep(.023,.026,abs(local.x-.067));
        albedo=mix(albedo,vec3(1.,.91,.61),max(star,seam));
        albedo*=.87+.19*sin(clock*4.188-local.x*5.);
      ` : ''}
      float shadow=getShadowMask();
      float cloud=sin(wp.x*.36-clock*.22+sin(wp.z*.6))+.68*sin(.48*wp.z+.1*clock);
      shadow*=1.-.36*smoothstep(.48,1.62,cloud);
      float nl=dot(n,sunDir);
      float lit=smoothstep(-.24,.96,nl)*shadow;
      float facing=clamp(dot(v,n),0.,1.);
      float edge=pow(1.-facing,3.);
      vec3 ambient=mix(vec3(.5,.25,.22),vec3(.61,.76,.94),.5+.5*n.y);
      ambient+=vec3(.23,.18,.13)*max(0.,dot(n,vec3(.45,.24,.82)));
      float puddle=0.;
      ${style === 'meadow' ? `
        float patchy=.5+.25*sin(3.*wp.x+sin(4.*wp.z))+.25*sin(3.6*wp.z+sin(2.4*wp.x));
        albedo*=mix(vec3(.8,.89,.81),vec3(1.28,1.16,1.22),patchy);
        float pool=sin(2.5*wp.x+sin(wp.z*3.))+sin(wp.z*3.7+sin(wp.x*2.));
        puddle=wet*smoothstep(2.05-wet*.84,2.09-wet*.84,pool);
      `: ''}
      ${grass || leaf ? `
        albedo*=mix(vec3(.49,.63,.52),vec3(1.27,1.16,.98),smoothstep(${grass ? '0.' : '-1.'},1.,height));
        lit+=.19*shadow;
      `: ''}
      ${style === 'crown' ? `
        // A broken stipple of overlapping leaf pairs, fixed to the bobbing crown.
        vec3 q=local*5.4;
        vec3 cell=floor(q);
        float h=fract(52.982*fract(dot(cell,vec3(.06711,.005837,.0713))));
        vec3 a=fract(q)-.5;
        vec3 ax=normalize(cross(normalize(local),vec3(.17,1.,.21)));
        vec3 ay=cross(normalize(local),ax);
        vec2 p=vec2(dot(a,ax),dot(a,ay));
        p.x+=.13-h*.26;
        p.y-=abs(p.x)*.65;
        float r=length(vec2((abs(p.x)-.147)*.83,p.y));
        float fleck=(1.-smoothstep(.09,.133,r))*(1.-smoothstep(.17,.38,abs(dot(a,local))));
        albedo*=1.+fleck*(h>.27?.23:-.19);
      ` : ''}
      vec3 skyLight=mix(vec3(.155,.201,.465),vec3(1.),day);
      vec3 direct=mix(vec3(1.22,.91,.49),vec3(1.8,.69,.22),gold);
      float sunPower=(.066+.87*day)*(1.-rain*.84);
      vec3 outgoingLight=albedo*(ambient*skyLight*mix(vec3(1.),vec3(.65,.78,.96),rain)+direct*lit*sunPower);
      float gloss=max(0.,dot(normalize(v+sunDir),n));
      outgoingLight+=vec3(1.,.83,.53)*shadow*sunPower*(pow(gloss,22.)*.055+edge*(.06+.7*max(0.,nl)));
      float lamps=max(.5*rain,1.-smoothstep(.12,.95,day));
      outgoingLight+=albedo*vec3(1.53,.607,.139)*lamplight*lamps;
      outgoingLight*=1.-wet*.20;
      outgoingLight+=skyLight*wet*(.48*pow(gloss,55.)+.16*edge);
      outgoingLight=mix(outgoingLight,vec3(.49,.7,.94)*skyLight,puddle*(.32+.46*edge));
      ${style === 'glaze' ? `
        outgoingLight+=skyLight*vec3(1.,.88,.76)*(.55*pow(max(0.,dot(n,normalize(vec3(-.48,.68,.62)))),48.)+.24*edge);
      `: ''}
      ${style === 'petals' ? 'outgoingLight=outgoingLight/(1.+.58*outgoingLight);' : ''}
      ${style === 'glow' ? 'outgoingLight=albedo*(.69+.37*max(0.,n.y)+.38*facing);' : ''}
      ${style === 'window' ? 'outgoingLight=mix(outgoingLight,vec3(1.8,.84,.14),max(rain*.73,1.-smoothstep(.12,.85,day)));' : ''}
      ${style === 'ghost' ? 'outgoingLight=vec3(.76,1.,1.); diffuseColor.a=.08+.75*pow(1.-facing,1.6);' : ''}
      ${style === 'water' || style === 'splash' ? `
        float stream=1.-smoothstep(.4,1.,abs(wp.z+13.5));
        vec2 uv=wp.xz-vec2(clock*.51*stream,0.);
        float w=sin(4.*uv.x+2.0944*clock+sin(6.*uv.y))+sin(uv.y*16.+clock*1.6755+sin(uv.x*5.));
        float glint=smoothstep(1.73,1.98,w);
        float ripples=.5+.5*sin(10.*uv.y+clock+sin(3.*uv.x+clock)+w*.45);
        outgoingLight=(albedo*(.78+.12*w+.13*ripples)*(.59+.41*shadow)+glint*.77+edge*.29)*skyLight;
        outgoingLight+=vec3(1.,.59,.19)*lamps*lamplight*ripples;
        outgoingLight+=skyLight*gold*vec3(.86,.46,.17)*pow(gloss,8.)*ripples;
      `: ''}
      float dist=length(cameraPosition-wp);
      float haze=1.-exp(-(.025+.016*rain)*max(0.,dist-focalLength*.96-1.8));
      vec3 mist=mix(vec3(.139,.126,.314),mix(vec3(1.,.9,.68),vec3(1.,.56,.28),gold),day);
      outgoingLight=mix(outgoingLight,mix(mist,vec3(.49,.67,.8)*skyLight,rain),haze);
      outgoingLight=min(outgoingLight,vec3(.78))+.22*(1.-exp(-max(vec3(0.),outgoingLight-.78)*4.55));
      #include <opaque_fragment>`)
  }
  cache.set(key, m)
  return m
}

// Public helper for rigid subassemblies. Leave controllers and transparent layers intact.
export function batch(parent: T.Object3D) {
  parent.updateWorldMatrix(true, true)
  const inv = parent.matrixWorld.clone().invert(), sets = new Map<string, T.Mesh<T.BufferGeometry, T.MeshLambertMaterial>[]>()
  parent.traverseVisible(obj => {
    const o = obj as T.Mesh<T.BufferGeometry, T.MeshLambertMaterial>
    if (!o.isMesh || o.children.length || obj instanceof T.InstancedMesh || !o.material.isMeshLambertMaterial || o.material.transparent || !o.visible) return
    const key = o.geometry.uuid + o.material.name + o.castShadow + o.receiveShadow
    if (!sets.has(key)) sets.set(key, [])
    sets.get(key)!.push(o)
  })
  for (const set of sets.values()) {
    if (set.length < 2) continue
    const first = set[0], m = new T.InstancedMesh(first.geometry, paint(white, first.material.name), set.length)
    m.castShadow = first.castShadow
    m.receiveShadow = first.receiveShadow
    const mat = new T.Matrix4()
    set.forEach((o, i) => {
      m.setMatrixAt(i, mat.multiplyMatrices(inv, o.matrixWorld))
      m.setColorAt(i, o.material.color)
      o.removeFromParent()
    })
    parent.add(m)
  }
  return parent
}
