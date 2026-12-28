import * as THREE from "three";
import { G, linear, type Uniforms } from "./globals.ts";
import { PBR_GLSL } from "./glsl.ts";
import { layerOf, tileOf, type MaterialName } from "./textureForge.ts";

const SOLID = "out vec4 o; void main(){ o=vec4(1.); }";

export interface LitOptions {
  vertex: string;
  fragment: string;
  uniforms?: Uniforms;
  side?: THREE.Side;
  defines?: Record<string, string | number>;
  /** Recorte propio para la sombra; por defecto, la silueta entera. */
  shadowFragment?: string;
}

/** Material con luz física y su pareja para el mapa de sombras. */
export function litMaterial(opts: LitOptions): THREE.ShaderMaterial {
  const shared = {
    vertexShader: opts.vertex, uniforms: { ...G, ...opts.uniforms } as Uniforms, glslVersion: THREE.GLSL3,
    side: opts.side ?? THREE.FrontSide, defines: opts.defines ?? {},
  };
  const material = new THREE.ShaderMaterial({ ...shared, fragmentShader: PBR_GLSL + opts.fragment });
  material.userData.depth = new THREE.ShaderMaterial({ ...shared, colorWrite: false, side: THREE.DoubleSide, fragmentShader: opts.shadowFragment ? PBR_GLSL + opts.shadowFragment : SOLID });
  return material;
}

export function disposeMaterial(m: THREE.Material): void {
  (m.userData.depth as THREE.Material | undefined)?.dispose();
  m.dispose();
}

export interface SurfaceOptions {
  capa: MaterialName;
  /** Lo que asoma cuando salta la pintura. */
  bajo?: MaterialName;
  /** Multiplica el color de la textura. */
  tinte?: string;
  /** Capa de pintura de este color. */
  pintura?: string;
  desgaste?: number;
  oxido?: number;
  hollin?: number;
  polvo?: number;
  musgo?: number;
  /** Agranda o reduce la textura. */
  escala?: number;
  relieve?: number;
  /** Multiplica la rugosidad: menos de 1, más pulido. */
  rugosidad?: number;
  /** Lado de los paneles remachados, en metros. */
  paneles?: number;
  emisivo?: string;
  fuerza?: number;
  dosCaras?: boolean;
  /** Se mueve con la cámara: evita estelas en el suavizado. */
  fijo?: boolean;
}

/**
 * `aMask` es opcional en la geometría: x = arista expuesta, y = hueco sin luz,
 * z = zona quemada por un motor.
 */
const VERTEX = /* glsl */ `
in vec4 aMask; out vec3 vWp,vN,vOp,vOn; out vec4 vMask;
void main(){
  vec4 p=vec4(position,1.); vec3 n=normal; mat4 m=modelMatrix;
#ifdef USE_INSTANCING
  p=instanceMatrix*p; n=mat3(instanceMatrix)*n; vOp=position*length(instanceMatrix[0].xyz)+instanceMatrix[3].xyz*.37;
#else
  vOp=position;
#endif
  vOn=normal; vMask=aMask; vWp=(m*p).xyz; vN=mat3(m)*n;
  gl_Position=projectionMatrix*modelViewMatrix*p;
}`;

