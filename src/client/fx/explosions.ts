import * as THREE from "three";
import { THEME } from "../../shared/theme.ts";
import type { Vec3 } from "../../shared/vec.ts";
import { G, LAYER, linear } from "../engine/globals.ts";
import { disposeMaterial, litMaterial } from "../engine/surface.ts";
import { layerOf, tileOf } from "../engine/textureForge.ts";
import { fxMaterial } from "./common.ts";
import type { HeatHaze } from "./heat.ts";
import type { LightPool } from "./lights.ts";
import type { ParticleField } from "./particles.ts";

export type BlastSurface = "tierra" | "mar" | "aire" | "metal";

const BALL_VERTEX = "uniform vec4 uBall; out vec3 vWp; void main(){ vWp=uBall.xyz+position*uBall.w*1.08; gl_Position=projectionMatrix*viewMatrix*vec4(vWp,1.); }";

/** Bola de fuego con volumen: se recorre por dentro y cada punto arde, humea o deja pasar la luz. */
const BALL_FRAGMENT = /* glsl */ `
in vec3 vWp; out vec4 o; uniform vec4 uBall; uniform float uK,uSeed; uniform int uSteps;
void main(){
  vec3 d=normalize(vWp-uCam),c=uCam-uBall.xyz; float R=uBall.w,b=dot(c,d),h=b*b-dot(c,c)+R*R; if(h<=0.) discard; h=sqrt(h);
  vec2 uv=gl_FragCoord.xy/uRes; float t0=max(-b-h,0.),t1=min(-b+h,viewZ(uv)*length(viewRay(uv))); if(t1<=t0) discard;
  float dt=(t1-t0)/float(uSteps),t=t0+dt*ign(gl_FragCoord.xy),T=1.; vec3 S=vec3(0.); vec3 mid=c+d*max(-b,0.); vec3 lit=smokeLight(uBall.xyz+mid,normalize(mid+uKeyDir*R*.5),.7);
  float cool=pow(uK,.55),thin=1.-smoothstep(.45,1.,uK);
  for(int i=0;i<uSteps;i++){
    vec3 p=(c+d*t)/R; t+=dt; float r=length(p); if(r>1.) continue; vec3 q=p*(.62-.18*uK)+uSeed*vec3(3.1,7.7,5.3)-vec3(0.,uK*.28,0.); vec4 a=n3(q),f=n3(q*2.7+.15);
    float edge=r+(.5-a.g)*.95+(.5-f.b)*.42,den=smoothstep(.82,.42,edge)*thin; if(den<.004) continue;
    float heat=clamp(1.42-r*.55-cool*1.55+(a.r-.5)*.9+(f.g-.5)*.4,0.,1.2),k=1.-exp(-den*dt/R*9.);
    vec3 e=fire(heat)*1.5+lit*mix(vec3(.05,.046,.042),vec3(.2,.185,.17),f.r)*(.55+.6*max(dot(p,uKeyDir),0.)); S+=T*k*e; T*=1.-k; if(T<.01) break;
  }
  if(T>.997) discard; vec3 wp=uBall.xyz+mid; vec3 air=uIndoor>.5?vec3(1.):airT(wp); o=vec4(S*air+(uIndoor>.5?vec3(0.):airColor(d)*(1.-air)*(1.-T)),1.-T);
}`;

interface Ball {
  mesh: THREE.Mesh;
  ball: THREE.Vector4;
  u: THREE.ShaderMaterial["uniforms"];
  radio: number;
  edad: number;
  vida: number;
  origen: THREE.Vector3;
}

const DEBRIS = 700;

const DEBRIS_VERTEX = /* glsl */ `
in vec4 aPos; in vec4 aVel; in vec4 aRot; in vec4 aSize; uniform float uTime; out vec3 vWp,vN,vOp; out float vAge;
void main(){
  float age=uTime-aPos.w; vAge=age; vOp=position*aSize.xyz; vN=normal; vWp=aPos.xyz; if(age<0.||age>aSize.w){ gl_Position=vec4(0.,0.,2.,1.); return; }
  // Al tocar el suelo se queda donde cayó.
  float t=min(age,aVel.w),a=aRot.w*t,s=sin(a),c=cos(a); vec3 k=aRot.xyz,p=position*aSize.xyz*smoothstep(aSize.w,aSize.w*.85,age); p=p*c+cross(k,p)*s+k*dot(k,p)*(1.-c); vec3 n=normalize(normal/aSize.xyz); n=n*c+cross(k,n)*s+k*dot(k,n)*(1.-c);
  vN=n; vWp=aPos.xyz+aVel.xyz*t-vec3(0.,4.9*t*t,0.)+p; gl_Position=projectionMatrix*viewMatrix*vec4(vWp,1.);
}`;

