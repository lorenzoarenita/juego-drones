import * as THREE from "three";
import { clamp } from "../../shared/noise.ts";
import { droneFinishes, MaterialSet, type Livery } from "./finishes.ts";
import type { MeshKit, P3, WingStation } from "./kit.ts";
import { RigBuilder, type Motor } from "./rig.ts";

export const ENEMY_KINDS = ["caza", "enjambre", "mensajero", "patrullera", "cisterna"] as const;
export type EnemyKind = (typeof ENEMY_KINDS)[number];

export interface EnemyRig {
  root: THREE.Group;
  tipo: EnemyKind;
  radio: number;
  motores: Motor[];
  /** Punto del que salen los disparos. */
  boca: THREE.Object3D;
  /** Gira la torreta, si la hay: radianes respecto al casco. */
  apuntar(giro: number, elevacion: number): void;
  setDamage(d: number): void;
  setThrust(t: number): void;
  update(dt: number): void;
  dispose(): void;
}

const O: P3 = [0, 0, 0];
const flip = (s: number, st: WingStation[]): WingStation[] => st.map((w) => ({ ...w, p: [w.p[0] * s, w.p[1], w.p[2]] as P3 }));

const HOSTILE: Livery = { casco: "#4a4d50", oscuro: "#1c1e21", franja: "#a5231b" };
const COURIER: Livery = { casco: "#c4c7c2", oscuro: "#2e3b45", franja: "#3fa7a0" };
const PATROL: Livery = { casco: "#56636a", oscuro: "#2a2f33", franja: "#a5231b" };
const TANKER: Livery = { casco: "#7a4630", oscuro: "#2d2a28", franja: "#4aa3c7" };

interface Extras {
  radio: number;
  boca: THREE.Object3D;
  torreta?: { giro: THREE.Group; canon: THREE.Group };
}

/** Caza: alas en flecha invertida, un solo ojo rojo y ninguna ventana. */
function caza(b: RigBuilder, k: MeshKit): Extras {
  k.use("casco");
  k.loft([
    { z: -3.8, w: 0.1, h: 0.08, y: -0.05 }, { z: -3, w: 0.42, h: 0.32, n: 3 }, { z: -1.8, w: 0.72, h: 0.62, y: 0.04, n: 4.4 }, { z: -0.3, w: 1.1, h: 0.76, y: 0.08, n: 5 }, { z: 1.4, w: 1.2, h: 0.66, y: 0.08, n: 5 }, { z: 2.4, w: 0.9, h: 0.46, y: 0.06, n: 4 },
  ], 30);
  k.use("cascoOscuro");
  k.loft([{ z: -1.9, w: 0.12, h: 0.08, y: 0.34 }, { z: -1, w: 0.42, h: 0.34, y: 0.44, n: 3.4 }, { z: 1.3, w: 0.34, h: 0.3, y: 0.42, n: 3.4 }, { z: 2.7, w: 0.08, h: 0.08, y: 0.28 }], 16);
  k.use("luzRoja");
  k.at([0, 0.05, -3.02], [0.12, 0, 0], () => k.box(0.34, 0.045, 0.1, 0.015));
  for (const s of [1, -1]) {
    k.use("cascoOscuro");
    k.at([s * 0.62, -0.02, -0.75], [0, s * -0.08, 0], () => k.box(0.42, 0.5, 1.5, 0.05, [0.7, 0.92]));
    k.shade = 1;
    k.at([s * 0.68, -0.02, -1.51], O, () => k.box(0.28, 0.34, 0.03, 0.01));
    k.shade = 0;
    b.wingWithFlap(b.root, k, flip(s, [{ p: [0.5, 0.05, 0.25], c: 1.75, t: 0.08 }, { p: [1.9, 0.02, -0.25], c: 1.15, t: 0.07 }, { p: [3.35, -0.06, -1], c: 0.5, t: 0.06 }]), { roll: -0.5 * s, pitch: -0.2 });
    b.wingWithFlap(b.root, k, flip(s, [{ p: [0.34, 0.12, -2.15], c: 0.7, t: 0.07 }, { p: [1.15, 0.2, -1.85], c: 0.34, t: 0.06 }]), { pitch: 0.5 }, "franja", 0.4);
    b.wingWithFlap(b.root, k, flip(s, [{ p: [0.55, 0.3, 1.35], c: 1.15, t: 0.08 }, { p: [1.05, 1.35, 2.1], c: 0.55, t: 0.07 }]), { yaw: 0.4 }, "casco", 0.66);
    b.jet(b.root, [s * 0.4, 0.05, 2.35], 0.3, 1.3, false, "cascoOscuro");
    k.use("blanco");
    k.at([s * 2.1, -0.16, 0.05], O, () => k.lathe([[0, -0.75], [0.04, -0.66], [0.06, -0.5], [0.06, 0.6], [0, 0.6]], 12, "z"));
  }
  b.hatch(k, [0.55, 0.08, 0.7], 1, 0.55, 0.26, 0.35);
  return { radio: 2.4, boca: b.node(b.root, [0, -0.25, -3.2]) };
}

