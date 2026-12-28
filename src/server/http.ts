import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { extname, resolve, sep } from "node:path";
import { SpecError } from "../shared/repair.ts";
import { UserError, type Service } from "./service.ts";

const MIME: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2" };
const MAX_BODY = 8 * 1024 * 1024;
const LOCAL = /^(127\.0\.0\.1|localhost)(:\d+)?$/;

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > MAX_BODY) throw new UserError("El archivo es demasiado grande.", 413);
    chunks.push(c as Buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function parse(text: string): Record<string, any> {
  try {
    const v = JSON.parse(text || "{}");
    if (v && typeof v === "object") return v;
  } catch {
    // Se responde abajo con un mensaje claro.
  }
  throw new UserError("La petición no es válida.");
}

/** Otra página web abierta en el navegador no debe poder usar este servidor. */
function isTrusted(req: IncomingMessage): boolean {
  if (!LOCAL.test(req.headers.host ?? "")) return false;
  const origin = req.headers.origin;
  return !origin || LOCAL.test(origin.replace(/^http:\/\//, ""));
}

export function createHttp(service: Service, publicDir: string, log: (line: string) => void = console.error): Server {
  const root = resolve(publicDir);
  return createServer(async (req, res) => {
    const send = (status: number, body: unknown): void => {
      res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
      res.end(JSON.stringify(body));
    };
    try {
      if (!isTrusted(req)) return send(403, { error: "Acceso no permitido." });
      const path = decodeURIComponent(new URL(req.url ?? "/", "http://localhost").pathname);
      if (!path.startsWith("/api/")) return serveFile(root, path, res);
      await route(service, req, res, path.slice(5).split("/").filter(Boolean), send);
    } catch (e) {
      if (e instanceof UserError) return send(e.status, { error: service.vault.redact(e.message) });
      if (e instanceof SpecError) return send(400, { error: e.message });
      log(service.vault.redact(e instanceof Error ? e.stack ?? e.message : String(e)));
      if (!res.headersSent) send(500, { error: "Algo ha fallado en el programa local. Tus datos guardados siguen intactos." });
    }
  });
}

async function route(s: Service, req: IncomingMessage, res: ServerResponse, p: string[], send: (status: number, body: unknown) => void): Promise<void> {
  const key = `${req.method} ${p[0]}${p.length > 1 ? "/" + (p[0] === "mundos" && p[1] !== "importar" ? ":id" : p[1]) : ""}${p[2] ? "/" + p[2] : ""}`;
  const json = async (): Promise<Record<string, any>> => parse(await readBody(req));
  switch (key) {
    case "GET estado": return send(200, s.status());
    case "PUT clave": return send(200, s.saveKey((await json()).clave));
    case "DELETE clave": s.vault.clear(); return send(200, s.vault.status());
    case "POST clave/probar": return send(200, await s.testKey());
    case "GET ajustes": return send(200, s.settings());
    case "PUT ajustes": return send(200, s.saveSettings(await json()));
    case "GET piloto": return send(200, s.pilot());
    case "PUT piloto": s.savePilot((await json()) as any); return send(200, { ok: true });
    case "GET mundos": return send(200, s.listWorlds());
    case "POST mundos": return send(201, await s.createWorld((await json()) as any));
    case "POST mundos/importar": return send(201, s.importWorld(await readBody(req)));
    case "GET mundos/:id": return send(200, s.openWorld(p[1]));
    case "DELETE mundos/:id": s.deleteWorld(p[1]); return send(200, { ok: true });
    case "GET mundos/:id/exportar": {
      const text = s.exportWorld(p[1]);
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Content-Disposition": 'attachment; filename="mundo.fosforo.json"' });
      res.end(text);
      return;
    }
    case "POST mundos/:id/encargos": return send(200, await s.moreContracts(p[1]));
    case "POST mundos/:id/dialogo": {
      const b = await json();
      return send(200, await s.dialogue(p[1], String(b.personajeId ?? ""), String(b.situacion ?? "")));
    }
    case "PUT guardar": {
      const b = await json();
      s.save(String(b.mundoId ?? ""), b.estado, b.piloto);
      return send(200, { ok: true });
    }
    default: return send(404, { error: "Esa operación no existe." });
  }
}

function serveFile(root: string, path: string, res: ServerResponse): void {
  const file = resolve(root, "." + (path === "/" ? "/index.html" : path));
  if (!file.startsWith(root + sep) || !existsSync(file) || !statSync(file).isFile()) {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("No encontrado. Si acabas de instalar el juego, falta ejecutar BUILD.");
    return;
  }
  res.writeHead(200, { "Content-Type": MIME[extname(file)] ?? "application/octet-stream" });
  createReadStream(file).pipe(res);
}
