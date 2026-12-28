import * as THREE from "three";
import { SITE_RADIUS } from "../../shared/gen/sites.ts";
import { heightAt, isSolid, islandAt, normalAt, rawHeightAt } from "../../shared/gen/world.ts";
import { clamp, smoothstep } from "../../shared/noise.ts";
import { Rng } from "../../shared/rng.ts";
import { lineOfSight } from "../../shared/sim/radar.ts";
import { PALETTES } from "../../shared/theme.ts";
import type { GeneratedSite, GeneratedWorld, SiteKind, WorldState } from "../../shared/types.ts";
import type { Vec3 } from "../../shared/vec.ts";
import { G } from "../engine/globals.ts";
import { pause } from "../engine/pass.ts";
import type { ParticleField } from "../fx/particles.ts";
import { MaterialSet, siteFinishes } from "../models/finishes.ts";
import { FormationsView } from "../models/formations.ts";
import type { MeshKit, P2, P3 } from "../models/kit.ts";
import { RigBuilder } from "../models/rig.ts";
import { buildSite, type SiteRig } from "../models/sites.ts";
import { rockLayerOf } from "../world/terrain.ts";
import type { FlightEnv } from "./flight.ts";

interface Box {
  sitio: SiteRig | null;
  c: THREE.Vector3;
  hx: number;
  hy: number;
  hz: number;
  cos: number;
  sin: number;
}

export interface Choque {
  n: THREE.Vector3;
  hondo: number;
  sitio: SiteRig | null;
}

const PAD = 15;
const SIGHT = 9000;
const NEUTRAL_COLOR = "#8a8a80";

/** Todo lo sólido de un archipiélago: suelo, instalaciones, rocas sueltas y la base del piloto. */
export class Arena implements FlightEnv {
  readonly group = new THREE.Group();
  readonly sitios: SiteRig[] = [];
  readonly viento = new THREE.Vector3();
  /** Pista del piloto: centro, a ras de cemento, y rumbo de salida. */
  readonly casa: { pos: THREE.Vector3; rumbo: number };
  private readonly boxes = new Map<SiteRig, Box[]>();
  private readonly homeBoxes: Box[] = [];
  private readonly rocks: FormationsView;
  private readonly home: RigBuilder;
  private temporary: SiteRig[] = [];
  private readonly burning = new Set<SiteRig>();
  private night = -1;
  private serial = 0;

  private constructor(readonly world: GeneratedWorld) {
    this.rocks = new FormationsView(world);
    this.group.add(this.rocks.group);
    const rng = new Rng(world.seed).fork("casa");
    const port = world.sites.find((s) => s.tipo === "puerto") ?? world.sites[0];
    const spot = this.findFlat(port.x, port.z, port.radio + 60, 900, PAD + 8, rng);
    const isle = islandAt(world, spot.x, spot.z);
    const out = isle ? Math.atan2(-(spot.x - isle.cx), -(spot.z - isle.cz)) : 0;
    this.casa = { pos: new THREE.Vector3(spot.x, spot.y + 0.5, spot.z), rumbo: out };
    this.home = new RigBuilder(new MaterialSet(siteFinishes("#e0701f", PALETTES[world.spec.paleta].neon, "roca")));
    this.home.part(this.home.root, [0, 0, 0], (k) => drawHome(this.home, k));
    this.home.root.position.copy(this.casa.pos);
    this.home.root.rotation.y = out;
    this.home.root.updateMatrixWorld(true);
    this.group.add(this.home.root);
    this.homeBoxes.push(this.box(this.home.root, out, { x: 0, y: 5, z: 40, hx: 13, hy: 6, hz: 16, rot: 0 }, null));
  }

  static async create(world: GeneratedWorld, estado: WorldState, onProgress: (f: number, text: string) => void): Promise<Arena> {
    onProgress(0, "Tallando arcos y cuevas");
    await pause();
    const a = new Arena(world);
    for (const [i, s] of world.sites.entries()) {
      onProgress(i / world.sites.length, `Levantando ${s.nombre}`);
      await pause();
      const rig = a.raise(s);
      if (estado.destruidos[s.id]) rig.setDestroyed(true);
    }
    onProgress(1, "Archipiélago listo");
    return a;
  }

