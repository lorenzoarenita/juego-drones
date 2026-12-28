import * as THREE from "three";
import { clamp } from "../../shared/noise.ts";
import type { Rng } from "../../shared/rng.ts";
import type { Contract, ContractKind, RadioLine } from "../../shared/types.ts";
import type { SiteRig } from "../models/sites.ts";
import type { Arena } from "./arena.ts";
import type { Combat, Unidad } from "./combat.ts";
import type { Defenses } from "./defenses.ts";
import { seaRoute, type Traffic } from "./enemies.ts";
import type { FlightState } from "./flight.ts";

export interface MissionContext {
  contrato: Contract;
  arena: Arena;
  combate: Combat;
  trafico: Traffic;
  defensas: Defenses;
  vuelo: FlightState;
  rng: Rng;
  radio(momento: RadioLine["momento"]): void;
  aviso(texto: string, tono: "info" | "alerta" | "exito"): void;
  /** Abre o cierra la bodega: carga y descarga. */
  bodega(abierta: boolean): void;
}

type Verdict = "sigue" | "hecho" | { fallo: string };

/** Un paso del encargo: qué hay que hacer, dónde y cuánto falta. */
interface Paso {
  texto(): string;
  punto(): THREE.Vector3 | null;
  progreso(): number;
  entrar?(): void;
  update(dt: number): Verdict;
}

const LAND_SPEED = 0.5;
const away = (a: THREE.Vector3, b: THREE.Vector3): number => Math.hypot(a.x - b.x, a.z - b.z);

function acercarse(c: MissionContext, punto: THREE.Vector3, radio: number, texto: string): Paso {
  let start = 0;
  return {
    texto: () => texto, punto: () => punto,
    progreso: () => clamp(1 - (away(c.vuelo.pos, punto) - radio) / Math.max(1, start - radio), 0, 1),
    entrar: () => (start = away(c.vuelo.pos, punto)),
    update: () => (away(c.vuelo.pos, punto) < radio ? "hecho" : "sigue"),
  };
}

function destruir(c: MissionContext, blancos: () => Unidad[], texto: (left: number) => string, fail?: () => string | null): Paso {
  let all: Unidad[] = [];
  const left = (): Unidad[] => all.filter((u) => u.viva);
  return {
    texto: () => texto(left().length), punto: () => left()[0]?.pos ?? null,
    progreso: () => 1 - left().reduce((s, u) => s + u.casco / u.cascoMax, 0) / Math.max(1, all.length),
    entrar: () => (all = blancos()),
    update: () => {
      const why = fail?.();
      if (why) return { fallo: why };
      return left().length === 0 ? "hecho" : "sigue";
    },
  };
}

function salir(c: MissionContext, punto: THREE.Vector3, distancia: number): Paso {
  return {
    texto: () => "Aléjate de la zona", punto: () => null, progreso: () => clamp(away(c.vuelo.pos, punto) / distancia, 0, 1),
    update: () => (away(c.vuelo.pos, punto) > distancia || c.vuelo.posado ? "hecho" : "sigue"),
  };
}

function aterrizar(c: MissionContext, punto: THREE.Vector3, radio: number, segundos: number, texto: string, espera: string, fail?: () => string | null): Paso {
  let t = 0;
  let open = false;
  return {
    texto: () => (c.vuelo.posado && away(c.vuelo.pos, punto) < radio ? espera : texto), punto: () => punto, progreso: () => t / segundos,
    update: (dt) => {
      const why = fail?.();
      if (why) return { fallo: why };
      const here = c.vuelo.posado && c.vuelo.vel.length() < LAND_SPEED && away(c.vuelo.pos, punto) < radio;
      if (here !== open) c.bodega((open = here));
      t = here ? t + dt : Math.max(0, t - dt);
      if (t < segundos) return "sigue";
      c.bodega(false);
      return "hecho";
    },
  };
}

function fotografiar(c: MissionContext, s: SiteRig): Paso {
  const shots: number[] = [];
  let hold = 0;
  return {
    texto: () => `Encuadra ${s.sitio.nombre} desde tres lados: ${shots.length} de 3`, punto: () => s.blanco, progreso: () => (shots.length + hold / 1.6) / 3,
    update: (dt) => {
      const to = s.blanco.clone().sub(c.vuelo.pos);
      const d = to.length();
      const nose = new THREE.Vector3(0, 0, -1).applyQuaternion(c.vuelo.q).dot(to.normalize());
      const side = Math.atan2(c.vuelo.pos.z - s.blanco.z, c.vuelo.pos.x - s.blanco.x);
      const fresh = shots.every((a) => Math.abs(Math.atan2(Math.sin(a - side), Math.cos(a - side))) > 1.15);
      hold = nose > 0.955 && d < 1100 && d > 60 && fresh && c.arena.despejado(c.vuelo.pos, s.blanco) ? hold + dt : Math.max(0, hold - dt * 2);
      if (hold < 1.6) return "sigue";
      hold = 0;
      shots.push(side);
      c.aviso(`Imagen ${shots.length} guardada`, "exito");
      return shots.length === 3 ? "hecho" : "sigue";
    },
  };
}

