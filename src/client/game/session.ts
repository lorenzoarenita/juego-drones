import * as THREE from "three";
import { droneStats, WEAPONS, type DroneModel } from "../../shared/catalog.ts";
import { clamp, smoothstep } from "../../shared/noise.ts";
import { Rng } from "../../shared/rng.ts";
import type { CharacterSpec, Contract, FlightReport, OwnedDrone, RadioLine, WeaponId, WeatherKind, WorldSpec, WorldState } from "../../shared/types.ts";
import type { SynthScore } from "../audio/music.ts";
import type { Voices } from "../audio/voices.ts";
import type { Engine } from "../engine/renderer.ts";
import { JetPlume } from "../fx/heat.ts";
import type { FxKit } from "../fx/kit.ts";
import type { Trail } from "../fx/smoke.ts";
import { buildDrone, type DroneRig } from "../models/drones.ts";
import { equip } from "../models/missiles.ts";
import type { WorldView } from "../world/worldView.ts";
import type { Arena } from "./arena.ts";
import { CameraRig } from "./cameras.ts";
import { Combat, type Bando, type Unidad } from "./combat.ts";
import { Defenses } from "./defenses.ts";
import { Traffic } from "./enemies.ts";
import { crashDamage, NEUTRAL, newFlight, stepFlight, type FlightState } from "./flight.ts";
import type { Input } from "./input.ts";
import { MissionRunner } from "./mission.ts";
import { Tutorial, type TutorialView } from "./tutorial.ts";

export type Tono = "info" | "alerta" | "exito";

export interface FlightOutcome {
  vuelo: Omit<FlightReport, "ingresos" | "puntuacion" | "contrato" | "titulo">;
  contrato: Contract | null;
  /** Estado en que vuelve el dron, en porcentaje. */
  casco: number;
  bateria: number;
  /** Lo que cambia el almacén: negativo si se gastó. */
  municion: Partial<Record<WeaponId, number>>;
  bengalas: number;
  hora: number;
  tutorialHecho: boolean;
}

export interface SessionHooks {
  radio(quien: CharacterSpec, texto: string): void;
  aviso(texto: string, tono: Tono): void;
  destruido(siteId: string): void;
  pausa(): void;
  fin(o: FlightOutcome): void;
}

export interface SessionOptions {
  engine: Engine;
  fx: FxKit;
  vista: WorldView;
  arena: Arena;
  input: Input;
  voces: Voices;
  musica: SynthScore;
  ficha: WorldSpec;
  estado: WorldState;
  dron: OwnedDrone;
  municion: Record<WeaponId, number>;
  bengalas: number;
  contrato: Contract | null;
  clima: WeatherKind;
  hora: number;
  tutorial: boolean;
  hooks: SessionHooks;
}

const STEP = 1 / 120;
const STARTUP_SECONDS = 6.5;
/** Horas del mundo por segundo de vuelo. */
const CLOCK = 1 / 150;
const PER_MOUNT: Record<WeaponId, number> = { avispa: 2, arpon: 1, martillo: 1, sirena: 1, cerilla: 6 };
const HOSTILE_REPUTATION = -35;

/** Comprobaciones del despegue, con el momento en que se encienden. */
export const CHECKLIST = [
  { at: 0.08, nombre: "Batería" }, { at: 0.2, nombre: "Giróscopos" }, { at: 0.32, nombre: "Radar" }, { at: 0.44, nombre: "Armas" }, { at: 0.56, nombre: "Turbina izquierda" }, { at: 0.72, nombre: "Turbina derecha" }, { at: 0.92, nombre: "Listo para subir" },
] as const;

