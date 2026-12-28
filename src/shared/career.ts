import { DRONES, FLARE_PRICE, UPGRADES, WEAPONS } from "./catalog.ts";
import type { Contract, DroneModelId, FlightReport, MachineJob, Metrics, OwnedDrone, PilotState, WeaponId } from "./types.ts";

export const FREE_MODEL: DroneModelId = "vencejo";
const FREE_BUILD_SECONDS = 40;

/** Acción imposible, con un motivo que se puede enseñar tal cual. */
export class CareerError extends Error {}

const emptyMetrics = (): Metrics => ({ encargos: 0, completados: 0, derribos: 0, disparos: 0, impactos: 0, segundos: 0, metros: 0, objetivos: 0, danoRecibido: 0, ingresos: 0, puntuacion: 0 });

function makeDrone(modelo: DroneModelId, serie: number): OwnedDrone {
  const armas: WeaponId[] = [];
  for (let i = 0; i < DRONES[modelo].anclajes; i++) armas.push(i % 2 === 0 ? "avispa" : "martillo");
  return { id: `dron_${serie}`, modelo, nombre: `${DRONES[modelo].nombre} ${String(serie).padStart(2, "0")}`, casco: 100, bateria: 100, mejoras: [], armas };
}

export function newPilot(): PilotState {
  return {
    version: 1, dinero: 1200, drones: [makeDrone(FREE_MODEL, 1)], activo: "dron_1",
    municion: { avispa: 6, arpon: 0, martillo: 6, sirena: 1, cerilla: 12 }, bengalas: 16,
    maquina: null, metricas: emptyMetrics(), historial: [], mundoActual: "", tutorialHecho: false, serie: 1,
  };
}

function pay(p: PilotState, cost: number): PilotState {
  if (p.dinero < cost) throw new CareerError(`Faltan ${cost - p.dinero} créditos.`);
  return { ...p, dinero: p.dinero - cost };
}

export function score(r: Omit<FlightReport, "puntuacion">, c: Contract | null): number {
  if (r.resultado !== "exito") return Math.round(r.objetivos * 50);
  const accuracy = r.disparos ? r.impactos / r.disparos : 1;
  const speed = c ? Math.max(0, 1 - r.segundos / c.limiteSeg) : 0;
  return Math.max(0, Math.round((c?.riesgo ?? 1) * 500 + r.objetivos * 150 + accuracy * 600 + speed * 500 - r.danoRecibido * 5));
}

/** Cierra un vuelo: cobra si procede y acumula métricas. No toca el dron. */
export function settleContract(p: PilotState, c: Contract | null, flight: Omit<FlightReport, "ingresos" | "puntuacion" | "contrato" | "titulo">): { pilot: PilotState; report: FlightReport } {
  const ingresos = flight.resultado === "exito" && c ? c.pago : 0;
  const partial = { ...flight, contrato: c?.id ?? "", titulo: c?.titulo ?? "Vuelo libre", ingresos };
  const report: FlightReport = { ...partial, puntuacion: score(partial, c) };
  const m = { ...p.metricas };
  if (c) m.encargos++;
  if (c && flight.resultado === "exito") m.completados++;
  if (flight.resultado === "derribado") m.derribos++;
  for (const k of ["disparos", "impactos", "segundos", "metros", "objetivos", "danoRecibido", "ingresos", "puntuacion"] as const) m[k] += report[k];
  return { pilot: { ...p, dinero: p.dinero + ingresos, metricas: m, historial: [report, ...p.historial].slice(0, 50) }, report };
}

/** Derribo: se pierde el dron. El dinero y la partida siguen intactos. */
export function loseDrone(p: PilotState, droneId: string): PilotState {
  const drones = p.drones.filter((d) => d.id !== droneId);
  const maquina = p.maquina?.dron === droneId ? null : p.maquina;
  return { ...p, drones, maquina, activo: p.activo === droneId ? drones[0]?.id ?? "" : p.activo };
}

function start(p: PilotState, job: Omit<MachineJob, "restante">): PilotState {
  if (p.maquina) throw new CareerError("La máquina ya está trabajando.");
  return { ...p, maquina: { ...job, restante: job.total } };
}

