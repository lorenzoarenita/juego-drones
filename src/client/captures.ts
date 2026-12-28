import * as THREE from "three";
import { newPilot } from "../shared/career.ts";
import { WEAPONS } from "../shared/catalog.ts";
import { buildContracts } from "../shared/contracts.ts";
import { PRESETS } from "../shared/presets.ts";
import { newWorldState, repairSpec } from "../shared/repair.ts";
import type { Settings } from "../shared/types.ts";
import type { CaptureName } from "./captureNames.ts";
import type { Game } from "./game.ts";
import { aimAlong } from "./game/combat.ts";
import { seaRoute } from "./game/enemies.ts";

/** Ajustes de las capturas: no dependen del programa local ni tocan la partida. */
export const CAPTURE_SETTINGS: Settings = {
  version: 1, baseURL: "", modelo: "", calidad: "ultra", resolucionDinamica: false, fosforo: "ambar", monitorAntiguo: true, trucos: true,
  volumen: { general: 0, musica: 0, motores: 0, efectos: 0, radio: 0 }, silencio: true, invertirY: false, sensibilidad: 1, controles: {}, primeraVez: false,
};

const seconds = (s: number): Promise<void> => new Promise((ok) => {
  let left = s;
  let last = performance.now();
  const tick = (now: number): void => {
    // Cuenta tiempo de juego: con dibujo lento no se salta la escena.
    left -= Math.min(0.1, (now - last) / 1000);
    last = now;
    if (left <= 0) ok();
    else requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
});

async function airborne(g: Game): Promise<{ dir: THREE.Vector3; side: THREE.Vector3 }> {
  const { arena } = g.lugar;
  const c = g.estado.encargos.find((x) => x.tipo === "ataque" || x.tipo === "sabotaje") ?? null;
  const target = (c && arena.sitio(c.objetivo)?.blanco) || arena.casa.pos;
  await g.launch(c);
  const s = g.session;
  if (!s) throw new Error("El vuelo de la captura no ha empezado.");
  g.modo = "nada";
  const from = target.clone().add(new THREE.Vector3(1300, 0, 900));
  from.y = Math.max(0, arena.crudo(from.x, from.z)) + 240;
  const dir = target.clone().setY(from.y - 60).sub(from).normalize();
  g.engine.camera.position.copy(from);
  g.engine.camera.lookAt(target);
  g.engine.camera.updateMatrixWorld();
  await g.settle();
  const v = s.vuelo;
  s.encendido = 0.999;
  v.pos.copy(from);
  v.vel.copy(dir).multiplyScalar(115);
  aimAlong(v.q, dir, 0.35);
  Object.assign(v, { modo: "avion", transicion: 1, potencia: 0.8, posado: false, tren: 0, trenAbajo: false, motores: true });
  g.modo = "vuelo";
  return { dir, side: new THREE.Vector3(-dir.z, 0, dir.x) };
}

async function stage(g: Game, name: CaptureName): Promise<void> {
  if (name === "hangar" || name === "maquina") {
    g.pantalla?.go(name === "maquina" ? "maquina" : "encargos");
    if (name === "hangar") g.vista = "general";
    return seconds(5);
  }
  if (name === "muestra") {
    g.openShowroom();
    g.muestra?.explode(0.45);
    return seconds(4);
  }
  const { arena } = g.lugar;
  if (name === "despegue") {
    await g.launch(null);
    return seconds(5);
  }
  if (name === "costa") {
    const port = arena.world.sites.find((s) => s.tipo === "puerto") ?? arena.world.sites[0];
    const { hasta } = seaRoute(arena, port.x, port.z);
    await g.freeCamera(hasta.clone().setY(34), new THREE.Vector3(port.x, port.y + 30, port.z), 18.4, "nubes");
    return seconds(4);
  }
  if (name === "interior") {
    const site = arena.world.sites.find((s) => s.tipo === "pueblo") ?? arena.world.sites[0];
    const eye = new THREE.Vector3(site.x + 330, 0, site.z + 240);
    eye.y = Math.max(site.y, arena.crudo(eye.x, eye.z)) + 70;
    await g.freeCamera(eye, new THREE.Vector3(site.x, site.y + 14, site.z), 9.2, "despejado");
    return seconds(4);
  }
  if (name === "mar-de-nubes") {
    const isle = arena.world.islands.reduce((a, b) => (b.maxHeight > a.maxHeight ? b : a));
    const eye = new THREE.Vector3(isle.cx + isle.half * 0.75, isle.maxHeight + 160, isle.cz + isle.half * 0.55);
    await g.freeCamera(eye, new THREE.Vector3(isle.cx, isle.maxHeight * 0.75, isle.cz), 7.1, "mar_de_nubes");
    return seconds(6);
  }
  const { dir, side } = await airborne(g);
  const s = g.session;
  if (!s) return;
  await seconds(0.4);
  const ahead = (d: number, lateral: number, up: number): THREE.Vector3 => s.vuelo.pos.clone().addScaledVector(dir, d).addScaledVector(side, lateral).add(new THREE.Vector3(0, up, 0));
  const foe = s.trafico.spawnFighter(ahead(620, 120, 60), ahead(1500, 0, 0));
  if (name === "cabina") {
    s.camara.vista = "cabina";
    s.camara.snap();
    s.objetivo = foe;
    return seconds(1.6);
  }
  s.combate.fire(WEAPONS.avispa, "avispa", ahead(6, 2, -1), dir, 140, foe, "jugador");
  await seconds(1.1);
  s.combate.blast(ahead(260, -45, 25), 1.8, "aire", 0);
  await seconds(0.35);
}

export async function runCapture(g: Game, name: CaptureName): Promise<void> {
  const preset = PRESETS[0];
  const { spec } = repairSpec(preset.ficha);
  g.efimero = true;
  g.pilot = {
    ...newPilot(), dinero: 12400, tutorialHecho: true, activo: "captura", bengalas: 12, municion: { avispa: 8, arpon: 4, martillo: 4, sirena: 2, cerilla: 24 },
    drones: [{ id: "captura", modelo: "vencejo", nombre: "Vencejo", casco: 100, bateria: 100, mejoras: [], armas: ["avispa", "avispa", "martillo", "cerilla"] }],
    maquina: name === "maquina" ? { tipo: "fabricar", modelo: "libelula", dron: "", total: 110, restante: 50 } : null,
  };
  await g.openWorld({
    id: "captura", nombre: spec.nombre, semilla: preset.semilla, origen: "preset", ficha: spec, estado: buildContracts(spec, newWorldState(spec), preset.semilla), avisos: [], creado: "", abierto: "",
  });
  await stage(g, name);
  g.session?.pause();
}