/** Un vuelo, desde que se enciende el panel hasta que se vuelve al hangar. */
export class Session {
  readonly vuelo: FlightState;
  readonly stats: DroneModel;
  readonly rig: DroneRig;
  readonly combate: Combat;
  readonly defensas: Defenses;
  readonly trafico: Traffic;
  readonly mision: MissionRunner | null;
  readonly tutorial: Tutorial | null;
  readonly camara: CameraRig;
  readonly jugador: Unidad;
  /** Posición y giro suavizados del dron: lo que se dibuja. */
  readonly visual = { pos: new THREE.Vector3(), q: new THREE.Quaternion() };
  /** Munición que lleva montada. */
  readonly carga: Partial<Record<WeaponId, number>> = {};
  readonly armas: WeaponId[];
  bengalas: number;
  arma = 0;
  objetivo: Unidad | null = null;
  /** De 0 a 1: aro de blanco cerrado. */
  fijacion = 0;
  /** Encendido del despegue, de 0 a 1. */
  encendido = 0;
  pausado = false;
  mapa = false;
  hora: number;
  segundos = 0;
  danoRecibido = 0;
  altura = 0;
  private readonly initialLoad: Partial<Record<WeaponId, number>> = {};
  private readonly initialFlares: number;
  private readonly plumes: JetPlume[];
  private readonly mounted: { arma: WeaponId; root: THREE.Object3D }[] = [];
  private readonly rng: Rng;
  private readonly before = { pos: new THREE.Vector3(), q: new THREE.Quaternion() };
  private vapour: Trail[] = [];
  private acc = 0;
  private bay = 0;
  private bayGoal = 0;
  private bayTimer = 0;
  private wreck = -1;
  private ended = false;
  private lights = true;
  private cooldown = 0;
  private flaresUsed = 0;
  private warnedLow = false;
  private gearManual = false;

  constructor(private readonly o: SessionOptions) {
    const { arena, dron, contrato, fx, engine } = o;
    this.stats = droneStats(dron);
    this.rng = new Rng((o.estado.serie + 1) * 7919 + o.estado.dia).fork(contrato?.id ?? "libre");
    this.rig = buildDrone(dron.modelo);
    const start = arena.casa.pos.clone();
    start.y += this.rig.suelo;
    this.vuelo = newFlight(start, arena.casa.rumbo, dron.casco, dron.bateria);
    this.before.pos.copy(start);
    this.before.q.copy(this.vuelo.q);
    this.hora = o.hora;
    this.bengalas = this.initialFlares = Math.min(16, o.bengalas);
    this.jugador = {
      id: "piloto", nombre: dron.nombre, tipo: "dron", bando: "jugador", pos: this.vuelo.pos, vel: this.vuelo.vel, q: this.vuelo.q, antesPos: this.before.pos, antesQ: this.before.q,
      casco: 1, cascoMax: 1, radio: 2.4, calor: 1, emite: false, tierra: false, viva: true, rig: null, sitio: null, chorros: [],
    };
    this.loadWeapons();
    this.armas = Object.keys(this.carga) as WeaponId[];
    this.plumes = this.rig.motores.map((m) => new JetPlume(m.nodo, m.radio));
    arena.group.add(this.rig.root);

    this.combate = new Combat(arena, fx, this.jugador, {
      sonido: (s, pos, fuerza) => o.voces.play(s, pos, fuerza),
      herido: (d) => this.hurt(d),
      baja: (u, mia) => this.onKill(u, mia),
      temblor: (v) => this.camara.shake(v),
    });
    this.defensas = new Defenses(arena, this.combate);
    this.defensas.clima = o.clima === "tormenta" ? 0.78 : o.clima === "polvo" ? 0.85 : 1;
    this.trafico = new Traffic(arena, this.combate, this.rng.fork("trafico"));
    this.trafico.onGun = (p) => o.voces.play("canon", p, 0.8);
    this.camara = new CameraRig(engine.camera, engine.nearCamera);
    this.deployDefenses();
    this.mision = contrato ? new MissionRunner({
      contrato, arena, combate: this.combate, trafico: this.trafico, defensas: this.defensas, vuelo: this.vuelo, rng: this.rng.fork("mision"),
      radio: (m) => this.radio(m), aviso: o.hooks.aviso, bodega: (v) => (this.bayGoal = v ? 1 : 0),
    }) : null;
    this.tutorial = o.tutorial ? new Tutorial() : null;
    o.vista.setHour(this.hora);
    o.vista.setWeather(o.clima, true);
    o.vista.weather.onThunder = (d) => o.voces.thunder(d);
    this.camara.startOrbit();
    this.place(1, 0);
    engine.cut();
  }

