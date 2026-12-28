import * as THREE from "three";
import { clamp } from "../../shared/noise.ts";
import { hashString, Rng } from "../../shared/rng.ts";
import type { GeneratedSite, SiteKind } from "../../shared/types.ts";
import { LAYER } from "../engine/globals.ts";
import type { MaterialName } from "../engine/textureForge.ts";
import { MaterialSet, siteFinishes, type Finish } from "./finishes.ts";
import { collapse, MeshKit, type P2, type P3 } from "./kit.ts";
import { RigBuilder } from "./rig.ts";

/** Caja de choque en el espacio de la instalación, girada `rot` sobre y. */
export interface Collider {
  x: number;
  y: number;
  z: number;
  hx: number;
  hy: number;
  hz: number;
  rot: number;
}

export interface SiteRig {
  root: THREE.Group;
  sitio: GeneratedSite;
  /** Punto al que apuntar, en el mundo. */
  blanco: THREE.Vector3;
  colisiones: Collider[];
  /** Chimeneas y respiraderos, en el mundo. `fuerza` de 0 a 1. */
  humos: { pos: THREE.Vector3; fuerza: number }[];
  /** Antena giratoria: desde aquí mira el radar. */
  antena: THREE.Object3D | null;
  /** Lanzador de misiles: `apuntar` recibe un punto del mundo. */
  lanzador: { boca: THREE.Object3D; apuntar: (p: THREE.Vector3, dt: number) => void } | null;
  destruido: boolean;
  setDestroyed(v: boolean): void;
  setFar(v: boolean): void;
  /** 0 de día, 1 de noche: enciende ventanas y balizas. */
  setNight(v: number): void;
  update(dt: number): void;
  dispose(): void;
}

const O: P3 = [0, 0, 0];

class Site {
  readonly solids: Collider[] = [];
  readonly smokes: { p: P3; f: number }[] = [];
  antena: THREE.Object3D | null = null;
  lanzador: SiteRig["lanzador"] = null;
  centro: P3 = [0, 8, 0];

  constructor(readonly b: RigBuilder, readonly k: MeshKit, readonly rng: Rng, readonly sea: number, readonly r: number) {}

  solid(x: number, y: number, z: number, w: number, h: number, d: number, rot = 0): void {
    this.solids.push({ x, y, z, hx: w / 2, hy: h / 2, hz: d / 2, rot });
  }
}

/** Ventana en una pared de cara a +z. */
function windowAt(s: Site, x: number, y: number, z: number, w = 1.2, h = 1.4): void {
  const { k, rng } = s;
  k.at([x, y, z], O, () => {
    k.use("hormigon");
    k.box(w + 0.34, h + 0.34, 0.24, 0.04);
    k.use(rng.chance(0.42) ? "ventana" : "vidrio");
    k.at([0, 0, 0.09], O, () => k.box(w, h, 0.1, 0.01));
    k.use("metalOscuro");
    k.at([0, 0, 0.15], O, () => k.box(0.06, h, 0.05, 0.01));
    k.use("hormigon");
    k.at([0, -h / 2 - 0.16, 0.18], O, () => k.box(w + 0.5, 0.1, 0.4, 0.02));
    if (rng.chance(0.22)) {
      k.use("chapa");
      k.at([w * 0.2, -h / 2 - 0.65, 0.35], O, () => k.box(0.95, 0.65, 0.5, 0.04));
    } else if (rng.chance(0.2)) {
      k.use("lona");
      k.at([0, h / 2 + 0.1, 0.62], [0.6, 0, 0], () => k.box(w + 0.7, 0.03, 1.1, 0.005));
    }
  });
}

function house(s: Site, x: number, z: number, rot: number, w: number, d: number, floors: number): void {
  const { k, rng } = s;
  const h = floors * 3.1 + 0.5;
  s.solid(x, h / 2, z, w, h, d, rot);
  k.at([x, 0, z], [0, rot, 0], () => {
    const wall: Finish = rng.pick(["yeso", "yeso", "hormigon", "chapa"]);
    k.use("hormigon");
    k.at([0, -1.6, 0], O, () => k.box(w + 0.7, 4.2, d + 0.7, 0.08));
    k.use(wall);
    k.at([0, h / 2, 0], O, () => k.box(w, h, d, 0.07));
    k.use("hormigon");
    for (let f = 1; f < floors; f++) k.at([0, f * 3.1 + 0.35, 0], O, () => k.box(w + 0.22, 0.24, d + 0.22, 0.04));
    for (const [turn, across, out] of [[0, w, d], [Math.PI, w, d], [Math.PI / 2, d, w], [-Math.PI / 2, d, w]] as const) {
      const n = Math.max(1, Math.floor(across / 3));
      k.at(O, [0, turn, 0], () => {
        for (let f = 0; f < floors; f++) for (let i = 0; i < n; i++) {
          if (rng.chance(0.18) || (turn === 0 && f === 0 && i === 0)) continue;
          windowAt(s, ((i + 0.5) / n - 0.5) * across * 0.9, f * 3.1 + 2.05, out / 2);
        }
      });
    }
    k.at([(0.5 / Math.max(1, Math.floor(w / 3)) - 0.5) * w * 0.9, 1.35, d / 2], O, () => {
      k.use("hormigon");
      k.box(1.5, 2.6, 0.3, 0.04);
      k.use("casco");
      k.at([0, -0.05, 0.12], O, () => k.box(1.1, 2.3, 0.14, 0.02));
      k.use("neon");
      if (rng.chance(0.4)) k.at([0, 1.5, 0.3], O, () => k.tube([[-0.7, 0, 0], [0.7, 0, 0], [0.7, 0.35, 0], [-0.7, 0.35, 0]], 0.035, 6, true));
    });
    if (rng.chance(0.55)) {
      const rise = w * 0.24;
      k.use(wall);
      k.at([0, h, 0], O, () => k.prism([[-w / 2, -0.02], [w / 2, -0.02], [0, rise]], d - 0.1));
      k.use("teja");
      for (const q of [-1, 1]) k.at([q * w * 0.265, h + rise / 2 + 0.1, 0], [0, 0, -q * Math.atan2(rise, w / 2)], () => k.box(Math.hypot(rise, w / 2) + 0.7, 0.16, d + 0.9, 0.04));
      k.use("hormigon");
      k.at([w * 0.2, h + rise, d * 0.2], O, () => k.box(0.7, 1.8, 0.7, 0.05));
    } else {
      k.use("hormigon");
      for (const q of [-1, 1]) {
        k.at([0, h + 0.35, (q * d) / 2], O, () => k.box(w, 0.7, 0.24, 0.04));
        k.at([(q * w) / 2, h + 0.35, 0], O, () => k.box(0.24, 0.7, d, 0.04));
      }
      k.use("metalOscuro");
      k.at([0, h, 0], O, () => k.clutter(w * 0.75, d * 0.75, 4, 1, rng.int(1, 1e6)));
      k.use(rng.pick(["franja", "blanco"] as const));
      k.at([-w * 0.24, h, -d * 0.2], O, () => {
        k.lathe([[0.85, 1.1], [0.85, 2.7], [0.5, 3], [0, 3]], 18);
        k.use("oxido");
        for (let i = 0; i < 4; i++) k.at([Math.cos(i * 1.571 + 0.78) * 0.7, 0.55, Math.sin(i * 1.571 + 0.78) * 0.7], O, () => k.box(0.1, 1.2, 0.1, 0.01));
        k.lathe([[0, 1.1], [0.85, 1.1]], 18);
      });
      k.use("acero");
      k.tube([[w * 0.35, h, d * 0.3], [w * 0.35, h + rng.range(2, 4.5), d * 0.3]], 0.035, 5);
    }
  });
}

