import { defineConfig } from "vitest/config";

export default defineConfig({
  build: { outDir: "dist", target: "es2022", chunkSizeWarningLimit: 4000 },
  worker: { format: "es" },
  server: { host: "127.0.0.1", port: 4781, proxy: { "/api": "http://127.0.0.1:4780" } },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    testTimeout: 60000,
  },
});
