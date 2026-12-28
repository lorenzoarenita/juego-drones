import { sowGrassCell, sowTreeCell, type FloraBatchData } from "../../shared/flora.ts";
import { generateWorld, heightAt, islandAt } from "../../shared/gen/world.ts";
import type { GeneratedWorld, WorldSpec } from "../../shared/types.ts";

export const CHUNK_CELLS = 64;
/** Vértices por lado: la rejilla más un faldón que tapa las juntas. */
export const CHUNK_SIDE = CHUNK_CELLS + 3;

export interface ChunkRequest {
  tipo: "trozo";
  id: number;
  isla: number;
  x: number;
  z: number;
  lado: number;
}

export interface FloraRequest {
  tipo: "flora";
  id: number;
  clase: "arbol" | "hierba";
  i: number;
  j: number;
  densidad: number;
  semilla: number;
}

export interface ChunkData {
  position: Float32Array;
  normal: Float32Array;
  morph: Float32Array;
  minY: number;
  maxY: number;
}

export type WorkerRequest = { tipo: "generar"; ficha: WorldSpec; semilla: number } | ChunkRequest | FloraRequest;
export type WorkerReply =
  | { tipo: "progreso"; f: number; texto: string }
  | { tipo: "mundo"; mundo: GeneratedWorld }
  | { tipo: "trozo"; id: number; datos: ChunkData }
  | { tipo: "flora"; id: number; lotes: FloraBatchData[] }
  | { tipo: "error"; mensaje: string };

const port = self as unknown as Worker;
let world: GeneratedWorld | null = null;

function buildChunk(w: GeneratedWorld, q: ChunkRequest): ChunkData {
  const S = CHUNK_SIDE;
  const step = q.lado / CHUNK_CELLS;
  const x0 = q.x - q.lado / 2;
  const z0 = q.z - q.lado / 2;
  const isle = w.islands[q.isla];
  const h = new Float32Array(S * S);
  for (let j = 0; j < S; j++) {
    for (let i = 0; i < S; i++) {
      const x = x0 + (i - 1) * step;
      const z = z0 + (j - 1) * step;
      const owner = islandAt(w, x, z);
      // Donde manda otra isla, este terreno se hunde para no pintarse dos veces.
      h[j * S + i] = owner === null || owner === isle ? heightAt(w, x, z) : -96;
    }
  }
  const position = new Float32Array(S * S * 3);
  const normal = new Float32Array(S * S * 3);
  const morph = new Float32Array(S * S * 2);
  let minY = Infinity;
  let maxY = -Infinity;
  for (let j = 0; j < S; j++) {
    for (let i = 0; i < S; i++) {
      const ci = Math.min(S - 2, Math.max(1, i));
      const cj = Math.min(S - 2, Math.max(1, j));
      const skirt = ci !== i || cj !== j;
      const c = cj * S + ci;
      const k = j * S + i;
      const y = h[c];
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
      position[k * 3] = (ci - 1) * step - q.lado / 2;
      position[k * 3 + 1] = skirt ? y - Math.max(1.5, step * 2.5) : y;
      position[k * 3 + 2] = (cj - 1) * step - q.lado / 2;
      const nx = h[c - 1] - h[c + 1];
      const nz = h[c - S] - h[c + S];
      const l = Math.hypot(nx, 2 * step, nz);
      normal[k * 3] = nx / l;
      normal[k * 3 + 1] = (2 * step) / l;
      normal[k * 3 + 2] = nz / l;
      // Cuánto se mueve cada vértice para coincidir con el nivel de detalle inferior.
      const oddX = (ci - 1) & 1;
      const oddZ = (cj - 1) & 1;
      const coarse = oddX && oddZ ? (h[c - S + 1] + h[c + S - 1]) / 2 : oddX ? (h[c - 1] + h[c + 1]) / 2 : oddZ ? (h[c - S] + h[c + S]) / 2 : y;
      morph[k * 2] = coarse - y;
      morph[k * 2 + 1] = q.lado;
    }
  }
  return { position, normal, morph, minY, maxY };
}

port.onmessage = (e: MessageEvent<WorkerRequest>) => {
  const send = (m: WorkerReply, transfer: Transferable[] = []): void => port.postMessage(m, transfer);
  try {
    const q = e.data;
    if (q.tipo === "generar") {
      world = generateWorld(q.ficha, q.semilla, (f, texto) => send({ tipo: "progreso", f, texto }));
      // Se envía una copia: este hilo conserva la suya para fabricar terreno.
      send({ tipo: "mundo", mundo: world });
    } else if (world && q.tipo === "flora") {
      const lotes = q.clase === "arbol"
        ? sowTreeCell(world, q.i, q.j, q.densidad, q.semilla)
        : sowGrassCell(world, q.i, q.j, q.densidad, q.semilla);
      send({ tipo: "flora", id: q.id, lotes }, lotes.map((l) => l.matrices.buffer as ArrayBuffer));
    } else if (world && q.tipo === "trozo") {
      const datos = buildChunk(world, q);
      send({ tipo: "trozo", id: q.id, datos }, [datos.position.buffer, datos.normal.buffer, datos.morph.buffer]);
    }
  } catch (err) {
    send({ tipo: "error", mensaje: err instanceof Error ? err.message : "No se ha podido construir el mundo." });
  }
};
