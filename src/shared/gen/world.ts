import { clamp, fbm, smoothstep } from "../noise.ts";
import { hashString } from "../rng.ts";
import type { GeneratedWorld, IslandData, IslandSpec, WorldSpec } from "../types.ts";
import { carveRivers, hydraulicErosion, thermalErosion } from "./erosion.ts";
import { placeFormations, placeSites, placeTunnels } from "./sites.ts";
import { buildTerrain, GRID_MARGIN, SEA_FLOOR } from "./terrain.ts";

export const WORLD_RES = 512;

export type Progress = (fraction: number, text: string) => void;

/** Construye el mundo. Con la misma ficha, semilla y resolución, el resultado es idéntico. */
export function generateWorld(spec: WorldSpec, seed: number, onProgress: Progress = () => {}, res = WORLD_RES): GeneratedWorld {
  const world: GeneratedWorld = { spec, seed, islands: [], sites: [], formations: [], tunnels: [], notes: [] };
  const n = spec.islas.length;
  spec.islas.forEach((isle, i) => {
    const base = hashString(`${seed}:${isle.id}`);
    const step = (f: number, text: string): void => onProgress((i + f) / n, `${isle.nombre}: ${text}`);
    const data = buildIsland(spec, isle, base, res, step);
    step(0.9, "levantando instalaciones");
    const sites = placeSites(data, base + 5, world.notes);
    world.islands.push(data);
    world.sites.push(...sites);
    world.formations.push(...placeFormations(data, base + 6));
    world.tunnels.push(...placeTunnels(data, base + 7, sites, (x, z) => bicubic(data, x, z)));
  });
  onProgress(1, "Mundo terminado");
  return world;
}

function buildIsland(spec: WorldSpec, isle: IslandSpec, seed: number, res: number, step: (f: number, t: string) => void): IslandData {
  const half = isle.radioKm * 1000 * GRID_MARGIN;
  const cell = (2 * half) / (res - 1);
  const cx = isle.posicion.x * 1000;
  const cz = isle.posicion.y * 1000;
  step(0, "levantando la roca");
  const raw = buildTerrain(isle, spec.clima, seed, res);
  const h = raw.height;
  step(0.2, "miles de años de lluvia");
  const soft = isle.geologia === "dunas" || isle.geologia === "atolon";
  const hardness = raw.lava;
  const strength = (0.35 + isle.humedad * 0.9) * (soft ? 0.12 : isle.geologia === "karst" ? 0.4 : 1) * (isle.rasgos.includes("barranco") ? 1.5 : 1);
  const sediment = hydraulicErosion(h, res, cell, seed + 1, strength, hardness);
  step(0.65, "desprendimientos y playas");
  thermalErosion(h, res, cell, soft ? 0.65 : isle.geologia === "karst" ? 3.2 : 1.35, 10);
  shapeCoast(h, res, isle, cell);
  step(0.75, "buscando los ríos");
  const wet = isle.humedad * (isle.rasgos.includes("rio") ? 1.35 : 0.8) * (soft ? 0.15 : 1);
  const { flow, rivers } = carveRivers(h, res, half, cx, cz, wet, isle.rasgos.includes("barranco") ? 7 : 2.6);

  let maxHeight = 0;
  for (let k = 0; k < h.length; k++) if (h[k] > maxHeight) maxHeight = h[k];
  step(0.85, "sembrando");
  const data: IslandData = { spec: isle, cx, cz, half, res, height: h, maskA: new Uint8Array(res * res * 4), maskB: new Uint8Array(res * res * 4), maxHeight, rivers };
  paintMasks(data, spec, seed + 2, raw.lava, raw.sand, sediment, flow, cell);
  return data;
}

/** Las costas tendidas se vuelven playa; las abruptas conservan su acantilado. */
function shapeCoast(h: Float32Array, res: number, isle: IslandSpec, cell: number): void {
  const beach = isle.rasgos.includes("playa") ? 1 : 0.45;
  const src = Float32Array.from(h);
  for (let j = 1; j < res - 1; j++) {
    for (let i = 1; i < res - 1; i++) {
      const k = j * res + i;
      const v = src[k];
      if (v > 14 || v < -8) continue;
      const slope = Math.hypot(src[k + 1] - src[k - 1], src[k + res] - src[k - res]) / (2 * cell);
      const m = smoothstep(0.55, 0.12, slope) * beach;
      const flat = v > 0 ? v * v * 0.055 + v * 0.2 : v * 0.6;
      h[k] = v + (flat - v) * m;
    }
  }
}

