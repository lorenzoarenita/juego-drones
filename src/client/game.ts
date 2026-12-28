import * as THREE from "three";
import type { StoredWorld } from "../server/service.ts";
import { collectMachine, loseDrone, settleContract, startFreeBuild, tickMachine } from "../shared/career.ts";
import { DRONES } from "../shared/catalog.ts";
import { advanceWorld, applyContractOutcome, buildContracts, destroySite } from "../shared/contracts.ts";
import { Rng } from "../shared/rng.ts";
import type { Contract, OwnedDrone, PilotState, QualityName, Settings, WeaponId, WeatherKind, WorldSpec, WorldState } from "../shared/types.ts";
import { AudioEngine } from "./audio/engine.ts";
import { SynthScore } from "./audio/music.ts";
import { Voices } from "./audio/voices.ts";
import { isCapture } from "./captureNames.ts";
import { CAPTURE_SETTINGS, runCapture } from "./captures.ts";
import { QUALITY } from "./engine/quality.ts";
import { Engine } from "./engine/renderer.ts";
import { FxKit } from "./fx/kit.ts";
import { Arena } from "./game/arena.ts";
import { Input } from "./game/input.ts";
import { Session, type FlightOutcome } from "./game/session.ts";
import { Cockpit } from "./models/cockpit.ts";
import { buildDrone, type DroneRig } from "./models/drones.ts";
import { HANGAR_VIEWS, HangarSet, type HangarView } from "./models/hangar.ts";
import { DroneMachineRig } from "./models/machine.ts";
import { equip } from "./models/missiles.ts";
import { api, type KeyInfo } from "./ui/api.ts";
import { Chart } from "./ui/chart.ts";
import { applyTheme, button, h, notify, textOf } from "./ui/dom.ts";
import { HangarScreen } from "./ui/hangarScreen.ts";
import { Hud } from "./ui/hud.ts";
import { Instruments } from "./ui/instruments.ts";
import { firstRun, flightValues, pauseScreen, reportScreen, worldsScreen, type FlightValues } from "./ui/screens.ts";
import { Showroom } from "./ui/showroom.ts";
import { loadWorld, type LoadedWorld } from "./world/loader.ts";
import { WorldView } from "./world/worldView.ts";

export type Modo = "nada" | "hangar" | "muestra" | "vuelo" | "libre";

/** Todo lo que pertenece al archipiélago abierto. */
interface Lugar {
  loaded: LoadedWorld;
  vista: WorldView;
  arena: Arena;
  hud: Hud;
  instruments: Instruments;
  cockpit: Cockpit;
  near: THREE.Scene;
  nodos: THREE.Object3D[];
}

const AUTOSAVE_SECONDS = 15;
const MIN_BATTERY = 15;
const FLIGHT_HOURS = 1 / 150;
const nextFrame = (): Promise<unknown> => new Promise((ok) => requestAnimationFrame(ok));

export class Game {
  settings: Settings = CAPTURE_SETTINGS;
  clave: KeyInfo = { presente: false, origen: "ninguna", oculta: "" };
  pilot!: PilotState;
  mundo: StoredWorld | null = null;
  modo: Modo = "nada";
  /** Encuadre del hangar. */
  vista: HangarView = "general";
  session: Session | null = null;
  pantalla: HangarScreen | null = null;
  muestra: Showroom | null = null;
  /** Partida de escaparate: no se guarda. */
  efimero = false;
  engine!: Engine;
  fx!: FxKit;
  hangar!: HangarSet;
  readonly input: Input;
  readonly audio = new AudioEngine();
  readonly musica = new SynthScore(this.audio);
  readonly voces = new Voices(this.audio);
  private place: Lugar | null = null;
  private display: { key: string; rig: DroneRig } | null = null;
  private values: FlightValues | null = null;
  private ended: FlightOutcome | null = null;
  private last = 0;
  private work = 0;
  private autosave = 0;
  private pausedAt = 0;
  private lastPauseDraw = 0;
  private dirty = false;
  private saving: Promise<void> | null = null;
  private broken = false;
  private readonly eye = new THREE.Vector3(...HANGAR_VIEWS.general.pos);
  private readonly look = new THREE.Vector3(...HANGAR_VIEWS.general.mira);

