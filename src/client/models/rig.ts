import * as THREE from "three";
import type { Finish, MaterialSet } from "./finishes.ts";
import { MeshKit, type P2, type P3, type WingStation } from "./kit.ts";

/** Salida de un motor: el chorro sale hacia el +Z de `nodo`. */
export interface Motor {
  nodo: THREE.Object3D;
  radio: number;
  /** Solo trabaja en vuelo vertical. */
  vertical: boolean;
}

export interface FlapGains {
  pitch?: number;
  roll?: number;
  yaw?: number;
}

const ZERO: P3 = [0, 0, 0];

/**
 * Arma una máquina con piezas móviles. Todo se dibuja en coordenadas de la
 * máquina entera, con el morro hacia -Z y la derecha en +X; cada pieza recuerda
 * dónde está su eje.
 */
export class RigBuilder {
  readonly root = new THREE.Group();
  readonly motores: Motor[] = [];
  readonly anclajes: THREE.Object3D[] = [];
  readonly tilts: THREE.Group[] = [];
  readonly flaps: { node: THREE.Group; axis: THREE.Vector3; gains: FlapGains }[] = [];
  readonly legs: { node: THREE.Group; angle: number }[] = [];
  readonly doors: { node: THREE.Group; axis: "x" | "y" | "z"; angle: number }[] = [];
  readonly covers: { node: THREE.Group; limit: number }[] = [];
  readonly spins: { node: THREE.Group; axis: "x" | "y" | "z"; speed: number }[] = [];
  private readonly pivots = new Map<THREE.Object3D, THREE.Vector3>();

  constructor(readonly mats: MaterialSet, readonly bones = false) {
    this.pivots.set(this.root, new THREE.Vector3());
  }

  part(parent: THREE.Object3D, pivot: P3, draw: (k: MeshKit) => void): THREE.Group {
    const g = new THREE.Group();
    this.place(g, parent, pivot);
    const k = new MeshKit(this.mats, this.bones);
    k.at([-pivot[0], -pivot[1], -pivot[2]], ZERO, () => draw(k));
    return k.build(g);
  }

  node(parent: THREE.Object3D, pos: P3, rotX = 0): THREE.Object3D {
    const o = new THREE.Object3D();
    this.place(o, parent, pos);
    o.rotation.x = rotX;
    return o;
  }

  private place(o: THREE.Object3D, parent: THREE.Object3D, pivot: P3): void {
    const p = new THREE.Vector3(...pivot);
    o.position.copy(p).sub(this.pivots.get(parent) ?? new THREE.Vector3());
    this.pivots.set(o, p);
    parent.add(o);
  }

  /** Ala fija con su alerón móvil en el borde de salida. */
  wingWithFlap(parent: THREE.Object3D, k: MeshKit, st: WingStation[], gains: FlapGains, finish: Finish = "casco", cut = 0.76): void {
    k.use(finish);
    k.wing(st, 0, cut);
    const hinge = (s: WingStation): P3 => [s.p[0], s.p[1], s.p[2] + s.c * cut];
    const a = hinge(st[0]);
    const axis = new THREE.Vector3(...hinge(st[st.length - 1])).sub(new THREE.Vector3(...a)).normalize();
    if (Math.abs(axis.x) > 0.3 ? axis.x < 0 : axis.y < 0) axis.negate();
    const node = this.part(parent, a, (f) => {
      f.use("cascoOscuro");
      f.wing(st.map((s) => ({ ...s, p: [s.p[0], s.p[1], s.p[2] + 0.012] as P3 })), cut, 1);
    });
    this.flaps.push({ node, axis, gains });
  }

