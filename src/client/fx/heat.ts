import * as THREE from "three";
import { THEME } from "../../shared/theme.ts";
import type { Vec3 } from "../../shared/vec.ts";
import { G, LAYER, linear } from "../engine/globals.ts";
import { fxMaterial } from "./common.ts";

/** El lienzo de distorsión tiene la mitad de resolución: la profundidad se lee al doble. */
const HEAT_DEPTH = "float ahead(float z,float w){ return clamp((viewZ(gl_FragCoord.xy*2./uRes)-z)/w,0.,1.); }";

const FLAME_VERTEX = /* glsl */ `
uniform vec2 uSize; out vec3 vWp,vN; out float vT,vZ;
void main(){
  float t=position.z,r=uSize.x*(1.-.72*pow(t,.8))*(1.+.08*sin(t*26.)*(1.-t)); vec3 p=vec3(position.xy*r,t*uSize.y); vT=t; vN=mat3(modelMatrix)*vec3(position.xy,.12);
  vWp=(modelMatrix*vec4(p,1.)).xyz; gl_Position=projectionMatrix*viewMatrix*vec4(vWp,1.); vZ=gl_Position.w;
}`;

const FLAME_FRAGMENT = /* glsl */ `
in vec3 vWp,vN; in float vT,vZ; out vec4 o; uniform float uPower,uBoost,uSeed; uniform vec3 uTint;
void main(){
  float e=abs(dot(normalize(vN),normalize(uCam-vWp))),n=n3(vec3(vT*.6-uTime*3.1,uSeed,uTime*.7)).g; float fl=.75+.5*n;
  // Rombos de choque: los nudos brillantes de un chorro supersónico.
  float knots=.45+.55*pow(.5+.5*cos(vT*34.),3.)*uBoost; float core=pow(e,5.)*exp(-vT*mix(5.5,2.6,uBoost))*knots,halo=pow(e,1.5)*exp(-vT*5.)*.22;
  vec3 c=mix(uTint,vec3(.62,.8,1.35),.55*exp(-vT*6.))*core*42.+uTint*halo*22.; o=vec4(fxGlow(c,vWp)*uPower*fl*softDepth(vZ,.05),0.);
}`;

const WAKE_VERTEX = /* glsl */ `
uniform vec2 uSize; out vec2 vQ; out float vZ; out vec3 vP;
void main(){
  vec3 a=normalize(mat3(modelMatrix)*vec3(0.,0.,1.)),b=(modelMatrix*vec4(0.,0.,0.,1.)).xyz,to=normalize(b-uCam),s=cross(a,to); float l=length(s); s=l>1e-3?s/l:uCamRot[0]; float t=position.y+.5,x=position.x*2.;
  // Visto de cola, el chorro no debe quedar reducido a una línea.
  vec3 p=b+a*t*uSize.y+s*x*uSize.x*(1.+t*2.)+uCamRot[1]*(t-.5)*uSize.x*4.*abs(dot(a,to)); vQ=vec2(x,t); vP=p; gl_Position=projectionMatrix*viewMatrix*vec4(p,1.); vZ=gl_Position.w;
}`;

const WAKE_FRAGMENT = HEAT_DEPTH + /* glsl */ `
in vec2 vQ; in float vZ; in vec3 vP; out vec4 o; uniform float uPower,uSeed;
void main(){
  float f=(1.-vQ.x*vQ.x)*smoothstep(0.,.08,vQ.y)*pow(1.-vQ.y,1.3); vec4 n=n3(vec3(vQ.x*.35,vQ.y*1.1-uTime*1.9,uSeed+uTime*.35)),m=n3(vec3(vQ.x*.9,vQ.y*2.6-uTime*3.4,uSeed));
  o=vec4((n.rg-.5+(m.gb-.5)*.6)*f*uPower*.02/(1.+vZ*.02)*ahead(vZ,.3),0.,0.);
}`;

const flame = new THREE.CylinderGeometry(1, 1, 1, 22, 10, true).rotateX(Math.PI / 2).translate(0, 0, 0.5);
const strip = new THREE.PlaneGeometry(1, 1, 1, 8);

/** Chorro de un motor: llama y aire caliente. Se cuelga del nodo de salida, que mira hacia +Z. */
export class JetPlume {
  private readonly fire: THREE.Mesh;
  private readonly wake: THREE.Mesh;
  private readonly power = { value: 0 };
  private readonly boost = { value: 0 };
  private readonly flameSize = { value: new THREE.Vector2() };
  private readonly wakeSize = { value: new THREE.Vector2() };

