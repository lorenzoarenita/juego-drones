import * as THREE from "three";
import { THEME } from "../../shared/theme.ts";
import type { DroneModelId } from "../../shared/types.ts";
import { disposeMaterial, makeSurfaceMaterial, type SurfaceMaterial, type SurfaceOptions } from "../engine/surface.ts";

export type Finish =
  | "casco" | "cascoOscuro" | "franja" | "aviso" | "blanco" | "acero" | "metalOscuro" | "cobre" | "goma" | "fibra" | "vidrio" | "optica"
  | "tobera" | "circuito" | "lona" | "luzRoja" | "luzVerde" | "luzBlanca" | "luzAmbar" | "neon" | "ventana" | "hueso"
  | "hormigon" | "yeso" | "oxido" | "chapa" | "teja" | "asfalto" | "madera" | "roca";

/** Colores propios de máquinas y edificios. El resto sale de THEME. */
const TINT = {
  gunmetal: "#5b6066", plaster: "#c8b79a", wood: "#a98a68", white: "#d9d4c6", lens: "#30464f", red: "#ff2f1a", green: "#2dff83", lamp: "#ffe3b8", window: "#ffc070", bone: "#ffb765",
} as const;

export interface Livery {
  casco: string;
  oscuro: string;
  franja: string;
}

export const LIVERIES: Record<DroneModelId, Livery> = {
  vencejo: { casco: THEME.paint.hull, oscuro: THEME.paint.hullDark, franja: THEME.paint.warning },
  libelula: { casco: "#a8392a", oscuro: "#26282c", franja: "#e8d9b0" },
  martin: { casco: "#6f8f95", oscuro: "#e0d6bd", franja: "#d8742a" },
  manta: { casco: "#24282d", oscuro: "#15181c", franja: "#4d2430" },
  alcatraz: { casco: "#6d6f4b", oscuro: "#33352c", franja: "#c9a03a" },
  pelicano: { casco: "#d7a23c", oscuro: "#3b3f42", franja: "#e7e0cd" },
};

const COMMON: Record<Finish, SurfaceOptions> = {
  casco: { capa: "chapaPintada", bajo: "acero", pintura: THEME.paint.hull, desgaste: 0.5, oxido: 0.12, polvo: 0.25, paneles: 0.95 },
  cascoOscuro: { capa: "chapaPintada", bajo: "acero", pintura: THEME.paint.hullDark, desgaste: 0.55, oxido: 0.1, polvo: 0.25, paneles: 0.62 },
  franja: { capa: "chapaPintada", bajo: "acero", pintura: THEME.paint.warning, desgaste: 0.7, oxido: 0.1, polvo: 0.2 },
  aviso: { capa: "chapaPintada", bajo: "acero", pintura: "#d6a52c", desgaste: 0.85, oxido: 0.25, polvo: 0.35 },
  blanco: { capa: "chapaPintada", bajo: "acero", pintura: TINT.white, desgaste: 0.6, oxido: 0.3, polvo: 0.3, paneles: 1.2 },
  acero: { capa: "acero", desgaste: 0, oxido: 0.08, polvo: 0.15 },
  metalOscuro: { capa: "acero", tinte: TINT.gunmetal, oxido: 0.1, polvo: 0.2, rugosidad: 1.15 },
  cobre: { capa: "cobre", polvo: 0.1 },
  goma: { capa: "caucho", polvo: 0.35 },
  fibra: { capa: "fibra", polvo: 0.15 },
  vidrio: { capa: "cristal", polvo: 0.12, hollin: 0.6 },
  optica: { capa: "cristal", tinte: TINT.lens, polvo: 0, rugosidad: 0.5 },
  tobera: { capa: "acero", tinte: "#8d7866", hollin: 0.85, polvo: 0, rugosidad: 1.2 },
  circuito: { capa: "circuito", polvo: 0.05, escala: 0.7 },
  lona: { capa: "tela", polvo: 0.4, dosCaras: true },
  luzRoja: { capa: "cristal", emisivo: TINT.red, fuerza: 14 },
  luzVerde: { capa: "cristal", emisivo: TINT.green, fuerza: 10 },
  luzBlanca: { capa: "cristal", emisivo: TINT.lamp, fuerza: 16 },
  luzAmbar: { capa: "cristal", emisivo: THEME.color.amber, fuerza: 10 },
  neon: { capa: "cristal", emisivo: THEME.color.amber, fuerza: 9 },
  ventana: { capa: "cristal", emisivo: TINT.window, fuerza: 1.4, polvo: 0.1 },
  hueso: { capa: "acero", emisivo: TINT.bone, fuerza: 0.5, polvo: 0 },
  hormigon: { capa: "hormigon", oxido: 0.18, polvo: 0.35, musgo: 0.25 },
  yeso: { capa: "hormigon", tinte: TINT.plaster, oxido: 0.12, polvo: 0.4, musgo: 0.3, escala: 1.6 },
  oxido: { capa: "chapaOxidada", polvo: 0.3 },
  chapa: { capa: "chapaPintada", bajo: "chapaOxidada", pintura: "#8b9088", desgaste: 0.75, oxido: 0.65, polvo: 0.35 },
  teja: { capa: "teja", musgo: 0.4, polvo: 0.2 },
  asfalto: { capa: "asfalto", polvo: 0.45 },
  madera: { capa: "corteza", tinte: TINT.wood, polvo: 0.3, escala: 0.8, relieve: 0.6 },
  roca: { capa: "roca", musgo: 0.5, escala: 2.4 },
};

