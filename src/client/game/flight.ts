import * as THREE from "three";
import type { DroneModel } from "../../shared/catalog.ts";
import { clamp, smoothstep } from "../../shared/noise.ts";

export const GRAVITY = 9.81;

/** Todo entre -1 y 1. Positivo: morro arriba, derecha, adelante y arriba. */
export interface Mandos {
  cabeceo: number;
  alabeo: number;
  guinada: number;
  avance: number;
  lateral: number;
  vertical: number;
  turbo: boolean;
}

export const NEUTRAL: Mandos = { cabeceo: 0, alabeo: 0, guinada: 0, avance: 0, lateral: 0, vertical: 0, turbo: false };

/** Lo que la física necesita saber del lugar. */
export interface FlightEnv {
  suelo(x: number, z: number): number;
  solido(x: number, y: number, z: number): boolean;
  normal(x: number, z: number): { x: number; y: number; z: number };
  obstaculo(p: THREE.Vector3, r: number): { n: THREE.Vector3; hondo: number } | null;
  viento: THREE.Vector3;
}

export interface FlightState {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  q: THREE.Quaternion;
  /** Giros propios en rad/s: cabeceo, guiñada y alabeo. */
  giro: THREE.Vector3;
  modo: "vertical" | "avion";
  /** 0 vertical, 1 avión. */
  transicion: number;
  potencia: number;
  turbo: boolean;
  tren: number;
  trenAbajo: boolean;
  motores: boolean;
  posado: boolean;
  /** Porcentajes. */
  bateria: number;
  casco: number;
  perdida: boolean;
  /** Fuerza g que soporta. */
  carga: number;
  metros: number;
}

export interface FlightEvents {
  /** Velocidad del choque en m/s; 0 si no hubo. */
  golpe: number;
  agua: boolean;
  toma: boolean;
}

export function newFlight(pos: THREE.Vector3, rumbo: number, casco = 100, bateria = 100): FlightState {
  return {
    pos: pos.clone(), vel: new THREE.Vector3(), q: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rumbo), giro: new THREE.Vector3(),
    modo: "vertical", transicion: 0, potencia: 0, turbo: false, tren: 1, trenAbajo: true, motores: false, posado: true, bateria, casco, perdida: false, carga: 1, metros: 0,
  };
}

const approach = (v: number, goal: number, step: number): number => (v < goal ? Math.min(goal, v + step) : Math.max(goal, v - step));
const axis = (q: THREE.Quaternion, x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z).applyQuaternion(q);

const HOVER_SPEED = 26;
const TRANSITION_SECONDS = 2.4;

