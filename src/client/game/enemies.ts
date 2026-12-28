import * as THREE from "three";
import { islandAt } from "../../shared/gen/world.ts";
import { clamp } from "../../shared/noise.ts";
import type { Rng } from "../../shared/rng.ts";
import { interceptPoint } from "../../shared/sim/guidance.ts";
import { vTurn } from "../../shared/vec.ts";
import type { Arena } from "./arena.ts";
import { aimAlong, ENEMY_WEAPONS, type Combat, type Unidad } from "./combat.ts";
import { createSwarm, stepSwarm, type SwarmAgent, type SwarmBrain } from "./swarm.ts";

interface Fighter {
  u: Unidad;
  centro: THREE.Vector3;
  presa: Unidad | null;
  recarga: number;
  senuelos: number;
  /** Rompe el contacto durante estos segundos. */
  romper: number;
  fase: number;
  ladeo: number;
}

interface Boat {
  u: Unidad;
  ruta: THREE.Vector3[];
  velocidad: number;
  presa: Unidad | null;
  recarga: number;
  rafaga: number;
  llegado: boolean;
}

interface Courier {
  u: Unidad;
  destino: THREE.Vector3;
  escapado: boolean;
}

interface Swarm {
  brain: SwarmBrain;
  agents: SwarmAgent[];
  units: Unidad[];
  presa: Unidad;
}

const flat = (v: THREE.Vector3): THREE.Vector3 => v.clone().setY(0);

/** Ruta despejada de costa a mar abierto cerca de un punto de tierra. */
export function seaRoute(arena: Arena, x: number, z: number, long = 2600): { desde: THREE.Vector3; hasta: THREE.Vector3 } {
  const isle = islandAt(arena.world, x, z);
  const base = isle ? Math.atan2(z - isle.cz, x - isle.cx) : 0;
  for (const length of [long, long * 0.55, long * 0.3]) {
    for (let k = 0; k < 24; k++) {
      const a = base + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 0.26;
      const at = (d: number): THREE.Vector3 => new THREE.Vector3(x + Math.cos(a) * d, 0, z + Math.sin(a) * d);
      let shore = -1;
      for (let d = 0; d < 5200 && shore < 0; d += 25) {
        const p = at(d);
        if (arena.crudo(p.x, p.z) < -7) shore = d + 25;
      }
      if (shore < 0) continue;
      let clear = true;
      for (let d = shore; d < shore + length && clear; d += 50) {
        const p = at(d);
        clear = arena.crudo(p.x, p.z) < -4;
      }
      if (clear) return { desde: at(shore + length), hasta: at(shore) };
    }
  }
  const out = new THREE.Vector3(Math.cos(base), 0, Math.sin(base));
  return { desde: out.clone().multiplyScalar(6500).add(new THREE.Vector3(x, 0, z)), hasta: out.multiplyScalar(5200).add(new THREE.Vector3(x, 0, z)) };
}

/** Cabezas de todo lo que se mueve sin el piloto. */
export class Traffic {
  /** Los enemigos saben dónde está el piloto. Lo decide la red de radares. */
  alerta = false;
  private fighters: Fighter[] = [];
  private boats: Boat[] = [];
  private couriers: Courier[] = [];
  private swarms: Swarm[] = [];
  private flip = 0;

  constructor(private readonly arena: Arena, private readonly combate: Combat, private readonly rng: Rng) {}

  spawnFighter(pos: THREE.Vector3, centro: THREE.Vector3, presa: Unidad | null = null): Unidad {
    const u = this.combate.addUnit("caza", "enemigo", pos, "Caza de patrulla");
    u.vel.copy(centro).sub(pos).setY(0).setLength(95);
    this.fighters.push({ u, centro: centro.clone(), presa, recarga: this.rng.range(3, 7), senuelos: 2, romper: 0, fase: this.rng.range(0, 6.28), ladeo: 0 });
    return u;
  }

  spawnSwarm(pos: THREE.Vector3, n: number, presa: Unidad): Unidad[] {
    const { brain, agents } = createSwarm(pos, n, this.rng);
    const units = agents.map((a) => this.combate.addUnit("enjambre", "enemigo", new THREE.Vector3(a.pos.x, a.pos.y, a.pos.z), "Enjambre"));
    this.swarms.push({ brain, agents, units, presa });
    return units;
  }

