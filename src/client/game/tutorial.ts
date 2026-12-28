import * as THREE from "three";
import type { Combat, Unidad } from "./combat.ts";
import type { FlightState } from "./flight.ts";
import type { Action, Input } from "./input.ts";

export interface TutorialView {
  vuelo: FlightState;
  combate: Combat;
  input: Input;
  altura: number;
  fijacion: number;
  bengalasUsadas: number;
}

interface Lesson {
  texto: (k: (a: Action) => string) => string;
  entrar?: (v: TutorialView) => void;
  hecho: (v: TutorialView, t: number) => boolean;
}

/** Lecciones de un minuto. Se aprenden volando y se pueden saltar. */
export class Tutorial {
  acabado = false;
  private at = 0;
  private t = 0;
  private entered = false;
  private turned = 0;
  private heading = 0;
  private dummy: Unidad | null = null;
  private flares = 0;
  private readonly lessons: Lesson[] = [
    { texto: (k) => `Mantén ${k("subir")} para despegar. Con ${k("bajar")} desciendes.`, hecho: (v) => v.altura > 22 },
    { texto: (k) => `Muévete con ${k("avanzar")}, ${k("retroceder")}, ${k("izquierda")} y ${k("derecha")}. El ratón o la palanca derecha giran el morro.`, hecho: (v, t) => t > 3 && Math.hypot(v.vuelo.vel.x, v.vuelo.vel.z) > 12 },
    { texto: (k) => `Pulsa ${k("transicion")}: los motores basculan y empiezas a volar como un avión.`, hecho: (v) => v.vuelo.transicion > 0.98 },
    {
      texto: () => "Ladea las alas y tira del morro para virar. Da media vuelta.",
      entrar: (v) => { this.heading = headingOf(v.vuelo); this.turned = 0; },
      hecho: (v) => {
        const h = headingOf(v.vuelo);
        this.turned += Math.abs(Math.atan2(Math.sin(h - this.heading), Math.cos(h - this.heading)));
        this.heading = h;
        return this.turned > 2.6;
      },
    },
    { texto: (k) => `Con ${k("avanzar")} subes la potencia y con ${k("turbo")} quemas batería a cambio de velocidad.`, hecho: (v, t) => t > 1.5 && (v.vuelo.turbo || v.vuelo.potencia > 0.95) },
    { texto: () => "Baja de 60 metros. A ras de suelo o detrás de una montaña, los radares te pierden.", hecho: (v) => v.altura < 60 && v.vuelo.transicion > 0.9 },
    {
      texto: (k) => `Hay un blanco de prácticas delante. Fíjalo con ${k("objetivo")}, espera el aro cerrado y lanza con ${k("disparar")}.`,
      entrar: (v) => this.placeDummy(v),
      hecho: () => this.dummy !== null && !this.dummy.viva,
    },
    { texto: (k) => `Cuando suene la alarma de misil, vira fuerte y suelta bengalas con ${k("bengalas")}. Prueba ahora.`, entrar: (v) => (this.flares = v.bengalasUsadas), hecho: (v) => v.bengalasUsadas > this.flares },
    { texto: (k) => `Para aterrizar, pulsa ${k("transicion")}, deja que frene y desciende despacio.`, hecho: (v) => v.vuelo.transicion < 0.05 },
  ];

  /** Coloca un dron inmóvil a la vista. Si te pasas de largo, aparece otro delante. */
  private placeDummy(v: TutorialView): void {
    if (this.dummy?.viva) v.combate.retire(this.dummy);
    const ahead = new THREE.Vector3(0, 0, -1).applyQuaternion(v.vuelo.q).setY(0).normalize().multiplyScalar(1300);
    const p = v.vuelo.pos.clone().add(ahead);
    p.y = Math.max(v.vuelo.pos.y + 40, 120);
    this.dummy = v.combate.addUnit("enjambre", "enemigo", p, "Blanco de prácticas");
  }

  texto(v: TutorialView): string {
    return this.acabado ? "" : this.lessons[this.at].texto((a) => v.input.label(a));
  }

  get paso(): { actual: number; total: number } {
    return { actual: this.at + 1, total: this.lessons.length };
  }

  /** Devuelve verdadero cuando se completa una lección. */
  update(dt: number, v: TutorialView): boolean {
    if (this.acabado) return false;
    const l = this.lessons[this.at];
    if (!this.entered) {
      this.entered = true;
      this.t = 0;
      l.entrar?.(v);
    }
    this.t += dt;
    if (this.dummy?.viva && this.dummy.pos.distanceTo(v.vuelo.pos) > 2600) this.placeDummy(v);
    if (!l.hecho(v, this.t)) return false;
    this.at++;
    this.entered = false;
    if (this.at >= this.lessons.length) this.acabado = true;
    return true;
  }

  skip(combate: Combat): void {
    if (this.dummy?.viva) combate.retire(this.dummy);
    this.acabado = true;
  }
}

function headingOf(s: FlightState): number {
  const f = new THREE.Vector3(0, 0, -1).applyQuaternion(s.q);
  return Math.atan2(f.x, -f.z);
}
