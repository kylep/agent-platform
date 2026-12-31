import * as T from 'three'
import { air } from './paint'

const vertexShader = `varying vec2 st;
void main(){st=uv;gl_Position=vec4(position.xy,0.,1.);}`
const finish = `
  varying vec2 st;
  uniform sampler2D picture,depth,bloom;
  uniform vec2 pixel,clipPlanes;
  uniform float focalLength,day,gold,rain;
  float zAt(vec2 uv){
    return clipPlanes.x*clipPlanes.y/mix(clipPlanes.y,clipPlanes.x,texture2D(depth,uv).x);
  }
  void main(){
    float z=zAt(st);
    float noise=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711,.005837))));
    float radius=clamp((abs(1.-focalLength/z)-.14)*14.,0.,10.);
    vec2 dir=vec2(cos(noise*6.28),sin(noise*6.28));
    vec3 col=texture2D(picture,st).rgb;
    mat2 turn=mat2(-.737,.676,-.676,-.737);
    float weight=1.,occ=0.;
    for(int i=0;i<12;i++){
      dir=turn*dir;
      float f=(float(i)+noise+.5)/12.;
      // Share the depth taps for occlusion and edge-aware defocus.
      float r=radius>.42?radius*sqrt(f):f*14.;
      vec2 offset=pixel*dir*r;
      float dz=z-zAt(st+offset);
      occ+=smoothstep(.004,.025,dz-r*z*.00062)*(1.-smoothstep(.07,.36,dz));
      if(radius>.42){
        float w=smoothstep(-.32,-.10,-dz/z);
        col+=texture2D(picture,st+offset).rgb*w;
        weight+=w;
      }
    }
    col/=weight;
    col*=max(vec3(.32),1.-occ*vec3(.036,.045,.051));
    vec2 q=st-.5;
    col*=1.03-.48*dot(q,q);
    col+=texture2D(bloom,st).rgb*mix(.49,.19,day);
    col+=vec3(1.,.57,.21)*(.09+.13*gold)*day*(1.-rain)*pow(max(0.,st.y-st.x*.55),3.);
    col=min(col,vec3(.70))+.30*(1.-exp(-max(vec3(0.),col-.70)*3.34));
    col=pow(col,vec3(1.043,1.06,1.055));
    gl_FragColor=vec4(col,1.);
    #include <colorspace_fragment>
    gl_FragColor.rgb+=(noise-.5)*.012;
  }`