/** Dron de enjambre: tres rotores, un ojo y una carga. Barato hasta en el sonido. */
function enjambre(b: RigBuilder, k: MeshKit): Extras {
  k.use("cascoOscuro");
  k.lathe([[0, -0.14], [0.2, -0.13], [0.33, -0.02], [0.3, 0.08], [0.14, 0.16], [0, 0.17]], 18);
  k.use("casco");
  for (let i = 0; i < 3; i++) k.at(O, [0, i * 2.094, 0], () => {
    k.at([0, 0.02, 0.5], O, () => k.box(0.09, 0.06, 0.66, 0.015, [0.6, 1]));
    k.at([0, 0.02, 0.86], O, () => k.lathe([[0.3, -0.05], [0.33, -0.04], [0.33, 0.05], [0.3, 0.06], [0.29, 0], [0.3, -0.05]], 22));
    k.at([0, -0.06, 0.86], O, () => k.lathe([[0, -0.05], [0.05, -0.05], [0.05, 0.08], [0, 0.09]], 10));
  });
  k.use("luzRoja");
  k.at([0, -0.02, -0.3], [-Math.PI / 2, 0, 0], () => k.dome(0.07, 0.6, 14));
  k.use("aviso");
  k.at([0, -0.2, 0.02], O, () => k.lathe([[0, -0.2], [0.06, -0.16], [0.075, -0.05], [0.075, 0.14], [0, 0.16]], 14, "z"));
  k.use("goma");
  k.mirror(() => k.tube([[0.14, -0.1, -0.2], [0.18, -0.28, -0.22], [0.18, -0.28, 0.26], [0.14, -0.1, 0.22]], 0.012, 6));
  for (let i = 0; i < 3; i++) {
    const a = i * 2.094;
    const c: P3 = [Math.sin(a) * 0.86, 0.05, Math.cos(a) * 0.86];
    const node = b.part(b.root, c, (r) => {
      r.use("fibra");
      for (const t of [0, Math.PI / 2]) r.at(c, [0, t, 0], () => r.box(0.54, 0.008, 0.045, 0.002));
    });
    b.spins.push({ node, axis: "y", speed: 60 });
  }
  return { radio: 1, boca: b.node(b.root, [0, -0.1, -0.35]) };
}

