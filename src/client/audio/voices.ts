import * as THREE from "three";
import { clamp } from "../../shared/noise.ts";
import { hashString, Rng } from "../../shared/rng.ts";
import type { CharacterSpec } from "../../shared/types.ts";
import type { Vec3 } from "../../shared/vec.ts";
import type { Sonido } from "../game/combat.ts";
import type { AudioEngine } from "./engine.ts";

export interface EngineSound {
  potencia: number;
  ritmo: number;
  transicion: number;
  turbo: boolean;
  masa: number;
  cabina: boolean;
}

export interface AlarmState {
  /** Distancia del misil más cercano, o nulo. */
  misil: number | null;
  rastreo: number;
  perdida: boolean;
  bateria: boolean;
  suelo: boolean;
  fijacion: number;
}

interface Motor {
  low: OscillatorNode;
  high: OscillatorNode;
  whine: OscillatorNode;
  roar: BiquadFilterNode;
  tone: GainNode;
  roarGain: GainNode;
  whineGain: GainNode;
  windGain: GainNode;
  wind: BiquadFilterNode;
  out: GainNode;
}

/** Todos los sonidos que no son música, sintetizados en el momento. */
export class Voices {
  private motor: Motor | null = null;
  private hum: { gain: GainNode; stop: () => void } | null = null;
  private nextBeep = 0;
  private nextLock = 0;
  private nextVoice = 0;
  private talkingUntil = 0;
  private speech: SpeechSynthesisVoice[] = [];

  constructor(private readonly audio: AudioEngine) {
    if (typeof speechSynthesis === "undefined") return;
    // Solo voces instaladas en el ordenador: nada de lo que se dice sale a la red.
    const load = (): void => {
      this.speech = speechSynthesis.getVoices().filter((v) => v.lang.toLowerCase().startsWith("es") && v.localService);
    };
    load();
    speechSynthesis.addEventListener?.("voiceschanged", load);
  }

  listener(cam: THREE.Camera): void {
    const e = cam.matrixWorld.elements;
    this.audio.setListener({ x: e[12], y: e[13], z: e[14] }, { x: e[0], y: e[1], z: e[2] });
  }

  play(s: Sonido, pos: Vec3, fuerza: number): void {
    const a = this.audio;
    const p = a.at(pos, s === "explosion" ? 420 * Math.sqrt(fuerza) : s === "lanzamiento" ? 130 : 70);
    if (!p || p.dist > 9000) return;
    const t = a.now + p.delay;
    const out = p.node;
    if (s === "explosion") {
      const k = Math.sqrt(fuerza);
      a.burst({ t, dur: 0.09, vol: 1.1, out, tipo: "highpass", f: 1800 });
      a.burst({ t, dur: 1 + k * 0.7, vol: 1.5, out, f: 2600, f2: 90, ataque: 0.008 });
      a.tone({ f: 95, f2: 24, t, dur: 0.9 + k * 0.5, vol: 1.3, out });
      a.burst({ t: t + 0.25, dur: 2.4 + k * 1.2, vol: 0.42, out, f: 420, f2: 60, ataque: 0.2 });
      for (let i = 0; i < 5; i++) a.burst({ t: t + 0.35 + Math.random() * 1.3, dur: 0.08, vol: 0.14, out, tipo: "bandpass", f: 900 + Math.random() * 2600, q: 3 });
    } else if (s === "lanzamiento") {
      a.burst({ t, dur: 0.12, vol: 0.9 * fuerza, out, tipo: "bandpass", f: 500, q: 0.8 });
      a.burst({ t: t + 0.03, dur: 2.3, vol: 0.8 * fuerza, out, tipo: "bandpass", f: 2600, f2: 340, q: 0.6, ataque: 0.05 });
      a.tone({ tipo: "sawtooth", f: 160, f2: 48, t, dur: 0.6, vol: 0.25, out });
    } else if (s === "bengala") {
      for (let i = 0; i < 2; i++) {
        a.burst({ t: t + i * 0.08, dur: 0.07, vol: 0.6, out, tipo: "bandpass", f: 700, q: 1 });
        a.burst({ t: t + i * 0.08 + 0.05, dur: 0.9, vol: 0.2, out, tipo: "highpass", f: 3800 });
      }
    } else if (s === "canon") {
      for (let i = 0; i < 3; i++) {
        a.burst({ t: t + i * 0.11, dur: 0.08, vol: 0.9 * fuerza, out, f: 1900, f2: 260 });
        a.tone({ f: 170, f2: 60, t: t + i * 0.11, dur: 0.09, vol: 0.5, out });
      }
    } else a.burst({ t, dur: 0.07, vol: 0.7 * fuerza, out, tipo: "bandpass", f: 2300, q: 2.5 });
  }