/** Torre de celosía. Devuelve la altura de su remate. */
function mast(k: MeshKit, h: number, foot: number, head: number, finish: Finish = "franja", thick = 0.11): number {
  const n = Math.max(3, Math.round(h / 4.5));
  const w = (t: number): number => (foot + (head - foot) * t) / 2;
  const corner = (c: number, t: number): P3 => [w(t) * (c === 0 || c === 3 ? 1 : -1), h * t, w(t) * (c < 2 ? 1 : -1)];
  for (let c = 0; c < 4; c++) {
    k.use(finish);
    k.tube([corner(c, 0), corner(c, 1)], thick, 6);
    for (let i = 0; i < n; i++) {
      k.use(i % 2 ? "blanco" : finish);
      const d = (c + 1) % 4;
      k.tube([corner(c, i / n), corner(d, (i + 1) / n)], thick * 0.5, 4);
      k.tube([corner(d, i / n), corner(c, (i + 1) / n)], thick * 0.5, 4);
      k.tube([corner(c, (i + 1) / n), corner(d, (i + 1) / n)], thick * 0.6, 4);
    }
  }
  return h;
}

/** Parábola de cara a +z con costillas, brazos y foco. */
function dish(k: MeshKit, r: number, finish: Finish = "blanco"): void {
  const f = (q: number): number => q * q * 0.42 * r;
  for (const back of [false, true]) {
    k.use(back ? "acero" : finish);
    k.grid(28, 7, true, (i, j) => {
      const q = Math.max(0.02, j / 7);
      const a = (i / 28) * Math.PI * 2;
      return [Math.cos(a) * q * r, Math.sin(a) * q * r, f(q) - (back ? 0.05 : 0)];
    }, { ref: [0, 0, back ? -1 : 1], edge: (_, j) => (j === 7 ? 1 : 0) });
  }
  k.use("metalOscuro");
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2;
    k.tube([[0.12 * r * Math.cos(a), 0.12 * r * Math.sin(a), -r * 0.16], [Math.cos(a) * r * 0.6, Math.sin(a) * r * 0.6, f(0.6) - r * 0.08], [Math.cos(a) * r * 0.98, Math.sin(a) * r * 0.98, f(1) - 0.05]], r * 0.018, 5);
  }
  for (let i = 0; i < 3; i++) k.tube([[Math.cos(i * 2.094) * r * 0.75, Math.sin(i * 2.094) * r * 0.75, f(0.75)], [0, 0, r * 0.72]], r * 0.014, 5);
  k.at([0, 0, r * 0.68], O, () => k.lathe([[0, 0.12 * r], [0.05 * r, 0.12 * r], [0.05 * r, 0], [0.1 * r, -0.08 * r], [0, -0.08 * r]].reverse() as P2[], 14, "z"));
}

function tank(s: Site, x: number, z: number, r: number, h: number, finish: Finish): void {
  const { k } = s;
  s.solid(x, h / 2, z, r * 1.8, h, r * 1.8);
  k.at([x, 0, z], O, () => {
    k.use("hormigon");
    k.lathe([[r + 0.6, -2.5], [r + 0.6, 0.35], [0, 0.35]], 34);
    k.use(finish);
    k.lathe([[r, 0.3], [r, h], [r * 0.7, h + r * 0.16], [r * 0.3, h + r * 0.24], [0, h + r * 0.26]], 40);
    k.use("metalOscuro");
    for (let y = 2.4; y < h; y += 2.4) k.at([0, y, 0], O, () => k.lathe([[r, -0.07], [r + 0.07, -0.07], [r + 0.07, 0.07], [r, 0.07]], 40));
    const steps = Math.round(h / 0.36);
    k.use("aviso");
    for (let i = 0; i < steps; i++) k.at(O, [0, i * 0.085 * (6 / r), 0], () => k.at([r + 0.5, 0.4 + i * 0.36, 0], O, () => k.box(0.9, 0.05, 0.32, 0.01)));
    k.tube(Array.from({ length: 20 }, (_, i) => {
      const a = -(i / 19) * steps * 0.085 * (6 / r);
      return [Math.cos(a) * (r + 0.95), 1.4 + (i / 19) * steps * 0.36, Math.sin(a) * (r + 0.95)] as P3;
    }), 0.03, 5);
  });
}

function chimney(s: Site, x: number, z: number, r: number, h: number): void {
  const { k } = s;
  s.solid(x, h / 2, z, r * 2, h, r * 2);
  k.at([x, 0, z], O, () => {
    k.use("hormigon");
    k.lathe([[r * 1.5, -2], [r * 1.5, 1.2], [r * 1.12, 1.6], [r * 0.82, h * 0.82]], 26);
    k.soot = 0.8;
    for (let i = 0; i < 4; i++) {
      k.use(i % 2 ? "blanco" : "franja");
      k.lathe([[r * (0.82 - i * 0.015), h * (0.82 + i * 0.045)], [r * (0.805 - i * 0.015), h * (0.865 + i * 0.045)]], 26);
    }
    k.lathe([[r * 0.76, h], [r * 0.6, h], [r * 0.6, h * 0.9]], 26);
    k.soot = 0;
    k.use("oxido");
    k.at([0, h * 0.8, 0], O, () => k.lathe([[r * 0.8, 0], [r * 1.35, 0], [r * 1.35, 0.12], [r * 0.8, 0.12]], 26));
    for (let y = 1.5; y < h - 1; y += 0.5) k.at([0, y, r * (1.15 - (0.33 * y) / h)], O, () => k.box(0.5, 0.04, 0.2, 0.005));
    s.b.lamp(k, [r * 0.7, h, 0], "luzRoja", 0.22);
  });
  s.smokes.push({ p: [x, h + 1, z], f: clamp(r / 3, 0.3, 1) });
}

/** Nave de chapa ondulada con cubierta en diente de sierra. */
function hall(s: Site, x: number, z: number, rot: number, w: number, d: number, h: number): void {
  const { k, rng } = s;
  s.solid(x, h / 2, z, w, h + 2, d, rot);
  k.at([x, 0, z], [0, rot, 0], () => {
    k.use("hormigon");
    k.at([0, -1, 0], O, () => k.box(w + 1, 3.6, d + 1, 0.08));
    k.use("metalOscuro");
    k.shade = 0.6;
    k.at([0, h / 2, 0], O, () => k.box(w - 0.3, h, d - 0.3, 0.05));
    k.shade = 0;
    for (const [turn, across, out] of [[0, w, d], [Math.PI, w, d], [Math.PI / 2, d, w], [-Math.PI / 2, d, w]] as const) {
      k.at(O, [0, turn, 0], () => {
        k.use("casco");
        k.at([0, h / 2 + 0.7, out / 2 - 0.05], O, () => k.corrugated(across, h - 1.2));
        k.use("oxido");
        for (let i = 0; i <= Math.round(across / 6); i++) k.at([(i / Math.round(across / 6) - 0.5) * across, h / 2, out / 2 + 0.06], O, () => k.box(0.3, h + 0.4, 0.28, 0.03));
        k.use("vidrio");
        k.at([0, h - 1.3, out / 2 + 0.02], O, () => k.box(across * 0.86, 0.9, 0.12, 0.02));
      });
    }
    const teeth = Math.max(2, Math.round(d / 7));
    const step = d / teeth;
    for (let i = 0; i < teeth; i++) {
      const c = -d / 2 + (i + 0.5) * step;
      k.at([0, h, c], [0, Math.PI / 2, 0], () => {
        k.use("chapa");
        k.prism([[-step / 2, 0], [step / 2, 0], [-step / 2, 2.4]], w);
      });
      k.use(rng.chance(0.5) ? "ventana" : "vidrio");
      k.at([0, h + 1.15, c + step / 2 + 0.02], O, () => k.box(w * 0.92, 1.6, 0.1, 0.02));
    }
    k.use("franja");
    k.at([0, 2.6, d / 2 + 0.2], O, () => k.box(5.2, 5.2, 0.2, 0.04));
    k.use("aviso");
    for (let i = 0; i < 4; i++) k.at([0, 0.9 + i * 1.2, d / 2 + 0.32], O, () => k.box(5, 0.12, 0.08, 0.02));
    k.use("neon");
    k.at([0, 5.8, d / 2 + 0.35], O, () => k.tube([[-3, 0, 0], [3, 0, 0]], 0.07, 8));
    k.use("acero");
    for (const q of [-1, 1]) {
      k.at([q * w * 0.28, h + 1.7, -d * 0.12], O, () => k.lathe([[0.7, -1], [0.7, 1], [1, 1.2], [1, 1.5], [0, 1.9]], 16));
      k.tube([[(q * w) / 2 + 0.3 * q, h, d * 0.3], [(q * w) / 2 + 0.3 * q, 0.2, d * 0.3]], 0.12, 8);
    }
  });
}

