import * as THREE from "three";
import { WEAPONS, type WeaponModel } from "../../shared/catalog.ts";
import { clamp } from "../../shared/noise.ts";
import { createMissile, seekerPick, stepMissile, type HeatSource, type Missile } from "../../shared/sim/guidance.ts";
import { THEME } from "../../shared/theme.ts";
import type { SiteKind, WeaponId } from "../../shared/types.ts";
import type { Vec3 } from "../../shared/vec.ts";
import { linear } from "../engine/globals.ts";
import type { BlastSurface } from "../fx/explosions.ts";
import { JetPlume } from "../fx/heat.ts";
import type { FxKit } from "../fx/kit.ts";
import type { PoolLight } from "../fx/lights.ts";
import type { Trail } from "../fx/smoke.ts";
import { buildMissile, type MissileRig } from "../models/missiles.ts";
import type { SiteRig } from "../models/sites.ts";
import { buildEnemy, type EnemyKind, type EnemyRig } from "../models/vehicles.ts";
import type { Arena } from "./arena.ts";

export type Bando = "jugador" | "aliado" | "enemigo" | "neutral";
export type Sonido = "lanzamiento" | "explosion" | "bengala" | "canon" | "impacto";

export interface Unidad {
  id: string;
  nombre: string;
  tipo: EnemyKind | "dron" | "sitio";
  bando: Bando;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  q: THREE.Quaternion;
  antesPos: THREE.Vector3;
  antesQ: THREE.Quaternion;
  casco: number;
  cascoMax: number;
  radio: number;
  /** Brillo para los buscadores térmicos. */
  calor: number;
  /** Tiene un radar encendido. */
  emite: boolean;
  tierra: boolean;
  viva: boolean;
  rig: EnemyRig | null;
  sitio: SiteRig | null;
  chorros: JetPlume[];
}

export interface MisilVivo {
  m: Missile;
  modelo: WeaponId;
  bando: Bando;
  mio: boolean;
  objetivo: Unidad | null;
  /** Bengala que lo ha engañado. */
  senuelo: Bengala | null;
  rig: MissileRig;
  estela: Trail;
  chorro: JetPlume;
  luz: PoolLight;
  antes: THREE.Vector3;
  sinVer: number;
  mirar: number;
}

export interface Bengala extends HeatSource {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  edad: number;
  bando: Bando;
  luz: PoolLight;
}

interface Bala {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  vida: number;
  dano: number;
  bando: Bando;
}

export interface CombatHooks {
  sonido(s: Sonido, pos: Vec3, fuerza: number): void;
  /** Daño que recibe el piloto, en puntos de casco. */
  herido(dano: number): void;
  baja(u: Unidad, mia: boolean): void;
  temblor(v: number): void;
}

const SITE_HULL: Record<SiteKind, number> = { puerto: 420, pueblo: 420, fabrica: 380, antena: 130, radar: 125, base: 440, ruina: 300, desaladora: 340, bateria: 130, deposito: 170 };
const UNIT_HULL: Record<EnemyKind, number> = { caza: 80, enjambre: 14, mensajero: 130, patrullera: 190, cisterna: 320 };
const UNIT_HEAT: Record<EnemyKind, number> = { caza: 1.6, enjambre: 0.5, mensajero: 1.2, patrullera: 0.8, cisterna: 0.7 };

/** Versiones enemigas: más torpes que las del piloto, para que esquivar sea posible. */
export const ENEMY_WEAPONS = {
  tierraAire: { ...WEAPONS.arpon, nombre: "Misil de batería", giro: 1.05, velMax: 430, aceleracion: 170, alcance: 6000, dano: 44 },
  aireAire: { ...WEAPONS.avispa, nombre: "Misil de caza", giro: 1.75, velMax: 350, alcance: 2600, dano: 30 },
} satisfies Record<string, WeaponModel>;

