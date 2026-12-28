import * as THREE from "three";
import { PALETTES } from "../../shared/theme.ts";
import type { PaletteKind } from "../../shared/types.ts";
import { G, linear, type Uniforms } from "./globals.ts";
import { ATMOSPHERE_GLSL, DEPTH_GLSL, NOISE_GLSL, PBR_GLSL } from "./glsl.ts";
import { makeTarget, Pass } from "./pass.ts";
import type { GpuProfiler } from "./profiler.ts";
import type { QualityDef } from "./quality.ts";

const HEAD = PBR_GLSL + DEPTH_GLSL + "in vec2 vUv; out vec4 o;";
const PLAIN = "in vec2 vUv; out vec4 o; uniform sampler2D uTex; uniform vec2 uPx;";

const HALF_Z = HEAD + /* glsl */ `
void main(){ o=vec4(viewZ(vUv),0.,0.,1.); }`;

const AO = HEAD + /* glsl */ `
uniform sampler2D uHalfZ; uniform int uTaps;
float hz(vec2 uv){ return textureLod(uHalfZ,uv,0.).r; }
vec3 at(vec2 uv){ return viewRay(uv)*hz(uv); }
void main(){
  float z=hz(vUv); if(z>1800.){ o=vec4(1.); return; }
  vec2 e=2./uRes; vec3 P=viewRay(vUv)*z;
  vec3 r=at(vUv+vec2(e.x,0.))-P,l=P-at(vUv-vec2(e.x,0.)),t=at(vUv+vec2(0.,e.y))-P,b=P-at(vUv-vec2(0.,e.y));
  vec3 N=normalize(cross(abs(r.z)<abs(l.z)?r:l,abs(t.z)<abs(b.z)?t:b));
  float rad=1.4+z*.02,px=clamp(rad/(z*uTan.y)*.5,.003,.22),a=ign(gl_FragCoord.xy)*6.2831853,occ=0.;
  for(int i=0;i<uTaps;i++){
    float k=(float(i)+.5)/float(uTaps),an=a+float(i)*2.399963;
    vec3 v=at(vUv+vec2(cos(an)*uTan.y/uTan.x,sin(an))*px*k)-P; float d=length(v);
    occ+=max(0.,dot(N,v)/max(d,1e-3)-.06-z*.00006)*max(0.,1.-d*d/(rad*rad));
  }
  o=vec4(mix(pow(clamp(1.-occ/float(uTaps)*2.3,0.,1.),1.3),1.,smoothstep(1200.,1800.,z)));
}`;

const AO_BLUR = HEAD + /* glsl */ `
uniform sampler2D uTex,uHalfZ; uniform vec2 uPx,uDir;
void main(){
  float z=textureLod(uHalfZ,vUv,0.).r,s=0.,w=0.;
  for(int i=-2;i<=2;i++){
    vec2 u=vUv+uDir*float(i)*uPx; float k=exp(-abs(textureLod(uHalfZ,u,0.).r-z)/(.05*z+.05)); s+=textureLod(uTex,u,0.).r*k; w+=k;
  }
  o=vec4(s/max(w,1e-4));
}`;

