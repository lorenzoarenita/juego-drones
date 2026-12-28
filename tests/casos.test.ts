import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { Service } from "../src/server/service.ts";
import { collectMachine, loseDrone, newPilot, settleContract, startFreeBuild, tickMachine } from "../src/shared/career.ts";
import { WEAPONS } from "../src/shared/catalog.ts";
import { applyCheat } from "../src/shared/cheats.ts";
import { destroySite } from "../src/shared/contracts.ts";
import { generateWorld, hashWorld, rawHeightAt } from "../src/shared/gen/world.ts";
import { PRESETS } from "../src/shared/presets.ts";
import { repairSpec } from "../src/shared/repair.ts";
import { createMissile, stepMissile } from "../src/shared/sim/guidance.ts";
import { radarDetects } from "../src/shared/sim/radar.ts";
import { FAKE_KEY, fakeApi, reply, tempDir, type FakeApi } from "./helpers.ts";

const RES = 128;
const closers: (() => unknown)[] = [];
afterEach(async () => {
  for (const c of closers.splice(0).reverse()) await c();
});

function open(dir: string, timeoutMs = 1500): Service {
  const s = new Service(dir, { timeoutMs, env: {} });
  let closed = false;
  const close = s.close.bind(s);
  s.close = () => {
    if (!closed) close();
    closed = true;
  };
  closers.push(() => s.close());
  return s;
}

async function withApi(respond: Parameters<typeof fakeApi>[0], timeoutMs = 1500): Promise<{ s: Service; api: FakeApi }> {
  const api = await fakeApi(respond);
  closers.push(() => api.close());
  const s = open(tempDir(), timeoutMs);
  s.saveKey(FAKE_KEY);
  s.saveSettings({ baseURL: api.url });
  return { s, api };
}

const ficha = PRESETS[0].ficha;

