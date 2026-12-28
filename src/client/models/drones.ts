import * as THREE from "three";
import type { DroneModelId } from "../../shared/types.ts";
import { clamp, smoothstep } from "../../shared/noise.ts";
import { droneFinishes, LIVERIES, MaterialSet } from "./finishes.ts";
import type { MeshKit, P3, WingStation } from "./kit.ts";
import { RigBuilder, type Motor } from "./rig.ts";

export interface DroneRig {
  root: THREE.Group;
  modelo: DroneModelId;
  /** Distancia del centro a los patines. */
  suelo: number;
  /** Radio de choque. */
  radio: number;
  /** Caja que lo envuelve, en su propio espacio. */
  caja: THREE.Box3;
  motores: Motor[];
  anclajes: THREE.Object3D[];
  /** Punto de vista de la cabina. */
  ojo: THREE.Object3D;
  /** Piezas de primer nivel, para la sala de muestra. */
  parts: THREE.Object3D[];
  /** 0 vuelo vertical, 1 vuelo de avión. */
  setTransition(t: number): void;
  /** De -1 a 1: morro arriba, alabeo a la derecha, guiñada a la derecha. */
  setSurfaces(pitch: number, roll: number, yaw: number): void;
  /** 1 tren abajo. */
  setGear(t: number): void;
  /** 1 bodega abierta. */
  setBays(t: number): void;
  setThrust(t: number): void;
  /** 0 intacto, 1 destrozado. */
  setDamage(d: number): void;
  setLights(on: boolean): void;
  update(dt: number): void;
  dispose(): void;
}

const O: P3 = [0, 0, 0];

interface Plan {
  suelo: number;
  ojo: P3;
  /** Compuertas de bodega: el resto de puertas son de los ventiladores. */
  bodega: { node: THREE.Group; axis: "x" | "y" | "z"; angle: number }[];
}

type Blueprint = (b: RigBuilder, k: MeshKit) => Plan;

const side = (s: number, st: WingStation[]): WingStation[] => st.map((w) => ({ ...w, p: [w.p[0] * s, w.p[1], w.p[2]] as P3 }));

function navLights(b: RigBuilder, k: MeshKit, x: number, y: number, z: number, tail: P3): void {
  b.lamp(k, [x, y, z], "luzVerde", 0.05, [0, 0, -Math.PI / 2]);
  b.lamp(k, [-x, y, z], "luzRoja", 0.05, [0, 0, Math.PI / 2]);
  b.lamp(k, tail, "luzBlanca", 0.045);
}

function whip(k: MeshKit, p: P3, h: number): void {
  k.use("metalOscuro");
  k.at(p, [-0.35, 0, 0], () => k.lathe([[0.03, 0], [0.022, 0.06], [0.006, 0.08], [0.004, h], [0, h]], 6));
}

