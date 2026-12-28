import type { CreateWorld, StoredWorld } from "../../server/service.ts";
import type { PilotState, Settings, WorldState } from "../../shared/types.ts";

export interface KeyInfo {
  presente: boolean;
  origen: string;
  /** Solo los últimos caracteres. La clave entera nunca llega a la pantalla. */
  oculta: string;
}

export interface WorldRow {
  id: string;
  nombre: string;
  origen: string;
  abierto: string;
}

export class ApiError extends Error {}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown): string => (typeof v === "string" ? v : "");

function parse(body: string): unknown {
  try {
    return body ? JSON.parse(body) : null;
  } catch {
    return body;
  }
}

async function send(method: string, path: string, body?: unknown): Promise<string> {
  let res: Response;
  try {
    res = await fetch(path, {
      method, headers: body === undefined ? {} : { "content-type": "application/json" },
      body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
    });
  } catch {
    throw new ApiError("El programa local no responde. Comprueba que la ventana donde lo arrancaste sigue abierta.");
  }
  const reply = await res.text();
  if (res.ok) return reply;
  const data = parse(reply);
  const why = isRecord(data) ? text(data.error) || text(data.mensaje) : "";
  throw new ApiError(why || `El programa local ha respondido con un error ${res.status}.`);
}

const call = async (method: string, path: string, body?: unknown): Promise<unknown> => parse(await send(method, path, body));

/** Devuelve el objeto que contiene `key`, venga suelto o dentro de otro. */
function holding<T>(data: unknown, key: string): T {
  if (isRecord(data)) {
    if (key in data) return data as T;
    for (const v of Object.values(data)) if (isRecord(v) && key in v) return v as T;
  }
  throw new ApiError("La respuesta del programa local no se entiende.");
}

const at = (id: string, rest = ""): string => `/api/mundos/${encodeURIComponent(id)}${rest}`;

/** Único lugar que habla con el programa local. */
export const api = {
  settings: async (): Promise<Settings> => holding(await call("GET", "/api/ajustes"), "calidad"),
  saveSettings: async (p: Partial<Settings>): Promise<Settings> => holding(await call("PUT", "/api/ajustes", p), "calidad"),
  key: async (): Promise<KeyInfo> => holding(await call("GET", "/api/estado"), "presente"),
  async saveKey(clave: string): Promise<KeyInfo> {
    await call("PUT", "/api/clave", { clave });
    return api.key();
  },
  async clearKey(): Promise<KeyInfo> {
    await call("DELETE", "/api/clave");
    return api.key();
  },
  testKey: async (): Promise<{ ok: boolean; mensaje: string }> => holding(await call("POST", "/api/clave/probar", {}), "mensaje"),
  pilot: async (): Promise<PilotState> => holding(await call("GET", "/api/piloto"), "drones"),
  async worlds(): Promise<WorldRow[]> {
    const data = await call("GET", "/api/mundos");
    const list = Array.isArray(data) ? data : isRecord(data) ? (Object.values(data).find(Array.isArray) ?? []) : [];
    return list.filter(isRecord).map((w) => ({ id: text(w.id), nombre: text(w.nombre) || "Sin nombre", origen: text(w.origen), abierto: text(w.abierto) }));
  },
  create: async (req: CreateWorld): Promise<StoredWorld> => holding(await call("POST", "/api/mundos", req), "ficha"),
  open: async (id: string): Promise<StoredWorld> => holding(await call("GET", at(id)), "ficha"),
  remove: async (id: string): Promise<void> => void (await call("DELETE", at(id))),
  /** Texto exacto del archivo, sin volver a escribirlo. */
  exportWorld: (id: string): Promise<string> => send("GET", at(id, "/exportar")),
  importWorld: async (file: string): Promise<StoredWorld> => holding(await call("POST", "/api/mundos/importar", file), "ficha"),
  save: async (mundoId: string, estado: WorldState, piloto: PilotState): Promise<void> => void (await call("PUT", "/api/guardar", { mundoId, estado, piloto })),
  contracts: async (id: string): Promise<{ estado: WorldState; aviso?: string }> => holding(await call("POST", at(id, "/encargos"), {}), "estado"),
  talk: async (id: string, personajeId: string, situacion: string): Promise<{ texto: string }> => holding(await call("POST", at(id, "/dialogo"), { personajeId, situacion }), "texto"),
};
