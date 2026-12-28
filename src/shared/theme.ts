import type { PaletteKind } from "./types.ts";

/** Colores en sRGB. Los sombreadores los convierten a lineal al recibirlos. */
export const THEME = {
  color: {
    ink: "#07090c",
    panel: "#12151a",
    panelRaised: "#1b2027",
    line: "#39424d",
    text: "#f3e9d6",
    textDim: "#b3a994",
    amber: "#ffb347",
    amberDim: "#a86a1c",
    green: "#7dffb0",
    greenDim: "#2f8f5a",
    danger: "#ff5a3c",
    ok: "#8ee6a0",
    focus: "#ffe2a8",
  },
  phosphor: {
    ambar: { glow: "#ffb347", core: "#fff0cf", dark: "#1d0f02" },
    verde: { glow: "#66ff9e", core: "#e6ffef", dark: "#03170b" },
  },
  font: {
    display: '"Eurostile", "Microgramma", "Bank Gothic", "Michroma", "Arial Narrow", sans-serif',
    mono: '"OCR A Std", "OCR A Extended", "Cascadia Mono", "Menlo", "Consolas", monospace',
  },
  space: [0, 4, 8, 12, 16, 24, 32, 48, 64],
  type: { small: 14, body: 17, lead: 21, title: 32, hero: 64 },
  motion: { quick: 160, normal: 240, slow: 420, ease: "cubic-bezier(.2,.7,.2,1)" },
  paint: {
    hull: "#c9c1ad",
    hullDark: "#3a3f45",
    warning: "#e0701f",
    stripe: "#a5231b",
    glass: "#1a2a2c",
    engineGlow: "#ffab5e",
  },
} as const;

export interface PaletteDef {
  nombre: string;
  /** Tinte de las sombras y las luces en el tratamiento de color. */
  shadows: string;
  highlights: string;
  /** Color del polvo y la bruma en suspensión. */
  haze: string;
  /** Color dominante de roca, suelo y vegetación. */
  rock: string;
  soil: string;
  foliage: string;
  water: string;
  neon: string;
}

export const PALETTES: Record<PaletteKind, PaletteDef> = {
  ambar: { nombre: "Ámbar", shadows: "#0d2a33", highlights: "#ffc98a", haze: "#e8a565", rock: "#6e5b4a", soil: "#7d5a3a", foliage: "#5c6a2e", water: "#0c4a52", neon: "#ff9d3c" },
  cian: { nombre: "Cian", shadows: "#071f38", highlights: "#ffe0c2", haze: "#9cc4cf", rock: "#5a6268", soil: "#5b5348", foliage: "#2f5a3c", water: "#06505f", neon: "#4ff0ff" },
  magenta: { nombre: "Magenta", shadows: "#1c1040", highlights: "#ffb0a0", haze: "#d58aa6", rock: "#5d4a58", soil: "#6d4742", foliage: "#4b5a3a", water: "#1b3a66", neon: "#ff4fa3" },
  oxido: { nombre: "Óxido", shadows: "#1b1d20", highlights: "#ffb27a", haze: "#c97b4a", rock: "#7a3f2a", soil: "#8c4a2b", foliage: "#6d6a34", water: "#2a4a44", neon: "#ff5a3c" },
  ceniza: { nombre: "Ceniza", shadows: "#10161d", highlights: "#f4e3cd", haze: "#a7a59c", rock: "#3d3d40", soil: "#4a4540", foliage: "#4a5a40", water: "#16323c", neon: "#b9ff6a" },
};
