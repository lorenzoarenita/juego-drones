import * as THREE from "three";
import { G } from "../engine/globals.ts";
import { ATMOSPHERE_GLSL, DEPTH_GLSL, NOISE_GLSL, PBR_GLSL } from "../engine/glsl.ts";
import { makeTarget, Pass } from "../engine/pass.ts";
import type { QualityDef } from "../engine/quality.ts";

const NOISE_SIZE = 96;

const BAKE = NOISE_GLSL + /* glsl */ `
in vec2 vUv; out vec4 o; uniform float uZ;
float wf(vec3 p,int per,int s){ return 1.-(W3(p*float(per),per,s)*.62+W3(p*float(per*2),per*2,s+1)*.26+W3(p*float(per*4),per*4,s+2)*.12); }
void main(){
  vec3 p=vec3(vUv,uZ); float pf=0.,a=1.,n=0.; int per=4; for(int i=0;i<5;i++){ pf+=a*gn3(p*float(per),per,3+i); n+=a; a*=.5; per*=2; } pf=clamp(pf/n*1.15+.5,0.,1.);
  float w1=wf(p,4,11),w2=wf(p,8,21),w3=wf(p,14,31);
  o=vec4(clamp((pf-(w1-1.)*.9)/(1.-(w1-1.)*.9)*1.25-.42,0.,1.),clamp(w1*1.5-.35,0.,1.),clamp(w3*1.4-.25,0.,1.),pf*.8+w2*.2);
}`;

