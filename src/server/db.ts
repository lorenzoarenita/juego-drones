import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname } from "node:path";
import type { DatabaseSync } from "node:sqlite";

// Se carga así porque los empaquetadores quitan el prefijo "node:" y el módulo solo existe con él.
const sqlite = createRequire(import.meta.url)("node:sqlite") as typeof import("node:sqlite");

const MIGRATIONS = [
  `CREATE TABLE ajustes (id INTEGER PRIMARY KEY CHECK (id = 1), datos TEXT NOT NULL);
   CREATE TABLE piloto (id INTEGER PRIMARY KEY CHECK (id = 1), datos TEXT NOT NULL);
   CREATE TABLE secreto (id INTEGER PRIMARY KEY CHECK (id = 1), iv BLOB NOT NULL, marca BLOB NOT NULL, dato BLOB NOT NULL);
   CREATE TABLE mundos (
     id TEXT PRIMARY KEY, nombre TEXT NOT NULL, semilla INTEGER NOT NULL, origen TEXT NOT NULL,
     ficha TEXT NOT NULL, estado TEXT NOT NULL, avisos TEXT NOT NULL, creado TEXT NOT NULL, abierto TEXT NOT NULL);`,
];

export function openDb(file: string): DatabaseSync {
  if (file !== ":memory:") mkdirSync(dirname(file), { recursive: true });
  const db = new sqlite.DatabaseSync(file);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA secure_delete = ON;");
  const row = db.prepare("PRAGMA user_version").get() as { user_version: number };
  for (let v = row.user_version; v < MIGRATIONS.length; v++) {
    transaction(db, () => {
      db.exec(MIGRATIONS[v]);
      db.exec(`PRAGMA user_version = ${v + 1}`);
    });
  }
  return db;
}

export function transaction<T>(db: DatabaseSync, work: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const out = work();
    db.exec("COMMIT");
    return out;
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}