  /** Golpe en el propio casco. */
  hit(k: number): void {
    const a = this.audio;
    if (!a.ctx) return;
    const out = a.bus("efectos");
    a.burst({ dur: 0.35, vol: 0.5 * k, out, f: 900, f2: 120 });
    for (const f of [187, 311, 523]) a.tone({ tipo: "triangle", f, f2: f * 0.96, dur: 0.5, vol: 0.1 * k, out });
  }

  thunder(dist: number): void {
    const a = this.audio;
    if (!a.ctx) return;
    const t = a.now + Math.min(14, dist / 343);
    const near = clamp(1 - dist / 7000, 0.12, 1);
    const out = a.bus("efectos");
    if (near > 0.6) a.burst({ t, dur: 0.3, vol: 0.55 * near, out, tipo: "highpass", f: 900 });
    a.burst({ t, dur: 3.5, vol: 0.75 * near, out, f: 200 + 900 * near, f2: 50, ataque: 0.05 });
    for (let i = 0; i < 4; i++) a.burst({ t: t + 0.5 + i * 0.6 + Math.random() * 0.4, dur: 1.4, vol: 0.32 * near, out, f: 240, f2: 45, ataque: 0.15 });
  }

  private buildMotor(ctx: AudioContext): Motor {
    const osc = (type: OscillatorType): OscillatorNode => {
      const o = ctx.createOscillator();
      o.type = type;
      o.start();
      return o;
    };
    const gain = (v = 0): GainNode => {
      const g = ctx.createGain();
      g.gain.value = v;
      return g;
    };
    const out = gain();
    out.connect(this.audio.bus("motores"));
    const low = osc("sawtooth");
    const high = osc("sawtooth");
    const whine = osc("sine");
    const body = ctx.createBiquadFilter();
    body.type = "lowpass";
    body.frequency.value = 640;
    const tone = gain(0.2);
    low.connect(body);
    high.connect(body);
    body.connect(tone).connect(out);
    const whineGain = gain();
    whine.connect(whineGain).connect(out);
    const roar = ctx.createBiquadFilter();
    roar.type = "bandpass";
    roar.Q.value = 0.6;
    const roarGain = gain();
    const wind = ctx.createBiquadFilter();
    wind.type = "bandpass";
    wind.Q.value = 0.9;
    const windGain = gain();
    for (const [f, g] of [[roar, roarGain], [wind, windGain]] as const) {
      const n = this.audio.noise(true);
      n?.connect(f);
      n?.start(0, Math.random() * 2);
      f.connect(g).connect(out);
    }
    return { low, high, whine, roar, tone, roarGain, whineGain, windGain, wind, out };
  }

  /** Motor del piloto. Con `null` se apaga. */
  engine(s: EngineSound | null, dt: number): void {
    const ctx = this.audio.ctx;
    if (!ctx) return;
    if (!s) {
      this.motor?.out.gain.setTargetAtTime(0, ctx.currentTime, 0.25);
      return;
    }
    this.motor ??= this.buildMotor(ctx);
    const m = this.motor;
    const t = ctx.currentTime;
    const lag = Math.max(0.05, dt);
    const base = 74 - clamp((s.masa - 300) / 850, 0, 1) * 30;
    // En vertical suena a hélice; al pasar a avión, a turbina.
    const rpm = base * (0.75 + s.potencia * 0.75) * (1 + s.transicion * 0.7);
    m.low.frequency.setTargetAtTime(rpm, t, lag);
    m.high.frequency.setTargetAtTime(rpm * 2.013 + Math.sin(t * 11) * 1.4, t, lag);
    m.whine.frequency.setTargetAtTime(900 + 2300 * s.potencia + 700 * s.transicion, t, lag * 2);
    m.tone.gain.setTargetAtTime(0.2 * (1 - s.transicion * 0.55), t, lag);
    m.whineGain.gain.setTargetAtTime(0.012 + 0.02 * s.potencia, t, lag);
    m.roar.frequency.setTargetAtTime(240 + 900 * s.potencia + (s.turbo ? 500 : 0), t, lag);
    m.roarGain.gain.setTargetAtTime(0.1 + 0.34 * s.potencia * (0.4 + s.transicion * 0.6) + (s.turbo ? 0.45 : 0), t, lag);
    m.wind.frequency.setTargetAtTime(400 + 1700 * s.ritmo, t, lag);
    m.windGain.gain.setTargetAtTime(clamp(s.ritmo, 0, 1.3) ** 2 * (s.cabina ? 0.3 : 0.16), t, lag);
    m.out.gain.setTargetAtTime(s.cabina ? 0.5 : 0.75, t, 0.15);
  }

