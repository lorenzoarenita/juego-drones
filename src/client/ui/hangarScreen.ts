import * as THREE from "three";
import { buyAmmo, buyUpgrade, FREE_MODEL, rechargeCost, rechargeDrone, repairQuote, startBuild, startFreeBuild, startRepair } from "../../shared/career.ts";
import { DRONES, droneStats, FLARE_PRICE, UPGRADES, WEAPONS } from "../../shared/catalog.ts";
import { RESOURCES, type Contract, type DroneModelId, type OwnedDrone, type WeaponId } from "../../shared/types.ts";
import type { Game } from "../game.ts";
import type { HangarView } from "../models/hangar.ts";
import { api } from "./api.ts";
import { attachCheat, type CheatField } from "./cheatField.ts";
import { button, choice, duration, field, h, hour, money, notify, number, type Child } from "./dom.ts";
import { INK, stroke, write } from "./ink.ts";
import { saveWorldFile, settingsPanel } from "./screens.ts";
import { KIND_NAMES, RESOURCE_NAMES, riskName, standing, WEATHER_NAMES } from "./words.ts";

const SECTIONS = {
  encargos: { nombre: "Encargos", vista: "tablon" }, maquina: { nombre: "Máquina", vista: "maquina" }, drones: { nombre: "Drones", vista: "dron" },
  armeria: { nombre: "Armería", vista: "dron" }, mundo: { nombre: "Archipiélago", vista: "puerta" }, ajustes: { nombre: "Ajustes", vista: "general" },
} satisfies Record<string, { nombre: string; vista: HangarView }>;
export type Section = keyof typeof SECTIONS;

const WEAPON_IDS = Object.keys(WEAPONS) as WeaponId[];
const MODEL_IDS = Object.keys(DRONES) as DroneModelId[];

/** Panel del hangar: el taller se ve al fondo y la cámara acompaña a cada apartado. */
export class HangarScreen {
  readonly root: HTMLElement;
  private section: Section = "encargos";
  private chosen = "";
  private replies: Record<string, string> = {};
  private live: CheatField[] = [];
  private progress: { bar: HTMLProgressElement; text: HTMLElement } | null = null;
  private readonly head = h("header", { class: "cabecera" });
  private readonly nav = h("nav", { "aria-label": "Hangar" });
  private readonly body = h("section", { class: "panel" });
  private readonly board = document.createElement("canvas");
  private readonly texture: THREE.CanvasTexture;

  constructor(private readonly g: Game) {
    this.root = h("main", { class: "hangar" }, this.head, this.nav, this.body);
    this.board.width = 1024;
    this.board.height = 660;
    this.texture = new THREE.CanvasTexture(this.board);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    g.hangar.tablon.setTexture(this.texture);
    this.go("encargos");
  }

  go(s: Section): void {
    this.section = s;
    this.g.vista = SECTIONS[s].vista;
    this.render();
    this.body.scrollTop = 0;
  }

  private cheat(nombre: string, leer: () => number, escribir: (v: number) => void, texto: () => string, max: number, min = 0): HTMLElement {
    const g = this.g;
    const f = attachCheat({
      nombre, objetivo: { leer, escribir, min, max, entero: true }, activo: () => g.settings.trucos, texto, cambiado: () => {
        g.commit(g.pilot);
        this.g.voces.good();
      },
    });
    this.live.push(f);
    return f.el;
  }

  render(): void {
    const g = this.g;
    const scroll = this.body.scrollTop;
    const focused = this.root.contains(document.activeElement) ? document.activeElement?.textContent : null;
    this.live = [];
    this.progress = null;
    this.head.replaceChildren(
      h("div", null, h("h1", null, g.ficha.nombre), h("p", null, `Día ${g.estado.dia}, ${hour(g.estado.hora)}`)),
      h("p", { class: "dinero" }, this.cheat("créditos", () => g.pilot.dinero, (v) => (g.pilot = { ...g.pilot, dinero: v }), () => money(g.pilot.dinero), 1e9)));
    this.nav.replaceChildren(...(Object.keys(SECTIONS) as Section[]).map((s) => h("button", { type: "button", "aria-current": s === this.section ? "page" : undefined, onclick: () => this.go(s) }, SECTIONS[s].nombre)));
    this.body.replaceChildren(h("h2", null, SECTIONS[this.section].nombre), ...this[this.section]().filter((c): c is Node | string => c !== null && c !== false));
    this.body.scrollTop = scroll;
    if (focused) Array.from(this.root.querySelectorAll("button")).find((b) => b.textContent === focused)?.focus({ preventScroll: true });
    this.paintBoard();
  }