  constructor(private readonly canvas: HTMLCanvasElement, private readonly visor: HTMLElement, private readonly ui: HTMLElement) {
    this.input = new Input(canvas);
    this.input.onLost = () => this.pause();
    const wake = (): void => this.audio.unlock();
    window.addEventListener("pointerdown", wake);
    window.addEventListener("keydown", wake);
    window.addEventListener("resize", () => this.engine?.resize());
    window.addEventListener("blur", () => this.pause());
    window.addEventListener("beforeunload", (e) => {
      if (this.session && !this.efimero) e.preventDefault();
    });
    ui.addEventListener("click", (e) => {
      if (e.target instanceof Element && e.target.closest("button")) this.voces.click();
    });
  }

  get estado(): WorldState {
    if (!this.mundo) throw new Error("No hay ningún archipiélago abierto.");
    return this.mundo.estado;
  }

  get ficha(): WorldSpec {
    if (!this.mundo) throw new Error("No hay ningún archipiélago abierto.");
    return this.mundo.ficha;
  }

  get lugar(): Lugar {
    if (!this.place) throw new Error("El archipiélago todavía no está levantado.");
    return this.place;
  }

  get activo(): OwnedDrone | null {
    return this.pilot.drones.find((d) => d.id === this.pilot.activo) ?? null;
  }

  // ---------- arranque

  async start(): Promise<void> {
    const query = new URLSearchParams(location.search);
    const captura = query.get("captura");
    applyTheme(this.settings);
    try {
      if (isCapture(captura)) {
        const q = query.get("calidad") ?? "ultra";
        this.settings = { ...CAPTURE_SETTINGS, calidad: q in QUALITY ? (q as QualityName) : "ultra" };
      } else {
        const [settings, clave, pilot] = await Promise.all([api.settings(), api.key(), api.pilot()]);
        this.settings = settings;
        this.clave = clave;
        this.pilot = pilot;
      }
      this.applySettings();
      try {
        this.engine = new Engine(this.canvas);
      } catch (e) {
        console.error(e);
        throw new Error("Tu navegador no ha podido abrir WebGL2. Activa la aceleración por hardware o prueba con una versión reciente de Chrome, Edge o Firefox.");
      }
      await this.buildStage();
      requestAnimationFrame(this.frame);
      if (isCapture(captura)) {
        await runCapture(this, captura);
        document.documentElement.dataset.captura = "lista";
      } else if (this.settings.primeraVez) this.show(firstRun(this));
      else await this.showWorlds();
    } catch (e) {
      if (captura) document.documentElement.dataset.captura = "error";
      this.fail(e);
    }
  }

  private async buildStage(): Promise<void> {
    const step = this.loading("Encendiendo el taller");
    await this.engine.setQuality(this.settings.calidad, step);
    this.engine.dynamicResolution = this.settings.resolucionDinamica;
    this.fx = new FxKit(this.engine.quality);
    this.engine.scene.add(this.fx.group);
    this.hangar = new HangarSet(this.engine, this.fx.lights, this.fx.particles);
    this.hangar.leave();
    this.applySettings();
  }

  /** Error del que no se sale solo. */
  private fail(e: unknown): void {
    console.error(e);
    this.broken = true;
    this.input.activo = false;
    this.input.unlock();
    this.voces.silence();
    this.show(h("main", { class: "centro" }, h("h1", null, "El juego se ha detenido"), h("p", { role: "alert" }, textOf(e)), h("p", null, "Lo último que se guardó sigue a salvo."), button("Volver a cargar", () => location.reload(), { clase: "principal" })));
  }

  show(el: HTMLElement | null): void {
    this.ui.querySelector(".pagina")?.remove();
    if (!el) return;
    el.classList.add("pagina");
    this.ui.prepend(el);
    el.querySelector<HTMLElement>("button.principal, button, input")?.focus({ preventScroll: true });
  }

  loading(title: string, cancel?: () => void): (f: number, text: string) => void {
    const bar = h("progress", { max: 1, value: 0, "aria-label": title });
    const line = h("p", { role: "status" });
    this.show(h("main", { class: "centro" }, h("h1", null, title), bar, line, cancel ? button("Cancelar", cancel) : null));
    return (f, text) => {
      bar.value = f;
      if (line.textContent !== text) line.textContent = text;
    };
  }

  // ---------- ajustes

  applySettings(): void {
    const s = this.settings;
    applyTheme(s);
    this.input.configure(s);
    this.audio.setVolumes(s);
    if (this.engine) this.engine.dynamicResolution = s.resolucionDinamica;
    if (this.hangar) {
      this.hangar.tablon.setPhosphor(s.fosforo);
      this.hangar.tablon.setCrt(s.monitorAntiguo);
    }
  }

