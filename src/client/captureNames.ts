export const CAPTURES = ["hangar", "maquina", "despegue", "costa", "interior", "mar-de-nubes", "combate", "cabina", "muestra"] as const;
export type CaptureName = (typeof CAPTURES)[number];

export const isCapture = (v: string | null): v is CaptureName => (CAPTURES as readonly (string | null)[]).includes(v);
