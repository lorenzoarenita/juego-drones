import * as THREE from "three";
import { clamp, smoothstep } from "../../shared/noise.ts";
import { THEME } from "../../shared/theme.ts";
import type { DroneModelId, MachineJob } from "../../shared/types.ts";
import { G, LAYER, linear, type Uniforms } from "../engine/globals.ts";
import type { SurfaceMaterial } from "../engine/surface.ts";
import { fxMaterial } from "../fx/common.ts";
import type { LightPool, PoolLight } from "../fx/lights.ts";
import type { ParticleField } from "../fx/particles.ts";
import { buildDrone, type DroneRig } from "./drones.ts";
import { MaterialSet } from "./finishes.ts";
import type { P2, P3 } from "./kit.ts";
import { RigBuilder } from "./rig.ts";

const O: P3 = [0, 0, 0];
const UPPER = 3.1;
const FORE = 2.9;
const ARMS = 4;
const REACH = 5.5;
const FLOAT_Y = 2.15;

/** Solo existe la rebanada ya construida; su frente brilla al rojo. */
interface Slice {
  uPlane: { value: THREE.Vector4 };
  uRange: { value: THREE.Vector2 };
  uFront: { value: THREE.Color };
}

const slice = (color: string, power: number): Slice => ({
  uPlane: { value: new THREE.Vector4(0, 1, 0, 0) }, uRange: { value: new THREE.Vector2(-1e4, -1e4) }, uFront: { value: linear(color).multiplyScalar(power) },
});

const cutBy = (u: Slice) => (m: SurfaceMaterial): void => {
  Object.assign(m.uniforms, u);
  m.fragmentShader = m.fragmentShader
    .replace("void main(){", "uniform vec4 uPlane; uniform vec2 uRange; uniform vec3 uFront;\nvoid main(){ float bf=dot(vWp,uPlane.xyz)-uPlane.w+(n3(vWp*.9).g-.5)*.16; if(bf<uRange.x||bf>uRange.y) discard;")
    .replace("Surf s=Surf(vWp,n,ng,V", "glow+=uFront*exp(-max(uRange.y-bf,0.)*16.); Surf s=Surf(vWp,n,ng,V");
};

const BEAM_VERTEX = "out float vT; out vec3 vN,vWp; out float vZ; void main(){ vT=position.y; vN=normalize(mat3(modelMatrix)*normal); vWp=(modelMatrix*vec4(position,1.)).xyz; gl_Position=projectionMatrix*viewMatrix*vec4(vWp,1.); vZ=gl_Position.w; }";
const BEAM_FRAGMENT = `in float vT; in vec3 vN,vWp; in float vZ; out vec4 o; uniform vec3 uTint; uniform float uPower;
void main(){ float e=abs(dot(normalize(vN),normalize(uCam-vWp))); float d=n3(vWp*.7+vec3(0.,uTime*.2,0.)).g; o=vec4(uTint*(pow(e,6.)*10.+pow(e,1.5)*(.6+d))*uPower*softDepth(vZ,.06),0.); }`;

interface Arm {
  base: THREE.Vector3;
  yaw: THREE.Group;
  upper: THREE.Group;
  fore: THREE.Group;
  head: THREE.Group;
  tip: THREE.Object3D;
  beam: THREE.Mesh;
  power: { value: number };
  /** Posición de la herramienta, que persigue a su objetivo con inercia. */
  tool: THREE.Vector3;
}

interface Work {
  modelo: DroneModelId;
  tipo: MachineJob["tipo"];
  bones: DroneRig | null;
  raw: DroneRig | null;
  final: DroneRig;
  box: THREE.Box3;
}

