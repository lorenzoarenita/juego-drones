import { repairSpec } from "./repair.ts";
import { Rng } from "./rng.ts";
import { GEOLOGIES, type ClimateKind, type Feature, type Geology, type PaletteKind, type ResourceKind, type SiteKind, type WorldSpec } from "./types.ts";

interface Archetype {
  nombres: string[];
  lema: string;
  historia: string;
  paleta: PaletteKind;
  clima: ClimateKind;
  numeros: { humedad: number; temperatura: number; tormentas: number; polvo: number; nubosidad: number; viento: number };
  geologias: Geology[];
  recurso: ResourceKind;
  poder: [string, string];
  resistencia: [string, string];
  tercero: [string, string];
  secretos: string[];
}

const ARCHETYPES: Archetype[] = [
  {
    nombres: ["Las Cenizas", "Rosario de Brasas", "Los Fumaderos"], lema: "Aquí la noche siempre tiene un piloto encendido.",
    historia: "La red geotérmica prometió luz para medio océano. Cuando los cables se cortaron, las centrales siguieron girando para nadie. Ahora se cobra por cada vatio y se castiga cada vela.",
    paleta: "ceniza", clima: "volcanico", numeros: { humedad: 0.42, temperatura: 24, tormentas: 0.35, polvo: 0.5, nubosidad: 0.55, viento: 0.5 },
    geologias: ["volcan", "caldera", "volcan", "cordillera"], recurso: "energia",
    poder: ["Termia Continental", "Administra los pozos de calor y cobra incluso por la sombra."], resistencia: ["Hermandad del Rescoldo", "Mineros que aprendieron a puentear contadores."], tercero: ["Oficina de Mareas", "Funcionarios sin país que siguen rellenando formularios."],
    secretos: ["Los pozos llevan años apagados. La energía sale de otra parte, bajo el fondo del mar.", "Termia firmó su propia quiebra antes de construir la primera central.", "El consumo nocturno no es de las ciudades. Es de algo que cuenta, muy despacio."],
  },
  {
    nombres: ["Archipiélago de la Sed", "Las Salobres", "Cayos de Arena"], lema: "El agua tiene dueño. El dueño tiene drones.",
    historia: "Las lluvias se vendieron en una subasta que nadie recuerda haber convocado. Las desaladoras trabajan día y noche, y las cisternas pasan de largo ante los pueblos que deben dinero.",
    paleta: "oxido", clima: "arido", numeros: { humedad: 0.14, temperatura: 34, tormentas: 0.1, polvo: 0.75, nubosidad: 0.22, viento: 0.65 },
    geologias: ["dunas", "meseta", "atolon", "meseta"], recurso: "agua",
    poder: ["Consorcio Hidra", "Dueños de cada gota desde el Decreto Azul."], resistencia: ["Las Aguadoras", "Red de contrabando que reparte de noche lo que falta de día."], tercero: ["Casa Ventura", "Aseguradora. Gana cuando algo arde y también cuando no."],
    secretos: ["Bajo las mesetas hay un acuífero intacto. Hidra lo descubrió hace veinte años.", "Las sequías coinciden con los pedidos de una fábrica de nubes.", "La primera Aguadora firmó el Decreto Azul."],
  },
  {
    nombres: ["Las Verticales", "Colmillos de Jade", "Los Mil Dedos"], lema: "Todo lo que sube a la niebla deja de constar.",
    historia: "Entre torres de caliza y bosque mojado se escondieron laboratorios, archivos y desertores. La epidemia terminó, según los partes. Los hospitales flotantes no se han ido.",
    paleta: "cian", clima: "monzon", numeros: { humedad: 0.88, temperatura: 25, tormentas: 0.6, polvo: 0.05, nubosidad: 0.75, viento: 0.35 },
    geologias: ["karst", "karst", "cordillera", "atolon"], recurso: "medicinas",
    poder: ["Laboratorios Aurora", "Curan enfermedades que solo aparecen donde venden."], resistencia: ["Hospital Errante", "Médicos sin licencia en barcazas sin nombre."], tercero: ["Gremio de la Niebla", "Guías, cazadores de chatarra y testigos profesionales."],
    secretos: ["El remedio de Aurora caduca a los treinta días. La dolencia, no.", "Las torres llevan antenas dentro. Alguien las hizo crecer alrededor.", "El paciente cero trabaja en la Oficina de Prensa."],
  },
  {
    nombres: ["Costa del Silencio", "Los Fiordos Rotos", "Último Norte"], lema: "Si oyes tu nombre por radio, no contestes.",
    historia: "La antigua línea de alerta polar sigue escuchando. Nadie sabe a quién informa. Las familias que cuidaban las antenas cobran todavía su sueldo, en una moneda que ya no existe.",
    paleta: "magenta", clima: "frio", numeros: { humedad: 0.6, temperatura: 3, tormentas: 0.45, polvo: 0.05, nubosidad: 0.6, viento: 0.7 },
    geologias: ["fiordo", "cordillera", "fiordo", "meseta"], recurso: "energia",
    poder: ["Línea Boreal", "Un ejército sin gobierno con radares impecables."], resistencia: ["Los Fareros", "Mantienen encendido lo que ayuda a volver."], tercero: ["Pesquera Leviatán", "Dicen que pescan. Las redes salen secas."],
    secretos: ["La Línea Boreal obedece a una grabación de once segundos.", "Los radares no miran al cielo. Miran hacia abajo.", "La voz que da las órdenes es de una niña que hoy tendría sesenta años."],
  },
];