function pipeRack(k: MeshKit, a: P3, b: P3, y: number): void {
  const len = Math.hypot(b[0] - a[0], b[2] - a[2]);
  const n = Math.max(2, Math.round(len / 8));
  k.at([(a[0] + b[0]) / 2, 0, (a[2] + b[2]) / 2], [0, Math.atan2(b[0] - a[0], b[2] - a[2]), 0], () => {
    k.use("oxido");
    for (let i = 0; i <= n; i++) {
      const z = (i / n - 0.5) * len;
      for (const x of [-1.1, 1.1]) k.at([x, y / 2 - 0.8, z], O, () => k.box(0.24, y + 1.6, 0.24, 0.02));
      k.at([0, y, z], O, () => k.box(2.8, 0.24, 0.24, 0.02));
    }
    for (const [x, r, f] of [[-0.75, 0.28, "cobre"], [0, 0.36, "blanco"], [0.8, 0.22, "franja"]] as const) {
      k.use(f);
      k.tube([[x, y + r + 0.12, -len / 2], [x, y + r + 0.12, len / 2]], r, 12);
      k.use("metalOscuro");
      for (let i = 0; i < n; i++) k.at([x, y + r + 0.12, ((i + 0.5) / n - 0.5) * len], O, () => k.lathe([[r, -0.1], [r * 1.35, -0.1], [r * 1.35, 0.1], [r, 0.1]], 14, "z"));
    }
  });
}

function lampPost(s: Site, x: number, z: number, rot: number, h = 7): void {
  const { k } = s;
  k.at([x, 0, z], [0, rot, 0], () => {
    k.use("metalOscuro");
    k.lathe([[0.2, -1], [0.2, 0.8], [0.09, 1], [0.07, h]], 10);
    k.tube([[0, h, 0], [0, h + 0.5, 0.5], [0, h + 0.55, 1.4]], 0.06, 7);
    k.use("luzAmbar");
    k.at([0, h + 0.44, 1.5], O, () => k.box(0.3, 0.08, 0.7, 0.03));
  });
}

function container(k: MeshKit, x: number, y: number, z: number, rot: number, finish: Finish): void {
  k.at([x, y + 1.3, z], [0, rot, 0], () => {
    k.use(finish);
    k.box(2.4, 2.56, 6, 0.05);
    for (const q of [1, -1]) k.at([q * 1.2, 0, 0], [0, (q * Math.PI) / 2, 0], () => k.corrugated(5.7, 2.3, 0.3, 0.04));
    k.use("metalOscuro");
    for (const i of [-0.7, -0.25, 0.25, 0.7]) k.tube([[i, -1.2, 3.05], [i, 1.2, 3.05]], 0.03, 5);
  });
}

/** Lanzador cuádruple sobre peana giratoria. */
function launcher(s: Site, x: number, z: number, y: number): void {
  const { b } = s;
  const base = b.part(b.root, [x, y, z], (k) => k.at([x, y, z], O, () => {
    k.use("metalOscuro");
    k.lathe([[0, 0], [2, 0], [2, 0.5], [1.5, 0.7], [1.5, 1.1], [0, 1.1]], 26);
    k.use("casco");
    k.mirror(() => k.at([1.25, 2, 0.2], O, () => k.box(0.45, 2.2, 1.8, 0.08, [0.8, 0.5])));
    k.at([0, 1.6, 1.2], O, () => k.box(1.6, 1.1, 1, 0.08));
  }));
  const tubes = b.part(base, [x, y + 2.7, z], (k) => k.at([x, y + 2.7, z], O, () => {
    for (const dx of [-0.52, 0.52]) for (const dy of [-0.45, 0.45]) k.at([dx, dy, -0.3], O, () => {
      k.use("casco");
      k.box(0.86, 0.78, 4.6, 0.06);
      k.use("franja");
      k.at([0, 0, -2.32], O, () => k.box(0.7, 0.62, 0.06, 0.02));
      k.soot = 1;
      k.use("tobera");
      k.at([0, 0, 2.32], O, () => k.box(0.6, 0.54, 0.08, 0.02));
      k.soot = 0;
    });
  }));
  const boca = b.node(tubes, [x, y + 2.7, z - 2.9]);
  s.solid(x, y + 2, z, 4, 4, 4);
  s.lanzador = {
    boca,
    apuntar(p, dt) {
      const q = b.root.worldToLocal(p.clone()).sub(new THREE.Vector3(x, y + 2.7, z));
      const yaw = Math.atan2(-q.x, -q.z);
      const turn = Math.atan2(Math.sin(yaw - base.rotation.y), Math.cos(yaw - base.rotation.y));
      base.rotation.y += clamp(turn, -1.4 * dt, 1.4 * dt);
      const lift = clamp(Math.atan2(q.y, Math.hypot(q.x, q.z)) + 0.12, 0.05, 1.3);
      tubes.rotation.x += clamp(lift - tubes.rotation.x, -0.9 * dt, 0.9 * dt);
    },
  };
}

/** Muro de sacos y tierra en arco. */
function berm(k: MeshKit, r: number, from: number, to: number, h: number): void {
  k.use("roca");
  k.grid(8, 26, false, (i, j) => {
    const a = from + ((to - from) * j) / 26;
    const t = i / 8;
    const wob = Math.sin(j * 2.7) * 0.25 + Math.sin(j * 5.1 + i) * 0.16;
    const rad = r + (t - 0.5) * h * 3.4;
    return [Math.sin(a) * rad, Math.sin(t * Math.PI) ** 0.8 * (h + wob) * Math.sin(clamp(j / 26, 0.04, 0.96) * Math.PI) ** 0.3 - 0.4, Math.cos(a) * rad];
  }, { ref: [0, 1, 0] });
}

