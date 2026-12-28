import { clamp } from "../../shared/noise.ts";
import type { Rng } from "../../shared/rng.ts";
import { v3, vAdd, vDist, vLen, vNorm, vScale, vSub, type Vec3 } from "../../shared/vec.ts";

export interface SwarmAgent {
  pos: Vec3;
  vel: Vec3;
  /** Lugar en el cerco. */
  ranura: number;
  rol: "cerco" | "ataque" | "esquiva";
  /** Segundos que le quedan en su papel. */
  reloj: number;
  vivo: boolean;
}

export interface SwarmBrain {
  fase: "reunir" | "cerco" | "asalto" | "retirada";
  reloj: number;
  giro: number;
  inicial: number;
  origen: Vec3;
}

export interface SwarmEnv {
  suelo: (x: number, z: number) => number;
  /** Misiles en vuelo de los que conviene apartarse. */
  amenazas: readonly { pos: Vec3; vel: Vec3 }[];
}

export const SWARM = { radio: 150, crucero: 84, asalto: 116, giroMax: 58, separacion: 15 } as const;

export function createSwarm(origen: Vec3, n: number, rng: Rng): { brain: SwarmBrain; agents: SwarmAgent[] } {
  const agents = Array.from({ length: n }, (_, i): SwarmAgent => ({
    pos: vAdd(origen, v3(rng.range(-70, 70), rng.range(0, 45), rng.range(-70, 70))), vel: v3(), ranura: i, rol: "cerco", reloj: 0, vivo: true,
  }));
  return { brain: { fase: "reunir", reloj: 0, giro: rng.range(0, 6.28), inicial: n, origen }, agents };
}

/** Lugar del cerco para una ranura: un anillo a dos alturas que gira alrededor del blanco. */
export function slotOf(brain: SwarmBrain, ranura: number, total: number, center: Vec3): Vec3 {
  const a = brain.giro + (ranura / Math.max(1, total)) * Math.PI * 2;
  return v3(center.x + Math.cos(a) * SWARM.radio, center.y + (ranura % 2 ? 34 : -6), center.z + Math.sin(a) * SWARM.radio);
}

/**
 * Un paso del enjambre. Se agrupa, cierra un cerco delante del blanco, ataca
 * por turnos desde lados opuestos, se aparta de los misiles y huye si pierde.
 */
export function stepSwarm(brain: SwarmBrain, agents: readonly SwarmAgent[], target: { pos: Vec3; vel: Vec3 }, env: SwarmEnv, dt: number): void {
  const alive = agents.filter((a) => a.vivo);
  if (alive.length === 0) return;
  alive.forEach((a, i) => (a.ranura = i));
  brain.reloj += dt;
  brain.giro += dt * 0.4;
  const lead = vAdd(target.pos, vScale(target.vel, 1.3));
  const mean = vScale(alive.reduce((s, a) => vAdd(s, a.pos), v3()), 1 / alive.length);
  const change = (f: SwarmBrain["fase"]): void => {
    brain.fase = f;
    brain.reloj = 0;
  };
  if (brain.fase !== "retirada" && alive.length <= brain.inicial * 0.3 && brain.inicial > 3) change("retirada");
  if (brain.fase === "reunir" && vDist(mean, target.pos) < 700) change("cerco");
  if (brain.fase === "cerco") {
    const ready = alive.filter((a) => vDist(a.pos, slotOf(brain, a.ranura, alive.length, lead)) < 70).length;
    if (ready >= alive.length * 0.65 || brain.reloj > 8) {
      change("asalto");
      const wave = Math.max(2, Math.ceil(alive.length / 3));
      // Reparto uniforme del anillo: llegan a la vez y desde lados distintos.
      for (let k = 0; k < Math.min(wave, alive.length); k++) {
        const a = alive[Math.floor((k * alive.length) / wave)];
        a.rol = "ataque";
        a.reloj = 5.5;
      }
    }
  }
  if (brain.fase === "asalto" && !alive.some((a) => a.rol === "ataque")) change("cerco");

  for (const a of alive) {
    a.reloj -= dt;
    if (a.reloj <= 0) a.rol = "cerco";
    for (const m of env.amenazas) {
      const d = vDist(m.pos, a.pos);
      if (d < 190 && a.rol !== "esquiva") {
        a.rol = "esquiva";
        a.reloj = 1.1;
      }
    }
    let goal: Vec3;
    let speed: number = SWARM.crucero;
    if (brain.fase === "retirada") goal = vAdd(brain.origen, v3(0, 90, 0));
    else if (a.rol === "ataque") {
      const time = vDist(a.pos, target.pos) / SWARM.asalto;
      goal = vAdd(target.pos, vScale(target.vel, Math.min(time, 2.5)));
      speed = SWARM.asalto;
    } else if (a.rol === "esquiva") {
      const m = env.amenazas.reduce<{ pos: Vec3; vel: Vec3 } | null>((b, x) => (!b || vDist(x.pos, a.pos) < vDist(b.pos, a.pos) ? x : b), null);
      const away = m ? vNorm(vSub(a.pos, vAdd(m.pos, vScale(m.vel, 0.25)))) : v3(0, 1, 0);
      goal = vAdd(a.pos, vScale(vAdd(away, v3(0, a.ranura % 2 ? 0.7 : -0.3, 0)), 120));
      speed = SWARM.asalto;
    } else goal = brain.fase === "reunir" ? vAdd(vAdd(mean, vScale(vNorm(vSub(target.pos, mean)), 160)), vScale(vSub(a.pos, mean), 0.4)) : slotOf(brain, a.ranura, alive.length, lead);

    let want = vSub(goal, a.pos);
    const dist = vLen(want);
    want = vScale(vNorm(want), Math.min(speed, dist * 1.6 + 6));
    let wx = want.x;
    let wy = want.y;
    let wz = want.z;
    for (const o of alive) {
      if (o === a) continue;
      const gx = a.pos.x - o.pos.x;
      const gy = a.pos.y - o.pos.y;
      const gz = a.pos.z - o.pos.z;
      const d = Math.hypot(gx, gy, gz);
      if (d < SWARM.separacion) {
        const push = (1 - d / SWARM.separacion) * 46;
        if (d > 1e-9) {
          wx += (gx / d) * push;
          wy += (gy / d) * push;
          wz += (gz / d) * push;
        }
      }
    }
    const ground = Math.max(0, env.suelo(a.pos.x + a.vel.x * 0.8, a.pos.z + a.vel.z * 0.8));
    if (a.pos.y < ground + 26 && a.rol !== "ataque") wy = Math.max(wy, (ground + 26 - a.pos.y) * 2.2);
    const tx = wx - a.vel.x;
    const ty = wy - a.vel.y;
    const tz = wz - a.vel.z;
    const l = Math.hypot(tx, ty, tz);
    const k = l > 1e-6 ? clamp(l * 3, 0, SWARM.giroMax) * dt / l : 0;
    a.vel = v3(a.vel.x + tx * k, a.vel.y + ty * k, a.vel.z + tz * k);
    a.pos = v3(a.pos.x + a.vel.x * dt, Math.max(a.pos.y + a.vel.y * dt, Math.max(0, env.suelo(a.pos.x + a.vel.x * dt, a.pos.z + a.vel.z * dt)) + 3), a.pos.z + a.vel.z * dt);
  }
}
