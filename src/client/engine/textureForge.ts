import * as THREE from "three";
import { G } from "./globals.ts";
import { NOISE_GLSL } from "./glsl.ts";
import { Pass, pause } from "./pass.ts";

interface Recipe {
  /** Lado de la baldosa en metros. */
  metros: number;
  /** Relieve total en metros. */
  relieve: number;
  /** Escribe H (altura), C (color lineal), R (rugosidad) y M (metal). */
  glsl: string;
}

const RECIPES = {
  roca: { metros: 3.4, relieve: 0.42, glsl: `
    vec2 w=u+.03*vec2(F(u,4,4,1),F(u,4,4,2)); vec3 a=W(w,5,3),b=W(w,14,4);
    float crack=smoothstep(0.,.1,a.y-a.x)*.65+.35*smoothstep(0.,.13,b.y-b.x),r=Rg(w,6,7,5),g=F(u,72,3,6);
    H=.26*a.z+.4*r+.24*crack+.06*g; float ox=smoothstep(.05,.5,F(w,3,5,7)),li=smoothstep(.32,.5,F(u,11,5,8))*crack;
    C=mix(vec3(.085,.08,.076),vec3(.31,.285,.25),H); C=mix(C,C*vec3(1.4,1.,.68),ox*.6); C=mix(C,vec3(.36,.37,.27),li*.35);
    C*=(.5+.5*crack)*(.88+.3*g); R=.86-.14*r+.06*g;` },
  basalto: { metros: 3, relieve: 0.3, glsl: `
    vec2 w=u+.02*vec2(F(u,5,4,1),F(u,5,4,2)); vec3 a=W(w,7,3),p=W(u,38,4),q=W(u,90,5);
    float col=smoothstep(0.,.07,a.y-a.x),hole=smoothstep(.16,.32,p.x+.25*F(u,9,3,6)),h2=smoothstep(.12,.3,q.x);
    H=.3+.3*col+.15*a.z+.18*hole+.07*h2+.1*F(u,12,5,7);
    C=mix(vec3(.02,.021,.024),vec3(.095,.092,.09),H*H*1.3)*(.8+.4*a.z); C=mix(C,vec3(.17,.075,.035),smoothstep(.25,.6,F(w,4,5,8))*.45);
    R=.8+.12*hole-.18*a.z;` },
  caliza: { metros: 3.6, relieve: 0.4, glsl: `
    vec2 w=u+.045*vec2(F(u,3,4,1),F(u,3,4,2)); float fl=Rg(w*vec2(1.,1.),7,5,3); vec3 p=W(w,19,4);
    float pit=smoothstep(.1,.36,p.x),bed=smoothstep(.0,.12,abs(fract(w.y*7.+.3*F(u,4,3,5))-.5));
    H=.42*fl+.3*pit+.18*bed+.1*F(u,40,3,6);
    C=mix(vec3(.23,.215,.185),vec3(.66,.62,.54),smoothstep(.1,.85,H)); C=mix(C,vec3(.1,.105,.085),smoothstep(.2,.55,F(w,5,5,7))*.55*(1.-H*.5)); R=.83-.1*pit;` },
  arena: { metros: 2.4, relieve: 0.05, glsl: `
    vec2 w=u+.02*vec2(F(u,4,3,1),F(u,3,3,2)); float s=w.y*17.+.55*F(u,5,3,3)*2.; float r=fract(s); r=r<.68?smoothstep(0.,.68,r):1.-smoothstep(.68,1.,r);
    float g=gn(u*420.,ivec2(420),4),g2=gn(u*260.,ivec2(260),5); vec3 sh=W(u,23,6);
    float shell=smoothstep(.09,.05,sh.x)*step(.84,sh.z);
    H=.2+.5*r*(.6+.4*F(u,3,2,7))+.08*g+.2*shell;
    C=mix(vec3(.36,.27,.18),vec3(.62,.5,.36),.35+.4*r+.25*g2); C=mix(C,vec3(.08,.07,.07),smoothstep(.55,.8,g)*.5); C=mix(C,vec3(.72,.66,.58),shell); R=.9-.12*smoothstep(.6,.9,g2);` },
  tierra: { metros: 2.6, relieve: 0.1, glsl: `
    vec2 w=u+.02*vec2(F(u,6,4,1),F(u,6,4,2)); vec3 s=W(w,21,3),t=W(u,52,4); float st=smoothstep(.42,.2,s.x)*step(.62,s.z),cl=smoothstep(.0,.5,t.x);
    float n=F(w,8,6,5); H=.32+.22*n+.38*st+.14*(1.-cl);
    C=mix(vec3(.075,.05,.033),vec3(.23,.165,.11),.5+.6*n); C=mix(C,mix(vec3(.13,.12,.11),vec3(.33,.3,.26),fract(s.z*7.)),st*.85); C*=.7+.3*cl; R=.93-.1*st;` },
  hierba: { metros: 2.2, relieve: 0.12, glsl: `
    float a=0.,tone=0.; for(int k=0;k<5;k++){ vec2 q=u; float x=gn(q*vec2(120.,16.)+float(k)*.0,ivec2(120,16),10+k),y=gn(q*vec2(18.,130.),ivec2(18,130),30+k);
      float b=k%2==0?x:y; float v=smoothstep(.05,.6,b)*(.5+.12*float(k)); if(v>a){a=v;tone=float(k)/5.;} }
    float n=F(u,5,5,3); H=.12+.72*a+.14*n; C=mix(vec3(.03,.034,.014),mix(vec3(.075,.12,.026),vec3(.2,.21,.06),tone),a); C=mix(C,vec3(.24,.19,.085),smoothstep(.2,.6,n)*.5*a); R=.8-.12*a;` },
  nieve: { metros: 3.6, relieve: 0.06, glsl: `
    float d=F(u,3,5,1),g=gn(u*380.,ivec2(380),2),cr=Rg(u+.03*F(u,4,3,3),5,4,4); H=.45+.3*d+.16*cr+.05*g;
    C=mix(vec3(.66,.74,.84),vec3(.92,.94,.96),.45+.5*H); R=.62-.3*smoothstep(.62,.85,g);` },
  lava: { metros: 4.2, relieve: 0.36, glsl: `
    vec2 w=u+.09*vec2(F(u,3,4,1),F(u,3,4,2)); float rope=.5+.5*sin((w.y*13.+1.6*F(w,3,4,3))*6.2831853); vec3 pl=W(w,4,4); float edge=smoothstep(0.,.1,pl.y-pl.x);
    float ves=smoothstep(.12,.3,W(u,70,5).x); H=.12+.36*rope*edge+.26*edge+.16*pl.z+.08*ves;
    C=mix(vec3(.013,.012,.013),vec3(.07,.064,.062),H)*(.75+.5*pl.z); C=mix(C,vec3(.16,.06,.025),(1.-edge)*.5); R=mix(.42,.86,smoothstep(.3,.7,F(u,9,4,6)*.5+.5));` },
  grava: { metros: 2, relieve: 0.14, glsl: `
    vec3 a=W(u+.012*F(u,9,3,1),16,2),b=W(u,37,3); float s1=sqrt(max(0.,1.-pow(a.x*1.55,2.))),s2=sqrt(max(0.,1.-pow(b.x*1.5,2.)));
    float big=step(.4,a.z)*s1; H=max(big*.9,.42*s2)+.05*F(u,90,2,4); float id=big>.42*s2?a.z:b.z;
    C=mix(vec3(.1,.095,.09),vec3(.42,.39,.35),fract(id*9.3)); C=mix(C,C*vec3(1.3,.95,.75),step(.7,fract(id*31.))); C*=.35+.65*smoothstep(.05,.5,H); R=.75+.15*fract(id*17.);` },
  hormigon: { metros: 3, relieve: 0.03, glsl: `
    float b=fract(u.y*6.),ln=smoothstep(0.,.018,b)*smoothstep(1.,.982,b),bd=h3(ivec3(floor(u.y*6.),7,1)).x; vec2 g=fract(u*vec2(4.,3.))-.5; float hole=smoothstep(.028,.04,length(g*vec2(.75,1.)));
    float wood=gn(u*vec2(7.,190.),ivec2(7,190),2),n=F(u,6,6,3),pit=smoothstep(.08,.2,W(u,44,4).x); vec3 c=W(u+.05*F(u,4,4,5),3,6); float ck=smoothstep(0.,.012,c.y-c.x+.012*F(u,30,2,7));
    H=.5+.12*bd+.06*wood+.08*n; H*=mix(.35,1.,ln)*mix(.1,1.,hole)*mix(.7,1.,pit)*mix(.45,1.,ck);
    float st=smoothstep(-.1,.6,F(vec2(u.x,u.y*.25+.1),8,5,8)); C=vec3(.33,.315,.29)*(.8+.18*bd+.25*n); C*=mix(1.,.55,st*.7); C=mix(C*.35,C,ln*hole*ck); C=mix(C,vec3(.24,.12,.055),(1.-hole)*.5); R=.84+.08*n;` },
  acero: { metros: 1.6, relieve: 0.004, glsl: `
    float br=gn(u*vec2(6.,360.),ivec2(6,360),1)*.6+gn(u*vec2(14.,620.),ivec2(14,620),2)*.4,n=F(u,5,6,3); float sc=smoothstep(.035,.0,abs(gn(u*vec2(9.,7.),ivec2(9,7),4)))*step(.1,F(u,8,2,5));
    H=.5+.2*br-.4*sc+.12*n; C=vec3(.52,.53,.54)*(.88+.13*br); C=mix(C,vec3(.31,.27,.23),smoothstep(.15,.6,n)*.5); R=.34+.14*n+.1*br-.08*sc; M=1.;` },
  chapaPintada: { metros: 1.8, relieve: 0.006, glsl: `
    float pe=F(u,90,2,1),n=F(u,4,6,2),ch=F(u,13,6,3); float chip=smoothstep(.44,.47,ch),rim=smoothstep(.38,.44,ch)*(1.-chip); float dr=F(vec2(u.x,u.y*.125),24,4,4);
    H=.72+.05*pe-.5*chip+.08*rim; C=vec3(.78)*(.9+.1*n); C*=1.-.22*smoothstep(0.,.6,dr); C=mix(C,vec3(.25,.13,.07),rim*.6); C=mix(C,vec3(.4,.39,.38),chip); R=mix(.46+.12*n+.05*pe,.4,chip); M=chip*.95;` },
  chapaOxidada: { metros: 1.8, relieve: 0.022, glsl: `
    vec2 w=u+.03*vec2(F(u,6,4,1),F(u,6,4,2)); float n=F(w,5,7,3),fl=W(w,17,4).x,sc=smoothstep(.1,.5,F(u,26,5,5)); H=.35+.32*n+.2*sc+.16*(1.-fl);
    C=mix(vec3(.075,.03,.016),vec3(.38,.15,.05),smoothstep(-.3,.45,n)); C=mix(C,vec3(.55,.27,.09),smoothstep(.2,.55,F(u,19,5,6))*.6); C=mix(C,vec3(.05,.035,.03),smoothstep(.25,.6,F(w,9,4,7))*.6); R=.88-.12*sc; M=.18*(1.-sc);` },
  cobre: { metros: 1.4, relieve: 0.008, glsl: `
    float n=F(u,5,6,1),v=smoothstep(.02,.4,F(u,7,6,2)),dr=smoothstep(0.,.5,F(vec2(u.x,u.y*.125),32,4,3)); float p=clamp(v*.7+dr*.5,0.,1.); H=.5+.15*n+.2*p;
    C=mix(vec3(.72,.31,.17)*(.75+.3*n),vec3(.13,.38,.31)*(.8+.4*n),p); R=mix(.3+.15*n,.85,p); M=1.-p*.9;` },
  caucho: { metros: 0.9, relieve: 0.008, glsl: `
    float g=F(u,110,2,1),n=F(u,6,5,2),rb=smoothstep(.1,.3,abs(fract(u.y*18.)-.5)); H=.3+.5*rb+.08*g; C=vec3(.022,.021,.02)*(1.+.5*n)+.02*smoothstep(.2,.6,n); R=.82+.1*g;` },
  cristal: { metros: 2, relieve: 0.0006, glsl: `
    float s=smoothstep(.02,0.,abs(gn(u*vec2(5.,4.),ivec2(5,4),1))),d=smoothstep(-.1,.6,F(u,4,6,2)); H=.5-.3*s; C=mix(vec3(.012,.02,.021),vec3(.1,.09,.075),d*.3); R=.045+.22*d+.15*s;` },
  fibra: { metros: 0.5, relieve: 0.0016, glsl: `
    vec2 p=u*24.; ivec2 i=ivec2(floor(p)); vec2 f=fract(p)-.5; bool o=((i.x+i.y)&2)==0; float t=o?f.x:f.y,l=o?f.y:f.x; float hump=1.-pow(abs(t*2.),2.); float th=gn(u*(o?vec2(400.,24.):vec2(24.,400.)),o?ivec2(400,24):ivec2(24,400),2);
    H=.3+.5*hump+.05*th; C=vec3(.018,.019,.021)*(1.+.6*hump+.3*th)*(o?1.25:.8); R=.32+.12*th+.05*abs(l); M=.25;` },
  corteza: { metros: 1.1, relieve: 0.09, glsl: `
    vec2 w=u+.03*vec2(F(u,5,4,1),F(u,3,3,2)); float r=Rg(vec2(w.x,w.y*.25),9,5,3); vec3 c=W(vec2(w.x,w.y*.5),12,4); float pl=smoothstep(0.,.16,c.y-c.x);
    H=.5*pl+.32*r+.1*c.z; C=mix(vec3(.028,.02,.014),vec3(.2,.155,.115),H); C=mix(C,vec3(.2,.22,.14),smoothstep(.3,.6,F(u,7,5,5))*.4*pl); R=.93;` },
  hojas: { metros: 1.4, relieve: 0.05, glsl: `
    vec3 a=W(u+.02*F(u,8,3,1),18,2),b=W(u,31,3); float la=1.-smoothstep(.2,.62,a.x),lb=1.-smoothstep(.2,.6,b.x); H=max(.55*lb,la*(.6+.4*a.z)); float dry=step(.55,fract((la>.55*lb?a.z:b.z)*13.));
    C=mix(vec3(.05,.075,.02),vec3(.23,.12,.045),dry)*(.35+.8*H); C=mix(vec3(.02,.014,.01),C,smoothstep(.08,.3,H)); R=.72;` },
  asfalto: { metros: 2.2, relieve: 0.014, glsl: `
    vec3 a=W(u,62,1); float st=1.-smoothstep(.2,.6,a.x),n=F(u,4,6,2); vec3 c=W(u+.05*F(u,5,4,3),3,4); float ck=smoothstep(0.,.022,c.y-c.x+.02*F(u,24,3,5)); H=(.3+.45*st+.12*n)*mix(.2,1.,ck);
    C=mix(vec3(.022,.022,.024),vec3(.15,.145,.14),st*a.z)*(1.+.4*n); C*=mix(.4,1.,ck); C=mix(C,vec3(.012),smoothstep(.35,.6,F(u,6,4,6))*.7); R=.88-.4*smoothstep(.4,.62,F(u,6,4,6));` },
  teja: { metros: 2.4, relieve: 0.09, glsl: `
    vec2 t=u*vec2(10.,6.); float row=floor(t.y); t.x+=.5*mod(row,2.); float cell=floor(t.x); vec2 f=fract(t); float x=f.x-.5; vec3 id=h3(ivec3(wrapi(int(cell),10),int(row),3)); float dome=sqrt(max(0.,.25-x*x))*2.; float lip=smoothstep(0.,.07,f.y);
    H=(.55*dome+.3*(1.-f.y))*lip*(.9+.1*id.x)+.06*F(u,30,3,2); C=mix(vec3(.22,.075,.035),vec3(.42,.2,.1),id.y)*(.6+.5*dome); C=mix(C,vec3(.09,.09,.07),smoothstep(.1,.5,F(u,8,5,4))*.6); C*=.4+.6*lip; R=.86;` },
  tela: { metros: 0.6, relieve: 0.003, glsl: `
    vec2 p=u*70.; ivec2 i=ivec2(floor(p)); vec2 f=fract(p)-.5; bool o=((i.x+i.y)&1)==0; float h=o?cos(f.x*3.14):cos(f.y*3.14); float n=F(u,5,5,1); H=.2+.55*h+.12*n; C=vec3(.42,.38,.31)*(.65+.35*h)*(1.+.3*n); R=.95;` },
  circuito: { metros: 0.7, relieve: 0.006, glsl: `
    vec2 p=u*20.; ivec2 i=ivec2(floor(p)); vec2 f=fract(p)-.5; ivec2 q=ivec2(wrapi(i.x,20),wrapi(i.y,20)); vec3 r=h3(ivec3(q,1)); float ln=r.x<.5?abs(f.x):abs(f.y); float tr=smoothstep(.13,.09,ln),pad=smoothstep(.27,.23,length(f))*step(.6,r.y); vec2 cf=fract(u*5.)-.5; ivec2 cq=ivec2(floor(u*5.)); vec3 cr=h3(ivec3(cq,2)); float chip=step(.55,cr.x)*step(max(abs(cf.x)*1.1,abs(cf.y)*(1.+cr.y)),.33);
    H=max(.25+.12*tr+.22*pad,chip*.95); C=vec3(.012,.05,.03); C=mix(C,vec3(.03,.13,.07),tr); C=mix(C,vec3(.75,.58,.28),pad); C=mix(C,vec3(.02,.02,.022),chip); R=mix(.45,.3,pad); M=pad*(1.-chip);` },
} satisfies Record<string, Recipe>;