/** Junta el mundo con cielo, bruma y nubes. */
const COMPOSE = NOISE_GLSL + HEAD + ATMOSPHERE_GLSL + /* glsl */ `
uniform sampler2D uTex,uAo,uCloudTex; uniform float uOutdoor;
vec3 stars(vec3 d){
  vec3 c=vec3(0.);
  for(int k=0;k<2;k++){
    float sc=k==0?90.:210.; vec3 p=d*sc; ivec3 i=ivec3(floor(p)); vec3 r=h3(i+k*977);
    float dd=length(cross(d,normalize(vec3(i)+.2+.6*r)))*sc,b=pow(r.x,k==0?14.:22.);
    float tw=.75+.25*sin(uTime*(2.+r.y*5.)+r.z*40.);
    c+=mix(vec3(1.,.72,.5),vec3(.6,.78,1.),r.y)*b*smoothstep(.16,.02,dd)*tw*(k==0?.9:.45);
  }
  float band=exp(-pow(dot(d,normalize(vec3(.45,.35,.8)))*3.4,2.)); vec4 q=n3(d*1.3+.2),w=n3(d*4.1);
  return c*(1.+band*2.)+band*mix(vec3(.02,.025,.05),vec3(.07,.045,.05),q.r)*smoothstep(.3,.8,q.g*.6+w.r*.4)*.4;
}
vec3 skyFull(vec3 d){
  vec3 c=textureLod(uSkyEnv,skyUv(d),0.).rgb;
  if(d.y<-.02) return c;
  float night=smoothstep(.02,-.2,uSunDir.y),clear=smoothstep(-.02,.22,d.y);
  float nk=night*clear; if(nk>0.) c+=stars(d)*nk*.05;
  // Anillo de chatarra orbital: lo que quedó de los satélites.
  vec3 ax=normalize(vec3(.62,.42,-.66)); float lat=dot(d,ax)-.19,ring=exp(-pow(lat*46.,2.))+.5*exp(-pow((lat-.045)*90.,2.));
  if(ring>.0005){
    float lon=atan(dot(d,normalize(cross(ax,vec3(0.,1.,0.)))),d.y); float gr=n3(vec3(lon*3.,lat*30.,.4)).g*n3(vec3(lon*17.,lat*70.,.7)).r;
    c+=mix(vec3(.32,.36,.45),vec3(1.,.62,.36),smoothstep(-.12,.12,uSunDir.y))*ring*gr*clear*mix(.35,.05,night)*smoothstep(-.35,-.02,uSunDir.y);
  }
  float m=dot(d,uMoonDir); if(m>.9995){
    vec3 q=normalize(d-uMoonDir*m); float r=sqrt(max(0.,1.-m*m))/.0316; vec3 n=normalize(-uMoonDir*sqrt(max(0.,1.-r*r))+q*r);
    float cr=n3(n*1.7+.1).g*.6+n3(n*5.).r*.4,lit=max(dot(n,uSunDir),0.); if(r<1.) c=c*.4+vec3(.9,.92,1.)*(.35+.75*cr)*(lit*.9+.02)*mix(.35,1.1,night);
  }
  vec3 air=exp(-vec3(.1,.22,.5)/(max(d.y,0.)*6.+.12)); float s=dot(d,uSunDir);
  c+=uSunColor*3.2*smoothstep(.99990,.99996,s)*(1.-.3*smoothstep(.99999,.9999,s))+uSunColor*.012*pow(max(s,0.),900.);
  // Cirros altos, peinados por el viento.
  if(d.y>.015){
    vec2 p=d.xz/(d.y+.08)*.16+uCloudOffset*2e-6; vec2 w=uWind.xy; p=vec2(dot(p,w),dot(p,vec2(-w.y,w.x)));
    float ci=n3(vec3(p.x*.55,p.y*2.4,.2)).a*.6+n3(vec3(p.x*1.7,p.y*7.,.6)).r*.4; ci=smoothstep(.5,.86,ci)*smoothstep(.015,.16,d.y)*.55;
    vec3 lit=uSunColor*(.018+.11*pow(max(s,0.),12.))+textureLod(uSkyEnv,skyUv(normalize(d+vec3(0.,.2,0.))),4.).rgb*.5; c=mix(c,lit,ci*air.g);
  }
  return c;
}
void main(){
  vec4 col=textureLod(uTex,vUv,0.); float raw=textureLod(uDepth,vUv,0.).r; vec3 ray=viewRay(vUv),dir=normalize(uCamRot*ray); float z=linZ(raw);
  if(uOutdoor<.5){ o=vec4(raw>=1.?vec3(0.):col.rgb*textureLod(uAo,vUv,0.).r,col.a); return; }
  vec4 c=textureLod(uCloudTex,vUv,0.);
  if(raw>=1.){ if(c.a<.004){ o=vec4(c.rgb,1.); return; } col=vec4(skyFull(dir),1.); }
  else{ vec3 wp=uCam+uCamRot*(ray*z); col.rgb=aerial(col.rgb*textureLod(uAo,vUv,0.).r,wp); }
  o=vec4(col.rgb*c.a+c.rgb,col.a);
}`;

