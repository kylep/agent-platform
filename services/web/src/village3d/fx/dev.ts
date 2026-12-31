// The effects gallery, for looking at one thing at one moment:
//   ?view=icons                      every picture, large and at 48 px
//   ?view=cues&cue=built&t=0.6       one cue at a fixed time
//   ?view=cues&cue=a,b&t=0.1,0.5     a sheet: a row per cue, a column per time
//   ?view=moods&t=0.1,2,12           the three moods
//   ?view=flags | crowd | rain | sleep
//   ?view=live                       everything in motion, with sound on click
//   ?view=cost                       draw calls and timings, logged as JSON
//   ?view=sound                      renders the sounds offline, logged as JSON
import {
  CapsuleGeometry, Color, DirectionalLight, Fog, Group, HemisphereLight, Mesh, MeshStandardMaterial, PCFShadowMap,
  PerspectiveCamera, PlaneGeometry, Scene, SphereGeometry, BoxGeometry, ConeGeometry, Vector3, WebGLRenderer,
} from "three";
import type { ActorView, Cue, Icon, SceneModel } from "../types";
import { createFx } from "./index";
import { ATLAS_GRID, ICON_NAMES, drawAtlas } from "./icons";
import { C, css } from "./palette";
import { Sound } from "./sound";

const q = new URLSearchParams(location.search);
const view = q.get("view") ?? "live";
const nums = (key: string, d: string) => (q.get(key) ?? d).split(",").map(Number);
const CUES: Cue["type"][] = [
  "pickup", "drop", "piece_placed", "project_started", "built", "harvest", "ripe", "planted", "meet", "talk", "invite",
  "accepted", "declined", "blocked", "failed", "refused", "guess", "guess_right", "guess_wrong", "idea", "tool_broken",
  "repaired", "wish", "wish_granted", "gift", "prize", "act", "party", "rain_soon", "rain_start", "rain_stop", "moment", "open", "close",
];
const done = () => { document.title = "ready"; };

function icons() {
  const W = 1500, cols = 10, cw = W / cols, ch = 196, rows = Math.ceil(ICON_NAMES.length / cols);
  const cv = document.createElement("canvas"), dpr = devicePixelRatio;
  cv.width = W * dpr; cv.height = rows * ch * dpr;
  cv.style.width = W + "px";
  document.body.append(cv);
  const g = cv.getContext("2d")!;
  g.scale(dpr, dpr);
  g.fillStyle = css(C.grass);
  g.fillRect(0, 0, W, rows * ch);
  g.imageSmoothingQuality = "high";
  const a = drawAtlas(), size = a.width / ATLAS_GRID;
  ICON_NAMES.forEach((_, i) => {
    const x = (i % cols) * cw + 6, y = Math.floor(i / cols) * ch + 6;
    g.fillStyle = css(C.white);
    g.beginPath(); g.roundRect(x, y, cw - 12, ch - 12, 26); g.fill();
    const sx = (i % ATLAS_GRID) * size, sy = Math.floor(i / ATLAS_GRID) * size;
    g.drawImage(a, sx, sy, size, size, x + 7, y - 2, 124, 124);
    g.drawImage(a, sx, sy, size, size, x + 45, y + 124, 48, 48);
  });
  done();
}

