// The village's sound, all synthesised. A fixed set of oscillators and noise
// loops runs for as long as sound is on; playing something only schedules
// their volumes and pitches, so nothing is created while the village runs.
import type { PerspectiveCamera, Vector3 } from "three";
import type { ActorView, Cue, SceneModel } from "../types";
import { clamp, hash, hashString } from "./util";

const SINES = 26, TRIS = 10, NOISES = 12, VOICES = 6;
/** Fade before a sounding instrument is reused, so it never snaps to silence. */
const RELEASE = 0.012;

interface Slot { free: number; gain: GainNode; pan: StereoPannerNode }
interface Tone extends Slot { osc: OscillatorNode }
interface Hiss extends Slot { filter: BiquadFilterNode }
interface Voice extends Slot { osc: OscillatorNode; f1: BiquadFilterNode; f2: BiquadFilterNode }

// Vowels as pairs of formants: ah, ee, oh, eh, oo.
const VOWELS = [[800, 1250], [330, 2300], [520, 900], [580, 1850], [340, 800]] as const;
/** Semitones for each speaker in turn, far enough apart to tell by ear. */
const PITCH = [5, -2, 11, 1, 15, 8, -5, 18] as const;
/** The finale's tune, in eighths: steps of SCALE, -1 is a rest. Two eight-beat phrases, then a lift. */
const TUNE: readonly number[] = [
  3, -1, 4, 3, 2, -1, 0, -1, 1, -1, 2, 1, 0, -1, -1, -1, 3, -1, 4, 3, 5, -1, 4, -1, 3, 2, 1, -1, 2, -1, -1, -1,
  5, -1, 6, 5, 4, -1, 3, -1, 4, -1, 5, 4, 3, -1, 2, -1, 1, 2, 3, -1, 4, 3, 1, -1, 0, -1, -1, 0, 5, -1, -1, -1,
];
const BASS = [130.81, 98, 110, 87.31, 130.81, 87.31, 98, 130.81] as const;
const BEAT = 0.2273;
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
  private chime = 0;
  private readonly talked = [-9, -9];
  private songStart = -1e6;
  private songStep = 0;
  private napping = 0;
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
    if (!this.ctx) {
      this.attach(new AudioContext({ latencyHint: "interactive" }));
      this.master!.gain.value = 0;
      document.addEventListener("visibilitychange", this.hush);
    }
    this.on = true;
    clearTimeout(this.napping);
    if (this.ctx instanceof AudioContext) await this.ctx.resume();
    if (this.on) this.master!.gain.setTargetAtTime(this.volume, this.ctx!.currentTime, 0.25);
  }
  disable() {
    this.on = false;
    if (this.ctx && this.master) this.master.gain.setTargetAtTime(0, this.ctx.currentTime, 0.08);
    clearTimeout(this.napping);
    this.napping = window.setTimeout(this.hush, 600);
  }
  /** Rests the audio thread while switched off or while the tab is hidden. */
  private readonly hush = () => {
    if (!(this.ctx instanceof AudioContext)) return;
    if (this.on && !document.hidden) void this.ctx.resume(); else void this.ctx.suspend();
  };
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
      (i < SINES ? this.sines : this.tris).push({ osc, free: 0, ...o });
    }
    for (let i = 0; i < NOISES; i++) {
      const filter = ctx.createBiquadFilter(), o = out();
      filter.type = "bandpass";
      loop(i * 0.31).connect(filter).connect(o.gain);
      this.hisses.push({ filter, free: 0, ...o });
    }
    for (let i = 0; i < VOICES; i++) {
      const osc = ctx.createOscillator(), f1 = ctx.createBiquadFilter(), f2 = ctx.createBiquadFilter(), body = ctx.createGain(), o = out();
      osc.type = "sawtooth";
      f1.type = f2.type = "bandpass"; f1.Q.value = 5; f2.Q.value = 8;
      body.gain.value = 0.1;
      osc.connect(f1).connect(o.gain); osc.connect(f2).connect(o.gain); osc.connect(body).connect(o.gain);
      osc.start();
      this.voices.push({ osc, f1, f2, free: 0, ...o });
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

  /** The first idle instrument, or the one that finishes soonest. */
  private take<T extends Slot>(pool: T[], start: number): T {
    let best = pool[0];
    for (let i = 0; i < pool.length; i++) {
      if (pool[i].free <= start) return pool[i];
      if (pool[i].free < best.free) best = pool[i];
    }
    return best;
  }
  /** Shapes one sound; returns when it really begins, after any release. */
  private envelope(o: Slot, t: number, attack: number, dur: number, peak: number, hold = 0): number {
    const p = o.gain.gain, on = t + RELEASE;
    p.cancelAndHoldAtTime(t);
    p.linearRampToValueAtTime(0, on);
    p.linearRampToValueAtTime(peak * this.near, on + attack);
    if (hold > 0) p.setValueAtTime(peak * this.near, on + attack + hold);
    p.exponentialRampToValueAtTime(0.0002, on + attack + hold + dur);
    p.linearRampToValueAtTime(0, on + attack + hold + dur + 0.008);
    o.pan.pan.setValueAtTime(this.pan, on);
    o.free = on + attack + hold + dur + 0.01;
    return on;
  }
  private glide(f: AudioParam, on: number, from: number, to: number, dur: number) {
    f.cancelScheduledValues(on);
    f.setValueAtTime(from, on);
    if (to !== from) f.exponentialRampToValueAtTime(to, on + dur);
  }
  private tone(tri: boolean, delay: number, from: number, to: number, dur: number, peak: number, attack = 0.004) {
    const t = this.ctx!.currentTime + delay, o = this.take(tri ? this.tris : this.sines, t);
    this.glide(o.osc.frequency, this.envelope(o, t, attack, dur, peak), from, to, dur * 0.8);
  }
  private hiss(delay: number, from: number, to: number, q: number, dur: number, peak: number, attack = 0.004) {
    const t = this.ctx!.currentTime + delay, o = this.take(this.hisses, t);
    // A narrow band of noise is quiet; bring it level with the tones.
    const on = this.envelope(o, t, attack, dur, peak * 3);
    this.glide(o.filter.frequency, on, from, to, dur);
    o.filter.Q.setValueAtTime(q, on);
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
    // At a party everyone talks; let two be heard at a time, and only nearby.
    const clock = this.ctx.currentTime, seat = this.talked[0] <= this.talked[1] ? 0 : 1;
    if (this.near < 0.3 || clock - this.talked[seat] < 0.42) return;
    this.talked[seat] = clock;
    const id = (hashString(actor) % 997) / 997;
    let who = this.speakers.indexOf(actor);
    if (who < 0) who = this.speakers.push(actor) - 1;
    const base = 196 * Math.pow(2, PITCH[who % PITCH.length] / 12);
    const count = 1 + ((hash(beat, id, 1) * 3) | 0);
    for (let i = 0; i < count; i++) {
      const t = clock + i * 0.125, v = this.take(this.voices, t);
      const r = hash(beat, id, i + 2), vowel = VOWELS[(hash(beat, i, id) * VOWELS.length) | 0];
      // The last syllable of a phrase goes up now and then, like a question.
      const f = base * (0.88 + r * 0.32), end = f * (i === count - 1 && r > 0.6 ? 1.28 : 0.9);
      const shift = 0.9 + id * 0.35;
      const on = this.envelope(v, t, 0.02, 0.05, 0.4, 0.035);
      this.glide(v.osc.frequency, on, f, end, 0.12);
      v.f1.frequency.setTargetAtTime(vowel[0] * shift, t, 0.012);
      v.f2.frequency.setTargetAtTime(vowel[1] * shift, t, 0.012);
      if (r > 0.45) this.hiss(i * 0.125, 2600, 2100, 1.2, 0.02, 0.035);
    }
  }

  step(a: ActorView, left: boolean, wet: number) {
    if (!this.on || !this.ctx) return;
    this.place(a.x, a.z);
    const run = a.motion === "run" ? 1.4 : 1;
    this.hiss(0, left ? 420 : 500, 230, 1.1, 0.08, 0.1 * run);
    this.hiss(0.012, left ? 2300 : 2700, 1700, 0.8, 0.04, (0.016 + 0.03 * wet) * run);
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
      case "tool_broken": this.hiss(0, 2400, 900, 1.5, 0.07, 0.17); this.tone(true, 0, 300, 110, 0.18, 0.22); break;
      case "repaired": this.thunk(); this.bell(0.2, s(6), 0.12); break;
      case "wish": for (let i = 0; i < 5; i++) this.bell(i * 0.13, s(i + 3), 0.06); break;
      case "wish_granted": for (let i = 0; i < 7; i++) this.bell(i * 0.06, s(i + 2), 0.09); this.bell(0.5, s(5) * 2, 0.12); break;
      case "gift":
        this.tone(false, 0, 320, 900, 0.5, 0.09, 0.05); this.hiss(0, 700, 2600, 0.8, 0.5, 0.04, 0.15);
        for (let i = 0; i < 4; i++) this.mallet(0.9 + i * 0.08, s(i + 2), 0.17);
        this.bell(1.24, s(7), 0.09); break;
      case "prize": for (let i = 0; i < 8; i++) this.bell(i * 0.32, s([0, 3, 5, 7, 4, 6, 8, 5][i]), 0.07); break;
      case "act":
        this.hiss(0, 350, 1300, 0.6, 1.5, 0.05, 0.7);
        for (let i = 0; i < 5; i++) this.mallet(0.5 + i * 0.12, s([0, 2, 3, 5, 7][i]) / 2, 0.15, 0.9); break;
      case "party": this.sting(); this.songStart = c.at + 1.6; this.songStep = 0; break;
      case "rain_soon": this.hiss(0, 400, 900, 0.7, 1.3, 0.06, 0.5); break;
      case "moment": this.bell(0, s(3), 0.07); this.bell(0.2, s(7), 0.07); break;
      case "open": this.mallet(0, s(0), 0.16); this.mallet(0.16, s(2), 0.16); this.mallet(0.32, s(3), 0.16); this.mallet(0.48, s(5), 0.18); break;
      case "close": this.mallet(0, s(5), 0.14); this.mallet(0.2, s(3), 0.14); this.mallet(0.4, s(2), 0.14); this.mallet(0.62, s(0), 0.16, 1); break;
      default: break;
    }
  }

  private huff(delay = 0) { this.hiss(delay, 1500, 750, 0.8, 0.15, 0.11, 0.025); }
  private thunk() {
    this.tone(false, 0, 210, 88, 0.13, 0.6);
    this.tone(true, 0, 640, 560, 0.05, 0.2);
    this.hiss(0, 1700, 700, 0.9, 0.035, 0.14);
    this.bell(0.07, SCALE[5 + (this.chime = (this.chime + 1) % 4)], 0.05);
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
    this.water!.gain.setTargetAtTime(level * level * 0.24, t, 0.5);
    this.song(m.time);
    // Birds pick their moments from the clock, and shelter from the rain.
    const slot = Math.floor(m.time / 1.7);
    if (slot !== this.birdSlot) {
      this.birdSlot = slot;
      if (m.live && rain < 0.05 && (m.time < this.songStart - 2 || m.time > this.songStart + 19) && hash(slot, 1) < 0.42) this.bird(slot);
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
  /** The finale's dance, one eighth at a time, thinning out at the end. */
  private song(time: number) {
    const k = Math.floor((time - this.songStart) / BEAT);
    if (k < this.songStep || k > 80) return;
    // After a stall, pick the tune up where it is now instead of replaying it.
    this.songStep = k + 1;
    this.near = 1;
    const note = TUNE[k % TUNE.length], bar = (k >> 3) % BASS.length, bass = BASS[bar], in8 = k % 8;
    this.pan = -0.15;
    if (k < 78 && note >= 0) this.mallet(0, SCALE[note], 0.15);
    this.pan = 0.2;
    if (k < 78 && in8 % 4 === 2) { this.tone(true, 0, bass * 2, bass * 2, 0.13, 0.06, 0.006); this.tone(true, 0, bass * 3, bass * 3, 0.13, 0.05, 0.006); }
    this.pan = 0;
    if (in8 === 0 || in8 === 5) this.tone(true, 0, bass, bass, 0.32, 0.17, 0.008);
    if (k < 78 && k % 2 === 1) this.hiss(0, 6200, 6800, 0.9, 0.03, 0.016);
    if (k === 80) { this.mallet(0, SCALE[0], 0.2, 1.2); this.mallet(0, SCALE[3], 0.17, 1.2); this.mallet(0, SCALE[5], 0.2, 1.4); }
  }
  /** A rocket: a soft climb, a round thump, then crackle. `delay` is until it opens. */
  rocket(x: number, z: number, delay: number, seed: number) {
    if (!this.on || !this.ctx) return;
    this.place(x, z);
    this.near = Math.max(this.near, 0.45);
    const h = hash(seed, 21);
    this.tone(false, 0, 500 + h * 200, 1300 + h * 500, delay * 0.8, 0.018, 0.1);
    this.tone(false, delay, 125 + h * 30, 48, 0.3, 0.26);
    this.hiss(delay, 900, 260, 0.6, 0.32, 0.1);
    for (let i = 0; i < 5; i++) this.hiss(delay + 0.55 + i * 0.07 + hash(seed, i, 22) * 0.05, 3800 + i * 500, 3000, 1.4, 0.022, 0.035);
  }
  private bird(slot: number) {
    this.near = 1;
    this.pan = hash(slot, 5) * 1.6 - 0.8;
    const base = 2300 + hash(slot, 6) * 1700, n = 2 + ((hash(slot, 7) * 4) | 0), up = hash(slot, 8) > 0.5;
    for (let i = 0; i < n; i++) {
      const f = base * (1 + 0.12 * (hash(slot, i, 9) - 0.5));
      this.tone(false, i * 0.13, f, f * (up ? 1.3 : 0.78), 0.085, 0.085, 0.015);
    }
  }

  dispose() {
    clearTimeout(this.napping);
    document.removeEventListener("visibilitychange", this.hush);
    if (this.ctx instanceof AudioContext) void this.ctx.close();
    this.on = false;
    this.ctx = null;
  }
}