describe("casos con resultado conocido", () => {
  it("caso 1: misma ficha y semilla, mismo mundo; otra semilla, otro mundo", () => {
    const { spec } = repairSpec(ficha);
    const a = hashWorld(generateWorld(spec, 7, undefined, RES));
    expect(hashWorld(generateWorld(spec, 7, undefined, RES))).toBe(a);
    expect(hashWorld(generateWorld(spec, 8, undefined, RES))).not.toBe(a);
  });

  it("caso 2: una respuesta válida crea el número de islas de la ficha", async () => {
    const { s, api } = await withApi((res) => reply(res, "Aquí tienes:\n" + JSON.stringify(ficha) + "\nSuerte."));
    const w = await s.createWorld({ modo: "ia", semilla: 5 });
    expect(w.origen).toBe("ia");
    expect(api.calls).toBe(1);
    expect(generateWorld(w.ficha, w.semilla, undefined, RES).islands).toHaveLength((ficha.islas as unknown[]).length);
  });

  it.each([
    ["falla", (res: Parameters<Parameters<typeof fakeApi>[0]>[0]) => { res.writeHead(500); res.end("{}"); }],
    ["tarda demasiado", () => {}],
    ["devuelve algo inservible", (res: Parameters<Parameters<typeof fakeApi>[0]>[0]) => reply(res, "Lo siento, no puedo.")],
  ])("caso 3: si la API %s, avisa y crea un mundo jugable", async (_name, respond) => {
    const { s, api } = await withApi(respond, 250);
    const w = await s.createWorld({ modo: "ia", semilla: 11 });
    expect(w.origen).toBe("reserva");
    expect(w.avisos[0]).toContain("generador propio");
    expect(w.estado.encargos.length).toBeGreaterThan(3);
    expect(api.calls).toBeLessThanOrEqual(3);
    expect(generateWorld(w.ficha, w.semilla, undefined, RES).sites.length).toBeGreaterThan(3);
  });

  it("caso 4: una base terrestre en el mar se recoloca en tierra", () => {
    const { spec } = repairSpec({ islas: [{ id: "a", nombre: "A", geologia: "volcan", radioKm: 1.5, instalaciones: [{ id: "b", tipo: "base", nombre: "Base", posicion: { x: 2.5, y: 2.5 } }] }] });
    const w = generateWorld(spec, 3, undefined, RES);
    const base = w.sites.find((s) => s.id === "b")!;
    expect(base.recolocada).toBe(true);
    expect(rawHeightAt(w, base.x, base.z)).toBeGreaterThan(1);
    expect(w.notes.join()).toContain("Base");
  });

  it("caso 5: reabrir un mundo guardado no llama a la API", async () => {
    const { s, api } = await withApi((res) => reply(res, JSON.stringify(ficha)));
    const w = await s.createWorld({ modo: "ia" });
    const before = api.calls;
    expect(s.openWorld(w.id).ficha).toEqual(w.ficha);
    expect(api.calls).toBe(before);
  });

  it("caso 6: la clave sobrevive al cierre y nunca aparece completa", async () => {
    const dir = tempDir();
    const first = open(dir);
    first.saveKey(FAKE_KEY);
    first.close();
    expect(readFileSync(join(dir, "fosforo.sqlite")).includes(FAKE_KEY)).toBe(false);
    const s = open(dir);
    expect(s.vault.read()).toBe(FAKE_KEY);
    const w = await s.createWorld({ modo: "preset", presetId: "corona" });
    const visible = JSON.stringify([s.status(), s.settings(), w]) + s.exportWorld(w.id) + s.vault.redact(`Error con ${FAKE_KEY}`);
    expect(visible).not.toContain(FAKE_KEY);
  });

  it("caso 7: una montaña tapa el radar; sin ella, detecta", () => {
    const radar = { pos: { x: 0, y: 40, z: 0 }, alcance: 8000, activo: true };
    const drone = { x: 5000, y: 150, z: 0 };
    const mountain = (x: number) => 600 * Math.exp(-(((x - 2500) / 500) ** 2));
    expect(radarDetects(mountain, radar, drone)).toMatchObject({ detectado: false, motivo: "tapado" });
    expect(radarDetects(() => 0, radar, drone).detectado).toBe(true);
    expect(radarDetects(() => 0, radar, { ...drone, x: 9000 }).detectado).toBe(false);
  });

  it("caso 8: un misil guiado alcanza a un blanco recto a velocidad constante", () => {
    for (const vel of [{ x: 120, y: 0, z: 0 }, { x: -90, y: 5, z: 60 }, { x: 0, y: 0, z: 140 }]) {
      const target = { pos: { x: 300, y: 500, z: 1500 }, vel };
      const m = createMissile(WEAPONS.avispa, { x: 0, y: 400, z: 0 }, { x: 0, y: 0, z: 1 }, 120);
      for (let t = 0; t < 20 && m.estado === "vuelo"; t += 1 / 120) {
        target.pos = { x: target.pos.x + vel.x / 120, y: target.pos.y + vel.y / 120, z: target.pos.z + vel.z / 120 };
        stepMissile(m, target, 1 / 120);
      }
      expect(m.estado).toBe("impacto");
    }
  });

  it("caso 9: derribado pierde dron y pago, y la máquina hace otro gratis", async () => {
    const s = open(tempDir());
    const w = await s.createWorld({ modo: "preset", presetId: "corona" });
    const start = { ...newPilot(), dinero: 0 };
    let p = settleContract(start, w.estado.encargos[0], { resultado: "derribado", disparos: 2, impactos: 1, segundos: 90, metros: 4000, objetivos: 0, danoRecibido: 100 }).pilot;
    p = loseDrone(p, "dron_1");
    s.save(w.id, w.estado, p);
    p = s.pilot();
    expect([p.dinero, p.drones.length, p.metricas.derribos]).toEqual([0, 0, 1]);
    p = collectMachine(tickMachine(startFreeBuild(p), 3600));
    expect([p.dinero, p.drones.length, p.drones[0].modelo]).toEqual([0, 1, "vencejo"]);
    expect(p.activo).toBe(p.drones[0].id);
  });

  it("caso 10: 500, escribo +100, entran 50: 650", () => {
    let money = 500;
    const target = { leer: () => money, escribir: (v: number) => { money = v; }, min: 0, max: 1e9, entero: true };
    const typed = "+100";
    money += 50;
    expect(applyCheat(typed, target)).toBeNull();
    expect(money).toBe(650);
    expect(applyCheat("cien", target)).toContain("+100");
    expect(money).toBe(650);
  });

  it("caso 11: lo destruido y el progreso siguen al reabrir", async () => {
    const dir = tempDir();
    const s = open(dir);
    const w = await s.createWorld({ modo: "preset", presetId: "corona" });
    const state = destroySite(w.ficha, w.estado, "cor_radar");
    state.reputacion.rescoldo = 23;
    const pilot = { ...newPilot(), dinero: 4321, metricas: { ...newPilot().metricas, disparos: 9 } };
    s.save(w.id, state, pilot);
    s.close();
    const again = open(dir);
    const back = again.openWorld(w.id);
    expect(back.estado.destruidos.cor_radar).toBeDefined();
    expect(back.estado.reputacion.rescoldo).toBe(23);
    expect(again.pilot()).toEqual({ ...pilot, mundoActual: w.id });
  });

  it("caso 12: exportar, importar y exportar da archivos idénticos y sin clave", async () => {
    const s = open(tempDir());
    s.saveKey(FAKE_KEY);
    for (const req of [{ modo: "preset", presetId: "sed" }, { modo: "reserva", semilla: 99 }] as const) {
      const one = s.exportWorld((await s.createWorld(req)).id);
      const two = s.exportWorld(s.importWorld(one).id);
      expect(two).toBe(one);
      expect(one).not.toContain(FAKE_KEY);
    }
  });
});
