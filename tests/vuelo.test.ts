import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { crashDamage, NEUTRAL, newFlight, stepFlight, type FlightEnv, type FlightState, type Mandos } from "../src/client/game/flight.ts";
import { createSwarm, stepSwarm, type SwarmAgent } from "../src/client/game/swarm.ts";
import { DRONES } from "../src/shared/catalog.ts";
import { Rng } from "../src/shared/rng.ts";
import { v3, vDist } from "../src/shared/vec.ts";

const DT = 1 / 120;
const FOOT = 1.25;
const stats = DRONES.vencejo;
const plain: FlightEnv = { suelo: () => 0, solido: (_x, y) => y < 0, normal: () => ({ x: 0, y: 1, z: 0 }), obstaculo: () => null, viento: new THREE.Vector3() };

function fly(s: FlightState, c: Partial<Mandos>, seconds: number, each: () => void = () => {}): { toma: boolean; golpe: number } {
  const out = { toma: false, golpe: 0 };
  for (let i = 0; i < seconds / DT; i++) {
    const ev = stepFlight(s, { ...NEUTRAL, ...c }, stats, FOOT, plain, DT);
    out.toma ||= ev.toma;
    out.golpe = Math.max(out.golpe, ev.golpe);
    each();
  }
  return out;
}

function airborne(y: number): FlightState {
  const s = newFlight(new THREE.Vector3(0, y, 0), 0);
  s.motores = true;
  s.posado = false;
  return s;
}

describe("vuelo", () => {
  it("no se mueve del suelo con los motores apagados y sube con ellos en marcha", () => {
    const s = newFlight(new THREE.Vector3(0, FOOT, 0), 0);
    fly(s, { vertical: 1 }, 2);
    expect(s.pos.y).toBe(FOOT);
    s.motores = true;
    fly(s, { vertical: 1 }, 5);
    expect(s.posado).toBe(false);
    expect(s.pos.y).toBeGreaterThan(25);
  });

  it("pasa a avión sin desplomarse aunque nadie toque los mandos", () => {
    const s = airborne(30);
    s.modo = "avion";
    let lowest = s.pos.y;
    fly(s, {}, 8, () => (lowest = Math.min(lowest, s.pos.y)));
    expect(s.transicion).toBe(1);
    expect(s.vel.length()).toBeGreaterThan(stats.velPerdida);
    expect(lowest).toBeGreaterThan(22);
  });

  it("se acerca a su velocidad máxima y no la supera sin poscombustión", () => {
    const s = airborne(900);
    s.modo = "avion";
    s.trenAbajo = false;
    fly(s, { avance: 1 }, 60);
    expect(s.vel.length()).toBeGreaterThan(stats.velMax * 0.85);
    expect(s.vel.length()).toBeLessThan(stats.velMax * 1.05);
  });

  it("se posa sin daños al bajar despacio", () => {
    const s = airborne(10);
    const r = fly(s, { vertical: -0.4 }, 8);
    expect(r.toma).toBe(true);
    expect(s.posado).toBe(true);
    expect(crashDamage(r.golpe)).toBe(0);
  });

  it("cae cuando se queda sin batería", () => {
    const s = airborne(300);
    s.bateria = 0;
    fly(s, { vertical: 1 }, 3);
    expect(s.vel.y).toBeLessThan(-10);
  });

  it("un choque rápido destruye el dron y una toma suave no", () => {
    expect(crashDamage(3)).toBe(0);
    expect(crashDamage(60)).toBeGreaterThan(stats.casco);
  });
});

describe("enjambre", () => {
  const target = { pos: v3(0, 100, 0), vel: v3() };
  const env = { suelo: () => 0, amenazas: [] };
  const setup = (x: number): ReturnType<typeof createSwarm> => createSwarm(v3(x, 160, 0), 9, new Rng(7));

  it("rodea antes de atacar, llega hasta el blanco y no toca el suelo", () => {
    const { brain, agents } = setup(1500);
    const phases: string[] = [];
    let closest = Infinity;
    let lowest = Infinity;
    for (let i = 0; i < 70 * 30; i++) {
      stepSwarm(brain, agents, target, env, 1 / 30);
      if (phases[phases.length - 1] !== brain.fase) phases.push(brain.fase);
      for (const a of agents) {
        closest = Math.min(closest, vDist(a.pos, target.pos));
        lowest = Math.min(lowest, a.pos.y);
      }
    }
    expect(phases.indexOf("cerco")).toBeGreaterThanOrEqual(0);
    expect(phases.indexOf("asalto")).toBeGreaterThan(phases.indexOf("cerco"));
    expect(closest).toBeLessThan(15);
    expect(lowest).toBeGreaterThanOrEqual(3);
  });

  it("huye cuando pierde a la mayoría", () => {
    const { brain, agents } = setup(500);
    agents.slice(2).forEach((a: SwarmAgent) => (a.vivo = false));
    stepSwarm(brain, agents, target, env, 1 / 30);
    expect(brain.fase).toBe("retirada");
  });

  it("se aparta de un misil que pasa cerca", () => {
    const { brain, agents } = setup(1500);
    const m = { pos: v3(agents[0].pos.x + 80, agents[0].pos.y, agents[0].pos.z), vel: v3(-300, 0, 0) };
    stepSwarm(brain, agents, target, { ...env, amenazas: [m] }, 1 / 30);
    expect(agents[0].rol).toBe("esquiva");
  });
});
