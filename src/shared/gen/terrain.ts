import { clamp, fbm, gnoise, lerp, ridged, smoothstep, worley } from "../noise.ts";
import { Rng } from "../rng.ts";
import type { ClimateSpec, IslandSpec } from "../types.ts";

export const SEA_FLOOR = -90;
/** La rejilla de una isla cubre su radio multiplicado por este margen. */
export const GRID_MARGIN = 1.45;

export interface RawTerrain {
  height: Float32Array;
  /** Lava solidificada, de 0 a 1. */
  lava: Float32Array;
  /** Arena modelada por el viento, de 0 a 1. */
  sand: Float32Array;
}

interface Ctx {
  seed: number;
  rough: number;
  /** Eje principal de la isla. */
  ax: number;
  az: number;
  /** Dirección del viento. */
  wx: number;
  wz: number;
}

/** Perfil de una isla: recibe tierra adentro `t` (0 costa, 1 centro, algo negativo en la orilla) y devuelve altura de 0 a 1. */
type Profile = (c: Ctx, x: number, z: number, t: number, r: number) => number;

const PROFILES: Record<IslandSpec["geologia"], Profile> = {
  volcan: (c, x, z, t, r) => {
    const angle = Math.atan2(z, x);
    const gully = ridged(c.seed + 3, Math.cos(angle) * 3.2 + r * 0.7, Math.sin(angle) * 3.2 + r * 0.7, 4);
    // Una potencia con decimales de un número negativo no existe: en la orilla se cuenta desde cero.
    const cone = Math.pow(Math.max(0, t), 1.75) * (0.86 + 0.2 * gully * (1 - t * 0.6)) + 0.07 * t * ridged(c.seed + 5, x * 4, z * 4, 5) * (0.4 + c.rough);
    const rim = 0.13 + 0.025 * gnoise(c.seed + 7, Math.cos(angle) * 2, Math.sin(angle) * 2);
    const bowl = smoothstep(rim, rim * 0.35, r);
    return cone - bowl * 0.24;
  },
  caldera: (c, x, z, t, r) => {
    const angle = Math.atan2(z, x);
    const wobble = 0.07 * fbm(c.seed + 11, Math.cos(angle) * 1.7, Math.sin(angle) * 1.7, 3);
    const breach = smoothstep(0.75, 0.97, Math.cos(angle - Math.atan2(c.az, c.ax)));
    const d = r - (0.6 + wobble);
    // La pared interior cae a pico; la exterior baja en rampa.
    const wall = d < 0 ? Math.exp(-((d / 0.085) ** 2)) : Math.exp(-((d / 0.23) ** 2));
    const crest = wall * (0.72 + 0.34 * ridged(c.seed + 13, x * 3.6, z * 3.6, 5)) * (1 - breach * 0.96);
    const dome = 0.42 * smoothstep(0.24, 0.02, Math.hypot(x - 0.06, z + 0.04)) * (0.7 + 0.5 * ridged(c.seed + 17, x * 8, z * 8, 4));
    const lagoon = smoothstep(0.52 + wobble, 0.4 + wobble, r) * 0.16 + breach * smoothstep(0.95, 0.5, r) * 0.1;
    return Math.max(crest, dome) * smoothstep(-0.02, 0.1, t) - lagoon * (dome > 0.1 ? 0 : 1);
  },
  cordillera: (c, x, z, t) => {
    const along = x * c.ax + z * c.az;
    const across = -x * c.az + z * c.ax + 0.16 * fbm(c.seed + 19, along * 2.1, 0.5, 3);
    const spine = Math.exp(-((across / 0.3) ** 2));
    const peaks = ridged(c.seed + 23, x * 2.3 + 0.3 * gnoise(c.seed + 29, x * 3, z * 3), z * 2.3, 7);
    return smoothstep(0, 0.4, t) * (0.12 + spine * 0.42 + peaks * (0.16 + 0.52 * spine)) * (0.8 + 0.25 * c.rough);
  },
  meseta: (c, x, z, t) => {
    const base = smoothstep(0.02, 0.22, t) * 0.7 + t * 0.35 + 0.16 * fbm(c.seed + 31, x * 2.2, z * 2.2, 5);
    const canyon = Math.abs(gnoise(c.seed + 37, x * 1.9 + 0.35 * gnoise(c.seed + 41, x * 4, z * 4), z * 1.9));
    const steps = 5;
    const s = clamp(base, 0, 1.1) * steps;
    const terrace = (Math.floor(s) + smoothstep(0.62, 0.98, s - Math.floor(s))) / steps;
    return lerp(terrace, base, 0.18) * lerp(0.16, 1, smoothstep(0.03, 0.17, canyon)) + 0.02 * ridged(c.seed + 43, x * 11, z * 11, 3);
  },
  karst: (c, x, z, t) => {
    const w = worley(c.seed + 47, x * 5.2 + 0.4 * gnoise(c.seed + 53, x * 5, z * 5), z * 5.2 + 0.4 * gnoise(c.seed + 59, x * 5, z * 5));
    const tower = smoothstep(0.5, 0.2, w.f1) * smoothstep(0.02, 0.2, w.f2 - w.f1);
    return smoothstep(-0.05, 0.12, t) * (0.05 + tower * (0.3 + 0.75 * w.id) * (0.6 + 0.5 * t) + 0.05 * fbm(c.seed + 61, x * 6, z * 6, 4));
  },
  atolon: (c, x, z, t, r) => {
    const angle = Math.atan2(z, x);
    const ring = 0.76 + 0.06 * fbm(c.seed + 67, Math.cos(angle) * 2.2, Math.sin(angle) * 2.2, 3);
    const gaps = smoothstep(-0.55, -0.15, gnoise(c.seed + 71, Math.cos(angle) * 3.1, Math.sin(angle) * 3.1));
    const band = Math.exp(-(((r - ring) / 0.085) ** 2));
    const islets = smoothstep(0.62, 0.8, ridged(c.seed + 73, x * 3.4, z * 3.4, 3)) * smoothstep(0.6, 0.35, r) * 0.7;
    return Math.max(band * (0.45 + 0.55 * gaps) * (0.85 + 0.4 * fbm(c.seed + 79, x * 9, z * 9, 3)), islets) - 0.42 * smoothstep(0, 0.1, t + 0.1);
  },
  dunas: (c, x, z, t) => {
    const along = x * c.wx + z * c.wz;
    const across = -x * c.wz + z * c.wx;
    const phase = along * 13 + 1.7 * fbm(c.seed + 83, across * 3, along * 2, 3);
    const saw = phase - Math.floor(phase);
    // Barlovento suave y sotavento en el ángulo de reposo de la arena.
    const dune = saw < 0.72 ? smoothstep(0, 0.72, saw) : 1 - smoothstep(0.72, 1, saw);
    const field = 0.45 + 0.55 * smoothstep(-0.3, 0.4, fbm(c.seed + 89, x * 2, z * 2, 3));
    const outcrop = smoothstep(0.7, 0.9, ridged(c.seed + 97, x * 1.7, z * 1.7, 5)) * 0.8;
    return smoothstep(0, 0.35, t) * (0.16 + 0.3 * dune * field + outcrop) + t * 0.12;
  },
  fiordo: (c, x, z, t) => {
    const bend = 0.22 * fbm(c.seed + 101, x * 2, z * 2, 3);
    const across = -x * c.az + z * c.ax + bend;
    const cuts = Math.abs(gnoise(c.seed + 103, across * 3.4, 3.7 + (x * c.ax + z * c.az) * 0.35));
    const valley = smoothstep(0.02, 0.3, cuts);
    const peaks = ridged(c.seed + 107, x * 2.6, z * 2.6, 7);
    return smoothstep(0, 0.16, t) * (0.3 + 0.62 * peaks + 0.12 * t) * valley - (1 - valley) * 0.09 * smoothstep(0.75, 0.2, t);
  },
};