  async patch(p: Partial<Settings>): Promise<void> {
    this.settings = { ...this.settings, ...p };
    this.applySettings();
    this.settings = await api.saveSettings(p);
    this.applySettings();
  }

  /** La calidad cambia texturas y mallas: hay que levantarlo todo otra vez. */
  async changeQuality(q: QualityName): Promise<void> {
    await this.patch({ calidad: q });
    const world = this.mundo;
    this.closeWorld();
    this.hangar.dispose();
    this.fx.dispose();
    await this.buildStage();
    if (world) await this.openWorld(world);
    else await this.showWorlds();
  }

  // ---------- mundos

  async showWorlds(): Promise<void> {
    this.closeWorld();
    this.show(worldsScreen(this, await api.worlds()));
  }

  closeWorld(): void {
    this.muestra?.dispose();
    this.muestra = null;
    this.clearDisplay();
    if (this.hangar) this.hangar.leave();
    this.pantalla = null;
    this.modo = "nada";
    this.musica.stop();
    this.voces.silence();
    const p = this.place;
    this.place = null;
    this.mundo = null;
    if (!p) return;
    this.engine.nearScene = null;
    p.cockpit.dispose();
    p.instruments.dispose();
    p.hud.dispose();
    p.arena.dispose();
    p.vista.dispose();
    p.loaded.chunks.dispose();
    p.nodos.forEach((n) => n.removeFromParent());
  }

  async openWorld(w: StoredWorld): Promise<void> {
    this.closeWorld();
    const abort = new AbortController();
    const step = this.loading(w.nombre, () => abort.abort());
    let loaded: LoadedWorld;
    try {
      loaded = await loadWorld(w.ficha, w.semilla, (f, t) => step(f * 0.75, t), abort.signal);
    } catch (e) {
      if (!abort.signal.aborted) throw e;
      return this.showWorlds();
    }
    const { scene } = this.engine;
    const before = new Set(scene.children);
    this.engine.setPalette(w.ficha.paleta);
    const vista = new WorldView(this.engine, loaded);
    if (!vista.group.parent) scene.add(vista.group);
    const arena = await Arena.create(loaded.world, w.estado, (f, t) => step(0.75 + 0.2 * f, t));
    scene.add(arena.group);
    step(0.97, "Dibujando la carta");
    await nextFrame();
    const chart = new Chart(arena);
    const instruments = new Instruments(chart);
    const cockpit = new Cockpit(instruments, this.fx.lights);
    const near = new THREE.Scene();
    near.add(cockpit.root);
    this.mundo = w;
    this.place = { loaded, vista, arena, hud: new Hud(this.visor, chart), instruments, cockpit, near, nodos: scene.children.filter((c) => !before.has(c)) };
    if (w.estado.encargos.length === 0) w.estado = buildContracts(w.ficha, w.estado, w.semilla);
    this.pilot = this.safeguard({ ...this.pilot, mundoActual: w.id });
    this.save();
    this.musica.setSeed(w.semilla);
    this.musica.start();
    step(0.99, "Preparando sombreadores");
    await this.engine.warm(near);
    w.avisos.forEach((a) => notify(a, "info"));
    this.enterHangar();
  }

  private showLand(on: boolean): void {
    this.place?.nodos.forEach((n) => (n.visible = on));
  }

  // ---------- guardado

  /** Nadie se queda sin nada que pilotar: la máquina siempre regala el modelo básico. */
  private safeguard(p: PilotState): PilotState {
    let out = p;
    if (out.drones.length === 0 && !out.maquina) out = startFreeBuild(out);
    if (out.drones.length && !out.drones.some((d) => d.id === out.activo)) out = { ...out, activo: out.drones[0].id };
    return out;
  }

  commit(p: PilotState): void {
    this.pilot = this.safeguard(p);
    this.save();
    this.syncDisplay();
    this.pantalla?.render();
  }

  setEstado(e: WorldState): void {
    if (!this.mundo) return;
    this.mundo.estado = e;
    this.save();
    this.pantalla?.render();
  }

  save(): void {
    if (this.efimero || !this.mundo) return;
    this.dirty = true;
    this.saving ??= this.flush();
  }

  /** Espera a que lo pendiente esté en el disco. */
  async saved(): Promise<void> {
    await this.saving;
  }

