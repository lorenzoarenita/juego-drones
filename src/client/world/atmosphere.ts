import * as THREE from "three";
import { G } from "../engine/globals.ts";
import { makeTarget, Pass } from "../engine/pass.ts";

const SKY = /* glsl */ `
#define PI 3.14159265
in vec2 vUv; out vec4 o; uniform vec3 uSun,uMoon,uTintHaze; uniform float uMie,uOver;
const float RP=6360.,RA=6440.;
const vec3 BR=vec3(5.802,13.558,33.1)*1e-3,BO=vec3(.65,1.881,.085)*1e-3;
vec2 hit(vec3 p,vec3 d,float r){ float b=dot(p,d),c=dot(p,p)-r*r,k=b*b-c; if(k<0.) return vec2(-1.); k=sqrt(k); return vec2(-b-k,-b+k); }
vec3 dens(float h){ return vec3(exp(-h/8.),exp(-h/1.15),max(0.,1.-abs(h-25.)/15.)); }
vec3 ext(vec3 k){ return BR*k.x+vec3(4.4e-3*uMie)*k.y+BO*k.z; }
vec3 light(vec3 p,vec3 l){
  vec2 g=hit(p,l,RP-.5); if(g.x>0.) return vec3(0.);
  float t=hit(p,l,RA).y,a=0.; vec3 s=vec3(0.);
  for(int i=0;i<10;i++){ float b=t*pow((float(i)+1.)/10.,2.),m=(a+b)*.5; s+=ext(dens(length(p+l*m)-RP))*(b-a); a=b; }
  return exp(-s);
}
float hg(float c,float g){ return (1.-g*g)/(4.*PI*pow(1.+g*g-2.*g*c,1.5)); }
void main(){
  float s=vUv.y*2.-1.,la=sign(s)*s*s*PI*.5,lo=(vUv.x-.5)*2.*PI; vec3 d=vec3(cos(la)*cos(lo),sin(la),cos(la)*sin(lo)),p=vec3(0.,RP+.25,0.);
  float t=hit(p,d,RA).y; vec2 g=hit(p,d,RP); bool sea=g.x>0.; if(sea) t=g.x;
  float cs=dot(d,uSun),cm=dot(d,uMoon); vec2 pr=3./(16.*PI)*(1.+vec2(cs*cs,cm*cm)),pm=vec2(mix(hg(cs,.8),hg(cs,.3),.25),hg(cm,.75));
  vec3 T=vec3(1.),L=vec3(0.); float a=0.;
  for(int i=0;i<36;i++){
    float b=t*pow((float(i)+1.)/36.,2.),dt=b-a; vec3 q=p+d*(a+b)*.5; float h=max(length(q)-RP,0.); vec3 k=dens(h),e=ext(k);
    vec3 r=BR*k.x,m=4e-3*uMie*k.y*uTintHaze; vec3 ls=light(q,uSun)*22.,lm=light(q,uMoon)*vec3(.10,.13,.2);
    // Rebotes múltiples: luz sin dirección que rellena la penumbra.
    vec3 S=ls*(r*pr.x+m*pm.x+(r+m)*.045)+lm*(r*pr.y+m*pm.y+(r+m)*.04)+(r+m)*vec3(.0016,.0022,.0042);
    vec3 st=exp(-e*dt); L+=T*S*(1.-st)/max(e,1e-6); T*=st; a=b;
  }
  if(sea) L+=T*vec3(.012,.026,.034)*(light(p,uSun)*22.*max(uSun.y,0.)/PI+vec3(.002)+L*.6);
  float gray=dot(L,vec3(.25,.5,.25)); L=mix(L,vec3(gray)*vec3(.92,.98,1.06)*mix(.75,1.,abs(la)),uOver*.72);
  o=vec4(L,1.);
}`;

