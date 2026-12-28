import { clamp } from "./noise.ts";
import { Rng } from "./rng.ts";
import { RESOURCES, type Contract, type ContractKind, type ResourceKind, type SiteKind, type SiteSpec, type WeatherKind, type WorldSpec, type WorldState } from "./types.ts";

type Site = SiteSpec & { isla: string };

interface Template {
  objetivo: SiteKind[];
  base: number;
  riesgo: number;
  hostil: boolean;
  titulos: string[];
  textos: string[];
  pistas: string[];
}

/** {o} objetivo, {i} isla, {r} recurso, {c} cliente, {e} enemigo. */
const TEMPLATES: Record<ContractKind, Template> = {
  ataque: {
    objetivo: ["bateria", "deposito", "fabrica", "base"], base: 1500, riesgo: 3, hostil: true,
    titulos: ["Apagar {o}", "Hierro en {i}", "Factura pendiente"],
    textos: ["{o} mantiene cerrado el cielo de {i}. Queremos las máquinas fuera de servicio. El personal evacua a la hora del relevo: entra entonces.", "{e} ha convertido {o} en un candado. Rómpelo. Solo instalaciones, nada de gente."],
    pistas: ["El plano que te mandan lleva el sello de {e}, no de {c}.", "Te piden que no filmes lo que hay dentro."],
  },
  reconocimiento: {
    objetivo: ["ruina", "fabrica", "base", "antena"], base: 700, riesgo: 2, hostil: false,
    titulos: ["Ojos sobre {o}", "Tres fotos", "Lo que brilla en {i}"],
    textos: ["Necesitamos imágenes de {o} desde tres ángulos. Vuela bajo y no saludes.", "Alguien enciende luces en {o} todas las noches. Averigua quién paga la electricidad."],
    pistas: ["Pagan el doble si las fotos no llevan fecha.", "El último piloto que fue a {i} entregó la cámara, pero no el dron."],
  },
  escolta: {
    objetivo: ["puerto", "desaladora", "deposito"], base: 1300, riesgo: 3, hostil: false,
    titulos: ["Cisternas a {i}", "Convoy de {r}", "Que lleguen todas"],
    textos: ["Tres barcazas llevan {r} hasta {o}. {e} no quiere que lleguen. Tú sí.", "{i} lleva días sin {r}. Acompaña el convoy hasta {o} y no pierdas de vista la última."],
    pistas: ["El manifiesto declara tres cisternas llenas. Una va demasiado alta sobre el agua.", "La tripulación cobra en silencio, no en créditos."],
  },
  defensa: {
    objetivo: ["desaladora", "pueblo", "puerto", "antena"], base: 1400, riesgo: 3, hostil: false,
    titulos: ["Noche en {o}", "Nadie pasa", "El turno largo"],
    textos: ["Un enjambre viene hacia {o}. Aguanta hasta que se queden sin batería.", "{e} ha avisado de que hoy {o} se queda a oscuras. Llévales la contraria."],
    pistas: ["El aviso del ataque llegó antes de que despegara el ataque.", "{c} aseguró la instalación ayer mismo."],
  },
  sabotaje: {
    objetivo: ["radar"], base: 1250, riesgo: 3, hostil: true,
    titulos: ["Dejar ciega a {i}", "Ruido blanco", "Un ojo menos"],
    textos: ["{o} ve todo lo que cruza hacia {i}. Acércate por los barrancos y apágalo antes de que te cuente.", "Mientras {o} gire, ningún barco con {r} entra en {i}. Haz que deje de girar."],
    pistas: ["Quieren el radar apagado a una hora exacta. No dicen qué pasará después.", "Ese radar también guía a los pesqueros."],
  },
  intercepcion: {
    objetivo: ["base", "puerto", "antena"], base: 1600, riesgo: 4, hostil: true,
    titulos: ["Correo sin matrícula", "Cruce sobre {i}", "Que no aterrice"],
    textos: ["Un dron de carga de {e} sale de {o}. No lleva tripulación. Que no llegue a mar abierto.", "Dos escoltas y un mensajero sobre {i}. El mensajero es el que importa."],
    pistas: ["El mensajero emite en una frecuencia médica.", "{c} sabe la ruta con precisión de metros. Alguien la dibujó para ellos."],
  },
  transporte: {
    objetivo: ["pueblo", "puerto", "base", "fabrica"], base: 650, riesgo: 1, hostil: false,
    titulos: ["Paquete para {o}", "{r} urgente", "Entrega en mano"],
    textos: ["Lleva {r} hasta {o}. Aterriza suave: hay gente esperando.", "Carga sellada para {o}. Si suena, no la abras."],
    pistas: ["La caja pesa veinte kilos menos de lo que dice el papel.", "El destinatario murió en marzo, según el registro del puerto."],
  },
  contrabando: {
    objetivo: ["puerto", "ruina", "pueblo"], base: 1500, riesgo: 3, hostil: false,
    titulos: ["Sin luces hasta {i}", "Mercancía fría", "Lo que no declaramos"],
    textos: ["{r} fuera de registro para {o}. Si un radar te ve, la carga nunca existió.", "{e} cobra peaje por cada gramo de {r}. Este viaje no lo paga."],
    pistas: ["El sello roto de la caja es de {c}: se roban a sí mismos.", "Los niños de {i} ya saben tu matrícula."],
  },
  rescate: {
    objetivo: ["ruina", "antena", "fabrica", "bateria"], base: 1150, riesgo: 2, hostil: false,
    titulos: ["Baliza en {i}", "Alguien sigue emitiendo", "Antes de la marea"],
    textos: ["Una técnica quedó atrapada en {o}. Baja, espera a que suba a la cápsula y sácala.", "Recibimos una baliza desde {o}. La batería se acaba antes que la noche."],
    pistas: ["La baliza lleva once años dada de baja.", "{c} pregunta más por su maletín que por ella."],
  },
};