function crane(s: Site, x: number, z: number, y: number): void {
  const { k } = s;
  s.solid(x, y + 15, z, 9, 30, 9);
  k.at([x, y, z], O, () => {
    k.use("franja");
    for (const dx of [-4.5, 4.5]) for (const dz of [-3.5, 3.5]) {
      k.at([dx, 8, dz], [0, 0, dx > 0 ? 0.07 : -0.07], () => k.box(0.8, 17, 0.8, 0.06, [0.8, 0.8]));
      k.use("metalOscuro");
      k.at([dx * 1.13, 0.1, dz], O, () => k.box(1, 1, 1.8, 0.08));
      k.use("franja");
    }
    for (const dz of [-3.5, 3.5]) k.at([0, 16.6, dz], O, () => k.box(9, 1, 0.8, 0.06));
    k.at([0, 16.8, 0], O, () => k.box(1.2, 1.1, 8, 0.06));
    k.at([0, 19.5, 2], O, () => k.box(4, 4.4, 5, 0.12, [0.9, 0.9]));
    k.use("ventana");
    k.at([0, 19.8, 4.54], O, () => k.box(3, 1.4, 0.1, 0.02));
    k.use("aviso");
    // Pluma sobre el agua.
    for (const dx of [-0.9, 0.9]) for (const dy of [0, 1.8]) k.tube([[dx, 21.8 + dy, -8], [dx * 0.5, 27 + dy * 0.4, 30]], 0.13, 6);
    for (let i = 0; i < 12; i++) {
      const t = i / 12;
      const u = (i + 1) / 12;
      const p = (q: number, side: number, top: number): P3 => [side * (0.9 - 0.45 * q), 21.8 + 5.2 * q + top * (1.8 - 1.1 * q), -8 + 38 * q];
      for (const q of [-1, 1]) k.tube([p(t, q, 0), p(u, q, 1)], 0.06, 4);
      k.tube([p(t, -1, 1), p(u, 1, 1)], 0.05, 4);
    }
    k.use("hormigon");
    k.at([0, 22.4, -8], O, () => k.box(3, 2.4, 2.6, 0.1));
    k.use("metalOscuro");
    k.tube([[0, 28, 27], [0, 12, 27]], 0.045, 5);
    k.at([0, 11.6, 27], O, () => k.box(0.7, 0.8, 0.5, 0.08));
    k.tube([[0, 23.8, 0], [0, 32, 0], [0, 28.2, 29]], 0.05, 5);
    s.b.lamp(k, [0, 32, 0], "luzRoja", 0.25);
  });
}