  /** Solo lo que cambia solo: la máquina trabajando. */
  tick(): void {
    const job = this.g.pilot.maquina;
    if (!this.progress || !job) return;
    this.progress.bar.value = 1 - job.restante / Math.max(1, job.total);
    const text = `Quedan ${duration(Math.max(0, job.restante))}`;
    if (this.progress.text.textContent !== text) this.progress.text.textContent = text;
  }

  // ---------- encargos

  encargos(): Child[] {
    const g = this.g;
    const list = g.estado.encargos;
    const c = list.find((x) => x.id === this.chosen) ?? null;
    const more = button("Buscar más encargos", async () => {
      await g.saved();
      const r = await api.contracts(g.mundo?.id ?? "");
      g.setEstado(r.estado);
      if (r.aviso) notify(r.aviso, "info");
    });
    if (c) return this.contract(c);
    return [
      h("div", { class: "fila" }, button(g.pilot.tutorialHecho ? "Vuelo libre" : "Vuelo de práctica", () => g.launch(null), { clase: g.pilot.tutorialHecho ? "" : "principal" }), more),
      !g.pilot.tutorialHecho && h("p", null, "Si es tu primera vez, empieza por la práctica: enseña a volar en pocos minutos."),
      list.length === 0 && h("p", null, "El tablón está vacío. Busca más encargos o sal a volar por tu cuenta."),
      h("ul", { class: "lista encargos" }, ...list.map((x) => h("li", null, h("button", {
        type: "button", onclick: () => {
          this.chosen = x.id;
          this.render();
          this.body.scrollTop = 0;
        },
      }, h("strong", null, x.titulo), h("span", null, `${KIND_NAMES[x.tipo]} para ${this.faction(x.cliente)}`), h("span", null, `${money(x.pago)}, riesgo ${riskName(x.riesgo)}`))))),
    ];
  }

  private faction(id: string): string {
    return this.g.ficha.facciones.find((f) => f.id === id)?.nombre ?? "nadie conocido";
  }

  private contract(c: Contract): Child[] {
    const g = this.g;
    const place = g.lugar.arena.sitio(c.objetivo)?.sitio.nombre ?? "Desconocido";
    const isle = g.ficha.islas.find((i) => i.id === c.isla)?.nombre ?? "";
    const d = c.defensas;
    const guard = ([[d.radares, "radar", "radares"], [d.baterias, "batería", "baterías"], [d.cazas, "caza", "cazas"], [d.enjambre, "dron de enjambre", "drones de enjambre"]] as const).filter(([n]) => n > 0).map(([n, one, many]) => `${n} ${n === 1 ? one : many}`);
    const drone = g.activo;
    const heavy = drone !== null && c.cargaKg > droneStats(drone).cargaKg;
    const rows: [string, string][] = [
      ["Cliente", this.faction(c.cliente)], ["Contra", c.contra ? this.faction(c.contra) : "Nadie en concreto"], ["Destino", isle ? `${place}, en ${isle}` : place], ["Salida", `${hour(c.hora)}, ${WEATHER_NAMES[c.clima].toLowerCase()}`],
      ["Defensas", guard.join(", ") || "Ninguna a la vista"], ["Tiempo", c.tipo === "defensa" ? "Hasta que dejen de venir" : duration(c.limiteSeg)],
    ];
    if (c.cargaKg > 0) rows.push(["Carga", `${number(c.cargaKg)} kg`]);
    return [
      h("h3", { class: "grande" }, c.titulo), h("p", { class: "entrada" }, c.texto), c.pista ? h("p", null, `Dicen que ${c.pista.charAt(0).toLowerCase()}${c.pista.slice(1)}`) : null,
      h("dl", null, ...rows.flatMap(([k, v]) => [h("dt", null, k), h("dd", null, v)])),
      h("p", { class: "pago" }, money(c.pago), h("span", null, `riesgo ${riskName(c.riesgo)}`)),
      h("div", { class: "fila" }, button("Aceptar y despegar", () => g.launch(c), { clase: "principal", motivo: !drone ? "No tienes ningún dron" : heavy ? `${drone.nombre} no puede con tanta carga` : null }),
        button("Volver al tablón", () => {
          this.chosen = "";
          this.render();
        })),
    ];
  }

