import * as THREE from "three";
import { clamp } from "../../shared/noise.ts";
import { THEME } from "../../shared/theme.ts";
import { LAYER, linear } from "../engine/globals.ts";
import type { LightPool, PoolLight } from "../fx/lights.ts";
import type { Session } from "../game/session.ts";
import type { Instruments } from "../ui/instruments.ts";
import { MaterialSet } from "./finishes.ts";
import type { MeshKit, P3 } from "./kit.ts";
import { RigBuilder } from "./rig.ts";
import { CrtScreen } from "./screen.ts";

const O: P3 = [0, 0, 0];
const SCREEN_W = 0.34;
const SCREEN_H = 0.255;

/** Pantallas del tablero, giradas hacia los ojos del piloto. */
const SCREENS: { pos: P3; rot: P3 }[] = [
  { pos: [-0.41, -0.37, -0.81], rot: [-0.32, 0.36, 0] },
  { pos: [0, -0.37, -0.87], rot: [-0.32, 0, 0] },
  { pos: [0.41, -0.37, -0.81], rot: [-0.32, -0.36, 0] },
];

const STICK: P3 = [0.12, -0.74, -0.5];
const THROTTLE: P3 = [-0.52, -0.56, -0.42];
const TILT: P3 = [-0.62, -0.56, -0.42];

function board(k: MeshKit): void {
  k.use("cascoOscuro");
  k.at([0, -0.46, -1.05], [-0.32, 0, 0], () => k.box(1.7, 0.56, 0.2, 0.02));
  k.use("goma");
  k.at([0, -0.19, -1.02], [0.06, 0, 0], () => k.box(1.56, 0.045, 0.42, 0.02, [0.92, 0.9]));
  for (const { pos, rot } of SCREENS) k.at(pos, rot, () => {
    k.use("casco");
    k.at([0, 0, -0.05], O, () => k.box(SCREEN_W + 0.05, SCREEN_H + 0.05, 0.07, 0.012));
    k.use("acero");
    for (const x of [-1, 1]) for (const y of [-1, 1]) k.at([x * (SCREEN_W / 2 + 0.013), y * (SCREEN_H / 2 + 0.013), -0.014], [Math.PI / 2, 0, 0], () => k.lathe([[0.006, 0], [0.006, 0.003], [0, 0.004]], 6));
    k.use("metalOscuro");
    for (let i = 0; i < 5; i++) k.at([(i - 2) * 0.055, -SCREEN_H / 2 - 0.045, -0.02], O, () => k.box(0.036, 0.022, 0.025, 0.004));
  });
  // Consolas laterales con interruptores gastados.
  k.mirror(() => {
    k.use("cascoOscuro");
    k.at([0.62, -0.68, -0.4], [0, 0, 0.12], () => k.box(0.32, 0.2, 0.95, 0.02));
    k.use("franja");
    k.at([0.62, -0.574, -0.02], [0, 0, 0.12], () => k.box(0.28, 0.006, 0.03, 0.002));
    k.use("acero");
    for (let i = 0; i < 8; i++) k.at([0.56 + (i % 2) * 0.1, -0.57, -0.14 + Math.floor(i / 2) * 0.05], [i % 3 ? 0.4 : -0.4, 0, 0], () => k.lathe([[0.007, 0], [0.004, 0.012], [0.005, 0.034], [0, 0.036]], 8));
  });
  k.use("goma");
  k.mirror(() => k.cable([0.3, -0.62, -0.95], [0.55, -0.66, -0.75], 0.06, 0.012));
  // Montantes de la cubierta: enmarcan sin tapar el centro.
  k.use("casco");
  k.mirror(() => k.tube([[0.8, -0.32, -1.05], [0.78, 0.1, -0.92], [0.62, 0.5, -0.66], [0.3, 0.72, -0.4]], 0.028, 10));
  k.tube([[-0.3, 0.72, -0.4], [0, 0.76, -0.38], [0.3, 0.72, -0.4]], 0.028, 10);
  k.mirror(() => k.tube([[0.8, -0.32, -1.05], [0.95, -0.36, -0.4], [0.98, -0.36, 0.4]], 0.035, 10));
  // Avisos principales sobre el tablero.
  k.use("luzRoja");
  k.at([-0.2, -0.152, -0.86], [-0.3, 0, 0], () => k.box(0.075, 0.026, 0.012, 0.004));
  k.use("luzAmbar");
  k.at([0.2, -0.152, -0.86], [-0.3, 0, 0], () => k.box(0.075, 0.026, 0.012, 0.004));
  k.use("luzVerde");
  for (const x of [-0.03, 0, 0.03]) k.at([x, -0.158, -0.86], [Math.PI / 2 - 0.3, 0, 0], () => k.dome(0.008, 0.6, 10));
}