  private async flush(): Promise<void> {
    try {
      while (this.dirty && this.mundo) {
        this.dirty = false;
        await api.save(this.mundo.id, this.mundo.estado, this.pilot);
      }
    } catch (e) {
      this.dirty = true;
      notify(`No se ha podido guardar. ${textOf(e)}`, "alerta");
    } finally {
      this.saving = null;
    }
  }

  // ---------- hangar

  enterHangar(): void {
    this.showLand(false);
    this.fx.clear();
    this.hangar.enter();
    this.hangar.setDoor(1, true);
    this.lugar.vista.setHour(this.estado.hora);
    this.syncDisplay();
    this.pantalla = new HangarScreen(this);
    this.show(this.pantalla.root);
    this.modo = "hangar";
    this.musica.setTension(0.05);
    this.engine.cut();
  }

  private clearDisplay(): void {
    this.display?.rig.dispose();
    this.display = null;
  }

  /** El dron elegido, en la plataforma, con sus armas y sus heridas. */
  syncDisplay(): void {
    const d = this.activo;
    const job = this.pilot.maquina;
    const away = !d || (job?.tipo === "reparar" && job.dron === d.id) || this.muestra !== null;
    const key = away ? "" : JSON.stringify([d.id, d.modelo, d.armas, Math.round(d.casco / 5)]);
    if (this.display?.key === key) return;
    this.clearDisplay();
    if (away) return;
    const rig = buildDrone(d.modelo);
    rig.root.position.y = rig.suelo;
    rig.setDamage(1 - d.casco / 100);
    equip(rig.anclajes, d.armas.slice(0, rig.anclajes.length));
    this.hangar.plataforma.add(rig.root);
    this.display = { key, rig };
  }

  openShowroom(): void {
    this.pantalla = null;
    this.muestra = new Showroom(this);
    this.syncDisplay();
    this.show(this.muestra.root);
    this.modo = "muestra";
  }

  closeShowroom(): void {
    this.muestra?.dispose();
    this.muestra = null;
    this.enterHangar();
  }

  private runMachine(dt: number): void {
    const job = this.pilot?.maquina;
    if (!job) return;
    this.work += dt;
    this.autosave += dt;
    if (this.work >= 1) {
      this.pilot = tickMachine(this.pilot, this.work);
      this.work = 0;
      const now = this.pilot.maquina;
      if (!now || now.restante <= 0) {
        this.commit(now ? collectMachine(this.pilot) : this.pilot);
        const text = `${DRONES[job.modelo].nombre}: ${job.tipo === "fabricar" ? "recién salido de la máquina" : "reparado"}`;
        if (this.session) this.lugar.hud.aviso(text, "exito");
        else notify(text, "exito");
        this.voces.good();
      }
    }
    if (this.autosave > AUTOSAVE_SECONDS) {
      this.autosave = 0;
      this.save();
    }
  }

  // ---------- vuelo

  async launch(contrato: Contract | null): Promise<void> {
    const dron = this.activo;
    if (!dron) throw new Error("No tienes ningún dron. Espera a que la máquina termine uno.");
    if (this.pilot.maquina?.tipo === "reparar" && this.pilot.maquina.dron === dron.id) throw new Error(`${dron.nombre} está en la máquina. Elige otro o espera.`);
    if (dron.bateria < MIN_BATTERY) throw new Error(`${dron.nombre} casi no tiene batería. Cárgalo en Drones.`);
    // El navegador solo entrega el ratón justo después de un clic.
    this.input.lock();
    const step = this.loading(contrato?.titulo ?? "Vuelo libre");
    step(0.4, "Abriendo la compuerta");
    this.modo = "nada";
    this.pantalla = null;
    this.hangar.leave();
    this.voces.machine(0);
    this.clearDisplay();
    this.fx.clear();
    this.showLand(true);
    const { arena, vista, hud } = this.lugar;
    arena.sync(this.estado);
    const free: WeatherKind[] = ["despejado", "nubes", "mar_de_nubes", "nubes"];
    const session = new Session({
      engine: this.engine, fx: this.fx, vista, arena, input: this.input, voces: this.voces, musica: this.musica, ficha: this.ficha, estado: this.estado, dron, municion: this.pilot.municion,
      bengalas: this.pilot.bengalas, contrato, clima: contrato?.clima ?? new Rng(this.estado.dia + 11).pick(free), hora: contrato?.hora ?? this.estado.hora, tutorial: !contrato && !this.pilot.tutorialHecho,
      hooks: {
        radio: (quien, texto) => {
          this.voces.radio(quien, texto);
          hud.radio(quien.nombre, texto);
        },
        aviso: (texto, tono) => hud.aviso(texto, tono),
        // Lo destruido queda guardado en el acto, aunque el vuelo acabe mal.
        destruido: (id) => this.setEstado(destroySite(this.ficha, this.estado, id)),
        pausa: () => this.pause(),
        fin: (o) => (this.ended = o),
      },
    });
    step(0.7, "Trayendo el terreno");
    await this.settle();
    this.session = session;
    this.show(null);
    hud.begin(contrato?.titulo ?? "Vuelo libre", contrato !== null && contrato.tipo !== "defensa");
    this.values = flightValues(this, session);
    this.ui.append(this.values.el);
    (document.activeElement as HTMLElement | null)?.blur();
    this.input.reset();
    this.input.activo = true;
    this.engine.cut();
    this.modo = "vuelo";
    if (!this.input.locked && !this.efimero) hud.aviso("Haz clic en la imagen para tomar los mandos", "info");
  }

