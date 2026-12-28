import { clamp, smoothstep } from "../noise.ts";
import { Rng } from "../rng.ts";
import type { River } from "../types.ts";

/**
 * Erosión por gotas. Cada gota baja, arranca material donde corre y lo suelta
 * donde frena. Alturas en metros; por dentro se trabaja en celdas.
 * Devuelve cuánto sedimento quedó en cada celda, en metros.
 */
export function hydraulicErosion(h: Float32Array, res: number, cell: number, seed: number, strength: number, hardness?: Float32Array): Float32Array {
  const deposit = new Float32Array(h.length);
  const rng = new Rng(seed);
  const drops = Math.round(res * res * 0.32 * strength);
  const inv = 1 / cell;
  const brush: [number, number, number][] = [];
  let total = 0;
  for (let q = -2; q <= 2; q++) {
    for (let p = -2; p <= 2; p++) {
      const w = Math.max(0, 2.4 - Math.hypot(p, q));
      if (w > 0) brush.push([p, q, w]);
      total += w;
    }
  }
  for (const b of brush) b[2] /= total;

  for (let d = 0; d < drops; d++) {
    let x = rng.range(3, res - 4);
    let y = rng.range(3, res - 4);
    if (h[Math.floor(y) * res + Math.floor(x)] < 0.5) continue;
    let dx = 0;
    let dy = 0;
    let speed = 1;
    let water = 1;
    let load = 0;
    for (let life = 0; life < 64; life++) {
      const i = Math.floor(x);
      const j = Math.floor(y);
      const fx = x - i;
      const fy = y - j;
      const k = j * res + i;
      const a = h[k];
      const b = h[k + 1];
      const c = h[k + res];
      const e = h[k + res + 1];
      const gx = ((b - a) * (1 - fy) + (e - c) * fy) * inv;
      const gy = ((c - a) * (1 - fx) + (e - b) * fx) * inv;
      const here = (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + e * fx) * fy;
      dx = dx * 0.08 - gx * 0.92;
      dy = dy * 0.08 - gy * 0.92;
      const len = Math.hypot(dx, dy);
      if (len < 1e-5) break;
      dx /= len;
      dy /= len;
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 3 || ny < 3 || nx > res - 4 || ny > res - 4) break;
      const ni = Math.floor(nx);
      const nj = Math.floor(ny);
      const nk = nj * res + ni;
      const nfx = nx - ni;
      const nfy = ny - nj;
      const next = (h[nk] * (1 - nfx) + h[nk + 1] * nfx) * (1 - nfy) + (h[nk + res] * (1 - nfx) + h[nk + res + 1] * nfx) * nfy;
      const dh = (next - here) * inv;
      const capacity = Math.max(-dh, 0.004) * speed * water * 0.38;
      if (load > capacity || dh > 0) {
        const drop = dh > 0 ? Math.min(dh, load) : (load - capacity) * 0.3;
        load -= drop;
        const m = drop * cell;
        h[k] += m * (1 - fx) * (1 - fy);
        h[k + 1] += m * fx * (1 - fy);
        h[k + res] += m * (1 - fx) * fy;
        h[k + res + 1] += m * fx * fy;
        deposit[k] += m;
      } else {
        const soft = hardness ? 1 - 0.75 * hardness[k] : 1;
        const take = Math.min((capacity - load) * 0.09 * soft, -dh);
        load += take;
        for (const [p, q, w] of brush) {
          const kk = k + q * res + p;
          h[kk] -= take * w * cell;
          deposit[kk] = Math.max(0, deposit[kk] - take * w * cell);
        }
      }
      speed = Math.min(4, Math.sqrt(Math.max(0.05, speed * speed - dh * 4)));
      water *= 0.982;
      x = nx;
      y = ny;
      if (next < -2) break;
    }
  }
  return deposit;
}

/** Desprendimientos: lo que supera el ángulo de reposo cae a la celda de abajo. */
export function thermalErosion(h: Float32Array, res: number, cell: number, talus: number, rounds: number): void {
  const limit = talus * cell;
  const around = [1, -1, res, -res];
  for (let r = 0; r < rounds; r++) {
    for (let j = 1; j < res - 1; j++) {
      for (let i = 1; i < res - 1; i++) {
        const k = j * res + i;
        let low = k;
        for (const o of around) if (h[k + o] < h[low]) low = k + o;
        const excess = h[k] - h[low] - limit;
        if (excess > 0) {
          h[k] -= excess * 0.3;
          h[low] += excess * 0.3;
        }
      }
    }
  }
}