export type MaterialName = keyof typeof RECIPES;
export const MATERIAL_NAMES = Object.keys(RECIPES) as MaterialName[];
export const layerOf = (name: MaterialName): number => MATERIAL_NAMES.indexOf(name);
export const tileOf = (name: MaterialName): number => RECIPES[name].metros;

const MAIN = /* glsl */ `
in vec2 vUv; out vec4 o; uniform int uOut; uniform float uSize,uRel;
float H,R,M; vec3 C;
void forge(vec2 u){ H=0.;R=.8;M=0.;C=vec3(.5); RECIPE }
void main(){
  float e=1./uSize; forge(vUv); float h=H;
  if(uOut==0){ o=vec4(sqrt(clamp(C,0.,1.)),clamp(H,0.,1.)); return; }
  float r=clamp(R,.03,1.),m=clamp(M,0.,1.);
  forge(vUv+vec2(e,0.)); float hx=H; forge(vUv+vec2(0.,e)); float hy=H;
  vec3 n=normalize(vec3(-vec2(hx-h,hy-h)/e*uRel,1.)); o=vec4(n.xy*.5+.5,r,m);
}`;

/** Hornea todos los materiales en dos baterías de texturas: color con altura, y relieve con rugosidad y metal. */
export class TextureForge {
  private targets: THREE.WebGLArrayRenderTarget[] = [];
  private size = 0;

