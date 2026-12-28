import { clamp, smoothstep } from "../noise.ts";
import { Rng } from "../rng.ts";
import type { Formation, GeneratedSite, IslandData, SiteKind, Tunnel } from "../types.ts";

/** Radio en metros del terreno que ocupa cada instalación. */
export const SITE_RADIUS: Record<SiteKind, number> = {
  puerto: 95, pueblo: 120, fabrica: 105, antena: 38, radar: 46, base: 115, ruina: 75, desaladora: 85, bateria: 42, deposito: 65,
};

interface Spot {
  i: number;
  j: number;
  h: number;
  slope: number;
  /** Diferencia con la altura media de alrededor: positiva en cimas. */
  prominence: number;
  /** Metros hasta el mar, con tope. */
  coast: number;
  flow: number;
}

/** Cuánto le conviene un lugar a cada instalación. Más es mejor. */
const TASTE: Record<SiteKind, (s: Spot, top: number) => number> = {
  puerto: (s) => -Math.abs(s.coast - 60) * 0.03 - s.h * 0.12 - s.slope * 6,
  pueblo: (s) => -s.slope * 14 - s.h * 0.008 - Math.abs(s.coast - 260) * 0.002 + s.flow * 1.5,
  fabrica: (s) => -s.slope * 13 - s.h * 0.012 - s.coast * 0.001,
  antena: (s, top) => (s.h / top) * 5 + s.prominence * 0.05 - s.slope * 2,
  radar: (s, top) => (s.h / top) * 3.4 + s.prominence * 0.06 - s.slope * 3.5,
  base: (s) => -s.slope * 15 + Math.min(s.h, 220) * 0.004,
  ruina: (s) => -s.slope * 5 + s.prominence * 0.02 + s.flow,
  desaladora: (s) => -Math.abs(s.coast - 90) * 0.025 - s.slope * 9 - s.h * 0.08,
  bateria: (s, top) => (s.h / top) * 1.6 + s.prominence * 0.04 - s.slope * 5 - s.coast * 0.0008,
  deposito: (s) => -s.slope * 12 - s.flow * 2 + Math.min(s.coast, 600) * 0.001,
};

export function placeSites(isle: IslandData, seed: number, notes: string[]): GeneratedSite[] {
  const { res, height: h, half, cx, cz } = isle;
  const cell = (2 * half) / (res - 1);
  const rng = new Rng(seed);
  const world = (i: number): number => ((i / (res - 1)) * 2 - 1) * half;
  const at = (i: number, j: number): number => h[clamp(j, 0, res - 1) * res + clamp(i, 0, res - 1)];

  const survey = (i: number, j: number): Spot => {
    const here = at(i, j);
    const reach = Math.max(2, Math.round(90 / cell));
    let mean = 0;
    let lo = here;
    let hi = here;
    for (let a = 0; a < 8; a++) {
      const v = at(i + Math.round(Math.cos((a * Math.PI) / 4) * reach), j + Math.round(Math.sin((a * Math.PI) / 4) * reach));
      mean += v / 8;
      lo = Math.min(lo, v);
      hi = Math.max(hi, v);
    }
    let coast = 1200;
    for (let a = 0; a < 12; a++) {
      const dx = Math.cos((a * Math.PI) / 6);
      const dy = Math.sin((a * Math.PI) / 6);
      for (let d = 1; d * cell < coast; d++) {
        if (at(Math.round(i + dx * d), Math.round(j + dy * d)) < 0) {
          coast = d * cell;
          break;
        }
      }
    }
    return { i, j, h: here, slope: (hi - lo) / (2 * reach * cell), prominence: here - mean, coast, flow: isle.maskA[(j * res + i) * 4] / 255 };
  };

  const spots: Spot[] = [];
  for (let tries = 0; tries < 14000 && spots.length < 900; tries++) {
    const i = rng.int(4, res - 5);
    const j = rng.int(4, res - 5);
    if (at(i, j) >= 1.5) spots.push(survey(i, j));
  }
  if (spots.length === 0) throw new Error(`La isla ${isle.spec.nombre} no tiene tierra firme`);

  const placed: GeneratedSite[] = [];
  for (const site of isle.spec.instalaciones) {
    const radius = SITE_RADIUS[site.tipo];
    const wish = site.posicion ? { x: site.posicion.x * isle.spec.radioKm * 1000, z: site.posicion.y * isle.spec.radioKm * 1000 } : null;
    let best = spots[0];
    let bestScore = -Infinity;
    for (const s of spots) {
      const x = world(s.i);
      const z = world(s.j);
      let score = TASTE[site.tipo](s, Math.max(30, isle.maxHeight));
      if (wish) score -= Math.hypot(x - wish.x, z - wish.z) / 90;
      for (const p of placed) {
        const gap = Math.hypot(cx + x - p.x, cz + z - p.z) - radius - p.radio;
        if (gap < 60) score -= 40 + (60 - gap);
      }
      if (score > bestScore) {
        bestScore = score;
        best = s;
      }
    }
    let relocated = false;
    if (wish) {
      const wi = Math.round((wish.x / half + 1) * 0.5 * (res - 1));
      const wj = Math.round((wish.z / half + 1) * 0.5 * (res - 1));
      relocated = wi < 0 || wj < 0 || wi >= res || wj >= res || at(wi, wj) < 1.5;
      if (relocated) notes.push(`${site.nombre} estaba en el mar: se construye en tierra, en ${isle.spec.nombre}.`);
    }
    const y = Math.max(2.6, best.h);
    // Mira hacia la bajada: los muelles, al mar; las bases, al valle.
    const gx = at(best.i + 3, best.j) - at(best.i - 3, best.j);
    const gz = at(best.i, best.j + 3) - at(best.i, best.j - 3);
    const rot = Math.abs(gx) + Math.abs(gz) > 0.01 ? Math.atan2(-gx, -gz) : rng.range(0, Math.PI * 2);
    const out: GeneratedSite = {
      id: site.id, tipo: site.tipo, nombre: site.nombre, faccion: site.faccion, isla: isle.spec.id,
      x: cx + world(best.i), y, z: cz + world(best.j), rot, radio: radius, recolocada: relocated,
    };
    flatten(isle, out, cell);
    placed.push(out);
  }
  return placed;
}

