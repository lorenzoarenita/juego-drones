import * as THREE from "three";
import type { WeaponId } from "../../shared/types.ts";
import { MaterialSet } from "./finishes.ts";
import { MeshKit, type P2, type P3 } from "./kit.ts";

export interface MissileRig {
  root: THREE.Group;
  /** Salida del motor: el chorro sale hacia su +Z. */
  motor: THREE.Object3D;
  largo: number;
}

const O: P3 = [0, 0, 0];

interface Shape {
  r: number;
  largo: number;
  draw: (k: MeshKit, r: number, l: number) => void;
}

/** Aletas en cruz: perfil en planta (separación del eje, posición en z). */
function fins(k: MeshKit, n: number, outline: P2[], thick: number, turn = Math.PI / 4): void {
  for (let i = 0; i < n; i++) k.at(O, [0, 0, turn + (i / n) * Math.PI * 2], () => k.at(O, [Math.PI / 2, 0, 0], () => k.prism(outline, thick)));
}

function body(k: MeshKit, r: number, l: number, nose: P2[]): void {
  k.use("blanco");
  k.lathe([...nose, [r, l * 0.44], [r * 0.9, l * 0.5]], 22, "z");
  k.use("tobera");
  k.soot = 1;
  k.lathe([[r * 0.9, l * 0.49], [r * 0.72, l * 0.515], [r * 0.62, l * 0.515], [r * 0.4, l * 0.45], [0, l * 0.45]], 18, "z");
  k.soot = 0;
}

const band = (k: MeshKit, r: number, z: number, w: number): void => k.lathe([[r, z - w], [r * 1.03, z - w * 0.8], [r * 1.03, z + w * 0.8], [r, z + w]], 22, "z");

