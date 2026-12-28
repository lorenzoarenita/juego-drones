// Comprueba el proyecto y guarda en revision.txt los resultados y los archivos con errores.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = "revision.txt";
const MAX_LINES = 600;
const parts = [];
const add = (title, body) => parts.push(`===== ${title}`, body);

function step(title, args, minutes) {
  console.log(`${title}...`);
  const r = spawnSync(process.execPath, args, { cwd: ROOT, encoding: "utf8", timeout: minutes * 60000, maxBuffer: 64 * 1024 * 1024, env: { ...process.env, NO_COLOR: "1" } });
  const text = `${r.stdout ?? ""}\n${r.stderr ?? ""}`.trim();
  const lines = text.split(/\r?\n/);
  const cut = lines.length > MAX_LINES ? [...lines.slice(0, MAX_LINES), `(${lines.length - MAX_LINES} líneas más)`] : lines;
  add(`${title}: código ${r.status ?? "sin terminar"}`, cut.join("\n") + (r.error ? `\n${r.error.message}` : ""));
  return { ok: r.status === 0, text };
}

if (!existsSync(join(ROOT, "node_modules"))) {
  console.error("Falta instalar el proyecto. Ejecuta antes: bash scripts/setup.sh");
  process.exit(1);
}
const types = step("Tipos", ["node_modules/typescript/bin/tsc", "--noEmit", "--pretty", "false"], 5);
const built = step("Construcción", ["node_modules/vite/bin/vite.js", "build"], 10);
step("Pruebas", ["node_modules/vitest/vitest.mjs", "run"], 15);
if (built.ok) step("Capturas", ["--import", "tsx", "scripts/capturas.ts", "hangar", "muestra", "costa", "combate", "cabina", "--calidad=media"], 45);
else add("Capturas", "No se han hecho: la construcción ha fallado.");
for (const name of new Set([...types.text.matchAll(/^(\S+\.ts)\(\d+,\d+\)/gm)].map((m) => m[1]))) {
  const path = join(ROOT, name);
  if (existsSync(path)) add(`${name}: ${statSync(path).size} bytes`, readFileSync(path, "utf8").trimEnd());
}
writeFileSync(join(ROOT, OUT), parts.join("\n") + "\n", "utf8");
console.log(`Listo: ${OUT}. Adjúntalo en el chat.`);