const RESOURCE_NAME: Record<ResourceKind, string> = { agua: "agua", energia: "baterías", medicinas: "medicinas" };

const allSites = (spec: WorldSpec): Site[] => spec.islas.flatMap((i) => i.instalaciones.map((s) => ({ ...s, isla: i.id })));

/** Qué trabajos provoca una carencia, del más directo al más turbio. */
const NEED_KINDS: Record<ResourceKind, ContractKind[]> = {
  agua: ["escolta", "sabotaje", "contrabando", "defensa"],
  energia: ["transporte", "ataque", "defensa", "intercepcion"],
  medicinas: ["transporte", "contrabando", "rescate", "intercepcion"],
};

/** Rellena el tablón según lo que ocurre en el mundo. Devuelve un estado nuevo. */
export function buildContracts(spec: WorldSpec, state: WorldState, seed: number, count = 7): WorldState {
  const rng = new Rng(seed ^ Math.imul(state.serie + 1, 0x9e3779b1));
  const encargos = state.encargos.slice();
  let serie = state.serie;
  const add = (c: Contract | null): void => {
    if (!c || encargos.length >= count || encargos.some((e) => e.titulo === c.titulo)) return;
    encargos.push(c);
    serie++;
  };
  if (state.serie === 0) {
    for (const s of spec.encargos) {
      const c = makeContract(spec, state, rng, s.tipo, s.isla, "agua", serie, s.cliente);
      if (c) add({ ...c, titulo: s.titulo, texto: s.texto, pista: s.pista });
    }
  }
  const needs = spec.islas
    .flatMap((i) => RESOURCES.map((r) => ({ isla: i.id, r, v: state.escasez[i.id]?.[r] ?? 0 })))
    .filter((x) => x.v > 0.45)
    .sort((a, b) => b.v - a.v);
  for (const need of needs) for (const kind of rng.shuffle(NEED_KINDS[need.r]).slice(0, 2)) add(makeContract(spec, state, rng, kind, need.isla, need.r, serie));
  const kinds = Object.keys(TEMPLATES) as ContractKind[];
  for (let tries = 0; tries < 60 && encargos.length < count; tries++) {
    add(makeContract(spec, state, rng, rng.pick(kinds), rng.pick(spec.islas).id, rng.pick(RESOURCES), serie));
  }
  return { ...state, encargos, serie };
}

