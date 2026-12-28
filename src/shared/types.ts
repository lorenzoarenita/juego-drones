export const PALETTE_KINDS = ["ambar", "cian", "magenta", "oxido", "ceniza"] as const;
export type PaletteKind = (typeof PALETTE_KINDS)[number];

export const CLIMATES = ["templado", "tropical", "arido", "frio", "monzon", "volcanico"] as const;
export type ClimateKind = (typeof CLIMATES)[number];

export const GEOLOGIES = ["volcan", "caldera", "cordillera", "meseta", "karst", "atolon", "dunas", "fiordo"] as const;
export type Geology = (typeof GEOLOGIES)[number];

export const FEATURES = ["rio", "barranco", "cueva", "arco", "colada", "playa", "dunas", "acantilado", "bosque", "laguna"] as const;
export type Feature = (typeof FEATURES)[number];

export const SITE_KINDS = ["puerto", "pueblo", "fabrica", "antena", "radar", "base", "ruina", "desaladora", "bateria", "deposito"] as const;
export type SiteKind = (typeof SITE_KINDS)[number];

export const CONTRACT_KINDS = ["ataque", "reconocimiento", "escolta", "defensa", "sabotaje", "intercepcion", "transporte", "contrabando", "rescate"] as const;
export type ContractKind = (typeof CONTRACT_KINDS)[number];

export const WEATHERS = ["despejado", "nubes", "mar_de_nubes", "tormenta", "polvo", "niebla"] as const;
export type WeatherKind = (typeof WEATHERS)[number];

export const RESOURCES = ["agua", "energia", "medicinas"] as const;
export type ResourceKind = (typeof RESOURCES)[number];

export interface ClimateSpec {
  tipo: ClimateKind;
  viento: number;
  /** Grados: hacia dónde sopla. 0 = norte, 90 = este. */
  direccionViento: number;
  humedad: number;
  temperatura: number;
  tormentas: number;
  polvo: number;
  nubosidad: number;
}

export interface SiteSpec {
  id: string;
  tipo: SiteKind;
  nombre: string;
  faccion: string;
  /** Posición deseada dentro de la isla, de -1 a 1. `null`: la elige el motor. */
  posicion: { x: number; y: number } | null;
}

export interface IslandSpec {
  id: string;
  nombre: string;
  descripcion: string;
  geologia: Geology;
  radioKm: number;
  alturaM: number;
  rugosidad: number;
  humedad: number;
  /** Kilómetros desde el centro del archipiélago: x este, y sur. */
  posicion: { x: number; y: number };
  rasgos: Feature[];
  instalaciones: SiteSpec[];
}

export interface FactionSpec {
  id: string;
  nombre: string;
  descripcion: string;
  color: string;
  /** Cuánto paga: 0,5 tacaña, 2 generosa. */
  generosidad: number;
  rivales: string[];
}

export interface CharacterSpec {
  id: string;
  nombre: string;
  faccion: string;
  papel: string;
  /** Cómo habla. Lo usan los diálogos y la síntesis de radio. */
  voz: string;
  frases: string[];
}

export interface ConflictSpec {
  id: string;
  titulo: string;
  descripcion: string;
  recurso: ResourceKind;
  isla: string;
  facciones: string[];
}

export interface ContractSeed {
  tipo: ContractKind;
  titulo: string;
  cliente: string;
  isla: string;
  texto: string;
  pista: string;
}

export interface WorldSpec {
  version: 1;
  nombre: string;
  lema: string;
  historia: string;
  paleta: PaletteKind;
  clima: ClimateSpec;
  islas: IslandSpec[];
  facciones: FactionSpec[];
  personajes: CharacterSpec[];
  conflictos: ConflictSpec[];
  encargos: ContractSeed[];
  secretos: string[];
}

export interface Defenses {
  radares: number;
  baterias: number;
  cazas: number;
  enjambre: number;
}

export interface RadioLine {
  momento: "salida" | "llegada" | "combate" | "final";
  personaje: string;
  texto: string;
}

