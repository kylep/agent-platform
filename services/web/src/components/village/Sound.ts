// Village sound cues (plan §9): synthesized with WebAudio, so there are no
// audio assets. Off by default; the viewer turns it on (a click, which is also
// what browsers need before an AudioContext may play).

export type SoundSettings = {
  sound: boolean; volume: number;
  sound_building: boolean; sound_delivery: boolean; sound_speech: boolean; sound_notice: boolean;
};
export type Cue = "building" | "ready" | "delivery" | "speech" | "notice";

const CUES: Record<string, Cue> = {
  piece_placed: "building", object_repaired: "building", project_started: "building",
  object_first_ready: "ready", object_first_use: "ready", wish_granted: "ready",
  drop: "delivery", set_aside: "delivery", rack_done: "delivery", garden_ripe: "delivery",
  say: "speech", tell: "speech", invite: "speech", chatter: "speech",
  rain_notice: "notice", rain_started: "notice", step_blocked: "notice", step_failed: "notice",
  tool_broken: "notice", session_opened: "notice", session_closing: "notice",
};

const SETTING: Record<Cue, keyof SoundSettings> = {
  building: "sound_building", ready: "sound_building", delivery: "sound_delivery",
  speech: "sound_speech", notice: "sound_notice",
};

const MIN_GAP_MS = 180;

/** Which cue an event kind plays, if any. */
export function cueFor(kind: string): Cue | null {
  return CUES[kind] ?? null;
}

export class VillageSound {
  private ctx: AudioContext | null = null;
  private last = new Map<Cue, number>();
  settings: SoundSettings;

  constructor(settings: SoundSettings) { this.settings = settings; }

  /** Call from a user gesture: creates or resumes the audio context. */
  unlock(): void {
    if (typeof window === "undefined" || !("AudioContext" in window)) return;
    this.ctx ??= new AudioContext();
    if (this.ctx.state === "suspended") void this.ctx.resume();
  }

  enabled(cue: Cue): boolean {
    const s = this.settings;
    return s.sound && s.volume > 0 && Boolean(s[SETTING[cue]]);
  }

  /** Play the cue for an event, respecting settings and a short rate limit. */
  forEvent(kind: string, text?: string | null): void {
    const cue = cueFor(kind);
    if (cue) this.play(cue, text ?? "");
  }

  play(cue: Cue, text = ""): void {
    if (!this.enabled(cue) || !this.ctx || this.ctx.state !== "running") return;
    const now = performance.now();
    if (now - (this.last.get(cue) ?? 0) < MIN_GAP_MS) return;
    this.last.set(cue, now);
    const gain = (this.settings.volume / 100) * 0.25;
    const t = this.ctx.currentTime;
    switch (cue) {
      case "building": this.knock(t, gain); break;
      case "ready": [523, 659, 784].forEach((f, i) => this.tone(f, t + i * 0.09, 0.22, gain, "triangle")); break;
      case "delivery": this.tone(140, t, 0.16, gain * 1.2, "sine", 90); break;
      case "speech": this.babble(t, gain * 0.7, text); break;
      case "notice": this.tone(880, t, 0.6, gain * 0.6, "sine"); this.tone(1320, t + 0.02, 0.5, gain * 0.3, "sine"); break;
    }
  }

  /** Hidden page: stop the audio clock; `resume` picks it back up. */
  suspend(): void { if (this.ctx?.state === "running") void this.ctx.suspend(); }
  resume(): void { if (this.ctx?.state === "suspended") void this.ctx.resume(); }

  close(): void { void this.ctx?.close(); this.ctx = null; }

  private tone(freq: number, at: number, dur: number, gain: number, type: OscillatorType, slideTo?: number) {
    const ctx = this.ctx!;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, at);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, at + dur);
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(Math.max(gain, 0.0002), at + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    osc.connect(g).connect(ctx.destination);
    osc.start(at);
    osc.stop(at + dur + 0.02);
  }

  /** A wooden knock: two quick falling tones. */
  private knock(at: number, gain: number) {
    this.tone(320, at, 0.08, gain, "triangle", 180);
    this.tone(240, at + 0.07, 0.1, gain * 0.8, "triangle", 140);
  }

  /** Soft blips, a few per line, pitched from the words so a voice is steady. */
  private babble(at: number, gain: number, text: string) {
    const n = Math.min(6, Math.max(2, Math.round(text.length / 12)));
    let seed = 0;
    for (const ch of text) seed = (seed * 31 + ch.charCodeAt(0)) % 997;
    for (let i = 0; i < n; i += 1) {
      const f = 420 + ((seed * (i + 3)) % 260);
      this.tone(f, at + i * 0.075, 0.06, gain, "square");
    }
  }
}