function paintMasks(d: IslandData, spec: WorldSpec, seed: number, lava: Float32Array, sand: Float32Array, sediment: Float32Array, flow: Float32Array, cell: number): void {
  const { res, height: h, maskA, maskB, spec: isle } = d;
  const byte = (v: number): number => Math.round(clamp(v, 0, 1) * 255);
  const forest = isle.rasgos.includes("bosque") ? 1 : 0.6;
  // Baja 6,5 grados por cada mil metros de altura.
  const snowLine = (spec.clima.temperatura - 1) / 0.0065;
  const treeLine = Math.max(120, snowLine * 0.72);
  const flowNorm = 1 / Math.log(res * res * 0.05);
  const wind = (spec.clima.direccionViento * Math.PI) / 180;
  for (let j = 0; j < res; j++) {
    for (let i = 0; i < res; i++) {
      const k = j * res + i;
      const l = i > 0 ? k - 1 : k;
      const r = i < res - 1 ? k + 1 : k;
      const u = j > 0 ? k - res : k;
      const b = j < res - 1 ? k + res : k;
      const gx = (h[r] - h[l]) / (2 * cell);
      const gz = (h[b] - h[u]) / (2 * cell);
      const slope = Math.hypot(gx, gz);
      const y = h[k];
      const f = clamp(Math.log(flow[k]) * flowNorm, 0, 1);
      const patch = 0.5 + 0.5 * fbm(seed, i * (6.4 / res) * 3, j * (6.4 / res) * 3, 4);
      // La ladera que recibe el viento húmedo recoge la lluvia.
      const windward = clamp(gx * Math.sin(wind) - gz * Math.cos(wind), -0.5, 0.5);
      const moisture = clamp(isle.humedad * 0.75 + f * 0.45 + windward * 0.35 + (patch - 0.5) * 0.25, 0, 1);
      const beach = smoothstep(7, 2.2, y) * smoothstep(0.4, 0.14, slope);
      const drift = spec.clima.polvo * smoothstep(0.25, 0.05, slope) * smoothstep(0.1, -0.25, windward) * 0.8;
      const s = clamp(Math.max(beach, sand[k], drift), 0, 1);
      const snow = smoothstep(snowLine, snowLine + 260, y + (patch - 0.5) * 260) * smoothstep(1.3, 0.6, slope);
      const green = y < 1.6 ? 0 : smoothstep(0.95, 0.4, slope) * smoothstep(treeLine, treeLine * 0.6, y) * smoothstep(0.18, 0.62, moisture) * smoothstep(0.3, 0.62, patch * 0.7 + forest * 0.3) * (1 - lava[k] * 0.92) * (1 - s * 0.9) * (1 - snow);
      maskA[k * 4] = byte(f);
      maskA[k * 4 + 1] = byte(sediment[k] / 6);
      maskA[k * 4 + 2] = byte(lava[k]);
      maskA[k * 4 + 3] = byte(s);
      maskB[k * 4] = byte(green * (0.55 + 0.45 * forest));
      maskB[k * 4 + 1] = byte(moisture);
      maskB[k * 4 + 3] = byte(snow);
    }
  }
}

function cubic(a: number, b: number, c: number, d: number, t: number): number {
  return b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
}

function bicubic(d: IslandData, x: number, z: number): number {
  const { res, height: h } = d;
  const gx = ((x - d.cx) / d.half + 1) * 0.5 * (res - 1);
  const gz = ((z - d.cz) / d.half + 1) * 0.5 * (res - 1);
  const i = Math.floor(gx);
  const j = Math.floor(gz);
  if (i < 1 || j < 1 || i > res - 3 || j > res - 3) return SEA_FLOOR;
  const u = gx - i;
  const v = gz - j;
  const row = (q: number): number => {
    const k = (j + q) * res + i;
    return cubic(h[k - 1], h[k], h[k + 1], h[k + 2], u);
  };
  return cubic(row(-1), row(0), row(1), row(2), v);
}

