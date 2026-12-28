import { WEAPONS } from "../../shared/catalog.ts";
import { PRESETS } from "../../shared/presets.ts";
import type { FlightReport, QualityName, Settings } from "../../shared/types.ts";
import type { Game } from "../game.ts";
import { ACTION_NAMES, ACTIONS, codeLabel, type Action } from "../game/input.ts";
import type { Session } from "../game/session.ts";
import { api, type WorldRow } from "./api.ts";
import { attachCheat, type CheatField } from "./cheatField.ts";
import { ask, button, choice, duration, field, h, money, notify, number, run } from "./dom.ts";
import { distance } from "./ink.ts";
import { QUALITY_NAMES, RESULT_NAMES } from "./words.ts";

/** Clave de la IA: guardar, probar y borrar. */
function keyForm(g: Game, done: () => unknown): HTMLElement {
  const input = h("input", { type: "password", autocomplete: "off", spellcheck: "false", placeholder: g.clave.presente ? g.clave.oculta : "Pega aquí tu clave" });
  const save = async (): Promise<void> => {
    if (!input.value.trim()) throw new Error("Pega primero la clave.");
    g.clave = await api.saveKey(input.value.trim());
    input.value = "";
    const test = await api.testKey();
    notify(test.mensaje, test.ok ? "exito" : "alerta");
    if (test.ok) await done();
  };
  return h("div", { class: "grupo" },
    field("Clave de la IA", input, g.clave.origen === "entorno" ? "Ahora mismo se usa la de la variable FREEAI_API_KEY." : "Se guarda cifrada en este ordenador."),
    h("div", { class: "fila" }, button("Guardar y probar", save, { clase: "principal" }),
      g.clave.origen === "guardada" && button("Borrar la clave", async () => {
        if (!(await ask("Borrar la clave", "El juego seguirá funcionando con su propio generador de mundos.", "Borrar"))) return;
        g.clave = await api.clearKey();
        await done();
      })));
}

export function firstRun(g: Game): HTMLElement {
  const go = async (): Promise<void> => {
    await g.patch({ primeraVez: false });
    await g.showWorlds();
  };
  return h("main", { class: "centro ancho" },
    h("h1", { class: "titulo" }, "Fósforo y Sal"),
    h("p", { class: "entrada" }, "Pilotas drones con misiles para quien pague. Cada archipiélago tiene su historia, sus bandos y sus deudas, y se levanta entero desde cero."),
    h("p", null, "Con una clave de IA, los mundos y los encargos los escribe un modelo de lenguaje. Sin ella, los escribe el propio juego."),
    keyForm(g, go), button("Jugar sin clave", go));
}

export function worldsScreen(g: Game, worlds: WorldRow[]): HTMLElement {
  const make = async (req: Parameters<typeof api.create>[0]): Promise<void> => {
    const step = g.loading("Escribiendo un archipiélago");
    step(0.1, req.modo === "ia" ? "El modelo decide bandos, islas y conflictos. Puede tardar unos minutos." : "Decidiendo bandos, islas y conflictos");
    try {
      await g.openWorld(await api.create(req));
    } catch (e) {
      await g.showWorlds();
      throw e;
    }
  };
  const idea = h("textarea", { rows: 3, maxlength: 600, placeholder: "Islas volcánicas donde una eléctrica y los pescadores se pelean por el agua" });
  const file = h("input", {
    type: "file", accept: ".json,application/json", class: "oculto", onchange: () => void run(null, async () => {
      const f = file.files?.[0];
      file.value = "";
      if (f) await g.openWorld(await api.importWorld(await f.text()));
    }),
  });
  const rows = worlds.map((w) => h("li", null,
    h("div", null, h("strong", null, w.nombre), w.id === g.pilot.mundoActual && h("small", null, "El último que pisaste")),
    h("div", { class: "fila" },
      button("Entrar", async () => g.openWorld(await api.open(w.id)), { clase: w.id === g.pilot.mundoActual ? "principal" : "" }),
      button("Exportar", async () => {
        download2(w.nombre, await api.exportWorld(w.id));
      }),
      button("Borrar", async () => {
        if (!(await ask(`Borrar ${w.nombre}`, "Se pierden sus encargos, su crónica y lo que destruiste. Tu dinero y tus drones se quedan contigo.", "Borrar el mundo"))) return;
        await api.remove(w.id);
        await g.showWorlds();
      }))));
  return h("main", { class: "centro ancho" },
    h("h1", { class: "titulo" }, "Fósforo y Sal"),
    h("section", null, h("h2", null, "Tus archipiélagos"), worlds.length ? h("ul", { class: "lista" }, ...rows) : h("p", null, "Todavía no has pisado ninguno. Crea el primero aquí abajo.")),
    h("section", null, h("h2", null, "Uno nuevo"), field("Tu idea, si tienes alguna", idea),
      h("div", { class: "fila" },
        button("Crear con la IA", () => make({ modo: "ia", idea: idea.value.trim() }), { clase: worlds.length ? "" : "principal", motivo: g.clave.presente ? null : "Falta la clave" }),
        button("Crear sin IA", () => make({ modo: "reserva" })), button("Importar un archivo", () => file.click()), file),
      h("h3", null, "Ya escritos"),
      h("div", { class: "fila" }, ...PRESETS.map((p) => button(typeof p.ficha.nombre === "string" ? p.ficha.nombre : p.id, () => make({ modo: "preset", presetId: p.id }))))),
    h("details", null, h("summary", null, "Ajustes"), settingsPanel(g, false)));
}

