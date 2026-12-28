import * as THREE from "three";
import { islandAt } from "../../shared/gen/world.ts";
import { clamp, fbm, gnoise, ridged, smoothstep } from "../../shared/noise.ts";
import { PALETTES } from "../../shared/theme.ts";
import type { Formation, GeneratedWorld, Tunnel } from "../../shared/types.ts";
import type { SurfaceMaterial } from "../engine/surface.ts";
import type { MaterialName } from "../engine/textureForge.ts";
import { rockLayerOf } from "../world/terrain.ts";
import { MaterialSet } from "./finishes.ts";
import { MeshKit, type P3 } from "./kit.ts";

export interface RockSphere {
  x: number;
  y: number;
  z: number;
  r: number;
}

/** Rugosidad de roca sobre un cuerpo redondo: `a` es el ángulo y `h` la posición a lo largo. */
function rough(seed: number, a: number, h: number, scale: number): number {
  const x = Math.cos(a) * 1.3;
  const y = Math.sin(a) * 1.3;
  const strata = gnoise(seed + 5, 0.5, h * scale * 2.6) * 0.09;
  return fbm(seed, x + h * scale, y - h * scale * 0.7, 5) * 0.34 + ridged(seed + 3, x * 1.7 + h * scale, y * 1.7, 4) * 0.2 - 0.12 + strata;
}

function arch(k: MeshKit, f: Formation): RockSphere[] {
  const s = f.escala;
  const span = s * 0.62;
  const path = (t: number): P3 => [Math.cos(t * Math.PI) * span * (1 + 0.12 * Math.sin(t * 9 + f.semilla)), Math.sin(t * Math.PI) * s * 0.92 - 5, Math.sin(t * 7 + f.semilla) * s * 0.05];
  const thick = (t: number): number => s * (0.15 + 0.16 * Math.abs(Math.cos(t * Math.PI)) ** 2.2);
  k.grid(44, 72, true, (i, j) => {
    const t = j / 72;
    const a = (i / 44) * Math.PI * 2;
    const c = path(t);
    const e = path(Math.min(1, t + 0.01));
    const b = path(Math.max(0, t - 0.01));
    const dx = e[0] - b[0];
    const dy = e[1] - b[1];
    const l = Math.hypot(dx, dy) || 1;
    // El mar muerde la base y deja una cintura.
    const y = c[1] + f.y;
    const notch = 1 - 0.2 * Math.exp(-(((y - 1.5) / 3) ** 2));
    const r = thick(t) * notch * (1 + rough(f.semilla, a, t * 4, 1.6));
    const u = Math.cos(a) * r;
    return [c[0] - (dy / l) * u, c[1] + (dx / l) * u, c[2] + Math.sin(a) * r * 1.25];
  });
  return Array.from({ length: 17 }, (_, i) => {
    const t = i / 16;
    const c = path(t);
    return { x: c[0], y: c[1], z: c[2], r: thick(t) * 1.02 };
  });
}

function pillar(k: MeshKit, f: Formation): RockSphere[] {
  const h = f.escala * 1.9 + 8;
  const lean = Math.sin(f.semilla) * 0.12;
  const width = (t: number): number => f.escala * (0.42 - 0.16 * t + 0.1 * smoothstep(0.7, 0.95, t)) * (1 - smoothstep(0.93, 1, t) * 0.98);
  k.grid(36, 44, true, (i, j) => {
    const t = j / 44;
    const a = (i / 36) * Math.PI * 2;
    const y = t * h - 4;
    const notch = 1 - 0.24 * Math.exp(-(((y + f.y - 1.4) / 2.6) ** 2));
    const r = width(t) * notch * (1 + rough(f.semilla, a, t * h * 0.06, 1.1) * (1 - smoothstep(0.94, 1, t)));
    return [Math.cos(a) * r + lean * y, y + smoothstep(0.93, 1, t) * f.escala * 0.05, Math.sin(a) * r * 0.86];
  });
  return Array.from({ length: 7 }, (_, i) => {
    const t = i / 6.6;
    return { x: lean * (t * h - 4), y: t * h - 4, z: 0, r: Math.max(2, width(t)) };
  });
}

