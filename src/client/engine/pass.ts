import * as THREE from "three";
import type { Uniforms } from "./globals.ts";

const triangle = new THREE.BufferGeometry();
triangle.setAttribute("position", new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
const flatCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

const VERTEX = /* glsl */ `
out vec2 vUv;
void main(){ vUv=position.xy*.5+.5; gl_Position=vec4(position.xy,0.,1.); }
`;

/** Una pasada que calcula cada píxel de un lienzo. */
export class Pass {
  readonly material: THREE.ShaderMaterial;
  private readonly scene = new THREE.Scene();

  constructor(fragment: string, uniforms: Uniforms = {}, extra: THREE.ShaderMaterialParameters = {}) {
    this.material = new THREE.ShaderMaterial({
      vertexShader: VERTEX, fragmentShader: fragment, uniforms, glslVersion: THREE.GLSL3,
      depthTest: false, depthWrite: false, blending: THREE.NoBlending, ...extra,
    });
    const mesh = new THREE.Mesh(triangle, this.material);
    mesh.frustumCulled = false;
    this.scene.add(mesh);
  }

  get u(): Uniforms {
    return this.material.uniforms;
  }

  render(renderer: THREE.WebGLRenderer, target: THREE.WebGLRenderTarget | null, layer = 0): void {
    renderer.setRenderTarget(target, layer);
    renderer.render(this.scene, flatCamera);
  }

  dispose(): void {
    this.material.dispose();
  }
}

export interface TargetOptions {
  type?: THREE.TextureDataType;
  format?: THREE.PixelFormat;
  nearest?: boolean;
  mip?: boolean;
  repeat?: boolean;
  /** Repite solo en horizontal: mapas de cielo. */
  wrapX?: boolean;
  depth?: boolean;
  count?: number;
}

export function makeTarget(w: number, h: number, o: TargetOptions = {}): THREE.WebGLRenderTarget {
  const mag = o.nearest ? THREE.NearestFilter : THREE.LinearFilter;
  return new THREE.WebGLRenderTarget(Math.max(1, Math.floor(w)), Math.max(1, Math.floor(h)), {
    type: o.type ?? THREE.HalfFloatType,
    format: o.format ?? THREE.RGBAFormat,
    magFilter: mag,
    minFilter: o.mip ? THREE.LinearMipmapLinearFilter : mag,
    generateMipmaps: o.mip ?? false,
    wrapS: o.repeat || o.wrapX ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping,
    wrapT: o.repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping,
    depthBuffer: o.depth ?? false,
    count: o.count ?? 1,
  });
}

/** Mezcla de efectos: color premultiplicado que respeta la máscara del canal alfa. */
export const FX_BLEND: THREE.ShaderMaterialParameters = {
  transparent: true, depthTest: false, depthWrite: false,
  blending: THREE.CustomBlending, blendEquation: THREE.AddEquation,
  blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
  blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
};

export const pause = (): Promise<void> => new Promise((ok) => setTimeout(ok, 0));
