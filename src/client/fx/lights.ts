import * as THREE from "three";
import type { Vec3 } from "../../shared/vec.ts";
import { G, MAX_LIGHTS } from "../engine/globals.ts";

export interface PoolLight {
  pos: THREE.Vector3;
  color: THREE.Color;
  fuerza: number;
  /** Más allá de esta distancia no ilumina. */
  radio: number;
  activa: boolean;
}

interface Flash extends PoolLight {
  edad: number;
  vida: number;
}

/** Muchas luces compiten por las pocas que caben: ganan las que más se notan desde la cámara. */
export class LightPool {
  private readonly fixed = new Set<PoolLight>();
  private flashes: Flash[] = [];

  add(l: Omit<PoolLight, "activa"> & { activa?: boolean }): PoolLight {
    const light: PoolLight = { activa: true, ...l };
    this.fixed.add(light);
    return light;
  }

  remove(l: PoolLight): void {
    this.fixed.delete(l);
  }

  /** Destello que se apaga solo. */
  flash(pos: Vec3, color: THREE.Color, fuerza: number, radio: number, vida: number): void {
    this.flashes.push({ pos: new THREE.Vector3(pos.x, pos.y, pos.z), color, fuerza, radio, vida, edad: 0, activa: true });
    if (this.flashes.length > 40) this.flashes.shift();
  }

  update(dt: number, cam: THREE.Vector3): void {
    for (const f of this.flashes) f.edad += dt;
    this.flashes = this.flashes.filter((f) => f.edad < f.vida);
    const list: { l: PoolLight; power: number; score: number }[] = [];
    const consider = (l: PoolLight, power: number): void => {
      if (!l.activa || power < 0.01) return;
      const d = l.pos.distanceTo(cam);
      list.push({ l, power, score: (power * l.radio) / (d * d + l.radio * l.radio) });
    };
    for (const l of this.fixed) consider(l, l.fuerza);
    for (const f of this.flashes) {
      const k = 1 - f.edad / f.vida;
      consider(f, f.fuerza * k * k * (0.85 + 0.15 * Math.sin(f.edad * 70)));
    }
    list.sort((a, b) => b.score - a.score);
    const n = Math.min(MAX_LIGHTS, list.length);
    for (let i = 0; i < n; i++) {
      const { l, power } = list[i];
      G.uLightPos.value[i].set(l.pos.x, l.pos.y, l.pos.z, l.radio);
      G.uLightCol.value[i].set(l.color.r * power, l.color.g * power, l.color.b * power);
    }
    G.uLightCount.value = n;
  }

  /** Apaga los destellos al cambiar de escena. */
  clear(): void {
    this.flashes = [];
    G.uLightCount.value = 0;
  }
}
