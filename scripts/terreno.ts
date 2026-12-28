import { carveRivers, hydraulicErosion, thermalErosion } from "../src/shared/gen/erosion.ts";
import { buildTerrain, GRID_MARGIN } from "../src/shared/gen/terrain.ts";
import { fbm, gnoise, ridged, worley } from "../src/shared/noise.ts";
import { PRESETS } from "../src/shared/presets.ts";
import { repairSpec } from "../src/shared/repair.ts";
import { hash2 } from "../src/shared/rng.ts";
import { GEOLOGIES } from "../src/shared/types.ts";

const RES = 256;
const LAND = 1.5;

function describe(name: string, h: ArrayLike<number>): void {
  let lo = Infinity;
  let hi = -Infinity;
  let bad = 0;
  let land = 0;
  for (let i = 0; i < h.length; i++) {
    const v = h[i];
    if (!Number.isFinite(v)) {
      bad++;
      continue;
    }
    lo = Math.min(lo, v);
    hi = Math.max(hi, v);
    if (v >= LAND) land++;
  }
  console.log(`${name}: mínimo ${lo.toFixed(2)}, máximo ${hi.toFixed(2)}, no válidos ${bad}, tierra ${land} de ${h.length}`);
}

function attempt(name: string, work: () => void): void {
  try {
    work();
  } catch (e) {
    console.log(`${name}: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`);
  }
}

const { spec } = repairSpec(PRESETS[0].ficha);
const isle = spec.islas[0];
const seed = PRESETS[0].semilla;
console.log(`Isla ${JSON.stringify({ ...isle, instalaciones: isle.instalaciones.length })}`);
console.log(`Clima ${JSON.stringify(spec.clima)}, semilla ${seed}`);

for (const s of [1, seed, 4294967295]) {
  attempt("Ruido", () => console.log(`Ruido con semilla ${s}: ${JSON.stringify({ hash2: hash2(s, 3, -4), gnoise: gnoise(s, 3.3, -4.4), fbm: fbm(s, 3.3, -4.4, 5), ridged: ridged(s, 3.3, -4.4, 5), worley: worley(s, 3.3, -4.4) })}`));
}
for (const geologia of GEOLOGIES) {
  attempt(geologia, () => describe(`Relieve ${geologia}`, buildTerrain({ ...isle, geologia }, spec.clima, seed, RES).height));
}
attempt("Erosión", () => {
  const half = isle.radioKm * 1000 * GRID_MARGIN;
  const cell = (2 * half) / (RES - 1);
  const h = buildTerrain(isle, spec.clima, seed, RES).height;
  describe("Antes de la erosión", h);
  describe("Sedimento", hydraulicErosion(h, RES, cell, seed, 1));
  describe("Tras el agua", h);
  thermalErosion(h, RES, cell, 0.8, 8);
  describe("Tras los derrumbes", h);
  const d = carveRivers(h, RES, half, 0, 0, 0.6, 4);
  describe("Tras los ríos", h);
  describe("Caudal", d.flow);
  console.log(`Ríos: ${d.rivers.length}`);
});