/** La máquina: cuatro brazos, un arco de escaneo y un dron que crece del esqueleto a la pintura. */
export class DroneMachineRig {
  readonly root: THREE.Group;
  private readonly b: RigBuilder;
  private readonly arms: Arm[] = [];
  private readonly gantry: THREE.Group;
  private readonly rings: THREE.Group[] = [];
  private readonly beamGeometry = new THREE.CylinderGeometry(1, 1, 1, 10, 1, true).translate(0, 0.5, 0);
  private readonly scan: THREE.Mesh;
  private readonly scanPower = { value: 0 };
  private readonly light: PoolLight;
  private readonly glow: PoolLight;
  private readonly bonesCut = slice(THEME.color.amber, 5);
  private readonly rawCut = slice(THEME.paint.engineGlow, 16);
  private readonly paintCut = slice("#8fe9ff", 7);
  private work: Work | null = null;
  private progress = 0;
  private clock = 0;
  private spark = 0;

  constructor(private readonly particles: ParticleField, private readonly lights: LightPool) {
    this.b = new RigBuilder(new MaterialSet());
    this.root = this.b.root;
    this.drawBase();
    for (let i = 0; i < ARMS; i++) this.addArm(i);
    this.gantry = this.b.part(this.root, O, (k) => {
      k.use("cascoOscuro");
      const arc = (r: number): P3[] => Array.from({ length: 25 }, (_, i) => [Math.cos((i / 24) * Math.PI) * r, 0.6 + Math.sin((i / 24) * Math.PI) * r * 0.82, 0] as P3);
      for (const z of [-0.28, 0.28]) k.tube(arc(6.9).map((p) => [p[0], p[1], z] as P3), 0.13, 10);
      k.use("cobre");
      for (let i = 1; i < 24; i++) k.at(arc(6.9)[i], [0, 0, (i / 24) * Math.PI], () => k.box(0.34, 0.12, 0.7, 0.03));
      k.use("neon");
      k.tube(arc(6.62), 0.035, 8);
      k.use("franja");
      for (const s of [-1, 1]) k.at([s * 6.9, 0.45, 0], O, () => k.box(0.8, 0.9, 1.4, 0.08));
    });
    this.scan = new THREE.Mesh(new THREE.PlaneGeometry(12.6, 5.4).translate(0, 3.1, 0), fxMaterial(
      "out vec2 vQ; out float vZ; out vec3 vWp; void main(){ vQ=uv*2.-1.; vWp=(modelMatrix*vec4(position,1.)).xyz; gl_Position=projectionMatrix*viewMatrix*vec4(vWp,1.); vZ=gl_Position.w; }",
      "in vec2 vQ; in float vZ; in vec3 vWp; out vec4 o; uniform vec3 uTint; uniform float uPower; void main(){ float r=length(vQ*vec2(1.,1.1)+vec2(0.,.35)); float l=.5+.5*sin(vWp.y*60.+uTime*8.); float touch=1.-softDepth(vZ,.12); o=vec4(uTint*(smoothstep(1.1,.2,r)*(.05+.05*l)+touch*1.6*smoothstep(1.,.7,r))*uPower,0.); }",
      { uTint: { value: linear("#8fe9ff") }, uPower: this.scanPower } as Uniforms,
    ));
    this.scan.layers.set(LAYER.fx);
    this.gantry.add(this.scan);
    this.light = lights.add({ pos: new THREE.Vector3(), color: linear(THEME.paint.engineGlow), fuerza: 0, radio: 14 });
    this.glow = lights.add({ pos: new THREE.Vector3(), color: linear(THEME.color.amber), fuerza: 0, radio: 16 });
  }

