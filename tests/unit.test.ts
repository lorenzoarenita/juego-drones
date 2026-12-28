import { describe, expect, it } from "vitest";
import { parseCheat } from "../src/shared/cheats.ts";
import { advanceWorld, buildContracts, destroySite } from "../src/shared/contracts.ts";
import { fallbackSpec } from "../src/shared/fallback.ts";
import { extractJson } from "../src/shared/json.ts";
import { newWorldState, repairSpec, SpecError } from "../src/shared/repair.ts";
import { interceptPoint } from "../src/shared/sim/guidance.ts";

describe("JSON sucio", () => {
  it("rescata texto alrededor, comas sobrantes y cortes", () => {
    expect(extractJson('hola {"a":[1,2,],} fin')).toEqual({ a: [1, 2] });
    expect(extractJson('{"islas":[{"id":"a"},{"id":"b","nom')).toMatchObject({ islas: [{ id: "a" }, { id: "b" }] });
    expect(extractJson("nada")).toBeNull();
  });
});

describe("ficha", () => {
  it("rechaza una ficha sin islas", () => {
    expect(() => repairSpec({ nombre: "x" })).toThrow(SpecError);
  });

  it("es estable: corregir dos veces da lo mismo, y las islas no se tocan", () => {
    const crowd = { islas: Array.from({ length: 12 }, () => ({ nombre: "Ñandú", radioKm: 9, posicion: { x: 0, y: 0 } })) };
    const once = repairSpec(crowd).spec;
    expect(repairSpec(once).spec).toEqual(once);
    once.islas.forEach((a, i) => once.islas.slice(i + 1).forEach((b) => {
      expect(Math.hypot(a.posicion.x - b.posicion.x, a.posicion.y - b.posicion.y)).toBeGreaterThan(a.radioKm + b.radioKm);
    }));
  });
});

describe("mundo vivo", () => {
  const spec = fallbackSpec(42);
  it("una carencia genera encargos en su isla", () => {
    const s = buildContracts(spec, newWorldState(spec), 1);
    expect(s.encargos).toHaveLength(7);
    expect(new Set(s.encargos.map((c) => c.id)).size).toBe(7);
  });

  it("lo destruido se reconstruye cuando toca", () => {
    const id = spec.islas[0].instalaciones[0].id;
    const broken = destroySite(spec, newWorldState(spec), id);
    expect(advanceWorld(spec, broken, 24, 1).destruidos[id]).toBeDefined();
    expect(advanceWorld(spec, broken, 24 * 20, 1).destruidos[id]).toBeUndefined();
  });
});

it("los trucos aceptan solo sumas, restas y valores fijos", () => {
  expect(parseCheat("-50")).toEqual({ op: "sumar", valor: -50 });
  expect(parseCheat("=500")).toEqual({ op: "fijar", valor: 500 });
  for (const bad of ["100", "+", "+1e9", "=-5", "*2"]) expect(parseCheat(bad)).toBeNull();
});

it("el punto de encuentro coincide en tiempo para misil y blanco", () => {
  const p = interceptPoint({ x: 0, y: 0, z: 0 }, 300, { x: 1000, y: 0, z: 0 }, { x: 0, y: 0, z: 100 });
  expect(Math.hypot(p.x, p.y, p.z) / 300).toBeCloseTo(p.z / 100, 5);
});