  private blades(parent: THREE.Object3D, c: P3, r: number, count: number, speed: number): void {
    const node = this.part(parent, c, (k) => k.at(c, ZERO, () => {
      k.use("metalOscuro");
      k.lathe([[0, -r * 0.42], [r * 0.12, -r * 0.34], [r * 0.24, -r * 0.1], [r * 0.24, r * 0.14], [0, r * 0.14]], 16, "z");
      k.use("fibra");
      for (let i = 0; i < count; i++) k.at(ZERO, [0, 0, (i / count) * Math.PI * 2], () => k.at([r * 0.58, 0, 0], [0.62, 0, 0], () => k.box(r * 0.76, 0.014 + r * 0.02, r * 0.24, 0.004)));
    }));
    this.spins.push({ node, axis: "z", speed });
  }

  /** Reactor carenado: toma, turbina a la vista, góndola y tobera de pétalos. */
  jet(parent: THREE.Object3D, c: P3, r: number, len: number, tilt: boolean, finish: Finish = "casco"): THREE.Group {
    const pod = this.part(parent, c, (k) => k.at(c, ZERO, () => {
      k.shade = 0.7;
      k.use("metalOscuro");
      k.lathe([[0, -len * 0.26], [r * 0.72, -len * 0.26], [r * 0.78, -len * 0.47]], 30, "z");
      k.shade = 0;
      k.use("acero");
      k.lathe([[r * 0.78, -len * 0.47], [r * 0.88, -len * 0.505], [r * 0.99, -len * 0.47]], 30, "z");
      k.use(finish);
      k.lathe([[r * 0.99, -len * 0.47], [r * 1.1, -len * 0.2], [r * 1.1, len * 0.12], [r * 0.98, len * 0.36]], 30, "z");
      k.use("franja");
      k.lathe([[r * 1.105, -len * 0.16], [r * 1.125, -len * 0.15], [r * 1.125, -len * 0.09], [r * 1.105, -len * 0.08]], 30, "z");
      k.use("tobera");
      k.soot = 1;
      k.lathe([[r * 0.96, len * 0.33], [r * 0.8, len * 0.53], [r * 0.74, len * 0.53], [r * 0.6, len * 0.3], [0, len * 0.3]], 30, "z");
      for (let i = 0; i < 12; i++) k.at(ZERO, [0, 0, (i / 12) * Math.PI * 2], () => k.at([r * 0.87, 0, len * 0.46], [0, -0.3, 0], () => k.box(r * 0.05, r * 0.38, len * 0.2, 0.006)));
      k.soot = 0;
      k.use("cascoOscuro");
      k.at([0, r * 1.08, 0], ZERO, () => k.box(r * 0.4, r * 0.18, len * 0.5, 0.02, [0.6, 0.85]));
    }));
    this.blades(pod, [c[0], c[1], c[2] - len * 0.33], r * 0.72, 11, 46);
    this.motores.push({ nodo: this.node(pod, [c[0], c[1], c[2] + len * 0.53]), radio: r * 0.72, vertical: false });
    if (tilt) this.tilts.push(pod);
    return pod;
  }

  /** Hélice carenada que bascula. */
  duct(parent: THREE.Object3D, c: P3, r: number, tilt: boolean): THREE.Group {
    const pod = this.part(parent, c, (k) => k.at(c, ZERO, () => {
      k.use("casco");
      k.lathe([[r * 0.97, r * 0.3], [r * 0.95, -r * 0.26], [r * 1.05, -r * 0.4], [r * 1.18, -r * 0.24], [r * 1.12, r * 0.24], [r * 0.97, r * 0.3]], 36, "z");
      k.use("metalOscuro");
      for (let i = 0; i < 5; i++) k.at(ZERO, [0, 0, (i / 5) * Math.PI * 2 + 0.3], () => k.at([r * 0.55, 0, r * 0.18], ZERO, () => k.box(r * 0.9, r * 0.035, r * 0.2, 0.004)));
      k.lathe([[0, -r * 0.02], [r * 0.2, 0], [r * 0.2, r * 0.3], [r * 0.08, r * 0.5], [0, r * 0.52]], 18, "z");
      k.use("franja");
      k.lathe([[r * 1.17, -r * 0.14], [r * 1.195, -r * 0.12], [r * 1.18, -r * 0.02], [r * 1.155, 0]], 36, "z");
    }));
    this.blades(pod, [c[0], c[1], c[2] - r * 0.12], r * 0.94, 7, 34);
    this.motores.push({ nodo: this.node(pod, [c[0], c[1], c[2] + r * 0.32]), radio: r * 0.6, vertical: false });
    if (tilt) this.tilts.push(pod);
    return pod;
  }