function stage() {
  const renderer = new WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(devicePixelRatio);
  renderer.setSize(innerWidth, innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;
  document.body.append(renderer.domElement);
  const scene = new Scene();
  scene.background = new Color(C.haze);
  scene.fog = new Fog(C.haze, 30, 70);
  scene.add(new HemisphereLight(C.white, C.grass, 2.1));
  const sun = new DirectionalLight(C.cream, 2.6);
  sun.position.set(-6, 12, 7);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -14, right: 14, top: 14, bottom: -14 });
  scene.add(sun);
  const lawn = new Mesh(new PlaneGeometry(160, 160).rotateX(-Math.PI / 2), new MeshStandardMaterial({ color: C.grass, roughness: 1 }));
  lawn.receiveShadow = true;
  scene.add(lawn);
  const camera = new PerspectiveCamera(32, innerWidth / innerHeight, 0.1, 200);
  const props = new Group();
  scene.add(props);
  const fx = createFx({ ground: { heightAt: () => 0 }, water: [{ x: 8, z: 0 }] });
  scene.add(fx.root);
  const doll = (color: number) => {
    const g = new Group();
    const mat = new MeshStandardMaterial({ color, roughness: 0.6 }), skin = new MeshStandardMaterial({ color: C.woodLight, roughness: 0.6 });
    const body = new Mesh(new CapsuleGeometry(0.24, 0.3, 6, 16), mat); body.position.y = 0.42;
    const head = new Mesh(new SphereGeometry(0.38, 24, 18), skin); head.position.y = 1.08;
    const ink = new MeshStandardMaterial({ color: C.ink });
    for (const s of [-1, 1]) { const e = new Mesh(new SphereGeometry(0.05, 10, 8), ink); e.position.set(s * 0.14, 1.1, 0.35); g.add(e); }
    g.add(body, head);
    g.traverse((o) => { o.castShadow = true; });
    return g;
  };
  const house = () => {
    const g = new Group();
    const wall = new Mesh(new BoxGeometry(1.7, 1.2, 1.3), new MeshStandardMaterial({ color: C.cream })); wall.position.y = 0.6;
    const roof = new Mesh(new ConeGeometry(1.45, 1, 4).rotateY(Math.PI / 4), new MeshStandardMaterial({ color: C.red })); roof.position.y = 1.7;
    g.add(wall, roof);
    g.traverse((o) => { o.castShadow = true; });
    return g;
  };
  return { renderer, scene, camera, props, fx, doll, house };
}
type Stage = ReturnType<typeof stage>;

const actor = (id: string, x: number, z: number, want: ActorView["want"] = null): ActorView => ({
  id, kind: "character", x, z, heading: 0, speed: 0, motion: "idle", emotion: "neutral", carry: null, want, lookAt: null, asleep: false,
});
const model = (actors: ActorView[]): SceneModel => ({
  time: 0, actors, objects: [], loose: [], sources: [], flags: [], paths: [], bridge: false, raining: false, wetness: 0, act: "middle", live: true, cues: [],
});
const COLOURS = [C.blue, C.red, C.leaf, C.violet, C.orange, C.teal, C.pink, C.navy];

interface Shot { label: string; actors: ActorView[]; look: number; dist: number; house?: boolean; tick: (m: SceneModel, t: number) => void }

/** Plays a shot from its beginning to `t`, then draws it in one cell. */
function render(s: Stage, shot: Shot, t: number, x: number, y: number, w: number, h: number, step = 1 / 60) {
  const { fx, camera, renderer, scene, props } = s;
  const T0 = 100;
  props.clear();
  const heads = new Map<string, Vector3>();
  shot.actors.forEach((a, i) => {
    const d = s.doll(COLOURS[i % COLOURS.length]);
    d.position.set(a.x, 0, a.z);
    props.add(d);
    heads.set(a.id, new Vector3(a.x, 1.5, a.z));
  });
  if (shot.house) props.add(s.house());
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  const lookY = shot.look;
  camera.position.set(0, lookY + shot.dist * 0.42, shot.dist);
  camera.lookAt(0, lookY, 0);
  const m = model(shot.actors);
  const headOf = (id: string) => heads.get(id) ?? null;
  fx.reset();
  renderer.setViewport(x, y, w, h);
  renderer.setScissor(x, y, w, h);
  renderer.setScissorTest(true);
  // One hidden frame tells the bubbles how large the view is.
  m.time = T0 - 0.5;
  fx.update(0, m, camera, headOf);
  renderer.render(scene, camera);
  fx.overlay.children[0].onBeforeRender(renderer, scene, camera, undefined as never, undefined as never, undefined as never);
  const n = Math.max(1, Math.round(t / step));
  for (let i = 0; i <= n; i++) {
    m.time = T0 + (i / n) * t;
    m.cues = [];
    shot.tick(m, (i / n) * t);
    fx.update(i ? t / n : 0, m, camera, headOf);
  }
  renderer.render(scene, camera);
}

function label(text: string, x: number, y: number) {
  const d = document.createElement("div");
  d.textContent = text;
  Object.assign(d.style, { position: "absolute", left: x + 8 + "px", top: y + 6 + "px", font: "600 12px system-ui", color: css(C.ink), opacity: "0.7" });
  document.body.append(d);
}

