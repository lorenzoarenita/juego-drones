import * as THREE from "three";
import { PALETTES } from "../../shared/theme.ts";
import type { ClimateSpec, PaletteKind, WeatherKind } from "../../shared/types.ts";
import { G, LAYER, linear, type Uniforms } from "../engine/globals.ts";
import { DEPTH_GLSL, PBR_GLSL } from "../engine/glsl.ts";
import { FX_BLEND } from "../engine/pass.ts";
import type { QualityDef } from "../engine/quality.ts";
import type { Atmosphere } from "./atmosphere.ts";

/** Estado del aire. Todo es numérico para poder pasar de un tiempo a otro sin cortes. */
interface Air {
  base: number;
  techo: number;
  cobertura: number;
  densidad: number;
  niebla: number;
  nieblaAltura: number;
  barranco: number;
  polvo: number;
  lluvia: number;
  gris: number;
  tormenta: number;
  viento: number;
}

const AIR: Record<WeatherKind, Air> = {
  despejado: { base: 1500, techo: 2300, cobertura: 0.24, densidad: 0.9, niebla: 0.000018, nieblaAltura: 240, barranco: 0.25, polvo: 0.12, lluvia: 0, gris: 0, tormenta: 0, viento: 0.8 },
  nubes: { base: 1050, techo: 2250, cobertura: 0.5, densidad: 1, niebla: 0.00003, nieblaAltura: 260, barranco: 0.45, polvo: 0.08, lluvia: 0, gris: 0.12, tormenta: 0, viento: 1 },
  mar_de_nubes: { base: 330, techo: 690, cobertura: 0.86, densidad: 1.25, niebla: 0.00004, nieblaAltura: 200, barranco: 0.9, polvo: 0.02, lluvia: 0, gris: 0.05, tormenta: 0, viento: 0.6 },
  tormenta: { base: 620, techo: 3300, cobertura: 0.82, densidad: 1.5, niebla: 0.0001, nieblaAltura: 420, barranco: 0.8, polvo: 0, lluvia: 1, gris: 0.72, tormenta: 1, viento: 2 },
  polvo: { base: 2300, techo: 3000, cobertura: 0.2, densidad: 0.6, niebla: 0.00022, nieblaAltura: 420, barranco: 0.2, polvo: 1, lluvia: 0, gris: 0.25, tormenta: 0, viento: 1.7 },
  niebla: { base: 760, techo: 1300, cobertura: 0.66, densidad: 0.9, niebla: 0.0011, nieblaAltura: 95, barranco: 1.5, polvo: 0, lluvia: 0.06, gris: 0.45, tormenta: 0, viento: 0.35 },
};

const DROP_VERTEX = PBR_GLSL.replace("precision highp sampler2DShadow;", "precision highp sampler2DShadow;")
  // El sombreador de vértices no tiene posición de píxel ni derivadas: solo necesita las variables.
  .slice(0, PBR_GLSL.indexOf("float lumi")) + /* glsl */ `
uniform float uBox,uLen,uWide,uAmount; uniform vec3 uVel,uCamVel,uShift; out vec2 vUv; out float vZ,vFade;
void main(){
  vec3 p=mod(position*uBox+uShift-uCam,uBox)-uBox*.5,v=uVel-uCamVel; float sp=length(v); vec3 d=sp>.01?v/sp:vec3(0.,1.,0.);
  float on=step(fract(position.x*71.3+position.z*13.7),uAmount),len=max(uLen*sp,uWide); vec3 side=normalize(cross(d,normalize(p+vec3(1e-4))));
  vec3 rel=p+(side*(uv.x-.5)*uWide+d*(uv.y-.5)*len)*on; vUv=uv; vFade=smoothstep(uBox*.5,uBox*.3,length(p))*smoothstep(.4,1.6,length(p));
  gl_Position=projectionMatrix*viewMatrix*vec4(uCam+rel,1.); vZ=gl_Position.w;
}`;

