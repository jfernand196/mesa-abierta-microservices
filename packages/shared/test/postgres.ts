import fs from "node:fs";
import path from "node:path";
import pg from "pg";

const migrationsDir = path.resolve(import.meta.dirname, "../../../db/migrations");

/** URL del PostgreSQL real de los tests de integración (contenedor local o servicio de CI). */
export const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;

/**
 * Pool contra PostgreSQL real, con varias conexiones: a diferencia de PGlite (una sola sesión),
 * dos transacciones corren de verdad al mismo tiempo. Aplica la sección `migrate:up` de las
 * migraciones si la base está vacía.
 */
export async function migratedPool(url: string): Promise<pg.Pool> {
  const pool = new pg.Pool({ connectionString: url, max: 10 });
  const { rows } = await pool.query<{ exists: boolean }>(
    "SELECT to_regclass('warehouse.inventory') IS NOT NULL AS exists",
  );
  if (!rows[0]?.exists) {
    for (const file of fs.readdirSync(migrationsDir).sort()) {
      const sql = fs.readFileSync(path.join(migrationsDir, file), "utf8");
      await pool.query(sql.split("-- migrate:down")[0] ?? "");
    }
  }
  return pool;
}