  spawnConvoy(desde: THREE.Vector3, hasta: THREE.Vector3, n: number): Unidad[] {
    const dir = hasta.clone().sub(desde).normalize();
    return Array.from({ length: n }, (_, i) => {
      const at = desde.clone().addScaledVector(dir, -i * 85);
      const u = this.combate.addUnit("cisterna", "aliado", at, `Cisterna ${i + 1}`);
      aimAlong(u.q, dir);
      this.boats.push({ u, ruta: [hasta.clone().addScaledVector(dir, -i * 85)], velocidad: 12, presa: null, recarga: 0, rafaga: 0, llegado: false });
      return u;
    });
  }

  spawnPatrol(pos: THREE.Vector3, presa: Unidad | null): Unidad {
    const u = this.combate.addUnit("patrullera", "enemigo", pos.clone().setY(0), "Patrullera");
    this.boats.push({ u, ruta: [], velocidad: 19, presa, recarga: 2, rafaga: 0, llegado: false });
    return u;
  }

  spawnCourier(desde: THREE.Vector3, destino: THREE.Vector3): Unidad {
    const u = this.combate.addUnit("mensajero", "enemigo", desde, "Mensajero");
    u.vel.copy(destino).sub(desde).setLength(60);
    this.couriers.push({ u, destino: destino.clone(), escapado: false });
    return u;
  }

  arrived(u: Unidad): boolean {
    return this.boats.find((b) => b.u === u)?.llegado ?? false;
  }

  escaped(u: Unidad): boolean {
    return this.couriers.find((c) => c.u === u)?.escapado ?? false;
  }

  step(dt: number): void {
    this.fighters = this.fighters.filter((f) => f.u.viva);
    this.boats = this.boats.filter((b) => b.u.viva);
    this.couriers = this.couriers.filter((c) => c.u.viva || c.escapado);
    this.fighters.forEach((f) => this.fly(f, dt));
    this.boats.forEach((b) => this.sail(b, dt));
    for (const c of this.couriers) {
      if (!c.u.viva) continue;
      const to = c.destino.clone().sub(c.u.pos);
      this.steer(c.u, to, 92, 0.4, dt);
      if (flat(to).length() < 260) {
        c.escapado = true;
        this.combate.retire(c.u);
      }
    }
    this.swarms = this.swarms.filter((s) => this.swarm(s, dt));
  }

  /** Gira hacia una dirección sin estrellarse contra el terreno. Devuelve cuánto se ladea. */
  private steer(u: Unidad, dir: THREE.Vector3, speed: number, turn: number, dt: number): number {
    const want = dir.clone().normalize();
    for (const ahead of [0.8, 2.2, 4]) {
      const g = Math.max(0, this.arena.crudo(u.pos.x + u.vel.x * ahead, u.pos.z + u.vel.z * ahead));
      const gap = u.pos.y + u.vel.y * ahead - g;
      if (gap < 70) want.y = Math.max(want.y, clamp((70 - gap) / 60, 0.1, 1.6));
    }
    const now = Math.max(20, u.vel.length());
    const heading = u.vel.clone().divideScalar(now);
    const next = vTurn(heading, want, turn * dt);
    const s = now + clamp(speed - now, -16 * dt, 20 * dt);
    // Lado al que gira, medido en el plano del suelo.
    const side = heading.x * next.z - heading.z * next.x;
    u.vel.set(next.x * s, next.y * s, next.z * s);
    u.pos.addScaledVector(u.vel, dt);
    const bank = clamp((side / Math.max(1e-6, dt)) * 1.15, -1.25, 1.25);
    aimAlong(u.q, u.vel, bank);
    return bank;
  }