  /** Espera a que el terreno cercano a la cámara esté completo. */
  async settle(limit = 20): Promise<void> {
    const end = performance.now() + limit * 1000;
    do {
      this.lugar.vista.update(1 / 60, true);
      this.engine.render(1 / 60);
      await nextFrame();
    } while (!this.lugar.vista.settled && performance.now() < end);
  }

  pause(): void {
    const s = this.session;
    if (!s || s.pausado || this.modo !== "vuelo" || this.efimero) return;
    s.pause();
    this.musica.stop();
    this.input.activo = false;
    this.input.unlock();
    this.input.reset();
    this.pausedAt = performance.now();
    this.show(pauseScreen(this, s));
  }

  resume(): void {
    const s = this.session;
    if (!s?.pausado) return;
    this.show(null);
    (document.activeElement as HTMLElement | null)?.blur();
    s.resume();
    this.musica.start();
    this.input.reset();
    this.input.activo = true;
    this.input.lock();
  }

  /** Cierra el vuelo: cobra, apunta daños y deja correr el tiempo del mundo. */
  private land(o: FlightOutcome): void {
    const s = this.session;
    if (!s || !this.mundo) return;
    const id = this.pilot.activo;
    this.session = null;
    this.modo = "nada";
    this.input.activo = false;
    this.input.unlock();
    this.input.reset();
    this.values?.el.remove();
    this.values = null;
    this.engine.nearScene = null;
    this.lugar.hud.clear();
    s.dispose();

    const { pilot, report } = settleContract(this.pilot, o.contrato, o.vuelo);
    const municion = { ...pilot.municion };
    for (const [a, n] of Object.entries(o.municion) as [WeaponId, number][]) municion[a] = Math.max(0, municion[a] + n);
    let p: PilotState = {
      ...pilot, municion, bengalas: Math.max(0, pilot.bengalas + o.bengalas), tutorialHecho: pilot.tutorialHecho || o.tutorialHecho,
      drones: pilot.drones.map((d) => (d.id === id ? { ...d, casco: o.casco, bateria: o.bateria } : d)),
    };
    if (o.vuelo.resultado === "derribado" && p.drones.some((d) => d.id === id)) p = loseDrone(p, id);

    const { ficha, semilla } = this.mundo;
    let e = this.mundo.estado;
    let hours = o.vuelo.segundos * FLIGHT_HOURS + 1;
    if (o.contrato) {
      const c = o.contrato;
      hours += (c.hora - e.hora + 24) % 24;
      e = applyContractOutcome(ficha, e, c, o.vuelo.resultado === "exito");
      e = { ...e, encargos: e.encargos.filter((x) => x.id !== c.id) };
    }
    e = advanceWorld(ficha, e, hours, semilla);
    if (e.encargos.length < 4) e = buildContracts(ficha, e, semilla);
    this.mundo.estado = e;
    this.lugar.arena.sync(e);
    this.commit(p);
    this.musica.start();
    this.musica.setTension(0.05);
    this.show(reportScreen(this, report));
  }

  /** Cámara suelta sobre el archipiélago, para las capturas. */
  async freeCamera(eye: THREE.Vector3, look: THREE.Vector3, hora: number, clima: WeatherKind): Promise<void> {
    this.modo = "nada";
    this.pantalla = null;
    this.hangar.leave();
    this.clearDisplay();
    this.fx.clear();
    this.showLand(true);
    this.show(null);
    const cam = this.engine.camera;
    cam.position.copy(eye);
    cam.up.set(0, 1, 0);
    cam.lookAt(look);
    cam.fov = 52;
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
    this.lugar.vista.setHour(hora);
    this.lugar.vista.setWeather(clima, true);
    await this.settle();
    this.engine.cut();
    this.modo = "libre";
  }