  private drawBase(): void {
    const b = this.b;
    b.part(this.root, O, (k) => {
      k.use("metalOscuro");
      k.lathe([[7.6, 0], [7.6, 0.18], [7.2, 0.3], [6, 0.3], [5.8, 0.5], [4.4, 0.55], [4.3, 0.42], [0, 0.42]], 64);
      k.use("aviso");
      for (let i = 0; i < 32; i++) k.at(O, [0, (i / 32) * Math.PI * 2, 0], () => k.at([7.38, 0.27, 0], [0, 0.6, 0], () => k.box(0.1, 0.03, 0.62, 0.008)));
      k.use("neon");
      k.lathe([[4.36, 0.44], [4.36, 0.5], [4.26, 0.5], [4.26, 0.44]], 64);
      k.use("acero");
      k.at([0, 0.3, 0], O, () => k.bolts(6.7, 36, 0.06));
      // Rejilla del foso, con el resplandor del crisol debajo.
      k.use("luzAmbar");
      k.at([0, 0.38, 0], O, () => k.lathe([[2.6, 0], [2.6, 0.05], [0, 0.05]], 40));
      k.use("metalOscuro");
      for (let i = -9; i <= 9; i++) k.at([i * 0.42, 0.47, 0], O, () => k.box(0.12, 0.1, 2 * Math.sqrt(Math.max(0.1, 4.15 ** 2 - (i * 0.42) ** 2)), 0.01));
      for (const s of [-1, 1]) {
        k.use("acero");
        k.at([s * 6.9, 0.36, 0], O, () => k.box(0.22, 0.16, 13, 0.02));
        k.use("cascoOscuro");
        k.at([s * 6.9, 0.2, 0], O, () => k.box(1.2, 0.24, 13.4, 0.05));
      }
      // Depósitos de polvo metálico y mangueras.
      for (let i = 0; i < 3; i++) k.at([-4 + i * 1.7, 0, 8.6], O, () => {
        k.use((["casco", "franja", "blanco"] as const)[i]);
        k.lathe([[0.2, 0.5], [0.66, 1], [0.66, 2.9], [0.4, 3.2], [0, 3.25]], 24);
        k.use("oxido");
        for (let c = 0; c < 3; c++) k.at([Math.cos(c * 2.09) * 0.55, 0.5, Math.sin(c * 2.09) * 0.55], O, () => k.box(0.09, 1.1, 0.09, 0.01));
        k.use("goma");
        k.tube([[0, 0.55, 0], [0.1, 0.12, -0.5], [0.4 - i * 0.2, 0.12, -1.6], [0.6 - i * 0.6, 0.4, -2.6]], 0.09, 9);
      });
      k.at([4.4, 0, 8.3], [0, Math.PI, 0], () => {
        k.use("casco");
        k.at([0, 0.55, 0], O, () => k.box(2.2, 1.1, 0.9, 0.06));
        k.at([0, 1.25, 0.1], [0.55, 0, 0], () => k.box(2.2, 0.16, 0.8, 0.04));
        for (let i = 0; i < 18; i++) {
          k.use((["luzAmbar", "luzVerde", "luzRoja", "acero"] as const)[(i * 7) % 4]);
          k.at([-0.85 + (i % 9) * 0.21, 1.36 - Math.floor(i / 9) * 0.13, 0.02 + Math.floor(i / 9) * 0.21], [0.55, 0, 0], () => k.box(0.12, 0.05, 0.12, 0.012));
        }
      });
    });
    // Anillos imanados que sostienen el dron en el aire.
    for (const [r, y] of [[2.1, 0.75], [1.5, 1]] as const) {
      const ring = b.part(this.root, [0, y, 0], (k) => k.at([0, y, 0], O, () => {
        k.use("cobre");
        k.lathe([[r, -0.06], [r + 0.16, -0.06], [r + 0.16, 0.06], [r, 0.06], [r, -0.06]], 48);
        k.use("cascoOscuro");
        for (let i = 0; i < 6; i++) k.at(O, [0, (i / 6) * Math.PI * 2, 0], () => k.at([r + 0.08, 0, 0], O, () => k.box(0.34, 0.2, 0.42, 0.04)));
      }));
      this.rings.push(ring);
    }
  }