const TAA = HEAD + /* glsl */ `
uniform sampler2D uTex,uHist; uniform float uKeep;
vec3 enc(vec3 c){ c/=1.+max(c.r,max(c.g,c.b)); return vec3(dot(c,vec3(.25,.5,.25)),dot(c,vec3(.5,0.,-.5)),dot(c,vec3(-.25,.5,-.25))); }
vec3 dec(vec3 y){ vec3 c=max(vec3(y.x+y.y-y.z,y.x+y.z,y.x-y.y-y.z),0.); return c/max(1.-max(c.r,max(c.g,c.b)),1e-3); }
void main(){
  vec2 px=1./uRes; vec4 c0=textureLod(uTex,vUv,0.); vec3 m1=vec3(0.),m2=vec3(0.),cur=enc(c0.rgb); float zmin=1e9; vec2 zuv=vUv;
  for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++){
    vec2 u=vUv+vec2(x,y)*px; vec3 c=enc(textureLod(uTex,u,0.).rgb); m1+=c; m2+=c*c; float z=textureLod(uDepth,u,0.).r; if(z<zmin){ zmin=z; zuv=u; }
  }
  m1/=9.; vec3 sd=sqrt(max(m2/9.-m1*m1,0.));
  vec2 prev=vUv;
  if(c0.a>.5){ vec3 rel=uCamRot*(viewRay(zuv)*linZ(zmin))+uCamDelta; vec4 q=uPrevVP*vec4(rel,1.); prev=vUv+(q.xy/q.w*.5+.5)-zuv; }
  if(uKeep<.5||any(lessThan(prev,vec2(0.)))||any(greaterThan(prev,vec2(1.)))){ o=c0; return; }
  // Lectura de cinco muestras: conserva la nitidez del historial.
  vec2 p=prev*uRes,c=floor(p-.5)+.5,f=p-c,w0=f*(-.5+f*(1.-.5*f)),w1=1.+f*f*(-2.5+1.5*f),w2=f*(.5+f*(2.-1.5*f)),w3=f*f*(-.5+.5*f),w12=w1+w2;
  vec2 t0=(c-1.)*px,t3=(c+2.)*px,t12=(c+w2/w12)*px;
  vec3 h=textureLod(uHist,vec2(t12.x,t0.y),0.).rgb*w12.x*w0.y+textureLod(uHist,vec2(t0.x,t12.y),0.).rgb*w0.x*w12.y+textureLod(uHist,t12,0.).rgb*w12.x*w12.y+textureLod(uHist,vec2(t3.x,t12.y),0.).rgb*w3.x*w12.y+textureLod(uHist,vec2(t12.x,t3.y),0.).rgb*w12.x*w3.y;
  h/=w12.x*w0.y+w0.x*w12.y+w12.x*w12.y+w3.x*w12.y+w12.x*w3.y;
  vec3 y=enc(max(h,0.)),e=sd*1.25+1e-4,d=y-m1; vec3 q=abs(d/e); float k=max(q.x,max(q.y,q.z)); if(k>1.) y=m1+d/k;
  float speed=length((prev-vUv)*uRes); o=vec4(dec(mix(y,cur,mix(.07,.2,clamp(speed*.05,0.,1.)))),c0.a);
}`;

const LUM = PLAIN + /* glsl */ `
void main(){
  float s=0.; for(int i=0;i<4;i++) s+=log2(max(dot(textureLod(uTex,vUv+(vec2(i&1,i>>1)-.5)*uPx,0.).rgb,vec3(.2126,.7152,.0722)),1e-4));
  vec2 c=vUv-vec2(.5,.45); float w=exp(-dot(c,c)*5.); o=vec4(s*.25*w,w,0.,1.);
}`;

const ADAPT = PLAIN + /* glsl */ `
uniform sampler2D uPrev; uniform float uDt,uKeep;
void main(){
  vec2 a=textureLod(uTex,vec2(.5),6.).rg; float want=clamp(a.x/max(a.y,1e-4),-7.5,5.),was=textureLod(uPrev,vec2(.5),0.).r;
  o=vec4(uKeep<.5?want:was+(want-was)*(1.-exp(-uDt*(want>was?2.6:1.1))));
}`;

