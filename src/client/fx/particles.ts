import * as THREE from "three";
import type { Vec3 } from "../../shared/vec.ts";
import { G, LAYER } from "../engine/globals.ts";
import { fxMaterial } from "./common.ts";

export type ParticleKind = "humo" | "chispa" | "fuego" | "polvo" | "agua" | "brasa";

export interface ParticleSpawn {
  tipo: ParticleKind;
  pos: Vec3;
  vel: Vec3;
  vida: number;
  /** Radio al nacer y al morir, en metros. */
  tam0: number;
  tam1: number;
  color?: THREE.Color;
  /** Temperatura inicial, de 0 a 1. */
  calor?: number;
  opacidad?: number;
  arrastre?: number;
  /** Aceleración vertical: positiva sube. */
  gravedad?: number;
  /** Cuánto la lleva el viento, de 0 a 1. */
  viento?: number;
  /** Segundos hasta que aparece. */
  retraso?: number;
}

interface KindDef {
  id: number;
  arrastre: number;
  gravedad: number;
  viento: number;
  color: THREE.Color;
  opacidad: number;
}

const rgb = (r: number, g: number, b: number): THREE.Color => new THREE.Color(r, g, b);

const KINDS: Record<ParticleKind, KindDef> = {
  humo: { id: 0, arrastre: 1.5, gravedad: 1.6, viento: 0.8, color: rgb(0.2, 0.19, 0.18), opacidad: 0.8 },
  chispa: { id: 1, arrastre: 0.5, gravedad: -9.8, viento: 0.1, color: rgb(1, 1, 1), opacidad: 1 },
  fuego: { id: 2, arrastre: 2.2, gravedad: 6, viento: 0.5, color: rgb(1, 1, 1), opacidad: 1 },
  polvo: { id: 3, arrastre: 1.4, gravedad: -0.4, viento: 0.7, color: rgb(0.42, 0.34, 0.25), opacidad: 0.6 },
  agua: { id: 4, arrastre: 0.7, gravedad: -9.8, viento: 0.35, color: rgb(0.85, 0.9, 0.93), opacidad: 0.7 },
  brasa: { id: 5, arrastre: 1, gravedad: -1.4, viento: 0.9, color: rgb(1, 1, 1), opacidad: 1 },
};

const VERTEX = /* glsl */ `
in vec4 aPos; in vec4 aVel; in vec4 aDyn; in vec4 aData; in vec4 aCol;
out vec2 vQ; out float vZ,vK,vSize; out vec3 vWp; flat out vec4 vData; flat out vec4 vCol; flat out float vSeed;
void main(){
  float age=uTime-aPos.w,k=age/max(aVel.w,.001); vData=aData; vCol=aCol; vSeed=aDyn.w; vK=k; vQ=position.xy; vWp=aPos.xyz; vZ=1.; vSize=1.;
  if(age<0.||k>=1.){ gl_Position=vec4(0.,0.,2.,1.); return; }
  // Frenado y aceleración con solución exacta: no hace falta simular nada.
  float c=max(aDyn.x,.01),e=exp(-c*age); vec3 drift=windVel()*aDyn.z+vec3(0.,aDyn.y/c,0.),away=aVel.xyz-drift,p=aPos.xyz+away*(1.-e)/c+drift*age,v=drift+away*e;
  float s=mix(aData.x,aData.y,1.-(1.-k)*(1.-k)); int kind=int(aData.z+.5); vSize=s; vec2 q=position.xy;
  if(kind!=1) p+=(textureLod(uNoise3D,p/38.+aDyn.w,0.).rgb-.5)*min(age,5.)*(kind==5?2.4:s*.5);
  if(kind==1){
    float sp=length(v); vec3 d=sp>.01?v/sp:vec3(0.,1.,0.),side=normalize(cross(d,p-uCam)+1e-5); p+=side*q.x*s+d*q.y*(s+sp*.02);
  }else{
    float a=aDyn.w*6.2831853+age*(aDyn.w-.5)*.7; q=vec2(cos(a)*q.x-sin(a)*q.y,sin(a)*q.x+cos(a)*q.y); p+=(uCamRot[0]*q.x+uCamRot[1]*q.y)*s;
  }
  vQ=kind==1?position.xy:q; vWp=p; gl_Position=projectionMatrix*viewMatrix*vec4(p,1.); vZ=gl_Position.w;
}`;

