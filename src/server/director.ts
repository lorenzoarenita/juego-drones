import { fallbackSpec } from "../shared/fallback.ts";
import { extractJson } from "../shared/json.ts";
import { repairContract, repairSpec } from "../shared/repair.ts";
import { CLIMATES, CONTRACT_KINDS, FEATURES, GEOLOGIES, PALETTE_KINDS, RESOURCES, SITE_KINDS, WEATHERS, type Contract, type WorldSpec, type WorldState } from "../shared/types.ts";
import { explainFailure, isFinal, type ChatFn, type ChatMessage } from "./llm.ts";

const ATTEMPTS = 3;

export interface Directed {
  spec: WorldSpec;
  origen: "ia" | "reserva";
  avisos: string[];
}

const WORLD_PROMPT = `Eres el director de un juego de pilotos de drones en archipiélagos de un futuro distópico con estética de los 80. Inventas mundos coherentes, sobrios y con misterio. Escribes en español, sin tópicos. Los objetivos militares son máquinas e instalaciones, nunca civiles.
Responde SOLO con un objeto JSON, sin comentarios ni texto alrededor, con esta forma:
{"nombre","lema","historia","paleta":${PALETTE_KINDS.join("|")},
"clima":{"tipo":${CLIMATES.join("|")},"viento":0-1,"direccionViento":0-360,"humedad":0-1,"temperatura":grados,"tormentas":0-1,"polvo":0-1,"nubosidad":0-1},
"islas":[3 a 8 de {"id","nombre","descripcion","geologia":${GEOLOGIES.join("|")},"radioKm":0.6-4,"alturaM":numero,"rugosidad":0-1,"humedad":0-1,"posicion":{"x":km,"y":km},"rasgos":[${FEATURES.join("|")}],"instalaciones":[1 a 6 de {"id","tipo":${SITE_KINDS.join("|")},"nombre","faccion":id}]}],
"facciones":[2 a 4 de {"id","nombre","descripcion","color":"#rrggbb","generosidad":0.5-2,"rivales":[id]}],
"personajes":[3 a 6 de {"id","nombre","faccion":id,"papel","voz","frases":[2 a 4]}],
"conflictos":[1 a 3 de {"id","titulo","descripcion","recurso":${RESOURCES.join("|")},"isla":id,"facciones":[id]}],
"encargos":[2 a 4 de {"tipo":${CONTRACT_KINDS.join("|")},"titulo","cliente":id,"isla":id,"texto","pista"}],
"secretos":[3 a 5 frases que se descubren en orden]}
Los id van en minúsculas, sin espacios ni acentos. Las islas no se tocan. Cada isla tiene geología y función propias.`;

async function ask<T>(chat: ChatFn, messages: ChatMessage[], accept: (json: unknown) => T): Promise<{ value: T } | { error: string }> {
  let error = "";
  const talk = messages.slice();
  for (let n = 0; n < ATTEMPTS; n++) {
    try {
      const text = await chat(talk);
      return { value: accept(extractJson(text)) };
    } catch (e) {
      error = explainFailure(e);
      if (isFinal(e)) break;
      if (n === 0) talk.push({ role: "user", content: "La respuesta anterior no sirvió. Devuelve únicamente el objeto JSON completo y más breve." });
    }
  }
  return { error };
}

export async function directWorld(chat: ChatFn | null, seed: number, idea = ""): Promise<Directed> {
  const spare = (why: string): Directed => ({ spec: fallbackSpec(seed), origen: "reserva", avisos: [`${why} El mundo se ha creado con el generador propio del juego.`] });
  if (!chat) return spare("No hay clave de la API.");
  const wish = idea.trim().slice(0, 600);
  const result = await ask(chat, [
    { role: "system", content: WORLD_PROMPT },
    { role: "user", content: `Crea un archipiélago nuevo. Semilla de inspiración: ${seed}.${wish ? ` Deseo del piloto: ${wish}` : ""}` },
  ], repairSpec);
  if ("error" in result) return spare(result.error);
  return { spec: result.value.spec, origen: "ia", avisos: result.value.notes };
}

export async function directContracts(chat: ChatFn | null, spec: WorldSpec, state: WorldState): Promise<{ encargos: Contract[]; aviso: string }> {
  if (!chat) return { encargos: [], aviso: "" };
  const brief = {
    mundo: spec.nombre, historia: spec.historia, dia: state.dia, reputacion: state.reputacion, escasez: state.escasez, cronica: state.cronica.slice(0, 8),
    facciones: spec.facciones.map((f) => ({ id: f.id, nombre: f.nombre, rivales: f.rivales })),
    personajes: spec.personajes.map((p) => ({ id: p.id, nombre: p.nombre, faccion: p.faccion, voz: p.voz })),
    instalaciones: spec.islas.flatMap((i) => i.instalaciones.filter((s) => !state.destruidos[s.id]).map((s) => ({ id: s.id, tipo: s.tipo, nombre: s.nombre, faccion: s.faccion, isla: i.nombre }))),
  };
  const result = await ask(chat, [
    { role: "system", content: `Escribes encargos para un piloto de drones. Nacen de lo que pasa en el mundo. Nunca hay civiles como objetivo. Responde SOLO con JSON: {"encargos":[3 de {"tipo":${CONTRACT_KINDS.join("|")},"titulo","cliente":id de facción,"contacto":id de personaje,"objetivo":id de instalación,"origen":id de instalación,"contra":id de facción,"pago":500-6000,"riesgo":1-5,"clima":${WEATHERS.join("|")},"hora":0-23,"defensas":{"radares","baterias","cazas","enjambre"},"recurso":${RESOURCES.join("|")},"texto","pista","radio":[{"momento":"salida|llegada|combate|final","personaje":id,"texto"}]}]}` },
    { role: "user", content: JSON.stringify(brief) },
  ], (json) => {
    const list = (json as { encargos?: unknown } | null)?.encargos;
    const out = (Array.isArray(list) ? list.slice(0, 4) : []).map((c) => repairContract(c, spec)).filter((c): c is Contract => c !== null);
    if (out.length === 0) throw new Error("sin encargos");
    return out.map((c, i) => ({ ...c, id: `enc_${state.serie + i + 1}` }));
  });
  return "error" in result ? { encargos: [], aviso: `${result.error} El tablón se rellena con el generador propio.` } : { encargos: result.value, aviso: "" };
}

export async function directDialogue(chat: ChatFn | null, spec: WorldSpec, characterId: string, situation: string): Promise<string> {
  const who = spec.personajes.find((p) => p.id === characterId) ?? spec.personajes[0];
  const canned = who.frases[situation.length % Math.max(1, who.frases.length)] ?? "Te recibo.";
  if (!chat) return canned;
  const result = await ask(chat, [
    { role: "system", content: `Eres ${who.nombre}, ${who.papel}, en ${spec.nombre}. Voz: ${who.voz}. Hablas por radio con un piloto. Una o dos frases cortas. Responde SOLO con JSON: {"texto":"..."}` },
    { role: "user", content: situation.slice(0, 600) },
  ], (json) => {
    const text = (json as { texto?: unknown } | null)?.texto;
    if (typeof text !== "string" || !text.trim()) throw new Error("sin texto");
    return text.trim().slice(0, 300);
  });
  return "error" in result ? canned : result.value;
}
