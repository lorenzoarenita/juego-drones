import { clamp } from "../../shared/noise.ts";
import type { Settings } from "../../shared/types.ts";
import type { Mandos } from "./flight.ts";

interface ActionDef {
  nombre: string;
  tecla: string;
  mando: string;
}

/** Acciones del juego con su tecla y su botón de mando por defecto. */
export const ACTIONS = {
  avanzar: { nombre: "Avanzar o más potencia", tecla: "KeyW", mando: "" },
  retroceder: { nombre: "Retroceder o menos potencia", tecla: "KeyS", mando: "" },
  izquierda: { nombre: "Desplazarse o alabear a la izquierda", tecla: "KeyA", mando: "" },
  derecha: { nombre: "Desplazarse o alabear a la derecha", tecla: "KeyD", mando: "" },
  girarIzq: { nombre: "Girar el morro a la izquierda", tecla: "KeyQ", mando: "" },
  girarDer: { nombre: "Girar el morro a la derecha", tecla: "KeyE", mando: "" },
  subir: { nombre: "Subir o levantar el morro", tecla: "Space", mando: "" },
  bajar: { nombre: "Bajar o hundir el morro", tecla: "KeyC", mando: "" },
  turbo: { nombre: "Poscombustión", tecla: "ShiftLeft", mando: "Pad10" },
  transicion: { nombre: "Cambiar entre vertical y avión", tecla: "KeyF", mando: "Pad0" },
  disparar: { nombre: "Lanzar arma", tecla: "Mouse0", mando: "Pad5" },
  objetivo: { nombre: "Fijar el siguiente blanco", tecla: "Mouse2", mando: "Pad4" },
  arma: { nombre: "Cambiar de arma", tecla: "KeyR", mando: "Pad2" },
  bengalas: { nombre: "Soltar bengalas", tecla: "KeyX", mando: "Pad1" },
  tren: { nombre: "Tren de aterrizaje", tecla: "KeyG", mando: "Pad12" },
  luces: { nombre: "Luces", tecla: "KeyL", mando: "Pad13" },
  camara: { nombre: "Vista exterior o cabina", tecla: "KeyV", mando: "Pad3" },
  mapa: { nombre: "Mapa", tecla: "KeyM", mando: "Pad14" },
  cursor: { nombre: "Soltar el ratón sin pausar", tecla: "Tab", mando: "Pad8" },
  continuar: { nombre: "Acelerar el despegue o terminar el vuelo", tecla: "Enter", mando: "Pad15" },
  pausa: { nombre: "Pausa", tecla: "Escape", mando: "Pad9" },
} satisfies Record<string, ActionDef>;

export type Action = keyof typeof ACTIONS;
export const ACTION_NAMES = Object.keys(ACTIONS) as Action[];

const PAD_LABELS = ["A", "B", "X", "Y", "LB", "RB", "LT", "RT", "Vista", "Menú", "L3", "R3", "Cruceta arriba", "Cruceta abajo", "Cruceta izquierda", "Cruceta derecha"];
const KEY_LABELS: Record<string, string> = {
  Space: "Espacio", ShiftLeft: "Mayús izq.", ShiftRight: "Mayús der.", ControlLeft: "Ctrl izq.", ControlRight: "Ctrl der.", AltLeft: "Alt", Enter: "Intro", Escape: "Esc", Tab: "Tabulador", Backspace: "Retroceso",
  ArrowUp: "Flecha arriba", ArrowDown: "Flecha abajo", ArrowLeft: "Flecha izquierda", ArrowRight: "Flecha derecha", Mouse0: "Clic izquierdo", Mouse1: "Clic central", Mouse2: "Clic derecho",
};

export function codeLabel(code: string): string {
  if (!code) return "sin asignar";
  if (code.startsWith("Pad")) return PAD_LABELS[Number(code.slice(3))] ?? `Botón ${code.slice(3)}`;
  return KEY_LABELS[code] ?? code.replace(/^(Key|Digit)/, "").replace(/^Numpad/, "Num ");
}

const deadzone = (v: number): number => (Math.abs(v) < 0.14 ? 0 : (Math.sign(v) * (Math.abs(v) - 0.14)) / 0.86);
const isTyping = (t: EventTarget | null): boolean => t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement;