const DOWN = PLAIN + /* glsl */ `
uniform float uFirst;
vec3 g(vec2 d){ vec3 c=textureLod(uTex,vUv+d*uPx,0.).rgb; return min(c,vec3(500.)); }
vec3 box(vec3 a,vec3 b,vec3 c,vec3 d){
  if(uFirst<.5) return (a+b+c+d)*.25;
  vec4 w=1./(1.+vec4(max(a.r,max(a.g,a.b)),max(b.r,max(b.g,b.b)),max(c.r,max(c.g,c.b)),max(d.r,max(d.g,d.b))));
  return (a*w.x+b*w.y+c*w.z+d*w.w)/(w.x+w.y+w.z+w.w);
}
void main(){
  vec3 a=g(vec2(-2,2)),b=g(vec2(0,2)),c=g(vec2(2,2)),d=g(vec2(-2,0)),e=g(vec2(0)),f=g(vec2(2,0)),h=g(vec2(-2,-2)),i=g(vec2(0,-2)),j=g(vec2(2,-2));
  o=vec4(box(g(vec2(-1,1)),g(vec2(1,1)),g(vec2(-1,-1)),g(vec2(1,-1)))*.5+(box(a,b,d,e)+box(b,c,e,f)+box(d,e,h,i)+box(e,f,i,j))*.125,1.);
}`;

const UP = PLAIN + /* glsl */ `
uniform sampler2D uSame; uniform float uMix;
void main(){
  vec3 s=vec3(0.); for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++) s+=textureLod(uTex,vUv+vec2(x,y)*uPx,0.).rgb*float((2-abs(x))*(2-abs(y)));
  o=vec4(mix(textureLod(uSame,vUv,0.).rgb,s/16.,uMix),1.);
}`;

const STREAK = PLAIN + /* glsl */ `
uniform sampler2D uExpo;
void main(){
  float ex=.16/exp2(textureLod(uExpo,vec2(.5),0.).r); vec3 s=vec3(0.); float w=0.;
  for(int i=-24;i<=24;i++){ float k=exp(-abs(float(i))*.11); vec3 c=textureLod(uTex,vUv+vec2(float(i)*uPx.x*1.7,0.),0.).rgb*ex; s+=max(c-3.,0.)*k; w+=k; }
  o=vec4(min(s/w,20.)/ex,1.);
}`;