  private fly(f: Fighter, dt: number): void {
    const { u } = f;
    const me = this.combate.jugador;
    f.recarga -= dt;
    f.romper -= dt;
    f.fase += dt * 0.22;
    const near = u.pos.distanceTo(me.pos) < 1700 && this.arena.despejado(u.pos, me.pos);
    const prey = me.viva && (this.alerta || near) ? me : f.presa?.viva ? f.presa : null;
    const danger = this.combate.threat(u);
    let dir: THREE.Vector3;
    let speed = 118;
    let turn = 0.85;
    if (danger && danger.dist < 1300) {
      // Pone el misil de costado y suelta señuelos en el último momento.
      const to = new THREE.Vector3(danger.misil.m.pos.x, danger.misil.m.pos.y, danger.misil.m.pos.z).sub(u.pos);
      dir = new THREE.Vector3(-to.z, danger.dist < 500 ? 60 : -40, to.x);
      if (dir.dot(u.vel) < 0) dir.set(-dir.x, dir.y, -dir.z);
      speed = 150;
      turn = 1.2;
      if (danger.dist < 520 && f.senuelos > 0) {
        f.senuelos--;
        this.combate.flares(u);
      }
    } else if (prey && f.romper <= 0) {
      const lead = interceptPoint(u.pos, 260, prey.pos, prey.vel);
      dir = new THREE.Vector3(lead.x, lead.y + (prey.tierra ? 60 : 0), lead.z).sub(u.pos);
      const dist = u.pos.distanceTo(prey.pos);
      speed = clamp(prey.vel.length() + 25, 100, 152);
      turn = 1;
      const nose = u.vel.clone().normalize().dot(prey.pos.clone().sub(u.pos).normalize());
      if (nose > 0.94 && dist > 420 && dist < 2300 && f.recarga <= 0 && this.arena.despejado(u.pos, prey.pos)) {
        f.recarga = this.rng.range(7.5, 12);
        const from = u.rig ? u.rig.boca.getWorldPosition(new THREE.Vector3()) : u.pos;
        this.combate.fire(ENEMY_WEAPONS.aireAire, "avispa", from, u.vel.clone().normalize(), u.vel.length() + 20, prey, "enemigo");
        f.romper = 1.6;
      }
      if (dist < 340) f.romper = 4.5;
    } else if (f.romper > 0) dir = u.vel.clone().setY(18).applyAxisAngle(new THREE.Vector3(0, 1, 0), Math.sin(f.fase * 9) > 0 ? 0.7 : -0.7);
    else {
      const p = f.centro.clone().add(new THREE.Vector3(Math.cos(f.fase) * 850, 0, Math.sin(f.fase) * 850));
      p.y = Math.max(0, this.arena.crudo(p.x, p.z)) + 260;
      dir = p.sub(u.pos);
      speed = 100;
    }
    f.ladeo = this.steer(u, dir, speed, turn, dt);
    u.chorros.forEach((c) => c.setPower(0.55 + (speed - 100) / 110, speed > 140 ? 0.7 : 0));
    u.calor = 1 + speed / 130;
  }

