import { clamp } from "../../shared/noise.ts";
import { Rng } from "../../shared/rng.ts";
import type { AudioEngine } from "./engine.ts";

const AHEAD = 0.25;
const TICK_MS = 60;
/** Progresiones menores: grados de la escala para cada compás. */
const PROGRESSIONS = [[0, 5, 2, 6], [0, 3, 5, 4], [0, 6, 5, 6], [0, 2, 5, 3], [0, 5, 3, 4]];
const MINOR = [0, 2, 3, 5, 7, 8, 10];

interface Song {
  tonic: number;
  chords: number[];
  arp: number[];
  lead: (number | null)[];
  bass: boolean[];
}

const hz = (midi: number): number => 440 * 2 ** ((midi - 69) / 12);

/** Secuenciador de sintetizadores. La tensión añade capas, abre filtros y acelera. */
export class SynthScore {
  private song: Song = compose(1984);
  private next: Song | null = null;
  private tension = 0;
  private level = 0;
  private step = 0;
  private time = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  private readonly out: GainNode | null = null;
  private readonly echo: DelayNode | null = null;
  private readonly hall: GainNode | null = null;

  constructor(private readonly audio: AudioEngine) {
    const ctx = audio.ctx;
    if (!ctx) return;
    this.out = ctx.createGain();
    this.out.gain.value = 0;
    this.out.connect(audio.bus("musica"));
    // Eco de cinta: cada repetición, más oscura.
    this.echo = ctx.createDelay(1.5);
    const back = ctx.createGain();
    back.gain.value = 0.42;
    const dark = ctx.createBiquadFilter();
    dark.type = "lowpass";
    dark.frequency.value = 2100;
    this.echo.connect(dark).connect(back).connect(this.echo);
    dark.connect(this.out);
    this.hall = ctx.createGain();
    this.hall.gain.value = 0.9;
    const verb = ctx.createConvolver();
    const n = Math.floor(ctx.sampleRate * 1.1);
    const b = ctx.createBuffer(2, n, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = b.getChannelData(c);
      // Reverberación cortada de golpe: la caja de los ochenta.
      for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (i < n * 0.28 ? 0.75 : Math.exp(-(i - n * 0.28) / (n * 0.045)) * 0.75);
    }
    verb.buffer = b;
    this.hall.connect(verb).connect(this.out);
  }

  /** Tema propio de cada mundo. Cambia al empezar el siguiente compás. */
  setSeed(seed: number): void {
    this.next = compose(seed);
  }

  /** De 0, contemplación, a 1, misil en camino. */
  setTension(t: number): void {
    this.tension = clamp(t, 0, 1);
  }

  start(): void {
    const ctx = this.audio.ctx;
    if (!ctx || !this.out || this.timer !== null) return;
    this.step = 0;
    this.time = ctx.currentTime + 0.1;
    this.out.gain.setTargetAtTime(0.8, ctx.currentTime, 1.2);
    this.timer = setInterval(() => this.pump(), TICK_MS);
  }

  stop(): void {
    if (this.timer === null) return;
    clearInterval(this.timer);
    this.timer = null;
    if (this.audio.ctx) this.out?.gain.setTargetAtTime(0, this.audio.ctx.currentTime, 0.5);
  }

  private pump(): void {
    const ctx = this.audio.ctx;
    if (!ctx || ctx.state !== "running") return;
    // Si la pestaña durmió, se retoma el pulso sin soltar todas las notas de golpe.
    if (this.time < ctx.currentTime - 0.2) this.time = ctx.currentTime + 0.05;
    while (this.time < ctx.currentTime + AHEAD) {
      this.level += (this.tension - this.level) * (this.tension > this.level ? 0.16 : 0.03);
      if (this.step % 16 === 0 && this.next) {
        this.song = this.next;
        this.next = null;
      }
      const beat = 60 / (92 + 28 * this.level) / 4;
      if (this.echo) this.echo.delayTime.setTargetAtTime(beat * 3, this.time, 0.1);
      this.play(this.time, beat);
      this.time += beat;
      this.step++;
    }
  }

  private note(degree: number, octave: number): number {
    const d = ((degree % 7) + 7) % 7;
    return this.song.tonic + MINOR[d] + 12 * (octave + Math.floor(degree / 7));
  }

  private play(t: number, beat: number): void {
    const out = this.out;
    if (!out) return;
    const s = this.step % 16;
    const bar = Math.floor(this.step / 16);
    const root = this.song.chords[bar % 4];
    const L = this.level;
    if (s === 0) this.pad(t, beat * 16.5, [root, root + 2, root + 4, root + 7], 0.05 + 0.02 * (1 - L));
    if (this.song.bass[s] || (L > 0.55 && s % 2 === 0)) this.synth(t, beat * (L > 0.55 ? 0.9 : 1.7), hz(this.note(root, -2) + (s % 8 === 6 && L > 0.4 ? 12 : 0)), 0.2, "sawtooth", 260 + 1500 * L, 7, out);
    if (L > 0.12 || bar % 8 >= 4) {
      const n = this.song.arp[s % this.song.arp.length];
      if (s % 2 === 0 || L > 0.45) this.synth(t, beat * 0.8, hz(this.note(root + n, 0)), 0.034 + 0.03 * L, "square", 900 + 3200 * L, 4, this.echo ?? out, out);
    }
    const lead = this.song.lead[(bar % 4) * 8 + Math.floor(s / 2)];
    if (lead !== null && s % 2 === 0 && L < 0.75 && bar % 16 >= 8) this.synth(t, beat * 3.4, hz(this.note(lead, 1)), 0.042, "sawtooth", 1700, 2, this.echo ?? out, out);
    this.drums(t, s, bar, L);
  }

