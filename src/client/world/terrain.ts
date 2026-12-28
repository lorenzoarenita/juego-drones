import * as THREE from "three";
import { PALETTES } from "../../shared/theme.ts";
import type { Geology, GeneratedWorld, IslandData } from "../../shared/types.ts";
import { LAYER, tintOf } from "../engine/globals.ts";
import type { QualityDef } from "../engine/quality.ts";
import { disposeMaterial, litMaterial } from "../engine/surface.ts";
import { layerOf, tileOf, type MaterialName } from "../engine/textureForge.ts";
import { CHUNK_SIDE, type ChunkData } from "./genWorker.ts";
import type { ChunkSource } from "./loader.ts";

const VERTEX = /* glsl */ `
invariant gl_Position;
in vec2 aMorph; uniform vec3 uCam; uniform float uDetail; out vec3 vWp,vN;
void main(){
  vec3 p=position; vec3 w=(modelMatrix*vec4(p,1.)).xyz; float d=distance(w,uCam),k=smoothstep(.72,.96,d/(2.*aMorph.y*uDetail)); p.y+=aMorph.x*k;
  // De lejos, el fondo se aparta de la superficie para que no parpadeen al coincidir.
  if(p.y<-.4) p.y-=smoothstep(2500.,9000.,d)*14.;
  vWp=vec3(w.x,p.y,w.z); vN=normal; gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
}`;

const CUT = /* glsl */ `
uniform vec4 uTunA[2],uTunB[2]; uniform int uTunN;
void cut(vec3 p){
  for(int i=0;i<uTunN;i++){ vec3 a=uTunA[i].xyz,b=uTunB[i].xyz,d=b-a; float t=clamp(dot(p-a,d)/dot(d,d),0.,1.); if(distance(p,a+d*t)<uTunA[i].w*.99) discard; }
}`;

const L = (name: MaterialName): string => layerOf(name).toFixed(1);
const S = (name: MaterialName): string => (1 / tileOf(name)).toFixed(5);