function sheet(shots: Shot[], times: number[]) {
  const s = stage();
  // A single shot may wrap over several rows: &cols=4
  const cols = Number(q.get("cols") ?? times.length), rows = shots.length * Math.ceil(times.length / cols);
  const w = Math.floor(innerWidth / cols), h = Math.floor(innerHeight / rows);
  shots.forEach((shot, k) => times.forEach((t, i) => {
    const c = i % cols, r = k * Math.ceil(times.length / cols) + Math.floor(i / cols);
    render(s, shot, t, c * w, innerHeight - (r + 1) * h, w, h);
    label(`${shot.label}  ${t}s`, c * w, r * h);
  }));
  s.renderer.getContext().finish();
  if (q.has("hash")) {
    // The same moment reached with different frame rates must look the same.
    const gl = s.renderer.getContext(), W = gl.drawingBufferWidth, H = gl.drawingBufferHeight;
    const grab = (step: number) => {
      render(s, shots[0], times[0], 0, 0, innerWidth, innerHeight, step);
      const px = new Uint8Array(W * H * 4);
      gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px);
      return px;
    };
    const a = grab(1 / 60);
    for (const step of [1 / 60, 1 / 144, 1 / 30]) {
      const b = grab(step);
      let differ = 0;
      for (let i = 0; i < a.length; i += 4) if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 6) differ++;
      console.log(`${shots[0].label} at ${times[0]}s, ${Math.round(1 / step)} fps: ${differ} of ${W * H} pixels differ`);
    }
  }
  done();
}

const cueShot = (type: Cue["type"]): Shot => {
  const big = type === "built" || type === "rain_stop" || ["open", "prize", "act", "party"].includes(type) || type === "wish_granted" || type === "project_started";
  const icon: Icon | undefined = type === "built" || type === "project_started" ? "shelter" : ["pickup", "drop", "piece_placed"].includes(type) ? "wood" : undefined;
  const pair = ["gift", "meet", "talk", "invite", "accepted", "declined"].includes(type);
  const actors = type === "built" ? [actor("pai", -2.2, 0.6), actor("olu", 2.2, 0.6)] : pair ? [actor("pai", type === "gift" ? -1.5 : -0.6, 0), actor("olu", type === "gift" ? 1.5 : 0.6, 0)] : [actor("pai", 0, 0)];
  const own = ["prize", "pickup", "drop", "piece_placed", "planted", "harvest", "ripe", "guess", "guess_right", "guess_wrong", "repaired"].includes(type);
  if (own) actors[0].x = -0.8;
  return {
    label: type, actors, look: type === "built" ? 2.9 : big ? 2 : 1.2, dist: type === "built" ? 15 : big ? 12 : 8, house: type === "built",
    tick: (m, t) => {
      if (t === 0) m.cues = [{ type, at: m.time, actor: "pai", other: pair ? "olu" : null, icon, x: type === "meet" ? 0 : own ? 0.4 : type === "built" ? 0 : actors[0].x, z: own ? 0.5 : 0, interest: 1 }];
    },
  };
};

const moodShots = (): Shot[] => (["want", "waiting", "talking"] as const).map((mood) => ({
  label: mood, actors: [actor("pai", 0, 0, null)], look: 1.5, dist: 7,
  tick: (m) => { m.actors[0].want ??= { icon: mood === "want" ? "bench" : mood === "waiting" ? "wood" : "carrot", mood }; },
}));

const flagShots = (): Shot[] => (["waiting", "right", "wrong"] as const).map((state) => ({
  label: "flag " + state, actors: [], look: 0.6, dist: 9,
  tick: (m, t) => {
    const ids = ["a1", "b22", "c3"];
    if (!m.flags.length) m.flags = ids.map((id, i) => ({ id, actor: ["pai", "olu", "kai"][i], x: (i - 1) * 1.35 - 0.2, z: 0, state: "waiting" }));
    if (t > 1) for (const f of m.flags) f.state = state;
  },
}));

const crowdShot = (gap: number): Shot => ({
  label: "crowd " + gap, look: 1.4, dist: 13,
  actors: ["pai", "olu", "kai", "moss", "fern", "bram"].map((id, i) => actor(id, (i - 2.5) * gap, (i % 2) * 0.8 - 0.4,
    { icon: (["wood", "heart", "bench", "hourglass", "carrot", "rope"] as const)[i], mood: (["want", "talking", "want", "waiting", "talking", "waiting"] as const)[i] })),
  tick: (m, t) => { if (t === 0) m.cues = [{ type: "idea", at: m.time + 0.5, actor: "kai", x: 0, z: 0, interest: 1 }]; },
});
const rainShot = (): Shot => ({
  label: "rain", actors: [actor("pai", -1, 0), actor("olu", 2, -2)], look: 1, dist: 14,
  tick: (m, t) => { m.raining = t > 0.1; m.wetness = 1; },
});
const sleepShot = (): Shot => ({
  label: "sleep", actors: [actor("pai", 0, 0)], look: 1.4, dist: 7,
  tick: (m) => { m.actors[0].asleep = true; },
});