  /** Ventilador de sustentación hundido en el fuselaje, con dos compuertas. */
  liftFan(parent: THREE.Object3D, k: MeshKit, c: P3, r: number, height: number): void {
    k.at(c, ZERO, () => {
      k.use("metalOscuro");
      k.shade = 0.6;
      k.lathe([[r, height * 0.5], [r, -height * 0.5]], 26);
      k.shade = 0;
      k.use("acero");
      k.lathe([[r * 1.09, height * 0.47], [r * 1.09, height * 0.53], [r, height * 0.53], [r, height * 0.4]], 26);
    });
    const spinner = this.part(parent, c, (f) => f.at(c, ZERO, () => {
      f.use("fibra");
      for (let i = 0; i < 9; i++) f.at(ZERO, [0, (i / 9) * Math.PI * 2, 0], () => f.at([r * 0.55, 0, 0], [0.55, 0, 0], () => f.box(r * 0.8, 0.02, r * 0.26, 0.004)));
      f.use("metalOscuro");
      f.lathe([[0, -0.08], [r * 0.2, -0.08], [r * 0.2, 0.06], [0, 0.12]], 14);
    }));
    this.spins.push({ node: spinner, axis: "y", speed: 40 });
    for (const s of [-1, 1]) {
      const node = this.part(parent, [c[0] + s * r * 1.04, c[1] + height * 0.55, c[2]], (d) => {
        d.use("casco");
        d.at([c[0] + s * r * 0.52, c[1] + height * 0.56, c[2]], ZERO, () => d.box(r * 1.02, 0.035, r * 2.1, 0.012));
      });
      this.doors.push({ node, axis: "z", angle: s * -1.75 });
    }
    this.motores.push({ nodo: this.node(parent, [c[0], c[1] - height * 0.5, c[2]], Math.PI / 2), radio: r * 0.7, vertical: true });
  }

  /** Pata con amortiguador. `foot` es la altura del suelo; `fold` hacia dónde se recoge. */
  leg(top: P3, foot: number, fold: number, wide = 0.2): void {
    const [x, y, z] = top;
    const node = this.part(this.root, top, (k) => {
      k.use("metalOscuro");
      k.tube([[x, y, z], [x, y + (foot - y) * 0.55, z]], 0.055, 10);
      k.use("acero");
      k.tube([[x, y + (foot - y) * 0.5, z], [x, foot + 0.07, z]], 0.034, 10);
      k.use("aviso");
      k.at([x, y + (foot - y) * 0.52, z], ZERO, () => k.lathe([[0.056, -0.03], [0.07, -0.03], [0.07, 0.03], [0.056, 0.03]], 12));
      k.use("cascoOscuro");
      k.tube([[x, y + (foot - y) * 0.2, z + Math.sign(fold) * 0.02], [x, y + (foot - y) * 0.62, z + Math.sign(fold) * 0.22], [x, y + (foot - y) * 0.75, z]], 0.018, 6);
      k.use("goma");
      k.at([x, foot + 0.035, z], ZERO, () => k.box(wide, 0.07, wide * 1.8, 0.025, [0.8, 0.85]));
    });
    this.legs.push({ node, angle: fold * 1.62 });
  }

