// Une el código del repositorio en codigo_completo.txt (o codigo_dibujo.txt con --dibujo).
// Sin dependencias externas. No modifica ningún archivo del juego.
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DIBUJO = process.argv.includes("--dibujo");
const OUT = DIBUJO ? "codigo_dibujo.txt" : "codigo_completo.txt";

const EXCLUDED_DIRS = new Set(["node_modules", "dist", "data", "capturas", "_pkg", ".git", ".tools"]);
const EXCLUDED_FILES = new Set([
  "package-lock.json",
  "llave.bin",
  "OPTIMIZACION.md",
  "revision.txt",
  "firmas.txt",
  "codigo_completo.txt",
  "codigo_dibujo.txt",
]);
const BINARY_EXTS = new Set([
  ".png", ".jpg", ".jpeg", ".webp", ".gif", ".ico", ".bmp", ".svgz",
  ".bin", ".db", ".sqlite", ".sqlite3", ".wal", ".shm", ".zip", ".tar",
  ".gz", ".7z", ".wasm", ".ttf", ".otf", ".woff", ".woff2", ".mp3",
  ".ogg", ".wav", ".mp4", ".webm", ".glb", ".gltf", ".pdf",
]);
const CONFIG_FILES = [
  "index.html",
  "package.json",
  "tsconfig.json",
  "vite.config.ts",
  "PROJECT.md",
  "README.md",
  "fosforo.sh",
  "fosforo.bat",
];

const MEDIDAS = [
  "MEDIDAS",
  "=======",
  "Sistema: Linux Mint 22.3 (kernel 6.14.0-37-generic x86_64)",
  "Procesador: Intel(R) Core(TM) Ultra 7 258V (8 hilos)",
  "Memoria: 30 GiB",
  "Tarjeta gráfica: Intel Corporation Lunar Lake [Intel Graphics] (rev 04)",
  "Versión de Chromium: Google Chrome for Testing 161.0.8219.4 (/home/ale/.cache/ms-playwright/chromium-1260/chrome-linux64/chrome)",
  "Resolución de pantalla: 2880x1800 @ 60.00 Hz (panel eDP-1, soporta 120.00 Hz)",
  "WebGL (WEBGL_debug_renderer_info en Chromium con --ignore-gpu-blocklist --enable-gpu): ANGLE (Intel, Mesa Intel(R) Graphics (LNL), OpenGL 4.6) — hardware (WebGL 2.0 / OpenGL ES 3.0 Chromium)",
  "WebGL según chrome://gpu: sin medir",
  "costa (Ultra, http://127.0.0.1:4780/?captura=costa&calidad=ultra, viewport 1920x1080, 31 fotogramas): 54,3 ms/frame media (50,0 ms mediana, ~18,4 FPS), 1259,5 llamadas de dibujo/frame, 5823720 triángulos/frame",
  "interior (Ultra, http://127.0.0.1:4780/?captura=interior&calidad=ultra, viewport 1920x1080, 31 fotogramas): 47,9 ms/frame media (50,0 ms mediana, ~20,9 FPS), 1119,4 llamadas de dibujo/frame, 5033313 triángulos/frame",
].join("\n");

function isExcludedName(rel) {
  const parts = rel.split("/");
  const base = parts[parts.length - 1];
  if (EXCLUDED_FILES.has(base)) return true;
  if (base === ".env" || base.startsWith(".env.")) return true;
  if (base.endsWith(".db") || base.endsWith(".sqlite") || base.endsWith(".sqlite3") || base.endsWith(".db-wal") || base.endsWith(".db-shm")) return true;
  if (base.endsWith(".pem") || base.endsWith(".key")) return true;
  const dot = base.lastIndexOf(".");
  if (dot >= 0 && BINARY_EXTS.has(base.slice(dot).toLowerCase())) return true;
  return false;
}

function isBinaryBuffer(buf) {
  const len = Math.min(buf.length, 8192);
  for (let i = 0; i < len; i++) {
    if (buf[i] === 0) return true;
  }
  return false;
}

