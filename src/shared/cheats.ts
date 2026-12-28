export interface CheatOrder {
  op: "sumar" | "fijar";
  valor: number;
}

export interface CheatTarget {
  /** Lee el valor en el instante de aplicar, no al abrir el cuadro. */
  leer: () => number;
  escribir: (v: number) => void;
  min: number;
  max: number;
  entero: boolean;
}

export function parseCheat(text: string): CheatOrder | null {
  const m = /^\s*([+\-=])\s*(\d{1,9}(?:[.,]\d{1,3})?)\s*$/.exec(text);
  if (!m) return null;
  const n = parseFloat(m[2].replace(",", "."));
  return m[1] === "=" ? { op: "fijar", valor: n } : { op: "sumar", valor: m[1] === "-" ? -n : n };
}

/** Devuelve un mensaje de error, o `null` si se aplicó. */
export function applyCheat(text: string, target: CheatTarget): string | null {
  const order = parseCheat(text);
  if (!order) return "Escribe +100, -50 o =500";
  if (target.entero && !Number.isInteger(order.valor)) return "Aquí solo valen números enteros";
  const next = order.op === "fijar" ? order.valor : target.leer() + order.valor;
  target.escribir(Math.max(target.min, Math.min(target.max, next)));
  return null;
}
