import * as THREE from "three";
import type { Arena } from "../game/arena.ts";
import type { Session } from "../game/session.ts";
import { headingOf, INK, stroke, write } from "./ink.ts";

const RES = 384;
const MARGIN = 3000;
const CONTOUR = 60;

export interface ChartView {
  x: number;
  y: number;
  w: number;
  h: number;
  centro: { x: number; z: number };
  /** Metros que cubre cada píxel. */
  metros: number;
  /** Rumbo que queda arriba, en radianes. 0 deja el norte arriba. */
  rumbo: number;
  nombres: boolean;
}

/** Carta de curvas de nivel. El relieve se dibuja una vez y luego solo se mueve. */
export class Chart {
  readonly centro: { x: number; z: number };
  readonly mitad: number;
  private readonly relief = document.createElement("canvas");

  constructor(private readonly arena: Arena) {
    const xs = [arena.casa.pos.x, ...arena.world.sites.map((s) => s.x)];
    const zs = [arena.casa.pos.z, ...arena.world.sites.map((s) => s.z)];
    const [x0, x1, z0, z1] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
    this.centro = { x: (x0 + x1) / 2, z: (z0 + z1) / 2 };
    this.mitad = Math.max(x1 - x0, z1 - z0) / 2 + MARGIN;
    this.paint();
  }

