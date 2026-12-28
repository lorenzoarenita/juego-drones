import * as THREE from "three";
import type { GeneratedWorld } from "../../shared/types.ts";
import { EMPTY_HEIGHT, EMPTY_SHADOW, G, SEA_FLOOR_VALUE } from "../engine/globals.ts";
import { makeTarget, Pass } from "../engine/pass.ts";

const FILL = `in vec2 vUv; out vec4 o; void main(){ o=vec4(${SEA_FLOOR_VALUE.toFixed(1)}); }`;

const ISLAND = /* glsl */ `
in vec2 vUv; out vec4 o; uniform sampler2D uH; uniform vec4 uRect,uIsle;
void main(){
  vec2 xz=uRect.xy+vUv/uRect.zw,u=(xz-uIsle.xy)/uIsle.z*.5+.5; if(any(lessThan(u,vec2(0.)))||any(greaterThan(u,vec2(1.)))) discard;
  o=vec4(textureLod(uH,(u*(uIsle.w-1.)+.5)/uIsle.w,0.).r);
}`;

/** Para cada punto, la altura mínima desde la que se vería el sol. */
const SHADE = /* glsl */ `
in vec2 vUv; out vec4 o; uniform sampler2D uTex; uniform vec4 uRect; uniform vec3 uKey; uniform float uTop;
void main(){
  float slope=uKey.y/max(length(uKey.xz),1e-4),m=-1000.,t=1.6/(uRect.z*float(textureSize(uTex,0).x)); vec2 d=normalize(uKey.xz+1e-6)*uRect.zw; float st=t*.7;
  for(int i=0;i<110;i++){ vec2 u=vUv+d*t; if(any(lessThan(u,vec2(0.)))||any(greaterThan(u,vec2(1.)))) break; m=max(m,textureLod(uTex,u,0.).r-t*slope); if(uTop-t*slope<=m||t*slope>2600.) break; t+=st; st*=1.035; }
  o=vec4(m);
}`;

/** Mapa de todo el archipiélago: alturas para mar y niebla, y sombras que cruzan kilómetros. */
export class WorldMap {
  private readonly height: THREE.WebGLRenderTarget;
  private readonly shadows: THREE.WebGLRenderTarget[];
  private readonly shade: Pass;
  private readonly lastKey = new THREE.Vector3();
  private readonly job = new THREE.Vector3();
  private readonly slices = 16;
  private front = 0;
  private row = -1;

  constructor(renderer: THREE.WebGLRenderer, world: GeneratedWorld, size = 2048) {
    const minX = Math.min(...world.islands.map((d) => d.cx - d.half));
    const maxX = Math.max(...world.islands.map((d) => d.cx + d.half));
    const minZ = Math.min(...world.islands.map((d) => d.cz - d.half));
    const maxZ = Math.max(...world.islands.map((d) => d.cz + d.half));
    const top = Math.max(100, ...world.islands.map((d) => d.maxHeight));
    const rect = new THREE.Vector4(minX, minZ, 1 / (maxX - minX), 1 / (maxZ - minZ));
    this.height = makeTarget(size, size, { format: THREE.RedFormat, mip: true });
    this.shadows = [makeTarget(size / 2, size / 2, { format: THREE.RedFormat }), makeTarget(size / 2, size / 2, { format: THREE.RedFormat })];
    const fill = new Pass(FILL);
    fill.render(renderer, this.height);
    fill.dispose();
    const draw = new Pass(ISLAND, { uH: { value: null }, uRect: { value: rect }, uIsle: { value: new THREE.Vector4() } }, {
      blending: THREE.CustomBlending, blendEquation: THREE.MaxEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, transparent: true,
    });
    for (const d of world.islands) {
      const data = new Uint16Array(d.height.length);
      for (let k = 0; k < data.length; k++) data[k] = THREE.DataUtils.toHalfFloat(d.height[k]);
      const t = new THREE.DataTexture(data, d.res, d.res, THREE.RedFormat, THREE.HalfFloatType);
      t.magFilter = t.minFilter = THREE.LinearFilter;
      t.needsUpdate = true;
      draw.u.uH.value = t;
      (draw.u.uIsle.value as THREE.Vector4).set(d.cx, d.cz, d.half, d.res);
      draw.render(renderer, this.height);
      t.dispose();
    }
    draw.dispose();
    this.shade = new Pass(SHADE, { uTex: { value: this.height.texture }, uRect: { value: rect }, uKey: { value: this.job }, uTop: { value: top } });
    G.uWorldRect.value.copy(rect);
    G.uWorldHeight.value = this.height.texture;
    G.uWorldShadow.value = this.shadows[this.front].texture;
  }

  update(renderer: THREE.WebGLRenderer): void {
    const now = G.uKeyDir.value;
    const gap = this.lastKey.distanceToSquared(now);
    if (this.row < 0) {
      if (gap < 1e-5) return;
      this.job.copy(now);
      this.lastKey.copy(now);
      this.row = 0;
    }
    // Un salto grande de hora (carga, corte) se resuelve de una vez.
    const all = gap > 1e-3;
    if (all) {
      this.job.copy(now);
      this.lastKey.copy(now);
      this.row = 0;
    }
    const back = this.shadows[1 - this.front];
    const h = Math.ceil(back.height / this.slices);
    back.scissorTest = !all;
    back.scissor.set(0, this.row * h, back.width, Math.min(h, back.height - this.row * h));
    this.shade.render(renderer, back);
    this.row = all ? this.slices : this.row + 1;
    if (this.row < this.slices) return;
    this.row = -1;
    back.scissorTest = false;
    this.front = 1 - this.front;
    G.uWorldShadow.value = back.texture;
  }

  dispose(): void {
    G.uWorldHeight.value = EMPTY_HEIGHT;
    G.uWorldShadow.value = EMPTY_SHADOW;
    this.height.dispose();
    this.shadows.forEach((t) => t.dispose());
    this.shade.dispose();
  }
}