const vencejo: Blueprint = (b, k) => {
  k.use("casco");
  k.loft([
    { z: -3.25, w: 0.12, h: 0.1, y: -0.08, n: 2 }, { z: -2.85, w: 0.64, h: 0.46, y: -0.06, n: 2.3 }, { z: -2.05, w: 1, h: 0.84, n: 2.9 }, { z: -1, w: 1.22, h: 1.04, y: 0.04, n: 3.4 },
    { z: 0.3, w: 1.26, h: 1.08, y: 0.06, n: 3.4 }, { z: 1.5, w: 1.02, h: 0.88, y: 0.1, n: 3 }, { z: 2.6, w: 0.62, h: 0.54, y: 0.16, n: 2.4 }, { z: 3.3, w: 0.3, h: 0.28, y: 0.2, n: 2 },
  ]);
  k.use("cascoOscuro");
  k.loft([{ z: -1, w: 0.3, h: 0.2, y: 0.5 }, { z: -0.2, w: 0.56, h: 0.5, y: 0.6, n: 3 }, { z: 1.4, w: 0.46, h: 0.44, y: 0.54, n: 3 }, { z: 2.9, w: 0.14, h: 0.14, y: 0.4 }], 18);
  k.use("optica");
  k.loft([{ z: -2.75, w: 0.12, h: 0.06, y: 0.16 }, { z: -2.3, w: 0.56, h: 0.36, y: 0.3 }, { z: -1.7, w: 0.68, h: 0.44, y: 0.42 }, { z: -1.05, w: 0.46, h: 0.3, y: 0.52 }], 22);
  k.use("franja");
  k.at([0, 0.02, -1.62], O, () => k.loft([{ z: -0.09, w: 1.115, h: 0.97, n: 3.1 }, { z: 0.09, w: 1.17, h: 1, n: 3.2 }], 30, false));
  k.mirror(() => {
    k.use("metalOscuro");
    k.at([0.6, 0.12, -0.72], [0, -0.12, 0], () => k.box(0.3, 0.5, 0.9, 0.05, [0.7, 0.9]));
    k.shade = 0.9;
    k.at([0.63, 0.12, -1.18], [0, -0.12, 0], () => k.box(0.2, 0.36, 0.04, 0.01));
    k.shade = 0;
    k.use("cascoOscuro");
    k.at([0.36, 0.54, 1.1], [0, 0, -0.5], () => { for (let i = 0; i < 5; i++) k.at([0, 0, i * 0.12], [0.5, 0, 0], () => k.box(0.24, 0.02, 0.1, 0.004)); });
  });
  for (const s of [1, -1]) {
    b.wingWithFlap(b.root, k, side(s, [{ p: [0.5, 0.4, -0.7], c: 1.75, t: 0.14 }, { p: [1.9, 0.46, -0.42], c: 1.35, t: 0.13 }, { p: [3.28, 0.54, -0.12], c: 1.05, t: 0.12 }]), { roll: -0.45 * s, pitch: -0.1 });
    b.wingWithFlap(b.root, k, side(s, [{ p: [0.16, 0.3, 1.95], c: 1.1, t: 0.1 }, { p: [1.3, 1.4, 2.8], c: 0.6, t: 0.09 }]), { pitch: -0.4, yaw: 0.35 * s }, "casco", 0.66);
    b.jet(b.root, [s * 3.62, 0.56, 0.26], 0.38, 2.3, true);
    b.leg([s * 0.42, -0.36, 0.95], -1.25, 1);
    b.pylon(b.root, k, [s * 1.35, 0.36, 0.2]);
    b.pylon(b.root, k, [s * 2.35, 0.42, 0.24]);
    b.hatch(k, [s * 0.6, 0.02, 0.55], s, 0.62, 0.36, s > 0 ? 0.3 : 0.62);
  }
  b.leg([0, -0.4, -1.75], -1.25, -1);
  b.turret(b.root, [0, -0.4, -2.2], 0.19);
  navLights(b, k, 4.04, 0.56, 0.1, [0, 0.42, 3.05]);
  whip(k, [0.12, 0.84, 0.5], 0.7);
  return { suelo: 1.25, ojo: [0, 0.62, -1.35], bodega: [] };
};

