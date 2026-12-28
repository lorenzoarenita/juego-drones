import type { QualityName } from "../../shared/types.ts";

export interface QualityDef {
  nombre: string;
  /** Límite de densidad de píxeles y escala interna. */
  pixelRatio: number;
  escala: number;
  texturas: number;
  anisotropia: number;
  sombraTam: number;
  sombraMuestras: number;
  sombraDistancia: number;
  /** Fracción de la resolución a la que se calculan las nubes. */
  nubesEscala: number;
  nubesPasos: number;
  nubesLuz: number;
  nieblaPasos: number;
  aoMuestras: number;
  reflejosPasos: number;
  /** Un trozo de terreno se divide a esta distancia, en múltiplos de su lado. */
  terreno: number;
  arbolesDistancia: number;
  arbolesDensidad: number;
  hierbaDistancia: number;
  marAnillos: number;
  marSectores: number;
  cielo: number;
  desenfoque: number;
  particulas: number;
}

export const QUALITY: Record<QualityName, QualityDef> = {
  ultra: {
    nombre: "Ultra", pixelRatio: 2, escala: 1, texturas: 2048, anisotropia: 16, sombraTam: 4096, sombraMuestras: 20, sombraDistancia: 3200,
    nubesEscala: 0.5, nubesPasos: 96, nubesLuz: 6, nieblaPasos: 32, aoMuestras: 24, reflejosPasos: 40, terreno: 2.1,
    arbolesDistancia: 1500, arbolesDensidad: 1, hierbaDistancia: 72, marAnillos: 320, marSectores: 512, cielo: 512, desenfoque: 10, particulas: 1,
  },
  alta: {
    nombre: "Alta", pixelRatio: 1.5, escala: 1, texturas: 1024, anisotropia: 8, sombraTam: 2048, sombraMuestras: 14, sombraDistancia: 2600,
    nubesEscala: 0.5, nubesPasos: 60, nubesLuz: 5, nieblaPasos: 22, aoMuestras: 15, reflejosPasos: 28, terreno: 1.6,
    arbolesDistancia: 1100, arbolesDensidad: 0.8, hierbaDistancia: 52, marAnillos: 260, marSectores: 384, cielo: 512, desenfoque: 8, particulas: 0.8,
  },
  media: {
    nombre: "Media", pixelRatio: 1, escala: 0.85, texturas: 1024, anisotropia: 4, sombraTam: 1536, sombraMuestras: 9, sombraDistancia: 1800,
    nubesEscala: 0.36, nubesPasos: 40, nubesLuz: 4, nieblaPasos: 14, aoMuestras: 10, reflejosPasos: 16, terreno: 1.25,
    arbolesDistancia: 750, arbolesDensidad: 0.55, hierbaDistancia: 34, marAnillos: 200, marSectores: 288, cielo: 256, desenfoque: 5, particulas: 0.55,
  },
  baja: {
    nombre: "Baja", pixelRatio: 1, escala: 0.66, texturas: 512, anisotropia: 2, sombraTam: 1024, sombraMuestras: 5, sombraDistancia: 1100,
    nubesEscala: 0.25, nubesPasos: 24, nubesLuz: 3, nieblaPasos: 8, aoMuestras: 6, reflejosPasos: 0, terreno: 1,
    arbolesDistancia: 460, arbolesDensidad: 0.35, hierbaDistancia: 0, marAnillos: 140, marSectores: 192, cielo: 256, desenfoque: 0, particulas: 0.35,
  },
};