const IRRADIANCE = /* glsl */ `
#define PI 3.14159265
in vec2 vUv; out vec4 o; uniform sampler2D uTex;
vec2 suv(vec3 d){ float s=asin(clamp(d.y,-1.,1.))/(PI*.5); return vec2(atan(d.z,d.x)/(2.*PI)+.5,.5+.5*sign(s)*sqrt(abs(s))); }
void main(){
  float s=vUv.y*2.-1.,la=sign(s)*s*s*PI*.5,lo=(vUv.x-.5)*2.*PI; vec3 n=vec3(cos(la)*cos(lo),sin(la),cos(la)*sin(lo));
  vec3 t=normalize(abs(n.y)<.9?cross(n,vec3(0.,1.,0.)):cross(n,vec3(1.,0.,0.))),b=cross(n,t),c=vec3(0.);
  for(int i=0;i<128;i++){ float r=sqrt((float(i)+.5)/128.),a=float(i)*2.399963; vec3 d=t*cos(a)*r+b*sin(a)*r+n*sqrt(max(0.,1.-r*r)); c+=min(textureLod(uTex,suv(d),3.).rgb,vec3(30.)); }
  o=vec4(c/128.,1.);
}`;

const BR = [5.802e-3, 13.558e-3, 33.1e-3];
const BO = [0.65e-3, 1.881e-3, 0.085e-3];

/** Luz del sol que llega al suelo: la misma física que pinta el cielo. */
function sunThroughAir(y: number, mie: number): [number, number, number] {
  const R = 6360;
  const b = (R + 0.1) * y;
  const reach = -b + Math.sqrt(b * b + 6440 * 6440 - (R + 0.1) ** 2);
  const out = [0, 0, 0];
  let a = 0;
  for (let i = 0; i < 40; i++) {
    const e = reach * ((i + 1) / 40) ** 2;
    const m = (a + e) / 2;
    const h = Math.max(0, Math.sqrt((R + 0.1) ** 2 + m * m + 2 * m * b) - R);
    for (let c = 0; c < 3; c++) {
      out[c] += (BR[c] * Math.exp(-h / 8) + 4.4e-3 * mie * Math.exp(-h / 1.15) + BO[c] * Math.max(0, 1 - Math.abs(h - 25) / 15)) * (e - a);
    }
    a = e;
  }
  return out.map((v) => Math.exp(-v)) as [number, number, number];
}

/** Cielo por dispersión, con sol y luna que recorren el día. */
export class Atmosphere {
  hour = 18;
  private mie = 1;
  private overcast = 0;
  private skies: THREE.WebGLRenderTarget[] | null = null;
  private front = 0;
  private row = -1;
  private readonly slices = 8;
  private readonly jobSun = new THREE.Vector3();
  private readonly jobMoon = new THREE.Vector3();
  private jobHour = -999;
  private readonly soft = makeTarget(64, 32, { wrapX: true });
  private readonly pass = new Pass(SKY, { uSun: { value: this.jobSun }, uMoon: { value: this.jobMoon }, uTintHaze: { value: new THREE.Color(1, 1, 1) }, uMie: { value: 1 }, uOver: { value: 0 } });
  private readonly softPass = new Pass(IRRADIANCE, { uTex: { value: null } });
  private drawn = "";

  constructor() {
    G.uIrradiance.value = this.soft.texture;
    this.place();
  }

  setSize(size: number): void {
    if (this.skies && this.skies[0].width === size) return;
    this.skies?.forEach((t) => t.dispose());
    this.skies = [makeTarget(size, size / 2, { mip: true, wrapX: true }), makeTarget(size, size / 2, { mip: true, wrapX: true })];
    this.front = 0;
    this.row = -1;
    G.uSkyEnv.value = this.skies[0].texture;
    this.drawn = "";
  }

  setHour(hour: number): void {
    this.hour = ((hour % 24) + 24) % 24;
    this.place();
  }

  /** `dust` y `overcast`, de 0 a 1. */
  setAir(dust: number, overcast: number, haze: THREE.Color): void {
    this.mie = 0.8 + dust * 5;
    this.overcast = overcast;
    const l = Math.max(haze.r, haze.g, haze.b, 0.01);
    (this.pass.u.uTintHaze.value as THREE.Color).setRGB(0.55 + (0.45 * haze.r) / l, 0.55 + (0.45 * haze.g) / l, 0.55 + (0.45 * haze.b) / l);
    this.place();
  }