const libelula: Blueprint = (b, k) => {
  k.use("casco");
  k.loft([
    { z: -2.5, w: 0.2, h: 0.18, y: -0.05 }, { z: -2.1, w: 0.62, h: 0.52, y: 0, n: 2.4 }, { z: -1.45, w: 0.78, h: 0.72, y: 0.04, n: 2.8 }, { z: -0.7, w: 0.66, h: 0.8, y: 0.08, n: 3 },
    { z: 0.15, w: 0.46, h: 0.54, y: 0.1, n: 2.6 }, { z: 1.1, w: 0.26, h: 0.3, y: 0.12 }, { z: 2.3, w: 0.2, h: 0.22, y: 0.16 }, { z: 3.2, w: 0.1, h: 0.1, y: 0.2 },
  ]);
  // Cabeza de insecto: dos ojos ópticos facetados.
  k.mirror(() => {
    k.at([0.27, 0.12, -2.05], [0.25, 0, -0.9], () => {
      k.use("cascoOscuro");
      k.lathe([[0.27, -0.12], [0.3, 0], [0.26, 0.04]], 20);
      k.use("optica");
      k.dome(0.26, 0.95, 20);
    });
    k.use("fibra");
    k.tube([[0.16, -0.22, -2.2], [0.24, -0.34, -2.6], [0.2, -0.32, -2.95]], 0.022, 7);
  });
  k.use("cascoOscuro");
  for (let i = 0; i < 7; i++) k.at([0, 0.12 + i * 0.012, 0.75 + i * 0.3], O, () => k.lathe([[0.15 - i * 0.012, -0.05], [0.185 - i * 0.013, -0.03], [0.185 - i * 0.013, 0.05], [0.15 - i * 0.012, 0.07]], 16, "z"));
  k.use("franja");
  k.at([0, 0.47, -0.95], [0.08, 0, 0], () => k.box(0.24, 0.1, 1.5, 0.03, [0.5, 0.8]));
  for (const s of [1, -1]) {
    b.wingWithFlap(b.root, k, side(s, [{ p: [0.3, 0.3, -0.72], c: 0.75, t: 0.09 }, { p: [1.6, 0.52, -1.2], c: 0.6, t: 0.07 }, { p: [2.95, 0.78, -1.82], c: 0.26, t: 0.06 }]), { roll: -0.55 * s, pitch: 0.4 });
    b.wingWithFlap(b.root, k, side(s, [{ p: [0.26, 0.16, 0.02], c: 0.8, t: 0.09 }, { p: [1.5, 0.02, 0.42], c: 0.62, t: 0.07 }, { p: [2.6, -0.12, 0.95], c: 0.28, t: 0.06 }]), { roll: -0.5 * s, pitch: -0.45 });
    b.wingWithFlap(b.root, k, side(s, [{ p: [0.04, 0.2, 2.35], c: 0.6, t: 0.08 }, { p: [0.62, 0.72, 2.85], c: 0.3, t: 0.07 }]), { pitch: -0.4, yaw: 0.4 * s }, "franja", 0.62);
    for (const [y, z] of [[0.3, -0.95], [-0.12, 0.35]] as const) {
      k.use("metalOscuro");
      k.tube([[s * 0.28, y, z], [s * 0.66, y, z]], 0.07, 10);
      b.jet(b.root, [s * 0.8, y, z], 0.2, 1.15, true, "cascoOscuro");
    }
    b.leg([s * 0.24, -0.26, 0.05], -1, 1, 0.12);
    b.pylon(b.root, k, [s * 1.35, 0.44, -0.85], 0.14, 0.6);
    b.pylon(b.root, k, [s * 1.75, 0, 0.78], 0.12, 0.6);
  }
  b.leg([0, -0.28, -1.5], -1, -1, 0.12);
  b.hatch(k, [0.345, 0.1, -1.25], 1, 0.42, 0.26, 0.35);
  navLights(b, k, 2.98, 0.79, -1.68, [0, 0.25, 3.1]);
  return { suelo: 1, ojo: [0, 0.52, -1.7], bodega: [] };
};