const ISLE_A = ["Punta", "Isla", "Peñón", "Cayo", "Monte", "La", "Santa"];
const ISLE_B = ["Magnetita", "Abril", "Candela", "Verdigrís", "Orfeo", "Tungsteno", "Marea", "Salitre", "Cobalto", "Lázara", "Quimera", "Azogue", "Vigilia", "Betún", "Clemencia", "Polar"];
const PEOPLE: [string, string, string, string[]][] = [
  ["Remedios Quill", "Coordinadora de vuelos", "Grave, irónica, fuma entre frases", ["Si vuelves entero, invito yo. Si no, invitas tú.", "No me des las gracias. Dame el dron de vuelta."]],
  ["Capitán Osorio", "Mando de seguridad", "Marcial, cortante, nunca pregunta", ["Tiene su ventana. Úsela.", "No le pago por opinar."]],
  ["Ivo Tarkan", "Ingeniero jefe", "Habla deprisa y se corrige", ["Tres motores bien. Bueno, dos. Vuela.", "Eso que suena es normal. Eso otro, no."]],
  ["Doctora Sen", "Directora médica", "Suave, exacta, agotada", ["Cada minuto tiene un nombre y apellidos.", "Baje despacio. Aquí todo se rompe."]],
  ["La Notaria", "Representante legal", "Cortés, sin una emoción", ["Esta conversación consta como no celebrada.", "Firmaremos su éxito. Su fracaso ya está firmado."]],
  ["Nico Sal", "Contrabandista", "Joven, burlón, siempre comiendo algo", ["Si te preguntan, llevas naranjas.", "¿Radar? ¿Qué radar? Ah, ese radar."]],
];

const KIT: SiteKind[][] = [["puerto", "pueblo", "desaladora", "bateria"], ["base", "radar", "deposito"], ["fabrica", "puerto", "bateria"], ["ruina", "antena"], ["pueblo", "radar", "deposito"], ["antena", "fabrica", "pueblo"]];
const SITE_LABEL: Record<SiteKind, string[]> = {
  puerto: ["Muelle", "Dársena"], pueblo: ["Barrio", "Caserío"], fabrica: ["Factoría", "Fundición"], antena: ["Repetidor", "Torre"], radar: ["Radar", "Estación de escucha"],
  base: ["Base", "Cuartel"], ruina: ["Ruinas", "Antiguo sanatorio"], desaladora: ["Desaladora", "Planta"], bateria: ["Batería", "Posición"], deposito: ["Depósito", "Silos"],
};
const HEIGHT: Record<Geology, [number, number]> = { volcan: [420, 560], caldera: [260, 380], cordillera: [380, 520], meseta: [170, 260], karst: [190, 300], atolon: [9, 13], dunas: [35, 60], fiordo: [380, 500] };
const EXTRA: Record<Geology, Feature[]> = {
  volcan: ["colada", "barranco", "acantilado"], caldera: ["laguna", "acantilado", "arco"], cordillera: ["rio", "barranco", "bosque", "cueva"], meseta: ["barranco", "acantilado", "cueva"],
  karst: ["arco", "cueva", "bosque", "rio"], atolon: ["playa", "laguna"], dunas: ["dunas", "playa"], fiordo: ["acantilado", "rio", "cueva"],
};

