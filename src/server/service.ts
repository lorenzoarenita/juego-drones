import { randomInt, randomUUID } from "node:crypto";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { newPilot } from "../shared/career.ts";
import { buildContracts } from "../shared/contracts.ts";
import { canonicalJson } from "../shared/json.ts";
import { PRESETS } from "../shared/presets.ts";
import { newWorldState, repairSpec, repairState } from "../shared/repair.ts";
import type { PilotState, Settings, WorldSpec, WorldState } from "../shared/types.ts";
import { openDb, transaction } from "./db.ts";
import { directContracts, directDialogue, directWorld } from "./director.ts";
import { checkBaseURL, createChat, explainFailure, type ChatFn } from "./llm.ts";
import { Vault } from "./vault.ts";

export const DEFAULT_SETTINGS: Settings = {
  version: 1, baseURL: "https://www.freeai.com/api/v1", modelo: "auto/coding:free",
  calidad: "alta", resolucionDinamica: true, fosforo: "ambar", monitorAntiguo: true, trucos: false,
  volumen: { general: 0.8, musica: 0.6, motores: 0.7, efectos: 0.85, radio: 0.9 }, silencio: false,
  invertirY: false, sensibilidad: 1, controles: {}, primeraVez: true,
};

export interface StoredWorld {
  id: string;
  nombre: string;
  semilla: number;
  origen: string;
  ficha: WorldSpec;
  estado: WorldState;
  avisos: string[];
  creado: string;
  abierto: string;
}

export interface CreateWorld {
  modo: "ia" | "reserva" | "preset";
  semilla?: number;
  idea?: string;
  presetId?: string;
}

export class UserError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

export class Service {
  readonly db: DatabaseSync;
  readonly vault: Vault;

  constructor(dataDir: string, private readonly opts: { timeoutMs?: number; env?: NodeJS.ProcessEnv } = {}) {
    this.db = openDb(join(dataDir, "fosforo.sqlite"));
    this.vault = new Vault(this.db, join(dataDir, "llave.bin"), opts.env);
  }

  close(): void {
    this.db.close();
  }

  private chat(): ChatFn | null {
    const key = this.vault.read();
    const s = this.settings();
    return key ? createChat(key, s.baseURL, s.modelo, this.opts.timeoutMs ?? 90000) : null;
  }

  settings(): Settings {
    const row = this.db.prepare("SELECT datos FROM ajustes WHERE id = 1").get() as { datos: string } | undefined;
    const saved = row ? (JSON.parse(row.datos) as Partial<Settings>) : {};
    return { ...DEFAULT_SETTINGS, ...saved, volumen: { ...DEFAULT_SETTINGS.volumen, ...saved.volumen } };
  }

  saveSettings(patch: Partial<Settings>): Settings {
    const known = Object.fromEntries(Object.entries(patch ?? {}).filter(([k, v]) => k in DEFAULT_SETTINGS && typeof v === typeof DEFAULT_SETTINGS[k as keyof Settings]));
    const next = { ...this.settings(), ...known } as Settings;
    try {
      next.baseURL = checkBaseURL(next.baseURL);
    } catch (e) {
      throw new UserError((e as Error).message);
    }
    this.db.prepare("INSERT OR REPLACE INTO ajustes (id, datos) VALUES (1, ?)").run(JSON.stringify(next));
    return next;
  }

  status() {
    const s = this.settings();
    return { clave: this.vault.status(), primeraVez: s.primeraVez, baseURL: s.baseURL, modelo: s.modelo };
  }

  saveKey(key: unknown) {
    try {
      this.vault.save(String(key ?? ""));
    } catch (e) {
      throw new UserError((e as Error).message);
    }
    this.saveSettings({ primeraVez: false });
    return this.vault.status();
  }

  async testKey(): Promise<{ ok: boolean; mensaje: string }> {
    const chat = this.chat();
    if (!chat) return { ok: false, mensaje: "Todavía no hay ninguna clave." };
    try {
      const text = await chat([{ role: "user", content: "Responde solo: LISTO" }]);
      return text.trim() ? { ok: true, mensaje: "Conexión correcta." } : { ok: false, mensaje: "La API responde, pero sin texto." };
    } catch (e) {
      return { ok: false, mensaje: explainFailure(e) };
    }
  }

  pilot(): PilotState {
    const row = this.db.prepare("SELECT datos FROM piloto WHERE id = 1").get() as { datos: string } | undefined;
    return row ? { ...newPilot(), ...(JSON.parse(row.datos) as PilotState) } : newPilot();
  }

  savePilot(p: PilotState): void {
    if (!p || p.version !== 1 || !Number.isInteger(p.dinero) || !Array.isArray(p.drones)) throw new UserError("Los datos del piloto no son válidos.");
    this.db.prepare("INSERT OR REPLACE INTO piloto (id, datos) VALUES (1, ?)").run(JSON.stringify(p));
  }