function flatten(isle: IslandData, s: GeneratedSite, cell: number): void {
  const { res, half } = isle;
  const ci = ((s.x - isle.cx) / half + 1) * 0.5 * (res - 1);
  const cj = ((s.z - isle.cz) / half + 1) * 0.5 * (res - 1);
  const reach = Math.ceil((s.radio * 1.9) / cell) + 1;
  const coastal = s.tipo === "puerto" || s.tipo === "desaladora";
  for (let j = Math.max(0, Math.floor(cj - reach)); j <= Math.min(res - 1, cj + reach); j++) {
    for (let i = Math.max(0, Math.floor(ci - reach)); i <= Math.min(res - 1, ci + reach); i++) {
      const d = Math.hypot(i - ci, j - cj) * cell;
      const m = smoothstep(s.radio * 1.9, s.radio * 0.95, d);
      if (m <= 0) continue;
      const k = j * res + i;
      // El muelle conserva su agua: solo se nivela lo que ya era tierra.
      if (coastal && isle.height[k] < 0 && d > cell * 1.5) continue;
      isle.height[k] += (s.y - isle.height[k]) * m;
      isle.maskB[k * 4 + 2] = Math.max(isle.maskB[k * 4 + 2], Math.round(m * 255));
      isle.maskB[k * 4] = Math.round(isle.maskB[k * 4] * (1 - m));
    }
  }
}

export function placeFormations(isle: IslandData, seed: number): Formation[] {
  const { res, height: h, half } = isle;
  const rng = new Rng(seed);
  const out: Formation[] = [];
  const has = (f: "arco" | "acantilado"): boolean => isle.spec.rasgos.includes(f);
  const arches = has("arco") ? 4 : isle.spec.geologia === "karst" ? 2 : 0;
  const pillars = (has("acantilado") ? 7 : 2) + (isle.spec.geologia === "karst" ? 8 : 0);
  const cell = (2 * half) / (res - 1);
  const step = Math.max(2, Math.round(70 / cell));
  for (let tries = 0; tries < 6000 && out.length < arches + pillars; tries++) {
    const i = rng.int(step, res - 1 - step);
    const j = rng.int(step, res - 1 - step);
    const y = h[j * res + i];
    if (y > -1.5 || y < -14) continue;
    const gx = h[j * res + i + step] - h[j * res + i - step];
    const gz = h[(j + step) * res + i] - h[(j - step) * res + i];
    if (Math.hypot(gx, gz) < 5) continue;
    const x = isle.cx + ((i / (res - 1)) * 2 - 1) * half;
    const z = isle.cz + ((j / (res - 1)) * 2 - 1) * half;
    if (out.some((f) => Math.hypot(f.x - x, f.z - z) < 190)) continue;
    const arch = out.length < arches;
    out.push({ tipo: arch ? "arco" : "pilar", x, y, z, rot: Math.atan2(gx, gz) + (arch ? Math.PI / 2 : rng.range(0, 6)), escala: arch ? rng.range(34, 72) : rng.range(14, 46), semilla: rng.int(1, 1e9) });
  }
  return out;
}

/** Busca crestas que un tubo pueda cruzar de lado a lado con roca por encima. */
export function placeTunnels(isle: IslandData, seed: number, sites: GeneratedSite[], heightAt: (x: number, z: number) => number): Tunnel[] {
  if (!isle.spec.rasgos.includes("cueva")) return [];
  const rng = new Rng(seed);
  const out: Tunnel[] = [];
  const span = isle.spec.radioKm * 900;
  for (let tries = 0; tries < 9000 && out.length < 2; tries++) {
    const r = rng.range(13, 21);
    const y = rng.range(r * 0.6, Math.max(30, isle.maxHeight * 0.45));
    const mx = isle.cx + rng.range(-span, span);
    const mz = isle.cz + rng.range(-span, span);
    if (heightAt(mx, mz) < y + r + 14) continue;
    const a = rng.range(0, Math.PI);
    const ends = [-1, 1].map((side) => {
      for (let d = 30; d < 480; d += 10) {
        const x = mx + Math.cos(a) * d * side;
        const z = mz + Math.sin(a) * d * side;
        if (heightAt(x, z) < y - r * 0.9) return { x, z };
      }
      return null;
    });
    const [p, q] = ends;
    if (!p || !q) continue;
    if (sites.some((s) => Math.hypot(s.x - mx, s.z - mz) < s.radio + 260)) continue;
    if (out.some((t) => Math.hypot(t.ax - mx, t.az - mz) < 500)) continue;
    out.push({ ax: p.x, az: p.z, bx: q.x, bz: q.z, y, r });
  }
  return out;
}