const UP = new THREE.Vector3(0, 1, 0);
const M = new THREE.Matrix4();
const ZERO = new THREE.Vector3();

/** Orienta el morro (-Z) hacia `dir` y lo ladea `bank` radianes a la derecha. */
export function aimAlong(q: THREE.Quaternion, dir: THREE.Vector3, bank = 0): THREE.Quaternion {
  if (dir.lengthSq() < 1e-8) return q;
  M.lookAt(ZERO, dir, Math.abs(dir.y) > 0.995 * dir.length() ? new THREE.Vector3(0, 0, 1) : UP);
  q.setFromRotationMatrix(M);
  return bank ? q.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -bank)) : q;
}

export const sameSide = (a: Bando, b: Bando): boolean => a === b || (a !== "enemigo" && b !== "enemigo" && a !== "neutral" && b !== "neutral");

export class Combat {
  readonly unidades: Unidad[] = [];
  readonly misiles: MisilVivo[] = [];
  readonly bengalas: Bengala[] = [];
  disparos = 0;
  impactos = 0;
  objetivos = 0;
  private balas: Bala[] = [];
  private queue: { t: number; pos: THREE.Vector3; power: number; surface: BlastSurface; ground: number }[] = [];
  private sinking: { u: Unidad; t: number }[] = [];
  private serial = 0;
  private readonly root = new THREE.Group();
  private readonly fireColor = linear(THEME.paint.engineGlow);
  private readonly flareColor = linear("#ffd9b0");

  constructor(private readonly arena: Arena, private readonly fx: FxKit, readonly jugador: Unidad, private readonly hooks: CombatHooks) {
    arena.group.add(this.root);
    this.unidades.push(jugador);
  }

  addUnit(tipo: EnemyKind, bando: Bando, pos: THREE.Vector3, nombre: string): Unidad {
    const rig = buildEnemy(tipo);
    const boat = tipo === "patrullera" || tipo === "cisterna";
    const u: Unidad = {
      id: `u_${++this.serial}`, nombre, tipo, bando, pos: pos.clone(), vel: new THREE.Vector3(), q: new THREE.Quaternion(), antesPos: pos.clone(), antesQ: new THREE.Quaternion(),
      casco: UNIT_HULL[tipo], cascoMax: UNIT_HULL[tipo], radio: rig.radio, calor: UNIT_HEAT[tipo], emite: tipo === "patrullera", tierra: boat, viva: true, rig, sitio: null,
      chorros: boat || tipo === "enjambre" ? [] : rig.motores.map((m) => new JetPlume(m.nodo, m.radio, bando === "enemigo" ? "#ff6a3a" : THEME.paint.engineGlow)),
    };
    this.root.add(rig.root);
    rig.root.position.copy(pos);
    this.unidades.push(u);
    return u;
  }

  addSite(sitio: SiteRig, bando: Bando): Unidad {
    const hull = SITE_HULL[sitio.sitio.tipo];
    const u: Unidad = {
      id: sitio.sitio.id, nombre: sitio.sitio.nombre, tipo: "sitio", bando, pos: sitio.blanco.clone(), vel: new THREE.Vector3(), q: new THREE.Quaternion(), antesPos: sitio.blanco.clone(), antesQ: new THREE.Quaternion(),
      casco: hull, cascoMax: hull, radio: Math.min(24, sitio.sitio.radio * 0.4), calor: 0.8, emite: sitio.antena !== null, tierra: true, viva: !sitio.destruido, rig: null, sitio, chorros: [],
    };
    this.unidades.push(u);
    return u;
  }

