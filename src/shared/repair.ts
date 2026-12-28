import { clamp } from "./noise.ts";
import {
  CLIMATES, CONTRACT_KINDS, FEATURES, GEOLOGIES, PALETTE_KINDS, RESOURCES, SITE_KINDS, WEATHERS,
  type CharacterSpec, type ConflictSpec, type Contract, type ContractSeed, type FactionSpec, type IslandSpec,
  type RadioLine, type Scarcity, type SiteSpec, type WorldSpec, type WorldState,
} from "./types.ts";

export class SpecError extends Error {}

export const MAX_ISLANDS = 12;
const POSITION_LIMIT_KM = 26;
const ISLAND_GAP_KM = 0.8;
const FACTION_COLORS = ["#e0701f", "#3fa7a0", "#b8405e", "#c9b458", "#6b7fd1"];

type Raw = Record<string, unknown>;

const obj = (v: unknown): Raw => (v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Raw) : {});
const arr = (v: unknown, max: number): unknown[] => (Array.isArray(v) ? v.slice(0, max) : []);

function str(v: unknown, fallback: string, max: number): string {
  const text = typeof v === "string" ? v : typeof v === "number" ? String(v) : "";
  const clean = text.replace(/[\u0000-\u001f<>]+/g, " ").replace(/\s+/g, " ").trim();
  return (Array.from(clean).slice(0, max).join("").trim() || fallback);
}

function num(v: unknown, fallback: number, lo: number, hi: number, digits = 2): number {
  const n = typeof v === "number" ? v : typeof v === "string" ? parseFloat(v.replace(",", ".")) : NaN;
  const k = 10 ** digits;
  return Math.round(clamp(Number.isFinite(n) ? n : fallback, lo, hi) * k) / k + 0;
}