const martin: Blueprint = (b, k) => {
  k.use("casco");
  k.loft([
    { z: -3.4, w: 0.14, h: 0.12, y: 0 }, { z: -2.9, w: 0.56, h: 0.5, y: 0, n: 2.2 }, { z: -2, w: 0.8, h: 0.78, y: 0.02, n: 2.4 }, { z: -0.6, w: 0.82, h: 0.84, y: 0.05, n: 2.5 },
    { z: 1, w: 0.86, h: 0.8, y: 0.06, n: 2.7 }, { z: 2.1, w: 0.7, h: 0.6, y: 0.08, n: 2.7 },
  ]);
  k.use("cascoOscuro");
  k.loft([{ z: -0.9, w: 0.2, h: 0.1, y: 0.44 }, { z: -0.2, w: 0.5, h: 0.52, y: 0.56, n: 2.6 }, { z: 1.3, w: 0.54, h: 0.54, y: 0.52, n: 2.8 }, { z: 2.3, w: 0.4, h: 0.36, y: 0.42 }], 20);
  k.shade = 0.9;
  k.at([0, 0.62, -0.42], [-0.35, 0, 0], () => k.box(0.36, 0.26, 0.03, 0.01));
  k.shade = 0;
  k.use("optica");
  k.loft([{ z: -3.05, w: 0.1, h: 0.05, y: 0.18 }, { z: -2.6, w: 0.42, h: 0.28, y: 0.26 }, { z: -2, w: 0.44, h: 0.3, y: 0.34 }, { z: -1.5, w: 0.2, h: 0.12, y: 0.42 }], 18);
  b.liftFan(b.root, k, [0, 0.02, -1.15], 0.33, 0.86);
  for (const s of [1, -1]) {
    b.wingWithFlap(b.root, k, side(s, [{ p: [0.36, 0.2, 0.35], c: 1.25, t: 0.13 }, { p: [2.6, 0.24, 0.75], c: 0.86, t: 0.12 }, { p: [5.5, 0.42, 1.35], c: 0.42, t: 0.1 }]), { roll: -0.45 * s, pitch: -0.18 });
    b.wingWithFlap(b.root, k, side(s, [{ p: [5.48, 0.42, 1.36], c: 0.42, t: 0.09 }, { p: [5.66, 1.12, 1.78], c: 0.24, t: 0.08 }]), { yaw: 0.4 }, "franja", 0.6);
    b.wingWithFlap(b.root, k, side(s, [{ p: [0.3, 0.12, -2.45], c: 0.6, t: 0.1 }, { p: [1.42, 0.2, -2.12], c: 0.32, t: 0.09 }]), { pitch: 0.5 }, "franja", 0.35);
    b.jet(b.root, [s * 0.36, 0.1, 2.35], 0.24, 1.25, true, "cascoOscuro");
    b.leg([s * 0.36, -0.28, 1.25], -1.1, -1, 0.16);
    b.pylon(b.root, k, [s * 1.7, 0.16, 0.95], 0.16, 0.8);
  }
  b.leg([0, -0.3, -2.1], -1.1, 1, 0.14);
  b.turret(b.root, [0, -0.36, -2.72], 0.27);
  // Barquilla lateral de escucha con rejilla de antenas.
  k.use("franja");
  k.at([0, -0.44, 0.1], O, () => k.loft([{ z: -0.9, w: 0.08, h: 0.08 }, { z: -0.6, w: 0.32, h: 0.24, n: 3 }, { z: 0.7, w: 0.32, h: 0.24, n: 3 }, { z: 1, w: 0.1, h: 0.1 }], 16));
  k.use("fibra");
  for (let i = 0; i < 6; i++) k.at([0, -0.6, -0.45 + i * 0.2], O, () => k.box(0.03, 0.14, 0.05, 0.006));
  b.hatch(k, [0.415, 0, 0.1], 1, 0.6, 0.32, 0.4);
  navLights(b, k, 5.62, 0.8, 1.62, [0, 0.72, 1.5]);
  whip(k, [0, 0.8, 0.7], 0.5);
  return { suelo: 1.1, ojo: [0, 0.6, -2.1], bodega: [] };
};