const DEBRIS_FRAGMENT = /* glsl */ `
in vec3 vWp,vN,vOp; in float vAge; out vec4 o;
void main(){
  vec3 g=normalize(vN),n; Tex t=triplanar(vOp*${(1 / tileOf("chapaOxidada")).toFixed(3)}+.3,g,${layerOf("chapaOxidada").toFixed(1)},1.,n); float burn=n3(vOp*2.3).g; vec3 c=mix(t.c,vec3(.014),smoothstep(.3,.6,burn)*.85);
  float hot=exp(-vAge*.9)*smoothstep(.35,.7,burn); Surf s=Surf(vWp,normalize(g+(n-g)*.5),g,normalize(uCam-vWp),c,.8,t.m*.5,cavity(t.h),vec3(26.,5.5,.6)*hot*hot,0.); o=vec4(shade(s),1.);
}`;

const rnd = (a: number, b: number): number => a + Math.random() * (b - a);

/** Explosiones completas: destello, fuego, humo, chispas, escombros, onda y luz. */
export class Explosions {
  readonly group = new THREE.Group();
  private readonly balls: Ball[];
  private readonly shape = new THREE.IcosahedronGeometry(1, 3);
  private readonly debris: THREE.Mesh;
  private readonly bits: THREE.InstancedBufferAttribute[];
  private nextBit = 0;
  private debrisEnd = -1e6;
  private readonly warm = linear(THEME.paint.engineGlow);