const plain = (v: unknown): string =>
  String(v ?? "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[\s-]+/g, "_");

function oneOf<T extends string>(v: unknown, options: readonly T[], fallback: T): T {
  const p = plain(v);
  if (!p) return fallback;
  return options.find((o) => o === p) ?? options.find((o) => p.includes(o) || (p.length > 3 && o.includes(p))) ?? fallback;
}

function idOf(v: unknown, fallback: string, used: Set<string>): string {
  const base = plain(v).replace(/[^a-z0-9_]/g, "").slice(0, 32) || fallback;
  let id = base;
  for (let n = 2; used.has(id); n++) id = `${base}_${n}`;
  used.add(id);
  return id;
}

/** Valida y corrige una ficha. Repetirla sobre su resultado no cambia nada. */
export function repairSpec(input: unknown): { spec: WorldSpec; notes: string[] } {
  const raw = obj(input);
  const notes: string[] = [];
  const rawIslands = arr(raw.islas, MAX_ISLANDS).filter((i) => Object.keys(obj(i)).length > 0);
  if (rawIslands.length === 0) throw new SpecError("La ficha no contiene ninguna isla.");
  if (Array.isArray(raw.islas) && raw.islas.length > MAX_ISLANDS) notes.push(`La ficha pedía ${raw.islas.length} islas; el máximo es ${MAX_ISLANDS}.`);

  const facciones = repairFactions(arr(raw.facciones, 5), notes);
  const factionIds = facciones.map((f) => f.id);
  const faction = (v: unknown, i: number): string => {
    const id = plain(v).replace(/[^a-z0-9_]/g, "").slice(0, 32);
    return factionIds.includes(id) ? id : factionIds[i % factionIds.length];
  };

  const c = obj(raw.clima);
  const clima = {
    tipo: oneOf(c.tipo, CLIMATES, "templado"),
    viento: num(c.viento, 0.4, 0, 1),
    direccionViento: num(c.direccionViento, 70, 0, 360, 0),
    humedad: num(c.humedad, 0.5, 0, 1),
    temperatura: num(c.temperatura, 18, -20, 45, 0),
    tormentas: num(c.tormentas, 0.3, 0, 1),
    polvo: num(c.polvo, 0.2, 0, 1),
    nubosidad: num(c.nubosidad, 0.5, 0, 1),
  };

  const islandIds = new Set<string>();
  const siteIds = new Set<string>();
  const islas = rawIslands.map((v, i) => repairIsland(obj(v), i, clima.humedad, islandIds, siteIds, faction));
  separateIslands(islas, notes);
  ensureEssentials(islas, siteIds, factionIds);
  const island = (v: unknown, i: number): string => {
    const id = plain(v).replace(/[^a-z0-9_]/g, "").slice(0, 32);
    return islas.some((s) => s.id === id) ? id : islas[i % islas.length].id;
  };

  const charIds = new Set<string>();
  const personajes: CharacterSpec[] = arr(raw.personajes, 12).map((v, i) => {
    const p = obj(v);
    const nombre = str(p.nombre, `Operador ${i + 1}`, 40);
    return {
      id: idOf(p.id ?? nombre, `pj_${i + 1}`, charIds),
      nombre,
      faccion: faction(p.faccion, i),
      papel: str(p.papel, "Enlace de radio", 80),
      voz: str(p.voz, "Seca y cansada, sin adornos", 160),
      frases: arr(p.frases, 6).map((f) => str(f, "", 180)).filter(Boolean),
    };
  });
  for (const f of facciones) {
    if (personajes.some((p) => p.faccion === f.id)) continue;
    personajes.push({
      id: idOf(`enlace_${f.id}`, "enlace", charIds),
      nombre: `Enlace de ${f.nombre}`.slice(0, 40).trim(),
      faccion: f.id,
      papel: "Enlace de radio",
      voz: "Profesional y distante",
      frases: ["Te recibo. Sé breve.", "El pago está preparado. Tú preocúpate de volver."],
    });
  }

  const conflictIds = new Set<string>();
  const conflictos: ConflictSpec[] = arr(raw.conflictos, 6).map((v, i) => {
    const k = obj(v);
    const titulo = str(k.titulo, "Escasez", 80);
    const sides = [...new Set(arr(k.facciones, 5).map((f, j) => faction(f, i + j)))];
    return {
      id: idOf(k.id ?? titulo, `conflicto_${i + 1}`, conflictIds),
      titulo,
      descripcion: str(k.descripcion, titulo, 400),
      recurso: oneOf(k.recurso, RESOURCES, "agua"),
      isla: island(k.isla, i),
      facciones: sides.length ? sides : factionIds.slice(0, 2),
    };
  });
  if (conflictos.length === 0) {
    conflictos.push({ id: "sed", titulo: "La sed", descripcion: `Las cisternas ya no llegan a ${islas[0].nombre}.`, recurso: "agua", isla: islas[0].id, facciones: factionIds.slice(0, 2) });
  }

  const encargos: ContractSeed[] = arr(raw.encargos, 12).map((v, i) => {
    const e = obj(v);
    return {
      tipo: oneOf(e.tipo, CONTRACT_KINDS, "reconocimiento"),
      titulo: str(e.titulo, "Vuelo sin nombre", 80),
      cliente: faction(e.cliente, i),
      isla: island(e.isla, i),
      texto: str(e.texto, "El cliente no da más detalles.", 600),
      pista: str(e.pista, "Nadie explica por qué pagan por adelantado.", 300),
    };
  });

  const nombre = str(raw.nombre, "Archipiélago sin nombre", 60);
  const spec: WorldSpec = {
    version: 1,
    nombre,
    lema: str(raw.lema, "Nadie vuela gratis.", 140),
    historia: str(raw.historia, `${nombre} quedó fuera de los mapas cuando subió el mar.`, 1600),
    paleta: oneOf(raw.paleta, PALETTE_KINDS, "ambar"),
    clima, islas, facciones, personajes, conflictos, encargos,
    secretos: arr(raw.secretos, 12).map((s) => str(s, "", 400)).filter(Boolean),
  };
  return { spec, notes };
}

function repairFactions(list: unknown[], notes: string[]): FactionSpec[] {
  const used = new Set<string>();
  const out = list.map((v, i): FactionSpec => {
    const f = obj(v);
    const nombre = str(f.nombre, `Facción ${i + 1}`, 50);
    const color = typeof f.color === "string" && /^#[0-9a-f]{6}$/i.test(f.color) ? f.color.toLowerCase() : FACTION_COLORS[i % 5];
    return {
      id: idOf(f.id ?? nombre, `faccion_${i + 1}`, used),
      nombre,
      descripcion: str(f.descripcion, "Nadie sabe quién manda.", 400),
      color,
      generosidad: num(f.generosidad, 1, 0.5, 2),
      rivales: arr(f.rivales, 5).map((r) => plain(r).replace(/[^a-z0-9_]/g, "").slice(0, 32)),
    };
  });
  const spare: [string, string, string][] = [
    ["consorcio", "Consorcio Meridiano", "Dueños del agua, de los contratos y de casi todos los silencios."],
    ["libres", "Puertos Libres", "Estibadores, pescadores y contrabandistas con la misma deuda."],
  ];
  for (const [id, nombre, descripcion] of spare) {
    if (out.length >= 2) break;
    out.push({ id: idOf(id, id, used), nombre, descripcion, color: FACTION_COLORS[out.length], generosidad: 1, rivales: [] });
    notes.push(`Faltaban facciones: se añade ${nombre}.`);
  }
  for (const f of out) f.rivales = [...new Set(f.rivales)].filter((r) => r !== f.id && out.some((o) => o.id === r));
  if (out.every((f) => f.rivales.length === 0)) {
    out[0].rivales = [out[1].id];
    out[1].rivales = [out[0].id];
  }
  return out;
}

function repairIsland(
  r: Raw, i: number, humidity: number, islandIds: Set<string>, siteIds: Set<string>, faction: (v: unknown, i: number) => string,
): IslandSpec {
  const nombre = str(r.nombre, `Isla ${i + 1}`, 50);
  const id = idOf(r.id ?? nombre, `isla_${i + 1}`, islandIds);
  const geologia = oneOf(r.geologia, GEOLOGIES, "volcan");
  const radioKm = num(r.radioKm, 1.8, 0.6, 4);
  const low = geologia === "atolon" ? 18 : geologia === "dunas" ? 90 : radioKm * 620;
  const pos = obj(r.posicion);
  const angle = i * 2.4;
  const ring = i === 0 ? 0 : 3.4 * Math.sqrt(i) + 2;
  return {
    id,
    nombre,
    descripcion: str(r.descripcion, `${nombre}: roca, sal y antenas.`, 500),
    geologia,
    radioKm,
    alturaM: num(r.alturaM, low * 0.6, 12, Math.max(30, low), 0),
    rugosidad: num(r.rugosidad, 0.5, 0, 1),
    humedad: num(r.humedad, humidity, 0, 1),
    posicion: {
      x: num(pos.x, Math.cos(angle) * ring, -POSITION_LIMIT_KM, POSITION_LIMIT_KM),
      y: num(pos.y, Math.sin(angle) * ring, -POSITION_LIMIT_KM, POSITION_LIMIT_KM),
    },
    rasgos: [...new Set(arr(r.rasgos, 10).map((f) => oneOf(f, FEATURES, "acantilado")))],
    instalaciones: arr(r.instalaciones, 10).map((v, k): SiteSpec => {
      const s = obj(v);
      const tipo = oneOf(s.tipo, SITE_KINDS, "pueblo");
      const nombreSitio = str(s.nombre, `${tipo[0].toUpperCase()}${tipo.slice(1)} de ${nombre}`, 60);
      const p = s.posicion ? obj(s.posicion) : null;
      return {
        id: idOf(s.id ?? `${id.slice(0, 16)}_${tipo}_${k + 1}`, `${tipo}_${k + 1}`, siteIds),
        tipo,
        nombre: nombreSitio,
        faccion: faction(s.faccion, i + k),
        posicion: p ? { x: num(p.x, 0, -3, 3), y: num(p.y, 0, -3, 3) } : null,
      };
    }),
  };
}

/** Cada isla que pisa a una anterior busca hueco en espiral. */
function separateIslands(islands: IslandSpec[], notes: string[]): void {
  const free = (k: number, x: number, y: number): boolean => {
    for (let j = 0; j < k; j++) {
      const o = islands[j];
      const gap = o.radioKm + islands[k].radioKm + ISLAND_GAP_KM;
      if ((o.posicion.x - x) ** 2 + (o.posicion.y - y) ** 2 < gap * gap) return false;
    }
    return Math.abs(x) <= POSITION_LIMIT_KM && Math.abs(y) <= POSITION_LIMIT_KM;
  };
  islands.forEach((isle, k) => {
    const { x, y } = isle.posicion;
    if (free(k, x, y)) return;
    for (let n = 1; n < 4000; n++) {
      const r = 0.55 * Math.sqrt(n);
      const nx = Math.round((x + Math.cos(n * 2.39996) * r) * 100) / 100 + 0;
      const ny = Math.round((y + Math.sin(n * 2.39996) * r) * 100) / 100 + 0;
      if (free(k, nx, ny)) {
        isle.posicion = { x: nx, y: ny };
        notes.push(`${isle.nombre} estaba encima de otra isla y se ha separado.`);
        return;
      }
    }
  });
}

/** Un mundo jugable necesita al menos un puerto, un radar y una base. */
function ensureEssentials(islands: IslandSpec[], used: Set<string>, factions: string[]): void {
  (["puerto", "radar", "base"] as const).forEach((tipo, k) => {
    if (islands.some((i) => i.instalaciones.some((s) => s.tipo === tipo))) return;
    const isle = islands[k % islands.length];
    const label = { puerto: "Muelle", radar: "Radar", base: "Base" }[tipo];
    isle.instalaciones.push({ id: idOf(`${isle.id.slice(0, 16)}_${tipo}`, tipo, used), tipo, nombre: `${label} de ${isle.nombre}`.slice(0, 60).trim(), faccion: factions[k % factions.length], posicion: null });
  });
}

export function newWorldState(spec: WorldSpec): WorldState {
  const escasez: Record<string, Scarcity> = {};
  for (const i of spec.islas) escasez[i.id] = { agua: 0.2, energia: 0.2, medicinas: 0.2 };
  for (const c of spec.conflictos) escasez[c.isla][c.recurso] = 0.75;
  const reputacion: Record<string, number> = {};
  for (const f of spec.facciones) reputacion[f.id] = 0;
  return { version: 1, dia: 1, hora: 18.2, destruidos: {}, escasez, reputacion, encargos: [], cronica: [], secretosVistos: 0, serie: 0 };
}

export function repairContract(input: unknown, spec: WorldSpec): Contract | null {
  const r = obj(input);
  const sites = spec.islas.flatMap((i) => i.instalaciones.map((s) => ({ ...s, isla: i.id })));
  const target = sites.find((s) => s.id === r.objetivo);
  const client = spec.facciones.find((f) => f.id === r.cliente);
  if (!target || !client) return null;
  const d = obj(r.defensas);
  const people = spec.personajes;
  const contact = people.find((p) => p.id === r.contacto) ?? people.find((p) => p.faccion === client.id) ?? people[0];
  const moments = ["salida", "llegada", "combate", "final"] as const;
  return {
    id: str(r.id, `enc_${target.id}`, 60),
    tipo: oneOf(r.tipo, CONTRACT_KINDS, "reconocimiento"),
    titulo: str(r.titulo, "Vuelo sin nombre", 80),
    cliente: client.id,
    contacto: contact.id,
    isla: target.isla,
    objetivo: target.id,
    origen: sites.some((s) => s.id === r.origen) ? String(r.origen) : "",
    contra: spec.facciones.some((f) => f.id === r.contra && f.id !== client.id) ? String(r.contra) : "",
    pago: num(r.pago, 800, 50, 50000, 0),
    riesgo: num(r.riesgo, 2, 1, 5, 0),
    clima: oneOf(r.clima, WEATHERS, "nubes"),
    hora: num(r.hora, 18, 0, 23.99),
    defensas: { radares: num(d.radares, 1, 0, 4, 0), baterias: num(d.baterias, 1, 0, 6, 0), cazas: num(d.cazas, 0, 0, 6, 0), enjambre: num(d.enjambre, 0, 0, 24, 0) },
    texto: str(r.texto, "Sin detalles.", 600),
    pista: str(r.pista, "", 300),
    limiteSeg: num(r.limiteSeg, 900, 180, 3600, 0),
    cargaKg: num(r.cargaKg, 0, 0, 400, 0),
    recurso: oneOf(r.recurso, RESOURCES, "agua"),
    radio: arr(r.radio, 10).map((v): RadioLine => {
      const l = obj(v);
      return {
        momento: oneOf(l.momento, moments, "salida"),
        personaje: people.some((p) => p.id === l.personaje) ? String(l.personaje) : contact.id,
        texto: str(l.texto, "...", 240),
      };
    }),
  };
}

export function repairState(input: unknown, spec: WorldSpec): WorldState {
  const base = newWorldState(spec);
  const r = obj(input);
  if (Object.keys(r).length === 0) return base;
  const siteIds = new Set(spec.islas.flatMap((i) => i.instalaciones.map((s) => s.id)));
  const destruidos: WorldState["destruidos"] = {};
  for (const [id, v] of Object.entries(obj(r.destruidos))) {
    if (!siteIds.has(id)) continue;
    const dia = num(obj(v).dia, 1, 1, 1e6, 0);
    destruidos[id] = { dia, reconstruyeDia: num(obj(v).reconstruyeDia, dia + 8, dia, 1e6, 0) };
  }
  const escasez: WorldState["escasez"] = {};
  for (const [id, def] of Object.entries(base.escasez)) {
    const s = obj(obj(r.escasez)[id]);
    escasez[id] = { agua: num(s.agua, def.agua, 0, 1, 3), energia: num(s.energia, def.energia, 0, 1, 3), medicinas: num(s.medicinas, def.medicinas, 0, 1, 3) };
  }
  const reputacion: WorldState["reputacion"] = {};
  for (const f of spec.facciones) reputacion[f.id] = num(obj(r.reputacion)[f.id], 0, -100, 100, 0);
  return {
    version: 1,
    dia: num(r.dia, 1, 1, 1e6, 0),
    hora: num(r.hora, 18, 0, 23.99),
    destruidos, escasez, reputacion,
    encargos: arr(r.encargos, 20).map((c) => repairContract(c, spec)).filter((c): c is Contract => c !== null),
    cronica: arr(r.cronica, 60).map((t) => str(t, "", 300)).filter(Boolean),
    secretosVistos: num(r.secretosVistos, 0, 0, spec.secretos.length, 0),
    serie: num(r.serie, 0, 0, 1e9, 0),
  };
}
