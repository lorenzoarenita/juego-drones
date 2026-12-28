import * as THREE from "three";
import { hash2, Rng } from "../../shared/rng.ts";
import { LAYER } from "../engine/globals.ts";
import type { Finish, MaterialSet } from "./finishes.ts";

export type P2 = [number, number];
export type P3 = [number, number, number];

/** Corte de un casco: posición, ancho, alto y cuadratura (2 elipse, 4 casi caja). */
export interface Station {
  z: number;
  w: number;
  h: number;
  x?: number;
  y?: number;
  n?: number;
}

/** Corte de un ala: borde de ataque, cuerda y grosor relativo. */
export interface WingStation {
  p: P3;
  c: number;
  t?: number;
}

interface Bucket {
  pos: number[];
  nor: number[];
  mask: number[];
  idx: number[];
}

interface GridOptions {
  /** Hacia dónde mira una lámina abierta. Las cerradas miran hacia fuera. */
  ref?: P3;
  inward?: boolean;
  edge?: (i: number, j: number) => number;
}

const NONE: P3 = [0, 0, 0];
const V = (p: P3): THREE.Vector3 => new THREE.Vector3(p[0], p[1], p[2]);
const catmull = (a: number, b: number, c: number, d: number, t: number): number => b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));

/**
 * Reúne piezas en una malla por material. Cada vértice lleva su desgaste: x =
 * arista expuesta, y = hueco, z = zona quemada. En modo esqueleto, las mismas
 * órdenes dibujan costillas y largueros en lugar de chapa.
 */
export class MeshKit {
  /** Hollín y sombra de las piezas que se dibujen a continuación. */
  soot = 0;
  shade = 0;
  private readonly buckets = new Map<Finish, Bucket>();
  private bucket!: Bucket;
  private readonly m = new THREE.Matrix4();
  private readonly nm = new THREE.Matrix3();

  constructor(private readonly mats: MaterialSet, private readonly bones = false, private readonly simple = false) {
    this.use("casco");
  }

  use(finish: Finish): void {
    const name = this.bones ? "hueso" : finish;
    let b = this.buckets.get(name);
    if (!b) this.buckets.set(name, (b = { pos: [], nor: [], mask: [], idx: [] }));
    this.bucket = b;
  }

  at(pos: P3, rot: P3, draw: () => void, scale: P3 | number = 1): void {
    const before = this.m.clone();
    const s = typeof scale === "number" ? new THREE.Vector3(scale, scale, scale) : V(scale);
    this.m.multiply(new THREE.Matrix4().compose(V(pos), new THREE.Quaternion().setFromEuler(new THREE.Euler(rot[0], rot[1], rot[2], "YXZ")), s));
    this.nm.getNormalMatrix(this.m);
    draw();
    this.m.copy(before);
    this.nm.getNormalMatrix(this.m);
  }

  /** Dibuja dos veces, la segunda reflejada. */
  mirror(draw: (side: number) => void): void {
    draw(1);
    this.at(NONE, NONE, () => draw(-1), [-1, 1, 1]);
  }

  private vertex(p: THREE.Vector3, n: THREE.Vector3, edge: number): number {
    const b = this.bucket;
    const q = p.clone().applyMatrix4(this.m);
    const k = n.clone().applyMatrix3(this.nm).normalize();
    b.pos.push(q.x, q.y, q.z);
    b.nor.push(k.x, k.y, k.z);
    b.mask.push(edge, this.shade, this.soot, 0);
    return b.pos.length / 3 - 1;
  }

  /** Orienta cada triángulo según sus normales: así da igual el orden y los reflejos. */
  private tri(a: number, b: number, c: number): void {
    const { pos, nor, idx } = this.bucket;
    const g = (i: number, o: number): number => pos[i * 3 + o];
    const ux = g(b, 0) - g(a, 0), uy = g(b, 1) - g(a, 1), uz = g(b, 2) - g(a, 2);
    const vx = g(c, 0) - g(a, 0), vy = g(c, 1) - g(a, 1), vz = g(c, 2) - g(a, 2);
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    if (nx * nx + ny * ny + nz * nz < 1e-18) return;
    let dot = 0;
    for (const i of [a, b, c]) dot += nx * nor[i * 3] + ny * nor[i * 3 + 1] + nz * nor[i * 3 + 2];
    if (dot >= 0) idx.push(a, b, c);
    else idx.push(a, c, b);
  }