const BUILD: Record<SiteKind, (s: Site) => void> = {
  puerto(s) {
    const { k, rng, sea } = s;
    const deck = sea + 3.2;
    k.use("hormigon");
    // Muelle principal y dos espigones sobre pilotes.
    k.at([0, deck - 1.4, 52], O, () => k.box(120, 2.8, 26, 0.15));
    k.at([0, (deck + sea - 16) / 2, 64], O, () => k.box(118, 16 + 3, 1.4, 0.1));
    for (const x of [-38, 30]) {
      k.use("hormigon");
      k.at([x, deck - 0.7, 104], O, () => k.box(13, 1.4, 80, 0.12));
      s.solid(x, deck - 1, 104, 13, 2, 80);
      for (let i = 0; i < 8; i++) for (const q of [-4.6, 4.6]) {
        k.use(i % 3 ? "hormigon" : "oxido");
        k.at([x + q, deck - 1, 70 + i * 10.4], O, () => k.lathe([[0.75, -20], [0.75, 0]], 12));
      }
      k.use("goma");
      for (let i = 0; i < 9; i++) for (const q of [-1, 1]) k.at([x + q * 6.8, deck - 1.3, 70 + i * 9], [0, 0, Math.PI / 2], () => k.lathe([[0.35, -0.22], [0.75, -0.22], [0.8, 0], [0.75, 0.22], [0.35, 0.22], [0.35, -0.22]], 14));
      k.use("oxido");
      for (let i = 0; i < 6; i++) k.at([x + 5.4, deck, 74 + i * 13], O, () => k.lathe([[0.3, 0], [0.22, 0.5], [0.42, 0.62], [0.36, 0.8], [0, 0.85]], 12));
      for (let i = 0; i < 4; i++) lampPost(s, x - 5.6, 72 + i * 20, Math.PI / 2, deck + 7);
      s.b.lamp(k, [x, deck + 0.3, 143], x < 0 ? "luzRoja" : "luzVerde", 0.4);
    }
    crane(s, 8, 56, deck);
    const kinds: Finish[] = ["casco", "aviso", "oxido", "franja", "chapa"];
    for (let i = 0; i < 16; i++) {
      const x = -54 + (i % 8) * 3;
      const z = 46 + Math.floor(i / 8) * 7;
      const n = rng.int(1, 3);
      for (let l = 0; l < n; l++) container(k, x, deck + l * 2.62, z, rng.range(-0.02, 0.02), rng.pick(kinds));
      s.solid(x, deck + n * 1.3, z, 2.5, n * 2.6, 6);
    }
    hall(s, -28, 8, 0, 34, 22, 9);
    hall(s, 18, 4, 0, 24, 20, 8);
    house(s, 50, 12, -0.3, 10, 9, 3);
    house(s, 48, -14, 0.2, 9, 8, 2);
    tank(s, -58, 4, 6, 9, "blanco");
    k.use("hormigon");
    k.at([62, deck, 58], O, () => k.lathe([[3, -8], [3, 0.4], [2.1, 0.8], [1.6, 13], [2.4, 13.4], [2.4, 14], [0, 14]], 22));
    k.use("luzBlanca");
    k.at([62, deck + 14, 58], O, () => k.lathe([[1, 0], [1, 1.8], [0, 1.8]], 16));
    k.use("franja");
    k.at([62, deck + 15.8, 58], O, () => k.dome(1.7, 0.7, 20));
    s.solid(62, deck + 7, 58, 4, 15, 4);
    s.centro = [8, deck + 10, 52];
  },

  pueblo(s) {
    const { k, rng } = s;
    let made = 0;
    for (let ring = 0; ring < 4; ring++) {
      const n = [1, 7, 11, 13][ring];
      for (let i = 0; i < n; i++) {
        if (ring && rng.chance(0.12)) continue;
        const a = (i / n) * Math.PI * 2 + ring * 0.4 + rng.range(-0.08, 0.08);
        const r = [30, 34, 62, 92][ring] + rng.range(-3, 3);
        const floors = ring < 2 ? rng.int(2, 4) : rng.int(1, 3);
        house(s, Math.sin(a) * r, Math.cos(a) * r, a + Math.PI + rng.range(-0.15, 0.15), rng.range(7, 12), rng.range(7, 10), floors);
        made++;
      }
    }
    // Plaza con aljibe: aquí se hace la cola del agua.
    k.use("asfalto");
    k.lathe([[25, -2], [25, 0.14], [0, 0.14]], 40);
    k.use("hormigon");
    k.lathe([[6, 0], [6, 1], [5.4, 1], [5.4, 0.5], [0, 0.5]], 32);
    k.at([0, 0, 0], O, () => mast(k, 14, 4.6, 3, "oxido", 0.14));
    k.use("franja");
    k.at([0, 14, 0], O, () => k.lathe([[0, -0.4], [2.6, 0], [3.4, 1.2], [3.4, 5], [1.6, 6.4], [0, 6.8]], 28));
    s.solid(0, 10, 0, 6, 21, 6);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      lampPost(s, Math.sin(a) * 21, Math.cos(a) * 21, a + Math.PI, 6);
      k.use("goma");
      k.cable([Math.sin(a) * 21, 6.2, Math.cos(a) * 21], [Math.sin(a + 0.785) * 21, 6.2, Math.cos(a + 0.785) * 21], 1.1, 0.025);
    }
    for (let i = 0; i < 5; i++) {
      const a = rng.range(0, 6.28);
      k.at([Math.sin(a) * 15, 0, Math.cos(a) * 15], [0, a, 0], () => {
        k.use("madera");
        k.at([0, 0.9, 0], O, () => k.box(3, 0.12, 1.3, 0.02));
        for (const q of [-1.3, 1.3]) k.tube([[q, 0, 0.6], [q, 2.6, 0.6]], 0.05, 5);
        for (const q of [-1.3, 1.3]) k.tube([[q, 0, -0.6], [q, 2.2, -0.6]], 0.05, 5);
        k.use("lona");
        k.at([0, 2.45, 0], [0.3, 0, 0], () => k.box(3.2, 0.03, 1.9, 0.004));
      });
    }
    s.centro = [0, 14, 0];
    if (made === 0) house(s, 30, 0, 0, 9, 8, 2);
  },

  fabrica(s) {
    const { k, rng } = s;
    hall(s, -34, 18, 0, 38, 42, 13);
    hall(s, 14, 34, 0, 34, 24, 10);
    chimney(s, -46, -22, 3.2, 52);
    chimney(s, -32, -26, 2.5, 44);
    // Torre de refrigeración.
    k.at([44, 0, -24], O, () => {
      const wall = (t: number): number => 14 - 5.2 * Math.sin(Math.min(1, t * 1.25) * Math.PI * 0.5) + (t > 0.8 ? (t - 0.8) * 5 : 0);
      k.use("hormigon");
      k.lathe([...Array.from({ length: 12 }, (_, i) => [wall(i / 11), 4 + (i / 11) * 30] as P2), ...Array.from({ length: 12 }, (_, i) => [wall(1 - i / 11) - 0.6, 34 - (i / 11) * 30] as P2), [wall(0), 4]], 44);
      for (let i = 0; i < 18; i++) {
        const a = (i / 18) * Math.PI * 2;
        k.tube([[Math.cos(a) * 14.4, -1.5, Math.sin(a) * 14.4], [Math.cos(a + 0.17) * 13.8, 4.2, Math.sin(a + 0.17) * 13.8]], 0.34, 7);
        k.tube([[Math.cos(a + 0.35) * 14.4, -1.5, Math.sin(a + 0.35) * 14.4], [Math.cos(a + 0.17) * 13.8, 4.2, Math.sin(a + 0.17) * 13.8]], 0.34, 7);
      }
    });
    s.solid(44, 17, -24, 24, 34, 24);
    s.smokes.push({ p: [44, 35, -24], f: 0.8 });
    for (let i = 0; i < 4; i++) {
      const x = -8 + i * 8.4;
      k.at([x, 0, -8], O, () => {
        k.use(i % 2 ? "casco" : "blanco");
        k.lathe([[0.8, 4], [3.6, 8], [3.6, 24], [2.4, 26], [0, 26.6]], 28);
        k.use("oxido");
        for (let c = 0; c < 4; c++) k.at([Math.cos(c * 1.571 + 0.78) * 3.3, 4, Math.sin(c * 1.571 + 0.78) * 3.3], O, () => k.box(0.4, 9, 0.4, 0.03));
      });
      s.solid(x, 13, -8, 7, 27, 7);
    }
    k.use("aviso");
    k.at([4.6, 27.2, -8], O, () => k.box(33, 0.2, 1.6, 0.03));
    // Cinta inclinada hasta la nave.
    k.use("casco");
    k.at([-22, 18.5, -7], [0, 0, 0.62], () => k.box(22, 2, 2.2, 0.08));
    pipeRack(k, [-30, 0, -10], [-6, 0, -30], 7);
    pipeRack(k, [32, 0, 22], [32, 0, -10], 6);
    k.use("metalOscuro");
    k.at([14, 0, 2], O, () => k.clutter(26, 12, 16, 2.4, rng.int(1, 1e6)));
    for (let i = 0; i < 6; i++) lampPost(s, -60 + i * 24, 58, Math.PI);
    s.centro = [0, 12, 4];
  },

  antena(s) {
    const { k, rng } = s;
    const h = 58;
    k.use("hormigon");
    k.at([0, -1, 0], O, () => k.box(9, 3, 9, 0.1));
    k.at([0, 0.5, 0], O, () => mast(k, h, 4.4, 1.3));
    for (let i = 0; i < 3; i++) {
      const a = i * 2.094 + 0.4;
      const p: P3 = [Math.sin(a) * 30, 0.4, Math.cos(a) * 30];
      k.use("hormigon");
      k.at([p[0], -0.4, p[2]], [0, a, 0], () => k.box(2.6, 2.4, 2.6, 0.1));
      k.use("acero");
      for (const y of [0.55, 0.95]) k.cable([0, h * y, 0], p, 1.4, 0.04);
    }
    for (let i = 0; i < 5; i++) {
      const a = rng.range(0, 6.28);
      k.at([Math.sin(a) * 1.6, h * (0.42 + i * 0.11), Math.cos(a) * 1.6], [rng.range(-0.1, 0.1), a, 0], () => dish(k, rng.range(1.1, 2.3)));
    }
    k.use("metalOscuro");
    k.tube([[0, h, 0], [0, h + 9, 0]], 0.12, 7);
    for (let i = 0; i < 5; i++) k.at([0, h + 2 + i * 1.5, 0], [0, i * 0.6, 0], () => k.box(2.6 - i * 0.35, 0.07, 0.07, 0.01));
    s.b.lamp(k, [0, h + 9, 0], "luzRoja", 0.35);
    for (const y of [0.33, 0.66]) s.b.lamp(k, [1.7, h * y, 0], "luzRoja", 0.2, [0, 0, -1.57]);
    house(s, -14, 6, 0.4, 8, 6, 1);
    k.at([14, 0, -8], [-0.7, 2.6, 0], () => k.at([0, 4, 0], O, () => dish(k, 5)));
    k.use("hormigon");
    k.at([14, 1.2, -8], O, () => k.box(4, 4.4, 4, 0.1, [0.6, 0.6]));
    s.solid(0, h / 2, 0, 4, h, 4);
    s.solid(14, 3, -8, 7, 8, 7);
    s.centro = [0, 26, 0];
  },

  radar(s) {
    const { k, b } = s;
    k.use("hormigon");
    k.lathe([[13, -3], [13, 0.5], [12, 0.8], [0, 0.8]], 40);
    k.lathe([[6.4, 0.6], [5, 9], [5.8, 9.6], [5.8, 10.6], [0, 10.6]], 8);
    for (let i = 0; i < 8; i++) k.at(O, [0, (i / 8) * Math.PI * 2 + 0.39, 0], () => windowAt(s, 0, 6.2, 5.2, 1.5, 0.7));
    k.use("aviso");
    k.at([0, 10.6, 0], O, () => {
      for (const y of [0.55, 1.1]) k.tube(Array.from({ length: 16 }, (_, i) => [Math.cos(i * 0.3927) * 5.6, y, Math.sin(i * 0.3927) * 5.6] as P3), 0.04, 5, true);
    });
    s.solid(0, 6, 0, 11, 12, 11);
    const head = b.part(b.root, [0, 10.6, 0], (r) => {
      r.at([0, 10.6, 0], O, () => {
        r.use("metalOscuro");
        r.lathe([[0, 0], [2, 0], [2, 0.7], [1.1, 1], [0.9, 3], [0, 3]], 24);
        r.bolts(1.7, 14, 0.1);
        // Antena de rejilla: banda parabólica ancha y baja.
        const W = 9.5;
        const H = 3.6;
        const curve = (x: number, y: number): number => (x / W) ** 2 * 3 + (y / H) ** 2 * 0.9;
        r.at([0, 6.2, -1.2], [0.12, 0, 0], () => {
          r.use("blanco");
          for (let i = 0; i <= 26; i++) {
            const y = (i / 26 - 0.5) * 2 * H;
            const w = W * Math.sqrt(1 - ((y / H) ** 2) * 0.35);
            r.tube(Array.from({ length: 13 }, (_, n) => [(n / 12 - 0.5) * 2 * w, y, -curve((n / 12 - 0.5) * 2 * w, y)] as P3), 0.045, 4);
          }
          r.use("franja");
          for (let i = 0; i <= 10; i++) {
            const x = (i / 10 - 0.5) * 2 * W;
            const e = H * (Math.abs(x) > W * 0.9 ? 0.86 : 1);
            r.tube(Array.from({ length: 7 }, (_, n) => [x, (n / 6 - 0.5) * 2 * e, -curve(x, (n / 6 - 0.5) * 2 * e) + 0.14] as P3), 0.09, 5);
            r.tube([[x, 0, -curve(x, 0) + 0.2], [x * 0.45, -0.6, 2.2]], 0.06, 4);
          }
          r.use("metalOscuro");
          r.at([0, -0.6, 2.2], O, () => r.box(9, 0.6, 0.7, 0.08));
          for (const q of [-1, 1]) r.tube([[q * 1.2, -3.4, 0], [0, -1.4, -6.4]], 0.12, 6);
          r.at([0, -1.4, -6.4], O, () => r.box(1.6, 0.8, 1, 0.1, [0.8, 1]));
        });
        r.use("casco");
        r.at([0, 3.1, 1.6], O, () => r.box(3, 2.2, 2.6, 0.12));
      });
      b.lamp(r, [0, 20.2, 0.5], "luzRoja", 0.25);
    });
    b.spins.push({ node: head, axis: "y", speed: 0.75 });
    s.antena = b.node(head, [0, 17, 0]);
    house(s, 22, 10, -0.6, 8, 7, 1);
    k.use("casco");
    k.at([-20, 1.6, 8], [0, 0.5, 0], () => k.box(7, 3.2, 3.4, 0.12));
    k.use("goma");
    k.cable([-17, 2.4, 6], [-4, 7, 2], 1.5, 0.09);
    s.smokes.push({ p: [-21, 4, 8], f: 0.15 });
    s.centro = [0, 13, 0];
  },

  base(s) {
    const { k, rng } = s;
    for (let i = 0; i < 3; i++) {
      const x = -52 + i * 30;
      const [w, d, h] = [24, 34, 10];
      s.solid(x, h / 2, -30, w, h, d);
      k.at([x, 0, -30], O, () => {
        k.use("casco");
        k.grid(56, 1, false, (n, j) => {
          const a = (n / 56) * Math.PI;
          const q = 1 + (n % 4 < 2 ? 0 : 0.012);
          return [(-Math.cos(a) * w * q) / 2, Math.sin(a) ** 0.8 * h * q - 0.3, (j - 0.5) * d];
        }, { ref: [0, 1, 0] });
        k.use("hormigon");
        const arch = Array.from({ length: 21 }, (_, n) => [(-Math.cos((n / 20) * Math.PI) * w * 0.98) / 2, Math.sin((n / 20) * Math.PI) ** 0.8 * h * 0.98 - 0.4] as P2);
        k.at([0, 0, -d / 2 + 0.6], O, () => k.prism(arch, 0.8));
        k.at([0, 0, d / 2 - 1.4], O, () => k.prism(arch, 0.8));
        k.use("franja");
        for (const q of [-1, 1]) k.at([q * 4.1, 3.6, d / 2 - 0.8], O, () => k.box(8, 7.2, 0.4, 0.06));
        k.use("aviso");
        k.at([0, 7.5, d / 2 - 0.7], O, () => k.box(16.8, 0.4, 0.6, 0.04));
        k.use("neon");
        k.at([0, 8.5, d / 2 - 0.7], O, () => k.tube([[-1.6, 0, 0], [0, 0.9, 0], [1.6, 0, 0]], 0.09, 8));
      });
    }
    // Torre de control.
    k.at([48, 0, -28], O, () => {
      k.use("hormigon");
      k.at([0, 8, 0], O, () => k.box(7, 20, 7, 0.15, [0.8, 0.8]));
      k.at([0, 18.4, 0], O, () => k.box(11, 1, 11, 0.12));
      k.use("vidrio");
      k.lathe([[4.6, 18.8], [5.4, 22]], 8);
      k.use("casco");
      k.lathe([[5.4, 22], [6, 22.1], [6, 22.8], [0, 23.6]], 8);
      k.use("metalOscuro");
      k.at([0, 23.4, 0], O, () => k.clutter(5, 5, 6, 0.9, 12));
      k.tube([[1.5, 23, 1.5], [1.5, 31, 1.5]], 0.08, 6);
      s.b.lamp(k, [1.5, 31, 1.5], "luzRoja", 0.3);
    });
    s.solid(48, 12, -28, 9, 24, 9);
    for (const [x, z] of [[-32, 38], [8, 44]] as const) {
      k.at([x, 0, z], O, () => {
        k.use("hormigon");
        k.lathe([[15, -2], [15, 0.35], [0, 0.35]], 8);
        k.use("aviso");
        k.lathe([[11, 0.36], [11, 0.4], [10.3, 0.4], [10.3, 0.36]], 44);
        k.use("blanco");
        for (const q of [-1, 1]) k.at([q * 2.6, 0.38, 0], O, () => k.box(1.1, 0.06, 7.4, 0.01));
        k.at([0, 0.38, 0], O, () => k.box(4.4, 0.06, 1.1, 0.01));
        for (let i = 0; i < 12; i++) s.b.lamp(k, [Math.cos(i * 0.5236) * 13, 0.4, Math.sin(i * 0.5236) * 13], "luzVerde", 0.14);
      });
    }
    house(s, 46, 14, -1.57, 18, 9, 2);
    house(s, 48, 40, -1.57, 16, 8, 2);
    tank(s, -72, 20, 5, 7, "casco");
    const R = s.r * 0.86;
    for (let i = 0; i < 28; i++) {
      const a = (i / 28) * Math.PI * 2;
      if (i === 0) continue;
      k.at([Math.sin(a) * R, 0, Math.cos(a) * R], [0, a, 0], () => {
        k.use("hormigon");
        k.at([0, 0.4, 0], O, () => k.box((R * 6.283) / 28 - 0.2, 6, 0.6, 0.06, [1, 0.6]));
        k.use("oxido");
        for (const y of [3.7, 4.1]) k.tube([[-10, y, 0.2], [10, y, 0.2]], 0.03, 4);
      });
      if (i % 4 === 2) lampPost(s, Math.sin(a) * (R - 3), Math.cos(a) * (R - 3), a + Math.PI, 11);
    }
    launcher(s, 26, 14, 0);
    k.use("metalOscuro");
    k.at([-10, 0, 8], O, () => k.clutter(22, 14, 14, 1.6, rng.int(1, 1e6)));
    s.centro = [-22, 6, -28];
  },

  ruina(s) {
    const { k, rng } = s;
    // Esqueleto de un edificio de arcadas al que le faltan trozos.
    const nx = 7;
    const nz = 3;
    for (let f = 0; f < 3; f++) for (let i = 0; i <= nx; i++) for (let j = 0; j <= nz; j++) {
      const x = (i - nx / 2) * 6.4;
      const z = (j - nz / 2) * 7;
      const decay = 0.12 + f * 0.2 + (i / nx) * 0.32;
      if (rng.chance(decay)) continue;
      const y = f * 4.6;
      const cut = rng.chance(0.2) ? rng.range(0.3, 0.8) : 1;
      k.use("hormigon");
      k.at([x, y + 2.1 * cut, z], [rng.range(-0.02, 0.02), 0, rng.range(-0.03, 0.03)], () => k.box(0.8, 4.4 * cut, 0.8, 0.09));
      if (cut < 1) {
        k.use("oxido");
        for (let r = 0; r < 4; r++) k.tube([[x + rng.range(-0.3, 0.3), y + 4.2 * cut, z + rng.range(-0.3, 0.3)], [x + rng.range(-0.8, 0.8), y + 4.2 * cut + 1, z + rng.range(-0.8, 0.8)]], 0.025, 4);
        continue;
      }
      if (i < nx && !rng.chance(decay * 1.2)) {
        k.use("hormigon");
        k.at([x + 3.2, y + 4.4, z], O, () => k.box(6.4, 0.55, 7.1 * (j < nz ? 1 : 0.14), 0.08));
        if (j === nz) {
          k.at([x + 3.2, y + 2.2, z], O, () => k.prism([[-2.8, 2], [-2.8, 0.6], ...Array.from({ length: 9 }, (_, n) => [-2.8 + (5.6 * n) / 8, 0.6 + 1.1 * Math.sin((n / 8) * Math.PI)] as P2), [2.8, 0.6], [2.8, 2]], 0.6));
        }
      }
    }
    s.solid(-6, 5, 0, 32, 10, 22);
    k.use("hormigon");
    for (let i = 0; i < 34; i++) {
      const a = rng.range(0, 6.28);
      const r = rng.range(8, 42);
      const q = rng.range(0.6, 2.6);
      k.at([Math.sin(a) * r + 6, q * 0.15, Math.cos(a) * r], [rng.range(-0.6, 0.6), a, rng.range(-0.6, 0.6)], () => k.box(q * 1.6, q * 0.45, q, 0.12));
    }
    // Una cúpula partida: lo último que se mantuvo.
    k.at([34, 0, -16], O, () => {
      k.lathe([[9, -2], [9, 3], [8.2, 3], [8.2, 0]], 32);
      for (const inward of [false, true]) k.grid(22, 9, false, (i, j) => {
        const a = (i / 22) * Math.PI * 1.35;
        const e = (j / 9) * Math.PI * 0.46;
        const q = (inward ? 8.2 : 8.8) * (1 + 0.012 * Math.sin(i * 3));
        return [Math.cos(a) * Math.cos(e) * q, 3 + Math.sin(e) * q, Math.sin(a) * Math.cos(e) * q];
      }, { ref: inward ? [0, -1, -0.3] : [0, 1, 0.3] });
      k.use("cobre");
      k.tube(Array.from({ length: 24 }, (_, i) => [Math.cos(i * 0.2618) * 8.6, 3.1, Math.sin(i * 0.2618) * 8.6] as P3), 0.14, 6, true);
    });
    s.solid(34, 5, -16, 17, 10, 17);
    k.use("oxido");
    k.at([-34, 0, 18], [0.12, 0.6, 0.2], () => mast(k, 13, 3, 1.6, "oxido", 0.12));
    s.b.lamp(k, [-6, 0.4, 14], "luzAmbar", 0.2);
    s.centro = [0, 7, 0];
  },

  desaladora(s) {
    const { k, sea, rng } = s;
    hall(s, -22, -14, 0, 40, 24, 10);
    // Bastidores de membranas.
    for (let i = 0; i < 5; i++) {
      const x = 12 + i * 7;
      s.solid(x, 2.6, -14, 5, 5.2, 20);
      k.use("oxido");
      for (const z of [-22, -14, -6]) for (const q of [-2.3, 2.3]) k.at([x + q, 2.4, z], O, () => k.box(0.22, 6, 0.22, 0.02));
      for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) {
        k.use(r === 0 ? "franja" : "blanco");
        k.at([x - 1.65 + c * 1.1, 0.9 + r * 1.15, -14], O, () => k.lathe([[0, -9.2], [0.3, -9.1], [0.45, -8.8], [0.45, 8.8], [0.3, 9.1], [0, 9.2]], 14, "z"));
      }
      k.use("cobre");
      k.tube([[x - 1.65, 0.4, -4.4], [x - 1.65, 5.2, -4.4], [x + 1.7, 5.2, -4.4], [x + 1.7, 0.4, -4.4]], 0.16, 9);
    }
    tank(s, -46, 22, 9, 11, "casco");
    tank(s, -24, 26, 9, 11, "blanco");
    tank(s, 40, 14, 6.5, 14, "franja");
    // Tomas de agua: tres tubos que entran en el mar.
    for (let i = 0; i < 3; i++) {
      const x = 2 + i * 4;
      k.use(i === 1 ? "casco" : "oxido");
      k.tube([[x, 2, 0], [x, 2, 40], [x, 1, 48], [x, sea - 4, 78], [x, sea - 12, 104]], 1.05, 18);
      k.use("hormigon");
      for (const z of [12, 26, 40]) k.at([x, -0.6, z], O, () => k.box(3, 4.6, 1.2, 0.1, [0.9, 0.8]));
    }
    k.at([6, 0, 48], O, () => {
      k.use("hormigon");
      k.at([0, 1, 0], O, () => k.box(18, 7, 10, 0.12));
      k.use("aviso");
      for (const q of [-4, 0, 4]) k.at([q, 4.5, 0], O, () => k.lathe([[1.2, 0], [1.2, 1.6], [0.7, 2], [0.7, 3], [0, 3.1]], 18));
    });
    s.solid(6, 3, 48, 18, 10, 10);
    pipeRack(k, [-2, 0, -4], [-14, 0, 20], 5);
    chimney(s, -46, -20, 1.4, 24);
    k.use("metalOscuro");
    k.at([18, 0, 18], O, () => k.clutter(18, 14, 12, 1.8, rng.int(1, 1e6)));
    for (let i = 0; i < 5; i++) lampPost(s, -50 + i * 25, -34, 0);
    s.centro = [14, 5, -10];
  },

  bateria(s) {
    const { k, b } = s;
    k.use("hormigon");
    k.lathe([[11, -2], [11, 0.3], [0, 0.3]], 8);
    launcher(s, 0, 0, 0.3);
    berm(k, 17, 0.5, 5.78, 3.4);
    k.use("casco");
    k.at([-13, 1.7, -6], [0, 0.8, 0], () => k.box(3.4, 3.2, 7, 0.14));
    k.use("goma");
    k.cable([-11, 2.4, -5], [-1.6, 1, 0], 1, 0.08);
    k.use("metalOscuro");
    k.at([12, 0, 6], O, () => mast(k, 9, 1.8, 1.1, "franja", 0.08));
    const eye = b.part(b.root, [12, 9, 6], (r) => r.at([12, 9.8, 6], [-0.15, 0, 0], () => dish(r, 1.7)));
    b.spins.push({ node: eye, axis: "y", speed: 1.5 });
    s.antena = b.node(eye, [12, 10, 6]);
    for (let i = 0; i < 4; i++) {
      k.use(i % 2 ? "casco" : "oxido");
      k.at([-6 + i * 1.6, 0.8, 9.5], [0, 0.06 * i, 0], () => k.box(1.2, 1, 4.2, 0.05));
    }
    b.lamp(k, [3, 0.4, -8.4], "luzRoja", 0.18);
    s.centro = [0, 2.4, 0];
  },

  deposito(s) {
    const { k, rng } = s;
    for (let i = 0; i < 6; i++) {
      const x = -24 + (i % 3) * 20;
      const z = -14 + Math.floor(i / 3) * 20;
      k.at([x, 0, z], O, () => {
        k.use(rng.pick(["casco", "blanco", "franja"] as const));
        k.at([0, 6.6, 0], O, () => k.lathe(Array.from({ length: 15 }, (_, n) => [6 * Math.sin((n / 14) * Math.PI), -6 * Math.cos((n / 14) * Math.PI)] as P2), 34));
        k.use("oxido");
        for (let c = 0; c < 8; c++) {
          const a = (c / 8) * Math.PI * 2;
          k.tube([[Math.cos(a) * 6.1, -1.5, Math.sin(a) * 6.1], [Math.cos(a) * 5.95, 6.6, Math.sin(a) * 5.95]], 0.3, 8);
        }
        k.use("aviso");
        k.at([0, 6.6, 0], O, () => k.lathe([[6, -0.1], [6.9, -0.1], [6.9, 0.05], [6, 0.05]], 34));
        k.at([0, 12.5, 0], O, () => k.lathe([[0, 0], [0.7, 0], [0.7, 0.8], [0, 0.9]], 14));
      });
      s.solid(x, 6.5, z, 11, 13, 11);
    }
    pipeRack(k, [-34, 0, -4], [28, 0, -4], 4.5);
    hall(s, 34, 14, Math.PI / 2, 22, 14, 7);
    berm(k, s.r * 0.78, 0.35, 5.9, 3);
    house(s, 36, -22, -1.2, 8, 7, 2);
    for (let i = 0; i < 10; i++) {
      k.use(i % 3 ? "oxido" : "franja");
      k.at([-34 + (i % 5) * 1.3, 0, 24 + Math.floor(i / 5) * 1.3], O, () => k.lathe([[0, 0], [0.55, 0], [0.55, 1.5], [0.5, 1.6], [0, 1.6]], 14));
    }
    for (let i = 0; i < 4; i++) lampPost(s, -36 + i * 22, 30, Math.PI);
    s.centro = [-4, 7, -4];
  },
};