const DROP_FRAGMENT = PBR_GLSL + DEPTH_GLSL + /* glsl */ `
in vec2 vUv; in float vZ,vFade; out vec4 o; uniform vec3 uTint; uniform float uAlpha;
void main(){
  vec2 q=vUv*2.-1.; float a=(1.-q.x*q.x)*(1.-q.y*q.y)*vFade*uAlpha*softDepth(vZ,.4); if(a<.002) discard;
  vec3 dir=normalize(uCamRot*viewRay(gl_FragCoord.xy/uRes)); float f=pow(max(dot(dir,uKeyDir),0.),6.);
  vec3 c=uTint*(irradiance(vec3(0.,1.,0.))*.9+uKeyColor*(.02+.32*f)*cloudShadow(uCam)+vec3(.7,.8,1.)*uFlash.w*.4);
  for(int i=0;i<uLightCount;i++){ float d2=dot(uLightPos[i].xyz-uCam,uLightPos[i].xyz-uCam),r=uLightPos[i].w; if(d2<r*r) c+=uTint*uLightCol[i]*(1.-d2/(r*r))/(d2+40.)*.1; }
  o=vec4(c*a,a*.6);
}`;

const BOLT_VERTEX = /* glsl */ `
in vec3 aDir; in vec2 aSide; uniform vec3 uCam; out float vAcross,vZ,vMain;
void main(){
  vec3 w=position; float d=distance(w,uCam); vec3 s=normalize(cross(aDir,w-uCam)); w+=s*aSide.x*max(aSide.y,d*.0011*aSide.y); vAcross=aSide.x; vMain=aSide.y;
  gl_Position=projectionMatrix*viewMatrix*vec4(w,1.); vZ=gl_Position.w;
}`;

const BOLT_FRAGMENT = PBR_GLSL + DEPTH_GLSL + /* glsl */ `
in float vAcross,vZ,vMain; out vec4 o; uniform float uPower;
void main(){ float x=abs(vAcross),core=smoothstep(.3,.05,x),halo=pow(1.-x,3.)*.12; o=vec4((core*vec3(9.,10.,13.)+halo*vec3(3.,4.,9.))*uPower*min(vMain,1.5)*softDepth(vZ,8.),0.); }`;

/** Partículas que rodean siempre a la cámara: lluvia o motas en suspensión. */
class Drizzle {
  readonly mesh: THREE.Mesh;
  private readonly shift = new THREE.Vector3();
  readonly u: Uniforms;

  constructor(count: number, private readonly box: number, len: number, wide: number, tint: THREE.Color, alpha: number) {
    const pos = new Float32Array(count * 12);
    const uv = new Float32Array(count * 8);
    const index = new Uint32Array(count * 6);
    for (let i = 0; i < count; i++) {
      const s = [Math.random(), Math.random(), Math.random()];
      for (let c = 0; c < 4; c++) {
        pos.set(s, i * 12 + c * 3);
        uv.set([c & 1, c >> 1], i * 8 + c * 2);
      }
      index.set([0, 1, 2, 1, 3, 2].map((v) => v + i * 4), i * 6);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
    g.setIndex(new THREE.BufferAttribute(index, 1));
    this.u = {
      ...G, uBox: { value: box }, uLen: { value: len }, uWide: { value: wide }, uAmount: { value: 0 }, uAlpha: { value: alpha }, uTint: { value: tint },
      uVel: { value: new THREE.Vector3() }, uCamVel: { value: new THREE.Vector3() }, uShift: { value: this.shift },
    } as Uniforms;
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({ vertexShader: DROP_VERTEX, fragmentShader: DROP_FRAGMENT, glslVersion: THREE.GLSL3, side: THREE.DoubleSide, uniforms: this.u, ...FX_BLEND }));
    this.mesh.frustumCulled = false;
    this.mesh.layers.set(LAYER.fx);
    this.mesh.renderOrder = 5;
  }

