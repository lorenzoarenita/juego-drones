import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createHttp } from "./http.ts";
import { Service } from "./service.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const dataDir = resolve(process.env.FOSFORO_DATOS ?? resolve(root, "data"));
const port = Number(process.env.FOSFORO_PUERTO ?? 4780);

mkdirSync(dataDir, { recursive: true });
const service = new Service(dataDir);
const server = createHttp(service, resolve(root, "dist"));

server.on("error", (e: NodeJS.ErrnoException) => {
  console.error(e.code === "EADDRINUSE" ? `El puerto ${port} está ocupado. Cierra el otro juego o usa FOSFORO_PUERTO para elegir otro.` : e.message);
  process.exit(1);
});
server.listen(port, "127.0.0.1", () => console.log(`FÓSFORO Y SAL está en marcha. Abre http://127.0.0.1:${port}`));

function stop(): void {
  server.close();
  service.close();
  process.exit(0);
}
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