const manta: Blueprint = (b, k) => {
  const body: WingStation[] = [
    { p: [0, 0.06, -2.7], c: 4.5, t: 0.21 }, { p: [0.62, 0.05, -2.2], c: 4.1, t: 0.2 }, { p: [1.3, 0.02, -1.35], c: 3.25, t: 0.15 }, { p: [2.1, 0, -0.55], c: 2.25, t: 0.115 }, { p: [3.2, -0.02, 0.45], c: 1.4, t: 0.1 }, { p: [4.75, -0.06, 1.85], c: 0.62, t: 0.09 },
  ];
  for (const s of [1, -1]) {
    k.use("casco");
    k.wing(side(s, body.slice(0, 4)));
    b.wingWithFlap(b.root, k, side(s, body.slice(3)), { roll: -0.5 * s, pitch: -0.4, yaw: 0.25 * s }, "casco", 0.7);
    // Tomas de aire enterradas y salidas planas para esconder el calor.
    k.use("cascoOscuro");
    k.at([s * 0.72, 0.5, -0.55], [0.1, 0, s * -0.12], () => k.loft([{ z: -0.55, w: 0.66, h: 0.2, n: 4 }, { z: 0.2, w: 0.72, h: 0.3, n: 3.4 }, { z: 1.5, w: 0.52, h: 0.08, y: -0.16, n: 3 }], 22));
    k.shade = 1;
    k.at([s * 0.72, 0.5, -1.14], [0, 0, s * -0.12], () => k.box(0.54, 0.12, 0.04, 0.01));
    k.shade = 0;
    b.jet(b.root, [s * 0.62, 0.08, 1.42], 0.25, 0.95, true, "cascoOscuro");
    b.liftFan(b.root, k, [s * 1.62, 0.02, 0.32], 0.4, 0.34);
    b.leg([s * 0.95, -0.2, 0.6], -0.98, -1, 0.16);
    k.use("franja");
    k.at([s * 0.86, 0.42, 0.7], [-0.1, s * -0.3, s * -0.2], () => k.box(0.05, 0.02, 1.2, 0.006));
  }
  k.use("optica");
  k.loft([{ z: -2.25, w: 0.12, h: 0.05, y: 0.26 }, { z: -1.75, w: 0.62, h: 0.32, y: 0.4 }, { z: -1.1, w: 0.7, h: 0.36, y: 0.48 }, { z: -0.35, w: 0.3, h: 0.12, y: 0.54 }], 22);
  b.leg([0, -0.22, -1.5], -0.98, 1, 0.14);
  // Bodega interna: lanzador, cables y compuertas en diente de sierra.
  k.shade = 0.5;
  k.use("metalOscuro");
  k.at([0, -0.24, -0.2], O, () => k.box(0.98, 0.3, 2, 0.02));
  k.shade = 0;
  const bodega: Plan["bodega"] = [];
  for (const s of [1, -1]) {
    const node = b.part(b.root, [s * 0.54, -0.42, -0.2], (d) => {
      d.use("casco");
      d.at([s * 0.27, -0.425, -0.2], [0, 0, 0], () => d.at(O, [Math.PI / 2, 0, 0], () => d.prism([[-0.26, -1.06], [0, -1.16], [0.26, -1.06], [0.26, 1.06], [0, 1.16], [-0.26, 1.06]], 0.04)));
    });
    bodega.push({ node, axis: "z", angle: s * 1.75 });
    for (const z of [-0.65, 0.35]) b.anclajes.push(b.node(b.root, [s * 0.25, -0.34, z]));
  }
  b.hatch(k, [0.98, 0.02, 1.35], 1, 0.4, 0.12, 0.4);
  navLights(b, k, 4.78, -0.05, 2.1, [0, 0.12, 1.85]);
  return { suelo: 0.98, ojo: [0, 0.68, -1.3], bodega };
};