  async bake(renderer: THREE.WebGLRenderer, size: number, anisotropy: number, onProgress: (f: number, text: string) => void = () => {}): Promise<void> {
    if (size === this.size) return;
    const next = [0, 1].map(() => {
      const t = new THREE.WebGLArrayRenderTarget(size, size, MATERIAL_NAMES.length, { depthBuffer: false });
      t.texture.wrapS = t.texture.wrapT = THREE.RepeatWrapping;
      t.texture.magFilter = THREE.LinearFilter;
      t.texture.minFilter = THREE.LinearMipmapLinearFilter;
      t.texture.anisotropy = Math.min(anisotropy, renderer.capabilities.getMaxAnisotropy());
      // Las reducciones se generan abajo, una sola vez y para todas las capas.
      t.texture.generateMipmaps = false;
      return t;
    });
    for (const [i, name] of MATERIAL_NAMES.entries()) {
      onProgress(i / MATERIAL_NAMES.length, `Forjando ${name}`);
      await pause();
      const recipe = RECIPES[name];
      const pass = new Pass(NOISE_GLSL + MAIN.replace("RECIPE", recipe.glsl), {
        uOut: { value: 0 }, uSize: { value: size }, uRel: { value: recipe.relieve / recipe.metros },
      });
      for (const out of [0, 1]) {
        pass.u.uOut.value = out;
        pass.render(renderer, next[out], i);
      }
      pass.dispose();
    }
    const gl = renderer.getContext() as WebGL2RenderingContext;
    renderer.setRenderTarget(null);
    for (const t of next) {
      const props = renderer.properties.get(t.texture) as { __webglTexture: WebGLTexture };
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, props.__webglTexture);
      gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
    }
    renderer.resetState();
    this.targets.forEach((t) => t.dispose());
    this.targets = next;
    this.size = size;
    G.uTexA.value = next[0].texture;
    G.uTexB.value = next[1].texture;
    onProgress(1, "Materiales listos");
  }
}