  private addArm(i: number): void {
    const b = this.b;
    const a = Math.PI / 4 + (i / ARMS) * Math.PI * 2;
    const [x, z] = [Math.sin(a) * REACH, Math.cos(a) * REACH];
    const y = 1.45;
    const joint = (k: Parameters<Parameters<RigBuilder["part"]>[2]>[0], r: number, w: number): void => k.at(O, [0, 0, Math.PI / 2], () => k.lathe([[0, -w], [r * 0.8, -w], [r, -w * 0.8], [r, w * 0.8], [r * 0.8, w], [0, w]], 22));
    b.part(this.root, [x, 0, z], (k) => k.at([x, 0, z], O, () => {
      k.use("cascoOscuro");
      k.lathe([[0.75, 0.2], [0.75, 0.5], [0.5, 0.7], [0.42, 1.05], [0, 1.05]], 26);
    }));
    const yaw = b.part(this.root, [x, y, z], (k) => k.at([x, y, z], O, () => {
      k.use("casco");
      k.lathe([[0, -0.42], [0.46, -0.42], [0.46, -0.2], [0, -0.2]], 24);
      k.mirror(() => k.at([0.3, 0, 0], O, () => k.box(0.14, 0.8, 0.6, 0.05, [1, 0.7])));
    }));
    const upper = b.part(yaw, [x, y, z], (k) => k.at([x, y, z], O, () => {
      k.use("metalOscuro");
      joint(k, 0.27, 0.22);
      k.use("casco");
      k.loft([{ z: 0.1, w: 0.36, h: 0.46, n: 4 }, { z: 1, w: 0.34, h: 0.42, n: 4 }, { z: UPPER - 0.1, w: 0.24, h: 0.28, n: 4 }], 20);
      k.use("franja");
      k.at([0, 0, 1.5], O, () => k.box(0.36, 0.3, 0.12, 0.02));
      k.use("acero");
      k.tube([[0, 0.3, 0.3], [0, 0.34, 1.9]], 0.05, 8);
      k.use("goma");
      k.mirror(() => k.cable([0.17, 0.1, 0.2], [0.14, 0.06, UPPER], 0.22, 0.03));
    }));
    const elbow: P3 = [x, y, z + UPPER];
    const fore = b.part(upper, elbow, (k) => k.at(elbow, O, () => {
      k.use("metalOscuro");
      joint(k, 0.2, 0.17);
      k.use("casco");
      k.loft([{ z: 0.08, w: 0.26, h: 0.3, n: 4 }, { z: FORE - 0.35, w: 0.15, h: 0.17, n: 3 }], 18);
      k.use("cobre");
      for (let n = 0; n < 7; n++) k.at([0, 0, 0.7 + n * 0.12], O, () => k.lathe([[0.13, -0.03], [0.18, -0.03], [0.18, 0.03], [0.13, 0.03]], 18, "z"));
      k.use("goma");
      k.cable([0, 0.16, 0.1], [0, 0.1, FORE - 0.3], -0.14, 0.025);
    }));
    const wrist: P3 = [x, y, z + UPPER + FORE];
    const head = b.part(fore, wrist, (k) => k.at(wrist, O, () => {
      k.use("metalOscuro");
      joint(k, 0.12, 0.13);
      k.lathe([[0, 0.02], [0.13, 0.06], [0.13, 0.3], [0.08, 0.42], [0.03, 0.55], [0, 0.55]] as P2[], 18, "z");
      k.use("optica");
      k.at([0, 0.13, 0.2], O, () => k.box(0.1, 0.08, 0.16, 0.02));
      k.use("neon");
      k.lathe([[0.132, 0.24], [0.142, 0.25], [0.142, 0.27], [0.132, 0.28]], 18, "z");
    }));
    const power = { value: 0 };
    const beam = new THREE.Mesh(this.beamGeometry, fxMaterial(BEAM_VERTEX, BEAM_FRAGMENT, { uTint: { value: linear(i % 2 ? THEME.paint.engineGlow : "#8fe9ff") }, uPower: power } as Uniforms));
    beam.layers.set(LAYER.fx);
    beam.frustumCulled = false;
    this.root.add(beam);
    this.arms.push({ base: new THREE.Vector3(x, y, z), yaw, upper, fore, head, tip: b.node(head, [x, y, z + UPPER + FORE + 0.56]), beam, power, tool: new THREE.Vector3(x * 0.75, 3.2, z * 0.75) });
  }