function makeContract(spec: WorldSpec, state: WorldState, rng: Rng, tipo: ContractKind, isla: string, recurso: ResourceKind, serie: number, client?: string): Contract | null {
  const tpl = TEMPLATES[tipo];
  const alive = allSites(spec).filter((s) => !state.destruidos[s.id]);
  const fits = alive.filter((s) => tpl.objetivo.includes(s.tipo));
  const pool = fits.filter((s) => s.isla === isla);
  const target = pool.length ? rng.pick(pool) : fits.length ? rng.pick(fits) : null;
  if (!target) return null;
  const owner = spec.facciones.find((f) => f.id === target.faccion) ?? spec.facciones[0];
  // Nadie paga por destruir lo suyo, y quien te odia no te llama.
  const candidates = spec.facciones.filter((f) => (tpl.hostil ? f.id !== owner.id : true) && (state.reputacion[f.id] ?? 0) > -60);
  if (candidates.length === 0) return null;
  const customer = candidates.find((f) => f.id === client) ?? (tpl.hostil ? candidates.find((f) => f.rivales.includes(owner.id)) : candidates.find((f) => f.id === owner.id)) ?? rng.pick(candidates);
  const enemy = tpl.hostil ? owner : spec.facciones.find((f) => customer.rivales.includes(f.id)) ?? spec.facciones.find((f) => f.id !== customer.id) ?? owner;
  const riesgo = clamp(tpl.riesgo + rng.int(-1, 1), 1, 5);
  const weather = pickWeather(spec, rng);
  const people = spec.personajes.filter((p) => p.faccion === customer.id);
  const contact = people.length ? rng.pick(people) : spec.personajes[0];
  const from = alive.filter((s) => s.id !== target.id && s.isla !== target.isla && (s.tipo === "puerto" || s.tipo === "deposito" || s.tipo === "base"));
  const isle = spec.islas.find((i) => i.id === target.isla) ?? spec.islas[0];
  const words: Record<string, string> = { o: target.nombre, i: isle.nombre, r: RESOURCE_NAME[recurso], c: customer.nombre, e: enemy.nombre };
  const fill = (t: string): string => {
    const text = t.replace(/\{(\w)\}/g, (_, k: string) => words[k] ?? "");
    return text[0].toUpperCase() + text.slice(1);
  };
  const trust = 1 + clamp(state.reputacion[customer.id] ?? 0, -40, 100) / 250;
  const pago = Math.round((tpl.base * (0.7 + riesgo * 0.22) * customer.generosidad * trust * rng.range(0.9, 1.15)) / 10) * 10;
  const quotes = contact.frases.length ? contact.frases : ["Te recibo."];
  const combat = tipo === "defensa" || tipo === "intercepcion";
  return {
    id: `enc_${serie + 1}`, tipo, titulo: fill(rng.pick(tpl.titulos)), cliente: customer.id, contacto: contact.id,
    isla: target.isla, objetivo: target.id, origen: from.length ? rng.pick(from).id : "", contra: enemy.id === customer.id ? "" : enemy.id,
    pago, riesgo, clima: weather,
    hora: tipo === "contrabando" ? rng.pick([1.5, 4.5, 22.5]) : rng.pick([6.6, 8, 15.5, 18.4, 19.1, 21]),
    defensas: {
      radares: clamp(tipo === "sabotaje" ? 1 + (riesgo > 3 ? 1 : 0) : Math.floor(riesgo / 2), 0, 3),
      baterias: clamp(riesgo - (combat ? 3 : 1), 0, 4),
      cazas: clamp(riesgo - 2 + (tipo === "intercepcion" ? 1 : 0), 0, 4),
      enjambre: tipo === "defensa" || riesgo >= 4 ? 4 + riesgo * 2 : 0,
    },
    texto: fill(rng.pick(tpl.textos)), pista: fill(rng.pick(tpl.pistas)),
    limiteSeg: tipo === "defensa" ? 480 : 900 + riesgo * 60,
    cargaKg: tipo === "transporte" || tipo === "contrabando" ? rng.pick([20, 35, 60, 80]) : tipo === "rescate" ? 80 : 0,
    recurso,
    radio: [
      { momento: "salida", personaje: contact.id, texto: rng.pick(quotes) },
      { momento: "llegada", personaje: contact.id, texto: fill("Tienes {o} delante. A partir de aquí, silencio.") },
      { momento: "final", personaje: contact.id, texto: rng.pick(quotes) },
    ],
  };
}

