import { heightAt, islandAt, normalAt } from "./gen/world.ts";
import { clamp, fbm } from "./noise.ts";
import { hash2, Rng } from "./rng.ts";
import type { ClimateKind, GeneratedWorld } from "./types.ts";

export type FloraSpecies = "pino" | "frondoso" | "palma" | "matorral";
export type FloraBatchKind = FloraSpecies | "roca0" | "roca1" | "roca2" | "roca3" | "hierba";

export interface FloraBatchData {
  kind: FloraBatchKind;
  isle: number;
  matrices: Float32Array;
}

export const TREE_CELL = 220;
export const GRASS_CELL = 28;
const TREES_PER_CELL = 260;

type Weights = readonly (readonly [FloraSpecies, number])[];

const MIX: Record<ClimateKind, { costa: Weights; interior: Weights }> = {
  templado: { costa: [["pino", 4], ["matorral", 4], ["frondoso", 2]], interior: [["frondoso", 5], ["pino", 3], ["matorral", 2]] },
  tropical: { costa: [["palma", 7], ["matorral", 3]], interior: [["frondoso", 6], ["palma", 2], ["matorral", 2]] },
  arido: { costa: [["palma", 3], ["matorral", 7]], interior: [["matorral", 8], ["pino", 2]] },
  frio: { costa: [["pino", 6], ["matorral", 4]], interior: [["pino", 9], ["matorral", 1]] },
  monzon: { costa: [["palma", 6], ["frondoso", 3], ["matorral", 1]], interior: [["frondoso", 7], ["palma", 2], ["matorral", 1]] },
  volcanico: { costa: [["palma", 4], ["matorral", 6]], interior: [["matorral", 5], ["pino", 3], ["frondoso", 2]] },
};

function pickSpecies(weights: Weights, roll: number): FloraSpecies {
  let left = roll * weights.reduce((s, [, w]) => s + w, 0);
  for (const [name, w] of weights) {
    left -= w;
    if (left <= 0) return name;
  }
  return weights[0][0];
}

function maskAt(world: GeneratedWorld, x: number, z: number): { veg: number; moist: number; built: number; sand: number } | null {
  const isle = islandAt(world, x, z);
  if (!isle) return null;
  const cell = (v: number, c: number): number => clamp(Math.round(((v - c + isle.half) / (2 * isle.half)) * (isle.res - 1)), 0, isle.res - 1);
  const k = (cell(z, isle.cz) * isle.res + cell(x, isle.cx)) * 4;
  return { veg: isle.maskB[k] / 255, moist: isle.maskB[k + 1] / 255, built: isle.maskB[k + 2] / 255, sand: isle.maskA[k + 3] / 255 };
}

function inTunnelMouth(world: GeneratedWorld, x: number, z: number): boolean {
  return world.tunnels.some((t) => Math.hypot(x - t.ax, z - t.az) < t.r * 2.2 || Math.hypot(x - t.bx, z - t.bz) < t.r * 2.2);
}

/** Escribe una matriz 4x4 (column-major) con rotación alrededor de Y. */
function pushYawMatrix(out: number[], x: number, y: number, z: number, yaw: number, sx: number, sy: number, sz: number): void {
  const half = yaw * 0.5;
  const qy = Math.sin(half);
  const qw = Math.cos(half);
  const y2 = qy + qy;
  const yy = qy * y2;
  const wy = qw * y2;
  out.push(
    (1 - yy) * sx, 0, -wy * sx, 0,
    0, sy, 0, 0,
    wy * sz, 0, (1 - yy) * sz, 0,
    x, y, z, 1,
  );
}

/** Escribe una matriz 4x4 (column-major) con rotación Euler XYZ idéntica a Three.js. */
function pushEulerMatrix(out: number[], x: number, y: number, z: number, ex: number, ey: number, ez: number, s: number): void {
  const c1 = Math.cos(ex * 0.5), s1 = Math.sin(ex * 0.5);
  const c2 = Math.cos(ey * 0.5), s2 = Math.sin(ey * 0.5);
  const c3 = Math.cos(ez * 0.5), s3 = Math.sin(ez * 0.5);
  const qx = s1 * c2 * c3 + c1 * s2 * s3;
  const qy = c1 * s2 * c3 - s1 * c2 * s3;
  const qz = c1 * c2 * s3 + s1 * s2 * c3;
  const qw = c1 * c2 * c3 - s1 * s2 * s3;
  const x2 = qx + qx, y2 = qy + qy, z2 = qz + qz;
  const xx = qx * x2, xy = qx * y2, xz = qx * z2;
  const yy = qy * y2, yz = qy * z2, zz = qz * z2;
  const wx = qw * x2, wy = qw * y2, wz = qw * z2;
  out.push(
    (1 - (yy + zz)) * s, (xy + wz) * s, (xz - wy) * s, 0,
    (xy - wz) * s, (1 - (xx + zz)) * s, (yz + wx) * s, 0,
    (xz + wy) * s, (yz - wx) * s, (1 - (xx + yy)) * s, 0,
    x, y, z, 1,
  );
}