const FRAGMENT = CUT + /* glsl */ `
in vec3 vWp,vN; out vec4 o; uniform sampler2D uMaskA,uMaskB; uniform vec4 uIsle,uRockK; uniform vec3 uRockTint,uSoilTint,uLeafTint,uLeafColor; uniform float uStrata,uTreeEnd;
vec2 spin(vec2 p,float a){ float c=cos(a),s=sin(a); return vec2(c*p.x-s*p.y,s*p.x+c*p.y); }
Tex groundG(float layer,float sc,vec2 p,vec2 px,vec2 py,float far){
  Tex a=texLayerG(p*sc,px*sc,py*sc,layer),b=texLayerG(spin(p,1.1)*sc*.137+.37,spin(px,1.1)*sc*.137,spin(py,1.1)*sc*.137,layer); float k=mix(.34,.86,far); Tex t=mixTex(a,b,k); t.n=a.n*(1.-far*.8)+b.n*(.5+.5*far);
  // La escala grande modula a la pequeña: ninguna baldosa se ve igual que su vecina.
  t.c=mix(t.c,t.c*(b.c/max(lumi(b.c),.02))*.5+t.c*.5,.5)*(.72+.56*b.h); return t;
}
void main(){
  cut(vWp); vec3 ng=normalize(vN); vec2 u=(vWp.xz-uIsle.xy)/uIsle.z*.5+.5; u=(u*(uIsle.w-1.)+.5)/uIsle.w; vec4 A=texture(uMaskA,u),B=texture(uMaskB,u);
  vec3 wx=dFdx(vWp),wy=dFdy(vWp);
  float dist=distance(vWp,uCam),far=smoothstep(25.,420.,dist),vfar=smoothstep(300.,2600.,dist),y=vWp.y; vec4 big=n3(vWp/vec3(410.,300.,410.)),mid=n3(vWp/vec3(67.,50.,67.)),tiny=n3(vWp/9.);
  float slope=1.-ng.y,wob=(mid.r-.5)*.16+(tiny.g-.5)*.09;
  float base=slope+wob-B.a*.12-A.a*.08;
  float keep=(1.-B.b*.85)*(1.-.8*smoothstep(.4,.9,A.b));
  bool needRock=base+.12>.2;
  bool needSoil=!(base-.12>=.36&&keep>=1.);
  // Roca: tres escalas, de la montaña al grano.
  Tex rc=Tex(vec3(0.),0.,vec2(0.),.8,0.); vec3 nC=ng;
  if(needRock||vfar>0.) rc=triplanarG(vWp*uRockK.y*.0125+.6,wx*uRockK.y*.0125,wy*uRockK.y*.0125,ng,uRockK.x,1.1,nC);
  Tex rock=Tex(vec3(0.),0.,vec2(0.),.8,0.); vec3 rn=ng;
  if(needRock){
    vec3 nA,nB;
    Tex ra=triplanarG(vWp*uRockK.y,wx*uRockK.y,wy*uRockK.y,ng,uRockK.x,1.1-.7*far,nA);
    Tex rb=triplanarG(vWp.zyx*uRockK.y*.118+.2,wx.zyx*uRockK.y*.118,wy.zyx*uRockK.y*.118,ng.zyx,uRockK.x,1.25,nB);
    nB=nB.zyx;
    rock=mixTex(mixTex(ra,rb,mix(.4,.72,far)),rc,vfar*.5); rock.c=mix(rock.c,sqrt(ra.c*rb.c+1e-5),.35*(1.-vfar)); rock.c*=uRockTint*(.6+.75*rc.h)*(.82+.4*big.r);
    rn=normalize((nA-ng)*(1.-.75*far)+(nB-ng)*mix(.75,1.,far)+(nC-ng)*(.3+.6*vfar)+ng);
    float bed=y*.045+big.g*2.2+mid.r*.35,st=n3(vec3(.31,bed*.21,.77)).g*.6+n3(vec3(.13,bed*.83,.2)).r*.4; rock.c*=mix(vec3(1.),mix(vec3(.55,.42,.36),vec3(1.35,1.12,.92),smoothstep(.25,.7,st)),uStrata); rn=normalize(rn+vec3(0.,(st-.5)*uStrata*.5,0.)*slope);
    // Chorreras oscuras por donde baja el agua, musgo donde no da el sol.
    float run=n3(vec3(vWp.x/13.,y/190.,vWp.z/13.)).g; rock.c*=1.-.45*smoothstep(.45,.8,run)*smoothstep(.3,.7,slope)*(.35+B.g); rock.r-=.18*smoothstep(.5,.8,run)*B.g;
    float moss=smoothstep(.45,.8,B.g+(-ng.z)*.28+mid.g*.3-.25)*smoothstep(1.4,.3,slope*1.6)*smoothstep(.1,.5,ra.h+.2)*smoothstep(1.,5.,y); rock.c=mix(rock.c,uLeafColor*(.35+.8*tiny.g),moss*.75); rock.r=mix(rock.r,.95,moss);
  }
  // Suelo: se eligen los dos materiales con más peso y se encajan por su relieve.
  Tex g=Tex(vec3(0.),0.,vec2(0.),.8,0.); vec3 gn1=ng;
  if(needSoil){
    float w[7]; float lay[7]; float scl[7];
    float sand=clamp(A.a*1.25+smoothstep(2.4,-1.5,y)*.8,0.,1.),grass=B.r*(1.-sand);
    w[0]=.34+.2*big.g; lay[0]=${L("tierra")}; scl[0]=${S("tierra")};
    w[1]=grass*1.5+wob; lay[1]=${L("hierba")}; scl[1]=${S("hierba")};
    w[2]=sand*1.6; lay[2]=${L("arena")}; scl[2]=${S("arena")};
    w[3]=smoothstep(.45,.8,A.r)*1.1+smoothstep(.12,.3,slope)*.55+smoothstep(.3,1.,A.g)*.35-grass*.5; lay[3]=${L("grava")}; scl[3]=${S("grava")};
    w[4]=B.a*2.4+(mid.r-.5)*B.a; lay[4]=${L("nieve")}; scl[4]=${S("nieve")};
    w[5]=A.b*2.6+(tiny.g-.5)*A.b*.6; lay[5]=${L("lava")}; scl[5]=${S("lava")};
    w[6]=smoothstep(.55,.95,grass)*smoothstep(.4,.7,mid.g)*1.5; lay[6]=${L("hojas")}; scl[6]=${S("hojas")};
    int i1=0,i2=1; float w1=-1.,w2=-1.; for(int i=0;i<7;i++){ if(w[i]>w1){ w2=w1; i2=i1; w1=w[i]; i1=i; } else if(w[i]>w2){ w2=w[i]; i2=i; } }
    Tex g1=groundG(lay[i1],scl[i1],vWp.xz,wx.xz,wy.xz,far);
    if(w1-w2<.67){ Tex g2=groundG(lay[i2],scl[i2],vWp.xz,wx.xz,wy.xz,far); float d=(w1+g1.h*.55)-(w2+g2.h*.55); g=mixTex(g2,g1,smoothstep(-.12,.12,d)); }
    else g=g1;
    if(i1==0||i1==3) g.c*=uSoilTint; if(i1==1||i1==6) g.c*=uLeafTint*(.65+.7*big.r)*mix(vec3(1.),vec3(1.25,1.02,.6),smoothstep(.55,.25,B.g)*.7);
    gn1=normalize(vec3(ng.x+g.n.x*(1.-.5*vfar),ng.y,ng.z+g.n.y*(1.-.5*vfar)));
  }
  float bare=smoothstep(.2,.36,base+(rock.h-g.h)*.12)*keep;
  Tex t=mixTex(g,rock,bare); vec3 n=normalize(mix(gn1,rn,bare));
  // Explanadas de las instalaciones: tierra apisonada y manchas de aceite.
  if(B.b>.02){ Tex pad=groundG(${L("asfalto")},${S("asfalto")},vWp.xz,wx.xz,wy.xz,far); float k=smoothstep(.45,.8,B.b+(tiny.r-.5)*.35+(g.h-.5)*.2)*(1.-B.a*.6); pad.c=mix(pad.c,uSoilTint*.13,smoothstep(.35,.7,mid.r)*.55); t=mixTex(t,pad,k); n=normalize(mix(n,vec3(ng.x+pad.n.x,ng.y,ng.z+pad.n.y),k)); }
  // Bosque lejano: donde ya no hay árboles dibujados, su copa sigue dando volumen y sombra.
  float crown=smoothstep(.3,.65,B.r)*smoothstep(uTreeEnd*.72,uTreeEnd,dist); if(crown>.01){ vec4 a=n3(vWp/vec3(46.,60.,46.)),b=n3(vWp/vec3(46.,60.,46.)+vec3(.03,0.,0.)),c=n3(vWp/vec3(46.,60.,46.)+vec3(0.,0.,.03)); t.c=mix(t.c,uLeafColor*(.18+1.05*a.g*a.g)*(.75+.5*big.r),crown); t.r=mix(t.r,.9,crown); t.h=mix(t.h,a.g,crown); n=normalize(n-vec3(b.g-a.g,0.,c.g-a.g)*5.*crown); }
  float shore=smoothstep(2.6+mid.r*1.6,.5,y),damp=clamp(shore+smoothstep(.62,.9,A.r)*.55+uWet*.8,0.,1.); t.c*=mix(1.,.48,damp*(1.-.5*t.m)); t.r=mix(t.r,.16+.3*t.r,damp*smoothstep(.75,.25,t.h+(1.-ng.y)*.3+.2*(1.-shore)));
  vec3 glow=vec3(0.);
  if(y<0.){ vec2 q=vWp.xz/3.1; float a=n3(vec3(q,uTime*.09)).g,b=n3(vec3(q*1.37+.4,.5-uTime*.07)).g; float ca=pow(1.-abs(a-b),14.)*exp(y*.22); glow=t.c*uKeyColor*ca*.5*max(uKeyDir.y,.05)*smoothstep(0.,-.6,y); t.r=.9; }
  Surf s=Surf(vWp,n,ng,normalize(uCam-vWp),clamp(t.c,0.,.95),clamp(t.r,.06,1.),0.,cavity(t.h)*mix(1.,.72+.28*rc.h,vfar),glow,0.); o=vec4(shade(s),1.);
}`;