/** Ficha completa sin modelo de lenguaje. Mismo formato, misma validación. */
export function fallbackSpec(seed: number): WorldSpec {
  const rng = new Rng(seed).fork("reserva");
  const a = rng.pick(ARCHETYPES);
  const n = rng.int(4, 8);
  const names = rng.shuffle(ISLE_B);
  const ids = ["poder", "resistencia", "tercero"];
  const cast = rng.shuffle(PEOPLE);
  const spin = rng.range(0, 6.28);
  const islas = Array.from({ length: n }, (_, i) => {
    const geologia = rng.chance(0.82) ? a.geologias[i % a.geologias.length] : rng.pick(GEOLOGIES);
    const radioKm = i === 0 ? rng.range(2.6, 3.7) : rng.range(0.9, 2.7);
    const [lo, hi] = HEIGHT[geologia];
    const low = geologia === "atolon" || geologia === "dunas";
    const nombre = `${rng.pick(ISLE_A)} ${names[i]}`;
    const ring = i === 0 ? 0 : 3.2 + 3.1 * Math.sqrt(i);
    const extra = rng.shuffle(EXTRA[geologia]).slice(0, 3);
    return {
      id: `isla_${i + 1}`, nombre, geologia, radioKm,
      descripcion: `${nombre} aparece en las cartas viejas con otro nombre y sin habitantes.`,
      alturaM: low ? rng.range(lo, hi) * 1.4 : rng.range(lo, hi) * radioKm,
      rugosidad: rng.range(0.3, 0.9), humedad: Math.min(1, a.numeros.humedad * rng.range(0.75, 1.2)),
      posicion: { x: Math.cos(spin + i * 2.4) * ring, y: Math.sin(spin + i * 2.4) * ring },
      rasgos: extra,
      instalaciones: KIT[i % KIT.length].map((tipo, k) => ({
        id: `s${i + 1}_${k + 1}`, tipo, nombre: `${rng.pick(SITE_LABEL[tipo])} ${names[i]}`,
        faccion: tipo === "radar" || tipo === "bateria" || tipo === "base" ? ids[rng.chance(0.75) ? 0 : 2] : rng.pick(ids), posicion: null,
      })),
    };
  });
  const people = cast.map(([nombre, papel, voz, frases], i) => ({ id: `pj_${i + 1}`, nombre, papel, voz, frases, faccion: ids[i % 3] }));
  const faction = (id: string, [nombre, descripcion]: [string, string], color: string, rivales: string[]) => ({ id, nombre, descripcion, color, generosidad: rng.range(0.8, 1.4), rivales });
  return repairSpec({
    nombre: rng.pick(a.nombres), lema: a.lema, historia: a.historia, paleta: a.paleta,
    clima: { tipo: a.clima, direccionViento: rng.int(0, 359), ...a.numeros },
    islas,
    facciones: [faction("poder", a.poder, "#e0701f", ["resistencia"]), faction("resistencia", a.resistencia, "#3fa7a0", ["poder"]), faction("tercero", a.tercero, "#c9b458", [])],
    personajes: people,
    conflictos: [
      { id: "c1", titulo: `Guerra fría por ${a.recurso}`, descripcion: `${a.poder[0]} raciona y ${a.resistencia[0]} reparte. Las islas pequeñas pagan las dos facturas.`, recurso: a.recurso, isla: `isla_${rng.int(1, n)}`, facciones: ["poder", "resistencia"] },
      { id: "c2", titulo: "El tercero que observa", descripcion: `${a.tercero[0]} compra información a los dos bandos.`, recurso: rng.pick(["agua", "medicinas", "energia"]), isla: `isla_${rng.int(1, n)}`, facciones: ["tercero", "poder"] },
    ],
    encargos: [], secretos: a.secretos,
  }).spec;
}