  // ---------- máquina

  maquina(): Child[] {
    const g = this.g;
    const { pilot } = g;
    const job = pilot.maquina;
    const out: Child[] = [];
    if (job) {
      const bar = h("progress", { max: 1, value: 0, "aria-label": "Avance de la máquina" });
      const text = h("p", null);
      this.progress = { bar, text };
      out.push(h("h3", { class: "grande" }, `${job.tipo === "fabricar" ? "Fabricando" : "Reparando"} ${DRONES[job.modelo].nombre}`), bar, text,
        h("p", { class: "fila" }, "Segundos que faltan", this.cheat("los segundos", () => pilot.maquina?.restante ?? 0, (v) => (g.pilot = { ...g.pilot, maquina: g.pilot.maquina && { ...g.pilot.maquina, restante: v } }), () => number(Math.ceil(g.pilot.maquina?.restante ?? 0)), 1e5)));
      this.tick();
    } else out.push(h("p", { class: "entrada" }, "La máquina está libre. Dale un plano y chatarra, y te devolverá un dron."));
    const busy = job ? "La máquina está ocupada" : null;
    if (pilot.drones.length === 0) out.push(button(`Hacer un ${DRONES[FREE_MODEL].nombre} gratis`, () => g.commit(startFreeBuild(g.pilot)), { clase: "principal", motivo: busy }));
    const hurt = pilot.drones.filter((d) => d.casco < 100);
    if (hurt.length) out.push(h("h3", null, "Por reparar"), h("ul", { class: "lista" }, ...hurt.map((d) => this.repair(d, busy))));
    out.push(h("h3", null, "Planos"), h("ul", { class: "lista" }, ...MODEL_IDS.map((id) => {
      const m = DRONES[id];
      return h("li", null, h("div", null, h("strong", null, m.nombre), h("small", null, m.papel), h("p", null, m.descripcion), h("small", null, `${number(m.velMax * 3.6)} km/h, ${m.anclajes} anclajes, ${number(m.cargaKg)} kg de carga, ${duration(m.fabricacion)} de trabajo`)),
        button(`Fabricar por ${money(m.precio)}`, () => g.commit(startBuild(g.pilot, id)), { motivo: busy ?? this.short(m.precio) }));
    })), button("Ver todas las máquinas de cerca", () => g.openShowroom()));
    return out;
  }

  private short(price: number): string | null {
    const gap = price - this.g.pilot.dinero;
    return gap > 0 ? `Te faltan ${money(gap)}` : null;
  }

  private repair(d: OwnedDrone, busy: string | null): HTMLElement {
    const q = repairQuote(d);
    return h("li", null, h("div", null, h("strong", null, d.nombre), h("small", null, `Casco al ${Math.round(d.casco)} %, ${duration(q.segundos)} de trabajo`)),
      button(`Reparar por ${money(q.precio)}`, () => this.g.commit(startRepair(this.g.pilot, d.id)), { motivo: busy ?? this.short(q.precio) }));
  }

  // ---------- drones

