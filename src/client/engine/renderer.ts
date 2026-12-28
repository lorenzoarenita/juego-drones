import * as THREE from "three";
import type { PaletteKind, QualityName } from "../../shared/types.ts";
import { Atmosphere } from "../world/atmosphere.ts";
import { Clouds } from "../world/clouds.ts";
import { isCapture } from "../captureNames.ts";
import { G, LAYER } from "./globals.ts";
import { DEPTH_GLSL, PBR_GLSL } from "./glsl.ts";
import { makeTarget, Pass } from "./pass.ts";
import { PostPipeline } from "./post.ts";
import { GpuProfiler } from "./profiler.ts";
import { QUALITY, type QualityDef } from "./quality.ts";
import { CascadedShadows } from "./shadows.ts";
import { TextureForge } from "./textureForge.ts";

const COPY = "in vec2 vUv; out vec4 o; uniform sampler2D uTex; void main(){ o=textureLod(uTex,vUv,0.); }";
const COPY_Z = PBR_GLSL + DEPTH_GLSL + "in vec2 vUv; out vec4 o; void main(){ o=vec4(viewZ(vUv)); }";

function halton(i: number, base: number): number {
  let f = 1;
  let r = 0;
  for (let n = i; n > 0; n = Math.floor(n / base)) {
    f /= base;
    r += f * (n % base);
  }
  return r;
}

type Hook = (renderer: THREE.WebGLRenderer, dt: number) => void;

/**
 * Orden de un fotograma: cálculos previos, sombras, mundo opaco, agua, nubes y
 * niebla, composición, efectos, cabina y tratamiento de película.
 */
export class Engine {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(58, 1, 1, 80000);
  readonly atmosphere = new Atmosphere();
  readonly forge = new TextureForge();
  /** Escena pegada al ojo, como la cabina. Se dibuja encima con su propia cámara. */
  nearScene: THREE.Scene | null = null;
  readonly nearCamera = new THREE.PerspectiveCamera(58, 1, 0.02, 30);
  readonly prePasses = new Set<Hook>();
  /** Objetos estáticos sólidos que se ocultan durante agua, efectos y calor. */
  readonly solidOnly = new Set<THREE.Object3D>();
  /** Indica si hay agua visible que justifique copiar la escena y dibujarla. */
  waterVisible: () => boolean = () => true;
  /** Falso en hangar y sala de muestra: sin cielo, nubes ni bruma. */
  outdoor = true;
  dynamicResolution = true;
  quality: QualityDef = QUALITY.alta;
  qualityName: QualityName = "alta";
  readonly profiler: GpuProfiler | null;

  private post: PostPipeline | null = null;
  private clouds: Clouds | null = null;
  private shadows!: CascadedShadows;
  private main: THREE.WebGLRenderTarget | null = null;
  private opaque: THREE.WebGLRenderTarget | null = null;
  private opaqueZ: THREE.WebGLRenderTarget | null = null;
  private readonly copy = new Pass(COPY, { uTex: { value: null } });
  private readonly copyZ = new Pass(COPY_Z, { ...G });
  private palette: PaletteKind = "ambar";
  private scale = 1;
  private frame = 0;
  private sinceResize = 0;
  private winCount = 0;
  private winSlow = 0;
  private cleanTime = 0;
  private upWait = 8;
  private lastScale = 1;
  private readonly lastCam = new THREE.Vector3();
  private css = { w: 1, h: 1 };
  private readonly observer: ResizeObserver;
  private cssDirty = true;