  update(dt: number, amount: number, velocity: THREE.Vector3, camVelocity: THREE.Vector3): void {
    this.mesh.visible = amount > 0.01;
    this.u.uAmount.value = amount;
    (this.u.uVel.value as THREE.Vector3).copy(velocity);
    (this.u.uCamVel.value as THREE.Vector3).copy(camVelocity);
    this.shift.addScaledVector(velocity, dt);
    for (const k of ["x", "y", "z"] as const) this.shift[k] %= this.box;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}

/** Tiempo atmosférico: nubes, niebla, lluvia, polvo y relámpagos con sus transiciones. */
export class Weather {
  readonly group = new THREE.Group();
  kind: WeatherKind = "nubes";
  /** Aviso de rayo con su distancia en metros, para el trueno. */
  onThunder: ((distance: number) => void) | null = null;
  private now: Air = { ...AIR.nubes };
  private goal: Air = { ...AIR.nubes };
  private readonly rain: Drizzle;
  private readonly motes: Drizzle;
  private readonly bolt: THREE.Mesh;
  private readonly boltPower = { value: 0 };
  private nextStrike = 4;
  private flash = 0;
  private strikeAge = 9;

  constructor(private readonly atmosphere: Atmosphere, private readonly clima: ClimateSpec, palette: PaletteKind, q: QualityDef) {
    G.uHaze.value.copy(linear(PALETTES[palette].haze));
    this.rain = new Drizzle(Math.round(16000 * q.particulas), 46, 0.017, 0.014, new THREE.Color(0.75, 0.85, 1), 0.34);
    this.motes = new Drizzle(Math.round(3600 * q.particulas), 38, 0.004, 0.028, linear(PALETTES[palette].haze), 0.5);
    this.bolt = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.ShaderMaterial({
      vertexShader: BOLT_VERTEX, fragmentShader: BOLT_FRAGMENT, glslVersion: THREE.GLSL3, side: THREE.DoubleSide, uniforms: { ...G, uPower: this.boltPower } as Uniforms, ...FX_BLEND,
    }));
    this.bolt.frustumCulled = false;
    this.bolt.visible = false;
    this.bolt.layers.set(LAYER.fx);
    this.group.add(this.rain.mesh, this.motes.mesh, this.bolt);
  }

  /** Fuerza del viento de 0 a 1, para las olas. */
  get windForce(): number {
    return Math.min(1, (0.15 + this.clima.viento * 0.6) * this.now.viento);
  }

  set(kind: WeatherKind, instant = false): void {
    this.kind = kind;
    const a = AIR[kind];
    const c = this.clima;
    this.goal = {
      ...a,
      cobertura: Math.min(0.95, a.cobertura * (0.8 + 0.4 * c.nubosidad)),
      barranco: a.barranco * (0.3 + 1.2 * c.humedad),
      polvo: Math.min(1, a.polvo + c.polvo * 0.35),
    };
    if (instant) this.now = { ...this.goal };
  }

  update(dt: number, cam: THREE.Vector3): void {
    const k = 1 - Math.exp(-dt * 0.22);
    for (const key of Object.keys(this.now) as (keyof Air)[]) this.now[key] += (this.goal[key] - this.now[key]) * k;
    const n = this.now;
    G.uCloud.value.set(n.base, n.techo, n.cobertura, n.densidad);
    G.uFog.value.set(n.niebla, n.nieblaAltura, n.barranco, n.polvo);
    const a = THREE.MathUtils.degToRad(this.clima.direccionViento);
    const speed = (3 + this.clima.viento * 15) * n.viento;
    const gust = 0.5 + 0.5 * Math.sin(G.uTime.value * 0.31) * Math.sin(G.uTime.value * 0.17 + 1.3);
    G.uWind.value.set(Math.sin(a), -Math.cos(a), speed, gust);
    G.uCloudOffset.value.x += Math.sin(a) * speed * 1.6 * dt;
    G.uCloudOffset.value.y -= Math.cos(a) * speed * 1.6 * dt;
    // Sobre las nubes no llueve.
    const under = 1 - THREE.MathUtils.smoothstep(cam.y, n.base + 60, n.base + 420);
    const rain = n.lluvia * under;
    G.uWet.value += (Math.min(1, n.lluvia * 1.1) - G.uWet.value) * (1 - Math.exp(-dt * 0.35));
    this.atmosphere.setAir(n.polvo, n.gris, G.uHaze.value);

    const camVel = G.uCamDelta.value.clone().divideScalar(Math.max(dt, 1e-3)).clampLength(0, 260);
    const wind = new THREE.Vector3(Math.sin(a) * speed, 0, -Math.cos(a) * speed);
    this.rain.update(dt, rain, wind.clone().setY(-13), camVel);
    this.motes.update(dt, Math.min(1, 0.12 + n.polvo * 0.9) * under * (1 - n.lluvia), wind.clone().multiplyScalar(0.8).setY(0.15), camVel);
    this.updateLightning(dt, cam);
  }

