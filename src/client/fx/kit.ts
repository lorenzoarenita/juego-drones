import * as THREE from "three";
import type { QualityDef } from "../engine/quality.ts";
import { Explosions } from "./explosions.ts";
import { HeatHaze } from "./heat.ts";
import { LightPool } from "./lights.ts";
import { ParticleField } from "./particles.ts";
import { SmokeTrails } from "./smoke.ts";

/** Todos los efectos de una escena. Se actualiza justo antes de dibujar. */
export class FxKit {
  readonly group = new THREE.Group();
  readonly lights = new LightPool();
  readonly heat = new HeatHaze();
  readonly particles: ParticleField;
  readonly trails: SmokeTrails;
  readonly explosions: Explosions;

  constructor(q: QualityDef) {
    this.particles = new ParticleField(Math.round(4000 + 9000 * q.particulas));
    this.trails = new SmokeTrails(Math.round(28 + 28 * q.particulas));
    this.explosions = new Explosions(this.particles, this.lights, this.heat, q.particulas);
    this.group.add(this.particles.mesh, this.heat.mesh, this.trails.group, this.explosions.group);
  }

  update(dt: number, cam: THREE.Vector3): void {
    this.explosions.update(dt);
    this.trails.update();
    this.particles.update();
    this.lights.update(dt, cam);
  }

  /** Borra todo lo que esté en el aire al cambiar de escena. */
  clear(): void {
    this.particles.clear();
    this.trails.clear();
    this.heat.clear();
    this.explosions.clear();
    this.lights.clear();
  }

  dispose(): void {
    this.explosions.dispose();
    this.particles.dispose();
    this.trails.dispose();
    this.heat.dispose();
    this.group.removeFromParent();
  }
}