const SHAPES: Record<WeaponId, Shape> = {
  avispa: {
    r: 0.063, largo: 1.45, draw: (k, r, l) => {
      body(k, r, l, [[r * 0.62, -l * 0.47], [r, -l * 0.42]]);
      k.use("optica");
      k.at([0, 0, -l * 0.47], [-Math.PI / 2, 0, 0], () => k.dome(r * 0.62, 1, 16));
      k.use("franja");
      band(k, r, -l * 0.3, 0.02);
      k.use("cascoOscuro");
      fins(k, 4, [[r * 0.9, -l * 0.36], [r * 2.4, -l * 0.3], [r * 2.4, -l * 0.27], [r * 0.9, -l * 0.27]], 0.008);
      fins(k, 4, [[r * 0.9, l * 0.24], [r * 3.2, l * 0.4], [r * 3.2, l * 0.48], [r * 0.9, l * 0.48]], 0.01);
    },
  },
  arpon: {
    r: 0.09, largo: 2.25, draw: (k, r, l) => {
      body(k, r, l, [[0, -l * 0.5], [r * 0.3, -l * 0.46], [r * 0.68, -l * 0.4], [r * 0.95, -l * 0.33], [r, -l * 0.3]]);
      k.use("fibra");
      k.lathe([[0, -l * 0.503], [r * 0.32, -l * 0.46], [r * 0.7, -l * 0.4], [r * 0.9, -l * 0.35]], 22, "z");
      k.use("aviso");
      band(k, r, -l * 0.22, 0.025);
      band(k, r, l * 0.05, 0.018);
      k.use("cascoOscuro");
      fins(k, 4, [[r * 0.9, -l * 0.05], [r * 2.8, l * 0.09], [r * 2.8, l * 0.12], [r * 0.9, l * 0.14]], 0.01);
      fins(k, 4, [[r * 0.9, l * 0.36], [r * 2.6, l * 0.43], [r * 2.6, l * 0.49], [r * 0.9, l * 0.48]], 0.012);
      k.use("acero");
      k.at([0, r, -l * 0.02], O, () => k.box(0.025, 0.03, l * 0.5, 0.006));
    },
  },
  martillo: {
    r: 0.13, largo: 1.85, draw: (k, r, l) => {
      body(k, r, l, [[r * 0.55, -l * 0.49], [r * 0.9, -l * 0.42], [r, -l * 0.36]]);
      k.use("optica");
      k.at([0, 0, -l * 0.485], [-Math.PI / 2, 0, 0], () => k.dome(r * 0.55, 0.8, 18));
      k.use("franja");
      band(k, r, -l * 0.24, 0.05);
      k.use("cascoOscuro");
      fins(k, 4, [[r * 0.9, l * 0.02], [r * 2.3, l * 0.2], [r * 2.3, l * 0.34], [r * 0.9, l * 0.36]], 0.018, 0);
      fins(k, 4, [[r * 0.9, l * 0.38], [r * 1.9, l * 0.42], [r * 1.9, l * 0.49], [r * 0.9, l * 0.49]], 0.014);
      k.use("acero");
      for (let i = 0; i < 8; i++) k.at([Math.cos(i * 0.785) * r, Math.sin(i * 0.785) * r, -l * 0.1], O, () => k.box(0.016, 0.016, 0.05, 0.004));
    },
  },
  sirena: {
    r: 0.105, largo: 2.5, draw: (k, r, l) => {
      body(k, r, l, [[0, -l * 0.5], [r * 0.5, -l * 0.43], [r * 0.88, -l * 0.35], [r, -l * 0.28]]);
      k.use("cobre");
      k.lathe([[0, -l * 0.502], [r * 0.52, -l * 0.43], [r * 0.7, -l * 0.39]], 22, "z");
      for (let i = 0; i < 4; i++) band(k, r * 1.01, -l * 0.24 + i * 0.05, 0.008);
      k.use("luzVerde");
      band(k, r, -l * 0.04, 0.006);
      k.use("cascoOscuro");
      fins(k, 4, [[r * 0.9, -l * 0.14], [r * 3.1, l * 0.1], [r * 3.1, l * 0.13], [r * 0.9, l * 0.13]], 0.012);
      fins(k, 4, [[r * 0.9, l * 0.38], [r * 2.2, l * 0.42], [r * 2.2, l * 0.49], [r * 0.9, l * 0.49]], 0.012);
    },
  },
  cerilla: {
    r: 0.042, largo: 1.05, draw: (k, r, l) => {
      body(k, r, l, [[r, -l * 0.3]]);
      k.use("franja");
      k.lathe([[0, -l * 0.5], [r * 0.7, -l * 0.46], [r * 1.12, -l * 0.38], [r * 1.12, -l * 0.31], [r, -l * 0.29]], 18, "z");
      k.use("acero");
      fins(k, 3, [[r * 0.9, l * 0.4], [r * 2.4, l * 0.45], [r * 2.4, l * 0.5], [r * 0.9, l * 0.5]], 0.006);
    },
  },
};

const prototypes = new Map<WeaponId, THREE.Group>();
let mats: MaterialSet | null = null;

/** Los misiles comparten malla y material: lanzar uno no crea nada nuevo en la tarjeta. */
export function buildMissile(id: WeaponId): MissileRig {
  const s = SHAPES[id];
  let proto = prototypes.get(id);
  if (!proto) {
    mats ??= new MaterialSet();
    const k = new MeshKit(mats);
    s.draw(k, s.r, s.largo);
    proto = k.build();
    prototypes.set(id, proto);
  }
  const root = proto.clone(true);
  const motor = new THREE.Object3D();
  motor.position.z = s.largo * 0.515;
  root.add(motor);
  return { root, motor, largo: s.largo };
}

/** Cuelga las armas en los anclajes. Devuelve cada misil para poder soltarlo. */
export function equip(anclajes: THREE.Object3D[], armas: (WeaponId | null)[]): (MissileRig | null)[] {
  return anclajes.map((a, i) => {
    a.clear();
    const id = armas[i];
    if (!id) return null;
    const m = buildMissile(id);
    m.root.position.y = -SHAPES[id].r * 1.05;
    a.add(m.root);
    return m;
  });
}