export function islandAt(w: GeneratedWorld, x: number, z: number): IslandData | null {
  let best: IslandData | null = null;
  let bestDist = Infinity;
  for (const d of w.islands) {
    const ox = Math.abs(x - d.cx);
    const oz = Math.abs(z - d.cz);
    if (ox >= d.half || oz >= d.half) continue;
    const dist = (ox * ox + oz * oz) / (d.half * d.half);
    if (dist < bestDist) {
      bestDist = dist;
      best = d;
    }
  }
  return best;
}

/** Altura sin el detalle fino: rápida, para radares y rutas. */
export function rawHeightAt(w: GeneratedWorld, x: number, z: number): number {
  let h = SEA_FLOOR;
  for (const d of w.islands) {
    if (Math.abs(x - d.cx) < d.half && Math.abs(z - d.cz) < d.half) h = Math.max(h, bicubic(d, x, z));
  }
  return h;
}

/** Altura exacta del suelo. La malla visible y los choques usan esta misma función. */
export function heightAt(w: GeneratedWorld, x: number, z: number): number {
  const h = rawHeightAt(w, x, z);
  if (h < 1.5) return h;
  const d = islandAt(w, x, z);
  if (!d) return h;
  const i = clamp(Math.round(((x - d.cx) / d.half + 1) * 0.5 * (d.res - 1)), 1, d.res - 2);
  const j = clamp(Math.round(((z - d.cz) / d.half + 1) * 0.5 * (d.res - 1)), 1, d.res - 2);
  const k = j * d.res + i;
  const cell = (2 * d.half) / (d.res - 1);
  const slope = Math.hypot(d.height[k + 1] - d.height[k - 1], d.height[k + d.res] - d.height[k - d.res]) / (2 * cell);
  const calm = (1 - d.maskB[k * 4 + 2] / 255) * (1 - 0.8 * (d.maskA[k * 4 + 3] / 255)) * smoothstep(1.5, 6, h);
  const amp = (0.35 + 5.5 * smoothstep(0.25, 1.4, slope)) * calm;
  return amp > 0.01 ? h + amp * fbm(w.seed + 77, x / 34, z / 34, 5) : h;
}

export function normalAt(w: GeneratedWorld, x: number, z: number, e = 2): { x: number; y: number; z: number } {
  const nx = heightAt(w, x - e, z) - heightAt(w, x + e, z);
  const nz = heightAt(w, x, z - e) - heightAt(w, x, z + e);
  const l = Math.hypot(nx, 2 * e, nz);
  return { x: nx / l, y: (2 * e) / l, z: nz / l };
}

/** Verdadero si el punto está dentro de la roca. Los túneles son aire. */
export function isSolid(w: GeneratedWorld, x: number, y: number, z: number): boolean {
  if (y > heightAt(w, x, z)) return false;
  for (const t of w.tunnels) {
    const dx = t.bx - t.ax;
    const dz = t.bz - t.az;
    const s = clamp(((x - t.ax) * dx + (z - t.az) * dz) / (dx * dx + dz * dz), 0, 1);
    if (Math.hypot(x - t.ax - dx * s, y - t.y, z - t.az - dz * s) < t.r) return false;
  }
  return true;
}

/** Huella de todo lo generado, para comprobar que dos mundos son el mismo. */
export function hashWorld(w: GeneratedWorld): string {
  let h = 0x811c9dc5;
  const eat = (bytes: Uint8Array): void => {
    for (let i = 0; i < bytes.length; i++) h = Math.imul(h ^ bytes[i], 0x01000193);
  };
  for (const d of w.islands) {
    eat(new Uint8Array(d.height.buffer, d.height.byteOffset, d.height.byteLength));
    eat(d.maskA);
    eat(d.maskB);
  }
  const rest = hashString(JSON.stringify([w.sites, w.formations, w.tunnels, w.islands.map((d) => d.rivers)]));
  return (h >>> 0).toString(16).padStart(8, "0") + rest.toString(16).padStart(8, "0");
}

/** Memoria que el trabajador de generación entrega sin copiar. */
export function worldBuffers(w: GeneratedWorld): ArrayBuffer[] {
  return w.islands.flatMap((d) => [d.height.buffer, d.maskA.buffer, d.maskB.buffer] as ArrayBuffer[]);
}