export function sowTreeCell(world: GeneratedWorld, i: number, j: number, densidad: number, seed: number): FloraBatchData[] {
  const x0 = i * TREE_CELL;
  const z0 = j * TREE_CELL;
  const rng = new Rng(Math.floor(hash2(seed, i, j) * 4294967295));
  const mix = MIX[world.spec.clima.tipo];
  const bySpecies = new Map<FloraSpecies, number[]>();
  const count = Math.round(TREES_PER_CELL * densidad);
  for (let n = 0; n < count; n++) {
    // Se tiran siempre los mismos dados, se plante o no: así nada cambia de sitio.
    const x = x0 + rng.next() * TREE_CELL;
    const z = z0 + rng.next() * TREE_CELL;
    const roll = rng.next();
    const kind = rng.next();
    const size = rng.range(0.7, 1.25);
    const yaw = rng.range(0, Math.PI * 2);
    const m = maskAt(world, x, z);
    if (!m || m.built > 0.08 || roll > m.veg * 1.25) continue;
    if (fbm(world.seed + 501, x / 130, z / 130, 3) < -0.22) continue;
    const y = heightAt(world, x, z);
    if (y < 1.8 || inTunnelMouth(world, x, z)) continue;
    const species = pickSpecies(y < 22 ? mix.costa : mix.interior, kind);
    const s = size * (0.75 + 0.4 * m.moist);
    let list = bySpecies.get(species);
    if (!list) {
      list = [];
      bySpecies.set(species, list);
    }
    pushYawMatrix(list, x, y - 0.08, z, yaw, s, s * rng.range(0.9, 1.15), s);
  }
  const out: FloraBatchData[] = [];
  for (const [species, arr] of bySpecies) {
    if (arr.length > 0) out.push({ kind: species, isle: -1, matrices: new Float32Array(arr) });
  }
  const centerIsle = islandAt(world, x0 + TREE_CELL / 2, z0 + TREE_CELL / 2);
  if (centerIsle) {
    const isleIdx = world.islands.indexOf(centerIsle);
    const rockLists: number[][] = [[], [], [], []];
    for (let n = 0; n < Math.round(64 * (0.4 + 0.6 * densidad)); n++) {
      const x = x0 + rng.next() * TREE_CELL;
      const z = z0 + rng.next() * TREE_CELL;
      const roll = rng.next();
      const size = 0.35 + 3.6 * rng.next() ** 5;
      const pick = rng.int(0, 3);
      const ex = rng.range(-0.5, 0.5);
      const ey = rng.range(0, 6.28);
      const ez = rng.range(-0.5, 0.5);
      const m = maskAt(world, x, z);
      if (!m || m.built > 0.05) continue;
      const y = heightAt(world, x, z);
      if (y < -5 || inTunnelMouth(world, x, z)) continue;
      const slope = 1 - normalAt(world, x, z, 4).y;
      const chance = (slope > 0.07 && slope < 0.42 ? 0.75 : 0.08) + (y < 3 && slope > 0.04 ? 0.35 : 0) - m.sand * 0.45;
      if (roll > chance) continue;
      pushEulerMatrix(rockLists[pick], x, y - size * 0.22, z, ex, ey, ez, size);
    }
    for (let r = 0; r < 4; r++) {
      if (rockLists[r].length > 0) out.push({ kind: `roca${r}` as FloraBatchKind, isle: isleIdx, matrices: new Float32Array(rockLists[r]) });
    }
  }
  return out;
}

export function sowGrassCell(world: GeneratedWorld, i: number, j: number, densidad: number, seed: number): FloraBatchData[] {
  const x0 = i * GRASS_CELL;
  const z0 = j * GRASS_CELL;
  const rng = new Rng(Math.floor(hash2(seed, i, j) * 4294967295));
  const arr: number[] = [];
  const n = Math.round(190 * (0.4 + 0.6 * densidad));
  for (let k = 0; k < n; k++) {
    const x = x0 + rng.next() * GRASS_CELL;
    const z = z0 + rng.next() * GRASS_CELL;
    const roll = rng.next();
    const m = maskAt(world, x, z);
    if (!m || m.built > 0.1 || roll > m.veg * 1.6) continue;
    const y = heightAt(world, x, z);
    if (y < 1.6) continue;
    const s = rng.range(0.6, 1.35);
    pushYawMatrix(arr, x, y, z, rng.range(0, 6.28), s, s * rng.range(0.7, 1.25), s);
  }
  return arr.length > 0 ? [{ kind: "hierba", isle: -1, matrices: new Float32Array(arr) }] : [];
}