  // ---------- fotogramas

  private readonly frame = (now: number): void => {
    if (this.broken) return;
    requestAnimationFrame(this.frame);
    const dt = Math.min(0.1, Math.max(0, (now - this.last) / 1000));
    this.last = now;
    try {
      this.advance(dt);
    } catch (e) {
      this.fail(e);
    }
  };

  private advance(dt: number): void {
    const s = this.session;
    this.input.update(dt, s?.vuelo.modo === "avion");
    if (!s?.pausado && this.modo !== "nada") this.runMachine(dt);
    if (this.modo === "vuelo" && s) this.fly(dt, s);
    else if (this.modo === "hangar" || this.modo === "muestra") this.workshop(dt);
    else if (this.modo === "libre") {
      const cam = this.engine.camera;
      this.lugar.vista.update(dt);
      this.lugar.arena.update(dt, cam.position, this.fx.particles);
      this.fx.update(dt, cam.position);
      this.engine.render(dt);
    }
    if (!this.input.activo) this.padMenu();
    this.input.endFrame();
  }

  private fly(dt: number, s: Session): void {
    const { cockpit, hud, near } = this.lugar;
    if (s.pausado) {
      if (this.input.pressed("pausa") && performance.now() - this.pausedAt > 400) this.resume();
    } else {
      s.update(dt);
      if (this.ended) {
        const o = this.ended;
        this.ended = null;
        this.land(o);
        return;
      }
      cockpit.update(dt, s);
      this.engine.nearScene = cockpit.root.visible ? near : null;
      hud.update(dt, s, this.engine.camera);
      this.fx.update(dt, this.engine.camera.position);
    }
    this.values?.update(this.settings.trucos && (s.pausado || (this.input.libre && !this.input.locked)));
    if (s.pausado) {
      const now = performance.now();
      if (now - this.lastPauseDraw < 100) return;
      this.lastPauseDraw = now;
    }
    this.engine.render(s.pausado ? 1e-5 : dt);
  }

  private workshop(dt: number): void {
    const job = this.pilot.maquina;
    if (job) {
      const target = this.pilot.drones.find((d) => d.id === job.dron);
      this.hangar.maquina.setProgress(DroneMachineRig.visual({ ...job, restante: Math.max(0, job.restante - this.work) }), job.modelo, job.tipo, target ? 1 - target.casco / 100 : 0.6);
    } else this.hangar.maquina.setProgress(0, null);
    this.voces.machine(job ? 1 : 0);
    this.hangar.update(dt);
    this.display?.rig.update(dt);
    if (this.muestra) this.muestra.update(dt);
    else this.moveCamera(dt);
    this.pantalla?.tick();
    this.fx.update(dt, this.engine.camera.position);
    this.engine.render(dt);
  }

  private moveCamera(dt: number): void {
    const v = HANGAR_VIEWS[this.vista];
    const k = 1 - Math.exp(-dt * 2.6);
    this.eye.lerp(new THREE.Vector3(...v.pos), k);
    this.look.lerp(new THREE.Vector3(...v.mira), k);
    const cam = this.engine.camera;
    cam.position.copy(this.eye);
    cam.up.set(0, 1, 0);
    cam.lookAt(this.look);
    // El panel ocupa la izquierda: la cámara se vuelve un poco para no taparlo.
    if (this.canvas.clientWidth > 1000) cam.rotateY(0.24);
    cam.fov += (v.fov - cam.fov) * k;
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
  }

  /** Cruceta y botón A para usar los menús con el mando. */
  private padMenu(): void {
    const step = (this.input.padPressed(13) || this.input.padPressed(15) ? 1 : 0) - (this.input.padPressed(12) || this.input.padPressed(14) ? 1 : 0);
    if (step) {
      const list = Array.from(this.ui.querySelectorAll<HTMLElement>("button:not(:disabled), input, select, textarea")).filter((e) => e.offsetParent !== null);
      const at = list.indexOf(document.activeElement as HTMLElement);
      list[(at + step + list.length) % Math.max(1, list.length)]?.focus();
    }
    if (this.input.padPressed(0)) (document.activeElement as HTMLElement | null)?.click();
  }
}