  private loadWeapons(): void {
    const { dron, municion } = this.o;
    const slots = dron.armas.slice(0, this.stats.anclajes);
    for (const a of slots) this.carga[a] = (this.carga[a] ?? 0) + PER_MOUNT[a];
    for (const a of Object.keys(this.carga) as WeaponId[]) this.initialLoad[a] = this.carga[a] = Math.min(this.carga[a] ?? 0, municion[a]);
    // Mientras quede munición de su tipo, el anclaje lleva algo colgado.
    equip(this.rig.anclajes, slots.map((a) => a)).forEach((m, i) => m && this.mounted.push({ arma: slots[i], root: m.root }));
    this.showWeapons();
  }

  private showWeapons(): void {
    const left = { ...this.carga };
    for (const m of this.mounted) {
      m.root.visible = (left[m.arma] ?? 0) > 0;
      left[m.arma] = (left[m.arma] ?? 0) - PER_MOUNT[m.arma];
    }
  }

  /** Decide quién es hostil, conecta sus defensas y despliega las que falten. */
  private deployDefenses(): void {
    const { arena, contrato: c, estado } = this.o;
    const foes = new Set<string>();
    for (const [id, rep] of Object.entries(estado.reputacion)) if (rep <= HOSTILE_REPUTATION && id !== c?.cliente) foes.add(id);
    if (c?.contra) foes.add(c.contra);
    const target = c ? arena.sitio(c.objetivo) : null;
    if (c && target && (c.tipo === "ataque" || c.tipo === "sabotaje")) foes.add(target.sitio.faccion);
    const defended = c?.tipo === "defensa" ? target : null;
    const sideOf = (faccion: string): Bando => (foes.has(faccion) ? "enemigo" : "neutral");
    for (const s of arena.sitios) {
      const isTarget = s === target && c !== null && (c.tipo === "ataque" || c.tipo === "sabotaje");
      if (s.destruido || (!isTarget && s !== defended && (s.sitio.tipo === "pueblo" || s.sitio.tipo === "ruina"))) continue;
      const u = this.combate.addSite(s, s === defended ? "aliado" : isTarget ? "enemigo" : sideOf(s.sitio.faccion));
      if (u.bando === "enemigo") this.defensas.link(u);
    }
    if (!c || !target) return;
    const near = this.combate.unidades.filter((u) => u.bando === "enemigo" && u.sitio && u.pos.distanceTo(target.blanco) < 3500);
    for (const [tipo, want] of [["radar", c.defensas.radares], ["bateria", c.defensas.baterias]] as const) {
      const have = near.filter((u) => u.sitio?.sitio.tipo === tipo).length;
      for (let i = have; i < Math.min(3, want); i++) this.defensas.link(this.combate.addSite(arena.deploy(tipo, target.sitio, c.contra, this.rng), "enemigo"));
    }
    if (c.tipo === "ataque" || c.tipo === "sabotaje" || c.tipo === "contrabando" || c.tipo === "rescate") {
      for (let i = 0; i < c.defensas.cazas; i++) this.trafico.spawnFighter(target.blanco.clone().add(new THREE.Vector3(700 + i * 160, 280, i * 220)), target.blanco);
      if (c.defensas.enjambre) this.trafico.spawnSwarm(target.blanco.clone().add(new THREE.Vector3(0, 130, 0)), c.defensas.enjambre, this.jugador);
    }
  }

  private radio(momento: RadioLine["momento"]): void {
    const c = this.o.contrato;
    if (!c) return;
    c.radio.filter((l) => l.momento === momento).forEach((l) => {
      const who = this.o.ficha.personajes.find((p) => p.id === l.personaje);
      if (who) this.o.hooks.radio(who, l.texto);
    });
  }

