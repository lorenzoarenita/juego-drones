// Escribe firmas.txt con los tipos y nombres públicos del proyecto. No necesita dependencias.
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const FULL = ["package.json", "tsconfig.json", "vite.config.ts", "index.html", "PROJECT.md", "src/shared/types.ts", "src/shared/theme.ts", "src/shared/catalog.ts"];
const DIRS = ["src/shared", "src/server", "src/client/engine", "src/client/world"];
const OUT = "firmas.txt";

function files(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).sort().flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === "node_modules" ? [] : files(path);
    return [path];
  });
}

const show = (path) => relative(ROOT, path).split("\\").join("/");

function signatures(source) {
  const out = [];
  let mode = "";
  for (const line of source.split(/\r?\n/)) {
    if (mode === "firma") {
      out.push(line);
      if (/[{;]\s*$/.test(line)) mode = "";
      continue;
    }
    if (mode === "bloque" || mode === "clase") {
      if (line.startsWith("}")) {
        out.push(line);
        mode = "";
      } else if (mode === "bloque" || (/^ {2}[A-Za-z_]/.test(line) && !/^ {2}private /.test(line))) out.push(line);
      continue;
    }
    if (line.startsWith("export ")) {
      out.push(line);
      if (/^export (abstract )?class /.test(line)) mode = line.trimEnd().endsWith("}") ? "" : "clase";
      else if (/^export (interface|type|enum) /.test(line)) mode = line.trimEnd().endsWith("{") ? "bloque" : "";
      else if (/\($/.test(line.trimEnd())) mode = "firma";
    } else if (/["'`]\/api/.test(line)) out.push(line.trim());
  }
  return out.join("\n");
}

const parts = [];
for (const name of FULL) {
  const path = join(ROOT, name);
  parts.push(`===== ${name}`, existsSync(path) ? readFileSync(path, "utf8").trimEnd() : "NO EXISTE");
}
for (const dir of DIRS) {
  for (const path of files(join(ROOT, dir))) {
    if (!path.endsWith(".ts") || FULL.includes(show(path))) continue;
    parts.push(`===== ${show(path)}`, signatures(readFileSync(path, "utf8")));
  }
}
parts.push("===== ARCHIVOS", ...["src", "tests", "scripts"].flatMap((d) => files(join(ROOT, d)).map(show)));
writeFileSync(join(ROOT, OUT), parts.join("\n") + "\n", "utf8");
console.log(`Listo: ${OUT}. Pega su contenido en el chat junto con CONTINUE.`);
