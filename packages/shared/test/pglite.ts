import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import type pg from "pg";

const migrationsDir = path.resolve(import.meta.dirname, "../../../db/migrations");

/**
 * Margen para el `beforeAll` que llama a `migratedDb`: arrancar PGlite y aplicar las
 * migraciones puede pasar del timeout por defecto (10 s) con la suite en paralelo o en CI.
 */
export const MIGRATED_DB_TIMEOUT = 60_000;

/** PostgreSQL en memoria con la sección `migrate:up` de todas las migraciones, en orden. */
export async function migratedDb(): Promise<PGlite> {
  const db = new PGlite();
  for (const file of fs.readdirSync(migrationsDir).sort()) {
    const sql = fs.readFileSync(path.join(migrationsDir, file), "utf8");
    await db.exec(sql.split("-- migrate:down")[0] ?? "");
  }
  return db;
}

/**
 * Adapta PGlite a la parte de `pg.Pool` que usa shared/db. PGlite tiene una sola sesión:
 * sirve para probar el SQL y las transacciones, no la concurrencia entre conexiones.
 */
export function asPool(db: PGlite): pg.Pool {
  const query = async (sql: string, params?: unknown[]) => {
    const { rows, affectedRows } = await db.query(sql, params);
    return { rows, rowCount: affectedRows || rows.length };
  };
  const client = { query, release: () => undefined };
  return { query, connect: () => Promise.resolve(client) } as unknown as pg.Pool;
}