const FINAL = NOISE_GLSL + HEAD + /* glsl */ `
uniform sampler2D uTex,uBloom,uStreak,uHalo,uExpo,uHeat; uniform vec3 uShadows,uHighs; uniform vec2 uOut; uniform float uBlur,uFade; uniform int uBlurN;
vec3 agx(vec3 v){
  const mat3 m=mat3(.842479062253094,.0423282422610123,.0423756549057051,.0784335999999992,.878468636469772,.0784336,.0792237451477643,.0791661274605434,.879142973793104);
  v=clamp((log2(max(m*v,1e-10))+12.47393)/16.5,0.,1.); vec3 x2=v*v,x4=x2*x2;
  v=15.5*x4*x2-40.14*x4*v+31.96*x4-6.868*x2*v+.4298*x2+.1191*v-.00232;
  v=pow(max(v,0.),vec3(1.28)); float l=lumi(v); v=l+(v-l)*1.32;
  const mat3 k=mat3(1.19687900512017,-.0528968517574562,-.0529716355144438,-.0980208811401368,1.15190312990417,-.0980434501171241,-.0990297440797205,-.0989611768448433,1.15107367264116);
  return clamp(k*v,0.,1.);
}
vec3 fetch(vec2 u,vec2 ca){ return vec3(textureLod(uTex,u+ca,0.).r,textureLod(uTex,u,0.).g,textureLod(uTex,u-ca,0.).b); }
void main(){
  vec2 c=vUv-.5,uv=vUv+textureLod(uHeat,vUv,0.).rg; float r2=dot(c,c); vec2 ca=c*r2*.0065;
  bool split=dot(ca*uOut,ca*uOut)>.06;
  vec4 mid=textureLod(uTex,uv,0.); vec2 vel=vec2(0.);
  if(uBlurN>1&&mid.a>.5){ vec4 q=uPrevVP*vec4(uCamRot*(viewRay(uv)*viewZ(uv))+uCamDelta,1.); vel=(uv-(q.xy/q.w*.5+.5))*uBlur; float l=length(vel); vel*=min(1.,.045/max(l,1e-5)); }
  vec3 col;
  float pxVel=length(vel*uOut);
  if(pxVel>1.5){
    int n=clamp(int(ceil(pxVel)),3,uBlurN);
    col=vec3(0.); float j=ign(gl_FragCoord.xy);
    for(int i=0;i<n;i++){
      vec2 u=uv+vel*((float(i)+j)/float(n)-.5);
      col+=split?fetch(u,ca):textureLod(uTex,u,0.).rgb;
    }
    col/=float(n);
  }else{
    vec2 p=1./uRes; col=split?fetch(uv,ca):mid.rgb; vec3 n=(textureLod(uTex,uv+vec2(p.x,0.),0.).rgb+textureLod(uTex,uv-vec2(p.x,0.),0.).rgb+textureLod(uTex,uv+vec2(0.,p.y),0.).rgb+textureLod(uTex,uv-vec2(0.,p.y),0.).rgb)*.25;
    vec3 a=col/(1.+lumi(col)),b=n/(1.+lumi(n)); a=max(a+(a-b)*.38,0.); col=mix(col,a/max(1.-lumi(a),.02),step(lumi(a),.95));
  }
  vec3 bl=textureLod(uBloom,vUv,0.).rgb; col=mix(col,bl,.055); col+=max(textureLod(uHalo,vUv,0.).rgb-col,0.)*vec3(.07,.02,.006);
  col+=textureLod(uStreak,vUv,0.).rgb*vec3(.22,.5,.95)*.32;
  float avg=exp2(textureLod(uExpo,vec2(.5),0.).r); col*=.17*pow(max(avg,1e-3)/.17,.13)/max(avg,.0045);
  col*=mix(1.,.42,smoothstep(.12,.62,r2));
  col=agx(col); float l=lumi(col);
  // Virado de película: sombras frías, luces cálidas, negros algo levantados.
  vec3 sh=uShadows/max(lumi(uShadows),1e-3),hi=uHighs/max(lumi(uHighs),1e-3);
  col*=mix(vec3(1.),mix(vec3(1.),sh,.2),pow(1.-l,3.)); col*=mix(vec3(1.),hi,smoothstep(.35,1.,l)*.42); col=col*.985+uShadows*.055*(1.-l);
  vec3 g=h3(ivec3(gl_FragCoord.xy,int(uFrame))); col+=(g.x+g.y-1.)*.028*(1.-l*.7)+(g.z-.5)/255.;
  o=vec4(clamp(col*uFade,0.,1.),1.);
}`;

type Target = THREE.WebGLRenderTarget;

/** Todo lo que ocurre entre el mundo dibujado y la imagen final. */
export class PostPipeline {
  readonly hdr: Target;
  readonly heat: Target;
  private readonly halfZ: Target;
  private readonly ao: Target;
  private readonly aoSoft: Target;
  private readonly history: Target[];
  private readonly lum = makeTarget(64, 64, { mip: true });
  private readonly expo = [makeTarget(1, 1), makeTarget(1, 1)];
  private readonly down: Target[] = [];
  private readonly up: Target[] = [];
  private readonly streak: Target;
  private flip = 0;
  private keep = 0;

