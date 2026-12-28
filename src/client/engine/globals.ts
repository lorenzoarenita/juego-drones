import * as THREE from "three";

export const MAX_LIGHTS = 12;

/** Capas de dibujo: cada una se pinta en su paso del fotograma. */
export const LAYER = { world: 0, water: 1, fx: 2, heat: 3, shadow: 4, shadowNear: 5, shadowFar: 6 } as const;

export const SEA_FLOOR_VALUE = -90;

function pixel(value: number): THREE.DataTexture {
  const t = new THREE.DataTexture(new Uint16Array([THREE.DataUtils.toHalfFloat(value)]), 1, 1, THREE.RedFormat, THREE.HalfFloatType);
  t.needsUpdate = true;
  return t;
}

/** Sin mundo cargado: fondo marino en todas partes y nada en sombra. */
export const EMPTY_HEIGHT = pixel(SEA_FLOOR_VALUE);
export const EMPTY_SHADOW = pixel(-1000);

const vec4s = (n: number): THREE.Vector4[] => Array.from({ length: n }, () => new THREE.Vector4());
const tex = (t: THREE.Texture | null = null): { value: THREE.Texture | null } => ({ value: t });

/**
 * Valores compartidos por referencia: un material los incluye con `{...G}` y
 * cambiarlos aquí los cambia en todos. No clonar materiales que los usen.
 */
export const G = {
  uTime: { value: 0 },
  uFrame: { value: 0 },
  uRes: { value: new THREE.Vector2(1, 1) },
  uCam: { value: new THREE.Vector3() },
  uCamDelta: { value: new THREE.Vector3() },
  uCamRot: { value: new THREE.Matrix3() },
  uTan: { value: new THREE.Vector2(1, 1) },
  uClip: { value: new THREE.Vector2(1, 80000) },
  /** Proyección por giro de cámara, sin traslación: conserva precisión lejos del origen. */
  uCurVP: { value: new THREE.Matrix4() },
  uPrevVP: { value: new THREE.Matrix4() },
  uDepth: tex(),
  uOpaque: tex(),
  uOpaqueZ: tex(),

  uSunDir: { value: new THREE.Vector3(0, 1, 0) },
  uSunColor: { value: new THREE.Color(1, 1, 1) },
  uMoonDir: { value: new THREE.Vector3(0, -1, 0) },
  /** Luz principal: el sol de día, la luna de noche. */
  uKeyDir: { value: new THREE.Vector3(0, 1, 0) },
  uKeyColor: { value: new THREE.Color(20, 20, 20) },
  uSkyEnv: tex(),
  uIrradiance: tex(),
  uIndoor: { value: 0 },
  uIndoorColor: { value: new THREE.Color(1, 0.82, 0.62) },

  uShadowMap: tex(),
  uShadowMat: { value: Array.from({ length: 4 }, () => new THREE.Matrix4()) },
  uShadowTexel: { value: new THREE.Vector4(1, 1, 1, 1) },
  uShadowWidth: { value: new THREE.Vector4(1, 1, 1, 1) },
  uShadowRange: { value: new THREE.Vector4(1, 1, 1, 1) },
  uShadowTaps: { value: 12 },

  uWorldRect: { value: new THREE.Vector4(0, 0, 1, 1) },
  uWorldHeight: tex(EMPTY_HEIGHT),
  uWorldShadow: tex(EMPTY_SHADOW),

  uNoise3D: tex(),
  /** Base y techo en metros, cobertura y densidad. */
  uCloud: { value: new THREE.Vector4(1200, 2200, 0.4, 1) },
  uCloudOffset: { value: new THREE.Vector2() },
  /** Hacia dónde sopla (x, z), metros por segundo y ráfaga. */
  uWind: { value: new THREE.Vector4(1, 0, 8, 0.4) },
  uWet: { value: 0 },
  uHaze: { value: new THREE.Color(1, 0.8, 0.6) },
  /** Densidad, altura de caída, niebla de barranco y polvo. */
  uFog: { value: new THREE.Vector4(0.00004, 220, 0.0, 0.2) },
  uFlash: { value: new THREE.Vector4(0, 0, 0, 0) },

  uTexA: tex(),
  uTexB: tex(),

  uLightPos: { value: vec4s(MAX_LIGHTS) },
  uLightCol: { value: Array.from({ length: MAX_LIGHTS }, () => new THREE.Vector3()) },
  uLightCount: { value: 0 },
};

export type Uniforms = Record<string, THREE.IUniform>;

/** Color en sRGB convertido a lineal. */
export const linear = (hex: string): THREE.Color => new THREE.Color(hex);

/** Tono del color sin su brillo, para teñir texturas sin oscurecerlas. */
export function tintOf(hex: string, amount: number): THREE.Color {
  const c = linear(hex);
  const l = Math.max(0.001, c.r * 0.2126 + c.g * 0.7152 + c.b * 0.0722);
  return new THREE.Color(1 + (c.r / l - 1) * amount, 1 + (c.g / l - 1) * amount, 1 + (c.b / l - 1) * amount);
}
