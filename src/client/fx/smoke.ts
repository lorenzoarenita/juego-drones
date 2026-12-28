import * as THREE from "three";
import type { Vec3 } from "../../shared/vec.ts";
import { G, LAYER } from "../engine/globals.ts";
import { fxMaterial } from "./common.ts";

const NODES = 256;
const DROP = 64;

const VERTEX = /* glsl */ `
in vec4 aNode; in vec3 aDir; in vec3 aInfo; uniform float uSpread;
out float vX,vAge,vWide,vZ,vAlong; out vec3 vWp,vP,vSide;
void main(){
  float age=max(uTime-aNode.w,0.); vec3 p=aNode.xyz;
  // El viento arrastra la estela y los remolinos la retuercen cada vez más.
  p+=windVel()*age*.75*(1.-exp(-age*.8)); vec3 a=textureLod(uNoise3D,aNode.xyz/76.+vec3(0.,uTime*.005,0.),0.).rgb-.5,b=textureLod(uNoise3D,aNode.xyz/19.+.4,0.).rgb-.5;
  p+=a*2.*min(age*1.5,11.)+b*min(age*1.1,4.); p.y+=age*.3;
  float w=aInfo.y*(.4+uSpread*pow(age,.55)); vec3 s=cross(aDir,p-uCam); float l=length(s); s=l>1e-4?s/l:uCamRot[0];
  vX=aInfo.x; vAge=age; vWide=w; vAlong=aInfo.z; vSide=s; vWp=p+s*aInfo.x*w; vP=aNode.xyz+s*aInfo.x*w; gl_Position=projectionMatrix*viewMatrix*vec4(vWp,1.); vZ=gl_Position.w;
}`;

const FRAGMENT = /* glsl */ `
in float vX,vAge,vWide,vZ,vAlong; in vec3 vWp,vP,vSide; out vec4 o; uniform float uLife,uOpacity,uHeat; uniform vec3 uTint;
void main(){
  float x2=vX*vX; if(x2>=1.) discard; float k=vAge/uLife; if(k>=1.) discard; float rim=sqrt(1.-x2);
  vec3 q=vP/(3.2+vWide*2.4)+vec3(0.,-vAge*.03,0.); vec4 a=n3(q),b=n3(q*2.9+.2); float bite=(a.g*.6+b.b*.38)*(.35+.95*sqrt(k));
  float d=clamp(rim*1.3-bite,0.,1.),alpha=smoothstep(0.,.4,d)*uOpacity*pow(1.-k,1.4)*softDepth(vZ,vWide*.7+.1)*smoothstep(vWide*.3,vWide*2.,vZ);
  float hot=uHeat*exp(-vAge*9.); if(alpha+hot<.004) discard;
  vec3 n=normalize(vSide*vX+normalize(uCam-vWp)*rim+(b.rgb-.5)*.8); vec3 c=uTint*(.8+.4*a.r)*smokeLight(vWp,n,clamp(d*1.3,0.,1.));
  vec4 s=fxOut(c,alpha,vWp); s.rgb+=fxGlow(fire(hot)*rim*rim,vWp)*softDepth(vZ,.4); o=s;
}`;

export interface TrailOptions {
  /** Grosor al salir, en metros. */
  ancho: number;
  vida: number;
  color?: THREE.Color;
  opacidad?: number;
  /** Brillo junto a la boca del motor. */
  calor?: number;
  apertura?: number;
}

/** Una estela: se alimenta con la posición de quien la deja y sigue viva cuando este desaparece. */
export class Trail {
  readonly mesh: THREE.Mesh;
  activa = false;
  private count = 0;
  private along = 0;
  private wide = 1;
  private life = 1;
  private endedAt = 0;
  private spacing = 8;
  private readonly node = new THREE.BufferAttribute(new Float32Array(NODES * 8), 4);
  private readonly dir = new THREE.BufferAttribute(new Float32Array(NODES * 6), 3);
  private readonly info = new THREE.BufferAttribute(new Float32Array(NODES * 6), 3);
  private readonly material: THREE.ShaderMaterial;