  /** `p` de 0 a 1. Con otro modelo o tarea, prepara las piezas; con `null`, vacía la máquina. */
  setProgress(p: number, modelo: DroneModelId | null, tipo: MachineJob["tipo"] = "fabricar", dano = 0.6): void {
    if (modelo === null) {
      this.clear();
      return;
    }
    if (!this.work || this.work.modelo !== modelo || this.work.tipo !== tipo) {
      this.clear();
      this.work = this.prepare(modelo, tipo);
    }
    this.progress = clamp(p, 0, 1);
    const w = this.work;
    if (tipo === "reparar") {
      w.final.setDamage(dano * (1 - this.progress));
      return;
    }
    this.root.updateWorldMatrix(true, false);
    const up = new THREE.Vector3(0, 1, 0).transformDirection(this.root.matrixWorld);
    const along = new THREE.Vector3(0, 0, 1).transformDirection(this.root.matrixWorld);
    const center = this.root.localToWorld(new THREE.Vector3(0, FLOAT_Y, 0));
    const set = (s: Slice, n: THREE.Vector3, from: number, to: number): void => {
      s.uPlane.value.set(n.x, n.y, n.z, n.dot(center));
      s.uRange.value.set(from, to);
    };
    const { min, max } = w.box;
    const grow = (a: number, b: number, lo: number, hi: number): number => lo - 0.3 + (hi - lo + 0.6) * clamp((this.progress - a) / (b - a), 0, 1);
    const bone = grow(0, 0.24, min.z, max.z);
    const metal = grow(0.22, 0.66, min.y, max.y);
    const paint = grow(0.66, 0.96, min.z, max.z);
    set(this.bonesCut, along, -1e4, bone);
    set(this.rawCut, up, -1e4, metal);
    set(this.paintCut, along, -1e4, paint);
    if (w.bones) w.bones.root.visible = this.progress < 0.68;
    if (w.raw) {
      // El metal ya pintado deja de dibujarse: dos pieles iguales parpadearían.
      if (this.progress > 0.66) set(this.rawCut, along, paint, 1e4);
      w.raw.root.visible = this.progress > 0.22 && this.progress < 0.97;
    }
    w.final.root.visible = this.progress > 0.66;
    w.final.setLights(this.progress > 0.97);
  }

  private prepare(modelo: DroneModelId, tipo: MachineJob["tipo"]): Work {
    const seat = (r: DroneRig): DroneRig => {
      r.root.position.y = FLOAT_Y;
      r.setGear(0);
      r.root.traverse((o) => o.layers.disable(LAYER.shadow));
      this.root.add(r.root);
      return r;
    };
    if (tipo === "reparar") {
      const final = seat(buildDrone(modelo));
      return { modelo, tipo, bones: null, raw: null, final, box: final.caja };
    }
    const bones = seat(buildDrone(modelo, { esqueleto: true, acabados: new MaterialSet({}, { ajuste: cutBy(this.bonesCut) }) }));
    const raw = seat(buildDrone(modelo, { acabados: new MaterialSet({}, { todo: { capa: "acero", tinte: "#a9a59c", paneles: 0.8, polvo: 0 }, ajuste: cutBy(this.rawCut) }) }));
    const final = seat(this.painted(modelo));
    return { modelo, tipo, bones, raw, final, box: final.caja };
  }

  private painted(modelo: DroneModelId): DroneRig {
    const rig = buildDrone(modelo);
    const done = new Set<THREE.Material>();
    rig.root.traverse((o) => {
      const m = (o as THREE.Mesh).material as SurfaceMaterial | undefined;
      if (!m || done.has(m)) return;
      done.add(m);
      cutBy(this.paintCut)(m);
    });
    return rig;
  }