  private sail(b: Boat, dt: number): void {
    const { u } = b;
    let goal = b.ruta[0] ?? null;
    const me = this.combate.jugador;
    const prey = b.presa?.viva ? b.presa : u.bando === "enemigo" && me.viva && this.alerta ? me : null;
    if (prey && b.ruta.length === 0) {
      const away = flat(u.pos.clone().sub(prey.pos));
      goal = flat(prey.pos).addScaledVector(away.normalize(), prey.tierra ? 260 : 600);
    }
    let speed = 0;
    const heading = new THREE.Vector3(0, 0, -1).applyQuaternion(u.q).setY(0).normalize();
    if (goal) {
      const to = flat(goal).sub(flat(u.pos));
      if (to.length() < 25) {
        if (b.ruta.length) b.llegado = true;
      } else {
        to.normalize();
        // Si delante hay bajío, vira hacia el lado con más agua.
        const probe = (a: number): number => {
          const d = heading.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), a);
          return this.arena.crudo(u.pos.x + d.x * 130, u.pos.z + d.z * 130);
        };
        if (probe(0) > -4) to.copy(heading).applyAxisAngle(new THREE.Vector3(0, 1, 0), probe(0.8) < probe(-0.8) ? 0.8 : -0.8);
        const next = vTurn(heading, to, (u.tipo === "cisterna" ? 0.09 : 0.35) * dt);
        heading.set(next.x, 0, next.z).normalize();
        speed = b.velocidad;
      }
    }
    const now = u.vel.length() + clamp(speed - u.vel.length(), -3 * dt, 3 * dt);
    u.vel.copy(heading).multiplyScalar(now);
    const step = u.pos.clone().addScaledVector(u.vel, dt);
    if (this.arena.crudo(step.x, step.z) < -2) u.pos.copy(step);
    this.flip += dt;
    u.pos.y = Math.sin(this.flip * 0.4 + u.radio) * 0.22;
    aimAlong(u.q, heading.clone().setY(0.012 * now * (u.tipo === "patrullera" ? 0.25 : 0.03)), Math.sin(this.flip * 0.33) * 0.03);
    if (u.tipo === "patrullera") this.gun(b, prey, dt);
  }

  private gun(b: Boat, prey: Unidad | null, dt: number): void {
    const { u } = b;
    b.recarga -= dt;
    if (!prey || !u.rig) return;
    const from = u.rig.boca.getWorldPosition(new THREE.Vector3());
    const dist = from.distanceTo(prey.pos);
    if (dist > 1500 || !this.arena.despejado(from.clone().setY(9), prey.pos)) return;
    const lead = interceptPoint(from, 520, prey.pos, prey.vel);
    const dir = new THREE.Vector3(lead.x, lead.y, lead.z).sub(from).normalize();
    const local = dir.clone().applyQuaternion(u.q.clone().invert());
    u.rig.apuntar(Math.atan2(-local.x, -local.z), Math.asin(clamp(local.y, -1, 1)));
    if (b.recarga > 0) return;
    b.rafaga++;
    b.recarga = b.rafaga % 9 === 0 ? this.rng.range(1.6, 3) : 0.12;
    const spread = 0.016;
    dir.add(new THREE.Vector3(this.rng.range(-spread, spread), this.rng.range(-spread, spread), this.rng.range(-spread, spread))).normalize();
    this.combate.shoot(from, dir, 520, prey.tierra ? 5 : 6, "enemigo");
    if (b.rafaga % 3 === 0) this.combateSound(from);
  }

  private combateSound(pos: THREE.Vector3): void {
    this.onGun?.(pos);
  }

  /** Aviso de ráfaga, para el sonido. */
  onGun: ((pos: THREE.Vector3) => void) | null = null;

  private swarm(s: Swarm, dt: number): boolean {
    s.units.forEach((u, i) => (s.agents[i].vivo = u.viva));
    if (!s.agents.some((a) => a.vivo)) return false;
    const me = this.combate.jugador;
    // Cambia de presa si el piloto se mete en medio.
    const prey = !s.presa.viva || (me.viva && s.presa !== me && s.units.some((u) => u.viva && u.pos.distanceTo(me.pos) < 420)) ? me : s.presa;
    const threats = this.combate.misiles.filter((m) => m.bando !== "enemigo").map((m) => m.m);
    stepSwarm(s.brain, s.agents, prey, { suelo: this.arena.crudo, amenazas: threats }, dt);
    s.units.forEach((u, i) => {
      const a = s.agents[i];
      if (!u.viva) return;
      const turn = new THREE.Vector3(a.vel.x, a.vel.y, a.vel.z).sub(u.vel).divideScalar(dt);
      u.pos.set(a.pos.x, a.pos.y, a.pos.z);
      u.vel.set(a.vel.x, a.vel.y, a.vel.z);
      // Un cuadricóptero se inclina hacia donde acelera.
      const up = new THREE.Vector3(turn.x, 26, turn.z).normalize();
      const nose = flat(prey.pos.clone().sub(u.pos));
      aimAlong(u.q, nose);
      u.q.premultiply(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), up));
      if (prey.viva && a.rol === "ataque" && u.pos.distanceTo(prey.pos) < Math.max(5, prey.radio + 1.5)) {
        this.combate.kill(u, false);
        this.combate.hurt(prey, 17, false);
      }
      if (s.brain.fase === "retirada" && u.viva && u.pos.distanceTo(me.pos) > 4200) this.combate.retire(u);
    });
    return true;
  }
}