  fire(arma: WeaponModel, modelo: WeaponId, pos: THREE.Vector3, dir: THREE.Vector3, speed: number, objetivo: Unidad | null, bando: Bando): MisilVivo {
    const mio = bando === "jugador";
    const rig = buildMissile(modelo);
    this.root.add(rig.root);
    const mv: MisilVivo = {
      m: createMissile(arma, pos, dir, speed), modelo, bando, mio, objetivo, senuelo: null, rig, antes: pos.clone(), sinVer: 0, mirar: 0,
      estela: this.fx.trails.start({ ancho: modelo === "cerilla" ? 0.28 : 0.42, vida: modelo === "cerilla" ? 3.5 : 9, calor: 1, opacidad: 0.8 }),
      chorro: new JetPlume(rig.motor, 0.11, "#ffb070"),
      luz: this.fx.lights.add({ pos: pos.clone(), color: this.fireColor, fuerza: 260, radio: 60 }),
    };
    mv.chorro.setPower(1, 0.8);
    // El soplido del motor al soltarse.
    for (let i = 0; i < 6; i++) {
      this.fx.particles.spawn({ tipo: "humo", pos, vel: { x: -dir.x * 14 + (Math.random() - 0.5) * 6, y: -dir.y * 14 + (Math.random() - 0.5) * 6, z: -dir.z * 14 + (Math.random() - 0.5) * 6 }, vida: 1.6, tam0: 0.3, tam1: 2.4, opacidad: 0.5, calor: 0.6, color: new THREE.Color(0.6, 0.59, 0.57) });
    }
    this.misiles.push(mv);
    if (mio) this.disparos++;
    this.hooks.sonido("lanzamiento", pos, mio ? 1 : 0.8);
    return mv;
  }

  shoot(from: THREE.Vector3, dir: THREE.Vector3, speed: number, dano: number, bando: Bando): void {
    const vel = dir.clone().multiplyScalar(speed);
    this.balas.push({ pos: from.clone(), vel, vida: 2.6, dano, bando });
    this.fx.particles.spawn({ tipo: "chispa", pos: from, vel, vida: 2.6, tam0: 0.11, tam1: 0.08, calor: 1.1, arrastre: 0.01, gravedad: 0, viento: 0 });
    this.fx.lights.flash(from, this.fireColor, 90, 26, 0.06);
  }

  /** Salva de señuelos: calor para los buscadores térmicos y virutas para los de radar. */
  flares(u: Unidad): void {
    for (const side of [-1, 1]) {
      const out = new THREE.Vector3(side * 13, -7, 9).applyQuaternion(u.q).add(u.vel.clone().multiplyScalar(0.82));
      this.bengalas.push({ pos: u.pos.clone(), vel: out, edad: 0, calor: 14, bando: u.bando, luz: this.fx.lights.add({ pos: u.pos.clone(), color: this.flareColor, fuerza: 520, radio: 85 }) });
    }
    for (const mv of this.misiles) {
      if (mv.objetivo !== u || mv.m.arma.guia !== "radar" || mv.senuelo) continue;
      const d = u.pos.distanceTo(mv.m.pos as THREE.Vector3);
      if (d < 1700 && Math.random() < 0.42) mv.senuelo = this.bengalas[this.bengalas.length - 1];
    }
    this.hooks.sonido("bengala", u.pos, 1);
  }

  /** Misil enemigo más cercano que persigue a una unidad. */
  threat(u: Unidad): { misil: MisilVivo; dist: number } | null {
    let best: { misil: MisilVivo; dist: number } | null = null;
    for (const mv of this.misiles) {
      if (mv.objetivo !== u || mv.m.ciego || mv.senuelo) continue;
      const dist = u.pos.distanceTo(mv.m.pos as THREE.Vector3);
      if (!best || dist < best.dist) best = { misil: mv, dist };
    }
    return best;
  }

