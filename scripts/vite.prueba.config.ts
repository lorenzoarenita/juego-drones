import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");

/** Copia de control: el mismo juego, con islas de prueba en lugar del generador. */
export default defineConfig({
  root,
  build: { outDir: join(root, "node_modules", ".cache", "fosforo-prueba"), emptyOutDir: true, target: "es2022", chunkSizeWarningLimit: 4000 },
  worker: { format: "es" },
  plugins: [{
    name: "mundo-de-prueba",
    enforce: "pre",
    resolveId(source, importer) {
      const from = importer?.split("\\").join("/") ?? "";
      return source.endsWith("/world/loader.ts") && from.endsWith("/src/client/game.ts") ? join(here, "mundoPrueba.ts") : null;
    },
  }],
});