const MARCH = PBR_GLSL + ATMOSPHERE_GLSL + DEPTH_GLSL + /* glsl */ `
in vec2 vUv; layout(location=0) out vec4 o0; layout(location=1) out vec4 o1;
uniform int uSteps,uLightSteps,uFogSteps;
float hg(float c,float g){ return (1.-g*g)/(4.*PI*pow(1.+g*g-2.*g*c,1.5)); }
float density(vec3 p,bool fine){
  float h=(p.y-uCloud.x)/(uCloud.y-uCloud.x); if(h<0.||h>1.) return 0.;
  float cov=cloudCover(p.xz);
  // Las cumbres altas atrapan nubes a su alrededor.
  float peak=groundAt(p.xz); cov=clamp(cov+smoothstep(uCloud.x-500.,uCloud.x+100.,peak)*.3*uCloud.z,0.,1.);
  if(cov<.02) return 0.;
  vec3 q=p-vec3(uCloudOffset.x,0.,uCloudOffset.y); q.xz-=uWind.xy*h*260.;
  float prof=smoothstep(0.,.14,h)*smoothstep(1.,mix(.2,.55,cov),h);
  vec4 n=n3(q/vec3(2100.,1500.,2100.)); float base=(n.r*.62+n.g*.38)*prof;
  float d=clamp((base-(1.-cov)*.62)/(.25+.4*cov),0.,1.);
  if(fine&&d>0.&&d<.9){ vec4 e=n3(q/310.+vec3(0.,-uTime*.004,0.)),f=n3(q/97.); float er=e.g*.55+f.b*.45; er=mix(er,1.-er,clamp(h*3.,0.,1.)); d=clamp((d-er*.38)/(1.-er*.38),0.,1.); }
  return d*uCloud.w;
}
float sunDepth(vec3 p){
  float s=0.,step0=(uCloud.y-uCloud.x)*.055,t=0.;
  for(int i=0;i<uLightSteps;i++){ t+=step0; s+=density(p+uKeyDir*t,false)*step0; step0*=1.75; t+=step0*.4; }
  return s*.03;
}
float fogAt(vec3 p){
  vec2 u=worldUv(p.xz); float g=textureLod(uWorldHeight,u,0.).r,around=textureLod(uWorldHeight,u,4.5).r;
  float n=n3(vec3(p.x-uWind.x*uTime*3.,p.y*2.,p.z-uWind.y*uTime*3.)/620.).r;
  float f=uFog.x*exp(-max(p.y,0.)/uFog.y)*(.35+1.3*n);
  // Los barrancos guardan niebla: están más bajos que su entorno.
  f+=uFog.z*.006*smoothstep(3.,45.,around-g)*exp(-max(p.y-max(g,0.),0.)/26.)*smoothstep(.2,.7,n);
  return f+uFog.w*1.1e-4*exp(-max(p.y,0.)/300.)*n;
}
void main(){
  vec3 ray=viewRay(vUv); float len=length(ray); vec3 dir=uCamRot*(ray/len); float raw=textureLod(uDepth,vUv,0.).r,dist=raw>=1.?1e6:linZ(raw)*len;
  float jit=ign(gl_FragCoord.xy),c=dot(dir,uKeyDir); vec3 S=vec3(0.); float T=1.,D=0.,W=0.;
  vec3 up=irradiance(vec3(0.,1.,0.)),low=irradiance(normalize(vec3(dir.x,.2,dir.z)));
  // Niebla cercana y rayos de luz recortados por las sombras.
  float ph=mix(hg(c,.72),hg(c,.1),.35),reach=min(dist,5200.),a=0.;
  int fogN=clamp(int(ceil(float(uFogSteps)*pow(reach/5200.,1./1.7))),4,uFogSteps);
  for(int i=0;i<fogN;i++){
    float b=reach*pow((float(i)+1.)/float(fogN),1.7),t=mix(a,b,jit),dt=b-a; a=b; vec3 p=uCam+dir*t; if(p.y<-1.) break;
    float e=fogAt(p); if(e<1e-7) continue;
    vec3 L=uKeyColor*keyShadowFast(p)*cloudShadow(p)*ph*1.6+low*.8;
    for(int k=0;k<uLightCount;k++){ vec3 q=uLightPos[k].xyz-p; float d2=dot(q,q),r=uLightPos[k].w; if(d2<r*r) L+=uLightCol[k]*(1.-d2/(r*r))/(d2+20.)*.08; }
    L+=vec3(.7,.8,1.)*uFlash.w*.3*exp(-distance(p,uFlash.xyz)/1800.);
    float x=exp(-e*dt); S+=T*L*mix(vec3(1.),uHaze*1.2,.35)*(1.-x); T*=x;
  }
  float fogT=T; vec3 fogS=S; S=vec3(0.); T=1.;
  float t0=(uCloud.x-uCam.y)/dir.y,t1=(uCloud.y-uCam.y)/dir.y; bool inside=uCam.y>uCloud.x&&uCam.y<uCloud.y;
  if(abs(dir.y)<1e-4){ t0=inside?0.:1.; t1=inside?38000.:0.; }
  float n0=min(t0,t1),n1=max(t0,t1); n0=inside?0.:max(n0,0.); n1=min(n1,min(dist,38000.));
  if(n1>n0&&uCloud.w>0.){
    float cph=mix(max(hg(c,.78),hg(c,.35)*.9),hg(c,-.3),.3); a=n0; float pw=inside?2.2:1.35;
    int cloudN=clamp(int(ceil((n1-n0)/45.)),24,uSteps);
    for(int i=0;i<cloudN;i++){
      float b=n0+(n1-n0)*pow((float(i)+1.)/float(cloudN),pw),t=mix(a,b,jit),dt=b-a; a=b; vec3 p=uCam+dir*t; float d=density(p,t<16000.); if(d<.002) continue;
      float h=clamp((p.y-uCloud.x)/(uCloud.y-uCloud.x),0.,1.),tau=sunDepth(p),e=d*.03;
      float beer=max(exp(-tau),.32*exp(-tau*.22))*mix(1.,1.-exp(-d*3.5-h*2.),.55);
      vec3 L=uKeyColor*farShadow(p,60.)*beer*cph*PI*1.15+up*mix(.42,1.05,h)*(1.-.35*d);
      for(int k=0;k<uLightCount;k++){ vec3 q=uLightPos[k].xyz-p; float d2=dot(q,q),r=uLightPos[k].w*2.; if(d2<r*r) L+=uLightCol[k]*(1.-d2/(r*r))/(d2+60.)*.35; }
      L+=vec3(.62,.72,1.)*uFlash.w*9.*exp(-distance(p,uFlash.xyz)/520.);
      float x=exp(-e*dt); float w=T*(1.-x); S+=w*L; D+=w*t; W+=w; T*=x; if(T<.008){ T=0.; break; }
    }
    if(W>0.){ D/=W; vec3 air=airT(uCam+dir*D); S=S*air+airColor(dir)*(1.-air)*(1.-T); float fade=smoothstep(38000.,22000.,D); S*=fade; T=mix(1.,T,fade); }
  }
  o0=vec4(fogS+fogT*S,fogT*T); o1=vec4(W>0.05?D:min(dist,30000.),0.,0.,1.);
}`;