/** Correo sin tripulación: un huevo blindado colgado de cuatro hélices. */
function mensajero(b: RigBuilder, k: MeshKit): Extras {
  k.use("casco");
  k.loft([{ z: -3, w: 0.3, h: 0.26 }, { z: -2.3, w: 1.2, h: 1.1, n: 2.6 }, { z: -0.6, w: 1.7, h: 1.6, n: 3 }, { z: 1.2, w: 1.6, h: 1.5, n: 3 }, { z: 2.6, w: 0.9, h: 0.8, y: 0.2, n: 2.6 }, { z: 3.3, w: 0.3, h: 0.26, y: 0.36 }], 30);
  k.use("franja");
  for (const z of [-1.5, 1.5]) k.at([0, 0.02, z], O, () => k.loft([{ z: -0.12, w: 1.62, h: 1.52, n: 2.95 }, { z: 0.12, w: 1.66, h: 1.55, n: 2.95 }], 30, false));
  k.use("optica");
  k.at([0, 0.18, -2.55], [0.3, 0, 0], () => k.box(0.6, 0.16, 0.2, 0.06));
  for (const s of [1, -1]) {
    b.wingWithFlap(b.root, k, flip(s, [{ p: [0.7, 0.5, -1.35], c: 0.95, t: 0.14 }, { p: [2.2, 0.6, -1.25], c: 0.75, t: 0.13 }]), { roll: -0.3 * s });
    b.wingWithFlap(b.root, k, flip(s, [{ p: [0.7, 0.5, 1], c: 1.05, t: 0.14 }, { p: [2.5, 0.64, 1.15], c: 0.8, t: 0.13 }]), { pitch: -0.3 });
    b.duct(b.root, [s * 2.85, 0.6, -0.9], 0.6, false);
    b.duct(b.root, [s * 3.2, 0.64, 1.55], 0.62, false);
  }
  b.wingWithFlap(b.root, k, [{ p: [0, 0.6, 2.2], c: 1.05, t: 0.1 }, { p: [0, 1.8, 2.85], c: 0.5, t: 0.09 }], { yaw: 0.4 }, "franja", 0.6);
  // El contenedor, a la vista: es lo que todos quieren.
  k.use("aviso");
  k.at([0, -1, 0.1], O, () => k.box(1, 0.5, 2, 0.05));
  k.use("luzAmbar");
  k.at([0, -1, -0.92], O, () => k.box(0.5, 0.05, 0.04, 0.01));
  return { radio: 2.8, boca: b.node(b.root, [0, -0.4, -2.9]) };
}

function hull(k: MeshKit, len: number, beam: number, deck: number, draft: number, bow: number): void {
  const at = (t: number): number => (t < bow ? Math.sin((t / bow) * Math.PI * 0.5) ** 0.7 : 1);
  k.grid(14, 22, false, (i, j) => {
    const t = j / 22;
    const a = (i / 14 - 0.5) * 2;
    const w = (beam / 2) * at(t);
    const rise = deck + (1 - at(t)) * deck * 0.7;
    // Sección en V delante y casi plana detrás.
    const depth = Math.abs(a) ** (1.6 + 2.6 * Math.min(1, t / bow));
    return [Math.sign(a) * w * Math.abs(a) ** 0.55 * (1 + 0.12 * depth), -draft * (0.4 + 0.6 * at(t)) + (rise + draft * (0.4 + 0.6 * at(t))) * depth, (t - 0.5) * len - (1 - at(t)) * 0.4];
  }, { ref: [0, -1, 0], edge: (i) => (i === 0 || i === 14 ? 1 : 0) });
}

function railing(k: MeshKit, pts: P3[], h = 1): void {
  for (const y of [h, h * 0.5]) k.tube(pts.map((p) => [p[0], p[1] + y, p[2]] as P3), 0.022, 5);
  for (const p of pts) k.tube([p, [p[0], p[1] + h, p[2]]], 0.022, 5);
}

