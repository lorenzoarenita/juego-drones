import * as THREE from "three";
import { GRASS_CELL, sowGrassCell, sowTreeCell, TREE_CELL, type FloraBatchData, type FloraSpecies } from "../../shared/flora.ts";
import { islandAt } from "../../shared/gen/world.ts";
import { fbm, clamp } from "../../shared/noise.ts";
import { Rng } from "../../shared/rng.ts";
import { PALETTES } from "../../shared/theme.ts";
import type { GeneratedWorld } from "../../shared/types.ts";
import { LAYER, linear, tintOf } from "../engine/globals.ts";
import { NOISE_GLSL } from "../engine/glsl.ts";
import { makeTarget, Pass } from "../engine/pass.ts";
import type { QualityDef } from "../engine/quality.ts";
import { disposeMaterial, litMaterial } from "../engine/surface.ts";
import { layerOf, tileOf } from "../engine/textureForge.ts";
import type { ChunkSource } from "./loader.ts";
import { rockLayerOf } from "./terrain.ts";

/** Cuatro recortes: hojas anchas, rama de pino, hoja de palma y mata de hierba. */
const ATLAS = NOISE_GLSL + /* glsl */ `
in vec2 vUv; out vec4 o;
float seg(vec2 p,vec2 a,vec2 b,out float t){ vec2 d=b-a; t=clamp(dot(p-a,d)/dot(d,d),0.,1.); return length(p-a-d*t); }
void main(){
  vec2 q=vUv*2.; ivec2 tile=ivec2(floor(q)); vec2 p=fract(q); int id=tile.x+tile.y*2; float a=0.,tone=.5,vein=0.,t;
  if(id==0){
    float st=seg(p,vec2(.5,.02),vec2(.5,.8),t); if(st<.012*(1.-t*.6)) { a=1.; tone=.2; }
    for(int i=0;i<46;i++){
      vec3 r=h3(ivec3(i,3,1)),s=h3(ivec3(i,5,2)); float rr=sqrt(r.x)*.4,an=r.y*6.283; vec2 c=vec2(.5,.52)+vec2(cos(an),sin(an))*rr*vec2(1.,.92); float o2=an+(s.x-.5)*1.6; vec2 d=p-c; d=vec2(cos(o2)*d.x+sin(o2)*d.y,-sin(o2)*d.x+cos(o2)*d.y); d/=.1+.045*s.y;
      float w=.42*sqrt(max(0.,1.-d.x*d.x))*(1.-.35*d.x),k=w-abs(d.y); if(abs(d.x)<1.&&k>0.){ a=1.; tone=.35+.65*s.z; vein=smoothstep(.06,0.,abs(d.y))*.6+smoothstep(.12,0.,abs(fract(d.x*4.+abs(d.y)*2.)-.5))*.25; tone*=.75+.25*smoothstep(0.,.2,k); }
    }
  }else if(id==1){
    for(int b=0;b<9;b++){
      float f=float(b); vec2 s=b==0?vec2(.5,.02):vec2(.5,.08+f*.085); float side=b%2==0?1.:-1.; vec2 e=b==0?vec2(.5,.97):s+vec2(side*(.42-f*.032),.17-f*.006); float d=seg(p,s,e,t); if(d<.011*(1.2-t)){ a=1.; tone=.15; }
      vec2 ax=normalize(e-s); float along=dot(p-s,ax)/length(e-s),ac=abs(dot(p-s,vec2(-ax.y,ax.x))); if(along>0.&&along<1.06){ float n=fract(along*34.-ac*16.+.5*step(0.,dot(p-s,vec2(-ax.y,ax.x)))); float l=.062*(1.-.45*along); if(ac<l&&n<.55){ a=1.; tone=.4+.5*h3(ivec3(int(along*34.),b,7)).x; } }
    }
  }else if(id==2){
    float x=p.x-.5,y=p.y; if(abs(x)<.012*(1.2-y)) { a=1.; tone=.9; }
    float len=.46*pow(sin(clamp(y*.96+.04,0.,1.)*3.1416),.55)*(1.-.25*y); float n=fract(y*26.-abs(x)*7.),i=floor(y*26.-abs(x)*7.); float tip=1.-abs(x)/max(len,.01); if(tip>0.&&abs(n-.5)<.36*sqrt(tip)){ a=1.; tone=.45+.4*h3(ivec3(int(i),x>0.?1:2,9)).x; vein=smoothstep(.08,0.,abs(n-.5)); }
  }else{
    for(int i=0;i<30;i++){ vec3 r=h3(ivec3(i,11,4)),s=h3(ivec3(i,13,5)); float x0=.2+.6*r.x,h=.45+.52*r.y,b=(r.z-.5)*.55,y=p.y/h; if(y<1.){ float cx=x0+b*y*y,w=.017*(1.-y*y)*(.7+.6*s.x); if(abs(p.x-cx)<w){ a=1.; tone=mix(.18,.6+.4*s.y,y); vein=smoothstep(w,0.,abs(p.x-cx))*.4; } } }
  }
  o=vec4(tone,vein,a>.5?1.:0.,a);
}`;

