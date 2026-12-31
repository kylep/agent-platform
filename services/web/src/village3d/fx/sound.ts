// The village's sound, all synthesised. A fixed set of oscillators and noise
// loops runs for as long as sound is on; playing something only schedules
// their volumes and pitches, so nothing is created while the village runs.
import type { PerspectiveCamera, Vector3 } from "three";
import type { ActorView, Cue, SceneModel } from "../types";
import { clamp, hash, hashString } from "./util";

const SINES = 14, TRIS = 8, NOISES = 8, VOICES = 5;

interface Tone { osc: OscillatorNode; gain: GainNode; pan: StereoPannerNode }
interface Hiss { filter: BiquadFilterNode; gain: GainNode; pan: StereoPannerNode }
interface Voice { osc: OscillatorNode; f1: BiquadFilterNode; f2: BiquadFilterNode; gain: GainNode; pan: StereoPannerNode }

// Vowels as pairs of formants: ah, ee, oh, eh, oo.
const VOWELS = [[800, 1250], [330, 2300], [520, 900], [580, 1850], [340, 800]] as const;
/** Semitones for each speaker in turn, far enough apart to tell by ear. */
const PITCH = [5, -2, 11, 1, 15, 8, -5, 18] as const;
/** C major pentatonic, so anything that overlaps still agrees. */
const SCALE = [523.25, 587.33, 659.25, 783.99, 880, 1046.5, 1174.66, 1318.51, 1567.98] as const;

export class Sound {
  private ctx: BaseAudioContext | null = null;
  private master: GainNode | null = null;
  private readonly sines: Tone[] = [];
  private readonly tris: Tone[] = [];
  private readonly hisses: Hiss[] = [];
  private readonly voices: Voice[] = [];
  private rain: GainNode | null = null;
  private water: GainNode | null = null;
  private si = 0; private ti = 0; private hi = 0; private vi = 0;
  private readonly speakers: string[] = [];
  private on = false;
  private volume = 0.8;
  private pan = 0;
  private near = 1;
  private camera: { position: Vector3 } | null = null;
  private birdSlot = -1;
  private dripSlot = -1;
  private readonly waterAt: readonly { x: number; z: number }[];

  constructor(waterAt: readonly { x: number; z: number }[] = []) { this.waterAt = waterAt; }

  get enabled() { return this.on; }

