import * as THREE from "three";
import { Rng } from "../../shared/rng.ts";
import { PALETTES } from "../../shared/theme.ts";
import type { PaletteKind } from "../../shared/types.ts";
import { G, LAYER, linear, type Uniforms } from "../engine/globals.ts";
import { PBR_GLSL } from "../engine/glsl.ts";
import { makeTarget, Pass } from "../engine/pass.ts";
import type { QualityDef } from "../engine/quality.ts";

const WAVES = 36;
/** Lado en metros de cada baldosa de olas: mar de fondo, oleaje y rizado. */
const TILES = [410, 83, 14.7];

const SIM = /* glsl */ `
in vec2 vUv; layout(location=0) out vec4 o0; layout(location=1) out vec4 o1;
uniform vec4 uW[${WAVES}]; uniform float uL,uTime;
void main(){
  vec3 d=vec3(0.); vec2 s=vec2(0.); float jx=0.,jz=0.,jc=0.;
  for(int i=0;i<${WAVES};i++){
    vec2 k=6.2831853*uW[i].xy/uL; float l=length(k),a=uW[i].z,th=6.2831853*dot(uW[i].xy,vUv)-sqrt(9.81*l)*uTime+uW[i].w,c=cos(th),n=sin(th);
    d.y+=a*c; d.xz-=k/l*a*n; s-=a*k*n; jx-=k.x*k.x/l*a*c; jz-=k.y*k.y/l*a*c; jc-=k.x*k.y/l*a*c;
  }
  o0=vec4(d,1.); o1=vec4(s,(1.+jx)*(1.+jz)-jc*jc,1.);
}`;

/** Óptica del agua, común a mar y ríos. */
export const WATER_GLSL = /* glsl */ `
uniform sampler2D uOpaque; uniform highp sampler2D uOpaqueZ; uniform vec3 uAbsorb,uScatter; uniform int uSsr; uniform float uTop;
vec4 mirror(vec3 rel,vec3 R){
  if(uSsr==0) return vec4(0.);
  float t=.6+length(rel)*.012,j=ign(gl_FragCoord.xy); t*=1.+j*.3;
  for(int i=0;i<uSsr;i++){
    if(uCam.y+rel.y+R.y*t>uTop) break;
    vec4 c=uCurVP*vec4(rel+R*t,1.); if(c.w<=0.) break; vec2 u=c.xy/c.w*.5+.5; if(any(lessThan(u,vec2(0.)))||any(greaterThan(u,vec2(1.)))) break;
    float z=textureLod(uOpaqueZ,u,0.).r,d=c.w-z;
    if(d>0.&&d<t*.4+2.&&z<uClip.y*.95){ vec2 e=smoothstep(0.,.12,u)*smoothstep(1.,.88,u); return vec4(textureLod(uOpaque,u,0.).rgb,e.x*e.y); }
    t*=1.19;
  }
  return vec4(0.);
}
/** Grosor de agua, en metros, entre la superficie y lo que hay detrás. */
float waterThickness(vec3 wp,out float z){ vec3 rel=wp-uCam; z=(uCurVP*vec4(rel,1.)).w; return max(textureLod(uOpaqueZ,gl_FragCoord.xy/uRes,0.).r-z,0.)*length(rel)/max(z,.01); }
vec3 water(vec3 wp,vec3 N,float rough,float foam,float crest){
  vec3 rel=wp-uCam; float dist=length(rel),z; vec3 V=-rel/dist; float nv=dot(N,V); if(nv<.03){ N=normalize(N+V*(.04-nv)); nv=.03; }
  vec2 uv=gl_FragCoord.xy/uRes; float th=waterThickness(wp,z);
  vec2 bend=(transpose(uCamRot)*vec3(N.x,0.,N.z)).xy*.09*clamp(th*.35,0.,1.)/(1.+z*.025); float zr=textureLod(uOpaqueZ,uv+bend,0.).r; if(zr<z){ bend=vec2(0.); zr=textureLod(uOpaqueZ,uv,0.).r; }
  float path=max(zr-z,0.)*dist/max(z,.01); vec3 T=exp(-uAbsorb*path),under=textureLod(uOpaque,uv+bend,0.).rgb;
  float sh=keyShadow(wp,vec3(0.,1.,0.)); vec3 sun=uKeyColor*sh,amb=irradiance(vec3(0.,1.,0.));
  vec3 body=uScatter*(sun*(.12+.24*max(uKeyDir.y,0.))+amb*1.1);
  // Las crestas a contraluz dejan pasar el sol.
  body+=uScatter*sun*pow(max(dot(-V,normalize(uKeyDir+vec3(0.,.15,0.))),0.),4.)*crest*1.3;
  vec3 refr=under*T+body*(1.-T); float f=.02+.98*pow(1.-nv,5.)/(1.+rough*4.);
  vec3 R=reflect(-V,N); R.y=abs(R.y)+.005; R=normalize(R); vec3 refl=skyEnv(R,rough*.8); vec4 m=f>.03&&foam<.98?mirror(rel,R):vec4(0.); refl=mix(refl,m.rgb,m.a);
  vec3 c=mix(refr,refl,f)+min(sun*max(dot(N,uKeyDir),0.)*ggx(N,V,uKeyDir,max(rough*rough,.0035),vec3(.02)),vec3(260.));
  Surf s=Surf(wp,N,vec3(0.,1.,0.),V,vec3(.02),max(rough,.12),0.,1.,vec3(0.),0.); c+=pointLights(s,uScatter,vec3(.02),max(rough*rough,.02))*2.;
  vec3 fc=vec3(.86,.9,.92)*(sun*max(dot(normalize(N+vec3(0.,1.,0.)),uKeyDir),.05)/PI+amb);
  return mix(c,fc,clamp(foam,0.,1.))+vec3(.5,.6,.8)*uFlash.w*.02;
}
`;