/** `aLeaf`: x = 1 si es hoja, y = cuánto la mueve el viento, z = tono propio. */
const VERTEX = /* glsl */ `
in vec3 aLeaf; uniform vec3 uCam; uniform vec4 uWind; uniform float uTime,uEnd; out vec3 vWp,vN,vOp; out vec2 vUv; out vec3 vLeaf; out float vTone;
void main(){
  vec4 p=vec4(position,1.); mat3 r=mat3(1.); vec3 root=vec3(0.); float sc=1.;
#ifdef USE_INSTANCING
  r=mat3(instanceMatrix); root=(modelMatrix*vec4(instanceMatrix[3].xyz,1.)).xyz; sc=length(instanceMatrix[0].xyz);
#endif
  // Crecen al acercarse: aparecen sin saltos.
  float d=distance(root,uCam); p.xyz*=smoothstep(uEnd,uEnd*.86,d);
  vec3 w=r*p.xyz+root; float ph=dot(root.xz,vec2(.071,.053)),g=.5+.5*sin(uTime*.7+ph*2.),s=aLeaf.y*uWind.z*(.35+uWind.w*g)*.014*sc;
  w.xz+=uWind.xy*s*(1.+.6*sin(uTime*1.9+ph*7.+position.y*.5)); w+=aLeaf.x*aLeaf.y*.035*uWind.z*.12*vec3(sin(uTime*7.+position.x*9.+ph),cos(uTime*8.3+position.z*9.),sin(uTime*6.1+position.y*7.));
  vWp=w; vN=r*normal; vOp=position; vUv=uv; vLeaf=aLeaf; vTone=fract(sin(dot(root.xz,vec2(12.98,78.23)))*43758.5); gl_Position=projectionMatrix*viewMatrix*vec4(w,1.);
}`;

const LEAF_CUT = /* glsl */ `
in vec3 vWp,vN,vOp; in vec2 vUv; in vec3 vLeaf; in float vTone; out vec4 o; uniform sampler2D uAtlas;
vec4 leaf(){ vec4 a=texture(uAtlas,vUv); vec2 d=max(abs(dFdx(vUv)),abs(dFdy(vUv)))*1024.; float l=max(0.,log2(max(d.x,d.y))); if(a.a*(1.+l*.3)<.42) discard; return a; }`;

const LEAF_SHADOW = LEAF_CUT + "void main(){ if(vLeaf.x>.5) leaf(); o=vec4(1.); }";

const FRAGMENT = LEAF_CUT + /* glsl */ `
uniform vec3 uLeafA,uLeafB,uDry; uniform float uDryness;
void main(){
  vec3 V=normalize(uCam-vWp),n=normalize(vN); Surf s;
  if(vLeaf.x>.5){
    vec4 a=leaf(); if(dot(n,V)<0.) n=normalize(n+V*.6); vec3 c=mix(uLeafA,uLeafB,a.r*.7+vLeaf.z*.3)*(.7+.6*vTone); c=mix(c,uDry*(.6+.6*a.r),smoothstep(1.-uDryness,1.05-uDryness*.3,vTone*.6+vLeaf.z*.4)); c*=1.+a.g*.35;
    s=Surf(vWp,n,n,V,c,.52-.1*a.g+.2*(1.-a.r),0.,mix(.35,1.,vLeaf.z),vec3(0.),.75);
  }else{
    vec3 wn; Tex t=triplanar(vOp*vec3(1.,.7,1.)/${tileOf("corteza").toFixed(2)},n,${layerOf("corteza").toFixed(1)},1.2,wn); s=Surf(vWp,wn,n,V,t.c*(.8+.4*vTone),t.r,0.,cavity(t.h),vec3(0.),0.);
  }
  s.rough=mix(s.rough,s.rough*.5,uWet); o=vec4(shade(s),1.);
}`;

