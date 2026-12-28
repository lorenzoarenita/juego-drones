import * as THREE from "three";
import { THEME } from "../../shared/theme.ts";
import { linear } from "../engine/globals.ts";
import { disposeMaterial, litMaterial } from "../engine/surface.ts";

const VERTEX = /* glsl */ `
out vec3 vWp,vN; out vec2 vUv;
void main(){ vUv=uv; vWp=(modelMatrix*vec4(position,1.)).xyz; vN=mat3(modelMatrix)*normal; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`;

const FRAGMENT = /* glsl */ `
in vec3 vWp,vN; in vec2 vUv; out vec4 o; uniform sampler2D uTex; uniform float uCrt,uPower,uLines,uFixed; uniform vec3 uTintDark;
void main(){
  vec2 c=vUv-.5,u=vUv; vec3 t;
  if(uCrt>.5){
    u=.5+c*(1.+dot(c,c)*.05); float roll=exp(-pow((fract(u.y+uTime*.07)-.5)*16.,2.));
    vec2 e=vec2(.0009,0.); t=vec3(texture(uTex,u+e).r,texture(uTex,u).g,texture(uTex,u-e).b);
    vec3 halo=textureLod(uTex,u,3.).rgb*.45+textureLod(uTex,u,4.5).rgb*.35;
    // Las líneas se funden cuando la pantalla es pequeña: así no aparece muaré.
    float w=fwidth(u.y*uLines),scan=mix(.5+.5*cos(u.y*uLines*6.2831853),.6,smoothstep(.25,.6,w));
    t=t*(.72+.5*scan)+halo*.55; t*=1.+roll*.06; t+=uTintDark*(.5+.5*scan); t*=smoothstep(.78,.35,length(c)*.95)*.35+.65; t*=.985+.015*sin(uTime*47.);
  }else t=texture(uTex,u).rgb+uTintDark*.4;
  vec3 n=normalize(vN),v=normalize(uCam-vWp); if(dot(n,v)<0.) n=-n; vec4 dust=n3(vec3(vUv*3.,.4));
  Surf s=Surf(vWp,n,n,v,vec3(.012),.07+.1*dust.g,0.,1.,t*uPower,0.); o=vec4(shade(s),1.-uFixed);
}`;

/** Pantalla de tubo con vidrio abombado. La imagen llega de un lienzo y se puede cambiar en vivo. */
export class CrtScreen {
  readonly mesh: THREE.Mesh;
  private readonly material: THREE.ShaderMaterial;

  constructor(readonly ancho: number, readonly alto: number, opts: { curva?: number; lineas?: number; fijo?: boolean } = {}) {
    const g = new THREE.PlaneGeometry(ancho, alto, 24, 18);
    const bulge = (opts.curva ?? 0.05) * Math.min(ancho, alto);
    const pos = g.getAttribute("position") as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const x = (pos.getX(i) / ancho) * 2;
      const y = (pos.getY(i) / alto) * 2;
      pos.setZ(i, bulge * (1 - x * x) * (1 - y * y));
    }
    g.computeVertexNormals();
    this.material = litMaterial({
      vertex: VERTEX, fragment: FRAGMENT,
      uniforms: {
        uTex: { value: null }, uCrt: { value: 1 }, uPower: { value: 1.5 }, uLines: { value: opts.lineas ?? 260 }, uFixed: { value: opts.fijo ? 1 : 0 },
        uTintDark: { value: linear(THEME.phosphor.ambar.dark) },
      },
    });
    this.mesh = new THREE.Mesh(g, this.material);
  }

  setTexture(t: THREE.Texture | null): void {
    this.material.uniforms.uTex.value = t;
  }

  setPhosphor(f: "ambar" | "verde"): void {
    (this.material.uniforms.uTintDark.value as THREE.Color).copy(linear(THEME.phosphor[f].dark));
  }

  /** Efecto de monitor antiguo. */
  setCrt(on: boolean): void {
    this.material.uniforms.uCrt.value = on ? 1 : 0;
  }

  setPower(v: number): void {
    this.material.uniforms.uPower.value = v;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    disposeMaterial(this.material);
  }
}
