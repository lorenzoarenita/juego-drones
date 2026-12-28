import * as THREE from "three";
import { WEAPONS } from "../../shared/catalog.ts";
import { clamp } from "../../shared/noise.ts";
import { CHECKLIST, type Session, type Tono } from "../game/session.ts";
import type { Chart } from "./chart.ts";
import { clock, distance, headingOf, INK, meter, stroke, write } from "./ink.ts";

const NOTICE_SECONDS = 4.5;
const MAX_NOTICES = 3;

const CSS = `
.hud{position:absolute;inset:0;pointer-events:none;font-family:${INK.fuente};color:${INK.linea};font-size:clamp(13px,1.05vw,19px);line-height:1.45}
.hud[hidden]{display:none}
.hud canvas{position:absolute;inset:0;width:100%;height:100%}
.hud p{margin:0}
.hud-encargo{position:absolute;left:3vw;top:3vh;max-width:min(38ch,32vw);text-shadow:0 1px 3px #000,0 0 10px #000}
.hud-encargo strong{display:block;font-weight:600;color:${INK.claro};overflow-wrap:anywhere}
.hud-avisos{position:absolute;left:50%;top:9vh;transform:translateX(-50%);width:min(60ch,46vw);display:grid;gap:8px;justify-items:center}
.hud-avisos p,.hud-caja{background:${INK.sombra};padding:8px 16px;overflow-wrap:anywhere;text-align:center}
.hud-avisos .alerta{background:${INK.alerta};color:#000;font-weight:700}
.hud-avisos .exito{color:${INK.claro};border-bottom:2px solid ${INK.claro}}
.hud-bajo{position:absolute;left:50%;bottom:4vh;transform:translateX(-50%);width:min(64ch,44vw);display:grid;gap:8px}
.hud-caja[hidden]{display:none}
.hud-radio b{color:${INK.claro}}
.hud-lista{position:absolute;right:4vw;top:50%;transform:translateY(-50%);list-style:none;margin:0;padding:16px 24px;background:${INK.sombra}}
.hud-lista[hidden]{display:none}
.hud-lista li{color:${INK.tenue}}
.hud-lista li.ok{color:${INK.claro}}
.hud-lista li::before{content:"○ "}
.hud-lista li.ok::before{content:"● "}
`;

interface Notice {
  el: HTMLElement;
  t: number;
}

interface Place {
  x: number;
  y: number;
  dentro: boolean;
  /** Dirección en pantalla desde el centro. */
  angulo: number;
}

function add<K extends keyof HTMLElementTagNameMap>(parent: HTMLElement, tag: K, cls = ""): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  parent.append(el);
  return el;
}

/** Cambia el texto solo si es distinto: así no se recalcula la página en cada fotograma. */
function put(el: HTMLElement, text: string): void {
  if (el.textContent !== text) el.textContent = text;
}

/** Visor de vuelo. Las frases van en la página y los símbolos en un lienzo por encima del mundo. */
export class Hud {
  readonly root: HTMLElement;
  private readonly style: HTMLStyleElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly title: HTMLElement;
  private readonly task: HTMLElement;
  private readonly extra: HTMLElement;
  private readonly notices: HTMLElement;
  private readonly radioBox: HTMLElement;
  private readonly lesson: HTMLElement;
  private readonly list: HTMLUListElement;
  private readonly calm = window.matchMedia("(prefers-reduced-motion: reduce)");
  private items: Notice[] = [];
  private talk: { nombre: string; texto: string; t: number }[] = [];
  private timed = false;
  private time = 0;
  private w = 1;
  private h = 1;
  private u = 1;
  private readonly observer: ResizeObserver;
  private sizeDirty = true;