  step(dt: number): void {
    for (const u of this.unidades) {
      if (u === this.jugador) continue;
      u.antesPos.copy(u.pos);
      u.antesQ.copy(u.q);
    }
    for (const b of this.bengalas) {
      b.edad += dt;
      b.vel.multiplyScalar(Math.exp(-dt * 0.9));
      b.vel.y -= 5 * dt;
      b.pos.addScaledVector(b.vel, dt);
      b.calor = 14 * clamp(1.15 - b.edad / 3.6, 0, 1);
      b.luz.pos.copy(b.pos);
      b.luz.fuerza = 520 * clamp(1.1 - b.edad / 3.6, 0, 1);
    }
    for (let i = this.bengalas.length - 1; i >= 0; i--) {
      if (this.bengalas[i].edad < 4) continue;
      this.fx.lights.remove(this.bengalas[i].luz);
      this.bengalas.splice(i, 1);
    }
    for (let i = this.misiles.length - 1; i >= 0; i--) this.stepOne(this.misiles[i], dt);
    this.stepBullets(dt);
    this.queue = this.queue.filter((q) => {
      q.t -= dt;
      if (q.t > 0) return true;
      this.blast(q.pos, q.power, q.surface, q.ground);
      return false;
    });
    this.sinking = this.sinking.filter((s) => {
      s.t += dt;
      s.u.pos.y = -0.02 * s.t ** 2.6;
      s.u.q.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(dt * 0.035, 0, dt * 0.05)));
      if (s.t < 13) return true;
      this.retire(s.u);
      return false;
    });
  }

  private stepOne(mv: MisilVivo, dt: number): void {
    const { m } = mv;
    mv.antes.copy(m.pos as THREE.Vector3);
    let target: { pos: Vec3; vel: Vec3 } | null = mv.objetivo?.viva ? mv.objetivo : null;
    if (m.arma.guia === "calor") {
      const seen: HeatSource[] = this.bengalas.filter((b) => b.bando !== mv.bando && b.calor > 0.1);
      if (mv.objetivo?.viva) seen.push(mv.objetivo);
      const pick = seekerPick(m, seen);
      mv.senuelo = pick && pick !== mv.objetivo ? (pick as Bengala) : null;
      target = pick;
    } else if (mv.senuelo) target = mv.senuelo.edad < 3.8 ? mv.senuelo : null;
    if (mv.senuelo && m.arma.guia === "radar" && target === null) m.ciego = true;
    // Los guiados por radar necesitan ver: una montaña de por medio los deja ciegos.
    mv.mirar -= dt;
    if (mv.objetivo && m.arma.guia === "radar" && mv.mirar <= 0) {
      mv.mirar = 0.2;
      mv.sinVer = this.arena.despejado(m.pos, mv.objetivo.pos) ? 0 : mv.sinVer + 0.2;
      if (mv.sinVer > 1) m.ciego = true;
    }
    stepMissile(m, target, dt);
    const p = m.pos as THREE.Vector3;
    const pos = new THREE.Vector3(p.x, p.y, p.z);
    if (m.estado === "vuelo" && m.edad > 0.4) {
      const wall = this.arena.obstaculo(pos, 0.4);
      if (wall) return this.detonate(mv, pos, wall.sitio);
      if (pos.y < 0 || this.arena.solido(pos.x, pos.y, pos.z)) return this.detonate(mv, pos, null);
    }
    if (m.estado === "impacto") this.detonate(mv, pos, mv.senuelo ? null : mv.objetivo?.sitio ?? null);
    else if (m.estado === "agotado") {
      this.blast(pos, 0.3, "aire", pos.y);
      this.drop(mv);
    }
  }

  private drop(mv: MisilVivo): void {
    this.misiles.splice(this.misiles.indexOf(mv), 1);
    mv.estela.end();
    mv.chorro.dispose();
    this.fx.lights.remove(mv.luz);
    mv.rig.root.removeFromParent();
  }

  private detonate(mv: MisilVivo, pos: THREE.Vector3, wall: SiteRig | null): void {
    const { arma } = mv.m;
    this.drop(mv);
    this.blast(pos, clamp(arma.dano / 75, 0.45, 2.6), this.surfaceAt(pos), this.arena.suelo(pos.x, pos.z));
    let hit = false;
    for (const u of [...this.unidades]) {
      if (!u.viva || sameSide(u.bando, mv.bando) || (u.bando === "neutral" && !mv.mio)) continue;
      const d = u.sitio ? (wall === u.sitio ? 0 : Math.max(0, u.pos.distanceTo(pos) - u.radio)) : Math.max(0, u.pos.distanceTo(pos) - u.radio * 0.6);
      if (d > arma.radio) continue;
      hit = true;
      this.hurt(u, arma.dano * (1 - (0.75 * d) / arma.radio), mv.mio);
    }
    if (hit && mv.mio) this.impactos++;
  }

  private stepBullets(dt: number): void {
    this.balas = this.balas.filter((b) => {
      b.vida -= dt;
      b.pos.addScaledVector(b.vel, dt);
      if (b.vida <= 0 || b.pos.y < 0 || this.arena.crudo(b.pos.x, b.pos.z) > b.pos.y) return false;
      for (const u of this.unidades) {
        if (!u.viva || sameSide(u.bando, b.bando) || u.bando === "neutral" || u.pos.distanceToSquared(b.pos) > (u.radio + 1.5) ** 2) continue;
        for (let i = 0; i < 5; i++) this.fx.particles.spawn({ tipo: "chispa", pos: b.pos, vel: { x: (Math.random() - 0.5) * 24, y: Math.random() * 14, z: (Math.random() - 0.5) * 24 }, vida: 0.5, tam0: 0.04, tam1: 0.01, calor: 1 });
        this.hooks.sonido("impacto", b.pos, 0.6);
        this.hurt(u, b.dano, false);
        return false;
      }
      return true;
    });
  }

  private surfaceAt(p: THREE.Vector3): BlastSurface {
    const g = this.arena.crudo(p.x, p.z);
    if (g < 0) return p.y < 5 ? "mar" : "aire";
    return p.y - g < 9 ? "tierra" : "aire";
  }

  blast(pos: THREE.Vector3, power: number, surface: BlastSurface, ground: number): void {
    this.fx.explosions.spawn(pos, power, surface, ground);
    this.hooks.sonido("explosion", pos, power);
    this.hooks.temblor(clamp((power * 90) / Math.max(30, this.jugador.pos.distanceTo(pos)), 0, 0.8));
  }

  hurt(u: Unidad, amount: number, mio: boolean): void {
    if (!u.viva) return;
    if (u === this.jugador) {
      this.hooks.herido(amount);
      return;
    }
    u.casco -= amount;
    u.rig?.setDamage(clamp(1 - u.casco / u.cascoMax, 0, 1));
    if (u.casco <= 0) this.kill(u, mio);
  }

  kill(u: Unidad, mio: boolean): void {
    if (!u.viva) return;
    u.viva = false;
    u.emite = false;
    if (mio && u.bando !== "aliado") this.objetivos++;
    const ground = this.arena.suelo(u.pos.x, u.pos.z);
    if (u.sitio) {
      const s = u.sitio;
      this.blast(u.pos, 3.2, "tierra", s.sitio.y);
      // La instalación se va por partes.
      const n = 4 + Math.round(s.sitio.radio / 25);
      for (let i = 0; i < n; i++) {
        const c = s.colisiones[i % Math.max(1, s.colisiones.length)];
        const p = c ? s.root.localToWorld(new THREE.Vector3(c.x, Math.min(c.y, 9), c.z)) : u.pos.clone();
        this.queue.push({ t: 0.25 + i * 0.34 + Math.random() * 0.2, pos: p, power: 0.9 + Math.random() * 1.5, surface: "tierra", ground: s.sitio.y });
      }
      s.setDestroyed(true);
      this.arena.burn(s);
    } else if (u.tierra) {
      this.blast(u.pos.clone().setY(3), 2.4, "metal", 0);
      this.queue.push({ t: 0.7, pos: u.pos.clone().setY(2.5), power: 1.6, surface: "mar", ground: 0 });
      this.sinking.push({ u, t: 0 });
    } else {
      this.blast(u.pos, u.tipo === "enjambre" ? 0.4 : 1.7, "aire", ground);
      this.retire(u);
    }
    this.hooks.baja(u, mio);
  }

  /** Saca una unidad de escena sin explosión. */
  retire(u: Unidad): void {
    u.viva = false;
    u.chorros.forEach((c) => c.dispose());
    u.chorros = [];
    u.rig?.dispose();
    u.rig = null;
    const i = this.unidades.indexOf(u);
    if (i >= 0) this.unidades.splice(i, 1);
  }

  /** Coloca todo lo visible entre dos pasos de simulación. */
  draw(alpha: number, dt: number): void {
    for (const u of this.unidades) {
      if (!u.rig) continue;
      u.rig.root.position.lerpVectors(u.antesPos, u.pos, alpha);
      u.rig.root.quaternion.slerpQuaternions(u.antesQ, u.q, alpha);
      u.rig.update(dt);
      const hurt = 1 - u.casco / u.cascoMax;
      if (hurt > 0.45 && u.tipo !== "enjambre") this.fx.particles.plume(dt * 3, u.rig.root.position, hurt * 0.35, new THREE.Color(0.08, 0.075, 0.07), 0.4);
      if (u.tierra && u.vel.lengthSq() > 9) this.wake(u, dt);
    }
    for (const mv of this.misiles) {
      const r = mv.rig.root;
      r.position.lerpVectors(mv.antes, mv.m.pos as THREE.Vector3, alpha);
      aimAlong(r.quaternion, new THREE.Vector3(mv.m.vel.x, mv.m.vel.y, mv.m.vel.z));
      const burning = mv.m.edad < mv.m.arma.motor;
      mv.chorro.setPower(burning ? 1 : 0, 0.8);
      mv.luz.fuerza = burning ? 220 + Math.random() * 90 : 0;
      mv.luz.pos.copy(r.position);
      if (burning) mv.estela.push(new THREE.Vector3(0, 0, mv.rig.largo * 0.6).applyQuaternion(r.quaternion).add(r.position));
      else mv.estela.end();
    }
    for (const b of this.bengalas) {
      if (Math.random() > dt * 70) continue;
      this.fx.particles.spawn({ tipo: "humo", pos: b.pos, vel: { x: 0, y: 0.5, z: 0 }, vida: 2.4, tam0: 0.25, tam1: 1.7, opacidad: 0.5, calor: 1.1, color: new THREE.Color(0.75, 0.74, 0.72) });
      this.fx.particles.spawn({ tipo: "brasa", pos: b.pos, vel: { x: (Math.random() - 0.5) * 9, y: (Math.random() - 0.5) * 9, z: (Math.random() - 0.5) * 9 }, vida: 0.7, tam0: 0.3, tam1: 0.05, calor: 1.2 });
    }
  }

  private wake(u: Unidad, dt: number): void {
    if (Math.random() > dt * 24) return;
    const back = new THREE.Vector3((Math.random() - 0.5) * u.radio * 0.35, 0, (Math.random() < 0.5 ? -0.9 : 1) * u.radio).applyQuaternion(u.q).add(u.pos).setY(0.2);
    this.fx.particles.spawn({ tipo: "agua", pos: back, vel: { x: (Math.random() - 0.5) * 4, y: 1 + Math.random() * 2.5, z: (Math.random() - 0.5) * 4 }, vida: 1.6, tam0: 0.5, tam1: 2.6, opacidad: 0.45 });
  }

  dispose(): void {
    for (const mv of [...this.misiles]) this.drop(mv);
    for (const b of this.bengalas) this.fx.lights.remove(b.luz);
    for (const u of [...this.unidades]) if (u.rig) this.retire(u);
    this.root.removeFromParent();
  }
}
