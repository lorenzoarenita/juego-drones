import { describe, expect, it } from "vitest";
import { generateWorld } from "../src/shared/gen/world.ts";
import { repairSpec } from "../src/shared/repair.ts";
import { GEOLOGIES } from "../src/shared/types.ts";

const RES = 96;

describe("relieve", () => {
  it.each(GEOLOGIES)("%s: alturas válidas, tierra firme e instalaciones", (geologia) => {
    const { spec } = repairSpec({ islas: [{ id: "a", nombre: "A", geologia, radioKm: 2, alturaM: 500, instalaciones: [{ id: "b", tipo: "base", nombre: "Base" }] }] });
    for (const seed of [3, 11]) {
      const w = generateWorld(spec, seed, undefined, RES);
      const [isle] = w.islands;
      expect(isle.height.filter((h) => !Number.isFinite(h))).toHaveLength(0);
      expect(isle.maxHeight).toBeGreaterThan(30);
      expect(w.sites.length).toBeGreaterThan(0);
      expect(w.sites.every((s) => Number.isFinite(s.y) && s.y > 0)).toBe(true);
    }
  });
});