  private clear(): void {
    if (!this.work) return;
    for (const r of [this.work.bones, this.work.raw, this.work.final]) r?.dispose();
    this.work = null;
    this.progress = 0;
  }

  /** Punto donde trabaja un brazo ahora mismo, en el espacio de la máquina. */
  private target(i: number, w: Work): THREE.Vector3 {
    const { min, max } = w.box;
    const t = this.clock;
    const p = this.progress;
    const wave = (f: number, o: number): number => 0.5 + 0.5 * Math.sin(t * f + o + i * 1.7);
    const side = this.arms[i].base;
    const x = Math.sign(side.x) * Math.max(0.15, wave(0.9, 0) * Math.min(3.2, max.x * 0.72));
    const zRow = Math.sign(side.z) * wave(0.63, 2) * Math.min(3, max.z * 0.85);
    const mid = (v: number): number => clamp(v, -3.1, 3.1);
    if (w.tipo === "reparar") return new THREE.Vector3(x, FLOAT_Y + min.y * 0.3 + wave(0.5, 1) * max.y * 0.8, zRow);
    if (p < 0.24) return new THREE.Vector3(x * 0.6, FLOAT_Y + (wave(1.3, 1) - 0.5) * 0.8, mid(min.z + (max.z - min.z) * (p / 0.24)));
    if (p < 0.66) return new THREE.Vector3(x, FLOAT_Y + min.y + (max.y - min.y) * ((p - 0.22) / 0.44), zRow);
    return new THREE.Vector3(x, FLOAT_Y + wave(0.8, 3) * max.y * 0.6, mid(min.z + (max.z - min.z) * ((p - 0.66) / 0.3)));
  }

  update(dt: number): void {
    this.clock += dt;
    const w = this.work;
    const busy = w !== null && this.progress < 0.985;
    this.rings.forEach((r, i) => {
      r.rotation.y += dt * (busy ? 1.6 : 0.12) * (i ? -1 : 1);
      r.position.y = (i ? 1 : 0.75) + Math.sin(this.clock * 1.3 + i) * 0.03;
    });
    const sweep = !busy || !w ? 6.2 : this.progress < 0.24 || this.progress > 0.66 ? w.box.min.z + (w.box.max.z - w.box.min.z) * (this.progress < 0.24 ? this.progress / 0.24 : clamp((this.progress - 0.66) / 0.3, 0, 1)) : Math.sin(this.clock * 0.45) * 4;
    this.gantry.position.z += (sweep - this.gantry.position.z) * (1 - Math.exp(-dt * 2));
    this.scanPower.value += ((busy ? 1 : 0) - this.scanPower.value) * (1 - Math.exp(-dt * 3));
    this.b.mats.glow("neon", busy ? 1 + 0.2 * Math.sin(this.clock * 5) : 0.45);
    this.b.mats.glow("luzAmbar", busy ? 0.75 + 0.2 * Math.sin(this.clock * 2.2) : 0.2);
    if (w) {
      w.final.root.position.y = FLOAT_Y;
      w.final.update(dt);
    }

    this.root.updateWorldMatrix(true, false);
    this.spark += dt;
    const emit = this.spark > 0.03;
    if (emit) this.spark = 0;
    let lit = 0;
    this.arms.forEach((arm, i) => {
      const spot = busy && w ? this.target(i, w) : new THREE.Vector3(arm.base.x * 0.86, 3.6, arm.base.z * 0.86);
      const back = arm.base.clone().setY(3.4).sub(spot).normalize();
      const goal = busy ? spot.clone().addScaledVector(back, 1.25) : spot;
      arm.tool.lerp(goal, 1 - Math.exp(-dt * 5));
      this.reach(arm, arm.tool, spot);
      // El láser descansa mientras el brazo cambia de sitio.
      const firing = busy && arm.tool.distanceTo(goal) < 0.5 && Math.sin(this.clock * 3.1 + i * 2.4) > -0.55;
      arm.power.value += ((firing ? 1 : 0) - arm.power.value) * (1 - Math.exp(-dt * 24));
      arm.beam.visible = arm.power.value > 0.02;
      if (!arm.beam.visible) return;
      arm.tip.updateWorldMatrix(true, false);
      const from = this.root.worldToLocal(arm.tip.getWorldPosition(new THREE.Vector3()));
      const dir = spot.clone().sub(from);
      arm.beam.position.copy(from);
      arm.beam.scale.set(0.022, dir.length(), 0.022);
      arm.beam.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
      lit += arm.power.value;
      if (i === 0 || lit === arm.power.value) this.light.pos.copy(this.root.localToWorld(spot.clone().addScaledVector(back, 0.4)));
      if (emit && firing) {
        const at = this.root.localToWorld(spot.clone());
        for (let n = 0; n < 3; n++) this.particles.spawn({ tipo: "chispa", pos: at, vel: new THREE.Vector3((Math.random() - 0.5) * 4, Math.random() * 3.4, (Math.random() - 0.5) * 4).addScaledVector(back, 2), vida: 0.35 + Math.random() * 0.6, tam0: 0.012, tam1: 0.004, calor: 0.8 });
        if (Math.random() < 0.3) this.particles.spawn({ tipo: "humo", pos: at, vel: new THREE.Vector3(0, 0.5, 0), vida: 1.6, tam0: 0.05, tam1: 0.45, opacidad: 0.16, viento: 0, gravedad: 0.2 });
      }
    });
    this.light.fuerza = lit * 34 * (0.8 + 0.4 * Math.random());
    this.glow.pos.copy(this.root.localToWorld(new THREE.Vector3(0, 1.1, 0)));
    this.glow.fuerza = busy ? 46 : 12;
  }