  listWorlds() {
    return this.db.prepare("SELECT id, nombre, semilla, origen, creado, abierto FROM mundos ORDER BY abierto DESC, nombre").all();
  }

  async createWorld(req: CreateWorld): Promise<StoredWorld> {
    const seed = Number.isInteger(req.semilla) ? (req.semilla as number) >>> 0 : randomInt(1, 2 ** 31);
    if (req.modo === "preset") {
      const p = PRESETS.find((x) => x.id === req.presetId);
      if (!p) throw new UserError("Ese mundo preestablecido no existe.", 404);
      const { spec, notes } = repairSpec(p.ficha);
      return this.insert(spec, req.semilla === undefined ? p.semilla : seed, "preset", notes);
    }
    const d = await directWorld(req.modo === "ia" ? this.chat() : null, seed, req.idea);
    return this.insert(d.spec, seed, d.origen, req.modo === "reserva" ? [] : d.avisos);
  }

  private insert(ficha: WorldSpec, semilla: number, origen: string, avisos: string[], estado?: WorldState): StoredWorld {
    const now = new Date().toISOString();
    const w: StoredWorld = { id: randomUUID(), nombre: ficha.nombre, semilla, origen, ficha, avisos, creado: now, abierto: now, estado: estado ?? buildContracts(ficha, newWorldState(ficha), semilla) };
    this.db.prepare("INSERT INTO mundos (id, nombre, semilla, origen, ficha, estado, avisos, creado, abierto) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(w.id, w.nombre, w.semilla, w.origen, JSON.stringify(ficha), JSON.stringify(w.estado), JSON.stringify(avisos), now, now);
    return w;
  }

  openWorld(id: string): StoredWorld {
    const r = this.db.prepare("SELECT * FROM mundos WHERE id = ?").get(id) as Record<string, string | number> | undefined;
    if (!r) throw new UserError("Ese mundo no está en la colección.", 404);
    this.db.prepare("UPDATE mundos SET abierto = ? WHERE id = ?").run(new Date().toISOString(), id);
    return {
      id, nombre: String(r.nombre), semilla: Number(r.semilla), origen: String(r.origen), creado: String(r.creado), abierto: String(r.abierto),
      ficha: JSON.parse(String(r.ficha)), estado: JSON.parse(String(r.estado)), avisos: JSON.parse(String(r.avisos)),
    };
  }

  deleteWorld(id: string): void {
    this.db.prepare("DELETE FROM mundos WHERE id = ?").run(id);
  }

  /** Mundo y piloto juntos: nunca queda cobrado un encargo sin sus consecuencias. */
  save(worldId: string, state: unknown, pilot: PilotState): void {
    transaction(this.db, () => {
      const { ficha } = this.openWorld(worldId);
      this.db.prepare("UPDATE mundos SET estado = ? WHERE id = ?").run(JSON.stringify(repairState(state, ficha)), worldId);
      this.savePilot({ ...pilot, mundoActual: worldId });
    });
  }

  exportWorld(id: string): string {
    const w = this.openWorld(id);
    return this.vault.redact(canonicalJson({ formato: "fosforo-mundo", version: 1, semilla: w.semilla, ficha: w.ficha, estado: repairState(w.estado, w.ficha) }));
  }

  importWorld(text: string): StoredWorld {
    let raw: Record<string, unknown>;
    try {
      raw = JSON.parse(text);
    } catch {
      throw new UserError("El archivo no es un mundo exportado: no se puede leer.");
    }
    if (raw?.formato !== "fosforo-mundo" || raw.version !== 1 || !Number.isInteger(raw.semilla)) throw new UserError("El archivo no es un mundo de Fósforo y Sal.");
    const { spec, notes } = repairSpec(raw.ficha);
    return this.insert(spec, (raw.semilla as number) >>> 0, "importado", notes, repairState(raw.estado, spec));
  }

  async moreContracts(id: string): Promise<{ estado: WorldState; aviso: string }> {
    const before = this.openWorld(id);
    const { encargos, aviso } = await directContracts(this.chat(), before.ficha, before.estado);
    // El mundo pudo cambiar durante la espera: se añade sobre lo que hay ahora.
    const now = this.openWorld(id);
    const fresh = encargos.filter((c) => !now.estado.destruidos[c.objetivo]).map((c, i) => ({ ...c, id: `enc_${now.estado.serie + i + 1}` }));
    const merged: WorldState = { ...now.estado, encargos: [...fresh, ...now.estado.encargos].slice(0, 9), serie: now.estado.serie + fresh.length };
    const estado = buildContracts(now.ficha, merged, now.semilla);
    this.db.prepare("UPDATE mundos SET estado = ? WHERE id = ?").run(JSON.stringify(estado), id);
    return { estado, aviso };
  }

  async dialogue(id: string, characterId: string, situation: string): Promise<{ texto: string }> {
    return { texto: await directDialogue(this.chat(), this.openWorld(id).ficha, characterId, situation) };
  }
}