  private raise(s: GeneratedSite): SiteRig {
    const spec = this.world.spec;
    const isle = islandAt(this.world, s.x, s.z);
    const color = spec.facciones.find((f) => f.id === s.faccion)?.color ?? NEUTRAL_COLOR;
    const rig = buildSite(s, color, PALETTES[spec.paleta].neon, isle ? rockLayerOf(isle.spec.geologia) : "roca");
    this.sitios.push(rig);
    this.group.add(rig.root);
    this.boxes.set(rig, rig.colisiones.map((c) => this.box(rig.root, s.rot, c, rig)));
    rig.setNight(Math.max(0, this.night));
    return rig;
  }

  private box(root: THREE.Object3D, rot: number, c: { x: number; y: number; z: number; hx: number; hy: number; hz: number; rot: number }, sitio: SiteRig | null): Box {
    const a = rot + c.rot;
    return { sitio, c: root.localToWorld(new THREE.Vector3(c.x, c.y, c.z)), hx: c.hx, hy: c.hy, hz: c.hz, cos: Math.cos(a), sin: Math.sin(a) };
  }

  sitio(id: string): SiteRig | null {
    return this.sitios.find((s) => s.sitio.id === id) ?? null;
  }

  private onPad(x: number, z: number): boolean {
    return this.casa !== undefined && Math.hypot(x - this.casa.pos.x, z - this.casa.pos.z) < PAD;
  }

  suelo = (x: number, z: number): number => {
    const h = heightAt(this.world, x, z);
    return this.onPad(x, z) ? Math.max(h, this.casa.pos.y) : h;
  };

  /** Altura sin detalle fino, para radares y rutas. */
  crudo = (x: number, z: number): number => rawHeightAt(this.world, x, z);

  solido(x: number, y: number, z: number): boolean {
    return (this.onPad(x, z) && y < this.casa.pos.y) || isSolid(this.world, x, y, z);
  }

  normal(x: number, z: number): { x: number; y: number; z: number } {
    return this.onPad(x, z) ? { x: 0, y: 1, z: 0 } : normalAt(this.world, x, z);
  }

  despejado(a: Vec3, b: Vec3): boolean {
    return lineOfSight(this.crudo, a, b);
  }

  obstaculo(p: THREE.Vector3, r: number): Choque | null {
    let best: Choque | null = null;
    const take = (n: THREE.Vector3, hondo: number, sitio: SiteRig | null): void => {
      if (!best || hondo > best.hondo) best = { n, hondo, sitio };
    };
    for (const s of this.sitios) {
      if (Math.hypot(p.x - s.sitio.x, p.z - s.sitio.z) > s.sitio.radio * 1.7 + 40) continue;
      for (const b of this.boxes.get(s) ?? []) hitBox(b, p, r, take);
    }
    for (const b of this.homeBoxes) if (p.distanceToSquared(b.c) < 3600) hitBox(b, p, r, take);
    for (const e of this.rocks.esferas) {
      const dx = p.x - e.x;
      if (Math.abs(dx) > e.r + r) continue;
      const d = Math.hypot(dx, p.y - e.y, p.z - e.z);
      if (d < e.r + r) take(new THREE.Vector3(dx, p.y - e.y, p.z - e.z).divideScalar(d || 1), e.r + r - d, null);
    }
    return best;
  }

  /** El lugar más llano cerca de un punto, lejos de lo ya construido. */
  findFlat(cx: number, cz: number, rMin: number, rMax: number, size: number, rng: Rng): { x: number; y: number; z: number } {
    let best = { x: cx, y: Math.max(2, this.crudo(cx, cz)), z: cz };
    let bestScore = Infinity;
    for (let n = 0; n < 500; n++) {
      const a = rng.range(0, Math.PI * 2);
      const r = rMin + (rMax - rMin) * Math.sqrt(rng.next());
      const x = cx + Math.cos(a) * r;
      const z = cz + Math.sin(a) * r;
      const h = this.crudo(x, z);
      if (h < 2) continue;
      let lo = h;
      let hi = h;
      for (let k = 0; k < 8; k++) {
        const v = this.crudo(x + Math.cos(k * 0.785) * size, z + Math.sin(k * 0.785) * size);
        lo = Math.min(lo, v);
        hi = Math.max(hi, v);
      }
      let score = hi - lo + (lo < 1 ? 20 : 0) + r * 0.002;
      for (const s of this.world.sites) score += Math.max(0, s.radio * 1.25 + size - Math.hypot(x - s.x, z - s.z)) * 0.6;
      for (const s of this.temporary) score += Math.max(0, s.sitio.radio + size + 20 - Math.hypot(x - s.sitio.x, z - s.sitio.z)) * 0.6;
      if (this.casa) score += Math.max(0, 400 - Math.hypot(x - this.casa.pos.x, z - this.casa.pos.z)) * 0.2;
      if (score < bestScore) {
        bestScore = score;
        best = { x, y: hi, z };
      }
    }
    return best;
  }