  /** Dos huesos que alcanzan un punto; la cabeza mira siempre a la pieza. */
  private reach(arm: Arm, tool: THREE.Vector3, spot: THREE.Vector3): void {
    const d = tool.clone().sub(arm.base);
    const flat = Math.hypot(d.x, d.z);
    const len = clamp(d.length(), Math.abs(UPPER - FORE) + 0.3, UPPER + FORE - 0.05);
    const yaw = Math.atan2(d.x, d.z);
    const lift = Math.atan2(d.y, flat) + Math.acos(clamp((UPPER ** 2 + len ** 2 - FORE ** 2) / (2 * UPPER * len), -1, 1));
    const bend = Math.PI - Math.acos(clamp((UPPER ** 2 + FORE ** 2 - len ** 2) / (2 * UPPER * FORE), -1, 1));
    arm.yaw.rotation.y = yaw;
    arm.upper.rotation.x = -lift;
    arm.fore.rotation.x = bend;
    const aim = spot.clone().sub(tool);
    const pitch = Math.atan2(aim.y, Math.max(0.01, aim.x * Math.sin(yaw) + aim.z * Math.cos(yaw)));
    arm.head.rotation.x = -(pitch - (lift - bend));
    arm.head.rotation.y = 0;
  }

  /** Brillo general de 0 a 1, para apagarla fuera del hangar. */
  setLit(on: boolean): void {
    if (!on) this.light.fuerza = this.glow.fuerza = 0;
  }

  /** Avance visual suave entre dos lecturas del trabajo guardado. */
  static visual(job: MachineJob): number {
    return smoothstep(0, 1, 1) * clamp(1 - job.restante / Math.max(1, job.total), 0, 1);
  }

  dispose(): void {
    this.clear();
    this.lights.remove(this.light);
    this.lights.remove(this.glow);
    for (const a of this.arms) (a.beam.material as THREE.Material).dispose();
    (this.scan.material as THREE.Material).dispose();
    this.scan.geometry.dispose();
    this.beamGeometry.dispose();
    this.b.dispose();
  }
}

/** Tiempo común de los efectos, por si una pantalla necesita acompasarse con la máquina. */
export const fxTime = (): number => G.uTime.value;
