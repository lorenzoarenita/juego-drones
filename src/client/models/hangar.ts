import * as THREE from "three";
import { Rng } from "../../shared/rng.ts";
import { THEME } from "../../shared/theme.ts";
import { G, LAYER, linear, type Uniforms } from "../engine/globals.ts";
import { PBR_GLSL } from "../engine/glsl.ts";
import type { Engine } from "../engine/renderer.ts";
import { fxMaterial } from "../fx/common.ts";
import type { LightPool, PoolLight } from "../fx/lights.ts";
import type { ParticleField } from "../fx/particles.ts";
import { MaterialSet } from "./finishes.ts";
import type { MeshKit, P2, P3 } from "./kit.ts";
import { DroneMachineRig } from "./machine.ts";
import { buildMissile } from "./missiles.ts";
import { RigBuilder } from "./rig.ts";
import { CrtScreen } from "./screen.ts";

const O: P3 = [0, 0, 0];
const W = 21;
const H = 14.5;
const FRONT = -28;
const BACK = 26;

export type HangarView = "general" | "dron" | "maquina" | "tablon" | "puerta";

/** Encuadres del hangar: dónde está la cámara y hacia dónde mira. */
export const HANGAR_VIEWS: Record<HangarView, { pos: P3; mira: P3; fov: number }> = {
  general: { pos: [12.5, 4.6, 21], mira: [-3, 2.4, -4], fov: 58 },
  dron: { pos: [9.6, 2.6, 5.6], mira: [3.4, 1.7, -5.5], fov: 44 },
  maquina: { pos: [-0.6, 3.9, 13.6], mira: [-9.5, 2.3, 3.5], fov: 50 },
  tablon: { pos: [12.4, 2.9, 12.6], mira: [19, 3.1, 12.6], fov: 48 },
  puerta: { pos: [3.4, 2.2, 6], mira: [2, 4.6, -30], fov: 52 },
};

/** Lo que se ve por la puerta: mar, horizonte y nubes con la luz real de esa hora. */
const OUTSIDE = PBR_GLSL + /* glsl */ `
in vec3 vWp; out vec4 o;
void main(){
  vec3 d=normalize(vWp-uCam); vec3 c=textureLod(uSkyEnv,skyUv(vec3(d.x,max(d.y,.004),d.z)),0.).rgb;
  if(d.y>0.){
    vec2 p=d.xz/(d.y+.07); float n=n3(vec3(p*.12+uTime*.0006,.3)).a*.6+n3(vec3(p*.37,.6)).r*.4,e=n3(vec3(p*1.1,.2)).b; float a=smoothstep(.5,.74,n+e*.12)*smoothstep(.0,.12,d.y);
    float s=max(dot(d,uKeyDir),0.); c=mix(c,uKeyColor*(.05+.2*pow(s,6.))*(.6+.8*e)+c*.7,a*.8);
  }else{
    float t=3.5/max(-d.y,.002); vec2 q=d.xz*t; float w=n3(vec3(q/38.,uTime*.02)).r-.5,v=n3(vec3(q/9.,uTime*.05)).g-.5; float f=1./(1.+t*.004); vec3 n=normalize(vec3(w*.5*f,1.,v*.6*f)); vec3 r=reflect(d,n); r.y=abs(r.y)+.02;
    vec3 k=textureLod(uSkyEnv,skyUv(normalize(r)),1.).rgb; float fr=.04+.96*pow(1.-max(dot(-d,n),0.),5.); c=mix(vec3(.004,.03,.036)*(lumi(irradiance(n))+.3),k,fr)+uKeyColor*pow(max(dot(normalize(r),uKeyDir),0.),260.)*3.;
  }
  o=vec4(c,1.);
}`;

const CONE_VERTEX = "out vec3 vWp,vN; out float vT,vZ; void main(){ vT=position.y; vN=normalize(mat3(modelMatrix)*normal); vWp=(modelMatrix*vec4(position,1.)).xyz; gl_Position=projectionMatrix*viewMatrix*vec4(vWp,1.); vZ=gl_Position.w; }";
const CONE_FRAGMENT = `in vec3 vWp,vN; in float vT,vZ; out vec4 o; uniform vec3 uTint; uniform float uPower;
void main(){ float e=pow(abs(dot(normalize(vN),normalize(uCam-vWp))),2.2),k=clamp(-vT,0.,1.); float d=.55+.9*n3(vWp*.12+vec3(uTime*.006,uTime*.01,0.)).g; o=vec4(uTint*e*pow(1.-k,1.6)*d*uPower*softDepth(vZ,.8)*smoothstep(.3,2.,vZ),0.); }`;

