import { applyCheat, type CheatTarget } from "../../shared/cheats.ts";
import { h } from "./dom.ts";

export interface CheatOptions {
  nombre: string;
  objetivo: CheatTarget;
  activo: () => boolean;
  texto: () => string;
  cambiado: () => void;
}

export interface CheatField {
  el: HTMLElement;
  /** Vuelve a escribir la cifra, salvo mientras se edita. */
  pintar(): void;
}

/** Cifra que se cambia al pulsarla: +100 suma, -50 resta y 500 fija. */
export function attachCheat(o: CheatOptions): CheatField {
  const el = h("span", { class: "cifra" });
  let shown = "";
  let editing = false;

  const paint = (): void => {
    if (editing) return;
    const on = o.activo();
    const next = `${on}${o.texto()}`;
    if (next === shown) return;
    shown = next;
    const old = el.firstElementChild;
    if (on && old instanceof HTMLButtonElement) old.textContent = o.texto();
    else el.replaceChildren(on ? h("button", { type: "button", "aria-label": `Cambiar ${o.nombre}`, title: "Escribe +100, -50 o 500", onclick: edit }, o.texto()) : h("span", null, o.texto()));
  };

  const close = (): void => {
    if (!editing) return;
    editing = false;
    shown = "";
    el.replaceChildren();
    paint();
  };

  function edit(): void {
    editing = true;
    const error = h("small", { role: "alert" });
    const input = h("input", { type: "text", inputmode: "text", autocomplete: "off", "aria-label": `Nuevo valor de ${o.nombre}`, placeholder: "+100" });
    input.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Escape") return close();
      if (e.key !== "Enter") return;
      e.preventDefault();
      const before = o.objetivo.leer();
      const message = applyCheat(input.value, o.objetivo);
      if (message && o.objetivo.leer() === before) {
        error.textContent = message;
        return;
      }
      close();
      o.cambiado();
    });
    input.addEventListener("blur", close);
    el.replaceChildren(input, error);
    input.focus();
  }

  paint();
  return { el, pintar: paint };
}