const alcatraz: Blueprint = (b, k) => {
  k.use("casco");
  k.loft([
    { z: -3.1, w: 0.5, h: 0.44, y: -0.12, n: 3 }, { z: -2.6, w: 0.92, h: 0.84, y: -0.06, n: 4 }, { z: -1.5, w: 1.24, h: 1.24, y: 0.04, n: 5 }, { z: 0.2, w: 1.34, h: 1.36, y: 0.08, n: 5 }, { z: 1.4, w: 1.1, h: 1.04, y: 0.12, n: 4 }, { z: 2, w: 0.6, h: 0.56, y: 0.16, n: 3 },
  ], 32);
  // Placas atornilladas, separadas del casco.
  for (const s of [1, -1]) {
    for (const [z, len, h] of [[-1.9, 0.95, 0.72], [-0.75, 1.15, 0.86], [0.55, 1.15, 0.86]] as const) {
      k.use("cascoOscuro");
      k.at([s * 0.7, -0.04, z], [0, 0, s * 0.03], () => k.box(0.07, h, len, 0.02));
      k.use("acero");
      for (let i = 0; i < 4; i++) for (const y of [-1, 1]) k.at([s * 0.745, -0.04 + y * h * 0.41, z + (i / 3 - 0.5) * len * 0.82], [0, 0, (-s * Math.PI) / 2], () => k.lathe([[0.024, 0], [0.024, 0.014], [0.014, 0.024], [0, 0.024]], 6));
    }
    k.use("casco");
    // Vigas de cola: motor delante, timón detrás.
    k.at([s * 1.95, 0.24, 0], O, () => k.loft([{ z: -0.2, w: 0.5, h: 0.52, n: 3 }, { z: 1.2, w: 0.42, h: 0.44, n: 3 }, { z: 2.8, w: 0.26, h: 0.3, n: 2.8 }, { z: 3.8, w: 0.14, h: 0.2 }], 20));
    b.jet(b.root, [s * 1.95, 0.24, -0.95], 0.44, 2, true);
    b.wingWithFlap(b.root, k, side(s, [{ p: [0.5, 0.36, -0.75], c: 1.75, t: 0.17 }, { p: [1.95, 0.38, -0.45], c: 1.5, t: 0.17 }, { p: [4.35, 0.52, -0.1], c: 1.05, t: 0.15 }]), { roll: -0.45 * s, pitch: -0.1 });
    b.wingWithFlap(b.root, k, side(s, [{ p: [1.95, 0.34, 2.75], c: 1, t: 0.1 }, { p: [2.02, 1.72, 3.2], c: 0.62, t: 0.09 }]), { yaw: 0.45 }, "casco", 0.62);
    b.leg([s * 1.95, 0, 0.55], -1.45, 1, 0.3);
    for (const x of [1.18, 2.62, 3.2, 3.78]) b.pylon(b.root, k, [s * x, 0.24 + x * 0.03, 0.3], 0.22, 1);
    b.hatch(k, [s * 0.56, 0.24, 1.25], s, 0.5, 0.36, s > 0 ? 0.35 : 0.6);
  }
  b.wingWithFlap(b.root, k, [{ p: [-1.95, 0.42, 3.05], c: 0.75, t: 0.1 }, { p: [1.95, 0.42, 3.05], c: 0.75, t: 0.1 }], { pitch: -0.45 }, "casco", 0.6);
  // Visor blindado: tres rendijas, nada de burbuja.
  k.use("cascoOscuro");
  k.at([0, 0.7, -1.75], [0.42, 0, 0], () => k.box(0.78, 0.4, 0.9, 0.06, [0.72, 0.8]));
  k.use("optica");
  k.at([0, 0.72, -2.2], [0.72, 0, 0], () => k.box(0.6, 0.12, 0.04, 0.02));
  k.mirror(() => k.at([0.37, 0.78, -1.72], [0.42, Math.PI / 2, 0], () => k.box(0.5, 0.1, 0.05, 0.02)));
  const gun = b.turret(b.root, [0, -0.58, -2.35], 0.26);
  const barrels = b.part(gun, [0, -0.76, -2.6], (g) => {
    g.use("metalOscuro");
    for (let i = 0; i < 3; i++) g.at([Math.cos(i * 2.09) * 0.05, -0.98 + Math.sin(i * 2.09) * 0.05, -2.95], O, () => g.lathe([[0, -0.45], [0.026, -0.45], [0.026, 0.4], [0, 0.4]], 8, "z"));
    g.at([0, -0.98, -3.2], O, () => g.lathe([[0.03, -0.03], [0.085, -0.03], [0.085, 0.03], [0.03, 0.03]], 12, "z"));
  });
  barrels.name = "canon";
  b.leg([0, -0.5, -1.7], -1.45, 1, 0.26);
  k.use("aviso");
  k.at([0, 0.78, 0.2], O, () => k.box(0.6, 0.04, 0.09, 0.01));
  k.use("metalOscuro");
  k.at([0, 0.76, 0.75], O, () => k.clutter(0.8, 1, 9, 0.2, 77));
  navLights(b, k, 4.38, 0.52, 0.35, [0, 0.52, 3.6]);
  whip(k, [0.3, 0.76, 0], 0.9);
  whip(k, [-0.3, 0.76, 0.15], 0.6);
  return { suelo: 1.45, ojo: [0, 0.98, -1.75], bodega: [] };
};

