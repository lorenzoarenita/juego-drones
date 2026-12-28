import * as THREE from "three";
import { heightAt } from "../../shared/gen/world.ts";
import type { GeneratedWorld, WeatherKind } from "../../shared/types.ts";
import { G } from "../engine/globals.ts";
import type { Engine } from "../engine/renderer.ts";
import type { LoadedWorld } from "./loader.ts";
import { Ocean } from "./ocean.ts";
import { RiverView } from "./rivers.ts";
import { TerrainView } from "./terrain.ts";
import { VegetationView } from "./vegetation.ts";
import { Weather } from "./weather.ts";
import { WorldMap } from "./worldMap.ts";

/**
 * Un archipiélago visible. Al cambiar la calidad gráfica hay que crear otro con
 * el mismo `LoadedWorld`: el mundo generado no cambia.
 */
export class WorldView {
  readonly group = new THREE.Group();
  readonly world: GeneratedWorld;
  readonly weather: Weather;
  private readonly map: WorldMap;
  private readonly terrain: TerrainView;
  private readonly ocean: Ocean;
  private readonly rivers: RiverView;
  private readonly vegetation: VegetationView;
  private readonly hook: (renderer: THREE.WebGLRenderer) => void;

  constructor(private readonly engine: Engine, loaded: LoadedWorld) {
    const { world, chunks } = loaded;
    const { quality: q, renderer } = engine;
    const palette = world.spec.paleta;
    this.world = world;
    engine.setPalette(palette);
    this.map = new WorldMap(renderer, world);
    this.terrain = new TerrainView(world, chunks, q);
    this.ocean = new Ocean(palette, q, world.seed);
    const top = Math.max(200, ...world.islands.map((d) => d.maxHeight)) + 120;
    this.ocean.material.uniforms.uTop.value = top;
    this.rivers = new RiverView(world, palette, q);
    this.vegetation = new VegetationView(renderer, world, q, chunks);
    this.weather = new Weather(engine.atmosphere, world.spec.clima, palette, q);
    this.weather.set("nubes", true);
    this.group.add(this.terrain.group, this.ocean.mesh, this.rivers.group, this.vegetation.group, this.weather.group);
    engine.solidOnly.add(this.terrain.group);
    engine.solidOnly.add(this.vegetation.group);
    engine.waterVisible = () => (this.ocean.mesh.visible && this.ocean.anyVisible) || (this.rivers.group.visible && this.rivers.group.children.length > 0);
    engine.scene.add(this.group);
    this.hook = (r) => {
      if (!this.ocean.mesh.visible || !this.engine.outdoor) return;
      this.map.update(r);
      if (this.ocean.cull(this.engine.camera)) this.ocean.update(r);
    };
    engine.prePasses.add(this.hook);
  }

  setWeather(kind: WeatherKind, instant = false): void {
    this.weather.set(kind, instant);
  }

  setHour(hour: number): void {
    this.engine.atmosphere.setHour(hour);
  }

  /** Verdadero cuando terreno y plantas de alrededor están completos. */
  get settled(): boolean {
    return this.terrain.settled && this.vegetation.settled;
  }

  /** `hurry` siembra más deprisa: para pantallas de carga, no para el vuelo. */
  update(dt: number, hurry = false): void {
    const cam = new THREE.Vector3().setFromMatrixPosition(this.engine.camera.matrixWorld);
    this.weather.update(dt, cam);
    const w = G.uWind.value;
    this.ocean.setWind(this.weather.windForce, w.x, w.y);
    this.terrain.update(dt, cam);
    this.vegetation.update(cam, cam.y - Math.max(0, heightAt(this.world, cam.x, cam.z)), hurry);
  }

  /** Libera la imagen del mundo. El generador sigue vivo hasta `loaded.chunks.dispose()`. */
  dispose(): void {
    this.engine.waterVisible = () => true;
    this.engine.solidOnly.delete(this.terrain.group);
    this.engine.solidOnly.delete(this.vegetation.group);
    this.engine.prePasses.delete(this.hook);
    this.engine.scene.remove(this.group);
    this.terrain.dispose();
    this.ocean.dispose();
    this.rivers.dispose();
    this.vegetation.dispose();
    this.weather.dispose();
    this.map.dispose();
  }
}