  alarms(s: AlarmState): void {
    const a = this.audio;
    if (!a.ctx) return;
    const t = a.now;
    const out = a.bus("efectos");
    if (t >= this.nextBeep) {
      if (s.misil !== null) {
        // Cuanto más cerca, más deprisa.
        const gap = clamp(s.misil / 3200, 0.075, 0.42);
        a.tone({ tipo: "square", f: 1480, t, dur: gap * 0.55, vol: 0.11, out });
        a.tone({ tipo: "square", f: 1110, t: t + gap * 0.5, dur: gap * 0.45, vol: 0.09, out });
        this.nextBeep = t + gap;
      } else if (s.suelo) {
        a.tone({ tipo: "sawtooth", f: 420, f2: 840, t, dur: 0.24, vol: 0.12, out });
        this.nextBeep = t + 0.32;
      } else if (s.perdida) {
        a.tone({ tipo: "square", f: 330, t, dur: 0.16, vol: 0.08, out });
        this.nextBeep = t + 0.24;
      } else if (s.rastreo > 0.25) {
        a.tone({ f: 760 + 260 * s.rastreo, t, dur: 0.05, vol: 0.05, out });
        this.nextBeep = t + 1.25 - s.rastreo * 0.95;
      } else if (s.bateria) {
        a.tone({ tipo: "triangle", f: 620, t, dur: 0.2, vol: 0.07, out });
        a.tone({ tipo: "triangle", f: 465, t: t + 0.22, dur: 0.26, vol: 0.07, out });
        this.nextBeep = t + 2.6;
      }
    }
    if (s.fijacion > 0.02 && t >= this.nextLock) {
      const done = s.fijacion >= 1;
      a.tone({ f: done ? 1320 : 880, t, dur: done ? 0.09 : 0.04, vol: 0.045, out });
      this.nextLock = t + (done ? 0.1 : 0.32 - s.fijacion * 0.18);
    }
  }

  click(): void {
    this.ui([[1250, 0.03]], 0.05);
  }

  good(): void {
    this.ui([[660, 0.12], [880, 0.12], [1320, 0.3]], 0.07);
  }

  bad(): void {
    this.ui([[240, 0.16], [180, 0.26]], 0.09);
  }

  private ui(notes: [number, number][], vol: number): void {
    const a = this.audio;
    if (!a.ctx) return;
    let t = a.now;
    for (const [f, dur] of notes) {
      a.tone({ tipo: "square", f, t, dur, vol, out: a.bus("efectos") });
      t += dur * 0.7;
    }
  }

  /** Motores basculando. */
  servo(): void {
    const a = this.audio;
    if (!a.ctx) return;
    const out = a.bus("motores");
    a.tone({ tipo: "sawtooth", f: 130, f2: 360, dur: 1.1, vol: 0.09, out, ataque: 0.1 });
    a.tone({ tipo: "sawtooth", f: 360, f2: 210, t: a.now + 1, dur: 1.2, vol: 0.07, out, ataque: 0.1 });
    a.burst({ t: a.now + 2.2, dur: 0.1, vol: 0.3, out, tipo: "bandpass", f: 480, q: 2 });
  }

  /** Tren sobre el suelo. */
  touch(): void {
    const a = this.audio;
    if (!a.ctx) return;
    a.burst({ dur: 0.28, vol: 0.5, out: a.bus("efectos"), f: 420, f2: 90 });
    a.tone({ f: 85, f2: 40, dur: 0.22, vol: 0.4, out: a.bus("efectos") });
  }