const RESOLVE = PBR_GLSL + DEPTH_GLSL + /* glsl */ `
in vec2 vUv; out vec4 o; uniform sampler2D uTex,uDist,uHist; uniform vec2 uPx; uniform float uKeep;
void main(){
  vec4 c=textureLod(uTex,vUv,0.),lo=c,hi=c,m=c;
  for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++){ if(x==0&&y==0) continue; vec4 q=textureLod(uTex,vUv+vec2(x,y)*uPx,0.); lo=min(lo,q); hi=max(hi,q); m+=q; }
  vec4 pad=(hi-lo)*.25; vec3 rel=normalize(uCamRot*viewRay(vUv))*textureLod(uDist,vUv,0.).r+uCamDelta; vec4 p=uPrevVP*vec4(rel,1.); vec2 u=p.xy/p.w*.5+.5;
  if(uKeep<.5||any(lessThan(u,vec2(0.)))||any(greaterThan(u,vec2(1.)))){ o=m/9.; return; }
  o=mix(clamp(textureLod(uHist,u,0.),lo-pad,hi+pad),c,.09);
}`;

let noise: THREE.WebGL3DRenderTarget | null = null;

/** Ruido tridimensional de nubes. También sirve de grano barato para el resto de materiales. */
function bakeNoise(renderer: THREE.WebGLRenderer): void {
  if (noise) return;
  noise = new THREE.WebGL3DRenderTarget(NOISE_SIZE, NOISE_SIZE, NOISE_SIZE, { depthBuffer: false });
  const t = noise.texture;
  t.magFilter = t.minFilter = THREE.LinearFilter;
  t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping;
  const pass = new Pass(BAKE, { uZ: { value: 0 } });
  for (let z = 0; z < NOISE_SIZE; z++) {
    pass.u.uZ.value = (z + 0.5) / NOISE_SIZE;
    pass.render(renderer, noise, z);
  }
  pass.dispose();
  G.uNoise3D.value = t;
}

export class Clouds {
  private readonly raw: THREE.WebGLRenderTarget;
  private readonly history: THREE.WebGLRenderTarget[];
  private readonly march: Pass;
  private readonly resolve = new Pass(RESOLVE, { ...G, uTex: { value: null }, uDist: { value: null }, uHist: { value: null }, uPx: { value: new THREE.Vector2() }, uKeep: { value: 0 } });
  private readonly scale: number;
  private flip = 0;
  private keep = 0;

  constructor(renderer: THREE.WebGLRenderer, w: number, h: number, q: QualityDef) {
    bakeNoise(renderer);
    this.scale = q.nubesEscala;
    const cw = Math.max(1, Math.floor(w * this.scale));
    const ch = Math.max(1, Math.floor(h * this.scale));
    this.raw = makeTarget(cw, ch, { count: 2 });
    this.history = [makeTarget(cw, ch), makeTarget(cw, ch)];
    this.march = new Pass(MARCH, { ...G, uSteps: { value: q.nubesPasos }, uLightSteps: { value: q.nubesLuz }, uFogSteps: { value: q.nieblaPasos } });
  }

  setSize(w: number, h: number): void {
    const cw = Math.max(1, Math.floor(w * this.scale));
    const ch = Math.max(1, Math.floor(h * this.scale));
    this.raw.setSize(cw, ch);
    for (const t of this.history) t.setSize(cw, ch);
    this.keep = 0;
  }

  cut(): void {
    this.keep = 0;
  }

  /** Devuelve luz dispersada y, en alfa, lo que deja pasar. */
  render(renderer: THREE.WebGLRenderer): THREE.Texture {
    this.march.render(renderer, this.raw);
    const u = this.resolve.u;
    u.uTex.value = this.raw.textures[0];
    u.uDist.value = this.raw.textures[1];
    u.uHist.value = this.history[1 - this.flip].texture;
    (u.uPx.value as THREE.Vector2).set(1 / this.raw.width, 1 / this.raw.height);
    u.uKeep.value = this.keep;
    const out = this.history[this.flip];
    this.resolve.render(renderer, out);
    this.keep = 1;
    this.flip = 1 - this.flip;
    return out.texture;
  }

  dispose(): void {
    this.raw.dispose();
    this.history.forEach((t) => t.dispose());
    this.march.dispose();
    this.resolve.dispose();
  }
}