  private onKill(u: Unidad, mia: boolean): void {
    if (u === this.objetivo) this.objetivo = null;
    if (!u.sitio || u.id.startsWith("tmp_")) {
      if (mia) this.o.hooks.aviso(`${u.nombre}: fuera de combate`, "exito");
      return;
    }
    this.o.hooks.destruido(u.id);
    this.o.hooks.aviso(`${u.nombre} queda destruido`, mia ? "exito" : "alerta");
  }

  private hurt(points: number): void {
    if (this.wreck >= 0) return;
    const pct = (points * 100) / this.stats.casco;
    this.danoRecibido += Math.min(pct, this.vuelo.casco);
    this.vuelo.casco = Math.max(0, this.vuelo.casco - pct);
    this.camara.shake(clamp(pct / 30, 0.15, 0.9));
    this.o.voces.hit(clamp(pct / 40, 0.2, 1));
    if (this.vuelo.casco <= 0) this.crash();
  }

  private crash(): void {
    this.wreck = 0;
    this.jugador.viva = false;
    this.vuelo.motores = false;
    const p = this.vuelo.pos;
    const g = this.o.arena.suelo(p.x, p.z);
    this.combate.blast(p, 2.4, g < 0 && p.y < 5 ? "mar" : p.y - g < 8 ? "tierra" : "aire", g);
    this.rig.root.visible = false;
    this.camara.vista = "derribo";
    this.o.hooks.aviso("Dron perdido", "alerta");
  }

  /** Cambia la munición montada de un arma. Lo usan los trucos. */
  setCarga(a: WeaponId, n: number): void {
    this.carga[a] = Math.max(0, Math.round(n));
    this.showWeapons();
  }

  get armaActual(): WeaponId | null {
    return this.armas[this.arma] ?? null;
  }

  get enCasa(): boolean {
    return this.vuelo.posado && this.encendido >= 1 && Math.hypot(this.vuelo.pos.x - this.o.arena.casa.pos.x, this.vuelo.pos.z - this.o.arena.casa.pos.z) < 20;
  }

  /** Se puede cerrar el vuelo y volver al hangar. */
  get puedeTerminar(): boolean {
    return this.wreck < 0 && (this.mision ? this.mision.estado !== "curso" : this.enCasa && this.segundos > 4);
  }

  update(frame: number): void {
    if (this.ended || this.pausado) return;
    const dt = Math.min(frame, 0.1);
    this.buttons();
    if (this.pausado || this.ended) return;
    this.acc += dt;
    while (this.acc >= STEP) {
      this.step(STEP);
      this.acc -= STEP;
    }
    this.place(this.acc / STEP, dt);
    this.lockOn(dt);
    this.sound(dt);
    this.teach(dt);
    if (this.wreck >= 0) {
      this.wreck += dt;
      if (this.wreck > 4.2) this.finish("derribado");
    }
  }

  private buttons(): void {
    const { input, hooks, engine } = this.o;
    const v = this.vuelo;
    if (input.pressed("pausa")) return hooks.pausa();
    if (input.pressed("mapa")) this.mapa = !this.mapa;
    if (input.pressed("cursor")) input.locked ? input.unlock(true) : input.lock();
    if (this.wreck >= 0) return;
    if (input.pressed("camara") && this.encendido >= 1) {
      this.camara.vista = this.camara.vista === "cabina" ? "exterior" : "cabina";
      this.camara.snap();
      engine.cut();
    }
    if (input.pressed("continuar") && this.encendido >= 1 && this.puedeTerminar) {
      const m = this.mision;
      return this.finish(!m || m.estado === "exito" ? "exito" : "fracaso");
    }
    if (this.encendido < 1) return;
    if (input.pressed("transicion")) this.toggleMode();
    if (input.pressed("tren")) {
      v.trenAbajo = !v.trenAbajo;
      this.gearManual = true;
    }
    if (input.pressed("luces")) this.rig.setLights((this.lights = !this.lights));
    if (input.pressed("arma") && this.armas.length) {
      this.arma = (this.arma + 1) % this.armas.length;
      this.fijacion = 0;
      this.o.voces.click();
    }
    if (input.pressed("objetivo")) this.nextTarget();
    if (input.pressed("bengalas")) this.dropFlares();
    if (input.pressed("disparar")) this.shoot();
  }

