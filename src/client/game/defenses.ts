import * as THREE from "three";
import { clamp } from "../../shared/noise.ts";
import { radarDetects, type RadarReading } from "../../shared/sim/radar.ts";
import type { Arena } from "./arena.ts";
import { ENEMY_WEAPONS, type Combat, type Unidad } from "./combat.ts";

export interface RadarPost {
  u: Unidad;
  ojo: THREE.Vector3;
  alcance: number;
  lectura: RadarReading;
}

interface Battery {
  u: Unidad;
  recarga: number;
}

const RADAR_RANGE = 6500;
const BATTERY_EYE = 3300;
const BATTERY_REACH = 5000;
const SCAN = 0.15;

/** Radares y baterías de un bando: lo que ve uno lo saben todos. */
export class Defenses {
  readonly radares: RadarPost[] = [];
  /** Señal que devuelve el dron ahora mismo, de 0 a 1. */
  exposicion = 0;
  /** Calidad del seguimiento: a partir de 0,8 disparan. */
  rastreo = 0;
  visto = false;
  /** Segundos totales a la vista. */
  segundosVisto = 0;
  /** El tiempo recorta el alcance de los radares. */
  clima = 1;
  private readonly batteries: Battery[] = [];
  private scan = 0;

  constructor(private readonly arena: Arena, private readonly combate: Combat) {}

  /** Conecta una instalación enemiga a la red. */
  link(u: Unidad): void {
    const s = u.sitio;
    if (!s) return;
    if (s.antena) this.radares.push({ u, ojo: s.antena.getWorldPosition(new THREE.Vector3()), alcance: u.sitio?.sitio.tipo === "radar" ? RADAR_RANGE : BATTERY_EYE, lectura: { detectado: false, fuerza: 0, motivo: "lejos" } });
    if (s.lanzador) this.batteries.push({ u, recarga: 2.5 });
  }

  get activos(): number {
    return this.radares.filter((r) => r.u.viva).length;
  }

  step(dt: number, firma: number): void {
    const me = this.combate.jugador;
    this.scan -= dt;
    if (this.scan <= 0) {
      this.scan = SCAN;
      this.exposicion = 0;
      this.visto = false;
      for (const r of this.radares) {
        r.lectura = radarDetects(this.arena.crudo, { pos: r.ojo, alcance: r.alcance * this.clima, activo: r.u.viva && me.viva }, me.pos, firma);
        if (!r.lectura.detectado) continue;
        this.visto = true;
        this.exposicion = Math.max(this.exposicion, r.lectura.fuerza);
      }
    }
    if (this.visto) this.segundosVisto += dt;
    this.rastreo = clamp(this.rastreo + dt * (this.visto ? 0.22 + this.exposicion * 0.45 : -0.28), 0, 1);
    for (const b of this.batteries) {
      const launcher = b.u.sitio?.lanzador;
      if (!b.u.viva || !launcher) continue;
      b.recarga -= dt;
      if (this.rastreo < 0.35 || !me.viva) continue;
      launcher.apuntar(me.pos, dt);
      if (this.rastreo < 0.8 || b.recarga > 0) continue;
      const from = launcher.boca.getWorldPosition(new THREE.Vector3());
      const to = me.pos.clone().sub(from);
      if (to.length() > BATTERY_REACH || !this.arena.despejado(from.clone().setY(from.y + 2), me.pos)) continue;
      const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(launcher.boca.getWorldQuaternion(new THREE.Quaternion()));
      if (dir.dot(to.normalize()) < 0.93) continue;
      b.recarga = 9 + Math.random() * 4;
      this.combate.fire(ENEMY_WEAPONS.tierraAire, "arpon", from, dir, 45, me, "enemigo");
    }
  }
}