/** Único lugar que escucha teclado, ratón y mando. */
export class Input {
  /** Verdadero en vuelo: las teclas dejan de mover la interfaz. */
  activo = false;
  /** El último aparato usado decide qué letreros se enseñan. */
  aparato: "teclado" | "mando" = "teclado";
  /** El navegador soltó el ratón sin que lo pidiéramos: hay que pausar. */
  onLost: (() => void) | null = null;
  /** Hacia dónde mira el piloto respecto al morro. */
  readonly mirada = { x: 0, y: 0 };
  private bindings = new Map<Action, string[]>();
  private readonly down = new Set<string>();
  private readonly edges = new Set<string>();
  private readonly stick = { x: 0, y: 0 };
  private pad = { lx: 0, ly: 0, rx: 0, ry: 0, lt: 0, rt: 0 };
  private sens = 1;
  private invert = false;
  private asked = false;
  private capture: { mando: boolean; done: (code: string | null) => void } | null = null;
  private readonly off = new AbortController();

  constructor(private readonly canvas: HTMLElement) {
    const o = { signal: this.off.signal };
    window.addEventListener("keydown", (e) => this.key(e), o);
    window.addEventListener("keyup", (e) => this.down.delete(e.code), o);
    window.addEventListener("blur", () => this.down.clear(), o);
    canvas.addEventListener("mousedown", (e) => {
      if (!this.activo) return;
      e.preventDefault();
      if (!this.locked && !this.libre) this.lock();
      else if (this.locked) this.press(`Mouse${e.button}`);
    }, o);
    window.addEventListener("mousedown", (e) => {
      if (!this.capture || this.capture.mando) return;
      e.preventDefault();
      this.finishCapture(`Mouse${e.button}`);
    }, { ...o, capture: true });
    window.addEventListener("mouseup", (e) => this.down.delete(`Mouse${e.button}`), o);
    canvas.addEventListener("contextmenu", (e) => e.preventDefault(), o);
    canvas.addEventListener("wheel", (e) => {
      if (this.activo && this.locked && Math.abs(e.deltaY) > 2) for (const c of this.bindings.get("arma") ?? []) this.edges.add(c);
    }, { ...o, passive: true });
    window.addEventListener("mousemove", (e) => this.move(e), o);
    document.addEventListener("pointerlockchange", () => {
      if (this.locked) return;
      this.down.clear();
      if (!this.asked && this.activo) this.onLost?.();
      this.asked = false;
    }, o);
    this.configure({ controles: {}, sensibilidad: 1, invertirY: false });
  }

  /** El ratón está suelto porque el piloto lo pidió. */
  libre = false;

  get locked(): boolean {
    return document.pointerLockElement === this.canvas;
  }

  configure(s: Pick<Settings, "controles" | "sensibilidad" | "invertirY">): void {
    this.sens = clamp(s.sensibilidad, 0.2, 4);
    this.invert = s.invertirY;
    for (const a of ACTION_NAMES) {
      const def = ACTIONS[a];
      this.bindings.set(a, [s.controles[a] ?? def.tecla, s.controles[`${a}.mando`] ?? def.mando].filter(Boolean));
    }
  }

  lock(): void {
    this.libre = false;
    // Algunos navegadores rechazan la petición justo tras pulsar Escape: no es un error.
    const p = this.canvas.requestPointerLock() as unknown as Promise<void> | undefined;
    p?.catch(() => {});
  }

  unlock(free = false): void {
    this.libre = free;
    if (!this.locked) return;
    this.asked = true;
    document.exitPointerLock();
  }

  private key(e: KeyboardEvent): void {
    if (this.capture) {
      e.preventDefault();
      if (e.code === "Escape") this.finishCapture(null);
      else if (!this.capture.mando) this.finishCapture(e.code);
      return;
    }
    if (isTyping(e.target)) return;
    if (this.activo) {
      // Tabulador y espacio no deben mover el foco ni la página durante el vuelo.
      if (!e.metaKey && !e.ctrlKey) e.preventDefault();
      this.aparato = "teclado";
    }
    if (!e.repeat) this.press(e.code);
  }

  private press(code: string): void {
    this.down.add(code);
    this.edges.add(code);
  }

  private move(e: MouseEvent): void {
    if (!this.activo || !this.locked) return;
    this.aparato = "teclado";
    const k = 0.0021 * this.sens;
    this.stick.x += e.movementX * k;
    this.stick.y += e.movementY * k;
    const l = Math.hypot(this.stick.x, this.stick.y);
    if (l > 1) {
      this.stick.x /= l;
      this.stick.y /= l;
    }
  }

