import type { WeaponModel } from "../catalog.ts";
import { vAdd, vDist, vDot, vLen, vNorm, vScale, vSub, vTurn, type Vec3 } from "../vec.ts";

/** Punto donde un proyectil de velocidad constante se cruza con el blanco. */
export function interceptPoint(from: Vec3, speed: number, target: Vec3, targetVel: Vec3): Vec3 {
  const rel = vSub(target, from);
  const a = vDot(targetVel, targetVel) - speed * speed;
  const b = 2 * vDot(rel, targetVel);
  const c = vDot(rel, rel);
  let t = -1;
  if (Math.abs(a) < 1e-6) t = Math.abs(b) > 1e-6 ? -c / b : -1;
  else {
    const disc = b * b - 4 * a * c;
    if (disc >= 0) {
      const root = Math.sqrt(disc);
      const times = [(-b - root) / (2 * a), (-b + root) / (2 * a)].filter((v) => v > 0);
      if (times.length) t = Math.min(...times);
    }
  }
  // Si no puede alcanzarlo, apunta a donde estará cuando recorra la distancia actual.
  if (t < 0) t = Math.sqrt(c) / Math.max(1, speed);
  return vAdd(target, vScale(targetVel, t));
}

export interface Missile {
  pos: Vec3;
  vel: Vec3;
  edad: number;
  recorrido: number;
  arma: WeaponModel;
  /** Perdió el blanco: sigue recto. */
  ciego: boolean;
  estado: "vuelo" | "impacto" | "agotado";
}

export interface Trackable {
  pos: Vec3;
  vel: Vec3;
}

export function createMissile(arma: WeaponModel, pos: Vec3, dir: Vec3, launchSpeed: number): Missile {
  return { pos: { ...pos }, vel: vScale(vNorm(dir), Math.max(30, launchSpeed)), edad: 0, recorrido: 0, arma, ciego: arma.guia === "ninguna", estado: "vuelo" };
}

const SEEKER_COS = Math.cos((62 * Math.PI) / 180);

/** Avanza un misil. El giro limitado permite esquivarlo con un viraje tardío. */
export function stepMissile(m: Missile, target: Trackable | null, dt: number): void {
  if (m.estado !== "vuelo") return;
  m.edad += dt;
  const burning = m.edad < m.arma.motor;
  const now = vLen(m.vel);
  const speed = burning ? Math.min(m.arma.velMax, now + m.arma.aceleracion * dt) : Math.max(60, now - (18 + now * 0.09) * dt);
  let dir = vNorm(m.vel);
  if (target && !m.ciego) {
    if (m.edad > 0.4 && vDot(dir, vNorm(vSub(target.pos, m.pos))) < SEEKER_COS) m.ciego = true;
    else {
      const aim = interceptPoint(m.pos, Math.max(speed, m.arma.velMax * (burning ? 0.7 : 0)), target.pos, target.vel);
      const authority = Math.min(1, speed / (m.arma.velMax * 0.5));
      dir = vTurn(dir, vSub(aim, m.pos), m.arma.giro * authority * dt);
    }
  }
  m.vel = vScale(dir, speed);
  const before = m.pos;
  m.pos = vAdd(m.pos, vScale(m.vel, dt));
  m.recorrido += speed * dt;
  if (target && sweptDistance(before, m.pos, target.pos, vScale(target.vel, dt)) < m.arma.radio * 0.6) m.estado = "impacto";
  else if (m.recorrido > m.arma.alcance * 1.6 || m.edad > m.arma.motor * 2.4) m.estado = "agotado";
}

/** Distancia mínima durante el paso: un misil rápido no atraviesa el blanco sin tocarlo. */
function sweptDistance(a: Vec3, b: Vec3, target: Vec3, targetStep: Vec3): number {
  const rel = vSub(a, vSub(target, targetStep));
  const move = vSub(vSub(b, a), targetStep);
  const len2 = vDot(move, move);
  const t = len2 > 1e-9 ? Math.max(0, Math.min(1, -vDot(rel, move) / len2)) : 0;
  return vLen(vAdd(rel, vScale(move, t)));
}

export interface HeatSource extends Trackable {
  calor: number;
}

/** El buscador térmico sigue lo que más brilla cerca de su eje: de ahí que las bengalas funcionen. */
export function seekerPick<T extends HeatSource>(m: Missile, sources: readonly T[]): T | null {
  const dir = vNorm(m.vel);
  let best: T | null = null;
  let bestScore = 0;
  for (const s of sources) {
    const cos = vDot(dir, vNorm(vSub(s.pos, m.pos)));
    if (cos < SEEKER_COS) continue;
    const score = (s.calor * cos ** 6) / Math.max(400, vDist(m.pos, s.pos) ** 2);
    if (score > bestScore) {
      bestScore = score;
      best = s;
    }
  }
  return best;
}