  private paint(): void {
    const n = RES + 1;
    const h = new Float32Array(n * n);
    const at = (i: number): number => (i / RES - 0.5) * 2 * this.mitad;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) h[j * n + i] = this.arena.crudo(this.centro.x + at(i), this.centro.z + at(j));
    this.relief.width = this.relief.height = RES;
    const ctx = this.relief.getContext("2d");
    if (!ctx) return;
    const img = ctx.createImageData(RES, RES);
    const [line, dim] = [INK.linea, INK.tenue].map((c) => [1, 3, 5].map((k) => parseInt(c.slice(k, k + 2), 16)));
    const band = (v: number): number => (v < 0 ? -1 : Math.floor(v / CONTOUR));
    for (let j = 0; j < RES; j++) {
      for (let i = 0; i < RES; i++) {
        const a = h[j * n + i];
        const b = h[j * n + i + 1];
        const c = h[(j + 1) * n + i];
        const coast = a < 0 !== b < 0 || a < 0 !== c < 0;
        const edge = band(a) !== band(b) || band(a) !== band(c);
        const rgb = coast ? line : dim;
        const k = (j * RES + i) * 4;
        img.data[k] = rgb[0];
        img.data[k + 1] = rgb[1];
        img.data[k + 2] = rgb[2];
        img.data[k + 3] = coast ? 255 : edge ? 170 : a >= 0 ? 38 : 0;
      }
    }
    ctx.putImageData(img, 0, 0);
  }

  /** Escala que encaja todo el archipiélago en un recuadro. */
  fit(w: number, h: number): number {
    return (2 * this.mitad) / Math.min(w, h);
  }

  draw(ctx: CanvasRenderingContext2D, v: ChartView, s: Session): void {
    const mx = v.x + v.w / 2;
    const my = v.y + v.h / 2;
    const cos = Math.cos(v.rumbo);
    const sin = Math.sin(v.rumbo);
    const to = (p: { x: number; z: number }): [number, number] => {
      const dx = (p.x - v.centro.x) / v.metros;
      const dz = (p.z - v.centro.z) / v.metros;
      return [mx + dx * cos + dz * sin, my - dx * sin + dz * cos];
    };
    const size = v.nombres ? 14 : 13;
    ctx.save();
    ctx.beginPath();
    ctx.rect(v.x, v.y, v.w, v.h);
    ctx.clip();
    ctx.save();
    ctx.translate(mx, my);
    ctx.rotate(-v.rumbo);
    ctx.scale(1 / v.metros, 1 / v.metros);
    ctx.drawImage(this.relief, this.centro.x - this.mitad - v.centro.x, this.centro.z - this.mitad - v.centro.z, this.mitad * 2, this.mitad * 2);
    ctx.restore();

    // Cobertura de los radares hostiles que siguen en pie.
    ctx.setLineDash([5, 5]);
    for (const r of s.defensas.radares) {
      if (!r.u.viva) continue;
      const [x, y] = to(r.ojo);
      ctx.beginPath();
      ctx.arc(x, y, (r.alcance * s.defensas.clima) / v.metros, 0, Math.PI * 2);
      ctx.strokeStyle = INK.alerta;
      ctx.lineWidth = r.lectura.detectado ? 2.5 : 1;
      ctx.stroke();
    }
    ctx.setLineDash([]);

    const taken: { x: number; y: number; w: number }[] = [];
    const label = (text: string, x: number, y: number, color: string): void => {
      if (!v.nombres) return;
      ctx.font = `500 ${size}px ${INK.fuente}`;
      const w = ctx.measureText(text).width;
      const left = x + 12 + w > v.x + v.w ? x - 12 - w : x + 12;
      if (taken.some((t) => Math.abs(t.y - y) < size * 1.3 && left < t.x + t.w + 6 && left + w + 6 > t.x)) return;
      taken.push({ x: left, y, w });
      write(ctx, text, left, y, size, { color });
    };

    const home = to(this.arena.casa.pos);
    ctx.beginPath();
    ctx.arc(home[0], home[1], 8, 0, Math.PI * 2);
    ctx.strokeStyle = INK.claro;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    write(ctx, "H", home[0], home[1] + 0.5, 11, { align: "center", color: INK.claro, peso: 700 });
    label("Tu hangar", home[0], home[1], INK.claro);

    for (const site of this.arena.sitios) {
      const [x, y] = to(site.sitio);
      const foe = s.combate.unidades.some((u) => u.sitio === site && u.bando === "enemigo" && u.viva);
      const color = site.destruido ? INK.tenue : foe ? INK.alerta : INK.linea;
      if (site.destruido) {
        stroke(ctx, [[x - 4, y - 4], [x + 4, y + 4]], color, 1.5);
        stroke(ctx, [[x + 4, y - 4], [x - 4, y + 4]], color, 1.5);
      } else if (foe) stroke(ctx, [[x, y - 6], [x + 6, y + 5], [x - 6, y + 5]], color, 2, true);
      else stroke(ctx, [[x - 4, y - 4], [x + 4, y - 4], [x + 4, y + 4], [x - 4, y + 4]], color, 1.5, true);
      label(site.sitio.nombre, x, y, color);
    }

    // Solo aparece lo que alcanzan los sensores del dron.
    for (const u of s.combate.unidades) {
      if (u.sitio || u === s.jugador || !u.viva || u.pos.distanceTo(s.vuelo.pos) > s.stats.sensores) continue;
      const [x, y] = to(u.pos);
      const color = u.bando === "enemigo" ? INK.alerta : INK.claro;
      const f = new THREE.Vector3(0, 0, -1).applyQuaternion(u.q);
      const a = Math.atan2(f.x, -f.z) - v.rumbo;
      const tip: [number, number] = [x + Math.sin(a) * 9, y - Math.cos(a) * 9];
      ctx.fillStyle = color;
      ctx.fillRect(x - 2.5, y - 2.5, 5, 5);
      stroke(ctx, [[x, y], tip], color, 1.5);
    }
    for (const m of s.combate.misiles) {
      const [x, y] = to(m.m.pos);
      ctx.fillStyle = m.bando === "enemigo" ? INK.alerta : INK.claro;
      ctx.fillRect(x - 1.5, y - 1.5, 3, 3);
    }

    const goal = s.mision?.punto;
    if (goal) {
      const [gx, gy] = to(goal);
      const x = Math.min(v.x + v.w - 12, Math.max(v.x + 12, gx));
      const y = Math.min(v.y + v.h - 12, Math.max(v.y + 12, gy));
      stroke(ctx, [[x, y - 11], [x + 11, y], [x, y + 11], [x - 11, y]], INK.claro, 2.5, true);
    }

    const [px, py] = to(s.vuelo.pos);
    const a = headingOf(s.vuelo.q) - v.rumbo;
    const arrow = ([[0, -11], [7, 8], [0, 4], [-7, 8]] as const).map(([x, y]) => [px + x * Math.cos(a) - y * Math.sin(a), py + x * Math.sin(a) + y * Math.cos(a)] as [number, number]);
    stroke(ctx, arrow, INK.claro, 2, true);
    ctx.restore();
  }
}