const FRAGMENT = /* glsl */ `
in vec3 vWp,vN,vOp,vOn; in vec4 vMask; out vec4 o;
uniform vec4 uLayer,uAge,uMisc; uniform vec3 uTint,uPaint,uGlow; uniform float uDamage,uHot,uFixed,uPanel,uMoss;
void panels(vec3 p,vec3 n,out float line,out float rivet,out float id){
  vec3 a=abs(n); vec2 q=a.x>a.y&&a.x>a.z?p.zy:(a.y>a.z?p.xz:p.xy);
  q/=uPanel; float row=floor(q.y); q.x+=.37*mod(row,3.); q.x*=mix(.7,1.4,fract(row*.618)); vec2 c=floor(q),f=fract(q);
  vec2 e=min(f,1.-f)*uPanel; float d=min(e.x,e.y),w=max(fwidth(d),.0015);
  line=1.-smoothstep(.0035,.0035+w*1.5,d); id=fract(sin(dot(c,vec2(12.9,78.2)))*437.5);
  vec2 g=fract(f*uPanel/.09)-.5; float band=step(.018,d)*step(d,.05);
  rivet=band*smoothstep(.22,.12,length(g))*step(w,.02);
}
void main(){
  vec3 ng=normalize(vN); if(!gl_FrontFacing) ng=-ng;
  vec3 V=normalize(uCam-vWp),on=normalize(vOn),wn,un;
  Tex t=triplanar(vOp*uLayer.y,on,uLayer.x,uMisc.x,wn); vec3 dn=wn-on;
  t.c*=uTint; vec3 noiseP=vOp*.31; vec4 nz=n3(noiseP),nf=n3(vOp*1.7+.3);
  float edge=vMask.x,hole=vMask.y,soot=clamp(vMask.z*uAge.z+uDamage*smoothstep(.45,.8,nz.g)*1.2,0.,1.);
  vec3 up=vec3(0.,1.,0.);
  if(uMisc.z>.5){
    Tex b=triplanar(vOp*uLayer.w,on,uLayer.z,.8,un);
    float wear=uAge.x+uDamage*.6;
    float chip=smoothstep(.62,.7,edge*wear*1.25+wear*.42*nf.g+t.h*.12-.05), rim=smoothstep(.5,.62,edge*wear*1.25+wear*.42*nf.g+t.h*.12-.05)*(1.-chip);
    vec3 paint=uPaint*(.86+.22*nz.r)*mix(1.,.72,smoothstep(.45,.8,nf.a)*.6);
    t.c=mix(paint,paint*.45+vec3(.05,.022,.01),rim); t.r=mix(.42+.2*nf.r,.7,rim); t.m=0.;
    t.c=mix(t.c,b.c,chip); t.r=mix(t.r,b.r,chip); t.m=mix(t.m,b.m,chip); dn=mix(dn*.35,un-on,chip);
  }
  if(uPanel>0.){
    float line,rivet,id; panels(vOp,on,line,rivet,id);
    t.c*=(.93+.14*id)*mix(1.,.28,line); t.r=clamp(t.r+.12*(id-.5)+.2*line,.04,1.); hole=max(hole,line*.7); edge=max(edge,rivet*.5);
    t.c=mix(t.c,t.c*1.15,rivet); dn+=rivet*(nf.rgb-.5)*.3;
  }
  float ny=ng.y;
  // El óxido nace en aristas y huecos y baja con el agua.
  vec3 odx=dFdx(vOp),ody=dFdy(vOp);
  float run=n3(vec3(vOp.x*1.9+vOp.z*1.3,vOp.y*.09,vOp.z*1.7-vOp.x)).g;
  float rust=uAge.y*clamp(smoothstep(.42,.78,run)*(1.-abs(ny))*.9+smoothstep(.5,.75,nz.g+edge*.3+hole*.25)*.8,0.,1.);
  if(uAge.y>0.&&rust>.07){
    vec3 rn; Tex r=triplanarG(vOp*.55,odx*.55,ody*.55,on,${layerOf("chapaOxidada").toFixed(1)},1.,rn); rust=smoothstep(.25,.6,rust+r.h*.3-.12);
    t.c=mix(t.c,r.c,rust); t.r=mix(t.r,r.r,rust); t.m=mix(t.m,r.m,rust); dn=mix(dn,rn-on,rust*.8);
  }else rust=0.;
  float dust=uAge.w*smoothstep(.25,.95,ny)*smoothstep(.25,.65,nf.r+hole*.4);
  t.c=mix(t.c,uHaze*.32*(.7+.5*nf.g),dust*.75); t.r=mix(t.r,.95,dust*.8); t.m*=1.-dust*.8;
  float moss=uMoss*smoothstep(.1,.7,ny*.6+(-ng.z)*.35+.2)*smoothstep(.42,.7,nz.g+hole*.3);
  t.c=mix(t.c,vec3(.045,.075,.018)*(.6+.9*nf.g),moss); t.r=mix(t.r,.96,moss); t.m*=1.-moss;
  t.c=mix(t.c,vec3(.012,.011,.01),soot*.93); t.r=mix(t.r,.93,soot*.8); t.m*=1.-soot*.7;
  float gash=uDamage>.02?smoothstep(1.-uDamage*.42,1.-uDamage*.42+.05,nz.g*.55+nf.g*.45+.12):0.;
  t.c=mix(t.c,vec3(.03,.026,.024),gash); hole=max(hole,gash);
  mat3 rot=mat3(1.); vec3 n=normalize(ng+(mat3(uModelRot)*dn));
  float wet=uWet*(1.-uIndoor)*(.55+.45*smoothstep(.3,.7,nf.a)); t.c*=mix(1.,.62,wet*(1.-t.m)); t.r=mix(t.r,t.r*.35+.03,wet);
  vec3 glow=uGlow+vec3(1.,.24,.03)*uHot*vMask.z*6.+vec3(1.,.3,.05)*gash*uDamage*smoothstep(.5,.8,nf.r)*(.6+.4*sin(uTime*9.+vOp.x*5.))*1.4;
  Surf s=Surf(vWp,n,ng,V,t.c,clamp(t.r*uMisc.y,.03,1.),t.m,cavity(t.h)*(1.-.75*hole),glow,0.);
  o=vec4(shade(s),1.-uFixed);
}`;

