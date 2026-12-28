import type { DroneModelId, OwnedDrone, WeaponId } from "./types.ts";

export interface DroneModel {
  id: DroneModelId;
  nombre: string;
  papel: string;
  descripcion: string;
  precio: number;
  /** Segundos que tarda la máquina en fabricarlo. */
  fabricacion: number;
  masaKg: number;
  /** Velocidades en m/s. */
  velMax: number;
  velPerdida: number;
  /** Empuje horizontal y vertical en múltiplos de su peso. */
  empuje: number;
  empujeVertical: number;
  /** Giro máximo en rad/s: cabeceo, alabeo y guiñada. */
  giro: { cabeceo: number; alabeo: number; guinada: number };
  casco: number;
  /** Segundos de vuelo a ritmo de crucero. */
  bateria: number;
  /** Tamaño en el radar: 1 es el dron básico. */
  firma: number;
  anclajes: number;
  cargaKg: number;
  /** Alcance de sus sensores en metros. */
  sensores: number;
  arquitectura: "basculante" | "cuatro-toberas" | "canard" | "ala-volante" | "doble-viga" | "tandem";
}

export const DRONES: Record<DroneModelId, DroneModel> = {
  vencejo: {
    id: "vencejo", nombre: "VX-1 Vencejo", papel: "Polivalente", descripcion: "Dos góndolas basculantes, cuatro anclajes y ninguna virtud secreta. La máquina siempre recuerda cómo hacerlo.",
    precio: 1800, fabricacion: 45, masaKg: 420, velMax: 150, velPerdida: 32, empuje: 0.95, empujeVertical: 1.55,
    giro: { cabeceo: 1.5, alabeo: 3.0, guinada: 0.8 }, casco: 100, bateria: 720, firma: 1, anclajes: 4, cargaKg: 80, sensores: 4500, arquitectura: "basculante",
  },
  libelula: {
    id: "libelula", nombre: "LK-4 Libélula", papel: "Interceptor", descripcion: "Cuatro toberas orientables sobre un cuerpo de avispa. Gira donde otros piden permiso, pero bebe batería.",
    precio: 7200, fabricacion: 110, masaKg: 310, velMax: 205, velPerdida: 26, empuje: 1.45, empujeVertical: 2.1,
    giro: { cabeceo: 2.5, alabeo: 4.6, guinada: 1.6 }, casco: 70, bateria: 480, firma: 0.85, anclajes: 4, cargaKg: 20, sensores: 5200, arquitectura: "cuatro-toberas",
  },
  martin: {
    id: "martin", nombre: "MP-9 Martín", papel: "Reconocimiento", descripcion: "Alas largas, canard y una torreta óptica que ve la matrícula de una boya. Planea con los motores casi dormidos.",
    precio: 5400, fabricacion: 95, masaKg: 360, velMax: 165, velPerdida: 24, empuje: 0.8, empujeVertical: 1.45,
    giro: { cabeceo: 1.3, alabeo: 2.1, guinada: 0.7 }, casco: 75, bateria: 1300, firma: 0.6, anclajes: 2, cargaKg: 40, sensores: 9500, arquitectura: "canard",
  },
  manta: {
    id: "manta", nombre: "S-0 Manta", papel: "Sigilo", descripcion: "Ala volante sin cola con las armas dentro. En el radar es una gaviota; con las compuertas abiertas, no.",
    precio: 16500, fabricacion: 190, masaKg: 520, velMax: 178, velPerdida: 36, empuje: 0.9, empujeVertical: 1.4,
    giro: { cabeceo: 1.4, alabeo: 2.7, guinada: 0.45 }, casco: 85, bateria: 860, firma: 0.18, anclajes: 4, cargaKg: 60, sensores: 6000, arquitectura: "ala-volante",
  },
  alcatraz: {
    id: "alcatraz", nombre: "AH-7 Alcatraz", papel: "Ataque pesado", descripcion: "Doble viga, blindaje remachado y ocho anclajes. No esquiva: discute.",
    precio: 14200, fabricacion: 210, masaKg: 1150, velMax: 132, velPerdida: 38, empuje: 0.82, empujeVertical: 1.32,
    giro: { cabeceo: 0.95, alabeo: 1.6, guinada: 0.5 }, casco: 220, bateria: 800, firma: 1.9, anclajes: 8, cargaKg: 120, sensores: 5000, arquitectura: "doble-viga",
  },
  pelicano: {
    id: "pelicano", nombre: "C-2 Pelícano", papel: "Transporte", descripcion: "Dos alas en tándem y una bodega que se abre por debajo. Huele a pescado y a medicinas.",
    precio: 9800, fabricacion: 150, masaKg: 980, velMax: 124, velPerdida: 28, empuje: 0.85, empujeVertical: 1.6,
    giro: { cabeceo: 1.0, alabeo: 1.7, guinada: 0.7 }, casco: 160, bateria: 1050, firma: 1.6, anclajes: 2, cargaKg: 400, sensores: 4800, arquitectura: "tandem",
  },
};