/** Avanza el dron un paso fijo. Modifica `s` y cuenta lo que ha pasado. */
export function stepFlight(s: FlightState, c: Mandos, stats: DroneModel, foot: number, env: FlightEnv, dt: number): FlightEvents {
  const ev: FlightEvents = { golpe: 0, agua: false, toma: false };
  const alive = s.motores && s.bateria > 0;
  s.tren = approach(s.tren, s.trenAbajo ? 1 : 0, dt / 1.5);
  if (s.posado) {
    s.vel.set(0, 0, 0);
    s.giro.set(0, 0, 0);
    s.potencia = approach(s.potencia, alive ? 0.28 : 0, dt * 0.4);
    if (alive) s.bateria = Math.max(0, s.bateria - (dt * 100 * 0.12) / stats.bateria);
    if (!alive || c.vertical < 0.12) return ev;
    s.posado = false;
    s.vel.y = 0.8;
  }

  const fwd = axis(s.q, 0, 0, -1);
  const right = axis(s.q, 1, 0, 0);
  const speed = s.vel.length();
  const along = s.vel.dot(fwd);
  const plan = s.modo === "avion";
  // Los motores solo acaban de bascular cuando el ala ya puede con el peso. Una vez en avión, no vuelven solos.
  const ready = 0.5 + 0.5 * clamp(along / (stats.velPerdida * 0.95), 0, 1);
  s.transicion = approach(s.transicion, plan ? Math.max(s.transicion, ready) : 0, dt / TRANSITION_SECONDS);
  const t = smoothstep(0, 1, s.transicion);
  /** Parte del peso que ya no sostienen los motores. */
  const onWing = alive ? smoothstep(0.85, 1, s.transicion) : 1;
  const health = 0.72 + 0.28 * smoothstep(0, 45, s.casco);
  const lift = clamp((Math.max(0, along) / stats.velPerdida) ** 2, 0, 1);
  s.turbo = c.turbo && alive && plan && s.transicion > 0.5;
  if (plan) {
    s.potencia = clamp(s.potencia + c.avance * 0.6 * dt, 0.08, 1);
    if (s.transicion < 1) s.potencia = Math.max(s.potencia, 0.85);
  } else s.potencia = approach(s.potencia, 0.55 + 0.35 * Math.max(0, c.vertical) + 0.1 * Math.abs(c.avance), dt * 1.4);
  if (!alive) s.potencia = approach(s.potencia, 0, dt * 0.8);

  // Vuelo vertical: el piloto pide una velocidad y el dron la persigue con su propio peso.
  const flat = new THREE.Vector3(fwd.x, 0, fwd.z);
  if (flat.lengthSq() < 1e-4) flat.set(0, 0, -1);
  flat.normalize();
  const flank = new THREE.Vector3(-flat.z, 0, flat.x);
  const hover = new THREE.Vector3();
  if (alive) {
    hover.copy(flat).multiplyScalar((plan ? 1.25 : c.avance) * HOVER_SPEED).addScaledVector(flank, c.lateral * 17);
    hover.y = c.vertical * (c.vertical > 0 ? 11 : 8) * health;
    hover.sub(s.vel).multiplyScalar(1.45).clampLength(0, clamp((stats.empujeVertical - 1) * GRAVITY * 1.7, 5, 17) * health);
    hover.addScaledVector(env.viento, 0.03);
  } else hover.set(-s.vel.x * 0.2, -GRAVITY - s.vel.y * 0.35, -s.vel.z * 0.2);

  // Avión: empuje contra resistencia; el ala sostiene mientras haya velocidad.
  const push = alive ? stats.empuje * GRAVITY * (s.potencia + (s.turbo ? 0.6 : 0)) * health : 0;
  const drag = stats.empuje * GRAVITY * (speed / stats.velMax) ** 2 + (Math.abs(s.giro.x) * speed * 0.045 + s.tren * speed * 0.03);
  const plane = fwd.clone().multiplyScalar(push);
  if (speed > 0.1) plane.addScaledVector(s.vel, -drag / speed);
  plane.y -= GRAVITY * (1 - lift) * onWing;
  plane.addScaledVector(fwd, -fwd.y * GRAVITY * lift);
  s.vel.addScaledVector(hover, (1 - t) * dt).addScaledVector(plane, t * dt);
  if (t > 0) {
    const grip = 1 - Math.exp(-2.7 * lift * t * dt);
    s.vel.lerp(fwd.clone().multiplyScalar(s.vel.length()), grip);
  }

  // Giros: en vertical se nivela solo; en avión manda la palanca según la velocidad.
  const e = new THREE.Euler().setFromQuaternion(s.q, "YXZ");
  const level = alive ? 4 : 1;
  const hx = clamp(((plan ? 0 : -c.avance * 0.3) - e.x) * level, -2, 2);
  const hz = clamp((-c.lateral * 0.32 - e.z) * level, -2.4, 2.4);
  const hy = alive ? -c.guinada * 1.5 : 0;
  const grip = clamp(along / (stats.velPerdida * 1.35), 0.12, 1) * (1 - 0.35 * smoothstep(0.85, 1.35, speed / stats.velMax)) * (0.7 + 0.3 * health);
  let px = c.cabeceo * stats.giro.cabeceo * (c.cabeceo < 0 ? 0.65 : 1) * grip;
  let pz = -c.alabeo * stats.giro.alabeo * grip;
  // Sin mandos, las alas vuelven despacio a la horizontal.
  if (Math.abs(c.alabeo) < 0.05 && Math.abs(e.x) < 1.2) pz += clamp(-e.z * 0.55, -0.4, 0.4) * lift;
  // En pérdida, el morro cae solo y ayuda a recuperar velocidad.
  if (lift < 0.6) px -= (0.6 - lift) * 1.2 * onWing;
  const want = new THREE.Vector3(hx * (1 - t) + px * t, hy * (1 - t) - c.guinada * stats.giro.guinada * grip * t, hz * (1 - t) + pz * t);
  s.giro.lerp(want, 1 - Math.exp(-dt * (7.5 - Math.min(3.5, stats.masaKg / 330))));
  const rate = s.giro.length();
  if (rate > 1e-5) s.q.multiply(new THREE.Quaternion().setFromAxisAngle(s.giro.clone().divideScalar(rate), rate * dt));
  // Un ala inclinada gira sola, sin tirar de la palanca.
  s.q.premultiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), ((right.y * GRAVITY * 1.7) / Math.max(speed, 40)) * lift * t * dt)).normalize();
  s.carga = 1 + (Math.abs(s.giro.x) * speed) / GRAVITY;
  s.perdida = onWing > 0.9 && lift < 0.72;

  s.pos.addScaledVector(s.vel, dt);
  s.metros += speed * dt;
  const use = s.transicion < 0.5 ? 1.5 + Math.abs(c.vertical) * 0.5 : 0.35 + s.potencia * 0.85 + (s.turbo ? 1.9 : 0);
  if (alive) s.bateria = Math.max(0, s.bateria - (dt * 100 * use) / stats.bateria);
  contact(s, foot, env, ev);
  return ev;
}