  drones(): Child[] {
    const g = this.g;
    const { drones } = g.pilot;
    const d = g.activo;
    if (!d) return [h("p", null, "No tienes ningún dron. La máquina te está haciendo uno."), button("Ir a la máquina", () => this.go("maquina"), { clase: "principal" })];
    const edit = (change: Partial<OwnedDrone>): void => g.commit({ ...g.pilot, drones: g.pilot.drones.map((x) => (x.id === d.id ? { ...x, ...change } : x)) });
    const s = droneStats(d);
    const name: HTMLInputElement = h("input", { type: "text", maxlength: 32, value: d.nombre, onchange: () => edit({ nombre: name.value.trim() || DRONES[d.modelo].nombre }) });
    const mounts: (WeaponId | "")[] = Array.from({ length: s.anclajes }, (_, i) => d.armas[i] ?? "");
    const pct = (key: "casco" | "bateria"): HTMLElement => this.cheat(key === "casco" ? "el casco" : "la batería", () => g.activo?.[key] ?? 0, (v) => (g.pilot = { ...g.pilot, drones: g.pilot.drones.map((x) => (x.id === d.id ? { ...x, [key]: v } : x)) }), () => `${Math.round(g.activo?.[key] ?? 0)} %`, 100, key === "casco" ? 1 : 0);
    const rows: [string, Child][] = [["Casco", pct("casco")], ["Batería", pct("bateria")], ["Velocidad", `${number(s.velMax * 3.6)} km/h`], ["Se sostiene desde", `${number(s.velPerdida * 3.6)} km/h`], ["Huella en el radar", `${number(s.firma * 100)} %`], ["Sensores", `${number(s.sensores / 1000)} km`], ["Carga", `${number(s.cargaKg)} kg`]];
    const cost = rechargeCost(d);
    return [
      drones.length > 1 && field("Dron", choice(d.id, drones.map((x) => [x.id, `${x.nombre}, ${DRONES[x.modelo].papel.toLowerCase()}`] as const), (id) => g.commit({ ...g.pilot, activo: id }))),
      h("h3", { class: "grande" }, DRONES[d.modelo].nombre), h("p", null, DRONES[d.modelo].descripcion), field("Nombre", name),
      h("dl", null, ...rows.flatMap(([k, v]) => [h("dt", null, k), h("dd", null, v)])),
      h("div", { class: "fila" }, d.bateria < 100 && button(`Cargar por ${money(cost)}`, () => g.commit(rechargeDrone(g.pilot, d.id)), { motivo: this.short(cost) }), d.casco < 100 && button("Repararlo en la máquina", () => this.go("maquina"))),
      h("h3", null, "Armas montadas"),
      h("div", { class: "rejilla" }, ...mounts.map((a, i) => field(`Anclaje ${i + 1}`, choice<WeaponId | "">(a, [["", "Vacío"], ...WEAPON_IDS.map((w) => [w, `${WEAPONS[w].nombre}, tienes ${g.pilot.municion[w]}`] as const)], (v) => {
        mounts[i] = v;
        edit({ armas: mounts.filter((x): x is WeaponId => x !== "") });
      })))),
      h("h3", null, "Mejoras"),
      h("ul", { class: "lista" }, ...Object.values(UPGRADES).map((u) => h("li", null, h("div", null, h("strong", null, u.nombre), h("p", null, u.descripcion)),
        d.mejoras.includes(u.id) ? h("small", null, "Instalada") : button(`Instalar por ${money(u.precio)}`, () => g.commit(buyUpgrade(g.pilot, d.id, u.id)), { motivo: this.short(u.precio) })))),
    ];
  }

  // ---------- armería

  armeria(): Child[] {
    const g = this.g;
    const row = (nombre: string, texto: string, precio: number, leer: () => number, escribir: (v: number) => void, buy: (n: number) => void): HTMLElement => h("li", null,
      h("div", null, h("strong", null, nombre), h("p", null, texto)), h("p", { class: "existencias" }, this.cheat(nombre, leer, escribir, () => number(leer()), 999)),
      h("div", { class: "fila" }, button(`1 por ${money(precio)}`, () => buy(1), { motivo: this.short(precio) }), g.pilot.dinero >= precio * 6 && button(`6 por ${money(precio * 6)}`, () => buy(6))));
    return [h("p", null, "La munición es de todos tus drones. Móntala en el apartado Drones."),
      h("ul", { class: "lista" }, ...WEAPON_IDS.map((id) => row(WEAPONS[id].nombre, WEAPONS[id].descripcion, WEAPONS[id].precio, () => g.pilot.municion[id], (v) => (g.pilot = { ...g.pilot, municion: { ...g.pilot.municion, [id]: v } }), (n) => g.commit(buyAmmo(g.pilot, id, n)))),
        row("Bengalas", "Engañan a los misiles que buscan calor.", FLARE_PRICE, () => g.pilot.bengalas, (v) => (g.pilot = { ...g.pilot, bengalas: v }), (n) => g.commit(buyAmmo(g.pilot, "bengala", n))))];
  }

  // ---------- archipiélago