const VERTEX = /* glsl */ `
uniform vec3 uCam; uniform vec4 uWorldRect; uniform sampler2D uWorldHeight,uDisp0,uDisp1,uDisp2; uniform float uRadius; uniform vec2 uCell;
out vec3 vWp; out vec2 vXz; out float vCrest;
void main(){
  float r0=max(1.2,abs(uCam.y)*.12),r=position.z<=0.?0.:r0*pow(uRadius/r0,position.z); vec2 xz=uCam.xz+position.xy*r; float gap=max(r*uCell.x,r*uCell.y)+.05;
  float depth=-textureLod(uWorldHeight,(xz-uWorldRect.xy)*uWorldRect.zw,0.).r; vec3 lod=max(log2(gap*256./vec3(${TILES.map((t) => t.toFixed(2)).join(",")})),0.);
  vec3 d=textureLod(uDisp0,xz/${TILES[0].toFixed(2)},lod.x).xyz*smoothstep(.5,18.,depth)+textureLod(uDisp1,xz/${TILES[1].toFixed(2)},lod.y).xyz*smoothstep(0.,5.,depth)+textureLod(uDisp2,xz/${TILES[2].toFixed(2)},lod.z).xyz*smoothstep(0.,1.2,depth);
  // Las olas se levantan y rompen al tocar fondo.
  d.y+=.35*smoothstep(7.,1.8,depth)*smoothstep(0.,1.,depth)*max(0.,d.y+.3);
  vXz=xz; vCrest=clamp(d.y*.5+.35,0.,1.5); vWp=vec3(xz.x+d.x,d.y,xz.y+d.z); gl_Position=projectionMatrix*viewMatrix*vec4(vWp,1.);
}`;

const FRAGMENT = PBR_GLSL + WATER_GLSL + /* glsl */ `
in vec3 vWp; in vec2 vXz; in float vCrest; out vec4 o; uniform sampler2D uSlope0,uSlope1,uSlope2; uniform float uFoamy;
float lace(vec2 p){
  vec2 q=p+.6*(n3(vec3(p/7.,uTime*.03)).ra-.5); float a=n3(vec3(q/5.3,uTime*.05)).b,b=n3(vec3(q/1.9+.3,uTime*.08)).g,c=n3(vec3(q/.7,uTime*.1)).b; return smoothstep(.35,.85,a*.45+b*.35+c*.3);
}
void main(){
  float dist=distance(vWp,uCam),ground=groundAt(vXz),depth=max(-ground,0.),sh=smoothstep(.5,18.,depth),sm=smoothstep(0.,5.,depth);
  vec3 a=texture(uSlope0,vXz/${TILES[0].toFixed(2)}).xyz,b=texture(uSlope1,vXz/${TILES[1].toFixed(2)}).xyz,c=texture(uSlope2,vXz/${TILES[2].toFixed(2)}).xyz;
  vec2 s=a.xy*sh+b.xy*sm+c.xy; float gust=.45+1.1*n3(vec3((vXz-uWind.xy*uTime*uWind.z*.4)/900.,.2)).a; s*=mix(1.,gust,smoothstep(20.,400.,dist));
  if(uWet>.05){ vec2 q=vXz*2.2; for(int i=0;i<2;i++){ vec2 g=fract(q)-.5,id=floor(q); float r=fract(sin(dot(id,vec2(127.1,311.7)))*43758.5),t=fract(uTime*1.3+r); float l=length(g-(vec2(r,fract(r*7.))-.5)*.5); s+=normalize(g+1e-3)*sin(l*46.-t*26.)*smoothstep(.06,0.,abs(l-t*.42))*(1.-t)*uWet*.5*smoothstep(60.,8.,dist); q=q*1.7+3.1; } }
  vec3 N=normalize(vec3(-s.x,1.,-s.y)); float z,th=waterThickness(vWp,z),l=dist<2500.?lace(vXz):0.;
  float cap=smoothstep(.62,.2,min(min(a.z,1.)*mix(1.,b.z,.8),b.z+.15))*uFoamy;
  // Bandas de rompiente que avanzan hacia la orilla.
  float set=n3(vec3(vXz/140.,uTime*.012)).a,ph=depth*.75+uTime*.55+set*7.,band=pow(.5+.5*sin(ph),7.)*smoothstep(6.5,.6,depth)*smoothstep(.25,.65,set);
  float edge=smoothstep(1.5,.05,th)*step(th,30.)*smoothstep(600.,80.,dist)+smoothstep(.9,.0,depth)*.8;
  float foam=clamp(cap*(.25+l),0.,1.)*.85+clamp((band+edge)*1.5-(1.-l)*.95,0.,1.)*.95;
  foam=mix(foam,(cap*.35+(band*.6+edge*.5)*.6),smoothstep(500.,2500.,dist));
  float rough=.05+.16*smoothstep(80.,6000.,dist)*(.4+uWind.z*.05)+.3*foam+.08*uWet;
  o=vec4(water(vWp,N,rough,foam,vCrest),1.);
}`;