  constructor(parent: HTMLElement, private readonly chart: Chart) {
    this.style = add(document.head, "style");
    this.style.textContent = CSS;
    this.root = add(parent, "div", "hud");
    this.canvas = add(this.root, "canvas");
    this.canvas.setAttribute("aria-hidden", "true");
    this.ctx = this.canvas.getContext("2d");
    const job = add(this.root, "div", "hud-encargo");
    this.title = add(job, "p");
    this.task = add(job, "strong");
    this.extra = add(job, "p");
    this.notices = add(this.root, "div", "hud-avisos");
    this.notices.setAttribute("role", "status");
    const low = add(this.root, "div", "hud-bajo");
    this.lesson = add(low, "p", "hud-caja");
    this.radioBox = add(low, "p", "hud-caja hud-radio");
    this.radioBox.setAttribute("aria-live", "polite");
    this.list = add(this.root, "ul", "hud-lista");
    for (const c of CHECKLIST) add(this.list, "li").textContent = c.nombre;
    this.observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (!rect) return;
      const nw = Math.max(1, Math.round(rect.width));
      const nh = Math.max(1, Math.round(rect.height));
      if (nw !== this.w || nh !== this.h) {
        this.w = nw;
        this.h = nh;
        this.sizeDirty = true;
      }
    });
    this.observer.observe(this.root);
    this.clear();
  }

  /** Prepara el visor para un vuelo. `conTiempo` enseña la cuenta atrás. */
  begin(titulo: string, conTiempo: boolean): void {
    this.clear();
    put(this.title, titulo);
    this.timed = conTiempo;
    this.root.hidden = false;
  }

  aviso(texto: string, tono: Tono): void {
    // El mismo aviso repetido se renueva en vez de amontonarse.
    const same = this.items.find((i) => i.el.textContent === texto);
    if (same) {
      same.t = NOTICE_SECONDS;
      return;
    }
    const el = add(this.notices, "p", tono);
    el.textContent = texto;
    this.items.push({ el, t: NOTICE_SECONDS });
    while (this.items.length > MAX_NOTICES) this.items.shift()?.el.remove();
  }

  radio(nombre: string, texto: string): void {
    // Dura lo mismo que la voz de radio, para que letra y sonido vayan juntos.
    this.talk.push({ nombre, texto, t: 1.2 + texto.length * 0.062 });
  }

  clear(): void {
    this.items.forEach((i) => i.el.remove());
    this.items = [];
    this.talk = [];
    this.radioBox.hidden = this.lesson.hidden = this.list.hidden = true;
    this.root.hidden = true;
  }

  private phrases(dt: number, s: Session): void {
    this.items = this.items.filter((i) => {
      i.t -= dt;
      if (i.t > 0) return true;
      i.el.remove();
      return false;
    });
    const line = this.talk[0];
    this.radioBox.hidden = !line;
    if (line) {
      if (this.radioBox.dataset.linea !== line.nombre + line.texto) {
        this.radioBox.dataset.linea = line.nombre + line.texto;
        const who = document.createElement("b");
        who.textContent = `${line.nombre}: `;
        this.radioBox.replaceChildren(who, line.texto);
      }
      line.t -= dt;
      if (line.t <= 0) {
        this.talk.shift();
        delete this.radioBox.dataset.linea;
      }
    }

    const view = s.lessonView;
    const starting = s.encendido < 1;
    this.list.hidden = !starting;
    if (starting) CHECKLIST.forEach((c, i) => this.list.children[i].classList.toggle("ok", s.encendido >= c.at));
    let hint = "";
    if (starting) hint = `Mantén ${view.input.label("continuar")} para acelerar el arranque`;
    else if (s.puedeTerminar) hint = `Pulsa ${view.input.label("continuar")} para volver al hangar`;
    else if (s.tutorial && !s.tutorial.acabado) {
      const p = s.tutorial.paso;
      hint = `${p.actual}/${p.total}  ${s.tutorial.texto(view)}`;
    }
    this.lesson.hidden = hint === "";
    put(this.lesson, hint);

    const m = s.mision;
    put(this.task, m ? m.texto : "Vuelo libre");
    const parts: string[] = [];
    if (m?.punto) parts.push(distance(m.punto.distanceTo(s.vuelo.pos)));
    if (m && this.timed && m.estado === "curso") parts.push(`quedan ${clock(m.restante)}`);
    put(this.extra, parts.join(" · "));
  }

  private resize(): void {
    if (!this.sizeDirty) return;
    this.sizeDirty = false;
    const ratio = Math.min(1.5, window.devicePixelRatio || 1);
    const pw = Math.round(this.w * ratio);
    const ph = Math.round(this.h * ratio);
    if (this.canvas.width !== pw || this.canvas.height !== ph) {
      this.canvas.width = pw;
      this.canvas.height = ph;
    }
    this.u = clamp(Math.min(this.w / 1600, this.h / 900), 0.75, 1.7);
    this.ctx?.setTransform(ratio, 0, 0, ratio, 0, 0);
  }

  /** Sitio en pantalla de un punto del mundo. Fuera de cuadro, lo lleva al borde. */
  private locate(p: THREE.Vector3, cam: THREE.PerspectiveCamera): Place {
    const v = p.clone().applyMatrix4(cam.matrixWorldInverse);
    const angulo = Math.atan2(-v.y, v.x);
    if (v.z < -0.1) {
      const q = v.clone().applyMatrix4(cam.projectionMatrix);
      const x = (q.x * 0.5 + 0.5) * this.w;
      const y = (0.5 - q.y * 0.5) * this.h;
      const edge = 40 * this.u;
      if (x > edge && x < this.w - edge && y > edge && y < this.h - edge) return { x, y, dentro: true, angulo };
    }
    return { x: this.w / 2 + Math.cos(angulo) * this.w * 0.4, y: this.h / 2 + Math.sin(angulo) * this.h * 0.38, dentro: false, angulo };
  }

  update(dt: number, s: Session, cam: THREE.PerspectiveCamera): void {
    if (this.root.hidden) return;
    this.time += dt;
    this.phrases(dt, s);
    this.resize();
    const c = this.ctx;
    if (!c) return;
    c.clearRect(0, 0, this.w, this.h);
    if (s.encendido < 1 || !s.jugador.viva) return;
    if (s.mapa) {
      this.map(c, s);
      return;
    }
    if (s.camara.vista === "cabina") this.ladder(c, s, cam);
    this.nose(c, s, cam);
    this.goal(c, s, cam);
    this.target(c, s, cam);
    this.threat(c, s, cam);
    this.readings(c, s);
  }

  /** Alterna para llamar la atención, salvo si el sistema pide calma. */
  private blink(hz: number): boolean {
    return this.calm.matches || (this.time * hz) % 1 < 0.62;
  }

  private ladder(c: CanvasRenderingContext2D, s: Session, cam: THREE.PerspectiveCamera): void {
    const h = headingOf(s.visual.q);
    const eye = new THREE.Vector3().setFromMatrixPosition(cam.matrixWorld);
    const at = (pitch: number, side: number): Place => {
      const a = h + side;
      const e = (pitch * Math.PI) / 180;
      return this.locate(new THREE.Vector3(Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e)).multiplyScalar(1000).add(eye), cam);
    };
    for (let p = -60; p <= 60; p += 10) {
      const wide = p === 0 ? 0.2 : 0.1;
      for (const side of [-1, 1]) {
        const a = at(p, side * 0.045);
        const b = at(p, side * wide);
        if (!a.dentro || !b.dentro) continue;
        if (p < 0) c.setLineDash([6, 5]);
        stroke(c, [[a.x, a.y], [b.x, b.y]], p === 0 ? INK.linea : INK.tenue, 1.6 * this.u);
        c.setLineDash([]);
        if (p !== 0 && side > 0) write(c, String(p), b.x + 6 * this.u, b.y, 12 * this.u, { color: INK.tenue });
      }
    }
  }

  private nose(c: CanvasRenderingContext2D, s: Session, cam: THREE.PerspectiveCamera): void {
    const u = this.u;
    const n = this.locate(new THREE.Vector3(0, 0, -1500).applyQuaternion(s.visual.q).add(s.visual.pos), cam);
    if (n.dentro) {
      stroke(c, [[n.x - 16 * u, n.y], [n.x - 6 * u, n.y], [n.x, n.y + 6 * u], [n.x + 6 * u, n.y], [n.x + 16 * u, n.y]], INK.linea, 2 * u);
    }
    if (s.vuelo.vel.length() < 8) return;
    const v = this.locate(s.vuelo.vel.clone().setLength(1500).add(s.visual.pos), cam);
    if (!v.dentro) return;
    c.beginPath();
    c.arc(v.x, v.y, 5 * u, 0, Math.PI * 2);
    c.strokeStyle = INK.claro;
    c.lineWidth = 1.6 * u;
    c.stroke();
    for (const [x, y] of [[1, 0], [-1, 0], [0, -1]]) stroke(c, [[v.x + x * 5 * u, v.y + y * 5 * u], [v.x + x * 11 * u, v.y + y * 11 * u]], INK.claro, 1.6 * u);
  }

  private pointer(c: CanvasRenderingContext2D, p: Place, color: string): void {
    const u = this.u;
    const at = (r: number, a: number): [number, number] => [p.x + Math.cos(p.angulo + a) * r * u, p.y + Math.sin(p.angulo + a) * r * u];
    stroke(c, [at(20, 0), at(10, 1.3), at(10, -1.3)], color, 2 * u, true);
  }

  private goal(c: CanvasRenderingContext2D, s: Session, cam: THREE.PerspectiveCamera): void {
    const g = s.mision?.punto ?? null;
    if (!g) return;
    const u = this.u;
    const p = this.locate(g, cam);
    const r = 9 * u;
    if (p.dentro) stroke(c, [[p.x, p.y - r], [p.x + r, p.y], [p.x, p.y + r], [p.x - r, p.y]], INK.claro, 2 * u, true);
    else this.pointer(c, p, INK.claro);
    write(c, distance(g.distanceTo(s.vuelo.pos)), p.x, p.y + 24 * u, 13 * u, { align: "center", color: INK.claro });
  }

  private target(c: CanvasRenderingContext2D, s: Session, cam: THREE.PerspectiveCamera): void {
    const t = s.objetivo;
    if (!t) return;
    const u = this.u;
    const p = this.locate(t.pos, cam);
    const color = t.bando === "enemigo" ? INK.alerta : INK.linea;
    if (!p.dentro) {
      this.pointer(c, p, color);
      write(c, t.nombre, p.x, p.y + 24 * u, 13 * u, { align: "center", color, max: 220 * u });
      return;
    }
    const dist = t.pos.distanceTo(s.vuelo.pos);
    const apparent = ((t.radio * 1.3) / Math.max(1, dist)) * (this.h / 2) / Math.tan((cam.fov * Math.PI) / 360);
    const r = clamp(apparent, 15 * u, this.h * 0.2);
    for (const x of [-1, 1]) for (const y of [-1, 1]) stroke(c, [[p.x + x * r, p.y + y * r * 0.55], [p.x + x * r, p.y + y * r], [p.x + x * r * 0.55, p.y + y * r]], color, 2 * u);
    write(c, `${t.nombre}  ${distance(dist)}`, p.x, p.y + r + 15 * u, 13 * u, { align: "center", color, max: 320 * u });
    meter(c, p.x - 32 * u, p.y + r + 26 * u, 64 * u, 4 * u, t.casco / t.cascoMax, color, 8);
    if (s.fijacion <= 0) return;
    const done = s.fijacion >= 1;
    c.beginPath();
    c.arc(p.x, p.y, r * (1.5 + (1 - s.fijacion) * 1.2), -Math.PI / 2, -Math.PI / 2 + s.fijacion * Math.PI * 2);
    c.strokeStyle = done ? INK.claro : INK.linea;
    c.lineWidth = (done ? 3.5 : 2) * u;
    c.stroke();
    if (done) write(c, "FIJADO", p.x, p.y - r * 1.5 - 13 * u, 15 * u, { align: "center", color: INK.claro, peso: 700 });
  }

  private banner(c: CanvasRenderingContext2D, text: string, y: number): void {
    const u = this.u;
    c.font = `700 ${19 * u}px ${INK.fuente}`;
    const w = c.measureText(text).width + 28 * u;
    c.fillStyle = INK.alerta;
    c.fillRect(this.w / 2 - w / 2, y - 16 * u, w, 32 * u);
    write(c, text, this.w / 2, y, 19 * u, { align: "center", color: "#000", peso: 700 });
  }

  private threat(c: CanvasRenderingContext2D, s: Session, cam: THREE.PerspectiveCamera): void {
    const y = this.h * 0.68;
    const t = s.combate.threat(s.jugador);
    if (t) {
      const m = t.misil.m.pos;
      const p = this.locate(new THREE.Vector3(m.x, m.y, m.z), cam);
      c.beginPath();
      c.arc(this.w / 2, this.h / 2, this.h * 0.2, p.angulo - 0.28, p.angulo + 0.28);
      c.strokeStyle = INK.alerta;
      c.lineWidth = 7 * this.u;
      c.stroke();
      if (p.dentro) stroke(c, [[p.x, p.y - 12], [p.x + 12, p.y], [p.x, p.y + 12], [p.x - 12, p.y]], INK.alerta, 2.5 * this.u, true);
      if (this.blink(3)) this.banner(c, `MISIL  ${distance(t.dist)}`, y);
      return;
    }
    const v = s.vuelo;
    if (v.posado) return;
    if (v.transicion > 0.8 && v.vel.y < -12 && s.altura < -v.vel.y * 2.6) this.banner(c, "SUELO: TIRA DEL MORRO", y);
    else if (v.perdida) this.banner(c, "PÉRDIDA: MÁS VELOCIDAD", y);
  }

  private readings(c: CanvasRenderingContext2D, s: Session): void {
    const u = this.u;
    const v = s.vuelo;
    const gap = Math.min(this.w * 0.27, 400 * u);
    const mid = this.h / 2;
    const big = (x: number, value: string, unit: string, align: CanvasTextAlign): void => {
      write(c, value, x, mid, 30 * u, { align, color: INK.claro, peso: 600 });
      write(c, unit, x, mid + 24 * u, 12 * u, { align });
    };
    big(this.w / 2 - gap, String(Math.round(v.vel.length() * 3.6)), "km/h", "right");
    big(this.w / 2 + gap, String(Math.max(0, Math.round(s.altura))), "m sobre el suelo", "left");
    write(c, v.modo === "avion" ? `AVIÓN  ${Math.round(v.potencia * 100)} %` : "VERTICAL", this.w / 2 - gap, mid + 46 * u, 12 * u, { align: "right" });
    write(c, `TREN ${v.trenAbajo ? "ABAJO" : "ARRIBA"}`, this.w / 2 + gap, mid + 46 * u, 12 * u);
    const deg = Math.round(((headingOf(v.q) * 180) / Math.PI + 360) % 360) % 360;
    write(c, String(deg).padStart(3, "0"), this.w / 2, 28 * u, 18 * u, { align: "center", color: INK.claro });

    const left = this.w * 0.03;
    const low = this.h - 34 * u;
    const bar = (y: number, name: string, pct: number): void => {
      const bad = pct < 25;
      write(c, name, left, y, 13 * u, { color: bad ? INK.alerta : INK.linea });
      meter(c, left + 84 * u, y - 5 * u, 130 * u, 10 * u, pct / 100, bad ? INK.alerta : INK.linea);
      write(c, `${Math.ceil(pct)} %`, left + 224 * u, y, 13 * u, { color: bad ? INK.alerta : INK.claro });
    };
    bar(low - 26 * u, "CASCO", v.casco);
    bar(low, "BATERÍA", v.bateria);
    if (s.defensas.activos > 0) {
      const d = s.defensas;
      const state = d.rastreo >= 0.8 ? "TE SIGUEN" : d.visto ? "TE VEN" : "OCULTO";
      const color = d.visto || d.rastreo >= 0.8 ? INK.alerta : INK.linea;
      write(c, "RADAR", left, low - 52 * u, 13 * u, { color });
      meter(c, left + 84 * u, low - 57 * u, 130 * u, 10 * u, d.rastreo, color);
      write(c, state, left + 224 * u, low - 52 * u, 13 * u, { color });
    }

    const right = this.w * 0.97;
    const a = s.armaActual;
    write(c, a ? `${WEAPONS[a].nombre}  ${s.carga[a] ?? 0}` : "Sin armas", right, low - 26 * u, 18 * u, { align: "right", color: INK.claro, peso: 600, max: this.w * 0.24 });
    write(c, `Bengalas  ${s.bengalas}`, right, low, 13 * u, { align: "right", color: s.bengalas ? INK.linea : INK.alerta });
  }

  private map(c: CanvasRenderingContext2D, s: Session): void {
    const pad = Math.min(this.w, this.h) * 0.06;
    const top = this.h * 0.17;
    const v = { x: pad, y: top, w: this.w - pad * 2, h: this.h - top - pad };
    c.fillStyle = INK.sombra;
    c.fillRect(v.x, v.y, v.w, v.h);
    this.chart.draw(c, { ...v, centro: this.chart.centro, metros: this.chart.fit(v.w, v.h), rumbo: 0, nombres: true }, s);
    stroke(c, [[v.x, v.y], [v.x + v.w, v.y], [v.x + v.w, v.y + v.h], [v.x, v.y + v.h]], INK.tenue, 1.5, true);
    write(c, "N", v.x + v.w / 2, v.y + 16 * this.u, 16 * this.u, { align: "center", color: INK.claro, peso: 700 });
  }

  dispose(): void {
    this.observer.disconnect();
    this.root.remove();
    this.style.remove();
  }
}
