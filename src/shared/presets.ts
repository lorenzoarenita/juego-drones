export interface Preset {
  id: string;
  semilla: number;
  ficha: Record<string, unknown>;
}

const site = (id: string, tipo: string, nombre: string, faccion: string) => ({ id, tipo, nombre, faccion });

/** Mismo formato que se pide al modelo; pasan por la misma validación. */
export const PRESETS: Preset[] = [
  {
    id: "corona", semilla: 19840607,
    ficha: {
      nombre: "Corona de Azufre", lema: "La isla respira. La empresa cobra el aire.",
      historia: "En 2041 el Sindicato Helios clavó cien tubos en la caldera y vendió el calor por adelantado a países que ya no existen. El volcán cumplió su parte. Hoy los herederos de los perforadores viven sobre una deuda que crece cada noche, y en la laguna hay una luz que no figura en ningún plano.",
      paleta: "ambar", clima: { tipo: "volcanico", viento: 0.45, direccionViento: 62, humedad: 0.55, temperatura: 22, tormentas: 0.3, polvo: 0.3, nubosidad: 0.5 },
      islas: [
        { id: "corona", nombre: "La Corona", descripcion: "Una caldera rota por el este. Dentro el agua está tibia.", geologia: "caldera", radioKm: 3.6, alturaM: 980, rugosidad: 0.7, humedad: 0.6, posicion: { x: 0, y: 0 }, rasgos: ["laguna", "acantilado", "arco", "bosque", "cueva"], instalaciones: [site("cor_puerto", "puerto", "Dársena Helios", "helios"), site("cor_fab", "fabrica", "Central Fumarola", "helios"), site("cor_radar", "radar", "Ojo de la Corona", "helios"), site("cor_pueblo", "pueblo", "Barrio Perforadores", "rescoldo"), site("cor_bat", "bateria", "Posición Cráter", "helios")] },
        { id: "yunque", nombre: "El Yunque", descripcion: "Un cono joven, negro, con ríos de piedra.", geologia: "volcan", radioKm: 2.7, alturaM: 1480, rugosidad: 0.85, humedad: 0.35, posicion: { x: 7.6, y: -3.4 }, rasgos: ["colada", "barranco", "acantilado"], instalaciones: [site("yun_ant", "antena", "Repetidor Yunque", "mareas"), site("yun_base", "base", "Cuartel Basalto", "helios"), site("yun_dep", "deposito", "Silos de Azufre", "helios")] },
        { id: "clemencia", nombre: "Clemencia", descripcion: "Selva cerrada y un sanatorio sin puertas.", geologia: "cordillera", radioKm: 2.3, alturaM: 840, rugosidad: 0.6, humedad: 0.9, posicion: { x: -6.8, y: 3.9 }, rasgos: ["rio", "bosque", "barranco", "playa"], instalaciones: [site("cle_ruina", "ruina", "Sanatorio Clemencia", "rescoldo"), site("cle_des", "desaladora", "Planta Clemencia", "mareas"), site("cle_pue", "pueblo", "Aldea del Vapor", "rescoldo")] },
        { id: "centavo", nombre: "El Centavo", descripcion: "Un anillo de coral con más contenedores que palmeras.", geologia: "atolon", radioKm: 1.6, alturaM: 14, rugosidad: 0.3, humedad: 0.5, posicion: { x: 3.8, y: 7.4 }, rasgos: ["playa", "laguna"], instalaciones: [site("cen_pto", "puerto", "Muelle Centavo", "rescoldo"), site("cen_radar", "radar", "Boya Seis", "mareas")] },
      ],
      facciones: [
        { id: "helios", nombre: "Sindicato Helios", descripcion: "Vende calor y compra silencios.", color: "#e0701f", generosidad: 1.4, rivales: ["rescoldo"] },
        { id: "rescoldo", nombre: "Hermandad del Rescoldo", descripcion: "Nietos de perforadores. Saben abrir válvulas y cerrar bocas.", color: "#3fa7a0", generosidad: 0.8, rivales: ["helios"] },
        { id: "mareas", nombre: "Oficina de Mareas", descripcion: "El último ministerio. Tiene sellos, no tiene país.", color: "#c9b458", generosidad: 1, rivales: [] },
      ],
      personajes: [
        { id: "remedios", nombre: "Remedios Quill", faccion: "rescoldo", papel: "Lleva el tablón y las cuentas", voz: "Grave, irónica, fuma entre frases", frases: ["Vuela como si el dron fuera tuyo. Lo es.", "Hay café. Y hay noticias. El café está mejor."] },
        { id: "vance", nombre: "Director Vance", faccion: "helios", papel: "Jefe de operaciones", voz: "Amable como un contrato", frases: ["En Helios cuidamos a quien nos cuida.", "No necesita saberlo. Necesita cobrar."] },
        { id: "archivo", nombre: "Voz de Archivo", faccion: "mareas", papel: "Funcionaria, quizá automática", voz: "Monótona, precisa, con pausas largas", frases: ["Su vuelo consta. Usted, no.", "Formulario recibido. Lamentamos su pérdida futura."] },
      ],
      conflictos: [{ id: "tuberia", titulo: "La tubería cortada", descripcion: "Helios ha cerrado el agua al Barrio Perforadores hasta que paguen el calor.", recurso: "agua", isla: "corona", facciones: ["helios", "rescoldo"] }, { id: "fiebre", titulo: "Fiebre de azufre", descripcion: "En Clemencia faltan filtros y medicinas.", recurso: "medicinas", isla: "clemencia", facciones: ["mareas", "rescoldo"] }],
      encargos: [{ tipo: "reconocimiento", titulo: "La luz de la laguna", cliente: "mareas", isla: "corona", texto: "Hay una luz bajo la laguna de La Corona. Fotografíe la costa interior. No la siga.", pista: "El formulario ya traía tu nombre escrito." }, { tipo: "sabotaje", titulo: "Un ojo menos", cliente: "rescoldo", isla: "corona", texto: "El Ojo de la Corona canta cada barcaza que nos trae agua. Entra por la brecha del este, pegado a la pared, y apágalo.", pista: "Remedios evita decir quién dibujó la ruta." }],
      secretos: ["La luz de la laguna es un tubo de Helios que nunca dejó de perforar.", "Los países que compraron el calor siguen pagando. Alguien recibe el dinero.", "La Voz de Archivo fue la ingeniera que firmó el primer pozo."],
    },
  },
  {
    id: "sed", semilla: 20190311,
    ficha: {
      nombre: "Las Islas de la Sed", lema: "Llueve los martes, si el martes ha pagado.",
      historia: "El Decreto Azul puso precio a la lluvia. Hidra levantó desaladoras en el desierto y bautizó con números las playas. En las dunas asoman mástiles de barcos que llegaron tarde.",
      paleta: "oxido", clima: { tipo: "arido", viento: 0.7, direccionViento: 118, humedad: 0.12, temperatura: 36, tormentas: 0.08, polvo: 0.8, nubosidad: 0.2 },
      islas: [
        { id: "siete", nombre: "Playa Siete", descripcion: "Dunas enormes que caminan hacia el sur.", geologia: "dunas", radioKm: 3.4, alturaM: 78, rugosidad: 0.5, humedad: 0.08, posicion: { x: -3.2, y: 1.6 }, rasgos: ["dunas", "playa"], instalaciones: [site("sie_des", "desaladora", "Desaladora Decreto", "hidra"), site("sie_pue", "pueblo", "Pozo Seco", "aguadoras"), site("sie_rui", "ruina", "Los Mástiles", "aguadoras"), site("sie_bat", "bateria", "Posición Espejismo", "hidra")] },
        { id: "altar", nombre: "El Altar", descripcion: "Mesetas rojas cortadas por cañones estrechos.", geologia: "meseta", radioKm: 3, alturaM: 620, rugosidad: 0.7, humedad: 0.12, posicion: { x: 5.2, y: -2.8 }, rasgos: ["barranco", "acantilado", "cueva", "arco"], instalaciones: [site("alt_base", "base", "Base Altar", "hidra"), site("alt_rad", "radar", "Radar Cornisa", "hidra"), site("alt_ant", "antena", "Torre Ventura", "ventura"), site("alt_dep", "deposito", "Depósito Cañón", "ventura")] },
        { id: "propina", nombre: "La Propina", descripcion: "Lo que sobró del reparto.", geologia: "atolon", radioKm: 1.3, alturaM: 13, rugosidad: 0.3, humedad: 0.3, posicion: { x: 2.4, y: 6.1 }, rasgos: ["playa", "laguna"], instalaciones: [site("pro_pto", "puerto", "Muelle Propina", "aguadoras")] },
      ],
      facciones: [{ id: "hidra", nombre: "Consorcio Hidra", descripcion: "Dueño de cada gota.", color: "#4aa3c7", generosidad: 1.5, rivales: ["aguadoras"] }, { id: "aguadoras", nombre: "Las Aguadoras", descripcion: "Reparten de noche.", color: "#b8405e", generosidad: 0.75, rivales: ["hidra"] }, { id: "ventura", nombre: "Casa Ventura", descripcion: "Aseguradora de catástrofes puntuales.", color: "#c9b458", generosidad: 1.2, rivales: [] }],
      personajes: [{ id: "abril", nombre: "Abril Sanz", faccion: "aguadoras", papel: "Reparte agua y rutas", voz: "Rápida, cálida, desconfiada", frases: ["Vuela bajo. La arena tapa mejor que el miedo.", "Un litro es un litro. Cuéntalos."] }, { id: "osorio", nombre: "Comandante Osorio", faccion: "hidra", papel: "Seguridad de cisternas", voz: "Marcial, cortante", frases: ["Tiene su ventana. Úsela.", "La sed no es asunto suyo."] }, { id: "notaria", nombre: "La Notaria", faccion: "ventura", papel: "Representante legal", voz: "Cortés, sin emoción", frases: ["Esta conversación consta como no celebrada.", "Su dron está asegurado. A nuestro favor."] }],
      conflictos: [{ id: "cisternas", titulo: "Pozo Seco sin agua", descripcion: "Las cisternas pasan de largo desde hace nueve días.", recurso: "agua", isla: "siete", facciones: ["hidra", "aguadoras"] }],
      encargos: [{ tipo: "escolta", titulo: "Nueve días", cliente: "aguadoras", isla: "siete", texto: "Tres barcazas robadas a Hidra vuelven llenas. Que lleguen a Playa Siete.", pista: "Una de las barcazas emite en la frecuencia de Hidra." }],
      secretos: ["Bajo El Altar hay un acuífero que bastaría para todos.", "Hidra siembra la sequía desde Torre Ventura.", "La primera Aguadora redactó el Decreto Azul."],
    },
  },
];