const pelicano: Blueprint = (b, k) => {
  k.use("casco");
  k.loft([
    { z: -3.3, w: 0.8, h: 0.5, y: -0.35, n: 3 }, { z: -2.8, w: 1.4, h: 1.16, y: -0.1, n: 3.6 }, { z: -1.9, w: 1.7, h: 1.6, y: 0.08, n: 4.4 }, { z: 1.6, w: 1.74, h: 1.64, y: 0.1, n: 4.6 }, { z: 2.7, w: 1.4, h: 1.16, y: 0.3, n: 4 }, { z: 3.5, w: 0.7, h: 0.5, y: 0.56, n: 3 },
  ], 32);
  k.use("optica");
  k.loft([{ z: -3.2, w: 0.7, h: 0.12, y: 0.02, n: 3 }, { z: -2.75, w: 1.14, h: 0.44, y: 0.3, n: 3.6 }, { z: -2.15, w: 1.2, h: 0.4, y: 0.66, n: 3.6 }, { z: -1.7, w: 0.9, h: 0.14, y: 0.86, n: 3 }], 24);
  k.use("franja");
  k.mirror(() => k.at([0.865, 0.18, 0], O, () => k.box(0.03, 0.2, 3.4, 0.008)));
  k.use("metalOscuro");
  for (let i = 0; i < 5; i++) k.at([0, 0.09, -1.5 + i * 0.78], O, () => k.loft([{ z: -0.035, w: 1.78, h: 1.69, n: 4.6 }, { z: 0.035, w: 1.78, h: 1.69, n: 4.6 }], 32));
  for (const s of [1, -1]) {
    b.wingWithFlap(b.root, k, side(s, [{ p: [0.8, -0.24, -2.25], c: 1.15, t: 0.15 }, { p: [2.35, -0.2, -2.15], c: 0.95, t: 0.14 }]), { pitch: 0.4, roll: -0.35 * s });
    b.wingWithFlap(b.root, k, side(s, [{ p: [0.76, 0.76, 1.25], c: 1.4, t: 0.15 }, { p: [3.05, 0.9, 1.55], c: 1.05, t: 0.14 }]), { pitch: -0.4, roll: -0.35 * s });
    b.duct(b.root, [s * 3.08, -0.18, -1.72], 0.7, true);
    b.duct(b.root, [s * 3.85, 0.92, 2.05], 0.76, true);
    b.leg([s * 0.7, -0.6, -1.7], -1.32, 1, 0.26);
    b.leg([s * 0.7, -0.6, 1.5], -1.32, -1, 0.26);
    b.pylon(b.root, k, [s * 1.6, -0.3, -1.75], 0.16, 0.7);
    b.hatch(k, [s * 0.86, 0.5, 0.75], s, 0.7, 0.36, s > 0 ? 0.32 : 0.6);
  }
  b.wingWithFlap(b.root, k, [{ p: [0, 0.75, 2.6], c: 1.1, t: 0.1 }, { p: [0, 2.05, 3.2], c: 0.6, t: 0.09 }], { yaw: 0.45 }, "casco", 0.6);
  k.shade = 0.5;
  k.use("metalOscuro");
  k.at([0, -0.4, -0.1], O, () => k.box(1.1, 0.5, 2.5, 0.02));
  k.shade = 0;
  const bodega: Plan["bodega"] = [];
  for (const s of [1, -1]) {
    const node = b.part(b.root, [s * 0.58, -0.715, -0.1], (d) => {
      d.use("aviso");
      d.at([s * 0.29, -0.725, -0.1], O, () => d.box(0.57, 0.05, 2.5, 0.015));
      d.use("metalOscuro");
      for (let i = 0; i < 4; i++) d.at([s * 0.29, -0.69, -1.05 + i * 0.63], O, () => d.box(0.52, 0.03, 0.07, 0.006));
    });
    bodega.push({ node, axis: "z", angle: s * 1.7 });
  }
  k.use("acero");
  k.at([0, 0.94, 0.3], O, () => k.clutter(1, 2, 8, 0.22, 31));
  navLights(b, k, 4.76, 0.92, 2.05, [0, 2.08, 3.45]);
  whip(k, [-0.4, 0.9, -1.2], 0.8);
  return { suelo: 1.32, ojo: [0, 0.95, -2], bodega };
};

