import * as THREE from "three";
import { gnoise, smoothstep } from "../../shared/noise.ts";

export type Vista = "exterior" | "cabina" | "orbita" | "derribo";

export interface CameraSubject {
  pos: THREE.Vector3;
  q: THREE.Quaternion;
  vel: THREE.Vector3;
  /** Velocidad respecto a su máxima. */
  ritmo: number;
  turbo: boolean;
  transicion: number;
  /** Punto de vista de la cabina, en el espacio del dron. */
  ojo: THREE.Vector3;
  largo: number;
  mirada: { x: number; y: number };
  suelo: (x: number, z: number) => number;
}

const UP = new THREE.Vector3(0, 1, 0);

/** Cámara con peso: persigue al dron, se abre con la velocidad y tiembla con lo que explota. */
export class CameraRig {
  vista: Vista = "exterior";
  private readonly smooth = new THREE.Quaternion();
  private readonly at = new THREE.Vector3();
  private readonly upNow = new THREE.Vector3(0, 1, 0);
  private trauma = 0;
  private clock = 0;
  private fresh = true;
  private orbit = 0;

  constructor(private readonly camera: THREE.PerspectiveCamera, private readonly near: THREE.PerspectiveCamera) {}

  /** `v` de 0 a 1. Se acumula y se disipa sola. */
  shake(v: number): void {
    this.trauma = Math.min(1, this.trauma + v);
  }

  /** Coloca la cámara sin perseguir: tras un corte. */
  snap(): void {
    this.fresh = true;
  }

  update(dt: number, s: CameraSubject): void {
    this.clock += dt;
    this.trauma = Math.max(0, this.trauma - dt * 0.9);
    const cam = this.camera;
    if (this.fresh) this.smooth.copy(s.q);
    this.smooth.slerp(s.q, 1 - Math.exp(-dt * (3.4 + s.transicion * 2)));
    let fov = 58;
    if (this.vista === "cabina") {
      cam.position.copy(s.ojo).applyQuaternion(s.q).add(s.pos);
      cam.quaternion.copy(s.q).multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(s.mirada.y, s.mirada.x, 0, "YXZ")));
      fov = 66 + 8 * smoothstep(0.6, 1.25, s.ritmo);
    } else if (this.vista === "exterior") {
      const back = s.largo * 1.15 + 5.5 + 3 * s.transicion;
      const offset = new THREE.Vector3(0, s.largo * 0.24 + 1.9, back);
      // En vertical se mira alrededor; en avión, el ladeo solo se insinúa.
      const look = new THREE.Quaternion().setFromEuler(new THREE.Euler(s.mirada.y * 0.8, s.mirada.x, 0, "YXZ"));
      offset.applyQuaternion(this.smooth.clone().multiply(look)).add(s.pos);
      offset.y = Math.max(offset.y, Math.max(0, s.suelo(offset.x, offset.z)) + 1.2);
      this.at.lerp(offset, this.fresh ? 1 : 1 - Math.exp(-dt * 14));
      // La velocidad estira la distancia sin que la cámara se quede atrás.
      if (!this.fresh) this.at.addScaledVector(s.vel, dt * 0.93);
      const gap = this.at.clone().sub(s.pos);
      cam.position.copy(s.pos).add(gap.clampLength(back * 0.8, back * 1.45));
      const tilt = new THREE.Vector3(0, 1, 0).applyQuaternion(s.q).lerp(UP, 1 - 0.55 * s.transicion).normalize();
      this.upNow.lerp(tilt, 1 - Math.exp(-dt * 7)).normalize();
      cam.up.copy(this.upNow);
      cam.lookAt(new THREE.Vector3(0, 0.6, -s.largo - 12).applyQuaternion(this.smooth.clone().multiply(look)).add(s.pos));
      fov = 56 + 14 * smoothstep(0.45, 1.25, s.ritmo) + (s.turbo ? 5 : 0);
    } else {
      this.orbit += dt * (this.vista === "derribo" ? 0.35 : 0.2);
      const yaw = new THREE.Euler().setFromQuaternion(s.q, "YXZ").y;
      const a = -yaw + 0.9 + this.orbit;
      const r = this.vista === "derribo" ? 26 + this.orbit * 8 : s.largo * 1.1 + 2.6;
      cam.position.set(s.pos.x + Math.sin(a) * r, s.pos.y + (this.vista === "derribo" ? 11 : 0.7 + this.orbit * 0.8), s.pos.z - Math.cos(a) * r);
      cam.position.y = Math.max(cam.position.y, Math.max(0, s.suelo(cam.position.x, cam.position.z)) + 0.8);
      cam.up.copy(UP);
      cam.lookAt(s.pos.x, s.pos.y + 0.3, s.pos.z);
      fov = this.vista === "derribo" ? 52 : 46;
      this.at.copy(cam.position);
    }
    if (this.fresh) cam.fov = fov;
    cam.fov += (fov - cam.fov) * (1 - Math.exp(-dt * 3));
    const rough = this.trauma ** 2 * 0.055 + (this.vista === "cabina" ? 0.0016 : 0.0009) * smoothstep(0.7, 1.3, s.ritmo) + (s.turbo ? 0.0018 : 0);
    if (rough > 0) {
      const n = (k: number): number => gnoise(k, this.clock * 17, k * 1.7) * rough;
      cam.quaternion.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(n(3), n(7), n(11) * 1.4)));
    }
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
    this.near.position.copy(cam.position);
    this.near.quaternion.copy(cam.quaternion);
    this.near.updateMatrixWorld();
    this.fresh = false;
  }

  startOrbit(): void {
    this.vista = "orbita";
    this.orbit = 0;
    this.fresh = true;
  }
}