export interface Drainage {
  /** Celdas que desaguan por cada punto. */
  flow: Float32Array;
  rivers: River[];
}

/**
 * Inunda desde el mar hacia dentro: cada celda aprende por dónde desagua y
 * ninguna cuenca queda sin salida. De ahí salen caudales y ríos.
 */
export function carveRivers(h: Float32Array, res: number, half: number, cx: number, cz: number, wetness: number, depth: number): Drainage {
  const n = h.length;
  const parent = new Int32Array(n).fill(-1);
  const seen = new Uint8Array(n);
  const filled = Float32Array.from(h);
  const order = new Int32Array(n);
  let count = 0;
  const heap = new Int32Array(n + 1);
  let size = 0;
  const push = (k: number): void => {
    let p = ++size;
    while (p > 1 && filled[heap[p >> 1]] > filled[k]) {
      heap[p] = heap[p >> 1];
      p >>= 1;
    }
    heap[p] = k;
  };
  const pop = (): number => {
    const top = heap[1];
    const last = heap[size--];
    let p = 1;
    while (p * 2 <= size) {
      let c = p * 2;
      if (c < size && filled[heap[c + 1]] < filled[heap[c]]) c++;
      if (filled[heap[c]] >= filled[last]) break;
      heap[p] = heap[c];
      p = c;
    }
    heap[p] = last;
    return top;
  };
  for (let j = 0; j < res; j++) {
    for (let i = 0; i < res; i++) {
      const k = j * res + i;
      if (h[k] <= 0 || i === 0 || j === 0 || i === res - 1 || j === res - 1) {
        seen[k] = 1;
        push(k);
      }
    }
  }
  while (size > 0) {
    const k = pop();
    order[count++] = k;
    const i = k % res;
    const j = (k - i) / res;
    for (let q = -1; q <= 1; q++) {
      for (let p = -1; p <= 1; p++) {
        const ii = i + p;
        const jj = j + q;
        if (ii < 0 || jj < 0 || ii >= res || jj >= res) continue;
        const kk = jj * res + ii;
        if (seen[kk]) continue;
        seen[kk] = 1;
        parent[kk] = k;
        filled[kk] = Math.max(h[kk], filled[k] + 1e-3);
        push(kk);
      }
    }
  }
  const flow = new Float32Array(n).fill(1);
  for (let o = count - 1; o >= 0; o--) {
    const k = order[o];
    if (parent[k] >= 0) flow[parent[k]] += flow[k];
    // Las hoyas pequeñas se rellenan y forman llanos.
    if (h[k] > 0) h[k] = Math.min(filled[k], h[k] + 4);
  }

  const threshold = (res * res * 0.0045) / (0.25 + wetness * 1.5);
  const fed = new Uint8Array(n);
  for (let k = 0; k < n; k++) if (flow[k] > threshold && h[k] > 0 && parent[k] >= 0) fed[parent[k]] = 1;
  const taken = new Uint8Array(n);
  const rivers: River[] = [];
  const at = (i: number): number => ((i / (res - 1)) * 2 - 1) * half;
  if (wetness < 0.16) return { flow, rivers };
  // Del río más caudaloso al menor: los afluentes acaban donde encuentran agua.
  for (let o = 0; o < count; o++) {
    const head = order[o];
    if (flow[head] <= threshold || h[head] <= 0 || fed[head]) continue;
    const river: River = [];
    for (let k = head; k >= 0; k = parent[k]) {
      const width = clamp(Math.sqrt(flow[k] / threshold) * 3.2, 3, 24);
      const carve = depth * smoothstep(0, 6, river.length / 4) * clamp(width / 9, 0.5, 1.8);
      if (!taken[k] && h[k] > 0) h[k] = Math.max(-0.6, h[k] - carve);
      const i = k % res;
      const j = (k - i) / res;
      const before = river.length ? river[river.length - 3] : Infinity;
      river.push(cx + at(i), Math.min(before, Math.max(0, h[k] + 0.7)), cz + at(j), width);
      if (taken[k] || h[k] <= 0) break;
      taken[k] = 1;
    }
    if (river.length >= 4 * 10) rivers.push(river);
  }
  return { flow, rivers };
}