  private quad(a: number, b: number, c: number, d: number): void {
    this.tri(a, b, c);
    this.tri(a, c, d);
  }

  /** Superficie por rejilla con normales calculadas. */
  grid(nu: number, nv: number, closed: boolean, f: (i: number, j: number) => P3, o: GridOptions = {}): void {
    const W = nu + 1;
    const P: THREE.Vector3[] = [];
    const mid: THREE.Vector3[] = [];
    for (let j = 0; j <= nv; j++) {
      const c = new THREE.Vector3();
      for (let i = 0; i <= nu; i++) {
        const p = V(f(closed ? i % nu : i, j));
        P.push(p);
        if (i < nu || !closed) c.add(p);
      }
      mid.push(c.divideScalar(closed ? nu : W));
    }
    let facing = 0;
    const N = P.map((p, k) => {
      const i = k % W;
      const j = (k - i) / W;
      const l = closed ? (i - 1 + nu) % nu : Math.max(0, i - 1);
      const r = closed ? (i + 1) % nu : Math.min(nu, i + 1);
      const n = P[j * W + r].clone().sub(P[j * W + l]).cross(P[Math.min(nv, j + 1) * W + i].clone().sub(P[Math.max(0, j - 1) * W + i]));
      facing += n.dot(o.ref ? V(o.ref) : p.clone().sub(mid[j]));
      return n;
    });
    const sign = (facing < 0 ? -1 : 1) * (o.inward ? -1 : 1);
    const base = P.map((p, k) => {
      const i = k % W;
      const j = (k - i) / W;
      let n = N[k].multiplyScalar(sign);
      if (n.lengthSq() < 1e-14) n = mid[j].clone().sub(mid[j === 0 ? Math.min(1, nv) : j - 1]);
      if (n.lengthSq() < 1e-14) n.set(0, 1, 0);
      return this.vertex(p, n.normalize(), o.edge?.(i, j) ?? 0);
    });
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) this.quad(base[j * W + i], base[j * W + i + 1], base[(j + 1) * W + i + 1], base[(j + 1) * W + i]);
  }

  /** Tapa plana de un contorno convexo. */
  fan(points: P3[], normal: P3): void {
    const c = points.reduce((s, p) => s.add(V(p)), new THREE.Vector3()).divideScalar(points.length);
    const n = V(normal);
    const hub = this.vertex(c, n, 0);
    const inner = points.map((p) => this.vertex(V(p).lerp(c, 0.14), n, 0));
    const outer = points.map((p) => this.vertex(V(p), n, 1));
    points.forEach((_, i) => {
      const k = (i + 1) % points.length;
      this.tri(hub, inner[i], inner[k]);
      this.quad(inner[i], outer[i], outer[k], inner[k]);
    });
  }

  /** Casco suave que pasa por varios cortes, a lo largo de z. */
  loft(stations: Station[], sides = 28, caps = true): void {
    const sub = 3;
    const rows = (stations.length - 1) * sub;
    const read = (row: number, key: "z" | "w" | "h" | "x" | "y" | "n"): number => {
      const s = Math.min(stations.length - 2, Math.floor(row / sub));
      const v = (i: number): number => stations[Math.max(0, Math.min(stations.length - 1, i))][key] ?? (key === "n" ? 2.4 : 0);
      const out = catmull(v(s - 1), v(s), v(s + 1), v(s + 2), row / sub - s);
      return key === "w" || key === "h" ? Math.max(0.001, out) : key === "n" ? Math.max(1.6, out) : out;
    };
    const point = (i: number, row: number): P3 => {
      const a = (i / sides) * Math.PI * 2;
      const e = 2 / read(row, "n");
      const c = Math.cos(a);
      const s = Math.sin(a);
      return [read(row, "x") + (Math.sign(c) * Math.abs(c) ** e * read(row, "w")) / 2, read(row, "y") + (Math.sign(s) * Math.abs(s) ** e * read(row, "h")) / 2, read(row, "z")];
    };
    if (this.bones) {
      for (let j = 0; j < stations.length; j++) if (stations[j].w > 0.12) this.tube(Array.from({ length: 14 }, (_, i) => point((i / 14) * sides, j * sub)), 0.014, 4, true);
      for (let i = 0; i < 8; i++) this.tube(Array.from({ length: rows + 1 }, (_, j) => point((i / 8) * sides, j)), 0.01, 4);
      return;
    }
    this.grid(sides, rows, true, point, {
      edge: (i, j) => Math.abs(Math.sin((i / sides) * Math.PI * 4)) ** 6 * Math.min(0.8, Math.max(0, read(j, "n") - 2.1) * 0.5),
    });
    if (!caps) return;
    for (const [row, dir] of [[0, -1], [rows, 1]] as const) {
      if (read(row, "w") > 0.03) this.fan(Array.from({ length: sides }, (_, i) => point(i, row)), [0, 0, Math.sign(read(row, "z") - read(rows - row, "z")) || dir]);
    }
  }

  /** Perfil aerodinámico entre cortes. `from` y `to` recortan la cuerda para separar los alerones. */
  wing(stations: WingStation[], from = 0, to = 1): void {
    const N = 20;
    const span = V(stations[stations.length - 1].p).sub(V(stations[0].p));
    const up = new THREE.Vector3(0, 0, 1).cross(span).normalize();
    const point = (i: number, j: number): P3 => {
      const s = stations[j];
      const a = (i / N) * Math.PI * 2;
      const x = from + ((to - from) * (1 + Math.cos(a))) / 2;
      const thick = 5 * (s.t ?? 0.12) * s.c * (0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x * x + 0.2843 * x ** 3 - 0.1015 * x ** 4) + 0.004;
      const y = Math.abs(Math.sin(a)) < 1e-6 ? 0 : Math.sign(Math.sin(a)) * thick;
      return [s.p[0] + up.x * y, s.p[1] + up.y * y, s.p[2] + s.c * x + up.z * y];
    };
    if (this.bones) {
      stations.forEach((_, j) => this.tube(Array.from({ length: N }, (_, i) => point(i, j)), 0.01, 4, true));
      for (const i of [N / 2, 4, N - 4]) this.tube(stations.map((_, j) => point(i, j)), 0.018, 4);
      return;
    }
    this.grid(N, stations.length - 1, true, point, { edge: (i) => (Math.abs(i - N / 2) <= 1 ? 1 : i <= 1 || i >= N - 1 ? 0.7 : 0) });
    const out = span.normalize();
    this.fan(Array.from({ length: N }, (_, i) => point(i, stations.length - 1)), [out.x, out.y, out.z]);
    this.fan(Array.from({ length: N }, (_, i) => point(i, 0)), [-out.x, -out.y, -out.z]);
  }

  /** Pieza torneada. El perfil (radio, altura) avanza con el exterior a su derecha: subir es cara externa, bajar es interna. */
  lathe(profile: P2[], sides = 28, axis: "y" | "z" = "y"): void {
    if (this.simple) sides = Math.max(4, Math.floor(sides / 2));
    const place = (r: number, h: number, a: number): THREE.Vector3 => (axis === "y" ? new THREE.Vector3(r * Math.cos(a), h, r * Math.sin(a)) : new THREE.Vector3(r * Math.cos(a), -r * Math.sin(a), h));
    if (this.bones) {
      profile.forEach(([r, h], i) => {
        if (r > 0.05 && (i === 0 || Math.hypot(r - profile[i - 1][0], h - profile[i - 1][1]) > 0.08)) this.tube(Array.from({ length: 14 }, (_, k) => place(r, h, (k / 14) * Math.PI * 2).toArray() as P3), 0.01, 4, true);
      });
      return;
    }
    const normals = profile.slice(1).map((p, i) => {
      const dr = p[0] - profile[i][0];
      const dh = p[1] - profile[i][1];
      const l = Math.hypot(dr, dh) || 1;
      return [dh / l, -dr / l, l] as P3;
    });
    normals.forEach((n, s) => {
      if (n[2] < 1e-6) return;
      const join = (o: P3 | undefined): { n: P2; crease: number } => {
        if (!o || n[0] * o[0] + n[1] * o[1] < 0.8) return { n: [n[0], n[1]], crease: 1 };
        return { n: [n[0] + o[0], n[1] + o[1]], crease: 0 };
      };
      const a = join(normals[s - 1]);
      const b = join(normals[s + 1]);
      const inset = Math.min(0.3, 0.04 / n[2]);
      const rings: [number, number][] = [[0, profile[s][0] > 1e-4 ? a.crease : 0], [1, profile[s + 1][0] > 1e-4 ? b.crease : 0]];
      if (a.crease) rings.splice(1, 0, [inset, 0]);
      if (b.crease) rings.splice(rings.length - 1, 0, [1 - inset, 0]);
      let before: number[] = [];
      for (const [t, edge] of rings) {
        const r = profile[s][0] + (profile[s + 1][0] - profile[s][0]) * t;
        const h = profile[s][1] + (profile[s + 1][1] - profile[s][1]) * t;
        const nr = a.n[0] + (b.n[0] - a.n[0]) * t;
        const nh = a.n[1] + (b.n[1] - a.n[1]) * t;
        const now = Array.from({ length: sides + 1 }, (_, i) => {
          const w = (i / sides) * Math.PI * 2;
          return this.vertex(place(r, h, w), place(nr, nh, w), edge);
        });
        if (before.length) for (let i = 0; i < sides; i++) this.quad(before[i], before[i + 1], now[i + 1], now[i]);
        before = now;
      }
    });
  }

  /** Caja con cantos matados. `top` estrecha la cara superior en x y z. */
  box(w: number, h: number, d: number, bevel = 0.02, top: P2 = [1, 1]): void {
    const c = Array.from({ length: 8 }, (_, i) => {
      const y = i & 2 ? 1 : -1;
      return new THREE.Vector3(((i & 1 ? 1 : -1) * w * (y > 0 ? top[0] : 1)) / 2, (y * h) / 2, ((i & 4 ? 1 : -1) * d * (y > 0 ? top[1] : 1)) / 2);
    });
    if (this.bones) {
      if (Math.max(w, h, d) < 0.3) return;
      for (let i = 0; i < 8; i++) for (const bit of [1, 2, 4]) if (!(i & bit)) this.tube([c[i].toArray() as P3, c[i | bit].toArray() as P3], 0.012, 4);
      return;
    }
    if (this.simple) {
      const cross = (a: number): [number, number] => (a === 1 ? [2, 4] : a === 2 ? [1, 4] : [1, 2]);
      for (const axis of [1, 2, 4]) {
        const [u, v] = cross(axis);
        for (const side of [0, axis]) {
          const ring = [side, side | u, side | u | v, side | v];
          const n = c[ring[1]].clone().sub(c[ring[0]]).cross(c[ring[3]].clone().sub(c[ring[0]])).normalize();
          if (n.dot(c[ring[0]].clone().add(c[ring[2]])) < 0) n.negate();
          const ids = ring.map((r) => this.vertex(c[r], n, 0));
          this.quad(ids[0], ids[1], ids[2], ids[3]);
        }
      }
      return;
    }
    const small = Math.min(w * top[0], h, d * top[1], w, d);
    const b = Math.min(bevel, small * 0.3);
    const e = Math.min(0.05, small * 0.2);
    const outer: Map<number, number>[] = [];
    const cross = (a: number): [number, number] => (a === 1 ? [2, 4] : a === 2 ? [1, 4] : [1, 2]);
    for (const axis of [1, 2, 4]) {
      const [u, v] = cross(axis);
      for (const side of [0, axis]) {
        const ring = [side, side | u, side | u | v, side | v];
        const n = c[ring[1]].clone().sub(c[ring[0]]).cross(c[ring[3]].clone().sub(c[ring[0]])).normalize();
        if (n.dot(c[ring[0]].clone().add(c[ring[2]])) < 0) n.negate();
        const inset = (i: number, by: number): THREE.Vector3 => {
          const p = c[ring[i]];
          const toward = (q: THREE.Vector3): THREE.Vector3 => q.clone().sub(p).normalize().multiplyScalar(by);
          return p.clone().add(toward(c[ring[(i + 1) % 4]])).add(toward(c[ring[(i + 3) % 4]]));
        };
        const out = ring.map((_, i) => this.vertex(inset(i, b), n, 1));
        const inn = ring.map((_, i) => this.vertex(inset(i, b + e), n, 0));
        this.quad(inn[0], inn[1], inn[2], inn[3]);
        for (let i = 0; i < 4; i++) this.quad(out[i], out[(i + 1) % 4], inn[(i + 1) % 4], inn[i]);
        outer.push(new Map(ring.map((r, i) => [r, out[i]])));
      }
    }
    const face = (axis: number, corner: number): number => outer[(axis === 1 ? 0 : axis === 2 ? 2 : 4) + (corner & axis ? 1 : 0)].get(corner)!;
    for (let i = 0; i < 8; i++) {
      this.tri(face(1, i), face(2, i), face(4, i));
      for (const along of [1, 2, 4]) {
        if (i & along) continue;
        const [p, q] = cross(along);
        const j = i | along;
        this.quad(face(p, i), face(p, j), face(q, j), face(q, i));
      }
    }
  }

  /** Contorno en xy extruido a lo largo de z, centrado. */
  prism(outline: P2[], depth: number): void {
    if (this.bones) {
      for (const z of [-depth / 2, depth / 2]) this.tube(outline.map(([x, y]) => [x, y, z] as P3), 0.012, 4, true);
      return;
    }
    const flat = outline.map(([x, y]) => new THREE.Vector2(x, y));
    const faces = THREE.ShapeUtils.triangulateShape(flat, []);
    const turn = THREE.ShapeUtils.isClockWise(flat) ? -1 : 1;
    for (const s of [-1, 1]) {
      const ids = outline.map(([x, y]) => this.vertex(new THREE.Vector3(x, y, (s * depth) / 2), new THREE.Vector3(0, 0, s), 0.35));
      for (const f of faces) this.tri(ids[f[0]], ids[f[1]], ids[f[2]]);
    }
    outline.forEach((a, i) => {
      const b = outline[(i + 1) % outline.length];
      const n = new THREE.Vector3((b[1] - a[1]) * turn, -(b[0] - a[0]) * turn, 0).normalize();
      const v = ([[a, -1], [b, -1], [b, 1], [a, 1]] as [P2, number][]).map(([p, s]) => this.vertex(new THREE.Vector3(p[0], p[1], (s * depth) / 2), n, 0.35));
      this.quad(v[0], v[1], v[2], v[3]);
    });
  }

  /** Tubo por una lista de puntos. */
  tube(points: P3[], r: number, sides = 8, closed = false): void {
    if (this.simple) sides = Math.max(4, Math.floor(sides / 2));
    const p = points.map(V);
    if (closed) p.push(p[0].clone());
    let side: THREE.Vector3 | null = null;
    let before: number[] = [];
    p.forEach((c, i) => {
      const prev = i > 0 ? p[i - 1] : closed ? p[p.length - 2] : c;
      const next = i < p.length - 1 ? p[i + 1] : closed ? p[1] : c;
      const dir = next.clone().sub(prev).normalize();
      side = side ? side.addScaledVector(dir, -side.dot(dir)) : new THREE.Vector3(0, 1, 0).cross(dir);
      if (side.lengthSq() < 1e-8) side = new THREE.Vector3(1, 0, 0).cross(dir);
      side.normalize();
      const other = dir.clone().cross(side);
      const ring: number[] = [];
      for (let s = 0; s <= sides; s++) {
        const a = (s / sides) * Math.PI * 2;
        const n = side.clone().multiplyScalar(Math.cos(a)).addScaledVector(other, Math.sin(a));
        ring.push(this.vertex(c.clone().addScaledVector(n, r), n, 0));
      }
      if (before.length) for (let s = 0; s < sides; s++) this.quad(before[s], before[s + 1], ring[s + 1], ring[s]);
      before = ring;
    });
  }

  /** Cable colgado entre dos puntos. */
  cable(a: P3, b: P3, sag: number, r = 0.02): void {
    this.tube(Array.from({ length: 11 }, (_, i) => {
      const t = i / 10;
      return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t - sag * 4 * t * (1 - t), a[2] + (b[2] - a[2]) * t] as P3;
    }), r, 5);
  }

  /** Media esfera hacia +y. */
  dome(r: number, squash = 1, sides = 20): void {
    this.lathe(Array.from({ length: 8 }, (_, i) => [r * Math.cos((i / 7) * Math.PI * 0.5), r * squash * Math.sin((i / 7) * Math.PI * 0.5)] as P2), sides);
  }

  /** Corona de tornillos alrededor del eje y. */
  bolts(radius: number, count: number, size: number): void {
    if (this.simple) return;
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2;
      this.at([Math.cos(a) * radius, 0, Math.sin(a) * radius], NONE, () => this.lathe([[size, 0], [size, size * 0.9], [size * 0.6, size * 1.2], [0, size * 1.2]], 6));
    }
  }

  /** Aparatos menudos repartidos sobre un plano horizontal. */
  clutter(w: number, d: number, count: number, size: number, seed: number): void {
    if (this.simple) return;
    const rng = new Rng(seed);
    for (let i = 0; i < count; i++) {
      const s = size * rng.range(0.5, 1.4);
      const h = s * rng.range(0.4, 1.3);
      this.at([rng.range(-0.5, 0.5) * (w - s), 0, rng.range(-0.5, 0.5) * (d - s)], [0, rng.pick([0, Math.PI / 2]), 0], () => {
        if (rng.chance(0.35)) this.lathe([[0, -h * 0.2], [s * 0.35, -h * 0.2], [s * 0.35, h], [s * 0.24, h * 1.15], [0, h * 1.15]], 12);
        else this.at([0, h / 2, 0], NONE, () => this.box(s, h * 1.2, s * rng.range(0.5, 1.2), size * 0.06));
      });
    }
  }

  /** Chapa ondulada vertical de cara a +z. */
  corrugated(w: number, h: number, pitch = 0.36, depth = 0.05): void {
    const n = Math.max(4, Math.round(w / pitch)) * 4;
    const wave = [0, 1, 1, 0];
    this.grid(n, 1, false, (i, j) => [(i / n - 0.5) * w, (j - 0.5) * h, wave[i % 4] * depth], { ref: [0, 0, 1], edge: (i, j) => (j === 0 ? 0.6 : 0) + (wave[i % 4] ? 0.15 : 0) });
  }

  build(into = new THREE.Group()): THREE.Group {
    for (const [name, b] of this.buckets) {
      if (b.idx.length === 0) continue;
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(b.pos, 3));
      g.setAttribute("normal", new THREE.Float32BufferAttribute(b.nor, 3));
      g.setAttribute("aMask", new THREE.Float32BufferAttribute(b.mask, 4));
      g.setIndex(b.idx);
      const mesh = new THREE.Mesh(g, this.mats.get(name));
      mesh.layers.enable(LAYER.shadow);
      into.add(mesh);
    }
    return into;
  }
}

/** Aplasta una construcción: cada zona se hunde y se inclina por su cuenta. */
export function collapse(source: THREE.BufferGeometry, seed: number): THREE.BufferGeometry {
  const g = source.clone();
  const pos = g.getAttribute("position") as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    if (y < 0.4) continue;
    const cx = Math.floor(x / 6.5);
    const cz = Math.floor(z / 6.5);
    const a = hash2(seed, cx, cz);
    const b = hash2(seed + 9, cx, cz);
    const c = hash2(seed + 17, Math.floor(x * 3), Math.floor(z * 3) + Math.floor(y * 2) * 57);
    const keep = 0.08 + 0.42 * a * a;
    pos.setXYZ(i, x + (b - 0.5) * Math.min(y, 14) * 0.7 + (c - 0.5) * 0.7, 0.3 + y * keep + (c - 0.4) * 0.8, z + (a - 0.5) * Math.min(y, 14) * 0.7 + (c - 0.5) * 0.5);
  }
  g.computeVertexNormals();
  return g;
}