  private readonly halfZPass = new Pass(HALF_Z, { ...G });
  private readonly aoPass: Pass;
  private readonly aoBlur = new Pass(AO_BLUR, { ...G, uTex: { value: null }, uHalfZ: { value: null }, uPx: { value: new THREE.Vector2() }, uDir: { value: new THREE.Vector2(1, 0) } });
  private readonly composePass = new Pass(COMPOSE, { ...G, uTex: { value: null }, uAo: { value: null }, uCloudTex: { value: null }, uOutdoor: { value: 1 } });
  private readonly taa = new Pass(TAA, { ...G, uTex: { value: null }, uHist: { value: null }, uKeep: { value: 0 } });
  private readonly lumPass = plain(LUM);
  private readonly adapt = plain(ADAPT, { uPrev: { value: null }, uDt: { value: 0 }, uKeep: { value: 0 } });
  private readonly downPass = plain(DOWN, { uFirst: { value: 0 } });
  private readonly upPass = plain(UP, { uSame: { value: null }, uMix: { value: 0.6 } });
  private readonly streakPass = plain(STREAK, { uExpo: { value: null } });
  private readonly finalPass: Pass;

  constructor(w: number, h: number, q: QualityDef) {
    this.hdr = makeTarget(w, h, { depth: true });
    this.heat = makeTarget(w / 2, h / 2, { format: THREE.RGFormat });
    this.halfZ = makeTarget(w / 2, h / 2, { type: THREE.FloatType, format: THREE.RedFormat, nearest: true });
    this.ao = makeTarget(w / 2, h / 2, { format: THREE.RedFormat, type: THREE.UnsignedByteType });
    this.aoSoft = makeTarget(w / 2, h / 2, { format: THREE.RedFormat, type: THREE.UnsignedByteType });
    this.history = [makeTarget(w, h), makeTarget(w, h)];
    for (let i = 0, x = w / 2, y = h / 2; i < 7 && Math.min(x, y) > 4; i++, x /= 2, y /= 2) {
      this.down.push(makeTarget(x, y));
      this.up.push(makeTarget(x, y));
    }
    this.streak = makeTarget(w / 8, h / 8);
    this.aoPass = new Pass(AO, { ...G, uHalfZ: { value: this.halfZ.texture }, uTaps: { value: q.aoMuestras } });
    this.aoBlur.u.uHalfZ.value = this.halfZ.texture;
    this.finalPass = new Pass(FINAL, {
      ...G, uTex: { value: null }, uBloom: { value: null }, uStreak: { value: null }, uHalo: { value: null }, uExpo: { value: null }, uHeat: { value: this.heat.texture },
      uShadows: { value: linear(PALETTES.ambar.shadows) }, uHighs: { value: linear(PALETTES.ambar.highlights) },
      uOut: { value: new THREE.Vector2(w, h) }, uBlur: { value: 0.5 }, uBlurN: { value: q.desenfoque }, uFade: { value: 1 },
    });
  }

  setPalette(p: PaletteKind): void {
    (this.finalPass.u.uShadows.value as THREE.Color).copy(linear(PALETTES[p].shadows));
    (this.finalPass.u.uHighs.value as THREE.Color).copy(linear(PALETTES[p].highlights));
  }

  /** De 0 (negro) a 1: fundidos entre escenas. */
  setFade(v: number): void {
    this.finalPass.u.uFade.value = v;
  }

  /** Redimensiona los destinos sin recompilar los sombreadores. */
  setSize(w: number, h: number): void {
    const half = (v: number, k: number): number => Math.max(1, Math.floor(v / k));
    this.hdr.setSize(w, h);
    this.history.forEach((t) => t.setSize(w, h));
    for (const t of [this.heat, this.halfZ, this.ao, this.aoSoft]) t.setSize(half(w, 2), half(h, 2));
    this.down.forEach((t, i) => t.setSize(half(w, 2 ** (i + 1)), half(h, 2 ** (i + 1))));
    this.up.forEach((t, i) => t.setSize(half(w, 2 ** (i + 1)), half(h, 2 ** (i + 1))));
    this.streak.setSize(half(w, 8), half(h, 8));
    (this.finalPass.u.uOut.value as THREE.Vector2).set(w, h);
    this.keep = 0;
  }

  /** Tras un corte de cámara, el pasado no sirve. */
  cut(): void {
    this.keep = 0;
  }