const ROCK_VERTEX = /* glsl */ `
uniform vec3 uCam; uniform float uEnd; out vec3 vWp,vN,vOp;
void main(){
  mat4 m=modelMatrix;
#ifdef USE_INSTANCING
  m=m*instanceMatrix;
#endif
  vec3 root=m[3].xyz; vec4 w=m*vec4(position*smoothstep(uEnd,uEnd*.86,distance(root,uCam)),1.); vWp=w.xyz; vN=mat3(m)*normal; vOp=vWp; gl_Position=projectionMatrix*viewMatrix*w;
}`;

const ROCK_FRAGMENT = /* glsl */ `
in vec3 vWp,vN,vOp; out vec4 o; uniform vec2 uRock; uniform vec3 uTint,uMossColor;
void main(){
  vec3 g=normalize(vN),a,b; Tex t=triplanar(vWp*uRock.y,g,uRock.x,1.2,a),f=triplanar(vWp*uRock.y*.21+.4,g,uRock.x,1.1,b); vec3 n=normalize(a+b-g); vec3 c=mix(t.c,f.c,.4)*uTint*(.6+.8*f.h);
  float gh=groundAt(vWp.xz),m=smoothstep(.35,.85,g.y*.6-g.z*.25+t.h*.4)*smoothstep(3.,9.,vWp.y),wet=max(uWet*.8,smoothstep(2.4,.3,vWp.y)); c=mix(c,uMossColor*(.4+t.h),m*.6); c*=mix(1.,.45,wet); c*=mix(.55,1.,smoothstep(-.2,.9,vWp.y-gh));
  Surf s=Surf(vWp,n,g,normalize(uCam-vWp),c,mix(mix(t.r,.95,m),.25,wet*.7),0.,cavity(t.h),vec3(0.),0.); o=vec4(shade(s),1.);
}`;

type V3 = [number, number, number];

/** Reúne triángulos de tronco y hojas en una sola malla. */
class Plant {
  private pos: number[] = [];
  private nor: number[] = [];
  private uvs: number[] = [];
  private leaf: number[] = [];
  private idx: number[] = [];

  private vertex(p: V3, n: V3, u: number, v: number, l: V3): number {
    this.pos.push(...p);
    this.nor.push(...n);
    this.uvs.push(u, v);
    this.leaf.push(...l);
    return this.pos.length / 3 - 1;
  }

  /** Tubo por una lista de puntos con su radio. */
  tube(points: V3[], radii: number[], sides: number, sway: (y: number) => number): void {
    const start = this.pos.length / 3;
    points.forEach((p, i) => {
      const a = points[Math.max(0, i - 1)];
      const b = points[Math.min(points.length - 1, i + 1)];
      const dir = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize();
      const side = new THREE.Vector3(dir.y, -dir.x, 0.001).normalize();
      const other = new THREE.Vector3().crossVectors(dir, side);
      for (let s = 0; s <= sides; s++) {
        const t = (s / sides) * Math.PI * 2;
        const n = side.clone().multiplyScalar(Math.cos(t)).addScaledVector(other, Math.sin(t));
        this.vertex([p[0] + n.x * radii[i], p[1] + n.y * radii[i], p[2] + n.z * radii[i]], [n.x, n.y, n.z], s / sides, p[1], [0, sway(p[1]), 0]);
        if (i > 0 && s > 0) {
          const k = start + i * (sides + 1) + s;
          const d = k - sides - 1;
          this.idx.push(d - 1, d, k - 1, d, k, k - 1);
        }
      }
    });
  }