function pickWeather(spec: WorldSpec, rng: Rng): WeatherKind {
  const c = spec.clima;
  const weights: [WeatherKind, number][] = [
    ["despejado", 1.1 - c.nubosidad], ["nubes", 0.5 + c.nubosidad * 0.6], ["mar_de_nubes", c.humedad * 0.7],
    ["tormenta", c.tormentas * 0.9], ["polvo", c.polvo * 0.9], ["niebla", c.humedad * 0.4],
  ];
  let roll = rng.next() * weights.reduce((s, w) => s + w[1], 0);
  for (const [kind, w] of weights) if ((roll -= w) <= 0) return kind;
  return "nubes";
}

const PRODUCES: Partial<Record<SiteKind, ResourceKind>> = { desaladora: "agua", fabrica: "energia", puerto: "medicinas" };

export function destroySite(spec: WorldSpec, state: WorldState, siteId: string): WorldState {
  const site = allSites(spec).find((s) => s.id === siteId);
  if (!site || state.destruidos[siteId]) return state;
  const wait: Partial<Record<SiteKind, number>> = { radar: 6, bateria: 5, base: 14, fabrica: 12, desaladora: 10 };
  const next = structuredClone(state);
  next.destruidos[siteId] = { dia: state.dia, reconstruyeDia: state.dia + (wait[site.tipo] ?? 8) };
  const lost = PRODUCES[site.tipo];
  if (lost) next.escasez[site.isla][lost] = clamp(next.escasez[site.isla][lost] + 0.4, 0, 1);
  next.cronica = [`Día ${state.dia}: ${site.nombre} queda fuera de servicio.`, ...next.cronica].slice(0, 60);
  // Un encargo contra algo que ya no existe deja de tener sentido.
  next.encargos = next.encargos.filter((c) => c.objetivo !== siteId);
  return next;
}

/** Consecuencias de un encargo en el mundo: reputación, carencias y secretos. */
export function applyContractOutcome(spec: WorldSpec, state: WorldState, c: Contract, success: boolean): WorldState {
  const next = structuredClone(state);
  const move = (id: string, by: number): void => {
    if (id in next.reputacion) next.reputacion[id] = clamp(Math.round(next.reputacion[id] + by), -100, 100);
  };
  move(c.cliente, success ? 6 + c.riesgo * 2 : -5);
  if (success && c.contra) move(c.contra, -3 - c.riesgo);
  const relief: Partial<Record<ContractKind, number>> = { escolta: -0.35, transporte: -0.2, contrabando: -0.2, defensa: -0.1 };
  const need = next.escasez[c.isla];
  if (need) need[c.recurso] = Math.round(clamp(need[c.recurso] + (success ? relief[c.tipo] ?? 0 : 0.05), 0, 1) * 1000) / 1000;
  next.encargos = next.encargos.filter((e) => e.id !== c.id);
  if (success && next.secretosVistos < spec.secretos.length && (c.tipo === "reconocimiento" || c.riesgo >= 3)) {
    next.cronica.unshift(spec.secretos[next.secretosVistos]);
    next.secretosVistos++;
  }
  next.cronica = [`Día ${state.dia}: ${c.titulo}, ${success ? "cumplido" : "fallido"}.`, ...next.cronica].slice(0, 60);
  return next;
}

/** Pasa el tiempo: se reconstruye, se consume y caducan encargos. */
export function advanceWorld(spec: WorldSpec, state: WorldState, hours: number, seed: number): WorldState {
  const next = structuredClone(state);
  const total = next.hora + Math.max(0, hours);
  const days = Math.floor(total / 24);
  next.hora = Math.round((total - days * 24) * 100) / 100 % 24;
  next.dia += days;
  for (const [id, d] of Object.entries(next.destruidos)) {
    if (d.reconstruyeDia > next.dia) continue;
    delete next.destruidos[id];
    const site = allSites(spec).find((s) => s.id === id);
    if (site) next.cronica.unshift(`Día ${next.dia}: ${site.nombre} vuelve a funcionar.`);
  }
  for (const c of spec.conflictos) {
    const need = next.escasez[c.isla];
    need[c.recurso] = Math.round(clamp(need[c.recurso] + (hours / 24) * 0.12, 0, 1) * 1000) / 1000;
  }
  if (days > 0) next.encargos = next.encargos.slice(Math.min(3, days));
  next.cronica = next.cronica.slice(0, 60);
  return buildContracts(spec, next, seed);
}