  constructor(index: THREE.BufferAttribute) {
    const g = new THREE.BufferGeometry();
    for (const [name, a] of [["aNode", this.node], ["aDir", this.dir], ["aInfo", this.info]] as const) {
      a.setUsage(THREE.DynamicDrawUsage);
      g.setAttribute(name, a);
    }
    g.setIndex(index);
    this.material = fxMaterial(VERTEX, FRAGMENT, { uLife: { value: 1 }, uOpacity: { value: 1 }, uHeat: { value: 0 }, uSpread: { value: 1 }, uTint: { value: new THREE.Color() } });
    this.mesh = new THREE.Mesh(g, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.mesh.layers.set(LAYER.fx);
    this.mesh.renderOrder = 8;
  }

  begin(o: TrailOptions): void {
    this.activa = true;
    this.count = 0;
    this.along = 0;
    this.endedAt = Infinity;
    this.wide = o.ancho;
    this.life = o.vida;
    this.spacing = Math.max(1.5, o.ancho * 9);
    const u = this.material.uniforms;
    u.uLife.value = o.vida;
    u.uOpacity.value = o.opacidad ?? 0.85;
    u.uHeat.value = o.calor ?? 0;
    u.uSpread.value = o.apertura ?? 1.5;
    (u.uTint.value as THREE.Color).copy(o.color ?? new THREE.Color(0.72, 0.71, 0.69));
  }

  private write(i: number, p: Vec3, d: Vec3): void {
    for (const s of [0, 1]) {
      this.node.setXYZW(i * 2 + s, p.x, p.y, p.z, G.uTime.value);
      this.dir.setXYZ(i * 2 + s, d.x, d.y, d.z);
      this.info.setXYZ(i * 2 + s, s * 2 - 1, this.wide, this.along);
    }
  }

  push(p: Vec3): void {
    if (this.count === 0) {
      this.write(0, p, { x: 0, y: 0, z: 1 });
      this.write(1, p, { x: 0, y: 0, z: 1 });
      this.count = 2;
    } else {
      const last = (this.count - 2) * 2;
      const dx = p.x - this.node.getX(last);
      const dy = p.y - this.node.getY(last);
      const dz = p.z - this.node.getZ(last);
      const l = Math.hypot(dx, dy, dz);
      if (l < 1e-3) return;
      const d = { x: dx / l, y: dy / l, z: dz / l };
      this.write(this.count - 1, p, d);
      if (this.count === 2) for (const s of [0, 1]) this.dir.setXYZ(s, d.x, d.y, d.z);
      if (l > this.spacing) {
        this.along += l;
        if (this.count === NODES) this.shift();
        this.write(this.count, p, d);
        this.count++;
      }
    }
    for (const a of [this.node, this.dir, this.info]) a.needsUpdate = true;
    this.mesh.geometry.setDrawRange(0, (this.count - 1) * 6);
    this.mesh.visible = true;
  }

  private shift(): void {
    for (const a of [this.node, this.dir, this.info]) (a.array as Float32Array).copyWithin(0, DROP * 2 * a.itemSize);
    this.count -= DROP;
  }

  end(): void {
    if (this.endedAt === Infinity) this.endedAt = G.uTime.value;
  }

  /** Libera la estela cuando se ha disipado del todo. */
  expire(): void {
    if (!this.activa || G.uTime.value < this.endedAt + this.life) return;
    this.activa = false;
    this.mesh.visible = false;
  }

  kill(): void {
    this.activa = false;
    this.mesh.visible = false;
  }

  dispose(): void {
    this.mesh.geometry.setIndex(null);
    this.mesh.geometry.dispose();
    this.material.dispose();
  }
}

export class SmokeTrails {
  readonly group = new THREE.Group();
  private readonly trails: Trail[];
  private oldest = 0;

  constructor(max = 48) {
    const idx: number[] = [];
    for (let i = 0; i < NODES - 1; i++) {
      const k = i * 2;
      idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
    }
    const index = new THREE.BufferAttribute(new Uint16Array(idx), 1);
    this.trails = Array.from({ length: max }, () => new Trail(index));
    this.trails.forEach((t) => this.group.add(t.mesh));
  }

  start(o: TrailOptions): Trail {
    let t = this.trails.find((x) => !x.activa);
    if (!t) {
      t = this.trails[this.oldest];
      this.oldest = (this.oldest + 1) % this.trails.length;
      t.kill();
    }
    t.begin(o);
    return t;
  }

  update(): void {
    this.trails.forEach((t) => t.expire());
  }

  clear(): void {
    this.trails.forEach((t) => t.kill());
  }

  dispose(): void {
    this.group.removeFromParent();
    this.trails.forEach((t) => t.dispose());
  }
}