/** Patrullera rápida: casco en V, puente inclinado, radar y torreta. */
function patrullera(b: RigBuilder, k: MeshKit): Extras {
  const L = 24;
  k.use("cascoOscuro");
  hull(k, L, 5.8, 1.7, 1.3, 0.42);
  k.use("chapa");
  k.prism([[0, 0]].concat([[2.9, 0], [2.9, 0.12], [-2.9, 0.12], [-2.9, 0]]).slice(1) as [number, number][], 0.01);
  k.at([0, 1.58, 2.4], O, () => k.box(5.7, 0.14, L * 0.72, 0.03));
  k.at([0, 1.66, -7.8], [Math.PI / 2, 0, 0], () => k.prism([[-2.7, 1.8], [2.7, 1.8], [1.5, -2], [0, -4.4], [-1.5, -2]], 0.14));
  k.use("casco");
  k.at([0, 2.8, 0.2], O, () => k.box(3.9, 2.3, 7, 0.12, [0.8, 0.8]));
  k.at([0, 4.6, 0.7], O, () => k.box(3, 1.4, 4, 0.1, [0.82, 0.76]));
  k.use("optica");
  k.at([0, 4.75, -1.2], [-0.32, 0, 0], () => k.box(2.4, 0.6, 0.06, 0.02));
  k.mirror(() => k.at([1.36, 4.72, 0.4], [0, Math.PI / 2, 0.18], () => k.box(2.4, 0.5, 0.06, 0.02)));
  k.use("franja");
  k.mirror(() => k.at([2.74, 0.95, 5], [0, 0, -0.1], () => k.box(0.05, 0.5, 5, 0.01)));
  k.use("acero");
  k.mirror(() => railing(k, [[2.7, 1.65, -4.5], [2.8, 1.65, -1], [2.8, 1.65, 3], [2.8, 1.65, 7], [2.75, 1.65, 11]], 0.9));
  k.use("metalOscuro");
  k.at([0, 5.3, 1.2], O, () => k.lathe([[0.28, 0], [0.12, 2.6], [0, 2.6]], 10));
  for (const y of [6.4, 7.2]) k.at([0, y, 1.2], O, () => k.box(1.9, 0.06, 0.1, 0.01));
  k.at([0, 1.65, 7.5], O, () => k.clutter(3.6, 5, 14, 0.7, 5));
  k.soot = 0.8;
  k.mirror(() => k.at([1.1, 4.3, 3.9], [0.5, 0, 0], () => k.lathe([[0.32, 0], [0.32, 1], [0.24, 1], [0.24, 0.5], [0, 0.5]], 14)));
  k.soot = 0;
  k.use("luzBlanca");
  k.at([0, 5.4, -0.9], [-Math.PI / 2, 0, 0], () => k.dome(0.16, 0.7, 14));
  const radar = b.part(b.root, [0, 7.95, 1.2], (r) => {
    r.use("casco");
    r.at([0, 7.95, 1.2], O, () => r.box(2.1, 0.26, 0.22, 0.05));
  });
  b.spins.push({ node: radar, axis: "y", speed: 2.6 });
  const giro = b.part(b.root, [0, 1.75, -6.2], (t) => t.at([0, 1.75, -6.2], O, () => {
    t.use("metalOscuro");
    t.lathe([[0, 0], [1.05, 0], [1.05, 0.25], [0.9, 0.3], [0, 0.3]], 24);
    t.use("casco");
    t.at([0, 0.85, 0.1], O, () => t.box(1.5, 1.1, 1.9, 0.08, [0.66, 0.7]));
  }));
  const canon = b.part(giro, [0, 2.75, -6.7], (g) => {
    g.use("metalOscuro");
    g.mirror(() => g.at([0.2, 2.75, -7.9], O, () => g.lathe([[0, -1.6], [0.07, -1.6], [0.07, -1.25], [0.05, -1.2], [0.06, 1.2], [0, 1.2]], 10, "z")));
  });
  for (const s of [1, -1]) b.motores.push({ nodo: b.node(b.root, [s * 1.2, -0.3, L / 2]), radio: 0.4, vertical: false });
  return { radio: 9, boca: b.node(canon, [0, 2.75, -9.6]), torreta: { giro, canon } };
}