  private toggleMode(): void {
    const v = this.vuelo;
    if (v.modo === "vertical") {
      if (v.posado || this.altura < 4) {
        this.o.hooks.aviso("Sube un poco más antes de pasar a avión", "info");
        return;
      }
      v.modo = "avion";
    } else v.modo = "vertical";
    this.gearManual = false;
    this.o.voces.servo();
  }

  private dropFlares(): void {
    if (this.bengalas <= 0) return this.o.hooks.aviso("Sin bengalas", "alerta");
    this.bengalas--;
    this.flaresUsed++;
    this.combate.flares(this.jugador);
  }

  /** Blancos que tienen sentido para el arma elegida. */
  private candidates(): Unidad[] {
    const a = this.armaActual;
    const guia = a ? WEAPONS[a].guia : "calor";
    const range = Math.max(this.stats.sensores, a ? WEAPONS[a].alcance : 0);
    return this.combate.unidades.filter((u) => u.viva && u !== this.jugador && u.bando !== "aliado" && u.pos.distanceTo(this.vuelo.pos) < range
      && (guia === "ninguna" || (guia === "antirradar" ? u.emite : guia === "suelo" ? u.tierra : !u.tierra)));
  }

  private nextTarget(): void {
    const nose = new THREE.Vector3(0, 0, -1).applyQuaternion(this.vuelo.q);
    const list = this.candidates().map((u) => {
      const to = u.pos.clone().sub(this.vuelo.pos);
      const d = to.length();
      return { u, s: Math.acos(clamp(nose.dot(to.divideScalar(d || 1)), -1, 1)) + d / 9000 + (u.bando === "neutral" ? 2 : 0) };
    }).sort((a, b) => a.s - b.s);
    const i = list.findIndex((x) => x.u === this.objetivo);
    // Pulsar otra vez salta al siguiente; con el primero ya fijado, al de al lado.
    this.objetivo = list.length ? list[i < 0 || i >= Math.min(list.length, 6) - 1 ? 0 : i + 1].u : null;
    this.fijacion = 0;
    if (!this.objetivo) this.o.hooks.aviso("Ningún blanco para esta arma", "info");
    else this.o.voces.click();
  }

  private lockOn(dt: number): void {
    const u = this.objetivo;
    const a = this.armaActual;
    if (!u || !u.viva || !a) {
      this.objetivo = u?.viva ? u : null;
      this.fijacion = 0;
      return;
    }
    const w = WEAPONS[a];
    const to = u.pos.clone().sub(this.vuelo.pos);
    const d = to.length();
    const nose = new THREE.Vector3(0, 0, -1).applyQuaternion(this.vuelo.q).dot(to.divideScalar(d || 1));
    const fits = w.guia === "ninguna" || (w.guia === "antirradar" ? u.emite : w.guia === "suelo" ? u.tierra : !u.tierra);
    const ok = fits && nose > (w.guia === "antirradar" ? 0.5 : 0.88) && d < w.alcance && this.o.arena.despejado(this.vuelo.pos, u.pos);
    this.fijacion = clamp(this.fijacion + (ok ? dt / (w.guia === "radar" ? 1.3 : 0.8) : -dt * 1.8), 0, 1);
  }