  mundo(): Child[] {
    const g = this.g;
    const { ficha, estado } = g;
    const m = g.pilot.metricas;
    const ruined = Object.entries(estado.destruidos);
    const site = (id: string): string => g.lugar.arena.sitio(id)?.sitio.nombre ?? id;
    return [
      h("p", { class: "entrada" }, ficha.lema), h("p", null, ficha.historia),
      h("h3", null, "Bandos"),
      h("ul", { class: "lista" }, ...ficha.facciones.map((f) => h("li", null, h("div", null, h("strong", null, f.nombre), h("p", null, f.descripcion)),
        h("p", { class: "existencias" }, this.cheat(`tu fama con ${f.nombre}`, () => estado.reputacion[f.id] ?? 0, (v) => (estado.reputacion[f.id] = v), () => number(estado.reputacion[f.id] ?? 0), 100, -100), h("small", null, standing(estado.reputacion[f.id] ?? 0)))))),
      h("h3", null, "Gente"),
      h("ul", { class: "lista" }, ...ficha.personajes.map((p) => h("li", null,
        h("div", null, h("strong", null, p.nombre), h("small", null, p.papel), this.replies[p.id] ? h("blockquote", null, this.replies[p.id]) : null),
        button("Hablar", async () => {
          const r = await api.talk(g.mundo?.id ?? "", p.id, `El piloto llama desde su hangar el día ${estado.dia}.`);
          this.replies[p.id] = r.texto;
          g.voces.radio(p, r.texto);
          this.render();
        })))),
      h("h3", null, "Lo que falta en cada isla"),
      h("table", null, h("thead", null, h("tr", null, h("th", { scope: "col" }, "Isla"), ...RESOURCES.map((r) => h("th", { scope: "col" }, RESOURCE_NAMES[r])))),
        h("tbody", null, ...ficha.islas.filter((i) => estado.escasez[i.id]).map((i) => h("tr", null, h("th", { scope: "row" }, i.nombre), ...RESOURCES.map((r) => h("td", null, h("meter", { min: 0, max: 1, value: estado.escasez[i.id][r], "aria-label": `Escasez de ${RESOURCE_NAMES[r].toLowerCase()} en ${i.nombre}` }))))))),
      ruined.length > 0 && h("h3", null, "En ruinas"),
      ruined.length > 0 && h("ul", { class: "simple" }, ...ruined.map(([id, d]) => h("li", null, `${site(id)}, en pie de nuevo el día ${d.reconstruyeDia}`))),
      h("h3", null, "Crónica"),
      estado.cronica.length ? h("ul", { class: "simple" }, ...estado.cronica.slice(-12).reverse().map((t) => h("li", null, t))) : h("p", null, "Aún no ha pasado nada digno de contarse."),
      estado.secretosVistos > 0 && h("h3", null, "Lo que no se cuenta"),
      estado.secretosVistos > 0 && h("ul", { class: "simple" }, ...ficha.secretos.slice(0, estado.secretosVistos).map((t) => h("li", null, t))),
      h("h3", null, "Tu historial"),
      h("dl", null, ...([["Encargos cumplidos", `${m.completados} de ${m.encargos}`], ["Ganado", money(m.ingresos)], ["Horas de vuelo", (m.segundos / 3600).toFixed(1).replace(".", ",")], ["Drones perdidos", number(m.derribos)], ["Puntuación", number(m.puntuacion)]] as const).flatMap(([k, v]) => [h("dt", null, k), h("dd", null, v)])),
      h("div", { class: "fila" }, button("Exportar este mundo", async () => {
        await g.saved();
        saveWorldFile(ficha.nombre, await api.exportWorld(g.mundo?.id ?? ""));
      }), button("Cambiar de archipiélago", async () => {
        await g.saved();
        await g.showWorlds();
      })),
    ];
  }

  ajustes(): Child[] {
    return [settingsPanel(this.g, false)];
  }

  /** El tablón del taller enseña los mismos encargos que el panel. */
  private paintBoard(): void {
    const c = this.board.getContext("2d");
    if (!c) return;
    const { width: w, height } = this.board;
    c.fillStyle = "#000";
    c.fillRect(0, 0, w, height);
    write(c, "ENCARGOS", 44, 58, 44, { color: INK.claro, peso: 700 });
    write(c, `DÍA ${this.g.estado.dia}`, w - 44, 58, 32, { align: "right" });
    stroke(c, [[44, 98], [w - 44, 98]], INK.linea, 3);
    this.g.estado.encargos.slice(0, 7).forEach((x, i) => {
      const y = 146 + i * 70;
      const on = x.id === this.chosen;
      if (on) {
        c.fillStyle = INK.linea;
        c.fillRect(30, y - 30, w - 60, 60);
      }
      write(c, x.titulo, 44, y, 30, { color: on ? "#000" : INK.linea, max: w - 330 });
      write(c, money(x.pago), w - 44, y, 30, { color: on ? "#000" : INK.claro, align: "right", max: 220 });
    });
    if (this.g.estado.encargos.length === 0) write(c, "Nada por ahora", 44, 150, 30);
    this.texture.needsUpdate = true;
  }
}