  compose(r: THREE.WebGLRenderer, world: Target, clouds: THREE.Texture | null, outdoor: boolean, prof: GpuProfiler | null = null): void {
    const runAo = (): void => {
      this.halfZPass.render(r, this.halfZ);
      this.aoPass.render(r, this.ao);
      const px = this.aoBlur.u.uPx.value as THREE.Vector2;
      const dir = this.aoBlur.u.uDir.value as THREE.Vector2;
      px.set(1 / this.ao.width, 1 / this.ao.height);
      this.aoBlur.u.uTex.value = this.ao.texture;
      dir.set(1, 0);
      this.aoBlur.render(r, this.aoSoft);
      this.aoBlur.u.uTex.value = this.aoSoft.texture;
      dir.set(0, 1);
      this.aoBlur.render(r, this.ao);
    };
    const runCompose = (): void => {
      const u = this.composePass.u;
      u.uTex.value = world.texture;
      u.uAo.value = this.ao.texture;
      u.uCloudTex.value = clouds;
      u.uOutdoor.value = outdoor ? 1 : 0;
      this.composePass.render(r, this.hdr);
    };
    if (prof) {
      prof.run("ao", runAo);
      prof.run("componer", runCompose);
    } else {
      runAo();
      runCompose();
    }
  }

  finish(r: THREE.WebGLRenderer, dt: number, prof: GpuProfiler | null = null): void {
    const now = this.history[this.flip];
    const before = this.history[1 - this.flip];
    const runTaa = (): void => {
      this.taa.u.uTex.value = this.hdr.texture;
      this.taa.u.uHist.value = before.texture;
      this.taa.u.uKeep.value = this.keep;
      this.taa.render(r, now);
    };
    const step = (p: Pass, src: Target, dst: Target): void => {
      p.u.uTex.value = src.texture;
      (p.u.uPx.value as THREE.Vector2).set(1 / src.width, 1 / src.height);
      p.render(r, dst);
    };
    let src = this.down[this.down.length - 1];
    const e = this.expo[this.flip];
    const runBloom = (): void => {
      this.down.forEach((d, i) => {
        this.downPass.u.uFirst.value = i === 0 ? 1 : 0;
        step(this.downPass, i === 0 ? now : this.down[i - 1], d);
      });
      step(this.lumPass, this.down[1], this.lum);
      this.adapt.u.uPrev.value = this.expo[1 - this.flip].texture;
      this.adapt.u.uDt.value = dt;
      this.adapt.u.uKeep.value = this.keep;
      step(this.adapt, this.lum, e);
      src = this.down[this.down.length - 1];
      for (let i = this.down.length - 2; i >= 0; i--) {
        this.upPass.u.uSame.value = this.down[i].texture;
        step(this.upPass, src, this.up[i]);
        src = this.up[i];
      }
      this.streakPass.u.uExpo.value = e.texture;
      step(this.streakPass, this.down[2], this.streak);
    };
    const runFinal = (): void => {
      const f = this.finalPass.u;
      f.uTex.value = now.texture;
      f.uBloom.value = src.texture;
      f.uHalo.value = this.up[Math.min(2, this.up.length - 2)].texture;
      f.uStreak.value = this.streak.texture;
      f.uExpo.value = e.texture;
      this.finalPass.render(r, null);
    };
    if (prof) {
      prof.run("taa", runTaa);
      prof.run("brillo", runBloom);
      prof.run("final", runFinal);
    } else {
      runTaa();
      runBloom();
      runFinal();
    }
    this.keep = 1;
    this.flip = 1 - this.flip;
  }

  dispose(): void {
    for (const t of [this.hdr, this.heat, this.halfZ, this.ao, this.aoSoft, ...this.history, this.lum, ...this.expo, ...this.down, ...this.up, this.streak]) t.dispose();
    for (const p of [this.halfZPass, this.aoPass, this.aoBlur, this.composePass, this.taa, this.lumPass, this.adapt, this.downPass, this.upPass, this.streakPass, this.finalPass]) p.dispose();
  }
}

function plain(fragment: string, extra: Uniforms = {}): Pass {
  return new Pass(fragment, { uTex: { value: null }, uPx: { value: new THREE.Vector2() }, ...extra });
}