  /** `densidad` de 0 a 1 sale del nivel gráfico. */
  constructor(private readonly particles: ParticleField, private readonly lights: LightPool, private readonly heat: HeatHaze, private readonly densidad = 1) {
    this.balls = Array.from({ length: 10 }, () => {
      const ball = new THREE.Vector4();
      const material = fxMaterial(BALL_VERTEX, BALL_FRAGMENT, { uBall: { value: ball }, uK: { value: 0 }, uSeed: { value: 0 }, uSteps: { value: Math.round(14 + densidad * 22) } }, { side: THREE.BackSide });
      const mesh = new THREE.Mesh(this.shape, material);
      mesh.frustumCulled = false;
      mesh.visible = false;
      mesh.layers.set(LAYER.fx);
      mesh.renderOrder = 12;
      this.group.add(mesh);
      return { mesh, ball, u: material.uniforms, radio: 1, edad: 99, vida: 1, origen: new THREE.Vector3() };
    });
    const shard = new THREE.IcosahedronGeometry(1, 0);
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute("position", shard.getAttribute("position"));
    g.setAttribute("normal", shard.getAttribute("normal"));
    g.instanceCount = DEBRIS;
    this.bits = ["aPos", "aVel", "aRot", "aSize"].map((name) => {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(DEBRIS * 4), 4);
      a.setUsage(THREE.DynamicDrawUsage);
      g.setAttribute(name, a);
      return a;
    });
    for (let i = 0; i < DEBRIS; i++) {
      this.bits[0].setW(i, -1e6);
      this.bits[3].setXYZW(i, 1, 1, 1, 0);
    }
    this.debris = new THREE.Mesh(g, litMaterial({ vertex: DEBRIS_VERTEX, fragment: DEBRIS_FRAGMENT }));
    this.debris.frustumCulled = false;
    this.debris.visible = false;
    this.debris.layers.enable(LAYER.shadow);
    this.group.add(this.debris);
  }

  /** `power` 1 es un misil medio; 4, un depósito entero. `ground` es la altura del suelo debajo. */
  spawn(pos: Vec3, power: number, surface: BlastSurface, ground = pos.y): void {
    const root = Math.sqrt(power);
    const R = 7.5 * power ** 0.62;
    const p = new THREE.Vector3(pos.x, pos.y, pos.z);
    this.fireball(p, surface === "mar" ? R * 0.75 : R, 1.7 + root * 0.9);
    this.lights.flash(p.clone().add(new THREE.Vector3(0, R * 0.4, 0)), this.warm, 30000 * power, 170 * root, 0.55 + root * 0.35);
    this.heat.spawn("onda", p, R * 6.5, 0.5 + root * 0.16, Math.min(1.6, root));
    this.heat.spawn("calor", p, R * 1.7, 3 + root, 1);
    this.sparks(p, power, R);
    this.smoke(p, power, R, surface);
    if (surface === "tierra") this.dust(p, power, R, ground);
    if (surface === "mar") this.splash(p, power, R);
    if (surface !== "mar") this.shards(p, power, R, surface === "aire" ? ground : Math.min(ground, pos.y));
  }

  private count(n: number): number {
    return Math.max(2, Math.round(Math.min(n, 160) * (0.35 + 0.65 * this.densidad)));
  }

  private dir(up = 0): THREE.Vector3 {
    return new THREE.Vector3(rnd(-1, 1), rnd(-1, 1) + up, rnd(-1, 1)).normalize();
  }

  private fireball(p: THREE.Vector3, radio: number, vida: number): void {
    const b = this.balls.reduce((a, c) => (c.edad / c.vida > a.edad / a.vida ? c : a));
    b.origen.copy(p);
    b.radio = radio;
    b.edad = 0;
    b.vida = vida;
    b.u.uSeed.value = Math.random();
    b.mesh.visible = true;
    b.ball.set(p.x, p.y, p.z, radio * 0.3);
    b.u.uK.value = 0;
  }

  private sparks(p: THREE.Vector3, power: number, R: number): void {
    for (let i = 0; i < this.count(60 * power); i++) {
      this.particles.spawn({ tipo: "chispa", pos: p, vel: this.dir(0.35).multiplyScalar(rnd(12, 62) * power ** 0.3), vida: rnd(0.5, 2.2), tam0: rnd(0.05, 0.13), tam1: 0.02, calor: rnd(0.7, 1.15) });
    }
    for (let i = 0; i < this.count(22 * power); i++) {
      const d = this.dir(0.5);
      this.particles.spawn({ tipo: "brasa", pos: p.clone().addScaledVector(d, R * 0.4), vel: d.multiplyScalar(rnd(4, 18)), vida: rnd(2, 5), tam0: rnd(0.05, 0.12), tam1: 0.03, calor: rnd(0.6, 0.95) });
    }
    for (let i = 0; i < this.count(9 * power); i++) {
      const d = this.dir(0.3);
      this.particles.spawn({ tipo: "fuego", pos: p.clone().addScaledVector(d, R * 0.35), vel: d.multiplyScalar(R * 1.6), vida: rnd(0.35, 0.8), tam0: R * 0.22, tam1: R * 0.5, calor: 1.05 });
    }
  }

  private smoke(p: THREE.Vector3, power: number, R: number, surface: BlastSurface): void {
    const dark = surface === "mar" ? new THREE.Color(0.5, 0.52, 0.53) : new THREE.Color(0.085, 0.08, 0.075);
    for (let i = 0; i < this.count(20 * power); i++) {
      const d = this.dir(0.7);
      this.particles.spawn({
        tipo: "humo", pos: p.clone().addScaledVector(d, R * rnd(0.1, 0.6)), vel: d.multiplyScalar(R * rnd(0.4, 1.3)), vida: rnd(5, 9 + power * 2.5), tam0: R * 0.28, tam1: R * rnd(0.8, 1.6),
        color: dark, opacidad: 0.72, calor: rnd(0, 0.75), gravedad: rnd(1.6, 5), retraso: rnd(0.08, 0.5),
      });
    }
    // Hilos de humo que siguen a los trozos más grandes.
    for (let i = 0; i < this.count(5 * power); i++) {
      const v = this.dir(0.8).multiplyScalar(rnd(14, 30));
      for (let n = 0; n < 9; n++) {
        const t = n * 0.09;
        this.particles.spawn({
          tipo: "humo", pos: { x: p.x + v.x * t, y: p.y + v.y * t - 4.9 * t * t, z: p.z + v.z * t }, vel: { x: 0, y: 0.6, z: 0 }, vida: rnd(2, 3.6), tam0: 0.35 + n * 0.04, tam1: 2.2, color: dark, opacidad: 0.55, calor: 0.5 - n * 0.05, retraso: t,
        });
      }
    }
  }

  private dust(p: THREE.Vector3, power: number, R: number, ground: number): void {
    const color = new THREE.Color(0.36, 0.29, 0.22);
    const n = this.count(30 * power);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + rnd(-0.1, 0.1);
      this.particles.spawn({ tipo: "polvo", pos: { x: p.x + Math.cos(a) * R * 0.5, y: ground + 0.6, z: p.z + Math.sin(a) * R * 0.5 }, vel: { x: Math.cos(a) * R * 3.4, y: rnd(0.6, 3), z: Math.sin(a) * R * 3.4 }, vida: rnd(2.5, 6), tam0: R * 0.16, tam1: R * rnd(0.55, 1), color, opacidad: 0.5 });
    }
    for (let i = 0; i < this.count(14 * power); i++) {
      const v = this.dir(1.6).multiplyScalar(rnd(12, 34) * power ** 0.25);
      this.particles.spawn({ tipo: "polvo", pos: p, vel: v, vida: rnd(1.4, 3), tam0: R * 0.08, tam1: R * 0.4, color, opacidad: 0.75, gravedad: -8, arrastre: 0.9 });
    }
  }

  private splash(p: THREE.Vector3, power: number, R: number): void {
    const n = this.count(64 * power);
    for (let i = 0; i < n; i++) {
      const a = rnd(0, Math.PI * 2);
      const out = rnd(0, 1) ** 1.5;
      const up = rnd(16, 38) * (1 - out * 0.65) * power ** 0.3;
      this.particles.spawn({ tipo: "agua", pos: { x: p.x + Math.cos(a) * out * R * 0.4, y: 0.2, z: p.z + Math.sin(a) * out * R * 0.4 }, vel: { x: Math.cos(a) * out * 13, y: up, z: Math.sin(a) * out * 13 }, vida: rnd(1.6, 3.6), tam0: R * 0.1, tam1: R * rnd(0.3, 0.6), retraso: rnd(0, 0.14) });
    }
    for (let i = 0; i < n / 3; i++) {
      const a = (i / (n / 3)) * Math.PI * 2;
      this.particles.spawn({ tipo: "agua", pos: { x: p.x + Math.cos(a) * R * 0.6, y: 0.4, z: p.z + Math.sin(a) * R * 0.6 }, vel: { x: Math.cos(a) * R * 2.2, y: 1.5, z: Math.sin(a) * R * 2.2 }, vida: rnd(2, 4), tam0: R * 0.14, tam1: R * 0.6, opacidad: 0.4, gravedad: -0.6 });
    }
  }

  private shards(p: THREE.Vector3, power: number, R: number, ground: number): void {
    for (let i = 0; i < this.count(26 * power); i++) {
      const v = this.dir(0.7).multiplyScalar(rnd(8, 40) * power ** 0.25);
      const start = p.clone().addScaledVector(v, 0.02);
      const s = rnd(0.08, 0.42) * power ** 0.3;
      const fall = Math.max(0, start.y - ground);
      const land = (v.y + Math.sqrt(v.y * v.y + 19.6 * fall)) / 9.8;
      const axis = this.dir();
      const k = this.nextBit;
      const life = rnd(7, 16) + R * 0.1;
      const now = G.uTime.value;
      this.bits[0].setXYZW(k, start.x, start.y, start.z, now);
      this.bits[1].setXYZW(k, v.x, v.y, v.z, Math.max(0, land));
      this.bits[2].setXYZW(k, axis.x, axis.y, axis.z, rnd(4, 19));
      this.bits[3].setXYZW(k, s * rnd(0.6, 2.2), s * rnd(0.12, 0.5), s, life);
      if (now + life > this.debrisEnd) this.debrisEnd = now + life;
      this.nextBit = (k + 1) % DEBRIS;
    }
    this.debris.visible = G.uTime.value < this.debrisEnd;
    for (const a of this.bits) a.needsUpdate = true;
  }

  update(dt: number): void {
    this.debris.visible = G.uTime.value < this.debrisEnd;
    for (const b of this.balls) {
      if (!b.mesh.visible) continue;
      b.edad += dt;
      const k = b.edad / b.vida;
      if (k >= 1) {
        b.mesh.visible = false;
        continue;
      }
      // Crece de golpe y después solo se hincha y sube.
      const grow = 0.3 + 0.7 * (1 - Math.exp(-b.edad * 9)) + 0.45 * k;
      b.ball.set(b.origen.x, b.origen.y + b.radio * 0.9 * k * k + b.radio * 0.2 * k, b.origen.z, b.radio * grow);
      b.u.uK.value = k;
    }
  }

  clear(): void {
    for (const b of this.balls) {
      b.mesh.visible = false;
      b.edad = 99;
    }
    for (let i = 0; i < DEBRIS; i++) this.bits[0].setW(i, -1e6);
    this.debrisEnd = -1e6;
    this.debris.visible = false;
    this.bits[0].needsUpdate = true;
  }

  dispose(): void {
    this.group.removeFromParent();
    this.balls.forEach((b) => (b.mesh.material as THREE.Material).dispose());
    this.shape.dispose();
    this.debris.geometry.dispose();
    disposeMaterial(this.debris.material as THREE.Material);
  }
}