function shell(k: MeshKit): void {
  const arch = (r: number, n = 24): P2[] => Array.from({ length: n + 1 }, (_, i) => [-Math.cos((i / n) * Math.PI) * (W + r), Math.max(-0.2, Math.sin((i / n) * Math.PI) ** 0.75 * (H + r))] as P2);
  k.use("chapa");
  k.grid(96, 18, false, (i, j) => {
    const a = (i / 96) * Math.PI;
    const q = 1 + (i % 4 < 2 ? 0 : 0.006);
    return [-Math.cos(a) * W * q, Math.sin(a) ** 0.75 * H * q, FRONT + ((BACK - FRONT) * j) / 18];
  }, { ref: [0, -1, 0] });
  for (let i = 0; i <= 9; i++) {
    const z = FRONT + 1 + i * 5.8;
    k.use("metalOscuro");
    for (const dz of [-0.16, 0.16]) k.tube(arch(-0.45).map(([x, y]) => [x, y, z + dz] as P3), 0.11, 7);
    k.use("oxido");
    k.tube(arch(-0.12).map(([x, y]) => [x, y, z] as P3), 0.13, 6);
    arch(-0.3).forEach(([x, y], n) => n % 2 && k.at([x, y, z], [0, 0, (n / 24) * Math.PI], () => k.box(0.6, 0.06, 0.38, 0.01)));
  }
  k.use("oxido");
  for (const [x, y] of [[-12, 11.6], [0, 14], [12, 11.6]] as const) k.at([x, y, (FRONT + BACK) / 2], O, () => k.box(0.24, 0.4, BACK - FRONT, 0.03));
  k.use("hormigon");
  k.at([0, -0.5, (FRONT + BACK) / 2 - 8], O, () => k.box(W * 2 + 2, 1, BACK - FRONT + 18, 0.05));
  k.mirror(() => k.at([W - 0.5, 0.9, (FRONT + BACK) / 2], O, () => k.box(1.2, 1.8, BACK - FRONT, 0.1, [0.6, 1])));
  k.at([0, 0, BACK - 0.3], O, () => k.prism(arch(0.1), 0.6));
}

function markings(k: MeshKit): void {
  k.use("aviso");
  for (const x of [-1.6, 8.4]) k.at([x, 0.006, -12], O, () => k.box(0.16, 0.016, 30, 0.004));
  for (let i = 0; i < 9; i++) k.at([3.4, 0.006, -26 + i * 2.1], O, () => k.box(0.18, 0.016, 1.2, 0.004));
  k.at([3.4, 0, -5.5], O, () => k.lathe([[5, 0], [5, 0.014], [4.82, 0.014], [4.82, 0]], 56));
  k.use("franja");
  k.at([3.4, 0, -5.5], O, () => {
    k.lathe([[3.4, 0], [3.4, 0.012], [3.28, 0.012], [3.28, 0]], 48);
    for (let i = 0; i < 4; i++) k.at(O, [0, (i / 4) * Math.PI * 2 + 0.785, 0], () => k.at([4.1, 0.006, 0], O, () => k.box(0.9, 0.014, 0.12, 0.003)));
  });
  k.use("goma");
  k.tube([[3, 0.05, 1], [1.2, 0.05, 2.6], [-1.5, 0.05, 1.8], [-3.2, 0.05, 4.4]], 0.05, 7);
  k.tube([[4.4, 0.05, 0.6], [7, 0.05, 3], [12, 0.05, 2.2], [17.6, 0.05, 4]], 0.07, 7);
}