  /** Defensa desplegada solo para un encargo. No se guarda en el mundo. */
  deploy(tipo: SiteKind, near: { x: number; z: number }, faccion: string, rng: Rng): SiteRig {
    const spot = this.findFlat(near.x, near.z, 160, 1100, 12, rng);
    const nombre = tipo === "radar" ? "Radar móvil" : "Batería desplegada";
    const rig = this.raise({ id: `tmp_${++this.serial}`, tipo, nombre, faccion, isla: "", ...spot, rot: rng.range(0, 6.28), radio: SITE_RADIUS[tipo], recolocada: false });
    this.temporary.push(rig);
    return rig;
  }

  /** Retira lo desplegado al terminar el vuelo. */
  clearTemporary(): void {
    for (const s of this.temporary) {
      this.sitios.splice(this.sitios.indexOf(s), 1);
      this.boxes.delete(s);
      this.burning.delete(s);
      s.dispose();
    }
    this.temporary = [];
  }

  /** Restos que siguen ardiendo durante este vuelo. */
  burn(s: SiteRig): void {
    this.burning.add(s);
  }

  /** Deja las instalaciones como dice el estado guardado. */
  sync(estado: WorldState): void {
    this.burning.clear();
    for (const s of this.sitios) s.setDestroyed(estado.destruidos[s.sitio.id] !== undefined);
  }

  update(dt: number, cam: THREE.Vector3, particles: ParticleField): void {
    const w = G.uWind.value;
    this.viento.set(w.x * w.z, 0, w.y * w.z);
    const night = 1 - smoothstep(-0.02, 0.16, G.uSunDir.value.y);
    if (Math.abs(night - this.night) > 0.02) {
      this.night = night;
      this.sitios.forEach((s) => s.setNight(night));
      this.home.mats.glow("luzVerde", 0.4 + night);
      this.home.mats.glow("ventana", 0.2 + night * 1.5);
    }
    this.home.mats.glow("luzRoja", Math.max(0, Math.sin(G.uTime.value * 2)) ** 3 * 1.4);
    for (const s of this.sitios) {
      const d = Math.hypot(cam.x - s.sitio.x, cam.z - s.sitio.z);
      s.root.visible = d < SIGHT;
      if (!s.root.visible) continue;
      if (d > 700) s.setFar(true);
      else if (d < 620) s.setFar(false);
      s.update(dt);
      if (d > 4500) continue;
      if (!s.destruido) for (const h of s.humos) particles.plume(dt, h.pos, h.fuerza);
      else particles.plume(dt * (this.burning.has(s) ? 1 : 0.25), s.blanco, 0.75, SOOT, this.burning.has(s) ? 0.55 : 0);
    }
  }

  dispose(): void {
    this.clearTemporary();
    this.sitios.forEach((s) => s.dispose());
    this.rocks.dispose();
    this.home.dispose();
    this.group.removeFromParent();
  }
}

const SOOT = new THREE.Color(0.06, 0.055, 0.05);

function hitBox(b: Box, p: THREE.Vector3, r: number, take: (n: THREE.Vector3, hondo: number, s: SiteRig | null) => void): void {
  // De un edificio hundido solo queda en pie la parte baja.
  const hy = b.sitio?.destruido ? b.hy * 0.22 : b.hy;
  const dx = p.x - b.c.x;
  const dz = p.z - b.c.z;
  const y = p.y - (b.c.y - b.hy + hy);
  const x = dx * b.cos - dz * b.sin;
  const z = dx * b.sin + dz * b.cos;
  if (Math.abs(x) > b.hx + r || Math.abs(y) > hy + r || Math.abs(z) > b.hz + r) return;
  const world = (nx: number, ny: number, nz: number): THREE.Vector3 => new THREE.Vector3(nx * b.cos + nz * b.sin, ny, -nx * b.sin + nz * b.cos);
  const qx = clamp(x, -b.hx, b.hx);
  const qy = clamp(y, -hy, hy);
  const qz = clamp(z, -b.hz, b.hz);
  const d = Math.hypot(x - qx, y - qy, z - qz);
  if (d > 1e-5) {
    if (d < r) take(world((x - qx) / d, (y - qy) / d, (z - qz) / d), r - d, b.sitio);
    return;
  }
  const ox = b.hx - Math.abs(x);
  const oy = hy - y;
  const oz = b.hz - Math.abs(z);
  if (oy <= ox && oy <= oz) take(world(0, 1, 0), oy + r, b.sitio);
  else if (ox <= oz) take(world(Math.sign(x) || 1, 0, 0), ox + r, b.sitio);
  else take(world(0, 0, Math.sign(z) || 1), oz + r, b.sitio);
}

