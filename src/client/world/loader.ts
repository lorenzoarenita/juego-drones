import type { FloraBatchData } from "../../shared/flora.ts";
import type { GeneratedWorld, WorldSpec } from "../../shared/types.ts";
import type { ChunkData, WorkerReply, WorkerRequest } from "./genWorker.ts";

/** Pide trozos de terreno y parcelas de vegetación al hilo que generó el mundo. */
export class ChunkSource {
  private readonly waiting = new Map<number, (d: ChunkData) => void>();
  private readonly waitingFlora = new Map<number, (d: FloraBatchData[]) => void>();
  private next = 1;

  constructor(private readonly worker: Worker) {
    worker.onmessage = (e: MessageEvent<WorkerReply>) => {
      const m = e.data;
      if (m.tipo === "trozo") {
        this.waiting.get(m.id)?.(m.datos);
        this.waiting.delete(m.id);
      } else if (m.tipo === "flora") {
        this.waitingFlora.get(m.id)?.(m.lotes);
        this.waitingFlora.delete(m.id);
      } else if (m.tipo === "error") console.error("Terreno:", m.mensaje);
    };
  }

  get busy(): number {
    return this.waiting.size;
  }

  get busyFlora(): number {
    return this.waitingFlora.size;
  }

  request(isla: number, x: number, z: number, lado: number, done: (d: ChunkData) => void): void {
    const id = this.next++;
    this.waiting.set(id, done);
    this.worker.postMessage({ tipo: "trozo", id, isla, x, z, lado } satisfies WorkerRequest);
  }

  requestFlora(clase: "arbol" | "hierba", i: number, j: number, densidad: number, semilla: number, done: (d: FloraBatchData[]) => void): void {
    const id = this.next++;
    this.waitingFlora.set(id, done);
    this.worker.postMessage({ tipo: "flora", id, clase, i, j, densidad, semilla } satisfies WorkerRequest);
  }

  dispose(): void {
    this.waiting.clear();
    this.waitingFlora.clear();
    this.worker.terminate();
  }
}

export interface LoadedWorld {
  world: GeneratedWorld;
  chunks: ChunkSource;
}

/** Genera el mundo en segundo plano. `signal` permite abandonar la espera. */
export function loadWorld(ficha: WorldSpec, semilla: number, onProgress: (f: number, text: string) => void, signal?: AbortSignal): Promise<LoadedWorld> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./genWorker.ts", import.meta.url), { type: "module" });
    const fail = (message: string): void => {
      worker.terminate();
      reject(new Error(message));
    };
    signal?.addEventListener("abort", () => fail("Generación cancelada."), { once: true });
    worker.onerror = () => fail("El generador de islas se ha detenido. Vuelve a intentarlo.");
    worker.onmessage = (e: MessageEvent<WorkerReply>) => {
      const m = e.data;
      if (m.tipo === "progreso") onProgress(m.f, m.texto);
      else if (m.tipo === "error") fail(m.mensaje);
      else if (m.tipo === "mundo") resolve({ world: m.mundo, chunks: new ChunkSource(worker) });
    };
    worker.postMessage({ tipo: "generar", ficha, semilla } satisfies WorkerRequest);
  });
}
