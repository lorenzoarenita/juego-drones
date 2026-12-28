import type { ContractKind, FlightReport, QualityName, ResourceKind, WeatherKind } from "../../shared/types.ts";

export const KIND_NAMES: Record<ContractKind, string> = {
  ataque: "Ataque", reconocimiento: "Reconocimiento", escolta: "Escolta", defensa: "Defensa", sabotaje: "Sabotaje", intercepcion: "Intercepción", transporte: "Transporte", contrabando: "Contrabando", rescate: "Rescate",
};

export const WEATHER_NAMES: Record<WeatherKind, string> = {
  despejado: "Despejado", nubes: "Nubes", mar_de_nubes: "Mar de nubes", tormenta: "Tormenta", polvo: "Polvo", niebla: "Niebla",
};

export const RESOURCE_NAMES: Record<ResourceKind, string> = { agua: "Agua", energia: "Energía", medicinas: "Medicinas" };

export const RESULT_NAMES: Record<FlightReport["resultado"], string> = { exito: "Encargo cumplido", fracaso: "Encargo fallido", abandonado: "Encargo abandonado", derribado: "Dron perdido" };

export const QUALITY_NAMES: Record<QualityName, string> = { ultra: "Ultra", alta: "Alta", media: "Media", baja: "Baja" };

export const riskName = (r: number): string => (r <= 1 ? "bajo" : r <= 2 ? "moderado" : r <= 3 ? "serio" : r <= 4 ? "alto" : "extremo");

export const standing = (r: number): string => (r <= -35 ? "te disparan" : r < -10 ? "desconfían" : r < 15 ? "te toleran" : r < 45 ? "te aprecian" : "de los suyos");
