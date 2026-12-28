import * as THREE from "three";
import { G, type Uniforms } from "../engine/globals.ts";
import { ATMOSPHERE_GLSL, DEPTH_GLSL, PBR_GLSL } from "../engine/glsl.ts";
import { FX_BLEND } from "../engine/pass.ts";

const FX_VERTEX = /* glsl */ `
precision highp sampler3D; uniform sampler3D uNoise3D; uniform vec3 uCam; uniform vec4 uWind; uniform float uTime; uniform mat3 uCamRot;
vec3 windVel(){ return vec3(uWind.x,0.,uWind.y)*uWind.z; }
`;

/** Color del fuego según su temperatura y luz que recibe el humo. */
const FX_GLSL = /* glsl */ `
vec3 fire(float t){ t=clamp(t,0.,1.25); return vec3(58.,25.*t,8.*t*t*t)*t*t; }
vec3 smokeLight(vec3 wp,vec3 n,float thick){
  vec3 d=normalize(wp-uCam); float w=dot(n,uKeyDir)*.5+.5,f=pow(max(dot(d,uKeyDir),0.),6.);
  vec3 c=uKeyColor*(1.-uIndoor)*keyShadowFast(wp)*cloudShadow(wp)*(w*w*.34+f*.5*(1.-thick))+irradiance(n);
  for(int i=0;i<uLightCount;i++){
    vec3 L=uLightPos[i].xyz-wp; float d2=dot(L,L),r=uLightPos[i].w; if(d2>r*r) continue;
    c+=uLightCol[i]*(dot(n,L*inversesqrt(d2+1e-4))*.4+.6)*(1.-d2/(r*r))/(d2+6.)*.3;
  }
  return c+vec3(.7,.8,1.)*uFlash.w*.4*exp(-distance(wp,uFlash.xyz)/2600.);
}
/** Color con su bruma, ya multiplicado por la opacidad. */
vec4 fxOut(vec3 c,float a,vec3 wp){ return vec4(aerial(c,wp)*a,a); }
vec3 fxGlow(vec3 c,vec3 wp){ return uIndoor>.5?c:c*airT(wp); }
`;

/** Material de efectos: se dibuja tras el mundo y se esconde él mismo detrás de lo sólido. */
export function fxMaterial(vertex: string, fragment: string, uniforms: Uniforms = {}, extra: THREE.ShaderMaterialParameters = {}): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: FX_VERTEX + vertex, fragmentShader: PBR_GLSL + ATMOSPHERE_GLSL + DEPTH_GLSL + FX_GLSL + fragment,
    uniforms: { ...G, ...uniforms } as Uniforms, glslVersion: THREE.GLSL3, side: THREE.DoubleSide, ...FX_BLEND, ...extra,
  });
}
