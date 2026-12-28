import { clamp } from "../noise.ts";
import type { Vec3 } from "../vec.ts";

/** Lo único que un radar necesita saber del mundo. */
export type HeightFn = (x: number, z: number) => number;

/** Recorre la línea entre dos puntos y dice si el terreno la corta. */
export function lineOfSight(ground: HeightFn, a: Vec3, b: Vec3, clearance = 1): boolean {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const dist = Math.hypot(dx, dz);
  if (dist < 1) return true;
  let d = 12;
  while (d < dist - 8) {
    const t = d / dist;
    const gap = a.y + (b.y - a.y) * t - Math.max(0, ground(a.x + dx * t, a.z + dz * t));
    if (gap < clearance) return false;
    // Lejos del suelo se avanza más deprisa; ninguna ladera sube tan rápido.
    d += clamp(gap * 0.4, 10, 90);
  }
  return true;
}

export interface Radar {
  pos: Vec3;
  alcance: number;
  activo: boolean;
}

export interface RadarReading {
  detectado: boolean;
  /** Fuerza de la señal, de 0 a 1. */
  fuerza: number;
  motivo: "visto" | "apagado" | "lejos" | "tapado" | "bajo";
}

/**
 * Detección real: alcance según el tamaño en el radar (raíz cuarta), línea de
 * visión y eco del suelo, que esconde a quien vuela pegado a él.
 */
export function radarDetects(ground: HeightFn, radar: Radar, target: Vec3, signature = 1): RadarReading {
  if (!radar.activo) return { detectado: false, fuerza: 0, motivo: "apagado" };
  const dist = Math.hypot(target.x - radar.pos.x, target.y - radar.pos.y, target.z - radar.pos.z);
  const reach = radar.alcance * Math.pow(clamp(signature, 0.01, 16), 0.25);
  if (dist > reach) return { detectado: false, fuerza: 0, motivo: "lejos" };
  const above = target.y - Math.max(0, ground(target.x, target.z));
  const clutter = 0.35 + 0.65 * clamp(above / 60, 0, 1);
  if (dist > reach * clutter) return { detectado: false, fuerza: 0, motivo: "bajo" };
  if (!lineOfSight(ground, radar.pos, target)) return { detectado: false, fuerza: 0, motivo: "tapado" };
  return { detectado: true, fuerza: clamp(1 - (dist / (reach * clutter)) ** 2, 0.05, 1), motivo: "visto" };
}