  private shoot(): void {
    const a = this.armaActual;
    if (!a || this.cooldown > 0) return;
    if ((this.carga[a] ?? 0) <= 0) return this.o.hooks.aviso(`Sin ${WEAPONS[a].nombre}`, "alerta");
    if (this.vuelo.posado) return this.o.hooks.aviso("Las armas están bloqueadas en tierra", "info");
    const w = WEAPONS[a];
    if (w.guia !== "ninguna" && this.fijacion < 1) return this.o.hooks.aviso(this.objetivo ? "Blanco sin fijar" : `Fija un blanco con ${this.o.input.label("objetivo")}`, "info");
    const mounts = this.mounted.filter((m) => m.arma === a && m.root.visible);
    const from = mounts[mounts.length - 1]?.root ?? this.rig.root;
    const pos = from.getWorldPosition(new THREE.Vector3());
    const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(this.vuelo.q);
    this.combate.fire(w, a, pos.addScaledVector(dir, 1), dir, Math.max(0, this.vuelo.vel.dot(dir)) + 25, w.guia === "ninguna" ? null : this.objetivo, "jugador");
    this.setCarga(a, (this.carga[a] ?? 0) - 1);
    this.cooldown = a === "cerilla" ? 0.14 : 0.45;
    this.bayTimer = 1.4;
    this.camara.shake(0.12);
  }

  private step(dt: number): void {
    const { arena, input } = this.o;
    const v = this.vuelo;
    this.before.pos.copy(v.pos);
    this.before.q.copy(v.q);
    this.cooldown -= dt;
    this.bayTimer -= dt;
    if (this.encendido < 1) {
      this.encendido = Math.min(1, this.encendido + (dt / STARTUP_SECONDS) * (input.held("continuar") || input.held("subir") ? 5 : 1));
      if (this.encendido > 0.56) v.motores = true;
      if (this.encendido === 1) this.ready();
    }
    if (this.wreck < 0) {
      this.segundos += dt;
      const c = this.encendido < 1 ? NEUTRAL : input.mandos(v.modo === "avion");
      const ev = stepFlight(v, c, this.stats, this.rig.suelo, arena, dt);
      this.rig.setSurfaces(c.cabeceo, c.alabeo, c.guinada);
      if (ev.golpe > 0) {
        this.hurt(crashDamage(ev.golpe));
        if (ev.agua) for (let i = 0; i < 8; i++) this.o.fx.particles.spawn({ tipo: "agua", pos: { x: v.pos.x, y: 0.2, z: v.pos.z }, vel: { x: (Math.random() - 0.5) * 14, y: 5 + Math.random() * 9, z: (Math.random() - 0.5) * 14 }, vida: 1.8, tam0: 0.6, tam1: 3 });
      }
      if (ev.toma) this.o.voces.touch();
      this.altura = v.pos.y - this.rig.suelo - Math.max(0, arena.suelo(v.pos.x, v.pos.z));
      if (!this.gearManual) v.trenAbajo = v.modo === "vertical" && this.altura < 45;
      this.jugador.calor = 0.7 + v.potencia * 0.7 + (v.turbo ? 1.5 : 0);
      this.warn();
    }
    this.trafico.alerta = this.defensas.rastreo > 0.6;
    this.trafico.step(dt);
    // Con la bodega abierta, la Manta deja de ser una gaviota.
    const firma = this.stats.firma * (1 + this.bay * (this.stats.arquitectura === "ala-volante" ? 5 : 0.4)) * (1 + v.tren * 0.25);
    this.defensas.step(dt, firma);
    this.combate.step(dt);
    this.mision?.step(dt);
  }

  private ready(): void {
    this.camara.vista = "exterior";
    this.camara.snap();
    this.o.engine.cut();
    this.radio("salida");
    if (!this.tutorial) this.o.hooks.aviso(`Mantén ${this.o.input.label("subir")} para despegar`, "info");
  }

  private warn(): void {
    if (this.vuelo.bateria < 20 && !this.warnedLow) {
      this.warnedLow = true;
      this.o.hooks.aviso("Batería baja: busca dónde posarte", "alerta");
    }
    if (this.vuelo.bateria > 30) this.warnedLow = false;
  }

