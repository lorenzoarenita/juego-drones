import * as THREE from "three";
import { DRONES, WEAPONS } from "../../shared/catalog.ts";
import { clamp } from "../../shared/noise.ts";
import type { DroneModelId, WeaponId } from "../../shared/types.ts";
import type { Game } from "../game.ts";
import { buildDrone, type DroneRig } from "../models/drones.ts";
import { buildMissile } from "../models/missiles.ts";
import { buildEnemy, ENEMY_KINDS, type EnemyKind, type EnemyRig } from "../models/vehicles.ts";
import { button, choice, field, h } from "./dom.ts";

const ENEMY_NAMES: Record<EnemyKind, string> = { caza: "Caza de patrulla", enjambre: "Dron de enjambre", mensajero: "Mensajero", patrullera: "Patrullera", cisterna: "Cisterna" };
const FIT = 9;

interface Exhibit {
  root: THREE.Object3D;
  dron: DroneRig | null;
  enemigo: EnemyRig | null;
  /** Piezas con su sitio de origen, para el despiece. */
  piezas: { nodo: THREE.Object3D; casa: THREE.Vector3 }[];
  radio: number;
}

/** Sala de muestra: cualquier máquina del juego, girada, abierta o destrozada. */
export class Showroom {
  readonly root: HTMLElement;
  private item: Exhibit | null = null;
  private giro = 0.7;
  private alto = 0.28;
  private lejos = 1;
  private quieto = 0;
  private readonly off = new AbortController();
  private readonly sliders: Record<"motores" | "despiece" | "dano", HTMLInputElement>;
  private readonly note = h("p", null);

  constructor(private readonly g: Game) {
    const slider = (): HTMLInputElement => h("input", { type: "range", min: 0, max: 1, step: 0.01, value: 0, oninput: () => this.apply() });
    this.sliders = { motores: slider(), despiece: slider(), dano: slider() };
    const options: [string, string][] = [
      ...(Object.keys(DRONES) as DroneModelId[]).map((id) => [`dron:${id}`, DRONES[id].nombre] as [string, string]),
      ...ENEMY_KINDS.map((k) => [`ajeno:${k}`, ENEMY_NAMES[k]] as [string, string]),
      ...(Object.keys(WEAPONS) as WeaponId[]).map((id) => [`misil:${id}`, `Misil ${WEAPONS[id].nombre}`] as [string, string]),
    ];
    const first = `dron:${g.activo?.modelo ?? "vencejo"}`;
    this.root = h("main", { class: "hangar" }, h("section", { class: "panel muestra" }, h("h2", null, "Sala de muestra"),
      field("Máquina", choice(first, options, (v) => this.load(v))), this.note,
      field("Motores, de arriba a adelante", this.sliders.motores), field("Despiece", this.sliders.despiece), field("Daño", this.sliders.dano),
      h("small", null, "Arrastra la imagen para girar y usa la rueda para acercarte."), button("Volver al hangar", () => g.closeShowroom(), { clase: "principal" })));
    const { canvas } = g.engine;
    const o = { signal: this.off.signal };
    canvas.addEventListener("pointermove", (e) => {
      if (!(e.buttons & 1)) return;
      this.giro -= e.movementX * 0.006;
      this.alto = clamp(this.alto + e.movementY * 0.005, 0.02, 1.2);
      this.quieto = 4;
    }, o);
    canvas.addEventListener("wheel", (e) => (this.lejos = clamp(this.lejos * Math.exp(e.deltaY * 0.0012), 0.45, 1.5)), { ...o, passive: true });
    this.load(first);
  }

  private load(id: string): void {
    this.clear();
    const [group, name] = id.split(":");
    const dron = group === "dron" ? buildDrone(name as DroneModelId) : null;
    const enemigo = group === "ajeno" ? buildEnemy(name as EnemyKind) : null;
    const root = dron?.root ?? enemigo?.root ?? buildMissile(name as WeaponId).root;
    const size = new THREE.Box3().setFromObject(root).getSize(new THREE.Vector3());
    const longest = Math.max(size.x, size.y, size.z);
    const scale = group === "misil" ? 3 / longest : Math.min(1, FIT / longest);
    root.scale.setScalar(scale);
    root.position.y = dron ? dron.suelo + 0.5 : 2.2;
    this.g.hangar.plataforma.add(root);
    this.item = { root, dron, enemigo, piezas: root.children.map((nodo) => ({ nodo, casa: nodo.position.clone() })), radio: longest * scale };
    const text = dron ? DRONES[dron.modelo].descripcion : group === "misil" ? WEAPONS[name as WeaponId].descripcion : `Mide ${longest.toFixed(1).replace(".", ",")} metros.`;
    this.note.textContent = scale < 1 ? `${text} Aquí se ve reducida para que quepa.` : text;
    this.sliders.motores.disabled = !dron;
    this.sliders.dano.disabled = group === "misil";
    this.apply();
  }

  explode(v: number): void {
    this.sliders.despiece.value = String(v);
    this.apply();
  }

  private apply(): void {
    const it = this.item;
    if (!it) return;
    const [motores, despiece, dano] = [this.sliders.motores, this.sliders.despiece, this.sliders.dano].map((s) => Number(s.value));
    it.dron?.setTransition(motores);
    it.dron?.setBays(despiece);
    it.dron?.setDamage(dano);
    it.enemigo?.setDamage(dano);
    for (const p of it.piezas) p.nodo.position.copy(p.casa).multiplyScalar(1 + despiece * 0.8).add(new THREE.Vector3(0, p.casa.lengthSq() > 0.01 ? despiece * 0.5 : 0, 0));
  }

  update(dt: number): void {
    this.quieto -= dt;
    if (this.quieto <= 0) this.giro += dt * 0.16;
    const it = this.item;
    if (!it) return;
    it.dron?.update(dt);
    it.enemigo?.update(dt);
    const cam = this.g.engine.camera;
    const at = this.g.hangar.plataforma.getWorldPosition(new THREE.Vector3());
    at.y += it.root.position.y;
    const r = clamp((it.radio * 1.15 + 2.5) * this.lejos, 2.6, 15);
    cam.position.set(at.x + Math.sin(this.giro) * Math.cos(this.alto) * r, Math.max(0.5, at.y + Math.sin(this.alto) * r), at.z + Math.cos(this.giro) * Math.cos(this.alto) * r);
    cam.up.set(0, 1, 0);
    cam.lookAt(at);
    if (this.g.engine.canvas.clientWidth > 1000) cam.rotateY(0.18);
    cam.fov = 48;
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
  }

  private clear(): void {
    const it = this.item;
    this.item = null;
    if (!it) return;
    it.dron?.dispose();
    it.enemigo?.dispose();
    it.root.removeFromParent();
  }

  dispose(): void {
    this.off.abort();
    this.clear();
  }
}