const FRAGMENT = /* glsl */ `
in vec2 vQ; in float vZ,vK,vSize; in vec3 vWp; flat in vec4 vData; flat in vec4 vCol; flat in float vSeed; out vec4 o;
void main(){
  float r2=dot(vQ,vQ); if(r2>=1.) discard; int kind=int(vData.z+.5); float seen=softDepth(vZ,max(vSize*.6,.03)); if(seen<=0.) discard;
  if(kind==1||kind==5){
    float heat=vCol.a*(1.-vK*.75); if(kind==5) heat*=.7+.3*sin(uTime*13.+vSeed*40.);
    o=vec4(fxGlow(fire(heat)*(1.-r2)*(1.-vK*vK)*1.6,vWp)*seen,0.); return;
  }
  vec3 q=vec3(vQ*.31,vK*.34)+vSeed*vec3(7.1,3.7,5.3); vec4 a=n3(q),b=n3(q*2.7); float lens=smoothstep(vSize*.25,vSize*1.4,vZ);
  float bite=(a.g*.55+b.b*.4)*(.6+.65*vK),d=clamp((1.-r2)*1.35-bite,0.,1.),alpha=smoothstep(0.,.34,d)*vData.w*seen*lens*smoothstep(0.,.05,vK)*pow(1.-vK,1.25);
  if(kind==2){ float heat=clamp(d*1.5*(1.-vK*1.05)+.12,0.,1.)*vCol.a; o=vec4(fxGlow(fire(heat),vWp)*alpha,alpha*vK*.8); return; }
  if(alpha<.003) discard;
  vec3 n=normalize(uCamRot*vec3(vQ+(b.rg-.5)*.7,sqrt(1.-r2)*.9)); vec3 c=vCol.rgb*(.75+.5*a.r)*smokeLight(vWp,n,clamp(d*1.4,0.,1.));
  if(kind==4){ float grain=smoothstep(.42,.75,b.b+d*.25); alpha*=mix(.35,1.,grain); c*=1.1; }
  float heat=vCol.a*max(0.,1.-vK*3.2)*(1.-a.g*.6); o=fxOut(c+fire(heat)*(1.-d*.4),alpha,vWp);
}`;

const FIELDS = ["aPos", "aVel", "aDyn", "aData", "aCol"] as const;

/** Todas las partículas del juego en un solo dibujo. Las más antiguas dejan sitio a las nuevas. */
export class ParticleField {
  readonly mesh: THREE.Mesh;
  private readonly attrs: THREE.InstancedBufferAttribute[];
  private next = 0;
  private dirty = 0;

  constructor(private readonly capacity = 9000) {
    const quad = new THREE.PlaneGeometry(2, 2);
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute("position", quad.getAttribute("position"));
    g.setIndex(quad.getIndex());
    g.instanceCount = capacity;
    this.attrs = FIELDS.map((name) => {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
      a.setUsage(THREE.DynamicDrawUsage);
      g.setAttribute(name, a);
      return a;
    });
    this.clear();
    this.mesh = new THREE.Mesh(g, fxMaterial(VERTEX, FRAGMENT));
    this.mesh.frustumCulled = false;
    this.mesh.layers.set(LAYER.fx);
    this.mesh.renderOrder = 10;
  }

  spawn(s: ParticleSpawn): void {
    const k = KINDS[s.tipo];
    const c = s.color ?? k.color;
    const i = this.next;
    this.attrs[0].setXYZW(i, s.pos.x, s.pos.y, s.pos.z, G.uTime.value + (s.retraso ?? 0));
    this.attrs[1].setXYZW(i, s.vel.x, s.vel.y, s.vel.z, s.vida);
    this.attrs[2].setXYZW(i, s.arrastre ?? k.arrastre, s.gravedad ?? k.gravedad, s.viento ?? k.viento, Math.random());
    this.attrs[3].setXYZW(i, s.tam0, s.tam1, k.id, s.opacidad ?? k.opacidad);
    this.attrs[4].setXYZW(i, c.r, c.g, c.b, s.calor ?? 0);
    this.next = (i + 1) % this.capacity;
    this.dirty = Math.min(this.capacity, this.dirty + 1);
  }

  /** Humo continuo de una chimenea o de una máquina herida. Se llama en cada paso. */
  plume(dt: number, pos: Vec3, fuerza: number, color?: THREE.Color, calor = 0): void {
    if (Math.random() > dt * (3 + fuerza * 7)) return;
    this.spawn({
      tipo: "humo", pos, vel: { x: (Math.random() - 0.5) * 1.5, y: 3 + fuerza * 5, z: (Math.random() - 0.5) * 1.5 }, vida: 5 + fuerza * 8,
      tam0: 0.5 + fuerza * 1.8, tam1: 4 + fuerza * 13, opacidad: 0.3 + fuerza * 0.3, color, calor, gravedad: 2.2,
    });
  }

  /** Envía a la tarjeta gráfica solo lo que ha cambiado. */
  update(): void {
    if (this.dirty === 0) return;
    const start = this.next - this.dirty;
    for (const a of this.attrs) {
      a.clearUpdateRanges();
      if (start >= 0) {
        a.addUpdateRange(start * 4, this.dirty * 4);
      } else {
        const tail = -start;
        a.addUpdateRange((this.capacity - tail) * 4, tail * 4);
        if (this.next > 0) a.addUpdateRange(0, this.next * 4);
      }
      a.needsUpdate = true;
    }
    this.dirty = 0;
  }

  clear(): void {
    const birth = this.attrs[0].array as Float32Array;
    for (let i = 0; i < this.capacity; i++) birth[i * 4 + 3] = -1e6;
    this.next = 0;
    this.dirty = this.capacity;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}