  /** Zumbido de la máquina del hangar, de 0 a 1. */
  machine(level: number): void {
    const ctx = this.audio.ctx;
    if (!ctx) return;
    if (!this.hum) {
      if (level <= 0) return;
      const gain = ctx.createGain();
      gain.gain.value = 0;
      gain.connect(this.audio.bus("efectos"));
      const f = ctx.createBiquadFilter();
      f.type = "lowpass";
      f.frequency.value = 380;
      f.connect(gain);
      const nodes = [50, 100.4, 151, 302].map((hz, i) => {
        const o = ctx.createOscillator();
        o.type = i % 2 ? "square" : "sawtooth";
        o.frequency.value = hz;
        o.connect(f);
        o.start();
        return o;
      });
      this.hum = { gain, stop: () => nodes.forEach((o) => o.stop()) };
    }
    this.hum.gain.gain.setTargetAtTime(level * 0.09, ctx.currentTime, 0.4);
    if (level > 0.5 && Math.random() < 0.02) this.audio.burst({ dur: 0.12 + Math.random() * 0.3, vol: 0.07, out: this.audio.bus("efectos"), tipo: "bandpass", f: 3200 + Math.random() * 2600, q: 4 });
  }

  /** Alguien habla por radio: chasquido, soplo y voz. Los mensajes esperan su turno. */
  radio(quien: CharacterSpec, texto: string): void {
    const a = this.audio;
    if (!a.ctx) return;
    const out = a.bus("radio");
    const rng = new Rng(hashString(quien.id + quien.voz));
    const t = Math.max(a.now + 0.05, this.talkingUntil + 0.5);
    const dur = 0.7 + texto.length * 0.062;
    this.talkingUntil = t + dur;
    a.burst({ t, dur: 0.06, vol: 0.25, out, tipo: "highpass", f: 2400 });
    a.burst({ t: t + 0.06, dur: dur + 0.1, vol: 0.022, out, tipo: "bandpass", f: 1900, q: 0.7, ataque: 0.05 });
    a.tone({ tipo: "square", f: 1040, t: t + dur + 0.1, dur: 0.07, vol: 0.05, out });
    a.burst({ t: t + dur + 0.16, dur: 0.05, vol: 0.2, out, tipo: "highpass", f: 2400 });
    const pitch = rng.range(0.62, 1.3);
    const rate = rng.range(0.94, 1.16);
    if (this.speech.length && a.voz > 0) {
      const u = new SpeechSynthesisUtterance(texto);
      u.voice = this.speech[rng.int(0, this.speech.length - 1)];
      u.lang = u.voice.lang;
      u.pitch = pitch;
      u.rate = rate;
      u.volume = clamp(a.voz, 0, 1);
      const wait = Math.max(0, (t + 0.15 - a.now) * 1000);
      window.setTimeout(() => speechSynthesis.speak(u), wait);
      return;
    }
    this.babble(texto, t + 0.15, pitch, rng, out);
  }

  /** Sin voz instalada, un murmullo con el ritmo de las sílabas y el timbre de cada personaje. */
  private babble(texto: string, t0: number, pitch: number, rng: Rng, out: AudioNode): void {
    const ctx = this.audio.ctx;
    if (!ctx) return;
    const formants: Record<string, [number, number]> = { a: [780, 1250], e: [480, 1900], i: [310, 2300], o: [500, 900], u: [340, 780] };
    let t = t0;
    for (const c of texto.toLowerCase().normalize("NFD")) {
      const f = formants[c];
      if (!f) {
        t += /[.,;:?!]/.test(c) ? 0.17 : c === " " ? 0.035 : 0.02;
        continue;
      }
      const osc = ctx.createOscillator();
      osc.type = "sawtooth";
      const base = 118 * pitch * rng.range(0.92, 1.1);
      osc.frequency.setValueAtTime(base * 1.05, t);
      osc.frequency.linearRampToValueAtTime(base * 0.94, t + 0.11);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.32, t + 0.02);
      g.gain.linearRampToValueAtTime(0, t + 0.12);
      for (const hz of f) {
        const b = ctx.createBiquadFilter();
        b.type = "bandpass";
        b.frequency.value = hz * (0.86 + pitch * 0.14);
        b.Q.value = 7;
        osc.connect(b).connect(g);
      }
      g.connect(out);
      osc.start(t);
      osc.stop(t + 0.14);
      t += 0.1;
    }
    this.nextVoice = t;
  }

  /** Hasta cuándo dura lo que se está diciendo, en segundos de audio. */
  get hablando(): boolean {
    return this.audio.now < Math.max(this.talkingUntil, this.nextVoice);
  }

  /** Calla motores y alarmas: pausa y cambios de escena. */
  silence(): void {
    this.engine(null, 0);
    this.machine(0);
    this.nextBeep = this.nextLock = 0;
    this.talkingUntil = this.nextVoice = 0;
    if (typeof speechSynthesis !== "undefined") speechSynthesis.cancel();
  }
}