function download2(nombre: string, content: string): void {
  const safe = nombre.normalize("NFD").replace(/[^\w ]/g, "").trim().replace(/\s+/g, "_") || "mundo";
  const url = URL.createObjectURL(new Blob([content], { type: "application/json" }));
  h("a", { href: url, download: `${safe}.fosforo.json` }).click();
  window.setTimeout(() => URL.revokeObjectURL(url), 10000);
}

export const saveWorldFile = download2;

function check(label: string, value: boolean, change: (v: boolean) => unknown): HTMLElement {
  const el: HTMLInputElement = h("input", { type: "checkbox", checked: value, onchange: () => void run(null, () => change(el.checked)) });
  return h("label", { class: "marca" }, el, label);
}

function controls(g: Game): HTMLElement {
  const body = h("tbody", null);
  const paint = (): void => {
    const code = (a: Action, pad: boolean): string => g.settings.controles[pad ? `${a}.mando` : a] ?? (pad ? ACTIONS[a].mando : ACTIONS[a].tecla);
    const cell = (a: Action, pad: boolean): HTMLElement => {
      const b: HTMLButtonElement = h("button", {
        type: "button", "aria-label": `${ACTIONS[a].nombre}: ${codeLabel(code(a, pad))}`, onclick: () => {
          b.textContent = pad ? "Pulsa un botón" : "Pulsa una tecla";
          g.input.startCapture(pad, (c) => void run(null, async () => {
            if (c) {
              const other = ACTION_NAMES.find((x) => x !== a && code(x, pad) === c);
              if (other) notify(`${codeLabel(c)} también sirve para: ${ACTIONS[other].nombre}`, "alerta");
              await g.patch({ controles: { ...g.settings.controles, [pad ? `${a}.mando` : a]: c } });
            }
            paint();
          }));
        },
      }, codeLabel(code(a, pad)));
      return h("td", null, b);
    };
    body.replaceChildren(...ACTION_NAMES.map((a) => h("tr", null, h("th", { scope: "row" }, ACTIONS[a].nombre), cell(a, false), cell(a, true))));
  };
  paint();
  return h("details", null, h("summary", null, "Controles"),
    h("table", null, h("thead", null, h("tr", null, h("th", { scope: "col" }, "Acción"), h("th", { scope: "col" }, "Teclado"), h("th", { scope: "col" }, "Mando"))), body),
    button("Restaurar los de fábrica", async () => {
      await g.patch({ controles: {} });
      paint();
    }));
}

export function settingsPanel(g: Game, flying: boolean): HTMLElement {
  const s = g.settings;
  const volume = (key: keyof Settings["volumen"], name: string): HTMLElement => {
    const el = h("input", {
      type: "range", min: 0, max: 1, step: 0.05, value: s.volumen[key],
      oninput: () => {
        g.settings = { ...g.settings, volumen: { ...g.settings.volumen, [key]: Number(el.value) } };
        g.applySettings();
      },
      onchange: () => void run(null, () => g.patch({ volumen: g.settings.volumen })),
    });
    return field(name, el);
  };
  const sens: HTMLInputElement = h("input", { type: "range", min: 0.2, max: 3, step: 0.1, value: s.sensibilidad, onchange: () => void run(null, () => g.patch({ sensibilidad: Number(sens.value) })) });
  const base = h("input", { type: "url", value: s.baseURL, spellcheck: "false" });
  const model = h("input", { type: "text", value: s.modelo, spellcheck: "false" });
  return h("div", { class: "ajustes" },
    h("section", null, h("h3", null, "Imagen"),
      field("Calidad", choice<QualityName>(s.calidad, Object.entries(QUALITY_NAMES) as [QualityName, string][], (q) => g.changeQuality(q), flying), flying ? "Se cambia desde el hangar." : "Al cambiarla se vuelve a levantar el mundo."),
      check("Bajar la resolución si falta fluidez", s.resolucionDinamica, (v) => g.patch({ resolucionDinamica: v })),
      check("Pantallas de monitor antiguo", s.monitorAntiguo, (v) => g.patch({ monitorAntiguo: v })),
      field("Fósforo", choice(s.fosforo, [["ambar", "Ámbar"], ["verde", "Verde"]], (v) => g.patch({ fosforo: v })))),
    h("section", null, h("h3", null, "Sonido"), check("Silencio", s.silencio, (v) => g.patch({ silencio: v })),
      volume("general", "General"), volume("musica", "Música"), volume("motores", "Motores"), volume("efectos", "Efectos"), volume("radio", "Radio")),
    h("section", null, h("h3", null, "Mandos"), field("Sensibilidad", sens), check("Invertir el eje vertical", s.invertirY, (v) => g.patch({ invertirY: v })),
      check("Cambiar cifras a mano", s.trucos, (v) => g.patch({ trucos: v })), h("small", null, "Pulsa cualquier cifra tuya y escribe +100, -50 o 500."), controls(g)),
    !flying && h("section", null, h("h3", null, "Inteligencia artificial"), keyForm(g, () => g.pantalla?.render()),
      field("Dirección", base), field("Modelo", model), button("Guardar dirección y modelo", async () => {
        await g.patch({ baseURL: base.value.trim(), modelo: model.value.trim() });
        notify("Dirección y modelo guardados", "exito");
      })));
}