  /** Lee el mando y recentra la palanca virtual del ratón. Una vez por fotograma, antes de usarlo. */
  update(dt: number, avion: boolean): void {
    const pads = navigator.getGamepads?.() ?? [];
    const pad = Array.from(pads).find((p) => p?.connected) ?? null;
    if (pad) {
      const b = (i: number): number => pad.buttons[i]?.value ?? 0;
      this.pad = { lx: deadzone(pad.axes[0] ?? 0), ly: deadzone(pad.axes[1] ?? 0), rx: deadzone(pad.axes[2] ?? 0), ry: deadzone(pad.axes[3] ?? 0), lt: b(6), rt: b(7) };
      pad.buttons.forEach((btn, i) => {
        const code = `Pad${i}`;
        if (btn.pressed && !this.down.has(code)) {
          this.aparato = "mando";
          if (this.capture?.mando) this.finishCapture(code);
          else this.press(code);
        } else if (!btn.pressed) this.down.delete(code);
      });
      if (Math.abs(this.pad.lx) + Math.abs(this.pad.ly) + Math.abs(this.pad.rx) > 0.3) this.aparato = "mando";
    }
    if (avion) {
      const k = Math.exp(-dt * 1.5);
      this.stick.x *= k;
      this.stick.y *= k;
      this.mirada.x += (this.pad.rx * 0 - this.mirada.x) * (1 - Math.exp(-dt * 6));
      this.mirada.y += (-this.pad.ry * 0.7 - this.mirada.y) * (1 - Math.exp(-dt * 6));
    } else {
      this.mirada.x *= Math.exp(-dt * 6);
      this.mirada.y = clamp(this.mirada.y - this.stick.y * dt * 5 * (this.invert ? -1 : 1) - this.pad.ry * dt * 1.4, -0.9, 0.6);
      this.stick.x *= Math.exp(-dt * 7);
      this.stick.y *= Math.exp(-dt * 9);
    }
  }

  held(a: Action): boolean {
    return (this.bindings.get(a) ?? []).some((c) => this.down.has(c));
  }

  /** Verdadero solo en el fotograma en que se pulsa. */
  pressed(a: Action): boolean {
    return (this.bindings.get(a) ?? []).some((c) => this.edges.has(c));
  }

  /** Botón del mando recién pulsado, para moverse por los menús. */
  padPressed(i: number): boolean {
    return this.edges.has(`Pad${i}`);
  }

  endFrame(): void {
    this.edges.clear();
  }

  mandos(avion: boolean): Mandos {
    const k = (a: Action): number => (this.held(a) ? 1 : 0);
    const p = this.pad;
    const flip = this.invert ? -1 : 1;
    const curve = (v: number): number => Math.sign(v) * Math.abs(v) ** 1.35;
    const unit = (v: number): number => clamp(v, -1, 1);
    if (avion) {
      return {
        cabeceo: unit(k("subir") - k("bajar") + (curve(p.ly) - curve(this.stick.y) * 1.15) * flip),
        alabeo: unit(k("derecha") - k("izquierda") + curve(p.lx) + curve(this.stick.x) * 1.15),
        guinada: unit(k("girarDer") - k("girarIzq") + p.rx),
        avance: unit(k("avanzar") - k("retroceder") + p.rt - p.lt), lateral: 0, vertical: 0, turbo: this.held("turbo"),
      };
    }
    return {
      cabeceo: 0, alabeo: 0,
      guinada: unit(k("girarDer") - k("girarIzq") + p.rx + this.stick.x * 5),
      avance: unit(k("avanzar") - k("retroceder") - p.ly), lateral: unit(k("derecha") - k("izquierda") + p.lx), vertical: unit(k("subir") - k("bajar") + p.rt - p.lt), turbo: false,
    };
  }

  /** Letrero de la tecla o botón que hace algo, según el aparato en uso. */
  label(a: Action): string {
    const codes = this.bindings.get(a) ?? [];
    const pad = codes.find((c) => c.startsWith("Pad"));
    const key = codes.find((c) => !c.startsWith("Pad"));
    if (this.aparato === "mando") {
      if (pad) return codeLabel(pad);
      const fixed: Partial<Record<Action, string>> = { subir: "RT", bajar: "LT", avanzar: "RT o palanca izquierda", izquierda: "palanca izquierda", derecha: "palanca izquierda", girarIzq: "palanca derecha", girarDer: "palanca derecha" };
      if (fixed[a]) return fixed[a] as string;
    }
    return codeLabel(key ?? pad ?? "");
  }

  /** Espera la próxima tecla o botón para reasignar un control. Escape cancela. */
  startCapture(mando: boolean, done: (code: string | null) => void): void {
    this.capture?.done(null);
    this.capture = { mando, done };
  }

  private finishCapture(code: string | null): void {
    const c = this.capture;
    this.capture = null;
    c?.done(code);
  }

  /** Olvida lo pulsado al cambiar de pantalla. */
  reset(): void {
    this.down.clear();
    this.edges.clear();
    this.stick.x = this.stick.y = 0;
    this.mirada.x = this.mirada.y = 0;
  }

  dispose(): void {
    this.unlock();
    this.off.abort();
  }
}