  /** Browsers only allow this from a click or a key press. */
  async enable(): Promise<void> {
    if (!this.ctx) this.attach(new AudioContext({ latencyHint: "interactive" }));
    this.on = true;
    if (this.ctx instanceof AudioContext) await this.ctx.resume();
    this.master!.gain.setTargetAtTime(this.volume, this.ctx!.currentTime, 0.15);
  }
  disable() {
    this.on = false;
    if (this.ctx && this.master) this.master.gain.setTargetAtTime(0, this.ctx.currentTime, 0.08);
  }
  setVolume(v: number) {
    this.volume = clamp(v, 0, 1);
    if (this.on && this.ctx && this.master) this.master.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.05);
  }

  /** Builds the instruments in any audio context; tests pass an offline one. */
  attach(ctx: BaseAudioContext) {
    this.ctx = ctx;
    this.on = true;
    const master = (this.master = ctx.createGain());
    master.gain.value = this.volume;
    const glue = ctx.createDynamicsCompressor();
    glue.threshold.value = -16; glue.ratio.value = 3.5; glue.attack.value = 0.004; glue.release.value = 0.18;
    master.connect(glue).connect(ctx.destination);
    const bus = ctx.createGain();
    bus.connect(master);
    // A small sunny room, so nothing sounds pasted on.
    const len = Math.floor(ctx.sampleRate * 1.1), ir = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = ir.getChannelData(c);
      for (let i = 0; i < len; i++) d[i] = (hash(i, c, 7) * 2 - 1) * Math.pow(1 - i / len, 3.4);
    }
    const verb = ctx.createConvolver(), wet = ctx.createGain(), soft = ctx.createBiquadFilter();
    verb.buffer = ir;
    wet.gain.value = 0.2;
    soft.type = "lowpass"; soft.frequency.value = 3800;
    bus.connect(soft).connect(verb).connect(wet).connect(master);

    const noise = ctx.createBuffer(1, ctx.sampleRate * 3, ctx.sampleRate), nd = noise.getChannelData(0);
    for (let i = 0; i < nd.length; i++) nd[i] = hash(i, 3) * 2 - 1;
    const loop = (offset: number) => {
      const s = ctx.createBufferSource();
      s.buffer = noise; s.loop = true;
      s.start(0, offset);
      return s;
    };
    const out = () => {
      const gain = ctx.createGain(), pan = ctx.createStereoPanner();
      gain.gain.value = 0;
      gain.connect(pan).connect(bus);
      return { gain, pan };
    };
    for (let i = 0; i < SINES + TRIS; i++) {
      const osc = ctx.createOscillator(), o = out();
      osc.type = i < SINES ? "sine" : "triangle";
      osc.connect(o.gain); osc.start();
      (i < SINES ? this.sines : this.tris).push({ osc, ...o });
    }
    for (let i = 0; i < NOISES; i++) {
      const filter = ctx.createBiquadFilter(), o = out();
      filter.type = "bandpass";
      loop(i * 0.31).connect(filter).connect(o.gain);
      this.hisses.push({ filter, ...o });
    }
    for (let i = 0; i < VOICES; i++) {
      const osc = ctx.createOscillator(), f1 = ctx.createBiquadFilter(), f2 = ctx.createBiquadFilter(), body = ctx.createGain(), o = out();
      osc.type = "sawtooth";
      f1.type = f2.type = "bandpass"; f1.Q.value = 5; f2.Q.value = 8;
      body.gain.value = 0.1;
      osc.connect(f1).connect(o.gain); osc.connect(f2).connect(o.gain); osc.connect(body).connect(o.gain);
      osc.start();
      this.voices.push({ osc, f1, f2, ...o });
    }
    const bed = (type: BiquadFilterType, f: number, q: number, offset: number) => {
      const filter = ctx.createBiquadFilter(), g = ctx.createGain();
      filter.type = type; filter.frequency.value = f; filter.Q.value = q;
      g.gain.value = 0;
      loop(offset).connect(filter).connect(g).connect(master);
      return { filter, g };
    };
    this.rain = bed("bandpass", 2600, 0.35, 0.9).g;
    const stream = bed("bandpass", 620, 0.8, 1.7);
    this.water = stream.g;
    const drift = ctx.createOscillator(), depth = ctx.createGain();
    drift.frequency.value = 0.31; depth.gain.value = 190;
    drift.connect(depth).connect(stream.filter.frequency);
    drift.start();
  }

  /** Loudness and stereo place of something in the world. */
  private place(x: number, z: number) {
    const cam = this.camera;
    this.near = 1; this.pan = 0;
    if (!cam) return;
    const dx = x - cam.position.x, dz = z - cam.position.z, dy = cam.position.y;
    const d = Math.sqrt(dx * dx + dz * dz + dy * dy);
    this.near = 1 / (1 + Math.pow(d / 26, 2));
    const m = (cam as PerspectiveCamera).isPerspectiveCamera ? (cam as PerspectiveCamera).matrixWorld.elements : null;
    this.pan = clamp((m ? dx * m[0] + dz * m[2] : dx) / Math.max(d, 1), -1, 1) * 0.7;
  }

  private envelope(p: AudioParam, t: number, attack: number, dur: number, peak: number, hold = 0) {
    p.cancelScheduledValues(t);
    p.setTargetAtTime(0, t, 0.002);
    p.setValueAtTime(0.0001, t + 0.006);
    p.linearRampToValueAtTime(peak * this.near, t + 0.006 + attack);
    if (hold > 0) p.setValueAtTime(peak * this.near, t + 0.006 + attack + hold);
    p.exponentialRampToValueAtTime(0.0001, t + 0.006 + attack + hold + dur);
    p.setValueAtTime(0, t + 0.012 + attack + hold + dur);
  }
  private tone(tri: boolean, delay: number, from: number, to: number, dur: number, peak: number, attack = 0.004) {
    const o = tri ? this.tris[this.ti++ % TRIS] : this.sines[this.si++ % SINES];
    const t = this.ctx!.currentTime + delay;
    this.envelope(o.gain.gain, t, attack, dur, peak);
    const f = o.osc.frequency;
    f.cancelScheduledValues(t);
    f.setValueAtTime(from, t + 0.005);
    if (to !== from) f.exponentialRampToValueAtTime(to, t + 0.005 + dur * 0.8);
    o.pan.pan.setValueAtTime(this.pan, t);
  }
  private hiss(delay: number, from: number, to: number, q: number, dur: number, peak: number, attack = 0.003) {
    const o = this.hisses[this.hi++ % NOISES], t = this.ctx!.currentTime + delay;
    // A narrow band of noise is quiet; bring it level with the tones.
    this.envelope(o.gain.gain, t, attack, dur, peak * 3);
    const f = o.filter.frequency;
    f.cancelScheduledValues(t);
    f.setValueAtTime(from, t + 0.005);
    if (to !== from) f.exponentialRampToValueAtTime(to, t + 0.005 + dur);
    o.filter.Q.setValueAtTime(q, t);
    o.pan.pan.setValueAtTime(this.pan, t);
  }
  /** Marimba: a round note with a short woody overtone. */
  private mallet(delay: number, f: number, peak: number, dur = 0.55) {
    this.tone(false, delay, f, f, dur, peak);
    this.tone(false, delay, f * 3.93, f * 3.93, dur * 0.18, peak * 0.32);
  }
  private bell(delay: number, f: number, peak: number) {
    this.tone(false, delay, f, f, 0.9, peak);
    this.tone(false, delay, f * 2.76, f * 2.76, 0.35, peak * 0.22);
  }

  /** One syllable of nonsense. Every character keeps their own pitch. */
  syllable(actor: string, x: number, z: number, beat: number) {
    if (!this.on || !this.ctx) return;
    this.place(x, z);
    const id = (hashString(actor) % 997) / 997;
    let who = this.speakers.indexOf(actor);
    if (who < 0) who = this.speakers.push(actor) - 1;
    const base = 196 * Math.pow(2, PITCH[who % PITCH.length] / 12);
    const count = 1 + ((hash(beat, id, 1) * 3) | 0);
    for (let i = 0; i < count; i++) {
      const v = this.voices[this.vi++ % VOICES], t = this.ctx.currentTime + i * 0.125;
      const r = hash(beat, id, i + 2), vowel = VOWELS[(hash(beat, i, id) * VOWELS.length) | 0];
      // The last syllable of a phrase goes up now and then, like a question.
      const f = base * (0.88 + r * 0.32), end = f * (i === count - 1 && r > 0.6 ? 1.28 : 0.9);
      const shift = 0.9 + id * 0.35;
      this.envelope(v.gain.gain, t, 0.02, 0.06, 0.5, 0.045);
      v.osc.frequency.cancelScheduledValues(t);
      v.osc.frequency.setValueAtTime(f, t + 0.005);
      v.osc.frequency.exponentialRampToValueAtTime(end, t + 0.13);
      v.f1.frequency.setTargetAtTime(vowel[0] * shift, t, 0.012);
      v.f2.frequency.setTargetAtTime(vowel[1] * shift, t, 0.012);
      v.pan.pan.setValueAtTime(this.pan, t);
      if (r > 0.45) this.hiss(i * 0.125, 2600, 2100, 1.2, 0.02, 0.035);
    }
  }

  step(a: ActorView, left: boolean, wet: number) {
    if (!this.on || !this.ctx) return;
    this.place(a.x, a.z);
    const run = a.motion === "run" ? 1.4 : 1;
    this.hiss(0, left ? 420 : 500, 230, 1.1, 0.08, 0.34 * run);
    this.hiss(0.012, left ? 2300 : 2700, 1700, 0.8, 0.04, (0.05 + 0.08 * wet) * run);
  }

  cue(c: Cue) {
    if (!this.on || !this.ctx) return;
    this.place(c.x, c.z);
    const s = (i: number) => SCALE[i];
    switch (c.type) {
      case "pickup": this.tone(false, 0, 330, 620, 0.09, 0.2); this.hiss(0.01, 3200, 4600, 0.7, 0.14, 0.09, 0.02); break;
      case "drop": this.tone(false, 0, 170, 80, 0.12, 0.34); this.hiss(0, 700, 300, 0.8, 0.08, 0.16); break;
      case "piece_placed": this.thunk(); break;
      case "planted": this.hiss(0, 900, 400, 0.8, 0.13, 0.16, 0.01); this.mallet(0.1, s(3), 0.12); break;
      case "project_started": this.mallet(0, s(0), 0.2); this.mallet(0.11, s(3), 0.2); this.mallet(0.22, s(5), 0.2); break;
      case "built": this.sting(); break;
      case "harvest": this.tone(false, 0, 240, 760, 0.08, 0.34); this.mallet(0.1, s(2), 0.18); this.mallet(0.18, s(3), 0.18); this.mallet(0.26, s(5), 0.2); break;
      case "ripe": this.bell(0, s(4), 0.09); this.bell(0.14, s(7), 0.09); break;
      case "meet": this.mallet(0, s(2), 0.17); this.mallet(0.13, s(4), 0.17); break;
      case "invite": this.mallet(0, s(3), 0.13); this.mallet(0.12, s(4), 0.13); break;
      case "accepted": this.mallet(0, s(3), 0.16); this.mallet(0.1, s(5), 0.18); break;
      case "declined": this.tone(true, 0, 392, 311, 0.24, 0.1, 0.02); break;
      case "blocked": case "refused": this.huff(); this.huff(0.2); break;
      case "failed": this.huff(); this.tone(true, 0.1, 220, 130, 0.25, 0.14, 0.01); break;
      case "guess": this.hiss(0, 800, 350, 0.9, 0.09, 0.2); this.mallet(0.05, s(1), 0.12); break;
      case "guess_right": this.bell(0, s(2), 0.13); this.bell(0.1, s(3), 0.13); this.bell(0.2, s(5), 0.16); break;
      case "guess_wrong": this.tone(true, 0, 392, 370, 0.2, 0.13, 0.02); this.tone(true, 0.24, 330, 233, 0.45, 0.13, 0.02); this.hiss(0.62, 500, 220, 0.8, 0.12, 0.16); break;
      case "idea": this.bell(0, s(5), 0.14); this.bell(0.09, s(8), 0.15); break;
      case "tool_broken": this.hiss(0, 2400, 900, 1.5, 0.07, 0.4); this.tone(true, 0, 300, 110, 0.18, 0.22); break;
      case "repaired": this.thunk(); this.bell(0.2, s(6), 0.12); break;
      case "wish": for (let i = 0; i < 5; i++) this.bell(i * 0.13, s(i + 3), 0.06); break;
      case "wish_granted": for (let i = 0; i < 7; i++) this.bell(i * 0.06, s(i + 2), 0.09); this.bell(0.5, s(5) * 2, 0.12); break;
      case "rain_soon": this.hiss(0, 400, 900, 0.7, 1.3, 0.14, 0.5); break;
      case "moment": this.bell(0, s(3), 0.07); this.bell(0.2, s(7), 0.07); break;
      case "open": this.mallet(0, s(0), 0.16); this.mallet(0.16, s(2), 0.16); this.mallet(0.32, s(3), 0.16); this.mallet(0.48, s(5), 0.18); break;
      case "close": this.mallet(0, s(5), 0.14); this.mallet(0.2, s(3), 0.14); this.mallet(0.4, s(2), 0.14); this.mallet(0.62, s(0), 0.16, 1); break;
      default: break;
    }
  }

  private huff(delay = 0) { this.hiss(delay, 1500, 750, 0.8, 0.15, 0.24, 0.025); }
  private thunk() {
    this.tone(false, 0, 210, 88, 0.13, 0.6);
    this.tone(true, 0, 640, 560, 0.05, 0.2);
    this.hiss(0, 1700, 700, 0.9, 0.035, 0.36);
    this.bell(0.07, SCALE[5 + ((this.ti * 2) % 4)], 0.05);
  }
  /** Four bars' worth of joy in under two seconds. */
  private sting() {
    this.near = Math.max(this.near, 0.7);
    this.thunk();
    const run = [0, 2, 3, 5];
    for (let i = 0; i < run.length; i++) this.mallet(0.08 + i * 0.095, SCALE[run[i]], 0.26);
    this.mallet(0.55, SCALE[4], 0.22);
    this.tone(true, 0.55, 174.61, 174.61, 0.3, 0.2, 0.01);
    this.tone(true, 0.78, 261.63, 261.63, 1.2, 0.22, 0.01);
    this.mallet(0.78, SCALE[3], 0.24, 1);
    this.mallet(0.78, SCALE[5], 0.28, 1.2);
    this.bell(0.78, SCALE[7], 0.14);
    this.hiss(0.76, 6500, 8500, 0.5, 0.7, 0.07, 0.01);
    this.bell(0.98, SCALE[8], 0.08);
    this.bell(1.1, SCALE[5] * 2, 0.08);
  }

  update(m: SceneModel, camera: { position: Vector3 }, rain: number) {
    this.camera = camera;
    if (!this.on || !this.ctx) return;
    const t = this.ctx.currentTime;
    this.rain!.gain.setTargetAtTime(rain * 0.075, t, 0.4);
    let level = 0;
    for (let i = 0; i < this.waterAt.length; i++) {
      this.place(this.waterAt[i].x, this.waterAt[i].z);
      if (this.near > level) level = this.near;
    }
    this.water!.gain.setTargetAtTime(level * level * 0.09, t, 0.5);
    // Birds pick their moments from the clock, and shelter from the rain.
    const slot = Math.floor(m.time / 1.7);
    if (slot !== this.birdSlot) {
      this.birdSlot = slot;
      if (m.live && rain < 0.05 && hash(slot, 1) < 0.42) this.bird(slot);
    }
    const drip = Math.floor(m.time * 5);
    if (drip !== this.dripSlot) {
      this.dripSlot = drip;
      if (rain > 0.3 && hash(drip, 2) < 0.5) {
        this.near = 1; this.pan = hash(drip, 4) * 1.4 - 0.7;
        const f = 900 + hash(drip, 3) * 1400;
        this.tone(false, 0, f, f * 1.5, 0.05, 0.022);
      }
    }
  }
  private bird(slot: number) {
    this.near = 1;
    this.pan = hash(slot, 5) * 1.6 - 0.8;
    const base = 2300 + hash(slot, 6) * 1700, n = 2 + ((hash(slot, 7) * 4) | 0), up = hash(slot, 8) > 0.5;
    for (let i = 0; i < n; i++) {
      const f = base * (1 + 0.12 * (hash(slot, i, 9) - 0.5));
      this.tone(false, i * 0.13, f, f * (up ? 1.3 : 0.78), 0.085, 0.03, 0.015);
    }
  }

  dispose() {
    if (this.ctx instanceof AudioContext) void this.ctx.close();
    this.on = false;
    this.ctx = null;
  }
}
