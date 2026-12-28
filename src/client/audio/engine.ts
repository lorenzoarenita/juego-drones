import type { Settings } from "../../shared/types.ts";
import type { Vec3 } from "../../shared/vec.ts";

export type Bus = "musica" | "motores" | "efectos" | "radio";

/** Metros por segundo: el trueno y las explosiones llegan tarde. */
const SOUND_SPEED = 343;

/** Mezclador del juego. Si el navegador no tiene sonido, todo calla sin fallar. */
export class AudioEngine {
  readonly ctx: AudioContext | null;
  private readonly buses = {} as Record<Bus, GainNode>;
  private readonly master: GainNode | null = null;
  private readonly space: ConvolverNode | null = null;
  private readonly noiseBuffer: AudioBuffer | null = null;
  private pos: Vec3 = { x: 0, y: 0, z: 0 };
  private right: Vec3 = { x: 1, y: 0, z: 0 };
  /** Volumen de radio ya combinado, para la voz del sistema. */
  voz = 1;

  constructor() {
    let ctx: AudioContext | null = null;
    try {
      ctx = new AudioContext({ latencyHint: "interactive" });
    } catch {
      console.warn("Sin salida de sonido: el juego sigue en silencio.");
    }
    this.ctx = ctx;
    if (!ctx) return;
    const limit = ctx.createDynamicsCompressor();
    limit.threshold.value = -14;
    limit.ratio.value = 5;
    limit.attack.value = 0.004;
    limit.release.value = 0.22;
    this.master = ctx.createGain();
    this.master.connect(limit).connect(ctx.destination);
    for (const b of ["musica", "motores", "efectos", "radio"] as const) {
      this.buses[b] = ctx.createGain();
      this.buses[b].connect(this.master);
    }
    this.noiseBuffer = ctx.createBuffer(1, ctx.sampleRate * 3, ctx.sampleRate);
    const d = this.noiseBuffer.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    this.space = ctx.createConvolver();
    this.space.buffer = this.hall(ctx, 2.6);
    this.space.connect(this.buses.efectos);
  }

  /** Respuesta de una nave industrial grande. */
  private hall(ctx: AudioContext, seconds: number): AudioBuffer {
    const n = Math.floor(ctx.sampleRate * seconds);
    const b = ctx.createBuffer(2, n, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = b.getChannelData(c);
      let low = 0;
      for (let i = 0; i < n; i++) {
        const t = i / n;
        // El eco pierde agudos a medida que se apaga.
        low += (Math.random() * 2 - 1 - low) * (0.9 - 0.75 * t);
        d[i] = low * (1 - t) ** 3.2;
      }
    }
    return b;
  }

  /** Los navegadores exigen un gesto del usuario antes de sonar. */
  unlock(): void {
    if (this.ctx?.state === "suspended") void this.ctx.resume();
  }

  setVolumes(s: Pick<Settings, "volumen" | "silencio">): void {
    const v = s.volumen;
    this.voz = s.silencio ? 0 : v.general * v.radio;
    if (!this.ctx || !this.master) return;
    const t = this.ctx.currentTime;
    // El oído percibe el volumen al cuadrado: así el mando resulta uniforme.
    this.master.gain.setTargetAtTime(s.silencio ? 0 : v.general ** 2, t, 0.03);
    for (const b of ["musica", "motores", "efectos", "radio"] as const) this.buses[b].gain.setTargetAtTime(v[b] ** 2, t, 0.03);
  }

  bus(b: Bus): GainNode {
    return this.buses[b];
  }

  get now(): number {
    return this.ctx?.currentTime ?? 0;
  }

  setListener(pos: Vec3, right: Vec3): void {
    this.pos = { x: pos.x, y: pos.y, z: pos.z };
    this.right = { x: right.x, y: right.y, z: right.z };
  }

  /** Salida colocada en el mundo: volumen, lado, aire que apaga los agudos y retraso. */
  at(p: Vec3, reach: number): { node: AudioNode; delay: number; dist: number } | null {
    if (!this.ctx) return null;
    const d = { x: p.x - this.pos.x, y: p.y - this.pos.y, z: p.z - this.pos.z };
    const dist = Math.hypot(d.x, d.y, d.z);
    const gain = this.ctx.createGain();
    gain.gain.value = Math.min(1, reach / (reach + dist * 1.6)) ** 1.25;
    const air = this.ctx.createBiquadFilter();
    air.type = "lowpass";
    air.frequency.value = Math.max(240, 17000 * Math.exp(-dist / 900));
    const pan = this.ctx.createStereoPanner();
    pan.pan.value = dist > 1 ? Math.max(-0.85, Math.min(0.85, (d.x * this.right.x + d.y * this.right.y + d.z * this.right.z) / dist)) : 0;
    air.connect(gain).connect(pan).connect(this.buses.efectos);
    if (this.space) {
      const send = this.ctx.createGain();
      send.gain.value = 0.12 + 0.3 * Math.min(1, dist / 1500);
      pan.connect(send).connect(this.space);
    }
    return { node: air, delay: Math.min(6, dist / SOUND_SPEED), dist };
  }

  noise(loop = false): AudioBufferSourceNode | null {
    if (!this.ctx || !this.noiseBuffer) return null;
    const s = this.ctx.createBufferSource();
    s.buffer = this.noiseBuffer;
    s.loop = loop;
    return s;
  }

  /** Nota con ataque y caída. Devuelve su volumen por si hay que modularlo. */
  tone(o: { tipo?: OscillatorType; f: number; f2?: number; t?: number; dur: number; vol: number; out: AudioNode; ataque?: number }): void {
    if (!this.ctx) return;
    const t = o.t ?? this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = o.tipo ?? "sine";
    osc.frequency.setValueAtTime(o.f, t);
    if (o.f2) osc.frequency.exponentialRampToValueAtTime(Math.max(1, o.f2), t + o.dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, o.vol), t + (o.ataque ?? 0.005));
    g.gain.exponentialRampToValueAtTime(0.0001, t + o.dur);
    osc.connect(g).connect(o.out);
    osc.start(t);
    osc.stop(t + o.dur + 0.05);
  }

  /** Golpe de ruido filtrado. */
  burst(o: { t?: number; dur: number; vol: number; out: AudioNode; tipo?: BiquadFilterType; f: number; f2?: number; q?: number; ataque?: number }): void {
    const src = this.noise(true);
    if (!this.ctx || !src) return;
    const t = o.t ?? this.ctx.currentTime;
    const f = this.ctx.createBiquadFilter();
    f.type = o.tipo ?? "lowpass";
    f.Q.value = o.q ?? 0.7;
    f.frequency.setValueAtTime(o.f, t);
    if (o.f2) f.frequency.exponentialRampToValueAtTime(o.f2, t + o.dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, o.vol), t + (o.ataque ?? 0.004));
    g.gain.exponentialRampToValueAtTime(0.0001, t + o.dur);
    src.connect(f).connect(g).connect(o.out);
    src.start(t, Math.random() * 2);
    src.stop(t + o.dur + 0.05);
  }
}