export function pauseScreen(g: Game, s: Session): HTMLElement {
  const m = s.mision;
  const running = m?.estado === "curso";
  return h("main", { class: "centro ancho velo" }, h("h1", null, "Pausa"), h("p", null, m ? m.texto : "Vuelo libre"),
    h("div", { class: "fila" }, button("Seguir volando", () => g.resume(), { clase: "principal" }),
      s.tutorial && !s.tutorial.acabado && button("Saltar las lecciones", () => {
        s.tutorial?.skip(s.combate);
        g.resume();
      }),
      button(running ? "Abandonar el encargo" : "Volver al hangar", async () => {
        if (running && !(await ask("Abandonar el encargo", "No cobrarás y tu cliente lo recordará. El dron vuelve solo al hangar.", "Abandonar"))) return;
        g.resume();
        s.abandon();
      })),
    h("details", null, h("summary", null, "Ajustes"), settingsPanel(g, true)));
}

export function reportScreen(g: Game, r: FlightReport): HTMLElement {
  const aim = r.disparos ? `${r.impactos} de ${r.disparos}` : "Ninguno";
  const rows: [string, string][] = [["Duración", duration(r.segundos)], ["Recorrido", distance(r.metros)], ["Disparos con blanco", aim], ["Objetivos", number(r.objetivos)], ["Daño recibido", `${number(r.danoRecibido)} %`]];
  const free = !r.contrato;
  return h("main", { class: "centro ancho" },
    h("p", null, r.titulo || "Vuelo libre"), h("h1", null, free && r.resultado === "exito" ? "De vuelta en casa" : RESULT_NAMES[r.resultado]),
    h("div", { class: "cifras" }, h("p", null, h("strong", null, money(r.ingresos)), "ganados"), h("p", null, h("strong", null, number(r.puntuacion)), "puntos")),
    h("dl", null, ...rows.flatMap(([k, v]) => [h("dt", null, k), h("dd", null, v)])),
    r.resultado === "derribado" && h("p", null, "La máquina puede hacerte otro Vencejo sin cobrarte nada."),
    button("Al hangar", () => g.enterHangar(), { clase: "principal" }));
}

export interface FlightValues {
  el: HTMLElement;
  update(visible: boolean): void;
}

/** Cifras del vuelo que se cambian en el momento, con el ratón suelto o en pausa. */
export function flightValues(g: Game, s: Session): FlightValues {
  const fields: CheatField[] = [];
  const row = (nombre: string, leer: () => number, escribir: (v: number) => void, max: number, unit = ""): HTMLElement => {
    const f = attachCheat({ nombre, objetivo: { leer, escribir, min: 0, max, entero: true }, activo: () => true, texto: () => `${number(Math.ceil(leer()))}${unit}`, cambiado: () => {} });
    fields.push(f);
    return h("div", null, h("span", null, nombre), f.el);
  };
  const el = h("aside", { class: "valores", "aria-label": "Cifras del vuelo" }, h("h2", null, "Cifras"),
    row("Casco", () => s.vuelo.casco, (v) => (s.vuelo.casco = Math.max(1, v)), 100, " %"),
    row("Batería", () => s.vuelo.bateria, (v) => (s.vuelo.bateria = v), 100, " %"),
    ...s.armas.map((a) => row(WEAPONS[a].nombre, () => s.carga[a] ?? 0, (v) => s.setCarga(a, v), 999)),
    row("Bengalas", () => s.bengalas, (v) => (s.bengalas = v), 999),
    h("small", null, `${g.input.label("cursor")} devuelve los mandos`));
  el.hidden = true;
  return {
    el, update(visible) {
      if (el.hidden === visible) el.hidden = !visible;
      if (visible) fields.forEach((f) => f.pintar());
    },
  };
}