function offshore(c: MissionContext, p: THREE.Vector3, dist: number, height: number): THREE.Vector3 {
  const a = c.rng.range(0, Math.PI * 2);
  const out = new THREE.Vector3(p.x + Math.cos(a) * dist, 0, p.z + Math.sin(a) * dist);
  out.y = Math.max(0, c.arena.crudo(out.x, out.z)) + height;
  return out;
}

function escolta(c: MissionContext, s: SiteRig): Paso[] {
  const { defensas: d, riesgo } = c.contrato;
  const { desde, hasta } = seaRoute(c.arena, s.sitio.x, s.sitio.z);
  let ships: Unidad[] = [];
  let clock = 0;
  let wave = 0;
  const waves: (() => void)[] = [
    () => { for (let i = 0; i < 1 + (riesgo > 3 ? 1 : 0); i++) c.trafico.spawnPatrol(desde.clone().lerp(hasta, 0.55).add(new THREE.Vector3(c.rng.range(-1, 1), 0, c.rng.range(-1, 1)).setLength(950)), ships.find((u) => u.viva) ?? null); },
    () => { for (let i = 0; i < Math.max(1, d.cazas); i++) c.trafico.spawnFighter(offshore(c, hasta, 3300, 320), hasta, ships.find((u) => u.viva) ?? null); },
    () => { const prey = ships.find((u) => u.viva); if (d.enjambre && prey) c.trafico.spawnSwarm(offshore(c, hasta, 1900, 140), d.enjambre, prey); },
  ];
  const lead = (): Unidad | undefined => ships.find((u) => u.viva && !c.trafico.arrived(u));
  return [
    acercarse(c, desde, 1500, "Reúnete con el convoy"),
    {
      texto: () => `Protege las cisternas: quedan ${ships.filter((u) => u.viva).length} de ${ships.length}`, punto: () => lead()?.pos ?? hasta,
      progreso: () => { const l = lead(); return l ? clamp(1 - away(l.pos, hasta) / away(desde, hasta), 0, 1) : 1; },
      entrar: () => { ships = c.trafico.spawnConvoy(desde, hasta, 3); },
      update: (dt) => {
        clock += dt;
        if (wave < waves.length && clock > 18 + wave * 55) {
          waves[wave++]();
          c.aviso("Contactos hostiles hacia el convoy", "alerta");
        }
        const alive = ships.filter((u) => u.viva);
        if (alive.length < 2) return { fallo: "El convoy se ha perdido." };
        return alive.every((u) => c.trafico.arrived(u)) ? "hecho" : "sigue";
      },
    },
  ];
}

function defensa(c: MissionContext, s: SiteRig): Paso[] {
  const home = c.combate.unidades.find((u) => u.sitio === s);
  const { defensas: d } = c.contrato;
  let wave = 0;
  let foes: Unidad[] = [];
  const total = 3;
  return [
    acercarse(c, s.blanco, 1600, `Llega a ${s.sitio.nombre} antes que ellos`),
    {
      texto: () => `Defiende ${s.sitio.nombre}: oleada ${Math.min(total, wave)} de ${total}`, punto: () => foes.find((u) => u.viva)?.pos ?? s.blanco,
      progreso: () => (home ? clamp(home.casco / home.cascoMax, 0, 1) : 1),
      update: () => {
        if (home && !home.viva) return { fallo: `${s.sitio.nombre} ha caído.` };
        foes = foes.filter((u) => u.viva);
        if (foes.length > 0) return "sigue";
        if (wave === total) return "hecho";
        wave++;
        const prey = home ?? c.combate.jugador;
        foes = c.trafico.spawnSwarm(offshore(c, s.blanco, 2100, 150), Math.max(4, Math.round((d.enjambre * (0.6 + wave * 0.25)) / 1.3)), prey);
        if (wave > 1) for (let i = 0; i < Math.min(wave - 1, Math.max(1, d.cazas)); i++) foes.push(c.trafico.spawnFighter(offshore(c, s.blanco, 3000, 300), s.blanco, prey));
        c.aviso(`Oleada ${wave}: vienen por el mar`, "alerta");
        return "sigue";
      },
    },
  ];
}

function intercepcion(c: MissionContext, s: SiteRig): Paso[] {
  let courier: Unidad | null = null;
  return [
    acercarse(c, s.blanco, 4200, `Busca al mensajero sobre ${s.sitio.nombre}`),
    destruir(c, () => {
      const { desde } = seaRoute(c.arena, s.sitio.x, s.sitio.z, 1500);
      const out = desde.clone().sub(s.blanco).setY(0).setLength(9500).add(s.blanco);
      out.y = 260;
      courier = c.trafico.spawnCourier(s.blanco.clone().add(new THREE.Vector3(0, 150, 0)), out);
      for (let i = 0; i < c.contrato.defensas.cazas; i++) c.trafico.spawnFighter(s.blanco.clone().add(new THREE.Vector3(150 * (i + 1), 230, 90 * i)), courier.pos);
      c.aviso("El mensajero ha despegado", "alerta");
      return [courier];
    }, () => "Derriba al mensajero antes de que salga a mar abierto", () => (courier && c.trafico.escaped(courier) ? "El mensajero ha escapado." : null)),
  ];
}