export interface SurfaceMaterial extends THREE.ShaderMaterial {
  uniforms: Uniforms & { uDamage: { value: number }; uHot: { value: number }; uGlow: { value: THREE.Color } };
}

/** Superficie para máquinas y edificios. Se proyecta en el espacio del objeto: no necesita coordenadas UV. */
export function makeSurfaceMaterial(opts: SurfaceOptions): SurfaceMaterial {
  const scale = 1 / (opts.escala ?? 1);
  const under = opts.bajo ?? "acero";
  const glow = opts.emisivo ? linear(opts.emisivo).multiplyScalar(opts.fuerza ?? 1) : new THREE.Color(0, 0, 0);
  const material = litMaterial({
    vertex: VERTEX,
    // El relieve se calcula en el objeto y se gira al mundo con la propia matriz del modelo.
    fragment: "uniform mat4 modelMatrix;" + FRAGMENT.replace(
      "mat3 rot=mat3(1.); vec3 n=normalize(ng+(mat3(uModelRot)*dn));",
      "mat3 rot=mat3(normalize(modelMatrix[0].xyz),normalize(modelMatrix[1].xyz),normalize(modelMatrix[2].xyz)); vec3 n=normalize(ng+rot*dn);",
    ),
    side: opts.dosCaras ? THREE.DoubleSide : THREE.FrontSide,
    uniforms: {
      uLayer: { value: new THREE.Vector4(layerOf(opts.capa), scale / tileOf(opts.capa), layerOf(under), scale / tileOf(under)) },
      uAge: { value: new THREE.Vector4(opts.desgaste ?? 0.35, opts.oxido ?? 0, opts.hollin ?? 1, opts.polvo ?? 0.2) },
      uMisc: { value: new THREE.Vector4(opts.relieve ?? 1, opts.rugosidad ?? 1, opts.pintura ? 1 : 0, 0) },
      uTint: { value: linear(opts.tinte ?? "#ffffff") },
      uPaint: { value: linear(opts.pintura ?? "#ffffff") },
      uGlow: { value: glow },
      uDamage: { value: 0 }, uHot: { value: 0 }, uMoss: { value: opts.musgo ?? 0 },
      uPanel: { value: opts.paneles ?? 0 }, uFixed: { value: opts.fijo ? 1 : 0 },
    },
  });
  return material as SurfaceMaterial;
}

/** Marca una pieza como visible y capaz de proyectar sombra. */
export function castsShadow<T extends THREE.Object3D>(root: T): T {
  root.traverse((o) => o.layers.enable(4));
  return root;
}
