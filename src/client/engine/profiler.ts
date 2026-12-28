/** Tiempo de GPU por paso. Las consultas no se pueden anidar. */
export class GpuProfiler {
  private readonly ext: { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number } | null;
  private readonly open: { name: string; q: WebGLQuery }[] = [];
  readonly ms = new Map<string, number>();

  constructor(private readonly gl: WebGL2RenderingContext) {
    this.ext = gl.getExtension("EXT_disjoint_timer_query_webgl2");
  }

  get supported(): boolean {
    return this.ext !== null;
  }

  run(name: string, work: () => void): void {
    const q = this.ext ? this.gl.createQuery() : null;
    if (!this.ext || !q) return work();
    this.gl.beginQuery(this.ext.TIME_ELAPSED_EXT, q);
    try {
      work();
    } finally {
      this.gl.endQuery(this.ext.TIME_ELAPSED_EXT);
      this.open.push({ name, q });
    }
  }

  /** Suma de todos los pasos medidos (media suavizada en ms), o null si aún no hay datos. */
  totalMs(): number | null {
    if (!this.ext || this.ms.size === 0) return null;
    let sum = 0;
    for (const v of this.ms.values()) sum += v;
    return sum;
  }

  /** Una vez por fotograma: recoge lo que ya esté listo, sin esperar. */
  poll(): void {
    if (!this.ext) return;
    const { gl } = this;
    const bad = gl.getParameter(this.ext.GPU_DISJOINT_EXT) as boolean;
    while (this.open.length && gl.getQueryParameter(this.open[0].q, gl.QUERY_RESULT_AVAILABLE)) {
      const { name, q } = this.open.shift()!;
      const v = (gl.getQueryParameter(q, gl.QUERY_RESULT) as number) / 1e6;
      gl.deleteQuery(q);
      if (!bad) this.ms.set(name, (this.ms.get(name) ?? v) * 0.9 + v * 0.1);
    }
  }

  dispose(): void {
    for (const { q } of this.open) this.gl.deleteQuery(q);
    this.open.length = 0;
  }
}
