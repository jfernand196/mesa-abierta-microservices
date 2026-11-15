import type { Pool } from "pg";
import type { SummaryRange, SummaryRow } from "../domain/orders-summary";

/** Todo el resumen en una sola consulta sobre la proyección (ADR-10, ADR-14). */
const SUMMARY_SQL = `
WITH o AS (
  SELECT status, recipe_id, created_at, delivered_at FROM dashboard.orders
   WHERE created_at >= $1 AND created_at < $2
)
SELECT
  (SELECT COALESCE(json_object_agg(status, n), '{}')
     FROM (SELECT status, count(*)::int AS n FROM o GROUP BY status) c
  ) AS "byStatus",
  (SELECT COALESCE(json_agg(r ORDER BY r.count DESC, r."recipeId"), '[]')
     FROM (SELECT recipe_id AS "recipeId", count(*)::int AS count FROM o
            WHERE recipe_id IS NOT NULL GROUP BY recipe_id) r
  ) AS "byRecipe",
  (SELECT round(avg(extract(epoch FROM delivered_at - created_at)))::int FROM o
    WHERE delivered_at IS NOT NULL
  ) AS "avgDeliverySeconds"`;

export async function readOrdersSummary(pool: Pool, range: SummaryRange): Promise<SummaryRow> {
  const { rows } = await pool.query<SummaryRow>(SUMMARY_SQL, [range.from, range.to]);
  const row = rows[0];
  if (!row) throw new Error("La consulta del resumen no devolvió filas");
  return row;
}
