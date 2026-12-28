import * as THREE from "three";
import { THEME } from "../../shared/theme.ts";

const mix = (a: string, b: string, t: number): string => `#${new THREE.Color(a).lerp(new THREE.Color(b), t).getHexString()}`;

/** Tinta del visor y de los instrumentos, derivada del tema del juego. */
export const INK = {
  linea: THEME.color.amber,
  claro: mix(THEME.color.amber, "#ffffff", 0.55),
  tenue: mix(THEME.color.amber, THEME.phosphor.ambar.dark, 0.6),
  fondo: THEME.phosphor.ambar.dark,
  alerta: THEME.paint.warning,
  sombra: "rgba(0, 0, 0, 0.72)",
  fuente: "ui-monospace, 'Cascadia Mono', 'SF Mono', Consolas, 'DejaVu Sans Mono', monospace",
} as const;

export interface TextStyle {
  color?: string;
  align?: CanvasTextAlign;
  peso?: number;
  /** Ancho máximo: la letra encoge hasta caber. */
  max?: number;
}

/** Escribe centrado en vertical sobre `y`. Devuelve el ancho ocupado. */
export function write(ctx: CanvasRenderingContext2D, s: string, x: number, y: number, size: number, o: TextStyle = {}): number {
  const font = (px: number): string => `${o.peso ?? 500} ${px}px ${INK.fuente}`;
  ctx.font = font(size);
  let w = ctx.measureText(s).width;
  if (o.max && w > o.max) {
    ctx.font = font((size * o.max) / w);
    w = o.max;
  }
  ctx.textAlign = o.align ?? "left";
  ctx.textBaseline = "middle";
  if ((o.color ?? INK.linea) !== "#000") {
    ctx.lineJoin = "round";
    ctx.lineWidth = Math.max(2, size * 0.14);
    ctx.strokeStyle = "rgba(0, 0, 0, 0.72)";
    ctx.strokeText(s, x, y);
  }
  ctx.fillStyle = o.color ?? INK.linea;
  ctx.fillText(s, x, y);
  return w;
}

export function stroke(ctx: CanvasRenderingContext2D, points: readonly (readonly [number, number])[], color: string, width: number, closed = false): void {
  ctx.beginPath();
  points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  if (closed) ctx.closePath();
  ctx.strokeStyle = "rgba(0, 0, 0, 0.55)";
  ctx.lineWidth = width + 2;
  ctx.stroke();
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke();
}

/** Barra segmentada de 0 a 1. */
export function meter(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, value: number, color: string, segments = 12): void {
  const step = w / segments;
  const lit = Math.ceil(Math.min(1, Math.max(0, value)) * segments);
  for (let i = 0; i < segments; i++) {
    ctx.fillStyle = i < lit ? color : INK.tenue;
    ctx.globalAlpha = i < lit ? 1 : 0.35;
    ctx.fillRect(x + i * step, y, step * 0.72, h);
  }
  ctx.globalAlpha = 1;
}

export function distance(m: number): string {
  return m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(1).replace(".", ",")} km`;
}

export function clock(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** Rumbo en radianes, en el sentido del reloj desde el norte, que es -Z. */
export function headingOf(q: THREE.Quaternion): number {
  const f = new THREE.Vector3(0, 0, -1).applyQuaternion(q);
  return Math.atan2(f.x, -f.z);
}