function pickWaves(rng: Rng, tile: number, wind: number, dirX: number, dirZ: number): THREE.Vector4[] {
  const peak = (2 * Math.PI) / THREE.MathUtils.lerp(28, 165, wind);
  const base = Math.atan2(dirZ, dirX);
  return Array.from({ length: WAVES }, () => {
    const n = 1 + 11 * Math.pow(rng.next(), 1.6);
    // Cuanto más corta la ola, más se dispersa respecto al viento.
    const spread = (rng.next() + rng.next() + rng.next() - 1.5) * (tile > 200 ? 0.7 : tile > 50 ? 1.2 : 2.1);
    let kx = Math.round(Math.cos(base + spread) * n);
    const kz = Math.round(Math.sin(base + spread) * n);
    if (kx === 0 && kz === 0) kx = 1;
    const k = (2 * Math.PI * Math.hypot(kx, kz)) / tile;
    const steep = (0.011 + 0.03 * wind) * Math.exp(-0.7 * (peak / k) ** 2) * (tile < 20 ? 1.15 : 1);
    return new THREE.Vector4(kx, kz, steep / k, rng.range(0, Math.PI * 2));
  });
}

const OCEAN_SECTORS = 16;

/** Rejilla polar dividida en 16 sectores que comparten el mismo atributo de posición. */
function polarSectors(rings: number, sectors: number): { pos: THREE.BufferAttribute; geometries: THREE.BufferGeometry[]; angles: number[] } {
  const posArr = new Float32Array((rings * sectors + 1) * 3);
  const lists: number[][] = Array.from({ length: OCEAN_SECTORS }, () => []);
  const angles = Array.from({ length: OCEAN_SECTORS }, (_, k) => ((k + 0.5) / OCEAN_SECTORS) * Math.PI * 2);
  for (let r = 0; r < rings; r++) {
    for (let s = 0; s < sectors; s++) {
      const a = ((s + (r & 1) * 0.5) / sectors) * Math.PI * 2;
      const k = (1 + r * sectors + s) * 3;
      posArr[k] = Math.cos(a);
      posArr[k + 1] = Math.sin(a);
      posArr[k + 2] = (r + 1) / rings;
      const n = (s + 1) % sectors;
      const bucket = lists[Math.floor((s / sectors) * OCEAN_SECTORS)];
      if (r === 0) bucket.push(0, 1 + n, 1 + s);
      else {
        const a0 = 1 + (r - 1) * sectors;
        const b0 = 1 + r * sectors;
        bucket.push(a0 + s, a0 + n, b0 + s, a0 + n, b0 + n, b0 + s);
      }
    }
  }
  const pos = new THREE.BufferAttribute(posArr, 3);
  const geometries = lists.map((index) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", pos);
    g.setIndex(index);
    return g;
  });
  return { pos, geometries, angles };
}

export function waterUniforms(palette: PaletteKind, q: QualityDef): Uniforms {
  const c = linear(PALETTES[palette].water);
  const top = Math.max(c.r, c.g, c.b);
  return {
    uScatter: { value: new THREE.Color(c.r * 0.55 + 0.002, c.g * 0.6 + 0.004, c.b * 0.6 + 0.006) },
    uAbsorb: { value: new THREE.Color(0.42 - (0.12 * c.r) / top, 0.13 - (0.06 * c.g) / top, 0.12 - (0.06 * c.b) / top) },
    uSsr: { value: q.reflejosPasos },
    uTop: { value: 2000 },
  };
}