function workshop(b: RigBuilder, k: MeshKit): void {
  const rng = new Rng(1984);
  // Banco con herramientas y flexo.
  k.at([17.6, 0, -1], [0, -Math.PI / 2, 0], () => {
    k.use("madera");
    k.at([0, 1, 0], O, () => k.box(6.4, 0.14, 1.5, 0.02));
    k.use("casco");
    for (const x of [-2.4, 2.4]) k.at([x, 0.47, 0], O, () => k.box(1.3, 0.93, 1.3, 0.04));
    k.use("acero");
    for (const x of [-2.4, 2.4]) for (let i = 0; i < 4; i++) k.at([x, 0.2 + i * 0.21, 0.68], O, () => k.box(0.5, 0.04, 0.05, 0.01));
    k.use("cascoOscuro");
    k.at([0, 2.1, -0.75], O, () => k.box(6.2, 1.7, 0.08, 0.02));
    k.use("acero");
    for (let i = 0; i < 15; i++) k.at([-2.8 + i * 0.4, 2.35 - (i % 3) * 0.12, -0.68], [0, 0, rng.range(-0.1, 0.1)], () => k.box(0.07, rng.range(0.35, 0.8), 0.04, 0.012));
    k.use("metalOscuro");
    k.at([0.2, 1.08, 0.1], O, () => k.clutter(3, 1, 11, 0.24, 9));
    k.use("circuito");
    k.at([-1.2, 1.1, 0.2], [0, 0.3, 0], () => k.box(0.7, 0.04, 0.5, 0.005));
    k.use("aviso");
    k.tube([[1.9, 1.07, -0.3], [1.9, 1.9, -0.4], [1.5, 2.2, 0.1]], 0.025, 6);
    k.at([1.45, 2.14, 0.16], [2.6, 0, 0.3], () => k.lathe([[0.06, 0], [0.2, 0.26], [0.17, 0.26], [0.04, 0.02]], 16));
    k.use("luzBlanca");
    k.at([1.42, 2.02, 0.22], O, () => k.dome(0.07, 1, 10));
  });
  // Armarios, cajas y bidones junto a la pared.
  for (let i = 0; i < 5; i++) {
    k.use(i % 2 ? "casco" : "franja");
    k.at([18.7, 1.15, -8.5 - i * 1.05], O, () => k.box(1, 2.3, 1, 0.03));
    k.use("acero");
    k.at([18.18, 1.2, -8.2 - i * 1.05], O, () => k.box(0.04, 0.3, 0.05, 0.01));
  }
  for (let i = 0; i < 13; i++) {
    const q = rng.range(0.8, 1.7);
    k.use(rng.pick(["casco", "aviso", "madera", "cascoOscuro"] as const));
    k.at([-18 + rng.range(0, 4), q * 0.4 + (i > 8 ? 1.2 : 0), -10 - (i % 9) * 1.7], [0, rng.range(-0.3, 0.3), 0], () => k.box(q * 1.3, q * 0.8, q, 0.04));
  }
  for (let i = 0; i < 7; i++) {
    k.use(i % 3 ? "oxido" : "franja");
    k.at([16.4 + (i % 3) * 0.8, 0, -16 - Math.floor(i / 3) * 0.85], O, () => k.lathe([[0, 0], [0.36, 0], [0.36, 0.3], [0.38, 0.33], [0.36, 0.36], [0.36, 1], [0, 1]], 18));
  }
  // El rincón donde se vive: catre, cafetera, radio.
  k.at([16.4, 0, 21], [0, 0, 0], () => {
    k.use("oxido");
    for (const x of [-1, 1]) for (const z of [-0.45, 0.45]) k.tube([[x, 0, z], [x, 0.9, z]], 0.03, 6);
    k.use("lona");
    k.at([0, 0.5, 0], O, () => k.box(2.1, 0.16, 0.95, 0.06));
    k.at([0.75, 0.66, 0], O, () => k.box(0.5, 0.16, 0.7, 0.07));
    k.use("madera");
    k.at([-1.9, 0.4, 0], O, () => k.box(0.8, 0.8, 0.8, 0.02));
    k.use("cascoOscuro");
    k.at([-1.9, 1.02, 0], O, () => k.box(0.6, 0.4, 0.3, 0.03));
    k.use("luzAmbar");
    k.at([-2.02, 1.06, 0.16], O, () => k.box(0.24, 0.1, 0.02, 0.005));
    k.use("cobre");
    k.at([-1.62, 0.8, 0.26], O, () => k.lathe([[0.1, 0], [0.07, 0.14], [0.09, 0.24], [0, 0.27]], 14));
  });
  // Entreplanta con oficina: persianas y una luz que nadie apaga.
  k.use("metalOscuro");
  k.at([9, 5.2, 21.5], O, () => k.box(22, 0.3, 8, 0.04));
  for (const x of [0, 6, 12]) k.at([x, 2.6, 17.9], O, () => k.box(0.3, 5.2, 0.3, 0.03));
  k.use("casco");
  k.at([7, 7.4, 23], O, () => k.box(14, 4.2, 4.6, 0.06));
  for (let i = 0; i < 5; i++) {
    k.use("ventana");
    k.at([1.6 + i * 2.7, 7.6, 20.68], O, () => k.box(2.2, 1.6, 0.06, 0.01));
    k.use("metalOscuro");
    for (let n = 0; n < 9; n++) k.at([1.6 + i * 2.7, 6.95 + n * 0.17, 20.6], [0.5, 0, 0], () => k.box(2.1, 0.012, 0.1, 0.002));
  }
  k.use("aviso");
  for (const y of [5.9, 6.4]) k.tube([[-2, y, 17.7], [20, y, 17.7]], 0.03, 6);
  for (let i = 0; i <= 11; i++) k.tube([[-2 + i * 2, 5.3, 17.7], [-2 + i * 2, 6.4, 17.7]], 0.025, 5);
  k.use("metalOscuro");
  for (let i = 0; i < 15; i++) k.at([-6.6 + i * 0.32, 0.3 + i * 0.35, 18.6], O, () => k.box(0.36, 0.05, 1.4, 0.01));
  // Puente grúa y cables.
  k.use("aviso");
  k.at([0, 11.4, -14], O, () => k.box(25, 0.7, 0.5, 0.04));
  k.at([6, 10.7, -14], O, () => k.box(1.6, 0.8, 1, 0.08));
  k.use("metalOscuro");
  k.tube([[6, 10.4, -14], [6, 6.8, -14]], 0.035, 6);
  k.tube([[6, 6.8, -14], [6.2, 6.5, -14], [6.1, 6.2, -14], [5.85, 6.25, -14]], 0.06, 7);
  k.use("goma");
  for (let i = 0; i < 7; i++) k.cable([-13 + i * 3, 11 + (i % 2), -10 + i * 4], [-9 + i * 3.6, 11.6, -4 + i * 3.4], 1.4 + (i % 3) * 0.5, 0.035);
  // Rótulo de neón: una cerilla encendida sobre una ola.
  k.at([-9.5, 8.6, BACK - 0.75], [0, Math.PI, 0], () => {
    k.use("neon");
    k.tube([[-1.6, -1.2, 0], [0.7, 1.1, 0]], 0.05, 8);
    k.tube(Array.from({ length: 18 }, (_, i) => {
      const a = (i / 18) * Math.PI * 2;
      return [1 + Math.sin(a) * 0.42 * (1 - Math.cos(a) * 0.25), 1.75 - Math.cos(a) * 0.72 + (Math.cos(a) < -0.9 ? 0.3 : 0), 0] as P3;
    }), 0.05, 8, true);
    k.use("luzVerde");
    for (const dy of [0, -0.45]) k.tube(Array.from({ length: 25 }, (_, i) => [-3 + i * 0.25, -1.75 + dy + Math.sin(i * 0.78) * 0.18, 0] as P3), 0.04, 8);
  });
  for (const [x, z] of [[-9.5, 3.5], [3.4, -5.5], [12, 10], [3.4, -20]] as const) lampShade(k, x, z);
  b.lamp(k, [-W + 3, 4.6, FRONT + 1.6], "luzRoja", 0.14);
}