const ROCK: Record<Geology, { capa: MaterialName; estratos: number }> = {
  volcan: { capa: "basalto", estratos: 0.2 }, caldera: { capa: "basalto", estratos: 0.55 }, cordillera: { capa: "roca", estratos: 0.3 }, meseta: { capa: "roca", estratos: 1 },
  karst: { capa: "caliza", estratos: 0.25 }, atolon: { capa: "caliza", estratos: 0.1 }, dunas: { capa: "roca", estratos: 0.8 }, fiordo: { capa: "roca", estratos: 0.35 },
};

export const rockLayerOf = (g: Geology): MaterialName => ROCK[g].capa;

function maskTexture(data: Uint8Array, res: number, anisotropy: number): THREE.DataTexture {
  const t = new THREE.DataTexture(data, res, res, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = anisotropy;
  t.needsUpdate = true;
  return t;
}

const enum State { Empty, Loading, Ready }

interface Node {
  isle: number;
  x: number;
  z: number;
  size: number;
  level: number;
  kids: Node[] | null;
  mesh: THREE.Mesh | null;
  state: State;
  minY: number;
  maxY: number;
  used: number;
}

const IN_FLIGHT = 5;
const FORGET_AFTER = 12;

/** Terreno que se subdivide cerca de la cámara. Cada trozo se fabrica en otro hilo. */
export class TerrainView {
  readonly group = new THREE.Group();
  private readonly roots: Node[];
  private readonly materials: THREE.ShaderMaterial[];
  private readonly prepass: THREE.ShaderMaterial[];
  private readonly index: THREE.BufferAttribute;
  private wanted: { node: Node; d: number }[] = [];
  private clock = 0;
  private lastPrune = 0;
  private closed = false;
  /** Verdadero cuando todo lo visible está en su nivel de detalle. */
  settled = false;

  constructor(world: GeneratedWorld, private readonly chunks: ChunkSource, private readonly q: QualityDef) {
    const side = CHUNK_SIDE;
    const idx = new Uint16Array((side - 1) * (side - 1) * 6);
    let k = 0;
    for (let j = 0; j < side - 1; j++) {
      for (let i = 0; i < side - 1; i++) {
        const a = j * side + i;
        // La diagonal alterna para no dejar surcos en una dirección.
        const quad = (i + j) & 1 ? [a, a + side, a + side + 1, a, a + side + 1, a + 1] : [a, a + side, a + 1, a + 1, a + side, a + side + 1];
        for (const v of quad) idx[k++] = v;
      }
    }
    this.index = new THREE.BufferAttribute(idx, 1);
    this.materials = world.islands.map((d) => this.buildMaterial(world, d));
    this.prepass = world.islands.map((d, i) => this.prepassOf(world, d, this.materials[i]));
    this.roots = world.islands.map((d, i) => this.node(i, d.cx, d.cz, d.half * 2, 0, -90, d.maxHeight));
  }

  private node(isle: number, x: number, z: number, size: number, level: number, minY: number, maxY: number): Node {
    return { isle, x, z, size, level, kids: null, mesh: null, state: State.Empty, minY, maxY, used: this.clock };
  }

  private prepassOf(world: GeneratedWorld, d: IslandData, m: THREE.ShaderMaterial): THREE.ShaderMaterial {
    const hasTunnels = world.tunnels.some((t) => Math.abs(t.ax - d.cx) < d.half && Math.abs(t.az - d.cz) < d.half);
    return new THREE.ShaderMaterial({
      vertexShader: VERTEX, uniforms: m.uniforms, glslVersion: THREE.GLSL3,
      fragmentShader: hasTunnels
        ? CUT + "in vec3 vWp,vN; out vec4 o; void main(){ cut(vWp); o=vec4(0.); }"
        : "in vec3 vWp,vN; out vec4 o; void main(){ o=vec4(0.); }",
      colorWrite: false, side: THREE.FrontSide,
    });
  }

  private buildMaterial(world: GeneratedWorld, d: IslandData): THREE.ShaderMaterial {
    const pal = PALETTES[world.spec.paleta];
    const rock = ROCK[d.spec.geologia];
    const mine = world.tunnels.filter((t) => Math.abs(t.ax - d.cx) < d.half && Math.abs(t.az - d.cz) < d.half).slice(0, 2);
    const ends = (f: (t: (typeof mine)[number]) => THREE.Vector4): THREE.Vector4[] => [0, 1].map((i) => (mine[i] ? f(mine[i]) : new THREE.Vector4()));
    const pale = rock.capa === "caliza" ? 0.25 : 0.7;
    return litMaterial({
      vertex: VERTEX, fragment: FRAGMENT, shadowFragment: CUT + "in vec3 vWp,vN; out vec4 o; void main(){ cut(vWp); o=vec4(1.); }",
      uniforms: {
        uMaskA: { value: maskTexture(d.maskA, d.res, this.q.anisotropia) }, uMaskB: { value: maskTexture(d.maskB, d.res, this.q.anisotropia) },
        uIsle: { value: new THREE.Vector4(d.cx, d.cz, d.half, d.res) }, uRockK: { value: new THREE.Vector4(layerOf(rock.capa), 1 / tileOf(rock.capa), 0, 0) },
        uRockTint: { value: tintOf(pal.rock, pale) }, uSoilTint: { value: tintOf(pal.soil, 0.6) }, uLeafTint: { value: tintOf(pal.foliage, 0.55) },
        uLeafColor: { value: new THREE.Color(pal.foliage).multiplyScalar(0.62) }, uStrata: { value: rock.estratos }, uDetail: { value: this.q.terreno }, uTreeEnd: { value: this.q.arbolesDistancia },
        uTunA: { value: ends((t) => new THREE.Vector4(t.ax, t.y, t.az, t.r)) }, uTunB: { value: ends((t) => new THREE.Vector4(t.bx, t.y, t.bz, t.r)) }, uTunN: { value: mine.length },
      },
    });
  }

  update(dt: number, cam: THREE.Vector3): void {
    this.clock += dt;
    this.wanted = [];
    for (const c of this.group.children) c.visible = false;
    for (const root of this.roots) this.visit(root, cam);
    this.settled = this.wanted.length === 0 && this.chunks.busy === 0;
    this.wanted.sort((a, b) => a.d - b.d);
    for (const { node } of this.wanted) {
      if (this.chunks.busy >= IN_FLIGHT) break;
      node.state = State.Loading;
      this.chunks.request(node.isle, node.x, node.z, node.size, (data) => this.receive(node, data));
    }
    if (this.clock - this.lastPrune > 3) {
      this.lastPrune = this.clock;
      this.roots.forEach((r) => this.prune(r));
    }
  }

  private distance(n: Node, cam: THREE.Vector3): number {
    const dx = Math.max(0, Math.abs(cam.x - n.x) - n.size / 2);
    const dz = Math.max(0, Math.abs(cam.z - n.z) - n.size / 2);
    const dy = Math.max(0, cam.y - n.maxY, n.minY - cam.y);
    return Math.hypot(dx, dy, dz);
  }

  private visit(n: Node, cam: THREE.Vector3): void {
    n.used = this.clock;
    const d = this.distance(n, cam);
    if (n.state !== State.Ready) {
      if (n.state === State.Empty) this.wanted.push({ node: n, d });
      return;
    }
    const finest = n.size < 110;
    if (!finest && d < n.size * this.q.terreno) {
      const q = n.size / 4;
      n.kids ??= [[-q, -q], [q, -q], [-q, q], [q, q]].map(([x, z]) => this.node(n.isle, n.x + x, n.z + z, n.size / 2, n.level + 1, n.minY, n.maxY));
      let ready = true;
      for (const k of n.kids) {
        k.used = this.clock;
        if (k.state === State.Ready) continue;
        ready = false;
        if (k.state === State.Empty) this.wanted.push({ node: k, d: this.distance(k, cam) });
      }
      if (ready) {
        for (const k of n.kids) this.visit(k, cam);
        return;
      }
    }
    if (n.mesh) n.mesh.visible = true;
  }

  private receive(n: Node, data: ChunkData): void {
    if (this.closed) return;
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(data.position, 3));
    g.setAttribute("normal", new THREE.BufferAttribute(data.normal, 3));
    g.setAttribute("aMorph", new THREE.BufferAttribute(data.morph, 2));
    g.setIndex(this.index);
    const mid = (data.minY + data.maxY) / 2;
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, mid, 0), Math.hypot(n.size * 0.71, (data.maxY - data.minY) / 2 + 16));
    const mesh = new THREE.Mesh(g, this.materials[n.isle]);
    mesh.position.set(n.x, 0, n.z);
    mesh.visible = false;
    mesh.renderOrder = 1;
    mesh.layers.enable(LAYER.shadow);
    const pre = new THREE.Mesh(g, this.prepass[n.isle]);
    pre.renderOrder = -1;
    pre.layers.set(LAYER.world);
    mesh.add(pre);
    mesh.updateMatrix();
    mesh.matrixAutoUpdate = false;
    mesh.matrixWorldNeedsUpdate = true;
    this.group.add(mesh);
    n.mesh = mesh;
    n.minY = data.minY;
    n.maxY = data.maxY;
    n.state = State.Ready;
  }

  private prune(n: Node): void {
    if (!n.kids) return;
    if (n.kids.some((k) => k.state === State.Loading || this.clock - k.used < FORGET_AFTER)) {
      n.kids.forEach((k) => this.prune(k));
      return;
    }
    n.kids.forEach((k) => this.drop(k));
    n.kids = null;
  }

  private drop(n: Node): void {
    n.kids?.forEach((k) => this.drop(k));
    if (!n.mesh) return;
    this.group.remove(n.mesh);
    // El índice es común a todos los trozos: se separa antes de liberar.
    n.mesh.geometry.setIndex(null);
    n.mesh.geometry.dispose();
    n.mesh = null;
  }

  dispose(): void {
    this.closed = true;
    this.roots.forEach((r) => this.drop(r));
    for (const m of this.prepass) m.dispose();
    for (const m of this.materials) {
      (m.uniforms.uMaskA.value as THREE.Texture).dispose();
      (m.uniforms.uMaskB.value as THREE.Texture).dispose();
      disposeMaterial(m);
    }
  }
}