const BLUEPRINTS: Record<DroneModelId, Blueprint> = { vencejo, libelula, martin, manta, alcatraz, pelicano };

export interface DroneOptions {
  /** Dibuja costillas y largueros en vez de chapa. */
  esqueleto?: boolean;
  acabados?: MaterialSet;
}

export function buildDrone(modelo: DroneModelId, o: DroneOptions = {}): DroneRig {
  const mats = o.acabados ?? new MaterialSet(droneFinishes(LIVERIES[modelo]));
  const b = new RigBuilder(mats, o.esqueleto ?? false);
  let plan!: Plan;
  b.part(b.root, O, (k) => {
    plan = BLUEPRINTS[modelo](b, k);
  });
  const caja = new THREE.Box3().setFromObject(b.root);
  const size = caja.getSize(new THREE.Vector3());
  let transition = 0;
  let thrust = 0;
  let damage = 0;
  let lights = true;
  let clock = 0;
  const q = new THREE.Quaternion();

  const rig: DroneRig = {
    root: b.root, modelo, suelo: plan.suelo, radio: Math.max(size.x, size.z) * 0.32, caja, motores: b.motores, anclajes: b.anclajes, ojo: b.node(b.root, plan.ojo), parts: b.root.children.slice(),
    setTransition(t) {
      transition = clamp(t, 0, 1);
      // Bascula despacio al principio y al final, como lo haría un motor pesado.
      const a = (1 - smoothstep(0, 1, transition)) * (Math.PI / 2);
      for (const n of b.tilts) n.rotation.x = a;
      const open = 1 - smoothstep(0.72, 0.95, transition);
      for (const d of b.doors) d.node.rotation[d.axis] = d.angle * open;
    },
    setSurfaces(pitch, roll, yaw) {
      for (const f of b.flaps) f.node.quaternion.copy(q.setFromAxisAngle(f.axis, clamp((f.gains.pitch ?? 0) * pitch + (f.gains.roll ?? 0) * roll + (f.gains.yaw ?? 0) * yaw, -0.7, 0.7)));
    },
    setGear(t) {
      const k = smoothstep(0, 1, clamp(t, 0, 1));
      for (const l of b.legs) {
        l.node.rotation.x = (1 - k) * l.angle;
        l.node.visible = k > 0.03;
      }
    },
    setBays(t) {
      for (const d of plan.bodega) d.node.rotation[d.axis] = d.angle * smoothstep(0, 1, clamp(t, 0, 1));
    },
    setThrust(t) {
      thrust = clamp(t, 0, 1.2);
      mats.heat(thrust);
    },
    setDamage(d) {
      damage = clamp(d, 0, 1);
      mats.damage(damage);
      for (const c of b.covers) c.node.visible = damage < c.limit;
    },
    setLights(on) {
      lights = on;
      for (const f of ["luzRoja", "luzVerde"] as const) mats.glow(f, on ? 1 : 0);
    },
    update(dt) {
      clock += dt;
      b.spin(dt, thrust > 0.01 ? 0.35 + thrust * 0.65 : 0);
      const beat = clock % 1.4;
      mats.glow("luzBlanca", lights && (beat < 0.06 || (beat > 0.16 && beat < 0.22)) ? 2.2 : 0);
      if (damage > 0.55) for (const f of ["luzRoja", "luzVerde"] as const) mats.glow(f, lights && Math.sin(clock * 31) + Math.sin(clock * 47) > -0.7 ? 1 : 0.1);
    },
    dispose: () => b.dispose(),
  };
  rig.setTransition(0);
  rig.setGear(1);
  rig.setBays(0);
  return rig;
}
