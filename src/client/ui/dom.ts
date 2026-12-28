import { THEME } from "../../shared/theme.ts";
import type { Settings } from "../../shared/types.ts";

type Listener = (e: Event) => void;
export type Child = Node | string | null | false;
export interface Props {
  [name: string]: string | number | boolean | Listener | undefined;
}

/** Crea un elemento. Los textos entran como texto, nunca como HTML. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props | null, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === undefined || v === false || k === "value") continue;
    if (typeof v === "function") el.addEventListener(k.replace(/^on/, ""), v);
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  el.append(...children.filter((c): c is Node | string => c !== null && c !== false));
  if (props?.value !== undefined) (el as unknown as HTMLInputElement).value = String(props.value);
  return el;
}

export function textOf(e: unknown): string {
  return e instanceof Error && e.message ? e.message : "Ha ocurrido algo inesperado.";
}

/** Ejecuta una acción del usuario: bloquea el botón mientras dura y cuenta lo que falle. */
export async function run(b: HTMLButtonElement | null, act: () => unknown): Promise<void> {
  try {
    const r = act();
    if (!(r instanceof Promise)) return;
    if (b) b.disabled = true;
    await r;
  } catch (e) {
    console.error(e);
    notify(textOf(e), "alerta");
  } finally {
    if (b) b.disabled = false;
  }
}

/** Botón. Con `motivo` queda desactivado y explica por qué. */
export function button(label: string, act: () => unknown, o: { clase?: string; motivo?: string | null } = {}): HTMLElement {
  const b: HTMLButtonElement = h("button", { type: "button", class: o.clase, disabled: Boolean(o.motivo), onclick: () => void run(b, act) }, label);
  return o.motivo ? h("span", { class: "con-motivo" }, b, h("small", null, o.motivo)) : b;
}

export function field(label: string, control: HTMLElement, help = ""): HTMLElement {
  return h("label", { class: "campo" }, h("span", null, label), control, help ? h("small", null, help) : null);
}

export function choice<T extends string>(value: T, options: readonly (readonly [T, string])[], change: (v: T) => unknown, disabled = false): HTMLSelectElement {
  const el: HTMLSelectElement = h("select", { disabled, onchange: () => void run(null, () => change(el.value as T)) }, ...options.map(([v, name]) => h("option", { value: v }, name)));
  el.value = value;
  return el;
}

const NOTICE_MS = 6000;

export function notify(text: string, tone: "info" | "alerta" | "exito"): void {
  let box = document.querySelector<HTMLElement>(".avisos");
  if (!box) {
    box = h("div", { class: "avisos", role: "status" });
    document.body.append(box);
  }
  Array.from(box.children).find((c) => c.textContent === text)?.remove();
  const el = h("p", { class: tone }, text);
  box.append(el);
  while (box.children.length > 4) box.firstElementChild?.remove();
  window.setTimeout(() => el.remove(), NOTICE_MS);
}

/** Pregunta antes de algo que no tiene vuelta atrás. */
export function ask(title: string, text: string, confirm: string): Promise<boolean> {
  return new Promise((ok) => {
    const box = h("dialog", { class: "pregunta" },
      h("h2", null, title), h("p", null, text),
      h("form", { method: "dialog", class: "fila" }, h("button", { value: "no", autofocus: true }, "Cancelar"), h("button", { value: "si", class: "peligro" }, confirm)));
    box.addEventListener("close", () => {
      box.remove();
      ok(box.returnValue === "si");
    });
    document.body.append(box);
    box.showModal();
  });
}

export function download(name: string, content: string): void {
  const url = URL.createObjectURL(new Blob([content], { type: "application/json" }));
  h("a", { href: url, download: name }).click();
  window.setTimeout(() => URL.revokeObjectURL(url), 10000);
}

const NUMBER = new Intl.NumberFormat("es-ES", { maximumFractionDigits: 0 });
export const number = (n: number): string => NUMBER.format(n);
export const money = (n: number): string => `${number(n)} ₡`;
export const duration = (s: number): string => (s < 60 ? `${Math.ceil(s)} s` : `${Math.floor(s / 60)} min ${Math.round(s % 60)} s`);
export const hour = (v: number): string => `${String(Math.floor(v)).padStart(2, "0")}:${String(Math.floor((v % 1) * 60)).padStart(2, "0")}`;

/** Lleva el tema del juego a las hojas de estilo. */
export function applyTheme(s: Pick<Settings, "fosforo" | "monitorAntiguo">): void {
  const root = document.documentElement;
  const set = (k: string, v: string): void => root.style.setProperty(`--${k}`, v);
  for (const [k, v] of Object.entries(THEME.color)) set(k, v);
  const green = s.fosforo === "verde";
  set("accent", green ? THEME.color.green : THEME.color.amber);
  set("accentDim", green ? THEME.color.greenDim : THEME.color.amberDim);
  set("glass", THEME.phosphor[s.fosforo].dark);
  THEME.space.forEach((v, i) => set(`s${i}`, `${v}px`));
  for (const [k, v] of Object.entries(THEME.type)) set(`t-${k}`, `${v}px`);
  set("display", THEME.font.display);
  set("mono", THEME.font.mono);
  set("quick", `${THEME.motion.quick}ms`);
  set("normal", `${THEME.motion.normal}ms`);
  set("ease", THEME.motion.ease);
  root.classList.toggle("monitor", s.monitorAntiguo);
}
