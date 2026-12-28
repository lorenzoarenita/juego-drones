import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import type { DatabaseSync } from "node:sqlite";

export interface KeyStatus {
  presente: boolean;
  origen: "guardada" | "entorno" | "ninguna";
  oculta: string;
}

/** Único lugar que conoce la clave completa. */
export class Vault {
  private readonly master: Buffer;

  constructor(private readonly db: DatabaseSync, keyFile: string, private readonly env: NodeJS.ProcessEnv = process.env) {
    if (!existsSync(keyFile)) writeFileSync(keyFile, randomBytes(32), { mode: 0o600, flag: "wx" });
    this.master = readFileSync(keyFile);
    if (this.master.length !== 32) throw new Error("El archivo de la llave local está dañado. Bórralo y vuelve a escribir tu clave.");
  }

  save(key: string): void {
    const clean = key.trim();
    if (clean.length < 8 || clean.length > 400 || /[^\x21-\x7e]/.test(clean)) throw new Error("La clave no tiene un formato válido.");
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.master, iv);
    const data = Buffer.concat([cipher.update(clean, "utf8"), cipher.final()]);
    this.db.prepare("INSERT OR REPLACE INTO secreto (id, iv, marca, dato) VALUES (1, ?, ?, ?)").run(iv, cipher.getAuthTag(), data);
  }

  clear(): void {
    this.db.prepare("DELETE FROM secreto").run();
  }

  private stored(): string | null {
    const row = this.db.prepare("SELECT iv, marca, dato FROM secreto WHERE id = 1").get() as { iv: Uint8Array; marca: Uint8Array; dato: Uint8Array } | undefined;
    if (!row) return null;
    try {
      const d = createDecipheriv("aes-256-gcm", this.master, row.iv);
      d.setAuthTag(row.marca);
      return Buffer.concat([d.update(row.dato), d.final()]).toString("utf8");
    } catch {
      return null;
    }
  }

  read(): string | null {
    return this.stored() ?? (this.env.FREEAI_API_KEY?.trim() || null);
  }

  status(): KeyStatus {
    const saved = this.stored();
    const key = saved ?? this.read();
    if (!key) return { presente: false, origen: "ninguna", oculta: "" };
    return { presente: true, origen: saved ? "guardada" : "entorno", oculta: "••••••••" + (key.length >= 16 ? key.slice(-4) : "") };
  }

  /** Quita la clave de cualquier texto que vaya a salir de aquí. */
  redact(text: string): string {
    let out = text;
    for (const key of [this.stored(), this.env.FREEAI_API_KEY?.trim()]) if (key) out = out.split(key).join("[clave oculta]");
    return out;
  }
}