function tunnelTube(k: MeshKit, t: Tunnel, seed: number): void {
  const dx = t.bx - t.ax;
  const dz = t.bz - t.az;
  const len = Math.hypot(dx, dz);
  const rows = Math.ceil(len / 3.2);
  const ux = dx / len;
  const uz = dz / len;
  k.grid(40, rows, true, (i, j) => {
    const a = (i / 40) * Math.PI * 2;
    const d = (j / rows) * len;
    // Nunca más estrecho que el hueco con el que se calculan los choques.
    const r = t.r * (1 + clamp(0.09 + rough(seed, a, d * 0.03, 1) * 0.5, 0, 0.24));
    const s = Math.cos(a) * r;
    return [-uz * s, Math.sin(a) * r, ux * s].map((v, n) => v + [ux * d, 0, uz * d][n]) as P3;
  }, { inward: true });
  // Colgaduras del techo.
  for (let i = 0; i < len / 9; i++) {
    const d = (i + 0.5 + gnoise(seed, i * 1.7, 0.3) * 0.4) * 9;
    const s = gnoise(seed + 1, i * 2.3, 0.7) * t.r * 0.6;
    const drop = 1.2 + Math.abs(gnoise(seed + 2, i * 3.1, 0.2)) * 3;
    k.at([ux * d - uz * s, Math.sqrt(t.r * t.r - s * s) * 1.08, uz * d + ux * s], [Math.PI, 0, 0], () => k.lathe([[0.9, -0.6], [0.55, drop * 0.35], [0.2, drop * 0.75], [0, drop]], 9));
  }
}

/** Arcos, pilares y cuevas de un mundo, con esferas de choque para los dos primeros. */
export class FormationsView {
  readonly group = new THREE.Group();
  readonly esferas: RockSphere[] = [];
  private readonly sets: MaterialSet[] = [];

  constructor(world: GeneratedWorld) {
    const byRock = new Map<string, MaterialSet>();
    const tint = "#" + new THREE.Color(PALETTES[world.spec.paleta].rock).lerp(new THREE.Color("#ffffff"), 0.62).getHexString();
    const setFor = (x: number, z: number, cave: boolean): MaterialSet => {
      const isle = islandAt(world, x, z);
      const layer: MaterialName = isle ? rockLayerOf(isle.spec.geologia) : "roca";
      const key = `${layer}${cave}`;
      let set = byRock.get(key);
      if (!set) {
        set = new MaterialSet({}, {
          todo: { capa: layer, tinte: tint, musgo: cave ? 0.1 : 0.75, escala: 2.6, relieve: 1.35, polvo: 0 },
          ajuste: cave ? hideAboveGround : undefined,
        });
        byRock.set(key, set);
        this.sets.push(set);
      }
      return set;
    };
    for (const f of world.formations) {
      const k = new MeshKit(setFor(f.x, f.z, false));
      k.use("roca");
      const spheres = f.tipo === "arco" ? arch(k, f) : pillar(k, f);
      const g = k.build();
      g.position.set(f.x, f.y, f.z);
      g.rotation.y = f.rot;
      g.updateMatrixWorld();
      g.matrixAutoUpdate = false;
      this.group.add(g);
      for (const s of spheres) {
        const p = new THREE.Vector3(s.x, s.y, s.z).applyMatrix4(g.matrixWorld);
        this.esferas.push({ x: p.x, y: p.y, z: p.z, r: s.r });
      }
    }
    world.tunnels.forEach((t, i) => {
      const k = new MeshKit(setFor(t.ax + (t.bx - t.ax) / 2, t.az + (t.bz - t.az) / 2, true));
      k.use("roca");
      tunnelTube(k, t, world.seed + i * 91);
      const g = k.build();
      g.position.set(t.ax, t.y, t.az);
      g.updateMatrix();
      g.matrixAutoUpdate = false;
      g.matrixWorldNeedsUpdate = true;
      this.group.add(g);
    });
  }

  dispose(): void {
    this.group.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
    this.group.removeFromParent();
    this.sets.forEach((s) => s.dispose());
  }
}

/** La pared de la cueva solo existe bajo tierra: fuera de la ladera no asoma. */
function hideAboveGround(m: SurfaceMaterial): void {
  m.fragmentShader = m.fragmentShader.replace("void main(){", "void main(){ if(vWp.y>groundAt(vWp.xz)+1.5) discard;");
  m.side = THREE.DoubleSide;
}