const LAMP_Y = 9.6;

function lampShade(k: MeshKit, x: number, z: number): void {
  k.at([x, LAMP_Y, z], O, () => {
    k.use("metalOscuro");
    k.tube([[0, 0.5, 0], [0, 4, 0]], 0.03, 5);
    k.use("cascoOscuro");
    k.lathe([[0.8, -0.1], [0.84, -0.08], [0.3, 0.42], [0.16, 0.62], [0, 0.64]], 26);
    k.lathe([[0, 0.3], [0.28, 0.34], [0.8, -0.1]].reverse() as P2[], 26);
    k.use("luzBlanca");
    k.at([0, 0.16, 0], [Math.PI, 0, 0], () => k.dome(0.2, 1, 16));
  });
}

/** El hangar del piloto. Se entra con `enter` y se sale con `leave`. */
export class HangarSet {
  readonly root = new THREE.Group();
  readonly maquina: DroneMachineRig;
  /** Donde se posa el dron activo: su origen está en el suelo. */
  readonly plataforma = new THREE.Object3D();
  readonly tablon = new CrtScreen(4.8, 3.1, { lineas: 300, curva: 0.03 });
  private readonly b = new RigBuilder(new MaterialSet({
    neon: { capa: "cristal", emisivo: THEME.color.amber, fuerza: 8 }, hormigon: { capa: "hormigon", tinte: "#a8a39a", rugosidad: 0.55, polvo: 0.12, oxido: 0.12, relieve: 0.35 },
  }));
  private readonly leaves: THREE.Group[] = [];
  private readonly lamps: PoolLight[] = [];
  private readonly extras: { dispose: () => void }[] = [];
  private door = 1;
  private doorGoal = 1;
  private clock = 0;
  private readonly pre = (r: THREE.WebGLRenderer): void => this.engine.atmosphere.update(r);