  constructor(nodo: THREE.Object3D, private readonly radio: number, color: string = THEME.paint.engineGlow) {
    const seed = { value: Math.random() };
    this.fire = new THREE.Mesh(flame, fxMaterial(FLAME_VERTEX, FLAME_FRAGMENT, { uSize: this.flameSize, uPower: this.power, uBoost: this.boost, uSeed: seed, uTint: { value: linear(color) } }));
    this.fire.layers.set(LAYER.fx);
    this.fire.renderOrder = 6;
    this.wake = new THREE.Mesh(strip, fxMaterial(WAKE_VERTEX, WAKE_FRAGMENT, { uSize: this.wakeSize, uPower: this.power, uSeed: seed }));
    this.wake.layers.set(LAYER.heat);
    for (const m of [this.fire, this.wake]) {
      m.frustumCulled = false;
      nodo.add(m);
    }
    this.setPower(0);
  }

  /** `p` de 0 a 1; `extra` añade poscombustión. */
  setPower(p: number, extra = 0): void {
    this.power.value = p;
    this.boost.value = extra;
    this.flameSize.value.set(this.radio * (0.75 + p * 0.2), this.radio * (2 + p * 4 + extra * 9));
    this.wakeSize.value.set(this.radio * 1.3, this.radio * (8 + p * 16));
    this.fire.visible = this.wake.visible = p > 0.01;
  }

  dispose(): void {
    for (const m of [this.fire, this.wake]) {
      m.removeFromParent();
      (m.material as THREE.Material).dispose();
    }
  }
}

const POOL = 32;

const RING_VERTEX = /* glsl */ `
in vec4 aPos; in vec4 aData; out vec2 vQ; out float vZ,vK; flat out vec2 vKind;
void main(){
  float k=(uTime-aPos.w)/max(aData.y,.001); vK=k; vQ=position.xy*2.; vKind=aData.zw; vZ=1.; if(k<0.||k>=1.){ gl_Position=vec4(0.,0.,2.,1.); return; }
  float s=aData.x*(aData.z<.5?1.-pow(1.-k,2.6):.7+.5*k); vec3 p=aPos.xyz+vec3(0.,aData.z<.5?0.:k*aData.x*.8,0.)+(uCamRot[0]*vQ.x+uCamRot[1]*vQ.y)*s; gl_Position=projectionMatrix*viewMatrix*vec4(p,1.); vZ=gl_Position.w;
}`;

const RING_FRAGMENT = HEAT_DEPTH + /* glsl */ `
in vec2 vQ; in float vZ,vK; flat in vec2 vKind; out vec4 o;
void main(){
  float r=length(vQ); if(r>=1.) discard; vec2 d;
  if(vKind.x<.5){ float ring=exp(-pow((r-.86)*11.,2.))-.45*exp(-pow((r-.7)*9.,2.)); d=vQ/max(r,.01)*ring*(1.-vK)*(1.-vK)*.05; }
  else{ vec4 n=n3(vec3(vQ*.4-vec2(0.,uTime*.5),uTime*.12)); d=(n.rg-.5)*(1.-r*r)*(1.-vK)*.022; }
  o=vec4(d*vKind.y*ahead(vZ,2.),0.,0.);
}`;

/** Ondas de choque y bolsas de aire caliente que deforman lo que hay detrás. */
export class HeatHaze {
  readonly mesh: THREE.Mesh;
  private readonly pos = new THREE.InstancedBufferAttribute(new Float32Array(POOL * 4), 4);
  private readonly data = new THREE.InstancedBufferAttribute(new Float32Array(POOL * 4), 4);
  private next = 0;

  constructor() {
    const g = new THREE.InstancedBufferGeometry();
    const quad = new THREE.PlaneGeometry(1, 1);
    g.setAttribute("position", quad.getAttribute("position"));
    g.setIndex(quad.getIndex());
    g.setAttribute("aPos", this.pos);
    g.setAttribute("aData", this.data);
    g.instanceCount = POOL;
    this.clear();
    this.mesh = new THREE.Mesh(g, fxMaterial(RING_VERTEX, RING_FRAGMENT));
    this.mesh.frustumCulled = false;
    this.mesh.layers.set(LAYER.heat);
  }

  spawn(tipo: "onda" | "calor", pos: Vec3, radio: number, vida: number, fuerza = 1): void {
    this.pos.setXYZW(this.next, pos.x, pos.y, pos.z, G.uTime.value);
    this.data.setXYZW(this.next, radio, vida, tipo === "onda" ? 0 : 1, fuerza);
    this.pos.needsUpdate = this.data.needsUpdate = true;
    this.next = (this.next + 1) % POOL;
  }

  clear(): void {
    for (let i = 0; i < POOL; i++) this.pos.setW(i, -1e6);
    this.pos.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}