  private place(): void {
    // Sale por el este a las 6 y se pone por el oeste a las 20: tardes largas y luz baja.
    const day = this.hour >= 6 && this.hour <= 20;
    const t = day ? (this.hour - 6) / 14 : 1 + (((this.hour - 20 + 24) % 24) / 10);
    const angle = t * Math.PI;
    const set = (v: THREE.Vector3, a: number, tilt: number): void => {
      v.set(Math.cos(a), Math.sin(a) * Math.cos(tilt), Math.sin(a) * Math.sin(tilt)).normalize();
    };
    set(G.uSunDir.value, angle, 0.62);
    set(G.uMoonDir.value, angle + Math.PI * 0.86, 0.45);
    const y = G.uSunDir.value.y;
    const up = THREE.MathUtils.smoothstep(y, -0.035, 0.025);
    const [r, g, b] = sunThroughAir(Math.max(y, 0.002), this.mie);
    const dim = 1 - this.overcast * 0.55;
    G.uSunColor.value.setRGB(r * 22 * up, g * 22 * up, b * 22 * up);
    const moonUp = THREE.MathUtils.smoothstep(-y, 0.05, 0.16) * THREE.MathUtils.smoothstep(G.uMoonDir.value.y, 0, 0.12);
    if (y > -0.045) {
      G.uKeyDir.value.copy(G.uSunDir.value);
      // Con el sol rasante, las sombras no se alargan hasta el infinito.
      if (G.uKeyDir.value.y < 0.03) G.uKeyDir.value.setY(0.03).normalize();
      G.uKeyColor.value.copy(G.uSunColor.value).multiplyScalar(dim);
    } else {
      G.uKeyDir.value.copy(G.uMoonDir.value);
      if (G.uKeyDir.value.y < 0.05) G.uKeyDir.value.setY(0.05).normalize();
      G.uKeyColor.value.setRGB(0.1, 0.135, 0.21).multiplyScalar(moonUp * dim);
    }
  }

  /** Repinta el cielo por franjas cuando algo ha cambiado lo bastante para notarse. */
  update(renderer: THREE.WebGLRenderer): void {
    if (!this.skies) return;
    const key = `${this.hour.toFixed(2)}|${this.mie.toFixed(2)}|${this.overcast.toFixed(2)}`;
    const jump = this.drawn === "" || Math.abs(this.hour - this.jobHour) > 0.05;
    if (this.row < 0) {
      if (key === this.drawn) return;
      this.drawn = key;
      this.jobHour = this.hour;
      this.jobSun.copy(G.uSunDir.value);
      this.jobMoon.copy(G.uMoonDir.value);
      this.pass.u.uMie.value = this.mie;
      this.pass.u.uOver.value = this.overcast;
      this.row = 0;
    } else if (jump) {
      this.drawn = key;
      this.jobHour = this.hour;
      this.jobSun.copy(G.uSunDir.value);
      this.jobMoon.copy(G.uMoonDir.value);
      this.pass.u.uMie.value = this.mie;
      this.pass.u.uOver.value = this.overcast;
      this.row = 0;
    }
    const all = jump;
    const back = this.skies[1 - this.front];
    const h = Math.ceil(back.height / this.slices);
    const last = all || this.row + 1 >= this.slices;
    back.scissorTest = !all;
    back.scissor.set(0, this.row * h, back.width, Math.min(h, back.height - this.row * h));
    back.texture.generateMipmaps = last;
    this.pass.render(renderer, back);
    this.row = all ? this.slices : this.row + 1;
    if (!last) return;
    this.row = -1;
    back.scissorTest = false;
    this.front = 1 - this.front;
    G.uSkyEnv.value = back.texture;
    this.softPass.u.uTex.value = back.texture;
    this.softPass.render(renderer, this.soft);
  }
}