  constructor(private readonly engine: Engine, private readonly lights: LightPool, particles: ParticleField) {
    const b = this.b;
    b.part(b.root, O, (k) => {
      shell(k);
      markings(k);
      workshop(b, k);
      k.at([19.2, 3.1, 12.6], [0, -Math.PI / 2, 0], () => {
        k.use("cascoOscuro");
        for (const [x, y, w, h] of [[0, 1.75, 5.4, 0.3], [0, -1.75, 5.4, 0.3], [-2.57, 0, 0.3, 3.6], [2.57, 0, 0.3, 3.6]] as const) k.at([x, y, 0.1], O, () => k.box(w, h, 0.4, 0.05));
        k.at([0, 0, -0.2], O, () => k.box(5.2, 3.5, 0.3, 0.04));
        k.use("aviso");
        k.at([0, -2.05, 0.3], [0.4, 0, 0], () => k.box(5, 0.08, 0.5, 0.02));
        for (let i = 0; i < 10; i++) {
          k.use(i % 4 === 1 ? "luzRoja" : i % 3 ? "acero" : "luzVerde");
          k.at([-2 + i * 0.44, -1.98, 0.36], [0.4, 0, 0], () => k.box(0.16, 0.06, 0.16, 0.015));
        }
      });
    });
    for (const s of [-1, 1]) {
      this.leaves.push(b.part(b.root, [s * 5.4, 0, FRONT], (k) => k.at([s * 5.4, 5.2, FRONT], O, () => {
        k.use("cascoOscuro");
        k.box(10.8, 10.4, 0.5, 0.06);
        k.use("franja");
        for (let i = 0; i < 4; i++) k.at([0, -4 + i * 2.7, 0.3], O, () => k.box(10.2, 0.3, 0.16, 0.03));
        k.use("aviso");
        for (let i = 0; i < 6; i++) k.at([-s * 4.9, -4.4 + i * 1.7, 0.32], [0, 0, 0.7], () => k.box(1.2, 0.22, 0.05, 0.01));
      })));
    }
    b.part(b.root, O, (k) => {
      // Frontis alrededor del hueco de la puerta.
      k.use("hormigon");
      k.mirror(() => k.at([W * 0.76 + 0.4, 5, FRONT - 0.8], O, () => k.box(W * 0.48, 10.8, 0.7, 0.08)));
      k.at([0, 12.7, FRONT - 0.8], O, () => k.box(W * 1.7, 4.6, 0.7, 0.08));
    });

    this.tablon.mesh.position.set(18.95, 3.1, 12.6);
    this.tablon.mesh.rotation.y = -Math.PI / 2;
    this.plataforma.position.set(3.4, 0.02, -5.5);
    this.maquina = new DroneMachineRig(particles, lights);
    this.maquina.root.position.set(-9.5, 0, 3.5);
    this.root.add(b.root, this.tablon.mesh, this.plataforma, this.maquina.root);
    this.addMissileRack();
    this.addOutside();
    this.addLamps();
  }

  private addMissileRack(): void {
    const ids = ["avispa", "arpon", "martillo", "sirena", "cerilla"] as const;
    this.b.part(this.b.root, O, (k) => {
      k.use("oxido");
      for (const z of [2.6, 7.4]) for (const x of [17.4, 18.8]) k.at([x, 1.3, z], O, () => k.box(0.1, 2.6, 0.1, 0.01));
      for (const y of [0.5, 1.2, 1.9]) for (const z of [3.2, 5, 6.8]) k.at([18.1, y - 0.16, z], O, () => k.box(1.5, 0.08, 0.12, 0.01));
    });
    for (let i = 0; i < 9; i++) {
      const m = buildMissile(ids[i % ids.length]);
      m.root.position.set(17.65 + (i % 3) * 0.45, 0.62 + Math.floor(i / 3) * 0.7, 5);
      this.root.add(m.root);
    }
  }