export interface WeaponModel {
  id: WeaponId;
  nombre: string;
  descripcion: string;
  precio: number;
  guia: "calor" | "radar" | "suelo" | "antirradar" | "ninguna";
  alcance: number;
  velMax: number;
  aceleracion: number;
  giro: number;
  motor: number;
  dano: number;
  radio: number;
}

export const WEAPONS: Record<WeaponId, WeaponModel> = {
  avispa: { id: "avispa", nombre: "Avispa", descripcion: "Aire contra aire por calor. Pequeño, rápido, rencoroso.", precio: 90, guia: "calor", alcance: 3200, velMax: 430, aceleracion: 260, giro: 2.6, motor: 7, dano: 55, radio: 9 },
  arpon: { id: "arpon", nombre: "Arpón", descripcion: "Aire contra aire de largo alcance, guiado por radar.", precio: 210, guia: "radar", alcance: 7500, velMax: 560, aceleracion: 210, giro: 1.7, motor: 13, dano: 90, radio: 14 },
  martillo: { id: "martillo", nombre: "Martillo", descripcion: "Contra tierra y barcos. Abre hormigón.", precio: 170, guia: "suelo", alcance: 5200, velMax: 330, aceleracion: 150, giro: 1.3, motor: 12, dano: 160, radio: 26 },
  sirena: { id: "sirena", nombre: "Sirena", descripcion: "Persigue la voz de los radares encendidos.", precio: 240, guia: "antirradar", alcance: 9000, velMax: 480, aceleracion: 190, giro: 1.5, motor: 15, dano: 130, radio: 20 },
  cerilla: { id: "cerilla", nombre: "Cerilla", descripcion: "Cohete sin guía. Barato y sincero.", precio: 25, guia: "ninguna", alcance: 1800, velMax: 390, aceleracion: 420, giro: 0, motor: 2.4, dano: 40, radio: 11 },
};

export const FLARE_PRICE = 12;

export interface Upgrade {
  id: string;
  nombre: string;
  descripcion: string;
  precio: number;
  efecto: Partial<Record<"velMax" | "empuje" | "casco" | "bateria" | "firma" | "sensores" | "cargaKg", number>>;
}

/** Cada efecto multiplica la característica del dron. */
export const UPGRADES: Record<string, Upgrade> = {
  celdas: { id: "celdas", nombre: "Celdas de grafeno", descripcion: "Un tercio más de batería.", precio: 2200, efecto: { bateria: 1.33 } },
  toberas: { id: "toberas", nombre: "Toberas cerámicas", descripcion: "Más empuje y algo más de punta.", precio: 3100, efecto: { empuje: 1.2, velMax: 1.08 } },
  blindaje: { id: "blindaje", nombre: "Blindaje espaciado", descripcion: "Aguanta más y acelera menos.", precio: 2600, efecto: { casco: 1.4, empuje: 0.94 } },
  absorbente: { id: "absorbente", nombre: "Pintura absorbente", descripcion: "El radar te ve la mitad.", precio: 4800, efecto: { firma: 0.55 } },
  optica: { id: "optica", nombre: "Óptica Zenda", descripcion: "Sensores de mayor alcance.", precio: 1900, efecto: { sensores: 1.4 } },
};

export function droneStats(drone: Pick<OwnedDrone, "modelo" | "mejoras">): DroneModel {
  const out: DroneModel = { ...DRONES[drone.modelo], giro: { ...DRONES[drone.modelo].giro } };
  for (const id of drone.mejoras) {
    const up = UPGRADES[id];
    if (!up) continue;
    for (const key of Object.keys(up.efecto) as (keyof Upgrade["efecto"])[]) out[key] *= up.efecto[key] ?? 1;
  }
  return out;
}
