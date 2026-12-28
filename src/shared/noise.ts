import { hash2, hashInt } from "./rng.ts";

export const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export function smoothstep(a: number, b: number, v: number): number {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

const GRAD = new Float64Array(64);
for (let i = 0; i < 32; i++) {
  GRAD[i * 2] = Math.cos((i / 32) * Math.PI * 2);
  GRAD[i * 2 + 1] = Math.sin((i / 32) * Math.PI * 2);
}

function corner(seed: number, ix: number, iy: number, dx: number, dy: number): number {
  const g = (hashInt(seed, ix, iy) & 31) * 2;
  return GRAD[g] * dx + GRAD[g + 1] * dy;
}

/** Ruido de gradiente, aproximadamente entre -1 y 1. */
export function gnoise(seed: number, x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const v = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
  const a = corner(seed, ix, iy, fx, fy);
  const b = corner(seed, ix + 1, iy, fx - 1, fy);
  const c = corner(seed, ix, iy + 1, fx, fy - 1);
  const d = corner(seed, ix + 1, iy + 1, fx - 1, fy - 1);
  return (a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v) * 1.5;
}

export function fbm(seed: number, x: number, y: number, octaves: number, gain = 0.5): number {
  let sum = 0;
  let amp = 1;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    sum += gnoise(seed + o * 1013, x, y) * amp;
    norm += amp;
    amp *= gain;
    // El giro entre octavas evita que se vean las direcciones de la rejilla.
    const nx = 1.6 * x - 1.2 * y + 17.3;
    y = 1.2 * x + 1.6 * y - 9.1;
    x = nx;
  }
  return sum / norm;
}

/** Crestas afiladas, entre 0 y 1. El detalle se concentra en las cumbres. */
export function ridged(seed: number, x: number, y: number, octaves: number): number {
  let sum = 0;
  let amp = 0.5;
  let weight = 1;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    let n = 1 - Math.min(1, Math.abs(gnoise(seed + o * 733, x, y)));
    n = n * n * weight;
    weight = clamp(n * 1.8, 0, 1);
    sum += n * amp;
    norm += amp;
    amp *= 0.5;
    const nx = 1.62 * x - 1.18 * y + 5.7;
    y = 1.18 * x + 1.62 * y + 3.1;
    x = nx;
  }
  return sum / norm;
}

export interface Cell {
  f1: number;
  f2: number;
  id: number;
}

export function worley(seed: number, x: number, y: number): Cell {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  let f1 = 9;
  let f2 = 9;
  let id = 0;
  for (let j = -1; j <= 1; j++) {
    for (let i = -1; i <= 1; i++) {
      const cx = ix + i;
      const cy = iy + j;
      const px = cx + 0.1 + 0.8 * hash2(seed, cx, cy) - x;
      const py = cy + 0.1 + 0.8 * hash2(seed + 91, cx, cy) - y;
      const d = Math.sqrt(px * px + py * py);
      if (d < f1) {
        f2 = f1;
        f1 = d;
        id = hash2(seed + 183, cx, cy);
      } else if (d < f2) f2 = d;
    }
  }
  return { f1, f2, id };
}