const STEPS: Record<ContractKind, (c: MissionContext, s: SiteRig) => Paso[]> = {
  ataque: (c, s) => [
    acercarse(c, s.blanco, 3000, `Acércate a ${s.sitio.nombre}`),
    destruir(c, () => c.combate.unidades.filter((u) => u.sitio === s), () => `Destruye ${s.sitio.nombre}`),
    salir(c, s.blanco, 2300),
  ],
  sabotaje: (c, s) => [
    acercarse(c, s.blanco, 2600, `Entra bajo la cobertura de ${s.sitio.nombre}`),
    destruir(c, () => c.combate.unidades.filter((u) => u.sitio === s), () => `Apaga ${s.sitio.nombre}`),
    salir(c, s.blanco, 2000),
  ],
  reconocimiento: (c, s) => [acercarse(c, s.blanco, 2200, `Vuela hasta ${s.sitio.nombre}`), fotografiar(c, s), salir(c, s.blanco, 1800)],
  escolta, defensa, intercepcion,
  transporte: (c, s) => [aterrizar(c, s.blanco, s.sitio.radio + 90, 4, `Aterriza junto a ${s.sitio.nombre}`, "Descargando")],
  contrabando: (c, s) => {
    let warned = false;
    return [aterrizar(c, s.blanco, s.sitio.radio + 90, 4, `Llega a ${s.sitio.nombre} sin que te vean`, "Descargando", () => {
      const seen = c.defensas.segundosVisto;
      if (seen > 6 && !warned) {
        warned = true;
        c.aviso("Un radar te está siguiendo. Pégate al suelo.", "alerta");
      }
      return seen > 20 ? "Te han visto demasiado tiempo. La carga nunca existió." : null;
    })];
  },
  rescate: (c, s) => {
    const back = (c.contrato.origen && c.arena.sitio(c.contrato.origen)) || null;
    const home = back ? back.blanco : c.arena.casa.pos;
    return [
      aterrizar(c, s.blanco, s.sitio.radio + 90, 8, `Aterriza junto a la baliza de ${s.sitio.nombre}`, "Está subiendo a la cápsula"),
      aterrizar(c, home, (back?.sitio.radio ?? 20) + 90, 3, `Llévala a ${back ? back.sitio.nombre : "tu hangar"}`, "A salvo"),
    ];
  },
};

/** Lleva un encargo de principio a fin. */
export class MissionRunner {
  estado: "curso" | "exito" | "fracaso" = "curso";
  motivo = "";
  segundos = 0;
  private readonly pasos: Paso[];
  private at = 0;
  private arrived = false;
  private fought = false;
  private readonly target: SiteRig;

  constructor(private readonly c: MissionContext) {
    const s = c.arena.sitio(c.contrato.objetivo);
    if (!s) throw new Error("El objetivo de este encargo ya no está en el mundo.");
    this.target = s;
    this.pasos = STEPS[c.contrato.tipo](c, s);
    this.pasos[0].entrar?.();
  }

  get texto(): string {
    if (this.estado === "exito") return "Encargo cumplido";
    if (this.estado === "fracaso") return this.motivo;
    return this.pasos[this.at].texto();
  }

  get punto(): THREE.Vector3 | null {
    return this.estado === "curso" ? this.pasos[this.at].punto() : this.c.arena.casa.pos;
  }

  get progreso(): number {
    return this.estado === "curso" ? clamp(this.pasos[this.at].progreso(), 0, 1) : 1;
  }

  get restante(): number {
    return Math.max(0, this.c.contrato.limiteSeg - this.segundos);
  }

  step(dt: number): void {
    if (this.estado !== "curso") return;
    this.segundos += dt;
    if (!this.arrived && away(this.c.vuelo.pos, this.target.blanco) < 2400) {
      this.arrived = true;
      this.c.radio("llegada");
    }
    if (!this.fought && this.c.combate.threat(this.c.combate.jugador)) {
      this.fought = true;
      this.c.radio("combate");
    }
    // Aguantar no caduca: la defensa termina con sus oleadas.
    if (this.restante === 0 && this.c.contrato.tipo !== "defensa") return this.finish("fracaso", "Se ha cerrado la ventana de tiempo.");
    const v = this.pasos[this.at].update(dt);
    if (v === "sigue") return;
    if (v !== "hecho") return this.finish("fracaso", v.fallo);
    this.at++;
    if (this.at === this.pasos.length) {
      this.at--;
      return this.finish("exito", "");
    }
    this.pasos[this.at].entrar?.();
    this.c.aviso(this.pasos[this.at].texto(), "info");
  }

  private finish(estado: "exito" | "fracaso", motivo: string): void {
    this.estado = estado;
    this.motivo = motivo;
    this.c.aviso(estado === "exito" ? "Encargo cumplido" : motivo, estado === "exito" ? "exito" : "alerta");
    if (estado === "exito") this.c.radio("final");
  }
}