function contact(s: FlightState, foot: number, env: FlightEnv, ev: FlightEvents): void {
  const reach = 0.45 + (foot - 0.45) * s.tren;
  const low = s.pos.y - reach;
  const ground = env.suelo(s.pos.x, s.pos.z);
  const inRock = env.solido(s.pos.x, low, s.pos.z);
  if (inRock || (low < 0 && ground < 0)) {
    ev.agua = ground < 0 && !inRock;
    const surface = ev.agua ? 0 : ground;
    const deep = surface - low;
    // En una cueva el suelo que cuenta es la roca que se tiene delante, no la cumbre.
    const cave = deep > 9;
    const n = new THREE.Vector3(0, 1, 0);
    if (cave) n.copy(s.vel).negate().setY(Math.abs(s.vel.y) + 1).normalize();
    else if (!ev.agua) n.copy(env.normal(s.pos.x, s.pos.z) as THREE.Vector3);
    const into = -s.vel.dot(n);
    const slide = s.vel.clone().addScaledVector(n, into).length();
    const upright = axis(s.q, 0, 1, 0).y;
    if (!ev.agua && !cave && s.tren > 0.9 && s.transicion < 0.35 && into < 5.5 && slide < 9 && upright > 0.85 && n.y > 0.82) {
      s.pos.y = surface + reach;
      s.posado = true;
      s.vel.set(0, 0, 0);
      const yaw = new THREE.Euler().setFromQuaternion(s.q, "YXZ").y;
      s.q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
      ev.toma = true;
      return;
    }
    ev.golpe = Math.max(0, into) + slide * (ev.agua ? 0.3 : 0.22);
    s.vel.addScaledVector(n, Math.max(0, into) * 1.3).multiplyScalar(0.78);
    s.pos.addScaledVector(n, cave ? 1.5 : Math.min(6, deep + 0.05));
  }
  const hit = env.obstaculo(s.pos, 1.6);
  if (!hit) return;
  const into = -s.vel.dot(hit.n);
  s.pos.addScaledVector(hit.n, hit.hondo + 0.02);
  if (into <= 0) return;
  ev.golpe = Math.max(ev.golpe, into);
  s.vel.addScaledVector(hit.n, into * 1.35).multiplyScalar(0.8);
}

/** Puntos de casco que cuesta un choque. Una toma dura araña; un muro a 60 m/s mata. */
export const crashDamage = (speed: number): number => Math.max(0, speed - 3.5) ** 1.25 * 1.6;
