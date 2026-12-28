import * as THREE from "three";
import { G, LAYER } from "./globals.ts";

const SPLITS = [0.022, 0.09, 0.32, 1];
const CASTER_REACH = 2600;
const BIAS = new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);

/** Como mucho dos cascadas por fotograma. La 0 siempre; las otras se turnan. */
function due(frame: number, i: number): boolean {
  if (frame === 0 || i === 0) return true;
  if (i === 1) return frame % 2 === 1;
  if (i === 2) return frame % 4 === 0;
  return frame % 16 === 2;
}

export class CascadedShadows {
  private readonly atlas: THREE.WebGLRenderTarget;
  private readonly cameras = SPLITS.map((_, i) => {
    const c = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    c.layers.set(LAYER.shadow);
    c.layers.enable(i < 2 ? LAYER.shadowNear : LAYER.shadowFar);
    return c;
  });
  private readonly casterMeshes: THREE.Mesh[] = [];
  private readonly casterMaterials: (THREE.Material | THREE.Material[])[] = [];
  private frame = 0;

  constructor(private readonly size: number, private readonly distance: number) {
    const depth = new THREE.DepthTexture(size * 2, size * 2, THREE.FloatType);
    depth.compareFunction = THREE.LessEqualCompare;
    depth.magFilter = depth.minFilter = THREE.LinearFilter;
    this.atlas = new THREE.WebGLRenderTarget(size * 2, size * 2, {
      format: THREE.RedFormat, type: THREE.UnsignedByteType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthTexture: depth,
    });
    this.atlas.scissorTest = true;
    G.uShadowMap.value = depth;
  }

  /** Obliga a refrescar las cuatro distancias en el próximo fotograma. */
  reset(): void {
    this.frame = 0;
  }

  /** Compila por adelantado los materiales de sombra con el atlas como destino. */
  warm(renderer: THREE.WebGLRenderer, scene: THREE.Scene): Promise<THREE.Object3D> {
    this.casterMeshes.length = 0;
    this.casterMaterials.length = 0;
    scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || Array.isArray(mesh.material)) return;
      const casts = mesh.layers.isEnabled(LAYER.shadow) || mesh.layers.isEnabled(LAYER.shadowNear) || mesh.layers.isEnabled(LAYER.shadowFar);
      if (!casts) return;
      const depth = mesh.material.userData.depth as THREE.Material | undefined;
      if (depth) {
        this.casterMeshes.push(mesh);
        this.casterMaterials.push(mesh.material);
      }
    });
    for (let k = 0; k < this.casterMeshes.length; k++) {
      this.casterMeshes[k].material = (this.casterMaterials[k] as THREE.Material).userData.depth as THREE.Material;
    }
    renderer.setRenderTarget(this.atlas);
    const job = renderer.compileAsync(scene, this.cameras[0]);
    for (let k = 0; k < this.casterMeshes.length; k++) {
      this.casterMeshes[k].material = this.casterMaterials[k];
    }
    return job;
  }

  update(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera): void {
    this.casterMeshes.length = 0;
    this.casterMaterials.length = 0;
    scene.traverseVisible((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || Array.isArray(mesh.material)) return;
      const casts = mesh.layers.isEnabled(LAYER.shadow) || mesh.layers.isEnabled(LAYER.shadowNear) || mesh.layers.isEnabled(LAYER.shadowFar);
      if (!casts) return;
      const depth = mesh.material.userData.depth as THREE.Material | undefined;
      if (depth) {
        this.casterMeshes.push(mesh);
        this.casterMaterials.push(mesh.material);
      } else {
        mesh.layers.disable(LAYER.shadow);
        mesh.layers.disable(LAYER.shadowNear);
        mesh.layers.disable(LAYER.shadowFar);
      }
    });
    for (let k = 0; k < this.casterMeshes.length; k++) {
      this.casterMeshes[k].material = (this.casterMaterials[k] as THREE.Material).userData.depth as THREE.Material;
    }
    SPLITS.forEach((_, i) => {
      if (due(this.frame, i)) this.renderCascade(renderer, scene, camera, i);
    });
    for (let k = 0; k < this.casterMeshes.length; k++) {
      this.casterMeshes[k].material = this.casterMaterials[k];
    }
    this.frame++;
  }

  private renderCascade(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, i: number): void {
    const near = i === 0 ? camera.near : SPLITS[i - 1] * this.distance * 0.85;
    const far = SPLITS[i] * this.distance;
    const ty = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
    const k = ty * ty * (1 + camera.aspect * camera.aspect);
    // Esfera que envuelve el tramo: su tamaño no cambia al girar y la sombra no tiembla.
    const mid = Math.min(far, ((near + far) * (1 + k)) / 2);
    const radius = Math.sqrt((far - mid) ** 2 + far * far * k);
    const center = new THREE.Vector3(0, 0, -mid).applyMatrix4(camera.matrixWorld);
    const texel = (radius * 2) / this.size;
    const dir = G.uKeyDir.value;
    const cam = this.cameras[i];
    cam.left = cam.bottom = -radius;
    cam.right = cam.top = radius;
    cam.near = 0;
    cam.far = CASTER_REACH + radius * 2;
    cam.up.set(0, Math.abs(dir.y) > 0.98 ? 0 : 1, Math.abs(dir.y) > 0.98 ? 1 : 0);
    cam.position.copy(center).addScaledVector(dir, CASTER_REACH + radius);
    cam.lookAt(center);
    cam.updateMatrixWorld();
    const right = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 0);
    const up = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 1);
    const sx = center.dot(right);
    const sy = center.dot(up);
    cam.position.addScaledVector(right, Math.round(sx / texel) * texel - sx).addScaledVector(up, Math.round(sy / texel) * texel - sy);
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();

    const x = (i & 1) * this.size;
    const y = (i >> 1) * this.size;
    this.atlas.viewport.set(x, y, this.size, this.size);
    this.atlas.scissor.set(x, y, this.size, this.size);
    renderer.setRenderTarget(this.atlas);
    renderer.clear(false, true, false);
    renderer.render(scene, cam);
    G.uShadowMat.value[i].copy(BIAS).multiply(cam.projectionMatrix).multiply(cam.matrixWorldInverse);
    G.uShadowTexel.value.setComponent(i, texel);
    G.uShadowWidth.value.setComponent(i, radius * 2);
    G.uShadowRange.value.setComponent(i, cam.far);
  }

  dispose(): void {
    this.atlas.depthTexture?.dispose();
    this.atlas.dispose();
  }
}