/** A busy scene that never repeats itself quickly. */
function busy(m: SceneModel, t: number, state: { n: number }) {
  m.cues = [];
  const n = Math.floor(t / 1.6);
  if (n !== state.n) {
    state.n = n;
    const type = CUES[n % CUES.length], a = m.actors[n % 3];
    const icon: Icon = type === "built" ? "shelter" : "wood";
    m.cues = [{ type, at: m.time, actor: a.id, other: m.actors[(n + 1) % 3].id, icon, x: a.x + 0.8, z: a.z + 0.5, interest: 1 }];
    m.raining = Math.floor(t / 20) % 2 === 1;
    m.flags = m.actors.slice(0, 3).map((b, i) => ({ id: "f" + i + Math.floor(n / 9), actor: b.id, x: -3 + i * 3, z: 2.2, state: n % 9 < 5 ? "waiting" : i % 2 ? "wrong" : "right" }));
  }
}
const cast = () => {
  const a = ["pai", "olu", "kai", "moss", "fern"].map((id, i) => actor(id, (i - 2) * 1.7, i % 2 ? -1 : 0.3,
    { icon: (["wood", "heart", "bench", "stone", "carrot"] as const)[i], mood: (["want", "talking", "want", "waiting", "talking"] as const)[i] }));
  a[4].motion = "run"; a[4].speed = 3;
  return a;
};

function live() {
  const s = stage(), m = model(cast()), heads = new Map<string, Vector3>(), state = { n: -1 };
  const dolls = m.actors.map((a, i) => { const d = s.doll(COLOURS[i]); s.props.add(d); heads.set(a.id, new Vector3()); return d; });
  s.camera.position.set(0, 7, 15);
  s.camera.lookAt(0, 1.2, 0);
  let prev = performance.now();
  const start = prev;
  addEventListener("click", () => void s.fx.sound.enable());
  s.renderer.setAnimationLoop(() => {
    const t = performance.now(), dt = Math.min((t - prev) / 1000, 0.1);
    prev = t;
    m.time = 100 + (t - start) / 1000;
    const r = m.actors[4];
    r.x = Math.sin(m.time * 0.8) * 4; r.z = 2 + Math.cos(m.time * 0.8) * 1.6; r.heading = m.time * 0.8 + Math.PI / 2;
    m.actors.forEach((a, i) => { dolls[i].position.set(a.x, 0, a.z); heads.get(a.id)!.set(a.x, 1.5, a.z); });
    busy(m, m.time - 100, state);
    s.fx.update(dt, m, s.camera, (id) => heads.get(id) ?? null);
    s.renderer.render(s.scene, s.camera);
  });
  done();
}