  /** Coloca dron, efectos y cámara para este fotograma. */
  private place(alpha: number, dt: number): void {
    const { arena, fx, vista, input } = this.o;
    const v = this.vuelo;
    this.visual.pos.lerpVectors(this.before.pos, v.pos, alpha);
    this.visual.q.slerpQuaternions(this.before.q, v.q, alpha);
    const r = this.rig;
    r.root.position.copy(this.visual.pos);
    r.root.quaternion.copy(this.visual.q);
    r.root.visible = this.wreck < 0 && this.camara.vista !== "cabina";
    const spool = smoothstep(0.55, 1, this.encendido);
    const thrust = v.motores ? v.potencia * spool + 0.12 * spool : 0;
    r.setTransition(v.transicion);
    r.setGear(v.tren);
    r.setThrust(thrust + (v.turbo ? 0.25 : 0));
    r.setDamage(1 - v.casco / 100);
    this.bay += clamp((this.bayTimer > 0 ? 1 : this.bayGoal) - this.bay, -dt * 1.6, dt * 1.6);
    r.setBays(this.bay);
    r.update(dt);
    const t = smoothstep(0, 1, v.transicion);
    this.rig.motores.forEach((m, i) => this.plumes[i].setPower((m.vertical ? 1 - t : 1) * thrust * 0.85, v.turbo && !m.vertical ? 1 : 0));
    r.root.updateMatrixWorld(true);

    if (this.wreck < 0 && dt > 0) {
      this.downwash(dt);
      this.vapourTrails();
      if (v.casco < 55) fx.particles.plume(dt * 4, r.motores[0].nodo.getWorldPosition(new THREE.Vector3()), ((55 - v.casco) / 55) * 0.3, new THREE.Color(0.07, 0.065, 0.06), v.casco < 25 ? 0.7 : 0);
    }
    this.combate.draw(alpha, dt);
    this.hora = (this.hora + dt * CLOCK) % 24;
    vista.setHour(this.hora);
    this.camara.update(dt, {
      pos: this.visual.pos, q: this.visual.q, vel: v.vel, ritmo: v.vel.length() / this.stats.velMax, turbo: v.turbo, transicion: v.transicion, ojo: r.ojo.position,
      largo: r.caja.max.z - r.caja.min.z, mirada: input.mirada, suelo: arena.crudo,
    });
    vista.update(dt);
    arena.update(dt, this.visual.pos, fx.particles);
  }

  /** El chorro vertical levanta polvo o agua en corona. */
  private downwash(dt: number): void {
    const v = this.vuelo;
    if (this.altura > 16 || v.transicion > 0.6 || !v.motores || v.potencia < 0.2) return;
    const force = (1 - this.altura / 16) * v.potencia;
    if (Math.random() > dt * 60 * force) return;
    const g = this.o.arena.suelo(v.pos.x, v.pos.z);
    const a = Math.random() * Math.PI * 2;
    const c = Math.cos(a);
    const s = Math.sin(a);
    const wet = g < 0;
    this.o.fx.particles.spawn({
      tipo: wet ? "agua" : "polvo", pos: { x: v.pos.x + c * 2.4, y: Math.max(0, g) + 0.25, z: v.pos.z + s * 2.4 }, vel: { x: c * 15 * force, y: 0.8 + Math.random() * 1.6, z: s * 15 * force },
      vida: 1.2 + Math.random() * 1.6, tam0: 0.4, tam1: 2.2 + Math.random() * 2.4, opacidad: wet ? 0.35 : 0.26 * force,
    });
  }

  /** Hilos de vapor en las puntas de las alas al virar con fuerza. */
  private vapourTrails(): void {
    const pull = this.vuelo.transicion > 0.9 && this.vuelo.carga > 4.2 && this.vuelo.vel.length() > 60;
    if (pull && this.vapour.length === 0) this.vapour = [0, 1].map(() => this.o.fx.trails.start({ ancho: 0.06, vida: 1.5, opacidad: 0.4, apertura: 0.35, color: new THREE.Color(0.9, 0.92, 0.95) }));
    if (!pull) {
      this.vapour.forEach((x) => x.end());
      this.vapour = [];
      return;
    }
    const { max } = this.rig.caja;
    this.vapour.forEach((x, i) => x.push(this.rig.root.localToWorld(new THREE.Vector3((i ? 1 : -1) * max.x, 0.3, 0.8))));
  }