export interface Contract {
  id: string;
  tipo: ContractKind;
  titulo: string;
  cliente: string;
  contacto: string;
  isla: string;
  objetivo: string;
  /** Instalación de salida o entrega en escoltas y transportes; vacía si no hay. */
  origen: string;
  contra: string;
  pago: number;
  riesgo: number;
  clima: WeatherKind;
  hora: number;
  defensas: Defenses;
  texto: string;
  pista: string;
  limiteSeg: number;
  cargaKg: number;
  recurso: ResourceKind;
  radio: RadioLine[];
}

export interface Scarcity {
  agua: number;
  energia: number;
  medicinas: number;
}

export interface WorldState {
  version: 1;
  dia: number;
  hora: number;
  destruidos: Record<string, { dia: number; reconstruyeDia: number }>;
  escasez: Record<string, Scarcity>;
  reputacion: Record<string, number>;
  encargos: Contract[];
  cronica: string[];
  secretosVistos: number;
  serie: number;
}

export type DroneModelId = "vencejo" | "libelula" | "martin" | "manta" | "alcatraz" | "pelicano";
export type WeaponId = "avispa" | "arpon" | "martillo" | "sirena" | "cerilla";

export interface OwnedDrone {
  id: string;
  modelo: DroneModelId;
  nombre: string;
  casco: number;
  bateria: number;
  mejoras: string[];
  armas: WeaponId[];
}

export interface MachineJob {
  tipo: "fabricar" | "reparar";
  modelo: DroneModelId;
  /** Dron que se repara; vacío al fabricar. */
  dron: string;
  total: number;
  restante: number;
}

export interface Metrics {
  encargos: number;
  completados: number;
  derribos: number;
  disparos: number;
  impactos: number;
  segundos: number;
  metros: number;
  objetivos: number;
  danoRecibido: number;
  ingresos: number;
  puntuacion: number;
}

export interface FlightReport {
  contrato: string;
  titulo: string;
  resultado: "exito" | "fracaso" | "abandonado" | "derribado";
  disparos: number;
  impactos: number;
  segundos: number;
  metros: number;
  objetivos: number;
  danoRecibido: number;
  ingresos: number;
  puntuacion: number;
}

export interface PilotState {
  version: 1;
  dinero: number;
  drones: OwnedDrone[];
  activo: string;
  municion: Record<WeaponId, number>;
  bengalas: number;
  maquina: MachineJob | null;
  metricas: Metrics;
  historial: FlightReport[];
  mundoActual: string;
  tutorialHecho: boolean;
  serie: number;
}

export type QualityName = "ultra" | "alta" | "media" | "baja";

export interface Settings {
  version: 1;
  baseURL: string;
  modelo: string;
  calidad: QualityName;
  resolucionDinamica: boolean;
  fosforo: "ambar" | "verde";
  monitorAntiguo: boolean;
  trucos: boolean;
  volumen: { general: number; musica: number; motores: number; efectos: number; radio: number };
  silencio: boolean;
  invertirY: boolean;
  sensibilidad: number;
  controles: Record<string, string>;
  primeraVez: boolean;
}

export interface GeneratedSite {
  id: string;
  tipo: SiteKind;
  nombre: string;
  faccion: string;
  isla: string;
  x: number;
  y: number;
  z: number;
  rot: number;
  radio: number;
  recolocada: boolean;
}

export interface Formation {
  tipo: "arco" | "pilar";
  x: number;
  y: number;
  z: number;
  rot: number;
  escala: number;
  semilla: number;
}

/** Cueva atravesable: una cápsula excavada de A a B. */
export interface Tunnel {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  y: number;
  r: number;
}

/** Tríos x, altura, z y anchura por punto: cuatro números cada uno. */
export type River = number[];

export interface IslandData {
  spec: IslandSpec;
  cx: number;
  cz: number;
  half: number;
  res: number;
  height: Float32Array;
  maskA: Uint8Array;
  maskB: Uint8Array;
  maxHeight: number;
  rivers: River[];
}

export interface GeneratedWorld {
  spec: WorldSpec;
  seed: number;
  islands: IslandData[];
  sites: GeneratedSite[];
  formations: Formation[];
  tunnels: Tunnel[];
  notes: string[];
}
