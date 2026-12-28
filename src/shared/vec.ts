export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export const v3 = (x = 0, y = 0, z = 0): Vec3 => ({ x, y, z });
export const vAdd = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
export const vSub = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
export const vScale = (a: Vec3, s: number): Vec3 => ({ x: a.x * s, y: a.y * s, z: a.z * s });
export const vDot = (a: Vec3, b: Vec3): number => a.x * b.x + a.y * b.y + a.z * b.z;
export const vCross = (a: Vec3, b: Vec3): Vec3 => ({
  x: a.y * b.z - a.z * b.y,
  y: a.z * b.x - a.x * b.z,
  z: a.x * b.y - a.y * b.x,
});
export const vLen = (a: Vec3): number => Math.sqrt(vDot(a, a));
export const vDist = (a: Vec3, b: Vec3): number => vLen(vSub(a, b));
export function vNorm(a: Vec3): Vec3 {
  const l = vLen(a);
  return l > 1e-9 ? vScale(a, 1 / l) : v3(0, 0, 1);
}
export const vLerp = (a: Vec3, b: Vec3, t: number): Vec3 => vAdd(a, vScale(vSub(b, a), t));

/** Gira la dirección `from` hacia `to` como mucho `maxAngle` radianes. */
export function vTurn(from: Vec3, to: Vec3, maxAngle: number): Vec3 {
  const a = vNorm(from);
  const b = vNorm(to);
  const angle = Math.acos(Math.max(-1, Math.min(1, vDot(a, b))));
  if (angle <= maxAngle || angle < 1e-6) return b;
  let side = vSub(b, vScale(a, vDot(a, b)));
  if (vLen(side) < 1e-6) side = vCross(a, Math.abs(a.y) < 0.9 ? v3(0, 1, 0) : v3(1, 0, 0));
  return vAdd(vScale(a, Math.cos(maxAngle)), vScale(vNorm(side), Math.sin(maxAngle)));
}