export type Defs = Partial<Record<Finish, SurfaceOptions>>;

/** Materiales de una máquina. Se crean al usarlos; el programa gráfico es común a todas. */
export class MaterialSet {
  private readonly made = new Map<Finish, { material: SurfaceMaterial; glow: THREE.Color }>();

  constructor(private readonly defs: Defs = {}, private readonly opts: { todo?: SurfaceOptions; ajuste?: (m: SurfaceMaterial) => void } = {}) {}

  get(name: Finish): SurfaceMaterial {
    let entry = this.made.get(name);
    if (!entry) {
      const material = makeSurfaceMaterial(this.opts.todo ?? this.defs[name] ?? COMMON[name]);
      this.opts.ajuste?.(material);
      entry = { material, glow: material.uniforms.uGlow.value.clone() };
      this.made.set(name, entry);
    }
    return entry.material;
  }

  damage(v: number): void {
    for (const e of this.made.values()) e.material.uniforms.uDamage.value = v;
  }

  heat(v: number): void {
    const e = this.made.get("tobera");
    if (e) e.material.uniforms.uHot.value = v;
  }

  /** Multiplica el brillo propio de un acabado: 0 apagado, 1 encendido. */
  glow(name: Finish, v: number): void {
    const e = this.made.get(name);
    if (e) e.material.uniforms.uGlow.value.copy(e.glow).multiplyScalar(v);
  }

  dispose(): void {
    for (const e of this.made.values()) disposeMaterial(e.material);
    this.made.clear();
  }
}

export function droneFinishes(l: Livery): Defs {
  return {
    casco: { ...COMMON.casco, pintura: l.casco },
    cascoOscuro: { ...COMMON.cascoOscuro, pintura: l.oscuro },
    franja: { ...COMMON.franja, pintura: l.franja },
  };
}

const mixHex = (a: string, b: string, t: number): string => "#" + new THREE.Color(a).lerp(new THREE.Color(b), t).getHexString();

/** Instalaciones: el color de la facción, comido por la sal, y su neón. */
export function siteFinishes(faction: string, neon: string, rock: SurfaceOptions["capa"]): Defs {
  return {
    casco: { ...COMMON.casco, bajo: "chapaOxidada", pintura: mixHex(faction, "#77776f", 0.4), desgaste: 0.8, oxido: 0.55, polvo: 0.4, paneles: 2.2 },
    cascoOscuro: { ...COMMON.cascoOscuro, bajo: "chapaOxidada", desgaste: 0.8, oxido: 0.5, polvo: 0.4, paneles: 1.6 },
    franja: { ...COMMON.franja, bajo: "chapaOxidada", pintura: faction, desgaste: 0.85, oxido: 0.5 },
    blanco: { ...COMMON.blanco, bajo: "chapaOxidada", oxido: 0.6 },
    acero: { ...COMMON.acero, oxido: 0.4, polvo: 0.3 },
    metalOscuro: { ...COMMON.metalOscuro, oxido: 0.45, polvo: 0.3 },
    neon: { ...COMMON.neon, emisivo: neon },
    roca: { ...COMMON.roca, capa: rock },
  };
}
