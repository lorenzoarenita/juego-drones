import { existsSync, readdirSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type LaunchOptions } from "playwright";
import { preview } from "vite";
import { CAPTURES, isCapture } from "../src/client/captureNames.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DIST = join(ROOT, process.env.FOSFORO_DIST ?? "dist");
const OUT = join(ROOT, "capturas", process.env.FOSFORO_DIST ? "prueba" : "");
const SIZE = { width: 2560, height: 1440 };
const WAIT_MS = 8 * 60000;
// El modo sin ventana se pide a mano: así sirve para versiones viejas y nuevas de Chromium.
const FLAGS = ["--headless=new", "--ignore-gpu-blocklist", "--enable-gpu", "--enable-unsafe-swiftshader", "--hide-scrollbars", "--mute-audio"];

const args = process.argv.slice(2);
const calidad = args.find((a) => a.startsWith("--calidad="))?.split("=")[1] ?? "ultra";
const asked = args.filter((a) => !a.startsWith("--"));
const wrong = asked.filter((a) => !isCapture(a));
if (wrong.length) {
  console.error(`No existe la captura ${wrong.join(", ")}. Hay estas: ${CAPTURES.join(", ")}.`);
  process.exit(1);
}
if (!existsSync(join(DIST, "index.html"))) {
  console.error("Falta construir el juego. Ejecuta antes: bash scripts/node.sh npm run build");
  process.exit(1);
}

/** Chromium que otras herramientas ya dejaron en el equipo, del más nuevo al más viejo. */
function installed(): string[] {
  const home = process.env.PLAYWRIGHT_BROWSERS_PATH
    || (process.platform === "win32" ? join(process.env.LOCALAPPDATA ?? homedir(), "ms-playwright") : process.platform === "darwin" ? join(homedir(), "Library", "Caches", "ms-playwright") : join(homedir(), ".cache", "ms-playwright"));
  if (!existsSync(home)) return [];
  const testing = ["Google Chrome for Testing.app", "Contents", "MacOS", "Google Chrome for Testing"];
  const places = [
    ["chrome-linux64", "chrome"], ["chrome-linux", "chrome"], ["chrome-win64", "chrome.exe"], ["chrome-win", "chrome.exe"],
    ["chrome-mac", "Chromium.app", "Contents", "MacOS", "Chromium"], ["chrome-mac-arm64", ...testing], ["chrome-mac-x64", ...testing],
  ];
  const version = (name: string): number => Number(name.slice("chromium-".length));
  return readdirSync(home).filter((n) => /^chromium-\d+$/.test(n)).sort((a, b) => version(b) - version(a)).flatMap((n) => places.map((p) => join(home, n, ...p))).filter((p) => existsSync(p));
}

/** Primer navegador que arranca y sabe dibujar con WebGL 2. */
async function open(): Promise<Browser | null> {
  const own = process.env.FOSFORO_NAVEGADOR;
  const tries: LaunchOptions[] = [...(own ? [own] : []), ...installed()].map((executablePath) => ({ executablePath }));
  tries.push({ channel: "chrome" }, { channel: "msedge" });
  for (const t of tries) {
    const name = t.executablePath ?? t.channel ?? "";
    let browser: Browser | null = null;
    try {
      browser = await chromium.launch({ ...t, headless: false, args: FLAGS, timeout: 60000 });
      const page = await browser.newPage();
      const card = await page.evaluate(() => {
        const gl = document.createElement("canvas").getContext("webgl2");
        if (!gl) return "";
        const info = gl.getExtension("WEBGL_debug_renderer_info");
        return String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
      });
      await page.close();
      if (card) {
        console.log(`Navegador: ${name}\nDibuja con: ${card}`);
        if (/swiftshader|llvmpipe|software/i.test(card)) console.log("No usa la tarjeta gráfica: las capturas tardarán mucho.");
        return browser;
      }
      console.log(`${name}: no ofrece WebGL 2`);
    } catch (e) {
      console.log(`${name}: no arranca. ${(e instanceof Error ? e.message : String(e)).split("\n")[0]}`);
    }
    await browser?.close().catch(() => {});
  }
  return null;
}

await mkdir(OUT, { recursive: true });
const browser = await open();
if (!browser) {
  console.error("No hay ningún navegador que sirva. Indica la ruta de Chrome o Chromium en la variable FOSFORO_NAVEGADOR, o instala uno con: bash scripts/node.sh npx playwright install chromium");
  process.exit(1);
}
const server = await preview({ root: ROOT, build: { outDir: DIST }, logLevel: "error", preview: { host: "127.0.0.1", port: 4790, open: false } });
const base = server.resolvedUrls?.local[0] ?? "http://127.0.0.1:4790/";
let failures = 0;
for (const name of asked.length ? asked : CAPTURES) {
  const page = await browser.newPage({ viewport: SIZE });
  const errors = new Set<string>();
  page.on("console", (m) => m.type() === "error" && errors.add(m.text().slice(0, 2500)));
  page.on("pageerror", (e) => errors.add(e.stack ?? e.message));
  try {
    await page.goto(`${base}?captura=${name}&calidad=${encodeURIComponent(calidad)}`);
    await page.waitForFunction(() => document.documentElement.dataset.captura !== undefined, undefined, { timeout: WAIT_MS });
    if ((await page.evaluate(() => document.documentElement.dataset.captura)) !== "lista") errors.add("La escena no ha llegado a montarse.");
    await page.screenshot({ path: join(OUT, `${name}.png`), timeout: 120000 });
  } catch (e) {
    errors.add(e instanceof Error ? e.message : String(e));
  }
  if (errors.size) failures++;
  console.log(errors.size ? `${name}: con errores\n${[...errors].slice(0, 12).join("\n")}` : `${name}: hecha`);
  await page.close();
}
await browser.close();
server.httpServer.close();
process.exit(failures ? 1 : 0);