  constructor(readonly canvas: HTMLCanvasElement) {
    try {
      this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, depth: false, stencil: false, powerPreference: "high-performance" });
    } catch {
      throw new Error("Este navegador no puede usar WebGL 2. Actualízalo o activa la aceleración gráfica en sus ajustes.");
    }
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (!gl.getExtension("EXT_color_buffer_float")) throw new Error("La tarjeta gráfica no admite color de alto rango, imprescindible para el juego.");
    const params = new URLSearchParams(location.search);
    this.renderer.debug.checkShaderErrors = isCapture(params.get("captura")) || import.meta.env.DEV;
    this.renderer.autoClear = false;
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.setClearColor(0x000000, 1);
    this.scene.matrixWorldAutoUpdate = false;
    const medir = params.get("medir") === "1";
    this.profiler = medir ? new GpuProfiler(gl) : null;
    if (medir) this.renderer.info.autoReset = false;
    this.css = { w: Math.max(1, canvas.clientWidth), h: Math.max(1, canvas.clientHeight) };
    this.observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (!rect) return;
      const nw = Math.max(1, Math.round(rect.width));
      const nh = Math.max(1, Math.round(rect.height));
      if (nw !== this.css.w || nh !== this.css.h) {
        this.css.w = nw;
        this.css.h = nh;
        this.cssDirty = true;
      }
    });
    this.observer.observe(canvas);
  }

  /** Prepara o cambia la calidad. Solo rehace las texturas si cambia su tamaño. */
  async setQuality(name: QualityName, onProgress?: (f: number, text: string) => void): Promise<void> {
    this.qualityName = name;
    this.quality = QUALITY[name];
    this.scale = this.quality.escala;
    this.lastScale = this.scale;
    G.uShadowTaps.value = this.quality.sombraMuestras;
    await this.forge.bake(this.renderer, this.quality.texturas, this.quality.anisotropia, onProgress);
    this.shadows?.dispose();
    this.shadows = new CascadedShadows(this.quality.sombraTam, this.quality.sombraDistancia);
    this.atmosphere.setSize(this.quality.cielo);
    this.rebuildPipelines();
    this.resize();
  }

  private rebuildPipelines(): void {
    const ratio = Math.min(window.devicePixelRatio || 1, this.quality.pixelRatio);
    const w = Math.max(16, Math.round(this.css.w * ratio * this.scale));
    const h = Math.max(16, Math.round(this.css.h * ratio * this.scale));
    for (const t of [this.main, this.opaque, this.opaqueZ]) t?.dispose();
    this.main?.depthTexture?.dispose();
    this.post?.dispose();
    this.clouds?.dispose();
    this.main = makeTarget(w, h, { depth: true });
    this.main.depthTexture = new THREE.DepthTexture(w, h, THREE.FloatType);
    this.opaque = makeTarget(w, h);
    this.opaqueZ = makeTarget(w, h, { type: THREE.FloatType, format: THREE.RedFormat, nearest: true });
    this.post = new PostPipeline(w, h, this.quality);
    this.post.setPalette(this.palette);
    this.clouds = new Clouds(this.renderer, w, h, this.quality);
    G.uDepth.value = this.main.depthTexture;
    G.uOpaque.value = this.opaque.texture;
    G.uOpaqueZ.value = this.opaqueZ.texture;
    G.uRes.value.set(w, h);
  }

  private resizeTargets(): void {
    if (!this.main || !this.opaque || !this.opaqueZ || !this.post || !this.clouds) {
      this.rebuildPipelines();
      return;
    }
    const ratio = Math.min(window.devicePixelRatio || 1, this.quality.pixelRatio);
    const w = Math.max(16, Math.round(this.css.w * ratio * this.scale));
    const h = Math.max(16, Math.round(this.css.h * ratio * this.scale));
    this.main.setSize(w, h);
    this.opaque.setSize(w, h);
    this.opaqueZ.setSize(w, h);
    this.post.setSize(w, h);
    this.clouds.setSize(w, h);
    G.uRes.value.set(w, h);
    this.sinceResize = 0;
  }

  setPalette(p: PaletteKind): void {
    this.palette = p;
    this.post?.setPalette(p);
  }

  setFade(v: number): void {
    this.post?.setFade(v);
  }

  /** Avisar tras un salto de cámara. */
  cut(): void {
    this.post?.cut();
    this.clouds?.cut();
    this.shadows.reset();
    this.camera.updateMatrixWorld();
    this.lastCam.setFromMatrixPosition(this.camera.matrixWorld);
  }

  /** Compila por adelantado los sombreadores de la escena antes de quitar la pantalla de carga. */
  async warm(extra: THREE.Scene | null = null): Promise<void> {
    if (!this.main) return;
    const r = this.renderer;
    r.setRenderTarget(this.main);
    const jobs: Promise<THREE.Object3D>[] = [r.compileAsync(this.scene, this.camera)];
    if (extra) jobs.push(r.compileAsync(extra, this.nearCamera));
    jobs.push(this.shadows.warm(r, this.scene));
    r.setRenderTarget(null);
    await Promise.all(jobs);
  }

  resize(): void {
    this.css.w = Math.max(1, this.canvas.clientWidth || this.css.w);
    this.css.h = Math.max(1, this.canvas.clientHeight || this.css.h);
    const ratio = Math.min(window.devicePixelRatio || 1, this.quality.pixelRatio);
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(this.css.w, this.css.h, false);
    this.resizeTargets();
    this.camera.aspect = this.nearCamera.aspect = this.css.w / this.css.h;
    this.cssDirty = false;
  }

  private without(draw: () => void): void {
    const hidden: THREE.Object3D[] = [];
    for (const o of this.solidOnly) {
      if (o.visible) {
        o.visible = false;
        hidden.push(o);
      }
    }
    try {
      draw();
    } finally {
      for (const o of hidden) o.visible = true;
    }
  }

  private prof(name: string, work: () => void): void {
    if (this.profiler) this.profiler.run(name, work);
    else work();
  }

  render(dt: number): void {
    const r = this.renderer;
    const cam = this.camera;
    if (this.cssDirty) this.resize();
    if (!this.main || !this.opaque || !this.opaqueZ || !this.post || !this.clouds) return;
    if (this.profiler) {
      this.profiler.poll();
      r.info.reset();
    }
    this.tune(dt, this.profiler?.totalMs() ?? null);
    this.frame++;
    G.uTime.value += dt;
    G.uFrame.value = this.frame % 64;
    this.placeCamera(cam);
    this.scene.updateMatrixWorld();
    this.prof("previos", () => {
      if (this.outdoor) this.atmosphere.update(r);
      for (const hook of this.prePasses) hook(r, dt);
    });
    this.prof("sombras", () => {
      this.shadows.update(r, this.scene, cam);
    });

    const main = this.main;
    const opaque = this.opaque;
    const opaqueZ = this.opaqueZ;
    const post = this.post;
    const cloudsPass = this.clouds;
    const { width: w, height: h } = main;
    cam.setViewOffset(w, h, halton((this.frame % 16) + 1, 2) - 0.5, halton((this.frame % 16) + 1, 3) - 0.5, w, h);
    this.prof("mundo", () => {
      r.setRenderTarget(main);
      r.clear(true, true, false);
      cam.layers.set(LAYER.world);
      r.render(this.scene, cam);
    });

    if (this.outdoor && this.waterVisible()) {
      this.prof("copias", () => {
        this.copy.u.uTex.value = main.texture;
        this.copy.render(r, opaque);
        this.copyZ.render(r, opaqueZ);
      });
      this.prof("agua", () => {
        this.without(() => {
          cam.layers.set(LAYER.water);
          r.setRenderTarget(main);
          r.render(this.scene, cam);
        });
      });
    }
    let clouds: THREE.Texture | null = null;
    if (this.outdoor) {
      this.prof("clouds", () => {
        clouds = cloudsPass.render(r);
      });
    }
    post.compose(r, main, clouds, this.outdoor, this.profiler);

    this.prof("efectos", () => {
      this.without(() => {
        cam.layers.set(LAYER.fx);
        r.setRenderTarget(post.hdr);
        r.render(this.scene, cam);
        if (this.nearScene) {
          this.nearCamera.fov = cam.fov;
          this.nearCamera.updateProjectionMatrix();
          r.clear(false, true, false);
          r.render(this.nearScene, this.nearCamera);
        }
      });
    });
    this.prof("calor", () => {
      this.without(() => {
        r.setClearColor(0x000000, 0);
        r.setRenderTarget(post.heat);
        r.clear(true, false, false);
        cam.layers.set(LAYER.heat);
        r.render(this.scene, cam);
        r.setClearColor(0x000000, 1);
      });
    });
    cam.layers.set(LAYER.world);
    cam.clearViewOffset();
    post.finish(r, dt, this.profiler);
  }

  private placeCamera(cam: THREE.PerspectiveCamera): void {
    cam.clearViewOffset();
    cam.updateMatrixWorld();
    const pos = new THREE.Vector3().setFromMatrixPosition(cam.matrixWorld);
    G.uCam.value.copy(pos);
    G.uCamDelta.value.copy(pos).sub(this.lastCam);
    this.lastCam.copy(pos);
    G.uCamRot.value.setFromMatrix4(cam.matrixWorld);
    const ty = Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2);
    G.uTan.value.set(ty * cam.aspect, ty);
    G.uClip.value.set(cam.near, cam.far);
    G.uPrevVP.value.copy(G.uCurVP.value);
    const turn = cam.matrixWorldInverse.clone().setPosition(0, 0, 0);
    G.uCurVP.value.multiplyMatrices(cam.projectionMatrix, turn);
  }

  /** gpu: media suavizada de la GPU en ms, o null si no hay temporizador. */
  private tune(dt: number, gpu: number | null): void {
    this.sinceResize += dt;
    if (!this.dynamicResolution || dt > 0.25 || this.sinceResize < 1.5) return;
    const budget = 14; // deja margen dentro de 16,7 ms
    if (gpu === null) {
      this.tuneByFrames(dt);
      return;
    }
    const over = gpu > budget;
    const room = gpu < budget * 0.72 && this.scale < this.quality.escala;
    if (!over && !room) return;
    const ideal = this.scale * Math.sqrt(budget / gpu);
    const step = THREE.MathUtils.clamp(ideal - this.scale, -0.15, 0.05);
    const next = THREE.MathUtils.clamp(Math.round((this.scale + step) * 20) / 20, 0.5, this.quality.escala);
    if (next === this.scale) return;
    this.scale = next;
    this.resizeTargets();
  }

  private tuneByFrames(dt: number): void {
    this.winCount++;
    if (dt > (1 / 60) * 1.3) {
      this.winSlow++;
      this.cleanTime = 0;
    } else {
      this.cleanTime += dt;
    }
    if (this.winCount >= 90) {
      const ratio = this.winSlow / this.winCount;
      this.winCount = 0;
      this.winSlow = 0;
      if (ratio > 0.1) {
        const next = Math.max(0.5, Math.round((this.scale - 0.05) * 20) / 20);
        if (next < this.scale) {
          if (this.scale > this.lastScale) this.upWait = Math.min(60, this.upWait * 2);
          this.lastScale = this.scale;
          this.scale = next;
          this.cleanTime = 0;
          this.resizeTargets();
          return;
        }
      }
    }
    if (this.cleanTime >= this.upWait && this.scale < this.quality.escala) {
      const next = Math.min(this.quality.escala, Math.round((this.scale + 0.05) * 20) / 20);
      if (next !== this.scale) {
        this.lastScale = this.scale;
        this.scale = next;
        this.cleanTime = 0;
        this.resizeTargets();
      }
    }
  }
}
