import * as THREE from "three";
import { WEAPONS } from "../../shared/catalog.ts";
import type { Session } from "../game/session.ts";
import type { Chart } from "./chart.ts";
import { clock, distance, headingOf, INK, meter, stroke, write } from "./ink.ts";

const W = 512;
const H = 384;
const REFRESH = 1 / 45;

/** Las tres pantallas de la cabina: carta, actitud y sistemas. Se turnan para no gastar de más. */
export class Instruments {
  readonly texturas: THREE.CanvasTexture[];
  private readonly ctx: (CanvasRenderingContext2D | null)[];
  private turn = 0;
  private wait = 0;

  constructor(private readonly chart: Chart) {
    const canvases = [0, 1, 2].map(() => {
      const c = document.createElement("canvas");
      c.width = W;
      c.height = H;
      return c;
    });
    this.ctx = canvases.map((c) => c.getContext("2d"));
    this.texturas = canvases.map((c) => {
      const t = new THREE.CanvasTexture(c);
      t.colorSpace = THREE.SRGBColorSpace;
      // El halo del fósforo se lee de las versiones reducidas de la imagen.
      t.generateMipmaps = true;
      t.minFilter = THREE.LinearMipmapLinearFilter;
      return t;
    });
  }

  update(dt: number, s: Session): void {
    this.wait -= dt;
    if (this.wait > 0) return;
    this.wait = REFRESH;
    const i = this.turn;
    this.turn = (i + 1) % 3;
    const c = this.ctx[i];
    if (!c) return;
    c.fillStyle = "#000";
    c.fillRect(0, 0, W, H);
    // Cada pantalla se enciende en su momento del arranque.
    if (s.encendido >= [0.32, 0.2, 0.08][i]) [this.scope, this.attitude, this.systems][i].call(this, c, s);
    this.texturas[i].needsUpdate = true;
  }

  private scope(c: CanvasRenderingContext2D, s: Session): void {
    const range = Math.max(1500, s.stats.sensores);
    const h = headingOf(s.vuelo.q);
    this.chart.draw(c, { x: 0, y: 0, w: W, h: H, centro: s.vuelo.pos, metros: range / (H / 2), rumbo: h, nombres: false }, s);
    for (const r of [0.5, 1]) {
      c.beginPath();
      c.arc(W / 2, H / 2, (H / 2 - 6) * r, 0, Math.PI * 2);
      c.strokeStyle = INK.tenue;
      c.lineWidth = 1.5;
      c.stroke();
    }
    write(c, distance(range), 14, H - 20, 20);
    const d = s.defensas;
    write(c, d.rastreo >= 0.8 ? "TE SIGUEN" : d.visto ? "TE VEN" : "OCULTO", W - 14, H - 20, 20, { align: "right", color: d.visto || d.rastreo >= 0.8 ? INK.alerta : INK.claro, peso: 700 });
  }

  private attitude(c: CanvasRenderingContext2D, s: Session): void {
    const v = s.vuelo;
    const e = new THREE.Euler().setFromQuaternion(v.q, "YXZ");
    const scale = 260;
    c.save();
    c.beginPath();
    c.rect(96, 40, W - 192, H - 80);
    c.clip();
    c.translate(W / 2, H / 2);
    c.rotate(e.z);
    c.translate(0, e.x * scale);
    c.fillStyle = INK.fondo;
    c.fillRect(-W, 0, W * 2, H * 3);
    stroke(c, [[-W, 0], [W, 0]], INK.claro, 3);
    for (let p = -60; p <= 60; p += 10) {
      if (p === 0) continue;
      const y = ((-p * Math.PI) / 180) * scale;
      const w = p % 20 === 0 ? 46 : 24;
      stroke(c, [[-w, y], [w, y]], INK.linea, 2);
      if (p % 20 === 0) write(c, String(Math.abs(p)), w + 8, y, 16);
    }
    c.restore();
    stroke(c, [[W / 2 - 60, H / 2], [W / 2 - 22, H / 2], [W / 2, H / 2 + 14], [W / 2 + 22, H / 2], [W / 2 + 60, H / 2]], INK.claro, 4);
    write(c, String(Math.round(v.vel.length() * 3.6)), 12, H / 2, 30, { color: INK.claro, peso: 700, max: 78 });
    write(c, "km/h", 12, H / 2 + 28, 16);
    write(c, String(Math.max(0, Math.round(s.altura))), W - 12, H / 2, 30, { align: "right", color: INK.claro, peso: 700, max: 78 });
    write(c, "m", W - 12, H / 2 + 28, 16, { align: "right" });
    const deg = Math.round(((headingOf(v.q) * 180) / Math.PI + 360) % 360) % 360;
    write(c, `RUMBO ${String(deg).padStart(3, "0")}`, W / 2, 20, 22, { align: "center", color: INK.claro });
    write(c, `${v.carga.toFixed(1).replace(".", ",")} g`, W / 2, H - 20, 20, { align: "center" });
  }

  private systems(c: CanvasRenderingContext2D, s: Session): void {
    const v = s.vuelo;
    const row = (y: number, name: string, pct: number): void => {
      const color = pct < 25 && name !== "POTENCIA" ? INK.alerta : INK.linea;
      write(c, name, 18, y, 22, { color });
      meter(c, 156, y - 10, 250, 20, pct / 100, color, 14);
      write(c, `${Math.ceil(pct)}`, W - 18, y, 24, { align: "right", color: INK.claro, peso: 700 });
    };
    row(36, "CASCO", v.casco);
    row(76, "BATERÍA", v.bateria);
    row(116, "POTENCIA", v.potencia * 100);
    stroke(c, [[18, 144], [W - 18, 144]], INK.tenue, 2);

    // Ángulo de los motores: de apuntar arriba a apuntar adelante.
    const a = (1 - v.transicion) * (Math.PI / 2);
    c.beginPath();
    c.arc(66, 236, 52, -Math.PI / 2, 0);
    c.strokeStyle = INK.tenue;
    c.lineWidth = 2;
    c.stroke();
    stroke(c, [[66, 236], [66 + Math.cos(a) * 52, 236 - Math.sin(a) * 52]], INK.claro, 5);
    write(c, v.modo === "avion" ? "AVIÓN" : "VERTICAL", 18, 264, 18);
    write(c, `TREN ${v.trenAbajo ? "ABAJO" : "ARRIBA"}`, 18, 290, 18);

    s.armas.slice(0, 4).forEach((id, i) => {
      const y = 176 + i * 32;
      const on = i === s.arma;
      if (on) {
        c.fillStyle = INK.linea;
        c.fillRect(184, y - 14, W - 202, 28);
      }
      const color = on ? "#000" : INK.linea;
      write(c, WEAPONS[id].nombre, 194, y, 20, { color, max: 220 });
      write(c, String(s.carga[id] ?? 0), W - 28, y, 20, { align: "right", color, peso: 700 });
    });
    if (s.armas.length === 0) write(c, "Sin armas montadas", 194, 176, 20, { max: 290 });
    stroke(c, [[18, 316], [W - 18, 316]], INK.tenue, 2);
    write(c, `BENGALAS ${s.bengalas}`, 18, 348, 22, { color: s.bengalas ? INK.linea : INK.alerta });
    write(c, clock(s.segundos), W - 18, 348, 22, { align: "right" });
  }

  dispose(): void {
    this.texturas.forEach((t) => t.dispose());
  }
}