  /** Lámina de hojas de `tile`, curvada en `bend` partes. `center` da el volumen de la copa a la luz. */
  card(base: V3, along: V3, across: V3, tile: number, bend: number, droop: number, center: V3, sway: number, tone: number): void {
    const u0 = (tile & 1) * 0.5;
    const v0 = (tile >> 1) * 0.5;
    let left = -1;
    let right = -1;
    for (let i = 0; i <= bend; i++) {
      const t = i / bend;
      const put = (s: number): number => {
        const p = base.map((b, k) => b + along[k] * t + across[k] * s * 0.5 - (k === 1 ? droop * t * t : 0)) as V3;
        const n = new THREE.Vector3(p[0] - center[0], p[1] - center[1], p[2] - center[2]);
        if (n.lengthSq() < 1e-6) n.set(0, 1, 0);
        n.normalize();
        return this.vertex(p, [n.x, n.y, n.z], u0 + (s < 0 ? 0.005 : 0.495), v0 + 0.005 + 0.49 * t, [1, sway * (0.6 + 0.4 * t), tone]);
      };
      const l = put(-1);
      const r = put(1);
      if (i > 0) this.idx.push(left, right, l, right, r, l);
      left = l;
      right = r;
    }
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(this.uvs, 2));
    g.setAttribute("aLeaf", new THREE.Float32BufferAttribute(this.leaf, 3));
    g.setIndex(this.idx);
    return g;
  }
}

/** Una planta o roca con malla cercana y malla lejana. */
interface Model {
  near: THREE.BufferGeometry;
  far: THREE.BufferGeometry;
}

interface Batch {
  model: Model;
  material: THREE.ShaderMaterial;
  matrices: Float32Array;
}

const both = (draw: (p: Plant, near: boolean) => void): Model => {
  const make = (near: boolean): THREE.BufferGeometry => {
    const p = new Plant();
    draw(p, near);
    return p.build();
  };
  return { near: make(true), far: make(false) };
};

function pine(p: Plant, near: boolean): void {
  const rng = new Rng("pino");
  const H = 11;
  const sway = (y: number): number => 2.2 * (y / H) ** 2;
  p.tube([[0, -0.6, 0], [0.05, H * 0.4, 0.04], [0, H, 0]], [0.27, 0.17, 0.02], near ? 8 : 4, sway);
  const levels = near ? 12 : 6;
  for (let i = 0; i < levels; i++) {
    const t = i / (levels - 1);
    const y = 1.7 + t * (H - 2.1);
    const count = near ? 7 - Math.floor(t * 3) : 4;
    const reach = 3.1 * (1 - t) ** 0.8 + 0.5;
    for (let k = 0; k < count; k++) {
      const a = (k / count) * Math.PI * 2 + i * 1.1 + rng.range(-0.2, 0.2);
      const l = reach * rng.range(0.85, 1.1);
      const wide = l * (near ? 0.72 : 1.25);
      p.card([0, y, 0], [Math.cos(a) * l, 0.25 * t * l, Math.sin(a) * l], [-Math.sin(a) * wide, 0, Math.cos(a) * wide], 1, near ? 3 : 1, l * 0.32, [0, y - 1.4, 0], sway(y) + 0.3, 0.35 + 0.65 * t * rng.range(0.7, 1));
    }
  }
}