/** Everything at once: what does a frame cost, and what does it allocate? */
function cost() {
  const s = stage(), gl = s.renderer.getContext() as WebGL2RenderingContext;
  const m = model(cast()), head = new Vector3(0, 1.5, 0), state = { n: -1 };
  const headOf = (id: string) => { const a = m.actors.find((v) => v.id === id)!; return head.set(a.x, 1.5, a.z); };
  s.camera.position.set(0, 7, 15);
  s.camera.lookAt(0, 1.2, 0);
  const only = new Scene();
  only.add(s.fx.root);
  // &only=particles leaves one part on, &only=none measures an empty frame.
  const part = q.get("only");
  if (part) s.fx.root.children.forEach((c, i) => c.layers.set(["flags", "rain", "particles"][i] === part ? 0 : 5));
  if (part && part !== "bubbles") s.fx.overlay.children[0].layers.set(5);
  const ext = gl.getExtension("EXT_disjoint_timer_query_webgl2") as { TIME_ELAPSED_EXT: number } | null;
  const cpu: number[] = [], sub: number[] = [], queries: WebGLQuery[] = [];
  let calls = 0;
  const off: WebGLQuery[] = [];
  // Every other frame draws nothing, so the timer's own overhead and whatever
  // else the machine is doing can be taken away.
  const frame = (i: number) => {
    m.time = 100 + i / 60;
    busy(m, i / 60, state);
    m.raining = true;
    if (i % Number(q.get("every") ?? 240) === 0) m.cues = [{ type: (q.get("cue") ?? "built") as Cue["type"], at: m.time, actor: null, icon: "shelter", x: 0, z: 0, interest: 1 }];
    const a = performance.now();
    s.fx.update(1 / 60, m, s.camera, headOf);
    const b = performance.now(), idle = i % 2 === 1;
    only.visible = !idle;
    const query = ext ? gl.createQuery() : null;
    if (query) gl.beginQuery(ext!.TIME_ELAPSED_EXT, query);
    s.renderer.render(only, s.camera);
    if (query) { gl.endQuery(ext!.TIME_ELAPSED_EXT); (idle ? off : queries).push(query); }
    cpu.push(b - a);
    if (!idle) sub.push(performance.now() - b);
    calls = Math.max(calls, s.renderer.info.render.calls);
  };
  let i = 0;
  const run = () => {
    frame(i++);
    if (i < 1200) { requestAnimationFrame(run); return; }
    setTimeout(() => {
      const mean = (a: number[]) => +(a.slice(120).reduce((x, y) => x + y, 0) / (a.length - 120)).toFixed(3);
      const top = (a: number[]) => +a.slice(120).sort((x, y) => x - y)[Math.floor((a.length - 120) * 0.99)].toFixed(3);
      const read = (l: WebGLQuery[]) => {
        const v = l.filter((g) => gl.getQueryParameter(g, gl.QUERY_RESULT_AVAILABLE)).map((g) => gl.getQueryParameter(g, gl.QUERY_RESULT) / 1e6).sort((x, y) => x - y);
        return [0.1, 0.25, 0.5, 0.9].map((p) => +(v[Math.floor(v.length * p)] ?? NaN).toFixed(3));
      };
      console.log(JSON.stringify({
        gpuName: gl.getParameter(gl.getExtension("WEBGL_debug_renderer_info")?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER), size: [innerWidth * devicePixelRatio, innerHeight * devicePixelRatio], calls,
        updateMs: { mean: mean(cpu), p99: top(cpu) }, submitMs: { mean: mean(sub), p99: top(sub) },
        gpuMsAtP10P25P50P90: ext ? { on: read(queries), off: read(off) } : "no timer",
      }));
      done();
    }, 800);
  };
  run();
}