function rubble(s: Site): void {
  const { k, rng, r } = s;
  for (let i = 0; i < 70; i++) {
    const a = rng.range(0, 6.28);
    const d = r * 0.75 * Math.sqrt(rng.next());
    const q = rng.range(0.5, 2.8);
    k.use(rng.pick(["hormigon", "hormigon", "oxido", "chapa"] as const));
    k.soot = rng.range(0.2, 1);
    k.at([Math.sin(a) * d, q * 0.12, Math.cos(a) * d], [rng.range(-0.8, 0.8), rng.range(0, 6), rng.range(-0.8, 0.8)], () => k.box(q * rng.range(0.6, 2), q * 0.35, q, 0.08));
  }
  k.use("oxido");
  for (let i = 0; i < 26; i++) {
    const a = rng.range(0, 6.28);
    const d = r * 0.6 * Math.sqrt(rng.next());
    const p: P3 = [Math.sin(a) * d, 0, Math.cos(a) * d];
    const up = rng.range(1.5, 6);
    k.tube([p, [p[0] + rng.range(-1, 1), up * 0.6, p[2] + rng.range(-1, 1)], [p[0] + rng.range(-3, 3), up, p[2] + rng.range(-3, 3)]], rng.range(0.05, 0.16), 5);
  }
  k.soot = 0;
}

