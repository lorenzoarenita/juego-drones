import * as THREE from "three";
import type { GeneratedWorld, PaletteKind, River } from "../../shared/types.ts";
import { G, LAYER, type Uniforms } from "../engine/globals.ts";
import { PBR_GLSL } from "../engine/glsl.ts";
import type { QualityDef } from "../engine/quality.ts";
import { WATER_GLSL, waterUniforms } from "./ocean.ts";

const VERTEX = /* glsl */ `
in vec4 aFlow; out vec3 vWp; out vec4 vFlow;
void main(){ vFlow=aFlow; vWp=(modelMatrix*vec4(position,1.)).xyz; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`;

const FRAGMENT = PBR_GLSL + WATER_GLSL + /* glsl */ `
in vec3 vWp; in vec4 vFlow; out vec4 o;
vec2 ripple(vec2 p){ float e=.02; float a=n3(vec3(p,.3)).g,b=n3(vec3(p+vec2(e,0.),.3)).g,c=n3(vec3(p+vec2(0.,e),.3)).g; return vec2(b-a,c-a)/e; }
void main(){
  // x: metros río abajo, y: de orilla a orilla, z: pendiente, w: anchura.
  float drop=clamp(vFlow.z*2.4,0.,1.),sp=1.4+5.*drop,across=abs(vFlow.y); vec2 p=vec2(vFlow.y*vFlow.w*.5,vFlow.x); float ed=n3(vec3(p/9.,.6)).r*.35;
  if(across>.98-ed) discard;
  // Dos lecturas alternas evitan que la corriente estire el dibujo.
  float t=uTime*.35,k=fract(t),j=fract(t+.5); vec2 s=mix(ripple(p/6.-vec2(0.,k*sp*.5)),ripple(p/6.-vec2(.37,j*sp*.5)),abs(k*2.-1.))*.09*(1.+drop*2.);
  float a=n3(vec3(p/vec2(1.6,4.5)-vec2(0.,uTime*sp*.16),.2)).b,b=n3(vec3(p/vec2(.6,2.)-vec2(0.,uTime*sp*.3),.8)).g; float z,th=waterThickness(vWp,z);
  float foam=smoothstep(.35,.95,drop*1.1+a*.45+b*.25-.15)+smoothstep(.35,.0,th)*b*.8; vec3 N=normalize(vec3(-s.x,1.,-s.y));
  o=vec4(water(vWp,N,.09+.25*foam,clamp(foam,0.,.95),.2),1.);
}`;

function smooth(river: River): River {
  let r = river.slice();
  const n = r.length / 4;
  for (let round = 0; round < 4; round++) {
    const next = r.slice();
    for (let i = 1; i < n - 1; i++) for (const c of [0, 2, 3]) next[i * 4 + c] = (r[i * 4 - 4 + c] + r[i * 4 + c] * 2 + r[i * 4 + 4 + c]) / 4;
    r = next;
  }
  return r;
}

const ACROSS = 6;

function ribbon(river: River): THREE.BufferGeometry {
  const r = smooth(river);
  const n = r.length / 4;
  const ox = r[0];
  const oz = r[2];
  const pos: number[] = [];
  const flow: number[] = [];
  const index: number[] = [];
  let along = 0;
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - 1) * 4;
    const b = Math.min(n - 1, i + 1) * 4;
    const dx = r[b] - r[a];
    const dz = r[b + 2] - r[a + 2];
    const len = Math.hypot(dx, dz) || 1;
    if (i > 0) along += Math.hypot(r[i * 4] - r[i * 4 - 4], r[i * 4 + 2] - r[i * 4 - 2]);
    const w = r[i * 4 + 3] * 1.5;
    const slope = Math.max(0, (r[a + 1] - r[b + 1]) / len);
    for (let s = 0; s <= ACROSS; s++) {
      const t = (s / ACROSS) * 2 - 1;
      pos.push(r[i * 4] - ox - (dz / len) * t * w * 0.5, r[i * 4 + 1] - Math.abs(t) * 0.12, r[i * 4 + 2] - oz + (dx / len) * t * w * 0.5);
      flow.push(along, t, slope, w);
      if (i < n - 1 && s < ACROSS) {
        const k = i * (ACROSS + 1) + s;
        index.push(k, k + 1, k + ACROSS + 1, k + 1, k + ACROSS + 2, k + ACROSS + 1);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("aFlow", new THREE.Float32BufferAttribute(flow, 4));
  g.setIndex(index);
  return g;
}

export class RiverView {
  readonly group = new THREE.Group();
  private readonly material: THREE.ShaderMaterial;

  constructor(world: GeneratedWorld, palette: PaletteKind, q: QualityDef) {
    this.material = new THREE.ShaderMaterial({ vertexShader: VERTEX, fragmentShader: FRAGMENT, glslVersion: THREE.GLSL3, side: THREE.DoubleSide, uniforms: { ...G, ...waterUniforms(palette, q) } as Uniforms });
    for (const isle of world.islands) {
      for (const river of isle.rivers) {
        const mesh = new THREE.Mesh(ribbon(river), this.material);
        mesh.position.set(river[0], 0, river[2]);
        mesh.layers.set(LAYER.water);
        mesh.updateMatrix();
        mesh.matrixAutoUpdate = false;
        mesh.matrixWorldNeedsUpdate = true;
        this.group.add(mesh);
      }
    }
  }

  dispose(): void {
    for (const c of this.group.children) (c as THREE.Mesh).geometry.dispose();
    this.material.dispose();
  }
}