/** Runs half a minute of village through the real sound code, offline. */
async function mix(only: string, seconds: number, shapes = false) {
  const rate = 44100, ctx = new OfflineAudioContext(2, rate * seconds, rate);
  const s = new Sound([-28, -20, -12, -4, 4, 12, 20, 28].map((x) => ({ x, z: -13.5 })).concat([{ x: 16.5, z: -4.5 }]));
  s.attach(ctx);
  if (shapes) {
    // Swap every oscillator and noise loop for a steady 1, so what comes out is
    // the volume envelopes alone and any step in them is an audible click.
    const inside = s as unknown as Record<string, { gain: AudioNode; osc?: AudioNode; filter?: AudioNode; f1?: AudioNode; f2?: AudioNode }[]>;
    const one = ctx.createConstantSource();
    one.start();
    for (const pool of ["sines", "tris", "hisses", "voices"]) for (const o of inside[pool]) {
      for (const node of [o.osc, o.filter, o.f1, o.f2]) node?.disconnect();
      one.connect(o.gain);
    }
  }
  const single = only.startsWith("cue:") ? only.slice(4) as Cue["type"] : null;
  const has = (k: string) => only === "all" || only === k || (only === "day" && k !== "party" && k !== "rain");
  const m = model([]), cam = new PerspectiveCamera(30, 1.7, 0.1, 100), partyAt = only === "party" ? 1 : 24;
  m.live = has("birds");
  if (!has("water")) Object.assign(s, { waterAt: [] });
  cam.position.set(0, 6, 12); cam.lookAt(0, 0.5, 0); cam.updateMatrixWorld();
  const who = ["pai", "olu", "kai", "moss"], cues = CUES.filter((c) => !["party", "rain_start", "rain_stop", "talk"].includes(c));
  let n = 0, fired = 0;
  const step = () => {
    const t = n / 60;
    m.time = 100 + t;
    if (has("voices")) who.forEach((id, i) => { if (n % 42 === i * 9) s.syllable(id, i - 2, 0, Math.floor(n / 42)); });
    if (has("steps") && n % 18 === 0) s.step(actor("pai", 1, 1), n % 36 === 0, 0);
    if (has("steps") && n % 13 === 0) { const r = actor("olu", -2, 0); r.motion = "run"; s.step(r, n % 26 === 0, 0); }
    if (has("cues") && t < 24 && n % 48 === 20) s.cue({ type: cues[fired++ % cues.length], at: m.time, actor: null, x: 1, z: 0, interest: 1 });
    if (has("party")) {
      if (n === partyAt * 60) s.cue({ type: "party", at: m.time, actor: null, x: 0, z: 0, interest: 1 });
      const p = t - partyAt;
      if (p > 1 && p < 19 && n % (p > 16 ? 15 : 45) === 0) s.rocket(Math.sin(n) * 5, -4, 0.5, n);
    }
    if (single && n === 6) s.cue({ type: single, at: m.time, actor: null, x: 0, z: 0, interest: 1 });
    s.update(m, cam, only === "rain" || (only === "all" && t > 12 && t < 20) ? 1 : 0);
    n++;
  };
  const tick = (at: number) => { if (at < seconds - 0.05) void ctx.suspend(at).then(() => { step(); tick(at + 1 / 60); void ctx.resume(); }); };
  step();
  tick(1 / 60);
  return ctx.startRendering();
}
async function sound() {
  const seconds = Number(q.get("s") ?? 12), rate = 44100, out: Record<string, unknown> = {};
  for (const only of (q.get("stem") ?? "birds,water,rain,steps,voices,cues,party,all," + CUES.map((c) => "cue:" + c).join(",")).split(",")) {
    const long = only === "all" ? 46 : only === "party" ? 24 : only === "cues" ? 24 : only.startsWith("cue:") ? 4 : seconds;
    const buf = await mix(only, long), l = buf.getChannelData(0), r = buf.getChannelData(1);
    let peak = 0, sum = 0, clipped = 0, dc = 0, step = 0, stepAt = 0;
    for (let i = 1; i < l.length; i++) {
      const v = Math.max(Math.abs(l[i]), Math.abs(r[i]));
      if (v > peak) peak = v;
      if (v >= 0.999) clipped++;
      sum += (l[i] * l[i] + r[i] * r[i]) / 2; dc += l[i];
    }
    const e = (await mix(only, long, true)).getChannelData(0);
    for (let i = 1; i < e.length; i++) if (Math.abs(e[i] - e[i - 1]) > step) { step = Math.abs(e[i] - e[i - 1]); stepAt = i / rate; }
    out[only] = { peakDb: +(20 * Math.log10(peak)).toFixed(1), rmsDb: +(10 * Math.log10(sum / l.length)).toFixed(1), clipped, dc: +(dc / l.length).toFixed(5), biggestStep: +step.toFixed(4), stepAt: +stepAt.toFixed(3) };
    if (q.has("wav")) {
      const pcm = new Int16Array(l.length * 2);
      for (let i = 0; i < l.length; i++) { pcm[2 * i] = Math.max(-1, Math.min(1, l[i])) * 32767; pcm[2 * i + 1] = Math.max(-1, Math.min(1, r[i])) * 32767; }
      (window as unknown as Record<string, unknown>).__pcm = pcm;
    }
  }
  console.log(Object.entries(out).map(([k, v]) => k + " " + JSON.stringify(v)).join("\n"));
  done();
}

const wanted = (q.get("cue") ?? CUES.join(",")).split(",") as Cue["type"][];
switch (view) {
  case "icons": icons(); break;
  case "cues": sheet(wanted.map(cueShot), nums("t", "0.08,0.25,0.5,0.9")); break;
  case "moods": sheet(moodShots(), nums("t", "0.06,0.14,0.3,3,13.2")); break;
  case "flags": sheet(flagShots(), nums("t", "0.12,0.6,1.25,1.5,1.75,3")); break;
  case "crowd": sheet([crowdShot(0.55), crowdShot(1.5)], nums("t", "1.2,1.9")); break;
  case "rain": sheet([rainShot()], nums("t", "4")); break;
  case "sleep": sheet([sleepShot()], nums("t", "3")); break;
  case "cost": cost(); break;
  case "sound": void sound(); break;
  default: live();
}