function broadleaf(p: Plant, near: boolean): void {
  const rng = new Rng("frondoso");
  const sway = (y: number): number => 1.6 * (Math.max(0, y) / 8) ** 2;
  const top: V3 = [0.2, 3.4, 0.1];
  p.tube([[0, -0.6, 0], [0.08, 1.6, 0], top], [0.34, 0.24, 0.18], near ? 9 : 5, sway);
  const center: V3 = [0.2, 5.6, 0.1];
  if (near) {
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * Math.PI * 2 + rng.range(-0.3, 0.3);
      p.tube([top, [top[0] + Math.cos(a) * 1.1, 4.7, top[2] + Math.sin(a) * 1.1], [top[0] + Math.cos(a) * 2.1, 5.9 + rng.range(-0.4, 0.7), top[2] + Math.sin(a) * 2.1]], [0.13, 0.08, 0.02], 5, sway);
    }
  }
  const n = near ? 64 : 18;
  const size = near ? 2 : 3.5;
  for (let i = 0; i < n; i++) {
    // Reparto uniforme sobre la copa, sin claros ni amontonamientos.
    const up = 1 - ((i + 0.5) / n) * 1.55;
    const flat = Math.sqrt(Math.max(0, 1 - up * up));
    const a = i * 2.399963 + rng.range(-0.25, 0.25);
    const r = rng.range(0.55, 0.95);
    const at: V3 = [center[0] + Math.cos(a) * flat * 2.7 * r, center[1] + up * 2.1 * r, center[2] + Math.sin(a) * flat * 2.7 * r];
    const along = new THREE.Vector3(Math.cos(a) * flat + rng.range(-0.5, 0.5), up * 0.7 + rng.range(-0.1, 0.6), Math.sin(a) * flat + rng.range(-0.5, 0.5)).normalize();
    const across = new THREE.Vector3(rng.range(-1, 1), rng.range(-0.4, 0.4), rng.range(-1, 1)).cross(along).normalize();
    const s = size * rng.range(0.8, 1.2);
    p.card([at[0] - along.x * s * 0.4, at[1] - along.y * s * 0.4, at[2] - along.z * s * 0.4], [along.x * s, along.y * s, along.z * s], [across.x * s, across.y * s, across.z * s], 0, near ? 2 : 1, s * 0.12, center, sway(at[1]) + 0.35, clamp(0.45 + up * 0.35 + r * 0.2, 0, 1));
  }
}

function palm(p: Plant, near: boolean): void {
  const rng = new Rng("palma");
  const H = 7.5;
  const sway = (y: number): number => 2.6 * (Math.max(0, y) / H) ** 2;
  const trunk = Array.from({ length: near ? 7 : 4 }, (_, i, ) => {
    const t = i / (near ? 6 : 3);
    return [1.3 * t * t, -0.5 + t * (H + 0.5), 0.25 * Math.sin(t * 2.4)] as V3;
  });
  p.tube(trunk, trunk.map((_, i) => 0.25 - 0.12 * (i / (trunk.length - 1))), near ? 8 : 4, sway);
  const crown = trunk[trunk.length - 1];
  const fronds = near ? 17 : 8;
  for (let k = 0; k < fronds; k++) {
    const a = k * 2.399963;
    const rise = 1.5 - (k / fronds) * 1.9;
    const l = rng.range(3, 3.8);
    const wide = near ? 1.15 : 1.7;
    p.card(crown, [Math.cos(a) * l, rise, Math.sin(a) * l], [-Math.sin(a) * wide, 0, Math.cos(a) * wide], 2, near ? 5 : 2, 1.7, [crown[0], crown[1] - 1.8, crown[2]], sway(H) + 0.4, rng.range(0.55, 1));
  }
}

function shrub(p: Plant, near: boolean): void {
  const rng = new Rng("matorral");
  const n = near ? 16 : 5;
  for (let i = 0; i < n; i++) {
    const a = i * 2.399963;
    const s = rng.range(0.9, 1.35) * (near ? 1 : 1.5);
    const lean = rng.range(0.25, 0.8);
    p.card([Math.cos(a) * 0.12, -0.1, Math.sin(a) * 0.12], [Math.cos(a) * s * lean, s * 0.85, Math.sin(a) * s * lean], [-Math.sin(a) * s, 0, Math.cos(a) * s], 0, near ? 2 : 1, s * 0.15, [0, -0.2, 0], 0.4, rng.range(0.4, 1));
  }
}

function tuft(p: Plant, near: boolean): void {
  const rng = new Rng("hierba");
  const n = near ? 6 : 2;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI + rng.range(-0.2, 0.2);
    const w = near ? 0.9 : 1.3;
    const off = near ? 0.28 : 0;
    p.card([Math.cos(i * 2.4) * off, -0.05, Math.sin(i * 2.4) * off], [rng.range(-0.12, 0.12), rng.range(0.55, 0.8), rng.range(-0.12, 0.12)], [Math.cos(a) * w, 0, Math.sin(a) * w], 3, near ? 2 : 1, 0.06, [0, -1.5, 0], 0.55, rng.range(0.6, 1));
  }
}