  /** Anclaje de arma bajo el ala, con su carenado. */
  pylon(parent: THREE.Object3D, k: MeshKit, p: P3, h = 0.2, len = 0.9): void {
    k.use("cascoOscuro");
    k.at([p[0], p[1] - h / 2, p[2]], ZERO, () => k.prism([[-0.045, h / 2], [-0.03, -h / 2], [0.03, -h / 2], [0.045, h / 2]] as P2[], len));
    k.use("acero");
    for (const dz of [-0.3, 0.3]) k.at([p[0], p[1] - h, p[2] + dz * len], ZERO, () => k.box(0.09, 0.05, 0.07, 0.01));
    this.anclajes.push(this.node(parent, [p[0], p[1] - h - 0.03, p[2]]));
  }

  /** Tapa que salta con los daños y deja a la vista cables y circuitos. */
  hatch(k: MeshKit, c: P3, side: number, w: number, h: number, limit: number): void {
    const face: P3 = [0, (side * Math.PI) / 2, 0];
    k.at(c, face, () => {
      k.shade = 0.35;
      k.use("circuito");
      k.box(w, h, 0.05, 0.004);
      k.shade = 0;
      k.use("cobre");
      for (let i = 0; i < 4; i++) k.cable([-w * 0.42, h * (0.32 - i * 0.2), 0.035], [w * 0.42, h * (0.25 - i * 0.17), 0.035], 0.03, 0.008);
    });
    const node = this.part(this.root, c, (d) => d.at(c, face, () => {
      d.use("casco");
      d.at([0, 0, 0.045], ZERO, () => d.box(w * 1.08, h * 1.1, 0.03, 0.01));
      d.use("acero");
      for (const x of [-1, 1]) for (const y of [-1, 1]) d.at([x * w * 0.47, y * h * 0.46, 0.06], [Math.PI / 2, 0, 0], () => d.lathe([[0.014, 0], [0.014, 0.006], [0, 0.009]], 6));
    }));
    this.covers.push({ node, limit });
  }

  lamp(k: MeshKit, p: P3, finish: Finish, size = 0.045, rot: P3 = ZERO): void {
    k.at(p, rot, () => {
      k.use("metalOscuro");
      k.lathe([[size * 1.35, -size * 0.5], [size * 1.35, size * 0.25], [size, size * 0.25]], 12);
      k.use(finish);
      k.dome(size, 1.2, 12);
    });
  }

  /** Torreta óptica que cuelga del vientre. */
  turret(parent: THREE.Object3D, c: P3, r: number): THREE.Group {
    return this.part(parent, c, (k) => k.at(c, ZERO, () => {
      k.use("cascoOscuro");
      k.lathe([[0, -r * 0.5], [r * 1.05, -r * 0.5], [r * 1.05, r * 0.7], [0, r * 0.7]], 20);
      k.use("casco");
      k.at([0, -r * 0.7, 0], [Math.PI, 0, 0], () => k.dome(r, 1, 24));
      k.at([0, -r * 0.7, 0], ZERO, () => k.dome(r, 0.5, 24));
      for (const [x, y, s] of [[-0.32, -0.95, 0.4], [0.38, -0.8, 0.26], [0.3, -1.25, 0.2]]) {
        k.at([x * r, y * r, -r * 0.82], [-Math.PI / 2, 0, 0], () => {
          k.use("metalOscuro");
          k.lathe([[r * s, -r * 0.3], [r * s, r * 0.18], [r * s * 0.8, r * 0.18], [r * s * 0.8, r * 0.08]], 18);
          k.use("optica");
          k.at([0, r * 0.06, 0], ZERO, () => k.dome(r * s * 0.8, 0.35, 18));
        });
      }
    }));
  }

  spin(dt: number, rate: number): void {
    for (const s of this.spins) s.node.rotation[s.axis] = (s.node.rotation[s.axis] + s.speed * rate * dt) % (Math.PI * 2);
  }

  dispose(): void {
    this.root.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
    this.root.removeFromParent();
    this.mats.dispose();
  }
}