export class Ocean {
  readonly mesh = new THREE.Group();
  readonly material: THREE.ShaderMaterial;
  private readonly sectors: THREE.Mesh[];
  private readonly angles: number[];
  private readonly targets = TILES.map(() => makeTarget(256, 256, { count: 2, mip: true, repeat: true }));
  private readonly sims: Pass[];
  private readonly foamy = { value: 0.5 };
  private readonly forward = new THREE.Vector3();
  private wind = -1;
  private angle = 99;

  constructor(palette: PaletteKind, q: QualityDef, private readonly seed: number) {
    this.sims = TILES.map((t) => new Pass(SIM, { uW: { value: Array.from({ length: WAVES }, () => new THREE.Vector4(1, 0, 0, 0)) }, uL: { value: t }, uTime: G.uTime }));
    const maps: Uniforms = {};
    this.targets.forEach((t, i) => {
      t.textures.forEach((x) => (x.anisotropy = q.anisotropia));
      maps[`uDisp${i}`] = { value: t.textures[0] };
      maps[`uSlope${i}`] = { value: t.textures[1] };
    });
    const radius = 62000;
    this.material = new THREE.ShaderMaterial({
      vertexShader: VERTEX, fragmentShader: FRAGMENT, glslVersion: THREE.GLSL3, side: THREE.DoubleSide,
      uniforms: { ...G, ...waterUniforms(palette, q), ...maps, uFoamy: this.foamy, uRadius: { value: radius }, uCell: { value: new THREE.Vector2(Math.log(radius / 1.2) / q.marAnillos, (Math.PI * 2) / q.marSectores) } } as Uniforms,
    });
    const grid = polarSectors(q.marAnillos, q.marSectores);
    this.angles = grid.angles;
    this.sectors = grid.geometries.map((g) => {
      const m = new THREE.Mesh(g, this.material);
      m.frustumCulled = false;
      m.layers.set(LAYER.water);
      m.renderOrder = 1;
      m.matrixAutoUpdate = false;
      this.mesh.add(m);
      return m;
    });
  }

  /** Oculta los sectores de mar fuera del campo de visión horizontal. Devuelve si queda alguno visible. */
  anyVisible = true;
  cull(cam: THREE.PerspectiveCamera): boolean {
    this.forward.set(0, 0, -1).applyQuaternion(cam.quaternion);
    if (Math.abs(this.forward.y) > Math.sin(THREE.MathUtils.degToRad(35))) {
      for (const s of this.sectors) s.visible = true;
      this.anyVisible = true;
      return true;
    }
    const heading = Math.atan2(this.forward.z, this.forward.x);
    const vHalf = THREE.MathUtils.degToRad(cam.fov) * 0.5;
    const hHalf = Math.atan(Math.tan(vHalf) * cam.aspect);
    const diagHalf = Math.hypot(hHalf, vHalf);
    const limit = diagHalf + Math.PI / OCEAN_SECTORS + THREE.MathUtils.degToRad(10);
    let any = false;
    for (let i = 0; i < this.sectors.length; i++) {
      let d = Math.abs(this.angles[i] - heading) % (Math.PI * 2);
      if (d > Math.PI) d = Math.PI * 2 - d;
      const vis = d <= limit;
      this.sectors[i].visible = vis;
      if (vis) any = true;
    }
    this.anyVisible = any;
    return any;
  }

  /** `force` de 0 (calma) a 1 (temporal). Solo rehace las olas si cambia de verdad. */
  setWind(force: number, dirX: number, dirZ: number): void {
    const angle = Math.atan2(dirZ, dirX);
    if (Math.abs(force - this.wind) < 0.04 && Math.abs(angle - this.angle) < 0.1) return;
    this.wind = force;
    this.angle = angle;
    this.foamy.value = THREE.MathUtils.smoothstep(force, 0.12, 0.85) * 1.1;
    this.sims.forEach((s, i) => {
      s.u.uW.value = pickWaves(new Rng(this.seed + i * 101), TILES[i], force, dirX, dirZ);
    });
  }

  update(renderer: THREE.WebGLRenderer): void {
    this.sims.forEach((s, i) => s.render(renderer, this.targets[i]));
  }

  dispose(): void {
    this.targets.forEach((t) => t.dispose());
    this.sims.forEach((s) => s.dispose());
    for (const s of this.sectors) s.geometry.dispose();
    this.material.dispose();
  }
}