  private addOutside(): void {
    const material = new THREE.ShaderMaterial({
      vertexShader: "out vec3 vWp; void main(){ vWp=(modelMatrix*vec4(position,1.)).xyz; gl_Position=projectionMatrix*viewMatrix*vec4(vWp,1.); }",
      fragmentShader: OUTSIDE, uniforms: { ...G } as Uniforms, glslVersion: THREE.GLSL3, side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(700, 420), material);
    mesh.position.set(0, 20, FRONT - 170);
    this.root.add(mesh);
    this.extras.push(mesh.geometry, material);
  }

  private addLamps(): void {
    const cone = new THREE.CylinderGeometry(0.1, 1, 1, 36, 6, true).translate(0, -0.5, 0);
    const warm = linear("#ffd9a0");
    const material = fxMaterial(CONE_VERTEX, CONE_FRAGMENT, { uTint: { value: warm }, uPower: { value: 0.16 } } as Uniforms);
    this.extras.push(cone, material);
    for (const [x, z, power] of [[-9.5, 3.5, 230], [3.4, -5.5, 330], [12, 10, 200], [3.4, -20, 170]] as const) {
      const mesh = new THREE.Mesh(cone, material);
      mesh.position.set(x, LAMP_Y - 0.05, z);
      mesh.scale.set(5.6, LAMP_Y, 5.6);
      mesh.layers.set(LAYER.fx);
      this.root.add(mesh);
      this.lamps.push(this.lights.add({ pos: new THREE.Vector3(x, LAMP_Y - 0.6, z), color: warm, fuerza: power, radio: 26 }));
    }
    this.lamps.push(this.lights.add({ pos: new THREE.Vector3(16.8, 3.2, 12.6), color: linear(THEME.color.amber), fuerza: 16, radio: 9 }));
    this.lamps.push(this.lights.add({ pos: new THREE.Vector3(-9.5, 8.6, BACK - 2), color: linear(THEME.color.amber), fuerza: 30, radio: 13 }));
    this.lamps.push(this.lights.add({ pos: new THREE.Vector3(7, 7, 18.4), color: linear("#ffc070"), fuerza: 22, radio: 14 }));
  }

  enter(): void {
    this.engine.outdoor = false;
    this.engine.scene.add(this.root);
    this.engine.prePasses.add(this.pre);
    // Casi todo es luz de taller; un quinto deja pasar el sol real por la puerta, con sus sombras.
    G.uIndoor.value = 0.8;
    G.uIndoorColor.value.set("#ffdcae").multiplyScalar(0.8);
    this.lamps.forEach((l) => (l.activa = true));
  }  leave(): void {
    this.engine.outdoor = true;
    this.engine.scene.remove(this.root);
    this.engine.prePasses.delete(this.pre);
    G.uIndoor.value = 0;
    this.lamps.forEach((l) => (l.activa = false));
    this.maquina.setLit(false);
  }

  /** 1 abierta, 0 cerrada. Las hojas tardan lo que pesan. */
  setDoor(open: number, instant = false): void {
    this.doorGoal = THREE.MathUtils.clamp(open, 0, 1);
    if (instant) this.door = this.doorGoal;
  }

  update(dt: number): void {
    this.clock += dt;
    this.door += THREE.MathUtils.clamp(this.doorGoal - this.door, -dt * 0.4, dt * 0.4);
    const slide = THREE.MathUtils.smoothstep(this.door, 0, 1) * 10.4;
    this.leaves.forEach((l, i) => (l.position.x = (i ? 1 : -1) * (5.4 + slide)));
    const moving = Math.abs(this.doorGoal - this.door) > 0.001;
    this.b.mats.glow("luzRoja", moving ? 0.4 + 0.8 * Math.max(0, Math.sin(this.clock * 9)) : 0.3);
    // El neón es viejo y a veces duda.
    const doubt = Math.sin(this.clock * 0.37) > 0.985 ? 0.35 + 0.65 * Math.abs(Math.sin(this.clock * 41)) : 1;
    this.b.mats.glow("neon", doubt);
    this.lamps[5].fuerza = 30 * doubt;
    this.maquina.update(dt);
  }

  dispose(): void {
    this.leave();
    this.lamps.forEach((l) => this.lights.remove(l));
    this.maquina.dispose();
    this.tablon.dispose();
    this.extras.forEach((e) => e.dispose());
    this.b.dispose();
  }
}