function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    const rel = relative(ROOT, full).replace(/\\/g, "/");
    if (entry.isDirectory()) {
      if (EXCLUDED_DIRS.has(entry.name)) continue;
      walk(full, out);
    } else if (entry.isFile()) {
      if (isExcludedName(rel)) continue;
      out.push(rel);
    }
  }
  return out;
}

function shouldInclude(rel) {
  if (DIBUJO) {
    if (rel.startsWith("src/server/")) return false;
    if (rel.startsWith("src/client/audio/")) return false;
    if (rel.startsWith("scripts/")) return false;
    if (rel.startsWith("tests/")) return false;
  }
  if (CONFIG_FILES.includes(rel)) return true;
  if (rel.startsWith("src/")) return true;
  if (rel.startsWith("scripts/")) return true;
  if (rel.startsWith("tests/")) return true;
  return false;
}

function rankOf(rel) {
  const cfgIdx = CONFIG_FILES.indexOf(rel);
  if (cfgIdx >= 0) return [0, cfgIdx, rel];
  if (rel.startsWith("src/client/engine/")) return [1, 0, rel];
  if (rel.startsWith("src/client/world/")) return [2, 0, rel];
  if (rel.startsWith("src/client/fx/")) return [3, 0, rel];
  if (rel.startsWith("src/client/models/")) return [4, 0, rel];
  if (rel === "src/client/game.ts") return [5, 0, rel];
  if (rel.startsWith("src/client/game/")) return [6, 0, rel];
  if (rel.startsWith("src/client/ui/")) return [7, 0, rel];
  if (rel.startsWith("src/client/audio/")) return [8, 0, rel];
  if (rel.startsWith("src/shared/")) return [9, 0, rel];
  if (rel.startsWith("src/server/")) return [10, 0, rel];
  if (rel.startsWith("scripts/")) return [11, 0, rel];
  if (rel.startsWith("tests/")) return [12, 0, rel];
  return [99, 0, rel];
}

function countLines(text) {
  if (!text.length) return 0;
  const n = text.split("\n").length;
  return text.endsWith("\n") ? n - 1 : n;
}

const candidates = [];
for (const name of CONFIG_FILES) {
  const full = join(ROOT, name);
  if (existsSync(full) && statSync(full).isFile() && !isExcludedName(name)) {
    candidates.push(name);
  }
}
for (const dirName of ["src", "scripts", "tests"]) {
  const fullDir = join(ROOT, dirName);
  if (existsSync(fullDir) && statSync(fullDir).isDirectory()) {
    walk(fullDir, candidates);
  }
}

const unique = [...new Set(candidates)].filter(shouldInclude);
unique.sort((a, b) => {
  const ra = rankOf(a);
  const rb = rankOf(b);
  if (ra[0] !== rb[0]) return ra[0] - rb[0];
  if (ra[1] !== rb[1]) return ra[1] - rb[1];
  return ra[2].localeCompare(rb[2]);
});

const included = [];
for (const rel of unique) {
  const buf = readFileSync(join(ROOT, rel));
  if (isBinaryBuffer(buf)) continue;
  const content = buf.toString("utf8");
  included.push({ rel, content, lines: countLines(content) });
}

const listSection = [
  `ARCHIVOS INCLUIDOS (${included.length})`,
  "=".repeat(32),
  ...included.map((f) => `${f.rel} (${f.lines} líneas)`),
].join("\n");

const blocks = included.map((f) => {
  const sep = f.content.endsWith("\n") ? "" : "\n";
  return `===== INICIO ${f.rel} =====\n${f.content}${sep}===== FIN ${f.rel} =====`;
});

const output = `${MEDIDAS}\n\n${listSection}\n\n${blocks.join("\n\n")}\n`;
const outPath = join(ROOT, OUT);
writeFileSync(outPath, output, "utf8");

const totalLines = countLines(output);
const totalChars = output.length;
const approxTokens = Math.round(totalChars / 3);
console.log(`Generado ${OUT}: ${included.length} archivos, ${totalLines} líneas, ${totalChars} caracteres (~${approxTokens} tokens aprox.)`);
