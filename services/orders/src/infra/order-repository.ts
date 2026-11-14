import type { Pool, PoolClient } from "pg";
import { ORDER_STATUSES, type Order, type OrderStatus } from "../domain/order";
import type { OrderTransition } from "../domain/order-transition";

interface OrderRow {
  id: string;
  batch_id: string;
  status: OrderStatus;
  recipe_id: string | null;
  created_at: Date;
  updated_at: Date;
  delivered_at: Date | null;
}

export async function listRecentOrders(pool: Pool, limit: number): Promise<Order[]> {
  const { rows } = await pool.query<OrderRow>(
    `SELECT id, batch_id, status, recipe_id, created_at, updated_at, delivered_at
       FROM orders.orders
      ORDER BY created_at DESC
      LIMIT $1`,
    [limit],
  );
  return rows.map((row) => ({
    id: row.id,
    batchId: row.batch_id,
    status: row.status,
    recipeId: row.recipe_id,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
    deliveredAt: row.delivered_at?.toISOString() ?? null,
  }));
}

/** Inserta las órdenes de un lote en PENDING (valor por defecto de la columna). */
export async function insertOrders(
  client: PoolClient,
  batchId: string,
  orderIds: readonly string[],
): Promise<void> {
  await client.query(
    `INSERT INTO orders.orders (id, batch_id)
     SELECT id, $2 FROM unnest($1::uuid[]) AS id`,
    [orderIds, batchId],
  );
}

/**
 * Aplica una transición solo hacia adelante: el estado cambia si el nuevo va después en
 * `ORDER_STATUSES`, y `recipe_id` y `delivered_at` solo se llenan si están vacíos. Así un
 * evento atrasado (SQS estándar no garantiza orden) no pisa uno más nuevo. `false` si la
 * orden no existe.
 */
export async function applyTransition(
  client: PoolClient,
  { orderId, status, recipeId, deliveredAt }: OrderTransition,
): Promise<boolean> {
  const { rowCount } = await client.query(
    `UPDATE orders.orders
        SET status = CASE
                       WHEN array_position($5::text[], status) < array_position($5::text[], $2)
                       THEN $2 ELSE status
                     END,
            recipe_id = COALESCE(recipe_id, $3),
            delivered_at = COALESCE(delivered_at, $4::timestamptz),
            updated_at = now()
      WHERE id = $1`,
    [orderId, status, recipeId ?? null, deliveredAt ?? null, ORDER_STATUSES],
  );
  return rowCount === 1;
}