export function buildTerrain(spec: IslandSpec, climate: ClimateSpec, seed: number, res: number): RawTerrain {
  const rng = new Rng(seed);
  const axis = rng.range(0, Math.PI * 2);
  const wind = (climate.direccionViento * Math.PI) / 180;
  const ctx: Ctx = {
    seed, rough: spec.rugosidad,
    ax: Math.cos(axis), az: Math.sin(axis),
    wx: Math.sin(wind), wz: -Math.cos(wind),
  };
  const stretch = spec.geologia === "cordillera" ? 1.45 : rng.range(1, 1.22);
  const lobes = spec.geologia === "atolon" || spec.geologia === "caldera" ? 0.1 : 0.2 + 0.16 * spec.rugosidad;
  const cliffs = spec.rasgos.includes("acantilado") ? 1 : 0;
  const profile = PROFILES[spec.geologia];
  const n = res * res;
  const height = new Float32Array(n);
  const sand = new Float32Array(n);
  let peak = 1e-6;

  for (let j = 0; j < res; j++) {
    for (let i = 0; i < res; i++) {
      const x = ((i / (res - 1)) * 2 - 1) * GRID_MARGIN;
      const z = ((j / (res - 1)) * 2 - 1) * GRID_MARGIN;
      const ex = (x * ctx.ax + z * ctx.az) / stretch;
      const ez = (-x * ctx.az + z * ctx.ax) * Math.sqrt(stretch);
      const r = Math.hypot(ex, ez);
      const coast = 1 + lobes * fbm(seed + 1, x * 1.5, z * 1.5, 6, 0.55) * 2 - 0.12;
      const t = 1 - r / coast;
      let h: number;
      if (t > -0.03) {
        h = profile(ctx, x, z, t, r) * spec.alturaM;
        const shelf = smoothstep(-0.03, 0.03, t);
        h = h * shelf + (1 - shelf) * -5 + (1.2 + cliffs * spec.alturaM * 0.07 * smoothstep(0.004, 0.035, t)) * shelf;
        if (h > peak) peak = h;
      } else {
        const depth = smoothstep(-0.03, -0.42, t);
        h = -5 - depth * (-SEA_FLOOR - 5) + (1 - depth) * 3 * fbm(seed + 2, x * 9, z * 9, 4);
      }
      const edge = Math.max(Math.abs(x), Math.abs(z)) / GRID_MARGIN;
      h = lerp(h, SEA_FLOOR, smoothstep(0.88, 0.99, edge));
      const k = j * res + i;
      height[k] = h;
      if (spec.geologia === "dunas") sand[k] = smoothstep(0.75, 0.35, h / spec.alturaM);
      else if (spec.rasgos.includes("dunas") && t > 0 && t < 0.3) {
        const wave = 0.5 + 0.5 * Math.sin((x * ctx.wx + z * ctx.wz) * 70 + 3 * gnoise(seed + 4, x * 5, z * 5));
        const zone = smoothstep(0.1, 0.4, fbm(seed + 6, x * 1.8, z * 1.8, 3)) * smoothstep(0.3, 0.16, t) * smoothstep(0, 0.04, t);
        sand[k] = zone;
        height[k] = lerp(h, Math.min(h, 8 + wave * 11), zone);
      }
    }
  }
  // La cumbre queda a la altura que pide la ficha, sin mover la costa.
  const scale = spec.alturaM / peak;
  for (let k = 0; k < n; k++) if (height[k] > 3) height[k] = 3 + (height[k] - 3) * scale;

  const lava = new Float32Array(n);
  const flows = spec.geologia === "volcan" || spec.rasgos.includes("colada") ? 3 + Math.round(spec.rugosidad * 5) : 0;
  if (flows) pourLava(height, lava, res, rng.fork("lava"), flows, spec);
  return { height, lava, sand };
}