  private sound(dt: number): void {
    const { voces, musica, engine } = this.o;
    const v = this.vuelo;
    voces.listener(engine.camera);
    const speed = v.vel.length();
    const spool = smoothstep(0.55, 1, this.encendido);
    voces.engine(this.wreck < 0 && v.motores ? { potencia: v.potencia * spool, ritmo: speed / this.stats.velMax, transicion: v.transicion, turbo: v.turbo, masa: this.stats.masaKg, cabina: this.camara.vista === "cabina" } : null, dt);
    const threat = this.jugador.viva ? this.combate.threat(this.jugador) : null;
    voces.alarms({
      misil: threat ? threat.dist : null, rastreo: this.defensas.visto ? this.defensas.rastreo : 0, perdida: v.perdida && !v.posado, bateria: v.bateria < 12 && !v.posado,
      suelo: v.transicion > 0.8 && v.vel.y < -12 && this.altura < -v.vel.y * 2.6, fijacion: this.objetivo ? this.fijacion : 0,
    });
    const foes = this.combate.unidades.filter((u) => u.viva && u.bando === "enemigo" && !u.sitio && u.pos.distanceTo(v.pos) < 2200).length;
    musica.setTension(this.wreck >= 0 ? 0.1 : threat ? 1 : clamp(0.18 + this.defensas.rastreo * 0.45 + Math.min(0.5, foes * 0.17), 0, 1));
  }

  get lessonView(): TutorialView {
    return { vuelo: this.vuelo, combate: this.combate, input: this.o.input, altura: this.altura, fijacion: this.fijacion, bengalasUsadas: this.flaresUsed };
  }

  private teach(dt: number): void {
    if (!this.tutorial || this.encendido < 1 || this.wreck >= 0) return;
    if (this.tutorial.update(dt, this.lessonView)) {
      this.o.voces.good();
      if (this.tutorial.acabado) this.o.hooks.aviso("Ya sabes lo necesario. El resto se aprende volando.", "exito");
    }
  }

  pause(): void {
    this.pausado = true;
    this.o.voces.silence();
  }

  resume(): void {
    this.pausado = false;
  }

  /** Dejar el encargo a medias. El dron vuelve solo al hangar. */
  abandon(): void {
    this.finish(this.mision && this.mision.estado === "curso" ? "abandonado" : this.mision?.estado === "fracaso" ? "fracaso" : "exito");
  }

  private finish(resultado: FlightReport["resultado"]): void {
    if (this.ended) return;
    this.ended = true;
    const municion: Partial<Record<WeaponId, number>> = {};
    // Con el dron se pierde también lo que llevaba colgado.
    const lost = resultado === "derribado";
    for (const a of this.armas) municion[a] = (lost ? 0 : this.carga[a] ?? 0) - (this.initialLoad[a] ?? 0);
    this.o.voces.silence();
    this.o.hooks.fin({
      vuelo: {
        resultado, disparos: this.combate.disparos, impactos: this.combate.impactos, segundos: Math.round(this.segundos), metros: Math.round(this.vuelo.metros),
        objetivos: this.combate.objetivos, danoRecibido: Math.round(this.danoRecibido),
      },
      contrato: this.o.contrato, casco: Math.round(this.vuelo.casco), bateria: Math.round(this.vuelo.bateria), municion, bengalas: (lost ? 0 : this.bengalas) - this.initialFlares,
      hora: Math.round(this.hora * 100) / 100, tutorialHecho: this.tutorial?.acabado ?? false,
    });
  }

  dispose(): void {
    this.o.vista.weather.onThunder = null;
    this.o.voces.silence();
    this.vapour.forEach((x) => x.end());
    this.plumes.forEach((p) => p.dispose());
    this.combate.dispose();
    this.rig.dispose();
    this.o.arena.clearTemporary();
    this.o.fx.clear();
  }
}