/** Canto rodado o bloque: una esfera con ruido y varios planos de fractura. */
function boulder(seed: number): Model {
  const rng = new Rng(seed);
  const cuts = Array.from({ length: 8 }, () => ({ n: new THREE.Vector3(rng.range(-1, 1), rng.range(-0.8, 1), rng.range(-1, 1)).normalize(), d: rng.range(0.55, 0.85) }));
  const squash = rng.range(0.6, 0.9);
  const make = (w: number, h: number): THREE.BufferGeometry => {
    const g = new THREE.SphereGeometry(1, w, h);
    const pos = g.getAttribute("position") as THREE.BufferAttribute;
    const p = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      p.fromBufferAttribute(pos, i);
      p.multiplyScalar(1 + 0.16 * fbm(seed, p.x * 1.4 + p.z * 0.9, p.y * 1.4 - p.z * 1.1, 4));
      for (const c of cuts) {
        const over = p.dot(c.n) - c.d;
        if (over > 0) p.addScaledVector(c.n, -over * 0.92);
      }
      pos.setXYZ(i, p.x, p.y * squash, p.z);
    }
    g.computeVertexNormals();
    return g;
  };
  return { near: make(22, 15), far: make(9, 6) };
}

type Species = FloraSpecies;

interface Cell {
  x: number;
  z: number;
  loading: boolean;
  close: boolean | null;
  near: THREE.InstancedMesh[];
  far: THREE.InstancedMesh[];
}

/** Siembra por parcelas alrededor de la cámara y retira las que quedan atrás. */
class Scatter {
  readonly group = new THREE.Group();
  /** Parcelas que faltan por sembrar. Empieza en 1: nada está listo antes del primer repaso. */
  pending = 1;
  private inFlight = 0;
  private closed = false;
  private readonly cells = new Map<string, Cell>();
  private readonly ring: { i: number; j: number }[] = [];
  private lastCi = 1e9;
  private lastCj = 1e9;

  constructor(
    private readonly side: number,
    private readonly reach: number,
    private readonly detail: number,
    private readonly seed: number,
    private readonly shadows: boolean,
    private readonly requestAsync: ((i: number, j: number, done: (batches: Batch[]) => void) => void) | null,
    private readonly fill: (i: number, j: number) => Batch[],
  ) {
    const n = Math.ceil(reach / side) + 1;
    for (let j = -n; j <= n; j++) for (let i = -n; i <= n; i++) if (Math.hypot(i, j) * side <= reach + side) this.ring.push({ i, j });
    // Lo cercano primero: es lo que se está mirando.
    this.ring.sort((a, b) => Math.hypot(a.i, a.j) - Math.hypot(b.i, b.j));
  }

  get settled(): boolean {
    return this.pending === 0 && this.inFlight === 0;
  }

  update(cam: THREE.Vector3, budget: number, active: boolean): number {
    this.group.visible = active;
    if (!active) {
      this.pending = 0;
      return 0;
    }
    const ci = Math.floor(cam.x / this.side);
    const cj = Math.floor(cam.z / this.side);
    let sown = 0;
    if (ci !== this.lastCi || cj !== this.lastCj || this.pending > 0) {
      this.lastCi = ci;
      this.lastCj = cj;
      this.pending = 0;
      let left = budget;
      for (const o of this.ring) {
        const i = ci + o.i;
        const j = cj + o.j;
        const key = `${i},${j}`;
        if (this.cells.has(key)) continue;
        if (left <= 0) {
          this.pending++;
          continue;
        }
        left--;
        sown++;
        if (this.requestAsync) {
          const cell: Cell = { x: i * this.side + this.side / 2, z: j * this.side + this.side / 2, loading: true, close: null, near: [], far: [] };
          this.cells.set(key, cell);
          this.inFlight++;
          this.requestAsync(i, j, (batches) => {
            this.inFlight--;
            if (this.closed || this.cells.get(key) !== cell) return;
            this.attach(cell, batches);
          });
        } else {
          const cell: Cell = { x: i * this.side + this.side / 2, z: j * this.side + this.side / 2, loading: false, close: null, near: [], far: [] };
          this.attach(cell, this.fill(i, j));
          this.cells.set(key, cell);
        }
      }
    }
    for (const [key, c] of this.cells) {
      const d = Math.hypot(c.x - cam.x, c.z - cam.z);
      if (d > this.reach + this.side * 3) {
        this.clear(c);
        this.cells.delete(key);
        continue;
      }
      if (c.loading) continue;
      // Media diagonal: a partir de aquí ninguna planta de la parcela mide más de cero.
      const seen = d < this.reach + this.side * 0.7072;
      const close = d < this.detail;
      if (this.shadows && c.close !== close) {
        c.close = close;
        for (const m of c.near) {
          m.layers.set(LAYER.world);
          if (close) m.layers.enable(LAYER.shadowNear);
        }
        for (const m of c.far) {
          if (close) {
            m.layers.set(LAYER.shadowFar);
          } else {
            m.layers.set(LAYER.world);
            m.layers.enable(LAYER.shadow);
          }
        }
      }
      for (const m of c.near) m.visible = seen && close;
      for (const m of c.far) m.visible = seen && (close ? this.shadows : true);
    }
    return sown;
  }

