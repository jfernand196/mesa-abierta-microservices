import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { describe, expect, it } from "vitest";
import { MIGRATED_DB_TIMEOUT } from "../../../packages/shared/test/pglite";

const migrationsDir = path.resolve(import.meta.dirname, "../../../db/migrations");
const DASHBOARD_MIGRATION = "20261115120000_dashboard_schema.sql";

const sections = (file: string) => {
  const [up = "", down = ""] = fs
    .readFileSync(path.join(migrationsDir, file), "utf8")
    .split("-- migrate:down");
  return { up, down };
};

/** Aplica las migraciones anteriores a la de dashboard: el estado en que se despliega. */
async function dbBeforeDashboard(): Promise<PGlite> {
  const db = new PGlite();
  for (const file of fs.readdirSync(migrationsDir).sort()) {
    if (file >= DASHBOARD_MIGRATION) break;
    await db.exec(sections(file).up);
  }
  return db;
}

const inventory = async (db: PGlite) =>
  (
    await db.query<{ ingredient: string; quantity: number; stock_version: number }>(
      "SELECT ingredient, quantity, stock_version FROM dashboard.inventory ORDER BY ingredient",
    )
  ).rows;

describe("migración de dashboard: backfill del inventario (ADR-10)", () => {
  it(
    "copia cantidad y versión actuales de bodega, no la siembra de 5",
    async () => {
      const db = await dbBeforeDashboard();
      // Bodega ya procesó pedidos: ingredientes con stock y versión distintos de la siembra.
      await db.exec(`
        UPDATE warehouse.inventory SET quantity = 1, version = 4 WHERE ingredient = 'rice';
        UPDATE warehouse.inventory SET quantity = 6, version = 2 WHERE ingredient = 'onion';
        UPDATE warehouse.inventory SET quantity = 0, version = 9 WHERE ingredient = 'tomato';`);

      await db.exec(sections(DASHBOARD_MIGRATION).up);

      const rows = await inventory(db);
      expect(rows).toHaveLength(10);
      const byIngredient = Object.fromEntries(rows.map((r) => [r.ingredient, r]));
      expect(byIngredient.rice).toMatchObject({ quantity: 1, stock_version: 4 });
      expect(byIngredient.onion).toMatchObject({ quantity: 6, stock_version: 2 });
      expect(byIngredient.tomato).toMatchObject({ quantity: 0, stock_version: 9 });
      // Los que bodega no tocó quedan en su siembra.
      expect(byIngredient.lemon).toMatchObject({ quantity: 5, stock_version: 0 });
    },
    MIGRATED_DB_TIMEOUT,
  );

  it(
    "sin pedidos previos equivale a sembrar 5 con versión 0",
    async () => {
      const db = await dbBeforeDashboard();

      await db.exec(sections(DASHBOARD_MIGRATION).up);

      const rows = await inventory(db);
      expect(rows).toHaveLength(10);
      expect(rows.every((r) => r.quantity === 5 && r.stock_version === 0)).toBe(true);
    },
    MIGRATED_DB_TIMEOUT,
  );

  it(
    "dashboard_service no tiene acceso a warehouse, y sí a su propio schema; down y up de nuevo",
    async () => {
      const db = await dbBeforeDashboard();
      const { up, down } = sections(DASHBOARD_MIGRATION);
      await db.exec(up);

      const access = async () =>
        (
          await db.query<{ own: boolean; other: boolean; table: boolean }>(
            `SELECT has_schema_privilege('dashboard_service', 'dashboard', 'USAGE') AS own,
                    has_schema_privilege('dashboard_service', 'warehouse', 'USAGE') AS other,
                    has_table_privilege('dashboard_service', 'warehouse.inventory', 'SELECT') AS "table"`,
          )
        ).rows[0];
      expect(await access()).toEqual({ own: true, other: false, table: false });

      await db.exec(down);
      await db.exec(up);
      expect(await inventory(db)).toHaveLength(10);
    },
    MIGRATED_DB_TIMEOUT,
  );
});