  private updateLightning(dt: number, cam: THREE.Vector3): void {
    this.nextStrike -= dt * this.now.tormenta;
    this.strikeAge += dt;
    if (this.nextStrike <= 0 && this.now.tormenta > 0.5) {
      this.nextStrike = 2.5 + Math.random() * 9;
      this.strike(cam);
    }
    // Un rayo parpadea varias veces antes de apagarse.
    const t = this.strikeAge;
    const flicker = t < 0.75 ? Math.exp(-t * 5) * (0.55 + 0.45 * Math.sign(Math.sin(t * 58))) + Math.exp(-(((t - 0.32) / 0.05) ** 2)) * 0.7 : 0;
    G.uFlash.value.w = flicker * this.flash;
    this.boltPower.value = flicker;
    this.bolt.visible = flicker > 0.01;
  }

  private strike(cam: THREE.Vector3): void {
    const yaw = Math.random() * Math.PI * 2;
    const dist = 700 + Math.random() * 5200;
    const x = cam.x + Math.cos(yaw) * dist;
    const z = cam.z + Math.sin(yaw) * dist;
    const top = this.now.base + 350;
    this.flash = 5 + Math.random() * 6;
    this.strikeAge = 0;
    G.uFlash.value.set(x, this.now.base + 200, z, this.flash);
    const pos: number[] = [];
    const dir: number[] = [];
    const side: number[] = [];
    const index: number[] = [];
    const branch = (from: THREE.Vector3, to: THREE.Vector3, steps: number, width: number, depth: number): void => {
      const pts = Array.from({ length: steps + 1 }, (_, i) => {
        const t = i / steps;
        const wild = from.distanceTo(to) * 0.07 * Math.sin(t * Math.PI + 0.15);
        return from.clone().lerp(to, t).add(new THREE.Vector3((Math.random() - 0.5) * wild, 0, (Math.random() - 0.5) * wild));
      });
      const start = pos.length / 3;
      pts.forEach((p, i) => {
        const d = pts[Math.min(steps, i + 1)].clone().sub(pts[Math.max(0, i - 1)]).normalize();
        const w = width * (1 - (depth ? 0.8 : 0.3) * (i / steps));
        for (const s of [-1, 1]) {
          pos.push(p.x, p.y, p.z);
          dir.push(d.x, d.y, d.z);
          side.push(s, w);
        }
        if (i < steps) {
          const k = start + i * 2;
          index.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
        }
        if (depth < 2 && i > 2 && i < steps - 2 && Math.random() < 0.2) {
          const reach = from.distanceTo(to) * (0.15 + Math.random() * 0.22);
          branch(p, p.clone().add(new THREE.Vector3((Math.random() - 0.5) * reach * 1.5, -reach, (Math.random() - 0.5) * reach * 1.5)), 9, w * 0.45, depth + 1);
        }
      });
    };
    branch(new THREE.Vector3(x, top, z), new THREE.Vector3(x + (Math.random() - 0.5) * 420, 0, z + (Math.random() - 0.5) * 420), 34, 2.6, 0);
    this.bolt.geometry.dispose();
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("aDir", new THREE.Float32BufferAttribute(dir, 3));
    g.setAttribute("aSide", new THREE.Float32BufferAttribute(side, 2));
    g.setIndex(index);
    this.bolt.geometry = g;
    this.onThunder?.(Math.hypot(dist, cam.y - this.now.base));
  }

  dispose(): void {
    G.uFlash.value.w = 0;
    G.uWet.value = 0;
    this.rain.dispose();
    this.motes.dispose();
    this.bolt.geometry.dispose();
    (this.bolt.material as THREE.Material).dispose();
  }
}