  private attach(cell: Cell, batches: Batch[]): void {
    cell.loading = false;
    for (const b of batches) {
      const count = b.matrices.length >> 4;
      if (count === 0) continue;
      const attr = new THREE.InstancedBufferAttribute(b.matrices, 16);
      const near = new THREE.InstancedMesh(b.model.near, b.material, 0);
      near.instanceMatrix = attr;
      near.count = count;
      near.computeBoundingSphere();
      near.updateMatrix();
      near.matrixAutoUpdate = false;
      near.matrixWorldNeedsUpdate = true;
      const far = new THREE.InstancedMesh(b.model.far, b.material, 0);
      far.instanceMatrix = attr;
      far.count = count;
      if (near.boundingSphere) far.boundingSphere = near.boundingSphere;
      far.updateMatrix();
      far.matrixAutoUpdate = false;
      far.matrixWorldNeedsUpdate = true;
      if (this.shadows) {
        near.layers.set(LAYER.world);
        near.layers.enable(LAYER.shadowNear);
        far.layers.set(LAYER.world);
        far.layers.enable(LAYER.shadow);
      }
      cell.near.push(near);
      cell.far.push(far);
      this.group.add(near, far);
    }
  }

  private clear(c: Cell): void {
    for (const m of [...c.near, ...c.far]) {
      m.removeFromParent();
      m.dispose();
    }
  }

  dispose(): void {
    this.closed = true;
    for (const c of this.cells.values()) this.clear(c);
    this.cells.clear();
    this.group.removeFromParent();
  }
}

/** Todo lo que crece o rueda por las islas. Se siembra siempre igual para el mismo mundo. */
export class VegetationView {
  readonly group = new THREE.Group();
  private readonly atlas: THREE.WebGLRenderTarget;
  private readonly models: Record<Species, Model>;
  private readonly rocks: Model[];
  private readonly grass: Model;
  private readonly leafMaterial: THREE.ShaderMaterial;
  private readonly grassMaterial: THREE.ShaderMaterial;
  private readonly rockMaterials = new Map<string, THREE.ShaderMaterial>();
  private readonly trees: Scatter;
  private readonly meadow: Scatter | null;

  constructor(renderer: THREE.WebGLRenderer, private readonly world: GeneratedWorld, private readonly q: QualityDef, private readonly chunks?: ChunkSource) {
    this.atlas = makeTarget(1024, 1024, { mip: true });
    const pass = new Pass(ATLAS);
    pass.render(renderer, this.atlas);
    pass.dispose();
    this.models = { pino: both(pine), frondoso: both(broadleaf), palma: both(palm), matorral: both(shrub) };
    this.rocks = [11, 23, 37, 59].map(boulder);
    this.grass = both(tuft);
    this.leafMaterial = this.foliage(q.arbolesDistancia, 1);
    this.grassMaterial = this.foliage(q.hierbaDistancia, 1.35);
    const treeSeed = world.seed + 71;
    const grassSeed = world.seed + 72;
    this.trees = new Scatter(
      TREE_CELL,
      q.arbolesDistancia,
      Math.min(420, q.arbolesDistancia * 0.3),
      treeSeed,
      true,
      chunks ? (i, j, done) => chunks.requestFlora("arbol", i, j, q.arbolesDensidad, treeSeed, (l) => done(this.toBatches(l))) : null,
      (i, j) => this.toBatches(sowTreeCell(world, i, j, q.arbolesDensidad, treeSeed)),
    );
    this.group.add(this.trees.group);
    this.meadow = q.hierbaDistancia > 0
      ? new Scatter(
          GRASS_CELL,
          q.hierbaDistancia,
          q.hierbaDistancia * 0.4,
          grassSeed,
          false,
          chunks ? (i, j, done) => chunks.requestFlora("hierba", i, j, q.arbolesDensidad, grassSeed, (l) => done(this.toBatches(l))) : null,
          (i, j) => this.toBatches(sowGrassCell(world, i, j, q.arbolesDensidad, grassSeed)),
        )
      : null;
    if (this.meadow) this.group.add(this.meadow.group);
  }