/** Barcaza cisterna: tres tanques, tuberías y una caseta donde siempre hay luz. */
function cisterna(b: RigBuilder, k: MeshKit): Extras {
  const L = 46;
  k.use("oxido");
  hull(k, L, 11, 2, 2.4, 0.2);
  k.use("chapa");
  k.at([0, 1.92, 1.6], O, () => k.box(10.8, 0.16, L * 0.86, 0.04));
  for (let i = 0; i < 3; i++) {
    const z = -12.5 + i * 10.2;
    k.use(i === 1 ? "franja" : "blanco");
    k.at([0, 4.3, z], O, () => k.lathe([[0, -4.8], [1.4, -4.6], [2.2, -4], [2.45, -3.2], [2.45, 3.2], [2.2, 4], [1.4, 4.6], [0, 4.8]], 34, "z"));
    k.use("metalOscuro");
    for (const dz of [-2.8, 0, 2.8]) {
      k.at([0, 4.3, z + dz], O, () => k.lathe([[2.46, -0.12], [2.54, -0.12], [2.54, 0.12], [2.46, 0.12]], 34, "z"));
      k.mirror(() => k.at([1.9, 2.6, z + dz], [0, 0, 0.5], () => k.box(0.3, 2, 0.4, 0.04)));
    }
    k.use("aviso");
    k.at([0, 6.75, z], O, () => {
      k.lathe([[0, 0], [0.55, 0], [0.55, 0.35], [0.4, 0.45], [0, 0.45]], 18);
      k.at([0, 0.62, 0], O, () => k.tube(Array.from({ length: 14 }, (_, n) => [Math.cos(n * 0.449) * 0.34, 0, Math.sin(n * 0.449) * 0.34] as P3), 0.035, 6, true));
    });
    k.use("acero");
    railing(k, [[-0.7, 6.72, z - 3.4], [-0.7, 6.72, z], [-0.7, 6.72, z + 3.4]], 0.9);
  }
  k.use("cobre");
  k.mirror(() => k.tube([[3.4, 2.3, -17], [3.4, 2.3, 13], [3.4, 3.4, 14], [1.2, 3.4, 14.6]], 0.16, 10));
  k.use("casco");
  k.at([0, 4, 18], O, () => k.box(8, 4, 5.4, 0.12, [0.94, 0.94]));
  k.at([0, 7, 17.6], O, () => k.box(6, 2.2, 4, 0.1, [0.9, 0.86]));
  k.use("ventana");
  k.at([0, 7.15, 15.68], [-0.09, 0, 0], () => k.box(4.8, 0.8, 0.08, 0.02));
  k.mirror(() => { for (let i = 0; i < 3; i++) k.at([3.95, 4.5, 16.4 + i * 1.5], O, () => k.box(0.1, 0.7, 0.8, 0.02)); });
  k.soot = 1;
  k.use("franja");
  k.at([0, 8, 19.4], O, () => k.lathe([[0.8, 0], [0.7, 2.6], [0.58, 2.6], [0.58, 1.6], [0, 1.6]], 20));
  k.soot = 0;
  k.use("goma");
  k.mirror(() => { for (let i = 0; i < 7; i++) k.at([5.75, 0.95, -12 + i * 5], [0, 0, Math.PI / 2], () => k.lathe([[0.3, -0.16], [0.62, -0.16], [0.66, 0], [0.62, 0.16], [0.3, 0.16], [0.3, -0.16]], 16)); });
  b.lamp(k, [0, 8.15, 16.2], "luzAmbar", 0.18);
  b.motores.push({ nodo: b.node(b.root, [0, -1, L / 2]), radio: 0.7, vertical: false });
  return { radio: 17, boca: b.node(b.root, [0, 9, 16]) };
}

const BUILD: Record<EnemyKind, { draw: (b: RigBuilder, k: MeshKit) => Extras; livery: Livery }> = {
  caza: { draw: caza, livery: HOSTILE }, enjambre: { draw: enjambre, livery: HOSTILE }, mensajero: { draw: mensajero, livery: COURIER },
  patrullera: { draw: patrullera, livery: PATROL }, cisterna: { draw: cisterna, livery: TANKER },
};

/** Vehículos ajenos. Miran hacia -Z; los barcos tienen el agua en y = 0. */
export function buildEnemy(tipo: EnemyKind): EnemyRig {
  const { draw, livery } = BUILD[tipo];
  const mats = new MaterialSet(droneFinishes(livery));
  const b = new RigBuilder(mats);
  let x!: Extras;
  b.part(b.root, O, (k) => {
    x = draw(b, k);
  });
  const boat = tipo === "patrullera" || tipo === "cisterna";
  let thrust = boat ? 1 : 0.6;
  return {
    root: b.root, tipo, radio: x.radio, motores: b.motores, boca: x.boca,
    apuntar(giro, elevacion) {
      if (!x.torreta) return;
      x.torreta.giro.rotation.y = giro;
      x.torreta.canon.rotation.x = clamp(elevacion, -0.1, 1.35);
    },
    setDamage(d) {
      mats.damage(clamp(d, 0, 1));
      for (const c of b.covers) c.node.visible = d < c.limit;
    },
    setThrust(t) {
      thrust = t;
      mats.heat(t);
    },
    update: (dt) => b.spin(dt, boat ? 1 : 0.3 + thrust * 0.7),
    dispose: () => b.dispose(),
  };
}
