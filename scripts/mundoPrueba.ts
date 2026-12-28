import type { LoadedWorld } from "../src/client/world/loader.ts";
import { SITE_RADIUS } from "../src/shared/gen/sites.ts";
import { rawHeightAt } from "../src/shared/gen/world.ts";
import type { GeneratedWorld, IslandData, IslandSpec, WorldSpec } from "../src/shared/types.ts";

const RES = 257;
const MARGIN = 1.45;

/** Isla en forma de cúpula ondulada, con playa, bosque y un río. */
function island(spec: IslandSpec): IslandData {
  const radius = spec.radioKm * 1000;
  const half = radius * MARGIN;
  const cx = spec.posicion.x * 1000;
  const cz = spec.posicion.y * 1000;
  const height = new Float32Array(RES * RES);
  const maskA = new Uint8Array(RES * RES * 4);
  const maskB = new Uint8Array(RES * RES * 4);
  const shape = (x: number, z: number): number => {
    const a = Math.atan2(z, x);
    const t = 1 - Math.hypot(x, z) / (radius * (1 + 0.1 * Math.sin(a * 3 + cx) + 0.05 * Math.sin(a * 7)));
    return t > 0 ? 3 + spec.alturaM * t ** 1.6 * (0.82 + 0.18 * Math.sin(x / 170) * Math.cos(z / 210)) : Math.max(-90, t * 260);
  };
  let maxHeight = 0;
  for (let j = 0; j < RES; j++) {
    for (let i = 0; i < RES; i++) {
      const h = shape(((i / (RES - 1)) * 2 - 1) * half, ((j / (RES - 1)) * 2 - 1) * half);
      const k = j * RES + i;
      height[k] = h;
      maxHeight = Math.max(maxHeight, h);
      maskA[k * 4 + 3] = h < 8 ? 200 : 0;
      maskB[k * 4] = h > 6 ? 170 : 20;
      maskB[k * 4 + 1] = 140;
    }
  }
  const river: number[] = [];
  for (let n = 0; n <= 40; n++) {
    const d = radius * (0.35 + 0.6 * (n / 40));
    const x = Math.cos(1) * d;
    const z = Math.sin(1) * d;
    river.push(cx + x, Math.max(0.2, shape(x, z) + 0.4), cz + z, 5 + n * 0.25);
  }
  return { spec, cx, cz, half, res: RES, height, maskA, maskB, maxHeight, rivers: [river] };
}

/** Sustituye al generador en la construcción de control. El terreno queda sin malla: solo se comprueba lo demás. */
export async function loadWorld(ficha: WorldSpec, semilla: number, onProgress: (f: number, text: string) => void): Promise<LoadedWorld> {
  onProgress(0.5, "Islas de prueba");
  const islands = ficha.islas.map(island);
  const first = islands[0];
  const reach = first.half / MARGIN;
  const world: GeneratedWorld = {
    spec: ficha, seed: semilla, islands, sites: [], notes: [],
    formations: [
      { tipo: "arco", x: first.cx + reach * 1.12, y: 0, z: first.cz, rot: 0.6, escala: 42, semilla: 5 },
      { tipo: "pilar", x: first.cx + reach * 1.15, y: 0, z: first.cz + 130, rot: 0, escala: 22, semilla: 9 },
    ],
    tunnels: [{ ax: first.cx - reach * 0.9, az: first.cz, bx: first.cx + reach * 0.9, bz: first.cz, y: 26, r: 13 }],
  };
  for (const isle of islands) {
    const list = isle.spec.instalaciones;
    list.forEach((s, i) => {
      const a = (i / list.length) * Math.PI * 2 + 0.5;
      const d = (isle.half / MARGIN) * (s.tipo === "puerto" ? 0.86 : 0.5 + 0.1 * (i % 3));
      const x = isle.cx + Math.cos(a) * d;
      const z = isle.cz + Math.sin(a) * d;
      world.sites.push({ id: s.id, tipo: s.tipo, nombre: s.nombre, faccion: s.faccion, isla: isle.spec.id, x, y: Math.max(2, rawHeightAt(world, x, z)), z, rot: Math.atan2(Math.cos(a), Math.sin(a)), radio: SITE_RADIUS[s.tipo], recolocada: false });
    });
  }
  const chunks = { busy: 0, request: () => {}, dispose: () => {} } as unknown as LoadedWorld["chunks"];
  return { world, chunks };
}