  private toBatches(data: FloraBatchData[]): Batch[] {
    const out: Batch[] = [];
    for (const d of data) {
      if (d.kind === "hierba") {
        out.push({ model: this.grass, material: this.grassMaterial, matrices: d.matrices });
      } else if (d.kind.startsWith("roca")) {
        const idx = Number(d.kind.slice(4));
        const isle = this.world.islands[d.isle];
        if (!isle) continue;
        const m = this.rockMaterial(isle.cx, isle.cz);
        if (m && this.rocks[idx]) out.push({ model: this.rocks[idx], material: m, matrices: d.matrices });
      } else {
        out.push({ model: this.models[d.kind as FloraSpecies], material: this.leafMaterial, matrices: d.matrices });
      }
    }
    return out;
  }

  private foliage(end: number, light: number): THREE.ShaderMaterial {
    const { paleta, clima } = this.world.spec;
    const p = PALETTES[paleta];
    return litMaterial({
      vertex: VERTEX, fragment: FRAGMENT, shadowFragment: LEAF_SHADOW, side: THREE.DoubleSide,
      uniforms: {
        uAtlas: { value: this.atlas.texture }, uEnd: { value: Math.max(1, end) },
        uLeafA: { value: linear(p.foliage).multiplyScalar(0.5 * light) }, uLeafB: { value: linear(p.foliage).multiplyScalar(1.45 * light) },
        uDry: { value: linear(p.soil).multiplyScalar(1.25) }, uDryness: { value: clamp(0.62 - clima.humedad * 0.55, 0.06, 0.6) },
      },
    });
  }

  /** Roca del mismo tipo que la isla donde está. */
  private rockMaterial(x: number, z: number): THREE.ShaderMaterial | null {
    const isle = islandAt(this.world, x, z);
    if (!isle) return null;
    const layer = rockLayerOf(isle.spec.geologia);
    let m = this.rockMaterials.get(layer);
    if (!m) {
      const p = PALETTES[this.world.spec.paleta];
      m = litMaterial({
        vertex: ROCK_VERTEX, fragment: ROCK_FRAGMENT,
        uniforms: {
          uRock: { value: new THREE.Vector2(layerOf(layer), 1 / tileOf(layer)) }, uTint: { value: tintOf(p.rock, 0.55) }, uMossColor: { value: linear(p.foliage).multiplyScalar(0.7) },
          uEnd: { value: Math.max(1, this.q.arbolesDistancia) },
        },
      });
      this.rockMaterials.set(layer, m);
    }
    return m;
  }

  /** Verdadero cuando no queda nada por sembrar alrededor. */
  get settled(): boolean {
    return this.trees.settled;
  }

  update(cam: THREE.Vector3, clearance: number, hurry: boolean): void {
    const treesSown = this.trees.update(cam, hurry ? 12 : 1, true);
    this.meadow?.update(cam, hurry ? 24 : treesSown > 0 ? 0 : 2, clearance < this.q.hierbaDistancia * 1.4);
  }

  dispose(): void {
    this.trees.dispose();
    this.meadow?.dispose();
    for (const m of [...Object.values(this.models), ...this.rocks, this.grass]) {
      m.near.dispose();
      m.far.dispose();
    }
    [this.leafMaterial, this.grassMaterial, ...this.rockMaterials.values()].forEach(disposeMaterial);
    this.atlas.dispose();
  }
}
