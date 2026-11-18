import type { Pool } from "pg";
import {
  ACTIVE_ORDERS_LIMIT,
  DASHBOARD_TIME_ZONE,
  RECENT_LIMIT,
  type DashboardOrder,
  type DashboardPurchase,
  type DashboardSnapshot,
  type DashboardStock,
} from "../domain/dashboard-view";

const ORDER_COLUMNS = `order_id AS "orderId", batch_id AS "batchId", status, recipe_id AS "recipeId",
  created_at AS "createdAt", updated_at AS "updatedAt", delivered_at AS "deliveredAt"`;

/**
 * Toda la vista en una sola consulta (ADR-10): cada parte sale como JSON de una subconsulta, así
 * el polling cada 2 s es un solo viaje a la base.
 */
const SNAPSHOT_SQL = `
SELECT
  (SELECT COALESCE(json_object_agg(status, n), '{}')
     FROM (SELECT status, count(*)::int AS n FROM dashboard.orders GROUP BY status) c
  ) AS "ordersByStatus",
  (SELECT count(*)::int FROM dashboard.purchases
    WHERE purchased_at >= date_trunc('day', now() AT TIME ZONE $1) AT TIME ZONE $1
  ) AS "purchasesToday",
  (SELECT round(avg(extract(epoch FROM delivered_at - created_at)))::int
     FROM dashboard.orders WHERE delivered_at IS NOT NULL
  ) AS "avgDeliverySeconds",
  (SELECT COALESCE(json_agg(i ORDER BY i.ingredient), '[]')
     FROM (SELECT ingredient, quantity, stock_version AS "stockVersion", updated_at AS "updatedAt"
             FROM dashboard.inventory) i
  ) AS inventory,
  (SELECT COALESCE(json_agg(o ORDER BY o."createdAt", o."orderId"), '[]')
     FROM (SELECT ${ORDER_COLUMNS} FROM dashboard.orders
            WHERE status <> 'DELIVERED' ORDER BY created_at, order_id LIMIT $2) o
  ) AS "activeOrders",
  (SELECT COALESCE(json_agg(o ORDER BY o."createdAt" DESC, o."orderId"), '[]')
     FROM (SELECT ${ORDER_COLUMNS} FROM dashboard.orders
            ORDER BY created_at DESC, order_id LIMIT $3) o
  ) AS "recentOrders",
  (SELECT COALESCE(jsonb_agg(to_jsonb(p) - 'id' ORDER BY p."purchasedAt" DESC, p.id DESC), '[]')
     FROM (SELECT id, order_id AS "orderId", ingredient, quantity, purchased_at AS "purchasedAt"
             FROM dashboard.purchases ORDER BY purchased_at DESC, id DESC LIMIT $3) p
  ) AS "recentPurchases"`;

/** Fechas en ISO 8601 UTC como los demás endpoints: JSON de PostgreSQL trae el offset de la sesión. */
const iso = (value: string) => new Date(value).toISOString();
const isoOrNull = (value: string | null) => (value === null ? null : iso(value));

function toOrder(row: DashboardOrder): DashboardOrder {
  return {
    ...row,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
    deliveredAt: isoOrNull(row.deliveredAt),
  };
}

export async function readSnapshot(pool: Pool): Promise<DashboardSnapshot> {
  const { rows } = await pool.query<DashboardSnapshot>(SNAPSHOT_SQL, [
    DASHBOARD_TIME_ZONE,
    ACTIVE_ORDERS_LIMIT,
    RECENT_LIMIT,
  ]);
  const row = rows[0];
  if (!row) throw new Error("La consulta del dashboard no devolvió filas");

  return {
    ordersByStatus: row.ordersByStatus,
    purchasesToday: row.purchasesToday,
    avgDeliverySeconds: row.avgDeliverySeconds,
    inventory: row.inventory.map((item): DashboardStock => ({
      ...item,
      updatedAt: iso(item.updatedAt),
    })),
    activeOrders: row.activeOrders.map(toOrder),
    recentOrders: row.recentOrders.map(toOrder),
    recentPurchases: row.recentPurchases.map((purchase): DashboardPurchase => ({
      ...purchase,
      purchasedAt: iso(purchase.purchasedAt),
    })),
  };
}