/** El dron básico gratuito está disponible siempre, haya o no otros drones. */
export function startFreeBuild(p: PilotState): PilotState {
  return start(p, { tipo: "fabricar", modelo: FREE_MODEL, dron: "", total: FREE_BUILD_SECONDS });
}

export function startBuild(p: PilotState, modelo: DroneModelId): PilotState {
  return start(pay(p, DRONES[modelo].precio), { tipo: "fabricar", modelo, dron: "", total: DRONES[modelo].fabricacion });
}

export function repairQuote(d: OwnedDrone): { precio: number; segundos: number } {
  const damage = Math.max(0, 100 - d.casco) / 100;
  return { precio: Math.ceil(DRONES[d.modelo].precio * 0.35 * damage), segundos: Math.ceil(8 + DRONES[d.modelo].fabricacion * 0.6 * damage) };
}

export function startRepair(p: PilotState, droneId: string): PilotState {
  const d = p.drones.find((x) => x.id === droneId);
  if (!d) throw new CareerError("Ese dron ya no está en el hangar.");
  if (d.casco >= 100) throw new CareerError("Ese dron no tiene daños.");
  const q = repairQuote(d);
  return start(pay(p, q.precio), { tipo: "reparar", modelo: d.modelo, dron: d.id, total: q.segundos });
}

export function tickMachine(p: PilotState, seconds: number): PilotState {
  if (!p.maquina || p.maquina.restante <= 0) return p;
  return { ...p, maquina: { ...p.maquina, restante: Math.max(0, p.maquina.restante - seconds) } };
}

export function collectMachine(p: PilotState): PilotState {
  const job = p.maquina;
  if (!job) throw new CareerError("La máquina está vacía.");
  if (job.restante > 0) throw new CareerError("La máquina aún no ha terminado.");
  if (job.tipo === "reparar") {
    return { ...p, maquina: null, drones: p.drones.map((d) => (d.id === job.dron ? { ...d, casco: 100, bateria: 100 } : d)) };
  }
  const serie = p.serie + 1;
  const drone = makeDrone(job.modelo, serie);
  return { ...p, serie, maquina: null, drones: [...p.drones, drone], activo: p.activo || drone.id };
}

export function buyAmmo(p: PilotState, id: WeaponId | "bengala", amount: number): PilotState {
  if (!Number.isInteger(amount) || amount < 1) throw new CareerError("La cantidad tiene que ser un número entero positivo.");
  const paid = pay(p, amount * (id === "bengala" ? FLARE_PRICE : WEAPONS[id].precio));
  if (id === "bengala") return { ...paid, bengalas: paid.bengalas + amount };
  return { ...paid, municion: { ...paid.municion, [id]: paid.municion[id] + amount } };
}

export function buyUpgrade(p: PilotState, droneId: string, upgradeId: string): PilotState {
  const up = UPGRADES[upgradeId];
  const d = p.drones.find((x) => x.id === droneId);
  if (!up || !d) throw new CareerError("Esa mejora no se puede montar.");
  if (d.mejoras.includes(upgradeId)) throw new CareerError("Ese dron ya la lleva.");
  const paid = pay(p, up.precio);
  return { ...paid, drones: paid.drones.map((x) => (x.id === droneId ? { ...x, mejoras: [...x.mejoras, upgradeId] } : x)) };
}

export function rechargeCost(d: OwnedDrone): number {
  return Math.ceil(Math.max(0, 100 - d.bateria) * 0.8);
}

/** Si no hay dinero, carga hasta donde alcance: nadie se queda en tierra. */
export function rechargeDrone(p: PilotState, droneId: string): PilotState {
  const d = p.drones.find((x) => x.id === droneId);
  if (!d) throw new CareerError("Ese dron ya no está en el hangar.");
  const cost = Math.min(rechargeCost(d), Math.max(0, p.dinero));
  const bateria = cost >= rechargeCost(d) ? 100 : Math.max(60, d.bateria + cost / 0.8);
  return { ...p, dinero: p.dinero - cost, drones: p.drones.map((x) => (x.id === droneId ? { ...x, bateria } : x)) };
}