const O: P3 = [0, 0, 0];

/** Pista con baliza y la nave donde vive el piloto. Sale hacia -Z. */
function drawHome(b: RigBuilder, k: MeshKit): void {
  k.use("hormigon");
  k.lathe([[PAD + 1, -14], [PAD + 0.6, -0.4], [PAD, 0], [0, 0]], 12);
  k.at([0, -7, 40], O, () => k.box(30, 14, 36, 0.2));
  k.at([0, -5.1, 20], O, () => k.box(14, 10, 14, 0.2));
  k.use("aviso");
  k.lathe([[11.4, 0], [11.4, 0.03], [10.8, 0.03], [10.8, 0]], 48);
  k.use("blanco");
  k.at([0, 0.015, 0.4], O, () => k.box(1, 0.03, 6.4, 0.006));
  k.mirror(() => k.at([2, 0.015, -1.6], [0, -0.75, 0], () => k.box(1, 0.03, 4.4, 0.006)));
  for (let i = 0; i < 12; i++) b.lamp(k, [Math.cos(i * 0.5236) * 13, 0.02, Math.sin(i * 0.5236) * 13], "luzVerde", 0.14);
  const arch = (w: number, h: number): P2[] => Array.from({ length: 23 }, (_, n) => [(-Math.cos((n / 22) * Math.PI) * w) / 2, Math.sin((n / 22) * Math.PI) ** 0.75 * h - 0.3] as P2);
  k.at([0, 0, 40], O, () => {
    k.use("casco");
    k.grid(56, 1, false, (n, j) => {
      const q = 1 + (n % 4 < 2 ? 0 : 0.01);
      const a = (n / 56) * Math.PI;
      return [(-Math.cos(a) * 26 * q) / 2, Math.sin(a) ** 0.75 * 11 * q - 0.3, (j - 0.5) * 32];
    }, { ref: [0, 1, 0] });
    k.use("hormigon");
    k.at([0, 0, 15], O, () => k.prism(arch(25.6, 10.8), 0.8));
    k.at([0, 0, -14.6], O, () => k.prism(arch(25.6, 10.8), 0.8));
    k.use("cascoOscuro");
    k.mirror(() => k.at([4.4, 3.9, -15.2], O, () => k.box(8.6, 7.8, 0.4, 0.06)));
    k.use("franja");
    k.at([0, 8, -15.2], O, () => k.box(18, 0.4, 0.7, 0.05));
    k.use("ventana");
    for (const x of [-7.6, -5.4, 5.4, 7.6]) k.at([x, 6.3, -15.5], O, () => k.box(1.6, 0.8, 0.08, 0.02));
    k.use("neon");
    k.at([0, 9, -15.4], O, () => {
      k.tube([[-1.4, -0.5, 0], [0.4, 0.7, 0]], 0.07, 8);
      k.tube(Array.from({ length: 13 }, (_, i) => [-2.4 + i * 0.4, -0.9 + Math.sin(i * 0.9) * 0.14, 0] as P3), 0.05, 8);
    });
    k.use("metalOscuro");
    k.at([7, 9.4, 4], O, () => k.clutter(5, 8, 7, 1.1, 8));
    k.tube([[-6, 8, 6], [-6, 18, 6]], 0.09, 7);
    b.lamp(k, [-6, 18, 6], "luzRoja", 0.3);
  });
  k.use("oxido");
  for (let i = 0; i < 5; i++) k.at([15 + (i % 2) * 1.1, 0, 14 + i * 1.3], O, () => k.lathe([[0, -0.4], [0.45, -0.4], [0.45, 1.2], [0, 1.25]], 14));
}