/** Cabina a tamaño real. Su origen son los ojos del piloto y mira hacia -Z. */
export class Cockpit {
  readonly root: THREE.Group;
  private readonly b = new RigBuilder(new MaterialSet({}, { ajuste: (m) => (m.uniforms.uFixed.value = 1) }));
  private readonly screens: CrtScreen[];
  private readonly stick: THREE.Group;
  private readonly throttle: THREE.Group;
  private readonly tilt: THREE.Group;
  private readonly glow: PoolLight;
  private clock = 0;

  constructor(private readonly instruments: Instruments, private readonly lights: LightPool) {
    this.root = this.b.root;
    this.b.part(this.root, O, board);
    this.stick = this.b.part(this.root, STICK, (k) => k.at(STICK, O, () => {
      k.use("goma");
      k.lathe([[0.07, 0], [0.05, 0.03], [0.055, 0.045], [0.022, 0.075], [0, 0.075]], 18);
      k.use("metalOscuro");
      k.tube([[0, 0.06, 0], [0, 0.2, 0.01]], 0.013, 10);
      k.use("cascoOscuro");
      k.at([0, 0.26, 0.015], [0.16, 0, 0], () => k.box(0.042, 0.14, 0.055, 0.014, [0.85, 0.8]));
      k.use("luzRoja");
      k.at([0, 0.335, 0.02], O, () => k.dome(0.009, 0.7, 10));
    }));
    const lever = (at: P3, finish: "franja" | "aviso"): THREE.Group => this.b.part(this.root, at, (k) => k.at(at, O, () => {
      k.use("acero");
      k.tube([[0, 0, 0], [0, 0.13, 0]], 0.009, 8);
      k.use(finish);
      k.at([0, 0.145, 0], O, () => k.box(0.05, 0.034, 0.036, 0.01));
    }));
    this.throttle = lever(THROTTLE, "franja");
    this.tilt = lever(TILT, "aviso");
    this.screens = SCREENS.map(({ pos, rot }, i) => {
      const s = new CrtScreen(SCREEN_W, SCREEN_H, { lineas: 190, curva: 0.045, fijo: true });
      s.setTexture(instruments.texturas[i]);
      s.mesh.position.set(...pos);
      s.mesh.rotation.set(rot[0], rot[1], rot[2], "YXZ");
      this.root.add(s.mesh);
      return s;
    });
    // La cabina no debe proyectar sombra sobre el mundo: el dron ya lo hace.
    this.root.traverse((o) => o.layers.disable(LAYER.shadow));
    this.glow = lights.add({ pos: new THREE.Vector3(), color: linear(THEME.color.amber), fuerza: 0, radio: 2.5 });
    this.root.visible = false;
  }

  update(dt: number, s: Session): void {
    this.root.visible = s.camara.vista === "cabina" && s.jugador.viva;
    this.glow.activa = this.root.visible;
    if (!this.root.visible) return;
    this.clock += dt;
    this.root.position.copy(s.rig.ojo.position).applyQuaternion(s.visual.q).add(s.visual.pos);
    this.root.quaternion.copy(s.visual.q);
    this.root.updateMatrixWorld(true);
    this.instruments.update(dt, s);

    const v = s.vuelo;
    const plane = v.modo === "avion";
    const m = s.lessonView.input.mandos(plane);
    const ease = 1 - Math.exp(-dt * 14);
    const pull = plane ? m.cabeceo : -m.avance;
    const bank = plane ? m.alabeo : m.lateral;
    this.stick.rotation.x += (clamp(pull, -1, 1) * 0.24 - this.stick.rotation.x) * ease;
    this.stick.rotation.z += (-clamp(bank, -1, 1) * 0.24 - this.stick.rotation.z) * ease;
    this.throttle.rotation.x = 0.5 - v.potencia;
    this.tilt.rotation.x = 0.5 - v.transicion;

    const beat = Math.sin(this.clock * 14) > 0 ? 1 : 0.1;
    const missile = s.combate.threat(s.jugador) !== null;
    const { mats } = this.b;
    mats.glow("luzRoja", missile ? beat : v.casco < 25 ? 0.8 : 0.03);
    mats.glow("luzAmbar", s.defensas.visto ? 0.9 : v.bateria < 20 ? beat * 0.8 : 0.03);
    mats.glow("luzVerde", v.tren > 0.95 ? 0.6 : v.tren > 0.05 ? beat * 0.6 : 0.03);
    this.screens.forEach((c) => c.setPower(v.casco < 30 && Math.sin(this.clock * 37) + Math.sin(this.clock * 23) > 1.7 ? 0.4 : 1.5));
    this.root.localToWorld(this.glow.pos.set(0, -0.2, -0.55));
    this.glow.fuerza = 0.35;
  }

  dispose(): void {
    this.lights.remove(this.glow);
    this.screens.forEach((c) => c.dispose());
    this.b.dispose();
  }
}
