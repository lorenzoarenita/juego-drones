import "./ui/styles.css";
import { Game } from "./game.ts";

const find = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Falta el elemento ${id} en index.html`);
  return el as T;
};

void new Game(find<HTMLCanvasElement>("mundo"), find("visor"), find("ui")).start();