  private drums(t: number, s: number, bar: number, L: number): void {
    const out = this.out;
    if (!out || L < 0.2) return;
    const a = this.audio;
    if (s % (L > 0.6 ? 4 : 8) === 0 || (L > 0.75 && s === 14)) {
      a.tone({ f: 150, f2: 42, t, dur: 0.26, vol: 0.5, out });
      a.burst({ t, dur: 0.02, vol: 0.12, out, tipo: "highpass", f: 2500 });
    }
    if (s === 4 || s === 12) {
      a.burst({ t, dur: 0.17, vol: 0.2, out: this.hall ?? out, tipo: "bandpass", f: 1500, q: 0.5 });
      a.tone({ tipo: "triangle", f: 210, f2: 130, t, dur: 0.12, vol: 0.16, out });
    }
    if (L > 0.35 && s % 2 === 0) a.burst({ t, dur: s % 4 === 2 ? 0.09 : 0.035, vol: 0.035 + 0.03 * L, out, tipo: "highpass", f: 7800 });
    // Redoble de timbales electrónicos antes de repetir la vuelta.
    if (L > 0.5 && bar % 4 === 3 && s >= 12) a.tone({ f: 230 - (s - 12) * 38, f2: 70, t, dur: 0.24, vol: 0.26, out: this.hall ?? out });
  }

  private pad(t: number, dur: number, notes: number[], vol: number): void {
    const ctx = this.audio.ctx;
    if (!ctx || !this.out) return;
    const f = ctx.createBiquadFilter();
    f.type = "lowpass";
    f.Q.value = 1.5;
    f.frequency.setValueAtTime(320 + 500 * this.level, t);
    f.frequency.linearRampToValueAtTime(950 + 1500 * this.level, t + dur * 0.55);
    f.frequency.linearRampToValueAtTime(350, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + dur * 0.22);
    g.gain.setValueAtTime(vol, t + dur * 0.7);
    g.gain.linearRampToValueAtTime(0, t + dur * 1.12);
    f.connect(g).connect(this.out);
    if (this.hall) g.connect(this.hall);
    for (const n of notes) {
      for (const cents of [-9, 7]) {
        const o = ctx.createOscillator();
        o.type = "sawtooth";
        o.frequency.value = hz(this.note(n, -1));
        o.detune.value = cents;
        o.connect(f);
        o.start(t);
        o.stop(t + dur * 1.15);
      }
    }
  }

  private synth(t: number, dur: number, f: number, vol: number, tipo: OscillatorType, cut: number, q: number, out: AudioNode, dry?: AudioNode): void {
    const ctx = this.audio.ctx;
    if (!ctx) return;
    const flt = ctx.createBiquadFilter();
    flt.type = "lowpass";
    flt.Q.value = q;
    flt.frequency.setValueAtTime(cut * 2.2, t);
    flt.frequency.exponentialRampToValueAtTime(Math.max(90, cut * 0.45), t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    for (const cents of [-6, 6]) {
      const o = ctx.createOscillator();
      o.type = tipo;
      o.frequency.value = f;
      o.detune.value = cents;
      o.connect(flt);
      o.start(t);
      o.stop(t + dur + 0.03);
    }
    flt.connect(g).connect(out);
    if (dry) g.connect(dry);
  }
}

function compose(seed: number): Song {
  const rng = new Rng(seed).fork("musica");
  const chords = rng.pick(PROGRESSIONS);
  const shape = rng.pick([[0, 2, 4, 7], [0, 4, 7, 9], [7, 4, 2, 0], [0, 7, 4, 2]]);
  const arp = Array.from({ length: rng.pick([8, 6, 16]) }, (_, i) => shape[i % 4] + (rng.chance(0.18) ? 2 : 0));
  const bass = Array.from({ length: 16 }, (_, i) => i === 0 || i === 8 || (i % 2 === 0 && rng.chance(0.45)));
  let at = rng.pick([4, 7, 2]);
  const lead = Array.from({ length: 32 }, (_, i) => {
    if (!rng.chance(i % 8 === 0 ? 0.95 : 0.28)) return null;
    at = clamp(at + rng.int(-2, 2), 0, 9);
    // Al empezar compás la melodía cae sobre una nota del acorde.
    return i % 8 === 0 ? chords[Math.floor(i / 8)] + rng.pick([0, 2, 4]) : at;
  });
  return { tonic: rng.int(54, 60), chords, arp, lead, bass };
}