export function createStage(canvas: HTMLCanvasElement) {
  const renderer = new T.WebGLRenderer({ canvas, powerPreference: 'high-performance' })
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = T.PCFShadowMap
  renderer.info.autoReset = false
  const camera = new T.PerspectiveCamera(30, 1, .15, 200)
  const scene = new T.Scene()
  const target = new T.WebGLRenderTarget(1, 1, { colorSpace: T.SRGBColorSpace, samples: 4, depthTexture: new T.DepthTexture(1, 1) })
  const down = new T.WebGLRenderTarget(1, 1, { depthBuffer: false })
  const blur = new T.WebGLRenderTarget(1, 1, { depthBuffer: false })
  const screen = new T.Scene(), ortho = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1)
  const pixel = { value: new T.Vector2() }, clipPlanes = { value: new T.Vector2() }
  const post = new T.ShaderMaterial({ uniforms: { ...air, pixel, clipPlanes, picture: { value: target.texture }, depth: { value: target.depthTexture }, bloom: { value: blur.texture } }, vertexShader, fragmentShader: finish })
  const filter = new T.ShaderMaterial({
    uniforms: { picture: { value: target.texture }, pixel, bright: { value: true } }, vertexShader,
    fragmentShader: `varying vec2 st;uniform vec2 pixel;uniform sampler2D picture;uniform bool bright;
      void main(){
        vec3 sum=vec3(0.);
        for(int i=-2;i<=2;i++) for(int j=-2;j<=2;j++){
          vec3 col=texture2D(picture,st+pixel*vec2(float(i),float(j))*(bright?2.:6.)).rgb;
          if(bright) col*=smoothstep(.69,.99,col.r)*smoothstep(.37,.89,col.g);
          sum+=col;
        }
        gl_FragColor=vec4(sum*.04,1.);
      }`})
  const quad = new T.Mesh(new T.PlaneGeometry(2, 2), post)
  screen.add(quad)
  let w = 0, h = 0
  function resize(width = canvas.clientWidth || innerWidth, height = canvas.clientHeight || innerHeight) {
    const scale = Math.min(1, Math.sqrt(2073600 / (width * height)))
    w = width; h = height
    const x = Math.round(w * scale), y = Math.round(h * scale)
    renderer.setSize(x, y, false)
    target.setSize(x, y)
    down.setSize(Math.ceil(x / 6), Math.ceil(y / 6))
    blur.setSize(down.width, down.height)
    pixel.value.set(h / w / 900, 1 / 900)
    camera.aspect = w / h
    camera.updateProjectionMatrix()
  }
  resize()
  function render(focus: T.Vector3, dt: number) {
    if (canvas.clientWidth && canvas.clientHeight && (w !== canvas.clientWidth || h !== canvas.clientHeight)) resize()
    air.focusPoint.value.copy(focus)
    air.focalLength.value = camera.position.distanceTo(focus)
    clipPlanes.value.set(camera.near, camera.far)
    camera.updateMatrixWorld()
    for (let i = 0; i < scene.children.length; i++) scene.children[i].userData.prepare?.(camera, focus, dt)
    renderer.info.reset()
    renderer.setRenderTarget(target); renderer.render(scene, camera)
    quad.material = filter
    filter.uniforms.picture.value = target.texture; filter.uniforms.bright.value = true
    renderer.setRenderTarget(down); renderer.render(screen, ortho)
    filter.uniforms.picture.value = down.texture; filter.uniforms.bright.value = false
    renderer.setRenderTarget(blur); renderer.render(screen, ortho)
    quad.material = post
    renderer.setRenderTarget(null); renderer.render(screen, ortho)
  }
  function dispose() {
    target.dispose(); down.dispose(); blur.dispose(); post.dispose(); filter.dispose()
    quad.geometry.dispose(); renderer.dispose()
  }
  return { renderer, camera, scene, render, resize, dispose }
}

export function sky() {
  return new T.Mesh(new T.SphereGeometry(145, 32, 16), new T.ShaderMaterial({
    uniforms: air, side: T.BackSide, depthWrite: false,
    vertexShader: `varying vec3 ray;
      void main(){ray=position; gl_Position=projectionMatrix*viewMatrix*vec4(position+cameraPosition,1.);}`,
    fragmentShader: `varying vec3 ray;
      uniform float day,gold,rain,wet,fete;
      void main(){
        vec3 d=normalize(ray);
        vec3 col=mix(mix(vec3(1.,.94,.69),vec3(1.,.54,.24),gold),vec3(.17,.67,1.),smoothstep(-.06,.34,d.y));
        float sun=max(0.,dot(d,normalize(vec3(-.51,.17,-1.))));
        col+=vec3(.48,.26,.04)*pow(sun,9.);
        col=mix(vec3(.018,.055,.175)+vec3(.08,.12,.2)*(1.-smoothstep(0.,.25,d.y)),col,day);
        col=mix(col,vec3(.46,.64,.75)*(.22+.78*day),rain);
        vec3 dusk=mix(vec3(.72,.27,.29),vec3(.105,.076,.29),smoothstep(-.06,.21,d.y));
        dusk=mix(dusk,vec3(.019,.03,.13),smoothstep(.17,.61,d.y));
        col=mix(col,dusk,fete*(1.-day)*.92);
        float a=length(vec2(dot(d,vec3(.94,0.,.34)),d.y+.125));
        vec3 band=.5+.5*cos((a-.456)*78.+vec3(0.,2.,4.));
        col=mix(col,.22+.76*band,day*(1.-rain)*smoothstep(.07,.48,wet)*.44*
          (1.-smoothstep(.025,.046,abs(a-.454)))*smoothstep(.06,.21,d.y));
        gl_FragColor=vec4(col,1.);
        #include <colorspace_fragment>
      }`
  }))
}