/** Coladas que bajan desde la cumbre, se abren al perder pendiente y dejan bordes levantados. */
function pourLava(h: Float32Array, lava: Float32Array, res: number, rng: Rng, flows: number, spec: IslandSpec): void {
  let top = 0;
  for (let k = 1; k < h.length; k++) if (h[k] > h[top]) top = k;
  const cell = (2 * GRID_MARGIN * spec.radioKm * 1000) / (res - 1);
  for (let f = 0; f < flows; f++) {
    const a = rng.range(0, Math.PI * 2);
    let x = (top % res) + Math.cos(a) * res * 0.05;
    let y = Math.floor(top / res) + Math.sin(a) * res * 0.05;
    let dx = Math.cos(a);
    let dy = Math.sin(a);
    const width = rng.range(1.2, 2.4) * (res / 256);
    for (let step = 0; step < res * 0.8; step++) {
      const i = Math.round(x);
      const j = Math.round(y);
      if (i < 4 || j < 4 || i > res - 5 || j > res - 5) break;
      const k = j * res + i;
      if (h[k] < -4) break;
      const gx = (h[k + 1] - h[k - 1]) / (2 * cell);
      const gy = (h[k + res] - h[k - res]) / (2 * cell);
      const slope = Math.hypot(gx, gy);
      dx = dx * 0.72 - gx * 0.9 + rng.range(-0.16, 0.16);
      dy = dy * 0.72 - gy * 0.9 + rng.range(-0.16, 0.16);
      const len = Math.hypot(dx, dy) || 1;
      dx /= len;
      dy /= len;
      const w = width * (1 + 1.6 * smoothstep(0.35, 0.05, slope));
      const reach = Math.ceil(w * 1.5);
      for (let q = -reach; q <= reach; q++) {
        for (let p = -reach; p <= reach; p++) {
          const ii = i + p;
          const jj = j + q;
          if (ii < 0 || jj < 0 || ii >= res || jj >= res) continue;
          const d = Math.hypot(ii - x, jj - y) / w;
          const m = smoothstep(1.35, 0.75, d);
          const kk = jj * res + ii;
          if (m <= lava[kk]) continue;
          h[kk] += (m - lava[kk]) * (2.4 + 2.2 * smoothstep(0.5, 0.95, d));
          lava[kk] = m;
        }
      }
      x += dx;
      y += dy;
    }
  }
}