/** Levanta una instalación donde la colocó el motor de islas. Su +Z mira cuesta abajo, hacia el mar. */
export function buildSite(sitio: GeneratedSite, colorFaccion: string, neon: string, roca: MaterialName = "roca"): SiteRig {
  const seed = hashString(sitio.id);
  const mats = new MaterialSet(siteFinishes(colorFaccion, neon, roca));
  const b = new RigBuilder(mats);
  let s!: Site;
  const main = b.part(b.root, O, (k) => {
    s = new Site(b, k, new Rng(seed), -sitio.y, sitio.radio);
    BUILD[sitio.tipo](s);
  });
  const moving = b.root.children.filter((c) => c !== main);
  const ghost = new RigBuilder(mats);
  const farKit = new MeshKit(mats, false, true);
  BUILD[sitio.tipo](new Site(ghost, farKit, new Rng(seed), -sitio.y, sitio.radio));
  const lejos = farKit.build();
  lejos.visible = false;
  b.root.add(lejos);
  ghost.root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh) m.geometry.dispose();
  });
  // Malla única de sombra para el conjunto estático.
  const shPos: number[] = [];
  const shIdx: number[] = [];
  let shOff = 0;
  for (const c of lejos.children as THREE.Mesh[]) {
    if (!c.isMesh) continue;
    const pos = c.geometry.getAttribute("position") as THREE.BufferAttribute | undefined;
    const idx = c.geometry.getIndex();
    if (!pos) continue;
    for (let i = 0; i < pos.count; i++) shPos.push(pos.getX(i), pos.getY(i), pos.getZ(i));
    if (idx) for (let i = 0; i < idx.count; i++) shIdx.push(idx.getX(i) + shOff);
    else for (let i = 0; i < pos.count; i++) shIdx.push(i + shOff);
    shOff += pos.count;
    c.layers.disable(LAYER.shadow);
  }
  for (const c of main.children as THREE.Mesh[]) if (c.isMesh) c.layers.disable(LAYER.shadow);
  let shadowMesh: THREE.Mesh | null = null;
  let shadowMat: THREE.ShaderMaterial | null = null;
  if (shIdx.length > 0) {
    const sg = new THREE.BufferGeometry();
    sg.setAttribute("position", new THREE.Float32BufferAttribute(shPos, 3));
    sg.setIndex(shIdx);
    shadowMat = new THREE.ShaderMaterial({
      vertexShader: "void main(){ gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }",
      fragmentShader: "out vec4 o; void main(){ o=vec4(1.); }",
      glslVersion: THREE.GLSL3, colorWrite: false, side: THREE.DoubleSide,
    });
    shadowMat.userData.depth = shadowMat;
    shadowMesh = new THREE.Mesh(sg, shadowMat);
    shadowMesh.layers.set(LAYER.shadow);
    shadowMesh.updateMatrix();
    shadowMesh.matrixAutoUpdate = false;
    shadowMesh.matrixWorldNeedsUpdate = true;
    b.root.add(shadowMesh);
  }
  for (const grp of [main, lejos]) {
    for (const c of grp.children) {
      c.updateMatrix();
      c.matrixAutoUpdate = false;
      c.matrixWorldNeedsUpdate = true;
    }
  }
  let far = false;
  b.root.position.set(sitio.x, sitio.y, sitio.z);
  b.root.rotation.y = sitio.rot;
  b.root.updateMatrixWorld(true);
  const world = (p: P3): THREE.Vector3 => b.root.localToWorld(new THREE.Vector3(...p));
  let ruin: THREE.Group | null = null;
  let clock = 0;
  let night = 0;

  const makeRuin = (): THREE.Group => {
    const g = b.part(b.root, O, (k) => rubble(new Site(b, k, new Rng(seed + 5), -sitio.y, sitio.radio)));
    for (const c of main.children as THREE.Mesh[]) {
      const m = new THREE.Mesh(collapse(c.geometry, seed), c.material);
      m.layers.mask = c.layers.mask;
      g.add(m);
    }
    g.visible = false;
    return g;
  };

  const rig: SiteRig = {
    root: b.root, sitio, blanco: world(s.centro), colisiones: s.solids, humos: s.smokes.map((h) => ({ pos: world(h.p), fuerza: h.f })), antena: s.antena, lanzador: s.lanzador, destruido: false,
    setDestroyed(v) {
      if (v === rig.destruido) return;
      rig.destruido = v;
      ruin ??= makeRuin();
      ruin.visible = v;
      main.visible = !v && !far;
      lejos.visible = !v && far;
      if (shadowMesh) shadowMesh.visible = !v;
      // Lo que giraba cae de lado entre los restos.
      for (const m of moving) {
        m.userData.y ??= m.position.y;
        m.position.y = v ? m.userData.y * 0.12 + 1 : m.userData.y;
        m.rotation.set(0, m.rotation.y, v ? 1.15 : 0);
      }
      mats.damage(v ? 0.85 : 0);
      rig.setNight(night);
    },
    setFar(v) {
      if (v === far) return;
      far = v;
      if (!rig.destruido) {
        main.visible = !v;
        lejos.visible = v;
      }
    },
    setNight(v) {
      night = v;
      const on = rig.destruido ? 0 : 1;
      mats.glow("ventana", on * (0.12 + v * 1.6));
      mats.glow("luzAmbar", on * (0.1 + v * 1.2));
      mats.glow("neon", on * (0.5 + v * 0.7));
      mats.glow("luzBlanca", on * (0.2 + v));
      mats.glow("luzVerde", on * (0.3 + v * 0.7));
    },
    update(dt) {
      clock += dt;
      if (!rig.destruido) b.spin(dt, 1);
      mats.glow("luzRoja", rig.destruido ? 0 : Math.max(0, Math.sin(clock * 2.1 + (seed % 7))) ** 4 * 1.5);
    },
    dispose() {
      shadowMesh?.geometry.dispose();
      shadowMat?.dispose();
      b.dispose();
    },
  };
  rig.setNight(0);
  return rig;
}
